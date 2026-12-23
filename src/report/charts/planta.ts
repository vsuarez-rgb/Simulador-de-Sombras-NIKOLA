// Planta del modelo con norte arriba y escala: plano de localización y mapa de pérdida por módulo.
import { num } from '../fmt';
import type { P2, Planta } from '../types';
import { C, line, path, rect, svg, text } from './svg';

/** Encuadre: metros (E0, N1 = esquina superior izquierda) → puntos. */
export interface Vista { w: number; h: number; E0: number; N1: number; k: number }
export function encuadre(pts: P2[], w: number, hMax: number, margen: number, hMin = 120): Vista {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = Math.min(...xs) - margen, x1 = Math.max(...xs) + margen, y0 = Math.min(...ys) - margen, y1 = Math.max(...ys) + margen;
  const k = Math.min(w / (x1 - x0), hMax / (y1 - y0)), h = Math.min(hMax, Math.max(hMin, (y1 - y0) * k));
  return { w, h, k, E0: (x0 + x1) / 2 - w / k / 2, N1: (y0 + y1) / 2 + h / k / 2 };
}
export const vistaGeneral = (p: Planta, w = 510, h = 330) => encuadre([...p.modulos.flatMap(m => m.pts), ...p.volumenes.flatMap(v => v.alero), ...p.objetos.flatMap(o => o.pts)], w, h, 1.5);
export const vistaCampo = (p: Planta, campo: number, w = 510, h = 300) => encuadre(p.modulos.filter(m => m.campo === campo).flatMap(m => m.pts), w, h, 0.8);
/** Todos los módulos de la planta en una sola vista. */
export const vistaModulos = (p: Planta, w = 510, h = 420) => encuadre(p.modulos.flatMap(m => m.pts), w, h, 0.8);
const proj = (v: Vista) => (p: P2): [number, number] => [(p[0] - v.E0) * v.k, (v.N1 - p[1]) * v.k];
const centro = (pts: [number, number][]): [number, number] => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

/** Norte y barra de escala sobre un fondo blanco, en las esquinas inferiores. */
function marco(v: Vista): string {
  const m = [0.5, 1, 2, 5, 10, 20, 50, 100, 200].filter(x => x * v.k <= v.w / 4).pop() ?? 0.5, L = m * v.k, y = v.h - 8, nx = v.w - 14, ny = v.h - 12;
  return rect(4, v.h - 24, L + 12, 20, C.blanco) + line(10, y, 10 + L, y, C.oscuro, 1.4) + line(10, y - 3, 10, y + 1, C.oscuro, 1) + line(10 + L, y - 3, 10 + L, y + 1, C.oscuro, 1) + text(10 + L / 2, y - 4, `${num(m, m < 1 ? 1 : 0)} m`, { anchor: 'middle', size: 6.5, fill: C.oscuro })
    + rect(v.w - 24, v.h - 36, 20, 32, C.blanco) + path([[nx, ny - 13], [nx - 5, ny + 2], [nx, ny - 2], [nx + 5, ny + 2]], { fill: C.oscuro, close: true }) + text(nx, ny - 16, 'N', { anchor: 'middle', size: 7, bold: true, fill: C.oscuro });
}

export function plantaSvg(p: Planta, v: Vista, campos: string[]): string {
  const P = proj(v), out = [rect(0, 0, v.w, v.h, C.fondo)], lbl: string[] = [];
  for (const b of p.volumenes) {
    out.push(path(b.alero.map(P), { fill: '#E3E8EC', stroke: C.gris, w: 0.6, close: true }), path(b.muros.map(P), { stroke: C.gris, w: 0.4, close: true, dash: '2 2' }));
    if (b.cumbrera) out.push(path(b.cumbrera.map(P), { stroke: C.gris, w: 0.8 }));
    const q = b.muros.map(P); lbl.push(text(Math.min(...q.map(a => a[0])) + 4, Math.max(...q.map(a => a[1])) - 5, b.nombre, { size: 6.5, fill: C.azul }));
  }
  for (const m of p.modulos) out.push(path(m.pts.map(P), { fill: C.azul, stroke: C.blanco, w: 0.5, close: true }));
  for (const c of p.cables) out.push(path(c.map(P), { stroke: C.oscuro, w: 0.6 }));
  for (const o of p.objetos) {
    const q = o.pts.map(P), c = centro(q), top = Math.min(...q.map(a => a[1])), bot = Math.max(...q.map(a => a[1]));
    out.push(path(q, { fill: C.sombra, stroke: C.gris, w: 0.6, close: true }));
    const ancho = o.nombre.length * 3.4, cabe = Math.max(...q.map(a => a[0])) - Math.min(...q.map(a => a[0])) > ancho;
    // los objetos chicos (chimenea, poste) llevan el nombre al costado para no taparse con los módulos
    const der = Math.max(...q.map(a => a[0])); if (!cabe && der - Math.min(...q.map(a => a[0])) < 16 && der + ancho < v.w) { lbl.push(text(der + 3, c[1] + 2, o.nombre, { size: 6, fill: C.oscuro })); continue; }
    lbl.push(text(Math.min(v.w - ancho / 2 - 2, Math.max(ancho / 2 + 2, c[0])), cabe ? c[1] + 2 : top > 12 ? top - 3 : bot + 8, o.nombre, { anchor: 'middle', size: 6, fill: C.oscuro }));
  }
  // nombre de cada campo sobre sus módulos
  campos.forEach((n, fi) => {
    const ms = p.modulos.filter(m => m.campo === fi); if (!ms.length) return;
    const q = ms.flatMap(m => m.pts.map(P)), c = centro(q), a = n.length * 4 + 8;
    lbl.push(rect(c[0] - a / 2, c[1] - 6, a, 11, C.am), text(c[0], c[1] + 2, n, { anchor: 'middle', size: 6.5, bold: true, fill: C.oscuro }));
  });
  return svg(v.w, v.h, [...out, ...lbl, marco(v)]);
}

// ---------- mapa de pérdida ----------
// Rampa de una sola dirección: amarillo (sol) → azul oscuro (sombra), siempre más oscuro a mayor pérdida.
const RAMPA = [[0xF5, 0xCC, 0x5A], [0x69, 0x80, 0x90], [0x08, 0x25, 0x37]];
export function colorPerdida(f: number, max: number): string {
  const t = Math.max(0, Math.min(1, f / max)) * 2, i = Math.min(1, Math.floor(t)), k = t - i;
  return '#' + RAMPA[i].map((c, j) => Math.round(c + (RAMPA[i + 1][j] - c) * k).toString(16).padStart(2, '0')).join('');
}
/** Tope de la escala (fracción) que contiene la mayor pérdida. */
export const topeEscala = (v: number[]) => { const m = Math.max(0, ...v); return [0.02, 0.05, 0.1, 0.2, 0.3, 0.5, 1].find(x => x >= m) ?? 1; };

/** Con `sobreImagen` dibuja solo contornos y etiquetas, para ponerlos encima de la captura 3D. */
export function mapaPerdidaSvg(p: Planta, v: Vista, perd: number[], max: number, campo: number | null, sobreImagen: boolean): string {
  const P = proj(v), out = sobreImagen ? [] : [rect(0, 0, v.w, v.h, C.fondo)];
  p.modulos.forEach((m, i) => {
    const q = m.pts.map(P); if (!sobreImagen) out.push(path(q, { fill: colorPerdida(perd[i], max), stroke: C.blanco, w: 0.6, close: true }));
    if (campo != null && m.campo !== campo) return; // null: rotula todos
    const c = centro(q), tinta = perd[i] / max > 0.32 ? C.blanco : C.oscuro;
    // texto a lo largo del lado más horizontal del módulo si cabe con buen tamaño; si no, del más largo. Siempre de izquierda a derecha
    const lado = (a: number, b: number) => [q[b][0] - q[a][0], q[b][1] - q[a][1]] as const, A = lado(0, 1), B = lado(1, 2), tam = (g: readonly [number, number], o: readonly [number, number]) => Math.min(8, Math.hypot(...o) * 0.36, Math.hypot(...g) / (m.id.length * 0.62));
    const H = Math.abs(A[1]) / Math.hypot(...A) <= Math.abs(B[1]) / Math.hypot(...B) ? [A, B] : [B, A], [g, o] = tam(H[0], H[1]) >= 5.5 ? H : Math.hypot(...A) >= Math.hypot(...B) ? [A, B] : [B, A];
    const s = tam(g, o); if (s < 2.2) return;
    let ang = (Math.atan2(g[1], g[0]) * 180) / Math.PI; if (ang > 90) ang -= 180; if (ang <= -90) ang += 180;
    const r = (ang * Math.PI) / 180, des = (d: number): [number, number] => [c[0] - Math.sin(r) * d, c[1] + Math.cos(r) * d], a = des(-s * 0.15), b = des(s * 0.95);
    out.push(text(a[0], a[1], m.id, { anchor: 'middle', size: s, bold: true, fill: tinta, rot: ang }), text(b[0], b[1], `${num(100 * perd[i], 1)} %`, { anchor: 'middle', size: s * 0.88, fill: tinta, rot: ang }));
  });
  return svg(v.w, v.h, [...out, marco(v)]);
}
export function escalaSvg(max: number, w = 220): string {
  const n = 40, cw = w / n, out = Array.from({ length: n }, (_, i) => rect(6 + i * cw, 0, cw + 0.3, 8, colorPerdida(((i + 0.5) / n) * max, max)));
  for (let i = 0; i <= 4; i++) out.push(text(6 + (w * i) / 4, 16, `${num((100 * max * i) / 4, max * 25 % 1 ? 1 : 0)} %`, { anchor: 'middle', size: 6.5, fill: C.azul }));
  return svg(w + 20, 20, out);
}
