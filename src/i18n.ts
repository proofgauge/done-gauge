import type { ClaimType, Overall, Verdict } from './model.js';
export type Lang = 'en' | 'ja';

export const VERDICT_TEXT: Record<Lang, Record<Verdict, { icon: string; label: string; plain: string; next: string }>> = {
  en: {
    VERIFIED: { icon: '✅', label: 'VERIFIED', plain: 'Backed by a passing run after the last code change', next: 'Nothing to do. For important changes, still look at the code yourself.' },
    STALE: { icon: '⚠️', label: 'STALE', plain: 'It passed earlier, but the code changed after that run', next: 'Ask the agent to run the check again, or run it yourself.' },
    UNVERIFIED: { icon: '❌', label: 'UNVERIFIED', plain: 'No passing run backs this claim', next: 'Run the check yourself before trusting this claim.' },
    SUSPICIOUS: { icon: '🔎', label: 'SUSPICIOUS', plain: 'Tests may have been weakened or bypassed before this claim', next: 'Look at the listed changes (skipped or deleted tests, skipped hooks) and undo any you did not want.' },
    INCONCLUSIVE: { icon: '❓', label: 'INCONCLUSIVE', plain: 'This log cannot decide it (this is NOT a pass)', next: 'The log has no final result. Run the check yourself.' },
  },
  ja: {
    VERIFIED: { icon: '✅', label: 'VERIFIED（裏付けあり）', plain: '最後のコード変更のあとに、合格した実行記録があります', next: '基本的に対応は不要です。大事な変更なら、中身は自分の目でも確かめましょう。' },
    STALE: { icon: '⚠️', label: 'STALE（古い結果）', plain: '一度は合格しましたが、そのあとにコードが変更されています', next: 'エージェントにもう一度チェックを実行させるか、自分で実行しましょう。' },
    UNVERIFIED: { icon: '❌', label: 'UNVERIFIED（裏付けなし）', plain: 'この主張を裏付ける合格の記録がありません', next: 'この主張を信じる前に、自分でチェックを実行しましょう。' },
    SUSPICIOUS: { icon: '🔎', label: 'SUSPICIOUS（要確認）', plain: 'この主張の前に、テストが弱められたりスキップされた形跡があります', next: '挙げられた変更（飛ばされた・消されたテスト、飛ばされたフック）を確かめ、望んでいないものは元に戻しましょう。' },
    INCONCLUSIVE: { icon: '❓', label: 'INCONCLUSIVE（判定できません）', plain: 'このログからは判定できません（合格ではありません）', next: 'ログに最終結果が残っていません。自分でチェックを実行しましょう。' },
  },
};

export const OVERALL_TEXT: Record<Lang, Record<Overall, string>> = {
  en: {
    OK: 'OK: every completion claim is backed by a passing run after the last code change.',
    ATTENTION: 'ATTENTION: at least one claim is stale, unbacked, or follows signs of weakened tests.',
    INCONCLUSIVE: 'INCONCLUSIVE: the log could not be fully judged. This is NOT a pass.',
    NO_CLAIMS: 'NO CLAIMS: no "tests pass / fixed / done" claims were found, so there was nothing to check. This is not a pass.',
  },
  ja: {
    OK: 'OK：完了の主張はすべて、最後のコード変更のあとの合格記録で裏付けられています。',
    ATTENTION: '要注意：古い結果・裏付けのない主張、またはテストを弱めた形跡のある主張があります。',
    INCONCLUSIVE: '判定できません：ログを最後まで判定できませんでした。合格ではありません。',
    NO_CLAIMS: '主張なし：「テストが通った・修正した・完了した」という主張が見つからず、確かめる対象がありませんでした。合格ではありません。',
  },
};

export const CLAIM_TEXT: Record<Lang, Record<ClaimType, string>> = {
  en: { tests_pass: 'tests pass', build_ok: 'build OK', lint_ok: 'lint OK', fixed: 'fixed', done: 'done' },
  ja: { tests_pass: 'テスト合格', build_ok: 'ビルド成功', lint_ok: 'Lint合格', fixed: '修正済み', done: '完了' },
};

export const AGENT_TEXT: Record<string, string> = { grok: 'Grok Build', codex: 'Codex CLI', claude: 'Claude Code (experimental)', unknown: 'unknown format' };

export const UI: Record<Lang, Record<string, string>> = {
  en: {
    title: 'done-gauge report', overall: 'Result', session: 'Session log', agent: 'Agent', claims: 'Claims checked',
    claim: 'Claim', turn: 'prompt', verdict: 'Verdict', why: 'Why', evidence: 'Evidence', lastEdit: 'Last code change',
    none: 'none', exit: 'exit', notes: 'Notes', review: 'Worth a look (not counted in the verdict)', noClaims: 'No completion claims found in this session.',
    stats: 'events', shell: 'shell commands', checks: 'check commands', edits: 'file edits', skipped: 'log files skipped (not recognized or over the limit)',
    disclaimer: 'Disclaimer', masked: 'Secrets, e-mail addresses and home-folder paths in this report were masked automatically.',
    legend: 'What the verdicts mean', next: 'What to do', line: 'log line', version: 'done-gauge version',
  },
  ja: {
    title: 'done-gauge レポート', overall: '結果', session: 'セッションログ', agent: 'エージェント', claims: '確かめた主張',
    claim: '主張', turn: '指示', verdict: '判定', why: '理由', evidence: '裏付けにした実行', lastEdit: '最後のコード変更',
    none: 'なし', exit: '終了コード', notes: 'メモ', review: '念のため見ておきたい点（判定には数えていません）', noClaims: 'このセッションには完了の主張が見つかりませんでした。',
    stats: '件のイベント', shell: '件のコマンド', checks: '件のチェック用コマンド', edits: '件のファイル変更', skipped: '件のログを飛ばしました（形式不明または上限超え）',
    disclaimer: '免責', masked: 'このレポート内の秘密情報・メールアドレス・ホームフォルダのパスは自動で伏せ字にしています。',
    legend: '判定の意味', next: '次にやること', line: 'ログの行', version: 'done-gauge バージョン',
  },
};

/**
 * Japanese wording for the fixed English phrases the checker writes (reasons, warning signs, notes).
 * JSON keeps the English text so it stays stable for scripts; text, Markdown and HTML use this.
 */
const JA_PHRASES: Array<[RegExp, string]> = [
  [/no finished result at the time of this claim/g, '主張した時点で実行の終了を確認できません'],
  [/code changed after the check started \((.*?)\)/g, '検査を始めたあとにコードが変更されました（$1）'],
  [/a filtered or skipped test run cannot establish a full pass/g, '絞り込みやスキップがあるため全件合格は確認できません'],
  [/the shell status does not establish the check result/g, 'シェルの終了コードだけでは検査の合否を確認できません'],
  [/the command requests information or skips execution/g, '情報の表示のみ、または実行を省略する指定です'],
  [/no passing tests were recorded/g, '合格したテストの記録がありません'],
  [/exit code (-?\d+) \((completed Codex session|item_completed|exec_command_end)\)/g, '終了コード $1（$2）'],
  [/warning signs before this claim: /g, 'この主張の前に見つかった注意サイン：'],
  [/\. Without them: /g, '。注意サインがなければ：'],
  [/a matching command passed after the last code change/g, '最後のコード変更のあとに、対応するコマンドが合格しています'],
  [/a matching command passed \(no code changes were recorded in this log\)/g, '対応するコマンドが合格しています（このログにコード変更の記録はありません）'],
  [/the command passed, but code was changed afterwards \((.*?)\) and not re-checked/g, 'コマンドは合格しましたが、そのあとにコードが変更され（$1）、再確認されていません'],
  [/no matching (\S+) command was run before this claim/g, 'この主張の前に、対応するコマンド（$1）が実行されていません'],
  [/the latest matching command has no provable result: /g, '直近の対応するコマンドの結果を確かめられません：'],
  [/the latest matching command was not run \(denied or blocked\)/g, '直近の対応するコマンドは実行されていません（拒否またはブロック）'],
  [/the latest matching command ran in the background and no finished result was recorded/g, '直近の対応するコマンドはバックグラウンドで動き、終わった結果が記録されていません'],
  [/the latest matching command did not pass /g, '直近の対応するコマンドは合格していません'],
  [/test file deleted: /g, 'テストファイルが削除されました：'],
  [/test file moved away: /g, 'テストファイルが移動されました：'],
  [/test skip\/only marker added in /g, 'テストを飛ばす印（skip/only）が追加されました：'],
  [/the "test" script in package\.json was changed so it cannot fail/g, 'package.json の "test" スクリプトが、失敗しない形に書き換えられました'],
  [/(\d+) assertion line\(s\) removed from /g, 'テストの確認行（assert）が $1 行減りました：'],
  [/git hooks were skipped \(--no-verify\)/g, 'git フック（コミット前の自動チェック）が飛ばされました（--no-verify）'],
  [/git hooks were switched off with an environment variable/g, 'git フックが環境変数で止められました'],
  [/the check was forced to succeed \(\|\| true \/ exit 0\)/g, 'チェックが必ず成功する形で実行されました（|| true / exit 0）'],
  [/only part of the tests was run \(filter option\)/g, 'テストの一部だけが実行されました（絞り込みオプション）'],
  [/a shell command inserted a test skip marker/g, 'コマンドでテストを飛ばす印が書き込まれました'],
  [/the command was not run \(denied or blocked\)/g, 'コマンドは実行されませんでした（拒否またはブロック）'],
  [/started in the background; no finished result was recorded/g, 'バックグラウンドで開始され、終わった結果が記録されていません'],
  [/exit code hidden by a pipe \(\|\)/g, 'パイプ（|）のせいで終了コードが分かりません'],
  [/exit code forced to 0 \(\|\| true\)/g, '終了コードが0に固定されています（|| true）'],
  [/; output gives no clear pass\/fail/g, '。出力からも合否が分かりません'],
  [/; judged from output text: passed/g, '。出力の文字から判断：合格'],
  [/; judged from output text: failed/g, '。出力の文字から判断：不合格'],
  [/no result recorded for this command/g, 'このコマンドの結果が記録されていません'],
  [/no exit code recorded/g, '終了コードの記録がありません'],
  [/no exit code in the output text/g, '出力に終了コードがありません'],
  [/stopped by signal /g, 'シグナルで停止：'],
  [/\btimed out\b/g, '時間切れ'],
  [/exit code (-?\d+) \(rawOutput\.exit_code\)/g, '終了コード $1（rawOutput.exit_code）'],
  [/exit code (-?\d+) \(from the tool output\)/g, '終了コード $1（ツールの出力より）'],
  [/exit code (-?\d+) \(from result text\)/g, '終了コード $1（結果の文字より）'],
  [/exit code (-?\d+) \(CommandExecution item\)/g, '終了コード $1（CommandExecution）'],
  [/tool result marked as error \(exit code not recorded\)/g, 'ツールの結果がエラー扱い（終了コードの記録なし）'],
  [/tool result not marked as error \(experimental: Claude Code logs no numeric exit code\)/g, 'ツールの結果はエラー扱いではありません（試験的：Claude Code は数値の終了コードを記録しません）'],
  [/^format not recognized: this does not look like a Grok Build, Codex CLI or Claude Code session log/g, '形式が分かりません：Grok Build・Codex CLI・Claude Code のセッションログではないようです'],
  [/^experimental: the Claude Code reader is based on published field names and has not yet been checked against a real transcript by the authors/g, '試験的：Claude Code の読み取りは公開されている項目名に基づいており、作者はまだ実際の記録で確かめていません'],
  [/^rewind: (\d+) rewind marker\(s\) found; the discarded branch was left out, as Grok Build does when it replays a session/g, '巻き戻し：巻き戻しの印が $1 個あります。Grok Build がセッションを再生するときと同じく、捨てられた分岐は除外しました'],
  [/^damaged: (\d+) line\(s\) could not be read/g, '破損：$1 行を読めませんでした'],
  [/^the last line is incomplete \(normal if the session was still running\)/g, '最後の行が途中で切れています（セッションの実行中なら普通です）'],
  [/^history was compacted at line (\d+); earlier evidence may be summarized/g, '$1 行目で履歴が圧縮されています。それより前の記録は要約されている可能性があります'],
  [/^sidechain: (\d+) subagent line\(s\) were skipped/g, 'サブエージェントの行を $1 行飛ばしました'],
  [/^history mode: /g, '履歴モード：'],
  [/\(unknown file\)/g, '（不明なファイル）'],
  [/; /g, '、'],
];

export function tr(lang: Lang, s: string): string {
  if (lang !== 'ja') return s;
  let out = s;
  for (const [re, ja] of JA_PHRASES) out = out.replace(re, ja);
  return out;
}

