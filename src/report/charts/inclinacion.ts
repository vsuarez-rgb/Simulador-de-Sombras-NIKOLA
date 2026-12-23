// Curva de irradiación anual según la inclinación, con la elegida y la óptima marcadas.
import { num } from '../fmt';
import { C, line, path, svg, text } from './svg';

export function inclinacionSvg(curva: number[], elegida: number, optima: number, w = 510): string {
  const L = 40, R = 14, T = 24, h = 92, pw = w - L - R, max = Math.max(...curva), pc = curva.map(v => (100 * v) / max), lo = Math.floor((Math.min(...pc) - 1) / 5) * 5;
  const X = (t: number) => L + (pw * t) / (curva.length - 1), Y = (p: number) => T + h - (h * (p - lo)) / (100 - lo), out: string[] = [text(L, 9, 'Irradiación anual en el plano (% de la óptima)', { bold: true, fill: C.azul })];
  for (const p of [lo, (lo + 100) / 2, 100]) out.push(line(L, Y(p), L + pw, Y(p)), text(L - 5, Y(p) + 2.5, num(p, p % 1 ? 1 : 0), { anchor: 'end' }));
  for (let t = 0; t < curva.length; t += 10) out.push(text(X(t), T + h + 11, `${t}°`, { anchor: 'middle' }));
  out.push(path(pc.map((p, t) => [X(t), Y(p)]), { stroke: C.azul, w: 1.6 }));
  const t = Math.min(curva.length - 1, Math.max(0, elegida)), t0 = Math.floor(t), v = pc[t0] + (t - t0) * ((pc[t0 + 1] ?? pc[t0]) - pc[t0]);
  const punto = (x: number, y: number, c: string) => `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="4" fill="${c}" stroke="#FFFFFF" stroke-width="1"/>`;
  // las dos etiquetas van bajo la curva y a distinta altura para que no se pisen
  out.push(punto(X(optima), Y(100), C.azul), text(X(optima), Y(100) + 14, `Óptima ${optima}°`, { anchor: 'middle', fill: C.azul, bold: true }));
  if (Math.abs(elegida - optima) >= 0.5) out.push(punto(X(t), Y(v), C.am), text(X(t) + (t < 5 ? 7 : 0), Y(v) + 26, `Elegida ${num(elegida, elegida % 1 ? 1 : 0)}° · ${num(v, 1)} %`, { anchor: t < 5 ? 'start' : t > 50 ? 'end' : 'middle', fill: C.oscuro, bold: true }));
  return svg(w, T + h + 15, out);
}
