// The adapters' HTTP calls, against a mocked fetch: exact URLs, params, paging and cursors.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoAmazonOrders, demoFlipkartShipments } from './fixtures/demo-orders';
import { fetchAmazonOrders } from '../src/worker/integrations/amazon';
import { fetchFlipkartShipments } from '../src/worker/integrations/flipkart';
import type { AccountRow } from '../src/worker/integrations/health';
import type { Env } from '../src/worker/env';
import { createTestDb } from './d1-shim';

type Call = { url: string; method: string; body?: string; headers: Record<string, string> };
function mockFetch(handler: (c: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const c: Call = { url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? init.body : init.body ? String(init.body) : undefined, headers: (init.headers ?? {}) as Record<string, string> };
    calls.push(c);
    const r = handler(c);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

// Credentials come from Worker secrets here; the (empty) D1 is consulted first, as in production.
const env = (id: number, s: Record<string, string>) => ({ DB: createTestDb().db, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [`CH_${id}_${k}`, v])) }) as unknown as Env;

describe('Amazon searchOrders calls', () => {
  const account: AccountRow = { id: 11, platform: 'amazon', tier: 'api', display_name: 'A', enabled: 1, settings_json: '{}' };
  const e = env(11, { LWA_CLIENT_ID: 'cid', LWA_CLIENT_SECRET: 'sec', REFRESH_TOKEN: 'Atzr|r' });

  it('pages with paginationToken and moves the cursor to lastUpdatedBefore at the end', async () => {
    const orders = demoAmazonOrders();
    const calls = mockFetch((c) => {
      if (c.url.startsWith('https://api.amazon.com/auth/o2/token')) return { json: { access_token: 'Atza|tok', expires_in: 3600 } };
      const u = new URL(c.url);
      if (!u.searchParams.get('paginationToken')) return { json: { orders: orders.slice(0, 3), pagination: { nextToken: 'NEXT1' } } };
      return { json: { orders: orders.slice(3), lastUpdatedBefore: '2026-12-04T05:57:00Z' } };
    });
    const r = await fetchAmazonOrders(e, account, { after: '2026-11-27T00:00:00.000Z' });
    expect(r.orders).toHaveLength(5);
    expect(r.more).toBe(false);
    expect(r.next).toEqual({ after: '2026-12-04T05:57:00Z' });
    const api = calls.filter((c) => c.url.includes('sellingpartnerapi-eu.amazon.com'));
    expect(api).toHaveLength(2);
    const u1 = new URL(api[0].url);
    expect(u1.pathname).toBe('/orders/2026-01-01/orders');
    expect(u1.searchParams.get('marketplaceIds')).toBe('A21TJRUUN4KGV');
    expect(u1.searchParams.get('lastUpdatedAfter')).toBe('2026-11-27T00:00:00.000Z');
    expect(u1.searchParams.get('includedData')).toBe('FULFILLMENT,PROCEEDS,PAYMENT,PACKAGES');
    expect(u1.searchParams.get('maxResultsPerPage')).toBe('100');
    expect(u1.searchParams.has('createdAfter')).toBe(false);
    expect(Date.parse(u1.searchParams.get('lastUpdatedBefore')!)).toBeLessThan(Date.now() - 2 * 60_000);
    const u2 = new URL(api[1].url);
    expect(u2.searchParams.get('paginationToken')).toBe('NEXT1');
    expect(u2.searchParams.get('lastUpdatedBefore')).toBe(u1.searchParams.get('lastUpdatedBefore'));
    expect(api[0].headers['x-amz-access-token']).toBe('Atza|tok');
    // token fetched once and cached
    expect(calls.filter((c) => c.url.startsWith('https://api.amazon.com/auth/o2/token'))).toHaveLength(1);
  });

  it('stops after 3 pages and keeps the token for the next run', async () => {
    let n = 0;
    mockFetch((c) => (c.url.includes('/auth/o2/token') ? { json: { access_token: 'Atza|t2', expires_in: 3600 } } : { json: { orders: [], pagination: { nextToken: `T${++n}` } } }));
    const r = await fetchAmazonOrders(e, { ...account, id: 11 }, { after: '2026-11-27T00:00:00.000Z' });
    expect(r.pages).toBe(3);
    expect(r.more).toBe(true);
    expect(r.next.token).toBe('T3');
    expect(r.next.before).toBeDefined();
  });

  it('reports missing credentials without calling Amazon', async () => {
    const calls = mockFetch(() => ({ json: {} }));
    await expect(fetchAmazonOrders(env(account.id, {}), account, { after: 'x' })).rejects.toThrow(/NOT_CONFIGURED/);
    expect(calls).toHaveLength(0);
  });

  it('a refused call explains the roles', async () => {
    mockFetch((c) => (c.url.includes('/auth/o2/token') ? { json: { access_token: 'Atza|t3', expires_in: 3600 } } : { status: 403, json: { errors: [{ code: 'Unauthorized' }] } }));
    await expect(fetchAmazonOrders(env(12, { LWA_CLIENT_ID: 'c', LWA_CLIENT_SECRET: 's', REFRESH_TOKEN: 'r' }), { ...account, id: 12 }, { after: 'x' })).rejects.toThrow(/roles/);
  });
});

describe('Flipkart shipment calls', () => {
  const account: AccountRow = { id: 21, platform: 'flipkart', tier: 'api', display_name: 'F', enabled: 1, settings_json: '{}' };
  const e = env(21, { APP_ID: 'app', APP_SECRET: 'sec' });

  it('filters open shipments, follows nextPageUrl, fetches details for new + departed shipments', async () => {
    const ships = demoFlipkartShipments();
    const calls = mockFetch((c) => {
      if (c.url.includes('/oauth-service/oauth/token')) return { json: { access_token: 'fk-token', expires_in: 3600 } };
      if (c.url.endsWith('/sellers/v3/shipments/filter/') && c.method === 'POST') {
        const body = JSON.parse(c.body!);
        if (body.filter.hold) return { json: { shipments: [], hasMore: false } };
        return { json: { shipments: ships.slice(0, 2).map(({ deliveryAddress: _d, ...s }) => s), hasMore: true, nextPageUrl: '/v3/shipments/filter/?pageUrl=abc' } };
      }
      if (c.url.includes('/v3/shipments/filter/?pageUrl=abc')) return { json: { shipments: ships.slice(2, 4).map(({ deliveryAddress: _d, ...s }) => s), hasMore: false } };
      if (c.url.includes('/v3/shipments/')) {
        const ids = decodeURIComponent(c.url.split('/v3/shipments/')[1]).split(',');
        return { json: { shipments: ships.filter((s) => ids.includes(s.shipmentId)) } };
      }
      return { status: 404, json: {} };
    });
    // SHIP-1 is already known; OLD-GONE is open in our DB but no longer in Flipkart's open list.
    const r = await fetchFlipkartShipments(e, account, async (ids) => new Set(ids.filter((i) => i === 'DEMO-FK-SHIP-1')), ['DEMO-FK-SHIP-1', 'OLD-GONE']);
    expect(r.complete).toBe(true);
    const filter = calls.find((c) => c.method === 'POST')!;
    expect(filter.url).toBe('https://api.flipkart.net/sellers/v3/shipments/filter/');
    expect(JSON.parse(filter.body!)).toMatchObject({ filter: { type: 'preDispatch', states: ['APPROVED', 'PACKING_IN_PROGRESS', 'PACKED', 'FORM_FAILED', 'READY_TO_DISPATCH'] }, pagination: { pageSize: 20 } });
    expect(filter.headers.authorization).toBe('Bearer fk-token');
    const token = calls.find((c) => c.url.includes('oauth'))!;
    expect(token.url).toBe('https://api.flipkart.net/oauth-service/oauth/token?grant_type=client_credentials&scope=Seller_Api');
    expect(token.headers.authorization).toBe(`Basic ${btoa('app:sec')}`);
    const details = calls.filter((c) => c.method === 'GET' && /\/v3\/shipments\/(?!filter)/.test(c.url));
    expect(details).toHaveLength(1);
    expect(decodeURIComponent(details[0].url)).toBe('https://api.flipkart.net/sellers/v3/shipments/DEMO-FK-SHIP-2,DEMO-FK-SHIP-3A,DEMO-FK-SHIP-3B,OLD-GONE');
    expect(r.shipments.find((s) => s.shipmentId === 'DEMO-FK-SHIP-2')?.deliveryAddress?.pincode).toBe('208001');
  });

  it('uses the sandbox host when the account says so, and refuses foreign nextPageUrl hosts', async () => {
    const calls = mockFetch((c) =>
      c.url.includes('oauth') ? { json: { access_token: 'sb', expires_in: 3600 } } : { json: { shipments: [], hasMore: true, nextPageUrl: 'https://evil.example.com/x' } },
    );
    await expect(fetchFlipkartShipments(env(22, { APP_ID: 'a', APP_SECRET: 'b' }), { ...account, id: 22, settings_json: '{"sandbox":true}' }, async () => new Set(), [])).rejects.toThrow(/outside the Flipkart API host/);
    expect(calls[0].url.startsWith('https://sandbox-api.flipkart.net/')).toBe(true);
  });

  it('does not treat shipments as departed when the open list was cut short', async () => {
    let page = 0;
    mockFetch((c) =>
      c.url.includes('oauth')
        ? { json: { access_token: 'x', expires_in: 3600 } }
        : c.method === 'POST' && JSON.parse(c.body!).filter.hold
          ? { json: { shipments: [], hasMore: false } }
          : { json: { shipments: [{ shipmentId: `P${++page}`, orderItems: [] }], hasMore: true, nextPageUrl: '/v3/shipments/filter/?next' } },
    );
    const r = await fetchFlipkartShipments(env(23, { APP_ID: 'a', APP_SECRET: 'b' }), { ...account, id: 23 }, async (ids) => new Set(ids), ['OPEN-1']);
    expect(r.complete).toBe(false);
    expect(r.shipments.some((s) => s.shipmentId === 'OPEN-1')).toBe(false);
  });
});

describe('channel error text', () => {
  it('keeps only the text of an HTML error page', async () => {
    const { errText } = await import('../src/worker/integrations/http');
    const html = '<html><body><h1>503 Service Unavailable</h1>\nNo server is available to handle this request.\n</body></html>';
    expect(await errText(new Response(html, { status: 503 }))).toBe('HTTP 503: 503 Service Unavailable No server is available to handle this request.');
    expect(await errText(new Response('{"errors":[{"code":"Unauthorized"}]}', { status: 403 }))).toBe('HTTP 403: {"errors":[{"code":"Unauthorized"}]}');
  });
});

describe('Amazon connection test', () => {
  const account: AccountRow = { id: 12, platform: 'amazon', tier: 'api', display_name: 'A', enabled: 1, settings_json: '{}' };
  const creds = { LWA_CLIENT_ID: 'amzn1.application-oa2-client.x', LWA_CLIENT_SECRET: 'secret-xyz-123', REFRESH_TOKEN: 'Atzr|refresh-abc' };
  const denied = { errors: [{ code: 'Unauthorized', message: 'Access to requested resource is denied.' }] };

  it('without the Sellers API role, checks the Orders API instead and passes', async () => {
    const { checkHealth } = await import('../src/worker/integrations/health');
    const calls = mockFetch((c) => {
      if (c.url.startsWith('https://api.amazon.com/auth/o2/token')) return { json: { access_token: 'Atza|tok' } };
      if (c.url.includes('/sellers/v1/marketplaceParticipations')) return { status: 403, json: denied };
      return { json: { orders: [] } };
    });
    const h = await checkHealth(env(12, creds), account);
    expect(h.status).toBe('healthy');
    expect(h.message).toContain('Orders API');
    const orders = new URL(calls.find((c) => c.url.includes('/orders/2026-01-01/orders'))!.url);
    expect(orders.searchParams.get('marketplaceIds')).toBe('A21TJRUUN4KGV');
    expect(orders.searchParams.get('maxResultsPerPage')).toBe('1');
  });

  it('fails with the role to add when the Orders API is refused too', async () => {
    const { checkHealth } = await import('../src/worker/integrations/health');
    mockFetch((c) => (c.url.startsWith('https://api.amazon.com/auth/o2/token') ? { json: { access_token: 'Atza|tok' } } : { status: 403, json: denied }));
    const h = await checkHealth(env(12, creds), account);
    expect(h.status).toBe('unhealthy');
    expect(h.message).toContain('Inventory and Order Tracking');
  });
});
