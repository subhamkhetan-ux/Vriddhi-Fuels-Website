"""Build the lube stock register workbook (a developer tool, not part of the app).

    python3 -m fleet_tally._build_lube_register --out Lube_Stock_Register.xlsx \
        [--from OLD_REGISTER.xlsx]   # carries its opening stock + this month's sales over
    python3 -m fleet_tally._build_lube_register --out fleet_tally/samples/lube_register.xlsx --blank

Sheets: **Sales** (the only sheet you type in: one row per cash bill — date, Tally
product, quantity, amount with GST), **Daily Report** and **Stock** (the familiar
register, now filled in from Sales by formulas) and **Products** (the Tally stock
items — names, HSN, GST — that the Product drop-down and the GST columns use).
The columns next to the amount show the bill as Tally will make it (taxable value,
CGST, SGST, round off, total) using the same rules as ``lube.amounts``.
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


def read_old(path: str, items: list[dict]):
    """The old register -> ``(order, opening, sales)``: the Tally names in the old row
    order, the opening stock per name, and this month's sales as
    ``[(date, tally name, qty)]`` (the day-by-day cells of the Daily Report)."""
    wb = openpyxl.load_workbook(path, data_only=False)
    ds, st = wb["Daily Report"], wb["Stock"]
    title = str(ds["A1"].value or "")
    months = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST",
              "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"]
    m = re.search(r"(" + "|".join(months) + r")\s+(\d{4})", title.upper())
    month = dt.date(int(m.group(2)), months.index(m.group(1)) + 1, 1) if m else None
    order, opening, sales, skipped = [], {}, [], []
    for r in range(3, st.max_row + 1):
        prod, pack, op = st.cell(r, 2).value, st.cell(r, 3).value, st.cell(r, 4).value
        if prod is None:
            continue
        name = _OLD.get((_norm(prod), _pack(pack)))
        if name is None:
            skipped.append((prod, pack, op))
            continue
        if name not in order:
            order.append(name)
        opening[name] = opening.get(name, 0) + (op or 0)
    for r in range(3, ds.max_row + 1):
        prod, pack = ds.cell(r, 1).value, ds.cell(r, 2).value
        if not pack or _norm(prod) == "PRODUCT":
            continue
        name = _OLD.get((_norm(prod), _pack(pack)))
        for d in range(1, 32):
            v = ds.cell(r, 2 + d).value
            if v and name and month:
                sales.append((month.replace(day=d), name, v))
            elif v:
                skipped.append((prod, pack, v))
    return order, opening, sales, month, skipped


def build(out: str, old: str | None = None, blank: bool = False,
          month: dt.date | None = None, sold: list[tuple] | None = None) -> dict:
    """Write the register. ``sold`` = rows for the Sales sheet:
    ``(date, tally name, qty, amount, remarks, in_tally)``."""
    items = L.shipped_items()
    by_name = {i["name"]: i for i in items}
    order, opening, old_sales, old_month, skipped = ([], {}, [], None, [])
    if old and not blank:
        order, opening, old_sales, old_month, skipped = read_old(old, items)
    order += [i["name"] for i in items if i["name"] not in order]
    month = month or old_month or dt.date.today().replace(day=1)

    wb = openpyxl.Workbook()
    sales = wb.active
    sales.title = "Sales"
    daily = wb.create_sheet("Daily Report")
    stock = wb.create_sheet("Stock")
    prods = wb.create_sheet("Products")

    # ---------------- Products ----------------
    for j, h in enumerate(["Tally stock item", "Unit", "HSN", "GST %"], 1):
        c = prods.cell(1, j, h)
        c.font, c.fill, c.border = BOLD, HEAD, BOX
    for i, it in enumerate(items, 2):
        for j, v in enumerate([it["name"], it["unit"], it["hsn"], it["gst"]], 1):
            c = prods.cell(i, j, v)
            c.font, c.border = FONT, BOX
    n_items = len(items)
    prods.column_dimensions["A"].width = 44
    prods.column_dimensions["B"].width = 7
    prods.column_dimensions["C"].width = 12
    prods.column_dimensions["D"].width = 8
    prods.freeze_panes = "A2"
    prods["F1"] = "These are the stock items in the Lubricant group of your Tally. The Product drop-down on the Sales sheet and the GST columns read this list — type names exactly as they appear here."
    prods["F1"].alignment = Alignment(wrap_text=True, vertical="top")
    prods.column_dimensions["F"].width = 55
    plist = f"Products!$A$2:$A${n_items + 1}"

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
    sales["E2"] = f'=COUNTIFS(B{FIRST}:B{LAST},"<>",F{FIRST}:F{LAST},"<>Yes")'
    sales["F2"] = "Total ₹:"
    sales["F2"].font = BOLD
    sales["G2"] = f'=SUMIFS(L{FIRST}:L{LAST},B{FIRST}:B{LAST},"<>",F{FIRST}:F{LAST},"<>Yes")'
    sales["G2"].number_format = "#,##0.00"
    sales["A3"] = ("Type the Date, Product (pick from the list), Qty and the Amount the customer pays for that row "
                   "(GST included). Grey columns are worked out for you, the way Tally will. After you import a "
                   "bill, put Yes in 'In Tally?'.")
    sales["A3"].alignment = Alignment(wrap_text=True, vertical="top")
    sales.merge_cells("A3:L3")
    sales.row_dimensions[3].height = 32
    heads = ["Date", "Product (Tally name)", "Qty", "Amount ₹ (whole row, incl. GST)", "Remarks (vehicle no.)",
             "In Tally?", "Unit price incl. GST", "Taxable value", "CGST", "SGST", "Round off", "Bill total",
             "GST %", "rate", "taxable (a)", "total (a)"]
    for j, h in enumerate(heads, 1):
        c = sales.cell(4, j, h)
        c.font, c.border = BOLD, BOX
        c.fill = HEAD if j <= 6 else CALC
        c.alignment = Alignment(wrap_text=True, horizontal="center", vertical="center")
    sales.row_dimensions[4].height = 44
    for r in range(FIRST, LAST + 1):
        for j in range(1, 13):
            c = sales.cell(r, j)
            c.border, c.font = BOX, FONT
            c.fill = INPUT if j <= 6 else CALC
        sales.cell(r, 1).number_format = "dd-mm-yyyy"
        for j in (4, 7, 8, 9, 10, 11, 12):
            sales.cell(r, j).number_format = "#,##0.00"
        has = f'OR($B{r}="",$C{r}="",$D{r}="")'
        # M: GST % from the product list; N: unit price without GST the way Tally keeps it
        # (3 decimals, a 5 in the 3rd rounds DOWN); O: taxable value from that; P: the bill it makes.
        sales[f"M{r}"] = f'=IF($B{r}="","",IFERROR(VLOOKUP($B{r},Products!$A$2:$D${n_items + 1},4,FALSE),""))'
        sales[f"N{r}"] = (f'=IF(OR({has},$M{r}=""),"",TRUNC($D{r}/$C{r}/(1+$M{r}/100),2)'
                          f'+IF(MOD(ROUND(TRUNC($D{r}/$C{r}/(1+$M{r}/100),3)*1000,0),10)>5,0.01,0))')
        sales[f"O{r}"] = f'=IF($N{r}="","",ROUND($C{r}*$N{r},2))'
        sales[f"P{r}"] = (f'=IF($O{r}="","",ROUND($O{r}+2*ROUND($O{r}*$M{r}/200,2),2))')
        # H: taxable value — that one, unless it would leave more than 5 paise of round off or
        # miss the amount (an odd unit price, a big pack count): then the whole amount ÷ (1 + GST)
        sales[f"G{r}"] = f'=IF(OR({has}),"",ROUND($D{r}/$C{r},2))'
        sales[f"H{r}"] = (f'=IF($O{r}="","",IF(AND(ROUND($P{r},0)=ROUND($D{r},0),ROUND(ABS(ROUND($P{r},0)-$P{r}),2)<=0.05),'
                          f'$O{r},ROUND($D{r}/(1+$M{r}/100),2)))')
        sales[f"I{r}"] = f'=IF($H{r}="","",ROUND($H{r}*$M{r}/200,2))'
        sales[f"J{r}"] = f'=IF($H{r}="","",ROUND($H{r}*$M{r}/200,2))'
        sales[f"L{r}"] = f'=IF($H{r}="","",ROUND($H{r}+$I{r}+$J{r},0))'
        sales[f"K{r}"] = f'=IF($H{r}="","",ROUND($L{r}-($H{r}+$I{r}+$J{r}),2))'
    for j, w in enumerate([14, 40, 6, 17, 34, 9, 12, 12, 10, 10, 9, 12, 7, 7, 10, 10], 1):
        sales.column_dimensions[col(j)].width = w
    for c in "MNOP":
        sales.column_dimensions[c].hidden = True
    sales.freeze_panes = "A5"
    dv = DataValidation(type="list", formula1=f"={plist}", allow_blank=True, showErrorMessage=True,
                        errorStyle="warning", errorTitle="Not a Tally stock item",
                        error="This name is not in the Products sheet — the website will refuse it. Keep it anyway?")
    dv.add(f"B{FIRST}:B{LAST}")
    dd = DataValidation(type="date", operator="greaterThan", formula1="36526", allow_blank=True,
                        showErrorMessage=True, errorTitle="Date", error="Type a date, e.g. 08-12-2026")
    dd.add(f"A{FIRST}:A{LAST}")
    dq = DataValidation(type="decimal", operator="greaterThan", formula1="0", allow_blank=True,
                        showErrorMessage=True, errorTitle="Qty / Amount", error="Enter a number more than zero")
    dq.add(f"C{FIRST}:D{LAST}")
    dy = DataValidation(type="list", formula1='"Yes"', allow_blank=True)
    dy.add(f"F{FIRST}:F{LAST}")
    for v in (dv, dd, dq, dy):
        sales.add_data_validation(v)
    red = PatternFill("solid", bgColor="F8CBAD")
    sales.conditional_formatting.add(
        f"B{FIRST}:B{LAST}", FormulaRule(formula=[f'AND($B{FIRST}<>"",COUNTIF({plist},$B{FIRST})=0)'], fill=red))
    sales.conditional_formatting.add(
        f"A{FIRST}:L{LAST}", FormulaRule(formula=[f'$F{FIRST}="Yes"'], font=Font(color="808080", italic=True)))
    # the Excel preview and the website agree unless the amount has paise
    sales.conditional_formatting.add(
        f"L{FIRST}:L{LAST}", FormulaRule(formula=[f'AND($L{FIRST}<>"",$L{FIRST}<>ROUND($D{FIRST},0))'], fill=red))

    rows = [(d, n, q, None, "", "") for d, n, q in old_sales] if sold is None else sold
    if blank:
        rows = []
    for r, (d, n, q, amt, remarks, done) in enumerate(rows, FIRST):
        sales.cell(r, 1, d)
        sales.cell(r, 2, n)
        sales.cell(r, 3, q)
        if amt is not None:
            sales.cell(r, 4, amt)
        sales.cell(r, 5, remarks or None)
        sales.cell(r, 6, done or None)

    # ---------------- Daily Report ----------------
    n_prod = len(order)
    last_row = 2 + n_prod
    daily.merge_cells("A1:AG1")
    daily["A1"] = '="DAILY MOBIL OIL SALE REPORT - "&UPPER(TEXT(Sales!$B$2,"MMMM YYYY"))'
    daily["A1"].font = Font(bold=True, size=13)
    daily["A1"].alignment = Alignment(horizontal="center")
    for j, h in enumerate(["PRODUCT", "UNIT"] + list(range(1, 32)) + ["TOTAL"], 1):
        c = daily.cell(2, j, h)
        c.font, c.fill, c.border = BOLD, HEAD, BOX
        c.alignment = Alignment(horizontal="center")
    for i, name in enumerate(order):
        r = 3 + i
        daily.cell(r, 1, name)
        daily.cell(r, 2, by_name[name]["unit"])
        for d in range(1, 32):
            cl = col(2 + d)
            daily[f"{cl}{r}"] = (
                f'=IF({cl}$2>DAY(EOMONTH(Sales!$B$2,0)),"",SUMIFS(Sales!$C${FIRST}:$C${LAST},'
                f'Sales!$B${FIRST}:$B${LAST},$A{r},Sales!$A${FIRST}:$A${LAST},'
                f'DATE(YEAR(Sales!$B$2),MONTH(Sales!$B$2),{cl}$2)))')
            daily[f"{cl}{r}"].number_format = "0;-0;;@"
        daily[f"AH{r}"] = f"=SUM(C{r}:AG{r})"
        for j in range(1, 35):
            daily.cell(r, j).border, daily.cell(r, j).font = BOX, FONT
    daily.column_dimensions["A"].width = 38
    daily.column_dimensions["B"].width = 6
    for d in range(1, 32):
        daily.column_dimensions[col(2 + d)].width = 4.2
    daily.column_dimensions["AH"].width = 8
    daily.freeze_panes = "C3"

    # ---------------- Stock ----------------
    stock.merge_cells("A1:G1")
    stock["A1"] = '="LUBE OIL STOCK - "&UPPER(TEXT(Sales!$B$2,"MMMM YYYY"))'
    stock["A1"].font = Font(bold=True, size=13)
    stock["A1"].alignment = Alignment(horizontal="center")
    for j, h in enumerate(["S.No.", "PRODUCT", "UNIT", "Opening Stock", "Received", "Sale", "Stock"], 1):
        c = stock.cell(2, j, h)
        c.font, c.fill, c.border = BOLD, HEAD, BOX
        c.alignment = Alignment(horizontal="center", wrap_text=True)
    for i, name in enumerate(order):
        r = 3 + i
        stock.cell(r, 1, i + 1)
        stock.cell(r, 2, name)
        stock.cell(r, 3, by_name[name]["unit"])
        stock.cell(r, 4, 0 if blank else opening.get(name, 0)).fill = INPUT
        stock.cell(r, 5).fill = INPUT
        stock.cell(r, 6, f"='Daily Report'!AH{r}")
        stock.cell(r, 7, f"=D{r}+E{r}-F{r}")
        for j in range(1, 8):
            stock.cell(r, j).border, stock.cell(r, j).font = BOX, FONT
    for c, w in zip("ABCDEFG", [6, 44, 6, 10, 10, 8, 8]):
        stock.column_dimensions[c].width = w
    stock.freeze_panes = "C3"
    stock.conditional_formatting.add(
        f"G3:G{last_row}", FormulaRule(formula=["$G3<0"], font=Font(color="C00000", bold=True)))
    wb.save(out)
    return {"products": n_prod, "month": month, "skipped_from_old": skipped,
            "opening": sum(opening.values()), "sales_rows": len(rows)}


# What the old register's December days held, with the bills as they are in Tally
# (LUBE/127–132). Amounts are the bill totals; all of these are already imported.
DEC_2026 = [
    (dt.date(2026, 12, 1), "Break Fluid DOT 4 - 1/4Ltr", 1, 119, "", "Yes"),
    (dt.date(2026, 12, 2), "ADON D 100ML BOTTLE", 1, 185, "OD23U8210", "Yes"),
    (dt.date(2026, 12, 5), "Honda Josh 10W30- 0.9L", 1, 340, "", "Yes"),
    (dt.date(2026, 12, 6), "MP3 Grease - 1KG", 6, 2700, "Shree Motors (credit bill, LUBE/130)", "Yes"),
    (dt.date(2026, 12, 8), "IOC CLEAR BLUE - 20 Ltr NPL", 1, 1780, "Swagat Sundar Mohanty (LUBE/131)", "Yes"),
    (dt.date(2026, 12, 8), "Pride NXT CK4 15W40- 3Ltr", 1, 1260, "", "Yes"),
]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--from", dest="old")
    ap.add_argument("--blank", action="store_true")
    ap.add_argument("--december", action="store_true", help="fill the Sales sheet with the December bills already in Tally")
    a = ap.parse_args(argv)
    info = build(a.out, a.old, a.blank, sold=DEC_2026 if a.december else None)
    print(info)


if __name__ == "__main__":
    main()
