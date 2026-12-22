// Datos escritos en el plano (panel, inversor, potencia, bases) a partir de texto: comentarios SHX, texto vivo u OCR.
// El OCR confunde dígitos, así que los modelos se comparan contra el catálogo y nada se elige si no hay una sola opción.
import { INVERSORES, PANELES, type InversorCat, type PanelCat } from '../engine/catalog';

export interface DatosPlano {
  /** cantidad de módulos y de strings escritas en el plano */
  cantidad: number | null; strings: number | null;
  /** potencia de cada módulo (W) y potencia peak (kWp) */
  pmax: number | null; kwp: number | null;
  panel: PanelCat | null; inversor: InversorCat | null;
  /** el plano habla de bases o estructuras regulables: van sobre estructura, no pegados al techo */
  bases: boolean;
  /** rangos de las bases, si los dice, según la posición del módulo */
  rangoVertical: [number, number] | null; rangoHorizontal: [number, number] | null;
}

const num = (s: string | undefined) => { const v = s == null ? NaN : parseFloat(s.replace(',', '.')); return isFinite(v) ? v : null; };
/** Letras y números, sin separadores, con las confusiones típicas del OCR unificadas (O→0, I/L→1). */
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

function buscarPanel(t: string, pmax: number | null): PanelCat | null {
  const u = norm(t);
  // serie del modelo: JKM585N-72HL4-BDV → «72HL4-BDV»; la potencia puede venir separada
  const cand = PANELES.map(p => {
    const [cod, ...resto] = p.parte.split('-'), serie = norm(resto.join('')), entero = u.includes(norm(p.parte));
    const conSerie = serie.length >= 5 && u.includes(serie) && (pmax === p.pmax || new RegExp(`(^|\\D)${p.pmax}(\\D|$)`).test(t));
    return { p, n: entero ? 100 + cod.length : conSerie ? serie.length : 0 };
  }).filter(c => c.n > 0).sort((a, b) => b.n - a.n);
  return cand[0] && cand[0].n !== cand[1]?.n ? cand[0].p : null;
}

function lev(a: string, b: string) {
  let r = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(r[j] + 1, n[j - 1] + 1, r[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); r = n; }
  return r[b.length];
}
function buscarInversor(t: string): InversorCat | null {
  for (const m of t.toUpperCase().matchAll(/SUN[^\s-—]{3,6}\s*[-—–]+\s*(\d+)\s*K\w*(?:\s*[-—–]+\s*\w+)?/g)) {
    const cs = INVERSORES.filter(i => i.kw === +m[1]).map(i => ({ i, d: lev(norm(m[0]), norm(i.modelo)) })).filter(c => c.d <= 2).sort((a, b) => a.d - b.d);
    if (cs.length && cs[0].d !== cs[1]?.d) return cs[0].i;
  }
  return null;
}

/** Rango de grados que sigue a «paisaje» u «horizontal» / «retrato» o «vertical» en la nota de las bases. */
function rangoDe(t: string, pos: RegExp): [number, number] | null {
  const m = t.match(new RegExp(`(?:${pos.source})[^°º]{0,80}?(\\d{1,2})\\s*[-–—a]\\s*(\\d{1,2})\\s*[°º]`, 'i'));
  return m ? [+m[1], +m[2]] : null;
}

export function leerDatos(textos: string[]): DatosPlano {
  const t = textos.join('\n').replace(/[ \t]+/g, ' ');
  const pmax = num(t.match(/POTENCIA DE CADA M.DULO\W*(\d{3})\s*W/i)?.[1]);
  const cantidad = num(t.match(/CANTIDAD TOTAL DE M.DULOS\W*(\d+)/i)?.[1]) ?? num(t.match(/(?:^|\D)(\d{1,3})\s*x\s*(?:JINKO|TRINA)/i)?.[1]);
  const kwp = num(t.match(/P(?:OTENCIA)?\s*PEAK[^\d]{0,40}(\d+[.,]\d+)/i)?.[1]);
  const plano = t.replace(/\n/g, ' ');
  return {
    cantidad, kwp, pmax, strings: num(t.match(/CANTIDAD TOTAL DE STRINGS\W*(\d+)/i)?.[1]),
    panel: buscarPanel(t, pmax), inversor: buscarInversor(plano),
    bases: /bases?\s+(aj\w*|reg\w*|inclin\w*)/i.test(plano),
    rangoVertical: rangoDe(plano, /retrato|vertical/), rangoHorizontal: rangoDe(plano, /paisaje|horizontal/),
  };
}
