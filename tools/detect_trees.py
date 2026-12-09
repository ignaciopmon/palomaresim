#!/usr/bin/env python3
"""Detecta copas de árboles reales en la ortofoto PNOA y escribe public/data/trees.json.
Cada árbol: [x, z, radio_copa_m]. Se excluyen los tejados. tools/lidar.py añade después la altura
y los árboles que solo ve el LiDAR."""
import json, os
import numpy as np
from scipy import ndimage as ndi
from common import Grid, PolyIndex, load_town, D

town = load_town(); G = Grid(town); ppm = G.ppm; half = G.half
bI = PolyIndex(G.building_parts(town))
trees = []
for (i, j), (R0, R1, C0, C1), (a0, a1, b0, b1) in G.tiles(halo_m=9):
    a = ndi.gaussian_filter(G.window('ortho_{i}_{j}.jpg', R0, R1, C0, C1).astype(np.float32) / 255, (0.5 * ppm, 0.5 * ppm, 0))
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    s = r + g + b + 1e-6; exg = (2 * g - r - b) / s; lum = s / 3
    veg = ((exg > 0.045) & (lum < 0.50) & (g > r * 1.03)) | ((lum < 0.29) & (g > b * 1.0) & (g > r * 0.93)) & (lum > 0.02)
    veg &= ~G.raster(bI, R0, R1, C0, C1, holes=False)
    it = max(1, int(0.4 * ppm)); veg = ndi.binary_closing(ndi.binary_opening(veg, iterations=it), iterations=it)
    dist = ndi.distance_transform_edt(veg) / ppm
    sm = ndi.gaussian_filter(dist, 0.4 * ppm)
    mx = (sm == ndi.maximum_filter(sm, size=int(3.2 * ppm))) & (dist > 0.9)
    ys, xs = np.nonzero(mx)
    taken = np.zeros_like(veg)
    for d, x, y in sorted(((dist[y, x], x, y) for y, x in zip(ys, xs)), reverse=True):
        if taken[y, x]: continue
        rad = float(min(d * 1.25, 7.0)); R = int(max(rad, 1.6) * ppm)
        yy, xx = np.ogrid[-R:R + 1, -R:R + 1]
        y0, y1, x0, x1 = max(0, y - R), min(veg.shape[0], y + R + 1), max(0, x - R), min(veg.shape[1], x + R + 1)
        taken[y0:y1, x0:x1] |= (yy * yy + xx * xx <= R * R)[(y0 - y + R):(y1 - y + R), (x0 - x + R):(x1 - x + R)]
        if a0 <= y < a1 and b0 <= x < b1: trees.append([round((C0 + x) / ppm - half, 2), round((R0 + y) / ppm - half, 2), round(rad, 2)])
json.dump(trees, open(os.path.join(D, 'trees.json'), 'w'), separators=(',', ':'))
print('árboles detectados', len(trees))
