// Objetivo 3: pérdida propia, costo en el string y aporte neto; análisis marginal con strings en paralelo.
import { describe, expect, it } from 'vitest';
import { electricalStep } from '../electrical';
import { moduleImpact } from '../sim';
import { JINKO_585, layoutOf, setupOf, stepOf } from './helpers';

const fila = (_: number, iv: number) => (iv < 1 ? 1 : 0);
/** n strings de 10 en el mismo MPPT; sombra de 1 fila en los módulos indicados. */
function run(nStrings: number, sombreados: number[]) {
  const n = 10 * nStrings, lay = layoutOf(JINKO_585, n);
  const strings = Array.from({ length: nStrings }, (_, s) => Array.from({ length: 10 }, (_, j) => s * 10 + j));
  const es = { ...setupOf(JINKO_585, strings), strings: strings.map((mods, i) => ({ name: `S${i + 1}`, mppt: 0, mods })) };
  const clean = electricalStep(lay, lay.modules.map(m => stepOf(m)), es, false);
  const r = electricalStep(lay, lay.modules.map((m, i) => stepOf(m, sombreados.includes(i) ? fila : undefined)), es, true);
  const imp = (i: number) => moduleImpact({ mpp: r.modMppEach[i], ref: r.modRef[i], removeGain: r.removeGain[i], optGain: r.optGain[i], unshadeGain: r.unshadeGain[i] });
  return { clean, r, imp, pMod: clean.actual / n };
}

describe('impacto por módulo', () => {
  it('1 panel puenteado en string de 10: costo > propia → arrastra', () => {
    const { clean, r, imp, pMod } = run(1, [0]), x = imp(0);
    // sin sombra en ese módulo el string vuelve al estado limpio
    expect(r.unshadeGain[0]).toBeCloseTo(clean.actual - r.actual, 0);
    expect(x.propia / pMod).toBeCloseTo(0.42, 1);
    expect(x.costo / pMod).toBeCloseTo(0.62, 1);
    // puenteado no aporta cero: resta la caída de sus 3 diodos bypass (≈ −1,5 V × Imp) → aporte neto negativo
    expect(x.aporte).toBeLessThan(0);
    expect(x.aporte / pMod).toBeCloseTo(-0.035, 2);
    expect(x.arrastra).toBe(true);
    expect(imp(5).arrastra).toBe(false);
  });
  it('sin sombra: propia y costo ≈ 0, aporte ≈ potencia del módulo', () => {
    const { imp, pMod } = run(1, []), x = imp(3);
    expect(x.propia / pMod).toBeLessThan(0.001); expect(Math.abs(x.costo / pMod)).toBeLessThan(0.001); expect(x.arrastra).toBe(false);
    expect(x.aporte / pMod).toBeCloseTo(1, 1);
  });
  it('2 strings en paralelo en el mismo MPPT: el análisis marginal también funciona', () => {
    const { clean, r, imp, pMod } = run(2, [0]), x = imp(0);
    expect(r.unshadeGain[0] / (clean.actual - r.actual)).toBeCloseTo(1, 1);
    expect(r.optGain[0]).toBeGreaterThan(0.1 * pMod);
    expect(Math.abs(r.removeGain[0])).toBeGreaterThan(0);
    expect(x.costo).toBeGreaterThan(0);
  });
});
