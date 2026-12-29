// Simulación rápida: producción de un campo sin sombras cercanas a partir de ubicación, orientación, inclinación y potencia.
// Entrega lo mismo que el informe pvPlanner de Solargis (clima mensual, irradiación en el plano, energía, cadena de
// pérdidas e inclinación óptima) con el mismo sol, transposición, IAM, celda y temperatura que la simulación completa.
import { computeStep, D2R, diffuseShading, type Horizonte, type Layout, type V3 } from './engine';
import { cellTempPvsyst, fitCell, uniformMpp, type ModuleElec } from './electrical';
import type { PerfilHorizonte, UC_MONTAJE, Weather } from './project';
import { climaMensual, stepOpts, weatherSteps, type ClimaMes, type SimParams, type Step } from './sim';

export interface EntradaRapida {
  lat: number; lon: number;
  /** azimut (0 = norte, horario) e inclinación del plano (°) */
  az: number; tilt: number;
  /** potencia instalada (kWp) */
  kwp: number;
  modulo: ModuleElec & { largo: number; ancho: number };
  /** coeficiente térmico del montaje (W/m²·K), como en la simulación completa */
  uc: number;
  albedo: number;
  /** fracciones: otras pérdidas DC (suciedad, mismatch, cables…), eficiencia del inversor, pérdidas AC y disponibilidad */
  perdDc: number; etaInv: number; perdAc: number; disponibilidad: number;
}
/** Pérdidas con que Nikola pedía los informes en Solargis (18 de 21 revisados el 23-12-2026). */
export const PERDIDAS_RAPIDA = { perdDc: 0.15, etaInv: 0.975, perdAc: 0.015, disponibilidad: 0.99 };

export type EtapaRapida = 'horizonte' | 'reflexion' | 'modulo' | 'dc' | 'inversor' | 'ac' | 'disponibilidad';
export interface ResultadoRapido {
  clima: ClimaMes;
  /** irradiación mensual en el plano, con el horizonte lejano descontado (kWh/m²), y pérdida por horizonte (fracción) */
  gti: number[]; perdHorizonte: number[];
  /** energía específica por mes (kWh/kWp) y PR del mes (fracción) */
  esp: number[]; pr: number[];
  anual: { ghi: number; gti: number; esp: number; kwh: number; pr: number; ta: number | null };
  /** irradiación en el plano sin horizonte (punto de partida) y energía específica después de cada pérdida */
  entrada: number; cadena: { k: EtapaRapida; v: number; perd: number }[];
  optimo: Optimo;
}
export interface Optimo {
  /** inclinación con más irradiación anual para el azimut elegido, y con cualquier azimut */
  tilt: number; gti: number; mejorAz: number; mejorTilt: number; mejorGti: number; horizontal: number;
  /** inclinaciones [mín, máx] que pierden menos de 1 % frente a la óptima */
  rango: [number, number];
  /** irradiación anual (kWh/m²) para cada grado de inclinación, de 0 a TILT_BUSCA, con el azimut elegido */
  curva: number[];
}
export const TILT_BUSCA = 60;
const suma = (a: number[]) => a.reduce((s, x) => s + x, 0);

/** Un módulo solo, sin obstáculos, mirando hacia `az` con inclinación `tilt`. */
function plano(az: number, tilt: number): Layout {
  const a = az * D2R, t = tilt * D2R, u: V3 = [Math.cos(a), 0, Math.sin(a)], v: V3 = [-Math.sin(a) * Math.cos(t), Math.sin(t), Math.cos(a) * Math.cos(t)];
  const n: V3 = [Math.sin(a) * Math.sin(t), Math.cos(t), -Math.cos(a) * Math.sin(t)];
  return { tables: [{ id: 0, field: 0, P: [0, 0, 0], u, v, n, W: 1, L: 1 }], modules: [{ id: '1', key: '1', field: 0, table: 0, a0: 0, b0: 0, mw: 1, ml: 1, nu: 1, nv: 1, portrait: true }], prims: [] };
}
function irradiacion(sp: SimParams, steps: Step[], az: number, tilt: number): number {
  const lay = plano(az, tilt), fd = diffuseShading(lay, sp.horizon);
  let s = 0; for (const st of steps) s += computeStep(lay, st.sv, st.irr, fd, { ...stepOpts(sp, st), iam: false })[0].Gef0 * st.w;
  return s / 1000;
}

export function orientacionOptima(sp: SimParams, steps: Step[], az: number): Optimo {
  const curva: number[] = []; for (let t = 0; t <= TILT_BUSCA; t++) curva.push(irradiacion(sp, steps, az, t));
  const gti = Math.max(...curva), tilt = curva.indexOf(gti);
  // cualquier azimut: ascenso por coordenadas desde el ecuador, con pasos cada vez más finos (la función tiene un solo máximo)
  let a = sp.lat < 0 ? 0 : 180, t = Math.round(Math.min(TILT_BUSCA, Math.abs(sp.lat) * 0.8)), g = irradiacion(sp, steps, a, t);
  for (const paso of [10, 5, 2, 1]) for (let sigue = true; sigue;) {
    sigue = false;
    for (const [da, dt] of [[paso, 0], [-paso, 0], [0, paso], [0, -paso]]) {
      const t2 = t + dt; if (t2 < 0 || t2 > TILT_BUSCA) continue;
      const g2 = irradiacion(sp, steps, a + da, t2); if (g2 > g + 1e-6) { g = g2; a += da; t = t2; sigue = true; }
    }
  }
  return { tilt, gti, mejorAz: ((a % 360) + 360) % 360, mejorTilt: t, mejorGti: g, horizontal: curva[0], rango: [curva.findIndex(x => x >= 0.99 * gti), curva.length - 1 - [...curva].reverse().findIndex(x => x >= 0.99 * gti)], curva };
}

export function simularRapido(e: EntradaRapida, w: Weather, horizonte: Horizonte | null): ResultadoRapido {
  const sp: SimParams = { lat: e.lat, lon: e.lon, tz: 0, albedo: e.albedo, sub: 1, horizon: horizonte }, steps = weatherSteps(sp, w);
  const lay = plano(e.az, e.tilt), fd = diffuseShading(lay, horizonte), cel = fitCell(e.modulo), pstc = uniformMpp(1000, cel).p, eta = e.modulo.pmax / (1000 * e.modulo.largo * e.modulo.ancho);
  const doce = () => Array<number>(12).fill(0), nh = doce(), gti = doce(), iam = doce(), dc = doce();
  for (const st of steps) {
    const r = computeStep(lay, st.sv, st.irr, fd, stepOpts(sp, st))[0], q = st.month - 1, k = st.w / 1000, g = r.Gbc + r.Gdu;
    nh[q] += r.G0nh * k; gti[q] += r.Gef0 * k; iam[q] += g * k;
    // potencia por kWp: irradiancia baja (curva de la celda) y temperatura
    dc[q] += (uniformMpp(g, cel).p / pstc) * (1 + (e.modulo.gammaP / 100) * (cellTempPvsyst(st.ta, g, e.uc, eta) - 25)) * 1000 * k;
  }
  const kSis = (1 - e.perdDc) * e.etaInv * (1 - e.perdAc) * e.disponibilidad, esp = dc.map(x => x * kSis);
  const clima = climaMensual(w, steps), entrada = suma(nh), G = suma(gti), I = suma(iam), D = suma(dc);
  const vs: [EtapaRapida, number][] = [['horizonte', G], ['reflexion', I], ['modulo', D]];
  for (const [k, f] of [['dc', 1 - e.perdDc], ['inversor', e.etaInv], ['ac', 1 - e.perdAc], ['disponibilidad', e.disponibilidad]] as [EtapaRapida, number][]) vs.push([k, vs[vs.length - 1][1] * f]);
  const E = suma(esp), dias = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return {
    clima, gti, perdHorizonte: nh.map((x, i) => (x > 0 ? 1 - gti[i] / x : 0)), esp, pr: esp.map((x, i) => (nh[i] > 0 ? x / nh[i] : 0)),
    anual: { ghi: suma(clima.ghi), gti: G, esp: E, kwh: E * e.kwp, pr: entrada > 0 ? E / entrada : 0, ta: clima.ta && suma(clima.ta.map((x, i) => x * dias[i])) / 365 },
    entrada, cadena: vs.map(([k, v], i) => { const a = i ? vs[i - 1][1] : entrada; return { k, v, perd: a > 0 ? 1 - v / a : 0 }; }),
    optimo: orientacionOptima(sp, steps, e.az),
  };
}

/** Datos escritos en la simulación de generación (porcentajes, no fracciones). */
export interface FormGeneracion { coord: string; kwp: number; panel: string; montaje: keyof typeof UC_MONTAJE; az: number; tilt: number; optima: boolean; dc: number; inv: number; ac: number; disp: number }
/** Simulación de generación guardada en el proyecto: lo escrito y el último resultado. */
export interface Generacion {
  v: 1; f: FormGeneracion; origen: 'pvgis' | 'archivo';
  out: { f: FormGeneracion; e: EntradaRapida; r: ResultadoRapido; clima: string; horizonte: PerfilHorizonte | null } | null;
  /** el simulador de sombras ya recibió estos datos */
  pasado?: boolean;
}
