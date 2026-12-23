-- Base común de Nikola: Simulador de Sombras y Diseño Ops.
-- Un proyecto (ON) tiene uno o más documentos: su diseño y sus simulaciones.
-- Se puede ejecutar completo en Supabase › SQL Editor. Los pasos están en supabase/README.md.

create type public.rol as enum ('admin', 'ingeniero', 'lector');
create type public.herramienta as enum ('sombras', 'diseno');

-- Correos que pueden usar la app (solo el dominio, sin @). Mientras esté vacía no entra nadie.
create table public.dominios_permitidos (dominio text primary key check (dominio = lower(dominio) and dominio !~ '@'));

create table public.perfiles (
  id uuid primary key references auth.users (id) on delete cascade,
  correo text not null, nombre text, rol public.rol not null default 'ingeniero',
  creado_en timestamptz not null default now()
);

create table public.proyectos (
  id uuid primary key default gen_random_uuid(),
  codigo text, nombre text not null check (length(trim(nombre)) > 0),
  archivado boolean not null default false,
  creado_por uuid default auth.uid() references public.perfiles (id) on delete set null,
  creado_en timestamptz not null default now()
);

create table public.documentos (
  id uuid primary key default gen_random_uuid(),
  proyecto_id uuid not null references public.proyectos (id) on delete cascade,
  herramienta public.herramienta not null,
  nombre text not null, datos jsonb not null,
  version integer not null default 1,
  archivado boolean not null default false,
  editado_por uuid default auth.uid() references public.perfiles (id) on delete set null,
  editado_en timestamptz not null default now()
);
create index on public.documentos (proyecto_id);
create index on public.documentos (herramienta, editado_en desc);

-- Copias anteriores de cada documento (las últimas 20)
create table public.versiones (
  documento_id uuid not null references public.documentos (id) on delete cascade,
  version integer not null, nombre text not null, datos jsonb not null,
  editado_por uuid, editado_en timestamptz not null,
  primary key (documento_id, version)
);

-- ---------- Funciones ----------
-- security definer con search_path vacío: leen perfiles sin pasar por sus propias reglas
create function public.mi_rol() returns public.rol language sql stable security definer set search_path = '' as
$$ select rol from public.perfiles where id = (select auth.uid()) $$;
create function public.puede_leer() returns boolean language sql stable set search_path = '' as
$$ select public.mi_rol() is not null $$;
create function public.puede_editar() returns boolean language sql stable set search_path = '' as
$$ select coalesce(public.mi_rol() in ('admin', 'ingeniero'), false) $$;

-- Al crear un usuario se crea su perfil, solo si su dominio está permitido. Sin perfil no se ve ningún dato.
create function public.crear_perfil() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.dominios_permitidos where dominio = lower(split_part(new.email, '@', 2))) then
    insert into public.perfiles (id, correo) values (new.id, lower(new.email)) on conflict (id) do nothing;
  end if;
  return new;
end $$;
create trigger al_crear_usuario after insert on auth.users for each row execute function public.crear_perfil();

-- La versión y el autor los pone la base, no la app. La copia anterior pasa a `versiones`.
create function public.versionar() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.editado_por := auth.uid(); new.editado_en := now();
  if tg_op = 'INSERT' then new.version := 1; return new; end if;
  new.id := old.id; new.version := old.version;
  if new.datos is distinct from old.datos then
    insert into public.versiones values (old.id, old.version, old.nombre, old.datos, old.editado_por, old.editado_en);
    delete from public.versiones where documento_id = old.id and version <= old.version - 20;
    new.version := old.version + 1;
  end if;
  return new;
end $$;
create trigger versionar before insert or update on public.documentos for each row execute function public.versionar();

-- ---------- Permisos (RLS) ----------
alter table public.dominios_permitidos enable row level security;  -- sin reglas: solo se edita desde el panel de Supabase
alter table public.perfiles enable row level security;
alter table public.proyectos enable row level security;
alter table public.documentos enable row level security;
alter table public.versiones enable row level security;

revoke all on public.dominios_permitidos, public.perfiles, public.proyectos, public.documentos, public.versiones from anon, authenticated;
grant select on public.perfiles, public.versiones to authenticated;
grant select, insert, update on public.proyectos, public.documentos to authenticated;  -- sin delete: se archiva
revoke execute on function public.mi_rol(), public.puede_leer(), public.puede_editar(), public.crear_perfil(), public.versionar() from public, anon;
grant execute on function public.mi_rol(), public.puede_leer(), public.puede_editar() to authenticated;

create policy "leer" on public.perfiles for select to authenticated using ((select public.puede_leer()));
create policy "leer" on public.proyectos for select to authenticated using ((select public.puede_leer()));
create policy "crear" on public.proyectos for insert to authenticated with check ((select public.puede_editar()));
create policy "editar" on public.proyectos for update to authenticated using ((select public.puede_editar())) with check ((select public.puede_editar()));
create policy "leer" on public.documentos for select to authenticated using ((select public.puede_leer()));
create policy "crear" on public.documentos for insert to authenticated with check ((select public.puede_editar()));
create policy "editar" on public.documentos for update to authenticated using ((select public.puede_editar())) with check ((select public.puede_editar()));
create policy "leer" on public.versiones for select to authenticated using ((select public.puede_leer()));

-- ---------- Archivos ----------
-- Fotos del plano y archivos de clima. El nombre es la huella del contenido: no se sobrescriben ni se duplican.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('archivos', 'archivos', false, 20971520, array['image/jpeg', 'image/png', 'image/webp', 'application/json']);
create policy "archivos: leer" on storage.objects for select to authenticated using (bucket_id = 'archivos' and (select public.puede_leer()));
create policy "archivos: subir" on storage.objects for insert to authenticated with check (bucket_id = 'archivos' and (select public.puede_editar()));
