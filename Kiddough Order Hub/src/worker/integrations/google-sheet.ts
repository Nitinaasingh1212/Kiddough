// Google Sheet link: sends the Amazon FBA inventory report to the sheet's Apps Script web app (the reorder desk's
// Code.gs plus apps-script/HubSync.gs from this repo). The script replaces the "Amazon FBA Report" tab with it,
// keeps the previous copy in "Amazon FBA Report (previous)" and writes one line to its "Desk log".
import type { Env } from '../env';
import { ChannelApiError, fetchRetry, redact } from './http';

export const SHEET_REPORT_TYPE = 'GET_FBA_INVENTORY_PLANNING_DATA';
/** Columns the sheet's formulas and the reorder desk read; the script refuses a report without them. */
export const SHEET_NEEDS = ['snapshot-date', 'asin', 'units-shipped-t30', 'units-shipped-t90'];

export const sheetConfigured = (env: Env) => !!(env.SHEET_URL && env.SHEET_TOKEN);

export interface SheetResult { ok: boolean; rows?: number; replaced?: number; error?: string }

export async function sendFbaReportToSheet(env: Env, by: string, report: { reportId: string; headers: string[]; rows: string[][] }): Promise<SheetResult> {
  if (!sheetConfigured(env)) throw new ChannelApiError('Google Sheet is not set up: add SHEET_URL and SHEET_TOKEN to .env and restart', 0, false);
  const lost = SHEET_NEEDS.filter((h) => !report.headers.includes(h));
  if (lost.length) return { ok: false, error: `This report has no ${lost.join(', ')} column, so it was not sent (the sheet needs the FBA Inventory report)` };
  const res = await fetchRetry(
    String(env.SHEET_URL),
    {
      method: 'POST',
      // text/plain keeps Apps Script from a CORS preflight and still gives doPost the JSON in postData.contents.
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: env.SHEET_TOKEN, by, source: 'order-hub', action: 'amazonFbaReport', ...report }),
      redirect: 'follow',
    },
    { label: 'Google Sheet', retries: 0, timeoutMs: 120_000 },
  );
  const text = await res.text();
  let body: SheetResult;
  try {
    body = JSON.parse(text) as SheetResult;
  } catch {
    throw new ChannelApiError(`Google Sheet answered with something that is not JSON (HTTP ${res.status}): ${redact(text.slice(0, 200))}. Check SHEET_URL is the web app link ending in /exec.`, res.status, false);
  }
  if (!body.ok && /Unknown change "amazonFbaReport"/.test(body.error ?? '')) {
    body.error = 'The sheet script does not know this change yet: add HubSync.gs and the one line in doPost (see README → Google Sheet), then deploy a new version.';
  }
  return body;
}
