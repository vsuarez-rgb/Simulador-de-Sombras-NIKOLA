import { accumulate, arrayStats, clearSky, computeStep, dayOfYear, newAcc, summarize, sunPosition, sunVector, type Irr, type Difusa, type Layout, type Horizonte, type ModSummary, type StepOpts, type V3 } from './engine';
import { applyModuleLoss, electricalStep, hasShade, stepThermal, uniformMpp, type ElecSetup, type SisSetup, type StepElec } from './electrical';
import type { Weather } from './project';
import { describirPaso, pesosMes } from './weather';

export interface SimParams {
  lat: number; lon: number; tz: number; albedo: number; sub: number;
  /** suciedad por mes (12 fracciones); se descuenta de la irradiancia antes del modelo eléctrico */
  soil?: number[];
  /** horizonte lejano (PVGIS): tapa la directa y la circunsolar; la difusa que tapa va en fdiff (diffuseShading) */
  horizon?: Horizonte | null;
}
/** Opciones de computeStep para un paso de la simulación (albedo, resolución, Pérez, suciedad y copas del mes). */
export const stepOpts = (sp: SimParams, st: Pick<Step, 'doy' | 'el' | 'month'>): StepOpts =>
  ({ albedo: sp.albedo, sub: sp.sub, doy: st.doy, el: st.el, soil: sp.soil?.[st.month - 1] ?? 0, horizon: sp.horizon, mes: st.month });
/**
 * Pérdidas por sombra de la cadena (fracciones de la energía sin sombra; se suman a la pérdida total):
 * irr = irradiancia que no llega, mod = eléctrica dentro de cada módulo (bypass), str = mismatch entre módulos
 * del string/MPPT, win = ventana de voltaje y seguimiento del MPPT.
 */
export interface Perdidas { irr: number; mod: number; str: number; win: number }
export interface DayProfile extends Perdidas { h: number; sombra: number; poa: number }
/** Por mes: fracción de luz directa tapada, energía DC real (kwh) y sin sombra (ref), y energía AC final (ac), en kWh. */
export interface MonthStat extends Perdidas { sombra: number; kwh: number; ref: number; ac: number }
/**
 * Energías (kWh) de la cadena de pérdidas físicas fuera de la sombra, para los módulos en strings. Cada una parte de la anterior:
 *  nom – cada módulo en su MPP con la irradiancia en el plano sin sombra, sin IAM, a 25 °C
 *  iam – con la pérdida por reflexión (IAM)
 *  c25 – sin sombra a 25 °C con IAM y suciedad (iam − c25 = suciedad); con la temperatura de celda pasa a ser ElecResult.ref
 * tcW: temperatura de celda × energía c25 (tcW / c25 = temperatura media ponderada por energía, °C)
 * Después del MPPT (parten de ElecResult.actual, la energía DC con sombra y temperatura), ver cadenaAC:
 *  mm, lid, cdc – mismatch de fabricación, LID + degradación, cables DC
 *  inv, clip    – eficiencia del inversor, recorte a su potencia AC
 *  cac, ac      – cables AC, disponibilidad (= energía AC final)
 */
export interface SisEnergias { nom: number; iam: number; c25: number; tcW: number; mm: number; lid: number; cdc: number; inv: number; clip: number; cac: number; ac: number }
/** Potencias (W) de un instante después del MPPT, en el orden de la cadena. */
export interface PasoAC { mm: number; lid: number; cdc: number; inv: number; clip: number; cac: number; ac: number }
/**
 * Del DC con sombra y temperatura (W) a la potencia AC, en este orden: mismatch de fabricación, LID y degradación,
 * cables DC (pérdida ∝ P²: fracción = pérdida a STC × P / P_STC), inversor P · η, recorte mín(P, P_AC,máx), cables AC
 * (igual que los DC, referidos a la potencia AC a STC) y disponibilidad. Sin datos del sistema (`s` ausente) la energía
 * final es la DC.
 */
export function cadenaAC(pdc: number, s?: SisSetup): PasoAC {
  if (!s) return { mm: pdc, lid: pdc, cdc: pdc, inv: pdc, clip: pdc, cac: pdc, ac: pdc };
  const mm = pdc * (1 - s.mismatch), lid = mm * (1 - s.lid);
  const cdc = s.pstc > 0 ? lid * (1 - Math.min(1, (s.cablesDc * lid) / s.pstc)) : lid;
  const inv = cdc * s.invEta, clip = Math.min(inv, s.invPmax), acStc = Math.min(s.pstc * s.invEta, s.invPmax);
  const cac = acStc > 0 ? clip * (1 - Math.min(1, (s.cablesAc * clip) / acStc)) : clip;
  return { mm, lid, cdc, inv, clip, cac, ac: cac * (1 - s.disponibilidad) };
}
/** Etapas de la cadena después del MPPT, en orden. */
export const ETAPAS_AC = ['mm', 'lid', 'cdc', 'inv', 'clip', 'cac', 'ac'] as const;
export interface ElecResult {
  // energías anuales (o del día) en kWh DC, en el orden de la cadena de pérdidas (ver StepElec)
  ref: number; irr: number; modMpp: number; free: number; actual: number; noOpt: number; allOpt: number;
  /** cadena de pérdidas físicas fuera de la sombra (IAM…) */
  sis: SisEnergias;
  strings: { name: string; n: number; mppt: number; actual: number; modMpp: number; irr: number; ref: number; vmpMax: number }[];
  /** por módulo (kWh): MPP propio, referencia sin sombra, cambio al sacarlo (−aporte neto), ganancia con optimizador y sin sombra */
  mods: ElecMod[];
}
export interface ElecMod {
  mpp: number; ref: number; removeGain: number; optGain: number; unshadeGain: number;
  /** string del módulo (−1 = sin string: no entra en la energía) */
  s: number;
  /** al sacarlo, su string queda bajo el mínimo del MPPT (o ya lo estaba): removeGain no mide el aporte del módulo */
  fuera: boolean;
  /** aporte separado por instante: sin sombra directa, y con sombra directa lo que suma y lo que resta (kWh; sol + suma − resta = aporte) */
  sol: number; suma: number; resta: number;
  /** horas del período con y sin sombra directa en el módulo */
  hSol: number; hSombra: number;
}
/**
 * Al sacar un módulo de un string de n, ¿queda bajo el voltaje mínimo del MPPT? Con Vmp de ficha (25 °C), igual que el
 * aviso de strings cortos. Un string que ya está bajo el mínimo también cuenta.
 */
export const quedaBajoMppt = (n: number, vmp: number, mpptMin: number) => (n > 1 ? n - 1 : n) * vmp < mpptMin;
export interface DayResult { kind: 'dia'; mods: ModSummary[]; prof: DayProfile[]; elec: ElecResult | null }
/**
 * Irradiación mensual en el plano de un módulo (kWh/m², 12 valores): ref = sin sombra; ef = la que llega con sombra cercana
 * (directa y circunsolar tapadas celda a celda, difusa del cielo bloqueada), y de ella dif = difusa y alb = reflejada por el suelo.
 */
export interface IrrMes {
  ref: number[]; ef: number[]; dif: number[]; alb: number[];
  /** como ref, sin el horizonte lejano (igual a ref si no hay perfil de horizonte) */
  sinHz: number[];
}
/** Clima mensual en plano horizontal (kWh/m²) y temperatura media de 24 h (°C; null si el clima no la trae). */
export interface ClimaMes { ghi: number[]; dhi: number[]; ta: number[] | null }
/** Con qué se calculó el año: clima horario real o cielo despejado, período del archivo y resolución. */
export interface YearInputs { real: boolean; periodo: string | null; paso: string; sub: number }
export interface YearResult { kind: 'anio'; mods: ModSummary[]; months: MonthStat[]; fuente: string; elec: ElecResult | null; irr: IrrMes[]; clima: ClimaMes; entradas: YearInputs }

export interface Step { sv: V3; el: number; irr: Irr; doy: number; ta: number; w: number; month: number; h: number }

function newElec(lay: Layout, es: ElecSetup | null): ElecResult | null {
  if (!es) return null;
  const vmp = uniformMpp(1000, es.cell).v;
  return {
    ref: 0, irr: 0, modMpp: 0, free: 0, actual: 0, noOpt: 0, allOpt: 0, sis: { nom: 0, iam: 0, c25: 0, tcW: 0, mm: 0, lid: 0, cdc: 0, inv: 0, clip: 0, cac: 0, ac: 0 },
    strings: es.strings.map(s => ({ name: s.name, n: s.mods.length, mppt: s.mppt, actual: 0, modMpp: 0, irr: 0, ref: 0, vmpMax: 0 })),
    mods: lay.modules.map((_, i) => {
      const s = es.strings.findIndex(x => x.mods.includes(i));
      return { mpp: 0, ref: 0, removeGain: 0, optGain: 0, unshadeGain: 0, s, fuera: s >= 0 && quedaBajoMppt(es.strings[s].mods.length, vmp, es.mpptMin), sol: 0, suma: 0, resta: 0, hSol: 0, hSombra: 0 };
    }),
  };
}

/** Recorre los pasos de tiempo, acumula sombra por módulo y energía por escenario eléctrico. */
export function run(lay: Layout, fdiff: Difusa, sp: SimParams, steps: Step[], es: ElecSetup | null, marginal: boolean, onProgress?: (f: number) => void) {
  const acc = newAcc(lay);
  type Chain = { ref: number; irr: number; mod: number; free: number; act: number };
  const zero = (): Chain => ({ ref: 0, irr: 0, mod: 0, free: 0, act: 0 });
  const months = Array.from({ length: 12 }, () => ({ acc: newAcc(lay), c: zero(), ac: 0 }));
  const E = newElec(lay, es), prof: DayProfile[] = [];
  const doce = () => Array<number>(12).fill(0), irr: IrrMes[] = lay.modules.map(() => ({ ref: doce(), ef: doce(), dif: doce(), alb: doce(), sinHz: doce() }));
  let pmaxSeen: number[] = es ? es.strings.map(() => 0) : [];
  const every = Math.max(1, Math.floor(steps.length / 50));
  steps.forEach((st, k) => {
    const res = computeStep(lay, st.sv, st.irr, fdiff, stepOpts(sp, st));
    // irradiación en el plano sin IAM (lo que mediría un piranómetro en el plano del módulo)
    res.forEach((r, i) => {
      const M = irr[i], q = st.month - 1, w = st.w / 1000, ef = r.Gef0;
      const alb = st.irr.ghi * sp.albedo * (1 - lay.tables[lay.modules[i].table].n[1]) / 2;
      M.ref[q] += r.G0 * w; M.sinHz[q] += r.G0nh * w; M.ef[q] += ef * w; M.alb[q] += alb * w; M.dif[q] += Math.max(0, ef - r.Gb0 * (1 - r.geom) - alb) * w;
    });
    let ch = zero(), step: StepElec | undefined;
    if (es && E) {
      const th = stepThermal(es, st.ta, res), w = (st.w * th.tf) / 1000, w25 = st.w / 1000;
      const el = electricalStep(lay, res, es, marginal, undefined, th.kV);
      step = el;
      // antes de la temperatura, a 25 °C: sin IAM, con IAM, y sin sombra con todo lo anterior (= el.ref a 25 °C)
      for (const s of es.strings) for (const mi of s.mods) { E.sis.nom += uniformMpp(res[mi].G0, es.cell).p * w25; E.sis.iam += uniformMpp(res[mi].Giam, es.cell).p * w25; }
      E.sis.c25 += el.ref * w25; E.sis.tcW += th.tc * el.ref * w25;
      // después del MPPT, con la potencia del instante (el recorte no es lineal)
      const ac = cadenaAC(el.actual * th.tf, es.sis);
      for (const k of ETAPAS_AC) E.sis[k] += ac[k] * w25;
      months[st.month - 1].ac += ac.ac * w25;
      E.ref += el.ref * w; E.irr += el.irr * w; E.modMpp += el.modMpp * w; E.free += el.free * w; E.actual += el.actual * w; E.noOpt += el.noOpt * w; E.allOpt += el.allOpt * w;
      el.strings.forEach((s, i) => {
        const S = E.strings[i]; S.actual += s.actual * w; S.modMpp += s.modMpp * w; S.irr += s.irr * w; S.ref += s.ref * w;
        if (s.actual > pmaxSeen[i]) { pmaxSeen[i] = s.actual; S.vmpMax = s.v; }
      });
      for (let i = 0; i < lay.modules.length; i++) {
        const M = E.mods[i]; M.mpp += el.modMppEach[i] * w; M.ref += el.modRef[i] * w; M.removeGain += el.removeGain[i] * w; M.optGain += el.optGain[i] * w; M.unshadeGain += el.unshadeGain[i] * w;
        const ap = -el.removeGain[i] * w;
        if (hasShade(res[i])) { M.hSombra += st.w; if (ap >= 0) M.suma += ap; else M.resta -= ap; } else { M.hSol += st.w; M.sol += ap; }
      }
      ch = { ref: el.ref * w, irr: el.irr * w, mod: el.modMpp * w, free: el.free * w, act: el.actual * w };
      const mc = months[st.month - 1].c; (Object.keys(ch) as (keyof Chain)[]).forEach(q => { mc[q] += ch[q]; });
    }
    // después de electricalStep, para reutilizar el MPP de los módulos con string
    applyModuleLoss(lay, res, es?.cell, step, es?.strings);
    accumulate(acc, res, st.w); accumulate(months[st.month - 1].acc, res, st.w);
    if (st.w <= 0.1) { const a = arrayStats(res); prof.push({ h: st.h, sombra: a.sombra, poa: a.poa, ...perdidas(ch) }); }
    if (onProgress && k % every === 0) onProgress(k / steps.length);
  });
  pmaxSeen = [];
  const monthsOut: MonthStat[] = months.map(mo => {
    const a = mo.acc, gb = a.reduce((s, x) => s + x.Gb, 0), gbs = a.reduce((s, x) => s + x.GbSh, 0);
    return { sombra: gb > 0 ? gbs / gb : 0, kwh: mo.c.act, ref: mo.c.ref, ac: mo.ac, ...perdidas(mo.c) };
  });
  const mods = summarize(acc);
  // módulos con string: misma curva IV, ponderada por energía (con temperatura) para que coincida con "Pérdida propia"
  if (E && es) {
    const enString = new Set(es.strings.flatMap(s => s.mods));
    mods.forEach((m, i) => { const em = E.mods[i]; if (em.ref > 0 && enString.has(i)) m.perdElec = Math.max(0, 1 - em.mpp / em.ref); });
  }
  return { mods, months: monthsOut, prof, elec: E, irr };
}

/** Cadena de pérdidas (fracciones de la energía sin sombra) a partir de las energías de cada escenario. */
export function perdidas(c: { ref: number; irr: number; mod: number; free: number; act: number }): Perdidas {
  if (!(c.ref > 0)) return { irr: 0, mod: 0, str: 0, win: 0 };
  return { irr: (c.ref - c.irr) / c.ref, mod: (c.irr - c.mod) / c.ref, str: (c.mod - c.free) / c.ref, win: (c.free - c.act) / c.ref };
}

function clearStep(sp: SimParams, y: number, m: number, d: number, h: number, w: number): Step | null {
  const pos = sunPosition(sp.lat, sp.lon, sp.tz, y, m, d, h);
  if (pos.el <= 0.5) return null;
  return { sv: sunVector(pos.el, pos.az), el: pos.el, irr: clearSky(pos.el), doy: dayOfYear(y, m, d), ta: 20, w, month: m, h };
}

export function simulateDay(lay: Layout, fdiff: Difusa, sp: SimParams, es: ElecSetup | null, y: number, m: number, d: number, dtMin = 5): DayResult {
  const steps: Step[] = [];
  for (let h = 0; h < 24; h += dtMin / 60) { const s = clearStep(sp, y, m, d, h + dtMin / 120, dtMin / 60); if (s) steps.push(s); }
  const r = run(lay, fdiff, sp, steps, es, true);
  return { kind: 'dia', mods: r.mods, prof: r.prof, elec: r.elec };
}

/** Pasos del año reducido con cielo despejado: 3 días representativos por mes, paso 15 min (pesos en horas del año). */
export function reducedYearSteps(sp: SimParams, y: number): Step[] {
  const dim = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], steps: Step[] = [];
  for (let mo = 1; mo <= 12; mo++) for (const dd of [5, 15, 25]) for (let h = 0; h < 24; h += 0.25) {
    const s = clearStep(sp, y, mo, dd, h + 0.125, (0.25 * dim[mo - 1]) / 3); if (s) steps.push(s);
  }
  return steps;
}
/** Clima mensual de un año horario (todas las horas del archivo) o, sin archivo, de los pasos de cielo despejado. */
export function climaMensual(w: Weather | null, steps: Step[]): ClimaMes {
  const ghi = Array<number>(12).fill(0), dhi = Array<number>(12).fill(0);
  if (!w) { for (const s of steps) { ghi[s.month - 1] += s.irr.ghi * s.w / 1000; dhi[s.month - 1] += s.irr.dhi * s.w / 1000; } return { ghi, dhi, ta: null }; }
  const ta = Array<number>(12).fill(0), n = Array<number>(12).fill(0), peso = pesosMes(w);
  w.m.forEach((m, i) => { ghi[m - 1] += w.ghi[i] * peso[m - 1] / 1000; dhi[m - 1] += w.dhi[i] * peso[m - 1] / 1000; ta[m - 1] += w.ta[i]; n[m - 1]++; });
  // el lector de clima pone 20 °C fijos cuando el archivo no trae temperatura: eso no es un dato
  return { ghi, dhi, ta: w.ta.every(x => x === 20) ? null : ta.map((x, i) => x / Math.max(1, n[i])) };
}
/** Año con clima horario: pasos con sol sobre el horizonte. Varios años en el archivo pesan como un año medio. */
export function weatherSteps(sp: SimParams, w: Weather): Step[] {
  const steps: Step[] = [], peso = pesosMes(w);
  for (let i = 0; i < w.ghi.length; i++) {
    if (w.ghi[i] <= 0) continue;
    const pos = sunPosition(sp.lat, sp.lon, 0, 2023, w.m[i], w.d[i], w.h[i]);
    if (pos.el <= 0.5) continue;
    steps.push({ sv: sunVector(pos.el, pos.az), el: pos.el, irr: { ghi: w.ghi[i], dni: w.dni[i], dhi: w.dhi[i] }, doy: dayOfYear(2023, w.m[i], w.d[i]), ta: w.ta[i], w: peso[w.m[i] - 1], month: w.m[i], h: w.h[i] });
  }
  return steps;
}

/** Año con cielo despejado: 3 días representativos por mes, paso 15 min. */
export function simulateYearClear(lay: Layout, fdiff: Difusa, sp: SimParams, es: ElecSetup | null, y: number, onProgress?: (f: number) => void): YearResult {
  const steps = reducedYearSteps(sp, y), r = run(lay, fdiff, sp, steps, es, true, onProgress);
  return { kind: 'anio', mods: r.mods, months: r.months, fuente: 'Cielo despejado', elec: r.elec, irr: r.irr, clima: climaMensual(null, steps),
    entradas: { real: false, periodo: null, paso: '15 min, 3 días representativos por mes', sub: sp.sub } };
}

/** Año con clima horario real (TMY de Explorador Solar, PVGIS, EPW...). 8760 horas. */
export function simulateYearWeather(lay: Layout, fdiff: Difusa, sp: SimParams, es: ElecSetup | null, w: Weather, onProgress?: (f: number) => void): YearResult {
  const steps = weatherSteps(sp, w), r = run(lay, fdiff, sp, steps, es, true, onProgress);
  return { kind: 'anio', mods: r.mods, months: r.months, fuente: `${w.fuente} · ${w.nombre}`, elec: r.elec, irr: r.irr, clima: climaMensual(w, steps),
    entradas: { real: true, periodo: w.periodo ?? null, paso: describirPaso(w), sub: sp.sub } };
}

/** Energía de toda la instalación (kWh del período) con y sin un módulo, y con optimizador en él. */
export interface PanelCompare { con: number; sin: number; opt: number; aporte: number; ref: number; /** aporte / energía del módulo sin sombra */ frac: number }
/** null si el módulo no está en un string. «Sin» deja los demás módulos en sus mismos strings. */
export function comparePanel(e: ElecResult, i: number): PanelCompare | null {
  const m = e.mods[i]; if (!m || !(m.mpp > 0) || !(m.ref > 0)) return null;
  return { con: e.actual, sin: e.actual + m.removeGain, opt: e.actual + m.optGain, aporte: -m.removeGain, ref: m.ref, frac: -m.removeGain / m.ref };
}

/** Pérdida total por sombra (1 − actual / sin sombra) y su desglose; solo cuenta los módulos en strings. null si no hay ninguno. */
export function perdidaTotal(e: ElecResult): (Perdidas & { total: number }) | null {
  return e.ref > 0 ? { total: 1 - e.actual / e.ref, ...perdidas({ ref: e.ref, irr: e.irr, mod: e.modMpp, free: e.free, act: e.actual }) } : null;
}

/** Una fila de la cadena completa de pérdidas: energía (kWh) después de esa pérdida. */
export interface FilaCadena {
  k: 'iam' | 'soil' | 'temp' | keyof Perdidas | 'mm' | 'lid' | 'cdc' | 'inv' | 'clip' | 'cac' | 'disp';
  nombre: string; kwh: number;
  /** sombra: las 4 filas de la cadena de sombra; supuesto: valor por defecto a calibrar; fisica: calculada por el modelo */
  tipo: 'fisica' | 'sombra' | 'supuesto';
}
/**
 * Cadena completa, de la energía DC a 25 °C con la irradiancia en el plano sin pérdidas (ini) a la energía AC (fin). Las
 * pérdidas de las filas (anterior − actual) suman ini − fin. Las 4 de sombra son las de perdidas(), sin cambios.
 */
export function cadenaCompleta(e: ElecResult): { ini: number; filas: FilaCadena[]; fin: number } {
  const s = e.sis;
  const filas: FilaCadena[] = [
    { k: 'iam', nombre: 'Reflexión (IAM)', kwh: s.iam, tipo: 'fisica' },
    { k: 'soil', nombre: 'Suciedad', kwh: s.c25, tipo: 'supuesto' },
    { k: 'temp', nombre: 'Temperatura de celda', kwh: e.ref, tipo: 'fisica' },
    { k: 'irr', nombre: 'Irradiancia bloqueada', kwh: e.irr, tipo: 'sombra' },
    { k: 'mod', nombre: 'Eléctrica dentro del módulo', kwh: e.modMpp, tipo: 'sombra' },
    { k: 'str', nombre: 'Mismatch entre módulos (string / MPPT)', kwh: e.free, tipo: 'sombra' },
    { k: 'win', nombre: 'Ventana de voltaje / seguimiento MPPT', kwh: e.actual, tipo: 'sombra' },
    { k: 'mm', nombre: 'Mismatch de fabricación', kwh: s.mm, tipo: 'supuesto' },
    { k: 'lid', nombre: 'LID y degradación', kwh: s.lid, tipo: 'supuesto' },
    { k: 'cdc', nombre: 'Cables DC', kwh: s.cdc, tipo: 'supuesto' },
    { k: 'inv', nombre: 'Inversor (eficiencia)', kwh: s.inv, tipo: 'supuesto' },
    { k: 'clip', nombre: 'Recorte a la potencia AC del inversor', kwh: s.clip, tipo: 'fisica' },
    { k: 'cac', nombre: 'Cables AC', kwh: s.cac, tipo: 'supuesto' },
    { k: 'disp', nombre: 'Disponibilidad', kwh: s.ac, tipo: 'supuesto' },
  ];
  return { ini: s.nom, filas, fin: s.ac };
}
/**
 * PR mensual y anual: E_AC / (H_plano · kWp), con H_plano la irradiación en el plano sin sombra (ni la del horizonte lejano)
 * de cada módulo en string, ponderada por su potencia. mods: módulos en strings; kw: potencia de un módulo (kWp).
 */
export function prMensual(Y: Pick<YearResult, 'months' | 'irr'>, mods: number[], kw: number): { mes: number[]; anual: number } {
  const hk = Array.from({ length: 12 }, (_, q) => mods.reduce((a, i) => a + (Y.irr[i]?.sinHz[q] ?? 0) * kw, 0));
  const mes = Y.months.map((m, q) => (hk[q] > 0 ? m.ac / hk[q] : 0)), H = hk.reduce((a, b) => a + b, 0);
  return { mes, anual: H > 0 ? Y.months.reduce((a, m) => a + m.ac, 0) / H : 0 };
}

/** Impacto de la sombra de un módulo sobre su string/MPPT (kWh del período). */
export interface ModImpact {
  /** lo que pierde el módulo solo, en su propio MPP, frente a sin sombra */
  propia: number;
  /** lo que el string ganaría si este módulo no tuviera sombra, descontada la pérdida propia */
  costo: number;
  /** energía del string con el módulo menos energía sin el módulo (puede ser negativa) */
  aporte: number;
  /** el costo en el string supera a la pérdida propia: el módulo arrastra a los demás */
  arrastra: boolean;
}
export function moduleImpact(m: Pick<ElecMod, 'mpp' | 'ref' | 'removeGain' | 'optGain' | 'unshadeGain'>): ModImpact {
  const propia = Math.max(0, m.ref - m.mpp), costo = m.unshadeGain - propia, aporte = -m.removeGain;
  // umbral de 0,5 % de la energía sin sombra del módulo para no marcar diferencias de redondeo
  return { propia, costo, aporte, arrastra: costo > propia && costo > 0.005 * m.ref };
}
