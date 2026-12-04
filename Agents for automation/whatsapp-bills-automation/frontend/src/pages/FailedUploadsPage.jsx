import { useCallback, useEffect, useState } from 'react';
import {
  RotateCw,
  AlertTriangle,
  ShieldAlert,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import {
  fetchBills,
  fetchDashboardActivity,
  retryBillUpload,
  extractErrorMessage,
} from '../services/apiClient';
import StatusBadge from '../components/StatusBadge';
import { formatDateTime } from '../utils/formatters';

export default function FailedUploadsPage() {
  const [failedBills, setFailedBills] = useState([]);
  const [rejectedBills, setRejectedBills] = useState([]);
  const [rejectedEvents, setRejectedEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [failedRes, rejectedRes, activityRes] = await Promise.all([
        fetchBills({ status: 'FAILED', limit: 50 }),
        fetchBills({ status: 'REJECTED', limit: 50 }),
        fetchDashboardActivity(30),
      ]);
      setFailedBills(failedRes.items || []);
      setRejectedBills(rejectedRes.items || []);
      setRejectedEvents(activityRes.rejectedEvents || []);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load failed uploads'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleRetry(id) {
    setRetryingId(id);
    setError('');
    setNotice('');
    try {
      const res = await retryBillUpload(id);
      setNotice(res.message || 'Bill queued for retry');
      await loadData();
    } catch (err) {
      setError(extractErrorMessage(err, 'Retry failed'));
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">Failed & Rejected Uploads</h2>
        <p className="text-sm text-slate-500 mt-1">
          Inspect upload failures with retry counts, and audit rejected unauthorized messages.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Failed Uploads */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-rose-500" />
          <h3 className="text-base font-semibold text-slate-900">
            Failed Uploads ({failedBills.length})
          </h3>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
            Loading...
          </div>
        ) : failedBills.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No failed uploads right now.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-3 px-4">Bill ID</th>
                  <th className="py-3 px-4">Filename</th>
                  <th className="py-3 px-4">Staff</th>
                  <th className="py-3 px-4">Failure Reason</th>
                  <th className="py-3 px-4">Retry Count</th>
                  <th className="py-3 px-4">Last Retry</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {failedBills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-xs font-semibold">
                      {bill.bill_reference || `#${bill.id}`}
                    </td>
                    <td className="py-3 px-4 font-medium max-w-[180px] truncate">
                      {bill.original_filename || '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {bill.staff_name || `+${bill.sender_number}`}
                    </td>
                    <td className="py-3 px-4 text-xs text-rose-700 max-w-xs">
                      {bill.error_message || 'Unknown failure'}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{bill.retry_count || 0}</td>
                    <td className="py-3 px-4 text-xs text-slate-500">
                      {formatDateTime(bill.last_retry_at)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleRetry(bill.id)}
                        disabled={retryingId === bill.id}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                      >
                        <RotateCw
                          className={`h-3.5 w-3.5 ${retryingId === bill.id ? 'animate-spin' : ''}`}
                        />
                        Retry Upload
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rejected Documents & Unknown Numbers */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-amber-500" />
          <h3 className="text-base font-semibold text-slate-900">
            Rejected Messages & Unknown Senders
          </h3>
        </div>

        {rejectedBills.length === 0 && rejectedEvents.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No rejected webhook messages recorded.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-3 px-4">Sender Number</th>
                  <th className="py-3 px-4">Type / Filename</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(rejectedBills.length > 0 ? rejectedBills : rejectedEvents).map((item) => (
                  <tr key={item.id}>
                    <td className="py-3 px-4 font-mono text-xs text-slate-800">
                      +{item.sender_number || 'Unknown'}
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      {item.original_filename || item.event_type || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-rose-700">{item.error_message}</td>
                    <td className="py-3 px-4">
                      <StatusBadge status={item.status || item.processing_status} />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500">
                      {formatDateTime(item.received_at || item.created_at)}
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
