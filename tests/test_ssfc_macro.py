"""The Trip Register's SSFC macro (fleet/macros/SSFC_Recon_v10.bas), run for real in LibreOffice's
VBA mode on a made-up workbook: it reads the statement, posts it, and builds the SSFC Check
sheet - whose flags and rupees to claim must then follow corrections to the Trip Register and
HSD Data (the sheet is live: formulas, not fixed text). Skipped where LibreOffice isn't
installed. Made-up vehicles and money only."""

import datetime as dt
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time

import openpyxl
import pytest

uno = pytest.importorskip("uno")
if not shutil.which("soffice"):
    pytest.skip("LibreOffice isn't installed", allow_module_level=True)

from com.sun.star.beans import PropertyValue  # noqa: E402  (after the skip: needs LibreOffice)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HERE = os.path.join(ROOT, "tests", "fixtures", "ssfc_macro")
sys.path.insert(0, HERE)
import book  # noqa: E402


# MsgBox in the whole-run tests: Yes to a question; every text goes to Rates!P
SAY_BOX = """
Private Function SayBox(ByVal text As String, Optional ByVal kind As Long, Optional ByVal title As String) As Long
    Dim r As Long: r = 1
    Do While Txt(ThisWorkbook.Worksheets("Rates").Cells(r, 16).Value) <> ""
        r = r + 1
    Loop
    ThisWorkbook.Worksheets("Rates").Cells(r, 16).Value = text
    SayBox = IIf(InStr(text, "CANCEL = stop") > 0 And InStr(text, "the title") > 0, vbNo, vbYes)
End Function
"""


def prop(name, value):
    p = PropertyValue()
    p.Name, p.Value = name, value
    return p


@pytest.fixture(scope="module")
def office():
    """A LibreOffice: open_book(change) opens the made-up workbook (changed by `change`) with the macro in it."""
    tmp = tempfile.mkdtemp(prefix="ssfc-macro-")
    pipe = f"ssfcmacro{os.getpid()}"
    proc = subprocess.Popen(["soffice", "--headless", "--invisible", "--norestore", "--nolockcheck",
                             f"-env:UserInstallation=file://{tmp}/profile", f"--accept=pipe,name={pipe};urp;"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ctx = None
    for _ in range(180):
        try:
            local = uno.getComponentContext()
            resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
            ctx = resolver.resolve(f"uno:pipe,name={pipe};urp;StarOffice.ComponentContext")
            break
        except Exception:
            time.sleep(0.5)
    assert ctx, "LibreOffice didn't start"
    desk = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
    cls = open(os.path.join(ROOT, "fleet/macros/SDict.cls")).read()
    bas = re.sub(r"^Attribute VB_Name.*\n", "", open(os.path.join(ROOT, "fleet/macros/SSFC_Recon_v10.bas")).read(), flags=re.M)
    n = [0]

    def open_book(change=None, dialogs=False):
        n[0] += 1
        path = os.path.join(tmp, f"book{n[0]}.xlsx")
        book.build(path)
        if change:
            wb = openpyxl.load_workbook(path)
            change(wb)
            wb.save(path)
        doc = desk.loadComponentFromURL(f"file://{path}", "_blank", 0, (prop("Hidden", False), prop("MacroExecutionMode", 4)))
        libs = doc.BasicLibraries
        libs.VBACompatibilityMode = True
        std = libs.getByName("Standard")
        std.insertByName("SDict", "Option VBASupport 1\nOption ClassModule\n" + cls[cls.index("Option Explicit"):])
        code = bas + open(os.path.join(HERE, "harness.bas")).read()
        if dialogs:                                 # the message boxes answer themselves, and are written down
            code = re.sub(r"\bMsgBox\b", "SayBox", code) + SAY_BOX
        std.insertByName("SSFCRecon", "Option VBASupport 1\n" + code)
        libs.loadLibrary("Standard")
        return doc

    try:
        yield open_book
    finally:
        try:
            desk.terminate()
        except Exception:
            pass
        proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)


def run_macro(doc, name="HarnessRun"):
    script = doc.getScriptProvider().getScript(f"vnd.sun.star.script:Standard.SSFCRecon.{name}?language=Basic&location=document")
    failed = []

    def go():
        try:
            script.invoke((), (), ())
        except Exception as e:
            failed.append(str(getattr(e, "Message", e)))
    run = threading.Thread(target=go, daemon=True)
    run.start()
    run.join(60)
    assert not run.is_alive(), "the macro is stuck"
    assert not failed, failed
    return doc


@pytest.fixture(scope="module")
def calc(office):
    doc = run_macro(office())
    yield doc
    doc.close(True)


@pytest.fixture
def opened(office):
    """open_book, with every workbook it opened closed after the test."""
    docs = []

    def go(change=None, run=True, dialogs=False):
        docs.append(office(change, dialogs))
        return run_macro(docs[-1]) if run else docs[-1]
    yield go
    for doc in docs:
        doc.close(True)


def cell(doc, sheet, name):
    return doc.Sheets.getByName(sheet).getCellRangeByName(name)


def check(doc):
    """{trip status row: status}, the rupees to claim, and the sheet's other live columns."""
    doc.calculateAll()
    ws = doc.Sheets.getByName("SSFC Check")
    g = lambda a: ws.getCellRangeByName(a)
    trips = {}
    for r in range(9, 30):
        if not g(f"A{r}").String:
            break
        trips[(g(f"A{r}").String, g(f"L{r}").String)] = (g(f"AB{r}").String, g(f"AA{r}").Value)
    rows = {}
    for r in range(1, 120):
        if g(f"A{r}").String:
            rows[r] = [g(f"{c}{r}").String for c in "ABCDEFGHIJK"]
    return {"claim": g("A5").Value, "trips": trips, "rows": rows}


def test_the_macro_runs_and_builds_the_check_sheet(calc):
    assert cell(calc, "Rates", "H1").String == "done 3 trips, month 2026-09"
    c = check(calc)
    A, B = "XX01AB1001", "XX01AB1002"
    assert c["trips"][(A, "T001")] == ("OK", 0)
    assert c["trips"][(A, "T002")] == ("OK", 0)
    status, claim = c["trips"][(B, "T001")]
    assert (status, claim) == ("UNLOAD SHORTAGE RISK; DIESEL: SSFC MORE", 470)
    texts = [" | ".join(x for x in row if x) for row in c["rows"].values()]
    assert any("T003" in t and "NOT IN THIS STATEMENT" in t for t in texts)              # the trip SSFC didn't pay
    assert any(t.startswith("XX01AB1001 | 2 | 3 |") and "NET DIFFERS" in t for t in texts)
    assert any("URIA AD ABLUE" in t and "NO REFILL OF YOURS FROM SSFC" in t for t in texts)
    assert any("CLEARLUE" in t and "SSFC CHARGED MORE" in t for t in texts)
    # 470 diesel + 2,000 DEF with no refill + 100 DEF price + 3,000 HYDRA with no bill
    assert c["claim"] == 5570
    # posted: cash office in Y, deductions in AD:AK and other labels in AA
    assert cell(calc, "Trip Register", "Y3").Value == 5000
    assert cell(calc, "Trip Register", "AA6").Value == 3000


def test_the_check_sheet_follows_corrections_to_the_register(calc):
    tr = lambda a: cell(calc, "Trip Register", a)
    A, B = "XX01AB1001", "XX01AB1002"
    tr("N3").Value = 1900                                   # a higher rate on 1001's T001
    tr("Q6").Value = 20000                                  # 1002's diesel Q typed wrong
    try:
        c = check(calc)
        assert c["trips"][(A, "T001")] == ("RATE SHORT", 4000)
        assert c["trips"][(B, "T001")][0] == "UNLOAD SHORTAGE RISK; DIESEL: SSFC MORE; CORRECT P/Q"
        assert c["claim"] == 9570
    finally:
        tr("N3").Value = 1800
        tr("Q6").Value = 28670
    c = check(calc)
    assert c["trips"][(A, "T001")] == ("OK", 0) and c["claim"] == 5570


def test_a_fill_on_the_next_trip_is_one_retag_not_a_claim(calc):
    hsd = calc.Sheets.getByName("HSD Data")
    hsd.getCellRangeByName("J4").String = "T001"            # T002's Vriddhi fill tagged to T001
    A = "XX01AB1001"
    try:
        c = check(calc)
        assert c["trips"][(A, "T001")] == ("DIESEL ON NEXT/LAST TRIP - RETAG", 0)
        assert c["trips"][(A, "T002")] == ("DIESEL ON NEXT/LAST TRIP - RETAG", 0)
        assert c["claim"] == 5570
    finally:
        hsd.getCellRangeByName("J4").String = "T002"
    assert check(calc)["trips"][(A, "T001")] == ("OK", 0)


# ---- what v9 let through ----

A, B, C = "XX01AB1001", "XX01AB1002", "XX01AB1003"
day_ = dt.datetime


def lines(doc, sheet="SSFC Check"):
    """The sheet's rows as text, "a | b | c"."""
    doc.calculateAll()
    ws = doc.Sheets.getByName(sheet)
    cur = ws.createCursor()
    cur.gotoEndOfUsedArea(False)
    rows = ws.getCellRangeByPosition(0, 0, 30, cur.RangeAddress.EndRow).getDataArray()
    return [" | ".join(str(x) for x in row if x != "") for row in rows]


def has(doc, *words, sheet="SSFC Check"):
    return [t for t in lines(doc, sheet) if all(w in t for w in words)]


def trip(wb, trip_no, veh, day, wt, month=9, **cells):
    """One more Trip Register row, with the sheet's formulas."""
    ws = wb["Trip Register"]
    r = ws.max_row + 1
    for c, x in {1: r - 2, 2: trip_no, 3: veh, 4: day_(2026, month, day), 5: day_(2026, month, day), 6: wt,
                 7: day_(2026, month, day + 2), 8: wt, 10: "Portx", 11: "PlantY", 14: 1800}.items():
        ws.cell(r, c, x)
    for c in (15, 38, 43):
        ws.cell(r, c, ws.cell(3, c).value.replace("E3", f"E{r}").replace("F3", f"F{r}").replace("N3", f"N{r}")
                if c != 38 else re.sub(r"([A-Z]+)3\b", rf"\g<1>{r}", ws.cell(3, c).value))
    for col, x in cells.items():
        ws[f"{col}{r}"] = x
    return r


def test_a_vehicle_left_out_of_the_statement_is_shown(opened):
    doc = opened(lambda wb: trip(wb, "T001", C, 9, 40))
    assert cell(doc, "Rates", "H3").String == "1003 (1 trip)"
    assert has(doc, C, "VEHICLE NOT IN THE STATEMENT AT ALL")


def test_posting_twice_changes_nothing_the_second_time(opened):
    # 1002's trip is registered in August here, though SSFC pays it in September
    def change(wb):
        ws = wb["Trip Register"]
        ws["E6"] = day_(2026, 8, 31)
        trip(wb, "T002", B, 25, 41)
    doc = opened(change)
    tr = doc.Sheets.getByName("Trip Register")
    first = tr.getCellRangeByName("X3:AL8").getDataArray()
    assert sum(r[1] for r in first if r[1] != "") == 16000
    run_macro(doc)
    assert tr.getCellRangeByName("X3:AL8").getDataArray() == first
    assert cell(doc, "Rates", "H2").String.startswith("Posted and read back")


def test_the_cash_office_another_statement_posted_is_kept(opened):
    doc = opened(lambda wb: wb["Trip Register"].__setitem__("Y5", 7000))       # T003 isn't in this statement
    assert cell(doc, "Trip Register", "Y5").Value == 7000
    assert has(doc, "T003", "7,000", "left as it was")


def test_every_run_can_be_undone_in_turn(opened):
    doc = opened(lambda wb: wb["Trip Register"].__setitem__("AD4", 1234), run=False)
    tr = doc.Sheets.getByName("Trip Register")
    get = lambda: tr.getCellRangeByName("X3:AL6").getDataArray()
    before = get()
    run_macro(doc)
    first = get()
    assert first != before
    cell(doc, "Trip Register", "AD4").Value = 999                              # typed between the runs
    second = get()
    run_macro(doc)
    assert get() == first
    run_macro(doc, "HarnessRestore")
    assert get() == second
    run_macro(doc, "HarnessRestore")
    assert get() == before
    run_macro(doc, "HarnessRestore")
    assert cell(doc, "Rates", "H4").String == "lost -1"                        # nothing left to restore


def test_restore_finds_the_trips_after_a_row_is_added_above(opened):
    doc = opened(run=False)
    run_macro(doc)
    tr = doc.Sheets.getByName("Trip Register")
    tr.Rows.insertByIndex(3, 1)                                               # a row between T001 and T002
    run_macro(doc, "HarnessRestore")
    assert cell(doc, "Rates", "H4").String == "lost 0"
    assert all(x in ("", 0) for row in tr.getCellRangeByName("Y3:Y7").getDataArray() for x in row)
    assert all(x in ("", 0) for row in tr.getCellRangeByName("AD3:AK7").getDataArray() for x in row)


def test_a_run_that_fails_while_posting_puts_the_register_back(opened):
    # a formula where a deduction has to go, on 1002's trip: the last row to be posted
    doc = opened(lambda wb: wb["Trip Register"].__setitem__("AH6", "=SUM(A1:A1)"), run=False)
    tr = doc.Sheets.getByName("Trip Register")
    before = tr.getCellRangeByName("X3:AK6").getDataArray()
    run_macro(doc)
    said = cell(doc, "Rates", "H1").String
    assert "AH6" in said and said.endswith("put back 0")
    assert tr.getCellRangeByName("X3:AK6").getDataArray() == before
    assert cell(doc, "Trip Register", "AH6").Formula == "=SUM(A1:A1)"


def test_moved_columns_are_followed_and_missing_ones_stop_the_run(opened):
    def swap(wb):                                                              # Fastag and Tyre change places
        ws = wb["Trip Register"]
        ws["AD2"], ws["AF2"] = "Tyre", "Fastag"
    doc = opened(swap)
    assert cell(doc, "Trip Register", "AF5").Value == 4000    # on its last trip of the month
    assert cell(doc, "Trip Register", "AD5").Value == 0
    doc = opened(lambda wb: wb["Trip Register"].__setitem__("AH2", "Something"))
    assert cell(doc, "Rates", "H1").String == "missing rtoentry"
    assert cell(doc, "Trip Register", "Y3").Value == 0


def test_filtered_rows_error_cells_and_text_amounts_are_read(opened):
    def change(wb):
        wb["Trip Register"].row_dimensions[6].hidden = True                    # as a filter leaves it
        wb["Trip Register"]["AP4"] = "=1/0"
        st = wb["STMT"]
        for row in st.iter_rows():
            for c in row:
                if c.value == "LESS HYDRA":
                    st.cell(c.row, 21).value = "Rs. 3,000/-"
        st["W5"] = "=1/0"
    doc = opened(change)
    assert cell(doc, "Rates", "H1").String == "done 3 trips, month 2026-09"
    assert cell(doc, "Trip Register", "Y6").Value == 6000
    assert cell(doc, "Trip Register", "AA6").Value == 3000


def test_hidden_rows_in_ssfcs_file_are_pointed_out(opened):
    def change(wb):
        for row in wb["STMT"].iter_rows():
            if any(c.value == "LESS HYDRA" for c in row):
                wb["STMT"].row_dimensions[row[0].row].hidden = True
    assert has(opened(change), "hidden rows", "HYDRA")


def test_a_config_row_cannot_post_over_a_formula_column(opened):
    def change(wb):
        ws = wb.create_sheet("SSFC Config")
        for row in (["Label contains", "Post to column"], ["HYDRA", "AL"], ["FASTAG", "AF"]):
            ws.append(row)
    doc = opened(change)
    assert cell(doc, "Trip Register", "AL6").Formula.startswith("=")
    assert cell(doc, "Trip Register", "AA6").Value == 3000                    # HYDRA went where it always goes
    assert cell(doc, "Trip Register", "AF6").Value == 2000                    # a good row is followed
    assert has(doc, "SSFC Config", "AL", "ignored")


def test_a_table_on_two_sheets_is_counted_once(opened):
    def change(wb):
        wb.copy_worksheet(wb["STMT"]).title = "STMT2"
        wb["Rates"]["J1"] = "STMT,STMT2"
    doc = opened(change)
    assert cell(doc, "Rates", "H1").String == "done 3 trips, month 2026-09"
    assert cell(doc, "Trip Register", "Y3").Value == 5000
    assert cell(doc, "Trip Register", "AD6").Value == 2000
    assert has(doc, "1001", "in the file twice")


def test_the_same_weight_months_away_is_not_the_trip(opened):
    def change(wb):
        ws = wb["Trip Register"]
        ws["E6"] = day_(2026, 3, 8)                                         # the only 42 T trip is from March
    doc = opened(change)
    assert cell(doc, "Trip Register", "Y6").Value == 0
    assert has(doc, B, "NOT IN REGISTER")


def test_a_trip_under_another_vehicle_is_hinted(opened):
    def change(wb):
        wb["Trip Register"]["C6"] = C
    assert has(opened(change), "NOT IN REGISTER", "your 1003 T001 has the same weight and date")


def test_the_log_catches_what_one_statement_cannot_show(opened):
    # last month's statement: it already had bill no. 77 of 1002, and the trip 1001 loaded on 3 Sep;
    # 1002's August trip is in neither statement
    def change(wb):
        ws = wb.create_sheet("SSFC Log")
        ws.append(["Kind", "Statement", "Vehicle", "LR / bill no.", "Date", "Tonnes", "Rs", "Your trip", "What", "File"])
        aug = day_(2026, 8, 1)
        ws.append(["TRIP", aug, A, "LR101", day_(2026, 9, 3), 40, 38800, "T001", None, "aug.xlsx"])
        ws.append(["BILL", aug, B, None, day_(2026, 9, 10), None, 1400, None, "CLEARLUE 20 LTR", "aug.xlsx"])
        trip(wb, "T009", B, 20, 39, month=8)
    doc = opened(change)
    assert has(doc, "1001", "already in SSFC's Aug 2026 statement")
    assert has(doc, "CLEARLUE", "already charged in SSFC's Aug 2026 statement")
    assert has(doc, "1002 T009", "in neither")
    log = lines(doc, "SSFC Log")
    assert len([t for t in log if t.startswith("TRIP")]) == 4                   # August's one is kept
    run_macro(doc)
    assert lines(doc, "SSFC Log") == log                                        # a second run doesn't add it again


def test_labels_and_amounts_are_read_as_whole_words(opened):
    want = {"LESS FASTAG": "fastag", "LESS BREAKFAST": "fooding", "FASTENER BOLT": "maint", "ENGINE OVERHAUL": "maint",
            "LESS OVER./UNLOAD.": "lessOver", "LESS RTO ENTRY": "rtoEntry", "LESS TYRE": "tyre", "LESS MAINT.": "maint"}
    amounts = {"1,250": 1250, "Rs. 3,000/-": 3000, "(500)": -500, "500-": -500, "12.5": 12.5, "LR 12": "no", "12/09": "no"}

    def change(wb):
        for r, x in enumerate([*want, *amounts], 1):
            wb["Rates"].cell(r, 12, x)
    doc = run_macro(opened(change, run=False), "HarnessWords")
    ws = doc.Sheets.getByName("Rates")
    got = {ws.getCellByPosition(11, r).String: (ws.getCellByPosition(12, r).String, ws.getCellByPosition(13, r)) for r in range(len(want) + len(amounts))}
    assert {k: got[k][0] for k in want} == want
    assert {k: got[k][1].Value if x != "no" else got[k][1].String for k, x in amounts.items()} == amounts


def only_statement(wb):
    """SSFC's file: the statement and its bills, as they send it."""
    for name in ("Trip Register", "HSD Data", "Urea DEF", "Rates"):
        del wb[name]


def only_register(wb):
    del wb["STMT"], wb["EXPENSES"]


def said(doc):
    return [t.split(" | ")[-1] for t in lines(doc, "Rates") if "SSFC" in t or "Stopped" in t or "Restored" in t]


def test_the_whole_run_with_ssfcs_file_open(opened):
    doc = opened(only_register, run=False, dialogs=True)
    opened(only_statement, run=False)
    run_macro(doc, "ReconcileSSFC")
    told = said(doc)
    assert any("September 2026" in t and "found in your register: 3" in t for t in told), told
    assert "Posted and read back" in told[-1] and "Rs 5,570" in told[-1], told
    assert cell(doc, "Trip Register", "Y3").Value == 5000
    assert len([t for t in lines(doc, "SSFC Log") if t.startswith("TRIP")]) == 3
    run_macro(doc, "RestoreLastRun")
    assert "Restored 4 trips" in said(doc)[-1]
    assert cell(doc, "Trip Register", "Y3").Value == 0
    assert len(lines(doc, "SSFC Log")) == 1                                     # the undone month isn't in the log


def test_the_whole_run_stops_cleanly_and_puts_the_register_back(opened):
    def change(wb):
        only_register(wb)
        wb["Trip Register"]["AH6"] = "=SUM(A1:A1)"
    doc = opened(change, run=False, dialogs=True)
    opened(only_statement, run=False)
    before = doc.Sheets.getByName("Trip Register").getCellRangeByName("X3:AK6").getDataArray()
    run_macro(doc, "ReconcileSSFC")
    assert "Stopped while posting" in said(doc)[-1] and "was put back" in said(doc)[-1], said(doc)
    assert doc.Sheets.getByName("Trip Register").getCellRangeByName("X3:AK6").getDataArray() == before
