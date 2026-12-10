"""Classifies a mail with plain rules, no AI: who sent it, what it is about, which order, PI, AWB or
Amazon order it belongs to, and what the website could propose from it.

Suppliers, their open orders and order stages come from public/js/data.js, the same data the
website uses. Extra sender addresses can be added in senders.local.json (git-ignored), e.g.
  {"jenny@example.cn": {"supplier": "jenny"}, "@dslogistics.in": {"kind": "forwarder", "name": "DS Logistics"}}
"""

import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA_JS = HERE.parent / "public" / "js" / "data.js"
SENDERS = HERE / "senders.local.json"
PORT_TO_LUCKNOW_DAYS = 11   # the usual gap from an Indian port to Lucknow, as in the website's sample
# PI prefixes not in data.js yet. EB: seen as "PI-EB26292 // S-ELSABABY" in the forwarder's booking mails.
EXTRA_PI_PREFIXES = {"EB": "elsa"}


def load_reference():
    text = DATA_JS.read_text(encoding="utf-8")
    data = json.loads(text[text.index("{"): text.rindex("}") + 1])
    senders = json.loads(SENDERS.read_text(encoding="utf-8")) if SENDERS.exists() else {}
    ref = {"suppliers": data["suppliers"], "orders": data["orders"], "stages": data["stages"], "senders": senders}

    # name words that identify a supplier in a sender's name or address, and company words
    # that can also identify it from a signature in the body
    for s in ref["suppliers"]:
        words = re.findall(r"[a-z]+", s["name"].lower())
        inside = re.search(r"\(([^)]*)\)", s["name"])
        s["_company"] = [inside.group(1).lower()] if inside else []
        s["_names"] = [w for w in words if len(w) >= 4] + s["_company"]
    # PI number prefix of each supplier, learnt from its orders: JC2026..., POCB2026..., SH-JL-M-2026...
    prefixes = {}
    for o in ref["orders"]:
        m = re.match(r"^([A-Z]+(?:-[A-Z]+)*-?)\d", o.get("ref") or "")
        if m:
            prefixes.setdefault(m.group(1), o["supplier"])
    for p, sid in EXTRA_PI_PREFIXES.items():
        prefixes.setdefault(p, sid)
    ref["pi_patterns"] = [(re.compile(r"(?<![A-Z0-9])" + re.escape(p) + r"\d[0-9A-Z\-]{3,14}(?![0-9A-Z])", re.I), sid)
                          for p, sid in prefixes.items()]
    ref["pi_patterns"].append((re.compile(r"(?<![A-Z0-9])KD-TEST-\d{3}", re.I), None))   # the test PIs
    ref["orders_by_key"] = {key(o["ref"]): o for o in ref["orders"] if o.get("ref") and re.search(r"\d", o["ref"])}
    return ref


def key(s):
    return re.sub(r"[^A-Z0-9]", "", str(s or "").upper())


# ---------------------------------------------------------------- senders
COURIERS = ["delhivery", "bluedart", "blue dart", "ekart", "xpressbees", "shadowfax", "dtdc", "ecom express",
            "shiprocket", "amazon shipping", "india post"]
BANKS = ["hdfc", "icici", "sbi", "axis bank", "kotak", "yes bank", "idfc", "indusind", "bank of baroda"]
FORWARDER_WORDS = ["logistic", "freight", "shipping", "cargo", "forward", "clearing", "maritime", "lines"]


def sender_kind(name, addr, ref):
    """('supplier', id) or ('bank'|'courier'|'forwarder'|'amazon'|'warehouse', name) or (None, None)."""
    hay = f"{name} {addr}".lower()
    domain = addr.split("@")[-1].lower() if "@" in addr else ""
    for k, v in ref["senders"].items():
        k = k.lower()
        if (k.startswith("@") and domain == k[1:]) or addr.lower() == k:
            return ("supplier", v["supplier"]) if "supplier" in v else (v.get("kind"), v.get("name"))
    for s in ref["suppliers"]:
        if any(w in hay for w in s["_names"]) or any(len(c) >= 5 and key(c) in key(hay) for c in s["_company"]):
            return "supplier", s["id"]
    if "amazon" in hay:
        return "amazon", "Amazon"
    for c in COURIERS:
        if c in hay:
            return "courier", c.title()
    for b in BANKS:
        if b in hay:
            return "bank", b.upper() if len(b) <= 5 else b.title()
    if any(w in hay for w in FORWARDER_WORDS):
        return "forwarder", name or domain
    if "warehouse" in hay or "lucknow" in hay:
        return "warehouse", name or domain
    return None, None


# ---------------------------------------------------------------- numbers
PI_LABELLED = re.compile(r"(?:\bP\.?I\b|\bproforma(?:\s+invoice)?)\s*(?:no\.?|number|num|#|ref\.?)?\s*[:#.\-]?\s*"
                         r"([A-Z0-9][A-Z0-9/\-]{3,})", re.I)
AMAZON_ORDER = re.compile(r"(?<!\d)\d{3}-\d{7}-\d{7}(?!\d)")
AWB_LABELLED = re.compile(r"\b(?:AWB|air\s*way\s*bill|waybill|tracking\s*(?:no|number|id))\b\.?\s*[:#\-]?\s*"
                          r"(?:[A-Z]{2,12}-)?([A-Z0-9]{8,20})", re.I)
FBA_SHIPMENT = re.compile(r"\bFBA[0-9A-Z]{8,12}\b")
REMOVAL = re.compile(r"removal (?:request|order)[^(]{0,40}\(([A-Za-z0-9]{8,14})\)", re.I)
QUOTE_START = re.compile(r"^\s*(?:On .{5,120} wrote:|-{2,}\s*Original Message|From:\s.+|>)", re.I | re.M)


def latest_part(body):
    """The newest message of a thread: everything before the first quoted reply."""
    m = QUOTE_START.search(body or "")
    return (body[:m.start()] if m and m.start() > 20 else body or "").strip()


def pi_numbers(text, ref):
    """PI numbers in a text: known supplier prefixes first, then any 'PI No: ...' with a digit in it."""
    out = []
    for pat, sid in ref["pi_patterns"]:
        for m in pat.finditer(text or ""):
            out.append((m.group(0).upper().rstrip("-"), sid))
    for m in PI_LABELLED.finditer(text or ""):
        v = m.group(1).upper().strip("-/.")
        if re.search(r"\d", v) and len(v) >= 5 and not re.fullmatch(r"[\d/\-.]+", v) and v not in [x for x, _ in out]:
            out.append((v, None))
    seen, uniq = set(), []
    for v, sid in out:
        if key(v) not in seen:
            seen.add(key(v)); uniq.append((v, sid))
    return uniq


def filename_pi(name, ref):
    stem = re.sub(r"\.[A-Za-z0-9]{2,5}$", "", name or "")
    found = pi_numbers(stem.replace("_", " "), ref)
    return found


# ---------------------------------------------------------------- dates
MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}
DATE_RES = [
    re.compile(r"(?P<d>\d{1,2})(?:st|nd|rd|th)?[\s\-/.]*(?P<m>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:[\s,\-/.]*(?P<y>20\d\d))?", re.I),
    re.compile(r"(?P<m>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?P<d>\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(?P<y>20\d\d))?", re.I),
    re.compile(r"(?P<y>20\d\d)-(?P<m>\d{1,2})-(?P<d>\d{1,2})"),
    re.compile(r"(?P<d>\d{1,2})[/.](?P<m>\d{1,2})[/.](?P<y>(?:20)?\d\d)\b"),     # day first, as in India
]


def parse_date(s, near):
    """First date in s. A date with no year takes the year that puts it closest to `near`."""
    for rx in DATE_RES:
        m = rx.search(s)
        if not m:
            continue
        d, mo, y = m.group("d"), m.group("m"), m.group("y")
        mo = MONTHS[mo[:3].lower()] if not mo.isdigit() else int(mo)
        try:
            if y:
                y = int(y) + (2000 if len(y) == 2 else 0)
                return date(y, mo, int(d)), m.group(0)
            cands = [date(near.year + k, mo, int(d)) for k in (-1, 0, 1)]
            return min(cands, key=lambda c: abs((c - near).days)), m.group(0)
        except ValueError:
            continue
    return None, None


def short(d):
    return f"{d.day} {d.strftime('%b')}"


# ---------------------------------------------------------------- categories
CATEGORY_WORDS = {
    "supplier": ["proforma", "pi no", "pi#", "pi ", "packing list", "production", "goods ready", "goods will be ready",
                 "quotation", "price list", "order confirmation", "purchase order", "mass production", "sample",
                 "mould", "artwork", "carton mark"],
    "shipping": ["booking", "etd", "eta ", "vessel", "bill of lading", "b/l", "bl draft", "telex", "container",
                 "arrival notice", "bill of entry", "boe", "customs", "cha ", "freight", "mundra", "nhava", "icd",
                 "rail out", "railed out", "on board", "sailing", "delivery order", "cbm", "shipper", "consignee",
                 "insurance"],
    "payment": ["remittance", "swift", "tt copy", "t/t", "payment", "advance", "balance payment", "debited",
                "credited", "invoice paid", "outward", "inward", "forex", "utr", "transaction"],
    "inventory": ["grn", "warehouse", "unloaded", "unload", "fba", "inbound", "stock count", "cartons received",
                  "received against", "damaged", "inventory"],
    "delivery": ["delivery exception", "undelivered", "not delivered", "could not be delivered", "out for delivery",
                 "rto", "returned to origin", "ndr", "awb", "delivery attempt", "shipment delayed"],
    "returns": ["return request", "return authorization", "return authorisation", "refund", "customer return",
                "return initiated", "safe-t", "returned item", "return notification"],
}
SENDER_CATEGORY = {"supplier": "supplier", "forwarder": "shipping", "bank": "payment", "courier": "delivery",
                   "warehouse": "inventory"}


def phrase_hits(text, words):
    t = " " + re.sub(r"\s+", " ", text.lower()) + " "
    return [w.strip() for w in words if w in t]


def categorise(subject, body, files, kind, bulk):
    scores, found = {}, {}
    for cat, words in CATEGORY_WORDS.items():
        hs, hb = phrase_hits(subject + " " + files, words), phrase_hits(body[:4000], words)
        scores[cat] = 2 * len(hs) + len(hb)
        found[cat] = list(dict.fromkeys(hs + hb))
    if kind in SENDER_CATEGORY:
        scores[SENDER_CATEGORY[kind]] += 3
    if kind == "amazon":
        scores["returns"] += 2 if scores["returns"] else 0
        scores["inventory"] += 2 if scores["inventory"] else 0
    best = max(scores, key=lambda c: scores[c])
    if scores[best] < (4 if bulk else 2):
        return "other", []
    return best, found[best][:6]


# ---------------------------------------------------------------- proposals
def order_stages(ref, order):
    sup = next((s for s in ref["suppliers"] if s["id"] == order["supplier"]), {})
    return ref["stages"]["India" if sup.get("origin") == "India" else "China"], sup.get("origin") == "India"


ROUTE = re.compile(r"\b(?:FOB|CIF|EXW)\b[^/|\n]*|\bFROM\b[^/|\n]*\bTO\b[^/|\n]*", re.I)


def stage_proposal(text, category, kind, ref, order):
    stages, india = order_stages(ref, order)
    t = ROUTE.sub(" ", text).lower()        # "FOB NINGBO TO ICD PPG" is a route, not an arrival
    # by stage name, so adding a stage to data.js never shifts these
    rules = ([(("dispatched", "lr copy", "e-way bill", "eway bill"), "Dispatched", "dispatched"),
              (("received", "unloaded"), "In Lucknow", "received at the warehouse")] if india else
             [(("1st request letter", "first request letter"), "1st request letter", "request letter for the advance"),
              (("advance paid", "advance received", "advance payment"), "Advance paid", "advance paid"),
              (("goods ready", "goods are ready", "production finished", "order finished"), "Goods ready", "goods ready"),
              (("2nd request letter", "second request letter"), "2nd request letter", "request letter for the balance"),
              (("balance paid", "balance payment", "remittance processed", "outward remittance"), "Balance paid", "payment from the bank"),
              (("booking confirmed", "booked", "so released", "shipping order"), "Booked", "booking"),
              (("sailed", "departed", "on board", "loaded on vessel"), "Sailed", "sailed"),
              (("arrival notice", "arrived at mundra", "arrived at nhava", "vessel arrived", "arrived"), "At Indian port", "arrived at the port"),
              (("arrived at icd", "reached icd", "arrived icd", "railed out to icd", "reached ppg", "arrived at ppg"), "At ICD PPG", "at the ICD"),
              (("received", "unloaded", "truck unloaded"), "In Lucknow", "received in Lucknow")])
    best = None
    for words, name, why in rules:
        if name not in stages:
            continue
        stage = stages.index(name)
        if name == "In Lucknow" and kind != "warehouse" and category != "inventory":
            continue
        if name == "Balance paid" and category != "payment":
            continue
        hit = next((w for w in words if w in t), None)
        if hit and (best is None or stage > best[0]):
            best = (stage, f"'{hit}' ({why})")
    if best and best[0] > order.get("stage", -1):
        return {"kind": "stage", "stage": best[0], "stageName": stages[best[0]], "by": "rule", "why": best[1] + f" → {stages[best[0]]}"}
    return None


DOC_RULES = [("tlx", ("telex", "tlx")), ("pl", ("packing list",)), ("insurance", ("insurance", "policy")),
             ("boe", ("bill of entry", "boe")), ("ewaybill", ("e-way bill", "eway bill", "ewaybill")),
             ("hdfc", ("hdfc compliance",))]


def doc_proposals(subject, files, order):
    out = []
    t, f = subject.lower(), files.lower()
    for doc, words in DOC_RULES:
        if (order.get("docs") or {}).get(doc):
            continue
        in_file = any(w in f for w in words) or (doc == "pl" and re.search(r"(^|[\s_\-])pl([\s_\-.]|$)", f))
        if in_file or (files and re.search(r"\b(" + "|".join(map(re.escape, words)) + r")\b", t)):
            out.append({"kind": "doc", "doc": doc, "by": "rule", "why": f"'{doc}' document attached"})
    return out


DATED = [("ETD", r"\betd\b"), ("ETA", r"\beta\b(?:\s+(?:at\s+)?(?P<port>mundra|nhava sheva|nhava|chennai|kolkata|lucknow|icd))?"),
         ("Ready", r"\bready\b(?:\s+on)?"), ("Rail out", r"\brail(?:ed)?\s*out\b"), ("Arrived", r"\barrived\b(?:\s+at\s+(?P<port>\w+))?"),
         ("Completion", r"\bcompletion\b"), ("Dispatched", r"\bdispatch(?:ed)?\b")]


def dated_facts(text, near):
    """[('ETA', port or None, date, 'ETA Mundra 18 Dec')] from phrases like 'ETA Mundra 18 Dec'."""
    out = []
    for label, rx in DATED:
        for m in re.finditer(rx, text, re.I):
            tail = text[m.end(): m.end() + 30]
            d, raw = parse_date(tail, near)
            if d and tail.find(raw) <= 12:
                port = (m.groupdict().get("port") or "").title() or None
                out.append((label, port, d, f"{label}{' ' + port if port else ''} {short(d)}"))
                break
    return out


def propose(text, subject, files, category, kind, ref, refinfo, received):
    out = []
    order = refinfo.get("order")
    near = received.date() if isinstance(received, datetime) else date.today()
    facts = dated_facts(text, near)
    if order:
        sp = stage_proposal(text, category, kind, ref, order)
        if sp:
            out.append(sp)
        out += doc_proposals(subject, files, order)
        for label, port, d, txt in facts:             # "ready on 9 Dec", "completion by 7 Dec": when the goods will be ready
            if label in ("Ready", "Completion") and d.isoformat() != order.get("completion"):
                out.append({"kind": "completion", "date": d.isoformat(), "by": "rule", "why": txt})
                break
        for label, port, d, txt in facts:
            if label == "ETA":
                eta = d if port == "Lucknow" else d + timedelta(days=PORT_TO_LUCKNOW_DAYS)
                if eta.isoformat() != order.get("eta"):
                    out.append({"kind": "eta", "eta": eta.isoformat(), "by": "rule",
                                "why": txt + ("" if port == "Lucknow" else f" + {PORT_TO_LUCKNOW_DAYS} days to Lucknow")})
                break
    if refinfo.get("type") == "newOrder" and refinfo.get("from_supplier"):
        out.append({"kind": "newOrder", "supplier": refinfo.get("supplier"), "no": refinfo.get("no"),
                    "ref": refinfo["value"], "by": "rule", "why": "PI number not in order tracking yet"})
    if refinfo.get("type") in ("awb", "amazonOrder"):
        status = None
        for part in (subject, text):          # the subject decides first, then the newest message
            status = next((st for rx, st in RETURN_STATUS if re.search(rx, part, re.I)), None)
            if status:
                break
        if status:
            out.append({"kind": "rto", "status": status, "by": "rule", "why": "words in the mail"})
    # a dated line for the order's history: what happened (stage, document, revised PI) and the dates in the mail
    events = []
    if order:
        stages, _ = order_stages(ref, order)
        events += [f"{stages[p['stage']]} {short(near)}" for p in out if p["kind"] == "stage"]
        events += [f"{DOC_NAMES[p['doc']]} received {short(near)}" for p in out if p["kind"] == "doc"]
    if re.search(r"\brevised\b", text, re.I) and re.search(r"\bp\.?i\b|proforma", text, re.I):
        events.append(f"Revised PI received {short(near)}")
    events += [f[3] for f in facts]
    text = ". ".join(dict.fromkeys(events))
    if events and (order or refinfo.get("type") == "newOrder") and text not in ((order or {}).get("log") or []):
        out.append({"kind": "log", "text": text, "by": "rule", "why": "what the mail reports, with its dates"})
    return out


DOC_NAMES = {"tlx": "TLX", "pl": "Packing list", "insurance": "Insurance", "boe": "BOE", "ewaybill": "E-way bill",
             "hdfc": "HDFC compliance"}


# Courier and Amazon notices, most specific first. Taken from the subjects seen in the ops mailbox.
RETURN_STATUS = [
    (r"safe-t claim .{0,40}was filed|safe-t claim filed", "SAFE-T claim filed"),
    (r"update to safe-t claim|safe-t claim .{0,30}(?:approved|rejected|updated)", "SAFE-T claim updated"),
    (r"return authori[sz]ation", "Return requested"),
    (r"return notification for proof of delivery", "Return delivered back to you"),
    (r"acknowledgement of pod|\bproof of delivery\b", "Delivered (proof of delivery)"),
    (r"delivered (?:to customer )?but status|change (?:the )?tracking status", "Tracking status wrong, delivered"),
    (r"mark the shipment rto|returned to origin|\brto\b", "RTO"),
    (r"\bndr\b|unsuccessful delivery|delivery (?:was )?unsuccessful|could not be delivered|not delivered|delivery exception",
     "Delivery failed (NDR)"),
]


def ordinal(n):
    return f"{n}{'th' if 11 <= n % 100 <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


# ---------------------------------------------------------------- the whole mail
# ------------------------------------------------------------ Amazon return requests
# SAFE-T claim mails: "Your SAFE-T Claim 47254-20830-6275004 was filed for order 402-…" (with the reason and issue)
# and "Update to SAFE-T claim 47254-… for order 402-…" (only says the status changed; the new status is in Seller Central).
_CLAIM = re.compile(r"safe-t claim\s+(\d{5}-\d{5}-\d{7})\s+(?:was filed\s+)?for order\s+(\d{3}-\d{7}-\d{7})", re.I)


def claim_details(subject, body):
    m = _CLAIM.search(subject or "")
    if not m:
        return None
    kind = "updated" if re.match(r"\s*update to safe-t", subject or "", re.I) else "filed"
    field = lambda label: (re.search(label + r"\s*:\s*(.+)", body or "", re.I) or [None, ""])[1].strip()
    return {"claim_id": m.group(1), "order_id": m.group(2), "kind": kind,
            "reason": field(r"Reason for SAFE-T claim") if kind == "filed" else "",
            "issue": field(r"Details of the issue") if kind == "filed" else ""}


# "Return authorisation notification for Order 404-…": a table of labels (Order Item, ASIN, Sku, Return Quantity,
# Return Reason, and Customer's Comment when the customer typed one), then the values in the same order, one a line.
# A comment can run over several lines, so each item is found by its ASIN line (the line after the item's title).
AMAZON_ORDER_ID = re.compile(r"\b\d{3}-\d{7}-\d{7}\b")
_RET_LABELS = {"order item": "item", "asin": "asin", "sku": "sku", "return quantity": "qty", "return reason": "reason",
               "customer's comment": "comment", "customer comment": "comment", "customers comment": "comment"}
_ASIN = re.compile(r"^B0[A-Z0-9]{8}$")


def return_details(subject, body):
    """The details of an Amazon return request mail, or None if it isn't one (or has no order ID).
    {order_id, request_date, policy, items: [{item, asin, sku, qty, reason, comment}], reason, comment, awb, carrier}"""
    if not re.search(r"return authori[sz]ation", subject or "", re.I):
        return None
    lines = [l.strip() for l in (body or "").splitlines() if l.strip()]

    def after(label):
        for i, l in enumerate(lines):
            if l.lower().rstrip(": ") == label and i + 1 < len(lines):
                return lines[i + 1]
        return None

    oid = AMAZON_ORDER_ID.search(after("order id") or "") or AMAZON_ORDER_ID.search(subject or "")
    if not oid:
        return None
    norm = lambda l: l.lower().replace("’", "'").rstrip(": ")
    start = next((i for i, l in enumerate(lines) if norm(l) == "order item"), None)
    items, heads = [], []
    if start is not None:
        j = start
        while j < len(lines) and norm(lines[j]) in _RET_LABELS:
            heads.append(_RET_LABELS[norm(lines[j])])
            j += 1
        end = next((k for k in range(j, len(lines)) if lines[k].lower().startswith(("using your manage returns", "thank you"))), len(lines))
        vals = lines[j:end]
        at = [k - 1 for k in range(1, len(vals)) if _ASIN.match(vals[k])]       # where each item's title is
        for n, s in enumerate(at):
            chunk = vals[s:(at[n + 1] if n + 1 < len(at) else len(vals))]
            it = {}
            for h in heads:
                if h == "comment":
                    it["comment"] = "\n".join(chunk)                            # the rest, however many lines
                    chunk = []
                    break
                it[h] = chunk.pop(0) if chunk else ""
            items.append(it)
    trk = re.search(r"Return Shipping Carrier:\s*(.*?)\s*Tracking Number:\s*(\S+)", body or "")
    first = items[0] if items else {}
    return {"order_id": oid.group(0), "request_date": after("return request date"), "policy": after("return policy check"),
            "items": items, "reason": first.get("reason") or "", "comment": first.get("comment") or "",
            "awb": trk.group(2) if trk else "", "carrier": trk.group(1) if trk else ""}


def classify(mail, attachments, ref):
    """mail: dict with subject, body, from_name, from_addr, received (ISO), bulk.
    attachments: [{filename, text, text_note}]. Returns the fields that store.save_result writes."""
    subject, body = mail.get("subject") or "", mail.get("body") or ""
    files = " ".join(a["filename"] or "" for a in attachments)
    att_text = "\n".join(a.get("text") or "" for a in attachments)
    received = datetime.fromisoformat(mail["received"]) if mail.get("received") else None
    kind, who = sender_kind(mail.get("from_name") or "", mail.get("from_addr") or "", ref)
    supplier = who if kind == "supplier" else None
    if not supplier:   # a supplier's company name in the subject or signature says whose order it is, not who sent it
        k_text = key(subject + " " + body)
        supplier = next((s["id"] for s in ref["suppliers"] if any(len(c) >= 5 and key(c) in k_text for c in s["_company"])), None)

    # PI number: subject, then file names, then attachment text, then body
    pi, pi_src, all_pis = None, None, []
    for src, text in [("subject", subject)] + [("filename", a["filename"] or "") for a in attachments] + \
                     [("pdf" if (a["filename"] or "").lower().endswith(".pdf") else "xlsx", a.get("text") or "") for a in attachments] + \
                     [("body", body[:6000])]:
        found = filename_pi(text, ref) if src == "filename" else pi_numbers(text, ref)
        for v, sid in found:
            all_pis.append((v, src))
            if pi is None:
                pi, pi_src = v, src
                if sid and not supplier:
                    supplier = sid

    newest = latest_part(body)
    everything = "\n".join([subject, body[:8000], att_text[:8000]])      # numbers can be anywhere
    words = "\n".join([subject, newest[:6000], att_text[:6000]])          # what happened: the newest message only
    category, found = categorise(subject, newest + "\n" + att_text[:3000], files, kind, mail.get("bulk"))

    # which record it belongs to: a known order, a new PI, an AWB, an Amazon order
    refinfo = {"type": None, "value": None, "link": None}
    order = None
    keyed = key(everything)
    for k, o in ref["orders_by_key"].items():
        if len(k) >= 7 and k in keyed:
            order = o
            break
    if order:
        refinfo = {"type": "order", "value": order["ref"], "link": order["id"], "order": order}
        supplier = supplier or order["supplier"]
        if category == "other":     # a mail about a known order is never ignored
            category = "supplier" if kind == "supplier" else "shipping"
    elif pi and category in ("supplier", "shipping", "payment", "other"):
        sup = next((s for s in ref["suppliers"] if s["id"] == supplier), None)
        refinfo = {"type": "newOrder", "value": pi, "link": None, "supplier": supplier,
                   "no": ordinal(sup["nextOrderNo"]) if sup and sup.get("nextOrderNo") else None,
                   "from_supplier": kind == "supplier" and category == "supplier"}
        if category == "other":
            category = "supplier"
    else:
        # numbers in the subject win over numbers further down
        for text in (subject, everything):
            amz, awb = AMAZON_ORDER.search(text), AWB_LABELLED.search(text)
            fba, rem = FBA_SHIPMENT.search(text), REMOVAL.search(text)
            if amz:
                refinfo = {"type": "amazonOrder", "value": amz.group(0), "link": None}
            elif awb and re.search(r"\d", awb.group(1)):
                refinfo = {"type": "awb", "value": awb.group(1).upper(), "link": None}
            elif fba:
                refinfo = {"type": "fbaShipment", "value": fba.group(0), "link": None}
            elif rem:
                refinfo = {"type": "removalOrder", "value": rem.group(1), "link": None}
            if refinfo["type"]:
                break

    proposals = propose(words, subject, files, category, kind, ref, refinfo, received) if category != "other" else []
    # a courier or Amazon status is information for the RTO list, not an order change: kept apart from proposals
    return_status = next((p["status"] for p in proposals if p["kind"] == "rto"), None)
    proposals = [p for p in proposals if p["kind"] != "rto"]

    # status
    pis_disagree = len({key(v) for v, _ in all_pis}) > 1 and refinfo["type"] in ("order", "newOrder")
    looks_pi = bool(re.search(r"(?<![a-z])p\.?i(?![a-z])|proforma", (subject + " " + files).lower()))
    if category == "other":
        status, why = "ignored", "not about suppliers, shipping, payments, stock, deliveries or returns"
    elif pis_disagree:
        status, why = "needs_review", "different PI numbers: " + ", ".join(f"{v} ({s})" for v, s in all_pis[:4])
    elif refinfo["type"] == "newOrder" and not refinfo.get("from_supplier"):
        status, why = "needs_review", f"PI {refinfo['value']} is not in order tracking: link it to an order"
    elif refinfo["type"] is None:
        status = "needs_review"
        why = ("looks like a PI but no PI number was found" if looks_pi else
               "no order, PI, AWB or Amazon order number found")
    elif proposals:
        status, why = "proposal", f"{len(proposals)} proposal(s) for {refinfo['value']}"
    else:
        status, why = "filed", f"filed under {refinfo['value']}" + (f": {return_status}" if return_status else ", nothing to propose")
    notes = [a for a in attachments if a.get("text_note")]
    if notes and status != "ignored":
        why += "; " + "; ".join(f"{a['filename']}: {a['text_note']}" for a in notes[:2])

    refinfo.pop("order", None)
    refinfo.pop("from_supplier", None)
    return {"category": category, "supplier": supplier or (who if kind else None), "ref": {k: refinfo.get(k) for k in ("type", "value", "link")},
            "pi_number": pi, "pi_source": pi_src, "status": status, "why": why, "found": found, "proposals": proposals,
            "return_status": return_status, "sender_kind": kind,
            "return_details": return_details(subject, mail.get("body")) if return_status == "Return requested" else None}
