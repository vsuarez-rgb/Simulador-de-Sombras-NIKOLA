// Foto de fondo del plano: la imagen se guarda en IndexedDB (localStorage se llenaría) y el proyecto solo lleva su clave.
import { useEffect, useState } from 'react';
import type { Project } from '../engine/project';

const abrir = () => new Promise<IDBDatabase>((ok, mal) => {
  const r = indexedDB.open('nikola-sombras-fotos', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('fotos'); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
});
async function tx<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  try { return await new Promise<T>((ok, mal) => { const r = f(db.transaction('fotos', modo).objectStore('fotos')); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); }); } finally { db.close(); }
}
// respaldo en memoria: si el navegador no deja usar IndexedDB, la foto dura lo que dura la pestaña
const mem = new Map<string, string>();
export async function guardarFoto(key: string, data: string) { mem.set(key, data); try { await tx('readwrite', s => s.put(data, key)); } catch { /* sin IndexedDB */ } }
export async function leerFoto(key: string): Promise<string | null> {
  if (mem.has(key)) return mem.get(key)!;
  try { const d = await tx<unknown>('readonly', s => s.get(key)); if (typeof d === 'string') { mem.set(key, d); return d; } } catch { /* sin IndexedDB */ }
  return null;
}
export const nuevaClave = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Imagen de fondo del proyecto como data URL (null si no hay o no está en este navegador). */
export function useFoto(key: string | undefined): string | null {
  const [r, setR] = useState<{ key: string; data: string | null } | null>(null);
  useEffect(() => { let vivo = true; if (key) void leerFoto(key).then(data => { if (vivo) setR({ key, data }); }); return () => { vivo = false; }; }, [key]);
  return key && r?.key === key ? r.data : null;
}

/** Proyecto para exportar, con la imagen incluida. */
export async function conFoto(p: Project): Promise<Project> {
  const f = p.plano?.foto, data = f ? await leerFoto(f.key) : null;
  return f && data ? { ...p, plano: { ...p.plano!, foto: { ...f, data } } } : p;
}
/** Al abrir un archivo con la foto incluida, la pasa a IndexedDB. Solo acepta imágenes. */
export async function sacarFoto(p: Project): Promise<Project> {
  const f = p.plano?.foto; if (!f?.data) return p;
  const { data, ...resto } = f, key = nuevaClave(), ok = /^data:image\/(jpeg|png|webp);base64,/.test(data);
  if (ok) await guardarFoto(key, data);
  return { ...p, plano: { ...p.plano!, foto: ok ? { ...resto, key } : undefined } };
}
