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
JOIN = 6.0            # prolongación de la calzada donde se acaba y la vía sigue sin polígono (m)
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
        while d < maxd and shapely.contains_xy(road, x + nx * sd * (d + 0.25), z + nz * sd * (d + 0.25)): d += 0.25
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


NARROW_W = 2.6        # calzada «de juguete»: el eje cae dentro pero la calzada a su través mide menos que esto


def find_narrow(town, road=None, kinds=DRIVE, minlen=SHORT):
    """Tramos (≥ minlen m) en que el eje cae dentro de la calzada pero esta mide < NARROW_W a su través
    (restos estrechos de la apertura morfológica donde el espacio público es justo): falta calzada."""
    if road is None: road = unary_union([_P(p) for p in town['roadway']])
    shapely.prepare(road)
    out = []; O = np.arange(-4, 4.01, 0.25); c0 = len(O) // 2
    for ri, r in enumerate(town['roads']):
        if r['k'] not in kinds or r['k'] == 'service' or len(r['p']) < 2: continue
        ln = LineString(r['p'])
        if ln.length < minlen: continue
        n = int(ln.length / STEP) + 1
        ds = np.linspace(0, ln.length, n)
        xy = shapely.get_coordinates(shapely.line_interpolate_point(ln, ds))
        t = np.gradient(xy, axis=0); t /= np.maximum(1e-9, np.hypot(t[:, 0], t[:, 1]))[:, None]
        X = xy[:, 0:1] - t[:, 1:2] * O[None, :]; Z = xy[:, 1:2] + t[:, 0:1] * O[None, :]
        M = shapely.contains_xy(road, X.ravel(), Z.ravel()).reshape(n, len(O))
        # ancho = tramo contiguo de calzada que contiene el eje
        left = np.where(M[:, :c0 + 1][:, ::-1].all(axis=1), c0 + 1, np.argmin(M[:, :c0 + 1][:, ::-1], axis=1))
        right = np.where(M[:, c0:].all(axis=1), len(O) - c0, np.argmin(M[:, c0:], axis=1))
        w = (left + right - 1) * 0.25
        bad = M[:, c0] & (w < NARROW_W)
        k = 0
        while k < n:
            if not bad[k]: k += 1; continue
            j = k
            while j + 1 < n and bad[j + 1]: j += 1
            if ds[j] - ds[k] >= minlen:
                out.append({'ri': ri, 'k': r['k'], 'n': r['n'], 's0': float(ds[k]), 's1': float(ds[j]), 'len': round(float(ds[j] - ds[k]), 1),
                            'x': round(float(xy[(k + j) // 2, 0]), 1), 'z': round(float(xy[(k + j) // 2, 1]), 1)})
            k = j + 1
    return out


def _band(ln, s0, s1, w, ext=EXT):
    a = max(0.0, s0 - ext); b = min(ln.length, s1 + ext)
    axis = substring(ln, a, b)
    return axis, axis.buffer(w / 2, cap_style=2, join_style=1, resolution=4)


def fix(town, verbose=True, report=None):
    road = unary_union([_P(p) for p in town['roadway']])
    walk = unary_union([_P(p) for p in town['sidewalks']])
    shapely.prepare(road); shapely.prepare(walk)
    bl = [Polygon(pt['p']).buffer(0) for b in town['buildings'] for pt in b['parts'] if pt['f'] > 0 and len(pt['p']) >= 3]
    btree = shapely.STRtree(bl)
    parcels = [_P(p) for p in town['parcels'] if len(p['p']) >= 3]
    ptree = shapely.STRtree(parcels)
    # extremos de vía compartidos con otra vía rodada (cruces): un hueco abierto que acaba ahí es una unión
    ends = {}
    for r in town['roads']:
        if r['k'] in DRIVE and len(r['p']) >= 2:
            for q in r['p']: ends[(round(q[0], 1), round(q[1], 1))] = ends.get((round(q[0], 1), round(q[1], 1)), 0) + 1
    shared = lambda q: ends.get((round(q[0], 1), round(q[1], 1)), 0) > 1
    gaps = find_gaps(town, road)
    patches, log = [], []

    def no_bld(g, m=BLD_M):
        nb = [bl[i] for i in btree.query(g.buffer(m))]
        return g.difference(unary_union(nb).buffer(m, join_style=2)) if nb else g

    def local_w(ln, s0, s1):
        ws = []
        for sgn, s in ((-1, s0), (1, s1)):
            for dd in (1.0, 2.0, 3.0, 4.0):
                t = s + sgn * dd
                if t < 0 or t > ln.length: break
                p = ln.interpolate(t); q = ln.interpolate(min(ln.length, t + 0.5)); q0 = ln.interpolate(max(0, t - 0.5))
                tx, tz = q.x - q0.x, q.y - q0.y; L = math.hypot(tx, tz) or 1
                if shapely.contains_xy(road, p.x, p.y):
                    w = _width_at(road, p.x, p.y, -tz / L, tx / L)
                    if w > 2.4: ws.append(w)
        return ws

    def wpick(ws, nominal):
        # los extremos de la calzada junto a un hueco suelen estar redondeados (miden de menos) y, junto a un
        # cruce, de más: el mayor de los anchos medidos, sin pasar de max(nominal, mediana)
        if not ws: return nominal
        return min(max(ws), max(nominal, float(np.median(ws))))

    def parallel(ln, s0, s1):
        """fracción del tramo con una calzada dibujada de ≥ 3 m a ≤ 5 m de lado (el eje de OSM va desplazado
        respecto a la calle real: no falta calzada, sobra eje)"""
        n = max(2, int((s1 - s0) / 2)); c = 0
        for t in np.linspace(s0, s1, n):
            p = ln.interpolate(t); q = ln.interpolate(min(ln.length, t + 0.5)); q0 = ln.interpolate(max(0, t - 0.5))
            tx, tz = q.x - q0.x, q.y - q0.y; L = math.hypot(tx, tz) or 1; nx, nz = -tz / L, tx / L
            for sd in (1, -1):
                hit = next((o for o in np.arange(0.5, 5.01, 0.5) if shapely.contains_xy(road, p.x + nx * sd * o, p.y + nz * sd * o)), None)
                if hit is not None and _width_at(road, p.x + nx * sd * (hit + 0.3), p.y + nz * sd * (hit + 0.3), nx, nz) >= 3.0: c += 1; break
        return c / n

    for g in gaps:
        r = town['roads'][g['ri']]; ln = LineString(r['p'])
        seg = substring(ln, g['s0'], g['s1'])
        nominal = ROADW.get(r['k'].replace('_link', ''), 5.5)
        # ¿todo el hueco dentro de una misma parcela? (acceso a una finca, vía interior): no se toca
        if any(parcels[i].contains(seg) for i in ptree.query(seg)) and r['k'] == 'service':
            log.append({**g, 'acc': 'privado'}); continue
        open_bad = (g['open0'] and not shared(r['p'][0])) or (g['open1'] and not shared(r['p'][-1]))
        pieces = []
        if g['len'] < SHORT and not open_bad:
            # hueco estrecho o unión sin cerrar: banda del ancho local
            ws = local_w(ln, g['s0'], g['s1'])
            w = wpick(ws, nominal)
            pieces.append(('corto', g['s0'], g['s1'], max(WMIN, min(WMAX, w)), False))
        else:
            # tramo largo: solo lo que pisa acera (lo que cae en terreno sin clasificar ya se resuelve con el
            # eje y su ancho: franjas «virtuales» del tráfico y caminos sin polígono del suelo)
            if r['k'] == 'service' and not r['n']:
                log.append({**g, 'acc': 'servicio largo'}); continue
            n = int((g['s1'] - g['s0']) / STEP) + 1
            ds = np.linspace(g['s0'], g['s1'], n)
            xy = shapely.get_coordinates(shapely.line_interpolate_point(ln, ds))
            onw = shapely.contains_xy(walk, xy[:, 0], xy[:, 1])
            k = 0; runs = []
            while k < n:
                if not onw[k]: k += 1; continue
                j = k
                while j + 1 < n and onw[j + 1]: j += 1
                if runs and ds[k] - runs[-1][1] < 3.0: runs[-1][1] = ds[j]
                else: runs.append([ds[k], ds[j]])
                k = j + 1
            for s0, s1 in runs:
                if s1 - s0 < 0.5: continue
                L = s1 - s0
                ws = local_w(ln, s0, s1)
                if L >= SHORT and parallel(ln, s0, s1) > 0.6:
                    log.append({**g, 'acc': 'desalineado', 's': [round(s0, 1), round(s1, 1)]}); continue
                if L < SHORT: pieces.append(('acera', s0, s1, max(WMIN, min(WMAX, wpick(ws, nominal))), False))
                else: pieces.append(('largo', s0, s1, max(WMIN, min(WMAX, min(nominal, max(ws)) if ws else nominal)), True))
            # transición: donde la calzada dibujada se acaba y la vía sigue (campo, parcela), la calzada se
            # prolonga JOIN m por el eje para que empalme sin escalón con la vía sin polígono
            ws0 = local_w(ln, g['s0'], g['s0']) if not g['open0'] else []
            ws1 = local_w(ln, g['s1'], g['s1']) if not g['open1'] else []
            if ws0: pieces.append(('empalme', g['s0'], min(g['s1'], g['s0'] + JOIN), max(WMIN, min(WMAX, wpick(ws0, nominal))), False))
            if ws1: pieces.append(('empalme', max(g['s0'], g['s1'] - JOIN), g['s1'], max(WMIN, min(WMAX, wpick(ws1, nominal))), False))
            if not pieces: log.append({**g, 'acc': 'sin acera (eje virtual)'}); continue
        for acc, s0, s1, w, long_ in pieces:
            axis, band = _band(ln, s0, s1, w)
            band = no_bld(band, SIDE_KEEP + 0.3 if long_ else BLD_M)
            if long_:
                # sin comerse la acera de pegada a la fachada/lindero (SIDE_KEEP), con un mínimo de NARROW_MIN
                pub = road.union(walk).intersection(band.buffer(3))
                lim = band.intersection(pub)
                near_p = [parcels[i] for i in ptree.query(band.buffer(SIDE_KEEP))]
                if near_p: lim = lim.difference(unary_union(near_p).buffer(SIDE_KEEP, join_style=2))
                core = no_bld(axis.buffer(NARROW_MIN / 2, cap_style=2))
                band = lim.union(core.intersection(band))
            sub = substring(ln, s0, s1)
            pcs = [q for q in _polys(band.buffer(0)) if q.intersects(sub)]
            if not pcs: log.append({**g, 'acc': 'sin sitio', 's': [round(s0, 1), round(s1, 1)]}); continue
            add = unary_union(pcs)
            log.append({**g, 'acc': acc, 'w': round(w, 1), 'm2': round(add.difference(road).area, 1),
                        'pz': [round(sub.interpolate(0.5, normalized=True).x, 1), round(sub.interpolate(0.5, normalized=True).y, 1)]})
            patches.append(add)
    # calzada demasiado estrecha a lo largo del eje (tramos largos): se ensancha como un tramo largo sin calzada
    for g in find_narrow(town, road):
        r = town['roads'][g['ri']]; ln = LineString(r['p'])
        if parallel(ln, g['s0'], g['s1']) > 0.6: log.append({**g, 'acc': 'estrecho desalineado'}); continue
        nominal = ROADW.get(r['k'].replace('_link', ''), 5.5)
        axis, band = _band(ln, g['s0'], g['s1'], nominal)
        band = no_bld(band, SIDE_KEEP + 0.3)
        pub = road.union(walk).intersection(band.buffer(3))
        lim = band.intersection(pub)
        near_p = [parcels[i] for i in ptree.query(band.buffer(SIDE_KEEP))]
        if near_p: lim = lim.difference(unary_union(near_p).buffer(SIDE_KEEP, join_style=2))
        core = no_bld(axis.buffer(NARROW_MIN / 2, cap_style=2))
        band = lim.union(core.intersection(band))
        sub = substring(ln, g['s0'], g['s1'])
        pcs = [q for q in _polys(band.buffer(0)) if q.intersects(sub)]
        if not pcs: continue
        add = unary_union(pcs)
        log.append({**g, 'acc': 'estrecho', 'w': nominal, 'm2': round(add.difference(road).area, 1)})
        patches.append(add)
    added = 0
    if patches:
        P = unary_union(patches)
        road2 = _clean(unary_union([road, P]), 12.0)
        walk2 = _clean(walk.difference(road2), 1.0)
        town['roadway'] = _export(road2); town['sidewalks'] = _export(walk2)
        added = road2.area - road.area
    rest = find_gaps(town)
    if verbose:
        by = {}
        for e in log: by[e['acc']] = by.get(e['acc'], 0) + 1
        print(f'calzada: {len(gaps)} huecos de eje > {MIN_RUN} m; acciones {by}; +{added:.0f} m² de calzada; '
              f'quedan {len(rest)} huecos de eje (los largos en campo/parcela sin acera se dejan al eje «virtual»)')
    if report is not None:
        report.update({'gaps': log, 'rest': rest, 'added': added, 'patches': [list(p.bounds) for p in patches]})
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
