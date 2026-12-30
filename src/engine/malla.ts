// Techo de forma libre: caras planas sueltas (modelo 3D importado), en la planta local del volumen.
/** [x, y, z] en metros: x a lo largo del frente, y perpendicular (positivo hacia el frente, igual que `poly`), z sobre la base del volumen. */
export type PuntoMalla = [number, number, number];
/** techo: superficie donde se montan paneles · muro: solo da sombra · otro (chimenea, colector…): da sombra y no deja poner paneles encima */
export type TipoCara = 'techo' | 'muro' | 'otro';
/** Cara plana: vértices (los primeros `borde` son su contorno; el resto, huecos) y sus triángulos (índices). */
export interface CaraMalla { tipo: TipoCara; p: PuntoMalla[]; borde: number; t: [number, number, number][]; nombre?: string }
export interface Malla { caras: CaraMalla[]; /** archivo de origen */ origen?: string }

/** Datos de un techo: plano z = a·x + b·y + c, inclinación (°), hacia dónde baja en planta local (°, 0 = +y, horario) y superficie (m²). */
export interface PlanoCara { cara: CaraMalla; k: number; a: number; b: number; c: number; tilt: number; baja: number; area: number; caja: [number, number, number, number] }

/** Normal de área (Newell) del contorno: su largo es el doble de la superficie. */
export function normalDe(p: PuntoMalla[], n = p.length): PuntoMalla {
  const o: PuntoMalla = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const u = p[i], v = p[(i + 1) % n];
    o[0] += (u[1] - v[1]) * (u[2] + v[2]); o[1] += (u[2] - v[2]) * (u[0] + v[0]); o[2] += (u[0] - v[0]) * (u[1] + v[1]);
  }
  return o;
}
const areaTri = (a: PuntoMalla, b: PuntoMalla, c: PuntoMalla) => {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
};
const cache = new WeakMap<Malla, PlanoCara[]>();
/** Techos de la malla con su plano (la malla no se modifica nunca: se guarda el resultado). */
export function techosDe(m: Malla): PlanoCara[] {
  let r = cache.get(m);
  if (!r) {
    r = m.caras.filter(c => c.tipo === 'techo').flatMap((cara, k) => {
      const n = normalDe(cara.p, cara.borde); if (Math.abs(n[2]) < 1e-6) return [];
      const a = -n[0] / n[2], b = -n[1] / n[2], q = cara.p.slice(0, cara.borde), m0 = (i: number) => q.reduce((s, v) => s + v[i], 0) / q.length;
      const xs = q.map(v => v[0]), ys = q.map(v => v[1]), s = Math.hypot(a, b);
      return [{
        cara, k, a, b, c: m0(2) - a * m0(0) - b * m0(1), tilt: (Math.atan(s) * 180) / Math.PI, baja: s < 1e-6 ? 0 : (((Math.atan2(-a, -b) * 180) / Math.PI) + 360) % 360,
        area: cara.t.reduce((u, [i, j, l]) => u + areaTri(cara.p[i], cara.p[j], cara.p[l]), 0),
        caja: [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)],
      }];
    });
    cache.set(m, r);
  }
  return r;
}
const EPS = 1e-4; // m: dos techos que comparten un borde no dejan una rendija entre ellos
/** ¿El punto de planta cae dentro de la cara (sin contar sus huecos)? */
export function enCara(f: PlanoCara, x: number, y: number): boolean {
  const [x0, x1, y0, y1] = f.caja; return x >= x0 - EPS && x <= x1 + EPS && y >= y0 - EPS && y <= y1 + EPS && enPlanta(f.cara, x, y);
}
/** Lo mismo para cualquier cara; una vertical no contiene ningún punto. */
function enPlanta(c: CaraMalla, x: number, y: number): boolean {
  return c.t.some(([i, j, k]) => {
    const p = [c.p[i], c.p[j], c.p[k]]; let mas = true, menos = true;
    for (let e = 0; e < 3; e++) {
      const u = p[e], v = p[(e + 1) % 3], L = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1, d = ((v[0] - u[0]) * (y - u[1]) - (v[1] - u[1]) * (x - u[0])) / L;
      if (d < -EPS) mas = false; if (d > EPS) menos = false;
    }
    return mas !== menos;
  });
}
/** Techo más alto en un punto de planta y su altura sobre la base; null si no hay techo ahí. */
export function techoEn(m: Malla, x: number, y: number): { f: PlanoCara; z: number } | null {
  let r: { f: PlanoCara; z: number } | null = null;
  for (const f of techosDe(m)) { const z = f.a * x + f.b * y + f.c; if ((!r || z > r.z) && enCara(f, x, y)) r = { f, z }; }
  return r;
}
/**
 * Campo rectangular de paneles pegado a un techo que entra completo en él, sin tocar chimeneas ni otros objetos del modelo, y con más módulos: centro en planta local, filas y módulos
 * por fila. mw y ml: medidas del módulo a lo largo del alero y subiendo por el techo, con su separación. Null si no cabe ninguno.
 */
export function campoEnTecho(m: Malla, f: PlanoCara, mw: number, ml: number, max: { filas: number; mods: number }, margen = 0.15) {
  const r = (f.baja * Math.PI) / 180, d = [Math.sin(r), Math.cos(r)], u = [d[1], -d[0]], h = ml * Math.cos((f.tilt * Math.PI) / 180);
  const otros = m.caras.filter(c => c.tipo === 'otro'), puntas = otros.flatMap(c => c.p);
  const cabe = (x: number, y: number) => { if (otros.some(c => enPlanta(c, x, y))) return false; const t = techoEn(m, x, y); return !!t && t.f === f; };
  /** el rectángulo de n × k módulos con centro en (x, y), revisado cada medio metro como máximo */
  const entra = (x: number, y: number, n: number, k: number) => {
    const W = (n * mw) / 2 + margen, H = (k * h) / 2 + margen, a = Math.ceil((2 * W) / 0.5), b = Math.ceil((2 * H) / 0.5);
    if (puntas.some(p => Math.abs((p[0] - x) * u[0] + (p[1] - y) * u[1]) < W && Math.abs((p[0] - x) * d[0] + (p[1] - y) * d[1]) < H)) return false;
    for (let i = 0; i <= a; i++) for (let j = 0; j <= b; j++) {
      const s = -W + (2 * W * i) / a, t = -H + (2 * H * j) / b; if (!cabe(x + u[0] * s + d[0] * t, y + u[1] * s + d[1] * t)) return false;
    }
    return true;
  };
  const [x0, x1, y0, y1] = f.caja, paso = Math.max(0.25, Math.max(x1 - x0, y1 - y0) / 24), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let best: { x: number; y: number; filas: number; mods: number } | null = null, lejos = Infinity;
  for (let x = x0 + paso / 2; x < x1; x += paso) for (let y = y0 + paso / 2; y < y1; y += paso) {
    if (!cabe(x, y)) continue;
    const D = Math.hypot(x - cx, y - cy);
    for (let k = 1; k <= max.filas; k++) {
      // se prueba desde el más grande que mejora lo que hay (a igual cantidad, el más centrado)
      const min = best ? Math.ceil((best.filas * best.mods + (D < lejos ? 0 : 1)) / k) : 1; let n = max.mods;
      while (n >= min && !entra(x, y, n, k)) n--;
      if (n >= Math.max(1, min)) { best = { x, y, filas: k, mods: n }; lejos = D; }
    }
  }
  return best;
}
