-- Run after the four migrations in a disposable project.
begin;
insert into auth.users (id, email) values ('7913d45b-8b5e-4e13-9d2d-7cf341326f84', 'bulk@example.invalid');
insert into lagos_private.authorized_users (user_id) values ('7913d45b-8b5e-4e13-9d2d-7cf341326f84');
set local role authenticated;
select set_config('request.jwt.claim.sub', '7913d45b-8b5e-4e13-9d2d-7cf341326f84', true);
do $$
declare
  batch uuid;
  result jsonb;
  staged jsonb := '[
    {"sheet":"LAGOS","row_number":5,"row_kind":"local","original":{},"normalized":{"date":"2025-12-07","outline":1,"speaker":"Prueba uno","congregation":"Lagos"},"issues":[]},
    {"sheet":"LAGOS","row_number":6,"row_kind":"local","original":{},"normalized":{"date":"2025-12-14","outline":2,"speaker":"Prueba dos","congregation":"Lagos"},"issues":[]},
    {"sheet":"LAGOS","row_number":7,"row_kind":"local","original":{},"normalized":{},"issues":["Revisar manualmente"]},
    {"sheet":"LAGOS","row_number":8,"row_kind":"local","original":{},"normalized":{"date":"2025-02-30"},"issues":[]}
  ]';
begin
  select batch_id into strict batch from public.lagos_stage_import(repeat('d',64),'prueba.xlsx',staged);
  begin
    perform public.lagos_approve_import_group(batch,'local',null);
    raise exception 'Se aceptó un grupo de discursos sin estado';
  exception when invalid_parameter_value then null;
  end;
  result := public.lagos_approve_import_group(batch,'local','presented');
  if result->>'created' is distinct from '2' or result->>'pending' is distinct from '2'
    or result->>'with_issues' is distinct from '1' or jsonb_array_length(result->'failed') <> 1 then
    raise exception 'El resumen de incorporación es incorrecto';
  end if;
  if (select count(*) from public.talks where status = 'presented') <> 2 then raise exception 'Estado incorrecto'; end if;
  result := public.lagos_approve_import_group(batch,'local','presented');
  if result->>'created' is distinct from '0' then raise exception 'El reintento duplicó filas'; end if;
end;
$$;
reset role;
rollback;
