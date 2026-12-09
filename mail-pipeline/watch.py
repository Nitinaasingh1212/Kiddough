"""Keeps the website's Mails screen in step with the ops mailbox. Runs until you stop it (Ctrl+C or close the window).

    py watch.py                     every 10 minutes: fetch new mail (read-only), sync, and Amazon return requests → orders
                                    sheet (returns_sync.py); every minute: replies → Gmail drafts
    py watch.py --every 5           fetch and sync every 5 minutes
    py watch.py --once              one round, then stop (for Task Scheduler or cron)

Every minute it also asks the sheet whether someone pressed "Check mail now" on the website's Mails screen;
if so it fetches and syncs straight away, and tells the website when it starts, or that it failed.

On Windows, double-click start-mail-sync.bat. On the VPS, see README.md (systemd or cron).
Writes what it did to out/watch.log (next to mail.db). Only one copy runs at a time.
"""

import argparse
import os
import subprocess
import sys
import time
import urllib.parse
from datetime import datetime
from pathlib import Path

from run import DATA

HERE = Path(__file__).resolve().parent
LOCK = DATA / "watch.lock"
LOG = DATA / "out" / "watch.log"


def log(text):
    line = f"{datetime.now():%Y-%m-%d %H:%M:%S}  {text}"
    print(line, flush=True)
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def step(name, *args):
    t = time.time()
    p = subprocess.run([sys.executable, str(HERE / name), *args], cwd=HERE, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", env=dict(os.environ, PYTHONIOENCODING="utf-8"))
    out = (p.stdout + p.stderr).strip().splitlines()
    summary = " | ".join(l.strip() for l in out if l.strip() and not l.startswith("  "))[:300]
    log(f"{name} {' '.join(args)} → {'ok' if p.returncode == 0 else 'FAILED'} in {time.time() - t:.0f}s: {summary}")
    step.last = f"{name}: {summary}"
    return p.returncode == 0


# ------------------------------------------------------------ "Check mail now" on the website
def sheet():
    """(url, token), or None when .env has no SHEET_URL / SHEET_TOKEN (then the button can't reach us)."""
    import sync
    try:
        return sync.sheet_config()
    except SystemExit:
        return None


def asked(cfg):
    """The website's waiting request {id, at, by, status}, or None. Also tells the sheet we're running."""
    import sync
    try:
        out = sync.call(cfg[0] + "?" + urllib.parse.urlencode({"token": cfg[1], "only": "mailsync", "from": "watch"}), timeout=60)
    except Exception as exc:              # the sheet can't be reached this minute: try again next minute
        log(f"could not ask the sheet for 'Check mail now': {exc}")
        return None
    st = (out.get("mailSync") or {}) if out.get("ok") else {}
    return st.get("request") if st.get("pending") else None


def tell(cfg, req, status, error=""):
    import sync
    try:
        sync.write(cfg[0], cfg[1], "mailSyncStatus", {"id": req["id"], "status": status, "error": error})
    except Exception as exc:
        log(f"could not tell the sheet '{status}': {exc}")


def running(pid):
    """Is a Python process with this id still running? (A closed window leaves the lock file behind.)"""
    if not pid or pid == os.getpid():
        return False
    if os.name == "nt":
        try:
            out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                                 capture_output=True, text=True, timeout=20).stdout
        except Exception:
            return True                        # can't tell: be careful and treat it as running
        return "python" in out.lower()
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except Exception:
        return True


def take_lock():
    if LOCK.exists():
        try:
            pid = int(LOCK.read_text().strip() or 0)
        except (OSError, ValueError):
            pid = 0
        if running(pid):
            sys.exit(f"Another copy is already running (process {pid}). Close that window first.")
        log("an old lock file was left behind by a closed window: taking it over")
    LOCK.write_text(str(os.getpid()))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--every", type=int, default=10, help="minutes between mail fetches")
    ap.add_argument("--once", action="store_true")
    a = ap.parse_args()
    take_lock()
    cfg = sheet()
    if not cfg:
        log("no SHEET_URL / SHEET_TOKEN in .env: 'Check mail now' on the website won't reach this computer")
    try:
        last_fetch, handled = 0, None
        while True:
            LOCK.touch()
            if not cfg:                        # .env added or filled in while running: pick it up without a restart
                cfg = sheet()
                if cfg:
                    log("found SHEET_URL / SHEET_TOKEN in .env: 'Check mail now' on the website now reaches this computer")
            req = asked(cfg) if cfg else None
            if req and req.get("id") == handled:
                req = None                     # done already; waiting for the sheet to see the sync
            if req:
                log(f"'Check mail now' pressed on the website by {req.get('by')} at {req.get('at')}")
                tell(cfg, req, "running")
            if time.time() - last_fetch >= a.every * 60 or a.once or req:
                ok = step("run.py", "--days", "30") and step("sync.py", "--apply")
                if ok:                         # its own step: a problem with the orders sheet never stops the mail sync
                    step("returns_sync.py", "--apply")
                if req:
                    handled = req.get("id")
                    if not ok:
                        tell(cfg, req, "failed", step.last)
                last_fetch = time.time()
            step("outbox.py", "--apply")
            if a.once:
                break
            time.sleep(60)
    except KeyboardInterrupt:
        log("stopped")
    finally:
        LOCK.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
