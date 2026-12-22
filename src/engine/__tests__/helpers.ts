// Utilidades de prueba: módulos y sombras sintéticas sin trazado de rayos.
// Irradiancia de referencia: 850 W/m² directa (se sombrea celda a celda) + 150 W/m² difusa (no se sombrea).
import type { Layout, Module, ModStep } from '../engine';
import { electricalStep, fitCell, type ElecSetup, type ModuleElec } from '../electrical';

export const JINKO_585: ModuleElec = { pmax: 585, voc: 51.16, isc: 14.55, vmp: 42.52, imp: 13.76, tipo: 'half', celdas: 144, gammaP: -0.29, noct: 45 };
export const JINKO_585_ENTERA: ModuleElec = { ...JINKO_585, tipo: 'entera', celdas: 72 };
export const GB = 850, GD = 150;

/** Layout con n módulos iguales (geometría ficticia: el modelo eléctrico solo usa la grilla). */
export function layoutOf(me: ModuleElec, n: number, portrait = true): Layout {
  const nLong = me.celdas / 6;
  const modules: Module[] = Array.from({ length: n }, (_, i) => ({
    id: `M${i + 1}`, key: `k${i}`, field: 0, table: 0, a0: i * 1.2, b0: 0, mw: portrait ? 1.134 : 2.278, ml: portrait ? 2.278 : 1.134,
    nu: portrait ? 6 : nLong, nv: portrait ? nLong : 6, portrait, half: me.tipo === 'half',
  }));
  return { tables: [{ id: 0, field: 0, P: [0, 0, 0], u: [1, 0, 0], v: [0, 0, -1], n: [0, 1, 0], W: n * 1.2, L: 2.3 }], modules, prims: [] };
}

/** Paso con la fracción de directa bloqueada de cada celda dada por shade(iu, iv) (iv = 0 abajo en vertical). */
export function stepOf(m: Module, shade: (iu: number, iv: number) => number = () => 0): ModStep {
  const cells = new Float32Array(m.nu * m.nv);
  for (let iv = 0; iv < m.nv; iv++) for (let iu = 0; iu < m.nu; iu++) cells[iv * m.nu + iu] = shade(iu, iv);
  return { geom: 0, Gb: GB, Gbc: GB, Gdu: GD, Gref: GB + GD, GcircLost: 0, GdLost: 0, Gtot: GB + GD, Psh: 0, cells, Isub: [], G0: GB + GD, Gb0: GB, Gef0: GB + GD, Giam: GB + GD, G0nh: GB + GD };
}

export function setupOf(me: ModuleElec, strings: number[][], optimized: number[] = []): ElecSetup {
  return {
    cell: fitCell(me), strings: strings.map((mods, i) => ({ name: `S${i + 1}`, mppt: i, mods })), optimized,
    mpptMin: 90, mpptMax: 560, optEff: 0.99, gammaP: me.gammaP, noct: me.noct,
  };
}

/** Energía de un string de n módulos con las sombras dadas, relativa al string sin sombra. */
export function stringRatio(me: ModuleElec, n: number, shades: Record<number, (iu: number, iv: number) => number>, optimized: number[] = []) {
  const lay = layoutOf(me, n), es = setupOf(me, [lay.modules.map((_, i) => i)], optimized);
  const clean = electricalStep(lay, lay.modules.map(m => stepOf(m)), setupOf(me, [lay.modules.map((_, i) => i)]), false).actual;
  const r = electricalStep(lay, lay.modules.map((m, i) => stepOf(m, shades[i])), es, true);
  return { ratio: r.actual / clean, r, clean };
}

/** Potencia de un módulo solo, en su propio MPP, relativa a sin sombra. */
export function moduleRatio(me: ModuleElec, shade: (iu: number, iv: number) => number, portrait = true) {
  const lay = layoutOf(me, 1, portrait), es = setupOf(me, [[0]]), m = lay.modules[0];
  const clean = electricalStep(lay, [stepOf(m)], es, false).modMppEach[0];
  return electricalStep(lay, [stepOf(m, shade)], es, false).modMppEach[0] / clean;
}
