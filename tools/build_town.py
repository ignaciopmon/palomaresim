#!/usr/bin/env python3
"""Genera public/data/* a partir de los datos oficiales descargados en data/raw/.

Sistema de coordenadas local (metros):
    x = Este  - OX        z = -(Norte - OY)        y = altitud (m s.n.m.)
con origen en la Plaza de Andalucía / Ayuntamiento (ETRS89 UTM 29N).
"""
import glob, json, math, os, re, struct, sys, unicodedata
import xml.etree.ElementTree as ET
import numpy as np
from PIL import Image
from pyproj import Transformer
import tifffile
from shapely.geometry import Polygon, LineString, box
from shapely.ops import unary_union

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
# Recorte configurable por entorno (por defecto el centro, 800 m). Pueblo completo:
#   PS_RAW=data/raw_full PS_OUT=public/data PS_X0=759500 PS_Y0=4133550 PS_N=6
RAW = os.path.join(ROOT, os.environ.get('PS_RAW', 'data/raw'))
OUT = os.path.join(ROOT, os.environ.get('PS_OUT', 'public/data'))
os.makedirs(OUT, exist_ok=True)

X0, Y0, N, S = int(os.environ.get('PS_X0', 760300)), int(os.environ.get('PS_Y0', 4134350)), int(os.environ.get('PS_N', 2)), 400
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
    # versión compacta que carga el juego: cabecera <offset, escala> (2 × float32) + uint16 (error < 1 mm)
    lo, hi = float(h.min()), float(h.max()); sc = (hi - lo) / 65535 if hi > lo else 1.0
    with open(os.path.join(OUT, 'heights.u16'), 'wb') as f:
        f.write(np.array([lo, sc], dtype='<f4').tobytes())
        f.write(np.round((h - lo) / sc).clip(0, 65535).astype('<u2').tobytes())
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

# ---------------------------------------------------------------- Catastro: parcelas, piscinas, portales
def read_gml(fn):
    b = open(fn, 'rb').read()
    try:
        return b.decode('utf-8')
    except UnicodeDecodeError:
        return b.decode('latin-1')

def members(txt):
    return re.findall(r'<(?:gml:featureMember|wfs:member|member)>(.*?)</(?:gml:featureMember|wfs:member|member)>', txt, re.S)

def gpolys(fm):
    """Polígonos de un elemento GML, valgan <gml:PolygonPatch> o <gml:Polygon>."""
    out = []
    for patch in re.findall(r'<gml:(PolygonPatch|Polygon)\b[^>]*>(.*?)</gml:\1>', fm, re.S):
        ext = re.search(r'<gml:exterior>.*?<gml:posList[^>]*>(.*?)</gml:posList>', patch[1], re.S)
        if not ext:
            continue
        holes = [ring(x) for x in re.findall(r'<gml:interior>.*?<gml:posList[^>]*>(.*?)</gml:posList>', patch[1], re.S)]
        out.append((ring(ext.group(1)), [h for h in holes if len(h) >= 3]))
    return out

EDGE = 8.0            # margen exterior para que aceras/calzada no se deformen en el borde del recorte

def touches_crop(pts, m=0.0):
    xs = [p[0] for p in pts]; zs = [p[1] for p in pts]
    return max(xs) >= -HALF - m and min(xs) <= HALF + m and max(zs) >= -HALF - m and min(zs) <= HALF + m

def build_parcels():
    """Parcelas catastrales (CP.CadastralParcel). Una entrada por polígono (una parcela
    multiparte repite id). Se conservan las que tocan el recorte (+EDGE m)."""
    seen, out = set(), []
    for fn in sorted(glob.glob(os.path.join(RAW, 'cp_*.gml'))):
        for fm in members(read_gml(fn)):
            m = re.search(r'<cp:nationalCadastralReference>([^<]+)', fm) or re.search(r'localId>([^<]+)', fm)
            if not m or m.group(1) in seen:
                continue
            seen.add(m.group(1))
            for ext, holes in gpolys(fm):
                if len(ext) >= 3 and touches_crop(ext, EDGE):
                    out.append({'id': m.group(1), 'p': ext, **({'h': holes} if holes else {})})
    return out

def build_pools():
    seen, out = set(), []
    for fn in sorted(glob.glob(os.path.join(RAW, 'oc_*.gml'))):
        for fm in members(read_gml(fn)):
            m = re.search(r'<base:localId>([^<]+)', fm)
            nat = re.search(r'constructionNature>([^<]+)', fm)
            if not m or m.group(1) in seen or not nat or nat.group(1).strip() != 'openAirPool':
                continue
            seen.add(m.group(1))
            for ext, _ in gpolys(fm):
                if len(ext) >= 3 and touches_crop(ext):
                    out.append({'p': ext})
    return out

VIA = {'CL': 'Calle', 'AV': 'Avenida', 'PZ': 'Plaza', 'CJ': 'Callejón', 'CM': 'Camino', 'TR': 'Travesía', 'PS': 'Paseo',
       'CR': 'Carretera', 'UR': 'Urbanización', 'PJ': 'Pasaje', 'RD': 'Ronda', 'GL': 'Glorieta', 'BO': 'Barrio', 'LG': 'Lugar'}
ABBR = {'PTE': 'PRESIDENTE', 'GLEZ': 'GONZALEZ', 'RGUEZ': 'RODRIGUEZ', 'FDEZ': 'FERNANDEZ', 'S': 'SAN', 'RCA': 'REPUBLICA',
        'DTICA': 'DEMOCRATICA', 'SAHARAHUI': 'SAHARAUI', 'VIAGA': 'VIAGAS', 'ESCUREDO': 'ESCUDERO', 'STA': 'SANTA', 'NTRA': 'NUESTRA', 'SRA': 'SEÑORA'}
STOP = {'DE', 'DEL', 'LA', 'LAS', 'LOS', 'EL', 'Y'}

def _norm(s):
    s = unicodedata.normalize('NFD', s.upper())
    return ''.join(c for c in s if unicodedata.category(c) != 'Mn')

def _tokens(s):
    return [ABBR.get(t, t) for t in re.findall(r'[A-Z0-9]+', _norm(s))]

def street_namer(osm_names):
    """Devuelve f('CL IGLESIA') -> 'Calle Iglesia', usando la grafía de OSM cuando casa."""
    osm = []
    for n in sorted(set(osm_names)):
        tk = _tokens(n)
        if len(tk) > 1:
            osm.append((tk[0], set(tk[1:]) - STOP, n))
    cache = {}
    def f(raw):
        if raw in cache:
            return cache[raw]
        w = raw.split()
        via = VIA.get(w[0]) if w else None
        rest = _tokens(' '.join(w[1:] if via else w))
        key = set(rest) - STOP
        best = None
        if via and key:
            cand = [(len(ts ^ key), n) for (t0, ts, n) in osm if t0 == _norm(via) and (key <= ts or (ts <= key and all(len(t) == 1 for t in key - ts)))]
            cand.sort()
            if cand and (len(cand) == 1 or cand[0][0] < cand[1][0]):
                best = cand[0][1]
        if not best:
            words = [t.lower() if t in STOP else t.capitalize() for t in rest]
            best = ' '.join(([via] if via else []) + words)
        cache[raw] = best
        return best
    return f

def build_addresses(osm_names):
    """Portales (AD.Address): número + vía + punto de entrada."""
    namer = street_namer(osm_names)
    seen, out = set(), []
    for fn in sorted(glob.glob(os.path.join(RAW, 'ad_*.gml'))):
        txt = read_gml(fn)
        tn = {}
        for fm in re.findall(r'<ad:ThoroughfareName gml:id="([^"]+)">(.*?)</ad:ThoroughfareName>', txt, re.S):
            m = re.search(r'<gn:text>([^<]+)', fm[1])
            if m:
                tn[fm[0]] = m.group(1).strip()
        for aid, fm in re.findall(r'<ad:Address gml:id="([^"]+)">(.*?)</ad:Address>', txt, re.S):
            if aid in seen:
                continue
            seen.add(aid)
            pos = re.search(r'<gml:pos>([^<]+)', fm)
            num = re.search(r'<ad:LocatorDesignator>\s*<ad:designator>([^<]+)', fm)
            st = next((tn[h] for h in re.findall(r'xlink:href="#([^"]+)"', fm) if h in tn), '')
            if not pos or not num or not st:
                continue
            e, n = [float(q) for q in pos.group(1).split()[:2]]
            p = loc(e, n)
            if not inside(*p):
                continue
            k = 'e' if '<ad:specification>Entrance' in fm else 'p'
            out.append({'n': num.group(1).strip(), 's': namer(st), 'p': [p[0], p[1]], 'k': k})
    return out

# ---------------------------------------------------------------- espacio público: calzada y aceras
ROADW = {'motorway': 9.0, 'trunk': 8.0, 'primary': 7.5, 'secondary': 7.0, 'tertiary': 6.5, 'unclassified': 5.5,
         'residential': 5.5, 'living_street': 4.5, 'service': 4.0, 'track': 3.0}
SIDEWALK = 1.2        # acera mínima que se reserva junto a las fachadas/linderos (m)
NARROW = 3.0          # ancho de calzada garantizado en calles estrechas (m)
SIMPL = 0.15          # tolerancia de simplificación (m)

def _polys(g):
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [q for q in getattr(g, 'geoms', []) for q in _polys(q)]

def _clean(g, min_area, simplify=True):
    out = []
    for q in _polys(g.buffer(0)):
        if simplify:
            q = q.simplify(SIMPL, preserve_topology=True)
        for r in _polys(q.buffer(0)):
            if r.area < min_area:
                continue
            holes = [i for i in r.interiors if Polygon(i).area >= 0.5]
            out.append(Polygon(r.exterior, holes))
    return unary_union(out) if out else Polygon()

def _export(g):
    out = []
    for q in sorted(_polys(g), key=lambda q: -q.area):
        rr = lambda c: [[round(x, 2), round(z, 2)] for x, z in list(c.coords)[:-1]]
        d = {'p': rr(q.exterior)}
        hs = [rr(i) for i in q.interiors]
        if hs:
            d['h'] = hs
        out.append(d)
    return out

def build_public(parcels, roads, blds=()):
    """Espacio público = recorte − unión de parcelas. Calzada = buffer de los ejes de OSM
    (ancho por tipo) ∩ espacio público encogido SIDEWALK. Acera/plaza = resto."""
    crop = box(-HALF, -HALF, HALF, HALF)
    pp = []
    for q in parcels:
        g = Polygon(q['p'], q.get('h', [])).buffer(0)
        if not g.is_empty:
            pp.append(g)
    # +2 cm y cierre de 0,3 m: tapa las rendijas entre parcelas colindantes mal casadas
    built = unary_union(pp).buffer(0.32, join_style=2).buffer(-0.30, join_style=2)
    # se calcula sobre el recorte ampliado EDGE m y se recorta al final (sin bordillo falso en el borde)
    big = box(-HALF - EDGE, -HALF - EDGE, HALF + EDGE, HALF + EDGE)
    # solo cuenta como espacio público lo que queda ENTRE parcelas (a < 25 m de alguna): donde aún no hay
    # parcelas descargadas no se inventan aceras
    zone = built.buffer(40, resolution=2).buffer(-15, resolution=2)
    pub_big = big.difference(built).intersection(zone)
    public = _clean(pub_big.intersection(crop), 4.0)
    core = pub_big.buffer(-SIDEWALK, join_style=2)
    strips, thin = [], []
    for r in roads:
        w = ROADW.get(r['k'].replace('_link', ''))
        if not w or len(r['p']) < 2:
            continue
        ln = LineString(r['p'])
        if ln.intersects(crop.buffer(20)):
            strips.append(ln.buffer(w / 2, resolution=4, cap_style=1))
            if r['k'] != 'track':
                thin.append(ln.buffer(min(w, NARROW) / 2, resolution=4, cap_style=1))
    road = unary_union(strips).intersection(core) if strips else Polygon()
    # calles estrechas (< ~5,5 m entre linderos): carril mínimo de NARROW m con bordillo de 0,4 m
    if thin:
        road = road.union(unary_union(thin).intersection(pub_big.buffer(-0.4, join_style=2)))
    # apertura: elimina lenguas y restos de menos de ~1,6 m de ancho; redondea los bordes
    road = road.buffer(-0.8, join_style=1, resolution=3).buffer(0.8, join_style=1, resolution=3).intersection(core)
    road = _clean(road.intersection(public), 12.0)
    walk = _clean(public.difference(road), 1.0, simplify=False)
    # Fuera de la zona con parcelas (aún sin datos de Catastro): calzada = eje de OSM con su ancho,
    # acera = franja de 1,6 m a cada lado; ambas recortadas contra los edificios.
    if strips:
        bp = [Polygon(pt['p']).buffer(0) for b in blds for pt in b['parts'] if pt['f'] > 0 and len(pt['p']) >= 3]
        solid = unary_union([g for g in bp if not g.is_empty]).buffer(0.4) if bp else Polygon()
        outside = crop.difference(zone.buffer(2))
        road_o = unary_union(strips).buffer(-0.5).intersection(outside).difference(solid)
        walk_o = unary_union(strips).buffer(1.6).intersection(outside).difference(road_o).difference(solid)
        road_o = _clean(road_o, 12.0); walk_o = _clean(walk_o, 2.0)
        road = _clean(unary_union([road, road_o]), 12.0, simplify=False)
        walk = _clean(unary_union([walk, walk_o]), 1.0, simplify=False)
    return _export(road), _export(walk), public.area, road.area

# ---------------------------------------------------------------- OpenStreetMap
def build_osm():
    T = Transformer.from_crs(4326, 25829, always_xy=True)
    r = ET.Element('osm'); seen = set()
    for fn in sorted(glob.glob(os.path.join(RAW, 'map*.osm'))):
        for el in ET.parse(fn).getroot():
            k = (el.tag, el.get('id'))
            if el.tag in ('node', 'way', 'relation') and k not in seen:
                seen.add(k); r.append(el)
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
    src = os.path.join(RAW, 'overview.jpg')
    if os.path.exists(src):          # vista general de todo el mapa para las teselas lejanas o sin detalle
        Image.open(src).convert('RGB').resize((2048, 2048), Image.LANCZOS).save(os.path.join(OUT, 'overview.jpg'), quality=84, optimize=True)
    elif N > 2:
        t = 2048 // N; ov = Image.new('RGB', (t * N, t * N))
        for i in range(N):
            for j in range(N):
                fn = os.path.join(RAW, f'ortho_{i}_{j}.jpg')
                if os.path.exists(fn): ov.paste(Image.open(fn).convert('RGB').resize((t, t), Image.LANCZOS), (i * t, (N - 1 - j) * t))
        ov.save(os.path.join(OUT, 'overview.jpg'), quality=85, optimize=True)

def available_tiles():
    return [[i, j] for i in range(N) for j in range(N) if os.path.exists(os.path.join(RAW, f'ortho_{i}_{j}.jpg'))]

# ---------------------------------------------------------------- Overture Maps (edificios con fuente IGN/Catastro)
def build_overture(blds, ground):
    """Huellas reales y nº de plantas para todo lo que no cubre la descarga directa de Catastro.
    Archivo: RAW/ov_buildings.geojson (overturemaps download --type=building -f geojson --bbox=...)."""
    fn = os.path.join(RAW, 'ov_buildings.geojson')
    if not os.path.exists(fn):
        return []
    from shapely.strtree import STRtree
    T = Transformer.from_crs(4326, 25829, always_xy=True)
    have = [Polygon(pt['p']).buffer(0) for b in blds for pt in b['parts'] if len(pt['p']) >= 3]
    have = [g for g in have if not g.is_empty]
    tree = STRtree(have) if have else None
    muni = None
    mf = os.path.join(RAW, 'muni_local.json')
    if os.path.exists(mf):
        muni = Polygon(json.load(open(mf))['p']).buffer(250)
    AV = {tuple(t) for t in available_tiles()}
    USE = {'residential': 'residential', 'commercial': 'retail', 'industrial': 'industrial', 'agricultural': 'agriculture',
           'civic': 'publicServices', 'education': 'publicServices', 'medical': 'publicServices', 'religious': 'publicServices', 'service': 'retail'}
    out = []
    for k, f in enumerate(json.load(open(fn, encoding='utf-8'))['features']):
        g = f['geometry']; pr = f['properties']
        polys = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates'] if g['type'] == 'MultiPolygon' else []
        parts = []
        for rings in polys:
            rr = []
            for ring in rings:
                e, nn = T.transform([c[0] for c in ring], [c[1] for c in ring])
                pts = [loc(a, b) for a, b in zip(e, nn)]
                if len(pts) > 1 and pts[0] == pts[-1]: pts.pop()
                rr.append(pts)
            if not rr or len(rr[0]) < 3: continue
            cx = sum(p_[0] for p_ in rr[0]) / len(rr[0]); cz = sum(p_[1] for p_ in rr[0]) / len(rr[0])
            if not inside(cx, cz, -2): continue
            sh = Polygon(rr[0]).buffer(0)
            if sh.is_empty or sh.area < 6: continue
            if (int((cx + HALF) // S), int((HALF - cz) // S)) not in AV: continue      # solo donde hay tesela con detalle
            if tree is not None:
                hit = tree.query(sh)
                if any(have[q].intersection(sh).area > 0.3 * sh.area for q in hit): continue      # ya lo tiene Catastro con más detalle
            fl = pr.get('num_floors') or (max(1, round(pr['height'] / 3.1)) if pr.get('height') else 1)
            part = {'f': int(max(1, min(fl, 12))), 'p': rr[0]}
            if len(rr) > 1: part['h'] = [h for h in rr[1:] if len(h) >= 3]
            parts.append(part)
        if not parts: continue
        gs = [ground(x, z) for pt in parts for x, z in pt['p']]
        out.append({'id': f'OV{k:06d}', 'use': USE.get(pr.get('subtype') or '', 'residential'), 'year': 0, 'src': 'ign', 'parts': parts,
                    'g0': round(min(gs), 2), 'g1': round(max(gs), 2)})
    return out

def build_synthetic_parcels(parcels, roads, blds):
    """Donde no hay parcelas de Catastro: parcelas aproximadas para poder levantar cerramientos.
    Manzana = hueco entre calles; dentro, cada grupo de cuerpos adosados recibe su celda de Voronoi."""
    from shapely.geometry import MultiPoint, Point
    from shapely.ops import voronoi_diagram
    from shapely.strtree import STRtree
    crop = box(-HALF, -HALF, HALF, HALF)
    have = unary_union([Polygon(q['p']).buffer(0) for q in parcels if len(q['p']) >= 3]).buffer(15) if parcels else Polygon()
    strips = []
    for r in roads:
        w = ROADW.get(r['k'].replace('_link', ''))
        if w and len(r['p']) >= 2:
            strips.append(LineString(r['p']).buffer(w / 2 + 1.7, resolution=3, cap_style=2))
    if not strips:
        return []
    mf = os.path.join(RAW, 'muni_local.json')
    zone = Polygon(json.load(open(mf))['p']).buffer(200) if os.path.exists(mf) else crop
    free = zone.intersection(crop).difference(unary_union(strips)).difference(have)
    blocks = [g for g in (free.geoms if hasattr(free, 'geoms') else [free]) if 250 < g.area < 60000]
    solids = []
    for b in blds:
        if b['id'].startswith('OV') or b['id'].startswith('LIDAR'):
            gs = [Polygon(pt['p']).buffer(0) for pt in b['parts'] if pt['f'] > 0 and len(pt['p']) >= 3]
            solids += [g for g in gs if not g.is_empty]
    if not solids:
        return []
    tree = STRtree(solids)
    out = []
    for blk in blocks:
        idx = [i for i in tree.query(blk) if solids[i].representative_point().within(blk)]
        if not idx:
            continue
        built = sum(solids[i].area for i in idx)
        if built / blk.area < 0.06:
            continue                                   # finca casi vacía: sin cerramiento inventado
        groups = unary_union([solids[i].buffer(0.4) for i in idx])
        groups = list(groups.geoms) if hasattr(groups, 'geoms') else [groups]
        cells = [blk]
        if len(groups) > 1:
            try:
                vd = voronoi_diagram(MultiPoint([g.centroid for g in groups]), envelope=blk.envelope.buffer(20))
                cells = [c.intersection(blk) for c in vd.geoms]
            except Exception:
                cells = [blk]
        for c in cells:
            for g in (c.geoms if hasattr(c, 'geoms') else [c]):
                if g.geom_type != 'Polygon' or g.area < 60:
                    continue
                g = g.simplify(0.25)
                pts = [[round(x, 2), round(z, 2)] for x, z in list(g.exterior.coords)[:-1]]
                if len(pts) >= 3:
                    out.append({'id': f'SYN{len(out):05d}', 'p': pts, 'syn': 1})
    return out

def main():
    h, n = build_heights()
    ground = make_sampler(h, n)
    blds = build_buildings(ground)
    roads, areas, walls, trees, pois = build_osm()
    ov = build_overture(blds, ground)
    print(f'edificios de Overture/IGN (huella real y plantas): {len(ov)}')
    blds += ov
    try:      # donde aún no hay huellas de Catastro: volúmenes provisionales del LiDAR
        from massing import massing
        extra = massing(blds, ground, RAW, OX, OY, HALF, roads, avail=available_tiles(), tile=S) if N > 2 else []
        print(f'volúmenes LiDAR provisionales: {len(extra)} edificios, {sum(len(b["parts"]) for b in extra)} partes')
        blds += extra
    except Exception as e:
        print('sin volúmenes LiDAR:', e)
    build_ortho()
    parcels = build_parcels()
    syn = build_synthetic_parcels(parcels, roads, blds)
    print(f'parcelas aproximadas (manzanas + Voronoi) fuera de la zona con Catastro: {len(syn)}')
    pools = build_pools()
    addresses = build_addresses([r['n'] for r in roads if r['n']] + [a['n'] for a in areas if a['n']])
    roadway, sidewalks, a_pub, a_road = build_public(parcels, roads, blds)
    town = {
        'meta': {'name': 'Palomares del Río', 'crs': 'EPSG:25829', 'origin': [OX, OY], 'half': HALF,
                 'cell': CELL, 'grid': n, 'tiles': N, 'tile': S, 'overview': N > 2, 'avail': available_tiles(),
                 'sources': ['Sede Electrónica del Catastro (INSPIRE)', 'PNOA / MDT05 © Instituto Geográfico Nacional (CC-BY 4.0 scne.es)',
                             '© OpenStreetMap contributors (ODbL)']},
        'buildings': blds, 'roads': roads, 'areas': areas, 'walls': walls, 'trees': trees, 'pois': pois,
        'parcels': parcels + syn, 'pools': pools, 'addresses': addresses, 'roadway': roadway, 'sidewalks': sidewalks,
    }
    # huecos de la calzada a lo largo de los ejes de las vías rodadas (vados, uniones sin cerrar, tramos sin
    # calzada): tools/fix_roadway.py
    from fix_roadway import fix as fix_roadway
    fix_roadway(town)
    # huellas del IGN que son una manzana entera (bloque + locales + patios + solares) o que repiten edificios de
    # Catastro: se parten con Catastro (RAW/cbp_*.gml) o, si no hay, con el LiDAR (tools/split_blocks.py; después de
    # la calzada, que no cambia)
    if N > 2:
        os.environ.setdefault('PS_RAW', os.path.relpath(RAW, ROOT))
        from split_blocks import split as split_blocks, write_map
        write_map(split_blocks(town))
        blds = town['buildings']
    with open(os.path.join(OUT, 'town.json'), 'w', encoding='utf-8') as f:
        json.dump(town, f, ensure_ascii=False, separators=(',', ':'))
    np_ = sum(len(b['parts']) for b in blds)
    print(f'edificios {len(blds)}  partes {np_}  calles {len(roads)}  áreas {len(areas)}  muros {len(walls)}  árboles {len(trees)}  pois {len(pois)}')
    print(f'parcelas {len(parcels)}  piscinas {len(pools)}  portales {len(addresses)}  calzada {len(roadway)} pol. ({a_road:.0f} m²)  '
          f'aceras {len(sidewalks)} pol.  espacio público {a_pub:.0f} m² ({100 * a_pub / (4 * HALF * HALF):.1f} % del recorte)')
    print(f'terreno {n}x{n}  {h.min():.1f}–{h.max():.1f} m   town.json {os.path.getsize(os.path.join(OUT, "town.json")) / 1e6:.2f} MB')
    # edificios que el LiDAR ve y ninguna fuente de huellas trae (revisados con ortofoto): tools/add_missing.py
    if N > 2:
        import add_missing
        add_missing.main()

if __name__ == '__main__':
    main()
