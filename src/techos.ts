// Modelo 3D de una casa con techos de cualquier forma, en el formato «modelo-casa» que entrega Claude (el prompt está en modelo3d/).
import { ShapeUtils, Vector2 } from 'three';
import { normalDe, techosDe, type CaraMalla, type PuntoMalla, type TipoCara } from './engine/malla';
import { VOL_TEMPLATES, type Volume } from './engine/project';

type P3 = [number, number, number];
/** Cara leída del archivo: anillos (el primero es el contorno; los demás, huecos) en metros, X Este, Y Norte, Z arriba. */
interface Cara { tipo: TipoCara | 'suelo'; anillos: P3[][]; nombre?: string; supuesto?: boolean }
interface Casa { nombre?: string; caras: Cara[] }
export interface ModeloLeido {
  volumenes: Omit<Volume, 'id'>[];
  /** lo que el usuario debe saber del archivo */
  avisos: string[];
}
const MAX_CARAS = 3000;
const esObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** Lee el archivo y deja la casa centrada en el origen. Lanza un error con un texto para el usuario. */
export function leerModelo(texto: string, archivo = ''): ModeloLeido {
  const doc = abrir(texto), casa = propio(doc), techos = casa.caras.filter(q => q.tipo === 'techo'), avisos: string[] = [];
  if (!techos.length) throw new Error('El archivo no trae techos.');
  if (casa.caras.length > MAX_CARAS) throw new Error('El modelo tiene demasiadas caras: pídele a Claude una cara por cada techo, no la malla de las fotos.');
  const xy = casa.caras.flatMap(q => q.anillos[0]), mid = (i: 0 | 1) => { let a = Infinity, b = -Infinity; for (const p of xy) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); } return (a + b) / 2; };
  const { v, desvio } = volumen(casa, mid(0), mid(1), archivo);
  if (!v.malla?.caras.some(c => c.tipo === 'techo')) throw new Error('Los techos del archivo no forman ninguna superficie.');
  if (desvio > 0.05) avisos.push(`Hay techos que no son planos: algún vértice se aparta ${(desvio * 100).toFixed(0)} cm`);
  if (typeof doc.escala === 'string' && /provisional/i.test(doc.escala)) avisos.push('La escala es provisional: confírmala con una medida real de la casa');
  const sup = techos.filter(q => q.supuesto).length;
  if (sup) avisos.push(`${sup} de ${techos.length} techos son supuestos, no medidos en las fotos`);
  return { volumenes: [{ ...v, nombre: casa.nombre?.trim() || 'Casa 3D' }], avisos };
}
function abrir(texto: string): Record<string, unknown> {
  let d: unknown;
  try { d = JSON.parse(texto.replace(/^\uFEFF/, '').trim()); } catch { throw new Error('El archivo no se puede leer: tiene que ser el casa.json que entrega Claude.'); }
  if (!esObj(d) || d.formato !== 'modelo-casa') throw new Error('El archivo no es un modelo de casa: tiene que ser el casa.json que entrega Claude.');
  return d;
}
const punto = (p: unknown): P3 => {
  if (!Array.isArray(p) || p.length < 3 || !p.slice(0, 3).every(v => typeof v === 'number' && Number.isFinite(v))) throw new Error('El modelo trae un vértice sin coordenadas válidas.');
  return [p[0], p[1], p[2]] as P3;
};
/** { formato: 'modelo-casa', nombre?, escala?, caras: [{ tipo: 'techo' | 'muro' | 'otro' | 'suelo', nombre?, origen?: 'medido' | 'supuesto', p: [[este, norte, alto], …], huecos?: [contornos] }] } */
function propio(d: Record<string, unknown>): Casa {
  const cs = Array.isArray(d.caras) ? d.caras.filter(esObj) : [];
  return {
    nombre: typeof d.nombre === 'string' ? d.nombre : undefined,
    caras: cs.map(c => ({
      tipo: (['techo', 'muro', 'otro', 'suelo'] as const).find(t => t === c.tipo) ?? 'otro', nombre: typeof c.nombre === 'string' ? c.nombre : undefined, supuesto: c.origen === 'supuesto',
      anillos: [c.p, ...(Array.isArray(c.huecos) ? c.huecos : [])].map(r => (Array.isArray(r) ? r : []).map(punto)),
    })),
  };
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
