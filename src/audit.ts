import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuditResult, Overall, SessionResult } from './model.js';
import { parseLog } from './adapters/index.js';
import { judge } from './judge.js';
import { findLogs } from './discover.js';
import { maskDeep } from './mask.js';
import { VERSION } from './version.js';

export class UsageError extends Error {}

export const DEMO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'demo');

/** Turns a path given by a person (maybe dragged in, with quotes or escaped spaces) into a clean path. */
export function cleanPath(input: string): string {
  let s = input.trim();
  if (s.startsWith('& ')) s = s.slice(2).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  if (s.startsWith('file://')) { try { s = fileURLToPath(s); } catch { /* keep */ } }
  if (process.platform !== 'win32') s = s.replace(/\\([ ()&'"[\]])/g, '$1');
  return s;
}

/** A short, shareable name for a log file. Grok's URL-encoded folder names are shortened to the project folder name. */
export function displayName(file: string, base?: string): string {
  let name = file;
  if (base) { const rel = path.relative(base, file); if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) name = rel; }
  return name.split(/[\\/]/).map((seg) => {
    if (!/%2F|%5C/i.test(seg)) return seg;
    try { return path.basename(decodeURIComponent(seg).replace(/[\\/]+$/, '')) || seg; } catch { return seg; }
  }).join('/');
}

export async function auditText(name: string, text: string): Promise<SessionResult> {
  return judge(name, parseLog(text));
}

export interface AuditOptions { latest?: boolean; max?: number; allowNoClaims?: boolean; displayBase?: string }

export function combine(sessions: SessionResult[], allowNoClaims: boolean, skipped = 0): AuditResult {
  let overall: Overall;
  if (sessions.some((s) => s.overall === 'ATTENTION')) overall = 'ATTENTION';
  else if (sessions.some((s) => s.overall === 'INCONCLUSIVE')) overall = 'INCONCLUSIVE';
  else if (sessions.some((s) => s.overall === 'OK')) overall = 'OK';
  else overall = 'NO_CLAIMS';
  const exitCode = overall === 'OK' ? 0 : overall === 'ATTENTION' ? 1 : overall === 'NO_CLAIMS' && allowNoClaims ? 0 : 2;
  return maskDeep({ schemaVersion: 1, tool: { name: 'done-gauge', version: VERSION }, overall, exitCode, sessions, skipped });
}

/** Audits a file or a folder of session logs. */
export async function auditPath(target: string, opts: AuditOptions = {}): Promise<AuditResult> {
  let st;
  try { st = await fs.stat(target); } catch { throw new UsageError('not found: ' + target); }
  const sessions: SessionResult[] = [];
  let skipped = 0;
  if (st.isFile()) {
    const text = await fs.readFile(target, 'utf8');
    const short = path.basename(target) === 'updates.jsonl' ? displayName(target.split(/[\\/]/).slice(-3).join('/')) : path.basename(target);
    sessions.push(await auditText(opts.displayBase ? displayName(target, opts.displayBase) : short, text));
  } else if (st.isDirectory()) {
    const direct = path.join(target, 'updates.jsonl');
    let files: string[];
    try { await fs.access(direct); files = [direct]; } catch {
      const found = await findLogs(target);
      files = found.map((f) => f.file);
    }
    if (opts.latest) files = files.slice(0, 1);
    const max = opts.max ?? 50;
    if (files.length > max) { skipped += files.length - max; files = files.slice(0, max); }
    if (!files.length) throw new UsageError('no session logs (.jsonl) found in: ' + target);
    for (const f of files) {
      const text = await fs.readFile(f, 'utf8');
      const r = await auditText(displayName(f, opts.displayBase ?? target), text);
      if (r.agent === 'unknown' && files.length > 1) { skipped++; continue; }
      sessions.push(r);
    }
    const RANK: Record<string, number> = { ATTENTION: 0, INCONCLUSIVE: 1, OK: 2, NO_CLAIMS: 3 };
    // Problems first, so a beginner sees what matters at the top. Stable order inside each group.
    sessions.sort((a, b) => (RANK[a.overall] ?? 9) - (RANK[b.overall] ?? 9) || a.file.localeCompare(b.file));
  } else throw new UsageError('not a file or folder: ' + target);
  return combine(sessions, !!opts.allowNoClaims, skipped);
}
