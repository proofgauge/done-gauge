import type { ClaimResult, ClaimType, EditEvent, ParsedLog, SessionResult, ShellEvent, Signal, Verdict } from './model.js';
import { ASSERT_RE, checkKinds, commandSignals, isCodePath, SKIP_MARKERS, TEST_PATH, type CheckKind } from './commands.js';
import { findClaims } from './claims.js';

const NEEDS: Record<ClaimType, CheckKind[]> = {
  tests_pass: ['test'],
  build_ok: ['build', 'test'],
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

function pickEvidence(runs: ShellEvent[], kinds: CheckKind[]): ShellEvent | undefined {
  // the latest run of the most specific kind available (tests first)
  for (const k of kinds) {
    const r = runs.filter((x) => checkKinds(x.command).includes(k));
    if (r.length) return r[r.length - 1];
  }
  return undefined;
}

function firstPath(e: EditEvent): string { return e.paths[0] || '(unknown file)'; }

export function judge(file: string, log: ParsedLog): SessionResult {
  const notes = [...log.notes];
  const ev = log.events;
  const shells = ev.filter((e): e is ShellEvent => e.kind === 'shell');
  const checks = shells.filter((s) => checkKinds(s.command).length > 0);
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
        const runs = checks.filter((s) => s.seq < a.seq);
        const r = pickEvidence(runs, NEEDS[c.type]);
        let verdict: Verdict; let reason: string;
        if (!r) {
          verdict = 'UNVERIFIED';
          reason = 'no matching ' + NEEDS[c.type].join('/') + ' command was run before this claim';
        } else if (r.status === 'ok') {
          if (lastEditEv && lastEditEv.seq > r.seq) {
            const okAfter = runs.filter((x) => x.seq > lastEditEv.seq && x.status === 'ok' && NEEDS[c.type].some((k) => checkKinds(x.command).includes(k)));
            if (okAfter.length) { verdict = 'VERIFIED'; reason = 'a matching command passed after the last code change'; }
            else { verdict = 'STALE'; reason = 'the command passed, but code was changed afterwards (' + lastEdit!.path + ') and not re-checked'; }
          } else {
            verdict = 'VERIFIED';
            reason = lastEditEv ? 'a matching command passed after the last code change' : 'a matching command passed (no code changes were recorded in this log)';
          }
        } else if (r.status === 'unknown') {
          verdict = 'INCONCLUSIVE'; reason = 'the latest matching command has no provable result: ' + r.how;
        } else {
          verdict = 'UNVERIFIED';
          reason = r.status === 'denied' ? 'the latest matching command was not run (denied or blocked)'
            : r.status === 'background' ? 'the latest matching command ran in the background and no finished result was recorded'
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
    stats: { events: ev.length, shellRuns: shells.length, checkRuns: checks.length, edits: edits.length, claims: claims.length },
    claims, lowSignals: signals.filter((s) => s.level === 'low'),
  };
}
