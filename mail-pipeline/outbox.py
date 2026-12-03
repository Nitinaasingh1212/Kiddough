"""Saves replies typed on the website's Mails screen as Gmail drafts in the ops mailbox. Never sends:
she opens Gmail → Drafts, checks the reply (it sits in the same thread as the original mail) and presses Send.

    py outbox.py            dry run: lists the replies waiting, saves nothing
    py outbox.py --apply    saves each waiting reply as a draft and marks it "draft saved" on the website

Needs SHEET_URL / SHEET_TOKEN (like sync.py) and the mailbox in .env.
"""

import argparse
import sys
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

import inbox
import store
import sync


def ensure_table(db):
    db.execute("CREATE TABLE IF NOT EXISTS drafted (reply_id TEXT PRIMARY KEY, mail_key TEXT, folder TEXT, drafted_at TEXT)")


def original_by_key(db):
    """{mail key on the website: the mail's row in mail.db}"""
    return {sync.mail_key(dict(m)): dict(m) for m in db.execute("SELECT * FROM mails")}


def build_draft(reply, original, address):
    msg = EmailMessage()
    msg["From"] = address
    msg["To"] = reply["to"]
    if reply.get("cc"):
        msg["Cc"] = reply["cc"]
    msg["Subject"] = reply["subject"]
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=address.split("@")[-1])
    if original and original.get("message_id"):
        msg["In-Reply-To"] = original["message_id"]
        msg["References"] = original["message_id"]       # Gmail threads it under the original
    msg.set_content(reply["body"])
    return msg


def main():
    sys.stdout.reconfigure(errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()

    url, token = sync.sheet_config()
    feed = sync.read_feed(url, token)
    waiting = [r for r in feed.get("replies") or [] if str(r.get("status")) == "queued"]
    db = store.connect()
    ensure_table(db)
    done = {row[0] for row in db.execute("SELECT reply_id FROM drafted")}
    if not waiting:
        print("No replies waiting.")
        return
    originals = original_by_key(db)
    address = inbox.load_config()["address"]
    for r in waiting:
        orig = originals.get(r["mailId"])
        label = f"{r['id']}: to {r['to']}, \"{r['subject'][:60]}\" (asked by {r['by']})"
        if r["id"] in done:                 # saved before, but the website wasn't told: tell it now
            if a.apply:
                sync.write(url, token, "replyStatus", {"replyId": r["id"], "status": "draft saved", "note": "In Gmail Drafts"})
            print("already a draft:", label)
            continue
        if not a.apply:
            print("would save as draft:", label, "" if orig else "(original mail not in mail.db: not threaded)")
            continue
        try:
            folder = inbox.save_draft(build_draft(r, orig, address))
            db.execute("INSERT OR REPLACE INTO drafted VALUES (?, ?, ?, ?)", (r["id"], r["mailId"], folder, store.now()))
            db.commit()
            sync.write(url, token, "replyStatus", {"replyId": r["id"], "status": "draft saved",
                                                   "note": "In Gmail Drafts" + ("" if orig else ", not threaded (original not found)")})
            print("draft saved:", label)
        except Exception as exc:
            sync.write(url, token, "replyStatus", {"replyId": r["id"], "status": "failed", "note": str(exc)[:300]})
            print("FAILED:", label, "→", exc)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError) as exc:
        sys.exit(f"Stopped: {exc}")
