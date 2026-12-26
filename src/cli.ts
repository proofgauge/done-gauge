#!/usr/bin/env node
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { auditPath, DEMO_DIR, UsageError } from './audit.js';
import { latestSessions } from './discover.js';
import { parseKinds, writeReports, type ReportKind } from './output.js';
import { renderText } from './report.js';
import { mask } from './mask.js';
import { VERSION } from './version.js';
import type { Lang } from './i18n.js';
import { runInteractive } from './interactive.js';

const HELP = [
  'done-gauge ' + VERSION + ': check an AI coding agent\'s "tests pass / fixed / done" claims against its own session log.',
  '',
  'Usage:',
  '  done-gauge <log-file | session-folder | folder-of-sessions> [options]',
  '  done-gauge --latest            check the newest Grok Build / Codex CLI / Claude Code session on this computer',
  '  done-gauge --demo              check a bundled sample log and write an HTML report (no setup needed)',
  '  done-gauge --interactive | -i  guided mode for beginners (Japanese / English)',
  '',
  'Options:',
  '  --report <list>   save reports: html, md, json, text or all (comma separated)',
  '  --out <folder>    where to save reports (default: ./done-gauge-report)',
  '  --latest          with a folder: check only the newest log in it',
  '  --max <n>         with a folder: check at most n logs (default 50, newest first)',
  '  --lang <en|ja>    language of the output (default: from your system)',
  '  --allow-no-claims exit 0 instead of 2 when no claims were found',
  '  --quiet           print only the final line',
  '  --version, --help',
  '',
  'Exit codes: 0 OK | 1 ATTENTION (stale, unbacked or suspicious claim) | 2 INCONCLUSIVE or no claims | 3 usage or input error',
  'Everything runs offline. No API key. Secrets and home paths are masked in all output.',
].join('\n');

export interface CliIO { out: (s: string) => void; err: (s: string) => void; env: NodeJS.ProcessEnv; cwd: string }

export function detectLang(env: NodeJS.ProcessEnv): Lang {
  const v = env.DONE_GAUGE_LANG || env.LC_ALL || env.LC_MESSAGES || env.LANG || '';
  return /^ja/i.test(v) ? 'ja' : 'en';
}

export async function main(argv: string[], io: CliIO, stdio?: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream }): Promise<number> {
  let lang: Lang = detectLang(io.env);
  let kinds: ReportKind[] = [];
  let out = '';
  let latest = false; let demo = false; let interactive = false; let quiet = false; let allowNoClaims = false;
  let max: number | undefined;
  const targets: string[] = [];
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i]!;
      const next = () => { const v = argv[++i]; if (v === undefined) throw new UsageError(a + ' needs a value'); return v; };
      if (a === '--help' || a === '-h') { io.out(HELP + '\n'); return 0; }
      else if (a === '--version' || a === '-v') { io.out(VERSION + '\n'); return 0; }
      else if (a === '--report') { try { kinds = parseKinds(next()); } catch (e) { throw new UsageError((e as Error).message); } }
      else if (a === '--out') out = next();
      else if (a === '--lang') { const v = next(); if (v !== 'en' && v !== 'ja') throw new UsageError('--lang must be en or ja'); lang = v; }
      else if (a === '--latest') latest = true;
      else if (a === '--demo') demo = true;
      else if (a === '--interactive' || a === '-i') interactive = true;
      else if (a === '--quiet' || a === '-q') quiet = true;
      else if (a === '--allow-no-claims') allowNoClaims = true;
      else if (a === '--max') { const n = Number(next()); if (!Number.isInteger(n) || n < 1) throw new UsageError('--max must be a positive whole number'); max = n; }
      else if (a.startsWith('-')) throw new UsageError('unknown option: ' + a + ' (see --help)');
      else targets.push(a);
    }
    if (interactive) {
      return await runInteractive({ input: stdio?.input ?? process.stdin, output: stdio?.output ?? process.stdout, env: io.env, cwd: io.cwd, lang: argv.includes('--lang') ? lang : undefined });
    }
    if (targets.length > 1) throw new UsageError('give one file or folder at a time');
    let target = targets[0];
    if (demo) {
      if (target) throw new UsageError('--demo does not take a path');
      target = DEMO_DIR;
      if (!kinds.length) kinds = ['html', 'md', 'json', 'text'];
      if (!out) out = 'done-gauge-demo-report';
    } else if (!target && latest) {
      const s = await latestSessions(1, io.env);
      if (!s.length) throw new UsageError('no session logs were found in the usual folders (~/.grok/sessions, ~/.codex/sessions, ~/.claude/projects). Give a path instead.');
      target = s[0]!.file;
      latest = false;
    }
    if (!target) { io.err(HELP + '\n'); return 3; }
    const abs = path.resolve(io.cwd, target);
    const result = await auditPath(abs, { latest, max, allowNoClaims, displayBase: demo ? DEMO_DIR : undefined });
    const text = renderText(result, lang);
    if (quiet) io.out(text.split('\n').filter((l) => /^(Result|結果):/.test(l)).join('\n') + '\n');
    else io.out(text);
    if (kinds.length) {
      const dir = path.resolve(io.cwd, out || 'done-gauge-report');
      const files = await writeReports(result, kinds, dir, lang, abs);
      if (!quiet) io.out((lang === 'ja' ? 'レポートを保存しました：' : 'Reports saved:') + '\n' + files.map((f) => '  ' + mask(f)).join('\n') + '\n');
    }
    // The demo is a showcase: it ends with 0 so "npm run demo" does not print an error.
    return demo ? 0 : result.exitCode;
  } catch (e) {
    if (e instanceof UsageError) { io.err('done-gauge: ' + mask(e.message) + '\n'); return 3; }
    io.err('done-gauge: internal error: ' + mask(String((e as Error)?.stack || e)) + '\n');
    return 3;
  }
}

// npm exposes the executable through a symlink on Unix. Node resolves
// import.meta.url to its target but keeps the link name in argv[1].
const isMain = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch { return false; }
})();
if (isMain) {
  // Piping into "head" or "grep -m" closes stdout early; that is not an error.
  for (const st of [process.stdout, process.stderr]) st.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EPIPE') process.exit(process.exitCode ?? 0); throw e; });
  main(process.argv.slice(2), { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s), env: process.env, cwd: process.cwd() })
    .then((code) => { process.exitCode = code; });
}
