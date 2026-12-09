#!/usr/bin/env python3
"""Suelo del juego = ortofoto real, quitando los vehículos «pintados» en el espacio público.
Compara con otros vuelos del PNOA (2019, 2016): lo que cambia entre años es transitorio y se sustituye
por el año más parecido al pavimento; marcas viales, pasos de cebra y árboles se conservan.
Escribe public/data/ground_i_j.jpg (los tejados siguen usando ortho_i_j.jpg)."""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from common import Grid, load_town, RAW, D

town = load_town(); G = Grid(town); ppm = G.ppm
cur = G.mosaic('ortho_{i}_{j}.jpg')
years = [G.mosaic('ortho%d_{i}_{j}.jpg' % y, RAW) for y in (2019, 2016)]
public = G.raster(town['roadway']) | G.raster(town['sidewalks'])
zone = ndi.binary_dilation(public, iterations=int(1.0 * ppm))
# igualar la radiometría de cada año a la ortofoto actual (estadística global sobre una muestra del espacio público)
sel = zone[::4, ::4]
def stats(a): v = a[::4, ::4][sel].astype(np.float32) / 255; return v.mean(0), v.std(0) + 1e-6
m0, s0 = stats(cur); gains = []
for y in years: m, s = stats(y); gains.append((s0 / s, m0 - m * s0 / s))
out = cur.copy(); ncar = 0; area = 0.0
G_LUM = float(np.median(cur[::4, ::4][public[::4, ::4]].astype(np.float32).mean(axis=1) / 255))   # tono típico del pavimento
rr = int(0.4 * ppm); yy, xx = np.ogrid[-rr:rr + 1, -rr:rr + 1]; disk = yy * yy + xx * xx <= rr * rr
k = max(1, int(round(ppm)))
for (R0, R1, C0, C1), (a0, a1, b0, b1), (r0, r1, c0, c1) in G.blocks(size=1600, halo=int(12 * ppm)):
    z = zone[R0:R1, C0:C1]
    if not z.any(): continue
    a = cur[R0:R1, C0:C1].astype(np.float32) / 255
    oth = [np.clip(y[R0:R1, C0:C1].astype(np.float32) / 255 * g + o, 0, 1) for y, (g, o) in zip(years, gains)]
    pub = public[R0:R1, C0:C1]
    # fondo local del pavimento: mediana a ~1 m/px sobre píxeles públicos
    h2, w2 = a.shape[0] // k, a.shape[1] // k
    small = a[:h2 * k, :w2 * k].reshape(h2, k, w2, k, 3).mean(axis=(1, 3))
    ps = pub[:h2 * k, :w2 * k].reshape(h2, k, w2, k).mean(axis=(1, 3)) > 0.6
    if ps.any():
        idx = ndi.distance_transform_edt(~ps, return_distances=False, return_indices=True)
        small = small[idx[0], idx[1]]
    bgs = np.stack([ndi.median_filter(small[..., c], size=11) for c in range(3)], axis=-1)
    bg = np.asarray(Image.fromarray((bgs * 255).astype(np.uint8)).resize((a.shape[1], a.shape[0]), Image.BICUBIC)).astype(np.float32) / 255
    bl = lambda v: ndi.gaussian_filter(v, (1.2, 1.2, 0))
    d_cur = np.abs(bl(a) - bg).max(axis=2)
    d_oth = [ndi.gaussian_filter(np.abs(bl(o) - bg).max(axis=2), 2.0) for o in oth]
    cand = (d_cur > 0.09) & z & (np.minimum(*d_oth) < d_cur - 0.045)
    blobs = ndi.binary_opening(cand, structure=disk)
    lab, nl = ndi.label(blobs)
    sizes = ndi.sum(blobs, lab, index=np.arange(1, nl + 1)) / (ppm * ppm) if nl else np.zeros(0)
    keep = np.zeros(nl + 1, bool); keep[1:] = (sizes > 1.5) & (sizes < 60)
    cars = ndi.binary_dilation(keep[lab], iterations=int(0.5 * ppm)) & z
    rep = np.where((d_oth[0] <= d_oth[1])[..., None], oth[0], oth[1])
    soft = ndi.gaussian_filter(cars.astype(np.float32), 1.2)[..., None]
    res = a * (1 - soft) + rep * soft
    # sombras pintadas en la ortofoto: se aclaran hasta el tono del pavimento (el juego ya proyecta las suyas)
    lum = ndi.gaussian_filter(res.mean(axis=2), 0.6 * ppm)
    target = np.maximum(bg.mean(axis=2), G_LUM * 0.85)
    shadow = pub & (lum < 0.72 * target)
    gain = np.clip(target / np.maximum(lum, 0.04), 1.0, 2.3)
    sfs = ndi.gaussian_filter(shadow.astype(np.float32), 0.5 * ppm)[..., None]
    res = res * (1 + (gain[..., None] - 1) * sfs * 0.85)
    out[r0:r1, c0:c1] = (np.clip(res[a0:a1, b0:b1], 0, 1) * 255).astype(np.uint8)
    ncar += int(keep.sum()); area += float(cars[a0:a1, b0:b1].sum()) / ppm / ppm
G.save_tiles(out, 'ground_{i}_{j}.jpg')
print('vehículos borrados ≈', ncar, ' superficie', round(area), 'm²')
if len(sys.argv) > 1:
    x, z, R = float(sys.argv[2]), float(sys.argv[3]), 60
    Image.fromarray(out).crop((int((x - R + G.half) * ppm), int((z - R + G.half) * ppm), int((x + R + G.half) * ppm), int((z + R + G.half) * ppm))).resize((900, 900), Image.LANCZOS).save(sys.argv[1])
