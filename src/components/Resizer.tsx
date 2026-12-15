import { useRef } from 'react';
import { PANEL_SIZE, useStore } from '../store';

/**
 * Borde arrastrable de la barra lateral ('side') o del panel de resultados ('res').
 * Mientras se arrastra solo cambia la variable CSS de .app; al soltar se guarda en el store. Doble clic: tamaño original.
 */
export default function Resizer({ kind }: { kind: 'side' | 'res' }) {
  const value = useStore(s => (kind === 'side' ? s.sideW : s.resH)), setPanelSize = useStore(s => s.setPanelSize);
  const { min, max, def } = PANEL_SIZE[kind], ref = useRef<HTMLDivElement>(null), start = useRef<{ p: number; v: number } | null>(null), cur = useRef(value);
  // tamaño real en pantalla (el CSS lo limita según la ventana)
  const actual = () => { const el = kind === 'side' ? document.querySelector('aside') : document.querySelector('.res'); return el ? Math.round(kind === 'side' ? el.getBoundingClientRect().width : el.getBoundingClientRect().height) : value; };
  const clamp = (v: number) => Math.round(Math.max(min, Math.min(max, v)));
  const end = () => { if (!start.current) return; start.current = null; ref.current?.classList.remove('on'); setPanelSize(kind, cur.current); };
  return (
    <div ref={ref} className={`rz ${kind}`} role="separator" tabIndex={0} aria-orientation={kind === 'side' ? 'vertical' : 'horizontal'}
      aria-label={kind === 'side' ? 'Ancho de la barra lateral' : 'Alto del panel de resultados'} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      title="Arrastra para cambiar el tamaño · doble clic: tamaño original"
      onPointerDown={e => {
        if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.classList.add('on');
        cur.current = actual(); start.current = { p: kind === 'side' ? e.clientX : e.clientY, v: cur.current };
      }}
      onPointerMove={e => {
        const s = start.current; if (!s) return;
        cur.current = clamp(kind === 'side' ? s.v + e.clientX - s.p : s.v - (e.clientY - s.p));
        e.currentTarget.closest<HTMLElement>('.app')?.style.setProperty(`--${kind}-px`, `${cur.current}px`);
      }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onDoubleClick={() => setPanelSize(kind, def)}
      onKeyDown={e => {
        const d = kind === 'side' ? { ArrowRight: 20, ArrowLeft: -20 }[e.key] : { ArrowUp: 20, ArrowDown: -20 }[e.key];
        if (d) { e.preventDefault(); setPanelSize(kind, clamp(actual() + d)); }
      }} />
  );
}
