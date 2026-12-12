begin;

create function public.lagos_approve_import_group(p_batch uuid, p_kind text, p_status text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  candidate public.import_rows;
  resolution public.import_resolutions;
  fields jsonb;
  added integer := 0;
  linked integer := 0;
  remaining integer;
  with_issues integer;
  failed jsonb := '[]'::jsonb;
begin
  if not lagos_private.is_authorized() then raise exception 'Acceso denegado.' using errcode = '42501'; end if;
  if coalesce(p_kind, '') not in ('local','outgoing','event','arrangement') then raise exception 'Elige un grupo válido.' using errcode = '22023'; end if;
  if p_kind in ('local','outgoing') and coalesce(p_status,'') not in ('scheduled','presented','cancelled','rescheduled') then
    raise exception 'Confirma el estado de las filas del grupo.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(28174, 20261211);
  if not exists (select 1 from public.import_batches b where b.id = p_batch) then raise exception 'El lote no está disponible.' using errcode = '22023'; end if;

  for candidate in
    select r.* from public.import_rows r
    where r.batch_id = p_batch and r.row_kind = p_kind and jsonb_array_length(r.issues) = 0
      and not exists (select 1 from public.import_resolutions a where (a.batch_id,a.sheet,a.row_number) = (r.batch_id,r.sheet,r.row_number))
    order by r.sheet,r.row_number
    limit 100
  loop
    fields := candidate.normalized;
    if p_kind in ('local','outgoing') then fields := fields || jsonb_build_object('status',p_status); end if;
    begin
      resolution := public.lagos_approve_import_row(p_batch,candidate.sheet,candidate.row_number,fields);
      if resolution.outcome = 'created' then added := added + 1; else linked := linked + 1; end if;
    exception when data_exception or integrity_constraint_violation then
      failed := failed || jsonb_build_array(jsonb_build_object('sheet',candidate.sheet,'row',candidate.row_number));
    end;
  end loop;

  select count(*)::integer, count(*) filter (where jsonb_array_length(r.issues) > 0)::integer
  into remaining, with_issues
  from public.import_rows r
  where r.batch_id = p_batch and r.row_kind = p_kind
    and not exists (select 1 from public.import_resolutions a where (a.batch_id,a.sheet,a.row_number) = (r.batch_id,r.sheet,r.row_number));

  return jsonb_build_object('created',added,'matched',linked,'pending',remaining,'with_issues',with_issues,'failed',failed);
end;
$$;

revoke all on function public.lagos_approve_import_group(uuid,text,text) from public, anon, authenticated;
grant execute on function public.lagos_approve_import_group(uuid,text,text) to authenticated;

commit;
