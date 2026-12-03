// Objetivo 4: optimizadores, MPPT global/local, compatibilidad y recomendación.
import { describe, expect, it } from 'vitest';
import { electricalStep } from '../electrical';
import { buildLayout, exampleProject, resolveStrings, type Project } from '../project';
import { panelById, panelSpec } from '../catalog';
import { recommend } from '../recommend';
import { diffuseShading } from '../engine';
import { elecSetup } from '../../sim/useSim';
import { JINKO_585, layoutOf, setupOf, stepOf } from './helpers';

const fila = (_: number, iv: number) => (iv < 1 ? 1 : 0);
function string10(shaded: number[], opts: { global?: boolean; optimized?: number[]; optPmax?: number } = {}) {
  const lay = layoutOf(JINKO_585, 10), mods = lay.modules.map((_, i) => i);
  const es = { ...setupOf(JINKO_585, [mods], opts.optimized ?? []), mpptGlobal: opts.global ?? true, optPmax: opts.optPmax };
  const clean = electricalStep(lay, lay.modules.map(m => stepOf(m)), es, false).actual;
  const r = electricalStep(lay, lay.modules.map((m, i) => stepOf(m, shaded.includes(i) ? fila : undefined)), es, false);
  return { r, clean };
}

describe('MPPT', () => {
  it('global: puentea el panel sombreado (≈ 89,6 %)', () => {
    const { r, clean } = string10([0]);
    expect(r.actual / clean).toBeCloseTo(0.896, 2);
  });
  it('sin búsqueda global: con 2 paneles sombreados queda en el máximo local de alto voltaje', () => {
    // global: puentea los 2 paneles (≈ 79 %); local: desde el MPP del string limpio (~425 V) sube al máximo
    // cercano, con todos los paneles a corriente reducida (≈ 65 %)
    const g = string10([0, 1]), l = string10([0, 1], { global: false });
    expect(g.r.actual / g.clean).toBeCloseTo(0.793, 2);
    expect(l.r.actual / l.clean).toBeCloseTo(0.653, 2);
    expect(l.r.strings[0].v).toBeGreaterThan(g.r.strings[0].v);
  });
  it('sin búsqueda global, 1 panel sombreado: el máximo cercano es el del panel puenteado', () => {
    const { r, clean } = string10([0], { global: false });
    expect(r.actual / clean).toBeCloseTo(0.896, 2);
  });
  it('sin sombra, global y local coinciden', () => {
    const a = string10([], { global: true }), b = string10([], { global: false });
    expect(b.r.actual / a.r.actual).toBeCloseTo(1, 3);
  });
});

describe('optimizadores', () => {
  it('optimizadores en todos ≥ sin optimizadores con sombra, y ≈ η × suma de MPP', () => {
    const { r } = string10([0]);
    expect(r.allOpt).toBeGreaterThan(r.noOpt);
    expect(r.allOpt / (r.modMpp * 0.99)).toBeCloseTo(1, 2);
  });
  it('tope de potencia del optimizador', () => {
    const libre = string10([0], { optimized: [0] }).r.actual, tope = string10([0], { optimized: [0], optPmax: 100 }).r.actual;
    expect(libre - tope).toBeGreaterThan(200);
  });
});

describe('compatibilidad en el proyecto', () => {
  const conPanel = (id: string): Project => {
    const p = exampleProject();
    return { ...p, modulo: panelSpec(panelById(id)!, 0.02) };
  };
  it('Trina 720: los optimizadores asignados no se simulan y hay aviso', () => {
    const p0 = conPanel('trina-720'), { lay } = buildLayout(p0);
    const p = { ...p0, elec: { ...p0.elec, optimizados: [lay.modules[0].key] } };
    const rs = resolveStrings(p, lay);
    expect(rs.compat.nivel).toBe('bloqueado');
    expect(rs.optimized).toEqual([]);
    expect(rs.avisos.some(a => a.startsWith('Optimizadores asignados sin efecto'))).toBe(true);
  });
  it('Jinko 585: al límite, se simulan', () => {
    const p0 = conPanel('jinko-585'), { lay } = buildLayout(p0);
    const rs = resolveStrings({ ...p0, elec: { ...p0.elec, optimizados: [lay.modules[0].key] } }, lay);
    expect(rs.compat.nivel).toBe('limite'); expect(rs.optimized).toEqual([0]);
  });
});

describe('recomendación (proyecto de ejemplo)', () => {
  it('voraz: ganancias sobre el umbral, el siguiente bajo él, y la recomendada no pierde frente a sin optimizadores', () => {
    const p = exampleProject(), { lay } = buildLayout(p), fdiff = diffuseShading(lay), { es } = elecSetup(p, lay);
    const sp = { lat: p.site.lat, lon: p.site.lon, tz: p.site.tz, albedo: 0.2, sub: 1 };
    const r = recommend(lay, fdiff, sp, es, 2023, p.elec.umbral, null);
    expect(r.umbral).toBeCloseTo(0.03 * r.refMod, 6);
    for (const x of r.pasos) expect(x.gain).toBeGreaterThanOrEqual(r.umbral);
    if (r.siguiente) expect(r.siguiente.gain).toBeLessThan(r.umbral);
    expect(r.esc.rec).toBeGreaterThanOrEqual(r.esc.noOpt * 0.999);
    expect(r.esc.ref).toBeGreaterThan(r.esc.noOpt);
    console.log('recomendación:', r.pasos.map(x => `${lay.modules[x.mi].id} +${x.gain.toFixed(0)}`).join(', ') || 'ninguno',
      `· umbral ${r.umbral.toFixed(0)} kWh · esc ${JSON.stringify(Object.fromEntries(Object.entries(r.esc).map(([k, v]) => [k, Math.round(v)])))}`);
  }, 300000);
});
