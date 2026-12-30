"""Tests for supabase/ledger-schema.sql, run on a throwaway local Postgres.

Supabase's auth pieces (the anon / authenticated roles, auth.uid(),
auth.jwt() and auth.users) are stubbed, so the schema's row-level security
is checked for real: the public key gets nothing, and a login only sees
data once it is on ledger_members.

All data here is made up. Skipped when Postgres isn't installed.
"""
import glob
import json
import os
import shutil
import socket
import subprocess
import tempfile
import uuid

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCHEMA = os.path.join(ROOT, "supabase", "ledger-schema.sql")

# What a Supabase project already has before the schema runs.
SUPABASE_STUB = r"""
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
-- Supabase grants everything new in `public` to these roles by default;
-- the schema has to take it back.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
"""

OWNER = str(uuid.UUID(int=1))
STRANGER = str(uuid.UUID(int=2))


def _pg_bin(name):
    found = shutil.which(name)
    if found:
        return found
    hits = sorted(glob.glob(f"/usr/lib/postgresql/*/bin/{name}"))
    return hits[-1] if hits else None


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Pg:
    def __init__(self, sock, port):
        self.sock, self.port = sock, port

    def run(self, sql, *, user=None, email="", anon=False):
        """Run SQL in one session; returns (ok, stdout, stderr)."""
        head = ""
        if anon:
            head = "set role anon;\n"
        elif user:
            claims = json.dumps({"sub": user, "email": email}).replace("'", "''")
            head = ("set role authenticated;\n"
                    f"do $$ begin perform set_config('request.jwt.claim.sub', '{user}', false);"
                    f" perform set_config('request.jwt.claims', '{claims}', false); end $$;\n")
        proc = subprocess.run(
            ["psql", "-h", self.sock, "-p", str(self.port), "-U", "postgres", "-d", "postgres",
             "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", "-"],
            input=head + sql, capture_output=True, text=True)
        return proc.returncode == 0, proc.stdout.strip(), proc.stderr.strip()

    def ok(self, sql, **kw):
        good, out, err = self.run(sql, **kw)
        assert good, err
        return out

    def json(self, sql, **kw):
        return json.loads(self.ok(sql, **kw).splitlines()[-1])

    def fails(self, sql, **kw):
        good, out, err = self.run(sql, **kw)
        assert not good, f"expected an error, got: {out}"
        return err

    def owner(self, sql):
        return self.json(sql, user=OWNER, email="owner@example.com")


@pytest.fixture(scope="module")
def pg():
    initdb, pg_ctl = _pg_bin("initdb"), _pg_bin("pg_ctl")
    if not (initdb and pg_ctl and shutil.which("psql")):
        pytest.skip("PostgreSQL is not installed")
    as_pg = []
    if os.geteuid() == 0:                      # postgres refuses to run as root
        if not shutil.which("runuser"):
            pytest.skip("running as root without runuser")
        as_pg = ["runuser", "-u", "postgres", "--"]
    base = tempfile.mkdtemp(prefix="ledger-pg-")
    os.chmod(base, 0o777)
    data, sock = os.path.join(base, "data"), os.path.join(base, "sock")
    os.makedirs(sock)
    os.chmod(sock, 0o777)
    port = _free_port()
    try:
        subprocess.run(as_pg + [initdb, "-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8",
                                "--locale=C.UTF-8"], check=True, capture_output=True)
        subprocess.run(as_pg + [pg_ctl, "-D", data, "-w", "-l", os.path.join(base, "log"),
                                "-o", f"-k {sock} -p {port} -c listen_addresses=''", "start"],
                       check=True, capture_output=True)
    except (subprocess.CalledProcessError, OSError) as exc:
        shutil.rmtree(base, ignore_errors=True)
        pytest.skip(f"couldn't start a local Postgres: {exc}")
    db = Pg(sock, port)
    try:
        db.ok(SUPABASE_STUB)
        schema = open(SCHEMA, encoding="utf-8").read()
        db.ok(schema)
        db.ok(schema)                          # safe to run twice
        db.ok("insert into auth.users values "
              f"('{OWNER}', 'owner@example.com'), ('{STRANGER}', 'stranger@example.com');")
        yield db
    finally:
        subprocess.run(as_pg + [pg_ctl, "-D", data, "-m", "fast", "stop"], capture_output=True)
        shutil.rmtree(base, ignore_errors=True)


def payload(**over):
    """A small made-up Master Ledger extract."""
    p = {
        "groups": [
            {"code": "Demo_Bulk", "title": "Demo Power — Bulk Ledger", "kind": "po",
             "units": [], "period_from": "2026-04-01", "opening": 1000, "opening_by_unit": {}},
            {"code": "Twin_Bulk", "title": "Twin Steel — Bulk Ledger", "kind": "po_units",
             "units": ["UNIT 1", "UNIT 2"], "period_from": "2026-04-01", "opening": 0,
             "opening_by_unit": {"UNIT 1": 0, "UNIT 2": 0}},
            {"code": "Crew_Bulk", "title": "Crew Group", "kind": "group", "units": [],
             "period_from": "2026-04-01", "opening": 0, "opening_by_unit": {}},
        ],
        "customers": [
            {"name": "Demo Power Ltd", "bulk_group": "Demo_Bulk", "gstin": "22AAAAA0000A1Z5"},
            {"name": "Twin Steel Ltd", "bulk_group": "Twin_Bulk"},
            {"name": "Crew One Logistics", "bulk_group": "Crew_Bulk"},
            {"name": "Retail Roadways", "ledger": "Roadways"},
        ],
        "sales": [
            {"product": "HSD", "bill_no": "1", "sale_date": "2026-04-01", "vehicle": "OD01A1111",
             "qty": 1000, "rate": 90, "amount": 90000, "customer": "Demo Power Ltd", "seq": 2,
             "po_mode": "auto"},
            {"product": "HSD", "bill_no": "2", "sale_date": "2026-04-01", "vehicle": "OD01A2222",
             "qty": 500, "rate": 90, "amount": 45000, "customer": "Twin Steel Ltd", "seq": 3,
             "unit": "UNIT 1", "po_mode": "fixed", "po_fixed": "OLD-PO", "tds": 12},
            {"product": "HSD", "bill_no": "3", "sale_date": "2026-04-02", "vehicle": "OD01A3333",
             "qty": 200, "rate": 90, "amount": 18000, "customer": "retail  roadways", "seq": 4},
            {"product": "MS", "bill_no": "1", "sale_date": "2026-04-01", "vehicle": "OD01B1111",
             "qty": 10, "rate": 100, "amount": 1000, "customer": "Retail Roadways", "seq": 2},
            {"product": "OTHER", "bill_no": "LUBE/001", "sale_date": "2026-04-03", "amount": 700,
             "customer": "Lube Only Buyer", "item": "Engine oil", "seq": 2},
            {"product": "MS", "bill_no": "2", "sale_date": "2026-04-06", "vehicle": "OD01B2222",
             "qty": 3, "rate": 100, "amount": 300, "customer": "Walk In Cash", "seq": 3},
            # the same bill twice in the workbook: kept once
            {"product": "HSD", "bill_no": "3", "sale_date": "2026-04-02", "vehicle": "DUP",
             "qty": 1, "rate": 1, "amount": 1, "customer": "Retail Roadways", "seq": 99},
        ],
        "payments": [
            {"pay_date": "2026-04-05", "customer": "Demo Power Ltd", "amount": 50000,
             "mode": "HDFC 1010", "seq": 2, "unit": " unit 1 "},
            {"pay_date": "2026-04-06", "customer": "Payment Only Person", "amount": 300, "seq": 3},
        ],
        "pos": [
            {"group_code": "Demo_Bulk", "unit": "", "po_no": "PO-A", "allotted": 5000, "seq": 1},
            {"group_code": "Demo_Bulk", "unit": "", "po_no": "PO-B", "allotted": 3000, "seq": 2},
            {"group_code": "Twin_Bulk", "unit": "UNIT 1", "po_no": "T1-1", "allotted": 800, "seq": 1},
            {"group_code": "Nope_Bulk", "unit": "", "po_no": "X", "allotted": 1, "seq": 1},
        ],
        "opening": [
            {"customer": "Retail Roadways", "month": "2026-04-01", "amount": 2500},
        ],
    }
    p.update(over)
    return p


def call(name, *args):
    rendered = []
    for a in args:
        if a is None:
            rendered.append("null")
        elif isinstance(a, (dict, list)):
            rendered.append("'" + json.dumps(a).replace("'", "''") + "'::jsonb")
        elif isinstance(a, (int, float)):
            rendered.append(str(a))
        else:
            rendered.append("'" + str(a).replace("'", "''") + "'")
    return f"select public.{name}({', '.join(rendered)});"


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def test_norm_and_fy(pg):
    assert pg.ok("select ledger_norm(E'  M/s  Demo\\u00a0Power\\tLtd ')") == "m/s demo power ltd"
    assert pg.ok("select ledger_fy('2026-04-01')") == "2026-27"
    assert pg.ok("select ledger_fy('2027-03-31')") == "2026-27"
    assert pg.ok("select ledger_fy('2026-03-31')") == "2025-26"
    assert pg.ok("select ledger_fy('2099-12-01')") == "2099-00"


# ---------------------------------------------------------------------------
# who can see what
# ---------------------------------------------------------------------------
def test_public_key_gets_nothing(pg):
    err = pg.fails("select count(*) from ledger_sales;", anon=True)
    assert "permission denied" in err
    err = pg.fails("select ledger_summary();", anon=True)
    assert "permission denied" in err
    err = pg.fails("select * from ledger_members;", anon=True)
    assert "permission denied" in err


def test_login_must_be_a_member(pg):
    err = pg.fails("select ledger_summary();", user=STRANGER, email="stranger@example.com")
    assert "not on the ledger members list" in err
    who = pg.json("select ledger_whoami();", user=STRANGER, email="stranger@example.com")
    assert who == {"user_id": STRANGER, "email": "stranger@example.com", "member": False}
    # a login can't add itself
    err = pg.fails("select ledger_add_member('stranger@example.com');",
                   user=STRANGER, email="stranger@example.com")
    assert "permission denied" in err
    err = pg.fails("insert into ledger_members values "
                   f"('{STRANGER}', 'stranger@example.com');",
                   user=STRANGER, email="stranger@example.com")
    assert "permission denied" in err


def test_add_member_from_sql_editor(pg):
    assert pg.ok("select ledger_add_member('nobody@example.com');").startswith("No login")
    assert pg.ok("select ledger_add_member(' OWNER@example.com ');") == \
        "Added owner@example.com to the ledger members."
    assert pg.owner("select ledger_whoami();")["member"] is True


# ---------------------------------------------------------------------------
# Master Ledger upload
# ---------------------------------------------------------------------------
def test_master_import(pg):
    pg.ok("select ledger_add_member('owner@example.com');")
    res = pg.owner(call("ledger_import_master", "Master Ledger.xlsm", payload()))
    assert res["groups"] == 3
    assert res["sales_new"] == 6 and res["sales_updated"] == 0      # duplicate bill kept once
    assert res["payments"] == 2
    assert res["pos_new"] == 3                                       # unknown group skipped
    assert res["opening"] == 1
    # customers: 4 named + "Walk In Cash" from the MS sheet ("retail  roadways" is the
    # same key); names only on Other Sale or Master Paid aren't customers, like Excel
    assert res["customers_new"] == 5

    custs = {c["name"]: c for c in pg.owner(call("ledger_customers_list"))}
    assert set(custs) == {"Crew One Logistics", "Demo Power Ltd", "Retail Roadways",
                          "Twin Steel Ltd", "Walk In Cash"}
    assert custs["Retail Roadways"]["ledger"] == "Roadways"
    assert custs["Retail Roadways"]["bills"] == 2
    assert custs["Demo Power Ltd"]["gstin"] == "22AAAAA0000A1Z5"

    # a stranger with a login still sees no rows
    assert pg.ok("select count(*) from ledger_sales;",
                 user=STRANGER, email="stranger@example.com") == "0"
    err = pg.fails("insert into ledger_sales (product, fy, bill_no, sale_date, customer, customer_key)"
                   " values ('HSD', '', 'X', '2026-04-01', 'x', 'x');",
                   user=STRANGER, email="stranger@example.com")
    assert "row-level security" in err

    assert res["sales_until"] == "2026-04-06"
    summary = pg.owner(call("ledger_summary"))
    assert summary["master_until"] == "2026-04-06"                   # Home: "Master File is updated until"
    assert summary["sales"]["HSD"]["bills"] == 3
    assert summary["needs_ledger"] == 1                               # Walk In Cash
    assert summary["last_master_import"]["file_name"] == "Master Ledger.xlsm"
    assert summary["last_master_import"]["counts"]["room"] == []      # an upload without the room check


def test_reupload_policies(pg):
    # the app sets a unit, a PO choice and a ledger name ...
    data = pg.owner(call("ledger_po_data", "Demo_Bulk"))
    bill1 = data["bills"][0]
    pg.owner(call("ledger_bill_update", bill1["id"], {"po_mode": "fixed", "po_fixed": "APP-PO"}))
    twin = next(b for b in pg.owner(call("ledger_po_data", "Twin_Bulk"))["bills"] if b["bill_no"] == "2")
    pg.owner(call("ledger_bill_update", twin["id"], {"po_mode": "fixed", "po_fixed": "APP-TWIN"}))
    walk = next(c for c in pg.owner(call("ledger_customers_list")) if c["name"] == "Walk In Cash")
    pg.owner(call("ledger_customer_update", walk["id"], {"ledger": "Cash"}))
    pg.owner(call("ledger_po_save", {"group_code": "Demo_Bulk", "po_no": "APP-NEW",
                                     "allotted": 100}))

    # ... then Excel changes things and the workbook is uploaded again
    p = payload()
    p["sales"][0].update({"qty": 1100, "amount": 99000})                       # still the formula in Excel
    p["sales"][1].update({"unit": "UNIT 2", "tds": 15, "remarks": "short by 2 L", "po_fixed": "NEW-XL"})   # picked again in Excel
    p["customers"].append({"name": "Walk In Cash", "ledger": "Walkin"})
    p["payments"] = p["payments"][:1]
    p["pos"][0]["allotted"] = 9999                                  # already in the app
    p["pos"].append({"group_code": "Demo_Bulk", "unit": "", "po_no": "PO-C", "allotted": 700, "seq": 3, "use_from": "2026-11-21"})
    p["opening"][0]["amount"] = 2600
    # room left in Excel's formula ranges, as the browser measured it
    p["room"] = [{"sheet": "HSD Sale", "last": 900, "end": 1000, "left": 100, "perDay": 10, "daysLeft": 10,
                  "level": "soon", "find": ["$1000"], "replace": ["$5000"], "shared": []}]
    res = pg.owner(call("ledger_import_master", "Master Ledger v2.xlsm", p))
    assert res["sales_new"] == 0 and res["sales_updated"] == 2   # only the two bills Excel changed are written
    assert res["room"][0]["sheet"] == "HSD Sale"
    kept = pg.owner(call("ledger_summary"))["last_master_import"]["counts"]["room"]
    assert kept[0]["left"] == 100 and kept[0]["perDay"] == 10    # Home counts it down from here
    again = pg.owner(call("ledger_import_master", "Master Ledger v2.xlsm", p))   # the same file again
    assert (again["sales_new"], again["sales_updated"]) == (0, 0)  # nothing rewritten
    assert res["payments"] == 1 and res["pos_new"] == 1
    assert res["pos_updated"] == 1 and res["pos_removed"] == 1        # PO-A's litres; APP-NEW

    sale = pg.owner("select to_jsonb(s) from ledger_sales s where product = 'HSD' and bill_no = '1';")
    assert float(sale["qty"]) == 1100                                # Excel's figures win
    assert sale["po_mode"] == "fixed" and sale["po_fixed"] == "APP-PO"  # the app's pick stays: Excel has none
    twin = pg.owner("select to_jsonb(s) from ledger_sales s where product = 'HSD' and bill_no = '2';")
    assert (twin["po_mode"], twin["po_fixed"], twin["po_user_set"]) == ("fixed", "NEW-XL", False)   # picked in Excel: it wins
    assert twin["unit"] == "UNIT 1"                                  # unit only fills blanks
    assert float(twin["tds"]) == 15 and twin["remarks"] == "short by 2 L"
    # the TDS moved off the bill row in Excel (onto its Payment row): it leaves
    # the bill too — TDS / shortage on a bill follow the workbook, blanks included
    p["sales"][1]["tds"] = None
    pg.owner(call("ledger_import_master", "Master Ledger v2b.xlsm", p))
    twin = pg.owner("select to_jsonb(s) from ledger_sales s where product = 'HSD' and bill_no = '2';")
    assert twin["tds"] is None and twin["remarks"] == "short by 2 L"   # a remark stays
    p["sales"][1]["tds"] = 15
    pg.owner(call("ledger_import_master", "Master Ledger v2.xlsm", p))
    assert pg.owner("select to_jsonb(ledger) from ledger_customers where name = 'Walk In Cash';") == "Cash"
    assert pg.ok("select count(*) from ledger_payments;") == "1"
    pos = pg.owner(call("ledger_po_data", "Demo_Bulk"))["pos"]
    # the PO lists follow the workbook: its litres, its order, and a PO added in the app is gone
    assert [(p["po_no"], float(p["allotted"])) for p in pos] == \
        [("PO-A", 9999), ("PO-B", 3000), ("PO-C", 700)]
    # the tracker's Use From comes with it (none on PO-A / PO-B: every bill)
    assert [p["use_from"] for p in pos] == [None, None, "2026-11-21"]
    assert pg.ok("select amount from ledger_opening;") == "2600"


# ---------------------------------------------------------------------------
# DayBook import
# ---------------------------------------------------------------------------
def test_daybook_import(pg):
    rows = [
        {"product": "HSD", "bill_no": "3", "sale_date": "2026-04-02", "vehicle": "X", "qty": 5,
         "rate": 1, "amount": 5, "customer": "Retail Roadways"},               # already there
        {"product": "HSD", "bill_no": "4", "sale_date": "2026-04-07", "vehicle": "OD02C4444",
         "qty": 300, "rate": 91, "amount": 27300, "customer": "Demo Power Ltd"},
        {"product": "HSD", "bill_no": "5", "sale_date": "2026-04-07", "vehicle": "OD02C5555",
         "qty": 50, "rate": 91, "amount": 4550, "customer": "Brand New Movers"},
        {"product": "XG", "bill_no": "XG1", "sale_date": "2026-04-07", "vehicle": "",
         "qty": 20, "rate": 95, "amount": 1900, "customer": "Brand New Movers"},
        {"product": "HSD", "bill_no": "4", "sale_date": "2026-04-07", "vehicle": "again",
         "qty": 1, "rate": 1, "amount": 1, "customer": "Demo Power Ltd"},      # twice in the file
        {"product": "HSD", "bill_no": "1", "sale_date": "2027-04-01", "vehicle": "NEWFY",
         "qty": 10, "rate": 99, "amount": 990, "customer": "Demo Power Ltd"},  # bill 1 of next FY
        {"product": "BAD", "bill_no": "9", "sale_date": "2026-04-07", "customer": "x"},
    ]
    before = pg.owner(call("ledger_existing_bills", rows))
    assert before == ["HSD|2026-27|3"]
    now = pg.owner(call("ledger_daybook_bills", rows))
    assert [(b["product"], b["bill_no"]) for b in now] == [("HSD", "3")]
    res = pg.owner(call("ledger_import_daybook", "DayBook 07-04-26.xlsx", rows))
    assert res["rows"] == 5                       # bill 4 is in the file twice: counted once
    assert res["inserted"] == {"HSD": 3, "XG": 1}
    assert res["updated"] == {"HSD": 1}           # bill 3 takes the DayBook's figures
    assert res["unchanged"] == 0 and res["removed"] == 0
    assert res["new_customers"] == ["Brand New Movers"]
    assert pg.ok("select vehicle || ' ' || qty || ' ' || amount from ledger_sales"
                 " where product = 'HSD' and bill_no = '3';") == "X 5 5"
    assert pg.ok("select vehicle from ledger_sales where product = 'HSD' and bill_no = '4';") == "OD02C4444"

    seqs = pg.ok("select string_agg(bill_no || ':' || seq, ',' order by seq) from ledger_sales"
                 " where product = 'HSD';")
    assert seqs == "1:2,2:3,3:4,4:6,5:7,1:10"     # continues after the last row, in file order
    day = pg.owner(call("ledger_sales_day", None))
    assert day["date"] == "2027-04-01"
    day = pg.owner(call("ledger_sales_day", "2026-04-07"))
    assert [(b["product"], b["bill_no"]) for b in day["bills"]] == [("HSD", "4"), ("HSD", "5"), ("XG", "XG1")]
    imports = pg.owner(call("ledger_imports_list", 5))
    assert imports[0]["kind"] == "daybook" and imports[0]["counts"]["updated"] == {"HSD": 1}

    # the same DayBook again: nothing changes
    res = pg.owner(call("ledger_import_daybook", "DayBook 07-04-26.xlsx", rows))
    assert res["inserted"] == {} and res["updated"] == {} and res["unchanged"] == 5

    # a corrected DayBook for 7 April: bill 4 fixed in Tally, bill 5 deleted there
    pg.ok("update ledger_sales set remarks = 'typed in the app', tds = 12, unit = 'UNIT 1'"
          " where product = 'HSD' and bill_no = '4';")
    fixed = [
        {"product": "HSD", "bill_no": "4", "sale_date": "2026-04-07", "vehicle": "OD02C4444",
         "qty": 310, "rate": 91, "amount": 28210, "customer": "Demo Power Traders"},
        {"product": "XG", "bill_no": "XG1", "sale_date": "2026-04-07", "vehicle": "",
         "qty": 20, "rate": 95, "amount": 1900, "customer": "Brand New Movers"},
    ]
    res = pg.owner(call("ledger_import_daybook", "DayBook 07-04-26 fixed.xlsx", fixed))
    assert res["updated"] == {"HSD": 1} and res["unchanged"] == 1 and res["removed"] == 0
    row = pg.ok("select qty || '|' || amount || '|' || customer || '|' || customer_key || '|' || remarks"
                " || '|' || tds || '|' || unit from ledger_sales where product = 'HSD' and bill_no = '4';")
    assert row == "310|28210|Demo Power Traders|demo power traders|typed in the app|12|UNIT 1"
    assert pg.ok("select count(*) from ledger_sales where product = 'HSD' and bill_no = '5';") == "1"

    # ... and with "remove bills no longer in the DayBook": only that day's missing bill goes
    res = pg.owner(call("ledger_import_daybook", "DayBook 07-04-26 fixed.xlsx", fixed, True))
    assert res["removed"] == 1 and res["unchanged"] == 2
    assert pg.ok("select count(*) from ledger_sales where product = 'HSD' and bill_no = '5';") == "0"
    assert pg.ok("select count(*) from ledger_sales where sale_date = '2026-04-02';") != "0"

    # put 7 April back as it was for the tests below
    res = pg.owner(call("ledger_import_daybook", "DayBook 07-04-26.xlsx", rows))
    assert res["inserted"] == {"HSD": 1} and res["updated"] == {"HSD": 1}
    pg.ok("update ledger_sales set remarks = '', tds = null, unit = '' where product = 'HSD' and bill_no = '4';")


# ---------------------------------------------------------------------------
# PO lists, bills and customers
# ---------------------------------------------------------------------------
def test_po_data_scope(pg):
    data = pg.owner(call("ledger_po_data", None))
    assert [g["code"] for g in data["groups"]] == ["Crew_Bulk", "Demo_Bulk", "Twin_Bulk"]
    # only diesel bills of PO groups from their period start
    assert sorted((b["group"], b["bill_no"]) for b in data["bills"]) == \
        [("Demo_Bulk", "1"), ("Demo_Bulk", "1"), ("Demo_Bulk", "4"), ("Twin_Bulk", "2")]


def test_po_editing(pg):
    err = pg.fails(call("ledger_po_save", {"group_code": "Demo_Bulk", "po_no": "po-a",
                                            "allotted": 1}), user=OWNER, email="owner@example.com")
    assert "already in this list" in err
    err = pg.fails(call("ledger_po_save", {"group_code": "Demo_Bulk", "po_no": " "}),
                   user=OWNER, email="owner@example.com")
    assert "Enter the PO number" in err

    def order():
        return [p["po_no"] for p in pg.owner(call("ledger_po_data", "Demo_Bulk"))["pos"]]

    last = pg.owner(call("ledger_po_data", "Demo_Bulk"))["pos"][-1]
    pg.ok(call("ledger_po_move", last["id"], -1), user=OWNER, email="owner@example.com")
    assert order() == ["PO-A", "PO-C", "PO-B"]
    first = pg.owner(call("ledger_po_data", "Demo_Bulk"))["pos"][0]
    pg.ok(call("ledger_po_move", first["id"], -1), user=OWNER, email="owner@example.com")
    assert order() == ["PO-A", "PO-C", "PO-B"]                          # already first
    saved = pg.owner(call("ledger_po_save", {"id": first["id"], "po_no": "PO-A1", "allotted": 4000}))
    assert saved["po_no"] == "PO-A1" and float(saved["allotted"]) == 4000
    pg.ok(call("ledger_po_delete", saved["id"]), user=OWNER, email="owner@example.com")
    assert order() == ["PO-C", "PO-B"]
    # Use From: set when added, kept when an edit leaves it out, cleared with ""
    uf = pg.owner(call("ledger_po_save", {"group_code": "Demo_Bulk", "po_no": "UF-1", "allotted": 10, "use_from": "2026-11-21"}))
    assert uf["use_from"] == "2026-11-21"
    assert pg.owner(call("ledger_po_save", {"id": uf["id"], "po_no": "UF-1", "allotted": 20}))["use_from"] == "2026-11-21"
    assert pg.owner(call("ledger_po_save", {"id": uf["id"], "po_no": "UF-1", "allotted": 20, "use_from": ""}))["use_from"] is None
    pg.ok(call("ledger_po_delete", uf["id"]), user=OWNER, email="owner@example.com")
    assert order() == ["PO-C", "PO-B"]


def test_bill_and_customer_updates(pg):
    bill = pg.owner("select to_jsonb(s) from ledger_sales s where product = 'HSD' and bill_no = '4';")
    res = pg.owner(call("ledger_bill_update", bill["id"], {"unit": " unit 2 "}))
    assert res["unit"] == "UNIT 2" and res["po_user_set"] is False
    res = pg.owner(call("ledger_bill_update", bill["id"], {"po_mode": "auto"}))
    assert res["po_mode"] == "auto" and res["po_fixed"] == "" and res["po_user_set"] is True
    err = pg.fails(call("ledger_bill_update", bill["id"], {"po_mode": "maybe"}),
                   user=OWNER, email="owner@example.com")
    assert "auto or fixed" in err

    custs = {c["name"]: c for c in pg.owner(call("ledger_customers_list"))}
    err = pg.fails(call("ledger_customer_update", custs["Brand New Movers"]["id"], {"ledger": "roadways"}),
                   user=OWNER, email="owner@example.com")
    assert "already used by Retail Roadways" in err
    res = pg.owner(call("ledger_customer_update", custs["Brand New Movers"]["id"],
                        {"ledger": "Movers", "archived": True}))
    assert res["ledger"] == "Movers" and res["archived"] is True


# ---------------------------------------------------------------------------
# Phase 2: Tanker Master, slip heading, bills of a date range
# ---------------------------------------------------------------------------
def test_tanker_master_settings_and_sales_range(pg):
    p = payload()
    p["tanker"] = [
        {"company": "Demo Power Ltd", "hsd_rate": 90.5, "address": ["At- Demo", "Testpur", ""],
         "payment": ["Payment Details:", "A/c 0000", "", "", ""], "po_label": "P.O. No.:", "po_no": "",
         "price_tier": "Bulk"},
        {"company": "Twin Steel Ltd, UNIT I", "hsd_rate": 90, "address": [], "payment": []},
        {"company": "Demo Power Ltd", "hsd_rate": 1},                     # listed twice: first kept
    ]
    p["settings"] = {"slip_header": {"title": "CREDIT MEMO", "mobile": "Mob : 1", "lines": ["DEMO FUELS"]}}
    res = pg.owner(call("ledger_import_master", "Master Ledger v3.xlsm", p))
    assert res["tanker"] == 2
    tanker = pg.owner(call("ledger_tanker_list"))
    assert [(t["company"], float(t["hsd_rate"])) for t in tanker] == [("Demo Power Ltd", 90.5), ("Twin Steel Ltd, UNIT I", 90)]
    assert tanker[0]["address"] == ["At- Demo", "Testpur", ""]
    assert pg.owner(call("ledger_setting_get", "slip_header"))["lines"] == ["DEMO FUELS"]
    assert pg.ok("select ledger_setting_get('nothing') is null;", user=OWNER, email="owner@example.com") == "t"

    # an upload without a Tanker Master sheet leaves it alone
    res = pg.owner(call("ledger_import_master", "Master Ledger v4.xlsm", payload()))
    assert res["tanker"] == 0 and len(pg.owner(call("ledger_tanker_list"))) == 2

    bills = pg.owner(call("ledger_sales_range", "2026-04-01", "2026-04-02"))
    assert [(b["product"], b["bill_no"]) for b in bills] == [("HSD", "1"), ("HSD", "2"), ("HSD", "3"), ("MS", "1")]
    assert bills[1]["unit"] == "UNIT 1"
    err = pg.fails(call("ledger_sales_range", "2026-04-02", "2026-04-01"), user=OWNER, email="owner@example.com")
    assert "From date on or before" in err
    err = pg.fails(call("ledger_sales_range", "2026-04-01", "2027-06-01"), user=OWNER, email="owner@example.com")
    assert "at most 400 days" in err
    assert "permission denied" in pg.fails("select ledger_tanker_list();", anon=True)
    assert pg.ok("select count(*) from ledger_tanker_customers;", user=STRANGER, email="stranger@example.com") == "0"


def test_slip_stamp_setting(pg):
    pg.ok(call("ledger_setting_set", "slip_stamp", {"data_url": "data:image/png;base64,AA"}), user=OWNER, email="owner@example.com")
    assert pg.owner(call("ledger_setting_get", "slip_stamp"))["data_url"].startswith("data:image/png")
    err = pg.fails(call("ledger_setting_set", "slip_header", {"x": 1}), user=OWNER, email="owner@example.com")
    assert "Unknown setting" in err
    err = pg.fails(call("ledger_setting_set", "slip_stamp", {"data_url": "x" * 800000}), user=OWNER, email="owner@example.com")
    assert "too big" in err
    pg.ok("select ledger_setting_set('slip_stamp', null);", user=OWNER, email="owner@example.com")
    assert pg.ok("select ledger_setting_get('slip_stamp') is null;", user=OWNER, email="owner@example.com") == "t"
    assert "permission denied" in pg.fails("select ledger_setting_set('slip_stamp', null);", anon=True)


def test_slip_company_setting_survives_uploads(pg):
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    pg.ok(call("ledger_setting_set", "slip_company", {"name": "DEMO FUELS", "fy": True}), **as_owner)
    p = payload()
    p["settings"] = {"slip_header": {"title": "CREDIT MEMO", "mobile": "", "lines": ["DEMO FUELS (2026-27)"]}}
    pg.owner(call("ledger_import_master", "Master Ledger v5.xlsm", p))
    assert pg.owner(call("ledger_setting_get", "slip_company")) == {"name": "DEMO FUELS", "fy": True}
    assert pg.owner(call("ledger_setting_get", "slip_header"))["lines"] == ["DEMO FUELS (2026-27)"]
    pg.ok("select ledger_setting_set('slip_company', null);", **as_owner)
    assert pg.ok("select ledger_setting_get('slip_company') is null;", **as_owner) == "t"
    assert "permission denied" in pg.fails("select ledger_setting_set('slip_company', null);", anon=True)


def test_statements_balances_and_openings(pg):
    p = payload()
    p["customers"] = p["customers"] + [
        {"name": "Retail Roadways", "ledger": "Roadways", "title": "Retail Roadways (Demo)", "bill_address": "Testpur."}]
    pg.owner(call("ledger_import_master", "Master Ledger v5.xlsm", p))
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    key = "retail roadways"

    def expected(before):
        # opening of April + everything since, the long way round
        return float(pg.ok(
            f"select 2500 + coalesce((select sum(amount) from ledger_sales where customer_key = '{key}'"
            f" and sale_date >= '2026-04-01' and sale_date < '{before}'), 0)"
            f" - coalesce((select sum(amount) from ledger_payments where customer_key = '{key}'"
            f" and pay_date >= '2026-04-01' and pay_date < '{before}'), 0);", **as_owner))

    data = pg.owner(call("ledger_statement_data", "2026-04-01", "2026-04-30"))
    custs = {c["name"]: c for c in data["customers"]}
    assert "Retail Roadways" in custs                                 # bulk customers left out
    assert not {"Demo Power Ltd", "Twin Steel Ltd", "Crew One Logistics"} & set(custs)
    road = custs["Retail Roadways"]
    assert (road["title"], road["bill_address"], road["key"]) == ("Retail Roadways (Demo)", "Testpur.", key)
    assert float(road["opening"]) == 2500
    assert {(s["product"], s["bill_no"]) for s in data["sales"]} >= {("HSD", "3"), ("MS", "1"), ("OTHER", "LUBE/001")}
    assert all("key" in s for s in data["sales"]) and data["payments"]

    mid = pg.owner(call("ledger_statement_data", "2026-04-03", "2026-04-03"))
    opening_of = lambda d: {c["name"]: float(c["opening"]) for c in d["customers"]}["Retail Roadways"]
    assert opening_of(mid) == expected("2026-04-03") == 2500 + 18000 + 1000

    # month-end: save the balance as May's opening; May statements start from it
    res = pg.owner(call("ledger_opening_save", "2026-05-17"))
    assert res["month"] == "2026-05-01" and res["customers"] >= 1
    row = pg.owner(f"select to_jsonb(o) from ledger_opening o where customer_key = '{key}' and month = '2026-05-01';")
    assert row["source"] == "app" and float(row["amount"]) == expected("2026-05-01")
    may = pg.owner(call("ledger_statement_data", "2026-05-01", "2026-05-31"))
    assert opening_of(may) == float(row["amount"])
    # saving again ignores May's own opening and gives the same figure
    pg.owner(call("ledger_opening_save", "2026-05-01"))
    again = pg.owner(f"select to_jsonb(o) from ledger_opening o where customer_key = '{key}' and month = '2026-05-01';")
    assert float(again["amount"]) == float(row["amount"])

    err = pg.fails(call("ledger_statement_data", "2026-04-02", "2026-04-01"), **as_owner)
    assert "From date on or before" in err
    assert "at most 400 days" in pg.fails(call("ledger_statement_data", "2026-01-01", "2027-06-01"), **as_owner)
    assert "permission denied" in pg.fails(call("ledger_statement_data", "2026-04-01", "2026-04-30"), anon=True)
    assert "permission denied" in pg.fails(call("ledger_opening_save", "2026-05-01"), anon=True)
    assert "permission denied" in pg.fails(call("ledger_balance_before", key, "2026-05-01"), anon=True)
    for fn in (call("ledger_statement_data", "2026-04-01", "2026-04-30"), call("ledger_opening_save", "2026-05-01")):
        assert "member" in pg.fails(fn, user=STRANGER, email="stranger@example.com").lower()

    pg.ok(call("ledger_setting_set", "statement_stamp", {"data_url": "data:image/png;base64,AA"}), **as_owner)
    assert pg.owner(call("ledger_setting_get", "statement_stamp"))["data_url"].endswith("AA")


def test_statement_layout_from_the_workbook(pg):
    layout = {"cols": [12.16, 14.16, 10, 19.83, 17.16, 14.5, 18.5],
              "bill": [0.33, 12.66, 12.5, 16.16, 13.16, 11.66, 15.5, 13.83], "head": 21.75, "row": 20}
    p = payload()
    p["customers"] = p["customers"] + [{"name": "Retail Roadways", "ledger": "Roadways", "layout": layout}]
    pg.owner(call("ledger_import_master", "Master Ledger v6.xlsm", p))
    data = pg.owner(call("ledger_statement_data", "2026-04-01", "2026-04-30"))
    road = {c["name"]: c for c in data["customers"]}["Retail Roadways"]
    assert road["layout"] == layout
    # an upload without it (an older file) keeps what the app has
    pg.owner(call("ledger_import_master", "Master Ledger v7.xlsm", payload()))
    data = pg.owner(call("ledger_statement_data", "2026-04-01", "2026-04-30"))
    assert {c["name"]: c for c in data["customers"]}["Retail Roadways"]["layout"] == layout


def test_payments_from_the_payments_app(pg):
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    pg.owner(call("ledger_import_master", "Master Ledger v8.xlsm", payload()))
    key = "retail roadways"
    rows = [
        # already in Master Paid? payload() has Demo Power 50000 on 04-05
        {"ref": "hdfc:1", "pay_date": "2026-04-05", "customer": "Demo Power Ltd", "amount": 50000, "mode": "HDFC"},
        {"ref": "hdfc:2", "pay_date": "2026-04-07", "customer": "retail  roadways", "amount": 1500.5, "mode": "UPI"},
        {"ref": "man:3", "pay_date": "2026-04-08", "customer": "Nobody Yet", "amount": 200, "mode": "Cash"},
    ]
    checks = pg.owner(call("ledger_payments_app_check", rows))
    assert [(c["ref"], c["state"], c["known"]) for c in checks] == [
        ("hdfc:1", "in_excel", True), ("hdfc:2", "new", True), ("man:3", "new", False)]

    def balance():
        return float(pg.ok(f"select ledger_balance_before('{key}', '2026-04-30');", **as_owner))
    before = balance()
    res = pg.owner(call("ledger_payments_app_log", rows[1:] + [
        {"ref": "bad:1", "pay_date": "2026-04-08", "customer": "", "amount": 5},        # left out
        {"ref": "bad:2", "pay_date": "2026-04-08", "customer": "X", "amount": 0}]))
    assert res["added"] == 2 and res["sent"] == 4
    assert pg.owner(call("ledger_payments_app_log", rows[1:]))["added"] == 0         # once only
    assert balance() == before - 1500.5
    assert pg.owner(call("ledger_payments_app_check", rows))[1]["state"] == "logged"
    listed = pg.owner(call("ledger_payments_app_list"))
    assert [p["ref"] for p in listed] == ["man:3", "hdfc:2"]
    assert pg.owner(call("ledger_imports_list", 1))[0]["kind"] == "payments_app"

    # the Mac logs hdfc:2 into Master Paid; the next upload drops the app's copy (counted once)
    p = payload()
    p["payments"] = p["payments"] + [{"pay_date": "2026-04-07", "customer": "Retail Roadways", "amount": 1500.5, "seq": 9}]
    res = pg.owner(call("ledger_import_master", "Master Ledger v9.xlsm", p))
    assert (res["app_payments_in_excel"], res["app_payments_open"]) == (1, 1)
    assert balance() == before - 1500.5
    assert [p["ref"] for p in pg.owner(call("ledger_payments_app_list"))] == ["man:3"]

    # remove touches only payments-app rows
    master_id = pg.ok("select id from ledger_payments where source = 'master_ledger' limit 1;", **as_owner)
    pg.ok(f"select ledger_payments_app_delete({master_id});", **as_owner)
    assert pg.ok(f"select count(*) from ledger_payments where id = {master_id};", **as_owner) == "1"
    left = pg.owner(call("ledger_payments_app_list"))[0]["id"]
    pg.ok(f"select ledger_payments_app_delete({left});", **as_owner)
    assert pg.owner(call("ledger_payments_app_list")) == []

    for fn in (call("ledger_payments_app_check", rows), call("ledger_payments_app_log", rows), call("ledger_payments_app_list")):
        assert "permission denied" in pg.fails(fn, anon=True)
        assert "member" in pg.fails(fn, user=STRANGER, email="stranger@example.com").lower()


def test_new_year_workbook_keeps_last_years_payments(pg):
    """A new financial year's workbook starts with an empty Master Paid: its
    upload replaces that year's payments only, last year's stay."""
    as_owner = {"user": OWNER, "email": "owner@example.com"}

    def paid(fy=None):
        where = "source = 'master_ledger'" + (f" and ledger_fy(pay_date) = '{fy}'" if fy else "")
        return pg.ok(f"select count(*) || '/' || coalesce(sum(amount), 0) from ledger_payments where {where};", **as_owner)

    pg.owner(call("ledger_import_master", "Master Ledger FY 2026-27.xlsm", payload(fy_from="2026-04-01")))
    assert paid("2026-27") == "2/50300"

    # the new year's file: no payments yet, then its first one
    pg.owner(call("ledger_import_master", "Master Ledger FY 2027-28.xlsm", payload(fy_from="2027-04-01", payments=[])))
    assert paid("2026-27") == "2/50300" and paid("2027-28") == "0/0"
    nxt = [{"pay_date": "2027-04-02", "customer": "Demo Power Ltd", "amount": 700, "seq": 1}]
    pg.owner(call("ledger_import_master", "Master Ledger FY 2027-28.xlsm", payload(fy_from="2027-04-01", payments=nxt)))
    assert paid("2026-27") == "2/50300" and paid("2027-28") == "1/700"

    # a correction uploaded from last year's file replaces only last year's
    old = payload(fy_from="2026-04-01")
    old["payments"] = old["payments"][:1]
    pg.owner(call("ledger_import_master", "Master Ledger FY 2026-27.xlsm", old))
    assert paid("2026-27") == "1/50000" and paid("2027-28") == "1/700"

    # an upload that says nothing about its year and has no payments removes none
    pg.owner(call("ledger_import_master", "Old app.xlsm", payload(payments=[])))
    assert paid() == "2/50700"

    # the new year's file with its payment gone empties only that year (and
    # leaves the database as the other tests expect it)
    pg.owner(call("ledger_import_master", "Master Ledger FY 2027-28.xlsm", payload(fy_from="2027-04-01", payments=[])))
    assert paid("2027-28") == "0/0"
    pg.owner(call("ledger_import_master", "Master Ledger FY 2026-27.xlsm", payload(fy_from="2026-04-01")))
    assert paid() == "2/50300"


def test_discard_and_dashboard(pg):
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    pg.owner(call("ledger_import_master", "Master Ledger v10.xlsm", payload()))
    rows = [{"ref": "test:1", "pay_date": "2026-04-07", "customer": "Retail Roadways", "amount": 1},
            {"ref": "test:2", "pay_date": "2026-04-07", "customer": "Retail Roadways", "amount": 2}]
    pg.owner(call("ledger_payments_app_log", rows[1:]))
    # discard one never logged and one already logged (it comes back out of the ledger)
    for r in rows:
        pg.ok(call("ledger_payments_app_discard", r["ref"], r["pay_date"], r["customer"], r["amount"]), **as_owner)
    assert [c["state"] for c in pg.owner(call("ledger_payments_app_check", rows))] == ["discarded", "discarded"]
    assert pg.owner(call("ledger_payments_app_log", rows))["added"] == 0
    assert pg.ok("select count(*) from ledger_payments where source_ref like 'test:%';", **as_owner) == "0"
    pg.ok(call("ledger_payments_app_restore", "test:1"), **as_owner)
    assert pg.owner(call("ledger_payments_app_log", rows))["added"] == 1
    assert "permission denied" in pg.fails(call("ledger_payments_app_discard", "x", None, "", None), anon=True)
    assert pg.ok("select count(*) from ledger_payments_app_discarded;", user=STRANGER, email="stranger@example.com") == "0"

    d = pg.owner(call("ledger_dashboard", "2026-04-01", "2026-04-30"))
    sales = {(s[1], s[2]): s for s in d["sales"]}
    got = [0.0, 0]
    for x in d["sales"]:
        if x[1] == "HSD" and x[2] == "demo power ltd":
            got = [got[0] + float(x[4]), got[1] + x[5]]
    want = pg.ok("select sum(amount) || ',' || count(*) from ledger_sales where product = 'HSD'"
                 " and customer_key = 'demo power ltd' and sale_date between '2026-04-01' and '2026-04-30';", **as_owner)
    assert got == [float(want.split(',')[0]), int(want.split(',')[1])]
    top = float(pg.ok("select max(rate) from ledger_sales where product = 'HSD' and sale_date = '2026-04-01';", **as_owner))
    assert ["2026-04-01", "HSD", top] in [[r[0], r[1], float(r[2])] for r in d["rsp"]]
    assert any(p[1] == "demo power ltd" and float(p[2]) == 50000 for p in d["payments"])
    kinds = {(o[0], o[1]): float(o[2]) for o in d["outstanding"]}
    assert ("g", "Demo_Bulk") in kinds and ("c", "retail roadways") in kinds
    # Demo_Bulk: opening 1000 + member sales since 01-04 − payments (+TDS/shortage)
    # (the sheet's period starts 2026-04-01; nothing after today)
    today = "(now() at time zone 'Asia/Kolkata')::date"
    expect = float(pg.ok("select 1000 + (select coalesce(sum(amount - coalesce(tds,0) - coalesce(shortage,0)),0) from ledger_sales where customer_key = 'demo power ltd'"
                         f" and sale_date between '2026-04-01' and {today})"
                         " - (select coalesce(sum(amount + coalesce(tds,0) + coalesce(shortage,0)),0) from ledger_payments"
                         f" where customer_key = 'demo power ltd' and pay_date between '2026-04-01' and {today});", **as_owner))
    assert kinds[("g", "Demo_Bulk")] == expect
    assert "at most two years" in pg.fails(call("ledger_dashboard", "2024-01-01", "2026-04-30"), **as_owner)
    assert "member" in pg.fails(call("ledger_dashboard", "2026-04-01", "2026-04-30"), user=STRANGER, email="stranger@example.com").lower()


def test_customer_ledgers(pg):
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    p = payload()
    p["groups"][0] = dict(p["groups"][0], layout={"cols": [12.16, 12.16, 11.5]})
    pg.owner(call("ledger_import_master", "Master Ledger v11.xlsm", p))
    g = pg.owner(call("ledger_account", None, "Demo_Bulk", None, None))
    assert g["kind"] == "bulk" and g["group"]["layout"] == {"cols": [12.16, 12.16, 11.5]}
    assert g["group"]["kind"] == "po" and float(g["group"]["opening"]) == 1000
    # the Unit typed on a *_Bulk payment row comes back with the payment (trimmed, upper case)
    assert [p["unit"] for p in g["payments"]] == ["UNIT 1"]
    # how it was paid (Master Paid's mode) comes back too, for the statement lines
    assert [p["mode"] for p in g["payments"]] == ["HDFC 1010"]
    assert [m["name"] for m in g["members"]] == ["Demo Power Ltd"]
    want = pg.ok("select count(*) from ledger_sales s join ledger_customers c using (customer_key)"
                 " where c.bulk_group = 'Demo_Bulk' and s.sale_date >= '2026-04-01';", **as_owner)
    assert len(g["sales"]) == int(want) and all("remarks" in s and "unit" in s for s in g["sales"])
    assert all({"tds", "shortage", "remarks"} <= set(x) for x in g["payments"])
    # an upload without widths keeps them
    pg.owner(call("ledger_import_master", "Master Ledger v12.xlsm", payload()))
    assert pg.owner(call("ledger_account", None, "Demo_Bulk", None, None))["group"]["layout"] == {"cols": [12.16, 12.16, 11.5]}

    r = pg.owner(call("ledger_account", "retail roadways", None, "2026-04-01", "2026-04-30"))
    assert r["kind"] == "retail" and r["customer"]["name"] == "Retail Roadways"
    assert float(r["customer"]["opening"]) == float(pg.ok("select ledger_balance_before('retail roadways', '2026-04-01');", **as_owner))
    assert all(s["key"] == "retail roadways" and "2026-04-01" <= s["sale_date"] <= "2026-04-30" for s in r["sales"])
    assert r["first"] is not None
    assert all({"mode", "remarks"} <= set(x) for x in r["payments"])
    assert "No customer" in pg.fails(call("ledger_account", "nobody", None, "2026-04-01", "2026-04-30"), **as_owner)

    # Payments -> By mode: every payment of the dates, with its mode and the ledger's name
    rows = pg.owner(call("ledger_payments_range", "2026-04-01", "2026-04-30"))
    demo = [x for x in rows if x["key"] == "demo power ltd"]
    assert demo and demo[0]["mode"] == "HDFC 1010" and demo[0]["customer"] == "Demo Power Ltd"
    assert all("2026-04-01" <= x["pay_date"] <= "2026-04-30" and {"amount", "remarks", "source"} <= set(x) for x in rows)
    assert pg.owner(call("ledger_payments_range", "2020-01-01", "2020-01-31")) == []
    assert "two years" in pg.fails(call("ledger_payments_range", "2024-01-01", "2026-04-30"), **as_owner)
    assert "From date" in pg.fails(call("ledger_payments_range", "2026-04-30", "2026-04-01"), **as_owner)
    assert "permission denied" in pg.fails(call("ledger_payments_range", "2026-04-01", "2026-04-30"), anon=True)
    assert "No bulk ledger" in pg.fails(call("ledger_account", None, "Nope_Bulk", None, None), **as_owner)
    assert "permission denied" in pg.fails(call("ledger_account", None, "Demo_Bulk", None, None), anon=True)
    assert "member" in pg.fails(call("ledger_account", None, "Demo_Bulk", None, None), user=STRANGER, email="stranger@example.com").lower()


# ---------------------------------------------------------------------------
# Quotes: Tanker Billing import and the PI Log
# ---------------------------------------------------------------------------
def _tb_payload(**over):
    p = {
        "customers": [
            {"company": "Demo Power Ltd", "hsd_rate": 90.5, "address": ["At- Demo", "Testpur", "GSTIN: 00DEMO"],
             "payment": ["Payment Details:", "Account No. – 0000", "IFSC Code – DEMO0", "Branch Name – DEMO", "Beneficiary Name – Demo"],
             "po_label": "P.O. No.:", "po_no": "DP-1", "price_tier": "Bulk Price"},
            {"company": "Crew One Logistics", "hsd_rate": 91, "address": ["Camp", "", ""], "payment": [], "price_tier": "HSD RSP"},
        ],
        "data": {"rate_card": [{"tier": "HSD RSP", "rate": 91, "rsp_offset": None}], "xp": {"points": 40, "tds": 0.1, "net": 36},
                 "hsd_rsp": 91, "quote": {"valid_till": "Next revision"}, "texts": {"quotation": {}, "proforma": {}}},
        "images": {"pi_stamp": "data:image/png;base64,AAAA", "quote_letterhead": "not a picture"},
        "pi_log": [
            {"log_id": 1, "pi_no": "PI/2026-27/001", "pi_date": "2026-08-17", "valid_to": "2026-08-31", "customer": "Demo Power Ltd",
             "qty": 12000, "rate": 90, "rsp": 91, "grand_total": 1080000, "points": 0, "words": "Rupees Ten Lakh Eighty Thousand Only",
             "printed_at": "2026-08-17T08:43:03+05:30", "printed_by": "Excel user"},
            {"log_id": 2, "pi_no": "PI/2026-27/002", "pi_date": "2026-08-20", "customer": "Crew One Logistics", "qty": 3000, "rate": 91},
        ],
    }
    p.update(over)
    return p


def test_tanker_billing_import_and_pi_log(pg):
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    res = pg.owner(call("ledger_tanker_import", "Tanker Billing.xlsm", _tb_payload()))
    assert (res["customers"], res["pi_new"], res["pi_updated"], res["pi_kept"], res["images"]) == (2, 2, 0, 0, 1)
    tanker = pg.owner(call("ledger_tanker_list"))
    assert [t["company"] for t in tanker] == ["Demo Power Ltd", "Crew One Logistics"]
    assert tanker[0]["po_no"] == "DP-1"
    tb = pg.owner(call("ledger_setting_get", "tanker_billing"))
    assert tb["hsd_rsp"] == 91 and tb["file_name"] == "Tanker Billing.xlsm" and tb["by_email"] == "owner@example.com"
    assert pg.owner(call("ledger_setting_get", "pi_stamp"))["data_url"].startswith("data:image/png")
    assert pg.ok("select ledger_setting_get('quote_letterhead') is null;", **as_owner) == "t"     # not a picture: skipped
    log = pg.owner(call("ledger_pi_list"))
    assert [(r["id"], r["pi_no"], r["source"]) for r in log] == [(1, "PI/2026-27/001", "workbook"), (2, "PI/2026-27/002", "workbook")]
    assert "pi_key" not in log[0]

    # Print & Log PI: a new PI No. gets the next Log ID
    pi = {"pi_no": "PI/2026-27/003", "pi_date": "2026-11-03", "valid_to": "2026-11-15", "customer": "Demo Power Ltd",
          "gstin": "GSTIN: 00DEMO", "place": "Odisha (21)", "po_no": "DP-1", "description": "High Speed Diesel (HSD)",
          "hsn": "27101930", "qty": 40000, "rate": 90, "rsp": 91, "sub_total": 3600000, "round_off": 0, "grand_total": 3600000,
          "points": 0, "words": "Rupees Thirty Six Lakh Only", "contact": "Contact Person / Mob:",
          "doc": {"address": ["At- Demo", "Testpur", "GSTIN: 00DEMO"], "payment": []}}
    res = pg.owner(call("ledger_pi_save", pi, False))
    assert res["status"] == "logged" and res["row"]["id"] == 3 and res["row"]["printed_by"] == "owner@example.com"
    assert res["row"]["doc"]["address"][0] == "At- Demo"

    # the same PI No. (case and spaces ignored) comes back as "exists" until replacing is asked for
    again = dict(pi, pi_no=" pi/2026-27/003 ", qty=30000, grand_total=2700000)
    res = pg.owner(call("ledger_pi_save", again, False))
    assert res["status"] == "exists" and res["existing"]["id"] == 3 and float(res["existing"]["qty"]) == 40000
    res = pg.owner(call("ledger_pi_save", again, True))
    assert res["status"] == "replaced" and res["row"]["id"] == 3 and float(res["row"]["qty"]) == 30000
    assert len(pg.owner(call("ledger_pi_list"))) == 3

    for bad, msg in [({"pi_no": " "}, "Proforma Invoice No. is blank"), ({"customer": ""}, "Buyer is blank"),
                     ({"qty": 0}, "Quantity is missing or zero")]:
        assert msg in pg.fails(call("ledger_pi_save", {**pi, "pi_no": "PI/X/9", **bad}, False), **as_owner)

    # an import again: Excel's own PIs refresh, a PI made in the app is kept
    p = _tb_payload(customers=[], images={})
    p["pi_log"][0]["qty"] = 15000
    p["pi_log"].append({"log_id": 3, "pi_no": "PI/2026-27/003", "pi_date": "2026-11-03", "customer": "Someone else", "qty": 1})
    p["pi_log"].append({"log_id": 3, "pi_no": "PI/2026-27/004", "pi_date": "2026-11-04", "customer": "Crew One Logistics", "qty": 5})
    p["data"]["pi_check"] = {"differ": [{"pi_no": "PI/2026-27/003"}], "missing_in_excel": [], "excel_nos": ["PI/2026-27/001"]}
    res = pg.owner(call("ledger_tanker_import", "Tanker Billing v2.xlsm", p))
    assert (res["customers"], res["pi_new"], res["pi_updated"], res["pi_kept"]) == (0, 1, 1, 1)   # 002 unchanged
    assert pg.owner(call("ledger_setting_get", "tanker_billing"))["pi_check"]["excel_nos"] == ["PI/2026-27/001"]
    counts = pg.owner(call("ledger_imports_list", 1))[0]["counts"]
    assert (counts["pi_differ"], counts["pi_not_in_excel"]) == (1, 0)
    log = {r["pi_no"].upper(): r for r in pg.owner(call("ledger_pi_list"))}
    assert float(log["PI/2026-27/001"]["qty"]) == 15000
    assert log["PI/2026-27/003"]["customer"] == "Demo Power Ltd" and log["PI/2026-27/003"]["source"] == "app"
    assert log["PI/2026-27/004"]["id"] == 4                     # its Log ID 3 was taken
    assert len(pg.owner(call("ledger_tanker_list"))) == 2        # no customers in the file: Tanker Master left alone

    pg.ok(call("ledger_pi_delete", 4), **as_owner)
    assert "No PI Log entry" in pg.fails(call("ledger_pi_delete", 4), **as_owner)

    # stamps for the quotation / proforma can be changed in the app
    pg.ok(call("ledger_setting_set", "quote_stamp", {"data_url": "data:image/png;base64,BB"}), **as_owner)
    assert pg.owner(call("ledger_setting_get", "quote_stamp"))["data_url"].endswith("BB")

    imports = pg.owner(call("ledger_imports_list", 1))
    assert imports[0]["kind"] == "tanker_billing" and imports[0]["counts"]["pi_new"] == 1
    assert "Nothing to import" in pg.fails(call("ledger_tanker_import", "x.xlsm", {"customers": []}), **as_owner)

    for fn in ("select ledger_pi_list();", "select ledger_pi_delete(1);"):
        assert "permission denied" in pg.fails(fn, anon=True)
    assert "not on the ledger members list" in pg.fails("select ledger_pi_list();", user=STRANGER, email="stranger@example.com")
    assert pg.ok("select count(*) from ledger_proforma;", user=STRANGER, email="stranger@example.com") == "0"


def test_tanker_import_counts_only_real_changes(pg):
    p = _tb_payload(customers=[], images={})
    p["pi_log"] = [{"log_id": 50, "pi_no": "PI/2030-31/001", "pi_date": "2030-05-01", "customer": "Demo Power Ltd", "qty": 10, "rate": 90}]
    assert pg.owner(call("ledger_tanker_import", "a.xlsm", p))["pi_new"] == 1
    res = pg.owner(call("ledger_tanker_import", "a.xlsm", p))                 # the same file again
    assert (res["pi_new"], res["pi_updated"]) == (0, 0)
    p["pi_log"][0]["qty"] = 11
    assert pg.owner(call("ledger_tanker_import", "a.xlsm", p))["pi_updated"] == 1


def test_loans_and_emi(pg):
    """Loans & EMI: one row per loan, EMIs marked not paid on their own, kept when a schedule is added again."""
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    rows = [{"n": n, "date": f"2026-0{n}-05", "emi": 11000, "principal": 10000, "interest": 1000, "closing": 30000 - 10000 * n}
            for n in (1, 2, 3)]
    loan = {"lan": "L-1", "bank": "HDFC", "veh": "OD01T1111", "kind": "truck", "amount": 30000, "emi": 11000,
            "tenure": 3, "dueDay": 5, "rows": rows}
    assert pg.owner(call("ledger_loan_save", loan)) == {"lan": "L-1"}
    pg.owner(call("ledger_loan_save", dict(loan, lan="L-2", veh="OD01C2222", kind="car")))
    assert pg.owner("select public.ledger_loan_mark('L-1', 3, true);") == [3]
    assert pg.owner("select public.ledger_loan_mark('L-1', 1, true);") == [1, 3]
    assert pg.owner("select public.ledger_loan_mark('L-1', 3, false);") == [1]
    got = {x["lan"]: x for x in pg.owner(call("ledger_loans_list"))}
    assert got["L-1"]["unpaid"] == [1] and got["L-1"]["veh"] == "OD01T1111" and len(got["L-1"]["rows"]) == 3
    assert got["L-1"]["updated_by"] == "owner@example.com" and got["L-2"]["kind"] == "car"
    # the schedule again: what's marked not paid stays; renamed: it moves with it
    pg.owner(call("ledger_loan_save", dict(loan, emi=11050)))
    pg.owner(call("ledger_loan_save", dict(loan, lan="L-1A"), None, "L-1"))
    got = {x["lan"]: x for x in pg.owner(call("ledger_loans_list"))}
    assert set(got) == {"L-1A", "L-2"} and got["L-1A"]["unpaid"] == [1]
    assert "already saved" in pg.fails(call("ledger_loan_save", dict(loan, lan="L-2"), None, "L-1A"), **as_owner)
    assert "no EMIs" in pg.fails(call("ledger_loan_save", dict(loan, rows=[])), **as_owner)
    assert "account" in pg.fails(call("ledger_loan_save", dict(loan, lan=" ")), **as_owner)
    assert "No loan" in pg.fails("select public.ledger_loan_mark('nope', 1, true);", **as_owner)
    pg.ok(call("ledger_loan_delete", "L-2"), **as_owner)
    assert [x["lan"] for x in pg.owner(call("ledger_loans_list"))] == ["L-1A"]
    assert "No loan" in pg.fails(call("ledger_loan_delete", "L-2"), **as_owner)
    # members only
    assert "permission denied" in pg.fails(call("ledger_loans_list"), anon=True)
    assert "member" in pg.fails(call("ledger_loans_list"), user=STRANGER, email="stranger@example.com").lower()
    # the table itself: row security shows a non-member nothing
    assert pg.ok("select count(*) from public.ledger_loans;", user=STRANGER, email="stranger@example.com").strip().splitlines()[-1].strip() == "0"


def test_register_workbooks_and_tank_log(pg):
    """Register: one row per workbook and month; the tank log is added to, never replaced."""
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    dsr = {"month": "2026-11", "products": {"MS": {"open": 5000, "days": []}}}
    assert pg.owner(call("ledger_register_import", "dsr", "E-DSR.xlsx", dsr, {})) == {"key": "dsr:2026-11", "month": "2026-11", "mornings": 0}
    stock = {"month": "2026-11", "products": {"MS": {"openShortage": 100, "actual": [4390]}}}
    got = pg.owner(call("ledger_register_import", "stock", "Stock Register.xlsm", stock, {"2026-11-02|mac": {"MS": 4390}}))
    assert got == {"key": "stock:2026-11", "month": "2026-11", "mornings": 1}
    pg.owner(call("ledger_register_import", "dipchart", "DIP Chart.xlsm", {"chart": [[1, 11.97]], "reading": {"date": "2026-11-12"}},
                  {"2026-11-12|chart": {"MS": 7363.22, "HSD1": 7325.24, "HSD2": 7553.7}, "2026-11-02|mac": {"MS": 4391}}))
    # the same month again replaces it
    pg.owner(call("ledger_register_import", "stock", "Stock Register.xlsm", dict(stock, products={"MS": {"openShortage": 90}}), {}))
    allr = pg.owner(call("ledger_register_get"))
    assert sorted(allr) == ["dipchart", "dsr:2026-11", "stock:2026-11", "tanklog"]
    assert allr["stock:2026-11"]["data"]["products"]["MS"] == {"openShortage": 90}
    assert allr["tanklog"]["data"] == {"2026-11-02|mac": {"MS": 4391}, "2026-11-12|chart": {"MS": 7363.22, "HSD1": 7325.24, "HSD2": 7553.7}}
    assert allr["dsr:2026-11"]["file_name"] == "E-DSR.xlsx" and allr["dsr:2026-11"]["updated_by"] == "owner@example.com"
    # what isn't accepted
    assert "month" in pg.fails(call("ledger_register_import", "dsr", "x.xlsx", {"products": {}}, {}), **as_owner)
    assert "month" in pg.fails(call("ledger_register_import", "stock", "x.xlsm", {"month": "2026-13"}, {}), **as_owner)
    assert "Unknown register workbook" in pg.fails(call("ledger_register_import", "tanker", "x.xlsm", {}, {}), **as_owner)
    assert "Bad tank log entry" in pg.fails(call("ledger_register_import", "dipchart", "x.xlsm", {"chart": []}, {"2026-11-02|other": {}}), **as_owner)
    # what's typed on the Register: dips and the testing adjustment, per month
    assert pg.owner(call("ledger_register_save", "dips:2026-11", {"HSD": {"1": [181.2, 147.3]}})) == {"key": "dips:2026-11"}
    pg.owner(call("ledger_register_save", "adjust:2026-11", {"open": {"HSD": 490}, "actual": {"HSD": {"4": 40}}}))
    pg.owner(call("ledger_register_save", "adjust:2026-11", {"open": {"HSD": 500}}))
    pg.owner(call("ledger_register_save", "inspections", {"dates": ["2026-11-20"]}))        # IOCL's inspection days
    allr = pg.owner(call("ledger_register_get"))
    assert allr["dips:2026-11"]["data"] == {"HSD": {"1": [181.2, 147.3]}} and allr["adjust:2026-11"]["data"] == {"open": {"HSD": 500}}
    assert "Unknown register entry" in pg.fails(call("ledger_register_save", "dsr:2026-11", {}), **as_owner)
    assert pg.owner(call("ledger_register_get"))["inspections"]["data"] == {"dates": ["2026-11-20"]}
    assert "Unknown register entry" in pg.fails(call("ledger_register_save", "dips:2026-13", {}), **as_owner)
    assert "Nothing to save" in pg.fails(call("ledger_register_save", "dips:2026-11", []), **as_owner)
    # members only
    assert "member" in pg.fails(call("ledger_register_save", "dips:2026-11", {}), user=STRANGER, email="stranger@example.com").lower()
    assert "permission denied" in pg.fails(call("ledger_register_get"), anon=True)
    assert "member" in pg.fails(call("ledger_register_get"), user=STRANGER, email="stranger@example.com").lower()
    assert pg.ok("select count(*) from public.ledger_register;", user=STRANGER, email="stranger@example.com").strip().splitlines()[-1].strip() == "0"


def test_credit_notes_and_their_log(pg):
    """Bank Pay credit notes: logged once per number (as the macro), reprints counted, the workbook's log imported."""
    as_owner = {"user": OWNER, "email": "owner@example.com"}
    row = {"Credit Note No.": "BNK/001", "Customer": "Demo Power Ltd", "Amount Paid (₹)": 5000000, "Credit Amount (₹)": 18000}
    cn = {"cn_no": "BNK/001", "cn_date": "2026-11-12", "customer": "Demo Power Ltd", "credit": 18000, "row": row,
          "doc": {"inputs": {"E24": 5000000}}}
    res = pg.owner(call("ledger_cn_save", cn))
    assert res["status"] == "logged" and res["row"]["id"] == 1 and res["row"]["row"]["Log ID"] == 1
    assert res["row"]["source"] == "app" and res["row"]["printed_by"] == "owner@example.com"
    again = pg.owner(call("ledger_cn_save", dict(cn, cn_no=" bnk/001 ")))           # the same number: refused, not replaced
    assert again["status"] == "exists" and again["existing"]["credit"] == 18000
    assert "customer" in pg.fails(call("ledger_cn_save", dict(cn, cn_no="BNK/002", customer=" ")), **as_owner)
    assert "credit amount" in pg.fails(call("ledger_cn_save", dict(cn, cn_no="BNK/002", credit=0)), **as_owner)
    assert "Credit Note No." in pg.fails(call("ledger_cn_save", dict(cn, cn_no="")), **as_owner)
    assert pg.owner(call("ledger_cn_reprinted", 1))["reprints"] == 1
    assert pg.owner(call("ledger_cn_reprinted", 1))["reprints"] == 2
    # the workbook's log: its notes come in; the app's BNK/001 stays the app's
    p = _tb_payload(cn_log=[
        {"log_id": 1, "cn_no": "BNK/001", "cn_date": "2026-11-01", "customer": "Someone Else", "credit": 1, "row": {}},
        {"log_id": 2, "cn_no": "BNK/002", "cn_date": "2026-11-05", "customer": "Crew One Logistics", "credit": 3600,
         "printed_at": "2026-11-05T10:00:00+05:30", "printed_by": "Excel user", "reprints": 1, "row": {"Credit Note No.": "BNK/002"}},
    ], images={"cn_stamp": "data:image/png;base64,AAAA", "cn_letterhead": "data:image/png;base64,BBBB"})
    out = pg.owner(call("ledger_tanker_import", "Tanker Billing v9.xlsm", p))
    assert out["cn"] == 1 and out["cn_kept"] == 1 and out["images"] == 2
    log = {r["cn_no"]: r for r in pg.owner(call("ledger_cn_list"))}
    assert log["BNK/001"]["customer"] == "Demo Power Ltd" and log["BNK/001"]["source"] == "app"
    assert log["BNK/002"]["source"] == "workbook" and log["BNK/002"]["reprints"] == 1 and float(log["BNK/002"]["credit"]) == 3600
    assert pg.owner(call("ledger_setting_get", "cn_stamp"))["data_url"].startswith("data:image/png")
    # the stamps that can be changed in the app
    pg.ok(call("ledger_setting_set", "letter_stamp", {"data_url": "data:image/png;base64,CCCC", "name": "s.png"}), **as_owner)
    pg.ok(call("ledger_setting_set", "cn_stamp", {"data_url": "data:image/png;base64,DDDD", "name": "s.png"}), **as_owner)
    # the bank details on the poster by the dispensers
    pg.ok(call("ledger_setting_set", "bank_details", {"details": {"account": "000111222333", "ifsc": "ABCD0123456"}}), **as_owner)
    assert pg.owner(call("ledger_setting_get", "bank_details"))["details"]["ifsc"] == "ABCD0123456"
    assert "Unknown setting" in pg.fails(call("ledger_setting_set", "bank_detail", {"x": 1}), **as_owner)
    # each customer's bill setup (Shivaay Logistics: a page per vehicle tag — JSW, 700 Acre, …)
    pg.ok(call("ledger_setting_set", "bill_setups", {"customers": {"shivaay logistics": {"split": "tag", "period": "month", "products": ["HSD"], "tags": {"OD15AF5510": "JSW"}}}}), **as_owner)
    assert pg.owner(call("ledger_setting_get", "bill_setups"))["customers"]["shivaay logistics"]["tags"]["OD15AF5510"] == "JSW"
    pg.ok(call("ledger_cn_delete", 2), **as_owner)
    assert [r["cn_no"] for r in pg.owner(call("ledger_cn_list"))] == ["BNK/001"]
    assert "No credit note" in pg.fails(call("ledger_cn_delete", 2), **as_owner)
    assert "permission denied" in pg.fails(call("ledger_cn_list"), anon=True)


def test_mac_uploads_bucket(pg):
    """The bucket the Mac's sync script uploads to: private, members only (on a stand-in for Supabase Storage)."""
    src = open(os.path.join(os.path.dirname(__file__), "..", "supabase", "ledger-schema.sql"), encoding="utf-8").read()
    start = src.index("do $do$")
    block = src[start:src.index("end $do$;", start) + len("end $do$;")]
    pg.ok("""
        create schema if not exists storage;
        create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
        create table if not exists storage.objects (bucket_id text, name text);
        alter table storage.objects enable row level security;
    """)
    pg.ok(block)
    pg.ok(block)                                                    # safe to run again
    assert pg.ok("select public::text || ' ' || file_size_limit from storage.buckets where id = 'ledger-uploads';").strip().splitlines()[-1].strip() == "false 52428800"
    pols = pg.ok("select string_agg(policyname || ':' || cmd, ',' order by policyname) from pg_policies where tablename = 'objects';")
    assert "ledger_uploads_add:INSERT" in pols and "ledger_uploads_read:SELECT" in pols and "ledger_uploads_change:UPDATE" in pols and "ledger_uploads_remove:DELETE" in pols
