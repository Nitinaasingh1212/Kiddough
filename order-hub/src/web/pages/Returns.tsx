// Returns (Amazon track A3): returns reported by Amazon, linked to orders; raise a claim/case as an Issue.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, fmtDateTime, fmtRupees } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Input, PageHeader, Spinner } from '../components/ui';
import { NewIssueModal } from './Issues';
import { PlatformBadge, StatusBadge } from './Orders';

interface ReturnDetails {
  kind?: 'MFN' | 'FBA';
  channelOrderId?: string;
  sku?: string | null;
  asin?: string | null;
  qty?: number;
  reason?: string | null;
  channelStatus?: string | null;
  returnDate?: string | null;
  trackingId?: string | null;
  carrier?: string | null;
  disposition?: string | null;
  comments?: string | null;
  productName?: string | null;
  refundPaise?: number | null;
  masterSku?: string | null;
}
export interface ReturnRow {
  id: number;
  order_id: number | null;
  status: string;
  return_awb: string | null;
  created_at: string;
  channel_order_id: string | null;
  order_status: string | null;
  account_name: string | null;
  platform: string | null;
  master_skus: string | null;
  details: ReturnDetails;
}
interface Account { id: number; display_name: string; platform: string; last_sync_at: string | null; last_result: { ok: boolean; reports?: { kind: string; ok: boolean; error?: string; rows?: number; pending?: boolean }[] } | null }

const STATUS_LABEL: Record<string, string> = { EXPECTED: 'Coming back to us', IN_TRANSIT: 'In transit', RECEIVED: 'Received', QC_DONE: 'QC done', RESTOCKED: 'Restocked', CLAIM_RAISED: 'Claim raised', CLOSED: 'Closed' };
const reasonText = (r?: string | null) => (r ? r.replace(/_/g, ' ').toLowerCase() : '—');

export function ReturnsPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const kind = sp.get('kind') ?? '';
  const unmatched = sp.get('unmatched') === '1';
  const offset = Number(sp.get('offset') ?? 0);
  const [q, setQ] = useState(sp.get('q') ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<number | null>(null);
  const [issueFor, setIssueFor] = useState<ReturnRow | null>(null);
  const qs = new URLSearchParams({ limit: '50', offset: String(offset) });
  if (kind) qs.set('kind', kind);
  if (unmatched) qs.set('unmatched', '1');
  if (sp.get('q')) qs.set('q', sp.get('q')!);
  const { data, error, loading, reload } = useApi<{ returns: ReturnRow[]; total: number; counts: Record<string, number>; accounts: Account[] }>(`/api/returns?${qs}`);
  const users = useApi<{ users: { id: number; name: string }[] }>(can('issues.manage') ? '/api/issues?status=open&limit=1' : null);
  const go = (p: Record<string, string>) => setSp(new URLSearchParams(p));

  async function sync(id: number) {
    setSyncing(id);
    setErr(null);
    setMsg(null);
    try {
      const r = await api<{ created: number; updated: number; reports: { kind: string; ok: boolean; error?: string; pending?: boolean }[] }>('/api/returns/sync', { body: { accountId: id } });
      const notes = r.reports.map((x) => `${x.kind === 'FBA' ? 'FBA' : 'Self-ship'}: ${x.ok ? (x.pending ? 'report still being prepared by Amazon' : 'ok') : x.error}`).join(' · ');
      setMsg(`${r.created} new, ${r.updated} updated. ${notes}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSyncing(null);
      void reload();
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Returns" subtitle="Returns Amazon reports for your orders. Self-ship returns come back to you; FBA returns go to Amazon's warehouse." />
      {msg && <Alert kind="success">{msg}</Alert>}
      {err && <Alert>{err}</Alert>}
      {data?.accounts.map((a) => (
        <Card key={a.id}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div>
              <PlatformBadge platform={a.platform} /> <span className="font-medium">{a.display_name}</span>
              <div className="text-xs text-slate-500">Last returns sync: {a.last_sync_at ? fmtDateTime(a.last_sync_at) : 'never'} (daily at 9:00, last 30 days)</div>
            </div>
            {can('returns.manage') && <Button size="sm" variant="secondary" busy={syncing === a.id} disabled={syncing !== null} onClick={() => void sync(a.id)}>Sync returns now</Button>}
          </div>
          {a.last_result?.reports?.filter((r) => !r.ok).map((r) => (
            <div key={r.kind} className="mt-2"><Alert kind={a.last_result?.ok ? 'warn' : 'error'}>{r.kind === 'FBA' ? 'FBA returns' : 'Self-ship returns'}: {r.error}</Alert></div>
          ))}
        </Card>
      ))}
      <div className="flex flex-wrap gap-2 text-sm">
        <Button size="sm" variant={!kind && !unmatched ? 'primary' : 'secondary'} onClick={() => go({})}>All{data ? ` (${data.counts.all})` : ''}</Button>
        <Button size="sm" variant={kind === 'MFN' ? 'primary' : 'secondary'} onClick={() => go({ kind: 'MFN' })}>Self-ship{data ? ` (${data.counts.MFN})` : ''}</Button>
        <Button size="sm" variant={kind === 'FBA' ? 'primary' : 'secondary'} onClick={() => go({ kind: 'FBA' })}>FBA{data ? ` (${data.counts.FBA})` : ''}</Button>
        <Button size="sm" variant={unmatched ? 'primary' : 'secondary'} onClick={() => go({ unmatched: '1' })}>Order not in hub{data ? ` (${data.counts.unmatched})` : ''}</Button>
      </div>
      <Card>
        <form className="mb-3 flex gap-2" onSubmit={(e) => (e.preventDefault(), setSp(new URLSearchParams({ ...Object.fromEntries(sp), q: q.trim() })))}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search order id, SKU, reason, tracking id" className="max-w-sm" />
          <Button type="submit" variant="secondary">Search</Button>
        </form>
        {error && <Alert>{error}</Alert>}
        {loading && !data ? <Spinner /> : !data?.returns.length ? (
          <p className="text-sm text-slate-500">{data?.counts.all ? 'No returns match.' : 'No returns yet. Press “Sync returns now”.'}</p>
        ) : (
          <ReturnsTable rows={data.returns} onIssue={can('issues.manage') ? setIssueFor : undefined} />
        )}
        {data && data.total > 50 && (
          <div className="mt-3 flex justify-end gap-2 text-sm">
            <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => setSp(new URLSearchParams({ ...Object.fromEntries(sp), offset: String(Math.max(0, offset - 50)) }))}>← Prev</Button>
            <Button size="sm" variant="secondary" disabled={offset + 50 >= data.total} onClick={() => setSp(new URLSearchParams({ ...Object.fromEntries(sp), offset: String(offset + 50) }))}>Next →</Button>
          </div>
        )}
      </Card>
      {issueFor?.order_id && issueFor.channel_order_id && (
        <NewIssueModal
          open
          order={{ id: issueFor.order_id, channel_order_id: issueFor.channel_order_id, platform: issueFor.platform ?? 'amazon' }}
          users={users.data?.users ?? []}
          onClose={() => setIssueFor(null)}
          onCreated={() => (setIssueFor(null), setMsg('Issue raised. Track it on the Issues page.'))}
        />
      )}
    </div>
  );
}

export function ReturnsTable({ rows, onIssue }: { rows: ReturnRow[]; onIssue?: (r: ReturnRow) => void }) {
  return (
    <div className="-mx-4 overflow-x-auto">
      <table className="w-full min-w-[860px] text-sm">
        <thead className="border-b text-left text-xs uppercase text-slate-500">
          <tr>
            <th className="px-4 py-2">Returned on</th>
            <th className="px-2 py-2">Order</th>
            <th className="px-2 py-2">Item</th>
            <th className="px-2 py-2">Reason</th>
            <th className="px-2 py-2">Amazon status</th>
            <th className="px-2 py-2">Hub status</th>
            <th className="px-2 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y align-top">
          {rows.map((r) => {
            const d = r.details;
            return (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-2 text-xs">{fmtDateTime(d.returnDate ?? r.created_at)}<div><Badge color={d.kind === 'FBA' ? 'purple' : 'slate'}>{d.kind === 'FBA' ? 'FBA' : 'Self-ship'}</Badge></div></td>
                <td className="px-2 py-2">
                  {r.order_id ? <Link to={`/orders/${r.order_id}`} className="font-mono text-xs text-brand-700 hover:underline">{r.channel_order_id}</Link> : <span className="font-mono text-xs">{d.channelOrderId}</span>}
                  {r.order_status && <div><StatusBadge status={r.order_status} /></div>}
                  {!r.order_id && <div className="text-xs text-slate-400">order not in hub</div>}
                </td>
                <td className="px-2 py-2">
                  <code className="text-xs">{d.sku ?? '—'}</code> ×{d.qty ?? 1}
                  {d.masterSku ? <div className="text-xs text-slate-500">→ {d.masterSku}</div> : d.sku && <div><Badge color="red">SKU not mapped</Badge></div>}
                  {d.productName && <div className="line-clamp-1 max-w-[16rem] text-xs text-slate-500">{d.productName}</div>}
                </td>
                <td className="px-2 py-2 text-xs">
                  {reasonText(d.reason)}
                  {d.comments && <div className="text-slate-500">“{d.comments}”</div>}
                </td>
                <td className="px-2 py-2 text-xs">
                  {d.channelStatus ?? '—'}
                  {d.disposition && <div className="text-slate-500">Condition: {reasonText(d.disposition)}</div>}
                  {r.return_awb && <div className="text-slate-500">Tracking {d.carrier ? `${d.carrier} ` : ''}<code>{r.return_awb}</code></div>}
                  {d.refundPaise ? <div className="text-slate-500">Refunded {fmtRupees(d.refundPaise)}</div> : null}
                </td>
                <td className="px-2 py-2"><Badge color={r.status === 'EXPECTED' ? 'amber' : 'slate'}>{STATUS_LABEL[r.status] ?? r.status}</Badge></td>
                <td className="px-2 py-2 text-right">{onIssue && r.order_id && <Button size="sm" variant="secondary" onClick={() => onIssue(r)}>Raise issue / claim</Button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function OrderReturnsCard({ orderId }: { orderId: number }) {
  const { data } = useApi<{ returns: ReturnRow[] }>(`/api/returns?orderId=${orderId}`);
  if (!data?.returns.length) return null;
  return (
    <Card title="Returns">
      <ReturnsTable rows={data.returns} />
    </Card>
  );
}
