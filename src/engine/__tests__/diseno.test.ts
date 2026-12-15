// Diseño: volúmenes apilados, figuras extruidas, cables entre postes y módulos quitados a mano.
import { describe, expect, it } from 'vitest';
import { occluded } from '../engine';
import {
  blockRoofHeight, buildLayout, cablePoints, defaultProject, insideBlock, restack, roofHeightAt, supportFor,
  triangulate, VOL_TEMPLATES, volumePrims, type Obstacle, type Project, type Volume,
} from '../project';

const vol = (id: string, extra: Partial<Volume> = {}): Volume => ({ ...VOL_TEMPLATES.casa, id, x: 0, y: 0, rot: 0, ...extra });

describe('volúmenes apilados', () => {
  it('z0 sigue la cadena «sobre» y el techo sube con él', () => {
    const A = vol('A', { techo: 'plano', pisos: 2, altoPiso: 2.6 }), B = vol('B', { techo: 'plano', ancho: 4, fondo: 4, pisos: 1, altoPiso: 2.5, sobre: 'A' });
    const C = vol('C', { ...VOL_TEMPLATES.bloque, sobre: 'B' });
    const vs = restack([A, B, C]);
    expect(vs[1].z0).toBeCloseTo(5.2, 6);
    expect(vs[2].z0).toBeCloseTo(7.7, 6);
    expect(roofHeightAt(vs, 0, 0)).toBeCloseTo(9.7, 6);
    expect(blockRoofHeight(vs[0], 5, 3)).toBeCloseTo(5.2, 6);
  });
  it('ciclos y apoyos inexistentes quedan en el suelo', () => {
    const vs = restack([vol('A', { sobre: 'B' }), vol('B', { sobre: 'A' }), vol('C', { sobre: 'X' })]);
    expect(vs.every(v => Number.isFinite(v.z0 ?? 0))).toBe(true);
    expect(vs[2].z0).toBe(0); expect(vs[2].sobre).toBeUndefined();
  });
  it('al soltar, se apoya en el volumen más alto bajo su centro (sin contar los de encima)', () => {
    const A = vol('A'), B = vol('B', { x: 1, y: 1, ancho: 3, fondo: 3, sobre: 'A' }), C = vol('C', { x: 2, y: 2, ancho: 1, fondo: 1 });
    const vs = restack([A, B, C]);
    expect(supportFor(vs, vs[2])).toBe('B');
    expect(supportFor(vs, vs[0])).toBeUndefined(); // B va sobre A: A no puede apoyarse en B
    expect(supportFor(vs, vol('D', { x: 30 }))).toBeUndefined();
  });
  it('las primitivas del volumen apilado parten en su z0', () => {
    const [, B] = restack([vol('A', { techo: 'plano' }), vol('B', { techo: 'plano', ancho: 4, fondo: 4, sobre: 'A' })]);
    const box = volumePrims(B).find(p => p.type === 'box')!;
    expect(box.type === 'box' && box.c[1] - box.h[1]).toBeCloseTo(5.2, 6);
  });
});

describe('figura extruida', () => {
  // L: 6 × 6 sin el cuadrante noreste de 3 × 3
  const L: [number, number][] = [[-3, -3], [3, -3], [3, 0], [0, 0], [0, 3], [-3, 3]];
  const F = vol('F', { ...VOL_TEMPLATES.figura, poly: L, ancho: 6, fondo: 6, pisos: 1, altoPiso: 3 });
  it('dentro / fuera respeta la planta (no la caja)', () => {
    expect(insideBlock(F, -1.5, 1.5)).toBe(true);
    expect(insideBlock(F, 1.5, 1.5)).toBe(false);
    expect(blockRoofHeight(F, 1.5, -1.5)).toBeCloseTo(3, 6);
    expect(blockRoofHeight(F, 1.5, 1.5)).toBeNull();
  });
  it('la triangulación cubre el área de la planta', () => {
    const area = triangulate(L).reduce((s, [i, j, k]) => s + Math.abs((L[j][0] - L[i][0]) * (L[k][1] - L[i][1]) - (L[j][1] - L[i][1]) * (L[k][0] - L[i][0])) / 2, 0);
    expect(area).toBeCloseTo(27, 6);
  });
  it('proyecta sombra: un rayo bajo la losa hacia arriba choca; en el hueco de la L no', () => {
    const p: Project = { ...defaultProject(), volumes: [F] }, { lay } = buildLayout(p);
    expect(occluded([-1.5, 1, -1.5], [0, 1, 0], lay, -1)).toBe(true);
    expect(occluded([1.5, 1, -1.5], [0, 1, 0], lay, -1)).toBe(false);
  });
});

describe('cables entre postes', () => {
  const poste = (id: string, x: number): Obstacle => ({ id, tipo: 'poste', x, y: 0, alto: 8, ancho: 0.25, largo: 0.25, rot: 0, copa: 0 });
  const p: Project = { ...defaultProject(), obstacles: [poste('a', 0), poste('b', 20)], cables: [{ id: 'c', a: 'a', b: 'b', flecha: 1, diam: 0.05 }] };
  it('cuelga con la flecha pedida al medio', () => {
    const pts = cablePoints(p, p.cables[0])!;
    expect(pts[0][1]).toBeCloseTo(8, 6);
    expect(pts[6][1]).toBeCloseTo(7, 6);
  });
  it('proyecta sombra bajo el cable', () => {
    const { lay } = buildLayout(p);
    expect(occluded([10, 0, 0], [0, 1, 0], lay, -1)).toBe(true);
    expect(occluded([10, 0, 1], [0, 1, 0], lay, -1)).toBe(false);
    expect(occluded([10, 0, -0.02], [0, 1, 0], lay, -1)).toBe(true);
  });
  it('si se borra un poste, el cable no genera geometría', () => {
    const q = { ...p, obstacles: [p.obstacles[0]] };
    expect(cablePoints(q, q.cables[0])).toBeNull();
  });
});

describe('módulos quitados a mano', () => {
  it('no se calculan y su lugar queda disponible para volver a ponerlos', () => {
    const p0: Project = { ...defaultProject(), fields: [{ id: 'f', nombre: 'F', x: 0, y: 0, montaje: 'inclinada', rango: '15-30', tilt: 20, azim: 0, filas: 1, mods: 4, enAlto: 1, orient: 'V', pitch: 4, altura: 0.6 }] };
    const all = buildLayout(p0);
    const key = all.lay.modules[1].key;
    const r = buildLayout({ ...p0, fields: [{ ...p0.fields[0], quitados: [key] }] });
    expect(r.lay.modules.length).toBe(3);
    expect(r.lay.modules.some(m => m.key === key)).toBe(false);
    expect(r.fieldInfo[0].vacios.map(v => v.key)).toEqual([key]);
  });
});

describe('módulos que no caben: en gris y sin cálculo', () => {
  const casa = vol('A', { techo: 'dos_aguas', ancho: 12, fondo: 8 });
  const campo = (extra: Partial<Project['fields'][number]>): Project['fields'][number] =>
    ({ id: 'f', nombre: 'F', x: 0, y: 2, montaje: 'coplanar', rango: '10-15', tilt: 12, azim: 0, filas: 1, mods: 5, enAlto: 1, orient: 'V', pitch: 3, altura: 0.12, vol: 'A', ...extra });
  const build = (f: Partial<Project['fields'][number]>, extra: Partial<Project> = {}) =>
    buildLayout({ ...defaultProject(), volumes: [casa], fields: [campo(f)], ...extra });

  it('dentro del faldón: todos cuentan', () => {
    const r = build({});
    expect(r.lay.modules.length).toBe(5);
    expect(r.fieldInfo[0].bloqueados).toEqual([]);
  });
  it('más módulos que el ancho del techo: los de los extremos quedan fuera del techo', () => {
    const r = build({ mods: 14 });
    const b = r.fieldInfo[0].bloqueados;
    expect(b.length).toBeGreaterThan(0);
    expect(r.lay.modules.length + b.length).toBe(14);
    expect(b.every(x => x.motivo.startsWith('fuera del techo'))).toBe(true);
  });
  it('un campo que cruza la cumbrera: los que pasan al otro faldón quedan en gris', () => {
    const r = build({ y: 0.3, enAlto: 2 });
    expect(r.fieldInfo[0].bloqueados.some(x => x.motivo.includes('cumbrera'))).toBe(true);
  });
  it('campo en el suelo que se mete en la casa: chocan con ella', () => {
    const r = build({ vol: undefined, montaje: 'inclinada', tilt: 20, rango: '15-30', altura: 0.6, x: 0, y: 5, mods: 4 });
    expect(r.fieldInfo[0].bloqueados.some(x => x.motivo === 'choca con Casa')).toBe(true);
  });
  it('una chimenea: los módulos que la tocan quedan en gris (antes desaparecían)', () => {
    const chim: Obstacle = { id: 'c', tipo: 'chimenea', x: 0, y: 2, alto: 1.2, ancho: 0.6, largo: 0.6, rot: 0, copa: 0 };
    const r = build({}, { obstacles: [chim] });
    expect(r.fieldInfo[0].bloqueados.map(x => x.motivo)).toContain('choca con un objeto');
    expect(r.lay.modules.length).toBeLessThan(5);
  });
});
