import { useEffect, useMemo, useRef, useState } from 'react';
import { cadenaCompleta, moduleImpact, prMensual, perdidaTotal, type ElecResult, type Perdidas } from '../engine/sim';
import { difusaMes } from '../engine/engine';
import { analyzeDay, analyzeRec, analyzeYear } from '../sim/analyze';
import { parseFecha, useSim } from '../sim/useSim';
import { heat, pct } from '../sim/viz';
import { useStore, type Mode } from '../store';
import CompararPanel from './CompararPanel';
import SunChart from './SunChart';
import { Num, Seg } from './ui';

/**
 * Cadena de pérdidas por sombra, en el mismo orden que PV*SOL / PVsyst. Cada parte es una fracción de la
 * energía sin sombra y la suma es la pérdida total.
 */
const CADENA: { k: keyof Perdidas; corto: string; largo: string; color: string; tip: string; pvsol: string }[] = [
  { k: 'irr', corto: 'Irradiancia', largo: 'Irradiancia bloqueada', color: '#698090', pvsol: 'Sombreado (pérdida de radiación)',
    tip: 'Directa que tapan los objetos y difusa del cielo bloqueado. Es lo que entregaría cada módulo con la irradiancia promedio que recibe, frente a sin sombra.' },
  { k: 'mod', corto: 'Eléctrica módulo', largo: 'Eléctrica dentro del módulo', color: '#F5CC5A', pvsol: 'Sombreado parcial específico del módulo',
    tip: 'Sombra desigual dentro de un módulo: las celdas sombreadas limitan la corriente de su grupo o hacen conducir el diodo bypass. Cada módulo en su propio MPP.' },
  { k: 'str', corto: 'Mismatch string', largo: 'Mismatch entre módulos (string / MPPT)', color: '#E8833A', pvsol: 'Mismatch (configuración/sombreado)',
    tip: 'Los módulos en serie comparten corriente y los strings en paralelo comparten voltaje: el MPPT no puede poner cada módulo en su MPP. Con optimizadores incluye su eficiencia.' },
  { k: 'win', corto: 'Ventana MPPT', largo: 'Ventana de voltaje / seguimiento MPPT', color: '#D2402E', pvsol: 'Adaptación por rango de tensión MPP',
    tip: 'El MPP del string queda fuera de la ventana de voltaje del inversor (con la temperatura de celda) o el seguimiento local no encuentra el máximo global.' },
];

type ColK = 'a' | 'b' | 'c' | 'd' | 'e' | 'f';
interface Col { k: ColK; t: string; kwh?: boolean; tip?: string }
const TIP_COSTO = 'Lo que el string/MPPT ganaría si este módulo no tuviera sombra, menos su pérdida propia. Con varios módulos sombreados, la suma de los costos individuales no tiene por qué igualar la pérdida total del string.';
const IMPACTO: Col[] = [
  { k: 'd', t: 'Pérdida propia', kwh: true, tip: 'Lo que pierde el módulo solo, en su propio MPP, frente a sin sombra.' },
  { k: 'e', t: 'Costo en el string', kwh: true, tip: TIP_COSTO },
  { k: 'f', t: 'Aporte neto', kwh: true, tip: 'Energía del string con el módulo menos energía sin el módulo. Negativo: el string rinde más sin él.' },
];
const COLS: Record<Mode, Col[]> = {
  instante: [{ k: 'a', t: 'Área sombreada' }, { k: 'b', t: 'Pérdida eléctrica' }, { k: 'c', t: 'Difusa bloqueada' }],
  dia: [{ k: 'a', t: 'Sombra directa' }, { k: 'b', t: 'Pérdida irradiancia' }, { k: 'c', t: 'Pérdida eléctrica' }, ...IMPACTO],
  anio: [{ k: 'a', t: 'Sombra directa' }, { k: 'b', t: 'Pérdida irradiancia' }, { k: 'c', t: 'Pérdida eléctrica' }, ...IMPACTO],
};
const SIN_STRING = 'sin string', FUERA = 'string fuera de ventana MPPT';
const TIP_FUERA = 'Al sacar este módulo, su string queda bajo el voltaje mínimo del MPPT (o ya lo está): la diferencia de energía mide la caída del string completo, no el aporte del módulo.';
/** a–c: fracciones; d–f: kWh del período (NaN si el módulo no está en un string o no hay análisis eléctrico). */
interface RowT { i: number; id: string; a: number; b: number; c: number; d: number; e: number; f: number; arrastra: boolean; nota?: typeof SIN_STRING | typeof FUERA }

export function useRows(): { rows: RowT[]; have: boolean } {
  const { lay, instant, fdiff } = useSim();
  const mode = useStore(s => s.mode), day = useStore(s => s.day), yearRes = useStore(s => s.yearRes), mes = useStore(s => parseFecha(s.fecha).m);
  return useMemo(() => {
    if (mode === 'instante') return {
      have: true, rows: lay.modules.map((m, i) => {
        const r = instant?.[i];
        return { i, id: m.id, a: r ? r.geom : 0, b: r && r.Gtot > 0 ? 1 - r.Psh / r.Gtot : 0, c: difusaMes(fdiff, i, mes), d: NaN, e: NaN, f: NaN, arrastra: false };
      }),
    };
    const R = mode === 'dia' ? day : yearRes;
    if (!R || R.mods.length !== lay.modules.length) return { have: false, rows: [] };
    return {
      have: true, rows: lay.modules.map((m, i) => {
        const em = R.elec?.mods[i], x = em && em.s >= 0 ? moduleImpact(em) : null;
        return { i, id: m.id, a: R.mods[i].sombraDirecta, b: R.mods[i].perdIrr, c: R.mods[i].perdElec, d: x?.propia ?? NaN, e: x?.costo ?? NaN, f: em?.fuera ? NaN : x?.aporte ?? NaN, arrastra: !!x?.arrastra, nota: em && em.s < 0 ? SIN_STRING : em?.fuera ? FUERA : undefined };
      }),
    };
  }, [mode, lay, instant, fdiff, day, yearRes, mes]);
}
const fmtCell = (c: Col, v: number) => (Number.isNaN(v) ? '—' : c.kwh ? kwh(v) : pct(v));
export function rowsToCsv(mode: Mode, rows: RowT[]) {
  const cols = COLS[mode], num = (c: Col, v: number) => (Number.isNaN(v) ? '' : (c.kwh ? v : 100 * v).toFixed(2).replace('.', ','));
  const head = ['Módulo', ...cols.map(c => c.t + (c.kwh ? ' (kWh)' : ' (%)')), ...(mode === 'instante' ? [] : ['Arrastra al string', 'Nota'])];
  return [head.join(';'), ...rows.map(r => [r.id, ...cols.map(c => num(c, r[c.k])), ...(mode === 'instante' ? [] : [r.arrastra ? 'sí' : '', r.nota ?? ''])].join(';'))].join('\n');
}

function Chart() {
  const mode = useStore(s => s.mode), day = useStore(s => s.day), yearRes = useStore(s => s.yearRes), hora = useStore(s => s.hora), fecha = useStore(s => s.fecha);
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(400), [alto, setAlto] = useState(160);
  useEffect(() => { const ro = new ResizeObserver(e => { setW(e[0].contentRect.width); setAlto(e[0].contentRect.height); }); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, []);
  const title = mode === 'anio' && yearRes ? `PÉRDIDA POR SOMBRA MENSUAL (% de la energía sin sombra) · ${yearRes.fuente}` : day ? `PÉRDIDA POR SOMBRA HORA A HORA · ${fecha}` : 'PERFIL DIARIO';
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const dpr = window.devicePixelRatio || 1, h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext('2d')!; g.scale(dpr, dpr); g.clearRect(0, 0, w, h); g.font = '11px Poppins, Arial';
    const L = 40, T = 22, B = 24, pw = w - L - 12, ph = h - T - B;
    // cadena de pérdidas apilada: cada capa es una parte de la pérdida total frente a sin sombra
    let xs: (number | string)[], bars = false, src: Perdidas[];
    if (mode === 'anio' && yearRes) { bars = true; xs = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']; src = yearRes.months; }
    else if (day) { xs = day.prof.map(p => p.h); src = day.prof; }
    else { g.fillStyle = 'rgba(255,255,255,.62)'; g.fillText('Simula el día o el año (paso Simular) para ver los gráficos.', L, h / 2); return; }
    const series = CADENA.map(c => ({ n: c.corto, c: c.color, v: src.map(p => Math.max(0, p[c.k])) }));
    const tops = src.map((_, i) => series.reduce((s, x) => s + x.v[i], 0));
    const ymax = Math.max(0.05, ...tops) * 1.1, nice = [0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1].find(x => x >= ymax) ?? 1;
    g.strokeStyle = 'rgba(105,128,144,.38)';
    for (let i = 0; i <= 4; i++) {
      const y = T + ph - (ph * i) / 4; g.beginPath(); g.moveTo(L, y + 0.5); g.lineTo(L + pw, y + 0.5); g.stroke();
      g.fillStyle = 'rgba(255,255,255,.62)'; g.textAlign = 'right'; g.fillText(Math.round((100 * nice * i) / 4) + '%', L - 6, y + 4);
    }
    g.textAlign = 'center';
    if (bars) {
      const bw = pw / 12;
      xs.forEach((x, i) => {
        g.fillStyle = 'rgba(255,255,255,.62)'; g.fillText(String(x), L + bw * (i + 0.5), T + ph + 16);
        let acc = 0;
        series.forEach(s => { const y0 = T + ph - (ph * acc) / nice; acc += s.v[i]; const bh = (ph * s.v[i]) / nice; g.fillStyle = s.c; g.fillRect(L + bw * i + bw * 0.18, y0 - bh, bw * 0.64, bh); });
        if (tops[i] > 0.0005) { g.fillStyle = '#fff'; g.font = '9px Poppins, Arial'; g.fillText((100 * tops[i]).toFixed(1), L + bw * (i + 0.5), T + ph - (ph * tops[i]) / nice - 3); g.font = '11px Poppins, Arial'; }
      });
    } else {
      const nx = xs as number[], x0 = Math.floor(nx[0]), x1 = Math.ceil(nx[nx.length - 1]), X = (hr: number) => L + (pw * (hr - x0)) / Math.max(1, x1 - x0);
      for (let hr = x0; hr <= x1; hr += 2) { g.fillStyle = 'rgba(255,255,255,.62)'; g.fillText(hr + 'h', X(hr), T + ph + 16); }
      // áreas apiladas
      const base = nx.map(() => 0);
      series.forEach(s => {
        const Y = (v: number) => T + ph - (ph * v) / nice;
        g.beginPath();
        nx.forEach((hr, i) => { const y = Y(base[i] + s.v[i]); if (i) g.lineTo(X(hr), y); else g.moveTo(X(hr), y); });
        for (let i = nx.length - 1; i >= 0; i--) g.lineTo(X(nx[i]), Y(base[i]));
        g.closePath(); g.fillStyle = s.c; g.fill();
        nx.forEach((_, i) => { base[i] += s.v[i]; });
      });
      if (hora >= x0 && hora <= x1) { g.strokeStyle = 'rgba(255,255,255,.5)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(hora), T); g.lineTo(X(hora), T + ph); g.stroke(); g.setLineDash([]); }
    }
    g.textAlign = 'left'; let lx = L;
    series.forEach(s => { g.fillStyle = s.c; g.fillRect(lx, 4, 10, 10); g.fillStyle = '#fff'; g.fillText(s.n, lx + 14, 13); lx += g.measureText(s.n).width + 34; });
  }, [w, alto, mode, day, yearRes, hora]);
  return <><div className="lbl">{title}</div><canvas ref={ref} className="chart" /></>;
}

function Detail() {
  const { lay, instant, fdiff } = useSim();
  const selModule = useStore(s => s.selModule), day = useStore(s => s.day), yearRes = useStore(s => s.yearRes), mes = useStore(s => parseFecha(s.fecha).m);
  const m = lay.modules[selModule];
  if (!m) return <p className="note">Haz clic en un módulo (3D o tabla) para ver su detalle.</p>;
  const r = instant?.[selModule];
  return (
    <p className="note">
      <b className="am">Módulo {m.id}</b> · {m.portrait ? 'vertical' : 'horizontal'} · difusa bloqueada {pct(difusaMes(fdiff, selModule, mes))}
      {r && <><br />Instante: substrings al {r.Isub.map(I => Math.round((100 * I) / Math.max(1e-9, r.Gref)) + '%').join(' / ')} de su corriente sin sombra</>}
      {day && day.mods[selModule] && <><br />Día: pérdida eléctrica {pct(day.mods[selModule].perdElec)}</>}
      {yearRes && yearRes.mods[selModule] && <> · Año ({yearRes.fuente}): {pct(yearRes.mods[selModule].perdElec)}</>}
    </p>
  );
}

export default function Results() {
  const { lay, fdiff, es } = useSim();
  const mode = useStore(s => s.mode), set = useStore(s => s.set), busy = useStore(s => s.busy), error = useStore(s => s.error), stale = useStore(s => s.stale);
  const selModule = useStore(s => s.selModule), tab = useStore(s => s.tab), yearRes = useStore(s => s.yearRes), day = useStore(s => s.day);
  const { rows, have: hay } = useRows(), resH = useStore(s => s.resH), pend = useStore(s => s.project.plano?.pendientes), instanteVisto = useStore(s => s.instanteVisto);
  // los resultados se ven solo en Simulación y después de simular (el instante también se simula con un botón)
  const have = hay && (mode !== 'instante' || instanteVisto);
  useEffect(() => { if (tab !== 'simular' && instanteVisto) set({ instanteVisto: false }); }, [tab, instanteVisto, set]);
  const [sort, setSort] = useState<{ k: keyof RowT; d: number } | null>(null);
  const list = useMemo(() => {
    if (!sort) return rows;
    // los módulos sin dato (sin string o fuera de ventana) van siempre al final
    return [...rows].sort((x, y) => {
      if (sort.k === 'id') return sort.d * (x.i - y.i);
      const a = x[sort.k] as number, b = y[sort.k] as number;
      return Number.isNaN(a) || Number.isNaN(b) ? +Number.isNaN(a) - +Number.isNaN(b) : sort.d * (a - b);
    });
  }, [rows, sort]);

  const ctx = { lay, fdiff, es };

  let kpis: [string, string, string][] = [];
  if (have && rows.length) {
    if (mode === 'instante') {
      const avg = (k: 'a' | 'b') => rows.reduce((s, r) => s + r[k], 0) / rows.length, worst = rows.reduce((a, b) => (b.b > a.b ? b : a));
      kpis = [['Área sombreada', pct(avg('a')), 'promedio'], ['Pérdida eléctrica', pct(avg('b')), 'promedio'], ['Con sombra', `${rows.filter(r => r.a > 0).length}/${rows.length}`, 'módulos'], ['Peor módulo', worst.id, pct(worst.b)]];
    } else {
      const R = (mode === 'dia' ? day : yearRes)!, W = R.mods.reduce((s, r) => s + r.Gtot, 0) || 1;
      const wavg = (k: 'sombraDirecta' | 'perdIrr' | 'perdElec') => R.mods.reduce((s, r) => s + r[k] * r.Gtot, 0) / W;
      const worst = rows.reduce((a, b) => (b.c > a.c ? b : a));
      const pt = R.elec && perdidaTotal(R.elec);
      kpis = [['Pérdida total', pt ? pct(pt.total) : '—', 'energía, en strings'], ['Sombra directa', pct(wavg('sombraDirecta')), 'luz directa tapada'], ['Pérdida irradiancia', pct(wavg('perdIrr')), 'directa + difusa'], ['Pérdida eléctrica', pct(wavg('perdElec')), 'cada módulo solo'], ['Peor módulo', worst.id, pct(worst.c)]];
    }
  }
  const colorKey = mode === 'instante' ? 'a' : 'c';
  // Fuera de Simulación solo se muestra el diagrama solar; los resultados aparecen ahí, al simular.
  if (tab !== 'simular') return (
    <section className="res solo">
      <div className="col"><div className="tabs"><span className="lbl">Diagrama solar · trayectorias del sol y lo que lo tapa</span><BigSunChart /></div><SunChart height={Math.max(168, resH - 62)} /></div>
    </section>
  );
  const run = () => (mode === 'anio' ? analyzeYear(ctx) : analyzeDay(ctx));
  return (
    <section className="res">
      <div className="col">
        <div className="tabs">
          <Seg value={mode} options={[['instante', 'Instante'], ['dia', 'Día'], ['anio', 'Año']]} onChange={m => set({ mode: m })} />
          {mode !== 'instante' ? <button className="btn pri sm" onClick={run} disabled={busy != null}>{have ? 'Volver a simular' : 'Simular'} {mode === 'dia' ? 'día' : 'año'}</button>
            : !have && <button className="btn pri sm" onClick={() => set({ instanteVisto: true })}>Simular instante</button>}
        </div>
        {busy != null && <div className="prog"><div style={{ width: `${Math.round(busy * 100)}%` }} /></div>}
        {error && <div className="warn">⚠ {error}</div>}
        {!have && <div className="stale">Aún no hay resultados {mode === 'instante' ? 'del instante' : mode === 'dia' ? 'del día' : 'del año'}: presiona “Simular”.{mode === 'instante' ? ' Después se actualizan solos al mover la hora.' : ''}</div>}
        {have && stale && mode !== 'instante' && <div className="warn">⚠ Resultados desactualizados: la geometría o la configuración cambió desde la última simulación. Vuelve a simular el {mode === 'dia' ? 'día' : 'año'}.</div>}
        {have && mode !== 'instante' && !!pend?.length && <div className="warn"><b>Preliminar.</b> Quedan {pend.length} supuesto(s) por confirmar: {pend.map(p => p.texto.split(':')[0].toLowerCase()).filter((t, i, a) => a.indexOf(t) === i).join(', ')}.</div>}
        <div className="kpis">{kpis.map(([k, v, s]) => <div className="kpi" key={k}><div className="k">{k}</div><div className="v">{v}</div><div className="s">{s}</div></div>)}</div>
        {have && <table>
          <thead><tr>{[{ k: 'id' as const, t: 'Módulo', tip: undefined as string | undefined }, ...COLS[mode]].map(c => {
            const k = c.k;
            return <th key={c.t} title={c.tip} onClick={() => setSort(s => (s?.k === k ? { k, d: -s.d } : { k, d: k === 'id' ? 1 : -1 }))}>{c.t}{c.tip ? ' ⓘ' : ''}{sort?.k === k ? (sort.d > 0 ? ' ▲' : ' ▼') : ''}</th>;
          })}</tr></thead>
          <tbody>{list.map(r => (
            <tr key={r.i} className={r.i === selModule ? 'sel' : ''} onClick={() => set({ selModule: r.i })}>
              <td><span className="chip" style={{ background: heat(r[colorKey]) }} />{r.id}{r.arrastra && <span className="drag" title="El costo en el string supera a su pérdida propia: este módulo arrastra a los demás de su string.">⚠</span>}</td>
              {COLS[mode].map(c => {
                const nota = c.kwh && Number.isNaN(r[c.k]) ? r.nota : undefined;
                return <td key={c.k} title={nota === FUERA ? TIP_FUERA : undefined} className={nota ? 'sindato' : c.k === 'f' && r.f < 0 ? 'neg' : undefined}>{nota ?? fmtCell(c, r[c.k])}</td>;
              })}
            </tr>))}</tbody>
        </table>}
      </div>
      <div className="col">{have ? <RightPanel elec={(mode === 'dia' ? day?.elec : mode === 'anio' ? yearRes?.elec : null) ?? null} periodo={mode === 'dia' ? 'día' : 'año'} />
        : <><div className="tabs"><span className="lbl">Diagrama solar · trayectorias del sol y lo que lo tapa</span><BigSunChart /></div><SunChart height={Math.max(168, resH - 62)} /></>}</div>
    </section>
  );
}

const kwh = (x: number) => (x >= 100 ? x.toFixed(0) : x.toFixed(1));
function RightPanel({ elec, periodo }: { elec: ElecResult | null; periodo: string }) {
  const [tab, setTab] = useState<'grafico' | 'energia' | 'panel' | 'strings' | 'solar'>('grafico');
  const resH = useStore(s => s.resH);
  return (
    <>
      <div className="tabs">
        <Seg value={tab} options={[['grafico', 'Gráfico'], ['energia', 'Energía mensual'], ['panel', 'Con / sin un panel'], ['strings', 'Strings y optimizadores'], ['solar', 'Diagrama solar']]} onChange={setTab} />
        {tab === 'solar' && <BigSunChart />}
      </div>
      {tab === 'solar' ? <SunChart height={Math.max(170, resH - 60)} /> : tab === 'panel' ? <CompararPanel elec={elec} periodo={periodo} /> : tab === 'grafico' ? <><Chart /><Detail /></> : tab === 'energia' ? <EnergiaMensual /> : <ElecPanel elec={elec} periodo={periodo} />}
    </>
  );
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const fmtKwh = (x: number) => Math.round(x).toLocaleString('es-CL');
/**
 * Energía mes a mes del año simulado: la energía AC con sombra y las pérdidas del sistema (paso Simular).
 * Barras con tooltip al pasar el mouse y tabla con el desglose.
 */
function EnergiaMensual() {
  const yearRes = useStore(s => s.yearRes), margen = useStore(s => s.project.elec.perdidas.margen), setMargen = useStore(s => s.setMargen);
  const kwp = useStore(s => s.project.modulo.pmax) / 1000, { rs, lay } = useSim();
  const enString = rs.strings.flatMap(s => s.mods), nMods = enString.length;
  const ref = useRef<HTMLCanvasElement>(null), [w, setW] = useState(400), [alto, setAlto] = useState(160), [hov, setHov] = useState(-1);
  useEffect(() => { const ro = new ResizeObserver(e => { setW(e[0].contentRect.width); setAlto(e[0].contentRect.height); }); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, [yearRes]);
  const m = yearRes?.months, ok = !!m && m.some(x => x.kwh > 0);
  const neto = m ? m.map(x => x.ac ?? x.kwh) : [], total = neto.reduce((a, b) => a + b, 0);
  const pr = yearRes && yearRes.irr.length === lay.modules.length ? prMensual(yearRes, enString, kwp) : null;
  const L = 46, T = 14, B = 22;
  useEffect(() => {
    const cv = ref.current; if (!cv || !ok) return;
    const dpr = window.devicePixelRatio || 1, h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext('2d')!; g.scale(dpr, dpr); g.clearRect(0, 0, w, h); g.font = '11px Poppins, Arial';
    const pw = w - L - 12, ph = h - T - B, vmax = Math.max(...neto) * 1.12;
    const paso = [1, 2, 5].flatMap(k => [1, 10, 100, 1000, 10000].map(e => k * e)).sort((a, b) => a - b).find(x => vmax / x <= 5) ?? 10000;
    const top = Math.ceil(vmax / paso) * paso;
    g.strokeStyle = 'rgba(105,128,144,.38)'; g.textAlign = 'right';
    for (let v = 0; v <= top; v += paso) {
      const y = T + ph - (ph * v) / top; g.beginPath(); g.moveTo(L, y + 0.5); g.lineTo(L + pw, y + 0.5); g.stroke();
      g.fillStyle = 'rgba(255,255,255,.62)'; g.fillText(fmtKwh(v), L - 6, y + 4);
    }
    const bw = pw / 12, imax = neto.indexOf(Math.max(...neto)), imin = neto.indexOf(Math.min(...neto));
    g.textAlign = 'center';
    neto.forEach((v, i) => {
      const x = L + bw * i + bw * 0.2, bh = (ph * v) / top, y = T + ph - bh, r = Math.min(4, bw * 0.3, bh);
      g.fillStyle = hov < 0 || hov === i ? '#FAB704' : 'rgba(250,183,4,.55)';
      g.beginPath(); g.moveTo(x, T + ph); g.lineTo(x, y + r); g.arcTo(x, y, x + r, y, r); g.lineTo(x + bw * 0.6 - r, y); g.arcTo(x + bw * 0.6, y, x + bw * 0.6, y + r, r); g.lineTo(x + bw * 0.6, T + ph); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,.62)'; g.fillText(MESES[i][0], L + bw * (i + 0.5), T + ph + 15);
      // solo se rotulan el mes de más y el de menos energía (el resto, en el tooltip y la tabla)
      if (i === imax || i === imin) { g.fillStyle = '#fff'; g.font = '9px Poppins, Arial'; g.fillText(fmtKwh(v), L + bw * (i + 0.5), y - 4); g.font = '11px Poppins, Arial'; }
    });
  }, [w, alto, ok, hov, yearRes]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ok || !m) return <p className="note">{yearRes ? 'No hay energía para mostrar: asigna los módulos a strings (paso Eléctrico) y vuelve a simular el año.' : 'Simula el año (botón «Simular año» a la izquierda) para ver la energía mes a mes.'}</p>;
  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), i = Math.floor(((e.clientX - r.left - L) / (r.width - L - 12)) * 12);
    setHov(i >= 0 && i < 12 ? i : -1);
  };
  const H = hov >= 0 ? m[hov] : null;
  return (
    <>
      <div className="enhead">
        <div className="lbl">ENERGÍA AC MENSUAL (kWh) · {yearRes!.fuente} · esperada <b className="am">{fmtKwh(total)} kWh/año</b>{nMods ? <> · {fmtKwh(total / (nMods * kwp))} kWh/kWp</> : null}{pr ? <> · PR {pct(pr.anual)}</> : null}</div>
        <div className="perd" title="Margen de incertidumbre del modelo y de los supuestos. No es una pérdida física: no entra en la cadena de pérdidas.">
          <Num label="Margen" unit="%" value={+(margen * 100).toFixed(2)} step={1} min={0} max={30} onChange={v => setMargen(v / 100)} />
          <span>Conservadora <b>{fmtKwh(total * (1 - margen))} kWh/año</b></span>
        </div>
      </div>
      <div className="enwrap">
        <canvas ref={ref} className="chart" onMouseMove={onMove} onMouseLeave={() => setHov(-1)} />
        {H && <div className="entip" style={{ left: Math.min(w - 170, Math.max(0, L + ((w - L - 12) / 12) * (hov + 0.5) - 80)) }}>
          <b>{MESES[hov]}</b> · <b className="am">{fmtKwh(neto[hov])} kWh</b><br />
          Sin sombra {fmtKwh(H.ref)} · sombra −{fmtKwh(H.ref - H.kwh)}<br />
          Pérdidas del sistema −{fmtKwh(H.kwh - neto[hov])}
        </div>}
      </div>
      <table className="scen enmes"><thead><tr><th>kWh</th>{MESES.map(x => <th key={x}>{x}</th>)}<th>Año</th></tr></thead><tbody>
        <tr><td>Sin sombra</td>{m.map((x, i) => <td key={i}>{fmtKwh(x.ref)}</td>)}<td>{fmtKwh(m.reduce((a, x) => a + x.ref, 0))}</td></tr>
        <tr><td>Con sombra</td>{m.map((x, i) => <td key={i}>{fmtKwh(x.kwh)}</td>)}<td>{fmtKwh(m.reduce((a, x) => a + x.kwh, 0))}</td></tr>
        <tr className="act"><td>AC final</td>{neto.map((x, i) => <td key={i}>{fmtKwh(x)}</td>)}<td>{fmtKwh(total)}</td></tr>
        {pr && <tr><td title="E_AC / (H_plano · kWp): H_plano es la irradiación en el plano sin sombra">PR ⓘ</td>{pr.mes.map((x, i) => <td key={i}>{(100 * x).toFixed(1)}</td>)}<td>{(100 * pr.anual).toFixed(1)}</td></tr>}
        <tr><td title={`Esperada × (1 − ${(margen * 100).toFixed(1)} %)`}>Conservadora ⓘ</td>{neto.map((x, i) => <td key={i}>{fmtKwh(x * (1 - margen))}</td>)}<td>{fmtKwh(total * (1 - margen))}</td></tr>
      </tbody></table>
      <p className="note">«Sin sombra» y «Con sombra»: energía DC de los módulos en strings, con IAM, suciedad y temperatura. «AC final» (esperada) descuenta además, hora a hora, mismatch de fabricación, LID, cables, inversor (eficiencia y recorte) y disponibilidad; varias son supuestos a calibrar (paso Simular → Pérdidas del sistema). PR = E_AC / (H_plano · kWp). «Conservadora» = esperada × (1 − margen): es un <b>margen de incertidumbre, no una pérdida física</b>, y se cambia sin volver a simular.</p>
    </>
  );
}

/** Botón "Ampliar" que abre el diagrama solar grande en una ventana (Esc o clic fuera para cerrar). */
function BigSunChart() {
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (!big) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setBig(false); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [big]);
  return (
    <>
      <button className="btn ter sm" onClick={() => setBig(true)}>Ampliar</button>
      {big && (
        <div className="modal" onClick={() => setBig(false)}>
          <div className="modalbox" onClick={e => e.stopPropagation()}>
            <div className="modalhead"><span className="lbl">Diagrama solar · trayectorias del sol y sombras</span><button className="btn sec sm" onClick={() => setBig(false)}>Cerrar</button></div>
            <SunChart height={420} />
            <p className="note">Cada curva es la trayectoria del sol el día 21 del mes; las líneas punteadas unen la misma hora a lo largo del año. La zona gris es lo que tapa el sol (casa, objetos y otros campos) visto desde el módulo indicado: cuando la curva del sol pasa por la zona gris, ese módulo queda a la sombra.</p>
          </div>
        </div>
      )}
    </>
  );
}

/** Explicación de cada fila física de la cadena completa (las de sombra usan CADENA). */
const TIP_FILA: Record<string, string> = {
  iam: 'Luz que el vidrio refleja según el ángulo de incidencia (IAM ASHRAE, b0 = 0,05).',
  soil: 'Suciedad sobre los módulos, por mes (supuesto a calibrar).',
  temp: 'Celdas sobre 25 °C: Tc = Ta + 0,9·G·(1 − η)/Uc con la irradiancia de cada módulo y el Uc de su campo.',
  mm: 'Diferencias de potencia entre módulos de fábrica (supuesto).',
  lid: 'Degradación inicial (LID) y anual según el año de operación (supuesto).',
  cdc: 'Pérdida en cables DC: el % indicado a potencia STC, menos con poca potencia (∝ P²) (supuesto).',
  inv: 'Eficiencia del inversor (supuesto mientras falte la de la ficha Huawei).',
  clip: 'La potencia AC no supera la del inversor: lo que sobra en las horas de más sol se pierde.',
  cac: 'Pérdida en cables AC, como los DC (supuesto).',
  disp: 'Horas sin producir por fallas o mantención (supuesto).',
};
/**
 * Cadena completa de la configuración actual: de la energía DC a 25 °C con la irradiancia en el plano a la energía AC,
 * paso a paso. % del inicial (las filas se suman a la pérdida total) y % del paso anterior (como lo muestra PV*SOL).
 */
function Cadena({ elec, periodo }: { elec: ElecResult; periodo: string }) {
  const { ini, filas, fin } = cadenaCompleta(elec), sombra = new Map(CADENA.map(c => [c.k as string, c]));
  const P = (x: number) => (ini > 0 ? x / ini : 0);
  return (
    <>
      <div className="lbl" style={{ marginTop: 10 }}>Cadena de pérdidas · {periodo} · configuración actual</div>
      <table className="scen"><thead><tr><th>Paso</th><th>kWh</th><th title="Fracción de la energía inicial: las filas se suman a la pérdida total">% del inicial</th><th title="Fracción de la energía del paso anterior (como el diagrama de flujo de energía de PV*SOL)">% paso ant.</th></tr></thead><tbody>
        <tr><td title="Cada módulo en su MPP a 25 °C con la irradiancia en el plano, sin sombra cercana, IAM ni suciedad (con el horizonte lejano, si se cargó)">Irradiancia en el plano → DC a 25 °C ⓘ</td><td>{kwh(ini)}</td><td>—</td><td>—</td></tr>
        {filas.map((f, i) => {
          const ant = i ? filas[i - 1].kwh : ini, c = sombra.get(f.k);
          const tip = c ? `${c.tip}\nEquivale en PV*SOL a: ${c.pvsol}` : TIP_FILA[f.k];
          return <tr key={f.k} className={f.tipo === 'supuesto' ? 'sup' : undefined}><td title={tip}>{c && <span className="chip" style={{ background: c.color }} />}− {f.nombre}{f.tipo === 'supuesto' ? '*' : ''} ⓘ</td>
            <td>{kwh(f.kwh)}</td><td>{pct(P(ant - f.kwh))}</td><td>{pct(ant > 0 ? 1 - f.kwh / ant : 0)}</td></tr>;
        })}
        <tr className="act"><td>= Energía AC</td><td>{kwh(fin)}</td><td><b>{pct(P(ini - fin))}</b></td><td></td></tr>
      </tbody></table>
      <p className="note">* Supuesto a calibrar con la producción real (paso Simular → Pérdidas del sistema; inversor en el paso Eléctrico). Las 4 filas con color son la cadena de sombra: para compararlas con PV*SOL, compara su «Sombreado», «Sombreado parcial específico del módulo», «Mismatch (configuración/sombreado)» y «rango de tensión MPP» (pasa el mouse sobre cada una).</p>
    </>
  );
}

function ElecPanel({ elec, periodo }: { elec: ElecResult | null; periodo: string }) {
  const { lay, rs, fdiff, es } = useSim();
  const { setElec } = useStore.getState(), set = useStore(s => s.set), busy = useStore(s => s.busy);
  const optimizados = useStore(s => s.project.elec.optimizados), rec = useStore(s => s.rec), recStale = useStore(s => s.recStale);
  const bloqueado = rs.compat.nivel === 'bloqueado';
  const key = (i: number) => lay.modules[i]?.key, idOf = (k: string) => lay.modules.find(m => m.key === k)?.id ?? k;
  const recOk = !!rec && !recStale;
  // escenarios: de la recomendación (misma corrida del año completo) o, si no hay, del análisis de Día/Año
  const E = recOk ? { ...rec!.esc, fuente: `año completo · ${rec!.fuente}`, per: 'año' }
    : elec ? { ref: elec.ref, noOpt: elec.noOpt, actual: elec.actual, rec: NaN, allOpt: elec.allOpt, fuente: '', per: periodo } : null;
  const nOpt = rs.optimized.length;
  const scen: [string, number, string, string?][] = E ? [
    ['Sin sombra (referencia)', E.ref, ''],
    ['Sin optimizadores', E.noOpt, ''],
    [nOpt ? `Configuración actual (${nOpt} optimizador${nOpt > 1 ? 'es' : ''})` : 'Configuración actual (sin optimizadores)', E.actual, 'act'],
    [rec ? `Recomendada (${rec.pasos.length} optimizador${rec.pasos.length === 1 ? '' : 'es'})` : 'Recomendada', E.rec, 'rec', bloqueado ? 'no aplica' : recOk ? undefined : 'calcula la recomendación'],
    ['Optimizadores en todos', E.allOpt, '', bloqueado ? 'no aplica' : undefined],
  ] : [];
  const pendientes = rec ? rec.keys.filter(k => !optimizados.includes(k)) : [];
  const recRem = elec ? elec.mods.map((m, i) => ({ i, g: m.removeGain, own: m.ref, fuera: m.fuera })).filter(x => rs.stringOf[x.i] >= 0 && x.own > 0 && !x.fuera)
    .map(x => ({ ...x, frac: -x.g / x.own })).filter(x => x.frac < 0.6).sort((a, b) => a.frac - b.frac).slice(0, 5) : [];
  // strings en los que sacar un módulo los deja bajo el mínimo del MPPT: ahí no se evalúa eliminar
  const fuera = elec ? elec.strings.map((s, si) => ({ s, mods: elec.mods.map((m, i) => ({ m, i })).filter(x => x.m.s === si && x.m.fuera).map(x => lay.modules[x.i]?.id) })).filter(x => x.mods.length) : [];
  return (
    <div className="elec">
      {!E && <p className="note">Simula el día o el año para comparar configuraciones, o calcula directamente la recomendación de optimizadores (año).</p>}
      {E && <>
        <div className="lbl">Energía DC del {E.per} por escenario{E.fuente ? ` · ${E.fuente}` : ''}</div>
        <table className="scen"><thead><tr><th>Escenario</th><th>kWh/{E.per}</th><th>Pérdida</th></tr></thead><tbody>
          {scen.map(([n, e, c, na]) => <tr key={c + n} className={c}><td>{n}</td>
            {na || Number.isNaN(e) ? <td colSpan={2} className="na">{na ?? '—'}</td>
              : <><td>{kwh(e)}</td><td>{e === E.ref ? '—' : pct(1 - e / (E.ref || 1))}</td></>}</tr>)}
        </tbody></table>
        {recOk && elec && periodo === 'año' && Math.abs(elec.actual - rec!.esc.actual) > 0.01 * elec.actual &&
          <p className="note">La simulación del año ({kwh(elec.actual)} kWh) usó otra configuración o clima: los escenarios de arriba son los de la recomendación.</p>}
      </>}
      {elec && <Cadena elec={elec} periodo={periodo} />}
      {elec && <>
        <div className="lbl" style={{ marginTop: 10 }}>Strings · {periodo} · pérdidas en % de su energía sin sombra</div>
        <table><thead><tr><th>String</th><th>Mód.</th><th>MPPT</th><th>kWh</th>
          <th title={CADENA[0].tip}>Irrad. ⓘ</th><th title={CADENA[1].tip}>Eléc. módulo ⓘ</th>
          <th title="Mismatch entre módulos + ventana/seguimiento del MPPT. Con varios strings en un MPPT se reparte según la corriente de cada uno en el punto de operación.">String + MPPT ⓘ</th>
          <th>Total</th><th title="Voltaje del MPPT en el instante de mayor potencia del string, corregido por temperatura">Vmp pico</th></tr></thead>
          <tbody>{elec.strings.map(s => { const r = s.ref || 1; return <tr key={s.name}><td>{s.name}</td><td>{s.n}</td><td>{s.mppt + 1}</td><td>{kwh(s.actual)}</td>
            <td>{pct((s.ref - s.irr) / r)}</td><td>{pct((s.irr - s.modMpp) / r)}</td><td>{pct((s.modMpp - s.actual) / r)}</td><td><b>{pct(1 - s.actual / r)}</b></td><td>{s.vmpMax.toFixed(0)} V</td></tr>; })}</tbody></table>
      </>}
      {rs.avisos.map(a => <div key={a} className="warn">⚠ {a}</div>)}

      <div className="lbl" style={{ marginTop: 10 }}>Recomendación de optimizadores</div>
      {bloqueado ? <div className="warn">⚠ El optimizador elegido no es compatible con este panel: {rs.compat.motivos.join('; ')}.</div> : <>
        {rs.compat.nivel === 'limite' && rs.compat.motivos.map(m => <div key={m} className="warn">⚠ Al límite: {m}</div>)}
        <div className="addrow">
          <button className="btn pri sm" disabled={busy != null} onClick={() => analyzeRec({ lay, fdiff, es })}>{rec ? 'Recalcular recomendación' : 'Calcular recomendación'}</button>
        </div>
        {!rec && <p className="note">Agrega optimizadores de a uno, donde más energía anual recuperan, hasta que la ganancia baje del umbral (paso Eléctrico → Optimizador). Busca con el año reducido y confirma con el año completo.</p>}
        {rec && recStale && <div className="warn">⚠ La recomendación está desactualizada: cambió la geometría o la configuración. Recalcúlala.</div>}
        {rec && <>
          {rec.pasos.map((x, j) => {
            const k = rec.keys[j], hecho = optimizados.includes(k);
            return <div className="rec" key={k}><span><b>Optimizador en módulo {idOf(k)}</b>: +{kwh(x.gain)} kWh/año{hecho ? ' · ✓ aplicado' : ''}</span></div>;
          })}
          {!rec.pasos.length && <p className="note">Ningún optimizador supera el umbral{rec.siguiente ? ` (el mejor, en ${lay.modules[rec.siguiente.mi]?.id}, recupera ${kwh(rec.siguiente.gain)} kWh/año)` : ''}.</p>}
          {rec.pasos.length > 0 && rec.siguiente && <p className="note">El siguiente candidato ({lay.modules[rec.siguiente.mi]?.id}) recuperaría {kwh(rec.siguiente.gain)} kWh/año: bajo el umbral.</p>}
          <p className="note">Umbral: {kwh(rec.umbral)} kWh/año por optimizador · energía anual sin sombra de un módulo ≈ {kwh(rec.refMod)} kWh. Ganancias del año reducido (3 días por mes, 15 min).</p>
          {rec.pasos.length > 0 && <div className="addrow">
            <button className="btn sec sm" disabled={recStale} onClick={() => setElec({ optimizados: [...rec.keys] })} title="Deja exactamente los optimizadores recomendados">Aplicar recomendación</button>
            <button className="btn ter sm" disabled={recStale || !pendientes.length} title="Agrega el siguiente optimizador de la lista, en orden"
              onClick={() => { const k = pendientes[0]; setElec({ optimizados: [...optimizados, k] }); const i = lay.modules.findIndex(m => m.key === k); if (i >= 0) set({ selModule: i }); }}>
              Aplicar uno por uno{pendientes.length ? ` (${idOf(pendientes[0])})` : ''}</button>
          </div>}
        </>}
      </>}

      {(recRem.length > 0 || fuera.length > 0) && <div className="lbl" style={{ marginTop: 10 }}>Módulos que conviene evaluar</div>}
      {recRem.map(x => (
        <div className="rec" key={'r' + x.i}><span><b>{x.g > 0 ? 'Eliminar' : 'Evaluar eliminar'} {lay.modules[x.i].id}</b>: {x.g > 0 ? '+' : '−'}{kwh(Math.abs(x.g))} kWh/{periodo} — aporta solo {pct(Math.max(0, x.frac))} de lo que daría sin sombra</span>
          <button className="btn ter" onClick={() => { setElec({ excluidos: [...useStore.getState().project.elec.excluidos, key(x.i)] }); set({ selModule: x.i }); }}>Excluir</button></div>))}
      {fuera.map(x => <div className="rec" key={'f' + x.s.name} title={TIP_FUERA}><span><b>{x.s.name}: string fuera de ventana MPPT</b> al sacar un módulo ({x.mods.join(', ')}). No se evalúa eliminarlos: el string necesita más módulos para alcanzar el voltaje mínimo.</span></div>)}
      <p className="note">Optimizador modelado tipo «buck»: entrega su MPP × η (con tope en su potencia máxima) cuando la corriente del string es mayor o igual a su Impp. «Optimizadores en todos» se calcula como el string con optimizadores en cada módulo, respetando la ventana del MPPT.</p>
    </div>
  );
}
