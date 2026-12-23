import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { nuevoId, useStore } from '../store';
import * as nube from './nube';
import type { Carpeta, Documento, Estado, Sesion } from './nube';

const ESTADO: Record<Estado, string> = { local: 'Solo en este computador', pendiente: 'Cambios sin subir', 'al-dia': 'Guardado en la nube' };
const fecha = (s: string) => new Date(s).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' });
const titulo = (c: Carpeta) => [c.codigo, c.nombre].filter(Boolean).join(' · ');

export default function Nube() { return nube.nubeActiva ? <Panel /> : null; }

function Panel() {
  const project = useStore(s => s.project);
  const [ver, setVer] = useState(false), [ses, setSes] = useState<Sesion | null>(null), [est, setEst] = useState<Estado>('local');
  const [ocupado, setOcupado] = useState(''), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [conflicto, setConflicto] = useState(false);
  const [docs, setDocs] = useState<Documento[]>([]), [carpetas, setCarpetas] = useState<Carpeta[]>([]), [destino, setDestino] = useState(''), [busca, setBusca] = useState(''), [lista, setLista] = useState(false);

  // el estado se revisa un momento después del último cambio: comparar en cada arrastre trabaría el dibujo
  const [rev, setRev] = useState(0);
  useEffect(() => { let vivo = true; const t = setTimeout(() => void nube.estado(project).then(e => { if (vivo) setEst(e); }), 600); return () => { vivo = false; clearTimeout(t); }; }, [project, rev]);
  useEffect(() => { setConflicto(false); }, [project.id]);

  const correr = useCallback(async (que: string, f: () => Promise<void>) => {
    setOcupado(que); setErr(''); setMsg('');
    try { nube.revisarRed(); await f(); } catch (e) { setErr((e as Error).message); if (e instanceof nube.Conflicto) setConflicto(true); else if (navigator.onLine) setLista(true); }
    setOcupado(''); setRev(r => r + 1);
  }, []);
  const cargar = useCallback(async () => { const [d, c] = await Promise.all([nube.listar(), nube.carpetas()]); setDocs(d); setCarpetas(c); }, []);
  useEffect(() => { if (ver) void correr('Cargando…', async () => { const s = await nube.sesion(); setSes(s); setLista(true); if (s) await cargar(); }); }, [ver, correr, cargar]);

  const entrar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    void correr('Entrando…', async () => { const s = await nube.entrar(String(f.get('correo')), String(f.get('clave'))); setSes(s); if (s) await cargar(); });
  };
  const guardar = () => correr('Guardando…', async () => {
    const { faltan } = await nube.guardar(useStore.getState().project, destino || null);
    setConflicto(false); await cargar(); setMsg(faltan.length ? `Guardado, pero sin ${faltan.join(' ni ')}: no está en este navegador.` : 'Guardado en la nube.');
  });
  const abrir = (id: string) => {
    if (est !== 'al-dia' && !confirm('El proyecto que tienes en pantalla tiene cambios que no están en la nube. ¿Abrir el otro igual?\n\nPuedes volver con Deshacer mientras no cierres la app.')) return;
    void correr('Abriendo…', async () => {
      const r = await nube.abrir(id), st = useStore.getState();
      st.setProject(r.proyecto, id); st.set({ clima: r.proyecto.clima ? 'archivo' : 'despejado', intro: false });
      await nube.anotarAbierto(useStore.getState().project, r.version); setConflicto(false); setVer(false);
    });
  };
  const copia = () => {
    const st = useStore.getState(), p = st.project, doc = docs.find(d => d.id === p.id), id = nuevoId();
    st.setProject({ ...p, nombre: `${p.nombre} (copia)` }, id); setConflicto(false);
    void correr('Guardando la copia…', async () => { await nube.guardar(useStore.getState().project, doc?.proyecto.id ?? null); await cargar(); setMsg('Tu versión quedó como copia en la nube.'); });
  };

  const q = busca.trim().toLowerCase(), vista = docs.filter(d => !q || `${titulo(d.proyecto)} ${d.nombre}`.toLowerCase().includes(q));
  return <>
    <button className="btn sec sm nubebtn" onClick={() => setVer(true)} title={ESTADO[est]}><i className={est} />Nube</button>
    {ver && <div className="modal" onClick={() => setVer(false)}>
      <div className="modalbox nube" role="dialog" aria-label="Proyectos en la nube" onClick={e => e.stopPropagation()}>
        <div className="nubetop"><div className="lbl">Proyectos en la nube</div><span className="sp" />
          {ses && <span className="note">{ses.correo}</span>}
          {ses && <button className="btn ter" onClick={() => void correr('Saliendo…', async () => { await nube.salir(); setSes(null); setDocs([]); })}>Salir</button>}
          <button className="btn ter" onClick={() => setVer(false)}>Cerrar</button></div>
        {err && <div className="warn" role="alert">{err}</div>}
        {msg && <div className="note am" role="status">{msg}</div>}
        {ocupado && <div className="note" role="status">{ocupado}</div>}

        {!ses ? lista && <form className="entrar" onSubmit={entrar}>
          <label>Correo<input name="correo" type="email" autoComplete="username" required /></label>
          <label>Contraseña<input name="clave" type="password" autoComplete="current-password" required /></label>
          <button className="btn pri" disabled={!!ocupado}>Entrar</button>
          <p className="note">Usa la cuenta que te creó el administrador. Sin entrar puedes seguir trabajando en este computador.</p>
        </form> : <>
          <div className="card actual">
            <div><b>{project.nombre}</b><div className="note">{ESTADO[est]}</div></div><span className="sp" />
            {ses.rol === 'lector' ? <span className="note">Tu cuenta es solo de lectura.</span> : conflicto ? <>
              {docs.some(d => d.id === project.id) && <button className="btn sec sm" disabled={!!ocupado} onClick={() => abrir(project.id!)}>Abrir la de la nube</button>}
              <button className="btn pri sm" disabled={!!ocupado} onClick={copia}>Guardar la mía como copia</button></> : <>
              {est === 'local' && <select value={destino} onChange={e => setDestino(e.target.value)} aria-label="Proyecto donde se guarda">
                <option value="">Crear proyecto nuevo</option>{carpetas.map(c => <option key={c.id} value={c.id}>{titulo(c)}</option>)}</select>}
              <button className="btn pri sm" disabled={!!ocupado || est === 'al-dia'} onClick={() => void guardar()}>Guardar en la nube</button></>}
          </div>
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por ON o nombre" aria-label="Buscar" />
          <div className="lista">{vista.map(d => <button key={d.id} className={'item' + (d.id === project.id ? ' on' : '')} disabled={!!ocupado} onClick={() => abrir(d.id)}>
            <b>{d.nombre}</b><span>{titulo(d.proyecto) !== d.nombre && `${titulo(d.proyecto)} · `}{fecha(d.editado_en)}{d.autor && ` · ${d.autor}`}</span></button>)}
            {!vista.length && !ocupado && <p className="note">{q ? 'Ningún proyecto coincide.' : 'Todavía no hay simulaciones guardadas en la nube.'}</p>}</div>
        </>}
      </div>
    </div>}
  </>;
}
