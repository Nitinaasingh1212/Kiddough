import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  ExternalLink,
  RotateCw,
  Eye,
  Download,
  X,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import {
  fetchBills,
  fetchBillDetails,
  fetchBillDriveLink,
  fetchStaff,
  retryBillUpload,
  getBillDownloadUrl,
  extractErrorMessage,
} from '../services/apiClient';
import StatusBadge from '../components/StatusBadge';
import { formatBytes, formatDateTime, formatMimeLabel } from '../utils/formatters';

export default function BillsPage() {
  const [bills, setBills] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [filters, setFilters] = useState({
    search: '',
    status: '',
    staffId: '',
    department: '',
    mimeType: '',
    from: '',
    to: '',
    page: 1,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedBill, setSelectedBill] = useState(null);
  const [retryingId, setRetryingId] = useState(null);

  const loadBills = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const cleanParams = Object.fromEntries(
        Object.entries(filters).filter(([, val]) => val !== '' && val !== null)
      );
      const res = await fetchBills(cleanParams);
      setBills(res.items || []);
      setPagination(res.pagination || { page: 1, totalPages: 1, total: 0 });
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load bills'));
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadBills();
  }, [loadBills]);

  useEffect(() => {
    fetchStaff()
      .then((res) => setStaffList(res.staff || []))
      .catch(() => {});
  }, []);

  const departments = [...new Set(staffList.map((s) => s.department).filter(Boolean))];

  async function handleViewDetails(id) {
    try {
      const res = await fetchBillDetails(id);
      setSelectedBill(res.bill);
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load bill details'));
    }
  }

  async function handleOpenDrive(id) {
    try {
      const res = await fetchBillDriveLink(id);
      if (res.googleDriveUrl) {
        window.open(res.googleDriveUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to open Google Drive link'));
    }
  }

  async function handleRetry(id) {
    setRetryingId(id);
    setError('');
    setNotice('');
    try {
      const res = await retryBillUpload(id);
      setNotice(res.message || 'Bill queued for retry');
      await loadBills();
    } catch (err) {
      setError(extractErrorMessage(err, 'Retry failed'));
    } finally {
      setRetryingId(null);
    }
  }

  function updateFilter(key, value) {
    setFilters((prev) => ({ ...prev, [key]: value, page: 1 }));
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">All Bills</h2>
        <p className="text-sm text-slate-500 mt-1">
          Search, filter, inspect, and retry uploaded or rejected WhatsApp bills.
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

      {/* Filters */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
        <div className="relative xl:col-span-2">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search filename, bill ID, staff, number..."
            value={filters.search}
            onChange={(e) => updateFilter('search', e.target.value)}
            className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <select
          value={filters.status}
          onChange={(e) => updateFilter('status', e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <option value="">All Statuses</option>
          <option value="UPLOADED">UPLOADED</option>
          <option value="QUEUED">QUEUED</option>
          <option value="PROCESSING">PROCESSING</option>
          <option value="FAILED">FAILED</option>
          <option value="REJECTED">REJECTED</option>
        </select>

        <select
          value={filters.staffId}
          onChange={(e) => updateFilter('staffId', e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <option value="">All Staff</option>
          {staffList.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={filters.department}
          onChange={(e) => updateFilter('department', e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <option value="">All Departments</option>
          {departments.map((dept) => (
            <option key={dept} value={dept}>
              {dept}
            </option>
          ))}
        </select>

        <select
          value={filters.mimeType}
          onChange={(e) => updateFilter('mimeType', e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <option value="">All File Types</option>
          <option value="application/pdf">PDF</option>
          <option value="image/jpeg">JPEG</option>
          <option value="image/png">PNG</option>
        </select>

        <div className="flex gap-2">
          <input
            type="date"
            value={filters.from}
            onChange={(e) => updateFilter('from', e.target.value)}
            title="From date"
            className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <input
            type="date"
            value={filters.to}
            onChange={(e) => updateFilter('to', e.target.value)}
            title="To date"
            className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
            Loading bills...
          </div>
        ) : bills.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No bills matched your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-3 px-4">Bill ID</th>
                  <th className="py-3 px-4">Filename</th>
                  <th className="py-3 px-4">Staff Name</th>
                  <th className="py-3 px-4">WhatsApp Number</th>
                  <th className="py-3 px-4">File Type</th>
                  <th className="py-3 px-4">Received Date</th>
                  <th className="py-3 px-4">Upload Status</th>
                  <th className="py-3 px-4">Google Drive</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700">
                      {bill.bill_reference || `BILL-${bill.id}`}
                    </td>
                    <td className="py-3 px-4 max-w-[200px] truncate font-medium text-slate-900">
                      {bill.stored_filename || bill.original_filename || '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{bill.staff_name || 'Unregistered'}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">
                      +{bill.sender_number}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {formatMimeLabel(bill.mime_type)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(bill.received_at)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={bill.status} />
                    </td>
                    <td className="py-3 px-4">
                      {bill.google_drive_file_id ? (
                        <button
                          type="button"
                          onClick={() => handleOpenDrive(bill.id)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleViewDetails(bill.id)}
                          title="View Details"
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {bill.google_drive_file_id && (
                          <a
                            href={getBillDownloadUrl(bill.id)}
                            title="Secure Download"
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-emerald-700"
                          >
                            <Download className="h-4 w-4" />
                          </a>
                        )}
                        {['FAILED', 'QUEUED'].includes(bill.status) && (
                          <button
                            type="button"
                            onClick={() => handleRetry(bill.id)}
                            disabled={retryingId === bill.id}
                            title="Retry Upload"
                            className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50 disabled:opacity-50"
                          >
                            <RotateCw
                              className={`h-4 w-4 ${retryingId === bill.id ? 'animate-spin' : ''}`}
                            />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {pagination.totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => setFilters((p) => ({ ...p, page: p.page - 1 }))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setFilters((p) => ({ ...p, page: p.page + 1 }))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Details Modal */}
      {selectedBill && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-lg font-bold text-slate-900">
                Bill {selectedBill.bill_reference || `#${selectedBill.id}`}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedBill(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Status</dt>
                <dd>
                  <StatusBadge status={selectedBill.status} />
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Original Filename</dt>
                <dd className="font-medium text-slate-900 text-right">
                  {selectedBill.original_filename || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Staff Member</dt>
                <dd className="text-slate-900">{selectedBill.staff_name || 'Unknown'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Sender Number</dt>
                <dd className="font-mono text-xs text-slate-800">+{selectedBill.sender_number}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">File Type / Size</dt>
                <dd className="text-slate-800">
                  {formatMimeLabel(selectedBill.mime_type)} • {formatBytes(selectedBill.file_size)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Retry Count</dt>
                <dd className="text-slate-800">{selectedBill.retry_count || 0}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Received At</dt>
                <dd className="text-slate-800">{formatDateTime(selectedBill.received_at)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Uploaded At</dt>
                <dd className="text-slate-800">{formatDateTime(selectedBill.uploaded_at)}</dd>
              </div>
              {selectedBill.error_message && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
                  <strong className="block mb-1">Reason / Error:</strong>
                  {selectedBill.error_message}
                </div>
              )}
            </dl>

            <div className="mt-6 flex justify-end gap-2">
              {selectedBill.google_drive_file_id && (
                <button
                  type="button"
                  onClick={() => handleOpenDrive(selectedBill.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open in Google Drive
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedBill(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
