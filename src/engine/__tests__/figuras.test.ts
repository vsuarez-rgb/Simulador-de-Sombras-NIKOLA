// Techo de las figuras: plano, 1 y 2 aguas, por lados (alero o hastial, con su pendiente) y su geometría.
import { describe, expect, it } from 'vitest';
import { blockRoofHeight, figuraConvexa, figuraDesde, figuraMundo, frenteSugerido, roofSpot, volumeFace, volumePrims, wallTop, type Block, type RoofType, type Volume } from '../project';

const D2R = Math.PI / 180;
const cuerpo = (techo: RoofType, o: Partial<Block> = {}): Block => ({ x: 2, y: -1, rot: 30, ancho: 10, fondo: 6, pisos: 1, altoPiso: 3, techo, pendiente: 20, alero: 0, parapeto: 0, ...o });
/** La misma caja como figura: esquinas en coordenadas locales [lx, −lz]. */
const comoFigura = (b: Block, o: Partial<Block> = {}): Block => ({ ...b, poly: [[-5, 3], [5, 3], [5, -3], [-5, -3]], ...o });
const vol = (b: Block): Volume => ({ ...b, id: 'v', nombre: 'V', tipo: 'figura' });
/** Puntos de planta repartidos dentro de la caja (en el mundo). */
const muestras = (b: Block) => {
  const out: [number, number][] = [], r = b.rot * D2R;
  for (let i = -4; i <= 4; i++) for (let j = -2; j <= 2; j++) {
    const lx = i * 1.1 + 0.07, lz = j * 1.3 + 0.11; // fuera de cumbreras y limatesas; ex = (cos r, sin r) en (x, z), ez = (−sin r, cos r)
    out.push([b.x + lx * Math.cos(r) - lz * Math.sin(r), b.y - (lx * Math.sin(r) + lz * Math.cos(r))]);
  }
  return out;
};
/** Área en planta de los triángulos de techo (o losa) de un volumen. */
const areaTecho = (b: Block) => volumePrims(b).reduce((s, p) => {
  if (p.type !== 'tri' || (p.kind !== 'techo' && p.kind !== 'losa')) return s;
  return s + Math.abs(p.e1[0] * p.e2[2] - p.e1[2] * p.e2[0]) / 2;
}, 0);

describe('techo de una figura rectangular = el de un cuerpo igual sin alero', () => {
  for (const t of ['plano', 'una_agua', 'dos_aguas', 'cuatro_aguas'] as RoofType[]) it(t, () => {
    const c = cuerpo(t), f = comoFigura(c);
    for (const [x, y] of muestras(c)) {
      expect(blockRoofHeight(f, x, y)!).toBeCloseTo(blockRoofHeight(c, x, y)!, 6);
      const a = volumeFace(vol(f), x, y, false), b = volumeFace(vol(c), x, y, false);
      expect(a.tilt).toBeCloseTo(b.tilt, 6);
      if (a.tilt) expect(Math.abs(((a.azim - b.azim + 540) % 360) - 180)).toBeLessThan(0.11);
    }
    expect(areaTecho(f)).toBeCloseTo(60, 6);
  });
});

describe('techo por lados', () => {
  const c = cuerpo('cuatro_aguas'), alto = (b: Block, lx: number, lz: number) => {
    const r = b.rot * D2R; return blockRoofHeight(b, b.x + lx * Math.cos(r) - lz * Math.sin(r), b.y - (lx * Math.sin(r) + lz * Math.cos(r)))!;
  };
  it('lados cortos como hastial = 2 aguas', () => {
    const f = comoFigura(c, { lados: [{}, { hastial: true }, {}, { hastial: true }] }), d = comoFigura(cuerpo('dos_aguas'));
    for (const [x, y] of muestras(c)) expect(blockRoofHeight(f, x, y)!).toBeCloseTo(blockRoofHeight(d, x, y)!, 6);
  });
  it('un solo alero: faldón que sube desde ese lado; la pendiente de cada lado manda', () => {
    const f = comoFigura(c, { lados: [{ pendiente: 30 }, { hastial: true }, { hastial: true }, { hastial: true }] });
    expect(alto(f, 0, -2.99)).toBeCloseTo(wallTop(f) + 0.01 * Math.tan(30 * D2R), 6); // el lado 0 ([−5, 3] → [5, 3]) es el frente
    expect(alto(f, 0, 2.99)).toBeCloseTo(wallTop(f) + 5.99 * Math.tan(30 * D2R), 6);
  });
  it('triángulo con sus tres lados como alero: pirámide; el área del techo es la de la planta', () => {
    const f: Block = { ...cuerpo('cuatro_aguas'), poly: [[-4, -2], [4, -2], [0, 3]] };
    expect(areaTecho(f)).toBeCloseTo(20, 6);
    const tope = Math.max(...volumePrims(f).flatMap(p => (p.type === 'tri' ? [p.a[1], p.a[1] + p.e1[1], p.a[1] + p.e2[1]] : [])));
    // centro inscrito: radio = área / semiperímetro
    expect(tope).toBeCloseTo(wallTop(f) + (20 / ((8 + 2 * Math.hypot(4, 5)) / 2)) * Math.tan(20 * D2R), 6);
  });
  it('una L no es convexa: no admite 4 aguas y queda plana; 2 aguas sí', () => {
    const L: Block = { ...cuerpo('cuatro_aguas'), poly: [[-5, 3], [5, 3], [5, 0], [0, 0], [0, -3], [-5, -3]] };
    expect(figuraConvexa(L)).toBe(false);
    for (const [x, y] of muestras(L)) { const h = blockRoofHeight(L, x, y); if (h != null) expect(h).toBeCloseTo(wallTop(L), 9); }
    expect(areaTecho({ ...L, techo: 'dos_aguas' })).toBeCloseTo(45, 6);
  });
});

describe('figura en el plano', () => {
  const pts: [number, number][] = [[1, 1], [9, 2], [8, 7], [2, 6]];
  it('reorientarla no la mueve', () => {
    for (const rot of [0, 37, 200]) {
      const f = { ...cuerpo('plano'), ...figuraDesde(pts, rot) };
      figuraMundo(f).forEach((p, i) => { expect(p[0]).toBeCloseTo(pts[i][0], 2); expect(p[1]).toBeCloseTo(pts[i][1], 2); });
    }
  });
  it('frente sugerido: perpendicular al lado más largo, hacia el ecuador', () => {
    const f = { ...cuerpo('una_agua'), ...figuraDesde([[0, 0], [12, 0], [12, 5], [0, 5]], 0) };
    expect(frenteSugerido(f, -33)).toBe(0); expect(frenteSugerido(f, 40)).toBe(180);
  });
  it('los paneles van en el faldón que mira al ecuador y dentro de la figura', () => {
    const f = comoFigura(cuerpo('dos_aguas', { rot: 0 })), s = roofSpot(f, -33);
    expect(s.azim).toBe(0); expect(blockRoofHeight(f, s.x, s.y)).not.toBeNull();
  });
});
