// Conclusión del informe: ¿el string está bien así, conviene un optimizador o conviene sacar un panel? Solo compara
// escenarios ya calculados; no hay números propios salvo los umbrales de abajo.
import type { EscenariosInforme } from '../engine/escenarios';
import { num, pct } from './fmt';

export type Nivel = 'bien' | 'optimizador' | 'sacar' | 'evaluar';
export interface FilaDecision { nombre: string; ac: number | null; dif: number | null; nota: string; tipo: 'ref' | 'actual' | 'mejor' | 'otra' }
export interface Decision {
  nivel: Nivel;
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
  // panel que menos aporta: el que, al sacarlo, menos energía quita
  const peorSin = sin.filter(f => f.ac != null).sort((a, b) => b.ac! - a.ac!)[0], gSin = dif(peorSin), frac = gSin == null ? 1 : -gSin / q.refMod;
  const rec = q.recomendados.length ? q.filas.find(f => (f.tipo === 'opt' || f.tipo === 'todos') && igual(f.mods, q.recomendados)) : undefined, gRec = dif(rec);
  const convieneOpt = !!rec && gRec != null && gRec / rec.mods.length >= q.umbral, sirveOpt = convieneOpt && !q.hipotetico;
  const mejoraSacar = gSin != null && gSin > 0.005 * q.refMod;
  const nivel: Nivel = mejoraSacar && !(sirveOpt && gRec! > gSin) ? 'sacar' : sirveOpt ? 'optimizador' : frac < POCO_APORTE ? 'evaluar' : 'bien';

  const nSin = peorSin ? id(peorSin.mods[0]) : '', nRec = rec ? lista(rec.mods.map(id)) : '', panel = (n: number) => (n > 1 ? 'los paneles' : 'el panel');
  const perdida = 1 - base / q.refAc;
  const titulo = nivel === 'sacar' ? `Conviene sacar el panel ${nSin}.` : nivel === 'optimizador' ? `Conviene un optimizador en ${panel(rec!.mods.length)} ${nRec}.`
    : nivel === 'evaluar' ? `El panel ${nSin} casi no aporta: evalúa moverlo o sacarlo.` : convieneOpt ? 'Mantén todos los paneles, pero elige otro optimizador: el actual no es compatible.' : 'El sistema está bien así: no hace falta sacar paneles ni agregar optimizadores.';
  const motivo = nivel === 'sacar' ? `Sin él, el sistema genera ${kwh(gSin!)} más.`
    : nivel === 'optimizador' ? `Recupera ${kwh(gRec!)} (${pct(gRec! / base)} de la producción).${gSin != null ? ` Sacar el ${nSin}, en cambio, ${gSin < 0 ? `quitaría ${kwh(-gSin)}` : `sumaría solo ${kwh(gSin)}`}.` : ''}`
    : nivel === 'evaluar' ? `Entrega ${pct(frac, 0)} de lo que daría un panel sin sombra: ${kwh(-gSin!)}.`
    : convieneOpt ? `Un optimizador compatible en ${panel(rec!.mods.length)} ${nRec} recuperaría unos ${kwh(gRec!)}.${gSin != null && gSin < 0 ? ` Sacar el ${nSin} quitaría ${kwh(-gSin)}.` : ''}`
    : gSin != null ? `Hasta el panel que menos aporta (${nSin}) suma ${kwh(-gSin)} al sistema.` : 'Ningún cambio evaluado mejora la producción lo suficiente.';

  // ---------- tabla ----------
  const nombre = (f: (typeof q.filas)[number]): string => f.tipo === 'actual' ? 'Configuración actual' : f.tipo === 'sinopt' ? 'Sin los optimizadores actuales' : f.tipo === 'sin' ? `Sin el panel ${id(f.mods[0])}`
    : f.tipo === 'todos' ? 'Optimizador en todos los paneles' : f.tipo === 'busqueda' ? (global ? 'Si el inversor no usa búsqueda global del MPPT' : 'Activando la búsqueda global del MPPT') : f.mods.length > 6 ? `Optimizador en ${f.mods.length} paneles` : `Optimizador solo en ${lista(f.mods.map(id))}`;
  const gana = nivel === 'sacar' ? peorSin : nivel === 'optimizador' ? rec : undefined;
  const filas: FilaDecision[] = [
    { nombre: 'Sin ninguna sombra (referencia)', ac: q.refAc, dif: q.refAc - base, nota: '', tipo: 'ref' },
    ...q.filas.map((f): FilaDecision => ({ nombre: nombre(f), ac: f.ac, dif: f.tipo === 'actual' ? null : dif(f), tipo: f.tipo === 'actual' ? 'actual' : f === gana ? 'mejor' : 'otra',
      nota: f.ac == null ? 'No se evalúa: el string queda bajo el voltaje mínimo del inversor' : (f.tipo === 'opt' || f.tipo === 'todos') && q.hipotetico ? 'con un optimizador compatible' : '' })),
  ];

  // ---------- mejor cambio ----------
  // sin búsqueda global activada, activarla no necesita equipos: también es una mejora posible
  const cand = [...(q.hipotetico ? [] : q.filas.filter(f => f.tipo === 'opt' || f.tipo === 'todos')), ...sin, ...(global ? [] : q.filas.filter(f => f.tipo === 'busqueda'))].filter(f => (dif(f) ?? 0) > 0).sort((a, b) => b.ac! - a.ac!);
  const elegido = gana ?? cand[0], mejora = elegido ? dif(elegido)! : 0;

  // ---------- explicación ----------
  const puntos: string[] = [`La sombra quita ${pct(perdida)} de la energía del año: el sistema entrega ${kwh(base)} y sin sombra daría ${kwh(q.refAc)}.`];
  for (const f of sin) puntos.push(f.ac == null ? `Panel ${id(f.mods[0])}: no se puede evaluar sacarlo, porque su string quedaría bajo el voltaje mínimo del inversor.`
    : `Panel ${id(f.mods[0])} (pierde ${pct(perd[f.mods[0]])} por sombra): ${f.ac < base ? `aun así aporta ${kwh(base - f.ac)} al sistema. Sacarlo baja la producción.` : `el sistema genera ${kwh(f.ac - base)} más sin él.`}`);
  if (rec && gRec != null) {
    if (q.hipotetico) puntos.push(`Un optimizador compatible en ${nRec} recuperaría unos ${kwh(gRec)}, pero el ${eco.optimizador} no sirve con este panel: ${eco.motivos.join('; ')}.`);
    else {
      puntos.push(`Optimizador en ${nRec}: recupera ${kwh(gRec)}${rec.mods.length > 1 ? `, ${num(gRec / rec.mods.length)} por equipo` : ''}.${pago(gRec, rec.mods.length, eco)}`);
      const todos = q.filas.find(f => f.tipo === 'todos'), d = dif(todos);
      if (todos && todos !== rec && d != null) puntos.push(`Ponerlos en todos los paneles cambia la producción en ${signo(d)} kWh/año: ${d > gRec ? `solo ${kwh(d - gRec)} más que en los recomendados` : 'menos que ponerlos solo donde hay sombra, porque cada equipo también consume algo de energía'}.`);
      puntos.push('Antes de comprar, confirma en el manual del inversor que admite optimizadores solo en algunos paneles.' + (todos && todos !== rec && eco.optimizador.startsWith('Huawei') ? ' Con Huawei, el apagado rápido solo funciona si todos los paneles llevan optimizador.' : ''));
    }
  } else puntos.push(`Ningún optimizador recupera lo mínimo exigido (${kwh(q.umbral)} por equipo).`);
  if (!q.hipotetico && eco.limite.length && rec) puntos.push(`${eco.optimizador}: ${eco.limite.join('; ')}.`);
  const b = dif(q.filas.find(f => f.tipo === 'busqueda'));
  if (b != null && Math.abs(b) >= 1) puntos.push(global
    ? `Revisa que el inversor tenga activada la búsqueda global del MPPT: el cálculo la supone activa y, sin ella, la producción cambiaría en unos ${signo(b)} kWh/año.`
    : `Activa la búsqueda global del MPPT en el inversor: no necesita equipos y cambia la producción en unos ${signo(b)} kWh/año.`);
  return { nivel, titulo, motivo, mejora, mejoraNombre: elegido ? nombre(elegido) : 'Ningún cambio evaluado la mejora', acActual: base, perdida, filas, puntos };
}
/** Años para recuperar el costo del equipo; solo si hay precio y tarifa. */
function pago(gan: number, n: number, e: Economia): string {
  if (!(e.precio && e.precio > 0)) return '';
  const costo = e.precio * n, c = ` Costo de equipos: $${num(costo)}, sin instalación`;
  return e.tarifa && e.tarifa > 0 ? `${c}; con una tarifa de $${num(e.tarifa)} por kWh se paga en unos ${num(costo / (gan * e.tarifa), 1)} años.` : `${c}.`;
}
