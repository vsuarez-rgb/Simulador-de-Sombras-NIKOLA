// Acciones del store para el diseño: mover y apilar volúmenes, figuras, módulos quitados y cables.
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../../store';
import { blockRoofHeight, buildLayout, defaultProject, figuraMundo, insideBlock, VOL_TEMPLATES, type Project } from '../project';
import type { Generacion } from '../rapida';
import { estaEn, ficha } from '../../proyectos';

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

  it('los campos nuevos con estructura parten con la inclinación de la simulación de generación', () => {
    const f = { montaje: 'techoInclinada', az: 300, tilt: 27 };
    S().setProject({ ...proyecto(), volumes: proyecto().volumes.filter(v => v.id !== 'B'), fields: [], generacion: { f, out: { f } } as unknown as Generacion });
    S().addField('techo', 'A'); S().addField('suelo');
    const [t, g] = S().project.fields;
    expect([t.tilt, t.rango, t.azim]).toEqual([27, '15-30', 0]); expect([g.tilt, g.azim]).toEqual([27, -60]);
    expect(buildLayout(S().project).fieldInfo.flatMap(x => x.avisos)).toEqual([]);
  });
  it('reemplazar un proyecto con diseño crea otro; uno sin nada dibujado se completa y conserva su generación', () => {
    const id = S().project.id, g = { f: {}, out: null } as unknown as Generacion;
    S().setProject(proyecto()); expect(S().project.id).not.toBe(id);
    S().undo(); expect(S().project.id).toBe(id);
    S().abrirProyecto({ ...defaultProject(), id: 'n', nombre: 'ON 1', generacion: g }, 'estimar');
    expect([S().vista, S().past.length]).toEqual(['estimar', 0]);
    S().setProject(proyecto()); expect([S().project.id, S().project.generacion]).toEqual(['n', g]);
  });
  it('en el inicio cada proyecto sale en la pestaña de lo que tiene, y ninguno queda fuera de las dos', () => {
    const g = { f: {}, out: null } as unknown as Generacion, en = (p: Project) => { const f = ficha({ ...p, id: 'x' }, 0); return [estaEn(f, 'estimar'), estaEn(f, 'sombras')]; };
    expect(en(defaultProject())).toEqual([false, true]); expect(en(proyecto())).toEqual([false, true]);
    expect(en({ ...defaultProject(), generacion: g })).toEqual([true, false]);
    expect(en({ ...defaultProject(), generacion: { ...g, pasado: true } })).toEqual([true, true]);
    expect(en({ ...proyecto(), generacion: g })).toEqual([true, true]);
    // ficha guardada por la versión anterior, sin el dato: siempre sale en sombras
    expect(estaEn({ ...ficha({ ...proyecto(), id: 'x' }, 0), en: undefined }, 'sombras')).toBe(true);
  });
  it('deshacer no toca la simulación de generación', () => {
    const g = { f: {}, out: null } as unknown as Generacion;
    S().moveVol('A', 5, 0); S().setGeneracion(g); S().undo();
    expect(S().project.volumes[0].x).toBe(0); expect(S().project.generacion).toBe(g);
  });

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
  describe('un campo montado no sale de su techo', () => {
    const F = () => S().project.fields[0], bloqueados = () => buildLayout(S().project).fieldInfo[0].bloqueados;
    const con = (techo: 'plano' | 'una_agua' | 'dos_aguas' | 'cuatro_aguas', rot: number, f: object = {}) => {
      const p = proyecto(), coplanar = techo !== 'plano';
      S().setProject({ ...p, obstacles: [], volumes: [{ ...p.volumes[0], ancho: 14, fondo: 10, techo, rot }, p.volumes[2]], fields: [{ ...p.fields[0], montaje: coplanar ? 'coplanar' : 'inclinada', altura: 0.12, ...f }] });
    };
    for (const techo of ['plano', 'una_agua', 'dos_aguas'] as const) for (const rot of [0, 30, 90, 200]) it(`${techo}, casa a ${rot}°: en cualquier dirección todos los módulos caben`, () => {
      con(techo, rot);
      for (let a = 0; a < 360; a += 15) {
        S().setField('f', { x: 40 * Math.cos(a * Math.PI / 180), y: 40 * Math.sin(a * Math.PI / 180) }); S().dropField('f');
        expect(F().vol).toBe('A'); expect(bloqueados()).toEqual([]);
      }
    });
    it('cuatro aguas: sigue en su techo', () => {
      con('cuatro_aguas', 20);
      for (const [x, y] of [[40, 0], [0, 40], [-40, 0], [0, -40]]) { S().setField('f', { x, y }); S().dropField('f'); expect(F().vol).toBe('A'); expect(insideBlock(S().project.volumes[0], F().x, F().y)).toBe(true); }
    });
    it('pasa entero al otro faldón, sin quedar sobre la cumbrera', () => {
      con('dos_aguas', 0);
      S().setField('f', { x: 0, y: 0.1 }); const a = F().y; expect(bloqueados()).toEqual([]);
      S().setField('f', { x: 0, y: -0.1 }); expect(bloqueados()).toEqual([]);
      expect(a * F().y).toBeLessThan(0);
    });
    it('no se cambia a otro techo al soltarlo encima, y con las flechas tampoco sale', () => {
      con('plano', 0);
      S().setField('f', { x: 20, y: 0 }); S().dropField('f'); expect(F().vol).toBe('A');
      S().set({ sel: { kind: 'field', id: 'f' } });
      for (let i = 0; i < 30; i++) S().moveSel(1, 0);
      expect(bloqueados()).toEqual([]);
    });
    it('al agregar módulos junto al borde, el campo se corre hacia adentro', () => {
      con('plano', 0, { x: 5, y: 0 }); S().setField('f', { mods: 8 });
      expect(F().x).toBeLessThan(5); expect(bloqueados()).toEqual([]);
    });
    it('figura en L: no entra al hueco', () => {
      const p = proyecto();
      S().setProject({ ...p, volumes: [], fields: [] });
      S().addVolPoly([[0, 0], [12, 0], [12, 5], [5, 5], [5, 12], [0, 12]]);
      const v = S().project.volumes[0];
      S().setProject({ ...S().project, fields: [{ ...p.fields[0], vol: v.id, x: 2.5, y: 2.5 }] });
      for (let i = 0; i < 40; i++) S().setField('f', { x: 2.5 + i * 0.25, y: 2.5 + i * 0.25 });
      expect(bloqueados()).toEqual([]);
    });
    it('en el suelo se mueve libre y al soltarlo sobre un techo queda montado', () => {
      con('plano', 0, { vol: undefined, x: 0, y: 20 });
      S().setField('f', { x: -30, y: 25 }); S().dropField('f'); expect([F().x, F().y, F().vol]).toEqual([-30, 25, undefined]);
      S().setField('f', { x: 6.5, y: 0 }); S().dropField('f'); expect(F().vol).toBe('A'); expect(bloqueados()).toEqual([]);
    });
  });
  describe('arrastre con el mouse', () => {
    const F = () => S().project.fields[0], bloqueados = () => buildLayout(S().project).fieldInfo[0].bloqueados;
    const drag = (x: number, y: number) => S().dragField('f', x, y, 'inclinada');
    it('dentro de su techo no pasa los bordes', () => {
      drag(5.9, 0); expect(F().vol).toBe('A'); expect(bloqueados()).toEqual([]); expect(F().x).toBeLessThan(5.9);
    });
    it('fuera de todo techo pasa al suelo, y sobre otro techo queda montado en él', () => {
      drag(0, 15); expect(F().vol).toBeUndefined(); expect([F().x, F().y]).toEqual([0, 15]); expect(F().montaje).toBe('inclinada');
      drag(20, 0); expect(F().vol).toBe('C'); expect(insideBlock(S().project.volumes[2], F().x, F().y)).toBe(true);
      drag(0, -2); expect(F().vol).toBe('A');
    });
    it('un campo coplanar llevado al suelo queda con estructura mirando hacia donde miraba', () => {
      const p = proyecto();
      S().setProject({ ...p, obstacles: [], volumes: [{ ...p.volumes[0], techo: 'dos_aguas' }], fields: [{ ...p.fields[0], montaje: 'coplanar', altura: 0.12, x: 0, y: 2 }] });
      S().dragField('f', 0, 20, 'coplanar');
      expect(F().vol).toBeUndefined(); expect(F().montaje).toBe('inclinada'); expect(F().azim).toBe(0); expect(F().tilt).toBe(20);
      S().dragField('f', 0, 2, 'coplanar'); expect(F().vol).toBe('A'); expect(F().montaje).toBe('coplanar');
    });
  });
  it('la inclinación es la misma con módulos verticales u horizontales, de 0 a 30°', () => {
    S().setProject({ ...proyecto(), volumes: [], obstacles: [], fields: [{ ...proyecto().fields[0], vol: undefined, x: 0, y: 0 }] });
    for (const tilt of [0, 12, 30]) {
      S().setField('f', { tilt });
      const ang = () => { const t = buildLayout(S().project).lay.tables[0]; return Math.acos(t.n[1]) * 180 / Math.PI; };
      S().setField('f', { orient: 'V' }); const v = ang();
      S().setField('f', { orient: 'H' }); const h = ang();
      expect(v).toBeCloseTo(tilt, 6); expect(h).toBeCloseTo(tilt, 6);
      expect(buildLayout(S().project).fieldInfo[0].avisos.filter(a => a.includes('Inclinación'))).toEqual([]);
    }
  });
  it('un campo nuevo viene de 4 módulos por fila y 2 filas', () => {
    S().setProject({ ...defaultProject(), volumes: [{ ...VOL_TEMPLATES.casa, id: 'A', x: 0, y: 0, rot: 0 }] });
    S().addField('techo', 'A'); expect([S().project.fields[0].mods, S().project.fields[0].filas]).toEqual([4, 2]);
    S().addField('suelo'); expect([S().project.fields[1].mods, S().project.fields[1].filas]).toEqual([4, 2]);
  });
  describe('estructura sobre techo inclinado', () => {
    const F = () => S().project.fields[0];
    /** menor distancia vertical entre las mesas y el techo (esquinas y puntos intermedios) */
    const holgura = () => {
      const { lay } = buildLayout(S().project), v = S().project.volumes[0]; let min = Infinity;
      for (const t of lay.tables) for (let a = 0; a <= 8; a++) for (let b = 0; b <= 8; b++) {
        const q = [0, 1, 2].map(k => t.P[k] + t.u[k] * t.W * a / 8 + t.v[k] * t.L * b / 8), h = blockRoofHeight(v, q[0], -q[2]);
        if (h != null) min = Math.min(min, q[1] - h);
      }
      return min;
    };
    const con = (techo: 'una_agua' | 'dos_aguas' | 'cuatro_aguas', rot: number, pendiente: number) => {
      const p = proyecto();
      S().setProject({ ...p, obstacles: [], fields: [], volumes: [{ ...p.volumes[0], ancho: 14, fondo: 10, techo, rot, pendiente }] });
      S().addField('techo', 'A'); S().setField(F().id, { mods: 4 }); S().setMontaje(F().id, 'inclinada');
    };
    for (const techo of ['una_agua', 'dos_aguas', 'cuatro_aguas'] as const) for (const rot of [0, 90, 130]) for (const pend of [10, 25, 40]) it(`${techo} a ${rot}°, pendiente ${pend}°: cabe, sobre el techo y alineada`, () => {
      con(techo, rot, pend);
      const { fieldInfo } = buildLayout(S().project);
      expect(F().montaje).toBe('inclinada'); expect(F().tilt).toBe(Math.min(30, Math.max(15, pend + 10)));
      if (techo !== 'cuatro_aguas') expect(fieldInfo[0].bloqueados).toEqual([]);
      // sobre 30° de techo la estructura (máx. 30°) queda con menos inclinación que el faldón: solo ese aviso
      expect(fieldInfo[0].avisos.filter(a => !a.includes('en gris') && !(pend > 30 && a.includes('menos inclinación')))).toEqual([]);
      expect(holgura()).toBeGreaterThan(0.14);
    });
    it('con cualquier giro o inclinación no se mete en el techo', () => {
      con('dos_aguas', 0, 25);
      for (const tilt of [10, 20, 45]) for (let azim = -180; azim < 180; azim += 45) { S().setField(F().id, { tilt, azim }); expect(holgura()).toBeGreaterThan(0.14); }
    });
    it('al arrastrarla al otro faldón gira con él y no cruza la cumbrera', () => {
      con('dos_aguas', 0, 25); const y0 = F().y, az = F().azim;
      S().setField(F().id, { x: 0, y: -y0 });
      expect(F().y * y0).toBeLessThan(0); expect(Math.abs(Math.abs(F().azim - az) - 180)).toBeLessThan(1e-6);
      expect(buildLayout(S().project).fieldInfo[0].bloqueados).toEqual([]); expect(holgura()).toBeGreaterThan(0.14);
    });
    it('«Ajustar al techo» arregla un campo mal puesto y conserva la estructura', () => {
      con('dos_aguas', 0, 25); const p = S().project;
      S().setProject({ ...p, fields: [{ ...F(), y: 0.2, filas: 2, pitch: 4.5, tilt: 15, azim: 0 }] });
      S().mountField(F().id, 'A');
      expect(F().montaje).toBe('inclinada'); expect(buildLayout(S().project).fieldInfo[0].avisos).toEqual([]);
    });
    it('volver a pegarla al techo', () => {
      con('dos_aguas', 0, 25); S().setMontaje(F().id, 'coplanar');
      expect(F().altura).toBe(0.12); expect(buildLayout(S().project).fieldInfo[0].bloqueados).toEqual([]);
    });
  });
  it('cables: no se duplican y se borran con su poste', () => {
    S().addCable('p1', 'p2'); S().addCable('p2', 'p1');
    expect(S().project.cables.length).toBe(1);
    S().removeObs('p2');
    expect(S().project.cables.length).toBe(0);
  });
});

describe('store · figuras con techo', () => {
  beforeEach(() => S().setProject({ ...proyecto(), volumes: [], fields: [] }));
  const F = () => S().project.volumes[0];
  /** Contorno en el mundo de la figura, redondeado a mm. */
  const contorno = () => figuraMundo(F()).map(p => p.map(x => Math.round(x * 1000) / 1000 + 0));

  it('al ponerle techo inclinado, el frente queda perpendicular al lado más largo, hacia el norte, y la figura no se mueve', () => {
    S().addVolPoly([[0, 0], [3, 4], [-5, 10], [-8, 6]]); const antes = contorno();
    S().setVol(F().id, { techo: 'una_agua' });
    expect(contorno()).toEqual(antes);
    expect(F().pendiente).toBe(20);
    expect(Math.abs(((F().rot - (Math.atan2(-8, 6) * 180 / Math.PI + 90) + 540) % 360) - 180)).toBeLessThan(1); // lado largo (3, 4) → (−5, 10)
    S().orientarTecho(F().id, 135); expect(F().rot).toBe(135); expect(contorno()).toEqual(antes);
  });
  it('agregar y quitar vértices mantiene el techo de cada lado', () => {
    S().addVolPoly([[0, 0], [8, 0], [8, 5], [0, 5]]);
    S().setVol(F().id, { techo: 'cuatro_aguas', lados: [{}, { hastial: true }, { pendiente: 35 }, {}] });
    const m = figuraMundo(F()), mid: [number, number] = [(m[1][0] + m[2][0]) / 2, (m[1][1] + m[2][1]) / 2];
    S().setVolPoly(F().id, [m[0], m[1], mid, m[2], m[3]], [{}, { hastial: true }, { hastial: true }, { pendiente: 35 }, {}]);
    expect(F().poly).toHaveLength(5); expect(F().lados![3].pendiente).toBe(35);
  });
  it('al girar la figura con un lado, el frente del techo gira lo mismo', () => {
    S().setProject(proyecto()); S().aFigura('A'); const f0 = S().project.volumes.find(v => v.id === 'A')!, m = figuraMundo(f0);
    S().setVolPoly('A', m, undefined, 30); const f = S().project.volumes.find(v => v.id === 'A')!;
    expect(f.rot).toBeCloseTo((f0.rot + 30) % 360, 6); figuraMundo(f).forEach((p, k) => { expect(p[0]).toBeCloseTo(m[k][0], 4); expect(p[1]).toBeCloseTo(m[k][1], 4); });
  });
  it('un cuerpo pasa a figura con las mismas esquinas y la misma altura de muros', () => {
    S().setProject(proyecto()); const A = S().project.volumes.find(v => v.id === 'A')!, alto = A.pisos * A.altoPiso;
    S().aFigura('A'); const f = S().project.volumes.find(v => v.id === 'A')!;
    expect(f.poly).toHaveLength(4); expect(f.ancho).toBeCloseTo(A.ancho, 6); expect(f.pisos * f.altoPiso).toBeCloseTo(alto, 6);
    expect(insideBlock(f, A.x + A.ancho / 2 - 0.1, A.y)).toBe(true);
  });
  it('un cuerpo encima queda apilado sobre el elegido', () => {
    S().setProject(proyecto()); S().addVolSobre('C'); const vs = S().project.volumes, v = vs[vs.length - 1];
    expect(v.sobre).toBe('C'); expect(v.z0).toBeCloseTo(2, 6);
  });
});
