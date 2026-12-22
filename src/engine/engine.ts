// Motor de cálculo de sombras. Sin dependencias: se usa en el hilo principal y en el Web Worker.
// Coordenadas: x = Este, y = arriba, z = Sur (Norte = -z). Azimut: 0 = Norte, 90 = Este (sentido horario).
export type V3 = [number, number, number];
export const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export interface Table { id: number; field: number; P: V3; u: V3; v: V3; n: V3; W: number; L: number }
export interface Module { id: string; key: string; field: number; table: number; a0: number; b0: number; mw: number; ml: number; nu: number; nv: number; portrait: boolean;
  /** módulo half-cut: las celdas de la grilla son medias celdas y cada grupo tiene mitad A y B sobre el eje largo */
  half?: boolean }
export interface Box { type: 'box'; c: V3; h: V3; ex: V3; ez: V3; rot: number; kind: string }
export interface Sph { type: 'sph'; c: V3; r: number; kind: string;
  /** copa de árbol: fracción de la luz que la atraviesa cada mes (12 valores 0..1, enero primero); sin ella es opaca */
  trans?: number[] }
export interface Cyl { type: 'cyl'; c: [number, number]; r: number; y0: number; y1: number; kind: string }
export interface Tri { type: 'tri'; a: V3; e1: V3; e2: V3; kind: string; min: V3; max: V3 }
/** Segmento cilíndrico entre a y b (cables): radio r, sin tapas. */
export interface Seg { type: 'seg'; a: V3; b: V3; r: number; kind: string }
export type Prim = Box | Sph | Cyl | Tri | Seg;
/** Difusa bloqueada por módulo (fracción): un valor, o 12 (enero primero) si lo tapa una copa que deja pasar luz según el mes. */
export type Difusa = (number | number[])[];
/** Difusa bloqueada de un módulo en un mes (1–12). */
export const difusaMes = (f: Difusa, mi: number, mes: number) => { const x = f[mi] ?? 0; return typeof x === 'number' ? x : x[mes - 1]; };
export interface Layout { tables: Table[]; modules: Module[]; prims: Prim[] }

export function boxPrim(c: V3, h: V3, rotDeg: number, kind: string): Box {
  const r = rotDeg * D2R;
  return { type: 'box', c, h, ex: [Math.cos(r), 0, Math.sin(r)], ez: [-Math.sin(r), 0, Math.cos(r)], rot: rotDeg, kind };
}
export function triPrim(a: V3, b: V3, c: V3, kind: string): Tri {
  const min: V3 = [0, 1, 2].map(i => Math.min(a[i], b[i], c[i])) as V3;
  const max: V3 = [0, 1, 2].map(i => Math.max(a[i], b[i], c[i])) as V3;
  return { type: 'tri', a, e1: sub(b, a), e2: sub(c, a), kind, min, max };
}

// ---------- Sol ----------
export function dayOfYear(y: number, m: number, d: number) {
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 864e5) + 1;
}
/** Posición solar NOAA (frente a pvlib: 0,3° de error medio, 0,46° como máximo). hourLocal en horas decimales; tz = offset UTC (ej. -3). */
export function sunPosition(lat: number, lon: number, tz: number, y: number, m: number, d: number, hourLocal: number) {
  const doy = dayOfYear(y, m, d);
  const g = 2 * Math.PI / 365 * (doy - 1 + (hourLocal - tz - 12) / 24);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const tst = hourLocal * 60 + eqt + 4 * lon - 60 * tz;
  const ha = (tst / 4 - 180) * D2R, la = lat * D2R;
  const cz = Math.max(-1, Math.min(1, Math.sin(la) * Math.sin(decl) + Math.cos(la) * Math.cos(decl) * Math.cos(ha)));
  let el = 90 - Math.acos(cz) * R2D;
  if (el > -0.575) el += 1.02 / Math.tan((el + 10.3 / (el + 5.11)) * D2R) / 60; // refracción
  const az = ((Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(decl) * Math.cos(la)) + Math.PI) * R2D + 360) % 360;
  return { el, az };
}
export function sunVector(el: number, az: number): V3 {
  const e = el * D2R, a = az * D2R;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}
export interface Irr { dni: number; ghi: number; dhi: number }
/** Cielo despejado: DNI Meinel, GHI Haurwitz, DHI por diferencia. */
export function clearSky(el: number): Irr {
  if (el <= 0) return { dni: 0, ghi: 0, dhi: 0 };
  const zen = 90 - el, cz = Math.cos(zen * D2R);
  const am = 1 / (cz + 0.50572 * Math.pow(96.07995 - zen, -1.6364));
  const dni = 1353 * Math.pow(0.7, Math.pow(am, 0.678));
  const ghi = 1098 * cz * Math.exp(-0.057 / cz);
  return { dni, ghi, dhi: Math.max(0, ghi - dni * cz) };
}

// ---------- Intersecciones (rayo semi-infinito hacia el sol) ----------
const EPS = 1e-6;
function hitBox(p: V3, s: V3, b: Box) {
  // sin asignaciones de memoria: es el bucle más interno del trazado
  const dx = p[0] - b.c[0], dy = p[1] - b.c[1], dz = p[2] - b.c[2], ex = b.ex, ez = b.ez, h = b.h;
  let t0 = EPS, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    const o = i === 0 ? dx * ex[0] + dy * ex[1] + dz * ex[2] : i === 1 ? dy : dx * ez[0] + dy * ez[1] + dz * ez[2];
    const r = i === 0 ? s[0] * ex[0] + s[1] * ex[1] + s[2] * ex[2] : i === 1 ? s[1] : s[0] * ez[0] + s[1] * ez[1] + s[2] * ez[2];
    if (Math.abs(r) < 1e-12) { if (Math.abs(o) > h[i]) return false; continue; }
    let ta = (-h[i] - o) / r, tb = (h[i] - o) / r;
    if (ta > tb) { const x = ta; ta = tb; tb = x; }
    if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
    if (t0 > t1) return false;
  }
  return true;
}
function hitSph(p: V3, s: V3, c: Sph) {
  const ox = p[0] - c.c[0], oy = p[1] - c.c[1], oz = p[2] - c.c[2];
  const b = ox * s[0] + oy * s[1] + oz * s[2], disc = b * b - (ox * ox + oy * oy + oz * oz - c.r * c.r);
  return disc >= 0 && -b + Math.sqrt(disc) > EPS;
}
/** Rayo contra un cilindro finito de eje a→b (sin tapas: los cables son delgados). */
function hitSeg(p: V3, s: V3, c: Seg) {
  const dx = c.b[0] - c.a[0], dy = c.b[1] - c.a[1], dz = c.b[2] - c.a[2], L = Math.hypot(dx, dy, dz);
  if (L < 1e-9) return false;
  const wx = dx / L, wy = dy / L, wz = dz / L, mx = p[0] - c.a[0], my = p[1] - c.a[1], mz = p[2] - c.a[2];
  const mw = mx * wx + my * wy + mz * wz, sw = s[0] * wx + s[1] * wy + s[2] * wz;
  const px = mx - mw * wx, py = my - mw * wy, pz = mz - mw * wz, qx = s[0] - sw * wx, qy = s[1] - sw * wy, qz = s[2] - sw * wz;
  const A = qx * qx + qy * qy + qz * qz, B = 2 * (px * qx + py * qy + pz * qz), C = px * px + py * py + pz * pz - c.r * c.r;
  let t0: number, t1: number;
  if (A < 1e-12) { if (C > 0) return false; t0 = -Infinity; t1 = Infinity; }
  else { const disc = B * B - 4 * A * C; if (disc < 0) return false; const sq = Math.sqrt(disc); t0 = (-B - sq) / (2 * A); t1 = (-B + sq) / (2 * A); }
  // tramo del rayo cuya proyección cae dentro del segmento
  if (Math.abs(sw) < 1e-12) { if (mw < 0 || mw > L) return false; }
  else { let ta = -mw / sw, tb = (L - mw) / sw; if (ta > tb) { const x = ta; ta = tb; tb = x; } t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); }
  return Math.max(t0, EPS) <= t1;
}
function hitCyl(p: V3, s: V3, c: Cyl) {
  const ox = p[0] - c.c[0], oz = p[2] - c.c[1], a = s[0] * s[0] + s[2] * s[2];
  let t0: number, t1: number;
  if (a < 1e-12) { if (ox * ox + oz * oz > c.r * c.r) return false; t0 = -Infinity; t1 = Infinity; }
  else {
    const b = ox * s[0] + oz * s[2], disc = b * b - a * (ox * ox + oz * oz - c.r * c.r);
    if (disc < 0) return false;
    const sq = Math.sqrt(disc); t0 = (-b - sq) / a; t1 = (-b + sq) / a;
  }
  if (s[1] > 1e-12) { t0 = Math.max(t0, (c.y0 - p[1]) / s[1]); t1 = Math.min(t1, (c.y1 - p[1]) / s[1]); }
  else if (p[1] < c.y0 || p[1] > c.y1) return false;
  return Math.max(t0, EPS) <= t1;
}
function hitTri(p: V3, s: V3, t: Tri) {
  // descarte rápido: el rayo sube y el triángulo está completamente bajo el punto
  if (s[1] > 0 && t.max[1] < p[1]) return false;
  const e1 = t.e1, e2 = t.e2;
  const px = s[1] * e2[2] - s[2] * e2[1], py = s[2] * e2[0] - s[0] * e2[2], pz = s[0] * e2[1] - s[1] * e2[0];
  const det = e1[0] * px + e1[1] * py + e1[2] * pz;
  if (Math.abs(det) < 1e-12) return false;
  const inv = 1 / det, tx = p[0] - t.a[0], ty = p[1] - t.a[1], tz = p[2] - t.a[2];
  const uu = (tx * px + ty * py + tz * pz) * inv;
  if (uu < 0 || uu > 1) return false;
  const qx = ty * e1[2] - tz * e1[1], qy = tz * e1[0] - tx * e1[2], qz = tx * e1[1] - ty * e1[0];
  const vv = (s[0] * qx + s[1] * qy + s[2] * qz) * inv;
  if (vv < 0 || uu + vv > 1) return false;
  return (e2[0] * qx + e2[1] * qy + e2[2] * qz) * inv > EPS;
}
function hitTable(p: V3, s: V3, t: Table) {
  const n = t.n, den = s[0] * n[0] + s[1] * n[1] + s[2] * n[2];
  if (Math.abs(den) < 1e-12) return false;
  const tt = ((t.P[0] - p[0]) * n[0] + (t.P[1] - p[1]) * n[1] + (t.P[2] - p[2]) * n[2]) / den;
  if (tt <= EPS) return false;
  const qx = p[0] + s[0] * tt - t.P[0], qy = p[1] + s[1] * tt - t.P[1], qz = p[2] + s[2] * tt - t.P[2];
  const a = qx * t.u[0] + qy * t.u[1] + qz * t.u[2], b = qx * t.v[0] + qy * t.v[1] + qz * t.v[2];
  return a >= 0 && a <= t.W && b >= 0 && b <= t.L;
}
/** true si algo se cruza con el rayo; una copa que deja pasar luz también cuenta. */
export function occluded(p: V3, s: V3, lay: Layout, ownTable: number) {
  return occludedBy(p, s, lay.tables, lay.prims, ownTable);
}
/** Con `copas`, las copas que dejan pasar luz no detienen el rayo: se agregan ahí y el resultado solo dice si lo corta algo opaco. */
function occludedBy(p: V3, s: V3, tables: Table[], prims: Prim[], ownTable: number, copas?: number[][]) {
  for (const t of tables) if (t.id !== ownTable && hitTable(p, s, t)) return true;
  for (const pr of prims) {
    if (pr.type === 'tri' ? hitTri(p, s, pr) : pr.type === 'box' ? hitBox(p, s, pr) : pr.type === 'sph' ? hitSph(p, s, pr) : pr.type === 'seg' ? hitSeg(p, s, pr) : hitCyl(p, s, pr)) {
      if (copas && pr.type === 'sph' && pr.trans) copas.push(pr.trans); else return true;
    }
  }
  return false;
}
/** Fracción de luz que atraviesa todas las copas del rayo en un mes (1–12); cada copa se cuenta una vez, sin importar el espesor. */
const pasaCopas = (copas: number[][], mes: number) => copas.reduce((q, t) => q * t[mes - 1], 1);

// ---------- Descarte exacto de obstáculos ----------
// Cada obstáculo se aproxima por un poliedro convexo que lo contiene (triángulo, caja, cubo de la esfera,
// prisma del cilindro, rectángulo de la mesa). Su "sombra" sobre el plano del módulo, en la dirección del sol,
// está contenida en la caja 2D de la proyección de sus vértices (recortados al lado del sol). Solo las celdas
// que tocan esa caja necesitan rayos contra ese obstáculo: el resultado es idéntico al de probarlo todo.
function hullVerts(p: Prim): V3[] {
  switch (p.type) {
    case 'tri': return [p.a, add(p.a, p.e1), add(p.a, p.e2)];
    case 'box': {
      const out: V3[] = [];
      for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [-1, 1])
        out.push(add(add(add(p.c, mul(p.ex, i * p.h[0])), [0, j * p.h[1], 0]), mul(p.ez, k * p.h[2])));
      return out;
    }
    case 'sph': { const out: V3[] = []; for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [-1, 1]) out.push([p.c[0] + i * p.r, p.c[1] + j * p.r, p.c[2] + k * p.r]); return out; }
    case 'seg': {
      const out: V3[] = [], lo = [0, 1, 2].map(i => Math.min(p.a[i], p.b[i]) - p.r), hi = [0, 1, 2].map(i => Math.max(p.a[i], p.b[i]) + p.r);
      for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) out.push([x, y, z]);
      return out;
    }
    case 'cyl': { const out: V3[] = []; for (const i of [-1, 1]) for (const y of [p.y0, p.y1]) for (const k of [-1, 1]) out.push([p.c[0] + i * p.r, y, p.c[1] + k * p.r]); return out; }
  }
}
const tableVerts = (t: Table): V3[] => [t.P, add(t.P, mul(t.u, t.W)), add(add(t.P, mul(t.u, t.W)), mul(t.v, t.L)), add(t.P, mul(t.v, t.L))];
const hullCache = new WeakMap<Layout, { prims: V3[][]; tables: V3[][] }>();
function hullsOf(lay: Layout) {
  let h = hullCache.get(lay);
  if (!h) { h = { prims: lay.prims.map(hullVerts), tables: lay.tables.map(tableVerts) }; hullCache.set(lay, h); }
  return h;
}
/** Caja [aMin, aMax, bMin, bMax] (coordenadas de la mesa) de la sombra de un poliedro convexo; null si no la hay. */
function shadowBox(verts: V3[], O: V3, t: Table, sn: number, su: number, sv: number): number[] | null {
  let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity, any = false;
  const H = verts.map(q => dot(sub(q, O), t.n));
  const put = (q: V3, tq: number) => {
    const d = sub(q, O), a = dot(d, t.u) - tq * su, b = dot(d, t.v) - tq * sv;
    if (a < aMin) aMin = a; if (a > aMax) aMax = a; if (b < bMin) bMin = b; if (b > bMax) bMax = b;
  };
  for (let i = 0; i < verts.length; i++) if (H[i] > 0) { any = true; put(verts[i], H[i] / sn); }
  if (!any) return null;
  // puntos donde el poliedro cruza el plano del módulo (se proyectan sobre sí mismos)
  for (let i = 0; i < verts.length; i++) for (let j = i + 1; j < verts.length; j++) if ((H[i] > 0) !== (H[j] > 0)) {
    const k = H[i] / (H[i] - H[j]); put(add(verts[i], mul(sub(verts[j], verts[i]), k)), 0);
  }
  return [aMin, aMax, bMin, bMax];
}
interface Cand { table: Table | null; prim: Prim | null; box: number[] }
/** Obstáculos que pueden sombrear el módulo mi con el sol en dirección s, con la caja de su sombra. */
export function candidates(lay: Layout, mi: number, s: V3): Cand[] {
  const m = lay.modules[mi], t = lay.tables[m.table], h = hullsOf(lay);
  const sn = dot(s, t.n); if (sn <= 1e-9) return [];
  const O = add(t.P, mul(t.n, 0.005)), su = dot(s, t.u), sv = dot(s, t.v), e = 1e-6;
  const A0 = m.a0 - e, A1 = m.a0 + m.mw + e, B0 = m.b0 - e, B1 = m.b0 + m.ml + e;
  const hits = (bx: number[] | null) => bx != null && bx[1] >= A0 && bx[0] <= A1 && bx[3] >= B0 && bx[2] <= B1;
  const out: Cand[] = [];
  lay.tables.forEach((tb, i) => { if (tb.id === m.table) return; const bx = shadowBox(h.tables[i], O, t, sn, su, sv); if (hits(bx)) out.push({ table: tb, prim: null, box: bx! }); });
  lay.prims.forEach((pr, i) => { const bx = shadowBox(h.prims[i], O, t, sn, su, sv); if (hits(bx)) out.push({ table: null, prim: pr, box: bx! }); });
  return out;
}

export function cellPoint(lay: Layout, m: Module, iu: number, iv: number, fu = 0.5, fv = 0.5): V3 {
  const t = lay.tables[m.table];
  const a = m.a0 + (iu + fu) * m.mw / m.nu, b = m.b0 + (iv + fv) * m.ml / m.nv;
  return add(add(add(t.P, mul(t.u, a)), mul(t.v, b)), mul(t.n, 0.005));
}
/** Grupo de celdas (diodo bypass 0–2): par de columnas sobre el eje corto del módulo. */
export const substringOf = (m: Module, iu: number, iv: number) => (m.portrait ? Math.floor(iu / 2) : Math.floor(iv / 2));
/** Mitad (0 = A, 1 = B) de un módulo half-cut: posición sobre el eje largo. */
export const halfOf = (m: Module, iu: number, iv: number) => (m.portrait ? (iv >= m.nv / 2 ? 1 : 0) : (iu >= m.nu / 2 ? 1 : 0));

// ---------- Horizonte lejano (topografía) ----------
/** Perfil de horizonte: elevación (°) en cada azimut (°, 0 = Norte, sentido horario, creciente en [0, 360]). */
export interface Horizonte { az: number[]; el: number[] }
/** Elevación del horizonte en un azimut (interpolación lineal, periódica). */
export function horizonEl(h: Horizonte, az: number): number {
  const n = h.az.length; if (!n) return 0;
  const a = ((az % 360) + 360) % 360;
  for (let i = 0; i < n; i++) {
    const a0 = h.az[i], a1 = i + 1 < n ? h.az[i + 1] : h.az[0] + 360;
    if (a >= a0 && a <= a1) return a1 > a0 ? h.el[i] + ((a - a0) / (a1 - a0)) * ((i + 1 < n ? h.el[i + 1] : h.el[0]) - h.el[i]) : h.el[i];
  }
  // antes del primer punto: entre el último y el primero (pasando por 360)
  const aL = h.az[n - 1] - 360, t = (a - aL) / Math.max(1e-9, h.az[0] - aL);
  return h.el[n - 1] + t * (h.el[0] - h.el[n - 1]);
}
/** Azimut (°, 0 = Norte, horario) de una dirección. */
export const azOf = (s: V3) => ((Math.atan2(s[0], -s[2]) * R2D) % 360 + 360) % 360;

/**
 * Fracción de la difusa isotrópica bloqueada para cada módulo (ponderada por coseno): objetos cercanos (trazado de rayos)
 * y, si se da, el horizonte lejano (la parte de cada banda de elevación que queda bajo él). Los rayos se trazan una
 * sola vez: donde solo hay copas que dejan pasar luz, el mismo rayo se pondera con la fracción de cada mes.
 */
export function diffuseShading(lay: Layout, horizonte?: Horizonte | null): Difusa {
  // 3° × 5°: hasta 0,15 puntos de la integral exacta con un muro largo (con 6° × 10° eran 1,4)
  const dirs: [V3, number, number][] = [], BANDA = 3, PASO_AZ = 5;
  for (let el = BANDA / 2; el < 90; el += BANDA) for (let az = 0; az < 360; az += PASO_AZ) {
    const hz = horizonte ? Math.max(0, Math.min(1, (horizonEl(horizonte, az) - (el - BANDA / 2)) / BANDA)) : 0;
    dirs.push([sunVector(el, az), Math.cos(el * D2R), hz]);
  }
  return lay.modules.map(m => {
    const n = lay.tables[m.table].n;
    const pts = [[m.nu / 2 - 0.5, m.nv / 2 - 0.5], [0, 0], [m.nu - 1, 0], [0, m.nv - 1], [m.nu - 1, m.nv - 1]];
    let tot = 0, blk = 0;
    const porMes = new Float64Array(12), copas: number[][] = []; let varia = false;
    for (const [iu, iv] of pts) {
      const p = cellPoint(lay, m, iu, iv);
      for (const [s, w0, hz] of dirs) {
        const w = w0 * dot(s, n); if (w <= 0) continue;
        tot += w; copas.length = 0;
        if (hz >= 1 || occludedBy(p, s, lay.tables, lay.prims, m.table, copas)) blk += w;
        else if (!copas.length) blk += w * hz;
        else { varia = true; for (let i = 0; i < 12; i++) porMes[i] += w * (1 - (1 - hz) * pasaCopas(copas, i + 1)); }
      }
    }
    if (!(tot > 0)) return 0;
    return varia ? Array.from(porMes, x => (blk + x) / tot) : blk / tot;
  });
}

// ---------- Transposición Perez (1990, allsitescomposite) ----------
const PEREZ_EPS = [1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2];
// F12…F23 de la última fila (cielo muy despejado): −1,377 y 0,251, como Perez 1990 en Sandia PVPMC y pvlib
const PEREZ_F = [
  [-0.0083117, 0.5877285, -0.0620636, -0.0596012, 0.0721249, -0.0220216],
  [0.1299457, 0.6825954, -0.1513752, -0.0189325, 0.065965, -0.0288748],
  [0.3296958, 0.4868735, -0.2210958, 0.055414, -0.0639588, -0.0260542],
  [0.5682053, 0.1874525, -0.295129, 0.1088631, -0.1519229, -0.0139754],
  [0.873028, -0.3920403, -0.3616149, 0.2255647, -0.4620442, 0.0012448],
  [1.1326077, -1.2367284, -0.4118494, 0.2877813, -0.8230357, 0.0558651],
  [1.0601591, -1.5999137, -0.3589221, 0.2642124, -1.127234, 0.1310694],
  [0.677747, -0.3272588, -0.2504286, 0.1561313, -1.377, 0.251],
];
/** Coeficientes F1 (circunsolar) y F2 (brillo de horizonte) de Perez. */
export function perezF(irr: Irr, el: number, doy: number) {
  if (irr.dhi <= 0 || el <= 0) return { F1: 0, F2: 0 };
  const z = (90 - el) * D2R, zd = 90 - el;
  const am = 1 / (Math.cos(z) + 0.50572 * Math.pow(96.07995 - zd, -1.6364));
  const dniExtra = 1367 * (1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365));
  const delta = (irr.dhi * am) / dniExtra, k = 1.041 * z * z * z;
  const eps = ((irr.dhi + irr.dni) / irr.dhi + k) / (1 + k);
  let bin = PEREZ_EPS.findIndex(e => eps < e); if (bin < 0) bin = 7;
  const f = PEREZ_F[bin];
  return { F1: Math.max(0, f[0] + f[1] * delta + f[2] * z), F2: f[3] + f[4] * delta + f[5] * z };
}

// ---------- Pérdida por reflexión (IAM) ----------
/** Coeficiente b0 del modelo ASHRAE. */
export const IAM_B0 = 0.05;
/** IAM ASHRAE: 1 − b0·(1/cos θ − 1), recortado a [0, 1]. */
export function iamAshrae(cosT: number, b0 = IAM_B0) {
  if (cosT <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - b0 * (1 / cosT - 1)));
}
/**
 * IAM equivalente de la difusa para un plano inclinado (°): promedio de IAM(θ) ponderado por cos θ sobre la parte del
 * cielo (sky), del suelo (gnd) y de la banda del horizonte (hor) que ve el plano. Integración numérica a 1°.
 */
const iamDiffCache = new Map<number, { sky: number; gnd: number; hor: number }>();
export function iamDiffuse(tiltDeg: number, b0 = IAM_B0) {
  const key = Math.round(tiltDeg * 10) / 10 + b0 * 1e6;
  const hit = iamDiffCache.get(key); if (hit) return hit;
  const b = (Math.round(tiltDeg * 10) / 10) * D2R, nx = Math.sin(b), ny = Math.cos(b);
  let sN = 0, sD = 0, gN = 0, gD = 0, hN = 0, hD = 0;
  for (let a = 0.5; a < 360; a += 1) {
    const ca = Math.cos(a * D2R);
    for (let e = -89.5; e < 90; e += 1) {
      const ce = Math.cos(e * D2R), c = nx * ce * ca + ny * Math.sin(e * D2R); // cos θ entre la dirección y la normal
      if (c <= 0) continue;
      const w = c * ce, f = iamAshrae(c, b0) * w; // dΩ ∝ cos(elevación)
      if (e > 0) { sN += f; sD += w; } else { gN += f; gD += w; }
    }
    const c0 = nx * ca; // banda del horizonte (elevación 0)
    if (c0 > 0) { hN += iamAshrae(c0, b0) * c0; hD += c0; }
  }
  const out = { sky: sD > 0 ? sN / sD : 1, gnd: gD > 0 ? gN / gD : 1, hor: hD > 0 ? hN / hD : 1 };
  iamDiffCache.set(key, out);
  return out;
}

export interface StepOpts {
  albedo?: number; sub?: number; doy?: number; el?: number;
  /** pérdida por reflexión (IAM ASHRAE); por defecto sí */
  iam?: boolean;
  /** suciedad (fracción de la irradiancia que no pasa, 0–1); se aplica antes del modelo eléctrico */
  soil?: number;
  /** horizonte lejano: con el sol bajo él no hay directa ni circunsolar (la difusa que tapa va en fdiff) */
  horizon?: Horizonte | null;
  /** mes (1–12), para las copas que dejan pasar luz según la estación; por defecto enero */
  mes?: number;
}
/**
 * Un instante. Por módulo:
 *  - cells: fracción de la directa que no llega a cada celda (0..1): superficie tapada y, tras una copa, la luz que esta retiene
 *  - Gbc: componente "direccional" (directa + circunsolar) que se sombrea celda a celda
 *  - Gdu: componente uniforme (difusa isotrópica + horizonte, ya descontado el cielo bloqueado, + albedo)
 *  - Gref: irradiancia total sin ninguna sombra (Gtot es la misma)
 *  - Psh: irradiancia equivalente; la pérdida eléctrica del módulo es 1 − Psh/Gtot
 *  - GcircLost, GdLost: circunsolar tapada (misma fracción que la directa) y difusa del cielo bloqueado
 * Gb, Gbc, Gdu, Gref, Gtot, GcircLost y GdLost ya incluyen el IAM y la suciedad: lo que entra al modelo eléctrico. Sin IAM ni suciedad:
 *  - G0: irradiancia en el plano sin sombra (lo que mide un piranómetro en el plano)
 *  - Gb0: directa en el plano; Gef0: la que llega con la sombra cercana (directa y circunsolar por celda, difusa bloqueada)
 * Giam: G0 con IAM, sin suciedad ni sombra (Gref = Giam × (1 − suciedad)).
 * G0 ya descuenta la directa y la circunsolar tapadas por el horizonte lejano; G0nh es la misma sin horizonte.
 */
export interface ModStep {
  geom: number; Gb: number; Gbc: number; Gdu: number; Gref: number; GcircLost: number; GdLost: number; Gtot: number; Psh: number; cells: Float32Array; Isub: number[];
  G0: number; Gb0: number; Gef0: number; Giam: number; G0nh: number;
}
export function computeStep(lay: Layout, sv: V3, irr: Irr, fdiff: Difusa, opts: StepOpts = {}): ModStep[] {
  const albedo = opts.albedo ?? 0.2, sub = opts.sub ?? 2, conIam = opts.iam ?? true, mes = opts.mes ?? 1, ks = 1 - Math.max(0, Math.min(1, opts.soil ?? 0));
  const el = opts.el ?? Math.asin(Math.max(-1, Math.min(1, sv[1]))) * R2D;
  const { F1, F2 } = opts.doy != null ? perezF(irr, el, opts.doy) : { F1: 0, F2: 0 };
  const cz = Math.max(Math.cos(85 * D2R), sv[1]);
  const offs: number[] = []; for (let i = 0; i < sub; i++) offs.push((i + 0.5) / sub);
  const ns = sub * sub;
  // sol tapado por el horizonte lejano: sin directa ni circunsolar en ningún módulo
  const trasHz = !!opts.horizon && sv[1] > 0 && el < horizonEl(opts.horizon, azOf(sv));
  return lay.modules.map((m, mi) => {
    const t = lay.tables[m.table], cb = t.n[1], sb = Math.sqrt(Math.max(0, 1 - cb * cb));
    const cosAOI = dot(sv, t.n);
    // sin IAM (nh: sin horizonte lejano)
    const Gb0nh = sv[1] > 0 ? irr.dni * Math.max(0, cosAOI) : 0, Gcirc0nh = irr.dhi * F1 * Math.max(0, cosAOI) / cz;
    const Gb0 = trasHz ? 0 : Gb0nh;
    const Giso0 = irr.dhi * (1 - F1) * (1 + cb) / 2;
    const Gcirc0 = trasHz ? 0 : Gcirc0nh;
    const Ghor0 = irr.dhi * F2 * sb;
    const Gr0 = irr.ghi * albedo * (1 - cb) / 2;
    // con IAM: directa y circunsolar con θ = AOI; difusa y albedo con el equivalente integrado según la inclinación
    const kb = conIam ? iamAshrae(cosAOI) : 1, kd = conIam ? iamDiffuse(Math.acos(Math.max(-1, Math.min(1, cb))) * R2D) : { sky: 1, gnd: 1, hor: 1 };
    const GiamTot = Math.max(0, (Gb0 + Gcirc0) * kb + Giso0 * kd.sky + Ghor0 * kd.hor + Gr0 * kd.gnd);
    // suciedad: misma fracción de todas las componentes
    const Gb = Gb0 * kb * ks, Gcirc = Gcirc0 * kb * ks, Giso = Giso0 * kd.sky * ks, Ghor = Ghor0 * kd.hor * ks, Gr = Gr0 * kd.gnd * ks;
    const nc = m.nu * m.nv, cells = new Float32Array(nc);
    let shaded = 0;
    const cand = Gb0 > 0 ? candidates(lay, mi, sv) : [];
    if (cand.length) {
      // punto de muestra = O + u·a + v·b (O sobre la mesa, 5 mm hacia afuera); solo se trazan rayos contra los
      // obstáculos cuya caja de sombra contiene el punto
      const cw = m.mw / m.nu, ch = m.ml / m.nv, O = add(t.P, mul(t.n, 0.005)), pt: V3 = [0, 0, 0], tb: Table[] = [], pb: Prim[] = [], copas: number[][] = [];
      for (let iv = 0; iv < m.nv; iv++) for (let iu = 0; iu < m.nu; iu++) {
        const ca0 = m.a0 + iu * cw, cb0 = m.b0 + iv * ch;
        let any = false;
        for (const c of cand) if (c.box[1] >= ca0 && c.box[0] <= ca0 + cw && c.box[3] >= cb0 && c.box[2] <= cb0 + ch) { any = true; break; }
        if (!any) continue;
        let k = 0;
        for (const fu of offs) for (const fv of offs) {
          const a = ca0 + fu * cw, b = cb0 + fv * ch;
          tb.length = 0; pb.length = 0;
          for (const c of cand) if (a >= c.box[0] && a <= c.box[1] && b >= c.box[2] && b <= c.box[3]) { if (c.table) tb.push(c.table); else pb.push(c.prim!); }
          if (!tb.length && !pb.length) continue;
          pt[0] = O[0] + t.u[0] * a + t.v[0] * b; pt[1] = O[1] + t.u[1] * a + t.v[1] * b; pt[2] = O[2] + t.u[2] * a + t.v[2] * b;
          copas.length = 0;
          k += occludedBy(pt, sv, tb, pb, m.table, copas) ? 1 : 1 - pasaCopas(copas, mes);
        }
        if (k) { cells[iv * m.nu + iu] = k / ns; shaded += k / ns; }
      }
    }
    const fd = difusaMes(fdiff, mi, mes);
    const Gbc = Gb + Gcirc;
    const Gdu = Math.max(0, (Giso + Ghor) * (1 - fd) + Gr);
    const Gref = Math.max(0, Gbc + Giso + Ghor + Gr);
    // Modelo rápido por módulo (3 diodos bypass), solo de RESPALDO: exagera las sombras parciales de celda porque supone
    // que el módulo trabaja en Isc. applyModuleLoss (electrical.ts) reemplaza este Psh por el de la curva I-V cuando hay
    // parámetros de celda; Isub se sigue mostrando en el detalle del módulo. Corriente de cada substring limitada por su celda más sombreada.
    // En half-cut, el par de mitades suma sus corrientes: (mín. mitad A + mín. mitad B) / 2, normalizado.
    const mA = [Infinity, Infinity, Infinity], mB = [Infinity, Infinity, Infinity];
    for (let iv = 0; iv < m.nv; iv++) for (let iu = 0; iu < m.nu; iu++) {
      const g = Gbc * (1 - cells[iv * m.nu + iu]) + Gdu, s = substringOf(m, iu, iv), mm = m.half && halfOf(m, iu, iv) ? mB : mA;
      if (g < mm[s]) mm[s] = g;
    }
    const Isub = m.half ? mA.map((a, k) => (a + mB[k]) / 2) : mA;
    let best = 0;
    for (const I of Isub) { let c = 0; for (const J of Isub) if (J >= I - 1e-9) c++; best = Math.max(best, I * c); }
    const geom = Gb0 > 0 ? shaded / nc : 0;
    const G0 = Math.max(0, Gb0 + Gcirc0 + Giso0 + Ghor0 + Gr0);
    const Gef0 = Math.max(0, (Gb0 + Gcirc0) * (1 - geom) + (Giso0 + Ghor0) * (1 - fd) + Gr0);
    const G0nh = Math.max(0, Gb0nh + Gcirc0nh + Giso0 + Ghor0 + Gr0);
    return { geom, Gb, Gbc, Gdu, Gref, GcircLost: Gcirc * geom, GdLost: (Giso + Ghor) * fd, Gtot: Gref, Psh: best / 3, cells, Isub, G0, Gb0, Gef0, Giam: GiamTot, G0nh };
  });
}

// ---------- Acumulación ----------
export interface Acc { Gb: number; GbSh: number; GcircLost: number; GdLost: number; Gtot: number; Psh: number; cell: Float64Array }
export interface ModSummary { sombraDirecta: number; perdIrr: number; perdElec: number; cell: number[]; Gtot: number }
export const newAcc = (lay: Layout): Acc[] => lay.modules.map(m => ({ Gb: 0, GbSh: 0, GcircLost: 0, GdLost: 0, Gtot: 0, Psh: 0, cell: new Float64Array(m.nu * m.nv) }));
export function accumulate(acc: Acc[], res: ModStep[], w: number) {
  res.forEach((r, i) => {
    const a = acc[i];
    a.Gb += r.Gb * w; a.GbSh += r.Gb * r.geom * w; a.GcircLost += r.GcircLost * w; a.GdLost += r.GdLost * w; a.Gtot += r.Gtot * w; a.Psh += r.Psh * w;
    if (r.Gb > 0) for (let c = 0; c < r.cells.length; c++) if (r.cells[c]) a.cell[c] += r.Gb * r.cells[c] * w;
  });
}
export const summarize = (acc: Acc[]): ModSummary[] => acc.map(a => ({
  sombraDirecta: a.Gb > 0 ? a.GbSh / a.Gb : 0,
  perdIrr: a.Gtot > 0 ? (a.GbSh + a.GcircLost + a.GdLost) / a.Gtot : 0,
  perdElec: a.Gtot > 0 ? 1 - a.Psh / a.Gtot : 0,
  cell: Array.from(a.cell, x => (a.Gb > 0 ? x / a.Gb : 0)),
  Gtot: a.Gtot,
}));
export function arrayStats(res: ModStep[]) {
  let gb = 0, gbs = 0, gt = 0, ps = 0;
  res.forEach(r => { gb += r.Gb; gbs += r.Gb * r.geom; gt += r.Gtot; ps += r.Psh; });
  return { sombra: gb > 0 ? gbs / gb : 0, perdElec: gt > 0 ? 1 - ps / gt : 0, poa: gt / Math.max(1, res.length) };
}
