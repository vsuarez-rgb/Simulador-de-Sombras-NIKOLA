import { useRef, useState, type ReactNode } from 'react';
import { figuraConvexa, rumboCorto, techosModelo, distanceToHouse, filasDelPlano, laderaA, laderaFondo, LADERA_PEND, isSimple, stackedOn, wallTop, TILT_MIN, TILT_MAX, rangoDe, newString, optimizerOf, stringsOf, ucDefault, ucOf, UC_MONTAJE, umbralKwh, validCeldas, type StringCfg, type ElecTool, type ModuleSpec, type Obstacle, type ObsType, type RoofType, type VolTipo, type Field } from '../engine/project';
import { CELDAS_VALIDAS, type Celdas, type TipoCelda } from '../engine/electrical';
import { etaDeFicha, INVERSORES, invById, invSpec, OPTIMIZADORES, PANELES, panelById, panelSpec } from '../engine/catalog';
import { describirPaso, parseWeather, weatherSummary } from '../engine/weather';
import { analyzeDay, analyzeYear, fetchHorizonte } from '../sim/analyze';
import { daySummary, hhmm } from '../sim/sunpath';
import { STRING_COLORS, pct } from '../sim/viz';
import { perdidaTotal } from '../engine/sim';
import { goStep, NUDGE, panelTargetOf, STEPS, useStore, type Clima, type Sel, type Tab } from '../store';
import { parseFecha, useSim } from '../sim/useSim';
import { CIUDADES } from '../ciudades';
import CopaLuz from './CopaLuz';
import { ALTO_PISO } from '../vecinos';
import VisorHoja from './VisorHoja';
import Vecinos from './Vecinos';
import { useFoto } from '../plano/fondo';
import { H3, Num, Row, Seg, verFicha } from './ui';

const OBS_LBL: Record<ObsType, string> = { arbol: 'Árbol', poste: 'Poste', edificio: 'Edificio vecino', muro: 'Muro', chimenea: 'Chimenea / ducto', ladera: 'Ladera' };
const ico = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
const OBS_ICON: Record<ObsType, ReactNode> = {
  arbol: ico(<><circle cx="12" cy="9" r="6" /><path d="M12 15v7M9 22h6" /></>),
  poste: ico(<><path d="M12 2v20M7 5h10M8 22h8" /></>),
  edificio: ico(<><rect x="5" y="3" width="14" height="19" rx="1" /><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M11 22v-3h2v3" /></>),
  muro: ico(<><rect x="2" y="8" width="20" height="10" rx="1" /><path d="M2 13h20M8 8v5M16 8v5M12 13v5" /></>),
  chimenea: ico(<><path d="M3 21l9-8 9 8" /><rect x="14" y="7" width="4" height="9" /><path d="M15 4c0 1 1 1 1 2" /></>),
  ladera: ico(<><path d="M2 20h20V6z" /><path d="M14 20v-3M18 20v-6" /></>),
};
const ROOF: [RoofType, string][] = [['plano', 'Plano'], ['una_agua', '1 agua'], ['dos_aguas', '2 aguas'], ['cuatro_aguas', '4 aguas']];

/** Nombre del punto cardinal más cercano a un azimut (0 = Norte, sentido horario). */
const rumbo = (az: number) => ['Norte', 'Noreste', 'Este', 'Sureste', 'Sur', 'Suroeste', 'Oeste', 'Noroeste'][Math.round((((az % 360) + 360) % 360) / 45) % 8];

/** Opciones avanzadas plegadas: lo esencial queda a la vista, el resto a un clic. */
const More = ({ children, label = 'Más opciones' }: { children: ReactNode; label?: string }) => (
  <details className="more"><summary>{label}</summary><div>{children}</div></details>
);

/** Botón que repite la acción mientras se mantiene presionado (mouse o dedo). */
function HoldButton({ onStep, children, title, className }: { onStep: () => void; children: ReactNode; title?: string; className?: string }) {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const stop = () => { clearTimeout(timer.current); clearInterval(timer.current); };
  const start = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    onStep(); stop();
    timer.current = setTimeout(() => { timer.current = setInterval(onStep, 90); }, 400);
  };
  return <button type="button" className={className} title={title} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onStep(); } }}>{children}</button>;
}

/**
 * Mover y girar el objeto seleccionado con botones: cruz con los puntos cardinales (N arriba),
 * giro horario/antihorario y tamaño del paso. Sin arrastrar en el 3D.
 */
function Mover({ target, x, y, rot, rotLabel = 'Giro' }: { target: Sel; x: number; y: number; rot?: number; rotLabel?: string }) {
  const nudge = useStore(s => s.nudge), st = useStore.getState(), set = st.set;
  // actúa siempre sobre el objeto de esta ficha (aunque se haya hecho clic en el vacío del 3D)
  const moveSel = (dx: number, dy: number) => { set({ sel: target }); st.moveSel(dx, dy); };
  const rotateSel = (d: number) => { set({ sel: target }); st.rotateSel(d); };
  const [m, deg] = NUDGE[nudge];
  const pos = (v: number, pos: string, neg: string) => (Math.abs(v) < 0.005 ? `0 m ${pos}` : `${Math.abs(v).toFixed(2)} m al ${v > 0 ? pos : neg}`);
  return (
    <div className="mover">
      <div className="pad">
        <span />
        <HoldButton className="arr" onStep={() => moveSel(0, m)} title={`Mover ${m} m al Norte`}>▲<i>N</i></HoldButton>
        <span />
        <HoldButton className="arr" onStep={() => moveSel(-m, 0)} title={`Mover ${m} m al Oeste`}>◀<i>O</i></HoldButton>
        <div className="mid"><b>{m} m</b></div>
        <HoldButton className="arr" onStep={() => moveSel(m, 0)} title={`Mover ${m} m al Este`}><i>E</i>▶</HoldButton>
        <span />
        <HoldButton className="arr" onStep={() => moveSel(0, -m)} title={`Mover ${m} m al Sur`}>▼<i>S</i></HoldButton>
        <span />
      </div>
      <div className="side">
        <div className="where"><span>Posición</span>{pos(x, 'Este', 'Oeste')}<br />{pos(y, 'Norte', 'Sur')}</div>
        {rot !== undefined && <div className="rot">
          <span>{rotLabel}: <b>{rot.toFixed(0)}°</b> ({rumbo(rot)})</span>
          <div>
            <HoldButton onStep={() => rotateSel(-deg)} title={`Girar ${deg}° a la izquierda`}>⟲ {deg}°</HoldButton>
            <HoldButton onStep={() => rotateSel(deg)} title={`Girar ${deg}° a la derecha`}>⟳ {deg}°</HoldButton>
          </div>
        </div>}
        <div className="steps">{(['Fino', 'Normal', 'Grande'] as const).map((n, k) => (
          <button key={n} className={nudge === k ? 'on' : ''} onClick={() => set({ nudge: k as 0 | 1 | 2 })} title={`${NUDGE[k][0]} m · ${NUDGE[k][1]}°`}>{n}</button>))}</div>
      </div>
    </div>
  );
}

const STEP_INFO: Record<Tab,{ t: string; short: string; d: string }> = {
  casa: { t: 'Diseño de la casa', short: 'Casa', d: 'Arma la casa con volúmenes: el cuerpo principal, ampliaciones de otro alto, un quincho o una bodega separada.' },
  sitio: { t: 'Ubicación', short: 'Lugar', d: 'Elige la ciudad del proyecto. La trayectoria del sol (3D y diagrama) cambia con la ubicación y el mes.' },
  objetos: { t: 'Sombras del entorno', short: 'Sombras', d: 'Agrega lo que puede dar sombra (árboles, vecinos, postes, muros, chimeneas) y arrástralo en el 3D a su lugar. Es opcional.' },
  paneles: { t: 'Paneles', short: 'Paneles', d: 'Agrega campos de paneles sobre los techos o el suelo y arrástralos en el 3D. Los módulos que chocan con un objeto se quitan solos.' },
  simular: { t: 'Simular', short: 'Simular', d: 'Último paso: calcula la energía y cuánto se pierde por sombra en un día o en el año completo.' },
  electrico: { t: 'Eléctrico', short: 'Eléctrico', d: 'Revisa el inversor y los strings (ya vienen asignados) y, si quieres, agrega optimizadores. Después, simula.' },
};

// ---------- 2. Ubicación ----------
export function Sitio() {
  const p = useStore(s => s.project), { setSite, set } = useStore.getState(), fecha = useStore(s => s.fecha), showSunPath = useStore(s => s.showSunPath);
  const { y } = parseFecha(fecha), inv = daySummary(p.site, y, 6, 21), ver = daySummary(p.site, y, 12, 21), sur = p.site.lat < 0;
  const [w, s] = sur ? [inv, ver] : [ver, inv];
  return (
    <>
      <label className="mb big">Ciudad
        <select value={p.site.nombre} onChange={e => { const c = CIUDADES.find(c => c[0] === e.target.value); if (c) setSite({ nombre: c[0], lat: c[1], lon: c[2] }); }}>
          <option value="">— otra ubicación (coordenadas) —</option>
          {CIUDADES.map(c => <option key={c[0]}>{c[0]}</option>)}
        </select>
      </label>
      <Row>
        <Num label="Latitud" value={p.site.lat} step={0.01} min={-89} max={89} onChange={lat => setSite({ lat, nombre: '' })} />
        <Num label="Longitud" value={p.site.lon} step={0.01} min={-180} max={180} onChange={lon => setSite({ lon, nombre: '' })} />
      </Row>
      <div className="card thin suncards">
        <div><span className="lbl">Invierno · 21 {sur ? 'jun' : 'dic'}</span><b>{w.horas.toFixed(1)} h de sol</b><span>sol máx. {w.maxEl.toFixed(0)}° · {w.sale !== null ? `${hhmm(w.sale)}–${hhmm(w.pone!)}` : '—'}</span></div>
        <div><span className="lbl">Verano · 21 {sur ? 'dic' : 'jun'}</span><b>{s.horas.toFixed(1)} h de sol</b><span>sol máx. {s.maxEl.toFixed(0)}° · {s.sale !== null ? `${hhmm(s.sale)}–${hhmm(s.pone!)}` : '—'}</span></div>
      </div>
      <HorizonteBox />
      <label className="check"><input type="checkbox" checked={showSunPath} onChange={e => set({ showSunPath: e.target.checked })} /> Mostrar el recorrido del sol en el 3D</label>
      <p className="note">Con el recorrido visible, usa los botones <b>Ene … Dic</b> bajo el visor para ver cómo cambia durante el año. También se activa o desactiva con el botón “Trayectoria solar”.</p>
      <More>
        <Row>
          <label>Zona horaria (UTC)<select value={p.site.tz} onChange={e => setSite({ tz: +e.target.value })}>{[-3, -4, -5, -6].map(t => <option key={t} value={t}>{t}</option>)}</select></label>
          <Num label="Albedo del suelo" value={p.site.albedo} step={0.05} min={0} max={1} onChange={albedo => setSite({ albedo })} />
        </Row>
      </More>
    </>
  );
}

/** Horizonte lejano (cerros, cordillera) de PVGIS: tapa el sol bajo y parte del cielo. */
function HorizonteBox() {
  const site = useStore(s => s.project.site), { setSite } = useStore.getState(), hz = site.horizonte;
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const lejos = hz && (Math.abs(hz.lat - site.lat) > 0.01 || Math.abs(hz.lon - site.lon) > 0.01);
  const max = hz ? hz.el.reduce((b, e, i) => (e > hz.el[b] ? i : b), 0) : -1;
  const cargar = async () => {
    setBusy(true); setErr('');
    try { setSite({ horizonte: await fetchHorizonte(site.lat, site.lon) }); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="card thin">
      <div className="eff"><span>Horizonte lejano (cerros, cordillera)</span><b>{hz ? `hasta ${hz.el[max].toFixed(0)}° hacia el ${rumbo(hz.az[max])}` : 'sin cargar'}</b></div>
      <div className="addrow">
        <button className="btn ter sm" disabled={busy} onClick={cargar}>{busy ? 'Cargando…' : hz ? 'Volver a cargar' : 'Cargar de PVGIS'}</button>
        {hz && <button className="btn ter sm" onClick={() => setSite({ horizonte: null })}>Quitar</button>}
      </div>
      {lejos && <div className="warn">⚠ El horizonte es de otras coordenadas ({hz!.lat.toFixed(3)}, {hz!.lon.toFixed(3)}): vuelve a cargarlo.</div>}
      {err && <div className="warn">⚠ {err}</div>}
      <p className="note">Perfil de PVGIS (modelo de elevación del terreno, requiere internet). Con el sol bajo el horizonte no hay directa; el cielo que tapa se resta de la difusa. Se ve en gris en el diagrama solar.</p>
    </div>
  );
}

const VOL_ADD: [VolTipo | 'dibujar', string, string, ReactNode][] = [
  ['casa', 'Cuerpo', 'Con techo a elegir (1 o más pisos)', ico(<><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /><path d="M10 20v-5h4v5" /></>)],
  ['bloque', 'Bloque', 'Caja simple: bodega, estanque, objeto', ico(<><rect x="5" y="8" width="14" height="12" rx="1" /><path d="M5 8l4-4h14l-4 4M19 8l4-4v12l-4 4" /></>)],
  ['modelo', 'Modelo 3D', 'Techos de cualquier forma, desde un archivo de Roofer', ico(<><path d="M12 3l9 5v8l-9 5-9-5V8z" /><path d="M3 8l9 5 9-5M12 13v8" /></>)],
  ['dibujar', 'Figura', 'Dibuja la planta y dale altura', ico(<><path d="M4 18l3-12 7 3 6-4-2 13z" /><circle cx="4" cy="18" r="1.5" /><circle cx="7" cy="6" r="1.5" /><circle cx="18" cy="18" r="1.5" /></>)],
];

// ---------- 1. Diseño de la casa ----------
export function Casa() {
  const archivo = useRef<HTMLInputElement>(null), [aviso, setAviso] = useState('');
  const vs = useStore(s => s.project.volumes), sel = useStore(s => s.sel), fields = useStore(s => s.project.fields);
  const { setVol, addVol, removeVol, dupVol, set, orientarTecho } = useStore.getState();
  const v = sel?.kind === 'vol' ? vs.find(x => x.id === sel.id) : undefined;
  const mounted = v ? fields.filter(f => f.vol === v.id).length : 0;
  const simple = v ? isSimple(v.tipo) || !!v.poly : false;
  const above = v ? stackedOn(vs, v.id) : new Set<string>();
  const apoyos = v ? vs.filter(o => o.id !== v.id && !above.has(o.id)) : [];
  const nameOf = (id?: string) => vs.find(o => o.id === id)?.nombre;
  const add = (t: VolTipo | 'dibujar') => {
    if (t === 'dibujar') { set({ planTool: 'poly', casaView: 'plano', sel: null }); return; }
    if (t === 'modelo') { archivo.current?.click(); return; }
    addVol(t);
  };
  return (
    <>
      <p className="note">Dibuja en el <b>plano del centro</b> (Rectángulo o Figura) o agrega uno con medidas típicas. Después <b>arrástralo con el mouse</b> en el plano o en el 3D; si lo sueltas encima de otro, queda apilado.</p>
      <div className="voladd">{VOL_ADD.map(([t, n, d, ic]) => (
        <button key={t} onClick={() => add(t)} title={d}>{ic}<span><b>+ {n}</b>{d}</span></button>))}</div>
      <input ref={archivo} type="file" accept=".jsonl,.json" hidden aria-label="Modelo 3D" onChange={async e => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
        try {
          const { leerModelo } = await import('../techos'), r = leerModelo(await f.text(), f.name);
          useStore.getState().addModelos(r.volumenes); setAviso(r.avisos.join(' · '));
        } catch (err) { setAviso(err instanceof Error ? err.message : 'No se pudo leer el archivo'); }
      }} />
      {aviso && <p className="note" role="status">{aviso}</p>}
      {vs.length > 1 && <div className="list">{vs.map(x => (
        <button key={x.id} className={'item' + (v?.id === x.id ? ' on' : '')} onClick={() => set({ sel: { kind: 'vol', id: x.id } })}>
          <b>{x.nombre}</b><span>{x.malla ? 'modelo 3D' : x.poly ? 'figura' : `${x.ancho} × ${x.fondo} m`} · {x.malla ? 'alero más bajo a ' : ''}{(x.pisos * x.altoPiso).toFixed(1)} m{x.malla ? '' : ' de alto'}{x.sobre ? ` · sobre ${nameOf(x.sobre)}` : ''}</span></button>))}</div>}
      {!v && vs.length > 0 && <p className="note">Elige un volumen en el plano (o en el 3D) para editarlo.</p>}
      {v && <div className="card">
        <label>Nombre<input value={v.nombre} onChange={e => setVol(v.id, { nombre: e.target.value })} /></label>
        {v.malla ? <>
          <p className="note">Modelo 3D{v.malla.origen ? ` de «${v.malla.origen}»` : ''}: su forma no se edita aquí. Revisa que el norte y las medidas calcen con la casa real antes de confiar en el resultado.</p>
          <label className="lblsm">Techos: elige uno para ponerle paneles</label>
          <div className="list">{techosModelo(v).filter(t => t.area >= 2).map(t => (
            <button key={t.k} className="item" onClick={() => setAviso(useStore.getState().addField('techo', v.id, undefined, t.k) ? '' : `No cabe ningún módulo entero en ${t.nombre}.`)}>
              <b>{t.nombre}</b><span>{t.area.toFixed(1)} m² · {t.tilt.toFixed(0)}° de inclinación{t.tilt >= 1 ? ` · mira al ${rumboCorto(t.azim)} (${t.azim.toFixed(0)}°)` : ''}</span></button>))}</div>
        </> : simple
          ? <Row cols={3}>
            {!v.poly && <Num label="Ancho" unit="m" value={v.ancho} min={0.1} onChange={ancho => setVol(v.id, { ancho })} />}
            {!v.poly && <Num label="Fondo" unit="m" value={v.fondo} min={0.1} onChange={fondo => setVol(v.id, { fondo })} />}
            <Num label="Alto" unit="m" value={+(v.pisos * v.altoPiso).toFixed(2)} step={0.1} min={0.1} onChange={alto => setVol(v.id, { pisos: 1, altoPiso: alto })} />
          </Row>
          : <Row cols={3}>
            <Num label="Ancho" unit="m" value={v.ancho} min={1} onChange={ancho => setVol(v.id, { ancho })} />
            <Num label="Fondo" unit="m" value={v.fondo} min={1} onChange={fondo => setVol(v.id, { fondo })} />
            <Num label="Pisos" value={v.pisos} step={1} min={1} max={30} onChange={pisos => setVol(v.id, { pisos: Math.round(pisos) })} />
          </Row>}
        {!v.malla && <button className="btn sec sm" onClick={() => set({ editVol: v.id, casaView: 'plano', planTool: 'sel' })} title="También con doble clic en el plano">✎ Editar medidas{v.poly ? ', lados y vértices' : ''}</button>}
        {v.poly && !v.malla && <p className="note">Figura de {v.poly.length} lados ({v.ancho} × {v.fondo} m). Doble clic en ella en el plano para cambiar sus lados.</p>}
        {(!simple || v.poly) && !v.malla && <>
          <label className="lblsm">Techo</label>
          <Seg value={v.techo} options={v.poly ? ROOF.filter(([k]) => k !== 'cuatro_aguas' || figuraConvexa(v)).map(([k, n]) => [k, k === 'cuatro_aguas' ? 'Por lados' : n] as [RoofType, string]) : ROOF} onChange={techo => setVol(v.id, { techo })} />
          {v.poly && !figuraConvexa(v) && <p className="note">Con planta en L, U u otra no convexa no hay techo por lados: divídela en figuras convexas (cada una con su techo) o usa 1 o 2 aguas.</p>}
          {v.poly && v.techo === 'cuatro_aguas' && <p className="note">Cada lado es alero (con su faldón y su pendiente) o hastial: doble clic en la figura en el plano y clic en la medida de ese lado. Así se arman limatesas, faldones triangulares o un hastial en un extremo.</p>}
          {v.poly && (v.techo === 'una_agua' || v.techo === 'dos_aguas') && <div className="quick"><span>{v.techo === 'una_agua' ? 'Baja hacia el:' : 'Faldones al:'}</span>
            {([['N', 0], ['E', 90], ['S', 180], ['O', 270]] as [string, number][]).map(([n, a]) => (
              <button key={n} className={Math.round(v.rot) === a ? 'on' : ''} onClick={() => orientarTecho(v.id, a)}>{n}</button>))}
            <button onClick={() => orientarTecho(v.id, v.rot - 15)} title="Girar el techo 15° antihorario (la figura no se mueve)">⟲ 15°</button>
            <button onClick={() => orientarTecho(v.id, v.rot + 15)} title="Girar el techo 15° horario (la figura no se mueve)">⟳ 15°</button></div>}
          {v.techo !== 'plano' && <label>Pendiente: <b className="am">{v.pendiente}°</b>
            <input type="range" min={5} max={60} step={1} value={v.pendiente} onChange={e => setVol(v.id, { pendiente: +e.target.value })} /></label>}
        </>}
        <label>Apoyado en<select value={v.sobre ?? ''} onChange={e => setVol(v.id, { sobre: e.target.value || undefined })}>
          <option value="">El suelo</option>{apoyos.map(o => <option key={o.id} value={o.id}>Sobre {o.nombre}</option>)}</select></label>
        <div className="quick"><span>Girar:</span>
          <button onClick={() => { set({ sel: { kind: 'vol', id: v.id } }); useStore.getState().rotateSel(-15); }} title="15° antihorario">⟲ 15°</button>
          <button onClick={() => { set({ sel: { kind: 'vol', id: v.id } }); useStore.getState().rotateSel(15); }} title="15° horario">⟳ 15°</button>
          {!v.poly && <><span>Frente al:</span>{([['N', 0], ['E', 90], ['S', 180], ['O', 270]] as [string, number][]).map(([n, a]) => (
            <button key={n} className={v.rot === a ? 'on' : ''} onClick={() => { set({ sel: { kind: 'vol', id: v.id } }); useStore.getState().rotateSel(a - v.rot); }}>{n}</button>))}</>}
        </div>
        <p className="note">Base a {(v.z0 ?? 0).toFixed(1)} m · {v.malla ? 'alero más bajo a' : 'muros hasta'} {(wallTop(v)).toFixed(1)} m.{mounted ? ` Tiene ${mounted} campo(s) de paneles encima: se mueven con él.` : ''}</p>
        <More>
          <Row cols={3}>
            {!simple && <Num label="Alto por piso" unit="m" value={v.altoPiso} min={2} onChange={altoPiso => setVol(v.id, { altoPiso })} />}
            {!simple && v.techo !== 'plano' && <Num label="Alero" unit="m" value={v.alero} min={0} max={2} onChange={alero => setVol(v.id, { alero })} />}
            {!simple && v.techo === 'plano' && <Num label="Parapeto" unit="m" value={v.parapeto} min={0} onChange={parapeto => setVol(v.id, { parapeto })} />}
          </Row>
          <label className="lblsm">Mover con flechas</label>
          <Mover target={{ kind: 'vol', id: v.id }} x={v.x} y={v.y} rot={v.rot} rotLabel="El frente mira al" />
          <Row>
            <Num label="Centro X (Este)" unit="m" value={v.x} onChange={x => { set({ sel: { kind: 'vol', id: v.id } }); useStore.getState().moveVol(v.id, x - v.x, 0); }} />
            <Num label="Centro Y (Norte)" unit="m" value={v.y} onChange={y => { set({ sel: { kind: 'vol', id: v.id } }); useStore.getState().moveVol(v.id, 0, y - v.y); }} />
          </Row>
        </More>
        <div className="addrow">
          <button className="btn ter" onClick={() => dupVol(v.id)}>Duplicar</button>
          <button className="btn sec sm" onClick={() => removeVol(v.id)}>Eliminar</button>
        </div>
      </div>}
      <p className="note tip"><span className="tipl">Consejo</span>Un segundo piso más chico es un Cuerpo apilado sobre otro de techo plano. Un estanque, una bodega o cualquier objeto es un Bloque o una Figura; también proyectan sombra y pueden llevar paneles encima.</p>
    </>
  );
}

// ---------- 3. Paneles ----------
export function Paneles() {
  const p = useStore(s => s.project), sel = useStore(s => s.sel), { setField, setMontaje, addField, mountField, removeField, setModulo, set } = useStore.getState();
  const { fieldInfo, lay } = useSim(), panelTool = useStore(s => s.panelTool);
  const panelTarget = useStore(s => s.panelTarget), groundPoint = useStore(s => s.groundPoint);
  // destino del próximo campo: el elegido (clic en el 3D o en la lista) o, si no hay, el techo más grande
  const target = panelTargetOf(p.volumes, panelTarget);
  const targetName = target === 'suelo' ? 'el suelo' : `el techo de ${p.volumes.find(v => v.id === target)?.nombre}`;
  const f = sel?.kind === 'field' ? p.fields.find(x => x.id === sel.id) : undefined;
  const info = f ? fieldInfo.find(i => i.id === f.id) : undefined;
  const kwp = (lay.modules.length * p.modulo.pmax) / 1000, importados = filasDelPlano(p);
  return (
    <>
      <div className="total"><b>{lay.modules.length}</b> módulos · <b>{kwp.toFixed(2)}</b> kWp</div>
      <Seg value={panelTool} options={[['mover', '✥ Mover campos'], ['modulos', '▦ Quitar / poner módulos']]} onChange={v => set({ panelTool: v })} />
      <p className="note">{panelTool === 'mover'
        ? <><b>Arrastra</b> un campo con el mouse en el 3D para moverlo: llévalo a otro techo o al suelo y queda montado ahí. Los campos nuevos vienen de 4 módulos por fila × 2 filas. <b>Clic en un techo o en el suelo</b> para elegir dónde va el próximo campo.</>
        : <><b>Clic en un módulo</b> en el 3D para quitarlo; su lugar queda marcado en amarillo y otro clic lo vuelve a poner.</>}</p>
      <div className="list">
        {p.fields.map((x, i) => {
          // las filas de un plano importado no se listan: sus módulos se ven por string, en Eléctrico
          if (importados.has(x.id)) return null;
          const fi = fieldInfo[i], n = lay.modules.filter(m => m.field === i).length;
          return <button key={x.id} className={'item' + (f?.id === x.id ? ' on' : '')} onClick={() => set({ sel: { kind: 'field', id: x.id } })}>
            <b>{x.nombre}</b><span>{n} mód. · {fi?.superficie} · {fi?.tilt.toFixed(0)}° hacia el {rumbo(fi?.azim ?? 0)}{fi?.avisos.length ? ' · ⚠' : ''}</span></button>;
        })}
      </div>
      <label className="lblsm">Nuevo campo en <span className="am">(o haz clic en un techo o en el suelo del 3D)</span></label>
      <div className="addrow">
        <select className="volsel" value={target} onChange={e => set({ panelTarget: e.target.value, groundPoint: null })} title="Cuerpo o suelo donde se agrega el próximo campo">
          {p.volumes.map(v => <option key={v.id} value={v.id}>Techo de: {v.nombre}</option>)}
          <option value="suelo">Suelo / carport{target === 'suelo' && groundPoint ? ' (punto clicado)' : ''}</option></select>
        <button className="btn ter" onClick={() => (target === 'suelo' ? addField('suelo', undefined, groundPoint ?? undefined) : addField('techo', target))}>+ Agregar campo en {targetName}</button>
      </div>
      {f && info && <div className="card">
        <label>Nombre<input value={f.nombre} onChange={e => setField(f.id, { nombre: e.target.value })} /></label>
        <label>Va montado sobre
          <select value={f.vol ?? ''} onChange={e => mountField(f.id, e.target.value || null)}>
            {p.volumes.map(v => <option key={v.id} value={v.id}>Techo de: {v.nombre}</option>)}
            <option value="">Suelo / carport</option>
          </select></label>
        <Row>
          <Num label="Filas" value={f.filas} step={1} min={1} max={50} onChange={v => setField(f.id, { filas: Math.round(v) })} />
          <Num label="Módulos por fila" value={f.mods} step={1} min={1} max={100} onChange={v => setField(f.id, { mods: Math.round(v) })} />
        </Row>
        <Inclinacion f={f} tilt={info.tilt} />
        <label className="lblsm">Módulo</label>
        <Seg value={f.orient} options={[['V', 'Vertical'], ['H', 'Horizontal']]} onChange={orient => setField(f.id, { orient })} />
        <label className="lblsm">Montaje</label>
        <Seg value={f.montaje} options={[['coplanar', 'Pegado al techo'], ['inclinada', 'Con estructura']]} onChange={montaje => setMontaje(f.id, montaje)} />
        <label className="lblsm">Posición{(f.montaje === 'inclinada' || info.tilt === 0) ? ' y orientación' : ''}</label>
        <Mover target={{ kind: 'field', id: f.id }} x={f.x} y={f.y} rot={f.montaje === 'inclinada' || info.tilt === 0 ? f.azim : undefined} rotLabel="Miran al" />
        <p className="note">Resultado: inclinación {info.tilt.toFixed(1)}° hacia el {rumbo(info.azim)} ({info.azim.toFixed(0)}°){f.montaje === 'coplanar' && info.tilt > 0 ? ', igual que el faldón' : ''}.</p>
        {info.avisos.map(a => <div key={a} className="warn">⚠ {a}</div>)}
        {(f.quitados?.length ?? 0) > 0 && <div className="addrow"><button className="btn ter" onClick={() => setField(f.id, { quitados: [] })}>Volver a poner los {f.quitados!.length} módulos quitados</button></div>}
        <More>
          <Row cols={3}>
            <Num label="Centro X" unit="m" value={f.x} onChange={x => setField(f.id, { x })} />
            <Num label="Centro Y" unit="m" value={f.y} onChange={y => setField(f.id, { y })} />
            <Num label="Altura" unit="m" value={f.altura} min={0} onChange={altura => setField(f.id, { altura })} />
          </Row>
          <Row cols={3}>
            <Num label="En alto" value={f.enAlto} step={1} min={1} max={10} onChange={v => setField(f.id, { enAlto: Math.round(v) })} />
            {f.montaje === 'inclinada' && <Num label="Distancia filas" unit="m" value={f.pitch} min={0.5} onChange={pitch => setField(f.id, { pitch })} />}
            {f.montaje === 'inclinada' && <Num label="Azimut" unit="°" value={f.azim} step={1} onChange={azim => setField(f.id, { azim })} />}
          </Row>
          <p className="note">X = metros hacia el Este, Y = metros hacia el Norte (0, 0 = centro de la casa por defecto).</p>
          <Row>
            <Num label="Uc térmico*" unit="W/m²·K" value={ucOf(f)} step={1} min={5} max={60} onChange={uc => setField(f.id, { uc })} />
            {f.uc != null && <button className="btn ter sm" onClick={() => setField(f.id, { uc: undefined })} title="Vuelve al valor del montaje">Usar el del montaje ({ucDefault(f)})</button>}
          </Row>
          <p className="note">* Supuesto a calibrar. Temperatura de celda Tc = Ta + 0,9·G·(1 − η)/Uc (PVsyst). Por defecto según el montaje: {UC_MONTAJE.coplanar} pegado a la superficie, {UC_MONTAJE.techoInclinada} con estructura sobre un techo, {UC_MONTAJE.suelo} con estructura elevada en el suelo.</p>
        </More>
        <div className="addrow">
          {f.vol && <button className="btn ter" onClick={() => mountField(f.id, f.vol!)} title="Vuelve a ubicar y dimensionar el campo para que llene el faldón que mira al norte">Ajustar al techo</button>}
          <button className="btn sec sm" onClick={() => removeField(f.id)}>Eliminar campo</button>
        </div>
      </div>}
      {!f && p.fields.length > 0 && <p className="note">Elige un campo de la lista (o haz clic en él en el 3D) para editarlo.</p>}
      <p className="note tip"><span className="tipl">Consejo</span>Los módulos que no caben (fuera del techo, sobre la cumbrera o chocando con una chimenea, un objeto u otro cuerpo) se ven en gris y no se calculan. Para esquivar algo puntual (una claraboya, una antena), usa «Quitar / poner módulos».</p>
      <More label="Módulo y medidas">
        <ModuloPicker />
        <Row cols={3}>
          <Num label="Largo" unit="m" value={p.modulo.largo} step={0.001} min={0.5} onChange={largo => setModulo({ largo, modelo: 'custom' })} />
          <Num label="Ancho" unit="m" value={p.modulo.ancho} step={0.001} min={0.3} onChange={ancho => setModulo({ ancho, modelo: 'custom' })} />
          <Num label="Separación" unit="m" value={p.modulo.gap} step={0.01} min={0} onChange={gap => setModulo({ gap })} />
        </Row>
      </More>
    </>
  );
}

/**
 * Inclinación de los módulos, de 0 a 30°, igual para verticales y horizontales. En un campo pegado al techo
 * muestra la del faldón; al moverla el campo pasa a ir con estructura.
 */
const TILT_PRESETS = [0, 10, 15, 20, 25, 30];
function Inclinacion({ f, tilt }: { f: Field; tilt: number }) {
  const { setField, setMontaje } = useStore.getState(), coplanar = f.montaje === 'coplanar';
  const shown = Math.round(Math.min(TILT_MAX, Math.max(TILT_MIN, coplanar ? tilt : f.tilt)));
  const put = (t: number) => {
    if (coplanar) setMontaje(f.id, 'inclinada');
    setField(f.id, { tilt: t, rango: rangoDe(t) });
  };
  return (
    <div className="incl">
      <label>Inclinación: <b className="am">{coplanar ? Math.round(tilt) : f.tilt}°</b>{coplanar ? <span className="unit"> (la del techo; al cambiarla va con estructura)</span> : null}
        <input type="range" min={TILT_MIN} max={TILT_MAX} step={1} value={shown} onChange={e => put(+e.target.value)} /></label>
      <div className="seg">{TILT_PRESETS.map(t => <button key={t} className={!coplanar && f.tilt === t ? 'on' : ''} onClick={() => put(t)}>{t}°</button>)}</div>
    </div>
  );
}

// ---------- 4. Sombras del entorno ----------
/** Cables del poste elegido: conectar con otro poste, comba (flecha) y diámetro. */
function CablesPoste({ o }: { o: Obstacle }) {
  const p = useStore(s => s.project), { addCable, setCable, removeCable, addObs, set } = useStore.getState();
  const mine = p.cables.filter(c => c.a === o.id || c.b === o.id);
  const otros = p.obstacles.filter(x => x.tipo === 'poste' && x.id !== o.id && !mine.some(c => c.a === x.id || c.b === x.id));
  const num = (id: string) => p.obstacles.filter(x => x.tipo === 'poste').findIndex(x => x.id === id) + 1;
  const dist = (id: string) => { const b = p.obstacles.find(x => x.id === id); return b ? Math.hypot(b.x - o.x, b.y - o.y) : 0; };
  return (
    <>
      <label className="lblsm">Cables</label>
      {mine.map(c => {
        const other = c.a === o.id ? c.b : c.a;
        return <div key={c.id} className="cable">
          <div className="cablehead"><span>Hacia el poste {num(other)} · {dist(other).toFixed(1)} m</span>
            <button className="x" onClick={() => removeCable(c.id)} title="Quitar cable">✕</button></div>
          <Row>
            <Num label="Comba (flecha)" unit="m" value={c.flecha} step={0.1} min={0} max={10} onChange={flecha => setCable(c.id, { flecha })} />
            <Num label="Diámetro" unit="cm" value={+(c.diam * 100).toFixed(1)} step={0.5} min={0.5} max={30} onChange={v => setCable(c.id, { diam: v / 100 })} />
          </Row>
        </div>;
      })}
      {otros.length > 0
        ? <div className="addrow">{otros.map(x => <button key={x.id} className="btn ter" onClick={() => addCable(o.id, x.id)}>+ Cable al poste {num(x.id)} ({dist(x.id).toFixed(1)} m)</button>)}</div>
        : <div className="addrow"><button className="btn ter" onClick={() => { const id = o.id; addObs('poste'); const n = useStore.getState().project.obstacles; const nuevo = n[n.length - 1]; if (nuevo) { addCable(id, nuevo.id); set({ sel: { kind: 'obs', id: nuevo.id } }); } }}>+ Otro poste con cable</button></div>}
      {mine.length > 0 && <p className="note">El cable cuelga de la punta de los postes; la comba es cuánto baja al medio. Los cables delgados dan sombras angostas: se calculan, pero su efecto suele ser pequeño.</p>}
    </>
  );
}

export function Objetos() {
  const p = useStore(s => s.project), sel = useStore(s => s.sel), { setObs, addObs, removeObs, confirmarAlto, siguienteVecino, set } = useStore.getState();
  const o = sel?.kind === 'obs' ? p.obstacles.find(x => x.id === sel.id) : undefined;
  const dist = o ? distanceToHouse(p, o) : null;
  return (
    <>
      <div className="obsgrid">
        {(Object.keys(OBS_LBL) as ObsType[]).map(t => <button key={t} onClick={() => addObs(t)}>{OBS_ICON[t]}+ {OBS_LBL[t]}</button>)}
      </div>
      <Vecinos />
      {p.obstacles.length === 0 && <p className="note">No hay objetos. Si nada da sombra, puedes pasar al siguiente paso.</p>}
      <div className="list">
        {p.obstacles.map(x => {
          const d = distanceToHouse(p, x);
          return <button key={x.id} className={'item' + (o?.id === x.id ? ' on' : '')} onClick={() => set({ sel: { kind: 'obs', id: x.id } })}>
            <b>{OBS_ICON[x.tipo]} {OBS_LBL[x.tipo]}</b><span>{x.alto} m de alto{x.porConfirmar ? ' (por confirmar)' : ''}{d ? (d.inside ? ' · sobre la casa' : ` · a ${d.d.toFixed(1)} m de la casa`) : ''}</span></button>;
        })}
      </div>
      {o && <div className="card" id="ficha-objeto">
        <div className="eff"><span>Distancia a la casa</span><b>{dist ? (dist.inside ? 'sobre la casa' : `${dist.d.toFixed(2)} m`) : '—'}</b></div>
        <Row>
          <Num label={o.tipo === 'chimenea' ? 'Alto sobre techo' : 'Alto'} unit="m" value={o.alto} min={0.1} onChange={alto => setObs(o.id, { alto })} />
          {o.tipo === 'arbol' && <Num label="Diámetro copa" unit="m" value={o.copa} min={0.5} onChange={copa => setObs(o.id, { copa })} />}
          {o.tipo === 'poste' && <Num label="Diámetro" unit="m" value={o.ancho} min={0.05} onChange={ancho => setObs(o.id, { ancho })} />}
        </Row>
        {o.porConfirmar && <div className="warn">
          Alto por confirmar: {o.mapa?.alto === 'mapa' ? 'viene del mapa, sin revisar' : o.mapa?.alto === 'pisos' ? `el mapa solo trae los pisos y se usaron ${String(ALTO_PISO).replace('.', ',')} m por piso` : 'el mapa no lo trae y se supusieron 2 pisos'}. Cámbialo por el real, o confírmalo si está bien.
          <button className="btn ter sm" onClick={() => { confirmarAlto(o.id); siguienteVecino(); verFicha(); }}>Confirmar {String(o.alto).replace('.', ',')} m</button>
          <button className="btn ter sm" onClick={() => { siguienteVecino(); verFicha(); }}>Saltar al siguiente</button>
        </div>}
        {o.mapa?.irregular && <p className="note">Su contorno no es un rectángulo: este lo encierra completo y puede dar sombra de más. Ajusta sus medidas si está cerca de los paneles.</p>}
        {o.tipo === 'arbol' && <CopaLuz key={o.id} o={o} />}
        {o.tipo === 'ladera' && <>
          <Row>
            <Num label="Inclinación" unit="°" value={o.pend ?? LADERA_PEND} step={1} min={1} max={89} onChange={pend => setObs(o.id, { pend })} />
            <Num label="Largo" unit="m" value={o.ancho} step={1} min={1} onChange={ancho => setObs(o.id, { ancho })} />
          </Row>
          <Row>
            {dist && !dist.inside && <Num label="Distancia del pie" unit="m" value={+dist.d.toFixed(2)} step={0.5} min={0.1} onChange={d => { const q = laderaA(p, o, d); if (q) setObs(o.id, q); }} />}
            <Num label={`Sube hacia (${rumbo(o.rot)})`} unit="°" value={o.rot} step={5} min={0} max={360} onChange={rot => setObs(o.id, { rot })} />
          </Row>
          <p className="note">Alto: desde el suelo de la casa hasta la cima. Avanza {laderaFondo(o).toFixed(1)} m del pie a la cima. Las medidas iniciales son de ejemplo: <b>cámbialas por las del terreno</b>. Para cerros lejanos usa el horizonte de PVGIS (paso Sitio).</p>
        </>}
        <label className="lblsm">Posición{['edificio', 'muro', 'chimenea'].includes(o.tipo) ? ' y giro' : ''}</label>
        <Mover target={{ kind: 'obs', id: o.id }} x={o.x} y={o.y} rot={['edificio', 'muro', 'chimenea'].includes(o.tipo) ? o.rot : undefined} />
        <More label="Posición exacta (metros)">
          <Row>
            <Num label="X (Este)" unit="m" value={o.x} onChange={x => setObs(o.id, { x })} />
            <Num label="Y (Norte)" unit="m" value={o.y} onChange={y => setObs(o.id, { y })} />
          </Row>
        </More>
        {['edificio', 'muro', 'chimenea'].includes(o.tipo) && <More label="Medidas">
          <Row cols={3}>
            <Num label={o.tipo === 'muro' ? 'Largo' : 'Ancho'} unit="m" value={o.ancho} min={0.1} onChange={ancho => setObs(o.id, { ancho })} />
            <Num label={o.tipo === 'muro' ? 'Espesor' : 'Fondo'} unit="m" value={o.largo} min={0.05} onChange={largo => setObs(o.id, { largo })} />
          </Row>
        </More>}
        {o.tipo === 'poste' && <CablesPoste o={o} />}
        <p className="note"><b>Arrastra</b> el objeto en el 3D o usa las flechas. La línea punteada marca la distancia libre a la casa.</p>
        <button className="btn sec sm" onClick={() => removeObs(o.id)}>Eliminar objeto</button>
      </div>}
      <p className="note tip"><span className="tipl">Consejo</span>Abajo, en el <b>diagrama solar</b>, la zona gris es lo que tapa el sol: si la curva de un mes pasa por ahí, hay sombra en ese mes y hora.</p>
    </>
  );
}

// ---------- 5. Simular ----------
function ClimaBox() {
  const clima = useStore(s => s.project.clima), site = useStore(s => s.project.site), { setClimaData, setSite } = useStore.getState();
  const file = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  const sum = clima ? weatherSummary(clima) : null;
  return (
    <>
      <p className="note">Carga el archivo horario del <a href="https://solarexplorer.minenergia.cl/" target="_blank" rel="noreferrer">Explorador Solar</a> (Descargas → “Datos Horarios TMY SAM” o “PVsyst”), o un EPW / CSV de PVGIS, Meteonorm o SAM.</p>
      <div className="addrow">
        <button className="btn ter" onClick={() => file.current?.click()}>{clima ? 'Cambiar archivo' : 'Cargar archivo de clima'}</button>
        {clima && <button className="btn ter" onClick={() => setClimaData(null)}>Quitar</button>}
      </div>
      <input ref={file} type="file" accept=".csv,.epw,.txt,.json,.tm2" hidden onChange={async e => {
        const f = e.target.files?.[0]; if (!f) return; setErr('');
        try {
          const w = parseWeather(await f.text(), f.name, site);
          setClimaData(w);
          if (w.lat != null && w.lon != null && (Math.abs(w.lat - site.lat) > 0.05 || Math.abs(w.lon - site.lon) > 0.05)) setSite({ lat: +w.lat.toFixed(4), lon: +w.lon.toFixed(4), nombre: '' });
        } catch (x) { setErr((x as Error).message); }
        e.target.value = '';
      }} />
      {err && <div className="warn">⚠ {err}</div>}
      {clima && sum && <div className="card thin">
        <div className="eff"><span>{clima.fuente}</span><b>{clima.nombre}</b></div>
        <p className="note">{describirPaso(clima)} · GHI {sum.ghi.toFixed(0)} kWh/m²·año · T media {sum.tmed.toFixed(1)} °C · UTC{clima.tz >= 0 ? '+' : ''}{clima.tz}</p>
      </div>}
    </>
  );
}

export function Simular() {
  const sim = useSim();
  const mode = useStore(s => s.mode), clima = useStore(s => s.clima), sub = useStore(s => s.sub), fecha = useStore(s => s.fecha);
  const busy = useStore(s => s.busy), error = useStore(s => s.error), day = useStore(s => s.day), yearRes = useStore(s => s.yearRes), stale = useStore(s => s.stale);
  const set = useStore(s => s.set);
  const [periodo, setPeriodo] = useState<'dia' | 'anio'>(mode === 'dia' ? 'dia' : 'anio');
  const R = periodo === 'dia' ? day : yearRes, ok = !!R && R.mods.length === sim.lay.modules.length;
  const W = ok ? R!.mods.reduce((s, r) => s + r.Gtot, 0) || 1 : 1;
  const el = ok ? R!.elec : null, pt = el && perdidaTotal(el), per = periodo === 'anio' ? 'en el año' : 'en el día';
  // los módulos sin string no entran en la pérdida total: se informan aparte, con su pérdida propia
  const sueltos = el ? R!.mods.map((r, i) => ({ r, i })).filter(x => el.mods[x.i].s < 0) : [], wS = sueltos.reduce((s, x) => s + x.r.Gtot, 0) || 1;
  const perdS = sueltos.reduce((s, x) => s + x.r.perdElec * x.r.Gtot, 0) / wS;
  const sombra = ok ? R!.mods.reduce((s, r) => s + r.sombraDirecta * r.Gtot, 0) / W : 0;
  if (!sim.lay.modules.length) return <div className="warn">⚠ Primero agrega paneles en el paso Paneles.</div>;
  return (
    <>
      <H3>¿Qué quieres simular?</H3>
      <div className="choice">
        <button className={periodo === 'anio' ? 'on' : ''} onClick={() => setPeriodo('anio')}><b>Año completo</b><span>Pérdida total por sombra en el año (recomendado)</span></button>
        <button className={periodo === 'dia' ? 'on' : ''} onClick={() => setPeriodo('dia')}><b>Un día</b><span>Ver hora a hora un día específico</span></button>
      </div>
      {periodo === 'dia' && <label>Día<input type="date" value={fecha} onChange={e => e.target.value && set({ fecha: e.target.value, day: null })} /></label>}
      {periodo === 'anio' && <>
        <H3>Datos de clima</H3>
        <Seg value={clima} options={[['despejado', 'Cielo despejado'], ['archivo', 'Archivo'], ['pvgis', 'PVGIS']] as [Clima, string][]} onChange={c => set({ clima: c })} />
        <p className="note">{clima === 'despejado' ? 'Supone sol todos los días: sirve para comparar sombras, no para estimar energía real.' : clima === 'pvgis' ? 'Año típico de PVGIS para estas coordenadas (requiere conexión a internet).' : 'Usa un año típico medido para tu ubicación.'}</p>
        {clima === 'archivo' && <ClimaBox />}
      </>}
      <button className="btn pri big" disabled={busy != null} onClick={() => (periodo === 'anio' ? analyzeYear(sim) : analyzeDay(sim))}>
        {busy != null ? `Calculando… ${Math.round(busy * 100)}%` : `▶ Simular ${periodo === 'anio' ? 'el año' : 'el día'}`}</button>
      {busy != null && <div className="prog"><div style={{ width: `${Math.round(busy * 100)}%` }} /></div>}
      {error && <div className="warn">⚠ {error}</div>}
      {ok && <div className="card result">
        {pt ? <>
          <div className="eff" title="1 − energía con sombra / energía sin sombra, de los paneles que están en strings"><span>Pérdida total de energía por sombra {per}</span><b className="xl">{pct(pt.total)}</b></div>
          <div className="desg">
            <div title="Luz directa y difusa que no llega a los paneles"><span>Irradiancia</span><b>{pct(pt.irr)}</b></div>
            <div title="Sombra desigual dentro de cada panel (diodos bypass)"><span>Eléctrica del módulo</span><b>{pct(pt.mod)}</b></div>
            <div title="Desajuste entre los paneles del string y ventana de voltaje del MPPT"><span>String + MPPT</span><b>{pct(pt.str + pt.win)}</b></div>
          </div>
        </> : <div className="warn">⚠ Ningún panel está en un string: no hay energía que comparar. Asígnalos en el paso Eléctrico.</div>}
        {sueltos.length > 0 && <div className="warn">⚠ {sueltos.length} módulo(s) sin string, fuera de esta cifra: {sueltos.slice(0, 6).map(x => sim.lay.modules[x.i].id).join(', ')}{sueltos.length > 6 ? '…' : ''}. Cada uno por separado perdería {pct(perdS)} en promedio.</div>}
        <p className="note">Sombra directa: {pct(sombra)}. Es la parte de la luz directa que queda tapada, no la pérdida de energía. El detalle por módulo está abajo y el color de cada panel en el 3D. En «Con / sin un panel» ves si un panel ayuda o perjudica.</p>
        {stale && <div className="warn">⚠ Cambiaste algo después de simular: vuelve a simular.</div>}
      </div>}
      <More label="Pérdidas del sistema (supuestos a calibrar)">
        <PerdidasCfg />
      </More>
      <More label="Precisión del cálculo">
        <label>Puntos por celda<select value={sub} onChange={e => set({ sub: +e.target.value, day: null, yearRes: null })}>
          <option value={1}>1 (rápido)</option><option value={2}>4 (recomendado)</option><option value={3}>9 (fino)</option></select></label>
      </More>
    </>
  );
}

const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
/** Pérdidas del sistema fuera de la sombra. Todas son supuestos: se calibran comparando con la producción real. */
function PerdidasCfg() {
  const q = useStore(s => s.project.elec.perdidas), { setPerdidas } = useStore.getState();
  const P = (v: number) => +(v * 100).toFixed(2), pctNum = (label: string, k: 'mismatch' | 'lid' | 'degAnual' | 'cablesDc' | 'cablesAc' | 'disponibilidad', max = 20) =>
    <Num label={label} unit="%" value={P(q[k])} step={0.1} min={0} max={max} onChange={v => setPerdidas({ [k]: v / 100 })} />;
  const igual = q.suciedad.every(x => x === q.suciedad[0]);
  return (
    <>
      <p className="note">Valores por defecto de referencia, <b>no medidos</b>: ajústalos al comparar con la producción real (FusionSolar). Cambiarlos requiere volver a simular.</p>
      <Row>
        <Num label={igual ? 'Suciedad (todo el año)' : 'Suciedad (todo el año)*'} unit="%" value={P(igual ? q.suciedad[0] : q.suciedad.reduce((a, b) => a + b, 0) / 12)} step={0.5} min={0} max={30}
          onChange={v => setPerdidas({ suciedad: Array<number>(12).fill(v / 100) })} />
        {pctNum('Mismatch de fabricación', 'mismatch')}
      </Row>
      {!igual && <p className="note">* Promedio de los 12 meses; al editarlo se aplica a todos.</p>}
      <More label="Suciedad mes a mes">
        {[0, 3, 6, 9].map(i0 => <Row cols={3} key={i0}>{[i0, i0 + 1, i0 + 2].map(i =>
          <Num key={i} label={MESES_CORTOS[i]} unit="%" value={P(q.suciedad[i])} step={0.5} min={0} max={30} onChange={v => setPerdidas({ suciedad: q.suciedad.map((x, j) => (j === i ? v / 100 : x)) })} />)}</Row>)}
      </More>
      <Row cols={3}>
        {pctNum('LID', 'lid')}
        {pctNum('Degradación', 'degAnual', 5)}
        <Num label="Año de operación" value={q.anio} step={1} min={1} max={40} onChange={v => setPerdidas({ anio: Math.round(v) })} />
      </Row>
      <Row cols={3}>
        {pctNum('Cables DC a STC', 'cablesDc')}
        {pctNum('Cables AC a STC', 'cablesAc')}
        {pctNum('Disponibilidad', 'disponibilidad')}
      </Row>
      <p className="note">La suciedad se descuenta de la irradiancia antes del modelo eléctrico; el resto, de la potencia después del MPPT. Degradación en %/año: el año 1 lleva solo el LID. Los cables pierden ese % a potencia STC y menos con poca potencia (pérdida ∝ P²). La eficiencia y la potencia del inversor están en el paso Eléctrico.</p>
    </>
  );
}

// ---------- 6. Eléctrico ----------
/** Selector de modelo de panel (catálogo o personalizado) con aviso para proyectos antiguos. */
export function ModuloPicker() {
  const m = useStore(s => s.project.modulo), { setModulo } = useStore.getState(), cat = panelById(m.modelo);
  return (
    <>
      <label>Modelo de panel<select value={cat ? m.modelo : 'custom'} onChange={x => { const c = panelById(x.target.value); setModulo(c ? panelSpec(c, m.gap) : { modelo: 'custom' }); }}>
        {PANELES.map(c => <option key={c.id} value={c.id}>{c.nombre} · {c.parte}</option>)}
        <option value="custom">Personalizado (datos a mano)</option></select></label>
      <p className="note">{m.pmax} W · {m.tipo === 'half' ? `half-cut ${m.celdas}` : `${m.celdas} celdas`} · {(m.largo * 1000).toFixed(0)} × {(m.ancho * 1000).toFixed(0)} mm{m.bifacial > 0 ? ` · bifacial ${Math.round(m.bifacial * 100)} %` : ''}</p>
      {m.modelo === 'legacy' && <div className="warn">⚠ Proyecto antiguo: el módulo se cargó como celda entera ({m.celdas} celdas). Si el panel es half-cut (los del catálogo lo son), elige su modelo para simularlo como tal.</div>}
    </>
  );
}
/** Datos de ficha editables; cualquier cambio eléctrico pasa el módulo a «Personalizado» (salvo el NOCT). */
function FichaModulo() {
  const m = useStore(s => s.project.modulo), { setModulo } = useStore.getState(), cat = panelById(m.modelo);
  const edit = (x: Partial<ModuleSpec>) => setModulo({ ...x, modelo: 'custom' });
  return (
    <>
      <Row cols={3}>
        <Num label="Pmax" unit="W" value={m.pmax} step={5} min={50} onChange={pmax => edit({ pmax })} />
        <Num label="Voc" unit="V" value={m.voc} min={5} onChange={voc => edit({ voc })} />
        <Num label="Isc" unit="A" value={m.isc} min={0.5} onChange={isc => edit({ isc })} />
      </Row>
      <Row cols={3}>
        <Num label="Vmp" unit="V" value={m.vmp} min={5} onChange={vmp => edit({ vmp })} />
        <Num label="Imp" unit="A" value={m.imp} min={0.5} onChange={imp => edit({ imp })} />
        <label>Tipo de celda<select value={m.tipo} onChange={x => { const tipo = x.target.value as TipoCelda; edit({ tipo, celdas: validCeldas(tipo, m.celdas) }); }}>
          <option value="entera">Entera</option><option value="half">Half-cut</option></select></label>
      </Row>
      <Row cols={3}>
        <label>Celdas<select value={m.celdas} onChange={x => edit({ celdas: +x.target.value as Celdas })}>
          {CELDAS_VALIDAS[m.tipo].map(n => <option key={n} value={n}>{n}{m.tipo === 'half' ? ' medias' : ''}</option>)}</select></label>
        <Num label="γ Pmax" unit="%/°C" value={m.gammaP} step={0.01} onChange={gammaP => edit({ gammaP })} />
        <Num label="β Voc" unit="%/°C" value={m.betaVoc} step={0.01} onChange={betaVoc => edit({ betaVoc })} />
      </Row>
      <Row cols={3}>
        <Num label={cat?.noctSupuesto ? 'NOCT*' : 'NOCT'} unit="°C" value={m.noct} step={1} onChange={noct => setModulo({ noct })} />
        <Num label="Bifacialidad" unit="%" value={Math.round(m.bifacial * 100)} step={5} min={0} max={100} onChange={v => edit({ bifacial: v / 100 })} />
      </Row>
      <p className="note">{cat?.noctSupuesto ? '* NOCT no indicado en la ficha (45 °C). ' : ''}El NOCT solo se guarda: la temperatura de celda se calcula con el Uc del montaje de cada campo (paso Paneles → campo → Más opciones).</p>
      <p className="note">Vmp×Imp = {(m.vmp * m.imp).toFixed(0)} W{Math.abs(m.vmp * m.imp - m.pmax) > m.pmax * 0.03 ? ' ⚠ no coincide con Pmax' : ''}. {m.tipo === 'half'
        ? `Half-cut: grilla 6 × ${m.celdas / 6} medias celdas; cada diodo bypass cubre las dos mitades del grupo en paralelo.`
        : `Celda entera: grilla 6 × ${m.celdas / 6}.`}{m.bifacial > 0 ? ' La cara trasera del bifacial no se simula (solo se guarda la bifacialidad).' : ''}</p>
    </>
  );
}

/** Optimizador: modelo, datos, compatibilidad con el panel y umbral de la recomendación. */
function OptimizadorCfg() {
  const e = useStore(s => s.project.elec), { setElec } = useStore.getState(), { rs } = useSim(), c = rs.compat;
  const gen = e.optModelo === 'generico', o = optimizerOf(e), u = e.umbral, setU = (x: Partial<typeof u>) => setElec({ umbral: { ...u, ...x } });
  return (
    <>
      <Row cols={2}>
        <label>Modelo<select value={e.optModelo} onChange={x => { const precio = OPTIMIZADORES.find(q => q.id === x.target.value)?.precio; setElec({ optModelo: x.target.value, ...(precio ? { umbral: { ...u, costo: precio } } : {}) }); }}>
          {OPTIMIZADORES.map(o => <option key={o.id} value={o.id}>{o.nombre}</option>)}</select></label>
        <Num label="Eficiencia η" unit="%" value={+(e.optEff * 100).toFixed(1)} step={0.1} min={90} max={100} onChange={v => setElec({ optEff: v / 100 })} />
      </Row>
      {gen ? <Row cols={3}>
        <Num label="P nominal" unit="W" value={e.optGen.pnom} step={10} min={50} onChange={pnom => setElec({ optGen: { ...e.optGen, pnom } })} />
        <Num label="Isc máx." unit="A" value={e.optGen.iscMax} step={0.1} min={1} onChange={iscMax => setElec({ optGen: { ...e.optGen, iscMax } })} />
        <Num label="Vin máx." unit="V" value={e.optGen.vinMax} step={1} min={10} onChange={vinMax => setElec({ optGen: { ...e.optGen, vinMax } })} />
      </Row> : <p className="note">{o.pnom} W nominal (+{Math.round(o.tolP * 100)} %, tope {Math.round(o.pnom * (1 + o.tolP))} W) · Isc máx. {String(o.iscMax).replace('.', ',')} A · Vin máx. {o.vinMax} V{o.precio ? ` · equipo $${o.precio.toLocaleString('es-CL')}` : ''}.</p>}
      {c.nivel === 'ok' && <p className="note">✓ Compatible con el panel elegido.</p>}
      {c.nivel !== 'ok' && c.motivos.map(m => <div key={m} className="warn">⚠ {c.nivel === 'bloqueado' ? 'No se puede asignar: ' : 'Al límite: '}{m}</div>)}
      {c.notas.map(n => <p key={n} className="note">{n}</p>)}
      <label className="seglbl">Umbral de la recomendación</label>
      <Seg value={u.modo} options={[['auto', 'Automático'], ['kwh', 'kWh/año'], ['economico', 'Económico']]} onChange={modo => setU({ modo })} />
      {u.modo === 'auto' && <p className="note">Se recomienda un optimizador si recupera al menos el 3 % de la energía anual sin sombra de un módulo.</p>}
      {u.modo === 'kwh' && <Row><Num label="Ganancia mínima" unit="kWh/año" value={u.kwh} step={1} min={0} onChange={kwh => setU({ kwh })} /></Row>}
      {u.modo === 'economico' && <>
        <Row cols={3}>
          <Num label="Costo optim." unit="CLP" value={u.costo} step={1000} min={0} onChange={costo => setU({ costo })} />
          <Num label="Tarifa" unit="CLP/kWh" value={u.tarifa} step={1} min={1} onChange={tarifa => setU({ tarifa })} />
          <Num label="Años" value={u.anios} step={1} min={1} max={40} onChange={anios => setU({ anios: Math.round(anios) })} />
        </Row>
        <p className="note">Umbral = costo ÷ (tarifa × años) = {umbralKwh(u, 0).toFixed(1)} kWh/año por optimizador.</p>
      </>}
    </>
  );
}

/** Modelo de inversor (catálogo EMAT) y sus datos; cambiar un dato a mano lo pasa a «Personalizado». */
function InversorCfg({ kwp }: { kwp: number }) {
  const e = useStore(s => s.project.elec), { setElec } = useStore.getState(), cat = invById(e.invModelo), ficha = etaDeFicha(e.invModelo, e.invEta);
  const edit = (x: Parameters<typeof setElec>[0]) => setElec({ ...x, invModelo: 'custom' });
  const grupo = (fase: string) => INVERSORES.filter(c => c.fase === fase).map(c => <option key={c.id} value={c.id}>{c.modelo} · {c.kw} kW</option>);
  return (
    <>
      <label>Modelo de inversor<select value={cat ? cat.id : 'custom'} onChange={x => { const c = invById(x.target.value); setElec(c ? invSpec(c) : { invModelo: 'custom' }); }}>
        <optgroup label="Huawei monofásico">{grupo('Monofásico')}</optgroup>
        <optgroup label="Huawei trifásico">{grupo('Trifásico')}</optgroup>
        <option value="custom">Personalizado (datos a mano)</option></select></label>
      <p className="note">{cat ? <>{cat.fase.toLowerCase()} · SKU {cat.sku} · </> : null}{e.invKw > 0 ? `${e.invKw} kW AC` : 'sin potencia AC (no se calcula recorte)'} · η {(e.invEta * 100).toFixed(1)} %{ficha ? '' : '*'} · {e.nMppt} MPPT × {e.cadenasPorMppt} string · MPPT {e.mpptMin}–{e.mpptMax} V · Vdc máx. {e.vdcMax} V · Isc {e.iscMppt} A por MPPT{e.invKw > 0 && kwp > 0 ? <> · DC/AC {(kwp / e.invKw).toFixed(2)}</> : null}</p>
      <Row>
        <Num label={ficha ? 'Eficiencia' : 'Eficiencia*'} unit="%" value={+(e.invEta * 100).toFixed(2)} step={0.1} min={80} max={100} onChange={v => setElec({ invEta: v / 100 })} />
        <Num label="Potencia AC" unit="kW" value={e.invKw} step={0.5} min={0} onChange={invKw => edit({ invKw })} />
      </Row>
      <p className="note">{ficha ? 'Eficiencia europea de la ficha Huawei.' : cat?.etaEuro != null ? `* Valor distinto al de la ficha Huawei (${(cat.etaEuro * 100).toFixed(1)} %, eficiencia europea).` : '* Supuesto: revisa la eficiencia europea en la ficha del inversor.'} P_AC = mín(P_DC × η, potencia AC) en cada hora.</p>
      <More label="Datos del inversor">
        <Row cols={3}>
          <Num label="MPPT mín." unit="V" value={e.mpptMin} step={5} min={0} onChange={mpptMin => edit({ mpptMin })} />
          <Num label="MPPT máx." unit="V" value={e.mpptMax} step={5} min={10} onChange={mpptMax => edit({ mpptMax })} />
          <Num label="Vdc máx." unit="V" value={e.vdcMax} step={10} min={10} onChange={vdcMax => edit({ vdcMax })} />
        </Row>
        <Row cols={3}>
          <Num label="N° MPPT" value={e.nMppt} step={1} min={1} max={12} onChange={v => edit({ nMppt: Math.round(v) })} />
          <Num label="Strings por MPPT" value={e.cadenasPorMppt} step={1} min={1} max={6} onChange={v => edit({ cadenasPorMppt: Math.round(v) })} />
          <Num label="Isc por MPPT" unit="A" value={e.iscMppt} step={0.5} min={1} onChange={iscMppt => edit({ iscMppt })} />
        </Row>
      </More>
    </>
  );
}

/** Hoja del unilineal del plano importado, con zoom (si el plano la traía). */
function Unilineal() {
  const u = useStore(s => s.project.plano?.unilineal), [ver, setVer] = useState(false), data = useFoto(ver ? u?.key : undefined);
  if (!u) return null;
  return <>
    <button className="btn sec sm" onClick={() => setVer(true)} title="La hoja del unilineal del plano importado, para acercarla y alejarla">Ver unilineal del plano (hoja {u.hoja})</button>
    {ver && <VisorHoja src={data} titulo={`Unilineal · hoja ${u.hoja}`} cerrar={() => setVer(false)} />}
  </>;
}
export function Electrico() {
  const p = useStore(s => s.project), tool = useStore(s => s.tool), active = useStore(s => s.activeString);
  const { setElec, set } = useStore.getState(), { rs, lay } = useSim();
  const e = p.elec;
  const { editStrings, assignString } = useStore.getState(), selModule = useStore(s => s.selModule);
  const strings = stringsOf(p, lay), activo = strings.find(s => s.id === active);
  const edit = (id: string, x: Partial<StringCfg>) => editStrings(ss => ss.map(s => (s.id === id ? { ...s, ...x } : s)));
  const toAuto = () => { if (e.modo === 'manual' && confirm('¿Volver a la asignación automática? Se perderán los cambios hechos a mano.')) { setElec({ modo: 'auto', strings: [] }); set({ activeString: null }); } };
  const m = lay.modules[selModule], mEx = !!m && rs.excluded.includes(selModule), mStr = m && !mEx ? rs.strings[rs.stringOf[selModule]]?.id ?? '' : '';
  const sinString = lay.modules.filter((_, i) => rs.stringOf[i] < 0 && !rs.excluded.includes(i)).length;
  const TOOLS: [ElecTool, string][] = [['string', 'Asignar string'], ['optimizador', 'Optimizador'], ['excluir', 'Excluir']];
  return (
    <>
      <div className="total"><b>{rs.strings.length}</b> string(s) · <b>{rs.optimized.length}</b> optimizador(es) · <b>{rs.excluded.length}</b> excluido(s)</div>
      {rs.avisos.map(a => <div key={a} className="warn">⚠ {a}</div>)}
      <Unilineal />
      <H3>Strings</H3>
      <Seg value={e.modo} options={[['auto', 'Automático'], ['manual', 'Manual']]} onChange={v => (v === 'manual' ? e.modo === 'auto' && editStrings(ss => ss) : toAuto())} />
      {e.modo === 'auto' && <Row><Num label="Módulos por string" value={e.modsPorString} step={1} min={1} max={40} onChange={v => setElec({ modsPorString: Math.round(v) })} /></Row>}
      <p className="note">{e.modo === 'auto' ? 'Se cablea por campo, fila por fila, y los strings se reparten entre los MPPT. Si cambias algo a mano, pasa a Manual y el resto queda como está.' : 'Asignación fija. Para rehacerla completa, vuelve a Automático.'}</p>
      {e.modo === 'manual' && sinString > 0 && <button className="btn sec sm" onClick={() => useStore.getState().fillStrings()}>Asignar automáticamente {sinString === 1 ? 'el módulo' : `los ${sinString} módulos`} sin string</button>}
      <div className="card">
        {m ? <label>Módulo {m.id} · string
          <select value={mEx ? 'ex' : mStr} onChange={x => assignString(m.key, x.target.value || null)}>
            {mEx && <option value="ex" disabled>Excluido (elige un string para incluirlo)</option>}
            {strings.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            <option value="nuevo">+ String nuevo</option>
            {!mEx && <option value="">Sin string</option>}
          </select></label>
          : <p className="note">Haz clic en un panel (3D o tabla de resultados) para ver y cambiar su string.</p>}
      </div>
      <div className="list">{strings.map(s => {
        const ri = rs.strings.findIndex(r => r.id === s.id);
        return (
          <div key={s.id} className={'item row-item' + (active === s.id ? ' on' : '')} title="Clic: activar o desactivar para asignarle varios paneles desde el 3D" onClick={() => set({ activeString: active === s.id ? null : s.id, tool: 'string' })}>
            <span className="chip" style={{ background: ri >= 0 ? STRING_COLORS[ri % STRING_COLORS.length] : '#5d6670' }} />
            <input className="sname" value={s.nombre} onClick={x => x.stopPropagation()} onChange={x => edit(s.id, { nombre: x.target.value })} />
            <span>{ri >= 0 ? rs.strings[ri].mods.length : 0} mód.</span>
            <select value={Math.min(s.mppt, e.nMppt - 1)} onClick={x => x.stopPropagation()} onChange={x => edit(s.id, { mppt: +x.target.value })}>
              {Array.from({ length: e.nMppt }, (_, k) => <option key={k} value={k}>MPPT {k + 1}</option>)}</select>
            <button className="x" title="Eliminar el string (sus módulos quedan sin string)" onClick={x => { x.stopPropagation(); editStrings(ss => ss.filter(t => t.id !== s.id)); if (active === s.id) set({ activeString: null }); }}>✕</button>
          </div>);
      })}</div>
      <button className="btn ter" onClick={() => { const n = newString(strings, e.nMppt); editStrings(ss => [...ss, n]); set({ activeString: n.id, tool: 'string' }); }}>+ String</button>
      <H3>Clic en un módulo del 3D para…</H3>
      <Seg value={tool} options={TOOLS} onChange={t => set({ tool: t })} />
      <p className="note">{tool === 'string' ? (activo ? `Pasarlo a ${activo.nombre}, o sacarlo si ya está en él. Para dejar de asignar, vuelve a hacer clic en ${activo.nombre} en la lista.` : 'Seleccionarlo y cambiar su string arriba. Para asignar varios seguidos, activa primero un string de la lista.') : tool === 'optimizador' ? (rs.compat.nivel === 'bloqueado' ? 'Este panel no admite el optimizador elegido (ver «Optimizador» abajo): solo se pueden quitar los ya asignados.' : 'Ponerle o quitarle un optimizador (marcado en amarillo).') : 'Sacarlo del sistema (queda en gris; sigue dando sombra).'}</p>
      <H3>Inversor</H3>
      <InversorCfg kwp={(lay.modules.length - rs.excluded.length) * p.modulo.pmax / 1000} />
      <label className="seglbl" title="Sí: el inversor encuentra el máximo absoluto de la curva P(V). No: parte desde el MPP del string sin sombra y sube hasta el máximo local más cercano (puede quedar atrapado con sombras parciales).">Búsqueda global del MPPT ⓘ</label>
      <Seg value={e.mpptGlobal ? 'si' : 'no'} options={[['si', 'Sí'], ['no', 'No']]} onChange={v => setElec({ mpptGlobal: v === 'si' })} />
      <More label="Ficha técnica del módulo">
        <ModuloPicker />
        <FichaModulo />
      </More>
      <H3>Optimizador</H3>
      <OptimizadorCfg />
      <p className="note tip"><span className="tipl">Consejo</span>Si no sabes dónde poner optimizadores, simula primero: en los resultados, «Strings y optimizadores» recomienda dónde conviene.</p>
    </>
  );
}

// ---------- asistente ----------
function useStepDone(): Record<Tab, boolean> {
  const p = useStore(s => s.project), day = useStore(s => s.day), yearRes = useStore(s => s.yearRes), stale = useStore(s => s.stale);
  const { lay, rs } = useSim();
  return {
    sitio: true,
    casa: p.volumes.length > 0,
    paneles: lay.modules.length > 0,
    objetos: p.obstacles.length > 0,
    simular: !!(day || yearRes) && !stale,
    electrico: rs.strings.length > 0 && rs.avisos.length === 0,
  };
}

export default function Sidebar() {
  const tab = useStore(s => s.tab), done = useStepDone();
  const i = STEPS.indexOf(tab), info = STEP_INFO[tab], prev = STEPS[i - 1], next = STEPS[i + 1];
  return (
    <aside>
      <nav className="stepper">
        {STEPS.map((k, j) => (
          <button key={k} className={(k === tab ? 'on' : '') + (done[k] && k !== tab ? ' done' : '')} onClick={() => goStep(k)} title={STEP_INFO[k].t}>
            <span className="dot">{done[k] && k !== tab ? '✓' : j + 1}</span><span className="nm">{STEP_INFO[k].short}</span>
          </button>
        ))}
      </nav>
      <div className="stephead">
        <div className="lbl">Paso {i + 1} de {STEPS.length}</div>
        <h2>{info.t}</h2>
        <p>{info.d}</p>
      </div>
      <div className="pane">
        {tab === 'sitio' && <Sitio />}{tab === 'casa' && <Casa />}{tab === 'paneles' && <Paneles />}
        {tab === 'objetos' && <Objetos />}{tab === 'simular' && <Simular />}{tab === 'electrico' && <Electrico />}
      </div>
      <div className="stepnav">
        {prev ? <button className="btn sec sm" onClick={() => goStep(prev)}>← Atrás</button> : <span />}
        {next && <button className="btn pri sm" onClick={() => goStep(next)}>Siguiente: {STEP_INFO[next].short} →</button>}
      </div>
    </aside>
  );
}
