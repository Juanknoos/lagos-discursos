begin;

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
