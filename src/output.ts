import { promises as fs } from 'node:fs';
import path from 'node:path';
import { UsageError } from './audit.js';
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
  if (!out.size) throw new UsageError('choose a report type');
  return ALL_KINDS.filter((k) => out.has(k));
}

async function regularFile(file: string) {
  try {
    const entry = await fs.lstat(file);
    if (!entry.isFile()) throw new UsageError('Choose regular files for reports');
    return entry;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Publish a complete set without changing the log or following an output link. */
export async function writeReports(
  r: AuditResult, kinds: ReportKind[], outDir: string, lang: Lang, input?: string,
): Promise<string[]> {
  const reports = [...new Set(kinds)].map(kind => ({
    file: path.join(outDir, FILE[kind]),
    body: kind === 'html' ? renderHtml(r, lang) : kind === 'md' ? renderMarkdown(r, lang)
      : kind === 'json' ? renderJson(r, lang) : renderText(r, lang),
  }));
  if (!reports.length) return [];
  let stage: string;
  let source;
  try {
    source = input ? await fs.stat(input) : undefined;
    await fs.mkdir(outDir, { recursive: true });
    stage = await fs.mkdtemp(path.join(outDir, '.done-gauge-'));
  } catch {
    throw new UsageError('Cannot prepare reports. Check the input and output folders.');
  }
  const prepared: Array<{ file: string; next: string; backup?: string }> = [];
  let replaced = 0;
  let keepStage = false;
  try {
    for (const { file, body } of reports) {
      const existing = await regularFile(file);
      if (existing && source && existing.dev === source.dev && existing.ino === source.ino) {
        throw new UsageError('A report would overwrite the input log. Choose another --out folder.');
      }
      const next = path.join(stage, path.basename(file));
      const backup = existing ? next + '.previous' : undefined;
      if (backup) await fs.copyFile(file, backup);
      await fs.writeFile(next, body, { encoding: 'utf8', flag: 'wx', mode: existing ? existing.mode & 0o777 : 0o600 });
      prepared.push({ file, next, backup });
    }
    for (const file of prepared) {
      await fs.rename(file.next, file.file);
      replaced++;
    }
    return prepared.map(p => p.file);
  } catch (error) {
    for (const { file, backup } of prepared.slice(0, replaced).reverse()) {
      try {
        if (backup) await fs.rename(backup, file);
        else await fs.unlink(file);
      } catch {
        keepStage = true;
      }
    }
    if (keepStage) throw new UsageError('Report recovery failed. Check the .done-gauge- backup folder in the output directory.');
    if (error instanceof UsageError) throw error;
    throw new UsageError('Cannot save reports. Check available space and close open report files.');
  } finally {
    if (!keepStage) await fs.rm(stage, { recursive: true, force: true });
  }
}
