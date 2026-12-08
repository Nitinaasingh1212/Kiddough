// Amazon reports, like Seller Central → Inventory → Inventory reports: request a report, see its status, download it.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, fmtDateTime } from '../api';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Field, Input, PageHeader, Select, Spinner } from '../components/ui';
import type { ReportGroup, ReportTypeDef } from '../../shared/amazon-report-types';

interface ReportRow { reportId: string; reportType: string; label: string; status: string; createdTime: string | null; dataStartTime: string | null; dataEndTime: string | null; downloadable: boolean }
interface Meta { groups: { id: ReportGroup; label: string; role: string }[]; types: ReportTypeDef[]; accounts: { id: number; display_name: string }[]; sheetConfigured: boolean }

const STATUS: Record<string, { label: string; color: 'green' | 'amber' | 'red' | 'slate' }> = {
  DONE: { label: 'Done', color: 'green' },
  IN_QUEUE: { label: 'In queue', color: 'amber' },
  IN_PROGRESS: { label: 'In progress', color: 'amber' },
  CANCELLED: { label: 'No data', color: 'slate' },
  FATAL: { label: 'Failed', color: 'red' },
};

const dayIso = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

export function ReportsPage() {
  const [sp, setSp] = useSearchParams();
  const group = (sp.get('group') ?? 'inventory') as ReportGroup;
  const meta = useApi<Meta>('/api/reports/types');
  const accountId = sp.get('accountId') ?? String(meta.data?.accounts[0]?.id ?? '');
  const list = useApi<{ reports: ReportRow[]; error?: string; needsRole?: string; throttled?: boolean }>(
    meta.data?.accounts.length ? `/api/reports?group=${group}&accountId=${accountId}` : null,
  );
  const types = meta.data?.types.filter((t) => t.group === group) ?? [];
  const [type, setType] = useState('');
  const [from, setFrom] = useState(dayIso(-7));
  const [to, setTo] = useState(dayIso(0));
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const sheetTypes = new Set(meta.data?.types.filter((t) => t.sheet).map((t) => t.type) ?? []);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const chosen = types.find((t) => t.type === type);

  const setParam = (p: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(p)) n.set(k, v);
    setSp(n);
    setType('');
    setMsg(null);
    setErr(null);
  };

  async function request() {
    if (!chosen) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const body: Record<string, unknown> = { accountId: Number(accountId), reportType: chosen.type };
      if (chosen.dateRange) {
        body.from = `${from}T00:00:00+05:30`;
        body.to = `${to}T23:59:59+05:30`;
      }
      const r = await api<{ reportId: string }>('/api/reports/request', { body });
      setMsg(`Requested “${chosen.label}” (batch ${r.reportId}). Amazon usually prepares it in 1–15 minutes: press Refresh to see it turn Done.`);
      setType('');
      void list.reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toSheet(r: ReportRow) {
    if (!confirm('Replace the "Amazon FBA Report" tab in the Google Sheet with this report? The current tab is kept in "Amazon FBA Report (previous)".')) return;
    setSending(r.reportId);
    setMsg(null);
    setErr(null);
    try {
      const out = await api<{ rows: number; replaced: number | null }>(`/api/reports/${r.reportId}/to-sheet`, { body: { accountId: Number(accountId) } });
      setMsg(`Google Sheet updated: ${out.rows} rows written to "Amazon FBA Report"${out.replaced != null ? ` (it had ${out.replaced})` : ''}. The sheet's formulas update Amazon stock from it.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSending(null);
    }
  }

  async function download(r: ReportRow, format: 'csv' | 'txt') {
    setDownloading(r.reportId);
    setErr(null);
    try {
      const res = await fetch(`/api/reports/${r.reportId}/download?accountId=${accountId}&format=${format}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Download failed (${res.status})`);
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `${r.reportType}-${r.reportId}.${format}`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setDownloading(null);
    }
  }

  if (meta.loading && !meta.data) return <Spinner />;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports"
        subtitle="Amazon reports, the same as Seller Central → Inventory reports. Request one, wait until it says Done, then download it as CSV (or Amazon's own tab-separated .txt). Amazon keeps reports for 90 days."
        actions={<Button variant="secondary" size="sm" busy={list.loading} onClick={() => void list.reload()}>Refresh</Button>}
      />
      {meta.error && <Alert>{meta.error}</Alert>}
      {meta.data && !meta.data.accounts.length && <Alert kind="info">No Amazon API account yet. Add one on the Integrations page.</Alert>}
      {meta.data && meta.data.accounts.length > 1 && (
        <Field label="Amazon account">
          <Select value={accountId} onChange={(e) => setParam({ accountId: e.target.value })} className="max-w-xs">
            {meta.data.accounts.map((a) => <option key={a.id} value={a.id}>{a.display_name}</option>)}
          </Select>
        </Field>
      )}
      <div className="flex flex-wrap gap-1 border-b">
        {meta.data?.groups.map((g) => (
          <button key={g.id} onClick={() => setParam({ group: g.id })} className={`-mb-px border-b-2 px-3 py-2 text-sm ${g.id === group ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {g.label}
          </button>
        ))}
      </div>
      {msg && <Alert kind="success">{msg}</Alert>}
      {err && <Alert>{err}</Alert>}
      <Card title="Request a report">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Report type">
            <Select value={type} onChange={(e) => setType(e.target.value)} className="min-w-[16rem]">
              <option value="">Choose a report…</option>
              {types.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
            </Select>
          </Field>
          {chosen?.dateRange && (
            <>
              <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To"><Input type="date" value={to} min={from} max={dayIso(0)} onChange={(e) => setTo(e.target.value)} /></Field>
            </>
          )}
          <Button disabled={!chosen || !accountId} busy={busy} onClick={() => void request()}>Request</Button>
        </div>
        {chosen?.help && <p className="mt-2 text-xs text-slate-500">{chosen.help}</p>}
        {chosen?.dateRange && <p className="mt-1 text-xs text-slate-500">Up to 31 days per report.</p>}
        {group === 'fba' && meta.data && !meta.data.sheetConfigured && <p className="mt-2 text-xs text-slate-500">To send the FBA Inventory report straight to the Google Sheet, set up the sheet link (README → Google Sheet).</p>}
      </Card>
      <Card>
        {list.error && <Alert>{list.error}</Alert>}
        {list.data?.error && <Alert kind={list.data.throttled ? 'warn' : 'error'}>{list.data.error}</Alert>}
        {list.loading && !list.data ? <Spinner /> : !list.data?.reports.length ? (
          !list.data?.error && <p className="text-sm text-slate-500">No reports of this kind in the last 90 days. Request one above.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2">Report type + date requested</th>
                  <th className="px-2 py-2">Covers</th>
                  <th className="px-2 py-2">Batch ID</th>
                  <th className="px-2 py-2">Report status</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {list.data.reports.map((r) => {
                  const s = STATUS[r.status] ?? { label: r.status, color: 'slate' as const };
                  return (
                    <tr key={r.reportId}>
                      <td className="px-4 py-2"><div className="font-medium">{r.label}</div><div className="text-xs text-slate-500">{fmtDateTime(r.createdTime)}</div></td>
                      <td className="px-2 py-2 text-xs text-slate-500">{r.dataStartTime && r.dataEndTime ? `${fmtDateTime(r.dataStartTime)} – ${fmtDateTime(r.dataEndTime)}` : '—'}</td>
                      <td className="px-2 py-2 font-mono text-xs">{r.reportId}</td>
                      <td className="px-2 py-2"><Badge color={s.color}>{s.label}</Badge></td>
                      <td className="px-2 py-2 text-right">
                        {r.downloadable && (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {sheetTypes.has(r.reportType) && meta.data?.sheetConfigured && (
                              <Button size="sm" variant="secondary" busy={sending === r.reportId} disabled={sending !== null} onClick={() => void toSheet(r)}>Send to Google Sheet</Button>
                            )}
                            <Button size="sm" busy={downloading === r.reportId} disabled={downloading !== null} onClick={() => void download(r, 'csv')}>Download CSV</Button>
                            <button className="text-xs text-slate-500 hover:underline disabled:opacity-50" disabled={downloading !== null} onClick={() => void download(r, 'txt')}>.txt</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
