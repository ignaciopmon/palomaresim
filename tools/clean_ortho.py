#!/usr/bin/env python3
"""Suelo del juego = ortofoto real, quitando los vehículos «pintados» en la calzada.
Conserva marcas viales y pasos de cebra (trazos finos) y elimina manchas del tamaño de un coche.
Escribe public/data/ground_i_j.jpg (los tejados siguen usando ortho_i_j.jpg)."""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
D = os.path.join(ROOT, 'public', 'data')
town = json.load(open(os.path.join(D, 'town.json'), encoding='utf-8'))
m = town['meta']; half = m['half']; T = m['tiles']; S = m['tile']
tp = Image.open(os.path.join(D, 'ortho_0_0.jpg')).size[0]; ppm = tp / S; N = tp * T
mos = Image.new('RGB', (N, N))
for i in range(T):
    for j in range(T):
        mos.paste(Image.open(os.path.join(D, f'ortho_{i}_{j}.jpg')), (i * tp, (T - 1 - j) * tp))
a = np.asarray(mos).astype(np.float32) / 255

def raster(polys, grow=0.0):
    im = Image.new('L', (N, N), 0); d = ImageDraw.Draw(im)
    for pl in polys:
        d.polygon([((p[0] + half) * ppm, (p[1] + half) * ppm) for p in pl['p']], fill=255)
        for h in pl.get('h', []):
            d.polygon([((p[0] + half) * ppm, (p[1] + half) * ppm) for p in h], fill=0)
    r = np.asarray(im) > 0
    return ndi.binary_dilation(r, iterations=int(grow * ppm)) if grow > 0 else r

public = raster(town['roadway']) | raster(town['sidewalks'])
zone = ndi.binary_dilation(public, iterations=int(1.0 * ppm))   # todo el espacio público

# fondo local de la calzada: mediana a 1 m/px sobre píxeles de espacio público
k = int(ppm); n2 = N // k
small = a[:n2 * k, :n2 * k].reshape(n2, k, n2, k, 3).mean(axis=(1, 3))
pub_s = public[:n2 * k, :n2 * k].reshape(n2, k, n2, k).mean(axis=(1, 3)) > 0.6
idx = ndi.distance_transform_edt(~pub_s, return_distances=False, return_indices=True)
filled = small[idx[0], idx[1]]
bg_s = np.stack([ndi.median_filter(filled[..., c], size=11) for c in range(3)], axis=-1)
bg = np.asarray(Image.fromarray((bg_s * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC)).astype(np.float32) / 255

# otros años del PNOA (2019 y 2016): lo que cambia entre vuelos es transitorio (vehículos)
RAW = os.path.join(ROOT, 'data', 'raw')
def year(y):
    mo = Image.new('RGB', (N, N))
    for i in range(T):
        for j in range(T):
            mo.paste(Image.open(os.path.join(RAW, f'ortho{y}_{i}_{j}.jpg')).resize((tp, tp)), (i * tp, (T - 1 - j) * tp))
    v = np.asarray(mo).astype(np.float32) / 255
    for c in range(3):                                   # igualar radiometría a la ortofoto actual
        v[..., c] = (v[..., c] - v[..., c][zone].mean()) / (v[..., c][zone].std() + 1e-6) * a[..., c][zone].std() + a[..., c][zone].mean()
    return np.clip(v, 0, 1)
others = [year(y) for y in (2019, 2016)]
bl = lambda v: ndi.gaussian_filter(v, (1.2, 1.2, 0))
d_cur = np.abs(bl(a) - bg).max(axis=2)
d_oth = [ndi.gaussian_filter(np.abs(bl(o) - bg).max(axis=2), 2.0) for o in others]
d_min = np.minimum(*d_oth)
cand = (d_cur > 0.09) & zone & (d_min < d_cur - 0.045)
r = int(0.4 * ppm); yy, xx = np.ogrid[-r:r + 1, -r:r + 1]; disk = yy * yy + xx * xx <= r * r
blobs = ndi.binary_opening(cand, structure=disk)
lab, nl = ndi.label(blobs)
sizes = ndi.sum(blobs, lab, index=np.arange(1, nl + 1)) / (ppm * ppm)
keep = np.zeros(nl + 1, bool); keep[1:] = (sizes > 1.5) & (sizes < 60)
cars = ndi.binary_dilation(keep[lab], iterations=int(0.5 * ppm)) & zone
pick = (d_oth[0] <= d_oth[1])[..., None]
bg = np.where(pick, others[0], others[1])               # el año más parecido al pavimento
soft = ndi.gaussian_filter(cars.astype(np.float32), 1.2)[..., None]
out = a * (1 - soft) + bg * soft
img = Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8))
for i in range(T):
    for j in range(T):
        img.crop((i * tp, (T - 1 - j) * tp, (i + 1) * tp, (T - j) * tp)).save(os.path.join(D, f'ground_{i}_{j}.jpg'), quality=88, optimize=True)
print('vehículos borrados:', int(keep.sum()), ' superficie', round(float(cars.sum()) / ppm / ppm), 'm²')
if len(sys.argv) > 1:
    x, z, R = 32, -258, 45
    img.crop((int((x - R + half) * ppm), int((z - R + half) * ppm), int((x + R + half) * ppm), int((z + R + half) * ppm))).resize((1000, 1000), Image.LANCZOS).save(sys.argv[1])
