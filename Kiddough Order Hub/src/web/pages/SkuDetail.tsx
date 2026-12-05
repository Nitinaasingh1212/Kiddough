import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, fmtDateTime, fmtRupees } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Spinner } from '../components/ui';
import { SkuForm, type Sku } from './Catalog';

interface Detail {
  sku: Sku & { created_at: string; updated_at: string };
  components: { sku: string; qty: number; name: string; is_kit: number }[];
  usedIn: { sku: string; qty: number; name: string }[];
  listings: { channel_account_id: number; channel_sku: string; display_name: string; platform: string; units_per_listing: number; buffer: number; max_qty: number | null; sync_enabled: number }[];
}

function KitEditor({ sku, initial, onDone }: { sku: string; initial: { sku: string; qty: number }[]; onDone: () => void }) {
  const [rows, setRows] = useState(initial.length ? initial.map((r) => ({ sku: r.sku, qty: String(r.qty) })) : [{ sku: '', qty: '1' }]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (i: number, k: 'sku' | 'qty', v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  async function save() {
    setError(null);
    const comps = rows.filter((r) => r.sku.trim()).map((r) => ({ sku: r.sku.trim(), qty: Number(r.qty) }));
    if (comps.some((c) => !Number.isInteger(c.qty) || c.qty < 1)) return setError('Each quantity must be a whole number ≥ 1');
    setBusy(true);
    try {
      await api(`/api/catalog/sku/components?sku=${encodeURIComponent(sku)}`, { method: 'PUT', body: { components: comps } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        Components consumed to make <b>one</b> {sku}. Example: a pack of 10 white locks = <code>LOCK-WHITE-LOOSE × 10</code>; a mixed pack = 4 white + 4 grey. Leave empty to make this a normal (non-kit) SKU.
      </p>
      {error && <Alert>{error}</Alert>}
      {rows.map((r, i) => (
        <div key={i} className="flex gap-2">
          <Input value={r.sku} onChange={(e) => update(i, 'sku', e.target.value)} placeholder="Component master SKU" className="flex-1 font-mono" />
          <Input value={r.qty} onChange={(e) => update(i, 'qty', e.target.value)} inputMode="numeric" className="w-20" />
          <Button variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove">✕</Button>
        </div>
      ))}
      <div className="flex justify-between">
        <Button variant="secondary" size="sm" onClick={() => setRows([...rows, { sku: '', qty: '1' }])}>+ Add component</Button>
        <Button onClick={() => void save()} busy={busy}>Save components</Button>
      </div>
    </div>
  );
}

export function SkuDetailPage() {
  const [params] = useSearchParams();
  const skuParam = params.get('sku') ?? '';
  const { can } = useAuth();
  const { data, error, loading, reload } = useApi<Detail>(`/api/catalog/sku?sku=${encodeURIComponent(skuParam)}`);
  const [editing, setEditing] = useState(false);
  const [kitEdit, setKitEdit] = useState(false);
  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;
  const s = data.sku;
  const dims = [s.length_cm, s.breadth_cm, s.height_cm].every((d) => d !== null) ? `${s.length_cm} × ${s.breadth_cm} × ${s.height_cm} cm` : '—';
  return (
    <div className="space-y-4">
      <Link to="/catalog" className="text-sm text-brand-700 hover:underline">← Catalog</Link>
      <PageHeader
        title={s.name}
        subtitle={<span className="font-mono">{s.sku}</span>}
        actions={can('catalog.edit') && <Button onClick={() => setEditing(true)}>Edit</Button>}
      />
      <div className="flex flex-wrap gap-2">
        {s.active ? <Badge color="green">active</Badge> : <Badge>inactive</Badge>}
        {!!s.is_kit && <Badge color="purple">kit / pack</Badge>}
        {!!s.is_spare_part && <Badge color="blue">spare part</Badge>}
        {!!s.batch_tracked && <Badge color="amber">batch / expiry tracked</Badge>}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Details">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {[
              ['Barcode', s.barcode ?? '—'],
              ['HSN', s.hsn ?? '—'],
              ['GST', s.gst_rate === null ? '—' : `${s.gst_rate}%`],
              ['Weight', s.weight_g === null ? '—' : `${s.weight_g} g`],
              ['Dimensions', dims],
              ['Reorder point', s.reorder_point ?? '—'],
              ['Average cost', fmtRupees(s.avg_cost_paise)],
              ['Updated', fmtDateTime(s.updated_at)],
            ].map(([k, v]) => (
              <div key={k as string}>
                <dt className="text-xs text-slate-500">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card title="Kit components (BOM)" actions={can('catalog.edit') && <Button size="sm" variant="secondary" onClick={() => setKitEdit(true)}>{data.components.length ? 'Edit' : 'Make this a kit'}</Button>}>
          {!data.components.length ? (
            <p className="text-sm text-slate-500">Not a kit.</p>
          ) : (
            <ul className="divide-y text-sm">
              {data.components.map((c) => (
                <li key={c.sku} className="flex justify-between py-1.5">
                  <Link className="hover:underline" to={`/catalog/sku?sku=${encodeURIComponent(c.sku)}`}>
                    <span className="font-mono text-xs">{c.sku}</span> · {c.name}
                  </Link>
                  <b>× {c.qty}</b>
                </li>
              ))}
            </ul>
          )}
          {!!data.usedIn.length && (
            <div className="mt-4 border-t pt-3">
              <div className="mb-1 text-xs font-medium uppercase text-slate-500">Used in</div>
              <ul className="text-sm">
                {data.usedIn.map((k) => (
                  <li key={k.sku}>
                    <Link className="hover:underline" to={`/catalog/sku?sku=${encodeURIComponent(k.sku)}`}>
                      <span className="font-mono text-xs">{k.sku}</span> · {k.name}
                    </Link>{' '}
                    (× {k.qty})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>
      <Card title="Channel SKU mappings">
        {!data.listings.length ? (
          <p className="text-sm text-slate-500">No channel SKUs mapped to this master SKU yet (import a mapping file, or map inline from orders in Phase 2).</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="py-1">Account</th>
                <th>Channel SKU</th>
                <th>Units / listing</th>
                <th>Buffer</th>
                <th>Max</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.listings.map((l) => (
                <tr key={`${l.channel_account_id}|${l.channel_sku}`}>
                  <td className="py-1.5">{l.display_name}</td>
                  <td className="font-mono text-xs">{l.channel_sku}</td>
                  <td>{l.units_per_listing}</td>
                  <td>{l.buffer}</td>
                  <td>{l.max_qty ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal open={editing} onClose={() => setEditing(false)} title={`Edit ${s.sku}`} wide>
        <SkuForm initial={s} isNew={false} onCancel={() => setEditing(false)} onSaved={() => (setEditing(false), void reload())} />
      </Modal>
      <Modal open={kitEdit} onClose={() => setKitEdit(false)} title={`Kit components: ${s.sku}`}>
        <KitEditor sku={s.sku} initial={data.components} onDone={() => (setKitEdit(false), void reload())} />
      </Modal>
    </div>
  );
}
