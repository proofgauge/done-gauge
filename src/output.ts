import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { AuditResult } from './model.js';
import type { Lang } from './i18n.js';
import { renderHtml, renderJson, renderMarkdown, renderText } from './report.js';

export type ReportKind = 'text' | 'md' | 'json' | 'html';
export const ALL_KINDS: ReportKind[] = ['html', 'md', 'json', 'text'];
const FILE: Record<ReportKind, string> = { html: 'report.html', md: 'report.md', json: 'report.json', text: 'report.txt' };

export function parseKinds(v: string): ReportKind[] {
  const out = new Set<ReportKind>();
  for (const p of v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    if (p === 'all') ALL_KINDS.forEach((k) => out.add(k));
    else if (p === 'markdown') out.add('md');
    else if (p === 'txt') out.add('text');
    else if ((ALL_KINDS as string[]).includes(p)) out.add(p as ReportKind);
    else throw new Error('unknown report type: ' + p + ' (use html, md, json, text or all)');
  }
  return ALL_KINDS.filter((k) => out.has(k));
}

export async function writeReports(r: AuditResult, kinds: ReportKind[], outDir: string, lang: Lang): Promise<string[]> {
  await fs.mkdir(outDir, { recursive: true });
  const written: string[] = [];
  for (const k of kinds) {
    const body = k === 'html' ? renderHtml(r, lang) : k === 'md' ? renderMarkdown(r, lang) : k === 'json' ? renderJson(r, lang) : renderText(r, lang);
    const p = path.join(outDir, FILE[k]);
    await fs.writeFile(p, body, 'utf8');
    written.push(p);
  }
  return written;
}
