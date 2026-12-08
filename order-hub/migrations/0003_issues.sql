-- Amazon track A1 (NEXT_STEPS Decision 10, approved by the owner 2026-12-07): Issues / Tickets.
-- Marketplaces have no API to open seller-support cases, so the team records each case here: linked to an
-- order and/or channel account, with the channel's case id, a status, a follow-up date and a notes timeline.

CREATE TABLE issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other'
    CHECK (category IN ('order','shipment','return','payment','listing','inventory','account','other')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','waiting_channel','waiting_us','resolved','closed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  order_id INTEGER REFERENCES orders(id),
  master_sku TEXT,
  external_case_id TEXT,
  follow_up_at TEXT,
  assigned_to INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT
);
CREATE INDEX idx_issues_status ON issues(status, follow_up_at);
CREATE INDEX idx_issues_order ON issues(order_id);
CREATE INDEX idx_issues_case ON issues(channel_account_id, external_case_id);

CREATE TABLE issue_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  user_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note','status','change')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_issue_notes_issue ON issue_notes(issue_id, id);

-- admin has '*'. Managers raise and work issues; packers can see them (e.g. a damaged-return case).
INSERT INTO roles_permissions (role, permission) VALUES
  ('manager', 'issues.view'), ('manager', 'issues.manage'),
  ('packer', 'issues.view');
