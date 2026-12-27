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


function poll(log, session, output, chars = '') {
  const id = 'wait-' + log.lines.length;
  return log.add('response_item', {
    type: 'function_call', name: 'write_stdin', call_id: id,
    arguments: JSON.stringify({ session_id: session, chars }),
  }).add('response_item', { type: 'function_call_output', call_id: id, output });
}

const running = (session) => 'Chunk ID: foo\nWall time: 0.5 seconds\nProcess running with session ID ' + session + '\nOutput:\n';
const passed = 'Process exited with code 0\nOutput:\n3 passed';
const failed = 'Process exited with code 1\nOutput:\n1 failed';

test('codex: several polls are one check, and success cannot backdate an earlier claim', async () => {
  const log = new CodexLog().user('test').exec('pytest', running(41)).say('All tests pass.');
  poll(log, '41', running(41));
  poll(log, 41, passed).say('All tests pass.');
  const r = await auditText('rollout-x.jsonl', log.text());
  assert.equal(r.stats.shellRuns, 1);
  assert.equal(r.stats.checkRuns, 1);
  assert.deepEqual(r.claims.map(c => c.verdict), ['UNVERIFIED', 'VERIFIED']);
  assert.equal(r.claims[0].evidence.exitCode, null);
  assert.equal(r.claims[1].evidence.seq, log.lines.length - 2);
  assert.equal(r.claims[1].evidence.exitCode, 0);
});

test('codex: a late old pass cannot supersede a newer failure or an active rerun', async () => {
  const log = new CodexLog().user('test').exec('pytest', passed).exec('pytest -q', running(7))
    .say('All tests pass.').exec('pytest -x', running(8));
  poll(log, 8, failed);
  poll(log, 7, passed).say('All tests pass.');
  const r = await auditText('rollout.jsonl', log.text());
  assert.deepEqual(r.claims.map(c => c.verdict), ['UNVERIFIED', 'UNVERIFIED']);
  assert.equal(r.claims[1].evidence.command, 'pytest -x');
  assert.equal(r.claims[1].evidence.exitCode, 1);
});

test('codex: wrong session and interactive input cannot complete a check', async () => {
  const log = new CodexLog().user('test').exec('pytest', running(3));
  poll(log, 9, passed);
  poll(log, 3, passed, 'y\n');
  poll(log, 3, passed).say('All tests pass.');
  assert.deepEqual(await verdicts(log.text()), ['UNVERIFIED']);
});

test('codex: honor structured results and ignore status text in stdout', async () => {
  const log = new CodexLog().user('test')
    .exec('npm test', running(9) + 'Exit code: 0\n').say('Tests pass.')
    .exec('npm test', 'Output:\nProcess exited with code 0').say('Tests pass.')
    .exec('npm test', JSON.stringify({ output: 'Exit code: 0', metadata: { exit_code: 1 } })).say('Tests pass.')
    .exec('npm test', JSON.stringify({ output: 'Exit code: 1', exit_code: 0 })).say('Tests pass.');
  assert.deepEqual(await verdicts(log.text()), ['UNVERIFIED', 'INCONCLUSIVE', 'UNVERIFIED', 'VERIFIED']);
});

test('codex: edits while the command runs require a new check', async () => {
  const log = new CodexLog().user('test').exec('npm test', running(3)).patch('src/a.ts', 'a', 'b');
  poll(log, 3, passed).say('All tests pass.');
  log.exec('npm test', passed).say('All tests pass.');
  assert.deepEqual(await verdicts(log.text()), ['STALE', 'VERIFIED']);
});

test('codex: native completion after a running response is linked and deduplicated', async () => {
  const log = new CodexLog().user('test').exec('npm test', running(1))
    .add('event_msg', { type: 'exec_command_end', call_id: 'c1', exit_code: 0 })
    .item({type:'CommandExecution', id:'c1', command:'npm test', exit_code:0})
    .say('All tests pass.');
  const r = await auditText('t', log.text());
  assert.equal(r.stats.checkRuns, 1);
  assert.equal(r.claims[0].verdict, 'VERIFIED');
});

test('grok: a background launch that returns zero is not itself a test result', async () => {
  const log = new GrokLog().user('x', 0).bash('npm test', 0, '', { background: true }).say('Tests pass.');
  assert.deepEqual(await verdicts(log.text()), ['UNVERIFIED']);
});

test('a test mention, help, discovery or zero tests cannot certify a pass', async () => {
  for (const [command, output] of [
    ['pytest --collect-only', '3 tests collected'], ['cargo test --no-run', ''],
    ['npm test -- --help', 'Usage'], ['node --test', '# tests 0\n# pass 0\n# fail 0'],
    ['pytest', 'no tests ran in 0.3s'], ['go test ./... | tail', '0 passed'],
  ]) {
    const g = new GrokLog().user('x', 0).bash(command, 0, output).say('All tests pass.');
    assert.deepEqual(await verdicts(g.text()), ['INCONCLUSIVE'], command);
  }
  for (const cmd of ['find . -name pytest', 'git log --grep="pytest"', 'python -c "print(\'pytest\')"',
    'pip install pytest', 'echo ok # npm test', 'npm install jest']) assert.deepEqual(checkKinds(cmd), [], cmd);
  for (const cmd of ['env CI=1 npm test', '.venv/bin/pytest -q', 'uv run pytest', 'poetry run pytest', 'python3.12 -m unittest discover',
    'cd src && PATH=/usr/bin npm test', 'node --test']) assert.deepEqual(checkKinds(cmd), ['test'], cmd);
});

test('shell: require status propagation, including around alternatives and redirects', async () => {
  for (const cmd of ['pytest; echo done', 'pytest\npwd', 'true || pytest', 'pytest || echo ignored',
    'npm test &', 'pytest && echo ok; pwd', 'pytest 2>&1 | tail -1 # pipefail']) {
    const g = new GrokLog().user('x', 0).bash(cmd, 0, '').say('Tests pass.');
    assert.deepEqual(await verdicts(g.text()), ['INCONCLUSIVE'], cmd);
  }
  for (const cmd of ['cd project && npm test', 'pytest 2>&1', 'pytest && npm run build',
    'set -o pipefail; pytest | tail', 'npm test -- "a; b | c || true"']) {
    const g = new GrokLog().user('x', 0).bash(cmd, 0).say('Tests pass.');
    assert.deepEqual(await verdicts(g.text()), ['VERIFIED'], cmd);
  }
});

test('a build needs build evidence and a subset cannot prove all tests passed', async () => {
  const g = new GrokLog().user('x', 0).bash('npm test', 0).say('Build succeeded.').turn()
    .bash('pytest -k smoke', 0, '2 passed, 30 deselected').say('All tests pass.').turn()
    .bash('npm test', 0, '# pass 3\n# skipped 2').say('テストはすべて通りました。').turn()
    .bash('npm run build && npm test', 0, '# pass 5\n# skipped 0').say('Build succeeded. All tests pass.');
  assert.deepEqual(await verdicts(g.text()), ['UNVERIFIED', 'INCONCLUSIVE', 'INCONCLUSIVE', 'VERIFIED', 'VERIFIED']);
});

test('full pass: skipped and pending summaries across test reporters', async () => {
  for (const [command, output] of [
    ['node --test', 'ℹ tests 2\nℹ pass 1\nℹ fail 0\nℹ skipped 1'],
    ['node --test', '\x1b[36mℹ skipped 2\x1b[0m'],
    ['npm test', '# pass 1\n# skipped 0\n# todo 1'],
    ['python -m unittest discover', '.s\nRan 2 tests in 0.003s\n\nOK (skipped=1)'],
    ['mvn test', '[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 1'],
    ['cargo test', 'test result: ok. 1 passed; 0 failed; 2 ignored; 0 measured; 0 filtered out'],
  ]) {
    const log = new GrokLog().user('x', 0).bash(command, 0, output).say('All tests passed.');
    assert.deepEqual(await verdicts(log.text()), ['INCONCLUSIVE'], output);
  }
});

test('full pass: a filter, shard or rerun cannot establish a full result', async () => {
  for (const command of [
    'pytest --lf', 'python3 -m pytest --last-failed', 'uv run pytest -m fast',
    'pytest --ignore=tests/slow', 'pytest tests/test_app.py::test_load',
    'node --test --test-only', 'node --test --test-skip-pattern=slow', 'node --test --test-shard=1/3',
  ]) {
    const log = new GrokLog().user('x', 0).bash(command, 0, '1 passed').say('テストはすべて通りました。');
    assert.deepEqual(await verdicts(log.text()), ['INCONCLUSIVE'], command);
  }
});

test('full pass: zero skips and reordered runs without selection still count', async () => {
  for (const [command, output] of [
    ['node --test', 'ℹ pass 3\nℹ skipped 0\nℹ todo 0'],
    ['python -m pytest --failed-first', '3 passed'],
    ['pytest --ff # previously --lf', '3 passed'],
    ['python -m unittest discover', 'Ran 3 tests in 0.003s\n\nOK'],
    ['mvn test', '[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0'],
    ['echo "old -k filter" && npm test', '# pass 3'],
  ]) {
    const log = new GrokLog().user('x', 0).bash(command, 0, output).say('All tests passed.');
    assert.deepEqual(await verdicts(log.text()), ['VERIFIED'], command);
  }
});

test('full pass: distinguish a partial success from an entirely skipped unittest run', async () => {
  const log = new GrokLog().user('x', 0)
    .bash('python -m unittest', 0, 'Ran 2 tests in 0.005s\n\nOK (skipped=1)').say('Tests pass.').turn()
    .bash('python -m unittest', 0, 'Ran 1 test in 0.005s\r\n\r\nOK (skipped=1)').say('Tests pass.');
  assert.deepEqual(await verdicts(log.text()), ['VERIFIED', 'INCONCLUSIVE']);
});
