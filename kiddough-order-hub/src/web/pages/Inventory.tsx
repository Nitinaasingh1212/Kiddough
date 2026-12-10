// Inventory: stock per master SKU (on shelf, held by open orders, available), stock count / adjustments, ledger per SKU.
import { useState } from 'react';
import { Link } from 'react-router';
import { api, fmtDateTime, fmtRupees } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner, Stat, cx } from '../components/ui';

interface Row {
  sku: string;
  name: string;
  kit: boolean;
  reorder_point: number | null;
  on_hand: number | null;
  reserved: number | null;
  available: number;
  low: boolean;
  out: boolean;
}
interface ListResp { trackingStart: string | null; counts: { all: number; low: number; out: number; reserved: number }; stockValuePaise: number; rows: Row[] }
interface SkuResp {
  sku: { sku: string; name: string; reorder_point: number | null };
  movements: { id: number; qty_delta: number; reason: string; ref_type: string | null; ref_id: string | null; created_at: string; location: string; user_name: string | null; channel_order_id: string | null }[];
  reservations: { order_id: number; qty: number; channel_order_id: string; status: string }[];
  levels: { location: string; on_hand: number; reserved: number }[];
}

const REASON: Record<string, string> = {
  sale: 'Shipped (order)',
  adjustment: 'Stock count / adjustment',
  grn: 'Goods received',
  damaged: 'Damaged / written off',
  return_restock: 'Return put back',
  transfer_in: 'Transfer in',
  transfer_out: 'Transfer out',
};

const FILTERS: [string, string][] = [['all', 'All'], ['low', 'Low stock'], ['out', 'Out of stock'], ['reserved', 'Held by orders']];

export function InventoryPage() {
  const { can } = useAuth();
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { data, error, loading, reload } = useApi<ListResp>(`/api/inventory?filter=${filter}&q=${encodeURIComponent(search)}`, [filter, search]);
  const canEdit = can('inward.manage');

  async function post(path: string, label: string, confirm?: string) {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(label);
    setMsg(null);
    try {
      const r = await api<Record<string, number | string>>(path, { method: 'POST', body: {} });
      setMsg({ kind: 'success', text: label === 'start' ? `Stock tracking started. ${(r as { stats?: { reserved: number } }).stats?.reserved ?? 0} order line(s) reserved.` : `Recalculated: ${r.reserved ?? 0} reserved, ${r.consumed ?? 0} shipped, ${r.released ?? 0} released.` });
      void reload();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory"
        subtitle="Stock of every master SKU in the warehouse: on the shelf, held by open orders, and free to sell."
        actions={
          canEdit && data?.trackingStart ? (
            <>
              <Link to="/import" className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium hover:bg-slate-50">Import stock count</Link>
              <Button variant="secondary" busy={busy === 'recalc'} onClick={() => void post('/api/inventory/recalculate', 'recalc')}>Recalculate</Button>
            </>
          ) : undefined
        }
      />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {error && <Alert>{error}</Alert>}

      {data && !data.trackingStart && (
        <Card title="Start stock tracking">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li>Count the stock on the shelf and enter it: <Link to="/import" className="text-brand-700 underline">Import → "Stock count (opening stock)"</Link> (SKU + counted quantity), or set each SKU below.</li>
            <li>Press <b>Start stock tracking</b>. From then on new orders reserve stock, shipped orders take it off the shelf, and cancelled orders give it back. Orders open right now reserve their stock at once.</li>
            <li>Map every channel SKU to a master SKU first: unmapped order lines cannot reserve stock.</li>
          </ol>
          {canEdit && (
            <div className="mt-3">
              <Button busy={busy === 'start'} onClick={() => void post('/api/inventory/start', 'start', 'Start counting stock now? Open orders will reserve their stock immediately.')}>Start stock tracking</Button>
            </div>
          )}
        </Card>
      )}

      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Master SKUs" value={data.counts.all} />
          <Stat label="Low stock" value={data.counts.low} tone={data.counts.low ? 'amber' : undefined} />
          <Stat label="Out of stock" value={data.counts.out} tone={data.counts.out ? 'red' : undefined} />
          <Stat label="Stock value (at cost)" value={fmtRupees(data.stockValuePaise)} />
        </div>
      )}
      {data?.trackingStart && <p className="text-xs text-slate-500">Counting since {fmtDateTime(data.trackingStart)}. Shipped orders take stock off the shelf; FBA orders use Amazon's stock and are not counted here.</p>}

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(([k, l]) => (
          <button key={k} onClick={() => setFilter(k)} className={cx('rounded-full px-3 py-1 text-sm', filter === k ? 'bg-brand-700 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50')}>
            {l} {data && <span className="opacity-70">{data.counts[k as keyof ListResp['counts']]}</span>}
          </button>
        ))}
        <form className="ml-auto flex gap-2" onSubmit={(e) => (e.preventDefault(), setSearch(q))}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search SKU, name, barcode" className="w-64" />
          <Button variant="secondary" type="submit">Search</Button>
        </form>
      </div>

      {loading && !data ? (
        <Spinner />
      ) : data && !data.rows.length ? (
        <p className="text-sm text-slate-500">No SKUs match.</p>
      ) : (
        data && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2 text-right">On shelf</th>
                  <th className="px-3 py-2 text-right">Held by orders</th>
                  <th className="px-3 py-2 text-right">Available</th>
                  <th className="px-3 py-2 text-right">Reorder at</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.sku} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => !r.kit && setOpen(r.sku)}>
                    <td className="px-3 py-2 font-mono text-xs">{r.sku}</td>
                    <td className="max-w-md truncate px-3 py-2" title={r.name}>{r.name}</td>
                    <td className="px-3 py-2 text-right">{r.kit ? '—' : r.on_hand}</td>
                    <td className="px-3 py-2 text-right">{r.kit ? '—' : r.reserved || ''}</td>
                    <td className={cx('px-3 py-2 text-right font-semibold', r.available < 0 ? 'text-red-600' : r.out ? 'text-red-600' : r.low ? 'text-amber-600' : 'text-slate-900')}>{r.available}</td>
                    <td className="px-3 py-2 text-right text-slate-500">{r.reorder_point ?? ''}</td>
                    <td className="px-3 py-2">
                      {r.kit ? <Badge color="purple">kit: buildable</Badge> : r.available < 0 ? <Badge color="red">oversold</Badge> : r.out ? <Badge color="red">out</Badge> : r.low ? <Badge color="amber">low</Badge> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
      {open && <SkuStock sku={open} canEdit={canEdit} onClose={() => setOpen(null)} onChanged={() => void reload()} />}
    </div>
  );
}

function SkuStock({ sku, canEdit, onClose, onChanged }: { sku: string; canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload } = useApi<SkuResp>(`/api/inventory/sku?sku=${encodeURIComponent(sku)}`, [sku]);
  const [mode, setMode] = useState<'set' | 'add'>('set');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('adjustment');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const onShelf = data?.levels.reduce((s, l) => s + Number(l.on_hand), 0) ?? 0;

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ before: number; after: number }>('/api/inventory/adjust', { body: { sku, mode, qty: Number(qty), reason: mode === 'set' ? 'adjustment' : reason, note } });
      setMsg({ kind: 'success', text: `Saved: ${r.before} → ${r.after} on the shelf.` });
      setQty('');
      setNote('');
      void reload();
      onChanged();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Stock: ${sku}`} wide>
      {error && <Alert>{error}</Alert>}
      {!data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">{data.sku.name}</p>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="On shelf" value={onShelf} />
            <Stat label="Held by orders" value={data.levels.reduce((s, l) => s + Number(l.reserved), 0)} />
            <Stat label="Reorder at" value={data.sku.reorder_point ?? '—'} />
          </div>

          {canEdit && (
            <Card title="Change stock">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="How">
                  <Select value={mode} onChange={(e) => setMode(e.target.value as 'set' | 'add')}>
                    <option value="set">Set to counted quantity</option>
                    <option value="add">Add / remove a quantity</option>
                  </Select>
                </Field>
                <Field label={mode === 'set' ? 'Counted on the shelf' : 'Quantity (+ in, − out)'}>
                  <Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d-]/g, ''))} placeholder={mode === 'set' ? String(onShelf) : 'e.g. 24 or -2'} />
                </Field>
                {mode === 'add' && (
                  <Field label="Reason">
                    <Select value={reason} onChange={(e) => setReason(e.target.value)}>
                      <option value="grn">Goods received</option>
                      <option value="adjustment">Correction</option>
                      <option value="damaged">Damaged / written off</option>
                      <option value="return_restock">Return put back</option>
                    </Select>
                  </Field>
                )}
                <Field label="Note (optional)">
                  <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. PO-112, cycle count" />
                </Field>
              </div>
              {msg && <div className="mt-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
              <div className="mt-3 flex justify-end">
                <Button busy={busy} disabled={qty === '' || qty === '-'} onClick={() => void save()}>Save</Button>
              </div>
            </Card>
          )}

          {!!data.reservations.length && (
            <Card title={`Held by ${data.reservations.length} open order(s)`}>
              <ul className="space-y-1 text-sm">
                {data.reservations.map((r) => (
                  <li key={r.order_id} className="flex justify-between">
                    <Link className="text-brand-700 hover:underline" to={`/orders/${r.order_id}`}>{r.channel_order_id}</Link>
                    <span className="text-slate-600">{r.qty} · {r.status.toLowerCase().replace(/_/g, ' ')}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="Stock history">
            {!data.movements.length ? (
              <p className="text-sm text-slate-500">No stock movements yet.</p>
            ) : (
              <table className="w-full text-sm">
                <tbody>
                  {data.movements.map((m) => (
                    <tr key={m.id} className="border-t border-slate-100">
                      <td className="py-1.5 pr-2 text-xs text-slate-500">{fmtDateTime(m.created_at)}</td>
                      <td className={cx('py-1.5 pr-2 text-right font-semibold', m.qty_delta < 0 ? 'text-red-600' : 'text-emerald-700')}>{m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta}</td>
                      <td className="py-1.5 pr-2">{REASON[m.reason] ?? m.reason}</td>
                      <td className="py-1.5 text-xs text-slate-500">
                        {m.channel_order_id ? <Link className="text-brand-700 hover:underline" to={`/orders/${m.ref_id}`}>{m.channel_order_id}</Link> : m.ref_type === 'manual' ? m.ref_id : m.ref_id}
                        {m.user_name ? ` · ${m.user_name}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}
    </Modal>
  );
}
