// Energía mes a mes del año simulado (gráfico «Energía mensual»).
import { describe, expect, it } from 'vitest';
import { elecSetup } from '../../sim/useSim';
import { diffuseShading } from '../engine';
import { buildLayout, exampleProject } from '../project';
import { simulateYearClear } from '../sim';

describe('energía mensual', () => {
  const p = exampleProject(), { lay } = buildLayout(p), fdiff = diffuseShading(lay), { es } = elecSetup(p, lay);
  const sp = { lat: p.site.lat, lon: p.site.lon, tz: p.site.tz, albedo: p.site.albedo, sub: 1 };
  const r = simulateYearClear(lay, fdiff, sp, es, 2026);
  it('los meses suman la energía del año, con y sin sombra', () => {
    expect(r.months.reduce((a, m) => a + m.kwh, 0)).toBeCloseTo(r.elec!.actual, 6);
    expect(r.months.reduce((a, m) => a + m.ref, 0)).toBeCloseTo(r.elec!.ref, 6);
    for (const m of r.months) { expect(m.kwh).toBeGreaterThan(0); expect(m.ref).toBeGreaterThanOrEqual(m.kwh); }
  });
  it('en Santiago diciembre produce más que junio', () => {
    expect(r.months[11].kwh).toBeGreaterThan(r.months[5].kwh * 1.3);
  });
  it('por defecto se descuentan 2 % de otras pérdidas', () => {
    expect(p.elec.perdOtras).toBe(0.02);
  });
});
