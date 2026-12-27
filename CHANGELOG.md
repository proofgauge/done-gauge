# Changelog

## Unreleased

- Match Codex background completions to the originating check and evaluate claims at the time they were made.
- Detect edits during a run and keep newer reruns ahead of late results.
- Require separate build evidence. Explain partial, empty, discovery-only and ambiguous shell runs in English and Japanese.
- These changes use synthetic logs for regression coverage. The original field trials in the guides reflect the initial release.

## 0.1.0

First public version.

- Readers for Grok Build (`updates.jsonl`) and Codex CLI (legacy and paginated rollout files), and an experimental reader for Claude Code transcripts.
- Verdicts VERIFIED, STALE, UNVERIFIED, SUSPICIOUS and INCONCLUSIVE; session results OK, ATTENTION, INCONCLUSIVE and NO CLAIMS; exit codes 0/1/2/3.
- Reports in text, Markdown, JSON and self-contained HTML, in English and Japanese, with automatic masking of secrets, e-mail addresses and home paths.
- Guided mode (`npm start`), demo (`npm run demo`) and beginner guides in English and Japanese.
