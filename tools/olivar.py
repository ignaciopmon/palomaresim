"""Copas de olivar en Palomares del Río. Requiere el SHP municipal SIGPAC,
el MDSnV de fetch_muni.sh y los JPEG de suelo PNOA. Ver docs/vegetacion.md.
Solo genera un complemento del inventario, sin modificar imágenes.
"""
from pathlib import Path
import argparse
import json
import math
import os

import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
import shapefile
import shapely
from shapely.geometry import shape
import tifffile


def fields(src, meta, term):
    to_local = Transformer.from_crs(25830, 25829, always_xy=True)
    ox, oy = meta["origin"]

    def xy(x, y):
        e, n = to_local.transform(x, y)
        return e - ox, oy - n

    with shapefile.Reader(src) as sf:
        for rec in sf.iterShapeRecords():
            if rec.record["CD_USO"] != "OV":
                continue
            poly = shape(rec.shape.__geo_interface__)
            area = shapely.transform(poly, xy, interleaved=False).buffer(0).intersection(term)
            if area.area > 40:
                yield int(rec.record["ID_RECINTO"]), area


class Grid:
    def __init__(self, path, meta, raster):
        self.path = path
        self.meta = meta
        self.tm = Transformer.from_crs(25829, 25830, always_xy=True)
        with tifffile.TiffFile(raster) as f:
            v = f.pages[0]
            self.sw, self.sh = v.tags["ModelPixelScaleTag"].value[:2]
            self.x0, self.y0 = v.tags["ModelTiepointTag"].value[3:5]
            self.z = v.asarray()

    def heights(self, points):
        # Mantener la resolución original del ráster, sin inventar alturas
        # interpoladas entre dos árboles contiguos.
        x, y = self.meta["origin"]
        X, Y = self.tm.transform(points[:, 0]+x, y-points[:, 1])
        i, j = (X-self.x0)/self.sw, (self.y0-Y)/self.sh
        u = np.array([-1, 0, 1])
        a = i.astype(int)[:, None, None] + u[None, None, :]
        b = j.astype(int)[:, None, None] + u[None, :, None]
        d = np.hypot((a+.5-i[:, None, None])*self.sw, (b+.5-j[:, None, None])*self.sh)
        h = self.z[b, a]
        return h[:, 1, 1], np.where(d < 2.35, h, 0).max(axis=(1, 2))

    def patch(self, area):
        # Halo para medir también en los bordes de teselas de 400 m.
        x0, z0, x1, z1 = area.bounds
        x0, z0 = math.floor(x0)-11, math.floor(z0)-11
        half, n = int(self.meta["half"]), int(self.meta["tiles"])
        size = int(self.meta["tile"])*4
        c, r = (x0+half)*4, (z0+half)*4
        end_x, end_y = (math.ceil(x1)+11+half)*4, (math.ceil(z1)+11+half)*4
        data = np.zeros((end_y-r, end_x-c, 3), np.uint8)
        for i in range(c//size, (end_x-1)//size+1):
            for j in range(r//size, (end_y-1)//size+1):
                file = self.path / f"ground_{i}_{n-1-j}.jpg"
                with Image.open(file) as im:
                    assert im.size == (size, size)
                    img = np.asarray(im.convert("RGB"))
                u, v = max(c, i*size), max(r, j*size)
                right, bottom = min(end_x, size*(i+1)), min(end_y, size*(j+1))
                data[v-r:bottom-r, u-c:right-c] = img[v-j*size:bottom-j*size, u-i*size:right-i*size]
        return x0, z0, data.astype(np.float32)


def candidates(grid, area, xy, empty):
    # Las hojas grisáceas destacan sobre la tierra del olivar por contraste,
    # incluso cuando el umbral verde del detector general falla.
    x0, z0, data = grid.patch(area)
    lum = data.mean(axis=2)
    small = ndi.gaussian_filter(lum, 3.8)
    bg = ndi.gaussian_filter(small, 13)
    score = bg-small
    # Un máximo LiDAR de 2,5 m entre dos copas no es necesariamente
    # un tercer tronco. Marcar solo los centros que caen en suelo claro.
    for j in np.flatnonzero(shapely.contains_xy(area, xy[:, 0], xy[:, 1])):
        x, z = np.floor((xy[j]-[x0, z0])*4).astype(int)
        if score[z, x] < 4 and small[z, x] > 80:
            empty.add(j)
    yy, xx = np.where((score == ndi.maximum_filter(score, 21)) & (small < 115) & (score > 12))
    u, v = xx/4+x0+.125, yy/4+z0+.125
    inside = shapely.contains_xy(area, u, v)
    points = np.column_stack((u, v))[inside]
    if not len(points):
        return []
    core, near = grid.heights(points)
    dx, dz = np.meshgrid(np.arange(-14, 15), np.arange(-14, 15))
    d2 = dx*dx + dz*dz
    result = []
    for i, (x, z) in enumerate(zip(xx[inside], yy[inside])):
        # Si el vuelo no confirma vegetación elevada, exigir tanto contraste
        # como dos vecinos alineados. Nunca completar una hilera por espaciado.
        if near[i] < 2:
            if score[z, x] < 19 or small[z, x] > 94:
                continue
            offsets = points-points[i]
            offsets = offsets[np.linalg.norm(offsets, axis=1) < 14]
            if not any(np.min(np.linalg.norm(offsets+q, axis=1)) < 1.1
                       for q in offsets if np.linalg.norm(q) > 3):
                continue
        if core[i] > 6 or near[i] > 8:
            continue
        # Recortar la contribución de sombras y del árbol vecino. Componentes
        # conexos en un radio de 3,5 m alrededor del máximo de contraste.
        pix = lum[z-14:z+15, x-14:x+15]
        threshold = bg[z, x]-max(10, score[z, x]*.56)
        mask = (pix < threshold) & (d2 < 14**2)
        labels, _ = ndi.label(ndi.binary_closing(mask, iterations=1))
        center = labels[14, 14]
        if not center:
            center = np.bincount(labels[d2 <= 9], minlength=2)[1:].argmax()+1
        mask &= labels == center
        if mask.sum() < 33:
            continue
        w = np.where(mask, np.clip((threshold-pix)/score[z, x], 0, 1)/(1+d2/95), 0)
        if w.sum() < 12:
            continue
        w /= w.sum()
        mx, mz = (w*dx).sum(), (w*dz).sum()
        if math.hypot(mx, mz) > 3.6:
            continue
        a, b = dx-mx, dz-mz
        A, B, C = (w*a*a).sum(), (w*a*b).sum(), (w*b*b).sum()
        disc = math.hypot(A-C, 2*B)
        ratio = math.sqrt((A+C+disc)/max(.01, A+C-disc))
        if ratio > 2.2:
            continue
        # Mismo formato de tono y eje que canopy.py. Para el olivo se
        # conserva el verde plateado del modelo, sin tomar el rojo del suelo.
        stretch = min(3, round((ratio-1)*3/.44))
        angle = round(math.atan2(2*B, A-C)*8/math.pi) % 16 if stretch else 0
        tone = max(0, min(7, round(((pix*w).sum()-32)/7)))
        code = tone | (3 << 3) | (stretch << 6) | (angle << 8)
        radius = math.sqrt(mask.sum()/math.pi)/4
        X, Z = points[i] + np.array([mx, mz])/4
        if not shapely.contains_xy(area, X, Z):
            continue
        height = int(core[i] if core[i] >= 2 else near[i] if near[i] >= 2 else 0)
        result.append((X, Z, radius, height, code, score[z, x]))
    return result


def generate(root, grid, shp):
    old = json.loads((root/"trees.json").read_text())
    xy = np.array([p[:2] for p in old])
    term = shapely.Polygon(json.loads((root/"muni.json").read_text())["p"]).buffer(0)
    found, ids, empty = [], [], set()
    for field, area in fields(shp, grid.meta, term):
        rows = candidates(grid, area, xy, empty)
        if rows:
            found.extend(rows)
            ids.extend([field]*len(rows))
    if not found:
        raise ValueError("No hay copas de olivar en el término")
    order = sorted(range(len(found)), key=lambda i: (found[i][3] > 0, found[i][5]), reverse=True)
    tree = cKDTree(np.array(found)[:, :2])
    ignore = set()
    for i in order:
        if i not in ignore:
            ignore.update(k for k in tree.query_ball_point(found[i][:2], 3.56) if k != i)
    keep = [i for i in range(len(found)) if i not in ignore]
    centers = np.array([found[i][:2] for i in keep])
    crown = cKDTree(centers)
    spacing = crown.query(centers, k=2)[0][:, 1]
    measured = []
    for j, i in enumerate(keep):
        x, z, r, h, code, _ = found[i]
        r = min(3.4, r, .51*spacing[j])
        measured.append([round(float(x), 2), round(float(z), 2), round(float(r), 2), h, code])
    # Reconciliar con los máximos LiDAR previos. Fuera de la copa o si hay
    # arbolado alto en el lindero conservar el registro original.
    distance, idx = crown.query(xy)
    drop = []
    for i, (d, j) in enumerate(zip(distance, idx)):
        paired = d <= max(2.82, measured[j][2]*1.28) and old[i][3] <= 7
        aisle = i in empty and d < 5 and old[i][3] <= 4 and len(old[i]) == 4
        if paired or aisle:
            drop.append(old[i][:2])
    group = {}
    for i, rec in zip(keep, measured):
        group.setdefault(str(ids[i]), []).append(rec)
    return {"retirar": drop, "olivar": group}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("shp", type=Path)
    cli.add_argument("--raster", type=Path, default=Path(os.environ.get("PS_RAW", "data/raw_muni"))/"mdsn_v025.tif")
    root = Path(os.environ.get("PS_OUT", "public/data"))
    args = cli.parse_args()
    meta = json.loads((root/"town.json").read_text(encoding="utf-8"))["meta"]
    report = generate(root, Grid(root, meta, args.raster), args.shp)
    rows = [r for f in report["olivar"].values() for r in f]
    print(f'{len(rows)} copas, {len(report["retirar"])} duplicados, {sum(r[3]>0 for r in rows)} con altura')
    with (root/"olivar.json").open("w", encoding="utf-8", newline="\n") as f:
        # Una fila por copa facilita revisar cambios en el inventario.
        f.write(json.dumps(report, separators=(",", ":"), sort_keys=True).replace("],[", "],\n[")+"\n")
