import { useEffect, useState } from 'react';
import {
  Save,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Loader2,
  KeyRound,
} from 'lucide-react';
import {
  fetchSettings,
  updateSettings,
  extractErrorMessage,
} from '../services/apiClient';

const MIME_OPTIONS = [
  { value: 'application/pdf', label: 'PDF (application/pdf)' },
  { value: 'image/jpeg', label: 'JPEG (image/jpeg)' },
  { value: 'image/jpg', label: 'JPG (image/jpg)' },
  { value: 'image/png', label: 'PNG (image/png)' },
];

export default function SettingsPage() {
  const [form, setForm] = useState({
    whatsapp_phone_number_id: '',
    meta_graph_version: 'v21.0',
    google_drive_folder_id: '',
    google_drive_destination_folder: 'Business Bills',
    max_file_size_mb: 15,
    allowed_mime_types: ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'],
    require_registered_staff: true,
    enable_whatsapp_confirmations: false,
  });
  const [credStatus, setCredStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const res = await fetchSettings();
        if (res.settings) setForm(res.settings);
        setCredStatus(res.credentialsStatus || null);
      } catch (err) {
        setError(extractErrorMessage(err, 'Failed to load settings'));
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  function toggleMime(mime) {
    setForm((prev) => {
      const exists = prev.allowed_mime_types.includes(mime);
      const next = exists
        ? prev.allowed_mime_types.filter((m) => m !== mime)
        : [...prev.allowed_mime_types, mime];
      return { ...prev, allowed_mime_types: next };
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await updateSettings(form);
      setForm(res.settings);
      setNotice('Settings saved successfully.');
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="p-16 flex items-center justify-center gap-2 text-slate-500 text-sm">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
        Loading configuration...
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">System Settings</h2>
        <p className="text-sm text-slate-500 mt-1">
          Configure WhatsApp Cloud API routing, Google Drive destination folders, and file guardrails.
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

      {/* Server-side secret readiness */}
      {credStatus && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-3">
            <KeyRound className="h-4 w-4 text-emerald-600" />
            Server Environment Credentials (Read-Only Status)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {[
              ['WhatsApp Access Token', credStatus.hasWhatsappAccessToken],
              ['Meta App Secret', credStatus.hasMetaAppSecret],
              ['Webhook Verify Token', credStatus.hasVerifyToken],
              ['Google Service Account', credStatus.hasGoogleServiceAccount],
            ].map(([label, ok]) => (
              <div
                key={label}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 flex items-center justify-between"
              >
                <span className="text-slate-600">{label}</span>
                <span className={`font-semibold ${ok ? 'text-emerald-700' : 'text-amber-600'}`}>
                  {ok ? 'Set' : 'Missing'}
                </span>
              </div>
            ))}
          </div>
          {credStatus.serviceAccountClientEmail && (
            <p className="mt-3 text-xs text-slate-500">
              Service Account Email:{' '}
              <code className="text-slate-700">{credStatus.serviceAccountClientEmail}</code> — make
              sure your target Google Drive folder is shared with this address (Editor).
            </p>
          )}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm space-y-5"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              WhatsApp Phone Number ID
            </label>
            <input
              type="text"
              value={form.whatsapp_phone_number_id}
              onChange={(e) =>
                setForm((p) => ({ ...p, whatsapp_phone_number_id: e.target.value }))
              }
              placeholder="e.g. 123456789012345"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Meta Graph API Version
            </label>
            <input
              type="text"
              value={form.meta_graph_version}
              onChange={(e) => setForm((p) => ({ ...p, meta_graph_version: e.target.value }))}
              placeholder="v21.0"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Google Drive Root Folder ID
            </label>
            <input
              type="text"
              value={form.google_drive_folder_id}
              onChange={(e) => setForm((p) => ({ ...p, google_drive_folder_id: e.target.value }))}
              placeholder="1AbCdEfGhIjKlMnOpQrStUvWxYz"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Destination Parent Folder Name
            </label>
            <input
              type="text"
              value={form.google_drive_destination_folder}
              onChange={(e) =>
                setForm((p) => ({ ...p, google_drive_destination_folder: e.target.value }))
              }
              placeholder="Business Bills"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Maximum File Size (MB)
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={form.max_file_size_mb}
              onChange={(e) =>
                setForm((p) => ({ ...p, max_file_size_mb: Number(e.target.value) }))
              }
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">
            Allowed MIME Types
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {MIME_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className="flex items-center gap-2.5 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm cursor-pointer hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={form.allowed_mime_types.includes(opt.value)}
                  onChange={() => toggleMime(opt.value)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-200">
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-900">
                Strict Staff Authorization (Database Only)
              </p>
              <p className="text-xs text-slate-500">
                When enabled, only active staff registered in Staff Management may upload bills.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.require_registered_staff}
              onChange={(e) =>
                setForm((p) => ({ ...p, require_registered_staff: e.target.checked }))
              }
              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
          </label>

          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-900">
                Send WhatsApp Upload Confirmations
              </p>
              <p className="text-xs text-slate-500">
                Reply automatically via WhatsApp Cloud API when a bill succeeds or fails.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.enable_whatsapp_confirmations}
              onChange={(e) =>
                setForm((p) => ({ ...p, enable_whatsapp_confirmations: e.target.checked }))
              }
              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
          </label>
        </div>

        <div className="flex items-center justify-between pt-3 border-t border-slate-200">
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Secrets stay strictly on the server inside <code className="text-slate-700">.env</code>
          </span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
