// Generic import targets (Section 7.6). Validation is pure (no DB access) so it is unit-testable;
// the caller loads an ImportContext from D1 first, and `apply.ts` writes validated records.

import {
  type Cell,
  GST_RATES,
  isEmpty,
  parseBool,
  parseComponents,
  parseDecimal,
  parseInteger,
  parseMasterSku,
  parseRupeesToPaise,
  parseSku,
  parseText,
} from './values';

export type TargetId = 'master_skus' | 'kit_components' | 'channel_listings' | 'opening_stock';

export interface ImportField {
  key: string;
  label: string;
  required?: boolean;
  help?: string;
  /** Header names that auto-map to this field (lower-cased, non-alphanumerics stripped). */
  aliases?: string[];
}

export interface ImportContext {
  existingSkus: Set<string>;
  /** Channel accounts: id → display name (+ platform). */
  accounts: { id: number; platform: string; display_name: string }[];
}

export interface RowError {
  row: number; // 1-based data row (excluding the header)
  field?: string;
  message: string;
}

export interface ValidationResult<R> {
  records: R[];
  errors: RowError[];
  stats: { total: number; valid: number; create: number; update: number; skipped: number };
}

export type Mapping = Record<string, string>; // field key → source column header
export type RawRow = Record<string, Cell>;

// ─────────────── master SKUs (also the "Stockroom" wide sheet) ───────────────

export interface MasterSkuRecord {
  sku: string;
  isNew: boolean;
  fields: Partial<{
    name: string;
    barcode: string;
    hsn: string;
    gst_rate: number;
    weight_g: number;
    length_cm: number;
    breadth_cm: number;
    height_cm: number;
    is_spare_part: number;
    batch_tracked: number;
    reorder_point: number;
    avg_cost_paise: number;
    active: number;
  }>;
  components?: { sku: string; qty: number }[];
  channelSkus: { accountId: number; channelSku: string }[];
}

const MASTER_FIELDS: ImportField[] = [
  { key: 'sku', label: 'Master SKU', required: true, aliases: ['sku', 'mastersku', 'skucode', 'skuid', 'itemcode', 'productcode', 'itemskucode'] },
  { key: 'name', label: 'Product name', help: 'Required for new SKUs', aliases: ['name', 'productname', 'title', 'itemname', 'product', 'description'] },
  { key: 'barcode', label: 'Barcode / EAN', aliases: ['barcode', 'ean', 'upc', 'gtin', 'scanidentifier'] },
  { key: 'hsn', label: 'HSN code', aliases: ['hsn', 'hsncode', 'hsnsac'] },
  { key: 'gst_rate', label: 'GST rate %', aliases: ['gst', 'gstrate', 'gstpercent', 'taxrate'] },
  { key: 'weight_g', label: 'Dead weight (grams)', help: 'A header with "(kg)" is converted to grams', aliases: ['weight', 'weightg', 'weightgrams', 'weightgms', 'weightgm', 'deadweight', 'weightkg'] },
  { key: 'length_cm', label: 'Length (cm)', help: 'A header with "(mm)" is converted to cm', aliases: ['length', 'lengthcm', 'lengthmm', 'l'] },
  { key: 'breadth_cm', label: 'Breadth (cm)', help: 'A header with "(mm)" is converted to cm', aliases: ['breadth', 'breadthcm', 'breadthmm', 'width', 'widthcm', 'widthmm', 'b'] },
  { key: 'height_cm', label: 'Height (cm)', help: 'A header with "(mm)" is converted to cm', aliases: ['height', 'heightcm', 'heightmm', 'h'] },
  { key: 'components', label: 'Kit components (one cell)', help: 'e.g. "LOCK-W-LOOSE x4 + LOCK-G-LOOSE x4". Marks the SKU as a kit and replaces its components.', aliases: ['components', 'kitcomponents', 'bom'] },
  { key: 'is_spare_part', label: 'Is spare part (yes/no)', aliases: ['sparepart', 'isspare', 'isspareparts', 'spare'] },
  { key: 'batch_tracked', label: 'Batch/expiry tracked (yes/no)', aliases: ['batchtracked', 'expirytracked'] },
  { key: 'reorder_point', label: 'Reorder point', aliases: ['reorderpoint', 'reorderlevel', 'rop'] },
  { key: 'avg_cost', label: 'Average cost (₹)', aliases: ['cost', 'avgcost', 'unitcost', 'costprice'] },
  { key: 'active', label: 'Active (yes/no)', aliases: ['active', 'status', 'isactive', 'enabled'] },
];

function channelFieldKey(accountId: number) {
  return `channel_sku:${accountId}`;
}

export function masterSkuFields(ctx: ImportContext): ImportField[] {
  return [
    ...MASTER_FIELDS,
    ...ctx.accounts.map((a) => ({
      key: channelFieldKey(a.id),
      label: `Channel SKU: ${a.display_name}`,
      help: `Creates/updates the mapping ${a.platform} SKU → master SKU`,
      aliases: [norm(a.display_name + 'sku'), norm(a.platform + 'sku'), norm(a.display_name)],
    })),
  ];
}

export function validateMasterSkus(rows: RawRow[], mapping: Mapping, ctx: ImportContext): ValidationResult<MasterSkuRecord> {
  const errors: RowError[] = [];
  const records: MasterSkuRecord[] = [];
  const seen = new Map<string, number>();
  const seenChannel = new Map<string, number>();
  const fileSkus = new Set<string>();
  const get = (r: RawRow, k: string) => (mapping[k] ? r[mapping[k]] : undefined);

  // First pass: collect SKUs in the file (kit components may reference SKUs created by the same file).
  for (const r of rows) {
    const s = parseMasterSku(get(r, 'sku')).value;
    if (s) fileSkus.add(s);
  }

  rows.forEach((r, i) => {
    const row = i + 2; // +1 for 1-based, +1 for header line (matches the spreadsheet row number)
    const errs: RowError[] = [];
    const err = (field: string, message: string) => errs.push({ row, field, message });

    if (Object.values(r).every(isEmpty)) return; // blank line
    const skuP = parseMasterSku(get(r, 'sku'));
    if (skuP.error || !skuP.value) {
      err('sku', skuP.error ?? 'Master SKU is required');
      errors.push(...errs);
      return;
    }
    const sku = skuP.value;
    if (seen.has(sku)) {
      err('sku', `duplicate SKU in file (also on row ${seen.get(sku)})`);
      errors.push(...errs);
      return;
    }
    seen.set(sku, row);
    const isNew = !ctx.existingSkus.has(sku);
    const fields: MasterSkuRecord['fields'] = {};

    const text = (k: 'name' | 'barcode' | 'hsn', max: number) => {
      const p = parseText(get(r, k), max);
      if (p.error) err(k, p.error);
      else if (p.value !== undefined) fields[k] = p.value;
    };
    text('name', 300);
    text('barcode', 64);
    text('hsn', 12);
    if (fields.hsn && !/^\d{4,8}$/.test(fields.hsn)) err('hsn', 'HSN must be 4–8 digits');
    if (isNew && !fields.name) err('name', 'name is required for a new SKU');

    const gst = parseDecimal(get(r, 'gst_rate'), { min: 0, max: 100 });
    if (gst.error) err('gst_rate', gst.error);
    else if (gst.value !== undefined) {
      if (!GST_RATES.includes(gst.value)) err('gst_rate', `unusual GST rate ${gst.value}% (allowed: ${GST_RATES.join(', ')})`);
      else fields.gst_rate = gst.value;
    }

    const w = parseDecimal(get(r, 'weight_g'), { min: 0 });
    if (w.error) err('weight_g', w.error);
    else if (w.value !== undefined) fields.weight_g = Math.round(w.value * unitFactor(mapping.weight_g, { kg: 1000 }));

    for (const k of ['length_cm', 'breadth_cm', 'height_cm'] as const) {
      const p = parseDecimal(get(r, k), { min: 0 });
      if (p.error) err(k, p.error);
      // 0 means "not measured" in most sheets; leave the stored value alone.
      else if (p.value) fields[k] = Math.round(p.value * unitFactor(mapping[k], { mm: 0.1, m: 100 }) * 100) / 100;
    }

    for (const k of ['is_spare_part', 'batch_tracked', 'active'] as const) {
      const p = parseBool(get(r, k));
      if (p.error) err(k, p.error);
      else if (p.value !== undefined) fields[k] = p.value ? 1 : 0;
    }

    const rop = parseInteger(get(r, 'reorder_point'), { min: 0 });
    if (rop.error) err('reorder_point', rop.error);
    else if (rop.value !== undefined) fields.reorder_point = rop.value;

    const cost = parseRupeesToPaise(get(r, 'avg_cost'));
    if (cost.error) err('avg_cost', cost.error);
    else if (cost.value !== undefined) fields.avg_cost_paise = cost.value;

    let components: MasterSkuRecord['components'];
    const comp = parseComponents(get(r, 'components'));
    if (comp.error) err('components', comp.error);
    else if (comp.value) {
      for (const c of comp.value) {
        if (c.sku === sku) err('components', 'a kit cannot contain itself');
        else if (!ctx.existingSkus.has(c.sku) && !fileSkus.has(c.sku)) err('components', `unknown component SKU "${c.sku}"`);
      }
      components = comp.value;
    }

    const channelSkus: MasterSkuRecord['channelSkus'] = [];
    for (const a of ctx.accounts) {
      const p = parseSku(get(r, channelFieldKey(a.id)));
      if (p.error) err(channelFieldKey(a.id), p.error);
      else if (p.value) {
        // One cell may hold several channel SKUs for the same listing family, separated by "," or ";" or newline.
        for (const cs of p.value.split(/[;,\n]/).map((s) => s.trim()).filter(Boolean)) {
          const key = `${a.id}|${cs}`;
          if (seenChannel.has(key)) err(channelFieldKey(a.id), `${a.display_name} SKU "${cs}" is also mapped on row ${seenChannel.get(key)}`);
          else {
            seenChannel.set(key, row);
            channelSkus.push({ accountId: a.id, channelSku: cs });
          }
        }
      }
    }

    if (errs.length) {
      errors.push(...errs);
      return;
    }
    records.push({ sku, isNew, fields, components, channelSkus });
  });

  return finish(rows.length, records, errors);
}

// ─────────────── kit components (long format: one row per component) ───────────────

export interface KitRecord {
  kitSku: string;
  components: { sku: string; qty: number }[];
}

const KIT_FIELDS: ImportField[] = [
  { key: 'kit_sku', label: 'Kit SKU', required: true, aliases: ['kitsku', 'kit', 'packsku', 'parentsku', 'combosku'] },
  { key: 'component_sku', label: 'Component SKU', required: true, aliases: ['componentsku', 'component', 'childsku', 'itemsku'] },
  { key: 'qty', label: 'Quantity per kit', required: true, aliases: ['qty', 'quantity', 'qtyperkit', 'units'] },
];

export function validateKits(rows: RawRow[], mapping: Mapping, ctx: ImportContext): ValidationResult<KitRecord> {
  const errors: RowError[] = [];
  const kits = new Map<string, Map<string, number>>();
  const get = (r: RawRow, k: string) => (mapping[k] ? r[mapping[k]] : undefined);
  rows.forEach((r, i) => {
    const row = i + 2;
    if (Object.values(r).every(isEmpty)) return;
    const kit = parseSku(get(r, 'kit_sku'));
    const comp = parseSku(get(r, 'component_sku'));
    const qty = parseInteger(get(r, 'qty'), { min: 1 });
    const errs: RowError[] = [];
    if (!kit.value) errs.push({ row, field: 'kit_sku', message: kit.error ?? 'Kit SKU is required' });
    else if (!ctx.existingSkus.has(kit.value)) errs.push({ row, field: 'kit_sku', message: `unknown master SKU "${kit.value}" (import master SKUs first)` });
    if (!comp.value) errs.push({ row, field: 'component_sku', message: comp.error ?? 'Component SKU is required' });
    else if (!ctx.existingSkus.has(comp.value)) errs.push({ row, field: 'component_sku', message: `unknown master SKU "${comp.value}"` });
    if (qty.value === undefined) errs.push({ row, field: 'qty', message: qty.error ?? 'Quantity is required' });
    if (kit.value && comp.value && kit.value === comp.value) errs.push({ row, field: 'component_sku', message: 'a kit cannot contain itself' });
    if (errs.length) return void errors.push(...errs);
    const m = kits.get(kit.value!) ?? new Map<string, number>();
    m.set(comp.value!, (m.get(comp.value!) ?? 0) + qty.value!);
    kits.set(kit.value!, m);
  });
  const records = [...kits].map(([kitSku, m]) => ({ kitSku, components: [...m].map(([sku, qty]) => ({ sku, qty })) }));
  const res = finish(rows.length, records, errors);
  res.stats.update = records.length; // each kit's component list is replaced
  res.stats.create = 0;
  return res;
}

// ─────────────── channel listings / SKU mapping (long format) ───────────────

export interface ListingRecord {
  accountId: number;
  channelSku: string;
  masterSku: string;
  units_per_listing?: number;
  buffer?: number;
  max_qty?: number;
}

const LISTING_FIELDS: ImportField[] = [
  { key: 'channel_account', label: 'Channel account (name, platform or id)', required: true, help: 'Or pick a fixed account on the mapping screen', aliases: ['channel', 'channelaccount', 'account', 'platform', 'marketplace'] },
  { key: 'channel_sku', label: 'Channel SKU', required: true, aliases: ['channelsku', 'sellersku', 'msku', 'fsn', 'listingsku'] },
  { key: 'master_sku', label: 'Master SKU', required: true, aliases: ['mastersku', 'sku', 'internalsku'] },
  { key: 'units_per_listing', label: 'Units per listing', aliases: ['unitsperlisting', 'packsize', 'units'] },
  { key: 'buffer', label: 'Buffer', aliases: ['buffer', 'safetystock'] },
  { key: 'max_qty', label: 'Max qty to show', aliases: ['maxqty', 'maxshow', 'cap'] },
];

export function resolveAccount(value: Cell, ctx: ImportContext): number | undefined {
  if (isEmpty(value)) return undefined;
  const s = String(value).trim();
  const byId = ctx.accounts.find((a) => String(a.id) === s);
  if (byId) return byId.id;
  const n = norm(s);
  const byName = ctx.accounts.filter((a) => norm(a.display_name) === n);
  if (byName.length === 1) return byName[0].id;
  const byPlatform = ctx.accounts.filter((a) => a.platform === n);
  if (byPlatform.length === 1) return byPlatform[0].id;
  return undefined;
}

export function validateListings(rows: RawRow[], mapping: Mapping, ctx: ImportContext): ValidationResult<ListingRecord> {
  const errors: RowError[] = [];
  const records: ListingRecord[] = [];
  const seen = new Map<string, number>();
  // A mapping value starting with "=" means a fixed value for every row (e.g. "=3" → account id 3).
  const get = (r: RawRow, k: string): Cell => {
    const m = mapping[k];
    if (!m) return undefined;
    return m.startsWith('=') ? m.slice(1) : r[m];
  };
  rows.forEach((r, i) => {
    const row = i + 2;
    if (Object.values(r).every(isEmpty)) return;
    const errs: RowError[] = [];
    const accRaw = get(r, 'channel_account');
    const accountId = resolveAccount(accRaw, ctx);
    if (!accountId) errs.push({ row, field: 'channel_account', message: isEmpty(accRaw) ? 'channel account is required' : `unknown or ambiguous channel account "${accRaw}"` });
    const cs = parseSku(get(r, 'channel_sku'));
    if (!cs.value) errs.push({ row, field: 'channel_sku', message: cs.error ?? 'Channel SKU is required' });
    const ms = parseSku(get(r, 'master_sku'));
    if (!ms.value) errs.push({ row, field: 'master_sku', message: ms.error ?? 'Master SKU is required' });
    else if (!ctx.existingSkus.has(ms.value)) errs.push({ row, field: 'master_sku', message: `unknown master SKU "${ms.value}"` });
    const rec: ListingRecord = { accountId: accountId!, channelSku: cs.value!, masterSku: ms.value! };
    for (const k of ['units_per_listing', 'buffer', 'max_qty'] as const) {
      const p = parseInteger(get(r, k), { min: k === 'units_per_listing' ? 1 : 0 });
      if (p.error) errs.push({ row, field: k, message: p.error });
      else if (p.value !== undefined) rec[k] = p.value;
    }
    if (accountId && cs.value) {
      const key = `${accountId}|${cs.value}`;
      if (seen.has(key)) errs.push({ row, field: 'channel_sku', message: `duplicate channel SKU in file (also on row ${seen.get(key)})` });
      seen.set(key, row);
    }
    if (errs.length) return void errors.push(...errs);
    records.push(rec);
  });
  return finish(rows.length, records, errors);
}

// ─────────────── opening stock / stock count ───────────────

export interface StockCountRecord {
  sku: string;
  qty: number;
  location?: string;
}

const STOCK_FIELDS: ImportField[] = [
  { key: 'sku', label: 'Master SKU', required: true, aliases: ['sku', 'mastersku', 'skucode', 'itemcode', 'productcode'] },
  { key: 'qty', label: 'Counted quantity', required: true, help: 'The quantity on the shelf now. Stock is set to this number (not added).', aliases: ['qty', 'quantity', 'stock', 'onhand', 'count', 'counted', 'inventory', 'available', 'closingstock'] },
  { key: 'location', label: 'Location (name or code)', help: 'Empty = the main warehouse', aliases: ['location', 'warehouse', 'facility'] },
];

export function validateStockCount(rows: RawRow[], mapping: Mapping, ctx: ImportContext): ValidationResult<StockCountRecord> {
  const errors: RowError[] = [];
  const records: StockCountRecord[] = [];
  const seen = new Map<string, number>();
  const get = (r: RawRow, k: string) => (mapping[k] ? r[mapping[k]] : undefined);
  rows.forEach((r, i) => {
    const row = i + 2;
    if (Object.values(r).every(isEmpty)) return;
    const errs: RowError[] = [];
    const sku = parseMasterSku(get(r, 'sku'));
    if (!sku.value) errs.push({ row, field: 'sku', message: sku.error ?? 'Master SKU is required' });
    else if (!ctx.existingSkus.has(sku.value)) errs.push({ row, field: 'sku', message: `unknown master SKU "${sku.value}"` });
    const qty = parseInteger(get(r, 'qty'), { min: 0 });
    if (qty.error || qty.value === undefined) errs.push({ row, field: 'qty', message: qty.error ?? 'Counted quantity is required' });
    const loc = parseText(get(r, 'location'), 100);
    if (loc.error) errs.push({ row, field: 'location', message: loc.error });
    if (sku.value) {
      const k = `${sku.value}|${(loc.value ?? '').toLowerCase()}`;
      if (seen.has(k)) errs.push({ row, field: 'sku', message: `duplicate SKU in file (also on row ${seen.get(k)})` });
      seen.set(k, row);
    }
    if (errs.length) return void errors.push(...errs);
    records.push({ sku: sku.value!, qty: qty.value!, location: loc.value || undefined });
  });
  const res = finish(rows.length, records, errors);
  res.stats.update = records.length;
  res.stats.create = 0;
  return res;
}

// ─────────────── registry ───────────────

export interface TargetDef {
  id: TargetId;
  label: string;
  description: string;
  fields(ctx: ImportContext): ImportField[];
}

export const TARGETS: Record<TargetId, TargetDef> = {
  master_skus: {
    id: 'master_skus',
    label: 'Master SKUs (Stockroom sheet)',
    description: 'Create or update master SKUs. Optionally map channel SKU columns (one column per channel account) and a kit-components column, so the whole Stockroom sheet imports in one go. Empty cells leave existing values unchanged.',
    fields: masterSkuFields,
  },
  kit_components: {
    id: 'kit_components',
    label: 'Kit / BOM components',
    description: 'One row per component: kit SKU, component SKU, quantity. Replaces the component list of every kit in the file.',
    fields: () => KIT_FIELDS,
  },
  channel_listings: {
    id: 'channel_listings',
    label: 'Channel SKU mapping',
    description: 'One row per channel listing: channel account, channel SKU, master SKU (+ optional units per listing, buffer, max qty).',
    fields: () => LISTING_FIELDS,
  },
  opening_stock: {
    id: 'opening_stock',
    label: 'Stock count (opening stock)',
    description: 'One row per master SKU: the quantity counted on the shelf. Each SKU is set to that number (the difference is booked as a stock adjustment). Kits/packs are skipped: count their components.',
    fields: () => STOCK_FIELDS,
  },
};

export function validate(target: TargetId, rows: RawRow[], mapping: Mapping, ctx: ImportContext): ValidationResult<unknown> {
  switch (target) {
    case 'master_skus':
      return validateMasterSkus(rows, mapping, ctx);
    case 'kit_components':
      return validateKits(rows, mapping, ctx);
    case 'channel_listings':
      return validateListings(rows, mapping, ctx);
    case 'opening_stock':
      return validateStockCount(rows, mapping, ctx);
  }
}

/** Unit named in a header such as "Length (mm)" or "Weight (kg)" → multiplier to the stored unit. */
export function unitFactor(header: string | undefined, units: Record<string, number>): number {
  const m = header?.toLowerCase().match(/\(\s*([a-z]+)\s*\)|\b(mm|cm|kg|gms?|g|m)\s*$/);
  const u = m?.[1] ?? m?.[2];
  return (u && units[u]) || 1;
}

/** Suggest a mapping from file headers using field aliases. */
export function suggestMapping(headers: string[], fields: ImportField[]): Mapping {
  const out: Mapping = {};
  const used = new Set<string>();
  for (const f of fields) {
    const candidates = [norm(f.key), norm(f.label), ...(f.aliases ?? [])];
    const h = headers.find((h) => !used.has(h) && candidates.includes(norm(h)));
    if (h) {
      out[f.key] = h;
      used.add(h);
    }
  }
  return out;
}

export function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function finish<R>(total: number, records: R[], errors: RowError[]): ValidationResult<R> {
  const flag = (r: R) => (r as { isNew?: boolean }).isNew;
  const create = records.filter((r) => flag(r) === true).length;
  const update = records.filter((r) => flag(r) === false).length;
  const errorRows = new Set(errors.map((e) => e.row)).size;
  return {
    records,
    errors,
    stats: { total, valid: records.length, create, update, skipped: total - records.length - errorRows },
  };
}
