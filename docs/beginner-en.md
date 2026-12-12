# done-gauge beginner guide (English)

**Pick a length:** [Short version (3 steps, about 1 minute to read)](#short-version) / [Detailed version (every click explained)](#detailed-version)　日本語: [beginner-ja.md](beginner-ja.md)

**What does it do?** When an AI coding agent (a program such as Grok Build or Codex CLI that writes code for you) says "all tests pass", "fixed" or "done", done-gauge checks that claim against the agent's own **session log** (the file where the agent records what it said, the commands it ran and the files it changed).

**Who is it for?** Anyone who lets an AI write code, or reviews work an AI did. You do not need to know how to program. **You do not need Git.** It works offline and needs no API key (the password-like code paid services use).

## Short version

1. **Install Node.js**: download the **LTS** version (20 or newer) from <https://nodejs.org/> and install it.
2. **Download done-gauge**: on <https://github.com/proofgauge/done-gauge> click the green **Code** button, then **Download ZIP**, then unzip it.
3. **Open a terminal in the unzipped folder** and type these two lines, pressing Enter after each:

```sh
npm install
npm start
```

Then answer the questions. Choose "1) Try the demo" first: in about 5 seconds you get sample verdicts and a report (`done-gauge-demo-report/report.html`). If a word or a step is unclear, read the detailed version below.

---

## Detailed version

### Words used in this guide

| Word | Meaning |
|---|---|
| **Terminal** | A window where you type a command and press Enter. On Windows it is called "PowerShell", on a Mac "Terminal". |
| **Node.js** | Free software that runs tools like this one on your computer. You install it once. |
| **npm** | A helper that comes with Node.js. It prepares and starts the tool. |
| **Session log** | The file an AI agent writes while it works: what it said, the commands it ran, the files it changed. It ends in `.jsonl`. |
| **Test** | A program that checks automatically whether other code works, run with commands such as `npm test` or `pytest`. |
| **Exit code** | The number a command gives when it ends. 0 means success; anything else means failure. |
| **Path** | The "address" of a file on your computer, for example `C:\Users\me\Desktop\updates.jsonl`. |

### Step 1. Install Node.js (once)

1. Open <https://nodejs.org/> and download the version marked **LTS** (20 or newer).
2. Open the installer and keep clicking "Next" with the default choices.
3. To check, type `node --version` in a terminal (see step 3) and press Enter. A number like `v22.x.x` means it worked.

### Step 2. Download done-gauge (no Git needed)

1. Open <https://github.com/proofgauge/done-gauge>.
2. Click the green **Code** button and choose **Download ZIP**.
3. Unzip it (Windows: right-click, "Extract All". Mac: double-click). You get a folder named `done-gauge-main`. Put it somewhere easy to find, such as the Desktop.

### Step 3. Open a terminal in that folder

- **Windows:** open the `done-gauge-main` folder in File Explorer, click the address bar at the top, type `powershell` and press Enter.
- **Mac:** open the "Terminal" app (Command + Space, type "Terminal", Enter). Type `cd ` (c, d and a space), **drag the `done-gauge-main` folder into the window**, and press Enter.

### Step 4. Prepare (once)

```sh
npm install
```

This takes about a minute and builds done-gauge so it can run.

### Step 5. Check

```sh
npm start
```

You get at most four questions. Press Enter to accept the answer shown in [brackets].

1. **Language**: `2` for English.
2. **What do you want to check?**
   - `1` Try the demo: a bundled sample log (made-up data) that shows every kind of verdict.
   - `2` My latest session: done-gauge looks for Grok Build, Codex CLI and Claude Code logs in their usual folders and lists the newest five. Pick a number.
   - `3` A file or folder I choose: drag the log file (`.jsonl`) or its folder into the terminal window and press Enter. Quotes around the path are removed for you.
3. **(If you chose 2) Which session?**: type its number.
4. **Where to save**: press Enter to save inside this folder.

The result is shown in plain words, followed by where `report.html` was saved. Guided mode ends normally whatever the result is, so you will not see a red npm error.

### Step 6. Read the result

Double-click `report.html` to open it in your browser (no internet needed). Each claim gets one of these verdicts:

| Verdict | Meaning | What to do |
|---|---|---|
| ✅ **VERIFIED** | A test (or build or lint) run passed after the last code change. | Nothing. For important changes, still look at the code yourself. |
| ⚠️ **STALE** | It passed once, but the code changed after that run. | Ask the agent to run the check again, or run it yourself. |
| ❌ **UNVERIFIED** | The agent says it passed, but no check ran, or the check failed. | Run the check yourself before trusting the claim. |
| 🔎 **SUSPICIOUS** | Before the claim, a test was skipped (`.skip` added), a test file was deleted, or `--no-verify` (skip the automatic checks before a commit) was used. | Look at the listed changes and undo any you did not want. |
| ❓ **INCONCLUSIVE** | The log has no final result. **This is not a pass.** | Run the check yourself. |

### Where are the logs? (if you choose them yourself)

| Agent | Where the logs are |
|---|---|
| Grok Build | `~/.grok/sessions/(project)/(session)/updates.jsonl` |
| Codex CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-….jsonl` |
| Claude Code (experimental) | `~/.claude/projects/(project)/(session id).jsonl` |

`~` means your home folder (on Windows `C:\Users\your-name`). Folders that start with `.` are hidden: in the Mac Finder press Command + Shift + . ; in Windows File Explorer choose View, then "Hidden items". Give a whole folder to check every log inside it.

### About secrets

Session logs can contain API keys and other secrets. done-gauge automatically masks common secrets (API keys, tokens, e-mail addresses, your home folder name) in everything it prints and saves. It cannot catch everything, so **do not share the log files themselves**, and look through a report before you share it.

### If something goes wrong

- "npm is not recognized" or "command not found": close the terminal and open it again after installing Node.js.
- `Cannot find module … dist/cli.js`: run `npm install` (step 4) first.
- "No session logs were found": this computer has no agent logs in the usual folders. Choose `3` and drag the log in directly.

## Disclaimer

done-gauge is provided as is, without warranty. Agent log formats, technology and rules change, so results are not absolute; done-gauge finds claims and checks by text patterns and can miss or misread them. VERIFIED means supporting evidence was found in the log; it is not a guarantee that the code is correct. Session logs can contain API keys and other secrets. done-gauge masks common secret patterns in its output, but cannot catch every secret. The author accepts no liability for any damage, data loss, leaked API keys or secrets, or any claims resulting from them, arising from use of this tool.
