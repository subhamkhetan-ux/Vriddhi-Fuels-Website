"""Tally XML protocol. All accounting amounts use Decimal, never float."""
import copy
import datetime as dt
import html
import re
import time
import xml.etree.ElementTree as ET
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from html.parser import HTMLParser

from defusedxml import ElementTree as SafeET

from .transport import ConnectionProblem

SERIES = {
    "hsd": ("HSD CREDIT", "High Speed Diesel", "SALE (HSD)"),
    "ms": ("MS CREDIT", "Motor Spirit", "SALE (MS)"),
    "xg": ("XG CREDIT", "XtraGreen Diesel", "SALE (HSD)"),
}
# Only the app's own fuel vouchers are watched. Masters and history arrive through
# the web app's "Import from Tally" files, exactly as before the bridge.
KINDS = ("Voucher",)
FUEL_FILTER = "(" + " OR ".join('$VoucherTypeName = "%s"' % s[0] for s in SERIES.values()) + ")"
META = ("GUID", "MasterID", "AlterID", "VoucherNumber", "VoucherTypeName", "Date", "IsCancelled", "IsOptional")
REPORTS = {"daybook": "Day Book", "ledger": "Ledger Vouchers", "trial_balance": "Trial Balance",
           "balance_sheet": "Balance Sheet", "profit_loss": "Profit and Loss", "receivables": "Bills Receivable",
           "payables": "Bills Payable", "stock": "Stock Summary", "cash_bank": "Cash/Bank Summary"}


# How a date is asked for. A Day Book sets its own period to the date Tally itself is on, so on the office's
# Tally the dates sent with the request (the first three ways) are ignored, however they are written.
# settle_dates() finds the quickest of these that returns vouchers of any date. (name, how, date form):
#   sent  the request's SVFROMDATE/SVTODATE      child  the Day Book's vouchers taken from that date
#   set   the period set inside the Day Book     date   the voucher collection of that date, with its lines
#   year  the voucher collection of the whole year, with its lines: always slow, the last resort
WAYS = (("marked dates", "sent", "digits"), ("marked dates in words", "sent", "words"), ("plain dates", "sent", "plain"),
        ("the Day Book of a date", "child", "words"), ("the Day Book of a date in digits", "child", "digits"),
        ("a Day Book period", "set", "words"), ("a Day Book period in digits", "set", "digits"),
        ("the vouchers of a date", "date", "words"), ("the vouchers of a date in digits", "date", "digits"),
        ("the vouchers of the year", "year", "digits"))
QUICK = 1.0  # a way that takes longer than this (seconds) is used only if no other is quicker
LINES = ("AllLedgerEntries.*", "AllLedgerEntries.BillAllocations.*", "LedgerEntries.*", "LedgerEntries.BillAllocations.*",
         "AllInventoryEntries.*", "AllInventoryEntries.BatchAllocations.*", "AllInventoryEntries.AccountingAllocations.*")
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


def in_words(day):
    return f"{day.day}-{MONTHS[day.month - 1]}-{day.year}"


def days_between(start, end):
    return [start + dt.timedelta(days=n) for n in range((end - start).days + 1)]


class TallyProblem(RuntimeError):
    pass


class Rejected(TallyProblem):
    """Tally answered with an explicit refusal (LINEERROR, ERRORS > 0): it applied nothing."""


class NotSent(TallyProblem):
    """A posting stopped before anything was sent to Tally (company closed, Tally gone)."""


class CompanyNotOpen(TallyProblem):
    """Tally answers, but the paired company is not loaded (Select Company, or another company)."""


class NotReadYet(TallyProblem):
    """Tally lists the invoice but its Day Book did not return it yet (Tally busy just after a
    posting, or the invoice being saved). Nothing is wrong: the job is checked again later."""


def decimal(value):
    s = str(value).strip().replace(",", "")
    m = re.match(r"^(-?\d+(?:\.\d+)?)", s)
    if not m:
        raise TallyProblem("Tally returned an invalid accounting amount")
    return Decimal(m[1])


def amount(value, places=2):
    return format(Decimal(str(value)).quantize(Decimal(10) ** -places, rounding=ROUND_HALF_UP), f".{places}f")


def parse(raw):
    if isinstance(raw, bytes):
        raw = raw.decode("utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig")
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", raw, re.I):
        raise TallyProblem("Unsafe XML response")
    def clean_ref(m):
        n = int(m[1], 16) if m[1] else int(m[2])
        return m[0] if n in (9, 10, 13) or 32 <= n <= 0x10ffff and not 0xd800 <= n <= 0xdfff else ""
    raw = re.sub(r"&#(?:x([0-9a-f]+)|(\d+));", clean_ref, raw, flags=re.I)
    raw = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", raw)
    raw = re.sub(r"<\?xml[^>]*\?>", "", raw).strip()
    try:
        root = SafeET.fromstring('<ROOT xmlns:UDF="TallyUDF">' + raw + '</ROOT>')
    except Exception:
        raise TallyProblem("Incomplete or invalid Tally XML; no sync checkpoint was advanced") from None
    if root.find(".//LINEERROR") is not None or root.findtext(".//HEADER/STATUS") == "0":
        # Tally's own words ("Ledger 'X' does not exist!") are the useful part of a rejection.
        reason = " ".join(e.text.strip() for e in root.iter("LINEERROR") if e.text and e.text.strip())[:300]
        raise Rejected("Tally rejected the request" + (": " + reason if reason else "; check company access and report availability"))
    return root


def tag(parent, name, value, **attrs):
    node = ET.SubElement(parent, name, attrs)
    node.text = str(value)
    return node


def text(node, name, default=""):
    return (node.findtext(name) or default).strip()


def yes(value):
    return str(value).lower() in ("yes", "true", "1")


def export_request(company, kind, methods="*", formula=None, since=None, fetch=(), of=None):
    if kind not in KINDS + ("Company", "Ledger", "StockItem", "VoucherType"):
        raise ValueError("Unknown Tally collection")
    e = ET.Element("ENVELOPE")
    h = ET.SubElement(e, "HEADER")
    for k, v in (("VERSION", 1), ("TALLYREQUEST", "Export"), ("TYPE", "Collection"), ("ID", "VFBridge")):
        tag(h, k, v)
    desc = ET.SubElement(ET.SubElement(e, "BODY"), "DESC")
    sv = ET.SubElement(desc, "STATICVARIABLES")
    tag(sv, "SVEXPORTFORMAT", "$$SysName:XML")
    if company:
        tag(sv, "SVCURRENTCOMPANY", company)
    # From `since` (else the whole book), independent of the period selected in the UI.
    tag(sv, "SVFROMDATE", since.strftime("%Y%m%d") if since else "19000101")
    tag(sv, "SVTODATE", "20991231")
    msg = ET.SubElement(ET.SubElement(desc, "TDL"), "TDLMESSAGE")
    col = ET.SubElement(msg, "COLLECTION", NAME="VFBridge", ISMODIFY="No")
    tag(col, "TYPE", kind)
    # One method per tag: the documented form, and an unknown method cannot hide the others.
    for method in ([methods] if isinstance(methods, str) else methods):
        tag(col, "NATIVEMETHOD", method)
    for lines in fetch:
        tag(col, "FETCH", lines)
    if of:
        tag(col, "CHILDOF", of)
    if formula:
        tag(col, "FILTERS", "VFBridgeFilter")
        tag(msg, "SYSTEM", formula, TYPE="Formulae", NAME="VFBridgeFilter")
    return ET.tostring(e, encoding="unicode")


def literal(value):
    """A TDL string literal. Tally formulae cannot escape a double quote."""
    value = str(value)
    if not value or '"' in value or re.search(r"[\x00-\x1f]", value) or len(value) > 250:
        raise TallyProblem("This name cannot be looked up safely in Tally: " + value[:60])
    return '"' + value + '"'


def describe(node):
    number = text(node, "VOUCHERNUMBER")
    kind = text(node, "VOUCHERTYPENAME", node.get("VCHTYPE", ""))
    if number:
        return (kind + " #" + number).strip()
    return node.get("NAME") or text(node, "NAME") or node.tag.title()


def identity(node):
    def number(name):
        raw = re.sub(r"[\s,]", "", text(node, name))
        return int(raw) if re.fullmatch(r"-?[0-9]+", raw) else 0
    guid, master, alter = text(node, "GUID"), number("MASTERID"), number("ALTERID")
    missing = [k for k, ok in (("GUID", guid), ("MasterID", master > 0), ("AlterID", alter > 0)) if not ok]
    if missing:
        raise TallyProblem("Tally did not supply " + ", ".join(missing) + " for " + describe(node)
                           + ". Sync is paused; open this voucher once in Tally Prime and save it.")
    return guid, master, alter


def business_equal(a, b):
    if not a or not b:
        return False
    for k in ("series", "number", "date"):
        if str(a.get(k, "")) != str(b.get(k, "")):
            return False
    # Tally stores its ledger's own spelling; names are case-insensitive there.
    if str(a.get("party", "")).casefold() != str(b.get("party", "")).casefold():
        return False
    # Some Tally releases leave UDFs out of collection exports; a blank read is not a different vehicle.
    if a.get("vehicle") and b.get("vehicle") and a["vehicle"] != b["vehicle"]:
        return False
    try:
        return all(Decimal(str(a[k])) == Decimal(str(b[k])) for k in ("qty", "rate", "item_amt", "party_amt", "roff"))
    except (KeyError, InvalidOperation):
        return False


def filled(node, name):
    """Real list entries; Tally exports empty placeholders such as <BILLALLOCATIONS.LIST>  </...>."""
    return [e for e in node.findall(name) if len(e) or (e.text or "").strip()]


def entries(v, *names):
    # Invoice exports use LEDGERENTRIES/ALLINVENTORYENTRIES, accounting views the ALL* lists.
    # Some releases emit both copies of the same entries, so read the first filled one.
    return next((found for name in names if (found := filled(v, name))), [])


def lacking(held, v):
    """Names of the fields a stored copy of this voucher holds and `v` does not."""
    if not held:
        return []
    def fields(node, path=""):
        for e in node:
            name = path + e.tag.split("}")[-1]
            if len(e):
                yield from fields(e, name + "/")
            elif (e.text or "").strip():
                yield name, e.text.strip()
    mine = set(fields(v))
    return sorted({name for name, value in fields(parse(held).find("VOUCHER")) if (name, value) not in mine})


def read_held(held):
    """The fuel fields of a stored copy, read as they would be from Tally."""
    return read_fuel(parse(held["xml"]).find("VOUCHER"))[0] if held.get("xml") else held.get("app_voucher")


def complete(v):
    """A voucher with its ledger lines (a cancelled one has none), not just its header."""
    return yes(text(v, "ISCANCELLED")) or bool(entries(v, "LEDGERENTRIES.LIST", "ALLLEDGERENTRIES.LIST"))


def series_of(v):
    vt = text(v, "VOUCHERTYPENAME", v.get("VCHTYPE", ""))
    return next((k for k, s in SERIES.items() if s[0] == vt), None)


# Tally names are case-insensitive; offices name the round-off ledger R/off, Round Off, Rounding Off...
ROUND_OFF = re.compile(r"\bround|^\s*r\s*/?\s*off\b", re.I)


def same_name(a, b):
    return " ".join(str(a).split()).casefold() == " ".join(str(b).split()).casefold()


def read_fuel(v):
    """(fuel fields, None) for an HSD/MS/XG CREDIT voucher the app can show, else (None, why not).
    The reason is shown in the web app, so an edit made in Tally that the app cannot hold is explained.
    Cancelled, optional and other vouchers give (None, None)."""
    sk = series_of(v)
    if sk is None or yes(text(v, "ISCANCELLED")) or yes(text(v, "ISOPTIONAL")) or yes(text(v, "ISDELETED")):
        return None, None
    item_name = SERIES[sk][1]
    inv = entries(v, "ALLINVENTORYENTRIES.LIST", "INVENTORYENTRIES.LIST")
    led = entries(v, "LEDGERENTRIES.LIST", "ALLLEDGERENTRIES.LIST")
    if not inv:
        # Saved in Accounting Voucher View: the stock line sits inside the sales ledger's entry.
        carriers = [e for e in led if filled(e, "INVENTORYALLOCATIONS.LIST")]
        inv = [i for e in carriers for i in filled(e, "INVENTORYALLOCATIONS.LIST")]
        led = [e for e in led if not filled(e, "INVENTORYALLOCATIONS.LIST")]
    if len(inv) != 1:
        return None, (f"Tally shows {len(inv)} stock lines; the app holds one {item_name} line" if inv
                      else "Tally shows no stock line for " + item_name)
    if not same_name(text(inv[0], "STOCKITEMNAME"), item_name):
        return None, "Stock item is " + (text(inv[0], "STOCKITEMNAME") or "blank") + ", not " + item_name
    party = text(v, "PARTYLEDGERNAME")
    if not party:
        marked = [e for e in led if yes(text(e, "ISPARTYLEDGER"))]
        party = text(marked[0], "LEDGERNAME") if len(marked) == 1 else ""
    party_entries = [e for e in led if same_name(text(e, "LEDGERNAME"), party)] if party else []
    if len(party_entries) != 1:
        return None, ("The customer ledger appears " + str(len(party_entries)) + " times" if party_entries
                      else "No customer ledger line on the voucher")
    others = [text(e, "LEDGERNAME") for e in led if e is not party_entries[0] and not ROUND_OFF.search(text(e, "LEDGERNAME"))]
    if others:
        return None, "Extra ledger in Tally: " + ", ".join(dict.fromkeys(others))[:120] + " (the app holds customer, fuel and round-off only)"
    try:
        qty = decimal(text(inv[0], "BILLEDQTY") or text(inv[0], "ACTUALQTY"))
        item = abs(decimal(text(inv[0], "AMOUNT")))
        total = -decimal(text(party_entries[0], "AMOUNT"))
        roff = sum((decimal(text(e, "AMOUNT")) for e in led if e is not party_entries[0]), Decimal(0))
    except (TallyProblem, InvalidOperation):
        return None, "Tally gave an unreadable quantity or amount"
    if qty <= 0:
        return None, "Quantity is zero in Tally"
    try:
        rate = decimal(text(inv[0], "RATE"))
    except (TallyProblem, InvalidOperation):
        rate = item / qty  # a rate Tally leaves blank follows from the amount
    if abs(total - item - roff) > Decimal("0.01"):
        return None, f"Amounts do not add up: customer {amount(total)} vs fuel {amount(item)} + round-off {amount(roff)}"
    try:
        date = dt.datetime.strptime(text(v, "DATE").replace("-", ""), "%Y%m%d").date().isoformat()
    except ValueError:
        return None, "Tally gave no voucher date"
    vehicle = text(v, ".//{TallyUDF}EIVEHNO") or text(v, "BASICSHIPVEHICLENO")
    return dict(series=sk, number=text(v, "VOUCHERNUMBER"), date=date, party=party,
                vehicle=vehicle, qty=amount(qty, 3), rate=amount(rate),
                item_amt=amount(item), party_amt=amount(total), roff=amount(roff)), None


def fuel_voucher(v):
    """The fuel fields the app shows, read from any HSD/MS/XG CREDIT voucher in Tally."""
    return read_fuel(v)[0]


ALLOCATIONS = ("BILLALLOCATIONS.LIST", "COSTCENTREALLOCATIONS.LIST", "BANKALLOCATIONS.LIST", "CATEGORYALLOCATIONS.LIST")


def party_bill(v):
    """The customer's one bill-wise "New Ref" (Tally adds it when the ledger keeps bill-wise
    details), None without one, or False when the voucher holds any other allocation."""
    party = text(v, "PARTYLEDGERNAME")
    bills, other = {}, False
    for e in v.iter():
        for t in ALLOCATIONS:
            for a in filled(e, t):
                # Releases that export both LEDGERENTRIES and ALLLEDGERENTRIES repeat the same bill.
                if (t == "BILLALLOCATIONS.LIST" and same_name(text(e, "LEDGERNAME"), party)
                        and text(a, "BILLTYPE") == "New Ref" and text(a, "NAME")):
                    bills.setdefault(text(a, "NAME"), a)
                else:
                    other = True
    if other or len(bills) > 1:
        return False
    return next(iter(bills.values()), None)


def alterable(v):
    """Altering replaces the ledger and inventory lists, so allow it only when nothing else lives
    there (a customer's bill-wise New Ref is carried over)."""
    sk = series_of(v)
    inv = entries(v, "ALLINVENTORYENTRIES.LIST", "INVENTORYENTRIES.LIST")
    if fuel_voucher(v) is None or len(inv) != 1 or party_bill(v) is False:
        return False
    alloc, batches = filled(inv[0], "ACCOUNTINGALLOCATIONS.LIST"), filled(inv[0], "BATCHALLOCATIONS.LIST")
    return (len(alloc) == 1 and text(alloc[0], "LEDGERNAME") == SERIES[sk][2] and len(batches) == 1
            and text(batches[0], "GODOWNNAME") == "Main Location" and text(batches[0], "BATCHNAME") == "Primary Batch")


def compact(v):
    """A copy without Tally's hundreds of empty fields; every value and list entry is kept."""
    v = copy.deepcopy(v)
    def prune(node):
        for child in list(node):
            prune(child)
            if not len(child) and not (child.text or "").strip() and not child.attrib:
                node.remove(child)
    prune(v)
    return v


def object_data(kind, v):
    guid, master, alter = identity(v)
    if kind != "Voucher":
        raise ValueError("Only vouchers are synchronised")
    data = {"xml": ET.tostring(compact(v), encoding="unicode"), "number": text(v, "VOUCHERNUMBER"),
            "party": text(v, "PARTYLEDGERNAME"), "date": text(v, "DATE"),
            "voucher_type": text(v, "VOUCHERTYPENAME", v.get("VCHTYPE", "")),
            "cancelled": any(yes(text(v, k)) for k in ("ISCANCELLED", "ISOPTIONAL", "ISDELETED")),
            "app_voucher": None}
    data["app_voucher"], why = read_fuel(v)
    if why:
        data["unreadable"] = why
    return dict(kind=kind, guid=guid, master_id=master, alter_id=alter, data=data)


def voucher_date(v):
    try:
        return dt.datetime.strptime(text(v, "DATE").replace("-", ""), "%Y%m%d").date()
    except ValueError:
        raise TallyProblem("Tally did not supply a date for " + describe(v)) from None


def voucher_xml(company, p, existing=None):
    """Accounting structure matches tally/index.html's verified fuel exporter."""
    vt, item, sales = SERIES[p["series"]]
    # A new invoice is created exactly like the verified web XML; Tally assigns its GUID.
    v = ET.Element("VOUCHER", VCHTYPE=vt, ACTION="Alter" if existing is not None else "Create",
                   OBJVIEW="Invoice Voucher View")
    g, party = p.get("gst") or {}, p["party"]
    mailing = g.get("mailing_name") or party  # the ledger's Mailing Name, as Tally's party details show it
    state = g.get("state") or "Odisha"
    fields = {"DATE": p["date"].replace("-", ""), "EFFECTIVEDATE": p["date"].replace("-", ""),
              "GSTREGISTRATIONTYPE": g.get("reg_type") or "Unregistered/Consumer",
              # every invoice made in Tally carries it, "Regular" whatever the GST registration
              "VATDEALERTYPE": g.get("vat_dealer_type") or "Regular", "STATENAME": state,
              "COUNTRYOFRESIDENCE": g.get("country") or "India", "PLACEOFSUPPLY": g.get("place_of_supply") or state,
              "VOUCHERTYPENAME": vt, "VOUCHERNUMBER": p["number"], "PARTYNAME": party,
              "CMPGSTIN": "21AATFV8250A1Z8", "PARTYLEDGERNAME": party, "CMPGSTREGISTRATIONTYPE": "Regular",
              "PARTYMAILINGNAME": mailing, "CONSIGNEEMAILINGNAME": mailing, "CONSIGNEESTATENAME": state,
              "CMPGSTSTATE": "Odisha", "CONSIGNEECOUNTRYNAME": g.get("country") or "India",
              "BASICBASEPARTYNAME": party, "BASICBUYERNAME": party, "PERSISTEDVIEW": "Invoice Voucher View",
              "VCHENTRYMODE": "Item Invoice", "ISINVOICE": "Yes"}
    if g.get("pan"):
        fields.update(BUYERPINNUMBER=g["pan"], CONSIGNEEPINNUMBER=g["pan"])
    # Invoice entry in Tally copies the customer's address, PAN and dealer type from
    # the ledger; an imported voucher has only what it carries, so it carries them.
    address = [str(a).strip() for a in (g.get("address") or []) if str(a or "").strip()]
    for list_tag, line_tag in (("ADDRESS.LIST", "ADDRESS"), ("BASICBUYERADDRESS.LIST", "BASICBUYERADDRESS")):
        if address:
            lst = ET.SubElement(v, list_tag, TYPE="String")
            for line in address:
                tag(lst, line_tag, line)
    for k, val in fields.items():
        tag(v, k, val)
    tag(v, "GSTREGISTRATION", "Odisha Registration", TAXTYPE="GST", TAXREGISTRATION="21AATFV8250A1Z8")
    if g.get("gstin"):
        tag(v, "PARTYGSTIN", g["gstin"])
        tag(v, "CONSIGNEEGSTIN", g["gstin"])
    if g.get("pincode"):
        tag(v, "PARTYPINCODE", g["pincode"])
        tag(v, "CONSIGNEEPINCODE", g["pincode"])
    def ledger(name, value, party_entry=False):
        e = ET.SubElement(v, "LEDGERENTRIES.LIST")
        # Invoice entry keeps the round-off on the sales side ("No") whatever its sign.
        for k, val in (("LEDGERNAME", name), ("ISDEEMEDPOSITIVE", "Yes" if party_entry and Decimal(str(value)) < 0 else "No"),
                       ("ISPARTYLEDGER", "Yes" if party_entry else "No"), ("AMOUNT", amount(value))):
            tag(e, k, val)
        if not party_entry:
            tag(e, "VATEXPAMOUNT", amount(value))  # as Tally's invoice entry fills the round-off line
    ledger(party, -Decimal(str(p["party_amt"])), True)
    if Decimal(str(p["roff"])):
        ledger("R/off", p["roff"])
    inv = ET.SubElement(v, "ALLINVENTORYENTRIES.LIST")
    for k, val in (("STOCKITEMNAME", item), ("ISDEEMEDPOSITIVE", "No"), ("RATE", amount(p["rate"]) + "/LTR"),
                   ("AMOUNT", amount(p["item_amt"])), ("ACTUALQTY", amount(p["qty"], 3) + " LTR"), ("BILLEDQTY", amount(p["qty"], 3) + " LTR")):
        tag(inv, k, val)
    batch = ET.SubElement(inv, "BATCHALLOCATIONS.LIST")
    for k, val in (("GODOWNNAME", "Main Location"), ("BATCHNAME", "Primary Batch"), ("AMOUNT", amount(p["item_amt"])),
                   ("ACTUALQTY", amount(p["qty"], 3) + " LTR"), ("BILLEDQTY", amount(p["qty"], 3) + " LTR")):
        tag(batch, k, val)
    allocation = ET.SubElement(inv, "ACCOUNTINGALLOCATIONS.LIST")
    for k, val in (("LEDGERNAME", sales), ("ISDEEMEDPOSITIVE", "No"), ("AMOUNT", amount(p["item_amt"]))):
        tag(allocation, k, val)
    if p.get("vehicle"):
        udf = ET.SubElement(v, "{TallyUDF}EIVEHNO.LIST", DESC="`EiVehNo`", ISLIST="YES", TYPE="String", INDEX="120")
        tag(udf, "{TallyUDF}EIVEHNO", p["vehicle"], DESC="`EiVehNo`")
    if existing is not None:
        original = copy.deepcopy(existing)
        if not alterable(original):
            raise TallyProblem("This voucher has bill-wise, cost-centre or batch details the fuel editor cannot safely alter. Edit it in Tally Prime.")
        bill = party_bill(original)
        if bill is not None:  # alterable(): never False here
            # The customer's bill reference stays, for the new amount.
            bill = copy.deepcopy(bill)
            for old in bill.findall("AMOUNT"):
                bill.remove(old)
            tag(bill, "AMOUNT", amount(-Decimal(str(p["party_amt"]))))
            v.find("LEDGERENTRIES.LIST").append(bill)
        # Tally's own REMOTEID/VCHKEY/GUID identify the voucher being altered.
        original.set("ACTION", "Alter")
        # The party's details are all replaced, so a changed customer leaves none of the old one's behind.
        replace = {e.tag for e in v} | {"ALLLEDGERENTRIES.LIST", "INVENTORYENTRIES.LIST", "{TallyUDF}EIVEHNO.LIST",
                    "PARTYGSTIN", "CONSIGNEEGSTIN", "PARTYPINCODE", "CONSIGNEEPINCODE", "ADDRESS.LIST",
                    "BASICBUYERADDRESS.LIST", "BUYERPINNUMBER", "CONSIGNEEPINNUMBER"}
        for e in list(original):
            if e.tag in replace:
                original.remove(e)
        original.extend(list(v))
        v = original
    env = ET.Element("ENVELOPE")
    tag(ET.SubElement(env, "HEADER"), "TALLYREQUEST", "Import Data")
    imp = ET.SubElement(ET.SubElement(env, "BODY"), "IMPORTDATA")
    desc = ET.SubElement(imp, "REQUESTDESC")
    tag(desc, "REPORTNAME", "Vouchers")
    tag(ET.SubElement(desc, "STATICVARIABLES"), "SVCURRENTCOMPANY", company)
    ET.SubElement(ET.SubElement(imp, "REQUESTDATA"), "TALLYMESSAGE").append(v)
    return ET.tostring(env, encoding="unicode")


# Tally's own report layout (alignment, bold, indents, rules) is kept, each
# value checked against a strict pattern: never url(), never free text. The
# web app (tally/bridge.js) applies the same allowlist again.
_LENGTH = r"\d{1,3}(?:\.\d{1,2})?(?:px|pt|em|mm)"
_RULE = r"none|0|\d(?:\.\d{1,2})?(?:px|pt) (?:solid|double|dotted|dashed)(?: (?:#[0-9a-f]{3}|#[0-9a-f]{6}|black|gray|grey|silver))?"
REPORT_STYLES = {k: re.compile(r"^(?:" + v + r")$", re.I) for k, v in {
    "text-align": "left|right|center|justify", "font-weight": "bold|bolder|normal|[1-9]00", "font-style": "italic|normal",
    "text-decoration": "underline|none", "padding-left": _LENGTH, "margin-left": _LENGTH, "text-indent": _LENGTH,
    "border-top": _RULE, "border-bottom": _RULE, "white-space": "nowrap|normal", "vertical-align": "top|middle|bottom",
}.items()}
REPORT_ATTRS = {"align": re.compile(r"^(?:left|right|center|justify)$", re.I),
                "valign": re.compile(r"^(?:top|middle|bottom)$", re.I), "width": re.compile(r"^\d{1,4}%?$")}


def safe_style(value):
    out = []
    for decl in (value or "").split(";"):
        name, sep, val = decl.partition(":")
        name, val = name.strip().lower(), " ".join(val.split())
        if sep and name in REPORT_STYLES and REPORT_STYLES[name].match(val):
            out.append(name + ":" + val)
    return ";".join(out)


def class_styles(css):
    """Simple `.name {…}` / `td.name {…}` rules from Tally's <style>, so class-based layout can be inlined."""
    rules = {}
    for selectors, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", css, flags=re.S)):
        style = safe_style(body)
        for sel in selectors.split(","):
            m = re.fullmatch(r"\s*(?:[a-z0-9]+)?\.([\w-]+)\s*", sel, re.I)
            if m and style:
                rules[m.group(1)] = (rules.get(m.group(1), "") + ";" + style).strip(";")
    return rules


class ReportSanitizer(HTMLParser):
    # Keep readable tables only. No links, external images, styles, scripts or handlers.
    allowed = {"table", "thead", "tbody", "tfoot", "tr", "td", "th", "p", "br", "b", "strong", "i", "em", "u",
               "h1", "h2", "h3", "h4", "div", "span", "pre", "hr"}
    blocked = {"script", "style", "iframe", "object", "svg", "math", "form", "head"}

    def __init__(self, classes=None):
        super().__init__(convert_charrefs=True)
        self.out, self.depth, self.classes = [], 0, classes or {}

    def handle_starttag(self, name, attrs):
        if name in self.blocked:
            self.depth += 1
        if self.depth or name not in self.allowed:
            return
        safe, style = "", ""
        for k, v in attrs:
            v = (v or "").strip()
            if k in ("colspan", "rowspan") and v.isdigit() and 1 <= int(v) <= 100:
                safe += f' {k}="{int(v)}"'
            elif k in REPORT_ATTRS and REPORT_ATTRS[k].match(v):
                safe += f' {k}="{v.lower()}"'
            elif k == "class":
                style += ";" + ";".join(self.classes.get(c, "") for c in v.split())
            elif k == "style":
                style += ";" + v
        style = safe_style(style)
        if style:
            safe += f' style="{html.escape(style)}"'
        self.out.append("<" + name + safe + ">")

    def handle_endtag(self, name):
        if name in self.blocked:
            self.depth = max(0, self.depth - 1)
            return
        if not self.depth and name in self.allowed:
            self.out.append("</" + name + ">")

    def handle_data(self, data):
        if not self.depth:
            self.out.append(html.escape(data))


def sanitize_report(raw):
    if isinstance(raw, bytes):
        raw = raw.decode("utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig")
    if re.search(r"<LINEERROR|<STATUS>0|<RESPONSE>", raw, re.I) or not re.search(r"<(html|table)\b", raw, re.I):
        raise TallyProblem("This Tally report did not return HTML. Check its availability in Tally Prime.")
    parser = ReportSanitizer(class_styles(" ".join(re.findall(r"<style[^>]*>(.*?)</style>", raw, re.I | re.S))))
    parser.feed(raw)
    result = "".join(parser.out)
    if not re.sub(r"<[^>]*>", "", result).strip():
        raise TallyProblem("Tally returned an empty report")
    if len(result) > 2_000_000:
        raise TallyProblem("Report too large; select a shorter date range")
    return result


# Tally answers one request at a time and its screen waits meanwhile, so requests are kept small.
CHUNK = 10          # vouchers asked for at once (one filtered Day Book read)
WHOLE_EVERY = 600   # seconds between whole Day Book reads for a voucher the filtered read lacks
SLOW = 3            # an answer slower than this (seconds) is written to the Activity page


class Tally:
    settle = 2  # seconds

    def __init__(self, transport, company, guid=None, clock=None, log=None):
        self.transport, self.company, self.guid = transport, company, guid
        self.clock = clock or time.monotonic
        self.log = log or (lambda message: None)
        self.cache = {}  # masters seen present and party GST, for half an hour
        self.spent = 0.0  # seconds Tally has spent answering, for the worker's pacing
        self.mark = None  # (when, $AltVchId) read together with the last company check
        self.counter = ["AltVchId"]
        # Does this Tally honour the filter on its Day Book? None until seen, then True or False.
        self.filters = None
        self.whole_at = None  # when the whole Day Book was last read although the filter works
        # Can it be asked for just the vouchers changed since an AlterID? None until tried.
        self.quick, self.quick_tries = None, 0
        # Which of WAYS dates are written in, and whether it is proven to return any date (None: not yet).
        self.way, self.dated, self.dated_at = 0, None, 0
        self.stats = {}  # question -> [times, seconds, longest], for the hourly line on the Activity page

    def ask(self, xml, what):
        """One request to Tally, timed: a slow one is named on the Activity page."""
        start = self.clock()
        try:
            return self.transport.post(xml)
        finally:
            took = self.clock() - start
            self.spent += took
            s = self.stats.setdefault(what, [0, 0.0, 0.0])
            s[0], s[1], s[2] = s[0] + 1, s[1] + took, max(s[2], took)
            if took >= SLOW:
                self.log(f"Tally took {took:.0f} seconds to answer: {what}")

    def voucher_mark(self):
        """The company's voucher alteration counter ($AltVchId): it tells whether any voucher
        changed, so idle polls never scan the voucher list. The company check just before
        already brought it. None when this Tally release does not report it."""
        if self.mark is None or self.clock() - self.mark[0] > 5:
            try:
                self.companies()
            except TallyProblem:
                return None
        return self.mark[1] if self.mark else None

    def cached(self, key):
        hit = self.cache.get(key)
        return hit[1] if hit and self.clock() - hit[0] < 1800 else None

    def remember(self, key, value):
        self.cache[key] = (self.clock(), value)
        return value

    def companies(self):
        """The open companies, with the paired one's $AltVchId in the same small answer."""
        try:
            root = parse(self.ask(export_request(None, "Company", ["Name", "GUID"] + self.counter), "the open company"))
        except Rejected:
            if not self.counter:
                raise
            self.counter = []  # a release without the counter: the company check must still work
            return self.companies()
        if root.find(".//COLLECTION") is None:
            raise TallyProblem("Tally XML server did not return a company collection")
        found, self.mark = [], (self.clock(), None)
        for c in root.findall(".//COMPANY"):
            found.append({"name": text(c, "NAME", c.get("NAME", "")), "guid": text(c, "GUID")})
            raw = re.sub(r"[\s,]", "", text(c, "ALTVCHID"))
            if found[-1]["name"] == self.company and raw.isdigit():
                self.mark = (self.clock(), int(raw))
        return [c for c in found if c["name"]]  # Tally can list a blank placeholder entry

    def startup_number(self):
        """Optional discovery; unsupported TDL is never needed for ordinary sync."""
        request = ET.fromstring(export_request(self.company, "Company", "Name,GUID"))
        col = request.find(".//COLLECTION")
        tag(col, "COMPUTE", "VFBRIDGECOMPANYNUMBER:@@SetCmpNumStr")
        root = parse(self.ask(ET.tostring(request, encoding="unicode"), "the company number"))
        for company in root.findall(".//COMPANY"):
            if text(company, "NAME", company.get("NAME", "")) == self.company and text(company, "GUID") == self.guid:
                value = text(company, "VFBRIDGECOMPANYNUMBER").strip().strip("()").strip()
                if re.fullmatch(r"[0-9]{1,9}", value) and int(value) > 0:
                    return value
        return None

    def verify(self):
        matches = [c for c in self.companies() if c["name"] == self.company]
        if len(matches) != 1 or not matches[0]["guid"]:
            raise CompanyNotOpen("Open the exact company configured in the web app's Settings")
        if self.guid and matches[0]["guid"] != self.guid:
            raise TallyProblem("Company GUID changed. Sync paused for restore or financial-year review.")
        return matches[0]

    def collection(self, kind, methods="*", formula=None, identities=True, since=None, fetch=(), of=None, what=None):
        name = "the voucher list" + ("" if since else " of the whole year") if kind == "Voucher" else "a " + kind + " check"
        root = parse(self.ask(export_request(self.company, kind, methods, formula, since, fetch, of), what or name))
        col = root.find(".//COLLECTION")
        if col is None:
            raise TallyProblem("Tally did not return a complete collection")
        values = col.findall(kind.upper())
        if identities:
            ids = [identity(v)[0] for v in values]
            if len(ids) != len(set(ids)):
                raise TallyProblem("Tally returned duplicate identities; sync paused")
        return values

    def metadata(self, kind="Voucher", after=0, since=None):
        """Fuel vouchers dated on or after `since` (all when None), changed after AlterID `after`."""
        formula = FUEL_FILTER + (" AND $AlterID > " + str(int(after)) if after else "")
        found = self.collection(kind, META, formula, since=since)
        # Should a Tally release ignore the period, older vouchers are still left alone.
        return [v for v in found if since is None or voucher_date(v) >= since]

    def by_guid(self, guids):
        """Metadata of particular vouchers, whatever their date (a 'Use Tally version' refresh)."""
        if not guids:
            return []
        return self.collection("Voucher", META, " OR ".join("$GUID = " + literal(g) for g in guids))

    def period(self, sv, start, end):
        form = WAYS[self.way][2]
        for k, day in (("SVFROMDATE", start), ("SVTODATE", end)):
            if form == "words":
                tag(sv, k, in_words(day), TYPE="Date")
            else:
                tag(sv, k, day.strftime("%Y%m%d"), **({} if form == "plain" else {"TYPE": "Date"}))

    def literal_date(self, day):
        return '$$Date:"' + (in_words(day) if WAYS[self.way][2] == "words" else day.strftime("%Y%m%d")) + '"'

    def settle_dates(self, samples, first=None):
        """Find the quickest way of asking that returns vouchers of any date, not just of the date
        Tally is on: tried with one held voucher of each of several dates (Store.samples), which must
        come back alone and with the same bill. `first`: the way that worked last time."""
        if len(samples) < 2 or self.dated or self.dated is False and self.clock() - self.dated_at < 3600:
            return  # nothing to compare yet, settled, or tried within the hour
        again, self.dated_at = self.dated is False, self.clock()
        need = max(2, len(samples) - 1)  # one may have been deleted or re-dated since
        best, notes, order = None, [], list(range(len(WAYS)))
        if first in order:
            order.insert(0, order.pop(order.index(first)))
        for self.way in order:
            if best and WAYS[self.way][1] == "year":
                break
            back, asked, why, lost, start = [], 0, "", [], self.spent
            for guid, master, alter, day, held in samples:
                day = dt.datetime.strptime(day, "%Y%m%d").date()
                asked += 1
                try:
                    nodes = self.daybook_where(day, day, "$MasterID = " + str(int(master)), "a check of its dates")
                    if len(nodes) > 1:
                        why = "gave others too"
                    elif nodes and text(nodes[0], "GUID") == guid:
                        if complete(nodes[0]) and (identity(nodes[0])[2] != alter or read_fuel(nodes[0])[0] == read_held(held)):
                            back.append(day)
                            if identity(nodes[0])[2] == alter:
                                lost += [n for n in lacking(held.get("xml"), nodes[0]) if "LIST" in n and n not in lost]
                        else:
                            why = "gave part of a bill"
                except TallyProblem as e:
                    why = str(e)[:80]
                if asked - len(back) > len(samples) - need:
                    break
            took = (self.spent - start) / asked
            notes.append(f"{WAYS[self.way][0]} {len(back)}/{asked}" + (" (" + ", ".join(f"{d:%d-%b}" for d in back) + ")" if 0 < len(back) < need else "")
                         + f" {took:.1f}s" + (" " + why if why else "") + (f" lacks {len(lost)} fields: " + ", ".join(lost)[:200] if lost else ""))
            # A quick one before a complete one: what Tally's screen waits for matters most.
            score = (took > QUICK, len(lost), took)
            if len(back) >= need and (best is None or score < best[1]):
                best = (self.way, score)
                if not lost and took <= QUICK:
                    break
        if not again:
            self.log("Asking Tally for bills of other dates: " + "; ".join(notes))
        if best:
            self.way, self.dated = best[0], True
            # Just proven alone and right with several vouchers: no need to compare another.
            self.filters, self.quick = True, None
            self.log("Tally gives vouchers of any date when asked for " + WAYS[self.way][0])
            return
        self.way, self.dated, self.quick, self.filters = 0, False, False, False
        if not again:
            self.log("Tally gave vouchers of one date only, however it was asked: bills of other dates may come late")

    def daybook(self, start, end):
        """Tally's Day Book export: the same complete vouchers as a Day Book XML file.
        A collection export with NativeMethod * omits ledger and inventory lines."""
        if WAYS[self.way][1] in ("child", "set"):
            return [v for day in days_between(start, end) for v in self.daybook_where(day, day, None, "a whole day's Day Book")]
        env = ET.Element("ENVELOPE")
        tag(ET.SubElement(env, "HEADER"), "TALLYREQUEST", "Export Data")
        desc = ET.SubElement(ET.SubElement(ET.SubElement(env, "BODY"), "EXPORTDATA"), "REQUESTDESC")
        tag(desc, "REPORTNAME", "Day Book")
        sv = ET.SubElement(desc, "STATICVARIABLES")
        tag(sv, "SVCURRENTCOMPANY", self.company)
        self.period(sv, start, end)
        tag(sv, "SVEXPORTFORMAT", "$$SysName:XML")
        return list(parse(self.ask(ET.tostring(env, encoding="unicode"), "a whole day's Day Book")).iter("VOUCHER"))

    def daybook_only(self, day, masters):
        """The same Day Book export holding just the vouchers with these MasterIDs."""
        return self.daybook_where(day, day, " OR ".join("$MasterID = " + str(int(m)) for m in masters), "a few vouchers")

    def daybook_where(self, start, end, formula, what):
        """The Day Book export of these days holding just the vouchers `formula` is true for: Tally's
        documented report filter (Collection : Default : Add : Filter), scoped to this request.
        A report keeps to its period; a voucher COLLECTION goes through the whole year whatever
        period it is given, so this is the light way to ask."""
        how = WAYS[self.way][1]
        if how in ("date", "year"):
            nodes = self.collection("Voucher", ("*",) + META, formula, fetch=LINES, of=self.literal_date(start) if how == "date" else None, what=what)
            for v in nodes:  # an invoice holds its lines once, as in Tally's own export
                if filled(v, "LEDGERENTRIES.LIST"):
                    for copy_ in v.findall("ALLLEDGERENTRIES.LIST"):
                        v.remove(copy_)
            return [v for v in nodes if start <= voucher_date(v) <= end and not yes(text(v, "ISOPTIONAL"))]
        env = ET.Element("ENVELOPE")
        h = ET.SubElement(env, "HEADER")
        for k, val in (("VERSION", 1), ("TALLYREQUEST", "Export"), ("TYPE", "Data"), ("ID", "Day Book")):
            tag(h, k, val)
        desc = ET.SubElement(ET.SubElement(env, "BODY"), "DESC")
        sv = ET.SubElement(desc, "STATICVARIABLES")
        tag(sv, "SVCURRENTCOMPANY", self.company)
        self.period(sv, start, end)
        tag(sv, "SVEXPORTFORMAT", "$$SysName:XML")
        msg = ET.SubElement(ET.SubElement(desc, "TDL"), "TDLMESSAGE")
        report = ET.SubElement(msg, "REPORT", NAME="Day Book", ISMODIFY="Yes", ISFIXED="No",
                               ISINITIALIZE="No", ISOPTION="No", ISINTERNAL="No")
        if how == "child":
            tag(report, "LOCAL", "Collection : Default : Child Of : " + self.literal_date(start))
        elif how == "set":  # the report's own variables: the period on Tally's screen is not touched
            tag(report, "SET", "SVFromDate : " + self.literal_date(start))
            tag(report, "SET", "SVToDate : " + self.literal_date(end))
        if formula:
            tag(report, "LOCAL", "Collection : Default : Add : Filter : VFBridgeOnly")
        tag(report, "LOCAL", "Collection : Default : Add : Fetch : MasterID, AlterID, VoucherTypeName, VoucherNumber")
        if formula:
            tag(msg, "SYSTEM", formula, TYPE="Formulae", NAME="VFBridgeOnly")
        return list(parse(self.ask(ET.tostring(env, encoding="unicode"), what)).iter("VOUCHER"))

    def changed(self, after, until, start, end, enough=None):
        """Vouchers of any type of these days with an AlterID above `after` (and up to `until`), in one
        question: a fuel bill saved as another type is seen too, and a cash bill explains why the
        counter moved. None when Tally's answer shows that it did not filter."""
        formula = "$AlterID > " + str(int(after)) + (" AND $AlterID <= " + str(int(until)) if until else "")
        # Day by day, as the dates were proven; the collection is asked once.
        spans = [(start, end)] if WAYS[self.way][1] == "year" else [(d, d) for d in reversed(days_between(start, end))]
        # A Tally that ignored the dates would give the same vouchers for each day: kept once.
        # Today comes first; when it explains all `enough` steps of the counter, yesterday is not asked.
        nodes = []
        for a, b in spans:
            nodes += [v for v in self.daybook_where(a, b, formula, "the changed vouchers") if a <= voucher_date(v) <= b]
            if enough and len(nodes) >= enough:
                break
        for v in nodes:
            alter = identity(v)[2]
            if alter <= after or until and alter > until:
                self.quick = False
                return None
        return [v for v in nodes if series_of(v) is None or complete(v)]

    def probe_quick(self, entry, start, end):
        """Settle, with a voucher already held, whether this Tally answers changed(), asked for
        the same days as it will be."""
        guid, _, alter = identity(entry)
        try:
            found = self.changed(alter - 1, alter, start, end)
        except TallyProblem:
            found = None
            self.quick_tries += 1
            if self.quick_tries < 3:
                return  # one bad answer settles nothing: tried again at the next list
        self.quick = found is not None and [identity(v)[0] for v in found] == [guid]
        if not self.quick:
            self.log("This Tally cannot be asked for changes alone: its voucher list is read instead, when Tally is not in use")

    def readback(self, p):
        """The invoice just posted, read straight from its day's Day Book. None when it is not (yet)
        there or anything is unusual: lookup() then goes through the year and decides."""
        if not self.filters:
            return None
        day = dt.date.fromisoformat(p["date"])
        try:
            found = self.daybook_where(day, day, "$VoucherTypeName = " + literal(SERIES[p["series"]][0]) + " AND $VoucherNumber = "
                                       + literal(p["number"]), "a posted voucher")
        except TallyProblem:
            return None
        if len(found) != 1 or not complete(found[0]) or text(found[0], "VOUCHERNUMBER") != p["number"]:
            return None
        return found[0] if not p.get("guid") or text(found[0], "GUID") == p["guid"] else None

    def filtered(self, day, wanted):
        """Those of `wanted` {GUID: MasterID} the filtered Day Book returns complete."""
        try:
            nodes = self.daybook_only(day, wanted.values())
        except TallyProblem:
            if self.filters is None:
                self.filters = False  # refused outright; once it has worked, it is just asked again later
            return {}
        if any(text(v, "GUID") not in wanted for v in nodes):
            self.filters = False  # the filter was ignored: no lighter than the whole day
        found = {text(v, "GUID"): v for v in nodes if text(v, "GUID") in wanted and complete(v)}
        if found and self.filters is None:
            self.filters = True
        return found

    def probe(self, entry, held):
        """Settle, with a voucher read before (`held`: its stored data, same version), whether this
        Tally filters its Day Book and returns the same voucher that way."""
        if self.filters is not None:
            return
        guid, master, _ = identity(entry)
        v = self.filtered(voucher_date(entry), {guid: master}).get(guid)
        if v is None:
            self.filters = False
        else:
            lost = lacking(held.get("xml"), v)
            if lost:
                self.log("Read by itself, " + describe(v) + " lacks: " + ", ".join(lost)[:200])
            if any("LIST" in name or "PARTY" in name for name in lost) or read_fuel(v)[0] != read_held(held):
                self.filters = False
        if self.filters is False:
            self.log("This Tally does not filter its Day Book: changed vouchers are read with the whole day, less often")

    def details(self, entries):
        """Complete vouchers for these metadata entries, asking Tally for just those. The whole
        Day Book of a date is read only if this Tally does not filter it or, rarely, to make sure
        of a voucher the filtered read lacks."""
        found, days = {}, {}
        for e in entries:
            guid, master, _ = identity(e)
            days.setdefault(voucher_date(e), {})[guid] = master
        for day, wanted in sorted(days.items(), reverse=True):
            if self.filters is not False:
                found.update(self.filtered(day, wanted))
                if all(g in found for g in wanted):
                    continue
                if self.filters:
                    if self.whole_at is None:
                        self.whole_at = self.clock()  # give the filtered read its time first
                    if self.clock() - self.whole_at < WHOLE_EVERY:
                        continue
                    self.whole_at = self.clock()
            try:
                nodes = self.daybook(day, day)
            except TallyProblem as e:
                # Tally busy at that moment: these are read again shortly, nothing is wrong with them.
                self.log("Tally did not give its Day Book of " + day.strftime("%d-%b-%y") + ": " + str(e)[:150])
                continue
            for v in nodes:
                if text(v, "GUID") in wanted:
                    found[text(v, "GUID")] = v
        if len(found) == sum(map(len, days.values())):
            self.whole_at = None
        return list(found.values())

    def missing(self, kind, names, fresh=False):
        """Which of these masters Tally lacks. Masters are read live, never mirrored.
        Tally names are case-insensitive, like its own voucher import."""
        names = [n for n in names if fresh or not self.cached((kind, n.casefold()))]
        if not names:
            return []
        try:
            formula = " OR ".join("$Name = " + literal(n) for n in names)
        except TallyProblem:
            formula = None  # a quote in a name: compare against the full list instead
        found = {(n.get("NAME") or text(n, "NAME")).casefold() for n in self.collection(kind, "Name", formula, False)}
        for n in names:
            if n.casefold() in found:
                self.remember((kind, n.casefold()), True)
        return [n for n in names if n.casefold() not in found]

    def missing_masters(self, p):
        vt, item, sales = SERIES[p["series"]]
        wanted = {"Ledger": [p["party"], sales] + (["R/off"] if Decimal(str(p["roff"])) else []),
                  "StockItem": [item], "VoucherType": [vt]}
        return [n for kind, names in wanted.items() for n in self.missing(kind, names)]

    def lookup(self, p, seen=None):
        """The Tally invoice with this voucher's GUID, or the same type and number. `seen` is the
        date Tally last had a linked one on: looked for from there before the whole year is."""
        vt = SERIES[p["series"]][0]
        clauses = ["($VoucherTypeName = " + literal(vt) + " AND $VoucherNumber = " + literal(p["number"]) + ")"]
        if p.get("guid"):
            clauses.append("$GUID = " + literal(p["guid"]))
        # A new invoice is looked for from its own date; a linked one, whose date may have
        # been edited, across the book.
        since = dt.date.fromisoformat(p["date"])
        if p.get("guid"):
            since = min(since, seen) if seen else None
        candidates = self.collection("Voucher", META, " OR ".join(clauses), since=since)
        if since and p.get("guid") and not any(identity(c)[0] == p["guid"] for c in candidates):
            candidates = self.collection("Voucher", META, " OR ".join(clauses))
        if len(candidates) > 1:
            raise TallyProblem("Multiple invoices match " + vt + " #" + p["number"] + ". Review duplicates in Tally Prime.")
        if not candidates:
            return None
        records = self.details(candidates)
        if not records and self.filters is not False:
            time.sleep(self.settle)  # just after a posting Tally can list it a moment before its Day Book does
            records = self.details(candidates)
        if len(records) != 1:
            raise NotReadYet(vt + " #" + p["number"] + " is in Tally but could not be read yet; it is checked again shortly")
        expected, actual = identity(candidates[0]), identity(records[0])
        if actual[:2] != expected[:2] or actual[2] < expected[2]:
            raise TallyProblem("Invoice identity or version changed during lookup; posting is blocked")
        return records[0]

    def whole(self, v):
        """The voucher as the whole Day Book holds it: an alteration sends back everything Tally
        keeps on it, so it starts from that copy and never from a filtered read."""
        if self.filters is False:
            return v  # read that way already
        day = voucher_date(v)
        copy_ = next((x for x in self.daybook(day, day) if text(x, "GUID") == text(v, "GUID")), None)
        if copy_ is None or identity(copy_) != identity(v):
            raise NotSent(describe(v) + " is being saved in Tally, or Tally does not give its whole copy just now")
        return copy_

    def import_voucher(self, p, existing=None):
        try:
            self.verify()
            if existing is not None:
                existing = self.whole(existing)
            xml = voucher_xml(self.company, p, existing)
        except (CompanyNotOpen, ConnectionProblem) as e:
            raise NotSent(str(e) or "Tally did not answer") from None
        root = parse(self.ask(xml, "posting a voucher"))
        if int(root.findtext(".//ERRORS") or "0") or int(root.findtext(".//CANCELLED") or "0"):
            raise Rejected("Tally rejected the voucher; review its ledgers and voucher type")
        expected = "ALTERED" if existing is not None else "CREATED"
        if int(root.findtext(".//" + expected) or "0") != 1:
            raise TallyProblem("Tally did not confirm one voucher; reconciliation is required")

    def report(self, p):
        self.verify()
        if p["report"] == "ledger":
            # A renamed/deleted ledger must not silently fall back to Tally's selected ledger.
            if self.missing("Ledger", [p["ledger"]], fresh=True):
                raise TallyProblem("The requested ledger is no longer available in this Tally company. Check the ledger's current name in Tally Prime.")
        report = REPORTS[p["report"]]
        start, end = dt.date.fromisoformat(p["from"]), dt.date.fromisoformat(p["to"])
        if end < start:
            raise ValueError("Invalid dates")
        env = ET.Element("ENVELOPE")
        h = ET.SubElement(env, "HEADER")
        for k, val in (("VERSION", 1), ("TALLYREQUEST", "Export"), ("TYPE", "Data"), ("ID", report)):
            tag(h, k, val)
        sv = ET.SubElement(ET.SubElement(ET.SubElement(env, "BODY"), "DESC"), "STATICVARIABLES")
        for k, val in (("SVCURRENTCOMPANY", self.company), ("SVFROMDATE", start.strftime("%Y%m%d")),
                       ("SVTODATE", end.strftime("%Y%m%d")), ("SVEXPORTFORMAT", "$$SysName:HTML")):
            tag(sv, k, val)
        if p["report"] == "ledger":
            tag(sv, "LEDGERNAME", p["ledger"])
            tag(sv, "SVLEDGERNAME", p["ledger"])
        return sanitize_report(self.ask(ET.tostring(env, encoding="unicode"), "the " + report + " report"))
