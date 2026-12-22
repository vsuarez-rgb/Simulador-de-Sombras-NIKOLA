// Lector de planos FV de Nikola (PDF vectorial de AutoCAD) con pdf.js: módulos, vistas, norte, fotos y strings.
// Geometría de hoja en puntos (y hacia abajo); interpretar() la pasa a metros: X Este, Y Norte.
// Lo que el plano no trae queda en null: nunca se inventa.
// Usa el formato interno de constructPath de pdfjs-dist 6.5.438 (versión fija en package.json).
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

export type P2 = [number, number];
type Mat = number[];
export interface MedidaModulo { largo: number; ancho: number }
interface Trazo { capa: string; p: P2[]; cerrado: boolean; curva: boolean }
/** Módulo dibujado: 4 vértices, centro, lado mayor (L) y menor (A) en puntos, eje del lado mayor y etiqueta de string. */
export interface Quad { p: P2[]; c: P2; L: number; A: number; ejeL: [P2, P2]; str: string | null }
export interface Caja { x0: number; y0: number; x1: number; y1: number }
export interface Norte { c: P2; ang: number }
export interface Hoja { hoja: number; w: number; h: number; quads: Quad[]; fotos: Caja[]; norte: Norte | null }
export interface TextoPlano { hoja: number; texto: string; c: P2 }
export interface Lectura { hojas: Hoja[]; textos: TextoPlano[]; /** capas con rectángulos del tamaño de un módulo (para elegir otra si la habitual no está) */ capas: { nombre: string; n: number }[]; conCapas: boolean }

const D2R = Math.PI / 180;
const mulM = (a: Mat, b: Mat): Mat => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const ap = (m: Mat, x: number, y: number): P2 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const centro = (q: P2[]): P2 => [q.reduce((s, p) => s + p[0], 0) / q.length, q.reduce((s, p) => s + p[1], 0) / q.length];
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
export const mod = (a: number, n: number) => ((a % n) + n) % n;
/** Diferencia entre dos ejes (sin sentido), 0–90°. */
export const difEje = (a: number, b: number) => { const d = mod(a - b, 180); return Math.min(d, 180 - d); };

export const CAPA_PANELES = /PANEL\s*FOTOV/i;

/** Recorre las operaciones de la página y entrega cada subtrazo con su capa, y las cajas de las imágenes. */
async function vectores(page: PDFPageProxy, OPS: Record<string, number>, ocg: Map<string, string>) {
  const ol = await page.getOperatorList();
  let ctm: Mat = [...page.getViewport({ scale: 1 }).transform];
  const st: Mat[] = [], capa: (string | null)[] = [], trazos: Trazo[] = [], fotos: Caja[] = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const f = ol.fnArray[i], a = ol.argsArray[i];
    if (f === OPS.save) st.push(ctm);
    else if (f === OPS.restore) ctm = st.pop() ?? ctm;
    else if (f === OPS.transform) ctm = mulM(ctm, a);
    else if (f === OPS.beginMarkedContentProps) capa.push(a[0] === 'OC' ? ocg.get(a[1]?.id) ?? '' : null);
    else if (f === OPS.beginMarkedContent) capa.push(null);
    else if (f === OPS.endMarkedContent) capa.pop();
    else if (f === OPS.paintImageXObject) {
      const c = ([[0, 0], [1, 0], [1, 1], [0, 1]] as P2[]).map(([x, y]) => ap(ctm, x, y)), xs = c.map(p => p[0]), ys = c.map(p => p[1]);
      fotos.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
    } else if (f === OPS.constructPath) {
      const d = a[1]?.[0] as ArrayLike<number> | undefined; if (!d) continue;
      let layer = ''; for (let k = capa.length - 1; k >= 0; k--) if (capa[k] != null) { layer = capa[k]!; break; }
      let cur: Trazo | null = null;
      const fin = () => { if (cur && cur.p.length > 1) trazos.push(cur); cur = null; };
      for (let k = 0; k < d.length;) {
        const o = d[k++], c = cur as Trazo | null;
        if (o === 0) { fin(); cur = { capa: layer, p: [ap(ctm, d[k], d[k + 1])], cerrado: false, curva: false }; k += 2; }
        else if (o === 1) { c?.p.push(ap(ctm, d[k], d[k + 1])); k += 2; }
        else if (o === 2) { if (c) { c.curva = true; c.p.push(ap(ctm, d[k + 4], d[k + 5])); } k += 6; }
        else if (o === 3) { if (c) { c.curva = true; c.p.push(ap(ctm, d[k + 2], d[k + 3])); } k += 4; }
        else if (o === 4) { if (c) c.cerrado = true; }
        else throw new Error('Operador de trazo desconocido: revisar la versión de pdf.js');
      }
      fin();
    }
  }
  return { trazos, fotos };
}

/** Rectángulo (4 vértices, ángulos rectos, lado menor ≥ 6 pt) o null. */
function rect(t: Trazo): Quad | null {
  if (t.curva) return null;
  let p = t.p;
  if (p.length === 5 && dist(p[0], p[4]) < 0.3) p = p.slice(0, 4); else if (!(p.length === 4 && t.cerrado)) return null;
  const a = dist(p[0], p[1]), b = dist(p[1], p[2]); if (Math.min(a, b) < 6) return null;
  if (Math.abs(a - dist(p[2], p[3])) > 0.03 * a || Math.abs(b - dist(p[3], p[0])) > 0.03 * b) return null;
  const dot = ((p[1][0] - p[0][0]) * (p[2][0] - p[1][0]) + (p[1][1] - p[0][1]) * (p[2][1] - p[1][1])) / (a * b);
  return Math.abs(dot) < 0.03 ? { p, c: centro(p), L: Math.max(a, b), A: Math.min(a, b), ejeL: a >= b ? [p[0], p[1]] : [p[1], p[2]], str: null } : null;
}

/**
 * Norte: el bloque «rosa de los vientos» (capa NORTE). Las dos líneas más largas de su sombreado parten del centro
 * a 45° de los ejes; de los cuatro ejes, el norte es el brazo más largo (≈ 2 veces los demás).
 * Devuelve el giro horario del norte desde «arriba» de la hoja, o null si no se reconoce (lo fija el usuario).
 */
function leerNorte(trazos: Trazo[]): Norte | null {
  const ts = trazos.filter(t => /norte/i.test(t.capa) && !t.curva); if (ts.length < 20) return null;
  const segs = ts.flatMap(t => t.p.slice(1).map((q, i) => ({ a: t.p[i], b: q, l: dist(t.p[i], q) }))).sort((x, y) => y.l - x.l).slice(0, 60);
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j]; if (Math.abs(s.l - t.l) > 0.02 * s.l) continue;
    const par = [[s.a, s.b, t.a, t.b], [s.a, s.b, t.b, t.a], [s.b, s.a, t.a, t.b], [s.b, s.a, t.b, t.a]].find(x => dist(x[0], x[2]) < 0.01 * s.l + 0.1); if (!par) continue;
    const c = par[0], e = par[1], e2 = par[3]; if (dist(e, e2) < 1.98 * s.l) continue; // colineales y opuestas
    const d0 = Math.atan2(e[0] - c[0], -(e[1] - c[1])) / D2R, P = ts.flatMap(x => x.p).filter(p => dist(p, c) < 5 * s.l);
    const ejes = [45, 135, 225, 315].map(k => {
      const an = mod(d0 + k, 360);
      return { ang: an > 180 ? an - 360 : an, r: Math.max(0, ...P.filter(p => Math.abs(mod(Math.atan2(p[0] - c[0], -(p[1] - c[1])) / D2R - an + 180, 360) - 180) < 2.5).map(p => dist(p, c))) };
    }).sort((x, y) => y.r - x.r);
    if (ejes[0].r > 1.4 * ejes[1].r && ejes[1].r > 0) return { c, ang: ejes[0].ang };
  }
  return null;
}

/** Agrupa por cercanía (unión simple). */
function grupos<T>(xs: T[], cerca: (a: T, b: T) => boolean): T[][] {
  const g = xs.map((_, i) => i), f = (i: number): number => (g[i] === i ? i : (g[i] = f(g[i])));
  xs.forEach((a, i) => { for (let j = i + 1; j < xs.length; j++) if (cerca(a, xs[j])) g[f(i)] = f(j); });
  const o = new Map<number, T[]>(); xs.forEach((x, i) => { const k = f(i); o.set(k, [...(o.get(k) ?? []), x]); }); return [...o.values()];
}

/**
 * Etiqueta de string dibujada dentro del módulo con letra de trazos («1.1», «2.1», «3.1»): se reconoce el primer
 * dígito por el número de vértices de sus trazos (fuente de los planos de Nikola). Otra forma queda en null.
 */
function etiquetaTrazos(q: Quad, trazos: Trazo[]): string | null {
  const n = trazos.filter(t => !t.curva && t.p.every(p => dist(p, q.c) < 0.25 * q.A)).map(t => t.p.length);
  if (n.length < 6) return null;
  if (n.includes(21) && n.includes(15)) return '3.1';
  if (n.includes(20)) return '2.1';
  return Math.max(...n) <= 5 && n.length <= 8 ? '1.1' : null;
}

export async function leerHojas(doc: PDFDocumentProxy, OPS: Record<string, number>, onProgress?: (pag: number, de: number) => void, capa: RegExp | string = CAPA_PANELES): Promise<Lectura> {
  const ocg = new Map<string, string>();
  const oc = await doc.getOptionalContentConfig() as unknown as Iterable<[string, { name: string }]>;
  for (const [id, g] of oc) ocg.set(id, g.name);
  const esCapa = (n: string) => (typeof capa === 'string' ? n === capa : capa.test(n));
  const out: Lectura = { hojas: [], textos: [], capas: [], conCapas: ocg.size > 0 }, cuenta = new Map<string, number>();
  for (let n = 1; n <= doc.numPages; n++) {
    onProgress?.(n, doc.numPages);
    const page = await doc.getPage(n), vp = page.getViewport({ scale: 1 });
    for (const an of await page.getAnnotations()) if (/SHX/.test(an.titleObj?.str ?? '')) {
      const r = an.rect as number[];
      out.textos.push({ hoja: n, texto: an.contentsObj?.str ?? '', c: ap(vp.transform, (r[0] + r[2]) / 2, (r[1] + r[3]) / 2) });
    }
    const { trazos, fotos } = await vectores(page, OPS, ocg);
    const enCapa: Trazo[] = [], quads0: Quad[] = [];
    for (const t of trazos) {
      const r = rect(t); if (r && r.A > 12 && r.L / r.A < 3) cuenta.set(t.capa, (cuenta.get(t.capa) ?? 0) + 1);
      if (esCapa(t.capa)) { enCapa.push(t); if (r) quads0.push(r); }
    }
    // cada módulo son dos rectángulos concéntricos (marco y vidrio): queda el exterior
    const quads = quads0.filter(q => !quads0.some(o => o !== q && o.L > q.L * 1.005 && dist(o.c, q.c) < 0.15 * q.A));
    page.cleanup();
    if (!quads.length) continue;
    for (const q of quads) q.str = out.textos.find(t => t.hoja === n && /^\d+\.\d+$/.test(t.texto.trim()) && dist(t.c, q.c) < 0.35 * q.A)?.texto.trim() ?? etiquetaTrazos(q, enCapa);
    out.hojas.push({ hoja: n, w: vp.width, h: vp.height, quads, fotos, norte: leerNorte(trazos) });
  }
  out.capas = [...cuenta].map(([nombre, n]) => ({ nombre, n })).filter(c => c.nombre).sort((a, b) => b.n - a.n);
  return out;
}

/** Vistas de una hoja: la misma planta puede repetirse a otra escala o girada, así que se separan por tamaño y cercanía. */
export function vistasDe(quads: Quad[], m: MedidaModulo): Quad[][] {
  const esc = (q: Quad) => Math.max(q.L / m.largo, q.A / m.ancho);
  return grupos(quads, (a, b) => Math.abs(esc(a) - esc(b)) < 0.05 * esc(a) && dist(a.c, b.c) < 12 * Math.max(a.L, b.L));
}
/** Vista que se usa: la más cercana a la rosa de los vientos (otra puede estar girada). Sin rosa, la de mayor escala. */
export function elegirVista(h: Pick<Hoja, 'quads' | 'norte'>, m: MedidaModulo): Quad[] {
  const n = h.norte, c = (v: Quad[]) => centro(v.map(q => q.c)), L = (v: Quad[]) => med(v.map(q => q.L));
  return vistasDe(h.quads, m).reduce((a, b) => ((n ? dist(c(b), n.c) < dist(c(a), n.c) : L(b) > L(a)) ? b : a));
}

/** Módulo en metros: centro, azimut del lado largo (0–180) y esquinas. */
export interface ModuloLeido { c: P2; azL: number; cL: number; cA: number; pxm: number; esq: P2[]; str: string | null }
/**
 * Conjunto de módulos vecinos con la misma orientación. `tilt`: inclinación por acortamiento del dibujo (null = no
 * indicada, NO significa techo plano). `eje`: azimut del eje de la pendiente, sin sentido (null si no hay acortamiento).
 */
export interface Conjunto { modulos: ModuloLeido[]; tilt: number | null; eje: number | null; azLargo: number; pxm: number }
export interface Planta { pxm: number; c0: P2; norte: number; conjuntos: Conjunto[] }

/** Punto de hoja (pt) → metros, X Este / Y Norte, con origen en el centro de los módulos. */
export function aMetros(pl: Pick<Planta, 'pxm' | 'c0' | 'norte'>, p: P2): P2 {
  const N = pl.norte * D2R, dx = (p[0] - pl.c0[0]) / pl.pxm, dy = -(p[1] - pl.c0[1]) / pl.pxm;
  return [dx * Math.cos(N) - dy * Math.sin(N), dx * Math.sin(N) + dy * Math.cos(N)];
}

/** Escala por la medida real del módulo, inclinación por acortamiento y azimut con el norte. */
export function interpretar(vista: Quad[], norte: number, m: MedidaModulo): Planta {
  // el lado que no se acorta da la escala: la mayor entre largo/largoReal y ancho/anchoReal
  const esc = (q: Quad) => Math.max(q.L / m.largo, q.A / m.ancho), pxm = med(vista.map(esc));
  const pl = { pxm, c0: centro(vista.map(q => q.c)), norte };
  const ms = vista.map((q): ModuloLeido => {
    const a = aMetros(pl, q.ejeL[0]), b = aMetros(pl, q.ejeL[1]);
    return { c: aMetros(pl, q.c), azL: mod(Math.atan2(b[0] - a[0], b[1] - a[1]) / D2R, 180), cL: q.L / pxm / m.largo, cA: q.A / pxm / m.ancho, pxm: esc(q), esq: q.p.map(p => aMetros(pl, p)), str: q.str };
  });
  const k = (x: ModuloLeido) => Math.min(x.cL, x.cA) / Math.max(x.cL, x.cA);
  const vecinos = grupos(ms, (a, b) => { const d = difEje(a.azL, b.azL); return Math.min(d, 90 - d) < 3 && Math.abs(k(a) - k(b)) < 0.012 && dist(a.c, b.c) < 1.35 * m.largo; });
  const conjuntos = vecinos.flatMap(g => {
    const v = g.filter(x => difEje(x.azL, g[0].azL) < 45), h = g.filter(x => difEje(x.azL, g[0].azL) >= 45);
    return [v, h].filter(x => x.length);
  }).map((g): Conjunto => {
    const cosT = med(g.map(k)), acorta = cosT < 0.985, m0 = g[g.map(k).indexOf(cosT)];
    return { modulos: g, tilt: acorta ? Math.acos(Math.min(1, cosT)) / D2R : null, eje: acorta ? mod(m0.cL < m0.cA ? m0.azL : m0.azL + 90, 180) : null, azLargo: m0.azL, pxm: med(g.map(x => x.pxm)) };
  }).sort((a, b) => b.modulos.length - a.modulos.length);
  return { ...pl, conjuntos };
}

/** Recorte de la foto que contiene la vista: une las imágenes contiguas (AutoCAD las parte en franjas). Sin foto, la vista con margen. */
export function recorteFoto(h: Hoja, vista: Quad[]): { caja: Caja; foto: boolean } {
  const [cx, cy] = centro(vista.map(q => q.c)), fs = h.fotos.filter(f => f.x1 - f.x0 > 20 && f.y1 - f.y0 > 20);
  let c = fs.find(f => cx >= f.x0 && cx <= f.x1 && cy >= f.y0 && cy <= f.y1);
  const foto = !!c;
  if (c) {
    const igual = (a: number, b: number) => Math.abs(a - b) < 3;
    for (let crece = true; crece;) {
      crece = false;
      for (const f of fs) {
        const enX = igual(f.x0, c.x0) && igual(f.x1, c.x1) && (igual(f.y0, c.y1) || igual(f.y1, c.y0));
        const enY = igual(f.y0, c.y0) && igual(f.y1, c.y1) && (igual(f.x0, c.x1) || igual(f.x1, c.x0));
        if (!enX && !enY) continue;
        c = { x0: Math.min(c.x0, f.x0), x1: Math.max(c.x1, f.x1), y0: Math.min(c.y0, f.y0), y1: Math.max(c.y1, f.y1) }; crece = true;
      }
    }
  } else {
    const ps = vista.flatMap(q => q.p), g = 3 * med(vista.map(q => q.L));
    c = { x0: Math.min(...ps.map(p => p[0])) - g, x1: Math.max(...ps.map(p => p[0])) + g, y0: Math.min(...ps.map(p => p[1])) - g, y1: Math.max(...ps.map(p => p[1])) + g };
  }
  return { caja: { x0: Math.max(0, c.x0), y0: Math.max(0, c.y0), x1: Math.min(h.w, c.x1), y1: Math.min(h.h, c.y1) }, foto };
}
