// Hoja del unilineal: cuál es, y que viaja con el proyecto al exportarlo y abrirlo.
import { describe, expect, it } from 'vitest';
import { defaultProject } from '../../engine/project';
import { hojaUnilineal } from '../abrirPdf';
import { conFoto, guardarFoto, leerFoto, sacarFoto } from '../fondo';

describe('hoja del unilineal', () => {
  it('la que dice «unilineal» o «unifilar»; si varias, la que más lo repite; null si ninguna', () => {
    expect(hojaUnilineal(['PLANTA DE TECHUMBRE', 'DIAGRAMA UNILINEAL  tablero', 'detalles'])).toBe(2);
    expect(hojaUnilineal(['índice: unilineal pág. 3', 'planta', 'Diagrama unifilar · unifilar FV'])).toBe(3);
    expect(hojaUnilineal(['planta', ''])).toBeNull();
  });
  it('se exporta con su imagen y, al abrir el archivo, vuelve a quedar guardada aparte', async () => {
    const data = 'data:image/jpeg;base64,AAAA';
    await guardarFoto('u1', data);
    const p = { ...defaultProject(), plano: { origen: {}, pendientes: [], notas: [], unilineal: { key: 'u1', hoja: 4, w: 4096, h: 2896 } } };
    const ex = await conFoto(p);
    expect(ex.plano!.unilineal!.data).toBe(data);
    const ab = await sacarFoto(JSON.parse(JSON.stringify(ex)));
    expect(ab.plano!.unilineal!.data).toBeUndefined(); expect(ab.plano!.unilineal!.hoja).toBe(4);
    expect(await leerFoto(ab.plano!.unilineal!.key)).toBe(data);
  });
});
