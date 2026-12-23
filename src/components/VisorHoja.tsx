// Visor de una hoja del plano (el unilineal): rueda o botones para acercar y alejar, arrastrar para moverse,
// doble clic para acercar ahí. Esc cierra solo el visor.
import { useEffect, useRef, useState } from 'react';

type Vista = { s: number; x: number; y: number }; // escala (px de pantalla por px de imagen) y posición de la esquina de la imagen

export default function VisorHoja({ src, titulo, cerrar }: { src: string | null; titulo: string; cerrar: () => void }) {
  const caja = useRef<HTMLDivElement>(null), img = useRef<{ w: number; h: number } | null>(null);
  const [v, setV] = useState<Vista | null>(null), [min, setMin] = useState(0.05), ajuste = useRef(1);
  const drag = useRef<{ x: number; y: number; v: Vista; id: number } | null>(null);

  const ajustar = () => {
    const c = caja.current, i = img.current; if (!c || !i) return;
    const s = Math.min(c.clientWidth / i.w, c.clientHeight / i.h) * 0.96;
    ajuste.current = s; setMin(s * 0.5); setV({ s, x: (c.clientWidth - i.w * s) / 2, y: (c.clientHeight - i.h * s) / 2 });
  };
  // zoom k en torno al punto (px, py) de la pantalla: ese punto de la hoja queda quieto
  const zoom = (k: number, px?: number, py?: number) => setV(o => {
    const c = caja.current; if (!o || !c) return o;
    const s = Math.max(min, Math.min(o.s * k, 3)), cx = px ?? c.clientWidth / 2, cy = py ?? c.clientHeight / 2, f = s / o.s;
    return { s, x: cx - (cx - o.x) * f, y: cy - (cy - o.y) * f };
  });

  useEffect(() => {
    // en captura, para que Esc no cierre también la ventana de importar que está debajo
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); cerrar(); }
      else if (e.key === '+' || e.key === '=') zoom(1.25); else if (e.key === '-') zoom(1 / 1.25); else if (e.key === '0') ajustar();
    };
    window.addEventListener('keydown', onKey, true); return () => window.removeEventListener('keydown', onKey, true);
  });
  useEffect(() => {
    // la rueda con passive: false, para que no desplace la página
    const c = caja.current; if (!c) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const r = c.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); };
    c.addEventListener('wheel', onWheel, { passive: false }); return () => c.removeEventListener('wheel', onWheel);
  });
  useEffect(() => { const ro = new ResizeObserver(() => { if (!v) ajustar(); }); if (caja.current) ro.observe(caja.current); return () => ro.disconnect(); });

  const rel = (e: React.PointerEvent | React.MouseEvent) => { const r = caja.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  return (
    <div className="modal visor" onClick={cerrar}>
      <div className="modalbox visorbox" role="dialog" aria-modal="true" aria-label={titulo} onClick={e => e.stopPropagation()}>
        <div className="modalhead">
          <span className="lbl">{titulo}</span>
          <span className="sp" />
          <button className="btn ter sm" onClick={() => zoom(1 / 1.25)} title="Alejar (−)">−</button>
          <span className="visorpct">{v ? `${Math.round((100 * v.s) / ajuste.current)} %` : ''}</span>
          <button className="btn ter sm" onClick={() => zoom(1.25)} title="Acercar (+)">+</button>
          <button className="btn ter sm" onClick={ajustar} title="Ver la hoja completa (0)">Ajustar</button>
          <button className="btn ter sm" onClick={cerrar}>Cerrar</button>
        </div>
        <div className="visorarea" ref={caja}
          onPointerDown={e => { if (!v) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, v, id: e.pointerId }; }}
          onPointerMove={e => { const d = drag.current; if (d && d.id === e.pointerId) setV({ ...d.v, x: d.v.x + e.clientX - d.x, y: d.v.y + e.clientY - d.y }); }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
          onDoubleClick={e => { const [x, y] = rel(e); zoom(2, x, y); }}
          style={{ cursor: drag.current ? 'grabbing' : 'grab' }}>
          {src ? <img src={src} alt={titulo} draggable={false}
            onLoad={e => { img.current = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }; ajustar(); }}
            style={v && img.current ? { width: img.current.w * v.s, height: img.current.h * v.s, transform: `translate(${v.x}px, ${v.y}px)` } : { visibility: 'hidden' }} />
            : <span className="note">Dibujando la hoja…</span>}
        </div>
        <p className="note">Rueda o +/− para acercar y alejar · arrastra para moverte · doble clic acerca ahí · Esc cierra.</p>
      </div>
    </div>
  );
}
