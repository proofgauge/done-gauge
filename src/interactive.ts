import { promises as fs } from 'node:fs';
import path from 'node:path';
import { auditPath, cleanPath, DEMO_DIR, UsageError } from './audit.js';
import { latestSessions } from './discover.js';
import { ALL_KINDS, writeReports } from './output.js';
import { renderText } from './report.js';
import { mask } from './mask.js';
import { AGENT_TEXT, type Lang } from './i18n.js';

export interface InteractiveOptions { input: NodeJS.ReadableStream; output: NodeJS.WritableStream; env: NodeJS.ProcessEnv; cwd: string; lang?: Lang }

const T = {
  en: {
    title: 'done-gauge: guided mode',
    intro: [
      'This checks whether an AI coding agent\'s "all tests pass", "fixed" or "done" really is backed by its own session log.',
      'A session log is the file where the agent records everything it said and every command it ran.',
      'Everything stays on this computer. Press Enter to accept the answer shown in [brackets].',
    ],
    what: 'Step 1/2. What do you want to check?\n  1) Try the demo (a sample log, takes 5 seconds)\n  2) My latest session on this computer (Grok Build, Codex CLI or Claude Code)\n  3) A log file or folder I choose (drag it into this window)\n  [1] > ',
    pick: 'Which session? Type its number. [1] > ',
    none: 'No session logs were found in the usual folders (~/.grok/sessions, ~/.codex/sessions, ~/.claude/projects).',
    askPath: 'Drag the log file (.jsonl) or its folder into this window, or paste its path, then press Enter.\n  > ',
    missing: (p: string) => 'Cannot find: ' + p + '\n  Check the path and try again.',
    bad: 'Please type one of the numbers shown.',
    out: (d: string) => 'Step 2/2. Where should the report be saved? [' + d + ']\n  > ',
    running: 'Checking now...',
    open: 'Open this file in your browser to read the report:',
    folder: 'All report files are in:',
    tooMany: 'Too many answers did not fit. Nothing was checked.',
    noInput: 'No answer received. Nothing was checked.',
    error: 'The check could not start:',
    exitNote: 'Guided mode always ends with exit code 0 when the check ran. For CI exit codes, use the command line (see README).',
  },
  ja: {
    title: 'done-gauge ガイドモード',
    intro: [
      'AIコーディングエージェントの「テストは全部通りました」「修正しました」「完了しました」が、本当にセッションログで裏付けられているかを確かめます。',
      'セッションログとは、エージェントが話した内容や実行したコマンドを記録しているファイルのことです。',
      'すべてこのパソコンの中だけで行います。[かっこ] の答えでよければ、そのままEnterを押してください。',
    ],
    what: 'ステップ1/2　何を確かめますか？\n  1) まずはデモを試す（サンプルのログ・5秒で終わります）\n  2) このパソコンの最新のセッション（Grok Build / Codex CLI / Claude Code）\n  3) 自分で選ぶログファイルまたはフォルダ（この画面にドラッグ）\n  [1] > ',
    pick: 'どのセッションにしますか？番号を入力してください。[1] > ',
    none: 'いつもの場所（~/.grok/sessions、~/.codex/sessions、~/.claude/projects）にセッションログが見つかりませんでした。',
    askPath: 'ログファイル（.jsonl）かそのフォルダをこの画面にドラッグするか、場所（パス）を貼り付けて、Enterを押してください。\n  > ',
    missing: (p: string) => '見つかりません：' + p + '\n  場所（パス）を確かめて、もう一度入力してください。',
    bad: '表示されている番号のどれかを入力してください。',
    out: (d: string) => 'ステップ2/2　レポートの保存先フォルダ [' + d + ']\n  > ',
    running: '確かめています...',
    open: 'このファイルをブラウザで開くと、レポートが読めます：',
    folder: 'レポート一式の保存先：',
    tooMany: '入力が合わなかったため、何も確かめずに終了します。',
    noInput: '入力がなかったため、何も確かめずに終了します。',
    error: '確認を始められませんでした：',
    exitNote: 'ガイドモードは、確認が実行できれば終了コード0で終わります。CIで使う終了コードはコマンド版をご利用ください（READMEを参照）。',
  },
};

/** Reads answers line by line; works with a keyboard and with piped input (tests). */
class LineReader {
  private buf = '';
  private lines: string[] = [];
  private ended = false;
  private waiters: Array<(v: string | null) => void> = [];
  constructor(input: NodeJS.ReadableStream) {
    input.setEncoding?.('utf8');
    input.on('data', (d: string | Buffer) => { this.buf += d.toString(); this.drain(); });
    input.on('end', () => { if (this.buf) { this.lines.push(this.buf); this.buf = ''; } this.ended = true; this.drain(); });
    input.resume?.();
  }
  private drain() {
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) { this.lines.push(this.buf.slice(0, i).replace(/\r$/, '')); this.buf = this.buf.slice(i + 1); }
    while (this.waiters.length && (this.lines.length || this.ended)) this.waiters.shift()!(this.lines.length ? this.lines.shift()! : null);
  }
  next(): Promise<string | null> {
    return new Promise((res) => { this.waiters.push(res); this.drain(); });
  }
}

export async function runInteractive(o: InteractiveOptions): Promise<number> {
  try { return await wizard(o); } finally { (o.input as { pause?: () => void }).pause?.(); }
}

async function wizard(o: InteractiveOptions): Promise<number> {
  const w = (s: string) => { o.output.write(s); };
  const reader = new LineReader(o.input);
  const ask = async (q: string): Promise<string | null> => { w(q); const a = await reader.next(); if (a !== null && !(o.input as { isTTY?: boolean }).isTTY) w('\n'); return a; };
  let lang: Lang = o.lang ?? (/^ja/i.test(o.env.LANG || o.env.LC_ALL || '') ? 'ja' : 'en');
  if (!o.lang) {
    const def = lang === 'ja' ? '1' : '2';
    const a = await ask('Language / 言語: 1) 日本語  2) English [' + def + '] > ');
    if (a === null) { w(T[lang].noInput + '\n'); return 3; }
    const v = a.trim() || def;
    lang = v === '1' || /^ja|日本/.test(v) ? 'ja' : 'en';
  }
  const t = T[lang];
  w('\n' + t.title + '\n' + t.intro.map((l) => '  ' + l).join('\n') + '\n\n');

  let target: string | null = null;
  let demo = false;
  for (let tries = 0; tries < 3 && !target; tries++) {
    const a = await ask(t.what);
    if (a === null) { w(t.noInput + '\n'); return 3; }
    const v = a.trim() || '1';
    if (v === '1') { target = DEMO_DIR; demo = true; break; }
    if (v === '2') {
      const list = await latestSessions(5, o.env);
      if (!list.length) { w(t.none + '\n'); continue; }
      list.forEach((s, i) => w('  ' + (i + 1) + ') ' + AGENT_TEXT[s.agent] + ' · ' + new Date(s.mtimeMs).toLocaleString(lang === 'ja' ? 'ja-JP' : 'en-US') + ' · ' + mask(s.project) + '\n'));
      for (let k = 0; k < 3 && !target; k++) {
        const p = await ask(t.pick);
        if (p === null) { w(t.noInput + '\n'); return 3; }
        const n = Number(p.trim() || '1');
        if (Number.isInteger(n) && n >= 1 && n <= list.length) target = list[n - 1]!.file; else w(t.bad + '\n');
      }
      if (!target) { w(t.tooMany + '\n'); return 3; }
      break;
    }
    if (v === '3' || v.length > 1) {
      let first = v.length > 1 ? v : null;
      for (let k = 0; k < 3 && !target; k++) {
        const p = first ?? (await ask(t.askPath));
        first = null;
        if (p === null) { w(t.noInput + '\n'); return 3; }
        const c = cleanPath(p);
        if (!c) continue;
        const abs = path.resolve(o.cwd, c);
        try { await fs.stat(abs); target = abs; } catch { w(t.missing(mask(c)) + '\n'); }
      }
      if (!target) { w(t.tooMany + '\n'); return 3; }
      break;
    }
    w(t.bad + '\n');
  }
  if (!target) { w(t.tooMany + '\n'); return 3; }
  const defOut = demo ? './done-gauge-demo-report' : './done-gauge-report';
  const outAns = await ask(t.out(defOut));
  if (outAns === null) { w(t.noInput + '\n'); return 3; }
  const outDir = path.resolve(o.cwd, cleanPath(outAns) || defOut);
  w(t.running + '\n\n');
  try {
    const result = await auditPath(target, { displayBase: demo ? DEMO_DIR : undefined });
    w(renderText(result, lang) + '\n');
    const files = await writeReports(result, ALL_KINDS, outDir, lang, target);
    w(t.open + '\n  ' + mask(files.find((f) => f.endsWith('.html'))!) + '\n' + t.folder + '\n  ' + mask(outDir) + '\n\n' + t.exitNote + '\n');
    return 0;
  } catch (e) {
    w(t.error + ' ' + mask(e instanceof UsageError ? e.message : String(e)) + '\n');
    return 3;
  }
}
