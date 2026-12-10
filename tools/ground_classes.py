#!/usr/bin/env python3
"""Suelo «modelado»: clasificación del terreno por tesela a 0,25 m/px, marcas viales, tinte de baja
frecuencia y aceras elevadas con bordillo.

Entradas: town.json (calzada y aceras = espacio público de Catastro, parcelas, edificios, piscinas, áreas y
vías de OSM, pasos de peatones y señales de stop/ceda) y la ortofoto limpia public/data/ground_i_j.jpg (sin
coches y con sombras atenuadas; tools/clean_ortho.py). Dentro de parcelas y en el campo decide el COLOR de la
ortofoto (vegetación / tierra / pavimento claro); en el espacio público mandan los polígonos.

Salidas (public/data):
  gcls_i_j.png   1600² RGB:  R = clase·16 (+8 si la pintura es amarilla), G = pintura vial (0..255, suave),
                             B = distancia con signo al borde de la calzada (128 + 127·d, d en m, ±1 m;
                             negativa dentro de la calzada): el bordillo sale exacto, sin escalones de píxel.
  gtint_i_j.jpg  400² RGB:   tinte = color medio local de la ortofoto de esa clase (σ ≈ 3 m, sin sombras ni
                             copas) ÷ color medio de la clase en todo el término, × 0,5.
  gwalk_i_j.bin  aceras elevadas: vértices (x, z, realce), triángulos (cortados por la malla de 4 m del MDT para
                 apoyarse exactamente en el terreno) y aristas de borde (bordillo / canto) — ver src/ground-walk.js.
  gclass.json    nombres de las clases y colores de referencia.
Uso: PS_RAW=data/raw_muni PS_OUT=public/data python3 tools/ground_classes.py [i_j ...]"""
import os, sys, json, math, struct, tempfile
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
import shapely
from shapely.geometry import Polygon, LineString, Point, box, MultiPolygon
from shapely.ops import unary_union
from common import Grid, PolyIndex, load_town, D

CLASSES = ['tierra', 'asfalto', 'adoquin', 'acera', 'losas', 'albero', 'cesped', 'jardin', 'cultivo', 'olivar',
           'camino', 'pista', 'piscina', 'patio', 'matorral', 'bordillo']
C = {n: i for i, n in enumerate(CLASSES)}
ROADC = (C['asfalto'], C['adoquin'])
RAISE_OK = (C['acera'], C['losas'], C['cesped'], C['albero'], C['jardin'], C['patio'], C['asfalto'], C['adoquin'], C['bordillo'])
PAVED = (C['acera'], C['losas'], C['adoquin'], C['bordillo'])   # pavimento que sigue a la cota de la acera
CURB_H = 0.12                      # altura del bordillo (m)
WIDE_MAX = 80.0                    # una acera/plaza pavimentada sigue elevada hasta esta distancia de la calzada
VADO_HW, VADO_T, VADO_D = 1.5, 1.0, 1.2   # vado: semiancho del acceso, transición lateral y fondo de la rampa (m)
# Vados DESACTIVADOS: las únicas pruebas de acceso (vías «service» de OSM que cruzan la acera, 14 en todo el
# término) caen casi todas en entradas de aparcamiento donde la calzada ya corta la acera, y en alguna el
# rebaje dejaba un escalón de 12 cm en la acera (Joaquín Rodrigo, −523, −509). Para activarlos: PS_VADOS=1.
VADOS_ON = os.environ.get('PS_VADOS') == '1'
HALO = 16.0                        # margen de la ventana (m)
PLAZA = (30.0, 10.0)               # Plaza de Andalucía (centro del casco)
DRIVE = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
         'service', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'track', 'pedestrian'}
TMP = os.path.join(tempfile.gettempdir(), 'ps_gclass'); os.makedirs(TMP, exist_ok=True)

town = load_town(); G = Grid(town); K = G.ppm; HALF = G.half; S = G.S

def P(pl):
    g = Polygon(pl['p'], pl.get('h', [])) if isinstance(pl, dict) else Polygon(pl)
    return g if g.is_valid else g.buffer(0)

# ------------------------------------------------------------------ preparación global (vectorial)
areas = {}
for a in town.get('areas', []):
    if len(a['p']) >= 3: areas.setdefault(a['k'], []).append(a)
IDX = {
    'road': PolyIndex(town['roadway']), 'walk': PolyIndex(town['sidewalks']), 'parcel': PolyIndex([p for p in town['parcels'] if P(p).area < 4000]),      # parcelas urbanas (las rústicas son campo)
    'bld': PolyIndex([{'p': pt['p']} for b in town['buildings'] for pt in b['parts'] if pt['f'] > 0 and len(pt['p']) >= 3]),
    'pool': PolyIndex(list(town.get('pools', [])) + areas.get('swimming_pool', [])),
}
for k in ['park', 'pitch', 'playground', 'plaza', 'grass', 'orchard', 'farmland', 'wood', 'scrub', 'heath', 'parking',
          'garden', 'fountain', 'water', 'greenfield']:
    IDX['a_' + k] = PolyIndex(areas.get(k, []))
ROADS = [r for r in town['roads'] if len(r['p']) >= 2]
road_geom = shapely.union_all([P(p) for p in town['roadway']]) if town['roadway'] else Polygon()
road_tree = shapely.STRtree([P(p) for p in town['roadway']])

def roads_near(x0, z0, x1, z1):
    return [ri for ri, r in enumerate(ROADS) if any(x0 <= p[0] <= x1 and z0 <= p[1] <= z1 for p in r['p'])
            or (min(p[0] for p in r['p']) <= x1 and max(p[0] for p in r['p']) >= x0 and min(p[1] for p in r['p']) <= z1 and max(p[1] for p in r['p']) >= z0)]

def cobble_roads():
    """Calles adoquinadas del casco: cerca de la Plaza de Andalucía, edificación antigua (mediana del año de
    construcción ≤ 1975), calzada estrecha y pavimento claro en la ortofoto (el asfalto es más oscuro)."""
    from shapely import STRtree
    bl = [(P(pt['p']), b['year']) for b in town['buildings'] for pt in b['parts'] if pt['f'] > 0 and len(pt['p']) >= 3 and b.get('year')]
    tree = STRtree([g for g, _ in bl]); years = np.array([y for _, y in bl])
    rwb = road_geom.boundary; out = set()
    for ri, r in enumerate(ROADS):
        if r['k'] not in ('residential', 'living_street', 'tertiary', 'unclassified', 'service', 'secondary', 'pedestrian'): continue
        ln = LineString(r['p'])
        if ln.distance(Point(*PLAZA)) > 420: continue
        pts = [ln.interpolate(t, normalized=True) for t in np.linspace(0.05, 0.95, 15)]
        ins = [p for p in pts if road_geom.contains(p)]
        if len(ins) < 3: continue
        w = np.median([2 * rwb.distance(p) for p in ins])
        idx = tree.query(ln.buffer(15)); yr = np.median(years[idx]) if len(idx) else 2000
        lum = []
        for p in ins:
            c = int((p.x + HALF) * K); rr = int((p.y + HALF) * K)
            a = G._tile('ground_{i}_{j}.jpg', c // G.tp, G.T - 1 - rr // G.tp, D)
            if a is not None: lum.append(a[rr % G.tp, c % G.tp].astype(float).mean() / 255)
        if not lum: continue
        lum = float(np.median(lum))
        if (yr <= 1975 and w <= 6.6 and lum >= 0.52) or r['k'] == 'living_street':
            out.add(ri)
    return out

def drive_dir(x, z, maxd=10.0):
    """Eje de vía rodada más cercano: (dist, dirección unitaria, índice de vía, índice de segmento)."""
    best = (1e9, None, -1, -1)
    for ri, r in enumerate(ROADS):
        if r['k'] not in DRIVE or r['k'] == 'pedestrian': continue
        p = r['p']
        if min(q[0] for q in p) > x + maxd or max(q[0] for q in p) < x - maxd or min(q[1] for q in p) > z + maxd or max(q[1] for q in p) < z - maxd: continue
        for i in range(len(p) - 1):
            ax, az = p[i]; bx, bz = p[i + 1]; dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz or 1e-9
            t = min(1, max(0, ((x - ax) * dx + (z - az) * dz) / l2)); ex, ez = ax + dx * t - x, az + dz * t - z
            d = math.hypot(ex, ez)
            if d < best[0]: l = math.sqrt(l2); best = (d, (dx / l, dz / l), ri, i)
    return best

def march(x, z, ux, uz, inside, maxd=16.0, step=0.1):
    """Avanza desde (x,z) en la dirección u mientras siga dentro de la calzada; devuelve la distancia al borde."""
    t = 0.0
    while t < maxd:
        if not inside(x + ux * (t + step), z + uz * (t + step)): return t + step / 2
        t += step
    return None

def crossings():
    """Pasos de peatones de OSM sobre la calzada: centro, dirección de la vía y extremos en los bordillos."""
    inside = lambda x, z: road_geom.contains(Point(x, z))
    out = []
    for p in town['pois']:
        if p['k'] != 'crossing': continue
        x, z = p['p']
        if not inside(x, z): continue
        d, u, ri, si = drive_dir(x, z, 8)
        if u is None or d > 6: continue
        nx, nz = -u[1], u[0]
        a = march(x, z, nx, nz, inside); b = march(x, z, -nx, -nz, inside)
        if a is None or b is None or a + b > 24: continue
        out.append({'c': (x, z), 'u': u, 'n': (nx, nz), 'a': a, 'b': b})
    return out

VADOS = None
TER_PLAZA = Polygon([(10.73, 16.06), (13.17, 15.42), (33.41, 10.11), (38.69, 27.41), (24.6, 33.49), (16.41, 36.55)])   # = TERRACES (src/terrain.js)

def vados():
    """Vados (bordillo rebajado frente a un acceso de vehículos), solo donde hay evidencia: una vía «service»
    de OSM (entrada a cochera, nave o aparcamiento) que cruza la acera desde la calzada hacia una parcela o
    explanada. Devuelve (x, z, u, n, semiancho): punto en el bordillo, dirección del bordillo y normal hacia
    dentro de la acera."""
    sw = shapely.union_all([P(p) for p in town['sidewalks']])
    rb = road_geom.boundary
    out = []
    for r in ROADS:
        if r['k'] != 'service': continue
        ln = LineString(r['p'])
        if not ln.intersects(sw): continue
        cr = ln.intersection(sw).difference(road_geom)
        for g in shapely.get_parts(cr):
            if g.geom_type != 'LineString' or not 0.6 < g.length < 14: continue
            a, b = Point(g.coords[0]), Point(g.coords[-1])
            da, db = road_geom.distance(a), road_geom.distance(b)
            if min(da, db) > 0.3 or max(da, db) < 0.6: continue          # debe arrancar en el bordillo y entrar
            p, q = (a, b) if da < db else (b, a)
            # normal hacia dentro: perpendicular al bordillo en p, del lado de la acera
            c = rb.interpolate(rb.project(p)); t0 = rb.project(p)
            e0, e1 = rb.interpolate(t0 - 1.0), rb.interpolate(t0 + 1.0)
            ux, uz = e1.x - e0.x, e1.y - e0.y; l = math.hypot(ux, uz)
            if l < 1e-3: continue
            ux, uz = ux / l, uz / l; nx, nz = -uz, ux
            if (q.x - c.x) * nx + (q.y - c.y) * nz < 0: nx, nz = -nx, -nz
            if any(math.hypot(c.x - v[0], c.y - v[1]) < 4 for v in out): continue
            out.append((c.x, c.y, (ux, uz), (nx, nz), VADO_HW))
    return out

def stop_lines():
    """Líneas de detención (stop: continua; ceda el paso: discontinua) en el carril que llega al cruce."""
    inside = lambda x, z: road_geom.contains(Point(x, z))
    out = []
    for p in town['pois']:
        if p['k'] not in ('stop', 'give_way'): continue
        x, z = p['p']
        if not inside(x, z): continue
        d, u, ri, si = drive_dir(x, z, 6)
        if u is None or d > 4: continue
        r = ROADS[ri]; pts = r['p']
        # sentido hacia el extremo (cruce) más cercano de la vía
        d0 = math.hypot(pts[0][0] - x, pts[0][1] - z); d1 = math.hypot(pts[-1][0] - x, pts[-1][1] - z)
        ux, uz = u if d1 < d0 else (-u[0], -u[1])
        rx, rz = -uz, ux                                  # derecha mirando hacia el cruce
        right = march(x, z, rx, rz, inside); left = march(x, z, -rx, -rz, inside)
        if right is None or left is None: continue
        a = left if r.get('ow') else 0.15
        out.append({'c': (x, z), 'r': (rx, rz), 'from': -a, 'to': right - 0.2, 'stop': p['k'] == 'stop'})
    return out

# ------------------------------------------------------------------ raster
def win_xy(R0, R1, C0, C1):
    xs = (np.arange(C0, C1) + 0.5) / K - HALF; zs = (np.arange(R0, R1) + 0.5) / K - HALF
    return xs, zs

def raster(key, R0, R1, C0, C1):
    return G.raster(IDX[key], R0, R1, C0, C1)

def draw_lines(lines, R0, R1, C0, C1, width_m, value=1, im=None, mode='L'):
    if im is None: im = Image.new(mode, (C1 - C0, R1 - R0), 0)
    d = ImageDraw.Draw(im)
    for ln, v in lines:
        pts = [((x + HALF) * K - C0, (z + HALF) * K - R0) for x, z in ln]
        d.line(pts, fill=v if v is not None else value, width=max(1, int(round(width_m * K))), joint='curve')
    return im

def disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]; return x * x + y * y <= r * r

def opening(m, r): return ndi.binary_opening(m, structure=disk(r)) if r > 0 else m

def majority(cls, mask, classes, size):
    """Filtro de moda (solo dentro de mask) entre las clases dadas."""
    best = np.full(cls.shape, -1.0, np.float32); out = cls.copy()
    for c in classes:
        f = ndi.uniform_filter((cls == c).astype(np.float32), size)
        sel = mask & (f > best); out[sel] = c; best[sel] = f[sel]
    return out

def fill_unknown(cls, unknown, zone):
    """Los píxeles desconocidos (copas, sombras) toman la clase del conocido más cercano de la misma zona."""
    if not unknown.any(): return cls
    src = ~(unknown | ~zone)
    if not src.any(): return cls
    idx = ndi.distance_transform_edt(~src, return_distances=False, return_indices=True)
    out = cls.copy(); out[unknown & zone] = cls[idx[0], idx[1]][unknown & zone]
    return out

def big_only(m, min_m2):
    """Solo las manchas de al menos min_m2 m²."""
    lab, n = ndi.label(m)
    if not n: return m
    a = ndi.sum(m, lab, index=np.arange(1, n + 1)) / (K * K)
    k = np.zeros(n + 1, bool); k[1:] = a >= min_m2
    return k[lab]

def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def regular_zebras(rects):
    """Agrupa franjas paralelas y cercanas (pasos de cebra vistos en la ortofoto) y las rehace iguales:
    misma orientación, mismo largo y paso regular, como están pintadas de verdad."""
    cand = [k for k, r in enumerate(rects) if not r[6] and 1.4 <= 2 * r[4] <= 6.5 and 0.15 <= 2 * r[5] <= 0.7]
    if len(cand) < 3: return rects, []
    P = np.array([[rects[k][0], rects[k][1]] for k in cand]); U = np.array([[rects[k][2], rects[k][3]] for k in cand])
    par = [-1] * len(cand)
    def f(a):
        while par[a] >= 0: a = par[a]
        return a
    for a in range(len(cand)):
        for b in range(a + 1, len(cand)):
            if abs(U[a] @ U[b]) > 0.96 and np.hypot(*(P[a] - P[b])) < 1.8:
                ra, rb = f(a), f(b)
                if ra != rb: par[rb] = ra
    groups = {}
    for a in range(len(cand)): groups.setdefault(f(a), []).append(a)
    out = [r for k, r in enumerate(rects) if k not in set(cand)]; zones = []
    for g in groups.values():
        if len(g) < 3:
            out += [rects[cand[a]] for a in g]; continue
        u = U[g].copy(); u[u @ u[0] < 0] *= -1; u = u.mean(0); u /= np.hypot(*u); n = np.array([-u[1], u[0]])
        c = P[g].mean(0); tn = (P[g] - c) @ n; tu = (P[g] - c) @ u
        hl = np.median([rects[cand[a]][4] for a in g]); um = np.median(tu)
        ph = math.atan2(np.sin(2 * np.pi * tn).mean(), np.cos(2 * np.pi * tn).mean()) / (2 * np.pi)
        k0, k1 = int(math.floor(tn.min() - ph + 0.5)), int(math.floor(tn.max() - ph + 0.5))
        zones.append([tuple(c + n * (k + ph + sg * 0.8) + u * (um + su * (hl + 0.4))) for k, sg, su in ((k0, -1, -1), (k1, 1, -1), (k1, 1, 1), (k0, -1, 1))])
        for k in range(k0, k1 + 1):
            q = c + n * (k + ph) + u * um
            out.append((q[0], q[1], u[0], u[1], hl, 0.25, False))
    return out, zones

# ------------------------------------------------------------------ una tesela
def classify(ij, win, cob, XS, STOPS):
    (i, j), (R0, R1, C0, C1), (a0, a1, b0, b1) = ij, win[0], win[1]
    H, W = R1 - R0, C1 - C0
    xs, zs = win_xy(R0, R1, C0, C1)
    x0w, x1w, z0w, z1w = xs[0], xs[-1], zs[0], zs[-1]
    img = G.window('ground_{i}_{j}.jpg', R0, R1, C0, C1, base=D).astype(np.float32) / 255
    a = ndi.gaussian_filter(img, (1.0, 1.0, 0))
    r_, g_, b_ = a[..., 0], a[..., 1], a[..., 2]
    lum = a.mean(2); sat = a.max(2) - a.min(2)
    exg = (2 * g_ - r_ - b_) / (r_ + g_ + b_ + 1e-3)
    veg = (exg > 0.055) & (g_ > b_ + 0.02)
    dark = lum < 0.16
    paved = (sat < 0.085) & (lum > 0.40)
    brown = (r_ - b_ > 0.07) & ~veg & ~paved

    road = raster('road', R0, R1, C0, C1); walk = raster('walk', R0, R1, C0, C1) & ~road
    parcel = raster('parcel', R0, R1, C0, C1) & ~road & ~walk
    bld = raster('bld', R0, R1, C0, C1)
    A = {k[2:]: raster(k, R0, R1, C0, C1) for k in IDX if k.startswith('a_')}
    pool = raster('pool', R0, R1, C0, C1)
    # copas de árbol (árboles detectados/OSM): no deciden la clase del suelo
    trees = np.zeros((H, W), bool)
    T = np.array(town.get('trees') or [[1e9, 1e9]], np.float32)
    sel = (T[:, 0] > x0w - 4) & (T[:, 0] < x1w + 4) & (T[:, 1] > z0w - 4) & (T[:, 1] < z1w + 4)
    if sel.any():
        im = Image.new('L', (W, H), 0); dr = ImageDraw.Draw(im); rr = 2.6 * K
        for x, z in T[sel]:
            cx, cz = (x + HALF) * K - C0, (z + HALF) * K - R0; dr.ellipse([cx - rr, cz - rr, cx + rr, cz + rr], fill=1)
        trees = np.asarray(im) > 0
    canopy = trees & (veg | (lum < 0.3))
    unknown = dark | canopy

    zone = ndi.distance_transform_edt(~(parcel | walk | road)) < 30 * K if (parcel | walk | road).any() else np.zeros((H, W), bool)
    cls = np.full((H, W), C['tierra'], np.uint8)
    # campo y descampados
    bigveg_ = opening(veg, int(3 * K))                    # sembrados verdes (grandes) frente a matas y árboles sueltos
    nat = np.where(zone, np.where(veg, C['matorral'], C['tierra']), np.where(veg & ~bigveg_, C['matorral'], C['cultivo'])).astype(np.uint8)
    nat = majority(nat, np.ones_like(veg), [C['matorral'], C['tierra'], C['cultivo']], 9)
    cls[:] = nat
    # explanadas pavimentadas y edificios fuera del casco (naves, cortijos, subestaciones)
    L00 = img.mean(2); std0 = np.sqrt(np.maximum(ndi.gaussian_filter(L00 * L00, 2) - ndi.gaussian_filter(L00, 2) ** 2, 0))
    cls[opening(paved & (std0 < 0.04) & ((r_ - b_) < 0.06), int(1.5 * K))] = C['patio']
    cls[bld] = C['patio']
    for k, v in [('farmland', 'cultivo'), ('orchard', 'olivar'), ('wood', 'matorral'), ('scrub', 'matorral'), ('heath', 'matorral'), ('greenfield', 'tierra')]:
        cls[A[k]] = C[v]
    # zonas verdes y áreas de OSM
    for k in ('grass', 'garden'):
        cls[A[k]] = np.where(veg[A[k]], C['cesped'], C['matorral'] if k == 'grass' else C['jardin'])
    park = A['park']
    Lp = img.mean(2); stdp = np.sqrt(np.maximum(ndi.gaussian_filter(Lp * Lp, 3) - ndi.gaussian_filter(Lp, 3) ** 2, 0))
    lawn = big_only(opening(veg & ~canopy & (lum > 0.26) & (stdp < 0.06), int(1.5 * K)), 35)
    pav = np.zeros_like(lawn)       # (el pavimento de los parques viene de OSM: plaza/peatonal; por color confunde sombras)
    pk = np.where(lawn, C['cesped'], np.where(pav, C['losas'], C['albero'])).astype(np.uint8)
    cls[park] = pk[park]
    # parcelas privadas: jardín / patio pavimentado / tierra según el color
    # textura local (σ ≈ 0,5 m): lo pavimentado es liso y de color neutro; la tierra y la hierba seca, rugosas
    L0 = img.mean(2)
    std = np.sqrt(np.maximum(ndi.gaussian_filter(L0 * L0, 2) - ndi.gaussian_filter(L0, 2) ** 2, 0))
    neutral = (r_ - b_) < 0.065
    smooth = std < 0.045
    drygrass = ~veg & (g_ - b_ > 0.06) & ~smooth
    pc = np.where(veg, C['jardin'], np.where(neutral & smooth & (lum > 0.3) | paved & smooth, C['patio'],
                  np.where(drygrass, C['matorral'], np.where(~smooth | brown, C['tierra'], C['patio'])))).astype(np.uint8)
    pc = majority(pc, parcel, [C['jardin'], C['patio'], C['tierra'], C['matorral']], 7)
    # piscinas sin polígono: agua azul turquesa, compacta (8–250 m²)
    pw = (b_ > r_ + 0.07) & (g_ > r_ + 0.03) & (lum > 0.38)
    pw = ndi.binary_opening(pw, structure=disk(2))
    lp, npw = ndi.label(pw)
    if npw:
        pa_ = ndi.sum(pw, lp, index=np.arange(1, npw + 1)) / (K * K)
        pk_ = np.zeros(npw + 1, bool); pk_[1:] = (pa_ > 8) & (pa_ < 250)
        # solo dentro de parcelas privadas (o en el campo, lejos de calzada y acera: fincas sin parcela de
        # Catastro); el turquesa en la vía pública (coches, lonas, pintura) no es piscina
        pub = ndi.distance_transform_edt(~(road | walk)) < 6 * K
        pool |= ndi.binary_closing(pk_[lp], structure=disk(1)) & (parcel | ~pub)
    pc[bld] = C['patio']
    cls[parcel] = pc[parcel]
    # espacio público no rodado: acera salvo zonas grandes claramente verdes o de tierra
    wc = np.full((H, W), C['acera'], np.uint8)
    bigveg = big_only(opening(veg & ~canopy & (lum > 0.24), int(1.2 * K)), 25); bigsoil = opening(brown & (sat > 0.1) & ~trees, int(1.6 * K))
    wc[bigsoil] = C['tierra']; wc[bigveg] = C['cesped']
    wc = majority(wc, walk, [C['acera'], C['cesped'], C['tierra']], 5)
    cls[walk] = wc[walk]
    cls = fill_unknown(cls, unknown, parcel); cls = fill_unknown(cls, unknown & ~zone, ~zone)
    cls[walk & park] = pk[walk & park]
    for k, v in [('plaza', 'losas'), ('playground', 'albero'), ('pitch', 'pista'), ('parking', 'asfalto')]:
        cls[A[k]] = C[v]
    # caminos de tierra y senderos (fuera de la calzada)
    lines = []
    for r in ROADS:
        if r['k'] in ('track', 'path', 'footway', 'cycleway', 'bridleway'):
            if min(p[0] for p in r['p']) > x1w or max(p[0] for p in r['p']) < x0w or min(p[1] for p in r['p']) > z1w or max(p[1] for p in r['p']) < z0w: continue
            lines.append((r['p'], {'track': 3, 'path': 1, 'footway': 2, 'cycleway': 2, 'bridleway': 1}[r['k']]))
    if lines:
        lim = Image.new('L', (W, H), 0)
        for wdt, val in ((3.0, 3), (2.0, 2), (1.4, 1)):
            draw_lines([(p, v) for p, v in lines if v == val], R0, R1, C0, C1, wdt, im=lim)
        lm = np.asarray(lim) > 0
        natural = np.isin(cls, [C['tierra'], C['matorral'], C['cultivo'], C['olivar'], C['cesped']]) & ~parcel & ~walk & ~road
        cls[lm & natural & park] = C['albero']
        cls[lm & natural & ~park & ~veg] = C['camino']
        cls[lm & natural & ~park & veg & (np.asarray(lim) == 3)] = C['camino']
    # calzada: asfalto, adoquín del casco, camino de tierra (pistas sin asfaltar), losas (calles peatonales)
    lab = Image.new('I', (W, H), 0); near = [ri for ri in roads_near(x0w - 20, z0w - 20, x1w + 20, z1w + 20) if ROADS[ri]['k'] in DRIVE]
    draw_lines([(ROADS[ri]['p'], ri + 1) for ri in near], R0, R1, C0, C1, 0.5, im=lab)
    lab = np.asarray(lab)
    rc = np.full((H, W), C['asfalto'], np.uint8)
    if (lab > 0).any():
        idx = ndi.distance_transform_edt(lab == 0, return_distances=False, return_indices=True)
        nl = lab[idx[0], idx[1]] - 1
        kind = np.array(['' if ri < 0 else ROADS[ri]['k'] for ri in range(-1, len(ROADS))])[nl + 1]
        isc = np.zeros(len(ROADS) + 1, bool); isc[[ri + 1 for ri in cob]] = True
        rc[isc[nl + 1]] = C['adoquin']
        asph = (sat < 0.07) & (lum < 0.5)
        rc[(kind == 'track') & ~opening(asph, 4)] = C['camino']
        rc[kind == 'pedestrian'] = C['losas']
    cls[road] = rc[road]
    # carreteras y caminos sin polígono de calzada (campo): eje de OSM con su ancho
    rl = Image.new('L', (W, H), 0)
    RW = {'motorway': 9, 'trunk': 8, 'primary': 7.5, 'secondary': 7, 'tertiary': 6.5, 'unclassified': 5.5, 'residential': 5.5,
          'living_street': 4.5, 'service': 4, 'track': 3}
    for ri in near:
        k = ROADS[ri]['k'].replace('_link', '')
        if k in RW: draw_lines([(ROADS[ri]['p'], 2 if k == 'track' else 1)], R0, R1, C0, C1, RW[k] - 0.6, im=rl)
    rl = np.asarray(rl); free = ~(road | walk | parcel | bld | pool)
    asph = (sat < 0.08) & (lum < 0.52)
    cls[(rl == 1) & free] = C['asfalto']
    cls[(rl == 2) & free] = np.where(opening(asph, 4), C['asfalto'], C['camino'])[(rl == 2) & free]
    cls[A['fountain']] = C['losas']; cls[A['water'] | pool] = C['piscina']

    # ---------------------------------------------------------- distancia con signo al borde de la calzada (exacta)
    sdf = np.full((H, W), 1.0, np.float32); sdf[road] = -1.0
    din = ndi.distance_transform_edt(road); dout = ndi.distance_transform_edt(~road)
    band = (np.where(road, din, dout) < 1.3 * K)
    if band.any() and road.any():
        geoms = road_tree.query(box(x0w - 2, z0w - 2, x1w + 2, z1w + 2))
        segs = []
        for gi in geoms:
            g = road_tree.geometries[gi]
            for ring in [g.exterior, *g.interiors]:
                c = np.asarray(ring.coords)
                segs.extend(shapely.linestrings(np.stack([c[:-1], c[1:]], 1)))
        if segs:
            st = shapely.STRtree(segs)
            rr, cc = np.nonzero(band)
            pts = shapely.points(xs[cc], zs[rr])
            _, dist = st.query_nearest(pts, return_distance=True, all_matches=False)
            ins = shapely.contains_xy(road_geom, xs[cc], zs[rr])
            sdf[rr, cc] = np.clip(np.where(ins, -dist, dist), -1, 1)
            # la clase de calzada sigue exactamente al polígono
            cls[rr[ins & ~np.isin(cls[rr, cc], ROADC)], cc[ins & ~np.isin(cls[rr, cc], ROADC)]] = C['asfalto']

    # ---------------------------------------------------------- marcas viales
    paintzone = (road | A['parking']) & (sdf < -0.25)
    L = img.mean(2)
    bgsrc = L.copy()
    if paintzone.any():
        idx = ndi.distance_transform_edt(~paintzone, return_distances=False, return_indices=True); bgsrc = L[idx[0], idx[1]]
    sm = bgsrc[::2, ::2]
    bg = ndi.percentile_filter(sm, 30, size=11)
    bg = np.asarray(Image.fromarray(bg).resize((W, H), Image.BILINEAR))
    con = L - bg
    sat0 = img.max(2) - img.min(2)
    yel = (img[..., 0] > 0.42) & (img[..., 1] > 0.34) & ((img[..., 0] + img[..., 1]) / 2 - img[..., 2] > 0.13) & (con > 0.03)
    wht = (con > 0.09) & (sat0 < 0.13) & (L > 0.42)
    # rigola (franja clara de hormigón o granito junto al bordillo): clase propia, no es pintura
    gut = road & (sdf > -0.8) & (sdf < 0) & (con > 0.07) & (sat0 < 0.12) & ~yel
    gut = ndi.binary_closing(gut, structure=disk(1))
    lg, ng = ndi.label(gut)
    if ng:
        ga = ndi.sum(gut, lg, index=np.arange(1, ng + 1)) / (K * K)
        gk = np.zeros(ng + 1, bool); gk[1:] = ga > 2.5
        gut = gk[lg] & road & (sdf < 0)
        cls[gut] = C['bordillo']
    else: gut = np.zeros((H, W), bool)
    cand = (wht | yel) & paintzone & ((sdf < -0.6) | yel) & ~gut
    # lo grueso (coches claros, parches) se quita entero; lo fino que lo toca se conserva
    thickm = ndi.binary_dilation(opening(cand, 2), iterations=1)
    cand &= ~thickm
    lab2, n2 = ndi.label(cand, structure=np.ones((3, 3)))
    paint = np.zeros((H, W), np.float32); yflag = np.zeros((H, W), bool); rects = []
    if n2:
        area = ndi.sum(cand, lab2, index=np.arange(1, n2 + 1)) / (K * K)
        ylw = ndi.mean(yel, lab2, index=np.arange(1, n2 + 1))
        # forma: longitud y anchura por los momentos de segundo orden (marcas = trazos finos y alargados)
        rr_, cc_ = np.nonzero(lab2); ll = lab2[rr_, cc_]; idx_ = np.arange(1, n2 + 1)
        cnt = np.maximum(ndi.sum(np.ones_like(ll), ll, idx_), 1)
        mr = ndi.sum(rr_, ll, idx_) / cnt; mc = ndi.sum(cc_, ll, idx_) / cnt
        vrr = ndi.sum(rr_ * rr_, ll, idx_) / cnt - mr * mr + 1 / 12; vcc = ndi.sum(cc_ * cc_, ll, idx_) / cnt - mc * mc + 1 / 12
        vrc = ndi.sum(rr_ * cc_, ll, idx_) / cnt - mr * mc
        tr_ = vrr + vcc; dt_ = np.sqrt(np.maximum((vrr - vcc) ** 2 / 4 + vrc ** 2, 0))
        lng = np.sqrt(12 * (tr_ / 2 + dt_)) / K; wid = np.sqrt(12 * np.maximum(tr_ / 2 - dt_, 0)) / K
        bright = ndi.mean(L[rr_, cc_], ll, idx_)
        keep = np.zeros(n2 + 1, bool)
        keep[1:] = (area < 60) & (area >= 0.25) & (lng >= 1.0) & ((wid <= 0.75) & (lng >= 2.2 * wid)) & ((bright > 0.55) | (ndi.mean(yel[rr_, cc_], ll, idx_) > 0.5))
        # marcas cortas (franjas de cebra, discontinuas, líneas de detención): se redibujan como rectángulos
        # limpios ajustados por momentos; las largas (continuas, curvas) quedan en ráster
        short = keep[1:] & (lng <= 7.0)
        th = 0.5 * np.arctan2(2 * vrc, vrr - vcc)
        for k_ in np.nonzero(short)[0]:
            cx_, cz_ = xs[0] + mc[k_] / K, zs[0] + mr[k_] / K
            ux_, uz_ = math.sin(th[k_]), math.cos(th[k_])
            rects.append((cx_, cz_, ux_, uz_, lng[k_] / 2, min(max(wid[k_], 0.15), 0.6) / 2, ylw[k_] > 0.5))
        keep[1:] &= ~short
        km = keep[lab2]
        km = ndi.binary_dilation(km, iterations=1) & paintzone & ~gut
        paint = np.clip((con - 0.03) / 0.10, 0, 1) * km
        yy = np.zeros(n2 + 1, bool); yy[1:] = ylw > 0.5
        yflag = ndi.binary_dilation(yy[lab2] & km, iterations=2)
    # pasos de cebra y líneas de detención donde la ortofoto no los muestra
    SS = 4
    syn = Image.new('L', (W * SS, H * SS), 0); sd_ = ImageDraw.Draw(syn)
    tp = lambda x, z: (((x + HALF) * K - C0) * SS, ((z + HALF) * K - R0) * SS)
    nzeb = 0
    rects, zz = regular_zebras(rects)
    boxes = []; erased = []    # marcas rectangulares (centro, eje u, semilargo, semiancho): esquinas vivas
    if zz:      # dentro de un paso de cebra regularizado no queda pintura en ráster
        zm = Image.new('L', (W, H), 0); zd = ImageDraw.Draw(zm)
        for q in zz: zd.polygon([((x + HALF) * K - C0, (z + HALF) * K - R0) for x, z in q], fill=1)
        paint[np.asarray(zm) > 0] = 0
    ysyn = Image.new('L', (W, H), 0); yd_ = ImageDraw.Draw(ysyn)
    rimg = Image.new('L', (W * SS, H * SS), 0); rd_ = ImageDraw.Draw(rimg)
    for (cx_, cz_, ux_, uz_, hl, hw, yl) in rects:
        nx_, nz_ = -uz_, ux_
        q = [(cx_ + ux_ * hl + nx_ * hw, cz_ + uz_ * hl + nz_ * hw), (cx_ - ux_ * hl + nx_ * hw, cz_ - uz_ * hl + nz_ * hw),
             (cx_ - ux_ * hl - nx_ * hw, cz_ - uz_ * hl - nz_ * hw), (cx_ + ux_ * hl - nx_ * hw, cz_ + uz_ * hl - nz_ * hw)]
        rd_.polygon([tp(*p) for p in q], fill=235)
        if yl: yd_.polygon([(a_ / SS, b_ / SS) for a_, b_ in (tp(*p) for p in q)], fill=1)
    yflag |= ndi.binary_dilation(np.asarray(ysyn) > 0, iterations=2)
    rmask = np.asarray(rimg.resize((W, H), Image.BOX)) > 100
    for c in XS:
        x, z = c['c']
        if not (x0w - 15 < x < x1w + 15 and z0w - 15 < z < z1w + 15): continue
        ux, uz = c['u']; nx, nz = c['n']
        HW = 4.0
        quad = [(x + nx * (c['a'] + .3) + ux * HW, z + nz * (c['a'] + .3) + uz * HW), (x + nx * (c['a'] + .3) - ux * HW, z + nz * (c['a'] + .3) - uz * HW),
                (x - nx * (c['b'] + .3) - ux * HW, z - nz * (c['b'] + .3) - uz * HW), (x - nx * (c['b'] + .3) + ux * HW, z - nz * (c['b'] + .3) + uz * HW)]
        qm = Image.new('L', (W, H), 0); ImageDraw.Draw(qm).polygon([(px / SS, pz / SS) for px, pz in map(lambda q: tp(*q), quad)], fill=1)
        qm = np.asarray(qm) > 0
        if qm.sum() < 4: continue
        pm = ((paint > 0.4) | rmask) & qm & ~yflag
        fr = pm.sum() / qm.sum()
        ph, u0, u1 = 0.25, -2.0, 2.0                      # por defecto: franjas de 0,5 m cada metro, 4 m de ancho
        if fr > 0.05:
            # paso pintado en la ortofoto: se redibuja limpio y regular, con su fase y su anchura reales
            rr_, cc_ = np.nonzero(pm)
            tn = (xs[cc_] - x) * nx + (zs[rr_] - z) * nz; tu = (xs[cc_] - x) * ux + (zs[rr_] - z) * uz
            ph = (math.atan2(np.sin(2 * np.pi * tn).mean(), np.cos(2 * np.pi * tn).mean()) / (2 * np.pi)) % 1.0
            u0, u1 = np.percentile(tu, 4), np.percentile(tu, 96)
            if u1 - u0 < 2.5: m_ = (u0 + u1) / 2; u0, u1 = m_ - 1.5, m_ + 1.5
            if u1 - u0 > 6: m_ = np.median(tu); u0, u1 = m_ - 2.5, m_ + 2.5
            paint[qm & ~yflag] = 0
            rd_.polygon([tp(*q) for q in quad], fill=0); erased.append(Polygon(quad))
        else: nzeb += 1
        t = math.floor(-c['b'] - ph) + ph
        while t - 0.25 < c['a'] - 0.35:
            t0, t1 = max(t - 0.25, -c['b'] + 0.3), min(t + 0.25, c['a'] - 0.3)
            if t1 - t0 > 0.2:
                bar = [(x + nx * t0 + ux * u1, z + nz * t0 + uz * u1), (x + nx * t1 + ux * u1, z + nz * t1 + uz * u1),
                       (x + nx * t1 + ux * u0, z + nz * t1 + uz * u0), (x + nx * t0 + ux * u0, z + nz * t0 + uz * u0)]
                sd_.polygon([tp(*q) for q in bar], fill=235)
                boxes.append((x + nx * (t0 + t1) / 2 + ux * (u0 + u1) / 2, z + nz * (t0 + t1) / 2 + uz * (u0 + u1) / 2, ux, uz, (u1 - u0) / 2, (t1 - t0) / 2))
            t += 1.0
    for s in STOPS:
        x, z = s['c']
        if not (x0w - 15 < x < x1w + 15 and z0w - 15 < z < z1w + 15): continue
        rx, rz = s['r']; ux, uz = rz, -rx            # hacia atrás (alejándose del cruce)
        t = s['from']
        while t < s['to']:
            t1 = min(s['to'], t + (s['to'] - s['from'] if s['stop'] else 0.8))
            q = [(x + rx * t, z + rz * t), (x + rx * t1, z + rz * t1), (x + rx * t1 + ux * 0.4, z + rz * t1 + uz * 0.4), (x + rx * t + ux * 0.4, z + rz * t + uz * 0.4)]
            sd_.polygon([tp(*p) for p in q], fill=235)
            boxes.append((x + rx * (t + t1) / 2 + ux * 0.2, z + rz * (t + t1) / 2 + uz * 0.2, rx, rz, (t1 - t) / 2, 0.2)); t = t1 + 0.4
    # pintura como DISTANCIA CON SIGNO al borde de la marca (calculada a 6 cm): con interpolación bilineal
    # los bordes salen rectos y nítidos aunque la textura sea de 25 cm/px
    m_ = 3
    ra0, ra1, cb0, cb1 = max(a0 - m_, 0), min(a1 + m_, H), max(b0 - m_, 0), min(b1 + m_, W)
    zone_ = (road | A['parking'] | (sdf < 0.05))[ra0:ra1, cb0:cb1]
    vec = np.maximum(np.asarray(syn)[ra0 * SS:ra1 * SS, cb0 * SS:cb1 * SS], np.asarray(rimg)[ra0 * SS:ra1 * SS, cb0 * SS:cb1 * SS]) > 117
    rp = Image.fromarray((ndi.gaussian_filter(paint, 0.35)[ra0:ra1, cb0:cb1] * 255).astype(np.uint8)).resize(((cb1 - cb0) * SS, (ra1 - ra0) * SS), Image.BILINEAR)
    hi = (vec | (np.asarray(rp) > 110)) & np.kron(zone_, np.ones((SS, SS), bool))
    psd = np.full((ra1 - ra0, cb1 - cb0), 0.5, np.float32)
    if hi.any():
        rr_, cc_ = np.nonzero(hi)
        r0_, r1_ = max(rr_.min() - 12, 0), min(rr_.max() + 12, hi.shape[0]); c0_, c1_ = max(cc_.min() - 12, 0), min(cc_.max() + 12, hi.shape[1])
        r0_ -= r0_ % SS; c0_ -= c0_ % SS; r1_ += (-r1_) % SS; c1_ += (-c1_) % SS
        h_ = hi[r0_:r1_, c0_:c1_]
        d_ = (ndi.distance_transform_edt(~h_).astype(np.float32) - ndi.distance_transform_edt(h_).astype(np.float32)) / (K * SS)
        d_ = d_.reshape(d_.shape[0] // SS, SS, d_.shape[1] // SS, SS).mean((1, 3))
        psd[r0_ // SS:r0_ // SS + d_.shape[0], c0_ // SS:c0_ // SS + d_.shape[1]] = np.clip(d_, -0.5, 0.5)
    paintsd = np.full((H, W), 0.5, np.float32); paintsd[ra0:ra1, cb0:cb1] = psd
    # rectángulos (barras de cebra, líneas de detención, marcas cortas): distancia de caja exacta en cada
    # píxel (máximo de las distancias a los lados, sin redondeo euclídeo fuera de las esquinas). Con la
    # interpolación bilineal del sombreador las esquinas salen vivas en vez de redondeadas.
    for (cx_, cz_, ux_, uz_, hl, hw, yl) in rects:
        if not any(e.contains(Point(cx_, cz_)) for e in erased): boxes.append((cx_, cz_, ux_, uz_, hl, hw))
    for (bx_, bz_, ux_, uz_, hu, hn) in boxes:
        rr = hu + hn + 0.75
        c0_, c1_ = max(int((bx_ - rr - xs[0]) * K), 0), min(int((bx_ + rr - xs[0]) * K) + 2, W)
        r0_, r1_ = max(int((bz_ - rr - zs[0]) * K), 0), min(int((bz_ + rr - zs[0]) * K) + 2, H)
        if c1_ <= c0_ or r1_ <= r0_: continue
        X_, Z_ = np.meshgrid(xs[c0_:c1_] - bx_, zs[r0_:r1_] - bz_)
        d_ = np.maximum(np.abs(X_ * ux_ + Z_ * uz_) - hu, np.abs(-X_ * uz_ + Z_ * ux_) - hn)
        sub = paintsd[r0_:r1_, c0_:c1_]
        np.minimum(sub, np.clip(d_, -0.5, 0.5).astype(np.float32), out=sub)
    # en el adoquinado del casco no hay marcas pintadas (salvo los pasos y líneas de OSM y lo amarillo)
    nosyn = np.asarray(syn.resize((W, H), Image.BOX)) < 60
    paintsd[(cls == C['adoquin']) & nosyn & ~yflag] = 0.5
    paint = (paintsd < 0).astype(np.float32)

    # ---------------------------------------------------------- tinte (a 1 m)
    valid = ~unknown & (paint < 0.2)
    lum_s = ndi.gaussian_filter(lum, 6)
    valid &= lum > 0.6 * lum_s
    f = int(K)
    h1, w1 = H // f, W // f
    img1 = img[:h1 * f, :w1 * f].reshape(h1, f, w1, f, 3).mean((1, 3))
    val1 = valid[:h1 * f, :w1 * f].reshape(h1, f, w1, f).mean((1, 3)) > 0.5
    oh = np.zeros((h1, w1, len(CLASSES)), np.float32)
    cl1 = cls[:h1 * f, :w1 * f].reshape(h1, f, w1, f)
    for c in np.unique(cls): oh[..., c] = (cl1 == c).mean((1, 3))
    maj1 = oh.argmax(2).astype(np.uint8)

    # ---------------------------------------------------------- aceras elevadas y bordillo
    walkmesh = build_walk(i, j, cls, xs, zs, XS, road, walk)

    ia, ib = a0, a1; ja, jb = b0, b1
    out = np.zeros((a1 - a0, b1 - b0, 3), np.uint8)
    cc_ = cls[a0:a1, b0:b1]
    out[..., 0] = cc_ * 16 + np.where(yflag[a0:a1, b0:b1], 8, 0)
    out[..., 1] = np.clip(128 + paintsd[a0:a1, b0:b1] * 254 + 0.5, 0, 255)
    out[..., 2] = np.clip(128 + sdf[a0:a1, b0:b1] * 127 + 0.5, 0, 255)
    Image.fromarray(out).save(os.path.join(D, f'gcls_{i}_{j}.png'), optimize=True)
    hf = int(HALO)
    np.savez_compressed(os.path.join(TMP, f't_{i}_{j}.npz'), img=img1.astype(np.float16), val=val1, maj=maj1, off=np.array([a0 // f, b0 // f]))
    stats = np.zeros((len(CLASSES), 4))
    m1 = val1
    for c in range(len(CLASSES)):
        s = m1 & (maj1 == c)
        if s.any(): stats[c, :3] = img1[s].sum(0); stats[c, 3] = s.sum()
    return stats, nzeb, walkmesh

# ------------------------------------------------------------------ aceras elevadas
def wide_paving(cls, road, pub, xs, zs):
    """Pavimento público (acera, losas, adoquín) unido a la acera junto a la calzada: sigue a la cota de la
    acera, plano, hasta la fachada, el lindero o el borde del pavimento (sin rampa a 5–9 m del bordillo).
    Devuelve la máscara (ventana) y su polígono (solo lo que pasa de 7 m de la calzada)."""
    if road is None or pub is None or not road.any(): return None, Polygon()
    dr = ndi.distance_transform_edt(~road) / K
    near = pub & (dr < 5) & np.isin(cls, RAISE_OK)
    pav = pub & np.isin(cls, PAVED) & (dr < WIDE_MAX)
    pav = ndi.binary_opening(pav, structure=disk(1))
    lab, n = ndi.label(pav | near)
    if not n: return None, Polygon()
    keep = np.zeros(n + 1, bool); keep[np.unique(lab[near & pav])] = True; keep[0] = False
    reg = keep[lab] & pav
    holes = ndi.binary_fill_holes(reg) & ~reg
    reg |= holes & ~big_only(holes, 3.0)          # alcorques y tapas pequeños: dentro
    reg &= pub
    # Plaza de Andalucía: la terraza (src/terrain.js) manda; ahí se queda como estaba
    tb = TER_PLAZA.buffer(4.0).bounds
    if xs[0] < tb[2] and xs[-1] > tb[0] and zs[0] < tb[3] and zs[-1] > tb[1]:
        XX, ZZ = np.meshgrid(xs, zs)
        reg &= ~shapely.contains_xy(TER_PLAZA.buffer(4.0), XX, ZZ)
    far = reg & (dr > 7)
    if not far.any(): return reg, Polygon()
    boxes = []
    h2 = 0.5 / K
    for r in np.nonzero(far.any(1))[0]:
        row = far[r].astype(np.int8); d = np.diff(np.concatenate([[0], row, [0]]))
        st, en = np.nonzero(d == 1)[0], np.nonzero(d == -1)[0]
        for a, b in zip(st, en): boxes.append(box(xs[a] - h2, zs[r] - h2, xs[b - 1] + h2, zs[r] + h2))
    poly = shapely.union_all(np.array(boxes, dtype=object)).buffer(0.3, join_style='mitre').simplify(0.2)
    return reg, poly

def build_walk(i, j, cls, xs, zs, XS, road=None, pub=None):
    x0 = -HALF + i * S; zN = HALF - (j + 1) * S
    tile = box(x0, zN, x0 + S, zN + S)
    ws = [P(p) for p in town['sidewalks']]
    walk = shapely.union_all([g for g in ws if g.intersects(tile)]) if ws else Polygon()
    walk = walk.intersection(tile)
    if walk.is_empty: return None
    reg, regp = wide_paving(cls, road, pub, xs, zs)
    near_road = road_geom.intersection(tile.buffer(12)).buffer(9.0, resolution=3)
    if not regp.is_empty: near_road = near_road.union(regp)
    walk = walk.intersection(near_road)
    if walk.is_empty: return None
    walk = shapely.segmentize(walk, 1.5)
    # zonas de rebaje (pasos de peatones y vados): malla de 0,5 m
    rebs = []
    for c in XS:
        x, z = c['c']
        if not (x0 - 10 < x < x0 + S + 10 and zN - 10 < z < zN + S + 10): continue
        for sgn, t in ((1, c['a']), (-1, c['b'])):
            px, pz = x + c['n'][0] * t * sgn, z + c['n'][1] * t * sgn
            rebs.append((px, pz, c['u'], (c['n'][0] * sgn, c['n'][1] * sgn)))
    vds = [v for v in (VADOS or []) if x0 - 10 < v[0] < x0 + S + 10 and zN - 10 < v[1] < zN + S + 10]
    fine = shapely.union_all([Point(r[0], r[1]).buffer(3.5, resolution=4) for r in rebs] +
                             [Point(v[0], v[1]).buffer(v[4] + VADO_T + 1.0, resolution=4) for v in vds]) if rebs or vds else Polygon()
    # triángulos de la malla del terreno (4 m, diagonal de (i+1,j) a (i,j+1) como en src/terrain.js)
    pieces = []
    gx0 = math.floor((walk.bounds[0] + HALF) / 4); gx1 = math.ceil((walk.bounds[2] + HALF) / 4)
    gz0 = math.floor((walk.bounds[1] + HALF) / 4); gz1 = math.ceil((walk.bounds[3] + HALF) / 4)
    tris = []
    for gi in range(gx0, gx1):
        for gj in range(gz0, gz1):
            ax, az = gi * 4 - HALF, gj * 4 - HALF
            tris.append(Polygon([(ax, az), (ax, az + 4), (ax + 4, az)]))
            tris.append(Polygon([(ax + 4, az), (ax, az + 4), (ax + 4, az + 4)]))
    tris = np.array(tris, dtype=object)
    st = shapely.STRtree(tris)
    hit = st.query(walk, predicate='intersects')
    parts = shapely.intersection(walk, tris[hit])
    parts = [g for g in shapely.get_parts(parts) if g.geom_type == 'Polygon' and g.area > 1e-4]
    if not fine.is_empty:
        sub = []
        for g in parts:
            if not g.intersects(fine): sub.append(g); continue
            b = g.bounds; cells = []
            for xx in np.arange(math.floor(b[0] * 2) / 2, b[2], 0.5):
                for zz in np.arange(math.floor(b[1] * 2) / 2, b[3], 0.5): cells.append(box(xx, zz, xx + 0.5, zz + 0.5))
            q = shapely.intersection(g, np.array(cells, dtype=object))
            sub.extend([h for h in shapely.get_parts(q) if h.geom_type == 'Polygon' and h.area > 1e-5])
        parts = sub
    if not parts: return None
    tr = shapely.get_parts(shapely.constrained_delaunay_triangles(np.array(parts, dtype=object)))
    tr = [t for t in tr if t.area > 1e-6]
    co = np.array([np.asarray(t.exterior.coords)[:3] for t in tr])          # (n, 3, 2)
    flat = co.reshape(-1, 2)
    key = np.round(flat * 500).astype(np.int64)
    uq, inv = np.unique(key[:, 0] * 10_000_000 + key[:, 1], return_inverse=True)
    V = np.zeros((len(uq), 2)); V[inv] = flat
    Tri = inv.reshape(-1, 3)
    # orientación uniforme (antihoraria vista desde arriba con y hacia arriba: x este, z sur)
    a, b, c = V[Tri[:, 0]], V[Tri[:, 1]], V[Tri[:, 2]]
    cr = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    Tri[cr > 0] = Tri[cr > 0][:, [0, 2, 1]]
    # realce de cada vértice
    pts = shapely.points(V[:, 0], V[:, 1])
    dr = shapely.distance(road_geom.intersection(tile.buffer(14)), pts) if True else 0
    raise_ = CURB_H * (1 - smoothstep(5.0, 9.0, dr))
    ci = np.clip(((V[:, 0] - xs[0]) * K).round().astype(int), 0, len(xs) - 1)
    ri = np.clip(((V[:, 1] - zs[0]) * K).round().astype(int), 0, len(zs) - 1)
    ok = np.zeros(len(V), bool)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            ok |= np.isin(cls[np.clip(ri + dy, 0, len(zs) - 1), np.clip(ci + dx, 0, len(xs) - 1)], RAISE_OK)
    raise_ *= ok
    if reg is not None:         # pavimento ancho: plano a la cota de la acera
        rd = ndi.binary_dilation(reg, iterations=3)
        raise_ = np.where(rd[ri, ci], CURB_H, raise_)
    for (px, pz, u, n) in rebs:
        rx, rz = V[:, 0] - px, V[:, 1] - pz
        da = np.abs(rx * u[0] + rz * u[1]); dc = rx * n[0] + rz * n[1]
        near = (da < 3.2) & (dc > -0.6) & (dc < 3.0)
        low = np.maximum(smoothstep(1.5, 2.3, da), smoothstep(0.9, 1.9, dc))
        raise_ = np.where(near, 0.02 + (raise_ - 0.02) * low, raise_)
    # vados: el bordillo baja a 2 cm en todo el ancho del acceso y la acera sube en rampa corta (VADO_D m de
    # fondo); a los lados, transición de VADO_T m
    for (px, pz, u, n, hw) in vds:
        rx, rz = V[:, 0] - px, V[:, 1] - pz
        da = np.abs(rx * u[0] + rz * u[1]); dc = rx * n[0] + rz * n[1]
        near = (da < hw + VADO_T + 0.2) & (dc > -0.6) & (dc < VADO_D + 0.6)
        low = np.maximum(smoothstep(hw, hw + VADO_T, da), smoothstep(0.15, VADO_D, dc))
        raise_ = np.where(near, np.minimum(raise_, 0.02 + (raise_ - 0.02) * low), raise_)
    raise_ = np.where(raise_ < 0.004, 0, raise_)
    keept = raise_[Tri].max(1) > 0.004
    Tri = Tri[keept]
    if not len(Tri): return None
    used = np.unique(Tri); remap = -np.ones(len(V), np.int64); remap[used] = np.arange(len(used))
    V = V[used]; raise_ = raise_[used]; Tri = remap[Tri]
    # aristas de borde: las que usa un solo triángulo
    E = np.sort(np.concatenate([Tri[:, [0, 1]], Tri[:, [1, 2]], Tri[:, [2, 0]]]), 1)
    third = np.concatenate([Tri[:, 2], Tri[:, 0], Tri[:, 1]])
    ek = E[:, 0] * 10_000_000 + E[:, 1]
    u_, first, cnt = np.unique(ek, return_index=True, return_counts=True)
    bi = first[cnt == 1]
    BE = E[bi]; th = third[bi]
    # orientar: el interior queda a la izquierda de a→b (normal exterior = (dz, -dx))
    pa, pb, pc = V[BE[:, 0]], V[BE[:, 1]], V[th]
    dx, dz = pb[:, 0] - pa[:, 0], pb[:, 1] - pa[:, 1]
    side = dz * (pc[:, 0] - pa[:, 0]) - dx * (pc[:, 1] - pa[:, 1])
    BE[side > 0] = BE[side > 0][:, ::-1]
    pa, pb = V[BE[:, 0]], V[BE[:, 1]]
    dx, dz = pb[:, 0] - pa[:, 0], pb[:, 1] - pa[:, 1]; l = np.hypot(dx, dz) + 1e-9
    mx, mz = (pa[:, 0] + pb[:, 0]) / 2 + dz / l * 0.25, (pa[:, 1] + pb[:, 1]) / 2 - dx / l * 0.25
    tocurb = shapely.contains_xy(road_geom, mx, mz)
    # bordes en el límite de la tesela: sin cara (la tesela vecina continúa la acera)
    onb = (np.abs(pa[:, 0] - x0) < 1e-3) & (np.abs(pb[:, 0] - x0) < 1e-3) | (np.abs(pa[:, 0] - x0 - S) < 1e-3) & (np.abs(pb[:, 0] - x0 - S) < 1e-3) \
        | (np.abs(pa[:, 1] - zN) < 1e-3) & (np.abs(pb[:, 1] - zN) < 1e-3) | (np.abs(pa[:, 1] - zN - S) < 1e-3) & (np.abs(pb[:, 1] - zN - S) < 1e-3)
    hmax = np.maximum(raise_[BE[:, 0]], raise_[BE[:, 1]])
    ke = (hmax > 0.01) & ~onb
    BE = BE[ke]; kind = np.where(tocurb[ke], 1, 2).astype(np.uint8)
    return V.astype(np.float32), raise_.astype(np.float32), Tri.astype(np.uint32), BE.astype(np.uint32), kind

def save_walk(i, j, m):
    """gwalk_i_j.bin (little endian): u32 nv, nt, ne, pequeño(1: índices u16);
    u16 x, z por vértice (0..65535 = 0..400 m desde la esquina noroeste de la tesela); u8 realce (mm);
    índices de triángulos; pares de índices de aristas de borde; u8 tipo de arista (1 bordillo, 2 canto)."""
    fn = os.path.join(D, f'gwalk_{i}_{j}.bin')
    if m is None:
        if os.path.exists(fn): os.remove(fn)
        return 0
    V, R, T, E, kd = m
    x0 = -HALF + i * S; zN = HALF - (j + 1) * S
    nv, nt, ne = len(V), len(T), len(E)
    small = nv < 65536
    q = np.stack([np.clip(np.round((V[:, 0] - x0) / S * 65535), 0, 65535), np.clip(np.round((V[:, 1] - zN) / S * 65535), 0, 65535)], 1).astype('<u2')
    it = '<u2' if small else '<u4'
    def pad(f, k):
        f.write(b'\0' * ((-f.tell()) % k))
    with open(fn, 'wb') as f:
        f.write(struct.pack('<4I', nv, nt, ne, 1 if small else 0))
        f.write(q.tobytes())
        f.write(np.clip(np.round(R * 1000), 0, 255).astype('u1').tobytes()); pad(f, 4)
        f.write(T.astype(it).tobytes()); pad(f, 4)
        f.write(E.astype(it).tobytes())
        f.write(kd.tobytes()); pad(f, 4)
    return os.path.getsize(fn)

# ------------------------------------------------------------------ tinte (2.ª pasada)
def tint(i, j, refs):
    z = np.load(os.path.join(TMP, f't_{i}_{j}.npz'))
    img, val, maj, off = z['img'].astype(np.float32), z['val'], z['maj'], z['off']
    out = np.ones(img.shape, np.float32)
    for c in np.unique(maj):
        m = (maj == c) & val
        ref = refs[c]
        if m.sum() < 3 or ref is None: continue
        sig = 3.0
        num = np.stack([ndi.gaussian_filter(img[..., k] * m, sig) for k in range(3)], -1)
        den = ndi.gaussian_filter(m.astype(np.float32), sig)[..., None]
        t = num / np.maximum(den, 1e-4)
        w = np.clip(den / 0.08, 0, 1)                  # poca muestra → tinte neutro
        ratio = 1 + (t / ref - 1) * w
        sel = maj == c
        out[sel] = ratio[sel]
    out = np.clip(out, 0.4, 1.9)
    S1 = int(S)
    o = out[off[0]:off[0] + S1, off[1]:off[1] + S1]
    o = ndi.gaussian_filter(o, (0.8, 0.8, 0))
    Image.fromarray((np.clip(o * 0.5, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(D, f'gtint_{i}_{j}.jpg'), quality=88)

# ------------------------------------------------------------------ principal
WIN = {}
def work(args):
    ij, cob, XS, STOPS = args
    for (t, w0, w1) in G.tiles(halo_m=HALO):
        if t == ij: break
    st, nz, wm = classify(ij, (w0, w1), cob, XS, STOPS)
    sz = save_walk(ij[0], ij[1], wm)
    return ij, st, nz, sz

def walk_only(todo):
    """Solo las aceras (gwalk), con las clases ya guardadas en gcls: para ajustar el realce sin reclasificar."""
    global VADOS
    import time; t0 = time.time()
    XS = crossings(); VADOS = vados() if VADOS_ON else []; wsz = 0
    for (t, (R0, R1, C0, C1), _) in G.tiles(halo_m=HALO):
        if t not in todo: continue
        cls = G.window('gcls_{i}_{j}.png', R0, R1, C0, C1, base=D)[..., 0] // 16
        xs, zs = win_xy(R0, R1, C0, C1)
        road = raster('road', R0, R1, C0, C1); walk = raster('walk', R0, R1, C0, C1) & ~road
        wsz += save_walk(t[0], t[1], build_walk(t[0], t[1], cls, xs, zs, XS, road, walk))
    print(f'aceras {len(todo)} teselas, {wsz / 1e6:.1f} MB, vados {len(VADOS)}  ({time.time() - t0:.0f} s)')

def main():
    import multiprocessing as mp, time
    t0 = time.time()
    if sys.argv[1:2] == ['--walk']:
        return walk_only([tuple(map(int, a.split('_'))) for a in sys.argv[2:]] or list(G.avail))
    only = [tuple(map(int, a.split('_'))) for a in sys.argv[1:]]
    todo = only or list(G.avail)
    global VADOS
    cob = cobble_roads(); XS = crossings(); STOPS = stop_lines(); VADOS = vados() if VADOS_ON else []
    print(f'vados: {len(VADOS)}', flush=True)
    print(f'calles de adoquín: {len(cob)}  pasos de peatones: {len(XS)}  líneas de detención: {len(STOPS)}  ({time.time() - t0:.0f} s)', flush=True)
    stats = np.zeros((len(CLASSES), 4)); nz = 0; wsz = 0
    with mp.Pool(int(os.environ.get('PS_JOBS', min(4, os.cpu_count() or 1)))) as pool:
        for n, (ij, st, z, sz) in enumerate(pool.imap_unordered(work, [(t, cob, XS, STOPS) for t in todo])):
            stats += st; nz += z; wsz += sz
            if n % 10 == 0: print(f'  {n + 1}/{len(todo)} teselas  ({time.time() - t0:.0f} s)', flush=True)
    js = os.path.join(D, 'gclass.json')
    old = json.load(open(js)) if os.path.exists(js) and only else None
    refs = []
    for c in range(len(CLASSES)):
        if old and old['refs'][c]: refs.append(old['refs'][c])          # tirada parcial: referencias del término
        elif stats[c, 3] > 50: refs.append([round(float(v), 4) for v in stats[c, :3] / stats[c, 3]])
        else: refs.append(None)
    # vías adoquinadas (índices en town.roads y nombres): para que física y mobiliario usen el mismo casco
    cob_i = sorted(town['roads'].index(ROADS[ri]) for ri in cob)
    json.dump({'classes': CLASSES, 'refs': refs, 'curb': CURB_H, 'cobbleRoads': cob_i,
               'cobbleNames': sorted({ROADS[ri]['n'] for ri in cob if ROADS[ri]['n']})}, open(js, 'w'), ensure_ascii=False)
    R = [np.array(r, np.float32) if r else None for r in refs]
    for (i, j) in todo: tint(i, j, R)
    print(f'clases {[(CLASSES[c], int(stats[c, 3])) for c in range(len(CLASSES))]}')
    print(f'pasos de cebra añadidos {nz}  aceras {wsz / 1e6:.1f} MB  total {time.time() - t0:.0f} s')

if __name__ == '__main__':
    main()
