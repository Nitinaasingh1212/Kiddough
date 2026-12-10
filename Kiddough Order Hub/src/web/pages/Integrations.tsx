import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, fmtDateTime } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Field, HealthBadge, Input, Modal, PageHeader, Spinner, Toggle, cx } from '../components/ui';
import { PLATFORMS, PLATFORM_DEFS, type FieldDef, type IntegrationTier, type Platform, secretName } from '../../shared/platforms';

interface Account {
  id: number;
  platform: Platform;
  display_name: string;
  tier: IntegrationTier;
  enabled: number;
  dry_run: number;
  health_status: string;
  health_checked_at: string | null;
  last_error: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  panel_url: string | null;
  pickup_cutoff_time: string | null;
  settings: Record<string, unknown>;
  credentials: { key: string; label: string; required: boolean; secretName: string; set: boolean; source: 'd1' | 'worker' | null; setAt: string | null }[];
  credentialsError: string | null;
}
interface Health {
  status: string;
  message: string;
  checkedAt: string;
}

function SettingInputs({ fields, values, onChange }: { fields: FieldDef[]; values: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  return (
    <>
      {fields.map((f) =>
        f.type === 'boolean' ? (
          <Toggle key={f.key} checked={!!values[f.key]} onChange={(v) => onChange({ ...values, [f.key]: v })} label={f.label} />
        ) : (
          <Field key={f.key} label={f.label} help={f.help} required={f.required}>
            <Input value={String(values[f.key] ?? '')} placeholder={f.placeholder} onChange={(e) => onChange({ ...values, [f.key]: e.target.value })} />
          </Field>
        ),
      )}
    </>
  );
}

/**
 * Credential entry + Test connection. "d1": saved encrypted in the database. "cloudflare": saved as Worker secrets.
 * "manual": the typed values are only used for the test and to build the `wrangler secret put` commands.
 */
function CredentialsPanel({ account, secretsBackend, onChanged }: { account: Account; secretsBackend: string; onChanged: () => void }) {
  const def = PLATFORM_DEFS[account.platform].tiers.find((t) => t.tier === account.tier)!;
  const [values, setValues] = useState<Record<string, string>>({});
  const [health, setHealth] = useState<Health | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { user } = useAuth();
  const typed = Object.values(values).some((v) => v.trim());

  async function test(useTyped: boolean) {
    setBusy('test');
    setMsg(null);
    try {
      const r = await api<{ health: Health }>(`/api/integrations/accounts/${account.id}/test`, { body: { credentials: useTyped ? values : {} } });
      setHealth(r.health);
      onChanged();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function store() {
    setBusy('store');
    setMsg(null);
    try {
      const r = await api<{ note: string }>(`/api/integrations/accounts/${account.id}/credentials`, { method: 'PUT', body: { values } });
      setValues({});
      setMsg({ kind: 'success', text: r.note });
      onChanged();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function clear(key: string, label: string) {
    if (!window.confirm(`Remove the saved "${label}"?`)) return;
    setBusy('clear');
    setMsg(null);
    try {
      await api(`/api/integrations/accounts/${account.id}/credentials/${encodeURIComponent(key)}`, { method: 'DELETE' });
      setHealth(null);
      setMsg({ kind: 'success', text: `"${label}" removed. Press "Test connection".` });
      onChanged();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      {!def.credentials.length && <p className="text-sm text-slate-600">This tier needs no credentials in Order Hub.</p>}
      {account.credentialsError && <Alert kind="error">{account.credentialsError}</Alert>}
      {def.credentials.map((f) => {
        const c = account.credentials.find((x) => x.key === f.key);
        return (
          <Field
            key={f.key}
            label={f.label}
            required={f.required}
            help={
              <>
                {c?.set ? (
                  <span className="text-emerald-700">
                    {c.source === 'd1' ? 'Saved (encrypted)' : <>Set as Worker secret <code>{secretName(account.id, f.key)}</code></>}
                    {c.setAt ? ` ${fmtDateTime(c.setAt)}` : ''}
                    {c.source === 'd1' && secretsBackend === 'd1' && user?.role === 'admin' && (
                      <>
                        {' · '}
                        <button type="button" className="text-red-700 underline disabled:opacity-50" disabled={busy !== null} onClick={() => void clear(f.key, f.label)}>Clear</button>
                      </>
                    )}
                  </span>
                ) : (
                  <span className="text-amber-700">not set{secretsBackend === 'manual' && <> (Worker secret <code>{secretName(account.id, f.key)}</code>)</>}</span>
                )}
              </>
            }
          >
            <Input type={f.type === 'password' ? 'password' : 'text'} autoComplete={f.type === 'password' ? 'new-password' : 'off'} placeholder={c?.set ? '•••••• (leave blank to keep)' : f.placeholder} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
          </Field>
        );
      })}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {health && (
        <Alert kind={health.status === 'healthy' ? 'success' : health.status === 'not_configured' ? 'warn' : 'error'}>
          <b>{health.status === 'healthy' ? 'Connection OK' : health.status === 'not_configured' ? 'Not configured' : 'Connection failed'}:</b> {health.message}
        </Alert>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {typed && <Button variant="secondary" onClick={() => void test(true)} busy={busy === 'test'}>Test typed credentials</Button>}
        <Button variant={typed ? 'secondary' : 'primary'} onClick={() => void test(false)} busy={busy === 'test'}>Test connection (saved)</Button>
        {typed && (secretsBackend === 'd1' || secretsBackend === 'cloudflare') && user?.role === 'admin' && (
          <Button onClick={() => void store()} busy={busy === 'store'}>{secretsBackend === 'd1' ? 'Save credentials' : 'Save as Worker secrets'}</Button>
        )}
      </div>
      {typed && secretsBackend === 'manual' && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
          <p className="mb-2 font-medium">Secrets backend is “manual”. Store the credentials by running these on the deploy machine (each command asks for the value):</p>
          <pre className="overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100">
            {Object.entries(values)
              .filter(([, v]) => v.trim())
              .map(([k]) => `npx wrangler secret put ${secretName(account.id, k)}`)
              .join('\n')}
          </pre>
          <p className="mt-2 text-xs text-slate-500">For local development, add the same names to <code>.dev.vars</code> instead and restart <code>npm run dev</code>. Values are never stored in the database.</p>
        </div>
      )}
    </div>
  );
}

function AddAccountWizard({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [tier, setTier] = useState<IntegrationTier | null>(null);
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [cutoff, setCutoff] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const def = platform ? PLATFORM_DEFS[platform] : null;
  const tdef = def && tier ? def.tiers.find((t) => t.tier === tier)! : null;

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: number }>('/api/integrations/accounts', { body: { platform, tier, display_name: name, settings, pickup_cutoff_time: cutoff || undefined } });
      nav(`/integrations/${r.id}?new=1`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Add channel account" wide footer={tdef && <Button onClick={() => void create()} busy={busy} disabled={name.trim().length < 2}>Create account (dry run)</Button>}>
      <div className="space-y-4">
        <div>
          <div className="mb-2 text-sm font-medium">1. Platform</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {PLATFORMS.map((p) => (
              <button
                key={p}
                onClick={() => {
                  setPlatform(p);
                  setTier(PLATFORM_DEFS[p].tiers.find((t) => t.available)?.tier ?? null);
                  setName(PLATFORM_DEFS[p].label);
                  setSettings({});
                }}
                className={cx('rounded-lg border px-3 py-3 text-sm font-medium', platform === p ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-200 hover:bg-slate-50')}
              >
                {PLATFORM_DEFS[p].label}
              </button>
            ))}
          </div>
        </div>
        {def && (
          <div>
            <div className="mb-2 text-sm font-medium">2. How to connect</div>
            <div className="space-y-2">
              {def.tiers.map((t) => (
                <label key={t.tier} className={cx('flex items-start gap-2 rounded-lg border p-3 text-sm', !t.available && 'opacity-60', tier === t.tier ? 'border-brand-600 bg-brand-50' : 'border-slate-200')}>
                  <input type="radio" disabled={!t.available} checked={tier === t.tier} onChange={() => (setTier(t.tier), setSettings({}))} className="mt-0.5" />
                  <span>
                    <span className="font-medium">{t.label}</span>
                    {!t.available && <span className="block text-xs text-amber-700">{t.unavailableReason}</span>}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
        {tdef && (
          <>
            <div>
              <div className="mb-2 text-sm font-medium">3. Steps</div>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
                {tdef.instructions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Account name" help="Shown on every order, e.g. “Amazon – KidDough”" required>
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Daily pickup cut-off (IST)" help="Used for the cut-off banner">
                <Input type="time" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
              </Field>
              <SettingInputs fields={tdef.settings} values={settings} onChange={setSettings} />
            </div>
            {error && <Alert>{error}</Alert>}
            <p className="text-xs text-slate-500">Credentials are entered on the next screen. Every account starts in <b>dry run</b>: no write calls are sent until an admin turns it off.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

export function IntegrationsPage() {
  const { can } = useAuth();
  const { data, error, loading } = useApi<{ accounts: Account[] }>('/api/integrations/accounts');
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-4">
      <PageHeader title="Integrations" subtitle="Channel accounts, credentials and health" actions={can('integrations.manage') && <Button onClick={() => setAdding(true)}>Add account</Button>} />
      {error && <Alert>{error}</Alert>}
      {loading && !data ? (
        <Spinner />
      ) : !data?.accounts.length ? (
        <Card>
          <p className="text-sm text-slate-500">No channel accounts yet. Add Amazon, Flipkart, Shopify, Meesho and FirstCry (Meesho/FirstCry start on the file-import tier).</p>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {data.accounts.map((a) => (
            <Link key={a.id} to={`/integrations/${a.id}`} className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-600">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{a.display_name}</div>
                  <div className="text-xs text-slate-500">{PLATFORM_DEFS[a.platform].label} · {a.tier} tier</div>
                </div>
                <HealthBadge status={a.health_status} />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {a.dry_run ? <Badge color="blue">dry run</Badge> : <Badge color="purple">LIVE</Badge>}
                {!a.enabled && <Badge>disabled</Badge>}
                {a.credentials.some((c) => c.required && !c.set) && <Badge color="amber">credentials missing</Badge>}
              </div>
              {a.last_error && a.health_status !== 'healthy' && <p className="mt-2 line-clamp-2 text-xs text-red-700">{a.last_error}</p>}
              <p className="mt-2 text-xs text-slate-400">Checked {fmtDateTime(a.health_checked_at)}</p>
            </Link>
          ))}
        </div>
      )}
      {adding && <AddAccountWizard onClose={() => setAdding(false)} />}
    </div>
  );
}

function OrderSyncCard({ account: a }: { account: Account }) {
  const { can } = useAuth();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const supported = a.tier === 'api' && (a.platform === 'amazon' || a.platform === 'flipkart' || a.platform === 'shopify');
  const st = a.last_sync_status;
  async function run() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ results: { ok: boolean; skipped?: string; error?: string; stats?: { created: number; updated: number; unmappedItems: number }; more?: boolean }[] }>('/api/orders/sync', { body: { accountId: a.id } });
      const x = r.results[0];
      setMsg(
        x.skipped
          ? { kind: 'info', text: `Skipped: ${x.skipped}` }
          : x.ok
            ? { kind: 'success', text: `${x.stats?.created ?? 0} new, ${x.stats?.updated ?? 0} updated orders${x.stats?.unmappedItems ? ` · ${x.stats.unmappedItems} item(s) need SKU mapping` : ''}${x.more ? ' · more on the next run' : ''}` }
            : { kind: 'error', text: x.error ?? 'Sync failed' },
      );
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Order sync" actions={supported && can('orders.approve') && <Button size="sm" variant="secondary" busy={busy} disabled={!a.enabled} onClick={() => void run()}>Sync now</Button>}>
      {!supported ? (
        <p className="text-sm text-slate-500">{a.tier === 'api' ? 'API order sync for this platform is not built yet.' : 'This tier brings orders in through Import (panel export files).'}</p>
      ) : (
        <div className="space-y-2 text-sm">
          {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
          <p>
            Status:{' '}
            {!a.enabled ? <Badge>disabled</Badge> : !st ? <Badge>not synced yet</Badge> : st === 'ok' ? <Badge color="green">OK</Badge> : st === 'running' ? <Badge color="blue">running</Badge> : st === 'not_configured' ? <Badge color="amber">credentials missing</Badge> : <Badge color="red">failing</Badge>}
            <span className="ml-2 text-xs text-slate-400">last run {fmtDateTime(a.last_sync_at)}</span>
          </p>
          {st?.startsWith('error') && <Alert>{st.slice(7)}</Alert>}
          <p className="text-xs text-slate-500">
            Read-only: Order Hub only reads orders, so this works in dry run. Runs every 10 minutes for enabled accounts.{' '}
            <Link to={`/orders?account=${a.id}&tab=all`} className="text-brand-700 underline">See this account's orders</Link>
          </p>
        </div>
      )}
    </Card>
  );
}

export function AccountDetailPage() {
  const { id } = useParams();
  const { can, user } = useAuth();
  const { data, error, loading, reload } = useApi<{ account: Account; secretsBackend: string }>(`/api/integrations/accounts/${id}`);
  const [form, setForm] = useState<{ display_name: string; panel_url: string; pickup_cutoff_time: string; settings: Record<string, unknown> } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [liveConfirm, setLiveConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const a = data?.account;
  const tdef = useMemo(() => (a ? PLATFORM_DEFS[a.platform].tiers.find((t) => t.tier === a.tier) : undefined), [a]);
  const isNew = new URLSearchParams(window.location.search).has('new');

  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!a || !tdef) return null;
  const manage = can('integrations.manage');

  async function patch(body: Record<string, unknown>, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/api/integrations/accounts/${a!.id}`, { method: 'PATCH', body });
      setMsg({ kind: 'success', text: ok });
      setForm(null);
      setLiveConfirm(null);
      await reload();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Link to="/integrations" className="text-sm text-brand-700 hover:underline">← Integrations</Link>
      <PageHeader
        title={a.display_name}
        subtitle={`${PLATFORM_DEFS[a.platform].label} · ${tdef.label}`}
        actions={
          <>
            <HealthBadge status={a.health_status} />
            {a.dry_run ? <Badge color="blue">dry run</Badge> : <Badge color="purple">LIVE</Badge>}
            {a.panel_url && (
              <a href={a.panel_url} target="_blank" rel="noreferrer" className="text-sm text-brand-700 hover:underline">Open seller panel ↗</a>
            )}
          </>
        }
      />
      {isNew && <Alert kind="info">Account created in dry run. Next: enter the credentials below and press “Test connection”.</Alert>}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {a.last_error && a.health_status !== 'healthy' && <Alert>{a.last_error}</Alert>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Credentials & connection test">
          {manage ? <CredentialsPanel account={a} secretsBackend={data!.secretsBackend} onChanged={() => void reload()} /> : <p className="text-sm text-slate-500">Only admins manage credentials.</p>}
          <p className="mt-3 text-xs text-slate-400">Last check: {fmtDateTime(a.health_checked_at)}. A health check runs every day at 9:00 IST.</p>
        </Card>
        <OrderSyncCard account={a} />
        <Card title="Account settings" actions={manage && !form && <Button size="sm" variant="secondary" onClick={() => setForm({ display_name: a.display_name, panel_url: a.panel_url ?? '', pickup_cutoff_time: a.pickup_cutoff_time ?? '', settings: a.settings })}>Edit</Button>}>
          {form ? (
            <div className="space-y-3">
              <Field label="Account name">
                <Input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
              </Field>
              <Field label="Seller panel URL (deep link)">
                <Input value={form.panel_url} onChange={(e) => setForm({ ...form, panel_url: e.target.value })} />
              </Field>
              <Field label="Daily pickup cut-off (IST)">
                <Input type="time" value={form.pickup_cutoff_time} onChange={(e) => setForm({ ...form, pickup_cutoff_time: e.target.value })} />
              </Field>
              <SettingInputs fields={tdef.settings} values={form.settings} onChange={(s) => setForm({ ...form, settings: s })} />
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
                <Button busy={busy} onClick={() => void patch({ ...form, pickup_cutoff_time: form.pickup_cutoff_time || null }, 'Saved')}>Save</Button>
              </div>
            </div>
          ) : (
            <dl className="space-y-2 text-sm">
              <div><dt className="text-xs text-slate-500">Pickup cut-off</dt><dd>{a.pickup_cutoff_time ?? '—'}</dd></div>
              {tdef.settings.map((f) => (
                <div key={f.key}><dt className="text-xs text-slate-500">{f.label}</dt><dd>{f.type === 'boolean' ? (a.settings[f.key] ? 'Yes' : 'No') : String(a.settings[f.key] ?? '—')}</dd></div>
              ))}
              <div><dt className="text-xs text-slate-500">Last sync</dt><dd>{fmtDateTime(a.last_sync_at)}</dd></div>
            </dl>
          )}
          {manage && (
            <div className="mt-4 space-y-3 border-t pt-4">
              <Toggle checked={!!a.enabled} disabled={busy} onChange={(v) => void patch({ enabled: v }, v ? 'Enabled' : 'Disabled')} label={a.enabled ? 'Enabled (syncs and health checks run)' : 'Disabled'} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                  <b>Dry run:</b> {a.dry_run ? 'ON: write actions are recorded, not sent.' : 'OFF: write actions go to the channel.'}
                </span>
                {user?.role === 'admin' &&
                  (a.dry_run ? (
                    <Button size="sm" variant="danger" onClick={() => setLiveConfirm('')}>Turn dry run off…</Button>
                  ) : (
                    <Button size="sm" variant="secondary" busy={busy} onClick={() => void patch({ dry_run: true }, 'Dry run is back on')}>Turn dry run on</Button>
                  ))}
              </div>
            </div>
          )}
        </Card>
      </div>
      <Card title="Setup steps">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          {tdef.instructions.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      </Card>
      <Modal
        open={liveConfirm !== null}
        onClose={() => setLiveConfirm(null)}
        title="Turn dry run off?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLiveConfirm(null)}>Cancel</Button>
            <Button variant="danger" busy={busy} disabled={liveConfirm !== `LIVE ${a.display_name}`} onClick={() => void patch({ dry_run: false, confirm: liveConfirm }, 'Dry run is OFF: this account is live')}>Go live</Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <Alert kind="warn">After this, approvals, labels, cancellations and stock pushes for <b>{a.display_name}</b> are sent to the real channel. Do this only after sandbox and parallel-run checks (SPEC 28).</Alert>
          <Field label={`Type: LIVE ${a.display_name}`}>
            <Input value={liveConfirm ?? ''} onChange={(e) => setLiveConfirm(e.target.value)} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

