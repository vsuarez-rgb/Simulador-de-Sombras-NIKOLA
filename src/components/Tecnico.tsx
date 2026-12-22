// Interfaz técnica: herramientas y árbol del proyecto a la izquierda, planta/3D al centro, propiedades a la derecha,
// resultados abajo y barra de estado. Reusa los paneles del modo guiado para sitio, eléctrico y simulación.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { invById, panelById } from '../engine/catalog';
import { distanceToHouse, filasDelPlano, laderaA, laderaFondo, LADERA_PEND, rangoDe, rumboCorto, TILT_MAX, TILT_MIN, type Field, type Obstacle, type ObsType, type Origen, type Pendiente, type RoofType, type Volume } from '../engine/project';
import { useCursor } from '../sim/cursor';
import { useSim } from '../sim/useSim';
import { STRING_COLORS } from '../sim/viz';
import { useStore, type PlanTool, type Tab } from '../store';
import CopaLuz from './CopaLuz';
import Resizer from './Resizer';
import Results from './Results';
import { Electrico, ModuloPicker, Simular, Sitio } from './Sidebar';
import { Num, OrigenTag, Row, Seg } from './ui';

const ico = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
const HERR: [PlanTool, string, string, string, ReactNode][] = [
  ['sel', 'Elegir', 'V', 'Elegir y mover', <path d="M6 3l12 9-5 1 3 6-3 1-3-6-4 4z" />],
  ['rect', 'Techo', 'R', 'Dibujar un cuerpo rectangular con techo', <><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /></>],
  ['poly', 'Figura', 'F', 'Dibujar una planta con cualquier forma', <path d="M4 18l3-12 7 3 6-4-2 13z" />],
  ['panel', 'Paneles', 'P', 'Agregar un campo de paneles', <><rect x="4" y="4" width="16" height="16" /><path d="M12 4v16M4 12h16" /></>],
  ['arbol', 'Árbol', 'A', 'Agregar un árbol', <><circle cx="12" cy="9" r="6" /><path d="M12 15v7" /></>],
  ['edificio', 'Vecino', 'E', 'Agregar un edificio vecino', <><rect x="6" y="3" width="12" height="18" /><path d="M10 8h4M10 12h4M10 16h4" /></>],
  ['muro', 'Muro', 'U', 'Agregar un muro', <><rect x="2" y="8" width="20" height="9" /><path d="M2 12.5h20M9 8v4.5M15 12.5V17" /></>],
  ['poste', 'Poste', 'O', 'Agregar un poste', <path d="M12 2v20M7 6h10M8 22h8" />],
  ['chimenea', 'Ducto', 'C', 'Agregar una chimenea o ducto sobre el techo', <><path d="M3 21l9-8 9 8" /><rect x="14" y="7" width="4" height="9" /></>],
  ['ladera', 'Ladera', 'L', 'Agregar una ladera o talud cercano', <><path d="M2 20h20V6z" /><path d="M14 20v-3M18 20v-6" /></>],
  ['medir', 'Medir', 'D', 'Medir una distancia', <><path d="M3 17L17 3l4 4L7 21z" /><path d="M8 12l2 2M11 9l2 2M14 6l2 2" /></>],
];
const OBS_N: Record<ObsType, string> = { arbol: 'Árbol', poste: 'Poste', edificio: 'Vecino', muro: 'Muro', chimenea: 'Ducto', ladera: 'Ladera' };
const TECHOS: [RoofType, string][] = [['plano', 'Plano'], ['una_agua', '1 agua'], ['dos_aguas', '2 aguas'], ['cuatro_aguas', '4 aguas']];
const es = (v: number, k = 2) => v.toFixed(k).replace('.', ',');
const VACIO: Pendiente[] = [];
const usePend = () => useStore(s => s.project.plano?.pendientes ?? VACIO);

const PASO_TOOL: Partial<Record<string, PlanTool>> = { sombras: 'arbol' };
/** Lleva al lugar donde se resuelve un supuesto. */
function irA(p: Pendiente) {
  const st = useStore.getState();
  st.set({ tab: p.paso as Tab, sel: p.sel ?? null, planTool: PASO_TOOL[p.id] ?? 'sel', ...(PASO_TOOL[p.id] && st.centro === '3d' ? { centro: 'dividida' as const } : {}) });
}

function Herramientas() {
  const tool = useStore(s => s.planTool), centro = useStore(s => s.centro);
  const usar = (t: PlanTool) => { const st = useStore.getState(); st.set({ planTool: t, ...(st.centro === '3d' && t !== 'sel' ? { centro: 'dividida' as const } : {}) }); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useStore.getState();
      if (e.ctrlKey || e.metaKey || e.altKey || st.importar || st.intro || (e.target as HTMLElement | null)?.closest('input,select,textarea')) return;
      const h = HERR.find(x => x[2].toLowerCase() === e.key.toLowerCase()); if (h) { usar(h[0]); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.sel && st.planTool === 'sel') { e.preventDefault(); const { kind, id } = st.sel; if (kind === 'vol') st.removeVol(id); else if (kind === 'field') st.removeField(id); else st.removeObs(id); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  return <nav className="herr" aria-label="Herramientas">{HERR.map(([t, n, k, d, i]) => (
    <button key={t} className={tool === t && (centro !== '3d' || t === 'sel') ? 'on' : ''} aria-pressed={tool === t} title={`${d} (${k})`} onClick={() => usar(t)}>{ico(i)}<span>{n}</span><kbd>{k}</kbd></button>))}</nav>;
}

function Arbol() {
  const p = useStore(s => s.project), sel = useStore(s => s.sel), tab = useStore(s => s.tab), set = useStore(s => s.set), pend = usePend();
  const { lay, rs, fieldInfo } = useSim();
  const duda = (id: string) => pend.some(x => x.claves.some(k => k === id || k.startsWith(`${id}.`)));
  const item = (k: string, on: boolean, click: () => void, n: ReactNode, d: ReactNode, dudoso = false) => <button key={k} className={on ? 'on' : ''} onClick={click}><b>{n}</b><span>{d}</span>{dudoso && <i className="punto" title="Tiene supuestos por confirmar" />}</button>;
  const de = (kind: 'vol' | 'field' | 'obs', id: string) => sel?.kind === kind && sel.id === id;
  const ir = (t: Tab) => set({ tab: t, sel: null });
  const num = new Map<ObsType, number>(), deImportados = filasDelPlano(p);
  return <div className="arbol">
    <h3>Proyecto</h3>
    {item('sitio', tab === 'sitio', () => ir('sitio'), 'Sitio', p.site.nombre || `${es(p.site.lat)}, ${es(p.site.lon)}`, duda('site'))}
    <h3>Techos</h3>
    {p.volumes.map(v => item(v.id, de('vol', v.id), () => set({ sel: { kind: 'vol', id: v.id }, tab: 'casa' }), v.nombre, `${es(v.pisos * v.altoPiso, 1)} m`, duda(v.id)))}
    {!p.volumes.length && <p className="note">Dibuja uno con Techo (R).</p>}
    {/* las filas de un plano importado no se listan: sus módulos se ven por string, en Eléctrico */}
    {(!p.fields.length || p.fields.some(f => !deImportados.has(f.id))) && <h3>Campos</h3>}
    {p.fields.map((f, i) => !deImportados.has(f.id) && item(f.id, de('field', f.id), () => set({ sel: { kind: 'field', id: f.id }, tab: 'paneles' }), f.nombre, <>{lay.modules.filter(m => m.field === i).length} mód. · {Math.round(fieldInfo[i]?.tilt ?? 0)}°{fieldInfo[i]?.bloqueados.length ? ' ⚠' : ''}</>, duda(f.id)))}
    {!p.fields.length && <p className="note">Importa un plano o usa Paneles (P).</p>}
    <h3>Objetos</h3>
    {p.obstacles.map(o => { const n = (num.get(o.tipo) ?? 0) + 1; num.set(o.tipo, n); return item(o.id, de('obs', o.id), () => set({ sel: { kind: 'obs', id: o.id }, tab: 'objetos' }), `${OBS_N[o.tipo]} ${n}`, `${es(o.alto, 1)} m`); })}
    {!p.obstacles.length && <p className="note">Sin objetos que den sombra.</p>}
    <h3>Eléctrico</h3>
    {item('inv', tab === 'electrico', () => ir('electrico'), invById(p.elec.invModelo)?.modelo ?? 'Inversor', `${p.elec.nMppt} MPPT`, duda('elec') || duda('modulo'))}
    {rs.strings.map((s, i) => <button key={s.id} className={'hijo' + (tab === 'electrico' && useStore.getState().activeString === s.id ? ' on' : '')} onClick={() => set({ tab: 'electrico', sel: null })}><b><i className="chip" style={{ background: STRING_COLORS[i % STRING_COLORS.length] }} />{s.name}</b><span>MPPT {s.mppt + 1} · {s.mods.length} mód.</span></button>)}
    <h3>Simulación</h3>
    {item('sim', tab === 'simular', () => ir('simular'), 'Simular', 'día o año')}
  </div>;
}

/** Fila de propiedad: etiqueta, origen del dato y control. */
const Prop = ({ n, o, children, ayuda }: { n: string; o?: Origen; children: ReactNode; ayuda?: string }) => <div className="prop" title={ayuda}><span>{n}{ayuda && ' ⓘ'}<OrigenTag o={o} /></span>{children}</div>;
const N = (p: { v: number; set: (v: number) => void; u: string; paso?: number; min?: number; max?: number }) => <Num label={p.u} value={p.v} step={p.paso ?? 0.1} min={p.min} max={p.max} onChange={v => { if (Math.abs(v - p.v) > 1e-9) p.set(v); }} />;

function PropCampo({ f }: { f: Field }) {
  const st = useStore.getState(), p = useStore(s => s.project), o = p.plano?.origen ?? {}, { fieldInfo } = useSim(), info = fieldInfo.find(i => i.id === f.id), [todas, setTodas] = useState(true);
  if (!info) return null;
  const cop = f.montaje === 'coplanar', v = f.vol ? p.volumes.find(x => x.id === f.vol) : undefined, az = ((info.azim % 360) + 360) % 360, org = (c: string) => o[`${f.id}.${c}`];
  // las filas que salieron del mismo grupo del plano comparten inclinación y azimut
  const grupo = (p.plano?.grupos?.find(g => g.includes(f.id)) ?? []).filter(id => p.fields.some(x => x.id === id && x.montaje === 'inclinada')), varias = todas && grupo.length > 1;
  const pon = (x: Partial<Field>) => { for (const id of varias ? grupo : [f.id]) st.setField(id, x); };
  return <>
    <label>Nombre<input value={f.nombre} onChange={e => st.setField(f.id, { nombre: e.target.value })} /></label>
    <Prop n="Montaje" o={org('montaje')}><Seg value={f.montaje} options={[['coplanar', 'Pegado'], ['inclinada', 'Sobre bases']]} onChange={m => st.setMontaje(f.id, m)} /></Prop>
    {cop ? <Prop n="Inclinación y azimut" ayuda="Un campo pegado toma los del techo"><b>{es(info.tilt, 1)}° · {Math.round(az)}° ({rumboCorto(az)})</b>{v && <button className="btn ter" onClick={() => st.set({ sel: { kind: 'vol', id: v.id }, tab: 'casa' })}>Editar techo</button>}</Prop> : <>
      <Prop n="Inclinación" o={org('tilt')} ayuda="Ángulo del panel con la horizontal"><N u="°" v={f.tilt} paso={1} min={TILT_MIN} max={TILT_MAX} set={t => pon({ tilt: t, rango: rangoDe(t) })} /></Prop>
      <Prop n={`Azimut (${rumboCorto(az)})`} o={org('azim')} ayuda="Hacia dónde mira el panel: 0° norte, 90° este, 180° sur, 270° oeste"><N u="°" v={+az.toFixed(2)} paso={1} min={0} max={360} set={a => pon({ azim: a > 180 ? a - 360 : a })} /></Prop>
      <div className="addrow"><button className="btn ter" onClick={() => { for (const id of varias ? grupo : [f.id]) st.invertir({ kind: 'field', id }); }} title="Mirar hacia el lado contrario">⇅ Invertir</button></div>
      {grupo.length > 1 && <label className="check"><input type="checkbox" checked={todas} onChange={e => setTodas(e.target.checked)} /> Cambiar inclinación y azimut en todo este grupo de módulos</label>}
    </>}
    <Prop n="Posición de los módulos" o={org('orient')}><Seg value={f.orient} options={[['V', 'Vertical'], ['H', 'Horizontal']]} onChange={orient => st.setField(f.id, { orient })} /></Prop>
    <Prop n="Módulos por fila" o={org('mods')}><N u="un" v={f.mods} paso={1} min={1} max={100} set={x => st.setField(f.id, { mods: Math.round(x) })} /></Prop>
    <Row><Num label="Filas" value={f.filas} step={1} min={1} max={50} onChange={x => st.setField(f.id, { filas: Math.round(x) })} />
      <Num label="Módulos en alto" value={f.enAlto} step={1} min={1} max={10} onChange={x => st.setField(f.id, { enAlto: Math.round(x) })} /></Row>
    {!cop && f.filas > 1 && <Prop n="Pitch" ayuda="Distancia entre el inicio de una fila y el de la siguiente"><N u="m" v={f.pitch} min={0.5} set={pitch => st.setField(f.id, { pitch })} /></Prop>}
    <Prop n="Altura sobre el techo" o={org('altura')}><N u="m" v={f.altura} min={0} set={altura => st.setField(f.id, { altura })} /></Prop>
    <Prop n="Centro X (este)" o={org('x')}><N u="m" v={f.x} set={x => st.setField(f.id, { x })} /></Prop>
    <Prop n="Centro Y (norte)" o={org('y')}><N u="m" v={f.y} set={y => st.setField(f.id, { y })} /></Prop>
    <label>Montado sobre<select value={f.vol ?? ''} onChange={e => st.mountField(f.id, e.target.value || null)}>{p.volumes.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}<option value="">Suelo</option></select></label>
    {info.avisos.map(a => <div key={a} className="warn">⚠ {a}</div>)}
    <button className="btn sec sm" onClick={() => st.removeField(f.id)}>Eliminar campo</button>
  </>;
}

function PropVolumen({ v }: { v: Volume }) {
  const st = useStore.getState(), o = useStore(s => s.project.plano?.origen) ?? {}, org = (c: string) => o[`${v.id}.${c}`], alto = v.pisos * v.altoPiso;
  const vs = useStore(s => s.project.volumes), otros = o[`${v.id}.pisos`] ? vs.filter(x => x.id !== v.id && Math.abs(x.pisos * x.altoPiso - alto) > 0.001) : [];
  return <>
    <label>Nombre<input value={v.nombre} onChange={e => st.setVol(v.id, { nombre: e.target.value })} /></label>
    <Prop n="Altura al techo" o={org('pisos')} ayuda="Del suelo al borde más bajo del techo"><N u="m" v={+alto.toFixed(3)} min={0.1} max={200} set={h => { const pisos = Math.max(1, Math.round(h / 2.6)); st.setVol(v.id, { pisos, altoPiso: h / pisos }); }} /></Prop>
    <div className="addrow">{[1, 2, 3].map(n => <button key={n} className="btn ter" onClick={() => st.setVol(v.id, { pisos: n, altoPiso: 2.6 })}>{n} piso{n > 1 ? 's' : ''} ({es(n * 2.6, 1)} m)</button>)}</div>
    {otros.length > 0 && <button className="btn ter" onClick={() => { for (const x of otros) st.setVol(x.id, { pisos: v.pisos, altoPiso: v.altoPiso }); }}>Usar esta altura en los demás techos</button>}
    {!v.poly && <>
      <Prop n="Techo" o={org('techo')}><Seg value={v.techo} options={TECHOS} onChange={techo => st.setVol(v.id, { techo })} /></Prop>
      {v.techo !== 'plano' && <Prop n="Pendiente" o={org('pendiente')}><N u="°" v={v.pendiente} paso={1} min={1} max={60} set={pendiente => st.setVol(v.id, { pendiente })} /></Prop>}
      <Prop n={`${v.techo === 'una_agua' ? 'Baja hacia' : 'Frente'} (${rumboCorto(v.rot)})`} o={org('rot')} ayuda="0° norte, 90° este, 180° sur, 270° oeste. Al girar el techo, giran los paneles que tiene encima"><N u="°" v={v.rot} paso={1} min={0} max={360} set={r => { st.set({ sel: { kind: 'vol', id: v.id } }); st.rotateSel(r - v.rot); }} /></Prop>
      {v.techo === 'una_agua' && <div className="addrow"><button className="btn ter" onClick={() => st.invertir({ kind: 'vol', id: v.id })} title="El agua baja hacia el lado contrario; los paneles quedan donde están">⇅ Invertir la caída</button></div>}
      <Prop n="Ancho" o={org('ancho')}><N u="m" v={v.ancho} min={0.5} set={ancho => st.setVol(v.id, { ancho })} /></Prop>
      <Prop n="Fondo" o={org('fondo')}><N u="m" v={v.fondo} min={0.5} set={fondo => st.setVol(v.id, { fondo })} /></Prop>
      {v.techo === 'plano' ? <Prop n="Parapeto" ayuda="Muro bajo en el borde del techo: da sombra"><N u="m" v={v.parapeto} min={0} set={parapeto => st.setVol(v.id, { parapeto })} /></Prop> : <Prop n="Alero"><N u="m" v={v.alero} min={0} max={2} set={alero => st.setVol(v.id, { alero })} /></Prop>}
    </>}
    <Prop n="Centro X (este)" o={org('x')}><N u="m" v={v.x} set={x => st.moveVol(v.id, x - v.x, 0)} /></Prop>
    <Prop n="Centro Y (norte)" o={org('y')}><N u="m" v={v.y} set={y => st.moveVol(v.id, 0, y - v.y)} /></Prop>
    <div className="addrow"><button className="btn ter" onClick={() => st.dupVol(v.id)}>Duplicar</button><button className="btn sec sm" onClick={() => st.removeVol(v.id)}>Eliminar</button></div>
  </>;
}

function PropObjeto({ o }: { o: Obstacle }) {
  const st = useStore.getState(), pon = (x: Partial<Obstacle>) => st.setObs(o.id, x), lad = o.tipo === 'ladera', caja = !lad && o.tipo !== 'arbol' && o.tipo !== 'poste';
  const p = useStore(s => s.project), dist = lad ? distanceToHouse(p, o) : null;
  return <>
    <Prop n={o.tipo === 'chimenea' ? 'Alto sobre el techo' : 'Alto'}><N u="m" v={o.alto} min={0.1} set={alto => pon({ alto })} /></Prop>
    {o.tipo === 'arbol' && <><Prop n="Diámetro de la copa"><N u="m" v={o.copa} min={0.5} set={copa => pon({ copa })} /></Prop><CopaLuz key={o.id} o={o} /></>}
    {o.tipo === 'poste' && <Prop n="Diámetro"><N u="m" v={o.ancho} min={0.05} set={ancho => pon({ ancho })} /></Prop>}
    {lad && <>
      <Prop n="Inclinación" ayuda="Ángulo del terreno con la horizontal"><N u="°" v={o.pend ?? LADERA_PEND} paso={1} min={1} max={89} set={pend => pon({ pend })} /></Prop>
      {dist && (dist.inside ? <div className="warn">⚠ La ladera se cruza con la casa</div> : <Prop n="Distancia del pie a la casa"><N u="m" v={+dist.d.toFixed(2)} paso={0.5} min={0.1} set={d => { const q = laderaA(p, o, d); if (q) pon(q); }} /></Prop>)}
      <Prop n={`Sube hacia (${rumboCorto(o.rot)})`} ayuda="0° norte, 90° este, 180° sur, 270° oeste"><N u="°" v={o.rot} paso={5} min={0} max={360} set={rot => pon({ rot })} /></Prop>
      <Prop n="Largo"><N u="m" v={o.ancho} paso={1} min={1} set={ancho => pon({ ancho })} /></Prop>
      <p className="note">Alto: desde el suelo de la casa hasta la cima. Avanza {es(laderaFondo(o), 1)} m del pie a la cima. Las medidas iniciales son de ejemplo: cámbialas por las del terreno. X e Y son el centro del pie.</p></>}
    {caja && <><Prop n={o.tipo === 'muro' ? 'Largo' : 'Ancho'}><N u="m" v={o.ancho} min={0.1} set={ancho => pon({ ancho })} /></Prop>
      <Prop n={o.tipo === 'muro' ? 'Espesor' : 'Fondo'}><N u="m" v={o.largo} min={0.05} set={largo => pon({ largo })} /></Prop>
      <Prop n="Giro"><N u="°" v={o.rot} paso={5} min={0} max={360} set={rot => pon({ rot })} /></Prop></>}
    <Prop n="X (este)"><N u="m" v={o.x} set={x => pon({ x })} /></Prop><Prop n="Y (norte)"><N u="m" v={o.y} set={y => pon({ y })} /></Prop>
    <button className="btn sec sm" onClick={() => st.removeObs(o.id)}>Eliminar objeto</button>
  </>;
}

function Supuestos() {
  const pend = usePend(), notas = useStore(s => s.project.plano?.notas), [ab, setAb] = useState(true);
  if (!pend.length && !notas?.length) return null;
  return <section className="supuestos">
    <button className="tit" aria-expanded={ab} onClick={() => setAb(!ab)}>{ab ? '▾' : '▸'} Por confirmar ({pend.length})</button>
    {ab && <>{pend.map(p => <div key={p.id} className="sup"><button onClick={() => irA(p)} title="Ir a donde se cambia">{p.texto}</button><button className="ok" onClick={() => useStore.getState().confirmar(p.id)} title={p.id === 'sombras' ? 'No hay nada más que dé sombra' : 'Está bien así'} aria-label={`Confirmar: ${p.texto}`}>✓</button></div>)}
      {notas?.map(n => <p key={n} className="note">{n}</p>)}</>}
  </section>;
}

function Propiedades() {
  const p = useStore(s => s.project), sel = useStore(s => s.sel), tab = useStore(s => s.tab);
  const f = sel?.kind === 'field' ? p.fields.find(x => x.id === sel.id) : undefined, v = sel?.kind === 'vol' ? p.volumes.find(x => x.id === sel.id) : undefined, o = sel?.kind === 'obs' ? p.obstacles.find(x => x.id === sel.id) : undefined;
  const otro: Partial<Record<Tab, [string, ReactNode]>> = { sitio: ['Sitio', <Sitio />], electrico: ['Eléctrico', <Electrico />], simular: ['Simulación', <Simular />] };
  const [t, cuerpo]: [string, ReactNode] = otro[tab] ?? (f ? ['Campo de paneles', <PropCampo key={f.id} f={f} />] : v ? ['Techo', <PropVolumen key={v.id} v={v} />] : o ? [OBS_N[o.tipo], <PropObjeto key={o.id} o={o} />]
    : ['Panel del proyecto', <><ModuloPicker /><p className="note">Elige algo en la planta, el 3D o la lista para ver y cambiar sus medidas.</p></>]);
  return <aside className="props"><Supuestos /><h2>{t}</h2><div className="pane">{cuerpo}</div></aside>;
}

/** La siguiente acción que falta, siempre a la vista. */
function SiguientePaso() {
  const { lay } = useSim(), pend = usePend(), nObs = useStore(s => s.project.obstacles.length), hay = useStore(s => !!s.yearRes && !s.stale), busy = useStore(s => s.busy), set = useStore(s => s.set);
  const datos = pend.filter(x => x.id !== 'sombras'), sombras = pend.find(x => x.id === 'sombras');
  const [t, fn]: [string, () => void] = !lay.modules.length ? ['Importar plano', () => set({ importar: true })]
    : datos.length ? [`Confirmar supuestos (${datos.length})`, () => irA(datos[0])]
      : sombras && !nObs ? ['Marcar sombras', () => irA(sombras)]
        : !hay ? [busy != null ? `Simulando… ${Math.round(busy * 100)} %` : 'Simular', () => set({ tab: 'simular', sel: null, hideRes: false })]
          : ['Revisar resultados', () => set({ tab: 'simular', sel: null, mode: 'anio', hideRes: false })];
  return <button className="sigpaso" onClick={fn}><span>Siguiente paso</span><b>{t} →</b></button>;
}

function Estado() {
  const c = useCursor(), { lay, rs } = useSim(), p = useStore(s => s.project), pend = usePend(), stale = useStore(s => s.stale), hideRes = useStore(s => s.hideRes), set = useStore(s => s.set);
  const n = lay.modules.length;
  return <footer className="estado">
    <span className="xy">X {es(c.x)} m · Y {es(c.y)} m</span>{c.s > 0 && <span>1 m = {Math.round(c.s)} px</span>}
    <span><b>{n}</b> módulos</span><span><b>{es(n * p.modulo.pmax / 1000)}</b> kWp</span><span>{panelById(p.modulo.modelo)?.nombre ?? 'Panel a mano'}</span><span>{rs.strings.length} strings</span>
    {rs.avisos.length > 0 && <span className="av" title={rs.avisos.join('\n')}>⚠ {rs.avisos.length} aviso{rs.avisos.length > 1 ? 's' : ''} eléctrico{rs.avisos.length > 1 ? 's' : ''}</span>}
    {pend.length > 0 && <span className="av">{pend.length} supuestos por confirmar</span>}
    {stale && <span className="av">Resultado desactualizado</span>}
    <span className="sp" /><button onClick={() => set({ hideRes: !hideRes })} aria-expanded={!hideRes}>{hideRes ? '▴ Mostrar resultados' : '▾ Ocultar resultados'}</button>
  </footer>;
}

export default function Tecnico({ children }: { children: ReactNode }) {
  const centro = useStore(s => s.centro), set = useStore(s => s.set), hideRes = useStore(s => s.hideRes), resH = useStore(s => s.resH), tab = useStore(s => s.tab), hay = useStore(s => !!(s.day || s.yearRes) || s.busy != null);
  // sin resultados y mientras se diseña, la planta usa todo el alto
  const res = !hideRes && (hay || tab === 'simular' || tab === 'electrico');
  return <div className="tec" style={{ '--res-px': `${resH}px` } as CSSProperties}>
    <Herramientas />
    <Arbol />
    <main className={res ? '' : 'nores'}>
      <div className="centro">
        <div className="barra"><Seg value={centro} options={[['planta', 'Planta'], ['dividida', 'Dividida'], ['3d', '3D']]} onChange={c => set({ centro: c })} /><SiguientePaso /></div>
        {children}
      </div>
      <Results />
      {res && <Resizer kind="res" />}
    </main>
    <Propiedades />
    <Estado />
  </div>;
}
