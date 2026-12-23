/**
 * Coordenadas pegadas por el usuario: «-33.42, -70.62», grados-minutos-segundos («33°36'32.9"S 70°54'5.9"W») o un
 * enlace largo de Google Maps. En un enlace manda el punto marcado (!3d…!4d…) sobre el centro del mapa (@…). null si no se entiende.
 */
export function leerCoordenadas(t: string): { lat: number; lon: number } | null {
  let s = t.trim(); try { s = decodeURIComponent(s); } catch { /* no venía codificado */ }
  const ok = (lat: number, lon: number) => (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null);
  const N = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const enlace = [...s.matchAll(new RegExp(`!3d${N}!4d${N}`, 'g'))].pop() ?? s.match(new RegExp(`[?&](?:q|query|ll|destination)=(?:loc:)?${N},[\\s+]*${N}`)) ?? s.match(new RegExp(`@${N},${N}`));
  if (enlace) return ok(+enlace[1], +enlace[2]);
  const g = [...s.matchAll(/(\d{1,3})\s*°\s*(?:(\d{1,2})\s*['′’]\s*)?(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:"|″|”|'')\s*)?([NSEWO])/gi)];
  if (g.length === 2) {
    const v = g.map(m => (+m[1] + +(m[2] ?? 0) / 60 + +(m[3] ?? '0').replace(',', '.') / 3600) * (/[SWO]/i.test(m[4]) ? -1 : 1));
    return /[NS]/i.test(g[0][4]) && !/[NS]/i.test(g[1][4]) ? ok(v[0], v[1]) : null;
  }
  const d = s.match(new RegExp(`^\\(?${N}\\s*[,;\\s]\\s*${N}\\)?$`)) ?? s.replace(/(\d),(\d)/g, '$1.$2').match(new RegExp(`^${N}\\s*[;\\s]\\s*${N}$`));
  return d ? ok(+d[1], +d[2]) : null;
}
