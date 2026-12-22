// Lectura y conversión de planos con 7 casos reales anónimos (solo geometría, sin datos de clientes).
import { describe, expect, it } from 'vitest';
import { INVERSORES, PANELES } from '../../engine/catalog';
import { buildLayout, defaultProject, editado, migrate, resolveStrings, type Project } from '../../engine/project';
import { crearProyecto, proponer, type Ajuste, type Opciones } from '../aProyecto';
import { leerDatos } from '../datosPlano';
import { elegirVista, interpretar, vistasDe, type Norte, type Quad } from '../leerPlano';
import casosJson from '../fixtures/planos.json';

interface Caso { caso: string; modulo: { largo: number; ancho: number }; norte: Norte | null; quads: Quad[]; esperado: { modulos: number; tilts: number[]; strings: number[] } }
const casos = casosJson as unknown as Caso[];
const sinDatos = leerDatos([]), conBases = { ...sinDatos, bases: true };
const planta = (c: Caso) => interpretar(elegirVista(c, c.modulo), c.norte?.ang ?? 0, c.modulo);
const opciones = (c: Caso, ajustes: Ajuste[]): Opciones => ({
  panel: PANELES.find(p => p.largo === c.modulo.largo)!, inversor: INVERSORES.find(i => i.nMppt === 3)!, ajustes, pisos: 2, altoPiso: 2.6,
  oAltura: 'supuesto', oPanel: 'plano', oInversor: 'plano', oSite: 'supuesto', site: defaultProject().site, nombre: c.caso,
});

describe.each(casos)('plano caso $caso', c => {
  const pl = planta(c);
  it('cantidad de módulos, inclinaciones y norte', () => {
    expect(pl.conjuntos.reduce((s, x) => s + x.modulos.length, 0)).toBe(c.esperado.modulos);
    expect(c.norte).not.toBeNull();
    const ts = pl.conjuntos.map(x => x.tilt).filter((t): t is number => t != null);
    for (const t of c.esperado.tilts) expect(ts.some(x => Math.abs(x - t) < 0.5)).toBe(true);
    if (!c.esperado.tilts.length) expect(ts).toEqual([]);
  });
  it.each([['pegados al techo', sinDatos], ['sobre bases', conBases]] as const)('conversión %s: todos caben, en su lugar y con su string', (_, d) => {
    const r = crearProyecto(pl, d, opciones(c, pl.conjuntos.map(x => proponer(x, d)))), { lay } = buildLayout(r.project);
    expect(lay.modules).toHaveLength(c.esperado.modulos);
    expect(r.bloqueados).toBe(0);
    expect(r.error).toBeLessThan(0.15);
    const rs = resolveStrings(r.project, lay);
    expect(rs.strings.map(s => s.mods.length)).toEqual(c.esperado.strings);
    expect(rs.strings.map(s => s.mppt)).toEqual(c.esperado.strings.map((_s, i) => i));
    expect(rs.excluded).toEqual([]);
  });
  it('cualquier sentido de la pendiente también cabe', () => {
    const aj = pl.conjuntos.map(x => { const a = proponer(x, sinDatos); return { ...a, azim: (a.azim + 180) % 360 }; });
    const r = crearProyecto(pl, sinDatos, opciones(c, aj));
    expect(r.bloqueados).toBe(0); expect(r.error).toBeLessThan(0.15);
  });
});

describe('plano · casos particulares', () => {
  const caso = (k: string) => casos.find(c => c.caso === k)!;
  it('no suma la misma planta repetida en otra vista', () => {
    for (const k of ['A', 'B', 'E']) { const c = caso(k); expect(vistasDe(c.quads, c.modulo)).toHaveLength(2); }
  });
  it('separa módulos verticales y horizontales del mismo techo (caso G)', () => {
    const cs = planta(caso('G')).conjuntos;
    expect(cs.map(x => x.modulos.length)).toEqual([10, 2]);
    for (const x of cs) expect(x.eje!).toBeCloseTo(41.2, 0);
  });
  it('sobre bases crea un techo plano sin parapeto y campos inclinados', () => {
    const c = caso('G'), pl = planta(c), { project: p } = crearProyecto(pl, conBases, opciones(c, pl.conjuntos.map(x => proponer(x, conBases))));
    expect(p.volumes).toHaveLength(1);
    expect(p.volumes[0]).toMatchObject({ techo: 'plano', parapeto: 0, pisos: 2, altoPiso: 2.6 });
    expect(p.fields.every(f => f.montaje === 'inclinada' && Math.abs(f.tilt - 15) < 0.5)).toBe(true);
  });
  it('los supuestos quedan anotados, sobreviven al guardar y se resuelven al editar', () => {
    const c = caso('D'), pl = planta(c), { project } = crearProyecto(pl, sinDatos, opciones(c, pl.conjuntos.map(x => proponer(x, sinDatos))));
    const p = migrate(JSON.parse(JSON.stringify(project)) as Project), ids = p.plano!.pendientes.map(x => x.id), v = p.volumes[0].id;
    expect(ids).toEqual(expect.arrayContaining(['altura', 'azim0', 'tilt0', 'techo', 'panel', 'inversor', 'sitio', 'sombras']));
    const q = editado(p, [`${v}.pisos`]);
    expect(q.plano!.pendientes.map(x => x.id)).not.toContain('altura');
    expect(q.plano!.origen[`${v}.pisos`]).toBe('usuario');
    expect(editado(q, [`${v}.pisos`])).toBe(q);
  });
});

describe('plano · datos escritos', () => {
  it('texto exacto con repeticiones de AutoCAD', () => {
    const d = leerDatos(['24 x JINKOSOLAR TIGER NEO 48HL4M-DB 465 x JINKOSOLAR TIGER NEO', 'HUAWEI SUN2000-10K-LC0', 'Ppeak 11,16']);
    expect(d).toMatchObject({ cantidad: 24, kwp: 11.16, bases: false }); expect(d.panel?.id).toBe('jinko-465-db'); expect(d.inversor?.id).toBe('sun2000-10k-lc0');
  });
  it('errores típicos del OCR: modelo del inversor y guiones', () => {
    const d = leerDatos(['14 x JINKOSOLAR\nTIGER NEO /72HL4—-BDV 590\nHUAWEI SUNZ2000-8K-LCO\nPpeak\n8,26']);
    expect(d).toMatchObject({ cantidad: 14, kwp: 8.26 }); expect(d.panel?.id).toBe('jinko-590-bdv'); expect(d.inversor?.id).toBe('sun2000-8k-lc0');
  });
  it('notas del plano completo: potencia, strings y rango de las bases', () => {
    const d = leerDatos(['CANTIDAD TOTAL DE MÓDULOS: 12\nCANTIDAD TOTAL DE STRINGS: 2\nPOTENCIA DE CADA MÓDULO: 585 Wp\nPOTENCIA PEAK DE LA PLANTA: 7,02 kWp\nMODELO\nTIGER NEO 72HL4-BDV 5685\nSUN2000—-8K-LCO',
      'Los paneles puestos en posición paisaje llevan bases ajsutables de 10-15° y aquellos ubicados en posición retrato llevan bases ajustables de 15-30°.']);
    expect(d).toMatchObject({ cantidad: 12, strings: 2, pmax: 585, kwp: 7.02, bases: true, rangoHorizontal: [10, 15], rangoVertical: [15, 30] });
    expect(d.panel?.id).toBe('jinko-585-bdv'); expect(d.inversor?.id).toBe('sun2000-8k-lc0');
  });
  it('un panel que no está en el catálogo no se reemplaza por uno parecido', () => {
    expect(leerDatos(['10 x JINKOSOLAR TIGER NEO 72HL4-BDV 600']).panel).toBeNull();
    expect(leerDatos(['']).panel).toBeNull();
  });
});
