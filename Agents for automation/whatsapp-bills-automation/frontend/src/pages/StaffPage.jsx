import { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Search,
  Edit2,
  Trash2,
  Power,
  History,
  X,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import {
  fetchStaff,
  createStaffMember,
  updateStaffMember,
  deleteStaffMember,
  fetchStaffBills,
  extractErrorMessage,
} from '../services/apiClient';
import StatusBadge from '../components/StatusBadge';
import { formatDateTime } from '../utils/formatters';

export default function StaffPage() {
  const [staff, setStaff] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    phone_number: '',
    department: 'General',
    status: 'active',
  });
  const [saving, setSaving] = useState(false);

  const [historyData, setHistoryData] = useState(null);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchStaff({ search, status: statusFilter });
      setStaff(res.staff || []);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load staff'));
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  function openAddModal() {
    setEditingMember(null);
    setFormData({ name: '', phone_number: '', department: 'General', status: 'active' });
    setModalOpen(true);
  }

  function openEditModal(member) {
    setEditingMember(member);
    setFormData({
      name: member.name,
      phone_number: `+${member.phone_number}`,
      department: member.department,
      status: member.status,
    });
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (editingMember) {
        await updateStaffMember(editingMember.id, formData);
        setNotice(`Updated staff member ${formData.name}`);
      } else {
        await createStaffMember(formData);
        setNotice(`Added authorized staff member ${formData.name}`);
      }
      setModalOpen(false);
      await loadStaff();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to save staff member'));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(member) {
    setError('');
    setNotice('');
    try {
      const nextStatus = member.status === 'active' ? 'inactive' : 'active';
      await updateStaffMember(member.id, { status: nextStatus });
      setNotice(`${member.name} marked ${nextStatus}`);
      await loadStaff();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to update status'));
    }
  }

  async function handleDelete(member) {
    if (!window.confirm(`Delete staff member "${member.name}" permanently?`)) return;
    setError('');
    setNotice('');
    try {
      await deleteStaffMember(member.id, 'delete');
      setNotice(`Removed staff member ${member.name}`);
      await loadStaff();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to delete staff member'));
    }
  }

  async function handleViewHistory(member) {
    try {
      const res = await fetchStaffBills(member.id);
      setHistoryData({ staff: res.staff, bills: res.bills || [] });
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load staff upload history'));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Staff Management</h2>
          <p className="text-sm text-slate-500 mt-1">
            Only active staff numbers below are permitted to upload bills via WhatsApp.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 shadow-sm"
        >
          <Plus className="h-4 w-4" />
          Add Staff Member
        </button>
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

      <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search by name, phone number, or department..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <option value="">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
            Loading staff...
          </div>
        ) : staff.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No authorized staff members yet. Click “Add Staff Member” to add your first number.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-3 px-4">Staff Name</th>
                  <th className="py-3 px-4">WhatsApp Number</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Bills Uploaded</th>
                  <th className="py-3 px-4">Date Added</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staff.map((member) => (
                  <tr key={member.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-semibold text-slate-900">{member.name}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">
                      +{member.phone_number}
                    </td>
                    <td className="py-3 px-4 text-slate-600">{member.department}</td>
                    <td className="py-3 px-4 text-slate-700">
                      {member.uploaded_bills || 0} / {member.total_bills || 0}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500">
                      {formatDateTime(member.created_at)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={member.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleViewHistory(member)}
                          title="Upload History"
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <History className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(member)}
                          title="Edit"
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Edit2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(member)}
                          title={member.status === 'active' ? 'Deactivate' : 'Activate'}
                          className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50"
                        >
                          <Power className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(member)}
                          title="Delete"
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-lg font-bold text-slate-900">
                {editingMember ? 'Edit Staff Member' : 'Add Staff Member'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-4 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Staff Name</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. Rahul Sharma"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  WhatsApp Phone Number (with country code)
                </label>
                <input
                  type="text"
                  required
                  value={formData.phone_number}
                  onChange={(e) => setFormData((p) => ({ ...p, phone_number: e.target.value }))}
                  placeholder="+919876543210"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Department</label>
                <input
                  type="text"
                  value={formData.department}
                  onChange={(e) => setFormData((p) => ({ ...p, department: e.target.value }))}
                  placeholder="Accounts, Logistics, Operations..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData((p) => ({ ...p, status: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Staff'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyData && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-xl border border-slate-200 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {historyData.staff.name} — Upload History
                </h3>
                <p className="text-xs text-slate-500">+{historyData.staff.phone_number}</p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryData(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 overflow-y-auto flex-1">
              {historyData.bills.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-8">
                  No bills sent by this staff member yet.
                </p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Reference</th>
                      <th className="py-2 pr-3">Filename</th>
                      <th className="py-2 pr-3">Received</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {historyData.bills.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 pr-3 font-mono text-xs">{b.bill_reference}</td>
                        <td className="py-2.5 pr-3 max-w-xs truncate">{b.original_filename}</td>
                        <td className="py-2.5 pr-3 text-xs text-slate-500">
                          {formatDateTime(b.received_at)}
                        </td>
                        <td className="py-2.5">
                          <StatusBadge status={b.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
