// Convierte la lectura de un plano en un proyecto: campos de paneles, techo provisional, strings y supuestos.
// Cada fila continua de módulos es un campo, así se respetan los huecos y las filas mixtas del dibujo.
import { invSpec, panelSpec, type InversorCat, type PanelCat } from '../engine/catalog';
import { buildLayout, defaultProject, freePitch, rangoDe, TILT_MAX, uid, VOL_TEMPLATES, type Field, type FotoFondo, type Origen, type Pendiente, type Project, type Site, type StringCfg, type Volume } from '../engine/project';
import type { DatosPlano } from './datosPlano';
import { difEje, mod, type Conjunto, type ModuloLeido, type P2, type Planta } from './leerPlano';

const D2R = Math.PI / 180, r2 = (v: number) => Math.round(v * 100) / 100;
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
/** Inclinación supuesta cuando el plano no la indica: la pendiente de la casa tipo, o 15° sobre bases. */
export const TILT_SUPUESTO = { coplanar: VOL_TEMPLATES.casa.pendiente, inclinada: 15 };
const MARGEN = 0.5, JUNTA = 0.12;

/** Lo que el usuario revisa de cada conjunto antes de crear la distribución. */
export interface Ajuste { azim: number; tilt: number; montaje: Field['montaje']; oAzim: Origen; oTilt: Origen }
export interface Opciones {
  panel: PanelCat; inversor: InversorCat | null; ajustes: Ajuste[];
  pisos: number; altoPiso: number; oAltura: Origen; oPanel: Origen; oInversor: Origen;
  site: Site; oSite: Origen; nombre: string; foto?: FotoFondo; norteSupuesto?: boolean;
}

const alNorte = (a: number) => Math.abs(mod(a + 180, 360) - 180);
/** Azimuts posibles de un conjunto: los dos sentidos del eje de la pendiente o, si no se dedujo, los cuatro lados del módulo. */
export function azimutsPosibles(c: Conjunto): number[] {
  const base = c.eje ?? c.azLargo, k = c.eje != null ? [0, 180] : [0, 90, 180, 270];
  return k.map(d => mod(base + d, 360)).sort((a, b) => alNorte(a) - alNorte(b));
}
/** Propuesta inicial: sentido más cercano al norte (supuesto) e inclinación del dibujo o la estándar. */
export function proponer(c: Conjunto, d: Pick<DatosPlano, 'bases'>): Ajuste {
  const montaje = d.bases ? 'inclinada' : 'coplanar';
  return { azim: Math.round(azimutsPosibles(c)[0] * 10) / 10, tilt: Math.round((c.tilt ?? TILT_SUPUESTO[montaje]) * 10) / 10, montaje, oAzim: 'supuesto', oTilt: c.tilt != null ? 'calculado' : 'supuesto' };
}
/** Módulo vertical (V) si su lado largo sigue la pendiente. */
export const orientDe = (m: ModuloLeido, azim: number): 'V' | 'H' => (difEje(m.azL, azim) < 45 ? 'V' : 'H');

/** `lineas`: módulos por línea, de la más baja a la más alta en la pendiente (más de una si van pegadas en alto). */
interface Fila { orient: 'V' | 'H'; lineas: ModuloLeido[][]; x: number; y: number }
/** Filas continuas de un conjunto mirando hacia `azim`, en el orden en que el motor numera los módulos. */
function filasDe(c: Conjunto, { azim, tilt }: Ajuste, largo: number, ancho: number): { filas: Fila[]; juntas: number[] } {
  const g = azim * D2R, U: P2 = [Math.cos(g), -Math.sin(g)], F: P2 = [Math.sin(g), Math.cos(g)];
  const xs = c.modulos.map(m => ({ m, s: m.c[0] * U[0] + m.c[1] * U[1], t: m.c[0] * F[0] + m.c[1] * F[1], o: orientDe(m, azim) })).sort((a, b) => b.t - a.t);
  const juntas: number[] = [], filas: Fila[] = [], cb = Math.cos(tilt * D2R);
  for (const o of ['V', 'H'] as const) {
    const franjas: (typeof xs)[] = [], lineas: (typeof xs)[] = [], w = o === 'V' ? ancho : largo, l = o === 'V' ? largo : ancho;
    for (const x of xs.filter(q => q.o === o)) { const g0 = franjas.find(q => Math.abs(q[0].t - x.t) < 0.15); if (g0) g0.push(x); else franjas.push([x]); }
    for (const gr of franjas) {
      gr.sort((a, b) => a.s - b.s);
      let act = [gr[0]];
      for (const x of gr.slice(1)) {
        const j = x.s - act[act.length - 1].s - w;
        if (j > JUNTA || j < -JUNTA) { lineas.push(act); act = [x]; } else { juntas.push(j); act.push(x); }
      }
      lineas.push(act);
    }
    // líneas iguales y pegadas una sobre otra: una sola mesa con varias en alto
    const T = (q: typeof xs) => q.reduce((s, x) => s + x.t, 0) / q.length, mesas: (typeof xs)[][] = [];
    for (const q of lineas) {
      const mesa = mesas.find(m => { const u = m[m.length - 1]; return u.length === q.length && Math.abs(u[0].s - q[0].s) < 0.05 && Math.abs(T(m[0]) - T(q) - m.length * (l + 0.02) * cb) < 0.06; });
      if (mesa) mesa.push(q); else mesas.push([q]);
    }
    for (const m of mesas) { const ms = m.flat().map(q => q.m); filas.push({ orient: o, lineas: m.map(q => q.map(x => x.m)), x: ms.reduce((t, q) => t + q.c[0], 0) / ms.length, y: ms.reduce((t, q) => t + q.c[1], 0) / ms.length }); }
  }
  return { filas, juntas };
}

/** Rectángulo girado que cubre unos puntos, con el frente mirando a `rot`. */
function cubrir(ps: P2[], rot: number, margen: number) {
  const r = rot * D2R, U: P2 = [Math.cos(r), -Math.sin(r)], F: P2 = [Math.sin(r), Math.cos(r)];
  const s = ps.map(p => p[0] * U[0] + p[1] * U[1]), t = ps.map(p => p[0] * F[0] + p[1] * F[1]);
  const s0 = Math.min(...s) - margen, s1 = Math.max(...s) + margen, t0 = Math.min(...t) - margen, t1 = Math.max(...t) + margen;
  const a = (s0 + s1) / 2, b = (t0 + t1) / 2;
  return { x: r2(a * U[0] + b * F[0]), y: r2(a * U[1] + b * F[1]), ancho: r2(s1 - s0), fondo: r2(t1 - t0) };
}
const puntos = (cs: Conjunto[]) => cs.flatMap(c => c.modulos.flatMap(m => m.esq));

export interface Resultado { project: Project; /** módulos del plano que no caben en el techo provisional (debería ser 0) */ bloqueados: number; /** mayor distancia en planta entre un módulo del plano y el creado (m) */ error: number }

export function crearProyecto(pl: Planta, d: DatosPlano, o: Opciones): Resultado {
  const cs = pl.conjuntos, origen: Record<string, Origen> = {}, pendientes: Pendiente[] = [], notas: string[] = [];
  // un techo por agua (conjuntos con igual orientación, inclinación y montaje, a menos de 3 m); sobre bases, un solo techo plano
  const aguas: { is: number[]; a: Ajuste }[] = [];
  const cerca = (i: number, j: number) => puntos([cs[i]]).some(p => puntos([cs[j]]).some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 3));
  cs.forEach((_, i) => {
    const a = o.ajustes[i];
    const g = aguas.find(x => x.a.montaje === a.montaje && (a.montaje === 'inclinada' || (alNorte(x.a.azim - a.azim) < 3 && Math.abs(x.a.tilt - a.tilt) < 1.5 && x.is.some(k => cerca(k, i)))));
    if (g) g.is.push(i); else aguas.push({ is: [i], a });
  });
  const armar = (margen: number) => {
    const volumes: Volume[] = [], fields: Field[] = [], leidos: { m: ModuloLeido; key: string }[] = [], juntas: number[] = [];
    aguas.forEach(({ is, a }, k) => {
      const plano = a.montaje === 'inclinada' || a.tilt < 1;
      const id = `techo${k + 1}`, rot = r2(mod(a.azim, 360)), n = aguas.length > 1 ? ` ${k + 1}` : '';
      volumes.push({ ...VOL_TEMPLATES.casa, id, nombre: `Techo provisional${n}`, rot, ...cubrir(puntos(is.map(i => cs[i])), rot, margen), pisos: o.pisos, altoPiso: o.altoPiso, techo: plano ? 'plano' : 'una_agua', pendiente: plano ? 5 : a.tilt, alero: 0, parapeto: 0 });
      for (const i of is) {
        const aj = o.ajustes[i], f = filasDe(cs[i], aj, o.panel.largo, o.panel.ancho); juntas.push(...f.juntas);
        for (const fila of f.filas) {
          const fid = `campo${fields.length + 1}`, n = fila.lineas.length, L = n * (fila.orient === 'V' ? o.panel.largo : o.panel.ancho);
          fields.push({ id: fid, nombre: `Fila ${fields.length + 1}`, x: r2(fila.x), y: r2(fila.y), montaje: aj.montaje, tilt: aj.tilt, rango: rangoDe(aj.tilt), azim: aj.azim > 180 ? r2(aj.azim - 360) : aj.azim, filas: 1, mods: fila.lineas[0].length, enAlto: n, orient: fila.orient, pitch: r2(freePitch(L, aj.tilt, aj.azim)), altura: aj.montaje === 'coplanar' ? 0.12 : 0.3, vol: id });
          fila.lineas.forEach((q, k) => q.forEach((m, c) => leidos.push({ m, key: `${fid}|0|${k}|${c}` })));
        }
      }
    });
    const gap = juntas.length ? Math.max(0, Math.round(med(juntas) * 1000) / 1000) : 0.02;
    const base = defaultProject(), project: Project = { ...base, nombre: o.nombre, site: o.site, modulo: panelSpec(o.panel, gap), volumes, fields, elec: { ...base.elec, ...(o.inversor ? invSpec(o.inversor) : {}) } };
    const { fieldInfo } = buildLayout(project);
    return { project, leidos, bloqueados: fieldInfo.reduce((s, f) => s + f.bloqueados.length, 0) };
  };
  // dos techos vecinos no deben pisarse: si el margen los hace chocar, se reduce
  let R = armar(MARGEN);
  for (const m of [0.25, 0.1, 0.03]) if (R.bloqueados) { const n = armar(m); if (n.bloqueados < R.bloqueados) R = n; }
  const { project, leidos } = R;

  // identificadores únicos: así un segundo plano no choca con resultados guardados del primero
  const suf = uid(), nid = (s: string) => `${s}-${suf}`;
  project.volumes = project.volumes.map(v => ({ ...v, id: nid(v.id) }));
  project.fields = project.fields.map(f => ({ ...f, id: nid(f.id), vol: nid(f.vol!) }));
  const clave = new Map(leidos.map(x => { const [f, ...r] = x.key.split('|'); return [x.m, [nid(f), ...r].join('|')]; }));

  // strings: la etiqueta «2.1» es MPPT 2, string 1. Solo si todos los módulos traen una legible.
  const etq = new Map<string, string[]>();
  for (const { m } of leidos) if (m.str) etq.set(m.str, [...(etq.get(m.str) ?? []), clave.get(m)!]);
  const conStrings = leidos.every(x => x.m.str) && etq.size > 0;
  if (conStrings) {
    const strings: StringCfg[] = [...etq].sort((a, b) => a[0].localeCompare(b[0], 'es', { numeric: true })).map(([n, mods]) => ({ id: uid(), nombre: `STR ${n}`, mppt: Math.min(project.elec.nMppt, Math.max(1, parseInt(n))) - 1, mods }));
    project.elec = { ...project.elec, modo: 'manual', strings };
    origen['elec.strings'] = 'plano';
  } else notas.push('No pude leer a qué string pertenece cada módulo: quedaron asignados en automático.');

  // origen de cada dato y supuestos por confirmar
  project.volumes.forEach((v, k) => {
    for (const c of ['ancho', 'fondo', 'x', 'y']) origen[`${v.id}.${c}`] = 'supuesto';
    origen[`${v.id}.pisos`] = origen[`${v.id}.altoPiso`] = o.oAltura;
    const a = aguas[k].a;
    origen[`${v.id}.techo`] = a.montaje === 'inclinada' ? 'plano' : 'supuesto'; origen[`${v.id}.rot`] = a.oAzim; origen[`${v.id}.pendiente`] = a.oTilt;
  });
  const vs = project.volumes, alto = (o.pisos * o.altoPiso).toFixed(2).replace('.', ',');
  if (o.oAltura === 'supuesto') pendientes.push({ id: 'altura', texto: `Altura de la casa: ${alto} m (${o.pisos} piso${o.pisos > 1 ? 's' : ''}), estándar supuesta`, claves: vs.flatMap(v => [`${v.id}.pisos`, `${v.id}.altoPiso`]), sel: { kind: 'vol', id: vs[0].id }, paso: 'casa' });
  // de qué conjunto salió cada campo
  const conjuntoDe = new Map<string, number>();
  cs.forEach((c, i) => c.modulos.forEach(m => conjuntoDe.set(clave.get(m)!.split('|')[0], i)));
  project.fields.forEach(f => {
    const a = o.ajustes[conjuntoDe.get(f.id)!];
    for (const c of ['x', 'y', 'mods', 'orient']) origen[`${f.id}.${c}`] = 'plano';
    origen[`${f.id}.tilt`] = a.oTilt; origen[`${f.id}.azim`] = a.oAzim; origen[`${f.id}.altura`] = 'supuesto'; origen[`${f.id}.montaje`] = d.bases && a.montaje === 'inclinada' ? 'plano' : 'supuesto';
  });
  o.ajustes.forEach((a, i) => {
    const fs = project.fields.filter(f => conjuntoDe.get(f.id) === i), v = fs[0].vol!, sel = a.montaje === 'coplanar' ? { kind: 'vol' as const, id: v } : { kind: 'field' as const, id: fs[0].id }, paso = a.montaje === 'coplanar' ? 'casa' as const : 'paneles' as const;
    const nf = fs.map(f => f.nombre.replace('Fila ', '')), quien = cs.length > 1 ? ` (${nf.length > 1 ? `filas ${nf[0]} a ${nf[nf.length - 1]}` : `fila ${nf[0]}`})` : '';
    const ks = (c: string, cv: string) => [...fs.map(f => `${f.id}.${c}`), ...(a.montaje === 'coplanar' ? [`${v}.${cv}`] : [])];
    if (a.oAzim === 'supuesto') pendientes.push({ id: `azim${i}`, texto: `Hacia dónde miran: ${Math.round(a.azim)}°${quien}`, claves: ks('azim', 'rot'), sel, paso });
    if (a.oTilt === 'supuesto') pendientes.push({ id: `tilt${i}`, texto: `Inclinación: ${String(a.tilt).replace('.', ',')}°, el plano no la indica${quien}`, claves: ks('tilt', 'pendiente'), sel, paso });
    const rg = a.montaje === 'inclinada' ? (fs[0].orient === 'V' ? d.rangoVertical : d.rangoHorizontal) : null;
    if (rg && a.oTilt === 'calculado' && (a.tilt <= rg[0] + 0.5 || a.tilt >= rg[1] - 0.5)) pendientes.push({ id: `base${i}`, texto: `Inclinación: el dibujo da ${String(a.tilt).replace('.', ',')}° y la nota del plano dice bases de ${rg[0]}–${rg[1]}°${quien}`, claves: ks('tilt', 'pendiente'), sel, paso });
  });
  pendientes.push({ id: 'techo', texto: vs.length > 1 ? `Contorno de los techos: el plano no los trae, puse ${vs.length} provisionales que cubren los paneles y pueden darse sombra entre sí` : 'Contorno del techo: el plano no lo trae, puse uno provisional que cubre los paneles', claves: vs.flatMap(v => [`${v.id}.ancho`, `${v.id}.fondo`]), sel: { kind: 'vol', id: vs[0].id }, paso: 'casa' });
  origen['modulo'] = o.oPanel; origen['elec.invModelo'] = o.inversor ? o.oInversor : 'supuesto'; origen['site'] = o.oSite;
  if (o.oPanel !== 'usuario') pendientes.push({ id: 'panel', texto: `Panel: ${o.panel.nombre} (${o.panel.parte})`, claves: ['modulo'], paso: 'electrico' });
  if (!o.inversor || o.oInversor !== 'usuario') pendientes.push({ id: 'inversor', texto: o.inversor ? `Inversor: ${o.inversor.modelo}` : 'Inversor: no lo reconocí en el plano, quedó el estándar', claves: ['elec.invModelo'], paso: 'electrico' });
  if (o.oSite === 'supuesto') pendientes.push({ id: 'sitio', texto: `Ubicación: ${o.site.nombre || `${o.site.lat}, ${o.site.lon}`}`, claves: ['site'], paso: 'sitio' });
  if (o.norteSupuesto) notas.push('No reconocí el norte en el plano: se usó el que indicaste.');
  pendientes.push({ id: 'sombras', texto: 'Faltan los objetos que dan sombra: márcalos sobre la foto', claves: ['obstacles'], paso: 'objetos' });
  if (Math.max(...o.ajustes.map(a => a.tilt)) > TILT_MAX) notas.push(`Hay inclinaciones sobre ${TILT_MAX}°.`);
  const grupos = cs.map((_, i) => project.fields.filter(f => conjuntoDe.get(f.id) === i).map(f => f.id));
  project.plano = { origen, pendientes, notas, grupos, ...(o.foto ? { foto: o.foto } : {}) };

  const { lay, fieldInfo } = buildLayout(project), pos = new Map(lay.modules.map(m => {
    const t = lay.tables[m.table], q = [0, 2].map(k => t.P[k] + t.u[k] * (m.a0 + m.mw / 2) + t.v[k] * (m.b0 + m.ml / 2)); return [m.key, [q[0], -q[1]] as P2];
  }));
  const error = Math.max(0, ...leidos.map(({ m }) => { const q = pos.get(clave.get(m)!); return q ? Math.hypot(q[0] - m.c[0], q[1] - m.c[1]) : 0; }));
  return { project, bloqueados: fieldInfo.reduce((s, f) => s + f.bloqueados.length, 0), error };
}

/** Diferencias entre el dibujo y lo escrito en el plano: se muestran ambos números, no se elige en silencio. */
export function controles(pl: Planta, d: DatosPlano, panel: PanelCat | null): string[] {
  const n = pl.conjuntos.reduce((s, c) => s + c.modulos.length, 0), out: string[] = [], es = (v: number, k = 2) => v.toFixed(k).replace('.', ',');
  if (d.cantidad != null && d.cantidad !== n) out.push(`El dibujo tiene ${n} módulos y el plano dice ${d.cantidad}.`);
  if (panel && d.kwp != null && Math.abs(n * panel.pmax / 1000 - d.kwp) > 0.01 * d.kwp) out.push(`${n} × ${panel.pmax} W son ${es(n * panel.pmax / 1000)} kWp y el plano dice ${es(d.kwp)} kWp.`);
  if (panel && d.pmax != null && d.pmax !== panel.pmax) out.push(`El panel elegido es de ${panel.pmax} W y el plano dice ${d.pmax} W.`);
  const ns = new Set(pl.conjuntos.flatMap(c => c.modulos.map(m => m.str)));
  if (d.strings != null && !ns.has(null) && ns.size !== d.strings) out.push(`Reconocí ${ns.size} strings en el dibujo y el plano dice ${d.strings}.`);
  const esc = pl.conjuntos.map(c => c.pxm), dif = Math.max(...esc) / Math.min(...esc) - 1;
  if (dif > 0.02) out.push(`Los grupos de módulos están dibujados a escalas distintas (${es(100 * dif, 1)} %): las distancias entre ellos pueden tener ese error.`);
  return out;
}
