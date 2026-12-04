import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  FileText,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Users,
  CalendarDays,
  RefreshCw,
  AlertCircle,
  ShieldAlert,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  fetchDashboardActivity,
  fetchDashboardAnalytics,
  fetchDashboardStats,
  fetchSystemHealth,
  extractErrorMessage,
} from '../services/apiClient';
import StatusBadge from '../components/StatusBadge';
import { formatDateTime } from '../utils/formatters';

function MetricCard({ title, value, subtitle, icon: Icon, accent = 'emerald' }) {
  const accentMap = {
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    rose: 'bg-rose-50 text-rose-600',
    slate: 'bg-slate-100 text-slate-700',
  };

  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm hover:shadow-md transition-shadow">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-500">{title}</span>
        <div className={`h-9 w-9 rounded-xl flex items-center justify-center ${accentMap[accent]}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <p className="mt-3 text-2xl font-bold text-slate-900">{value}</p>
      {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
    </div>
  );
}

export default function OverviewPage() {
  const [stats, setStats] = useState(null);
  const [activity, setActivity] = useState({
    recentBills: [],
    recentAuditLogs: [],
    rejectedEvents: [],
  });
  const [monthly, setMonthly] = useState([]);
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadOverview() {
    setLoading(true);
    setError('');
    try {
      const [statsRes, activityRes, analyticsRes, healthRes] = await Promise.all([
        fetchDashboardStats(),
        fetchDashboardActivity(8),
        fetchDashboardAnalytics(),
        fetchSystemHealth(),
      ]);
      setStats(statsRes.stats);
      setActivity({
        recentBills: activityRes.recentBills || [],
        recentAuditLogs: activityRes.recentAuditLogs || [],
        rejectedEvents: activityRes.rejectedEvents || [],
      });
      setMonthly(analyticsRes.analytics?.monthlyUploads || []);
      setHealth(healthRes);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load dashboard overview'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOverview();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Overview</h2>
          <p className="text-sm text-slate-500 mt-1">
            Real-time bill intake, Google Drive sync status, and unauthorized attempt alerts.
          </p>
        </div>

        <button
          type="button"
          onClick={loadOverview}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60 transition-colors"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3 text-rose-800 text-sm">
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <MetricCard
          title="Total Bills"
          value={stats?.totalBills ?? '—'}
          subtitle="All received documents"
          icon={FileText}
        />
        <MetricCard
          title="Successful"
          value={stats?.successfulUploads ?? '—'}
          subtitle="Saved to Google Drive"
          icon={CheckCircle2}
        />
        <MetricCard
          title="Pending"
          value={stats?.pendingUploads ?? '—'}
          subtitle="Queued / processing"
          icon={Clock}
          accent="amber"
        />
        <MetricCard
          title="Failed"
          value={stats?.failedUploads ?? '—'}
          subtitle="Needs retry / check"
          icon={AlertTriangle}
          accent="rose"
        />
        <MetricCard
          title="Authorized Staff"
          value={stats?.totalAuthorizedStaff ?? '—'}
          subtitle={`${stats?.totalStaff ?? 0} total profiles`}
          icon={Users}
          accent="slate"
        />
        <MetricCard
          title="Bills Today"
          value={stats?.billsToday ?? '—'}
          subtitle={`${stats?.billsThisMonth ?? 0} this month`}
          icon={CalendarDays}
        />
      </div>

      {health && (
        <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-medium text-slate-600">
              MySQL:{' '}
              <strong className={health.database?.connected ? 'text-emerald-700' : 'text-rose-600'}>
                {health.database?.connected ? 'Connected' : 'Disconnected'}
              </strong>
            </span>
            <span className="font-medium text-slate-600">
              WhatsApp API:{' '}
              <strong
                className={
                  health.integrations?.whatsappConfigured ? 'text-emerald-700' : 'text-amber-600'
                }
              >
                {health.integrations?.whatsappConfigured ? 'Configured' : 'Missing Keys'}
              </strong>
            </span>
            <span className="font-medium text-slate-600">
              Google Drive:{' '}
              <strong
                className={
                  health.integrations?.googleDriveConfigured ? 'text-emerald-700' : 'text-amber-600'
                }
              >
                {health.integrations?.googleDriveConfigured ? 'Configured' : 'Missing Keys'}
              </strong>
            </span>
          </div>
          <Link to="/settings" className="text-emerald-700 font-semibold hover:underline">
            Configure Integrations →
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-6 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Monthly Upload Statistics</h3>
              <p className="text-xs text-slate-500">Total vs uploaded bills over recent months</p>
            </div>
            <Link to="/analytics" className="text-xs font-semibold text-emerald-700 hover:underline">
              Full Analytics →
            </Link>
          </div>
          {monthly.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-400">
              No monthly upload records yet.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthly}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="uploaded" name="Uploaded" fill="#10b981" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="failed" name="Failed" fill="#f43f5e" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-500" />
              Rejected Attempts
            </h3>
            <Link to="/failed" className="text-xs font-semibold text-emerald-700 hover:underline">
              View All
            </Link>
          </div>

          {activity.rejectedEvents.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-400 text-center py-8">
              No rejected messages from unauthorized numbers.
            </div>
          ) : (
            <ul className="space-y-3 overflow-y-auto max-h-64 pr-1">
              {activity.rejectedEvents.map((ev) => (
                <li
                  key={ev.id}
                  className="rounded-xl border border-rose-100 bg-rose-50/50 p-3 text-xs"
                >
                  <div className="flex items-center justify-between font-semibold text-slate-800">
                    <span>+{ev.sender_number || 'Unknown'}</span>
                    <StatusBadge status={ev.processing_status} />
                  </div>
                  <p className="mt-1 text-rose-700">{ev.error_message}</p>
                  <p className="mt-1 text-[11px] text-slate-400">{formatDateTime(ev.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-slate-900">Recent Bill Activity</h3>
          <Link to="/bills" className="text-xs font-semibold text-emerald-700 hover:underline">
            View All Bills →
          </Link>
        </div>

        {activity.recentBills.length === 0 ? (
          <p className="text-sm text-slate-400 py-6 text-center">
            No bills received yet. Send a PDF or image to your WhatsApp Business number once configured.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2.5 pr-4">Reference</th>
                  <th className="py-2.5 pr-4">Filename</th>
                  <th className="py-2.5 pr-4">Staff / Number</th>
                  <th className="py-2.5 pr-4">Received</th>
                  <th className="py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activity.recentBills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-slate-50">
                    <td className="py-3 pr-4 font-mono text-xs text-slate-700">
                      {bill.bill_reference || `#${bill.id}`}
                    </td>
                    <td className="py-3 pr-4 font-medium text-slate-900 max-w-xs truncate">
                      {bill.original_filename || '—'}
                    </td>
                    <td className="py-3 pr-4 text-slate-600">
                      {bill.staff_name || `+${bill.sender_number}`}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-500">
                      {formatDateTime(bill.received_at)}
                    </td>
                    <td className="py-3">
                      <StatusBadge status={bill.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
