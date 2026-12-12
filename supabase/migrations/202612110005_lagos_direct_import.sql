begin;

alter type public.talk_status add value if not exists 'imported';
alter table public.talks alter column outline_number drop not null, add column deleted_at timestamptz;
alter table public.outgoing_talks alter column outline_number drop not null, add column deleted_at timestamptz;
alter table public.calendar_events add column deleted_at timestamptz;
alter table public.arrangements alter column congregation_id drop not null;

create policy lagos_visible on public.talks as restrictive for all to authenticated
using (deleted_at is null) with check (deleted_at is null);
create policy lagos_visible on public.outgoing_talks as restrictive for all to authenticated
using (deleted_at is null) with check (deleted_at is null);
create policy lagos_visible on public.calendar_events as restrictive for all to authenticated
using (deleted_at is null) with check (deleted_at is null);

create function public.lagos_import_workbook(p_sha256 text, p_filename text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  batch uuid;
  source public.import_rows;
  applied public.import_resolutions;
  fields jsonb;
  for_kind text;
  outcome text;
  target uuid;
  congregation uuid;
  speaker_congregation uuid;
  speaker uuid;
  date_value date;
  person_name text;
  phone_value text;
  added integer := 0;
  linked integer := 0;
  already integer;
  failed jsonb := '[]'::jsonb;
begin
  if not lagos_private.is_authorized() then raise exception 'Acceso denegado.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(28174, 20261211);
  select b.batch_id into strict batch from public.lagos_stage_import(p_sha256,p_filename,p_rows) b;
  select count(*)::integer into already from public.import_resolutions r where r.batch_id = batch;

  for source in
    select r.* from public.import_rows r where r.batch_id = batch
    and not exists (select 1 from public.import_resolutions x where (x.batch_id,x.sheet,x.row_number) = (r.batch_id,r.sheet,r.row_number))
    order by r.sheet,r.row_number
  loop
    fields := source.normalized;
    for_kind := source.row_kind;
    outcome := 'created';
    target := null;
    begin
      if for_kind = 'arrangement' and nullif(btrim(fields->>'congregation'),'') is null then
        person_name := nullif(btrim(fields->>'contact'),'');
        if person_name is null then raise exception 'Falta el contacto' using errcode = '22023'; end if;
        select a.id into target from public.arrangements a where a.congregation_id is null
          and lagos_private.name_key(a.contact_name) = lagos_private.name_key(person_name)
          and a.phone is not distinct from nullif(fields->>'phone','')
          and a.raw_meeting_schedule is not distinct from nullif(fields->>'schedule','')
          order by a.id limit 1;
        if target is null then
          insert into public.arrangements (contact_name,phone,raw_meeting_schedule)
          values (person_name,nullif(fields->>'phone',''),nullif(fields->>'schedule','')) returning id into target;
        else outcome := 'matched'; end if;
      elsif for_kind in ('local','outgoing') and fields->>'outline' is null then
        date_value := (fields->>'date')::date;
        congregation := lagos_private.resolve_congregation(nullif(btrim(fields->>'congregation'),''));
        speaker_congregation := congregation;
        if for_kind = 'outgoing' then select s.local_congregation_id into strict speaker_congregation from public.settings s where s.id; end if;
        phone_value := nullif(fields->>'phone','');
        speaker := lagos_private.resolve_speaker(nullif(btrim(fields->>'speaker'),''),speaker_congregation,phone_value);
        if for_kind = 'local' then
          select t.id into target from public.talks t where t.date=date_value and t.speaker_id=speaker and t.congregation_id=congregation and t.outline_number is null order by t.id limit 1;
          if target is null then
            insert into public.talks (date,speaker_id,congregation_id,title,status)
            values (date_value,speaker,congregation,nullif(fields->>'title',''),'imported') returning id into target;
          else outcome := 'matched'; end if;
        else
          select t.id into target from public.outgoing_talks t where t.date=date_value and t.speaker_id=speaker and t.destination_id=congregation and t.outline_number is null order by t.id limit 1;
          if target is null then
            insert into public.outgoing_talks (date,speaker_id,destination_id,title,status)
            values (date_value,speaker,congregation,nullif(fields->>'title',''),'imported') returning id into target;
          else outcome := 'matched'; end if;
        end if;
      else
        -- Reuse the existing validation and duplicate matching. Publish the actual unknown state atomically.
        if for_kind in ('local','outgoing') then fields := fields || '{"status":"scheduled"}'::jsonb; end if;
        applied := public.lagos_approve_import_row(batch,source.sheet,source.row_number,fields);
        outcome := applied.outcome;
        target := applied.target_id;
        if for_kind in ('local','outgoing') then
          if outcome = 'created' then
            if for_kind = 'local' then update public.talks set status='imported' where id=target;
            else update public.outgoing_talks set status='imported' where id=target; end if;
          end if;
          update public.import_resolutions set reviewed_values=source.normalized || '{"status":"imported"}'::jsonb
          where batch_id=batch and sheet=source.sheet and row_number=source.row_number;
        end if;
      end if;
      insert into public.import_resolutions (batch_id,sheet,row_number,outcome,target_id,reviewed_by,reviewed_values)
      values (batch,source.sheet,source.row_number,outcome,target,auth.uid(),
        case when for_kind in ('local','outgoing') then source.normalized || '{"status":"imported"}'::jsonb else source.normalized end)
      on conflict (batch_id,sheet,row_number) do nothing;
      if outcome = 'created' then added := added+1; else linked := linked+1; end if;
    exception when data_exception or integrity_constraint_violation then
      failed := failed || jsonb_build_array(jsonb_build_object('sheet',source.sheet,'row',source.row_number));
    end;
  end loop;
  return jsonb_build_object('batch_id',batch,'created',added,'matched',linked,'already',already,'failed',failed);
end;
$$;

create function public.lagos_change_activity(p_kind text, p_id uuid, p_expected timestamptz, p_status text, p_delete boolean default false)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  relation text;
  seen timestamptz;
  activity_date date;
  activity_status text;
begin
  if not lagos_private.is_authorized() then raise exception 'Acceso denegado.' using errcode = '42501'; end if;
  relation := case p_kind when 'local' then 'talks' when 'outgoing' then 'outgoing_talks' when 'event' then 'calendar_events' end;
  if relation is null or p_id is null then raise exception 'Actividad inválida.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(28174, 20261211);
  if p_kind = 'event' then
    select e.updated_at,e.date,case when e.rescheduled then 'rescheduled' when e.cancelled then 'cancelled' else 'scheduled' end
    into seen,activity_date,activity_status from public.calendar_events e where e.id=p_id and e.deleted_at is null for update;
  else
    execute format('select updated_at,date,status::text from public.%I where id=$1 and deleted_at is null for update',relation)
    into seen,activity_date,activity_status using p_id;
  end if;
  if seen is null and p_delete then return p_id; end if;
  if seen is null or seen is distinct from p_expected then raise exception 'Actualiza la agenda antes de cambiar la actividad.' using errcode = '40001'; end if;
  if p_delete then
    execute format('update public.%I set deleted_at=now() where id=$1',relation) using p_id;
  elsif activity_status = 'rescheduled' then
    raise exception 'La fecha anterior pertenece al historial de reprogramaciones.' using errcode = '22023';
  elsif p_kind = 'event' and p_status in ('scheduled','cancelled') then
    update public.calendar_events set cancelled=(p_status='cancelled') where id=p_id;
  elsif p_kind <> 'event' and p_status in ('scheduled','cancelled','presented','imported') then
    if p_status = 'presented' and activity_date > (now() at time zone 'America/Bogota')::date then
      raise exception 'Una fecha futura no se puede confirmar como presentada.' using errcode = '22023';
    end if;
    execute format('update public.%I set status=$1 where id=$2',relation) using p_status::public.talk_status,p_id;
  else
    raise exception 'El estado no es válido para esta actividad.' using errcode = '22023';
  end if;
  return p_id;
end;
$$;

revoke all on function public.lagos_import_workbook(text,text,jsonb) from public, anon, authenticated;
revoke all on function public.lagos_change_activity(text,uuid,timestamptz,text,boolean) from public, anon, authenticated;
grant execute on function public.lagos_import_workbook(text,text,jsonb) to authenticated;
grant execute on function public.lagos_change_activity(text,uuid,timestamptz,text,boolean) to authenticated;

commit;
