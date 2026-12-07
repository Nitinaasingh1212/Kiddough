// Cell value parsers for the generic import. Every parser takes a raw cell (string | number | boolean | null)
// and returns { value } or { error }. Empty cells return { value: undefined } ("not provided").

export type Cell = string | number | boolean | null | undefined;
export type Parsed<T> = { value: T | undefined; error?: undefined } | { value?: undefined; error: string };

export function isEmpty(c: Cell): boolean {
  return c === null || c === undefined || (typeof c === 'string' && c.trim() === '');
}

export function parseText(c: Cell, maxLen = 500): Parsed<string> {
  if (isEmpty(c)) return { value: undefined };
  const s = String(c).trim();
  if (s.length > maxLen) return { error: `longer than ${maxLen} characters` };
  return { value: s };
}

/** SKUs: trimmed, internal whitespace collapsed, case preserved (channel SKUs are case-sensitive on some platforms). */
export function parseSku(c: Cell): Parsed<string> {
  if (isEmpty(c)) return { value: undefined };
  // Spreadsheet exports sometimes turn numeric SKUs into "12345.0"
  let s = typeof c === 'number' ? String(c) : String(c).trim();
  s = s.replace(/\s+/g, ' ');
  if (s.length > 100) return { error: 'SKU longer than 100 characters' };
  return { value: s };
}

/** Master SKU code (Decision 7): no spaces; letters, digits and only - _ / . */
export function parseMasterSku(c: Cell): Parsed<string> {
  if (isEmpty(c)) return { value: undefined };
  const s = typeof c === 'number' ? String(c) : String(c).trim();
  if (/\s/.test(s)) return { error: 'Spaces not allowed in SKU' };
  if (!/^[A-Za-z0-9_/.-]+$/.test(s)) return { error: 'SKU may contain only letters, digits and - _ / .' };
  if (s.length > 100) return { error: 'SKU longer than 100 characters' };
  return { value: s };
}

export function parseInteger(c: Cell, opts: { min?: number } = {}): Parsed<number> {
  if (isEmpty(c)) return { value: undefined };
  const s = String(c).trim().replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return { error: `"${c}" is not a whole number` };
  if (opts.min !== undefined && n < opts.min) return { error: `must be at least ${opts.min}` };
  return { value: n };
}

export function parseDecimal(c: Cell, opts: { min?: number; max?: number } = {}): Parsed<number> {
  if (isEmpty(c)) return { value: undefined };
  const s = String(c).trim().replace(/,/g, '').replace(/%$/, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return { error: `"${c}" is not a number` };
  if (opts.min !== undefined && n < opts.min) return { error: `must be at least ${opts.min}` };
  if (opts.max !== undefined && n > opts.max) return { error: `must be at most ${opts.max}` };
  return { value: n };
}

/** Rupees (e.g. "₹1,234.50", "1234.5") → integer paise. */
export function parseRupeesToPaise(c: Cell): Parsed<number> {
  if (isEmpty(c)) return { value: undefined };
  const s = String(c).trim().replace(/[₹,\s]|^Rs\.?/gi, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return { error: `"${c}" is not a rupee amount` };
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const paise = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return { value: s.startsWith('-') ? -paise : paise };
}

const TRUE = new Set(['1', 'y', 'yes', 'true', 't', 'on', 'active', 'haan', 'ha']);
const FALSE = new Set(['0', 'n', 'no', 'false', 'f', 'off', 'inactive', 'nahi']);

export function parseBool(c: Cell): Parsed<boolean> {
  if (isEmpty(c)) return { value: undefined };
  if (typeof c === 'boolean') return { value: c };
  const s = String(c).trim().toLowerCase();
  if (TRUE.has(s)) return { value: true };
  if (FALSE.has(s)) return { value: false };
  return { error: `"${c}" is not yes/no` };
}

export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];

/**
 * Parse a kit component list written in one cell.
 * Accepts e.g. "LOCK-WHITE-LOOSE x10", "LOCK-W x4 + LOCK-G x4", "4 x LOCK-W; 4 x LOCK-G", "LOCK-W*4, LOCK-G:4", "LOCK-W".
 */
export function parseComponents(c: Cell): Parsed<{ sku: string; qty: number }[]> {
  if (isEmpty(c)) return { value: undefined };
  const parts = String(c).split(/[;+|\n]|,(?![^(]*\))/).map((p) => p.trim()).filter(Boolean);
  const out = new Map<string, number>();
  for (const p of parts) {
    // "SKU x4" / "SKU × 4" / "SKU*4" / "SKU:4" (a plain "x" needs a space before it, so "BOX10" stays a SKU)
    let m = p.match(/^(.+?)(?:\s+[x×]\s*|\s*[×*:]\s*)(\d+)$/i);
    let sku: string;
    let qty: number;
    if (m) {
      sku = m[1].trim();
      qty = Number(m[2]);
    } else if ((m = p.match(/^(\d+)\s*(?:[x×*]\s*|\s+)(.+)$/i))) {
      // "4 x SKU" / "4×SKU" / "4 SKU"
      qty = Number(m[1]);
      sku = m[2].trim();
    } else {
      sku = p;
      qty = 1;
    }
    if (!sku) return { error: `cannot read component "${p}"` };
    if (!(qty > 0)) return { error: `quantity for "${sku}" must be positive` };
    out.set(sku, (out.get(sku) ?? 0) + qty);
  }
  return { value: [...out].map(([sku, qty]) => ({ sku, qty })) };
}
