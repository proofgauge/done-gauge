// Test helpers: build small synthetic session logs in each agent's format.
// Fake secrets are assembled at run time so no secret-looking string is stored in the repo.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const fake = {
  github: () => 'gh' + 'p_' + 'A1b2C3d4'.repeat(4) + 'XyZ9',
  openai: () => 's' + 'k-' + 'proj-' + 'Q'.repeat(20) + '7'.repeat(20),
  xai: () => 'x' + 'ai-' + 'Z'.repeat(40),
  aws: () => 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP',
  google: () => 'AI' + 'za' + 'S'.repeat(35),
  slack: () => 'xo' + 'xb-' + '123456789012-' + 'abcdefghijklmnop',
  email: () => 'someone' + '@' + 'example-mail.com',
};

export class GrokLog {
  constructor() { this.lines = []; this.n = 0; this.t = 1765500000; this.sid = 'test-session'; }
  push(method, update) { this.t += 1; this.lines.push({ timestamp: this.t, method, params: { sessionId: this.sid, update, _meta: {} } }); return this; }
  user(text, promptIndex) { return this.push('session/update', { sessionUpdate: 'user_message_chunk', content: { type: 'text', text }, _meta: { promptIndex } }); }
  say(text) { return this.push('session/update', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }); }
  turn() { return this.push('_x.ai/session/update', { sessionUpdate: 'turn_completed', stop_reason: 'end_turn' }); }
  rewind(target) { return this.push('_x.ai/session/update', { sessionUpdate: 'rewind_marker', target_prompt_index: target }); }
  tool(name, kind, rawInput, final) {
    const id = 'call-' + (++this.n);
    const meta = { 'x.ai/tool': { name, kind, input: rawInput } };
    this.push('session/update', { sessionUpdate: 'tool_call', toolCallId: id, title: name, rawInput, _meta: meta });
    if (final) this.push('session/update', Object.assign({ sessionUpdate: 'tool_call_update', toolCallId: id, kind, _meta: meta }, final));
    return this;
  }
  bash(command, exit, output = '', opts = {}) {
    if (opts.denied) return this.tool('run_terminal_command', 'execute', { command }, { status: 'failed' });
    if (opts.pending) return this.tool('run_terminal_command', 'execute', { command }, null);
    return this.tool('run_terminal_command', 'execute', { command, is_background: !!opts.background },
      { status: opts.status || 'completed', rawOutput: { type: 'Bash', exit_code: exit, command, output_for_prompt: output, timed_out: !!opts.timedOut, signal: null } });
  }
  edit(file, oldS, newS) {
    return this.tool('search_replace', 'edit', { file_path: file, old_string: oldS, new_string: newS },
      { status: 'completed', rawOutput: { type: 'SearchReplace', EditsApplied: { old_string: oldS, new_string: newS, absolute_path: file } } });
  }
  write(file, content) { return this.tool('write', 'write', { file_path: file, content }, { status: 'completed' }); }
  text() { return this.lines.map((l) => JSON.stringify(l)).join('\n') + '\n'; }
}

export class CodexLog {
  constructor(mode = 'legacy') { this.lines = []; this.n = 0; this.add('session_meta', { id: 'codex-test', history_mode: mode }); }
  add(type, payload) { this.lines.push({ timestamp: '2026-12-01T00:00:' + String(this.lines.length).padStart(2, '0') + '.000Z', type, payload }); return this; }
  user(text) { return this.add('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text }] }); }
  say(text) { return this.add('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }); }
  exec(cmd, outputText) {
    const id = 'c' + (++this.n);
    this.add('response_item', { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd }), call_id: id });
    return this.add('response_item', { type: 'function_call_output', call_id: id, output: outputText });
  }
  patch(file, oldL, newL) {
    const id = 'p' + (++this.n);
    const p = '*** Begin Patch\n*** Update File: ' + file + '\n@@\n-' + oldL + '\n+' + newL + '\n*** End Patch\n';
    this.add('response_item', { type: 'custom_tool_call', name: 'apply_patch', call_id: id, input: p });
    return this.add('response_item', { type: 'custom_tool_call_output', call_id: id, output: 'Success. Updated the following files:\nM ' + file + '\n' });
  }
  // paginated mode items
  item(item) { return this.add('event_msg', { type: 'item_completed', item }); }
  text() { return this.lines.map((l) => JSON.stringify(l)).join('\n') + '\n'; }
}

export class ClaudeLog {
  constructor() { this.lines = []; this.n = 0; }
  user(text) { this.lines.push({ type: 'user', message: { role: 'user', content: text } }); return this; }
  say(text) { this.lines.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }); return this; }
  call(name, input, resultText, isError) {
    const id = 'toolu_' + (++this.n);
    this.lines.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    this.lines.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: resultText, is_error: !!isError }] } });
    return this;
  }
  text() { return this.lines.map((l) => JSON.stringify(l)).join('\n') + '\n'; }
}

export function tmp(prefix = 'dg-') { return mkdtempSync(path.join(tmpdir(), prefix)); }
export function writeLog(dir, rel, text) { const p = path.join(dir, rel); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); return p; }
