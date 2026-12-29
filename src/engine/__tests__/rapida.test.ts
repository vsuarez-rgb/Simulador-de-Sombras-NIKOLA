// Simulación rápida: contra la simulación completa, balance de pérdidas, inclinación óptima y lectura de coordenadas.
import { describe, expect, it } from 'vitest';
import { leerCoordenadas } from '../../coordenadas';
import { panelById } from '../catalog';
import { PERDIDAS_RAPIDA, simularRapido, type EntradaRapida } from '../rapida';
import { parseWeather } from '../weather';
import tmy from './fixtures/pvgis-tmy-era5-providencia.json';
import hzJson from './fixtures/pvgis-horizonte-providencia.json';

const DIM = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], LAT = -33.42, LON = -70.62;
const hours: Record<string, number>[] = [];
DIM.forEach((n, m) => { for (let d = 1; d <= n; d++) for (let h = 0; h < 24; h++) { const k = hours.length; hours.push({ y: 2010, m: m + 1, d, h, ghi: tmy.ghi[k], dni: tmy.dni[k], dhi: tmy.dhi[k], ta: tmy.ta[k] }); } });
const w = parseWeather(JSON.stringify({ hours }), 'PVGIS', { lat: LAT, lon: LON, tz: 0 });
const pts = hzJson.horizon_profile.map(x => ({ az: (x.A + 180) % 360, el: x.H_hor })).sort((a, b) => a.az - b.az).filter((x, i, a) => !i || x.az > a[i - 1].az);
const hz = { az: pts.map(x => x.az), el: pts.map(x => x.el) };
const base: EntradaRapida = { lat: LAT, lon: LON, az: 0, tilt: 25, kwp: 5.85, modulo: panelById('jinko-585')!, uc: 20, albedo: 0.2, ...PERDIDAS_RAPIDA };

describe('simulación rápida', () => {
  const r = simularRapido(base, w, hz);
  it('los meses suman el año y la cadena termina en la energía', () => {
    expect(r.esp.reduce((a, b) => a + b, 0)).toBeCloseTo(r.anual.esp, 6);
    expect(r.anual.kwh).toBeCloseTo(r.anual.esp * 5.85, 6);
    expect(r.cadena[r.cadena.length - 1].v).toBeCloseTo(r.anual.esp, 6);
    expect(r.cadena.map(c => c.perd).slice(3)).toEqual([0.15, 0.025, 0.015, 0.01].map(x => expect.closeTo(x, 9)));
    for (const c of r.cadena) expect(c.perd).toBeGreaterThanOrEqual(0);
  });
  it('la inclinación óptima es el máximo de la curva y ninguna orientación la supera', () => {
    expect(r.optimo.gti).toBe(Math.max(...r.optimo.curva));
    expect(r.optimo.tilt).toBeGreaterThan(20); expect(r.optimo.tilt).toBeLessThan(36);
    expect(r.optimo.mejorGti).toBeGreaterThanOrEqual(r.optimo.gti - 1e-6);
    expect(r.optimo.horizontal).toBeCloseTo(simularRapido({ ...base, tilt: 0 }, w, hz).anual.gti, 0);
  });
  it('el rango recomendado pierde menos de 1 % y un grado más allá pierde más', () => {
    const { curva, gti, rango: [a, b], tilt } = r.optimo;
    expect(a).toBeLessThan(tilt); expect(b).toBeGreaterThan(tilt);
    for (const t of [a, b]) expect(curva[t]).toBeGreaterThanOrEqual(0.99 * gti);
    for (const t of [a - 1, b + 1]) expect(curva[t]).toBeLessThan(0.99 * gti);
  });
  it('los kWh/kWp no dependen de la potencia pedida', () => { expect(simularRapido({ ...base, kwp: 100 }, w, hz).anual.esp).toBeCloseTo(r.anual.esp, 6); });
  it('mirando al este conviene menos inclinación, y al sur el óptimo es casi horizontal', () => {
    expect(simularRapido({ ...base, az: 90 }, w, hz).optimo.tilt).toBeLessThan(r.optimo.tilt);
    expect(simularRapido({ ...base, az: 180 }, w, hz).optimo.tilt).toBe(0);
  });
  it('sin horizonte rinde más', () => { expect(simularRapido(base, w, null).anual.esp).toBeGreaterThan(r.anual.esp); });
});

describe('coordenadas', () => {
  const ok = { lat: expect.closeTo(-33.42, 3), lon: expect.closeTo(-70.62, 3) };
  it.each(['-33.42, -70.62', '(-33.4200, -70.6200)', '-33.42 -70.62', '-33,42; -70,62', `33°25'12"S 70°37'12"W`, `33° 25' 12,0" S, 70° 37' 12,0" O`,
    'https://www.google.com/maps/@-33.42,-70.62,17z', 'https://www.google.com/maps/place/X/@-33.5,-70.7,17z/data=!3m1!4b1!3d-33.42!4d-70.62', 'https://www.google.com/maps?q=-33.42,-70.62'])('lee %s', t => { expect(leerCoordenadas(t)).toEqual(ok); });
  it.each(['', 'Santiago', '-33.42', '-133.42, -70.62', 'https://maps.app.goo.gl/abc123'])('rechaza «%s»', t => { expect(leerCoordenadas(t)).toBeNull(); });
});
