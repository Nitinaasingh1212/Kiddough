import { useEffect, useState } from 'react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { fetchDashboardAnalytics, extractErrorMessage } from '../services/apiClient';
import { formatMimeLabel } from '../utils/formatters';

const PIE_COLORS = ['#10b981', '#f43f5e', '#f59e0b', '#64748b', '#0ea5e9'];

function ChartCard({ title, subtitle, children, empty }) {
  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm">
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      {subtitle && <p className="text-xs text-slate-500 mt-0.5 mb-4">{subtitle}</p>}
      {empty ? (
        <div className="h-64 flex items-center justify-center text-sm text-slate-400">
          No analytics data available yet.
        </div>
      ) : (
        <div className="h-64">{children}</div>
      )}
    </div>
  );
}

export default function AnalyticsPage() {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadAnalytics() {
    setLoading(true);
    setError('');
    try {
      const res = await fetchDashboardAnalytics();
      setAnalytics(res.analytics);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load analytics'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAnalytics();
  }, []);

  if (loading) {
    return (
      <div className="p-16 flex items-center justify-center gap-2 text-slate-500 text-sm">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
        Loading analytics...
      </div>
    );
  }

  const daily = analytics?.dailyUploads || [];
  const monthly = analytics?.monthlyUploads || [];
  const staffWise = analytics?.staffWise || [];
  const departmentWise = analytics?.departmentWise || [];
  const statusData = (analytics?.statusBreakdown || []).map((s) => ({
    name: s.status,
    value: Number(s.count),
  }));
  const mimeData = (analytics?.fileTypeDistribution || []).map((m) => ({
    name: formatMimeLabel(m.mime_type),
    value: Number(m.count),
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Analytics</h2>
          <p className="text-sm text-slate-500 mt-1">
            Upload trends across days, months, staff members, departments, and document formats.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAnalytics}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ChartCard
          title="Daily Bill Uploads (Last 30 Days)"
          subtitle="Total vs successfully uploaded bills per day"
          empty={daily.length === 0}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={daily}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend />
              <Area
                type="monotone"
                dataKey="total"
                name="Total"
                stroke="#059669"
                fill="#d1fae5"
              />
              <Area
                type="monotone"
                dataKey="uploaded"
                name="Uploaded"
                stroke="#10b981"
                fill="#a7f3d0"
              />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Monthly Bill Uploads"
          subtitle="12-month intake summary"
          empty={monthly.length === 0}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={monthly}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="month" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend />
              <Bar dataKey="uploaded" name="Uploaded" fill="#10b981" radius={[6, 6, 0, 0]} />
              <Bar dataKey="failed" name="Failed" fill="#f43f5e" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Staff-Wise Uploads"
          subtitle="Top active staff senders"
          empty={staffWise.length === 0}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={staffWise}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="total" name="Total Bills" fill="#059669" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Department-Wise Uploads"
          subtitle="Bill volume grouped by department"
          empty={departmentWise.length === 0}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={departmentWise}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="department" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="total" name="Bills" fill="#10b981" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Successful vs Failed Uploads"
          subtitle="Distribution across processing outcomes"
          empty={statusData.length === 0}
        >
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={statusData}
                dataKey="value"
                nameKey="name"
                innerRadius={55}
                outerRadius={85}
                paddingAngle={3}
              >
                {statusData.map((_, idx) => (
                  <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="File Type Distribution"
          subtitle="PDF vs JPEG/PNG breakdown"
          empty={mimeData.length === 0}
        >
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={mimeData}
                dataKey="value"
                nameKey="name"
                innerRadius={55}
                outerRadius={85}
                paddingAngle={3}
              >
                {mimeData.map((_, idx) => (
                  <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>
    </div>
  );
}
