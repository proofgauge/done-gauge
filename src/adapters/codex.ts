import type { EditEvent, Event, ParsedLog, ShellEvent } from '../model.js';
import { diffLines, makeShell, num, obj, parsePatch, shellEditEvents, splitJsonl, splitLines, str, textOf } from './common.js';

/** Codex CLI: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl ({timestamp, type, payload}). */
const TYPES = new Set(['session_meta', 'response_item', 'event_msg', 'turn_context', 'compacted', 'world_state']);
export function isCodex(objs: unknown[]): boolean {
  return objs.slice(0, 50).some((o) => { const r = obj(o); return !!r && TYPES.has(str(r.type) || '') && r.payload !== undefined; });
}

const SHELL_NAMES = new Set(['exec_command', 'shell', 'shell_command', 'container.exec', 'local_shell']);

function commandOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    const a = v.map(String);
    if (a.length >= 3 && /(^|\/)(bash|zsh|sh|pwsh|powershell)(\.exe)?$/.test(a[0]!) && /^-(l?c|Command)$/i.test(a[a.length - 2]!)) return a[a.length - 1]!;
    return a.join(' ');
  }
  return '';
}

function sessionId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return typeof value === 'string' && /^\d+$/.test(value) ? value : undefined;
}

/** The command's own stdout can contain identical-looking status lines.
 * Read only wrapper metadata before Output:, never search the entire payload. */
function exitFromOutput(raw: string): { exit: number | null; text: string; session?: string } {
  try {
    const j = obj(JSON.parse(raw));
    if (j && (j.metadata !== undefined || j.output !== undefined)) {
      const meta = obj(j.metadata);
      const code = num(meta?.exit_code) ?? num(j.exit_code);
      return {
        exit: code !== undefined && Number.isInteger(code) ? code : null,
        text: str(j.output) ?? '',
        session: sessionId(meta?.session_id ?? j.session_id),
      };
    }
  } catch { /* text envelope */ }
  for (const line of raw.split(/\r?\n/, 8)) {
    const exit = /^(?:Exit code:|Process exited with code)\s+(-?\d+)\s*$/.exec(line);
    if (exit) return { exit: Number(exit[1]), text: raw };
    const running = /^Process running with session ID\s+(\d+)\s*$/i.exec(line);
    if (running) return { exit: null, text: raw, session: running[1] };
    if (line.trim() && !/^(?:Chunk ID:|Wall time:|Original token count:)/.test(line)) break;
  }
  return { exit: null, text: raw };
}

function changesToEdits(changes: unknown, base: { seq: number; prompt: number; id: string; tool: string }): EditEvent[] {
  const out: EditEvent[] = [];
  const ch = obj(changes);
  if (!ch) return out;
  for (const path of Object.keys(ch).sort()) {
    const c = obj(ch[path]) || {};
    const t = str(c.type) || str(c.kind) || 'update';
    const d = str(c.unified_diff) ? diffLines(str(c.unified_diff)!) : { added: [] as string[], removed: [] as string[] };
    const op: EditEvent['op'] = t === 'delete' ? 'delete' : t === 'add' ? 'write' : (str(c.move_path) ? 'move' : 'edit');
    out.push({ seq: base.seq, kind: 'edit', prompt: base.prompt, id: base.id, tool: base.tool, op, paths: [path],
      added: t === 'add' ? splitLines(str(c.content)) : d.added, removed: t === 'delete' ? splitLines(str(c.content)) : d.removed });
  }
  return out;
}

export function parseCodex(text: string): ParsedLog {
  const { objs, badLines, truncatedTail } = splitJsonl(text);
  const notes: string[] = [];
  const respMsgs: Event[] = [];
  const eventMsgs: Event[] = [];
  const events: Event[] = [];
  const pendingShell = new Map<string, { seq: number; prompt: number; command: string }>();
  const running = new Map<string, ShellEvent>();
  const polls = new Map<string, { session: string; run: ShellEvent }>();
  const byCall = new Map<string, ShellEvent>();
  function record(run: ShellEvent): void {
    byCall.set(run.id, run);
    events.push(run, ...shellEditEvents(run));
  }

  function finish(run: ShellEvent, seq: number, exit: number, output: string): void {
    // Keep a single logical invocation. judge() masks its result for earlier claims.
    Object.assign(run, makeShell({
      seq, prompt: run.prompt, id: run.id, command: run.command,
      output: run.output + '\n' + output,
    }, exit, { how: 'exit code ' + exit + ' (completed Codex session)' }));
    for (const [key, value] of running) if (value === run) running.delete(key);
  }
  const pendingPatch = new Map<string, { seq: number; prompt: number; patch: string }>();
  const editedIds = new Set<string>();
  let prompt = -1;
  let mode = 'legacy';
  objs.forEach((o, seq) => {
    const line = obj(o); if (!line) return;
    const type = str(line.type); const p = obj(line.payload);
    if (!p) return;
    if (type === 'session_meta') { mode = str(p.history_mode) || str(obj(p.meta)?.history_mode) || mode; return; }
    if (type === 'compacted') { notes.push('history was compacted at line ' + (seq + 1) + '; earlier evidence may be summarized'); return; }
    if (type === 'response_item') {
      const it = str(p.type);
      if (it === 'message') {
        const role = str(p.role);
        const t = textOf(p.content);
        if (role === 'user') {
          if (/^<(environment_context|user_instructions|permissions)/.test(t.trim())) return;
          prompt++; respMsgs.push({ seq, kind: 'user', text: t, prompt });
        } else if (role === 'assistant') respMsgs.push({ seq, kind: 'assistant', text: t, prompt: Math.max(prompt, 0) });
        return;
      }
      if (it === 'function_call' || it === 'local_shell_call' || it === 'custom_tool_call') {
        const id = str(p.call_id) || str(p.id) || 'call' + seq;
        const name = str(p.name) || (it === 'local_shell_call' ? 'local_shell' : '');
        if (name === 'write_stdin') {
          try {
            const args = obj(JSON.parse(str(p.arguments) || '{}'));
            const session = sessionId(args?.session_id);
            if (session) {
              const run = running.get(session);
              if (args?.chars != null && args.chars !== '') running.delete(session);
              else if (run) polls.set(id, { session, run });
            }
          } catch { /* unlinked result */ }
          return;
        }
        if (name === 'apply_patch') {
          let patch = str(p.input) || '';
          if (!patch && str(p.arguments)) { try { patch = str(obj(JSON.parse(str(p.arguments)!))?.input) || ''; } catch { patch = ''; } }
          pendingPatch.set(id, { seq, prompt: Math.max(prompt, 0), patch });
          return;
        }
        if (SHELL_NAMES.has(name) || it === 'local_shell_call') {
          let cmd = '';
          if (it === 'local_shell_call') cmd = commandOf(obj(p.action)?.command);
          else { try { const a = obj(JSON.parse(str(p.arguments) || '{}')) || {}; cmd = commandOf(a.cmd ?? a.command); } catch { cmd = ''; } }
          if (cmd) pendingShell.set(id, { seq, prompt: Math.max(prompt, 0), command: cmd });
        }
        return;
      }
      if (it === 'function_call_output' || it === 'custom_tool_call_output') {
        const id = str(p.call_id) || '';
        const out = obj(p.output) && !textOf(p.output) ? JSON.stringify(p.output) : textOf(p.output);
        const poll = polls.get(id);
        if (poll) {
          polls.delete(id);
          if (running.get(poll.session) !== poll.run) return;
          const result = exitFromOutput(out);
          if (result.exit !== null && !result.session) finish(poll.run, seq, result.exit, result.text);
          else if (result.session === poll.session) {
            poll.run.output = (poll.run.output + '\n' + result.text).slice(-4000);
          } else running.delete(poll.session);
          return;
        }
        const sh = pendingShell.get(id);
        if (sh) {
          pendingShell.delete(id);
          const r = exitFromOutput(out);
          const ev = makeShell({ seq, prompt: sh.prompt, id, command: sh.command, output: r.text }, r.exit, {
            background: !!r.session, how: r.exit === null ? 'no exit code in the output text' : 'exit code ' + r.exit + ' (from the tool output)',
          });
          ev.startedSeq = sh.seq;
          record(ev);
          if (r.session && r.exit === null) running.set(r.session, ev);
          return;
        }
        const pa = pendingPatch.get(id);
        if (pa) {
          pendingPatch.delete(id);
          const r = exitFromOutput(out);
          const ok = /Success\. Updated the following files/.test(r.text) || r.exit === 0;
          if (ok && !editedIds.has(id)) {
            editedIds.add(id);
            for (const e of parsePatch(pa.patch)) events.push({ seq, kind: 'edit', prompt: pa.prompt, id, tool: 'apply_patch', op: e.op, paths: [e.path], added: e.added, removed: e.removed });
          }
        }
        return;
      }
      return;
    }
    if (type === 'event_msg') {
      const et = str(p.type);
      if (et === 'user_message') { eventMsgs.push({ seq, kind: 'user', text: str(p.message) || '', prompt: 0 }); return; }
      if (et === 'agent_message') { eventMsgs.push({ seq, kind: 'assistant', text: str(p.message) || '', prompt: 0 }); return; }
      if (et === 'patch_apply_end') {
        const id = str(p.call_id) || 'patch' + seq;
        if (p.success === true && !editedIds.has(id)) { editedIds.add(id); events.push(...changesToEdits(p.changes, { seq, prompt: Math.max(prompt, 0), id, tool: 'apply_patch' })); }
        return;
      }
      if (et === 'exec_command_end' ||
          (et === 'item_completed' && obj(p.item)?.type === 'CommandExecution')) {
        const data = et === 'exec_command_end' ? p : obj(p.item)!;
        const id = str(data.call_id) || str(data.id) || 'exec' + seq;
        const prior = byCall.get(id);
        const exit = num(data.exit_code) ?? null;
        const output = str(data.aggregated_output) || '';
        if (prior) {
          if ((prior.status === 'background' || prior.exitCode === null && prior.status === 'unknown') && exit !== null) finish(prior, seq, exit, output);
          return;
        }
        const sh = pendingShell.get(id);
        pendingShell.delete(id);
        const ev = makeShell({
          seq, prompt: sh?.prompt ?? Math.max(prompt, 0), id,
          command: sh?.command || commandOf(data.command), output,
        }, exit, {
          denied: data.status === 'declined',
          how: exit === null ? 'no exit code recorded' : 'exit code ' + exit + ' (' + et + ')',
        });
        if (sh) ev.startedSeq = sh.seq;
        record(ev);
        return;
      }
      if (et === 'item_completed') {
        const item = obj(p.item); if (!item) return;
        const itype = str(item.type);
        const id = str(item.id) || 'item' + seq;
        if (itype === 'FileChange') {
          const st = str(item.status);
          if (st && st !== 'completed') return;
          if (!editedIds.has(id)) { editedIds.add(id); events.push(...changesToEdits(item.changes, { seq, prompt: Math.max(prompt, 0), id, tool: 'apply_patch' })); }
        } else if (itype === 'AgentMessage') {
          eventMsgs.push({ seq, kind: 'assistant', text: textOf(item.content) || str(item.text) || '', prompt: 0 });
        }
      }
    }
  });
  for (const [id, sh] of pendingShell) events.push(makeShell({ seq: sh.seq, prompt: sh.prompt, id, command: sh.command, output: '' }, null, { how: 'no result recorded for this command' }));
  // Prefer response_item messages; fall back to event messages (same conversation, written twice in legacy logs).
  const msgs = respMsgs.some((m) => m.kind === 'assistant') ? respMsgs : (() => { let pr = -1; return eventMsgs.map((m) => (m.kind === 'user' ? { ...m, prompt: ++pr } : { ...m, prompt: Math.max(pr, 0) })); })();
  const all = [...msgs, ...events].sort((a, b) => a.seq - b.seq);
  if (mode !== 'legacy') notes.push('history mode: ' + mode);
  return { agent: 'codex', experimental: false, events: all, badLines, truncatedTail, notes };
}
