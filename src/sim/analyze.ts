// Lanzar los análisis de Día / Año en el Web Worker (lo usan el paso "Simular" y el panel de resultados).
import type { PerfilHorizonte, Project, Weather } from '../engine/project';
import type { DayResult, YearResult } from '../engine/sim';
import type { EscenariosInforme } from '../engine/escenarios';
import type { RecResult } from '../engine/recommend';
import { parseWeather } from '../engine/weather';
import { useStore, type Mode } from '../store';
import { parseFecha, type SimCtx } from './useSim';

let worker: Worker | null = null;
function runWorker<T = DayResult | YearResult>(msg: unknown, onProgress: (f: number) => void): Promise<T> {
  worker?.terminate();
  worker = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    worker!.onmessage = e => {
      if (e.data.type === 'progress') onProgress(e.data.f);
      else if (e.data.type === 'done') resolve(e.data.result);
      else reject(new Error(e.data.message));
    };
    worker!.postMessage(msg);
  });
}

/** Mensaje para el usuario cuando falla una consulta a PVGIS (503 = PVGIS en mantención). */
const errorPvgis = (que: string, status: number) => new Error(status === 503 ? `PVGIS está fuera de servicio y no entregó ${que}. Mientras tanto, usa un archivo del Explorador Solar.` : `No se pudo obtener ${que} de PVGIS (${status}). En desarrollo local usa "vercel dev".`);

async function fetchPvgis(lat: number, lon: number, tz: number): Promise<Weather> {
  const r = await fetch(`/api/pvgis?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`);
  if (!r.ok) throw errorPvgis('el clima', r.status);
  const w = parseWeather(await r.text(), 'PVGIS', { lat, lon, tz });
  return { ...w, nombre: `PVGIS ${lat.toFixed(2)}, ${lon.toFixed(2)}`, fuente: 'PVGIS TMY' };
}

/** Año típico de PVGIS 5.3 sin horizonte, para la simulación rápida (el horizonte se descuenta aparte). */
export async function fetchPvgisRapida(lat: number, lon: number): Promise<Weather> {
  const r = await fetch(`/api/pvgis?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&rapida=1`);
  if (!r.ok) throw errorPvgis('el clima', r.status);
  const t = await r.text(), base = (JSON.parse(t) as { base?: string }).base, w = parseWeather(t, 'PVGIS', { lat, lon, tz: 0 });
  return { ...w, fuente: `PVGIS 5.3, año típico${base ? ` (${base})` : ''}` };
}

/** Perfil de horizonte lejano de PVGIS para las coordenadas (azimut 0 = norte, horario). */
export async function fetchHorizonte(lat: number, lon: number): Promise<PerfilHorizonte> {
  const r = await fetch(`/api/horizon?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`);
  if (!r.ok) throw errorPvgis('el horizonte', r.status);
  const j = await r.json();
  if (!Array.isArray(j.az) || !Array.isArray(j.el) || j.az.length !== j.el.length || j.az.length < 4) throw new Error('Respuesta de horizonte inválida.');
  return { fuente: String(j.fuente ?? 'PVGIS'), lat, lon, az: j.az.map(Number), el: j.el.map(Number) };
}

type Ctx = Pick<SimCtx, 'lay' | 'fdiff' | 'es'>;

function params() {
  const s = useStore.getState(), site = s.project.site;
  return { sp: { lat: site.lat, lon: site.lon, tz: site.tz, albedo: site.albedo, sub: s.sub, soil: s.project.elec.perdidas.suciedad, horizon: site.horizonte ?? null }, ...parseFecha(s.fecha) };
}

// Al terminar, el visor pasa solo al mapa de color del análisis. Si la geometría cambió mientras se
// calculaba, el resultado nace desactualizado; el otro análisis, si estaba desactualizado, se descarta.
function done(patch: { day: DayResult } | { yearRes: YearResult }, mode: Mode, p0: Project) {
  if (useStore.getState().project.id !== p0.id) return; // se abrió otro proyecto mientras se calculaba
  const st = useStore.getState(), other = mode === 'dia' ? { yearRes: null } : { day: null };
  st.set({ ...patch, ...(st.stale ? other : {}), mode, stale: st.project !== p0 });
}

export async function analyzeDay({ lay, fdiff, es }: Ctx) {
  const set = useStore.getState().set, { sp, y, m, d } = params(), p0 = useStore.getState().project;
  set({ busy: 0.3, error: null });
  try { const res = await runWorker({ job: 'dia', lay, fdiff, sp, es, y, m, d }, f => set({ busy: f })); done({ day: res as DayResult }, 'dia', p0); }
  catch (e) { set({ error: String((e as Error).message) }); } finally { set({ busy: null }); }
}

/** Clima anual según la opción elegida (archivo, PVGIS o null = cielo despejado). */
async function climaAnual(): Promise<Weather | null> {
  const st = useStore.getState(), { sp } = params();
  if (st.clima === 'archivo') {
    const clima = st.project.clima ?? null;
    if (!clima) throw new Error('Carga primero un archivo de clima (paso Simular → Datos de clima).');
    return clima;
  }
  if (st.clima === 'pvgis') {
    const key = `${sp.lat.toFixed(3)},${sp.lon.toFixed(3)}`;
    const clima = st.pvgisCache?.key === key ? st.pvgisCache.w : await fetchPvgis(sp.lat, sp.lon, sp.tz);
    st.set({ pvgisCache: { key, w: clima } });
    return clima;
  }
  return null;
}

/** Recomendación de optimizadores (voraz sobre el año reducido, confirmada con el año completo). */
export async function analyzeRec({ lay, fdiff, es }: Ctx) {
  const st = useStore.getState(), set = st.set, { sp, y } = params(), p0 = st.project;
  set({ busy: 0.02, error: null });
  try {
    const clima = await climaAnual();
    const res = await runWorker<RecResult>({ job: 'recomendar', lay, fdiff, sp, es, y, clima, umbral: p0.elec.umbral }, f => set({ busy: f }));
    if (useStore.getState().project.id === p0.id) set({ rec: { ...res, keys: res.pasos.map(x => lay.modules[x.mi].key) }, recStale: useStore.getState().project !== p0 });
  } catch (e) { set({ error: String((e as Error).message) }); } finally { set({ busy: null }); }
}

export async function analyzeYear({ lay, fdiff, es }: Ctx) {
  const st = useStore.getState(), set = st.set, { sp, y } = params(), p0 = st.project;
  set({ busy: 0.02, error: null });
  try {
    const clima = await climaAnual();
    const res = await runWorker({ job: 'anio', lay, fdiff, sp, es, y, clima }, f => set({ busy: f }));
    done({ yearRes: res as YearResult }, 'anio', p0);
  } catch (e) { set({ error: String((e as Error).message) }); } finally { set({ busy: null }); }
}

/** Escenarios AC del informe, con el mismo clima de la simulación vigente (año de `perd`, pérdida por módulo). conOpt: evaluar optimizadores. */
export async function analyzeEscenarios({ lay, fdiff, es }: Ctx, perd: number[], bloqueado: boolean, real: boolean, conOpt: boolean, onProgress: (f: number) => void): Promise<EscenariosInforme> {
  const { sp, y } = params(), clima = real ? await climaAnual() : null;
  if (real && !clima) throw new Error('El clima elegido cambió desde la simulación: vuelve a simular el año.');
  return runWorker<EscenariosInforme>({ job: 'escenarios', lay, fdiff, sp, es, y, clima, umbral: useStore.getState().project.elec.umbral, perd, bloqueado, conOpt }, onProgress);
}
