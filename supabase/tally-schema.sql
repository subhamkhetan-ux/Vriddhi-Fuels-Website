-- =====================================================================
-- VRIDDHI FUELS — Tally Voucher App schema
-- Run this in the SQL Editor of a DEDICATED Supabase project (separate
-- from the indent-app project). Safe to re-run.
--
-- Design:
--  * All signed-in employees share one live dataset (vouchers, parties,
--    series counters, prices) — changes appear on every device instantly
--    via Supabase realtime.
--  * Invoice numbers are assigned SERVER-SIDE inside an advisory lock, so
--    two employees saving at the same moment can never get the same number.
--    Numbers are gap-free: the next number is the smallest unused number
--    above the per-series baseline; deleting a voucher (or moving it to a
--    different series while editing) frees its number for reuse.
--  * Clients get read-only table access; every write goes through a
--    SECURITY DEFINER function that validates and audits the change.
-- =====================================================================

-- gen_random_uuid() is built into PostgreSQL 13+ (including Supabase).

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create table if not exists public.tally_settings (
  id         int     primary key default 1 check (id = 1),
  company    text    not null default 'VRIDDHI FUELS (2026-27)',
  auto_clear boolean not null default false  -- clear vouchers older than 2 days on open
);
-- add the column if an earlier version of this table already exists
alter table public.tally_settings add column if not exists auto_clear boolean not null default false;
-- Fuel slips (the Master Ledger's Print Bills credit memo): the heading
-- {title, mobile, lines[]} and the signature picture {data_url, name}
-- printed on every slip, shared by every employee. null = app defaults /
-- no signature.
alter table public.tally_settings add column if not exists slip_header jsonb;
alter table public.tally_settings add column if not exists slip_stamp  jsonb;
-- When on, `company` is the name without a year and every XML export goes to
-- "<company> (<financial year of the vouchers' date>)", e.g. (2027-28).
alter table public.tally_settings add column if not exists company_fy boolean not null default false;

create table if not exists public.tally_series (
  key      text primary key check (key in ('hsd','ms','xg')),
  baseline text not null,          -- "last invoice number used" (import/Settings)
  rate     numeric(10,2) not null  -- today's price ₹/LTR
);

create table if not exists public.tally_parties (
  name            text primary key,
  gstin           text,   -- party GST details (from the Master import) so
  reg_type        text,   -- exported vouchers carry correct GST information
  state           text,
  place_of_supply text,
  pincode         text,
  country         text
);
-- add the columns if an earlier version of this table already exists
alter table public.tally_parties add column if not exists gstin           text;
alter table public.tally_parties add column if not exists reg_type        text;
alter table public.tally_parties add column if not exists state           text;
alter table public.tally_parties add column if not exists place_of_supply text;
alter table public.tally_parties add column if not exists pincode         text;
alter table public.tally_parties add column if not exists country         text;
-- what Tally prints on the customer's vouchers (Day Book XML download)
alter table public.tally_parties add column if not exists address         jsonb;
alter table public.tally_parties add column if not exists pan             text;
alter table public.tally_parties add column if not exists vat_dealer_type text;
alter table public.tally_parties add column if not exists mailing_name    text;
-- when the customer last came in a Master import: the bridge posts only with these
-- details, so a customer never imported waits for the Master instead of going unregistered
alter table public.tally_parties add column if not exists master_at       timestamptz;
update public.tally_parties set master_at = now()
  where master_at is null and (gstin is not null or reg_type is not null or state is not null or address is not null);

create table if not exists public.tally_vouchers (
  id          uuid primary key default gen_random_uuid(),
  series      text not null references public.tally_series(key),
  number      text not null,
  date        date not null,
  party       text not null,
  vehicle     text not null default '',
  qty         numeric(14,3) not null,
  rate        numeric(10,2) not null,
  item_amt    numeric(14,2) not null,
  party_amt   numeric(14,2) not null,
  roff        numeric(8,2)  not null default 0,
  status      text not null default 'pending'
              check (status in ('pending','exported','history')),
  source      text not null default 'app' check (source in ('app','tally')),
  exported_at timestamptz,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (series, number)
);

-- Invoices saved together (tally_save_vouchers) keep their order: now() is one
-- instant for the whole transaction, the clock is not.
alter table public.tally_vouchers alter column created_at set default clock_timestamp();

-- Sheets already saved, so a repeated request (lost answer, double tap) never
-- creates the invoices twice.
create table if not exists public.tally_batches (
  id         uuid primary key,
  saved      jsonb not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table public.tally_batches enable row level security;

create index if not exists tally_vouchers_status_idx on public.tally_vouchers(status);
create index if not exists tally_vouchers_series_idx on public.tally_vouchers(series);
create index if not exists tally_vouchers_date_idx   on public.tally_vouchers(date desc);

-- Seed (values verified from the client's real daybook, Apr–Jul 2026)
insert into public.tally_settings (id) values (1) on conflict do nothing;
insert into public.tally_series (key, baseline, rate) values
  ('hsd', '1639',  100.74),
  ('ms',  'MS319', 109.01),
  ('xg',  'XG6',   106.34)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- Row Level Security: signed-in users can read everything; no direct
-- writes (all mutations go through the RPCs below, which run as owner).
-- (Roles exist on Supabase already; created here only when the schema is
-- loaded into a plain Postgres, e.g. for testing.)
-- ---------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
end $$;

alter table public.tally_settings enable row level security;
alter table public.tally_series   enable row level security;
alter table public.tally_parties  enable row level security;
alter table public.tally_vouchers enable row level security;

drop policy if exists tally_settings_read on public.tally_settings;
create policy tally_settings_read on public.tally_settings
  for select to authenticated using (true);
drop policy if exists tally_series_read on public.tally_series;
create policy tally_series_read on public.tally_series
  for select to authenticated using (true);
drop policy if exists tally_parties_read on public.tally_parties;
create policy tally_parties_read on public.tally_parties
  for select to authenticated using (true);
drop policy if exists tally_vouchers_read on public.tally_vouchers;
create policy tally_vouchers_read on public.tally_vouchers
  for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------

create or replace function public._tally_auth() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
end $$;

-- numeric part of an invoice number ('MS319' -> 319); -1 when none
create or replace function public._tally_numpart(n text) returns bigint
language sql immutable as $$
  select coalesce(nullif(substring(coalesce(n,'') from '(\d+)\s*$'), '')::bigint, -1)
$$;

-- Next free number for a series: smallest unused number above the baseline,
-- preserving the baseline's prefix and zero-padding. Caller must hold the
-- per-series advisory lock.
create or replace function public._tally_next_number(s text) returns text
language plpgsql security definer set search_path = public as $$
declare
  base   text;
  pfx    text;
  digits text;
  n      bigint;
  cand   text;
begin
  select baseline into base from tally_series where key = s;
  if base is null then
    raise exception 'Unknown series %', s;
  end if;
  digits := substring(base from '(\d+)\s*$');
  if digits is null then
    return base || '1';
  end if;
  pfx := regexp_replace(base, '\d+\s*$', '');
  n := digits::bigint;
  loop
    n := n + 1;
    cand := pfx || case when length(n::text) < length(digits)
                        then lpad(n::text, length(digits), '0')
                        else n::text end;
    exit when not exists (select 1 from tally_vouchers where series = s and number = cand);
  end loop;
  return cand;
end $$;

-- Advance a series' baseline to the highest number among the given voucher
-- ids, so exported/cleared numbers are never handed out again.
create or replace function public._tally_bump_baselines(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  update tally_series ts set baseline = best.number
  from (
    select distinct on (series) series, number
    from tally_vouchers
    where id = any(p_ids)
    order by series, _tally_numpart(number) desc
  ) best
  where ts.key = best.series
    and _tally_numpart(best.number) > _tally_numpart(ts.baseline);
end $$;

-- ---------------------------------------------------------------------
-- RPCs (the client's only write path)
-- ---------------------------------------------------------------------

-- Create (p_id null) or edit (p_id set) a voucher. Numbers are assigned
-- here, atomically; an edited voucher keeps its number unless the series
-- changed; edits always return the voucher to 'pending'.
create or replace function public.tally_save_voucher(
  p_id uuid, p_series text, p_date date, p_party text, p_vehicle text,
  p_qty numeric, p_rate numeric, p_item_amt numeric, p_party_amt numeric,
  p_roff numeric
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v   tally_vouchers;
  num text;
  rid uuid;
begin
  perform _tally_auth();
  if coalesce(p_party,'') = '' then raise exception 'Party is required'; end if;
  if p_qty is null  or p_qty  <= 0 then raise exception 'Quantity must be positive'; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'Rate must be positive'; end if;
  if p_item_amt is null or p_item_amt <= 0 then raise exception 'Amount must be positive'; end if;
  if abs(p_party_amt - (p_item_amt + coalesce(p_roff,0))) > 0.011 then
    raise exception 'Totals do not balance';
  end if;

  perform pg_advisory_xact_lock(hashtext('tally_series_' || p_series));

  if p_id is null then
    num := _tally_next_number(p_series);
    insert into tally_vouchers
      (series, number, date, party, vehicle, qty, rate, item_amt, party_amt, roff, created_by)
    values
      (p_series, num, p_date, p_party, coalesce(p_vehicle,''), p_qty, p_rate,
       p_item_amt, p_party_amt, coalesce(p_roff,0), auth.uid())
    returning id into rid;
    -- today's price is set only via Settings / daybook import, never as a
    -- side effect of saving a voucher (a customer's own rate must not move
    -- the shared default price)
  else
    select * into v from tally_vouchers
      where id = p_id and status in ('pending','exported') for update;
    if not found then
      raise exception 'Voucher not found or no longer editable';
    end if;
    if v.series = p_series then num := v.number;
    else num := _tally_next_number(p_series);
    end if;
    update tally_vouchers set
      series = p_series, number = num, date = p_date, party = p_party,
      vehicle = coalesce(p_vehicle,''), qty = p_qty, rate = p_rate,
      item_amt = p_item_amt, party_amt = p_party_amt, roff = coalesce(p_roff,0),
      status = 'pending', exported_at = null, updated_at = now()
    where id = p_id;
    rid := p_id;
  end if;

  -- inline-added parties become part of the shared list
  insert into tally_parties (name) values (p_party) on conflict do nothing;

  return jsonb_build_object('id', rid, 'number', num);
end $$;

-- Save a sheet of new invoices, all or none, numbered one after another in the
-- order given. p_first: {series: number} the operator was shown as the first
-- number of each product; if someone saved an invoice since, nothing is saved
-- and the message says what is next now. p_batch makes a repeat harmless.
-- p_rows: [{series, date, party, vehicle, qty, rate, item_amt, party_amt, roff}]
-- p_xml: the sheet goes to Tally as one XML file, never through the bridge's posting.
drop function if exists public.tally_save_vouchers(uuid, jsonb, jsonb);
create or replace function public.tally_save_vouchers(p_batch uuid, p_first jsonb, p_rows jsonb, p_xml boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r     jsonb;
  s     text;
  n     int := 0;
  nxt   text;
  saved jsonb := '[]'::jsonb;
begin
  perform _tally_auth();
  if p_batch is null then raise exception 'Batch id is required'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No invoices to save';
  end if;
  if jsonb_array_length(p_rows) > 200 then raise exception 'Save at most 200 invoices at a time'; end if;

  perform pg_advisory_xact_lock(hashtext('tally_batch_' || p_batch));
  select b.saved into saved from tally_batches b where id = p_batch;
  if found then return jsonb_build_object('saved', saved, 'again', true); end if;
  saved := '[]'::jsonb;

  -- hold every series of the sheet (always in the same order) until all are saved
  for s in select distinct x->>'series' from jsonb_array_elements(p_rows) x order by 1 loop
    perform pg_advisory_xact_lock(hashtext('tally_series_' || s));
    nxt := _tally_next_number(s);
    if nxt is distinct from p_first->>s then
      raise exception 'NUMBERS_MOVED: another invoice was saved meanwhile; the next number is now %', nxt;
    end if;
  end loop;

  perform set_config('vriddhi.tally_xml', case when p_xml then 'yes' else 'no' end, true);
  for r in select value from jsonb_array_elements(p_rows) with ordinality as t(value, at) order by at loop
    n := n + 1;
    begin
      saved := saved || jsonb_build_array(tally_save_voucher(null, r->>'series', (r->>'date')::date, r->>'party', r->>'vehicle',
        (r->>'qty')::numeric, (r->>'rate')::numeric, (r->>'item_amt')::numeric, (r->>'party_amt')::numeric, (r->>'roff')::numeric));
    exception when others then
      raise exception 'Invoice % of the sheet (%): % Nothing was saved.', n, coalesce(r->>'party',''), rtrim(sqlerrm,'.') || '.';
    end;
  end loop;

  perform set_config('vriddhi.tally_xml', 'no', true);
  -- An older tally-bridge.sql would post them as well as the XML: every invoice twice in Tally.
  if p_xml and exists (select 1 from tally_vouchers v where to_jsonb(v)->>'bridge_state' = 'queued'
      and v.id in (select (x->>'id')::uuid from jsonb_array_elements(saved) x)) then
    raise exception 'Re-run supabase/tally-bridge.sql in the Supabase SQL Editor first. Nothing was saved.';
  end if;

  insert into tally_batches (id, saved, created_by) values (p_batch, saved, auth.uid());
  return jsonb_build_object('saved', saved, 'again', false);
end $$;

-- Correct a voucher that already sits in old vouchers (moved there after a
-- Tally import, or loaded by a daybook import). It keeps its series, number,
-- status and source: the voucher exists in Tally under those already, so
-- renumbering here would only put the two out of step. The correction is not
-- sent to Tally — the operator makes the same change there.
create or replace function public.tally_edit_history_voucher(
  p_id uuid, p_date date, p_party text, p_vehicle text,
  p_qty numeric, p_rate numeric, p_item_amt numeric, p_party_amt numeric,
  p_roff numeric
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v tally_vouchers;
begin
  perform _tally_auth();
  if coalesce(p_party,'') = '' then raise exception 'Party is required'; end if;
  if p_qty is null  or p_qty  <= 0 then raise exception 'Quantity must be positive'; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'Rate must be positive'; end if;
  if p_item_amt is null or p_item_amt <= 0 then raise exception 'Amount must be positive'; end if;
  if abs(p_party_amt - (p_item_amt + coalesce(p_roff,0))) > 0.011 then
    raise exception 'Totals do not balance';
  end if;

  select * into v from tally_vouchers
    where id = p_id and status = 'history' for update;
  if not found then
    raise exception 'Old voucher not found';
  end if;

  update tally_vouchers set
    date = p_date, party = p_party, vehicle = coalesce(p_vehicle,''),
    qty = p_qty, rate = p_rate, item_amt = p_item_amt,
    party_amt = p_party_amt, roff = coalesce(p_roff,0), updated_at = now()
  where id = p_id;

  -- inline-added parties become part of the shared list
  insert into tally_parties (name) values (p_party) on conflict do nothing;

  return jsonb_build_object('id', p_id, 'number', v.number);
end $$;

-- A voucher can be deleted while it is still pending or exported (not once
-- moved to history). Its number is not reused unless it was never exported.
create or replace function public.tally_delete_voucher(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _tally_auth();
  delete from tally_vouchers where id = p_id and status in ('pending','exported');
  if not found then
    raise exception 'Voucher not found or already moved to old vouchers';
  end if;
end $$;

-- Exports are whole-day and repeatable: marking updates the timestamp on
-- every included voucher, whether or not it was exported before. The
-- baseline advances so these numbers are permanently reserved.
create or replace function public.tally_mark_exported(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform _tally_auth();
  update tally_vouchers set status = 'exported', exported_at = now(), updated_at = now()
    where id = any(p_ids) and status in ('pending','exported');
  get diagnostics n = row_count;
  perform _tally_bump_baselines(p_ids);
  return n;
end $$;

drop function if exists public.tally_clear_exported();

-- Optional cleanup after a day is confirmed imported in Tally: move that
-- day's app vouchers to old vouchers. Numbers are reserved (baseline bumped).
create or replace function public.tally_move_day(p_date date) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform _tally_auth();
  perform _tally_bump_baselines(array(
    select id from tally_vouchers where date = p_date and status in ('pending','exported')));
  update tally_vouchers set status = 'history', updated_at = now()
    where date = p_date and status in ('pending','exported');
  get diagnostics n = row_count;
  return n;
end $$;

-- Auto-clear: remove vouchers dated before the cutoff, reserving their
-- numbers first so they are never reused.
create or replace function public.tally_autoclear(p_cutoff date) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform _tally_auth();
  perform _tally_bump_baselines(array(select id from tally_vouchers where date < p_cutoff));
  perform set_config('vriddhi.keep_prices', 'yes', true);   -- the customers' prices outlive their vouchers
  delete from tally_vouchers where date < p_cutoff;
  perform set_config('vriddhi.keep_prices', 'no', true);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.tally_set_autoclear(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _tally_auth();
  update tally_settings set auto_clear = coalesce(p_on, false) where id = 1;
end $$;

create or replace function public.tally_set_company_fy(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _tally_auth();
  update tally_settings set company_fy = coalesce(p_on, false) where id = 1;
end $$;

-- Danger zone: clear ALL vouchers (numbering baselines are kept so the next
-- number continues where Tally left off). The WHERE clause is required by
-- Supabase's pg_safeupdate guard, which rejects unqualified DELETEs.
create or replace function public.tally_reset_vouchers() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform _tally_auth();
  perform _tally_bump_baselines(array(select id from tally_vouchers));
  perform set_config('vriddhi.keep_prices', 'yes', true);   -- prices are kept, as numbering is
  delete from tally_vouchers where id is not null;
  perform set_config('vriddhi.keep_prices', 'no', true);
  get diagnostics n = row_count;
  return n;
end $$;

-- Danger zone: clear the whole customer list. (WHERE required by pg_safeupdate.)
create or replace function public.tally_reset_parties() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform _tally_auth();
  delete from tally_parties where name is not null;
  get diagnostics n = row_count;
  return n;
end $$;

-- Bulk-load parsed daybook vouchers (source='tally', status='history').
-- Tally is the source of truth: a voucher that already exists in the app
-- with the same series+number is OVERWRITTEN with the daybook's version
-- (even if it was made in the app and is still pending/exported).
-- Baselines advance to the highest number seen; rates follow the latest
-- voucher per series. With the Tally bridge paired, vouchers it already
-- links to Tally (or is posting) are kept and counted as 'kept'.
create or replace function public.tally_import_daybook(p_vouchers jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r          jsonb;
  added      jsonb := '{"hsd":0,"ms":0,"xg":0}'::jsonb;
  updated    int := 0;
  kept       int := 0;
  sk         text;
  new_p      int := 0;
  best       text;
  v_inserted boolean;
begin
  perform _tally_auth();
  -- With the Tally bridge installed this tells its trigger the rows come FROM Tally:
  -- nothing is queued to post back, and bridge-linked or in-flight vouchers are kept
  -- as they are (the bridge already tracks their alterations). Harmless without it.
  perform set_config('vriddhi.tally_import', 'yes', true);

  for r in select * from jsonb_array_elements(coalesce(p_vouchers,'[]'::jsonb)) loop
    sk := r->>'seriesKey';
    if sk not in ('hsd','ms','xg') then continue; end if;
    insert into tally_vouchers
      (series, number, date, party, vehicle, qty, rate, item_amt, party_amt, roff,
       status, source, created_by)
    values
      (sk, r->>'number', (r->>'dateISO')::date, r->>'party',
       coalesce(r->>'vehicle',''), (r->>'qty')::numeric, (r->>'rate')::numeric,
       (r->>'amount')::numeric, (r->>'amount')::numeric, 0,
       'history', 'tally', auth.uid())
    on conflict (series, number) do update set
      date = excluded.date, party = excluded.party, vehicle = excluded.vehicle,
      qty = excluded.qty, rate = excluded.rate, item_amt = excluded.item_amt,
      party_amt = excluded.party_amt, roff = excluded.roff,
      status = 'history', source = 'tally', exported_at = null, updated_at = now()
    returning (xmax = 0) into v_inserted;
    if not found then
      kept := kept + 1;          -- kept current by the Tally bridge
    elsif v_inserted then
      added := jsonb_set(added, array[sk], to_jsonb((added->>sk)::int + 1));
    else
      updated := updated + 1;
    end if;
    if not exists (select 1 from tally_parties where name = r->>'party') then
      insert into tally_parties (name) values (r->>'party') on conflict do nothing;
      new_p := new_p + 1;
    end if;
  end loop;

  -- advance baselines to the highest number now present
  for sk in select key from tally_series loop
    select number into best from tally_vouchers
      where series = sk order by _tally_numpart(number) desc limit 1;
    if best is not null then
      update tally_series set baseline = best
        where key = sk and _tally_numpart(baseline) < _tally_numpart(best);
    end if;
  end loop;

  -- today's price = rate of the latest voucher per series in this file
  update tally_series ts set rate = latest.rate
  from (
    select distinct on (x->>'seriesKey')
           x->>'seriesKey' as key, (x->>'rate')::numeric as rate
    from jsonb_array_elements(coalesce(p_vouchers,'[]'::jsonb)) x
    where (x->>'rate')::numeric > 0
    order by x->>'seriesKey', (x->>'dateISO')::date desc, _tally_numpart(x->>'number') desc
  ) latest
  where ts.key = latest.key;

  perform set_config('vriddhi.tally_import', 'no', true);
  if to_regprocedure('public._tb_link_imported(jsonb)') is not null then
    perform public._tb_link_imported(p_vouchers);
  end if;

  return jsonb_build_object('added', added, 'updated', updated, 'kept', kept, 'newParties', new_p);
end $$;

drop function if exists public.tally_import_master(text[]);

-- Additive merge: add the master's Sundry Debtors that are not already in the
-- list; existing customers are never removed (re-upload only adds new ones).
-- GST details are refreshed for every debtor in the file, existing included.
-- p_parties: jsonb array of {name, gstin, regType, state, place, pincode, country,
--            address[], pan, vatDealerType, mailingName}
create or replace function public.tally_import_master(p_parties jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare added int;
begin
  perform _tally_auth();
  if p_parties is null or jsonb_array_length(p_parties) = 0 then
    raise exception 'No customers in list';
  end if;

  with src as (
    select distinct on (x->>'name')
      x->>'name' as name, nullif(x->>'gstin','') as gstin,
      nullif(x->>'regType','') as reg_type, nullif(x->>'state','') as state,
      nullif(x->>'place','') as place_of_supply,
      nullif(x->>'pincode','') as pincode, nullif(x->>'country','') as country,
      case when jsonb_typeof(x->'address') = 'array' and jsonb_array_length(x->'address') > 0 then x->'address' end as address,
      nullif(x->>'pan','') as pan, nullif(x->>'vatDealerType','') as vat_dealer_type,
      nullif(x->>'mailingName','') as mailing_name
    from jsonb_array_elements(p_parties) x
    where coalesce(x->>'name','') <> ''
  ), ins as (
    insert into tally_parties as tp (name, gstin, reg_type, state, place_of_supply, pincode, country, address, pan, vat_dealer_type,
                                     mailing_name, master_at)
      select name, gstin, reg_type, state, place_of_supply, pincode, country, address, pan, vat_dealer_type, mailing_name, now() from src
    on conflict (name) do update set
      gstin = excluded.gstin, reg_type = excluded.reg_type, state = excluded.state,
      place_of_supply = excluded.place_of_supply, pincode = excluded.pincode,
      country = excluded.country, address = excluded.address, pan = excluded.pan,
      vat_dealer_type = excluded.vat_dealer_type, mailing_name = excluded.mailing_name, master_at = excluded.master_at
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted) into added from ins;

  return jsonb_build_object('added', added, 'removed', 0,
    'total', (select count(*) from tally_parties));
end $$;

create or replace function public.tally_add_party(p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _tally_auth();
  if coalesce(trim(p_name),'') = '' then raise exception 'Name required'; end if;
  insert into tally_parties (name) values (trim(p_name)) on conflict do nothing;
end $$;

create or replace function public.tally_remove_party(p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _tally_auth();
  delete from tally_parties where name = p_name;
end $$;

create or replace function public.tally_save_settings(p_company text, p_series jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare sk text;
begin
  perform _tally_auth();
  if coalesce(trim(p_company),'') = '' then raise exception 'Company required'; end if;
  update tally_settings set company = trim(p_company) where id = 1;
  for sk in select key from tally_series loop
    if p_series ? sk then
      if coalesce(trim(p_series->sk->>'last'),'') = '' then
        raise exception 'Last invoice number required for %', sk;
      end if;
      if (p_series->sk->>'rate')::numeric <= 0 then
        raise exception 'Price must be positive for %', sk;
      end if;
      update tally_series
        set baseline = trim(p_series->sk->>'last'),
            rate = (p_series->sk->>'rate')::numeric
        where key = sk;
    end if;
  end loop;
end $$;

-- Fuel slips: the heading and the signature picture (null removes it).
create or replace function public.tally_save_slip_header(p_header jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _tally_auth();
  update tally_settings set slip_header = p_header where id = 1;
end $$;

create or replace function public.tally_set_slip_stamp(p_stamp jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _tally_auth();
  if p_stamp is not null and length(coalesce(p_stamp->>'data_url', '')) > 700000 then
    raise exception 'That picture is too big — keep it under 500 KB.';
  end if;
  update tally_settings set slip_stamp = p_stamp where id = 1;
end $$;

-- ---------------------------------------------------------------------
-- Customer price memory. A new voucher suggests the customer's last price
-- for that product, but vouchers are cleared after a few days (auto-clear)
-- or a reset, so the prices live here too: one row per customer, product and
-- billing day, holding the price of that day's last invoice (by number).
-- The trigger keeps it in step with every way a voucher arrives or changes
-- (the app, edits of old vouchers, DayBook imports, the Tally bridge):
--  * an edit or a voucher deleted / changed in Tally (bridge) recomputes that
--    day from the day's vouchers; a pending voucher deleted in the app does too;
--  * auto-clear and "Reset ALL vouchers" leave the memory as it is;
--  * a voucher still being confirmed with Tally keeps the day's last row.
-- The app looks up the latest row up to the voucher's date, together with
-- the vouchers it still has.
-- ---------------------------------------------------------------------

create table if not exists public.tally_customer_prices (
  party      text not null,
  series     text not null references public.tally_series(key),
  date       date not null,
  rate       numeric(10,2) not null check (rate > 0),
  number     text not null,              -- the invoice the price came from
  updated_at timestamptz not null default now(),
  primary key (party, series, date)
);
alter table public.tally_customer_prices enable row level security;
drop policy if exists tally_customer_prices_read on public.tally_customer_prices;
create policy tally_customer_prices_read on public.tally_customer_prices
  for select to authenticated using (true);
create index if not exists tally_vouchers_party_day_idx on public.tally_vouchers(party, series, date);

-- Recompute one customer/product/day from the vouchers still there.
create or replace function public._tally_price_day(p_party text, p_series text, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  -- not offered while Tally has not settled it (as the app's own rule)
  select v.rate, v.number into r from tally_vouchers v
    where v.party = p_party and v.series = p_series and v.date = p_date and v.rate > 0
      and coalesce(to_jsonb(v)->>'bridge_state', '') not in ('deleted','unsupported','conflict','confirming','awaiting_tally')
    order by _tally_numpart(v.number) desc, v.created_at desc limit 1;
  if found then
    insert into tally_customer_prices (party, series, date, rate, number)
    values (p_party, p_series, p_date, r.rate, r.number)
    on conflict (party, series, date) do update
      set rate = excluded.rate, number = excluded.number, updated_at = now()
      where (tally_customer_prices.rate, tally_customer_prices.number) is distinct from (excluded.rate, excluded.number);
  elsif not exists (select 1 from tally_vouchers v
      where v.party = p_party and v.series = p_series and v.date = p_date
        and coalesce(to_jsonb(v)->>'bridge_state', '') not in ('deleted','unsupported')) then
    -- nothing billed that day any more (deleted in the app or in Tally)
    delete from tally_customer_prices where party = p_party and series = p_series and date = p_date;
  end if;
end $$;

-- Incremental, so a DayBook import of hundreds of vouchers stays fast: a
-- voucher only compares itself with its day's row; the day is recomputed
-- only when the invoice that set it is changed, moved or deleted.
create or replace function public._tally_remember_price() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cur tally_customer_prices;
  ok  boolean;
begin
  if tg_op = 'DELETE' and current_setting('vriddhi.keep_prices', true) = 'yes' then
    return null;                          -- auto-clear / reset: the memory stays
  end if;
  if tg_op = 'UPDATE' and (old.party, old.series, old.date, old.number, old.rate, to_jsonb(old)->>'bridge_state')
     is not distinct from (new.party, new.series, new.date, new.number, new.rate, to_jsonb(new)->>'bridge_state') then
    return null;                          -- exported, moved to old vouchers, bridge bookkeeping
  end if;
  if tg_op <> 'INSERT' then
    select * into cur from tally_customer_prices
      where party = old.party and series = old.series and date = old.date;
    if found and cur.number = old.number then
      if tg_op = 'DELETE' then
        perform _tally_price_day(old.party, old.series, old.date);
        return null;
      end if;
      ok := new.rate > 0 and coalesce(to_jsonb(new)->>'bridge_state', '')
              not in ('deleted','unsupported','conflict','confirming','awaiting_tally');
      if not ok or (old.party, old.series, old.date, old.number) is distinct from (new.party, new.series, new.date, new.number) then
        perform _tally_price_day(old.party, old.series, old.date);
      end if;
    end if;
  end if;
  if tg_op = 'DELETE' then
    return null;
  end if;
  if new.rate > 0 and coalesce(to_jsonb(new)->>'bridge_state', '')
       not in ('deleted','unsupported','conflict','confirming','awaiting_tally') then
    select * into cur from tally_customer_prices
      where party = new.party and series = new.series and date = new.date;
    if not found or cur.number = new.number or _tally_numpart(new.number) >= _tally_numpart(cur.number) then
      insert into tally_customer_prices (party, series, date, rate, number)
      values (new.party, new.series, new.date, new.rate, new.number)
      on conflict (party, series, date) do update
        set rate = excluded.rate, number = excluded.number, updated_at = now()
        where (tally_customer_prices.rate, tally_customer_prices.number) is distinct from (excluded.rate, excluded.number);
    end if;
  end if;
  return null;
end $$;

drop trigger if exists tally_remember_price on public.tally_vouchers;
create trigger tally_remember_price after insert or update or delete on public.tally_vouchers
  for each row execute function public._tally_remember_price();

-- First run: remember the prices of the vouchers already here.
insert into public.tally_customer_prices (party, series, date, rate, number)
select distinct on (v.party, v.series, v.date) v.party, v.series, v.date, v.rate, v.number
from public.tally_vouchers v
where v.rate > 0
  and coalesce(to_jsonb(v)->>'bridge_state', '') not in ('deleted','unsupported','conflict','confirming','awaiting_tally')
order by v.party, v.series, v.date, public._tally_numpart(v.number) desc, v.created_at desc
on conflict (party, series, date) do nothing;

-- ---------------------------------------------------------------------
-- Grants: RPCs for signed-in users only (Supabase-specific; skipped
-- gracefully on a plain Postgres used for testing).
-- ---------------------------------------------------------------------

do $$
declare f record;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    for f in select oid::regprocedure as sig from pg_proc where pronamespace='public'::regnamespace
      and (proname like 'tally_%' or left(proname,7)='_tally_') and proname not like 'tally_bridge_%' loop
      execute format('revoke execute on function %s from public,anon',f.sig);
    end loop;
    grant execute on function
      public.tally_save_voucher(uuid, text, date, text, text, numeric, numeric, numeric, numeric, numeric),
      public.tally_save_vouchers(uuid, jsonb, jsonb, boolean),
      public.tally_edit_history_voucher(uuid, date, text, text, numeric, numeric, numeric, numeric, numeric),
      public.tally_delete_voucher(uuid),
      public.tally_mark_exported(uuid[]),
      public.tally_move_day(date),
      public.tally_autoclear(date),
      public.tally_set_autoclear(boolean),
      public.tally_set_company_fy(boolean),
      public.tally_reset_vouchers(),
      public.tally_reset_parties(),
      public.tally_import_daybook(jsonb),
      public.tally_import_master(jsonb),
      public.tally_add_party(text),
      public.tally_remove_party(text),
      public.tally_save_settings(text, jsonb),
      public.tally_save_slip_header(jsonb),
      public.tally_set_slip_stamp(jsonb)
    to authenticated;
  end if;
end $$;

-- Realtime: broadcast changes on the tables the app reads (safe to re-run).
do $$
begin
  begin
    alter publication supabase_realtime add table public.tally_vouchers;
  exception when others then null;
  end;
  begin
    alter publication supabase_realtime add table public.tally_parties;
  exception when others then null;
  end;
  begin
    alter publication supabase_realtime add table public.tally_series;
  exception when others then null;
  end;
  begin
    alter publication supabase_realtime add table public.tally_settings;
  exception when others then null;
  end;
  begin
    alter publication supabase_realtime add table public.tally_customer_prices;
  exception when others then null;
  end;
end $$;
