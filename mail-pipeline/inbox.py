"""Read-only access to the mailbox in .env.

Two locks keep this read-only:
  1. Folders are opened with EXAMINE (imaplib's readonly=True) and bodies are fetched with
     BODY.PEEK, so the server never marks a mail as read.
  2. ReadOnlyIMAP refuses every IMAP command that can change the mailbox (STORE, COPY, MOVE,
     EXPUNGE, APPEND, CREATE, DELETE, RENAME, ...), before it is sent.
"""

import email
import email.policy
import imaplib
import re

from test_imap import load_config  # same .env reader as the first test

# Commands that only read. Anything else is refused.
READ_ONLY = {"CAPABILITY", "LOGIN", "AUTHENTICATE", "LOGOUT", "NOOP", "LIST", "LSUB", "STATUS",
             "EXAMINE", "SELECT", "SEARCH", "FETCH", "UID", "CLOSE", "CHECK", "ID", "NAMESPACE",
             "ENABLE", "STARTTLS", "XLIST"}
UID_READ_ONLY = {"SEARCH", "FETCH"}


class ReadOnlyIMAP(imaplib.IMAP4_SSL):
    def _command(self, name, *args):
        name = name.upper()
        if name not in READ_ONLY:
            raise PermissionError(f"Refused IMAP {name}: this pipeline is read-only.")
        if name == "UID" and args and str(args[0]).upper() not in UID_READ_ONLY:
            raise PermissionError(f"Refused IMAP UID {args[0]}: this pipeline is read-only.")
        if name == "FETCH" or (name == "UID" and args and str(args[0]).upper() == "FETCH"):
            spec = " ".join(str(a) for a in args).upper()
            if re.search(r"BODY\[", spec) or "RFC822" in spec.replace("RFC822.SIZE", ""):
                raise PermissionError("Refused a FETCH that would mark mail as read: use BODY.PEEK[].")
        return super()._command(name, *args)

    def select(self, mailbox="INBOX", readonly=True):
        if not readonly:
            raise PermissionError("This pipeline opens folders read-only only.")
        return super().select(mailbox, readonly=True)


class DraftIMAP(imaplib.IMAP4_SSL):
    """The one write the pipeline may do: add a mail to the Drafts folder (replies typed on the website).
    It never sends, and every other command that changes the mailbox is refused, as in ReadOnlyIMAP."""
    drafts = None

    def _command(self, name, *args):
        name = name.upper()
        if name == "APPEND":
            if not self.drafts or str(args[0]).strip('"') != self.drafts:
                raise PermissionError("Refused APPEND outside the Drafts folder.")
            return super()._command(name, *args)
        if name not in ("CAPABILITY", "LOGIN", "LOGOUT", "NOOP", "LIST", "ID", "NAMESPACE"):
            raise PermissionError(f"Refused IMAP {name}: the draft connection can only add drafts.")
        return super()._command(name, *args)


def save_draft(msg):
    """Saves an email.message.EmailMessage as a Gmail draft. Returns the Drafts folder name."""
    cfg = load_config()
    imap = DraftIMAP(cfg["imap_host"], cfg["imap_port"])
    try:
        imap.login(cfg["address"], cfg["password"])
        drafts = next((n for n, flags in folders(imap) if "\\Drafts" in flags), None)
        if not drafts:
            raise RuntimeError("No Drafts folder found in the mailbox.")
        imap.drafts = drafts
        status, data = imap.append(f'"{drafts}"', "(\\Draft)", imaplib.Time2Internaldate(__import__("time").time()),
                                   msg.as_bytes())
        if status != "OK":
            raise RuntimeError(f"The mailbox refused the draft: {data}")
        return drafts
    finally:
        try:
            imap.logout()
        except Exception:
            pass


def connect():
    cfg = load_config()
    imap = ReadOnlyIMAP(cfg["imap_host"], cfg["imap_port"])
    imap.login(cfg["address"], cfg["password"])
    return imap, cfg


def folders(imap):
    """[(name, flags)] of every folder, read with LIST."""
    out = []
    status, data = imap.list()
    for raw in data or []:
        line = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else str(raw)
        m = re.match(r'\((?P<flags>[^)]*)\) "(?P<sep>[^"]*)" (?P<name>.+)$', line)
        if m:
            out.append((m.group("name").strip().strip('"'), m.group("flags")))
    return out


def open_folder(imap, name):
    status, data = imap.select(f'"{name}"', readonly=True)
    if status != "OK":
        raise RuntimeError(f'Could not open folder "{name}".')
    status, data = imap.response("UIDVALIDITY")
    return int(data[0]) if data and data[0] else 0


def search(imap, criteria):
    status, data = imap.uid("SEARCH", None, criteria)
    if status != "OK":
        raise RuntimeError(f"Search failed: {criteria}")
    return [int(u) for u in data[0].split()]


def gmail_raw(imap, query):
    """Gmail's own search syntax (X-GM-RAW), e.g. 'newer_than:30d -category:promotions'."""
    escaped = query.replace("\\", "\\\\").replace('"', '\\"')
    return search(imap, f'X-GM-RAW "{escaped}"')


def fetch_message(imap, uid):
    """The whole mail, without marking it read. Returns (EmailMessage, size in bytes, gmail labels)."""
    status, parts = imap.uid("FETCH", str(uid), "(BODY.PEEK[] RFC822.SIZE X-GM-LABELS)")
    if status != "OK":
        return None, 0, ""
    raw, meta = None, ""
    for p in parts:
        if isinstance(p, tuple):
            meta, raw = p[0].decode("utf-8", "replace"), p[1]
    if raw is None:
        return None, 0, ""
    size = int(m.group(1)) if (m := re.search(r"RFC822\.SIZE (\d+)", meta)) else len(raw)
    labels = m.group(1) if (m := re.search(r"X-GM-LABELS \(([^)]*)\)", meta)) else ""
    return email.message_from_bytes(raw, policy=email.policy.default), size, labels


def fetch_sizes(imap, uids):
    """{uid: size} for many mails at once, without opening them."""
    sizes = {}
    for i in range(0, len(uids), 500):
        chunk = ",".join(str(u) for u in uids[i:i + 500])
        status, data = imap.uid("FETCH", chunk, "(RFC822.SIZE)")
        for item in data or []:
            line = item.decode() if isinstance(item, bytes) else str(item[0] if isinstance(item, tuple) else item)
            u, s = re.search(r"UID (\d+)", line), re.search(r"RFC822\.SIZE (\d+)", line)
            if u and s:
                sizes[int(u.group(1))] = int(s.group(1))
    return sizes
