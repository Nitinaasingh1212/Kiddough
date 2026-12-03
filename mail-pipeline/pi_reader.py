"""Reads the quantities out of a supplier's PI file that follows their usual layout (Jenny's: a header row with
"ASIN" and "Total QTY", one line per item below it), and turns them into a "PI quantities" proposal in the
website's units. No AI: the layout is fixed, and lines are matched through public/js/catalogue.js.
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


def qty_proposal(path, supplier):
    """{"kind": "qty", ...} for the website, or None. Quantities are in our units (packs), not the PI's pieces."""
    cat = load_catalogue().get(supplier)
    lines = read_lines(path)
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
