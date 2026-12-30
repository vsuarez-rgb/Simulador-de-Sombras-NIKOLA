// Lista de proyectos de este navegador, en IndexedDB (con el clima incluido, localStorage se llenaría).
// Las fichas van aparte de los proyectos para mostrar la lista sin leer los climas. El `id` es el mismo que usa la nube.
import { buildLayout, type Project } from './engine/project';

export interface Ficha {
  id: string; nombre: string; editado: number; lugar: string;
  /** simulación de generación ya calculada */
  gen: { kwp: number; esp: number; tilt: number } | null;
  /** módulos distribuidos en la simulación de sombras y su potencia */
  paneles: number; kwp: number;
  /** en qué pestañas del inicio aparece (falta en fichas guardadas antes de que existieran) */
  en?: { gen: boolean; sombras: boolean };
}
/** Un proyecto está en generación si la empezó, y en sombras si tiene algo dibujado, si continuó hacia ella o si no tiene generación. */
export const simulaciones = (p: Project) => ({ gen: !!p.generacion, sombras: !p.generacion || !!p.generacion.pasado || !!(p.volumes.length || p.fields.length || p.obstacles.length) });
/** Ante una ficha antigua se muestra de más y no de menos: ningún proyecto queda escondido. */
export const estaEn = (f: Ficha, t: TipoSim) => (t === 'estimar' ? f.en?.gen ?? !!f.gen : f.en?.sombras ?? true);
export type TipoSim = 'estimar' | 'sombras';
export function ficha(p: Project, editado: number): Ficha {
  const o = p.generacion?.out; let paneles = 0;
  try { paneles = p.fields.length ? buildLayout(p).lay.modules.length : 0; } catch { /* un campo a medio escribir no impide guardar */ }
  return { id: p.id!, nombre: p.nombre.trim() || 'Sin nombre', editado, lugar: p.site.nombre || `${p.site.lat.toFixed(3)}, ${p.site.lon.toFixed(3)}`, gen: o ? { kwp: o.e.kwp, esp: o.r.anual.esp, tilt: o.e.tilt } : null, paneles, kwp: (paneles * p.modulo.pmax) / 1000, en: simulaciones(p) };
}

const abrir = () => new Promise<IDBDatabase>((ok, mal) => {
  const r = indexedDB.open('nikola-sombras-proyectos', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('fichas', { keyPath: 'id' }); r.result.createObjectStore('proyectos', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
});
/** Una transacción sobre las dos tablas: se guardan (o borran) juntas o no se guarda ninguna. */
async function tx<T>(modo: IDBTransactionMode, f: (fichas: IDBObjectStore, proyectos: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  try {
    return await new Promise<T>((ok, mal) => {
      const t = db.transaction(['fichas', 'proyectos'], modo), r = f(t.objectStore('fichas'), t.objectStore('proyectos'));
      t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => mal(t.error ?? r.error);
    });
  } finally { db.close(); }
}

/** Guarda el proyecto en la lista. Devuelve false si el navegador no lo permite. */
export async function guardarEnLista(p: Project, editado = Date.now()): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false;
  try { await tx('readwrite', (a, b) => { b.put(p); return a.put(ficha(p, editado)); }); return true; } catch { return false; }
}
/** Proyectos guardados, del más reciente al más antiguo; null si el navegador no permite guardarlos. */
export async function listarProyectos(): Promise<Ficha[] | null> {
  try { return (await tx<Ficha[]>('readonly', a => a.getAll())).sort((x, y) => y.editado - x.editado); } catch { return null; }
}
export const leerProyecto = (id: string) => tx<Project | undefined>('readonly', (_, b) => b.get(id));
export const borrarProyecto = (id: string) => tx('readwrite', (a, b) => { b.delete(id); return a.delete(id); });

/** Pestaña del inicio a la que se vuelve: la de la simulación que se estaba usando. */
const KEY_PESTANA = 'nikola-inicio-pestana';
export const recordarPestana = (t: TipoSim) => { try { localStorage.setItem(KEY_PESTANA, t); } catch { /* */ } };
export const pestanaRecordada = (): TipoSim | null => { try { const t = localStorage.getItem(KEY_PESTANA); return t === 'estimar' || t === 'sombras' ? t : null; } catch { return null; } };
