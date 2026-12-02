"""Send the four sample PIs to the test address, one mail each.

Uses the same .env as test_imap.py. Mails go to MAIL_TEST_TO, which
defaults to the "+kdtest" form of MAIL_ADDRESS (it still lands in that
same mailbox, but test_imap.py can search for it on its own).

Run:  py make_sample_pis.py   then   py send_test_mails.py
"""

import smtplib
import sys
from email.message import EmailMessage

from test_imap import HERE, load_config

PDFS = HERE / "sample-pis"

# (subject, attachment, what it tests)
MAILS = [
    ("PI No: KD-TEST-001 - corner guards and edge guard kits",
     "PI_LotusBay_Dec2026.pdf", "PI number in the subject (and in the PDF)"),
    ("Proforma invoice for your order",
     "PI_KD-TEST-002.pdf", "PI number only in the file name"),
    ("Updated PI attached",
     "Proforma_Invoice.pdf", "PI number only inside the PDF"),
    ("Quotation as discussed",
     "Quotation_Dec2026.pdf", "no PI number anywhere (should go to Needs review)"),
]


def plus_address(address, tag="kdtest"):
    user, domain = address.split("@", 1)
    return f"{user.split('+')[0]}+{tag}@{domain}"


def main():
    cfg = load_config()
    to = cfg["test_to"] or plus_address(cfg["address"])

    missing = [f for _, f, _ in MAILS if not (PDFS / f).exists()]
    if missing:
        sys.exit(f"Missing {', '.join(missing)}. Run py make_sample_pis.py first.")

    with smtplib.SMTP_SSL(cfg["smtp_host"], cfg["smtp_port"]) as smtp:
        smtp.login(cfg["address"], cfg["password"])
        for subject, filename, tests in MAILS:
            msg = EmailMessage()
            msg["From"] = cfg["address"]
            msg["To"] = to
            msg["Subject"] = subject
            msg.set_content(
                "Hello,\n\nPlease find the attached document.\n\n"
                f"(Test mail for the KidDough mail pipeline. Tests: {tests}. "
                "The vendor and invoice are fictional.)\n"
            )
            msg.add_attachment((PDFS / filename).read_bytes(), maintype="application",
                               subtype="pdf", filename=filename)
            smtp.send_message(msg)
            print(f"  sent: {subject!r}  + {filename}")

    print(f"\nSent {len(MAILS)} mails to {to}")


if __name__ == "__main__":
    main()
