// Cambiar un lado de una figura: estirarla (sigue con su forma) o mover los vértices siguientes.
import { describe, expect, it } from 'vitest';
import { cambiarLado, estirarLado, rumbo, type P } from '../lados';

const largo = (ps: P[], i: number) => { const a = ps[i], b = ps[(i + 1) % ps.length]; return Math.hypot(b[0] - a[0], b[1] - a[1]); };
const ang = (ps: P[], i: number) => { const a = ps[i], b = ps[(i + 1) % ps.length]; return rumbo([b[0] - a[0], b[1] - a[1]]); };
const rect: P[] = [[0, 0], [10, 0], [10, 6], [0, 6]];

describe('estirar un lado', () => {
  it('un rectángulo sigue siendo rectángulo y el lado opuesto se alarga igual', () => {
    const r = estirarLado(rect, 0, 12);
    ([[0, 0], [12, 0], [12, 6], [0, 6]] as P[]).forEach((p, k) => { expect(r[k][0]).toBeCloseTo(p[0], 9); expect(r[k][1]).toBeCloseTo(p[1], 9); });
    const f = estirarLado(rect, 1, 4); // el fondo
    expect(largo(f, 1)).toBeCloseTo(4, 9); expect(largo(f, 3)).toBeCloseTo(4, 9); expect(largo(f, 0)).toBeCloseTo(10, 9);
  });
  it('también el último lado, y acortar', () => {
    const r = estirarLado(rect, 3, 2); // de (0,6) a (0,0): se mueven los vértices de abajo
    expect(largo(r, 3)).toBeCloseTo(2, 9); expect(largo(r, 1)).toBeCloseTo(2, 9); expect(largo(r, 0)).toBeCloseTo(10, 9);
  });
  it('una L se alarga solo en su ala', () => {
    const L: P[] = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 9], [0, 9]];
    const r = estirarLado(L, 3, 7); // lado vertical del ala: de 5 a 7
    expect(largo(r, 3)).toBeCloseTo(7, 9); expect(largo(r, 4)).toBeCloseTo(4, 9); expect(largo(r, 5)).toBeCloseTo(11, 9); expect(largo(r, 0)).toBeCloseTo(10, 9); expect(largo(r, 1)).toBeCloseTo(4, 9);
  });
  it('cambiar el ángulo gira toda la figura en torno al vértice inicial del lado', () => {
    const r = estirarLado(rect, 0, undefined, 60); // el frente iba al Este (90°)
    expect(ang(r, 0)).toBeCloseTo(60, 9); expect(r[0]).toEqual([0, 0]);
    for (let i = 0; i < 4; i++) expect(largo(r, i)).toBeCloseTo(largo(rect, i), 9);
    expect(ang(r, 1)).toBeCloseTo(330, 9); // sigue en escuadra
  });
});

describe('mover los siguientes', () => {
  it('el último lado cierra la figura', () => {
    const r = cambiarLado(rect, 0, 12);
    ([[0, 0], [12, 0], [12, 6], [2, 6]] as P[]).forEach((p, k) => { expect(r[k][0]).toBeCloseTo(p[0], 9); expect(r[k][1]).toBeCloseTo(p[1], 9); });
  });
});
