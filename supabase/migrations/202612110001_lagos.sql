begin;

create schema if not exists lagos_private;
revoke all on schema lagos_private from public, anon, authenticated;

create table lagos_private.authorized_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table lagos_private.authorized_users enable row level security;
create unique index lagos_one_active_user on lagos_private.authorized_users (active) where active;

create function lagos_private.is_authorized() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from lagos_private.authorized_users where user_id = (select auth.uid()) and active)
$$;
revoke all on function lagos_private.is_authorized() from public, anon, authenticated;
grant usage on schema lagos_private to authenticated;
grant execute on function lagos_private.is_authorized() to authenticated;

create table public.congregations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  name_key text not null unique check (btrim(name_key) <> ''),
  location text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.congregation_aliases (
  name_key text primary key check (btrim(name_key) <> ''),
  congregation_id uuid not null references public.congregations(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.settings (
  id boolean primary key default true check (id),
  local_congregation_id uuid not null unique references public.congregations(id),
  time_zone text not null default 'America/Bogota' check (time_zone = 'America/Bogota'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
with local as (insert into public.congregations (name, name_key) values ('Lagos', 'lagos') returning id)
insert into public.settings (local_congregation_id) select id from local;

create table public.speakers (
  id uuid primary key default gen_random_uuid(),
  congregation_id uuid not null references public.congregations(id),
  name text not null check (btrim(name) <> ''),
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index lagos_speakers_congregation on public.speakers (congregation_id);
create table public.outlines (
  number smallint primary key check (number between 1 and 194),
  title text,
  excluded boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.outlines (number) select generate_series(1, 194);

create table public.speaker_outlines (
  speaker_id uuid not null references public.speakers(id) on delete cascade,
  outline_number smallint not null references public.outlines(number),
  verified_on date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (speaker_id, outline_number)
);

create type public.talk_status as enum ('scheduled', 'presented', 'cancelled', 'rescheduled');
create table public.talks (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  time time,
  speaker_id uuid not null references public.speakers(id),
  congregation_id uuid not null references public.congregations(id),
  outline_number smallint not null references public.outlines(number),
  title text,
  status public.talk_status not null default 'scheduled',
  previous_id uuid unique references public.talks(id),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (previous_id is distinct from id)
);
create index lagos_talks_date_status on public.talks (date, status);
create index lagos_talks_speaker_date on public.talks (speaker_id, date);
create index lagos_talks_outline_date on public.talks (outline_number, date desc);

create table public.outgoing_talks (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  time time,
  speaker_id uuid not null references public.speakers(id),
  destination_id uuid not null references public.congregations(id),
  outline_number smallint not null references public.outlines(number),
  title text,
  status public.talk_status not null default 'scheduled',
  previous_id uuid unique references public.outgoing_talks(id),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (previous_id is distinct from id)
);
create index lagos_outgoing_date_status on public.outgoing_talks (date, status);
create index lagos_outgoing_speaker_date on public.outgoing_talks (speaker_id, date);
create index lagos_outgoing_destination_date on public.outgoing_talks (destination_id, date);

create table public.arrangements (
  id uuid primary key default gen_random_uuid(),
  congregation_id uuid not null references public.congregations(id),
  contact_name text not null check (btrim(contact_name) <> ''),
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  raw_meeting_schedule text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index lagos_arrangements_congregation on public.arrangements (congregation_id);
create table public.arrangement_meeting_times (
  arrangement_id uuid not null references public.arrangements(id) on delete cascade,
  weekday smallint not null check (weekday between 1 and 7),
  time time not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (arrangement_id, weekday, time)
);

create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  time time,
  kind text not null check (kind in ('visit', 'assembly', 'no_talk', 'other')),
  title text not null check (btrim(title) <> ''),
  cancelled boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index lagos_events_date on public.calendar_events (date);

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  sha256 text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  filename text not null check (char_length(filename) between 1 and 255),
  mapping_version text not null,
  source_row_count integer not null check (source_row_count between 1 and 10000),
  created_at timestamptz not null default now()
);
create table public.import_rows (
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  sheet text not null check (sheet in ('LAGOS', 'OTRAS', 'ARREGLOS')),
  row_number integer not null check (row_number > 0),
  row_kind text not null check (row_kind in ('local', 'outgoing', 'event', 'arrangement')),
  original jsonb not null check (jsonb_typeof(original) = 'object'),
  normalized jsonb not null check (jsonb_typeof(normalized) = 'object'),
  issues jsonb not null check (jsonb_typeof(issues) = 'array'),
  created_at timestamptz not null default now(),
  primary key (batch_id, sheet, row_number)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  user_id uuid,
  entity text not null,
  record_ref text,
  operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  created_at timestamptz not null default now()
);

create function lagos_private.record_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  row_data jsonb;
begin
  if tg_op = 'DELETE' then row_data := to_jsonb(old); else row_data := to_jsonb(new); end if;
  insert into public.audit_logs (user_id, entity, record_ref, operation)
  values (auth.uid(), tg_table_name, coalesce(row_data->>'id', row_data->>'number'), tg_op);
  return null;
end;
$$;
revoke all on function lagos_private.record_change() from public, anon, authenticated;

create function lagos_private.set_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function lagos_private.set_updated_at() from public, anon, authenticated;

do $$
declare
  entity text;
begin
  foreach entity in array array['congregations','congregation_aliases','speakers','outlines','speaker_outlines','talks','outgoing_talks','arrangements','arrangement_meeting_times','calendar_events','settings','import_batches','import_rows','audit_logs'] loop
    execute format('alter table public.%I enable row level security', entity);
    execute format('revoke all on public.%I from public, anon, authenticated', entity);
    execute format('grant select on public.%I to authenticated', entity);
    execute format('create policy lagos_read on public.%I for select to authenticated using ((select lagos_private.is_authorized()))', entity);
  end loop;
  foreach entity in array array['congregations','congregation_aliases','speakers','speaker_outlines','talks','outgoing_talks','arrangements','arrangement_meeting_times','calendar_events'] loop
    execute format('grant insert, update, delete on public.%I to authenticated', entity);
    execute format('create policy lagos_manage on public.%I for all to authenticated using ((select lagos_private.is_authorized())) with check ((select lagos_private.is_authorized()))', entity);
  end loop;
  foreach entity in array array['congregations','congregation_aliases','speakers','outlines','speaker_outlines','talks','outgoing_talks','arrangements','arrangement_meeting_times','calendar_events','settings'] loop
    execute format('create trigger lagos_updated_at before update on public.%I for each row execute function lagos_private.set_updated_at()', entity);
    execute format('create trigger lagos_audit after insert or update or delete on public.%I for each row execute function lagos_private.record_change()', entity);
  end loop;
end;
$$;
grant update (title, excluded, notes) on public.outlines to authenticated;
create policy lagos_update_outlines on public.outlines for update to authenticated
using ((select lagos_private.is_authorized())) with check ((select lagos_private.is_authorized()));

create function public.lagos_stage_import(p_sha256 text, p_filename text, p_rows jsonb)
returns table (batch_id uuid, created boolean, row_count integer)
language plpgsql security definer set search_path = ''
as $$
declare
  new_id uuid;
  row_total integer;
begin
  if not lagos_private.is_authorized() then
    raise exception 'Acceso denegado' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Se esperaba una lista de filas' using errcode = '22023';
  end if;
  row_total := jsonb_array_length(p_rows);
  if row_total not between 1 and 10000 or octet_length(p_rows::text) > 10000000 then
    raise exception 'Tamaño del lote inválido' using errcode = '22023';
  end if;
  insert into public.import_batches (sha256, filename, mapping_version, source_row_count)
  values (p_sha256, p_filename, 'lagos-v1', row_total)
  on conflict (sha256) do nothing returning id into new_id;
  if new_id is null then
    return query select b.id, false, b.source_row_count from public.import_batches b where b.sha256 = p_sha256;
    return;
  end if;
  insert into public.import_rows (batch_id, sheet, row_number, row_kind, original, normalized, issues)
  select new_id, src.sheet, src.row_number, src.row_kind, src.original, src.normalized, src.issues
  from jsonb_to_recordset(p_rows) as src(sheet text, row_number integer, row_kind text, original jsonb, normalized jsonb, issues jsonb);
  insert into public.audit_logs (user_id, entity, record_ref, operation)
  values (auth.uid(), 'import_batches', new_id::text, 'INSERT');
  return query select new_id, true, row_total;
end;
$$;
revoke all on function public.lagos_stage_import(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.lagos_stage_import(text, text, jsonb) to authenticated;

commit;
