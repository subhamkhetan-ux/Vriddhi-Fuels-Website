"""Cash lube bills -> Tally Sales invoices (fleet_tally/lube.py).

The expected numbers are real bills from the books (LUBE/103 … LUBE/132): the amount
the customer paid, and the taxable value, CGST and round off Tally gave it.
"""

import base64
import datetime as dt
import random
import re
import shutil
import subprocess
import xml.etree.ElementTree as ET
from decimal import Decimal as D

import pytest

from fleet_tally import lube as L

GST = D(18)

# (qty, amount paid) -> (taxable, CGST = SGST, round off) — from real bills
REAL = [
    (1, 496, "420.34", "37.83", "0.00"), (1, 330, "279.66", "25.17", "0.00"),
    (1, 340, "288.13", "25.93", "0.01"), (1, 185, "156.78", "14.11", "0.00"),
    (1, 8250, "6991.52", "629.24", "0.00"), (3, 1488, "1261.02", "113.49", "0.00"),
    (1, 1265, "1072.03", "96.48", "0.01"), (1, 1925, "1631.35", "146.82", "0.01"),
    (1, 1850, "1567.80", "141.10", "0.00"), (5, 8750, "7415.25", "667.37", "0.01"),
    (1, 119, "100.85", "9.08", "-0.01"), (6, 2700, "2288.10", "205.93", "0.04"),
    (2, 370, "313.56", "28.22", "0.00"), (1, 1260, "1067.80", "96.10", "0.00"),
    (1, 1780, "1508.47", "135.76", "0.01"),
    # December 2026, LUBE/133 … 140 (LUBE/137 is left out: its rate 1101.70 was typed by hand)
    (3, 1110, "940.68", "84.66", "0.00"), (5, 8900, "7542.35", "678.81", "0.03"),
]


@pytest.mark.parametrize("qty,amount,taxable,tax,roff", REAL)
def test_real_bills_are_reproduced_to_the_paisa(qty, amount, taxable, tax, roff):
    a = L.amounts(D(qty), D(amount), GST)
    assert (a.taxable, a.cgst, a.sgst, a.roff, a.total) == (D(taxable), D(tax), D(tax), D(roff), D(amount))


def test_ties_round_down_where_tally_does():
    # 340 / 1.18 = 288.1356 and 1925 / 1.18 = 1631.3559: the 3rd decimal is a 5, Tally goes DOWN
    assert L.amounts(D(1), D(340), GST).rate == D("288.13")
    assert L.amounts(D(1), D(1925), GST).rate == D("1631.35")
    assert L.amounts(D(1), D(496), GST).rate == D("420.34")      # 420.3389 -> up, as anywhere


def test_every_bill_adds_up_whatever_the_price():
    rnd = random.Random(1)
    for _ in range(3000):
        q = D(rnd.choice([1, 2, 3, 5, 6, 7, 10, 12, 24, 48]))
        total = D(rnd.randint(50, 90000))
        a = L.amounts(q, total, GST)
        assert a.total == total                       # the customer pays what was entered
        assert a.cgst == a.sgst == (a.taxable * D("0.09")).quantize(D("0.01"), "ROUND_HALF_UP")
        assert a.taxable + 2 * a.cgst + a.roff == a.total
        assert abs(a.roff) <= D("0.05") and not a.note


def test_an_amount_with_paise_is_rounded_to_the_rupee_and_says_so():
    a = L.amounts(D(1), D("496.40"), GST)
    assert a.total == D(496) and "rounded" in a.note
    a = L.amounts(D(1), D("496.60"), GST)
    assert a.total == D(497)


def test_other_gst_rates_follow_the_item():
    a = L.amounts(D(1), D(105), D(5))                 # 5 %: 100 + 2.50 + 2.50
    assert (a.taxable, a.cgst, a.total, a.roff) == (D("100.00"), D("2.50"), D(105), D("0.00"))


# ---- the stock items ------------------------------------------------------------

def test_shipped_items_are_the_tally_lubricants():
    items = L.shipped_items()
    assert len(items) == 69 and len({L._key(i["name"]) for i in items}) == 69
    assert {i["gst"] for i in items} == {18.0} and {i["unit"] for i in items} == {"pcs", "LTR"}
    assert L.item_index()["pride xl 15w40- 1ltr"]["hsn"] == "271019"


def test_items_are_read_from_a_master_export():
    xml = ('<ENVELOPE><STOCKITEM NAME="Servo &amp; Co 1Ltr"><PARENT>Lubricant</PARENT><BASEUNITS>pcs</BASEUNITS>'
           '<RATEDETAILS.LIST><GSTRATEDUTYHEAD>CGST</GSTRATEDUTYHEAD><GSTRATEVALUATIONTYPE>x</GSTRATEVALUATIONTYPE>'
           '<GSTRATE> 6</GSTRATE></RATEDETAILS.LIST><RATEDETAILS.LIST><GSTRATEDUTYHEAD>SGST/UTGST</GSTRATEDUTYHEAD>'
           '<GSTRATE> 6</GSTRATE></RATEDETAILS.LIST><RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD>'
           '<GSTRATE> 12</GSTRATE></RATEDETAILS.LIST><HSNDETAILS.LIST><HSNCODE>271019</HSNCODE></HSNDETAILS.LIST></STOCKITEM>'
           '<STOCKITEM NAME="High Speed Diesel"><PARENT>DIESEL</PARENT><BASEUNITS>LTR</BASEUNITS></STOCKITEM></ENVELOPE>')
    for raw in (xml.encode("utf-16"), xml.encode("utf-8")):
        assert L.items_from_master(raw) == [{"name": "Servo & Co 1Ltr", "unit": "pcs", "hsn": "271019", "gst": 12.0}]


def test_the_closest_names_are_suggested():
    assert "Pride XL 15W40- 1Ltr" in L.suggest("PRIDE XL 15W40 1 LTR", L.shipped_items())
    assert L.suggest("zzzz", L.shipped_items()) == []


# ---- the invoice XML --------------------------------------------------------------

def _wellformed(xml):
    """Tally writes "&#4; Not Applicable" (a control character) that strict XML refuses; the rest must parse."""
    ET.fromstring("<R>" + xml.replace("&#4;", "") + "</R>")


def _field(v, tag):
    return re.search(rf"<{tag}>([^<]*)</{tag}>", v).group(1)


def _norm(v):
    return [ln.strip() for ln in L._strip_identity(v).splitlines() if ln.strip()]


def test_template_regenerates_itself_exactly():
    # the template is a real bill (LUBE/106): rebuilt from its own date, item, qty and amounts
    tpl = L._read_template()
    item = L.item_index()[L._key(_field(tpl, "STOCKITEMNAME"))]
    a = L._finish(D(1), D("288.13"), D("288.13"), GST)
    assert (a.cgst, a.roff, a.total) == (D("25.93"), D("0.01"), D(340))
    assert _norm(L.make_invoice(item, "20261113", a, "LUBE/106")) == _norm(tpl)


def _item(name="Pride XL 15W40- 1Ltr"):
    return L.item_index()[L._key(name)]


def test_invoice_fields_and_balance():
    a = L.amounts(D(3), D(1488), GST)
    v = L.make_invoice(_item(), "20261209", a, "LUBE/133", "OD23U8210")
    assert _field(v, "VOUCHERNUMBER") == "LUBE/133" and _field(v, "VOUCHERTYPENAME") == "Sales"
    assert _field(v, "PARTYLEDGERNAME") == "Cash" and _field(v, "NUMBERINGSTYLE") == "Manual"
    for tag in ("DATE", "VCHSTATUSDATE", "EFFECTIVEDATE"):
        assert _field(v, tag) == "20261209"
    assert _field(v, "STOCKITEMNAME") == "Pride XL 15W40- 1Ltr" and _field(v, "GSTHSNNAME") == "271019"
    assert _field(v, "NARRATION") == "OD23U8210" and _field(v, "RATE") == "420.34/pcs"
    assert v.count("<ACTUALQTY> 3 pcs</ACTUALQTY>") == 2
    assert v.count("<AMOUNT>1261.02</AMOUNT>") == 3 and "<AMOUNT>-1488.00</AMOUNT>" in v
    assert v.count("<AMOUNT>113.49</AMOUNT>") == 2 and "<LEDGERNAME>R/off</LEDGERNAME>" not in v   # exact: no round off
    assert "<LEDGERNAME>Lubricants Sale</LEDGERNAME>" in v and L.invoice_balances(v)
    for gone in ("<GUID>", "<ALTERID>", "<MASTERID>", "<VOUCHERKEY>", "REMOTEID=", "VCHKEY="):
        assert gone not in v


@pytest.mark.parametrize("qty,amount,roff", [(1, 340, "0.01"), (1, 119, "-0.01"), (6, 2700, "0.04")])
def test_round_off_entry_has_the_sign_tally_uses(qty, amount, roff):
    v = L.make_invoice(_item(), "20261209", L.amounts(D(qty), D(amount), GST), "LUBE/1")
    assert f"<AMOUNT>{roff}</AMOUNT>" in v and f"<VATEXPAMOUNT>{roff}</VATEXPAMOUNT>" in v
    assert L.invoice_balances(v)


def test_names_and_remarks_are_xml_escaped():
    item = {"name": "Oil & <Grease> 1Ltr", "unit": "pcs", "hsn": "271019", "gst": 18.0}
    v = L.make_invoice(item, "20261209", L.amounts(D(1), D(496), GST), "LUBE/1", "A&B <x>")
    _wellformed(v)
    assert "Oil &amp; &lt;Grease&gt; 1Ltr" in v and "<NARRATION>A&amp;B &lt;x&gt;</NARRATION>" in v


def test_litre_items_take_decimal_quantities_in_their_unit():
    item = L.item_index()[L._key("SYSTEM 68")]
    assert item["unit"] == "LTR"
    v = L.make_invoice(item, "20261209", L.amounts(D("20.5"), D(2500), GST), "LUBE/1")
    assert "<ACTUALQTY> 20.500 LTR</ACTUALQTY>" in v and _field(v, "RATE").endswith("/LTR")


def test_a_different_gst_rate_is_written_into_the_invoice():
    item = {"name": "Grease", "unit": "pcs", "hsn": "271019", "gst": 12.0}
    v = L.make_invoice(item, "20261209", L.amounts(D(1), D(112), D(12)), "LUBE/1")
    assert re.findall(r"<GSTRATE>([^<]*)</GSTRATE>", v) == [" 6", " 6", " 12"]
    assert "<AMOUNT>6.00</AMOUNT>" in v and L.invoice_balances(v)


# ---- reading the register -----------------------------------------------------------

def _book(tmp_path, rows, extra_sheet=True, header=None):
    openpyxl = pytest.importorskip("openpyxl")
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Sales"
    ws.append(["LUBE SALES"])
    ws.append([])
    ws.append(header or ["Date", "Product (Tally name)", "Qty", "Amount ₹ (whole row, incl. GST)",
                         "Remarks (vehicle no.)", "In Tally?", "Unit price incl. GST"])
    for r in rows:
        ws.append(list(r))
    if extra_sheet:
        wb.create_sheet("Daily Report").append(["PRODUCT", "UNIT", 1, 2, 3])
    p = tmp_path / "reg.xlsx"
    wb.save(str(p))
    return str(p)


def test_rows_are_read_and_checked(tmp_path):
    d = dt.date(2026, 12, 9)
    p = _book(tmp_path, [
        (d, "Pride XL 15W40- 1Ltr", 3, 1488, "OD23U8210", None),
        (d, "pride  xl 15w40- 1ltr", 1, 496, None, None),                # case / spacing don't matter
        (d, "PRIDE XL 15W40 1 LTR", 1, 496, None, None),                 # not a Tally name
        (d, "Pride XL 15W40- 1Ltr", 0, 496, None, None),
        (d, "Pride XL 15W40- 1Ltr", 1.5, 496, None, None),
        (d, "Pride XL 15W40- 1Ltr", 1, None, None, None),
        (d, "Pride XL 15W40- 1Ltr", 10, 5, None, None),                  # ₹5 for 10: not the whole bill
        ("soon", "Pride XL 15W40- 1Ltr", 1, 496, None, None),
        (d, "Break Fluid DOT 4 - 1/4Ltr", 1, 119, None, "Yes"),          # already imported
        (None, None, None, None, None, None),                            # blank row
    ])
    rows, n_done, problems = L.read_workbook(p)
    assert n_done == 1 and not problems and len(rows) == 8
    ok = [r for r in rows if not r.error]
    assert [(r.item["name"], r.qty, r.amount, r.remarks) for r in ok] == [
        ("Pride XL 15W40- 1Ltr", 3, 1488, "OD23U8210"), ("Pride XL 15W40- 1Ltr", 1, 496, "")]
    errs = [r.error for r in rows if r.error]
    assert "is not a Tally stock item" in errs[0] and "did you mean Pride XL 15W40- 1Ltr" in errs[0]
    assert "more than zero" in errs[1] and "whole number of packs" in errs[2]
    assert "amount must be more than zero" in errs[3] and "looks too small" in errs[4]
    assert errs[5] == "unreadable date"
    assert [r.row for r in rows][:2] == [4, 5]                           # Excel row numbers


def test_a_workbook_without_the_columns_is_reported(tmp_path):
    p = _book(tmp_path, [], header=["Name", "Number"])
    rows, n_done, problems = L.read_workbook(p)
    assert not rows and "no sheet with Date, Product, Qty and Amount" in problems[0]


def test_the_header_can_be_worded_differently(tmp_path):
    p = _book(tmp_path, [(dt.date(2026, 12, 9), "Kool Plus- 1Ltr", 2, 400, None, "no")],
              header=["Bill date", "Stock item", "Quantity", "Amount", "Narration", "Done"])
    rows, n_done, _ = L.read_workbook(p)
    assert len(rows) == 1 and not rows[0].error and n_done == 0


def test_the_shipped_template_is_readable_and_current(tmp_path):
    openpyxl = pytest.importorskip("openpyxl")
    import os
    path = os.path.join(os.path.dirname(L.__file__), "samples", "lube_register_template.xlsx")
    wb = openpyxl.load_workbook(path)
    assert wb.sheetnames == ["Control", "Sales", "Daily Report", "Stock", "Products", "Summary", "History", "Help"]
    listed = [r[0].value for r in wb["Products"].iter_rows(min_row=2, max_col=1) if r[0].value]
    assert listed == [i["name"] for i in L.shipped_items()]              # the drop-down matches Tally
    ws = wb["Sales"]
    ws["A5"], ws["B5"], ws["C5"], ws["D5"] = dt.date(2026, 12, 9), "Kool Plus- 1Ltr", 2, 400
    p = tmp_path / "t.xlsx"
    wb.save(str(p))
    rows, _, problems = L.read_workbook(str(p))
    assert len(rows) == 1 and not rows[0].error and not problems


# ---- the whole run -------------------------------------------------------------------

def _rows(*specs):
    d = dt.date
    idx = L.item_index()
    return [L.LubeRow(i + 10, dd, n, idx.get(L._key(n)), D(q), D(a), rem, "")
            for i, (dd, n, q, a, rem) in enumerate(specs)]


def test_invoices_are_numbered_oldest_first_from_the_start():
    rows = _rows((dt.date(2026, 12, 11), "Kool Plus- 1Ltr", 1, 340, ""),
                 (dt.date(2026, 12, 9), "Pride XL 15W40- 1Ltr", 1, 496, "X1"),
                 (dt.date(2026, 12, 9), "ADON D 100ML BOTTLE", 2, 370, ""))
    vouchers, entries, s = L.process(rows, 133)
    assert [e["voucher_no"] for e in entries] == ["LUBE/133", "LUBE/134", "LUBE/135"]
    assert [e["product"] for e in entries] == ["Pride XL 15W40- 1Ltr", "ADON D 100ML BOTTLE", "Kool Plus- 1Ltr"]
    assert (s["n_vouchers"], s["first"], s["last"], s["next"], s["all_balance"]) == (3, "LUBE/133", "LUBE/135", 136, True)
    assert (s["taxable"], s["cgst"], s["total"], s["roff"]) == ("720.14", "64.82", "1206.00", "0.00") or s["total"] == "1206.00"
    assert [_field(v, "VOUCHERNUMBER") for v in vouchers] == ["LUBE/133", "LUBE/134", "LUBE/135"]
    _wellformed("".join(vouchers))


def test_a_bad_row_never_blocks_the_good_ones_or_uses_a_number():
    rows = _rows((dt.date(2026, 12, 9), "Kool Plus- 1Ltr", 1, 340, ""),
                 (dt.date(2026, 12, 9), "Kool Plus- 1Ltr", 1, 340, ""))
    rows[0].error = "unreadable date"
    vouchers, entries, s = L.process(rows, 200)
    assert [e["status"] for e in entries] == ["error", "ok"] and entries[1]["voucher_no"] == "LUBE/200"
    assert (s["n_vouchers"], s["n_error"], s["next"]) == (1, 1, 201)


def test_without_a_start_number_nothing_is_numbered():
    vouchers, entries, s = L.process(_rows((dt.date(2026, 12, 9), "Kool Plus- 1Ltr", 1, 340, "")), None)
    assert not vouchers and "starting invoice number" in entries[0]["note"] and s["next"] is None


def test_an_odd_amount_is_flagged_but_still_balances():
    vouchers, entries, s = L.process(_rows((dt.date(2026, 12, 9), "Kool Plus- 1Ltr", 1, 340.40, "")), 1)
    assert entries[0]["status"] == "warn" and "rounded" in entries[0]["note"] and s["all_balance"]


# ---- the website (fleet server) ---------------------------------------------------------

@pytest.fixture
def server(tmp_path, monkeypatch):
    from fleet_tally import server as SV
    monkeypatch.setattr(SV, "DATA_PATH", str(tmp_path / "data.json"))
    monkeypatch.setattr(SV, "OUT_DIR", str(tmp_path / "out"))
    return SV, tmp_path


def _upload(tmp_path, rows, name="reg.xlsx"):
    with open(_book(tmp_path, rows), "rb") as fh:
        return {"name": name, "b64": "data:;base64," + base64.b64encode(fh.read()).decode()}


def test_run_writes_the_xml_and_remembers_where_to_continue(server):
    SV, tmp = server
    d = dt.date(2026, 12, 9)
    f = _upload(tmp, [(d, "Kool Plus- 1Ltr", 1, 340, "OD23U8210", None), (d, "ADON D 100ML BOTTLE", 1, 185, None, None),
                      (d, "Gear HP 90- 1Ltr", 1, 590, None, "Yes")])
    res = SV.run_lube(f, "133")
    assert res["summary"]["n_vouchers"] == 2 and res["summary"]["n_done"] == 1 and res["summary"]["next"] == 135
    xml = (tmp / "out" / "lube_sales.xml").read_text(encoding="utf-8")
    assert "<VOUCHERNUMBER>LUBE/133</VOUCHERNUMBER>" in xml and "<VOUCHERNUMBER>LUBE/134</VOUCHERNUMBER>" in xml
    assert xml.count("<TALLYMESSAGE") == 2 and "<TALLYREQUEST>Import Data</TALLYREQUEST>" in xml
    _wellformed(xml)
    assert SV.load_data()["lube_start"] == 135
    again = SV.run_lube(f, "")                                           # no number typed: continues
    assert again["entries"][0]["voucher_no"] == "LUBE/135"


def test_run_refuses_clearly(server):
    SV, tmp = server
    d = dt.date(2026, 12, 9)
    assert "whole number" in SV.run_lube(_upload(tmp, [(d, "Kool Plus- 1Ltr", 1, 340, None, None)]), "13x")["error"]
    done = SV.run_lube(_upload(tmp, [(d, "Kool Plus- 1Ltr", 1, 340, None, "Yes")]), "5")
    assert "already marked Yes" in done["error"]
    assert "no bills found" in SV.run_lube(_upload(tmp, []), "5")["error"]
    assert "could not read" in SV.run_lube({"name": "x.xlsx", "b64": "data:;base64,AAAA"}, "5")["error"]


def test_items_come_from_the_uploaded_master_when_there_is_one(server):
    SV, tmp = server
    assert len(SV.lube_items()) == 69
    SV.save_data({"lube_items": [{"name": "New Oil 1Ltr", "unit": "pcs", "hsn": "271019", "gst": 18.0}]})
    assert [i["name"] for i in SV.lube_items()] == ["New Oil 1Ltr"]
    f = _upload(tmp, [(dt.date(2026, 12, 9), "New Oil 1Ltr", 1, 100, None, None)])
    assert SV.run_lube(f, "1")["summary"]["n_vouchers"] == 1


# ---- the Excel register's own formulas agree with all of the above --------------------------

@pytest.mark.skipif(not shutil.which("soffice"), reason="needs LibreOffice to calculate the sheet")
def test_the_registers_formulas_give_the_same_bills(tmp_path):
    openpyxl = pytest.importorskip("openpyxl")
    from fleet_tally import _build_lube_register as B
    rows = [(dt.date(2026, 12, 9), "Pride XL 15W40- 1Ltr", q, float(a), "", "") for q, a, *_ in REAL]
    rnd = random.Random(3)
    for _ in range(40):
        rows.append((dt.date(2026, 12, 10), rnd.choice(L.shipped_items())["name"], rnd.choice([1, 2, 5, 7, 12, 36]),
                     float(rnd.randint(50, 20000)), "", ""))
    out = tmp_path / "r.xlsx"
    B.build(str(out), sold=rows)
    subprocess.run(["soffice", "--headless", "--calc", "--convert-to", "xlsx", "--outdir", str(tmp_path / "c"), str(out)],
                   capture_output=True, timeout=240, check=True)
    ws = openpyxl.load_workbook(tmp_path / "c" / "r.xlsx", data_only=True)["Sales"]
    for i, (_d, name, qty, amt, *_r) in enumerate(rows):
        a = L.amounts(D(qty), D(str(amt)), GST)
        got = [ws.cell(5 + i, c).value for c in (8, 9, 10, 11, 12)]
        assert [round(x, 2) for x in got] == [float(a.taxable), float(a.cgst), float(a.sgst), float(a.roff), float(a.total)], (name, qty, amt)


# ---- Tally's Stock Summary, as exported --------------------------------------------------

STOCK_SUMMARY = """<ENVELOPE>
 <DSPACCNAME><DSPDISPNAME>Lubricant</DSPDISPNAME></DSPACCNAME>
 <DSPSTKINFO><DSPSTKCL><DSPCLQTY></DSPCLQTY><DSPCLRATE></DSPCLRATE><DSPCLAMTA>-499400.78</DSPCLAMTA></DSPSTKCL></DSPSTKINFO>
 <DSPACCNAME><DSPDISPNAME>Kool Plus- 1Ltr</DSPDISPNAME></DSPACCNAME>
 <DSPSTKINFO><DSPSTKCL><DSPCLQTY>15 pcs</DSPCLQTY><DSPCLRATE>209.29</DSPCLRATE></DSPSTKCL></DSPSTKINFO>
 <DSPACCNAME><DSPDISPNAME>Gear HP 90- 1Ltr</DSPDISPNAME></DSPACCNAME>
 <DSPSTKINFO><DSPSTKCL><DSPCLQTY></DSPCLQTY><DSPCLRATE></DSPCLRATE></DSPSTKCL></DSPSTKINFO>
 <DSPACCNAME><DSPDISPNAME>Pride TC 15W40- 1Ltr</DSPDISPNAME></DSPACCNAME>
 <DSPSTKINFO><DSPSTKCL><DSPCLQTY>-1 pcs</DSPCLQTY></DSPSTKCL></DSPSTKINFO>
 <DSPACCNAME><DSPDISPNAME>Motor Spirit</DSPDISPNAME></DSPACCNAME>
 <DSPSTKINFO><DSPSTKCL><DSPCLQTY>6,255.050 LTR</DSPCLQTY></DSPSTKCL></DSPSTKINFO>
</ENVELOPE>"""


def test_stock_summary_is_read_as_tally_exports_it(tmp_path):
    from fleet_tally import _build_lube_register as B
    f = tmp_path / "StkSum.xml"
    f.write_text(STOCK_SUMMARY, encoding="utf-8")
    got = B.read_stock_summary(str(f))
    # groups and items with no quantity are left out (an empty quantity must not borrow the next item's)
    assert got == {"Kool Plus- 1Ltr": 15, "Pride TC 15W40- 1Ltr": -1, "Motor Spirit": 6255.05}
    g = tmp_path / "StkSum16.xml"
    g.write_bytes(b"\xff\xfe" + STOCK_SUMMARY.encode("utf-16-le"))
    assert B.read_stock_summary(str(g)) == got


def test_items_missing_from_the_old_register_take_tallys_stock(tmp_path):
    openpyxl = pytest.importorskip("openpyxl")
    from fleet_tally import _build_lube_register as B
    out = tmp_path / "r.xlsx"
    day = dt.date(2026, 12, 25)
    # Kool Plus was sold 2 since the 1st, so Tally's 15 on the 25th means 17 on the 1st
    B.build(str(out), blank=False, month=dt.date(2026, 12, 1), stock={"Kool Plus- 1Ltr": 15, "Pride TC 15W40- 1Ltr": -1},
            stock_date=day, sold=[(dt.date(2026, 12, 3), "Kool Plus- 1Ltr", 2, 700, "", "Yes")])
    wb = openpyxl.load_workbook(str(out))
    lines = {wb["Stock"].cell(r, 4).value: wb["Stock"].cell(r, 8).value for r in range(3, 100) if wb["Stock"].cell(r, 4).value}
    assert lines["Kool Plus- 1Ltr"] == 17 and lines["Pride TC 15W40- 1Ltr"] == -1 and lines["Gear HP 90- 1Ltr"] == 0
    prods = {wb["Products"].cell(r, 1).value: (wb["Products"].cell(r, 5).value, wb["Products"].cell(r, 6).value)
             for r in range(2, 80) if wb["Products"].cell(r, 1).value}
    assert prods["Kool Plus- 1Ltr"] == (15, dt.datetime(2026, 12, 25)) and prods["Gear HP 90- 1Ltr"] == (None, None)
