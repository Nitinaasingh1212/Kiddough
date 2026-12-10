import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, fmtDateTime, fmtRupees } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { OrderIssuesCard } from './Issues';
import { OrderReturnsCard } from './Returns';
import { ApproveModal, OrderApprovalCard } from './Approval';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner, cx } from '../components/ui';

// ───────────────────────── shared bits ─────────────────────────

interface OrderItem { channel_sku: string; master_sku: string | null; qty: number; units: number; status: string | null }
interface OrderRow {
  id: number;
  channel_account_id: number;
  account_name: string;
  platform: string;
  channel_order_id: string;
  order_date: string;
  dispatch_by: string | null;
  fulfillment_type: string | null;
  payment_mode: 'COD' | 'PREPAID' | null;
  status: string;
  channel_status: string | null;
  total_paise: number;
  buyer_name: string | null;
  ship_state: string | null;
  ship_pincode: string | null;
  shipment_ids: string | null;
  items: OrderItem[];
  hold_reasons: string[];
}
interface SyncAccount { id: number; platform: string; display_name: string; tier: string; enabled: number; dry_run: number; last_sync_at: string | null; last_sync_status: string | null; sync_skip: string | null }
interface Counts { tabs: Record<string, number>; overdue: number; dueSoon: number; dueSoonHours: number; unmappedOpenOrders: number; accounts: SyncAccount[] }

const PLATFORM_COLOR: Record<string, 'amber' | 'blue' | 'green' | 'purple' | 'red'> = { amazon: 'amber', flipkart: 'blue', shopify: 'green', meesho: 'purple', firstcry: 'red' };
const PLATFORM_LABEL: Record<string, string> = { amazon: 'Amazon', flipkart: 'Flipkart', shopify: 'Shopify', meesho: 'Meesho', firstcry: 'FirstCry' };
export const FULFILLMENT_LABEL: Record<string, string> = { AMAZON_FBA: 'FBA', AMAZON_EASY_SHIP: 'Easy Ship', AMAZON_SELF_SHIP: 'Self Ship', FLIPKART_STANDARD: 'Flipkart', SHOPIFY_SELF_SHIP: 'Website' };
const STATUS_COLOR: Record<string, 'blue' | 'amber' | 'purple' | 'green' | 'slate' | 'red'> = {
  NEW: 'blue', ON_HOLD: 'amber', APPROVED: 'purple', PICKING: 'purple', PACKED: 'purple', LABEL_READY: 'purple', READY_TO_DISPATCH: 'purple',
  HANDED_OVER: 'green', DISPATCHED: 'green', DELIVERED: 'green', CANCELLED: 'slate', RETURN_REQUESTED: 'amber', RETURNED: 'amber', ERROR: 'red',
};
const STATUS_LABEL: Record<string, string> = {
  NEW: 'Pending approval', ON_HOLD: 'On hold', APPROVED: 'Approved', PICKING: 'Picking', PACKED: 'Packed', LABEL_READY: 'Label ready', READY_TO_DISPATCH: 'Ready to dispatch',
  HANDED_OVER: 'Handed over', DISPATCHED: 'Dispatched', DELIVERED: 'Delivered', CANCELLED: 'Cancelled', RETURN_REQUESTED: 'Return requested', RETURNED: 'Returned', ERROR: 'Needs attention',
};
const TABS: [string, string][] = [
  ['pending', 'Pending approval'], ['on_hold', 'On hold'], ['in_progress', 'In progress'], ['fba', 'FBA (Amazon ships)'], ['shipped', 'Shipped'], ['cancelled', 'Cancelled'], ['returns', 'Returns'], ['error', 'Needs attention'], ['all', 'All'],
];
const OPEN = ['NEW', 'ON_HOLD', 'APPROVED', 'PICKING', 'PACKED', 'LABEL_READY', 'READY_TO_DISPATCH', 'ERROR'];

export function PlatformBadge({ platform }: { platform: string }) {
  return <Badge color={PLATFORM_COLOR[platform] ?? 'slate'}>{PLATFORM_LABEL[platform] ?? platform}</Badge>;
}
export function StatusBadge({ status, fulfillment }: { status: string; fulfillment?: string | null }) {
  // FBA: Amazon packs and ships it, nothing for us to approve.
  if (fulfillment === 'AMAZON_FBA' && OPEN.includes(status)) return <Badge color="purple">With Amazon (FBA)</Badge>;
  return <Badge color={STATUS_COLOR[status] ?? 'slate'}>{STATUS_LABEL[status] ?? status}</Badge>;
}

function duration(ms: number) {
  const m = Math.round(Math.abs(ms) / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Dispatch-by countdown (SPEC 17). FBA and finished orders show just the date. */
function DueCell({ iso, status, fulfillment, soonHours }: { iso: string | null; status: string; fulfillment: string | null; soonHours: number }) {
  if (!iso) return <span className="text-slate-400">—</span>;
  const diff = Date.parse(iso) - Date.now();
  if (!OPEN.includes(status) || fulfillment === 'AMAZON_FBA') return <span className="text-slate-500">{fmtDateTime(iso)}</span>;
  if (diff < 0) return <span className="font-semibold text-red-600" title={fmtDateTime(iso)}>Overdue {duration(diff)}</span>;
  if (diff < soonHours * 3_600_000) return <span className="font-semibold text-amber-600" title={fmtDateTime(iso)}>in {duration(diff)}</span>;
  return <span title={fmtDateTime(iso)}>{fmtDateTime(iso)}</span>;
}

function syncLabel(a: SyncAccount): { color: 'green' | 'red' | 'amber' | 'slate' | 'blue'; text: string } {
  if (a.sync_skip) return { color: 'slate', text: a.enabled ? 'no API sync' : 'disabled' };
  const s = a.last_sync_status;
  if (!s) return { color: 'slate', text: 'not synced yet' };
  if (s === 'ok') return { color: 'green', text: 'synced' };
  if (s === 'running') return { color: 'blue', text: 'syncing…' };
  if (s === 'not_configured') return { color: 'amber', text: 'credentials missing' };
  return { color: 'red', text: 'sync failing' };
}

export function sellerPanelLink(platform: string, channelOrderId: string, panelUrl?: string | null): string | null {
  if (platform === 'amazon') return `https://sellercentral.amazon.in/orders-v3/order/${encodeURIComponent(channelOrderId)}`;
  if (platform === 'flipkart') return panelUrl || 'https://seller.flipkart.com/';
  return panelUrl ?? null;
}

// ───────────────────────── SKU mapping modal ─────────────────────────

interface SkuOption { sku: string; name: string; is_kit: number }

export function MapSkuModal({ target, onClose, onDone }: { target: { accountId: number; accountName: string; channelSku: string; suggestion?: string | null } | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<SkuOption[]>([]);
  const [master, setMaster] = useState('');
  const [units, setUnits] = useState('1');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target) return;
    setMaster(target.suggestion ?? '');
    setQ(target.suggestion ?? target.channelSku);
    setUnits('1');
    setErr(null);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const t = setTimeout(() => {
      api<{ rows: SkuOption[] }>(`/api/catalog/skus?active=1&limit=15&q=${encodeURIComponent(q)}`)
        .then((r) => setOptions(r.rows))
        .catch(() => setOptions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [q, target]);

  async function save() {
    if (!target || !master) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ results: { ok: boolean; error?: string; ordersUpdated?: number }[] }>('/api/orders/map-sku', {
        body: { mappings: [{ accountId: target.accountId, channelSku: target.channelSku, masterSku: master, unitsPerListing: Number(units) }] },
      });
      const res = r.results[0];
      if (!res.ok) throw new Error(res.error);
      onDone(`Mapped ${target.channelSku} → ${master}. ${res.ordersUpdated ?? 0} order line(s) updated; future orders map automatically.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title="Map channel SKU"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} busy={busy} disabled={!master}>Save mapping</Button>
        </>
      }
    >
      {target && (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            <b>{target.accountName}</b> sells <code className="rounded bg-slate-100 px-1">{target.channelSku}</code>. Which master SKU is that?
          </p>
          {err && <Alert>{err}</Alert>}
          <Field label="Search master SKUs">
            <Input value={q} onChange={(e) => setQ(e.target.value)} autoFocus placeholder="SKU, name or barcode" />
          </Field>
          <div className="max-h-56 overflow-y-auto rounded-lg border">
            {!options.length && <p className="p-3 text-sm text-slate-500">No matching master SKU. Add it in Catalog first.</p>}
            {options.map((o) => (
              <button
                key={o.sku}
                type="button"
                onClick={() => setMaster(o.sku)}
                className={cx('flex w-full items-center justify-between gap-2 border-b px-3 py-2 text-left text-sm last:border-0 hover:bg-slate-50', master === o.sku && 'bg-brand-50')}
              >
                <span>
                  <span className="font-medium">{o.sku}</span> <span className="text-slate-500">{o.name}</span>
                </span>
                {o.is_kit ? <Badge color="purple">kit</Badge> : null}
              </button>
            ))}
          </div>
          <Field label="Units of the master SKU per channel listing" help="Usually 1. Use e.g. 2 if this listing is a bundle of two of the master SKU.">
            <Input type="number" min={1} max={1000} value={units} onChange={(e) => setUnits(e.target.value)} />
          </Field>
          {master && <Alert kind="info">Selected: <b>{master}</b>. Applies to every unmapped order line with this SKU and to all future orders.</Alert>}
        </div>
      )}
    </Modal>
  );
}

// ───────────────────────── Orders list ─────────────────────────

function SyncStrip({ counts, onSync, syncing }: { counts: Counts; onSync: (id?: number) => void; syncing: number | 'all' | null }) {
  const { can } = useAuth();
  const apiAccounts = counts.accounts.filter((a) => a.tier === 'api');
  if (!counts.accounts.length) {
    return (
      <Alert kind="info">
        No channel accounts yet. Add your Amazon and Flipkart accounts in <Link className="underline" to="/integrations">Integrations</Link>; orders then sync every 10 minutes.
      </Alert>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {apiAccounts.map((a) => {
        const s = syncLabel(a);
        return (
          <div key={a.id} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm" title={a.last_sync_status?.startsWith('error') ? a.last_sync_status : a.sync_skip ?? ''}>
            <PlatformBadge platform={a.platform} />
            <Link to={`/integrations/${a.id}`} className="font-medium hover:underline">{a.display_name}</Link>
            <Badge color={s.color}>{s.text}</Badge>
            <span className="text-xs text-slate-400">{fmtDateTime(a.last_sync_at)}</span>
            {can('orders.approve') && !a.sync_skip && (
              <button className="text-xs text-brand-700 hover:underline disabled:text-slate-400" disabled={syncing !== null} onClick={() => onSync(a.id)}>
                {syncing === a.id ? 'syncing…' : 'Sync'}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function OrdersPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') ?? (sp.get('due') || sp.get('unmapped') ? 'all' : 'pending');
  const page = Number(sp.get('page') ?? '0');
  const pageSize = 50;
  const [search, setSearch] = useState(sp.get('q') ?? '');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [syncing, setSyncing] = useState<number | 'all' | null>(null);
  const [mapTarget, setMapTarget] = useState<{ accountId: number; accountName: string; channelSku: string } | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [approveIds, setApproveIds] = useState<number[] | null>(null);

  const params = new URLSearchParams();
  params.set('tab', tab);
  for (const k of ['account', 'payment', 'due', 'unmapped', 'q', 'sort', 'fulfillment', 'stage', 'from', 'platform']) {
    const v = sp.get(k);
    if (v) params.set(k, v);
  }
  params.set('limit', String(pageSize));
  params.set('offset', String(page * pageSize));
  const list = useApi<{ orders: OrderRow[]; total: number }>(`/api/orders?${params}`);
  const paramKey = params.toString();
  useEffect(() => setSelected(new Set()), [paramKey]);
  const canApprove = can('orders.approve');
  const selectable = (o: OrderRow) => o.status === 'NEW' && o.fulfillment_type !== 'AMAZON_FBA';
  const pageSelectable = (list.data?.orders ?? []).filter(selectable);
  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const counts = useApi<Counts>('/api/orders/counts');

  // Refresh every minute so the list stays live while the cron syncs.
  useEffect(() => {
    const t = setInterval(() => {
      void list.reload();
      void counts.reload();
    }, 60_000);
    return () => clearInterval(t);
  }, [list.reload, counts.reload]);

  function setParam(k: string, v: string | null) {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n);
  }
  function reloadAll() {
    void list.reload();
    void counts.reload();
  }

  async function sync(accountId?: number) {
    setSyncing(accountId ?? 'all');
    setMsg(null);
    try {
      const r = await api<{ results: { account: string; ok: boolean; skipped?: string; error?: string; stats?: { created: number; updated: number }; more?: boolean }[] }>('/api/orders/sync', { body: accountId ? { accountId } : {} });
      const lines = r.results.map((x) =>
        x.skipped ? `${x.account}: skipped (${x.skipped})` : x.ok ? `${x.account}: ${x.stats?.created ?? 0} new, ${x.stats?.updated ?? 0} updated${x.more ? ' (more on the next run)' : ''}` : `${x.account}: ${x.error}`,
      );
      setMsg({ kind: r.results.every((x) => x.ok) ? 'success' : 'error', text: lines.join(' · ') || 'No API accounts to sync.' });
      reloadAll();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setSyncing(null);
    }
  }

  const c = counts.data;
  const soonHours = c?.dueSoonHours ?? 4;
  const accounts = c?.accounts ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Orders"
        subtitle="All channels in one list. Amazon, Flipkart and Shopify sync every 10 minutes. Approving changes Order Hub only; nothing is sent to the channels yet."
        actions={
          <>
            <Link to="/orders/mapping"><Button variant="secondary">SKU mapping</Button></Link>
            {can('orders.approve') && <Button busy={syncing === 'all'} disabled={syncing !== null} onClick={() => void sync()}>Sync now</Button>}
          </>
        }
      />
      {c && <SyncStrip counts={c} onSync={(id) => void sync(id)} syncing={syncing} />}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      {c && (c.overdue > 0 || c.dueSoon > 0 || c.unmappedOpenOrders > 0) && (
        <div className="flex flex-wrap gap-2">
          {c.overdue > 0 && <QuickFilter tone="red" active={sp.get('due') === 'overdue'} onClick={() => setParam('due', sp.get('due') === 'overdue' ? null : 'overdue')}>{c.overdue} overdue</QuickFilter>}
          {c.dueSoon > 0 && <QuickFilter tone="amber" active={sp.get('due') === 'soon'} onClick={() => setParam('due', sp.get('due') === 'soon' ? null : 'soon')}>{c.dueSoon} due within {soonHours}h</QuickFilter>}
          {c.unmappedOpenOrders > 0 && <QuickFilter tone="red" active={sp.get('unmapped') === '1'} onClick={() => setParam('unmapped', sp.get('unmapped') ? null : '1')}>{c.unmappedOpenOrders} open order(s) with SKU not mapped</QuickFilter>}
        </div>
      )}

      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            onClick={() => setParam('tab', k)}
            className={cx('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-800')}
          >
            {label} {c ? <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{c.tabs[k] ?? 0}</span> : null}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), setParam('q', search.trim() || null))}>
          <Input className="w-64" placeholder="Order id, SKU, buyer, pincode…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button variant="secondary" type="submit">Search</Button>
        </form>
        <Select className="w-auto" value={sp.get('account') ?? ''} onChange={(e) => setParam('account', e.target.value || null)}>
          <option value="">All accounts</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.display_name}</option>)}
        </Select>
        <Select className="w-auto" value={sp.get('payment') ?? ''} onChange={(e) => setParam('payment', e.target.value || null)}>
          <option value="">COD + prepaid</option>
          <option value="COD">COD only</option>
          <option value="PREPAID">Prepaid only</option>
        </Select>
        <Select className="w-auto" value={sp.get('sort') ?? ''} onChange={(e) => setParam('sort', e.target.value || null)}>
          <option value="">Sort: dispatch-by first</option>
          <option value="newest">Sort: newest orders</option>
          <option value="oldest">Sort: oldest orders</option>
        </Select>
        {(sp.get('fulfillment') || sp.get('stage') || sp.get('from') || ['today', 'tomorrow'].includes(sp.get('due') ?? '')) && (
          <span className="text-xs text-slate-500">
            Showing: {[FULFILLMENT_LABEL[sp.get('fulfillment') ?? ''] ?? sp.get('fulfillment'), sp.get('stage') === 'pending' ? 'payment pending' : sp.get('stage') === 'unshipped' ? 'unshipped' : null, sp.get('due') === 'today' ? 'ship by today' : sp.get('due') === 'tomorrow' ? 'ship by tomorrow' : null, sp.get('from') ? `since ${fmtDateTime(sp.get('from'))}` : null].filter(Boolean).join(' · ')}
          </span>
        )}
        {[...sp.keys()].some((k) => ['account', 'payment', 'due', 'unmapped', 'q', 'sort', 'fulfillment', 'stage', 'from', 'platform'].includes(k)) && (
          <Button variant="ghost" size="sm" onClick={() => (setSearch(''), setSp(new URLSearchParams({ tab })))}>Clear filters</Button>
        )}
      </div>

      {canApprove && selected.size > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-sm shadow-sm">
          <span className="font-medium">{selected.size} selected</span>
          <Button size="sm" onClick={() => setApproveIds([...selected])}>Approve selected</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}
      {list.error && <Alert>{list.error}</Alert>}
      {list.loading && !list.data ? (
        <Spinner />
      ) : list.data && !list.data.orders.length ? (
        <Card>
          <p className="text-sm text-slate-500">
            No orders here.{' '}
            {!accounts.length ? 'Add a channel account first.' : 'New orders appear within 10 minutes of being placed (or press Sync now).'}
          </p>
        </Card>
      ) : list.data ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                {canApprove && (
                  <th className="w-8 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all pending orders on this page"
                      disabled={!pageSelectable.length}
                      checked={pageSelectable.length > 0 && pageSelectable.every((o) => selected.has(o.id))}
                      onChange={(e) => setSelected((s) => { const n = new Set(s); for (const o of pageSelectable) { if (e.target.checked) n.add(o.id); else n.delete(o.id); } return n; })}
                    />
                  </th>
                )}
                <th className="px-3 py-2">Channel</th>
                <th className="px-3 py-2">Order</th>
                <th className="px-3 py-2">Dispatch by</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Items (master SKU × qty)</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.data.orders.map((o) => (
                <tr key={o.id} className={cx('align-top hover:bg-slate-50', selected.has(o.id) && 'bg-brand-50')}>
                  {canApprove && (
                    <td className="px-3 py-2">
                      {selectable(o) && <input type="checkbox" aria-label={`Select ${o.channel_order_id}`} checked={selected.has(o.id)} onChange={() => toggle(o.id)} />}
                    </td>
                  )}
                  <td className="px-3 py-2">
                    <PlatformBadge platform={o.platform} />
                    <div className="mt-0.5 text-xs text-slate-500">{o.account_name}</div>
                  </td>
                  <td className="px-3 py-2">
                    <Link to={`/orders/${o.id}`} className="font-medium text-brand-800 hover:underline">{o.channel_order_id}</Link>
                    <div className="text-xs text-slate-500">{fmtDateTime(o.order_date)}</div>
                    {o.shipment_ids && o.platform === 'flipkart' && <div className="text-xs text-slate-400">{o.shipment_ids.split(',').length} shipment(s)</div>}
                  </td>
                  <td className="px-3 py-2"><DueCell iso={o.dispatch_by} status={o.status} fulfillment={o.fulfillment_type} soonHours={soonHours} /></td>
                  <td className="px-3 py-2">
                    <div>{FULFILLMENT_LABEL[o.fulfillment_type ?? ''] ?? o.fulfillment_type ?? '—'}</div>
                    {o.payment_mode === 'COD' ? <Badge color="amber">COD</Badge> : o.payment_mode === 'PREPAID' ? <Badge color="green">Prepaid</Badge> : <Badge>payment ?</Badge>}
                  </td>
                  <td className="px-3 py-2">
                    <ul className="space-y-0.5">
                      {o.items.map((it, i) => (
                        <li key={i} className={cx(it.status?.toUpperCase() === 'CANCELLED' && 'text-slate-400 line-through')}>
                          {it.master_sku ? (
                            <span><span className="font-medium">{it.master_sku}</span> × {it.qty * (it.units || 1)}</span>
                          ) : (
                            <span className="flex flex-wrap items-center gap-1">
                              <Badge color="red">SKU not mapped</Badge>
                              <code className="text-xs">{it.channel_sku}</code> × {it.qty}
                              {can('catalog.edit') && (
                                <button className="text-xs text-brand-700 underline" onClick={() => setMapTarget({ accountId: o.channel_account_id, accountName: o.account_name, channelSku: it.channel_sku })}>Map</button>
                              )}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtRupees(o.total_paise)}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={o.status} fulfillment={o.fulfillment_type} />
                    {o.channel_status && <div className="mt-0.5 max-w-[12rem] truncate text-xs text-slate-400" title={o.channel_status}>{o.channel_status}</div>}
                    {o.status === 'ON_HOLD' && o.hold_reasons.map((r) => <div key={r} className="mt-0.5 max-w-[14rem] text-xs text-amber-700">{r}</div>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t px-3 py-2 text-sm text-slate-500">
            <span>
              {list.data.total ? `${page * pageSize + 1}–${Math.min(list.data.total, (page + 1) * pageSize)} of ${list.data.total}` : '0'}
            </span>
            <span className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setParam('page', String(page - 1))}>Previous</Button>
              <Button size="sm" variant="secondary" disabled={(page + 1) * pageSize >= list.data.total} onClick={() => setParam('page', String(page + 1))}>Next</Button>
            </span>
          </div>
        </div>
      ) : null}

      <MapSkuModal target={mapTarget} onClose={() => setMapTarget(null)} onDone={(t) => (setMapTarget(null), setMsg({ kind: 'success', text: t }), reloadAll())} />
      {approveIds && (
        <ApproveModal
          orderIds={approveIds}
          onClose={() => setApproveIds(null)}
          onDone={(t) => (setApproveIds(null), setSelected(new Set()), setMsg({ kind: 'success', text: t }), reloadAll())}
        />
      )}
    </div>
  );
}

function QuickFilter({ tone, active, onClick, children }: { tone: 'red' | 'amber'; active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        'rounded-full border px-3 py-1 text-sm font-medium',
        tone === 'red' ? 'border-red-200 bg-red-50 text-red-700' : 'border-amber-200 bg-amber-50 text-amber-800',
        active && 'ring-2 ring-offset-1 ' + (tone === 'red' ? 'ring-red-400' : 'ring-amber-400'),
      )}
    >
      {children} {active && '✕'}
    </button>
  );
}

// ───────────────────────── Order detail ─────────────────────────

interface AmazonView {
  summary: { purchaseDate: string | null; shipBy: string | null; deliverBy: string | null; serviceLevel: string | null; fulfilledBy: string | null; salesChannel: string | null; paymentMethod: string | null };
  items: Record<string, { asin: string | null; condition: string | null; unitPricePaise: number | null; subtotalPaise: number | null; taxPaise: number | null; totalPaise: number | null; qtyOrdered: number; qtyFulfilled: number; status: string }>;
  packages: { ref: string | null; carrier: string | null; service: string | null; tracking: string | null; shipTime: string | null; status: string | null; detailedStatus: string | null; items: { orderItemId: string; qty: number }[] }[];
  hasPackageData: boolean;
  proceeds: { itemsPaise: number | null; taxPaise: number | null; grandPaise: number | null; other: { type: string; paise: number }[] };
}

function Money({ k, v }: { k: string; v: number }) {
  return <div className="flex justify-between gap-4"><dt className="text-slate-500">{k}</dt><dd className="tabular-nums">{fmtRupees(v)}</dd></div>;
}

interface OrderDetail {
  order: OrderRow & { panel_url: string | null; dry_run: number; ship_address: Record<string, string> | null; buyer_phone: string | null; created_at: string; updated_at: string; delivered_at: string | null; pii_purged_at: string | null };
  items: { id: number; channel_item_id: string; channel_sku: string; master_sku: string | null; master_name: string | null; is_kit: number | null; qty: number; units: number; unit_price_paise: number; tax_paise: number; status: string | null; title: string | null; suggestion: string | null; components: { sku: string; qty: number }[] }[];
  shipments: { id: number; channel_shipment_id: string | null; status: string; awb: string | null }[];
  amazon: AmazonView | null;
  events: { id: number; source: string; old_status: string | null; new_status: string | null; details: { channelStatus?: string; created?: boolean } | null; created_at: string }[];
  raw?: unknown;
}

export function OrderDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const { data, error, loading, reload } = useApi<OrderDetail>(`/api/orders/${id}`);
  const [mapTarget, setMapTarget] = useState<{ accountId: number; accountName: string; channelSku: string; suggestion?: string | null } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshErr, setRefreshErr] = useState<string | null>(null);
  const [autoTried, setAutoTried] = useState(false);
  const counts = useApi<Counts>('/api/orders/counts');
  const az = data?.amazon ?? null;
  async function refresh() {
    setRefreshing(true);
    setRefreshErr(null);
    try {
      const r = await api<{ ok: boolean; error?: string }>(`/api/orders/${id}/refresh`, { body: {} });
      if (!r.ok) setRefreshErr(r.error ?? 'Refresh failed');
      await reload();
    } catch (e) {
      setRefreshErr((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }
  // Orders stored before package details were requested: load them once when the page opens.
  const needsPackages = !!az && !az.hasPackageData && data?.order.fulfillment_type !== 'AMAZON_FBA';
  useEffect(() => {
    if (needsPackages && !autoTried) {
      setAutoTried(true);
      void refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsPackages, autoTried]);
  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;
  const o = data.order;
  const link = sellerPanelLink(o.platform, o.channel_order_id, o.panel_url);
  const unmapped = data.items.filter((i) => !i.master_sku).length;

  return (
    <div className="space-y-4">
      <Link to="/orders" className="text-sm text-brand-700 hover:underline">← Orders</Link>
      <PageHeader
        title={o.channel_order_id}
        subtitle={<span className="flex flex-wrap items-center gap-2"><PlatformBadge platform={o.platform} /> {o.account_name} · ordered {fmtDateTime(o.order_date)}</span>}
        actions={
          <>
            <StatusBadge status={o.status} fulfillment={o.fulfillment_type} />
            {o.platform === 'amazon' && <Button size="sm" variant="secondary" busy={refreshing} onClick={() => void refresh()}>Refresh from Amazon</Button>}
            {link && <a href={link} target="_blank" rel="noreferrer" className="text-sm text-brand-700 hover:underline">Open in seller panel ↗</a>}
          </>
        }
      />
      {msg && <Alert kind="success">{msg}</Alert>}
      {refreshErr && <Alert>Could not refresh from Amazon: {refreshErr}</Alert>}
      {unmapped > 0 && <Alert>{unmapped} item(s) have a channel SKU that is not mapped to a master SKU. This order is blocked from approval until it is mapped.</Alert>}
      <OrderApprovalCard order={{ id: o.id, status: o.status, fulfillment_type: o.fulfillment_type, hold_reasons: o.hold_reasons ?? [] }} onChanged={() => void reload()} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Order summary" className="lg:col-span-2">
          <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            <Row k="Ship by"><DueCell iso={o.dispatch_by} status={o.status} fulfillment={o.fulfillment_type} soonHours={counts.data?.dueSoonHours ?? 4} /> <span className="text-xs text-slate-400">{fmtDateTime(o.dispatch_by)}</span></Row>
            {az?.summary.deliverBy && <Row k="Deliver by">{fmtDateTime(az.summary.deliverBy)}</Row>}
            <Row k="Purchase date">{fmtDateTime(az?.summary.purchaseDate ?? o.order_date)}</Row>
            {az?.summary.serviceLevel && <Row k="Shipping service">{az.summary.serviceLevel}</Row>}
            <Row k="Fulfilment">{FULFILLMENT_LABEL[o.fulfillment_type ?? ''] ?? o.fulfillment_type ?? '—'}{az?.summary.fulfilledBy && <span className="text-slate-500"> · {az.summary.fulfilledBy}</span>}{o.fulfillment_type === 'AMAZON_FBA' && <span className="text-xs text-slate-500"> (Amazon ships it, read-only)</span>}</Row>
            {az?.summary.salesChannel && <Row k="Sales channel">{az.summary.salesChannel}</Row>}
            <Row k="Payment">{o.payment_mode ?? 'not reported by the channel'}{az?.summary.paymentMethod && <span className="text-slate-500"> · {az.summary.paymentMethod}</span>}</Row>
            <Row k="Channel status">{o.channel_status ?? '—'}</Row>
            {data.shipments.length > 0 && <Row k="Shipments">{data.shipments.map((s) => <div key={s.id}><code className="text-xs">{s.channel_shipment_id}</code> <Badge>{s.status}</Badge></div>)}</Row>}
            <Row k="Last synced">{fmtDateTime(o.updated_at)}</Row>
          </dl>
        </Card>
        <Card title="Sales proceeds">
          <dl className="space-y-1.5 text-sm">
            {az?.proceeds.itemsPaise != null && <Money k="Items total" v={az.proceeds.itemsPaise} />}
            {az?.proceeds.taxPaise != null && <Money k="Tax total" v={az.proceeds.taxPaise} />}
            {az?.proceeds.other.map((x) => <Money key={x.type} k={x.type} v={x.paise} />)}
            <div className="flex justify-between border-t pt-1.5 font-semibold"><dt>Grand total</dt><dd className="tabular-nums">{fmtRupees(az?.proceeds.grandPaise ?? o.total_paise)}</dd></div>
          </dl>
        </Card>
        <Card title="Ship to">
          {o.pii_purged_at ? (
            <p className="text-sm text-slate-500">Buyer details deleted on {fmtDateTime(o.pii_purged_at)} (retention policy).</p>
          ) : o.buyer_name || o.ship_address?.line1 || o.ship_address?.name ? (
            <address className="space-y-0.5 text-sm not-italic">
              <div className="font-medium">{o.buyer_name ?? o.ship_address?.name}</div>
              {['line1', 'line2', 'line3', 'landmark'].map((k) => o.ship_address?.[k] && <div key={k}>{o.ship_address[k]}</div>)}
              <div>{[o.ship_address?.city, o.ship_state, o.ship_pincode].filter(Boolean).join(', ')}</div>
              {(o.buyer_phone || o.ship_address?.phone) && <div className="text-slate-500">Phone: {o.buyer_phone ?? o.ship_address?.phone}</div>}
            </address>
          ) : (
            <div className="space-y-1 text-sm">
              <div className="font-medium">{[o.ship_address?.city, o.ship_state, o.ship_pincode].filter(Boolean).join(', ') || 'No buyer details from the channel.'}</div>
              {o.platform === 'amazon' && (
                <p className="text-xs text-slate-500">
                  Buyer name, full address and phone are shared by Amazon only to apps with the <b>Direct-to-Consumer Shipping</b> role (restricted). Once Amazon grants it, tick
                  “Buyer name/address access” on the account and they appear here.
                </p>
              )}
            </div>
          )}
        </Card>
        <Card title="History" className="lg:col-span-2">
          <ul className="max-h-56 space-y-2 overflow-y-auto text-sm">
            {data.events.map((e) => (
              <li key={e.id}>
                <div className="text-xs text-slate-400">{fmtDateTime(e.created_at)} · {e.source}</div>
                <div>{e.details?.created ? 'Order received' : `${STATUS_LABEL[e.old_status ?? ''] ?? e.old_status ?? '—'} → ${STATUS_LABEL[e.new_status ?? ''] ?? e.new_status}`}{e.details?.channelStatus && <span className="text-slate-500"> ({e.details.channelStatus})</span>}</div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card title="Order contents">
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="border-b text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Status</th>
                <th className="px-2 py-2">Product</th>
                <th className="px-2 py-2">More information</th>
                <th className="px-2 py-2 text-right">Qty</th>
                <th className="px-2 py-2 text-right">Unit price</th>
                <th className="px-4 py-2 text-right">Proceeds</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.items.map((it) => {
                const ai = az?.items[it.channel_item_id];
                const st = ai?.status ?? it.status ?? '—';
                return (
                  <tr key={it.id} className="align-top">
                    <td className="px-4 py-2"><Badge color={st === 'Sent' ? 'green' : st === 'Cancelled' ? 'slate' : st === 'Unshipped' ? 'amber' : 'blue'}>{st}</Badge></td>
                    <td className="max-w-md px-2 py-2">
                      {it.title ? (ai?.asin ? <a href={`https://www.amazon.in/dp/${ai.asin}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{it.title}</a> : <div>{it.title}</div>) : null}
                      {ai?.asin && <div className="text-xs">ASIN: <b>{ai.asin}</b></div>}
                      <div className="text-xs">SKU: <code>{it.channel_sku}</code></div>
                      <div className="mt-1 text-xs">
                        {it.master_sku ? (
                          <>
                            Master SKU: <Link className="font-medium text-brand-800 hover:underline" to={`/catalog/sku?sku=${encodeURIComponent(it.master_sku)}`}>{it.master_sku}</Link>
                            {it.master_name && <span className="text-slate-500"> · {it.master_name}</span>}
                            {it.is_kit ? <div className="text-slate-500">Kit: {it.components.map((k) => `${k.sku} ×${k.qty}`).join(' + ')}</div> : null}
                            {it.units > 1 && <div className="text-slate-500">{it.units} units per listing</div>}
                          </>
                        ) : (
                          <span className="flex flex-wrap items-center gap-1">
                            <Badge color="red">SKU not mapped</Badge>
                            {can('catalog.edit') && (
                              <Button size="sm" variant="secondary" onClick={() => setMapTarget({ accountId: o.channel_account_id, accountName: o.account_name, channelSku: it.channel_sku, suggestion: it.suggestion })}>
                                {it.suggestion ? `Map (suggested: ${it.suggestion})` : 'Map'}
                              </Button>
                            )}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-xs">
                      {ai?.condition && <div>Condition: {ai.condition}</div>}
                      <div>Order item ID: {it.channel_item_id}</div>
                      {ai && ai.qtyFulfilled > 0 && ai.qtyFulfilled < ai.qtyOrdered && <div className="text-slate-500">{ai.qtyFulfilled} of {ai.qtyOrdered} sent</div>}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{it.qty}{it.units > 1 && <span className="text-xs text-slate-500"> (= {it.qty * it.units})</span>}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{fmtRupees(ai?.unitPricePaise ?? it.unit_price_paise)}</td>
                    <td className="px-4 py-2">
                      <dl className="ml-auto w-48 space-y-0.5 text-xs">
                        {ai?.subtotalPaise != null && <Money k="Item subtotal" v={ai.subtotalPaise} />}
                        <Money k="Tax" v={ai?.taxPaise ?? it.tax_paise} />
                        {ai?.totalPaise != null && <div className="flex justify-between font-semibold"><dt>Item total</dt><dd className="tabular-nums">{fmtRupees(ai.totalPaise)}</dd></div>}
                      </dl>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {az && o.fulfillment_type !== 'AMAZON_FBA' && (
        <Card title="Packages">
          {!az.hasPackageData ? (
            <p className="text-sm text-slate-500">{refreshing ? 'Loading package and tracking details from Amazon…' : 'Package details were not loaded for this order yet. Press “Refresh from Amazon”.'}</p>
          ) : !az.packages.length ? (
            <p className="text-sm text-slate-500">No package yet: the order has not been shipped.</p>
          ) : (
            <div className="space-y-3">
              {az.packages.map((p, n) => (
                <div key={p.ref ?? n} className="rounded-lg border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-slate-50 px-3 py-2 text-sm">
                    <span className="font-medium">Package {n + 1}</span>
                    {p.status && <Badge color={p.status === 'Delivered' ? 'green' : p.status === 'Cancelled' || p.status === 'Undeliverable' ? 'red' : 'blue'}>{p.status}{p.detailedStatus && p.detailedStatus !== p.status ? ` · ${p.detailedStatus}` : ''}</Badge>}
                  </div>
                  <dl className="grid gap-x-8 gap-y-1.5 px-3 py-2 text-sm sm:grid-cols-2">
                    <Row k="Ship date">{p.shipTime ? fmtDateTime(p.shipTime) : '—'}</Row>
                    <Row k="Tracking ID">{p.tracking ? <span className="flex items-center gap-2"><code>{p.tracking}</code><button type="button" className="text-xs text-brand-700 underline" onClick={() => void navigator.clipboard?.writeText(p.tracking ?? '')}>Copy</button></span> : '—'}</Row>
                    <Row k="Carrier">{p.carrier ?? '—'}</Row>
                    <Row k="Shipping service">{p.service ?? '—'}</Row>
                  </dl>
                  {p.items.length > 0 && (
                    <ul className="border-t px-3 py-2 text-xs text-slate-600">
                      {p.items.map((pi) => {
                        const it = data.items.find((x) => x.channel_item_id === pi.orderItemId);
                        return <li key={pi.orderItemId}>{pi.qty} × {it?.title ?? it?.channel_sku ?? pi.orderItemId}</li>;
                      })}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
      <OrderReturnsCard orderId={o.id} />
      <OrderIssuesCard order={{ id: o.id, channel_order_id: o.channel_order_id, platform: o.platform }} />
      {data.raw !== undefined && (
        <Card title="Raw channel payload" actions={<Button size="sm" variant="ghost" onClick={() => setShowRaw(!showRaw)}>{showRaw ? 'Hide' : 'Show'}</Button>}>
          {showRaw ? <pre className="max-h-96 overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">{JSON.stringify(data.raw, null, 2)}</pre> : <p className="text-sm text-slate-500">Exactly what the channel returned, kept for troubleshooting.</p>}
        </Card>
      )}
      <MapSkuModal target={mapTarget} onClose={() => setMapTarget(null)} onDone={(t) => (setMapTarget(null), setMsg(t), void reload())} />
    </div>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// ───────────────────────── Mapping coverage ─────────────────────────

interface Coverage {
  accounts: { id: number; display_name: string; platform: string; listings_mapped: number; order_skus: number; order_skus_unmapped: number; orders_blocked: number; coverage_pct: number | null }[];
  unmapped: { channel_account_id: number; account_name: string; platform: string; channel_sku: string; orders: number; qty: number; last_order_date: string; suggestion: string | null }[];
}

export function MappingPage() {
  const { can } = useAuth();
  const { data, error, loading, reload } = useApi<Coverage>('/api/orders/coverage');
  const [mapTarget, setMapTarget] = useState<{ accountId: number; accountName: string; channelSku: string; suggestion?: string | null } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;
  const suggested = data.unmapped.filter((u) => u.suggestion);

  async function acceptAll() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ results: { channelSku: string; ok: boolean; error?: string; ordersUpdated?: number }[] }>('/api/orders/map-sku', {
        body: { mappings: suggested.map((u) => ({ accountId: u.channel_account_id, channelSku: u.channel_sku, masterSku: u.suggestion })) },
      });
      const bad = r.results.filter((x) => !x.ok);
      setMsg(bad.length ? { kind: 'error', text: `${r.results.length - bad.length} mapped; failed: ${bad.map((b) => `${b.channelSku} (${b.error})`).join(', ')}` } : { kind: 'success', text: `${r.results.length} SKU(s) mapped.` });
      await reload();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Link to="/orders" className="text-sm text-brand-700 hover:underline">← Orders</Link>
      <PageHeader
        title="SKU mapping"
        subtitle="Every channel SKU must point to a master SKU before its orders can be approved. Target: 100% per channel before go-live."
        actions={can('catalog.edit') && suggested.length > 0 && <Button busy={busy} onClick={() => void acceptAll()}>Accept {suggested.length} exact-match suggestion(s)</Button>}
      />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.accounts.map((a) => (
          <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-medium"><PlatformBadge platform={a.platform} /> {a.display_name}</span>
              <span className={cx('text-xl font-bold', a.coverage_pct === null ? 'text-slate-400' : a.coverage_pct >= 100 ? 'text-emerald-600' : 'text-red-600')}>
                {a.coverage_pct === null ? '—' : `${a.coverage_pct}%`}
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {a.order_skus ? `${a.order_skus - a.order_skus_unmapped} of ${a.order_skus} SKUs seen in orders are mapped` : 'No orders yet'} · {a.listings_mapped} mapping(s) saved
              {a.orders_blocked > 0 && <span className="text-red-600"> · {a.orders_blocked} order(s) blocked</span>}
            </div>
          </div>
        ))}
      </div>
      <Card title={`Unmapped channel SKUs (${data.unmapped.length})`}>
        {!data.unmapped.length ? (
          <p className="text-sm text-slate-500">Everything seen in orders is mapped. 🎉 (Listing sync, which also covers SKUs that have not sold yet, comes next.)</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs uppercase text-slate-500">
                <tr><th className="py-1 pr-3">Account</th><th className="py-1 pr-3">Channel SKU</th><th className="py-1 pr-3 text-right">Orders</th><th className="py-1 pr-3">Last order</th><th className="py-1 pr-3">Suggestion</th><th /></tr>
              </thead>
              <tbody className="divide-y">
                {data.unmapped.map((u) => (
                  <tr key={`${u.channel_account_id}|${u.channel_sku}`}>
                    <td className="py-2 pr-3"><PlatformBadge platform={u.platform} /> <span className="text-slate-600">{u.account_name}</span></td>
                    <td className="py-2 pr-3"><code className="text-xs">{u.channel_sku}</code></td>
                    <td className="py-2 pr-3 text-right">{u.orders}</td>
                    <td className="py-2 pr-3 text-slate-500">{fmtDateTime(u.last_order_date)}</td>
                    <td className="py-2 pr-3">{u.suggestion ? <Badge color="green">{u.suggestion}</Badge> : <span className="text-slate-400">—</span>}</td>
                    <td className="py-2 text-right">
                      {can('catalog.edit') && (
                        <Button size="sm" variant="secondary" onClick={() => setMapTarget({ accountId: u.channel_account_id, accountName: u.account_name, channelSku: u.channel_sku, suggestion: u.suggestion })}>Map</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <MapSkuModal target={mapTarget} onClose={() => setMapTarget(null)} onDone={(t) => (setMapTarget(null), setMsg({ kind: 'success', text: t }), void reload())} />
    </div>
  );
}
