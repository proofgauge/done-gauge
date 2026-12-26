import type { Event, ParsedLog } from '../model.js';
import { makeShell, num, obj, parsePatch, shellEditEvents, splitJsonl, splitLines, str, textOf } from './common.js';

/** Grok Build: ~/.grok/sessions/<encoded-cwd>/<session-id>/updates.jsonl */
export function isGrok(objs: unknown[]): boolean {
  return objs.slice(0, 50).some((o) => {
    const r = obj(o);
    return !!r && (r.method === 'session/update' || r.method === '_x.ai/session/update') && !!obj(r.params);
  });
}

const EXEC_NAMES = new Set(['run_terminal_command', 'run_terminal_cmd', 'bash', 'shell']);
const EDIT_NAMES: Record<string, 'edit' | 'write' | 'delete' | 'move'> = {
  write: 'write', search_replace: 'edit', edit: 'edit', hashline_edit: 'edit', apply_patch: 'edit', multi_edit: 'edit', delete_file: 'delete',
};

interface Call {
  id: string; name: string; kind: string; input: Record<string, unknown>;
  status?: string; rawOutput?: Record<string, unknown>; content: string; prompt: number; firstSeq: number; endSeq: number;
}

export function parseGrok(text: string): ParsedLog {
  const { objs, badLines, truncatedTail } = splitJsonl(text);
  const notes: string[] = [];
  type Item = { seq: number; prompt: number; ev?: Event; callId?: string };
  let items: Item[] = [];
  const calls = new Map<string, Call>();
  const taskExit = new Map<string, { exit: number | null; seq: number }>();
  let prompt = 0;
  let userRun = false;
  let assistant: { seq: number; prompt: number; text: string } | null = null;
  const flushAssistant = () => {
    if (assistant && assistant.text.trim()) items.push({ seq: assistant.seq, prompt: assistant.prompt, ev: { seq: assistant.seq, kind: 'assistant', text: assistant.text, prompt: assistant.prompt } });
    assistant = null;
  };
  let rewinds = 0;
  objs.forEach((o, seq) => {
    const line = obj(o); const params = obj(line?.params); const u = obj(params?.update);
    if (!u) return;
    const su = str(u.sessionUpdate);
    if (su === 'user_message_chunk') {
      flushAssistant();
      const pi = num(obj(u._meta)?.promptIndex);
      if (!userRun) { prompt = pi !== undefined ? pi : prompt + (items.length ? 1 : 0); userRun = true; items.push({ seq, prompt, ev: { seq, kind: 'user', text: textOf(u.content), prompt } }); }
      return;
    }
    userRun = false;
    if (su === 'agent_message_chunk') {
      const t = textOf(u.content);
      if (!assistant) assistant = { seq, prompt, text: '' };
      assistant.text += t;
      return;
    }
    if (su === 'agent_thought_chunk') return;
    if (su === 'tool_call' || su === 'tool_call_update') {
      flushAssistant();
      const id = str(u.toolCallId); if (!id) return;
      let c = calls.get(id);
      if (!c) { c = { id, name: '', kind: '', input: {}, content: '', prompt, firstSeq: seq, endSeq: seq }; calls.set(id, c); items.push({ seq, prompt, callId: id }); }
      const meta = obj(obj(u._meta)?.['x.ai/tool']);
      if (meta) { c.name = str(meta.name) || c.name; c.kind = str(meta.kind) || c.kind; Object.assign(c.input, obj(meta.input) || {}); }
      if (str(u.kind) && !c.kind) c.kind = str(u.kind)!;
      Object.assign(c.input, obj(u.rawInput) || {});
      if (u.rawOutput !== undefined && obj(u.rawOutput)) c.rawOutput = obj(u.rawOutput);
      if (u.content !== undefined) { const t = textOf(u.content); if (t) c.content = t; }
      if (str(u.status)) { c.status = str(u.status); c.endSeq = seq; }
      return;
    }
    if (su === 'turn_completed') { flushAssistant(); return; }
    if (su === 'rewind_marker') {
      flushAssistant();
      const target = num(u.target_prompt_index);
      if (target !== undefined) {
        items = items.filter((it) => it.prompt < target);
        rewinds++;
      }
      return;
    }
    if (su === 'task_completed') {
      const snap = obj(u.task_snapshot);
      const tid = str(snap?.task_id);
      if (tid) taskExit.set(tid, { exit: num(snap?.exit_code) ?? null, seq });
      return;
    }
  });
  flushAssistant();
  if (rewinds) notes.push('rewind: ' + rewinds + ' rewind marker(s) found; the discarded branch was left out, as Grok Build does when it replays a session');

  const events: Event[] = [];
  for (const it of items) {
    if (it.ev) { events.push(it.ev); continue; }
    const c = calls.get(it.callId!)!;
    const ro = c.rawOutput;
    const type = str(ro?.type);
    const seq = c.endSeq;
    const isExec = EXEC_NAMES.has(c.name) || c.kind === 'execute' || type === 'Bash' || type === 'BackgroundTaskStarted' || str(c.input.variant) === 'Bash';
    const editKind = EDIT_NAMES[c.name] || (['edit', 'write', 'delete', 'move'].includes(c.kind) ? (c.kind as 'edit') : undefined);
    if (isExec) {
      const command = str(ro?.command) || str(c.input.command) || '';
      if (!command) continue;
      const output = str(ro?.output_for_prompt) || c.content || '';
      if (c.status === 'failed' && !ro) {
        events.push(makeShell({ seq, prompt: c.prompt, id: c.id, command, output }, null, { denied: true, how: '' }));
        continue;
      }
      let exit = num(ro?.exit_code) ?? null;
      let background = type === 'BackgroundTaskStarted' || c.input.is_background === true;
      // A background run counts only from the moment it finished, not when it started.
      let doneSeq: number | null = null;
      if (background) { const tid = str(ro?.task_id); const t = tid ? taskExit.get(tid) : undefined; if (t && t.seq > it.seq) { exit = t.exit; doneSeq = t.seq; background = false; } }
      const sh = makeShell({ seq: doneSeq ?? seq, prompt: c.prompt, id: c.id, command, output }, exit, {
        timedOut: ro?.timed_out === true, signal: str(ro?.signal) || null, background,
        how: exit === null ? 'no exit code recorded' : 'exit code ' + exit + ' (rawOutput.exit_code)',
      });
      sh.startedSeq = it.seq;
      events.push(sh);
      events.push(...shellEditEvents(sh));
      continue;
    }
    if (editKind) {
      if (c.status === 'failed') continue;
      if (ro && type === 'SearchReplace' && !obj(ro.EditsApplied)) continue;
      if (ro && type === 'ApplyPatch' && !obj(ro.Success)) continue;
      const patchText = str(c.input.patch) || str(c.input.input) || (c.name === 'apply_patch' ? str(c.input.content) : undefined);
      if (patchText && /\*\*\* (Add|Update|Delete) File:/.test(patchText)) {
        for (const p of parsePatch(patchText)) events.push({ seq, kind: 'edit', prompt: c.prompt, id: c.id, tool: c.name || 'edit', op: p.op, paths: [p.path], added: p.added, removed: p.removed });
        continue;
      }
      const applied = obj(ro?.EditsApplied);
      const path = str(c.input.file_path) || str(c.input.path) || str(c.input.target_file) || str(c.input.filePath) || str(applied?.absolute_path) || '';
      const added = splitLines(str(c.input.new_string) ?? str(c.input.content) ?? str(c.input.contents) ?? str(applied?.new_string));
      const removed = splitLines(str(c.input.old_string) ?? str(applied?.old_string));
      events.push({ seq, kind: 'edit', prompt: c.prompt, id: c.id, tool: c.name || c.kind, op: editKind, paths: path ? [path] : [], added, removed });
    }
  }
  events.sort((a, b) => a.seq - b.seq);
  return { agent: 'grok', experimental: false, events, badLines, truncatedTail, notes };
}
