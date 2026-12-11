#!/usr/bin/env python3
"""Edificios que la realidad tiene y el mapa no (huellas que ni Catastro, ni Overture/IGN, ni massing.py traen).

Compara la superficie de edificación del LiDAR del PNOA (RAW/mdsn_e025.tif: altura normalizada de edificios,
malla 2,5 m) con las huellas de town.json: celdas con edificio > 2,5 m sin ninguna huella a menos de 3 m, dentro del
término (RAW/muni_local.json). Se descartan las que son árboles (RAW/mdsn_v025.tif: vegetación a la misma altura) y
las piezas < 60 m². Cada candidato que queda se revisó a mano con la ortofoto (y Street View en los mayores): los que
NO son edificio están en DESCARTES (por posición, con el motivo). El resto se añade como edificio LIDAR… nuevo:
  · huella ortogonalizada (rectángulo mínimo girado si lo llena ≥ 76 %; si no, contorno rectilíneo en los ejes del
    rectángulo, a 1 m), por plantas según la altura del LiDAR (3,1 m por planta);
  · heights.json (altura mediana del LiDAR por parte), roofs.json (teja/azotea y color de la ortofoto, como
    classify_roofs.py) y buildingZone en survey/resto.json (la zona del edificio censado más cercano).
Idempotente: los edificios que añadió antes (marca `missing_lidar`) se quitan y se rehacen.

Uso: PS_RAW=data/raw_muni PS_OUT=public/data python3 tools/add_missing.py [--list]
  --list  solo lista los candidatos (los 40 mayores) y escribe una hoja de ortofotos en /tmp (no toca nada)
Lo llama build_town.py al final (después de split_blocks)."""
import os, sys, json, math
import numpy as np
import tifffile
from pyproj import Transformer
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from shapely.geometry import Polygon, MultiPolygon, box
from shapely.ops import unary_union
from shapely import affinity

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, os.environ.get('PS_RAW', 'data/raw_muni'))
D = os.path.join(ROOT, os.environ.get('PS_OUT', 'public/data'))
RES = 0.5            # malla local de trabajo (m)
MIN_AREA = float(os.environ.get('MISS_MIN', 60))   # m² de edificio LiDAR sin huella para ser candidato (--list con MISS_MIN=25 para ver más)
GAP = 3.0            # m: distancia mínima a cualquier huella existente
H_MIN = 2.5          # m sobre el terreno

# Candidatos revisados con ortofoto / Street View que NO son edificios (o que no conviene añadir): (x, z, motivo).
# Se casan con el centroide del candidato a < 12 m.
DESCARTES = [
    (-486, 437, 'porches / cocheras ligeras delante de las casas en hilera (ortofoto): no son edificio'),
    (-727, -303, 'esquina de la acera con árbol y coche (ortofoto)'),
    (-2621, 903, 'copa de árbol en una finca (ortofoto)'),
    (-257, -532, 'furgoneta aparcada en la calle (ortofoto)'),
    (-1868, 704, 'copa de árbol grande en el campo (ortofoto)'),
    (-570, 1484, 'desfase del LiDAR junto a una casa ya cartografiada (ortofoto)'),
    (-687, 804, 'desfase del LiDAR junto a una casa ya cartografiada (ortofoto)'),
    (-203, -553, 'coches y arbolado junto a la acera (ortofoto)'),
    (-1726, 541, 'desfase del LiDAR junto a una casa ya cartografiada / acera (ortofoto)'),
    (-1541, 461, 'desfase del LiDAR junto a una casa ya cartografiada / acera (ortofoto)'),
]

def load(name):
    t = tifffile.TiffFile(os.path.join(RAW, name + '.tif')); a = t.asarray().astype(np.float32); p = t.pages[0]
    sx, sy = p.tags['ModelPixelScaleTag'].value[:2]; x0, y0 = p.tags['ModelTiepointTag'].value[3:5]
    return a, sx, sy, x0, y0

def candidates(town):
    OX, OY = town['meta']['origin']
    mf = os.path.join(D, 'muni.json')          # término recortado (4,6 km²); si no está, el del RAW
    muni = Polygon(json.load(open(mf if os.path.exists(mf) else os.path.join(RAW, 'muni_local.json')))['p'])
    bx0, bz0, bx1, bz1 = muni.bounds
    nx, nz = int((bx1 - bx0) / RES) + 1, int((bz1 - bz0) / RES) + 1
    xs = bx0 + (np.arange(nx) + 0.5) * RES; zs = bz0 + (np.arange(nz) + 0.5) * RES
    gx, gz = np.meshgrid(xs, zs)
    T = Transformer.from_crs(25829, 25830, always_xy=True)
    e, n = T.transform(gx + OX, -gz + OY); e = np.asarray(e); n = np.asarray(n)
    def sample(name):
        a, sx, sy, x0, y0 = load(name)
        c = np.clip(((e - x0) / sx).astype(int), 0, a.shape[1] - 1); r = np.clip(((y0 - n) / sy).astype(int), 0, a.shape[0] - 1)
        return a[r, c]
    E = sample('mdsn_e025'); V = sample('mdsn_v025')
    px = lambda q: ((q[0] - bx0) / RES, (q[1] - bz0) / RES)
    fp = Image.new('L', (nx, nz), 0); d = ImageDraw.Draw(fp)
    for b in town['buildings']:
        if b.get('missing_lidar'): continue
        for pa in b['parts']:
            if len(pa['p']) >= 3: d.polygon([px(q) for q in pa['p']], fill=255)
    near = ndi.binary_dilation(np.asarray(fp) > 0, iterations=int(GAP / RES))
    zone = Image.new('L', (nx, nz), 0); ImageDraw.Draw(zone).polygon([px(q) for q in muni.exterior.coords], fill=255)
    # edificio del LiDAR, sin huella cerca, que no es copa de árbol (la vegetación no llega a su altura)
    m = (E >= H_MIN) & ~near & (np.asarray(zone) > 0) & ~(V >= E - 0.5)
    # celdas de 20 m con > MIN_AREA de esa superficie; las celdas vecinas se agrupan en un candidato
    C = int(20 / RES); ny, nx_ = m.shape; gy, gx_ = (ny + C - 1) // C, (nx_ + C - 1) // C
    pad = np.zeros((gy * C, gx_ * C), bool); pad[:ny, :nx_] = m
    cell = pad.reshape(gy, C, gx_, C).sum(axis=(1, 3)) * RES * RES > MIN_AREA
    keep = np.repeat(np.repeat(ndi.binary_dilation(cell), C, 0), C, 1)[:ny, :nx_]
    m = ndi.binary_opening(m & keep, iterations=1)
    lab, nl = ndi.label(ndi.binary_closing(m, iterations=2) & keep)
    lab = lab * m
    out = []
    for k, sl in enumerate(ndi.find_objects(lab), 1):
        sub = lab[sl] == k; area = sub.sum() * RES * RES
        if area < MIN_AREA: continue
        z0 = bz0 + sl[0].start * RES; x0 = bx0 + sl[1].start * RES
        hh = E[sl][sub]
        ys, xs_ = np.nonzero(sub)
        out.append({'mask': sub, 'x0': x0, 'z0': z0, 'area': float(area), 'h': float(np.median(hh)), 'h90': float(np.percentile(hh, 90)),
                    'cx': float(x0 + (xs_.mean() + 0.5) * RES), 'cz': float(z0 + (ys.mean() + 0.5) * RES),
                    'veg': float(np.mean(V[sl][sub] > 1.0)), 'E': E[sl]})
    out.sort(key=lambda c: -c['area'])
    return out

def footprint(c):
    """Huella ortogonalizada del candidato (o None)."""
    sub, x0, z0 = c['mask'], c['x0'], c['z0']
    rects = []
    for r in range(sub.shape[0]):
        row = sub[r]; i = 0; n = row.size
        while i < n:
            if row[i]:
                j = i
                while j < n and row[j]: j += 1
                rects.append(box(x0 + i * RES, z0 + r * RES, x0 + j * RES, z0 + (r + 1) * RES)); i = j
            else: i += 1
    g = unary_union(rects).buffer(0.8, join_style=2).buffer(-0.8, join_style=2)
    if isinstance(g, MultiPolygon): g = max(g.geoms, key=lambda q: q.area)
    if g.is_empty or g.area < 30: return None
    rect = g.minimum_rotated_rectangle
    if g.area / rect.area >= 0.76: return rect
    # contorno rectilíneo en los ejes del rectángulo mínimo (1 m)
    cs = list(rect.exterior.coords); ang = math.degrees(math.atan2(cs[1][1] - cs[0][1], cs[1][0] - cs[0][0]))
    o = g.centroid; gr = affinity.rotate(g, -ang, origin=o)
    a0, b0, a1, b1 = gr.bounds; cells = []
    for i in range(int(math.floor(a0)), int(math.ceil(a1))):
        for j in range(int(math.floor(b0)), int(math.ceil(b1))):
            cb = box(i, j, i + 1, j + 1)
            if cb.intersection(gr).area > 0.5: cells.append(cb)
    if not cells: return None
    q = unary_union(cells)
    if isinstance(q, MultiPolygon): q = max(q.geoms, key=lambda w: w.area)
    q = q.simplify(0.01)
    return affinity.rotate(q, ang, origin=o)

def descartado(c):
    for x, z, why in DESCARTES:
        if math.hypot(c['cx'] - x, c['cz'] - z) < 12: return why
    return None

def roof_code(G, ring):
    k = G.ppm; h = G.half; N = G.N
    pts = [((x + h) * k, (z + h) * k) for x, z in ring]; xs = [v[0] for v in pts]; ys = [v[1] for v in pts]
    x0, x1, y0, y1 = int(max(0, min(xs))), int(min(N, max(xs) + 1)), int(max(0, min(ys))), int(min(N, max(ys) + 1))
    mk = Image.new('L', (x1 - x0, y1 - y0), 0); ImageDraw.Draw(mk).polygon([(x - x0, y - y0) for x, y in pts], fill=1)
    sel = np.asarray(mk) > 0
    if sel.sum() <= 8: return 0
    r, g, bl = np.median(G.window('ortho_{i}_{j}.jpg', y0, y1, x0, x1)[sel].astype(np.float32), axis=0)
    kind = 1 if (r > g * 1.12 and r > bl * 1.25) else 0
    return kind + 2 * ((int(r) >> 3) << 10 | (int(g) >> 3) << 5 | (int(bl) >> 3))

def sheet(town, cands, fn):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from common import Grid
    G = Grid(town); k = G.ppm; h = G.half; S = 260; cols = 8
    im = Image.new('RGB', (S * cols, S * ((len(cands) + cols - 1) // cols)), 'white')
    for n, c in enumerate(cands):
        r = max(25, math.sqrt(c['area']) * 1.3)
        C0, R0, C1, R1 = int((c['cx'] - r + h) * k), int((c['cz'] - r + h) * k), int((c['cx'] + r + h) * k), int((c['cz'] + r + h) * k)
        a = Image.fromarray(G.window('ortho_{i}_{j}.jpg', R0, R1, C0, C1)); d = ImageDraw.Draw(a)
        f = lambda q: ((q[0] + h) * k - C0, (q[1] + h) * k - R0)
        for b in town['buildings']:
            for pa in b['parts']:
                if len(pa['p']) >= 3 and abs(pa['p'][0][0] - c['cx']) < r + 40 and abs(pa['p'][0][1] - c['cz']) < r + 40: d.polygon([f(q) for q in pa['p']], outline=(255, 40, 40))
        g = footprint(c)
        if g is not None: d.polygon([f(q) for q in g.exterior.coords], outline=(0, 255, 255))
        a = a.resize((S, S)); d = ImageDraw.Draw(a); d.rectangle([0, 0, S, 13], fill='black')
        d.text((2, 1), f"{n} ({c['cx']:.0f},{c['cz']:.0f}) {c['area']:.0f}m2 h{c['h']:.1f}", fill='white')
        im.paste(a, ((n % cols) * S, (n // cols) * S))
    im.save(fn)

def main():
    town = json.load(open(os.path.join(D, 'town.json'), encoding='utf-8'))
    listing = '--list' in sys.argv
    old = [b['id'] for b in town['buildings'] if b.get('missing_lidar')]
    if not listing and old: town['buildings'] = [b for b in town['buildings'] if not b.get('missing_lidar')]
    cands = candidates(town)
    if listing:
        for n, c in enumerate(cands[:40]):
            print(f"{n:2d} ({c['cx']:7.1f},{c['cz']:7.1f}) {c['area']:6.0f} m²  h {c['h']:4.1f} (p90 {c['h90']:4.1f})  veg {c['veg']:.2f}  {descartado(c) or ''}")
        sheet(town, cands[:40], os.environ.get('SHEET', '/tmp/add_missing.png'))
        print(len(cands), 'candidatos')
        return
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from common import Grid
    G = Grid(town)
    # terreno: el de los edificios vecinos (g0/g1) a falta del MDT en memoria
    nb = [(sum(q[0] for q in b['parts'][0]['p']) / len(b['parts'][0]['p']), sum(q[1] for q in b['parts'][0]['p']) / len(b['parts'][0]['p']), b) for b in town['buildings'] if b['parts'] and b['parts'][0]['p']]
    ids = [int(b['id'][5:]) for b in town['buildings'] if b['id'].startswith('LIDAR') and b['id'][5:].isdigit()]
    nxt = max(ids + [0]) + 1; nxt = max(nxt, 1000)
    # (en un build completo, lidar.py y classify_roofs.py los rehacen después con los edificios nuevos incluidos)
    hf, rf_ = os.path.join(D, 'heights.json'), os.path.join(D, 'roofs.json')
    heights = json.load(open(hf)) if os.path.exists(hf) else {}
    roofs = json.load(open(rf_)) if os.path.exists(rf_) else {}
    for i in old: heights.pop(i, None); roofs.pop(i, None)
    rf = os.path.join(D, 'survey', 'resto.json'); resto = json.load(open(rf, encoding='utf-8')) if os.path.exists(rf) else None
    bz = (resto or {}).get('buildingZone', {})
    for i in old: bz.pop(i, None)
    added = []
    for c in cands[:60]:
        if descartado(c): continue
        g = footprint(c)
        if g is None or g.area < MIN_AREA * 0.7: continue
        f = int(max(1, min(8, round(c['h'] / 3.1))))
        ring = [[round(x, 2), round(z, 2)] for x, z in list(g.exterior.coords)[:-1]]
        if areaOf(ring) < 0: ring.reverse()
        near = sorted(nb, key=lambda t: (t[0] - c['cx']) ** 2 + (t[1] - c['cz']) ** 2)[:6]
        g0 = min(t[2]['g0'] for t in near); g1 = max(t[2]['g1'] for t in near)
        g0 = round(sum(t[2]['g0'] for t in near) / len(near), 2); g1 = round(max(g0, sum(t[2]['g1'] for t in near) / len(near)), 2)
        bid = f'LIDAR{nxt:05d}'; nxt += 1
        b = {'id': bid, 'use': 'residential', 'year': 0, 'lidar': 1, 'missing_lidar': 1, 'parts': [{'f': f, 'p': ring}], 'g0': g0, 'g1': g1}
        town['buildings'].append(b); added.append((b, c))
        heights[bid] = [round(c['h'], 1)]
        roofs[bid] = [roof_code(G, ring)]
        z = next((bz[t[2]['id']] for t in near if t[2]['id'] in bz), None)
        if z and resto is not None: bz[bid] = z
    with open(os.path.join(D, 'town.json'), 'w', encoding='utf-8') as fo:
        json.dump(town, fo, ensure_ascii=False, separators=(',', ':'))
    if os.path.exists(hf): json.dump(heights, open(hf, 'w'), separators=(',', ':'))
    if os.path.exists(rf_): json.dump(roofs, open(rf_, 'w'), separators=(',', ':'))
    if resto is not None and (added or old):
        # solo se tocan las líneas de buildingZone de estos edificios (el resto del archivo queda como estaba)
        import re
        txt = open(rf, encoding='utf-8').read()
        for i in old: txt = re.sub(r'\n\s*"' + i + r'":\s*"[^"]*",?', '', txt)
        new = ''.join(f'\n  "{b["id"]}": {json.dumps(bz[b["id"]], ensure_ascii=False)},' for b, _ in added if b['id'] in bz)
        k = txt.index('"buildingZone": {') + len('"buildingZone": {')
        txt = txt[:k] + new + txt[k:]
        json.loads(txt)
        open(rf, 'w', encoding='utf-8').write(txt)
    print(f'add_missing: {len(added)} edificios LIDAR nuevos ({sum(c["area"] for _, c in added):.0f} m² de LiDAR); quitados {len(old)} de una pasada anterior')
    for b, c in added: print(f"  {b['id']} ({c['cx']:.0f},{c['cz']:.0f}) {c['area']:.0f} m²  {b['parts'][0]['f']} pl.")

def areaOf(p):
    return sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p))) / 2

if __name__ == '__main__':
    main()
