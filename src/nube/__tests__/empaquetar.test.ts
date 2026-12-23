import { describe, expect, it } from 'vitest';
import { exampleProject, type Project, type Weather } from '../../engine/project';
import { nuevoId, useStore } from '../../store';
import { separar, unir } from '../empaquetar';

const img = `data:image/png;base64,${btoa('una imagen cualquiera')}`;
const clima: Weather = { nombre: 'x', fuente: 'y', tz: -4, offset: 0, m: [1], d: [2], h: [3.5], ghi: [4], dni: [5], dhi: [6], ta: [7] };
const foto = { key: 'k1', x: 1, y: 2, w: 3, h: 4, rot: 0, opacidad: 1, visible: true };
const proyecto = (): Project => ({ ...exampleProject(), id: nuevoId(), clima, plano: { origen: {}, pendientes: [], notas: [], foto } });

describe('proyecto en la nube', () => {
  it('ida y vuelta: conserva todo, con el clima y la foto aparte', async () => {
    const p = proyecto(), { datos, subir, faltan } = await separar(p, async k => (k === 'k1' ? img : null));
    expect(faltan).toEqual([]); expect(subir.map(a => a.ruta.split('/')[0])).toEqual(['clima', 'fotos']);
    const texto = JSON.stringify(datos); expect(texto).not.toContain('ghi'); expect(texto).not.toContain('base64');
    let vuelta = '';
    const r = await unir(JSON.parse(texto), async ruta => subir.find(a => a.ruta === ruta)!.cuerpo, async d => { vuelta = d; return 'k2'; });
    expect(vuelta).toBe(img);
    const { id: _, ...esperado } = p; // eslint-disable-line @typescript-eslint/no-unused-vars
    expect(r).toEqual({ ...esperado, plano: { ...p.plano, foto: { ...foto, key: 'k2' } } });
  });
  it('el mismo contenido da la misma ruta, y una foto que no está se avisa', async () => {
    const a = await separar(proyecto(), async () => img), b = await separar(proyecto(), async () => null);
    expect(b.datos.archivos.clima).toBe(a.datos.archivos.clima); expect(b.faltan).toEqual(['la foto aérea']); expect(b.datos.archivos.foto).toBeUndefined();
  });
  it('no acepta datos de otro formato', async () => { await expect(unir({} as never, async () => new Blob(), async () => '')).rejects.toThrow('formato'); });
});

describe('identidad del proyecto', () => {
  const S = () => useStore.getState();
  it('un archivo abierto es un proyecto nuevo; uno de la nube conserva su id, y deshacer vuelve al anterior', () => {
    expect(nuevoId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    S().setProject({ ...exampleProject(), id: 'ajeno' }); const a = S().project.id; expect(a).not.toBe('ajeno');
    S().setProject(exampleProject(), 'nube-1'); expect(S().project.id).toBe('nube-1');
    S().setSite({ lat: -30 }); expect(S().project.id).toBe('nube-1');
    S().undo(); S().undo(); expect(S().project.id).toBe(a);
  });
});
