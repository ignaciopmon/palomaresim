"""Utilidades compartidas por los procesos de imagen (ortofoto, árboles, cubiertas, LiDAR).
Trabajan sobre un mosaico uint8 de todas las teselas y procesan por bloques para no agotar la memoria."""
import json, os
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, os.environ.get('PS_RAW', 'data/raw'))
D = os.path.join(ROOT, os.environ.get('PS_OUT', 'public/data'))
Image.MAX_IMAGE_PIXELS = None

def load_town():
    return json.load(open(os.path.join(D, 'town.json'), encoding='utf-8'))

class Grid:
    """Mosaico de teselas en coordenadas locales: píxel (col, fila) ↔ (x, z) = (col/ppm − half, fila/ppm − half)."""
    def __init__(self, town):
        m = town['meta']; self.half = m['half']; self.T = m['tiles']; self.S = m['tile']
        self.tp = Image.open(os.path.join(D, 'ortho_0_0.jpg')).size[0]
        self.ppm = self.tp / self.S; self.N = self.tp * self.T
    def mosaic(self, pattern, base=None):
        """pattern con {i} {j}, p. ej. 'ortho_{i}_{j}.jpg'. Devuelve array uint8 (N, N, 3)."""
        base = base or D; a = np.zeros((self.N, self.N, 3), np.uint8)
        for i in range(self.T):
            for j in range(self.T):
                im = Image.open(os.path.join(base, pattern.format(i=i, j=j))).convert('RGB')
                if im.size[0] != self.tp: im = im.resize((self.tp, self.tp), Image.BILINEAR)
                r0 = (self.T - 1 - j) * self.tp
                a[r0:r0 + self.tp, i * self.tp:(i + 1) * self.tp] = np.asarray(im)
        return a
    def save_tiles(self, a, pattern, quality=88):
        for i in range(self.T):
            for j in range(self.T):
                r0 = (self.T - 1 - j) * self.tp
                Image.fromarray(a[r0:r0 + self.tp, i * self.tp:(i + 1) * self.tp]).save(os.path.join(D, pattern.format(i=i, j=j)), quality=quality, optimize=True)
    def px(self, p):
        return ((p[0] + self.half) * self.ppm, (p[1] + self.half) * self.ppm)
    def raster(self, polys, holes=True):
        """Rasteriza [{p:[...], h?:[[...]]}] o listas de puntos a máscara booleana (N, N)."""
        im = Image.new('L', (self.N, self.N), 0); d = ImageDraw.Draw(im)
        for pl in polys:
            ring = pl['p'] if isinstance(pl, dict) else pl
            if len(ring) >= 3: d.polygon([self.px(q) for q in ring], fill=255)
            if holes and isinstance(pl, dict):
                for h in pl.get('h', []): d.polygon([self.px(q) for q in h], fill=0)
        return np.asarray(im) > 0
    def blocks(self, size=1600, halo=48):
        """Itera bloques (r0, r1, c0, c1) con halo, y el recorte interior válido."""
        for r in range(0, self.N, size):
            for c in range(0, self.N, size):
                R0, R1, C0, C1 = max(0, r - halo), min(self.N, r + size + halo), max(0, c - halo), min(self.N, c + size + halo)
                yield (R0, R1, C0, C1), (r - R0, min(self.N, r + size) - R0, c - C0, min(self.N, c + size) - C0), (r, min(self.N, r + size), c, min(self.N, c + size))
    def building_parts(self, town):
        return [part['p'] for b in town['buildings'] for part in b['parts'] if part['f'] > 0 and len(part['p']) >= 3]
