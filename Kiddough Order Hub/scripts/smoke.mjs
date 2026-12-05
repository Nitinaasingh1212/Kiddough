// Phase 1 acceptance smoke test against a running dev server.
// Usage: node scripts/smoke.mjs [baseUrl] [setupToken]
// Creates the first admin "Smoke Admin" (PIN 1234) on an EMPTY local database, or logs in as it.

const BASE = process.argv[2] ?? 'http://localhost:5173';
const SETUP_TOKEN = process.argv[3] ?? 'dev-setup';
const results = [];

function jar() {
  let cookie = '';
  return async (path, { method, body, raw, contentType } = {}) => {
    const headers = { 'x-oh-client': '1' };
    if (cookie) headers.cookie = cookie;
    let payload;
    if (raw !== undefined) (payload = raw), (headers['content-type'] = contentType ?? 'application/octet-stream');
    else if (body !== undefined) (payload = JSON.stringify(body)), (headers['content-type'] = 'application/json');
    const res = await fetch(BASE + path, { method: method ?? (payload !== undefined ? 'POST' : 'GET'), headers, body: payload, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].startsWith('oh_session=;') ? '' : sc.split(';')[0];
    const ct = res.headers.get('content-type') ?? '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  };
}

function check(name, cond, info) {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && info !== undefined ? `\n      → ${JSON.stringify(info).slice(0, 400)}` : ''}`);
}

const admin = jar();
const packer = jar();

// ── Auth ──
const st = await admin('/api/auth/setup-status');
check('setup-status responds', st.status === 200, st);
if (st.data.needsSetup) {
  const bad = await admin('/api/auth/setup', { body: { setupToken: 'wrong', name: 'Smoke Admin', pin: '1234' } });
  check('setup rejects a wrong setup token', bad.status === 403, bad);
  const s = await admin('/api/auth/setup', { body: { setupToken: SETUP_TOKEN, name: 'Smoke Admin', pin: '1234' } });
  check('first admin created via setup token', s.status === 200, s);
  const again = await jar()('/api/auth/setup', { body: { setupToken: SETUP_TOKEN, name: 'Second', pin: '1234' } });
  check('setup cannot run twice', again.status === 403, again);
} else {
  const l = await admin('/api/auth/login', { body: { name: 'smoke admin', pin: '1234' } });
  check('admin login (case-insensitive name)', l.status === 200, l);
}
const me = await admin('/api/auth/me');
check('me returns admin with * permission', me.data.user?.role === 'admin' && me.data.user.permissions.includes('*'), me);
const noHeader = await fetch(BASE + '/api/auth/logout', { method: 'POST' });
check('state-changing call without x-oh-client header is rejected (CSRF)', noHeader.status === 403);
const anon = await jar()('/api/catalog/skus');
check('API requires a session', anon.status === 401, anon);

// ── Users & roles ──
const pname = `Packer ${Date.now() % 100000}`;
const cu = await admin('/api/users', { body: { name: pname, role: 'packer', pin: '4321' } });
check('admin creates a packer user', cu.status === 201, cu);
const badPin = await admin('/api/users', { body: { name: 'X Y', role: 'packer', pin: '12' } });
check('PIN must be 4-6 digits', badPin.status === 400, badPin);
const pl = await packer('/api/auth/login', { body: { name: pname, pin: '4321' } });
check('packer logs in', pl.status === 200, pl);
const pu = await packer('/api/users');
check('packer cannot open Users (server-side permission)', pu.status === 403, pu);
const pc = await packer('/api/catalog/skus');
check('packer can read catalog', pc.status === 200, pc);
const pe = await packer('/api/catalog/skus', { body: { sku: 'X', name: 'X' } });
check('packer cannot create SKUs', pe.status === 403, pe);
const victim = jar();
let lastStatus = 0;
for (let i = 0; i < 5; i++) lastStatus = (await victim('/api/auth/login', { body: { name: pname, pin: '0000' } })).status;
check('5 wrong PINs lock the account (423)', lastStatus === 423, lastStatus);
const lockedTry = await victim('/api/auth/login', { body: { name: pname, pin: '4321' } });
check('locked account rejects even the right PIN', lockedTry.status === 423, lockedTry);
const ulist = await admin('/api/users');
const pid = ulist.data.users.find((u) => u.name === pname)?.id;
const unlock = await admin(`/api/users/${pid}`, { method: 'PATCH', body: { unlock: true } });
check('admin unlocks the user', unlock.status === 200, unlock);
const relog = await victim('/api/auth/login', { body: { name: pname, pin: '4321' } });
check('unlocked user can log in again', relog.status === 200, relog);

// ── Settings ──
const sg = await admin('/api/settings');
check('settings load with defaults', sg.data.values?.['company.state'] === 'Uttar Pradesh', sg.data.values);
const sp = await admin('/api/settings', { method: 'PUT', body: { 'company.gstin': '09ABCDE1234F1Z5', 'privacy.pii_retention_days': 30 } });
check('admin saves settings', sp.status === 200, sp);
const spBad = await admin('/api/settings', { method: 'PUT', body: { 'ops.working_hours_start': '9am' } });
check('invalid setting value rejected', spBad.status === 400, spBad);
const spPacker = await packer('/api/settings', { method: 'PUT', body: { 'company.gstin': 'x' } });
check('packer cannot change settings', spPacker.status === 403, spPacker);

// ── Channel accounts ──
const plats = await admin('/api/integrations/platforms');
check('5 platforms offered in the wizard', plats.data.platforms?.length === 5, plats.data);
const suffix = Date.now() % 100000;
const fk = await admin('/api/integrations/accounts', { body: { platform: 'flipkart', tier: 'api', display_name: `Flipkart ${suffix}`, settings: { sandbox: true } } });
check('add Flipkart (API tier) account', fk.status === 201, fk);
const ms = await admin('/api/integrations/accounts', { body: { platform: 'meesho', tier: 'import', display_name: `Meesho ${suffix}` } });
check('add Meesho (import tier) account', ms.status === 201, ms);
const msApi = await admin('/api/integrations/accounts', { body: { platform: 'meesho', tier: 'api', display_name: `Meesho API ${suffix}` } });
check('Meesho API tier refused until partner docs exist', msApi.status === 400, msApi);
const acc = await admin(`/api/integrations/accounts/${fk.data.id}`);
check('new account starts in dry run', acc.data.account?.dry_run === 1, acc.data.account);
check('credentials are never returned (only set/not set)', JSON.stringify(acc.data).includes('"set":false') && !JSON.stringify(acc.data).includes('APP_SECRET":"'), acc.data.account?.credentials);
const tMs = await admin(`/api/integrations/accounts/${ms.data.id}/test`, { body: {} });
check('Test connection: import tier is healthy', tMs.data.health?.status === 'healthy', tMs.data);
const tFk = await admin(`/api/integrations/accounts/${fk.data.id}/test`, { body: {} });
check('Test connection: Flipkart without credentials → not_configured', tFk.data.health?.status === 'not_configured', tFk.data);
const live = await admin(`/api/integrations/accounts/${fk.data.id}`, { method: 'PATCH', body: { dry_run: false, confirm: 'nope' } });
check('dry run cannot be switched off without typed confirmation + healthy check', live.status === 400, live);

// ── Imports: Stockroom sheet (master SKUs + kits + channel SKU column) ──
const rows = [
  { SKU: `T${suffix}-W-LOOSE`, Name: 'Lock white loose', HSN: '39269099', 'GST %': '18', Cost: '9.50' },
  { SKU: `T${suffix}-G-LOOSE`, Name: 'Lock grey loose', HSN: '39269099', 'GST %': '18' },
  { SKU: `T${suffix}-W-P10`, Name: 'White locks pack of 10', HSN: '39269099', 'GST %': '18', Components: `T${suffix}-W-LOOSE x10`, 'FK SKU': `FK-${suffix}-WP10` },
  { SKU: `T${suffix}-MIX8`, Name: '4 white + 4 grey', 'GST %': '18', Components: `T${suffix}-W-LOOSE x4 + T${suffix}-G-LOOSE x4` },
  { SKU: `T${suffix}-BAD`, Name: '', 'GST %': '17' },
];
const mapping = { sku: 'SKU', name: 'Name', hsn: 'HSN', gst_rate: 'GST %', avg_cost: 'Cost', components: 'Components', [`channel_sku:${fk.data.id}`]: 'FK SKU' };
const pv = await admin('/api/import/preview', { body: { target: 'master_skus', mapping, rows } });
check('import preview: 4 valid, 1 row with errors', pv.data.stats?.valid === 4 && pv.data.errors?.some((e) => e.row === 6), pv.data);
const cmBlocked = await admin('/api/import/commit', { body: { target: 'master_skus', source: 'smoke', mapping, rows } });
check('commit blocked when errors and not "valid rows only"', cmBlocked.status === 422, cmBlocked);
const up = await admin('/api/import/upload?filename=smoke.csv', { raw: 'SKU,Name\n', contentType: 'text/csv' });
check('original file stored in R2', up.status === 200 && up.data.r2Key, up);
const cm = await admin('/api/import/commit', { body: { target: 'master_skus', source: 'smoke', mapping, rows, allowErrors: true, fileName: 'smoke.csv', r2Key: up.data.r2Key } });
check('import commit: 4 created, 2 kits, 1 channel mapping', cm.data.created === 4 && cm.data.kits === 2 && cm.data.listings === 1, cm.data);
const sug = await admin('/api/import/suggest', { body: { target: 'master_skus', source: 'smoke', headers: Object.keys(rows[2]) } });
check('mapping is remembered per source', sug.data.from === 'saved' && sug.data.mapping.components === 'Components', sug.data);
const recommit = await admin('/api/import/commit', { body: { target: 'master_skus', source: 'smoke', mapping, rows: rows.slice(0, 4) } });
check('re-import is idempotent (updates, no duplicates)', recommit.data.created === 0 && recommit.data.updated === 4, recommit.data);

// ── Catalog: SKUs and kits visible ──
const list = await admin(`/api/catalog/skus?q=T${suffix}`);
check('master SKUs listed', list.data.total === 4, list.data);
const kit = await admin(`/api/catalog/sku?sku=${encodeURIComponent(`T${suffix}-MIX8`)}`);
check('mixed pack shows its 2 components', kit.data.components?.length === 2 && kit.data.sku.is_kit === 1, kit.data);
const p10 = await admin(`/api/catalog/sku?sku=${encodeURIComponent(`T${suffix}-W-P10`)}`);
check('pack of 10: 10 loose pieces + Flipkart mapping', p10.data.components?.[0]?.qty === 10 && p10.data.listings?.length === 1, p10.data);
check('cost stored as paise', (await admin(`/api/catalog/sku?sku=${encodeURIComponent(`T${suffix}-W-LOOSE`)}`)).data.sku.avg_cost_paise === 950);
const cyc = await admin(`/api/catalog/sku/components?sku=${encodeURIComponent(`T${suffix}-W-LOOSE`)}`, { method: 'PUT', body: { components: [{ sku: `T${suffix}-W-P10`, qty: 1 }] } });
check('circular kit rejected', cyc.status === 400, cyc);
const kimp = await admin('/api/import/commit', { body: { target: 'kit_components', source: 'smoke-kits', mapping: { kit_sku: 'Kit', component_sku: 'Comp', qty: 'Qty' }, rows: [{ Kit: `T${suffix}-MIX8`, Comp: `T${suffix}-W-LOOSE`, Qty: '5' }, { Kit: `T${suffix}-MIX8`, Comp: `T${suffix}-G-LOOSE`, Qty: '3' }] } });
check('kit components import (long format)', kimp.data.kits === 1, kimp.data);
const limp = await admin('/api/import/commit', { body: { target: 'channel_listings', source: 'smoke-map', mapping: { channel_account: `=${ms.data.id}`, channel_sku: 'Meesho SKU', master_sku: 'SKU', units_per_listing: 'Units' }, rows: [{ 'Meesho SKU': `MS-${suffix}`, SKU: `T${suffix}-W-P10`, Units: '2' }] } });
check('channel SKU mapping import with fixed account', limp.data.listings === 1, limp.data);
const exp = await admin('/api/catalog/export.csv');
check('catalog CSV export', exp.status === 200 && String(exp.data).includes(`T${suffix}-MIX8`), exp.status);

// ── Banners, dashboard, audit ──
const ban = await admin('/api/alerts/banners');
check('banners endpoint', ban.status === 200 && Array.isArray(ban.data.banners), ban);
const dash = await admin('/api/dashboard');
check('dashboard', dash.status === 200 && dash.data.catalog.skus >= 4, dash);
const aud = await admin('/api/audit?limit=200');
const actions = new Set(aud.data.rows.map((r) => r.action));
check('audit log records logins, imports, integration checks, user changes', ['auth.login', 'import.commit', 'integration.health_check', 'user.update', 'auth.locked'].every((a) => actions.has(a)), [...actions]);
const pAud = await packer('/api/audit');
check('packer cannot read audit log', pAud.status === 403, pAud);
const lo = await packer('/api/auth/logout', { body: {} });
const after = await packer('/api/auth/me');
check('logout ends the session', lo.status === 200 && after.status === 401, after);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
