// Escenarios del informe en energía AC: la configuración actual, sin el panel más sombreado, con optimizadores solo donde
// hay sombra o en todos, y con o sin búsqueda global del MPPT. Todos usan los mismos pasos y el mismo trazado de rayos.
import { computeStep, type Layout } from './engine';
import { electricalStep, stepThermal, uniformMpp, type ElecSetup } from './electrical';
import type { Umbral, Weather } from './project';
import { buscarOptimizadores } from './recommend';
import { cadenaAC, quedaBajoMppt, reducedYearSteps, stepOpts, weatherSteps, type SimParams } from './sim';

export type TipoEscenario = 'actual' | 'sin' | 'opt' | 'todos' | 'sinopt' | 'busqueda';
export interface EscenarioAC {
  tipo: TipoEscenario;
  /** sin: los módulos que se sacan · opt y todos: los que quedan con optimizador además de los actuales */
  mods: number[];
  /** energía DC en el MPPT y energía AC final (kWh/año); null si al sacar el módulo el string queda bajo la ventana del MPPT */
  dc: number | null; ac: number | null;
}
export interface EscenariosInforme {
  /** energía AC sin ninguna sombra (cada módulo en su MPP) */
  refAc: number;
  filas: EscenarioAC[];
  /** módulos que recomienda la búsqueda, además de los que ya tienen optimizador, y ganancia mínima exigida a cada uno (kWh/año) */
  recomendados: number[]; umbral: number;
  /** energía AC anual de un módulo promedio sin sombra */
  refMod: number;
  /** el optimizador elegido no es compatible con el panel: los escenarios con optimizador son los de uno que sí lo fuera */
  hipotetico: boolean;
}
/** Sombra desde la que un módulo entra en el escenario «optimizador solo en los sombreados» (pérdida eléctrica anual). */
export const SOMBRA_OPT = 0.05;

/**
 * perd: pérdida eléctrica anual de cada módulo (de la simulación del año). Se evalúa sacar el módulo más sombreado de cada
 * string que pase de SOMBRA_OPT (hasta 3) y siempre el más sombreado de todos.
 */
export function escenariosInforme(lay: Layout, fdiff: number[], sp: SimParams, es: ElecSetup, y: number, umbral: Umbral, clima: Weather | null, perd: number[], bloqueado: boolean, onProgress: (f: number) => void = () => {}): EscenariosInforme {
  const enString = es.strings.flatMap(s => s.mods), N = enString.length, vmp = uniformMpp(1000, es.cell).v;
  if (!N) return { refAc: 0, filas: [], recomendados: [], umbral: 0, refMod: 0, hipotetico: bloqueado };
  const desc = (ms: number[]) => [...ms].sort((a, b) => perd[b] - perd[a]), act = es.optimized, esOpt = bloqueado ? { ...es, optPmax: Infinity } : es;
  const busca = buscarOptimizadores(lay, fdiff, sp, esOpt, y, umbral, f => onProgress(0.6 * f));

  // ---------- qué escenarios se calculan ----------
  const nuevos = (ms: number[]) => ms.filter(m => !act.includes(m)).sort((a, b) => a - b);
  const recomendados = nuevos(busca.pasos.map(p => p.mi)), peor = desc(enString)[0];
  const filas: (EscenarioAC & { es: ElecSetup })[] = [], vistos = new Set<string>();
  const agrega = (tipo: TipoEscenario, mods: number[], cfg: ElecSetup) => filas.push({ tipo, mods, dc: 0, ac: 0, es: cfg });
  const conOpt = (tipo: 'opt' | 'todos', ms: number[]) => {
    const k = ms.join(); if (!ms.length || vistos.has(k)) return;
    vistos.add(k); agrega(tipo, ms, { ...esOpt, optimized: [...act, ...ms] });
  };
  agrega('actual', [], es);
  if (act.length) agrega('sinopt', [], { ...es, optimized: [] });
  const sacar = [...new Set([peor, ...desc(es.strings.flatMap(s => desc(s.mods).slice(0, 1).filter(m => perd[m] > SOMBRA_OPT))).slice(0, 3)])].slice(0, 3);
  for (const m of sacar) {
    const s = es.strings.find(x => x.mods.includes(m))!;
    if (quedaBajoMppt(s.mods.length, vmp, es.mpptMin)) { filas.push({ tipo: 'sin', mods: [m], dc: null, ac: null, es }); continue; }
    const strings = es.strings.map(x => (x === s ? { ...x, mods: x.mods.filter(q => q !== m) } : x));
    // con un módulo menos, las pérdidas de los cables se refieren a la nueva potencia instalada
    agrega('sin', [m], { ...es, strings, ...(es.sis ? { sis: { ...es.sis, pstc: es.sis.pstc * (N - 1) / N } } : {}) });
  }
  conOpt('opt', nuevos([peor])); conOpt('opt', recomendados); conOpt('opt', nuevos(enString.filter(m => perd[m] > SOMBRA_OPT))); conOpt('todos', nuevos(enString));
  agrega('busqueda', [], { ...es, mpptGlobal: !(es.mpptGlobal ?? true) });

  // ---------- año ----------
  const steps = clima ? weatherSteps(sp, clima) : reducedYearSteps(sp, y), every = Math.max(1, Math.floor(steps.length / 25));
  let refAc = 0;
  steps.forEach((st, k) => {
    const res = computeStep(lay, st.sv, st.irr, fdiff, stepOpts(sp, st)), th = stepThermal(es, st.ta, res), w = st.w / 1000;
    for (const f of filas) {
      if (f.dc == null || f.ac == null) continue;
      const el = electricalStep(lay, res, f.es, false, undefined, th.kV), p = el.actual * th.tf;
      f.dc += p * w; f.ac += cadenaAC(p, f.es.sis).ac * w;
      if (f.tipo === 'actual') refAc += cadenaAC(el.ref * th.tf, es.sis).ac * w;
    }
    if (k % every === 0) onProgress(0.6 + (0.4 * k) / steps.length);
  });
  return { refAc, filas: filas.map(({ tipo, mods, dc, ac }) => ({ tipo, mods, dc, ac })), recomendados, umbral: busca.umbral, refMod: refAc / N, hipotetico: bloqueado };
}
