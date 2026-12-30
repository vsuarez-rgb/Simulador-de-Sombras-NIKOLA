// Casas 3D importadas (formato «modelo-casa»): lectura, paneles en cada techo y sombras.
import { beforeEach, describe, expect, it } from 'vitest';
import CASA_L from './fixtures/casa-l.json?raw';
import { diffuseShading, difusaMes } from '../engine';
import { blockRoofHeight, campoModelo, buildLayout, defaultProject, migrate, techosModelo, VOL_TEMPLATES, volumePrims, type Field, type Project, type Volume } from '../project';
import { simulateYearClear } from '../sim';
import { leerModelo } from '../../techos';
import { armarPrompt, enlaceClaude } from '../../modelo3d/prompt';
import { useStore } from '../../store';

// CASA_L es una casa inventada: cuerpo de 12 × 8 m a dos aguas de 30° y ala de 5 × 6 m de una agua, 15°, que baja al norte.
const conId = (v: Omit<Volume, 'id'>, id = 'v'): Volume => ({ ...v, id });
const propio = (caras: unknown[], extra = {}) => JSON.stringify({ formato: 'modelo-casa', caras, ...extra });

/** La casa a dos aguas normal del simulador escrita como modelo 3D: los mismos triángulos. */
function comoModelo(v: Volume): string {
  const caras: unknown[] = [], r = v.rot * Math.PI / 180, W = v.ancho / 2, D = v.fondo / 2, o = v.alero, H = v.pisos * v.altoPiso, t = Math.tan(v.pendiente * Math.PI / 180);
  const P = (x: number, z: number, lz: number) => [v.x + x * Math.cos(r) - lz * Math.sin(r), v.y - x * Math.sin(r) - lz * Math.cos(r), z];
  const y0 = H - o * t, yr = H + D * t;
  for (const s of [-1, 1]) {
    caras.push({ tipo: 'techo', p: [P(-W - o, y0, s * (D + o)), P(W + o, y0, s * (D + o)), P(W + o, yr, 0), P(-W - o, yr, 0)] });
    caras.push({ tipo: 'muro', p: [P(s * W, 0, -D), P(s * W, 0, D), P(s * W, H, D), P(s * W, yr, 0), P(s * W, H, -D)] });
    caras.push({ tipo: 'muro', p: [P(-W, 0, s * D), P(W, 0, s * D), P(W, H, s * D), P(-W, H, s * D)] });
  }
  return propio(caras);
}

describe('lectura', () => {
  it('una casa en L conserva inclinación y azimut, con techos planos', () => {
    const { volumenes, avisos } = leerModelo(CASA_L), t = techosModelo(conId(volumenes[0]));
    expect(avisos).toEqual([]); expect(t).toHaveLength(3);
    expect(t.map(q => Math.round(q.tilt)).sort()).toEqual([15, 30, 30]);
    for (const q of t) expect(Math.min(q.azim % 180, 180 - q.azim % 180)).toBeLessThan(0.5);
    expect(volumenes[0].malla!.caras.filter(c => c.tipo === 'techo').every(c => c.p.length <= 6)).toBe(true);
  });
  it('el formato propio acepta huecos', () => {
    const sq = (r: number) => [[-r, -r, 3], [r, -r, 3], [r, r, 3], [-r, r, 3]];
    const v = conId(leerModelo(propio([{ tipo: 'techo', p: sq(4), huecos: [sq(1).reverse()] }, { tipo: 'suelo', p: sq(4).map(p => [p[0], p[1], 0]) }])).volumenes[0]);
    expect(techosModelo(v)[0].area).toBeCloseTo(60, 3);
  });
  it('techos con su inclinación, azimut y superficie, ordenados por tamaño y centrados en el origen', () => {
    const { volumenes, avisos } = leerModelo(CASA_L, 'casa.json'), v = conId(volumenes[0]), t = techosModelo(v);
    expect(volumenes).toHaveLength(1); expect(avisos).toEqual([]);
    expect(t).toHaveLength(3);
    const sur = t.find(q => Math.abs(q.azim - 180) < 5)!, norte = t.filter(q => q.azim < 5 || q.azim > 355);
    expect(sur.tilt).toBeCloseTo(30, 0); expect(sur.area).toBeGreaterThan(0.95 * 48 / Math.cos(Math.PI / 6)); expect(sur.area).toBeLessThan(1.05 * 48 / Math.cos(Math.PI / 6));
    expect(norte.map(q => q.tilt).sort((a, b) => a - b)[0]).toBeGreaterThan(13.5); expect(norte.map(q => q.tilt).sort((a, b) => a - b)[0]).toBeLessThan(16.5);
    expect(t[0].area).toBeGreaterThanOrEqual(t[1].area);
    expect(v.ancho).toBeCloseTo(12, 1); expect(v.fondo).toBeCloseTo(14, 1);
    expect(Math.abs(v.x) + Math.abs(v.y)).toBeLessThan(0.01);
    // cumbrera a 103 + 4·tan 30° sobre un suelo a 100 m
    const y = v.y + (0 - 3); expect(blockRoofHeight(v, 0, y)!).toBeGreaterThan(5.2); expect(blockRoofHeight(v, 0, y)!).toBeLessThan(5.4);
    expect(blockRoofHeight(v, -4, 5)).toBeNull(); // el hueco de la L
  });
  it('respeta los huecos de una cara y usa el techo más alto cuando hay dos', () => {
    const sq = (a: number, b: number, z: number) => [[-a, -b, z], [a, -b, z], [a, b, z], [-a, b, z]];
    const v = conId(leerModelo(propio([{ tipo: 'techo', p: sq(5, 5, 3), huecos: [sq(1, 1, 3).reverse()] }])).volumenes[0]);
    expect(blockRoofHeight(v, 3, 3)).toBeCloseTo(0, 6); expect(blockRoofHeight(v, 0, 0)).toBeNull();
    expect(techosModelo(v)[0].area).toBeCloseTo(100 - 4, 6);
    const dos = conId(leerModelo(propio([{ tipo: 'techo', p: sq(4, 4, 3) }, { tipo: 'techo', p: sq(1, 1, 5) }, { tipo: 'suelo', p: sq(4, 4, 0) }])).volumenes[0]);
    expect(blockRoofHeight(dos, 0, 0)).toBeCloseTo(5, 6); expect(blockRoofHeight(dos, 2, 2)).toBeCloseTo(3, 6);
  });
  it.each([['no es json', 'hola'], ['otro json', '{"a":1}'], ['un modelo de otro programa', '{"type":"CityJSON","CityObjects":{}}'], ['un techo sin superficie', propio([{ tipo: 'techo', p: [[0, 0, 3], [1, 0, 3]] }])], ['sin techos', propio([{ tipo: 'muro', p: [[0, 0, 0], [1, 0, 0], [1, 0, 1]] }])], ['coordenada mala', propio([{ tipo: 'techo', p: [[0, 0, 'x'], [1, 0, 0], [1, 1, 1]] }])]])('rechaza %s con un mensaje', (_, t) => {
    expect(() => leerModelo(t)).toThrow(/[a-z]{4}/);
  });
  it('avisa si un techo no es plano', () => {
    expect(leerModelo(propio([{ tipo: 'techo', p: [[0, 0, 3], [4, 0, 3], [4, 4, 3], [0, 4, 4]] }])).avisos[0]).toMatch(/no son planos/);
  });
});

describe('prompt para Claude', () => {
  it('lleva los datos escritos, dice cuando faltan y cabe en el enlace a la app', () => {
    const p = armarPrompt('alero $& de\n9,4 m', '');
    expect(p).toContain('Medida real conocida: alero $& de 9,4 m'); expect(p).toContain('Observaciones: ninguna'); expect(p).not.toContain('{{');
    expect(armarPrompt(' ', '')).toContain('no la inventes');
    expect(armarPrompt('x'.repeat(200), 'x'.repeat(400)).length).toBeLessThan(14000);
    expect(decodeURIComponent(enlaceClaude(p).split('?q=')[1])).toBe(p);
  });
  it('el ejemplo que muestra el prompt se abre en el simulador, con sus avisos', () => {
    const p = armarPrompt('', ''), { volumenes, avisos } = leerModelo(p.slice(p.indexOf('{\n  "formato"'), p.indexOf('\n- tipo: "techo"')));
    expect(techosModelo(conId(volumenes[0])).map(t => [Math.round(t.tilt), Math.round(t.azim) % 360]).sort((a, b) => a[1] - b[1])).toEqual([[27, 0], [27, 180]]);
    expect(avisos).toEqual([expect.stringMatching(/escala es provisional/)]);
  });
  it('avisa cuántos techos son supuestos', () => {
    const p = [[0, 0, 3], [4, 0, 3], [4, 4, 3], [0, 4, 3]];
    expect(leerModelo(propio([{ tipo: 'techo', p, origen: 'supuesto' }, { tipo: 'techo', p, origen: 'medido' }])).avisos).toEqual([expect.stringMatching(/^1 de 2 techos/)]);
  });
});

describe('cálculo', () => {
  it.each([0, 37, 200])('la misma casa como modelo y como volumen da las mismas sombras y energía (frente al %i°)', rot => {
    const casa: Volume = { ...VOL_TEMPLATES.casa, id: 'v', x: 0, y: 0, rot }, r = rot * Math.PI / 180, mod = conId(leerModelo(comoModelo(casa)).volumenes[0]);
    const f: Field = { id: 'f', nombre: 'c', x: 2.4 * Math.sin(r), y: 2.4 * Math.cos(r), montaje: 'coplanar', rango: '10-15', tilt: 12, azim: 0, filas: 1, mods: 4, enAlto: 1, orient: 'V', pitch: 3, altura: 0.12, vol: 'v' };
    const p = (v: Volume): Project => ({ ...defaultProject(), volumes: [v], fields: [f], obstacles: [{ id: 'c', tipo: 'chimenea', x: 2.4 * Math.sin(r) + 3.4 * Math.cos(r), y: 2.4 * Math.cos(r) - 3.4 * Math.sin(r), alto: 1.5, ancho: 0.6, largo: 0.6, rot: 0, copa: 0 }] });
    const [a, b] = [casa, mod].map(v => {
      const q = p(v), { lay, fieldInfo } = buildLayout(q), d = diffuseShading(lay), sp = { lat: q.site.lat, lon: q.site.lon, tz: q.site.tz, albedo: q.site.albedo, gammaP: -0.29, noct: 45 };
      return { lay, info: fieldInfo[0], d: lay.modules.map((_, i) => difusaMes(d, i, 6)), g: simulateYearClear(lay, d, sp as never, null, 2026).mods.map(m => [m.Gtot, m.sombraDirecta]) };
    });
    expect(a.lay.modules).toHaveLength(4); expect(b.lay.modules).toHaveLength(4);
    expect(b.info.tilt).toBeCloseTo(a.info.tilt, 1); expect(Math.abs(b.info.azim - a.info.azim)).toBeLessThan(0.11);
    a.lay.tables[0].P.forEach((c, i) => expect(b.lay.tables[0].P[i]).toBeCloseTo(c, 2));
    a.d.forEach((x, i) => expect(b.d[i]).toBeCloseTo(x, 3));
    a.g.forEach(([G, s], i) => { expect(b.g[i][0] / G).toBeCloseTo(1, 3); expect(b.g[i][1]).toBeCloseTo(s, 3); });
    expect(a.g.some(([, s]) => s > 0.001)).toBe(true); // la chimenea sí da sombra
  });
  it('gira y se apila como los demás volúmenes', () => {
    const v = conId(leerModelo(CASA_L).volumenes[0]), g = { ...v, rot: 90, z0: 3 }, h = blockRoofHeight(v, 0, -1)!;
    // girar 90° horario lleva el sur al oeste (el punto queda lejos del borde del techo)
    expect(blockRoofHeight(g, -1, 0)).toBeCloseTo(h + 3, 6);
    expect((techosModelo(v)[0].azim + 90) % 360).toBeCloseTo(techosModelo(g)[0].azim, 1);
    expect(Math.min(...volumePrims(g).flatMap(p => (p.type === 'tri' ? [p.min[1]] : [])))).toBeCloseTo(3, 3);
  });
  it('un colector o una chimenea del modelo bloquea los módulos que tapa', () => {
    const sq = (x0: number, x1: number, y0: number, y1: number, z: number) => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
    const con = (otro: boolean) => conId(leerModelo(propio([{ tipo: 'techo', p: sq(-6, 6, -4, 4, 3) }, { tipo: 'suelo', p: sq(-6, 6, -4, 4, 0) }, ...(otro ? [{ tipo: 'otro', p: sq(-0.3, 0.3, -0.3, 0.3, 4) }] : [])])).volumenes[0]);
    const n = (v: Volume) => buildLayout({ ...defaultProject(), volumes: [v], fields: [{ id: 'f', nombre: '', x: 0, y: 0, montaje: 'coplanar', rango: '10-15', tilt: 0, azim: 0, filas: 1, mods: 5, enAlto: 1, orient: 'V', pitch: 3, altura: 0.1, vol: 'v' }] }).lay.modules.length;
    expect(n(con(false))).toBe(5); expect(n(con(true))).toBe(4);
    // el campo automático lo esquiva
    const c = campoModelo(con(true), -33, 1.15, 2.3, { filas: 1, mods: 5 })!; expect(c.mods).toBe(5); expect(Math.abs(c.y)).toBeGreaterThan(1.4);
  });
});

describe('en la app', () => {
  const S = () => useStore.getState();
  beforeEach(() => S().setProject(defaultProject()));
  it('importa, pone paneles en el techo norte y en uno elegido, sin módulos en gris, y se deshace', () => {
    S().addModelos(leerModelo(CASA_L).volumenes);
    const v = S().project.volumes[0]; expect(S().sel).toEqual({ kind: 'vol', id: v.id });
    S().addField('techo', v.id);
    const sur = techosModelo(v).find(t => Math.abs(t.azim - 180) < 5)!; S().addField('techo', v.id, undefined, sur.k);
    const { fieldInfo, lay } = buildLayout(S().project);
    expect(fieldInfo[0].azim < 10 || fieldInfo[0].azim > 350).toBe(true); expect(fieldInfo[1].azim).toBeCloseTo(sur.azim, 1);
    expect(fieldInfo.flatMap(f => f.bloqueados)).toEqual([]); expect(lay.modules.length).toBeGreaterThan(8);
    S().undo(); S().undo(); S().undo(); expect(S().project.volumes).toHaveLength(0);
  });
  it('en un techo donde no cabe un módulo no agrega nada', () => {
    S().addModelos(leerModelo(propio([{ tipo: 'techo', p: [[0, 0, 3], [1, 0, 3], [1, 1, 3], [0, 1, 3]] }])).volumenes);
    expect(S().addField('techo', S().project.volumes[0].id, undefined, 0)).toBe(false); expect(S().project.fields).toHaveLength(0);
  });
  it('sobrevive a guardar y abrir, y su contorno no se edita', () => {
    S().addModelos(leerModelo(CASA_L).volumenes);
    const p = migrate(JSON.parse(JSON.stringify(S().project)) as Project), v = p.volumes[0]; expect(v.malla).toEqual(S().project.volumes[0].malla);
    S().setVolPoly(v.id, [[0, 0], [1, 0], [1, 1]]); expect(S().project.volumes[0].poly).toEqual(v.poly);
  });
});
