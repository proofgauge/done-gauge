import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Found { file: string; agent: 'grok' | 'codex' | 'claude' | 'unknown'; mtimeMs: number; project: string }

const SIDE_FILES = new Set(['chat_history.jsonl', 'events.jsonl', 'rewind_points.jsonl', 'sandbox-events.jsonl', 'feedback.jsonl', 'history.jsonl', 'resume-head.jsonl', 'prompt_history.jsonl']);

export function defaultRoots(env: NodeJS.ProcessEnv = process.env): Array<{ agent: Found['agent']; dir: string }> {
  const home = env.DONE_GAUGE_HOME || os.homedir();
  return [
    { agent: 'grok', dir: path.join(env.GROK_HOME || path.join(home, '.grok'), 'sessions') },
    { agent: 'codex', dir: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'sessions') },
    { agent: 'claude', dir: path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects') },
  ];
}

function isCandidate(name: string, full: string): boolean {
  if (!name.endsWith('.jsonl')) return false;
  if (SIDE_FILES.has(name)) return false;
  if (/\.orphaned-|\.superseded-/.test(name)) return false;
  if (/[\/\\]subagents[\/\\]/.test(full)) return false;
  return true;
}

function guessAgent(full: string, name: string): Found['agent'] {
  if (name === 'updates.jsonl') return 'grok';
  if (/^rollout-.*\.jsonl$/.test(name)) return 'codex';
  if (/[\/\\]projects[\/\\]/.test(full)) return 'claude';
  return 'unknown';
}

function projectName(full: string, agent: Found['agent']): string {
  const parts = full.split(/[\/\\]/);
  if (agent === 'grok' && parts.length >= 3) {
    const enc = parts[parts.length - 3]!;
    try { return path.basename(decodeURIComponent(enc)); } catch { return enc; }
  }
  if (agent === 'claude' && parts.length >= 2) { const p = parts[parts.length - 2]!; return p.split('-').filter(Boolean).pop() || p; }
  if (agent === 'codex') return parts.slice(-4, -1).join('-');
  return path.basename(path.dirname(full));
}

/** Finds session logs under a folder (depth-limited, newest first). */
export async function findLogs(dir: string, maxDepth = 6): Promise<Found[]> {
  const out: Found[] = [];
  async function walk(d: string, depth: number) {
    let entries: import('node:fs').Dirent[];
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < maxDepth && e.name !== 'node_modules' && e.name !== '.git' && e.name !== 'subagents') await walk(full, depth + 1); continue; }
      if (!e.isFile() || !isCandidate(e.name, full)) continue;
      try {
        const st = await fs.stat(full);
        const agent = guessAgent(full, e.name);
        out.push({ file: full, agent, mtimeMs: st.mtimeMs, project: projectName(full, agent) });
      } catch { /* ignore */ }
    }
  }
  await walk(dir, 0);
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file));
}

/** Newest sessions across the default folders of all three agents. */
export async function latestSessions(limit = 5, env: NodeJS.ProcessEnv = process.env): Promise<Found[]> {
  const all: Found[] = [];
  for (const r of defaultRoots(env)) {
    const f = await findLogs(r.dir);
    all.push(...f.map((x) => ({ ...x, agent: x.agent === 'unknown' ? r.agent : x.agent })));
  }
  return all.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file)).slice(0, limit);
}
