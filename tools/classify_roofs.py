#!/usr/bin/env python3
"""Clasifica la cubierta de cada cuerpo edificado por su color real en la ortofoto:
1 = tejado de teja (rojizo/pardo), 0 = azotea plana (gris/blanca, lleva pretil).
Escribe public/data/roofs.json: {refcat: [código por parte, en el orden de town.json]}.
Código = tipo + 2 × color, con el color mediano de la cubierta en la ortofoto en RGB555
((r>>3)<<10 | (g>>3)<<5 | b>>3): sirve para teñir las cubiertas procedurales (src/roofs.js)
sin pegar la foto. Un código 0 o 1 (sin color) se sigue entendiendo como antes."""
import json, os
import numpy as np
from PIL import Image, ImageDraw
from common import Grid, load_town, D

town = load_town(); G = Grid(town); N = G.N; k = G.ppm; h = G.half
out = {}; nt = nf = 0
# ordenados por posición para aprovechar la caché de teselas
order = sorted(range(len(town['buildings'])), key=lambda q: (int((town['buildings'][q]['parts'][0]['p'][0][0] + h) // G.S), int((town['buildings'][q]['parts'][0]['p'][0][1] + h) // G.S)))
for q in order:
    b = town['buildings'][q]; row = []
    for part in b['parts']:
        p = part['p']; kind = 0; col = 0
        if part['f'] > 0 and len(p) >= 3:
            pts = [((x + h) * k, (z + h) * k) for x, z in p]; xs = [v[0] for v in pts]; ys = [v[1] for v in pts]
            x0, x1, y0, y1 = int(max(0, min(xs))), int(min(N, max(xs) + 1)), int(max(0, min(ys))), int(min(N, max(ys) + 1))
            if x1 > x0 and y1 > y0:
                mk = Image.new('L', (x1 - x0, y1 - y0), 0)
                ImageDraw.Draw(mk).polygon([(x - x0, y - y0) for x, y in pts], fill=1)
                sel = np.asarray(mk) > 0
                if sel.sum() > 8:
                    r, g, bl = np.median(G.window('ortho_{i}_{j}.jpg', y0, y1, x0, x1)[sel].astype(np.float32), axis=0)
                    kind = 1 if (r > g * 1.12 and r > bl * 1.25) else 0
                    col = (int(r) >> 3) << 10 | (int(g) >> 3) << 5 | (int(bl) >> 3)
        row.append(kind + 2 * col); nt += kind; nf += 1 - kind
    out[b['id']] = row
json.dump(out, open(os.path.join(D, 'roofs.json'), 'w'), separators=(',', ':'))
print('teja', nt, 'azotea', nf)
