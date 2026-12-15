// Comparación con / sin un panel: debe dar lo mismo que sacar el panel del string y volver a simular.
import { describe, expect, it } from 'vitest';
import { useStore, DESIGN_STEPS, PANEL_SIZE, STEPS } from '../../store';
import { elecSetup } from '../../sim/useSim';
import { diffuseShading } from '../engine';
import { buildLayout, exampleProject } from '../project';
import { comparePanel, moduleImpact, perdidaTotal, quedaBajoMppt, simulateDay } from '../sim';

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
  it('lo que suma al sol y con sombra, menos lo que resta, es el aporte neto', () => {
    base.mods.forEach((m, i) => {
      expect(m.sol + m.suma - m.resta, `módulo ${i}`).toBeCloseTo(-m.removeGain, 9);
      expect(m.suma).toBeGreaterThanOrEqual(0); expect(m.resta).toBeGreaterThanOrEqual(0);
    });
    const peor = base.mods[9]; // 1.2.5, junto a la chimenea
    expect(peor.hSombra).toBeGreaterThan(0); expect(peor.hSol).toBeGreaterThan(0);
    expect(moduleImpact(peor).propia).toBeGreaterThan(0);
  });
  it('pérdida total = 1 − actual / sin sombra, y el desglose la suma', () => {
    const t = perdidaTotal(base)!;
    expect(t.total).toBeCloseTo(1 - base.actual / base.ref, 12);
    expect(t.irr + t.mod + t.str + t.win).toBeCloseTo(t.total, 9);
  });
  it('la pérdida total solo cuenta los módulos en strings', () => {
    const r = sim({ ...es, strings: es.strings.map(s => ({ ...s, mods: s.mods.filter(m => m !== 9) })) });
    expect(r.ref).toBeCloseTo(base.ref - base.mods[9].ref, 6);
    expect(r.mods[9].s).toBe(-1); expect(r.mods[0].s).toBe(0);
    expect(perdidaTotal(sim({ ...es, strings: [] }))).toBeNull();
  });
  it('string corto: sacar un módulo lo deja fuera de la ventana MPPT', () => {
    expect(quedaBajoMppt(3, 42.5, 90)).toBe(true); expect(quedaBajoMppt(4, 42.5, 90)).toBe(false);
    expect(quedaBajoMppt(1, 42.5, 90)).toBe(true); // ya estaba bajo el mínimo
    expect(quedaBajoMppt(1, 42.5, 30)).toBe(false); // string de 1 válido: sacarlo quita su energía, nada más
    const r = sim({ ...es, strings: [{ name: 'S1', mppt: 0, mods: [0, 1, 2] }, { name: 'S2', mppt: 1, mods: [3, 4, 5, 6, 7, 8, 9] }] });
    expect(r.mods.map(m => m.fuera)).toEqual([true, true, true, ...Array(7).fill(false)]);
    // el motivo del aviso: el «aporte» de un módulo del string corto supera lo que el módulo puede dar
    expect(-r.mods[0].removeGain).toBeGreaterThan(1.2 * r.mods[0].ref);
    expect(-r.mods[5].removeGain).toBeLessThan(1.05 * r.mods[5].ref);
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
