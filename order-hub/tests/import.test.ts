import { describe, expect, it } from 'vitest';
import { parseBool, parseComponents, parseMasterSku, parseRupeesToPaise, parseSku } from '../src/worker/import/values';
import { type ImportContext, masterSkuFields, resolveAccount, suggestMapping, unitFactor, validateKits, validateListings, validateMasterSkus } from '../src/worker/import/targets';

const ctx = (skus: string[] = [], accounts: ImportContext['accounts'] = []): ImportContext => ({ existingSkus: new Set(skus), accounts });

describe('value parsers', () => {
  it('rupees → paise', () => {
    expect(parseRupeesToPaise('₹1,234.50').value).toBe(123450);
    expect(parseRupeesToPaise('9.5').value).toBe(950);
    expect(parseRupeesToPaise('Rs. 10').value).toBe(1000);
    expect(parseRupeesToPaise('').value).toBeUndefined();
    expect(parseRupeesToPaise('12.345').error).toBeTruthy();
    expect(parseRupeesToPaise('abc').error).toBeTruthy();
  });
  it('booleans incl. Hinglish', () => {
    expect(parseBool('Yes').value).toBe(true);
    expect(parseBool('haan').value).toBe(true);
    expect(parseBool('0').value).toBe(false);
    expect(parseBool('maybe').error).toBeTruthy();
  });
  it('SKU whitespace collapsed, case kept', () => {
    expect(parseSku('  Lock  White ').value).toBe('Lock White');
  });
  it('kit component cells', () => {
    expect(parseComponents('LOCK-W x10').value).toEqual([{ sku: 'LOCK-W', qty: 10 }]);
    expect(parseComponents('LOCK-W x4 + LOCK-G x4').value).toEqual([{ sku: 'LOCK-W', qty: 4 }, { sku: 'LOCK-G', qty: 4 }]);
    expect(parseComponents('4 x LOCK-W; 4×LOCK-G').value).toEqual([{ sku: 'LOCK-W', qty: 4 }, { sku: 'LOCK-G', qty: 4 }]);
    expect(parseComponents('LOCK-W*2, LOCK-W:3').value).toEqual([{ sku: 'LOCK-W', qty: 5 }]);
    expect(parseComponents('BOX10').value).toEqual([{ sku: 'BOX10', qty: 1 }]);
    expect(parseComponents('').value).toBeUndefined();
  });
});

describe('master SKU validation', () => {
  const map = { sku: 'SKU', name: 'Name', gst_rate: 'GST', components: 'Comp', hsn: 'HSN', 'channel_sku:1': 'AMZ' };
  const accounts = [{ id: 1, platform: 'amazon', display_name: 'Amazon' }];
  it('new SKUs need a name; existing ones do not', () => {
    const r = validateMasterSkus([{ SKU: 'A' }, { SKU: 'B' }], map, ctx(['B']));
    expect(r.records.map((x) => x.sku)).toEqual(['B']);
    expect(r.errors[0]).toMatchObject({ row: 2, field: 'name' });
    expect(r.stats.update).toBe(1);
  });
  it('rejects odd GST, bad HSN, duplicates, unknown components, self-kits', () => {
    const r = validateMasterSkus(
      [
        { SKU: 'A', Name: 'a', GST: '17' },
        { SKU: 'B', Name: 'b', HSN: '12' },
        { SKU: 'C', Name: 'c' },
        { SKU: 'C', Name: 'c again' },
        { SKU: 'D', Name: 'd', Comp: 'ZZZ x2' },
        { SKU: 'E', Name: 'e', Comp: 'E x2' },
      ],
      map,
      ctx(),
    );
    expect(r.records.map((x) => x.sku)).toEqual(['C']);
    expect(r.errors.map((e) => e.field)).toEqual(['gst_rate', 'hsn', 'sku', 'components', 'components']);
  });
  it('components may reference SKUs created by the same file; channel SKUs collected', () => {
    const r = validateMasterSkus([{ SKU: 'P10', Name: 'pack', Comp: 'LOOSE x10', AMZ: 'AMZ-1, AMZ-2' }, { SKU: 'LOOSE', Name: 'loose' }], map, ctx([], accounts));
    expect(r.errors).toEqual([]);
    expect(r.records[0].components).toEqual([{ sku: 'LOOSE', qty: 10 }]);
    expect(r.records[0].channelSkus).toEqual([{ accountId: 1, channelSku: 'AMZ-1' }, { accountId: 1, channelSku: 'AMZ-2' }]);
  });
  it('same channel SKU on two rows is an error', () => {
    const r = validateMasterSkus([{ SKU: 'A', Name: 'a', AMZ: 'X' }, { SKU: 'B', Name: 'b', AMZ: 'X' }], map, ctx([], accounts));
    expect(r.errors).toHaveLength(1);
  });
  it('blank lines skipped', () => {
    const r = validateMasterSkus([{ SKU: '', Name: '' }, { SKU: 'A', Name: 'a' }], map, ctx());
    expect(r.stats).toMatchObject({ total: 2, valid: 1, skipped: 1 });
  });
});

describe('kits and listings', () => {
  it('kit rows merge per kit', () => {
    const r = validateKits([{ k: 'K', c: 'A', q: '2' }, { k: 'K', c: 'B', q: '3' }, { k: 'K', c: 'A', q: '1' }], { kit_sku: 'k', component_sku: 'c', qty: 'q' }, ctx(['K', 'A', 'B']));
    expect(r.records).toEqual([{ kitSku: 'K', components: [{ sku: 'A', qty: 3 }, { sku: 'B', qty: 3 }] }]);
  });
  it('kit rows need known SKUs and qty ≥ 1', () => {
    const r = validateKits([{ k: 'K', c: 'X', q: '0' }], { kit_sku: 'k', component_sku: 'c', qty: 'q' }, ctx(['K']));
    expect(r.records).toEqual([]);
    expect(r.errors.map((e) => e.field)).toEqual(['component_sku', 'qty']);
  });
  const accounts = [
    { id: 1, platform: 'amazon', display_name: 'Amazon KD' },
    { id: 2, platform: 'flipkart', display_name: 'Flipkart A' },
    { id: 3, platform: 'flipkart', display_name: 'Flipkart B' },
  ];
  it('account resolution by id, name or unique platform', () => {
    const c = ctx([], accounts);
    expect(resolveAccount('2', c)).toBe(2);
    expect(resolveAccount('amazon kd', c)).toBe(1);
    expect(resolveAccount('Amazon', c)).toBe(1);
    expect(resolveAccount('flipkart', c)).toBeUndefined(); // ambiguous
  });
  it('fixed account via "=" mapping', () => {
    const r = validateListings([{ cs: 'FK1', ms: 'A', u: '2' }], { channel_account: '=3', channel_sku: 'cs', master_sku: 'ms', units_per_listing: 'u' }, ctx(['A'], accounts));
    expect(r.records).toEqual([{ accountId: 3, channelSku: 'FK1', masterSku: 'A', units_per_listing: 2 }]);
  });
});

describe('Unicommerce item master sheet', () => {
  const headers = ['Category Code*', 'Catalog Category Code', 'Product Code*', 'Name*', 'Length (mm)', 'Width (mm)', 'height (mm)', 'Weight (gms)', 'HSN Code', 'ean', 'Cost Price', 'Component Product Code', 'Enabled'];
  const fields = masterSkuFields({ existingSkus: new Set(), accounts: [] });
  const map = suggestMapping(headers, fields);
  it('maps Product Code to the master SKU, never Category Code', () => {
    expect(map).toMatchObject({ sku: 'Product Code*', name: 'Name*', length_cm: 'Length (mm)', breadth_cm: 'Width (mm)', height_cm: 'height (mm)', weight_g: 'Weight (gms)', hsn: 'HSN Code', barcode: 'ean', avg_cost: 'Cost Price', active: 'Enabled' });
    expect(Object.values(map)).not.toContain('Category Code*');
  });
  it('converts mm to cm, keeps grams, ignores 0 dimensions and rejects the instruction row', () => {
    const r = validateMasterSkus(
      [
        { 'Category Code*': 'DEFAULT', 'Product Code*': 'sku code: space not allowed, 4 special chars allowed (- _ / .)', 'Name*': 'code: space not allowed' },
        { 'Category Code*': 'DEFAULT', 'Product Code*': 'KDO-BDR-0001', 'Name*': 'Kiddough Bed Railing', 'Length (mm)': '780', 'Width (mm)': '190', 'height (mm)': '0', 'Weight (gms)': '9600' },
        { 'Category Code*': 'DEFAULT', 'Product Code*': 'KDO-SGT-0001', 'Name*': 'Kiddough Baby Safety Gate', 'Length (mm)': '810', 'Width (mm)': '760', 'height (mm)': '70', 'Weight (gms)': '4900' },
        { 'Category Code*': 'DEFAULT', 'Product Code*': '' },
      ],
      map,
      ctx(),
    );
    expect(r.errors.map((e) => [e.row, e.message])).toEqual([[2, 'Spaces not allowed in SKU'], [5, 'Master SKU is required']]);
    expect(r.records.map((x) => [x.sku, x.fields])).toEqual([
      ['KDO-BDR-0001', { name: 'Kiddough Bed Railing', length_cm: 78, breadth_cm: 19, weight_g: 9600 }],
      ['KDO-SGT-0001', { name: 'Kiddough Baby Safety Gate', length_cm: 81, breadth_cm: 76, height_cm: 7, weight_g: 4900 }],
    ]);
  });
  it('master SKU rule (Decision 7) and units in headers', () => {
    expect(parseMasterSku('ABC 123').error).toBe('Spaces not allowed in SKU');
    expect(parseMasterSku('AB#1').error).toMatch(/only letters/);
    expect(parseMasterSku('A-b_c/1.2').value).toBe('A-b_c/1.2');
    expect(unitFactor('Weight (kg)', { kg: 1000 })).toBe(1000);
    expect(unitFactor('Length (mm)', { mm: 0.1 })).toBe(0.1);
    expect(unitFactor('Length', { mm: 0.1 })).toBe(1);
  });
});

describe('mapping suggestions', () => {
  it('maps common header names', () => {
    const m = suggestMapping(['Seller SKU', 'Master SKU', 'Qty'], [
      { key: 'channel_sku', label: 'Channel SKU', aliases: ['sellersku'] },
      { key: 'master_sku', label: 'Master SKU', aliases: ['mastersku'] },
    ]);
    expect(m).toEqual({ channel_sku: 'Seller SKU', master_sku: 'Master SKU' });
  });
});
