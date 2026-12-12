-- Execute after all three migrations in a disposable project. All changes are rolled back.
begin;

insert into auth.users (id, email) values ('9548ea24-931e-43db-8836-2861d8d11a95', 'agenda@example.invalid');
insert into lagos_private.authorized_users (user_id) values ('9548ea24-931e-43db-8836-2861d8d11a95');

set local role authenticated;
select set_config('request.jwt.claim.sub', '9548ea24-931e-43db-8836-2861d8d11a95', true);
do $$
declare
  original uuid;
  replacement uuid;
  event_id uuid;
  event_replacement uuid;
  request_id uuid := gen_random_uuid();
  revision timestamptz;
  draft jsonb := '{"date":"2025-12-07","outline":1,"speaker":"Orador de prueba","congregation":"Congregación de prueba"}';
  event_draft jsonb := '{"date":"2025-12-07","title":"Evento de prueba","event_kind":"assembly"}';
begin
  original := public.lagos_save_activity(request_id, 'local', null, 'save', null, draft);
  if public.lagos_save_activity(request_id, 'local', null, 'save', null, draft) is distinct from original then
    raise exception 'Reintentar la misma creación duplicó la actividad';
  end if;
  select updated_at into strict revision from public.talks where id = original;
  begin
    perform public.lagos_save_activity(gen_random_uuid(), 'local', original, 'cancel', revision - interval '1 second', '{}'::jsonb);
    raise exception 'Se aceptó una modificación con una revisión obsoleta';
  exception when serialization_failure then null;
  end;
  replacement := public.lagos_save_activity(gen_random_uuid(), 'local', original, 'reschedule', revision, draft || '{"date":"2025-12-14"}'::jsonb);
  if not exists (select 1 from public.talks where id = original and status = 'rescheduled')
    or not exists (select 1 from public.talks where id = replacement and status = 'scheduled' and previous_id = original) then
    raise exception 'No se conservó la reprogramación';
  end if;
  select updated_at into strict revision from public.talks where id = replacement;
  perform public.lagos_save_activity(gen_random_uuid(), 'local', replacement, 'present', revision, '{}'::jsonb);
  if not exists (select 1 from public.talks where id = replacement and status = 'presented') then raise exception 'No se confirmó el discurso'; end if;

  event_id := public.lagos_save_activity(gen_random_uuid(), 'event', null, 'save', null, event_draft);
  select updated_at into strict revision from public.calendar_events where id = event_id;
  event_replacement := public.lagos_save_activity(gen_random_uuid(), 'event', event_id, 'reschedule', revision, event_draft || '{"date":"2025-12-14"}'::jsonb);
  select updated_at into strict revision from public.calendar_events where id = event_replacement;
  perform public.lagos_save_activity(gen_random_uuid(), 'event', event_replacement, 'cancel', revision, '{}'::jsonb);
  if not exists (select 1 from public.calendar_events where id = event_id and rescheduled)
    or not exists (select 1 from public.calendar_events where id = event_replacement and previous_id = event_id and cancelled) then
    raise exception 'La cadena de eventos no se conservó';
  end if;
end;
$$;
reset role;
rollback;
