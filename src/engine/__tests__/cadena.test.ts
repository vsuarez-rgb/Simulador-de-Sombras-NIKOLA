// Cadena de pérdidas por sombra: irradiancia → eléctrica en el módulo → mismatch del string → ventana MPPT.
import { describe, expect, it } from 'vitest';
import { electricalStep } from '../electrical';
import { perdidas } from '../sim';
import { JINKO_585, layoutOf, setupOf, stepOf } from './helpers';

const fila = (_: number, iv: number) => (iv < 1 ? 1 : 0);
function cadena(sombreados: number[], extra: Partial<ReturnType<typeof setupOf>> = {}, kV = 1) {
  const lay = layoutOf(JINKO_585, 10), es = { ...setupOf(JINKO_585, [lay.modules.map((_, i) => i)]), ...extra };
  const r = electricalStep(lay, lay.modules.map((m, i) => stepOf(m, sombreados.includes(i) ? fila : undefined)), es, false, undefined, kV);
  return { r, p: perdidas({ ref: r.ref, irr: r.irr, mod: r.modMpp, free: r.free, act: r.actual }) };
}

describe('cadena de pérdidas', () => {
  it('sin sombra: todas las partes ≈ 0', () => {
    const { p } = cadena([]);
    for (const k of ['irr', 'mod', 'str', 'win'] as const) expect(Math.abs(p[k])).toBeLessThan(0.001);
  });
  it('las partes suman la pérdida total', () => {
    const { r, p } = cadena([0, 3]);
    expect(p.irr + p.mod + p.str + p.win).toBeCloseTo(1 - r.actual / r.ref, 9);
  });
  it('1 fila sombreada en 1 módulo: poca irradiancia, mucha pérdida eléctrica y de mismatch', () => {
    const { p } = cadena([0]);
    // 1 de 24 filas de medias celdas sin directa en 1 de 10 módulos: ≈ 0,85/24/10 ≈ 0,35 % de irradiancia
    expect(p.irr).toBeGreaterThan(0.002); expect(p.irr).toBeLessThan(0.005);
    expect(p.mod).toBeGreaterThan(p.irr);
    expect(p.str).toBeGreaterThan(0);
    expect(p.win).toBeCloseTo(0, 4);
  });
  it('ventana del MPPT: el string a 10 × 42 V ≈ 424 V queda fuera si el máximo es 400 V', () => {
    const { p } = cadena([], { mpptMax: 400 });
    expect(p.win).toBeGreaterThan(0.01);
    expect(p.irr + p.mod + p.str).toBeCloseTo(0, 3);
  });
  it('temperatura: con celdas calientes el voltaje baja y vuelve a entrar en la ventana', () => {
    // a 65 °C, β = −0,25 %/°C → kV = 0,9: el MPP real ≈ 382 V cabe bajo 400 V
    const { p } = cadena([], { mpptMax: 400 }, 0.9);
    expect(p.win).toBeCloseTo(0, 3);
  });
});
