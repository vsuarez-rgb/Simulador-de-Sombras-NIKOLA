// Clima con varios años (p. ej. Explorador Solar, formato PVsyst, 2004–2016): el resultado es el de un año medio, no la suma.
import { describe, expect, it } from 'vitest';
import tmy from './fixtures/pvgis-tmy-era5-providencia.json';
import { elecSetup } from '../../sim/useSim';
import { diffuseShading } from '../engine';
import { buildLayout, exampleProject, type Weather } from '../project';
import { recommend } from '../recommend';
import { simulateYearWeather } from '../sim';
import { describirPaso, parseWeather, pesosMes, weatherSummary } from '../weather';

/** CSV horario con el TMY repetido en cada año; factor permite que los años sean distintos. */
function csv(factores: number[]) {
  const filas = factores.flatMap((k, a) => tmy.ghi.map((g, i) => `${2004 + a},${+tmy.mdh[i].slice(0, 2)},${+tmy.mdh[i].slice(2, 4)},${+tmy.mdh[i].slice(4, 6)},${tmy.min},${g * k},${tmy.dni[i] * k},${tmy.dhi[i] * k},${tmy.ta[i]}`));
  return `Time zone: 0\nYear,Month,Day,Hour,Minute,GHI,DNI,DHI,Temperature\n${filas.join('\n')}`;
}
const leer = (f: number[]) => parseWeather(csv(f), 'clima.csv', { lat: tmy.lat, lon: tmy.lon, tz: 0 });

function simular(w: Weather) {
  const p0 = exampleProject(), p = { ...p0, site: { ...p0.site, lat: tmy.lat, lon: tmy.lon } }, { lay } = buildLayout(p), { es } = elecSetup(p, lay);
  const sp = { lat: tmy.lat, lon: tmy.lon, tz: -3, albedo: 0.2, sub: 1, soil: p.elec.perdidas.suciedad }, fd = diffuseShading(lay);
  return { r: simulateYearWeather(lay, fd, sp, es, w), rec: recommend(lay, fd, sp, es!, 2026, p.elec.umbral, w) };
}

describe('clima con varios años', () => {
  const uno = leer([1]), tres = leer([1, 1, 1]);
  it('un archivo de un año pesa 1 por hora', () => {
    expect(pesosMes(uno)).toEqual(Array(12).fill(1));
    expect(describirPaso(uno)).toBe('1 h, 8760 horas');
  });
  it('el resumen da kWh/m² por año medio', () => {
    const a = weatherSummary(uno), b = weatherSummary(tres), c = weatherSummary(leer([0.9, 1, 1.1]));
    expect(b.ghi / a.ghi).toBeCloseTo(1, 6); expect(c.ghi / a.ghi).toBeCloseTo(1, 6); expect(b.tmed).toBeCloseTo(a.tmed, 6);
    expect(tres.periodo).toBe('2004–2006'); expect(describirPaso(tres)).toContain('3 años');
  });
  it('un año incompleto dentro de varios no baja la energía del mes', () => {
    const lineas = csv([1, 1, 1]).split('\n'), w = parseWeather(lineas.slice(0, -24 * 15).join('\n'), 'c.csv', { lat: tmy.lat, lon: tmy.lon, tz: 0 }), p = pesosMes(w);
    expect(p[0]).toBeCloseTo(1 / 3, 6); expect(p[11]).toBeCloseTo((31 * 24) / (31 * 24 * 3 - 24 * 15), 6);
  });
  it('energía, irradiación, meses y escenarios iguales a los de un solo año', () => {
    const a = simular(uno), b = simular(tres);
    expect(b.r.elec!.sis.ac / a.r.elec!.sis.ac).toBeCloseTo(1, 6);
    a.r.months.forEach((m, i) => { expect(b.r.months[i].ac / m.ac).toBeCloseTo(1, 6); expect(b.r.clima.ghi[i] / a.r.clima.ghi[i]).toBeCloseTo(1, 6); });
    expect(b.r.irr[0].ref[0] / a.r.irr[0].ref[0]).toBeCloseTo(1, 6);
    expect(b.rec.esc.actual / a.rec.esc.actual).toBeCloseTo(1, 6);
  }, 120000);
});
