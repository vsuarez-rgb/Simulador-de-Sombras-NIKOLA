// Pantalla de inicio: lista de proyectos y, dentro de cada uno, la elección entre generación y sombras.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { defaultProject, type Project } from '../engine/project';
import { irASombras } from '../generacion';
import { sacarFoto } from '../plano/fondo';
import { borrarProyecto, ficha, leerProyecto, listarProyectos, type Ficha } from '../proyectos';
import { num } from '../report/fmt';
import { guardadoInicial, nuevoId, sinNada, useStore } from '../store';

const fecha = (t: number) => new Date(t).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
const paneles = (n: number) => `${num(n)} ${n === 1 ? 'panel' : 'paneles'}`;

export function Proyectos() {
  const [fs, setFs] = useState<Ficha[] | null>(null), [sinLista, setSinLista] = useState(false), [q, setQ] = useState(''), [nombre, setNombre] = useState(''), [err, setErr] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const cargar = useCallback(async () => {
    await guardadoInicial(); await useStore.getState().guardarAhora();
    const r = await listarProyectos(), p = useStore.getState().project;
    setSinLista(!r); setFs(r ?? (sinNada(p) ? [] : [ficha(p, Date.now())]));
  }, []);
  useEffect(() => { void cargar(); }, [cargar]);
  /** Cambia el proyecto en pantalla. El actual ya está en la lista; si el navegador no deja guardarla, se avisa antes de perderlo. */
  const abrir = async (p: Project) => {
    const st = useStore.getState();
    if (p.id !== st.project.id && !sinNada(st.project) && !(await st.guardarAhora()) && !confirm(`No se pudo guardar «${st.project.nombre}» en este navegador y se perderá. ¿Continuar igual?\n\nPara conservarlo, ábrelo y descárgalo con «Guardar».`)) return;
    st.abrirProyecto(p);
  };
  const correr = (f: () => Promise<void>, falla: string) => { setErr(''); f().catch(() => setErr(falla)); };
  const elegir = (id: string) => correr(async () => {
    const st = useStore.getState(); if (st.project.id === id) return st.set({ vista: 'proyecto' });
    const p = await leerProyecto(id); if (!p) throw new Error(); await abrir(p);
  }, 'No se pudo abrir el proyecto.');
  const eliminar = (f: Ficha) => correr(async () => {
    if (!confirm(`¿Eliminar «${f.nombre}» de este navegador? No se puede deshacer.`)) return;
    if (useStore.getState().project.id === f.id) useStore.getState().olvidarProyecto();
    if (!sinLista) await borrarProyecto(f.id);
    await cargar();
  }, 'No se pudo eliminar el proyecto.');
  const vista = useMemo(() => { const t = q.trim().toLowerCase(); return (fs ?? []).filter(f => !t || `${f.nombre} ${f.lugar}`.toLowerCase().includes(t)); }, [fs, q]);
  return (
    <main className="hoja"><div className="hojabox">
      <h1>Proyectos</h1>
      <div className="barra">
        <form onSubmit={e => { e.preventDefault(); if (nombre.trim()) void abrir({ ...defaultProject(), id: nuevoId(), nombre: nombre.trim() }); }}>
          <input value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Nombre u ON del proyecto nuevo" aria-label="Nombre del proyecto nuevo" />
          <button className="btn pri" disabled={!nombre.trim()}>Crear</button>
        </form>
        <button className="btn sec" onClick={() => file.current?.click()}>Abrir archivo</button>
        <input ref={file} type="file" accept=".json" hidden onChange={e => { const a = e.target.files?.[0]; e.target.value = ''; if (a) correr(async () => {
          const p = JSON.parse(await a.text()) as Project; if (p.version !== 2) throw new Error(); await abrir({ ...(await sacarFoto(p)), id: nuevoId() });
        }, 'Ese archivo no es un proyecto del simulador.'); }} />
      </div>
      {err && <div className="warn" role="alert">⚠ {err}</div>}
      {sinLista && <div className="warn">⚠ Este navegador no permite guardar la lista: solo conserva el último proyecto. Descarga los demás con «Guardar».</div>}
      {!!fs && fs.length > 5 && <input className="buscar" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre u ON" aria-label="Buscar" />}
      {fs && !vista.length && <p className="note vacio">{q ? 'Ningún proyecto coincide.' : 'Todavía no hay proyectos. Escribe un nombre y presiona Crear.'}</p>}
      <ul className="proys">{vista.map(f => <li key={f.id}>
        <button className="proy" onClick={() => elegir(f.id)}>
          <span className="n"><b>{f.nombre}</b><small>{f.lugar} · {fecha(f.editado)}</small></span>
          <span className="d"><small>Generación</small>{f.gen ? `${num(f.gen.esp)} kWh/kWp` : '—'}</span>
          <span className="d"><small>Sombras</small>{f.paneles ? `${paneles(f.paneles)} · ${num(f.kwp, 1)} kWp` : '—'}</span>
        </button>
        <button className="btn ter" onClick={() => eliminar(f)} aria-label={`Eliminar ${f.nombre}`}>Eliminar</button></li>)}</ul>
      {!!fs?.length && <p className="note">Se guardan solo en este navegador.</p>}
    </div></main>
  );
}

export function Elegir() {
  const p = useStore(s => s.project), f = useMemo(() => ficha(p, 0), [p]);
  return (
    <main className="hoja"><div className="hojabox">
      <h1>{f.nombre}</h1><p className="lead">¿Qué quieres simular?</p>
      <div className="opciones">
        <button onClick={() => useStore.getState().set({ vista: 'estimar' })}>
          <b>Simulación de generación</b>
          <span>kWh/kWp por mes e inclinación recomendada, con el lugar, los kWp y la orientación. No necesitas definir los paneles.</span>
          <em>{f.gen ? `${num(f.gen.esp)} kWh/kWp al año · ${num(f.gen.kwp, 1)} kWp a ${num(f.gen.tilt)}°` : 'Sin calcular'}</em>
        </button>
        <button onClick={irASombras}>
          <b>Simulación de sombras</b>
          <span>Casa en 3D, obstáculos, distribución de paneles, strings y energía anual por mes con sombras.</span>
          <em>{f.paneles ? `${paneles(f.paneles)} · ${num(f.kwp, 1)} kWp` : 'Sin paneles'}</em>
        </button>
      </div>
    </div></main>
  );
}
