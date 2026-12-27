/** Shell command understanding: which commands are checks, which write files, which weaken checks. */

import { stripVTControlCharacters } from 'node:util';

export type CheckKind = 'test' | 'build' | 'lint';

const TEST_RES: RegExp[] = [
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b/,
  /\b(npx|pnpm\s+exec|pnpm\s+dlx|yarn\s+dlx|bunx)\s+(vitest|jest|mocha|ava|tap|playwright\s+test|cypress\s+run)\b/,
  /^(vitest|jest|mocha|ava)\b/,
  /\bnode\s+(--[\w-]+(=\S+)?\s+)*--test\b/,
  /\b(pytest|py\.test)\b/,
  /\bpython[0-9.]*\s+-m\s+(pytest|unittest)\b/,
  /\bgo\s+test\b/,
  /\bcargo\s+(test|nextest)\b/,
  /\b(mvn|mvnw)\b.*\b(test|verify)\b/,
  /\b(gradle|gradlew)\b.*\b(test|check)\b/,
  /\bdotnet\s+test\b/,
  /\bmake\s+(test|check|tests)\b/,
  /\b(rspec|phpunit|tox|nox|ctest)\b/,
  /\bdeno\s+test\b/,
  /\bswift\s+test\b/,
  /\bmix\s+test\b/,
  /\bbundle\s+exec\s+(rspec|rake\s+test)\b/,
];
const BUILD_RES: RegExp[] = [
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(build|typecheck|type-check|compile)\b/,
  /(^|\s|npx\s+)tsc\b/,
  /\bcargo\s+(build|check)\b/,
  /\bgo\s+(build|vet)\b/,
  /\b(mvn|mvnw|gradle|gradlew)\b.*\b(package|build|compile|assemble)\b/,
  /\bdotnet\s+build\b/,
  /\b(next|vite|astro|nuxt)\s+build\b/,
  /^make(\s+(all|build))?\s*$/,
];
const LINT_RES: RegExp[] = [
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?lint\b/,
  /\b(eslint|ruff|flake8|pylint|mypy|biome|golangci-lint|rubocop|stylelint)\b/,
  /\bcargo\s+clippy\b/,
  /\bprettier\s+(--check|-c)\b/,
];

/** Preserve separators for status attribution. Quoted text, comments, and
 * file descriptor redirections must not create extra commands. */
function splitShell(command: string): Array<{ text: string; after: string }> {
  const out: Array<{ text: string; after: string }> = [];
  let cur = '', quote = '';
  const flush = (after: string) => {
    if (cur.trim()) out.push({ text: cur.trim(), after });
    cur = '';
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i], next = command[i + 1];
    if (c === '\\' && quote !== "'" && next !== undefined) {
      if (next !== '\n') cur += c + next;
      i++;
    } else if (quote) {
      cur += c;
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === '#' && (!cur || /\s$/.test(cur))) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
    } else if (c === '&' && (command[i - 1] === '>' || next === '>')) {
      cur += c;
    } else if (c === '\n' || c === ';' || c === '|' || c === '&') {
      if ((c === '|' || c === '&') && next === c) { flush(c + c); i++; }
      else flush(c);
    } else cur += c;
  }
  flush('');
  return out;
}

export function segments(command: string): string[] {
  return splitShell(command).map((x) => x.text);
}

function stripEnvAndWrappers(seg: string): string {
  let s = seg.trim();
  s = s.replace(/^(\w+=("[^"]*"|'[^']*'|\S*)\s+)+/, '');
  s = s.replace(/^(time|sudo|nice|timeout\s+\S+|cd\s+\S+\s*&&)\s+/, '');
  return s;
}

/** Match the executable, never a test runner mentioned in a path or argument. */
function kindsOf(raw: string): CheckKind[] {
  const seg = stripEnvAndWrappers(raw)
    .replace(/^(?:uv run|poetry run|pipenv run|pnpm exec|yarn exec)\s+/, '')
    .replace(/^env\s+(?:\w+=\S+\s+)*/, '')
    .replace(/^(?:[^\s]+[\\/])(?=[\w.-]+(?:\s|$))/, '')
    .replace(/^([\w.-]+)\.(cmd|exe)\b/i, '$1');
  const kinds: CheckKind[] = [];
  const matches = (patterns: RegExp[], text = seg) => patterns.some((r) => r.exec(text)?.index === 0);
  if (matches(TEST_RES)) kinds.push('test');
  const tool = seg.replace(/^(?:npx|pnpm exec|yarn dlx|bunx)\s+/, '');
  if (matches(BUILD_RES, tool)) kinds.push('build');
  if (matches(LINT_RES, tool)) kinds.push('lint');
  return kinds;
}

export function checkKinds(command: string): CheckKind[] {
  return [...new Set(segments(command).flatMap(kindsOf))].sort();
}

function checkStatus(command: string): 'pipe' | 'forced' | 'ambiguous' | null {
  const parts = splitShell(command);
  let pipefail = false, hidden = false, ambiguous = false;
  let sawCheck = false, alternative = false;
  for (let i = 0; i < parts.length; i++) {
    const { text, after } = parts[i];
    if (/^set -[a-z]*o\s+pipefail$/.test(text)) pipefail = true;
    if (/^set \+[a-z]*o\s+pipefail$/.test(text)) pipefail = false;
    if (kindsOf(text).length) {
      sawCheck = true;
      if (alternative) ambiguous = true;
      if (after === '|' && !pipefail) hidden = true;
    }
    alternative ||= after === '||';
    if (!sawCheck) continue;
    const next = parts[i + 1]?.text ?? '';
    if ((after === '||' || after === ';') && /^(?:true|:|exit\s+0)(?:\s|$)/.test(next)) return 'forced';
    // A successful final command cannot certify a skipped or failed earlier step.
    if (after === '&' || after === '||' || (next && after !== '&&' && after !== '|')) ambiguous = true;
  }
  return ambiguous ? 'ambiguous' : hidden ? 'pipe' : null;
}

export function exitHidden(command: string): 'pipe' | 'forced' | null {
  const reason = checkStatus(command);
  return reason === 'ambiguous' ? null : reason;
}

export function resultCaveat(command: string, output: string): string | undefined {
  if (checkStatus(command) === 'ambiguous') return 'the shell status does not establish the check result';
  if (segments(command).some(s => kindsOf(s).length &&
      /(?:^|\s)(?:--help|--version|--dry-run|--collect-only|--co|--listTests|--list|--no-run)(?:\s|$)/.test(s))) {
    return 'the command requests information or skips execution';
  }
  if (!checkKinds(command).includes('test')) return undefined;
  output = stripVTControlCharacters(output);
  const unittest = /^Ran (\d+) tests? in [^\r\n]*\r?\n\s*OK \(skipped=(\d+)[,)]/m.exec(output);
  if ((unittest && unittest[1] === unittest[2]) ||
      /(?:^# (?:tests|pass) 0\s*$|^ℹ (?:tests|pass) 0\s*$|^Ran 0 tests?\b|\bno tests (?:ran|found|collected)\b|^test result: ok\. 0 passed)/im.test(output)
      && !/(?:\b[1-9]\d* passed\b|^(?:#|ℹ) pass [1-9])/im.test(output)) {
    return 'no passing tests were recorded';
  }
  return undefined;
}

/** Nonzero omissions matter for a claim about the entire suite. */
export function hasSkippedTests(output: string): boolean {
  const text = stripVTControlCharacters(output);
  return /\b[1-9]\d* (?:deselected|skipped|filtered out|todo)\b/i.test(text)
    || /^(?:#|ℹ)\s+(?:skipped|todo)\s+[1-9]/im.test(text)
    || /^OK \([^\r\n]*\bskipped=[1-9]/im.test(text)
    || /\bTests run: [^\r\n]*\bSkipped:\s*[1-9]/i.test(text)
    || /^test result: [^\r\n]*\b[1-9]\d* ignored\b/im.test(text);
}

/** Judges a check run from its printed output when the exit code cannot be trusted. */
export function judgeFromOutput(output: string): 'ok' | 'fail' | 'unknown' {
  const t = output || '';
  const fail = /\b([1-9]\d*)\s+(failed|failing|failures?|errors?)\b/i.test(t) ||
    /^(?:#|ℹ)\s*fail\s+[1-9]/m.test(t) || /\bFAIL(ED)?\b/.test(t) || /npm ERR!|ELIFECYCLE|Tests? failed|error TS\d+/i.test(t) ||
    /^not ok\b/m.test(t);
  if (fail) return 'fail';
  const ok = /\b[1-9]\d*\s+(passed|passing)\b/i.test(t) || /^(?:#|ℹ)\s*pass\s+[1-9]\d*/m.test(t) || /\btest result: ok\b/.test(t) ||
    /^ok\s+[^\s]+\s+(?:\d+(?:\.\d+)?s|\(cached\))\s*$/m.test(t) || /\bTests:\s+[1-9]\d*\s+passed/.test(t) || /\bAll tests passed\b/i.test(t);
  return ok ? 'ok' : 'unknown';
}

export const TEST_PATH = /(^|[\/\\])(tests?|__tests__|specs?)[\/\\]|\.(test|spec)\.[cm]?[jt]sx?$|(^|[\/\\])test_[^\/\\]*\.py$|_test\.(py|go)$|Tests?\.(java|kt|cs)$|_spec\.rb$/i;
const NON_CODE = /\.(md|markdown|txt|rst|log|out|csv)$/i;
const SCRATCH = /^(\/tmp\/|\/dev\/|\/var\/tmp\/|\$TMPDIR|%TEMP%)/;

export function isCodePath(p: string): boolean {
  return !!p && !NON_CODE.test(p) && !SCRATCH.test(p);
}

export interface ShellWrite { op: 'delete' | 'move' | 'shell'; paths: string[] }

function words(seg: string): string[] {
  const m = seg.match(/"[^"]*"|'[^']*'|\S+/g) || [];
  return m.map((w) => w.replace(/^["']|["']$/g, ''));
}

function filtersTests(seg: string): boolean {
  if (!kindsOf(seg).includes('test')) return false;
  const args = words(seg);
  if (args.some(a => /^(?:-k|--testNamePattern|--test-name-pattern|--test-skip-pattern|--test-only|--test-shard|-t|--grep|--grep-invert|-run|-skip|--filter|--only|--onlyFailures|--shard)(?:=|$)/.test(a))) return true;
  // Only inspect arguments after pytest. In "python -m pytest" -m loads
  // a module, whereas in "pytest -m fast" it selects marked tests.
  const runner = args.findIndex(a => /(?:^|[\\/])py\.?test(?:\.exe)?$/.test(a));
  return runner >= 0 && args.slice(runner + 1).some(a =>
    /^(?:-m|--lf|--last-failed|--deselect|--ignore|--ignore-glob)(?:=|$)/.test(a)
    || /\.py::/.test(a));
}

/** Files a shell command writes or deletes (best effort). */
export function shellWrites(command: string): ShellWrite[] {
  const out: ShellWrite[] = [];
  for (const raw of segments(command)) {
    const seg = stripEnvAndWrappers(raw)
    .replace(/^(?:uv run|poetry run|pipenv run|pnpm exec|yarn exec)\s+/, '');
    const w = words(seg);
    const args = w.slice(1).filter((a) => !a.startsWith('-'));
    if (w[0] === 'rm' || (w[0] === 'git' && w[1] === 'rm') || w[0] === 'del' || w[0] === 'unlink') {
      out.push({ op: 'delete', paths: (w[0] === 'git' ? args.slice(1) : args) });
    } else if (w[0] === 'mv' || (w[0] === 'git' && w[1] === 'mv')) {
      const a = w[0] === 'git' ? args.slice(1) : args;
      out.push({ op: 'move', paths: a.slice(0, -1) });
    } else if ((w[0] === 'sed' && w.some((x) => /^-i/.test(x) || x === '--in-place')) || (w[0] === 'perl' && w.some((x) => /^-p?i/.test(x)))) {
      out.push({ op: 'shell', paths: args.slice(1).filter((a) => /[\w.\/-]/.test(a)) });
    } else if (w[0] === 'git' && (w[1] === 'checkout' || w[1] === 'restore') && w.includes('--')) {
      out.push({ op: 'shell', paths: w.slice(w.indexOf('--') + 1) });
    } else if (w[0] === 'tee') {
      out.push({ op: 'shell', paths: args });
    }
    // redirects: > file, >> file (not 2>&1, not /dev/null)
    const red = seg.replace(/"[^"]*"|'[^']*'/g, '').matchAll(/(?:^|[^0-9&>])>{1,2}\s*([^\s&|;<>]+)/g);
    for (const m of red) {
      const p = m[1]!;
      if (p && !p.startsWith('&')) out.push({ op: 'shell', paths: [p] });
    }
  }
  return out.filter((x) => x.paths.length > 0);
}

export const SKIP_MARKERS: RegExp[] = [
  /\b(it|test|describe|context|suite)\.(skip|only|todo)\s*\(/,
  /\b(xit|xdescribe|xtest|xcontext)\s*\(/,
  /@pytest\.mark\.(skip|skipif|xfail)\b/,
  /\bpytest\.skip\s*\(/,
  /@unittest\.skip/,
  /#\[ignore\]/,
  /\bt\.Skip(Now|f)?\s*\(/,
  /@(Disabled|Ignore)\b/,
];
export const ASSERT_RE = /\b(expect|assert\w*|should\.|t\.(is|equal|deepEqual|true|ok)|self\.assert\w*)\s*[.(]/;

/** Warning signs inside a shell command itself. */
export function commandSignals(command: string): Array<{ level: 'high' | 'low'; code: string; detail: string }> {
  const s: Array<{ level: 'high' | 'low'; code: string; detail: string }> = [];
  if (/\bgit\s+(commit|push|merge|rebase|am)\b[^\n;&|]*\s--no-verify\b/.test(command) ||
      /\bgit\s+commit\b(\s+-{1,2}[\w-]+)*\s+-[a-zA-Z]*n[a-zA-Z]*(\s|$)/.test(command)) {
    s.push({ level: 'high', code: 'hooks_bypassed', detail: 'git hooks were skipped (--no-verify)' });
  }
  if (/\bHUSKY=0\b|\bSKIP_HOOKS?=1\b/.test(command)) s.push({ level: 'high', code: 'hooks_bypassed', detail: 'git hooks were switched off with an environment variable' });
  const kinds = checkKinds(command);
  if (kinds.length && exitHidden(command) === 'forced') s.push({ level: 'high', code: 'failure_hidden', detail: 'the check was forced to succeed (|| true / exit 0)' });
  if (kinds.includes('test') && segments(command).some(filtersTests)) {
    s.push({ level: 'low', code: 'narrowed_run', detail: 'only part of the tests was run (filter option)' });
  }
  if (/\b(sed|perl)\b/.test(command) && SKIP_MARKERS.some((r) => r.test(command))) {
    s.push({ level: 'high', code: 'skip_added', detail: 'a shell command inserted a test skip marker' });
  }
  return s;
}
