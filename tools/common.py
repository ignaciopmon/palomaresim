"""Utilidades compartidas por los procesos de imagen (ortofoto, árboles, cubiertas, LiDAR).
El mapa es una malla de T×T teselas; nunca se monta el mosaico entero: se trabaja por ventanas
(tesela + halo) leyendo solo las teselas necesarias, con una caché pequeña."""
import json, os, collections
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, os.environ.get('PS_RAW', 'data/raw'))
D = os.path.join(ROOT, os.environ.get('PS_OUT', 'public/data'))
Image.MAX_IMAGE_PIXELS = None

def load_town():
    return json.load(open(os.path.join(D, 'town.json'), encoding='utf-8'))

class PolyIndex:
    """Índice espacial sencillo de anillos [[x,z],...] (o {p,h}) por celdas de 200 m."""
    def __init__(self, polys, cell=200.0):
        self.cell = cell; self.items = []; self.grid = collections.defaultdict(list)
        for pl in polys:
            ring = pl['p'] if isinstance(pl, dict) else pl
            if len(ring) < 3: continue
            xs = [q[0] for q in ring]; zs = [q[1] for q in ring]
            k = len(self.items); self.items.append((ring, pl.get('h', []) if isinstance(pl, dict) else [], (min(xs), min(zs), max(xs), max(zs))))
            for i in range(int(min(xs) // cell), int(max(xs) // cell) + 1):
                for j in range(int(min(zs) // cell), int(max(zs) // cell) + 1):
                    self.grid[(i, j)].append(k)
    def query(self, x0, z0, x1, z1):
        seen = set()
        for i in range(int(x0 // self.cell), int(x1 // self.cell) + 1):
            for j in range(int(z0 // self.cell), int(z1 // self.cell) + 1):
                for k in self.grid.get((i, j), ()):
                    if k in seen: continue
                    b = self.items[k][2]
                    if b[2] >= x0 and b[0] <= x1 and b[3] >= z0 and b[1] <= z1: seen.add(k)
        return [self.items[k] for k in seen]

class Grid:
    """Píxel global (col, fila) ↔ local (x, z) = (col/ppm − half, fila/ppm − half). Tesela (i, j): i hacia el este, j hacia el norte."""
    def __init__(self, town):
        m = town['meta']; self.half = m['half']; self.T = m['tiles']; self.S = m['tile']
        self.avail = [tuple(t) for t in m.get('avail') or [(i, j) for i in range(self.T) for j in range(self.T)]]
        i0, j0 = self.avail[0]
        self.tp = Image.open(os.path.join(RAW, f'ortho_{i0}_{j0}.jpg')).size[0]
        self.ppm = self.tp / self.S; self.N = self.tp * self.T
        self._cache = collections.OrderedDict()
    def _tile(self, pattern, i, j, base):
        key = (pattern, i, j, base)
        if key in self._cache: self._cache.move_to_end(key); return self._cache[key]
        fn = os.path.join(base, pattern.format(i=i, j=j)); a = None
        if 0 <= i < self.T and 0 <= j < self.T and os.path.exists(fn):
            im = Image.open(fn).convert('RGB')
            if im.size[0] != self.tp: im = im.resize((self.tp, self.tp), Image.BILINEAR)
            a = np.asarray(im)
        self._cache[key] = a
        while len(self._cache) > 40: self._cache.popitem(last=False)
        return a
    def window(self, pattern, R0, R1, C0, C1, base=None):
        """Ventana uint8 (R1−R0, C1−C0, 3) del mosaico virtual; lo que no existe queda a 0."""
        base = base or RAW; out = np.zeros((R1 - R0, C1 - C0, 3), np.uint8); tp = self.tp
        for ti in range(C0 // tp, (C1 - 1) // tp + 1):
            for tr in range(R0 // tp, (R1 - 1) // tp + 1):
                a = self._tile(pattern, ti, self.T - 1 - tr, base)
                if a is None: continue
                r0, c0 = tr * tp, ti * tp
                rr0, rr1, cc0, cc1 = max(R0, r0), min(R1, r0 + tp), max(C0, c0), min(C1, c0 + tp)
                out[rr0 - R0:rr1 - R0, cc0 - C0:cc1 - C0] = a[rr0 - r0:rr1 - r0, cc0 - c0:cc1 - c0]
        return out
    def raster(self, index, R0, R1, C0, C1, holes=True):
        """Máscara booleana de los polígonos de un PolyIndex en la ventana dada."""
        k = self.ppm; h = self.half
        im = Image.new('L', (C1 - C0, R1 - R0), 0); d = ImageDraw.Draw(im)
        for ring, hs, _ in index.query(C0 / k - h, R0 / k - h, C1 / k - h, R1 / k - h):
            d.polygon([((x + h) * k - C0, (z + h) * k - R0) for x, z in ring], fill=255)
            if holes:
                for hh in hs: d.polygon([((x + h) * k - C0, (z + h) * k - R0) for x, z in hh], fill=0)
        return np.asarray(im) > 0
    def tiles(self, halo_m=0.0):
        """Itera teselas disponibles: (i, j), ventana con halo (R0,R1,C0,C1) y recorte interior (a0,a1,b0,b1)."""
        hp = int(halo_m * self.ppm); tp = self.tp
        for i, j in self.avail:
            r0 = (self.T - 1 - j) * tp; c0 = i * tp
            R0, R1, C0, C1 = max(0, r0 - hp), min(self.N, r0 + tp + hp), max(0, c0 - hp), min(self.N, c0 + tp + hp)
            yield (i, j), (R0, R1, C0, C1), (r0 - R0, r0 - R0 + tp, c0 - C0, c0 - C0 + tp)
    def save_tile(self, a, pattern, i, j, quality=82):
        Image.fromarray(a).save(os.path.join(D, pattern.format(i=i, j=j)), quality=quality, optimize=True)
    def building_parts(self, town):
        return [part['p'] for b in town['buildings'] for part in b['parts'] if part['f'] > 0 and len(part['p']) >= 3]
