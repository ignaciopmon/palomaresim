"""Mide el color relativo y eje de copa en PNOA después de lidar.py.
Solo modifica el campo opcional 5 de trees.json. No modifica las ortofotos.
Uso desde la raíz del proyecto: python tools/canopy.py
"""
from collections import defaultdict
from pathlib import Path
import json
import math
import os

import numpy as np
from PIL import Image


def levels(x, low, high, n):
    return min(n - 1, max(0, round((x - low) * (n - 1) / (high - low))))


def measure(img, cx, cy, radius):
    # No sacar un eje de una copa recortada por el borde de una tesela.
    d = math.ceil(radius * 1.28)
    if min(cx, cy, img.shape[1]-cx-1, img.shape[0]-cy-1) < d:
        return None
    r,g,b = img[cy-d:cy+d+1,cx-d:cx+d+1].astype(np.float32).transpose(2,0,1)
    y,x = np.ogrid[-d:d+1,-d:d+1]
    d2 = (x*x+y*y)/(radius*radius)
    lum = (r+g+b)/3
    green = (2*g-r-b)/(r+g+b+1)
    veg = (green > .045) & (g > r*1.03) & (lum > 18) & (lum < 140)
    core = (d2 < .7) & veg
    if np.count_nonzero(core) < max(10, .35 * math.pi * radius**2):
        return None
    # Usar el centro para el color y descartar sombras oscuras y superficies
    # claras. Luz y tono relativos, no se vuelven a pintar las sombras del vuelo.
    value = levels(float(lum[core].mean()), 44, 104, 8)
    hue = levels(float(((r[core]-b[core])/(g[core]+1)).mean()), -.08, .35, 8)
    # Ejes principales de la vegetación del entorno inmediato. Si el centro
    # cae fuera de la masa, puede haber otras copas. Omitir la orientación.
    yy,xx = np.nonzero((d2 <= 1.6) & veg)
    xx = xx-d
    yy = yy-d
    axis = stretch = 0
    mx,my = xx.mean(),yy.mean()
    if math.hypot(mx,my) < .24*radius:
        a,b,c = (xx*xx).mean()-mx*mx, (xx*yy).mean()-mx*my, (yy*yy).mean()-my*my
        disc = math.hypot(a-c,2*b)
        ratio = math.sqrt((a+c+disc)/max(.001,a+c-disc))
        stretch = levels(ratio, 1, 1.44, 4)
        if stretch:
            axis = round(math.atan2(2*b,a-c)*8/math.pi) % 16
    return value | (hue << 3) | (stretch << 6) | (axis << 8)


def main():
    root = Path(os.environ.get('PS_OUT','public/data'))
    meta = json.loads((root/'town.json').read_text('utf8'))['meta']
    source = root/'trees.json'
    trees = json.loads(source.read_text('utf8'))
    half, size = meta['half'], meta['tile']
    groups = defaultdict(list)
    for t in trees:
        if len(t) not in (4,5):
            raise ValueError('Ejecutar tras lidar.py con [x,z,r,h] por árbol')
        x,z = t[:2]
        groups[math.floor((x+half)/size),math.floor((half-z)/size)].append(t)

    count = axes = 0
    for (i,j), group in groups.items():
        path = root/f'ground_{i}_{j}.jpg'
        if not path.exists():
            continue
        with Image.open(path) as rgb:
            img = np.asarray(rgb.convert('RGB'))
        scale = img.shape[0]/size
        for t in group:
            x,z,r = t[:3]
            cx,cy = int((x+half-i*size)*scale),int((z-half+(j+1)*size)*scale)
            code = measure(img,cx,cy,r*scale)
            t[4:] = [] if code is None else [code]
            count += int(code is not None)
            axes += int(code is not None and code >= 64)
    if not count:
        raise ValueError('No se encontraron copas en las teselas de PNOA')
    source.write_text(json.dumps(trees,separators=(',',':')),encoding='utf8')
    print(f'{count} copas con color, {axes} con eje medido, {len(trees)} registros')


if __name__ == '__main__':
    main()
