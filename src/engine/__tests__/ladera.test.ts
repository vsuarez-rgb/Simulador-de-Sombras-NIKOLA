// Ladera: cuña de terreno con el pie en (x, y) que sube hacia el azimut `rot`.
import { describe, expect, it } from 'vitest';
import { difusaMes, diffuseShading, occluded, sunVector, type Layout, type V3 } from '../engine';
import { buildLayout, defaultProject, distanceToHouse, laderaA, laderaFondo, migrate, obstacleOutline, obstaclePrims, uid, VOL_TEMPLATES, type Obstacle, type Project, type Volume } from '../project';

const R = Math.PI / 180;
const ladera = (o: Partial<Obstacle> = {}): Obstacle => ({ id: 'l', tipo: 'ladera', x: 0, y: 0, alto: 10, ancho: 400, largo: 0, rot: 0, copa: 0, pend: 30, ...o });
const lay = (o: Obstacle): Layout => ({ tables: [], modules: [], prims: obstaclePrims(defaultProject(), o) });
const casa = (o: Partial<Volume> = {}): Volume => ({ ...VOL_TEMPLATES.casa, id: 'v', nombre: 'Casa', x: 0, y: 0, rot: 0, ancho: 10, fondo: 8, ...o } as Volume);

describe('ladera', () => {
  it.each([0, 90, 225, 310])('tapa el sol justo hasta el ángulo de la cima, subiendo hacia %i°', rot => {
    const D = 20, h = 3, o = ladera({ rot, x: D * Math.sin(rot * R), y: D * Math.cos(rot * R) }), L = lay(o), p: V3 = [0, h, 0];
    const cima = Math.atan((o.alto - h) / (D + laderaFondo(o))) / R;
    expect(occluded(p, sunVector(cima - 0.2, rot), L, -1)).toBe(true);
    expect(occluded(p, sunVector(cima + 0.2, rot), L, -1)).toBe(false);
    // hacia el lado contrario no hay terreno
    expect(occluded(p, sunVector(2, rot + 180), L, -1)).toBe(false);
  });
  it('es sólida: también tapa vista desde un costado y desde atrás', () => {
    const L = lay(ladera({ ancho: 10 })), F = laderaFondo(ladera());
    expect(occluded([-20, 1, -F * 0.8], sunVector(3, 90), L, -1)).toBe(true);
    expect(occluded([0, 1, -F - 20], sunVector(3, 180), L, -1)).toBe(true);
  });
  it('avance = alto / tan(inclinación), y el contorno va del pie a la cima', () => {
    expect(laderaFondo(ladera({ alto: 10, pend: 45 }))).toBeCloseTo(10, 9);
    const q = obstacleOutline(ladera({ alto: 10, pend: 45, ancho: 6, x: 2, y: 5 }))!;
    expect(Math.min(...q.map(a => a[1]))).toBeCloseTo(5, 9); expect(Math.max(...q.map(a => a[1]))).toBeCloseTo(15, 9);
    expect(Math.min(...q.map(a => a[0]))).toBeCloseTo(-1, 9); expect(Math.max(...q.map(a => a[0]))).toBeCloseTo(5, 9);
  });
  it('distancia del pie a la casa: se mide exacta y se puede fijar', () => {
    const p: Project = { ...defaultProject(), volumes: [casa()] }, o = ladera({ y: 12, ancho: 40 });
    expect(distanceToHouse(p, o)!.d).toBeCloseTo(8, 9);
    for (const rot of [0, 45, 270]) { const l = { ...o, rot }, q = laderaA(p, l, 15)!; expect(distanceToHouse(p, { ...l, ...q })!.d).toBeCloseTo(15, 2); }
    expect(distanceToHouse(p, { ...o, y: 1 })!.inside).toBe(true);
  });
  it('en el proyecto quita difusa a los paneles y no bloquea un campo que pasa por encima de su parte baja', () => {
    const p0 = defaultProject();
    const campo = (altura: number, y: number): Project => ({ ...p0, volumes: [], fields: [{ id: uid(), nombre: 'C', x: 0, y, montaje: 'inclinada', rango: '10-15', tilt: 15, azim: 0, filas: 1, mods: 2, enAlto: 1, orient: 'V', pitch: 5, altura }] });
    const con = (p: Project, o: Obstacle) => buildLayout({ ...p, obstacles: [o] }), o = ladera({ y: 6, ancho: 60 });
    const lejos = con(campo(0.5, 0), o).lay, sin = buildLayout(campo(0.5, 0)).lay;
    expect(lejos.modules).toHaveLength(2); expect(difusaMes(diffuseShading(lejos), 0, 1)).toBeGreaterThan(difusaMes(diffuseShading(sin), 0, 1));
    expect(con(campo(5, 8), o).lay.modules).toHaveLength(2);        // terreno a ~1–2 m, paneles a 5 m
    expect(con(campo(0.5, 12), o).lay.modules).toHaveLength(0);     // enterrados en la ladera
  });
  it('se guarda y se vuelve a abrir con su inclinación', () => {
    const p = migrate(JSON.parse(JSON.stringify({ ...defaultProject(), obstacles: [ladera({ pend: 22 })] })) as Project);
    expect(p.obstacles[0]).toEqual(ladera({ pend: 22 }));
  });
});
