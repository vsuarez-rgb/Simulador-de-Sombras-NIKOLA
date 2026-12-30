import { Html, Line, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Box, Module, Prim, Table } from '../engine/engine';
import { blockRoofHeight, cablePoints, distanceToHouse, fieldVolume, obstaclePrims, surfaceHeight, volumePrims, wallTop, type Obstacle, type Volume } from '../engine/project';
import { DESIGN_STEPS, panelTargetOf, useStore, type Sel, type Tab } from '../store';

/**
 * Selecciona solo lo que pertenece al paso actual: tocar la casa en Lugar, Sombras o Paneles no la
 * selecciona ni salta de paso. En Simular/Eléctrico un clic en un módulo solo marca ese módulo.
 */
function pick(sel: Sel, tab: Tab, extra: { selModule?: number } = {}) {
  const st = useStore.getState();
  if (st.tab === tab) st.set({ sel, tab, ...extra });
  else if (extra.selModule !== undefined && !DESIGN_STEPS.includes(st.tab)) st.set(extra);
}

// ---------- arrastre (campos en Paneles, objetos en Sombras) ----------
type DragTarget = { kind: 'field'; id: string } | { kind: 'obs'; id: string } | { kind: 'vol'; id: string };
const TAB_OF = { field: 'paneles', obs: 'objetos', vol: 'casa' } as const;
const snap5 = (v: number) => Math.round(v * 20) / 20; // 0,05 m

/**
 * Arrastre con mouse o dedo: el puntero se proyecta sobre un plano horizontal a la altura del punto
 * tomado y se mueve el objeto en planta (snap 0,05 m). Solo funciona en el paso del objeto; bajo 4 px
 * de movimiento es un clic. Un campo se mueve libremente: dentro de un techo no pasa sus bordes, pero
 * si el puntero sale a otro techo queda montado en ese, y si sale de todo techo pasa al suelo.
 */
function useDrag() {
  const camera = useThree(s => s.camera), gl = useThree(s => s.gl);
  const controls = useThree(s => s.controls) as unknown as { enabled: boolean } | null;
  const start = useCallback((t: DragTarget) => (e: ThreeEvent<PointerEvent>) => {
    const st = useStore.getState();
    if (st.tab !== TAB_OF[t.kind] || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (t.kind === 'field' && st.panelTool === 'modulos') return;
    const o = t.kind === 'field' ? st.project.fields.find(x => x.id === t.id) : t.kind === 'vol' ? st.project.volumes.find(x => x.id === t.id) : st.project.obstacles.find(x => x.id === t.id);
    if (!o) return;
    e.stopPropagation();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -e.point.y);
    const rc = new THREE.Raycaster(), ndc = new THREE.Vector2(), hit = new THREE.Vector3();
    const toPlane = (cx: number, cy: number): [number, number] | null => {
      const r = gl.domElement.getBoundingClientRect();
      ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      rc.setFromCamera(ndc, camera);
      return rc.ray.intersectPlane(plane, hit) ? [hit.x, -hit.z] : null;
    };
    const h0 = toPlane(e.clientX, e.clientY); if (!h0) return;
    const off = [o.x - h0[0], o.y - h0[1]], id = e.pointerId, sx = e.clientX, sy = e.clientY;
    const montaje0 = 'montaje' in o ? o.montaje : undefined;
    let dragging = false, raf = 0, pending: [number, number] | null = null;
    if (controls) controls.enabled = false;
    const apply = () => {
      raf = 0; if (!pending) return;
      const s2 = useStore.getState();
      if (t.kind === 'field') s2.dragField(t.id, pending[0], pending[1], montaje0);
      else if (t.kind === 'vol') { const v = s2.project.volumes.find(x => x.id === t.id); if (v) s2.moveVol(t.id, pending[0] - v.x, pending[1] - v.y); }
      else s2.setObs(t.id, { x: pending[0], y: pending[1] });
      pending = null;
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (!dragging) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        dragging = true; useStore.getState().set({ sel: t }); gl.domElement.style.cursor = 'grabbing';
      }
      const p = toPlane(ev.clientX, ev.clientY); if (!p) return;
      pending = [snap5(p[0] + off[0]), snap5(p[1] + off[1])];
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (raf) { cancelAnimationFrame(raf); apply(); }
      if (controls) controls.enabled = true;
      gl.domElement.style.cursor = '';
      if (dragging && t.kind === 'field') useStore.getState().dropField(t.id);
      if (dragging && t.kind === 'vol') useStore.getState().dropVol(t.id);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  }, [camera, gl, controls]);
  // cursor "mano" sobre lo que se puede arrastrar en el paso actual
  const hover = useCallback((kind: DragTarget['kind']) => ({
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      const st = useStore.getState();
      if (st.tab === TAB_OF[kind] && !(kind === 'field' && st.panelTool === 'modulos')) { e.stopPropagation(); gl.domElement.style.cursor = 'grab'; }
    },
    onPointerOut: () => { if (gl.domElement.style.cursor === 'grab') gl.domElement.style.cursor = ''; },
  }), [gl]);
  return { start, hover };
}
import { useFoto } from '../plano/fondo';
import { parseFecha, useSim } from '../sim/useSim';
import { drawModule, drawModuleElec, pct, PX } from '../sim/viz';
import { moduleImpact } from '../engine/sim';
import { sunVector } from '../engine/engine';
import { refDays, sunArc, sunHours } from '../sim/sunpath';

const D2R = Math.PI / 180;
/** Centro y tamaño en planta del conjunto de volúmenes (para cámara y bóveda solar). */
function volumesBox(vs: Volume[]): { cx: number; cy: number; span: number } {
  if (!vs.length) return { cx: 0, cy: 0, span: 12 };
  const r = (v: Volume) => Math.hypot(v.ancho, v.fondo) / 2;
  const x0 = Math.min(...vs.map(v => v.x - r(v))), x1 = Math.max(...vs.map(v => v.x + r(v)));
  const y0 = Math.min(...vs.map(v => v.y - r(v))), y1 = Math.max(...vs.map(v => v.y + r(v)));
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, span: Math.max(x1 - x0, y1 - y0) * 0.85 };
}

const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);
export type CamKind = '3d' | 'top' | 'sun' | 'paneles';
export const camBus: { fn: (k: CamKind) => void } = { fn: () => { } };

// ---------- primitivas ----------
const MAT = {
  muros: new THREE.MeshStandardMaterial({ color: '#e6e1d6', roughness: 0.95 }),
  techo: new THREE.MeshStandardMaterial({ color: '#8f5a46', roughness: 0.8, side: THREE.DoubleSide }),
  /** modelos importados: el sentido de sus caras no se conoce */
  murosModelo: new THREE.MeshStandardMaterial({ color: '#e6e1d6', roughness: 0.95, side: THREE.DoubleSide }),
  otro: new THREE.MeshStandardMaterial({ color: '#5b5450', roughness: 0.9, side: THREE.DoubleSide }),
  techoPlano: new THREE.MeshStandardMaterial({ color: '#b9bec2', roughness: 0.9 }),
  parapeto: new THREE.MeshStandardMaterial({ color: '#cfc9bd', roughness: 0.9 }),
  edificio: new THREE.MeshStandardMaterial({ color: '#b3b8bd', roughness: 0.9 }),
  muro: new THREE.MeshStandardMaterial({ color: '#9ea6ad', roughness: 0.9 }),
  ladera: new THREE.MeshStandardMaterial({ color: '#8a9a6b', roughness: 1, side: THREE.DoubleSide }),
  chimenea: new THREE.MeshStandardMaterial({ color: '#7a6a62', roughness: 0.9 }),
  tronco: new THREE.MeshStandardMaterial({ color: '#6b4f35', roughness: 1 }),
  copa: new THREE.MeshStandardMaterial({ color: '#4f7a46', roughness: 1 }),
  metal: new THREE.MeshStandardMaterial({ color: '#9aa4ab', metalness: 0.4, roughness: 0.6 }),
};
const SEL_EMISSIVE = new THREE.Color('#FAB704');

type ClickFn = (e: ThreeEvent<MouseEvent>) => void;

type MeshEv = { onPointerDown?: (e: ThreeEvent<PointerEvent>) => void; onPointerOver?: (e: ThreeEvent<PointerEvent>) => void; onPointerOut?: () => void };
function PrimMesh({ p, selected, onClick, ev }: { p: Prim; selected?: boolean; onClick?: ClickFn; ev?: MeshEv }) {
  // copa que deja pasar luz: más transparente mientras más pase en el mes elegido
  const trans = p.type === 'sph' ? p.trans : undefined, luz = useStore(s => (trans ? trans[parseFecha(s.fecha).m - 1] : 0));
  const mat = useMemo(() => {
    const base = (MAT as Record<string, THREE.MeshStandardMaterial>)[p.kind] ?? MAT.edificio;
    if (!selected && !luz) return base;
    const m = base.clone(); if (selected) { m.emissive = SEL_EMISSIVE; m.emissiveIntensity = 0.25; }
    if (luz) { m.transparent = true; m.opacity = 1 - 0.8 * luz; m.depthWrite = false; }
    return m;
  }, [p.kind, selected, luz]);
  if (p.type === 'box') return (
    <mesh position={p.c} rotation={[0, -(p as Box).rot * Math.PI / 180, 0]} castShadow receiveShadow material={mat} onClick={onClick} {...ev}>
      <boxGeometry args={[p.h[0] * 2, p.h[1] * 2, p.h[2] * 2]} />
    </mesh>);
  if (p.type === 'sph') return <mesh position={p.c} castShadow receiveShadow material={mat} onClick={onClick} {...ev}><sphereGeometry args={[p.r, 24, 16]} /></mesh>;
  if (p.type === 'cyl') return (
    <mesh position={[p.c[0], (p.y0 + p.y1) / 2, p.c[1]]} castShadow material={mat} onClick={onClick} {...ev}>
      <cylinderGeometry args={[p.r, p.r, p.y1 - p.y0, 14]} />
    </mesh>);
  return null;
}

function TriMesh({ tris, material, onClick, ev }: { tris: Prim[]; material: THREE.Material; onClick?: ClickFn; ev?: MeshEv }) {
  const geo = useMemo(() => {
    const pos: number[] = [];
    for (const t of tris) if (t.type === 'tri') {
      const b = [t.a[0] + t.e1[0], t.a[1] + t.e1[1], t.a[2] + t.e1[2]], c = [t.a[0] + t.e2[0], t.a[1] + t.e2[1], t.a[2] + t.e2[2]];
      pos.push(...t.a, ...b, ...c);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
  }, [tris]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo} material={material} castShadow receiveShadow onClick={onClick} {...ev} />;
}

function LaderaMesh({ ob, selected, onClick, ev }: { ob: Obstacle; selected: boolean; onClick: ClickFn; ev: MeshEv }) {
  const p = useStore(s => s.project), tris = useMemo(() => obstaclePrims(p, ob), [ob]); // eslint-disable-line react-hooks/exhaustive-deps
  const mat = useMemo(() => { if (!selected) return MAT.ladera; const m = MAT.ladera.clone(); m.emissive = SEL_EMISSIVE; m.emissiveIntensity = 0.2; return m; }, [selected]);
  return <TriMesh tris={tris} material={mat} onClick={onClick} ev={ev} />;
}

// ---------- volúmenes (casa, ampliaciones, quincho…) ----------
function VolumeMesh({ v, others }: { v: Volume; others: Volume[] }) {
  const selected = useStore(s => (s.tab === 'casa' && s.sel?.kind === 'vol' && s.sel.id === v.id) || (s.tab === 'paneles' && s.panelTool === 'mover' && panelTargetOf(s.project.volumes, s.panelTarget) === v.id)), drag = useDrag();
  const ev = { onPointerDown: drag.start({ kind: 'vol', id: v.id }), ...drag.hover('vol') };
  const prims = useMemo(() => volumePrims(v, others), [v, others]);
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const st = useStore.getState();
    // en Paneles, un clic en un cuerpo lo elige como destino del próximo campo
    if (st.tab === 'paneles') { if (e.delta < 5) st.set({ panelTarget: v.id, groundPoint: null }); return; }
    pick({ kind: 'vol', id: v.id }, 'casa');
  };
  const roofMat = useMemo(() => {
    const m = MAT.techo.clone(); if (selected) { m.emissive = SEL_EMISSIVE; m.emissiveIntensity = 0.2; } return m;
  }, [selected]);
  const wallTris = prims.filter(p => p.type === 'tri' && p.kind === 'muros'), roofTris = prims.filter(p => p.type === 'tri' && p.kind === 'techo');
  const otroTris = prims.filter(p => p.type === 'tri' && p.kind === 'otro');
  const slabTris = prims.filter(p => p.type === 'tri' && p.kind === 'losa');
  const slabMat = useMemo(() => { const m = MAT.techoPlano.clone(); m.side = THREE.DoubleSide; if (selected) { m.emissive = SEL_EMISSIVE; m.emissiveIntensity = 0.2; } return m; }, [selected]);
  const wallMat = useMemo(() => { if (!selected) return MAT.muros; const m = MAT.muros.clone(); m.side = THREE.DoubleSide; m.emissive = SEL_EMISSIVE; m.emissiveIntensity = 0.12; return m; }, [selected]);
  return (
    <group>
      {prims.filter(p => p.type === 'box').map((p, i) => <PrimMesh key={i} p={p} selected={selected} onClick={click} ev={ev} />)}
      {roofTris.length > 0 && <TriMesh tris={roofTris} material={roofMat} onClick={click} ev={ev} />}
      {wallTris.length > 0 && <TriMesh tris={wallTris} material={v.malla && !selected ? MAT.murosModelo : v.poly ? wallMat : MAT.muros} onClick={click} ev={ev} />}
      {otroTris.length > 0 && <TriMesh tris={otroTris} material={MAT.otro} onClick={click} ev={ev} />}
      {slabTris.length > 0 && <TriMesh tris={slabTris} material={slabMat} onClick={click} ev={ev} />}
      {/* losa del techo plano: se gira igual que la caja de muros (−rot en Y) */}
      {v.techo === 'plano' && !v.poly && prims.filter((p): p is Box => p.type === 'box' && p.kind === 'muros').map((b, i) => (
        <group key={i} position={[b.c[0], b.c[1] + b.h[1] + 0.01, b.c[2]]} rotation={[0, -b.rot * Math.PI / 180, 0]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow material={selected ? roofMat : MAT.techoPlano} onClick={click} {...ev}><planeGeometry args={[b.h[0] * 2, b.h[2] * 2]} /></mesh>
        </group>
      ))}
    </group>
  );
}
function Volumes() {
  const vs = useStore(s => s.project.volumes), showLabels = useStore(s => s.showLabels), tab = useStore(s => s.tab);
  return (
    <group>
      {vs.map(v => <VolumeMesh key={v.id} v={v} others={vs.filter(o => o.id !== v.id)} />)}
      {/* nombres de los volúmenes en el paso de diseño, si hay más de uno */}
      {showLabels && tab === 'casa' && vs.length > 1 && vs.map(v => (
        <Html key={v.id} position={[v.x, wallTop(v) + (v.techo === 'plano' ? 0.8 : 2.2), -v.y]} center style={{ pointerEvents: 'none' }} zIndexRange={[8, 0]}>
          <div className="lab vol">{v.nombre}</div>
        </Html>
      ))}
    </group>
  );
}

// ---------- módulos ----------
function ModuleMesh({ m, t, idx }: { m: Module; t: Table; idx: number }) {
  const { instant, rs, lay } = useSim(), nMods = lay.modules.length;
  const colorBy = useStore(s => s.colorBy);
  const elecView = useStore(s => s.tab === 'electrico'), clickElec = useStore(s => s.clickModuleElec);
  const sIdx = rs.stringOf[idx], isOpt = rs.optimized.includes(idx), isEx = rs.excluded.includes(idx);
  const mode = useStore(s => s.mode), day = useStore(s => s.day), yearRes = useStore(s => s.yearRes);
  const selModule = useStore(s => s.selModule), set = useStore(s => s.set), showLabels = useStore(s => s.showLabels), fields = useStore(s => s.project.fields);
  const fieldId = fields[m.field]?.id, drag = useDrag();
  const { cv, tex, geo, center } = useMemo(() => {
    const cv = document.createElement('canvas'); cv.width = m.nu * PX; cv.height = m.nv * PX;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const center = v3(t.P).addScaledVector(v3(t.u), m.a0 + m.mw / 2).addScaledVector(v3(t.v), m.b0 + m.ml / 2).addScaledVector(v3(t.n), 0.003);
    const geo = new THREE.PlaneGeometry(m.mw, m.ml);
    // (u, v, n) es una base con u×v = −n: se aplica a la geometría, no como rotación
    geo.applyMatrix4(new THREE.Matrix4().makeBasis(v3(t.u), v3(t.v), v3(t.n)).setPosition(center));
    return { cv, tex, geo, center };
  }, [m, t]);
  useEffect(() => () => { tex.dispose(); geo.dispose(); }, [tex, geo]);
  const R = mode === 'dia' ? day : mode === 'anio' ? yearRes : null;
  // si cambió la cantidad de módulos los resultados ya no se pueden asociar a cada módulo
  const heatMode = mode !== 'instante' && !!R && R.mods.length === nMods;
  const cells = heatMode ? R!.mods[idx]?.cell : instant?.[idx]?.cells ?? null;
  const em = heatMode ? R!.elec?.mods[idx] : undefined, imp = em && em.s >= 0 ? moduleImpact(em) : null;
  const panel = !heatMode || colorBy === 'celda' ? undefined
    : colorBy === 'panel' ? R!.mods[idx]?.perdElec
      : imp && em!.ref > 0 ? Math.max(0, (colorBy === 'propia' ? imp.propia : imp.costo) / em!.ref) : 0;
  const arrastra = !!imp?.arrastra && !elecView;
  useEffect(() => {
    if (elecView) drawModuleElec(cv, m, sIdx, isOpt, isEx, idx === selModule);
    else drawModule(cv, m, cells, heatMode, !instant && !heatMode, idx === selModule, panel);
    tex.needsUpdate = true;
  }, [cv, tex, m, cells, heatMode, instant, idx, selModule, elecView, sIdx, isOpt, isEx, panel]);
  const metric = heatMode ? R!.mods[idx]?.perdElec : instant ? instant[idx].geom : undefined;
  // En Día/Año y en la vista eléctrica el color es un dato: material sin iluminación ni tone mapping para que sea fiel a la leyenda (o a la lista de strings)
  const flat = heatMode || elecView;
  return (
    <>
      <mesh geometry={geo} castShadow onClick={e => {
        e.stopPropagation();
        if (elecView) { clickElec(m.key); set({ selModule: idx }); return; }
        const st = useStore.getState();
        if (st.tab === 'paneles' && st.panelTool === 'modulos' && fieldId) { st.toggleModulo(fieldId, m.key); st.set({ sel: { kind: 'field', id: fieldId } }); return; }
        pick({ kind: 'field', id: fieldId }, 'paneles', { selModule: idx });
      }} {...(fieldId && !elecView ? { onPointerDown: drag.start({ kind: 'field', id: fieldId }), ...drag.hover('field') } : {})}>
        {flat
          ? <meshBasicMaterial key="flat" map={tex} toneMapped={false} side={THREE.DoubleSide} />
          : <meshStandardMaterial key="lit" map={tex} roughness={0.35} metalness={0.1} side={THREE.DoubleSide} />}
      </mesh>
      {arrastra && !showLabels && (
        <Html position={center.clone().addScaledVector(v3(t.n), 0.15)} center style={{ pointerEvents: 'none' }} zIndexRange={[10, 0]}>
          <div className="lab warnlab" title="Arrastra a su string">⚠</div>
        </Html>
      )}
      {showLabels && (
        <Html position={center.clone().addScaledVector(v3(t.n), 0.15)} center style={{ pointerEvents: 'none' }} zIndexRange={[10, 0]}>
          <div className={'lab' + (idx === selModule ? ' hi' : '')}>{arrastra ? '⚠ ' : ''}{m.id}{elecView ? (isEx ? ' · excluido' : sIdx >= 0 ? ` · ${rs.strings[sIdx].name}${isOpt ? ' · OPT' : ''}` : ' · sin string') : metric !== undefined ? ` · ${pct(metric)}` : ''}</div>
        </Html>
      )}
    </>
  );
}

function Fields() {
  const { lay } = useSim();
  const sel = useStore(s => s.sel), fields = useStore(s => s.project.fields), project = useStore(s => s.project);
  const drag = useDrag();
  return (
    <group>
      {lay.tables.map(t => {
        const f = fields[t.field], selected = sel?.kind === 'field' && sel.id === f?.id;
        const basis = new THREE.Matrix4().makeBasis(v3(t.u), v3(t.n), v3(t.v));
        const q = new THREE.Quaternion().setFromRotationMatrix(basis);
        const c = v3(t.P).addScaledVector(v3(t.u), t.W / 2).addScaledVector(v3(t.v), t.L / 2).addScaledVector(v3(t.n), -0.035);
        // patas de la estructura
        const posts: JSX.Element[] = [];
        if (f && f.montaje === 'inclinada') {
          const n = Math.max(2, Math.ceil(t.W / 3) + 1), fv = fieldVolume(project, f);
          for (let i = 0; i < n; i++) for (const b of [0.15, t.L - 0.15]) {
            const top = v3(t.P).addScaledVector(v3(t.u), (t.W * i) / (n - 1)).addScaledVector(v3(t.v), b).addScaledVector(v3(t.n), -0.06);
            // en un techo las patas se apoyan en ese techo; las que quedarían en el aire no se dibujan
            const base = fv ? blockRoofHeight(fv, top.x, -top.z) : surfaceHeight(project, top.x, -top.z); if (base == null) continue;
            const h = top.y - base;
            if (h > 0.03) posts.push(<mesh key={`${i}-${b}`} position={[top.x, base + h / 2, top.z]} castShadow material={MAT.metal}><cylinderGeometry args={[h > 2 ? 0.09 : 0.035, h > 2 ? 0.09 : 0.035, h, 8]} /></mesh>);
          }
        }
        return (
          <group key={t.id}>
            <mesh position={c} quaternion={q} castShadow receiveShadow onClick={e => { e.stopPropagation(); pick({ kind: 'field', id: f.id }, 'paneles'); }}
              {...(f ? { onPointerDown: drag.start({ kind: 'field', id: f.id }), ...drag.hover('field') } : {})}>
              <boxGeometry args={[t.W + 0.04, 0.05, t.L + 0.04]} />
              <meshStandardMaterial color={selected ? '#FAB704' : '#9aa4ab'} metalness={0.4} roughness={0.6} />
            </mesh>
            {posts}
          </group>
        );
      })}
      {lay.modules.map((m, i) => <ModuleMesh key={`${m.field}-${m.id}-${m.table}`} m={m} t={lay.tables[m.table]} idx={i} />)}
      <EmptySlots />
      <BlockedSlots />
    </group>
  );
}

/** Módulos que no caben (fuera del techo, sobre la cumbrera o chocando con algo): gris, sin cálculo. */
function BlockedSlots() {
  const { fieldInfo } = useSim();
  const geos = useMemo(() => fieldInfo.flatMap(fi => fi.bloqueados.map(v => {
    const [a, b, c, d] = v.corners, pos = [a, b, c, a, c, d].flatMap(p => [p[0], p[1] + 0.01, p[2]]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return { key: v.key, g, line: [a, b, c, d, a].map(p => new THREE.Vector3(p[0], p[1] + 0.015, p[2])) };
  })), [fieldInfo]);
  useEffect(() => () => geos.forEach(x => x.g.dispose()), [geos]);
  return (
    <group>
      {geos.map(x => (
        <group key={x.key}>
          <mesh geometry={x.g} raycast={() => null}><meshBasicMaterial color="#7d858c" transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} /></mesh>
          <Line points={x.line} color="#5b636a" lineWidth={1} />
        </group>
      ))}
    </group>
  );
}

/** Lugares de módulos quitados a mano: en Paneles se ven como un contorno y un clic los vuelve a poner. */
function EmptySlots() {
  const { fieldInfo } = useSim();
  const tab = useStore(s => s.tab), tool = useStore(s => s.panelTool), fields = useStore(s => s.project.fields);
  const geos = useMemo(() => fieldInfo.flatMap(fi => fi.vacios.map(v => {
    const [a, b, c, d] = v.corners, pos = [a, b, c, a, c, d].flatMap(p => [p[0], p[1] + 0.01, p[2]]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const line = [a, b, c, d, a].map(p => new THREE.Vector3(p[0], p[1] + 0.015, p[2]));
    return { key: v.key, fieldId: fi.id, g, line };
  })), [fieldInfo]);
  useEffect(() => () => geos.forEach(x => x.g.dispose()), [geos]);
  if (tab !== 'paneles') return null;
  return (
    <group>
      {geos.map(x => fields.some(f => f.id === x.fieldId) && (
        <group key={x.key}>
          <mesh geometry={x.g} onClick={e => { if (tool !== 'modulos') return; e.stopPropagation(); useStore.getState().toggleModulo(x.fieldId, x.key); }}>
            <meshBasicMaterial color="#FAB704" transparent opacity={tool === 'modulos' ? 0.22 : 0.08} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
          <Line points={x.line} color="#FAB704" lineWidth={1.5} dashed dashSize={0.15} gapSize={0.1} />
        </group>
      ))}
    </group>
  );
}

// ---------- cables entre postes ----------
function Cables() {
  const project = useStore(s => s.project), sel = useStore(s => s.sel);
  const curves = useMemo(() => project.cables.map(c => {
    const pts = cablePoints(project, c, 24); if (!pts) return null;
    return { c, curve: new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2]))) };
  }).filter((x): x is NonNullable<typeof x> => !!x), [project]);
  return (
    <group>
      {curves.map(({ c, curve }) => {
        const on = sel?.kind === 'obs' && (sel.id === c.a || sel.id === c.b);
        return <mesh key={c.id} castShadow onClick={e => { e.stopPropagation(); pick({ kind: 'obs', id: c.a }, 'objetos'); }}>
          <tubeGeometry args={[curve, 48, Math.max(0.02, c.diam / 2), 6, false]} />
          <meshStandardMaterial color={on ? '#FAB704' : '#2b2f33'} roughness={0.7} />
        </mesh>;
      })}
    </group>
  );
}

// ---------- objetos ----------
function Obstacles() {
  const project = useStore(s => s.project), sel = useStore(s => s.sel), showDims = useStore(s => s.showDims);
  const drag = useDrag();
  return (
    <group>
      {project.obstacles.map(ob => {
        const selected = sel?.kind === 'obs' && sel.id === ob.id;
        const click = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); pick({ kind: 'obs', id: ob.id }, 'objetos'); };
        const ev = { onPointerDown: drag.start({ kind: 'obs', id: ob.id }), ...drag.hover('obs') };
        const dist = (showDims && !ob.mapa) || selected ? distanceToHouse(project, ob) : null;
        return (
          <group key={ob.id}>
            {ob.tipo === 'ladera' ? <LaderaMesh ob={ob} selected={selected} onClick={click} ev={ev} />
              : obstaclePrims(project, ob).map((p, i) => <PrimMesh key={i} p={p} selected={selected} onClick={click} ev={ev} />)}
            {dist && !dist.inside && (
              <>
                <Line points={[[dist.a[0], 0.06, -dist.a[1]], [dist.b[0], 0.06, -dist.b[1]]]} color={selected ? '#FAB704' : '#082537'} lineWidth={selected ? 2.5 : 1.5} dashed dashSize={0.3} gapSize={0.2} />
                <Html position={[(dist.a[0] + dist.b[0]) / 2, 0.3, -(dist.a[1] + dist.b[1]) / 2]} center style={{ pointerEvents: 'none' }} zIndexRange={[20, 10]}>
                  <div className={'dim' + (selected ? ' hi' : '')}>{dist.d.toFixed(2)} m</div>
                </Html>
              </>
            )}
          </group>
        );
      })}
    </group>
  );
}

// ---------- sol, cámara, escena ----------
/** Centro y radio de la bóveda celeste dibujada alrededor del proyecto. */
function useDome() {
  const vs = useStore(s => s.project.volumes), bx = volumesBox(vs);
  const c: [number, number, number] = [bx.cx, 0, -bx.cy];
  // bóveda amplia: deja espacio libre alrededor de la casa para diseñar sin que molesten los arcos
  const R = Math.min(90, Math.max(40, bx.span * 3.5));
  return { c, R };
}
type P3 = [number, number, number];
const onDome = (c: P3, R: number, el: number, az: number): P3 => { const v = sunVector(el, az); return [c[0] + v[0] * R, c[1] + v[1] * R, c[2] + v[2] * R]; };

/**
 * Trayectoria solar: arco del día elegido (con horas), arcos de referencia de solsticios y equinoccio,
 * y anillo del horizonte con los puntos cardinales. Cambia con la fecha y con la ubicación del sitio.
 */
function SunPath() {
  const fecha = useStore(s => s.fecha), site = useStore(s => s.project.site), showLabels = useStore(s => s.showLabels);
  const { c, R } = useDome();
  const { y, m, d } = parseFecha(fecha);
  const today = useMemo(() => sunArc(site, y, m, d).map(p => onDome(c, R, p.el, p.az)), [site, y, m, d, c[0], c[2], R]); // eslint-disable-line react-hooks/exhaustive-deps
  const hours = useMemo(() => sunHours(site, y, m, d), [site, y, m, d]);
  const refs = useMemo(() => refDays(site.lat).map(r => {
    const a = sunArc(site, y, r.m, r.d, 0.2);
    const top = a.reduce((b, p) => (p.el > b.el ? p : b), a[0] ?? { h: 12, el: 0, az: 0 });
    return { ...r, pts: a.map(p => onDome(c, R, p.el, p.az)), top: onDome(c, R * 1.04, top.el, top.az) };
  }), [site, y, c[0], c[2], R]); // eslint-disable-line react-hooks/exhaustive-deps
  const ring = useMemo(() => Array.from({ length: 73 }, (_, i) => [c[0] + Math.sin(i * 5 * D2R) * R, 0.04, c[2] - Math.cos(i * 5 * D2R) * R] as P3), [c[0], c[2], R]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <group>
      <Line points={ring} color="#082537" lineWidth={1} transparent opacity={0.45} />
      {(['N', 'E', 'S', 'O'] as const).map((k, i) => (
        <Html key={k} position={[c[0] + Math.sin(i * 90 * D2R) * R * 1.06, 0.2, c[2] - Math.cos(i * 90 * D2R) * R * 1.06]} center style={{ pointerEvents: 'none' }} zIndexRange={[5, 0]}>
          <div className={'lab card' + (k === 'N' ? ' n' : '')}>{k}</div>
        </Html>
      ))}
      {refs.map(r => r.pts.length > 1 && (
        <group key={r.label}>
          <Line points={r.pts} color={r.color} lineWidth={1.2} dashed dashSize={0.8} gapSize={0.5} transparent opacity={0.85} />
          {showLabels && <Html position={r.top} center style={{ pointerEvents: 'none' }} zIndexRange={[5, 0]}><div className="lab ref" style={{ borderColor: r.color }}>{r.label}</div></Html>}
        </group>
      ))}
      {today.length > 1 && <Line points={today} color="#FAB704" lineWidth={3} />}
      {hours.map(p => {
        const pos = onDome(c, R, p.el, p.az);
        return (
          <group key={p.h}>
            <mesh position={pos}><sphereGeometry args={[0.22 * R / 18, 12, 8]} /><meshBasicMaterial color="#FAB704" /></mesh>
            {showLabels && <Html position={onDome(c, R * 1.07, p.el, p.az)} center style={{ pointerEvents: 'none' }} zIndexRange={[6, 0]}><div className="lab hora">{p.h}h</div></Html>}
          </group>
        );
      })}
    </group>
  );
}

function Sun() {
  const { sun } = useSim();
  const showSunPath = useStore(s => s.showSunPath);
  const { c, R } = useDome();
  const light = useRef<THREE.DirectionalLight>(null!);
  const above = sun.el > 0, dir = v3(sun.vec);
  useEffect(() => { if (light.current) light.current.target.position.set(0, 0, 0); }, []);
  return (
    <>
      <directionalLight ref={light} position={dir.clone().multiplyScalar(100)} intensity={above ? 0.6 + 2 * Math.sin(sun.el * Math.PI / 180) : 0}
        castShadow shadow-mapSize={[4096, 4096]} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-45} shadow-camera-right={45} shadow-camera-top={45} shadow-camera-bottom={-45} shadow-camera-far={400} />
      {above && <mesh position={onDome(c, R, sun.el, sun.az)}><sphereGeometry args={[0.9 * R / 18, 24, 16]} /><meshBasicMaterial color="#FAB704" /></mesh>}
      {showSunPath && <SunPath />}
    </>
  );
}

function CamRig() {
  const { camera, controls } = useThree() as unknown as { camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3; update: () => void } | null };
  const { sun, lay } = useSim();
  const vs = useStore(s => s.project.volumes);
  useEffect(() => {
    camBus.fn = (k: CamKind) => {
      if (!controls) return;
      if (k === 'paneles') {
        // encuadra los campos de paneles: de frente a los módulos (desde donde miran) y algo en alto
        if (!lay.tables.length) return;
        const pts = lay.tables.flatMap(t => [t.P, add3(t.P, t.u, t.W), add3(add3(t.P, t.u, t.W), t.v, t.L), add3(t.P, t.v, t.L)]);
        const box = new THREE.Box3().setFromPoints(pts.map(v3)), c = box.getCenter(new THREE.Vector3()), r = Math.max(4, box.getSize(new THREE.Vector3()).length() / 2);
        const n = lay.tables.reduce((s, t) => s.add(v3(t.n)), new THREE.Vector3()).normalize();
        const dir = new THREE.Vector3(n.x, Math.max(0.9, n.y), n.z).normalize();
        camera.position.copy(c).addScaledVector(dir, r * 2.4);
        controls.target.copy(c); controls.update(); return;
      }
      const bx = volumesBox(vs), span = Math.max(bx.span, 14), c = new THREE.Vector3(bx.cx, 2, -bx.cy);
      if (k === 'top') camera.position.set(c.x, span * 2.6, c.z + 0.001); // norte arriba
      else if (k === 'sun') { if (sun.el <= 0) return; camera.position.copy(v3(sun.vec).multiplyScalar(span * 2.4)).add(c); }
      else camera.position.set(c.x + span * 0.4, span * 3.6, c.z + span * 2.6); // desde el sur y en alto: Norte al fondo, se ven los paneles del faldón norte
      controls.target.copy(c); controls.update();
    };
  }, [camera, controls, vs, sun, lay]);
  const first = useRef(true);
  useEffect(() => { if (controls && first.current) { first.current = false; camBus.fn('3d'); } }, [controls]);
  // se reencuadra solo cuando se agrega o quita un volumen (editar medidas o techo no mueve la cámara)
  const nVol = vs.length, prevN = useRef(nVol);
  useEffect(() => { if (controls && nVol !== prevN.current) { prevN.current = nVol; camBus.fn('3d'); } }, [controls, nVol]);
  return null;
}

const add3 = (a: number[], b: number[], k: number) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

/**
 * Tamaño de las etiquetas según la distancia de la cámara al punto que mira: al alejarse se achican
 * (hasta 40 %) para no tapar los paneles. Se aplica con la variable CSS --labscale.
 */
/**
 * Zoom con la rueda hacia lo que está bajo el cursor (un panel, un techo o el suelo): la cámara y el
 * centro de giro avanzan juntos hacia ese punto, así después se gira alrededor de lo que se acercó.
 * Al alejar retroceden desde el mismo punto. Reemplaza al zoom del OrbitControls, que con la cámara
 * poco inclinada vuelve a mirar al centro anterior.
 */
function WheelZoom() {
  const { camera, gl, scene, controls } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera; gl: THREE.WebGLRenderer; scene: THREE.Scene; controls: { target: THREE.Vector3; update: () => void } | null;
  };
  useEffect(() => {
    const el = gl.domElement, rc = new THREE.Raycaster(), ndc = new THREE.Vector2(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const onWheel = (e: WheelEvent) => {
      if (!controls) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      rc.setFromCamera(ndc, camera);
      // punto bajo el cursor: la primera malla visible (sin líneas ni la bóveda del sol); si no, el suelo
      const hit = rc.intersectObjects(scene.children, true).find(h => (h.object as THREE.Mesh).isMesh && h.object.visible && h.distance > 0.05 && h.object.type === 'Mesh');
      const P = hit?.point ?? rc.ray.intersectPlane(ground, new THREE.Vector3()) ?? rc.ray.at(camera.position.distanceTo(controls.target), new THREE.Vector3());
      const dist = camera.position.distanceTo(P);
      // paso según la fuerza del giro de la rueda (ruedas y touchpads dan deltas muy distintos)
      const mag = Math.min(1, Math.abs(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY) / 100);
      let k = e.deltaY < 0 ? 0.22 * mag : -0.28 * mag;
      if (k > 0 && dist * (1 - k) < 1) k = Math.max(0, 1 - 1 / dist);        // no atravesar lo que se mira
      if (k < 0 && camera.position.distanceTo(controls.target) > 400) return; // tope al alejar
      if (!k) return;
      camera.position.lerp(P, k);
      controls.target.lerp(P, k);
      if (controls.target.y < 0) controls.target.y = 0;
      controls.update();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [camera, gl, scene, controls]);
  return null;
}

function LabelScale() {
  const { camera, gl, controls } = useThree() as unknown as { camera: THREE.Camera; gl: THREE.WebGLRenderer; controls: { target: THREE.Vector3 } | null };
  const last = useRef(0);
  useFrame(() => {
    const d = controls ? camera.position.distanceTo(controls.target) : 30;
    const s = Math.round(Math.max(0.4, Math.min(1, 22 / d)) * 50) / 50;
    if (s !== last.current) { last.current = s; gl.domElement.parentElement?.parentElement?.style.setProperty('--labscale', String(s)); }
  });
  return null;
}

/** Doble clic sobre una superficie: la vista pasa a girar alrededor de ese punto (la cámara se traslada igual). */
function useFocus() {
  const { camera, controls } = useThree() as unknown as { camera: THREE.Camera; controls: { target: THREE.Vector3; update: () => void } | null };
  return useCallback((e: ThreeEvent<MouseEvent>) => {
    if (!controls) return;
    e.stopPropagation();
    const delta = e.point.clone().sub(controls.target);
    camera.position.add(delta); controls.target.copy(e.point); controls.update();
  }, [camera, controls]);
}
function Focusable({ children }: { children: React.ReactNode }) {
  const focus = useFocus();
  return <group onDoubleClick={focus}>{children}</group>;
}

/** Punto del suelo elegido como destino del próximo campo (paso Paneles). */
function GroundTarget() {
  const show = useStore(s => s.tab === 'paneles' && s.panelTarget === 'suelo'), pt = useStore(s => s.groundPoint);
  if (!show || !pt) return null;
  return (
    <mesh position={[pt[0], 0.03, -pt[1]]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
      <ringGeometry args={[0.45, 0.7, 32]} /><meshBasicMaterial color="#FAB704" />
    </mesh>
  );
}

function Compass() {
  return (
    <group position={[-20, 0.02, -20]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -1]}><coneGeometry args={[0.6, 2, 3]} /><meshBasicMaterial color="#082537" /></mesh>
      <Html position={[0, 0.2, -2.8]} center style={{ pointerEvents: 'none' }} zIndexRange={[5, 0]}><div className="lab">N</div></Html>
    </group>
  );
}

/** Foto aérea del plano sobre el suelo, a la misma escala, giro y origen que los módulos. */
function FotoSuelo() {
  const f = useStore(s => s.project.plano?.foto), data = useFoto(f?.key);
  const tex = useMemo(() => { if (!data) return null; const t = new THREE.TextureLoader().load(data); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }, [data]);
  useEffect(() => () => tex?.dispose(), [tex]);
  if (!f?.visible || !tex) return null;
  return <mesh position={[f.x, 0.01, -f.y]} rotation={[-Math.PI / 2, 0, -f.rot * D2R]} receiveShadow raycast={() => null}><planeGeometry args={[f.w, f.h]} /><meshStandardMaterial map={tex} transparent opacity={f.opacidad} roughness={1} /></mesh>;
}

export default function Viewer() {
  const set = useStore(s => s.set), showSunPath = useStore(s => s.showSunPath);
  // mientras se lee un plano (o el 3D está tapado por la planta) no se dibuja, para no quitarle procesador
  const quieto = useStore(s => s.importar);
  return (
    <Canvas shadows frameloop={quieto ? 'never' : 'always'} camera={{ position: [-13, 14, -22], fov: 45, near: 0.1, far: 2000 }} onPointerMissed={() => set({ sel: null, selModule: -1 })}>
      <color attach="background" args={['#cfdbe3']} />
      <hemisphereLight args={['#ffffff', '#8a8a7a', 0.9]} />
      <Sun />
      <Focusable>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow onClick={e => {
          // en Paneles, un clic en el suelo lo elige como destino del próximo campo (en ese punto)
          const st = useStore.getState();
          if (st.tab !== 'paneles' || e.delta > 4) return;
          e.stopPropagation(); st.set({ panelTarget: 'suelo', groundPoint: [Math.round(e.point.x * 20) / 20, Math.round(-e.point.z * 20) / 20], sel: null });
        }}><planeGeometry args={[400, 400]} /><meshStandardMaterial color="#d8d2c2" roughness={1} /></mesh>
        <FotoSuelo />
        <GroundTarget />
        <Volumes />
        <Fields />
        <Obstacles />
        <Cables />
      </Focusable>
      <gridHelper args={[200, 200, '#b8b2a2', '#c9c3b3']} position={[0, 0.005, 0]} />
      {!showSunPath && <Compass />}
      {/* rueda: zoom hacia el cursor (el centro de giro se mueve con él) · izquierdo: girar · derecho, rueda presionada o Shift: desplazar */}
      <OrbitControls makeDefault maxPolarAngle={Math.PI / 2 - 0.02} enableDamping dampingFactor={0.12}
        enableZoom={false} panSpeed={1.1} minDistance={1} maxDistance={400} screenSpacePanning={false}
        mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }} />
      <WheelZoom />
      <LabelScale />
      <CamRig />
    </Canvas>
  );
}
