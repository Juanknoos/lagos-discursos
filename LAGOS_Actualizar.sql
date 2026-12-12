-- Actualización para un proyecto LAGOS que ya ejecutó la migración 005.
begin;
do $lagos_preflight$
begin
  if to_regprocedure('public.lagos_import_workbook(text,text,jsonb)') is null then
    raise exception 'Aplica primero la migración 005 de LAGOS.';
  end if;
end;
$lagos_preflight$;

create table if not exists lagos_private.directory_requests (
  request_id uuid primary key,
  item_id uuid not null,
  created_at timestamptz not null default now()
);
alter table lagos_private.directory_requests enable row level security;
revoke all on lagos_private.directory_requests from public, anon, authenticated;

create or replace function public.lagos_save_directory(p_request uuid,p_kind text,p_id uuid,p_expected timestamptz,p_values jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  result_id uuid;
  target_table text;
  expected_version timestamptz;
  display_name text;
  normalized_name text;
  old_key text;
  phone_value text;
  notes_value text;
  congregation uuid;
  numbers jsonb;
  schedule jsonb;
  item jsonb;
begin
  if not lagos_private.is_authorized() then raise exception 'Acceso denegado.' using errcode = '42501'; end if;
  target_table := case p_kind when 'congregations' then 'congregations' when 'speakers' then 'speakers' when 'arrangements' then 'arrangements' end;
  if p_request is null or target_table is null or jsonb_typeof(p_values) is distinct from 'object' or octet_length(p_values::text) > 16384 then
    raise exception 'Los datos del directorio no son válidos.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(28174,20261211);
  select d.item_id into result_id from lagos_private.directory_requests d where d.request_id=p_request;
  if found then return result_id; end if;
  if p_id is not null then
    execute format('select updated_at from public.%I where id=$1 for update',target_table) into expected_version using p_id;
    if expected_version is null or expected_version is distinct from p_expected then
      raise exception 'El registro cambió. Cierra la ficha y vuelve a abrir el directorio.' using errcode = '40001';
    end if;
  end if;

  display_name := nullif(btrim(p_values->>'name'),'');
  notes_value := nullif(btrim(p_values->>'notes'),'');
  if display_name is null then raise exception 'Completa el nombre.' using errcode = '22023'; end if;
  if p_kind <> 'congregations' then
    congregation := nullif(p_values->>'congregation_id','')::uuid;
    phone_value := nullif(btrim(p_values->>'phone'),'');
    if phone_value is not null and phone_value !~ '^\+[1-9][0-9]{7,14}$' then
      raise exception 'Escribe un teléfono internacional, por ejemplo +573001234567.' using errcode = '22023';
    end if;
  end if;

  case p_kind
    when 'congregations' then
      normalized_name := lagos_private.name_key(display_name);
      if exists (select 1 from public.congregations c where c.name_key=normalized_name and c.id is distinct from p_id)
        or exists (select 1 from public.congregation_aliases a where a.name_key=normalized_name and a.congregation_id is distinct from p_id) then
        raise exception 'Ya existe una congregación con ese nombre o alias.' using errcode = '22023';
      end if;
      if p_id is null then
        insert into public.congregations (name,name_key,location,notes)
        values (display_name,normalized_name,nullif(btrim(p_values->>'location'),''),notes_value) returning id into result_id;
      else
        select c.name_key into strict old_key from public.congregations c where c.id=p_id;
        update public.congregations set name=display_name,name_key=normalized_name,location=nullif(btrim(p_values->>'location'),''),notes=notes_value where id=p_id;
        if old_key <> normalized_name then
          insert into public.congregation_aliases (name_key,congregation_id) values (old_key,p_id) on conflict (name_key) do nothing;
        end if;
        result_id := p_id;
      end if;
    when 'speakers' then
      if congregation is null then raise exception 'Elige la congregación del orador.' using errcode = '22023'; end if;
      numbers := p_values->'outlines';
      if jsonb_typeof(numbers) is distinct from 'array' or jsonb_array_length(numbers) > 194 then
        raise exception 'Revisa el repertorio de bosquejos.' using errcode = '22023';
      end if;
      if p_id is null then
        insert into public.speakers (name,congregation_id,phone,notes,active)
        values (display_name,congregation,phone_value,notes_value,coalesce((p_values->>'active')::boolean,true)) returning id into result_id;
      else
        update public.speakers set name=display_name,congregation_id=congregation,phone=phone_value,notes=notes_value,active=coalesce((p_values->>'active')::boolean,true) where id=p_id;
        result_id := p_id;
      end if;
      delete from public.speaker_outlines r where r.speaker_id=result_id and r.outline_number not in (select n.raw::smallint from jsonb_array_elements_text(numbers) as n(raw));
      insert into public.speaker_outlines (speaker_id,outline_number)
      select distinct result_id, n.raw::smallint from jsonb_array_elements_text(numbers) as n(raw) on conflict do nothing;
    else
      schedule := p_values->'meeting_times';
      if jsonb_typeof(schedule) is distinct from 'array' or jsonb_array_length(schedule) > 28 then
        raise exception 'Revisa los horarios de reunión.' using errcode = '22023';
      end if;
      if p_id is null then
        insert into public.arrangements (contact_name,congregation_id,phone,notes,raw_meeting_schedule)
        values (display_name,congregation,phone_value,notes_value,nullif(btrim(p_values->>'raw_meeting_schedule'),'')) returning id into result_id;
      else
        update public.arrangements set contact_name=display_name,congregation_id=congregation,phone=phone_value,notes=notes_value,
          raw_meeting_schedule=nullif(btrim(p_values->>'raw_meeting_schedule'),'') where id=p_id;
        result_id := p_id;
      end if;
      delete from public.arrangement_meeting_times t where t.arrangement_id=result_id;
      for item in select value from jsonb_array_elements(schedule) loop
        insert into public.arrangement_meeting_times (arrangement_id,weekday,time)
        values (result_id,(item->>'weekday')::smallint,(item->>'time')::time) on conflict do nothing;
      end loop;
  end case;

  insert into lagos_private.directory_requests (request_id,item_id) values (p_request,result_id);
  return result_id;
end;
$$;
revoke all on function public.lagos_save_directory(uuid,text,uuid,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.lagos_save_directory(uuid,text,uuid,timestamptz,jsonb) to authenticated;

create or replace function lagos_private.transfer_manager(p_current uuid,p_next uuid)
returns uuid language plpgsql security invoker set search_path = ''
as $$
begin
  if p_current is null or p_next is null or p_current = p_next then
    raise exception 'Indica los UID distintos de las dos cuentas.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(28174,20261211);
  if not exists (select 1 from auth.users u where u.id=p_next and u.email_confirmed_at is not null) then
    raise exception 'La nueva cuenta debe estar creada y confirmada en Supabase Auth.' using errcode = '22023';
  end if;
  update lagos_private.authorized_users set active=false where user_id=p_current and active;
  if not found then raise exception 'El UID anterior no corresponde al encargado activo.' using errcode = '22023'; end if;
  insert into lagos_private.authorized_users (user_id,active) values (p_next,true)
  on conflict(user_id) do update set active=true;
  return p_next;
end;
$$;
revoke all on function lagos_private.transfer_manager(uuid,uuid) from public, anon, authenticated;

commit;
