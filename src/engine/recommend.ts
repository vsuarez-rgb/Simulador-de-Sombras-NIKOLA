// Recomendación de optimizadores: algoritmo voraz sobre el año reducido y confirmación con el año completo.
import { computeStep, type Difusa, type Layout, type ModStep } from './engine';
import { electricalStep, nuevaMemo, stepThermal, type ElecSetup } from './electrical';
import { umbralKwh, type Umbral, type Weather } from './project';
import { reducedYearSteps, stepOpts, weatherSteps, type SimParams, type Step } from './sim';

export interface RecPaso { mi: number; gain: number }
/** Energía anual (kWh DC) de cada escenario, calculada en una misma corrida del año completo. */
export interface Escenarios { ref: number; noOpt: number; actual: number; rec: number; allOpt: number }
export interface RecResult {
  /** optimizadores en el orden en que se agregaron, con su ganancia marginal anual (kWh/año, año reducido) */
  pasos: RecPaso[];
  /** mejor siguiente candidato, que quedó bajo el umbral */
  siguiente: RecPaso | null;
  /** umbral usado (kWh/año por optimizador) y energía anual sin sombra de un módulo (año reducido) */
  umbral: number; refMod: number;
  /** escenarios confirmados con el año completo */
  esc: Escenarios;
  fuente: string;
}

/** Pasos con su trazado de rayos y su peso en kWh por W (incluye el factor de temperatura). */
function prepare(lay: Layout, fdiff: Difusa, sp: SimParams, es: ElecSetup, steps: Step[], onProgress: (f: number) => void) {
  const R: ModStep[][] = [], W: number[] = [], KV: number[] = [], every = Math.max(1, Math.floor(steps.length / 25));
  steps.forEach((st, k) => {
    const res = computeStep(lay, st.sv, st.irr, fdiff, stepOpts(sp, st));
    const th = stepThermal(es, st.ta, res);
    R.push(res); W.push((st.w * th.tf) / 1000); KV.push(th.kV);
    if (k % every === 0) onProgress(k / steps.length);
  });
  return { R, W, KV };
}

/**
 * Voraz: en cada paso agrega un optimizador al módulo con mayor ganancia marginal anual y recalcula
 * (las ganancias interactúan dentro del string). Se detiene cuando la mejor ganancia queda bajo el umbral.
 * La búsqueda usa el año reducido (3 días por mes, 15 min); el resultado se confirma con el año completo
 * (clima horario si hay, si no el año despejado).
 * resto: los módulos que quedaron sin optimizador, con la ganancia que tendría cada uno sobre los ya elegidos (mayor primero).
 * refReal: energía anual de un módulo sin sombra en el año completo (kWh). Con ella el umbral se entiende en kWh del año
 * completo y se lleva al año reducido con la misma proporción que la energía de un módulo; se devuelve en kWh del año completo.
 */
export function buscarOptimizadores(lay: Layout, fdiff: Difusa, sp: SimParams, es: ElecSetup, y: number, umbral: Umbral, onProgress: (f: number) => void = () => {}, refReal?: number): Pick<RecResult, 'pasos' | 'siguiente' | 'umbral' | 'refMod'> & { resto: RecPaso[] } {
  const strung = es.strings.flatMap(s => s.mods), N = lay.modules.length;
  const red = prepare(lay, fdiff, sp, es, reducedYearSteps(sp, y), f => onProgress(0.25 * f));
  // las curvas de cada instante no cambian entre iteraciones: solo cambian los optimizadores
  const opt = new Set<number>(), pasos: RecPaso[] = [], memos = red.R.map(nuevaMemo);
  let refMod = 0, u = Infinity, uOut = Infinity, siguiente: RecPaso | null = null, resto: RecPaso[] = [];
  for (let it = 0; it < strung.length; it++) {
    const gains = new Float64Array(N);
    let refTot = 0;
    red.R.forEach((res, t) => {
      const el = electricalStep(lay, res, es, 'opt', opt, red.KV[t], { memo: memos[t], soloActual: true }), w = red.W[t];
      for (const mi of strung) { gains[mi] += el.optGain[mi] * w; if (it === 0) refTot += el.modRef[mi] * w; }
    });
    if (it === 0) {
      refMod = refTot / Math.max(1, strung.length);
      if (refReal && refReal > 0) { uOut = umbralKwh(umbral, refReal); u = (uOut * refMod) / refReal; } else u = uOut = umbralKwh(umbral, refMod);
    }
    let best: RecPaso | null = null;
    for (const mi of strung) if (!opt.has(mi) && (!best || gains[mi] > best.gain)) best = { mi, gain: gains[mi] };
    onProgress(0.25 + 0.75 * Math.min(1, (it + 1) / Math.max(1, strung.length)));
    if (!best || best.gain < u) {
      siguiente = best;
      resto = strung.filter(mi => !opt.has(mi)).map(mi => ({ mi, gain: gains[mi] })).sort((a, b) => b.gain - a.gain);
      break;
    }
    pasos.push(best); opt.add(best.mi);
  }
  return { pasos, siguiente, umbral: uOut, refMod, resto };
}
/** Búsqueda de optimizadores y sus escenarios con el año completo. */
export function recommend(lay: Layout, fdiff: Difusa, sp: SimParams, es: ElecSetup, y: number, umbral: Umbral, clima: Weather | null, onProgress: (f: number) => void = () => {}): RecResult {
  const { pasos, siguiente, umbral: u, refMod } = buscarOptimizadores(lay, fdiff, sp, es, y, umbral, f => onProgress(0.8 * f)), opt = new Set(pasos.map(x => x.mi));
  onProgress(0.8);
  // confirmación: un solo trazado de rayos para todos los escenarios
  const full = clima ? weatherSteps(sp, clima) : reducedYearSteps(sp, y);
  const esc: Escenarios = { ref: 0, noOpt: 0, actual: 0, rec: 0, allOpt: 0 }, every = Math.max(1, Math.floor(full.length / 20));
  full.forEach((st, k) => {
    const res = computeStep(lay, st.sv, st.irr, fdiff, stepOpts(sp, st));
    const th = stepThermal(es, st.ta, res), w = (st.w * th.tf) / 1000, kV = th.kV;
    const memo = nuevaMemo(), a = electricalStep(lay, res, es, false, undefined, kV, { memo }), b = electricalStep(lay, res, es, false, opt, kV, { memo, soloActual: true });
    esc.ref += a.ref * w; esc.noOpt += a.noOpt * w; esc.actual += a.actual * w; esc.allOpt += a.allOpt * w; esc.rec += b.actual * w;
    if (k % every === 0) onProgress(0.8 + (0.2 * k) / full.length);
  });
  return { pasos, siguiente, umbral: u, refMod, esc, fuente: clima ? `${clima.fuente} · ${clima.nombre}` : 'Cielo despejado' };
}
