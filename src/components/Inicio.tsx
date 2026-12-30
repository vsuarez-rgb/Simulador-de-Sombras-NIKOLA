// Pantalla de inicio: los proyectos en dos pestañas, generación y sombras. Al crear o abrir uno se entra directo a esa simulación.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { defaultProject, type Project } from '../engine/project';
import { generacionInicial, irASombras } from '../generacion';
import { sacarFoto } from '../plano/fondo';
import { borrarProyecto, estaEn, ficha, leerProyecto, listarProyectos, pestanaRecordada, recordarPestana, simulaciones, type Ficha, type TipoSim } from '../proyectos';
import { num } from '../report/fmt';
import { guardadoInicial, nuevoId, sinNada, useStore } from '../store';

const TIPOS: Record<TipoSim, { t: string; que: string }> = {
  estimar: { t: 'Simulación de generación', que: 'kWh/kWp por mes e inclinación recomendada, con el lugar, los kWp y la orientación. No necesitas definir los paneles.' },
  sombras: { t: 'Simulación de sombras', que: 'Casa en 3D, obstáculos, distribución de paneles, strings y energía anual por mes con sombras.' },
};
const fecha = (t: number) => new Date(t).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
const paneles = (n: number) => `${num(n)} ${n === 1 ? 'panel' : 'paneles'}`;

export default function Proyectos() {
  const [fs, setFs] = useState<Ficha[] | null>(null), [sinLista, setSinLista] = useState(false), [q, setQ] = useState(''), [nombre, setNombre] = useState(''), [err, setErr] = useState('');
  const [tipo, setTipo] = useState<TipoSim | null>(pestanaRecordada);
  const file = useRef<HTMLInputElement>(null);
  const cargar = useCallback(async () => {
    await guardadoInicial(); await useStore.getState().guardarAhora();
    const r = await listarProyectos(), p = useStore.getState().project;
    const l = r ?? (sinNada(p) ? [] : [ficha(p, Date.now())]); setSinLista(!r); setFs(l);
    // la primera vez se parte por la pestaña que tiene proyectos
    setTipo(t => t ?? (l.length && !l.some(f => estaEn(f, 'estimar')) ? 'sombras' : 'estimar'));
  }, []);
  useEffect(() => { void cargar(); }, [cargar]);
  /** Cambia el proyecto en pantalla. El actual ya está en la lista; si el navegador no deja guardarla, se avisa antes de perderlo. */
  const abrir = async (p: Project, t: TipoSim) => {
    const st = useStore.getState();
    if (p.id !== st.project.id && !sinNada(st.project) && !(await st.guardarAhora()) && !confirm(`No se pudo guardar «${st.project.nombre}» en este navegador y se perderá. ¿Continuar igual?\n\nPara conservarlo, ábrelo y descárgalo con «Guardar».`)) return;
    recordarPestana(t); if (p.id !== st.project.id) st.abrirProyecto(p, t);
    if (t === 'sombras') irASombras(); else st.set({ vista: t });
  };
  const crear = (t: TipoSim) => {
    let n = 1; const usados = new Set(fs?.map(f => f.nombre)); while (usados.has(`Proyecto ${n}`)) n++;
    const p: Project = { ...defaultProject(), id: nuevoId(), nombre: nombre.trim() || `Proyecto ${n}` };
    void abrir(t === 'estimar' ? { ...p, generacion: generacionInicial(p) } : p, t);
  };
  const correr = (f: () => Promise<void>, falla: string) => { setErr(''); f().catch(() => setErr(falla)); };
  const elegir = (id: string, t: TipoSim) => correr(async () => {
    const act = useStore.getState().project, p = act.id === id ? act : await leerProyecto(id); if (!p) throw new Error(); await abrir(p, t);
  }, 'No se pudo abrir el proyecto.');
  const eliminar = (f: Ficha) => correr(async () => {
    if (!confirm(`¿Eliminar «${f.nombre}» de este navegador?${estaEn(f, 'estimar') && estaEn(f, 'sombras') ? ' Se borran su simulación de generación y la de sombras.' : ''} No se puede deshacer.`)) return;
    if (useStore.getState().project.id === f.id) useStore.getState().olvidarProyecto();
    if (!sinLista) await borrarProyecto(f.id);
    await cargar();
  }, 'No se pudo eliminar el proyecto.');
  const vista = useMemo(() => { const t = q.trim().toLowerCase(); return (fs ?? []).filter(f => tipo && estaEn(f, tipo) && (!t || `${f.nombre} ${f.lugar}`.toLowerCase().includes(t))); }, [fs, q, tipo]);
  if (!tipo) return <main className="hoja" />;
  const cuantos = (t: TipoSim) => fs?.filter(f => estaEn(f, t)).length ?? 0, otra: TipoSim = tipo === 'estimar' ? 'sombras' : 'estimar';
  return (
    <main className="hoja"><div className="hojabox">
      <h1>Proyectos</h1>
      <div className="tipos" role="tablist" aria-label="Simulaciones">{(Object.keys(TIPOS) as TipoSim[]).map(t => <button key={t} role="tab" aria-selected={t === tipo} className={t === tipo ? 'on' : ''} onClick={() => { setTipo(t); recordarPestana(t); setErr(''); }}>{TIPOS[t].t}{fs && <i>{cuantos(t)}</i>}</button>)}</div>
      <p className="lead">{TIPOS[tipo].que}</p>
      <form className="barra" onSubmit={e => { e.preventDefault(); crear(tipo); }}>
        <input value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Nombre u ON (opcional)" aria-label="Nombre del proyecto nuevo" />
        <button className="btn pri" disabled={!fs}>+ Crear proyecto</button>
        <button type="button" className="enlace" onClick={() => file.current?.click()}>Abrir un archivo guardado</button>
        <input ref={file} type="file" accept=".json" hidden onChange={e => { const a = e.target.files?.[0]; e.target.value = ''; if (a) correr(async () => {
          const p = JSON.parse(await a.text()) as Project; if (p.version !== 2) throw new Error();
          // se abre en la pestaña actual, salvo que el archivo solo traiga la otra simulación
          const s = simulaciones({ ...p, volumes: p.volumes ?? (p.house ? [{}] : []) } as Project), t: TipoSim = tipo === 'estimar' ? (s.gen ? 'estimar' : 'sombras') : (s.sombras ? 'sombras' : 'estimar');
          await abrir({ ...(await sacarFoto(p)), id: nuevoId() }, t);
        }, 'Ese archivo no es un proyecto del simulador.'); }} />
      </form>
      {err && <div className="warn" role="alert">⚠ {err}</div>}
      {sinLista && <div className="warn">⚠ Este navegador no permite guardar la lista: solo conserva el último proyecto. Descarga los demás con «Guardar».</div>}
      {cuantos(tipo) > 5 && <input className="buscar" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre u ON" aria-label="Buscar" />}
      {fs && !vista.length && <p className="note vacio">{q && cuantos(tipo) ? 'Ningún proyecto coincide.' : `Todavía no hay proyectos en esta simulación.${cuantos(otra) ? ` Tienes ${cuantos(otra)} en ${TIPOS[otra].t.toLowerCase()}.` : ''}`}</p>}
      <ul className="proys">{vista.map(f => <li key={f.id}>
        <button className="proy" onClick={() => elegir(f.id, tipo)}>
          <span><b>{f.nombre}</b><small>{f.lugar} · {fecha(f.editado)}</small></span>
          <span className="d">{tipo === 'estimar' ? (f.gen ? <>{num(f.gen.esp)} kWh/kWp<small>{num(f.gen.kwp, 1)} kWp a {num(f.gen.tilt)}°</small></> : <small>Sin calcular</small>)
            : f.paneles ? <>{paneles(f.paneles)}<small>{num(f.kwp, 1)} kWp</small></> : <small>Sin paneles</small>}</span>
        </button>
        <button className="btn ter" onClick={() => eliminar(f)} aria-label={`Eliminar ${f.nombre}`}>Eliminar</button></li>)}</ul>
      {!!vista.length && <p className="note">Se guardan solo en este navegador.</p>}
    </div></main>
  );
}
