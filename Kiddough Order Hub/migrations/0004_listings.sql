-- Amazon track A2 (NEXT_STEPS Decision 10, approved by the owner 2026-12-07): listings and listing issues.
-- Filled by the listing sync (SP-API Listings Items searchListingsItems); a full snapshot per account each run.

ALTER TABLE channel_listings_cache ADD COLUMN asin TEXT;
ALTER TABLE channel_listings_cache ADD COLUMN product_type TEXT;
ALTER TABLE channel_listings_cache ADD COLUMN fulfillment_channel TEXT;
ALTER TABLE channel_listings_cache ADD COLUMN quantity INTEGER;
ALTER TABLE channel_listings_cache ADD COLUMN suppressed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channel_listings_cache ADD COLUMN error_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channel_listings_cache ADD COLUMN warning_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channel_listings_cache ADD COLUMN image_url TEXT;
ALTER TABLE channel_listings_cache ADD COLUMN channel_updated_at TEXT;

CREATE TABLE channel_listing_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id),
  channel_sku TEXT NOT NULL,
  code TEXT NOT NULL,
  severity TEXT NOT NULL,
  message TEXT NOT NULL,
  categories TEXT,
  attribute_names TEXT,
  enforcement TEXT,
  fetched_at TEXT NOT NULL
);
CREATE INDEX idx_listing_issues_sku ON channel_listing_issues(channel_account_id, channel_sku);
