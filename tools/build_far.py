#!/usr/bin/env python3
"""Paisaje lejano: ortofoto y relieve a baja resolución en 6 × 6 km alrededor del pueblo,
para que el horizonte sea el real (cornisa del Aljarafe, vega del Guadalquivir).
Escribe public/data/far.jpg y far.bin (malla de alturas Float32, 61 × 61, celda de 100 m)."""
import os, json
import numpy as np, tifffile
from PIL import Image
from pyproj import Transformer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, os.environ.get('PS_RAW', 'data/raw_full'))
D = os.path.join(ROOT, os.environ.get('PS_OUT', 'public/data'))
town = json.load(open(os.path.join(D, 'town.json'), encoding='utf-8'))
OX, OY = town['meta']['origin']
HALF, CELL = 3000, 100

Image.open(os.path.join(RAW, 'far.jpg')).convert('RGB').resize((2048, 2048), Image.LANCZOS).save(
    os.path.join(D, 'far.jpg'), quality=82, optimize=True)
t = tifffile.TiffFile(os.path.join(RAW, 'far_dem.tif'))
a = t.asarray().astype(np.float32)
p = t.pages[0]
sx, sy = p.tags['ModelPixelScaleTag'].value[:2]
lon0, lat0 = p.tags['ModelTiepointTag'].value[3:5]
n = 2 * HALF // CELL + 1
xs = np.linspace(-HALF, HALF, n)
gx, gz = np.meshgrid(xs, xs)
lon, lat = Transformer.from_crs(25829, 4258, always_xy=True).transform(gx + OX, -gz + OY)
c = np.clip(((np.asarray(lon) - lon0) / sx).astype(int), 0, a.shape[1] - 1)
r = np.clip(((lat0 - np.asarray(lat)) / sy).astype(int), 0, a.shape[0] - 1)
h = a[r, c]
h[h < -50] = 0
h.astype(np.float32).tofile(os.path.join(D, 'far.bin'))
print('paisaje lejano', n, 'x', n, f'{h.min():.0f}–{h.max():.0f} m')
