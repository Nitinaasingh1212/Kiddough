"""Turns a supplier's PI template (.xlsx) into its part of public/js/catalogue.js and copies the template to
public/templates/, for the Build order screen (PO and suggested PI downloads), the "Update PI / PL" upload on
Open orders, and the mail pipeline's PI reader.

    py tools/make_catalogue.py jenny "PI--fill in the sheet for new orders Final (2).xlsx"
    py tools/make_catalogue.py sarah "Kiddough Order Hub/POCB 2026.xlsx"
    py tools/make_catalogue.py may   "Kiddough Order Hub/PI-Month 27.xlsx"

(A single path, with no supplier, means Jenny, as before.) Only that supplier's part of catalogue.js is
rebuilt; the others are kept as they are.

Each supplier's file has its own layout:
  jenny  rows 7-48 of the first sheet: item (B), description (D), ASIN (E), qty per carton (F), qty (G),
         carton size (H), CBM per carton (I), net and gross weight (J, K), unit price (P). Matched by ASIN.
  sarah  POCB file, rows 7-35 of Sheet1 (row 18 is the bed-rail subtotal): item (B), qty (D), price (E),
         cartons (G = D / pieces per carton), CBM (H = G x CBM per carton). Matched by colour and length,
         because her file has no ASINs.
  may    PI tab rows 14-25: item (C), qty (F), price (G). Cartons, weight and CBM come from the PL tab's
         formulas on the same rows (D = C / per carton, E = kg x D, F = l x w x h x D). Matched by name.
Once imported to the Google Sheet (py tools/import_catalogue.py), the "Supplier catalogue" tab can change
any of these numbers without touching code.
"""

import json
import re
import shutil
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent

# Agreed 3 Dec 2026: two rows in Jenny's file carried another row's ASIN.
ASIN_FIXES = {13: "B0BXLSF4FY",    # (White) 5M edge protector + 8pc corner guard (had the brown one's)
              17: "B0F7QZ4WJW"}    # Brown U-shape corner guard in bulk (had the U-shape edge protector's)
# The PI counts these in pieces; the website counts packs.
PIECES_PER_UNIT = {"B09P8LM1SL": 10, "B07BTVPJGX": 10, "B0F7QZ4WJW": 10, "B0F7R17KYX": 10,   # corner guards, pack of 10
                   "B09794FZ5L": 4}                                                          # angle lock, pack of 4


def site_products(supplier):
    text = (ROOT / "public" / "js" / "data.js").read_text(encoding="utf-8")
    data = json.loads(text[text.index("{", text.index("=")): text.rindex("}") + 1])
    return [p for p in data["products"] if p["supplier"] == supplier]


def clean(v):
    return " ".join(str(v).split()) if v is not None else ""


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def key(s):
    return re.sub(r"[^a-z0-9.]+", "", str(s or "").lower())


def formula_factor(f, pattern):
    """The number in a formula like '=D7/3' or '=G7*0.04', or None."""
    m = re.fullmatch(pattern, str(f or "").replace(" ", "").upper())
    return float(m.group(1)) if m else None


# ------------------------------------------------------------ Jenny
def jenny(path):
    ws = openpyxl.load_workbook(path).worksheets[0]
    by_asin = {}
    for p in site_products("jenny"):
        if p.get("asin"):
            by_asin.setdefault(p["asin"], p)
    rows = []
    for r in range(7, 49):
        asin = ASIN_FIXES.get(r) or clean(ws.cell(r, 5).value)
        p = by_asin.get(asin)
        rows.append({
            "row": r, "no": clean(ws.cell(r, 1).value).replace(".0", ""), "item": clean(ws.cell(r, 2).value),
            "desc": clean(ws.cell(r, 4).value), "asin": asin, "asinFixed": r in ASIN_FIXES,
            "productId": p["id"] if p else None, "productName": p["name"] if p else None,
            "perCarton": num(ws.cell(r, 6).value), "piecesPerUnit": PIECES_PER_UNIT.get(asin, 1),
            "cartonSize": clean(ws.cell(r, 8).value), "cbm": num(ws.cell(r, 9).value),
            "nw": num(ws.cell(r, 10).value), "gw": num(ws.cell(r, 11).value), "price": num(ws.cell(r, 16).value),
        })
    return {
        "supplier": "jenny", "firstRow": 7, "lastRow": 48, "totalsRow": 49,
        "cells": {"qty": "G", "item": "B", "asin": "E", "title": "A2", "numberLabel": "P3", "number": "Q3", "date": "Q4"},
        "dateFormat": "DD-Mon-YYYY", "numberFrom": "Jenny",
        "container": {"cbm": 30, "tolerance": 1},
        "rows": rows,
    }


# ------------------------------------------------------------ Sarah (POCB)
def sarah_kind(text):
    """('grey'|'white'|'conn'|'support', feet) for a bed rail or rod, else None."""
    t = text.lower()
    feet = re.search(r"(\d+(?:\.\d+)?)\.?\s*ft", t)
    if not feet or any(w in t for w in ("cloth", "middle")):
        return None
    ft = float(feet.group(1))
    if "connecting" in t:
        return "conn", ft
    if "support" in t:
        return "support", ft
    if "off white" in t or "off-white" in t:
        return "white", ft
    if "grey" in t or "gray" in t:
        return "grey", ft
    return None


def sarah(path):
    ws = openpyxl.load_workbook(path).worksheets[0]
    by_kind = {}
    for p in site_products("sarah"):
        k = sarah_kind(p["name"])
        if k:
            by_kind.setdefault(k, p)
    rows = []
    for r in range(7, 36):
        item = clean(ws.cell(r, 2).value)
        if r == 18 or not item or "total" in item.lower():
            continue
        p = by_kind.get(sarah_kind(item))
        per = formula_factor(ws.cell(r, 7).value, rf"=D{r}/(\d+(?:\.\d+)?)")
        cbm = formula_factor(ws.cell(r, 8).value, rf"=G{r}\*(\d+(?:\.\d+)?)") if per else None
        rows.append({
            "row": r, "no": clean(ws.cell(r, 1).value).replace(".0", ""), "item": item, "desc": "",
            "asin": p.get("asin") if p else None, "asinFixed": False,
            "productId": p["id"] if p else None, "productName": p["name"] if p else None,
            "perCarton": per, "piecesPerUnit": 1, "cartonSize": "", "cbm": cbm,
            "nw": None, "gw": None, "price": num(ws.cell(r, 5).value),
        })
    return {
        "supplier": "sarah", "firstRow": 7, "lastRow": 35, "totalsRow": 36,
        "cells": {"qty": "D", "item": "B", "title": "E1", "numberLabel": "E3", "number": "F3", "date": "G3"},
        "dateFormat": "Date:YYYYMMDD", "numberFrom": "Sarah",
        "container": {"cbm": 30, "tolerance": 1},
        "rows": rows,
    }


# ------------------------------------------------------------ May (Jinglang)
def may_key(text):
    t = text.lower()
    m = re.search(r"extensions?\s*part\s*:?\s*(\d+)", t)
    if m:
        return f"{m.group(1)}cm"
    if "retractable" in t:
        return "retractable"
    if "u shape" in t:
        return "u"
    if "y shape" in t:
        return "y"
    if "safety gate" in t:
        return "gate"
    return None


def may_site_key(name):
    t = name.lower()
    m = re.fullmatch(r"(\d+)\s*cm", t.strip())
    if m:
        return f"{m.group(1)}cm"
    if "retractable" in t:
        return "retractable"
    if t.startswith("u shape"):
        return "u"
    if t.startswith("y shape"):
        return "y"
    if t == "safety gate":
        return "gate"
    return None


def may(path):
    wb = openpyxl.load_workbook(path)
    pi, pl = wb["PI"], wb["PL"]
    by_key = {}
    for p in site_products("may"):
        k = may_site_key(p["name"])
        if k:
            by_key.setdefault(k, p)
    rows = []
    for r in range(14, 26):
        item = clean(pi.cell(r, 3).value)
        if not item:
            continue
        p = by_key.get(may_key(item))
        if str(pl.cell(r, 3).value or "").replace(" ", "").upper() != f"=PI!F{r}":
            sys.exit(f"PL row {r} doesn't take its quantity from PI!F{r}: the layout changed, check the file.")
        per = formula_factor(pl.cell(r, 4).value, rf"=C{r}/(\d+(?:\.\d+)?)")
        gw = formula_factor(pl.cell(r, 5).value, rf"=(\d+(?:\.\d+)?)\*D{r}")
        dims = re.fullmatch(rf"=([\d.]+)\*([\d.]+)\*([\d.]+)\*D{r}", str(pl.cell(r, 6).value or "").replace(" ", "").upper())
        cbm = round(float(dims.group(1)) * float(dims.group(2)) * float(dims.group(3)), 6) if dims else None
        rows.append({
            "row": r, "no": clean(pi.cell(r, 1).value), "item": item, "desc": "",
            "asin": p.get("asin") if p else None, "asinFixed": False,
            "productId": p["id"] if p else None, "productName": p["name"] if p else None,
            "perCarton": per, "piecesPerUnit": 1,
            "cartonSize": "*".join(dims.groups()) + " m" if dims else "", "cbm": cbm,
            "nw": None, "gw": gw, "price": num(pi.cell(r, 7).value),
        })
    return {
        "supplier": "may", "firstRow": 14, "lastRow": 25, "totalsRow": 26,
        "cells": {"qty": "F", "item": "C", "title": "B3", "numberLabel": "F4", "number": "G4", "date": "G5"},
        "alsoSheets": ["xl/worksheets/sheet2.xml"],      # the PL tab works out cartons, weight and CBM from the PI tab
        "dateFormat": "serial", "numberFrom": "May",
        "container": {"cbm": 30, "tolerance": 1},
        "rows": rows,
    }


BUILDERS = {"jenny": jenny, "sarah": sarah, "may": may}


def main(supplier, path):
    path = Path(path)
    entry = BUILDERS[supplier](path)
    template = f"templates/{supplier}-pi.xlsx"
    entry = {"supplier": supplier, "source": path.name, "template": template, **{k: v for k, v in entry.items() if k != "supplier"}}

    out = ROOT / "public" / "js" / "catalogue.js"
    catalogue = {}
    if out.exists():
        text = out.read_text(encoding="utf-8")
        catalogue = json.loads(text[text.index("{"): text.rindex("}") + 1])
    catalogue[supplier] = entry
    order = [k for k in BUILDERS if k in catalogue] + [k for k in catalogue if k not in BUILDERS]
    catalogue = {k: catalogue[k] for k in order}
    out.write_text("/* Supplier catalogues for the Build order screen. Made by tools/make_catalogue.py from the supplier's PI file;\n"
                   "   the Google Sheet's \"Supplier catalogue\" tab, when present, overrides these numbers. */\n"
                   "window.SUPPLIER_CATALOGUE = " + json.dumps(catalogue, indent=1, ensure_ascii=False) + ";\n", encoding="utf-8")
    dest = ROOT / "public" / template
    dest.parent.mkdir(exist_ok=True)
    if path.resolve() != dest.resolve():
        shutil.copyfile(path, dest)

    rows = entry["rows"]
    print(f"{supplier}: {len(rows)} rows → public/js/catalogue.js; template → public/{template}")
    for x in rows:
        print(f"  row {x['row']:>2}  {x['item'][:44]:<44} → {x['productName'] or '(not on the site)':<28}"
              f" per carton {x['perCarton'] or '-':<5} CBM {x['cbm'] or '-':<8} ${x['price']}")


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) == 1:
        args = ["jenny"] + args
    if len(args) != 2 or args[0] not in BUILDERS:
        sys.exit(__doc__)
    main(*args)
