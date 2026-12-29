// Botón «Descargar informe PDF» y su ventana: revisa que haya una simulación anual vigente y arma el informe.
// Las librerías del PDF se cargan recién al generar, para no hacer más pesada la página.
import { useEffect, useState } from 'react';
import { optimizerOf } from '../engine/project';
import { AVISO_DESPEJADO, buildReportData, gruposInforme } from '../report/buildReportData';
import { nombreArchivo } from '../report/fmt';
import { leerDoce } from '../report/referencia';
import type { Referencia, ReportData } from '../report/types';
import { analyzeEscenarios, analyzeYear } from '../sim/analyze';
import { parseFecha, useSim } from '../sim/useSim';
import { useStore } from '../store';

/** Número positivo escrito por el usuario («34.488», «150,5»); null si está vacío o no es válido. */
const positivo = (t: string) => { const x = Number(t.trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return t.trim() && Number.isFinite(x) && x > 0 ? x : null; };

export default function ReportButton() {
  const sim = useSim(), { lay, fieldInfo, rs } = sim;
  const project = useStore(s => s.project), yearRes = useStore(s => s.yearRes), stale = useStore(s => s.stale), busy = useStore(s => s.busy), error = useStore(s => s.error), fecha = useStore(s => s.fecha);
  const [open, setOpen] = useState(false), [prog, setProg] = useState<number | null>(null), [msg, setMsg] = useState('');
  const [ref, setRef] = useState({ nombre: 'Solargis', campo: 0, gim: '', esm: '' });
  // null = precio del catálogo del optimizador elegido; la tarifa no tiene valor por defecto
  const [precio, setPrecio] = useState<string | null>(null), [tarifa, setTarifa] = useState('');
  // a veces se decide de antemano no poner optimizadores (por costo): entonces el informe solo evalúa sacar paneles
  const [conOpt, setConOpt] = useState(true);
  const opt = optimizerOf(project.elec), precioTxt = precio ?? (opt.precio ? String(opt.precio) : '');
  useEffect(() => { setPrecio(null); }, [opt.id]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const listo = !!yearRes && !stale && yearRes.mods.length === lay.modules.length && lay.modules.length > 0;
  const { por, grupos: campos } = gruposInforme(project, lay, rs);

  const generar = async (datos: () => ReportData | Promise<ReportData>) => {
    setProg(0); setMsg('');
    try {
      const d = await datos(), [{ renderPdf }, { capturasPlanta }] = await Promise.all([import('../report/renderPdf'), import('../report/renderTop')]);
      const doc = await renderPdf(d, { onProgress: f => setProg(0.7 + 0.3 * f), capturas: (v, p, max) => capturasPlanta(lay, v, p, max) });
      doc.save(nombreArchivo(d.proyecto, d.fecha)); setMsg('Informe descargado.');
    } catch (e) { setMsg(`No se pudo generar el informe: ${(e as Error).message}`); } finally { setProg(null); }
  };
  const real = () => generar(async () => {
    const Gim = leerDoce(ref.gim), Esm = leerDoce(ref.esm);
    const referencia: Referencia | null = Gim || Esm ? { nombre: ref.nombre.trim() || 'Referencia externa', campo: ref.campo, ...(Gim ? { Gim } : {}), ...(Esm ? { Esm } : {}) } : null;
    const anual = yearRes!, conE = !!anual.elec && anual.elec.actual > 0;
    // los escenarios ocupan la primera mitad de la barra
    const escenarios = conE ? await analyzeEscenarios(sim, anual.mods.map(m => m.perdElec), rs.compat.nivel === 'bloqueado', anual.entradas.real, conOpt, f => setProg(f * 0.7)) : null;
    return buildReportData({ escenarios, precioOpt: conOpt ? positivo(precioTxt) : null, tarifa: positivo(tarifa), project, lay, fieldInfo, rs, year: anual, fecha: new Date(), version: __APP_VERSION__, commit: __APP_COMMIT__, anio: parseFecha(fecha).y, referencia });
  });
  const ocupado = prog != null || busy != null, porConfirmar = project.obstacles.filter(o => o.porConfirmar).length;

  return (
    <>
      <button className="btn sec sm" onClick={() => { setMsg(''); setOpen(true); }}>Informe PDF</button>
      {open && <div className="modal" onClick={() => setOpen(false)}>
        <div className="modalbox informe" role="dialog" aria-label="Informe PDF" onClick={e => e.stopPropagation()}>
          <div className="modalhead"><span className="lbl">Informe PDF</span><button className="btn ter sm" onClick={() => setOpen(false)}>Cerrar</button></div>
          {listo
            ? <p className="note">Se usará la simulación anual vigente: <b>{yearRes.fuente}</b> · {lay.modules.length} módulos.</p>
            : <div className="warn">{!lay.modules.length ? 'Agrega paneles al proyecto para generar el informe.' : stale && yearRes ? 'El proyecto cambió desde la última simulación del año: vuelve a simular antes de generar el informe.' : 'El informe necesita la simulación del año.'}</div>}
          {listo && !!project.plano?.pendientes.length && <div className="warn">Resultado preliminar: quedan {project.plano.pendientes.length} supuestos del plano por confirmar. El informe PDF no los lista.</div>}
          {listo && porConfirmar > 0 && <div className="warn">Resultado preliminar: {porConfirmar === 1 ? 'hay 1 edificio vecino' : `hay ${porConfirmar} edificios vecinos`} con el alto por confirmar (paso Sombras). El informe lo indica en la primera página.</div>}
          {listo && !yearRes.entradas.real && <div className="warn">{AVISO_DESPEJADO} El informe lo indica en la primera página. Para estimar energía, elige «Archivo» o «PVGIS» en el paso Simular.</div>}
          {!listo && lay.modules.length > 0 && <button className="btn sec" disabled={ocupado} onClick={() => analyzeYear(sim)}>Simular año</button>}
          {busy != null && <div className="prog"><div style={{ width: `${Math.round(busy * 100)}%` }} /></div>}
          {error && <div className="warn">⚠ {error}</div>}

          {listo && <>
            <label className="check"><input type="checkbox" checked={conOpt} onChange={e => setConOpt(e.target.checked)} /> Evaluar optimizadores</label>
            {conOpt ? <>
              <label>Precio del optimizador {opt.nombre} (CLP, equipo sin instalación)<input type="text" inputMode="decimal" value={precioTxt} placeholder="sin precio" onChange={e => setPrecio(e.target.value)} /></label>
              <label>Tarifa eléctrica (CLP/kWh)<input type="text" inputMode="decimal" value={tarifa} placeholder="opcional" onChange={e => setTarifa(e.target.value)} /></label>
              <p className="note">El informe dice cuántos optimizadores conviene poner y en qué paneles, y en cuáles no vale la pena. Con precio y tarifa, también en cuántos años se paga cada uno.</p>
            </> : <p className="note">Solo se evalúa si conviene sacar algún panel. Sirve cuando ya se decidió no poner optimizadores (por ejemplo, por costo), y el informe se genera más rápido.</p>}
          </>}

          <details>
            <summary>Comparar con otro informe (opcional)</summary>
            <p className="note">Pega los 12 valores de enero a diciembre. Agrega una tabla mes a mes con la diferencia; el modelo no se ajusta.</p>
            <label>Nombre de la referencia<input type="text" value={ref.nombre} onChange={e => setRef({ ...ref, nombre: e.target.value })} /></label>
            <label>Esm, producción específica (kWh/kWp)<input type="text" value={ref.esm} placeholder="204 176 173 …" onChange={e => setRef({ ...ref, esm: e.target.value })} /></label>
            <label>Gim, irradiación en el plano (kWh/m²)<input type="text" value={ref.gim} placeholder="263 225 217 …" onChange={e => setRef({ ...ref, gim: e.target.value })} /></label>
            {campos.length > 1 && <label>Comparar Gim con {por === 'string' ? 'el string' : 'el campo'}<select value={ref.campo} onChange={e => setRef({ ...ref, campo: +e.target.value })}>{campos.map((f, i) => <option key={i} value={i}>{f.nombre}</option>)}</select></label>}
          </details>

          <button className="btn pri big" disabled={!listo || ocupado} onClick={real}>{prog != null ? `Generando… ${Math.round(prog * 100)} %` : 'Descargar informe PDF'}</button>
          {prog != null && <div className="prog"><div style={{ width: `${Math.round(prog * 100)}%` }} /></div>}
          {msg && <p className="note" role="status">{msg}</p>}
          {import.meta.env.DEV && <div className="addrow">{(['10336', '10337'] as const).map(id => <button key={id} className="btn ter sm" disabled={ocupado}
            onClick={() => generar(async () => (await import('../report/fixtures/datosPrueba')).datosPrueba(id, new Date(), __APP_VERSION__, __APP_COMMIT__))}>Prueba de maqueta: Solargis {id}</button>)}</div>}
        </div>
      </div>}
    </>
  );
}
