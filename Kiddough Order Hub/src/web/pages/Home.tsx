import { Link } from 'react-router';
import { fmtDateTime } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Card, HealthBadge, PageHeader, Spinner, Stat } from '../components/ui';

interface Dash {
  catalog: { skus: number; kits: number; spare_parts: number };
  accounts: { id: number; platform: string; display_name: string; tier: string; enabled: number; dry_run: number; health_status: string; health_checked_at: string | null; last_error: string | null }[];
  ordersByAccount: { id: number; display_name: string; platform: string; total: number; pending: number; last_24h: number }[];
  recentImports: { target: string; file_name: string | null; total_rows: number; created_count: number; updated_count: number; error_count: number; created_at: string; user_name: string | null }[];
}

export function HomePage() {
  const { user } = useAuth();
  const { data, error, loading } = useApi<Dash>('/api/dashboard');
  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;
  const failing = data.accounts.filter((a) => a.enabled && ['unhealthy', 'needs_login'].includes(a.health_status)).length;
  const pending = data.ordersByAccount.reduce((s, a) => s + a.pending, 0);
  const today = data.ordersByAccount.reduce((s, a) => s + a.last_24h, 0);
  return (
    <div className="space-y-5">
      <PageHeader title={`Namaste, ${user?.name}`} subtitle="Orders from every channel, in one place." />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Link to="/orders"><Stat label="Orders pending approval" value={pending} tone={pending ? 'amber' : undefined} /></Link>
        <Link to="/orders?tab=all&sort=newest"><Stat label="Orders in last 24h" value={today} /></Link>
        <Stat label="Channel accounts" value={data.accounts.length} />
        <Stat label="Integrations failing" value={failing} tone={failing ? 'red' : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Integration health" actions={<Link className="text-sm text-brand-700 hover:underline" to="/integrations">Manage</Link>}>
          {!data.accounts.length ? (
            <p className="text-sm text-slate-500">No channel accounts yet. <Link to="/integrations" className="text-brand-700 underline">Add one</Link>.</p>
          ) : (
            <ul className="divide-y">
              {data.accounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <Link to={`/integrations/${a.id}`} className="font-medium hover:underline">{a.display_name}</Link>
                  <span className="flex items-center gap-1.5">
                    <Badge>{a.tier}</Badge>
                    {a.dry_run ? <Badge color="blue">dry run</Badge> : <Badge color="purple">LIVE</Badge>}
                    {!a.enabled && <Badge>disabled</Badge>}
                    <HealthBadge status={a.health_status} />
                    <span className="text-xs text-slate-400">{fmtDateTime(a.health_checked_at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Orders by channel" actions={<Link className="text-sm text-brand-700 hover:underline" to="/orders">Open orders</Link>}>
          {!data.ordersByAccount.some((a) => a.total) ? (
            <p className="text-sm text-slate-500">No orders yet. Once an Amazon or Flipkart account is connected, orders sync every 10 minutes.</p>
          ) : (
            <ul className="divide-y text-sm">
              {data.ordersByAccount.map((a) => (
                <li key={a.id} className="flex items-center justify-between py-2">
                  <Link to={`/orders?account=${a.id}&tab=all`} className="font-medium hover:underline">{a.display_name}</Link>
                  <span className="text-slate-500">{a.pending} pending · {a.last_24h} in 24h · {a.total} total</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Catalog">
          <p className="text-sm text-slate-600">{data.catalog.skus ?? 0} active master SKUs, {data.catalog.kits ?? 0} kits / packs. <Link to="/catalog" className="text-brand-700 underline">Open catalog</Link></p>
        </Card>
        <Card title="Recent imports" actions={<Link className="text-sm text-brand-700 hover:underline" to="/import">Import</Link>}>
          {!data.recentImports.length ? (
            <p className="text-sm text-slate-500">Nothing imported yet. Start with the Stockroom SKU sheet.</p>
          ) : (
            <ul className="divide-y text-sm">
              {data.recentImports.map((r, i) => (
                <li key={i} className="py-2">
                  <div className="font-medium">{r.file_name ?? r.target}</div>
                  <div className="text-xs text-slate-500">
                    {r.target} · {r.total_rows} rows · {r.created_count} new · {r.updated_count} updated{r.error_count ? ` · ${r.error_count} errors skipped` : ''} · {r.user_name} · {fmtDateTime(r.created_at)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
