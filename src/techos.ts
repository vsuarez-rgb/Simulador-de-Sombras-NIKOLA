// Modelos 3D de casas con techos de cualquier forma: CityJSON y CityJSONSeq (salida de Roofer) y un formato propio simple.
import { ShapeUtils, Vector2 } from 'three';
import { normalDe, techosDe, type CaraMalla, type PuntoMalla, type TipoCara } from './engine/malla';
import { VOL_TEMPLATES, type Volume } from './engine/project';

type P3 = [number, number, number];
/** Cara leída del archivo: anillos (el primero es el contorno; los demás, huecos) en metros, X Este, Y Norte, Z arriba. */
interface Cara { tipo: TipoCara | 'suelo'; anillos: P3[][]; nombre?: string }
interface Casa { nombre?: string; caras: Cara[] }
export interface ModeloLeido {
  volumenes: Omit<Volume, 'id'>[];
  /** lo que el usuario debe saber del archivo */
  avisos: string[];
}
const MAX_CASAS = 20, MAX_CARAS = 3000;
const esObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** Lee el archivo y deja las casas centradas en el origen, conservando sus posiciones relativas. Lanza un error con un texto para el usuario. */
export function leerModelo(texto: string, archivo = ''): ModeloLeido {
  const docs = abrir(texto), uno = docs[0];
  const casas = uno?.formato === 'modelo-casa' ? [propio(uno)] : cityjson(docs);
  const buenas = casas.filter(c => c.caras.some(q => q.tipo === 'techo'));
  if (!buenas.length) throw new Error('El archivo no trae techos.');
  if (buenas.length > MAX_CASAS) throw new Error(`El archivo trae ${buenas.length} edificios: deja solo la casa y sus vecinos (máximo ${MAX_CASAS}).`);
  if (buenas.reduce((s, c) => s + c.caras.length, 0) > MAX_CARAS) throw new Error('El modelo tiene demasiadas caras: usa el archivo de Roofer, no la malla de las fotos.');
  const xy = buenas.flatMap(c => c.caras.flatMap(q => q.anillos[0])), mid = (i: 0 | 1) => { let a = Infinity, b = -Infinity; for (const p of xy) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); } return (a + b) / 2; };
  const cx = mid(0), cy = mid(1), avisos: string[] = []; let desvio = 0;
  const volumenes = buenas.map((c, i): Omit<Volume, 'id'> => {
    const r = volumen(c, cx, cy, archivo); desvio = Math.max(desvio, r.desvio);
    return { ...r.v, nombre: c.nombre?.trim() || (buenas.length > 1 ? `Casa 3D ${i + 1}` : 'Casa 3D') };
  });
  if (desvio > 0.05) avisos.push(`Hay techos que no son planos: algún vértice se aparta ${(desvio * 100).toFixed(0)} cm`);
  return { volumenes, avisos };
}
function abrir(texto: string): Record<string, unknown>[] {
  const t = texto.replace(/^\uFEFF/, '').trim();
  try { const d: unknown = JSON.parse(t); if (esObj(d)) return [d]; } catch { /* puede ser una secuencia: un JSON por línea */ }
  try { const ds = t.split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l) as unknown); if (ds.length && ds.every(esObj)) return ds; } catch { /* */ }
  throw new Error('El archivo no es un modelo 3D válido (se espera .city.jsonl, .city.json o .json).');
}
const punto = (p: unknown): P3 => {
  if (!Array.isArray(p) || p.length < 3 || !p.slice(0, 3).every(v => typeof v === 'number' && Number.isFinite(v))) throw new Error('El modelo trae un vértice sin coordenadas válidas.');
  return [p[0], p[1], p[2]] as P3;
};
/** Formato propio: { formato: 'modelo-casa', nombre?, caras: [{ tipo: 'techo' | 'muro' | 'otro' | 'suelo', nombre?, p: [[este, norte, alto], …], huecos?: [contornos] }] } */
function propio(d: Record<string, unknown>): Casa {
  const cs = Array.isArray(d.caras) ? d.caras.filter(esObj) : [];
  return {
    nombre: typeof d.nombre === 'string' ? d.nombre : undefined,
    caras: cs.map(c => ({
      tipo: (['techo', 'muro', 'otro', 'suelo'] as const).find(t => t === c.tipo) ?? 'otro', nombre: typeof c.nombre === 'string' ? c.nombre : undefined,
      anillos: [c.p, ...(Array.isArray(c.huecos) ? c.huecos : [])].map(r => (Array.isArray(r) ? r : []).map(punto)),
    })),
  };
}
/** CityJSON (un documento) o CityJSONSeq (cabecera y un edificio por línea). De cada edificio se usa la geometría más detallada. */
function cityjson(docs: Record<string, unknown>[]): Casa[] {
  if (docs[0]?.type !== 'CityJSON') throw new Error('El archivo no es un modelo de Roofer (CityJSON).');
  const cab = docs[0].transform as { scale?: number[]; translate?: number[] } | undefined, out: Casa[] = [];
  for (const d of docs) {
    if (!esObj(d.CityObjects) || !Array.isArray(d.vertices)) continue;
    const tr = (d.transform as typeof cab) ?? cab, s = tr?.scale ?? [1, 1, 1], o = tr?.translate ?? [0, 0, 0];
    const vs = d.vertices.map(punto).map(p => p.map((v, i) => v * s[i] + o[i]) as P3);
    for (const ob of Object.values(d.CityObjects).filter(esObj)) {
      const gs = (Array.isArray(ob.geometry) ? ob.geometry.filter(esObj) : []).filter(g => ['Solid', 'MultiSurface', 'CompositeSurface'].includes(String(g.type)));
      const g = gs.sort((a, b) => parseFloat(String(b.lod)) - parseFloat(String(a.lod)))[0]; if (!g || parseFloat(String(g.lod)) < 1) continue;
      const solido = g.type === 'Solid', sem = g.semantics as { surfaces?: { type?: string }[]; values?: unknown } | undefined;
      const sups = (solido ? (g.boundaries as number[][][][])[0] : g.boundaries as number[][][]) ?? [], vals = (solido ? (sem?.values as unknown[] | undefined)?.[0] : sem?.values) as (number | null)[] | undefined;
      const caras = sups.map((an, i): Cara => {
        const anillos = an.map(r => r.map(k => { const p = vs[k]; if (!p) throw new Error('El modelo trae caras con vértices que no existen.'); return p; }));
        return { tipo: tipoSem(sem?.surfaces?.[vals?.[i] ?? -1]?.type) ?? tipoForma(anillos[0]), anillos };
      });
      out.push({ caras });
    }
  }
  return out;
}
const tipoSem = (t?: string): Cara['tipo'] | null => (t === 'RoofSurface' || t === 'OuterFloorSurface' ? 'techo' : t === 'GroundSurface' ? 'suelo' : t ? 'muro' : null);
/** Sin semántica: por la normal (hacia abajo es suelo; casi vertical, muro). */
function tipoForma(p: P3[]): Cara['tipo'] {
  const n = normalDe(p), L = Math.hypot(...n) || 1; return n[2] / L < -0.1 ? 'suelo' : n[2] / L < 0.1 ? 'muro' : 'techo';
}
/** Quita vértices repetidos seguidos (también el que cierra el anillo). */
const limpiar = (r: P3[]) => r.filter((p, i) => { const q = r[(i + 1) % r.length]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-3; });

function volumen(c: Casa, cx: number, cy: number, archivo: string): { v: Omit<Volume, 'id'>; desvio: number } {
  const caras = c.caras.map(q => ({ ...q, anillos: q.anillos.map(limpiar).filter((r, i) => i === 0 || r.length > 2) })).filter(q => q.anillos[0].length > 2);
  const zs = caras.flatMap(q => q.anillos[0].map(p => p[2])), z0 = zs.reduce((a, b) => Math.min(a, b), Infinity);
  // contorno en planta: la cara del suelo o, si no viene, la envolvente de los techos
  const suelo = caras.filter(q => q.tipo === 'suelo').sort((a, b) => Math.abs(normalDe(b.anillos[0])[2]) - Math.abs(normalDe(a.anillos[0])[2]))[0];
  const cont = suelo ? suelo.anillos[0].map(p => [p[0], p[1]] as [number, number]) : envolvente(caras.filter(q => q.tipo === 'techo').flatMap(q => q.anillos[0]));
  const xs = cont.map(p => p[0]), ys = cont.map(p => p[1]), mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
  const r3 = (v: number) => Math.round(v * 1000) / 1000, loc = (p: P3): PuntoMalla => [r3(p[0] - mx), r3(p[1] - my), r3(p[2] - z0)];
  const malla: CaraMalla[] = caras.filter(q => q.tipo !== 'suelo').flatMap(q => {
    const an = q.anillos.map(r => r.map(loc)), p = an.flat(), t = triangular(an);
    return t.length ? [{ tipo: q.tipo as TipoCara, p, borde: an[0].length, t, ...(q.nombre ? { nombre: q.nombre } : {}) }] : [];
  });
  const m = { caras: malla, ...(archivo ? { origen: archivo } : {}) }, fs = techosDe(m), area = new Map(fs.map(f => [f.cara, f.area]));
  // «techo 1» es el más grande
  m.caras = [...malla].sort((a, b) => (area.get(b) ?? -1) - (area.get(a) ?? -1));
  const desvio = fs.reduce((d, f) => f.cara.p.reduce((e, p) => Math.max(e, Math.abs(p[2] - f.a * p[0] - f.b * p[1] - f.c) * Math.cos((f.tilt * Math.PI) / 180)), d), 0);
  const alero = fs.reduce((a, f) => f.cara.p.reduce((b, p) => Math.min(b, p[2]), a), Infinity);
  return {
    desvio, v: {
      ...VOL_TEMPLATES.modelo, x: r3(mx - cx), y: r3(my - cy), rot: 0, ancho: r3(Math.max(...xs) - Math.min(...xs)), fondo: r3(Math.max(...ys) - Math.min(...ys)),
      altoPiso: Math.max(0.1, r3(alero)), poly: cont.map(p => [r3(p[0] - mx), r3(p[1] - my)] as [number, number]), malla: { ...m },
    },
  };
}
/** Triangula una cara con huecos en su propio plano (sirve también para muros). */
function triangular(an: PuntoMalla[][]): [number, number, number][] {
  const n = normalDe(an[0]).map(Math.abs), k = n[2] >= n[0] && n[2] >= n[1] ? 2 : n[0] >= n[1] ? 0 : 1, [i, j] = [0, 1, 2].filter(x => x !== k);
  if (Math.hypot(...n) < 2e-4) return [];
  const pl = an.map(r => r.map(p => new Vector2(p[i], p[j])));
  return ShapeUtils.triangulateShape(pl[0], pl.slice(1)) as [number, number, number][];
}
/** Envolvente convexa en planta (cadena monótona). */
function envolvente(ps: P3[]): [number, number][] {
  const s = ps.map(p => [p[0], p[1]] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const media = (q: [number, number][]) => { const o: [number, number][] = []; for (const p of q) { while (o.length > 1 && (o[o.length - 1][0] - o[o.length - 2][0]) * (p[1] - o[o.length - 2][1]) - (o[o.length - 1][1] - o[o.length - 2][1]) * (p[0] - o[o.length - 2][0]) <= 0) o.pop(); o.push(p); } o.pop(); return o; };
  return [...media(s), ...media([...s].reverse())];
}
