#!/usr/bin/env python3
"""Recorrido real de los autobuses metropolitanos que pasan por Palomares del Río → public/data/bus.json

Fuente principal: API pública del Consorcio de Transporte Metropolitano del Área de Sevilla (api.ctan.es):
  /v1/Consorcios/1/lineas/{id}            → «polilinea» del recorrido (lat, lon, sentido 1 = ida, 2 = vuelta)
  /v1/Consorcios/1/lineas/{id}/paradas    → paradas con coordenadas, sentido y orden
Respaldo: relaciones route=bus de OpenStreetMap en data/raw_muni/map_*.osm (miembros way/stop en orden).

Solo se guarda lo que cae DENTRO del término municipal (data/raw_muni/muni_local.json), con un margen corto
para saber por dónde entra y sale la línea; el juego hace que el autobús dé la vuelta en esos extremos.
La M-151 (Sevilla – Urb. Puebla del Marqués) no entra en el término: su cabecera queda a ~100 m del límite,
fuera del mapa con detalle, así que no se incluye.

Uso: python3 tools/build_bus.py            (necesita red para api.ctan.es; si no hay, usa OSM)
"""
import json, os, sys, glob, math, urllib.request
import xml.etree.ElementTree as ET
from pyproj import Transformer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'public', 'data', 'bus.json')
API = 'https://api.ctan.es/v1/Consorcios/1'
T = Transformer.from_crs(4326, 25829, always_xy=True)

town_meta = json.load(open(os.path.join(ROOT, 'public', 'data', 'town.json')))['meta']
OX, OY = town_meta['origin']

def loc(lat, lon):
    e, n = T.transform(lon, lat)
    return [round(e - OX, 1), round(-(n - OY), 1)]

muni = json.load(open(os.path.join(ROOT, 'data', 'raw_muni', 'muni_local.json')))
RING = muni['p'] if isinstance(muni, dict) else muni
if isinstance(RING[0][0], list): RING = RING[0]

def inside(x, z, r=RING):
    c = False
    for i in range(len(r)):
        a, b = r[i], r[i - 1]
        if (a[1] > z) != (b[1] > z) and x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]: c = not c
    return c

def dist_border(x, z):
    best = 1e9
    for i in range(len(RING)):
        a, b = RING[i - 1], RING[i]
        dx, dz = b[0] - a[0], b[1] - a[1]; L2 = dx * dx + dz * dz or 1e-9
        t = max(0, min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2))
        best = min(best, math.hypot(x - a[0] - dx * t, z - a[1] - dz * t))
    return best

def get(path):
    with urllib.request.urlopen(API + path + ('&' if '?' in path else '?') + 'lang=ES', timeout=30) as r:
        return json.loads(r.read().decode('utf-8'))

# Variantes del Consorcio que circulan por el término (idLinea de la API)
LINES = [
    # M-152 «Palomares – Sevilla»: cabecera real en la Urb. Pozoblanco (gasolinera)
    {'id': 'M-152', 'api': '308', 'name': 'M-152 Palomares – Sevilla', 'color': '#2f8f4a',
     'dest': {1: 'SEVILLA', 2: 'POZOBLANCO'}},
    # M-152 «Coria del Río – Palomares – Sevilla (por Urb. Puebla del Marqués)»: atraviesa el término de sur a norte
    {'id': 'M-152C', 'ref': 'M-152', 'api': '309', 'name': 'M-152 Coria – Palomares – Sevilla', 'color': '#2f8f4a',
     'dest': {1: 'SEVILLA', 2: 'CORIA DEL RÍO'}},
]
MARGIN = 140        # m de recorrido que se guardan fuera del término en cada extremo (para la dirección)

def clip(pts):
    """tramo continuo más largo dentro del término (+ margen a cada lado)"""
    ins = [inside(*p) for p in pts]
    runs, cur = [], None
    for i, f in enumerate(ins):
        if f and cur is None: cur = i
        if not f and cur is not None: runs.append((cur, i - 1)); cur = None
    if cur is not None: runs.append((cur, len(pts) - 1))
    if not runs: return [], False, False
    # se unen tramos separados por salidas muy cortas (la línea roza el límite)
    merged = [list(runs[0])]
    for a, b in runs[1:]:
        gap = sum(math.dist(pts[k], pts[k + 1]) for k in range(merged[-1][1], a))
        if gap < 260: merged[-1][1] = b
        else: merged.append([a, b])
    a, b = max(merged, key=lambda r: sum(math.dist(pts[k], pts[k + 1]) for k in range(r[0], r[1])))
    starts_out, ends_out = a > 0, b < len(pts) - 1
    i, acc = a, 0
    while i > 0 and acc < MARGIN: acc += math.dist(pts[i], pts[i - 1]); i -= 1
    j, acc = b, 0
    while j < len(pts) - 1 and acc < MARGIN: acc += math.dist(pts[j], pts[j + 1]); j += 1
    return pts[i:j + 1], starts_out, ends_out

def from_api(L):
    d = get(f"/lineas/{L['api']}")
    par = get(f"/lineas/{L['api']}/paradas")['paradas']
    out = {}
    for sen in ('1', '2'):
        raw = [p[0].split(',') for p in d['polilinea']]
        pts = [loc(float(a), float(b)) for a, b, s in raw if s == sen]
        # sin puntos repetidos
        pts = [p for k, p in enumerate(pts) if k == 0 or math.dist(p, pts[k - 1]) > 0.5]
        line, sout, eout = clip(pts)
        stops = []
        for s in sorted((s for s in par if s['sentido'] == sen), key=lambda s: s['orden']):
            x, z = loc(float(s['latitud']), float(s['longitud']))
            if inside(x, z) or dist_border(x, z) < 25:
                stops.append({'id': s['idParada'], 'n': s['nombre'].strip(), 'o': s['orden'], 'p': [x, z]})
        out[sen] = {'pts': line, 'in': sout, 'out': eout, 'stops': stops}
    return out

def from_osm(L):
    """respaldo sin red: relaciones de OSM (solo existe la M-151, que no entra en el término)"""
    raise RuntimeError('sin datos de la API para ' + L['id'])

def main():
    lines = []
    for L in LINES:
        try: dirs = from_api(L)
        except Exception as e:
            print('API no disponible para', L['id'], e, file=sys.stderr); dirs = from_osm(L)
        for sen, D in dirs.items():
            print(f"{L['id']} sentido {sen}: {len(D['pts'])} puntos, entra de fuera={D['in']}, sale={D['out']}, "
                  f"{len(D['stops'])} paradas: " + ' · '.join(s['n'] for s in D['stops']))
        lines.append({'id': L['id'], 'ref': L.get('ref', L['id']), 'name': L['name'], 'color': L['color'],
                      'dirs': [{'sentido': int(s), 'dest': L['dest'][int(s)], **dirs[s]} for s in ('1', '2')]})
    # nota: la M-151 no pisa el término (comprobado con su polilínea de la API y la relación OSM 3460565)
    data = {'source': 'Consorcio de Transporte Metropolitano del Área de Sevilla (api.ctan.es); © OpenStreetMap contributors',
            'fare': 1.55, 'muni': [[round(x, 1), round(z, 1)] for x, z in RING], 'lines': lines}
    json.dump(data, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print('→', OUT, os.path.getsize(OUT), 'bytes')

if __name__ == '__main__':
    main()
