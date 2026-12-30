// Ventana «Modelo 3D»: copiar el prompt para el Claude de cada uno y abrir el casa.json que devuelve.
import { useEffect, useMemo, useRef, useState } from 'react';
import { armarPrompt, enlaceClaude } from '../modelo3d/prompt';
import { useStore } from '../store';

export default function ModeloClaude({ cerrar, avisar }: { cerrar: () => void; avisar: (t: string) => void }) {
  const [medida, setMedida] = useState(''), [notas, setNotas] = useState(''), [ver, setVer] = useState(false);
  const [estado, setEstado] = useState(''), [err, setErr] = useState(''), [encima, setEncima] = useState(false);
  const file = useRef<HTMLInputElement>(null), prompt = useMemo(() => armarPrompt(medida, notas), [medida, notas]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [cerrar]);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(prompt); return true; } catch { setVer(true); return false; }
  };
  const abrirClaude = async () => {
    const ok = await copiar();
    setEstado(`Abriendo la app de Claude. Si no se abre o el texto llega incompleto, ${ok ? 'pégalo: ya quedó copiado' : 'cópialo desde abajo'}.`);
    window.location.href = enlaceClaude(prompt);
  };
  const leer = async (f: File | undefined) => {
    if (!f) return; setErr('');
    try {
      const { leerModelo } = await import('../techos'), r = leerModelo(await f.text(), f.name);
      useStore.getState().addModelos(r.volumenes); avisar(r.avisos.join(' · ')); cerrar();
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo leer el archivo'); }
  };
  return (
    <div className="modal">
      <div className="modalbox importar modeloclaude" role="dialog" aria-modal="true" aria-label="Modelo 3D con Claude">
        <div className="modalhead"><span className="lbl">Modelo 3D con tu Claude</span><button className="btn ter sm" onClick={cerrar}>Cerrar</button></div>
        <h4>1. Pídele la casa a Claude</h4>
        <p>Necesitas entre 12 y 20 fotos <b>originales</b> del dron, tomadas alrededor de la casa y desde arriba. Las de WhatsApp no sirven: pierden el GPS.</p>
        <label>Una medida real de la casa (recomendado)<input value={medida} autoFocus maxLength={200} placeholder="Ej.: el alero norte mide 9,40 m" onChange={e => setMedida(e.target.value)} /></label>
        <label>Observaciones<input value={notas} maxLength={400} placeholder="Ej.: el techo del quincho es nuevo y no sale en las fotos" onChange={e => setNotas(e.target.value)} /></label>
        <div className="addrow">
          <button className="btn pri sm" onClick={async () => setEstado(await copiar() ? 'Prompt copiado. Pégalo en Claude junto con las fotos.' : 'El navegador no dejó copiar: selecciona el texto de abajo y cópialo.')}>Copiar prompt</button>
          <button className="btn sec sm" onClick={() => void abrirClaude()}>Abrir en la app de Claude</button>
          <button className="btn ter sm" aria-expanded={ver} onClick={() => setVer(!ver)}>{ver ? 'Ocultar prompt' : 'Ver prompt'}</button>
        </div>
        {estado && <p role="status" className="estado">{estado}</p>}
        {ver && <textarea readOnly value={prompt} rows={10} aria-label="Prompt" onFocus={e => e.target.select()} />}
        <p className="sec">En la app de escritorio (plan de pago), conecta la carpeta de las fotos. En el chat, adjúntalas: un enlace de Drive no sirve para fotos de más de 10 MB. El simulador no recibe ni envía las fotos.</p>
        <h4>2. Abre el archivo que te entregue</h4>
        <button className={'soltar' + (encima ? ' on' : '')} onClick={() => file.current?.click()}
          onDragOver={e => { e.preventDefault(); setEncima(true); }} onDragLeave={() => setEncima(false)} onDrop={e => { e.preventDefault(); setEncima(false); void leer(e.dataTransfer.files[0]); }}>
          <b>Suelta aquí casa.json o haz clic para elegirlo</b>
          <span>Después revisa que el norte y las medidas calcen con la casa real.</span>
        </button>
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Archivo del modelo 3D" onChange={e => { void leer(e.target.files?.[0]); e.target.value = ''; }} />
        {err && <div className="warn" role="alert">⚠ {err}</div>}
      </div>
    </div>
  );
}
