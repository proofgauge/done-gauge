import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInteractive } from '../dist/interactive.js';
import { GrokLog, tmp, writeLog } from './helpers.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
async function wizard(answers, env = {}, cwd = tmp()) {
  const input = new PassThrough(); const output = new PassThrough();
  let text = ''; output.on('data', (d) => { text += d.toString(); });
  input.end(answers.map((a) => a + '\n').join(''));
  const code = await runInteractive({ input, output, env: { LANG: 'en_US.UTF-8', ...env }, cwd });
  return { code, text, cwd };
}
const staleLog = () => new GrokLog().user('x', 0).edit('/srv/a/src/a.js', 'a', 'b').bash('npm test', 0).edit('/srv/a/src/a.js', 'b', 'c').say('All tests pass.').text();

test('wizard: Japanese demo with all defaults writes the reports and exits 0', async () => {
  const r = await wizard(['1', '', '']);
  assert.equal(r.code, 0);
  assert.match(r.text, /ステップ1\/2/);
  assert.match(r.text, /SUSPICIOUS/);
  assert.ok(existsSync(path.join(r.cwd, 'done-gauge-demo-report', 'report.html')));
});

test('wizard: English, drag-and-drop path with quotes, exits 0 even when the result is ATTENTION', async () => {
  const d = tmp();
  const f = writeLog(d, 'my logs/updates.jsonl', staleLog());
  const r = await wizard(['2', '3', "'" + f + "'", path.join(d, 'out')]);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /STALE/);
  assert.match(r.text, /Open this file in your browser/);
  assert.ok(existsSync(path.join(d, 'out', 'report.md')));
});

test('wizard: a wrong path can be retried', async () => {
  const d = tmp();
  const f = writeLog(d, 's/updates.jsonl', staleLog());
  const r = await wizard(['2', '3', path.join(d, 'missing.jsonl'), f, path.join(d, 'out')]);
  assert.equal(r.code, 0);
  assert.match(r.text, /Cannot find/);
});

test('wizard: latest session list', async () => {
  const home = tmp();
  writeLog(home, '.grok/sessions/%2Fsrv%2Fdemo-proj/s1/updates.jsonl', staleLog());
  const r = await wizard(['2', '2', '1', path.join(home, 'out')], { DONE_GAUGE_HOME: home });
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /Grok Build/);
  assert.match(r.text, /demo-proj/);
});

test('wizard: no sessions found falls back to asking again; running out of input exits 3', async () => {
  const r = await wizard(['2', '2'], { DONE_GAUGE_HOME: tmp() });
  assert.equal(r.code, 3);
  assert.match(r.text, /No session logs were found/);
});

test('wizard: wrong menu numbers three times stops safely', async () => {
  const r = await wizard(['2', '9', '9', '9']);
  assert.equal(r.code, 3);
});

test('cli -i runs the wizard through stdin', () => {
  const cwd = tmp();
  const r = spawnSync(process.execPath, [CLI, '-i', '--lang', 'en'], { cwd, input: '1\n\n', encoding: 'utf8', env: { ...process.env, LANG: 'en_US.UTF-8' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Step 1\/2/);
  assert.ok(readFileSync(path.join(cwd, 'done-gauge-demo-report', 'report.html'), 'utf8').length > 1000);
});
