-- Execute after both migrations in a disposable project. All changes are rolled back.
begin;

insert into auth.users (id, email) values ('2db01f9e-50f7-470a-bf6d-d016d0d75a87', 'review@example.invalid');
insert into lagos_private.authorized_users (user_id) values ('2db01f9e-50f7-470a-bf6d-d016d0d75a87');

set local role authenticated;
select set_config('request.jwt.claim.sub', '2db01f9e-50f7-470a-bf6d-d016d0d75a87', true);
do $$
declare
  first_batch uuid;
  second_batch uuid;
  staged jsonb := '[{"sheet":"LAGOS","row_number":5,"row_kind":"local","original":{"E":{"value":"001"}},"normalized":{"status":null},"issues":[]}]';
  decision jsonb := '{"date":"2025-12-07","outline":"001","speaker":"Orador de prueba","congregation":"Visita de prueba","status":"presented"}';
  first_result public.import_resolutions;
  again public.import_resolutions;
  duplicate_result public.import_resolutions;
begin
  select batch_id into strict first_batch from public.lagos_stage_import(repeat('b', 64), 'prueba.xlsx', staged);
  begin
    perform public.lagos_approve_import_row(first_batch, 'LAGOS', 5, decision - 'status');
    raise exception 'Una fila sin estado se incorporó';
  exception when invalid_parameter_value then null;
  end;
  select * into first_result from public.lagos_approve_import_row(first_batch, 'LAGOS', 5, decision);
  if first_result.outcome is distinct from 'created' then raise exception 'No se incorporó la fila'; end if;
  select * into again from public.lagos_approve_import_row(first_batch, 'LAGOS', 5, decision);
  if again.target_id is distinct from first_result.target_id then raise exception 'Se duplicó la fila'; end if;
  select batch_id into strict second_batch from public.lagos_stage_import(repeat('c', 64), 'otra-prueba.xlsx', staged);
  select * into duplicate_result from public.lagos_approve_import_row(second_batch, 'LAGOS', 5, decision);
  if duplicate_result.outcome is distinct from 'matched' or duplicate_result.target_id is distinct from first_result.target_id then
    raise exception 'Otro archivo creó un duplicado';
  end if;
  if (select count(*) from public.talks where outline_number = 1 and status = 'presented') <> 1 then raise exception 'Historial incorrecto'; end if;
end;
$$;
reset role;
rollback;
