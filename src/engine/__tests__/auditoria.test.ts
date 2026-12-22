// Correcciones de la auditoría del 22-dic-2026: hora de la directa de PVGIS, Pérez, difusa, pérdida de irradiancia y catálogo.
import { describe, expect, it } from 'vitest';
import { accumulate, boxPrim, clearSky, computeStep, D2R, diffuseShading, summarize, newAcc, perezF, sunPosition, sunVector, type Layout, type V3 } from '../engine';
import { etaDeFicha, INVERSORES } from '../catalog';
import { buildLayout, defaultProject, exampleProject, migrate } from '../project';
import { parseWeather } from '../weather';
import tmy from './fixtures/pvgis-tmy-era5-providencia.json';

const LAT = tmy.lat, LON = tmy.lon;
const leer = (hours: object[]) => parseWeather(JSON.stringify({ hours }), 'x', { lat: LAT, lon: LON, tz: 0 });
const sen = (m: number, d: number, h: number) => Math.sin(sunPosition(LAT, LON, 0, 2023, m, d, h).el * D2R);

describe('directa del clima a la hora de la simulación', () => {
  const w = leer(tmy.ghi.map((_, i) => ({ m: +tmy.mdh[i].slice(0, 2), d: +tmy.mdh[i].slice(2, 4), h: +tmy.mdh[i].slice(4, 6), ghi: tmy.ghi[i], dni: tmy.dni[i], dhi: tmy.dhi[i], ta: tmy.ta[i] })));
  it('PVGIS: GHI = DNI·sen(altura) + DHI en la hora usada, sin directas imposibles', () => {
    expect(w.offset).toBe(0.5);
    let n = 0;
    w.ghi.forEach((g, i) => { const s = sen(w.m[i], w.d[i], w.h[i]); if (s > 0.1) { n++; expect(Math.abs(w.dni[i] * s + w.dhi[i] - g)).toBeLessThan(0.01); } });
    expect(n).toBeGreaterThan(3500);
    expect(Math.max(...w.dni)).toBeLessThan(1100);
  });
  it('PVGIS: GHI y DHI no cambian', () => { expect(w.ghi).toEqual(tmy.ghi); expect(w.dhi).toEqual(tmy.dhi); });
  it('un archivo coherente no se toca', () => {
    const dim = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], hours: { m: number; d: number; h: number; ghi: number; dni: number; dhi: number }[] = [];
    dim.forEach((D, k) => { for (let d = 1; d <= D; d++) for (let h = 0; h < 24; h++) {
      const s = sen(k + 1, d, h + 0.5), c = clearSky(Math.asin(s) / D2R);
      hours.push({ m: k + 1, d, h, dni: c.dni, dhi: c.dhi, ghi: c.dni * Math.max(0, s) + c.dhi });
    } });
    const c = leer(hours); expect(c.offset).toBe(0.5); expect(c.dni).toEqual(hours.map(x => x.dni));
  });
});

it('Pérez, cielo muy despejado: F12…F23 de la tabla de 1990 (Sandia PVPMC)', () => {
  const irr = { dni: 900, dhi: 60, ghi: 800 }, el = 60, z = 30 * D2R, zd = 30;
  const am = 1 / (Math.cos(z) + 0.50572 * Math.pow(96.07995 - zd, -1.6364)), delta = (60 * am) / (1367 * (1 + 0.033 * Math.cos((2 * Math.PI * 172) / 365)));
  expect(perezF(irr, el, 172).F2).toBeCloseTo(0.156 - 1.377 * delta + 0.251 * z, 3);
});

it('difusa bloqueada por un muro largo: a menos de 0,3 puntos de la integral fina', () => {
  for (const psi of [5, 10, 20, 30, 45, 60]) for (const tilt of [0, 15, 30]) {
    const b = tilt * D2R, H = 10 * Math.tan(psi * D2R), n: V3 = [0, Math.cos(b), -Math.sin(b)];
    const lay = { tables: [{ id: 0, field: 0, P: [-0.005, 0, 0], u: [1, 0, 0], v: [0, Math.sin(b), Math.cos(b)], n, W: 0.01, L: 0.01 }],
      prims: [boxPrim([0, H / 2 - 50, -10.5], [5000, H / 2 + 50, 0.5], 0, 'm')],
      modules: [{ id: 'a', key: 'a', field: 0, table: 0, a0: 0, b0: 0, mw: 0.01, ml: 0.01, nu: 6, nv: 6, portrait: true }] } as unknown as Layout;
    let tot = 0, blk = 0;
    for (let e = 0.25; e < 90; e += 0.5) for (let a = 0.5; a < 360; a++) {
      const E = e * D2R, A = a * D2R, w = Math.max(0, Math.cos(b) * Math.sin(E) + Math.sin(b) * Math.cos(E) * Math.cos(A)) * Math.cos(E);
      tot += w; if (Math.cos(A) > 0 && Math.tan(E) < Math.tan(psi * D2R) * Math.cos(A)) blk += w;
    }
    expect(Math.abs((diffuseShading(lay)[0] as number) - blk / tot)).toBeLessThan(0.003);
  }
});

it('«Pérdida irradiancia» incluye la circunsolar tapada: es 1 − luz que llega / luz sin sombra', () => {
  const { lay } = buildLayout(exampleProject()), fd = diffuseShading(lay), acc = newAcc(lay), llega = lay.modules.map(() => 0), sin = lay.modules.map(() => 0);
  let tapado = 0;
  for (const h of [8, 9, 10, 15, 16, 17, 18]) {
    const p = sunPosition(LAT, LON, -4, 2023, 6, 21, h); if (p.el < 2) continue;
    const r = computeStep(lay, sunVector(p.el, p.az), { dni: 700, dhi: 90, ghi: 90 + 700 * Math.sin(p.el * D2R) }, fd, { el: p.el, doy: 172 });
    accumulate(acc, r, 1);
    r.forEach((x, i) => { llega[i] += x.Gbc * (1 - x.geom) + x.Gdu; sin[i] += x.Gtot; tapado += x.GcircLost; });
  }
  expect(tapado).toBeGreaterThan(0);
  summarize(acc).forEach((m, i) => expect(m.perdIrr).toBeCloseTo(1 - llega[i] / sin[i], 9));
});

describe('eficiencia de ficha de los inversores', () => {
  it('todos los modelos la traen y es verosímil', () => INVERSORES.forEach(x => { expect(x.etaEuro, x.modelo).toBeGreaterThan(0.96); expect(x.etaEuro, x.modelo).toBeLessThan(0.99); }));
  it('un proyecto nuevo usa la ficha; uno guardado conserva su valor', () => {
    const p = defaultProject(); expect(p.elec.invEta).toBe(0.978); expect(etaDeFicha(p.elec.invModelo, p.elec.invEta)).toBe(true);
    const g = migrate({ ...p, elec: { ...p.elec, invEta: 0.975 } }); expect(g.elec.invEta).toBe(0.975); expect(etaDeFicha(g.elec.invModelo, g.elec.invEta)).toBe(false);
  });
});
