"""Cash lubricant sales -> Tally Sales invoices.

Each row of the register's Sales sheet is one cash bill for one stock item, which
is how every lube bill in the books is entered (LUBE/103 … LUBE/132: Sales voucher,
party Cash, one item, ledgers Lubricants Sale / CGST / SGST / R/off). The XML is
made by cloning a REAL exported voucher (templates/LUBE_SALE.xml) and setting only
the date, number, item, quantity and amounts — like the other generators here.

The row carries the amount the customer pays, GST included. The invoice is worked
out the way Tally works it (checked against the 30 real bills):

* unit price incl. GST ÷ (1 + GST%) → taxable unit price. Tally's own result is
  reproduced by keeping 3 decimals and rounding half DOWN to the paisa
  (288.1356 → 288.13, 1631.3559 → 1631.35) — 27 of the 30 real bills match to the
  paisa, and the other 3 had a hand-typed rate; taxable value = quantity × that;
  (a large quantity would multiply that rounding into a round off of more than 5
  paise; then the whole amount ÷ (1 + GST%) is used instead);
* CGST = SGST = taxable × (GST% ÷ 2), each rounded to the paisa;
* the invoice total is rounded to the nearest rupee, the difference going to
  the R/off ledger (positive or negative).
"""

from __future__ import annotations

import datetime as dt
import difflib
import json
import os
import re
from dataclasses import dataclass
from decimal import ROUND_DOWN, ROUND_HALF_DOWN, ROUND_HALF_UP, Decimal

from . import generate as G
from . import parse as P
from .cash import _dec, _sheets

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_DIR = os.path.join(HERE, "templates")
ITEMS_FILE = os.path.join(HERE, "lube_items.json")

PREFIX = "LUBE/"                 # voucher numbers: LUBE/133, LUBE/134 …
LUBE_GROUP = "Lubricant"         # the Tally stock group the items live in
PENNY = Decimal("0.01")
MAX_ROFF = Decimal("0.05")       # the biggest round off (rupees) the unit-price rule may leave

_DATE_TAGS = ["DATE", "VCHSTATUSDATE", "EFFECTIVEDATE"]
_STRIP_TAGS = ["GUID", "ALTERID", "MASTERID", "VOUCHERKEY", "VOUCHERRETAINKEY"]


# ---- the Tally stock items ----------------------------------------------------

def items_from_master(raw: bytes) -> list[dict]:
    """The lubricant stock items of a Tally master export:
    ``[{"name", "unit", "hsn", "gst"}]`` (GST % = CGST + SGST, or the IGST rate)."""
    text = raw.decode("utf-16", errors="replace") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") \
        else raw.decode("utf-8", errors="replace")
    out, seen = [], set()
    for name, body in re.findall(r'<STOCKITEM NAME="([^"]*)"[^>]*>(.*?)</STOCKITEM>', text, re.S):
        if f"<PARENT>{LUBE_GROUP}</PARENT>" not in body:
            continue
        name = _unesc(name).strip()
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())
        rates = {}
        for head, rate in re.findall(
                r"<RATEDETAILS\.LIST>\s*<GSTRATEDUTYHEAD>([^<]*)</GSTRATEDUTYHEAD>.*?"
                r"(?:<GSTRATE>\s*([\d.]+)\s*</GSTRATE>|</RATEDETAILS\.LIST>)", body, re.S):
            if rate and head not in rates:
                rates[head] = Decimal(rate)
        gst = rates.get("CGST", Decimal(0)) + rates.get("SGST/UTGST", Decimal(0)) \
            or rates.get("IGST", Decimal(0))
        unit = re.search(r"<BASEUNITS>([^<]*)</BASEUNITS>", body)
        hsn = re.search(r"<HSNCODE>([^<]*)</HSNCODE>", body)
        out.append({"name": name, "unit": unit.group(1).strip() if unit else "pcs",
                    "hsn": hsn.group(1).strip() if hsn else "", "gst": float(gst)})
    return out


def _unesc(s: str) -> str:
    return (s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
            .replace("&apos;", "'").replace("&amp;", "&"))


def shipped_items() -> list[dict]:
    with open(ITEMS_FILE, encoding="utf-8") as fh:
        return json.load(fh)


def item_index(items: list[dict] | None = None) -> dict:
    """name (any case, spaces squeezed) -> item."""
    return {_key(i["name"]): i for i in (items if items is not None else shipped_items())}


def _key(name) -> str:
    return " ".join(str(name or "").split()).lower()


# ---- the arithmetic ------------------------------------------------------------

@dataclass
class Amounts:
    qty: Decimal
    rate: Decimal            # taxable price per unit, as Tally shows it
    taxable: Decimal
    cgst: Decimal
    sgst: Decimal
    roff: Decimal            # added to the bill to reach a whole rupee (can be negative)
    total: Decimal           # what the customer pays
    note: str = ""


def _q(v: Decimal, mode=ROUND_HALF_UP) -> Decimal:
    return v.quantize(PENNY, mode)


def _tax(taxable: Decimal, gst: Decimal) -> Decimal:
    return _q(taxable * gst / 2 / 100)


def _finish(qty, rate, taxable, gst, note="") -> Amounts:
    cgst = _tax(taxable, gst)
    gross = taxable + cgst * 2
    total = gross.quantize(Decimal(1), ROUND_HALF_UP)
    return Amounts(qty, rate, taxable, cgst, cgst, total - gross, total, note)


def amounts(qty: Decimal, amount: Decimal, gst: Decimal) -> Amounts:
    """The invoice for ``qty`` units sold for ``amount`` rupees, GST included."""
    unit = amount / qty / (1 + gst / 100)
    rate = _q(unit.quantize(Decimal("0.001"), ROUND_DOWN), ROUND_HALF_DOWN)
    taxable = _q(qty * rate)
    a = _finish(qty, rate, taxable, gst)
    want = amount.quantize(Decimal(1), ROUND_HALF_UP)
    if a.total != want or abs(a.roff) > MAX_ROFF:
        # a big pack count multiplies the unit price's rounding into a visible R/off, or the
        # unit price is odd: tax the whole amount instead (R/off then stays within 2 paise)
        taxable = _q(amount / (1 + gst / 100))
        a = _finish(qty, _q(taxable / qty), taxable, gst)
    if a.total != amount:                   # paise were typed: the bill is a whole number of rupees
        a.note = f"total rounded to the nearest rupee: ₹{a.total} (entered ₹{amount})"
    return a


# ---- reading the register --------------------------------------------------------

@dataclass
class LubeRow:
    row: int                         # row number in the sheet
    date: dt.date | None
    product: str                     # as typed
    item: dict | None                # the Tally item it matched
    qty: Decimal | None
    amount: Decimal | None
    remarks: str = ""
    error: str = ""


_YES = {"yes", "y", "done", "true", "1", "✓", "✔", "x", "posted", "entered"}


def _is_yes(v) -> bool:
    return str(v if v is not None else "").strip().lower() in _YES


def _header(grid):
    """(row, {field: col}) of the first row labelling date, product, qty and amount."""
    for i, r in enumerate(grid[:30]):
        cells = [str(c or "").strip().lower() for c in r]
        cols = {}
        for j, h in enumerate(cells):
            if not h or len(h) > 45:
                continue
            if "date" in h and "date" not in cols:
                cols["date"] = j
            elif re.search(r"product|stock item|\bitem\b", h) and "product" not in cols:
                cols["product"] = j
            elif re.search(r"\bqty\b|quantity|\bpcs\b|\bnos\b", h) and "qty" not in cols:
                cols["qty"] = j
            elif "amount" in h and not re.search(r"unit|taxable|per|rate", h) and "amount" not in cols:
                cols["amount"] = j
            elif re.search(r"remark|narration|vehicle|note", h) and "remarks" not in cols:
                cols["remarks"] = j
            elif re.search(r"in tally|done|posted|entered", h) and "done" not in cols:
                cols["done"] = j
        if {"date", "product", "qty", "amount"} <= set(cols):
            return i, cols
    return None


def suggest(name: str, items: list[dict]) -> list[str]:
    """The Tally item names closest to what was typed."""
    by_lower = {i["name"].lower(): i["name"] for i in items}
    return [by_lower[h] for h in difflib.get_close_matches(str(name).lower(), list(by_lower), n=3, cutoff=0.6)]


def read_workbook(path: str, items: list[dict] | None = None) -> tuple[list[LubeRow], int, list[str]]:
    """The Sales sheet of a lube register -> ``(rows, n_already_in_tally, problems)``.
    A row marked "Yes" in the In-Tally column is skipped (already imported)."""
    items = items if items is not None else shipped_items()
    idx = item_index(items)
    problems, rows, n_done = [], [], 0
    sheets = _sheets(path)
    # the sheet called Sales first, then any other sheet that has the right columns
    sheets.sort(key=lambda s: 0 if "sale" in s[0].lower() and "daily" not in s[0].lower() else 1)
    for name, grid in sheets:
        found = _header(grid)
        if not found:
            continue
        hi, cols = found
        for i in range(hi + 1, len(grid)):
            r = grid[i]

            def cell(f):
                j = cols.get(f)
                return r[j] if j is not None and j < len(r) else None
            raw = [cell(f) for f in ("date", "product", "qty", "amount")]
            if all(x in (None, "") for x in raw):
                continue
            if "done" in cols and _is_yes(cell("done")):
                n_done += 1
                continue
            date, prod = P._to_date(raw[0]), str(raw[1] or "").strip()
            qty, amt = _dec(raw[2]), _dec(raw[3])
            item = idx.get(_key(prod))
            err = ""
            if date is None:
                err = "unreadable date"
            elif not prod:
                err = "no product"
            elif item is None:
                hint = suggest(prod, items)
                err = f"'{prod}' is not a Tally stock item" + (f" — did you mean {' / '.join(hint)}?" if hint else "")
            elif qty is None or qty <= 0:
                err = "quantity must be more than zero"
            elif item["unit"].lower() == "pcs" and qty != qty.to_integral_value():
                err = "quantity must be a whole number of packs"
            elif amt is None or amt <= 0:
                err = "amount must be more than zero (the bill amount, GST included)"
            elif amt / qty < 1:
                err = f"₹{amt} for {qty} looks too small — is the amount the whole bill?"
            rows.append(LubeRow(i + 1, date, prod, item, qty, amt,
                                re.sub(r"\s+", " ", str(cell("remarks") or "")).strip(), err))
        return rows, n_done, problems
    return [], 0, [f"no sheet with Date, Product, Qty and Amount columns (sheets: "
                   f"{', '.join(n for n, _ in sheets)})"]


# ---- building the vouchers ---------------------------------------------------------

def _read_template() -> str:
    with open(os.path.join(TEMPLATE_DIR, "LUBE_SALE.xml"), encoding="utf-8") as fh:
        return fh.read()


def _strip_identity(vch: str) -> str:
    for tag in _STRIP_TAGS:
        vch = re.sub(rf"\s*<{tag}>[^<]*</{tag}>", "", vch)
    vch = re.sub(r'\s+REMOTEID="[^"]*"', "", vch, count=1)
    return re.sub(r'\s+VCHKEY="[^"]*"', "", vch, count=1)


def _rate_text(g: Decimal) -> str:
    """Tally writes the GST rate with a leading blank: ' 9', ' 2.5'."""
    return " " + format(g.normalize(), "f")


def make_invoice(item: dict, ymd: str, a: Amounts, number: str, remarks: str = "") -> str:
    """One cash Sales invoice for ``item`` (see :func:`amounts`)."""
    esc, unit = G._esc, item["unit"]
    gst = Decimal(str(item["gst"]))
    qty = f"{a.qty:.0f}" if unit.lower() == "pcs" else f"{a.qty:.3f}"
    vch = _strip_identity(_read_template())
    for tag in _DATE_TAGS:
        vch = re.sub(rf"<{tag}>[^<]*</{tag}>", f"<{tag}>{ymd}</{tag}>", vch)
    vch = re.sub(r"<VOUCHERNUMBER>[^<]*</VOUCHERNUMBER>",
                 f"<VOUCHERNUMBER>{esc(number)}</VOUCHERNUMBER>", vch, count=1)
    if remarks:                                     # vehicle number etc., as in the real bills
        vch = vch.replace("<STATENAME>Odisha</STATENAME>",
                          f"<STATENAME>Odisha</STATENAME>\n      <NARRATION>{esc(remarks[:200])}</NARRATION>", 1)

    def inventory(m):
        b = m.group(0)
        b = re.sub(r"<STOCKITEMNAME>[^<]*</STOCKITEMNAME>", f"<STOCKITEMNAME>{esc(item['name'])}</STOCKITEMNAME>", b)
        b = re.sub(r"<HSNITEMSOURCE>[^<]*</HSNITEMSOURCE>", f"<HSNITEMSOURCE>{esc(item['name'])}</HSNITEMSOURCE>", b)
        b = re.sub(r"<GSTHSNNAME>[^<]*</GSTHSNNAME>", f"<GSTHSNNAME>{esc(item['hsn'])}</GSTHSNNAME>", b)
        b = re.sub(r"<RATE>[^<]*</RATE>", f"<RATE>{a.rate:.2f}/{esc(unit)}</RATE>", b)
        b = re.sub(r"<AMOUNT>[^<]*</AMOUNT>", f"<AMOUNT>{a.taxable:.2f}</AMOUNT>", b)
        for tag in ("ACTUALQTY", "BILLEDQTY"):
            b = re.sub(rf"<{tag}>[^<]*</{tag}>", f"<{tag}> {qty} {esc(unit)}</{tag}>", b)
        for head, rate in (("CGST", gst / 2), ("SGST/UTGST", gst / 2), ("IGST", gst)):
            b = re.sub(rf"(<GSTRATEDUTYHEAD>{re.escape(head)}</GSTRATEDUTYHEAD>\s*"
                       r"<GSTRATEVALUATIONTYPE>[^<]*</GSTRATEVALUATIONTYPE>\s*)<GSTRATE>[^<]*</GSTRATE>",
                       rf"\g<1><GSTRATE>{_rate_text(rate)}</GSTRATE>", b)
        return b
    vch = re.sub(r"<ALLINVENTORYENTRIES\.LIST>.*?</ALLINVENTORYENTRIES\.LIST>", inventory, vch, flags=re.S)

    def ledger(m):
        b = m.group(0)
        name = re.search(r"<LEDGERNAME>([^<]*)</LEDGERNAME>", b).group(1)
        if name == "R/off":
            if not a.roff:
                return ""
            b = re.sub(r"<AMOUNT>[^<]*</AMOUNT>", f"<AMOUNT>{a.roff:.2f}</AMOUNT>", b)
            return re.sub(r"<VATEXPAMOUNT>[^<]*</VATEXPAMOUNT>", f"<VATEXPAMOUNT>{a.roff:.2f}</VATEXPAMOUNT>", b)
        amt = {"CGST": a.cgst, "SGST": a.sgst}.get(name)
        amt = -a.total if amt is None else amt                # the party (Cash) is debited
        b = re.sub(r"<AMOUNT>[^<]*</AMOUNT>", f"<AMOUNT>{amt:.2f}</AMOUNT>", b)
        return re.sub(r"<VATEXPAMOUNT>[^<]*</VATEXPAMOUNT>", f"<VATEXPAMOUNT>{amt:.2f}</VATEXPAMOUNT>", b)
    vch = re.sub(r"[ \t]*<LEDGERENTRIES\.LIST>.*?</LEDGERENTRIES\.LIST>\n?", ledger, vch, flags=re.S)
    return vch


def invoice_balances(vch: str) -> bool:
    """Items + CGST + SGST + R/off = the party's debit, to the paisa."""
    inv = sum(Decimal(x) for blk in re.findall(
        r"<ALLINVENTORYENTRIES\.LIST>.*?</ALLINVENTORYENTRIES\.LIST>", vch, re.S)
        for x in re.findall(r"<AMOUNT>(-?[\d.]+)</AMOUNT>", blk)[:1])
    led = [Decimal(re.search(r"<AMOUNT>(-?[\d.]+)</AMOUNT>", b).group(1)) for b in
           re.findall(r"<LEDGERENTRIES\.LIST>.*?</LEDGERENTRIES\.LIST>", vch, re.S)]
    return inv + sum(led) == 0


def process(rows: list[LubeRow], start: int | None):
    """Invoices for every valid row, oldest first, numbered ``LUBE/<start>`` on.
    Returns ``(vouchers, entries, summary)``."""
    vouchers, entries = [], []
    if not start:
        for r in rows:
            if not r.error:
                r.error = "enter the starting invoice number (the next LUBE/ number in Tally)"
    num = int(start) if start else 0
    totals = {k: Decimal(0) for k in ("taxable", "cgst", "sgst", "roff", "total")}
    first = last = ""
    for r in sorted(rows, key=lambda r: (r.date or dt.date.min, r.row)):
        base = {"row": r.row, "date": r.date.strftime("%d-%m-%Y") if r.date else "",
                "product": r.item["name"] if r.item else r.product,
                "qty": "" if r.qty is None else f"{r.qty:f}".rstrip("0").rstrip("."),
                "amount": "" if r.amount is None else f"{r.amount:.2f}",
                "voucher_no": "", "status": "ok", "note": ""}
        if r.error:
            entries.append({**base, "status": "error", "note": r.error})
            continue
        a = amounts(r.qty, r.amount, Decimal(str(r.item["gst"])))
        number = f"{PREFIX}{num}"
        vch = make_invoice(r.item, r.date.strftime("%Y%m%d"), a, number, r.remarks)
        if not invoice_balances(vch):
            entries.append({**base, "status": "error", "note": "invoice did not balance"})
            continue
        num += 1
        vouchers.append(vch)
        for k in totals:
            totals[k] += getattr(a, k)
        first, last = first or number, number
        entries.append({**base, "voucher_no": number, "rate": f"{a.rate:.2f}", "taxable": f"{a.taxable:.2f}",
                        "cgst": f"{a.cgst:.2f}", "sgst": f"{a.sgst:.2f}", "roff": f"{a.roff:.2f}",
                        "total": f"{a.total:.2f}", "status": "warn" if a.note else "ok", "note": a.note})
    summary = {"n_vouchers": len(vouchers), "n_error": sum(1 for r in rows if r.error),
               **{k: f"{v:.2f}" for k, v in totals.items()},
               "first": first, "last": last, "next": num if vouchers else (int(start) if start else None),
               "all_balance": all(invoice_balances(v) for v in vouchers)}
    return vouchers, entries, summary
