const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const directoryMigration = readFileSync(join(__dirname,'supabase/migrations/202612110006_lagos_directory.sql'),'utf8')
  .replace(/^begin;\s*/i,'').replace(/\s*commit;\s*$/i,'');
const transfer = readFileSync(join(__dirname,'supabase/migrations/202612110007_lagos_transfer.sql'),'utf8')
  .replace(/^begin;\s*/i,'').replace(/\s*commit;\s*$/i,'');
writeFileSync(join(__dirname,'LAGOS_Actualizar.sql'),`-- Actualización para un proyecto LAGOS que ya ejecutó la migración 005.
begin;
do $lagos_preflight$
begin
  if to_regprocedure('public.lagos_import_workbook(text,text,jsonb)') is null then
    raise exception 'Aplica primero la migración 005 de LAGOS.';
  end if;
end;
$lagos_preflight$;

${directoryMigration}

${transfer}

commit;
`);
