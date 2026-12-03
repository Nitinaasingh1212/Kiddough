"""Fetch, save and classify the mailbox in .env. Read-only on the mailbox.

    py run.py                       last 30 days of INBOX (Gmail: skips Promotions and Social)
    py run.py --days 90             a longer window
    py run.py --folder "[Gmail]/All Mail"   every mail, archived ones too
    py run.py --folders             list the mailbox's folders and how many mails each has
    py run.py --reclassify          run the rules again on mails already fetched (after editing rules.py)

What it writes, all on this computer and all git-ignored:
    mail.db                  every mail fetched, its attachments and how it was classified
    attachments/YYYY-MM/     the attachment files
    out/mails.csv            one row per mail, to open in Excel
    out/mails.json           the relevant mails in the shape the website's Mails screen uses
It never marks mail as read, moves, labels, deletes, drafts or sends anything.
"""

import argparse
import csv
import hashlib
import html
import io
import json
import re
import sys
from collections import Counter
from datetime import date, timedelta
from email.utils import parseaddr, parsedate_to_datetime
from pathlib import Path

import inbox
import rules
import store

HERE = Path(__file__).resolve().parent


def data_dir():
    """MAIL_DATA_DIR in .env, if set: where mail.db, attachments/ and out/ go. Default: this folder.
    Set it to a folder outside OneDrive so the client's mail isn't synced to the cloud."""
    import os
    if os.environ.get("MAIL_DATA_DIR"):
        return Path(os.environ["MAIL_DATA_DIR"])
    for env in (HERE / ".env", HERE.parent / ".env"):
        if env.exists():
            for line in env.read_text(encoding="utf-8-sig").splitlines():
                k, _, v = line.partition("=")
                if k.strip() == "MAIL_DATA_DIR" and v.strip():
                    return Path(v.strip().strip('"').strip("'"))
    return HERE


DATA = data_dir()
ATTACH = DATA / "attachments"
OUT = DATA / "out"
store.DB = DATA / "mail.db"
MAX_FETCH_BYTES = 30 * 1024 * 1024   # bigger mails are recorded from their headers only
TEXT_CAP = 20000


# ------------------------------------------------------------ reading one mail
def body_text(msg):
    plain, htmls = [], []
    for part in msg.walk():
        if part.is_multipart() or part.get_filename():
            continue
        ctype = part.get_content_type()
        if ctype not in ("text/plain", "text/html"):
            continue
        try:
            text = part.get_content()
        except Exception:
            text = (part.get_payload(decode=True) or b"").decode("utf-8", "replace")
        (plain if ctype == "text/plain" else htmls).append(text)
    if plain:
        text = "\n".join(plain)
    else:
        text = "\n".join(htmls)
        text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", text)
        text = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</tr>", "\n", text)
        text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    return re.sub(r"\n\s*\n+", "\n", text).strip()[:TEXT_CAP]


def read_attachment_text(name, data):
    low = (name or "").lower()
    try:
        if low.endswith(".pdf"):
            import pdfplumber
            with pdfplumber.open(io.BytesIO(data)) as pdf:
                text = "\n".join((p.extract_text() or "") for p in pdf.pages[:6])
            return (text[:TEXT_CAP], None) if text.strip() else (None, "scanned PDF with no text: needs OCR or AI to read")
        if low.endswith((".xlsx", ".xlsm")):
            import openpyxl
            wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
            lines = []
            for ws in wb.worksheets[:3]:
                for row in ws.iter_rows(max_row=400, values_only=True):
                    cells = [str(c) for c in row if c not in (None, "")]
                    if cells:
                        lines.append(" | ".join(cells))
            return "\n".join(lines)[:TEXT_CAP], None
        if low.endswith(".xls"):
            import xlrd
            book = xlrd.open_workbook(file_contents=data)
            lines = []
            for sh in book.sheets()[:3]:
                for i in range(min(sh.nrows, 400)):
                    cells = [str(c) for c in sh.row_values(i) if c not in (None, "")]
                    if cells:
                        lines.append(" | ".join(cells))
            return "\n".join(lines)[:TEXT_CAP], None
        if low.endswith((".csv", ".txt")):
            return data.decode("utf-8", "replace")[:TEXT_CAP], None
        if low.endswith((".jpg", ".jpeg", ".png", ".heic", ".webp")):
            return None, "image: needs OCR or AI to read"
    except Exception as exc:
        return None, f"could not read ({type(exc).__name__})"
    return None, None


def safe_name(name):
    name = re.sub(r"[^\w.\- ()]+", "_", name or "file").strip(" .") or "file"
    return name[:120]


def save_attachments(db, mail_id, msg, month):
    saved = 0
    folder = ATTACH / month
    for n, part in enumerate(msg.walk()):
        name = part.get_filename()
        if not name or part.is_multipart():
            continue
        data = part.get_payload(decode=True) or b""
        inline = (part.get("Content-Disposition") or "").lower().startswith("inline")
        if part.get_content_maintype() == "image" and (inline or part.get("Content-ID") or len(data) < 40_000):
            continue   # signature logos, pasted icons and pictures inside the mail text
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{mail_id}_{n}_{safe_name(name)}"
        path.write_bytes(data)
        text, note = read_attachment_text(name, data)
        store.add_attachment(db, {"mail_id": mail_id, "filename": name, "content_type": part.get_content_type(),
                                  "size": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                                  "path": str(path.relative_to(DATA)), "text": text, "text_note": note})
        saved += 1
    return saved


# ------------------------------------------------------------ fetching
def fetch(db, imap, cfg, folder, days, include_all, limit):
    uidvalidity = inbox.open_folder(imap, folder)
    gmail = "gmail" in cfg["imap_host"]
    if gmail:
        query = f"newer_than:{days}d" + ("" if include_all else " -category:promotions -category:social")
        uids = inbox.gmail_raw(imap, query)
    else:
        query = f"SINCE {(date.today() - timedelta(days=days)).strftime('%d-%b-%Y')}"
        uids = inbox.search(imap, query)
    known = store.known_uids(db, folder, uidvalidity)
    known_ids = store.known_message_ids(db)
    new = [u for u in uids if u not in known]
    if limit:
        new = new[-limit:]
    print(f"{folder}: {len(uids)} mails match ({query}); {len(uids) - len(new)} already in mail.db; fetching {len(new)}")
    sizes = inbox.fetch_sizes(imap, new) if new else {}
    run = db.execute("INSERT INTO runs (started_at, folder, query, matched) VALUES (?, ?, ?, ?)",
                     (store.now(), folder, query, len(uids))).lastrowid
    added, skipped, errors, new_ids = 0, 0, [], []
    for i, uid in enumerate(new, 1):
        try:
            if sizes.get(uid, 0) > MAX_FETCH_BYTES:
                skipped += 1
                errors.append(f"uid {uid}: {sizes[uid] // 1048576} MB, not fetched")
                continue
            msg, size, labels = inbox.fetch_message(imap, uid)
            if msg is None:
                errors.append(f"uid {uid}: could not fetch"); continue
            mid = (msg.get("Message-ID") or "").strip() or None
            if mid and mid in known_ids:
                skipped += 1; continue
            try:
                received = parsedate_to_datetime(msg["Date"]).astimezone().replace(tzinfo=None).isoformat(timespec="minutes")
            except Exception:
                received = None
            name, addr = parseaddr(str(msg.get("From") or ""))
            bulk = 1 if msg.get("List-Unsubscribe") or (msg.get("Precedence") or "").lower() in ("bulk", "list", "junk") else 0
            mail_id = store.add_mail(db, {
                "folder": folder, "uidvalidity": uidvalidity, "uid": uid, "message_id": mid, "received": received,
                "from_name": name, "from_addr": addr.lower(), "to_addr": str(msg.get("To") or "")[:500],
                "subject": str(msg.get("Subject") or "")[:500], "body": body_text(msg), "size": size,
                "gmail_labels": labels, "bulk": bulk, "fetched_at": store.now()})
            save_attachments(db, mail_id, msg, (received or store.now())[:7])
            db.commit()
            known_ids.add(mid)
            new_ids.append(mail_id)
            added += 1
            if i % 25 == 0:
                print(f"  {i}/{len(new)} fetched")
        except Exception as exc:
            errors.append(f"uid {uid}: {type(exc).__name__}: {exc}")
    db.execute("UPDATE runs SET finished_at = ?, new_mails = ?, skipped = ?, errors = ? WHERE id = ?",
               (store.now(), added, skipped, json.dumps(errors), run))
    db.commit()
    return new_ids, errors


# ------------------------------------------------------------ classifying and reporting
def reread_attachments(db):
    """Reads saved attachments that have no text yet (e.g. .xls files from before .xls support)."""
    done = 0
    for a in db.execute("SELECT id, filename, path FROM attachments WHERE text IS NULL").fetchall():
        f = DATA / a["path"]
        if f.exists():
            text, note = read_attachment_text(a["filename"], f.read_bytes())
            db.execute("UPDATE attachments SET text = ?, text_note = ? WHERE id = ?", (text, note, a["id"]))
            done += bool(text)
    db.commit()
    return done


def classify(db, ids):
    ref = rules.load_reference()
    for mid in ids:
        m = dict(db.execute("SELECT * FROM mails WHERE id = ?", (mid,)).fetchone())
        store.save_result(db, mid, rules.classify(m, store.attachments_of(db, mid), ref))
    db.commit()


def supplier_name(sid, ref):
    s = next((x for x in ref["suppliers"] if x["id"] == sid), None)
    return s["name"] if s else sid


def report(db, ids):
    ref = rules.load_reference()
    if not ids:
        print("No mails to report.")
        return
    q = ",".join("?" * len(ids))
    rows = [dict(r) for r in db.execute(f"SELECT * FROM mails WHERE id IN ({q}) ORDER BY received DESC", ids)]
    for r in rows:
        r["attachments"] = store.attachments_of(db, r["id"])
        r["proposals"] = json.loads(r["proposals"] or "[]")
        r["found"] = json.loads(r["found"] or "[]")

    OUT.mkdir(exist_ok=True)
    with open(OUT / "mails.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["Received", "From", "Address", "Subject", "Category", "Supplier", "Status", "Why", "Linked to",
                    "PI number", "PI found in", "Proposals", "Attachments"])
        for r in rows:
            w.writerow([r["received"], r["from_name"], r["from_addr"], r["subject"], r["category"],
                        supplier_name(r["supplier"], ref) if r["supplier"] else "", r["status"], r["why"],
                        f"{r['ref_type']}: {r['ref_value']}" if r["ref_type"] else "", r["pi_number"] or "", r["pi_source"] or "",
                        "; ".join(describe(p) for p in r["proposals"]), "; ".join(a["filename"] for a in r["attachments"])])
    site = [{"id": f"mail-{r['id']}", "category": r["category"],
             "from": supplier_name(r["supplier"], ref) if r["supplier"] in [s["id"] for s in ref["suppliers"]] else (r["from_name"] or r["from_addr"]),
             "subject": r["subject"], "received": r["received"], "snippet": (r["body"] or "")[:200],
             "attachments": [a["filename"] for a in r["attachments"]],
             "ref": {"type": r["ref_type"], "value": r["ref_value"], "link": r["ref_link"]},
             "found": r["found"], "proposals": r["proposals"], "status": r["status"], "why": r["why"]}
            for r in rows if r["status"] != "ignored"]
    (OUT / "mails.json").write_text(json.dumps(site, indent=1, ensure_ascii=False), encoding="utf-8")

    print(f"\n=== {len(rows)} mails ===")
    print("By status:   " + ", ".join(f"{k} {v}" for k, v in Counter(r["status"] for r in rows).most_common()))
    print("By category: " + ", ".join(f"{k} {v}" for k, v in Counter(r["category"] for r in rows).most_common()))
    pis = [r for r in rows if r["pi_number"]]
    print("PI numbers:  " + (", ".join(f"{r['pi_number']} ({r['pi_source']})" for r in pis[:12]) or "none"))
    for status, title in (("proposal", "Proposals"), ("filed", "Filed under an order or number"), ("needs_review", "Needs review")):
        group = [r for r in rows if r["status"] == status]
        if not group:
            continue
        print(f"\n--- {title} ({len(group)}) ---")
        for r in group[:40]:
            who = supplier_name(r["supplier"], ref) if r["supplier"] else (r["from_name"] or r["from_addr"])
            print(f"{(r['received'] or '')[:16]}  {r['category']:<9} {who[:26]:<26} {r['subject'][:70]}")
            line = f"{'':18}→ {r['why']}"
            if r["proposals"]:
                line += " | " + "; ".join(describe(p) for p in r["proposals"])
            print(line[:200])
        if len(group) > 40:
            print(f"  … {len(group) - 40} more in out/mails.csv")
    print(f"\nWrote out/mails.csv ({len(rows)} rows) and out/mails.json ({len(site)} relevant mails).")


def describe(p):
    k = p["kind"]
    return {"stage": lambda: f"stage → {p['stage']}", "eta": lambda: f"ETA Lucknow → {p['eta']}",
            "doc": lambda: f"doc {p['doc']} received", "log": lambda: f"log \"{p['text']}\"",
            "newOrder": lambda: f"new order {p.get('no') or ''} {p['ref']}".replace("  ", " "),
            "rto": lambda: f"return: {p['status']}"}.get(k, lambda: k)()


# ------------------------------------------------------------ main
def main():
    sys.stdout.reconfigure(errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=int, default=30)
    ap.add_argument("--folder")
    ap.add_argument("--all", action="store_true", help="Gmail: include Promotions and Social too")
    ap.add_argument("--limit", type=int, default=0, help="fetch at most this many new mails (newest)")
    ap.add_argument("--folders", action="store_true", help="list folders and stop")
    ap.add_argument("--reclassify", action="store_true", help="run the rules again on every mail in mail.db")
    a = ap.parse_args()

    db = store.connect()
    if a.reclassify:
        ids = [r[0] for r in db.execute("SELECT id FROM mails")]
        n = reread_attachments(db)
        if n:
            print(f"Read the text of {n} attachment(s) that couldn't be read before.")
        classify(db, ids)
        report(db, ids)
        return

    imap, cfg = inbox.connect()
    try:
        print(f"Logged in to {cfg['imap_host']} as {cfg['address']} (read-only)")
        if a.folders:
            for name, flags in inbox.folders(imap):
                if "\\Noselect" in flags:
                    continue
                st, data = imap.status(f'"{name}"', "(MESSAGES UNSEEN)")
                print(f"  {name:<32} {data[0].decode(errors='replace').split('(', 1)[-1].rstrip(')') if st == 'OK' else '?'}")
            return
        ids, errors = fetch(db, imap, cfg, a.folder or cfg["folder"], a.days, a.all, a.limit)
    finally:
        try:
            imap.logout()
        except Exception:
            pass
    classify(db, ids)
    report(db, ids)
    if errors:
        print(f"\n{len(errors)} problem(s): " + "; ".join(errors[:5]))


if __name__ == "__main__":
    main()
