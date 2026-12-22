// Botón «Descargar informe PDF» y su ventana: revisa que haya una simulación anual vigente y arma el informe.
// Las librerías del PDF se cargan recién al generar, para no hacer más pesada la página.
import { useEffect, useState } from 'react';
import { AVISO_DESPEJADO, buildReportData } from '../report/buildReportData';
import { nombreArchivo } from '../report/fmt';
import { leerDoce } from '../report/referencia';
import type { Referencia, ReportData } from '../report/types';
import { analyzeYear } from '../sim/analyze';
import { parseFecha, useSim } from '../sim/useSim';
import { useStore } from '../store';

export default function ReportButton() {
  const sim = useSim(), { lay, fieldInfo, rs } = sim;
  const project = useStore(s => s.project), yearRes = useStore(s => s.yearRes), stale = useStore(s => s.stale), busy = useStore(s => s.busy), error = useStore(s => s.error), fecha = useStore(s => s.fecha);
  const [open, setOpen] = useState(false), [prog, setProg] = useState<number | null>(null), [msg, setMsg] = useState('');
  const [ref, setRef] = useState({ nombre: 'Solargis', campo: 0, gim: '', esm: '' });
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const listo = !!yearRes && !stale && yearRes.mods.length === lay.modules.length && lay.modules.length > 0;
  const campos = project.fields.filter((_, i) => lay.modules.some(m => m.field === i));

  const generar = async (datos: () => ReportData | Promise<ReportData>) => {
    setProg(0); setMsg('');
    try {
      const d = await datos(), [{ renderPdf }, { capturasPlanta }] = await Promise.all([import('../report/renderPdf'), import('../report/renderTop')]);
      const doc = await renderPdf(d, { onProgress: setProg, capturas: (v, p, max) => capturasPlanta(lay, v, p, max) });
      doc.save(nombreArchivo(d.proyecto, d.fecha)); setMsg('Informe descargado.');
    } catch (e) { setMsg(`No se pudo generar el informe: ${(e as Error).message}`); } finally { setProg(null); }
  };
  const real = () => generar(() => {
    const Gim = leerDoce(ref.gim), Esm = leerDoce(ref.esm);
    const referencia: Referencia | null = Gim || Esm ? { nombre: ref.nombre.trim() || 'Referencia externa', campo: ref.campo, ...(Gim ? { Gim } : {}), ...(Esm ? { Esm } : {}) } : null;
    return buildReportData({ project, lay, fieldInfo, rs, year: yearRes!, fecha: new Date(), version: __APP_VERSION__, commit: __APP_COMMIT__, anio: parseFecha(fecha).y, referencia });
  });
  const ocupado = prog != null || busy != null;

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
          {listo && !yearRes.entradas.real && <div className="warn">{AVISO_DESPEJADO} El informe lo indica en la primera página. Para estimar energía, elige «Archivo» o «PVGIS» en el paso Simular.</div>}
          {!listo && lay.modules.length > 0 && <button className="btn sec" disabled={ocupado} onClick={() => analyzeYear(sim)}>Simular año</button>}
          {busy != null && <div className="prog"><div style={{ width: `${Math.round(busy * 100)}%` }} /></div>}
          {error && <div className="warn">⚠ {error}</div>}

          <details>
            <summary>Comparar con otro informe (opcional)</summary>
            <p className="note">Pega los 12 valores de enero a diciembre. Agrega una tabla mes a mes con la diferencia; el modelo no se ajusta.</p>
            <label>Nombre de la referencia<input type="text" value={ref.nombre} onChange={e => setRef({ ...ref, nombre: e.target.value })} /></label>
            <label>Esm, producción específica (kWh/kWp)<input type="text" value={ref.esm} placeholder="204 176 173 …" onChange={e => setRef({ ...ref, esm: e.target.value })} /></label>
            <label>Gim, irradiación en el plano (kWh/m²)<input type="text" value={ref.gim} placeholder="263 225 217 …" onChange={e => setRef({ ...ref, gim: e.target.value })} /></label>
            {campos.length > 1 && <label>Comparar Gim con el campo<select value={ref.campo} onChange={e => setRef({ ...ref, campo: +e.target.value })}>{campos.map((f, i) => <option key={f.id} value={i}>{f.nombre}</option>)}</select></label>}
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
