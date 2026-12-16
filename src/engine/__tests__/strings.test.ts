// Asignación de strings: automática de partida y editable módulo por módulo.
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../../store';
import { buildLayout, exampleProject, resolveStrings, type Project } from '../project';
import { INVERSORES, invById, invSpec } from '../catalog';

const S = () => useStore.getState();
const lay = () => buildLayout(S().project).lay;
const rs = () => resolveStrings(S().project, lay());
const key = (i: number) => lay().modules[i].key;
/** nombre del string de cada módulo ('' = sin string) */
const de = () => { const r = rs(); return r.stringOf.map(i => (i < 0 ? '' : r.strings[i].name)); };
/** Ejemplo: 2 filas × 5 módulos, con strings automáticos de 5. */
const proyecto = (): Project => { const p = exampleProject(); return { ...p, elec: { ...p.elec, modsPorString: 5 } }; };

describe('strings: automático y editable', () => {
  beforeEach(() => { S().setProject(proyecto()); S().set({ tool: 'string', activeString: null }); });

  it('automático: todos los módulos quedan en un string, repartidos entre los MPPT', () => {
    const r = rs();
    expect(r.strings.map(s => [s.name, s.mods.length, s.mppt])).toEqual([['S1', 5, 0], ['S2', 5, 1]]);
    expect(r.stringOf.every(i => i >= 0)).toBe(true);
  });
  it('cambiar un módulo desde automático pasa a manual y deja el resto igual', () => {
    const antes = de(), i = antes.indexOf('S1'), s2 = rs().strings[1].id;
    S().assignString(key(i), s2);
    expect(S().project.elec.modo).toBe('manual');
    expect(de()).toEqual(antes.map((s, j) => (j === i ? 'S2' : s)));
    expect(rs().strings.map(s => s.mods.length)).toEqual([4, 6]);
  });
  it('string nuevo y sin string', () => {
    S().assignString(key(0), 'nuevo'); expect(de()[0]).toBe('S3');
    S().assignString(key(0), null); expect(de()[0]).toBe('');
    expect(rs().avisos.some(a => a.startsWith('1 módulo(s) sin string'))).toBe(true);
  });
  it('clic en el 3D: sin string activo no cambia nada; con uno activo asigna y quita', () => {
    const i = de().indexOf('S1');
    S().clickModuleElec(key(i)); expect(S().project.elec.modo).toBe('auto');
    S().set({ activeString: rs().strings[1].id });
    S().clickModuleElec(key(i)); expect(de()[i]).toBe('S2');
    S().clickModuleElec(key(i)); expect(de()[i]).toBe('');
  });
  it('asignar un módulo excluido lo vuelve a incluir', () => {
    S().setElec({ excluidos: [key(0)] }); expect(de()[0]).toBe('');
    S().assignString(key(0), rs().strings[0].id);
    expect(S().project.elec.excluidos).toEqual([]); expect(de()[0]).toBe('S1');
  });
  it('repartir los módulos sin string no mueve los demás ni toca los excluidos', () => {
    const libre = de().indexOf('S1'), fuera = de().lastIndexOf('S2');
    S().assignString(key(libre), null); S().setElec({ excluidos: [key(fuera)] });
    const antes = de();
    S().fillStrings();
    expect(de()).toEqual(antes.map((s, j) => (j === libre ? 'S1' : s)));
  });
  it('módulos agregados después en manual: se completan con un string nuevo si no caben', () => {
    S().setProject({ ...proyecto(), obstacles: [] }); // la chimenea bloquearía un módulo nuevo
    S().editStrings(s => s);
    S().setField(S().project.fields[0].id, { mods: 6 });
    expect(de().filter(s => !s).length).toBe(2);
    S().fillStrings();
    expect(de().every(Boolean)).toBe(true); expect(rs().strings.map(s => s.mods.length)).toEqual([5, 5, 2]);
  });
  it('cargar otro proyecto desactiva el string activo', () => {
    S().set({ activeString: 'auto-1' }); S().setProject(proyecto()); expect(S().activeString).toBeNull();
  });
});

describe('inversor del catálogo EMAT', () => {
  beforeEach(() => S().setProject(proyecto()));
  it('elegir un modelo carga sus datos; editarlos a mano lo pasa a personalizado', () => {
    const c = invById('sun2000-10ktl-m1')!;
    S().setElec(invSpec(c));
    expect(S().project.elec).toMatchObject({ invModelo: 'sun2000-10ktl-m1', mpptMin: 140, mpptMax: 980, nMppt: 2, vdcMax: 1100, iscMppt: 19.5, cadenasPorMppt: 1 });
    expect(INVERSORES.every(i => i.vmin < i.vmax && i.vmax < i.vdcMax && i.nMppt >= 1)).toBe(true);
  });
  it('avisa strings sobre el Vdc máx., más strings por MPPT de los que admite y Isc sobre el máximo', () => {
    S().setField(S().project.fields[0].id, { mods: 6 }); // 12 módulos: Voc en frío ≈ 660 V
    S().setElec({ ...invSpec(invById('sun2000-5ktl-l1')!), modsPorString: 12 });
    expect(rs().avisos.some(a => a.includes('sobre el máximo DC del inversor (600 V)'))).toBe(true);
    S().setElec({ modsPorString: 6, nMppt: 1 });
    expect(rs().avisos.some(a => a.includes('2 strings en paralelo, el inversor admite 1'))).toBe(true);
    S().setElec({ cadenasPorMppt: 2 });
    expect(rs().avisos.some(a => a.includes('Isc ≈ 29.1 A sobre el máximo del inversor (18 A)'))).toBe(true);
  });
});
