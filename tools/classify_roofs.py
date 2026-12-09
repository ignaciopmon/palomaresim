#!/usr/bin/env python3
"""Clasifica la cubierta de cada cuerpo edificado a partir del color real en la ortofoto:
1 = tejado de teja (rojizo/pardo), 0 = azotea plana (gris/blanca, lleva pretil).
Escribe public/data/roofs.json: {refcat: [tipo por parte, en el orden de town.json]}."""
import json, os
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
D = os.path.join(ROOT, 'public', 'data')
town = json.load(open(os.path.join(D, 'town.json'), encoding='utf-8'))
m = town['meta']; half = m['half']; T = m['tiles']; S = m['tile']
tp = Image.open(os.path.join(D, 'ortho_0_0.jpg')).size[0]; ppm = tp / S; N = tp * T
mos = Image.new('RGB', (N, N))
for i in range(T):
    for j in range(T):
        mos.paste(Image.open(os.path.join(D, f'ortho_{i}_{j}.jpg')), (i * tp, (T - 1 - j) * tp))
a = np.asarray(mos).astype(np.float32)
out = {}; nt = nf = 0
for b in town['buildings']:
    row = []
    for part in b['parts']:
        p = part['p']; k = 0
        if part['f'] > 0 and len(p) >= 3:
            xs = [(q[0] + half) * ppm for q in p]; ys = [(q[1] + half) * ppm for q in p]
            x0, x1, y0, y1 = int(max(0, min(xs))), int(min(N, max(xs) + 1)), int(max(0, min(ys))), int(min(N, max(ys) + 1))
            if x1 > x0 and y1 > y0:
                mk = Image.new('L', (x1 - x0, y1 - y0), 0)
                ImageDraw.Draw(mk).polygon([(x - x0, y - y0) for x, y in zip(xs, ys)], fill=1)
                sel = np.asarray(mk) > 0
                if sel.sum() > 8:
                    px = a[y0:y1, x0:x1][sel]
                    r, g, bl = np.median(px, axis=0)
                    k = 1 if (r > g * 1.12 and r > bl * 1.25) else 0
        row.append(k); nt += k; nf += 1 - k
    out[b['id']] = row
json.dump(out, open(os.path.join(D, 'roofs.json'), 'w'), separators=(',', ':'))
print('teja', nt, 'azotea', nf)
