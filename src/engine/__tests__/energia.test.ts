// Energía mes a mes del año simulado (gráfico «Energía mensual»).
import { describe, expect, it } from 'vitest';
import { elecSetup } from '../../sim/useSim';
import { diffuseShading } from '../engine';
import { buildLayout, exampleProject, migrate, PERDIDAS_DEFAULT, type Project } from '../project';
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
  it('por defecto, pérdidas del sistema separadas (supuestos) en vez de un % único', () => {
    const q = p.elec.perdidas;
    expect(q.suciedad).toEqual(Array(12).fill(0.03));
    expect([q.cablesDc, q.cablesAc, q.mismatch, q.lid, q.degAnual, q.anio, q.disponibilidad, q.margen]).toEqual([0.015, 0.005, 0.015, 0.01, 0.004, 1, 0.01, 0.05]);
    // un proyecto guardado con el antiguo «perdOtras» se carga sin él y con las pérdidas por defecto
    const viejo = migrate({ ...p, elec: { ...p.elec, perdidas: undefined, perdOtras: 0.07 } } as unknown as Project);
    expect('perdOtras' in viejo.elec).toBe(false); expect(viejo.elec.perdidas).toEqual(PERDIDAS_DEFAULT);
  });
  it('la energía AC de los meses suma la del año y es menor que la DC', () => {
    expect(r.months.reduce((a, m) => a + m.ac, 0)).toBeCloseTo(r.elec!.sis.ac, 6);
    expect(r.elec!.sis.ac).toBeLessThan(r.elec!.actual);
  });
});
