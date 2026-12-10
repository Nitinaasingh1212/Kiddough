"""Amazon return requests → the orders sheet's Return tab (apps-script/ReturnsSync.gs in that sheet).

    py returns_sync.py                      dry run: lists the return mails it would send, writes nothing
    py returns_sync.py --xlsx "orders.xlsx" dry run against an export of the orders sheet: shows each Return row
                                            it would make, next to the row the team already made by hand
    py returns_sync.py --apply              sends them: each becomes a row at the top of the Return tab

"Return authorisation notification" mails from Amazon each become a Return row. SAFE-T claim mails each become a
row in the Safetyclaimfuture tab: one when the claim is filed and one for each status update (one a day per claim:
Amazon sends some mails twice). Refund and courier mails make no rows.
Each mail is sent once (table returns_sent in mail.db), and the sheet skips a mail it has logged already.
New rows go at the top of the tab, under 5 empty rows the sheet keeps free.

It starts from the day it was first run with --apply (kept in mail.db), so the returns the team has already
logged by hand are not sent again. --since 2026-12-01 sends from an earlier day (the sheet still skips an order
that is already in the Return tab).

Needs ORDERS_SHEET_URL and ORDERS_SHEET_TOKEN in .env (the ReturnsSync web app). Without them it says so and stops,
so watch.py carries on with the rest.
"""

import argparse
import json
import os
import re
import sys
from datetime import date, timedelta
from pathlib import Path

import rules
import store
from sync import call, mail_key

HERE = Path(__file__).resolve().parent


def config():
    vals = {k: os.environ[k] for k in ("ORDERS_SHEET_URL", "ORDERS_SHEET_TOKEN") if os.environ.get(k)}
    for f in (HERE / ".env", HERE.parent / ".env"):
        if f.exists():
            for line in f.read_text(encoding="utf-8-sig").splitlines():
                k, _, v = line.partition("=")
                k, v = k.strip(), v.strip().strip('"').strip("'")
                if k in ("ORDERS_SHEET_URL", "ORDERS_SHEET_TOKEN") and v and k not in vals:
                    vals[k] = v
    return (vals["ORDERS_SHEET_URL"], vals["ORDERS_SHEET_TOKEN"]) if len(vals) == 2 else None


def ensure_tables(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS returns_sent (mail_key TEXT PRIMARY KEY, order_id TEXT, sent_at TEXT, result TEXT);
    CREATE TABLE IF NOT EXISTS returns_state (k TEXT PRIMARY KEY, v TEXT);
    """)


def details_of(m):
    d = json.loads(m["return_details"]) if m["return_details"] else None
    return d or rules.return_details(m["subject"], m["body"])


def payload(m, d):
    first = (d["items"] or [{}])[0]
    return {"mailKey": mail_key(m), "orderId": d["order_id"], "reason": d["reason"], "comment": d["comment"],
            "requestDate": d.get("request_date") or (m["received"] or "")[:10], "item": first.get("item", ""),
            "sku": first.get("sku", ""), "qty": first.get("qty", ""), "awb": d.get("awb", ""), "policy": d.get("policy", ""),
            "received": m["received"]}


# ------------------------------------------------------------ dry run against an export of the orders sheet
def xlsx_preview(path, items):
    """The Return row each mail would make (same mapping as ReturnsSync.gs), and the team's own row for the order."""
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    oid = re.compile(r"\d{3}-\d{7}-\d{7}")
    orders, done = {}, {}
    for i, r in enumerate(wb["orders"].iter_rows(min_row=2, max_col=18, values_only=True), start=2):
        m = oid.search(str(r[3] or ""))
        if m:
            orders.setdefault(m.group(0), []).append((i, r))
    for i, r in enumerate(wb["Return"].iter_rows(min_row=3, max_col=18, values_only=True), start=3):
        m = oid.search(str(r[3] or ""))
        if m:
            done.setdefault(m.group(0), (i, r))
    t = lambda v: "" if v is None else str(v).strip()
    j = lambda *xs: "\n".join(t(x) for x in xs if t(x))
    for m, p in items:
        hits = sorted(orders.get(p["orderId"], []), key=lambda x: str(x[1][2] or ""), reverse=True)
        o = hits[0][1] if hits else None
        row = {"A": t(o[0]), "B": t(o[1]), "C": t(o[2])[:10], "E": t(o[4]), "F": t(o[5]), "G": t(o[6]), "H": t(o[7]),
               "I": t(o[8]), "J": j(o[9], o[10]), "L": t(o[13]), "Q": t(o[16]), "R": t(o[17])} if o else \
              {"C": p["requestDate"], "F": p["item"][:80], "J": "order not in orders tab"}
        row.update(D=p["orderId"], K="Open", M=j(p["reason"] or "Reason not given in the mail", p["comment"]))
        yield m, p, (hits[0][0] if hits else None), row, done.get(p["orderId"])


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="send to the orders sheet (without it, nothing is written)")
    ap.add_argument("--since", help="send return mails received on or after this day (YYYY-MM-DD)")
    ap.add_argument("--days", type=int, default=30, help="with --xlsx or a first dry run: look back N days")
    ap.add_argument("--xlsx", help="an export of the orders sheet, to preview the rows against (dry run only)")
    ap.add_argument("--repeat", action="store_true", help="add a row even if the order is already in the Return tab")
    a = ap.parse_args()

    cfg = config()
    if a.apply and not cfg:
        print("Returns: not set up (no ORDERS_SHEET_URL / ORDERS_SHEET_TOKEN in .env), nothing sent.")
        return
    db = store.connect()
    ensure_tables(db)
    start = db.execute("SELECT v FROM returns_state WHERE k = 'start'").fetchone()
    if a.since:
        since = a.since
    elif start and not a.xlsx:
        since = start[0]
    elif a.apply:                      # the first real run: from today on; what came before was logged by hand
        since = date.today().isoformat()
        db.execute("INSERT OR REPLACE INTO returns_state VALUES ('start', ?)", (since,))
        db.commit()
    else:
        since = (date.today() - timedelta(days=a.days)).isoformat()

    mails = db.execute("""SELECT * FROM mails WHERE return_status = 'Return requested' AND received >= ? ORDER BY received""",
                       (since,)).fetchall()
    sent = {r[0] for r in db.execute("SELECT mail_key FROM returns_sent")}
    todo, unread = [], []
    for m in mails:
        if mail_key(m) in sent:
            continue
        d = details_of(m)
        if not d:
            unread.append(m)
            continue
        todo.append((m, payload(m, d)))

    # SAFE-T claims: one row for the filing, one per day for its updates
    claims = []
    for m in db.execute("""SELECT * FROM mails WHERE return_status LIKE 'SAFE-T%' AND received >= ? ORDER BY received""", (since,)):
        c = rules.claim_details(m["subject"], m["body"])
        if not c:
            continue
        key = f"safet:{c['claim_id']}:filed" if c["kind"] == "filed" else f"safet:{c['claim_id']}:update:{(m['received'] or '')[:10]}"
        if key in sent or any(k == key for k, _ in claims):
            continue
        claims.append((key, {"mailKey": key, "orderId": c["order_id"], "claimId": c["claim_id"], "kind": c["kind"],
                             "date": (m["received"] or "")[:10], "reason": c["reason"], "issue": c["issue"]}))

    print(f"{'APPLY' if a.apply else 'DRY RUN (nothing written; add --apply)'}: return request mails from {since}: "
          f"{len(todo)} to send" + (f", {len(unread)} without an order ID" if unread else "") +
          (f" ({len(mails) - len(todo) - len(unread)} sent before)" if len(mails) - len(todo) - len(unread) else ""))
    for m in unread:
        print(f"  NO ORDER ID, left for the team: {m['received']}  {m['subject'][:90]}")
    print(f"SAFE-T claim mails from {since}: {len(claims)} to send")

    if a.xlsx and not a.apply:
        same = 0
        for m, p, orow, row, team in xlsx_preview(a.xlsx, todo):
            print(f"\n{p['requestDate']}  {p['orderId']}  " + (f"orders row {orow}" if orow else "NOT in orders tab"))
            print("  would add Return row 3: " + " | ".join(f"{k}={v!r}" for k, v in row.items() if v)[:600])
            if team:
                tm = "" if team[1][12] is None else str(team[1][12]).strip()
                same += tm.lower()[:25] == row["M"].lower()[:25]
                print(f"  the team's Return row {team[0]}: M={tm!r}"[:300] + "   (the sheet would skip this order: already there)")
        print(f"\nColumn M the same as the team's (first 25 letters): {same}")
        return

    added = skipped = failed = 0
    for m, p in todo:
        line = f"{p['requestDate']}  {p['orderId']}  {p['reason'] or '(no reason)'}" + (f" / {p['comment'][:60]!r}" if p["comment"] else "")
        if not a.apply:
            print("  would send: " + line)
            continue
        try:
            out = call(cfg[0], dict(p, action="logReturn", token=cfg[1], allowRepeat=a.repeat))
        except Exception as exc:
            failed += 1
            print(f"  NOT SENT ({exc}): {line}")
            continue
        if not out.get("ok"):
            failed += 1
            print(f"  NOT SENT ({out.get('error')}): {line}")
            continue
        result = "added" if out.get("added") else "skipped: " + str(out.get("why"))
        db.execute("INSERT OR REPLACE INTO returns_sent VALUES (?, ?, ?, ?)", (p["mailKey"], p["orderId"], store.now(), result))
        db.commit()
        if out.get("added"):
            added += 1
            print(f"  added (Return row {out.get('returnRow')}{', orders row ' + str(out['ordersRow']) if out.get('ordersRow') else ', order not in orders tab'}): {line}")
        else:
            skipped += 1
            print(f"  skipped ({out.get('why')}): {line}")
    c_added = c_failed = 0
    for key, p in claims:
        line = f"{p['date']}  {p['orderId']}  SAFE-T claim {p['claimId']} {p['kind']}"
        if not a.apply:
            print("  would send: " + line)
            continue
        try:
            out = call(cfg[0], dict(p, action="logClaim", token=cfg[1]))
        except Exception as exc:
            out = {"ok": False, "error": str(exc)}
        if not out.get("ok"):
            c_failed += 1
            print(f"  NOT SENT ({out.get('error')}): {line}")
            continue
        result = "added" if out.get("added") else "skipped: " + str(out.get("why"))
        db.execute("INSERT OR REPLACE INTO returns_sent VALUES (?, ?, ?, ?)", (key, p["orderId"], store.now(), result))
        db.commit()
        c_added += bool(out.get("added"))
        print(f"  {'added (Safetyclaimfuture row ' + str(out.get('row')) + ')' if out.get('added') else 'skipped (' + str(out.get('why')) + ')'}: {line}")
    if a.apply:
        print(f"Returns: {added} added, {skipped} skipped, {failed} not sent. SAFE-T claims: {c_added} added, {c_failed} not sent")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError) as exc:
        sys.exit(f"Stopped: {exc}")
