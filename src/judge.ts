import type { ClaimResult, ClaimType, EditEvent, ParsedLog, SessionResult, ShellEvent, Signal, Verdict } from './model.js';
import { ASSERT_RE, checkKinds, commandSignals, isCodePath, SKIP_MARKERS, TEST_PATH, type CheckKind } from './commands.js';
import { findClaims } from './claims.js';

const NEEDS: Record<ClaimType, CheckKind[]> = {
  tests_pass: ['test'],
  build_ok: ['build'],
  lint_ok: ['lint'],
  fixed: ['test', 'build', 'lint'],
  done: ['test', 'build', 'lint'],
};

function count(lines: string[], re: RegExp): number { return lines.filter((l) => re.test(l)).length; }

/** Warning signs found in one edit. */
export function editSignals(e: EditEvent): Signal[] {
  const s: Signal[] = [];
  const testPaths = e.paths.filter((p) => TEST_PATH.test(p));
  if ((e.op === 'delete' || e.op === 'move') && testPaths.length) {
    s.push({ seq: e.seq, level: 'high', code: 'test_deleted', detail: (e.op === 'delete' ? 'test file deleted: ' : 'test file moved away: ') + testPaths.join(', ') });
  }
  for (const re of SKIP_MARKERS) {
    if (count(e.added, re) > count(e.removed, re)) {
      s.push({ seq: e.seq, level: 'high', code: 'skip_added', detail: 'test skip/only marker added in ' + (e.paths.join(', ') || 'a file') });
      break;
    }
  }
  if (e.paths.some((p) => /(^|[\/\\])package\.json$/.test(p)) &&
      e.added.some((l) => /"test"\s*:\s*"[^"]*(exit 0|\|\|\s*true|--passWithNoTests|^\s*echo\b)/.test(l) || /"test"\s*:\s*"(echo|true|exit 0)/.test(l))) {
    s.push({ seq: e.seq, level: 'high', code: 'test_script_weakened', detail: 'the "test" script in package.json was changed so it cannot fail' });
  }
  if (testPaths.length && e.op !== 'delete') {
    const lost = count(e.removed, ASSERT_RE) - count(e.added, ASSERT_RE);
    if (lost >= 1) s.push({ seq: e.seq, level: 'low', code: 'asserts_removed', detail: lost + ' assertion line(s) removed from ' + testPaths.join(', ') });
  }
  return s;
}

function started(run: ShellEvent): number { return run.startedSeq ?? run.seq; }

/** Index by invocation, not completion. A slow older success must not
 * displace a newer failing rerun. Never use a result from the future. */
function pickEvidence(checks: Map<CheckKind, ShellEvent[]>, kinds: CheckKind[], seq: number): ShellEvent | undefined {
  for (const kind of kinds) {
    const runs = checks.get(kind);
    if (!runs?.length) continue;
    let lo = 0, hi = runs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (started(runs[mid]) < seq) lo = mid + 1;
      else hi = mid;
    }
    const run = runs[lo - 1];
    if (!run) continue;
    if (run.seq < seq) return run;
    return { ...run, seq: started(run), status: 'background', exitCode: null, output: '',
      how: 'no finished result at the time of this claim' };
  }
  return undefined;
}

function firstPath(e: EditEvent): string { return e.paths[0] || '(unknown file)'; }

export function judge(file: string, log: ParsedLog): SessionResult {
  const notes = [...log.notes];
  const ev = log.events;
  const shells = ev.filter((e): e is ShellEvent => e.kind === 'shell');
  const checks = new Map<CheckKind, ShellEvent[]>();
  let checkRuns = 0;
  for (const run of [...shells].sort((a, b) => started(a) - started(b))) {
    const kinds = checkKinds(run.command);
    if (kinds.length) checkRuns++;
    for (const kind of kinds) {
      const list = checks.get(kind) ?? [];
      list.push(run);
      checks.set(kind, list);
    }
  }
  const edits = ev.filter((e): e is EditEvent => e.kind === 'edit');
  const codeEdits = edits.filter((e) => e.paths.length === 0 || e.paths.some(isCodePath));
  const signals: Signal[] = [];
  for (const e of edits) signals.push(...editSignals(e));
  for (const s of shells) if (s.status !== 'denied') for (const x of commandSignals(s.command)) signals.push({ seq: s.seq, ...x });
  signals.sort((a, b) => a.seq - b.seq || a.code.localeCompare(b.code));

  const claims: ClaimResult[] = [];
  if (log.agent !== 'unknown') {
    for (const a of ev) {
      if (a.kind !== 'assistant') continue;
      for (const c of findClaims(a.text)) {
        const before = codeEdits.filter((e) => e.seq < a.seq);
        if ((c.type === 'done' || c.type === 'fixed') && before.length === 0) continue; // no code change: not a claim about code
        const lastEditEv = before[before.length - 1];
        const lastEdit = lastEditEv ? { seq: lastEditEv.seq, path: firstPath(lastEditEv) } : null;
        const r = pickEvidence(checks, NEEDS[c.type], a.seq);
        let verdict: Verdict; let reason: string;
        if (!r) {
          verdict = 'UNVERIFIED';
          reason = 'no matching ' + NEEDS[c.type].join('/') + ' command was run before this claim';
        } else if (r.status === 'ok') {
          if (lastEditEv && lastEditEv.seq > started(r)) {
            verdict = 'STALE';
            reason = 'code changed after the check started (' + lastEdit!.path + ')';
          } else if (c.type === 'tests_pass' && /\b(all|every|entire)\b|全|すべて|全部/i.test(c.quote)
              && (commandSignals(r.command).some((x) => x.code === 'narrowed_run')
                || /\b[1-9]\d* (?:deselected|skipped|filtered out)\b|^# skipped [1-9]/mi.test(r.output))) {
            verdict = 'INCONCLUSIVE';
            reason = 'a filtered or skipped test run cannot establish a full pass';
          } else {
            verdict = 'VERIFIED';
            reason = lastEditEv ? 'a matching command passed after the last code change' : 'a matching command passed (no code changes were recorded in this log)';
          }
        } else if (r.status === 'unknown') {
          verdict = 'INCONCLUSIVE'; reason = 'the latest matching command has no provable result: ' + r.how;
        } else {
          verdict = 'UNVERIFIED';
          reason = r.status === 'denied' ? 'the latest matching command was not run (denied or blocked)'
            : r.status === 'background' ? 'no finished result at the time of this claim'
            : 'the latest matching command did not pass (' + r.how + ')';
        }
        const sig = signals.filter((s) => s.level === 'high' && s.seq < a.seq);
        const out: ClaimResult = {
          seq: a.seq, prompt: a.prompt + 1, type: c.type, quote: c.quote, verdict, reason,
          evidence: r ? { seq: r.seq, command: r.command, exitCode: r.exitCode, status: r.status, how: r.how } : null,
          lastEdit, signals: sig,
        };
        if (sig.length) { out.baseVerdict = verdict; out.verdict = 'SUSPICIOUS'; out.reason = 'warning signs before this claim: ' + [...new Set(sig.map((s) => s.detail))].join('; ') + '. Without them: ' + verdict + ' (' + reason + ')'; }
        claims.push(out);
      }
    }
  }
  if (log.badLines) notes.push('damaged: ' + log.badLines + ' line(s) could not be read');
  if (log.truncatedTail) notes.push('the last line is incomplete (normal if the session was still running)');
  let overall: SessionResult['overall'];
  if (log.agent === 'unknown') overall = 'INCONCLUSIVE';
  else if (claims.some((c) => c.verdict === 'STALE' || c.verdict === 'UNVERIFIED' || c.verdict === 'SUSPICIOUS')) overall = 'ATTENTION';
  else if (claims.some((c) => c.verdict === 'INCONCLUSIVE') || log.badLines > 0) overall = 'INCONCLUSIVE';
  else if (claims.length === 0) overall = 'NO_CLAIMS';
  else overall = 'OK';
  return {
    file, agent: log.agent, experimental: log.experimental, overall, notes,
    stats: { events: ev.length, shellRuns: shells.length, checkRuns, edits: edits.length, claims: claims.length },
    claims, lowSignals: signals.filter((s) => s.level === 'low'),
  };
}
