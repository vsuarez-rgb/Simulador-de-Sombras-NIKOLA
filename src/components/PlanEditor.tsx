// Editor de planta 2D (paso 1): se dibujan y se mueven los volúmenes de la casa.
// · Mover: arrastrar un volumen lo mueve (con lo que tiene encima). Si se suelta sobre otro volumen queda apilado.
//   Arrastrar el fondo desplaza la vista; la rueda hace zoom.
// · Rectángulo: clic donde empieza la fachada, clic donde termina y clic hacia el fondo (Cuerpo o Bloque).
// · Figura: clic en cada vértice; se cierra con clic en el primer punto, doble clic o Enter. Se extruye a 2,5 m.
// Mientras se dibuja, cada lado se puede escribir: largo (m) y ángulo (rumbo: 0° Norte, 90° Este); en el fondo del
// rectángulo, solo el largo.
// · Clic en un volumen: barra con lo que se le puede hacer (medidas, techo, pisos, cuerpo encima, paneles, ducto…).
// · Doble clic: edita sus medidas. En una figura, cada lado (largo y ángulo), los vértices se arrastran y el + de cada lado
//   agrega uno. Con techo por lados, cada lado es alero o hastial. Al cambiar un lado, la figura se estira y conserva su
//   forma (como STRETCH de AutoCAD; el ángulo la gira entera) o se mueven los vértices siguientes y el último lado cierra.
// · Clic en la medida de un lado del volumen elegido (o, editando, en el lado): se escribe ahí; Tab pasa al ángulo.
import { useEffect, useMemo, useRef, useState } from 'react';
import { figuraConvexa, insideBlock, isSimple, obstacleOutline, rumboCorto, toWorld, wallTop, type LadoTecho, type RoofType, type Volume } from '../engine/project';
import { useFoto } from '../plano/fondo';
import { cambiarLado, estirarLado, giroDeLado, rumbo } from '../plano/lados';
import { STRING_COLORS } from '../sim/viz';
import { useSim } from '../sim/useSim';
import { useStore } from '../store';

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
/** Número escrito (acepta coma decimal); null si está vacío o no es número. */
const leer = (s: string) => { const x = parseFloat(s.trim().replace(',', '.')); return Number.isFinite(x) ? x : null; };
/** Volumen más alto bajo un punto (el que se ve desde arriba). */
const topAt = (vs: Volume[], w: P) => vs.filter(v => insideBlock(v, w[0], w[1])).sort((a, b) => wallTop(b) - wallTop(a))[0];
/** Techos que admite un volumen; en una figura no convexa no hay 4 aguas (el techo por lados necesita planta convexa). */
const techos = (v: Volume): [RoofType, string][] => v.poly
  ? [['plano', 'Plano'], ['una_agua', '1 agua'], ['dos_aguas', '2 aguas'], ...(figuraConvexa(v) ? [['cuatro_aguas', 'Por lados (4 aguas)'] as [RoofType, string]] : [])]
  : v.tipo === 'bloque' ? [['plano', 'Plano']] : [['plano', 'Plano'], ['una_agua', '1 agua'], ['dos_aguas', '2 aguas'], ['cuatro_aguas', '4 aguas']];
/** Distancia en pantalla de un punto a un segmento. */
const distSeg = (p: P, a: P, b: P) => {
  const d = sub(b, a), L2 = d[0] * d[0] + d[1] * d[1], t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L2)) : 0;
  return len(sub(p, [a[0] + d[0] * t, a[1] + d[1] * t]));
};
/** Diferencia entre dos ángulos (grados, 0–180). */
const difAng = (x: number, y: number) => { const d = (((x - y) % 360) + 360) % 360; return Math.min(d, 360 - d); };
type ModoLado = 'estirar' | 'siguientes';
const MODO_KEY = 'planModoLado';
/** Número que se aplica al salir del campo o con Enter (Esc lo descarta), para no aplicar valores a medio escribir. */
function Medida({ v, onSet, dec = 2, min = 0.05, ancho = 58, titulo }: { v: number; onSet: (x: number) => void; dec?: number; min?: number; ancho?: number; titulo?: string }) {
  const [t, setT] = useState<string | null>(null), cancelar = useRef(false);
  return <input inputMode="decimal" title={titulo} style={{ width: ancho }} value={t ?? v.toFixed(dec)}
    onFocus={e => { setT(v.toFixed(dec)); e.currentTarget.select(); }} onChange={e => setT(e.target.value)}
    onBlur={() => { const x = t == null || cancelar.current ? null : leer(t); cancelar.current = false; setT(null); if (x != null && x >= min && Math.abs(x - v) > 10 ** -dec / 2) onSet(x); }}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { cancelar.current = true; e.currentTarget.blur(); } }} />;
}

export default function PlanEditor() {
  const vs = useStore(s => s.project.volumes), obstacles = useStore(s => s.project.obstacles), sel = useStore(s => s.sel);
  const tool = useStore(s => s.planTool), tipo = useStore(s => s.planTipo);
  const { addVolRect, addVolPoly, moveVol, dropVol, set, setVol, setVolPoly } = useStore.getState();
  const editId = useStore(s => s.editVol);
  const setTool = (t: typeof tool) => set({ planTool: t });
  const { fieldInfo, lay, rs } = useSim();
  const foto = useStore(s => s.project.plano?.foto), fotoData = useFoto(foto?.key), selModule = useStore(s => s.selModule), fields = useStore(s => s.project.fields);
  const grupos = useStore(s => s.project.plano?.grupos) ?? SIN_GRUPOS;
  const box = useRef<HTMLDivElement>(null), largoRef = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [view, setView] = useState({ cx: 0, cy: 0, s: 22 }); // centro (m) y escala (px/m)
  const [pts, setPts] = useState<P[]>([]);           // puntos ya fijados
  const [hover, setHover] = useState<{ p: P; corner: boolean } | null>(null);
  const [med, setMed] = useState({ l: '', a: '' });   // largo y ángulo escritos del lado en curso
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean; id: number; vol?: { id: string; w0: P; o0: P }; vert?: number; mid?: number; lado?: { id: string; i: number } } | null>(null);
  // al cambiar un lado: estirar la figura (sigue con su forma) o mover los vértices siguientes
  const [modoLado, setModoLadoS] = useState<ModoLado>(() => (localStorage.getItem(MODO_KEY) === 'siguientes' ? 'siguientes' : 'estirar'));
  const setModoLado = (m: ModoLado) => { setModoLadoS(m); try { localStorage.setItem(MODO_KEY, m); } catch { /* sin almacenamiento */ } };
  // medida escrita sobre el plano, en el lado mismo (como la entrada dinámica de AutoCAD): Tab pasa del largo al ángulo
  const [enLado, setEnLado] = useState<{ id: string; i: number; l: string; a: string; campo: 'l' | 'a' } | null>(null);
  const ladoLRef = useRef<HTMLInputElement>(null), ladoARef = useRef<HTMLInputElement>(null), sinAplicar = useRef(false);

  useEffect(() => {
    const ro = new ResizeObserver(e => setSize({ w: e[0].contentRect.width, h: e[0].contentRect.height }));
    if (box.current) ro.observe(box.current); return () => ro.disconnect();
  }, []);
  useEffect(() => { if (!vs.length && tool === 'sel') set({ planTool: 'rect' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPts([]); if (tool !== 'sel') set({ editVol: null }); }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setMed({ l: '', a: '' }); }, [tool, pts.length]);

  const toS = (p: P): P => [size.w / 2 + (p[0] - view.cx) * view.s, size.h / 2 - (p[1] - view.cy) * view.s];
  const toW = (sx: number, sy: number): P => [view.cx + (sx - size.w / 2) / view.s, view.cy - (sy - size.h / 2) / view.s];

  // ---------- volumen cuyas medidas se editan (doble clic) ----------
  const edV = vs.find(v => v.id === editId), edFig = edV?.poly ? edV : undefined;
  const edPts: P[] = edFig ? volOutline(edFig) : [];
  const mids: P[] = edPts.map((p, i) => { const q = edPts[(i + 1) % edPts.length]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; });
  const porLados = (v: Volume) => !!v.poly && v.techo === 'cuatro_aguas' && figuraConvexa(v);
  const lados = (n: number): LadoTecho[] => Array.from({ length: n }, (_, i) => ({ ...edFig?.lados?.[i] }));
  const fijar = (ps: P[], ls?: LadoTecho[]) => { if (edFig) setVolPoly(edFig.id, ps, ls); };
  /** Contorno de una figura con el lado i cambiado (largo y/o rumbo) y cuánto gira, según el modo. */
  const nuevoContorno = (v: Volume, i: number, L?: number, A?: number): { ps: P[]; giro: number } => {
    const ps = volOutline(v);
    if (modoLado === 'siguientes' && i < ps.length - 1) return { ps: cambiarLado(ps, i, L, A), giro: 0 };
    return { ps: estirarLado(ps, i, L, A), giro: A != null ? giroDeLado(ps, i, A) : 0 };
  };
  /** Aplica un largo y/o un rumbo al lado i de un volumen (figura: según el modo; cuerpo: ancho o fondo y giro). */
  const aplicarLado = (v: Volume, i: number, L?: number, A?: number) => {
    if (L == null && A == null) return;
    if (v.poly) { const r = nuevoContorno(v, i, L, A); setVolPoly(v.id, r.ps, undefined, r.giro); return; }
    const cs = volOutline(v), d = sub(cs[i + 1], cs[i]);
    setVol(v.id, { ...(L != null ? (i === 0 ? { ancho: L } : { fondo: L }) : {}), ...(A != null ? { rot: (((v.rot + A - rumbo(d)) % 360) + 360) % 360 } : {}) });
  };
  /** Lados con medida en el plano: todos en una figura; frente y fondo en un cuerpo. */
  const ladosDe = (v: Volume) => { const cs = volOutline(v), c = v.poly ? centroid(cs) : [v.x, v.y] as P; return (v.poly ? cs : cs.slice(0, 2)).map((a, i) => ({ i, a, b: cs[(i + 1) % cs.length], c })); };
  const abrirLado = (v: Volume, i: number) => {
    const cs = volOutline(v), d = sub(cs[(i + 1) % cs.length], cs[i]);
    set({ sel: { kind: 'vol', id: v.id }, editVol: v.id });
    sinAplicar.current = false;
    setEnLado({ id: v.id, i, l: len(d).toFixed(2), a: rumbo(d).toFixed(1), campo: 'l' });
  };
  /** Valores escritos en el lado que difieren de los actuales (null si no hay o no son válidos). */
  const escritoLado = () => {
    const v = enLado && vs.find(x => x.id === enLado.id); if (!v || !enLado) return null;
    const cs = volOutline(v), d = sub(cs[(enLado.i + 1) % cs.length], cs[enLado.i]), L = leer(enLado.l), A = leer(enLado.a);
    const Lok = L != null && L >= 0.05 && Math.abs(L - len(d)) > 0.004 ? L : undefined, Aok = A != null && difAng(A, rumbo(d)) > 0.04 ? A : undefined;
    return { v, i: enLado.i, L: Lok, A: Aok };
  };
  const confirmarLado = () => { const e = escritoLado(); sinAplicar.current = true; setEnLado(null); if (e) aplicarLado(e.v, e.i, e.L, e.A); };
  useEffect(() => { if (enLado && enLado.id !== editId) setEnLado(null); }, [editId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const r = enLado?.campo === 'a' ? ladoARef.current : ladoLRef.current; r?.focus(); r?.select(); }, [enLado?.id, enLado?.i, enLado?.campo]);
  // al agregar o quitar un vértice, el techo de cada lado sigue con su lado
  const insertar = (i: number) => { const ls = lados(edPts.length); fijar([...edPts.slice(0, i + 1), mids[i], ...edPts.slice(i + 1)], edFig?.lados ? [...ls.slice(0, i + 1), { ...ls[i] }, ...ls.slice(i + 1)] : undefined); };
  const quitar = (i: number) => { if (edPts.length <= 3) return; const k = (i + 1) % edPts.length; fijar(edPts.filter((_, j) => j !== k), edFig?.lados ? lados(edPts.length).filter((_, j) => j !== k) : undefined); };
  const setLado = (i: number, l: LadoTecho) => { if (!edFig) return; const ls = lados(edPts.length); ls[i] = { ...ls[i], ...l }; setVol(edFig.id, { lados: ls }); };
  const cerca = (p: P, sx: number, sy: number) => { const s = toS(p); return Math.hypot(s[0] - sx, s[1] - sy) < 9; };

  /** Esquinas en planta de cada módulo (para dibujarlos). */
  const mods = useMemo(() => lay.modules.map(m => {
    const t = lay.tables[m.table], q = (a: number, b: number): P => [t.P[0] + t.u[0] * a + t.v[0] * b, -(t.P[2] + t.u[2] * a + t.v[2] * b)];
    return [q(m.a0, m.b0), q(m.a0 + m.mw, m.b0), q(m.a0 + m.mw, m.b0 + m.ml), q(m.a0, m.b0 + m.ml)];
  }), [lay]);

  /** Encuadra todos los volúmenes (o el origen si no hay). */
  const fit = () => {
    const all = vs.flatMap(volOutline);
    if (!all.length) { setView({ cx: 0, cy: 0, s: 22 }); return; }
    const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const s = Math.max(4, Math.min(80, Math.min(size.w / (w + 10), size.h / (h + 10))));
    setView({ cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, s });
  };
  const fitted = useRef(false);
  useEffect(() => { if (!fitted.current && size.w > 100) { fitted.current = true; fit(); } });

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
  const rectFrom = (A: P, B: P, C: P, exacto = false) => {
    const ab = sub(B, A), L = len(ab); if (L < 0.3) return null;
    const u: P = [ab[0] / L, ab[1] / L], n: P = [u[1], -u[0]];
    let d = (C[0] - A[0]) * n[0] + (C[1] - A[1]) * n[1];
    d = exacto ? d : Math.round(d * 10) / 10; if (Math.abs(d) < 0.3) return null;
    const dir: P = [n[0] * Math.sign(d), n[1] * Math.sign(d)], D = Math.abs(d);
    const mid: P = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], c: P = [mid[0] + dir[0] * D / 2, mid[1] + dir[1] * D / 2];
    const rot = ((Math.atan2(-dir[0], -dir[1]) / D2R) % 360 + 360) % 360; // el frente mira al lado contrario del fondo
    return { x: c[0], y: c[1], rot, ancho: L, fondo: D, poly: [A, B, [B[0] + dir[0] * D, B[1] + dir[1] * D], [A[0] + dir[0] * D, A[1] + dir[1] * D]] as P[] };
  };

  // ---------- lado escrito: largo y ángulo ----------
  /** Punto desde el que sale el lado en curso (null si no se está dibujando un lado). */
  const desde: P | null = tool === 'poly' ? pts[pts.length - 1] ?? null : tool === 'rect' && pts.length === 1 ? pts[0] : null;
  const fondoRect = tool === 'rect' && pts.length === 2;
  const dHover = hover && desde ? sub(hover.p, desde) : null;
  /** Punto que dan los números escritos; lo que falte se toma del puntero. */
  const escrito = ((): P | null => {
    const L = leer(med.l), A = leer(med.a);
    if (desde) {
      if (L == null && A == null) return null;
      const l = L ?? (dHover ? len(dHover) : 0), az = A ?? (dHover ? rumbo(dHover) : 0);
      return l > 0 ? [desde[0] + Math.sin(az * D2R) * l, desde[1] + Math.cos(az * D2R) * l] : null;
    }
    if (fondoRect && L != null && L > 0) {
      // fondo perpendicular a la fachada, hacia el lado donde está el puntero
      const ab = sub(pts[1], pts[0]), n: P = [ab[1] / len(ab), -ab[0] / len(ab)];
      const lado = hover && (hover.p[0] - pts[0][0]) * n[0] + (hover.p[1] - pts[0][1]) * n[1] < 0 ? -1 : 1;
      return [pts[0][0] + n[0] * lado * L, pts[0][1] + n[1] * lado * L];
    }
    return null;
  })();
  /** Punta del dibujo en curso: lo escrito o, si no hay, el puntero. */
  const punta = escrito ?? hover?.p ?? null;

  const closePoly = () => { if (pts.length >= 3) { addVolPoly(pts); setPts([]); setTool('sel'); } };
  /** Fija un punto del dibujo en curso. */
  const poner = (p: P, exacto = false) => {
    if (tool === 'rect') {
      if (pts.length < 2) { if (pts.length === 1 && len(sub(p, pts[0])) < 0.3) return; setPts([...pts, p]); return; }
      const r = rectFrom(pts[0], pts[1], p, exacto); if (!r) return;
      addVolRect(tipo, r); setPts([]); setTool('sel');
      return;
    }
    if (tool === 'poly') {
      if (pts.length >= 3 && len(sub(p, pts[0])) < 0.02) { closePoly(); return; }
      if (pts.length && len(sub(p, pts[pts.length - 1])) < 0.2) return;
      setPts([...pts, p]);
    }
  };
  const agregarEscrito = () => { if (escrito) { poner(escrito, true); setMed({ l: '', a: '' }); largoRef.current?.focus(); } };
  const click = (sx: number, sy: number) => {
    if (tool !== 'sel') { poner(snap(sx, sy).p); return; }
    const v = topAt(vs, toW(sx, sy)); set({ sel: v ? { kind: 'vol', id: v.id } : null, ...(v?.id !== editId ? { editVol: null } : {}) });
  };

  // teclado: Esc cancela el dibujo, Retroceso borra el último punto, Enter cierra la figura; un número empieza a escribir el lado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input,select,textarea')) return;
      if (e.key === 'Escape') { if (pts.length) setPts([]); else if (editId) set({ editVol: null }); else setTool('sel'); }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Backspace' && pts.length) { e.preventDefault(); setPts(pts.slice(0, -1)); }
      if (e.key === 'Enter' && tool === 'poly') closePoly();
      if (/^[0-9]$/.test(e.key) && (desde || fondoRect) && largoRef.current) {
        e.preventDefault(); setMed({ l: e.key, a: '' });
        const inp = largoRef.current; inp.focus(); requestAnimationFrame(() => inp.setSelectionRange(inp.value.length, inp.value.length));
      }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  });

  const rel = (e: React.PointerEvent | React.WheelEvent | React.MouseEvent) => { const r = box.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as P; };
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const [sx, sy] = rel(e), w = toW(sx, sy);
    // editando una figura: tomar un vértice lo arrastra; el + de un lado agrega un vértice
    if (tool === 'sel' && e.button === 0 && edFig) {
      const vi = edPts.findIndex(p => cerca(p, sx, sy)), mi = vi < 0 ? mids.findIndex(p => cerca(p, sx, sy)) : -1;
      if (vi >= 0 || mi >= 0) { drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false, id: e.pointerId, ...(vi >= 0 ? { vert: vi } : { mid: mi }) }; return; }
    }
    // clic en la medida de un lado del volumen elegido (o, editando, en el lado mismo): se escribe ahí
    const conLados = tool === 'sel' && e.button === 0 ? (edV ?? selV) : undefined;
    if (conLados) {
      const ls = ladosDe(conLados), sp: P = [sx, sy];
      const h = ls.find(l => { const q = dimPos(l.a, l.b, l.c); return Math.abs(q[0] - sx) < 34 && Math.abs(q[1] - sy) < 10; })
        ?? (edV ? ls.find(l => distSeg(sp, toS(l.a), toS(l.b)) < 6) : undefined);
      if (h) { drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false, id: e.pointerId, lado: { id: conLados.id, i: h.i } }; return; }
    }
    // en Mover, tomar un volumen lo arrastra (botón izquierdo); si no, se desplaza la vista
    const v = tool === 'sel' && e.button === 0 ? topAt(vs, w) : undefined;
    drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false, id: e.pointerId, vol: v ? { id: v.id, w0: w, o0: [v.x, v.y] } : undefined };
  };
  const onMove = (e: React.PointerEvent) => {
    const [sx, sy] = rel(e); setHover(snap(sx, sy));
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    if (!d.moved && d.vol) set({ sel: { kind: 'vol', id: d.vol.id } });
    d.moved = true;
    if (d.vert != null) {
      if (!edFig) return;
      // imán: esquinas de los otros volúmenes; si no, 5 cm
      const w = toW(sx, sy); let p: P = [snap5(w[0]), snap5(w[1])];
      for (const c of vs.filter(o => o.id !== edFig.id).flatMap(volOutline)) if (cerca(c, sx, sy)) { p = c; break; }
      if (len(sub(p, edPts[d.vert])) > 1e-6) fijar(edPts.map((q, k) => (k === d.vert ? p : q)));
      return;
    }
    if (d.mid != null || d.lado) return;
    if (d.vol) {
      const w = toW(sx, sy), cur = useStore.getState().project.volumes.find(v => v.id === d.vol!.id); if (!cur) return;
      const tx = snap5(d.vol.o0[0] + w[0] - d.vol.w0[0]), ty = snap5(d.vol.o0[1] + w[1] - d.vol.w0[1]);
      if (tx !== cur.x || ty !== cur.y) moveVol(cur.id, tx - cur.x, ty - cur.y);
      return;
    }
    setView(v => ({ ...v, cx: d.cx - dx / v.s, cy: d.cy + dy / v.s })); // arrastrar el fondo = desplazar la vista
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current; drag.current = null;
    if (d && (d.vert != null || d.mid != null)) { if (!d.moved && d.mid != null) insertar(d.mid); return; }
    if (d?.lado) { const v = vs.find(x => x.id === d.lado!.id); if (v && !d.moved) abrirLado(v, d.lado.i); return; }
    if (d && d.moved && d.vol) { dropVol(d.vol.id); return; }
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
  const preview = fondoRect && punta ? rectFrom(pts[0], pts[1], punta, !!escrito) : null;
  const scaleM = [1, 2, 5, 10, 20, 50].find(m => m * view.s >= 60) ?? 50;
  const nameOf = (id?: string) => vs.find(v => v.id === id)?.nombre;
  /** Cota del lado en curso: largo y rumbo. */
  const cotaLado = (a: P, b: P) => { const d = sub(b, a); return `${fmt(len(d))} · ${rumbo(d).toFixed(0)}° ${rumboCorto(rumbo(d))}`; };

  /** Centro en pantalla de la cota de un lado: va por fuera de la figura (lejos de `away`, su centro). */
  function dimPos(a: P, b: P, away?: P): P {
    const sa = toS(a), sb = toS(b), m: P = [(sa[0] + sb[0]) / 2, (sa[1] + sb[1]) / 2], d = sub(sb, sa), L = len(d) || 1;
    let nx = d[1] / L, ny = -d[0] / L;
    if (away) { const c = toS(away); if ((m[0] - c[0]) * nx + (m[1] - c[1]) * ny < 0) { nx = -nx; ny = -ny; } }
    const off = Math.abs(ny) > 0.7 ? 12 : 30;
    return [m[0] + nx * off, m[1] + ny * off];
  }
  /** Cota de un lado; `clic`: se puede hacer clic en ella para escribir la medida. */
  const dimLabel = (a: P, b: P, txt: string, away?: P, hi = true, clic = false) => {
    const q = dimPos(a, b, away);
    return <text x={q[0]} y={q[1] + 4} className={'dimtxt' + (hi ? ' hi' : '') + (clic ? ' clic' : '')} textAnchor="middle">{txt}</text>;
  };
  const centroid = (ps: P[]): P => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];

  const hint = tool === 'sel'
    ? (vs.length ? 'Arrastra un volumen para moverlo (si lo sueltas sobre otro, queda apilado) · arrastra el fondo para desplazarte · rueda para zoom' : 'Elige “Rectángulo” o “Figura” para empezar')
    : tool === 'poly'
      ? (pts.length === 0 ? 'Clic en el primer vértice de la figura' : pts.length < 3 ? 'Clic en el siguiente vértice, o escribe el largo y el ángulo del lado · Retroceso borra el último' : 'Sigue agregando vértices · clic en el primer punto, doble clic o Enter para cerrar')
      : pts.length === 0 ? 'Clic donde EMPIEZA la fachada (el frente)'
        : pts.length === 1 ? 'Clic donde TERMINA la fachada, o escribe su largo y ángulo · Esc para cancelar'
          : `Mueve hacia el fondo y haz clic, o escribe el fondo${preview ? ` · ${fmt(preview.ancho)} × ${fmt(preview.fondo)}` : ''} · Retroceso para corregir`;
  const campo = (k: 'l' | 'a', ph: string, ref?: React.Ref<HTMLInputElement>) => (
    <input ref={ref} inputMode="decimal" value={med[k]} placeholder={ph} aria-label={k === 'l' ? 'Largo en metros' : 'Ángulo en grados, 0 = Norte, 90 = Este'}
      onChange={e => setMed(m => ({ ...m, [k]: e.target.value }))}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); agregarEscrito(); } else if (e.key === 'Escape') { setMed({ l: '', a: '' }); e.currentTarget.blur(); } }} />
  );

  const sorted = [...vs].sort((a, b) => wallTop(a) - wallTop(b)); // los apilados se dibujan encima
  return (
    <div className="planed" ref={box}>
      <svg width={size.w} height={size.h} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setHover(null)} onWheel={onWheel}
        onDoubleClick={e => {
          if (tool === 'poly') { closePoly(); return; }
          if (tool !== 'sel') return;
          const [sx, sy] = rel(e), v = topAt(vs, toW(sx, sy)); if (v) set({ sel: { kind: 'vol', id: v.id }, editVol: v.id });
        }}
        style={{ cursor: tool !== 'sel' ? 'crosshair' : hover && topAt(vs, hover.p) ? 'grab' : 'default' }}>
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
              {!rect && (v.techo === 'una_agua' || v.techo === 'dos_aguas') && (() => {
                // figura: flecha hacia donde baja el frente y, en 2 aguas, la cumbrera (a media profundidad de su caja)
                const k = toS(centroid(cs)), t = toS([centroid(cs)[0] + Math.sin(r) * 1.6, centroid(cs)[1] + Math.cos(r) * 1.6]);
                const ra = toWorld(v, -v.ancho / 2, 0, 0), rb = toWorld(v, v.ancho / 2, 0, 0), sa = toS([ra[0], -ra[2]]), sb = toS([rb[0], -rb[2]]);
                return <>{v.techo === 'dos_aguas' && <line x1={sa[0]} y1={sa[1]} x2={sb[0]} y2={sb[1]} className="pridge" />}<line x1={k[0]} y1={k[1] + 16} x2={t[0]} y2={t[1] + 16} className="parrow" markerEnd="url(#pa)" /></>;
              })()}
              {on && porLados(v) && cs.map((a, i) => { const b = cs[(i + 1) % cs.length], sa = toS(a), sb = toS(b); return <line key={'l' + i} x1={sa[0]} y1={sa[1]} x2={sb[0]} y2={sb[1]} className={v.lados?.[i]?.hastial ? 'phastial' : 'palero'} />; })}
              <text x={c[0]} y={c[1] - 3} className="pname" textAnchor="middle">{v.nombre}</text>
              <text x={c[0]} y={c[1] + 11} className="psub" textAnchor="middle">{v.sobre ? `sobre ${nameOf(v.sobre)} · ` : ''}{(v.pisos * v.altoPiso).toFixed(1)} m de alto</text>
              {on && ladosDe(v).map(l => enLado?.id === v.id && enLado.i === l.i ? null
                : <g key={'d' + l.i}>{dimLabel(l.a, l.b, `${!rect && v.id === editId ? `${l.i + 1} · ` : ''}${fmt(len(sub(l.b, l.a)))}`, l.c, true, true)}</g>)}
            </g>
          );
        })}
        {mods.map((ps, i) => {
          const si = rs.stringOf[i], on = sel?.kind === 'field' && fields[lay.modules[i].field]?.id === sel.id;
          return <polygon key={lay.modules[i].key} points={poly(ps)} className={'pmod' + (on ? ' on' : '') + (i === selModule ? ' uno' : '')} style={{ fill: si >= 0 ? STRING_COLORS[si % STRING_COLORS.length] : '#5d6670' }} />;
        })}
        {fieldInfo.flatMap(fi => fi.bloqueados.map(b => <polygon key={b.key} points={poly(b.corners.map(c => [c[0], -c[2]] as P))} className="pbloq"><title>{b.motivo}</title></polygon>))}
        {/* contorno de cada campo; las filas de un plano importado no se separan: se ven por el color de su string */}
        {fieldInfo.map(fi => !grupos.some(q => q.includes(fi.id)) && Array.from({ length: fi.corners.length / 4 }, (_, k) => (
          <polygon key={fi.id + k} points={poly(fi.corners.slice(k * 4, k * 4 + 4).map(c => [c[0], -c[2]] as P))} className="pfield" />)))}
        {/* dibujo en curso */}
        {tool === 'rect' && pts.length === 1 && punta && (() => {
          const a = toS(pts[0]), b = toS(punta);
          return <><line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="pdraw" />{dimLabel(pts[0], punta, cotaLado(pts[0], punta))}</>;
        })()}
        {preview && <>
          <polygon points={poly(preview.poly)} className="pprev" />
          {dimLabel(preview.poly[0], preview.poly[1], `${fmt(preview.ancho)} · frente`, centroid(preview.poly))}
          {dimLabel(preview.poly[1], preview.poly[2], fmt(preview.fondo), centroid(preview.poly))}
        </>}
        {fondoRect && !preview && (() => { const a = toS(pts[0]), b = toS(pts[1]); return <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="pdraw" />; })()}
        {tool === 'poly' && pts.length > 0 && <>
          <polygon points={poly(punta ? [...pts, punta] : pts)} className="pprev" />
          {punta && dimLabel(pts[pts.length - 1], punta, cotaLado(pts[pts.length - 1], punta))}
        </>}
        {/* lado que se está escribiendo: la figura como quedaría */}
        {(() => {
          const e = enLado && escritoLado(); if (!e || !e.v.poly || (e.L == null && e.A == null)) return null;
          return <polygon points={poly(nuevoContorno(e.v, e.i, e.L, e.A).ps)} className="pprev" />;
        })()}
        {enLado && (() => { const v = vs.find(x => x.id === enLado.id), cs = v && volOutline(v); if (!cs) return null; const a = toS(cs[enLado.i]), b = toS(cs[(enLado.i + 1) % cs.length]); return <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="pdraw" />; })()}
        {edFig && <>
          {mids.map((p, i) => { const s = toS(p); return <g key={'m' + i} className="pmid"><circle cx={s[0]} cy={s[1]} r={7} /><text x={s[0]} y={s[1] + 3.5} textAnchor="middle">+</text><title>Agregar un vértice aquí</title></g>; })}
          {edPts.map((p, i) => { const s = toS(p); return <circle key={'v' + i} cx={s[0]} cy={s[1]} r={6} className="pvert"><title>Arrastra para mover el vértice</title></circle>; })}
        </>}
        {pts.map((p, i) => { const s = toS(p); return <circle key={i} cx={s[0]} cy={s[1]} r={i === 0 && tool === 'poly' && pts.length >= 3 ? 7 : 4} className={'ppt' + (i === 0 && tool === 'poly' && pts.length >= 3 ? ' first' : '')} />; })}
        {tool !== 'sel' && punta && (() => { const s = toS(punta), corner = !escrito && !!hover?.corner; return <circle cx={s[0]} cy={s[1]} r={corner ? 7 : 4} className={'psnap' + (corner ? ' corner' : '')} />; })()}
        <defs><marker id="pa" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#fff" /></marker></defs>
        <g transform={`translate(${size.w - 34},${70})`}><path d="M0 -18 L7 6 L0 1 L-7 6 Z" className="pnorth" /><text y={20} textAnchor="middle" className="pname">N</text></g>
        <g transform={`translate(16,${size.h - 46})`}><line x1={0} y1={0} x2={scaleM * view.s} y2={0} className="pscale" /><line x1={0} y1={-4} x2={0} y2={4} className="pscale" /><line x1={scaleM * view.s} y1={-4} x2={scaleM * view.s} y2={4} className="pscale" /><text x={scaleM * view.s / 2} y={-6} textAnchor="middle" className="psub">{scaleM} m</text></g>
      </svg>
      {enLado && (() => {
        const v = vs.find(x => x.id === enLado.id); if (!v) return null;
        const l = ladosDe(v)[enLado.i]; if (!l) return null;
        const q = dimPos(l.a, l.b, l.c);
        const tecla = (e: React.KeyboardEvent) => {
          if (e.key === 'Tab') { e.preventDefault(); setEnLado(s => s && { ...s, campo: s.campo === 'l' ? 'a' : 'l' }); }
          else if (e.key === 'Enter') { e.preventDefault(); confirmarLado(); }
          else if (e.key === 'Escape') { e.preventDefault(); sinAplicar.current = true; setEnLado(null); }
        };
        return <div className="plado" style={{ left: q[0], top: q[1] }} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
          onBlur={e => { if (e.currentTarget.contains(e.relatedTarget as Node | null)) return; if (sinAplicar.current) { sinAplicar.current = false; return; } confirmarLado(); }}>
          <label className={enLado.campo === 'l' ? 'on' : ''}><input ref={ladoLRef} inputMode="decimal" aria-label="Largo del lado en metros" value={enLado.l}
            onFocus={e => { if (enLado.campo !== 'l') setEnLado(s => s && { ...s, campo: 'l' }); e.currentTarget.select(); }}
            onChange={e => setEnLado(s => s && { ...s, l: e.target.value })} onKeyDown={tecla} />m</label>
          <label className={enLado.campo === 'a' ? 'on' : ''}><input ref={ladoARef} inputMode="decimal" aria-label="Ángulo del lado en grados, 0 = Norte, 90 = Este" value={enLado.a}
            onFocus={e => { if (enLado.campo !== 'a') setEnLado(s => s && { ...s, campo: 'a' }); e.currentTarget.select(); }}
            onChange={e => setEnLado(s => s && { ...s, a: e.target.value })} onKeyDown={tecla} />°</label>
          <span>Tab: {enLado.campo === 'l' ? 'ángulo' : 'largo'} · Enter aplica · Esc cancela</span>
        </div>;
      })()}
      <div className="ptools">
        <div className="seg">
          <button className={tool === 'sel' ? 'on' : ''} onClick={() => setTool('sel')} title="Elegir y arrastrar volúmenes">✥ Mover</button>
          <button className={tool === 'rect' ? 'on' : ''} onClick={() => setTool('rect')} title="Dibujar un cuerpo rectangular">▭ Rectángulo</button>
          <button className={tool === 'poly' ? 'on' : ''} onClick={() => setTool('poly')} title="Dibujar una planta con cualquier forma y extruirla">⬠ Figura</button>
        </div>
        {tool === 'rect' && <div className="seg">
          <button className={tipo === 'casa' ? 'on' : ''} onClick={() => set({ planTipo: 'casa' })} title="Con techo a elegir">Cuerpo</button>
          <button className={tipo === 'bloque' ? 'on' : ''} onClick={() => set({ planTipo: 'bloque' })} title="Caja simple, techo plano">Bloque</button>
        </div>}
        <span className="sp" />
        {foto && fotoData && <label className="fotoctl" title="Foto aérea del plano"><input type="checkbox" checked={foto.visible} onChange={e => useStore.getState().setFoto({ visible: e.target.checked })} />Foto<input type="range" aria-label="Opacidad de la foto" min={0.1} max={1} step={0.05} value={foto.opacidad} onChange={e => useStore.getState().setFoto({ opacidad: +e.target.value })} /></label>}
        <button onClick={fit} title="Encuadrar todo">Encuadrar</button>
        <button onClick={() => zoom(1 / 1.25)} title="Alejar">−</button>
        <button onClick={() => zoom(1.25)} title="Acercar">+</button>
        <button className="pri" onClick={() => set({ casaView: '3d' })} title="Ver solo el 3D, en grande">Ampliar 3D</button>
      </div>
      {(desde || fondoRect) && <div className="pmed">
        <label>{fondoRect ? 'Fondo' : 'Largo'}{campo('l', fondoRect ? (preview ? preview.fondo.toFixed(2) : '') : dHover ? len(dHover).toFixed(2) : '', largoRef)}m</label>
        {!fondoRect && <label>Ángulo{campo('a', dHover ? rumbo(dHover).toFixed(0) : '')}°</label>}
        <button className="pri" disabled={!escrito} onClick={agregarEscrito} title="Agrega el lado escrito (Enter)">{fondoRect ? 'Crear' : 'Agregar'}</button>
        {tool === 'poly' && pts.length >= 3 && <button onClick={closePoly} title="Cierra la figura con un lado hasta el primer punto">Cerrar figura</button>}
        {!fondoRect && <span>0° = Norte · 90° = Este · 180° = Sur · 270° = Oeste</span>}
      </div>}
      {edV ? <div className="pedit" onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
        <div className="pedtit"><b>Medidas · {edV.nombre}</b><button className="pri" onClick={() => set({ editVol: null })} title="Terminar (Esc)">Listo</button></div>
        {edFig ? <>
          <div className="pedrow"><span>Al cambiar un lado</span><div className="seg">
            <button className={modoLado === 'estirar' ? 'on' : ''} onClick={() => setModoLado('estirar')} title="La figura se estira en la dirección del lado y conserva su forma (un rectángulo sigue siendo rectángulo); cambiar el ángulo gira la figura entera">Estirar figura</button>
            <button className={modoLado === 'siguientes' ? 'on' : ''} onClick={() => setModoLado('siguientes')} title="Se mueven el vértice final del lado y los siguientes; el último lado cierra la figura">Mover siguientes</button>
          </div></div>
          <table><thead><tr><th>Lado</th><th>Largo (m)</th><th>Ángulo (°)</th>{porLados(edFig) && <><th>Techo</th><th>Pend. (°)</th></>}<th /></tr></thead><tbody>
            {edPts.map((p, i) => {
              const q = edPts[(i + 1) % edPts.length], d = sub(q, p), ult = i === edPts.length - 1 && modoLado === 'siguientes', l = lados(edPts.length)[i];
              return <tr key={i}><td>{i + 1}</td>
                <td>{ult ? <span title="El último lado cierra la figura">{len(d).toFixed(2)}</span> : <Medida v={len(d)} onSet={x => aplicarLado(edFig, i, x)} />}</td>
                <td>{ult ? `${rumbo(d).toFixed(0)} ${rumboCorto(rumbo(d))}` : <Medida v={rumbo(d)} dec={1} min={-360} titulo="Rumbo: 0 = Norte, 90 = Este" onSet={x => aplicarLado(edFig, i, undefined, x)} />}</td>
                {porLados(edFig) && <><td><select value={l.hastial ? 'h' : 'a'} onChange={e => setLado(i, { hastial: e.target.value === 'h' })}><option value="a">Alero</option><option value="h">Hastial</option></select></td>
                  <td>{l.hastial ? '—' : <Medida v={l.pendiente ?? edFig.pendiente} dec={0} min={1} ancho={42} onSet={x => setLado(i, { pendiente: Math.min(75, Math.round(x)) })} />}</td></>}
                <td className="acc"><button title="Agregar un vértice en la mitad de este lado" onClick={() => insertar(i)}>+</button>{edPts.length > 3 && <button title="Quitar este lado (une sus vértices)" onClick={() => quitar(i)}>✕</button>}</td></tr>;
            })}
          </tbody></table>
          <div className="pedrow"><label>Alto de muros<Medida v={edFig.pisos * edFig.altoPiso} min={0.1} onSet={x => setVol(edFig.id, { pisos: 1, altoPiso: x })} />m</label></div>
          <p>{modoLado === 'estirar' ? 'Estirar: la figura se alarga en la dirección del lado y conserva su forma; cambiar el ángulo la gira entera.' : 'Mover siguientes: cambiar un lado mueve los que vienen después; el último cierra la figura.'}
            {' '}En el plano, haz clic en la medida de un lado (o en el lado) para escribirla ahí: Tab pasa al ángulo, Enter aplica. Arrastra los vértices o usa el + de un lado para agregar uno.
            {porLados(edFig) ? ' Alero: el faldón baja hacia ese lado, con su pendiente. Hastial: ese lado no tiene faldón y el muro sube hasta el techo.' : ''}</p>
        </> : <>
          <div className="pedrow">
            <label>Ancho<Medida v={edV.ancho} onSet={x => setVol(edV.id, { ancho: x })} />m</label>
            <label>Fondo<Medida v={edV.fondo} onSet={x => setVol(edV.id, { fondo: x })} />m</label>
            <label>Alto de muros<Medida v={edV.pisos * edV.altoPiso} min={0.1} onSet={x => setVol(edV.id, isSimple(edV.tipo) ? { pisos: 1, altoPiso: x } : { altoPiso: x / edV.pisos })} />m</label>
          </div>
          <p>También puedes hacer clic en la medida del frente o del fondo en el plano y escribirla ahí (Tab pasa al ángulo).</p>
          <button onClick={() => useStore.getState().aFigura(edV.id)}>Editar lados y vértices</button>
          <p>Pasa el volumen a figura: puedes mover sus esquinas, agregar vértices y elegir el techo de cada lado (se pierde el alero).</p>
        </>}
      </div>
        : selV && tool === 'sel' ? <div className="pselbar" onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
          <b>{selV.nombre}</b>
          <button onClick={() => set({ editVol: selV.id })} title="También con doble clic en el volumen">✎ Medidas</button>
          {techos(selV).length > 1 && <label>Techo<select value={selV.techo} onChange={e => setVol(selV.id, { techo: e.target.value as RoofType })}>
            {techos(selV).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>}
          {!selV.poly && !isSimple(selV.tipo) && <button onClick={() => setVol(selV.id, { pisos: selV.pisos + 1 })} title="Un piso más de alto">+ Piso</button>}
          <button onClick={() => useStore.getState().addVolSobre(selV.id)} title="Un cuerpo apilado sobre este: segundo piso más chico, mansarda…">+ Cuerpo encima</button>
          <button onClick={() => useStore.getState().addField('techo', selV.id)}>+ Paneles en este techo</button>
          <button onClick={() => useStore.getState().addObs('chimenea')} title="Chimenea o ducto sobre este techo">+ Ducto</button>
          <button onClick={() => useStore.getState().dupVol(selV.id)}>Duplicar</button>
          <button onClick={() => useStore.getState().removeVol(selV.id)}>Eliminar</button>
        </div>
          : hint && <div className="phint">{hint}</div>}
      {!vs.length && tool === 'rect' && pts.length === 0 && <div className="pempty">
        <b>Dibuja la casa</b>
        <span>1. Clic en una esquina del frente · 2. Clic en la otra esquina · 3. Clic hacia el fondo.</span>
        <span>Con «Figura» dibujas cualquier planta (L, U…) y le das altura. Cada lado también se puede escribir: largo y ángulo.</span>
        <span>Los cuerpos se apilan arrastrando uno sobre otro.</span>
      </div>}
    </div>
  );
}
