// «Traer vecinos»: lectura de las celdas reales, giro y elección de los edificios. Puntos genéricos, no de clientes.
/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../../store';
import { buildLayout, defaultProject, obstacleOutline, VOL_TEMPLATES, type Volume } from '../project';
import { ALTO_SUPUESTO, celdaDe, comoObstaculo, descargarEdificios, elegirVecinos, leerCelda, sitioExacto, type Edificio } from '../../vecinos';
// @ts-expect-error el proyecto no usa @types/node
import { readFileSync } from 'node:fs';

const leer = (f: string): Uint8Array => new Uint8Array(readFileSync(`public/edificios/${f}`));
const casa = (o: Partial<Volume> = {}): Volume => ({ ...VOL_TEMPLATES.casa, id: 'c', x: 0, y: 0, rot: 0, ...o });
const ed = (o: Partial<Edificio> = {}): Edificio => ({ x: 20, y: 0, ancho: 10, largo: 6, rot: 0, irregular: false, ...o });
let n = 0; const id = () => `v${n++}`;

/** Celda armada a mano con el formato de generar.py. */
function celda(filas: number[][]) {
  const v = (x: number) => { const o: number[] = []; do { o.push((x % 128) + (x >= 128 ? 128 : 0)); x = Math.floor(x / 128); } while (x); return o; };
  const zz = (x: number) => (x < 0 ? -2 * x - 1 : 2 * x), cols = [0, 1, 2, 3, 4, 5].map(c => filas.flatMap((f, i) => v(c < 2 ? zz(f[c] - (i ? filas[i - 1][c] : 0)) : f[c])));
  return new Uint8Array([filas.length, 0, 0, 0, ...cols.flat()]).buffer;
}

describe('celdas de edificios', () => {
  it('lee posición, medidas, giro, pisos y alto', () => {
    // celda 3_1131_2187: esquina SO en -33,45, -70,65
    const es = leerCelda('3_1131_2187', celda([[4000, 4000, 40, 24, 32, 1 | (1 << 2) | (3 << 4)], [3960, 4100, 30, 30, 0, 2 | (2 << 2) | (75 << 4)], [9000, 9000, 8, 8, 0, 0]]), -33.45 + 1000 / 111000, -70.65 + 1000 / (111320 * Math.cos((33.425 * Math.PI) / 180)), 60);
    expect(es).toHaveLength(2);
    expect(es[0].x).toBeCloseTo(0, 6); expect(es[0].y).toBeCloseTo(0, 6);
    expect(es[0]).toMatchObject({ ancho: 10, largo: 6, rot: 135, irregular: false, pisos: 3 });
    expect(es[1]).toMatchObject({ rot: 0, irregular: true, alto: 7.5 }); expect(es[1].x).toBeCloseTo(-10, 0); expect(es[1].y).toBeCloseTo(25, 0);
  });
  it('un lado a 45° del Este (antihorario) queda apuntando al noreste', () => {
    const q = obstacleOutline(comoObstaculo(ed({ x: 0, rot: 135, ancho: 10, largo: 1 }), 'a'))!, lejos = q.filter(p => p[0] > 0);
    lejos.forEach(p => expect(p[1]).toBeGreaterThan(2));
  });
  it('falla con un archivo cortado', () => { const b = celda([[1, 1, 40, 24, 0, 0]]); expect(() => leerCelda('3_1131_2187', b.slice(0, b.byteLength - 1), 0, 0, 1e9)).toThrow('incompleto'); });
  it('la copia de Chile trae edificios en puntos genéricos de varias ciudades', async () => {
    vi.stubGlobal('fetch', async (u: string) => { const f = u.split('edificios/')[1]; return new Response(leer(f), { headers: { 'content-type': f.endsWith('json') ? 'application/json' : 'application/octet-stream' } }); });
    try {
      for (const [la, lo] of [[-33.431, -70.61], [-33.53, -70.58], [-32.935, -71.53], [-23.64, -70.395], [-38.735, -72.6]]) {
        const es = await descargarEdificios(la, lo, 200);
        expect(es.length).toBeGreaterThan(20); expect(es.every(e => e.ancho > 0 && e.largo > 0 && e.rot >= 0 && e.rot < 180 && Math.hypot(e.x, e.y) <= 200)).toBe(true);
      }
      expect(await descargarEdificios(-33.4, -75, 200)).toEqual([]); // mar
    } finally { vi.unstubAllGlobals(); }
  });
  it('elige la celda más fina que contiene el punto', () => {
    // -33,45 → iy = 1131; -70,65 → ix = 2187 (nivel 3)
    expect(celdaDe(new Set(['0_141_273', '1_282_546']), -33.45, -70.65)).toBe('1_282_546');
    expect(celdaDe(new Set(['0_141_273']), -33.45, -70.65)).toBe('0_141_273');
    expect(celdaDe(new Set(), -33.45, -70.65)).toBeNull();
  });
  it('exige un punto exacto', () => { expect(sitioExacto(-33.45, -70.66)).toBe(false); expect(sitioExacto(-33.4312, -70.61)).toBe(true); });
});

describe('elección de vecinos', () => {
  it('deja fuera la propia casa y los lejanos, y conserva el pareado que se monta un poco', () => {
    const r = elegirVecinos([ed({ x: 1, ancho: 11, largo: 8 }), ed({ x: 11.5, ancho: 12, largo: 8 }), ed({ x: 80 }), ed({ x: 0, y: 30 })], [casa()], [], id);
    expect([r.nuevos.length, r.propios, r.encima]).toEqual([2, 1, 1]); expect(r.nuevos[0].x).toBe(11.5); // el más cercano primero
  });
  it('un contorno que encierra la casa entera cuenta como la casa', () => expect(elegirVecinos([ed({ x: 20, ancho: 60, largo: 9 })], [casa()], [], id)).toMatchObject({ nuevos: [], propios: 1 }));
  it('sin casa dibujada mide desde el punto del sitio', () => expect(elegirVecinos([ed({ x: 0 }), ed(), ed({ x: 60 })], [], [], id)).toMatchObject({ propios: 1, nuevos: [{ x: 20 }] }));
  it('no repite los que ya están puestos', () => expect(elegirVecinos([ed({ x: 20.5 })], [casa()], [comoObstaculo(ed(), 'z')], id).nuevos).toEqual([]));
  it('alto: del mapa, por pisos o supuesto', () => {
    const a = (e: Partial<Edificio>) => { const o = comoObstaculo(ed(e), 'a'); return [o.alto, o.mapa!.alto, o.porConfirmar]; };
    expect([a({ alto: 9.4 }), a({ pisos: 3 }), a({})]).toEqual([[9.4, 'mapa', true], [7.8, 'pisos', true], [ALTO_SUPUESTO, 'supuesto', true]]);
  });
});

describe('vecinos en el proyecto', () => {
  const S = () => useStore.getState(), vec = () => S().project.obstacles.filter(o => o.mapa);
  beforeEach(() => { S().setProject({ ...defaultProject(), volumes: [casa()] }); S().ponerVecinos([comoObstaculo(ed(), 'a'), comoObstaculo(ed({ x: -20 }), 'b')]); });
  it('entran al cálculo, y se confirman al editar el alto o con el botón', () => {
    expect(buildLayout(S().project).lay.prims.filter(q => q.kind === 'edificio')).toHaveLength(2);
    S().setObs('a', { x: 21 }); expect(vec()[0].porConfirmar).toBe(true);
    S().setObs('a', { alto: 8 }); S().confirmarAlto('b'); expect(vec().some(o => o.porConfirmar)).toBe(false); expect(vec()[1].alto).toBe(ALTO_SUPUESTO);
  });
  it('volver a traer conserva los confirmados y se puede deshacer', () => {
    // los cambios a menos de 500 ms se deshacen juntos
    const t = Date.now(), reloj = vi.spyOn(Date, 'now').mockReturnValue(t + 1000); S().setObs('a', { alto: 8 });
    reloj.mockReturnValue(t + 2000); S().ponerVecinos([comoObstaculo(ed({ y: 30 }), 'c')]); reloj.mockRestore();
    expect(vec().map(o => o.id)).toEqual(['a', 'c']); S().undo(); expect(vec().map(o => o.id)).toEqual(['a', 'b']);
  });
  it('recorre los que faltan por confirmar, desde el más cercano', () => {
    S().siguienteVecino(); expect(S().sel?.id).toBe('a'); S().siguienteVecino(); expect(S().sel?.id).toBe('b');
    S().confirmarAlto('b'); S().siguienteVecino(); expect(S().sel?.id).toBe('a'); S().confirmarAlto('a'); S().siguienteVecino(); expect(S().sel?.id).toBe('a');
  });
  it('se mueven juntos y se quitan juntos, sin tocar los demás objetos', () => {
    S().addObs('arbol'); const t = S().project.obstacles.find(o => o.tipo === 'arbol')!;
    S().moverVecinos(1, -2); expect(vec().map(o => [o.x, o.y])).toEqual([[21, -2], [-19, -2]]);
    S().quitarVecinos(); expect(S().project.obstacles).toEqual([t]);
  });
});
