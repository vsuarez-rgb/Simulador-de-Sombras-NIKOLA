// Números del informe PDF, sin generar el PDF.
import { describe, expect, it } from 'vitest';
import { clearSky, diffuseShading, sunPosition } from '../../engine/engine';
import { buildLayout, exampleProject, type Project, type Weather } from '../../engine/project';
import { simulateYearClear, simulateYearWeather } from '../../engine/sim';
import { parseWeather } from '../../engine/weather';
import { elecSetup } from '../../sim/useSim';
import { AVISO_DESPEJADO, buildReportData } from '../buildReportData';
import { perdidaMensualSvg, produccionSvg } from '../charts/mensual';
import { colorPerdida } from '../charts/planta';
import { cartaSolarSvg } from '../charts/solar';
import fx from '../fixtures/on536-solargis.json';
import { DIAS, dms, nombreArchivo, num, numeroInforme, suma } from '../fmt';
import { leerDoce } from '../referencia';
import type { Dato, Referencia, ReportData, Serie } from '../types';

const FECHA = new Date(2026, 11, 16, 9, 5);
/** Año horario sintético: cielo despejado atenuado, con 5 °C de noche y más calor de día. */
function clima(lat: number, lon: number): Weather {
  const w: Weather = { nombre: 'sintético', fuente: 'test', tz: 0, offset: 0, periodo: '2005–2016', m: [], d: [], h: [], ghi: [], dni: [], dhi: [], ta: [] };
  DIAS.forEach((n, mo) => {
    for (let d = 1; d <= n; d++) for (let h = 0; h < 24; h++) {
      const i = clearSky(sunPosition(lat, lon, 0, 2023, mo + 1, d, h + 0.5).el);
      w.m.push(mo + 1); w.d.push(d); w.h.push(h + 0.5); w.ghi.push(0.8 * i.ghi); w.dni.push(0.7 * i.dni);
      w.dhi.push(0.8 * i.ghi - Math.min(0.8 * i.ghi, 0.7 * (i.ghi - i.dhi))); w.ta.push(i.ghi > 0 ? 20 + mo : 5);
    }
  });
  return w;
}
function informe(edit: (p: Project) => Project = p => p, real = false, referencia?: Referencia): ReportData {
  const p = edit(exampleProject()), { lay, fieldInfo } = buildLayout(p), { rs, es } = elecSetup(p, lay), fd = diffuseShading(lay);
  const sp = { lat: p.site.lat, lon: p.site.lon, tz: p.site.tz, albedo: p.site.albedo, sub: 1 };
  const year = real ? simulateYearWeather(lay, fd, sp, es, clima(sp.lat, sp.lon)) : simulateYearClear(lay, fd, sp, es, 2026);
  return buildReportData({ project: p, lay, fieldInfo, rs, year, fecha: FECHA, version: '0', commit: 'x', anio: 2026, referencia });
}
const serie = (s: Dato<Serie>): Serie => { if (s.tipo === 'no_modelado') throw new Error(s.motivo); return s.valor; };
/** Todos los nodos «no_modelado» del informe. */
function noModelados(x: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (x && typeof x === 'object' && !ArrayBuffer.isView(x)) {
    if ((x as { tipo?: string }).tipo === 'no_modelado') out.push(x as Record<string, unknown>);
    Object.values(x).forEach(v => noModelados(v, out));
  }
  return out;
}

describe.each([['cielo despejado', false], ['clima horario', true]])('informe con %s', (_n, real) => {
  const d = informe(p => p, real), P = d.produccion!, kwp = suma(d.campos.map(c => c.kwp));
  it('las sumas mensuales son el total anual', () => {
    for (const s of [d.clima.Ghm, P.Esm, P.Etm, P.Eshare, ...d.inclinado.map(t => t.Gim)]) expect(suma(serie(s).mes)).toBeCloseTo(serie(s).anual, 8);
    expect(serie(P.Esd).anual * 365).toBeCloseTo(serie(P.Esm).anual, 8);
    expect(serie(P.Etm).anual).toBeCloseTo(serie(P.Esm).anual * kwp, 6);
  });
  it('Eshare suma 100 %', () => expect(suma(serie(P.Eshare).mes)).toBeCloseTo(1, 10));
  it('PR = Esm / (Gim / (1 − Shloss)), cada mes y en el año', () => {
    const g = serie(d.inclinado[0].Gim), s = serie(d.inclinado[0].Shloss), e = serie(P.Esm), pr = serie(P.PR);
    for (let i = 0; i < 12; i++) expect(pr.mes[i]).toBeCloseTo(e.mes[i] / (g.mes[i] / (1 - s.mes[i])), 8);
    expect(pr.anual).toBeCloseTo(e.anual / (g.anual / (1 - s.anual)), 8);
    for (const v of pr.mes) { expect(v).toBeGreaterThan(0.6); expect(v).toBeLessThan(1.05); }
  });
  it('el árbol encadena: cada paso = anterior · (1 − pérdida), y termina en la producción y el PR', () => {
    const v = d.arbol.flatMap(p => (p.dato.tipo === 'no_modelado' ? [] : [p.dato.valor]));
    // incidente + conversión a DC, IAM, suciedad, temperatura, 4 de sombra y 7 del sistema (mismatch … disponibilidad)
    expect(v.length).toBe(16);
    for (let i = 1; i < v.length; i++) {
      expect(v[i].energia).toBeCloseTo(v[i - 1].energia * (1 - v[i].pct), 8);
      expect(v[i].acum).toBeCloseTo(v[i].energia / v[0].energia, 10);
    }
    expect(v[v.length - 1].energia).toBeCloseTo(serie(P.Esm).anual, 6);
    expect(v[v.length - 1].acum).toBeCloseTo(serie(P.PR).anual, 8);
    expect(d.arbol[2].nombre).toMatch(/Conversión a DC/);
  });
  it('irradiación: directa + difusa + reflejada ≤ global, y todo positivo', () => {
    const t = d.inclinado[0], g = serie(t.Gid), dif = serie(t.Did), alb = serie(t.Rid);
    for (let i = 0; i < 12; i++) { expect(dif.mes[i]).toBeGreaterThan(0); expect(alb.mes[i]).toBeGreaterThan(0); expect(dif.mes[i] + alb.mes[i]).toBeLessThan(g.mes[i]); }
  });
  it('nada «no modelado» lleva un número', () => {
    // ahora el motor calcula IAM, suciedad, inversor… quedan menos «no modelado» (horizonte, elevación, pendiente…)
    const nm = noModelados(d); expect(nm.length).toBeGreaterThan(2);
    for (const x of nm) { expect(Object.keys(x).sort()).toEqual(['motivo', 'tipo']); expect(x.motivo).toBeTypeOf('string'); }
  });
  it('lo que el motor no calcula queda «no modelado» y las pérdidas del sistema como supuesto', () => {
    const t = (re: RegExp) => d.arbol.find(p => re.test(p.nombre))!.dato.tipo;
    expect(t(/Horizonte lejano/)).toBe('no_modelado');
    for (const re of [/IAM/, /Temperatura/, /clipping/]) expect(t(re)).toBe('calculado');
    for (const re of [/Suciedad/, /fabricación/, /LID/, /Cables DC/, /Eficiencia del inversor/, /Cables AC/, /Disponibilidad/]) expect(t(re)).toBe('supuesto');
  });
  it('los módulos van de mayor a menor pérdida', () => { const e = d.modulos!.map(m => m.elec); expect(e).toEqual([...e].sort((a, b) => b - a)); });
  it('los gráficos no contienen NaN', () => {
    for (const s of [produccionSvg(serie(P.Esm), serie(P.PR)), perdidaMensualSvg(d.perdidaMensual!), cartaSolarSvg(d.site, 2026, d.horizontes[0].mask)]) expect(s).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('avisos y casos especiales', { timeout: 60000 }, () => {
  it('cielo despejado: aviso en la página 1 y T24 no modelada; con clima real, no', () => {
    const a = informe(), b = informe(p => p, true);
    expect(a.avisos[0]).toBe(AVISO_DESPEJADO); expect(a.clima.T24.tipo).toBe('no_modelado');
    expect(b.avisos).toEqual([]); expect(b.clima.periodo).toBe('2005–2016');
    expect(serie(b.clima.T24).mes[0]).toBeGreaterThan(5); expect(serie(b.clima.T24).mes[0]).toBeLessThan(20); // media de 24 h: incluye la noche
  });
  it('sin strings no hay energía, PR ni conclusión', () => {
    const d = informe(p => ({ ...p, elec: { ...p.elec, modo: 'manual', strings: [] } }));
    expect(d.produccion).toBeNull(); expect(d.decision).toBeNull(); expect(d.kpis[0].dato.tipo).toBe('no_modelado');
  });
  it('módulos excluidos: se avisan y la producción específica usa solo los kWp en strings', () => {
    const p = exampleProject(), k = buildLayout(p).lay.modules[0].key, d = informe(() => ({ ...p, elec: { ...p.elec, excluidos: [k] } }));
    expect(d.avisos.join()).toMatch(/1 de 10 módulos/); expect(d.modulos!.filter(m => m.kwh == null)).toHaveLength(1);
    expect(serie(d.produccion!.Etm).anual / serie(d.produccion!.Esm).anual).toBeCloseTo((9 * p.modulo.pmax) / 1000, 6);
  });
  it('la nota del diagrama solar dice si el horizonte lejano está incluido', () => {
    expect(informe().notaHorizonte).toContain('no está incluido');
    const con = informe(p => ({ ...p, site: { ...p.site, horizonte: { fuente: 'PVGIS v5.3', lat: p.site.lat, lon: p.site.lon, az: [0, 90, 180, 270], el: [5, 5, 5, 5] } } })).notaHorizonte;
    expect(con).toContain('Incluye el horizonte lejano (cerros): perfil de PVGIS v5.3'); expect(con).not.toContain('no está');
  });
  it('árboles: opacos lo dice como limitación; con luz por mes lista los 12 porcentajes usados', () => {
    const d = informe(); expect(d.limitaciones.join()).toContain('esferas opacas todo el año'); expect(d.supuestos.join()).not.toContain('copa del árbol');
    const trans = Array.from({ length: 12 }, (_, i) => (i === 6 ? 0.45 : 0.1)), c = informe(p => ({ ...p, obstacles: p.obstacles.map(o => (o.tipo === 'arbol' ? { ...o, trans } : o)) }));
    expect(c.supuestos.join()).toMatch(/copa del árbol 1 .*no medido.*jun 10.*jul 45.*ago 10/);
    expect(c.limitaciones.join()).not.toContain('opacas'); expect(c.notaHorizonte).toContain('se dibujan completas');
  });
  it('varios campos: una tabla y un horizonte por campo', () => {
    const d = informe(p => ({ ...p, fields: [...p.fields, { ...p.fields[0], id: 'z', nombre: 'Suelo', vol: undefined, montaje: 'inclinada', tilt: 20, azim: 40, x: 0, y: 14, altura: 0.6 }] }));
    expect(d.inclinado.map(t => t.campo)).toEqual(['Techo norte', 'Suelo']); expect(d.horizontes).toHaveLength(2);
  });
  it('plano importado: el informe se agrupa por string, no por fila', () => {
    const d = informe(p => ({ ...p, plano: { origen: {}, pendientes: [], notas: [], grupos: [p.fields.map(f => f.id)] } }));
    const { rs } = elecSetup(exampleProject(), buildLayout(exampleProject()).lay), nombres = rs.strings.filter(s => s.mods.length).map(s => s.name);
    expect(d.agrupado).toBe('string');
    expect(d.campos.map(c => c.nombre)).toEqual(nombres); expect(d.inclinado.map(t => t.campo)).toEqual(nombres); expect(d.horizontes.map(h => h.campo)).toEqual(nombres);
    expect(suma(d.campos.map(c => c.modulos))).toBe(d.planta!.modulos.length);
    // cada módulo de la planta lleva el índice de su string en `campos`
    d.modulos!.forEach(m => expect(m.campo).toBe(m.string ?? 'Sin string'));
    expect(informe().agrupado).toBe('campo');
  });
  it('comparación externa: muestra la diferencia sin tocar los resultados', () => {
    const base = informe(), d = informe(p => p, false, { nombre: 'R', campo: 0, Esm: Array(12).fill(100), Gim: Array(12).fill(150) });
    expect(d.comparacion!.filas).toHaveLength(2); expect(d.produccion).toEqual(base.produccion); expect(base.comparacion).toBeNull();
  });
});

describe('fixture Solargis ON 536', () => {
  it.each(Object.entries(fx.informes))('%s: calza con el anual, y su PR va sobre la irradiación sin sombra', (_id, s) => {
    expect(Math.abs(suma(s.Gim.mes) - s.Gim.anual)).toBeLessThanOrEqual(2); expect(Math.abs(suma(s.Esm.mes) - s.Esm.anual)).toBeLessThanOrEqual(2);
    // misma definición de PR que el informe Nikola; sobre Gim (ya con sombra) NO calza
    expect(Math.abs((100 * s.Esm.anual) / s.arbol[0].energia - s.PR.anual)).toBeLessThan(0.1);
    expect(Math.abs((100 * s.Esm.anual) / s.Gim.anual - s.PR.anual)).toBeGreaterThan(0.7);
    expect((s.arbol[7].energia * fx.comun.kWp) / 1000).toBeCloseTo(s.produccion_MWh, 1);
  });
  it('GHI suma 1978', () => expect(suma(fx.comun.Ghm.mes)).toBe(1978));
});

describe('formato', () => {
  it('números, coordenadas, archivo y número de informe', () => {
    expect(num(1234567.891, 1)).toBe('1.234.567,9'); expect(num(-0.04, 1)).toBe('0,0'); expect(num(-2.5, 1)).toBe('−2,5');
    expect(dms(fx.comun.lat, 'N', 'S')).toBe(`33° 25' 06,96" S`);
    expect(nombreArchivo('Casa Ñuñoa / José (2)', FECHA)).toBe('Informe-Simulacion-Nikola-Casa-Nunoa-Jose-2-2026-12-16.pdf');
    expect(numeroInforme('ON 536 Maturana', FECHA)).toBe('ON-536'); expect(numeroInforme('Salón 12', FECHA)).toBe('NIK-SIM-20261216-0905');
  });
  it('la escala de pérdida siempre oscurece', () => {
    const lum = (h: string) => suma([1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))), v = Array.from({ length: 21 }, (_, i) => lum(colorPerdida(i / 20, 1)));
    for (let i = 1; i < v.length; i++) expect(v[i]).toBeLessThan(v[i - 1]);
  });
  it('lee 12 valores pegados en varios formatos', () => {
    const q = Array.from({ length: 12 }, (_, i) => i + 0.5), coma = q.map(x => String(x).replace('.', ','));
    for (const t of [q.join(', '), q.join(','), coma.join('\t'), coma.join(';')]) expect(leerDoce(t)).toEqual(q);
    expect(leerDoce('  ')).toBeNull(); expect(() => leerDoce('1 2 3')).toThrow(/12 valores/);
  });
  it('el lector de clima guarda los años de los datos', { timeout: 60000 }, () => {
    const w = clima(-33.45, -70.66), hours = w.m.map((m, i) => ({ y: 2005 + (m % 3), m, d: w.d[i], h: w.h[i], ghi: w.ghi[i], dni: w.dni[i], dhi: w.dhi[i], ta: w.ta[i] }));
    expect(parseWeather(JSON.stringify({ hours }), 'x', { lat: -33.45, lon: -70.66, tz: -3 }).periodo).toBe('2005–2007');
  });
});
