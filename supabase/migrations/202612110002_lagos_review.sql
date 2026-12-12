begin;

create table public.import_resolutions (
  batch_id uuid not null,
  sheet text not null,
  row_number integer not null,
  outcome text not null check (outcome in ('created', 'matched')),
  target_id uuid not null,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz not null default now(),
  reviewed_values jsonb not null check (jsonb_typeof(reviewed_values) = 'object'),
  primary key (batch_id, sheet, row_number),
  foreign key (batch_id, sheet, row_number) references public.import_rows(batch_id, sheet, row_number) on delete cascade
);

alter table public.import_resolutions enable row level security;
revoke all on public.import_resolutions from public, anon, authenticated;
grant select on public.import_resolutions to authenticated;
create policy lagos_read on public.import_resolutions for select to authenticated
using ((select lagos_private.is_authorized()));

create function lagos_private.name_key(p_value text) returns text
language sql immutable set search_path = ''
as $$
  select btrim(regexp_replace(translate(lower(p_value), 'áéíóúüñ', 'aeiouun'), '[[:space:]]+', ' ', 'g'))
$$;

create function lagos_private.resolve_congregation(p_name text) returns uuid
language plpgsql set search_path = ''
as $$
declare
  key text := lagos_private.name_key(p_name);
  resolved uuid;
begin
  if key is null or key = '' then raise exception 'Falta la congregación.' using errcode = '22023'; end if;
  select a.congregation_id into resolved from public.congregation_aliases a where a.name_key = key;
  if resolved is not null then return resolved; end if;
  select c.id into resolved from public.congregations c where c.name_key = key;
  if resolved is null then
    insert into public.congregations (name, name_key) values (p_name, key)
    on conflict (name_key) do nothing returning id into resolved;
    if resolved is null then select c.id into strict resolved from public.congregations c where c.name_key = key; end if;
  end if;
  return resolved;
end;
$$;

create function lagos_private.resolve_speaker(p_name text, p_congregation uuid, p_phone text) returns uuid
language plpgsql set search_path = ''
as $$
declare
  ids uuid[];
  resolved uuid;
begin
  if lagos_private.name_key(p_name) is null or lagos_private.name_key(p_name) = '' then
    raise exception 'Falta el nombre del orador.' using errcode = '22023';
  end if;
  select array_agg(s.id) into ids from public.speakers s
  where s.congregation_id = p_congregation and lagos_private.name_key(s.name) = lagos_private.name_key(p_name);
  if cardinality(ids) > 1 then
    raise exception 'Hay varios oradores con ese nombre en la congregación. Revisa el directorio.' using errcode = '22023';
  end if;
  if cardinality(ids) = 1 then return ids[1]; end if;
  insert into public.speakers (name, congregation_id, phone) values (p_name, p_congregation, p_phone) returning id into resolved;
  return resolved;
end;
$$;

revoke all on function lagos_private.name_key(text) from public, anon, authenticated;
revoke all on function lagos_private.resolve_congregation(text) from public, anon, authenticated;
revoke all on function lagos_private.resolve_speaker(text, uuid, text) from public, anon, authenticated;

create function public.lagos_approve_import_row(p_batch uuid, p_sheet text, p_row integer, p_values jsonb)
returns public.import_resolutions
language plpgsql security definer set search_path = ''
as $$
declare
  source public.import_rows;
  result public.import_resolutions;
  congregation uuid;
  speaker_congregation uuid;
  speaker uuid;
  target uuid;
  matches uuid[];
  decision text := 'matched';
  activity_date date;
  activity_time time;
  activity_title text;
  activity_status public.talk_status;
  outline smallint;
  person_name text;
  congregation_name text;
  phone text;
  schedule text;
  activity_kind text;
begin
  if not lagos_private.is_authorized() then raise exception 'Acceso denegado.' using errcode = '42501'; end if;
  if jsonb_typeof(p_values) is distinct from 'object' or octet_length(p_values::text) > 8192 then
    raise exception 'Los datos de revisión no son válidos.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(28174, 20261211);
  select r.* into result from public.import_resolutions r where r.batch_id = p_batch and r.sheet = p_sheet and r.row_number = p_row;
  if found then return result; end if;
  select r.* into source from public.import_rows r where r.batch_id = p_batch and r.sheet = p_sheet and r.row_number = p_row;
  if not found then raise exception 'La fila de importación no existe.' using errcode = '22023'; end if;

  activity_title := nullif(btrim(p_values->>'title'), '');
  congregation_name := nullif(btrim(p_values->>'congregation'), '');
  phone := nullif(btrim(p_values->>'phone'), '');
  if phone is not null and phone !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Usa un teléfono internacional, por ejemplo +573001234567.' using errcode = '22023'; end if;
  if source.row_kind <> 'arrangement' then
    if coalesce(p_values->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Completa la fecha.' using errcode = '22023'; end if;
    activity_date := (p_values->>'date')::date;
    if nullif(p_values->>'time','') is not null then activity_time := (p_values->>'time')::time; end if;
  end if;

  case source.row_kind
    when 'event' then
      activity_kind := p_values->>'event_kind';
      if activity_title is null or activity_kind is null or activity_kind not in ('visit', 'assembly', 'no_talk', 'other') then
        raise exception 'Completa el título y el tipo de evento.' using errcode = '22023';
      end if;
      select array_agg(e.id) into matches from public.calendar_events e
      where e.date = activity_date and e.kind = activity_kind and lagos_private.name_key(e.title) = lagos_private.name_key(activity_title)
        and (e.time is null or activity_time is null or e.time = activity_time);
      if matches is null then
        insert into public.calendar_events (date, time, kind, title) values (activity_date, activity_time, activity_kind, activity_title) returning id into target;
      end if;
    when 'arrangement' then
      congregation := lagos_private.resolve_congregation(congregation_name);
      person_name := nullif(btrim(p_values->>'contact'), '');
      schedule := nullif(btrim(p_values->>'schedule'), '');
      if person_name is null then raise exception 'Completa el nombre del encargado.' using errcode = '22023'; end if;
      select array_agg(a.id) into matches from public.arrangements a
      where a.congregation_id = congregation and lagos_private.name_key(a.contact_name) = lagos_private.name_key(person_name);
      if matches is null then
        insert into public.arrangements (congregation_id, contact_name, phone, raw_meeting_schedule)
        values (congregation, person_name, phone, schedule) returning id into target;
      end if;
    else
      if coalesce(p_values->>'status','') not in ('presented', 'scheduled', 'cancelled', 'rescheduled') then
        raise exception 'Elige un estado para el discurso o la salida.' using errcode = '22023';
      end if;
      activity_status := (p_values->>'status')::public.talk_status;
      if activity_status = 'presented' and activity_date > (now() at time zone 'America/Bogota')::date then
        raise exception 'Una fecha futura no se puede confirmar como presentada.' using errcode = '22023';
      end if;
      if coalesce(p_values->>'outline','') !~ '^[0-9]{1,3}$' then raise exception 'Completa el número de bosquejo.' using errcode = '22023'; end if;
      outline := (p_values->>'outline')::smallint;
      if outline not between 1 and 194 then raise exception 'El bosquejo debe estar entre 001 y 194.' using errcode = '22023'; end if;
      congregation := lagos_private.resolve_congregation(congregation_name);
      speaker_congregation := congregation;
      if source.row_kind = 'outgoing' then
        select s.local_congregation_id into strict speaker_congregation from public.settings s where s.id;
      end if;
      person_name := nullif(btrim(p_values->>'speaker'), '');
      speaker := lagos_private.resolve_speaker(person_name, speaker_congregation, phone);
      if source.row_kind = 'local' then
        select array_agg(t.id) into matches from public.talks t
        where t.date = activity_date and t.speaker_id = speaker and t.congregation_id = congregation and t.outline_number = outline
          and (t.time is null or activity_time is null or t.time = activity_time);
        if matches is null then
          insert into public.talks (date, time, speaker_id, congregation_id, outline_number, title, status)
          values (activity_date, activity_time, speaker, congregation, outline, activity_title, activity_status) returning id into target;
        end if;
      else
        select array_agg(t.id) into matches from public.outgoing_talks t
        where t.date = activity_date and t.speaker_id = speaker and t.destination_id = congregation and t.outline_number = outline
          and (t.time is null or activity_time is null or t.time = activity_time);
        if matches is null then
          insert into public.outgoing_talks (date, time, speaker_id, destination_id, outline_number, title, status)
          values (activity_date, activity_time, speaker, congregation, outline, activity_title, activity_status) returning id into target;
        end if;
      end if;
  end case;

  if cardinality(matches) > 1 then raise exception 'Coinciden varios registros existentes. Revisa el historial.' using errcode = '22023'; end if;
  if matches is null then decision := 'created'; else target := matches[1]; end if;
  insert into public.import_resolutions (batch_id, sheet, row_number, outcome, target_id, reviewed_by, reviewed_values)
  values (p_batch, p_sheet, p_row, decision, target, auth.uid(), p_values)
  returning * into result;
  insert into public.audit_logs (user_id, entity, record_ref, operation)
  values (auth.uid(), 'import_resolutions', target::text, 'INSERT');
  return result;
end;
$$;

revoke all on function public.lagos_approve_import_row(uuid, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.lagos_approve_import_row(uuid, text, integer, jsonb) to authenticated;

commit;
