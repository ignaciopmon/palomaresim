#!/usr/bin/env python3
"""Censo casa a casa con Street View: puntos de toma y etiquetas de edificios en cada vista.

Solo prepara y anota el trabajo de mirar fotos; no descarga nada ni mete imágenes en el juego.

  survey_points.py map  out.png x0 z0 x1 z1 [escala]      mapa de la zona (edificios, calles, portales)
  survey_points.py plan out.json "Calle A" ["Calle B" ...] [--step 15] [--box x0,z0,x1,z1]
        puntos de toma a lo largo del eje de cada calle (cada --step m), mirando a cada lado
  survey_points.py label shots.json caps.jsonl outdir
        para cada captura (posición/rumbo/FOV reales que devuelve Google) lista los edificios que se
        ven de izquierda a derecha con su portal, dibuja las etiquetas y monta mosaicos 2×2

Coordenadas: metros locales, x = Este, z = Sur, origen UTM29N (760700, 4134750).
"""
import json, math, sys, os
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OX, OY = 760700.0, 4134750.0


# ---------------------------------------------------------------- UTM 29N (ETRS89 ~ WGS84)
def ll_to_local(lat, lon):
    a, f, k0 = 6378137.0, 1 / 298.257222101, 0.9996
    e2 = f * (2 - f); ep2 = e2 / (1 - e2)
    phi, lam = math.radians(lat), math.radians(lon); lam0 = math.radians(-9)
    N = a / math.sqrt(1 - e2 * math.sin(phi) ** 2); T = math.tan(phi) ** 2; C = ep2 * math.cos(phi) ** 2
    A = math.cos(phi) * (lam - lam0)
    M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * math.sin(2 * phi)
             + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * math.sin(6 * phi))
    E = 500000 + k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120)
    Nn = k0 * (M + N * math.tan(phi) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720))
    return E - OX, OY - Nn


# ---------------------------------------------------------------- datos
_town = None
def town():
    global _town
    if _town is None:
        _town = json.load(open(os.path.join(ROOT, 'public/data/town.json')))
    return _town


def area(P):
    s = 0
    for i in range(len(P)):
        a, c = P[i], P[(i + 1) % len(P)]
        s += a[0] * c[1] - c[0] * a[1]
    return s / 2


def pip(x, z, P):
    c = False; j = len(P) - 1
    for i in range(len(P)):
        if (P[i][1] > z) != (P[j][1] > z) and x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]:
            c = not c
        j = i
    return c


def seg_cross(p, q, a, b):
    def o(u, v, w): return (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0])
    d1, d2, d3, d4 = o(a, b, p), o(a, b, q), o(p, q, a), o(p, q, b)
    return d1 * d2 < 0 and d3 * d4 < 0


class Index:
    """Edificios, aristas y portales con rejilla espacial."""
    def __init__(self, G=20):
        T = town(); self.G = G
        self.B = [b for b in T['buildings']]
        self.edges = defaultdict(list)       # celda -> [(a, c, bi)]
        self.cent = []
        for bi, b in enumerate(self.B):
            sx = sz = n = 0
            for p in b['parts']:
                if p['f'] <= 0 or len(p['p']) < 3: continue
                P = p['p']
                for i in range(len(P)):
                    a, c = P[i], P[(i + 1) % len(P)]
                    for k in self._cells(a, c): self.edges[k].append((a, c, bi))
                    sx += a[0]; sz += a[1]; n += 1
            self.cent.append((sx / n, sz / n) if n else (1e9, 1e9))
        # portal de cada edificio: dirección más cercana dentro de su parcela o a < 6 m de su contorno
        self.addr = defaultdict(list)
        par = {q['id']: q['p'] for q in T['parcels']}
        agrid = defaultdict(list)
        for a in T.get('addresses', []):
            agrid[(int(a['p'][0] // 30), int(a['p'][1] // 30))].append(a)
        for bi, b in enumerate(self.B):
            cx, cz = self.cent[bi]
            if cx > 1e8: continue
            P = par.get(b['id'])
            best = []
            for i in range(-1, 2):
                for j in range(-1, 2):
                    for a in agrid.get((int(cx // 30) + i, int(cz // 30) + j), []):
                        x, z = a['p']
                        inside = P is not None and pip(x, z, P)
                        d = self.dist_to_building(bi, x, z)
                        if inside or d < 3.5:
                            best.append((0 if inside else 1, d, a['s'], a['n']))
            best.sort()
            self.addr[bi] = [(s, n) for _, _, s, n in best[:2]]

    def _cells(self, a, c):
        G = self.G
        for i in range(int(math.floor(min(a[0], c[0]) / G)), int(math.floor(max(a[0], c[0]) / G)) + 1):
            for j in range(int(math.floor(min(a[1], c[1]) / G)), int(math.floor(max(a[1], c[1]) / G)) + 1):
                yield (i, j)

    def dist_to_building(self, bi, x, z):
        d = 1e9
        for p in self.B[bi]['parts']:
            if p['f'] <= 0: continue
            P = p['p']
            if pip(x, z, P): return 0
            for i in range(len(P)):
                d = min(d, segdist(x, z, P[i], P[(i + 1) % len(P)]))
        return d

    def near_edges(self, x, z, r):
        G = self.G; seen = set(); out = []
        for i in range(int((x - r) // G), int((x + r) // G) + 1):
            for j in range(int((z - r) // G), int((z + r) // G) + 1):
                for e in self.edges.get((i, j), []):
                    k = id(e)
                    if k in seen: continue
                    seen.add(k); out.append(e)
        return out

    def label(self, bi):
        b = self.B[bi]; ad = self.addr.get(bi) or []
        s = ', '.join(f"{st.replace('Calle ', 'C/ ')} {n}" for st, n in ad)
        f = max((p['f'] for p in b['parts']), default=0)
        return f"{b['id']} ({b['use'][:3]},{b.get('year') or '?'},{f}pl) {s}"


def segdist(x, z, a, c):
    dx, dz = c[0] - a[0], c[1] - a[1]; l2 = dx * dx + dz * dz or 1e-9
    t = max(0, min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2))
    return math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)


# ---------------------------------------------------------------- vistas
def visible(ix, cam, hd, hfov=75.0, W=1280, rmax=38.0):
    """Edificios visibles desde cam con rumbo hd: [(bi, u0, u1, dist)] ordenados de izquierda a derecha."""
    cx, cz = cam; h = math.radians(hd)
    fx, fz = math.sin(h), -math.cos(h); rx, rz = math.cos(h), math.sin(h)
    foc = (W / 2) / math.tan(math.radians(hfov / 2))
    E = ix.near_edges(cx, cz, rmax)
    spans = defaultdict(lambda: [1e9, -1e9, 1e9, 0])
    for (a, c, bi) in E:
        L = math.hypot(c[0] - a[0], c[1] - a[1])
        if L < 0.8: continue
        n = max(2, int(L / 0.7))
        for k in range(n + 1):
            t = (k + 0.0) / n
            px, pz = a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t
            dx, dz = px - cx, pz - cz; y = dx * fx + dz * fz
            d = math.hypot(dx, dz)
            if y < 1.0 or d > rmax: continue
            u = W / 2 + (dx * rx + dz * rz) / y * foc
            if u < -40 or u > W + 40: continue
            # ¿tapado por otra arista? (rayo cámara→punto, recortado 0.4 m)
            q = (px - dx / d * 0.4, pz - dz / d * 0.4)
            occ = False
            for (a2, c2, bj) in ix.near_edges((cx + px) / 2, (cz + pz) / 2, d / 2 + 2):
                if seg_cross((cx, cz), q, a2, c2): occ = True; break
            if occ: continue
            s = spans[bi]
            s[0] = min(s[0], u); s[1] = max(s[1], u); s[2] = min(s[2], d); s[3] += 1
    out = [(bi, s[0], s[1], s[2]) for bi, s in spans.items() if s[3] >= 2 and s[1] - s[0] > 25]
    out.sort(key=lambda o: (o[1] + o[2]) / 2)
    return out


def road_lines(names, box=None):
    T = town(); L = []
    for r in T['roads']:
        if r.get('n') in names and len(r['p']) >= 2:
            P = r['p']
            if box: P = [p for p in P if box[0] <= p[0] <= box[2] and box[1] <= p[1] <= box[3]]
            if len(P) >= 2: L.append((r['n'], P))
    return L


def plan(out, names, step=15.0, box=None, side=90.0, done=()):
    """Tomas cada `step` m por el eje de cada calle, mirando a ±side grados del eje (90 = perpendicular,
    ~40 = en diagonal hacia delante: se ven 4-6 fachadas seguidas de cada acera)."""
    ix = Index(); shots = []
    for name, P in road_lines(names, box):
        acc = step / 2
        for i in range(len(P) - 1):
            a, c = P[i], P[i + 1]; L = math.hypot(c[0] - a[0], c[1] - a[1])
            if L < 0.5: continue
            ux, uz = (c[0] - a[0]) / L, (c[1] - a[1]) / L
            hd = math.degrees(math.atan2(ux, -uz))   # rumbo de la calle
            t = step - acc
            while t <= L:
                x, z = a[0] + ux * t, a[1] + uz * t
                for sd in (-side, side):
                    h = (hd + sd) % 360
                    v = visible(ix, (x, z), h)
                    if v: shots.append({'street': name, 'x': round(x, 1), 'z': round(z, 1), 'h': round(h), 'ids': [ix.B[o[0]]['id'] for o in v]})
                t += step
            acc = (acc + L) % step
    # quita tomas casi repetidas (cruces y calles que se solapan) y las que no aportan edificios nuevos
    keep = []; seen = set(done)
    for s in shots:
        if any(math.hypot(s['x'] - k['x'], s['z'] - k['z']) < step * 0.45 and abs(((s['h'] - k['h'] + 180) % 360) - 180) < 40 for k in keep): continue
        new = [i for i in s['ids'] if i not in seen]
        if not new: continue
        seen.update(s['ids']); keep.append(s)
    json.dump(keep, open(out, 'w'), ensure_ascii=False, indent=0)
    print(len(keep), 'tomas', len(seen), 'edificios')
    print(' '.join(f'"{s["x"]},{s["z"]},{s["h"]}"' for s in keep))


# ---------------------------------------------------------------- etiquetas y mosaicos
def parse_cap(line):
    """caps.jsonl: {img, x, z, h, url, ok}. Devuelve cámara real (x, z, rumbo, fov)."""
    import re
    c = json.loads(line)
    m = re.search(r'@(-?\d+\.\d+),(-?\d+\.\d+),[\d.]+a,([\d.]+)y,([\d.]+)h', c.get('url', ''))
    if m:
        lat, lon, fov, hd = map(float, m.groups())
        x, z = ll_to_local(lat, lon)
        c.update(rx=x, rz=z, rh=hd, fov=fov)
    else:
        c.update(rx=c['x'], rz=c['z'], rh=c['h'], fov=75.0)
    return c


def label(caps_path, outdir, hfov_k=1.0):
    from PIL import Image, ImageDraw, ImageFont
    ix = Index(); os.makedirs(outdir, exist_ok=True)
    caps = [parse_cap(l) for l in open(caps_path) if l.strip()]
    try: fnt = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 22)
    except Exception: fnt = ImageFont.load_default()
    txt = []; tiles = []
    for c in caps:
        if not c.get('ok') or not os.path.exists(c['img']): continue
        hfov = c['fov'] * hfov_k
        v = visible(ix, (c['rx'], c['rz']), c['rh'], hfov)
        im = Image.open(c['img']).convert('RGB'); dr = ImageDraw.Draw(im)
        tag = os.path.splitext(os.path.basename(c['img']))[0]
        txt.append(f"== {tag}  cam=({c['rx']:.1f},{c['rz']:.1f}) rumbo={c['rh']:.0f} fov={c['fov']:.0f}  pedido=({c['x']},{c['z']},{c['h']})  {c.get('info', '')}")
        for k, (bi, u0, u1, d) in enumerate(v):
            u0c, u1c = max(0, u0), min(1279, u1)
            col = [(255, 60, 60), (60, 200, 255), (255, 220, 0), (120, 255, 120), (255, 120, 255)][k % 5]
            y = 60 + (k % 3) * 28
            dr.line([(u0c, y + 12), (u1c, y + 12)], fill=col, width=4)
            dr.rectangle([((u0c + u1c) / 2 - 16, y - 12), ((u0c + u1c) / 2 + 16, y + 10)], fill=(0, 0, 0))
            dr.text(((u0c + u1c) / 2 - 12, y - 12), str(k), fill=col, font=fnt)
            txt.append(f"  [{k}] u={u0:.0f}..{u1:.0f} d={d:.0f}m  {ix.label(bi)}")
        im.save(os.path.join(outdir, tag + '_L.jpg'), quality=88)
        tiles.append(os.path.join(outdir, tag + '_L.jpg'))
    # mosaicos 2×2 a media resolución
    for m in range(0, len(tiles), 4):
        mos = Image.new('RGB', (1280, 800), 'black')
        for k, p in enumerate(tiles[m:m + 4]):
            t = Image.open(p).resize((640, 400))
            mos.paste(t, ((k % 2) * 640, (k // 2) * 400))
            ImageDraw.Draw(mos).text(((k % 2) * 640 + 8, (k // 2) * 400 + 372), os.path.basename(p)[:-6], fill=(255, 255, 0), font=fnt)
        mos.save(os.path.join(outdir, f'mos_{os.path.basename(caps_path)[:-6]}_{m // 4}.jpg'), quality=85)
    open(os.path.join(outdir, os.path.basename(caps_path)[:-6] + '.txt'), 'w').write('\n'.join(txt) + '\n')
    print('\n'.join(txt))


def draw_map(out, x0, z0, x1, z1, S=3.0):
    from PIL import Image, ImageDraw, ImageFont
    T = town(); ix = None
    W, H = int((x1 - x0) * S), int((z1 - z0) * S)
    im = Image.new('RGB', (W, H), 'white'); dr = ImageDraw.Draw(im)
    f = lambda p: ((p[0] - x0) * S, (p[1] - z0) * S)
    fnt = ImageFont.load_default()
    inb = lambda p: x0 - 20 < p[0] < x1 + 20 and z0 - 20 < p[1] < z1 + 20
    for b in T['buildings']:
        for p in b['parts']:
            if p['f'] > 0 and inb(p['p'][0]):
                dr.polygon([f(q) for q in p['p']], fill=(170, 200, 170) if b['id'][0].isdigit() else (230, 160, 130), outline=(90, 90, 90))
    for r in T['roads']:
        if any(inb(q) for q in r['p']):
            dr.line([f(q) for q in r['p']], fill=(120, 120, 220), width=2)
    seen = set()
    for r in T['roads']:
        if r.get('n') and any(inb(q) for q in r['p']):
            q = r['p'][len(r['p']) // 2]
            if inb(q) and (r['n'], round(q[0] / 60), round(q[1] / 60)) not in seen:
                seen.add((r['n'], round(q[0] / 60), round(q[1] / 60)))
                dr.text(f(q), r['n'].replace('Calle ', ''), fill=(0, 0, 180), font=fnt)
    for a in T['addresses']:
        if inb(a['p']): dr.text(f(a['p']), a['n'], fill=(200, 0, 0), font=fnt)
    for x in range(int(x0 // 50) * 50, int(x1) + 1, 50):
        dr.line([f((x, z0)), f((x, z1))], fill=(235, 235, 235)); dr.text(f((x + 1, z0 + 1)), str(x), fill='black', font=fnt)
    for z in range(int(z0 // 50) * 50, int(z1) + 1, 50):
        dr.line([f((x0, z)), f((x1, z))], fill=(235, 235, 235)); dr.text(f((x0 + 1, z + 1)), str(z), fill='black', font=fnt)
    im.save(out)


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'map':
        a = sys.argv[2:]; draw_map(a[0], *map(float, a[1:5]), *(map(float, a[5:6])))
    elif cmd == 'plan':
        a = sys.argv[2:]; out = a[0]; names = []; step = 15.0; box = None; side = 90.0; done = set(); i = 1
        while i < len(a):
            if a[i] == '--step': step = float(a[i + 1]); i += 2
            elif a[i] == '--side': side = float(a[i + 1]); i += 2
            elif a[i] == '--done':
                for f in a[i + 1].split(','):
                    if os.path.exists(f): done.update(json.load(open(f)).get('buildings', {}).keys())
                i += 2
            elif a[i] == '--box': box = list(map(float, a[i + 1].split(','))); i += 2
            else: names.append(a[i]); i += 1
        plan(out, set(names), step, box, side, done)
    elif cmd == 'label':
        label(sys.argv[2], sys.argv[3], float(sys.argv[4]) if len(sys.argv) > 4 else 1.0)
    elif cmd == 'who':       # who x z [r]: edificios cerca de un punto
        ix = Index(); x, z = float(sys.argv[2]), float(sys.argv[3]); r = float(sys.argv[4]) if len(sys.argv) > 4 else 15
        L = sorted((ix.dist_to_building(bi, x, z), bi) for bi in range(len(ix.B)) if math.hypot(ix.cent[bi][0] - x, ix.cent[bi][1] - z) < r + 30)
        for d, bi in L:
            if d < r: print(f'{d:5.1f}  {ix.label(bi)}  c=({ix.cent[bi][0]:.0f},{ix.cent[bi][1]:.0f})')
