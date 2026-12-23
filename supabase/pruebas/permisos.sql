-- Prueba de permisos y versiones. Uso: ver supabase/README.md. Cada `assert` que falla detiene la prueba.
\set ON_ERROR_STOP on
insert into public.dominios_permitidos values ('empresa.test');
insert into auth.users values ('00000000-0000-0000-0000-000000000001', 'Ana@Empresa.test'), ('00000000-0000-0000-0000-000000000002', 'x@ajeno.test'),
  ('00000000-0000-0000-0000-000000000003', 'lector@empresa.test'), ('00000000-0000-0000-0000-000000000004', 'y@empresa.test.ajeno.test');
update public.perfiles set rol = 'lector' where correo like 'lector@%';
do $$ begin assert (select count(*) from public.perfiles) = 2, 'solo los correos permitidos tienen perfil'; end $$;

create function pg_temp.falla(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when insufficient_privilege or check_violation then return true; end $$;

-- ingeniera
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.proyectos (id, nombre) values ('10000000-0000-0000-0000-000000000000', 'ON 000');
insert into public.documentos (id, proyecto_id, herramienta, nombre, datos, version, editado_por)
  values ('20000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000000', 'sombras', 'ON 000', '{"a":1}', 99, null);
insert into storage.objects (bucket_id, name) values ('archivos', 'x.jpg');
do $$ declare n int; begin
  assert (select version = 1 and editado_por = auth.uid() from public.documentos), 'versión y autor los pone la base';
  update public.documentos set datos = '{"a":2}' where version = 1; get diagnostics n = row_count; assert n = 1, 'guarda';
  update public.documentos set datos = '{"a":3}' where version = 1; get diagnostics n = row_count; assert n = 0, 'una versión vieja no sobrescribe';
  assert (select version = 2 and datos = '{"a":2}' from public.documentos), 'queda el primero que guardó';
  assert (select datos = '{"a":1}' from public.versiones where version = 1), 'la copia anterior se conserva';
  update public.documentos set nombre = 'otro'; assert (select version from public.documentos) = 2, 'renombrar no crea versión';
  for i in 1..30 loop update public.documentos set datos = jsonb_build_object('i', i); end loop;
  assert (select count(*) from public.versiones) = 20, 'quedan 20 copias';
  assert pg_temp.falla('delete from public.documentos'), 'no se borra';
  assert pg_temp.falla('delete from public.versiones'), 'no se borran copias';
  assert pg_temp.falla('update public.perfiles set rol = ''admin'''), 'nadie se sube el rol';
  assert pg_temp.falla('select * from public.dominios_permitidos'), 'los dominios no se leen';
  delete from storage.objects; assert (select count(*) from storage.objects) = 1, 'no se borran archivos';
end $$;

-- lector
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ declare n int; begin
  assert (select count(*) from public.documentos) = 1, 'el lector lee';
  update public.documentos set nombre = 'z'; get diagnostics n = row_count; assert n = 0, 'el lector no edita';
  assert pg_temp.falla('insert into public.proyectos (nombre) values (''z'')'), 'el lector no crea';
  assert pg_temp.falla('insert into storage.objects (bucket_id, name) values (''archivos'', ''z'')'), 'el lector no sube';
end $$;

-- cuentas ajenas: con sesión iniciada pero sin perfil
do $$ declare u text; begin foreach u in array array['00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000004'] loop
  perform set_config('request.jwt.claim.sub', u, false);
  assert (select count(*) from public.proyectos) + (select count(*) from public.documentos) + (select count(*) from public.versiones)
    + (select count(*) from public.perfiles) + (select count(*) from storage.objects) = 0, 'una cuenta ajena no ve nada';
  assert pg_temp.falla('insert into public.proyectos (nombre) values (''z'')'), 'una cuenta ajena no crea';
end loop; end $$;

-- sin sesión
set role anon; set request.jwt.claim.sub = '';
do $$ begin
  assert pg_temp.falla('select * from public.documentos'), 'sin sesión no se lee';
  assert pg_temp.falla('select * from public.proyectos'), 'sin sesión no se lee';
  assert (select count(*) from storage.objects) = 0, 'sin sesión no se ven archivos';
end $$;
reset role;
\echo 'Permisos y versiones: todo bien'
