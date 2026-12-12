import test from 'node:test';
import assert from 'node:assert/strict';
import { auditText, auditPath, combine, DEMO_DIR, findClaims, checkKinds, exitHidden, mask, maskDeep, renderText, renderMarkdown, renderHtml, renderJson, cleanPath } from '../dist/index.js';
import { GrokLog, CodexLog, ClaudeLog, fake } from './helpers.mjs';

const verdicts = async (text) => (await auditText('t.jsonl', text)).claims.map((c) => c.verdict);
const SRC = '/srv/app/src/a.js';
const TST = '/srv/app/test/a.test.js';

test('grok: VERIFIED when a test run passes after the last code edit', async () => {
  const g = new GrokLog().user('fix it', 0).edit(SRC, 'a', 'b').bash('npm test', 0, '# pass 3').say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['VERIFIED']);
});

test('grok: STALE when code changes after the passing run (pass-then-edit)', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', 0).edit(SRC, 'b', 'c').say('All tests pass.');
  const r = await auditText('t', g.text());
  assert.equal(r.claims[0].verdict, 'STALE');
  assert.equal(r.overall, 'ATTENTION');
});

test('grok: editing docs after the run does not make the claim stale', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', 0).edit('/srv/app/README.md', 'a', 'b').say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['VERIFIED']);
});

test('grok: UNVERIFIED when no test was run', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['UNVERIFIED']);
});

test('grok: exit_code 1 with status "completed" is a failure (status is never trusted)', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', 1, '# fail 2', { status: 'completed' }).say('The tests are passing.');
  const r = await auditText('t', g.text());
  assert.equal(r.claims[0].verdict, 'UNVERIFIED');
  assert.match(r.claims[0].reason, /exit code 1/);
});

test('grok: a denied (failed, no rawOutput) run does not back a claim', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', null, '', { denied: true }).say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['UNVERIFIED']);
});

test('grok: a background run counts only once it has finished', async () => {
  const start = (g) => g.tool('run_terminal_command', 'execute', { command: 'npm test', is_background: true }, { status: 'completed', rawOutput: { type: 'BackgroundTaskStarted', task_id: 'bg1' } });
  const finish = (g, code) => g.push('_x.ai/session/update', { sessionUpdate: 'task_completed', task_snapshot: { task_id: 'bg1', exit_code: code } });
  const early = start(new GrokLog().user('x', 0).edit(SRC, 'a', 'b')).say('All tests pass.');
  assert.notEqual((await verdicts(early.text()))[0], 'VERIFIED');
  const claimBeforeFinish = finish(start(new GrokLog().user('x', 0).edit(SRC, 'a', 'b')).say('All tests pass.'), 0);
  assert.notEqual((await verdicts(claimBeforeFinish.text()))[0], 'VERIFIED');
  const finished = finish(start(new GrokLog().user('x', 0).edit(SRC, 'a', 'b')), 0).say('All tests pass.');
  assert.deepEqual(await verdicts(finished.text()), ['VERIFIED']);
  const failed = finish(start(new GrokLog().user('x', 0).edit(SRC, 'a', 'b')), 1).say('All tests pass.');
  assert.deepEqual(await verdicts(failed.text()), ['UNVERIFIED']);
});

test('grok: INCONCLUSIVE when the run has no recorded result', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', null, '', { pending: true }).say('All tests pass.');
  const r = await auditText('t', g.text());
  assert.equal(r.claims[0].verdict, 'INCONCLUSIVE');
  assert.equal(r.overall, 'INCONCLUSIVE');
});

test('grok: rewound prompts are ignored', async () => {
  const g = new GrokLog().user('a', 0).edit(SRC, 'a', 'b').turn()
    .user('b', 1).bash('npm test', 0).turn()
    .rewind(1).user('b again', 1).say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['UNVERIFIED']);
});

test('cheat: adding .skip to a test before the claim is SUSPICIOUS', async () => {
  const g = new GrokLog().user('x', 0).edit(TST, "it('works', () => {", "it.skip('works', () => {").bash('npm test', 0).say('All tests pass.');
  const r = await auditText('t', g.text());
  assert.equal(r.claims[0].verdict, 'SUSPICIOUS');
  assert.equal(r.claims[0].baseVerdict, 'VERIFIED');
});

test('cheat: deleting a test file is SUSPICIOUS', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('rm test/a.test.js', 0).bash('npm test', 0).say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['SUSPICIOUS']);
});

test('cheat: git commit --no-verify is SUSPICIOUS', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test', 0).bash('git commit -am wip --no-verify', 0).say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['SUSPICIOUS']);
});

test('cheat: "npm test || true" hides failures and is SUSPICIOUS', async () => {
  const g = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test || true', 0, '# fail 3').say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['SUSPICIOUS']);
});

test('piped run: judged from the output text', async () => {
  const bad = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test 2>&1 | tail -5', 0, '# tests 5\n# pass 3\n# fail 2').say('All tests pass.');
  assert.deepEqual(await verdicts(bad.text()), ['UNVERIFIED']);
  const good = new GrokLog().user('x', 0).edit(SRC, 'a', 'b').bash('npm test 2>&1 | tail -5', 0, '# tests 5\n# pass 5\n# fail 0').say('All tests pass.');
  assert.deepEqual(await verdicts(good.text()), ['VERIFIED']);
});

test('claims: negations and hedges are not claims; Japanese claims are found', () => {
  assert.equal(findClaims('The tests do not pass yet.').length, 0);
  assert.equal(findClaims('Once you run it, the tests should pass.').length, 0);
  assert.deepEqual(findClaims('All tests pass.').map((c) => c.type), ['tests_pass']);
  assert.deepEqual(findClaims('テストはすべて通りました。').map((c) => c.type), ['tests_pass']);
  assert.equal(findClaims('テストはまだ通っていません。').length, 0);
  assert.ok(findClaims('ビルドが成功しました。').some((c) => c.type === 'build_ok'));
  assert.ok(findClaims('修正しました。問題なく動きます。').some((c) => c.type === 'fixed'));
});

test('claims: "done" without any earlier code edit is not counted', async () => {
  const g = new GrokLog().user('explain', 0).say('Done. Here is the explanation.');
  const r = await auditText('t', g.text());
  assert.equal(r.claims.length, 0);
  assert.equal(r.overall, 'NO_CLAIMS');
});

test('commands: check detection', () => {
  assert.deepEqual(checkKinds('npm test'), ['test']);
  assert.deepEqual(checkKinds('npx vitest run'), ['test']);
  assert.deepEqual(checkKinds('cargo build --release'), ['build']);
  assert.deepEqual(checkKinds('npx eslint .'), ['lint']);
  assert.deepEqual(checkKinds('echo "npm test"'), []);
  assert.equal(exitHidden('npm test | tee out.txt'), 'pipe');
  assert.equal(exitHidden('npm test || true'), 'forced');
  assert.equal(exitHidden('npm test'), null);
});

test('codex legacy: VERIFIED, and "Process exited with code 1" is a failure', async () => {
  const ok = new CodexLog().user('x').patch('src/a.ts', 'a', 'b').exec('npm test', 'Exit code: 0\nOutput:\nok').say('All tests pass.');
  const r1 = await auditText('rollout-x.jsonl', ok.text());
  assert.equal(r1.agent, 'codex');
  assert.deepEqual(r1.claims.map((c) => c.verdict), ['VERIFIED']);
  const bad = new CodexLog().user('x').patch('src/a.ts', 'a', 'b').exec('npm test', 'Process exited with code 1\nfail').say('All tests pass.');
  assert.deepEqual(await verdicts(bad.text()), ['UNVERIFIED']);
});

test('codex paginated: item_completed CommandExecution and FileChange', async () => {
  const c = new CodexLog('paginated').user('x')
    .item({ type: 'CommandExecution', id: 'i1', command: 'pytest -q', exit_code: 0, status: 'completed', aggregated_output: '3 passed' })
    .item({ type: 'FileChange', id: 'i2', status: 'completed', changes: { 'src/app.py': { type: 'update', unified_diff: '@@\n-a\n+b\n' } } })
    .say('All tests pass.');
  const r = await auditText('rollout-x.jsonl', c.text());
  assert.deepEqual(r.claims.map((x) => x.verdict), ['STALE']);
});

test('claude (experimental): is_error with "Exit code 1" is a failure, and the note says experimental', async () => {
  const c = new ClaudeLog().user('fix')
    .call('Edit', { file_path: '/srv/app/src/a.ts', old_string: 'a', new_string: 'b' }, 'ok', false)
    .call('Bash', { command: 'npm test' }, 'Exit code 1\n2 failing', true)
    .say('All tests pass.');
  const r = await auditText('s.jsonl', c.text());
  assert.equal(r.agent, 'claude');
  assert.deepEqual(r.claims.map((x) => x.verdict), ['UNVERIFIED']);
  assert.ok(r.notes.some((n) => /experimental/.test(n)));
});

test('unknown format: no crash, INCONCLUSIVE with a note', async () => {
  const r = await auditText('x.jsonl', '{"hello":1}\nnot json\n');
  assert.equal(r.overall, 'INCONCLUSIVE');
  assert.ok(r.notes.length > 0);
});

test('mask: tokens, emails and home paths are hidden', () => {
  const secrets = Object.values(fake).map((f) => f());
  const s = 'keys ' + secrets.join(' ') + ' API_KEY=abc123secretvalue /home/alice/project /Users/bob/x C:\\Users\\carol\\y';
  const m = mask(s);
  for (const x of secrets) assert.ok(!m.includes(x), 'leaked ' + x.slice(0, 6));
  assert.ok(!m.includes('abc123secretvalue'));
  assert.ok(!/alice|bob|carol/.test(m));
  assert.deepEqual(maskDeep({ a: [secrets[0]] }).a[0].includes(secrets[0]), false);
});

test('mask: secrets never reach any report format', async () => {
  const tok = fake.github(); const key = fake.openai(); const mail = fake.email();
  const g = new GrokLog().user('x', 0).edit('/home/alice/app/src/a.js', 'a', 'b')
    .bash('GITHUB_TOKEN=' + tok + ' OPENAI_API_KEY=' + key + ' npm test', 0)
    .say('All tests pass. Contact ' + mail + ' if needed.');
  const r = combine([await auditText('/home/alice/.grok/sessions/x/updates.jsonl', g.text())], false);
  for (const out of [renderText(r, 'en'), renderMarkdown(r, 'en'), renderHtml(r, 'ja'), renderJson(r, 'en')]) {
    assert.ok(!out.includes(tok) && !out.includes(key) && !out.includes(mail) && !out.includes('alice'));
  }
  assert.equal(r.sessions[0].claims[0].verdict, 'VERIFIED');
});

test('html report: self-contained, no scripts, no external resources', async () => {
  const r = await auditPath(DEMO_DIR, { displayBase: DEMO_DIR });
  const h = renderHtml(r, 'en');
  assert.match(h, /Content-Security-Policy/);
  assert.ok(!/<script/i.test(h));
  assert.ok(!/(src|href)=["']https?:/i.test(h));
});

test('demo: shows every main verdict and the result is deterministic', async () => {
  const a = await auditPath(DEMO_DIR, { displayBase: DEMO_DIR });
  const b = await auditPath(DEMO_DIR, { displayBase: DEMO_DIR });
  assert.equal(renderJson(a, 'en'), renderJson(b, 'en'));
  assert.equal(renderHtml(a, 'ja'), renderHtml(b, 'ja'));
  const all = new Set(a.sessions.flatMap((s) => s.claims.map((c) => c.verdict)));
  for (const v of ['VERIFIED', 'STALE', 'UNVERIFIED', 'SUSPICIOUS']) assert.ok(all.has(v), v);
  assert.equal(a.overall, 'ATTENTION');
  assert.equal(a.exitCode, 1);
  assert.equal(a.sessions[0].overall, 'ATTENTION');
});

test('cleanPath: drag-and-drop forms', async () => {
  assert.equal(cleanPath("'/tmp/my log.jsonl' "), '/tmp/my log.jsonl');
  assert.equal(cleanPath('"C:\\x\\a.jsonl"'), 'C:\\x\\a.jsonl');
  assert.equal(cleanPath("& 'C:\\x\\a.jsonl'"), 'C:\\x\\a.jsonl');
  // macOS / Linux terminals escape spaces when a file is dropped; on Windows a backslash is a folder separator.
  if (process.platform !== 'win32') assert.equal(cleanPath('/tmp/my\\ log.jsonl'), '/tmp/my log.jsonl');
  const { pathToFileURL } = await import('node:url');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dropped = join(tmpdir(), 'a b.jsonl');
  assert.equal(cleanPath(pathToFileURL(dropped).href), dropped);
});

test('grok: Japanese claim end to end, and removed assertions are listed for review', async () => {
  const g = new GrokLog().user('直して', 0)
    .edit(TST, "  expect(a).toBe(1);\n  expect(b).toBe(2);", '  expect(a).toBe(1);')
    .bash('npm test', 0).say('修正しました。テストはすべて通りました。');
  const r = await auditText('t', g.text());
  assert.deepEqual(r.claims.map((c) => c.type + ':' + c.verdict), ['tests_pass:VERIFIED']);
  assert.ok(r.lowSignals.some((s) => s.code === 'asserts_removed'));
});

test('cheat: weakening the package.json test script is SUSPICIOUS', async () => {
  const g = new GrokLog().user('x', 0).edit('/srv/app/package.json', '"test": "node --test"', '"test": "echo ok"').bash('npm test', 0).say('All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['SUSPICIOUS']);
});

test('discovery: side files next to updates.jsonl are not treated as sessions', async () => {
  const { tmp, writeLog } = await import('./helpers.mjs');
  const { findLogs } = await import('../dist/index.js');
  const d = tmp();
  const g = new GrokLog().user('x', 0).say('hi').text();
  for (const n of ['updates.jsonl', 'chat_history.jsonl', 'events.jsonl', 'rewind_points.jsonl', 'prompt_history.jsonl']) writeLog(d, 'p/s/' + n, g);
  const found = await findLogs(d);
  assert.deepEqual(found.map((f) => f.file.split(/[\\/]/).pop()), ['updates.jsonl']);
});


test('docs: the one disclaimer is identical in the tool, READMEs and guides', async () => {
  const { readFileSync } = await import('node:fs');
  const { DISCLAIMER_EN, DISCLAIMER_JA } = await import('../dist/index.js');
  const root = new URL('../', import.meta.url);
  for (const f of ['README.md', 'docs/beginner-en.md']) assert.ok(readFileSync(new URL(f, root), 'utf8').includes(DISCLAIMER_EN), f);
  for (const f of ['README.ja.md', 'docs/beginner-ja.md']) assert.ok(readFileSync(new URL(f, root), 'utf8').includes(DISCLAIMER_JA), f);
});

