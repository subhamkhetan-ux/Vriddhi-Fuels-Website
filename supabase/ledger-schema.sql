-- =====================================================================
-- Vriddhi Fuels — Ledger app (/ledger/) cloud store
-- ---------------------------------------------------------------------
-- Paste this whole file into the SQL Editor of the Supabase project you
-- made for the ledger app and press Run. It is safe to run again: later
-- phases add to this file, and re-running it is how you upgrade.
--
-- Use its own project, not one of the projects your other apps use, so
-- nothing about those apps changes.
--
-- Who can see the data
--   * The public (anon / publishable) key can't read or call anything.
--   * A login alone isn't enough either: the login must also be on the
--     ledger_members list, which only this SQL Editor can change.
--       1. Authentication → Users → Add user (email + password)
--       2. Run:  select ledger_add_member('you@example.com');
--
-- Every read and write goes through the ledger_* functions below, so each
-- import is one all-or-nothing transaction.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------

-- Customer names match the way Excel matches them (case-insensitive),
-- and also ignore stray/double spaces. ledger/js/util.js normKey() is
-- the same rule in the browser.
create or replace function public.ledger_norm(p text)
returns text language sql immutable as $$
  select lower(btrim(regexp_replace(coalesce(p, ''), '[\t\n\v\f\r  ]+', ' ', 'g')));
$$;

-- Indian financial year of a date: 2026-04-01 .. 2027-03-31 -> '2026-27'.
-- Tally restarts bill numbers every April, so a bill is unique per
-- product + financial year + bill number.
create or replace function public.ledger_fy(p date)
returns text language sql immutable as $$
  select case when p is null then null else
    y::text || '-' || lpad(((y + 1) % 100)::text, 2, '0') end
  from (select case when extract(month from p) >= 4 then extract(year from p)::int
                    else extract(year from p)::int - 1 end as y) t;
$$;


-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

-- Logins allowed to use the ledger app (changed only from the SQL Editor).
create table if not exists public.ledger_members (
  user_id  uuid primary key,
  email    text not null,
  added_at timestamptz not null default now()
);

-- Every customer the app has seen (from sales, payments or the ledger).
create table if not exists public.ledger_customers (
  id           bigint generated always as identity primary key,
  name         text not null,                      -- Tally name, as in the sale sheets
  customer_key text not null unique,               -- ledger_norm(name)
  ledger       text,                               -- ledger (tab) name, e.g. 'SSM'; null = none yet
  no_ledger    boolean not null default false,     -- you said this customer needs no ledger
  bulk_group   text,                               -- the *_Bulk ledger it is billed through
  gstin        text not null default '',
  archived     boolean not null default false,     -- "Bulk Delete Ledger": hidden, history kept
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- One row per *_Bulk sheet.
--   kind 'po'       : one PO list (most Bulk sheets)
--   kind 'po_units' : one PO list per unit (UNIT 1 / UNIT 2)
--   kind 'group'    : a group ledger of several billing names, without POs
--   kind 'single'   : one company, without POs (DBL)
create table if not exists public.ledger_bulk_groups (
  code            text primary key,                -- the sheet name, e.g. 'SMC_Bulk'
  title           text not null default '',
  kind            text not null check (kind in ('po', 'po_units', 'group', 'single')),
  units           text[] not null default '{}',
  period_from     date,                            -- the sheet's "period from" date
  opening         numeric,                         -- opening balance
  opening_by_unit jsonb not null default '{}'::jsonb,
  updated_at      timestamptz not null default now()
);

-- HSD / MS / XG sales (one row per Tally bill) and Other Sale bills.
create table if not exists public.ledger_sales (
  id           bigint generated always as identity primary key,
  product      text not null check (product in ('HSD', 'MS', 'XG', 'OTHER')),
  fy           text not null,                      -- set by trigger from sale_date
  bill_no      text not null,
  sale_date    date not null,
  vehicle      text not null default '',
  qty          numeric,
  rate         numeric,
  amount       numeric,
  customer     text not null,
  customer_key text not null,                      -- set by trigger from customer
  item         text not null default '',           -- Other Sale: product name
  seq          bigint not null default 0,          -- order within the product (sheet row / DayBook order)
  -- The per-bill cells you fill in on a *_Bulk sheet:
  unit         text not null default '',           -- 'UNIT 1' / 'UNIT 2' (unit-wise PO lists)
  po_mode      text not null default 'auto' check (po_mode in ('auto', 'fixed')),
  po_fixed     text not null default '',           -- the PO when po_mode = 'fixed' ('' = no PO)
  po_user_set  boolean not null default false,     -- chosen in the app: uploads never change it
  tds          numeric,
  shortage     numeric,
  remarks      text not null default '',
  source       text not null default 'daybook' check (source in ('daybook', 'master_ledger')),
  import_id    bigint,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (product, fy, bill_no)
);
create index if not exists ledger_sales_customer_idx on public.ledger_sales (customer_key, sale_date);
create index if not exists ledger_sales_date_idx on public.ledger_sales (sale_date);

-- Payments (Master Paid). TDS / shortage / remarks come from the payment
-- rows of the *_Bulk sheets.
create table if not exists public.ledger_payments (
  id           bigint generated always as identity primary key,
  pay_date     date not null,
  customer     text not null,
  customer_key text not null,                      -- set by trigger from customer
  amount       numeric not null,
  mode         text not null default '',
  source       text not null check (source in ('master_ledger', 'payments_app', 'manual')),
  source_ref   text,
  seq          bigint not null default 0,
  tds          numeric,
  shortage     numeric,
  remarks      text not null default '',
  import_id    bigint,
  created_at   timestamptz not null default now()
);
create unique index if not exists ledger_payments_ref_uidx
  on public.ledger_payments (source, source_ref) where source_ref is not null;
create index if not exists ledger_payments_customer_idx on public.ledger_payments (customer_key, pay_date);

-- PO lists. A diesel bill gets the FIRST PO in its list that still has
-- enough litres left, so the order of the list matters (seq).
create table if not exists public.ledger_po (
  id         bigint generated always as identity primary key,
  group_code text not null references public.ledger_bulk_groups (code) on delete cascade,
  unit       text not null default '',             -- '' for single-list groups
  po_no      text not null,
  allotted   numeric not null default 0,           -- litres
  seq        int not null default 0,
  note       text not null default '',
  source     text not null default 'app' check (source in ('app', 'master_ledger')),
  created_at timestamptz not null default now()
);
create unique index if not exists ledger_po_uidx on public.ledger_po (group_code, unit, upper(po_no));
-- Use From (the *_Bulk trackers' date column): a PO is only for bills dated
-- on or after it, so adding a PO never changes the PO of a bill already
-- made. Null: every bill.
alter table public.ledger_po add column if not exists use_from date;

-- Month-opening balances (the Outstanding sheet's monthly table).
create table if not exists public.ledger_opening (
  customer_key text not null,                      -- set by trigger from customer
  month        date not null,                      -- first day of the month
  customer     text not null,
  amount       numeric not null,
  source       text not null default 'master_ledger',
  updated_at   timestamptz not null default now(),
  primary key (customer_key, month)
);

-- One row per upload (Master Ledger or DayBook), with what it changed.
create table if not exists public.ledger_imports (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('master_ledger', 'daybook')),
  file_name  text not null default '',
  counts     jsonb not null default '{}'::jsonb,
  by_email   text not null default '',
  created_at timestamptz not null default now()
);

-- Phase 4: payments logged from the /payments app are an import kind too.
alter table public.ledger_imports drop constraint if exists ledger_imports_kind_check;
alter table public.ledger_imports add constraint ledger_imports_kind_check
  check (kind in ('master_ledger', 'daybook', 'payments_app', 'tanker_billing'));

-- Phase 4: payments-app entries you chose not to count in the ledger
-- (e.g. test entries). Only the ledger's view — the payments app isn't touched.
create table if not exists public.ledger_payments_app_discarded (
  ref        text primary key,                     -- the payments app's entry_id
  pay_date   date,
  customer   text not null default '',
  amount     numeric,
  by_email   text not null default '',
  created_at timestamptz not null default now()
);

-- Phase 3: what a ledger sheet shows at the top of its statements.
alter table public.ledger_customers add column if not exists title text not null default '';        -- ledger sheet A1
alter table public.ledger_customers add column if not exists bill_address text not null default '';  -- ledger sheet Q10
-- ... and the sheet's column widths / row heights, so statements print the same size.
alter table public.ledger_customers add column if not exists layout jsonb;
alter table public.ledger_bulk_groups add column if not exists layout jsonb;       -- *_Bulk sheet column widths
-- which PO No. formula the *_Bulk sheet has (po.js): 'pick' — one PO with
-- room is taken, more than one shows "Select PO ▼" — or the earlier 'first'
alter table public.ledger_bulk_groups add column if not exists po_rule text not null default 'first';
alter table public.ledger_bulk_groups drop constraint if exists ledger_bulk_groups_po_rule_check;
alter table public.ledger_bulk_groups drop constraint if exists ledger_bulk_groups_kind_check;
alter table public.ledger_bulk_groups add constraint ledger_bulk_groups_kind_check check (kind in ('po', 'po_units', 'group', 'single'));
alter table public.ledger_bulk_groups add constraint ledger_bulk_groups_po_rule_check check (po_rule in ('first', 'pick'));
alter table public.ledger_payments add column if not exists unit text not null default '';  -- *_Bulk payment row's Unit (SMC)

-- Tanker Master (the workbook's Customers table): who gets a Daily Tanker
-- Bill, and the address / payment lines printed on it. Replaced by every
-- Master Ledger upload that has the sheet.
create table if not exists public.ledger_tanker_customers (
  company    text primary key,
  hsd_rate   numeric,
  address    text[] not null default '{}',
  payment    text[] not null default '{}',
  po_label   text not null default '',
  po_no      text not null default '',
  price_tier text not null default '',
  seq        int not null default 0,
  updated_at timestamptz not null default now()
);

-- App settings (e.g. the fuel-slip heading from the HSD Bill sheet).
create table if not exists public.ledger_settings (
  key        text primary key,
  value      jsonb not null default 'null'::jsonb,
  updated_at timestamptz not null default now()
);

-- Credit notes (the Bank Pay CrNote sheet and its XP Cr Note Log): one row
-- per note, by its Credit Note No. (case and spaces ignored); id is the
-- log's Log ID. row keeps the log's columns as the workbook names them
-- ({"Credit Note No.": …, "Amount Paid (₹)": …}); doc what the app needs
-- to make it again (reprints).
create table if not exists public.ledger_credit_notes (
  id           int primary key,
  cn_no        text not null,
  cn_key       text generated always as (lower(btrim(cn_no))) stored unique,
  cn_date      date,
  customer     text not null default '',
  credit       numeric,
  row          jsonb not null default '{}'::jsonb,
  doc          jsonb,
  printed_at   timestamptz not null default now(),
  printed_by   text not null default '',
  reprints     int not null default 0,
  last_reprint timestamptz,
  source       text not null default 'app' check (source in ('app', 'workbook'))
);

-- Register: the pump's Daily Stock Register and Stock Register, from the
-- Mac's E-DSR.xlsx, Stock Register.xlsm and DIP Chart.xlsm (read in the app,
-- ledger/js/register.js). One row per workbook and month, as the app read it:
--   dsr:YYYY-MM    the E-DSR's month (opening book stock, receipts, meter
--                  readings, testing) — the workbook is reused every month,
--                  so each month stays here once brought in
--   stock:YYYY-MM  the Stock Register's month (Actual Tank Stock, opening
--                  shortage)
--   dipchart       the DIP Chart's tank chart and this morning's reading
--   tanklog        every morning's tank stock, by 'YYYY-MM-DD|source'
--                  (source: mac = the Stock Register's Macro Log, log = the
--                  DIP Chart's Log sheet, chart = a DIP Chart reading) —
--                  added to by each import, never replaced
-- and what's typed in the app (ledger_register_save):
--   dips:YYYY-MM   dips typed over the DIP Chart's ({HSD: {"1": [181.2, 147.3]}})
--   adjust:YYYY-MM the testing adjustment: the month's opening and each
--                  day's actual testing ({open: {HSD: 490}, actual: {HSD: {"1": 30}}})
--   inspections    IOCL's inspection days ({dates: ["2026-11-20"]}): the books'
--                  variation of shortage is counted from the latest
create table if not exists public.ledger_register (
  key        text primary key,
  data       jsonb not null,
  file_name  text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
alter table public.ledger_register drop constraint if exists ledger_register_key_check;
alter table public.ledger_register add constraint ledger_register_key_check
  check (key ~ '^((dsr|stock|dips|adjust):[0-9]{4}-[0-9]{2}|dipchart|tanklog|inspections)$');

-- Loans & EMI: the vehicles' loans (our own tanker trucks, cars in the
-- firm's name), from the banks' repayment schedules. One row per loan, by
-- its account / agreement no. (lan); loan keeps it as the app reads it —
-- {lan, bank, veh, kind, note, amount, rate, rateFrom, apr?, tenure, emi,
-- dueDay, file, typed?, rows: [{n, date, emi, principal, interest,
-- closing}]}. unpaid: the EMIs marked not paid (every EMI due till today
-- counts as paid otherwise).
create table if not exists public.ledger_loans (
  lan        text primary key,
  loan       jsonb not null,
  unpaid     int[] not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

-- Quotes: the PI Log of the Tanker Billing workbook. One row per Proforma
-- Invoice made (in the app, or in Excel and brought in with Quotes → Import),
-- one per PI No. (case and spaces ignored). id is the sheet's Log ID; doc
-- keeps the customer's address / payment lines as printed, for reprints.
create table if not exists public.ledger_proforma (
  id          int primary key,
  pi_no       text not null,
  pi_key      text generated always as (lower(btrim(pi_no))) stored unique,
  pi_date     date,
  valid_to    date,
  customer    text not null default '',
  gstin       text not null default '',
  place       text not null default '',
  po_no       text not null default '',
  po_date     date,
  description text not null default '',
  hsn         text not null default '',
  qty         numeric,
  rate        numeric,
  rsp         numeric,
  sub_total   numeric,
  round_off   numeric,
  grand_total numeric,
  points      numeric,
  words       text not null default '',
  contact     text not null default '',
  printed_at  timestamptz not null default now(),
  printed_by  text not null default '',
  source      text not null default 'app' check (source in ('app', 'workbook')),
  doc         jsonb
);


-- ---------------------------------------------------------------------
-- Derived columns (kept in step by triggers)
-- ---------------------------------------------------------------------
create or replace function public.ledger_sales_derive() returns trigger
language plpgsql as $$
begin
  new.bill_no := btrim(new.bill_no);
  new.fy := public.ledger_fy(new.sale_date);
  new.customer := btrim(new.customer);
  new.customer_key := public.ledger_norm(new.customer);
  new.unit := upper(btrim(coalesce(new.unit, '')));
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists ledger_sales_derive on public.ledger_sales;
create trigger ledger_sales_derive before insert or update on public.ledger_sales
  for each row execute function public.ledger_sales_derive();

create or replace function public.ledger_payments_derive() returns trigger
language plpgsql as $$
begin
  new.customer := btrim(new.customer);
  new.customer_key := public.ledger_norm(new.customer);
  new.unit := upper(btrim(coalesce(new.unit, '')));
  return new;
end $$;
drop trigger if exists ledger_payments_derive on public.ledger_payments;
create trigger ledger_payments_derive before insert or update on public.ledger_payments
  for each row execute function public.ledger_payments_derive();

create or replace function public.ledger_customers_derive() returns trigger
language plpgsql as $$
begin
  new.name := btrim(new.name);
  new.customer_key := public.ledger_norm(new.name);
  return new;
end $$;
drop trigger if exists ledger_customers_derive on public.ledger_customers;
create trigger ledger_customers_derive before insert or update on public.ledger_customers
  for each row execute function public.ledger_customers_derive();

create or replace function public.ledger_opening_derive() returns trigger
language plpgsql as $$
begin
  new.customer := btrim(new.customer);
  new.customer_key := public.ledger_norm(new.customer);
  return new;
end $$;
drop trigger if exists ledger_opening_derive on public.ledger_opening;
create trigger ledger_opening_derive before insert or update on public.ledger_opening
  for each row execute function public.ledger_opening_derive();

create or replace function public.ledger_po_derive() returns trigger
language plpgsql as $$
begin
  new.po_no := btrim(new.po_no);
  new.unit := upper(btrim(coalesce(new.unit, '')));
  return new;
end $$;
drop trigger if exists ledger_po_derive on public.ledger_po;
create trigger ledger_po_derive before insert or update on public.ledger_po
  for each row execute function public.ledger_po_derive();


-- ---------------------------------------------------------------------
-- Members and row-level security
-- ---------------------------------------------------------------------
create or replace function public.ledger_is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and exists (select 1 from public.ledger_members m where m.user_id = auth.uid());
$$;

create or replace function public.ledger_assert_member()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.ledger_is_member() then
    raise exception 'This login is not on the ledger members list.'
      using errcode = '42501',
            hint = 'In the SQL Editor run: select ledger_add_member(''your login email'');';
  end if;
end $$;

-- SQL Editor only: allow / remove a login.
create or replace function public.ledger_add_member(p_email text)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_email text;
begin
  select u.id, u.email into v_id, v_email
  from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1;
  if v_id is null then
    return 'No login with that email yet. Create it under Authentication → Users first.';
  end if;
  insert into public.ledger_members (user_id, email) values (v_id, v_email)
  on conflict (user_id) do update set email = excluded.email;
  return 'Added ' || v_email || ' to the ledger members.';
end $$;

create or replace function public.ledger_remove_member(p_email text)
returns text language plpgsql security definer set search_path = public as $$
begin
  delete from public.ledger_members where lower(email) = lower(btrim(p_email));
  if not found then return 'That email was not on the list.'; end if;
  return 'Removed ' || btrim(p_email) || ' from the ledger members.';
end $$;

do $$
declare t text;
begin
  foreach t in array array['ledger_customers', 'ledger_bulk_groups', 'ledger_sales', 'ledger_payments',
                           'ledger_po', 'ledger_opening', 'ledger_imports', 'ledger_settings',
                           'ledger_tanker_customers', 'ledger_payments_app_discarded', 'ledger_proforma', 'ledger_loans', 'ledger_credit_notes',
                           'ledger_register'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_members', t);
    execute format('create policy %I on public.%I for all to authenticated '
                   'using ((select public.ledger_is_member())) with check ((select public.ledger_is_member()))',
                   t || '_members', t);
  end loop;
end $$;

alter table public.ledger_members enable row level security;
revoke all on public.ledger_members from public, anon, authenticated;
grant select on public.ledger_members to authenticated;
drop policy if exists ledger_members_read on public.ledger_members;
create policy ledger_members_read on public.ledger_members for select to authenticated
  using ((select public.ledger_is_member()));


-- ---------------------------------------------------------------------
-- App functions (called from /ledger/ with supabase.rpc)
-- ---------------------------------------------------------------------

create or replace function public.ledger_whoami()
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('user_id', auth.uid(),
                            'email', coalesce(auth.jwt() ->> 'email', ''),
                            'member', public.ledger_is_member());
$$;

create or replace function public.ledger_summary()
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return jsonb_build_object(
    'sales', coalesce((select jsonb_object_agg(product, jsonb_build_object('bills', n, 'last', last))
                       from (select product, count(*) as n, max(sale_date) as last
                             from ledger_sales group by product) t), '{}'::jsonb),
    'last_sale_date', (select max(sale_date) from ledger_sales),
    'master_until', (select (i.counts ->> 'sales_until')::date from ledger_imports i
                     where i.kind = 'master_ledger' order by i.id desc limit 1),
    'payments', (select count(*) from ledger_payments),
    'customers', (select count(*) from ledger_customers where not archived),
    'needs_ledger', (select count(*) from ledger_customers
                     where not archived and ledger is null and bulk_group is null and not no_ledger),
    'groups', (select count(*) from ledger_bulk_groups),
    'pos', (select count(*) from ledger_po),
    'last_import', (select to_jsonb(i) from ledger_imports i order by id desc limit 1),
    'last_master_import', (select to_jsonb(i) from ledger_imports i
                           where kind = 'master_ledger' order by id desc limit 1)
  );
end $$;

-- Which of these bills are already in the app? keys: [{product, bill_no, sale_date}]
-- Returns ["HSD|2026-27|1234", ...]
create or replace function public.ledger_existing_bills(p_keys jsonb)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((
    select jsonb_agg(distinct s.product || '|' || s.fy || '|' || s.bill_no)
    from jsonb_to_recordset(coalesce(p_keys, '[]'::jsonb)) as k(product text, bill_no text, sale_date date)
    join ledger_sales s on s.product = k.product
                       and s.fy = ledger_fy(k.sale_date)
                       and s.bill_no = btrim(k.bill_no)
  ), '[]'::jsonb);
end $$;

-- The bills of a DayBook that are already in the app, as they are now (the
-- import preview shows what a new DayBook changes). keys: [{product, bill_no, sale_date}]
create or replace function public.ledger_daybook_bills(p_keys jsonb)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((
    select jsonb_agg(distinct jsonb_build_object(
             'product', s.product, 'fy', s.fy, 'bill_no', s.bill_no, 'sale_date', s.sale_date,
             'vehicle', s.vehicle, 'qty', s.qty, 'rate', s.rate, 'amount', s.amount, 'customer', s.customer))
    from jsonb_to_recordset(coalesce(p_keys, '[]'::jsonb)) as k(product text, bill_no text, sale_date date)
    join ledger_sales s on s.product = k.product
                       and s.fy = ledger_fy(k.sale_date)
                       and s.bill_no = btrim(k.bill_no)
  ), '[]'::jsonb);
end $$;

-- The sales rows of a DayBook payload: HSD / MS / XG with a date, bill no.
-- and customer; a bill listed twice in one file counts once (its first row).
create or replace function public.ledger_daybook_rows(p_rows jsonb)
returns table (product text, fy text, bill_no text, sale_date date, vehicle text, qty numeric,
               rate numeric, amount numeric, customer text, n bigint)
language sql immutable set search_path = public as $$
  select distinct on (v.product, ledger_fy(v.sale_date), v.bill_no)
         v.product, ledger_fy(v.sale_date), v.bill_no, v.sale_date, v.vehicle, v.qty, v.rate,
         v.amount, v.customer, v.n
  from (
    select t.v ->> 'product' as product,
           btrim(coalesce(t.v ->> 'bill_no', '')) as bill_no,
           (t.v ->> 'sale_date')::date as sale_date,
           btrim(coalesce(t.v ->> 'vehicle', '')) as vehicle,
           (t.v ->> 'qty')::numeric as qty,
           (t.v ->> 'rate')::numeric as rate,
           (t.v ->> 'amount')::numeric as amount,
           btrim(coalesce(t.v ->> 'customer', '')) as customer,
           t.n
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality as t(v, n)
    where t.v ->> 'product' in ('HSD', 'MS', 'XG')
      and nullif(t.v ->> 'sale_date', '') is not null
      and btrim(coalesce(t.v ->> 'bill_no', '')) <> ''
      and btrim(coalesce(t.v ->> 'customer', '')) <> ''
  ) v
  order by v.product, ledger_fy(v.sale_date), v.bill_no, v.n
$$;

-- "Import Sales": the rows parsed from a Tally DayBook. Tally is the source
-- of truth: a bill already in the app (same product, financial year and
-- bill no.) takes the DayBook's date, vehicle, quantity, rate, amount and
-- customer, so re-importing a corrected DayBook corrects the app. What is
-- typed in the app against a bill (unit, PO, TDS, shortage, remarks) stays.
-- New customer names are added to the customer list (with no ledger name
-- yet). With p_remove_missing, HSD / MS / XG bills dated within the
-- DayBook's dates that it no longer has (deleted or renumbered in Tally)
-- are removed.
-- rows: [{product, bill_no, sale_date, vehicle, qty, rate, amount, customer}]
drop function if exists public.ledger_import_daybook(text, jsonb);
create or replace function public.ledger_import_daybook(p_file_name text, p_rows jsonb,
                                                        p_remove_missing boolean default false)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_import    bigint;
  v_total     int;
  v_inserted  jsonb;
  v_updated   jsonb;
  v_removed   int := 0;
  v_from      date;
  v_to        date;
  v_customers jsonb;
  v_counts    jsonb;
begin
  perform ledger_assert_member();
  insert into ledger_imports (kind, file_name, by_email)
  values ('daybook', coalesce(p_file_name, ''), coalesce(auth.jwt() ->> 'email', ''))
  returning id into v_import;

  with x as (
    select btrim(coalesce(e ->> 'customer', '')) as customer
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as e
    where e ->> 'product' in ('HSD', 'MS', 'XG')
      and nullif(e ->> 'sale_date', '') is not null
      and btrim(coalesce(e ->> 'bill_no', '')) <> ''
  ), ins as (
    insert into ledger_customers (name, customer_key)
    select distinct on (ledger_norm(customer)) customer, ledger_norm(customer)
    from x where ledger_norm(customer) <> ''
    order by ledger_norm(customer), customer
    on conflict (customer_key) do nothing
    returning name
  )
  select coalesce(jsonb_agg(name order by name), '[]'::jsonb) into v_customers from ins;

  select count(*), min(sale_date), max(sale_date) into v_total, v_from, v_to from ledger_daybook_rows(p_rows);

  with base as (
    select product, max(seq) as m from ledger_sales group by product
  ), up as (
    insert into ledger_sales as s (product, fy, bill_no, sale_date, vehicle, qty, rate, amount,
                                   customer, customer_key, seq, source, import_id)
    select v.product, v.fy, v.bill_no, v.sale_date, v.vehicle, v.qty, v.rate, v.amount,
           v.customer, ledger_norm(v.customer), coalesce(b.m, 0) + v.n, 'daybook', v_import
    from ledger_daybook_rows(p_rows) v left join base b on b.product = v.product
    order by v.n
    on conflict (product, fy, bill_no) do update set
      sale_date = excluded.sale_date, vehicle = excluded.vehicle, qty = excluded.qty,
      rate = excluded.rate, amount = excluded.amount, customer = excluded.customer,
      updated_at = now()
    where (s.sale_date, s.vehicle, s.qty, s.rate, s.amount, s.customer)
          is distinct from (excluded.sale_date, excluded.vehicle, excluded.qty, excluded.rate, excluded.amount, excluded.customer)
    returning product, (xmax = 0) as inserted
  )
  select coalesce((select jsonb_object_agg(product, n) from (
            select product, count(*) as n from up where inserted group by product) t), '{}'::jsonb),
         coalesce((select jsonb_object_agg(product, n) from (
            select product, count(*) as n from up where not inserted group by product) t), '{}'::jsonb)
  into v_inserted, v_updated;

  if coalesce(p_remove_missing, false) and v_from is not null then
    delete from ledger_sales s
    where s.product in ('HSD', 'MS', 'XG')
      and s.sale_date between v_from and v_to
      and not exists (select 1 from ledger_daybook_rows(p_rows) v
                      where v.product = s.product and v.fy = s.fy and v.bill_no = s.bill_no);
    get diagnostics v_removed = row_count;
  end if;

  v_counts := jsonb_build_object(
    'rows', v_total,
    'inserted', v_inserted,
    'updated', v_updated,
    'unchanged', v_total - coalesce((select sum(value::int) from jsonb_each_text(v_inserted)), 0)
                         - coalesce((select sum(value::int) from jsonb_each_text(v_updated)), 0),
    'removed', v_removed,
    'new_customers', v_customers);
  update ledger_imports set counts = v_counts where id = v_import;
  return v_counts || jsonb_build_object('import_id', v_import);
end $$;

-- "Upload Master Ledger": copies what the app needs from the workbook.
--   * Sales, payments, opening balances and bulk-ledger settings follow
--     Excel (Excel is where you enter them today).
--   * TDS / shortage / remarks on a bill follow Excel whenever Excel has
--     a value.
--   * Customers' ledger names, bulk ledger and GSTIN, the PO lists and a
--     bill's Unit / PO belong to the app after the first upload: later
--     uploads only fill in blanks and add POs the app doesn't have yet.
create or replace function public.ledger_import_master(p_file_name text, p_payload jsonb)
returns jsonb language plpgsql set search_path = public
-- The upload's rows come from jsonb, which the planner guesses as 100 rows,
-- and ledger_sales may just have been filled (no statistics yet): that once
-- chose a loop scanning every bill per row — minutes for a big year. Hash
-- joins stay linear whatever the sizes.
set enable_nestloop = off as $$
declare
  v_import    bigint;
  v_counts    jsonb;
  v_groups    int;
  v_cust_new  int;
  v_sales_new int;
  v_sales_upd int;
  v_pay       int;
  v_po_new    int;
  v_po_upd    int := 0;
  v_po_del    int := 0;
  v_po_src    jsonb;
  v_open      int;
  v_tanker    int := 0;
  v_app_done  int := 0;
  v_app_open  int := 0;
begin
  perform ledger_assert_member();
  insert into ledger_imports (kind, file_name, by_email)
  values ('master_ledger', coalesce(p_file_name, ''), coalesce(auth.jwt() ->> 'email', ''))
  returning id into v_import;

  -- 1) Bulk ledgers
  insert into ledger_bulk_groups as g (code, title, kind, units, period_from, opening, opening_by_unit, layout, po_rule, updated_at)
  select distinct on (btrim(x.code)) btrim(x.code), coalesce(x.title, ''), x.kind, coalesce(x.units, '{}'),
         x.period_from, x.opening, coalesce(x.opening_by_unit, '{}'::jsonb),
         case when jsonb_typeof(x.layout) = 'object' then x.layout end,
         case when x.po_rule = 'pick' then 'pick' else 'first' end, now()
  from jsonb_to_recordset(coalesce(p_payload -> 'groups', '[]'::jsonb))
       as x(code text, title text, kind text, units text[], period_from date, opening numeric, opening_by_unit jsonb, layout jsonb, po_rule text)
  where btrim(coalesce(x.code, '')) <> '' and x.kind in ('po', 'po_units', 'group', 'single')
  order by btrim(x.code)
  on conflict (code) do update set
    title = excluded.title, kind = excluded.kind, units = excluded.units, po_rule = excluded.po_rule,
    period_from = excluded.period_from, opening = excluded.opening,
    opening_by_unit = excluded.opening_by_unit, layout = coalesce(excluded.layout, g.layout), updated_at = now();
  get diagnostics v_groups = row_count;

  -- 2) Customers: the ones the workbook names (Outstanding, Customer GST,
  --    Bulk sheets) plus everyone on the HSD / MS / XG sale sheets — the
  --    same names the workbook's "Bulk Add Ledger" check looks at.
  with src as (
    select x.name, x.ledger, x.gstin, x.bulk_group, x.title, x.bill_address, x.layout, 0 as pri
    from jsonb_to_recordset(coalesce(p_payload -> 'customers', '[]'::jsonb))
         as x(name text, ledger text, gstin text, bulk_group text, title text, bill_address text, layout jsonb)
    union all
    select x.customer, null, null, null, null, null, null, 1
    from jsonb_to_recordset(coalesce(p_payload -> 'sales', '[]'::jsonb)) as x(customer text, product text)
    where x.product in ('HSD', 'MS', 'XG')
  ), agg as (
    select ledger_norm(name) as k,
           (array_agg(btrim(name) order by pri))[1] as name,
           max(nullif(btrim(ledger), '')) as ledger,
           max(nullif(btrim(gstin), '')) as gstin,
           max(nullif(btrim(bulk_group), '')) as bulk_group,
           max(nullif(btrim(title), '')) as title,
           max(nullif(btrim(bill_address), '')) as bill_address,
           (array_agg(layout) filter (where jsonb_typeof(layout) = 'object'))[1] as layout
    from src where ledger_norm(name) <> '' group by 1
  ), up as (
    insert into ledger_customers as c (name, customer_key, ledger, gstin, bulk_group, title, bill_address, layout)
    select name, k, ledger, coalesce(gstin, ''), bulk_group, coalesce(title, ''), coalesce(bill_address, ''), layout from agg
    on conflict (customer_key) do update set
      ledger = coalesce(c.ledger, excluded.ledger),
      gstin = case when c.gstin = '' then excluded.gstin else c.gstin end,
      bulk_group = coalesce(c.bulk_group, excluded.bulk_group),
      title = case when excluded.title <> '' then excluded.title else c.title end,
      bill_address = case when excluded.bill_address <> '' then excluded.bill_address else c.bill_address end,
      layout = coalesce(excluded.layout, c.layout),
      updated_at = now()
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted) into v_cust_new from up;

  -- 3) Sales. Each upload carries the whole year, so the bills are first
  --    compared with what the app has (one join) and only new or changed
  --    ones are written: a re-upload of tens of thousands of bills then
  --    costs about as much as reading them.
  with raw as (
    select distinct on (x.product, ledger_fy(x.sale_date), btrim(x.bill_no)) x.*
    from jsonb_to_recordset(coalesce(p_payload -> 'sales', '[]'::jsonb)) as x(
           product text, bill_no text, sale_date date, vehicle text, qty numeric, rate numeric,
           amount numeric, customer text, item text, seq bigint, unit text, po_mode text,
           po_fixed text, tds numeric, shortage numeric, remarks text)
    where x.sale_date is not null and btrim(coalesce(x.bill_no, '')) <> ''
      and x.product in ('HSD', 'MS', 'XG', 'OTHER') and btrim(coalesce(x.customer, '')) <> ''
    order by x.product, ledger_fy(x.sale_date), btrim(x.bill_no), x.seq
  ), src as (
    select product, ledger_fy(sale_date) as fy, btrim(bill_no) as bill_no, sale_date,
           btrim(coalesce(vehicle, '')) as vehicle, qty, rate, amount, btrim(customer) as customer,
           coalesce(item, '') as item, coalesce(seq, 0) as seq, upper(btrim(coalesce(unit, ''))) as unit,
           case when po_mode = 'fixed' then 'fixed' else 'auto' end as po_mode,
           btrim(coalesce(po_fixed, '')) as po_fixed, tds, shortage, coalesce(remarks, '') as remarks
    from raw
  ), todo as (
    -- new bills, and bills where the update below would change something
    select n.* from src n
    left join ledger_sales s on s.product = n.product and s.fy = n.fy and s.bill_no = n.bill_no
    where s.id is null
       or (s.sale_date, s.vehicle, s.qty, s.rate, s.amount, s.customer, s.item, s.seq, s.tds, s.shortage)
            is distinct from (n.sale_date, n.vehicle, n.qty, n.rate, n.amount, n.customer, n.item, n.seq, n.tds, n.shortage)
       or (s.unit = '' and n.unit <> '')
       or (n.remarks <> '' and n.remarks <> s.remarks)
       or (n.po_mode = 'fixed' and n.po_fixed <> ''
           and (s.po_mode, s.po_fixed, s.po_user_set) is distinct from ('fixed', n.po_fixed, false))
       or (not (n.po_mode = 'fixed' and n.po_fixed <> '') and not s.po_user_set
           and (s.po_mode, s.po_fixed) is distinct from (n.po_mode, n.po_fixed))
  ), up as (
    insert into ledger_sales as s (product, fy, bill_no, sale_date, vehicle, qty, rate, amount,
                                   customer, customer_key, item, seq, unit, po_mode, po_fixed,
                                   tds, shortage, remarks, source, import_id)
    select product, fy, bill_no, sale_date, vehicle, qty, rate, amount, customer, ledger_norm(customer),
           item, seq, unit, po_mode, po_fixed, tds, shortage, remarks, 'master_ledger', v_import
    from todo
    on conflict (product, fy, bill_no) do update set
      sale_date = excluded.sale_date, vehicle = excluded.vehicle, qty = excluded.qty,
      rate = excluded.rate, amount = excluded.amount, customer = excluded.customer,
      item = excluded.item, seq = excluded.seq,
      unit = case when s.unit = '' then excluded.unit else s.unit end,
      -- a bill's PO: one typed / picked in Excel wins; else the one picked in
      -- the app stays; else Excel's (its formula, or "no PO")
      po_mode = case when excluded.po_mode = 'fixed' and excluded.po_fixed <> '' then excluded.po_mode
                     when s.po_user_set then s.po_mode else excluded.po_mode end,
      po_fixed = case when excluded.po_mode = 'fixed' and excluded.po_fixed <> '' then excluded.po_fixed
                      when s.po_user_set then s.po_fixed else excluded.po_fixed end,
      po_user_set = case when excluded.po_mode = 'fixed' and excluded.po_fixed <> '' then false else s.po_user_set end,
      -- TDS / shortage on a bill come only from the workbook (the app has no
      -- way to type them), so they follow it exactly, blanks included: a TDS
      -- moved from a bill row to its Payment row must leave the bill
      tds = excluded.tds,
      shortage = excluded.shortage,
      remarks = case when excluded.remarks <> '' then excluded.remarks else s.remarks end,
      updated_at = now()
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted)
  into v_sales_new, v_sales_upd from up;

  -- 4) Payments copied from Master Paid are replaced, one financial year at
  --    a time: the years this workbook covers (its "fy_from", the first
  --    month of the Outstanding sheet's opening table) and the years of the
  --    payments it holds. A new year's workbook starts with an empty Master
  --    Paid, and uploading it must not erase last year's payments: those
  --    stay as the previous workbook left them.
  delete from ledger_payments
  where source = 'master_ledger'
    and ledger_fy(pay_date) in (
      select ledger_fy(x.pay_date)
      from jsonb_to_recordset(coalesce(p_payload -> 'payments', '[]'::jsonb)) as x(pay_date date)
      where x.pay_date is not null
      union
      select ledger_fy((p_payload ->> 'fy_from')::date)
      where coalesce(p_payload ->> 'fy_from', '') ~ '^\d{4}-\d{2}-\d{2}$');
  insert into ledger_payments (pay_date, customer, customer_key, amount, mode, source, seq,
                               tds, shortage, remarks, unit, import_id)
  select x.pay_date, btrim(x.customer), ledger_norm(x.customer), x.amount, btrim(coalesce(x.mode, '')),
         'master_ledger', coalesce(x.seq, 0), x.tds, x.shortage, coalesce(x.remarks, ''), coalesce(x.unit, ''), v_import
  from jsonb_to_recordset(coalesce(p_payload -> 'payments', '[]'::jsonb))
       as x(pay_date date, customer text, amount numeric, mode text, seq bigint,
            tds numeric, shortage numeric, remarks text, unit text)
  where x.pay_date is not null and x.amount is not null and btrim(coalesce(x.customer, '')) <> '';
  get diagnostics v_pay = row_count;

  -- 4b) Payments logged from the payments app that the workbook now has in
  --     Master Paid (same date, customer and amount) are Excel's now: drop
  --     the app's copy, one for one, so nothing counts twice. The rest stay
  --     until Excel has them.
  with app as (
    select id, pay_date, customer_key, amount,
           row_number() over (partition by pay_date, customer_key, amount order by id) as rn
    from ledger_payments where source = 'payments_app'
  ), m as (
    select pay_date, customer_key, amount, count(*) as n
    from ledger_payments where source = 'master_ledger' group by 1, 2, 3
  ), gone as (
    delete from ledger_payments p using app join m using (pay_date, customer_key, amount)
    where p.id = app.id and app.rn <= m.n
    returning p.id
  )
  select count(*) into v_app_done from gone;
  select count(*) into v_app_open from ledger_payments where source = 'payments_app';

  -- 5) PO lists follow the workbook — it is the source of truth: each bulk
  --    ledger in the upload gets exactly the PO lists its *_Bulk sheet has,
  --    in the sheet's order with its allotted litres. POs added in the app,
  --    or no longer on the sheet, are removed. A bill's own Unit / PO choice
  --    is left alone (a PO no longer listed simply stops being picked).
  select coalesce(jsonb_agg(jsonb_build_object('group_code', r.group_code, 'unit', r.unit, 'po_no', r.po_no, 'allotted', r.allotted, 'use_from', r.use_from, 'rn', r.rn)), '[]'::jsonb)
  into v_po_src
  from (select d.*, row_number() over (partition by d.group_code, d.unit order by d.seq, d.po_no)::int as rn from (
    select distinct on (x.group_code, upper(btrim(coalesce(x.unit, ''))), upper(btrim(x.po_no)))
           x.group_code, upper(btrim(coalesce(x.unit, ''))) as unit, btrim(x.po_no) as po_no,
           coalesce(x.allotted, 0) as allotted, coalesce(x.seq, 0) as seq, x.use_from
    from jsonb_to_recordset(coalesce(p_payload -> 'pos', '[]'::jsonb))
         as x(group_code text, unit text, po_no text, allotted numeric, seq int, use_from date)
    where btrim(coalesce(x.po_no, '')) <> ''
      and exists (select 1 from ledger_bulk_groups g where g.code = x.group_code)
    order by x.group_code, upper(btrim(coalesce(x.unit, ''))), upper(btrim(x.po_no)), x.seq
  ) d) r;

  delete from ledger_po p
  where p.group_code in (select btrim(x.code) from jsonb_to_recordset(coalesce(p_payload -> 'groups', '[]'::jsonb)) as x(code text))
    and not exists (select 1 from jsonb_to_recordset(v_po_src) as s(group_code text, unit text, po_no text)
                    where s.group_code = p.group_code and s.unit = p.unit and upper(s.po_no) = upper(p.po_no));
  get diagnostics v_po_del = row_count;

  update ledger_po p set po_no = s.po_no, allotted = s.allotted, seq = s.rn, use_from = s.use_from, source = 'master_ledger'
  from jsonb_to_recordset(v_po_src) as s(group_code text, unit text, po_no text, allotted numeric, rn int, use_from date)
  where s.group_code = p.group_code and s.unit = p.unit and upper(s.po_no) = upper(p.po_no)
    and (p.allotted is distinct from s.allotted or p.seq <> s.rn or p.po_no <> s.po_no
         or p.use_from is distinct from s.use_from or p.source <> 'master_ledger');
  get diagnostics v_po_upd = row_count;

  insert into ledger_po (group_code, unit, po_no, allotted, seq, use_from, source)
  select s.group_code, s.unit, s.po_no, s.allotted, s.rn, s.use_from, 'master_ledger'
  from jsonb_to_recordset(v_po_src) as s(group_code text, unit text, po_no text, allotted numeric, rn int, use_from date)
  where not exists (select 1 from ledger_po p
                    where p.group_code = s.group_code and p.unit = s.unit and upper(p.po_no) = upper(s.po_no));
  get diagnostics v_po_new = row_count;

  -- 6) Month-opening balances
  insert into ledger_opening as o (customer_key, month, customer, amount, source, updated_at)
  select distinct on (ledger_norm(x.customer), x.month)
         ledger_norm(x.customer), x.month, btrim(x.customer), x.amount, 'master_ledger', now()
  from jsonb_to_recordset(coalesce(p_payload -> 'opening', '[]'::jsonb))
       as x(customer text, month date, amount numeric)
  where x.month is not null and x.amount is not null and ledger_norm(x.customer) <> ''
  order by ledger_norm(x.customer), x.month
  on conflict (customer_key, month) do update set
    amount = excluded.amount, customer = excluded.customer, source = 'master_ledger', updated_at = now();
  get diagnostics v_open = row_count;

  -- 7) Tanker Master follows Excel (only when the upload has it)
  if jsonb_array_length(coalesce(p_payload -> 'tanker', '[]'::jsonb)) > 0 then
    delete from ledger_tanker_customers where true;
    insert into ledger_tanker_customers (company, hsd_rate, address, payment, po_label, po_no, price_tier, seq)
    select distinct on (btrim(x.company)) btrim(x.company), x.hsd_rate, coalesce(x.address, '{}'),
           coalesce(x.payment, '{}'), coalesce(x.po_label, ''), coalesce(x.po_no, ''),
           coalesce(x.price_tier, ''), t.n::int
    from jsonb_array_elements(p_payload -> 'tanker') with ordinality as t(v, n),
         jsonb_to_record(t.v) as x(company text, hsd_rate numeric, address text[], payment text[],
                                   po_label text, po_no text, price_tier text)
    where btrim(coalesce(x.company, '')) <> ''
    order by btrim(x.company), t.n;
    get diagnostics v_tanker = row_count;
  end if;

  -- 8) Settings read from the workbook (e.g. the fuel-slip heading)
  insert into ledger_settings as st (key, value, updated_at)
  select e.key, e.value, now() from jsonb_each(coalesce(p_payload -> 'settings', '{}'::jsonb)) e
  on conflict (key) do update set value = excluded.value, updated_at = now();

  v_counts := jsonb_build_object(
    'groups', v_groups, 'customers_new', v_cust_new, 'sales_new', v_sales_new,
    'sales_updated', v_sales_upd, 'payments', v_pay, 'pos_new', v_po_new, 'pos_updated', v_po_upd,
    'pos_removed', v_po_del, 'opening', v_open,
    'tanker', v_tanker, 'app_payments_in_excel', v_app_done, 'app_payments_open', v_app_open,
    -- room left in Excel's formula ranges per table, as the upload found it
    -- (Home counts it down until the next upload)
    'room', case when jsonb_typeof(p_payload -> 'room') = 'array' then p_payload -> 'room' else '[]'::jsonb end,
    'sales_until', (select max(x.sale_date) from jsonb_to_recordset(coalesce(p_payload -> 'sales', '[]'::jsonb))
                    as x(sale_date date)));
  update ledger_imports set counts = v_counts where id = v_import;
  return v_counts || jsonb_build_object('import_id', v_import);
end $$;

create or replace function public.ledger_customers_list()
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id, 'name', c.name, 'key', c.customer_key, 'ledger', c.ledger,
             'no_ledger', c.no_ledger, 'bulk_group', c.bulk_group, 'gstin', c.gstin,
             'archived', c.archived, 'created_at', c.created_at, 'title', c.title, 'bill_address', c.bill_address,
             'first_sale', st.first_sale, 'last_sale', st.last_sale, 'bills', coalesce(st.bills, 0))
           order by c.name)
    from ledger_customers c
    left join (select customer_key, min(sale_date) as first_sale, max(sale_date) as last_sale,
                      count(*) as bills
               from ledger_sales group by customer_key) st on st.customer_key = c.customer_key
  ), '[]'::jsonb);
end $$;

-- patch keys: ledger, no_ledger, archived, gstin
create or replace function public.ledger_customer_update(p_id bigint, p_patch jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  r        ledger_customers;
  v_ledger text;
  v_other  text;
begin
  perform ledger_assert_member();
  if p_patch ? 'ledger' then
    v_ledger := nullif(btrim(coalesce(p_patch ->> 'ledger', '')), '');
    if v_ledger is not null then
      select name into v_other from ledger_customers
      where lower(ledger) = lower(v_ledger) and id <> p_id limit 1;
      if v_other is not null then
        raise exception 'The ledger name "%" is already used by %.', v_ledger, v_other;
      end if;
    end if;
  end if;
  update ledger_customers c set
    ledger    = case when p_patch ? 'ledger' then v_ledger else c.ledger end,
    no_ledger = case when p_patch ? 'no_ledger' then coalesce((p_patch ->> 'no_ledger')::boolean, false)
                     else c.no_ledger end,
    archived  = case when p_patch ? 'archived' then coalesce((p_patch ->> 'archived')::boolean, false)
                     else c.archived end,
    gstin     = case when p_patch ? 'gstin' then btrim(coalesce(p_patch ->> 'gstin', '')) else c.gstin end,
    updated_at = now()
  where c.id = p_id
  returning * into r;
  if r.id is null then raise exception 'Customer not found.'; end if;
  return to_jsonb(r);
end $$;

-- Everything the PO screens need; PO allocation itself runs in the
-- browser (ledger/js/po.js) with the same rule as the *_Bulk sheets.
create or replace function public.ledger_po_data(p_code text default null)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(to_jsonb(g) order by g.code) from ledger_bulk_groups g
                        where p_code is null or g.code = p_code), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
                                  'id', c.id, 'name', c.name, 'key', c.customer_key,
                                  'group', c.bulk_group, 'archived', c.archived) order by c.name)
                         from ledger_customers c
                         where c.bulk_group is not null and (p_code is null or c.bulk_group = p_code)),
                        '[]'::jsonb),
    'pos', coalesce((select jsonb_agg(to_jsonb(p) order by p.group_code, p.unit, p.seq, p.id)
                     from ledger_po p where p_code is null or p.group_code = p_code), '[]'::jsonb),
    'bills', coalesce((select jsonb_agg(jsonb_build_object(
                                'id', s.id, 'group', c.bulk_group, 'product', s.product,
                                'date', s.sale_date,
                                'bill_no', s.bill_no, 'vehicle', s.vehicle, 'qty', s.qty,
                                'amount', s.amount, 'customer', s.customer, 'unit', s.unit,
                                'po_mode', s.po_mode, 'po_fixed', s.po_fixed,
                                'po_user_set', s.po_user_set, 'seq', s.seq)
                              order by c.bulk_group, s.sale_date,
                                       array_position(array['HSD', 'MS', 'XG'], s.product), s.seq, s.id)
                       from ledger_sales s
                       join ledger_customers c on c.customer_key = s.customer_key
                       join ledger_bulk_groups g on g.code = c.bulk_group
                       where s.product in ('HSD', 'MS', 'XG') and g.kind in ('po', 'po_units')
                         and (g.period_from is null or s.sale_date >= g.period_from)
                         and (p_code is null or g.code = p_code)), '[]'::jsonb)
  );
end $$;

-- Add or edit a PO: {id?, group_code, unit, po_no, allotted, use_from?, note}
-- (use_from left out on an edit: kept as it is; '' / null: every bill)
create or replace function public.ledger_po_save(p_po jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  r       ledger_po;
  v_id    bigint := nullif(p_po ->> 'id', '')::bigint;
  v_group text := btrim(coalesce(p_po ->> 'group_code', ''));
  v_unit  text := upper(btrim(coalesce(p_po ->> 'unit', '')));
  v_no    text := btrim(coalesce(p_po ->> 'po_no', ''));
  v_allot numeric := coalesce(nullif(p_po ->> 'allotted', '')::numeric, 0);
  v_use   date := nullif(p_po ->> 'use_from', '')::date;
begin
  perform ledger_assert_member();
  if v_no = '' then raise exception 'Enter the PO number.'; end if;
  if v_allot < 0 then raise exception 'Allotted litres can''t be negative.'; end if;
  if v_id is null then
    if not exists (select 1 from ledger_bulk_groups where code = v_group) then
      raise exception 'Unknown bulk ledger "%".', v_group;
    end if;
    insert into ledger_po (group_code, unit, po_no, allotted, seq, use_from, note, source)
    values (v_group, v_unit, v_no, v_allot,
            coalesce((select max(seq) from ledger_po where group_code = v_group and unit = v_unit), 0) + 1,
            v_use, coalesce(p_po ->> 'note', ''), 'app')
    returning * into r;
  else
    update ledger_po set po_no = v_no, allotted = v_allot, note = coalesce(p_po ->> 'note', note),
                         use_from = case when p_po ? 'use_from' then v_use else use_from end
    where id = v_id
    returning * into r;
    if r.id is null then raise exception 'PO not found.'; end if;
  end if;
  return to_jsonb(r);
exception when unique_violation then
  raise exception 'PO % is already in this list.', v_no;
end $$;

create or replace function public.ledger_po_delete(p_id bigint)
returns void language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  delete from ledger_po where id = p_id;
  if not found then raise exception 'PO not found.'; end if;
end $$;

-- Move a PO up (p_dir < 0) or down (p_dir > 0) its list.
create or replace function public.ledger_po_move(p_id bigint, p_dir int)
returns void language plpgsql set search_path = public as $$
declare
  a     ledger_po;
  a_pos int;
  b_id  bigint;
begin
  perform ledger_assert_member();
  select * into a from ledger_po where id = p_id;
  if a.id is null then raise exception 'PO not found.'; end if;
  with ordered as (
    select id, row_number() over (order by seq, id) as rn
    from ledger_po where group_code = a.group_code and unit = a.unit
  )
  update ledger_po p set seq = o.rn from ordered o where p.id = o.id and p.seq <> o.rn;
  select seq into a_pos from ledger_po where id = p_id;
  select id into b_id from ledger_po
  where group_code = a.group_code and unit = a.unit
    and seq = a_pos + case when p_dir < 0 then -1 else 1 end;
  if b_id is null then return; end if;
  update ledger_po set seq = a_pos + case when p_dir < 0 then -1 else 1 end where id = p_id;
  update ledger_po set seq = a_pos where id = b_id;
end $$;

-- patch keys: unit, po_mode ('auto' | 'fixed'), po_fixed, remarks
create or replace function public.ledger_bill_update(p_id bigint, p_patch jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare r ledger_sales;
begin
  perform ledger_assert_member();
  if p_patch ? 'po_mode' and coalesce(p_patch ->> 'po_mode', '') not in ('auto', 'fixed') then
    raise exception 'The PO choice must be auto or fixed.';
  end if;
  update ledger_sales s set
    unit        = case when p_patch ? 'unit' then upper(btrim(coalesce(p_patch ->> 'unit', ''))) else s.unit end,
    po_mode     = case when p_patch ? 'po_mode' then p_patch ->> 'po_mode' else s.po_mode end,
    po_fixed    = case when p_patch ? 'po_fixed' then btrim(coalesce(p_patch ->> 'po_fixed', ''))
                       when p_patch ->> 'po_mode' = 'auto' then '' else s.po_fixed end,
    po_user_set = case when p_patch ? 'po_mode' or p_patch ? 'po_fixed' then true else s.po_user_set end,
    remarks     = case when p_patch ? 'remarks' then coalesce(p_patch ->> 'remarks', '') else s.remarks end
  where s.id = p_id
  returning * into r;
  if r.id is null then raise exception 'Bill not found.'; end if;
  return jsonb_build_object('id', r.id, 'unit', r.unit, 'po_mode', r.po_mode, 'po_fixed', r.po_fixed,
                            'po_user_set', r.po_user_set, 'remarks', r.remarks);
end $$;

-- The bills of one day (the latest day when p_date is null).
create or replace function public.ledger_sales_day(p_date date default null)
returns jsonb language plpgsql stable set search_path = public as $$
declare d date;
begin
  perform ledger_assert_member();
  d := coalesce(p_date, (select max(sale_date) from ledger_sales));
  return jsonb_build_object(
    'date', d,
    'dates', coalesce((select jsonb_agg(t.sale_date order by t.sale_date desc)
                       from (select distinct sale_date from ledger_sales order by 1 desc limit 120) t),
                      '[]'::jsonb),
    'bills', coalesce((select jsonb_agg(jsonb_build_object(
                                'id', s.id, 'product', s.product, 'bill_no', s.bill_no,
                                'vehicle', s.vehicle, 'qty', s.qty, 'rate', s.rate,
                                'amount', s.amount, 'customer', s.customer, 'item', s.item,
                                'source', s.source)
                              order by s.product, s.seq, s.id)
                       from ledger_sales s where s.sale_date = d), '[]'::jsonb));
end $$;

-- Phase 3: a customer's balance at the start of p_date: the latest month
-- opening on or before it (or strictly before its month when
-- p_skip_month), plus sales minus payments from that month to the day before.
create or replace function public.ledger_balance_before(p_key text, p_date date, p_skip_month boolean default false)
returns numeric language sql stable set search_path = public as $$
  with base as (
    select o.month, o.amount from ledger_opening o
    where o.customer_key = p_key
      and (case when p_skip_month then o.month < date_trunc('month', p_date)::date else o.month <= p_date end)
    order by o.month desc limit 1
  ), b as (select (select month from base) as m, coalesce((select amount from base), 0) as amt)
  select b.amt
       + coalesce((select sum(s.amount) from ledger_sales s where s.customer_key = p_key
                   and s.sale_date >= coalesce(b.m, '1900-01-01'::date) and s.sale_date < p_date), 0)
       - coalesce((select sum(p.amount) from ledger_payments p where p.customer_key = p_key
                   and p.pay_date >= coalesce(b.m, '1900-01-01'::date) and p.pay_date < p_date), 0)
  from b;
$$;

-- Everything the statements need for p_from..p_to: the ledger customers
-- (not bulk, not archived) with their balance on p_from, all bills and
-- payments of the range. At most 400 days.
create or replace function public.ledger_statement_data(p_from date, p_to date)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Pick a From date on or before the To date.';
  end if;
  if p_to - p_from > 400 then raise exception 'Pick at most 400 days at a time.'; end if;
  return jsonb_build_object(
    'customers', coalesce((select jsonb_agg(jsonb_build_object(
                     'id', c.id, 'name', c.name, 'key', c.customer_key, 'ledger', c.ledger,
                     'title', c.title, 'bill_address', c.bill_address, 'gstin', c.gstin, 'layout', c.layout,
                     'opening', ledger_balance_before(c.customer_key, p_from)) order by c.name)
                   from ledger_customers c
                   where c.ledger is not null and c.bulk_group is null and not c.archived), '[]'::jsonb),
    'sales', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', s.id, 'product', s.product, 'bill_no', s.bill_no, 'sale_date', s.sale_date,
                 'vehicle', s.vehicle, 'qty', s.qty, 'rate', s.rate, 'amount', s.amount,
                 'customer', s.customer, 'key', s.customer_key, 'item', s.item, 'seq', s.seq)
               order by s.product, s.seq, s.id)
               from ledger_sales s where s.sale_date between p_from and p_to), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
                    'pay_date', p.pay_date, 'key', p.customer_key, 'amount', p.amount) order by p.pay_date, p.seq, p.id)
                  from ledger_payments p where p.pay_date between p_from and p_to), '[]'::jsonb));
end $$;

-- "Update Monthly Outstanding": save every ledger customer's balance at
-- the start of p_month as that month's opening (replacing an earlier one).
create or replace function public.ledger_opening_save(p_month date)
returns jsonb language plpgsql set search_path = public as $$
declare v_month date := date_trunc('month', p_month)::date; n int;
begin
  perform ledger_assert_member();
  insert into ledger_opening as o (customer_key, month, customer, amount, source, updated_at)
  select c.customer_key, v_month, c.name, ledger_balance_before(c.customer_key, v_month, true), 'app', now()
  from ledger_customers c where c.ledger is not null and c.bulk_group is null and not c.archived
  on conflict (customer_key, month) do update set amount = excluded.amount, source = 'app', updated_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('month', v_month, 'customers', n);
end $$;

-- Bills of a date range (Daily Tanker Bill, Print Bills). At most 400 days.
create or replace function public.ledger_sales_range(p_from date, p_to date)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Pick a From date on or before the To date.';
  end if;
  if p_to - p_from > 400 then raise exception 'Pick at most 400 days at a time.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
                     'id', s.id, 'product', s.product, 'bill_no', s.bill_no, 'sale_date', s.sale_date,
                     'vehicle', s.vehicle, 'qty', s.qty, 'rate', s.rate, 'amount', s.amount,
                     'customer', s.customer, 'item', s.item, 'seq', s.seq, 'unit', s.unit)
                   order by s.product, s.seq, s.id)
                   from ledger_sales s where s.sale_date between p_from and p_to), '[]'::jsonb);
end $$;

create or replace function public.ledger_tanker_list()
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.seq, t.company)
                   from ledger_tanker_customers t), '[]'::jsonb);
end $$;

create or replace function public.ledger_setting_get(p_key text)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return (select value from ledger_settings where key = p_key);
end $$;

-- Settings you change in the app (not from the workbook): the stamps printed
-- on fuel slips, statements, proforma invoices and quotations, and the company name on the fuel slips
-- ({name, fy}: kept across Master Ledger uploads, the bill's financial year added
-- when fy is set), and the bank details on the poster by the dispensers
-- (bank_details), and each customer's bill setup — split by vehicle tag, period,
-- products, Bill To (bill_setups).
-- Only these keys; a picture up to about 500 KB.
create or replace function public.ledger_setting_set(p_key text, p_value jsonb)
returns void language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  if p_key not in ('slip_stamp', 'statement_stamp', 'slip_company', 'pi_stamp', 'quote_stamp', 'cn_stamp', 'letter_stamp', 'mac_uploads', 'bank_details', 'bill_setups') then
    raise exception 'Unknown setting %.', p_key;
  end if;
  if length(coalesce(p_value::text, '')) > 700000 then raise exception 'That picture is too big (keep it under 500 KB).'; end if;
  if p_value is null or p_value = 'null'::jsonb then
    delete from ledger_settings where key = p_key;
  else
    insert into ledger_settings (key, value, updated_at) values (p_key, p_value, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
end $$;

create or replace function public.ledger_imports_list(p_limit int default 20)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((select jsonb_agg(to_jsonb(i) order by i.id desc)
                   from (select * from ledger_imports order by id desc
                         limit greatest(1, least(coalesce(p_limit, 20), 200))) i), '[]'::jsonb);
end $$;


-- ---------------------------------------------------------------------
-- Phase 4: payments from the /payments app (a separate Supabase project).
-- The payments app hands its matched entries over (read-only on its side);
-- the ones picked here are added with source 'payments_app' and the payments
-- app's entry id, so they count in balances straight away. Excel stays the
-- source of truth: a Master Ledger upload drops each one once Master Paid
-- has it (step 4b of the import).
-- ---------------------------------------------------------------------
create or replace function public.ledger_payments_app_check(p_rows jsonb)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'Send at most 2000 payments at a time.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'ref', x.ref,
             'state', case
               when exists (select 1 from ledger_payments p where p.source = 'payments_app' and p.source_ref = btrim(x.ref))
                 then 'logged'
               when exists (select 1 from ledger_payments_app_discarded d where d.ref = btrim(x.ref))
                 then 'discarded'
               when exists (select 1 from ledger_payments p where p.source = 'master_ledger' and p.pay_date = x.pay_date
                              and p.customer_key = ledger_norm(x.customer) and p.amount = x.amount)
                 then 'in_excel'
               else 'new' end,
             'known', exists (select 1 from ledger_customers c where c.customer_key = ledger_norm(x.customer)))
           order by x.ord)
    from (select e.v ->> 'ref' as ref, (e.v ->> 'pay_date')::date as pay_date, e.v ->> 'customer' as customer,
                 (e.v ->> 'amount')::numeric as amount, e.ord
          from jsonb_array_elements(p_rows) with ordinality as e(v, ord)) x), '[]'::jsonb);
end $$;

create or replace function public.ledger_payments_app_log(p_rows jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare v_import bigint; n int;
begin
  perform ledger_assert_member();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'Send at most 2000 payments at a time.';
  end if;
  insert into ledger_imports (kind, file_name, by_email)
  values ('payments_app', 'Payments app', coalesce(auth.jwt() ->> 'email', '')) returning id into v_import;
  insert into ledger_payments (pay_date, customer, customer_key, amount, mode, source, source_ref, seq, import_id)
  select x.pay_date, btrim(x.customer), ledger_norm(x.customer), x.amount, btrim(coalesce(x.mode, '')),
         'payments_app', btrim(x.ref), 0, v_import
  from jsonb_to_recordset(p_rows) as x(ref text, pay_date date, customer text, amount numeric, mode text)
  where btrim(coalesce(x.ref, '')) <> '' and x.pay_date is not null and x.amount is not null and x.amount > 0
    and btrim(coalesce(x.customer, '')) <> ''
    and not exists (select 1 from ledger_payments_app_discarded d where d.ref = btrim(x.ref))
  on conflict (source, source_ref) where source_ref is not null do nothing;
  get diagnostics n = row_count;
  update ledger_imports set counts = jsonb_build_object('payments', n) where id = v_import;
  return jsonb_build_object('added', n, 'sent', jsonb_array_length(p_rows), 'import_id', v_import);
end $$;

-- The payments-app entries Excel doesn't have yet (they go at the next upload).
create or replace function public.ledger_payments_app_list()
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((select jsonb_agg(jsonb_build_object(
                     'id', p.id, 'pay_date', p.pay_date, 'customer', p.customer, 'amount', p.amount,
                     'mode', p.mode, 'ref', p.source_ref, 'created_at', p.created_at)
                   order by p.pay_date desc, p.id desc)
                   from ledger_payments p where p.source = 'payments_app'), '[]'::jsonb);
end $$;

create or replace function public.ledger_payments_app_delete(p_id bigint)
returns void language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  delete from ledger_payments where id = p_id and source = 'payments_app';
end $$;

-- Discard / restore a payments-app entry (ledger only). Discarding one that
-- was already logged takes it back out of the ledger too.
create or replace function public.ledger_payments_app_discard(p_ref text, p_pay_date date, p_customer text, p_amount numeric)
returns void language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  if btrim(coalesce(p_ref, '')) = '' then raise exception 'Which entry?'; end if;
  insert into ledger_payments_app_discarded (ref, pay_date, customer, amount, by_email)
  values (btrim(p_ref), p_pay_date, coalesce(p_customer, ''), p_amount, coalesce(auth.jwt() ->> 'email', ''))
  on conflict (ref) do nothing;
  delete from ledger_payments where source = 'payments_app' and source_ref = btrim(p_ref);
end $$;

create or replace function public.ledger_payments_app_restore(p_ref text)
returns void language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  delete from ledger_payments_app_discarded where ref = btrim(coalesce(p_ref, ''));
end $$;

-- ---------------------------------------------------------------------
-- Phase 5: Home dashboard. Sales and payments of p_from..p_to summed per
-- day / product / customer (small enough for a phone), each product's
-- highest bill price per day (the day's RSP, for the margin — Module14), and
-- everyone's outstanding today: ledger customers as on their sheet, bulk
-- groups as on their *_Bulk sheet (opening + amount − paid − TDS − shortage).
-- ---------------------------------------------------------------------
create or replace function public.ledger_dashboard(p_from date, p_to date)
returns jsonb language plpgsql stable set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform ledger_assert_member();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Pick a From date on or before the To date.';
  end if;
  if p_to - p_from > 800 then raise exception 'Pick at most two years at a time.'; end if;
  return jsonb_build_object(
    'today', v_today,
    'sales', coalesce((select jsonb_agg(jsonb_build_array(a.d, a.product, a.k, a.qty, a.amt, a.n) order by a.d)
               from (select s.sale_date as d, s.product, s.customer_key as k, sum(coalesce(s.qty, 0)) as qty,
                            sum(coalesce(s.amount, 0)) as amt, count(*) as n
                     from ledger_sales s where s.sale_date between p_from and p_to group by 1, 2, 3) a), '[]'::jsonb),
    'rsp', coalesce((select jsonb_agg(jsonb_build_array(a.d, a.product, a.rsp) order by a.d)
             from (select s.sale_date as d, s.product, max(s.rate) as rsp
                   from ledger_sales s
                   where s.product in ('HSD', 'MS', 'XG') and s.rate > 0
                     and s.sale_date between p_from - 15 and p_to + 15 group by 1, 2) a), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_array(a.d, a.k, a.amt) order by a.d)
                  from (select p.pay_date as d, p.customer_key as k, sum(p.amount) as amt
                        from ledger_payments p where p.pay_date between p_from and p_to group by 1, 2) a), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(jsonb_build_array(c.customer_key, c.name, c.ledger, c.bulk_group) order by c.name)
                   from ledger_customers c where not c.archived), '[]'::jsonb),
    'groups', coalesce((select jsonb_agg(jsonb_build_array(g.code, g.title) order by g.code)
                from ledger_bulk_groups g), '[]'::jsonb),
    'outstanding', coalesce((select jsonb_agg(x order by (x ->> 2)::numeric desc) from (
        select jsonb_build_array('c', c.customer_key, ledger_balance_before(c.customer_key, v_today + 1)) as x
        from ledger_customers c where c.ledger is not null and c.bulk_group is null and not c.archived
        union all
        select jsonb_build_array('g', g.code,
                 coalesce(g.opening, 0)
                 -- bills less any TDS / shortage typed on a bill row (as the sheet's
                 -- Summary sums its whole TDS and Shortage columns)
                 + coalesce((select sum(s.amount - coalesce(s.tds, 0) - coalesce(s.shortage, 0))
                             from ledger_sales s join ledger_customers c on c.customer_key = s.customer_key
                             where c.bulk_group = g.code and s.sale_date >= coalesce(g.period_from, '1900-01-01'::date)
                               and s.sale_date <= v_today), 0)
                 - coalesce((select sum(p.amount + coalesce(p.tds, 0) + coalesce(p.shortage, 0))
                             from ledger_payments p join ledger_customers c on c.customer_key = p.customer_key
                             where c.bulk_group = g.code and p.pay_date >= coalesce(g.period_from, '1900-01-01'::date)
                               and p.pay_date <= v_today), 0))
        from ledger_bulk_groups g) o), '[]'::jsonb));
end $$;

-- Loans & EMI ---------------------------------------------------------------
create or replace function public.ledger_loans_list()
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((select jsonb_agg(l.loan || jsonb_build_object('lan', l.lan, 'unpaid', to_jsonb(l.unpaid),
                                                                 'updated_at', l.updated_at, 'updated_by', l.updated_by)
                                    order by coalesce(l.loan ->> 'veh', ''), l.lan)
                   from ledger_loans l), '[]'::jsonb);
end $$;

-- Add or replace a loan (by its account no.). p_unpaid null keeps the EMIs
-- marked not paid; p_old_lan renames one (its account no. was typed wrong).
create or replace function public.ledger_loan_save(p_loan jsonb, p_unpaid int[] default null, p_old_lan text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_lan text := btrim(coalesce(p_loan ->> 'lan', ''));
  v_old text := nullif(btrim(coalesce(p_old_lan, '')), '');
  v_keep int[];
begin
  perform ledger_assert_member();
  if v_lan = '' then raise exception 'The loan needs its account / agreement no.'; end if;
  if jsonb_typeof(p_loan -> 'rows') is distinct from 'array' or jsonb_array_length(p_loan -> 'rows') = 0 then
    raise exception 'The loan has no EMIs.';
  end if;
  if jsonb_array_length(p_loan -> 'rows') > 480 then raise exception 'Too many EMIs (at most 480).'; end if;
  if length(p_loan::text) > 300000 then raise exception 'That loan is too big to save.'; end if;
  select unpaid into v_keep from ledger_loans where lan = coalesce(v_old, v_lan);
  if v_old is not null and v_old <> v_lan then
    if exists (select 1 from ledger_loans where lan = v_lan) then
      raise exception 'Loan % is already saved.', v_lan;
    end if;
    delete from ledger_loans where lan = v_old;
  end if;
  insert into ledger_loans (lan, loan, unpaid, updated_at, updated_by)
  values (v_lan, p_loan - 'lan' - 'unpaid' - 'updated_at' - 'updated_by',
          coalesce(p_unpaid, v_keep, '{}'), now(), coalesce(auth.jwt() ->> 'email', ''))
  on conflict (lan) do update set loan = excluded.loan, unpaid = excluded.unpaid,
    updated_at = now(), updated_by = excluded.updated_by;
  return jsonb_build_object('lan', v_lan);
end $$;

create or replace function public.ledger_loan_delete(p_lan text)
returns void language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  delete from ledger_loans where lan = btrim(coalesce(p_lan, ''));
  if not found then raise exception 'No loan %.', p_lan; end if;
end $$;

-- Mark one EMI not paid (p_unpaid true) or paid again — on its own, so two
-- phones marking different EMIs don't undo each other.
create or replace function public.ledger_loan_mark(p_lan text, p_n int, p_unpaid boolean)
returns jsonb language plpgsql set search_path = public as $$
declare v int[];
begin
  perform ledger_assert_member();
  update ledger_loans
     set unpaid = (select coalesce(array_agg(distinct x order by x), '{}')
                   from unnest(array_remove(unpaid, p_n) || case when p_unpaid then array[p_n] else '{}'::int[] end) x),
         updated_at = now(), updated_by = coalesce(auth.jwt() ->> 'email', '')
   where lan = btrim(coalesce(p_lan, ''))
  returning unpaid into v;
  if not found then raise exception 'No loan %.', p_lan; end if;
  return to_jsonb(v);
end $$;

-- Payments of p_from..p_to one by one, with how they came in (Master Paid's
-- Payment Mode: HDFC 1010, Cash, XtraPower, …) — for Payments → By mode.
-- The customer's name as the ledger has it.
create or replace function public.ledger_payments_range(p_from date, p_to date)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Pick a From date on or before the To date.';
  end if;
  if p_to - p_from > 800 then raise exception 'Pick at most two years at a time.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
             'id', p.id, 'pay_date', p.pay_date, 'customer', coalesce(c.name, p.customer), 'key', p.customer_key,
             'amount', p.amount, 'mode', p.mode, 'remarks', p.remarks, 'source', p.source)
             order by p.pay_date, p.seq, p.id)
           from ledger_payments p left join ledger_customers c on c.customer_key = p.customer_key
           where p.pay_date between p_from and p_to), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Phase 6: one customer's ledger, as on their sheet in the Master Ledger.
--   p_group given: a *_Bulk sheet — every member's bills and payments since
--     the sheet's "period from", with the sheet's opening, unit / PO /
--     TDS / shortage / remarks.
--   otherwise: a ledger customer's sheet for p_from..p_to (a month), opening
--     = their balance on p_from.
-- ---------------------------------------------------------------------
create or replace function public.ledger_account(p_key text, p_group text, p_from date, p_to date)
returns jsonb language plpgsql stable set search_path = public as $$
declare g ledger_bulk_groups; c ledger_customers; v_from date; v_to date;
begin
  perform ledger_assert_member();
  if nullif(btrim(coalesce(p_group, '')), '') is not null then
    select * into g from ledger_bulk_groups where code = btrim(p_group);
    if not found then raise exception 'No bulk ledger %.', p_group; end if;
    v_from := coalesce(g.period_from, '1900-01-01'::date);
    v_to := coalesce(p_to, '2999-12-31'::date);
    return jsonb_build_object(
      'kind', 'bulk',
      'group', jsonb_build_object('code', g.code, 'title', g.title, 'kind', g.kind, 'units', g.units,
                                  'period_from', g.period_from, 'opening', g.opening, 'layout', g.layout),
      'members', coalesce((select jsonb_agg(jsonb_build_object('key', m.customer_key, 'name', m.name) order by m.name)
                           from ledger_customers m where m.bulk_group = g.code), '[]'::jsonb),
      'sales', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', s.id, 'product', s.product, 'bill_no', s.bill_no, 'sale_date', s.sale_date, 'qty', s.qty,
                  'rate', s.rate, 'amount', s.amount, 'customer', s.customer, 'item', s.item, 'seq', s.seq,
                  'unit', s.unit, 'tds', s.tds, 'shortage', s.shortage, 'remarks', s.remarks)
                  order by s.sale_date, s.product, s.seq, s.id)
                from ledger_sales s join ledger_customers m on m.customer_key = s.customer_key
                where m.bulk_group = g.code and s.sale_date between v_from and v_to), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', p.id, 'pay_date', p.pay_date, 'customer', p.customer, 'amount', p.amount, 'mode', p.mode,
                  'tds', p.tds, 'shortage', p.shortage, 'remarks', p.remarks, 'unit', p.unit, 'seq', p.seq)
                  order by p.pay_date, p.seq, p.id)
                from ledger_payments p join ledger_customers m on m.customer_key = p.customer_key
                where m.bulk_group = g.code and p.pay_date between v_from and v_to), '[]'::jsonb));
  end if;
  select * into c from ledger_customers where customer_key = btrim(coalesce(p_key, ''));
  if not found then raise exception 'No customer %.', p_key; end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Pick a From date on or before the To date.';
  end if;
  if p_to - p_from > 400 then raise exception 'Pick at most 400 days at a time.'; end if;
  return jsonb_build_object(
    'kind', 'retail',
    'customer', jsonb_build_object('key', c.customer_key, 'name', c.name, 'ledger', c.ledger, 'title', c.title,
                                   'bill_address', c.bill_address, 'gstin', c.gstin, 'layout', c.layout,
                                   'opening', ledger_balance_before(c.customer_key, p_from)),
    'sales', coalesce((select jsonb_agg(jsonb_build_object(
                'id', s.id, 'product', s.product, 'bill_no', s.bill_no, 'sale_date', s.sale_date, 'vehicle', s.vehicle,
                'qty', s.qty, 'rate', s.rate, 'amount', s.amount, 'customer', s.customer, 'key', s.customer_key,
                'item', s.item, 'seq', s.seq) order by s.sale_date, s.product, s.seq, s.id)
              from ledger_sales s where s.customer_key = c.customer_key and s.sale_date between p_from and p_to), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('pay_date', p.pay_date, 'key', p.customer_key, 'amount', p.amount,
                                                              'mode', p.mode, 'remarks', p.remarks)
                  order by p.pay_date, p.seq, p.id)
                from ledger_payments p where p.customer_key = c.customer_key and p.pay_date between p_from and p_to), '[]'::jsonb),
    'first', (select min(d) from (select min(sale_date) as d from ledger_sales where customer_key = c.customer_key
                                  union all select min(pay_date) from ledger_payments where customer_key = c.customer_key) x));
end $$;

-- ---------------------------------------------------------------------
-- Quotes: Tanker Billing workbook, Proforma Invoices (PI Log)
-- ---------------------------------------------------------------------

-- Quotes → Import (the Tanker Billing workbook):
--   customers  the Customers table — replaces the Tanker Master (as a Master
--              Ledger upload does), so Daily Tanker Bills use it too
--   data       rate card, product rates, XtraPower figures, the Quotation
--              Maker's inputs and both sheets' wording -> setting tanker_billing
--   images     the sheets' letterheads and stamps (data: URLs) -> settings
--   pi_log     the PI Log sheet: PI Nos. not in the app are added, ones that
--              came from an earlier import are updated, ones made in the app
--              are kept as they are. data.pi_check is the app's comparison of
--              that sheet with the log before the import (shown on Quotes → PI Log).
create or replace function public.ledger_tanker_import(p_file_name text, p_payload jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_import bigint;
  v_cust   int := 0;
  v_new    int := 0;
  v_upd    int := 0;
  v_kept   int := 0;
  v_img    int := 0;
  v_cn     int := 0;
  v_cn_kept int := 0;
  r        record;
  v_old    ledger_proforma%rowtype;
  v_id     int;
  k        text;
begin
  perform ledger_assert_member();
  if jsonb_typeof(p_payload -> 'data') is distinct from 'object' then
    raise exception 'Nothing to import — choose the Tanker Billing workbook.';
  end if;
  insert into ledger_imports (kind, file_name, by_email)
  values ('tanker_billing', coalesce(p_file_name, ''), coalesce(auth.jwt() ->> 'email', ''))
  returning id into v_import;

  if jsonb_array_length(coalesce(p_payload -> 'customers', '[]'::jsonb)) > 0 then
    delete from ledger_tanker_customers where true;
    insert into ledger_tanker_customers (company, hsd_rate, address, payment, po_label, po_no, price_tier, seq)
    select distinct on (btrim(x.company)) btrim(x.company), x.hsd_rate, coalesce(x.address, '{}'),
           coalesce(x.payment, '{}'), coalesce(x.po_label, ''), coalesce(x.po_no, ''),
           coalesce(x.price_tier, ''), t.n::int
    from jsonb_array_elements(p_payload -> 'customers') with ordinality as t(v, n),
         jsonb_to_record(t.v) as x(company text, hsd_rate numeric, address text[], payment text[],
                                   po_label text, po_no text, price_tier text)
    where btrim(coalesce(x.company, '')) <> ''
    order by btrim(x.company), t.n;
    get diagnostics v_cust = row_count;
  end if;

  insert into ledger_settings as st (key, value, updated_at)
  values ('tanker_billing', (p_payload -> 'data') || jsonb_build_object('file_name', coalesce(p_file_name, ''),
          'imported_at', now(), 'by_email', coalesce(auth.jwt() ->> 'email', '')), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();

  foreach k in array array['pi_letterhead', 'pi_stamp', 'quote_letterhead', 'quote_stamp', 'cn_letterhead', 'cn_stamp'] loop
    if coalesce(p_payload -> 'images' ->> k, '') like 'data:image/%' then
      if length(p_payload -> 'images' ->> k) > 2000000 then
        raise exception 'The % picture in the workbook is too big (keep it under 1.5 MB).', k;
      end if;
      insert into ledger_settings (key, value, updated_at)
      values (k, jsonb_build_object('data_url', p_payload -> 'images' ->> k, 'name', 'Tanker Billing workbook'), now())
      on conflict (key) do update set value = excluded.value, updated_at = now();
      v_img := v_img + 1;
    end if;
  end loop;

  for r in
    select x.*
    from jsonb_to_recordset(coalesce(p_payload -> 'pi_log', '[]'::jsonb)) as x(
      log_id int, pi_no text, pi_date date, valid_to date, customer text, gstin text, place text, po_no text,
      po_date date, description text, hsn text, qty numeric, rate numeric, rsp numeric, sub_total numeric,
      round_off numeric, grand_total numeric, points numeric, words text, contact text,
      printed_at timestamptz, printed_by text)
    where btrim(coalesce(x.pi_no, '')) <> ''
  loop
    select * into v_old from ledger_proforma where pi_key = lower(btrim(r.pi_no));
    if found and v_old.source = 'app' then
      v_kept := v_kept + 1;
      continue;
    end if;
    if found and (v_old.pi_date, v_old.valid_to, v_old.customer, v_old.gstin, v_old.place, v_old.po_no, v_old.po_date,
                  v_old.description, v_old.hsn, v_old.qty, v_old.rate, v_old.rsp, v_old.sub_total, v_old.round_off,
                  v_old.grand_total, v_old.points, v_old.words, v_old.contact, v_old.printed_by)
       is not distinct from
                 (r.pi_date, r.valid_to, coalesce(r.customer, ''), coalesce(r.gstin, ''), coalesce(r.place, ''),
                  coalesce(r.po_no, ''), r.po_date, coalesce(r.description, ''), coalesce(r.hsn, ''), r.qty, r.rate, r.rsp,
                  r.sub_total, r.round_off, r.grand_total, r.points, coalesce(r.words, ''), coalesce(r.contact, ''),
                  coalesce(r.printed_by, '')) then
      continue;                                              -- same as last time: nothing to refresh
    end if;
    if found then
      v_id := v_old.id;
      v_upd := v_upd + 1;
    else
      v_id := case when r.log_id is not null and r.log_id > 0
                    and not exists (select 1 from ledger_proforma where id = r.log_id) then r.log_id
                   else (select coalesce(max(id), 0) + 1 from ledger_proforma) end;
      v_new := v_new + 1;
    end if;
    insert into ledger_proforma as p (id, pi_no, pi_date, valid_to, customer, gstin, place, po_no, po_date, description, hsn,
                                      qty, rate, rsp, sub_total, round_off, grand_total, points, words, contact,
                                      printed_at, printed_by, source, doc)
    values (v_id, btrim(r.pi_no), r.pi_date, r.valid_to, coalesce(r.customer, ''), coalesce(r.gstin, ''),
            coalesce(r.place, ''), coalesce(r.po_no, ''), r.po_date, coalesce(r.description, ''), coalesce(r.hsn, ''),
            r.qty, r.rate, r.rsp, r.sub_total, r.round_off, r.grand_total, r.points, coalesce(r.words, ''),
            coalesce(r.contact, ''), coalesce(r.printed_at, now()), coalesce(r.printed_by, ''), 'workbook', null)
    on conflict (id) do update set
      pi_no = excluded.pi_no, pi_date = excluded.pi_date, valid_to = excluded.valid_to, customer = excluded.customer,
      gstin = excluded.gstin, place = excluded.place, po_no = excluded.po_no, po_date = excluded.po_date,
      description = excluded.description, hsn = excluded.hsn, qty = excluded.qty, rate = excluded.rate, rsp = excluded.rsp,
      sub_total = excluded.sub_total, round_off = excluded.round_off, grand_total = excluded.grand_total,
      points = excluded.points, words = excluded.words, contact = excluded.contact, printed_at = excluded.printed_at,
      printed_by = excluded.printed_by, source = 'workbook', doc = null;
  end loop;

  -- the credit notes' log (XP Cr Note Log): the workbook's notes; one made in
  -- the app with the same number is kept as the app's
  for r in
    select x.*
    from jsonb_to_recordset(coalesce(p_payload -> 'cn_log', '[]'::jsonb)) as x(
      log_id int, cn_no text, cn_date date, customer text, credit numeric, printed_at timestamptz,
      printed_by text, reprints int, last_reprint timestamptz, "row" jsonb)
    where btrim(coalesce(x.cn_no, '')) <> ''
  loop
    if exists (select 1 from ledger_credit_notes where cn_key = lower(btrim(r.cn_no)) and source = 'app') then
      v_cn_kept := v_cn_kept + 1;
      continue;
    end if;
    select id into v_id from ledger_credit_notes where cn_key = lower(btrim(r.cn_no));
    if not found then
      v_id := case when r.log_id is not null and r.log_id > 0
                    and not exists (select 1 from ledger_credit_notes where id = r.log_id) then r.log_id
                   else (select coalesce(max(id), 0) + 1 from ledger_credit_notes) end;
    end if;
    insert into ledger_credit_notes as c (id, cn_no, cn_date, customer, credit, row, doc, printed_at, printed_by,
                                          reprints, last_reprint, source)
    values (v_id, btrim(r.cn_no), r.cn_date, coalesce(r.customer, ''), r.credit, coalesce(r."row", '{}'::jsonb), null,
            coalesce(r.printed_at, now()), coalesce(r.printed_by, ''), coalesce(r.reprints, 0), r.last_reprint, 'workbook')
    on conflict (id) do update set cn_no = excluded.cn_no, cn_date = excluded.cn_date, customer = excluded.customer,
      credit = excluded.credit, row = excluded.row, printed_at = excluded.printed_at, printed_by = excluded.printed_by,
      reprints = greatest(c.reprints, excluded.reprints), last_reprint = coalesce(excluded.last_reprint, c.last_reprint),
      source = 'workbook', doc = null;
    v_cn := v_cn + 1;
  end loop;

  -- the app's check of Excel's PI Log against its own (kept with the data above)
  update ledger_imports set counts = jsonb_build_object('customers', v_cust, 'pi_new', v_new, 'pi_updated', v_upd,
           'pi_kept', v_kept, 'images', v_img, 'cn', v_cn, 'cn_kept', v_cn_kept,
           'pi_differ', jsonb_array_length(coalesce(p_payload -> 'data' -> 'pi_check' -> 'differ', '[]'::jsonb)),
           'pi_not_in_excel', jsonb_array_length(coalesce(p_payload -> 'data' -> 'pi_check' -> 'missing_in_excel', '[]'::jsonb)))
  where id = v_import;
  return jsonb_build_object('customers', v_cust, 'pi_new', v_new, 'pi_updated', v_upd, 'pi_kept', v_kept,
                            'images', v_img, 'cn', v_cn, 'cn_kept', v_cn_kept, 'import_id', v_import);
end $$;

create or replace function public.ledger_pi_list()
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((select jsonb_agg(to_jsonb(p) - 'pi_key' order by p.id) from ledger_proforma p), '[]'::jsonb);
end $$;

-- Print & Log PI (the PrintAndLogPI macro): PI No., buyer and quantity are
-- needed; a PI No. already in the log comes back as {status: 'exists'} with
-- that entry, unless p_replace — then the entry is rewritten under its own
-- Log ID. A new PI gets the next Log ID.
create or replace function public.ledger_pi_save(p_pi jsonb, p_replace boolean default false)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_no  text := btrim(coalesce(p_pi ->> 'pi_no', ''));
  v_old ledger_proforma%rowtype;
  v_id  int;
  v_row ledger_proforma%rowtype;
  v_found boolean;
begin
  perform ledger_assert_member();
  if v_no = '' then raise exception 'Proforma Invoice No. is blank.'; end if;
  if btrim(coalesce(p_pi ->> 'customer', '')) = '' then raise exception 'Buyer is blank.'; end if;
  if coalesce((p_pi ->> 'qty')::numeric, 0) <= 0 then raise exception 'Quantity is missing or zero.'; end if;
  lock table ledger_proforma in share row exclusive mode;
  select * into v_old from ledger_proforma where pi_key = lower(v_no);
  v_found := found;
  if v_found and not coalesce(p_replace, false) then
    return jsonb_build_object('status', 'exists', 'existing', to_jsonb(v_old) - 'pi_key');
  end if;
  v_id := case when v_found then v_old.id else (select coalesce(max(id), 0) + 1 from ledger_proforma) end;
  insert into ledger_proforma as p (id, pi_no, pi_date, valid_to, customer, gstin, place, po_no, po_date, description, hsn,
                                    qty, rate, rsp, sub_total, round_off, grand_total, points, words, contact,
                                    printed_at, printed_by, source, doc)
  values (v_id, v_no, (p_pi ->> 'pi_date')::date, (p_pi ->> 'valid_to')::date, btrim(p_pi ->> 'customer'),
          coalesce(p_pi ->> 'gstin', ''), coalesce(p_pi ->> 'place', ''), coalesce(p_pi ->> 'po_no', ''),
          nullif(p_pi ->> 'po_date', '')::date, coalesce(p_pi ->> 'description', ''), coalesce(p_pi ->> 'hsn', ''),
          (p_pi ->> 'qty')::numeric, (p_pi ->> 'rate')::numeric, (p_pi ->> 'rsp')::numeric,
          (p_pi ->> 'sub_total')::numeric, (p_pi ->> 'round_off')::numeric, (p_pi ->> 'grand_total')::numeric,
          (p_pi ->> 'points')::numeric, coalesce(p_pi ->> 'words', ''), coalesce(p_pi ->> 'contact', ''),
          now(), coalesce(nullif(p_pi ->> 'printed_by', ''), auth.jwt() ->> 'email', ''), 'app',
          case when jsonb_typeof(p_pi -> 'doc') = 'object' then p_pi -> 'doc' end)
  on conflict (id) do update set
    pi_no = excluded.pi_no, pi_date = excluded.pi_date, valid_to = excluded.valid_to, customer = excluded.customer,
    gstin = excluded.gstin, place = excluded.place, po_no = excluded.po_no, po_date = excluded.po_date,
    description = excluded.description, hsn = excluded.hsn, qty = excluded.qty, rate = excluded.rate, rsp = excluded.rsp,
    sub_total = excluded.sub_total, round_off = excluded.round_off, grand_total = excluded.grand_total,
    points = excluded.points, words = excluded.words, contact = excluded.contact, printed_at = excluded.printed_at,
    printed_by = excluded.printed_by, source = 'app', doc = excluded.doc
  returning * into v_row;
  return jsonb_build_object('status', case when v_found then 'replaced' else 'logged' end, 'row', to_jsonb(v_row) - 'pi_key');
end $$;

-- Credit notes: the log, and Save/Print & Log (PrintAndLogXPCreditNote): a
-- number already in the log is refused (as the macro does — reprint it from
-- the log, or change the number); a new note gets the next Log ID.
create or replace function public.ledger_cn_list()
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((select jsonb_agg(to_jsonb(c) - 'cn_key' order by c.id) from ledger_credit_notes c), '[]'::jsonb);
end $$;

create or replace function public.ledger_cn_save(p_cn jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_no  text := btrim(coalesce(p_cn ->> 'cn_no', ''));
  v_old ledger_credit_notes%rowtype;
  v_id  int;
  v_row ledger_credit_notes%rowtype;
begin
  perform ledger_assert_member();
  if v_no = '' then raise exception 'Enter the Credit Note No.'; end if;
  if btrim(coalesce(p_cn ->> 'customer', '')) = '' then raise exception 'Select a customer.'; end if;
  if coalesce((p_cn ->> 'credit')::numeric, 0) <= 0 then raise exception 'The credit amount is missing or zero.'; end if;
  lock table ledger_credit_notes in share row exclusive mode;
  select * into v_old from ledger_credit_notes where cn_key = lower(v_no);
  if found then
    return jsonb_build_object('status', 'exists', 'existing', to_jsonb(v_old) - 'cn_key');
  end if;
  v_id := (select coalesce(max(id), 0) + 1 from ledger_credit_notes);
  insert into ledger_credit_notes (id, cn_no, cn_date, customer, credit, row, doc, printed_at, printed_by, source)
  values (v_id, v_no, nullif(p_cn ->> 'cn_date', '')::date, btrim(p_cn ->> 'customer'), (p_cn ->> 'credit')::numeric,
          coalesce(p_cn -> 'row', '{}'::jsonb) || jsonb_build_object('Log ID', v_id),
          case when jsonb_typeof(p_cn -> 'doc') = 'object' then p_cn -> 'doc' end, now(),
          coalesce(nullif(p_cn ->> 'printed_by', ''), auth.jwt() ->> 'email', ''), 'app')
  returning * into v_row;
  return jsonb_build_object('status', 'logged', 'row', to_jsonb(v_row) - 'cn_key');
end $$;

-- ReprintXPCreditNote: one more duplicate copy made
create or replace function public.ledger_cn_reprinted(p_id int)
returns jsonb language plpgsql set search_path = public as $$
declare v_row ledger_credit_notes%rowtype;
begin
  perform ledger_assert_member();
  update ledger_credit_notes set reprints = reprints + 1, last_reprint = now() where id = p_id returning * into v_row;
  if not found then raise exception 'No credit note %.', p_id; end if;
  return to_jsonb(v_row) - 'cn_key';
end $$;

create or replace function public.ledger_cn_delete(p_id int)
returns void language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  delete from ledger_credit_notes where id = p_id;
  if not found then raise exception 'No credit note %.', p_id; end if;
end $$;

-- Register ------------------------------------------------------------------
-- Everything kept: {key: {data, file_name, updated_at, updated_by}}
create or replace function public.ledger_register_get()
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform ledger_assert_member();
  return coalesce((select jsonb_object_agg(r.key, jsonb_build_object('data', r.data, 'file_name', r.file_name,
                                                                     'updated_at', r.updated_at, 'updated_by', r.updated_by))
                   from ledger_register r), '{}'::jsonb);
end $$;

-- One workbook read in the app: p_kind 'dsr' | 'stock' (p_doc carries its
-- month) or 'dipchart'; p_log: mornings to add to the tank log
-- ({'YYYY-MM-DD|src': {MS, HSD, XG, ...}}, replacing the same day and source).
create or replace function public.ledger_register_import(p_kind text, p_file_name text, p_doc jsonb, p_log jsonb default '{}'::jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_key text;
  v_month text := p_doc ->> 'month';
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_bad text;
begin
  perform ledger_assert_member();
  if p_kind in ('dsr', 'stock') then
    if v_month is null or v_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
      raise exception 'The workbook''s month wasn''t found (its title should read like "DIESEL MONTH OF NOVEMBER 2026").';
    end if;
    v_key := p_kind || ':' || v_month;
  elsif p_kind = 'dipchart' then
    v_key := 'dipchart';
  else
    raise exception 'Unknown register workbook %.', p_kind;
  end if;
  if jsonb_typeof(p_doc) is distinct from 'object' then raise exception 'Nothing to save.'; end if;
  if length(p_doc::text) > 400000 then raise exception 'That workbook is too big to keep.'; end if;
  p_log := coalesce(p_log, '{}'::jsonb);
  if jsonb_typeof(p_log) is distinct from 'object' then raise exception 'The tank log must be an object.'; end if;
  select k into v_bad from jsonb_object_keys(p_log) k
   where k !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[|](mac|log|chart)$' limit 1;
  if v_bad is not null then raise exception 'Bad tank log entry %.', v_bad; end if;
  insert into ledger_register (key, data, file_name, updated_at, updated_by)
  values (v_key, p_doc, coalesce(p_file_name, ''), now(), v_email)
  on conflict (key) do update set data = excluded.data, file_name = excluded.file_name,
    updated_at = now(), updated_by = excluded.updated_by;
  if p_log <> '{}'::jsonb then
    insert into ledger_register (key, data, file_name, updated_at, updated_by)
    values ('tanklog', p_log, coalesce(p_file_name, ''), now(), v_email)
    on conflict (key) do update set data = ledger_register.data || excluded.data, file_name = excluded.file_name,
      updated_at = now(), updated_by = excluded.updated_by;
  end if;
  return jsonb_build_object('key', v_key, 'month', v_month,
                            'mornings', (select count(*) from jsonb_object_keys(p_log)));
end $$;

-- What's typed on the Register: p_key 'dips:YYYY-MM' or 'adjust:YYYY-MM',
-- p_data the whole of it (replaced)
create or replace function public.ledger_register_save(p_key text, p_data jsonb)
returns jsonb language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  if coalesce(p_key, '') !~ '^((dips|adjust):[0-9]{4}-(0[1-9]|1[0-2])|inspections)$' then
    raise exception 'Unknown register entry %.', p_key;
  end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Nothing to save.'; end if;
  if length(p_data::text) > 100000 then raise exception 'That is too big to keep.'; end if;
  insert into ledger_register (key, data, file_name, updated_at, updated_by)
  values (p_key, p_data, '', now(), coalesce(auth.jwt() ->> 'email', ''))
  on conflict (key) do update set data = excluded.data, updated_at = now(), updated_by = excluded.updated_by;
  return jsonb_build_object('key', p_key);
end $$;

create or replace function public.ledger_pi_delete(p_id int)
returns void language plpgsql set search_path = public as $$
begin
  perform ledger_assert_member();
  delete from ledger_proforma where id = p_id;
  if not found then raise exception 'No PI Log entry %.', p_id; end if;
end $$;

-- ---------------------------------------------------------------------
-- From the Mac: the Google Drive sync script (vriddhi_gdrive.sh) also
-- uploads Master Ledger.xlsm, Tanker Billing.xlsm and the Register's
-- workbooks (E-DSR, Stock Register, DIP Chart) to this private
-- bucket, signed in as a ledger member; the app shows them on Home and
-- Import ("New from your Mac") and imports one with the usual preview.
-- Only members can read or write it. (Skipped where there's no Supabase
-- Storage, e.g. a plain Postgres.)
-- ---------------------------------------------------------------------
do $do$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit)
  values ('ledger-uploads', 'ledger-uploads', false, 52428800)
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
  execute 'drop policy if exists ledger_uploads_read on storage.objects';
  execute 'drop policy if exists ledger_uploads_add on storage.objects';
  execute 'drop policy if exists ledger_uploads_change on storage.objects';
  execute 'drop policy if exists ledger_uploads_remove on storage.objects';
  execute $p$create policy ledger_uploads_read on storage.objects for select to authenticated
           using (bucket_id = 'ledger-uploads' and (select public.ledger_is_member()))$p$;
  execute $p$create policy ledger_uploads_add on storage.objects for insert to authenticated
           with check (bucket_id = 'ledger-uploads' and (select public.ledger_is_member()))$p$;
  execute $p$create policy ledger_uploads_change on storage.objects for update to authenticated
           using (bucket_id = 'ledger-uploads' and (select public.ledger_is_member()))
           with check (bucket_id = 'ledger-uploads' and (select public.ledger_is_member()))$p$;
  execute $p$create policy ledger_uploads_remove on storage.objects for delete to authenticated
           using (bucket_id = 'ledger-uploads' and (select public.ledger_is_member()))$p$;
end $do$;

-- ---------------------------------------------------------------------
-- Function permissions: nothing for anon; the app's functions for
-- logged-in users (who still have to be members); the member list is
-- managed from the SQL Editor only.
-- ---------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'ledger\_%'
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname in ('ledger_add_member', 'ledger_remove_member') then
      execute format('revoke all on function %s from authenticated', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
