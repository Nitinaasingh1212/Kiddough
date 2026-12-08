import { useMemo, useState } from 'react';
import Papa from 'papaparse';
import { api, fmtDateTime } from '../api';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Field, Input, PageHeader, Select, Spinner, cx } from '../components/ui';

interface ImportField {
  key: string;
  label: string;
  required?: boolean;
  help?: string;
}
interface Target {
  id: string;
  label: string;
  description: string;
  fields: ImportField[];
}
interface TargetsResp {
  targets: Target[];
  accounts: { id: number; platform: string; display_name: string }[];
  savedMappings: { target: string; source: string; updated_at: string }[];
  recentRuns: { id: number; target: string; source: string; file_name: string | null; total_rows: number; created_count: number; updated_count: number; error_count: number; user_name: string | null; created_at: string }[];
}
interface Preview {
  stats: { total: number; valid: number; create: number; update: number; skipped: number };
  errors: { row: number; field?: string; message: string }[];
  errorCount: number;
  sample: unknown[];
}
type Row = Record<string, string>;

async function parseFile(file: File, sheet?: string): Promise<{ headers: string[]; rows: Row[]; sheets: string[] }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.xlsm')) {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
    const name = sheet && wb.SheetNames.includes(sheet) ? sheet : wb.SheetNames[0];
    // raw:false keeps the text exactly as shown in the sheet (protects SKUs/barcodes like "00123" or long EANs).
    const rows = XLSX.utils.sheet_to_json<Row>(wb.Sheets[name], { defval: '', raw: false });
    const headers = rows.length ? Object.keys(rows[0]) : ((XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name], { header: 1 })[0] ?? []) as string[]);
    return { headers: headers.map(String), rows, sheets: wb.SheetNames };
  }
  const text = await file.text();
  const res = Papa.parse<Row>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim() });
  if (res.errors.length && !res.data.length) throw new Error(`Could not read CSV: ${res.errors[0].message}`);
  return { headers: res.meta.fields ?? [], rows: res.data, sheets: [] };
}

export function ImportPage() {
  const meta = useApi<TargetsResp>('/api/import/targets');
  const [targetId, setTargetId] = useState('master_skus');
  const [source, setSource] = useState('stockroom');
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<{ headers: string[]; rows: Row[]; sheets: string[] } | null>(null);
  const [sheet, setSheet] = useState<string>('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mappingFrom, setMappingFrom] = useState<string>('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [allowErrors, setAllowErrors] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const target = useMemo(() => meta.data?.targets.find((t) => t.id === targetId), [meta.data, targetId]);

  function resetFrom(step: 'file' | 'mapping') {
    setPreview(null);
    setResult(null);
    setError(null);
    setAllowErrors(false);
    if (step === 'file') {
      setParsed(null);
      setMapping({});
    }
  }

  async function load(f: File, sh?: string) {
    resetFrom('file');
    setBusy('parse');
    try {
      const p = await parseFile(f, sh);
      if (!p.rows.length) throw new Error('The file has no data rows');
      setParsed(p);
      setSheet(sh ?? p.sheets[0] ?? '');
      const s = await api<{ mapping: Record<string, string>; from: string }>('/api/import/suggest', { body: { target: targetId, source, headers: p.headers } });
      setMapping(s.mapping);
      setMappingFrom(s.from);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function runPreview() {
    if (!parsed) return;
    setError(null);
    setResult(null);
    setBusy('preview');
    try {
      setPreview(await api<Preview>('/api/import/preview', { body: { target: targetId, mapping, rows: parsed.rows } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function commit() {
    if (!parsed || !file) return;
    setError(null);
    setBusy('commit');
    try {
      const up = await api<{ r2Key: string }>(`/api/import/upload?filename=${encodeURIComponent(file.name)}`, { raw: file, contentType: file.type || 'application/octet-stream' });
      const r = await api<{ created: number; updated: number; listings: number; kits: number; errors: number; ordersMapped?: number }>('/api/import/commit', {
        body: { target: targetId, source, mapping, rows: parsed.rows, fileName: file.name + (sheet ? ` [${sheet}]` : ''), r2Key: up.r2Key, allowErrors },
      });
      setResult(
        [r.created && `${r.created} SKUs created`, r.updated && `${r.updated} SKUs updated`, r.kits && `${r.kits} kits set`, r.listings && `${r.listings} channel mappings saved`, r.ordersMapped && `${r.ordersMapped} order lines now mapped`, r.errors && `${r.errors} error rows skipped`]
          .filter(Boolean)
          .join(' · ') || 'Done',
      );
      setPreview(null);
      void meta.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (meta.loading && !meta.data) return <Spinner />;
  if (meta.error) return <Alert>{meta.error}</Alert>;
  if (!meta.data || !target) return null;
  const missingRequired = target.fields.filter((f) => f.required && !mapping[f.key]);

  return (
    <div className="space-y-4">
      <PageHeader title="Import" subtitle="CSV or Excel → map columns → preview → import. Column mappings are remembered per source." />
      {error && <Alert>{error}</Alert>}
      {result && <Alert kind="success">Imported: {result}</Alert>}

      <Card title="1 · What are you importing?">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Import type">
            <Select value={targetId} onChange={(e) => (setTargetId(e.target.value), resetFrom('file'), setFile(null))}>
              {meta.data.targets.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Source name" help="Mappings are saved per type + source, e.g. stockroom, meesho-orders, flipkart-listings.">
            <Input value={source} onChange={(e) => setSource(e.target.value)} />
          </Field>
        </div>
        <p className="mt-2 text-sm text-slate-600">{target.description}</p>
        {targetId === 'master_skus' && !meta.data.accounts.length && (
          <Alert kind="info">Tip: add channel accounts first (Integrations) if the sheet also has Amazon/Flipkart/… SKU columns; each account then appears as a mappable column.</Alert>
        )}
      </Card>

      <Card title="2 · Choose file">
        <input
          key={targetId}
          type="file"
          accept=".csv,.xlsx,.xls,.xlsm,text/csv"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            if (f) void load(f);
          }}
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-700 file:px-3 file:py-2 file:text-white"
        />
        {busy === 'parse' && <Spinner label="Reading file…" />}
        {parsed && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <Badge color="green">{parsed.rows.length} rows</Badge>
            <Badge>{parsed.headers.length} columns</Badge>
            {parsed.sheets.length > 1 && (
              <label className="flex items-center gap-2">
                Sheet
                <Select value={sheet} onChange={(e) => file && void load(file, e.target.value)} className="w-auto">
                  {parsed.sheets.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </Select>
              </label>
            )}
          </div>
        )}
      </Card>

      {parsed && (
        <Card title="3 · Map columns" actions={mappingFrom && <Badge color={mappingFrom === 'saved' ? 'green' : 'blue'}>{mappingFrom === 'saved' ? `saved mapping for “${source}”` : 'auto-suggested'}</Badge>}>
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {target.fields.map((f) => (
              <div key={f.key} className="flex items-center gap-2">
                <div className="w-1/2 text-sm">
                  <div className={cx('font-medium', f.required && !mapping[f.key] && 'text-red-600')}>
                    {f.label}
                    {f.required && ' *'}
                  </div>
                  {f.help && <div className="text-xs text-slate-500">{f.help}</div>}
                </div>
                <Select
                  value={mapping[f.key] ?? ''}
                  onChange={(e) => {
                    const m = { ...mapping };
                    if (e.target.value) m[f.key] = e.target.value;
                    else delete m[f.key];
                    setMapping(m);
                    setPreview(null);
                  }}
                  className="w-1/2"
                >
                  <option value="">— not in file —</option>
                  {f.key === 'channel_account' &&
                    meta.data!.accounts.map((a) => (
                      <option key={`=${a.id}`} value={`=${a.id}`}>Every row: {a.display_name}</option>
                    ))}
                  {parsed.headers.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </Select>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-end gap-3">
            {!!missingRequired.length && <span className="text-sm text-red-600">Map: {missingRequired.map((f) => f.label).join(', ')}</span>}
            <Button onClick={() => void runPreview()} busy={busy === 'preview'} disabled={!!missingRequired.length}>Preview</Button>
          </div>
        </Card>
      )}

      {preview && (
        <Card title="4 · Preview">
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge>{preview.stats.total} rows</Badge>
            <Badge color="green">{preview.stats.valid} valid</Badge>
            {!!preview.stats.create && <Badge color="blue">{preview.stats.create} new</Badge>}
            {!!preview.stats.update && <Badge color="purple">{preview.stats.update} update</Badge>}
            {!!preview.errorCount && <Badge color="red">{preview.errorCount} errors</Badge>}
            {!!preview.stats.skipped && <Badge>{preview.stats.skipped} blank rows skipped</Badge>}
          </div>
          {!!preview.errors.length && (
            <div className="mt-3 max-h-72 overflow-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-1.5">Row</th>
                    <th className="px-3 py-1.5">Column</th>
                    <th className="px-3 py-1.5">Problem</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {preview.errors.map((e, i) => (
                    <tr key={i}>
                      <td className="px-3 py-1">{e.row}</td>
                      <td className="px-3 py-1">{e.field ? (target.fields.find((f) => f.key === e.field)?.label ?? e.field) : ''}</td>
                      <td className="px-3 py-1 text-red-700">{e.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.errorCount > preview.errors.length && <p className="p-2 text-xs text-slate-500">…and {preview.errorCount - preview.errors.length} more</p>}
            </div>
          )}
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-slate-600">Sample of what will be written ({preview.sample.length})</summary>
            <pre className="mt-2 max-h-64 overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">{JSON.stringify(preview.sample, null, 2)}</pre>
          </details>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-4">
            {!!preview.errorCount && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={allowErrors} onChange={(e) => setAllowErrors(e.target.checked)} />
                Import valid rows only (skip {preview.errorCount} errors)
              </label>
            )}
            <Button onClick={() => void commit()} busy={busy === 'commit'} disabled={!preview.stats.valid || (!!preview.errorCount && !allowErrors)}>
              Import {preview.stats.valid} rows
            </Button>
          </div>
        </Card>
      )}

      <Card title="Recent imports">
        {!meta.data.recentRuns.length ? (
          <p className="text-sm text-slate-500">None yet.</p>
        ) : (
          <ul className="divide-y text-sm">
            {meta.data.recentRuns.map((r) => (
              <li key={r.id} className="py-2">
                <span className="font-medium">{r.file_name}</span>{' '}
                <span className="text-xs text-slate-500">
                  {r.target} / {r.source} · {r.total_rows} rows · {r.created_count} new · {r.updated_count} updated{r.error_count ? ` · ${r.error_count} skipped` : ''} · {r.user_name} · {fmtDateTime(r.created_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
