// Comparación con / sin un panel: debe dar lo mismo que sacar el panel del string y volver a simular.
import { describe, expect, it } from 'vitest';
import { useStore, DESIGN_STEPS, PANEL_SIZE, STEPS } from '../../store';
import { elecSetup } from '../../sim/useSim';
import { diffuseShading } from '../engine';
import { buildLayout, exampleProject } from '../project';
import { comparePanel, simulateDay } from '../sim';

describe('con / sin un panel', () => {
  const p = exampleProject(), { lay } = buildLayout(p), fdiff = diffuseShading(lay), { es } = elecSetup(p, lay);
  const sp = { lat: p.site.lat, lon: p.site.lon, tz: p.site.tz, albedo: p.site.albedo, sub: 1 };
  const sim = (e: typeof es) => simulateDay(lay, fdiff, sp, e, 2026, 6, 21, 15).elec!;
  const base = sim(es);
  it('«sin» y «con optimizador» coinciden con volver a simular esa configuración', () => {
    for (const i of [0, 4, 9]) {
      const c = comparePanel(base, i)!;
      const sin = sim({ ...es, strings: es.strings.map(s => ({ ...s, mods: s.mods.filter(m => m !== i) })) });
      const opt = sim({ ...es, optimized: [i] });
      expect(c.con).toBe(base.actual);
      expect(Math.abs(c.sin / sin.actual - 1), `sin ${i}`).toBeLessThan(0.002);
      expect(Math.abs(c.opt / opt.actual - 1), `opt ${i}`).toBeLessThan(0.002);
      expect(c.con - c.sin).toBeCloseTo(c.aporte, 9);
    }
  });
  it('un panel sin string no se compara', () => {
    const r = sim({ ...es, strings: es.strings.map(s => ({ ...s, mods: s.mods.filter(m => m !== 3) })) });
    expect(comparePanel(r, 3)).toBeNull(); expect(comparePanel(r, 99)).toBeNull();
  });
});
describe('pasos y tamaños', () => {
  it('Eléctrico va antes de Simular, que es el último', () => {
    expect(STEPS.slice(-2)).toEqual(['electrico', 'simular']);
    expect(DESIGN_STEPS).toEqual(['casa', 'sitio', 'objetos', 'paneles']);
  });
  it('tamaños de los paneles por defecto y al cambiarlos', () => {
    expect(useStore.getState().sideW).toBe(PANEL_SIZE.side.def);
    useStore.getState().setPanelSize('res', 400); expect(useStore.getState().resH).toBe(400);
    useStore.getState().setPanelSize('res', PANEL_SIZE.res.def);
  });
});
