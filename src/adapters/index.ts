import type { ParsedLog } from '../model.js';
import { splitJsonl } from './common.js';
import { isGrok, parseGrok } from './grok.js';
import { isCodex, parseCodex } from './codex.js';
import { isClaude, parseClaude } from './claude.js';

export function parseLog(text: string): ParsedLog {
  const head = splitJsonl(text.slice(0, 2_000_000));
  if (isGrok(head.objs)) return parseGrok(text);
  if (isCodex(head.objs)) return parseCodex(text);
  if (isClaude(head.objs)) return parseClaude(text);
  return { agent: 'unknown', experimental: false, events: [], badLines: head.badLines, truncatedTail: head.truncatedTail, notes: ['format not recognized: this does not look like a Grok Build, Codex CLI or Claude Code session log'] };
}
