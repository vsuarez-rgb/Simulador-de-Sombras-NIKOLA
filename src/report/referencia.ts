/**
 * Lee 12 valores mensuales pegados desde otra parte (ene→dic), con coma o punto decimal:
 * separados por espacios, tabulaciones, saltos de línea o «;», o por comas si no hay otro separador.
 * null si el texto está vacío; lanza un error si no son 12 números ≥ 0.
 */
export function leerDoce(t: string): number[] | null {
  const s = t.trim(); if (!s) return null;
  const partes = /[\s;]/.test(s) ? s.split(/[\s;]+/).map(x => x.replace(/,$/, '').replace(',', '.')) : s.split(','), v = partes.filter(x => x !== '').map(Number);
  if (v.length !== 12 || v.some(x => !Number.isFinite(x) || x < 0)) throw new Error(`Se esperan 12 valores de enero a diciembre; leí ${v.filter(x => Number.isFinite(x)).length}.`);
  return v;
}
