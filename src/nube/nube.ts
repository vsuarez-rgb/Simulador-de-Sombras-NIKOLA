// Guardado compartido en Supabase. Lo que se dibuja se sigue guardando en el navegador: la nube recibe una copia al apretar «Guardar».
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Project } from '../engine/project';
import { guardarFoto, leerFoto, nuevaClave } from '../plano/fondo';
import { huella, separar, unir, type Datos } from './empaquetar';

const URL_ = import.meta.env.VITE_SUPABASE_URL, CLAVE = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const nubeActiva = !!(URL_ && CLAVE);

let cli: Promise<SupabaseClient> | undefined;
const cliente = () => (cli ??= import('@supabase/supabase-js').then(m => m.createClient(URL_!, CLAVE!)));

export class ErrorNube extends Error {}
/** Otra persona guardó después de que este computador abrió el proyecto. */
export class Conflicto extends ErrorNube {}

const SIN_RED = 'Sin conexión con la nube. Tu trabajo sigue guardado en este computador.';
export const revisarRed = () => { if (!navigator.onLine) throw new ErrorNube(SIN_RED); };

function falla(e: { message?: string; code?: string; status?: number }): never {
  const m = e.message ?? '';
  if (/fetch|network|load failed/i.test(m)) throw new ErrorNube(SIN_RED);
  if (e.code === '42501' || e.status === 403) throw new ErrorNube('Tu cuenta no tiene permiso para hacer esto.');
  if (/invalid login/i.test(m)) throw new ErrorNube('Correo o contraseña incorrectos.');
  throw new ErrorNube(`La nube respondió: ${m || 'error desconocido'}`);
}

// ---------- Sesión ----------
export type Rol = 'admin' | 'ingeniero' | 'lector';
export interface Sesion { id: string; correo: string; rol: Rol }

export async function sesion(): Promise<Sesion | null> {
  const c = await cliente(), { data } = await c.auth.getSession(), u = data.session?.user; if (!u) return null;
  const { data: p, error } = await c.from('perfiles').select('correo, rol').eq('id', u.id).maybeSingle();
  if (error) falla(error);
  if (!p) { await c.auth.signOut({ scope: 'local' }); throw new ErrorNube('Tu cuenta no está habilitada para Nikola. Pide acceso al administrador.'); }
  return { id: u.id, correo: p.correo, rol: p.rol };
}
export async function entrar(correo: string, clave: string): Promise<Sesion | null> {
  const { error } = await (await cliente()).auth.signInWithPassword({ email: correo.trim(), password: clave });
  if (error) falla(error);
  return sesion();
}
export async function salir() { await (await cliente()).auth.signOut({ scope: 'local' }); }

// ---------- Vínculo entre este computador y la nube ----------
/** Versión de la nube sobre la que se está trabajando y huella de lo último sincronizado, por proyecto. */
interface Vinculo { version: number; huella: string }
const KEY = 'nikola-sombras-nube';
const vinculos = (): Record<string, Vinculo> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };
const vincular = (id: string, v: Vinculo) => { try { localStorage.setItem(KEY, JSON.stringify({ ...vinculos(), [id]: v })); } catch { /* sin almacenamiento */ } };
const firma = (p: Project) => huella(JSON.stringify({ ...p, id: undefined }));

export type Estado = 'local' | 'pendiente' | 'al-dia';
export async function estado(p: Project): Promise<Estado> {
  const v = p.id ? vinculos()[p.id] : undefined;
  return !v ? 'local' : v.huella === await firma(p) ? 'al-dia' : 'pendiente';
}

// ---------- Proyectos ----------
export interface Carpeta { id: string; codigo: string | null; nombre: string }
export interface Documento { id: string; nombre: string; version: number; editado_en: string; proyecto: Carpeta; autor: string | null }

export async function listar(): Promise<Documento[]> {
  const { data, error } = await (await cliente()).from('documentos')
    .select('id, nombre, version, editado_en, proyecto:proyectos!inner(id, codigo, nombre), autor:perfiles(correo)')
    .eq('herramienta', 'sombras').eq('archivado', false).eq('proyecto.archivado', false).order('editado_en', { ascending: false }).limit(500);
  if (error) falla(error);
  return (data as unknown as (Omit<Documento, 'autor'> & { autor: { correo: string } | null })[]).map(d => ({ ...d, autor: d.autor?.correo ?? null }));
}
/** Todos los proyectos (ON), también los que por ahora solo tienen diseño. */
export async function carpetas(): Promise<Carpeta[]> {
  const { data, error } = await (await cliente()).from('proyectos').select('id, codigo, nombre').eq('archivado', false).order('creado_en', { ascending: false }).limit(500);
  if (error) falla(error);
  return data;
}

export async function abrir(id: string): Promise<{ proyecto: Project; version: number }> {
  const c = await cliente(), { data, error } = await c.from('documentos').select('nombre, datos, version').eq('id', id).single();
  if (error) falla(error);
  const p = await unir(data.datos as Datos, async ruta => {
    const r = await c.storage.from('archivos').download(ruta); if (r.error) falla(r.error); return r.data;
  }, async img => { const k = nuevaClave(); await guardarFoto(k, img); return k; });
  return { proyecto: { ...p, nombre: data.nombre }, version: data.version };
}
/** Anota que lo que hay en pantalla es la versión `version` de la nube. Se llama con el proyecto ya cargado en la app. */
export async function anotarAbierto(p: Project, version: number) { vincular(p.id!, { version, huella: await firma(p) }); }

/** Sube el proyecto. La primera vez necesita `carpeta`: el proyecto (ON) donde queda, o null para crear uno con su nombre. */
export async function guardar(p: Project, carpeta?: string | null): Promise<{ faltan: string[] }> {
  const c = await cliente(), id = p.id!, v = vinculos()[id], nombre = p.nombre.trim() || 'Sin nombre';
  const [{ datos, subir, faltan }, h] = await Promise.all([separar(p, leerFoto), firma(p)]);
  // primero los archivos: si algo falla a mitad de camino, el documento no queda apuntando a un archivo que no existe
  await Promise.all(subir.map(async a => {
    const { error } = await c.storage.from('archivos').upload(a.ruta, a.cuerpo, { contentType: a.cuerpo.type, cacheControl: '31536000' });
    if (error && !/exist|duplicate/i.test(error.message)) falla(error);
  }));
  if (v) {
    // solo se guarda si nadie guardó después: la condición sobre la versión la revisa la base
    const { data, error } = await c.from('documentos').update({ nombre, datos }).eq('id', id).eq('version', v.version).select('version');
    if (error) falla(error);
    if (!data.length) throw new Conflicto('Otra persona guardó este proyecto después de que lo abriste.');
    vincular(id, { version: data[0].version, huella: h });
    return { faltan };
  }
  let proyecto_id = carpeta;
  if (!proyecto_id) {
    // mismo id que el documento: si se corta la conexión y se reintenta, no se crean dos
    proyecto_id = id;
    const { error } = await c.from('proyectos').upsert({ id, nombre }, { onConflict: 'id', ignoreDuplicates: true });
    if (error) falla(error);
  }
  const { data, error } = await c.from('documentos').insert({ id, proyecto_id, herramienta: 'sombras', nombre, datos }).select('version').single();
  if (error?.code === '23505') throw new Conflicto('Este proyecto ya está en la nube.');
  if (error) falla(error);
  vincular(id, { version: data.version, huella: h });
  return { faltan };
}
