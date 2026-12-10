-- KidDough Order Hub: channels, connectors and facilities (NEXT_STEPS.md Step 1, CHANNELS_SPEC.md §6).
-- Additive only. Decisions from NEXT_STEPS.md §2 that shape this file:
--   * INTEGER primary keys stay (no ULIDs).
--   * channel_accounts IS the channel: columns are added here, no separate channels table.
--   * Facilities = the existing locations table, extended here; no facilities table.
--   * One Amazon source per seller account: AMAZON_IN.
--   * CUSTOM / KITTING_INTERNAL are system channels with no channel_accounts rows.
-- Permissions: channel screens reuse integrations.view / integrations.manage, so no new seed rows.

-- ───────────────────────── channel_accounts → channels ─────────────────────────
-- SQLite cannot ADD COLUMN ... UNIQUE, so uniqueness comes from the index below.
ALTER TABLE channel_accounts ADD COLUMN channel_code TEXT;
ALTER TABLE channel_accounts ADD COLUMN source_code TEXT;
ALTER TABLE channel_accounts ADD COLUMN category TEXT DEFAULT 'MARKETPLACE'
  CHECK (category IN ('MARKETPLACE','WEBSTORE','ERP_OTHER','CUSTOM'));
ALTER TABLE channel_accounts ADD COLUMN default_location_id INTEGER REFERENCES locations(id);
ALTER TABLE channel_accounts ADD COLUMN auto_accept_preference TEXT DEFAULT 'MANUAL_VERIFICATION'
  CHECK (auto_accept_preference IN ('MANUAL_VERIFICATION','ACCEPT_ORDER_BY_INVENTORY','AUTO_ACCEPT_REJECT_ORDERS'));
ALTER TABLE channel_accounts ADD COLUMN setup_completed_at TEXT;

UPDATE channel_accounts SET
  channel_code = UPPER(platform) || '_' || id,
  source_code = CASE platform
    WHEN 'amazon' THEN 'AMAZON_IN'
    WHEN 'flipkart' THEN 'FLIPKART'
    WHEN 'shopify' THEN 'SHOPIFY'
    WHEN 'meesho' THEN 'MEESHO'
    WHEN 'firstcry' THEN 'FIRSTCRY'
  END,
  category = CASE platform WHEN 'shopify' THEN 'WEBSTORE' ELSE 'MARKETPLACE' END,
  setup_completed_at = CASE WHEN health_status = 'healthy' THEN created_at END;

CREATE UNIQUE INDEX idx_channel_accounts_code ON channel_accounts(channel_code);
CREATE INDEX idx_channel_accounts_source ON channel_accounts(source_code);

-- Accounts created by code that does not set channel_code yet (POST /api/integrations/accounts,
-- the demo-data route) get the same code/source/category as the backfill above.
-- The Step 3 channel routes set channel_code themselves, so this trigger then does nothing.
CREATE TRIGGER trg_channel_accounts_identity
AFTER INSERT ON channel_accounts
FOR EACH ROW WHEN NEW.channel_code IS NULL
BEGIN
  UPDATE channel_accounts SET
    channel_code = UPPER(NEW.platform) || '_' || NEW.id,
    source_code = COALESCE(NEW.source_code, CASE NEW.platform
      WHEN 'amazon' THEN 'AMAZON_IN'
      WHEN 'flipkart' THEN 'FLIPKART'
      WHEN 'shopify' THEN 'SHOPIFY'
      WHEN 'meesho' THEN 'MEESHO'
      WHEN 'firstcry' THEN 'FIRSTCRY'
    END),
    category = CASE NEW.platform WHEN 'shopify' THEN 'WEBSTORE' ELSE COALESCE(NEW.category, 'MARKETPLACE') END
  WHERE id = NEW.id;
END;

-- ───────────────────────── Connectors (CHANNELS_SPEC §4.5, §6) ─────────────────────────
CREATE TABLE channel_connectors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  connector_code TEXT NOT NULL,
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'LOCKED'
    CHECK (status IN ('LOCKED','NOT_CONFIGURED','CONNECTING','CONNECTED','FAILED','SKIPPED')),
  config_json TEXT NOT NULL DEFAULT '{}',   -- non-secret values only
  secrets_ciphertext BLOB,                  -- AES-256-GCM (Step 2); never returned by any API
  secrets_iv BLOB,
  secrets_key_version INTEGER,
  last_verified_at TEXT,
  last_error TEXT,
  detected_json TEXT,                       -- values auto-detected by verify (location ids, shop name…)
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (channel_account_id, connector_code)
);

-- Channel location/warehouse id → our location (facility). 'DEFAULT' is the fallback key.
CREATE TABLE channel_location_map (
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  channel_location_id TEXT NOT NULL,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  UNIQUE (channel_account_id, channel_location_id)
);

CREATE TABLE channel_health_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  check_code TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok IN (0,1)),
  message TEXT,
  checked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_channel_health_checks_account ON channel_health_checks(channel_account_id, checked_at);

CREATE TABLE channel_sync_stats (
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'), -- 'YYYY-MM' (IST month)
  revenue_paise INTEGER NOT NULL DEFAULT 0,
  orders_pulled INTEGER NOT NULL DEFAULT 0,
  orders_completed INTEGER NOT NULL DEFAULT 0,
  orders_failed INTEGER NOT NULL DEFAULT 0,
  last_order_sync_at TEXT,
  last_catalog_sync_at TEXT,
  products_on_channel INTEGER NOT NULL DEFAULT 0,
  products_mapped INTEGER NOT NULL DEFAULT 0,
  products_unmapped INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_account_id, period)
);

-- ───────────────────────── locations → facilities ─────────────────────────
ALTER TABLE locations ADD COLUMN code TEXT;
ALTER TABLE locations ADD COLUMN address_json TEXT;
ALTER TABLE locations ADD COLUMN state TEXT;
ALTER TABLE locations ADD COLUMN gstin TEXT;
ALTER TABLE locations ADD COLUMN pincode TEXT;
ALTER TABLE locations ADD COLUMN phone TEXT;
ALTER TABLE locations ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1));

UPDATE locations SET code = CASE name
  WHEN 'Lucknow Warehouse' THEN 'LKO-WH'
  WHEN 'Amazon FBA' THEN 'AMZ-FBA'
  WHEN 'In Transit' THEN 'IN-TRANSIT'
  WHEN 'Damaged' THEN 'DAMAGED'
  WHEN 'B2B Consignment' THEN 'B2B'
END;
-- Any location added outside the seed gets a code that is unique by construction.
UPDATE locations SET code = 'LOC-' || id WHERE code IS NULL;

CREATE UNIQUE INDEX idx_locations_code ON locations(code);

-- ───────────────────────── import_runs (Step 5 uses these) ─────────────────────────
ALTER TABLE import_runs ADD COLUMN option TEXT NOT NULL DEFAULT 'UPSERT' CHECK (option IN ('CREATE','UPDATE','UPSERT'));
ALTER TABLE import_runs ADD COLUMN error_r2_key TEXT;
