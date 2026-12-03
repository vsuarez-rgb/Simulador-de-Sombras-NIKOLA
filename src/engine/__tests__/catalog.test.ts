import { describe, expect, it } from 'vitest';
import { compatibilidad, OPTIMIZADORES, PANELES, panelById, panelSpec } from '../catalog';
import { electricalStep } from '../electrical';
import { DEFAULT_MODULE, migrate, defaultProject, type Project } from '../project';
import { layoutOf, setupOf, stepOf } from './helpers';

const huawei = OPTIMIZADORES[0];

describe('catálogo de paneles', () => {
  for (const c of PANELES) it(`${c.nombre}: sin sombra = Pmax de ficha ±0,5 % (vertical y horizontal)`, () => {
    const me = panelSpec(c, 0.02);
    for (const portrait of [true, false]) {
      const lay = layoutOf(me, 1, portrait), m = lay.modules[0];
      expect(m.nu * m.nv).toBe(c.celdas);
      const p = electricalStep(lay, [stepOf(m)], setupOf(me, [[0]]), false).modMppEach[0];
      expect(Math.abs(p / c.pmax - 1)).toBeLessThan(0.005);
    }
  });
  it('por defecto: Jinko 585', () => expect(DEFAULT_MODULE.modelo).toBe('jinko-585'));
});

describe('proyectos antiguos', () => {
  it('módulo sin tipo → celda entera, marcado como antiguo', () => {
    const viejo = { ...defaultProject(), modulo: { largo: 2.278, ancho: 1.134, gap: 0.02, pmax: 550, voc: 49.6, isc: 14, vmp: 41.6, imp: 13.22, celdas: 72, gammaP: -0.35, noct: 45 } } as unknown as Project;
    const m = migrate(viejo).modulo;
    expect(m.tipo).toBe('entera'); expect(m.celdas).toBe(72); expect(m.modelo).toBe('legacy'); expect(m.pmax).toBe(550);
  });
});

describe('7 · compatibilidad con Huawei SUN2000-600W-P', () => {
  const nivel = (id: string) => compatibilidad(panelSpec(panelById(id)!, 0.02), huawei).nivel;
  it('Trina 720 → bloqueado', () => expect(nivel('trina-720')).toBe('bloqueado'));
  it('Trina 710 y Jinko 730 → bloqueados', () => { expect(nivel('trina-710-bif')).toBe('bloqueado'); expect(nivel('jinko-730-bdv')).toBe('bloqueado'); });
  it('Jinko 585 → al límite, con el aviso pedido', () => {
    const c = compatibilidad(panelSpec(panelById('jinko-585')!, 0.02), huawei);
    expect(c.nivel).toBe('limite');
    expect(c.motivos).toContain('Isc sobre el máximo de Huawei (14,5 A); confirmar con Huawei o el distribuidor');
  });
  it('Jinko 445 y 590 → OK', () => { expect(nivel('jinko-445-b')).toBe('ok'); expect(nivel('jinko-590-bdv')).toBe('ok'); });
  it('bifacial en estructura inclinada → nota de Isc trasero', () => {
    const c = compatibilidad(panelSpec(panelById('jinko-590-bdv')!, 0.02), huawei, { inclinada: true });
    expect(c.notas.length).toBe(1);
  });
});
