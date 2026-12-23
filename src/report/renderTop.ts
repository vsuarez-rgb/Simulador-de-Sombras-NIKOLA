// Captura en planta (norte arriba) del modelo 3D, fuera de pantalla, con cada módulo del color de su pérdida anual.
// Arma su propia escena: el visor y sus colores no se tocan.
import * as THREE from 'three';
import type { Layout, V3 } from '../engine/engine';
import { colorPerdida, type Vista } from './charts/planta';

const ESCALA = 2; // píxeles por punto del PDF (~144 ppp: nítido en pantalla e impreso, y liviano)

/** Una imagen JPEG por vista; null si el navegador no tiene WebGL. */
export function capturasPlanta(lay: Layout, vistas: Vista[], perd: number[], max: number): string[] | null {
  let gl: THREE.WebGLRenderer;
  try { gl = new THREE.WebGLRenderer({ canvas: document.createElement('canvas'), antialias: true, preserveDrawingBuffer: true }); } catch { return null; }
  const esc = new THREE.Scene(), basura: { dispose: () => void }[] = [];
  esc.background = new THREE.Color('#F3F5F7');
  esc.add(new THREE.AmbientLight(0xffffff, 1.9));
  const luz = new THREE.DirectionalLight(0xffffff, 1.6); luz.position.set(-0.6, 1, -0.5); esc.add(luz);
  const mat = (color: string, o: THREE.MeshLambertMaterialParameters = {}) => { const m = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, ...o }); basura.push(m); return m; };
  const M = { casa: mat('#DCE2E7'), obj: mat('#9FADB8'), copa: mat('#698090', { transparent: true, opacity: 0.45, depthWrite: false }) };
  const add = (g: THREE.BufferGeometry, m: THREE.Material) => { basura.push(g); const x = new THREE.Mesh(g, m); esc.add(x); return x; };
  const tris = (pts: V3[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3)); g.computeVertexNormals(); return g; };
  const casa: V3[] = [];
  for (const p of lay.prims) {
    const m = ['muros', 'parapeto'].includes(p.kind) ? M.casa : M.obj;
    if (p.type === 'tri') casa.push(p.a, [p.a[0] + p.e1[0], p.a[1] + p.e1[1], p.a[2] + p.e1[2]], [p.a[0] + p.e2[0], p.a[1] + p.e2[1], p.a[2] + p.e2[2]]);
    else if (p.type === 'box') { const x = add(new THREE.BoxGeometry(2 * p.h[0], 2 * p.h[1], 2 * p.h[2]), m); x.position.set(...p.c); x.rotation.y = (-p.rot * Math.PI) / 180; }
    else if (p.type === 'sph') add(new THREE.SphereGeometry(p.r, 32, 20), M.copa).position.set(...p.c);
    else if (p.type === 'cyl') add(new THREE.CylinderGeometry(p.r, p.r, p.y1 - p.y0, 20), m).position.set(p.c[0], (p.y0 + p.y1) / 2, p.c[1]);
    else {
      const a = new THREE.Vector3(...p.a), b = new THREE.Vector3(...p.b), x = add(new THREE.CylinderGeometry(p.r, p.r, a.distanceTo(b), 8), m);
      x.position.copy(a).add(b).multiplyScalar(0.5); x.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
    }
  }
  if (casa.length) add(tris(casa), M.casa);
  lay.modules.forEach((m, i) => {
    const t = lay.tables[m.table], P = (a: number, b: number): V3 => [0, 1, 2].map(k => t.P[k] + t.u[k] * a + t.v[k] * b + t.n[k] * 0.02) as V3;
    const q = [P(m.a0, m.b0), P(m.a0 + m.mw, m.b0), P(m.a0 + m.mw, m.b0 + m.ml), P(m.a0, m.b0 + m.ml)];
    // color plano (sin luz) para que coincida con la escala
    const c = new THREE.MeshBasicMaterial({ color: colorPerdida(perd[i], max), side: THREE.DoubleSide }), l = new THREE.LineBasicMaterial({ color: '#FFFFFF' }), g = tris(q.map(([x, y, z]): V3 => [x, y + 0.01, z]));
    basura.push(c, l, g); add(tris([q[0], q[1], q[2], q[0], q[2], q[3]]), c); esc.add(new THREE.LineLoop(g, l));
  });
  const out = vistas.map(v => {
    gl.setSize(Math.round(v.w * ESCALA), Math.round(v.h * ESCALA), false);
    const cam = new THREE.OrthographicCamera(v.E0, v.E0 + v.w / v.k, v.N1, v.N1 - v.h / v.k, 0.1, 1000);
    cam.position.set(0, 500, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0);
    gl.render(esc, cam);
    return gl.domElement.toDataURL('image/jpeg', 0.85);
  });
  basura.forEach(b => b.dispose()); gl.dispose(); gl.forceContextLoss();
  return out;
}
