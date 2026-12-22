// Silueta de lo que tapa el sol (casa, objetos, otros campos) vista desde un módulo, con el mismo trazador de rayos del motor.
import { cellPoint, horizonEl, occluded, sunVector, type Horizonte, type Layout } from '../engine/engine';

export const STEP = 2; // resolución de la silueta (grados)

/** Celdas (azimut, elevación) de STEP° en las que el sol queda tapado, vistas desde el centro del módulo (y bajo el horizonte lejano, si se da). */
export function horizonMask(lay: Layout, idx: number, lejano?: Horizonte | null): Uint8Array | null {
  const m = lay.modules[idx]; if (!m) return null;
  const p = cellPoint(lay, m, Math.floor(m.nu / 2), Math.floor(m.nv / 2));
  const nA = 360 / STEP, nE = 90 / STEP, out = new Uint8Array(nA * nE);
  for (let i = 0; i < nA; i++) for (let j = 0; j < nE; j++) {
    const el = (j + 0.5) * STEP, az = (i + 0.5) * STEP;
    if ((lejano && el < horizonEl(lejano, az)) || occluded(p, sunVector(el, az), lay, m.table)) out[i * nE + j] = 1;
  }
  return out;
}

/** Módulo más cercano al centro del conjunto (o de un campo, o de una lista de módulos); −1 si no hay módulos. */
export function centralModule(lay: Layout, field?: number | number[]): number {
  const ids = Array.isArray(field) ? field : lay.modules.map((_, i) => i).filter(i => field === undefined || lay.modules[i].field === field);
  if (!ids.length) return -1;
  const pts = ids.map(i => { const m = lay.modules[i]; return cellPoint(lay, m, Math.floor(m.nu / 2), Math.floor(m.nv / 2)); });
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cz = pts.reduce((a, p) => a + p[2], 0) / pts.length;
  let best = 0, bd = Infinity;
  pts.forEach((p, k) => { const d = (p[0] - cx) ** 2 + (p[2] - cz) ** 2; if (d < bd) { bd = d; best = k; } });
  return ids[best];
}
