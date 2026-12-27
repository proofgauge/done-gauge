import type { EditEvent, Event, ShellEvent } from '../model.js';
import { checkKinds, exitHidden, judgeFromOutput, resultCaveat, shellWrites } from '../commands.js';

export interface Lines { objs: unknown[]; badLines: number; truncatedTail: boolean }

export function splitJsonl(text: string): Lines {
  const raw = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  while (raw.length && raw[raw.length - 1]!.trim() === '') raw.pop();
  const objs: unknown[] = [];
  let bad = 0;
  let truncatedTail = false;
  raw.forEach((line, i) => {
    if (!line.trim()) return;
    try { objs.push(JSON.parse(line)); } catch {
      if (i === raw.length - 1) truncatedTail = true; else bad++;
    }
  });
  return { objs, badLines: bad, truncatedTail };
}

export function obj(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}
export function str(v: unknown): string | undefined { return typeof v === 'string' ? v : undefined; }
export function num(v: unknown): number | undefined { return typeof v === 'number' && Number.isFinite(v) ? v : undefined; }

/** Text of content that may be a string, a list of blocks, or a block. */
export function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join('\n');
  const o = obj(v);
  if (!o) return '';
  if (typeof o.text === 'string') return o.text;
  if (o.content !== undefined) return textOf(o.content);
  return '';
}

/**
 * Builds a shell event and decides its status.
 * When the exit code is hidden by a pipe or by "|| true", a check command is judged from its output text.
 */
export function makeShell(base: { seq: number; prompt: number; id: string; command: string; output: string },
  exitCode: number | null, extra: { timedOut?: boolean; signal?: string | null; denied?: boolean; background?: boolean; how: string }): ShellEvent {
  let status: ShellEvent['status'];
  let how = extra.how;
  if (extra.denied) { status = 'denied'; how = 'the command was not run (denied or blocked)'; }
  else if (extra.timedOut) { status = 'fail'; how = 'timed out'; }
  else if (extra.signal) { status = 'fail'; how = 'stopped by signal ' + extra.signal; }
  else if (extra.background) { status = 'background'; how = 'started in the background; no finished result was recorded'; }
  else if (exitCode === null) { status = 'unknown'; }
  else status = exitCode === 0 ? 'ok' : 'fail';
  const check = checkKinds(base.command).length > 0;
  const hidden = check ? exitHidden(base.command) : null;
  const caveat = check && status === 'ok' ? resultCaveat(base.command, base.output) : undefined;
  if (caveat) {
    status = 'unknown';
    how = caveat;
  } else if (hidden && status === 'ok') {
    const j = judgeFromOutput(base.output);
    status = j;
    how = (hidden === 'pipe' ? 'exit code hidden by a pipe (|)' : 'exit code forced to 0 (|| true)') +
      (j === 'unknown' ? '; output gives no clear pass/fail' : '; judged from output text: ' + (j === 'ok' ? 'passed' : 'failed'));
  }
  return { seq: base.seq, kind: 'shell', prompt: base.prompt, id: base.id, command: base.command, exitCode, status, how, output: base.output.slice(-4000) };
}

/** Extra edit events for files a shell command wrote or deleted. */
export function shellEditEvents(sh: ShellEvent): EditEvent[] {
  if (sh.status === 'denied') return [];
  return shellWrites(sh.command).map((w, i) => ({
    seq: sh.seq, kind: 'edit' as const, prompt: sh.prompt, id: sh.id + '#sh' + i, tool: 'shell',
    op: w.op, paths: w.paths, added: [], removed: [],
  }));
}

/** Parses apply_patch text (*** Add/Update/Delete File:) into edits. */
export function parsePatch(text: string): Array<{ op: EditEvent['op']; path: string; added: string[]; removed: string[] }> {
  const out: Array<{ op: EditEvent['op']; path: string; added: string[]; removed: string[] }> = [];
  let cur: { op: EditEvent['op']; path: string; added: string[]; removed: string[] } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/);
    if (m) {
      cur = { op: m[1] === 'Delete' ? 'delete' : m[1] === 'Add' ? 'write' : 'edit', path: m[2]!.trim(), added: [], removed: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const mv = line.match(/^\*\*\* Move to: (.+)$/);
    if (mv) { cur.op = 'move'; continue; }
    if (line.startsWith('+') && !line.startsWith('+++')) cur.added.push(line.slice(1));
    else if (line.startsWith('-') && !line.startsWith('---')) cur.removed.push(line.slice(1));
  }
  return out;
}

/** Lines of a unified diff. */
export function diffLines(diff: string): { added: string[]; removed: string[] } {
  const added: string[] = []; const removed: string[] = [];
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) added.push(line.slice(1));
    else if (line.startsWith('-')) removed.push(line.slice(1));
  }
  return { added, removed };
}

export function splitLines(s: string | undefined): string[] { return s ? s.split(/\r?\n/) : []; }

export function sortEvents(ev: Event[]): Event[] { return ev.sort((a, b) => a.seq - b.seq); }
