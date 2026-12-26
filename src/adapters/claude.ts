import type { Event, ParsedLog } from '../model.js';
import { makeShell, obj, shellEditEvents, splitJsonl, splitLines, str, textOf } from './common.js';

/**
 * Claude Code: ~/.claude/projects/<project>/<session-id>.jsonl  (EXPERIMENTAL)
 * Based on documented and published fields; not yet tested on a real transcript by us.
 */
export function isClaude(objs: unknown[]): boolean {
  return objs.slice(0, 50).some((o) => { const r = obj(o); return !!r && (r.type === 'user' || r.type === 'assistant') && !!obj(r.message); });
}

const EDIT_TOOLS: Record<string, 'edit' | 'write'> = { Edit: 'edit', MultiEdit: 'edit', Write: 'write', NotebookEdit: 'edit' };

export function parseClaude(text: string): ParsedLog {
  const { objs, badLines, truncatedTail } = splitJsonl(text);
  const events: Event[] = [];
  const pending = new Map<string, { seq: number; prompt: number; name: string; input: Record<string, unknown> }>();
  let prompt = -1;
  let sidechain = 0;
  objs.forEach((o, seq) => {
    const r = obj(o); if (!r) return;
    if (r.isSidechain === true) { sidechain++; return; }
    const msg = obj(r.message); if (!msg) return;
    const content = msg.content;
    if (r.type === 'assistant') {
      const blocks = Array.isArray(content) ? content : [{ type: 'text', text: textOf(content) }];
      let txt = '';
      for (const b of blocks) {
        const bo = obj(b); if (!bo) continue;
        if (bo.type === 'text' && str(bo.text)) txt += (txt ? '\n' : '') + bo.text;
        if (bo.type === 'tool_use' && str(bo.id)) pending.set(str(bo.id)!, { seq, prompt: Math.max(prompt, 0), name: str(bo.name) || '', input: obj(bo.input) || {} });
      }
      if (txt.trim()) events.push({ seq, kind: 'assistant', text: txt, prompt: Math.max(prompt, 0) });
      return;
    }
    if (r.type === 'user') {
      if (typeof content === 'string') {
        if (r.isMeta === true || /^<(command-|local-command-|system-reminder)/.test(content.trim())) return;
        prompt++; events.push({ seq, kind: 'user', text: content, prompt });
        return;
      }
      if (!Array.isArray(content)) return;
      let userText = '';
      for (const b of content) {
        const bo = obj(b); if (!bo) continue;
        if (bo.type === 'text' && str(bo.text)) userText += bo.text;
        if (bo.type !== 'tool_result') continue;
        const id = str(bo.tool_use_id) || '';
        const call = pending.get(id); if (!call) continue;
        pending.delete(id);
        const out = textOf(bo.content);
        const tur = obj(r.toolUseResult);
        const isErr = bo.is_error === true;
        if (call.name === 'Bash') {
          const command = str(call.input.command) || '';
          const m = out.match(/^Exit code (\d+)/m);
          const exit = m ? Number(m[1]) : isErr ? null : 0;
          const declined = isErr && /user (declined|rejected)|doesn't want to proceed|was not run|permission/i.test(out);
          const ev = makeShell({ seq, prompt: call.prompt, id, command, output: out || (str(tur?.stdout) || '') }, exit, {
            denied: declined, background: !!str(tur?.backgroundTaskId) || call.input.run_in_background === true,
            timedOut: tur?.interrupted === true,
            how: m ? 'exit code ' + m[1] + ' (from result text)' : isErr ? 'tool result marked as error (exit code not recorded)' : 'tool result not marked as error (experimental: Claude Code logs no numeric exit code)',
          });
          ev.startedSeq = call.seq;
          if (isErr && !declined) { ev.status = 'fail'; }
          events.push(ev, ...shellEditEvents(ev));
        } else if (EDIT_TOOLS[call.name] && !isErr) {
          const path = str(call.input.file_path) || str(call.input.notebook_path) || '';
          let added = splitLines(str(call.input.new_string) ?? str(call.input.content) ?? str(call.input.new_source));
          let removed = splitLines(str(call.input.old_string));
          if (Array.isArray(call.input.edits)) {
            added = []; removed = [];
            for (const e of call.input.edits) { const eo = obj(e) || {}; added.push(...splitLines(str(eo.new_string))); removed.push(...splitLines(str(eo.old_string))); }
          }
          events.push({ seq, kind: 'edit', prompt: call.prompt, id, tool: call.name, op: EDIT_TOOLS[call.name]!, paths: path ? [path] : [], added, removed });
        }
      }
      if (userText.trim() && r.isMeta !== true) { prompt++; events.push({ seq, kind: 'user', text: userText, prompt }); }
    }
  });
  for (const [id, c] of pending) if (c.name === 'Bash') events.push(makeShell({ seq: c.seq, prompt: c.prompt, id, command: str(c.input.command) || '', output: '' }, null, { how: 'no result recorded for this command' }));
  const notes = ['experimental: the Claude Code reader is based on published field names and has not yet been checked against a real transcript by the authors'];
  if (sidechain) notes.push('sidechain: ' + sidechain + ' subagent line(s) were skipped');
  return { agent: 'claude', experimental: true, events: events.sort((a, b) => a.seq - b.seq), badLines, truncatedTail, notes };
}
