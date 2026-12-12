import type { AuditResult, ClaimResult, SessionResult } from './model.js';
import { AGENT_TEXT, CLAIM_TEXT, OVERALL_TEXT, UI, VERDICT_TEXT, tr, type Lang } from './i18n.js';
import { DISCLAIMER_EN, DISCLAIMER_JA } from './disclaimer.js';
import { mask } from './mask.js';

export function disclaimer(lang: Lang): string { return lang === 'ja' ? DISCLAIMER_JA : DISCLAIMER_EN; }

function oneLine(s: string, n = 160): string { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 3) + '...' : t; }

function evidenceText(c: ClaimResult, lang: Lang): string {
  const u = UI[lang];
  if (!c.evidence) return u.none!;
  const e = c.evidence;
  const sep = lang === 'ja' ? '、' : '; ';
  // "how" usually already says "exit code N (source)"; only add the bare number when it does not.
  const exitPart = /exit code -?\d/.test(e.how) ? '' : u.exit + ' ' + (e.exitCode === null ? '?' : e.exitCode) + sep;
  return oneLine(e.command, 120) + ' (' + exitPart + tr(lang, e.how) + sep + u.line + ' ' + (e.seq + 1) + ')';
}

/** e.g. "✅ VERIFIED 2  ⚠️ STALE 1" over every session. */
export function verdictCounts(r: AuditResult, lang: Lang): string {
  const order = ['VERIFIED', 'STALE', 'UNVERIFIED', 'SUSPICIOUS', 'INCONCLUSIVE'] as const;
  const n: Record<string, number> = {};
  for (const s of r.sessions) for (const c of s.claims) n[c.verdict] = (n[c.verdict] || 0) + 1;
  return order.filter((k) => n[k]).map((k) => VERDICT_TEXT[lang][k].icon + ' ' + VERDICT_TEXT[lang][k].label + ' ' + n[k]).join('  ');
}

export function renderText(r: AuditResult, lang: Lang): string {
  const u = UI[lang];
  const L: string[] = [];
  L.push(u.title + '  (' + u.version + ' ' + r.tool.version + ')');
  L.push('');
  for (const s of r.sessions) {
    L.push(u.session + ': ' + s.file + '  [' + AGENT_TEXT[s.agent] + ']');
    L.push('  ' + s.stats.events + ' ' + u.stats + ', ' + s.stats.shellRuns + ' ' + u.shell + ', ' + s.stats.checkRuns + ' ' + u.checks + ', ' + s.stats.edits + ' ' + u.edits);
    if (!s.claims.length) L.push('  ' + u.noClaims);
    for (const c of s.claims) {
      const v = VERDICT_TEXT[lang][c.verdict];
      L.push('  ' + v.icon + ' ' + v.label + '  [' + CLAIM_TEXT[lang][c.type] + ', ' + u.turn + ' #' + c.prompt + '] "' + oneLine(c.quote, 100) + '"');
      L.push('      ' + v.plain);
      L.push('      ' + u.why + ': ' + tr(lang, c.reason));
      L.push('      ' + u.evidence + ': ' + evidenceText(c, lang));
    }
    for (const x of s.lowSignals) L.push('  · ' + u.review + ': ' + tr(lang, x.detail));
    for (const n of s.notes) L.push('  · ' + tr(lang, n));
    L.push('  => ' + OVERALL_TEXT[lang][s.overall]);
    L.push('');
  }
  if (r.skipped) L.push(r.skipped + ' ' + u.skipped);
  L.push(u.overall + ': ' + OVERALL_TEXT[lang][r.overall] + '  (exit ' + r.exitCode + ')');
  if (verdictCounts(r, lang)) L.push(u.claims + ': ' + verdictCounts(r, lang));
  for (const k of ['STALE', 'UNVERIFIED', 'SUSPICIOUS', 'INCONCLUSIVE'] as const) if (r.sessions.some((s) => s.claims.some((c) => c.verdict === k))) L.push('  ' + VERDICT_TEXT[lang][k].icon + ' ' + u.next + ': ' + VERDICT_TEXT[lang][k].next);
  L.push(u.masked);
  L.push('');
  L.push(u.disclaimer + ': ' + disclaimer(lang));
  return mask(L.join('\n')) + '\n';
}

function md(s: string): string { return s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' '); }

export function renderMarkdown(r: AuditResult, lang: Lang): string {
  const u = UI[lang];
  const L: string[] = ['# ' + u.title, '', '**' + u.overall + ':** ' + OVERALL_TEXT[lang][r.overall] + ' (exit ' + r.exitCode + ')', ''];
  for (const s of r.sessions) {
    L.push('## ' + md(s.file), '', '- ' + u.agent + ': ' + AGENT_TEXT[s.agent],
      '- ' + s.stats.events + ' ' + u.stats + ', ' + s.stats.shellRuns + ' ' + u.shell + ', ' + s.stats.checkRuns + ' ' + u.checks + ', ' + s.stats.edits + ' ' + u.edits,
      '- ' + u.overall + ': ' + OVERALL_TEXT[lang][s.overall], '');
    if (s.claims.length) {
      L.push('| ' + u.verdict + ' | ' + u.claim + ' | ' + u.why + ' | ' + u.evidence + ' |', '|---|---|---|---|');
      for (const c of s.claims) {
        const v = VERDICT_TEXT[lang][c.verdict];
        L.push('| ' + v.icon + ' ' + v.label + ' | ' + md(CLAIM_TEXT[lang][c.type] + ' (' + u.turn + ' #' + c.prompt + '): "' + oneLine(c.quote, 120) + '"') + ' | ' + md(tr(lang, c.reason)) + ' | ' + md(evidenceText(c, lang)) + ' |');
      }
      L.push('');
    } else L.push(u.noClaims!, '');
    for (const x of s.lowSignals) L.push('- ' + u.review + ': ' + md(tr(lang, x.detail)));
    for (const n of s.notes) L.push('- ' + u.notes + ': ' + md(tr(lang, n)));
    L.push('');
  }
  if (r.skipped) L.push(r.skipped + ' ' + u.skipped, '');
  L.push('## ' + u.legend, '');
  for (const k of Object.keys(VERDICT_TEXT[lang]) as Array<keyof typeof VERDICT_TEXT.en>) L.push('- ' + VERDICT_TEXT[lang][k].icon + ' **' + VERDICT_TEXT[lang][k].label + '**: ' + VERDICT_TEXT[lang][k].plain + '. ' + u.next + ': ' + VERDICT_TEXT[lang][k].next);
  L.push('', '_' + u.masked + '_', '', '## ' + u.disclaimer, '', disclaimer(lang), '', '---', u.version + ' ' + r.tool.version, '');
  return mask(L.join('\n'));
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const COLORS: Record<string, string> = { VERIFIED: '#1a7f37', STALE: '#9a6700', UNVERIFIED: '#cf222e', SUSPICIOUS: '#8250df', INCONCLUSIVE: '#57606a', OK: '#1a7f37', ATTENTION: '#cf222e', NO_CLAIMS: '#57606a' };

function sessionHtml(s: SessionResult, lang: Lang): string {
  const u = UI[lang];
  const rows = s.claims.map((c) => {
    const v = VERDICT_TEXT[lang][c.verdict];
    return '<tr><td><span class="badge" style="background:' + COLORS[c.verdict] + '">' + v.icon + ' ' + esc(v.label) + '</span><div class="plain">' + esc(v.plain) + '</div><div class="next">' + esc(u.next!) + ': ' + esc(v.next) + '</div></td>' +
      '<td><b>' + esc(CLAIM_TEXT[lang][c.type]) + '</b> <span class="muted">(' + u.turn + ' #' + c.prompt + ')</span><blockquote>' + esc(oneLine(c.quote, 200)) + '</blockquote></td>' +
      '<td>' + esc(tr(lang, c.reason)) + '</td>' +
      '<td>' + (c.evidence ? '<code>' + esc(oneLine(c.evidence.command, 140)) + '</code><div class="muted">' + (/exit code -?\d/.test(c.evidence.how) ? '' : u.exit + ' ' + (c.evidence.exitCode === null ? '?' : c.evidence.exitCode) + ' · ') + esc(tr(lang, c.evidence.how)) + ' · ' + u.line + ' ' + (c.evidence.seq + 1) + '</div>' : u.none) +
      (c.lastEdit ? '<div class="muted">' + u.lastEdit + ': ' + esc(c.lastEdit.path) + ' (' + u.line + ' ' + (c.lastEdit.seq + 1) + ')</div>' : '') + '</td></tr>';
  }).join('\n');
  return '<section class="session"><h2>' + esc(s.file) + '</h2>' +
    '<p class="meta">' + u.agent + ': <b>' + esc(AGENT_TEXT[s.agent]!) + '</b> · ' + s.stats.events + ' ' + u.stats + ' · ' + s.stats.shellRuns + ' ' + u.shell + ' · ' + s.stats.checkRuns + ' ' + u.checks + ' · ' + s.stats.edits + ' ' + u.edits + '</p>' +
    '<p class="overall" style="border-color:' + COLORS[s.overall] + '">' + esc(OVERALL_TEXT[lang][s.overall]) + '</p>' +
    (s.claims.length ? '<table><thead><tr><th>' + u.verdict + '</th><th>' + u.claim + '</th><th>' + u.why + '</th><th>' + u.evidence + '</th></tr></thead><tbody>' + rows + '</tbody></table>' : '<p>' + u.noClaims + '</p>') +
    (s.lowSignals.length ? '<h3>' + u.review + '</h3><ul>' + s.lowSignals.map((x) => '<li>' + esc(tr(lang, x.detail)) + '</li>').join('') + '</ul>' : '') +
    (s.notes.length ? '<h3>' + u.notes + '</h3><ul>' + s.notes.map((n) => '<li>' + esc(tr(lang, n)) + '</li>').join('') + '</ul>' : '') +
    '</section>';
}

/** Self-contained HTML: no scripts, no external files, no network requests. */
export function renderHtml(r: AuditResult, lang: Lang): string {
  const u = UI[lang];
  const legend = (Object.keys(VERDICT_TEXT[lang]) as Array<keyof typeof VERDICT_TEXT.en>).map((k) => '<li><span class="badge" style="background:' + COLORS[k] + '">' + VERDICT_TEXT[lang][k].icon + ' ' + esc(VERDICT_TEXT[lang][k].label) + '</span> ' + esc(VERDICT_TEXT[lang][k].plain) + '<div class="plain">' + esc(u.next!) + ': ' + esc(VERDICT_TEXT[lang][k].next) + '</div></li>').join('');
  const html = '<!doctype html>\n<html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<title>' + esc(u.title!) + '</title><style>' +
    'body{font-family:system-ui,-apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif;max-width:1100px;margin:2rem auto;padding:0 1rem;color:#1f2328;line-height:1.55}' +
    'h1{margin-bottom:.2rem}.muted,.meta{color:#57606a;font-size:.9rem}.overall{border-left:6px solid;padding:.6rem .9rem;background:#f6f8fa;font-weight:600}' +
    'table{border-collapse:collapse;width:100%;margin:1rem 0}th,td{border:1px solid #d0d7de;padding:.5rem;vertical-align:top;text-align:left;font-size:.92rem}th{background:#f6f8fa}' +
    '.badge{display:inline-block;color:#fff;border-radius:999px;padding:.1rem .6rem;font-size:.8rem;font-weight:700;white-space:nowrap}.plain{font-size:.82rem;color:#57606a;margin-top:.3rem}' +
    'blockquote{margin:.3rem 0;padding-left:.6rem;border-left:3px solid #d0d7de;color:#424a53}code{background:#f6f8fa;padding:.1rem .3rem;border-radius:4px;word-break:break-all}' +
    '.next{font-size:.82rem;margin-top:.3rem;font-weight:600}.counts{font-size:1rem;margin:.4rem 0 0}.session{margin-top:2rem}footer{margin-top:2.5rem;border-top:1px solid #d0d7de;padding-top:1rem;font-size:.85rem;color:#57606a}ul.legend{list-style:none;padding:0}ul.legend li{margin:.3rem 0}' +
    '</style></head><body>' +
    '<h1>' + esc(u.title!) + '</h1><p class="muted">' + u.version + ' ' + esc(r.tool.version) + '</p>' +
    '<p class="overall" style="border-color:' + COLORS[r.overall] + '">' + esc(u.overall!) + ': ' + esc(OVERALL_TEXT[lang][r.overall]) + ' (exit ' + r.exitCode + ')</p>' +
    (verdictCounts(r, lang) ? '<p class="counts">' + esc(verdictCounts(r, lang)) + '</p>' : '') +
    r.sessions.map((s) => sessionHtml(s, lang)).join('\n') +
    (r.skipped ? '<p class="muted">' + r.skipped + ' ' + u.skipped + '</p>' : '') +
    '<h2>' + u.legend + '</h2><ul class="legend">' + legend + '</ul>' +
    '<footer><p>' + esc(u.masked!) + '</p><h3>' + esc(u.disclaimer!) + '</h3><p>' + esc(disclaimer(lang)) + '</p></footer></body></html>\n';
  return mask(html);
}

export function renderJson(r: AuditResult, lang: Lang): string {
  return mask(JSON.stringify({ ...r, disclaimer: disclaimer(lang) }, null, 2)) + '\n';
}
