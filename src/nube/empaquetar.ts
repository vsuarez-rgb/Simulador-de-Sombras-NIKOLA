// Separa el proyecto en datos livianos y archivos pesados (clima y fotos), que se guardan una sola vez por contenido.
import type { Project, Weather } from '../engine/project';

export interface Archivo { ruta: string; cuerpo: Blob }
export interface Datos { proyecto: Project; archivos: { clima?: string; foto?: string; unilineal?: string } }

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export const huella = async (x: BufferSource | string) => hex(await crypto.subtle.digest('SHA-256', typeof x === 'string' ? new TextEncoder().encode(x) : x));

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
async function desdeDataUrl(data: string): Promise<Archivo | null> {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.*)$/s.exec(data); if (!m) return null;
  const bytes = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0));
  return { ruta: `fotos/${await huella(bytes)}.${EXT[m[1]]}`, cuerpo: new Blob([bytes], { type: m[1] }) };
}
export async function aDataUrl(b: Blob, ruta: string): Promise<string> {
  const tipo = Object.keys(EXT).find(t => ruta.endsWith('.' + EXT[t])); if (!tipo) throw new Error('Tipo de imagen no válido.');
  const u = new Uint8Array(await b.arrayBuffer()); let s = '';
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return `data:${tipo};base64,${btoa(s)}`;
}

/** Lo que se sube. `leerFoto` entrega la imagen guardada en este navegador. */
export async function separar(p: Project, leerFoto: (key: string) => Promise<string | null>): Promise<{ datos: Datos; subir: Archivo[]; faltan: string[] }> {
  const { id: _id, clima, ...resto } = p; // eslint-disable-line @typescript-eslint/no-unused-vars
  const datos: Datos = { proyecto: resto, archivos: {} }, subir: Archivo[] = [], faltan: string[] = [];
  if (clima) {
    const t = JSON.stringify(clima), ruta = `clima/${await huella(t)}.json`;
    datos.archivos.clima = ruta; subir.push({ ruta, cuerpo: new Blob([t], { type: 'application/json' }) });
  }
  for (const k of ['foto', 'unilineal'] as const) {
    const x = p.plano?.[k]; if (!x) continue;
    const data = await leerFoto(x.key), a = data && await desdeDataUrl(data);
    if (a) { datos.archivos[k] = a.ruta; subir.push(a); } else faltan.push(k === 'foto' ? 'la foto aérea' : 'la hoja del unilineal');
  }
  return { datos, subir, faltan };
}

/** Rehace el proyecto a partir de lo guardado en la nube. */
export async function unir(d: Datos, bajar: (ruta: string) => Promise<Blob>, guardarFoto: (data: string) => Promise<string>): Promise<Project> {
  if (d?.proyecto?.version !== 2) throw new Error('El proyecto de la nube no tiene un formato conocido.');
  const { clima, foto, unilineal } = d.archivos ?? {}, p: Project = { ...d.proyecto };
  p.clima = clima ? JSON.parse(await (await bajar(clima)).text()) as Weather : null;
  if (p.plano) {
    const pl = { ...p.plano };
    if (pl.foto && foto) pl.foto = { ...pl.foto, key: await guardarFoto(await aDataUrl(await bajar(foto), foto)) };
    if (pl.unilineal && unilineal) pl.unilineal = { ...pl.unilineal, key: await guardarFoto(await aDataUrl(await bajar(unilineal), unilineal)) };
    p.plano = pl;
  }
  return p;
}
