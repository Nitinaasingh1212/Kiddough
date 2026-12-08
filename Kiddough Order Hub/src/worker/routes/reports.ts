// Amazon reports (Seller Central → Inventory → Inventory reports): list, request and download, through the
// SP-API Reports API. Read-only towards the seller account: requesting a report changes nothing on Amazon.
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { audit, badRequest, intParam, notFound } from '../lib/util';
import { REPORT_GROUPS, REPORT_TYPE_BY_ID, REPORT_TYPES, type ReportGroup } from '../../shared/amazon-report-types';
import { createReport, downloadReportBytes, getReport, listReportsOfTypes, parseTsv, reportText, tsvToCsv } from '../integrations/amazon-reports';
import { sendFbaReportToSheet, sheetConfigured } from '../integrations/google-sheet';
import type { AccountRow } from '../integrations/health';
import { ChannelApiError } from '../integrations/http';

export const reportRoutes = new Hono<AppEnv>();
reportRoutes.use('*', requirePerm('reports.view'));

async function amazonAccount(db: D1Database, id: unknown): Promise<AccountRow> {
  const accountId = intParam(id as string | undefined, 0);
  const a = accountId
    ? await db.prepare('SELECT id, platform, tier, display_name, enabled, settings_json FROM channel_accounts WHERE id = ?').bind(accountId).first<AccountRow>()
    : await db.prepare("SELECT id, platform, tier, display_name, enabled, settings_json FROM channel_accounts WHERE platform = 'amazon' AND tier = 'api' ORDER BY id LIMIT 1").first<AccountRow>();
  if (!a) throw notFound('No Amazon API account. Add one on the Integrations page.');
  if (a.platform !== 'amazon' || a.tier !== 'api') throw badRequest('Reports are available for Amazon API accounts');
  return a;
}

/** Plain-language reason for a refused report call. */
function channelError(e: unknown, roleHint: string): { error: string; needsRole?: string; throttled?: boolean } {
  if (e instanceof ChannelApiError && e.status === 403) return { error: `Amazon refused access. These reports need the "${roleHint}" role on the app (then authorize the app again and paste the new refresh token).`, needsRole: roleHint };
  if (e instanceof ChannelApiError && e.status === 429) return { error: 'Amazon is limiting report requests right now. Wait a minute and try again.', throttled: true };
  return { error: (e as Error).message.slice(0, 400) };
}

reportRoutes.get('/types', async (c) => {
  const r = await c.env.DB.prepare("SELECT id, display_name FROM channel_accounts WHERE platform = 'amazon' AND tier = 'api' ORDER BY id").all<{ id: number; display_name: string }>();
  return c.json({ groups: REPORT_GROUPS, types: REPORT_TYPES, accounts: r.results, sheetConfigured: sheetConfigured(c.env) });
});

/** Reports Amazon has for this group in the last 90 days (requested by anyone: Seller Central, Order Hub or a schedule). */
reportRoutes.get('/', async (c) => {
  const group = (c.req.query('group') ?? 'inventory') as ReportGroup;
  const def = REPORT_GROUPS.find((g) => g.id === group);
  if (!def) throw badRequest('Unknown report group');
  const account = await amazonAccount(c.env.DB, c.req.query('accountId'));
  const types = REPORT_TYPES.filter((t) => t.group === group).map((t) => t.type);
  const since = new Date(Date.now() - 89 * 86_400_000).toISOString();
  try {
    const reports = await listReportsOfTypes(c.env, account, types, since);
    return c.json({
      accountId: account.id,
      reports: reports.map((r) => ({
        reportId: r.reportId,
        reportType: r.reportType,
        label: REPORT_TYPE_BY_ID[r.reportType]?.label ?? r.reportType,
        status: r.processingStatus,
        createdTime: r.createdTime ?? null,
        dataStartTime: r.dataStartTime ?? null,
        dataEndTime: r.dataEndTime ?? null,
        downloadable: r.processingStatus === 'DONE' && !!r.reportDocumentId,
      })),
    });
  } catch (e) {
    return c.json({ accountId: account.id, reports: [], ...channelError(e, def.role) });
  }
});

/** Ask Amazon to prepare a report. It shows up in the list as "In queue" → "Done" (usually within a few minutes). */
reportRoutes.post('/request', async (c) => {
  const b = await c.req.json<{ accountId?: number; reportType?: string; from?: string; to?: string }>().catch(() => ({}) as Record<string, never>);
  const def = REPORT_TYPE_BY_ID[String(b.reportType ?? '')];
  if (!def) throw badRequest('Choose a report type');
  const account = await amazonAccount(c.env.DB, b.accountId);
  const now = Date.now();
  let from: string;
  let to: string;
  if (def.dateRange) {
    const f = Date.parse(String(b.from ?? ''));
    const t = Date.parse(String(b.to ?? ''));
    if (!Number.isFinite(f) || !Number.isFinite(t) || f >= t) throw badRequest('Pick a valid date range (from before to)');
    if (t - f > 31 * 86_400_000) throw badRequest('The date range can be at most 31 days');
    from = new Date(f).toISOString();
    // Amazon rejects an end time in the future.
    to = new Date(Math.min(t, now - 5 * 60_000)).toISOString();
  } else {
    from = new Date(now - 86_400_000).toISOString();
    to = new Date(now - 5 * 60_000).toISOString();
  }
  try {
    const reportId = await createReport(c.env, account, def.type, from, to);
    await audit(c.env.DB, c.get('user').id, 'reports.request', 'channel_account', String(account.id), { reportType: def.type, reportId, from, to });
    return c.json({ ok: true, reportId });
  } catch (e) {
    const group = REPORT_GROUPS.find((g) => g.id === def.group)!;
    return c.json({ ok: false, ...channelError(e, group.role) }, 502);
  }
});

/** A finished report's bytes, or a 400 when Amazon has not finished it. */
async function finishedReport(c: Context<AppEnv>, account: AccountRow, reportId: string) {
  const r = await getReport(c.env, account, reportId);
  if (r.processingStatus !== 'DONE' || !r.reportDocumentId) throw badRequest(`This report is not ready (${r.processingStatus.toLowerCase().replace(/_/g, ' ')})`);
  return { meta: r, bytes: await downloadReportBytes(c.env, account, r.reportDocumentId) };
}

/** Download one report: ?format=csv (default on the page) or the tab-delimited .txt Amazon produced. */
reportRoutes.get('/:reportId{[0-9]+}/download', async (c) => {
  const account = await amazonAccount(c.env.DB, c.req.query('accountId'));
  const reportId = c.req.param('reportId');
  const csv = c.req.query('format') === 'csv';
  try {
    const { meta: r, bytes } = await finishedReport(c, account, reportId);
    const label = (REPORT_TYPE_BY_ID[r.reportType]?.label ?? r.reportType).replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');
    const day = (r.createdTime ?? new Date().toISOString()).slice(0, 10);
    const name = `${label}-${day}-${reportId}.${csv ? 'csv' : 'txt'}`;
    await audit(c.env.DB, c.get('user').id, 'reports.download', 'channel_account', String(account.id), { reportType: r.reportType, reportId, format: csv ? 'csv' : 'txt' });
    return new Response(csv ? tsvToCsv(reportText(bytes)) : bytes, {
      headers: {
        'content-type': csv ? 'text/csv; charset=utf-8' : 'text/tab-separated-values',
        'content-disposition': `attachment; filename="${name}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (e) {
    if (!(e instanceof ChannelApiError)) throw e;
    return c.json(channelError(e, 'the role for this report'), 502);
  }
});

/** Put a finished FBA Inventory report into the Google Sheet's "Amazon FBA Report" tab (replaces what is there). */
reportRoutes.post('/:reportId{[0-9]+}/to-sheet', async (c) => {
  const b = await c.req.json<{ accountId?: number }>().catch(() => ({}) as Record<string, never>);
  if (!sheetConfigured(c.env)) throw badRequest('Google Sheet is not set up: add SHEET_URL and SHEET_TOKEN to .env and restart the hub');
  const account = await amazonAccount(c.env.DB, b.accountId);
  const reportId = c.req.param('reportId');
  try {
    const { meta: r, bytes } = await finishedReport(c, account, reportId);
    if (!REPORT_TYPE_BY_ID[r.reportType]?.sheet) throw badRequest(`Only the ${REPORT_TYPES.filter((t) => t.sheet).map((t) => t.label).join(', ')} report goes to the Google Sheet`);
    const { headers, rows } = parseTsv(reportText(bytes));
    const user = c.get('user');
    const out = await sendFbaReportToSheet(c.env, `${user.name} (Order Hub)`, { reportId, headers, rows: rows.map((row) => headers.map((h) => row[h] ?? '')) });
    await audit(c.env.DB, user.id, 'reports.to_sheet', 'channel_account', String(account.id), { reportType: r.reportType, reportId, rows: rows.length, ok: out.ok, error: out.error });
    if (!out.ok) return c.json({ ok: false, error: `Google Sheet: ${out.error ?? 'refused the report'}` }, 502);
    return c.json({ ok: true, rows: out.rows ?? rows.length, replaced: out.replaced ?? null });
  } catch (e) {
    if (!(e instanceof ChannelApiError)) throw e;
    return c.json({ ok: false, ...channelError(e, 'Amazon Fulfillment') }, 502);
  }
});
