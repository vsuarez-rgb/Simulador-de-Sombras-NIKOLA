// Conclusión del informe con escenarios inventados (solo prueba la regla) y con el proyecto de ejemplo simulado.
import { describe, expect, it } from 'vitest';
import { OPTIMIZADORES, compatibilidad, panelById, panelSpec } from '../../engine/catalog';
import { diffuseShading } from '../../engine/engine';
import { escenariosInforme, type EscenariosInforme } from '../../engine/escenarios';
import { buildLayout, exampleProject, PERDIDAS_DEFAULT } from '../../engine/project';
import { simulateYearClear } from '../../engine/sim';
import { elecSetup } from '../../sim/useSim';
import { decidir, type Economia } from '../veredicto';

const eco: Economia = { optimizador: 'Huawei X', precio: null, tarifa: null, motivos: [], limite: [] }, id = (i: number) => `P${i}`, perd = [0.2, 0.01];
/** 10 paneles, base de 10.000 kWh: energía sin el panel 0 y con optimizador. Si sacar el 0 conviene (más de 5,5 kWh), el
 * optimizador va en el 1 sobre la configuración sin el 0; si no, en el 0. */
const caso = (sin: number | null, opt: number, o: Partial<EscenariosInforme> = {}): EscenariosInforme => {
  const sacado = sin != null && sin - 10000 > 0.005 * 1100 ? 0 : null, r = sacado == null ? [0] : [1];
  return {
    refAc: 11000, refMod: 1100, umbral: 30, sacado, recomendados: r, hipotetico: false,
    filas: [{ tipo: 'actual', mods: [], dc: 1, ac: 10000 }, { tipo: 'sin', mods: [0], dc: sin, ac: sin }, { tipo: 'opt', mods: r, dc: 1, ac: opt }, { tipo: 'todos', mods: [0, 1], dc: 1, ac: opt - 20 }, { tipo: 'busqueda', mods: [], dc: 1, ac: 9800 }], ...o,
  };
};
const D = (q: EscenariosInforme, e = eco, global = true) => decidir(q, id, perd, global, e)!;

describe('regla de la conclusión', () => {
  it('el panel aporta y el optimizador recupera menos que el umbral → está bien', () => { const d = D(caso(9200, 10010)); expect(d.nivel).toBe('bien'); expect(d.motivo).toContain('800 kWh/año'); });
  it('el optimizador recupera más que el umbral → optimizador, y es la fila destacada', () => { const d = D(caso(9200, 10090)); expect(d.nivel).toBe('optimizador'); expect(d.mejora).toBe(90); expect(d.filas.find(f => f.tipo === 'mejor')!.nombre).toBe('Optimizador solo en P0'); });
  it('paso 1: sin el panel se genera más → sacar, aunque un optimizador en él recuperara más', () => {
    const d = D(caso(10050, 10060)); expect(d.nivel).toBe('sacar'); expect(d.conOptimizador).toBe(false); expect(d.titulo).toBe('Conviene sacar el panel P0.');
    expect(d.mejora).toBe(50); expect(d.puntos.join()).toContain('Ya sin el panel P0, ningún optimizador');
  });
  it('paso 2: los optimizadores se miden sobre la configuración sin el panel sacado', () => {
    const d = D(caso(10050, 10090)); // +40 sobre la configuración sin P0: supera el umbral
    expect(d.nivel).toBe('sacar'); expect(d.conOptimizador).toBe(true); expect(d.titulo).toMatch(/sacar el panel P0 y, después, poner un optimizador en el panel P1/);
    expect(d.mejora).toBe(90); expect(d.filas.filter(f => f.tipo === 'mejor').map(f => f.nombre)).toEqual(['Sin el panel P0', 'Sin el panel P0, optimizador solo en P1']);
    expect(d.puntos.join()).toContain('Ya sin el panel P0, optimizador en P1: recupera 40 kWh/año');
  });
  it('aporta menos del 30 % de un panel sin sombra → evaluar', () => expect(D(caso(9800, 10010)).nivel).toBe('evaluar'));
  it('optimizador incompatible: nunca se recomienda y se explica por qué', () => {
    const d = D(caso(9200, 10090, { hipotetico: true }), { ...eco, motivos: ['Pmax sobre el máximo'] });
    expect(d.nivel).toBe('bien'); expect(d.mejora).toBe(0); expect(d.titulo).toMatch(/elige otro optimizador/); expect(d.puntos.join()).toContain('no sirve con este panel: Pmax sobre el máximo');
  });
  it('string que quedaría bajo la ventana: no se evalúa sacar', () => { const d = D(caso(null, 10010)); expect(d.nivel).toBe('bien'); expect(d.filas.find(f => f.nombre.startsWith('Sin el panel'))!.ac).toBeNull(); });
  it('retorno solo con precio y tarifa', () => {
    expect(D(caso(9200, 10090)).puntos.join()).not.toMatch(/\$|años/);
    expect(D(caso(9200, 10090), { ...eco, precio: 34488 }).puntos.join()).toMatch(/\$34\.488, sin instalación\./);
    expect(D(caso(9200, 10100), { ...eco, precio: 30000, tarifa: 100 }).puntos.join()).toContain('unos 3,0 años'); // 30.000 / (100 kWh × $100)
  });
  it('sin evaluar optimizadores: solo decide sacar o no, y no los menciona', () => {
    const q = caso(9200, 10090); q.optimizadores = false; q.filas = q.filas.filter(f => f.tipo !== 'opt' && f.tipo !== 'todos'); q.recomendados = [];
    const d = D(q); expect(d.nivel).toBe('bien'); expect(d.titulo).toBe('El sistema está bien así: no conviene sacar paneles.'); expect(d.porPanel).toEqual([]);
    expect(d.puntos.join()).toContain('se eligió no considerar optimizadores'); expect(d.puntos.join()).not.toMatch(/mínimo exigido/);
    const s = caso(10050, 10060); s.optimizadores = false; expect(D(s).nivel).toBe('sacar');
  });
  it('panel por panel: primero los que valen la pena con su acumulado, después los que no, y los años de pago', () => {
    const q = caso(9200, 10090, { porPanel: [{ mi: 0, gain: 60, vale: true }, { mi: 1, gain: 25, vale: true }, { mi: 2, gain: 12, vale: false }, { mi: 3, gain: 0.4, vale: false }] });
    const d = D(q, { ...eco, precio: 30000, tarifa: 100 });
    expect(d.porPanel.map(p => [p.panel, p.vale, p.acum])).toEqual([['P0', true, 60], ['P1', true, 85], ['P2', false, 97]]); // el de 0,4 kWh no se lista
    expect(d.porPanel[0].anios).toBeCloseTo(5, 9); // 30.000 / (60 × 100)
    expect(d.puntos.join()).toContain('En los demás paneles no vale la pena: el que más recuperaría (P2) suma unos 12 kWh/año, bajo el mínimo de 30 kWh/año');
  });
  it('sin búsqueda global, activarla cuenta como mejora posible', () => {
    const q = caso(9200, 10010); q.filas[4].ac = 10200; const d = D(q, eco, false); expect(d.mejora).toBe(200); expect(d.mejoraNombre).toMatch(/búsqueda global/);
  });
});

describe('escenarios del proyecto de ejemplo', () => {
  const p = exampleProject(), { lay } = buildLayout(p), { es } = elecSetup(p, lay), fd = diffuseShading(lay);
  const sp = { lat: p.site.lat, lon: p.site.lon, tz: p.site.tz, albedo: 0.2, sub: 1, soil: PERDIDAS_DEFAULT.suciedad };
  const Y = simulateYearClear(lay, fd, sp, es, 2026), pe = Y.mods.map(m => m.perdElec), q = escenariosInforme(lay, fd, sp, es, 2026, p.elec.umbral, null, pe, false);
  const f = (t: string) => q.filas.find(x => x.tipo === t)!;
  it('la fila actual es la producción del informe', () => { expect(f('actual').ac!).toBeCloseTo(Y.elec!.sis.ac, 6); expect(f('actual').dc!).toBeCloseTo(Y.elec!.actual, 6); });
  it('sin el panel: el cambio DC es el aporte que ya calcula la simulación', () => {
    const i = f('sin').mods[0]; expect(pe[i]).toBe(Math.max(...pe)); expect(f('sin').dc! - f('actual').dc!).toBeCloseTo(Y.elec!.mods[i].removeGain, 1); // la rejilla de corriente cambia al sacarlo: difieren en milésimas de kWh
  });
  it('sin sombra es el máximo, y no se repiten conjuntos de optimizadores', () => {
    for (const x of q.filas) expect(x.ac!).toBeLessThan(q.refAc);
    const k = q.filas.filter(x => x.tipo === 'opt' || x.tipo === 'todos').map(x => x.mods.join()); expect(new Set(k).size).toBe(k.length);
  });
  it('panel por panel: los que valen la pena son los recomendados y superan el mínimo; los demás no', () => {
    const pp = q.porPanel!;
    expect(pp.filter(x => x.vale).map(x => x.mi).sort((a, b) => a - b)).toEqual(q.recomendados);
    for (const x of pp) if (x.vale) expect(x.gain).toBeGreaterThanOrEqual(q.umbral * (1 - 1e-9)); else expect(x.gain).toBeLessThan(q.umbral);
  });
  it('sin evaluar optimizadores: las mismas filas del primer paso y ninguna con optimizador', () => {
    const s = escenariosInforme(lay, fd, sp, es, 2026, p.elec.umbral, null, pe, false, () => {}, false);
    expect(s.optimizadores).toBe(false); expect(s.filas.some(x => x.tipo === 'opt' || x.tipo === 'todos')).toBe(false);
    expect(s.sacado).toBe(q.sacado); expect(s.filas.find(x => x.tipo === 'actual')!.ac).toBeCloseTo(f('actual').ac!, 9);
  });
  it('paso 2: si conviene sacar un panel, ningún escenario con optimizador lo incluye', () => {
    const sin = q.filas.find(x => x.tipo === 'sin' && x.mods[0] === q.sacado);
    if (q.sacado != null) expect(sin!.ac! - f('actual').ac!).toBeGreaterThan(0);
    for (const x of q.filas.filter(x => x.tipo === 'opt' || x.tipo === 'todos')) expect(x.mods).not.toContain(q.sacado);
  });
}, 120000);

describe('optimizadores Huawei de 450 W', () => {
  const nivel = (panel: string, opt: string) => compatibilidad(panelSpec(panelById(panel)!, 0.02), OPTIMIZADORES.find(o => o.id === opt)!).nivel;
  it('no sirven con el Jinko 585; el P2 sí con el Jinko 445', () => { expect(nivel('jinko-585', 'huawei-450w-p2')).toBe('bloqueado'); expect(nivel('jinko-585', 'huawei-450w-p')).toBe('bloqueado'); expect(nivel('jinko-445-b', 'huawei-450w-p2')).toBe('ok'); });
});
