"""Volúmenes provisionales a partir del LiDAR (MDSn de edificación, malla 2.5 m) para las zonas donde
todavía no hay huellas de Catastro. Dan posición, forma aproximada y altura real; se sustituyen solos
cuando llegan los datos catastrales (solo se generan donde no hay ninguna parte de Catastro cerca)."""
import os
import numpy as np
import tifffile
from pyproj import Transformer
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from shapely.geometry import box, Polygon, MultiPolygon
from shapely.ops import unary_union

def _poly_from_mask(m, x0, z0, res):
    rects = []
    for r in range(m.shape[0]):
        row = m[r]; c = 0; n = row.size
        while c < n:
            if row[c]:
                c1 = c
                while c1 < n and row[c1]: c1 += 1
                rects.append(box(x0 + c * res, z0 + r * res, x0 + c1 * res, z0 + (r + 1) * res)); c = c1
            else: c += 1
    if not rects: return None
    g = unary_union(rects).buffer(1.3, join_style=2).buffer(-1.3, join_style=2).simplify(1.4)
    if isinstance(g, MultiPolygon): g = max(g.geoms, key=lambda q: q.area)
    if g.is_empty or g.area < 18: return None
    rect = g.minimum_rotated_rectangle
    if rect.area > 0 and g.area / rect.area > 0.76: g = rect
    return g

def massing(blds, ground, RAW, OX, OY, HALF, roads=(), res=1.25, avail=None, tile=400):
    fn = os.path.join(RAW, 'mdsn_e025.tif')
    if not os.path.exists(fn): return []
    t = tifffile.TiffFile(fn); a = t.asarray().astype(np.float32); p = t.pages[0]
    sx, sy = p.tags['ModelPixelScaleTag'].value[:2]; tx, ty = p.tags['ModelTiepointTag'].value[3:5]
    T = Transformer.from_crs(25829, 25830, always_xy=True)
    n = int(2 * HALF / res); xs = -HALF + (np.arange(n) + 0.5) * res
    gx, gz = np.meshgrid(xs, xs); e, nn = T.transform(gx + OX, -gz + OY)
    c = np.clip(((np.asarray(e) - tx) / sx).astype(int), 0, a.shape[1] - 1)
    r = np.clip(((ty - np.asarray(nn)) / sy).astype(int), 0, a.shape[0] - 1)
    E = a[r, c]
    cat = Image.new('L', (n, n), 0); d = ImageDraw.Draw(cat)
    for b in blds:
        for part in b['parts']:
            if len(part['p']) >= 3: d.polygon([((x + HALF) / res, (z + HALF) / res) for x, z in part['p']], fill=255)
    near = ndi.binary_dilation(np.asarray(cat) > 0, iterations=int(6 / res))
    # las calles reales (ejes de OSM) nunca quedan tapadas por un volumen provisional
    rd = Image.new('L', (n, n), 0); dr = ImageDraw.Draw(rd)
    W = {'secondary': 9, 'tertiary': 8.5, 'residential': 7.5, 'unclassified': 7.5, 'living_street': 7, 'service': 5.5, 'pedestrian': 5, 'footway': 3, 'track': 4}
    for r_ in roads:
        w = W.get(r_['k'])
        if w and len(r_['p']) >= 2:
            dr.line([((x + HALF) / res, (z + HALF) / res) for x, z in r_['p']], fill=255, width=max(1, int(round(w / res))))
    mask = (E >= 2.5) & ~near & ~(np.asarray(rd) > 0)
    # solo dentro del término municipal (con margen) y donde hay tesela con detalle
    zone = Image.new('L', (n, n), 0); dz = ImageDraw.Draw(zone)
    mf = os.path.join(RAW, 'muni_local.json')
    if os.path.exists(mf):
        import json
        from shapely.geometry import Polygon as _P
        mp = _P(json.load(open(mf))['p']).buffer(250)
        dz.polygon([((x + HALF) / res, (z + HALF) / res) for x, z in mp.exterior.coords], fill=255)
        mask &= np.asarray(zone) > 0
    if avail is not None:
        av = np.zeros((n, n), bool); k = tile / res; T_ = int(round(2 * HALF / tile))
        for i, j in avail: av[int((T_ - 1 - j) * k):int((T_ - j) * k), int(i * k):int((i + 1) * k)] = True
        mask &= av
    mask = ndi.binary_closing(ndi.binary_opening(mask, iterations=1), iterations=1)
    lab, nl = ndi.label(mask)
    out = []
    for k, sl in enumerate(ndi.find_objects(lab), 1):
        sub = lab[sl] == k
        if sub.sum() * res * res < 30: continue
        band = np.clip(np.round(E[sl] / 3.1), 1, 6).astype(int)
        z0 = -HALF + sl[0].start * res; x0 = -HALF + sl[1].start * res
        parts = []
        for f in np.unique(band[sub]):
            m2 = sub & (band == f)
            l2, n2 = ndi.label(m2)
            for q in range(1, n2 + 1):
                piece = l2 == q
                if piece.sum() * res * res < 16: continue
                g = _poly_from_mask(piece, x0, z0, res)
                if g is None: continue
                pts = [[round(x, 2), round(z, 2)] for x, z in list(g.exterior.coords)[:-1]]
                if len(pts) >= 3: parts.append({'f': int(f), 'p': pts})
        if not parts: continue
        gs = [ground(x, z) for pt in parts for x, z in pt['p']]
        out.append({'id': f'LIDAR{len(out):05d}', 'use': 'residential', 'year': 0, 'lidar': 1, 'parts': parts,
                    'g0': round(min(gs), 2), 'g1': round(max(gs), 2)})
    return out
