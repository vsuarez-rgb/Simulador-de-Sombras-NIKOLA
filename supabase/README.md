# Base de datos (Supabase)

Una sola base para el Simulador de Sombras y Diseño Ops. Cada proyecto (ON) puede tener un diseño y varias simulaciones.

## Dejarla andando

1. En [Supabase](https://supabase.com/dashboard) crea un proyecto gratis en la región **São Paulo** (después no se puede cambiar).
2. En **SQL Editor**, pega y ejecuta `migrations/20261223000000_base.sql`.
3. En el mismo editor, indica qué correos pueden entrar (solo lo que va después de la @):
   ```sql
   insert into public.dominios_permitidos values ('tu-empresa.cl');
   ```
4. En **Authentication**, desactiva el registro de usuarios nuevos y crea las cuentas a mano (Users › Add user), con correo y contraseña.
   El correo que trae Supabase gratis solo envía a los miembros de tu organización, por eso no se usan invitaciones.
5. Deja tu cuenta como administrador:
   ```sql
   update public.perfiles set rol = 'admin' where correo = 'tu-correo';
   ```
6. Copia `.env.example` como `.env.local` y pega la URL y la clave **publishable**. Pon las mismas dos variables en Vercel (Settings › Environment Variables).
   La clave secreta no va en la app ni en el repositorio.

Sin esas variables el botón «Nube» no aparece y el simulador funciona como siempre.

## Cómo guarda

- Lo que dibujas se guarda en tu navegador. «Guardar en la nube» sube una copia.
- Si otra persona guardó después de que abriste el proyecto, la app avisa y puedes dejar tu versión como copia.
- La base conserva las últimas 20 versiones de cada documento (tabla `versiones`).
- Las fotos y el clima van en la carpeta privada `archivos`, sin repetir los iguales.
- Nadie puede borrar desde la app. El plan gratis no trae respaldo: exporta de vez en cuando.

## Cambiar la base

Cada cambio va en un archivo nuevo dentro de `migrations/`. No edites uno que ya se ejecutó.

Probar los permisos en un PostgreSQL local:
```bash
createdb nikola_prueba
psql -v ON_ERROR_STOP=1 -d nikola_prueba -f supabase/pruebas/entorno-local.sql -f supabase/migrations/20261223000000_base.sql -f supabase/pruebas/permisos.sql
```
