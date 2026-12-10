#!/usr/bin/env python3
"""Parte las huellas de Overture/IGN (OV…) y los volúmenes LIDAR… que son una MANZANA ENTERA (bloque + locales +
patios + solares dibujados como un solo polígono, con las plantas del cuerpo más alto) en los edificios reales.

Por qué: fuera del casco, el mapa del IGN que trae Overture dibuja a veces la manzana o la promoción entera como un
polígono; el juego la levantaba como un bloque macizo (rotonda Avda. de Coria / Avda. del Aljarafe: OV007531 y
OV007532, bloques de 4 plantas de hasta 145 × 93 m donde hay bloques de 3 plantas con torreones de escalera, un local
de 1 planta y patios).

1. Detección (por edificio OV…/LIDAR… del término, no citado en src/): huella > 600 m² de uso residencial o que cubre
   ≥ 3 parcelas catastrales con > 60 % de su superficie dentro.
2. Partición, por orden de preferencia:
   a) Catastro (BU.BUILDINGPART de la Sede Electrónica, bajado solo para esas zonas: RAW/cbp_*.gml, RAW/cbu_*.gml;
      `--fetch` los baja): las partes catastrales con ≥ 50 % dentro de la huella, recortadas contra los edificios
      vecinos; un edificio por referencia catastral, cada parte con sus plantas. Lo que queda de la huella sin
      Catastro se conserva solo si el LiDAR lo ve edificado (≥ 60 %; plantas = mediana / 3,1); si no, es patio,
      solar u obra y se quita (lista de revisión). Si Catastro dice un solo edificio igual (IoU ≥ 0,85, mismas
      plantas), no se toca.
   b) Sin Catastro: LiDAR de edificación (MDSn 2,5 m) en malla de 0,5 m girada a la dirección dominante: vacíos
      (patios, solares) fuera, cuerpos de distinta altura como partes, plantas = mediana / 3,1. Naves (uso o censo)
      y huellas sin LiDAR (¿posteriores al vuelo?) no se tocan.
   El cuerpo principal conserva el id (y la ficha del censo que lo cite); los demás «<id>_b», «<id>_c»… (`split` =
   id original, `cat` = referencia catastral, `sp` = 'c' Catastro / 'l' LiDAR).
3. Coherencia: public/data/split_map.json {idAntiguo: [ids]}; heights.json y roofs.json recalculados (mismo cálculo
   que lidar.py y classify_roofs.py) para los ids tocados y quitados los que desaparecen.

Uso: python3 tools/split_blocks.py [--fetch] [--dry] [--report fichero.json]
     (PS_RAW=data/raw_muni por defecto; idempotente: lo ya partido lleva `sp` y no se vuelve a detectar)
Desde build_town.py: split(town) antes de escribir town.json (después de fix_roadway)."""
import glob, json, math, os, re, sys
import numpy as np
import tifffile
from pyproj import Transformer
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from shapely.geometry import Polygon, MultiPolygon, box, Point
from shapely.geometry.polygon import orient
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, os.environ.get('PS_RAW', 'data/raw_muni'))
D = os.path.join(ROOT, os.environ.get('PS_OUT', 'public/data'))

RES = 0.5             # malla de trabajo (m)
BUILT = 2.5           # altura mínima de edificación sobre el terreno (m)
VOID_MIN = 30.0       # vacío mínimo que se abre (patio, jardín, solar) (m²)
MIN_BODY = 25.0       # cuerpo mínimo (m²)
MERGE_DH = 2.4        # cuerpos vecinos con menos diferencia de altura se funden (m)
MIN_AREA = 120.0      # huellas menores no se estudian (m²)
SLIVER = 1.5          # un trozo de parcela que desaparece al encogerlo esto es una franja de borde (m)

# ---------------------------------------------------------------- utilidades geométricas
def polys(g):
    if g is None or g.is_empty: return []
    if g.geom_type == 'Polygon': return [g]
    return [q for q in getattr(g, 'geoms', []) for q in polys(q)]

def ring_area(p):
    return 0.5 * sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))

def dominant_angle(g):
    """Dirección dominante (rad, módulo 90°) de las aristas de un polígono, ponderada por longitud."""
    h = np.zeros(90)
    for r in [g.exterior] + list(g.interiors):
        c = np.asarray(r.coords)
        for (x0, z0), (x1, z1) in zip(c[:-1], c[1:]):
            L = math.hypot(x1 - x0, z1 - z0)
            if L < 0.5: continue
            a = math.degrees(math.atan2(z1 - z0, x1 - x0)) % 90
            for d in (-1, 0, 1): h[int(round(a + d)) % 90] += L * (1 if d == 0 else 0.5)
    return math.radians(int(np.argmax(h)))

def mask_poly(m, u0, v0, ang):
    """Máscara (fila = v, col = u) → polígono en coordenadas del mundo (rectilíneo en el marco girado)."""
    from shapely.geometry import box as _b
    rects = []
    for r in range(m.shape[0]):
        row = m[r]
        if not row.any(): continue
        d = np.diff(np.concatenate([[0], row.astype(np.int8), [0]]))
        for a, b in zip(np.nonzero(d == 1)[0], np.nonzero(d == -1)[0]):
            rects.append(_b(u0 + a * RES, v0 + r * RES, u0 + b * RES, v0 + (r + 1) * RES))
    if not rects: return Polygon()
    g = unary_union(rects)
    c, s = math.cos(ang), math.sin(ang)
    from shapely import affinity
    return affinity.affine_transform(g, [c, -s, s, c, 0, 0])

def smooth(g, r=0.6):
    return g.buffer(r, join_style=2).buffer(-2 * r, join_style=2).buffer(r, join_style=2).simplify(0.25)

# ---------------------------------------------------------------- LiDAR
class Lidar:
    def __init__(self, origin):
        t = tifffile.TiffFile(os.path.join(RAW, 'mdsn_e025.tif')); p = t.pages[0]
        self.a = t.asarray().astype(np.float32)
        self.sx, self.sy = p.tags['ModelPixelScaleTag'].value[:2]
        self.tx, self.ty = p.tags['ModelTiepointTag'].value[3:5]
        self.T = Transformer.from_crs(25829, 25830, always_xy=True); self.OX, self.OY = origin
    def __call__(self, X, Z):
        e, n = self.T.transform(np.asarray(X) + self.OX, -np.asarray(Z) + self.OY)
        a = self.a
        return a[np.clip(((self.ty - n) / self.sy).astype(int), 0, a.shape[0] - 1), np.clip(((e - self.tx) / self.sx).astype(int), 0, a.shape[1] - 1)]

def floors_of(h, f0):
    """Plantas de un cuerpo de altura LiDAR h (m) dentro de una huella del IGN de f0 plantas."""
    if h >= f0 * 2.2: return f0
    return int(min(f0, max(1, round((h - 1.0) / 2.7))))

# ---------------------------------------------------------------- un trozo (parcela ∩ huella) → vacíos y cuerpos
def bodies(piece, E, f0, by_height=True, voids=True):
    """Devuelve ([(polígono, plantas, altura_mediana)], área_vacía, cobertura_LiDAR)."""
    ang = dominant_angle(piece); c, s = math.cos(ang), math.sin(ang)
    from shapely import affinity
    pr = affinity.affine_transform(piece, [c, s, -s, c, 0, 0])            # marco girado (u, v)
    u0, v0, u1, v1 = pr.bounds; u0 -= RES; v0 -= RES
    nu, nv = int(math.ceil((u1 - u0) / RES)) + 2, int(math.ceil((v1 - v0) / RES)) + 2
    im = Image.new('L', (nu, nv), 0); d = ImageDraw.Draw(im)
    for q in polys(pr):
        d.polygon([((x - u0) / RES, (y - v0) / RES) for x, y in q.exterior.coords], fill=1)
        for h in q.interiors: d.polygon([((x - u0) / RES, (y - v0) / RES) for x, y in h.coords], fill=0)
    inside = np.asarray(im) > 0
    if inside.sum() * RES * RES < 4: return [], 0.0, 0.0
    uu = u0 + (np.arange(nu) + 0.5) * RES; vv = v0 + (np.arange(nv) + 0.5) * RES
    gu, gv = np.meshgrid(uu, vv)
    H = E(gu * c - gv * s, gu * s + gv * c)
    built = (H >= BUILT) & inside
    cov = built.sum() / max(1, inside.sum())
    # vacíos: sin edificación, ≥ 2,5 m de ancho (apertura) y ≥ VOID_MIN m²
    un = inside & ~built & voids
    un = ndi.binary_opening(un, structure=np.ones((5, 5), bool)) & inside
    lab, nl = ndi.label(un)
    void = np.zeros_like(un)
    if nl:
        sz = ndi.sum(un, lab, index=np.arange(1, nl + 1)) * RES * RES
        keep = np.nonzero(sz >= VOID_MIN)[0] + 1
        void = np.isin(lab, keep)
    solid = inside & ~void
    if solid.sum() * RES * RES < MIN_BODY: return [], float(inside.sum() * RES * RES), cov
    # alturas: las celdas sin dato dentro de lo macizo toman la del vecino edificado más próximo
    Hf = H.copy()
    if built.any():
        idx = ndi.distance_transform_edt(~built, return_distances=False, return_indices=True)
        Hf = H[idx[0], idx[1]]
    Hm = ndi.median_filter(Hf, size=5)
    if by_height:
        cls = np.clip(np.round((Hm - 1.0) / 2.7), 1, 30).astype(int) * solid
        lab = np.zeros(cls.shape, int); nl = 0
        for k in np.unique(cls[solid]):
            l2, n2 = ndi.label(cls == k)
            lab[l2 > 0] = l2[l2 > 0] + nl; nl += n2
    else:
        lab, nl = solid.astype(int), 1
    # fusión de regiones: pequeñas → vecina con más frontera; vecinas con alturas parecidas → una
    def stats(lab):
        ids = [i for i in np.unique(lab) if i > 0]
        area = {i: int((lab == i).sum()) for i in ids}
        med = {i: float(np.median(Hf[(lab == i) & built])) if ((lab == i) & built).any() else 0.0 for i in ids}
        adj = {}
        for a_, b_ in ((lab[:, :-1], lab[:, 1:]), (lab[:-1, :], lab[1:, :])):
            m = (a_ != b_) & (a_ > 0) & (b_ > 0)
            for p, q in zip(a_[m], b_[m]):
                k = (min(p, q), max(p, q)); adj[k] = adj.get(k, 0) + 1
        return ids, area, med, adj
    for _ in range(200):
        ids, area, med, adj = stats(lab)
        if len(ids) <= 1: break
        small = [i for i in ids if area[i] * RES * RES < MIN_BODY]
        if small:
            i = min(small, key=lambda q: area[q])
            nb = [(n, k) for k, n in adj.items() if i in k]
            if not nb: lab[lab == i] = 0; continue
            j = max(nb)[1]; j = j[0] if j[1] == i else j[1]
            lab[lab == i] = j; continue
        pairs = sorted((abs(med[a_] - med[b_]), a_, b_) for (a_, b_) in adj)
        if pairs and pairs[0][0] < MERGE_DH:
            _, a_, b_ = pairs[0]; lab[lab == b_] = a_; continue
        break
    ids, area, med, adj = stats(lab)
    if not ids: return [], float(inside.sum() * RES * RES), cov
    # vectorizado sin huecos ni solapes: vacíos y cuerpos menores ajustados a la dirección dominante; el mayor = el resto
    from shapely import affinity
    W = lambda g: affinity.affine_transform(g, [c, -s, s, c, 0, 0])     # (u, v) → mundo
    def fit(m):
        """Región de la malla → polígono ortogonal: rectángulo (cuantiles 3–97 %) si lo explica (IoU ≥ 0,7) o
        varias bandas rectangulares; si no, el contorno de la malla suavizado a 1,2 m."""
        rr, cc = np.nonzero(m)
        if rr.size == 0: return Polygon()
        def rect(rr, cc):
            r0, r1 = np.percentile(rr, [3, 97]); c0, c1 = np.percentile(cc, [3, 97])
            return int(round(r0)), int(round(r1)) + 1, int(round(c0)), int(round(c1)) + 1
        def iou(R):
            r0, r1, c0, c1 = R; bm = np.zeros_like(m); bm[r0:r1, c0:c1] = True; bm &= inside
            return (bm & m).sum() / max(1, (bm | m).sum())
        R = rect(rr, cc)
        if iou(R) >= 0.7:
            r0, r1, c0, c1 = R
            return W(box(u0 + c0 * RES, v0 + r0 * RES, u0 + c1 * RES, v0 + r1 * RES))
        g = mask_poly(m, u0, v0, ang)
        return g.buffer(1.2, join_style=2).buffer(-2.4, join_style=2).buffer(1.2, join_style=2).simplify(0.6)
    vl, nv_ = ndi.label(void)
    voidg = unary_union([fit(vl == i) for i in range(1, nv_ + 1)]) if nv_ else Polygon()
    rest = piece.difference(voidg)
    order = sorted(ids, key=lambda i: -area[i])
    out = []; taken = Polygon()
    for i in order[1:]:
        g = fit(lab == i).intersection(rest).difference(taken)
        g = g.buffer(-0.7, join_style=2).buffer(0.7, join_style=2).intersection(rest).difference(taken)   # sin lenguas finas
        g = unary_union([q for q in polys(g) if q.area >= 4])
        if g.is_empty or g.area < MIN_BODY: continue
        taken = taken.union(g); out.append((g, med[i]))
    g0 = rest.difference(taken)
    # lenguas y restos finos del cuerpo principal (< 1,4 m de ancho) se quedan con el vecino o se quitan
    g0c = g0.buffer(-0.7, join_style=2).buffer(0.7, join_style=2).intersection(g0)
    if not g0c.is_empty and g0c.area > 0.6 * g0.area: g0 = g0c
    # trozos sueltos del cuerpo principal pegados a otro cuerpo: se quedan con ese (su altura es la del vecino)
    gp = sorted(polys(g0), key=lambda q: -q.area)
    if len(gp) > 1 and out:
        keep = [gp[0]]
        for q in gp[1:]:
            nb = [(q.buffer(0.15).intersection(o[0]).area, k) for k, o in enumerate(out)]
            a_, k = max(nb)
            if a_ > 0.05: out[k] = (out[k][0].union(q).buffer(0), out[k][1])
            else: keep.append(q)
        g0 = unary_union(keep)
    out.insert(0, (g0, med[order[0]]))
    res = []
    for g, h in out:
        for q in polys(g):
            q = q.buffer(0)
            qo = q.buffer(-0.7, join_style=2).buffer(0.7, join_style=2).intersection(q)    # sin lenguas de < 1,4 m
            qo = max(polys(qo), key=lambda t: t.area) if polys(qo) else None
            if qo is not None and qo.area > 0.6 * q.area: q = qo
            if q.area < 6: continue
            # agujeros diminutos fuera
            q = Polygon(q.exterior, [r for r in q.interiors if Polygon(r).area >= 4])
            res.append((q, floors_of(h, f0) if by_height else f0, h))
    void_area = float(void.sum() * RES * RES)
    return res, void_area, float(cov)

# ---------------------------------------------------------------- Catastro (edificios INSPIRE) de las zonas afectadas
OX, OY = 760700.0, 4134750.0
FM = re.compile(r'<gml:featureMember>(.*?)</gml:featureMember>', re.S)

def _ring(txt, ox, oy):
    v = [float(q) for q in txt.split()]
    pts = [(round(v[i] - ox, 2), round(oy - v[i + 1], 2)) for i in range(0, len(v), 2)]
    if len(pts) > 1 and pts[0] == pts[-1]: pts.pop()
    return pts

def _gml_polys(fm, ox, oy):
    out = []
    for patch in re.findall(r'<gml:PolygonPatch>(.*?)</gml:PolygonPatch>', fm, re.S):
        ext = re.search(r'<gml:exterior>.*?<gml:posList[^>]*>(.*?)</gml:posList>', patch, re.S)
        if not ext: continue
        holes = [_ring(x, ox, oy) for x in re.findall(r'<gml:interior>.*?<gml:posList[^>]*>(.*?)</gml:posList>', patch, re.S)]
        out.append((_ring(ext.group(1), ox, oy), holes))
    return out

def read_catastro(origin):
    """Partes (BU.BUILDINGPART) y edificios (BU.BUILDING) bajados para las zonas con manzanas: RAW/cbp_*.gml,
    RAW/cbu_*.gml (prefijo distinto de bp_/bu_ para que build_town.py no los mezcle con la descarga del casco)."""
    ox, oy = origin; parts, info = {}, {}
    for fn in sorted(glob.glob(os.path.join(RAW, 'cbp_*.gml'))):
        for fm in FM.findall(open(fn, encoding='latin-1').read()):
            m = re.search(r'<base:localId>([^<]+)', fm)
            if not m or m.group(1) in parts: continue
            fa = re.search(r'numberOfFloorsAboveGround>(\d+)', fm)
            parts[m.group(1)] = (int(fa.group(1)) if fa else 0, _gml_polys(fm, ox, oy))
    for fn in sorted(glob.glob(os.path.join(RAW, 'cbu_*.gml'))):
        for fm in FM.findall(open(fn, encoding='latin-1').read()):
            m = re.search(r'<base:localId>([^<]+)', fm)
            if not m: continue
            use = re.search(r'<bu-ext2d:currentUse>([^<]*)', fm); yr = re.search(r'<bu-core2d:beginning>(\d{4})', fm)
            info[m.group(1)] = {'use': use.group(1).split('_')[-1] if use else None, 'year': int(yr.group(1)) if yr else 0}
    return parts, info

def fetch_catastro(boxes, sleep=4):
    """Baja BU.BUILDINGPART y BU.BUILDING de cada caja (x0, z0, x1, z1 locales). Pocas peticiones y espaciadas: si
    el servicio responde vacío o con límite, se para y no insiste."""
    import subprocess, time
    for k, (x0, z0, x1, z1) in enumerate(boxes):
        bb = f'{int(x0 + OX)},{int(OY - z1)},{int(x1 + OX) + 1},{int(OY - z0) + 1}'
        for pre, tn in (('cbp', 'BU.BUILDINGPART'), ('cbu', 'BU.BUILDING')):
            fn = os.path.join(RAW, f'{pre}_{bb.replace(",", "_")}.gml')
            if os.path.exists(fn) and os.path.getsize(fn) > 2000: continue
            url = (f'https://ovc.catastro.meh.es/INSPIRE/wfsBU.aspx?service=wfs&version=2&request=getfeature&typenames={tn}'
                   f'&bbox={bb}&srsname=EPSG::25829')
            for intento in range(2):
                subprocess.run(['curl', '-s', '-m', '240', '-A', 'Mozilla/5.0', '-o', fn, url])
                ok = os.path.exists(fn) and b'featureMember' in open(fn, 'rb').read(200000)
                if ok: break
                time.sleep(sleep * 3)
            print(f'  {os.path.basename(fn)}: {"ok" if ok else "SIN DATOS"}')
            if not ok:
                if os.path.exists(fn): os.remove(fn)
            time.sleep(sleep)

# ---------------------------------------------------------------- proceso principal
AREA_BLOCK = 600.0    # huella residencial mayor que esto: sospechosa de ser una manzana
PARC_BLOCK = 3        # … o que cubre ≥ 3 parcelas catastrales con > 60 % de su superficie dentro

def protected_ids():
    ids = set()
    for fn in glob.glob(os.path.join(ROOT, 'src', '*.js')):
        ids |= set(re.findall(r'\b((?:OV|LIDAR)\d{5,6})\b', open(fn, encoding='utf-8').read()))
    return ids

def survey_notes():
    """Fichas del censo (solo lectura): {id: ficha}."""
    out = {}
    for fn in glob.glob(os.path.join(D, 'survey', '*.json')):
        try: J = json.load(open(fn, encoding='utf-8'))
        except Exception: continue
        for k, v in (J.get('buildings') or {}).items():
            if isinstance(v, dict): out[k] = v
    return out

def load_muni():
    for fn in (os.path.join(D, 'muni.json'), os.path.join(RAW, 'muni_local.json')):
        if os.path.exists(fn): return Polygon(json.load(open(fn))['p']).buffer(0)
    return None

def to_rings(q, cw):
    q = orient(q, -1.0 if cw else 1.0)
    rr = lambda c: [[round(x, 2), round(z, 2)] for x, z in list(c.coords)[:-1]]
    return rr(q.exterior), [rr(h) for h in q.interiors if len(h.coords) >= 4]

def footprint(b):
    return unary_union([Polygon(p['p'], p.get('h', [])).buffer(0) for p in b['parts'] if len(p['p']) >= 3])

def built_area(blds):
    return sum(Polygon(p['p']).buffer(0).area for b in blds for p in b['parts'] if p['f'] > 0 and len(p['p']) >= 3)

def detect(town, muni, prot, notes):
    """Edificios OV…/LIDAR… sospechosos de ser una manzana entera: [(b, huella, nº parcelas)]."""
    cad = [p for p in town['parcels'] if not p.get('syn') and not str(p['id']).startswith('SYN') and len(p['p']) >= 3]
    pg = [Polygon(p['p'], p.get('h', [])).buffer(0) for p in cad]
    tree = STRtree(pg); out = []
    for b in town['buildings']:
        if not (b['id'].startswith('OV') or b['id'].startswith('LIDAR')) or b['id'] in prot or b.get('sp'): continue
        P = footprint(b)
        if P.is_empty or (muni is not None and not muni.contains(P.representative_point())): continue
        n = sum(1 for k in tree.query(P) if pg[k].area > 20 and pg[k].intersection(P).area > 0.6 * pg[k].area)
        if (P.area > AREA_BLOCK and b.get('use') == 'residential') or n >= PARC_BLOCK:
            out.append((b, P, n))
    return out

def lidar_stats(E, g):
    """(mediana de la altura edificada, fracción edificada ≥ BUILT) de un polígono, malla de 0,5 m."""
    x0, z0, x1, z1 = g.bounds
    xs, zs = np.meshgrid(np.arange(x0 + 0.25, x1, 0.5), np.arange(z0 + 0.25, z1, 0.5))
    from shapely import contains_xy
    m = contains_xy(g, xs, zs)
    if not m.any(): return 0.0, 0.0
    H = E(xs[m], zs[m]); bl = H >= BUILT
    return (float(np.median(H[bl])) if bl.any() else 0.0), float(bl.mean())

def lidar_floors(h):
    return int(max(1, round((h - 0.5) / 3.1)))

def split(town, report=None, log=print, fetch=False):
    E = Lidar(town['meta']['origin'])
    muni = load_muni(); prot = protected_ids(); notes = survey_notes()
    rep = {'blocks': [], 'kept': [], 'review': [], 'duplicados': []}
    smap = {}
    # 0. huellas OV…/LIDAR… que repiten edificios de Catastro ya presentes (casco): build_town.py solo las descartaba
    #    si UNA parte de Catastro cubría > 30 %; un edificio de Catastro de muchas partes dejaba pasar el bloque del IGN
    #    entero por encima (patios y cuerpos bajos rellenos). Cubiertas ≥ 85 % → fuera, salvo que tengan ficha del censo.
    catp = [Polygon(p['p']).buffer(0) for b in town['buildings'] if not (b['id'].startswith('OV') or b['id'].startswith('LIDAR'))
            for p in b['parts'] if p['f'] > 0 and len(p['p']) >= 3]
    ctr = STRtree(catp); dup = set()
    for b in town['buildings']:
        if not (b['id'].startswith('OV') or b['id'].startswith('LIDAR')) or b['id'] in prot or b.get('sp'): continue
        P = footprint(b)
        if P.is_empty or (muni is not None and not muni.contains(P.representative_point())): continue
        ks = ctr.query(P)
        if len(ks) == 0: continue
        fr = unary_union([catp[k] for k in ks]).intersection(P).area / P.area
        if fr < 0.85: continue
        e = {'id': b['id'], 'c': [round(P.centroid.x, 1), round(P.centroid.y, 1)], 'A': round(P.area), 'cubierto': round(fr, 2)}
        if b['id'] in notes: e['motivo'] = 'tiene ficha del censo: se deja'; rep['review'].append(e); continue
        dup.add(b['id']); smap[b['id']] = []; rep['duplicados'].append(e)
    if dup: town['buildings'] = [b for b in town['buildings'] if b['id'] not in dup]
    cands = detect(town, muni, prot, notes)
    if fetch:
        boxes = []
        for b, P, n in cands:
            x0, z0, x1, z1 = P.bounds; boxes.append((x0 - 40, z0 - 40, x1 + 40, z1 + 40))
        fetch_catastro(boxes)
    parts, info = read_catastro(town['meta']['origin'])
    cg = []                                                   # (ref, nombre de parte, plantas, polígono)
    for pid, (f, pl) in parts.items():
        for ext, holes in pl:
            if len(ext) < 3: continue
            g = Polygon(ext, [h for h in holes if len(h) >= 3]).buffer(0)
            if not g.is_empty and g.area >= 1: cg.append((pid.split('_part')[0], pid, f, g))
    have = {b['id'] for b in town['buildings']}
    cg = [c for c in cg if c[0] not in have]                  # referencias que ya están en el mapa (casco): fuera
    ctree = STRtree([c[3] for c in cg]) if cg else None
    cand_ids = {b['id'] for b, _, _ in cands}
    others = [(b['id'], footprint(b)) for b in town['buildings'] if b['id'] not in cand_ids]
    otree = STRtree([o[1] for o in others])
    repl = {}
    st = dict(detectadas=len(cands), catastro=0, lidar=0, intactas=0, edificios=0, A0=0.0, A1=0.0, duplicados=len(dup))
    for b, P, n in cands:
        f0 = max(p['f'] for p in b['parts']); cw = ring_area(b['parts'][0]['p']) < 0
        ficha = notes.get(b['id']) or {}
        c = [round(P.centroid.x, 1), round(P.centroid.y, 1)]
        # naves (uso o ficha del censo): un edificio grande de verdad, no una manzana
        if b.get('use') in ('industrial', 'publicServices', 'agriculture') or re.search(r'\bnaves?\b', ficha.get('note') or '', re.I):
            st['intactas'] += 1; rep['kept'].append({'id': b['id'], 'c': c, 'A': round(P.area), 'motivo': 'nave (uso o censo)'}); continue
        # 1. partes de Catastro que caen dentro de la huella (≥ 50 % de la parte dentro)
        mine = []
        if ctree is not None:
            for k in ctree.query(P):
                ref, pid, f, g = cg[k]
                if g.intersection(P).area >= 0.5 * g.area: mine.append(cg[k])
        cov = unary_union([m[3] for m in mine]).intersection(P).area / P.area if mine else 0.0
        newb = []
        if cov >= 0.5:
            # que no se metan en edificios vecinos que no se tocan
            def clip(g):
                for k in otree.query(g):
                    if others[k][0] == b['id']: continue
                    g = g.difference(others[k][1])
                return g
            refs = {}
            for ref, pid, f, g in mine:
                g2 = clip(g)
                g2 = max(polys(g2), key=lambda q: q.area) if polys(g2) else None
                if g2 is None or g2.area < 0.6 * g.area: continue
                refs.setdefault(ref, []).append((f, g2 if g2.area < g.area - 0.5 else g, pid))
            # un edificio por referencia catastral; si es uno solo, igual de plantas y casi la misma huella → intacto
            single = len(refs) == 1 and all(f == f0 for f, _, _ in next(iter(refs.values()))) if refs else False
            U = unary_union([g for v in refs.values() for _, g, _ in v]) if refs else Polygon()
            if single and U.intersection(P).area / max(1.0, U.union(P).area) >= 0.85:
                st['intactas'] += 1; rep['kept'].append({'id': b['id'], 'c': c, 'A': round(P.area), 'motivo': 'Catastro: un solo edificio igual'}); continue
            # resto de la huella sin Catastro: se conserva solo si el LiDAR lo ve edificado (obra nueva, anexos)
            rest = P.difference(U.buffer(1.0, join_style=2))
            extra = []
            for q in polys(rest):
                q = q.buffer(-0.7, join_style=2).buffer(0.7, join_style=2)
                for q2 in polys(q):
                    if q2.area < MIN_BODY: continue
                    h, fr = lidar_stats(E, q2)
                    if fr >= 0.6: extra.append((lidar_floors(h), q2, 'lidar'))
                    elif q2.area >= 100: rep['review'].append({'id': b['id'], 'c': [round(q2.centroid.x, 1), round(q2.centroid.y, 1)], 'A': round(q2.area),
                                                                'motivo': f'trozo de la huella sin Catastro ni LiDAR de edificación ({fr:.0%}): quitado (patio/solar/obra)'})
            # naves y cuerpos altos de 1–2 plantas en Catastro (LiDAR > plantas × 5 + 3 m, el límite de lidar.py): las
            # plantas salen del LiDAR para que la altura no caiga a plantas × 3,1 (naves de 9 m como casetas de 3 m)
            for ref, v in refs.items():
                for i, (f, g, pid) in enumerate(v):
                    if f <= 0 or g.area < 15: continue
                    h, fr = lidar_stats(E, g)
                    if fr >= 0.5 and h > f * 5.0 + 3:
                        v[i] = (lidar_floors(h), g, pid)
                        rep['review'].append({'id': b['id'], 'ref': ref, 'c': [round(g.centroid.x, 1), round(g.centroid.y, 1)], 'A': round(g.area),
                                              'motivo': f'Catastro {f} pl. con LiDAR {h:.1f} m: plantas del LiDAR ({lidar_floors(h)})'})
            groups = sorted(refs.items(), key=lambda kv: -sum(max(f, 0.3) * g.area for f, g, _ in kv[1]))
            for ref, v in groups:
                # partes contiguas con las mismas plantas = un cuerpo (las casas de una hilera, que Catastro da una a
                # una: sueltas, cada una sacaba su tejado a cuatro aguas y la hilera salía en dientes de sierra)
                pl = []
                for f in sorted({f for f, _, _ in v}, reverse=True):
                    U = unary_union([g.buffer(0.08, join_style=2) for f2, g, _ in v if f2 == f]).buffer(-0.08, join_style=2)
                    pl += [(f, q) for q in polys(U) if q.area >= 1]
                bi = info.get(ref, {})
                newb.append((ref, pl, bi.get('use'), bi.get('year', 0)))
            if extra:
                if newb: newb[0] = (newb[0][0], newb[0][1] + [(f, g) for f, g, _ in extra], newb[0][2], newb[0][3])
                else: newb.append((None, [(f, g) for f, g, _ in extra], None, 0))
            # partes de Catastro con poca edificación en el LiDAR (≥ 50 m²): ¿obra posterior al vuelo, derribo? → revisión
            for ref, pl, _, _ in newb:
                for f, g in pl:
                    if f > 0 and g.area >= 50:
                        h, fr = lidar_stats(E, g)
                        if fr < 0.25: rep['review'].append({'id': b['id'], 'ref': ref, 'c': [round(g.centroid.x, 1), round(g.centroid.y, 1)], 'A': round(g.area), 'f': f,
                                                              'motivo': f'Catastro {f} pl. y LiDAR casi sin edificación ({fr:.0%}): se conserva (Catastro), revisar'})
                        elif h > 0 and abs(lidar_floors(h) - f) >= 2: rep['review'].append({'id': b['id'], 'ref': ref, 'c': [round(g.centroid.x, 1), round(g.centroid.y, 1)], 'A': round(g.area), 'f': f,
                                                              'motivo': f'Catastro {f} pl. y LiDAR {h:.1f} m: revisar'})
            how = 'catastro'
        else:
            # 2. sin Catastro: parcelas + LiDAR (cuerpos por altura, patios y solares fuera)
            # lo que ya cubren edificios de Catastro del mapa (casco) no se repite
            Pe = P
            for k in ctr.query(P): Pe = Pe.difference(catp[k].buffer(0.2, join_style=2))
            Pe = unary_union([q for q in polys(Pe.buffer(-0.7, join_style=2).buffer(0.7, join_style=2)) if q.area >= MIN_BODY])
            if Pe.is_empty:
                st['intactas'] += 1; rep['kept'].append({'id': b['id'], 'c': c, 'A': round(P.area), 'motivo': 'cubierto por Catastro (con ficha)'}); continue
            bl, va, cv = bodies(Pe, E, f0, by_height=True, voids=True) if Pe.geom_type == 'Polygon' else ([], 0, 0)
            if Pe.geom_type != 'Polygon':
                bl = []; cvs = []
                for q in polys(Pe):
                    b2, _, c2 = bodies(q, E, f0, by_height=True, voids=True); bl += b2; cvs.append((c2, q.area))
                cv = sum(a * w for a, w in cvs) / max(1e-6, sum(w for _, w in cvs))
            if cv < 0.15 or not bl:
                st['intactas'] += 1; rep['kept'].append({'id': b['id'], 'c': c, 'A': round(P.area), 'motivo': f'sin Catastro y LiDAR casi vacío ({cv:.0%}): ¿posterior al vuelo?'}); continue
            pl = [(lidar_floors(h) if h > 0 else f0, q) for q, _, h in bl]
            if len(pl) == 1 and abs(pl[0][1].area - P.area) < max(VOID_MIN, 0.1 * P.area) and pl[0][0] == f0:
                st['intactas'] += 1; rep['kept'].append({'id': b['id'], 'c': c, 'A': round(P.area), 'motivo': 'LiDAR: un solo cuerpo igual'}); continue
            newb.append((None, pl, None, 0)); how = 'lidar'
        # 3. edificios nuevos: el principal conserva el id (y su ficha del censo), los demás <id>_b, _c…
        ids = []; A1 = 0.0
        for k, (ref, pl, use, year) in enumerate(newb):
            nid = b['id'] if k == 0 else f"{b['id']}_{chr(ord('a') + k)}"
            prt = []
            for f, q in sorted(pl, key=lambda t: (-(t[0] > 0), -t[1].area)):
                for qq in polys(q):
                    if qq.area < 1: continue
                    ext, holes = to_rings(qq.simplify(0.05), cw)
                    if len(ext) < 3: continue
                    pt = {'f': int(f), 'p': ext}
                    if holes: pt['h'] = holes
                    prt.append(pt)
                    if f > 0: A1 += qq.area
            if not any(p['f'] > 0 for p in prt): continue
            nb = {k2: v for k2, v in b.items() if k2 not in ('parts', 'id')}
            nb['id'] = nid; nb['parts'] = prt; nb['sp'] = how[0]
            if ref: nb['cat'] = ref
            if use and use != b.get('use') and b.get('use') == 'residential': nb['use'] = use
            if year and not nb.get('year'): nb['year'] = year
            if nid != b['id']: nb['split'] = b['id']
            ids.append(nid); repl.setdefault(b['id'], []).append(nb)
        smap[b['id']] = ids
        if b['id'] not in repl: repl[b['id']] = []
        st[how] += 1; st['edificios'] += len(ids); st['A0'] += built_area([b]); st['A1'] += A1
        rep['blocks'].append({'id': b['id'], 'c': c, 'A': round(P.area), 'A1': round(A1), 'f0': f0, 'via': how, 'ids': ids,
                              'f': sorted({p['f'] for nb in repl[b['id']] for p in nb['parts']}), 'cobCatastro': round(cov, 2)})
    out = []
    for b in town['buildings']:
        if b['id'] in repl: out.extend(repl[b['id']])
        else: out.append(b)
    town['buildings'] = out
    log(f"split_blocks: manzanas sospechosas {st['detectadas']}: partidas con Catastro {st['catastro']}, con LiDAR {st['lidar']}, "
        f"dejadas {st['intactas']}; duplicados de Catastro quitados {st['duplicados']}; edificios resultantes {st['edificios']}; superficie edificada de esas huellas {st['A0']:.0f} → {st['A1']:.0f} m²")
    if report is not None: report.update(rep, stats=st)
    return smap

# ---------------------------------------------------------------- heights.json / roofs.json para los ids tocados
def part_heights(town, ids):
    """Mismo cálculo que lidar.py (malla local de 1 m en mapas grandes, vecino más próximo, percentil 60)."""
    half = town['meta']['half']; res = 0.5 if half <= 700 else 1.0
    E = Lidar(town['meta']['origin']); out = {}
    for b in town['buildings']:
        if b['id'] not in ids: continue
        row = []
        for part in b['parts']:
            h = None
            if part['f'] > 0 and len(part['p']) >= 3:
                # celdas de la malla global de lidar.py cuyo centro cae en el polígono (PIL, como allí)
                pts = [((x + half) / res, (z + half) / res) for x, z in part['p']]
                xs = [q[0] for q in pts]; ys = [q[1] for q in pts]
                x0, x1, y0, y1 = int(max(0, min(xs))), int(max(xs) + 1), int(max(0, min(ys))), int(max(ys) + 1)
                mk = Image.new('L', (x1 - x0, y1 - y0), 0)
                ImageDraw.Draw(mk).polygon([(x - x0, y - y0) for x, y in pts], fill=1)
                sel = np.asarray(mk) > 0
                gx = -half + (np.arange(x0, x1) + 0.5) * res; gz = -half + (np.arange(y0, y1) + 0.5) * res
                GX, GZ = np.meshgrid(gx, gz)
                vals = E(GX, GZ)[sel]; vals = vals[vals > 1.5]
                area = sel.sum() * res * res
                if vals.size * res * res >= max(4.0, 0.35 * area):
                    hh = float(np.percentile(vals, 60)); f = part['f']
                    if f * 2.2 <= hh <= f * 5.0 + 3: h = round(hh, 1)
            row.append(h)
        out[b['id']] = row
    return out

def part_roofs(town, ids):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    os.environ['PS_RAW'] = os.path.relpath(RAW, ROOT)
    import common
    common.RAW = RAW
    G = common.Grid(town); N = G.N; k = G.ppm; h = G.half; out = {}
    for b in town['buildings']:
        if b['id'] not in ids: continue
        row = []
        for part in b['parts']:
            p = part['p']; kind = 0; col = 0
            if part['f'] > 0 and len(p) >= 3:
                pts = [((x + h) * k, (z + h) * k) for x, z in p]; xs = [v[0] for v in pts]; ys = [v[1] for v in pts]
                x0, x1, y0, y1 = int(max(0, min(xs))), int(min(N, max(xs) + 1)), int(max(0, min(ys))), int(min(N, max(ys) + 1))
                if x1 > x0 and y1 > y0:
                    mk = Image.new('L', (x1 - x0, y1 - y0), 0)
                    ImageDraw.Draw(mk).polygon([(x - x0, y - y0) for x, y in pts], fill=1)
                    sel = np.asarray(mk) > 0
                    if sel.sum() > 8:
                        r, g, bl = np.median(G.window('ortho_{i}_{j}.jpg', y0, y1, x0, x1)[sel].astype(np.float32), axis=0)
                        kind = 1 if (r > g * 1.12 and r > bl * 1.25) else 0
                        col = (int(r) >> 3) << 10 | (int(g) >> 3) << 5 | (int(bl) >> 3)
            row.append(kind + 2 * col)
        out[b['id']] = row
    return out

def main():
    dry = '--dry' in sys.argv
    rp = sys.argv[sys.argv.index('--report') + 1] if '--report' in sys.argv else None
    tp = os.path.join(D, 'town.json')
    town = json.load(open(tp, encoding='utf-8'))
    n0 = len(town['buildings']); a0 = built_area(town['buildings'])
    report = {}
    smap = split(town, report, fetch='--fetch' in sys.argv)
    print(f'edificios {n0} → {len(town["buildings"])}; superficie edificada (partes con plantas) {a0:.0f} → {built_area(town["buildings"]):.0f} m²')
    if rp: json.dump(report, open(rp, 'w'), ensure_ascii=False, indent=1)
    if '--out' in sys.argv:          # para revisar: escribe el resultado en otro sitio y no toca nada más
        json.dump(town, open(sys.argv[sys.argv.index('--out') + 1], 'w'), ensure_ascii=False, separators=(',', ':')); return
    if dry: return
    # town.json: se relee justo antes de escribir y solo se cambian los edificios (otros procesos tocan otras claves)
    cur = json.load(open(tp, encoding='utf-8')); cur['buildings'] = town['buildings']
    with open(tp, 'w', encoding='utf-8') as f: json.dump(cur, f, ensure_ascii=False, separators=(',', ':'))
    write_map(smap)
    touched = {i for v in smap.values() for i in v}
    gone = set(smap) - touched
    for name, fn in (('heights.json', part_heights), ('roofs.json', part_roofs)):
        p = os.path.join(D, name)
        if not os.path.exists(p): continue
        J = json.load(open(p))
        old = {i: (J.get(i) or [None])[0] for i in smap}
        for i in gone: J.pop(i, None)
        new = fn(town, touched)
        if name == 'roofs.json':
            # cuerpos pequeños (< 200 m²: una casa de una hilera, un torreón, un porche): tipo y color de cubierta de
            # la ortofoto sobre tan poca superficie son ruido (placas, casetones, el vecino) y, con el censo, salían
            # tejados sueltos en una hilera de azoteas: conservan el valor de la huella original (la hilera entera)
            for b in town['buildings']:
                if b['id'] not in new: continue
                o = old.get(b.get('split') or b['id'])
                if o is None: continue
                for k, part in enumerate(b['parts']):
                    if part['f'] > 0 and abs(ring_area(part['p'])) < 200 and new[b['id']][k] is not None:
                        new[b['id']][k] = o
        J.update(new)
        json.dump(J, open(p, 'w'), separators=(',', ':'))
        print(f'{name}: {len(touched)} ids recalculados, {len(gone)} quitados')

def write_map(smap):
    p = os.path.join(D, 'split_map.json')
    old = json.load(open(p)) if os.path.exists(p) else {}
    old.update(smap)
    json.dump(old, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))

if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    main()
