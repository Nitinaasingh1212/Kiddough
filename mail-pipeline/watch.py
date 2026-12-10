"""Keeps the website's Mails screen in step with the ops mailbox. Runs until you stop it (Ctrl+C or close the window).

    py watch.py                     every 10 minutes: fetch new mail (read-only), sync, and Amazon return requests → orders
                                    sheet (returns_sync.py); every minute: replies → Gmail drafts
    py watch.py --every 5           fetch and sync every 5 minutes
    py watch.py --once              one round, then stop (for Task Scheduler or cron)
    python3 watch.py --tick         for a scheduler that starts it every minute (cron on web hosting, which doesn't
                                    keep a program running): replies → drafts every time, fetch and sync when the
                                    last fetch is --every minutes old or someone pressed "Check mail now"

Every minute it also asks the sheet whether someone pressed "Check mail now" on the website's Mails screen;
if so it fetches and syncs straight away, and tells the website when it starts, or that it failed.

On Windows, double-click start-mail-sync.bat. On a server, see README.md (systemd or cron).
Writes what it did to out/watch.log (next to mail.db). Only one copy runs at a time: a --tick that finds a
round still running stops quietly, unless that round started over 30 minutes ago (then it is taken to be stuck).
"""

import argparse
import json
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
STATE = DATA / "out" / "tick.json"       # --tick: when it last fetched, and the "Check mail now" request it handled
STUCK = 30 * 60                           # --tick: a round holding the lock this long is taken to be stuck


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


def take_lock(tick=False):
    """True when this copy may run. The window (or --once) stops with a message if another copy is running;
    a --tick gives way quietly (False), unless the other copy has held the lock for STUCK seconds."""
    if LOCK.exists():
        try:
            pid = int(LOCK.read_text().strip() or 0)
        except (OSError, ValueError):
            pid = 0
        try:
            age = time.time() - LOCK.stat().st_mtime
        except OSError:
            age = 0
        if running(pid):
            if not tick:
                sys.exit(f"Another copy is already running (process {pid}). Close that window first.")
            if age < STUCK:
                return False
            log(f"the round started {age / 60:.0f} minutes ago (process {pid}) looks stuck: starting a new one")
        else:
            log("an old lock file was left behind (its process has stopped): taking it over")
    LOCK.write_text(str(os.getpid()))
    return True


def drop_lock():
    """Removes the lock only if it is still ours (a later --tick may have taken over a stuck round's lock)."""
    try:
        if LOCK.read_text().strip() == str(os.getpid()):
            LOCK.unlink()
    except OSError:
        pass


def fetch_round():
    """Fetch new mail and sync it; then the Amazon returns, in their own step: a problem with the orders sheet
    never stops the mail sync. True when the fetch and the sync both worked."""
    ok = step("run.py", "--days", "30") and step("sync.py", "--apply")
    if ok:
        step("returns_sync.py", "--apply")
    return ok


def tick(every):
    """One round for a scheduler that starts this every minute: the website's "Check mail now", the fetch and sync
    when due, and the replies. What it must remember between rounds is kept in out/tick.json."""
    try:
        st = json.loads(STATE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        st = {}
    cfg = sheet()
    req = asked(cfg) if cfg else None
    if req and req.get("id") == st.get("handled"):
        req = None                             # done already; waiting for the sheet to see the sync
    if req:
        log(f"'Check mail now' pressed on the website by {req.get('by')} at {req.get('at')}")
        tell(cfg, req, "running")
    if time.time() - st.get("last_fetch", 0) >= every * 60 or req:
        st["last_fetch"] = time.time()
        if req:
            st["handled"] = req.get("id")
        STATE.parent.mkdir(parents=True, exist_ok=True)
        STATE.write_text(json.dumps(st), encoding="utf-8")
        ok = fetch_round()
        if req and not ok:
            tell(cfg, req, "failed", step.last)
    step("outbox.py", "--apply")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--every", type=int, default=10, help="minutes between mail fetches")
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--tick", action="store_true", help="one round for a scheduler that starts this every minute")
    a = ap.parse_args()
    if a.tick:
        if not take_lock(tick=True):
            return                             # the round started a minute ago is still running
        try:
            tick(a.every)
        finally:
            drop_lock()
        return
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
                ok = fetch_round()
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
        drop_lock()


if __name__ == "__main__":
    main()
