"""SQLite record of every mail the pipeline has fetched, so nothing is handled twice.

A mail is known by (folder, UIDVALIDITY, UID), which IMAP guarantees is unique, and also by its
Message-ID. The database lives next to this file as mail.db and is git-ignored: it holds the
client's mail.
"""

import json
import sqlite3
from datetime import datetime
from pathlib import Path

DB = Path(__file__).resolve().parent / "mail.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS mails (
  id            INTEGER PRIMARY KEY,
  folder        TEXT NOT NULL,
  uidvalidity   INTEGER NOT NULL,
  uid           INTEGER NOT NULL,
  message_id    TEXT,
  received      TEXT,            -- ISO date-time, local time
  from_name     TEXT,
  from_addr     TEXT,
  to_addr       TEXT,
  subject       TEXT,
  body          TEXT,            -- plain text, cut to 20,000 characters
  size          INTEGER,
  gmail_labels  TEXT,
  bulk          INTEGER,         -- 1 if it has List-Unsubscribe or Precedence: bulk (newsletters)
  fetched_at    TEXT NOT NULL,
  -- filled by the rules (run again with --reclassify after changing rules.py)
  category      TEXT,            -- supplier, shipping, payment, inventory, delivery, returns, other
  supplier      TEXT,            -- supplier id from public/js/data.js, or a forwarder/bank/courier name
  ref_type      TEXT,            -- order, newOrder, awb, amazonOrder, or NULL
  ref_value     TEXT,
  ref_link      TEXT,
  pi_number     TEXT,
  pi_source     TEXT,            -- subject, filename, pdf, xlsx, body
  status        TEXT,            -- proposal, filed, needs_review, ignored
  why           TEXT,            -- one line: why this status
  found         TEXT,            -- JSON list of phrases the rules matched
  proposals     TEXT,            -- JSON list, same shape as the website's mail proposals
  classified_at TEXT,
  UNIQUE (folder, uidvalidity, uid)
);
CREATE INDEX IF NOT EXISTS mails_msgid ON mails (message_id);
CREATE TABLE IF NOT EXISTS attachments (
  id           INTEGER PRIMARY KEY,
  mail_id      INTEGER NOT NULL REFERENCES mails (id),
  filename     TEXT,
  content_type TEXT,
  size         INTEGER,
  sha256       TEXT,
  path         TEXT,             -- where it was saved on this computer
  text         TEXT,             -- text read from a PDF or Excel file, cut to 20,000 characters
  text_note    TEXT              -- e.g. "scanned PDF, no text"
);
CREATE TABLE IF NOT EXISTS runs (
  id          INTEGER PRIMARY KEY,
  started_at  TEXT,
  finished_at TEXT,
  folder      TEXT,
  query       TEXT,
  matched     INTEGER,
  new_mails   INTEGER,
  skipped     INTEGER,
  errors      TEXT
);
"""


def connect():
    db = sqlite3.connect(DB)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    cols = {r["name"] for r in db.execute("PRAGMA table_info(mails)")}
    for col in ("return_status", "sender_kind", "return_details"):        # added after the first version
        if col not in cols:
            db.execute(f"ALTER TABLE mails ADD COLUMN {col} TEXT")
    return db


def now():
    return datetime.now().isoformat(timespec="seconds")


def known_uids(db, folder, uidvalidity):
    rows = db.execute("SELECT uid FROM mails WHERE folder = ? AND uidvalidity = ?", (folder, uidvalidity))
    return {r["uid"] for r in rows}


def known_message_ids(db):
    return {r[0] for r in db.execute("SELECT message_id FROM mails WHERE message_id IS NOT NULL")}


def add_mail(db, m):
    cur = db.execute(
        """INSERT INTO mails (folder, uidvalidity, uid, message_id, received, from_name, from_addr, to_addr,
                              subject, body, size, gmail_labels, bulk, fetched_at)
           VALUES (:folder, :uidvalidity, :uid, :message_id, :received, :from_name, :from_addr, :to_addr,
                   :subject, :body, :size, :gmail_labels, :bulk, :fetched_at)""", m)
    return cur.lastrowid


def add_attachment(db, a):
    db.execute(
        """INSERT INTO attachments (mail_id, filename, content_type, size, sha256, path, text, text_note)
           VALUES (:mail_id, :filename, :content_type, :size, :sha256, :path, :text, :text_note)""", a)


def save_result(db, mail_id, r):
    db.execute(
        """UPDATE mails SET category = ?, supplier = ?, ref_type = ?, ref_value = ?, ref_link = ?, pi_number = ?,
                            pi_source = ?, status = ?, why = ?, found = ?, proposals = ?, classified_at = ?,
                            return_status = ?, sender_kind = ?, return_details = ?
           WHERE id = ?""",
        (r["category"], r["supplier"], r["ref"]["type"], r["ref"]["value"], r["ref"]["link"], r["pi_number"],
         r["pi_source"], r["status"], r["why"], json.dumps(r["found"]), json.dumps(r["proposals"]), now(),
         r.get("return_status"), r.get("sender_kind"),
         json.dumps(r["return_details"]) if r.get("return_details") else None, mail_id))


def attachments_of(db, mail_id):
    return [dict(r) for r in db.execute("SELECT * FROM attachments WHERE mail_id = ?", (mail_id,))]
