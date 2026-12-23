// Cambiar el largo y el ángulo (rumbo) de un lado de una figura en planta (X Este, Y Norte, m).
// Dos maneras:
// · «estirar» (como STRETCH de AutoCAD): la figura se alarga o acorta en la dirección del lado; se mueven los vértices
//   que quedan del lado del vértice final (más allá de la mitad del lado). Un rectángulo sigue siendo rectángulo y los
//   lados paralelos al cambiado se alargan igual. Cambiar el ángulo gira la figura entera en torno al vértice inicial.
// · «siguientes»: el vértice final del lado y todos los que vienen después se trasladan; el último lado cierra la figura.
export type P = [number, number];
const D2R = Math.PI / 180;

/** Rumbo de un vector en planta: 0° Norte, 90° Este. */
export const rumbo = (d: P) => ((Math.atan2(d[0], d[1]) / D2R) % 360 + 360) % 360;

/** El vértice final del lado i y los siguientes se trasladan; el último lado cierra la figura. */
export function cambiarLado(ps: P[], i: number, largo?: number, ang?: number): P[] {
  const a = ps[i], b = ps[(i + 1) % ps.length], d: P = [b[0] - a[0], b[1] - a[1]];
  const L = largo ?? Math.hypot(d[0], d[1]), az = (ang ?? rumbo(d)) * D2R;
  const dx = a[0] + Math.sin(az) * L - b[0], dy = a[1] + Math.cos(az) * L - b[1];
  return ps.map((p, k) => (k > i ? [p[0] + dx, p[1] + dy] : p));
}

/** Estira la figura a lo largo del lado i hasta el largo pedido y/o la gira en torno a su vértice inicial hasta el rumbo pedido. */
export function estirarLado(ps: P[], i: number, largo?: number, ang?: number): P[] {
  const a = ps[i], b = ps[(i + 1) % ps.length], d: P = [b[0] - a[0], b[1] - a[1]], L0 = Math.hypot(d[0], d[1]);
  if (L0 < 1e-9) return ps;
  const u: P = [d[0] / L0, d[1] / L0];
  let out = ps;
  if (largo != null && Math.abs(largo - L0) > 1e-9) {
    // corte en la mitad del lado: lo que está más allá (hacia b) se traslada
    const corte = ((a[0] + b[0]) * u[0] + (a[1] + b[1]) * u[1]) / 2, k = largo - L0;
    out = out.map(p => (p[0] * u[0] + p[1] * u[1] > corte + 1e-9 ? [p[0] + u[0] * k, p[1] + u[1] * k] : p));
  }
  if (ang != null) {
    const t = (ang - rumbo(d)) * D2R, c = Math.cos(t), s = Math.sin(t); // giro horario (como el rumbo)
    if (Math.abs(t) > 1e-12) out = out.map(p => { const x = p[0] - a[0], y = p[1] - a[1]; return [a[0] + x * c + y * s, a[1] - x * s + y * c]; });
  }
  return out;
}

/** Giro (grados, horario) que aplica estirarLado al cambiar el rumbo del lado i: el frente del techo gira lo mismo. */
export function giroDeLado(ps: P[], i: number, ang: number): number {
  const a = ps[i], b = ps[(i + 1) % ps.length];
  return ang - rumbo([b[0] - a[0], b[1] - a[1]]);
}
