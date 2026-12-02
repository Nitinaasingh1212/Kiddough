"""Make four sample proforma invoices (PIs) for testing the mail pipeline.

All vendors are fictional and every page is watermarked as test data.
Each PDF tests a different place the PI number can be found:

    1  PI_LotusBay_Dec2026.pdf   number inside the PDF (and in the mail subject)
    2  PI_KD-TEST-002.pdf        number only in the file name
    3  Proforma_Invoice.pdf      number only inside the PDF
    4  Quotation_Dec2026.pdf     no number anywhere -> "Needs review"

Run:  py make_sample_pis.py      (writes to ./sample-pis/)
"""

from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

OUT = Path(__file__).resolve().parent / "sample-pis"
DATE = "02 Dec 2026"
BUYER = "KidDough (test buyer)<br/>Lucknow, Uttar Pradesh, India"
FOOTER = "TEST DATA: fictional vendor, made for mail pipeline testing. Not a real invoice."

ss = getSampleStyleSheet()
BODY = ParagraphStyle("body", parent=ss["Normal"], fontSize=9, leading=12)
SMALL = ParagraphStyle("small", parent=BODY, fontSize=8, leading=10, textColor=colors.grey)
BIG = ParagraphStyle("big", parent=ss["Title"], fontSize=18, leading=22, spaceAfter=2)
RIGHT = ParagraphStyle("right", parent=BODY, alignment=TA_RIGHT)
CENTER = ParagraphStyle("center", parent=BODY, alignment=TA_CENTER)

GRID = [
    ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
    ("FONTSIZE", (0, 0), (-1, -1), 9),
    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ("TOPPADDING", (0, 0), (-1, -1), 4),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
]


def watermark(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica-Bold", 54)
    canvas.setFillColor(colors.Color(0.85, 0.85, 0.85, alpha=0.5))
    canvas.translate(A4[0] / 2, A4[1] / 2)
    canvas.rotate(35)
    canvas.drawCentredString(0, 0, "SAMPLE - TEST DATA")
    canvas.restoreState()
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(colors.grey)
    canvas.drawCentredString(A4[0] / 2, 12 * mm, FOOTER)


def build(filename, title, story):
    doc = SimpleDocTemplate(
        str(OUT / filename), pagesize=A4, title=title, author="Test vendor (fictional)",
        leftMargin=16 * mm, rightMargin=16 * mm, topMargin=16 * mm, bottomMargin=22 * mm,
    )
    doc.build(story, onFirstPage=watermark, onLaterPages=watermark)
    print(f"  wrote sample-pis/{filename}")


def money(x, sym):
    return f"{sym}{x:,.2f}"


def items_table(rows, sym, head):
    total = sum(q * p for *_, q, p in rows)
    body = [head]
    for i, (*desc, q, p) in enumerate(rows, 1):
        body.append([str(i), *desc, f"{q:,}", money(p, sym), money(q * p, sym)])
    return body, total


# 1. Classic Chinese-factory layout. PI number top right, in the PDF.
def pi_lotus_bay():
    header = Table(
        [[
            Paragraph("<b>Lotus Bay Baby Goods Co., Ltd.</b> (TEST VENDOR)<br/>"
                      "No. 18 Example Road, Yinzhou District<br/>Ningbo, Zhejiang, China", BODY),
            Paragraph("<font size=14><b>PROFORMA INVOICE</b></font><br/><br/>"
                      "<b>PI No:</b> KD-TEST-001<br/><b>Date:</b> " + DATE, RIGHT),
        ]],
        colWidths=[100 * mm, 78 * mm],
    )
    rows = [
        ("Corner guard, brown (pack of 10)", 2000, 0.62),
        ("Edge guard 5 m kit, brown", 1200, 1.85),
        ("Corner guard, white (pack of 10)", 1500, 0.62),
    ]
    body, total = items_table(rows, "$", ["#", "Description", "Qty (pcs)", "Unit price", "Amount"])
    body.append(["", "", "", "Total (USD)", money(total, "$")])
    t = Table(body, colWidths=[10 * mm, 80 * mm, 26 * mm, 30 * mm, 32 * mm])
    t.setStyle(TableStyle(GRID + [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8e1d4")),
        ("ALIGN", (2, 1), (-1, -1), "RIGHT"),
        ("FONTNAME", (3, -1), (-1, -1), "Helvetica-Bold"),
    ]))
    build("PI_LotusBay_Dec2026.pdf", "Proforma invoice KD-TEST-001", [
        header, Spacer(1, 8 * mm),
        Paragraph("<b>Buyer:</b><br/>" + BUYER, BODY), Spacer(1, 6 * mm),
        t, Spacer(1, 6 * mm),
        Paragraph("<b>Terms:</b> FOB Ningbo. 30% advance, 70% before shipment. "
                  "Lead time 25 days after advance.", BODY), Spacer(1, 3 * mm),
        Paragraph("<b>Bank:</b> TEST BANK, account 0000-0000-0000 (not a real account).", BODY),
    ])


# 2. Indian GST-style layout. No PI number in the PDF; only the file name has it.
def pi_saffron_lane():
    rows = [
        ("Door handle lock (pack of 2)", "3926", 800, 74.00),
        ("Angle lock (pack of 4)", "3926", 600, 58.50),
        ("Door crack protector (pack of 3)", "3926", 400, 42.00),
    ]
    body, sub = items_table(rows, "Rs ", ["Sr", "Item", "HSN", "Qty", "Rate", "Amount"])
    gst = round(sub * 0.18, 2)
    body += [["", "", "", "", "Sub-total", money(sub, "Rs ")],
             ["", "", "", "", "GST 18%", money(gst, "Rs ")],
             ["", "", "", "", "Grand total", money(sub + gst, "Rs ")]]
    t = Table(body, colWidths=[10 * mm, 66 * mm, 18 * mm, 18 * mm, 30 * mm, 36 * mm])
    t.setStyle(TableStyle(GRID + [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3d9b1")),
        ("ALIGN", (3, 1), (-1, -1), "RIGHT"),
        ("FONTNAME", (4, -1), (-1, -1), "Helvetica-Bold"),
    ]))
    build("PI_KD-TEST-002.pdf", "Proforma invoice", [
        Paragraph("Saffron Lane Safety Products (TEST VENDOR)", BIG),
        Paragraph("Plot 7, Example Industrial Estate, Rajkot, Gujarat 360000<br/>"
                  "GSTIN: TEST-GSTIN-0000 (not real)", CENTER),
        Spacer(1, 5 * mm),
        Paragraph("<font size=13><b>PROFORMA INVOICE</b></font>", CENTER),
        Spacer(1, 5 * mm),
        Table([[Paragraph("<b>Bill to:</b><br/>" + BUYER, BODY),
                Paragraph(f"<b>Date:</b> {DATE}<br/><b>Ref:</b> your WhatsApp enquiry of 28 Nov", RIGHT)]],
              colWidths=[95 * mm, 83 * mm]),
        Spacer(1, 6 * mm),
        t, Spacer(1, 6 * mm),
        Paragraph("Payment: 50% advance by NEFT, balance on dispatch. Dispatch within 10 days.", BODY),
    ])


# 3. Boxed contract-style layout. Number sits in a label grid, only in the PDF.
def pi_jade_river():
    info = Table(
        [["Seller", "Jade River Textile Trading Co. (TEST VENDOR), Hangzhou, China"],
         ["Buyer", "KidDough (test buyer), Lucknow, India"],
         ["Proforma Invoice #", "KD-TEST-003"],
         ["Issue date", DATE],
         ["Trade terms", "CIF Nhava Sheva"]],
        colWidths=[40 * mm, 138 * mm],
    )
    info.setStyle(TableStyle(GRID + [
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#dfeaf0")),
        ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
    ]))
    rows = [
        ("Baby sleeping bag, green", "Cotton, 0-6 m", 500, 4.20),
        ("Baby sleeping bag, off white", "Cotton, 0-6 m", 500, 4.20),
        ("Baby memory foam pillow", "With cover", 300, 2.75),
    ]
    body, total = items_table(rows, "US$", ["No.", "Goods", "Spec", "Qty", "Price", "Amount"])
    body.append(["", "", "", "", "TOTAL", money(total, "US$")])
    t = Table(body, colWidths=[12 * mm, 58 * mm, 30 * mm, 20 * mm, 26 * mm, 32 * mm])
    t.setStyle(TableStyle(GRID + [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dfeaf0")),
        ("ALIGN", (3, 1), (-1, -1), "RIGHT"),
        ("FONTNAME", (4, -1), (-1, -1), "Helvetica-Bold"),
    ]))
    build("Proforma_Invoice.pdf", "Proforma invoice", [
        Paragraph("PROFORMA INVOICE / SALES CONTRACT", BIG), Spacer(1, 4 * mm),
        info, Spacer(1, 6 * mm), t, Spacer(1, 6 * mm),
        Paragraph("Payment: T/T, 30% deposit, balance against copy of B/L. "
                  "Delivery: 30 days after deposit.", BODY),
    ])


# 4. Plain quotation with no number at all. Should go to "Needs review".
def quote_maple_court():
    rows = [
        ("Potty seat ladder", 400, 6.10),
        ("Potty seat (new model)", 600, 3.40),
    ]
    body, total = items_table(rows, "$", ["#", "Product", "Qty", "Unit", "Line total"])
    body.append(["", "", "", "Total", money(total, "$")])
    t = Table(body, colWidths=[10 * mm, 86 * mm, 24 * mm, 26 * mm, 32 * mm])
    t.setStyle(TableStyle(GRID + [
        ("LINEBELOW", (0, 0), (-1, 0), 1.2, colors.black),
        ("ALIGN", (2, 1), (-1, -1), "RIGHT"),
        ("FONTNAME", (3, -1), (-1, -1), "Helvetica-Bold"),
    ]))
    build("Quotation_Dec2026.pdf", "Quotation", [
        Paragraph("<b>Maple Court Kids Industries</b> (TEST VENDOR)", BODY),
        Paragraph("Example Toy Park, Chenghai, Shantou, Guangdong, China", SMALL),
        Spacer(1, 8 * mm),
        Paragraph("<font size=13><b>Quotation / Proforma</b></font>", BODY),
        Paragraph(f"{DATE}<br/>To: KidDough (test buyer)", BODY),
        Spacer(1, 6 * mm),
        t, Spacer(1, 6 * mm),
        Paragraph("Prices valid 15 days. MOQ 300 pcs per model. "
                  "We will send the formal PI after you confirm.", BODY),
    ])


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    pi_lotus_bay()
    pi_saffron_lane()
    pi_jade_river()
    quote_maple_court()
