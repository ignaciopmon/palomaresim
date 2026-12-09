#!/usr/bin/env python3
"""Detecta copas de árboles reales en la ortofoto PNOA y escribe public/data/trees.json.
Cada árbol: [x, z, radio_copa_m]. Se excluyen los tejados (huellas de Catastro)."""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
D = os.path.join(ROOT, 'public', 'data')
town = json.load(open(os.path.join(D, 'town.json'), encoding='utf-8'))
m = town['meta']; half = m['half']; T = m['tiles']; S = m['tile']
tile_px = Image.open(os.path.join(D, 'ortho_0_0.jpg')).size[0]
ppm = tile_px / S; N = tile_px * T
mos = Image.new('RGB', (N, N))
for i in range(T):
    for j in range(T):
        mos.paste(Image.open(os.path.join(D, f'ortho_{i}_{j}.jpg')), (i * tile_px, (T - 1 - j) * tile_px))
a = np.asarray(mos).astype(np.float32) / 255
a = ndi.gaussian_filter(a, (2.5, 2.5, 0))        # el ruido por píxel rompe los umbrales de color
r, g, b = a[..., 0], a[..., 1], a[..., 2]
s = r + g + b + 1e-6
exg = (2 * g - r - b) / s                      # exceso de verde normalizado
lum = s / 3
veg = ((exg > 0.045) & (lum < 0.50) & (g > r * 1.03)) | ((lum < 0.29) & (g > b * 1.0) & (g > r * 0.93))   # copas claras u oscuras; las sombras tiran a azul
# fuera de edificios
bm = Image.new('L', (N, N), 0); dr = ImageDraw.Draw(bm)
px = lambda p: ((p[0] + half) * ppm, (p[1] + half) * ppm)
for bd in town['buildings']:
    for part in bd['parts']:
        if part['f'] > 0 and len(part['p']) >= 3:
            dr.polygon([px(p) for p in part['p']], fill=255)
veg &= np.asarray(bm) == 0
veg = ndi.binary_opening(veg, iterations=2)
veg = ndi.binary_closing(veg, iterations=2)
dist = ndi.distance_transform_edt(veg) / ppm          # metros hasta el borde de la mancha
sm = ndi.gaussian_filter(dist, 2.0)
mx = (sm == ndi.maximum_filter(sm, size=int(3.2 * ppm))) & (dist > 0.9)
ys, xs = np.nonzero(mx)
cand = sorted(((dist[y, x], x, y) for y, x in zip(ys, xs)), reverse=True)
trees = []
taken = np.zeros_like(veg)
for d, x, y in cand:
    if taken[y, x]:
        continue
    rad = float(min(d * 1.25, 7.0))
    R = int(max(rad, 1.6) * ppm)
    yy, xx = np.ogrid[-R:R + 1, -R:R + 1]
    y0, y1, x0, x1 = max(0, y - R), min(N, y + R + 1), max(0, x - R), min(N, x + R + 1)
    disk = (yy * yy + xx * xx <= R * R)[(y0 - y + R):(y1 - y + R), (x0 - x + R):(x1 - x + R)]
    taken[y0:y1, x0:x1] |= disk
    trees.append([round(x / ppm - half, 2), round(y / ppm - half, 2), round(rad, 2)])
json.dump(trees, open(os.path.join(D, 'trees.json'), 'w'), separators=(',', ':'))
print('árboles detectados', len(trees))
if len(sys.argv) > 2:
    Image.fromarray((veg * 255).astype(np.uint8)).crop((int((half - 60) * ppm), int((half - 80) * ppm), int((half + 180) * ppm), int((half + 120) * ppm))).save(sys.argv[2])
if len(sys.argv) > 1:                                   # imagen de depuración
    im = mos.copy(); d2 = ImageDraw.Draw(im)
    for x, z, rad in trees:
        cx, cy = (x + half) * ppm, (z + half) * ppm; R = rad * ppm
        d2.ellipse([cx - R, cy - R, cx + R, cy + R], outline=(255, 40, 40), width=2)
    im.crop((int((half - 60) * ppm), int((half - 80) * ppm), int((half + 180) * ppm), int((half + 120) * ppm))).save(sys.argv[1])
