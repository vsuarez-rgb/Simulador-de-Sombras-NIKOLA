// «Traer vecinos»: edificios cercanos desde la copia de Overture Maps de la app, como borrador para revisar.
import { useState } from 'react';
import { leerCoordenadas } from '../coordenadas';
import { uid } from '../engine/project';
import { NUDGE, useStore } from '../store';
import { verFicha } from './ui';
import { descargarEdificios, elegirVecinos, RADIO_VECINOS, sitioExacto } from '../vecinos';

export default function Vecinos() {
  const site = useStore(s => s.project.site), traidos = useStore(s => s.project.vecinos), obstacles = useStore(s => s.project.obstacles), nudge = useStore(s => s.nudge);
  const { setSite, ponerVecinos, moverVecinos, quitarVecinos, siguienteVecino } = useStore.getState();
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [coord, setCoord] = useState('');
  const del = obstacles.filter(o => o.mapa), faltan = del.filter(o => o.porConfirmar), exacto = sitioExacto(site.lat, site.lon), leidas = leerCoordenadas(coord), [m] = NUDGE[nudge];
  const otroSitio = del.length > 0 && traidos && (Math.abs(traidos.lat - site.lat) > 1e-6 || Math.abs(traidos.lon - site.lon) > 1e-6);

  const traer = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const id = useStore.getState().project.id, { lat, lon } = useStore.getState().project.site, es = await descargarEdificios(lat, lon, 200);
      const p = useStore.getState().project;
      if (p.id !== id || p.site.lat !== lat || p.site.lon !== lon) return; // cambió el proyecto o el lugar mientras descargaba
      const { nuevos, propios, encima } = elegirVecinos(es, p.volumes, p.obstacles.filter(o => !(o.mapa && o.porConfirmar)), uid);
      if (!nuevos.length) { setMsg(`El mapa no trae edificios nuevos a menos de ${RADIO_VECINOS} m. Si los hay, agrégalos a mano.`); return; }
      ponerVecinos(nuevos);
      setMsg([`${nuevos.length === 1 ? 'Se puso 1 edificio' : `Se pusieron ${nuevos.length} edificios`}.`,
        propios > 0 && `No se ${propios === 1 ? 'puso 1 contorno que coincide' : `pusieron ${propios} contornos que coinciden`} con tu casa; si es pareada, revisa que no falte el vecino pegado.`,
        encima > 0 && `${encima === 1 ? '1 quedó montado' : `${encima} quedaron montados`} en parte sobre tu casa y puede${encima === 1 ? '' : 'n'} quitar paneles: muévelos.`].filter(Boolean).join(' '));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="card vecinos">
      <b>Edificios vecinos desde el mapa</b>
      {exacto ? <>
        <p className="note">Pone los que están a menos de {RADIO_VECINOS} m como borrador: <b>el alto lo confirmas tú</b>. No trae árboles, y un edificio alto más lejano se agrega a mano.</p>
        <button className="btn sec" disabled={busy} onClick={() => void traer()}>{busy ? 'Buscando…' : del.length ? 'Volver a traer vecinos' : 'Traer vecinos'}</button>
      </> : <>
        <p className="note">Falta el punto exacto de la casa: el proyecto tiene solo la ubicación general ({site.lat}, {site.lon}). En Google Maps, haz clic derecho sobre la casa y copia los números.</p>
        <label>Coordenadas de la casa<input value={coord} placeholder="-33.42001, -70.62001" onChange={e => setCoord(e.target.value)} /></label>
        <button className="btn sec" disabled={!leidas || !sitioExacto(leidas.lat, leidas.lon)} onClick={() => { if (leidas) setSite({ ...leidas, nombre: '' }); }}>Usar este punto</button>
      </>}
      {err && <div className="warn">⚠ {err}</div>}
      {msg && <p className="note">{msg}</p>}
      {otroSitio && <div className="warn">⚠ Los vecinos son de otras coordenadas: vuelve a traerlos o quítalos.</div>}
      {del.length > 0 && <>
        {faltan.length > 0 && <div className="warn">{faltan.length} de {del.length} con el alto por confirmar. <button className="btn ter sm" onClick={() => { siguienteVecino(); verFicha(); }}>Revisar uno por uno</button></div>}
        <label className="lblsm">Calzar con tu casa: mueve todos juntos</label>
        <div className="addrow">
          {([['▲ N', 0, m], ['▼ S', 0, -m], ['◀ O', -m, 0], ['E ▶', m, 0]] as const).map(([t, dx, dy]) => <button key={t} className="btn ter sm" title={`Mover todos los vecinos ${m} m`} onClick={() => moverVecinos(dx, dy)}>{t}</button>)}
          <button className="btn ter sm" onClick={() => { quitarVecinos(); setMsg(''); }}>Quitar todos</button>
        </div>
        <p className="note">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, <a href="https://overturemaps.org/" target="_blank" rel="noreferrer">Overture Maps</a>, Google, Microsoft (ODbL). Los contornos pueden estar corridos algunos metros o desactualizados.</p>
      </>}
    </div>
  );
}
