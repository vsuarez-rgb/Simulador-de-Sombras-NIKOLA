// Catálogo de paneles (cubicador EMAT) y de optimizadores, con la regla de compatibilidad entre ambos.
import type { ElecConfig, ModuleSpec } from './project';

export interface PanelCat extends Omit<ModuleSpec, 'gap' | 'modelo'> {
  id: string; nombre: string; parte: string;
  /** NOCT no indicado en la ficha: se usa 45 °C y queda editable */
  noctSupuesto?: boolean;
}
const p = (x: PanelCat) => x;
/** Paneles half-cut que usa Nikola. Medidas en m, coeficientes en %/°C, bifacialidad 0 = monofacial. */
export const PANELES: PanelCat[] = [
  p({ id: 'jinko-445-b', nombre: 'Jinko 445 Black', parte: 'JKM445N-54HL4R-B', tipo: 'half', celdas: 108, largo: 1.762, ancho: 1.134, pmax: 445, voc: 39.77, isc: 13.87, vmp: 33.19, imp: 13.41, gammaP: -0.29, betaVoc: -0.25, noct: 45, bifacial: 0 }),
  p({ id: 'jinko-465-db', nombre: 'Jinko 465', parte: 'JKM465N-48HL4M-DB', tipo: 'half', celdas: 96, largo: 1.762, ancho: 1.134, pmax: 465, voc: 36.55, isc: 15.91, vmp: 30.94, imp: 15.03, gammaP: -0.29, betaVoc: -0.25, noct: 45, noctSupuesto: true, bifacial: 0 }),
  p({ id: 'jinko-585', nombre: 'Jinko 585', parte: 'JKM585N-72HL4-V', tipo: 'half', celdas: 144, largo: 2.278, ancho: 1.134, pmax: 585, voc: 51.16, isc: 14.55, vmp: 42.52, imp: 13.76, gammaP: -0.29, betaVoc: -0.25, noct: 45, bifacial: 0 }),
  p({ id: 'jinko-585-bdv', nombre: 'Jinko 585 Bifacial', parte: 'JKM585N-72HL4-BDV', tipo: 'half', celdas: 144, largo: 2.278, ancho: 1.134, pmax: 585, voc: 52.7, isc: 14.01, vmp: 44.02, imp: 13.29, gammaP: -0.29, betaVoc: -0.25, noct: 45, noctSupuesto: true, bifacial: 0.8 }),
  p({ id: 'jinko-590-bdv', nombre: 'Jinko 590 Bifacial', parte: 'JKM590N-72HL4-BDV', tipo: 'half', celdas: 144, largo: 2.278, ancho: 1.134, pmax: 590, voc: 52.9, isc: 14.07, vmp: 44.17, imp: 13.36, gammaP: -0.29, betaVoc: -0.25, noct: 45, noctSupuesto: true, bifacial: 0.8 }),
  p({ id: 'trina-710-bif', nombre: 'Trina 710 Bifacial', parte: 'TSM-710NEG21C.20', tipo: 'half', celdas: 132, largo: 2.384, ancho: 1.303, pmax: 710, voc: 49.0, isc: 18.4, vmp: 40.9, imp: 17.36, gammaP: -0.29, betaVoc: -0.24, noct: 43, bifacial: 0.8 }),
  p({ id: 'trina-720', nombre: 'Trina 720', parte: 'TSM-720NEG21C.20', tipo: 'half', celdas: 132, largo: 2.384, ancho: 1.303, pmax: 720, voc: 49.4, isc: 18.49, vmp: 41.3, imp: 17.44, gammaP: -0.29, betaVoc: -0.24, noct: 43, bifacial: 0.8 }),
  p({ id: 'jinko-730-bdv', nombre: 'Jinko 730 Bifacial', parte: 'JKM730N-66HL5-BDV', tipo: 'half', celdas: 132, largo: 2.384, ancho: 1.303, pmax: 730, voc: 49.36, isc: 18.81, vmp: 41.11, imp: 17.76, gammaP: -0.29, betaVoc: -0.25, noct: 45, noctSupuesto: true, bifacial: 0.8 }),
];
export const PANEL_DEFAULT = 'jinko-585';
export const panelById = (id: string) => PANELES.find(x => x.id === id);
/** Datos del catálogo listos para el proyecto (la separación entre módulos no se toca). */
export function panelSpec(c: PanelCat, gap: number): ModuleSpec {
  const { id, nombre: _n, parte: _p, noctSupuesto: _s, ...rest } = c; // eslint-disable-line @typescript-eslint/no-unused-vars
  return { ...rest, gap, modelo: id };
}

// ---------- Optimizadores ----------
export interface OptimizerSpec {
  id: string; nombre: string;
  /** a quién confirmar cuando el panel queda al límite */
  marca: string;
  /** potencia nominal (W) y tolerancia (fracción) */
  pnom: number; tolP: number;
  /** corriente de cortocircuito máxima de entrada (A) y voltaje máximo de entrada (V) */
  iscMax: number; vinMax: number;
  /** eficiencia (0–1) */
  eta: number;
  /** precio de referencia del equipo, sin instalación (CLP); se puede cambiar al generar el informe */
  precio?: number;
}
export const OPTIMIZADORES: OptimizerSpec[] = [
  { id: 'huawei-600w-p', nombre: 'Huawei SUN2000-600W-P', marca: 'Huawei', pnom: 600, tolP: 0.05, iscMax: 14.5, vinMax: 80, eta: 0.99 },
  // fichas Huawei: la P2 admite Isc de 14,5 A; la P, 13 A. Precio dado por Nikola el 22-12-2026 para el «Smart PV Optimizer 450Wp»
  { id: 'huawei-450w-p2', nombre: 'Huawei SUN2000-450W-P2', marca: 'Huawei', pnom: 450, tolP: 0.05, iscMax: 14.5, vinMax: 80, eta: 0.99, precio: 34488 },
  { id: 'huawei-450w-p', nombre: 'Huawei SUN2000-450W-P', marca: 'Huawei', pnom: 450, tolP: 0.05, iscMax: 13, vinMax: 80, eta: 0.99, precio: 34488 },
  { id: 'generico', nombre: 'Genérico', marca: 'el fabricante', pnom: 600, tolP: 0.05, iscMax: 15, vinMax: 80, eta: 0.99 },
];
export const OPT_DEFAULT = 'huawei-600w-p';
/** Tolerancia de la zona «al límite» sobre el Isc máximo del optimizador. */
export const ISC_MARGEN = 0.05;

const dec = (x: number) => String(x).replace('.', ',');
export type Compat = { nivel: 'ok' | 'limite' | 'bloqueado'; motivos: string[]; notas: string[] };
/**
 * Compatibilidad panel–optimizador.
 *  - Bloqueado: Pmax > Pnom × (1 + tol), Isc > Isc,máx × 1,05 o Voc en frío > Vin,máx.
 *  - Al límite: Isc,máx < Isc ≤ Isc,máx × 1,05.
 * `inclinada`: hay campos sobre estructura inclinada (la cara trasera de un bifacial sube el Isc).
 */
export function compatibilidad(m: ModuleSpec, o: OptimizerSpec, opts: { tMin?: number; inclinada?: boolean } = {}): Compat {
  const motivos: string[] = [], notas: string[] = [];
  let nivel: Compat['nivel'] = 'ok';
  const pmaxOk = o.pnom * (1 + o.tolP), iscLim = o.iscMax * (1 + ISC_MARGEN);
  if (m.pmax > pmaxOk) { nivel = 'bloqueado'; motivos.push(`Pmax del panel ${m.pmax} W sobre el máximo del optimizador (${o.pnom} W + ${Math.round(o.tolP * 100)} % = ${pmaxOk.toFixed(0)} W)`); }
  if (m.isc > iscLim) { nivel = 'bloqueado'; motivos.push(`Isc del panel ${m.isc} A sobre el máximo del optimizador (${o.iscMax} A + ${Math.round(ISC_MARGEN * 100)} % = ${iscLim.toFixed(2)} A)`); }
  else if (m.isc > o.iscMax) {
    if (nivel === 'ok') nivel = 'limite';
    motivos.push(`Isc sobre el máximo de ${o.marca} (${dec(o.iscMax)} A); confirmar con ${o.marca} o el distribuidor`);
  }
  const vocFrio = vocCold(m, opts.tMin ?? -5);
  if (vocFrio > o.vinMax) { nivel = 'bloqueado'; motivos.push(`Voc en frío ≈ ${vocFrio.toFixed(1)} V sobre la entrada máxima del optimizador (${o.vinMax} V)`); }
  if (m.bifacial > 0 && opts.inclinada) notas.push('Panel bifacial sobre estructura inclinada: la cara trasera puede subir el Isc sobre el límite del optimizador aunque el de ficha esté bajo él.');
  return { nivel, motivos, notas };
}
/** Voc a la temperatura mínima de celda (por defecto −5 °C) con el coeficiente βVoc del panel. */
export function vocCold(m: ModuleSpec, tMin = -5) {
  return m.voc * (1 + (m.betaVoc / 100) * (tMin - 25));
}

// ---------- Inversores ----------
/** Inversor Huawei del cubicador EMAT (hoja Backend; fichas Huawei revisadas el 17-11-2026). */
export interface InversorCat {
  id: string; modelo: string; sku: string; kw: number; fase: 'Monofásico' | 'Trifásico';
  /** MPPT y strings en paralelo por MPPT; ventana MPPT y Vdc máx. (V); Isc máx. por MPPT (A) */
  nMppt: number; cadenasPorMppt: number; vmin: number; vmax: number; vdcMax: number; iscMppt: number;
  /**
   * Eficiencia europea ponderada (0–1) de la ficha de Huawei: solar.huawei.com/en/products/…/specs, revisadas el
   * 22-12-2026 (100KTL-M2: ficha PDF, valor a 400 V). Si un modelo nuevo no la trae, el proyecto usa ETA_INV_SUPUESTA.
   */
  etaEuro?: number;
}
/**
 * Eficiencia del inversor si el modelo no trae la de la ficha: 97,5 % es la que usó Solargis en el ON 536
 * (src/report/fixtures/on536-solargis.json, «inversor_pct»). Es un supuesto, no un dato de Huawei.
 */
export const ETA_INV_SUPUESTA = 0.975;
const inv = (sku: string, modelo: string, kw: number, fase: InversorCat['fase'], nMppt: number, cadenasPorMppt: number, vmin: number, vmax: number, iscMppt: number, etaEuro?: number): InversorCat =>
  ({ id: modelo.toLowerCase(), modelo, sku, kw, fase, nMppt, cadenasPorMppt, vmin, vmax, vdcMax: fase === 'Monofásico' ? 600 : 1100, iscMppt, etaEuro });
const M = 'Monofásico', T = 'Trifásico';
export const INVERSORES: InversorCat[] = [
  inv('A02008004L006', 'SUN2000-2KTL-L1', 2, M, 2, 1, 90, 560, 18, 0.967),
  inv('A02008004L007', 'SUN2000-3KTL-L1', 3, M, 2, 1, 90, 560, 18, 0.973),
  inv('A02008004L008', 'SUN2000-4KTL-L1', 4, M, 2, 1, 90, 560, 18, 0.975),
  inv('A02008010L024', 'SUN2000-4K-LB0', 4, M, 2, 1, 40, 560, 20, 0.968),
  inv('A02008004L009', 'SUN2000-5KTL-L1', 5, M, 2, 1, 90, 560, 18, 0.978),
  inv('A02008010L025', 'SUN2000-5K-LB0', 5, M, 2, 1, 40, 560, 20, 0.971),
  inv('A02008004L010', 'SUN2000-6KTL-L1', 6, M, 2, 1, 90, 560, 18, 0.978),
  inv('A02008010L026', 'SUN2000-6K-LB0', 6, M, 2, 1, 40, 560, 20, 0.972),
  inv('A02008004L011', 'SUN2000-8K-LC0', 8, M, 3, 1, 40, 560, 20, 0.975),
  inv('A02008004L005', 'SUN2000-10K-LC0', 10, M, 3, 1, 40, 560, 20, 0.975),
  inv('A02008004L013', 'SUN2000-5KTL-M1', 5, T, 2, 1, 140, 980, 19.5, 0.975),
  inv('A02008004L003', 'SUN2000-6KTL-M1', 6, T, 2, 1, 140, 980, 19.5, 0.977),
  inv('A02008004L004', 'SUN2000-8KTL-M1', 8, T, 2, 1, 140, 980, 19.5, 0.98),
  inv('A02008004L001', 'SUN2000-10KTL-M1', 10, T, 2, 1, 140, 980, 19.5, 0.981),
  inv('A02008010L017', 'SUN2000-6K-MAP0', 6, T, 2, 1, 160, 1000, 22, 0.977),
  inv('A02008004L016', 'SUN2000-8K-MAP0', 8, T, 2, 1, 160, 1000, 22, 0.98),
  inv('A02008004L017', 'SUN2000-10K-MAP0', 10, T, 2, 1, 160, 1000, 22, 0.981),
  inv('A02008010L018', 'SUN2000-12K-MAP0', 12, T, 2, 1, 160, 1000, 22, 0.982),
  inv('A02008010L019', 'SUN2000-15K-MB0', 15, T, 2, 2, 200, 1000, 40, 0.98),
  inv('A02008010L020', 'SUN2000-20K-MB0', 20, T, 2, 2, 200, 1000, 40, 0.981),
  inv('A02008010L021', 'SUN2000-25K-MB0', 25, T, 2, 2, 200, 1000, 40, 0.982),
  inv('A02008010L013', 'SUN2000-30KTL-M3', 30, T, 4, 2, 200, 1000, 40, 0.984),
  inv('A02008010L014', 'SUN2000-36KTL-M3', 36, T, 4, 2, 200, 1000, 40, 0.984),
  inv('A02008010L004', 'SUN2000-40KTL-M3', 40, T, 4, 2, 200, 1000, 40, 0.984),
  inv('A02008010L005', 'SUN2000-50KTL-M3', 50, T, 4, 2, 200, 1000, 40, 0.98),
  inv('A02008010L002', 'SUN2000-100KTL-M2', 100, T, 10, 2, 200, 1000, 40, 0.984),
  inv('A02008010L016', 'SUN2000-150K-MG0', 150, T, 7, 3, 200, 1000, 66, 0.984),
];
export const INV_DEFAULT = 'sun2000-5ktl-l1';
export const invById = (id: string) => INVERSORES.find(x => x.id === id);
/** ¿La eficiencia en uso es la de la ficha del modelo elegido? (los proyectos guardados antes conservan el supuesto) */
export const etaDeFicha = (invModelo: string, invEta: number) => { const x = invById(invModelo)?.etaEuro; return x != null && Math.abs(x - invEta) < 1e-6; };
/** Datos del inversor del catálogo para la configuración eléctrica. */
export function invSpec(c: InversorCat): Partial<ElecConfig> {
  return { invModelo: c.id, mpptMin: c.vmin, mpptMax: c.vmax, nMppt: c.nMppt, vdcMax: c.vdcMax, iscMppt: c.iscMppt, cadenasPorMppt: c.cadenasPorMppt, invKw: c.kw,
    ...(c.etaEuro != null ? { invEta: c.etaEuro } : {}) };
}
