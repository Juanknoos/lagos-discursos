-- Execute after migration 006 in a disposable project. Changes are rolled back.
begin;
insert into auth.users (id,email) values ('1e2125e2-4b07-4aa2-b1b7-f21349ceaf18','directory@example.invalid');
insert into lagos_private.authorized_users (user_id) values ('1e2125e2-4b07-4aa2-b1b7-f21349ceaf18');
set local role authenticated;
select set_config('request.jwt.claim.sub','1e2125e2-4b07-4aa2-b1b7-f21349ceaf18',true);
do $$
declare
  congregation uuid;
  speaker uuid;
  arrangement uuid;
  revision timestamptz;
  request_id uuid := gen_random_uuid();
begin
  congregation := public.lagos_save_directory(request_id,'congregations',null,null,'{"name":"Congregación de prueba"}');
  if public.lagos_save_directory(request_id,'congregations',null,null,'{"name":"Congregación de prueba"}') is distinct from congregation then
    raise exception 'El reintento generó un registro nuevo';
  end if;
  select updated_at into strict revision from public.congregations where id=congregation;
  perform public.lagos_save_directory(gen_random_uuid(),'congregations',congregation,revision,'{"name":"Nombre actualizado"}');
  if not exists (select 1 from public.congregation_aliases where congregation_id=congregation and name_key='congregacion de prueba') then
    raise exception 'Falta el alias después del cambio de nombre';
  end if;
  speaker := public.lagos_save_directory(gen_random_uuid(),'speakers',null,null,jsonb_build_object('name','Orador de prueba','congregation_id',congregation,'outlines',jsonb_build_array(1, 103)));
  if (select count(*) from public.speaker_outlines where speaker_id=speaker) <> 2 then raise exception 'Repertorio incorrecto'; end if;
  arrangement := public.lagos_save_directory(gen_random_uuid(),'arrangements',null,null,jsonb_build_object('name','Contacto de prueba','congregation_id',congregation,'raw_meeting_schedule','Original','meeting_times','[{"weekday":1,"time":"19:00"},{"weekday":6,"time":"17:00"}]'::jsonb));
  if (select count(*) from public.arrangement_meeting_times where arrangement_id=arrangement) <> 2 then raise exception 'Horarios incompletos'; end if;
end;
$$;
reset role;
rollback;
