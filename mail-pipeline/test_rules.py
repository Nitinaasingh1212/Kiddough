"""Checks the pipeline without touching any mailbox.

  1. The read-only guard refuses every command that could change the mailbox.
  2. The website's 11 sample mails (public/js/data.js) get the category, order/AWB/Amazon link and
     proposal kinds the website expects.
  3. The 4 sample PIs: PI number found in the subject, the file name, the PDF; none → Needs review.

Run:  py test_rules.py
"""

import inbox
import rules
from run import read_attachment_text
from send_test_mails import MAILS, PDFS

passed = failed = 0


def check(label, ok, extra=""):
    global passed, failed
    passed, failed = passed + bool(ok), failed + (not ok)
    print(("PASS " if ok else "FAIL ") + label + (f"  [{extra}]" if extra else ""))


print("-- 1. read-only guard --")
imap = inbox.ReadOnlyIMAP.__new__(inbox.ReadOnlyIMAP)
for cmd, args in [("STORE", ("1", "+FLAGS", "(\\Seen)")), ("COPY", ("1", "Trash")), ("MOVE", ("1", "Trash")),
                  ("EXPUNGE", ()), ("APPEND", ("INBOX", None, None, b"x")), ("CREATE", ("NewLabel",)),
                  ("DELETE", ("INBOX",)), ("RENAME", ("a", "b")), ("UID", ("STORE", "1", "+FLAGS", "(\\Seen)")),
                  ("UID", ("COPY", "1", "x")), ("UID", ("MOVE", "1", "x")), ("UID", ("EXPUNGE", "1")),
                  ("FETCH", ("1", "(BODY[])")), ("UID", ("FETCH", "1", "(RFC822)"))]:
    try:
        imap._command(cmd, *args)
        check(f"refuses {cmd} {args[0] if args else ''}", False)
    except PermissionError:
        check(f"refuses {cmd} {args[0] if args else ''}".strip(), True)
    except Exception as exc:
        check(f"refuses {cmd}", False, type(exc).__name__)
try:
    imap.select("INBOX", readonly=False)
    check("refuses opening a folder for writing", False)
except PermissionError:
    check("refuses opening a folder for writing", True)
try:
    imap._command("UID", "FETCH", "1", "(BODY.PEEK[] RFC822.SIZE)")
    check("allows UID FETCH BODY.PEEK[]", False, "no error at all?")
except PermissionError:
    check("allows UID FETCH BODY.PEEK[]", False, "refused")
except Exception:
    check("allows UID FETCH BODY.PEEK[] (reaches the network step)", True)

print("\n-- 2. the website's sample mails --")
ref = rules.load_reference()
import json, re
text = rules.DATA_JS.read_text(encoding="utf-8")
sample = json.loads(text[text.index("{"): text.rindex("}") + 1])
for m in sample["mails"]:
    mail = {"subject": m["subject"], "body": m["snippet"], "from_name": m["from"], "from_addr": "",
            "received": m["received"], "bulk": 0}
    atts = [{"filename": f, "text": None, "text_note": None} for f in m["attachments"]]
    r = rules.classify(mail, atts, ref)
    want_kinds = {p["kind"] for p in m["proposals"] if p["by"] == "rule"}
    got_kinds = {p["kind"] for p in r["proposals"]} | ({"rto"} if r.get("return_status") else set())
    same_ref = (r["ref"]["type"], r["ref"]["value"]) == (m["ref"]["type"], m["ref"]["value"]) or \
               (m["ref"]["type"] is None and r["status"] == "needs_review")
    ok = r["category"] == m["category"] and same_ref and want_kinds <= got_kinds
    check(f"{m['id']:<4} {m['subject'][:52]:<52}", ok,
          f"{r['category']}, {r['ref']['type']}:{r['ref']['value']}, {r['status']}, proposals {sorted(got_kinds)}"
          + ("" if ok else f" | expected {m['category']}, {m['ref']['type']}:{m['ref']['value']}, {sorted(want_kinds)}"))

print("\n-- 3. sample PIs --")
expect = [("KD-TEST-001", "subject"), ("KD-TEST-002", "filename"), ("KD-TEST-003", "pdf"), (None, None)]
for (subject, filename, tests), (pi, src) in zip(MAILS, expect):
    data = (PDFS / filename).read_bytes()
    text, note = read_attachment_text(filename, data)
    mail = {"subject": subject, "body": "Hello, please find the attached document.", "from_name": "Test vendor",
            "from_addr": "vendor@example.com", "received": "2026-12-02T15:01", "bulk": 0}
    r = rules.classify(mail, [{"filename": filename, "text": text, "text_note": note}], ref)
    ok = (r["pi_number"], r["pi_source"]) == (pi, src) and (pi is not None or r["status"] == "needs_review")
    check(f"{tests}", ok, f"PI {r['pi_number']} from {r['pi_source']}, status {r['status']}: {r['why']}")

print(f"\n{passed}/{passed + failed} passed")
