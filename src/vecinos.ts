// Edificios vecinos desde la copia de Overture Maps que sirve la propia app (public/edificios, ver herramientas/edificios/generar.py).
// Solo se descargan el índice y la celda del lugar, al apretar «Traer vecinos»: la ubicación no sale a otros servicios.
import { insideBlock, obstacleOutline, toWorld, type Obstacle, type Volume } from './engine/project';

export const FUENTE_VECINOS = '© OpenStreetMap contributors, Overture Maps Foundation, Google, Microsoft (ODbL)';
/** Distancia desde la casa hasta la que se traen edificios (m). */
export const RADIO_VECINOS = 40;
/** Alto por piso cuando el mapa trae los pisos, y alto de partida cuando no trae nada (2 pisos, el estándar de la app). */
export const ALTO_PISO = 2.6, ALTO_SUPUESTO = 5.2;

/** Rectángulo de un edificio en metros desde el sitio (x Este, y Norte). */
export interface Edificio { x: number; y: number; ancho: number; largo: number; rot: number; irregular: boolean; pisos?: number; alto?: number }
type Pt = [number, number];
const R = Math.PI / 180, PASO = 0.25;
/** Metros por grado de latitud y longitud (elipsoide WGS84). */
const escala = (lat: number) => { const a = lat * R; return { la: 111132.92 - 559.82 * Math.cos(2 * a) + 1.175 * Math.cos(4 * a), lo: 111412.84 * Math.cos(a) - 93.5 * Math.cos(3 * a) }; };

/** Celda «nivel_iy_ix» del índice que contiene el punto; null si ahí no hay edificios. */
export function celdaDe(celdas: Set<string>, lat: number, lon: number): string | null {
  const y = Math.floor((lat + 90) * 20 + 1e-9), x = Math.floor((lon + 180) * 20 + 1e-9);
  for (let n = 3; n >= 0; n--) { const k = `${n}_${y >> (3 - n)}_${x >> (3 - n)}`; if (celdas.has(k)) return k; }
  return null;
}

/** Lee una celda (ya descomprimida) y devuelve sus edificios con el centro a menos de `radio` m del sitio. */
export function leerCelda(clave: string, buf: ArrayBuffer, lat: number, lon: number, radio: number): Edificio[] {
  const [nivel, iy, ix] = clave.split('_').map(Number), t = 0.4 / 2 ** nivel, la0 = iy * t - 90, lo0 = ix * t - 180;
  const b = new Uint8Array(buf), n = new DataView(buf).getUint32(0, true), kx = PASO / (111320 * Math.cos((la0 + t / 2) * R)), ky = PASO / 111000, m = escala(lat);
  let i = 4;
  const col = (dif = false) => {
    const o = new Float64Array(n); let a = 0;
    for (let k = 0; k < n; k++) {
      let v = 0, f = 1, c: number;
      do { if (i >= b.length) throw new Error('El archivo de edificios está incompleto'); c = b[i++]; v += (c & 127) * f; f *= 128; } while (c & 128);
      if (dif) { a += v % 2 ? -(v + 1) / 2 : v / 2; o[k] = a; } else o[k] = v;
    }
    return o;
  };
  const X = col(true), Y = col(true), A = col(), B = col(), G = col(), M = col(), out: Edificio[] = [];
  for (let k = 0; k < n; k++) {
    const x = (lo0 + X[k] * kx - lon) * m.lo, y = (la0 + Y[k] * ky - lat) * m.la;
    if (Math.hypot(x, y) > radio) continue;
    const tipo = (M[k] >> 2) & 3, val = Math.floor(M[k] / 16), rot = (180 - (G[k] * 180) / 128) % 180;
    out.push({ x, y, ancho: A[k] * PASO, largo: B[k] * PASO, rot, irregular: !!(M[k] & 2), ...(tipo === 1 ? { pisos: val } : tipo === 2 ? { alto: val / 10 } : {}) });
  }
  return out;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
export const comoObstaculo = (e: Edificio, id: string): Obstacle => ({
  id, tipo: 'edificio', x: r2(e.x), y: r2(e.y), ancho: r2(e.ancho), largo: r2(e.largo), rot: r2(e.rot), copa: 0,
  alto: e.alto ?? (e.pisos ? r2(e.pisos * ALTO_PISO) : ALTO_SUPUESTO),
  mapa: { alto: e.alto ? 'mapa' : e.pisos ? 'pisos' : 'supuesto', ...(e.irregular ? { irregular: true } : {}) }, porConfirmar: true,
});

const contorno = (v: Volume): Pt[] => (v.poly && v.poly.length > 2 ? v.poly : ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as Pt[]).map(([a, b]): Pt => [(a * v.ancho) / 2, (b * v.fondo) / 2]))
  .map(([a, b]) => { const w = toWorld(v, a, 0, -b); return [w[0], -w[2]]; });
function dentro(ps: Pt[], x: number, y: number) {
  let r = false;
  for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) { const [a, b] = ps[i], [c, d] = ps[j]; if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) r = !r; }
  return r;
}
const alSegmento = (p: Pt, a: Pt, b: Pt) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
/** Distancia entre dos contornos que no se cruzan (si se cruzan da un valor pequeño, no cero). */
const separacion = (A: Pt[], B: Pt[]) => Math.min(...[[A, B], [B, A]].flatMap(([P, Q]) => P.flatMap(p => Q.map((q, i) => alSegmento(p, q, Q[(i + 1) % Q.length])))));
/** Parte (0 a 1) del contorno `ps` que cae donde `cae` es verdadero, medida en una grilla. */
function parte(ps: Pt[], cae: (x: number, y: number) => boolean) {
  const xs = ps.map(p => p[0]), ys = ps.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), dx = Math.max(...xs) - x0, dy = Math.max(...ys) - y0, N = 24; let n = 0, k = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const x = x0 + (dx * (i + 0.5)) / N, y = y0 + (dy * (j + 0.5)) / N; if (dentro(ps, x, y)) { n++; if (cae(x, y)) k++; } }
  return n ? k / n : 0;
}

export interface Seleccion { nuevos: Obstacle[]; /** contornos que son la propia casa */ propios: number; /** vecinos que quedaron montados en parte sobre la casa */ encima: number }
/**
 * Elige los vecinos: a menos de RADIO_VECINOS de la casa (o del sitio si no hay casa), sin el contorno de la propia casa ni
 * los que ya están puestos. Es la casa si se superpone con ella en 30 % o más de cualquiera de los dos (los pareados se tocan
 * o se montan un poco por el error del mapa, y esos se conservan).
 */
export function elegirVecinos(es: Edificio[], volumes: Volume[], puestos: Obstacle[], id: () => string): Seleccion {
  const casa = volumes.map(v => ({ v, c: contorno(v) })), dist = new Map<Obstacle, number>(), ocupados = puestos.filter(o => o.tipo === 'edificio').map(o => obstacleOutline(o)!), out: Seleccion = { nuevos: [], propios: 0, encima: 0 };
  for (const e of es) {
    const o = comoObstaculo(e, id()), c = obstacleOutline(o)!;
    const d = casa.length ? Math.min(...casa.map(k => (dentro(c, k.v.x, k.v.y) ? 0 : separacion(k.c, c)))) : dentro(c, 0, 0) ? 0 : separacion([[0, 0]], c);
    if (d > RADIO_VECINOS) continue;
    const enCasa = parte(c, (x, y) => casa.some(k => insideBlock(k.v, x, y)));
    if (casa.length ? enCasa >= 0.3 || casa.some(k => parte(k.c, (x, y) => dentro(c, x, y)) >= 0.3) : dentro(c, 0, 0)) { out.propios++; continue; }
    if (ocupados.some(q => parte(c, (x, y) => dentro(q, x, y)) >= 0.3 || parte(q, (x, y) => dentro(c, x, y)) >= 0.3)) continue;
    if (enCasa > 0) out.encima++;
    out.nuevos.push(o); dist.set(o, d);
  }
  out.nuevos.sort((a, b) => dist.get(a)! - dist.get(b)!); // del más cercano al más lejano: son los que más importa revisar
  return out;
}

/** Con menos de 4 decimales (unos 10 m) el punto es el de una ciudad o una comuna, no el de la casa. */
export const sitioExacto = (lat: number, lon: number) => [lat, lon].some(v => Math.abs(v * 1000 - Math.round(v * 1000)) > 1e-6);

let indice: Promise<Set<string>> | null = null;
async function bajar(archivo: string) {
  const r = await fetch(`${import.meta.env.BASE_URL}edificios/${archivo}`).catch(() => null);
  // un archivo que falta puede volver como la página de la app con respuesta 200
  if (!r?.ok || r.headers.get('content-type')?.includes('text/html')) throw new Error('No se pudieron descargar los edificios. Revisa la conexión e inténtalo de nuevo.');
  return r;
}
export async function descargarEdificios(lat: number, lon: number, radio: number): Promise<Edificio[]> {
  indice ??= bajar('indice.json').then(async r => new Set(((await r.json()) as { celdas: string[] }).celdas));
  let celdas: Set<string>; try { celdas = await indice; } catch (e) { indice = null; throw e; }
  const m = escala(lat), claves = new Set<string>();
  for (const dy of [-radio, 0, radio]) for (const dx of [-radio, 0, radio]) { const k = celdaDe(celdas, lat + dy / m.la, lon + dx / m.lo); if (k) claves.add(k); }
  return (await Promise.all([...claves].map(async k => {
    const r = await bajar(`${k}.bin`), buf = await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    return leerCelda(k, buf, lat, lon, radio);
  }))).flat();
}
