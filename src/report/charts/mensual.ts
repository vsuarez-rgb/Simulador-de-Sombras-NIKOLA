// Gráficos por mes: producción con PR y pérdida por sombra apilada.
import { MESES, num } from '../fmt';
import type { PerdMes, Serie } from '../types';
import { C, leyenda, line, path, rect, svg, text, ticks } from './svg';

/** Barras de energía y, arriba, la línea del PR sobre el mismo eje de meses (dos paneles: cada medida con su propia escala). */
export function produccionSvg(Esm: Serie, PR: Serie, w = 510): string {
  const L = 40, R = 10, pw = w - L - R, bw = pw / 12, X = (i: number) => L + bw * (i + 0.5), out: string[] = [];
  // panel PR
  const t1 = 22, h1 = 52, pr = PR.mes.map(x => 100 * x), lo = Math.max(0, Math.floor((Math.min(...pr) - 2) / 5) * 5), hi = Math.ceil((Math.max(...pr) + 2) / 5) * 5;
  const Yp = (v: number) => t1 + h1 - (h1 * (v - lo)) / (hi - lo || 1);
  out.push(text(L, 9, 'PR (%)', { bold: true, fill: C.azul }));
  for (const v of [lo, (lo + hi) / 2, hi]) out.push(line(L, Yp(v), L + pw, Yp(v)), text(L - 5, Yp(v) + 2.5, num(v, v % 1 ? 1 : 0), { anchor: 'end' }));
  out.push(path(pr.map((v, i) => [X(i), Yp(v)]), { stroke: C.azul, w: 1.6 }));
  pr.forEach((v, i) => out.push(`<circle cx="${X(i).toFixed(2)}" cy="${Yp(v).toFixed(2)}" r="2.6" fill="${C.azul}" stroke="#FFFFFF" stroke-width="0.8"/>`, text(X(i), Yp(v) - 5, num(v, 1), { anchor: 'middle', fill: C.azul, size: 6.5 })));
  // panel energía
  const t2 = t1 + h1 + 30, h2 = 100, tk = ticks(Math.max(...Esm.mes)), top = tk[tk.length - 1], Y = (v: number) => t2 + h2 - (h2 * v) / top;
  out.push(text(L, t2 - 12, 'Esm (kWh/kWp)', { bold: true, fill: C.azul }));
  for (const v of tk) out.push(line(L, Y(v), L + pw, Y(v)), text(L - 5, Y(v) + 2.5, num(v, v % 1 ? 1 : 0), { anchor: 'end' }));
  Esm.mes.forEach((v, i) => out.push(rect(X(i) - bw * 0.31, Y(v), bw * 0.62, t2 + h2 - Y(v), C.am), text(X(i), Y(v) - 3, num(v), { anchor: 'middle', fill: C.azul, size: 6.5 }), text(X(i), t2 + h2 + 10, MESES[i], { anchor: 'middle' })));
  return svg(w, t2 + h2 + 14, out);
}

export const SERIES_PERD: { k: keyof PerdMes; t: string; color: string }[] = [
  { k: 'irr', t: 'Irradiancia bloqueada', color: C.gris }, { k: 'mod', t: 'Eléctrica en el módulo (bypass)', color: C.am2 },
  { k: 'str', t: 'Mismatch string / MPPT', color: C.azul }, { k: 'win', t: 'Ventana MPPT', color: C.am },
];
/** Pérdida por sombra de cada mes (% de la energía sin sombra de ese mes), apilada por causa. */
export function perdidaMensualSvg(m: PerdMes[], w = 510): string {
  const L = 40, R = 10, T = 24, h = 125, pw = w - L - R, bw = pw / 12, X = (i: number) => L + bw * (i + 0.5);
  const tot = m.map(x => SERIES_PERD.reduce((s, q) => s + Math.max(0, x[q.k]) * 100, 0)), tk = ticks(Math.max(0.5, ...tot)), top = tk[tk.length - 1];
  const Y = (v: number) => T + h - (h * v) / top, out = [leyenda(L, 8, SERIES_PERD)];
  for (const v of tk) out.push(line(L, Y(v), L + pw, Y(v)), text(L - 5, Y(v) + 2.5, `${num(v, tk[1] % 1 ? 1 : 0)} %`, { anchor: 'end' }));
  m.forEach((x, i) => {
    let a = 0;
    for (const s of SERIES_PERD) { const v = Math.max(0, x[s.k]) * 100, y1 = Y(a), y0 = Y(a + v); if (y1 - y0 > 0.05) out.push(rect(X(i) - bw * 0.31, y0, bw * 0.62, y1 - y0, s.color, '#FFFFFF', 0.5)); a += v; }
    out.push(text(X(i), Y(a) - 3.5, num(tot[i], 1), { anchor: 'middle', fill: C.azul, size: 6.5 }), text(X(i), T + h + 10, MESES[i], { anchor: 'middle' }));
  });
  return svg(w, T + h + 14, out);
}
