// Conclusión del informe, en dos pasos: primero, sin agregar optimizadores, ¿conviene sacar el panel más sombreado? Después,
// sobre la configuración que queda, ¿conviene algún optimizador? Solo compara escenarios ya calculados; no hay números propios
// salvo los umbrales.
import type { EscenariosInforme } from '../engine/escenarios';
import { num, pct } from './fmt';

/** sacar: conviene sacar un panel (y, si `conOptimizador`, además optimizadores) · optimizador: solo optimizadores */
export type Nivel = 'bien' | 'optimizador' | 'sacar' | 'evaluar';
export interface FilaDecision { nombre: string; ac: number | null; dif: number | null; nota: string; tipo: 'ref' | 'actual' | 'mejor' | 'otra' }
export interface Decision {
  nivel: Nivel;
  /** el segundo paso recomienda optimizadores (con nivel «sacar», después de sacar el panel) */
  conOptimizador: boolean;
  titulo: string; motivo: string;
  /** mejor cambio posible (kWh/año AC, 0 si ninguno mejora) y qué es */
  mejora: number; mejoraNombre: string;
  acActual: number; perdida: number;
  filas: FilaDecision[];
  /** explicación paso a paso y qué hacer */
  puntos: string[];
}
export interface Economia { /** nombre del optimizador */ optimizador: string; /** CLP por equipo, sin instalación */ precio: number | null; /** CLP/kWh */ tarifa: number | null; /** por qué no es compatible con el panel, si no lo es */ motivos: string[]; /** compatible pero al límite */ limite: string[] }

/** Un panel que aporta menos que esta parte de lo que daría sin sombra casi no aporta (igual que «Con / sin un panel»). */
export const POCO_APORTE = 0.3;
const kwh = (x: number) => `${num(x)} kWh/año`, signo = (x: number) => `${x >= 0 ? '+' : ''}${num(x)}`;
const lista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : xs[0] ?? '');

export function decidir(q: EscenariosInforme, id: (i: number) => string, perd: number[], global: boolean, eco: Economia): Decision | null {
  const act = q.filas.find(f => f.tipo === 'actual'); if (!act || !(act.ac! > 0)) return null;
  const base = act.ac!, dif = (f?: { ac: number | null }) => (f?.ac == null ? null : f.ac - base);
  const sin = q.filas.filter(f => f.tipo === 'sin'), igual = (a: number[], b: number[]) => a.join() === b.join();

  // ---------- paso 1: sin agregar optimizadores ----------
  // panel que menos aporta: el que, al sacarlo, menos energía quita
  const peorSin = sin.filter(f => f.ac != null).sort((a, b) => b.ac! - a.ac!)[0], gSin = dif(peorSin), frac = gSin == null ? 1 : -gSin / q.refMod;
  const quitar = q.sacado != null ? sin.find(f => f.mods[0] === q.sacado && f.ac != null) : undefined;
  // el paso 2 parte de esta configuración
  const base2 = quitar ? quitar.ac! : base, dif2 = (f?: { ac: number | null }) => (f?.ac == null ? null : f.ac - base2);

  // ---------- paso 2: optimizadores sobre la configuración del paso 1 ----------
  const esOpt = (f: { tipo: string }) => f.tipo === 'opt' || f.tipo === 'todos';
  const rec = q.recomendados.length ? q.filas.find(f => esOpt(f) && igual(f.mods, q.recomendados)) : undefined, gRec = dif2(rec);
  const convieneOpt = !!rec && gRec != null && gRec / rec.mods.length >= q.umbral, sirveOpt = convieneOpt && !q.hipotetico;
  const nivel: Nivel = quitar ? 'sacar' : sirveOpt ? 'optimizador' : frac < POCO_APORTE ? 'evaluar' : 'bien';

  const nSin = peorSin ? id(peorSin.mods[0]) : '', nQuitar = quitar ? id(quitar.mods[0]) : '', nRec = rec ? lista(rec.mods.map(id)) : '';
  const panel = (n: number) => (n > 1 ? 'los paneles' : 'el panel'), enRec = rec ? `${panel(rec.mods.length)} ${nRec}` : '';
  const perdida = 1 - base / q.refAc;
  const titulo = nivel === 'sacar' ? (sirveOpt ? `Conviene sacar el panel ${nQuitar} y, después, poner un optimizador en ${enRec}.` : `Conviene sacar el panel ${nQuitar}.`)
    : nivel === 'optimizador' ? `Conviene dejar todos los paneles y poner un optimizador en ${enRec}.`
    : nivel === 'evaluar' ? `El panel ${nSin} casi no aporta: evalúa moverlo o sacarlo.`
    : convieneOpt ? 'Mantén todos los paneles, pero elige otro optimizador: el actual no es compatible.' : 'El sistema está bien así: no hace falta sacar paneles ni agregar optimizadores.';
  const motivo = nivel === 'sacar' ? `Sin él, el sistema genera ${kwh(dif(quitar)!)} más.${sirveOpt ? ` Ya sin ese panel, el optimizador recupera ${kwh(gRec!)} más.` : ''}`
    : nivel === 'optimizador' ? `${gSin != null ? `Sacar el ${nSin} ${gSin < 0 ? `quitaría ${kwh(-gSin)}` : `sumaría solo ${kwh(gSin)}`}; con todos los paneles, el` : 'El'} optimizador recupera ${kwh(gRec!)} (${pct(gRec! / base)} de la producción).`
    : nivel === 'evaluar' ? `Entrega ${pct(frac, 0)} de lo que daría un panel sin sombra: ${kwh(-gSin!)}.`
    : convieneOpt ? `Un optimizador compatible en ${enRec} recuperaría unos ${kwh(gRec!)}.${gSin != null && gSin < 0 ? ` Sacar el ${nSin} quitaría ${kwh(-gSin)}.` : ''}`
    : gSin != null ? `Hasta el panel que menos aporta (${nSin}) suma ${kwh(-gSin)} al sistema.` : 'Ningún cambio evaluado mejora la producción lo suficiente.';

  // ---------- tabla ----------
  const pre = quitar ? `Sin el panel ${nQuitar}, ` : '';
  const nombre = (f: (typeof q.filas)[number]): string => f.tipo === 'actual' ? 'Configuración actual' : f.tipo === 'sinopt' ? 'Sin los optimizadores actuales' : f.tipo === 'sin' ? `Sin el panel ${id(f.mods[0])}`
    : f.tipo === 'busqueda' ? (global ? 'Si el inversor no usa búsqueda global del MPPT' : 'Activando la búsqueda global del MPPT')
    : pre + (f.tipo === 'todos' ? `${pre ? 'o' : 'O'}ptimizador en todos los paneles` : f.mods.length > 6 ? `${pre ? 'o' : 'O'}ptimizador en ${f.mods.length} paneles` : `${pre ? 'o' : 'O'}ptimizador solo en ${lista(f.mods.map(id))}`);
  const ganan = [...(quitar ? [quitar] : []), ...(sirveOpt ? [rec!] : [])];
  const filas: FilaDecision[] = [
    { nombre: 'Sin ninguna sombra (referencia)', ac: q.refAc, dif: q.refAc - base, nota: '', tipo: 'ref' },
    ...q.filas.map((f): FilaDecision => ({ nombre: nombre(f), ac: f.ac, dif: f.tipo === 'actual' ? null : dif(f), tipo: f.tipo === 'actual' ? 'actual' : ganan.includes(f) ? 'mejor' : 'otra',
      nota: f.ac == null ? 'No se evalúa: el string queda bajo el voltaje mínimo del inversor' : esOpt(f) && q.hipotetico ? 'con un optimizador compatible' : '' })),
  ];

  // ---------- mejor cambio ----------
  // sin búsqueda global activada, activarla no necesita equipos: también es una mejora posible
  const cand = [...(q.hipotetico ? [] : q.filas.filter(esOpt)), ...sin, ...(global ? [] : q.filas.filter(f => f.tipo === 'busqueda'))].filter(f => (dif(f) ?? 0) > 0).sort((a, b) => b.ac! - a.ac!);
  const elegido = ganan.length ? ganan[ganan.length - 1] : cand[0], mejora = elegido ? dif(elegido)! : 0;

  // ---------- explicación ----------
  const puntos: string[] = [`La sombra quita ${pct(perdida)} de la energía del año: el sistema entrega ${kwh(base)} y sin sombra daría ${kwh(q.refAc)}.`];
  if (sin.length) puntos.push('Primero se evalúa sacar paneles, sin agregar optimizadores; después, los optimizadores sobre la configuración que queda.');
  for (const f of sin) puntos.push(f.ac == null ? `Panel ${id(f.mods[0])}: no se puede evaluar sacarlo, porque su string quedaría bajo el voltaje mínimo del inversor.`
    : `Panel ${id(f.mods[0])} (pierde ${pct(perd[f.mods[0]])} por sombra): ${f.ac < base ? `aun así aporta ${kwh(base - f.ac)} al sistema. Sacarlo baja la producción.` : `el sistema genera ${kwh(f.ac - base)} más sin él.`}`);
  const ya = quitar ? `Ya sin el panel ${nQuitar}, u` : 'U';
  if (rec && gRec != null) {
    if (q.hipotetico) puntos.push(`${ya}n optimizador compatible en ${nRec} recuperaría unos ${kwh(gRec)}, pero el ${eco.optimizador} no sirve con este panel: ${eco.motivos.join('; ')}.`);
    else if (!convieneOpt) puntos.push(`${quitar ? `Ya sin el panel ${nQuitar}, ningún` : 'Ningún'} optimizador recupera lo mínimo exigido (${kwh(q.umbral)} por equipo).`);
    else {
      puntos.push(`${quitar ? `Ya sin el panel ${nQuitar}, optimizador` : 'Optimizador'} en ${nRec}: recupera ${kwh(gRec)}${rec.mods.length > 1 ? `, ${num(gRec / rec.mods.length)} por equipo` : ''}.${pago(gRec, rec.mods.length, eco)}`);
      const todos = q.filas.find(f => f.tipo === 'todos'), d = dif2(todos);
      if (todos && todos !== rec && d != null) puntos.push(`Ponerlos en todos los paneles cambia la producción en ${signo(d)} kWh/año: ${d > gRec ? `solo ${kwh(d - gRec)} más que en los recomendados` : 'menos que ponerlos solo donde hay sombra, porque cada equipo también consume algo de energía'}.`);
      puntos.push('Antes de comprar, confirma en el manual del inversor que admite optimizadores solo en algunos paneles.' + (todos && todos !== rec && eco.optimizador.startsWith('Huawei') ? ' Con Huawei, el apagado rápido solo funciona si todos los paneles llevan optimizador.' : ''));
    }
  } else puntos.push(`${quitar ? `Ya sin el panel ${nQuitar}, ningún` : 'Ningún'} optimizador recupera lo mínimo exigido (${kwh(q.umbral)} por equipo).`);
  if (!q.hipotetico && eco.limite.length && rec) puntos.push(`${eco.optimizador}: ${eco.limite.join('; ')}.`);
  const b = dif(q.filas.find(f => f.tipo === 'busqueda'));
  if (b != null && Math.abs(b) >= 1) puntos.push(global
    ? `Revisa que el inversor tenga activada la búsqueda global del MPPT: el cálculo la supone activa y, sin ella, la producción cambiaría en unos ${signo(b)} kWh/año.`
    : `Activa la búsqueda global del MPPT en el inversor: no necesita equipos y cambia la producción en unos ${signo(b)} kWh/año.`);
  return { nivel, conOptimizador: sirveOpt, titulo, motivo, mejora, mejoraNombre: elegido ? nombre(elegido) : 'Ningún cambio evaluado la mejora', acActual: base, perdida, filas, puntos };
}
/** Años para recuperar el costo del equipo; solo si hay precio y tarifa. */
function pago(gan: number, n: number, e: Economia): string {
  if (!(e.precio && e.precio > 0)) return '';
  const costo = e.precio * n, c = ` Costo de equipos: $${num(costo)}, sin instalación`;
  return e.tarifa && e.tarifa > 0 ? `${c}; con una tarifa de $${num(e.tarifa)} por kWh se paga en unos ${num(costo / (gan * e.tarifa), 1)} años.` : `${c}.`;
}
