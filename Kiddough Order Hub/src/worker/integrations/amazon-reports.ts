// SP-API Reports API v2021-06-30 (read-only: creating a report changes nothing on the seller account).
// From the official model github.com/amzn/selling-partner-api-models → models/reports-api-model/reports_2021-06-30.json:
//   POST /reports/2021-06-30/reports {reportType, marketplaceIds, dataStartTime, dataEndTime} → 202 {reportId}   rate 0.0167/s, burst 15
//   GET  /reports/2021-06-30/reports/{reportId} → {processingStatus: IN_QUEUE|IN_PROGRESS|DONE|CANCELLED|FATAL, reportDocumentId?}  2/s, burst 15
//   GET  /reports/2021-06-30/reports?reportTypes=…&processingStatuses=…&marketplaceIds=…&createdSince=…&pageSize≤100 → {reports, nextToken}  0.0222/s, burst 10
//   GET  /reports/2021-06-30/documents/{id} → {url (presigned, 5 min), compressionAlgorithm?: GZIP}  0.0167/s, burst 15
// Reports are kept 90 days. To stay stateless between runs, each run first takes the newest DONE report of the type
// (created by an earlier run), then asks for a new one and waits a little for it.
import type { Env } from '../env';
import { spGet, spRequest } from './amazon';
import { AMAZON_IN_MARKETPLACE, type AccountRow } from './health';
import { ChannelApiError, fetchRetry } from './http';

const BASE = '/reports/2021-06-30';

export interface ReportMeta {
  reportId: string;
  reportType: string;
  processingStatus: 'IN_QUEUE' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED' | 'FATAL';
  reportDocumentId?: string;
  createdTime?: string;
  dataStartTime?: string;
  dataEndTime?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function listReports(env: Env, account: AccountRow, reportType: string, statuses: ReportMeta['processingStatus'][], createdSince: string): Promise<ReportMeta[]> {
  const p = new URLSearchParams({ reportTypes: reportType, processingStatuses: statuses.join(','), marketplaceIds: AMAZON_IN_MARKETPLACE, createdSince, pageSize: '20' });
  const body = (await spGet(env, account, `${BASE}/reports`, p, `Amazon getReports (${reportType})`)) as { reports?: ReportMeta[] };
  return (body.reports ?? []).sort((a, b) => String(b.createdTime ?? '').localeCompare(String(a.createdTime ?? '')));
}

export async function createReport(env: Env, account: AccountRow, reportType: string, from: string, to: string): Promise<string> {
  const body = (await spRequest(env, account, 'POST', `${BASE}/reports`, new URLSearchParams(), { reportType, marketplaceIds: [AMAZON_IN_MARKETPLACE], dataStartTime: from, dataEndTime: to }, `Amazon createReport (${reportType})`)) as { reportId?: string };
  if (!body.reportId) throw new ChannelApiError(`Amazon createReport (${reportType}) returned no reportId`, 0, false);
  return body.reportId;
}

export async function getReport(env: Env, account: AccountRow, reportId: string): Promise<ReportMeta> {
  return (await spGet(env, account, `${BASE}/reports/${encodeURIComponent(reportId)}`, new URLSearchParams(), 'Amazon getReport')) as ReportMeta;
}

/** Poll until the report is DONE (or failed / out of time). */
export async function waitForReport(env: Env, account: AccountRow, reportId: string, maxWaitMs: number, stepMs = 5_000): Promise<ReportMeta | null> {
  const until = Date.now() + maxWaitMs;
  for (;;) {
    const r = await getReport(env, account, reportId);
    if (r.processingStatus === 'DONE' || r.processingStatus === 'CANCELLED' || r.processingStatus === 'FATAL') return r;
    if (Date.now() + stepMs > until) return null;
    await sleep(stepMs);
  }
}

/** Reports of several types (≤ 10), newest first; one page of up to 100. */
export async function listReportsOfTypes(env: Env, account: AccountRow, reportTypes: string[], createdSince: string): Promise<ReportMeta[]> {
  const p = new URLSearchParams({ reportTypes: reportTypes.slice(0, 10).join(','), marketplaceIds: AMAZON_IN_MARKETPLACE, createdSince, pageSize: '100' });
  const body = (await spGet(env, account, `${BASE}/reports`, p, 'Amazon getReports')) as { reports?: ReportMeta[] };
  return (body.reports ?? []).sort((a, b) => String(b.createdTime ?? '').localeCompare(String(a.createdTime ?? '')));
}

/** Download a report document as raw bytes, gunzipped when Amazon says GZIP (the file's own encoding is kept). */
export async function downloadReportBytes(env: Env, account: AccountRow, reportDocumentId: string): Promise<ArrayBuffer> {
  const doc = (await spGet(env, account, `${BASE}/documents/${encodeURIComponent(reportDocumentId)}`, new URLSearchParams(), 'Amazon getReportDocument')) as { url?: string; compressionAlgorithm?: string };
  if (!doc.url) throw new ChannelApiError('Amazon getReportDocument returned no URL', 0, false);
  const res = await fetchRetry(doc.url, {}, { label: 'Amazon report download', retries: 2, timeoutMs: 60_000 });
  if (!res.ok) throw new ChannelApiError(`Amazon report download failed: HTTP ${res.status}`, res.status, res.status >= 500);
  if (doc.compressionAlgorithm === 'GZIP') return new Response(res.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return res.arrayBuffer();
}

/** Download a report document as text (gunzip when Amazon says GZIP). */
export async function downloadReport(env: Env, account: AccountRow, reportDocumentId: string): Promise<string> {
  return new TextDecoder().decode(await downloadReportBytes(env, account, reportDocumentId));
}

/** Report bytes as text: UTF-8 when valid, otherwise Windows-1252 (some Amazon flat files use it). */
export function reportText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Tab-separated report → CSV (quoted where needed, with a BOM so Excel reads ₹ and Hindi text correctly). */
export function tsvToCsv(text: string): string {
  const q = (c: string) => (/[",\r\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c);
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return '﻿' + lines.map((l) => l.split('\t').map(q).join(',')).join('\r\n') + '\r\n';
}

/** Tab-separated report → rows keyed by the header line (cells trimmed; blank lines skipped). */
export function parseTsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) return { headers: [], rows: [] };
  const headers = lines[0].split('\t').map((h) => h.trim());
  const rows = lines.slice(1).map((l) => {
    const cells = l.split('\t');
    return Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()]));
  });
  return { headers, rows };
}

/**
 * Newest finished report of `reportType` (from an earlier run, within `lookbackMs`) plus a fresh request for the
 * window [from, to] that is awaited up to `waitMs`. Returns the texts to process (newest first) and what happened.
 */
export async function fetchLatestReportTexts(
  env: Env,
  account: AccountRow,
  reportType: string,
  window: { from: string; to: string },
  opts: { waitMs?: number; lookbackMs?: number } = {},
): Promise<{ texts: string[]; requested?: string; pending?: string }> {
  const since = new Date(Date.now() - (opts.lookbackMs ?? 3 * 86_400_000)).toISOString();
  const texts: string[] = [];
  const done = await listReports(env, account, reportType, ['DONE'], since);
  const running = await listReports(env, account, reportType, ['IN_QUEUE', 'IN_PROGRESS'], since);
  let requested: string | undefined;
  let pending: string | undefined = running[0]?.reportId;
  if (!pending) {
    requested = await createReport(env, account, reportType, window.from, window.to);
    pending = requested;
  }
  const fresh = opts.waitMs ? await waitForReport(env, account, pending, opts.waitMs) : null;
  if (fresh?.processingStatus === 'DONE' && fresh.reportDocumentId) {
    texts.push(await downloadReport(env, account, fresh.reportDocumentId));
    pending = undefined;
  } else if (fresh && fresh.processingStatus !== 'DONE') {
    pending = undefined; // CANCELLED (no data) or FATAL: nothing to wait for
  }
  if (!texts.length && done[0]?.reportDocumentId) texts.push(await downloadReport(env, account, done[0].reportDocumentId));
  return { texts, requested, pending };
}
