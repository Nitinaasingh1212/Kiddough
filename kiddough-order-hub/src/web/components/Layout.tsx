import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth';
import { cx } from './ui';

interface Banner {
  level: 'red' | 'amber';
  kind: string;
  message: string;
  link?: string;
}

const NAV: { to: string; label: string; perm: string }[] = [
  { to: '/', label: 'Home', perm: 'dashboard.view' },
  { to: '/orders', label: 'Orders', perm: 'orders.view' },
  { to: '/returns', label: 'Returns', perm: 'orders.view' },
  { to: '/reports', label: 'Reports', perm: 'reports.view' },
  { to: '/issues', label: 'Issues', perm: 'issues.view' },
  { to: '/inventory', label: 'Inventory', perm: 'inventory.view' },
  { to: '/catalog', label: 'Catalog', perm: 'catalog.view' },
  { to: '/listings', label: 'Listings', perm: 'catalog.view' },
  { to: '/import', label: 'Import', perm: 'import.run' },
  { to: '/integrations', label: 'Integrations', perm: 'integrations.view' },
  { to: '/users', label: 'Users', perm: 'users.manage' },
  { to: '/settings', label: 'Settings', perm: 'settings.manage' },
  { to: '/audit', label: 'Audit log', perm: 'audit.view' },
];

function Banners() {
  const [banners, setBanners] = useState<Banner[]>([]);
  const loc = useLocation();
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<{ banners: Banner[] }>('/api/alerts/banners')
        .then((r) => alive && setBanners(r.banners))
        .catch(() => {});
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [loc.pathname]);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [loc.pathname]);
  if (!banners.length) return null;
  const red = banners.some((b) => b.level === 'red');
  const count = banners.length;
  // One box for all alerts: a single line when closed, the full list when opened.
  return (
    <div className={cx('text-sm text-white', red ? 'bg-red-600' : 'bg-amber-500')}>
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-4 py-2 text-left font-medium hover:bg-black/10"
      >
        <span aria-hidden>⚠</span>
        <span className="shrink-0">{count === 1 ? '1 alert' : `${count} alerts`}</span>
        {!expanded && <span className="min-w-0 truncate font-normal opacity-90">· {cleanMessage(banners[0].message)}</span>}
        <span className="ml-auto shrink-0 rounded bg-white/20 px-2 py-0.5">{expanded ? 'Hide' : 'Show all'}</span>
      </button>
      {expanded && (
        <ul className="max-h-64 divide-y divide-white/20 overflow-y-auto border-t border-white/20">
          {banners.map((b, i) => (
            <li key={i} className={cx('flex items-center gap-3 px-4 py-2', b.level === 'amber' && red && 'bg-amber-500')}>
              <span className="min-w-0 flex-1 break-words">{cleanMessage(b.message)}</span>
              {b.link && (
                <Link to={b.link} className="shrink-0 rounded bg-white/20 px-2 py-0.5 hover:bg-white/30">
                  Open
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Channel errors sometimes carry an HTML error page; show its text only, shortened. */
export function cleanMessage(msg: string): string {
  const text = msg.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}

export function Layout() {
  const { user, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const items = NAV.filter((n) => can(n.perm));
  const link = ({ isActive }: { isActive: boolean }) =>
    cx('block rounded-lg px-3 py-2 text-sm font-medium', isActive ? 'bg-brand-700 text-white' : 'text-slate-700 hover:bg-slate-100');

  return (
    <div className="min-h-screen">
      <div className="sticky top-0 z-40">
        <Banners />
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5">
          <div className="flex items-center gap-3">
            <button className="rounded p-1.5 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(!open)} aria-label="Menu">
              <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><path d="M3 5h14v2H3zm0 4h14v2H3zm0 4h14v2H3z" /></svg>
            </button>
            <Link to="/" className="font-bold text-brand-700">
              KidDough <span className="text-slate-800">Order Hub</span>
            </Link>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-slate-600 sm:inline">
              {user?.name} · <span className="capitalize">{user?.role}</span>
            </span>
            <button onClick={() => void logout()} className="rounded-lg px-2.5 py-1.5 text-slate-600 hover:bg-slate-100">
              Log out
            </button>
          </div>
        </header>
      </div>
      <div className="mx-auto max-w-7xl lg:flex">
        <nav className={cx('border-b bg-white p-3 lg:block lg:w-52 lg:shrink-0 lg:border-0 lg:bg-transparent', open ? 'block' : 'hidden')}>
          <ul className="space-y-1">
            {items.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to} end={n.to === '/'} className={link}>
                  {n.label}
                </NavLink>
              </li>
            ))}
          </ul>
          <p className="mt-6 px-3 text-xs text-slate-400">Approval works in Order Hub. Labels, AWB booking and warehouse modules come next.</p>
        </nav>
        <main className="min-w-0 flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
