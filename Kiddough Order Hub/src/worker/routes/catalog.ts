import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { GST_RATES } from '../import/values';
import { audit, auditStmt, badRequest, conflict, intParam, notFound, nowIso, readBody } from '../lib/util';

// SKUs may contain "/" so they are passed as ?sku=… rather than in the path.

const skuString = z.string().trim().min(1, 'SKU is required').max(100).transform((s) => s.replace(/\s+/g, ' '));
const optNum = (min = 0) => z.number().min(min).nullable().optional();

const skuFields = z.object({
  name: z.string().trim().min(1, 'Name is required').max(300),
  barcode: z.string().trim().max(64).nullable().optional(),
  hsn: z
    .string()
    .trim()
    .regex(/^(\d{4,8})?$/, 'HSN must be 4–8 digits')
    .nullable()
    .optional(),
  gst_rate: z
    .number()
    .refine((n) => GST_RATES.includes(n), `GST rate must be one of ${GST_RATES.join(', ')}`)
    .nullable()
    .optional(),
  weight_g: z.number().int().min(0).nullable().optional(),
  length_cm: optNum(),
  breadth_cm: optNum(),
  height_cm: optNum(),
  is_spare_part: z.boolean().optional(),
  batch_tracked: z.boolean().optional(),
  reorder_point: z.number().int().min(0).nullable().optional(),
  avg_cost_paise: z.number().int().min(0).nullable().optional(),
  active: z.boolean().optional(),
});

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; '));
  return r.data;
}

function toColumns(d: Partial<z.infer<typeof skuFields>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (v === undefined) continue;
    out[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v === '' ? null : v;
  }
  return out;
}

export const catalogRoutes = new Hono<AppEnv>();
catalogRoutes.use('*', requirePerm('catalog.view'));

catalogRoutes.get('/summary', async (c) => {
  const [counts, listings] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT COUNT(*) AS skus, SUM(is_kit) AS kits, SUM(is_spare_part) AS spare_parts, SUM(active) AS active,
              SUM(CASE WHEN hsn IS NULL OR gst_rate IS NULL THEN 1 ELSE 0 END) AS missing_tax
       FROM master_skus`,
    ),
    c.env.DB.prepare(
      `SELECT ca.id, ca.display_name, ca.platform, COUNT(cl.channel_sku) AS mapped
       FROM channel_accounts ca LEFT JOIN channel_listings cl ON cl.channel_account_id = ca.id
       GROUP BY ca.id ORDER BY ca.platform, ca.display_name`,
    ),
  ]);
  return c.json({ counts: counts.results[0], listings: listings.results });
});

catalogRoutes.get('/skus', async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const vals: unknown[] = [];
  if (q.q) {
    where.push('(m.sku LIKE ? OR m.name LIKE ? OR m.barcode = ?)');
    vals.push(`%${q.q}%`, `%${q.q}%`, q.q);
  }
  if (q.kit === '1') where.push('m.is_kit = 1');
  if (q.kit === '0') where.push('m.is_kit = 0');
  if (q.spare === '1') where.push('m.is_spare_part = 1');
  if (q.active === '1') where.push('m.active = 1');
  if (q.active === '0') where.push('m.active = 0');
  if (q.missing_tax === '1') where.push('(m.hsn IS NULL OR m.gst_rate IS NULL)');
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = intParam(q.limit, 50, 1, 500);
  const offset = intParam(q.offset, 0, 0);
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT m.*,
         (SELECT COUNT(*) FROM kit_components k WHERE k.kit_sku = m.sku) AS component_count,
         (SELECT COUNT(*) FROM channel_listings l WHERE l.master_sku = m.sku) AS listing_count
       FROM master_skus m ${w} ORDER BY m.sku LIMIT ? OFFSET ?`,
    ).bind(...vals, limit, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM master_skus m ${w}`).bind(...vals),
  ]);
  return c.json({ rows: rows.results, total: (total.results[0] as { n: number }).n, limit, offset });
});

catalogRoutes.get('/sku', async (c) => {
  const sku = c.req.query('sku');
  if (!sku) throw badRequest('sku is required');
  const row = await c.env.DB.prepare('SELECT * FROM master_skus WHERE sku = ?').bind(sku).first();
  if (!row) throw notFound(`SKU "${sku}" not found`);
  const [components, usedIn, listings] = await c.env.DB.batch([
    c.env.DB.prepare(
      'SELECT k.component_sku AS sku, k.qty, m.name, m.is_kit FROM kit_components k JOIN master_skus m ON m.sku = k.component_sku WHERE k.kit_sku = ? ORDER BY k.component_sku',
    ).bind(sku),
    c.env.DB.prepare(
      'SELECT k.kit_sku AS sku, k.qty, m.name FROM kit_components k JOIN master_skus m ON m.sku = k.kit_sku WHERE k.component_sku = ? ORDER BY k.kit_sku',
    ).bind(sku),
    c.env.DB.prepare(
      `SELECT l.*, ca.display_name, ca.platform FROM channel_listings l JOIN channel_accounts ca ON ca.id = l.channel_account_id
       WHERE l.master_sku = ? ORDER BY ca.platform, l.channel_sku`,
    ).bind(sku),
  ]);
  return c.json({ sku: row, components: components.results, usedIn: usedIn.results, listings: listings.results });
});

catalogRoutes.post('/skus', requirePerm('catalog.edit'), async (c) => {
  const body = await readBody<Record<string, unknown>>(c);
  const sku = parse(skuString, body.sku);
  const fields = toColumns(parse(skuFields, body));
  const exists = await c.env.DB.prepare('SELECT 1 FROM master_skus WHERE sku = ?').bind(sku).first();
  if (exists) throw conflict(`SKU "${sku}" already exists`);
  const cols = ['sku', ...Object.keys(fields)];
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO master_skus (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(sku, ...Object.values(fields)),
    auditStmt(c.env.DB, c.get('user').id, 'sku.create', 'master_sku', sku, fields),
  ]);
  return c.json({ sku }, 201);
});

catalogRoutes.patch('/sku', requirePerm('catalog.edit'), async (c) => {
  const sku = c.req.query('sku');
  if (!sku) throw badRequest('sku is required');
  const body = await readBody<Record<string, unknown>>(c);
  const fields = toColumns(parse(skuFields.partial(), body));
  if (!Object.keys(fields).length) throw badRequest('Nothing to change');
  const before = await c.env.DB.prepare('SELECT * FROM master_skus WHERE sku = ?').bind(sku).first<Record<string, unknown>>();
  if (!before) throw notFound(`SKU "${sku}" not found`);
  const diff = Object.fromEntries(Object.entries(fields).filter(([k, v]) => before[k] !== v).map(([k, v]) => [k, { from: before[k], to: v }]));
  if (!Object.keys(diff).length) return c.json({ ok: true, changed: [] });
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE master_skus SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE sku = ?`).bind(
      ...Object.values(fields),
      nowIso(),
      sku,
    ),
    auditStmt(c.env.DB, c.get('user').id, 'sku.update', 'master_sku', sku, diff),
  ]);
  return c.json({ ok: true, changed: Object.keys(diff) });
});

/** Would making `kit` contain `components` create a cycle (kit → … → kit)? */
export async function findKitCycle(db: D1Database, kit: string, components: string[]): Promise<string | null> {
  const edges = await db.prepare('SELECT kit_sku, component_sku FROM kit_components').all<{ kit_sku: string; component_sku: string }>();
  const children = new Map<string, string[]>();
  for (const e of edges.results) {
    if (e.kit_sku === kit) continue; // these edges are being replaced
    children.set(e.kit_sku, [...(children.get(e.kit_sku) ?? []), e.component_sku]);
  }
  children.set(kit, components);
  const stack = [...components];
  const seen = new Set<string>();
  while (stack.length) {
    const s = stack.pop()!;
    if (s === kit) return s;
    if (seen.has(s)) continue;
    seen.add(s);
    stack.push(...(children.get(s) ?? []));
  }
  return null;
}

catalogRoutes.put('/sku/components', requirePerm('catalog.edit'), async (c) => {
  const sku = c.req.query('sku');
  if (!sku) throw badRequest('sku is required');
  const body = await readBody<{ components?: unknown }>(c);
  const comps = parse(z.array(z.object({ sku: skuString, qty: z.number().int().min(1) })).max(100), body.components);
  const kit = await c.env.DB.prepare('SELECT sku FROM master_skus WHERE sku = ?').bind(sku).first();
  if (!kit) throw notFound(`SKU "${sku}" not found`);
  const merged = new Map<string, number>();
  for (const x of comps) merged.set(x.sku, (merged.get(x.sku) ?? 0) + x.qty);
  if (merged.has(sku)) throw badRequest('A kit cannot contain itself');
  if (merged.size) {
    const list = [...merged.keys()];
    const found = await c.env.DB.prepare(`SELECT sku FROM master_skus WHERE sku IN (${list.map(() => '?').join(',')})`).bind(...list).all<{ sku: string }>();
    const missing = list.filter((s) => !found.results.some((r) => r.sku === s));
    if (missing.length) throw badRequest(`Unknown component SKU(s): ${missing.join(', ')}`);
    if (await findKitCycle(c.env.DB, sku, list)) throw badRequest('These components would make a kit contain itself (circular kit)');
  }
  const stmts = [
    c.env.DB.prepare('DELETE FROM kit_components WHERE kit_sku = ?').bind(sku),
    ...[...merged].map(([comp, qty]) => c.env.DB.prepare('INSERT INTO kit_components (kit_sku, component_sku, qty) VALUES (?, ?, ?)').bind(sku, comp, qty)),
    c.env.DB.prepare('UPDATE master_skus SET is_kit = ?, updated_at = ? WHERE sku = ?').bind(merged.size ? 1 : 0, nowIso(), sku),
    auditStmt(c.env.DB, c.get('user').id, 'kit.set_components', 'master_sku', sku, Object.fromEntries(merged)),
  ];
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

catalogRoutes.get('/export.csv', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT m.sku, m.name, m.barcode, m.hsn, m.gst_rate, m.weight_g, m.length_cm, m.breadth_cm, m.height_cm,
       (SELECT GROUP_CONCAT(k.component_sku || ' x' || k.qty, ' + ') FROM kit_components k WHERE k.kit_sku = m.sku) AS components,
       m.is_spare_part, m.batch_tracked, m.reorder_point, ROUND(m.avg_cost_paise / 100.0, 2) AS avg_cost, m.active
     FROM master_skus m ORDER BY m.sku`,
  ).all<Record<string, unknown>>();
  const headers = ['sku', 'name', 'barcode', 'hsn', 'gst_rate', 'weight_g', 'length_cm', 'breadth_cm', 'height_cm', 'components', 'is_spare_part', 'batch_tracked', 'reorder_point', 'avg_cost', 'active'];
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(','), ...rows.results.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\r\n');
  await audit(c.env.DB, c.get('user').id, 'sku.export', 'master_sku', null, { rows: rows.results.length });
  return new Response('﻿' + csv, {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="master-skus-${nowIso().slice(0, 10)}.csv"` },
  });
});
