"""Keeps the website's Mails screen in step with the ops mailbox. Runs until you stop it (Ctrl+C or close the window).

    py watch.py                     every 10 minutes: fetch new mail (read-only) and sync; every minute: replies → Gmail drafts
    py watch.py --every 5           fetch and sync every 5 minutes
    py watch.py --once              one round, then stop (for Task Scheduler or cron)

On Windows, double-click start-mail-sync.bat. On the VPS, see README.md (systemd or cron).
Writes what it did to out/watch.log (next to mail.db). Only one copy runs at a time.
"""

import argparse
import os
import subprocess
import sys
import time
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
    return p.returncode == 0


def take_lock():
    if LOCK.exists() and time.time() - LOCK.stat().st_mtime < 30 * 60:
        sys.exit(f"Another copy seems to be running (lock file {LOCK}). Delete it if not.")
    LOCK.write_text(str(os.getpid()))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--every", type=int, default=10, help="minutes between mail fetches")
    ap.add_argument("--once", action="store_true")
    a = ap.parse_args()
    take_lock()
    try:
        last_fetch = 0
        while True:
            LOCK.touch()
            if time.time() - last_fetch >= a.every * 60 or a.once:
                if step("run.py", "--days", "30"):
                    step("sync.py", "--apply")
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
