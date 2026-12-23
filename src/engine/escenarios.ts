// Escenarios del informe en energía AC, en dos pasos. Primero, sin agregar optimizadores: la configuración actual y sin el
// panel más sombreado; de ahí sale si conviene sacarlo. Después, los optimizadores (solo donde hay sombra o en todos) sobre la
// configuración que dejó el primer paso. Todos usan los mismos pasos del año y el mismo trazado de rayos.
import { computeStep, type Difusa, type Layout } from './engine';
import { electricalStep, nuevaMemo, stepThermal, uniformMpp, type ElecSetup } from './electrical';
import type { Umbral, Weather } from './project';
import { buscarOptimizadores } from './recommend';
import { cadenaAC, quedaBajoMppt, reducedYearSteps, stepOpts, weatherSteps, type SimParams, type Step } from './sim';

export type TipoEscenario = 'actual' | 'sin' | 'opt' | 'todos' | 'sinopt' | 'busqueda';
export interface EscenarioAC {
  tipo: TipoEscenario;
  /** sin: los módulos que se sacan · opt y todos: los que quedan con optimizador además de los actuales, sobre la configuración
   * del primer paso (sin el módulo `sacado`, si conviene sacarlo) */
  mods: number[];
  /** energía DC en el MPPT y energía AC final (kWh/año); null si al sacar el módulo el string queda bajo la ventana del MPPT */
  dc: number | null; ac: number | null;
}
export interface EscenariosInforme {
  /** energía AC sin ninguna sombra (cada módulo en su MPP) */
  refAc: number;
  filas: EscenarioAC[];
  /** primer paso, sin agregar optimizadores: módulo que conviene sacar, o null si ninguno */
  sacado: number | null;
  /** segundo paso, sobre la configuración del primero: módulos que recomienda la búsqueda, además de los que ya tienen
   * optimizador, y ganancia mínima exigida a cada uno (kWh/año) */
  recomendados: number[]; umbral: number;
  /** energía AC anual de un módulo promedio sin sombra */
  refMod: number;
  /** el optimizador elegido no es compatible con el panel: los escenarios con optimizador son los de uno que sí lo fuera */
  hipotetico: boolean;
  /** se evaluaron optimizadores (si no, solo el primer paso: sacar o no un panel) */
  optimizadores?: boolean;
  /**
   * Optimizador panel por panel, sobre la configuración del primer paso y sin los que ya tienen: primero los recomendados,
   * en el orden en que la búsqueda los agrega (cada ganancia es sobre los anteriores), y después los demás, cada uno con lo
   * que recuperaría sobre los recomendados. Ganancia en kWh/año: la de la búsqueda (año reducido) llevada al año completo
   * con la energía de un módulo sin sombra, así que es una estimación; el total recomendado se confirma en `filas`.
   */
  porPanel?: { mi: number; gain: number; vale: boolean }[];
}
/** Sombra desde la que un módulo entra en el escenario «optimizador solo en los sombreados» (pérdida eléctrica anual). */
export const SOMBRA_OPT = 0.05;
/** Sacar un módulo conviene si el sistema gana más que esta parte de la energía anual de un módulo sin sombra. */
export const GANA_SACAR = 0.005;

type Fila = EscenarioAC & { es: ElecSetup };

/**
 * perd: pérdida eléctrica anual de cada módulo (de la simulación del año). Se evalúa sacar el módulo más sombreado de cada
 * string que pase de SOMBRA_OPT (hasta 3) y siempre el más sombreado de todos.
 */
export function escenariosInforme(lay: Layout, fdiff: Difusa, sp: SimParams, es: ElecSetup, y: number, umbral: Umbral, clima: Weather | null, perd: number[], bloqueado: boolean, onProgress: (f: number) => void = () => {}, evaluarOpt = true): EscenariosInforme {
  const enString = es.strings.flatMap(s => s.mods), N = enString.length, vmp = uniformMpp(1000, es.cell).v;
  if (!N) return { refAc: 0, filas: [], sacado: null, recomendados: [], umbral: 0, refMod: 0, hipotetico: bloqueado, optimizadores: evaluarOpt, porPanel: [] };
  const desc = (ms: number[]) => [...ms].sort((a, b) => perd[b] - perd[a]), act = es.optimized;
  const steps = clima ? weatherSteps(sp, clima) : reducedYearSteps(sp, y);

  // ---------- paso 1: sin agregar optimizadores, ¿conviene sacar un panel? ----------
  const paso1: Fila[] = [], agrega = (tipo: TipoEscenario, mods: number[], cfg: ElecSetup) => { const f: Fila = { tipo, mods, dc: 0, ac: 0, es: cfg }; paso1.push(f); return f; };
  const actual = agrega('actual', [], es);
  if (act.length) agrega('sinopt', [], { ...es, optimized: [] });
  const sacar = [...new Set([desc(enString)[0], ...desc(es.strings.flatMap(s => desc(s.mods).slice(0, 1).filter(m => perd[m] > SOMBRA_OPT))).slice(0, 3)])].slice(0, 3);
  const sinFilas = sacar.map(m => {
    const s = es.strings.find(x => x.mods.includes(m))!;
    if (quedaBajoMppt(s.mods.length, vmp, es.mpptMin)) { const f: Fila = { tipo: 'sin', mods: [m], dc: null, ac: null, es }; paso1.push(f); return f; }
    const strings = es.strings.map(x => (x === s ? { ...x, mods: x.mods.filter(q => q !== m) } : x));
    // con un módulo menos, las pérdidas de los cables se refieren a la nueva potencia instalada
    return agrega('sin', [m], { ...es, strings, ...(es.sis ? { sis: { ...es.sis, pstc: es.sis.pstc * (N - 1) / N } } : {}) });
  });
  const busqueda = agrega('busqueda', [], { ...es, mpptGlobal: !(es.mpptGlobal ?? true) });
  const refAc = anio(lay, fdiff, sp, es, steps, paso1, actual, f => onProgress((evaluarOpt ? 0.3 : 1) * f)), refMod = refAc / N;
  const mejorSin = sinFilas.filter(f => f.ac != null).sort((a, b) => b.ac! - a.ac!)[0];
  const quitar = mejorSin && mejorSin.ac! - actual.ac! > GANA_SACAR * refMod ? mejorSin : null, sacado = quitar ? quitar.mods[0] : null;
  // sin optimizadores (se decidió no considerarlos): solo el primer paso
  if (!evaluarOpt) {
    const filas = [...paso1.filter(f => f !== busqueda), busqueda];
    return { refAc, filas: filas.map(({ tipo, mods, dc, ac }) => ({ tipo, mods, dc, ac })), sacado, recomendados: [], umbral: 0, refMod, hipotetico: bloqueado, optimizadores: false, porPanel: [] };
  }

  // ---------- paso 2: optimizadores sobre la configuración que dejó el paso 1 ----------
  const base = quitar ? quitar.es : es, baseString = base.strings.flatMap(s => s.mods);
  const esOpt = bloqueado ? { ...base, optPmax: Infinity } : base;
  const busca = buscarOptimizadores(lay, fdiff, sp, esOpt, y, umbral, f => onProgress(0.3 + 0.3 * f), refMod);
  const nuevos = (ms: number[]) => ms.filter(m => !act.includes(m)).sort((a, b) => a - b);
  const recomendados = nuevos(busca.pasos.map(p => p.mi)), paso2: Fila[] = [], vistos = new Set<string>();
  const conOpt = (tipo: 'opt' | 'todos', ms: number[]) => {
    const k = ms.join(); if (!ms.length || vistos.has(k)) return;
    vistos.add(k); paso2.push({ tipo, mods: ms, dc: 0, ac: 0, es: { ...esOpt, optimized: [...act, ...ms] } });
  };
  conOpt('opt', nuevos([desc(baseString)[0]])); conOpt('opt', recomendados); conOpt('opt', nuevos(baseString.filter(m => perd[m] > SOMBRA_OPT))); conOpt('todos', nuevos(baseString));
  anio(lay, fdiff, sp, es, steps, paso2, null, f => onProgress(0.6 + 0.4 * f));

  // panel por panel: la ganancia de la búsqueda (año reducido, DC) se lleva al año completo con la energía de un módulo sin sombra
  const escala = busca.refMod > 0 ? refMod / busca.refMod : 1, sinAct = (p: { mi: number }) => !act.includes(p.mi);
  const porPanel = [...busca.pasos.filter(sinAct).map(p => ({ mi: p.mi, gain: p.gain * escala, vale: true })), ...busca.resto.filter(sinAct).map(p => ({ mi: p.mi, gain: p.gain * escala, vale: false }))];

  // en la tabla: el paso 1, el 2 y al final la búsqueda global
  const filas = [...paso1.filter(f => f !== busqueda), ...paso2, busqueda];
  return { refAc, filas: filas.map(({ tipo, mods, dc, ac }) => ({ tipo, mods, dc, ac })), sacado, recomendados, umbral: busca.umbral, refMod, hipotetico: bloqueado, optimizadores: true, porPanel };
}

/** Suma en cada fila su energía DC y AC del año; si se pasa la fila actual, devuelve también la energía AC sin sombra. */
function anio(lay: Layout, fdiff: Difusa, sp: SimParams, es: ElecSetup, steps: Step[], filas: Fila[], actual: Fila | null, onProgress: (f: number) => void): number {
  const every = Math.max(1, Math.floor(steps.length / 25));
  let refAc = 0;
  steps.forEach((st, k) => {
    const res = computeStep(lay, st.sv, st.irr, fdiff, stepOpts(sp, st)), th = stepThermal(es, st.ta, res), w = st.w / 1000;
    // las filas del instante comparten las curvas de los strings que no cambian
    const memo = nuevaMemo();
    for (const f of filas) {
      if (f.dc == null || f.ac == null) continue;
      const el = electricalStep(lay, res, f.es, false, undefined, th.kV, { memo, soloActual: true }), p = el.actual * th.tf;
      f.dc += p * w; f.ac += cadenaAC(p, f.es.sis).ac * w;
      if (f === actual) refAc += cadenaAC(el.ref * th.tf, es.sis).ac * w;
    }
    if (k % every === 0) onProgress(k / steps.length);
  });
  return refAc;
}
