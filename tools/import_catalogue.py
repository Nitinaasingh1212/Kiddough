"""Puts public/js/catalogue.js into the Google Sheet's "Supplier catalogue" tab, so the desk can change carton
sizes, CBM, prices and pieces-per-pack there without touching code. Rows already in the tab are kept as the
desk edited them; add --replace to overwrite them from the file.

    py tools/import_catalogue.py            (needs SHEET_URL and SHEET_TOKEN in .env or .dev.vars)
    py tools/import_catalogue.py --replace
"""

import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def sheet():
    import os
    vals = {k: os.environ[k] for k in ("SHEET_URL", "SHEET_TOKEN") if os.environ.get(k)}   # for tests
    for f in (ROOT / "mail-pipeline" / ".env", ROOT / ".env", ROOT / ".dev.vars"):
        if f.exists():
            for line in f.read_text(encoding="utf-8-sig").splitlines():
                k, _, v = line.partition("=")
                if k.strip() in ("SHEET_URL", "SHEET_TOKEN") and v.strip() and k.strip() not in vals:
                    vals[k.strip()] = v.strip().strip('"')
    return vals["SHEET_URL"], vals["SHEET_TOKEN"]


def main():
    text = (ROOT / "public" / "js" / "catalogue.js").read_text(encoding="utf-8")
    cat = json.loads(text[text.index("{"): text.rindex("}") + 1])
    url, token = sheet()
    for supplier, c in cat.items():
        rows = [dict(x, note=("ASIN corrected 3 Dec 2026" if x.get("asinFixed") else "")) for x in c["rows"]]
        body = {"action": "setCatalogue", "token": token, "by": "catalogue import", "supplier": supplier,
                "rows": rows, "replace": "--replace" in sys.argv}
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        out = json.loads(urllib.request.urlopen(req, timeout=120).read())
        print(supplier, "→", out if not out.get("ok") else f"{out['added']} added, {out['replaced']} replaced")


if __name__ == "__main__":
    main()
