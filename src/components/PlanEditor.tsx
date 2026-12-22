// Editor de planta 2D (paso 1): se dibujan y se mueven los volúmenes de la casa.
// · Seleccionar: clic elige un volumen; arrastrarlo lo mueve (con lo que tiene encima). Si se suelta sobre
//   otro volumen queda apilado. Arrastrar el fondo desplaza la vista; la rueda hace zoom.
// · Rectángulo: clic donde empieza la fachada, clic donde termina y clic hacia el fondo (Cuerpo o Bloque).
// · Figura: clic en cada vértice; se cierra con clic en el primer punto, doble clic o Enter. Se extruye a 2,5 m.
import { useEffect, useMemo, useRef, useState } from 'react';
// En la interfaz técnica además se eligen y arrastran campos y objetos, se agregan con un clic y se miden distancias.
import { insideBlock, obstacleOutline, rumboCorto, toWorld, volumeAt, wallTop, type Field, type ObsType, type Volume } from '../engine/project';
import { useFoto } from '../plano/fondo';
import { STRING_COLORS } from '../sim/viz';
import { useCursor } from '../sim/cursor';
import { useSim } from '../sim/useSim';
import { useStore, type PlanTool } from '../store';

type P = [number, number]; // planta: X Este, Y Norte (m)
const D2R = Math.PI / 180, SIN_GRUPOS: string[][] = [];

/** Contorno de un volumen en planta: polígono de la figura o las 4 esquinas (frente primero). */
function volOutline(v: Volume): P[] {
  if (v.poly && v.poly.length >= 3) return v.poly.map(q => { const w = toWorld(v, q[0], 0, -q[1]); return [w[0], -w[2]] as P; });
  const r = v.rot * D2R, ex: P = [Math.cos(r), -Math.sin(r)], ez: P = [-Math.sin(r), -Math.cos(r)], W = v.ancho / 2, D = v.fondo / 2;
  return ([[-W, -D], [W, -D], [W, D], [-W, D]] as P[]).map(([lx, lz]) => [v.x + lx * ex[0] + lz * ez[0], v.y + lx * ex[1] + lz * ez[1]]);
}
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const len = (a: P) => Math.hypot(a[0], a[1]);
const fmt = (m: number) => `${m.toFixed(m < 10 ? 2 : 1)} m`;
const snap5 = (v: number) => Math.round(v * 20) / 20;
/** Volumen más alto bajo un punto (el que se ve desde arriba). */
const topAt = (vs: Volume[], w: P) => vs.filter(v => insideBlock(v, w[0], w[1])).sort((a, b) => wallTop(b) - wallTop(a))[0];

const OBS_TOOLS: Record<ObsType, string> = { arbol: 'el árbol', edificio: 'el edificio vecino', muro: 'el muro', poste: 'el poste', chimenea: 'la chimenea o ducto', ladera: 'el pie de la ladera' };
const esObs = (t: PlanTool): t is ObsType => t in OBS_TOOLS;
const inside = (ps: P[], w: P) => { let c = false; for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) if ((ps[i][1] > w[1]) !== (ps[j][1] > w[1]) && w[0] < ((ps[j][0] - ps[i][0]) * (w[1] - ps[i][1])) / (ps[j][1] - ps[i][1]) + ps[i][0]) c = !c; return c; };
type Toma = { kind: 'vol' | 'field' | 'obs'; id: string };

export default function PlanEditor({ tec = false }: { tec?: boolean }) {
  const vs = useStore(s => s.project.volumes), obstacles = useStore(s => s.project.obstacles), sel = useStore(s => s.sel);
  const tool = useStore(s => s.planTool), tipo = useStore(s => s.planTipo);
  const { addVolRect, addVolPoly, moveVol, dropVol, set } = useStore.getState();
  const setTool = (t: typeof tool) => set({ planTool: t });
  const { fieldInfo, lay, rs } = useSim();
  const foto = useStore(s => s.project.plano?.foto), fotoData = useFoto(foto?.key), selModule = useStore(s => s.selModule), centro = useStore(s => s.centro), fields = useStore(s => s.project.fields);
  const grupos = useStore(s => s.project.plano?.grupos) ?? SIN_GRUPOS;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [view, setView] = useState({ cx: 0, cy: 0, s: 22 }); // centro (m) y escala (px/m)
  const [pts, setPts] = useState<P[]>([]);           // puntos ya fijados
  const [hover, setHover] = useState<{ p: P; corner: boolean } | null>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean; id: number; vol?: Toma & { w0: P; o0: P; montaje?: Field['montaje'] } } | null>(null);

  useEffect(() => {
    const ro = new ResizeObserver(e => setSize({ w: e[0].contentRect.width, h: e[0].contentRect.height }));
    if (box.current) ro.observe(box.current); return () => ro.disconnect();
  }, []);
  useEffect(() => { if (!tec && !vs.length && tool === 'sel') set({ planTool: 'rect' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPts([]); }, [tool]);

  const toS = (p: P): P => [size.w / 2 + (p[0] - view.cx) * view.s, size.h / 2 - (p[1] - view.cy) * view.s];
  const toW = (sx: number, sy: number): P => [view.cx + (sx - size.w / 2) / view.s, view.cy - (sy - size.h / 2) / view.s];

  /** Esquinas en planta de cada módulo (para dibujarlos y elegirlos). */
  const mods = useMemo(() => lay.modules.map(m => {
    const t = lay.tables[m.table], q = (a: number, b: number): P => [t.P[0] + t.u[0] * a + t.v[0] * b, -(t.P[2] + t.u[2] * a + t.v[2] * b)];
    return [q(m.a0, m.b0), q(m.a0 + m.mw, m.b0), q(m.a0 + m.mw, m.b0 + m.ml), q(m.a0, m.b0 + m.ml)];
  }), [lay]);
  /** Lo que está bajo el puntero: objeto, módulo (su campo) o volumen, en ese orden. */
  const bajo = (w: P): (Toma & { mod?: number }) | null => {
    if (tec) {
      const o = [...obstacles].reverse().find(x => { const ps = obstacleOutline(x); return ps ? inside(ps, w) || len(sub(w, [x.x, x.y])) < 6 / view.s : len(sub(w, [x.x, x.y])) < Math.max(8 / view.s, x.tipo === 'arbol' ? x.copa / 2 : x.ancho / 2); });
      if (o) return { kind: 'obs', id: o.id };
      const i = mods.findIndex(ps => inside(ps, w)); if (i >= 0) return { kind: 'field', id: fields[lay.modules[i].field].id, mod: i };
    }
    const v = topAt(vs, w); return v ? { kind: 'vol', id: v.id } : null;
  };
  const elegir = (t: Toma | null, mod = -1) => {
    if (!tec) { set({ sel: t }); return; }
    const st = useStore.getState();
    // en Eléctrico, un clic en un módulo usa la herramienta elegida (string, optimizador, excluir)
    if (st.tab === 'electrico' && mod >= 0) { set({ selModule: mod }); st.clickModuleElec(lay.modules[mod].key); return; }
    set({ sel: t, selModule: mod, ...(t ? { tab: t.kind === 'vol' ? 'casa' as const : t.kind === 'field' ? 'paneles' as const : 'objetos' as const } : {}) });
  };

  /** Encuadra todos los volúmenes (o el origen si no hay). */
  const fit = () => {
    const all = [...vs.flatMap(volOutline), ...(tec ? mods.flat() : [])];
    if (!all.length) { setView({ cx: 0, cy: 0, s: 22 }); return; }
    const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const s = Math.max(4, Math.min(80, Math.min(size.w / (w + 10), size.h / (h + 10))));
    setView({ cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, s });
  };
  const fitted = useRef(false);
  useEffect(() => { if (!fitted.current && size.w > 100) { fitted.current = true; fit(); } });
  useEffect(() => { if (tec && fitted.current) fit(); }, [foto?.key, centro]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Punto con imán: vértices de volúmenes y del dibujo (10 px), ángulos de 15° desde el último punto, grilla de 0,5 m. */
  const snap = (sx: number, sy: number): { p: P; corner: boolean } => {
    const w = toW(sx, sy);
    for (const c of [...vs.flatMap(volOutline), ...(tool === 'poly' ? pts.slice(0, 1) : [])]) {
      const s = toS(c); if (Math.hypot(s[0] - sx, s[1] - sy) < 10) return { p: c, corner: true };
    }
    const last = tool === 'rect' ? (pts.length === 1 ? pts[0] : null) : tool === 'poly' ? pts[pts.length - 1] ?? null : null;
    if (last) {
      const d = sub(w, last), L = Math.round(len(d) * 10) / 10; let az = Math.atan2(d[0], d[1]) / D2R;
      const near = Math.round(az / 15) * 15; if (Math.abs(near - az) < 4) az = near;
      return { p: [last[0] + Math.sin(az * D2R) * L, last[1] + Math.cos(az * D2R) * L], corner: false };
    }
    return { p: [Math.round(w[0] * 2) / 2, Math.round(w[1] * 2) / 2], corner: false };
  };

  /** Rectángulo en construcción a partir de A, B y la posición del puntero (fondo perpendicular). */
  const rectFrom = (A: P, B: P, C: P) => {
    const ab = sub(B, A), L = len(ab); if (L < 0.3) return null;
    const u: P = [ab[0] / L, ab[1] / L], n: P = [u[1], -u[0]];
    let d = (C[0] - A[0]) * n[0] + (C[1] - A[1]) * n[1];
    d = Math.round(d * 10) / 10; if (Math.abs(d) < 0.3) return null;
    const dir: P = [n[0] * Math.sign(d), n[1] * Math.sign(d)], D = Math.abs(d);
    const mid: P = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], c: P = [mid[0] + dir[0] * D / 2, mid[1] + dir[1] * D / 2];
    const rot = ((Math.atan2(-dir[0], -dir[1]) / D2R) % 360 + 360) % 360; // el frente mira al lado contrario del fondo
    return { x: c[0], y: c[1], rot, ancho: L, fondo: D, poly: [A, B, [B[0] + dir[0] * D, B[1] + dir[1] * D], [A[0] + dir[0] * D, A[1] + dir[1] * D]] as P[] };
  };

  const closePoly = () => { if (pts.length >= 3) { addVolPoly(pts); setPts([]); setTool('sel'); } };
  const click = (sx: number, sy: number) => {
    const h = snap(sx, sy);
    if (tool === 'rect') {
      if (pts.length < 2) { if (pts.length === 1 && len(sub(h.p, pts[0])) < 0.3) return; setPts([...pts, h.p]); return; }
      const r = rectFrom(pts[0], pts[1], h.p); if (!r) return;
      addVolRect(tipo, r); setPts([]); setTool('sel');
      return;
    }
    if (tool === 'poly') {
      if (pts.length >= 3 && len(sub(h.p, pts[0])) < 1e-6) { closePoly(); return; }
      if (pts.length && len(sub(h.p, pts[pts.length - 1])) < 0.2) return;
      setPts([...pts, h.p]); return;
    }
    const w = toW(sx, sy), st = useStore.getState();
    if (tool === 'medir') { setPts(pts.length === 1 ? [pts[0], w] : [w]); return; }
    if (tool === 'panel') {
      const v = volumeAt(st.project, w[0], w[1]);
      if (v) { st.addField('techo', v.id); const s2 = useStore.getState().sel; if (s2) st.setField(s2.id, { x: snap5(w[0]), y: snap5(w[1]) }); } else st.addField('suelo', undefined, w);
      setTool('sel'); return;
    }
    if (esObs(tool)) { st.addObs(tool); const s2 = useStore.getState().sel; if (s2) st.setObs(s2.id, { x: snap5(w[0]), y: snap5(w[1]) }); setTool('sel'); return; }
    const hit = bajo(w); elegir(hit && { kind: hit.kind, id: hit.id }, hit?.mod);
  };

  // teclado: Esc cancela el dibujo, Retroceso borra el último punto, Enter cierra la figura
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input,select,textarea')) return;
      if (e.key === 'Escape') { if (pts.length) setPts([]); else setTool('sel'); }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Backspace' && pts.length) { e.preventDefault(); setPts(pts.slice(0, -1)); }
      if (e.key === 'Enter' && tool === 'poly') closePoly();
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  });

  const rel = (e: React.PointerEvent | React.WheelEvent | React.MouseEvent) => { const r = box.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as P; };
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const [sx, sy] = rel(e), w = toW(sx, sy);
    // en Seleccionar, tomar un volumen lo arrastra (botón izquierdo); si no, se desplaza la vista
    const st = useStore.getState(), t = tool === 'sel' && e.button === 0 && !(tec && st.tab === 'electrico') ? bajo(w) : null;
    // un techo grande no se arrastra sin querer: en la interfaz técnica primero hay que elegirlo
    const libre = t && (!tec || t.kind !== 'vol' || (sel?.kind === 'vol' && sel.id === t.id)) ? t : null;
    const v = libre && (libre.kind === 'vol' ? vs : libre.kind === 'field' ? st.project.fields : obstacles).find(x => x.id === libre.id);
    drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false, id: e.pointerId, vol: v && libre ? { kind: libre.kind, id: v.id, w0: w, o0: [v.x, v.y], montaje: 'montaje' in v ? v.montaje : undefined } : undefined };
  };
  const onMove = (e: React.PointerEvent) => {
    const [sx, sy] = rel(e); setHover(snap(sx, sy));
    if (tec) { const w = toW(sx, sy); useCursor.setState({ x: w[0], y: w[1], s: view.s }); }
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    if (!d.moved && d.vol) elegir({ kind: d.vol.kind, id: d.vol.id });
    d.moved = true;
    if (d.vol) {
      const w = toW(sx, sy), st = useStore.getState(), cur = d.vol.kind === 'vol' ? st.project.volumes.find(v => v.id === d.vol!.id) : d.vol.kind === 'field' ? st.project.fields.find(v => v.id === d.vol!.id) : st.project.obstacles.find(v => v.id === d.vol!.id); if (!cur) return;
      const tx = snap5(d.vol.o0[0] + w[0] - d.vol.w0[0]), ty = snap5(d.vol.o0[1] + w[1] - d.vol.w0[1]);
      if (tx === cur.x && ty === cur.y) return;
      if (d.vol.kind === 'vol') moveVol(cur.id, tx - cur.x, ty - cur.y);
      else if (d.vol.kind === 'field') st.dragField(cur.id, tx, ty, d.vol.montaje);
      else st.setObs(cur.id, { x: tx, y: ty });
      return;
    }
    setView(v => ({ ...v, cx: d.cx - dx / v.s, cy: d.cy + dy / v.s })); // arrastrar el fondo = desplazar la vista
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current; drag.current = null;
    if (d && d.moved && d.vol) { if (d.vol.kind === 'vol') dropVol(d.vol.id); else if (d.vol.kind === 'field') useStore.getState().dropField(d.vol.id); return; }
    if (d && !d.moved && d.id === e.pointerId && (e.pointerType !== 'mouse' || e.button === 0)) { const [sx, sy] = rel(e); click(sx, sy); }
  };
  const onWheel = (e: React.WheelEvent) => {
    const [sx, sy] = rel(e), w = toW(sx, sy), k = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setView(v => { const s = Math.max(3, Math.min(150, v.s * k)); return { s, cx: w[0] - (sx - size.w / 2) / s, cy: w[1] + (sy - size.h / 2) / s }; });
  };
  const zoom = (k: number) => setView(v => ({ ...v, s: Math.max(3, Math.min(150, v.s * k)) }));

  // grilla visible: 1 m (si se ve) y 5 m
  const grid = useMemo(() => {
    const lines: { a: P; b: P; major: boolean }[] = [];
    const [x0, y1] = toW(0, 0), [x1, y0] = toW(size.w, size.h), step = view.s >= 8 ? 1 : 5;
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) lines.push({ a: [x, y0], b: [x, y1], major: Math.round(x) % 5 === 0 });
    for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) lines.push({ a: [x0, y], b: [x1, y], major: Math.round(y) % 5 === 0 });
    return lines;
  }, [view, size]); // eslint-disable-line react-hooks/exhaustive-deps

  const poly = (ps: P[]) => ps.map(p => toS(p).join(',')).join(' ');
  const selV = sel?.kind === 'vol' ? vs.find(v => v.id === sel.id) : undefined;
  const preview = tool === 'rect' && pts.length === 2 && hover ? rectFrom(pts[0], pts[1], hover.p) : null;
  const scaleM = [1, 2, 5, 10, 20, 50].find(m => m * view.s >= 60) ?? 50;
  const nameOf = (id?: string) => vs.find(v => v.id === id)?.nombre;

  /** Cota de un lado: el texto va por fuera de la figura (lejos de `away`, su centro). */
  const dimLabel = (a: P, b: P, txt: string, away?: P, hi = true) => {
    const sa = toS(a), sb = toS(b), m: P = [(sa[0] + sb[0]) / 2, (sa[1] + sb[1]) / 2], d = sub(sb, sa), L = len(d) || 1;
    let nx = d[1] / L, ny = -d[0] / L;
    if (away) { const c = toS(away); if ((m[0] - c[0]) * nx + (m[1] - c[1]) * ny < 0) { nx = -nx; ny = -ny; } }
    const off = Math.abs(ny) > 0.7 ? 12 : 30;
    return <text x={m[0] + nx * off} y={m[1] + ny * off + 4} className={'dimtxt' + (hi ? ' hi' : '')} textAnchor="middle">{txt}</text>;
  };
  const centroid = (ps: P[]): P => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];

  const hint = tool === 'medir' ? 'Clic en el primer punto y clic en el segundo · Esc para salir'
    : tool === 'panel' ? 'Clic donde va el nuevo campo de paneles (techo o suelo) · Esc para cancelar'
    : esObs(tool) ? `Clic donde está ${OBS_TOOLS[tool]} · Esc para cancelar`
    : tec && tool === 'sel' ? '' : tool === 'sel'
    ? (vs.length ? 'Arrastra un volumen para moverlo (si lo sueltas sobre otro, queda apilado) · arrastra el fondo para desplazarte · rueda para zoom' : 'Elige “Rectángulo” o “Figura” para empezar')
    : tool === 'poly'
      ? (pts.length < 3 ? `Clic en cada vértice de la figura${pts.length ? ' · Retroceso borra el último' : ''}` : 'Sigue agregando vértices · clic en el primer punto, doble clic o Enter para cerrar')
      : pts.length === 0 ? 'Clic donde EMPIEZA la fachada (el frente)'
        : pts.length === 1 ? `Clic donde TERMINA la fachada${hover ? ` · largo ${fmt(len(sub(hover.p, pts[0])))}` : ''} · Esc para cancelar`
          : `Mueve hacia el fondo y haz clic${preview ? ` · ${fmt(preview.ancho)} × ${fmt(preview.fondo)}` : ''} · Retroceso para corregir`;

  const sorted = [...vs].sort((a, b) => wallTop(a) - wallTop(b)); // los apilados se dibujan encima
  return (
    <div className="planed" ref={box}>
      <svg width={size.w} height={size.h} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setHover(null)} onWheel={onWheel}
        onDoubleClick={() => { if (tool === 'poly') closePoly(); }}
        style={{ cursor: tool !== 'sel' ? 'crosshair' : hover && bajo(hover.p) ? (tec ? 'pointer' : 'grab') : 'default' }}>
        {foto?.visible && fotoData && (() => { const c = toS([foto.x, foto.y]), w = foto.w * view.s, h = foto.h * view.s; return <image href={fotoData} x={c[0] - w / 2} y={c[1] - h / 2} width={w} height={h} opacity={foto.opacidad} transform={`rotate(${foto.rot} ${c[0]} ${c[1]})`} preserveAspectRatio="none" />; })()}
        {grid.map((g, i) => { const a = toS(g.a), b = toS(g.b); return <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className={g.major ? 'gmaj' : 'gmin'} />; })}
        {obstacles.map(o => { const c = toS([o.x, o.y]), ps = obstacleOutline(o), cl = 'pobs' + (sel?.kind === 'obs' && sel.id === o.id ? ' on' : ''); return ps ? <g key={o.id}><polygon points={poly(ps)} className={cl} />{o.tipo === 'ladera' && (() => {
          // flecha hacia donde sube
          const q = toS([(ps[0][0] + ps[1][0]) / 2, (ps[0][1] + ps[1][1]) / 2]), t = Math.min(1, 46 / Math.max(1, Math.hypot(q[0] - c[0], q[1] - c[1])));
          return <line x1={c[0]} y1={c[1]} x2={c[0] + (q[0] - c[0]) * t} y2={c[1] + (q[1] - c[1]) * t} className="parrow" markerEnd="url(#pa)" />;
        })()}</g> : <circle key={o.id} cx={c[0]} cy={c[1]} r={Math.max(3, (o.tipo === 'arbol' ? o.copa / 2 : o.ancho / 2) * view.s)} className={cl} />; })}
        {sorted.map(v => {
          const cs = volOutline(v), on = selV?.id === v.id, c = toS(centroid(cs)), rect = !v.poly;
          const fm: P = [(cs[0][0] + cs[1][0]) / 2, (cs[0][1] + cs[1][1]) / 2], r = v.rot * D2R;
          const fa = toS(fm), fb = toS([fm[0] + Math.sin(r) * 1.4, fm[1] + Math.cos(r) * 1.4]);
          return (
            <g key={v.id}>
              <polygon points={poly(cs)} className={'pvol' + (on ? ' on' : '') + (v.sobre ? ' stacked' : '')} />
              {rect && v.techo !== 'plano' && <><line x1={toS(cs[0])[0]} y1={toS(cs[0])[1]} x2={toS(cs[1])[0]} y2={toS(cs[1])[1]} className="pfront" />
                <line x1={fa[0]} y1={fa[1]} x2={fb[0]} y2={fb[1]} className="parrow" markerEnd="url(#pa)" /></>}
              <text x={c[0]} y={c[1] - 3} className="pname" textAnchor="middle">{v.nombre}</text>
              <text x={c[0]} y={c[1] + 11} className="psub" textAnchor="middle">{v.sobre ? `sobre ${nameOf(v.sobre)} · ` : ''}{(v.pisos * v.altoPiso).toFixed(1)} m de alto</text>
              {on && rect && <>{dimLabel(cs[0], cs[1], fmt(v.ancho), [v.x, v.y])}{dimLabel(cs[1], cs[2], fmt(v.fondo), [v.x, v.y])}</>}
              {on && !rect && cs.map((a, i) => <g key={i}>{dimLabel(a, cs[(i + 1) % cs.length], fmt(len(sub(cs[(i + 1) % cs.length], a))), centroid(cs))}</g>)}
            </g>
          );
        })}
        {mods.map((ps, i) => {
          const si = rs.stringOf[i], on = sel?.kind === 'field' && fields[lay.modules[i].field]?.id === sel.id;
          return <polygon key={lay.modules[i].key} points={poly(ps)} className={'pmod' + (on ? ' on' : '') + (i === selModule ? ' uno' : '')} style={{ fill: si >= 0 ? STRING_COLORS[si % STRING_COLORS.length] : '#5d6670' }} />;
        })}
        {fieldInfo.flatMap(fi => fi.bloqueados.map(b => <polygon key={b.key} points={poly(b.corners.map(c => [c[0], -c[2]] as P))} className="pbloq"><title>{b.motivo}</title></polygon>))}
        {tec && fieldInfo.map(fi => {
          // flecha hacia donde miran los módulos del campo; las filas de un plano importado llevan una sola por grupo, en su centro
          const f = fields.find(x => x.id === fi.id); if (!f || !fi.corners.length) return null;
          const g = grupos.find(q => q.includes(f.id)), gf = g ? fields.filter(x => g.includes(x.id)) : [f];
          if (gf[0].id !== f.id) return null;
          const a = fi.azim * D2R, p = toS([gf.reduce((s, x) => s + x.x, 0) / gf.length, gf.reduce((s, x) => s + x.y, 0) / gf.length]), k = Math.min(26, 0.7 * view.s);
          return <line key={'a' + fi.id} x1={p[0] - Math.sin(a) * k * 0.6} y1={p[1] + Math.cos(a) * k * 0.6} x2={p[0] + Math.sin(a) * k} y2={p[1] - Math.cos(a) * k} className="pazim" markerEnd="url(#pa)" />;
        })}
        {/* contorno de cada campo; las filas de un plano importado no se separan: se ven por el color de su string */}
        {fieldInfo.map(fi => !grupos.some(q => q.includes(fi.id)) && Array.from({ length: fi.corners.length / 4 }, (_, k) => (
          <polygon key={fi.id + k} points={poly(fi.corners.slice(k * 4, k * 4 + 4).map(c => [c[0], -c[2]] as P))} className="pfield" />)))}
        {/* dibujo en curso */}
        {tool === 'rect' && pts.length === 1 && hover && (() => {
          const a = toS(pts[0]), b = toS(hover.p);
          return <><line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="pdraw" />{dimLabel(pts[0], hover.p, fmt(len(sub(hover.p, pts[0]))))}</>;
        })()}
        {preview && <>
          <polygon points={poly(preview.poly)} className="pprev" />
          {dimLabel(preview.poly[0], preview.poly[1], `${fmt(preview.ancho)} · frente`, centroid(preview.poly))}
          {dimLabel(preview.poly[1], preview.poly[2], fmt(preview.fondo), centroid(preview.poly))}
        </>}
        {tool === 'rect' && pts.length === 2 && !preview && (() => { const a = toS(pts[0]), b = toS(pts[1]); return <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="pdraw" />; })()}
        {tool === 'poly' && pts.length > 0 && <>
          <polygon points={poly(hover ? [...pts, hover.p] : pts)} className="pprev" />
          {hover && dimLabel(pts[pts.length - 1], hover.p, fmt(len(sub(hover.p, pts[pts.length - 1]))))}
        </>}
        {tool === 'medir' && pts.length > 0 && (() => {
          const q = pts[1] ?? (hover ? toW(...toS(hover.p)) : pts[0]), a = toS(pts[0]), b = toS(q), d = sub(q, pts[0]), az = ((Math.atan2(d[0], d[1]) / D2R) + 360) % 360;
          return <><line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="pdraw" />{len(d) > 0.05 && dimLabel(pts[0], q, `${fmt(len(d))} · ${az.toFixed(0)}° (${rumboCorto(az)})`)}</>;
        })()}
        {pts.map((p, i) => { const s = toS(p); return <circle key={i} cx={s[0]} cy={s[1]} r={i === 0 && tool === 'poly' && pts.length >= 3 ? 7 : 4} className={'ppt' + (i === 0 && tool === 'poly' && pts.length >= 3 ? ' first' : '')} />; })}
        {tool !== 'sel' && hover && (() => { const s = toS(hover.p); return <circle cx={s[0]} cy={s[1]} r={hover.corner ? 7 : 4} className={'psnap' + (hover.corner ? ' corner' : '')} />; })()}
        <defs><marker id="pa" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#fff" /></marker></defs>
        <g transform={`translate(${size.w - 34},${70})`}><path d="M0 -18 L7 6 L0 1 L-7 6 Z" className="pnorth" /><text y={20} textAnchor="middle" className="pname">N</text></g>
        <g transform={`translate(16,${size.h - 46})`}><line x1={0} y1={0} x2={scaleM * view.s} y2={0} className="pscale" /><line x1={0} y1={-4} x2={0} y2={4} className="pscale" /><line x1={scaleM * view.s} y1={-4} x2={scaleM * view.s} y2={4} className="pscale" /><text x={scaleM * view.s / 2} y={-6} textAnchor="middle" className="psub">{scaleM} m</text></g>
      </svg>
      <div className="ptools">
        {!tec && <div className="seg">
          <button className={tool === 'sel' ? 'on' : ''} onClick={() => setTool('sel')} title="Elegir y arrastrar volúmenes">✥ Mover</button>
          <button className={tool === 'rect' ? 'on' : ''} onClick={() => setTool('rect')} title="Dibujar un cuerpo rectangular">▭ Rectángulo</button>
          <button className={tool === 'poly' ? 'on' : ''} onClick={() => setTool('poly')} title="Dibujar una planta con cualquier forma y extruirla">⬠ Figura</button>
        </div>}
        {tool === 'rect' && <div className="seg">
          <button className={tipo === 'casa' ? 'on' : ''} onClick={() => set({ planTipo: 'casa' })} title="Con techo a elegir">Cuerpo</button>
          <button className={tipo === 'bloque' ? 'on' : ''} onClick={() => set({ planTipo: 'bloque' })} title="Caja simple, techo plano">Bloque</button>
        </div>}
        <span className="sp" />
        {foto && fotoData && <label className="fotoctl" title="Foto aérea del plano"><input type="checkbox" checked={foto.visible} onChange={e => useStore.getState().setFoto({ visible: e.target.checked })} />Foto<input type="range" aria-label="Opacidad de la foto" min={0.1} max={1} step={0.05} value={foto.opacidad} onChange={e => useStore.getState().setFoto({ opacidad: +e.target.value })} /></label>}
        <button onClick={fit} title="Encuadrar todo">Encuadrar</button>
        <button onClick={() => zoom(1 / 1.25)} title="Alejar">−</button>
        <button onClick={() => zoom(1.25)} title="Acercar">+</button>
        {!tec && <button className="pri" onClick={() => set({ casaView: '3d' })} title="Ver solo el 3D, en grande">Ampliar 3D</button>}
      </div>
      {hint && <div className="phint">{hint}</div>}
      {!tec && !vs.length && tool === 'rect' && pts.length === 0 && <div className="pempty">
        <b>Dibuja la casa</b>
        <span>1. Clic en una esquina del frente · 2. Clic en la otra esquina · 3. Clic hacia el fondo.</span>
        <span>Con «Figura» dibujas cualquier planta (L, U…) y le das altura. Los cuerpos se apilan arrastrando uno sobre otro.</span>
      </div>}
    </div>
  );
}
