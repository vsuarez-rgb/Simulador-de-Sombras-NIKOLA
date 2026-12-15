// Regresión de la pérdida eléctrica por módulo contra pvlib 0.16.1 (bishop88 por celda, bypass a −0,5 V, 25 °C).
// Módulo 550 W de 72 celdas enteras, vertical 6 × 12, substrings = pares de columnas; fila 0 = inferior.
import { describe, expect, it } from 'vitest';
import { applyModuleLoss, electricalStep, fitCell, modulePsh, type ModuleElec } from '../electrical';
import type { ModStep } from '../engine';
import { layoutOf, setupOf, stepOf } from './helpers';

const M550: ModuleElec = { pmax: 550, voc: 49.6, isc: 14, vmp: 41.6, imp: 13.22, tipo: 'entera', celdas: 72, gammaP: -0.35, noct: 45 };
type Shade = (col: number, fila: number) => number;
const lay = layoutOf(M550, 10), cell = fitCell(M550), m0 = lay.modules[0];
const paso = (shade?: Shade, Gbc = 800, Gdu = 200): ModStep => ({ ...stepOf(m0, shade), Gb: Gbc, Gbc, Gdu, Gref: 1000, Gtot: 1000 });
const perdida = (r: ModStep, mpp?: number) => 100 * (1 - modulePsh(lay, 0, r, cell, mpp) / r.Gtot);
const celdas = (frac: number, ...cs: [number, number][]): Shade => (c, f) => (cs.some(([a, b]) => a === c && b === f) ? frac : 0);

describe('pérdida eléctrica del módulo solo (referencia pvlib, ±0,5 pt)', () => {
  const casos: [string, Shade | undefined, number][] = [
    ['1 celda 10 %', celdas(0.1, [0, 0]), 1.0],
    ['1 celda 25 %', celdas(0.25, [0, 0]), 9.4],
    ['1 celda 50 %', celdas(0.5, [0, 0]), 29.3],
    ['1 celda 100 %', celdas(1, [0, 0]), 34.5],
    ['2 celdas 100 %, mismo substring', celdas(1, [0, 0], [1, 0]), 34.5],
    ['2 celdas 100 %, substrings distintos', celdas(1, [0, 0], [2, 0]), 69.1],
    ['fila inferior 50 %', (_, f) => (f === 0 ? 0.5 : 0), 30.6],
    ['fila inferior 100 %', (_, f) => (f === 0 ? 1 : 0), 75.9],
    ['columna completa 100 %', c => (c === 0 ? 1 : 0), 34.5],
    ['esquina triangular 100 %', (c, f) => (f + c < 3 ? 1 : 0), 69.1],
    ['mitad del módulo (3 columnas) 100 %', c => (c < 3 ? 1 : 0), 69.1],
    ['sin sombra', undefined, 0],
  ];
  for (const [nombre, shade, want] of casos) it(`${nombre} → ${want} %`, () => {
    const got = perdida(paso(shade));
    console.log(`${nombre}: ${got.toFixed(2)} % (pvlib ${want} %)`);
    expect(Math.abs(got - want), `${got.toFixed(2)} % vs ${want} %`).toBeLessThanOrEqual(0.5);
  });
});

describe('string de 10 módulos', () => {
  it('1 módulo con la fila inferior al 100 %, MPPT 90–560 V → 10,36 % ±0,1 pt', () => {
    const es = setupOf(M550, [lay.modules.map((_, i) => i)]);
    const limpio = electricalStep(lay, lay.modules.map(() => paso()), es, false).actual;
    const r = electricalStep(lay, lay.modules.map((_, i) => paso(i === 0 ? (_c, f) => (f === 0 ? 1 : 0) : undefined)), es, false).actual;
    const got = 100 * (1 - r / limpio);
    console.log(`string de 10: ${got.toFixed(2)} % (esperado 10,36 %)`);
    expect(Math.abs(got - 10.36), `${got.toFixed(2)} %`).toBeLessThanOrEqual(0.1);
  });
});

describe('integración de la pérdida por módulo', () => {
  const unaCelda = celdas(0.25, [0, 0]);
  it('reutilizar el MPP del string da lo mismo que calcular el módulo solo', () => {
    const es = setupOf(M550, [lay.modules.map((_, i) => i)]);
    const mk = () => lay.modules.map((_, i) => paso(i === 0 ? unaCelda : undefined));
    const con = mk(), sin = mk();
    applyModuleLoss(lay, con, cell, electricalStep(lay, con, es, false), es.strings);
    applyModuleLoss(lay, sin, cell);
    con.forEach((r, i) => expect(Math.abs(r.Psh - sin[i].Psh) / r.Gtot).toBeLessThan(0.002));
    expect(con[5].Psh).toBe(con[5].Gtot);
  });
  it('los módulos fuera de los strings también usan la curva I-V', () => {
    const es = setupOf(M550, [[1, 2, 3]]), res = lay.modules.map((_, i) => paso(i === 0 ? unaCelda : undefined));
    applyModuleLoss(lay, res, cell, electricalStep(lay, res, es, false), es.strings);
    expect(Math.abs(100 * (1 - res[0].Psh / res[0].Gtot) - 9.4)).toBeLessThanOrEqual(0.5);
  });
  it('difusa bloqueada sin sombra directa: se cuenta y es continua con la primera sombra', () => {
    const a = perdida(paso(undefined, 800, 150)), b = perdida(paso(celdas(0.001, [0, 0]), 800, 150));
    expect(a).toBeGreaterThan(4); expect(Math.abs(a - b)).toBeLessThan(0.2);
  });
  it('sin parámetros de celda se conserva la fórmula rápida', () => {
    const r = { ...paso(unaCelda), Psh: 777 };
    applyModuleLoss(lay, [r], null); expect(r.Psh).toBe(777);
    applyModuleLoss(lay, [r], fitCell({ ...M550, voc: NaN })); expect(r.Psh).toBe(777);
  });
});
