#!/usr/bin/env python3
"""Alturas REALES a partir del LiDAR del PNOA (IGN, wcs-mds.idee.es):
  - mdsn_e025: altura normalizada de edificación (m sobre el terreno, malla 2.5 m)
  - mdsn_v025: altura normalizada de vegetación
Escribe public/data/heights.json  {refcat: [altura_m | null por parte]}
y añade altura a los árboles de public/data/trees.json ([x, z, radio, altura])."""
import json, os, math
import numpy as np
import tifffile
from pyproj import Transformer
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, os.environ.get('PS_RAW', 'data/raw')); D = os.path.join(ROOT, os.environ.get('PS_OUT', 'public/data'))
town = json.load(open(os.path.join(D, 'town.json'), encoding='utf-8'))
OX, OY = town['meta']['origin']; half = town['meta']['half']
T = Transformer.from_crs(25829, 25830, always_xy=True)

def load(name):
    t = tifffile.TiffFile(os.path.join(RAW, name + '.tif')); a = t.asarray().astype(np.float32); p = t.pages[0]
    sx, sy = p.tags['ModelPixelScaleTag'].value[:2]; x0, y0 = p.tags['ModelTiepointTag'].value[3:5]
    return a, sx, sy, x0, y0

RES = 0.5 if half <= 700 else 1.0      # en mapas grandes, 1 m (el LiDAR nativo es de 2,5 m)
def resample(name, res=RES):
    """Remuestrea el ráster (UTM30) a una malla local de `res` m (vecino más próximo: son alturas enteras)."""
    a, sx, sy, x0, y0 = load(name)
    n = int(2 * half / res)
    xs = -half + (np.arange(n) + 0.5) * res
    gx, gz = np.meshgrid(xs, xs)
    e, nn = T.transform(gx + OX, -gz + OY)
    c = np.clip(((np.asarray(e) - x0) / sx).astype(int), 0, a.shape[1] - 1)
    r = np.clip(((y0 - np.asarray(nn)) / sy).astype(int), 0, a.shape[0] - 1)
    return a[r, c], res, n

E_, res, n = resample('mdsn_e025')
V_, _, _ = resample('mdsn_v025')
px = lambda p: ((p[0] + half) / res, (p[1] + half) / res)

out = {}; ok = fb = 0; diffs = []
bmask = Image.new('L', (n, n), 0); bd = ImageDraw.Draw(bmask)
for b in town['buildings']:
    row = []
    for part in b['parts']:
        h = None
        if part['f'] > 0 and len(part['p']) >= 3:
            pts = [px(q) for q in part['p']]
            bd.polygon(pts, fill=255)
            xs = [q[0] for q in pts]; ys = [q[1] for q in pts]
            x0, x1, y0, y1 = int(max(0, min(xs))), int(min(n, max(xs) + 1)), int(max(0, min(ys))), int(min(n, max(ys) + 1))
            if x1 > x0 and y1 > y0:
                mk = Image.new('L', (x1 - x0, y1 - y0), 0)
                ImageDraw.Draw(mk).polygon([(x - x0, y - y0) for x, y in pts], fill=1)
                sel = np.asarray(mk) > 0
                vals = E_[y0:y1, x0:x1][sel]
                vals = vals[vals > 1.5]
                area = sel.sum() * res * res
                if vals.size * res * res >= max(4.0, 0.35 * area):        # suficiente cobertura LiDAR
                    hh = float(np.percentile(vals, 60))
                    f = part['f']
                    if f * 2.2 <= hh <= f * 5.0 + 3:                      # coherente con las plantas de Catastro
                        h = round(hh, 1); diffs.append(hh - f * 3.1)
            ok += h is not None; fb += h is None
        row.append(h)
    out[b['id']] = row
json.dump(out, open(os.path.join(D, 'heights.json'), 'w'), separators=(',', ':'))
print(f'partes con altura LiDAR {ok}, sin ella (se usa plantas×3.1) {fb};  LiDAR − plantas×3.1: media {np.mean(diffs):+.2f} m, σ {np.std(diffs):.2f}')

# ---- árboles: altura real + los que la ortofoto no vio
tp = os.path.join(D, 'trees.json')
trees = [t[:3] for t in json.load(open(tp))] if os.path.exists(tp) else []
bm = np.asarray(bmask) > 0
V = np.where(bm, 0, V_)
def vh(x, z, r):
    i, j = int((x + half) / res), int((z + half) / res); k = max(1, int(r / res))
    w = V[max(0, j - k):j + k + 1, max(0, i - k):i + k + 1]
    return float(w.max()) if w.size else 0.0
for t in trees:
    h = vh(t[0], t[1], max(1.2, t[2]))
    t.append(round(h, 1) if h >= 2 else 0)
AV = {tuple(t) for t in town['meta']['avail']} if town['meta'].get('avail') else None; TS = town['meta']['tile']
# máximos locales de vegetación ≥ 3 m sin árbol detectado cerca
sm = ndi.gaussian_filter(V, 1.5 / res)
mx = (sm == ndi.maximum_filter(sm, size=int(5 / res))) & (V >= 3)
have = np.zeros((n, n), bool)
for x, z, r, h in trees:
    i, j = int((x + half) / res), int((z + half) / res); k = int(max(3.0, r + 1.5) / res)
    have[max(0, j - k):j + k + 1, max(0, i - k):i + k + 1] = True
add = 0
lab, nl = ndi.label(V >= 2)
for j, i in zip(*np.nonzero(mx & ~have)):
    x, z = (i + 0.5) * res - half, (j + 0.5) * res - half
    if AV is not None and (int((x + half) // TS), int((half - z) // TS)) not in AV: continue      # solo donde hay tesela con detalle
    h = float(V[j, i]); rad = min(6.0, max(1.5, h * 0.42))
    k = int(3.5 / res); have[max(0, j - k):j + k + 1, max(0, i - k):i + k + 1] = True
    trees.append([round(x, 2), round(z, 2), round(rad, 2), round(h, 1)]); add += 1
json.dump(trees, open(tp, 'w'), separators=(',', ':'))
hs = [t[3] for t in trees if t[3] > 0]
print(f'árboles {len(trees)} (añadidos por LiDAR {add}); con altura LiDAR {len(hs)}, mediana {np.median(hs):.1f} m')

# comprobación de hitos
for name, (x, z) in {'torre iglesia': (92.2, 10.5), 'torre Ayuntamiento': (20, 7), 'torre Ulloa': (28, 44.6)}.items():
    i, j = int((x + half) / res), int((z + half) / res); w = E_[j - 8:j + 9, i - 8:i + 9]
    print(f'  {name}: LiDAR máx en ±4 m = {w.max():.0f} m')
