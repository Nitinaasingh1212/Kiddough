"""Turns a supplier's PI template (.xlsx) into public/js/catalogue.js and copies the template to
public/templates/, for the Build order screen (PO and suggested PI downloads).

    py tools/make_catalogue.py "PI--fill in the sheet for new orders Final (2).xlsx"

Reads rows 7 to 48 of the first sheet: item (B), description (D), ASIN (E), qty per carton (F),
carton size (H), CBM per carton (I), net and gross weight (J, K), unit price (P).
Rows are matched to the website's products by ASIN, because Jenny's item names differ from ours.
Once imported to the Google Sheet (py tools/import_catalogue.py), the "Supplier catalogue" tab
can change any of these numbers without touching code.
"""

import json
import shutil
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
SUPPLIER = "jenny"
FIRST, LAST, TOTALS = 7, 48, 49

# Agreed 3 Dec 2026: two rows in Jenny's file carried another row's ASIN.
ASIN_FIXES = {13: "B0BXLSF4FY",    # (White) 5M edge protector + 8pc corner guard (had the brown one's)
              17: "B0F7QZ4WJW"}    # Brown U-shape corner guard in bulk (had the U-shape edge protector's)
# The PI counts these in pieces; the website counts packs.
PIECES_PER_UNIT = {"B09P8LM1SL": 10, "B07BTVPJGX": 10, "B0F7QZ4WJW": 10, "B0F7R17KYX": 10,   # corner guards, pack of 10
                   "B09794FZ5L": 4}                                                          # angle lock, pack of 4


def site_products():
    text = (ROOT / "public" / "js" / "data.js").read_text(encoding="utf-8")
    data = json.loads(text[text.index("{"): text.rindex("}") + 1])
    return [p for p in data["products"] if p["supplier"] == SUPPLIER]


def clean(v):
    return " ".join(str(v).split()) if v is not None else ""


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def main(path):
    ws = openpyxl.load_workbook(path).worksheets[0]
    by_asin = {}
    for p in site_products():
        if p.get("asin"):
            by_asin.setdefault(p["asin"], p)
    rows, unmatched = [], []
    for r in range(FIRST, LAST + 1):
        asin = ASIN_FIXES.get(r) or clean(ws.cell(r, 5).value)
        p = by_asin.get(asin)
        if not p:
            unmatched.append(f"row {r}: {clean(ws.cell(r, 2).value)} ({asin})")
        rows.append({
            "row": r, "no": clean(ws.cell(r, 1).value).replace(".0", ""), "item": clean(ws.cell(r, 2).value),
            "desc": clean(ws.cell(r, 4).value), "asin": asin, "asinFixed": r in ASIN_FIXES,
            "productId": p["id"] if p else None, "productName": p["name"] if p else None,
            "perCarton": num(ws.cell(r, 6).value), "piecesPerUnit": PIECES_PER_UNIT.get(asin, 1),
            "cartonSize": clean(ws.cell(r, 8).value), "cbm": num(ws.cell(r, 9).value),
            "nw": num(ws.cell(r, 10).value), "gw": num(ws.cell(r, 11).value), "price": num(ws.cell(r, 16).value),
        })
    catalogue = {SUPPLIER: {
        "supplier": SUPPLIER, "source": Path(path).name, "template": "templates/jenny-pi.xlsx",
        "firstRow": FIRST, "lastRow": LAST, "totalsRow": TOTALS,
        "cells": {"qty": "G", "asin": "E", "title": "A2", "numberLabel": "P3", "number": "Q3", "date": "Q4"},
        "container": {"cbm": 30, "tolerance": 1},
        "rows": rows,
    }}
    out = ROOT / "public" / "js" / "catalogue.js"
    out.write_text("/* Supplier catalogues for the Build order screen. Made by tools/make_catalogue.py from the supplier's PI file;\n"
                   "   the Google Sheet's \"Supplier catalogue\" tab, when present, overrides these numbers. */\n"
                   "window.SUPPLIER_CATALOGUE = " + json.dumps(catalogue, indent=1, ensure_ascii=False) + ";\n", encoding="utf-8")
    (ROOT / "public" / "templates").mkdir(exist_ok=True)
    shutil.copyfile(path, ROOT / "public" / "templates" / "jenny-pi.xlsx")
    print(f"{len(rows)} rows → public/js/catalogue.js; template → public/templates/jenny-pi.xlsx")
    print("matched to site products:", sum(1 for x in rows if x["productId"]), "| not on the site:", unmatched or "none")
    print("pieces per unit:", {x["item"][:30]: x["piecesPerUnit"] for x in rows if x["piecesPerUnit"] != 1})


if __name__ == "__main__":
    main(sys.argv[1])
