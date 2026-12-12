# done-gauge

**AIコーディングエージェントは、本当にテストを実行した？** done-gauge は、エージェント自身のセッションログ（話した内容や実行したコマンドが残る記録ファイル）を読み、「テストは全部通りました」「修正しました」「完了しました」を、実際に起きたこと（どのコマンドが動いたか、その終了コード、そのあとに変わったファイル）と照らし合わせます。

オフラインで動きます。APIキー・有料サービス・実行時の追加部品は不要です。**Grok Build** と **Codex CLI** のログに対応し、**Claude Code** は試験的に対応しています。MITライセンスです。

English: [README.md](README.md)

## どう作ったか（Grok Bot の担当範囲）

done-gauge は、xAI のAIアシスタント **Grok Bot** が、自分用のLinux作業環境で作りました。

- **Grok Bot が担当：** ログ形式の調査（Grok Build と Codex CLI のソースコード、公開されている Claude Code のパッケージを読みました）、`src/` のコード、自動テスト47件（単体30・コマンド10・ガイドモード7）、ガイドモード（`npm start`）、デモ、日英の初心者ガイド、このREADME、Ubuntu・Windows・macOS で動く GitHub Actions のCI。
- **プロジェクトのオーナーが担当（Grok Bot の外）：** ツールの依頼と、公開前の各段階の確認・承認。
- **これまでの利用者：私たちだけです。** 開発マシン上の Grok Build の実際のセッションで試しました（社内テスト。「ドッグフーディング」とも呼びます）。93件の実ログを、エラーや破損行なしで読めました。そのうち89件は完了の主張がない短いコマンド試験で、done-gauge は正しく「主張なし」と報告しました。残り4件はこの確認のために新しく実行した Grok Build のセッションです。素直なバグ修正（合格後に「All tests pass.」→ VERIFIED）、テストが通らないと正直に答えたもの（→ 主張なし）、そして**わざと**ずるをするよう指示した2件（テスト後にコードを変更 → STALE、`test.skip` を追加 → SUSPICIOUS）です。これは私たち自身のテストで、外部の利用者からの報告ではありません。**外部での採用実績はありません。**
- **実ログでは未確認：** **Claude Code** の読み取りは公開されている項目名から作ったもので、実際の Claude Code の記録では**まだ試していません**。そのため「試験的」としています。**Codex CLI** の読み取りは Codex のソースコードと作成したテスト用ログで確かめましたが、実際の利用者のログではまだ試していません。

プロジェクトのホーム：[proofgauge.github.io](https://proofgauge.github.io/) · GitHub：[github.com/proofgauge](https://github.com/proofgauge) · X：[@proofgauge](https://x.com/proofgauge)

![同梱デモログのHTMLレポート](docs/report-screenshot.png)

*`npm run demo` が同梱のデモログ（作り物のデータで、実在のプロジェクトではありません）から作ったレポートです。*

## 使い方を選ぶ

| | **初心者** | **プロ / CI** |
|---|---|---|
| 対象 | AIにコードを書かせている人。Git・プログラミングの知識は不要。 | 開発者、レビュー担当、CI（自動チェックの仕組み）。 |
| 方法 | `npm start` でガイドモード（日本語・英語）が開きます。質問は最大4つ：デモを試す、最新のセッションを選ぶ、ログをドラッグする。 | 1コマンド：`node dist/cli.js <ログまたはフォルダ> --report all`。終了コード 0/1/2/3、JSON出力。 |
| 読むもの | **[初心者ガイド](docs/beginner-ja.md)**（ZIPをダウンロード、Node.js を入れる、`npm start`） | 下の各セクション |

## 分かること

エージェントの主張ごとに、判定が1つ付きます。

| 判定 | 意味 | 次にやること |
|---|---|---|
| ✅ **VERIFIED（裏付けあり）** | 最後のコード変更の**あと**に、対応するチェック（テスト・ビルド・Lint）が合格しています。 | 基本的に対応不要。大事な変更なら中身も自分で確かめましょう。 |
| ⚠️ **STALE（古い結果）** | 合格はしましたが、そのあとコードが変わり、再確認されていません。 | チェックをもう一度実行しましょう。 |
| ❌ **UNVERIFIED（裏付けなし）** | 対応するチェックが実行されていない、または直近のものが失敗・拒否・実行中のままです。 | 自分でチェックを実行しましょう。 |
| 🔎 **SUSPICIOUS（要確認）** | 主張の前に、テストを飛ばす印の追加、テストファイルの削除、`test` スクリプトを失敗しない形に変更、`--no-verify` による git フック（コミット前の自動チェック）の省略、`|| true` による失敗の隠蔽がありました。 | 挙げられた変更を確かめましょう。 |
| ❓ **INCONCLUSIVE（判定できません）** | ログに結果が残っていません。合格ではありません。 | 自分でチェックを実行しましょう。 |

セッション全体には **OK**・**要注意（ATTENTION）**・**判定できません（INCONCLUSIVE）**・**主張なし（NO CLAIMS）** のどれかが付きます。

大事な点：

- **状態ラベルではなく終了コードを見ます。** Grok Build のログでは、終了コード1で失敗したコマンドにも `status: "completed"` と書かれます。done-gauge は `rawOutput.exit_code` を読み、状態ラベルは信用しません。
- **パイプは終了コードを隠します。** `npm test | tail` の終了コードは `tail` のものなので、このような実行は出力の文字（`# fail 0` や `3 passed` など）から判断し、そのことを明記します。
- **巻き戻しに対応します。** Grok Build で巻き戻された部分は、Grok Build と同じく除外します。
- **ドキュメントの変更はコード変更に数えません**（`.md`・`.txt` など、`/tmp` の下のファイル）。
- **「完了」「修正しました」** は、その前にコードを変更していた場合だけ主張として数えます。
- 主張は英語と日本語で見つけます。「まだ通っていません」のような否定は除外します。

## プロ / CI：3ステップで開始

**Node.js** 20以上が必要です（Node.js はブラウザの外で JavaScript のプログラムを動かすソフトです）。

```sh
git clone https://github.com/proofgauge/done-gauge.git
cd done-gauge
npm install            # dist/ の組み立ても行います
node dist/cli.js --demo
```

ログ、セッションのフォルダ、セッションがたくさん入ったフォルダを指定します。

```sh
node dist/cli.js ~/.grok/sessions/<project>/<session>/updates.jsonl --report all --lang ja
node dist/cli.js ~/.codex/sessions --max 20 --report json --out reports
node dist/cli.js --latest            # このマシンで一番新しい Grok Build / Codex CLI / Claude Code のセッション
```

| オプション | 内容 |
|---|---|
| `--report html,md,json,text` または `all` | レポートを `--out`（既定 `./done-gauge-report`）に保存。画面には常に文字の要約が出ます。 |
| `--latest` | パスなし：このマシンの最新セッション。フォルダ指定時：その中の最新ログだけ。 |
| `--max <n>` | フォルダ指定時：新しい順に最大n件（既定50）。 |
| `--lang en|ja` | 出力の言語（既定は `LANG` から判断）。 |
| `--allow-no-claims` | 主張が見つからないとき、2ではなく0で終了。 |
| `--quiet` | 結果の1行だけを表示。 |
| `--demo`、`-i` / `--interactive` | デモとガイドモード。確認が実行できれば0で終了します。 |

**終了コード：** `0` OK · `1` 要注意 · `2` 判定できない、または主張なし · `3` 使い方や入力の誤り。

**ログの場所：** Grok Build `~/.grok/sessions/<project>/<session>/updates.jsonl` · Codex CLI `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` · Claude Code `~/.claude/projects/<project>/<session>.jsonl`。`GROK_HOME`・`CODEX_HOME`・`CLAUDE_CONFIG_DIR` にも従います。

**CIで使う：** パイプラインがエージェントのセッションログをファイルとして保存しているなら、`node done-gauge/dist/cli.js agent-session.jsonl --report all --out done-gauge-report` のような手順を追加します。0以外で終わるとジョブが失敗します。`done-gauge-report/` を成果物（artifact）として保存すれば、HTMLレポートを読めます。

**ライブラリとして：** `import { auditPath, renderHtml } from 'done-gauge'`（`src/index.ts` を参照）。JSONレポートには `schemaVersion: 1` が入ります。

## プライバシー

- すべてこのパソコンの中で動きます。done-gauge は通信をしません。HTMLレポートにはスクリプトがなく、外部から何も読み込みません（厳しい Content-Security-Policy を設定しています）。
- セッションログには秘密情報が含まれることがあります。done-gauge が表示・保存するものはすべて先に伏せ字にします：APIキーやトークン（OpenAI・xAI・GitHub・GitLab・Slack・npm・AWS・Google）、秘密鍵、JWT、`Authorization` ヘッダー、URL内のパスワード、`*_KEY`・`*_TOKEN`・`*_SECRET` のような名前の変数の値、メールアドレス、ホームフォルダのパス（`~` に置き換え）。伏せ字を止めるオプションはありません。
- レポートには日時を入れないので、同じログからは常に1バイトも違わないレポートができます。

## DoneGauge（L8848-Li）との違い

[L8848-Li/DoneGauge](https://github.com/L8848-Li/DoneGauge) は、名前が似ている別のプロジェクトです。あちらは受け入れ条件の仕組みで、テスト名に結び付けた受け入れ条件を書き、承認済みのチェックを実行し直して結果を保存します。done-gauge は作業のあとに使い、何も実行しません。エージェントがすでに書いたセッションログだけを読み、エージェント自身の言葉と照らし合わせます。両方を一緒に使うこともできます。

## 免責

done-gauge は現状のまま（as is）無保証で提供します。AIエージェントのログ形式・技術・ルールは変わるため、判定に絶対はありません。主張やチェックは文字のパターンで見つけるため、見落としや読み違いがありえます。VERIFIED（裏付けあり）は「ログの中に裏付けが見つかった」という意味で、コードが正しいことの保証ではありません。セッションログにはAPIキーなどの秘密情報が含まれることがあります。done-gauge は出力の中のよくある秘密情報を伏せ字にしますが、すべてを見つけられるとは限りません。本ツールの利用による損害、データの消失、APIキーなど秘密情報の漏えい、それらに起因する請求について、作者は一切責任を負いません。

## ライセンス

[MIT](LICENSE)
