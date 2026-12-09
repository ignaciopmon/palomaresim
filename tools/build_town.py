#!/usr/bin/env python3
"""Genera public/data/* a partir de los datos oficiales descargados en data/raw/.

Sistema de coordenadas local (metros):
    x = Este  - OX        z = -(Norte - OY)        y = altitud (m s.n.m.)
con origen en la Plaza de Andalucía / Ayuntamiento (ETRS89 UTM 29N).
"""
import glob, json, math, os, re, struct, sys
import xml.etree.ElementTree as ET
import numpy as np
from PIL import Image
from pyproj import Transformer
import tifffile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, 'data', 'raw')
OUT = os.path.join(ROOT, 'public', 'data')
os.makedirs(OUT, exist_ok=True)

X0, Y0, N, S = 760300, 4134350, 2, 400          # mismo recorte que fetch_data.sh
OX, OY = X0 + N * S / 2, Y0 + N * S / 2          # origen local
HALF = N * S / 2
CELL = 4.0                                        # malla del terreno (m)

def loc(e, n):
    return (round(e - OX, 2), round(-(n - OY), 2))

def inside(x, z, m=0.0):
    return -HALF - m <= x <= HALF + m and -HALF - m <= z <= HALF + m

# ---------------------------------------------------------------- terreno (MDT05 IGN)
def build_heights():
    t = tifffile.TiffFile(os.path.join(RAW, 'dem.tif'))
    a = t.asarray().astype(np.float64)
    p = t.pages[0]
    sx, sy, _ = p.tags['ModelPixelScaleTag'].value
    tp = p.tags['ModelTiepointTag'].value
    lon0, lat0 = tp[3], tp[4]
    T = Transformer.from_crs(25829, 4258, always_xy=True)
    n = int(2 * HALF / CELL) + 1
    xs = np.linspace(-HALF, HALF, n)
    gx, gz = np.meshgrid(xs, xs)                  # fila = z, columna = x
    lon, lat = T.transform(gx + OX, -gz + OY)
    c = (np.asarray(lon) - lon0) / sx - 0.5
    r = (lat0 - np.asarray(lat)) / sy - 0.5
    c = np.clip(c, 0, a.shape[1] - 1.001); r = np.clip(r, 0, a.shape[0] - 1.001)
    c0 = c.astype(int); r0 = r.astype(int); fc = c - c0; fr = r - r0
    h = (a[r0, c0] * (1 - fc) * (1 - fr) + a[r0, c0 + 1] * fc * (1 - fr)
         + a[r0 + 1, c0] * (1 - fc) * fr + a[r0 + 1, c0 + 1] * fc * fr)
    # el MDT viene en metros enteros: suavizado gaussiano para quitar escalones
    k = np.exp(-0.5 * (np.arange(-6, 7) / 2.2) ** 2); k /= k.sum()
    for ax in (0, 1):
        pad = np.pad(h, [(6, 6) if i == ax else (0, 0) for i in (0, 1)], mode='edge')
        h = np.apply_along_axis(lambda v: np.convolve(v, k, mode='valid'), ax, pad)
    h = h.astype(np.float32)
    with open(os.path.join(OUT, 'heights.bin'), 'wb') as f:
        f.write(h.tobytes())
    return h, n

def make_sampler(h, n):
    def g(x, z):
        fx = min(max((x + HALF) / CELL, 0), n - 1.001); fz = min(max((z + HALF) / CELL, 0), n - 1.001)
        i = int(fx); j = int(fz); a = fx - i; b = fz - j
        return float(h[j, i] * (1 - a) * (1 - b) + h[j, i + 1] * a * (1 - b)
                     + h[j + 1, i] * (1 - a) * b + h[j + 1, i + 1] * a * b)
    return g

# ---------------------------------------------------------------- Catastro
FM = re.compile(r'<gml:featureMember>(.*?)</gml:featureMember>', re.S)
def ring(txt):
    v = [float(q) for q in txt.split()]
    pts = [loc(v[i], v[i + 1]) for i in range(0, len(v), 2)]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    return pts

def polys(fm):
    out = []
    for patch in re.findall(r'<gml:PolygonPatch>(.*?)</gml:PolygonPatch>', fm, re.S):
        ext = re.search(r'<gml:exterior>.*?<gml:posList[^>]*>(.*?)</gml:posList>', patch, re.S)
        if not ext:
            continue
        holes = [ring(x) for x in re.findall(r'<gml:interior>.*?<gml:posList[^>]*>(.*?)</gml:posList>', patch, re.S)]
        out.append((ring(ext.group(1)), holes))
    return out

def build_buildings(ground):
    info = {}
    for fn in sorted(glob.glob(os.path.join(RAW, 'bu_*.gml'))):
        for fm in FM.findall(open(fn, encoding='latin-1').read()):
            m = re.search(r'<base:localId>([^<]+)', fm)
            if not m:
                continue
            use = re.search(r'<bu-ext2d:currentUse>([^<]*)', fm)
            yr = re.search(r'<bu-core2d:beginning>(\d{4})', fm)
            info[m.group(1)] = {
                'use': (use.group(1).split('_')[-1] if use else 'residential'),
                'year': int(yr.group(1)) if yr else 0,
            }
    parts = {}
    for fn in sorted(glob.glob(os.path.join(RAW, 'bp_*.gml'))):
        for fm in FM.findall(open(fn, encoding='latin-1').read()):
            m = re.search(r'<base:localId>([^<]+)', fm)
            if not m or m.group(1) in parts:
                continue
            fa = re.search(r'numberOfFloorsAboveGround>(\d+)', fm)
            parts[m.group(1)] = (int(fa.group(1)) if fa else 1, polys(fm))
    blds = {}
    for pid, (floors, pls) in parts.items():
        ref = pid.split('_part')[0]
        for ext, holes in pls:
            if len(ext) < 3:
                continue
            cx = sum(p[0] for p in ext) / len(ext); cz = sum(p[1] for p in ext) / len(ext)
            if not inside(cx, cz, 30):
                continue
            b = blds.setdefault(ref, {'id': ref, **info.get(ref, {'use': 'residential', 'year': 0}), 'parts': []})
            b['parts'].append({'f': floors, 'p': ext, **({'h': holes} if holes else {})})
    out = []
    for b in blds.values():
        gs = [ground(x, z) for p in b['parts'] if p['f'] > 0 for (x, z) in p['p']]
        if not gs:
            gs = [ground(x, z) for p in b['parts'] for (x, z) in p['p']]
        b['g0'] = round(min(gs), 2); b['g1'] = round(max(gs), 2)
        out.append(b)
    return out

# ---------------------------------------------------------------- OpenStreetMap
def build_osm():
    T = Transformer.from_crs(4326, 25829, always_xy=True)
    r = ET.parse(os.path.join(RAW, 'map.osm')).getroot()
    nodes = {}
    trees, pois = [], []
    for n in r.findall('node'):
        e, nn = T.transform(float(n.get('lon')), float(n.get('lat')))
        p = loc(e, nn); nodes[n.get('id')] = p
        tg = {x.get('k'): x.get('v') for x in n.findall('tag')}
        if not tg or not inside(*p, 40):
            continue
        if tg.get('natural') == 'tree':
            trees.append([p[0], p[1]])
        kind = tg.get('amenity') or tg.get('shop') or tg.get('leisure') or tg.get('tourism')
        if kind and kind not in ('parking',) and (tg.get('name') or kind in ('bench', 'fountain', 'drinking_water', 'post_box', 'atm')):
            pois.append({'k': kind, 'n': tg.get('name', ''), 'p': p})
        if tg.get('highway') in ('bus_stop', 'crossing', 'stop', 'give_way'):
            pois.append({'k': tg['highway'], 'n': tg.get('name', ''), 'p': p})
    roads, areas, walls = [], [], []
    for w in r.findall('way'):
        tg = {x.get('k'): x.get('v') for x in w.findall('tag')}
        if not tg:
            continue
        pts = [nodes[x.get('ref')] for x in w.findall('nd') if x.get('ref') in nodes]
        if len(pts) < 2 or not any(inside(x, z, 60) for x, z in pts):
            continue
        closed = pts[0] == pts[-1] and len(pts) > 3
        hw = tg.get('highway')
        cx = round(sum(p[0] for p in pts) / len(pts), 2); cz = round(sum(p[1] for p in pts) / len(pts), 2)
        if hw and not (closed and tg.get('area') == 'yes'):
            roads.append({'k': hw, 'n': tg.get('name', ''), 'p': pts,
                          'ow': 1 if tg.get('oneway') == 'yes' else 0,
                          'l': int(tg['lanes']) if tg.get('lanes', '').isdigit() else 0})
        elif closed and (hw or tg.get('leisure') in ('park', 'pitch', 'playground', 'garden', 'swimming_pool')
                         or tg.get('landuse') in ('grass', 'orchard', 'farmland') or tg.get('natural') in ('wood', 'scrub', 'heath')
                         or tg.get('amenity') in ('fountain', 'parking')):
            areas.append({'k': hw and 'plaza' or tg.get('leisure') or tg.get('landuse') or tg.get('natural') or tg.get('amenity'),
                          'n': tg.get('name', ''), 'p': pts[:-1]})
        if tg.get('barrier') in ('wall', 'fence', 'hedge'):
            walls.append({'k': tg['barrier'], 'p': pts})
        if tg.get('natural') == 'tree_row':
            for (a, b) in zip(pts, pts[1:]):
                d = math.hypot(b[0] - a[0], b[1] - a[1]); k = max(1, int(d / 7))
                for i in range(k + 1):
                    trees.append([round(a[0] + (b[0] - a[0]) * i / k, 2), round(a[1] + (b[1] - a[1]) * i / k, 2)])
        kind = tg.get('amenity') or tg.get('shop') or tg.get('leisure') or tg.get('tourism')
        if tg.get('name') and kind and inside(cx, cz, 20):
            pois.append({'k': kind, 'n': tg['name'], 'p': (cx, cz)})
    return roads, areas, walls, trees, pois

# ---------------------------------------------------------------- ortofoto PNOA
def build_ortho():
    for i in range(N):
        for j in range(N):
            src = os.path.join(RAW, f'ortho_{i}_{j}.jpg')
            Image.open(src).convert('RGB').save(os.path.join(OUT, f'ortho_{i}_{j}.jpg'), quality=86, optimize=True)

def main():
    h, n = build_heights()
    ground = make_sampler(h, n)
    blds = build_buildings(ground)
    roads, areas, walls, trees, pois = build_osm()
    build_ortho()
    town = {
        'meta': {'name': 'Palomares del Río — centro', 'crs': 'EPSG:25829', 'origin': [OX, OY], 'half': HALF,
                 'cell': CELL, 'grid': n, 'tiles': N, 'tile': S,
                 'sources': ['Sede Electrónica del Catastro (INSPIRE)', 'PNOA / MDT05 © Instituto Geográfico Nacional (CC-BY 4.0 scne.es)',
                             '© OpenStreetMap contributors (ODbL)']},
        'buildings': blds, 'roads': roads, 'areas': areas, 'walls': walls, 'trees': trees, 'pois': pois,
    }
    with open(os.path.join(OUT, 'town.json'), 'w', encoding='utf-8') as f:
        json.dump(town, f, ensure_ascii=False, separators=(',', ':'))
    np_ = sum(len(b['parts']) for b in blds)
    print(f'edificios {len(blds)}  partes {np_}  calles {len(roads)}  áreas {len(areas)}  muros {len(walls)}  árboles {len(trees)}  pois {len(pois)}')
    print(f'terreno {n}x{n}  {h.min():.1f}–{h.max():.1f} m   town.json {os.path.getsize(os.path.join(OUT, "town.json")) / 1e6:.2f} MB')

if __name__ == '__main__':
    main()
