// Modelo eléctrico: curva IV por celda (diodo simple), 3 diodos bypass por módulo, módulos en serie (string),
// strings en paralelo por MPPT, ventana de voltaje del inversor y optimizadores (buck por módulo).
import { halfOf, substringOf, type Layout, type ModStep } from './engine';

export type TipoCelda = 'entera' | 'half';
export type Celdas = 60 | 72 | 96 | 108 | 120 | 132 | 144;
/** Combinaciones válidas: celdas enteras 60/72; half-cut 96–144 (cuenta medias celdas). */
export const CELDAS_VALIDAS: Record<TipoCelda, Celdas[]> = { entera: [60, 72], half: [96, 108, 120, 132, 144] };
export interface ModuleElec { pmax: number; voc: number; isc: number; vmp: number; imp: number; celdas: Celdas; tipo: TipoCelda; gammaP: number; noct: number }
/**
 * Modelo de celda (diodo simple). `isc` es la corriente de UNA celda (media celda en half-cut: Isc/2).
 * El módulo tiene nPar ramas en paralelo (1 entera, 2 half-cut) de nSer celdas en serie; 3 grupos con diodo bypass.
 */
export interface CellModel { a: number; I0: number; Rs: number; isc: number; nSer: number; nPar: 1 | 2; half: boolean; nSub: number; perSub: number }
export interface StringDef { name: string; mppt: number; mods: number[] }
export interface ElecSetup {
  cell: CellModel; strings: StringDef[]; optimized: number[];
  mpptMin: number; mpptMax: number; optEff: number; gammaP: number; noct: number;
  /** coeficiente de Voc (%/°C): escala los voltajes frente a la ventana del MPPT según la temperatura de celda */
  betaVoc?: number;
  /** búsqueda global del MPP (por defecto sí); con false, máximo local desde el MPP sin sombra */
  mpptGlobal?: boolean;
  /** potencia máxima que entrega un optimizador (W); sin límite si no se indica */
  optPmax?: number;
  /**
   * Temperatura de celda con el modelo PVsyst: Uc (W/m²·K) de cada módulo según el montaje de su campo y eficiencia
   * del módulo (Pmax / área / 1000 W/m²). Sin `uc` se usa el modelo NOCT con la irradiancia promedio (proyectos de prueba).
   */
  uc?: number[]; etaMod?: number;
  /** pérdidas después del MPPT (inversor…); sin esto la energía final es la DC */
  sis?: SisSetup;
}
/** Inversor y pérdidas del sistema después del MPPT (fracciones 0–1; potencias en W). */
export interface SisSetup {
  /** eficiencia del inversor (0–1) y potencia AC máxima (W; Infinity = sin recorte) */
  invEta: number; invPmax: number;
  /** mismatch de fabricación; LID + degradación del año de operación; disponibilidad */
  mismatch: number; lid: number; disponibilidad: number;
  /** cables DC y AC: pérdida a potencia STC, que escala con (P / P_STC)² (fracción ∝ P / P_STC) */
  cablesDc: number; cablesAc: number;
  /** potencia STC de los módulos en strings (W) */
  pstc: number;
}

const VBYPASS = -0.5;

/** Ajuste del modelo de celda a partir de la ficha técnica (Voc, Isc, Vmp, Imp). */
export function fitCell(me: ModuleElec): CellModel {
  const half = me.tipo === 'half', nPar = half ? 2 : 1, n = half ? me.celdas / 2 : me.celdas, a = 1.2 * 0.025693; // idealidad 1.2 a 25 °C
  const isc = me.isc / nPar, imp = me.imp / nPar, vocC = me.voc / n, vmpC = me.vmp / n;
  const I0 = isc / (Math.exp(vocC / a) - 1);
  const Rs = Math.max(0, (a * Math.log((isc - imp) / I0 + 1) - vmpC) / imp);
  return { a, I0, Rs, isc, nSer: n, nPar, half, nSub: 3, perSub: n / 3 };
}

// ---------- substrings ----------
/** Grupos de celdas con igual fotocorriente dentro de una serie de celdas (acelera mucho el cálculo). */
type SubGroups = { iph: number[]; cnt: number[]; minIph: number; maxIph: number };
/** Un diodo bypass: V(I) del grupo (o del par de mitades en half-cut), recortado a −0,5 V. */
interface Sub {
  /** corriente a partir de la cual conduce el bypass */
  knee: number;
  /** corrientes donde la curva tiene quiebres (para refinar la rejilla) */
  kinks: number[];
  /** cota superior de corriente */
  imax: number;
  v: (I: number) => number;
}
function toGroups(mp: Map<number, number>): SubGroups {
  const iph = [...mp.keys()], cnt = iph.map(k => mp.get(k)!);
  return { iph, cnt, minIph: Math.min(...iph), maxIph: Math.max(...iph) };
}
/** Fotocorriente de celda a irradiancia g, con resolución de 0,5 mA. */
const iphOf = (g: number, c: CellModel) => Math.round((c.isc * g) / 1000 * 2000) / 2000;
/** V(I) de un grupo de celdas iguales (fotocorriente iph) con su bypass: forma cerrada del caso sin sombra. */
function groupV(I: number, iph: number, c: CellModel) {
  const Ic = I / c.nPar;
  if (Ic >= iph) return VBYPASS;
  return Math.max(VBYPASS, c.perSub * (c.a * Math.log((iph - Ic) / c.I0 + 1) - Ic * c.Rs));
}
/**
 * Diodos bypass de un módulo. Si ninguna celda tiene sombra directa, todas tienen la misma fotocorriente:
 * se devuelve `uni` (esa fotocorriente) para que los módulos iguales compartan una sola curva.
 */
function moduleSubstrings(lay: Layout, mi: number, r: ModStep, cell: CellModel): { subs: Sub[]; uni: number | null } {
  const m = lay.modules[mi], half = cell.half;
  let shaded = false;
  for (let i = 0; i < r.cells.length; i++) if (r.cells[i]) { shaded = true; break; }
  if (!shaded) {
    const iph = iphOf(r.Gbc + r.Gdu, cell), knee = iph * cell.nPar;
    const sub: Sub = { knee, kinks: [knee], imax: knee, v: I => groupV(I, iph, cell) };
    return { subs: [sub, sub, sub], uni: iph };
  }
  const maps: Map<number, number>[] = Array.from({ length: half ? 6 : 3 }, () => new Map());
  for (let iv = 0; iv < m.nv; iv++) for (let iu = 0; iu < m.nu; iu++) {
    const g = r.Gbc * (1 - r.cells[iv * m.nu + iu]) + r.Gdu;
    const iph = iphOf(g, cell);
    const s = substringOf(m, iu, iv), k = half ? s * 2 + halfOf(m, iu, iv) : s;
    maps[k].set(iph, (maps[k].get(iph) ?? 0) + 1);
  }
  const groups = maps.map(toGroups);
  if (!half) return { subs: groups.map(g => ({ knee: g.minIph, kinks: [g.minIph], imax: g.maxIph, v: (I: number) => vSub(I, g, cell) })), uni: null };
  return { subs: [0, 1, 2].map(k => pairSub(groups[2 * k], groups[2 * k + 1], cell)), uni: null };
}
function vSub(I: number, sg: SubGroups, c: CellModel) {
  if (I >= sg.minIph) return VBYPASS;
  return Math.max(VBYPASS, vRaw(I, sg, c));
}
/** Voltaje de una serie de celdas a corriente I < minIph (sin recorte; I puede ser negativa). */
function vRaw(I: number, sg: SubGroups, c: CellModel) {
  let v = 0;
  for (let j = 0; j < sg.iph.length; j++) v += sg.cnt[j] * (c.a * Math.log(Math.max(0, sg.iph[j] - I) / c.I0 + 1) - I * c.Rs);
  return v;
}
function sameGroups(a: SubGroups, b: SubGroups) {
  if (a.iph.length !== b.iph.length) return false;
  for (let j = 0; j < a.iph.length; j++) { const k = b.iph.indexOf(a.iph[j]); if (k < 0 || b.cnt[k] !== a.cnt[j]) return false; }
  return true;
}

// Tabla V(I) de una mitad (serie de medias celdas): I ascendente, V descendente. Para V bajo vEnd la mitad
// queda limitada a minIph (sin ruptura inversa: el diodo bypass del par actúa antes).
interface HalfTable { I: Float64Array; V: Float64Array; vEnd: number; dark: boolean }
function halfTable(g: SubGroups, c: CellModel): HalfTable {
  if (g.minIph <= 1e-6) return { I: new Float64Array(0), V: new Float64Array(0), vEnd: VBYPASS, dark: true };
  const pts: number[] = [];
  for (const f of [-1, -0.5, -0.25, -0.1, -0.04, -0.015]) pts.push(f * c.isc);
  for (let k = 0; k < 40; k++) pts.push((g.minIph * k) / 40);
  for (const d of [1.7, 2, 2.5, 3, 3.5, 4, 5]) pts.push(g.minIph * (1 - 10 ** -d));
  pts.push(g.minIph);
  const I = Float64Array.from(pts), V = I.map(x => vRaw(x, g, c));
  return { I, V, vEnd: V[V.length - 1], dark: false };
}
/** Corriente de una mitad a voltaje v (interpolación en su tabla). */
function iAt(t: HalfTable, v: number) {
  if (t.dark) return 0;
  const { I, V } = t, n = V.length;
  if (v >= V[0]) return I[0];
  if (v <= V[n - 1]) return I[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (V[mid] >= v) lo = mid; else hi = mid; }
  const dv = V[lo] - V[hi];
  return dv <= 1e-12 ? I[hi] : I[lo] + ((V[lo] - v) / dv) * (I[hi] - I[lo]);
}
/**
 * Par half-cut de un diodo: mitad A ∥ mitad B. I_par(V) = I_A(V) + I_B(V), invertida a V(I);
 * sobre I_A,máx + I_B,máx conduce el bypass (−0,5 V).
 */
function pairSub(A: SubGroups, B: SubGroups, c: CellModel): Sub {
  if (sameGroups(A, B)) {
    const knee = 2 * A.minIph;
    return { knee, kinks: [knee], imax: 2 * A.maxIph, v: I => vSub(I / 2, A, c) };
  }
  const tA = halfTable(A, c), tB = halfTable(B, c), knee = (tA.dark ? 0 : A.minIph) + (tB.dark ? 0 : B.minIph);
  const Vs = [...tA.V, ...tB.V].sort((x, y) => y - x), PI: number[] = [], PV: number[] = [];
  for (const v of Vs) {
    if (PV.length && PV[PV.length - 1] - v < 1e-9) continue;
    PV.push(v); PI.push(iAt(tA, v) + iAt(tB, v));
  }
  const kinks = [knee];
  if (!tA.dark && !tB.dark) kinks.push(A.minIph + iAt(tB, tA.vEnd), B.minIph + iAt(tA, tB.vEnd));
  const n = PI.length;
  return {
    knee, kinks, imax: A.maxIph + B.maxIph,
    v: I => {
      if (n === 0 || I >= knee * (1 - 1e-9)) return VBYPASS;
      if (I <= PI[0]) return Math.max(VBYPASS, PV[0]);
      if (I >= PI[n - 1]) return Math.max(VBYPASS, PV[n - 1]);
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (PI[mid] <= I) lo = mid; else hi = mid; }
      const di = PI[hi] - PI[lo];
      return Math.max(VBYPASS, di <= 1e-12 ? PV[hi] : PV[lo] + ((I - PI[lo]) / di) * (PV[hi] - PV[lo]));
    },
  };
}
function vModule(I: number, subs: Sub[]) {
  let v = 0; for (const s of subs) v += s.v(I); return v;
}

/** Rejilla de corriente común: uniforme + puntos justo antes de cada quiebre de la curva. */
function currentGrid(allSubs: Sub[][], imax: number, n = 90) {
  const g: number[] = [];
  for (let k = 0; k < n; k++) g.push((imax * k) / (n - 1));
  for (const subs of allSubs) for (const s of subs) for (const k of s.kinks) if (k > 0.01) { g.push(k * 0.999); g.push(k * 0.985); g.push(k * 0.96); }
  g.sort((a, b) => a - b);
  const out: number[] = [];
  for (const x of g) if (x >= 0 && (!out.length || x - out[out.length - 1] > imax * 1e-4)) out.push(x);
  return out;
}

/** Punto de máxima potencia de un módulo uniforme a irradiancia G: potencia, corriente y voltaje. */
const mppCache = new WeakMap<CellModel, Map<number, { p: number; i: number; v: number }>>();
export function uniformMpp(G: number, c: CellModel) {
  if (G <= 0) return { p: 0, i: 0, v: 0 };
  let cache = mppCache.get(c);
  if (!cache) { cache = new Map(); mppCache.set(c, cache); }
  const hit = cache.get(G); if (hit) return hit;
  // P(I) es unimodal: búsqueda por sección áurea (precisión relativa ~1e-9 en corriente)
  const iph = (c.isc * G) / 1000, n = c.nSer, V = (I: number) => n * (c.a * Math.log((iph - I) / c.I0 + 1) - I * c.Rs);
  const r = (Math.sqrt(5) - 1) / 2;
  let lo = 0, hi = iph, x1 = hi - r * (hi - lo), x2 = lo + r * (hi - lo), f1 = x1 * V(x1), f2 = x2 * V(x2);
  for (let k = 0; k < 60; k++) {
    if (f1 < f2) { lo = x1; x1 = x2; f1 = f2; x2 = lo + r * (hi - lo); f2 = x2 * V(x2); }
    else { hi = x2; x2 = x1; f2 = f1; x1 = hi - r * (hi - lo); f1 = x1 * V(x1); }
  }
  const I = (lo + hi) / 2, out = { p: I * V(I) * c.nPar, i: I * c.nPar, v: V(I) };
  if (cache.size > 20000) cache.clear();
  cache.set(G, out);
  return out;
}
/** Potencia de un módulo uniforme a irradiancia G (referencia sin sombra). */
export function uniformModulePower(G: number, c: CellModel) {
  return uniformMpp(G, c).p;
}
/** V(I) de un módulo uniforme a irradiancia G (los 3 grupos iguales: conducen los 3 bypass a la vez). */
function uniformV(I: number, G: number, c: CellModel) {
  const iph = (c.isc * G) / 1000, Ic = I / c.nPar;
  if (Ic >= iph) return 3 * VBYPASS;
  return Math.max(3 * VBYPASS, c.nSer * (c.a * Math.log((iph - Ic) / c.I0 + 1) - Ic * c.Rs));
}

// ---------- strings y MPPT ----------
interface Curve { I: number[]; V: number[] }
interface MpptOpts { vmin: number; vmax: number; global: boolean; v0: number }
/**
 * Máxima potencia de un MPPT con varias curvas en paralelo, respetando la ventana de voltaje.
 * Con búsqueda global toma el máximo absoluto; sin ella parte desde v0 (MPP del string sin sombra)
 * y sube por la curva P(V) hasta el máximo local más cercano.
 */
function mpptPower(curves: Curve[], o: MpptOpts): { p: number; v: number; parts: number[] } {
  if (!curves.length) return { p: 0, v: 0, parts: [] };
  // muestras (V, P) ordenadas por voltaje creciente
  const Vs: number[] = [], Ps: number[] = [], parts: number[][] = [];
  if (curves.length === 1) {
    const { I, V } = curves[0];
    for (let k = I.length - 1; k >= 0; k--) if (V[k] >= o.vmin && V[k] <= o.vmax) { Vs.push(V[k]); Ps.push(I[k] * V[k]); parts.push([I[k] * V[k]]); }
    // punto en el borde de la ventana (interpolado) si la curva cruza vmin
    for (let k = 1; k < I.length; k++) if ((V[k - 1] - o.vmin) * (V[k] - o.vmin) < 0) {
      const t = (V[k - 1] - o.vmin) / (V[k - 1] - V[k]), i = I[k - 1] + t * (I[k] - I[k - 1]);
      Vs.unshift(o.vmin); Ps.unshift(i * o.vmin); parts.unshift([i * o.vmin]); break;
    }
  } else {
    // paralelo: corriente de cada string a voltaje común (V(I) no creciente → se invierte por interpolación)
    const vtop = Math.min(o.vmax, Math.max(...curves.map(c => c.V[0])));
    for (let k = 0; k <= 160; k++) {
      const v = o.vmin + ((vtop - o.vmin) * k) / 160; if (v <= 0) continue;
      let itot = 0; const pp: number[] = [];
      for (const c of curves) { const i = currentAt(c, v); itot += i; pp.push(i * v); }
      Vs.push(v); Ps.push(itot * v); parts.push(pp);
    }
  }
  if (!Vs.length) return { p: 0, v: 0, parts: curves.map(() => 0) };
  let b = 0;
  if (o.global) { for (let k = 1; k < Ps.length; k++) if (Ps[k] > Ps[b]) b = k; }
  else {
    for (let k = 1; k < Vs.length; k++) if (Math.abs(Vs[k] - o.v0) < Math.abs(Vs[b] - o.v0)) b = k;
    for (;;) {
      const l = b > 0 ? Ps[b - 1] : -1, r = b < Ps.length - 1 ? Ps[b + 1] : -1;
      if (l <= Ps[b] && r <= Ps[b]) break;
      b = r > l ? b + 1 : b - 1;
    }
  }
  return { p: Ps[b], v: Vs[b], parts: parts[b] };
}
/** Corriente de una curva V(I) no creciente a voltaje v (búsqueda binaria). */
function currentAt(c: Curve, v: number) {
  const { I, V } = c, n = I.length;
  if (v > V[0]) return 0;
  if (V[n - 1] > v) return I[n - 1];
  let lo = 0, hi = n - 1; // V[lo] ≥ v ≥ V[hi]
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (V[mid] > v) lo = mid; else hi = mid; }
  const dv = V[lo] - V[hi]; if (dv <= 1e-9) return I[hi];
  return I[lo] + ((V[lo] - v) / dv) * (I[hi] - I[lo]);
}

/**
 * Cadena de pérdidas de un instante (W; telescópica: cada escenario parte del anterior):
 *  ref    – todos los módulos sin sombra, cada uno en su MPP
 *  irr    – cada módulo en su MPP con la irradiancia promedio que realmente le llega (pérdida por irradiancia)
 *  modMpp – cada módulo en su propio MPP con su sombra celda a celda y diodos bypass (pérdida eléctrica en el módulo)
 *  free   – MPPT con búsqueda global y sin ventana de voltaje (pérdida por mismatch en string / MPPT)
 *  actual – MPPT real: ventana de voltaje y tipo de búsqueda (pérdida por ventana / seguimiento)
 */
export interface StepElec {
  ref: number; irr: number; modMpp: number; free: number; actual: number; noOpt: number; allOpt: number;
  strings: { actual: number; modMpp: number; irr: number; ref: number; v: number }[];
  modMppEach: Float64Array; modRef: Float64Array;
  /** cambio de potencia del MPPT al sacar el módulo (−aporte neto) */
  removeGain: Float64Array;
  /** ganancia del MPPT al ponerle optimizador al módulo */
  optGain: Float64Array;
  /** ganancia del MPPT si el módulo no tuviera sombra (pérdida propia + costo en el string) */
  unshadeGain: Float64Array;
}
type Mpp = { p: number; i: number };
/**
 * Curvas V(I) de los módulos de cada string en un instante, para reutilizarlas entre escenarios del mismo instante (con o
 * sin optimizadores, otro MPPT, sin un módulo en otro string): solo dependen de la sombra, del modelo de celda y de qué
 * módulos forman el string. Una memoria sirve para un solo instante (un mismo `res`).
 */
export interface ElecMemo { c?: CellModel; m: Map<string, { grid: number[]; Vm: Float64Array[]; mpp: Mpp[] }> }
export const nuevaMemo = (): ElecMemo => ({ m: new Map() });
export interface ElecExtra {
  memo?: ElecMemo;
  /** solo la potencia real (actual), la de referencia (ref) y lo marginal pedido: sin noOpt, allOpt, free ni irr */
  soloActual?: boolean;
}

/**
 * Calcula todos los escenarios eléctricos de un instante (potencias en W).
 * `optSet` reemplaza a es.optimized (lo usa la búsqueda de la recomendación).
 */
export function electricalStep(lay: Layout, res: ModStep[], es: ElecSetup, withMarginal: boolean | 'opt', optSet?: Set<number>, kV = 1, extra: ElecExtra = {}): StepElec {
  const c = es.cell, N = lay.modules.length, opt = optSet ?? new Set(es.optimized), eta = es.optEff, optPmax = es.optPmax ?? Infinity;
  const { memo, soloActual = false } = extra;
  if (memo && memo.c !== c) { memo.c = c; memo.m.clear(); }
  const modMppEach = new Float64Array(N), modRef = new Float64Array(N), removeGain = new Float64Array(N), optGain = new Float64Array(N), unshadeGain = new Float64Array(N);
  const refMpp: { p: number; i: number; v: number }[] = res.map(r => uniformMpp(r.Gref, c));
  for (let i = 0; i < N; i++) modRef[i] = refMpp[i].p;
  // MPP de cada módulo con la irradiancia promedio de sus celdas (directa sombreada celda a celda + difusa no bloqueada)
  const irrMod = (mi: number) => {
    const r = res[mi], n = r.cells.length; let sh = 0;
    for (let i = 0; i < n; i++) sh += r.cells[i];
    return uniformMpp(r.Gbc * (1 - sh / Math.max(1, n)) + r.Gdu, c).p;
  };
  const out: StepElec = { ref: 0, irr: 0, modMpp: 0, free: 0, actual: 0, noOpt: 0, allOpt: 0, strings: [], modMppEach, modRef, removeGain, optGain, unshadeGain };
  const byMppt = new Map<number, { cur: Curve; noopt: Curve; all: Curve; s: number }[]>();
  const sInfo: { grid: number[]; Vm: Float64Array[]; mpp: Mpp[]; mods: number[]; vref: number }[] = [];
  // optimizador tipo buck: entrega su MPP (limitado a optPmax) × η si la corriente del string ≥ su Impp
  const optV = (I: number, m: Mpp, v: number) => (I >= m.i && I > 0 ? (Math.min(m.p, optPmax) * eta) / I : v * eta);

  const curvas = (mods: number[]) => {
    const ms = mods.map(mi => moduleSubstrings(lay, mi, res[mi], c)), subs = ms.map(x => x.subs);
    const imaxRef = Math.max(...mods.map(mi => (c.isc * res[mi].Gref) / 1000 * c.nPar));
    const imax = Math.max(0.01, imaxRef, ...subs.flat().map(s => s.imax));
    const grid = currentGrid(subs, imax);
    // módulos sin sombra con la misma fotocorriente comparten la curva
    const uniV = new Map<number, Float64Array>();
    const Vm = ms.map(({ subs: sb, uni }) => {
      if (uni == null) return Float64Array.from(grid, I => vModule(I, sb));
      let v = uniV.get(uni);
      if (!v) { v = Float64Array.from(grid, I => 3 * groupV(I, uni, c)); uniV.set(uni, v); }
      return v;
    });
    const mpp = Vm.map(v => { let best = 0, bi = 0; grid.forEach((I, k) => { if (I * v[k] > best) { best = I * v[k]; bi = I; } }); return { p: best, i: bi }; });
    return { grid, Vm, mpp };
  };
  es.strings.forEach((st, si) => {
    const key = st.mods.join(',');
    let sc = memo?.m.get(key);
    if (!sc) { sc = curvas(st.mods); memo?.m.set(key, sc); }
    const { grid, Vm, mpp } = sc;
    st.mods.forEach((mi, j) => { modMppEach[mi] = mpp[j].p; });
    const curV = grid.map((I, k) => st.mods.reduce((s, mi, j) => s + (opt.has(mi) ? optV(I, mpp[j], Vm[j][k]) : Vm[j][k]), 0));
    const nooV = soloActual ? curV : grid.map((_, k) => Vm.reduce((s, v) => s + v[k], 0));
    const allV = soloActual || withMarginal === 'opt' ? nooV : grid.map((I, k) => Vm.reduce((s, v, j) => s + optV(I, mpp[j], v[k]), 0));
    const entry = { cur: { I: grid, V: curV }, noopt: { I: grid, V: nooV }, all: { I: grid, V: allV }, s: si };
    if (!byMppt.has(st.mppt)) byMppt.set(st.mppt, []);
    byMppt.get(st.mppt)!.push(entry);
    sInfo.push({ grid, Vm, mpp, mods: st.mods, vref: st.mods.reduce((s, mi) => s + refMpp[mi].v, 0) });
    out.strings.push({ actual: 0, modMpp: mpp.reduce((s, x) => s + x.p, 0), irr: soloActual ? 0 : st.mods.reduce((s, mi) => s + irrMod(mi), 0), ref: st.mods.reduce((s, mi) => s + modRef[mi], 0), v: 0 });
  });

  for (const [, list] of byMppt) {
    // la ventana del inversor está en voltios reales y las curvas a 25 °C: se escala la ventana por 1/kV
    const o: MpptOpts = { vmin: es.mpptMin / kV, vmax: es.mpptMax / kV, global: es.mpptGlobal ?? true, v0: list.reduce((s, e) => s + sInfo[e.s].vref, 0) / list.length };
    const a = mpptPower(list.map(e => e.cur), o);
    out.actual += a.p;
    if (!soloActual) {
      out.noOpt += mpptPower(list.map(e => e.noopt), o).p;
      out.free += mpptPower(list.map(e => e.cur), { vmin: 0, vmax: Infinity, global: true, v0: o.v0 }).p;
      if (withMarginal !== 'opt') out.allOpt += mpptPower(list.map(e => e.all), o).p;
    }
    list.forEach((e, j) => { out.strings[e.s].actual = a.parts[j] ?? 0; out.strings[e.s].v = a.v * kV; });
    if (!withMarginal) continue;
    // análisis marginal por módulo: sacarlo, ponerle optimizador o quitarle la sombra (con los demás strings del MPPT en paralelo)
    const base = a.p, curves = list.map(e => e.cur);
    const gain = (q: number, V: number[]) => { const cs = curves.slice(); cs[q] = { I: curves[q].I, V }; return mpptPower(cs, o).p - base; };
    list.forEach((e, q) => {
      const { grid, Vm, mpp, mods } = sInfo[e.s];
      mods.forEach((mi, j) => {
        const own = (k: number) => (opt.has(mi) ? optV(grid[k], mpp[j], Vm[j][k]) : Vm[j][k]);
        const Vrm = grid.map((_, k) => e.cur.V[k] - own(k));
        if (!opt.has(mi)) optGain[mi] += gain(q, grid.map((I, k) => Vrm[k] + optV(I, mpp[j], Vm[j][k])));
        if (withMarginal === 'opt') return;
        removeGain[mi] += gain(q, Vrm);
        if (mpp[j].p < modRef[mi] * (1 - 1e-4)) {
          const G = res[mi].Gref, rm = refMpp[mi];
          unshadeGain[mi] += gain(q, grid.map((I, k) => { const vu = uniformV(I, G, c); return Vrm[k] + (opt.has(mi) ? optV(I, rm, vu) : vu); }));
        }
      });
    });
  }
  for (const st of out.strings) { out.ref += st.ref; out.irr += st.irr; out.modMpp += st.modMpp; }
  return out;
}

// ---------- pérdida eléctrica por módulo ----------
/** Alguna celda del módulo tiene sombra directa. */
export const hasShade = (r: ModStep) => { for (let i = 0; i < r.cells.length; i++) if (r.cells[i]) return true; return false; };
/** El modelo de celda es utilizable (la ficha tiene Voc, Isc, Vmp, Imp y número de celdas). */
const validCell = (c: CellModel | null | undefined): c is CellModel => !!c && [c.a, c.I0, c.Rs, c.isc, c.nSer, c.perSub].every(Number.isFinite) && c.I0 > 0 && c.isc > 0 && c.nSer > 0;
/** MPP (W) de un módulo con su sombra celda a celda, con las mismas curvas I-V y rejilla que usan los strings. */
export function shadedModuleMpp(lay: Layout, mi: number, r: ModStep, c: CellModel): number {
  const { subs } = moduleSubstrings(lay, mi, r, c);
  const imax = Math.max(0.01, (c.isc * r.Gref) / 1000 * c.nPar, ...subs.map(s => s.imax));
  let best = 0;
  for (const I of currentGrid([subs], imax)) best = Math.max(best, I * vModule(I, subs));
  return best;
}
/**
 * Irradiancia equivalente del módulo, Psh = Gtot · Pmpp_sombra / Pmpp_ref, de modo que 1 − ΣPsh/ΣGtot es su pérdida
 * eléctrica en cualquier período. mppString es el MPP ya calculado por electricalStep en el mismo instante.
 */
export function modulePsh(lay: Layout, mi: number, r: ModStep, c: CellModel, mppString?: number): number {
  const ref = uniformMpp(r.Gref, c).p;
  if (!(ref > 0)) return r.Gtot;
  // Sin sombra directa no hace falta la curva: todas las celdas reciben lo mismo. Sin difusa bloqueada Psh = Gtot;
  // si la hay, se usa el MPP uniforme a la irradiancia recibida (así no salta al aparecer la primera sombra).
  if (!hasShade(r)) { const g = r.Gbc + r.Gdu; return g >= r.Gref * (1 - 1e-9) ? r.Gtot : r.Gtot * uniformMpp(g, c).p / ref; }
  return r.Gtot * Math.min(1, (mppString ?? shadedModuleMpp(lay, mi, r, c)) / ref);
}
/**
 * Reemplaza en cada módulo el Psh de la fórmula rápida de computeStep por el de su curva I-V.
 * Si faltan los parámetros de celda se conserva la fórmula rápida como respaldo.
 * el y strings: resultado eléctrico del mismo instante, para no calcular dos veces el MPP de los módulos con string.
 */
export function applyModuleLoss(lay: Layout, res: ModStep[], c: CellModel | null | undefined, el?: StepElec, strings: StringDef[] = []): ModStep[] {
  if (!validCell(c)) return res;
  const known = new Map<number, number>();
  if (el) for (const s of strings) for (const mi of s.mods) known.set(mi, el.modMppEach[mi]);
  res.forEach((r, mi) => { r.Psh = modulePsh(lay, mi, r, c, known.get(mi)); });
  return res;
}

/** Temperatura de celda (modelo NOCT). Solo se usa si el ElecSetup no trae Uc por módulo. */
export const cellTemp = (es: ElecSetup, ta: number, gpoa: number) => ta + ((es.noct - 20) / 800) * gpoa;
/** Absorción del modelo térmico de PVsyst. */
export const ALFA_TERMICO = 0.9;
/** Temperatura de celda, modelo PVsyst sin viento: Tc = Ta + α·G·(1 − η)/Uc. */
export const cellTempPvsyst = (ta: number, g: number, uc: number, eta: number) => ta + (ALFA_TERMICO * g * (1 - eta)) / Math.max(1, uc);
/**
 * Temperatura de un instante. Cada módulo tiene su propia temperatura con la irradiancia que recibe (con sombra e IAM) y el
 * Uc de su campo; su factor 1 + γ·(Tc − 25) se promedia ponderado por esa irradiancia (≈ su potencia). Ese factor escala
 * todos los escenarios del instante, así la cadena de pérdidas por sombra no cambia de forma. Se promedian todos los módulos
 * (estén o no en un string: se calientan igual), así sacar uno de un string no cambia la temperatura de los demás.
 * tc es la temperatura media ponderada (para escalar los voltajes frente a la ventana del MPPT).
 */
export function stepThermal(es: ElecSetup, ta: number, res: ModStep[]): { tf: number; kV: number; tc: number } {
  if (!es.uc) {
    const gAvg = res.reduce((s, r) => s + r.Gref, 0) / Math.max(1, res.length), tc = cellTemp(es, ta, gAvg);
    return { tf: tempFactor(es, ta, gAvg), kV: voltFactor(es, ta, gAvg), tc };
  }
  const eta = es.etaMod ?? 0.2;
  let W = 0, sT = 0;
  for (let i = 0; i < res.length; i++) {
    const r = res[i], g = Math.max(0, r.Gbc * (1 - r.geom) + r.Gdu);
    W += g; sT += g * cellTempPvsyst(ta, g, es.uc[i] ?? 29, eta);
  }
  const tc = W > 0 ? sT / W : ta;
  // el factor es lineal en Tc: promediar los factores es aplicar el de la temperatura media ponderada
  return { tf: 1 + (es.gammaP / 100) * (tc - 25), kV: 1 + ((es.betaVoc ?? 0) / 100) * (tc - 25), tc };
}
/** Factor de temperatura sobre la potencia (γ Pmax). */
export function tempFactor(es: ElecSetup, ta: number, gpoa: number) {
  return 1 + (es.gammaP / 100) * (cellTemp(es, ta, gpoa) - 25);
}
/** Factor de temperatura sobre los voltajes (β Voc), para comparar las curvas con la ventana del MPPT. */
export function voltFactor(es: ElecSetup, ta: number, gpoa: number) {
  return 1 + ((es.betaVoc ?? 0) / 100) * (cellTemp(es, ta, gpoa) - 25);
}
