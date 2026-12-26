"""Build the lube stock register workbook (a developer tool, not part of the app).

    python3 -m fleet_tally._build_lube_register --out Lube_Stock_Register.xlsx \
        --from OLD_REGISTER.xlsx --december     # your old register's lines, stock and bills
    python3 -m fleet_tally._build_lube_register --out fleet_tally/samples/lube_register_template.xlsx --blank

Sheets:  Control (settings, status, macro list) · Sales (the only sheet you type bills in) ·
Daily Report + Stock (the familiar register, filled from Sales by formulas; each Stock line
has a "Tally product" you choose, and shows Tally's own stock beside yours) · Products (the
Tally stock items) · Summary (totals, top sellers, chart) · History (closed months) · Help.

It is formula-driven, so it stays correct without macros; ``LubeRegister.bas`` adds the
imports from Tally and the month roll-over. The bill columns on Sales use the same rules as
``lube.amounts``.
"""

from __future__ import annotations

import argparse
import datetime as dt
import re

import openpyxl
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter as col
from openpyxl.worksheet.datavalidation import DataValidation

from . import lube as L

LAST = 604                     # Sales rows 5..604 are ready for entries
FIRST = 5
THIN = Side(style="thin", color="999999")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
HEAD = PatternFill("solid", fgColor="DDE6F0")
INPUT = PatternFill("solid", fgColor="FFF8E1")
CALC = PatternFill("solid", fgColor="F2F2F2")
BOLD = Font(bold=True, size=11)
FONT = Font(size=11)

# The old register's "product + pack" rows -> the Tally stock item. The two the Tally
# master has no item for (MP 3 GREASE 2 KG, LONG LIFE GREASE 10 KG) are left out.
OLD_TO_TALLY = {
    ("PRIDE XL PLUS 15W40", "1 Ltr"): "Pride XL 15W40- 1Ltr",
    ("PRIDE XL 15W40 Promo", "7.5 Lts"): "Pride XL 15W40- 7.5Ltr",
    ("PRIDE XL PLUS 15W40", "3 Lts"): "Pride XL 15W40- 3Ltr",
    ("PRIDE XL PLUS 15W40 Pro", "10 Lts"): "Pride XL 15W40- 10Ltr",
    ("SYSTEM 68", "20 Lts"): "System 68- 20Ltr",
    ("SYSTEM 68", "5 Lts"): "System 68- 5Ltr",
    ("TRANSFLUID A", "5 Lts"): "TRANSFLUID A- 5Ltr",
    ("TRANSFLUID A", "1 Ltr"): "TRANSFLUID A- 1Ltr",
    ("PREMIUM CF4 15W40", "1 Ltr"): "Premium CF4 15W40- 1 Ltr",
    ("PREMIUM CF4 15W40", "5 Lts"): "Premium CF4 15W40 - 5Ltr",
    ("PREMIUM CF4 15W40", "7.5 Lts"): "Premium CF4 15W40- 7.5Ltr",
    ("PREMIUM CF4 15W40", "15 Lts"): "Premium CF4 15W40- 15Ltr",
    ("PREMIUM CF4 15W40", "20 Lts"): "Premium CF4 15W40- 20Ltr",
    ("PREMIUM CF4 15W40", "20 Ltr"): "Premium CF4 15W40- 20Ltr",
    ("SUPER 20W40 MG", "20 Lts"): "Super 20W40 MG- 20Ltr",
    ("SUPER 20W40 MG", "10 Lts"): "Super 20W40 MG- 10Ltr",
    ("SUPER 20W40 MG", "1/2 Lts"): "Super 20W40 MG- 0.5Ltr",
    ("SUPER 20W40 MG", "1 Ltr"): "Super 20W40 MG- 1Ltr",
    ("SUPER 20W40 MG", "5 Lts"): "Super 20W40 MG- 5Ltr",
    ("SUPER 20W40 MG", "7.5 Lts"): "Super 20W40 MG- 7.5Ltr",
    ("SERVO OIB OIL", "5 Lts"): "Servo OIB Oil- 5Ltr",
    ("GEAR HP 90", "1 Ltr"): "Gear HP 90- 1Ltr",
    ("GEAR HP 90", "5 Lts"): "Gear HP 90- 5Ltr",
    ("BREAK FLUID SUPER HD", "1/2 Ltr"): "Break Fluid Super HD- 0.5Ltr",
    ("KOOL PLUS", "1 Ltr"): "Kool Plus- 1Ltr",
    ("SCOOTOMATIC 4ST 10W30", "800 ML"): "Scootomatic 4ST 10W30- 0.8L",
    ("PUMP SET OIL 20W40", "3.5 Lts"): "Pump Set Oil 20W40- 3.5Ltr",
    ("SERVO 4T PRO", "900 ML"): "SERVO 4T PRO 900ML",
    ("SERVO 4T PRO", "1 Ltr"): "Servo 4T- 1Ltr PROMO",
    ("SERVO 4T 10W30 PRO", "900 ML"): "Servo 4T 10W30 Pro- 900ML",
    ("SERVO 4T 10W30 PRO", "1 Ltr"): "Servo 4T 10W30 Pro- 1 Ltr",
    ("SERVO HONDA JOSH", "900 ML"): "Honda Josh 10W30- 0.9L",
    ("SERVO HONDA JOSH", "1 Ltr"): "Honda Josh 10W30- 1Ltr",
    ("MGO 20W40", "3 Lts"): "MGO 20W40- 3Ltr",
    ("MGO 5W30", "3.5 Lts"): "MGO 5W30- 3.5Ltr",
    ("PRIDE TC 15W40", "1 Ltr"): "Pride TC 15W40- 1Ltr",
    ("PRIDE TC 15W40 PROMO", "3 Lts"): "Pride TC 15W40- 3Ltr",
    ("PRIDE TC 15W40 PROMO", "10 Lts"): "Pride TC 15W40- 10Ltr",
    ("PRIDE TC 15W40 PROMO", "15 Lts"): "Pride TC 15W40- 15Ltr",
    ("MP3 GREASE", "1 KG"): "MP3 Grease - 1KG",
    ("MP 3 GREASE", "1/2 KG"): "GREASE MP 3 - 1/2 KG",
    ("MP3 GREASE", "1/2 KG"): "GREASE MP 3 - 1/2 KG",
    ("MP 3 GREASE", "5 KG"): "MP3 GREASE - 5 KG",
    ("MP3 GREASE", "5 KG"): "MP3 GREASE - 5 KG",
    ("IOCL UREA 1300 Mrp", "20 Lts"): "IOCL CLEAR BLUE- 20Ltr",
    ("IOCL UREA 1780 Mrp", "20 Lts"): "IOC CLEAR BLUE - 20 Ltr NPL",
    ("IOCL UREA 1550 Mrp", "20 Lts"): "IOC CLEAR BLUE - 20 LTR 1550 MRP",
    ("SERVO 4T ZOOM 10W30", "900 ML"): "Servo 4T Zoom 10W30- 900ML",
    ("PRIDE XL PLUS 15W40", "5 Lts"): "Pride XL Plus 15W40 - 5Ltr",
    ("PRIDE XL PLUS 15W40", "5 Ltr"): "Pride XL Plus 15W40 - 5Ltr",
    ("PRIDE XL PLUS 15W40", "15 Lts"): "Pride XL 15W40- 15Ltr",
    ("PRIDE XL PLUS 15W40", "15 Ltr"): "Pride XL 15W40- 15Ltr",
    ("SERVO HYPERSPORT F5", "1 Ltr"): "Servo  Hypersport F5 -Ltr Pto",
    ("PRIDE NXT CK4 15W40", "3 Lts"): "Pride NXT CK4 15W40- 3Ltr",
    ("PRIDE NXT CK4 15W40", "15 Ltr"): "Pride Nxt Ck4 15w -40 -15ltr",
    ("FLT Supreme CI4 Plus 15W40", "1 Ltr"): "FLT Supreme CI4 PLUS 15W40 - 1Ltr",
    ("BREAK FLUID DOT 4", "250 ML"): "Break Fluid DOT 4 - 1/4Ltr",
    ("2T SUPREME", "1 Ltr"): "2T Supreme - 1Ltr",
    ("ADD ON Diesel", "100 ML"): "ADON D 100ML BOTTLE",
    ("TRU4 KRAFT 10W30", "1 Ltr"): "Tru4 Craft 10w30 -10x1ltr",
}


def _norm(s) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip().upper()


def _pack(s) -> str:
    """'15 Lts' / '15 Ltr' / '15Ltrs' are the same pack."""
    return re.sub(r"LTS|LTRS", "LTR", re.sub(r"\s+", "", str(s or "").upper()))


_OLD = {(_norm(a), _pack(b)): v for (a, b), v in OLD_TO_TALLY.items()}



# ---------------------------------------------------------------------------------------------
# The workbook
# ---------------------------------------------------------------------------------------------

SALES_FIRST, SALES_LAST = 5, 1004          # bill rows ready for entries
LINE_FIRST, LINE_LAST = 3, 252             # register lines (Stock / Daily Report rows)

# Lines of the old register whose Tally item the owner chooses (the MRP is part of the name there).
CHOOSE = {
    ("IOCL UREA 1300 Mrp", "20LTR"): "Sold in Tally at ₹1,300 as 'IOCL CLEAR BLUE- 20Ltr' (LUBE/124).",
    ("IOCL UREA 1780 Mrp", "20LTR"): "Sold in Tally at ₹1,780 as 'IOC CLEAR BLUE - 20 Ltr NPL' (LUBE/105, 131).",
    ("IOCL UREA 1550 Mrp", "20LTR"): "Tally has 'IOC CLEAR BLUE - 20 LTR 1550 MRP'.",
}
# Picked for the owner where his own December log settles it (the days and quantities of these
# Tally bills equal what he logged on the line). He can change any of them in the drop-down.
PICKED = {
    ("IOCL UREA 1300 Mrp", "20LTR"): ("IOCL CLEAR BLUE- 20Ltr", "Picked: your December log (day 19 × 2) = Tally LUBE/137. Change it in the drop-down if you wish."),
    ("IOCL UREA 1780 Mrp", "20LTR"): ("IOC CLEAR BLUE - 20 Ltr NPL", "Picked: your December log (8, 18 × 6, 24) = Tally LUBE/131, 134+135, 140. Change it in the drop-down if you wish."),
    ("IOCL UREA 1550 Mrp", "20LTR"): ("IOC CLEAR BLUE - 20 LTR 1550 MRP", "Picked: you have 30 and Tally shows 30 of this item. Change it in the drop-down if you wish."),
}
UREA_FAMILY = ("CLEAR BLUE", "UREA")        # Tally items left for the owner's choice, not auto-added

# Guesses worth a second look (the Tally name differs from the old register's).
NOTES = {
    ("PRIDE XL PLUS 15W40", "1LTR"): "Tally has no 'Pride XL Plus 1Ltr'; mapped to 'Pride XL 15W40- 1Ltr' (that is what the bills use).",
    ("PRIDE XL PLUS 15W40", "3LTR"): "Mapped to 'Pride XL 15W40- 3Ltr' (no 'Plus' 3 Ltr in Tally).",
    ("PRIDE XL PLUS 15W40 Pro", "10LTR"): "Mapped to 'Pride XL 15W40- 10Ltr'.",
    ("PRIDE XL 15W40 Promo", "7.5LTR"): "Mapped to 'Pride XL 15W40- 7.5Ltr'.",
    ("PRIDE XL PLUS 15W40", "15LTR"): "Mapped to 'Pride XL 15W40- 15Ltr' (its HSN in Tally looks wrong).",
    ("SERVO 4T PRO", "1LTR"): "Only 'Servo 4T- 1Ltr PROMO' exists as a 1 Ltr Servo 4T.",
    ("TRU4 KRAFT 10W30", "1LTR"): "Tally's item is a carton: 'Tru4 Craft 10w30 -10x1ltr'.",
    ("PRIDE NXT CK4 15W40", "15LTR"): "Tally has two 15 Ltr Pride Nxt Ck4 (15w-40 and 10w-30); mapped to 15w-40.",
    ("SERVO HYPERSPORT F5", "1LTR"): "Tally name is 'Servo  Hypersport F5 -Ltr Pto'.",
}


def read_stock_summary(path: str) -> dict:
    """Tally's Stock Summary export (XML) -> ``{item name: closing quantity}``; groups and
    items with no quantity are left out. (The same reading the macro does.)"""
    raw = open(path, "rb").read()
    text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8", errors="replace")
    out = {}
    for name, qty in re.findall(r"<DSPDISPNAME>([^<]*)</DSPDISPNAME>.*?<DSPCLQTY>([^<]*)</DSPCLQTY>", text, re.S):
        m = re.match(r"\s*(\(-\)|-)?\s*([\d,]*\.?\d+)", qty.replace("&amp;", "&"))
        if m:
            out[name.replace("&amp;", "&").strip()] = (-1 if m.group(1) else 1) * float(m.group(2).replace(",", ""))
    return out


def read_old_lines(path: str):
    """The old register -> ``[{"prod", "pack", "opening"}]`` in its Stock-sheet order."""
    wb = openpyxl.load_workbook(path, data_only=False)
    st = wb["Stock"]
    out = []
    for r in range(3, st.max_row + 1):
        prod, pack, op = st.cell(r, 2).value, st.cell(r, 3).value, st.cell(r, 4).value
        if prod is None:
            continue
        out.append({"prod": re.sub(r"\s+", " ", str(prod)).strip(), "pack": re.sub(r"\s+", " ", str(pack or "")).strip(),
                    "opening": op or 0})
    return out


def _line_key(prod, pack):
    return (_norm(prod), _pack(pack))


_CHOOSE = {(_norm(a), b): v for (a, b), v in CHOOSE.items()}
_NOTES = {(_norm(a), b): v for (a, b), v in NOTES.items()}
_PICKED = {(_norm(a), b): v for (a, b), v in PICKED.items()}


def build(out: str, old: str | None = None, blank: bool = False,
          month: dt.date | None = None, sold: list[tuple] | None = None,
          stock: dict | None = None, stock_date: dt.date | None = None) -> dict:
    """Write the register. ``sold`` = rows for the Sales sheet:
    ``(date, tally name, qty, amount, remarks, in_tally)``. ``stock`` = Tally's closing quantities
    (name -> qty) as at ``stock_date``: shown beside the register's own, and used as the opening
    stock of the Tally items the old register did not have."""
    stock_q = {_norm(k): v for k, v in (stock or {}).items()}
    sold_q = {}
    for _d, n, q, *_ in (sold or []):
        sold_q[n] = sold_q.get(n, 0) + q
    items = L.shipped_items()
    by_name = {i["name"]: i for i in items}
    lines = []                                         # {"prod", "pack", "tally", "opening", "note"}
    if old and not blank:
        for ln in read_old_lines(old):
            k = _line_key(ln["prod"], ln["pack"])
            if k in _PICKED and sold:
                tally, note = _PICKED[k]
            elif k in _CHOOSE:
                tally, note = None, "CHOOSE: " + _CHOOSE[k]
            else:
                tally = _OLD.get(k)
                note = _NOTES.get(k, "" if tally else "Not in Tally — add it there, then import the master and pick it here.")
            lines.append({"prod": ln["prod"], "pack": ln["pack"], "tally": tally, "opening": ln["opening"], "note": note})
    used = {ln["tally"] for ln in lines if ln["tally"]}
    for it in items:
        if it["name"] in used or (old and not blank and any(w in it["name"].upper() for w in UREA_FAMILY)):
            continue
        ln = {"prod": it["name"], "pack": "", "tally": it["name"], "opening": 0, "note": ""}
        q = stock_q.get(_norm(it["name"]))
        if q is not None and not blank:            # not in the old register: take Tally's figure,
            ln["opening"] = v = q + sold_q.get(it["name"], 0)    # put back what was sold since the 1st
            ln["opening"] = int(v) if v == int(v) else v
            ln["note"] = "Not in your old register: opening taken from Tally's stock."
        lines.append(ln)
    month = month or dt.date.today().replace(day=1)
    if len(lines) > LINE_LAST - LINE_FIRST + 1:
        raise ValueError("more register lines than the sheet has room for")

    wb = openpyxl.Workbook()
    ctl = wb.active
    ctl.title = "Control"
    sales = wb.create_sheet("Sales")
    daily = wb.create_sheet("Daily Report")
    stock = wb.create_sheet("Stock")
    prods = wb.create_sheet("Products")
    summ = wb.create_sheet("Summary")
    hist = wb.create_sheet("History")
    helps = wb.create_sheet("Help")
    SR = f"{SALES_FIRST}:{SALES_LAST}"
    rng = lambda c: f"Sales!${c}${SALES_FIRST}:${c}${SALES_LAST}"
    from openpyxl.workbook.defined_name import DefinedName
    wb.defined_names["MonthStart"] = DefinedName("MonthStart", attr_text="Sales!$B$2")
    wb.defined_names["TallyProducts"] = DefinedName(
        "TallyProducts", attr_text="OFFSET(Products!$A$2,0,0,MAX(1,COUNTA(Products!$A$2:$A$1000)),1)")
    wb.defined_names["cfgGroup"] = DefinedName("cfgGroup", attr_text="Control!$C$5")
    wb.defined_names["cfgAutoAdd"] = DefinedName("cfgAutoAdd", attr_text="Control!$C$6")

    # ---------------- Products ----------------
    for j, h in enumerate(["Tally stock item", "Unit", "HSN", "GST %", "Tally stock (qty)", "Stock as at", "Status"], 1):
        c = prods.cell(1, j, h)
        c.font, c.fill, c.border = BOLD, HEAD, BOX
    for i, it in enumerate(items, 2):
        q = stock_q.get(_norm(it["name"]))
        for j, v in enumerate([it["name"], it["unit"], it["hsn"], it["gst"], q, stock_date if q is not None else None, "In Tally master"], 1):
            c = prods.cell(i, j, v)
            c.font, c.border = FONT, BOX
        prods.cell(i, 6).number_format = "dd-mm-yyyy"
    for c, w in zip("ABCDEFG", [46, 7, 12, 8, 16, 13, 28]):
        prods.column_dimensions[c].width = w
    prods.freeze_panes = "A2"
    prods["I1"] = ("Filled by the macros: Import Tally master adds/updates these, Import Tally stock fills 'Tally stock'. "
                   "You can also type a new item here by hand — it appears in every drop-down at once.")
    prods["I1"].alignment = Alignment(wrap_text=True, vertical="top")
    prods.column_dimensions["I"].width = 60
    pcount = len(items)

    # ---------------- Sales ----------------
    sales.merge_cells("A1:L1")
    sales["A1"] = "LUBE SALES — ONE ROW PER CASH BILL (bills that need no e-invoice)"
    sales["A1"].font = Font(bold=True, size=13)
    sales["A1"].alignment = Alignment(horizontal="center")
    sales["A2"], sales["B2"] = "Month (1st)", month
    sales["B2"].number_format = "dd-mm-yyyy"
    sales["B2"].fill = INPUT
    sales["A2"].font, sales["B2"].font = BOLD, BOLD
    sales["D2"] = "Bills to import:"
    sales["D2"].font = BOLD
    sales["E2"] = f'=COUNTIFS(B{SALES_FIRST}:B{SALES_LAST},"<>",F{SALES_FIRST}:F{SALES_LAST},"<>Yes")'
    sales["F2"] = "Total ₹:"
    sales["F2"].font = BOLD
    sales["G2"] = f'=SUMIFS(L{SALES_FIRST}:L{SALES_LAST},B{SALES_FIRST}:B{SALES_LAST},"<>",F{SALES_FIRST}:F{SALES_LAST},"<>Yes")'
    sales["G2"].number_format = "#,##0.00"
    sales["A3"] = ("Type the Date, Product (pick from the list), Qty and the Amount the customer pays for that row "
                   "(GST included). Grey columns are worked out for you, the way Tally will. After you import a "
                   "bill, put Yes in 'In Tally?' (macro: Mark bills as imported).")
    sales["A3"].alignment = Alignment(wrap_text=True, vertical="top")
    sales.merge_cells("A3:L3")
    sales.row_dimensions[3].height = 32
    heads = ["Date", "Product (Tally name)", "Qty", "Amount ₹ (whole row, incl. GST)", "Remarks (vehicle no.)",
             "In Tally?", "Unit price incl. GST", "Taxable value", "CGST", "SGST", "Round off", "Bill total",
             "GST %", "rate", "taxable (a)", "total (a)", "Check"]
    for j, h in enumerate(heads, 1):
        c = sales.cell(4, j, h)
        c.font, c.border = BOLD, BOX
        c.fill = HEAD if j <= 6 else CALC
        c.alignment = Alignment(wrap_text=True, horizontal="center", vertical="center")
    sales.row_dimensions[4].height = 44
    for r in range(SALES_FIRST, SALES_LAST + 1):
        for j in range(1, 13):
            c = sales.cell(r, j)
            c.border, c.font = BOX, FONT
            c.fill = INPUT if j <= 6 else CALC
        sales.cell(r, 17).font = Font(size=10, color="C00000", bold=True)
        sales.cell(r, 1).number_format = "dd-mm-yyyy"
        for j in (4, 7, 8, 9, 10, 11, 12):
            sales.cell(r, j).number_format = "#,##0.00"
        has = f'OR($B{r}="",$C{r}="",$D{r}="")'
        sales[f"M{r}"] = f'=IF($B{r}="","",IFERROR(VLOOKUP($B{r},Products!$A$2:$D$1000,4,FALSE),""))'
        sales[f"N{r}"] = (f'=IF(OR({has},$M{r}=""),"",TRUNC($D{r}/$C{r}/(1+$M{r}/100),2)'
                          f'+IF(MOD(ROUND(TRUNC($D{r}/$C{r}/(1+$M{r}/100),3)*1000,0),10)>5,0.01,0))')
        sales[f"O{r}"] = f'=IF($N{r}="","",ROUND($C{r}*$N{r},2))'
        sales[f"P{r}"] = f'=IF($O{r}="","",ROUND($O{r}+2*ROUND($O{r}*$M{r}/200,2),2))'
        sales[f"G{r}"] = f'=IF(OR({has}),"",ROUND($D{r}/$C{r},2))'
        # H: taxable value — that one, unless it would leave more than 5 paise of round off or
        # miss the amount (an odd unit price, a big pack count): then the whole amount ÷ (1 + GST)
        sales[f"H{r}"] = (f'=IF($O{r}="","",IF(AND(ROUND($P{r},0)=ROUND($D{r},0),ROUND(ABS(ROUND($P{r},0)-$P{r}),2)<=0.05),'
                          f'$O{r},ROUND($D{r}/(1+$M{r}/100),2)))')
        sales[f"I{r}"] = f'=IF($H{r}="","",ROUND($H{r}*$M{r}/200,2))'
        sales[f"J{r}"] = f'=IF($H{r}="","",ROUND($H{r}*$M{r}/200,2))'
        sales[f"L{r}"] = f'=IF($H{r}="","",ROUND($H{r}+$I{r}+$J{r},0))'
        sales[f"K{r}"] = f'=IF($H{r}="","",ROUND($L{r}-($H{r}+$I{r}+$J{r}),2))'
        # Q: what is wrong with this row (nothing for a bill already marked Yes, and for a blank row)
        sales[f"Q{r}"] = (
            f'=IF(OR(COUNTA($A{r}:$D{r})=0,$F{r}="Yes"),"",IF(NOT(ISNUMBER($A{r})),"date?",'
            f'IF(COUNTIF(TallyProducts,$B{r})=0,"product is not in the Tally list",'
            f'IF(NOT(ISNUMBER($C{r})),"qty?",IF($C{r}<=0,"qty?",IF(NOT(ISNUMBER($D{r})),"amount?",IF($D{r}<=0,"amount?",'
            f'IF($D{r}/$C{r}<1,"amount looks too small",IF(AND(IFERROR(VLOOKUP($B{r},Products!$A$2:$B$1000,2,FALSE),"")="pcs",$C{r}<>INT($C{r})),"qty must be whole",'
            f'IF(ROUND($D{r},0)<>ROUND($D{r},2),"paise: bill is rounded to the rupee",""))))))))))')
    for j, w in enumerate([14, 40, 6, 17, 34, 9, 12, 12, 10, 10, 9, 12, 7, 7, 10, 10, 30], 1):
        sales.column_dimensions[col(j)].width = w
    for c in "MNOP":
        sales.column_dimensions[c].hidden = True
    sales.freeze_panes = "A5"
    dv = DataValidation(type="list", formula1="=TallyProducts", allow_blank=True, showErrorMessage=True,
                        errorStyle="warning", errorTitle="Not a Tally stock item",
                        error="This name is not in the Products sheet — the website will refuse it. Keep it anyway?")
    dv.add(f"B{SALES_FIRST}:B{SALES_LAST}")
    dd = DataValidation(type="date", operator="greaterThan", formula1="36526", allow_blank=True,
                        showErrorMessage=True, errorTitle="Date", error="Type a date, e.g. 08-12-2026")
    dd.add(f"A{SALES_FIRST}:A{SALES_LAST}")
    dq = DataValidation(type="decimal", operator="greaterThan", formula1="0", allow_blank=True,
                        showErrorMessage=True, errorTitle="Qty / Amount", error="Enter a number more than zero")
    dq.add(f"C{SALES_FIRST}:D{SALES_LAST}")
    dy = DataValidation(type="list", formula1='"Yes"', allow_blank=True)
    dy.add(f"F{SALES_FIRST}:F{SALES_LAST}")
    for v in (dv, dd, dq, dy):
        sales.add_data_validation(v)
    red = PatternFill("solid", bgColor="F8CBAD")
    amber = PatternFill("solid", bgColor="FFE699")
    sales.conditional_formatting.add(
        f"A{SALES_FIRST}:L{SALES_LAST}", FormulaRule(formula=[f'$F{SALES_FIRST}="Yes"'], font=Font(color="808080", italic=True)))
    sales.conditional_formatting.add(
        f"A{SALES_FIRST}:F{SALES_LAST}", FormulaRule(formula=[f'AND($Q{SALES_FIRST}<>"",LEFT($Q{SALES_FIRST},5)<>"paise")'], fill=red))
    sales.conditional_formatting.add(
        f"A{SALES_FIRST}:F{SALES_LAST}", FormulaRule(formula=[f'LEFT($Q{SALES_FIRST},5)="paise"'], fill=amber))

    rows = [] if (blank or sold is None) else sold
    for r, (d, n, q, amt, remarks, done) in enumerate(rows, SALES_FIRST):
        sales.cell(r, 1, d)
        sales.cell(r, 2, n)
        sales.cell(r, 3, q)
        if amt is not None:
            sales.cell(r, 4, amt)
        sales.cell(r, 5, remarks or None)
        sales.cell(r, 6, done or None)

    # ---------------- Stock (the register lines + the Tally item each one is) ----------------
    stock.merge_cells("A1:O1")
    stock["A1"] = '="LUBE OIL STOCK - "&UPPER(TEXT(MonthStart,"MMMM YYYY"))'
    stock["A1"].font = Font(bold=True, size=13)
    stock["A1"].alignment = Alignment(horizontal="center")
    sh = ["S.No.", "PRODUCT", "PACK", "Tally product (choose)", "Unit", "HSN", "GST %", "Opening Stock", "Received",
          "Sale", "Stock", "Tally stock", "Difference (Stock − Tally)", "Min stock", "Note", "rank"]
    for j, h in enumerate(sh, 1):
        c = stock.cell(2, j, h)
        c.font, c.fill, c.border = BOLD, HEAD, BOX
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    stock.row_dimensions[2].height = 32
    for r in range(LINE_FIRST, LINE_LAST + 1):
        i = r - LINE_FIRST
        ln = lines[i] if i < len(lines) else None
        stock[f"A{r}"] = f'=IF($B{r}="","",ROW()-{LINE_FIRST - 1})'
        if ln:
            stock[f"B{r}"], stock[f"C{r}"] = ln["prod"], ln["pack"] or None
            stock[f"D{r}"] = ln["tally"]
            stock[f"H{r}"] = 0 if blank else ln["opening"]
            stock[f"O{r}"] = ln["note"] or None
        stock[f"E{r}"] = f'=IF($D{r}="","",IFERROR(VLOOKUP($D{r},Products!$A$2:$D$1000,2,FALSE),""))'
        stock[f"F{r}"] = f'=IF($D{r}="","",IFERROR(VLOOKUP($D{r},Products!$A$2:$D$1000,3,FALSE),""))'
        stock[f"G{r}"] = f'=IF($D{r}="","",IFERROR(VLOOKUP($D{r},Products!$A$2:$D$1000,4,FALSE),""))'
        stock[f"J{r}"] = (f'=IF(OR($B{r}="",$D{r}=""),"",SUMIFS({rng("C")},{rng("B")},$D{r},{rng("A")},">="&MonthStart,'
                          f'{rng("A")},"<="&EOMONTH(MonthStart,0)))')
        stock[f"K{r}"] = f'=IF($B{r}="","",N($H{r})+N($I{r})-N($J{r}))'
        stock[f"L{r}"] = (f'=IF($D{r}="","",IFERROR(IF(INDEX(Products!$E$2:$E$1000,MATCH($D{r},Products!$A$2:$A$1000,0))="","",'
                          f'INDEX(Products!$E$2:$E$1000,MATCH($D{r},Products!$A$2:$A$1000,0))),""))')
        stock[f"M{r}"] = f'=IF(OR($L{r}="",$B{r}=""),"",$K{r}-$L{r})'
        stock[f"P{r}"] = f'=IF(N($J{r})>0,$J{r}+ROW()/1000000,"")'
        for j in range(1, 16):
            c = stock.cell(r, j)
            c.border, c.font = BOX, FONT
            if j in (2, 3, 4, 8, 9, 14, 15):
                c.fill = INPUT
    for c, w in zip("ABCDEFGHIJKLMNOP", [6, 30, 10, 42, 6, 10, 7, 9, 9, 8, 8, 9, 12, 8, 60, 6]):
        stock.column_dimensions[c].width = w
    stock.column_dimensions["P"].hidden = True
    stock.freeze_panes = "C3"
    dm = DataValidation(type="list", formula1="=TallyProducts", allow_blank=True, showErrorMessage=True,
                        errorStyle="warning", errorTitle="Not a Tally stock item",
                        error="This name is not in the Products sheet. Run 'Import Tally master' or add it with 'Add product'.")
    dm.add(f"D{LINE_FIRST}:D{LINE_LAST}")
    stock.add_data_validation(dm)
    last = LINE_LAST
    stock.conditional_formatting.add(
        f"K{LINE_FIRST}:K{last}", FormulaRule(formula=[f'AND($K{LINE_FIRST}<>"",$K{LINE_FIRST}<0)'], font=Font(color="C00000", bold=True)))
    stock.conditional_formatting.add(
        f"K{LINE_FIRST}:K{last}", FormulaRule(formula=[f'AND($K{LINE_FIRST}<>"",$N{LINE_FIRST}<>"",$K{LINE_FIRST}<=$N{LINE_FIRST})'], fill=amber))
    stock.conditional_formatting.add(
        f"M{LINE_FIRST}:M{last}", FormulaRule(formula=[f'AND($M{LINE_FIRST}<>"",$M{LINE_FIRST}<>0)'], fill=red))
    stock.conditional_formatting.add(      # no Tally product chosen yet
        f"D{LINE_FIRST}:D{last}", FormulaRule(formula=[f'AND($B{LINE_FIRST}<>"",$D{LINE_FIRST}="")'], fill=amber))
    stock.conditional_formatting.add(      # two lines mapped to the same Tally product
        f"D{LINE_FIRST}:D{last}", FormulaRule(formula=[f'AND($D{LINE_FIRST}<>"",COUNTIF($D${LINE_FIRST}:$D${last},$D{LINE_FIRST})>1)'], fill=red))

    # ---------------- Daily Report ----------------
    daily.merge_cells("A1:AG1")
    daily["A1"] = '="DAILY MOBIL OIL SALE REPORT - "&UPPER(TEXT(MonthStart,"MMMM YYYY"))'
    daily["A1"].font = Font(bold=True, size=13)
    daily["A1"].alignment = Alignment(horizontal="center")
    for j, h in enumerate(["PRODUCT", "UNIT"] + list(range(1, 32)) + ["TOTAL"], 1):
        c = daily.cell(2, j, h)
        c.font, c.fill, c.border = BOLD, HEAD, BOX
        c.alignment = Alignment(horizontal="center")
    for r in range(LINE_FIRST, LINE_LAST + 1):
        daily[f"A{r}"] = f'=IF(Stock!$B{r}="","",Stock!$B{r}&IF(Stock!$C{r}="",""," - "&Stock!$C{r}))'
        daily[f"B{r}"] = f'=IF($A{r}="","",Stock!$E{r})'
        for d in range(1, 32):
            cl = col(2 + d)
            daily[f"{cl}{r}"] = (
                f'=IF(OR($A{r}="",Stock!$D{r}="",{cl}$2>DAY(EOMONTH(MonthStart,0))),"",SUMIFS({rng("C")},{rng("B")},'
                f'Stock!$D{r},{rng("A")},DATE(YEAR(MonthStart),MONTH(MonthStart),{cl}$2)))')
            daily[f"{cl}{r}"].number_format = "0;-0;;@"
        daily[f"AH{r}"] = f'=IF($A{r}="","",SUM(C{r}:AG{r}))'
        for j in range(1, 35):
            daily.cell(r, j).border, daily.cell(r, j).font = BOX, FONT
    daily.column_dimensions["A"].width = 44
    daily.column_dimensions["B"].width = 6
    for d in range(1, 32):
        daily.column_dimensions[col(2 + d)].width = 4.2
    daily.column_dimensions["AH"].width = 8
    daily.freeze_panes = "C3"

    # ---------------- Summary ----------------
    summ["A1"] = '="LUBE SALES SUMMARY - "&UPPER(TEXT(MonthStart,"MMMM YYYY"))'
    summ["A1"].font = Font(bold=True, size=14)
    dr = f'{rng("A")},">="&MonthStart,{rng("A")},"<="&EOMONTH(MonthStart,0)'
    kp = [("Bills this month", f'=COUNTIFS({dr},{rng("B")},"<>")', "0"),
          ("Taxable value ₹", f'=SUMIFS({rng("H")},{dr})', "#,##0.00"),
          ("CGST ₹", f'=SUMIFS({rng("I")},{dr})', "#,##0.00"),
          ("SGST ₹", f'=SUMIFS({rng("J")},{dr})', "#,##0.00"),
          ("Round off ₹", f'=SUMIFS({rng("K")},{dr})', "#,##0.00"),
          ("Total sales ₹", f'=SUMIFS({rng("L")},{dr})', "#,##0.00"),
          ("Bills still to import into Tally", "=Sales!E2", "0")]
    for i, (lab, f, nf) in enumerate(kp, 3):
        summ[f"A{i}"], summ[f"B{i}"] = lab, f
        summ[f"A{i}"].font = BOLD
        summ[f"B{i}"].number_format = nf
        summ[f"A{i}"].border = summ[f"B{i}"].border = BOX
    summ["D2"] = "Top 10 products (qty sold)"
    summ["D2"].font = BOLD
    for n in range(1, 11):
        r = 2 + n
        summ[f"C{r}"] = n
        m = f"MATCH(LARGE(Stock!$P${LINE_FIRST}:$P${LINE_LAST},{n}),Stock!$P${LINE_FIRST}:$P${LINE_LAST},0)"
        summ[f"D{r}"] = f"=IFERROR(INDEX('Daily Report'!$A${LINE_FIRST}:$A${LINE_LAST},{m}),\"\")"
        summ[f"E{r}"] = f"=IFERROR(INDEX(Stock!$J${LINE_FIRST}:$J${LINE_LAST},{m}),\"\")"
        for c in "CDE":
            summ[f"{c}{r}"].border = BOX
    summ["A12"], summ["B12"], summ["C12"] = "Day", "Bills", "Sales ₹"
    for c in "ABC":
        summ[f"{c}12"].font, summ[f"{c}12"].fill, summ[f"{c}12"].border = BOLD, HEAD, BOX
    for n in range(1, 32):
        r = 12 + n
        summ[f"A{r}"] = f'=IF({n}>DAY(EOMONTH(MonthStart,0)),"",DATE(YEAR(MonthStart),MONTH(MonthStart),{n}))'
        summ[f"A{r}"].number_format = "dd-mm"
        summ[f"B{r}"] = f'=IF($A{r}="","",COUNTIFS({rng("A")},$A{r},{rng("B")},"<>"))'
        summ[f"C{r}"] = f'=IF($A{r}="","",SUMIFS({rng("L")},{rng("A")},$A{r}))'
        summ[f"C{r}"].number_format = "#,##0.00"
        for c in "ABC":
            summ[f"{c}{r}"].border = BOX
    from openpyxl.chart import BarChart, Reference
    ch = BarChart()
    ch.type, ch.title, ch.legend = "col", "Sales per day (₹)", None
    ch.add_data(Reference(summ, min_col=3, min_row=12, max_row=43), titles_from_data=True)
    ch.set_categories(Reference(summ, min_col=1, min_row=13, max_row=43))
    ch.height, ch.width = 9, 22
    summ.add_chart(ch, "G12")
    for c, w in zip("ABCDEF", [32, 16, 14, 40, 10, 4]):
        summ.column_dimensions[c].width = w

    # ---------------- History ----------------
    for j, h in enumerate(["Month", "PRODUCT", "PACK", "Tally product", "Opening", "Received", "Sale", "Closing", "Tally stock"], 1):
        c = hist.cell(1, j, h)
        c.font, c.fill, c.border = BOLD, HEAD, BOX
    for c, w in zip("ABCDEFGHI", [12, 30, 10, 42, 9, 9, 8, 8, 10]):
        hist.column_dimensions[c].width = w
    hist.freeze_panes = "A2"
    hist["K1"] = "New month (macro) copies the month's stock lines here before it starts the next month."

    # ---------------- Control ----------------
    ctl["A1"] = "LUBE REGISTER — CONTROL"
    ctl["A1"].font = Font(bold=True, size=15)
    ctl["A3"] = "Settings"
    ctl["A3"].font = BOLD
    ctl["B5"], ctl["C5"] = "Tally stock group", "Lubricant"
    ctl["B6"], ctl["C6"] = "Add new Tally products to the register automatically (Yes / No)", "Yes"
    ctl["C5"].fill = ctl["C6"].fill = INPUT
    ctl["A8"] = "Status"
    ctl["A8"].font = BOLD
    st = [("Bills waiting to be imported into Tally", "=Sales!E2"),
          ("Sales rows with a problem (see 'Check' on Sales)", f'=COUNTIFS(Sales!Q{SALES_FIRST}:Q{SALES_LAST},"?*")-COUNTIFS(Sales!Q{SALES_FIRST}:Q{SALES_LAST},"paise*")'),
          ("Register lines with no Tally product chosen", f'=COUNTIFS(Stock!B{LINE_FIRST}:B{LINE_LAST},"<>",Stock!D{LINE_FIRST}:D{LINE_LAST},"")'),
          ("Register lines sharing a Tally product", f'=SUMPRODUCT((Stock!D{LINE_FIRST}:D{LINE_LAST}<>"")*(COUNTIF(Stock!D{LINE_FIRST}:D{LINE_LAST},Stock!D{LINE_FIRST}:D{LINE_LAST})>1))'),
          ("Tally products with no register line", f'=SUMPRODUCT((Products!A2:A1000<>"")*(COUNTIF(Stock!D{LINE_FIRST}:D{LINE_LAST},Products!A2:A1000)=0))'),
          ("Lines where register stock ≠ Tally stock", f'=SUMPRODUCT(ISNUMBER(Stock!M{LINE_FIRST}:M{LINE_LAST})*(Stock!M{LINE_FIRST}:M{LINE_LAST}<>0))'),
          ("Products in the Tally list", "=COUNTA(Products!A2:A1000)"),
          ("Lines at or below their minimum stock", f'=SUMPRODUCT(ISNUMBER(Stock!N{LINE_FIRST}:N{LINE_LAST})*ISNUMBER(Stock!K{LINE_FIRST}:K{LINE_LAST})*(Stock!K{LINE_FIRST}:K{LINE_LAST}<=Stock!N{LINE_FIRST}:N{LINE_LAST}))')]
    for i, (lab, f) in enumerate(st, 9):
        ctl[f"B{i}"], ctl[f"C{i}"] = lab, f
        ctl[f"B{i}"].border = ctl[f"C{i}"].border = BOX
    ctl["B18"] = "Last Tally master import"
    ctl["B19"] = "Last Tally stock import"
    ctl["C18"].number_format = ctl["C19"].number_format = "dd-mm-yyyy hh:mm"
    ctl["A21"] = "Macros (buttons appear here once the macro file is installed — see the Help sheet)"
    ctl["A21"].font = BOLD
    macros = ["ImportTallyMaster — read Tally's master (XML or Excel): add new products, update HSN / GST / unit",
              "ImportTallyStock — read Tally's stock summary (XML or Excel): fills 'Tally stock'",
              "AddProduct — add one product by hand (also adds a register line)",
              "AddMissingProducts — add a register line for every Tally product that has none",
              "UseTallyStockAsOpening — copy 'Tally stock' into 'Opening Stock'",
              "CheckSales — find the first row with a problem",
              "MarkBillsImported — put Yes against every bill you have just imported into Tally",
              "SaleReport — a detailed report of the month so far: pieces, litres and kg (worked out from the pack size in each name), totals, day by day, product by product, every bill",
              "NewMonth — archive the month, carry the stock forward, start the next month",
              "SortSales — put the bill rows in date order"]
    for i, m in enumerate(macros, 22):      # (the buttons start at B33)
        ctl[f"B{i}"] = m
    ctl.column_dimensions["A"].width = 3
    ctl.column_dimensions["B"].width = 74
    ctl.column_dimensions["C"].width = 22
    for c in "BC":
        for r in range(9, 17):
            ctl[f"{c}{r}"].font = FONT

    # ---------------- Help ----------------
    text = [
        "MAKING ENTRIES - EVERY DAY",
        "  1. Go to the Sales sheet, the first empty row under the last bill (the sheet takes up to 1,000 bills a month).",
        "  2. Date  ·  Product (pick it from the drop-down - it is the Tally name)  ·  Qty  ·  Amount the customer paid for the whole row, GST included.",
        "     Remarks (vehicle no.) is optional and goes on the bill as its narration. Leave 'In Tally?' empty.",
        "  3. Look at the grey columns: unit price, taxable value, CGST, SGST, round off and bill total are what Tally will show.",
        "     A row that goes red has a problem - the 'Check' column (far right) says what (wrong name, qty, amount too small ...).",
        "  4. That is all for the register: Stock (Sale, Stock) and Daily Report fill themselves in. Never type in Daily Report.",
        "  5. Stock came in?  Type the quantity in Stock ▸ Received on that product's line (a damaged / returned piece: a negative number).",
        "  6. When you want the bills in Tally: upload this file on the website (Fleet ▸ Tally ▸ Lube bills, give the next LUBE number), import the",
        "     XML in Tally, then run MarkBillsImported - the bills get Yes and are skipped next time.",
        "  7. A bill to a party that needs an e-invoice is made in Tally itself. Still enter it here (so the stock is right) with Yes in 'In Tally?'",
        "     and the party and LUBE number in Remarks - the website skips it.",
        "  8. Any time: run SaleReport for the detailed month-to-date report (sheet 'Sale Report'). At the month end: SaleReport, then NewMonth.",
        "",
        "HOW THIS REGISTER WORKS",
        "",
        "1. Sales — one row per cash bill: Date, Product (drop-down of Tally names), Qty, Amount the customer pays (GST included).",
        "   The grey columns show the bill as Tally will make it. Upload this file on the website (Fleet → Tally → Lube bills) to get the",
        "   Sales invoices as XML, import that in Tally, then put Yes in 'In Tally?' (macro MarkBillsImported does it for all pending rows).",
        "2. Stock — your register lines. Column D is the Tally product each line stands for: YOU choose it (drop-down). Yellow = not chosen yet,",
        "   red = two lines share a Tally product. Sale comes from the Sales sheet for that Tally product; 'Tally stock' comes from Tally.",
        "3. Daily Report — day-by-day quantities, filled in from Sales. Summary — the month's totals, top sellers and a chart.",
        "4. Products — the Tally stock items (name, unit, HSN, GST). The macros keep it up to date; typing a new row also works.",
        "",
        "MACROS (the file 'LubeRegister.bas')",
        "  Excel: save this file as 'Excel Macro-Enabled Workbook (.xlsm)', press Alt+F11 (Mac: Tools ▸ Macro ▸ Visual Basic Editor),",
        "  File ▸ Import File… ▸ choose LubeRegister.bas, close the editor, then run 'Setup' once (Alt+F8 / Tools ▸ Macro ▸ Macros).",
        "  Setup puts the buttons on the Control sheet. After that, open the .xlsm and click 'Enable Macros'.",
        "",
        "GETTING TALLY'S DATA IN",
        "  Master:  Tally ▸ Gateway ▸ Export ▸ Masters ▸ choose Stock Items (or All Masters) ▸ format XML (or Excel) → run ImportTallyMaster.",
        "  Stock:   Tally ▸ Display More Reports ▸ Stock Summary ▸ set the date ▸ Export (Excel or XML) → run ImportTallyStock.",
        "",
        "NEW PRODUCT: add it in Tally, export the master, run ImportTallyMaster — it appears in every drop-down and gets a register line.",
        "NEW MONTH: run NewMonth. It keeps a backup copy, archives the month on History, makes the closing stock the new opening stock",
        "  (or Tally's stock, if you say so), clears 'Received' and the bills already imported, and moves to the next month.",
    ]
    for i, t in enumerate(text, 1):
        helps[f"A{i}"] = t
        if t.isupper() or t.startswith(("HOW", "MACROS", "GETTING", "MAKING")):
            helps[f"A{i}"].font = BOLD
    helps.column_dimensions["A"].width = 150

    # tab colours / first view
    for ws, colr in ((ctl, "1F4E78"), (sales, "C55A11"), (daily, "548235"), (stock, "548235"), (prods, "7F7F7F"),
                     (summ, "1F4E78"), (hist, "7F7F7F"), (helps, "7F7F7F")):
        ws.sheet_properties.tabColor = colr
    wb.active = wb.sheetnames.index("Sales")
    wb.save(out)
    return {"lines": len(lines), "month": month, "sales_rows": len(rows),
            "unmapped": [f"{ln['prod']} {ln['pack']}" for ln in lines if not ln["tally"]],
            "opening": sum(ln["opening"] for ln in lines)}


# December 2026 as entered in Tally by hand: Sales vouchers LUBE/127–140 (Transactions export to 25 Dec).
# Amounts are the bill totals incl. GST; all are already in Tally, so they are marked Yes.
DEC_2026 = [
    (dt.date(2026, 12, 1), 'Break Fluid DOT 4 - 1/4Ltr', 1, 119, '', "Yes"),
    (dt.date(2026, 12, 2), 'ADON D 100ML BOTTLE', 1, 185, 'OD23U8210', "Yes"),
    (dt.date(2026, 12, 5), 'Honda Josh 10W30- 0.9L', 1, 340, '', "Yes"),
    (dt.date(2026, 12, 6), 'MP3 Grease - 1KG', 6, 2700, 'Shree Motors (LUBE/130)', "Yes"),
    (dt.date(2026, 12, 8), 'IOC CLEAR BLUE - 20 Ltr NPL', 1, 1780, 'Swagat Sundar Mohanty (LUBE/131)', "Yes"),
    (dt.date(2026, 12, 8), 'Pride NXT CK4 15W40- 3Ltr', 1, 1260, '', "Yes"),
    (dt.date(2026, 12, 13), 'Kool Plus- 1Ltr', 3, 1110, '', "Yes"),
    (dt.date(2026, 12, 18), 'IOC CLEAR BLUE - 20 Ltr NPL', 5, 8900, 'Pioneer Pultru Tech Engineering Private Limited (LUBE/134)', "Yes"),
    (dt.date(2026, 12, 18), 'IOC CLEAR BLUE - 20 Ltr NPL', 1, 1780, '', "Yes"),
    (dt.date(2026, 12, 18), 'Break Fluid DOT 4 - 1/4Ltr', 1, 119, '', "Yes"),
    (dt.date(2026, 12, 19), 'IOCL CLEAR BLUE- 20Ltr', 2, 2600, 'OD23U8210', "Yes"),
    (dt.date(2026, 12, 20), 'Pride XL 15W40- 1Ltr', 1, 496, 'OR15R5510', "Yes"),
    (dt.date(2026, 12, 23), 'Pride NXT CK4 15W40- 3Ltr', 1, 1260, 'OR15R1110', "Yes"),
    (dt.date(2026, 12, 24), 'IOC CLEAR BLUE - 20 Ltr NPL', 1, 1780, '', "Yes"),
]




def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--from", dest="old")
    ap.add_argument("--blank", action="store_true")
    ap.add_argument("--stock", help="Tally Stock Summary export (XML)")
    ap.add_argument("--stock-date", default="2026-12-25", help="the date that Stock Summary is as at")
    ap.add_argument("--december", action="store_true", help="fill the Sales sheet with the December bills already in Tally")
    a = ap.parse_args(argv)
    info = build(a.out, a.old, a.blank, month=dt.date(2026, 12, 1) if a.december else None,
                 sold=DEC_2026 if a.december else None,
                 stock=read_stock_summary(a.stock) if a.stock else None,
                 stock_date=dt.date.fromisoformat(a.stock_date) if a.stock else None)
    print(info)


if __name__ == "__main__":
    main()
