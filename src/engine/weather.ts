// Lectura de archivos de clima horario: Explorador Solar (TMY SAM CSV y formato PVsyst), EPW, PVGIS (CSV/JSON)
// y CSV genéricos con columnas Año/Mes/Día/Hora + GHI/DNI/DHI. Detecta automáticamente el desfase horario.
import { D2R, sunPosition } from './engine';
import type { Weather } from './project';

const norm = (s: string) => s.toLowerCase().replace(/["'\s_]/g, '').replace(/\[.*?\]/g, '');
const ALIAS: Record<string, string[]> = {
  year: ['year', 'año', 'ano', 'yr'], month: ['month', 'mes', 'mo'], day: ['day', 'dia', 'día', 'dy'],
  hour: ['hour', 'hora', 'hr', 'hh'], minute: ['minute', 'minuto', 'min', 'mm'],
  ghi: ['ghi', 'g(h)', 'globhor', 'globalhorizontal', 'gh', 'ghi(w/m2)', 'radiacionglobal', 'globalhorizontalirradiance'],
  dni: ['dni', 'gb(n)', 'beamnor', 'directnormal', 'bn', 'dirnor', 'dni(w/m2)', 'directnormalirradiance'],
  dhi: ['dhi', 'gd(h)', 'diffhor', 'diffusehorizontal', 'dh', 'dhi(w/m2)', 'diffusehorizontalirradiance'],
  ta: ['temperature', 'tdry', 'tamb', 't2m', 'temp', 'drybulb', 'temperatura', 'ta', 'airtemperature', 't'],
  time: ['time(utc)', 'time', 'date', 'fecha', 'datetime', 'timestamp'],
};
function findCol(cols: string[], key: string) {
  const al = ALIAS[key];
  let i = cols.findIndex(c => al.includes(c)); if (i >= 0) return i;
  if (key === 'ta' || key === 'minute' || key === 'time') return -1;
  i = cols.findIndex(c => al.some(a => a.length > 3 && c.startsWith(a))); return i;
}
const num = (s: string | undefined) => { const v = parseFloat((s ?? '').replace(',', '.')); return isFinite(v) ? v : NaN; };

interface Raw { y?: number; m: number; d: number; h: number; ghi: number; dni: number; dhi: number; ta: number }
interface Parsed { rows: Raw[]; tz: number | null; lat?: number; lon?: number; nombre?: string; fuente: string; utc?: boolean }

function parseEpw(lines: string[]): Parsed {
  const loc = lines[0].split(',');
  const rows: Raw[] = [];
  for (const ln of lines.slice(8)) {
    const f = ln.split(','); if (f.length < 16) continue;
    rows.push({ y: +f[0], m: +f[1], d: +f[2], h: +f[3] + (+f[4] || 0) / 60 - 1, ghi: +f[13], dni: +f[14], dhi: +f[15], ta: +f[6] });
  }
  return { rows, tz: num(loc[8]), lat: num(loc[6]), lon: num(loc[7]), nombre: loc[1], fuente: 'EPW' };
}

function parseTable(lines: string[], fileName: string): Parsed {
  const sample = lines.slice(0, 40).join('\n');
  const delim = [';', '\t', ','].map(d => [d, (sample.match(new RegExp(d === '\t' ? '\t' : d, 'g')) ?? []).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const split = (l: string) => l.split(delim).map(x => x.trim());
  // fila de encabezados: la primera que tenga columnas de radiación global
  let hi = -1;
  for (let i = 0; i < Math.min(lines.length, 80); i++) {
    const cols = split(lines[i].replace(/^#/, '')).map(norm);
    if (findCol(cols, 'ghi') >= 0 && (findCol(cols, 'dni') >= 0 || findCol(cols, 'dhi') >= 0)) { hi = i; break; }
  }
  if (hi < 0) throw new Error('No encontré columnas de radiación (GHI y DNI/DHI) en el archivo.');
  const cols = split(lines[hi].replace(/^#/, '')).map(norm);
  const C = Object.fromEntries(Object.keys(ALIAS).map(k => [k, findCol(cols, k)])) as Record<string, number>;
  // metadatos antes del encabezado (zona horaria, lat/lon), en formato "clave: valor" o fila de nombres + fila de valores
  const head = lines.slice(0, hi);
  let tz: number | null = null, lat: number | undefined, lon: number | undefined, nombre: string | undefined;
  const pick = (re: RegExp) => { for (const l of head) { const m = l.match(re); if (m) return num(m[1]); } return NaN; };
  for (let i = 0; i + 1 < head.length; i++) {
    const k = split(head[i]).map(norm), v = split(head[i + 1]);
    const at = (names: string[]) => k.findIndex(x => names.includes(x));
    const iTz = at(['timezone', 'tz', 'zonahoraria']), iLa = at(['latitude', 'latitud', 'lat']), iLo = at(['longitude', 'longitud', 'lon']), iC = at(['city', 'ciudad', 'site', 'sitio', 'location']);
    if (iTz >= 0 && isFinite(num(v[iTz]))) tz = num(v[iTz]);
    if (iLa >= 0 && isFinite(num(v[iLa]))) lat = num(v[iLa]);
    if (iLo >= 0 && isFinite(num(v[iLo]))) lon = num(v[iLo]);
    if (iC >= 0 && v[iC]) nombre = v[iC];
  }
  if (tz == null) { const t = pick(/time\s*zone[^-\d]*(-?\d+(?:[.,]\d+)?)/i); if (isFinite(t)) tz = t; }
  if (lat == null) { const t = pick(/latitud[e]?[^-\d]*(-?\d+(?:[.,]\d+)?)/i); if (isFinite(t)) lat = t; }
  if (lon == null) { const t = pick(/longitud[e]?[^-\d]*(-?\d+(?:[.,]\d+)?)/i); if (isFinite(t)) lon = t; }
  const isPvgis = C.time >= 0 && cols[C.time] === 'time(utc)';
  const rows: Raw[] = [];
  for (const ln of lines.slice(hi + 1)) {
    const f = split(ln); if (f.length < 3) continue;
    let m: number, d: number, h: number, y = C.year >= 0 ? num(f[C.year]) : NaN;
    if (C.month >= 0 && C.day >= 0 && C.hour >= 0) {
      m = num(f[C.month]); d = num(f[C.day]); h = num(f[C.hour]) + (C.minute >= 0 ? num(f[C.minute]) || 0 : 0) / 60;
    } else if (C.time >= 0) {
      const t = f[C.time];
      let mt = t.match(/^(\d{4})(\d{2})(\d{2}):(\d{2})(\d{2})/);                       // PVGIS 20070101:0010
      if (mt) { y = +mt[1]; m = +mt[2]; d = +mt[3]; h = +mt[4] + +mt[5] / 60; }
      else if ((mt = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/))) { y = +mt[1]; m = +mt[2]; d = +mt[3]; h = +mt[4] + +mt[5] / 60; }
      else if ((mt = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\s+(\d{1,2}):(\d{2})/))) { d = +mt[1]; m = +mt[2]; h = +mt[4] + +mt[5] / 60; }
      else continue;
    } else throw new Error('No encontré columnas de fecha/hora (Mes, Día, Hora) en el archivo.');
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && isFinite(h))) continue;
    rows.push({ y, m, d, h, ghi: num(f[C.ghi]), dni: C.dni >= 0 ? num(f[C.dni]) : NaN, dhi: C.dhi >= 0 ? num(f[C.dhi]) : NaN, ta: C.ta >= 0 ? num(f[C.ta]) : NaN });
  }
  const fuente = isPvgis ? 'PVGIS' : /sam|tmy/i.test(fileName) ? 'TMY (SAM CSV)' : /pvsyst/i.test(sample) ? 'PVsyst CSV' : 'CSV';
  return { rows, tz: isPvgis ? 0 : tz, lat, lon, nombre, fuente, utc: isPvgis };
}

/** Altura solar mínima (seno) para despejar la directa de GHI − DHI, y tope físico (constante solar, W/m²). */
const SEN_MIN = 0.03, DNI_MAX = 1367;
/**
 * ¿La directa del archivo se calculó con el sol de otra hora que la global? Pasa en el TMY de PVGIS (ERA5): GHI y DHI son
 * de HH:30 pero Gb(n) = (GHI − DHI) / sen(altura a HH:00). Se detecta con el cierre GHI − DHI = DNI · sen(altura): si cierra
 * mucho mejor con otro corrimiento que con el que se usa, la directa se recalcula para la hora de la simulación (conserva
 * GHI y DHI). Un archivo coherente cierra en la hora usada y no se toca.
 */
function directaDesfasada(rows: Raw[], lat: number, lon: number, tz: number, offset: number): boolean {
  const rms = (o: number) => {
    let s = 0, n = 0;
    for (let i = 0; i < rows.length; i += 3) {
      const r = rows[i]; if (!(r.dni > 0) || !isFinite(r.dhi)) continue;
      const e = r.ghi - r.dhi - r.dni * Math.max(0, Math.sin(sunPosition(lat, lon, tz, 2023, r.m, r.d, r.h + o).el * D2R));
      s += e * e; n++;
    }
    return n > 100 ? Math.sqrt(s / n) : NaN;
  };
  const usada = rms(offset), otra = Math.min(...[-1, -0.5, 0, 0.5, 1].filter(o => o !== offset).map(rms));
  return usada > 15 && otra < usada / 3;
}

/** Lee un archivo de clima y lo deja como horas UTC centradas, listo para simular. */
export function parseWeather(text: string, fileName: string, fallback: { lat: number; lon: number; tz: number }): Weather {
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim().length);
  let P: Parsed;
  if (/^\s*\{/.test(text)) {
    const j = JSON.parse(text), hrs = j.hours ?? j.outputs?.tmy_hourly;
    if (!hrs) throw new Error('JSON sin datos horarios reconocibles.');
    P = {
      rows: hrs.map((r: Record<string, number | string>) => r.m != null ? { y: +(r.y ?? NaN), m: +r.m, d: +r.d, h: +r.h, ghi: +r.ghi, dni: +r.dni, dhi: +r.dhi, ta: +(r.ta ?? NaN) } : (() => {
        const t = String(r['time(UTC)']); return { y: +t.slice(0, 4), m: +t.slice(4, 6), d: +t.slice(6, 8), h: +t.slice(9, 11) + +t.slice(11, 13) / 60, ghi: +r['G(h)'], dni: +r['Gb(n)'], dhi: +r['Gd(h)'], ta: +r['T2m'] };
      })()),
      tz: 0, fuente: 'PVGIS (JSON)', utc: true,
    };
  } else if (/^LOCATION,/i.test(lines[0])) P = parseEpw(lines);
  else P = parseTable(lines, fileName);

  const rows = P.rows.filter(r => !(r.m === 2 && r.d === 29) && isFinite(r.ghi));
  if (rows.length < 8000) throw new Error(`El archivo tiene ${rows.length} horas válidas; se esperan ~8760 (un año horario).`);
  const lat = P.lat ?? fallback.lat, lon = P.lon ?? fallback.lon, tz = P.tz ?? fallback.tz;

  // desfase: se elige el corrimiento que mejor alinea la GHI medida con la altura solar calculada
  let best = -Infinity, offset = 0;
  for (const o of [-1, -0.5, 0, 0.5, 1]) {
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < rows.length; i += 3) {
      const r = rows[i], el = sunPosition(lat, lon, tz, 2023, r.m, r.d, r.h + o).el, s = Math.max(0, Math.sin(el * D2R));
      sxy += r.ghi * s; sxx += r.ghi * r.ghi; syy += s * s;
    }
    const score = sxy / Math.sqrt(sxx * syy || 1);
    if (score > best) { best = score; offset = o; }
  }
  const desfasada = directaDesfasada(rows, lat, lon, tz, offset);
  const W: Weather = { nombre: P.nombre || fileName, fuente: P.fuente, tz, offset, lat, lon, m: [], d: [], h: [], ghi: [], dni: [], dhi: [], ta: [] };
  for (const r of rows) {
    const hLocal = r.h + offset, pos = sunPosition(lat, lon, tz, 2023, r.m, r.d, hLocal), cz = Math.sin(Math.max(0, pos.el) * D2R);
    let { dni, dhi } = r; const ghi = Math.max(0, r.ghi);
    if (desfasada && isFinite(dhi)) dni = cz > SEN_MIN ? Math.min(DNI_MAX, Math.max(0, ghi - dhi) / cz) : 0;
    if (!isFinite(dhi) && isFinite(dni)) dhi = Math.max(0, ghi - dni * cz);
    if (!isFinite(dni) && isFinite(dhi)) dni = cz > 0.05 ? Math.max(0, (ghi - dhi) / cz) : 0;
    if (!isFinite(dni) || !isFinite(dhi)) { dni = 0; dhi = ghi; }
    W.m.push(r.m); W.d.push(r.d); W.h.push(hLocal - tz); W.ghi.push(ghi); W.dni.push(Math.max(0, dni)); W.dhi.push(Math.max(0, dhi)); W.ta.push(isFinite(r.ta) ? r.ta : 20);
  }
  // años de los datos (se descartan valores que no son un año, como 0 o 1 en algunos TMY)
  let y0 = Infinity, y1 = -Infinity; for (const { y } of rows) if (y != null && y > 1900 && y < 2200) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (y1 > 0) W.periodo = y0 === y1 ? String(y0) : `${y0}–${y1}`;
  return W;
}

const DIAS_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/**
 * Horas de un año que representa cada fila, por mes. Un archivo de un año horario da 1. Uno con varios años (Explorador
 * Solar 2004–2016 trae 13) o con paso menor que la hora da la fracción que lo lleva a un año medio: sin esto, las
 * energías salen multiplicadas por la cantidad de años.
 */
export function pesosMes(w: Pick<Weather, 'm'>): number[] {
  const n = Array<number>(12).fill(0); for (const m of w.m) n[m - 1]++;
  return w.m.length < 1.5 * 8760 ? n.map(() => 1) : n.map((x, i) => (x > 0 ? (DIAS_MES[i] * 24) / x : 0));
}
/** Paso y período promediado, para el informe y la barra lateral. */
export function describirPaso(w: Pick<Weather, 'm'>): string {
  const k = w.m.length / 8760;
  return k < 1.5 ? `1 h, ${w.m.length} horas` : `${w.m.length} filas (≈ ${k.toFixed(1).replace('.', ',').replace(',0', '')} años horarios), llevadas a un año medio`;
}

export function weatherSummary(w: Weather) {
  const p = pesosMes(w), sum = (a: number[]) => a.reduce((s, x, i) => s + x * p[w.m[i] - 1], 0) / 1000;
  const horas = w.m.reduce((s, m) => s + p[m - 1], 0);
  return { ghi: sum(w.ghi), dni: sum(w.dni), dhi: sum(w.dhi), tmed: (sum(w.ta) * 1000) / horas, n: w.ghi.length };
}
