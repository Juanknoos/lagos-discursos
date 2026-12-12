-- Run on a disposable project after installing all five migrations.
begin;
insert into auth.users (id,email) values ('58ba646c-7fa2-4c47-baa9-0e669129057c','direct@example.invalid');
insert into lagos_private.authorized_users (user_id) values ('58ba646c-7fa2-4c47-baa9-0e669129057c');
set local role authenticated;
select set_config('request.jwt.claim.sub','58ba646c-7fa2-4c47-baa9-0e669129057c',true);
do $$
declare
  imported jsonb;
  activity uuid;
  revision timestamptz;
  staged jsonb := '[
    {"sheet":"LAGOS","row_number":5,"row_kind":"local","original":{"E":{"value":"001"}},"normalized":{"date":"2025-12-07","outline":1,"speaker":"Orador uno","congregation":"Lagos"},"issues":["Aviso informativo"]},
    {"sheet":"LAGOS","row_number":6,"row_kind":"local","original":{},"normalized":{"date":"2025-12-14","outline":null,"speaker":"Orador dos","congregation":"Lagos"},"issues":["Falta bosquejo"]},
    {"sheet":"ARREGLOS","row_number":17,"row_kind":"arrangement","original":{},"normalized":{"contact":"Contacto sin congregación"},"issues":["Falta congregación"]}
  ]';
begin
  imported := public.lagos_import_workbook(repeat('e',64),'prueba.xlsx',staged);
  if imported->>'created' is distinct from '3' or jsonb_array_length(imported->'failed') <> 0 then raise exception 'Importación incompleta'; end if;
  if (select count(*) from public.talks where status='imported') <> 2 then raise exception 'Se inventó un estado'; end if;
  if not exists (select 1 from public.talks where outline_number is null) then raise exception 'Se perdió el discurso sin bosquejo'; end if;
  if not exists (select 1 from public.arrangements where congregation_id is null) then raise exception 'Se perdió el contacto sin congregación'; end if;
  select id,updated_at into strict activity,revision from public.talks where outline_number=1;
  perform public.lagos_change_activity('local',activity,revision,'scheduled');
  select updated_at into strict revision from public.talks where id=activity;
  perform public.lagos_change_activity('local',activity,revision,'cancelled');
  if not exists (select 1 from public.talks where id=activity and status='cancelled') then raise exception 'No cambió el estado'; end if;
  select updated_at into strict revision from public.talks where id=activity;
  perform public.lagos_change_activity('local',activity,revision,null,true);
  if exists (select 1 from public.talks where id=activity) then raise exception 'Sigue visible el discurso eliminado'; end if;
  imported := public.lagos_import_workbook(repeat('e',64),'prueba.xlsx',staged);
  if imported->>'already' is distinct from '3' or imported->>'created' is distinct from '0'
    or exists (select 1 from public.talks where outline_number=1) then raise exception 'El reintento duplicó o restauró el discurso'; end if;
end;
$$;
reset role;
rollback;
