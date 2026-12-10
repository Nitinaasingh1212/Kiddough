// Listings (Amazon track A2): what is live on the channel, price, stock, listing issues, mapping to master SKUs.
import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, fmtDateTime, fmtRupees } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Input, PageHeader, Select, Spinner } from '../components/ui';
import { MapSkuModal, PlatformBadge } from './Orders';

interface Listing {
  channel_account_id: number;
  channel_sku: string;
  title: string | null;
  asin: string | null;
  price_paise: number | null;
  quantity: number | null;
  status: string | null;
  fulfillment_channel: string | null;
  suppressed: number;
  error_count: number;
  warning_count: number;
  image_url: string | null;
  channel_updated_at: string | null;
  fetched_at: string;
  suggested_master_sku: string | null;
  match_score: number | null;
  account_name: string;
  platform: string;
  master_sku: string | null;
  master_name: string | null;
}
interface Account { id: number; display_name: string; platform: string; enabled: number; last_sync_at: string | null; last_result: { ok: boolean; error?: string; listings?: number } | null }
interface ListResp { listings: Listing[]; total: number; counts: Record<string, number>; accounts: Account[] }
interface Issue { id: number; code: string; severity: string; message: string; categories: string | null; attribute_names: string | null; enforcement: string | null }

const FILTER_LABEL: [string, string][] = [
  ['all', 'All'],
  ['issues', 'With issues'],
  ['errors', 'Errors'],
  ['suppressed', 'Suppressed'],
  ['not_buyable', 'Not buyable'],
  ['unmapped', 'Not mapped'],
];
const PAGE = 50;

export function ListingsPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const filter = sp.get('filter') ?? 'all';
  const accountId = sp.get('accountId') ?? '';
  const offset = Number(sp.get('offset') ?? 0);
  const [q, setQ] = useState(sp.get('q') ?? '');
  const [open, setOpen] = useState<string | null>(null);
  const [mapTarget, setMapTarget] = useState<{ accountId: number; accountName: string; channelSku: string; suggestion?: string | null } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<number | null>(null);
  const qs = new URLSearchParams({ filter, limit: String(PAGE), offset: String(offset) });
  if (accountId) qs.set('accountId', accountId);
  if (sp.get('q')) qs.set('q', sp.get('q')!);
  const { data, error, loading, reload } = useApi<ListResp>(`/api/listings?${qs}`);
  const set = (k: string, v: string | null) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'offset') n.delete('offset');
    setSp(n);
  };

  async function sync(id: number) {
    setSyncing(id);
    setErr(null);
    setMsg(null);
    try {
      const r = await api<{ listings: number; issues: number; suppressed: number }>('/api/listings/sync', { body: { accountId: id } });
      setMsg(`Synced ${r.listings} listing(s): ${r.issues} issue(s), ${r.suppressed} suppressed.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSyncing(null);
      void reload();
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Listings" subtitle="Your listings on each channel: status, price, stock, problems Amazon reports, and the master SKU each one maps to." />
      {msg && <Alert kind="success">{msg}</Alert>}
      {err && <Alert>{err}</Alert>}
      {data && (
        <div className="grid gap-3 md:grid-cols-2">
          {data.accounts.map((a) => (
            <Card key={a.id}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>
                  <PlatformBadge platform={a.platform} /> <span className="font-medium">{a.display_name}</span>
                  <div className="text-xs text-slate-500">Last listing sync: {a.last_sync_at ? fmtDateTime(a.last_sync_at) : 'never'} (runs daily at 9:00)</div>
                </div>
                {can('catalog.edit') && <Button size="sm" variant="secondary" busy={syncing === a.id} disabled={syncing !== null} onClick={() => void sync(a.id)}>Sync listings now</Button>}
              </div>
              {a.last_result && !a.last_result.ok && <div className="mt-2"><Alert>Last sync failed: {a.last_result.error}</Alert></div>}
            </Card>
          ))}
          {!data.accounts.length && <Alert kind="info">No Amazon or Shopify API account yet. Add one on <Link className="underline" to="/integrations">Integrations</Link>.</Alert>}
        </div>
      )}
      <div className="flex flex-wrap gap-2 text-sm">
        {FILTER_LABEL.map(([v, label]) => (
          <Button key={v} size="sm" variant={filter === v ? 'primary' : 'secondary'} onClick={() => set('filter', v === 'all' ? null : v)}>
            {label}{data ? ` (${data.counts[v] ?? 0})` : ''}
          </Button>
        ))}
      </div>
      <Card>
        <form className="mb-3 flex flex-wrap gap-2" onSubmit={(e) => (e.preventDefault(), set('q', q.trim() || null))}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search SKU, ASIN, title, master SKU" className="max-w-sm" />
          {data && data.accounts.length > 1 && (
            <Select value={accountId} onChange={(e) => set('accountId', e.target.value || null)} className="max-w-[14rem]">
              <option value="">All accounts</option>
              {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.display_name}</option>)}
            </Select>
          )}
          <Button type="submit" variant="secondary">Search</Button>
        </form>
        {error && <Alert>{error}</Alert>}
        {loading && !data ? (
          <Spinner />
        ) : !data?.listings.length ? (
          <p className="text-sm text-slate-500">{data?.counts.all ? 'No listings match.' : 'No listings yet. Press “Sync listings now” (Amazon: needs the Product Listing role on the app; Shopify: needs read_products).'}</p>
        ) : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="border-b text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2">Listing</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2 text-right">Price</th>
                  <th className="px-2 py-2 text-right">Stock</th>
                  <th className="px-2 py-2">Issues</th>
                  <th className="px-2 py-2">Master SKU</th>
                </tr>
              </thead>
              <tbody className="divide-y align-top">
                {data.listings.map((l) => {
                  const key = `${l.channel_account_id}|${l.channel_sku}`;
                  const buyable = (l.status ?? '').split(',').includes('BUYABLE');
                  return (
                    <Fragment key={key}>
                      <tr>
                        <td className="px-4 py-2">
                          <div className="flex gap-2">
                            {l.image_url && <img src={l.image_url} alt="" className="h-10 w-10 rounded object-contain" loading="lazy" referrerPolicy="no-referrer" />}
                            <div className="min-w-0">
                              <code className="text-xs">{l.channel_sku}</code>
                              {l.title && <div className="line-clamp-2 max-w-md text-xs text-slate-600">{l.title}</div>}
                              {l.asin && <a className="text-xs text-brand-700 hover:underline" href={`https://www.amazon.in/dp/${encodeURIComponent(l.asin)}`} target="_blank" rel="noreferrer">{l.asin} ↗</a>}
                            </div>
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex flex-wrap gap-1">
                            {l.suppressed ? <Badge color="red">Suppressed</Badge> : buyable ? <Badge color="green">Buyable</Badge> : <Badge color="amber">Not buyable</Badge>}
                            {l.fulfillment_channel && <Badge color={l.fulfillment_channel === 'DEFAULT' ? 'slate' : 'purple'}>{l.fulfillment_channel === 'DEFAULT' ? 'Self-ship' : 'FBA'}</Badge>}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right">{l.price_paise === null ? '—' : fmtRupees(l.price_paise)}</td>
                        <td className="px-2 py-2 text-right">{l.quantity ?? '—'}</td>
                        <td className="px-2 py-2">
                          {l.error_count + l.warning_count > 0 ? (
                            <button type="button" className="flex gap-1" onClick={() => setOpen(open === key ? null : key)}>
                              {l.error_count > 0 && <Badge color="red">{l.error_count} error(s)</Badge>}
                              {l.warning_count > 0 && <Badge color="amber">{l.warning_count} warning(s)</Badge>}
                              <span className="text-xs text-brand-700">{open === key ? 'hide' : 'show'}</span>
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">none</span>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          {l.master_sku ? (
                            <>
                              <Link className="font-medium text-brand-800 hover:underline" to={`/catalog/sku?sku=${encodeURIComponent(l.master_sku)}`}>{l.master_sku}</Link>
                              <div className="text-xs text-slate-500">{l.master_name}</div>
                            </>
                          ) : (
                            <span className="flex flex-wrap items-center gap-1">
                              <Badge color="red">Not mapped</Badge>
                              {can('catalog.edit') && (
                                <Button size="sm" variant="secondary" onClick={() => setMapTarget({ accountId: l.channel_account_id, accountName: l.account_name, channelSku: l.channel_sku, suggestion: l.suggested_master_sku })}>
                                  {l.suggested_master_sku ? `Map (suggested: ${l.suggested_master_sku})` : 'Map'}
                                </Button>
                              )}
                            </span>
                          )}
                        </td>
                      </tr>
                      {open === key && (
                        <tr>
                          <td colSpan={6} className="bg-slate-50 px-4 py-2"><ListingIssues accountId={l.channel_account_id} sku={l.channel_sku} /></td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > PAGE && (
          <div className="mt-3 flex items-center justify-end gap-2 text-sm">
            <span className="text-slate-500">{offset + 1}–{Math.min(offset + PAGE, data.total)} of {data.total}</span>
            <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => set('offset', String(Math.max(0, offset - PAGE)))}>← Prev</Button>
            <Button size="sm" variant="secondary" disabled={offset + PAGE >= data.total} onClick={() => set('offset', String(offset + PAGE))}>Next →</Button>
          </div>
        )}
      </Card>
      <MapSkuModal target={mapTarget} onClose={() => setMapTarget(null)} onDone={(m) => (setMapTarget(null), setMsg(m), void reload())} />
    </div>
  );
}

function ListingIssues({ accountId, sku }: { accountId: number; sku: string }) {
  const { data, error } = useApi<{ issues: Issue[] }>(`/api/listings/issues?accountId=${accountId}&sku=${encodeURIComponent(sku)}`);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;
  return (
    <ul className="space-y-2 text-sm">
      {data.issues.map((i) => (
        <li key={i.id}>
          <div className="flex flex-wrap items-center gap-1">
            <Badge color={i.severity === 'ERROR' ? 'red' : i.severity === 'WARNING' ? 'amber' : 'slate'}>{i.severity}</Badge>
            {i.enforcement && <Badge color="red">{i.enforcement.replace(/_/g, ' ').toLowerCase()}</Badge>}
            <code className="text-xs text-slate-500">{i.code}</code>
            {i.attribute_names && <span className="text-xs text-slate-500">field: {i.attribute_names}</span>}
          </div>
          <div>{i.message}</div>
        </li>
      ))}
      <li className="text-xs text-slate-500">Fix these on Seller Central (Inventory → Fix your listings); the next sync clears them. Track a case with Amazon on the Issues page.</li>
    </ul>
  );
}
