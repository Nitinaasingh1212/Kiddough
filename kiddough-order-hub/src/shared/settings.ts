// Settings schema (Section 16 `settings`, plus tax/legal values that must live in settings, not code).
// Money is stored in paise; the UI edits rupees.

export type SettingType = 'text' | 'textarea' | 'number' | 'boolean' | 'money' | 'time' | 'list';

export interface SettingDef {
  key: string;
  label: string;
  group: string;
  type: SettingType;
  default: unknown;
  help?: string;
}

export const SETTINGS: SettingDef[] = [
  // Company (printed on invoices)
  { key: 'company.name', label: 'Company / brand name', group: 'Company', type: 'text', default: 'KidDough' },
  { key: 'company.legal_name', label: 'Legal name', group: 'Company', type: 'text', default: '' },
  { key: 'company.gstin', label: 'GSTIN', group: 'Company', type: 'text', default: '' },
  { key: 'company.address', label: 'Registered address', group: 'Company', type: 'textarea', default: '' },
  { key: 'company.state', label: 'State (place of origin)', group: 'Company', type: 'text', default: 'Uttar Pradesh' },
  { key: 'company.state_code', label: 'GST state code', group: 'Company', type: 'text', default: '09' },
  { key: 'company.phone', label: 'Phone', group: 'Company', type: 'text', default: '' },
  { key: 'company.email', label: 'Email', group: 'Company', type: 'text', default: '' },

  // Operations
  { key: 'ops.working_hours_start', label: 'Working hours start (IST)', group: 'Operations', type: 'time', default: '09:00' },
  { key: 'ops.working_hours_end', label: 'Working hours end (IST)', group: 'Operations', type: 'time', default: '18:00' },
  { key: 'ops.due_soon_hours', label: 'Banner: dispatch-by due within (hours)', group: 'Operations', type: 'number', default: 4 },
  { key: 'ops.cutoff_warn_minutes', label: 'Banner: pickup cut-off warning (minutes)', group: 'Operations', type: 'number', default: 60 },

  // Approval checks (SPEC 6.5): a failing order goes On hold with the reason instead of being approved
  { key: 'approval.check_stock', label: 'Hold orders when the warehouse has too little stock (once stock tracking has started)', group: 'Approval', type: 'boolean', default: true },
  { key: 'approval.check_sku_mapped', label: 'Hold orders with a SKU that is not mapped', group: 'Approval', type: 'boolean', default: true },
  { key: 'approval.cod_max_paise', label: 'Hold COD orders above (₹, 0 = no limit)', group: 'Approval', type: 'money', default: 0 },
  { key: 'approval.check_risk_lists', label: 'Hold COD orders to blocked pincodes / phone numbers', group: 'Approval', type: 'boolean', default: true },
  { key: 'approval.check_duplicates', label: 'Hold possible duplicates (same phone + product within 24 h)', group: 'Approval', type: 'boolean', default: true },

  // Safety
  { key: 'safety.kill_switch', label: 'GLOBAL KILL SWITCH: pause all outbound writes and auto-approval', group: 'Safety', type: 'boolean', default: false },

  // Tax (confirm with the accountant before go-live)
  { key: 'tax.einvoicing_applicable', label: 'E-invoicing (IRN) applicable', group: 'Tax', type: 'boolean', default: false, help: 'Yes if aggregate turnover exceeded ₹5 crore in any FY since 2017-18.' },
  { key: 'tax.eway_threshold_paise', label: 'E-way bill threshold (₹)', group: 'Tax', type: 'money', default: 5000000 },

  // Reconciliation
  { key: 'recon.tolerance_paise', label: 'Mismatch tolerance (₹)', group: 'Reconciliation', type: 'money', default: 500 },
  { key: 'recon.tolerance_pct', label: 'Mismatch tolerance (%)', group: 'Reconciliation', type: 'number', default: 1 },
  { key: 'recon.missing_after_days', label: 'Flag as MISSING if unsettled after (days)', group: 'Reconciliation', type: 'number', default: 21 },

  // Privacy & retention
  { key: 'privacy.pii_retention_days', label: 'Delete buyer PII after delivery (days)', group: 'Privacy & retention', type: 'number', default: 30 },
  { key: 'privacy.label_retention_days', label: 'Delete old labels after (days)', group: 'Privacy & retention', type: 'number', default: 30 },
  { key: 'privacy.video_retention_days', label: 'Delete packing videos after (days)', group: 'Privacy & retention', type: 'number', default: 45 },

  // Integrations
  { key: 'integrations.shopify_api_version', label: 'Shopify Admin API version', group: 'Integrations', type: 'text', default: '2026-10', help: 'Use the latest stable version from shopify.dev.' },

  { key: 'integrations.initial_sync_days', label: 'First order sync: look back (days)', group: 'Integrations', type: 'number', default: 7, help: 'How far back the first sync of a new Amazon account reads orders. Later syncs continue from where the last one stopped.' },

  // Inventory
  { key: 'inventory.start_at', label: 'Stock tracking started at (UTC)', group: 'Inventory', type: 'text', default: '', help: 'Set by Inventory → "Start stock tracking". Orders placed after this (and orders open at that moment) reserve and use stock. Clear it to stop counting.' },

  // Notifications
  { key: 'notify.admin_emails', label: 'Admin alert emails (one per line)', group: 'Notifications', type: 'list', default: [] },
];

export const SETTINGS_BY_KEY: Record<string, SettingDef> = Object.fromEntries(SETTINGS.map((s) => [s.key, s]));

export function coerceSetting(def: SettingDef, value: unknown): unknown {
  switch (def.type) {
    case 'boolean':
      return value === true || value === 'true' || value === 1;
    case 'number': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`${def.label}: must be a number`);
      return n;
    }
    case 'money': {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0) throw new Error(`${def.label}: must be a non-negative amount in paise`);
      return n;
    }
    case 'time':
      if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error(`${def.label}: use HH:MM`);
      return value;
    case 'list':
      if (Array.isArray(value)) return value.map(String).map((s) => s.trim()).filter(Boolean);
      return String(value ?? '').split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
    default:
      return String(value ?? '');
  }
}
