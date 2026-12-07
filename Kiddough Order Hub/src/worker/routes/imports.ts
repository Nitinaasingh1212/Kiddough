import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { applyImport, loadImportContext } from '../import/apply';
import { TARGETS, type Mapping, type RawRow, type TargetId, suggestMapping, validate } from '../import/targets';
import { HttpError, audit, badRequest, nowIso, parseJson, readBody } from '../lib/util';

const MAX_ROWS = 20_000;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

function target(id: unknown): TargetId {
  if (typeof id !== 'string' || !(id in TARGETS)) throw badRequest('Unknown import target');
  return id as TargetId;
}

function source(s: unknown): string {
  const v = String(s ?? 'default').trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').slice(0, 60);
  return v || 'default';
}

function rowsOf(rows: unknown): RawRow[] {
  if (!Array.isArray(rows)) throw badRequest('rows must be an array');
  if (rows.length > MAX_ROWS) throw badRequest(`Too many rows (${rows.length}). Split the file into parts of ${MAX_ROWS} rows.`);
  return rows as RawRow[];
}

function checkMapping(t: TargetId, mapping: Mapping, fields: { key: string; required?: boolean; label: string }[]) {
  const missing = fields.filter((f) => f.required && !mapping[f.key]);
  if (missing.length) throw badRequest(`Map these required columns: ${missing.map((f) => f.label).join(', ')}`);
  for (const k of Object.keys(mapping)) if (!fields.some((f) => f.key === k)) throw badRequest(`Unknown field "${k}" for ${TARGETS[t].label}`);
}

export const importRoutes = new Hono<AppEnv>();
importRoutes.use('*', requirePerm('import.run'));

importRoutes.get('/targets', async (c) => {
  const ctx = await loadImportContext(c.env.DB);
  const saved = await c.env.DB.prepare('SELECT target, source, updated_at FROM import_mappings ORDER BY updated_at DESC, target, source').all();
  const runs = await c.env.DB.prepare(
    `SELECT r.*, u.name AS user_name FROM import_runs r LEFT JOIN users u ON u.id = r.created_by ORDER BY r.id DESC LIMIT 20`,
  ).all();
  return c.json({
    targets: Object.values(TARGETS).map((t) => ({ id: t.id, label: t.label, description: t.description, fields: t.fields(ctx) })),
    accounts: ctx.accounts,
    savedMappings: saved.results,
    recentRuns: runs.results,
  });
});

/** Saved mapping for (target, source) if any, otherwise one suggested from the headers. */
importRoutes.post('/suggest', async (c) => {
  const b = await readBody<{ target?: string; source?: string; headers?: string[] }>(c);
  const t = target(b.target);
  const headers = Array.isArray(b.headers) ? b.headers.map(String) : [];
  const saved = await c.env.DB.prepare('SELECT mapping_json FROM import_mappings WHERE target = ? AND source = ?').bind(t, source(b.source)).first<{ mapping_json: string }>();
  if (saved) {
    const m = parseJson<Mapping>(saved.mapping_json, {});
    // Keep only columns that still exist in this file (fixed "=value" entries always survive).
    const kept = Object.fromEntries(Object.entries(m).filter(([, col]) => col.startsWith('=') || headers.includes(col)));
    return c.json({ mapping: kept, from: 'saved' });
  }
  const ctx = await loadImportContext(c.env.DB);
  return c.json({ mapping: suggestMapping(headers, TARGETS[t].fields(ctx)), from: 'suggested' });
});

importRoutes.post('/upload', async (c) => {
  const name = (c.req.query('filename') ?? 'upload').replace(/[^\w.\- ]+/g, '_').slice(0, 120);
  const len = Number(c.req.header('content-length') ?? 0);
  if (len > MAX_FILE_BYTES) throw badRequest('File larger than 20 MB');
  const body = await c.req.arrayBuffer();
  if (body.byteLength > MAX_FILE_BYTES) throw badRequest('File larger than 20 MB');
  const key = `imports/${nowIso().slice(0, 7)}/${crypto.randomUUID()}-${name}`;
  await c.env.FILES.put(key, body, { httpMetadata: { contentType: c.req.header('content-type') ?? 'application/octet-stream' }, customMetadata: { uploadedBy: String(c.get('user').id) } });
  return c.json({ r2Key: key });
});

importRoutes.post('/preview', async (c) => {
  const b = await readBody<{ target?: string; mapping?: Mapping; rows?: unknown }>(c);
  const t = target(b.target);
  const rows = rowsOf(b.rows);
  const ctx = await loadImportContext(c.env.DB);
  const mapping = b.mapping ?? {};
  checkMapping(t, mapping, TARGETS[t].fields(ctx));
  const res = validate(t, rows, mapping, ctx);
  return c.json({ stats: res.stats, errors: res.errors.slice(0, 500), errorCount: res.errors.length, sample: res.records.slice(0, 20) });
});

importRoutes.post('/commit', async (c) => {
  const b = await readBody<{ target?: string; source?: string; mapping?: Mapping; rows?: unknown; fileName?: string; r2Key?: string; allowErrors?: boolean }>(c);
  const t = target(b.target);
  const src = source(b.source);
  const rows = rowsOf(b.rows);
  const ctx = await loadImportContext(c.env.DB);
  const mapping = b.mapping ?? {};
  checkMapping(t, mapping, TARGETS[t].fields(ctx));
  const res = validate(t, rows, mapping, ctx);
  if (res.errors.length && !b.allowErrors) throw new HttpError(422, `${res.errors.length} validation error(s). Fix the file or choose "import valid rows only".`);
  if (!res.records.length) throw badRequest('No valid rows to import');

  const applied = await applyImport(c.env.DB, t, res.records);
  const user = c.get('user');
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO import_mappings (target, source, mapping_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(target, source) DO UPDATE SET mapping_json = excluded.mapping_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
    ).bind(t, src, JSON.stringify(mapping), user.id, nowIso()),
    c.env.DB.prepare(
      'INSERT INTO import_runs (target, source, file_name, r2_key, total_rows, created_count, updated_count, error_count, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(t, src, b.fileName ?? null, b.r2Key ?? null, rows.length, applied.created, applied.updated, res.errors.length, user.id),
  ]);
  await audit(c.env.DB, user.id, 'import.commit', 'import', t, { source: src, file: b.fileName, rows: rows.length, ...applied, errors: res.errors.length });
  return c.json({ ok: true, ...applied, errors: res.errors.length, stats: res.stats });
});
