// Simulación de generación: kWh/kWp por mes e inclinación recomendada con los datos básicos, antes de distribuir los paneles
// (reemplaza al pvPlanner de Solargis). Lo escrito y el resultado se guardan en el proyecto.
import { useRef, useState } from 'react';
import { CIUDADES } from '../ciudades';
import { leerCoordenadas } from '../coordenadas';
import { PANEL_DEFAULT, PANELES, panelById, panelSpec } from '../engine/catalog';
import { UC_MONTAJE, type PerfilHorizonte, type Project, type Weather } from '../engine/project';
import { PERDIDAS_RAPIDA, simularRapido, TILT_BUSCA, type EntradaRapida, type FormGeneracion, type Generacion as Gen } from '../engine/rapida';
import { inclinacionSvg } from '../report/charts/inclinacion';
import { produccionSvg } from '../report/charts/mensual';
import { isoDia, MESES, num, pct, rumbo, slug } from '../report/fmt';
import type { DatosRapida } from '../report/rapidaPdf';
import { parseWeather } from '../engine/weather';
import { fetchHorizonte, fetchPvgisRapida } from '../sim/analyze';
import { archivoGen, continuarASombras } from '../generacion';
import { useStore } from '../store';
import { Num, Row, Seg } from './ui';

type Montaje = keyof typeof UC_MONTAJE;
const MONTAJES: Record<Montaje, string> = { techoInclinada: 'Estructura sobre techo', coplanar: 'Pegado al techo', suelo: 'Estructura en el suelo' };
const LIMITES = 'No incluye sombras cercanas, recorte del inversor, ganancia bifacial ni degradación.';
type Form = FormGeneracion;
type Salida = NonNullable<Gen['out']>;
/** Último clima descargado: se conserva al cambiar de pantalla. */
let cache: { key: string; w: Weather; hz: PerfilHorizonte | null } | null = null;
function inicial(p: Project): Gen {
  const s = p.site, P = PERDIDAS_RAPIDA;
  return { v: 1, origen: 'pvgis', out: null, f: { coord: `${s.lat}, ${s.lon}`, kwp: 5, panel: PANEL_DEFAULT, montaje: 'techoInclinada', az: 0, tilt: 20, optima: false, dc: 100 * P.perdDc, inv: 100 * P.etaInv, ac: 100 * P.perdAc, disp: 100 * P.disponibilidad } };
}
const Grafico = ({ svg, titulo }: { svg: string; titulo: string }) => <img className="grafico" alt={titulo} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/font-family="Poppins"/g, 'font-family="Arial, sans-serif"'))}`} />;

export default function Generacion() {
  const project = useStore(s => s.project), g = project.generacion ?? inicial(project), { f, out, origen } = g;
  const guardar = (x: Partial<Gen>) => { const p = useStore.getState().project; useStore.getState().setGeneracion({ ...(p.generacion ?? inicial(p)), ...x }); };
  const poner = (x: Partial<Form>) => { const p = useStore.getState().project; guardar({ f: { ...(p.generacion ?? inicial(p)).f, ...x } }); };
  const [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const [archivo, setArchivo] = useState<Weather | null>(() => (archivoGen.id === project.id ? archivoGen.w : null) ?? project.clima ?? null), file = useRef<HTMLInputElement>(null);
  const sitio = leerCoordenadas(f.coord), panel = panelById(f.panel)!;
  const vieja = !!out && JSON.stringify(out.f) !== JSON.stringify({ ...f, ...(f.optima ? { tilt: out.f.tilt } : {}) });
  const calcular = async (q = f) => {
    if (!sitio) return; setErr(''); setBusy(origen === 'archivo' ? 'Leyendo el clima…' : 'Descargando el clima…');
    const id = project.id, sigue = () => useStore.getState().project.id === id;
    try {
      const key = `${origen === 'archivo' ? id : ''},${sitio.lat.toFixed(3)},${sitio.lon.toFixed(3)}`;
      if (cache?.key !== key) {
        // sin horizonte se puede seguir (se avisa); sin clima, no
        const [w, hz] = await Promise.all([origen === 'archivo' ? archivo! : fetchPvgisRapida(sitio.lat, sitio.lon), fetchHorizonte(sitio.lat, sitio.lon).catch(() => null)]);
        cache = { key, w, hz };
      }
      const { w, hz } = cache; if (!sigue()) return; setBusy('Calculando…'); await new Promise(r => setTimeout(r, 30));
      let e: EntradaRapida = { ...sitio, az: q.az, tilt: q.tilt, kwp: q.kwp, modulo: panelSpec(panel, 0), uc: UC_MONTAJE[q.montaje], albedo: 0.2, perdDc: q.dc / 100, etaInv: q.inv / 100, perdAc: q.ac / 100, disponibilidad: q.disp / 100 };
      let r = simularRapido(e, w, hz);
      if (q.optima && r.optimo.tilt !== e.tilt) { e = { ...e, tilt: r.optimo.tilt }; r = simularRapido(e, w, hz); }
      const fin = { ...q, tilt: e.tilt };
      // si mientras tanto se siguió escribiendo, no se pisa: el resultado queda marcado como anterior
      const ahora = useStore.getState().project.generacion?.f; if (!sigue()) return;
      guardar({ out: { r, e, clima: w.fuente, horizonte: hz, f: fin }, f: ahora && JSON.stringify(ahora) !== JSON.stringify(q) ? ahora : fin, pasado: false });
      if (!hz) cache = null; // para reintentar el horizonte en el próximo cálculo
    } catch (x) { setErr((x as Error).message); } finally { setBusy(''); }
  };
  const abrir = async (a: File | undefined) => {
    if (!a) return; setErr(''); setArchivo(null); archivoGen.w = null; guardar({ out: null }); cache = null;
    try {
      const s = sitio ?? { lat: -33.45, lon: -70.66 }, w = parseWeather(await a.text(), a.name, { ...s, tz: -4 });
      const con = { ...w, fuente: `${w.fuente} · ${a.name}` }; setArchivo(con); Object.assign(archivoGen, { id: project.id, w: con });
      // el archivo trae su ubicación: manda sobre la escrita
      if (w.lat != null && w.lon != null) poner({ coord: `${w.lat}, ${w.lon}` });
    } catch (x) { setErr((x as Error).message); }
  };
  const pdf = async () => {
    if (!out) return; setBusy('Creando el PDF…'); setErr('');
    try {
      const { rapidaPdf } = await import('../report/rapidaPdf'), fecha = new Date(), p = panelById(out.f.panel)!;
      const d: DatosRapida = { nombre: project.nombre.trim() || 'Proyecto sin nombre', montaje: MONTAJES[out.f.montaje], panel: p.nombre, e: out.e, r: out.r, clima: out.clima, horizonte: !!out.horizonte, fecha, version: __APP_VERSION__, commit: __APP_COMMIT__ };
      (await rapidaPdf(d)).save(`Generacion-${slug(project.nombre)}-${isoDia(fecha)}.pdf`);
    } catch (x) { setErr(`No se pudo crear el PDF: ${(x as Error).message}`); } finally { setBusy(''); }
  };
  const ciudad = CIUDADES.find(c => sitio && c[1] === sitio.lat && c[2] === sitio.lon)?.[0] ?? '';
  return (
    <main className="hoja">
      <div className="hojabox">
        <h1>Simulación de generación</h1>
        <p className="lead">Con el lugar, la potencia y la orientación obtienes los kWh/kWp por mes y la inclinación recomendada, antes de distribuir los paneles.</p>
        <div className="rapcols">
          <form noValidate onSubmit={e => { e.preventDefault(); void calcular(); }}>
            <label>Coordenadas o enlace de Google Maps<input value={f.coord} onFocus={e => e.target.select()} onChange={e => poner({ coord: e.target.value })} aria-invalid={!sitio} /></label>
            {sitio ? <p className="note">Punto: {sitio.lat.toFixed(4)}, {sitio.lon.toFixed(4)}</p>
              : <div className="warn">⚠ No reconocí las coordenadas. En Google Maps, haz clic derecho sobre la casa y copia los números, por ejemplo -33.4200, -70.6200. Los enlaces cortos no sirven.</div>}
            <label>O elige una ciudad<select value={ciudad} onChange={e => { const c = CIUDADES.find(q => q[0] === e.target.value); if (c) poner({ coord: `${c[1]}, ${c[2]}` }); }}><option value="">— otra ubicación —</option>{CIUDADES.map(c => <option key={c[0]}>{c[0]}</option>)}</select></label>
            <div className="lbl2">Clima</div>
            <Seg value={origen} options={[['pvgis', 'PVGIS'], ['archivo', 'Archivo']]} onChange={o => { guardar({ origen: o, out: null }); setErr(''); }} />
            {origen === 'archivo' && <>
              <button type="button" className="btn ter sm" onClick={() => file.current?.click()}>{archivo ? 'Cambiar archivo' : 'Elegir archivo'}</button>
              <p className="note">{archivo ? archivo.fuente : <>Descarga «Datos Horarios TMY SAM» del <a href="https://solarexplorer.minenergia.cl/" target="_blank" rel="noreferrer">Explorador Solar</a> para el punto del proyecto.</>}</p>
              <input ref={file} type="file" accept=".csv,.txt,.epw,.json" hidden onChange={e => { void abrir(e.target.files?.[0]); e.target.value = ''; }} /></>}
            <Num label="Potencia instalada" unit="kWp" value={f.kwp} step={0.1} min={0.1} max={100000} onChange={kwp => poner({ kwp })} />
            <p className="note">Unos {num(Math.ceil((f.kwp * 1000) / panel.pmax - 1e-6))} paneles {panel.nombre}.</p>
            <label>Montaje<select value={f.montaje} onChange={e => poner({ montaje: e.target.value as Montaje })}>{(Object.keys(MONTAJES) as Montaje[]).map(k => <option key={k} value={k}>{MONTAJES[k]}</option>)}</select></label>
            <Row>
              <Num label="Orientación" unit="°, 0 = norte" value={f.az} step={1} min={0} max={359.9} onChange={az => poner({ az })} />
              <Num label="Inclinación" unit="°" value={f.tilt} step={1} min={0} max={60} onChange={tilt => { if (Math.abs(tilt - f.tilt) > 1e-6) poner({ tilt, optima: false }); }} />
            </Row>
            <label className="check"><input type="checkbox" checked={f.optima} onChange={e => poner({ optima: e.target.checked })} /> Usar la inclinación óptima</label>
            <details><summary>Panel y pérdidas</summary>
              <label>Panel<select value={f.panel} onChange={e => poner({ panel: e.target.value })}>{PANELES.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
              <Row><Num label="Otras pérdidas DC" unit="%" value={f.dc} step={0.5} min={0} max={60} onChange={dc => poner({ dc })} /><Num label="Eficiencia inversor" unit="%" value={f.inv} step={0.1} min={50} max={100} onChange={inv => poner({ inv })} /></Row>
              <Row><Num label="Pérdidas AC" unit="%" value={f.ac} step={0.1} min={0} max={30} onChange={ac => poner({ ac })} /><Num label="Disponibilidad" unit="%" value={f.disp} step={0.5} min={50} max={100} onChange={disp => poner({ disp })} /></Row>
              <p className="note">Parten con los valores que Nikola usaba en Solargis: 15 %, 97,5 %, 1,5 % y 99 %.</p>
            </details>
            <button type="submit" className="btn pri big" disabled={!sitio || !!busy || (origen === 'archivo' && !archivo)}>{busy || 'Calcular'}</button>
            {err && <div className="warn" role="alert">⚠ {err}</div>}
          </form>
          <section aria-live="polite">
            {!out ? <p className="note vacio">Completa los datos y presiona Calcular. Verás los kWh/kWp de cada mes y la inclinación recomendada.</p> : <Resultado s={out} vieja={vieja} pdf={() => void pdf()} continuar={continuarASombras} usar={() => { const q = { ...f, tilt: out.r.optimo.tilt, optima: true }; poner(q); void calcular(q); }} busy={!!busy} />}
          </section>
        </div>
      </div>
    </main>
  );
}

function Resultado({ s: { r, e, clima, horizonte }, vieja, pdf, continuar, usar, busy }: { s: Salida; vieja: boolean; pdf: () => void; continuar: () => void; usar: () => void; busy: boolean }) {
  const A = r.anual, o = r.optimo, [t0, t1] = o.rango, igual = Math.abs(e.tilt - o.tilt) < 0.5;
  return <>
    {vieja && <div className="warn">⚠ Cambiaste los datos: vuelve a calcular.</div>}
    {!horizonte && <div className="warn">⚠ No se pudo cargar el horizonte de cerros: el resultado no lo descuenta. Vuelve a calcular para reintentar.</div>}
    <div className="kpis">
      <div className="kpi"><div className="k">Rendimiento</div><div className="v">{num(A.esp)} kWh/kWp</div><div className="s">al año · PR {pct(A.pr)}</div></div>
      <div className="kpi"><div className="k">Producción</div><div className="v">{num(A.kwh)} kWh/año</div><div className="s">con {num(e.kwp, 2)} kWp, sin sombras</div></div>
      <div className="kpi"><div className="k">Irradiación en el plano</div><div className="v">{num(A.gti)} kWh/m²</div><div className="s">horizontal: {num(A.ghi)}</div></div>
    </div>
    <div className="recom"><div><b>{igual ? `Los ${o.tilt}° elegidos son la inclinación recomendada` : `Inclinación recomendada: ${o.tilt}°`}</b>
      <span>{igual ? '' : `Recibe ${pct(o.gti / A.gti - 1)} más luz al año que los ${num(e.tilt, e.tilt % 1 ? 1 : 0)}° elegidos. `}Entre {t0}° y {t1}°{t1 === TILT_BUSCA ? ' o más' : ''} se pierde menos de 1 %.</span></div>
      {!igual && <button className="btn sec sm" disabled={busy || vieja} onClick={usar}>Usar {o.tilt}°</button>}</div>
    <Grafico svg={produccionSvg({ mes: r.esp, anual: A.esp }, { mes: r.pr, anual: A.pr })} titulo="Rendimiento por mes y PR" />
    <Grafico svg={inclinacionSvg(o.curva, e.tilt, o.tilt)} titulo="Irradiación anual según la inclinación" />
    <p className="note">Mejor orientación posible en este lugar: {rumbo(o.mejorAz)} con {o.mejorTilt}°, {pct(o.mejorGti / A.gti - 1)} más irradiación que la elegida.</p>
    <details><summary>Tabla por mes</summary>
      <table className="enmes"><thead><tr><th>Mes</th><th>Global horiz. (kWh/m²)</th><th>En el plano (kWh/m²)</th><th>kWh/kWp</th><th>kWh</th><th>PR</th></tr></thead>
        <tbody>{MESES.map((m, i) => <tr key={m}><td>{m}</td><td>{num(r.clima.ghi[i])}</td><td>{num(r.gti[i])}</td><td>{num(r.esp[i])}</td><td>{num(r.esp[i] * e.kwp)}</td><td>{pct(r.pr[i])}</td></tr>)}</tbody></table>
    </details>
    <div className="acts"><button className="btn sec" disabled={vieja || busy} onClick={pdf}>Descargar informe PDF</button><button className="btn pri" disabled={vieja || busy} onClick={continuar}>Continuar a sombras →</button></div>
    <p className="note">Radiación: {clima}. {LIMITES}</p>
  </>;
}
