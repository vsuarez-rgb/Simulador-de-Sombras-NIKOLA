"""Endereza la salida de Roofer: bordes rectos, techos alineados con la casa y lucarnas limpias.

Roofer acierta en la inclinación de los techos, pero con nubes de fotos sus bordes salen en zigzag. Aquí se conservan sus planos y se
vuelve a repartir la planta: (1) cada plano se ajusta a sus puntos, con el azimut a 0, 90, 180 o 270° del eje de la casa si está cerca;
(2) la planta se corta por las rectas donde se cruzan dos planos y por escalones paralelos a la casa; (3) a cada trozo se le asigna el
plano que mejor calza con los puntos, cuidando que los bordes sean pocos y cortos (corte mínimo en grafos, expansión alfa).

No agrega techos que Roofer no haya encontrado, y donde faltan puntos reparte por continuidad: es un borrador para revisar con las fotos.
"""
import itertools
import json

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import breadth_first_order, maximum_flow
from shapely import contains_xy
from shapely.geometry import LineString, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import polygonize, unary_union
from shapely.strtree import STRtree

# Ajustados con una sola casa: peso de los bordes, y costo extra por metro de un borde con escalón
LARGO, ESCALON = 0.6, 0.2


def leer_roofer(archivo):
    """Techos (contornos) y planta del CityJSONSeq de Roofer, en LoD 2.2."""
    ls = [json.loads(l) for l in open(archivo, encoding="utf-8") if l.strip()]
    t, techos, planta = ls[0]["transform"], [], None
    for q in ls[1:]:
        v = np.array(q["vertices"]) * t["scale"] + t["translate"]
        for g in (g for o in q["CityObjects"].values() for g in o.get("geometry", []) if str(g["lod"]) == "2.2"):
            for s, k in zip(g["boundaries"][0], g["semantics"]["values"][0]):
                tipo = g["semantics"]["surfaces"][k]["type"]
                if tipo == "RoofSurface":
                    techos.append(v[s[0]])
                elif tipo == "GroundSurface":
                    planta = v[s[0]]
    return techos, planta


def eje_casa(g):
    """Giro (rad) de la casa: dirección dominante de los lados de la planta, módulo 90°."""
    d = np.roll(g, -1, 0)[:, :2] - g[:, :2]
    return np.angle((np.hypot(*d.T) * np.exp(4j * np.arctan2(d[:, 1], d[:, 0]))).sum()) / 4


def planta_recta(g, minimo=0.6, junta=0.45):
    """Planta con los lados casi paralelos a los ejes puestos rectos y sin quiebres chicos."""
    g = np.array(Polygon(g[:, :2]).simplify(0.25).exterior.coords)[:-1]
    ls = []
    for p, q in zip(g, np.roll(g, -1, 0)):
        v = q - p
        if np.hypot(*v) < minimo:
            continue
        tipo = "h" if abs(v[1]) < abs(v[0]) * 0.25 else "v" if abs(v[0]) < abs(v[1]) * 0.25 else "l"
        ls.append((tipo, (p[1] + q[1]) / 2 if tipo == "h" else (p[0] + q[0]) / 2, p, q))
    igual = lambda a, b: a[0] == b[0] != "l" and abs(a[1] - b[1]) < junta
    out = []
    for l in ls:
        out.append((l[0], (out[-1][1] + l[1]) / 2, out.pop()[2], l[3]) if out and igual(out[-1], l) else l)
    if len(out) > 1 and igual(out[0], out[-1]):
        u = out.pop()
        out[0] = (u[0], (u[1] + out[0][1]) / 2, u[2], out[0][3])

    def recta(l):
        if l[0] != "l":
            return (np.array([0, 1.0]) if l[0] == "h" else np.array([1.0, 0])), l[1]
        v = l[3] - l[2]
        m = np.array([-v[1], v[0]]) / np.hypot(*v)
        return m, m @ l[2]

    r = []
    for a, b in zip(out, out[1:] + out[:1]):
        (m1, c1), (m2, c2) = recta(a), recta(b)
        if abs(np.linalg.det([m1, m2])) >= 0.2:
            r.append(np.linalg.solve([m1, m2], [c1, c2]))
        else:  # dos lados paralelos corridos: queda el escalón
            pie = lambda l, p: np.array([p[0], l[1]]) if l[0] == "h" else np.array([l[1], p[1]]) if l[0] == "v" else p
            r += [pie(a, a[3]), pie(b, a[3])]
    f = Polygon(r)
    return f if f.is_valid and f.area > 0 else Polygon(g)


def ajustar_plano(x):
    """Plano z = a·x + b·y + c por mínimos cuadrados robustos y su error mediano (m)."""
    w = np.ones(len(x))
    for _ in range(12):
        a = np.c_[x[:, :2], np.ones(len(x))]
        s = np.linalg.lstsq(a * w[:, None], x[:, 2] * w, rcond=None)[0]
        j = int(abs(s[1]) > abs(s[0]))
        if abs(s[1 - j]) < abs(s[j]) * np.tan(np.radians(25)):
            q = np.linalg.lstsq(np.c_[x[:, j], np.ones(len(x))] * w[:, None], x[:, 2] * w, rcond=None)[0]
            s = np.array([0.0, 0.0, q[1]])
            s[j] = q[0]
        e = abs(x[:, 2] - a @ s)
        w = 1 / np.maximum(1, e / 0.05)
    return s, np.median(e)


def buscar_planos(techos, pts):
    ps = []
    for r in techos:
        q = Polygon(r[:, :2]).buffer(0)
        x = pts[contains_xy(q.buffer(-0.1), pts[:, 0], pts[:, 1])]
        if q.area < 1.2 or len(x) < 60:
            continue
        s, e = ajustar_plano(x)
        if e <= 0.1:
            ps.append((s, q.area, r[:, :2].mean(0)))
    out = []
    for p in sorted(ps, key=lambda p: -p[1]):
        if not any(np.hypot(*(p[0][:2] - u[:2])) < 0.12 and abs((p[0] - u) @ [*p[2], 1]) < 0.2 for u in out):
            out.append(p[0])
    return np.array(out)


def recta_larga(a, b, c):
    m = np.array([a, b]) / np.hypot(a, b)
    p, v = m * c / np.hypot(a, b), np.array([-m[1], m[0]])
    return LineString([p - v * 200, p + v * 200])


def repartir(planta, techos, pts, w):
    """Trozos de planta con su plano: [(plano, polígono)]."""
    n, h = len(w), 0.1
    x0, y0, x1, y1 = planta.bounds
    nx, ny = int((x1 - x0) / h) + 1, int((y1 - y0) / h) + 1
    i, j = ((pts[:, 0] - x0) // h).astype(int), ((pts[:, 1] - y0) // h).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < nx) & (j < ny)
    k, z = (i * ny + j)[ok], pts[ok, 2]
    o = np.lexsort((z, k))
    u, st, ct = np.unique(k[o], return_index=True, return_counts=True)
    gx, gy, gz = x0 + (u // ny + 0.5) * h, y0 + (u % ny + 0.5) * h, z[o][st + (ct * 0.6).astype(int)]
    d = np.minimum(abs(gz - (w[:, :1] * gx + w[:, 1:2] * gy + w[:, 2:])), 0.5)
    mejor = d.argmin(0)
    ls = []
    for a, b in itertools.combinations(range(n), 2):
        v = w[a] - w[b]
        l = np.hypot(v[0], v[1])
        if l < 0.05:
            continue
        cerca, s = abs(v[0] * gx + v[1] * gy + v[2]) / l < 0.5, (v[1] * gx - v[0] * gy) / l
        lado = [np.unique((s[cerca & (d[q] < 0.12) & (mejor == q)] / 0.3).round()) for q in (a, b)]
        if len(np.intersect1d(*lado)) >= 4:  # los dos planos se tocan de verdad al menos en 1,2 m
            ls.append(recta_larga(v[0], v[1], -v[2]))
    for ax in (0, 1):  # escalones: bordes de Roofer casi paralelos a la casa, agrupados
        a = np.array(sorted(((p[ax] + q[ax]) / 2, abs(q[1 - ax] - p[1 - ax])) for r in techos for p, q in zip(r, np.roll(r, -1, 0)) if abs(q[ax] - p[ax]) < 0.3 * abs(q[1 - ax] - p[1 - ax]))).reshape(-1, 2)
        while len(a):
            g = [abs(a[:, 0] - c) < 0.2 for c in a[:, 0]]
            m = max(g, key=lambda m: a[m, 1].sum())
            if a[m, 1].sum() < 0.8:
                break
            c = np.average(a[m, 0], weights=a[m, 1])
            ls.append(recta_larga(1 - ax, ax, c))
            a = a[abs(a[:, 0] - c) >= 0.35]
    cel = [c for c in polygonize(unary_union([planta.exterior, *ls])) if planta.contains(c.representative_point())]
    N = len(cel)
    costo = np.zeros((N, n))
    for c, q in enumerate(cel):
        b = q.bounds
        m = (gx >= b[0]) & (gx <= b[2]) & (gy >= b[1]) & (gy <= b[3])
        m[m] = contains_xy(q, gx[m], gy[m])
        costo[c] = d[:, m].sum(1) * h * h
    arbol, ea, eb, pares = STRtree(cel), [], [], []
    for a in range(N):
        for b in arbol.query(cel[a]):
            l = cel[a].intersection(cel[b]) if b > a else None
            if l is None or l.length < 1e-6:
                continue
            xy = np.array([p for g in getattr(l, "geoms", [l]) for p in g.coords])[:, :2]
            alt = np.c_[xy, np.ones(len(xy))] @ w.T
            sal = abs(alt[:, :, None] - alt[:, None, :]).max(0)
            v = LARGO * l.length * np.where(sal < 0.02, 0.04, ESCALON + 0.1 * np.minimum(sal, 0.5))
            np.fill_diagonal(v, 0)
            ea.append(a), eb.append(b), pares.append(v)
    if not ea:
        return [(int(costo[c].argmin()), q) for c, q in enumerate(cel)]
    ea, eb, pares = np.array(ea), np.array(eb), np.array(pares)
    r, todos = np.arange(len(ea)), np.arange(N)
    energia = lambda l: costo[todos, l].sum() + pares[r, l[ea], l[eb]].sum()
    lab = costo.argmin(1)
    e = energia(lab)
    for _ in range(8):
        antes = e
        for al in range(n):
            c0, c1 = costo[todos, lab].copy(), costo[:, al].copy()
            A, B, C = pares[r, lab[ea], lab[eb]], pares[r, lab[ea], al], pares[r, al, lab[eb]]
            np.add.at(c1, ea, C - A)
            np.add.at(c1, eb, -C)
            m = np.minimum(c0, c1)
            cap = np.r_[c1 - m, c0 - m, np.maximum(B + C - A, 0)]
            g = csr_matrix(((cap * 1e5).round().astype(np.int32), (np.r_[np.full(N, N), todos, ea], np.r_[todos, np.full(N, N + 1), eb])), shape=(N + 2, N + 2))
            res = g - maximum_flow(g, N, N + 1).flow
            res.data[res.data < 0] = 0
            res.eliminate_zeros()
            queda = np.isin(todos, breadth_first_order(res, N, return_predecessors=False))
            nl = np.where(queda, lab, al)
            if energia(nl) < e - 1e-9:
                lab, e = nl, energia(nl)
        if e > antes - 1e-9:
            break
    out = []
    for l in np.unique(lab):
        q = unary_union([cel[c] for c in np.where(lab == l)[0]])
        out += [(int(l), g) for g in getattr(q, "geoms", [q])]
    return unir_chicos(out)


def unir_chicos(partes, minimo=1.5):
    """Los trozos de menos de «minimo» m² pasan al techo con que comparten más borde."""
    partes = list(partes)
    while len(partes) > 1:
        i = min(range(len(partes)), key=lambda i: partes[i][1].area)
        g = partes[i][1]
        if g.area >= minimo:
            break
        j = max((j for j in range(len(partes)) if j != i), key=lambda j: g.intersection(partes[j][1]).length)
        u = unary_union([g, partes[j][1]])
        if u.geom_type != "Polygon":
            break
        partes[j] = (partes[j][0], u)
        del partes[i]
    return partes


def sin_colineales(c, tol=0.005):
    """Quita, de a uno, los vértices repetidos y los que quedan sobre la recta de sus vecinos (a menos de «tol» m)."""
    c, i = [np.array(p) for p in c[:-1]], 0
    while i < len(c) and len(c) > 3:
        a, p, b = c[i - 1], c[i], c[(i + 1) % len(c)]
        u, v = b - a, p - a
        l = np.hypot(*u)
        if np.hypot(*v) < tol or np.hypot(*(b - p)) < tol or (l > tol and abs(u[0] * v[1] - u[1] * v[0]) / l < tol and 0 < u @ v < l * l):
            del c[i]
            i = max(i - 1, 0)
        else:
            i += 1
    return np.array(c)


def enderezar(archivo, pts, suelo):
    """Modelo para el simulador (formato «modelo-casa») desde la salida de Roofer, los puntos de la casa y la cota del suelo."""
    techos, planta = leer_roofer(archivo)
    o = np.array([planta[:, 0].mean(), planta[:, 1].mean(), suelo])
    giro = eje_casa(planta - o)
    m = np.array([[np.cos(giro), np.sin(giro), 0], [-np.sin(giro), np.cos(giro), 0], [0, 0, 1]])
    techos, planta, pts = [(r - o) @ m.T for r in techos], (planta - o) @ m.T, (pts - o) @ m.T
    f, w = planta_recta(planta), buscar_planos(techos, pts)
    if not len(w):
        raise SystemExit("No quedó ningún techo claro: la nube es muy pobre o el contorno no calza.")
    partes = repartir(f, techos, pts, w)
    alto = lambda l, x: float(w[l] @ [x[0], x[1], 1])
    mundo = lambda q: [[round(float(v), 3) for v in p] for p in np.array(q) @ m]
    caras = [{"tipo": "suelo", "p": mundo([[*p, 0] for p in sin_colineales(orient(f).exterior.coords)])}]
    for l, g in partes:
        cara = lambda c: [[*p, alto(l, p)] for p in sin_colineales(c)]
        g = orient(g)
        caras.append({"tipo": "techo", "p": mundo(cara(g.exterior.coords)), "huecos": [mundo(cara(i.coords)) for i in g.interiors if Polygon(i).area > 0.05]})
        for p, q in zip(g.exterior.coords[:-1], g.exterior.coords[1:]):  # muros de afuera
            if f.exterior.distance(LineString([p, q]).interpolate(0.5, True)) < 1e-6:
                caras.append({"tipo": "muro", "p": mundo([[*p, 0], [*q, 0], [*q, alto(l, q)], [*p, alto(l, p)]])})
    for (a, ga), (b, gb) in itertools.combinations(partes, 2):  # muros entre techos de distinta altura
        l = ga.intersection(gb)
        for s in getattr(l, "geoms", [l]):
            for p, q in zip(s.coords[:-1], s.coords[1:]) if s.geom_type == "LineString" else ():
                c = [[*p, alto(a, p)], [*q, alto(a, q)], [*q, alto(b, q)], [*p, alto(b, p)]]
                if max(abs(c[0][2] - c[3][2]), abs(c[1][2] - c[2][2])) > 0.02:
                    caras.append({"tipo": "muro", "p": mundo(c)})
    return {"formato": "modelo-casa", "nombre": "Casa 3D", "caras": caras}
