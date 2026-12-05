-- KidDough Order Hub — initial schema (SPEC.md Section 16).
-- Money: integer paise. Timestamps: UTC ISO-8601 strings (displayed in IST).
-- Additions beyond Section 16 are marked "ADDED" with the reason.


-- ───────────────────────── Users, roles, sessions ─────────────────────────
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,            -- ADDED: lower-cased trimmed name for case-insensitive login
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','packer','accounts')),
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  sound_alerts INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE roles_permissions (
  role TEXT NOT NULL,
  permission TEXT NOT NULL,
  PRIMARY KEY (role, permission)
);

-- ADDED: server-side sessions (HTTP-only cookie holds a random token; only its SHA-256 is stored).
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- ───────────────────────── Integrations ─────────────────────────
CREATE TABLE channel_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL CHECK (platform IN ('amazon','flipkart','shopify','meesho','firstcry')),
  display_name TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('api','bridge','import')),
  enabled INTEGER NOT NULL DEFAULT 1,
  dry_run INTEGER NOT NULL DEFAULT 1,
  sync_cursor TEXT,
  last_sync_at TEXT,
  last_sync_status TEXT,
  last_error TEXT,
  health_status TEXT NOT NULL DEFAULT 'unknown' CHECK (health_status IN ('unknown','healthy','unhealthy','needs_login','not_configured')),
  health_checked_at TEXT,
  pickup_cutoff_time TEXT,                  -- 'HH:MM' IST
  panel_url TEXT,
  settings_json TEXT NOT NULL DEFAULT '{}', -- ADDED: non-secret config (shop domain, sandbox flag, seller id…)
  credentials_meta_json TEXT NOT NULL DEFAULT '{}', -- ADDED: which credential fields are set + when. NEVER values.
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (platform, display_name)
);

CREATE TABLE webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id),
  event_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  processed_at TEXT,
  error TEXT,
  UNIQUE (channel_account_id, event_id)
);
CREATE INDEX idx_webhook_events_unprocessed ON webhook_events(processed_at);

CREATE TABLE couriers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  dry_run INTEGER NOT NULL DEFAULT 1,
  settings_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE courier_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  priority INTEGER NOT NULL,
  conditions_json TEXT NOT NULL DEFAULT '{}',
  courier_id INTEGER NOT NULL REFERENCES couriers(id)
);
CREATE INDEX idx_courier_rules_priority ON courier_rules(priority);

-- ───────────────────────── Catalog ─────────────────────────
CREATE TABLE master_skus (
  sku TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  barcode TEXT,
  hsn TEXT,
  gst_rate REAL,                            -- percent, e.g. 18
  weight_g INTEGER,
  length_cm REAL,
  breadth_cm REAL,
  height_cm REAL,
  is_kit INTEGER NOT NULL DEFAULT 0,
  is_spare_part INTEGER NOT NULL DEFAULT 0,
  batch_tracked INTEGER NOT NULL DEFAULT 0,
  reorder_point INTEGER,
  avg_cost_paise INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_master_skus_barcode ON master_skus(barcode);
CREATE INDEX idx_master_skus_name ON master_skus(name);

CREATE TABLE kit_components (
  kit_sku TEXT NOT NULL REFERENCES master_skus(sku),
  component_sku TEXT NOT NULL REFERENCES master_skus(sku),
  qty INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (kit_sku, component_sku),
  CHECK (kit_sku <> component_sku)
);
CREATE INDEX idx_kit_components_component ON kit_components(component_sku);

CREATE TABLE channel_listings (
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id),
  channel_sku TEXT NOT NULL,
  master_sku TEXT NOT NULL REFERENCES master_skus(sku),
  units_per_listing INTEGER NOT NULL DEFAULT 1,
  buffer INTEGER NOT NULL DEFAULT 0,
  max_qty INTEGER,
  sync_enabled INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_account_id, channel_sku)
);
CREATE INDEX idx_channel_listings_master ON channel_listings(master_sku);

CREATE TABLE channel_listings_cache (
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id),
  channel_sku TEXT NOT NULL,
  title TEXT,
  ean TEXT,
  price_paise INTEGER,
  status TEXT,
  suggested_master_sku TEXT,
  match_score REAL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (channel_account_id, channel_sku)
);

-- ───────────────────────── Locations & stock ─────────────────────────
CREATE TABLE locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('warehouse','fba','in_transit','damaged','b2b','virtual'))
);

CREATE TABLE bins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  code TEXT NOT NULL,
  barcode TEXT UNIQUE,
  pick_sequence INTEGER,
  UNIQUE (location_id, code)
);

CREATE TABLE batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  master_sku TEXT NOT NULL REFERENCES master_skus(sku),
  batch_no TEXT NOT NULL,
  mfg_date TEXT,
  expiry_date TEXT,
  UNIQUE (master_sku, batch_no)
);
CREATE INDEX idx_batches_expiry ON batches(expiry_date);

CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  master_sku TEXT NOT NULL REFERENCES master_skus(sku),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  bin_id INTEGER REFERENCES bins(id),
  batch_id INTEGER REFERENCES batches(id),
  qty_delta INTEGER NOT NULL,
  unit_cost_paise INTEGER,
  reason TEXT NOT NULL CHECK (reason IN ('sale','cancel_release','return_restock','grn','putaway','bin_transfer','transfer_out','transfer_in','kit_assembly','kit_breakup','adjustment','damaged')),
  ref_type TEXT,
  ref_id TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_stock_movements_sku ON stock_movements(master_sku, location_id);
CREATE INDEX idx_stock_movements_ref ON stock_movements(ref_type, ref_id);
CREATE INDEX idx_stock_movements_created ON stock_movements(created_at);

-- Derived cache (rebuilt nightly from stock_movements). bin_id/batch_id 0 = none, so the PK works.
CREATE TABLE stock_levels (
  master_sku TEXT NOT NULL,
  location_id INTEGER NOT NULL,
  bin_id INTEGER NOT NULL DEFAULT 0,
  batch_id INTEGER NOT NULL DEFAULT 0,
  on_hand INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (master_sku, location_id, bin_id, batch_id)
);

-- ───────────────────────── Orders ─────────────────────────
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  channel_order_id TEXT NOT NULL,
  order_type TEXT NOT NULL DEFAULT 'marketplace' CHECK (order_type IN ('marketplace','b2b','spare_part','manual')),
  order_date TEXT NOT NULL,
  dispatch_by TEXT,
  fulfillment_type TEXT,
  payment_mode TEXT CHECK (payment_mode IN ('COD','PREPAID')),
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','APPROVED','PICKING','PACKED','LABEL_READY','READY_TO_DISPATCH','HANDED_OVER','DISPATCHED','DELIVERED','ON_HOLD','CANCELLED','RETURN_REQUESTED','RETURNED','ERROR')),
  channel_status TEXT,
  hold_reasons_json TEXT NOT NULL DEFAULT '[]',
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  approval_job_id INTEGER,
  locked_by_job INTEGER,
  buyer_name TEXT,
  buyer_phone TEXT,
  buyer_gstin TEXT,
  ship_address_json TEXT,
  ship_state TEXT,
  ship_pincode TEXT,
  total_paise INTEGER NOT NULL DEFAULT 0,
  spare_part_decision TEXT CHECK (spare_part_decision IN ('free','paid')),
  original_order_id INTEGER REFERENCES orders(id),
  raw_json TEXT,
  delivered_at TEXT,
  pii_purged_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (channel_account_id, channel_order_id)
);
CREATE INDEX idx_orders_status_dispatch ON orders(status, dispatch_by);
CREATE INDEX idx_orders_dispatch ON orders(dispatch_by);
CREATE INDEX idx_orders_account ON orders(channel_account_id, status);
CREATE INDEX idx_orders_phone ON orders(buyer_phone);
CREATE INDEX idx_orders_date ON orders(order_date);
CREATE INDEX idx_orders_locked ON orders(locked_by_job);
CREATE INDEX idx_orders_pii ON orders(delivered_at, pii_purged_at);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  channel_item_id TEXT,
  channel_sku TEXT NOT NULL,
  master_sku TEXT REFERENCES master_skus(sku),
  qty INTEGER NOT NULL,
  unit_price_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT
);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE INDEX idx_order_items_master ON order_items(master_sku);
CREATE INDEX idx_order_items_unmapped ON order_items(channel_sku) WHERE master_sku IS NULL;

CREATE TABLE order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  source TEXT NOT NULL CHECK (source IN ('poll','webhook','bridge','import','user','job')),
  old_status TEXT,
  new_status TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_order_events_order ON order_events(order_id);

CREATE TABLE approval_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  priority INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  conditions_json TEXT NOT NULL DEFAULT '{}',
  schedule_json TEXT NOT NULL DEFAULT '{}',
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE risk_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('pincode','phone')),
  value TEXT NOT NULL,
  reason TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (type, value)
);

-- ───────────────────────── Shipping ─────────────────────────
CREATE TABLE shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  channel_shipment_id TEXT,
  courier_id INTEGER REFERENCES couriers(id),
  awb TEXT,
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED','AWB_ASSIGNED','PICKUP_SCHEDULED','PICKED_UP','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','NDR','RTO_INITIATED','RTO_IN_TRANSIT','RTO_DELIVERED','LOST','CANCELLED')),
  weight_g INTEGER,
  dims_json TEXT,
  box_type TEXT,
  label_r2_key TEXT,
  manifest_id INTEGER,
  packed_by INTEGER REFERENCES users(id),
  packed_at TEXT,
  dispatched_at TEXT,
  delivered_at TEXT,
  last_tracking_json TEXT
);
CREATE INDEX idx_shipments_order ON shipments(order_id);
CREATE INDEX idx_shipments_awb ON shipments(awb);
CREATE INDEX idx_shipments_channel ON shipments(channel_shipment_id);
CREATE INDEX idx_shipments_status ON shipments(status);

CREATE TABLE tracking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id INTEGER NOT NULL REFERENCES shipments(id),
  status TEXT NOT NULL,
  raw_status TEXT,
  location TEXT,
  event_time TEXT NOT NULL,
  UNIQUE (shipment_id, raw_status, event_time)
);

CREATE TABLE ndr_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id INTEGER NOT NULL REFERENCES shipments(id),
  reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  action TEXT CHECK (action IN ('reattempt','rto')),
  status TEXT NOT NULL DEFAULT 'open',
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_ndr_status ON ndr_cases(status);

-- ───────────────────────── Warehouse ─────────────────────────
CREATE TABLE pick_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('batch','wave')),
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  status TEXT NOT NULL DEFAULT 'open',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE pick_batch_orders (
  pick_batch_id INTEGER NOT NULL REFERENCES pick_batches(id),
  order_id INTEGER NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL DEFAULT 'pending',
  PRIMARY KEY (pick_batch_id, order_id)
);
CREATE INDEX idx_pick_batch_orders_order ON pick_batch_orders(order_id);

CREATE TABLE handover_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  courier_or_channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  expected_count INTEGER NOT NULL DEFAULT 0,
  scanned_count INTEGER NOT NULL DEFAULT 0,
  manifest_r2_key TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at TEXT
);

-- ───────────────────────── Returns & claims ─────────────────────────
CREATE TABLE returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id),
  source TEXT NOT NULL CHECK (source IN ('customer','rto')),
  channel_return_id TEXT,
  return_awb TEXT,
  status TEXT NOT NULL DEFAULT 'EXPECTED' CHECK (status IN ('EXPECTED','IN_TRANSIT','RECEIVED','QC_DONE','RESTOCKED','CLAIM_RAISED','CLOSED')),
  expected_items_json TEXT,
  received_at TEXT,
  received_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_returns_order ON returns(order_id);
CREATE INDEX idx_returns_awb ON returns(return_awb);
CREATE INDEX idx_returns_status ON returns(status);

CREATE TABLE return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id INTEGER NOT NULL REFERENCES returns(id),
  master_sku TEXT REFERENCES master_skus(sku),
  qty INTEGER NOT NULL,
  qc_grade TEXT CHECK (qc_grade IN ('GOOD','DAMAGED','WRONG_ITEM','MISSING','USED')),
  photo_r2_keys TEXT,
  restock_bin_id INTEGER REFERENCES bins(id)
);
CREATE INDEX idx_return_items_return ON return_items(return_id);

CREATE TABLE claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  order_id INTEGER REFERENCES orders(id),
  return_id INTEGER REFERENCES returns(id),
  type TEXT NOT NULL,
  amount_paise INTEGER NOT NULL DEFAULT 0,
  evidence_json TEXT,
  deadline TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_claims_deadline ON claims(status, deadline);

-- ───────────────────────── Invoicing & GST ─────────────────────────
CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('invoice','credit_note','challan')),
  series TEXT NOT NULL,
  number INTEGER NOT NULL,
  fy TEXT NOT NULL,                         -- e.g. '2026-27'
  order_id INTEGER REFERENCES orders(id),
  original_invoice_id INTEGER REFERENCES invoices(id), -- ADDED: credit note → original invoice link (Section 13)
  buyer_json TEXT,
  place_of_supply TEXT,
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0,
  igst_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  irn TEXT,
  ack_no TEXT,
  qr_data TEXT,
  pdf_r2_key TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0,
  cancel_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (doc_type, series, fy, number)
);
CREATE INDEX idx_invoices_order ON invoices(order_id);

-- ADDED: gapless number counters per document type / series / FY.
CREATE TABLE invoice_counters (
  doc_type TEXT NOT NULL,
  series TEXT NOT NULL,
  fy TEXT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (doc_type, series, fy)
);

CREATE TABLE invoice_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  master_sku TEXT,
  hsn TEXT,
  qty INTEGER NOT NULL,
  rate_paise INTEGER NOT NULL,
  gst_rate REAL NOT NULL,
  taxable_paise INTEGER NOT NULL,
  tax_paise INTEGER NOT NULL
);
CREATE INDEX idx_invoice_lines_invoice ON invoice_lines(invoice_id);

CREATE TABLE eway_bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  value_paise INTEGER NOT NULL,
  transporter TEXT,
  vehicle_no TEXT,
  ewb_no TEXT,
  valid_until TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
);

-- ───────────────────────── Reconciliation ─────────────────────────
CREATE TABLE settlement_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  period_from TEXT,
  period_to TEXT,
  r2_key TEXT,
  imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE settlement_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL REFERENCES settlement_files(id),
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  channel_order_id TEXT,
  line_type TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  raw_json TEXT
);
CREATE INDEX idx_settlement_lines_order ON settlement_lines(channel_account_id, channel_order_id);

CREATE TABLE recon_orders (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id),
  expected_paise INTEGER,
  received_paise INTEGER,
  diff_paise INTEGER,
  status TEXT NOT NULL CHECK (status IN ('PENDING_SETTLEMENT','SETTLED_OK','SHORT_PAID','OVERPAID','MISSING','DISPUTED')),
  last_computed_at TEXT
);
CREATE INDEX idx_recon_status ON recon_orders(status);

CREATE TABLE fee_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  category TEXT,
  rule_json TEXT NOT NULL,
  valid_from TEXT,
  valid_to TEXT
);

CREATE TABLE disputes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id),
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  amount_paise INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  evidence_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── Purchase & B2B ─────────────────────────
CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  country TEXT NOT NULL DEFAULT 'IN',
  gstin TEXT,
  default_lead_time_days INTEGER,
  contact_json TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  po_number TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SENT','PARTIALLY_RECEIVED','RECEIVED','CLOSED')),
  currency TEXT NOT NULL DEFAULT 'INR',
  expected_arrival TEXT,
  shipment_notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_po_status ON purchase_orders(status);

CREATE TABLE po_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  master_sku TEXT NOT NULL REFERENCES master_skus(sku),
  qty INTEGER NOT NULL,
  received_qty INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL,         -- minor units of the PO currency (paise for INR, cents for USD/CNY…)
  currency TEXT NOT NULL DEFAULT 'INR'
);
CREATE INDEX idx_po_lines_po ON po_lines(po_id);
CREATE INDEX idx_po_lines_sku ON po_lines(master_sku);

CREATE TABLE grns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  po_id INTEGER REFERENCES purchase_orders(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  status TEXT NOT NULL DEFAULT 'draft',
  approved_by INTEGER REFERENCES users(id),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE grn_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grn_id INTEGER NOT NULL REFERENCES grns(id),
  po_line_id INTEGER REFERENCES po_lines(id),
  master_sku TEXT NOT NULL REFERENCES master_skus(sku),
  received_qty INTEGER NOT NULL DEFAULT 0,
  damaged_qty INTEGER NOT NULL DEFAULT 0,
  short_qty INTEGER NOT NULL DEFAULT 0,
  unit_cost_paise INTEGER,
  batch_id INTEGER REFERENCES batches(id),
  putaway_qty INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_grn_lines_grn ON grn_lines(grn_id);

CREATE TABLE work_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('assembly','breakup')),
  kit_sku TEXT NOT NULL REFERENCES master_skus(sku),
  qty INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);

CREATE TABLE b2b_customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  gstin TEXT,
  state TEXT,
  billing_address_json TEXT,
  shipping_address_json TEXT,
  contact_json TEXT,
  price_list_id INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE price_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  currency TEXT NOT NULL DEFAULT 'INR'
);

CREATE TABLE price_list_items (
  price_list_id INTEGER NOT NULL REFERENCES price_lists(id),
  master_sku TEXT NOT NULL REFERENCES master_skus(sku),
  price_paise INTEGER NOT NULL,
  PRIMARY KEY (price_list_id, master_sku)
);

CREATE TABLE stock_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_location_id INTEGER NOT NULL REFERENCES locations(id),
  to_location_id INTEGER NOT NULL REFERENCES locations(id),
  status TEXT NOT NULL DEFAULT 'draft',
  lines_json TEXT NOT NULL DEFAULT '[]',
  challan_invoice_id INTEGER REFERENCES invoices(id),
  reference TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  dispatched_at TEXT,
  received_at TEXT
);

CREATE TABLE cycle_counts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  scope TEXT NOT NULL CHECK (scope IN ('bin','sku')),
  status TEXT NOT NULL DEFAULT 'open',
  created_by INTEGER REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at TEXT
);

CREATE TABLE cycle_count_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cycle_count_id INTEGER NOT NULL REFERENCES cycle_counts(id),
  bin_id INTEGER REFERENCES bins(id),
  master_sku TEXT NOT NULL REFERENCES master_skus(sku),
  batch_id INTEGER REFERENCES batches(id),
  expected_qty INTEGER NOT NULL,
  counted_qty INTEGER,
  counted_by INTEGER REFERENCES users(id)
);
CREATE INDEX idx_cycle_count_lines_cc ON cycle_count_lines(cycle_count_id);

-- ───────────────────────── Jobs, bridge, API, audit, settings ─────────────────────────
CREATE TABLE bridge_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id),
  type TEXT NOT NULL CHECK (type IN ('fetch_orders','accept_orders','download_labels','generate_manifest','fetch_returns','download_payments','upload_inventory','smoke_test')),
  payload_json TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  screenshots_json TEXT,
  result_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT
);
CREATE INDEX idx_bridge_jobs_account_status ON bridge_jobs(channel_account_id, status);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  ref TEXT,
  created_by INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','finished','failed','cancelled')),
  total INTEGER NOT NULL DEFAULT 0,
  succeeded INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  dry_run INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT
);
CREATE INDEX idx_jobs_status ON jobs(status, created_at);

CREATE TABLE job_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,      -- ADDED: surrogate key for retries
  job_id INTEGER NOT NULL REFERENCES jobs(id),
  item_ref TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  request_json TEXT,
  response_json TEXT,
  error TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_job_items_job ON job_items(job_id, status);

CREATE TABLE api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_audit_created ON audit_log(created_at);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX idx_audit_user ON audit_log(user_id, created_at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ADDED: saved column mappings for the generic import (Section 7.6: "mapping saved per source and file type").
CREATE TABLE import_mappings (
  target TEXT NOT NULL,
  source TEXT NOT NULL,
  mapping_json TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (target, source)
);

-- ADDED: record of every import run (file in R2, row counts, who/when).
CREATE TABLE import_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target TEXT NOT NULL,
  source TEXT NOT NULL,
  file_name TEXT,
  r2_key TEXT,
  total_rows INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── Seed data ─────────────────────────
INSERT INTO locations (name, type) VALUES
  ('Lucknow Warehouse', 'warehouse'),
  ('Amazon FBA', 'fba'),
  ('In Transit', 'in_transit'),
  ('Damaged', 'damaged'),
  ('B2B Consignment', 'b2b');

INSERT INTO roles_permissions (role, permission) VALUES
  ('admin', '*'),
  -- manager: orders, shipping, returns, inward, purchase, B2B, reports; no settings or users
  ('manager', 'dashboard.view'), ('manager', 'orders.view'), ('manager', 'orders.approve'), ('manager', 'orders.hold'),
  ('manager', 'catalog.view'), ('manager', 'catalog.edit'), ('manager', 'import.run'),
  ('manager', 'integrations.view'), ('manager', 'shipping.manage'), ('manager', 'returns.manage'),
  ('manager', 'inward.manage'), ('manager', 'purchase.manage'), ('manager', 'b2b.manage'),
  ('manager', 'reports.view'), ('manager', 'jobs.view'), ('manager', 'inventory.view'),
  ('manager', 'warehouse.pick'), ('manager', 'warehouse.pack'), ('manager', 'warehouse.handover'),
  -- packer: pick, pack, handover, return receiving, putaway; read-only orders
  ('packer', 'dashboard.view'), ('packer', 'orders.view'), ('packer', 'catalog.view'), ('packer', 'inventory.view'),
  ('packer', 'warehouse.pick'), ('packer', 'warehouse.pack'), ('packer', 'warehouse.handover'),
  ('packer', 'returns.receive'), ('packer', 'inward.putaway'),
  -- accounts: invoices, GST exports, reconciliation, disputes; read-only orders
  ('accounts', 'dashboard.view'), ('accounts', 'orders.view'), ('accounts', 'catalog.view'),
  ('accounts', 'invoices.manage'), ('accounts', 'gst.export'), ('accounts', 'recon.manage'),
  ('accounts', 'disputes.manage'), ('accounts', 'reports.view');
