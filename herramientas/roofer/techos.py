"""Genera los techos de una casa con Roofer y deja un archivo que el simulador abre con «+ Modelo 3D».

  python techos.py nube.las contorno.geojson casa.city.jsonl

- nube.las o .laz: nube de puntos en metros, con X al Este, Y al Norte y Z hacia arriba. Si no viene clasificada, los puntos
  sobre el contorno a más de --alto metros del suelo se toman como casa, y los de afuera, cerca del suelo, como suelo.
- contorno.geojson: el borde del techo visto desde arriba (un polígono), en las mismas coordenadas que la nube.

Requiere Docker, y `pip install numpy laspy[lazrs]`. Roofer (https://github.com/3DBAG/roofer, GPLv3) corre en su imagen oficial,
sin acceso a internet: la nube no sale del computador.
"""
import argparse, json, pathlib, shutil, subprocess, tempfile

import laspy
import numpy as np

IMAGEN = "3dgi/roofer:v1.0.0"
# Elegidos entre 48 combinaciones con una sola casa (nube de fotos de dron): son un punto de partida, no un óptimo general.
AJUSTES = ["--no-clip-terrain", "--plane-detect-epsilon", ".2", "--plane-detect-min-points", "15", "--complexity-factor", ".97", "--ceil-point-density", "100"]


def dentro(pol, x, y):
    c = np.zeros(len(x), bool)
    for (x1, y1), (x2, y2) in zip(pol, np.roll(pol, -1, axis=0)):
        if y1 != y2:
            c ^= ((y1 > y) != (y2 > y)) & (x < (x2 - x1) * (y - y1) / (y2 - y1) + x1)
    return c


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("nube"), a.add_argument("contorno"), a.add_argument("salida")
    a.add_argument("--alto", type=float, default=2.0, help="alto mínimo de un punto de la casa sobre el suelo (m)")
    o = a.parse_args()
    g = json.loads(pathlib.Path(o.contorno).read_text(encoding="utf-8"))
    f = (g["features"][0] if g["type"] == "FeatureCollection" else g)
    geo = f.get("geometry", f)
    if geo["type"] != "Polygon":
        raise SystemExit("El contorno debe ser un solo polígono.")
    pol = np.array(geo["coordinates"][0], float)[:, :2]
    if (pol[0] == pol[-1]).all():
        pol = pol[:-1]
    las = laspy.read(o.nube)
    x, y, z, c = np.asarray(las.x), np.asarray(las.y), np.asarray(las.z), np.asarray(las.classification)
    if not ((c == 6).any() and (c == 2).any()):
        ins = dentro(pol, x, y)
        if ins.sum() < 100:
            raise SystemExit("Casi no hay puntos dentro del contorno: revisa que use las mismas coordenadas que la nube.")
        suelo = np.percentile(z[~ins], 5) if (~ins).any() else z.min()
        c = np.zeros(len(x), np.uint8)
        c[ins & (z > suelo + o.alto)] = 6
        c[~ins & (z < suelo + 0.5)] = 2
        print(f"Nube sin clasificar: suelo a {suelo:.2f} m, {(c == 6).sum()} puntos de casa y {(c == 2).sum()} de suelo")
    with tempfile.TemporaryDirectory() as t:
        d = pathlib.Path(t)
        m = (c == 6) | (c == 2)
        n = laspy.create(point_format=3, file_version="1.2")
        n.header.scales, n.header.offsets = [0.001] * 3, [np.floor(x.min()), np.floor(y.min()), 0]
        n.x, n.y, n.z, n.classification = x[m], y[m], z[m], c[m]
        n.write(d / "nube.las")
        # Roofer exige un sistema métrico; el simulador solo usa distancias, así que da lo mismo cuál se declare
        anillo = np.vstack([pol, pol[:1]]).tolist()
        (d / "contorno.geojson").write_text(json.dumps({"type": "FeatureCollection", "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:EPSG::32719"}}, "features": [{"type": "Feature", "properties": {"id": "casa"}, "geometry": {"type": "Polygon", "coordinates": [anillo]}}]}))
        subprocess.run(["docker", "run", "--rm", "--network", "none", "-v", f"{d}:/d", IMAGEN, "--id-attribute", "id", *AJUSTES, "/d/nube.las", "/d/contorno.geojson", "/d/salida"], check=True)
        r = list((d / "salida").rglob("*.city.jsonl"))
        if not r:
            raise SystemExit("Roofer no generó la casa: revisa que el contorno no se cruce consigo mismo.")
        shutil.copy(r[0], o.salida)
    print("Listo:", o.salida)


if __name__ == "__main__":
    main()
