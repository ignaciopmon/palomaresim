#!/usr/bin/env python3
"""Suelo del juego = ortofoto real, quitando los vehículos «pintados» en el espacio público y aclarando
las sombras pintadas. Compara con otros vuelos del PNOA (2019, 2016): lo que cambia entre años es
transitorio y se sustituye por el año más parecido al pavimento; marcas viales y árboles se conservan.
Escribe public/data/ground_i_j.jpg (sirve también para texturizar los tejados)."""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from common import Grid, PolyIndex, load_town, RAW, D

town = load_town(); G = Grid(town); ppm = G.ppm
pubI = PolyIndex(list(town['roadway']) + list(town['sidewalks']))
YEARS = [y for y in (2019, 2016)]
# estadística global (muestra de teselas) para igualar la radiometría de cada vuelo a la ortofoto actual
acc = {k: [] for k in ['cur'] + YEARS}
for n, ((i, j), (R0, R1, C0, C1), _) in enumerate(G.tiles()):
    if n % 5: continue
    pub = G.raster(pubI, R0, R1, C0, C1)[::4, ::4]
    if pub.sum() < 500: continue
    acc['cur'].append(G.window('ortho_{i}_{j}.jpg', R0, R1, C0, C1)[::4, ::4][pub])
    for y in YEARS: acc[y].append(G.window('ortho%d_{i}_{j}.jpg' % y, R0, R1, C0, C1)[::4, ::4][pub])
st = {}
for k, v in acc.items():
    a = np.concatenate(v).astype(np.float32) / 255 if v else np.full((1, 3), 0.5, np.float32); st[k] = (a.mean(0), a.std(0) + 1e-6)
gains = [(st['cur'][1] / st[y][1], st['cur'][0] - st[y][0] * st['cur'][1] / st[y][1]) for y in YEARS]
G_LUM = float(np.median(np.concatenate(acc['cur']).astype(np.float32).mean(axis=1) / 255)) if acc['cur'] else 0.45
rr = int(0.4 * ppm); yy, xx = np.ogrid[-rr:rr + 1, -rr:rr + 1]; disk = yy * yy + xx * xx <= rr * rr
k = max(1, int(round(ppm))); ncar = 0; area = 0.0
for (i, j), (R0, R1, C0, C1), (a0, a1, b0, b1) in G.tiles(halo_m=12):
    cur = G.window('ortho_{i}_{j}.jpg', R0, R1, C0, C1)
    pub = G.raster(pubI, R0, R1, C0, C1)
    if not pub[a0:a1, b0:b1].any():
        G.save_tile(cur[a0:a1, b0:b1], 'ground_{i}_{j}.jpg', i, j); continue
    z = ndi.binary_dilation(pub, iterations=int(1.0 * ppm))
    a = cur.astype(np.float32) / 255
    oth = [np.clip(G.window('ortho%d_{i}_{j}.jpg' % y, R0, R1, C0, C1).astype(np.float32) / 255 * g + o, 0, 1) for y, (g, o) in zip(YEARS, gains)]
    h2, w2 = a.shape[0] // k, a.shape[1] // k
    small = a[:h2 * k, :w2 * k].reshape(h2, k, w2, k, 3).mean(axis=(1, 3))
    ps = pub[:h2 * k, :w2 * k].reshape(h2, k, w2, k).mean(axis=(1, 3)) > 0.6
    if ps.any():
        idx = ndi.distance_transform_edt(~ps, return_distances=False, return_indices=True); small = small[idx[0], idx[1]]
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
    G.save_tile((np.clip(res[a0:a1, b0:b1], 0, 1) * 255).astype(np.uint8), 'ground_{i}_{j}.jpg', i, j)
    ncar += int(keep.sum()); area += float(cars[a0:a1, b0:b1].sum()) / ppm / ppm
print('teselas', len(G.avail), ' vehículos borrados ≈', ncar, ' superficie', round(area), 'm²')
