begin;

alter table public.calendar_events
  add column previous_id uuid unique references public.calendar_events(id),
  add column rescheduled boolean not null default false,
  add check (previous_id is distinct from id),
  add check (not (cancelled and rescheduled));

create table lagos_private.agenda_requests (
  request_id uuid primary key,
  activity_id uuid not null,
  created_at timestamptz not null default now()
);
alter table lagos_private.agenda_requests enable row level security;
revoke all on lagos_private.agenda_requests from public, anon, authenticated;

create function public.lagos_save_activity(
  p_request uuid, p_kind text, p_id uuid, p_action text, p_expected timestamptz, p_values jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  relation text;
  origin_column text;
  target_id uuid;
  previous_id uuid;
  original_updated_at timestamptz;
  original_status text;
  activity_date date;
  activity_time time;
  activity_title text;
  activity_notes text;
  activity_status public.talk_status;
  activity_kind text;
  outline smallint;
  congregation uuid;
  speaker_congregation uuid;
  speaker uuid;
  congregation_name text;
  person_name text;
begin
  if not lagos_private.is_authorized() then raise exception 'Acceso denegado.' using errcode = '42501'; end if;
  if p_request is null or coalesce(p_kind, '') not in ('local','outgoing','event')
    or coalesce(p_action, '') not in ('save','cancel','present','reschedule')
    or jsonb_typeof(p_values) is distinct from 'object' or octet_length(p_values::text) > 8192 then
    raise exception 'Los datos de la actividad no son válidos.' using errcode = '22023';
  end if;
  if (p_action <> 'save' and p_id is null) or (p_id is null and p_expected is not null) then
    raise exception 'Selecciona una actividad válida.' using errcode = '22023';
  end if;

  -- Use the same lock as approvals so that resolving a name cannot create races between both workflows.
  perform pg_advisory_xact_lock(28174, 20261211);
  select q.activity_id into target_id from lagos_private.agenda_requests q where q.request_id = p_request;
  if found then return target_id; end if;

  relation := case p_kind when 'local' then 'talks' when 'outgoing' then 'outgoing_talks' else 'calendar_events' end;
  origin_column := case p_kind when 'local' then 'congregation_id' else 'destination_id' end;
  if p_id is not null then
    if p_kind = 'event' then
      select e.updated_at, case when e.rescheduled then 'rescheduled' when e.cancelled then 'cancelled' else 'scheduled' end
      into original_updated_at, original_status from public.calendar_events e where e.id = p_id for update;
    else
      execute format('select updated_at, status::text from public.%I where id = $1 for update', relation)
      into original_updated_at, original_status using p_id;
    end if;
    if original_updated_at is null then raise exception 'La actividad ya no está disponible.' using errcode = '22023'; end if;
    if original_updated_at is distinct from p_expected then
      raise exception 'La actividad cambió en otra sesión. Actualiza la agenda antes de editarla.' using errcode = '40001';
    end if;
    if original_status = 'rescheduled' then raise exception 'Esta actividad ya quedó en el historial de reprogramaciones.' using errcode = '22023'; end if;
  end if;

  if p_action in ('cancel', 'present', 'reschedule') and original_status <> 'scheduled' then
    raise exception 'Esta acción requiere una actividad programada.' using errcode = '22023';
  end if;

  if p_action = 'cancel' then
    if p_kind = 'event' then
      update public.calendar_events set cancelled = true where id = p_id;
    else
      execute format('update public.%I set status = ''cancelled'' where id = $1', relation) using p_id;
    end if;
    target_id := p_id;
  elsif p_action = 'present' then
    if p_kind = 'event' then raise exception 'Solo puedes confirmar un discurso o una salida.' using errcode = '22023'; end if;
    execute format('select date from public.%I where id = $1', relation) into activity_date using p_id;
    if activity_date > (now() at time zone 'America/Bogota')::date then
      raise exception 'La fecha de una presentación confirmada no puede estar en el futuro.' using errcode = '22023';
    end if;
    execute format('update public.%I set status = ''presented'' where id = $1', relation) using p_id;
    target_id := p_id;
  else
    if coalesce(p_values->>'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Completa la fecha.' using errcode = '22023'; end if;
    activity_date := (p_values->>'date')::date;
    activity_time := nullif(p_values->>'time', '')::time;
    activity_title := nullif(btrim(p_values->>'title'), '');
    activity_notes := nullif(btrim(p_values->>'notes'), '');
    if p_action = 'reschedule' then
      previous_id := p_id;
      if p_kind = 'event' then
        update public.calendar_events set rescheduled = true where id = p_id;
      else
        execute format('update public.%I set status = ''rescheduled'' where id = $1', relation) using p_id;
      end if;
    end if;

    if p_kind = 'event' then
      activity_kind := p_values->>'event_kind';
      if activity_title is null or coalesce(activity_kind, '') not in ('visit','assembly','no_talk','other') then
        raise exception 'Completa el título y el tipo de evento.' using errcode = '22023';
      end if;
      if p_id is null or p_action = 'reschedule' then
        insert into public.calendar_events (date,time,title,notes,kind,previous_id)
        values (activity_date,activity_time,activity_title,activity_notes,activity_kind,previous_id) returning id into target_id;
      else
        update public.calendar_events set date=activity_date,time=activity_time,title=activity_title,notes=activity_notes,kind=activity_kind where id=p_id;
        target_id := p_id;
      end if;
    else
      activity_status := case when p_action = 'reschedule' or p_id is null then 'scheduled'::public.talk_status else original_status::public.talk_status end;
      if activity_status = 'presented' and activity_date > (now() at time zone 'America/Bogota')::date then
        raise exception 'La fecha de una presentación confirmada no puede estar en el futuro.' using errcode = '22023';
      end if;
      if coalesce(p_values->>'outline', '') !~ '^[0-9]{1,3}$' then raise exception 'Completa el número de bosquejo.' using errcode = '22023'; end if;
      outline := (p_values->>'outline')::smallint;
      if outline not between 1 and 194 then raise exception 'El bosquejo debe estar entre 001 y 194.' using errcode = '22023'; end if;
      congregation_name := nullif(btrim(p_values->>'congregation'), '');
      person_name := nullif(btrim(p_values->>'speaker'), '');
      congregation := lagos_private.resolve_congregation(congregation_name);
      speaker_congregation := congregation;
      if p_kind = 'outgoing' then select s.local_congregation_id into strict speaker_congregation from public.settings s where s.id; end if;
      speaker := lagos_private.resolve_speaker(person_name, speaker_congregation, null);
      if p_id is null or p_action = 'reschedule' then
        execute format('insert into public.%I (date,time,title,notes,status,outline_number,speaker_id,%I,previous_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', relation, origin_column)
        into target_id using activity_date,activity_time,activity_title,activity_notes,activity_status,outline,speaker,congregation,previous_id;
      else
        execute format('update public.%I set date=$1,time=$2,title=$3,notes=$4,outline_number=$5,speaker_id=$6,%I=$7 where id=$8', relation, origin_column)
        using activity_date,activity_time,activity_title,activity_notes,outline,speaker,congregation,p_id;
        target_id := p_id;
      end if;
    end if;
  end if;

  insert into lagos_private.agenda_requests (request_id, activity_id) values (p_request, target_id);
  return target_id;
end;
$$;

revoke all on function public.lagos_save_activity(uuid,text,uuid,text,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.lagos_save_activity(uuid,text,uuid,text,timestamptz,jsonb) to authenticated;

commit;
