#!/usr/bin/env python3
"""Genera public/edificios/: contornos de edificios de Chile como rectángulos, para el botón «Traer vecinos».

Fuente: Overture Maps, tema buildings (OpenStreetMap + Google Open Buildings + Microsoft), licencia ODbL 1.0.
Uso:    pip install pyarrow shapely numpy && python herramientas/edificios/generar.py 2026-12-16.0
Las versiones disponibles están en docs.overturemaps.org (solo se conservan las últimas). Tarda unos 2 minutos.

Formato de cada archivo (gzip): uint32 n y luego 6 columnas de n enteros varint (LEB128) de los edificios en orden Z:
  dx, dy   posición del centro desde la esquina SO de la celda, en pasos de Q m, como diferencia zigzag con el anterior
           (x = (lon-lon0)*111320*cos(lat del centro de la celda), y = (lat-lat0)*111000: escalas fijas, solo para guardar)
  a, b     lados del rectángulo en pasos de Q m;   r  ángulo del lado a desde el Este, antihorario, en 1/128 de 180°
  m        bit 0: viene de OpenStreetMap; bit 1: el contorno llena menos del 90 % del rectángulo;
           bits 2-3: altura (0 no hay, 1 = pisos, 2 = decímetros); resto: valor
Celdas «nivel_iy_ix» de 0,4° / 2^nivel, con iy = floor((lat+90)/tamaño), ix = floor((lon+180)/tamaño); se dividen si pasan de MAX.
"""
import gzip, json, os, pathlib, shutil, struct, sys
from multiprocessing import Pool
import numpy as np, pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq, shapely

VERSION = sys.argv[1] if len(sys.argv) > 1 else '2026-12-16.0'
RAIZ = f'overturemaps-us-west-2/release/{VERSION}'
OUT = pathlib.Path(__file__).resolve().parents[2] / 'public' / 'edificios'
Q, AREA_MIN, MAX = 0.25, 20.0, 20000
S3 = lambda: fs.S3FileSystem(anonymous=True, region='us-west-2')
CHILE = None

def pais():
    s = S3(); files = [f.path for f in s.get_file_info(fs.FileSelector(RAIZ + '/theme=divisions/type=division_area')) if f.path.endswith('parquet')]
    t = ds.dataset(files, filesystem=s, format='parquet').to_table(columns=['geometry'], filter=(ds.field('country') == 'CL') & (ds.field('subtype') == 'country'))
    return shapely.simplify(shapely.union_all(shapely.from_wkb(t['geometry'].to_pylist())), 0.0005).buffer(0.0005)

def indice(path):
    m = pq.ParquetFile(path, filesystem=S3()).metadata; n = [m.schema.column(i).path for i in range(m.num_columns)]; out = []
    for g in range(m.num_row_groups):
        e = {k: m.row_group(g).column(n.index('bbox.' + k)).statistics for k in ('xmin', 'ymin', 'xmax', 'ymax')}
        out.append((path, g, (e['xmin'].min, e['ymin'].min, e['xmax'].max, e['ymax'].max)))
    return out

def preparar(wkb):
    global CHILE
    CHILE = shapely.from_wkb(wkb); shapely.prepare(CHILE)

def leer(a):
    path, g, _ = a
    t = pq.ParquetFile(path, filesystem=S3()).read_row_group(g, columns=['sources.list.element.property', 'sources.list.element.dataset', 'height', 'num_floors', 'is_underground', 'geometry'])
    G = shapely.from_wkb(np.array(t['geometry'].to_pylist(), dtype=object)); c = shapely.get_coordinates(shapely.centroid(G))
    k = np.flatnonzero(shapely.contains_xy(CHILE, c[:, 0], c[:, 1]) & np.array([not v for v in t['is_underground'].to_pylist()]))
    if not len(k): return None
    G, c, t = G[k], c[k], t.take(k)
    # metros locales alrededor de cada edificio (elipsoide WGS84)
    la = np.radians(c[:, 1]); mla = 111132.92 - 559.82 * np.cos(2 * la) + 1.175 * np.cos(4 * la); mlo = 111412.84 * np.cos(la) - 93.5 * np.cos(3 * la)
    q, i = shapely.get_coordinates(G, return_index=True)
    M = shapely.set_coordinates(G, np.c_[(q[:, 0] - c[i, 0]) * mlo[i], (q[:, 1] - c[i, 1]) * mla[i]])
    A = shapely.area(M); R = shapely.oriented_envelope(M); ok = (A >= AREA_MIN) & (shapely.get_type_id(R) == 3)
    p = shapely.get_coordinates(R[ok]).reshape(-1, 5, 2); e1, e2 = p[:, 1] - p[:, 0], p[:, 2] - p[:, 1]; m = (p[:, 0] + p[:, 2]) / 2
    osm = np.array([any(x['dataset'] == 'OpenStreetMap' and not x['property'] for x in s) for s in t['sources'].to_pylist()])[ok]
    h = np.array([v or 0 for v in t['height'].to_pylist()], float)[ok]; f = np.array([v or 0 for v in t['num_floors'].to_pylist()], int)[ok]
    a, b = np.hypot(*e1.T), np.hypot(*e2.T); r = np.degrees(np.arctan2(e1[:, 1], e1[:, 0])) % 180
    tipo = np.where(h > 0, 2, np.where(f > 0, 1, 0)); val = np.where(h > 0, np.round(h * 10), f).astype(np.int64)
    marca = osm | ((A[ok] / (a * b) < 0.9) << 1) | (tipo << 2) | (val << 4)
    return np.c_[c[ok, 0] + m[:, 0] / mlo[ok], c[ok, 1] + m[:, 1] / mla[ok], a, b, r, marca]

def varint(v):
    v = v.astype(np.uint32); b = np.stack([(v >> (7 * i)) & 127 for i in range(5)], 1).astype(np.uint8)
    n = 1 + sum((v >= 1 << (7 * i)).astype(int) for i in range(1, 5))
    for i in range(4): b[:, i] |= ((n > i + 1) * 128).astype(np.uint8)
    return b[np.arange(5)[None, :] < n[:, None]].tobytes()

def orden_z(x, y):
    def s(v):
        v = v.astype(np.uint64)
        for k, m in ((16, 0x0000FFFF0000FFFF), (8, 0x00FF00FF00FF00FF), (4, 0x0F0F0F0F0F0F0F0F), (2, 0x3333333333333333), (1, 0x5555555555555555)): v = (v | (v << np.uint64(k))) & np.uint64(m)
        return v
    return np.argsort(s(x) | (s(y) << np.uint64(1)), kind='stable')

def celda(nivel, iy, ix, d):
    t = 0.4 / 2 ** nivel; la0, lo0 = iy * t - 90, ix * t - 180
    x = np.round((d[:, 0] - lo0) * 111320 * np.cos(np.radians(la0 + t / 2)) / Q).astype(np.int64).clip(0); y = np.round((d[:, 1] - la0) * 111000 / Q).astype(np.int64).clip(0)
    o = orden_z(x, y); x, y, d = x[o], y[o], d[o]; zz = lambda v: np.where(v < 0, -2 * v - 1, 2 * v)
    cols = [zz(np.diff(x, prepend=0)), zz(np.diff(y, prepend=0)), np.round(d[:, 2] / Q), np.round(d[:, 3] / Q), np.round(d[:, 4] / 180 * 128) % 128, d[:, 5]]
    datos = gzip.compress(struct.pack('<I', len(d)) + b''.join(varint(c.astype(np.int64)) for c in cols), 9, mtime=0)
    (OUT / f'{nivel}_{iy}_{ix}.bin').write_bytes(datos); return len(datos)

def main():
    chile = pais(); s = S3()
    files = [f.path for f in s.get_file_info(fs.FileSelector(RAIZ + '/theme=buildings/type=building')) if f.path.endswith('parquet')]
    with Pool(8) as P: grupos = [g for r in P.imap_unordered(indice, files) for g in r if chile.intersects(shapely.box(*g[2]))]
    with Pool(8, preparar, (shapely.to_wkb(chile),)) as P: D = np.concatenate([r for r in P.imap(leer, grupos) if r is not None])
    shutil.rmtree(OUT, ignore_errors=True); OUT.mkdir(parents=True)
    iy, ix = np.floor((D[:, 1] + 90) * 20).astype(int), np.floor((D[:, 0] + 180) * 20).astype(int); hojas, bytes_ = [], []
    def dividir(nivel, cy, cx, k):
        if len(k) > MAX and nivel < 3:
            d = 2 - nivel; sy, sx = iy[k] >> d, ix[k] >> d
            for y in (2 * cy, 2 * cy + 1):
                for x in (2 * cx, 2 * cx + 1):
                    m = k[(sy == y) & (sx == x)]
                    if len(m): dividir(nivel + 1, y, x, m)
        else: hojas.append(f'{nivel}_{cy}_{cx}'); bytes_.append(celda(nivel, cy, cx, D[k]))
    cl = (iy >> 3) * 10000 + (ix >> 3); o = np.argsort(cl, kind='stable')
    for k in np.split(o, np.flatnonzero(np.diff(cl[o])) + 1): dividir(0, int(iy[k[0]] >> 3), int(ix[k[0]] >> 3), k)
    (OUT / 'indice.json').write_text(json.dumps({'version': VERSION, 'edificios': len(D), 'celdas': sorted(hojas)}, separators=(',', ':')))
    (OUT / 'LICENCIA.txt').write_text(f'Contornos de edificios de Chile, simplificados a rectángulos.\n\n© OpenStreetMap contributors, Overture Maps Foundation (versión {VERSION}), Google Open Buildings, Microsoft.\nBase de datos derivada, disponible bajo la Open Database License (ODbL) 1.0: https://opendatacommons.org/licenses/odbl/1-0/\nDatos de OpenStreetMap: https://www.openstreetmap.org/copyright\nCómo se genera: herramientas/edificios/generar.py\n')
    print(len(D), 'edificios,', len(hojas), 'archivos,', round(sum(bytes_) / 1e6, 1), 'MB; el mayor', round(max(bytes_) / 1e3), 'KB; mediana ponderada', round(sorted(bytes_)[len(bytes_) // 2] / 1e3), 'KB')

if __name__ == '__main__': main()
