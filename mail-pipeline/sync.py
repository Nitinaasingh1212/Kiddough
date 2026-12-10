"""Puts the classified mails on the website's Mails screen and updates order tracking from what mails prove.

    py sync.py              dry run: shows what it would write, writes nothing
    py sync.py --apply      writes to the Google Sheet (Desk mails tab, and order updates)
    py sync.py --apply --no-auto   only puts the mails on the website, applies nothing

Run `py run.py` first to fetch new mail. Needs SHEET_URL and SHEET_TOKEN in .env (or in ../.dev.vars).

Who updates what (the hybrid model):
  The desk sets what only people know: PI confirmed, advance paid, goods ready, balance paid (calls, WhatsApp).
  Mails move an order on only where a mail is proof:
    AUTO  Booked, Sailed, At Indian port, At ICD (China) / Dispatched (India)  → stage, only forwards
    AUTO  a document attached (telex, packing list, BOE, insurance, e-way bill)
    AUTO  a dated note for the order's history ("ETD 7 Dec", "Arrived Mundra 23 Nov")
    AUTO  expected date, when a forwarder gives an ETA
    ASK   new orders from a PI, payment stages, "In Lucknow" (that needs the count), anything else
  Every automatic change is written like a desk change (Desk orders, a dated line in order tracking, Desk log)
  under the name "mail", and shows on the mail as "Applied automatically". Mails older than --auto-days
  are never applied automatically, and an order the desk moved since the mail was read is left alone.

Order folders in Google Drive: a mail filed under an order whose Drive folder is linked (New order / Link folder on
the website) has its attachments added to that folder, unless the folder already has a file of the same name and size.
Small pictures (logos and signatures, under 30 KB) are left out. Each file is sent once (table "filed" in mail.db).
Nothing in Drive is ever renamed, moved or deleted.
"""
import base64
import mimetypes

import argparse
import hashlib
import json
import re
import sys
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

import pi_reader
import rules
import store
from run import DATA, supplier_name

HERE = Path(__file__).resolve().parent
BOT = "mail"
AUTO_STAGES = {"China": {"Booked", "Sailed", "At Indian port", "At ICD PPG"}, "India": {"Dispatched"}}
# China stages before "1st request letter" and "2nd request letter" were added (3 Dec 2026): stage proposals
# frozen before then carry these numbers
OLD_CHINA = ["PI confirmed", "Advance paid", "Goods ready", "Balance paid", "Booked", "Sailed", "At Indian port", "At ICD PPG", "In Lucknow"]


def stage_name(p, stages):
    """The stage a proposal means, by name (old proposals only had a number in the old China list)."""
    if p.get("stageName"):
        return p["stageName"]
    return OLD_CHINA[p["stage"]] if len(stages) == 11 and 0 <= p["stage"] < len(OLD_CHINA) else stages[p["stage"]]


def migrate(proposals, ref, order):
    """Stage proposals get their name, and the number they have in today's stage list."""
    if not order:
        return proposals
    sup = next(s for s in ref["suppliers"] if s["id"] == order["supplier"])
    stages = ref["stages"]["India" if sup.get("origin") == "India" else "China"]
    out = []
    for p in proposals:
        if p.get("kind") == "stage":
            name = stage_name(p, stages)
            p = dict(p, stageName=name, stage=stages.index(name) if name in stages else p["stage"])
        out.append(p)
    return out
DOC_NAMES = rules.DOC_NAMES


# ------------------------------------------------------------ the sheet
def sheet_config():
    import os
    vals = {k: os.environ[k] for k in ("SHEET_URL", "SHEET_TOKEN") if os.environ.get(k)}   # for tests
    for f in (HERE / ".env", HERE.parent / ".env", HERE.parent / ".dev.vars"):
        if f.exists():
            for line in f.read_text(encoding="utf-8-sig").splitlines():
                k, _, v = line.partition("=")
                k, v = k.strip(), v.strip().strip('"').strip("'")
                if k in ("SHEET_URL", "SHEET_TOKEN") and v and k not in vals:
                    vals[k] = v
    if len(vals) < 2:
        sys.exit("Set SHEET_URL and SHEET_TOKEN in .env (the same values as the Cloudflare Worker's secrets).")
    return vals["SHEET_URL"], vals["SHEET_TOKEN"]


def call(url, data=None, timeout=120):
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                 headers={"Content-Type": "application/json", "User-Agent": "kiddough-mail-sync"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        text = r.read().decode("utf-8")
    try:
        return json.loads(text)
    except ValueError:
        raise RuntimeError("The sheet script sent a web page instead of data. Is the new Code.gs deployed as a new version?")


def read_feed(url, token):
    feed = call(url + "?" + urllib.parse.urlencode({"token": token, "t": int(datetime.now().timestamp())}))
    if not feed.get("ok"):
        raise RuntimeError(feed.get("error") or "the sheet feed reported a problem")
    if "mails" not in feed:
        raise RuntimeError("The sheet script has no Desk mails support yet. Paste the new apps-script/Code.gs and deploy a new version.")
    return feed


def write(url, token, action, payload):
    out = call(url, dict(payload, action=action, token=token, by=BOT, source="mail"))
    if not out.get("ok"):
        err = RuntimeError(out.get("error") or "the sheet did not take the change")
        err.conflicts = out.get("conflicts") or []
        raise err
    return out


# ------------------------------------------------------------ current state of each order
def orders_now(ref, feed):
    """The orders as the website sees them: data.js, then the sheet's Desk orders tab on top."""
    archived = set(feed.get("archived") or [])
    by_name = {rules.key(s["name"]): s for s in ref["suppliers"]}
    orders = [o for o in ref["orders"] if o["id"] not in archived]
    for d in feed.get("deskOrders") or []:
        sup = by_name.get(rules.key(d.get("supplier")))
        if not sup or d["id"] in archived:
            continue
        o = next((x for x in orders if x["id"] == d["id"]), None)
        if o is None:
            o = {"id": d["id"], "supplier": sup["id"], "no": d.get("no"), "ref": d.get("ref"), "stage": 0, "eta": d.get("eta"),
                 "docs": {k: False for k in DOC_NAMES}, "pending": "", "log": []}
            orders.append(o)
        stages = ref["stages"]["India" if sup.get("origin") == "India" else "China"]
        if d.get("stage") in stages:
            o["stage"] = stages.index(d["stage"])
        for k in ("eta", "docs", "log", "no", "ref", "completion", "earlierRefs", "folder"):
            if d.get(k):
                o[k] = d[k]
        o["_desk_stage"] = d.get("stage") or ""
    ref["orders"] = orders
    ref["orders_by_key"] = {}
    for o in orders:                       # a PI number changed at the port: mails with the old one still file here
        for r in [o.get("ref")] + list(o.get("earlierRefs") or []):
            if r and re.search(r"\d", r):
                ref["orders_by_key"].setdefault(rules.key(r), o)
    return {o["id"]: o for o in orders}


def slot_of(order_id, supplier_id):
    text = rules.DATA_JS.read_text(encoding="utf-8")
    cols = json.loads(text[text.index("{"): text.rindex("}") + 1]).get("orderColumns", {})
    lst = cols.get(supplier_id) or []
    return lst.index(order_id) if order_id in lst else None


# ------------------------------------------------------------ deciding what is automatic
def auto_ok(p, order, ref, sender_kind):
    """True if this proposal may be applied without the desk, and still changes something."""
    sup = next(s for s in ref["suppliers"] if s["id"] == order["supplier"])
    origin = "India" if sup.get("origin") == "India" else "China"
    if p["kind"] == "stage":
        return p.get("stageName") in AUTO_STAGES[origin] and p["stage"] > order.get("stage", 0)
    if p["kind"] == "doc":
        return not (order.get("docs") or {}).get(p["doc"])
    if p["kind"] == "log":
        return p["text"] not in (order.get("log") or [])
    if p["kind"] == "eta":
        return sender_kind == "forwarder" and p["eta"] != order.get("eta") and p["eta"] >= date.today().isoformat()
    return False


def mail_key(m):
    basis = m["message_id"] or f"{m['folder']}:{m['uidvalidity']}:{m['uid']}"
    return "m" + hashlib.sha1(basis.encode("utf-8", "replace")).hexdigest()[:12]


def ensure_tables(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS synced (mail_key TEXT PRIMARY KEY, proposals TEXT, first_synced TEXT, last_synced TEXT);
    CREATE TABLE IF NOT EXISTS applied (mail_key TEXT, idx INTEGER, kind TEXT, order_id TEXT, proposal TEXT,
                                        applied_at TEXT, PRIMARY KEY (mail_key, idx));
    CREATE TABLE IF NOT EXISTS filed (sha256 TEXT, folder_id TEXT, mail_key TEXT, filename TEXT, filed_at TEXT, result TEXT,
                                      PRIMARY KEY (sha256, folder_id));
    """)


SMALL_PICTURE = 30 * 1024          # logos and signature images
TOO_BIG = 20 * 1024 * 1024         # the sheet script takes about 50 MB a call, as base64


def file_attachments(db, url, token, m, k, atts, order, apply):
    """Adds the mail's attachments to the order's Drive folder. Returns (added, already there, notes)."""
    added = there = 0
    notes = []
    for att in atts:
        name = att["filename"] or ""
        path = DATA / (att["path"] or "")
        if not name or not att["path"] or not path.exists():
            continue
        size = att["size"] or path.stat().st_size
        ctype = att["content_type"] or mimetypes.guess_type(name)[0] or "application/octet-stream"
        if ctype.startswith("image/") and size < SMALL_PICTURE:
            continue
        if size > TOO_BIG:
            notes.append(f"{name}: too big to send ({size // (1024 * 1024)} MB), add it to the folder by hand")
            continue
        sha = att["sha256"] or hashlib.sha256(path.read_bytes()).hexdigest()
        if db.execute("SELECT 1 FROM filed WHERE sha256 = ? AND folder_id = ?", (sha, order["folder"])).fetchone():
            continue
        if not apply:
            added += 1
            continue
        try:
            out = write(url, token, "saveToFolder", {
                "folderId": order["folder"], "orderId": order["id"], "fileName": name, "mimeType": ctype,
                "data": base64.b64encode(path.read_bytes()).decode("ascii"), "from": "mail", "mailId": k})
        except Exception as exc:
            notes.append(f"{name}: not added ({exc})")
            continue
        skipped = bool((out.get("result") or out).get("skipped"))
        db.execute("INSERT OR REPLACE INTO filed VALUES (?, ?, ?, ?, ?, ?)",
                   (sha, order["folder"], k, name, store.now(), "already there" if skipped else "added"))
        db.commit()
        if skipped:
            there += 1
        else:
            added += 1
    return added, there, notes


# ------------------------------------------------------------ main
def main():
    sys.stdout.reconfigure(errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="write to the sheet (without it, nothing is written)")
    ap.add_argument("--no-auto", action="store_true", help="put mails on the website but apply nothing")
    ap.add_argument("--days", type=int, default=30, help="mails from the last N days go on the website")
    ap.add_argument("--auto-days", type=int, default=7, help="only mails from the last N days are applied automatically")
    ap.add_argument("--no-files", action="store_true", help="don't add attachments to the orders' Google Drive folders")
    a = ap.parse_args()

    url, token = sheet_config()
    feed = read_feed(url, token)
    ref = rules.load_reference()
    orders = orders_now(ref, feed)
    desk_state = {m["id"]: (m.get("desk") or {}) for m in feed["mails"] or []}

    db = store.connect()
    ensure_tables(db)
    since = (date.today() - timedelta(days=a.days)).isoformat()
    auto_since = (date.today() - timedelta(days=a.auto_days)).isoformat()
    mails = [dict(r) for r in db.execute("SELECT * FROM mails WHERE status != 'ignored' AND received >= ? ORDER BY received", (since,))]

    applied_rows, conflicts, payload = [], [], []
    files_added = files_there = 0
    file_notes = []
    for m in mails:
        k = mail_key(m)
        atts = store.attachments_of(db, m["id"])
        r = rules.classify(m, atts, ref)              # against the orders as they are now
        frozen = db.execute("SELECT proposals FROM synced WHERE mail_key = ?", (k,)).fetchone()
        proposals = json.loads(frozen[0]) if frozen else r["proposals"]   # keep indexes stable once on the website
        if not frozen and r["ref"]["type"] in ("order", "newOrder") and r.get("supplier"):
            for att in atts:                       # a PI in the supplier's layout → quantities proposal
                if (att["filename"] or "").lower().endswith((".xlsx", ".xlsm")) and (DATA / att["path"]).exists():
                    q = pi_reader.qty_proposal(DATA / att["path"], r["supplier"])
                    if q:
                        proposals = proposals + [q]
                        break
        done = {row[0] for row in db.execute("SELECT idx FROM applied WHERE mail_key = ?", (k,))}
        desk = desk_state.get(k) or {}
        decided = {int(i) for i in (desk.get("props") or {})}

        # automatic changes from this mail
        order = orders.get(r["ref"]["link"]) if r["ref"]["type"] == "order" else None
        proposals = migrate(proposals, ref, order)
        todo = []
        if order and not a.no_auto and (m["received"] or "") >= auto_since and not desk.get("done"):
            todo = [i for i, p in enumerate(proposals)
                    if i not in done and i not in decided and auto_ok(p, order, ref, r.get("sender_kind"))]
        if todo:
            sup = next(s for s in ref["suppliers"] if s["id"] == order["supplier"])
            stages = ref["stages"]["India" if sup.get("origin") == "India" else "China"]
            fields, parts, log = {}, [], list(order.get("log") or [])
            for i in todo:
                p = proposals[i]
                if p["kind"] == "stage":
                    fields["stage"] = stages[p["stage"]]; parts.append("Stage: " + stages[p["stage"]])
                elif p["kind"] == "doc":
                    docs = dict(fields.get("docs") or order.get("docs") or {}); docs[p["doc"]] = True
                    fields["docs"] = docs; parts.append(DOC_NAMES[p["doc"]] + " received")
                elif p["kind"] == "eta":
                    fields["eta"] = p["eta"]; parts.append("Expected in Lucknow " + p["eta"])
                elif p["kind"] == "log":
                    log.append(p["text"]); fields["log"] = log; parts.append(p["text"])
            if not order.get("_desk_stage"):     # first row for this order in Desk orders: fill in where it stands
                fields.setdefault("stage", stages[order.get("stage", 0)])
                if order.get("eta"):
                    fields.setdefault("eta", order["eta"])
            parts = list(dict.fromkeys(parts))
            parts = [x for x in parts if not any(y != x and y.startswith(x) for y in parts)]   # "PL received" inside "PL received 2 Dec"
            line = ". ".join(parts) + f". From mail: {m['subject'][:70]}"
            body = {"orderId": order["id"], "supplier": sup["name"], "orderNo": order.get("no"), "ref": order.get("ref"),
                    "slot": slot_of(order["id"], order["supplier"]), "fields": fields, "line": line,
                    "stageSeen": order.get("_desk_stage") if order.get("_desk_stage") else None}
            what = f"{supplier_name(order['supplier'], ref)}, {order.get('no')} order ({order.get('ref')}): {line}"
            try:
                if a.apply:
                    write(url, token, "updateOrder", body)
                    now = store.now()
                    for i in todo:
                        db.execute("INSERT OR REPLACE INTO applied VALUES (?, ?, ?, ?, ?, ?)",
                                   (k, i, proposals[i]["kind"], order["id"], json.dumps(proposals[i]), now))
                    db.commit()
                    done |= set(todo)
                # the in-memory order moves on, so a later mail doesn't propose the same thing again
                if "stage" in fields:
                    order["stage"] = stages.index(fields["stage"]); order["_desk_stage"] = fields["stage"]
                for f in ("docs", "eta", "log"):
                    if f in fields:
                        order[f] = fields[f]
                applied_rows.append(what)
            except Exception as exc:
                conflicts.append(f"{what} → not written: {exc}")

        # the attachments into the order's Drive folder (the order the desk filed the mail under wins)
        dref = desk.get("ref") if isinstance(desk.get("ref"), dict) else None
        link = (dref or r["ref"]).get("link") if (dref or r["ref"]).get("type") == "order" else None
        forder = orders.get(link) if link else None
        if forder and forder.get("folder") and atts and not a.no_files:
            n_add, n_there, notes = file_attachments(db, url, token, m, k, atts, forder, a.apply)
            files_added += n_add
            files_there += n_there
            file_notes += [f"{supplier_name(forder['supplier'], ref)}, {forder.get('no')} order: {x}" for x in notes]

        payload.append({
            "id": k, "received": m["received"], "category": r["category"],
            "from": supplier_name(r["supplier"], ref) if r["supplier"] in [s["id"] for s in ref["suppliers"]] and r.get("sender_kind") == "supplier"
                    else (m["from_name"] or m["from_addr"]),
            "subject": m["subject"], "snippet": re.sub(r"\s+", " ", rules.latest_part(m["body"] or ""))[:300],
            "attachments": [x["filename"] for x in atts],
            "ref": dict(r["ref"], supplier=r["supplier"]) if r["ref"]["type"] == "newOrder" and r.get("supplier") else r["ref"],
            "found": r["found"], "proposals": proposals,
            "status": r["status"], "why": r["why"], "returnStatus": r.get("return_status") or "", "auto": sorted(done),
            "replyTo": m["from_addr"] or ""})
        if not frozen and a.apply:
            db.execute("INSERT OR REPLACE INTO synced VALUES (?, ?, ?, ?)", (k, json.dumps(proposals), store.now(), store.now()))
    db.commit()

    # put the mails on the website
    added = updated = 0
    if a.apply:
        for i in range(0, max(len(payload), 1), 300):   # at least once, so the sheet knows a sync ran ("Check mail now")
            out = write(url, token, "syncMails", {"mails": payload[i:i + 300]})
            added += out.get("added", 0); updated += out.get("updated", 0)

    print(f"{'APPLIED' if a.apply else 'DRY RUN (nothing written; add --apply)'}  "
          f"— sheet '{feed.get('title')}', {len(payload)} mails from the last {a.days} days")
    print(f"Mails on the website: {added} added, {updated} updated" if a.apply else f"Would put {len(payload)} mails on the website")
    print(f"\nAutomatic order updates ({len(applied_rows)}):")
    for w in applied_rows:
        print("  " + w[:220])
    if conflicts:
        print(f"\nLeft for the desk ({len(conflicts)}):")
        for c in conflicts:
            print("  " + c[:220])
    if not a.no_files:
        print(f"\nOrder folders in Google Drive: {files_added} attachment(s) {'added' if a.apply else 'would be added'}"
              + (f", {files_there} already there" if files_there else ""))
        for x in file_notes:
            print("  " + x[:220])
    waiting = sum(1 for p in payload for i, x in enumerate(p["proposals"]) if i not in p["auto"])
    print(f"\nProposals waiting for the desk on the Mails screen: {waiting}")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError) as exc:
        sys.exit(f"Stopped, nothing more was written: {exc}")
