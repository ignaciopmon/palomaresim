#!/usr/bin/env python3
"""Cierre de huecos de la calzada dibujada (town.roadway) a lo largo de las vías rodadas de OSM.

La calzada de build_town.py es «buffer del eje ∩ espacio público encogido»: donde una parcela de Catastro
invade la calle, donde el espacio público entre linderos es más estrecho que la calzada + aceras mínimas
(SIDEWALK a cada lado), o donde la apertura morfológica corta una unión estrecha, la calzada queda con
huecos: el eje de la vía pasa unos metros por la acera (vados, franjas de acera que cruzan la calle, uniones
sin cerrar en los cruces) o, en tramos largos, la calzada no existe (p. ej. Calle Puebla del Río).

Este proceso (idempotente) recorre cada vía rodada cada 0,5 m, localiza los tramos de eje fuera de la
calzada de más de MIN_RUN m y los cierra con una banda a lo largo del eje:
  · hueco corto (< SHORT m) o unión sin cerrar: banda del ancho LOCAL de la calzada (medido justo antes y
    después del hueco), prolongada 1,5 m dentro de la calzada existente para soldar los dos lados;
  · tramo largo sin calzada: banda del ancho de la vía (ROADW por tipo, como hace ground_classes.py con los
    caminos sin polígono), limitada al espacio público disponible (sin comerse la última SIDE_KEEP m de
    acera junto a la fachada/lindero) y, si no da para NARROW_MIN m, al menos NARROW_MIN m centrados en el eje.
Nunca dentro de un edificio (margen BLD_M) ni dentro de una parcela privada salvo lo que ya pisa el eje
(vías de servicio que entran en parcelas: no se tocan si el hueco está todo dentro de la parcela).
Lo que la banda añade a la calzada se quita de las aceras.

Uso: python3 tools/fix_roadway.py [--dry] [--report fichero.json]   (lee y reescribe public/data/town.json)
Desde build_town.py se llama a fix(town) antes de escribir town.json."""
import os, sys, json, math
import numpy as np
import shapely
from shapely.geometry import Polygon, LineString, Point, MultiPolygon
from shapely.ops import unary_union, substring

DRIVE = ('primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service',
         'primary_link', 'secondary_link', 'tertiary_link')
ROADW = {'primary': 7.5, 'secondary': 7.0, 'tertiary': 6.5, 'unclassified': 5.5, 'residential': 5.5,
         'living_street': 4.5, 'service': 4.0}
STEP = 0.5            # paso de muestreo del eje (m)
MIN_RUN = 2.0         # hueco mínimo que se considera (m)
SHORT = 8.0           # hueco «estrecho»: se cierra con el ancho local
EXT = 1.5             # prolongación de la banda dentro de la calzada existente (m)
BLD_M = 0.6           # margen a los edificios (m)
SIDE_KEEP = 0.9       # acera mínima que se respeta junto a la fachada/lindero en los tramos largos (m)
NARROW_MIN = 3.2      # calzada mínima de un tramo largo (m)
WMIN, WMAX = 3.2, 9.0


def _polys(g):
    if g.is_empty: return []
    if g.geom_type == 'Polygon': return [g]
    return [q for q in getattr(g, 'geoms', []) for q in _polys(q)]


def _P(pl):
    g = Polygon(pl['p'], pl.get('h', []))
    return g if g.is_valid else g.buffer(0)


def _export(g):
    out = []
    for q in sorted(_polys(g), key=lambda q: -q.area):
        rr = lambda c: [[round(x, 2), round(z, 2)] for x, z in list(c.coords)[:-1]]
        d = {'p': rr(q.exterior)}
        hs = [rr(i) for i in q.interiors if Polygon(i).area >= 0.5]
        if hs: d['h'] = hs
        out.append(d)
    return out


def _clean(g, min_area):
    out = []
    for q in _polys(g.buffer(0)):
        q = q.simplify(0.1, preserve_topology=True)
        for r in _polys(q.buffer(0)):
            if r.area < min_area: continue
            out.append(Polygon(r.exterior, [i for i in r.interiors if Polygon(i).area >= 0.5]))
    return unary_union(out) if out else Polygon()


def _width_at(road, x, z, nx, nz, maxd=7.0):
    """ancho de calzada a través de (x,z) según la normal (nx,nz): suma de distancias al borde a cada lado."""
    tot = 0.0
    for sd in (1, -1):
        d = 0.0
        while d < maxd and road.contains_xy(x + nx * sd * (d + 0.25), z + nz * sd * (d + 0.25)): d += 0.25
        tot += d
    return tot


def find_gaps(town, road=None, kinds=DRIVE):
    """Tramos de eje de vía rodada fuera de la calzada de más de MIN_RUN m: lista de dicts."""
    if road is None: road = unary_union([_P(p) for p in town['roadway']])
    shapely.prepare(road)
    H = town['meta']['half']
    gaps = []
    for ri, r in enumerate(town['roads']):
        if r['k'] not in kinds or len(r['p']) < 2: continue
        ln = LineString(r['p'])
        if ln.length < 1: continue
        n = int(ln.length / STEP) + 1
        ds = np.linspace(0, ln.length, n)
        pts = shapely.line_interpolate_point(ln, ds)
        xy = shapely.get_coordinates(pts)
        inside = shapely.contains_xy(road, xy[:, 0], xy[:, 1])
        edge = (np.abs(xy[:, 0]) > H - 6) | (np.abs(xy[:, 1]) > H - 6)
        inside = inside | edge
        k = 0
        while k < n:
            if inside[k]: k += 1; continue
            j = k
            while j + 1 < n and not inside[j + 1]: j += 1
            s0, s1 = ds[k], ds[j]
            L = s1 - s0 + STEP
            if L > MIN_RUN:
                gaps.append({'ri': ri, 'k': r['k'], 'n': r['n'], 's0': float(max(0.0, s0 - STEP / 2)), 's1': float(min(ln.length, s1 + STEP / 2)),
                             'len': round(float(L), 1), 'open0': k == 0, 'open1': j == n - 1,
                             'x': round(float(xy[(k + j) // 2, 0]), 1), 'z': round(float(xy[(k + j) // 2, 1]), 1)})
            k = j + 1
    return gaps


def fix(town, verbose=True, report=None):
    road = unary_union([_P(p) for p in town['roadway']])
    walk = unary_union([_P(p) for p in town['sidewalks']])
    shapely.prepare(road); shapely.prepare(walk)
    bl = [Polygon(pt['p']).buffer(0) for b in town['buildings'] for pt in b['parts'] if pt['f'] > 0 and len(pt['p']) >= 3]
    bld = unary_union([g for g in bl if not g.is_empty])
    btree = shapely.STRtree(bl)
    parcels = [_P(p) for p in town['parcels'] if len(p['p']) >= 3]
    ptree = shapely.STRtree(parcels)
    gaps = find_gaps(town, road)
    patches, log = [], []
    for g in gaps:
        r = town['roads'][g['ri']]; ln = LineString(r['p'])
        seg = substring(ln, g['s0'], g['s1'])
        mid = seg.interpolate(0.5, normalized=True)
        # ¿todo el hueco dentro de una misma parcela privada? (vía de servicio/acceso a una finca): no se toca
        priv = [parcels[i] for i in ptree.query(seg) if parcels[i].contains(seg)]
        if priv and g['k'] == 'service':
            log.append({**g, 'acc': 'privado'}); continue
        # ancho local de la calzada a ambos lados del hueco (en la calzada existente, a 1–4 m del hueco)
        ws = []
        for sgn, s in ((-1, g['s0']), (1, g['s1'])):
            for dd in (1.0, 2.0, 3.0, 4.0):
                t = s + sgn * dd
                if t < 0 or t > ln.length: break
                p = ln.interpolate(t); q = ln.interpolate(min(ln.length, t + 0.5)); q0 = ln.interpolate(max(0, t - 0.5))
                tx, tz = q.x - q0.x, q.y - q0.y; L = math.hypot(tx, tz) or 1
                if road.contains_xy(p.x, p.y):
                    w = _width_at(road, p.x, p.y, -tz / L, tx / L)
                    if w > 2: ws.append(w)
        nominal = ROADW.get(r['k'].replace('_link', ''), 5.5)
        long_ = g['len'] >= SHORT and not (g['open0'] or g['open1']) or g['len'] >= 2 * SHORT
        if ws and not long_: w = min(ws)                 # hueco estrecho: el ancho local (el menor de los dos lados)
        elif ws: w = min(nominal, max(ws))
        else: w = nominal
        w = max(WMIN, min(WMAX, w))
        a = max(0.0, g['s0'] - EXT); b = min(ln.length, g['s1'] + EXT)
        axis = substring(ln, a, b)
        band = axis.buffer(w / 2, cap_style=2, join_style=1, resolution=4)
        # sin pisar edificios; en los tramos largos, sin comerse la acera de pegada a la fachada/lindero
        near_b = [bl[i] for i in btree.query(band.buffer(BLD_M))]
        if near_b: band = band.difference(unary_union(near_b).buffer(BLD_M, join_style=2))
        if long_:
            pub = road.union(walk).intersection(band.buffer(3))
            near_p = [parcels[i] for i in ptree.query(band.buffer(SIDE_KEEP))]
            lim = band.intersection(pub)
            if near_p: lim = lim.difference(unary_union(near_p).buffer(SIDE_KEEP, join_style=2))
            core = axis.buffer(NARROW_MIN / 2, cap_style=2)
            if near_b: core = core.difference(unary_union(near_b).buffer(BLD_M, join_style=2))
            band = lim.union(core.intersection(band))
        # la banda solo cuenta donde toca el hueco (pieza conexa que contiene el eje del hueco)
        pcs = [q for q in _polys(band.buffer(0)) if q.intersects(seg)]
        if not pcs: log.append({**g, 'acc': 'sin sitio'}); continue
        add = unary_union(pcs)
        new = add.difference(road)
        cover = seg.intersection(add).length / max(seg.length, 1e-6)
        log.append({**g, 'acc': 'largo' if long_ else 'corto', 'w': round(w, 1), 'm2': round(new.area, 1), 'cubre': round(cover, 2)})
        patches.append(add)
    if patches:
        P = unary_union(patches)
        road2 = _clean(unary_union([road, P]), 12.0)
        walk2 = _clean(walk.difference(road2), 1.0)
        town['roadway'] = _export(road2); town['sidewalks'] = _export(walk2)
        added = road2.area - road.area
    else: added = 0
    rest = find_gaps(town)
    if verbose:
        by = {}
        for e in log: by[e['acc']] = by.get(e['acc'], 0) + 1
        print(f'calzada: {len(gaps)} huecos de eje > {MIN_RUN} m ({by}); +{added:.0f} m² de calzada; quedan {len(rest)} huecos')
    if report is not None:
        report.update({'gaps': log, 'rest': rest, 'added': added})
    return town


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from common import D
    fn = os.path.join(D, 'town.json')
    town = json.load(open(fn, encoding='utf-8'))
    args = sys.argv[1:]
    if '--dry' in args:
        g = find_gaps(town)
        by = {}
        for e in g: by[e['k']] = by.get(e['k'], 0) + 1
        print(len(g), 'huecos', by)
        for e in sorted(g, key=lambda e: -e['len']): print(json.dumps(e, ensure_ascii=False))
        sys.exit(0)
    rep = {}
    fix(town, report=rep)
    if '--report' in args:
        json.dump(rep, open(args[args.index('--report') + 1], 'w'), ensure_ascii=False, indent=0)
    with open(fn, 'w', encoding='utf-8') as f:
        json.dump(town, f, ensure_ascii=False, separators=(',', ':'))
