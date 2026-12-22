// Deshacer/rehacer, invertir la caída de un techo y supuestos de un plano importado.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../../store';
import { buildLayout, defaultProject, resolveStrings, VOL_TEMPLATES, type Project } from '../project';

const S = () => useStore.getState();
const proyecto = (): Project => ({
  ...defaultProject(),
  volumes: [{ ...VOL_TEMPLATES.casa, id: 'A', x: 1, y: 2, rot: 30, techo: 'una_agua', alero: 0, pendiente: 20 }],
  fields: [{ id: 'f', nombre: 'F', x: 1, y: 2, montaje: 'coplanar', rango: '15-30', tilt: 20, azim: 30, filas: 1, mods: 4, enAlto: 2, orient: 'V', pitch: 3, altura: 0.12, vol: 'A' }],
  elec: { ...defaultProject().elec, modo: 'manual', strings: [{ id: 's1', nombre: 'S1', mppt: 0, mods: ['f|0|0|0', 'f|0|0|1', 'f|0|1|0'] }, { id: 's2', nombre: 'S2', mppt: 1, mods: ['f|0|0|2', 'f|0|0|3', 'f|0|1|1', 'f|0|1|2', 'f|0|1|3'] }] },
  plano: { origen: { 'A.pisos': 'supuesto', 'A.rot': 'supuesto' }, notas: [], pendientes: [{ id: 'altura', texto: 'Altura', claves: ['A.pisos'], paso: 'casa' }, { id: 'azim0', texto: 'Miran', claves: ['A.rot'], paso: 'casa' }] },
});
/** Centro en planta de cada módulo con el string al que pertenece. */
const puestos = () => {
  const { lay } = buildLayout(S().project), rs = resolveStrings(S().project, lay);
  return lay.modules.map((m, i) => { const t = lay.tables[m.table], q = [0, 2].map(k => t.P[k] + t.u[k] * (m.a0 + m.mw / 2) + t.v[k] * (m.b0 + m.ml / 2)); return `${q[0].toFixed(2)} ${q[1].toFixed(2)} ${rs.strings[rs.stringOf[i]].name}`; }).sort();
};

describe('store · historial e importación', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1e6); S().setProject(proyecto()); useStore.setState({ past: [], future: [] }); });

  it('una edición continua es un solo paso; una separada, otro', () => {
    for (let i = 1; i <= 5; i++) { S().setVol('A', { x: i }); vi.advanceTimersByTime(50); }
    vi.advanceTimersByTime(1000); S().setVol('A', { x: 9 });
    expect(S().past).toHaveLength(2);
    S().undo(); expect(S().project.volumes[0].x).toBe(5);
    S().undo(); expect(S().project.volumes[0].x).toBe(1);
    S().redo(); S().redo(); expect(S().project.volumes[0].x).toBe(9);
    expect(S().future).toHaveLength(0);
  });
  it('importar (cambiar de proyecto) se deshace de una vez', () => {
    const antes = S().project; S().setProject(defaultProject()); expect(S().project.fields).toHaveLength(0);
    S().undo(); expect(S().project).toBe(antes);
  });
  it('invertir la caída no mueve los módulos ni los cambia de string, y resuelve el supuesto', () => {
    const a = puestos(); S().invertir({ kind: 'vol', id: 'A' });
    expect(S().project.volumes[0].rot).toBe(210);
    const b = puestos(); expect(b).toHaveLength(8); expect(b).toEqual(a);
    expect(S().project.plano!.pendientes.map(p => p.id)).toEqual(['altura']);
  });
  it('confirmar y editar quitan el supuesto; confirmar no deja resultados desactualizados', () => {
    useStore.setState({ stale: false, yearRes: {} as never });
    S().confirmar('altura'); expect(S().project.plano).toMatchObject({ origen: { 'A.pisos': 'usuario' } }); expect(S().stale).toBe(false);
    S().setVol('A', { pisos: 1 }); expect(S().stale).toBe(true);
    useStore.setState({ yearRes: null });
  });
});
