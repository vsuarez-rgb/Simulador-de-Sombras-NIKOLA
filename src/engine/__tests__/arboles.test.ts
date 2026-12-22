// Copas que dejan pasar luz: fracción por mes en la directa y en la difusa.
import { describe, expect, it } from 'vitest';
import { computeStep, difusaMes, diffuseShading, occluded, sunVector, type Difusa } from '../engine';
import { buildLayout, exampleProject, migrate, obstaclePrims, transCaduco, transDe, type Project } from '../project';
import { simulateYearClear, type SimParams } from '../sim';
import { elecSetup } from '../../sim/useSim';

const doce = (v: number) => Array<number>(12).fill(v);
/** Proyecto de ejemplo con el árbol grande y cerca (para que tape de verdad) y la transmitancia dada. */
const con = (trans?: number[], arboles = 1): Project => {
  const p = exampleProject(), a = p.obstacles.find(o => o.tipo === 'arbol')!;
  return { ...p, obstacles: Array.from({ length: arboles }, (_, i) => ({ ...a, id: `a${i}`, x: 0, y: 6, alto: 11, copa: 6, trans })) };
};
const irr = { dni: 700, ghi: 500, dhi: 120 }, sol = sunVector(28, 0);
const paso = (p: Project, mes: number) => { const { lay } = buildLayout(p), fd = diffuseShading(lay); return { fd, res: computeStep(lay, sol, irr, fd, { mes }) }; };
const plano = (f: Difusa, mes: number) => f.map((_, i) => difusaMes(f, i, mes));

describe('copa opaca', () => {
  it('sin transmitancia, o con los 12 meses en 0 %, el cálculo es el de siempre', () => {
    const a = paso(con(), 7), b = paso(con(doce(0)), 7);
    expect(a.fd.every(x => typeof x === 'number')).toBe(true);
    expect(b.fd).toEqual(a.fd); expect(b.res.map(r => r.cells)).toEqual(a.res.map(r => r.cells));
    expect(a.res.some(r => r.geom > 0.3)).toBe(true); // el árbol de la prueba sí da sombra
  });
  it('un dato guardado que no sirve se trata como copa opaca', () => {
    expect(transDe({ trans: [0.5] })).toBeUndefined(); expect(transDe({ trans: doce(NaN) })).toBeUndefined();
    expect(transDe({ trans: doce(3) })).toEqual(doce(1));
  });
});

describe('copa que deja pasar luz', () => {
  it('con 40 %, cada celda pierde el 60 % de lo que pierde con la copa opaca', () => {
    const sinTronco = (p: Project) => { const { lay } = buildLayout(p); return { ...lay, prims: lay.prims.filter(q => q.kind !== 'tronco') }; };
    const A = sinTronco(con()), B = sinTronco(con(doce(0.4))), V = sinTronco({ ...con(), obstacles: [] });
    const [a, b, v] = [A, B, V].map(l => computeStep(l, sol, irr, [], { mes: 5 }));
    a.forEach((r, i) => { if (v[i].geom === 0) r.cells.forEach((c, k) => expect(b[i].cells[k]).toBeCloseTo(0.6 * c, 5)); });
    const [da, db, dv] = [A, B, V].map(l => plano(diffuseShading(l), 5));
    da.forEach((x, i) => expect(db[i] - dv[i]).toBeCloseTo(0.6 * (x - dv[i]), 9));
  });
  it('con 100 % solo queda el tronco: igual que un árbol sin copa', () => {
    const p = con(doce(1)), { lay } = buildLayout(p), sin = { ...lay, prims: lay.prims.filter(q => q.kind !== 'copa') };
    const a = computeStep(lay, sol, irr, diffuseShading(lay), { mes: 3 }), b = computeStep(sin, sol, irr, diffuseShading(sin), { mes: 3 });
    a.forEach((r, i) => { expect(r.geom).toBeCloseTo(b[i].geom, 9); expect(r.Gdu).toBeCloseTo(b[i].Gdu, 9); });
  });
  it('cada mes usa su propio valor', () => {
    const t = doce(0); t[6] = 0.5; const s = (m: number) => paso(con(t), m).res.reduce((q, r) => q + r.geom, 0), op = paso(con(), 1).res.reduce((q, r) => q + r.geom, 0);
    expect(s(6)).toBeCloseTo(op, 9); expect(s(8)).toBeCloseTo(op, 9); expect(s(7)).toBeLessThan(0.7 * op);
    const f = paso(con(t), 1).fd; plano(f, 7).forEach((x, i) => expect(x).toBeLessThan(plano(f, 6)[i]));
  });
  it('dos copas seguidas multiplican lo que pasa (50 % × 50 % = 25 %)', () => {
    const g = (n: number) => { const { lay } = buildLayout(con(doce(0.5), n)); return computeStep({ ...lay, prims: lay.prims.filter(q => q.kind === 'copa') }, sol, irr, [], { mes: 1 }); };
    const una = g(1), dos = g(2); let vistas = 0;
    una.forEach((r, i) => r.cells.forEach((c, k) => { if (Math.abs(c - 0.5) < 1e-6) { vistas++; expect(dos[i].cells[k]).toBeCloseTo(0.75, 6); } }));
    expect(vistas).toBeGreaterThan(20);
  });
  it('el tronco sigue tapando y la silueta de la carta solar incluye la copa', () => {
    const p = con(doce(1)), prims = obstaclePrims(p, p.obstacles[0]);
    expect(prims.map(q => 'trans' in q)).toEqual([true, false]);
    expect(occluded([0, 8, 0], [0, 0, -1], { tables: [], modules: [], prims }, -1)).toBe(true);
  });
});

describe('año completo y proyecto guardado', () => {
  it('la energía sube con la luz que pasa, y el caduco queda entre la copa opaca y sin copa', () => {
    const kwh = (t?: number[]) => {
      const p = con(t), { lay } = buildLayout(p), { es } = elecSetup(p, lay), s = p.site;
      const sp: SimParams = { lat: s.lat, lon: s.lon, tz: s.tz, albedo: s.albedo, sub: 1 };
      return simulateYearClear(lay, diffuseShading(lay), sp, es, 2026).elec!.sis.ac;
    };
    const op = kwh(), cad = kwh(transCaduco(-33)), todo = kwh(doce(1));
    expect(cad).toBeGreaterThan(op); expect(todo).toBeGreaterThan(cad);
  }, 60000);
  it('el proyecto guardado conserva los porcentajes', () => {
    const t = transCaduco(-33); expect(migrate(JSON.parse(JSON.stringify(con(t)))).obstacles[0].trans).toEqual(t);
  });
  it('valores de partida: sin hojas en invierno en cada hemisferio', () => {
    expect(transCaduco(-33)[6]).toBe(0.5); expect(transCaduco(-33)[0]).toBe(0.1);
    expect(transCaduco(40)[0]).toBe(0.5); expect(transCaduco(40)[6]).toBe(0.1);
  });
});
