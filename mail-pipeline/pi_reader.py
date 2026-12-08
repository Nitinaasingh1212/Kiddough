"""Reads the quantities out of a supplier's PI file that follows their usual layout, and turns them into a
"PI quantities" proposal in the website's units. No AI: the layouts are fixed, and lines are matched through
public/js/catalogue.js.

  Jenny   a header row with "ASIN" and "Total QTY", one line per item below it (matched by ASIN)
  Sarah   her POCB invoice: item in B, qty in D, no ASINs   } read by the layout in catalogue.js: each line is
  May     her PI tab: item in C, qty in F, no ASINs         } found by its item text (make_catalogue.py)
"""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_catalogue():
    f = ROOT / "public" / "js" / "catalogue.js"
    text = f.read_text(encoding="utf-8")
    return json.loads(text[text.index("{"): text.rindex("}") + 1])


def _norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip().lower()


def read_lines(path):
    """[(row, item, asin, qty)] from the first sheet, or [] if the file isn't in a PI layout."""
    import openpyxl
    try:
        ws = openpyxl.load_workbook(path, data_only=True, read_only=True).worksheets[0]
    except Exception:
        return []
    rows = list(ws.iter_rows(min_row=1, max_row=200, values_only=True))
    head_i = cols = None
    for i, r in enumerate(rows[:20]):
        names = [_norm(v) for v in r]
        if "asin" in names and any(n.startswith("total qty") for n in names):
            head_i = i
            cols = {"asin": names.index("asin"), "qty": next(j for j, n in enumerate(names) if n.startswith("total qty")),
                    "item": next((j for j, n in enumerate(names) if n == "item"), 1)}
            break
    if head_i is None:
        return []
    out = []
    for i in range(head_i + 1, len(rows)):
        r = rows[i]
        if any(_norm(v).startswith("total") for v in r[:12] if v is not None) and not r[cols["asin"]]:
            break
        asin, qty = r[cols["asin"]], r[cols["qty"]]
        if asin and isinstance(qty, (int, float)) and qty > 0:
            out.append((i + 1, _norm(r[cols["item"]]), str(asin).strip(), float(qty)))
    return out


def _col(letters):
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n - 1


def read_by_layout(path, cat):
    """(found, skipped, number) for a file in the supplier's own layout (catalogue cells "item" and "qty"),
    or None if too few of the catalogue's lines are in it (not this supplier's layout)."""
    import openpyxl
    cells = (cat or {}).get("cells") or {}
    if not cells.get("item") or not cells.get("qty"):
        return None
    try:
        ws = openpyxl.load_workbook(path, data_only=True, read_only=True).worksheets[0]
    except Exception:
        return None
    rows = [list(r) for r in ws.iter_rows(min_row=1, max_row=300, values_only=True)]
    ic, qc = _col(cells["item"]), _col(cells["qty"])
    cell = lambda i, c: rows[i][c] if 0 <= i < len(rows) and c < len(rows[i]) else None
    by_text = {}
    for i in range(len(rows)):
        t = _norm(cell(i, ic))
        if t:
            by_text.setdefault(t, []).append(i)
    seen, found, skipped = 0, [], []
    for x in cat["rows"]:
        t = _norm(x["item"])
        i = x["row"] - 1 if _norm(cell(x["row"] - 1, ic)) == t else (by_text[t][0] if len(by_text.get(t, [])) == 1 else -1)
        if i < 0:
            continue
        seen += 1
        qty = cell(i, qc)
        if not isinstance(qty, (int, float)) or qty <= 0:
            continue
        if not x.get("productId"):
            skipped.append(x["item"][:30])
            continue
        found.append({"productId": x["productId"], "name": x["productName"], "qty": round(qty / (x.get("piecesPerUnit") or 1)),
                      "piQty": qty, "row": i + 1})
    if seen < max(3, len(cat["rows"]) / 2):
        return None
    m = re.fullmatch(r"([A-Z]+)(\d+)", cells.get("number") or "")
    number = cell(int(m.group(2)) - 1, _col(m.group(1))) if m else None
    return found, skipped, (str(number).strip() if number not in (None, "") else None)


def qty_proposal(path, supplier):
    """{"kind": "qty", ...} for the website, or None. Quantities are in our units (packs), not the PI's pieces."""
    cat = load_catalogue().get(supplier)
    lines = read_lines(path)
    if cat and not lines:
        got = read_by_layout(path, cat)
        if not got or not got[0]:
            return None
        found, skipped, number = got
        why = f"read from {Path(path).name} ({len(found)} lines, in {supplier.capitalize()}'s PI layout"
        why += f", PI no. {number}" if number else ""
        why += f"; not on the site: {', '.join(skipped[:3])})" if skipped else ")"
        return {"kind": "qty", "by": "rule", "why": why, "lines": found}
    if not cat or not lines:
        return None
    by_row = {x["row"]: x for x in cat["rows"]}
    by_asin = {}
    for x in cat["rows"]:
        by_asin.setdefault(x["asin"], []).append(x)
    found, skipped = [], []
    for row, item, asin, qty in lines:
        c = by_row.get(row)
        if not (c and (_norm(c["item"]) == item or c["asin"] == asin)):       # same row as the template, or move on
            options = by_asin.get(asin, [])
            c = options[0] if len(options) == 1 else next((o for o in options if _norm(o["item"]) == item), None)
        if not c or not c.get("productId"):
            skipped.append(f"{item[:30]} ({asin})")
            continue
        found.append({"productId": c["productId"], "name": c["productName"], "qty": round(qty / (c.get("piecesPerUnit") or 1)),
                      "piQty": qty, "row": row})
    if not found:
        return None
    why = f"read from {Path(path).name} ({len(found)} lines, matched by ASIN"
    why += f"; not on the site: {', '.join(skipped[:3])})" if skipped else ")"
    return {"kind": "qty", "by": "rule", "why": why, "lines": found}
