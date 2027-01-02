-- =====================================================================
-- Vriddhi Fuels — Tanker Decanting app (/decant/) cloud store
-- ---------------------------------------------------------------------
-- Run in the decanting app's OWN Supabase project (SQL Editor → paste → Run)
-- — NOT the payments project, which this app must never load. Its URL and
-- publishable key go in decant/config.js. Safe to re-run.
-- (Ran it in the payments project before? decant-remove-from-payments.sql
-- takes the dec_* tables out of there again.)
--
--   dec_invoices    every IOCL invoice with its chamber table. The payment
--                   agent (GitHub Actions, agent/decant.py) inserts these from
--                   the invoice mail; the app can also add one by hand or from
--                   an uploaded PDF. Insert-if-absent, so app edits stick.
--   dec_sessions    one decantation: a tank truck emptying chambers into one or
--                   more tanks, with the stock before / after and the variation.
--                   The app keeps the details in `data` (jsonb) so it can grow
--                   without schema changes.
--   dec_tank_state  the latest known reading per tank (the stock strip).
--   dec_vehicles    trucks' chamber layouts — no longer used by the app (our
--                   own TTs are in Settings; transport TTs have standard
--                   layouts). Left in place; nothing reads or writes it.
--   dec_shots       today's stock screenshots (the files are in the private
--                   storage bucket dec-shots), so any phone can put them under
--                   a result picture; the app deletes a day's the next day.
--   dec_live        the tank stock server's live status, one row ('server'):
--                   whether tank / pump monitoring is on and who started it,
--                   and the watched nozzles' figures as they change (the
--                   Monitor tab). Written by the server only; not kept.
--   dec_config      shared settings (tanks, tolerance, dip chart, our own TTs,
--                   the transport TT layouts) and the indents placed (for the
--                   Plan tab).
--   dec_history     (a view) finished decantations, compact — what the FY
--                   reports read for the months the phone doesn't keep.
--   dec_months      (a view) records per month — how the app knows which
--                   monthly log files are ready, in a few rows.
--   dec_owners      the owner's login(s): the app's Log and Reports tabs open
--                   only for them (see "The owner's login" below).
--
-- Retention: every finished month becomes an Excel log file on the phone
-- (Log tab). A month older than what the cloud keeps (Settings: this FY and
-- the last, or 12 / 6 / 3 months) is cleared by the app once its file has
-- been downloaded — never before (dec_purge_old() no longer deletes). Only
-- finished and cancelled decantations and their invoices go; one still open
-- stays. Stock screenshots are kept for the day they were read only
-- (dec_shots + the dec-shots bucket), for the result pictures; the first
-- version's dec_photos table is dropped.
--
-- Who gets in: only a login on the members list (dec_members, or an owner on
-- dec_owners) reads or writes these tables and the screenshots; the public
-- (publishable) key alone gets nothing. Each phone signs in once and stays
-- signed in. The payments agent (GitHub Actions) and the tank stock server
-- use the project's secret key instead, which Supabase lets past these rules;
-- it is kept in GitHub secrets and on the server, never in this repo.
-- =====================================================================

create table if not exists public.dec_invoices (
  invoice_no   text primary key,          -- SAP entry number ('M-…' for a hand-entered one)
  invoice_date text,                       -- dd/mm/yyyy
  invoice_time text,                       -- HH:MM
  tt_no        text,
  lines        jsonb default '[]'::jsonb,  -- [{product, column_key, qty_kl, compartments, density15, terminal_tank, value}]
  chambers     jsonb default '[]'::jsonb,  -- [{no, pl_cm, dip_cm, qty_kl}]
  density15    numeric,
  seals        text,
  origin       text,
  amount       numeric,
  gmail_msg_id text,
  source       text default 'agent',       -- 'agent' | 'manual' | 'pdf'
  dismissed    boolean default false,      -- hidden from "to decant" (not ours / already done)
  dismiss_reason text,                     -- 'outside' (decanted outside the app) | 'not_ours' | 'deleted'
  note         text,
  created_at   timestamptz default now(),
  updated_at   timestamptz default now()
);
-- added after the first version (safe to re-run)
alter table public.dec_invoices add column if not exists dismiss_reason text;
create index if not exists dec_invoices_created_idx on public.dec_invoices (created_at desc);
create index if not exists dec_invoices_tt_idx on public.dec_invoices (tt_no);

create table if not exists public.dec_sessions (
  id           text primary key,           -- client-generated
  invoice_no   text,
  tt_no        text,
  status       text default 'draft',       -- draft | decanting | settling | done | cancelled
  data         jsonb default '{}'::jsonb,  -- plan, per-tank readings and results, checks, photo ids
  created_at   timestamptz default now(),
  updated_at   timestamptz default now(),
  completed_at timestamptz
);
create index if not exists dec_sessions_created_idx on public.dec_sessions (created_at desc);
create index if not exists dec_sessions_invoice_idx on public.dec_sessions (invoice_no);

-- the first version's screenshot store
drop table if exists public.dec_photos;

-- The day's stock screenshots, for the result pictures on any phone. The
-- picture itself is in the storage bucket below (path), shrunk to ~1600 px;
-- `readings` says which tank readings it gave, so a result can find the
-- screenshots behind its before / after stock. A day's are deleted the next
-- day by the first phone (or the tank-stock agent) that looks.
create table if not exists public.dec_shots (
  id        text primary key,
  day       date not null,                  -- the IST date it was read
  at        timestamptz not null default now(),
  readings  jsonb not null default '{}'::jsonb,   -- {"T1": {"readingAt": …, "volume": …}}
  path      text not null,                  -- the file in the dec-shots bucket
  source    text                            -- 'phone' | 'agent'
);
create index if not exists dec_shots_day_idx on public.dec_shots (day);

create table if not exists public.dec_tank_state (
  tank_id    text primary key,             -- 'T1' … 'T4'
  reading    jsonb,                        -- {volume, ullage, height_mm, water, density, density_tc, temp, reading_at, source}
  updated_at timestamptz default now()
);

create table if not exists public.dec_vehicles (
  tt_no      text primary key,
  chambers   jsonb default '[]'::jsonb,    -- [{no, qty_kl, dip_cm, pl_cm}]
  note       text,
  updated_at timestamptz default now()
);

create table if not exists public.dec_config (
  id         smallint primary key default 1,
  data       jsonb default '{}'::jsonb,
  updated_at timestamptz default now(),
  constraint dec_config_single check (id = 1)
);
insert into public.dec_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.dec_live (
  id         text primary key,             -- 'server'
  data       jsonb default '{}'::jsonb,    -- {at, tanks: {on, by, ...}, pumps: {on, by, nozzles: [...]}}
  updated_at timestamptz default now()
);

-- ---- old months: cleared by the app once their log file is saved ----
-- This used to delete everything older than the last financial year, unseen.
-- Now the app clears a month itself, only after its Excel log file has been
-- downloaded (Log tab). Kept, doing nothing, so an old nightly job can't
-- delete anything.
create or replace function public.dec_purge_old()
returns void language plpgsql security definer set search_path = public as $$
begin
  null;
end $$;

-- ---- dec_months: records per month (India time), for the monthly log files ----
create or replace view public.dec_months with (security_invoker = true) as
select 'sessions'::text as kind,
       to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month,
       count(*) as n,
       count(*) filter (where status in ('draft', 'decanting', 'settling')) as open,
       max(coalesce(updated_at, created_at)) as updated
  from public.dec_sessions group by 2
union all
select 'invoices'::text, to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM'), count(*), 0,
       max(coalesce(updated_at, created_at))
  from public.dec_invoices group by 2;
revoke all on public.dec_months from anon;
grant select on public.dec_months to authenticated;

-- ---- dec_history: finished decantations, compact, for the FY reports ----
-- The phone keeps this month and last; for "This FY" / "All" the app reads the
-- older months the cloud still has from this view — only what the reports need (no screenshots,
-- no OCR details), so a whole year is a small download. Each stock keeps where
-- it came from (screenshot / dip / typed litres, and a corrected screenshot's
-- own figure) for the internal audit.
create or replace view public.dec_history with (security_invoker = true) as
select s.id, s.invoice_no, s.tt_no, s.status, s.created_at, s.updated_at, s.completed_at,
       jsonb_build_object(
         'compact',    true,
         'decantedAt', s.data->'decantedAt',
         'startedAt',  s.data->'startedAt',
         'plan',       coalesce(s.data->'plan', '[]'::jsonb),
         'tanks', coalesce((
           select jsonb_agg(jsonb_build_object(
                    'tank', t->'tank', 'tankNo', t->'tankNo', 'product', t->'product',
                    'chambers', t->'chambers', 'litres', t->'litres', 'salesL', t->'salesL',
                    'pricePerL', t->'pricePerL',
                    'before', jsonb_strip_nulls(jsonb_build_object('volume', t->'before'->'volume', 'source', t->'before'->'source',
                                'dip', t->'before'->'dip', 'screenVolume', t->'before'->'screenVolume')),
                    'after',  jsonb_strip_nulls(jsonb_build_object('volume', t->'after'->'volume', 'source', t->'after'->'source',
                                'dip', t->'after'->'dip', 'screenVolume', t->'after'->'screenVolume'))))
             from jsonb_array_elements(
                    case when jsonb_typeof(s.data->'tanks') = 'array' then s.data->'tanks' else '[]'::jsonb end) t),
           '[]'::jsonb)) as data
  from public.dec_sessions s
 where s.status = 'done';
revoke all on public.dec_history from anon;
grant select on public.dec_history to authenticated;

-- ---- the owner's login: the Log and Reports tabs ----
-- Every phone signs in (see "The members' logins" below); the Log and Reports
-- tabs open only for a login on this list. Create the login under Authentication →
-- Users (tick "Auto Confirm User"), turn off "Allow new users to sign up"
-- (Authentication → Providers → Email), then in the SQL Editor:
--   select dec_add_owner('you@example.com');
-- (select dec_remove_owner('…'); takes it off.) The list goes by the login
-- itself, not its email.
create table if not exists public.dec_owners (
  user_id  uuid primary key,
  email    text not null,
  added_at timestamptz default now()
);
alter table public.dec_owners enable row level security;
revoke all on public.dec_owners from public, anon, authenticated;

-- ---- the members' logins: every phone ----
-- The app (and the payments app, which adds an uploaded invoice here) works
-- only for a login on this list or the owners'. Create the login under
-- Authentication → Users (tick "Auto Confirm User"; a username like "pump"
-- is pump@vriddhi.local), keep "Allow new users to sign up" off, then:
--   select dec_add_member('pump@vriddhi.local');
-- (select dec_remove_member('…'); takes it off; its phones stop syncing.)
create table if not exists public.dec_members (
  user_id  uuid primary key,
  email    text not null,
  added_at timestamptz default now()
);
alter table public.dec_members enable row level security;
revoke all on public.dec_members from public, anon, authenticated;

create or replace function public.dec_is_member() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return auth.uid() is not null
     and (exists (select 1 from dec_members where user_id = auth.uid())
          or exists (select 1 from dec_owners where user_id = auth.uid()));
end $$;

-- The signed-in login, whether it is a member's and an owner's (the app asks
-- on sign-in).
create or replace function public.dec_whoami() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return jsonb_build_object('email', lower(coalesce(auth.jwt() ->> 'email', '')),
                            'member', dec_is_member(),
                            'owner', auth.uid() is not null and exists (select 1 from dec_owners where user_id = auth.uid()));
end $$;

-- SQL Editor only: add / take off a member's login.
create or replace function public.dec_add_member(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_email text;
begin
  select u.id, u.email into v_id, v_email from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1;
  if v_id is null then
    return 'No login with that email yet. Create it under Authentication → Users first.';
  end if;
  insert into dec_members (user_id, email) values (v_id, lower(v_email))
  on conflict (user_id) do update set email = excluded.email;
  return 'Added ' || lower(v_email) || ': it can use the app now.';
end $$;

create or replace function public.dec_remove_member(p_email text) returns text
language plpgsql security definer set search_path = public as $$
begin
  delete from dec_members where email = lower(btrim(p_email));
  if not found then return 'That email was not on the list.'; end if;
  return 'Removed ' || lower(btrim(p_email)) || '.';
end $$;

-- SQL Editor only: add / take off an owner's login.
create or replace function public.dec_add_owner(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_email text;
begin
  select u.id, u.email into v_id, v_email from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1;
  if v_id is null then
    return 'No login with that email yet. Create it under Authentication → Users first.';
  end if;
  insert into dec_owners (user_id, email) values (v_id, lower(v_email))
  on conflict (user_id) do update set email = excluded.email;
  return 'Added ' || lower(v_email) || ': the Log and Reports tabs open for it.';
end $$;

create or replace function public.dec_remove_owner(p_email text) returns text
language plpgsql security definer set search_path = public as $$
begin
  delete from dec_owners where email = lower(btrim(p_email));
  if not found then return 'That email was not on the list.'; end if;
  return 'Removed ' || lower(btrim(p_email)) || '.';
end $$;

revoke all on function public.dec_add_owner(text), public.dec_remove_owner(text),
  public.dec_add_member(text), public.dec_remove_member(text) from public, anon, authenticated;
revoke all on function public.dec_purge_old() from public, anon;
grant execute on function public.dec_purge_old() to authenticated;
grant execute on function public.dec_whoami(), public.dec_is_member() to anon, authenticated;

-- ---- RLS: members only ----
-- (The open policies of the first versions, "<table>_all" for the public key,
-- are dropped.) dec_is_member() is asked once per query, not per row.
do $$
declare t text;
begin
  foreach t in array array[
    'dec_invoices','dec_sessions','dec_tank_state','dec_vehicles','dec_config','dec_shots','dec_live'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_all', t);
    execute format('drop policy if exists %I on public.%I', t || '_members', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.dec_is_member())) with check ((select public.dec_is_member()))',
      t || '_members', t);
  end loop;
end $$;

-- ---- the screenshots' files: a private bucket, members only ----
-- (Supabase only: a plain Postgres has no storage schema.) Up to 3 MB each,
-- pictures only; not public, so a file is fetched with a login, not by URL.
do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('dec-shots', 'dec-shots', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                                 allowed_mime_types = excluded.allowed_mime_types;
  drop policy if exists dec_shots_files on storage.objects;
  drop policy if exists dec_shots_members on storage.objects;
  execute $p$create policy dec_shots_members on storage.objects for all to authenticated
             using (bucket_id = 'dec-shots' and (select public.dec_is_member()))
             with check (bucket_id = 'dec-shots' and (select public.dec_is_member()))$p$;
end $$;

-- ---- realtime ----
do $$
declare t text;
begin
  foreach t in array array[
    'dec_invoices','dec_sessions','dec_tank_state','dec_vehicles','dec_config','dec_live'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;

-- (An old nightly job for dec_purge_old, if one was set up, now does nothing:
--  months are cleared by the app, after their log file is downloaded.)
