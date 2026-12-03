// Pruebas del modelo half-cut (Jinko 585, vertical, 85 % directa + 15 % difusa, tolerancia ±1,5 puntos).
import { describe, expect, it } from 'vitest';
import { electricalStep, fitCell, uniformModulePower } from '../electrical';
import { computeStep } from '../engine';
import { GB, GD, JINKO_585, JINKO_585_ENTERA, layoutOf, moduleRatio, setupOf, stepOf, stringRatio } from './helpers';

const TOL = 1.5;
const near = (got: number, wantPct: number) => expect(Math.abs(100 * got - wantPct), `${(100 * got).toFixed(2)} % vs ${wantPct} %`).toBeLessThanOrEqual(TOL);
/** Fracción de directa bloqueada para que la irradiancia total de la celda sea X (0–1) de la de referencia. */
const luz = (X: number) => () => Math.min(1, (1 - X) * (GB + GD) / GB);

describe('1 · regresión: 1 panel con luz pareja en un string de 10', () => {
  const casos: [number, number][] = [[0.95, 99.1], [0.9, 96.6], [0.85, 93.1], [0.8, 89.6], [0.5, 89.6]];
  for (const [me, nombre] of [[JINKO_585_ENTERA, 'entera 72'], [JINKO_585, 'half 144']] as const) {
    for (const [X, want] of casos) it(`${nombre}, ${X * 100} % de luz → ${want} %`, () => near(stringRatio(me, 10, { 0: luz(X) }).ratio, want));
  }
  it('entera y half-cut dan lo mismo con luz pareja', () => {
    for (const [X] of casos) expect(Math.abs(stringRatio(JINKO_585_ENTERA, 10, { 0: luz(X) }).ratio - stringRatio(JINKO_585, 10, { 0: luz(X) }).ratio)).toBeLessThan(0.002);
  });
});

describe('2 · half-cut, módulo solo, sombra desde abajo', () => {
  const nv = 24;
  it('1 fila de medias celdas → ~58 %', () => near(moduleRatio(JINKO_585, (_, iv) => (iv < 1 ? 1 : 0)), 58));
  it('hasta la mitad → ~57 %', () => near(moduleRatio(JINKO_585, (_, iv) => (iv < nv / 2 ? 1 : 0)), 57));
  it('2/3 del módulo → ~15 %', () => near(moduleRatio(JINKO_585, (_, iv) => (iv < (2 * nv) / 3 ? 1 : 0)), 15));
  it('celda entera, 1 fila completa → ~18 %', () => near(moduleRatio(JINKO_585_ENTERA, (_, iv) => (iv < 1 ? 1 : 0)), 18));
  it('horizontal: 1 columna de medias celdas en el extremo → igual que vertical', () => {
    // en horizontal el eje largo es iu: la "fila" del extremo es la columna iu = 0
    near(moduleRatio(JINKO_585, iu => (iu < 1 ? 1 : 0), false), 58);
  });
});

describe('3 · half-cut, string de 10, 1 panel con 1 fila de sombra abajo', () => {
  const sombra = { 0: (_: number, iv: number) => (iv < 1 ? 1 : 0) };
  it('string ≈ 89,6 % (panel puenteado)', () => near(stringRatio(JINKO_585, 10, sombra).ratio, 89.6));
  it('con optimizador en ese panel ≈ 95 %', () => near(stringRatio(JINKO_585, 10, sombra, [0]).ratio, 95));
});

describe('4 · half-cut, string de 10, k paneles con 1 fila de sombra abajo', () => {
  const casos: [number, number][] = [[1, 90], [2, 79], [3, 69], [5, 62], [10, 58]];
  for (const [k, want] of casos) it(`k = ${k} → ${want} %`, () => {
    const sh: Record<number, (iu: number, iv: number) => number> = {};
    for (let i = 0; i < k; i++) sh[i] = (_, iv) => (iv < 1 ? 1 : 0);
    near(stringRatio(JINKO_585, 10, sh).ratio, want);
  });
});

describe('5 · half-cut, sombra lateral de 2 columnas', () => {
  const lateral = (iu: number) => (iu < 2 ? 1 : 0);
  it('módulo solo ≈ 65 %', () => near(moduleRatio(JINKO_585, lateral), 65));
  it('aporte en el string ≈ 65 %', () => {
    const { r, clean } = stringRatio(JINKO_585, 10, { 0: lateral });
    near(-r.removeGain[0] / (clean / 10), 65);
  });
});

describe('6 · grilla y bypass sin sombra', () => {
  it('half-cut sin sombra = Pmax de ficha ±0,5 %', () => {
    const lay = layoutOf(JINKO_585, 1), m = lay.modules[0];
    expect(m.nu * m.nv).toBe(144); expect(m.nv).toBe(24);
    const p = electricalStep(lay, [stepOf(m)], setupOf(JINKO_585, [[0]]), false).modMppEach[0];
    expect(Math.abs(p / 585 - 1)).toBeLessThan(0.005);
  });
  it('referencia uniforme = Pmax de ficha (half y entera)', () => {
    expect(Math.abs(uniformModulePower(1000, fitCell(JINKO_585)) / 585 - 1)).toBeLessThan(0.005);
    expect(Math.abs(uniformModulePower(1000, fitCell(JINKO_585_ENTERA)) / 585 - 1)).toBeLessThan(0.005);
  });
});

describe('modelo rápido (computeStep)', () => {
  it('half-cut: el par toma (mín. A + mín. B) / 2', () => {
    const lay = layoutOf(JINKO_585, 1), m = lay.modules[0];
    // sin obstáculos: forzamos la fórmula con un layout sin prims y revisamos que sin sombra dé 100 %
    const r = computeStep(lay, [0, 1, 0], { dni: GB, ghi: GB + GD, dhi: GD }, [0], { albedo: 0 })[0];
    expect(r.Isub.every(I => Math.abs(I - r.Gref) < 1e-6)).toBe(true);
    expect(m.half).toBe(true);
  });
});
