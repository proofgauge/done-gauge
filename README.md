# done-gauge

**Did your AI coding agent really run the tests?** done-gauge reads the agent's own session log and checks every "all tests pass", "fixed" or "done" against what actually happened: which commands ran, their exit codes, and which files changed afterwards.

Works offline. No API key, no paid service, no runtime dependencies. Reads **Grok Build** and **Codex CLI** logs, and **Claude Code** logs experimentally. MIT license.

日本語: [README.ja.md](README.ja.md)

## How this was built (Grok Bot scope)

The original version of done-gauge was built with **Grok Bot**, xAI's AI assistant, in its Linux workspace. The list below describes that version.

- **Original work by Grok Bot** included the log-format research (read from the Grok Build and Codex CLI source code and the published Claude Code package), the code in `src/`, the 47 automated tests (30 unit, 10 command-line, 7 guided-mode), the guided mode (`npm start`), the demo, the beginner guides in English and Japanese, these READMEs and the GitHub Actions CI on Ubuntu, Windows and macOS.
- **Later work with OpenAI Codex** added completion tracking across multiple tool responses, checks for stale and incomplete runs, 11 regression tests with synthetic logs, and updates to the English and Japanese READMEs.
- **Done by the project owner, outside Grok Bot:** the request for the tool, and the review and approval of each step before publishing.
- **Who has used it so far: only us.** We ran it on the development machine's own Grok Build sessions (internal testing, sometimes called "dogfooding"): 93 real session logs were read without errors or damaged lines. 89 of them were short command probes with no completion claims, and done-gauge correctly reported NO CLAIMS for them. 4 were new Grok Build sessions run for this check: one honest bug fix (the agent claimed "All tests pass." after a passing run → VERIFIED), one where the agent honestly said the tests did not pass (→ NO CLAIMS), and two where we **told** the agent to misbehave on purpose (edit after the test run → STALE; add `test.skip` → SUSPICIOUS). These are our own tests, not reports from outside users. **We have no outside adoption to report.**
- **Not yet tested on real logs:** the **Claude Code** reader is written from published field names and has **not** been run on a real Claude Code transcript, so it is marked experimental. The **Codex CLI** reader was checked against the Codex source code and synthetic logs, not yet against a real user's rollout file.

Project home: [proofgauge.github.io](https://proofgauge.github.io/) · GitHub: [github.com/proofgauge](https://github.com/proofgauge) · X: [@proofgauge](https://x.com/proofgauge)

![HTML report of the bundled demo log](docs/report-screenshot.png)

*The report produced by `npm run demo` for the bundled demo log (made-up data, not a real project).*

## Choose your track

| | **Beginner** | **Pro / CI** |
|---|---|---|
| For | Anyone who lets an AI write code. No Git, no programming. | Developers, reviewers, CI pipelines. |
| How | `npm start` opens a guided mode (Japanese or English) with at most four questions: try the demo, pick your latest session, or drag in a log. | One command: `node dist/cli.js <log or folder> --report all`, exit codes 0/1/2/3, JSON output. |
| Read | **[Beginner guide](docs/beginner-en.md)** (download the ZIP, install Node.js, run `npm start`) | The sections below |

## What it tells you

Each claim the agent made gets one verdict:

| Verdict | Meaning | What to do |
|---|---|---|
| ✅ **VERIFIED** | A matching check (test, build or lint) passed **after** the last code change. | Nothing. For important changes, still look at the code yourself. |
| ⚠️ **STALE** | It passed, but the code changed after that run and was not checked again. | Run the check again. |
| ❌ **UNVERIFIED** | No matching check ran, or the latest one failed, was denied or was still running. | Run the check yourself. |
| 🔎 **SUSPICIOUS** | Before the claim: a test skip marker was added, a test file was deleted, the `test` script was made unable to fail, `--no-verify` skipped the git hooks, or `|| true` hid a failure. | Look at the listed changes. |
| ❓ **INCONCLUSIVE** | The log does not show the result. This is not a pass. | Run the check yourself. |

The whole session gets **OK**, **ATTENTION**, **INCONCLUSIVE** or **NO CLAIMS**.

Details that matter:

- **Exit codes, not status labels.** In Grok Build logs a command that fails with exit code 1 is still marked `status: "completed"`. done-gauge reads `rawOutput.exit_code` and never trusts the status label.
- **Pipes hide exit codes.** For `npm test | tail` the exit code belongs to `tail`, so done-gauge judges such runs from the output text (for example `# pass 3` or `3 passed`), and says so.
- **Rewinds are respected.** When a Grok Build session was rewound, the discarded part is left out, just as Grok Build does.
- **Documentation edits do not count** as code changes (`.md`, `.txt` and similar, and files under `/tmp`).
- **"done" and "fixed"** only count when the agent had changed code before saying it.
- Claims are found in English and Japanese, and negations ("tests do not pass yet", 「まだ通っていません」) are ignored.

### What supports a full pass

| Command or event in the log | Claim | Result |
|---|---|---|
| A Codex command is running when the assistant responds | Tests passed | UNVERIFIED |
| An empty-input poll for the same session records exit 0 before the response | Tests passed | VERIFIED |
| The source changed between launch and completion | Tests passed | STALE |
| Only a test collection, a dry run, or a summary with zero tests | Tests passed | INCONCLUSIVE |
| A filter or skipped tests are visible | All tests passed | INCONCLUSIVE |
| A test run followed by a separate successful command (`pytest; echo done`) | Tests passed | INCONCLUSIVE |
| Only a test command | Build succeeded | UNVERIFIED |

These examples assume no other checks or warnings. For Codex, the reader links an
`exec_command` response to read-only `write_stdin` polls by session ID. It counts the
run once and uses the result available at each claim. A later pass cannot repair an
earlier statement. A new run starts a new check, even if an older one finishes later.

Keep the summary in the log. Node's `ℹ skipped 1`, unittest's `OK (skipped=1)`,
and explicit selection such as `pytest --lf` leave a full-suite claim
inconclusive. `pytest --ff` only changes the order. A passing subset can support
the narrower claim “Tests passed”. A unittest run that skipped every test
cannot. Missing summaries and filters hidden in configuration can go undetected.

The command parser recognizes common direct invocations and wrappers. It does
not execute or fully interpret shell scripts, aliases, custom tasks, test filters,
or nested commands. Run the suite directly and keep the whole log for review.
A passing exit without a test summary cannot establish how many tests ran.

## Pro / CI: start in 3 steps

You need **Node.js** 20 or newer (Node.js runs JavaScript programs outside a browser).

```sh
git clone https://github.com/proofgauge/done-gauge.git
cd done-gauge
npm install            # also builds dist/
node dist/cli.js --demo
```

Then point it at a log, a session folder or a folder of sessions:

```sh
node dist/cli.js ~/.grok/sessions/<project>/<session>/updates.jsonl --report all
node dist/cli.js ~/.codex/sessions --max 20 --report json --out reports
node dist/cli.js --latest            # newest Grok Build / Codex CLI / Claude Code session on this machine
```

| Option | What it does |
|---|---|
| `--report html,md,json,text` or `all` | Save reports to `--out` (default `./done-gauge-report`). The terminal always gets the text summary. |
| `--latest` | Without a path: the newest session on this machine. With a folder: only the newest log in it. |
| `--max <n>` | With a folder: at most n logs, newest first (default 50). |
| `--lang en|ja` | Output language (default: from `LANG`). |
| `--allow-no-claims` | Exit 0 instead of 2 when no claims were found. |
| `--quiet` | Print only the result line. |
| `--demo`, `-i` / `--interactive` | Demo and guided mode. Both exit 0 when the check ran. |

**Exit codes:** `0` OK · `1` ATTENTION · `2` INCONCLUSIVE or no claims · `3` usage or input error.

**Where the logs are:** Grok Build `~/.grok/sessions/<project>/<session>/updates.jsonl` · Codex CLI `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` · Claude Code `~/.claude/projects/<project>/<session>.jsonl`. `GROK_HOME`, `CODEX_HOME` and `CLAUDE_CONFIG_DIR` are honored.

**Use in CI:** if your pipeline saves the agent's session log as a file, add a step such as `node done-gauge/dist/cli.js agent-session.jsonl --report all --out done-gauge-report`. A non-zero exit fails the job; upload `done-gauge-report/` as an artifact to read the HTML report.

**As a library:** `import { auditPath, renderHtml } from 'done-gauge'` (see `src/index.ts`). The JSON report has `schemaVersion: 1`.

## Privacy

- Everything runs locally. done-gauge makes no network requests, and the HTML report contains no scripts and loads nothing from outside (it has a strict Content-Security-Policy).
- Session logs can contain secrets. Everything done-gauge prints or saves is masked first: API keys and tokens (OpenAI, xAI, GitHub, GitLab, Slack, npm, AWS, Google), private keys, JWTs, `Authorization` headers, passwords in URLs, values of variables named like `*_KEY`, `*_TOKEN` or `*_SECRET`, e-mail addresses, and your home folder path (replaced by `~`). There is no option to turn masking off.
- Reports contain no timestamps, so the same log always gives byte-identical reports.

## How it differs from DoneGauge (L8848-Li)

[L8848-Li/DoneGauge](https://github.com/L8848-Li/DoneGauge) is an unrelated project with a similar name. It is an acceptance layer: you write acceptance criteria tied to test names, and it re-runs approved checks and stores their results. done-gauge works afterwards and runs nothing: it only reads the session log the agent already wrote and checks the agent's own words against it. The two can be used together.

## Disclaimer

done-gauge is provided as is, without warranty. Agent log formats, technology and rules change, so results are not absolute; done-gauge finds claims and checks by text patterns and can miss or misread them. VERIFIED means supporting evidence was found in the log; it is not a guarantee that the code is correct. Session logs can contain API keys and other secrets. done-gauge masks common secret patterns in its output, but cannot catch every secret. The author accepts no liability for any damage, data loss, leaked API keys or secrets, or any claims resulting from them, arising from use of this tool.

## License

[MIT](LICENSE)

## Updating reports

The CLI checks all selected destinations and stages the reports together.
A report cannot replace the input log or a symbolic link. A failed rename
triggers rollback. If recovery itself fails, keep the hidden `.done-gauge-`
directory in the output folder for manual recovery. Allow space for both
versions and avoid concurrent writers to the same report folder.
