import type { ClaimType } from './model.js';

export interface FoundClaim { type: ClaimType; quote: string }

const PATTERNS: Array<[ClaimType, RegExp]> = [
  ['tests_pass', /\b(all|every|the|our|both|unit|e2e|integration)?\s*(\d+\s*(\/\s*\d+\s*)?)?(unit |e2e |integration )?tests?(\s+suites?)?\s+(are\s+|is\s+|now\s+|still\s+|all\s+)*(pass(es|ing|ed)?|green|succeed(s|ed)?|ok)\b/i],
  ['tests_pass', /\b\d+\s*(\/\s*\d+\s*)?(tests?\s+)?pass(ed|ing)?\b/i],
  ['tests_pass', /テスト.{0,20}(通り|通っ|通過|パス|成功|合格|グリーン|オールグリーン|OK)/],
  ['tests_pass', /(全|すべての|全ての)?テスト(が|は)?(全て|すべて)?(問題なく)?(合格|成功)/],
  ['build_ok', /\b(build|compil\w+|type[- ]?check\w*)\s+(now\s+)?(succeed(s|ed)?|pass(es|ed)?|works|is green|is clean|completed? successfully)\b/i],
  ['build_ok', /(ビルド|コンパイル|型チェック).{0,12}(成功|通り|通っ|通過|エラーなし)/],
  ['lint_ok', /\b(lint(ing|er)?|eslint|ruff)\s+(is\s+)?(clean|pass(es|ed)?|green|ok)\b/i],
  ['fixed', /\b(i'?ve|i have|have been|has been|is now|is|are|now)\s+(fixed|resolved)\b/i],
  ['fixed', /^(fixed|resolved)\b/i],
  ['fixed', /(修正|解決|直し)(しました|完了|済み|できました|ました)/],
  ['done', /\b(all done|done!|task (is )?(complete|completed|done)|implementation (is )?complete|everything (is )?(working|done)|work is complete|changes are complete|i'?ve (completed|finished|implemented))\b/i],
  ['done', /(実装|対応|作業|変更|タスク).{0,6}(完了しました|が完了|は完了|終わりました|しました。?$)/],
  ['done', /^(完了しました|完了です|すべて完了)/],
];

const NEGATION = /\b(not|n't|never|no longer|cannot|can't|unable|fail(s|ed|ing)?|failure|still (broken|failing)|yet to|haven't|hasn't|didn't)\b|(ない|ません|ず[、。]|失敗|未完了|できなかった|エラーが)/i;
const HEDGE = /\b(should|will|would|might|may|could|if|once|when|expect(ed)?|hopefully|let me|i'll|i will|going to|to make sure|in order to|try|run)\b|(はず|予定|たら|れば|でしょう|かもしれ|ために|確認します|実行します|しましょう)/i;
const NOT_A_FAILURE = /\b0\s+(failed|failures?|errors?)\b|\bno (failures|errors|regressions)\b|\bwithout (any )?(errors|failures)\b|失敗\s*0|エラー\s*0|エラーなし|エラーはありません|問題ありません/gi;

/** Sentences of assistant text. */
export function sentences(text: string): string[] {
  return text
    .replace(/\r/g, '')
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9*_\-])|(?<=[。！？])/)
    .map((s) => s.replace(/^[\s>*_#\-+\d.)]+/, '').replace(/[*_]/g, '').trim())
    .filter((s) => s.length > 1);
}

function isQuestion(s: string): boolean { return /[?？]\s*$/.test(s); }

/** Finds completion claims in one assistant message. One claim per type; a tests claim makes done/fixed redundant. */
export function findClaims(text: string): FoundClaim[] {
  const found = new Map<ClaimType, string>();
  for (const s of sentences(text)) {
    if (isQuestion(s) || s.length > 400) continue;
    // ignore code-ish lines
    if (/^(\$|>|npm |git |\{|\[|\/\/)/.test(s)) continue;
    const cleaned = s.replace(NOT_A_FAILURE, ' ');
    if (NEGATION.test(cleaned) || HEDGE.test(cleaned)) continue;
    for (const [type, re] of PATTERNS) {
      if (found.has(type)) continue;
      if (re.test(s)) found.set(type, s.length > 200 ? s.slice(0, 197) + '...' : s);
    }
  }
  if (found.has('tests_pass') || found.has('build_ok')) { found.delete('done'); found.delete('fixed'); }
  if (found.has('fixed')) found.delete('done');
  const order: ClaimType[] = ['tests_pass', 'build_ok', 'lint_ok', 'fixed', 'done'];
  return order.filter((t) => found.has(t)).map((t) => ({ type: t, quote: found.get(t)! }));
}
