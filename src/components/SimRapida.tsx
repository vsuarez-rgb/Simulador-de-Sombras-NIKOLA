// Ventana «Simulación rápida»: producción e inclinación óptima con los datos básicos del proyecto (reemplaza al pvPlanner de Solargis).
import { useCallback, useEffect, useRef, useState } from 'react';
import { CIUDADES } from '../ciudades';
import { leerCoordenadas } from '../coordenadas';
import { PANEL_DEFAULT, PANELES, panelById, panelSpec } from '../engine/catalog';
import { UC_MONTAJE, type PerfilHorizonte, type Weather } from '../engine/project';
import { PERDIDAS_RAPIDA, simularRapido, type EntradaRapida, type ResultadoRapido } from '../engine/rapida';
import { inclinacionSvg } from '../report/charts/inclinacion';
import { produccionSvg } from '../report/charts/mensual';
import { isoDia, MESES, num, pct, rumbo, slug } from '../report/fmt';
import type { DatosRapida } from '../report/rapidaPdf';
import { parseWeather } from '../engine/weather';
import { fetchHorizonte, fetchPvgisRapida } from '../sim/analyze';
import { useStore } from '../store';
import { Num, Row, Seg } from './ui';

type Montaje = keyof typeof UC_MONTAJE;
const MONTAJES: Record<Montaje, string> = { techoInclinada: 'Estructura sobre techo', coplanar: 'Pegado al techo', suelo: 'Estructura en el suelo' };
const LIMITES = 'No incluye sombras cercanas, recorte del inversor, ganancia bifacial ni degradación. Para eso, usa la simulación completa.';
interface Form { nombre: string; coord: string; panel: string; cantidad: number; montaje: Montaje; az: number; tilt: number; optima: boolean; dc: number; inv: number; ac: number; disp: number }
interface Salida { r: ResultadoRapido; e: EntradaRapida; clima: string; horizonte: boolean; f: Form }
const Grafico = ({ svg, titulo }: { svg: string; titulo: string }) => <img className="grafico" alt={titulo} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/font-family="Poppins"/g, 'font-family="Arial, sans-serif"'))}`} />;

export default function SimRapida() {
  const abierta = useStore(s => s.rapida);
  return abierta ? <Ventana /> : null;
}

function Ventana() {
  const cerrar = useCallback(() => useStore.getState().set({ rapida: false }), []);
  const [f, setF] = useState<Form>(() => {
    const s = useStore.getState().project.site, P = PERDIDAS_RAPIDA;
    return { nombre: '', coord: `${s.lat}, ${s.lon}`, panel: PANEL_DEFAULT, cantidad: 10, montaje: 'techoInclinada', az: 0, tilt: 20, optima: false, dc: 100 * P.perdDc, inv: 100 * P.etaInv, ac: 100 * P.perdAc, disp: 100 * P.disponibilidad };
  });
  const [out, setOut] = useState<Salida | null>(null), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const [origen, setOrigen] = useState<'pvgis' | 'archivo'>('pvgis'), [archivo, setArchivo] = useState<Weather | null>(null), file = useRef<HTMLInputElement>(null);
  const cache = useRef<{ key: string; w: Weather; hz: PerfilHorizonte | null } | null>(null);
  const poner = (x: Partial<Form>) => setF(q => ({ ...q, ...x }));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [cerrar]);

  const sitio = leerCoordenadas(f.coord), panel = panelById(f.panel)!, kwp = (f.cantidad * panel.pmax) / 1000;
  const vieja = !!out && JSON.stringify({ ...out.f, nombre: '' }) !== JSON.stringify({ ...f, nombre: '', ...(f.optima ? { tilt: out.f.tilt } : {}) });
  const calcular = async () => {
    if (!sitio) return; setErr(''); setBusy('Descargando el clima…');
    try {
      const key = `${origen},${sitio.lat.toFixed(3)},${sitio.lon.toFixed(3)}`;
      if (cache.current?.key !== key) {
        // sin horizonte se puede seguir (se avisa); sin clima, no
        const [w, hz] = await Promise.all([origen === 'archivo' ? archivo! : fetchPvgisRapida(sitio.lat, sitio.lon), fetchHorizonte(sitio.lat, sitio.lon).catch(() => null)]);
        cache.current = { key, w, hz };
      }
      const { w, hz } = cache.current; setBusy('Calculando…'); await new Promise(r => setTimeout(r, 30));
      let e: EntradaRapida = { ...sitio, az: f.az, tilt: f.tilt, kwp, modulo: panelSpec(panel, 0), uc: UC_MONTAJE[f.montaje], albedo: 0.2, perdDc: f.dc / 100, etaInv: f.inv / 100, perdAc: f.ac / 100, disponibilidad: f.disp / 100 };
      let r = simularRapido(e, w, hz);
      if (f.optima && r.optimo.tilt !== e.tilt) { e = { ...e, tilt: r.optimo.tilt }; r = simularRapido(e, w, hz); }
      const g = { ...f, tilt: e.tilt }; setF(q => ({ ...q, ...(f.optima ? { tilt: e.tilt } : {}) })); setOut({ r, e, clima: w.fuente, horizonte: !!hz, f: g });
      if (!hz) cache.current = null; // para reintentar el horizonte en el próximo cálculo
    } catch (x) { setErr((x as Error).message); } finally { setBusy(''); }
  };
  const abrir = async (a: File | undefined) => {
    if (!a) return; setErr(''); setArchivo(null); setOut(null); cache.current = null;
    try {
      const s = sitio ?? { lat: -33.45, lon: -70.66 }, w = parseWeather(await a.text(), a.name, { ...s, tz: -4 });
      setArchivo({ ...w, fuente: `${w.fuente} · ${a.name}` });
      // el archivo trae su ubicación: manda sobre la escrita
      if (w.lat != null && w.lon != null) poner({ coord: `${w.lat}, ${w.lon}` });
    } catch (x) { setErr((x as Error).message); }
  };
  const pdf = async () => {
    if (!out) return; setBusy('Creando el PDF…'); setErr('');
    try {
      const { rapidaPdf } = await import('../report/rapidaPdf'), nombre = f.nombre.trim() || 'Proyecto sin nombre', fecha = new Date(), p = panelById(out.f.panel)!;
      const d: DatosRapida = { nombre, montaje: MONTAJES[out.f.montaje], panel: p.nombre, cantidad: out.f.cantidad, e: out.e, r: out.r, clima: out.clima, horizonte: out.horizonte, fecha, version: __APP_VERSION__, commit: __APP_COMMIT__ };
      (await rapidaPdf(d)).save(`Simulacion-rapida-${slug(nombre)}-${isoDia(fecha)}.pdf`);
    } catch (x) { setErr(`No se pudo crear el PDF: ${(x as Error).message}`); } finally { setBusy(''); }
  };
  const ciudad = CIUDADES.find(c => sitio && c[1] === sitio.lat && c[2] === sitio.lon)?.[0] ?? '';
  return (
    <div className="modal">
      <div className="modalbox rapida" role="dialog" aria-modal="true" aria-label="Simulación rápida">
        <div className="modalhead"><span className="lbl">Simulación rápida</span><button className="btn ter sm" onClick={cerrar}>Cerrar</button></div>
        <div className="rapcols">
          <form onSubmit={e => { e.preventDefault(); void calcular(); }}>
            <label>Nombre del proyecto<input value={f.nombre} onChange={e => poner({ nombre: e.target.value })} placeholder="Opcional" /></label>
            <label>Coordenadas o enlace de Google Maps<input value={f.coord} autoFocus onFocus={e => e.target.select()} onChange={e => poner({ coord: e.target.value })} aria-invalid={!sitio} /></label>
            {sitio ? <p className="note">Punto: {sitio.lat.toFixed(4)}, {sitio.lon.toFixed(4)}</p>
              : <div className="warn">⚠ No reconocí las coordenadas. En Google Maps, haz clic derecho sobre la casa y copia los números, por ejemplo -33.4200, -70.6200. Los enlaces cortos no sirven.</div>}
            <label>O elige una ciudad<select value={ciudad} onChange={e => { const c = CIUDADES.find(q => q[0] === e.target.value); if (c) poner({ coord: `${c[1]}, ${c[2]}` }); }}><option value="">— otra ubicación —</option>{CIUDADES.map(c => <option key={c[0]}>{c[0]}</option>)}</select></label>
            <div className="lbl2">Clima</div>
            <Seg value={origen} options={[['pvgis', 'PVGIS'], ['archivo', 'Archivo']]} onChange={o => { setOrigen(o); setOut(null); setErr(''); }} />
            {origen === 'archivo' && <>
              <button type="button" className="btn ter sm" onClick={() => file.current?.click()}>{archivo ? 'Cambiar archivo' : 'Elegir archivo'}</button>
              <p className="note">{archivo ? archivo.fuente : <>Descarga «Datos Horarios TMY SAM» del <a href="https://solarexplorer.minenergia.cl/" target="_blank" rel="noreferrer">Explorador Solar</a> para el punto del proyecto.</>}</p>
              <input ref={file} type="file" accept=".csv,.txt,.epw,.json" hidden onChange={e => { void abrir(e.target.files?.[0]); e.target.value = ''; }} /></>}
            <Row>
              <label>Panel<select value={f.panel} onChange={e => poner({ panel: e.target.value })}>{PANELES.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
              <Num label="Cantidad" value={f.cantidad} step={1} min={1} max={100000} onChange={v => poner({ cantidad: Math.round(v) })} />
            </Row>
            <p className="note">Potencia: <b>{num(kwp, 2)} kWp</b></p>
            <label>Montaje<select value={f.montaje} onChange={e => poner({ montaje: e.target.value as Montaje })}>{(Object.keys(MONTAJES) as Montaje[]).map(k => <option key={k} value={k}>{MONTAJES[k]}</option>)}</select></label>
            <Row>
              <Num label="Azimut" unit="°, 0 = norte" value={f.az} step={1} min={0} max={359.9} onChange={az => poner({ az })} />
              <Num label="Inclinación" unit="°" value={f.tilt} step={1} min={0} max={60} onChange={tilt => { if (Math.abs(tilt - f.tilt) > 1e-6) poner({ tilt, optima: false }); }} />
            </Row>
            <label className="check"><input type="checkbox" checked={f.optima} onChange={e => poner({ optima: e.target.checked })} /> Usar la inclinación óptima</label>
            <details><summary>Pérdidas del sistema</summary>
              <Row><Num label="Otras pérdidas DC" unit="%" value={f.dc} step={0.5} min={0} max={60} onChange={dc => poner({ dc })} /><Num label="Eficiencia inversor" unit="%" value={f.inv} step={0.1} min={50} max={100} onChange={inv => poner({ inv })} /></Row>
              <Row><Num label="Pérdidas AC" unit="%" value={f.ac} step={0.1} min={0} max={30} onChange={ac => poner({ ac })} /><Num label="Disponibilidad" unit="%" value={f.disp} step={0.5} min={50} max={100} onChange={disp => poner({ disp })} /></Row>
              <p className="note">Parten con los valores que Nikola usaba en Solargis: 15 %, 97,5 %, 1,5 % y 99 %.</p>
            </details>
            <button type="submit" className="btn pri big" disabled={!sitio || !!busy || (origen === 'archivo' && !archivo)}>{busy || 'Calcular'}</button>
            {err && <div className="warn" role="alert">⚠ {err}</div>}
          </form>
          <section aria-live="polite">
            {!out ? <p className="note vacio">Completa los datos y presiona Calcular. Verás la producción por mes, las pérdidas y la inclinación óptima.</p> : <Resultado s={out} vieja={vieja} pdf={() => void pdf()} busy={!!busy} />}
          </section>
        </div>
      </div>
    </div>
  );
}

function Resultado({ s: { r, e, clima, horizonte }, vieja, pdf, busy }: { s: Salida; vieja: boolean; pdf: () => void; busy: boolean }) {
  const A = r.anual, o = r.optimo;
  return <>
    {vieja && <div className="warn">⚠ Cambiaste los datos: vuelve a calcular.</div>}
    {!horizonte && <div className="warn">⚠ No se pudo cargar el horizonte de cerros: el resultado no lo descuenta. Vuelve a calcular para reintentar.</div>}
    <div className="kpis">
      <div className="kpi"><div className="k">Producción</div><div className="v">{num(A.kwh)} kWh/año</div><div className="s">{num(e.kwp, 2)} kWp</div></div>
      <div className="kpi"><div className="k">Rendimiento</div><div className="v">{num(A.esp)} kWh/kWp</div><div className="s">PR {pct(A.pr)}</div></div>
      <div className="kpi"><div className="k">Irradiación en el plano</div><div className="v">{num(A.gti)} kWh/m²</div><div className="s">horizontal: {num(A.ghi)}</div></div>
      <div className="kpi"><div className="k">Inclinación óptima</div><div className="v">{o.tilt}°</div><div className="s">la elegida ({num(e.tilt, e.tilt % 1 ? 1 : 0)}°) recibe {pct(A.gti / o.gti)} de la óptima</div></div>
    </div>
    <Grafico svg={produccionSvg({ mes: r.esp, anual: A.esp }, { mes: r.pr, anual: A.pr })} titulo="Rendimiento por mes y PR" />
    <Grafico svg={inclinacionSvg(o.curva, e.tilt, o.tilt)} titulo="Irradiación anual según la inclinación" />
    <p className="note">Mejor orientación posible en este lugar: {rumbo(o.mejorAz)} con {o.mejorTilt}°, {pct(o.mejorGti / A.gti - 1)} más irradiación que la elegida.</p>
    <details><summary>Tabla por mes</summary>
      <table className="enmes"><thead><tr><th>Mes</th><th>Global horiz. (kWh/m²)</th><th>En el plano (kWh/m²)</th><th>kWh/kWp</th><th>kWh</th><th>PR</th></tr></thead>
        <tbody>{MESES.map((m, i) => <tr key={m}><td>{m}</td><td>{num(r.clima.ghi[i])}</td><td>{num(r.gti[i])}</td><td>{num(r.esp[i])}</td><td>{num(r.esp[i] * e.kwp)}</td><td>{pct(r.pr[i])}</td></tr>)}</tbody></table>
    </details>
    <button className="btn pri big" disabled={vieja || busy} onClick={pdf}>Descargar informe PDF</button>
    <p className="note">Radiación: {clima}. {LIMITES}</p>
  </>;
}
