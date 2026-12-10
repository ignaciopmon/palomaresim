#!/usr/bin/env python3
"""Parte las huellas de Overture/IGN (OV…) que no son UN edificio sino varios (una hilera de casas de varias
parcelas, un bloque con su patio de manzana, un bloque alto pegado a un local de una planta) en cuerpos reales.

Por qué: el mapa del IGN que trae Overture dibuja a veces la manzana o el conjunto de una promoción como un único
polígono, con un único nº de plantas (el máximo). El juego lo levantaba como un bloque macizo: patios y solares
rellenos, locales de una planta a la altura del bloque de pisos (rotonda Avda. de Coria / Avda. del Aljarafe,
OV007532: bloque de 4 plantas + local de 1 planta + patio, todo a 4 plantas).

Método, por edificio OV… del término (centro dentro de muni.json) y no protegido (hitos citados en src/):
  1. Parcelas: si la huella cubre ≥ 2 parcelas catastrales de verdad (trozo de ≥ MIN_BODY m² que no es una
     franja de borde), se corta por los linderos: un edificio por parcela (el mayor conserva el id original, los
     demás «<id>_2», «<id>_3»…). Las franjas fuera de parcela se pegan al trozo vecino.
  2. LiDAR (MDSn de edificación del PNOA, 2,5 m, ya normalizado sobre el terreno) en una malla de 0,5 m girada a la
     dirección dominante del trozo (así los cortes salen ortogonales a las fachadas):
     · vacío = sin edificación (< 2,5 m) en zonas de ≥ VOID_MIN m² y ≥ 2,5 m de ancho → patio, jardín o solar;
     · cuerpos = zonas de altura parecida (mediana filtrada a 2,5 m); se funden las de < MIN_BODY m² y las
       vecinas que difieren < MERGE_DH m (para no partir un tejado a dos aguas en dos cuerpos).
     Plantas de cada cuerpo: las del IGN si la altura LiDAR del cuerpo es coherente con ellas (≥ 2,2 m/planta,
     el mismo criterio que lidar.py); si es claramente más bajo, (h − 1) / 2,7 redondeado, entre 1 y las del IGN.
  3. Se aplica solo si cambia algo de verdad (≥ 2 cuerpos o parcelas, vacío ≥ max(VOID_MIN, 10 %) o plantas
     distintas); si no, el edificio queda intacto (mismo id, misma geometría).
  4. Trozos sin LiDAR de edificación (< 15 % cubierto) NO se borran salvo que la huella entera esté partida:
     el vuelo LiDAR es anterior a la ortofoto y a parte de lo construido; se listan para revisión.

Industrial / dotacional (naves, colegios): solo corte por parcelas, sin cuerpos por altura ni plantas del LiDAR.
Edificios LIDAR… (volúmenes provisionales) y de Catastro: no se tocan.

Salidas: town.json (solo `buildings`), public/data/split_map.json {idAntiguo: [ids resultantes]} (ids que
desaparecen → []), y, en modo independiente, entradas nuevas de heights.json / roofs.json (mismo cálculo que
lidar.py y classify_roofs.py) para los ids tocados, sin tocar las demás.

Uso: python3 tools/split_blocks.py [--dry] [--report fichero.json]
     (PS_RAW=data/raw_muni por defecto; idempotente: los edificios ya partidos llevan `sp` y se saltan)
Desde build_town.py: split(town) antes de escribir town.json (después de fix_roadway: calzada sin cambios)."""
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

# ---------------------------------------------------------------- proceso principal
def protected_ids():
    ids = set()
    for fn in glob.glob(os.path.join(ROOT, 'src', '*.js')):
        ids |= set(re.findall(r'\b((?:OV|LIDAR)\d{5,6})\b', open(fn, encoding='utf-8').read()))
    return ids

def survey_ids():
    """Ids con ficha del censo (conf ≥ 2) en public/data/survey/*.json (solo lectura)."""
    ids = set()
    for fn in glob.glob(os.path.join(D, 'survey', '*.json')):
        try: J = json.load(open(fn, encoding='utf-8'))
        except Exception: continue
        for k, v in (J.get('buildings') or {}).items():
            if isinstance(v, dict) and (v.get('conf') or 1) >= 2: ids.add(k)
    return ids

def load_muni():
    for fn in (os.path.join(D, 'muni.json'), os.path.join(RAW, 'muni_local.json')):
        if os.path.exists(fn): return Polygon(json.load(open(fn))['p']).buffer(0)
    return None

def to_rings(q, cw):
    q = orient(q, -1.0 if cw else 1.0)
    rr = lambda c: [[round(x, 2), round(z, 2)] for x, z in list(c.coords)[:-1]]
    return rr(q.exterior), [rr(h) for h in q.interiors if len(h.coords) >= 4]

def split(town, report=None, log=print):
    E = Lidar(town['meta']['origin'])
    muni = load_muni()
    prot = protected_ids()
    fichas = survey_ids()
    cad = [p for p in town['parcels'] if not p.get('syn') and not str(p['id']).startswith('SYN') and len(p['p']) >= 3]
    pg = []
    for p in cad:
        g = Polygon(p['p'], p.get('h', [])).buffer(0)
        pg.append(g)
    ptree = STRtree(pg)
    out_b, smap, rep = [], {}, {'blocks': [], 'review': [], 'kept': 0}
    stats = dict(estudiados=0, partidos=0, cuerpos=0, parcelas=0, vaciado=0, solar=0, plantas=0, intactos=0)
    A0 = A1 = 0.0
    for b in town['buildings']:
        if not b['id'].startswith('OV') or b.get('sp') or b['id'] in prot or len(b['parts']) != 1:
            out_b.append(b); continue
        part = b['parts'][0]
        try: P = Polygon(part['p'], part.get('h', [])).buffer(0)
        except Exception: out_b.append(b); continue
        if P.is_empty or P.area < MIN_AREA or part['f'] <= 0 or (muni is not None and not muni.contains(P.representative_point())):
            out_b.append(b); continue
        stats['estudiados'] += 1
        f0 = part['f']; dot = b.get('use') in ('industrial', 'publicServices', 'agriculture')
        nave = dot or (f0 == 1 and P.area > 1000)     # naves, colegios, supermercados: sin cuerpos por altura ni patios (lucernarios)
        cw = ring_area(part['p']) < 0
        # 1. parcelas con trozo real dentro de la huella
        pieces = []
        for k in ptree.query(P):
            q = pg[k]
            if not q.intersects(P): continue
            g = q.intersection(P)
            for gg in polys(g):
                if gg.area >= MIN_BODY and not gg.buffer(-SLIVER).is_empty:
                    pieces.append([gg, cad[k]['id'], q.area])
        if b['id'] in fichas: pieces = []          # el censo lo vio como UN edificio: no se corta por linderos
        if len(pieces) >= 2:
            rest = P.difference(unary_union([p[0] for p in pieces]))
            for r in polys(rest):
                if r.area < 1: continue
                best = max(range(len(pieces)), key=lambda i: pieces[i][0].buffer(0.3).intersection(r).area)
                if pieces[best][0].buffer(0.3).intersection(r).area > 0:
                    pieces[best][0] = pieces[best][0].union(r).buffer(0)
            pieces = [p for p in pieces if p[0].area >= MIN_BODY]
        if len(pieces) < 2:
            pieces = [[P, pieces[0][1] if pieces else None, 0]]
        # 2. cuerpos por LiDAR
        res = []; tot_void = 0.0; low = []
        for g, pid, _ in pieces:
            bl, va, cov = bodies(g, E, f0, by_height=not nave, voids=not nave)
            if nave: bl = [(q, f0, h) for q, _, h in bl] if bl else []
            if cov < 0.15:
                low.append((pid, round(g.area), round(cov, 2)))
                if len(pieces) == 1 or nave:
                    # huella entera sin LiDAR de edificación: puede ser posterior al vuelo → se conserva tal cual
                    bl = [(q, f0, 0.0) for q in polys(g)]; va = 0.0
                else:
                    # parcela vacía dentro de una huella que el LiDAR sí ve edificada: solar o patio → fuera (revisión)
                    rep['review'].append({'id': b['id'], 'parcela': pid, 'motivo': 'parcela sin LiDAR de edificación quitada', 'A': round(g.area), 'c': [round(g.centroid.x, 1), round(g.centroid.y, 1)]})
                    bl = []; va = g.area
            res.append((pid, g, bl)); tot_void += va
        nb = sum(len(r[2]) for r in res)
        newA = sum(q.area for r in res for q, _, _ in r[2])
        fchg = any(f != f0 for r in res for _, f, _ in r[2])
        removed = P.area - newA
        if not (len([r for r in res if r[2]]) >= 2 or nb >= 2 or removed >= max(VOID_MIN, 0.10 * P.area) or fchg):
            stats['intactos'] += 1; out_b.append(b); continue
        if low and len(pieces) == 1:
            rep['review'].append({'id': b['id'], 'motivo': 'sin LiDAR de edificación (¿posterior al vuelo?)', 'c': [round(P.centroid.x, 1), round(P.centroid.y, 1)]})
        # 3. edificios nuevos: uno por parcela; el mayor conserva el id
        res = [r for r in res if r[2]]
        res.sort(key=lambda r: -sum(q.area for q, _, _ in r[2]))
        ids = []
        gmin, gmax = b.get('g0', 0), b.get('g1', 0)
        for k, (pid, g, bl) in enumerate(res):
            nid = b['id'] if k == 0 else f"{b['id']}_{k + 1}"
            parts = []
            for q, f, h in sorted(bl, key=lambda t: -t[0].area):
                ext, holes = to_rings(q, cw)
                if len(ext) < 3: continue
                pt = {'f': int(f), 'p': ext}
                if holes: pt['h'] = holes
                parts.append(pt)
            if not parts: continue
            nbld = {k2: v for k2, v in b.items() if k2 not in ('parts', 'id')}
            nbld['id'] = nid; nbld['parts'] = parts; nbld['sp'] = 1
            if nid != b['id']: nbld['split'] = b['id']
            out_b.append(nbld); ids.append(nid)
            stats['cuerpos'] += len(parts)
        if not ids: stats['solar'] += 1
        smap[b['id']] = ids
        stats['partidos'] += 1; stats['parcelas'] += len(res) > 1; stats['vaciado'] += removed >= max(VOID_MIN, 0.10 * P.area); stats['plantas'] += fchg
        A0 += P.area; A1 += newA
        rep['blocks'].append({'id': b['id'], 'c': [round(P.centroid.x, 1), round(P.centroid.y, 1)], 'A': round(P.area), 'A1': round(newA),
                              'f0': f0, 'parcelas': len(res), 'cuerpos': nb, 'f': sorted({f for r in res for _, f, _ in r[2]}), 'ids': ids,
                              'sinLidar': low})
    town['buildings'] = out_b
    log(f"split_blocks: OV estudiados {stats['estudiados']}, intactos {stats['intactos']}, partidos/reformados {stats['partidos']} "
        f"(por parcelas {stats['parcelas']}, con patio/solar abierto {stats['vaciado']}, con plantas corregidas {stats['plantas']}); "
        f"cuerpos resultantes {stats['cuerpos']}; superficie de esas huellas {A0:.0f} → {A1:.0f} m²")
    if report is not None: report.update(rep, stats=stats, A0=A0, A1=A1)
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
    n0 = len(town['buildings'])
    report = {}
    smap = split(town, report)
    print(f'edificios {n0} → {len(town["buildings"])}')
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
        for i in gone: J.pop(i, None)
        J.update(fn(town, touched))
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
