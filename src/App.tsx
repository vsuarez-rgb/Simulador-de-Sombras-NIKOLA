import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Generacion from './components/Generacion';
import ImportarPlano from './components/ImportarPlano';
import Proyectos from './components/Inicio';
import Logo from './components/Logo';
import PlanEditor from './components/PlanEditor';
import Results, { rowsToCsv, useRows } from './components/Results';
import ReportButton from './components/ReportButton';
import Resizer from './components/Resizer';
import Sidebar from './components/Sidebar';
import { Seg } from './components/ui';
import Viewer, { camBus } from './components/Viewer';
import type { Project } from './engine/project';
import { irASombras } from './generacion';
import { recordarPestana } from './proyectos';
import { conFoto, sacarFoto } from './plano/fondo';
import { daySummary, hhmm, MESES } from './sim/sunpath';
import { parseFecha, SimContext, useSim, useSimState } from './sim/useSim';
import { goStep, useStore, type ColorBy } from './store';

function SunInfo() {
  const { sun } = useSim();
  const fecha = useStore(s => s.fecha), site = useStore(s => s.project.site);
  const { y, m, d } = parseFecha(fecha), ds = daySummary(site, y, m, d);
  return <div className="ov suninfo">
    {sun.el > 0
      ? <><div>Ahora: elevación <b>{sun.el.toFixed(1)}°</b> · azimut <b>{sun.az.toFixed(1)}°</b></div><div>DNI {sun.dni.toFixed(0)} · GHI {sun.ghi.toFixed(0)} W/m² (despejado)</div></>
      : <div><b>Sol bajo el horizonte</b></div>}
    {ds.sale !== null && <div className="day">{d} {MESES[m - 1].toLowerCase()}: sol {hhmm(ds.sale)}–{hhmm(ds.pone!)} ({ds.horas.toFixed(1)} h) · altura máx. <b>{ds.maxEl.toFixed(0)}°</b></div>}
  </div>;
}

function TimeBar() {
  const fecha = useStore(s => s.fecha), hora = useStore(s => s.hora), set = useStore(s => s.set);
  const [play, setPlay] = useState(false);
  useEffect(() => {
    if (!play) return;
    const t = setInterval(() => { const h = useStore.getState().hora + 1 / 12; set({ hora: h > 21 ? 5 : h }); }, 90);
    return () => clearInterval(t);
  }, [play, set]);
  const hh = Math.floor(hora), mm = Math.round((hora - hh) * 60) % 60;
  const { y, m } = parseFecha(fecha);
  return (
    <div className="ov timebar">
      <div className="months" title="Ver la trayectoria del sol del día 21 de cada mes">
        {MESES.map((n, i) => <button key={n} className={i + 1 === m ? 'on' : ''} onClick={() => set({ fecha: `${y}-${String(i + 1).padStart(2, '0')}-21`, day: null })}>{n}</button>)}
      </div>
      <input type="date" value={fecha} onChange={e => e.target.value && set({ fecha: e.target.value, day: null })} />
      <button className="play" onClick={() => setPlay(p => !p)} title="Animar el día">{play ? '❚❚' : '▶'}</button>
      <input type="range" min={5} max={21} step={1 / 12} value={hora} onChange={e => set({ hora: +e.target.value })} />
      <span className="hr">{String(hh).padStart(2, '0')}:{String(mm).padStart(2, '0')}</span>
    </div>
  );
}

const LEYENDA: Record<ColorBy, string> = {
  celda: 'Sombra directa por celda', panel: 'Pérdida eléctrica por panel', propia: 'Pérdida propia del panel (solo, en su MPP)',
  costo: 'Costo en el string: lo que pierden los demás por la sombra de este panel',
};
function Legend() {
  const mode = useStore(s => s.mode), colorBy = useStore(s => s.colorBy), set = useStore(s => s.set);
  const stale = useStore(s => s.stale && !!(s.mode === 'dia' ? s.day : s.mode === 'anio' ? s.yearRes : null));
  if (mode === 'instante') return <div className="ov legend"><div>Celdas sombreadas en este instante</div><div className="bar inst" /><div className="ticks"><span>Iluminada</span><span>Sombreada</span></div></div>;
  const per = mode === 'dia' ? 'día' : 'año';
  return (
    <>
      {stale && <div className="ov stalebadge">⚠ Resultados desactualizados: la geometría o la configuración cambió. Vuelve a analizar el {per}.</div>}
      <div className="ov legend">
        <div className="colorby"><span>Color por:</span><Seg value={colorBy} options={[['celda', 'Celda'], ['panel', 'Panel'], ['propia', 'Pérdida propia'], ['costo', 'Costo en el string']]} onChange={v => set({ colorBy: v })} /></div>
        <div>{LEYENDA[colorBy]} ({per}){colorBy === 'costo' || colorBy === 'propia' ? ' · % de la energía sin sombra del módulo' : ''}</div>
        <div className="bar" /><div className="ticks"><span>0%</span><span>10%</span><span>20%</span><span>≥30%</span></div>
      </div>
    </>
  );
}

function ViewButtons() {
  const showLabels = useStore(s => s.showLabels), showDims = useStore(s => s.showDims), showSunPath = useStore(s => s.showSunPath), set = useStore(s => s.set);
  const hideSide = useStore(s => s.hideSide), hideRes = useStore(s => s.hideRes), full = hideSide && hideRes, tab = useStore(s => s.tab);
  // Esc sale de la pantalla completa 3D (si el foco no está en un campo de texto)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || t?.closest('input,select,textarea')) return;
      const s = useStore.getState(); if (s.hideSide && s.hideRes) s.set({ hideSide: false, hideRes: false });
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="ov viewbtns">
      {tab === 'casa' && <button className="back" onClick={() => set({ casaView: 'plano' })}>← Volver al plano</button>}
      <button onClick={() => camBus.fn('3d')}>Vista 3D</button>
      <button onClick={() => camBus.fn('top')}>Planta</button>
      <button onClick={() => camBus.fn('sun')}>Desde el sol</button>
      <button onClick={() => camBus.fn('paneles')} title="Encuadra los campos de paneles">Ver paneles</button>
      <span className="camhelp" title={'Rueda: acercar/alejar hacia donde apunta el mouse\nClic izquierdo + arrastrar: girar\nClic derecho, rueda presionada o Shift + arrastrar: desplazarse\nDoble clic sobre algo: girar alrededor de ese punto'}>ⓘ Controles</span>
      <button className={showLabels ? 'on' : ''} onClick={() => set({ showLabels: !showLabels })}>Etiquetas</button>
      <button className={showDims ? 'on' : ''} onClick={() => set({ showDims: !showDims })}>Cotas</button>
      <button className={showSunPath ? 'on' : ''} onClick={() => set({ showSunPath: !showSunPath })} title="Arcos del sol: día elegido, solsticios y equinoccio">Trayectoria solar</button>
      <span className="sep" />
      <button className={hideSide ? 'on' : ''} onClick={() => set({ hideSide: !hideSide })} title="Colapsa la barra lateral; el visor 3D ocupa su espacio">{hideSide ? 'Mostrar panel lateral' : 'Ocultar panel lateral'}</button>
      <button className={hideRes ? 'on' : ''} onClick={() => set({ hideRes: !hideRes })} title="Colapsa el panel de resultados">{hideRes ? 'Mostrar resultados' : 'Ocultar resultados'}</button>
      <button className={full ? 'on' : ''} onClick={() => set({ hideSide: !full, hideRes: !full })} title="Oculta ambos paneles (Esc para salir)">{full ? 'Salir de pantalla completa' : 'Pantalla completa 3D'}</button>
    </div>
  );
}

const PASOS: [string, string][] = [
  ['Casa', 'Arma la casa con volúmenes: dos pisos, ampliaciones, quincho…'],
  ['Lugar', 'Elige la ciudad: el recorrido del sol depende de dónde estás.'],
  ['Sombras', 'Árboles, vecinos, postes y chimeneas que pueden tapar el sol.'],
  ['Paneles', 'Campos de paneles sobre los techos o el suelo, arrastrables.'],
  ['Eléctrico', 'Inversor, strings y optimizadores.'],
  ['Simular', 'Calcula la energía del año y cuánto se pierde por sombra.'],
];
function Welcome() {
  const intro = useStore(s => s.intro), set = useStore(s => s.set);
  if (!intro) return null;
  const close = (start: boolean) => {
    try { localStorage.setItem('nikola-sombras-intro', '1'); } catch { /* */ }
    set({ intro: false }); if (start) goStep('casa');
  };
  return (
    <div className="modal" onClick={() => close(false)}>
      <div className="modalbox welcome" onClick={e => e.stopPropagation()}>
        <Logo />
        <div className="lbl">Bienvenida</div>
        <h1>Simulador de sombras FV</h1>
        <p className="lead">Diseña la instalación en 6 pasos y descubre cuánta energía pierden los paneles por sombras durante el año. Puedes avanzar con “Siguiente” o saltar a cualquier paso.</p>
        <ol className="pasos">{PASOS.map(([t, d], i) => <li key={t}><span>{i + 1}</span><div><b>{t}</b>{d}</div></li>)}</ol>
        <div className="acts">
          <button className="btn pri" onClick={() => close(true)}>Comenzar</button>
          <button className="btn sec" onClick={() => { close(false); useStore.getState().loadExample(); }}>Explorar el ejemplo</button>
          <button className="btn sec" onClick={() => { close(false); set({ importar: true }); }}>Importar un plano</button>
        </div>
      </div>
    </div>
  );
}

/** Parte izquierda de la barra, común a todas las pantallas. */
function Marca() {
  const vista = useStore(s => s.vista), nombre = useStore(s => s.project.nombre), { set, setNombre } = useStore.getState();
  return <>
    <Logo />
    {vista === 'inicio' ? <div className="ttl"><div className="lbl">SIMULADOR FV · v0.3</div></div> : <>
      <button className="btn ter sm" onClick={() => { recordarPestana(vista === 'estimar' ? 'estimar' : 'sombras'); set({ vista: 'inicio' }); }}>‹ Proyectos</button>
      <input className="pname" value={nombre} onChange={e => setNombre(e.target.value)} aria-label="Nombre del proyecto" /></>}
    {(vista === 'estimar' || vista === 'sombras') && <nav className="vistas" aria-label="Simulaciones">
      <button className={vista === 'estimar' ? 'on' : ''} aria-current={vista === 'estimar' ? 'page' : undefined} onClick={() => set({ vista: 'estimar' })}>Generación</button>
      <button className={vista === 'sombras' ? 'on' : ''} aria-current={vista === 'sombras' ? 'page' : undefined} onClick={() => { if (vista !== 'sombras') irASombras(); }}>Sombras</button>
    </nav>}
  </>;
}

function Header() {
  const project = useStore(s => s.project), { setProject } = useStore.getState(), mode = useStore(s => s.mode);
  const { rows } = useRows();
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 1800); };
  const download = (name: string, text: string, type: string) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); URL.revokeObjectURL(a.href);
  };
  const nPast = useStore(s => s.past.length), nFuture = useStore(s => s.future.length), { undo, redo } = useStore.getState();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.target as HTMLElement | null)?.closest('input:not([type=range]):not([type=checkbox]),textarea') || useStore.getState().importar) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);
  const guardar = async () => {
    // la foto del plano puede mostrar la casa del cliente: solo va en el archivo si el usuario lo decide (con el unilineal)
    const que = [project.plano?.foto && 'la foto aérea', project.plano?.unilineal && 'la hoja del unilineal'].filter(Boolean).join(' y ');
    const foto = !!que && confirm(`¿Incluir ${que} del plano en el archivo?\n\nAceptar: sí (pesa más). Cancelar: no.`);
    download(`${safe}.sombras.json`, JSON.stringify({ ...(foto ? await conFoto(project) : project), id: undefined }, null, 2), 'application/json');
  };
  const safe = project.nombre.replace(/[^\w\-áéíóúñ ]/gi, '').trim() || 'proyecto';
  return (
    <header>
      <Marca />
      <div className="sp" />
      {msg && <span className="flash">{msg}</span>}
      <button className="btn ter sm" onClick={() => useStore.getState().set({ intro: true })} title="Ver cómo funciona el simulador">Ayuda</button>
      <button className="btn sec sm ic" disabled={!nPast} onClick={undo} title="Deshacer (Ctrl+Z)" aria-label="Deshacer">↶</button>
      <button className="btn sec sm ic" disabled={!nFuture} onClick={redo} title="Rehacer (Ctrl+Y)" aria-label="Rehacer">↷</button>
      <button className="btn pri sm" onClick={() => useStore.getState().set({ importar: true })} title="Crea la distribución de paneles a partir del PDF del plano">Importar plano</button>
      <button className="btn sec sm" onClick={() => void guardar()}>Guardar</button>
      <button className="btn sec sm" onClick={() => download(`${safe}-${mode}.csv`, rowsToCsv(mode, rows), 'text/csv')} title="Exportar la tabla de resultados por panel">CSV</button>
      <ReportButton />
      <button className="btn sec sm" onClick={() => file.current?.click()}>Abrir</button>
      <input ref={file} type="file" accept=".json" hidden onChange={async e => {
        const f = e.target.files?.[0]; if (!f) return;
        try { const p = JSON.parse(await f.text()) as Project; if (p.version !== 2) throw new Error(); setProject(await sacarFoto(p)); flash('Proyecto cargado'); }
        catch { flash('Archivo no válido'); }
        e.target.value = '';
      }} />
    </header>
  );
}

export default function App() {
  const vista = useStore(s => s.vista), id = useStore(s => s.project.id);
  if (vista === 'sombras') return <Sombras key={id} />;
  return <><header><Marca /></header>{vista === 'inicio' ? <Proyectos /> : <Generacion key={id} />}</>;
}

function Sombras() {
  const sim = useSimState();
  const hideSide = useStore(s => s.hideSide), hideRes = useStore(s => s.hideRes);
  const sideW = useStore(s => s.sideW), resH = useStore(s => s.resH);
  // paso 1: el centro muestra el plano para dibujar la casa (con opción de ver en 3D) y se ocultan los resultados
  const tab = useStore(s => s.tab), casaView = useStore(s => s.casaView), plano = tab === 'casa' && casaView === 'plano';
  return (
    <SimContext.Provider value={sim}>
      <Header />
      <Welcome />
      <ImportarPlano />
      <div className={'app' + (hideSide ? ' noside' : '')} style={{ '--side-px': `${sideW}px`, '--res-px': `${resH}px` } as CSSProperties}>
        <Sidebar />
        {!hideSide && <Resizer kind="side" />}
        <main className={hideRes || tab === 'casa' ? 'nores' : ''}>
          <div className={'view' + (plano ? ' split' : '')}>
            <div className="v3d"><Viewer /></div>
            {plano
              ? <><PlanEditor /><div className="prev3d">Vista previa 3D · gira con el mouse</div></>
              : <><ViewButtons /><SunInfo /><TimeBar /><Legend /></>}
          </div>
          <Results />
          {!(hideRes || tab === 'casa') && <Resizer kind="res" />}
        </main>
      </div>
    </SimContext.Provider>
  );
}
