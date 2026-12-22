// Formato de números y textos del informe (coma decimal, punto de miles).
export const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const DIAS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const suma = (a: number[]) => a.reduce((s, x) => s + x, 0);

export function num(x: number, dec = 0): string {
  if (!Number.isFinite(x)) return '—';
  const [e, d] = Math.abs(x).toFixed(dec).split('.');
  const neg = x < 0 && Number(Math.abs(x).toFixed(dec)) > 0;
  return (neg ? '−' : '') + e.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (d ? ',' + d : '');
}
/** Fracción como porcentaje. */
export const pct = (f: number, dec = 1) => `${num(100 * f, dec)} %`;

/** Coordenada en grados, minutos y segundos: 33° 25' 06,84" S */
export function dms(v: number, pos: string, neg: string) {
  const cs = Math.round(Math.abs(v) * 360000), g = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), s = (cs % 6000) / 100;
  return `${g}° ${String(m).padStart(2, '0')}' ${s.toFixed(2).padStart(5, '0').replace('.', ',')}" ${v < 0 ? neg : pos}`;
}
/** Azimut 0–360 (0 = norte, horario) con su rumbo. */
export function rumbo(az: number) {
  const a = ((az % 360) + 360) % 360;
  return `${num(a)}° (${['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(a / 45) % 8]})`;
}
/** Texto seguro para nombre de archivo: sin tildes ni caracteres especiales. */
export const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'proyecto';
const p2 = (n: number) => String(n).padStart(2, '0');
export const isoDia = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const nombreArchivo = (proyecto: string, d: Date) => `Informe-Simulacion-Nikola-${slug(proyecto)}-${isoDia(d)}.pdf`;
/** Código ON del nombre del proyecto («ON 536 Maturana» → ON-536) o NIK-SIM-AAAAMMDD-HHMM. */
export function numeroInforme(proyecto: string, d: Date) {
  const on = proyecto.match(/\bON[\s\-_.°º#]*(\d{1,6})\b/i);
  return on ? `ON-${on[1]}` : `NIK-SIM-${isoDia(d).replace(/-/g, '')}-${p2(d.getHours())}${p2(d.getMinutes())}`;
}
