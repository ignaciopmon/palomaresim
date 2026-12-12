"""Cruce local de Catastro INSPIRE 41070, LiDAR PNOA y geometría del juego.

Uso y procedencia en docs/catastro.md. No se consultan servicios al jugar.
"""
import argparse
from collections import defaultdict, Counter
from functools import lru_cache
import json
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile

import numpy as np
from PIL import Image
from pyproj import Transformer
import shapely as geo
import tifffile

from build_town import street_namer

DATA = Path(__file__).resolve().parents[1] / 'public/data'


def read(name):
    return json.loads((DATA / (name + '.json')).read_text(encoding='utf8'))


def value(feature, field):
    return (feature.findtext('.//{*}' + field) or '').strip()


def features(src, layer, suffix):
    with zipfile.ZipFile(src / (layer + '.zip')) as archive:
        file = next(n for n in archive.namelist() if n.lower().endswith(suffix + '.gml'))
        root = ET.fromstring(archive.read(file))
    crs = next(q.get('srsName') for q in root.iter() if q.get('srsName'))
    if not crs.endswith('25829'):
        raise ValueError(f'La descarga no está en ETRS89 UTM 29N: {crs}')
    return [q[0] for q in root if len(q)]


def local(text):
    xy = np.fromstring(text, sep=' ').reshape(-1, 2)
    return ((xy - [760700, 4134750]) * [1, -1]).round(2)


def shapes(e):
    def ring(r):
        return local(value(r, 'posList'))
    for tag in ('PolygonPatch', 'Polygon'):
        for p in e.findall('.//{*}' + tag):
            geom = geo.Polygon(ring(p.find('.//{*}exterior')),
                               [ring(h) for h in p.findall('.//{*}interior')])
            if geom.is_valid and geom.area:
                yield geom


def polygon(p):
    return geo.Polygon(p['p'], p.get('h')).buffer(0)


def coords(poly):
    return [list(q) for q in poly.exterior.coords[:-1]]


def entrances(src, town, zone):
    # AD distingue los portales medidos del punto representativo de parcela.
    ad = features(src, 'AD', '41070')
    streets = {'#' + e.get('{http://www.opengis.net/gml/3.2}id'): value(e, 'text')
               for e in ad if e.tag.endswith('}ThoroughfareName')}
    names = {r['n'] for r in town['roads'] if r.get('n')}
    namer = street_namer(names)
    old = town['addresses']
    used = {(q['s'], q['n']) for q in old}
    index = geo.STRtree([geo.Point(q['p']) for q in old])
    added = []
    for e in ad:
        if value(e, 'specification') != 'Entrance':
            continue
        p = local(value(e, 'pos'))[0]
        if not zone.contains(geo.Point(p)) or index.query(geo.Point(p), 'dwithin', distance=.5).size:
            continue
        refs = [c.get('{http://www.w3.org/1999/xlink}href') for c in e.findall('.//{*}component')]
        via = next((streets[r] for r in refs if r in streets), '')
        name = namer(via)
        n = value(e, 'LocatorDesignator/{*}designator')
        if not n or not n[0].isdigit() or name not in names or (name, n) in used:
            continue
        used.add((name, n))
        added.append(dict(s=name, n=n, p=p.tolist(), k='e'))
    return added


def pools(src, town, zone):
    existing = [polygon(p) for p in town['pools']]
    existing += [polygon(p) for p in town['areas'] if p['k'] == 'swimming_pool']
    known = geo.STRtree(existing)
    walls = geo.STRtree([polygon(p) for b in town['buildings'] for p in b['parts'] if p['f'] > 0])
    roads = geo.STRtree([polygon(p) for p in town['roadway']])
    result = []
    stats = Counter()
    for e in features(src, 'BU', 'otherconstruction'):
        if value(e, 'constructionNature') != 'openAirPool':
            continue
        for p in shapes(e):
            if not zone.covers(p) or p.interiors:
                continue
            if known.query(p, 'intersects').size:
                stats['previa'] += 1
            elif walls.query(p, 'overlaps').size or walls.query(p, 'within').size:
                stats['edificio'] += 1
            elif roads.query(p, 'intersects').size:
                stats['calzada'] += 1
            else:
                result.append(dict(p=coords(p)))
    print('Piscinas descartadas', dict(stats))
    return result

class Survey:
    def __init__(self, src):
        with tifffile.TiffFile(src / 'mdsn_e025.tif') as tif:
            page = tif.pages[0]
            self.z = page.asarray()
            self.dx, self.dy = page.tags['ModelPixelScaleTag'].value[:2]
            self.x0, self.y0 = page.tags['ModelTiepointTag'].value[3:5]
        self.utm = Transformer.from_crs(25830, 25829, always_xy=True)
        self.rev = Transformer.from_crs(25829, 25830, always_xy=True)

    def height(self, p):
        # Contar una sola vez cada retorno de la malla de 2,5 m. No tomar
        # muestras de una azotea vecina para rellenar marquesinas pequeñas.
        x, y = self.rev.transform(p.centroid.x + 760700, 4134750 - p.centroid.y)
        r = int(geo.length(p) / 4) + 2
        i = int((x - self.x0) / self.dx)
        j = int((self.y0 - y) / self.dy)
        b, a = np.mgrid[j-r:j+r+1, i-r:i+r+1]
        e, n = self.utm.transform(self.x0+(a+.5)*self.dx, self.y0-(b+.5)*self.dy)
        hits = self.z[b, a][geo.contains_xy(p, e-760700, 4134750-n)]
        vals = hits[hits > 1.5]
        if len(vals) < 2 or len(vals) < .35 * len(hits):
            return None
        return float(np.median(vals))


@lru_cache(maxsize=6)
def tile(i, j):
    with Image.open(DATA / f'ground_{i}_{j}.jpg') as t:
        return np.asarray(t)


def roof(poly, grid):
    # Mismo RGB555 y umbral de teja de classify_roofs.py, sin mezclar los
    # vuelos de los cuerpos bajos con el color de la cubierta superior.
    left, top, right, bottom = poly.bounds
    h, size = grid['half'], grid['tile']
    pixels = []
    for i in range(int((left+h)//size), int((right+h)//size)+1):
        for j in range(int((h-bottom)//size), int((h-top)//size)+1):
            t = tile(i, j)
            x, z = i*size-h, h-(j+1)*size
            k = len(t)/size
            a, b = max(0, int((left-x)*k)), max(0, int((top-z)*k))
            u, v = min(len(t), int((right-x)*k)+1), min(len(t), int((bottom-z)*k)+1)
            mask = geo.contains_xy(poly, x+(np.arange(a, u)+.5)/k,
                                   z+(np.arange(b, v)[:, None]+.5)/k)
            pixels.append(t[b:v, a:u][mask])
    r, g, b = np.median(np.concatenate(pixels), axis=0)
    color = (int(r) >> 3) << 10 | (int(g) >> 3) << 5 | (int(b) >> 3)
    return 2*color + int(r > g*1.12 and r > b*1.25)


def buildings(src, town, zone):
    # Un edificio de Overture puede ser solo un cuerpo de una finca. El
    # cruce se hace contra las partes individuales, nunca por centroide.
    parts, floors, refs = [], [], []
    for e in features(src, 'BU', 'buildingpart'):
        f = int(value(e, 'numberOfFloorsAboveGround') or 0)
        if f <= 0:
            continue
        for p in shapes(e):
            parts.append(p)
            floors.append(f)
            refs.append(value(e, 'localId').split('_')[0])
    index = geo.STRtree(parts)
    survey = Survey(src)
    protected = {k for d in ['casco', 'resto', 'lomas'] for k in read('survey/'+d)['buildings']}
    result = {}
    stats = Counter()
    for b in town['buildings']:
        key = b['id']
        if not key.startswith('OV') or key in protected or b.get('sp') or len(b['parts']) != 1:
            continue
        p = polygon(b['parts'][0])
        if not zone.covers(p) or p.area < 45 or p.area > 650:
            continue
        found = [i for i in index.query(p) if p.intersection(parts[i]).area > .15]
        if len({refs[i] for i in found}) != 1 or len({floors[i] for i in found}) < 2:
            continue
        groups = defaultdict(list)
        for i in found:
            groups[floors[i]].append(parts[i])
        union = geo.union_all([parts[i] for i in found])
        # Tolerar la cuantización de los vértices, no una ampliación ni
        # un patio cegado. Evitar cualquier nueva ocupación de la calle.
        if union.symmetric_difference(p).area > p.area*.006 or geo.hausdorff_distance(union, p) > .16:
            continue
        stats['coinciden'] += 1
        shapes_by_floor = [(n, q) for n, ps in groups.items() for q in geo.get_parts(geo.union_all(ps))]
        if any(q.area < 5 or q.interiors or q.geom_type != 'Polygon' for _, q in shapes_by_floor):
            continue
        ordered = sorted(shapes_by_floor, key=lambda a: -a[1].area)
        measured = [(n, q, survey.height(q)) for n, q in ordered]
        if any(h and not 2.2*n <= h <= 3.75*n+1.5 for n, q, h in measured):
            continue
        lower = min(groups)
        low = [h for n, q, h in measured if n == lower and h]
        high = [h for n, q, h in measured if n == max(groups) and h]
        if not low or not high or min(high) - max(low) < 1.5:
            continue
        # No crear solapamientos: un sótano o una cubierta superpuesta
        # pueden aparecer en el mismo conjunto de partes.
        if sum(q.area for n, q in ordered) > union.area+.01:
            continue
        result[key] = dict(ref=refs[found[0]], parts=[
            dict(f=n, p=coords(q), height=h, roof=roof(q, town['meta'])) for n, q, h in measured])
    print('Huellas con varias alturas', dict(stats), 'confirmadas', len(result),
          'cuerpos', sum(len(b['parts']) for b in result.values()))
    return result

def ground(catalog, town, save):
    # gcls guarda datos, no color. Actualizar solo el nibble de la clase
    # de suelo. Conservar marcas viales y distancia firmada al bordillo.
    items = [polygon(p) for p in catalog['pools']]
    index = geo.STRtree(items)
    meta = town['meta']
    # La clasificación por color confundía el césped azul de las pistas
    # con piscinas. Limitar la corrección a los siete solares del recinto.
    ids = {f'95459{i:02}QB5394N' for i in [8, 9, 10, 23, 24, 25, 26]}
    sport = geo.union_all([polygon(p) for p in town['parcels'] if p['id'] in ids])
    geo.prepare(sport)
    size, half = meta['tile'], meta['half']
    tiles = changes = borders = 0
    for i, j in meta['avail']:
        x, z = i * size - half, half - (j + 1) * size
        frame = geo.box(x-1, z-1, x+size+1, z+size+1)
        found = index.query(frame)
        courts = sport.intersects(frame)
        if not found.size and not courts:
            continue
        path = DATA / f'gcls_{i}_{j}.png'
        with Image.open(path) as t:
            codes = np.array(t)
        k = len(codes) / size
        cls = codes[:, :, 0] >> 4
        water = np.zeros_like(cls, dtype=bool)
        rim = np.zeros_like(water)
        for q in found:
            p = items[q]
            x0, z0, x1, z1 = p.bounds
            a, b = max(0, int((x0-x-1)*k)), max(0, int((z0-z-1)*k))
            u, v = min(len(cls), int((x1-x+1)*k)+1), min(len(cls), int((z1-z+1)*k)+1)
            X = x + (np.arange(a, u)+.5)/k
            Z = z + (np.arange(b, v)[:, None]+.5)/k
            water[b:v, a:u] |= geo.contains_xy(p, X, Z)
            rim[b:v, a:u] |= geo.contains_xy(p.buffer(.45), X, Z)
        # El borde elimina manchas turquesa de la clasificación anterior
        # fuera del vaso. No extender el agua a través de la acera.
        fill = water & np.isin(cls, [0, 5, 6, 7, 8, 9, 10, 13, 14])
        outside = rim & ~water & (cls == 12)
        if courts:
            row, col = np.nonzero((cls == 12) & ~water)
            outside[row, col] |= geo.contains_xy(sport, x+(col+.5)/k, z+(row+.5)/k)
        if not fill.any() and not outside.any():
            continue
        cls[fill] = 12
        cls[outside] = 13
        codes[:, :, 0] = (cls << 4) | (codes[:, :, 0] & 15)
        changes += fill.sum()
        borders += outside.sum()
        tiles += 1
        if save:
            Image.fromarray(codes).save(path, compress_level=7)
    print('Teselas', tiles, 'celdas nuevas de agua', changes, 'de borde', borders)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--suelo', action='store_true', help='recalcular también las clases gcls')
    parser.add_argument('source', type=Path, help='directorio con AD.zip, BU.zip y mdsn_e025.tif')
    args = parser.parse_args()
    town = read('town')
    assert town['meta']['origin'] == [760700, 4134750]
    zone = geo.Polygon(read('muni')['p'])
    geo.prepare(zone)
    catalog = dict(addresses=entrances(args.source, town, zone),
                   pools=pools(args.source, town, zone),
                   buildings=buildings(args.source, town, zone))
    print({k:len(v) for k,v in catalog.items()})
    ground(catalog, town, args.suelo)
    with open(DATA / 'catastro.json', 'w', encoding='utf8', newline='\n') as out:
        json.dump(catalog, out, ensure_ascii=False, separators=(',', ':'))
        out.write('\n')


if __name__ == '__main__':
    main()
