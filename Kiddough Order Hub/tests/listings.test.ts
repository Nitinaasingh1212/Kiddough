// Amazon track A2: listings and listing issues (SP-API Listings Items searchListingsItems, mocked).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker/index';
import type { Env } from '../src/worker/env';
import { sha256Hex } from '../src/worker/lib/crypto';
import { normalizeAmazonListing, type AmzListingItem } from '../src/worker/integrations/amazon-listings';
import { storeCredentials } from '../src/worker/integrations/secrets';
import { istPeriod, suggestMaster } from '../src/worker/listings/sync';
import { createTestDb } from './d1-shim';

const MKT = 'A21TJRUUN4KGV';
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));

const item = (sku: string, extra: Partial<AmzListingItem> = {}): AmzListingItem => ({
  sku,
  summaries: [{ marketplaceId: MKT, asin: `B0${sku.replace(/\W/g, '').slice(-8).padStart(8, '0')}`, productType: 'BABY_PRODUCT', status: ['BUYABLE', 'DISCOVERABLE'], itemName: `Item ${sku}`, lastUpdatedDate: '2026-12-01T10:00:00Z', mainImage: { link: 'https://m.media-amazon.com/x.jpg' } }],
  offers: [{ marketplaceId: MKT, offerType: 'B2C', price: { currencyCode: 'INR', amount: '1299.00' } }],
  fulfillmentAvailability: [{ fulfillmentChannelCode: 'DEFAULT', quantity: 12 }],
  ...extra,
});

describe('normalizeAmazonListing', () => {
  it('reads summary, B2C price, stock and issues for Amazon.in only', () => {
    const n = normalizeAmazonListing(
      item('KDO-BDR-0001', {
        offers: [{ marketplaceId: MKT, offerType: 'B2B', price: { amount: '999' } }, { marketplaceId: MKT, offerType: 'B2C', price: { currencyCode: 'INR', amount: '1,299.50' } }],
        issues: [
          { code: '90220', message: 'Missing brand', severity: 'ERROR', categories: ['MISSING_ATTRIBUTE'], attributeNames: ['brand'], enforcements: { actions: [{ action: 'LISTING_SUPPRESSED' }] }, marketplaceIds: [MKT] },
          { code: '1', message: 'Other marketplace', severity: 'ERROR', categories: [], marketplaceIds: ['A1F83G8C2ARO7P'] },
          { code: '2', message: 'Image too small', severity: 'WARNING', categories: ['INVALID_IMAGE'] },
        ],
      }),
    );
    expect(n).toMatchObject({ channelSku: 'KDO-BDR-0001', title: 'Item KDO-BDR-0001', status: 'BUYABLE,DISCOVERABLE', pricePaise: 129950, quantity: 12, fulfillmentChannel: 'DEFAULT', suppressed: true, channelUpdatedAt: '2026-12-01T10:00:00.000Z' });
    expect(n.issues.map((i) => [i.code, i.severity, i.enforcement])).toEqual([['90220', 'ERROR', 'LISTING_SUPPRESSED'], ['2', 'WARNING', null]]);
  });
  it('handles a bare item (no summaries yet)', () => {
    expect(normalizeAmazonListing({ sku: 'X' })).toMatchObject({ channelSku: 'X', asin: null, status: '', pricePaise: null, quantity: null, suppressed: false, issues: [] });
  });
  it('suggests master SKUs by exact or loose code', () => {
    const m = new Map([['KDO-BDR-0001', 'KDO-BDR-0001'], ['~KDOBDR0001', 'KDO-BDR-0001']]);
    expect(suggestMaster('KDO-BDR-0001', m)).toEqual({ sku: 'KDO-BDR-0001', score: 1 });
    expect(suggestMaster('kdo bdr 0001', m)).toEqual({ sku: 'KDO-BDR-0001', score: 0.9 });
    expect(suggestMaster('OTHER', m)).toBeNull();
    expect(istPeriod(new Date('2026-11-30T20:00:00Z'))).toBe('2026-12');
  });
});

describe('listings API', () => {
  let env: Env;
  let raw: ReturnType<typeof createTestDb>['raw'];
  let accountId: number;
  let pages: AmzListingItem[][];
  let status: number;
  const urls: string[] = [];

  beforeEach(async () => {
    const t = createTestDb();
    raw = t.raw;
    env = { DB: t.db, APP_ENV: 'test', PIN_PEPPER: 'pepper', SECRETS_BACKEND: 'd1', CHANNEL_SECRETS_KEY: KEY } as unknown as Env;
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    for (const [id, name, role] of [[1, 'Admin', 'admin'], [3, 'Packy', 'packer']] as const) {
      raw.prepare("INSERT INTO users (id, name, name_key, pin_hash, role) VALUES (?, ?, ?, 'x', ?)").run(id, name, name.toLowerCase(), role);
      raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(await sha256Hex(`tok-${role}`), id, now, later, now);
    }
    accountId = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier, settings_json) VALUES ('amazon', 'Amazon India', 'api', '{\"seller_id\":\"A1SELLER\"}')").run().lastInsertRowid);
    await storeCredentials(env, accountId, 'AMAZON_SPAPI', { LWA_CLIENT_ID: 'cid', LWA_CLIENT_SECRET: 'csec', REFRESH_TOKEN: 'rt' }, null);
    for (const s of ['KDO-BDR-0001', 'KDO-SGT-0001']) raw.prepare("INSERT INTO master_skus (sku, name) VALUES (?, 'x')").run(s);
    raw.prepare("INSERT INTO channel_listings (channel_account_id, channel_sku, master_sku) VALUES (?, 'AMZ-SGT-1', 'KDO-SGT-0001')").run(accountId);
    pages = [
      [item('AMZ-SGT-1'), item('KDO-BDR-0001', { issues: [{ code: '90220', message: 'Missing brand', severity: 'ERROR', categories: ['MISSING_ATTRIBUTE'], enforcements: { actions: [{ action: 'LISTING_SUPPRESSED' }] } }] })],
      [item('kdo bdr 0001', { summaries: [{ marketplaceId: MKT, productType: 'X', status: ['DISCOVERABLE'] }] })],
    ];
    status = 200;
    urls.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      if (url.startsWith('https://api.amazon.com/auth/o2/token')) return Response.json({ access_token: 'at', expires_in: 3600 });
      if (status !== 200) return new Response(JSON.stringify({ errors: [{ code: 'Unauthorized', message: 'Access to requested resource is denied.' }] }), { status, headers: { 'content-type': 'application/json' } });
      const tok = new URL(url).searchParams.get('pageToken');
      const i = tok ? Number(tok) : 0;
      return Response.json({ numberOfResults: 3, items: pages[i], pagination: i + 1 < pages.length ? { nextToken: String(i + 1) } : {} });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  async function call(method: string, path: string, body?: unknown, role = 'admin') {
    const res = await worker.fetch(
      new Request(`http://hub.test${path}`, { method, headers: { cookie: `oh_session=tok-${role}`, 'x-oh-client': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      env,
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }

  it('syncs every page, stores listings + issues + suggestions, and shows them with filters and a banner', async () => {
    const r = await call('POST', '/api/listings/sync', { accountId });
    expect(r.json).toMatchObject({ ok: true, listings: 3, issues: 1, suppressed: 1, complete: true });
    const api = urls.filter((u) => u.includes('/listings/2021-08-01/items/A1SELLER'));
    expect(api).toHaveLength(2);
    expect(new URL(api[0]).searchParams.get('includedData')).toBe('summaries,issues,offers,fulfillmentAvailability');
    expect(new URL(api[0]).searchParams.get('marketplaceIds')).toBe(MKT);

    const all = (await call('GET', '/api/listings')).json;
    expect(all.counts).toEqual({ all: 3, issues: 1, errors: 1, suppressed: 1, not_buyable: 1, unmapped: 2 });
    expect(all.listings[0]).toMatchObject({ channel_sku: 'KDO-BDR-0001', suppressed: 1, error_count: 1, suggested_master_sku: 'KDO-BDR-0001', match_score: 1, master_sku: null });
    const sgt = all.listings.find((l: { channel_sku: string }) => l.channel_sku === 'AMZ-SGT-1');
    expect(sgt).toMatchObject({ master_sku: 'KDO-SGT-0001', price_paise: 129900, quantity: 12 });
    expect(all.listings.find((l: { channel_sku: string }) => l.channel_sku === 'kdo bdr 0001')).toMatchObject({ suggested_master_sku: 'KDO-BDR-0001', match_score: 0.9 });
    expect(all.accounts[0]).toMatchObject({ id: accountId, last_result: { ok: true, listings: 3 } });
    expect(all.accounts[0].last_sync_at).toBeTruthy();

    expect((await call('GET', '/api/listings?filter=suppressed')).json.listings.map((l: { channel_sku: string }) => l.channel_sku)).toEqual(['KDO-BDR-0001']);
    expect((await call('GET', '/api/listings?filter=unmapped')).json.total).toBe(2);
    expect((await call('GET', '/api/listings?q=SGT')).json.total).toBe(1);
    const iss = (await call('GET', `/api/listings/issues?accountId=${accountId}&sku=KDO-BDR-0001`)).json.issues;
    expect(iss).toEqual([expect.objectContaining({ code: '90220', severity: 'ERROR', enforcement: 'LISTING_SUPPRESSED', categories: 'MISSING_ATTRIBUTE' })]);
    expect((await call('GET', '/api/alerts/banners')).json.banners).toContainEqual(expect.objectContaining({ kind: 'listings_suppressed', link: '/listings?filter=suppressed' }));
    expect(raw.prepare('SELECT products_on_channel, products_mapped, products_unmapped FROM channel_sync_stats').get()).toEqual({ products_on_channel: 3, products_mapped: 1, products_unmapped: 2 });

    // Next run: a listing is gone and the issue fixed → removed from the snapshot, banner gone.
    pages = [[item('AMZ-SGT-1'), item('KDO-BDR-0001')]];
    await new Promise((r) => setTimeout(r, 5));
    expect((await call('POST', '/api/listings/sync', { accountId })).json).toMatchObject({ ok: true, listings: 2, suppressed: 0 });
    expect((await call('GET', '/api/listings')).json.counts).toMatchObject({ all: 2, suppressed: 0, issues: 0 });
    expect(raw.prepare('SELECT COUNT(*) AS n FROM channel_listing_issues').get()).toEqual({ n: 0 });
    expect((await call('GET', '/api/alerts/banners')).json.banners.some((b: { kind: string }) => b.kind === 'listings_suppressed')).toBe(false);
  });

  it('a refused call (role missing) keeps the old snapshot and says which role is needed', async () => {
    await call('POST', '/api/listings/sync', { accountId });
    status = 403;
    const r = await call('POST', '/api/listings/sync', { accountId });
    expect(r.status).toBe(502);
    expect(r.json.error).toMatch(/Product Listing/);
    const after = (await call('GET', '/api/listings')).json;
    expect(after.counts.all).toBe(3);
    expect(after.accounts[0].last_result).toMatchObject({ ok: false });
  });

  it('permissions and setup errors', async () => {
    expect((await call('GET', '/api/listings', undefined, 'packer')).status).toBe(200);
    expect((await call('POST', '/api/listings/sync', { accountId }, 'packer')).status).toBe(403);
    raw.prepare("UPDATE channel_accounts SET settings_json = '{}' WHERE id = ?").run(accountId);
    expect((await call('POST', '/api/listings/sync', { accountId })).json.error).toMatch(/Seller ID/);
    expect((await call('GET', '/api/listings?filter=nope')).status).toBe(400);
  });
});
