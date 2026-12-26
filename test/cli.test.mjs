import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { symlinkSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GrokLog, fake, tmp, writeLog } from './helpers.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
const run = (args, opts = {}) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: opts.cwd, input: opts.input, env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: '', DONE_GAUGE_LANG: '', ...(opts.env || {}) } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const SRC = '/srv/app/src/a.js';
const okLog = () => new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', 0).say('All tests pass.').text();
const staleLog = () => new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', 0).edit(SRC, 'b', 'c').say('All tests pass.').text();
const noClaimLog = () => new GrokLog().user('x', 0).say('Hello.').text();
const pendingLog = () => new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', null, '', { pending: true }).say('All tests pass.').text();

test('cli: --help and --version exit 0', () => {
  const h = run(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.out, /Exit codes/);
  assert.match(run(['--version']).out, /^\d+\.\d+\.\d+/);
});

test('cli: usage errors exit 3', () => {
  assert.equal(run([]).code, 3);
  assert.equal(run(['--bogus']).code, 3);
  assert.equal(run(['--report', 'pdf', 'x']).code, 3);
  const missing = run([path.join(tmp(), 'nope.jsonl')]);
  assert.equal(missing.code, 3);
  assert.match(missing.err, /done-gauge:/);
});

test('cli: exit codes 0 / 1 / 2 follow the overall result', () => {
  const d = tmp();
  assert.equal(run([writeLog(d, 'ok/updates.jsonl', okLog())]).code, 0);
  assert.equal(run([writeLog(d, 'stale/updates.jsonl', staleLog())]).code, 1);
  assert.equal(run([writeLog(d, 'pending/updates.jsonl', pendingLog())]).code, 2);
  const nc = writeLog(d, 'nc/updates.jsonl', noClaimLog());
  assert.equal(run([nc]).code, 2);
  assert.equal(run([nc, '--allow-no-claims']).code, 0);
});

test('cli: a folder of sessions is checked together, worst result first', () => {
  const d = tmp();
  writeLog(d, 'sessions/a/s1/updates.jsonl', okLog());
  writeLog(d, 'sessions/b/s2/updates.jsonl', staleLog());
  const r = run([path.join(d, 'sessions'), '--report', 'json', '--out', path.join(d, 'rep')]);
  assert.equal(r.code, 1);
  const j = JSON.parse(readFileSync(path.join(d, 'rep', 'report.json'), 'utf8'));
  assert.equal(j.schemaVersion, 1);
  assert.equal(j.sessions.length, 2);
  assert.equal(j.sessions[0].overall, 'ATTENTION');
  assert.ok(j.disclaimer);
  const latest = run([path.join(d, 'sessions'), '--latest', '--report', 'json', '--out', path.join(d, 'rep2')]);
  assert.equal(JSON.parse(readFileSync(path.join(d, 'rep2', 'report.json'), 'utf8')).sessions.length, 1);
  assert.ok([0, 1].includes(latest.code));
});

test('cli: --report all writes four files; --lang ja prints Japanese', () => {
  const d = tmp();
  const f = writeLog(d, 's/updates.jsonl', staleLog());
  const r = run([f, '--report', 'all', '--out', path.join(d, 'out'), '--lang', 'ja']);
  assert.equal(r.code, 1);
  assert.deepEqual(readdirSync(path.join(d, 'out')).sort(), ['report.html', 'report.json', 'report.md', 'report.txt']);
  assert.match(r.out, /結果/);
  assert.match(r.out, /免責/);
});

test('cli: --demo exits 0 and writes an offline HTML report', () => {
  const d = tmp();
  const r = run(['--demo'], { cwd: d });
  assert.equal(r.code, 0, r.err);
  for (const v of ['VERIFIED', 'STALE', 'UNVERIFIED', 'SUSPICIOUS']) assert.match(r.out, new RegExp(v));
  const html = readFileSync(path.join(d, 'done-gauge-demo-report', 'report.html'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.ok(!/<script/i.test(html));
});

test('cli: --latest finds the newest session in the usual folders', () => {
  const home = tmp();
  writeLog(home, '.grok/sessions/%2Fsrv%2Fmy-project/s1/updates.jsonl', staleLog());
  const r = run(['--latest'], { env: { DONE_GAUGE_HOME: home, GROK_HOME: '', CODEX_HOME: '', CLAUDE_CONFIG_DIR: '' } });
  assert.equal(r.code, 1, r.err);
  assert.match(r.out, /STALE/);
  const empty = run(['--latest'], { env: { DONE_GAUGE_HOME: tmp(), GROK_HOME: '', CODEX_HOME: '', CLAUDE_CONFIG_DIR: '' } });
  assert.equal(empty.code, 3);
});

test('cli: secrets and home paths are masked in the terminal and in every file', () => {
  const d = tmp();
  const tok = fake.github(); const key = fake.xai(); const mail = fake.email();
  const log = new GrokLog().user('x', 0).edit('/home/alice/app/src/a.js', 'a', 'b')
    .bash('XAI_API_KEY=' + key + ' GH_TOKEN=' + tok + ' npm test', 0).say('All tests pass, ' + mail).text();
  const f = writeLog(d, 's/updates.jsonl', log);
  const r = run([f, '--report', 'all', '--out', path.join(d, 'out')]);
  const outputs = [r.out, r.err, ...readdirSync(path.join(d, 'out')).map((n) => readFileSync(path.join(d, 'out', n), 'utf8'))];
  for (const o of outputs) {
    assert.ok(!o.includes(tok), 'github token leaked');
    assert.ok(!o.includes(key), 'xai key leaked');
    assert.ok(!o.includes(mail), 'email leaked');
    assert.ok(!o.includes('/home/alice'), 'home path leaked');
  }
});

test('cli: same input gives byte-identical reports', () => {
  const d = tmp();
  const f = writeLog(d, 's/updates.jsonl', staleLog());
  run([f, '--report', 'all', '--out', path.join(d, 'a')]);
  run([f, '--report', 'all', '--out', path.join(d, 'b')]);
  for (const n of ['report.html', 'report.json', 'report.md', 'report.txt']) assert.equal(readFileSync(path.join(d, 'a', n), 'utf8'), readFileSync(path.join(d, 'b', n), 'utf8'), n);
});

test('cli: --quiet prints only the result line', () => {
  const d = tmp();
  const r = run([writeLog(d, 's/updates.jsonl', okLog()), '--quiet']);
  assert.equal(r.code, 0);
  assert.equal(r.out.trim().split('\n').length, 1);
  assert.ok(existsSync(d));
});

test('cli: collection-only and hidden statuses cannot give CI a green result', () => {
  const dir = tmp();
  for (const command of ['pytest --collect-only', 'pytest; echo finished']) {
    const log = new GrokLog().user('check', 0).bash(command, 0).say('All tests passed.');
    const file = writeLog(dir, 'updates.jsonl', log.text());
    const result = run([file, '--lang', 'ja'], { cwd: dir });
    assert.equal(result.code, 2);
    assert.match(result.out, /情報の表示のみ|シェルの終了コード/);
  }
});

test('a blocked report keeps earlier reports intact', () => {
  const folder = tmp();
  const log = writeLog(folder, 'input.jsonl', okLog());
  const html = writeLog(folder, 'out/report.html', 'previous');
  const dest = path.join(folder, 'out');
  mkdirSync(path.join(dest, 'report.json'));
  const r = run([log, '--report', 'all', '--out', dest]);
  assert.equal(r.code, 3);
  assert.doesNotMatch(r.out, /Reports saved/);
  assert.equal(readFileSync(html, 'utf8'), 'previous');
  assert.deepEqual(readdirSync(dest).sort(), ['report.html', 'report.json']);
});

test('a log with a report filename is never replaced', () => {
  const dir = tmp();
  const text = okLog();
  const input = writeLog(dir, 'report.json', text);
  const r = run([input, '--report', 'all', '--out', dir]);
  assert.equal(r.code, 3);
  assert.match(r.err, /input log/);
  assert.deepEqual(readdirSync(dir), ['report.json']);
  assert.equal(readFileSync(input, 'utf8'), text);
});

test('late rename failure rolls an update back without orphan reports', async (t) => {
  const { promises: fs } = await import('node:fs');
  const { auditPath } = await import('../dist/audit.js');
  const { writeReports, ALL_KINDS } = await import('../dist/output.js');
  const dir = tmp();
  const input = writeLog(dir, 'input.jsonl', staleLog());
  const original = writeLog(dir, 'report.html', 'approved');
  const audit = await auditPath(input);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to.endsWith('report.json')) throw new Error('locked');
    return rename(from, to);
  });
  await assert.rejects(writeReports(audit, ALL_KINDS, dir, 'en', input), /Cannot save reports/);
  assert.deepEqual(readdirSync(dir).sort(), ['input.jsonl', 'report.html']);
  assert.equal(readFileSync(original, 'utf8'), 'approved');
});

test('npm-style executable links run the CLI once', { skip: process.platform === 'win32' }, () => {
  const link = path.join(tmp(), 'done-gauge');
  symlinkSync(CLI, link);
  const r = spawnSync(process.execPath, [link, '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});

test('invalid report folders are reported without an internal stack trace', () => {
  const folder = tmp();
  const text = okLog();
  const input = writeLog(folder, 'input.jsonl', text);
  const r = run([input, '--report', 'all', '--out', input]);
  assert.equal(r.code, 3);
  assert.match(r.err, /Cannot prepare reports/);
  assert.doesNotMatch(r.err, /internal error/);
  assert.equal(readFileSync(input, 'utf8'), text);
});
