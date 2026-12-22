// Carta solar (azimut × elevación) con la silueta de obstáculos, y duración del día a lo largo del año.
import type { Site } from '../../engine/project';
import { STEP } from '../../sim/horizon';
import { daySummary, sunArc, sunHours, type SunPt } from '../../sim/sunpath';
import { MESES, num } from '../fmt';
import { C, leyenda, line, path, rect, svg, text } from './svg';

export function cartaSolarSvg(site: Site, anio: number, mask: Uint8Array | null, w = 510, h = 190): string {
  const L = 26, T = 18, B = 16, R = 8, pw = w - L - R, ph = h - T - B, sur = site.lat < 0, out: string[] = [];
  // el ecuador al centro (N en el hemisferio sur) y la mañana a la izquierda
  const rel = (az: number) => (sur ? -(((az + 180) % 360 + 360) % 360 - 180) : ((az % 360) + 360) % 360 - 180);
  const X = (az: number) => L + ((rel(az) + 180) / 360) * pw, Y = (el: number) => T + ph - (el / 90) * ph;
  if (mask) {
    const nE = 90 / STEP, cw = (STEP / 360) * pw;
    for (let i = 0; i < 360 / STEP; i++) for (let j = 0; j < nE; j++) if (mask[i * nE + j]) {
      const j0 = j; while (j + 1 < nE && mask[i * nE + j + 1]) j++; // tramo vertical continuo
      out.push(rect(X((i + 0.5) * STEP) - cw / 2 - 0.1, Y((j + 1) * STEP), cw + 0.2, ((j + 1 - j0) * STEP / 90) * ph, C.sombra));
    }
  }
  for (let e = 0; e <= 90; e += 15) out.push(line(L, Y(e), L + pw, Y(e)), text(L - 4, Y(e) + 2.5, `${e}°`, { anchor: 'end', size: 6.5 }));
  for (const [az, n] of [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SO'], [270, 'O'], [315, 'NO']] as [number, string][]) {
    for (const x of az === (sur ? 180 : 0) ? [L, L + pw] : [X(az)]) out.push(line(x, T, x, T + ph), text(x, T + ph + 10, n, { anchor: 'middle' }));
  }
  // una curva puede cruzar el borde del gráfico (azimut opuesto al ecuador): se corta ahí
  const curva = (pts: SunPt[], stroke: string, gw: number, dash = '') => {
    let tr: [number, number][] = [];
    for (const p of pts) { const q: [number, number] = [X(p.az), Y(p.el)]; if (tr.length && Math.abs(q[0] - tr[tr.length - 1][0]) > pw / 2) { out.push(path(tr, { stroke, w: gw, dash })); tr = []; } tr.push(q); }
    out.push(path(tr, { stroke, w: gw, dash }));
  };
  const mes = (i: number) => sunArc(site, anio, i + 1, 21, 0.2), alto = (pts: SunPt[]) => pts.reduce<SunPt | null>((a, p) => (!a || p.el > a.el ? p : a), null);
  const horas = Array.from({ length: 12 }, (_, i) => sunHours(site, anio, i + 1, 21));
  const horasTxt: string[] = [];
  for (let hr = 0; hr <= 24; hr++) {
    const pts = [5, 4, 3, 2, 1, 0, 11].map(i => horas[i].find(p => p.h === hr)).filter((p): p is SunPt => !!p), a = alto(pts);
    curva(pts, C.gris, 0.4, '1.5 1.5'); if (a && a.el > 4 && pts.length > 1) { const x = X(a.az), dx = x - (L + pw / 2); horasTxt.push(text(x + (Math.abs(dx) < 30 ? 0 : Math.sign(dx) * 6), Y(a.el) - 4, `${hr} h`, { anchor: Math.abs(dx) < 30 ? 'middle' : dx < 0 ? 'end' : 'start', size: 6 })); }
  }
  const inv = sur ? 5 : 11, ver = sur ? 11 : 5;
  for (const i of [0, 1, 2, 3, 4]) curva(mes(i), C.gris, 0.8);
  curva(mes(inv), C.azul, 1.8); curva(mes(ver), C.am, 1.8);
  for (const [i, n] of [[5, 'jun'], [4, 'may / jul'], [3, 'abr / ago'], [2, 'mar / sep'], [1, 'feb / oct'], [0, 'ene / nov'], [11, 'dic']] as [number, string][]) {
    const a = alto(mes(i)); if (!a) continue;
    // sobre la curva, con fondo blanco; junio va debajo de la suya porque casi se junta con mayo / julio
    const x = X(a.az), y = Y(a.el) + (i === 5 ? 8 : 2), an = n.length * 3.1 + 4;
    out.push(rect(x - an / 2, y - 5, an, 6.5, C.blanco), text(x, y, n, { anchor: 'middle', size: 5.8, fill: C.azul }));
  }
  out.push(...horasTxt);
  out.push(leyenda(L, 8, [{ t: `21 ${MESES[inv].toLowerCase()} (invierno)`, color: C.azul, linea: true }, { t: `21 ${MESES[ver].toLowerCase()} (verano)`, color: C.am, linea: true }, { t: 'otros meses', color: C.gris, linea: true }, ...(mask ? [{ t: 'obstáculos: tapan el sol', color: C.sombra }] : [])]));
  return svg(w, h, out);
}

/** Horas de sol sobre el horizonte (sin obstáculos) a lo largo del año. */
export function duracionDiaSvg(site: Site, anio: number, w = 510, h = 110): string {
  const L = 26, T = 8, B = 16, R = 8, pw = w - L - R, ph = h - T - B, pts: [number, number][] = [];
  const X = (d: number) => L + (d / 365) * pw, out: string[] = [];
  const hs: number[] = [];
  for (let d = 0; d <= 365; d += 5) { const t = new Date(Date.UTC(anio, 0, 1 + d)); hs.push(daySummary(site, anio, t.getUTCMonth() + 1, t.getUTCDate()).horas); }
  const lo = Math.floor(Math.min(...hs) / 2) * 2, hi = Math.ceil(Math.max(...hs) / 2) * 2, Y = (v: number) => T + ph - (ph * (v - lo)) / (hi - lo || 1);
  hs.forEach((v, k) => pts.push([X(k * 5), Y(v)]));
  for (let v = lo; v <= hi; v += 2) out.push(line(L, Y(v), L + pw, Y(v)), text(L - 4, Y(v) + 2.5, `${v} h`, { anchor: 'end', size: 6.5 }));
  MESES.forEach((m, i) => out.push(text(L + (pw * (i + 0.5)) / 12, T + ph + 10, m, { anchor: 'middle' })));
  out.push(path(pts, { stroke: C.am, w: 1.8 }));
  for (const f of [Math.max, Math.min]) { const v = f(...hs), k = hs.indexOf(v), x = Math.min(Math.max(X(k * 5), L + 24), L + pw - 24); out.push(text(x, Y(v) + (f === Math.max ? 10 : -5), `${num(v, 1)} h`, { anchor: 'middle', fill: C.azul, bold: true })); }
  return svg(w, h, out);
}
