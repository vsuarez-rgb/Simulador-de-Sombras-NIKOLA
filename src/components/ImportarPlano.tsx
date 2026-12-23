// Ventana «Importar plano»: soltar el PDF, revisar lo leído (los supuestos arriba) y crear la distribución.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CIUDADES } from '../ciudades';
import { INVERSORES, PANELES, invById, panelById } from '../engine/catalog';
import { rumboCorto, TILT_MAX, type FotoFondo, type Origen, type Site } from '../engine/project';
import { abrirPlano, dibujar, hojaImagen, type PlanoAbierto } from '../plano/abrirPdf';
import { azimutsPosibles, controles, crearProyecto, orientDe, proponer, TILT_SUPUESTO, type Ajuste } from '../plano/aProyecto';
import { guardarFoto, nuevaClave } from '../plano/fondo';
import { aMetros, elegirVista, interpretar, recorteFoto, type Caja, type P2 } from '../plano/leerPlano';
import { goStep, useStore } from '../store';
import { Num, OrigenTag, Seg } from './ui';
import VisorHoja from './VisorHoja';

const COLORES = ['#FAB704', '#7ec8ff', '#7fd39a', '#ff9d8f', '#d2a8ff', '#ffd9a0'];
const PX = 2048;
const definidos = <T extends object>(x: T | undefined) => Object.fromEntries(Object.entries(x ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;

export default function ImportarPlano() {
  const abierto = useStore(s => s.importar);
  return abierto ? <Ventana /> : null;
}

function Ventana() {
  const cerrar = useCallback(() => useStore.getState().set({ importar: false }), []);
  const [plano, setPlano] = useState<PlanoAbierto | null>(null), [av, setAv] = useState<{ t: string; f: number } | null>(null), [err, setErr] = useState('');
  const [nombre, setNombre] = useState(''), [encima, setEncima] = useState(false);
  const file = useRef<HTMLInputElement>(null), ab = useRef<AbortController | null>(null), docRef = useRef<PlanoAbierto | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); ab.current?.abort(); void docRef.current?.doc.loadingTask.destroy(); };
  }, [cerrar]);

  const abrir = async (f: File | undefined) => {
    if (!f) return;
    ab.current?.abort(); const c = new AbortController(); ab.current = c;
    setErr(''); setPlano(null); setAv({ t: 'Abriendo el PDF…', f: 0 });
    try {
      const p = await abrirPlano(f, (t, x) => { if (!c.signal.aborted) setAv({ t, f: x }); }, c.signal);
      if (c.signal.aborted) { void p.doc.loadingTask.destroy(); return; }
      void docRef.current?.doc.loadingTask.destroy(); docRef.current = p;
      const on = f.name.match(/ON[\s_-]*(\d{2,5})/i)?.[1];
      setNombre(on ? `ON ${on}` : 'Proyecto desde plano'); setPlano(p);
      if (!p.lectura.hojas.length) setErr(p.lectura.conCapas ? 'No encontré paneles en la capa «CC_PANEL FOTOVOLTAICO».' : 'Este PDF no tiene capas de AutoCAD (puede ser un escaneo): no puedo leer los paneles del dibujo.');
    } catch (e) { if (!c.signal.aborted) setErr((e as Error).message); } finally { if (!c.signal.aborted) setAv(null); }
  };
  const otraCapa = async (capa: string) => {
    if (!plano || !capa) return; setErr(''); setAv({ t: 'Leyendo la capa elegida…', f: 0.1 });
    try { const l = await plano.hojas(capa); setPlano({ ...plano, lectura: l }); if (!l.hojas.length) setErr('Esa capa no tiene rectángulos con forma de panel.'); } catch (e) { setErr((e as Error).message); } finally { setAv(null); }
  };

  const listo = plano && plano.lectura.hojas.length > 0 && !av;
  return (
    <div className="modal">
      <div className={'modalbox importar' + (listo ? ' ancho' : '')} role="dialog" aria-modal="true" aria-label="Importar plano">
        <div className="modalhead"><span className="lbl">Importar plano · {listo ? '2 de 2: revisa y crea' : '1 de 2: elige el PDF'}</span><button className="btn ter sm" onClick={cerrar}>Cerrar</button></div>
        {!listo && <>
          <button className={'soltar' + (encima ? ' on' : '')} disabled={!!av} autoFocus onClick={() => file.current?.click()}
            onDragOver={e => { e.preventDefault(); setEncima(true); }} onDragLeave={() => setEncima(false)} onDrop={e => { e.preventDefault(); setEncima(false); void abrir(e.dataTransfer.files[0]); }}>
            <b>{av ? av.t : 'Suelta aquí el PDF del plano o haz clic para elegirlo'}</b>
            <span>Se lee en tu computador: el archivo no se envía a ningún servidor.</span>
          </button>
          {av && <div className="prog"><div style={{ width: `${Math.round(av.f * 100)}%` }} /></div>}
          {err && <div className="warn" role="alert">⚠ {err}</div>}
          {plano && !plano.lectura.hojas.length && !av && plano.lectura.capas.length > 0 && <label>¿Los paneles están en otra capa?<select defaultValue="" onChange={e => void otraCapa(e.target.value)}>
            <option value="">— elegir capa —</option>{plano.lectura.capas.slice(0, 20).map(c => <option key={c.nombre} value={c.nombre}>{c.nombre} ({c.n} rectángulos)</option>)}</select></label>}
          <p className="note">Sirve para los planos de Nikola exportados desde AutoCAD (traspaso a contratista o set completo). Uso la primera hoja que tenga módulos dibujados.</p>
        </>}
        <input ref={file} type="file" accept=".pdf,application/pdf" hidden onChange={e => { void abrir(e.target.files?.[0]); e.target.value = ''; }} />
        {listo && <Revisar key={plano.lectura.hojas[0].hoja + plano.lectura.hojas[0].quads.length} plano={plano} nombre={nombre} setNombre={setNombre} cerrar={cerrar} />}
      </div>
    </div>
  );
}

function Revisar({ plano, nombre, setNombre, cerrar }: { plano: PlanoAbierto; nombre: string; setNombre: (n: string) => void; cerrar: () => void }) {
  const h = plano.lectura.hojas[0], d = plano.datos;
  const [panelId, setPanelId] = useState(d.panel?.id ?? ''), [invId, setInvId] = useState(d.inversor?.id ?? '');
  const [norte, setNorte] = useState(h.norte?.ang ?? 0), [altura, setAltura] = useState({ pisos: 2, altoPiso: 2.6, o: 'supuesto' as Origen });
  const actual = useStore(s => s.project.site), hayDatos = useStore(s => s.project.volumes.length + s.project.fields.length > 0);
  const [site, setSite] = useState<{ s: Site; o: Origen }>({ s: actual, o: 'supuesto' });
  const [cambios, setCambios] = useState<Record<number, Partial<Ajuste>>>({}), [err, setErr] = useState(''), [creando, setCreando] = useState(false);
  const panel = panelById(panelId) ?? null, inversor = invById(invId) ?? null;
  // hoja del unilineal: la que lo dice en su texto (se puede cambiar o quitar); se guarda con el proyecto para verla después
  const [uni, setUni] = useState<number | null>(plano.unilineal), [verUni, setVerUni] = useState<string | null | false>(false);
  const imgUni = useRef<{ hoja: number; p: Promise<{ data: string; w: number; h: number }> } | null>(null);
  const hojaUni = (n: number) => { if (imgUni.current?.hoja !== n) imgUni.current = { hoja: n, p: hojaImagen(plano.doc, n) }; return imgUni.current.p; };
  const abrirUni = () => { if (!uni) return; setVerUni(null); hojaUni(uni).then(r => setVerUni(v => (v === false ? v : r.data)), () => { setVerUni(false); setErr('No pude dibujar la hoja del unilineal.'); }); };

  // la medida real del panel da la escala; sin panel elegido se muestra con una medida provisional, pero no se puede crear
  const medida = panel ?? PANELES.find(p => p.id === 'jinko-585-bdv')!;
  const vista = useMemo(() => elegirVista(h, medida), [h, medida]);
  const pl = useMemo(() => interpretar(vista, norte, medida), [vista, norte, medida]);
  const ajustes = pl.conjuntos.map((c, i): Ajuste => ({ ...proponer(c, d), ...definidos(cambios[i]) }));
  const cambiar = (i: number, x: Partial<Ajuste>) => setCambios(q => ({ ...q, [i]: { ...q[i], ...x } }));
  const avisos = controles(pl, d, panel), n = vista.length;
  const { caja, foto } = useMemo(() => recorteFoto(h, vista), [h, vista]);
  const [img, setImg] = useState<{ caja: Caja; data: string } | null>(null);
  useEffect(() => {
    let vivo = true;
    void dibujar(plano.doc, h.hoja, caja, PX / Math.max(caja.x1 - caja.x0, caja.y1 - caja.y0)).then(cv => { if (vivo) setImg({ caja, data: cv.toDataURL('image/jpeg', 0.85) }); }, () => { if (vivo) setErr('No pude dibujar la foto del plano. Puedes crear la distribución sin ella.'); });
    return () => { vivo = false; };
  }, [plano, h, caja]);

  const crear = async () => {
    if (!panel) return; setCreando(true); setErr('');
    try {
      let fondo: FotoFondo | undefined;
      if (img) {
        const [x, y] = aMetros(pl, [(caja.x0 + caja.x1) / 2, (caja.y0 + caja.y1) / 2]), key = nuevaClave();
        await guardarFoto(key, img.data);
        fondo = { key, x, y, w: (caja.x1 - caja.x0) / pl.pxm, h: (caja.y1 - caja.y0) / pl.pxm, rot: -norte, opacidad: 0.9, visible: true };
      }
      const r = crearProyecto(pl, d, { panel, inversor, ajustes, pisos: altura.pisos, altoPiso: altura.altoPiso, oAltura: altura.o, oPanel: panel.id === d.panel?.id ? 'plano' : 'usuario', oInversor: inversor && inversor.id === d.inversor?.id ? 'plano' : 'usuario', site: site.s, oSite: site.o, nombre: nombre.trim() || 'Proyecto desde plano', foto: fondo, norteSupuesto: !h.norte });
      if (uni) {
        try { const u = await hojaUni(uni), key = nuevaClave(); await guardarFoto(key, u.data); r.project.plano!.unilineal = { key, hoja: uni, w: u.w, h: u.h }; }
        catch { r.project.plano!.notas.push('No se pudo guardar la hoja del unilineal.'); }
      }
      if (r.bloqueados) r.project.plano!.notas.push(`${r.bloqueados} módulo(s) no caben en el techo provisional y se ven en gris: agranda el techo.`);
      const st = useStore.getState(); st.setProject(r.project); st.set({ intro: false, casaView: 'plano', planTool: 'sel' });
      try { localStorage.setItem('nikola-sombras-intro', '1'); } catch { /* */ }
      goStep('casa'); cerrar();
    } catch (e) { setErr(`No pude crear la distribución: ${(e as Error).message}`); setCreando(false); }
  };

  const coma = (v: number, k = 1) => v.toFixed(k).replace('.', ','), W = caja.x1 - caja.x0, H = caja.y1 - caja.y0;
  const dibujados = (i: number) => vista.filter(q => { const p = aMetros(pl, q.c); return pl.conjuntos[i].modulos.some(m => Math.hypot(p[0] - m.c[0], p[1] - m.c[1]) < 0.01); });
  const alto = altura.pisos * altura.altoPiso;
  const vSel = Math.abs(altura.altoPiso - 2.6) < 1e-9 && altura.pisos <= 2 ? String(altura.pisos) : 'otro';
  return (
    <div className="revisar">
      <div className="lamina">
        <svg viewBox={`${caja.x0} ${caja.y0} ${W} ${H}`}>
          {img && <image href={img.data} x={caja.x0} y={caja.y0} width={W} height={H} />}
          {pl.conjuntos.map((_, i) => {
            const qs = dibujados(i), col = COLORES[i % COLORES.length], a = (ajustes[i].azim + norte) * Math.PI / 180, g = qs[0].L;
            return <g key={i}>{qs.map((q, k) => {
              const [x, y] = q.c, f: P2 = [x + Math.sin(a) * g * 0.3, y - Math.cos(a) * g * 0.3], b: P2 = [x - Math.sin(a) * g * 0.22, y + Math.cos(a) * g * 0.22];
              return <g key={k}><polygon points={q.p.map(p => p.join(',')).join(' ')} fill={col} fillOpacity={0.35} stroke={col} strokeWidth={g / 28} />
                <line x1={b[0]} y1={b[1]} x2={f[0]} y2={f[1]} stroke="#082537" strokeWidth={g / 24} markerEnd="url(#fl)" /></g>;
            })}</g>;
          })}
          <defs><marker id="fl" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10z" fill="#082537" /></marker></defs>
          <g transform={`translate(${caja.x1 - W * 0.05} ${caja.y0 + W * 0.06}) rotate(${norte}) scale(${W / 700})`}><circle r={24} fill="#082537" fillOpacity={0.85} /><path d="M0 -18 L7 6 L0 1 L-7 6 Z" fill="#FAB704" /><text y={19} textAnchor="middle" fill="#fff" fontSize={11} fontWeight={700}>N</text></g>
        </svg>
        {!img && <span className="note">Dibujando la foto…</span>}
        <p className="note">Hoja {h.hoja}. Las flechas muestran hacia dónde baja cada panel.{!foto && ' No encontré foto aérea detrás de los paneles.'}</p>
      </div>
      <div className="datos">
        <div className="total"><b>{n}</b> módulos{panel && <> · <b>{coma(n * panel.pmax / 1000, 2)}</b> kWp</>}{(() => { const s = new Map<string, number>(); pl.conjuntos.forEach(c => c.modulos.forEach(m => { if (m.str) s.set(m.str, (s.get(m.str) ?? 0) + 1); })); return [...s].sort().map(([k, v]) => ` · STR ${k}: ${v}`).join(''); })()}</div>
        {avisos.map(a => <div key={a} className="warn">⚠ {a}</div>)}
        <div className="fila"><span>Unilineal</span>
          <select value={uni ?? ''} onChange={e => setUni(e.target.value ? +e.target.value : null)} aria-label="Hoja del unilineal">
            <option value="">— ninguna —</option>
            {plano.textoHoja.map((_, i) => <option key={i} value={i + 1}>Hoja {i + 1}{i + 1 === plano.unilineal ? ' (dice «unilineal»)' : ''}</option>)}
          </select>
          <button className="btn ter sm" disabled={!uni} onClick={abrirUni}>Ver</button></div>
        {!plano.unilineal && plano.textoHoja.length > 1 && <p className="note">No encontré una hoja que diga «unilineal»: si el PDF la trae, elígela. Se guarda con el proyecto para verla en el paso Eléctrico.</p>}
        <h3>Confirma o corrige</h3>
        {pl.conjuntos.map((c, i) => {
          const a = ajustes[i], ops = azimutsPosibles(c).map(x => Math.round(x * 10) / 10), rg = orientDe(c.modulos[0], a.azim) === 'V' ? d.rangoVertical : d.rangoHorizontal;
          return <div className="conj" key={i} style={{ borderLeftColor: COLORES[i % COLORES.length] }}>
            <b>{c.modulos.length} módulos {orientDe(c.modulos[0], a.azim) === 'V' ? 'verticales' : 'horizontales'}</b>
            <div className="fila"><span>Miran hacia</span><OrigenTag o={a.oAzim} />
              <select aria-label="Hacia dónde miran" value={a.azim} onChange={e => cambiar(i, { azim: +e.target.value, oAzim: 'usuario' })}>{[...new Set([...ops, ...ops.map(x => Math.round(((x + 90) % 360) * 10) / 10), a.azim])].map(x => <option key={x} value={x}>{Math.round(x)}° ({rumboCorto(x)})</option>)}</select></div>
            <div className="fila"><span>Montaje</span><OrigenTag o={cambios[i]?.montaje ? 'usuario' : d.bases ? 'plano' : 'supuesto'} />
              <select aria-label="Montaje" value={a.montaje} onChange={e => { const montaje = e.target.value as Ajuste['montaje']; cambiar(i, { montaje, ...(a.oTilt === 'supuesto' ? { tilt: TILT_SUPUESTO[montaje] } : {}) }); }}><option value="coplanar">Pegados al techo inclinado</option><option value="inclinada">Sobre bases, techo plano</option></select></div>
            <div className="fila"><span>Inclinación</span><OrigenTag o={a.oTilt} />
              <Num label="°" value={a.tilt} step={1} min={0} max={a.montaje === 'inclinada' ? TILT_MAX : 60} onChange={tilt => { if (Math.abs(tilt - a.tilt) > 1e-6) cambiar(i, { tilt, oTilt: 'usuario' }); }} /></div>
            {rg && a.montaje === 'inclinada' && <p className="note">La nota del plano dice bases de {rg[0]}–{rg[1]}° para esta posición{c.tilt != null ? `; el dibujo da ${coma(c.tilt)}°` : ''}.</p>}
            {c.tilt == null && a.oTilt === 'supuesto' && <p className="note">El dibujo no indica la inclinación: usé la estándar.</p>}
          </div>;
        })}
        <div className="fila"><span>Altura al techo: <b>{coma(alto, 2)} m</b></span><OrigenTag o={altura.o} />
          <Seg value={vSel} options={[['1', '1 piso'], ['2', '2 pisos'], ['otro', 'Otra']]} onChange={v => setAltura(v === 'otro' ? { pisos: 1, altoPiso: +alto.toFixed(2) === 2.6 || +alto.toFixed(2) === 5.2 ? 3 : alto, o: 'usuario' } : { pisos: +v, altoPiso: 2.6, o: 'usuario' })} /></div>
        {vSel === 'otro' && <Num label="Altura" unit="m" value={alto} min={2} max={60} onChange={v => setAltura({ pisos: 1, altoPiso: v, o: 'usuario' })} />}
        <div className="fila"><span>Ubicación</span><OrigenTag o={site.o} />
          <select aria-label="Ubicación" value={site.s.nombre} onChange={e => { const c = CIUDADES.find(q => q[0] === e.target.value); if (c) setSite({ s: { ...site.s, nombre: c[0], lat: c[1], lon: c[2] }, o: 'usuario' }); }}>
            {!CIUDADES.some(c => c[0] === site.s.nombre) && <option value={site.s.nombre}>{site.s.lat}, {site.s.lon}</option>}{CIUDADES.map(c => <option key={c[0]}>{c[0]}</option>)}</select></div>
        <h3>Leído del plano</h3>
        <div className="fila"><span>Panel</span>{panel && <OrigenTag o={panelId === d.panel?.id ? 'plano' : 'usuario'} />}
          <select aria-label="Panel" value={panelId} onChange={e => setPanelId(e.target.value)}><option value="" disabled>— elige el panel —</option>{PANELES.map(p => <option key={p.id} value={p.id}>{p.nombre} · {p.parte}</option>)}</select></div>
        {!panel && <div className="warn">⚠ No reconocí el panel. Elígelo: su medida real da la escala del dibujo.</div>}
        <div className="fila"><span>Inversor</span>{inversor && <OrigenTag o={invId === d.inversor?.id ? 'plano' : 'usuario'} />}
          <select aria-label="Inversor" value={invId} onChange={e => setInvId(e.target.value)}><option value="">— no reconocido: usar el estándar —</option>{INVERSORES.map(i => <option key={i.id} value={i.id}>{i.modelo}</option>)}</select></div>
        <div className="fila"><span>Norte (giro en la hoja)</span><OrigenTag o={h.norte && Math.abs(norte - h.norte.ang) < 1e-6 ? 'plano' : h.norte || norte ? 'usuario' : 'supuesto'} /><Num label="°" value={Math.round(norte * 10) / 10} step={1} min={-180} max={180} onChange={v => { if (Math.abs(v - norte) > 0.06) { setNorte(v); setCambios(q => Object.fromEntries(Object.entries(q).map(([k, x]) => [k, { ...x, azim: undefined, oAzim: undefined }]))); } }} /></div>
        {!h.norte && <div className="warn">⚠ No reconocí el norte. Escribe cuántos grados está girado respecto de «arriba» (horario positivo).</div>}
        <label>Nombre del proyecto<input value={nombre} onChange={e => setNombre(e.target.value)} /></label>
        {plano.fuente === 'ocr' && <p className="note">Los textos del plano son dibujos y los leí como imagen: revisa panel e inversor.</p>}
        {err && <div className="warn" role="alert">⚠ {err}</div>}
        <button className="btn pri big" disabled={!panel || creando || (!img && !err)} onClick={() => void crear()}>{creando ? 'Creando…' : 'Crear distribución'}</button>
        {hayDatos && <p className="note">Reemplaza el proyecto abierto. Puedes volver atrás con Deshacer.</p>}
      </div>
      {verUni !== false && <VisorHoja src={verUni} titulo={`Unilineal · hoja ${uni ?? ''}`} cerrar={() => setVerUni(false)} />}
    </div>
  );
}
