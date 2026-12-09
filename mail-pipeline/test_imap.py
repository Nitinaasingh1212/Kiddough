"""List mails and their attachments from an IMAP mailbox. Read-only.

Settings come from .env (in this folder or the folder above):

    MAIL_ADDRESS     the mailbox to log in to
    MAIL_PASSWORD    the app password (GMAIL_APP_PASSWORD also works)
    MAIL_IMAP_HOST   default imap.gmail.com
    MAIL_IMAP_PORT   default 993
    MAIL_FOLDER      default INBOX
    MAIL_SEARCH      IMAP search, e.g. TO "you+kdtest@gmail.com"
                     (default: mails from the last 7 days)
    MAIL_MAX         most mails to show, newest first (default 25)

The folder is opened read-only and bodies are fetched with BODY.PEEK,
so nothing is marked as read, moved or deleted.

Run:  py test_imap.py
"""

import email
import email.policy
import imaplib
import sys
from datetime import date, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load_config():
    """Read KEY=VALUE lines from .env here and in the folder above (here wins for a key set in both).
    Spaces around = are fine."""
    files = [p for p in (HERE / ".env", HERE.parent / ".env") if p.exists()]
    if not files:
        sys.exit("No .env found next to this script or in the folder above.")
    env_file = " or ".join(str(p) for p in files)

    env = {}
    for f in files:
        for line in f.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]  # only quotes that wrap the whole value
            if value or key.strip() not in env:
                env.setdefault(key.strip(), value)

    address = env.get("MAIL_ADDRESS", "")
    password = (env.get("MAIL_PASSWORD") or env.get("GMAIL_APP_PASSWORD") or "").replace(" ", "")
    if not address or not password:
        sys.exit(f"Set MAIL_ADDRESS and MAIL_PASSWORD (or GMAIL_APP_PASSWORD) in {env_file}")

    week_ago = (date.today() - timedelta(days=7)).strftime("%d-%b-%Y")
    return {
        "address": address,
        "password": password,
        "imap_host": env.get("MAIL_IMAP_HOST", "imap.gmail.com"),
        "imap_port": int(env.get("MAIL_IMAP_PORT", "993")),
        "smtp_host": env.get("MAIL_SMTP_HOST", "smtp.gmail.com"),
        "smtp_port": int(env.get("MAIL_SMTP_PORT", "465")),
        "folder": env.get("MAIL_FOLDER", "INBOX"),
        "search": env.get("MAIL_SEARCH") or f"SINCE {week_ago}",
        "max": int(env.get("MAIL_MAX", "25")),
        "test_to": env.get("MAIL_TEST_TO", ""),
    }


def attachments_of(msg):
    """Every part that carries a file name, including ones nested in forwards."""
    found = []
    for part in msg.walk():
        name = part.get_filename()
        if not name or part.is_multipart():
            continue
        payload = part.get_payload(decode=True) or b""
        found.append((name, part.get_content_type(), len(payload)))
    return found


def main():
    sys.stdout.reconfigure(errors="replace")
    cfg = load_config()

    try:
        imap = imaplib.IMAP4_SSL(cfg["imap_host"], cfg["imap_port"])
        imap.login(cfg["address"], cfg["password"])
    except imaplib.IMAP4.error as exc:
        sys.exit(
            f"Login failed: {exc}\n"
            "Check MAIL_ADDRESS, and that MAIL_PASSWORD is an app password for that same account."
        )

    try:
        status, _ = imap.select(f'"{cfg["folder"]}"', readonly=True)
        if status != "OK":
            sys.exit(f'Could not open folder "{cfg["folder"]}".')

        status, data = imap.uid("SEARCH", None, cfg["search"])
        if status != "OK":
            sys.exit(f"Search failed: {cfg['search']}")
        uids = data[0].split()
        shown = uids[-cfg["max"]:][::-1]  # newest first

        print(f"Logged in to {cfg['imap_host']} as {cfg['address']}")
        print(f"Folder: {cfg['folder']} (read-only)   Search: {cfg['search']}")
        print(f"Found {len(uids)} mail(s), showing {len(shown)}\n")

        for n, uid in enumerate(shown, 1):
            status, parts = imap.uid("FETCH", uid, "(BODY.PEEK[])")
            raw = next((p[1] for p in parts if isinstance(p, tuple)), None)
            if status != "OK" or raw is None:
                print(f"[{n}] uid {uid.decode()}: could not fetch\n")
                continue

            msg = email.message_from_bytes(raw, policy=email.policy.default)
            try:
                when = parsedate_to_datetime(msg["Date"]).astimezone().strftime("%d %b %Y %H:%M")
            except (TypeError, ValueError):
                when = msg["Date"] or "?"

            print(f"[{n}] {when}   uid {uid.decode()}")
            print(f"    From:    {msg['From']}")
            print(f"    Subject: {msg['Subject']}")
            files = attachments_of(msg)
            if files:
                print("    Attachments:")
                for name, ctype, size in files:
                    print(f"      - {name}  ({ctype}, {size / 1024:.1f} KB)")
            else:
                print("    Attachments: none")
            print()
    finally:
        try:
            imap.logout()
        except imaplib.IMAP4.error:
            pass


if __name__ == "__main__":
    main()
