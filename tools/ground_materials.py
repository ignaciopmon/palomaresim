#!/usr/bin/env python3
"""Materiales procedurales del suelo (nada de foto): una tira de capas de 512 × 512 px, todas
repetibles sin costura, con su color (gmat_albedo.jpg) y su relieve (gmat_normal.jpg: R,G = normal
X,Z en el plano del suelo, B = cavidad 0..1 para rugosidad/oclusión).
El orden de las capas es el de las clases de tools/ground_classes.py (y de src/ground-mat.js).
Coordenadas: columna → x (este), fila → z (sur)."""
import os, json
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', os.environ.get('PS_OUT', 'public/data'))
S = 512
# capa: (nombre, metros que cubre la textura)
LAYERS = [('tierra', 3.0), ('asfalto', 2.0), ('adoquin', 2.0), ('acera', 1.6), ('losas', 2.4), ('albero', 3.0),
          ('cesped', 1.2), ('jardin', 2.0), ('cultivo', 4.2), ('olivar', 3.0), ('camino', 3.0), ('pista', 2.0),
          ('piscina', 1.0), ('patio', 2.0), ('matorral', 2.0), ('bordillo', 1.0)]

yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)

def rng(seed): return np.random.default_rng(seed)

def fnoise(seed, beta=2.0, lo=1.0, hi=None):
    """Ruido periódico con espectro 1/f^beta entre las frecuencias lo..hi (ciclos por textura), [0,1]."""
    r = rng(seed); w = r.standard_normal((S, S))
    f = np.fft.fftfreq(S) * S; fx, fy = np.meshgrid(f, f); fr = np.hypot(fx, fy); fr[0, 0] = 1
    amp = fr ** (-beta / 2); amp[fr < lo] = 0
    if hi: amp *= np.exp(-(fr / hi) ** 2)
    v = np.real(np.fft.ifft2(np.fft.fft2(w) * amp))
    v = (v - v.mean()) / (v.std() + 1e-9)
    return np.clip(0.5 + v / 6, 0, 1).astype(np.float32)

def worley(seed, n, jitter=1.0, k=2):
    """Voronoi periódico: distancias (px) al 1.º y 2.º punto y el índice del más cercano."""
    r = rng(seed); g = int(np.ceil(np.sqrt(n)))
    pts = (np.stack(np.meshgrid(np.arange(g), np.arange(g)), -1).reshape(-1, 2) + 0.5 + (r.random((g * g, 2)) - 0.5) * jitter) / g * S
    pts = pts % S
    big = np.concatenate([pts + [dx * S, dy * S] for dx in (-1, 0, 1) for dy in (-1, 0, 1)])
    d, i = cKDTree(big).query(np.stack([xx.ravel(), yy.ravel()], -1), k=k)
    return d[:, 0].reshape(S, S), d[:, 1].reshape(S, S), (i[:, 0] % len(pts)).reshape(S, S), len(pts)

def blur(a, s): return ndi.gaussian_filter(a, s, mode='wrap')

def strokes(seed, n, length, width, angle_jit, base_angle=0.0, droop=0.0):
    """Briznas: trazos cortos (altura y color por trazo), periódicos."""
    r = rng(seed); h = np.zeros((S, S), np.float32); col = np.zeros((S, S), np.float32); idx = np.zeros((S, S), np.float32)
    for k in range(n):
        x0, y0 = r.random(2) * S; a = base_angle + (r.random() - 0.5) * angle_jit; L = length * (0.5 + r.random())
        t = np.linspace(0, 1, max(3, int(L)))
        px = (x0 + np.cos(a) * L * t) % S; py = (y0 + np.sin(a) * L * t + droop * t * t * L) % S
        hv = 0.4 + 0.6 * r.random(); cv = r.random()
        ix = px.astype(int); iy = py.astype(int)
        for wx in range(int(width)):
            h[iy, (ix + wx) % S] = np.maximum(h[iy, (ix + wx) % S], hv * (0.3 + 0.7 * t))
            col[iy, (ix + wx) % S] = cv; idx[iy, (ix + wx) % S] = 1
    return h, col, idx

def rgb(c): return np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255

def lerp3(a, b, t): return a[None, None, :] * (1 - t[..., None]) + b[None, None, :] * t[..., None]

def rounded_box(u, v, hu, hv, rad):
    """Distancia con signo a una caja redondeada centrada (u,v en unidades de px)."""
    qx = np.abs(u) - hu + rad; qy = np.abs(v) - hv + rad
    return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - rad

def bond_grid(cw, ch, offset):
    """Celdas de un aparejo (en px): coordenadas locales centradas e índice de pieza. offset = desfase por hilada (px)."""
    row = np.floor(yy / ch); xo = xx + (row % 2) * offset
    col = np.floor(xo / cw)
    u = xo - (col + 0.5) * cw; v = yy - (row + 0.5) * ch
    return u, v, (row * 977 + col * 131) % 10007

def piece_rand(ids, seed):
    r = rng(seed); lut = r.random(10007).astype(np.float32); return lut[ids.astype(np.int64) % 10007]

# ------------------------------------------------------------------ capas
def m_tierra():
    base = fnoise(1, 2.2, 1); fine = fnoise(2, 1.0, 8)
    d1, d2, i, n = worley(3, 900, 1.0)
    peb = np.clip(1 - d1 / 3.2, 0, 1) * (piece_rand(i, 4) > 0.55)
    crack = np.clip(1 - (d2 - d1) / 1.0, 0, 1) * np.clip((fnoise(5, 2, 1) - 0.68) * 6, 0, 1)   # grietas finas y solo a rodales
    h = 0.6 * base + 0.25 * fine + 0.5 * peb - 0.15 * crack
    c = lerp3(rgb('#8f7558'), rgb('#b39572'), np.clip(base * 1.2 - 0.1 + 0.3 * (fine - 0.5), 0, 1))
    c = c * (1 - 0.14 * crack[..., None]) + peb[..., None] * (rgb('#c8bba5') - c) * 0.6
    return c, h * 0.004, 0.25 * crack

def m_asfalto():
    fine = fnoise(11, 0.6, 30); mid = fnoise(12, 2, 2); micro = fnoise(15, 0.0, 120)
    d1, d2, i, n = worley(13, 16000, 1.0)                 # árido de 4–8 mm, casi enrasado
    pr = piece_rand(i, 14)
    stone = np.clip(1 - d1 / 2.0, 0, 1) ** 0.8
    tone = np.where(pr > 0.88, 0.16, np.where(pr > 0.5, 0.05, -0.06))
    h = 0.5 * stone * (0.5 + pr) + 0.25 * fine + 0.15 * micro
    # asfalto viejo de Palomares (Street View): gris claro cálido, casi beige, el árido claro a la vista
    lum = 0.37 + 0.035 * (mid - 0.5) + stone * tone + 0.04 * (fine - 0.5) + 0.03 * (micro - 0.5)
    c = np.stack([lum * 1.03, lum * 1.0, lum * 0.95], -1)
    cav = np.clip(0.6 - stone, 0, 1) * 0.6
    return c, h * 0.0012, cav

def m_adoquin():
    cw = ch = S / 16; u, v, ids = bond_grid(cw, ch, cw / 2)
    pr = piece_rand(ids, 21); pr2 = piece_rand(ids, 22)
    # cada adoquín: caja algo irregular con canto redondeado, cara convexa y desgastada
    sd = rounded_box(u + (pr - 0.5) * 2, v + (pr2 - 0.5) * 2, cw / 2 - 2.2 - pr * 0.8, ch / 2 - 2.2 - pr2 * 0.8, 5)
    inside = np.clip(-sd / 3.5, 0, 1)
    dome = 1 - ((u / (cw / 2)) ** 2 + (v / (ch / 2)) ** 2) * 0.35
    gran = fnoise(23, 0.3, 60); spot = fnoise(24, 1.2, 16)
    h = inside ** 0.6 * (0.7 + 0.3 * dome) + 0.08 * gran * inside
    lum = 0.40 + 0.10 * (pr - 0.5) + 0.12 * (gran - 0.5) + 0.05 * (spot - 0.5)
    joint = 1 - inside
    c = np.stack([lum, lum * 0.99, lum * 0.97], -1)
    jc = rgb('#3d3a35') * (0.8 + 0.4 * fnoise(25, 1, 8))[..., None]
    c = c * (1 - joint[..., None]) + jc * joint[..., None]
    c *= (0.9 + 0.1 * dome)[..., None]
    return c, h * 0.012, joint * 0.8

def m_acera():
    tw = S / 8; u, v, ids = bond_grid(tw, tw, 0)
    pr = piece_rand(ids, 31)
    sd = rounded_box(u, v, tw / 2 - 1.0, tw / 2 - 1.0, 1.5)
    tile = np.clip(-sd / 1.2, 0, 1)
    # 4 × 4 «pastillas» en relieve (baldosa hidráulica de tacos)
    pu = (np.mod(u + tw / 2, tw / 4) - tw / 8); pv = (np.mod(v + tw / 2, tw / 4) - tw / 8)
    bump = np.clip(-rounded_box(pu, pv, tw / 8 - 2.2, tw / 8 - 2.2, 2.0) / 1.5, 0, 1)
    grit = fnoise(32, 0.4, 80); stain = fnoise(33, 2.2, 2)
    h = tile * (0.55 + 0.45 * bump) + 0.05 * grit
    lum = 0.58 + 0.035 * (pr - 0.5) + 0.05 * (grit - 0.5) - 0.06 * np.clip(stain - 0.55, 0, 1) * 3
    lum = lum * (0.93 + 0.07 * bump)
    c = np.stack([lum * 1.0, lum * 0.985, lum * 0.95], -1)
    j = 1 - tile
    c = c * (1 - 0.45 * j[..., None])
    return c, h * 0.004, j * 0.7

def m_losas():
    cw, ch = S / 4, S / 6; u, v, ids = bond_grid(cw, ch, cw / 2)
    pr = piece_rand(ids, 41); pr2 = piece_rand(ids, 42)
    sd = rounded_box(u, v, cw / 2 - 1.2, ch / 2 - 1.2, 1.5)
    slab = np.clip(-sd / 1.4, 0, 1)
    vein = fnoise(43, 1.6, 3); grit = fnoise(44, 0.3, 90)
    h = slab * (1 + 0.04 * (pr - 0.5) * (u / cw)) + 0.03 * grit
    lum = 0.62 + 0.06 * (pr - 0.5) + 0.04 * (vein - 0.5) + 0.04 * (grit - 0.5)
    warm = 0.5 + 0.5 * (pr2 - 0.5)
    c = np.stack([lum * (1.0 + 0.03 * warm), lum * 0.97, lum * (0.90 - 0.03 * warm)], -1)
    j = 1 - slab
    c = c * (1 - 0.5 * j[..., None])
    return c, h * 0.004, j * 0.8

def m_albero():
    base = fnoise(51, 2.0, 1); fine = fnoise(52, 0.5, 40); mid = fnoise(53, 1.5, 6)
    d1, d2, i, n = worley(54, 2500, 1.0)
    grain = np.clip(1 - d1 / 1.8, 0, 1) * (piece_rand(i, 55) > 0.7)
    h = 0.4 * base + 0.3 * mid + 0.25 * fine + 0.3 * grain
    c = lerp3(rgb('#b98d4f'), rgb('#d7b06c'), np.clip(0.5 + (base - 0.5) * 1.3 + (fine - 0.5) * 0.5, 0, 1))
    c = c * (1 + 0.12 * grain[..., None])
    return c, h * 0.002, 0.15 * (1 - mid)

def grass_like(seed, n, length, dry, soil_col, cols, soil_amt, lscale=1.0):
    hb, cb, ib = strokes(seed, n, length, 2, 1.2, -np.pi / 2, 0.0)
    hb2, cb2, ib2 = strokes(seed + 1, n // 2, length * 0.7, 1, 2.5, 0, 0.0)
    h = np.maximum(hb, hb2 * 0.8); cv = np.where(hb >= hb2 * 0.8, cb, cb2); idx = np.maximum(ib, ib2)
    patch = fnoise(seed + 2, 2.0, 1); soil = (fnoise(seed + 3, 1.8, 2) < soil_amt).astype(np.float32)
    soil = blur(soil, 1.2)
    c = lerp3(cols[0], cols[1], np.clip(cv * 0.8 + (patch - 0.5), 0, 1))
    c = c * (0.55 + 0.45 * h[..., None]) * lscale
    dryc = lerp3(cols[1], cols[2], np.clip(fnoise(seed + 4, 2, 1) * 1.5 - 0.4, 0, 1))
    c = c * (1 - dry) + dryc * (0.55 + 0.45 * h[..., None]) * dry
    sc = soil_col[None, None, :] * (0.85 + 0.3 * fnoise(seed + 5, 0.8, 20))[..., None]
    gap = np.clip(1 - idx * 0.9, 0, 1) * 0.6 + soil * 0.8
    gap = np.clip(gap, 0, 1)
    c = c * (1 - gap[..., None]) + sc * gap[..., None]
    return c, (h * (1 - gap) + 0.1 * patch) * 0.006, (1 - h) * 0.5

def m_cesped():
    return grass_like(61, 9000, 10, 0.15, rgb('#6b5a40'), [rgb('#3f6a24'), rgb('#7d9a3a'), rgb('#a89a55')], 0.08)
def m_jardin():
    c, h, cav = grass_like(71, 5000, 12, 0.3, rgb('#6a5843'), [rgb('#3b5f22'), rgb('#6e8a36'), rgb('#9c8a52')], 0.3)
    d1, d2, i, n = worley(72, 400, 1.0)               # hojas caídas
    leaf = (np.clip(1 - d1 / 4, 0, 1) > 0.3) * (piece_rand(i, 73) > 0.6)
    c = np.where(leaf[..., None], rgb('#7b5f33')[None, None] * (0.8 + 0.4 * piece_rand(i, 74))[..., None], c)
    return c, h, cav
def m_matorral():
    return grass_like(81, 3500, 18, 0.85, rgb('#9a8262'), [rgb('#6d7038'), rgb('#a8964f'), rgb('#c2ab6e')], 0.45, 1.05)

def m_cultivo():
    per = S / 6                                       # surcos cada 0,7 m (a lo largo de x)
    ph = yy / per * 2 * np.pi + 0.6 * (fnoise(91, 2.5, 1) - 0.5) * 2
    furrow = 0.5 + 0.5 * np.sin(ph)
    clod = fnoise(92, 1.2, 12); base = fnoise(93, 2, 1)
    hs, cs, ids = strokes(94, 3000, 7, 1, 0.8, 0.0, 0.0)            # rastrojo
    h = 0.45 * furrow + 0.35 * clod + 0.3 * hs
    c = lerp3(rgb('#8a6c4c'), rgb('#b0906a'), np.clip(0.4 + 0.22 * furrow + 0.4 * (clod - 0.5) + 0.3 * (base - 0.5), 0, 1))
    c = np.where((hs > 0.05)[..., None], lerp3(rgb('#b49a5e'), rgb('#d6c38a'), cs), c)
    return c, h * 0.02, (1 - furrow) * 0.5

def m_olivar():
    c, h, cav = m_tierra()
    hb, cb, ib = strokes(101, 1600, 14, 1, 2.0, -np.pi / 2)
    tuft = blur((fnoise(102, 2.0, 2) > 0.62).astype(np.float32), 2)
    g = (hb > 0) * tuft
    c = np.where((g > 0.2)[..., None], lerp3(rgb('#8a8545'), rgb('#c4b070'), cb), c * 1.03)
    return c, h + g * 0.004, cav

def m_camino():
    base = fnoise(111, 2.2, 1); fine = fnoise(112, 0.7, 30)
    d1, d2, i, n = worley(113, 3000, 1.0)
    pr = piece_rand(i, 114)
    stone = np.clip(1 - d1 / (1.5 + 2.5 * pr), 0, 1) * (pr > 0.35)
    h = 0.3 * base + 0.2 * fine + 0.9 * stone ** 0.6
    c = lerp3(rgb('#9a8064'), rgb('#bba486'), np.clip(base * 1.2 - 0.1, 0, 1))
    sc = lerp3(rgb('#8c8780'), rgb('#d5cec2'), piece_rand(i, 115))
    c = c * (1 - stone[..., None]) + sc * stone[..., None]
    c *= (0.9 + 0.2 * fine)[..., None]
    return c, h * 0.004, np.clip(0.5 - stone, 0, 1) * 0.5

def m_pista():
    fine = fnoise(121, 0.2, 120); mid = fnoise(122, 2, 3)
    lum = 0.5 + 0.03 * (fine - 0.5) + 0.03 * (mid - 0.5)
    return np.stack([lum] * 3, -1), (0.5 * fine) * 0.0006, np.zeros((S, S), np.float32) + 0.1

def m_piscina():
    tw = S / 40; u, v, ids = bond_grid(tw, tw, 0)
    pr = piece_rand(ids, 131)
    sd = rounded_box(u, v, tw / 2 - 0.9, tw / 2 - 0.9, 1)
    t = np.clip(-sd / 0.8, 0, 1)
    c = lerp3(rgb('#5fb8d0'), rgb('#9ad8e6'), pr * 0.6 + 0.2)
    c = c * t[..., None] + rgb('#dfe8e8')[None, None] * (1 - t[..., None])
    return c, t * 0.001, (1 - t) * 0.3

def m_patio():
    pw = S / 2; u, v, ids = bond_grid(pw, pw, 0)
    pr = piece_rand(ids, 141)
    sd = rounded_box(u, v, pw / 2 - 1.0, pw / 2 - 1.0, 0.5)
    joint = 1 - np.clip(-sd / 1.0, 0, 1)
    d1, d2, i, n = worley(142, 14000, 1.0)                # terrazo: chinas de mármol
    chip = (np.clip(1 - d1 / 1.6, 0, 1) > 0.2) * (piece_rand(i, 143) > 0.4)
    cc = piece_rand(i, 144)
    mid = fnoise(145, 2.2, 2); fine = fnoise(146, 0.4, 80)
    lum = 0.64 + 0.04 * (pr - 0.5) + 0.05 * (mid - 0.5) + 0.03 * (fine - 0.5)
    c = np.stack([lum * 1.0, lum * 0.98, lum * 0.95], -1)
    c = np.where(chip[..., None], lerp3(rgb('#7d776e'), rgb('#e6e1d8'), cc) * 0.9 + c * 0.1, c)
    c = c * (1 - 0.4 * joint[..., None])
    return c, (1 - joint) * 0.002 + fine * 0.0003, joint * 0.7

def m_bordillo():
    d1, d2, i, n = worley(151, 40000, 1.0)                # granito gris de grano fino
    pr = piece_rand(i, 152)
    crystal = np.where(pr > 0.9, 0.36, np.where(pr > 0.6, 0.6, np.where(pr > 0.2, 0.54, 0.49)))
    crystal = blur(crystal, 0.6)
    fine = fnoise(153, 0.3, 100); mid = fnoise(154, 2, 2); dirt = fnoise(155, 1.8, 2)
    lum = crystal * (0.94 + 0.06 * fine) + 0.05 * (mid - 0.5) - 0.06 * np.clip(dirt - 0.55, 0, 1) * 2
    c = np.stack([lum, lum * 0.99, lum * 0.97], -1)
    return c, (fine * 0.3 + mid * 0.7) * 0.0008, np.zeros((S, S), np.float32) + 0.05

FUN = dict(tierra=m_tierra, asfalto=m_asfalto, adoquin=m_adoquin, acera=m_acera, losas=m_losas, albero=m_albero,
           cesped=m_cesped, jardin=m_jardin, cultivo=m_cultivo, olivar=m_olivar, camino=m_camino, pista=m_pista,
           piscina=m_piscina, patio=m_patio, matorral=m_matorral, bordillo=m_bordillo)

def normal_map(h, meters):
    px = meters / S
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * px); gz = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * px)
    l = np.sqrt(gx * gx + gz * gz + 1)
    return -gx / l, -gz / l

def main():
    alb, nrm, means = [], [], []
    for name, m in LAYERS:
        c, h, cav = FUN[name]()
        c = np.clip(c, 0, 1)
        nx, nz = normal_map(h.astype(np.float64), m)
        alb.append((np.clip(c, 0, 1) ** (1 / 1.0) * 255 + 0.5).astype(np.uint8))
        nrm.append(np.stack([(nx * 0.5 + 0.5) * 255 + 0.5, (nz * 0.5 + 0.5) * 255 + 0.5, np.clip(cav, 0, 1) * 255 + 0.5], -1).astype(np.uint8))
        means.append([round(float(v), 3) for v in c.reshape(-1, 3).mean(0)])
        print(f'{name:9s} {m:4.1f} m  albedo medio {means[-1]}  pendiente máx {float(np.max(np.hypot(nx, nz))):.2f}')
    json.dump({'size': S, 'layers': [{'name': n, 'm': m, 'mean': mu} for (n, m), mu in zip(LAYERS, means)]}, open(os.path.join(D, 'gmat.json'), 'w'))
    Image.fromarray(np.concatenate(alb, 0)).save(os.path.join(D, 'gmat_albedo.jpg'), quality=90, optimize=True)
    Image.fromarray(np.concatenate(nrm, 0)).save(os.path.join(D, 'gmat_normal.jpg'), quality=92, optimize=True)

if __name__ == '__main__':
    main()
