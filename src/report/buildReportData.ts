// Arma los datos del informe a partir del resultado anual del simulador. Sin dibujo ni DOM: se puede probar sola.
// Regla: cada número sale de la simulación o de un dato del proyecto; lo que el motor no calcula queda «no_modelado».
import { etaDeFicha, invById, OPTIMIZADORES, panelById, vocCold } from '../engine/catalog';
import type { Layout } from '../engine/engine';
import { add, mul } from '../engine/engine';
import { ALFA_TERMICO } from '../engine/electrical';
import { FUENTE_VECINOS } from '../vecinos';
import { cablePoints, lidTotal, obstacleOutline, optimizerOf, toWorld, transDe, ucOf, type FieldInfo, type Obstacle, type Project, type ResolvedStrings, type Volume } from '../engine/project';
import type { EscenariosInforme } from '../engine/escenarios';
import { perdidaTotal, type IrrMes, type YearResult } from '../engine/sim';
import { centralModule, horizonMask } from '../sim/horizon';
import { MESES } from '../sim/sunpath';
import { DIAS, dms, num, numeroInforme, pct, suma } from './fmt';
import { decidir } from './veredicto';
import { calc, entrada, noModelado, supuesto, type Comparacion, type Dato, type Fila, type Kpi, type ModuloRep, type P2, type Paso, type Planta, type Produccion, type Referencia, type ReportData, type Serie, type StringRep, type TablaInclinado } from './types';

export const AVISO_DESPEJADO = 'Resultados con cielo despejado: sirven para comparar sombras, no para estimar energía.';

export interface ReportInput {
  project: Project; lay: Layout; fieldInfo: FieldInfo[]; rs: ResolvedStrings; year: YearResult;
  fecha: Date; version: string; commit: string;
  /** año usado para la posición del sol en la carta solar */
  anio: number;
  referencia?: Referencia | null;
  /** escenarios AC (engine/escenarios); sin ellos el informe sale sin conclusión */
  escenarios?: EscenariosInforme | null;
  /** precio del optimizador (CLP, equipo sin instalación) y tarifa (CLP/kWh) para el retorno; sin ellos se informa solo la energía */
  precioOpt?: number | null; tarifa?: number | null;
}

// ---------- series ----------
const total = (mes: number[]): Serie => ({ mes, anual: suma(mes) });
/** Valor diario medio a partir de la suma mensual. */
const diario = (mes: number[]): Serie => ({ mes: mes.map((x, i) => x / DIAS[i]), anual: suma(mes) / 365 });
const cociente = (a: number[], b: number[]): Serie => ({ mes: a.map((x, i) => (b[i] > 0 ? x / b[i] : 0)), anual: suma(b) > 0 ? suma(a) / suma(b) : 0 });

/** Irradiación media de un grupo de módulos (kWh/m² por mes). Todos tienen la misma área: basta el promedio simple. */
function irrMedia(irr: IrrMes[], ids: number[]): IrrMes {
  const m = (k: keyof IrrMes) => Array.from({ length: 12 }, (_, q) => ids.reduce((s, i) => s + irr[i][k][q], 0) / Math.max(1, ids.length));
  return { ref: m('ref'), ef: m('ef'), dif: m('dif'), alb: m('alb'), sinHz: m('sinHz') };
}
/** Pérdida de irradiancia por sombra cercana: 1 − con sombra / sin sombra. */
const shloss = (g: IrrMes): Serie => { const c = cociente(g.ef, g.ref), f = (x: number) => Math.max(0, 1 - x); return { mes: c.mes.map(f), anual: f(c.anual) }; };

/**
 * Producción. PR = Esm / irradiación incidente SIN sombra, es decir Gim / (1 − Shloss): así lo calcula Solargis
 * (1725 / 2160 = 79,9 % en el ON 536), y así el PR anual es igual al rendimiento acumulado del árbol de pérdidas.
 */
export function produccion(kwhMes: number[], kwp: number, incidente: number[]): Produccion {
  const Esm = kwhMes.map(x => x / kwp);
  return { Esm: calc(total(Esm)), Esd: calc(diario(Esm)), Etm: calc(total(kwhMes)), Eshare: calc(total(cuotas(kwhMes))), PR: calc(cociente(Esm, incidente)) };
}
export const cuotas = (a: number[]) => { const t = suma(a); return a.map(x => (t > 0 ? x / t : 0)); };

// ---------- árbol de pérdidas ----------
/** Encadena energías (kWh/kWp): cada paso calculado parte del último que tiene número; los no modelados se intercalan sin él. */
export function cascada(incidente: number, pasos: ({ nombre: string; energia: number; supuesto?: string } | { nombre: string; motivo: string })[]): Paso[] {
  const out: Paso[] = [{ nombre: 'Irradiación incidente en el plano, sin sombra', dato: calc({ energia: incidente, perdida: 0, pct: 0, acum: 1 }) }];
  let ant = incidente;
  for (const p of pasos) {
    if ('motivo' in p) { out.push({ nombre: p.nombre, dato: noModelado(p.motivo) }); continue; }
    const v = { energia: p.energia, perdida: ant - p.energia, pct: ant > 0 ? 1 - p.energia / ant : 0, acum: incidente > 0 ? p.energia / incidente : 0 };
    out.push({ nombre: p.nombre, dato: p.supuesto ? supuesto(v, p.supuesto) : calc(v) });
    ant = p.energia;
  }
  return out;
}

// ---------- planta ----------
const OBJ: Record<Obstacle['tipo'], string> = { arbol: 'Árbol', poste: 'Poste', edificio: 'Edificio', muro: 'Muro', chimenea: 'Chimenea', ladera: 'Ladera' };
const circulo = (x: number, y: number, r: number): P2[] => Array.from({ length: 28 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 14), y + r * Math.sin((i * Math.PI) / 14)]);
/** `grupoDe[i]`: grupo del informe (campo o string) del módulo i; sin él, su campo. */
export function plantaDe(p: Project, lay: Layout, grupoDe?: number[]): Planta {
  const at = (v: Volume, lx: number, lz: number): P2 => { const w = toWorld(v, lx, 0, lz); return [w[0], -w[2]]; };
  const rect = (v: Volume, W: number, D: number): P2[] => [at(v, -W, -D), at(v, W, -D), at(v, W, D), at(v, -W, D)];
  return {
    volumenes: p.volumes.map(v => {
      if (v.poly && v.poly.length > 2) { const q = v.poly.map(([a, b]) => at(v, a, -b)); return { nombre: v.nombre, muros: q, alero: q, cumbrera: null }; }
      const W = v.ancho / 2, D = v.fondo / 2, o = v.techo === 'plano' ? 0 : v.alero, r = Math.abs(W - D);
      const cumbrera = v.techo === 'dos_aguas' ? [at(v, -W - o, 0), at(v, W + o, 0)]
        : v.techo === 'cuatro_aguas' ? (W >= D ? [at(v, -r, 0), at(v, r, 0)] : [at(v, 0, -r), at(v, 0, r)]) : null;
      return { nombre: v.nombre, muros: rect(v, W, D), alero: rect(v, W + o, D + o), cumbrera };
    }),
    objetos: p.obstacles.map(o => {
      const nombre = `${OBJ[o.tipo]} ${num(o.alto, 1)} m`;
      if (o.tipo === 'arbol' || o.tipo === 'poste') return { nombre, pts: circulo(o.x, o.y, o.tipo === 'arbol' ? o.copa / 2 : Math.max(0.05, o.ancho / 2)) };
      return { nombre, pts: obstacleOutline(o)! };
    }),
    cables: (p.cables ?? []).flatMap(c => { const q = cablePoints(p, c); return q ? [q.map((w): P2 => [w[0], -w[2]])] : []; }),
    modulos: lay.modules.map((m, i) => {
      const t = lay.tables[m.table];
      const pts = ([[m.a0, m.b0], [m.a0 + m.mw, m.b0], [m.a0 + m.mw, m.b0 + m.ml], [m.a0, m.b0 + m.ml]] as P2[])
        .map(([a, b]): P2 => { const w = add(add(t.P, mul(t.u, a)), mul(t.v, b)); return [w[0], -w[2]]; });
      return { id: m.id, campo: grupoDe?.[i] ?? m.field, pts };
    }),
  };
}

/**
 * Cómo se agrupan los módulos en el informe. Un plano importado trae una fila continua por campo: separar el informe
 * por filas no aporta, así que se agrupa por string (y los que no están en uno, aparte). Un proyecto dibujado, por campo.
 * Solo grupos con módulos, en orden.
 */
export function gruposInforme(p: Project, lay: Layout, rs: ResolvedStrings): { por: 'campo' | 'string'; grupos: { nombre: string; ids: number[] }[] } {
  const todos = lay.modules.map((_, i) => i);
  if (p.plano?.grupos?.length) {
    const sin = todos.filter(i => rs.stringOf[i] < 0);
    return { por: 'string', grupos: [...rs.strings.map(s => ({ nombre: s.name, ids: s.mods })), { nombre: 'Sin string', ids: sin }].filter(g => g.ids.length) };
  }
  return { por: 'campo', grupos: p.fields.map((f, fi) => ({ nombre: f.nombre, ids: todos.filter(i => lay.modules[i].field === fi) })).filter(g => g.ids.length) };
}

// ---------- informe ----------
export function buildReportData(q: ReportInput): ReportData {
  const { project: p, lay, fieldInfo, rs, year: Y } = q, e = p.elec, mod = p.modulo, N = lay.modules.length, E = Y.elec;
  if (!N) throw new Error('El proyecto no tiene módulos que calcular.');
  if (Y.mods.length !== N || Y.irr.length !== N) throw new Error('La simulación no corresponde a los módulos actuales: vuelve a simular el año.');
  const todos = lay.modules.map((_, i) => i), enString = rs.strings.flatMap(s => s.mods);
  const base = enString.length ? enString : todos, kw = mod.pmax / 1000, kwp = N * kw, kwpE = enString.length * kw;
  const G = irrMedia(Y.irr, base), Gref = suma(G.ref), Gef = suma(G.ef), sh = shloss(G), hz = p.site.horizonte;
  const hayE = !!E && kwpE > 0 && E.actual > 0, ps = e.perdidas, pTot = hayE ? perdidaTotal(E) : null;
  const SIN_E = 'No hay módulos asignados a strings en la simulación: no se calculó energía.';

  // producción: energía AC con sombra y las pérdidas del sistema (supuestos)
  // con horizonte lejano el PR va sobre la irradiación sin ninguna sombra (ni la del horizonte), como en PVsyst
  const kwhMes = Y.months.map(m => m.ac), prod = hayE ? produccion(kwhMes, kwpE, hz ? G.sinHz : G.ref) : null;
  const val = (s: Dato<Serie>) => (s.tipo === 'no_modelado' ? NaN : s.valor.anual);
  const kpi = (etiqueta: string, v: number, unidad: string, dec: number, nota: string): Kpi => ({ etiqueta, unidad, dec, nota, dato: hayE ? calc(v) : noModelado(SIN_E) });

  // ---------- avisos ----------
  const avisos: string[] = [];
  if (!Y.entradas.real) avisos.push(AVISO_DESPEJADO);
  const sinRevisar = p.obstacles.filter(o => o.porConfirmar).length;
  if (sinRevisar) avisos.push(`${sinRevisar === 1 ? '1 edificio vecino tiene' : `${sinRevisar} edificios vecinos tienen`} el alto sin confirmar en terreno: la sombra que dan es preliminar.`);
  if (!hayE) avisos.push(SIN_E);
  else if (enString.length < N) avisos.push(`${N - enString.length} de ${N} módulos no están en un string: no se cuentan en la energía, el PR ni el árbol de pérdidas.`);

  const inv = invById(e.invModelo);
  if (hayE && !(e.invKw > 0)) avisos.push('El inversor no tiene potencia AC ingresada: no se calculó el recorte por potencia.');

  // ---------- descripción ----------
  const sinDato = noModelado('El proyecto no guarda este dato'), F = (etiqueta: string, dato: Dato<string>): Fila => ({ etiqueta, dato });
  const tz = p.site.tz, cat = panelById(mod.modelo), opt = optimizerOf(e);
  const emplazamiento = [
    F('Sitio', entrada(p.site.nombre)), F('Latitud', entrada(`${num(p.site.lat, 4)}° · ${dms(p.site.lat, 'N', 'S')}`)), F('Longitud', entrada(`${num(p.site.lon, 4)}° · ${dms(p.site.lon, 'E', 'O')}`)),
    F('Zona horaria', entrada(`UTC${tz >= 0 ? '+' : '−'}${Math.abs(tz)}`)), F('Elevación', sinDato), F('Pendiente del terreno', sinDato), F('Orientación del terreno', sinDato),
    F('Albedo', supuesto(num(p.site.albedo, 2))),
  ];
  const sistema = [
    F('Potencia instalada', entrada(`${num(kwp, 2)} kWp (${N} módulos)`)),
    F('Módulo', entrada(`${cat ? `${cat.nombre} · ${cat.parte}` : 'Ficha ingresada a mano'} · ${num(mod.pmax)} W`)),
    F('Tecnología', entrada(mod.tipo === 'half' ? `Silicio cristalino, half-cut, ${mod.celdas} medias celdas` : `Silicio cristalino, ${mod.celdas} celdas enteras`)),
    F('Inversor', entrada(`${inv ? inv.modelo : 'Datos ingresados a mano'}${e.invKw > 0 ? ` · ${num(e.invKw, 1)} kW` : ''}`)),
    ...(e.invKw > 0 ? [F('Relación DC / AC', calc(num(kwp / e.invKw, 2)))] : []),
    F('MPPT', entrada(`${e.nMppt} · ventana ${num(e.mpptMin)}–${num(e.mpptMax)} V · máx. ${num(e.vdcMax)} Vdc`)),
    F('Optimizadores', entrada(rs.optimized.length ? `${rs.optimized.length} × ${opt.nombre}` : 'Sin optimizadores')),
    F('Eficiencia del inversor', supuesto(pct(e.invEta), etaDeFicha(e.invModelo, e.invEta) ? 'eficiencia europea de la ficha' : 'no es el valor de la ficha')),
    F('Suciedad', supuesto(rangoPct(ps.suciedad), 'por mes')), F('Mismatch de fabricación', supuesto(pct(ps.mismatch))),
    F('LID y degradación', supuesto(`${pct(ps.lid)} + ${pct(ps.degAnual)}/año · año ${ps.anio}`)),
    F('Cables DC / AC', supuesto(`${pct(ps.cablesDc)} / ${pct(ps.cablesAc)} a potencia STC`)), F('Disponibilidad', supuesto(pct(ps.disponibilidad))),
  ];
  // grupos del informe (campos o strings); inclinación y azimut del campo de su primer módulo
  const { por, grupos } = gruposInforme(p, lay, rs), grupoDe: number[] = [];
  grupos.forEach((g, k) => { for (const i of g.ids) grupoDe[i] = k; });
  const fiDe = (ids: number[]) => lay.modules[ids[0]].field;
  const campos = grupos.map(g => {
    const fi = fiDe(g.ids), f = p.fields[fi], info = fieldInfo[fi], n = g.ids.length;
    return { nombre: g.nombre, modulos: n, kwp: n * kw, tilt: info.tilt, azim: info.azim, montaje: `${f.montaje === 'coplanar' ? 'Pegado a la superficie' : 'Estructura inclinada'} · ${info.superficie}` };
  });

  const kpis: Kpi[] = [
    kpi('Producción anual', prod ? val(prod.Etm) : NaN, 'kWh/año', 0, 'AC, con sombra y pérdidas del sistema (supuestos)'),
    kpi('Producción específica', prod ? val(prod.Esm) : NaN, 'kWh/kWp', 0, 'por kWp en strings'),
    kpi('Rendimiento (PR)', prod ? 100 * val(prod.PR) : NaN, '%', 1, 'sobre la irradiación sin sombra'),
    { etiqueta: 'Sombra cercana', unidad: '%', dec: 1, nota: 'irradiación anual que no llega', dato: calc(100 * sh.anual) },
    kpi('Pérdida eléctrica por mismatch', hayE ? 100 * (1 - E.actual / E.irr) : NaN, '%', 1, 'bypass, string y MPPT'),
    kpi('Pérdida total por sombra', pTot ? 100 * pTot.total : NaN, '%', 1, 'energía DC, frente a sin sombra'),
    { etiqueta: 'Irradiación anual en el plano', unidad: 'kWh/m²', dec: 0, nota: 'con sombra cercana', dato: calc(Gef) },
    { etiqueta: 'Temperatura media', unidad: '°C', dec: 1, nota: '24 h, archivo de clima', dato: Y.clima.ta ? entrada(t24(Y.clima.ta).anual) : noModelado('Sin dato de temperatura') },
  ];

  // ---------- clima e irradiación ----------
  const deClima = (s: Serie): Dato<Serie> => (Y.entradas.real ? entrada(s) : calc(s));
  const clima: ReportData['clima'] = {
    fuente: Y.fuente, periodo: Y.entradas.real ? Y.entradas.periodo ?? 'no indicado en el archivo' : 'no aplica (modelo de cielo despejado)',
    Ghm: deClima(total(Y.clima.ghi)), Ghd: deClima(diario(Y.clima.ghi)), Dhd: deClima(diario(Y.clima.dhi)),
    T24: Y.clima.ta ? entrada(t24(Y.clima.ta)) : noModelado(Y.entradas.real ? 'El archivo de clima no trae temperatura' : 'Con cielo despejado el simulador usa 20 °C fijos'),
  };
  const inclinado: TablaInclinado[] = grupos.map(gr => {
    const fi = fiDe(gr.ids), g = irrMedia(Y.irr, gr.ids);
    return { campo: gr.nombre, tilt: fieldInfo[fi].tilt, azim: fieldInfo[fi].azim, Gim: calc(total(g.ef)), Gid: calc(diario(g.ef)), Did: calc(diario(g.dif)), Rid: calc(diario(g.alb)), Shloss: calc(shloss(g)) };
  });

  // ---------- árbol ----------
  // misma cadena que la app: de la irradiación sin sombra (kWh/m²) a energías por kWp; los supuestos van marcados
  const u = (x: number) => x / (kwpE || 1), S = E?.sis, sup = 'Supuesto a calibrar';
  const arbol = cascada(hz ? suma(G.sinHz) : Gref, [
    hz ? { nombre: 'Horizonte lejano / topográfico', energia: Gref } : { nombre: 'Horizonte lejano / topográfico', motivo: 'No se cargó el perfil de horizonte (paso Sitio)' },
    ...(hayE && S ? [
      { nombre: 'Conversión a DC a 25 °C (eficiencia del módulo, baja irradiancia)', energia: u(S.nom) },
      { nombre: 'Reflectividad (IAM)', energia: u(S.iam) },
      { nombre: 'Suciedad', energia: u(S.c25), supuesto: `${sup}: ${rangoPct(ps.suciedad)} por mes` },
      { nombre: 'Temperatura de celda', energia: u(E.ref) },
      { nombre: 'Sombra cercana (irradiancia)', energia: u(E.irr) },
      { nombre: 'Sombra parcial en el módulo (diodos bypass)', energia: u(E.modMpp) },
      { nombre: 'Mismatch entre módulos (string / MPPT)', energia: u(E.free) },
      { nombre: 'Ventana de voltaje / seguimiento MPPT', energia: u(E.actual) },
      { nombre: 'Mismatch de fabricación', energia: u(S.mm), supuesto: `${sup}: ${pct(ps.mismatch)}` },
      { nombre: 'LID y degradación', energia: u(S.lid), supuesto: `${sup}: ${pct(lidTotal(ps))} (año ${ps.anio})` },
      { nombre: 'Cables DC', energia: u(S.cdc), supuesto: `${sup}: ${pct(ps.cablesDc)} a potencia STC` },
      { nombre: 'Eficiencia del inversor', energia: u(S.inv), supuesto: `${sup}: ${pct(e.invEta)}` },
      e.invKw > 0 ? { nombre: 'Recorte por potencia del inversor (clipping)', energia: u(S.clip) } : { nombre: 'Recorte por potencia del inversor (clipping)', motivo: 'El inversor no tiene potencia AC ingresada' },
      { nombre: 'Cables AC', energia: u(S.cac), supuesto: `${sup}: ${pct(ps.cablesAc)} a potencia STC` },
      { nombre: 'Disponibilidad', energia: u(S.ac), supuesto: `${sup}: ${pct(ps.disponibilidad)}` },
    ] : [{ nombre: 'Sombra cercana (irradiancia)', energia: Gef }]),
  ]);

  // ---------- módulos, strings y escenarios ----------
  const opts = new Set(rs.optimized);
  // pérdida de irradiancia con el mismo criterio que Gim y el árbol (incluye la circunsolar tapada)
  const modulos: ModuloRep[] = todos.map(i => {
    const si = rs.stringOf[i], g = Y.irr[i], ref = suma(g.ref);
    return { id: lay.modules[i].id, campo: grupos[grupoDe[i]].nombre, string: si >= 0 ? rs.strings[si].name : null, mppt: si >= 0 ? rs.strings[si].mppt + 1 : null, opt: opts.has(i),
      kwh: E && si >= 0 ? E.mods[i].mpp : null, sombra: Y.mods[i].sombraDirecta, irr: ref > 0 ? Math.max(0, 1 - suma(g.ef) / ref) : 0, elec: Y.mods[i].perdElec };
  }).sort((a, b) => b.elec - a.elec);
  const strings: StringRep[] | null = E ? rs.strings.map((s, i) => ({
    nombre: s.name, modulos: s.mods.length, mppt: s.mppt + 1, vmp: s.mods.length * mod.vmp, vocFrio: s.mods.length * vocCold(mod), vmpPico: E.strings[i].vmpMax,
    kwh: E.strings[i].actual, perdida: E.strings[i].ref > 0 ? 1 - E.strings[i].actual / E.strings[i].ref : 0,
    avisos: rs.avisos.filter(a => a.startsWith(`${s.name}: `)).map(a => a.slice(s.name.length + 2)),
  })) : null;
  const avisosElec = rs.avisos.filter(a => !rs.strings.some(s => a.startsWith(`${s.name}: `)));

  return {
    marcaAgua: null, numero: numeroInforme(p.nombre, q.fecha), fecha: q.fecha, version: q.version, commit: q.commit, proyecto: p.nombre, avisos,
    decision: hayE && q.escenarios ? decidir(q.escenarios, i => lay.modules[i].id, Y.mods.map(m => m.perdElec), e.mpptGlobal,
      { optimizador: opt.nombre, precio: q.precioOpt ?? null, tarifa: q.tarifa ?? null, motivos: rs.compat.nivel === 'bloqueado' ? rs.compat.motivos : [], limite: rs.compat.nivel === 'limite' ? rs.compat.motivos : [] }) : null,
    site: p.site, anio: q.anio,
    emplazamiento, sistema, agrupado: por, campos, kpis, planta: plantaDe(p, lay, grupoDe),
    notaHorizonte: 'Zona gris: casa, objetos y otros campos que tapan el cielo, calculados con el mismo trazado de rayos de la simulación. '
      + (p.obstacles.some(o => o.tipo === 'arbol' && transDe(o)) ? 'Las copas que dejan pasar luz se dibujan completas; en el cálculo solo quitan la parte que retienen cada mes. ' : '')
      + (p.site.horizonte ? `Incluye el horizonte lejano (cerros): perfil de ${p.site.horizonte.fuente}.` : 'El horizonte lejano (cerros) no está incluido: no se cargó su perfil (paso Sitio).') + ' Horas en la zona horaria del proyecto.'
      + (p.obstacles.some(o => o.mapa) ? ` Contornos de edificios vecinos: ${FUENTE_VECINOS}, openstreetmap.org/copyright.` : ''),
    horizontes: grupos.map(g => { const i = centralModule(lay, g.ids); return { campo: g.nombre, modulo: lay.modules[i].id, mask: horizonMask(lay, i, p.site.horizonte) }; }),
    clima, inclinado, produccion: prod, arbol, modulos, perdidaModulo: Y.mods.map(m => m.perdElec), strings, avisosElec,
    perdidaMensual: hayE ? Y.months.map(({ irr, mod: m, str, win }) => ({ irr, mod: m, str, win })) : null,
    comparacion: q.referencia ? comparar(q.referencia, inclinado, prod, p.fields.length ? campos.length : 0) : null,
    ...textos(q),
  };
}
/** Rango de porcentajes («3 %» si todos son iguales, «2–4 %» si no). */
const rangoPct = (a: number[]) => { const lo = Math.min(...a), hi = Math.max(...a); return lo === hi ? pct(lo) : `${pct(lo)}–${pct(hi)}`; };
/** T24 mensual y media anual ponderada por días. */
const t24 = (mes: number[]): Serie => ({ mes, anual: suma(mes.map((x, i) => x * DIAS[i])) / 365 });

/** Tabla mes a mes contra otro informe. Las diferencias se muestran tal cual: el modelo no se ajusta para que calcen. */
export function comparar(r: Referencia, inc: TablaInclinado[], prod: Produccion | null, nCampos: number): Comparacion | null {
  const filas: Comparacion['filas'] = [], c = inc[r.campo];
  if (r.Esm?.length === 12 && prod && prod.Esm.tipo !== 'no_modelado') filas.push({ titulo: 'Esm Nikola', unidad: 'kWh/kWp', nikola: prod.Esm.valor, ref: total(r.Esm) });
  if (r.Gim?.length === 12 && c && c.Gim.tipo !== 'no_modelado') filas.push({ titulo: `Gim Nikola, ${c.campo}`, unidad: 'kWh/m²', nikola: c.Gim.valor, ref: total(r.Gim) });
  if (!filas.length) return null;
  return { nombre: r.nombre, filas, notas: [
    'Las diferencias se muestran tal cual; el modelo no se ajustó para que calcen. La fuente de clima de cada informe puede ser distinta. Si la referencia es Solargis, incluye horizonte topográfico pero no sombra cercana; Nikola, al revés.',
    ...(nCampos > 1 ? [`Esm de Nikola corresponde a la planta completa (${nCampos} campos); la referencia puede corresponder a una sola orientación.`] : []),
  ] };
}

/**
 * Método de la temperatura de celda en palabras, con un ejemplo por Uc y su efecto en la producción.
 * Sin letras griegas: las fuentes recortadas del PDF no las traen y saldrían en blanco.
 */
function temperatura(p: Project, Y: YearResult): string {
  const m = p.modulo, ef = m.pmax / Math.max(0.01, m.largo * m.ancho * 1000), E = Y.elec;
  const sube = (uc: number) => (ALFA_TERMICO * 1000 * (1 - ef)) / Math.max(1, uc);
  const ucs = p.fields.map(f => `${f.nombre}: Uc ${ucOf(f)} W/m²·K, unos ${num(sube(ucOf(f)))} °C sobre el aire`).join('; ');
  const tMedia = E && E.sis.c25 > 0 ? E.sis.tcW / E.sis.c25 : null, perd = E && E.sis.c25 > 0 ? 1 - E.ref / E.sis.c25 : null;
  return 'Temperatura de celda (modelo térmico de PVsyst): Tc = Ta + 0,9 × G × (1 − ef) / Uc. Ta es la temperatura del aire; G, la irradiancia que llega a cada módulo (W/m²); '
    + `0,9, la parte de esa luz que el módulo absorbe; ef, la eficiencia del módulo (${pct(ef)}), que es la parte que sale como electricidad y no calienta; `
    + 'Uc, el coeficiente de pérdida térmica: cuántos watts de calor entrega cada m² de módulo al aire por cada grado que está más caliente que él. Un Uc alto es un módulo bien ventilado, que queda más frío; uno pegado a la superficie se ventila poco y tiene un Uc bajo. '
    + 'El modelo completo de PVsyst divide por Uc + Uv × viento; aquí no se usa el viento (Uv = 0): su efecto promedio queda incluido en Uc. '
    + `Con sol pleno (1000 W/m²) cada campo queda: ${ucs}. `
    + `Efecto en la producción: la potencia del módulo baja ${num(-m.gammaP, 2)} % por cada grado de celda sobre 25 °C (ficha); por ejemplo, una celda a 55 °C entrega cerca de ${pct(-m.gammaP * 30 / 100)} menos que a 25 °C. `
    + (tMedia != null && perd != null ? `En este sistema la celda promedia ${num(tMedia, 1)} °C mientras produce y la temperatura le quita ${pct(perd)} de la energía anual (fila «Temperatura de celda» del árbol de pérdidas).` : '');
}

function textos({ project: p, year: Y, rs }: ReportInput): Pick<ReportData, 'metodos' | 'supuestos' | 'limitaciones'> {
  const e = p.elec, mod = p.modulo, opt = OPTIMIZADORES.find(o => o.id === e.optModelo), n = Y.entradas.sub ** 2;
  const arboles = p.obstacles.filter(o => o.tipo === 'arbol'), luz = arboles.flatMap((o, i) => { const t = transDe(o); return t ? [{ n: `${i + 1} (${num(o.alto, 1)} m)`, t }] : []; });
  return {
    metodos: [
      `Posición del sol: ecuaciones NOAA. Paso de tiempo: ${Y.entradas.paso}; se descartan instantes con el sol a menos de 0,5° de elevación.`,
      Y.entradas.real ? `Clima: ${Y.fuente}.` : 'Clima: cielo despejado sintético (directa normal de Meinel, global de Haurwitz).',
      'Irradiancia en el plano: modelo de Pérez 1990 (directa, circunsolar, isotrópica, horizonte) más reflejada por el suelo.',
      `Sombra cercana: trazado de rayos hacia el sol desde ${n} ${n === 1 ? 'punto' : 'puntos'} por celda, contra casa, objetos, cables y otros campos. La circunsolar se sombrea como la directa; la difusa se reduce según el cielo bloqueado para cada módulo.`,
      'Electricidad, de la celda al inversor. (1) Cada celda tiene su curva corriente-voltaje (curva I-V, modelo de un diodo con parámetros ajustados para reproducir Voc, Isc, Vmp e Imp de la ficha), calculada con la luz que recibe esa celda: una celda a la sombra produce menos corriente. '
        + '(2) Cada módulo tiene 3 diodos bypass, uno por cada tercio. Si un tercio sombreado frenaría la corriente del módulo, su diodo lo puentea: ese tercio deja de aportar, pero el resto del módulo sigue produciendo. '
        + '(3) Los módulos de un string van en serie y comparten la misma corriente, por eso un módulo sombreado puede arrastrar a los demás. Los strings de una misma entrada MPPT van en paralelo y comparten el mismo voltaje. '
        + `(4) En cada hora, el inversor busca en cada entrada MPPT el voltaje con la máxima potencia de la curva combinada, pero solo dentro de su ventana de operación (${num(e.mpptMin)}–${num(e.mpptMax)} V): si el mejor punto queda fuera, trabaja en el mejor punto dentro de la ventana y se pierde la diferencia. La búsqueda es ${e.mpptGlobal ? 'global: revisa toda la curva, aunque la sombra le forme varios máximos' : 'local: sigue el máximo más cercano y puede quedarse en uno que no es el mayor cuando la sombra forma varios'}.`,
      ...(p.site.horizonte ? [`Horizonte lejano: perfil de ${p.site.horizonte.fuente}. Con el sol bajo él no hay directa ni circunsolar; la difusa del cielo que tapa se suma al cielo bloqueado por los objetos (va en la sombra cercana). Si el clima es el TMY de PVGIS, la directa tapada ya viene descontada en el archivo (no se descuenta dos veces).`] : []),
      'Reflexión: IAM ASHRAE (b0 = 0,05) con el ángulo de incidencia para la directa y la circunsolar, y su promedio sobre el hemisferio para la difusa y el albedo.',
      temperatura(p, Y),
      'Después del MPPT, hora a hora: mismatch de fabricación, LID y degradación, cables DC (pérdida proporcional a P²), eficiencia del inversor, recorte a su potencia AC, cables AC y disponibilidad.',
    ],
    supuestos: [
      `Pérdidas del sistema (supuestos a calibrar con la producción real): suciedad ${rangoPct(e.perdidas.suciedad)} por mes, mismatch de fabricación ${pct(e.perdidas.mismatch)}, LID ${pct(e.perdidas.lid)} + degradación ${pct(e.perdidas.degAnual)}/año (año ${e.perdidas.anio}), cables DC ${pct(e.perdidas.cablesDc)} y AC ${pct(e.perdidas.cablesAc)} a potencia STC, disponibilidad ${pct(e.perdidas.disponibilidad)}.`,
      `Eficiencia del inversor: ${pct(e.invEta)}${etaDeFicha(e.invModelo, e.invEta) ? ' (europea, de la ficha)' : ' (supuesto: no es el valor de la ficha)'}.`,
      ...(Y.elec && Y.elec.sis.ac > 0 ? [`Cifra conservadora: ${num(Y.elec.sis.ac * (1 - e.perdidas.margen))} kWh/año = producción esperada × (1 − ${pct(e.perdidas.margen)}). Es un margen de incertidumbre, no una pérdida física.`] : []),
      `Uc térmico por campo: ${p.fields.map(f => `${f.nombre} ${ucOf(f)} W/m²·K${f.uc != null ? ' (editado)' : ''}`).join('; ')}.`,
      ...luz.map(({ n, t }) => `Luz que pasa por la copa del árbol ${n} (dato ingresado, no medido): ${t.map((x, i) => `${MESES[i].toLowerCase()} ${pct(x)}`).join(', ')}.`),
      `Albedo del suelo: ${num(p.site.albedo, 2)}.`,
      'Voc en frío a −5 °C de celda.',
      ...(rs.optimized.length || rs.compat.nivel !== 'bloqueado' ? [`Eficiencia del optimizador${opt ? ` (${opt.nombre})` : ''}: ${pct(e.optEff)}.`] : []),
      ...(Y.entradas.real && Y.clima.ta ? [] : ['Temperatura ambiente fija de 20 °C.']),
    ],
    limitaciones: [
      `No se modelan: ${p.site.horizonte ? '' : 'horizonte lejano (no se cargó el perfil), '}pérdida espectral ni la eficiencia del inversor según su carga (se usa una constante).`,
      ...(arboles.length ? [luz.length
        ? `La copa de cada árbol es una esfera que deja pasar el mismo porcentaje de luz en todo su volumen y durante todo el mes; la luz que pasa se reparte pareja en las celdas, sin manchas de sol y sombra.${luz.length < arboles.length ? ` ${arboles.length - luz.length} de ${arboles.length} árboles son opacos todo el año.` : ''}`
        : 'Los árboles son esferas opacas todo el año, sin transparencia según la estación.'] : []),
      mod.tipo === 'half' ? 'Las celdas half-cut se modelan como dos mitades en paralelo por cada diodo bypass.' : 'El módulo se modela con celdas enteras; si es half-cut, la pérdida por sombra parcial queda sobrestimada.',
      ...(mod.bifacial > 0 ? ['La ganancia por la cara trasera del módulo bifacial no se calcula.'] : []),
      'Las celdas sombreadas no se modelan en ruptura inversa. La temperatura de cada módulo depende de su irradiancia y su montaje, pero se aplica como un factor común por hora.',
      'El resultado depende de que las medidas de la casa y de los objetos ingresados correspondan a la realidad.',
    ],
  };
}
