/** Shell command understanding: which commands are checks, which write files, which weaken checks. */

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

/** Splits a command line into simple segments at && || ; | and newlines (quotes are respected roughly). */
export function segments(command: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '\n' || c === ';' || c === '|' || c === '&') {
      if (c === '&' && command[i + 1] !== '&' && command[i - 1] !== '&' && command[i - 1] !== '>' && command[i + 1] !== '>') { cur += c; continue; }
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function stripEnvAndWrappers(seg: string): string {
  let s = seg.trim();
  s = s.replace(/^(\w+=("[^"]*"|'[^']*'|\S*)\s+)+/, '');
  s = s.replace(/^(time|sudo|nice|timeout\s+\S+|cd\s+\S+\s*&&)\s+/, '');
  return s;
}

/** Which kinds of check a command contains. echo/printf text is ignored. */
export function checkKinds(command: string): CheckKind[] {
  const kinds = new Set<CheckKind>();
  for (const raw of segments(command)) {
    const seg = stripEnvAndWrappers(raw);
    if (/^(echo|printf|cat|grep|rg|ls|head|tail|less|git\s+(log|show|diff|status))\b/.test(seg)) continue;
    if (TEST_RES.some((r) => r.test(seg))) kinds.add('test');
    if (BUILD_RES.some((r) => r.test(seg))) kinds.add('build');
    if (LINT_RES.some((r) => r.test(seg))) kinds.add('lint');
  }
  return [...kinds].sort();
}

/** True when the exit code of the check is hidden: piped into another command (without pipefail) or forced with || true. */
export function exitHidden(command: string): 'pipe' | 'forced' | null {
  if (/\|\|\s*(true|:|exit\s+0)\b/.test(command) || /;\s*(true|exit\s+0)\s*$/.test(command)) return 'forced';
  if (/pipefail/.test(command)) return null;
  // a single | (not ||) after the check command
  if (/[^|]\|[^|]/.test(command.replace(/"[^"]*"|'[^']*'/g, ''))) return 'pipe';
  return null;
}

/** Judges a check run from its printed output when the exit code cannot be trusted. */
export function judgeFromOutput(output: string): 'ok' | 'fail' | 'unknown' {
  const t = output || '';
  const fail = /\b([1-9]\d*)\s+(failed|failing|failures?|errors?)\b/i.test(t) ||
    /^#\s*fail\s+[1-9]/m.test(t) || /\bFAIL(ED)?\b/.test(t) || /npm ERR!|ELIFECYCLE|Tests? failed|error TS\d+/i.test(t) ||
    /^not ok\b/m.test(t);
  if (fail) return 'fail';
  const ok = /\b\d+\s+(passed|passing)\b/i.test(t) || /^#\s*pass\s+\d+/m.test(t) || /\btest result: ok\b/.test(t) ||
    /^ok\s+\S+/m.test(t) || /\bTests:\s+\d+\s+passed/.test(t) || /\bAll tests passed\b/i.test(t);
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

/** Files a shell command writes or deletes (best effort). */
export function shellWrites(command: string): ShellWrite[] {
  const out: ShellWrite[] = [];
  for (const raw of segments(command)) {
    const seg = stripEnvAndWrappers(raw);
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
  if (kinds.includes('test') && /\s(-k|--testNamePattern|-t|--grep|-run|--filter|--only)\s/.test(command + ' ')) {
    s.push({ level: 'low', code: 'narrowed_run', detail: 'only part of the tests was run (filter option)' });
  }
  if (/\b(sed|perl)\b/.test(command) && SKIP_MARKERS.some((r) => r.test(command))) {
    s.push({ level: 'high', code: 'skip_added', detail: 'a shell command inserted a test skip marker' });
  }
  return s;
}
