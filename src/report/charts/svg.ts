// Utilidades para armar SVG como texto. Unidad de dibujo: 1 = 1 punto tipográfico en el PDF.
export const C = { oscuro: '#082537', azul: '#072F48', am: '#FAB704', am2: '#F5CC5A', gris: '#698090', blanco: '#FFFFFF', linea: '#D9DFE4', sombra: '#BFC9D0', fondo: '#F3F5F7' };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r = (x: number) => +x.toFixed(2);
interface TOpt { size?: number; fill?: string; anchor?: 'start' | 'middle' | 'end'; bold?: boolean; rot?: number }
export const text = (x: number, y: number, s: string, o: TOpt = {}) =>
  `<text x="${r(x)}" y="${r(y)}" font-family="Poppins" font-size="${r(o.size ?? 7)}" font-weight="${o.bold ? 'bold' : 'normal'}" fill="${o.fill ?? C.gris}" text-anchor="${o.anchor ?? 'start'}"${o.rot ? ` transform="rotate(${r(o.rot)} ${r(x)} ${r(y)})"` : ''}>${esc(s)}</text>`;
export const line = (x1: number, y1: number, x2: number, y2: number, stroke = C.linea, w = 0.5, dash = '') =>
  `<line x1="${r(x1)}" y1="${r(y1)}" x2="${r(x2)}" y2="${r(y2)}" stroke="${stroke}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
export const rect = (x: number, y: number, w: number, h: number, fill: string, stroke = '', sw = 0.4) =>
  `<rect x="${r(x)}" y="${r(y)}" width="${r(Math.max(0, w))}" height="${r(Math.max(0, h))}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}"` : ''}/>`;
export const path = (pts: [number, number][], o: { stroke?: string; w?: number; fill?: string; close?: boolean; dash?: string } = {}) =>
  pts.length < 2 ? '' : `<path d="M${pts.map(p => `${r(p[0])} ${r(p[1])}`).join('L')}${o.close ? 'Z' : ''}" fill="${o.fill ?? 'none'}" stroke="${o.stroke ?? 'none'}" stroke-width="${o.w ?? 1}"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}/>`;
export const svg = (w: number, h: number, body: string[]) => `<svg xmlns="http://www.w3.org/2000/svg" width="${r(w)}" height="${r(h)}" viewBox="0 0 ${r(w)} ${r(h)}">${body.join('')}</svg>`;

/** Marcas de eje redondas desde 0 que cubren max. */
export function ticks(max: number, n = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const e = 10 ** Math.floor(Math.log10(max / n)), paso = [1, 2, 2.5, 5, 10].map(k => k * e).find(s => max / s <= n) ?? 10 * e, out = [0];
  while (out[out.length - 1] < max - 1e-9) out.push(+(out.length * paso).toPrecision(8));
  return out;
}
/** Leyenda en fila: cuadro o línea de color y texto oscuro. Devuelve el SVG. */
export function leyenda(x: number, y: number, items: { t: string; color: string; linea?: boolean }[], size = 7) {
  let cx = x;
  return items.map(i => {
    const s = (i.linea ? line(cx, y - size * 0.35, cx + 10, y - size * 0.35, i.color, 1.6) : rect(cx, y - size * 0.8, size, size, i.color)) + text(cx + (i.linea ? 13 : size + 3), y, i.t, { size, fill: C.azul });
    cx += i.t.length * size * 0.56 + (i.linea ? 25 : size + 15);
    return s;
  }).join('');
}
