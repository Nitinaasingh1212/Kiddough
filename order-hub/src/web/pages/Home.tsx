import { Link } from 'react-router';
import { fmtDateTime } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Card, HealthBadge, PageHeader, Spinner, Stat } from '../components/ui';
import { FULFILLMENT_LABEL } from './Orders';

interface BoardRow { platform: string; fulfillment_type: string | null; pending: number; unshipped: number; cancelled_7d: number; sent_7d: number; late: number; ship_today: number; ship_tomorrow: number; last_24h: number }

const PLATFORM_LABEL: Record<string, string> = { amazon: 'Amazon', flipkart: 'Flipkart', meesho: 'Meesho', shopify: 'Website' };
const BOARD_ORDER = ['AMAZON_EASY_SHIP', 'AMAZON_SELF_SHIP', 'AMAZON_FBA'];

/** One box per fulfilment type, like Seller Central's Manage Orders tabs. Every number opens the matching order list. */
function OrderBoard({ rows, since7d }: { rows: BoardRow[]; since7d: string }) {
  const sorted = [...rows].sort((a, b) => {
    const ia = BOARD_ORDER.indexOf(a.fulfillment_type ?? ''), ib = BOARD_ORDER.indexOf(b.fulfillment_type ?? '');
    return a.platform.localeCompare(b.platform) || (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      {sorted.map((r) => {
        const ft = r.fulfillment_type ?? '';
        const fba = ft === 'AMAZON_FBA';
        const base = `/orders?platform=${r.platform}${ft ? `&fulfillment=${ft}` : ''}`;
        const name = FULFILLMENT_LABEL[ft] ?? (ft || 'Other');
        const cell = (label: string, n: number, to: string, tone?: string) => (
          <Link to={to} className="rounded-lg border border-slate-100 p-2 hover:border-brand-300 hover:bg-brand-50">
            <div className={`text-xl font-bold ${n && tone ? tone : 'text-slate-900'}`}>{n}</div>
            <div className="text-xs text-slate-500">{label}</div>
          </Link>
        );
        return (
          <Card key={`${r.platform}-${ft}`} title={`${PLATFORM_LABEL[r.platform] ?? r.platform} · ${name}`} actions={fba ? <Badge color="purple">Amazon ships</Badge> : r.unshipped ? <Badge color="amber">{r.unshipped} to ship</Badge> : undefined}>
            <div className="grid grid-cols-4 gap-2 text-center">
              {cell('Pending', r.pending, `${base}&tab=all&stage=pending`)}
              {cell('Unshipped', r.unshipped, `${base}&tab=all&stage=unshipped`, fba ? undefined : 'text-amber-600')}
              {cell('Cancelled 7d', r.cancelled_7d, `${base}&tab=cancelled&from=${encodeURIComponent(since7d)}`)}
              {cell('Sent 7d', r.sent_7d, `${base}&tab=shipped&from=${encodeURIComponent(since7d)}`)}
            </div>
            {!fba ? (
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <Link to={`${base}&tab=all&due=overdue`} className={r.late ? 'font-semibold text-red-600 hover:underline' : 'text-slate-500 hover:underline'}>{r.late} late</Link>
                <Link to={`${base}&tab=all&due=today`} className={r.ship_today ? 'font-semibold text-amber-600 hover:underline' : 'text-slate-500 hover:underline'}>{r.ship_today} ship by today</Link>
                <Link to={`${base}&tab=all&due=tomorrow`} className="text-slate-500 hover:underline">{r.ship_tomorrow} ship by tomorrow</Link>
                <span className="text-slate-400">{r.last_24h} new in 24h</span>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-500">Amazon packs and ships these from its warehouse; nothing to do here. {r.last_24h} new in 24h.</p>
            )}
          </Card>
        );
      })}
    </div>
  );
}

interface Dash {
  catalog: { skus: number; kits: number; spare_parts: number };
  accounts: { id: number; platform: string; display_name: string; tier: string; enabled: number; dry_run: number; health_status: string; health_checked_at: string | null; last_error: string | null }[];
  ordersByAccount: { id: number; display_name: string; platform: string; total: number; pending: number; last_24h: number }[];
  board: BoardRow[];
  listings: { total: number; issues: number; errors: number; suppressed: number };
  returns: { last_30d: number; expected: number };
  issues: { open: number; due: number };
  ranges: { since7d: string };
  recentImports: { target: string; file_name: string | null; total_rows: number; created_count: number; updated_count: number; error_count: number; created_at: string; user_name: string | null }[];
}

export function HomePage() {
  const { user, can } = useAuth();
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
      {data.board.length > 0 && <OrderBoard rows={data.board} since7d={data.ranges.since7d} />}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {can('catalog.view') ? (
          <Link to="/listings?filter=issues"><Stat label={`Listings need fix (of ${data.listings.total})`} value={data.listings.issues} tone={data.listings.suppressed ? 'red' : data.listings.issues ? 'amber' : undefined} /></Link>
        ) : (
          <Link to="/orders"><Stat label="Orders pending approval" value={pending} tone={pending ? 'amber' : undefined} /></Link>
        )}
        <Link to="/returns"><Stat label="Returns, last 30 days" value={data.returns.last_30d} tone={data.returns.expected ? 'amber' : undefined} /></Link>
        {can('issues.view') ? (
          <Link to="/issues"><Stat label={`Open issues${data.issues.due ? ` (${data.issues.due} due)` : ''}`} value={data.issues.open} tone={data.issues.due ? 'red' : undefined} /></Link>
        ) : (
          <Link to="/orders?tab=all&sort=newest"><Stat label="Orders in last 24h" value={today} /></Link>
        )}
        <Link to="/integrations"><Stat label="Integrations failing" value={failing} tone={failing ? 'red' : undefined} /></Link>
      </div>
      {data.listings.suppressed > 0 && can('catalog.view') && (
        <Alert>{data.listings.suppressed} listing(s) suppressed on Amazon (customers cannot buy them). <Link to="/listings?filter=suppressed" className="underline">Fix now</Link></Alert>
      )}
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
