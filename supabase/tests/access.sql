-- Run against an empty disposable project after applying the migration.
-- The test rolls back both the artificial users and the sample import.
begin;

insert into auth.users (id, email) values
  ('9ac3f51d-35ff-46a2-a32c-f0769710a3a1', 'encargado@example.invalid'),
  ('9ac3f51d-35ff-46a2-a32c-f0769710a3a2', 'otra-cuenta@example.invalid');
insert into lagos_private.authorized_users (user_id) values ('9ac3f51d-35ff-46a2-a32c-f0769710a3a1');

set local role anon;
do $$
begin
  begin
    perform count(*) from public.outlines;
    raise exception 'El rol anónimo pudo leer el catálogo';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '9ac3f51d-35ff-46a2-a32c-f0769710a3a2', true);
do $$
begin
  if exists (select 1 from public.outlines) then raise exception 'Una cuenta ajena pudo leer'; end if;
  begin
    perform public.lagos_stage_import(repeat('a', 64), 'prueba.xlsx', '[]'::jsonb);
    raise exception 'Una cuenta ajena pudo iniciar una importación';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '9ac3f51d-35ff-46a2-a32c-f0769710a3a1', true);
do $$
declare
  first_batch uuid;
  staged jsonb := '[{"sheet":"LAGOS","row_number":5,"row_kind":"local","original":{},"normalized":{"status":null},"issues":[]}]';
begin
  if (select count(*) from public.outlines) <> 194 then raise exception 'Catálogo incorrecto'; end if;
  select batch_id into first_batch from public.lagos_stage_import(repeat('a', 64), 'prueba.xlsx', staged) where created and row_count = 1;
  if first_batch is null then raise exception 'No se guardó el lote'; end if;
  if not exists (select 1 from public.lagos_stage_import(repeat('a', 64), 'prueba.xlsx', staged) where not created and batch_id = first_batch and row_count = 1) then
    raise exception 'El archivo repetido generó un resultado incorrecto';
  end if;
  if (select count(*) from public.import_rows where batch_id = first_batch) <> 1 then raise exception 'Se duplicaron las filas'; end if;
  if exists (select 1 from public.talks) then raise exception 'El lote se incorporó a la agenda'; end if;
end;
$$;

reset role;
update lagos_private.authorized_users set active = false where user_id = '9ac3f51d-35ff-46a2-a32c-f0769710a3a1';
set local role authenticated;
do $$
begin
  if exists (select 1 from public.import_rows) then raise exception 'La cuenta desactivada conserva acceso'; end if;
end;
$$;
reset role;
rollback;
