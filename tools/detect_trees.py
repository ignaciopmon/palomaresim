#!/usr/bin/env python3
"""Detecta copas de árboles reales en la ortofoto PNOA y escribe public/data/trees.json.
Cada árbol: [x, z, radio_copa_m]. Se excluyen los tejados (huellas de Catastro).
tools/lidar.py añade después la altura y los árboles que solo ve el LiDAR."""
import json, os
import numpy as np
from scipy import ndimage as ndi
from common import Grid, load_town, D

town = load_town(); G = Grid(town); ppm = G.ppm; half = G.half
img = G.mosaic('ortho_{i}_{j}.jpg')
bmask = G.raster(G.building_parts(town), holes=False)
trees = []
for (R0, R1, C0, C1), (a0, a1, b0, b1), _ in G.blocks(size=1600, halo=int(9 * ppm)):
    a = ndi.gaussian_filter(img[R0:R1, C0:C1].astype(np.float32) / 255, (2.5 * ppm / 5, 2.5 * ppm / 5, 0))   # el ruido por píxel rompe los umbrales
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    s = r + g + b + 1e-6; exg = (2 * g - r - b) / s; lum = s / 3
    # copas claras u oscuras; las sombras tiran a azul
    veg = ((exg > 0.045) & (lum < 0.50) & (g > r * 1.03)) | ((lum < 0.29) & (g > b * 1.0) & (g > r * 0.93))
    veg &= ~bmask[R0:R1, C0:C1]
    veg = ndi.binary_closing(ndi.binary_opening(veg, iterations=max(1, int(0.4 * ppm))), iterations=max(1, int(0.4 * ppm)))
    dist = ndi.distance_transform_edt(veg) / ppm
    sm = ndi.gaussian_filter(dist, 0.4 * ppm)
    mx = (sm == ndi.maximum_filter(sm, size=int(3.2 * ppm))) & (dist > 0.9)
    ys, xs = np.nonzero(mx)
    cand = sorted(((dist[y, x], x, y) for y, x in zip(ys, xs)), reverse=True)
    taken = np.zeros_like(veg)
    for d, x, y in cand:
        if taken[y, x]: continue
        rad = float(min(d * 1.25, 7.0)); R = int(max(rad, 1.6) * ppm)
        yy, xx = np.ogrid[-R:R + 1, -R:R + 1]
        y0, y1, x0, x1 = max(0, y - R), min(veg.shape[0], y + R + 1), max(0, x - R), min(veg.shape[1], x + R + 1)
        taken[y0:y1, x0:x1] |= (yy * yy + xx * xx <= R * R)[(y0 - y + R):(y1 - y + R), (x0 - x + R):(x1 - x + R)]
        if a0 <= y < a1 and b0 <= x < b1:                 # solo los del interior del bloque (el halo es de otro bloque)
            trees.append([round((C0 + x) / ppm - half, 2), round((R0 + y) / ppm - half, 2), round(rad, 2)])
json.dump(trees, open(os.path.join(D, 'trees.json'), 'w'), separators=(',', ':'))
print('árboles detectados', len(trees))
