// Tiempo de la simulación anual de 8760 h (proyecto de ejemplo: 10 módulos, 1 string) con análisis marginal.
// El límite de 10 s solo se exige con PERF=1 (la máquina de CI puede ser más lenta).
import { describe, expect, it } from 'vitest';
import { clearSky, sunPosition } from '../engine';
import { buildLayout, exampleProject, type ModuleSpec, type Weather } from '../project';
import { JINKO_585, JINKO_585_ENTERA } from './helpers';
import { simulateYearWeather } from '../sim';
import { elecSetup } from '../../sim/useSim';
import { diffuseShading } from '../engine';

declare const process: { env: Record<string, string | undefined> };

function syntheticWeather(lat: number, lon: number): Weather {
  const w: Weather = { nombre: 'sintético', fuente: 'test', tz: 0, offset: 0, m: [], d: [], h: [], ghi: [], dni: [], dhi: [], ta: [] };
  const dim = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  for (let mo = 1; mo <= 12; mo++) for (let d = 1; d <= dim[mo - 1]; d++) for (let h = 0; h < 24; h++) {
    const el = sunPosition(lat, lon, 0, 2023, mo, d, h + 0.5).el, irr = clearSky(el);
    w.m.push(mo); w.d.push(d); w.h.push(h + 0.5); w.ghi.push(irr.ghi); w.dni.push(irr.dni); w.dhi.push(irr.dhi); w.ta.push(20);
  }
  return w;
}

describe('rendimiento', () => {
  const casos: [string, Partial<ModuleSpec>][] = [['entera 72', { ...JINKO_585_ENTERA }], ['half-cut 144', { ...JINKO_585 }]];
  for (const [nombre, mod] of casos) it(`año de 8760 h, 10 módulos, ${nombre}`, () => {
    const p0 = exampleProject(), p = { ...p0, modulo: { ...p0.modulo, ...mod } };
    const { lay } = buildLayout(p), fdiff = diffuseShading(lay), { es } = elecSetup(p, lay);
    const sp = { lat: p.site.lat, lon: p.site.lon, tz: p.site.tz, albedo: 0.2, sub: 2 };
    const t0 = performance.now();
    const r = simulateYearWeather(lay, fdiff, sp, es, syntheticWeather(sp.lat, sp.lon));
    const dt = (performance.now() - t0) / 1000;
    console.log(`año 8760 h (${nombre}): ${dt.toFixed(2)} s, ${lay.modules.length} módulos, E = ${r.elec?.actual.toFixed(0)} kWh`);
    expect(r.elec!.actual).toBeGreaterThan(0);
    if (process.env.PERF === '1') expect(dt).toBeLessThan(10);
  }, 120000);
});
