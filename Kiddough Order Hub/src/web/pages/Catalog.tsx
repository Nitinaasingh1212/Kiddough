import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, fmtRupees, rupeesToPaise } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner, Toggle } from '../components/ui';

export interface Sku {
  sku: string;
  name: string;
  barcode: string | null;
  hsn: string | null;
  gst_rate: number | null;
  weight_g: number | null;
  length_cm: number | null;
  breadth_cm: number | null;
  height_cm: number | null;
  is_kit: number;
  is_spare_part: number;
  batch_tracked: number;
  reorder_point: number | null;
  avg_cost_paise: number | null;
  active: number;
  component_count?: number;
  listing_count?: number;
}

const GST = [0, 0.25, 3, 5, 12, 18, 28, 40];

export function SkuForm({ initial, isNew, onSaved, onCancel }: { initial?: Partial<Sku>; isNew: boolean; onSaved: (sku: string) => void; onCancel: () => void }) {
  const [f, setF] = useState(() => ({
    sku: initial?.sku ?? '',
    name: initial?.name ?? '',
    barcode: initial?.barcode ?? '',
    hsn: initial?.hsn ?? '',
    gst_rate: initial?.gst_rate === null || initial?.gst_rate === undefined ? '' : String(initial.gst_rate),
    weight_g: initial?.weight_g?.toString() ?? '',
    length_cm: initial?.length_cm?.toString() ?? '',
    breadth_cm: initial?.breadth_cm?.toString() ?? '',
    height_cm: initial?.height_cm?.toString() ?? '',
    reorder_point: initial?.reorder_point?.toString() ?? '',
    avg_cost: initial?.avg_cost_paise === null || initial?.avg_cost_paise === undefined ? '' : (initial.avg_cost_paise / 100).toFixed(2),
    is_spare_part: !!initial?.is_spare_part,
    batch_tracked: !!initial?.batch_tracked,
    active: initial?.active === undefined ? true : !!initial.active,
  }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const num = (s: string) => (s.trim() === '' ? null : Number(s));

  async function save() {
    setError(null);
    const cost = rupeesToPaise(f.avg_cost);
    if (Number.isNaN(cost)) return setError('Average cost must be a rupee amount like 123.50');
    const body = {
      ...(isNew ? { sku: f.sku } : {}),
      name: f.name,
      barcode: f.barcode.trim() || null,
      hsn: f.hsn.trim() || null,
      gst_rate: num(f.gst_rate),
      weight_g: num(f.weight_g),
      length_cm: num(f.length_cm),
      breadth_cm: num(f.breadth_cm),
      height_cm: num(f.height_cm),
      reorder_point: num(f.reorder_point),
      avg_cost_paise: cost,
      is_spare_part: f.is_spare_part,
      batch_tracked: f.batch_tracked,
      active: f.active,
    };
    if (Object.entries(body).some(([k, v]) => typeof v === 'number' && Number.isNaN(v) && k !== 'avg_cost_paise')) return setError('Check the number fields');
    setBusy(true);
    try {
      if (isNew) await api('/api/catalog/skus', { body });
      else await api(`/api/catalog/sku?sku=${encodeURIComponent(initial!.sku!)}`, { method: 'PATCH', body });
      onSaved(isNew ? f.sku.trim() : initial!.sku!);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Master SKU" required>
          <Input value={f.sku} onChange={set('sku')} disabled={!isNew} placeholder="LOCK-WHITE-P10" />
        </Field>
        <Field label="Barcode / EAN">
          <Input value={f.barcode} onChange={set('barcode')} />
        </Field>
      </div>
      <Field label="Product name" required>
        <Input value={f.name} onChange={set('name')} />
      </Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="HSN">
          <Input value={f.hsn} onChange={set('hsn')} inputMode="numeric" />
        </Field>
        <Field label="GST %">
          <Select value={f.gst_rate} onChange={set('gst_rate')}>
            <option value="">—</option>
            {GST.map((g) => (
              <option key={g} value={g}>{g}%</option>
            ))}
          </Select>
        </Field>
        <Field label="Reorder point">
          <Input value={f.reorder_point} onChange={set('reorder_point')} inputMode="numeric" />
        </Field>
        <Field label="Avg cost (₹)">
          <Input value={f.avg_cost} onChange={set('avg_cost')} inputMode="decimal" />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Weight (g)">
          <Input value={f.weight_g} onChange={set('weight_g')} inputMode="numeric" />
        </Field>
        <Field label="L (cm)">
          <Input value={f.length_cm} onChange={set('length_cm')} inputMode="decimal" />
        </Field>
        <Field label="B (cm)">
          <Input value={f.breadth_cm} onChange={set('breadth_cm')} inputMode="decimal" />
        </Field>
        <Field label="H (cm)">
          <Input value={f.height_cm} onChange={set('height_cm')} inputMode="decimal" />
        </Field>
      </div>
      <div className="flex flex-wrap gap-5 pt-1">
        <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="Active" />
        <Toggle checked={f.is_spare_part} onChange={(v) => setF({ ...f, is_spare_part: v })} label="Spare part" />
        <Toggle checked={f.batch_tracked} onChange={(v) => setF({ ...f, batch_tracked: v })} label="Batch / expiry tracked" />
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button onClick={() => void save()} busy={busy}>{isNew ? 'Create SKU' : 'Save changes'}</Button>
      </div>
    </div>
  );
}

export function CatalogPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [creating, setCreating] = useState(false);
  const filter = params.get('f') ?? '';
  const offset = Number(params.get('o') ?? 0);
  const limit = 50;

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams(params);
      if (q) p.set('q', q);
      else p.delete('q');
      p.delete('o');
      if (p.toString() !== params.toString()) setParams(p, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (params.get('q')) qs.set('q', params.get('q')!);
  if (filter === 'kits') qs.set('kit', '1');
  if (filter === 'spare') qs.set('spare', '1');
  if (filter === 'inactive') qs.set('active', '0');
  if (filter === 'missing_tax') qs.set('missing_tax', '1');
  const { data, error, loading } = useApi<{ rows: Sku[]; total: number }>(`/api/catalog/skus?${qs}`);
  const summary = useApi<{ counts: { skus: number; kits: number; spare_parts: number; missing_tax: number }; listings: { id: number; display_name: string; platform: string; mapped: number }[] }>('/api/catalog/summary');

  const setFilter = (f: string) => {
    const p = new URLSearchParams(params);
    if (f) p.set('f', f);
    else p.delete('f');
    p.delete('o');
    setParams(p);
  };
  const page = (o: number) => {
    const p = new URLSearchParams(params);
    p.set('o', String(o));
    setParams(p);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Catalog"
        subtitle="Master SKUs, kits/packs and channel SKU mappings"
        actions={
          <>
            <a href="/api/catalog/export.csv" className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium hover:bg-slate-50">Export CSV</a>
            {can('import.run') && <Link to="/import" className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium hover:bg-slate-50">Import</Link>}
            {can('catalog.edit') && <Button onClick={() => setCreating(true)}>New SKU</Button>}
          </>
        }
      />
      {summary.data && (
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge>{summary.data.counts.skus ?? 0} SKUs</Badge>
          <Badge color="purple">{summary.data.counts.kits ?? 0} kits</Badge>
          <Badge color="blue">{summary.data.counts.spare_parts ?? 0} spare parts</Badge>
          {!!summary.data.counts.missing_tax && <Badge color="amber">{summary.data.counts.missing_tax} missing HSN/GST</Badge>}
          {summary.data.listings.map((l) => (
            <Badge key={l.id} color="green">{l.display_name}: {l.mapped} mapped</Badge>
          ))}
        </div>
      )}
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search SKU, name or scan barcode…" className="max-w-sm" />
          <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-auto">
            <option value="">All SKUs</option>
            <option value="kits">Kits / packs</option>
            <option value="spare">Spare parts</option>
            <option value="missing_tax">Missing HSN / GST</option>
            <option value="inactive">Inactive</option>
          </Select>
        </div>
        {error && <Alert>{error}</Alert>}
        {loading && !data ? (
          <Spinner />
        ) : data && !data.rows.length ? (
          <p className="py-6 text-center text-sm text-slate-500">No SKUs found. {can('import.run') && <Link className="text-brand-700 underline" to="/import">Import the Stockroom sheet</Link>}</p>
        ) : (
          data && (
            <>
              <div className="-mx-4 overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="border-b text-left text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">SKU</th>
                      <th className="px-2 py-2">Name</th>
                      <th className="px-2 py-2">HSN / GST</th>
                      <th className="px-2 py-2">Cost</th>
                      <th className="px-2 py-2">Mappings</th>
                      <th className="px-2 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.rows.map((s) => (
                      <tr key={s.sku} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/catalog/sku?sku=${encodeURIComponent(s.sku)}`)}>
                        <td className="px-4 py-2 font-mono text-xs font-semibold">{s.sku}</td>
                        <td className="px-2 py-2">{s.name}</td>
                        <td className="px-2 py-2 text-xs text-slate-600">{s.hsn ?? '—'} / {s.gst_rate === null ? '—' : `${s.gst_rate}%`}</td>
                        <td className="px-2 py-2 text-xs">{fmtRupees(s.avg_cost_paise)}</td>
                        <td className="px-2 py-2 text-xs">{s.listing_count || '—'}</td>
                        <td className="space-x-1 px-2 py-2 text-right">
                          {!!s.is_kit && <Badge color="purple">kit · {s.component_count}</Badge>}
                          {!!s.is_spare_part && <Badge color="blue">spare</Badge>}
                          {!s.active && <Badge>inactive</Badge>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
                <span>{data.total ? `${offset + 1}–${Math.min(offset + limit, data.total)} of ${data.total}` : ''}</span>
                <span className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => page(Math.max(0, offset - limit))}>Previous</Button>
                  <Button size="sm" variant="secondary" disabled={offset + limit >= data.total} onClick={() => page(offset + limit)}>Next</Button>
                </span>
              </div>
            </>
          )
        )}
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="New master SKU" wide>
        <SkuForm isNew onCancel={() => setCreating(false)} onSaved={(sku) => nav(`/catalog/sku?sku=${encodeURIComponent(sku)}`)} />
      </Modal>
    </div>
  );
}
