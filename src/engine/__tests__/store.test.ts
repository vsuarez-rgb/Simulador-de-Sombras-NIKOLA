// Acciones del store para el diseño: mover y apilar volúmenes, figuras, módulos quitados y cables.
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../../store';
import { defaultProject, VOL_TEMPLATES, type Project } from '../project';

const S = () => useStore.getState();
const proyecto = (): Project => ({
  ...defaultProject(),
  volumes: [
    { ...VOL_TEMPLATES.casa, id: 'A', x: 0, y: 0, rot: 0, techo: 'plano' },
    { ...VOL_TEMPLATES.bloque, id: 'B', x: 1, y: 1, rot: 0, sobre: 'A' },
    { ...VOL_TEMPLATES.bloque, id: 'C', x: 20, y: 0, rot: 0 },
  ],
  fields: [{ id: 'f', nombre: 'F', x: 0, y: -2, montaje: 'inclinada', rango: '10-15', tilt: 15, azim: 0, filas: 1, mods: 3, enAlto: 1, orient: 'V', pitch: 3, altura: 0.3, vol: 'A' }],
  obstacles: [
    { id: 'p1', tipo: 'poste', x: 10, y: 10, alto: 8, ancho: 0.25, largo: 0.25, rot: 0, copa: 0 },
    { id: 'p2', tipo: 'poste', x: 30, y: 10, alto: 8, ancho: 0.25, largo: 0.25, rot: 0, copa: 0 },
  ],
});

describe('store · diseño', () => {
  beforeEach(() => S().setProject(proyecto()));

  it('mover un volumen arrastra lo apilado encima y sus campos', () => {
    S().moveVol('A', 5, -3);
    const v = (id: string) => S().project.volumes.find(x => x.id === id)!;
    expect([v('A').x, v('A').y]).toEqual([5, -3]);
    expect([v('B').x, v('B').y]).toEqual([6, -2]);
    expect([v('C').x, v('C').y]).toEqual([20, 0]);
    expect([S().project.fields[0].x, S().project.fields[0].y]).toEqual([5, -5]);
    expect(v('B').z0).toBeCloseTo(5.2, 6);
  });
  it('al soltar sobre otro volumen queda apilado; al soltarlo afuera vuelve al suelo', () => {
    S().moveVol('C', -20, 0); S().dropVol('C');
    let C = S().project.volumes.find(x => x.id === 'C')!;
    expect(C.sobre).toBe('B'); expect(C.z0).toBeCloseTo(7.2, 6);
    S().moveVol('C', 30, 0); S().dropVol('C');
    C = S().project.volumes.find(x => x.id === 'C')!;
    expect(C.sobre).toBeUndefined(); expect(C.z0 ?? 0).toBe(0);
  });
  it('al cambiar los pisos del de abajo, lo apilado sube solo', () => {
    S().setVol('A', { pisos: 3 });
    expect(S().project.volumes.find(x => x.id === 'B')!.z0).toBeCloseTo(7.8, 6);
  });
  it('eliminar el apoyo deja lo de encima en el suelo', () => {
    S().removeVol('A');
    const B = S().project.volumes.find(x => x.id === 'B')!;
    expect(B.sobre).toBeUndefined(); expect(B.z0 ?? 0).toBe(0);
  });
  it('figura dibujada: planta local centrada y apilada si cae sobre otro', () => {
    S().addVolPoly([[18, -2], [24, -2], [24, 2], [18, 2]]);
    const vs = S().project.volumes, F = vs[vs.length - 1];
    expect(F.tipo).toBe('figura'); expect([F.x, F.y, F.ancho, F.fondo]).toEqual([21, 0, 6, 4]);
    expect(F.poly![0]).toEqual([-3, -2]);
    expect(F.sobre).toBe('C');
  });
  it('quitar y volver a poner un módulo', () => {
    S().toggleModulo('f', 'f|0|0|1');
    expect(S().project.fields[0].quitados).toEqual(['f|0|0|1']);
    S().toggleModulo('f', 'f|0|0|1');
    expect(S().project.fields[0].quitados).toEqual([]);
  });
  it('cables: no se duplican y se borran con su poste', () => {
    S().addCable('p1', 'p2'); S().addCable('p2', 'p1');
    expect(S().project.cables.length).toBe(1);
    S().removeObs('p2');
    expect(S().project.cables.length).toBe(0);
  });
});
