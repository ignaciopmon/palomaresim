// Cubiertas procedurales: tejados de teja árabe (a dos y cuatro aguas, a un agua, combinados en L/T) y
// azoteas (solería, impermeabilización, chapa) con sus petos, albardillas y los trastos de azotea.
//
// Todo se escribe en búferes planos por tesela (buildings.js los fusiona en una malla por material) y los
// elementos repetidos (castilletes, depósitos, aires, antenas, tendederos, chimeneas, placas) se
// devuelven como listas de instancias. Las decisiones son deterministas: dependen del id de Catastro
// (manzana = 5 primeros caracteres → misma promoción, mismo estilo) y del color real de la cubierta en la
// ortofoto (roofs.json), que solo se usa para teñir.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInPoly } from './collide.js';

// ---------------------------------------------------------------- utilidades
export function area(p) { let a = 0; for (let i = 0, n = p.length; i < n; i++) { const q = p[(i + 1) % n]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }
export function hashStr(s, k = 0) { let h = 2166136261 ^ k; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return (h ^ (h >>> 15)) >>> 0; }
export const h01 = (s, k) => hashStr(s, k) / 4294967296;
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// rectángulo orientado de área mínima: {c:[x,z], u:[x,z] (eje largo), v:[x,z], hu, hv, A}
export function obb(p) {
  let best = null;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    if (l < 0.5) continue;
    const ux = dx / l, uz = dz / l; let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const q of p) { const U = q[0] * ux + q[1] * uz, V = -q[0] * uz + q[1] * ux; if (U < u0) u0 = U; if (U > u1) u1 = U; if (V < v0) v0 = V; if (V > v1) v1 = V; }
    const A = (u1 - u0) * (v1 - v0);
    if (!best || A < best.A) best = { A, ux, uz, u0, u1, v0, v1 };
  }
  if (!best) return null;
  const { ux, uz, u0, u1, v0, v1 } = best; let hu = (u1 - u0) / 2, hv = (v1 - v0) / 2; const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const c = [cu * ux - cv * uz, cu * uz + cv * ux]; let u = [ux, uz], v = [-uz, ux];
  if (hv > hu) { [u, v] = [v, [-u[0], -u[1]]]; [hu, hv] = [hv, hu]; }
  return { c, u, v, hu, hv, A: best.A };
}
// roofs.json: código = tipo + 2 × color RGB555 de la ortofoto (0/1 a secas en los datos antiguos)
export function decodeRoof(v) {
  if (!v) return { kind: 0, col: null };
  const c = v >> 1;
  return { kind: v & 1, col: c ? [((c >> 10) & 31) * 8 + 4, ((c >> 5) & 31) * 8 + 4, (c & 31) * 8 + 4] : null };
}
// recorte de un polígono por el semiplano a·x + b·z + c ≥ 0 (Sutherland–Hodgman)
function clip(poly, a, b, c) {
  const out = [], n = poly.length;
  for (let i = 0; i < n; i++) {
    const P = poly[i], Q = poly[(i + 1) % n], dp = a * P[0] + b * P[1] + c, dq = a * Q[0] + b * Q[1] + c;
    if (dp >= 0) out.push(P);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) { const t = dp / (dp - dq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
  }
  return out;
}
// quita vértices repetidos y casi alineados (y deja el anillo en sentido antihorario)
function cleanRing(p, eps = 0.05) {
  let r = p.slice(); if (area(r) < 0) r.reverse();
  for (let pass = 0; pass < 3; pass++) {
    const o = [];
    for (let i = 0; i < r.length; i++) {
      const a = o.length ? o[o.length - 1] : r[r.length - 1], b = r[i], c = r[(i + 1) % r.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.02) continue;
      const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      if (Math.abs(cr / l) < eps) continue;       // b casi en la recta a–c
      o.push(b);
    }
    if (o.length < 3 || o.length === r.length) { if (o.length >= 3) r = o; break; }
    r = o;
  }
  return r;
}
function isConvex(r) { for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n], c = r[(i + 2) % n]; if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-4) return false; } return true; }
// desplaza cada arista de un anillo antihorario hacia fuera off[i] m (inglete, limitado)
function offsetRing(r, off) {
  const n = r.length, N = [];
  for (let i = 0; i < n; i++) { const a = r[i], b = r[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; N.push([dz / l, -dx / l]); }
  const out = [];
  for (let i = 0; i < n; i++) {
    const j = (i + n - 1) % n, n1 = N[j], n2 = N[i], o1 = off[j], o2 = off[i];
    // intersección de las rectas desplazadas: p = v + x, con x·n1 = o1 y x·n2 = o2
    const det = n1[0] * n2[1] - n1[1] * n2[0];
    let x, z;
    if (Math.abs(det) < 0.15) { const o = Math.max(o1, o2); x = (n1[0] + n2[0]) / 2 * o; z = (n1[1] + n2[1]) / 2 * o; }
    else { x = (o1 * n2[1] - o2 * n1[1]) / det; z = (n1[0] * o2 - n2[0] * o1) / det; const m = Math.hypot(x, z), lim = 2.5 * Math.max(o1, o2, 0.01); if (m > lim) { x *= lim / m; z *= lim / m; } }
    out.push([r[i][0] + x, r[i][1] + z]);
  }
  return out;
}
function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
const inConvex = (E, x, z) => { for (let i = 0, n = E.length; i < n; i++) { const a = E[i], b = E[(i + 1) % n]; if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-6) return false; } return true; };
const segDist = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9; let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); };

// ---------------------------------------------------------------- texturas procedurales (perezosas)
// ruido de valor periódico (para que las texturas repitan sin costura)
function pnoise(seed, period) {
  const R = mulberry(seed), g = new Float32Array(period * period); for (let i = 0; i < g.length; i++) g[i] = R();
  return (x, y) => { // x, y en celdas
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const P = period, a = ((xi % P) + P) % P, b = ((yi % P) + P) % P, a1 = (a + 1) % P, b1 = (b + 1) % P;
    const v00 = g[b * P + a], v10 = g[b * P + a1], v01 = g[b1 * P + a], v11 = g[b1 * P + a1];
    return (v00 * (1 - sx) + v10 * sx) * (1 - sy) + (v01 * (1 - sx) + v11 * sx) * sy;
  };
}
// fn(x, y) → escribe en rgb[0..2] y devuelve la altura (para el mapa de normales)
function makeTex(S, fn, strength, opt = {}) {
  const A = new Uint8ClampedArray(S * S * 4), H = new Float32Array(S * S), rgb = [0, 0, 0];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const h = fn(x, y, rgb), k = y * S + x; H[k] = h;
    A[k * 4] = rgb[0]; A[k * 4 + 1] = rgb[1]; A[k * 4 + 2] = rgb[2]; A[k * 4 + 3] = 255;
  }
  const N = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const xl = (x + S - 1) % S, xr = (x + 1) % S, yu = (y + S - 1) % S, yd = (y + 1) % S;
    const nx = -(H[y * S + xr] - H[y * S + xl]) * strength, ny = (H[yd * S + x] - H[yu * S + x]) * strength, l = Math.hypot(nx, ny, 1), k = (y * S + x) * 4;
    N[k] = (nx / l * 0.5 + 0.5) * 255; N[k + 1] = (ny / l * 0.5 + 0.5) * 255; N[k + 2] = (1 / l * 0.5 + 0.5) * 255; N[k + 3] = 255;
  }
  const tex = (data, srgb) => {
    const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = opt.aniso ?? 8; t.flipY = false;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  };
  return { map: tex(A, true), normalMap: tex(N, false) };
}
// Teja árabe: 2 × 2 m por repetición. Columnas de cobijas (convexas, cubren las juntas) con los canales
// (cóncavos) asomando entre ellas, 5 hiladas con el escalón del solape. Fila 0 del lienzo = arriba (cumbrera).
function genTeja() {
  const S = 512, cols = 8, cw = S / cols, rows = 5, rh = S / rows, R = mulberry(17);
  const pal = [[188, 108, 70], [176, 98, 64], [198, 124, 82], [164, 102, 74], [206, 142, 100], [150, 86, 58], [184, 114, 78], [192, 132, 98], [168, 110, 84], [178, 120, 96]];
  const tile = []; for (let k = 0; k < rows; k++) { tile.push([]); for (let c = 0; c < cols; c++) { const p = pal[(R() * pal.length) | 0], q = pal[(R() * pal.length) | 0], f = 0.86 + R() * 0.24, f2 = 0.8 + R() * 0.2; tile[k].push({ cob: p.map(v => v * f), can: q.map(v => v * f2 * 0.9), jit: (R() - 0.5) * 5, lich: R() < 0.3 ? R() : 0, len: (R() - 0.5) * 0.05 }); } }
  const n1 = pnoise(5, 64), n2 = pnoise(9, 16);
  return makeTex(S, (x, y, o) => {
    const k = Math.floor(y / rh), c = Math.floor(x / cw), T = tile[k][c];
    const t = Math.min(1, Math.max(0, (y - k * rh) / rh + T.len)), xl = x - c * cw - cw / 2 + T.jit, ax = Math.abs(xl);
    const w = (0.29 + 0.07 * t) * cw;
    let h, base, sh;
    if (ax < w) { const pr = Math.sqrt(1 - (ax / w) ** 2); h = 0.55 + 0.42 * pr + 0.2 * t; base = T.cob; sh = 0.72 + 0.3 * pr; }
    else { const q = Math.min(1, (cw / 2 - Math.min(ax, cw / 2)) / (cw / 2 - w)); h = 0.06 + 0.26 * (1 - q) * (1 - q) + 0.1 * t; base = T.can; sh = 0.5 + 0.34 * (1 - q); }
    // sombra del solape de la hilada de encima y boca de la cobija
    const ao = t < 0.12 ? 0.5 + 0.5 * t / 0.12 : t > 0.95 && ax < w ? 0.85 : 1;
    const nz = 0.9 + 0.2 * n1(x / 8, y / 8) + (R() - 0.5) * 0.1, dirt = 0.82 + 0.18 * n2(x / 32, y / 32);
    let r = base[0] * sh * ao * nz * dirt, g = base[1] * sh * ao * nz * dirt, b = base[2] * sh * ao * nz * dirt;
    if (T.lich && ax < w) { const l = Math.max(0, n1(x / 5 + c * 7, y / 5 + k * 3) - 0.62) * 3 * T.lich; r += (196 - r) * l; g += (188 - g) * l; b += (150 - b) * l; }
    o[0] = r; o[1] = g; o[2] = b;
    return h * 10;
  }, 0.9);
}
// Solería de azotea (baldosín catalán 14 × 28 a matajunta, 2 × 2 m)
function genBaldosin() {
  const S = 512, px = S / 2, tw = 0.28 * px, th = 0.14 * px, R = mulberry(23), n1 = pnoise(3, 16), n2 = pnoise(31, 64);
  const tone = new Float32Array(4096); for (let i = 0; i < tone.length; i++) tone[i] = 0.84 + R() * 0.26 - (R() < 0.04 ? 0.2 : 0);
  return makeTex(S, (x, y, o) => {
    const row = Math.floor(y / th), off = (row & 1) * tw / 2, col = Math.floor((x + off) / tw), lx = (x + off) - col * tw, ly = y - row * th;
    const joint = lx < 1.6 || ly < 1.6, t = tone[(row * 37 + col * 11) & 4095], d = 0.78 + 0.3 * n1(x / 32, y / 32), sp = 0.92 + 0.12 * n2(x / 4, y / 4);
    if (joint) { o[0] = 182 * d; o[1] = 172 * d; o[2] = 158 * d; return 0; }
    o[0] = 190 * t * d * sp; o[1] = 128 * t * d * sp; o[2] = 104 * t * d * sp; return 1;
  }, 1.2);
}
// Impermeabilización (tela/pintura) clara con solapes cada metro y manchas (4 × 4 m)
function genMembrana() {
  const S = 512, px = S / 4, n1 = pnoise(41, 16), n2 = pnoise(43, 128), n3 = pnoise(47, 8);
  return makeTex(S, (x, y, o) => {
    const ly = y % px, seam = ly < 2.5 ? 1 : 0, d = 0.86 + 0.16 * n1(x / 32, y / 32) - Math.max(0, n3(x / 64, y / 64) - 0.6) * 0.5, g = 0.95 + 0.07 * n2(x / 4, y / 4);
    const v = 236 * d * g * (seam ? 0.92 : 1); o[0] = v; o[1] = v * 0.985; o[2] = v * 0.955; return seam ? 0.6 : (ly < 5 ? 0.3 : 0);
  }, 1.0);
}
// Hormigón / tela asfáltica gris con gravilla (4 × 4 m)
function genGris() {
  const S = 512, R = mulberry(53), n1 = pnoise(51, 16), n2 = pnoise(57, 8), px = S / 4;
  return makeTex(S, (x, y, o) => {
    const gr = R(), d = 0.8 + 0.25 * n1(x / 32, y / 32) - Math.max(0, n2(x / 64, y / 64) - 0.55) * 0.6, seam = (x % px) < 2 ? 0.85 : 1;
    const v = (150 + (gr - 0.5) * 60) * d * seam; o[0] = v; o[1] = v * 0.98; o[2] = v * 0.94; return gr * 0.6;
  }, 1.5);
}
// Chapa grecada de nave (2 × 2 m, nervios cada 25 cm a lo largo de la pendiente)
function genChapa() {
  const S = 512, px = S / 2, pitch = 0.25 * px, n1 = pnoise(61, 16), n2 = pnoise(67, 8);
  return makeTex(S, (x, y, o) => {
    const lx = x % pitch, q = lx / pitch; let h = q < 0.18 ? 1 : q < 0.3 ? 1 - (q - 0.18) / 0.12 : q < 0.9 ? 0 : (q - 0.9) / 0.1;
    h += (y % (px * 2) < 2 ? 0.2 : 0);
    const d = 0.86 + 0.16 * n1(x / 32, y / 32), rust = Math.max(0, n2(x / 32, y / 64) - 0.66) * 1.4, sh = 0.9 + 0.1 * h;
    o[0] = (186 * (1 - rust) + 150 * rust) * d * sh; o[1] = (190 * (1 - rust) + 112 * rust) * d * sh; o[2] = (190 * (1 - rust) + 86 * rust) * d * sh; return h * 6;
  }, 1.0);
}

let MATS = null;
export function roofMaterials() {
  if (MATS) return MATS;
  const std = (o) => new THREE.MeshStandardMaterial(Object.assign({ vertexColors: true, roughness: 0.9 }, o));
  const tj = genTeja();
  const teja = std({ map: tj.map, normalMap: tj.normalMap, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.84, side: THREE.DoubleSide });
  teja.name = 'teja';
  const f = { baldosin: genBaldosin(), blanco: genMembrana(), gris: genGris(), chapa: genChapa() };
  const flat = {
    baldosin: std({ map: f.baldosin.map, normalMap: f.baldosin.normalMap, roughness: 0.92 }),
    blanco: std({ map: f.blanco.map, normalMap: f.blanco.normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.8 }),
    gris: std({ map: f.gris.map, normalMap: f.gris.normalMap, roughness: 0.96 }),
    chapa: std({ map: f.chapa.map, normalMap: f.chapa.normalMap, roughness: 0.5, metalness: 0.35, side: THREE.DoubleSide }),
  };
  for (const k in flat) flat[k].name = 'azotea-' + k;
  const cap = std({ roughness: 0.85 }); cap.name = 'albardilla';
  const prop = std({ roughness: 0.75, side: THREE.DoubleSide }); prop.name = 'azotea-trastos';
  MATS = { teja, flat, cap, prop };
  return MATS;
}
// color medio de la ortofoto por acabado (para teñir de forma relativa)
const REF = { teja: [142, 114, 104], baldosin: [158, 132, 120], blanco: [178, 172, 166], gris: [128, 122, 116], chapa: [150, 146, 142] };
const BASE = { teja: [1, 1, 1], baldosin: [1, 1, 1], blanco: [1, 1, 1], gris: [1, 1, 1], chapa: [1, 1, 1] };
export function tintFor(kind, col, jitter = 0) {
  const ref = REF[kind], b = BASE[kind], out = [b[0], b[1], b[2]];
  if (col) {
    const m = (col[0] + col[1] + col[2]) / (ref[0] + ref[1] + ref[2]);
    for (let i = 0; i < 3; i++) { const rel = col[i] / ref[i]; out[i] *= Math.min(1.25, Math.max(0.78, 1 + (rel - 1) * 0.55 + (m - 1) * 0.1)); }
  }
  if (jitter) for (let i = 0; i < 3; i++) out[i] *= 1 + jitter;
  return out;
}
// tipo de acabado de una azotea
export function flatFinish(b, part, col, ar) {
  if (ar > 900 || (b.use === 'industrial' && ar > 150) || ((b.use === 'retail' || b.use === 'agriculture') && ar > 300)) return 'chapa';
  if (!col) return h01(b.id.slice(0, 5), 3) < 0.4 ? 'baldosin' : 'blanco';
  const red = col[0] - col[2], lum = (col[0] + col[1] + col[2]) / 3;
  if (red >= 24 && col[0] > col[1] * 1.05) return 'baldosin';
  if (lum >= 158) return 'blanco';
  return lum >= 132 && h01(b.id, 5) < 0.35 ? 'blanco' : 'gris';
}

// ---------------------------------------------------------------- escritura en búferes
// buf = { pos, nor, uv?, col?, idx }
function quad(buf, P, n, uv, c, both) {
  const o = buf.pos.length / 3;
  for (let i = 0; i < 4; i++) { buf.pos.push(P[i][0], P[i][1], P[i][2]); buf.nor.push(n[0], n[1], n[2]); if (buf.uv) buf.uv.push(uv ? uv[i * 2] : 0, uv ? uv[i * 2 + 1] : 0); if (buf.col) buf.col.push(c[0], c[1], c[2]); }
  buf.idx.push(o, o + 1, o + 2, o, o + 2, o + 3); if (both) buf.idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
}

// ---------------------------------------------------------------- tejados
// Cubierta convexa por faldones planos: E = polígono del alero (convexo), planes = rectas de muro con
// pendiente (a·x + b·z + c = distancia horizontal al muro, positiva hacia dentro). Cada faldón es la
// región de E donde su plano es el más bajo (recorte por semiplanos) → limatesas y cumbrera exactas.
function convexFaces(E, planes) {
  const F = [];
  for (let i = 0; i < planes.length; i++) {
    const pi = planes[i]; let poly = E;
    for (let j = 0; j < planes.length && poly.length >= 3; j++) if (j !== i) { const pj = planes[j]; poly = clip(poly, pj.a - pi.a, pj.b - pi.b, pj.c - pi.c + (j < i ? 1e-7 : -1e-7)); }
    if (poly.length >= 3 && Math.abs(area(poly)) > 2e-3) F.push({ pl: pi, poly });
  }
  return F;
}
const dPl = (pl, x, z) => pl.a * x + pl.b * z + pl.c;
// R: anillo convexo antihorario del muro; info[i] = { plane: bool, off: vuelo }. Prepara los faldones (sin
// emitir) para poder usar una pendiente común en todas las piezas de una misma planta.
function prepConvex(R, info) {
  const n = R.length, planes = [];
  for (let i = 0; i < n; i++) {
    if (!info[i].plane) continue;
    const a = R[i], b = R[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, na = -dz / l, nb = dx / l;
    planes.push({ a: na, b: nb, c: -(na * a[0] + nb * a[1]), off: info[i].off, e: i });
  }
  if (!planes.length) return null;
  const E = offsetRing(R, info.map(q => q.off)), F = convexFaces(E, planes);
  let maxd = 0.01; for (const f of F) for (const q of f.poly) { const d = dPl(f.pl, q[0], q[1]); if (d > maxd) maxd = d; }
  return { R, info, planes, E, F, maxd };
}
function emitConvex(P, s, top, out, opt, others) {
  P.s = s;
  emitFaces(P.F, P.E, s, top, out, opt, others);
  // hastiales: bajo las aristas sin faldón, del muro a la cubierta
  if (out.WB) for (let i = 0; i < P.R.length; i++) if (!P.info[i].plane) hastial(P.R[i], P.R[(i + 1) % P.R.length], P.F, s, top, out.WB, out.wallCol);
}
function hastial(A, B, F, s, top, WB, wc) {
  const dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz); if (L < 0.05) return;
  const ux = dx / L, uz = dz / L, nx = uz, nz = -ux;           // normal hacia fuera (anillo antihorario)
  for (const f of F) {
    let t0 = Infinity, t1 = -Infinity; const p = f.poly;
    for (let i = 0; i < p.length; i++) {
      const P = p[i], Q = p[(i + 1) % p.length], dp = (P[0] - A[0]) * nx + (P[1] - A[1]) * nz, dq = (Q[0] - A[0]) * nx + (Q[1] - A[1]) * nz;
      if (Math.abs(dp) < 1e-4) { const t = (P[0] - A[0]) * ux + (P[1] - A[1]) * uz; t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
      if ((dp > 1e-4 && dq < -1e-4) || (dp < -1e-4 && dq > 1e-4)) { const k = dp / (dp - dq), X = P[0] + (Q[0] - P[0]) * k, Z = P[1] + (Q[1] - P[1]) * k, t = (X - A[0]) * ux + (Z - A[1]) * uz; t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
    }
    t0 = Math.max(0, t0); t1 = Math.min(L, t1); if (!(t1 - t0 > 0.01)) continue;
    const X0 = A[0] + ux * t0, Z0 = A[1] + uz * t0, X1 = A[0] + ux * t1, Z1 = A[1] + uz * t1;
    const h0 = s * dPl(f.pl, X0, Z0), h1 = s * dPl(f.pl, X1, Z1); if (h0 < 0.02 && h1 < 0.02) continue;
    quad(WB, [[X1, top, Z1], [X0, top, Z0], [X0, top + Math.max(0, h0), Z0], [X1, top + Math.max(0, h1), Z1]], [nx, 0, nz], null, wc || [1, 1, 1], false);
  }
}
function onBoundary(E, x, z) {
  for (let i = 0, n = E.length; i < n; i++) { const a = E[i], b = E[(i + 1) % n]; if (segDist(x, z, a, b) < 2e-3) return true; }
  return false;
}
// faldones (+ remates de cumbrera/limatesa y boca de teja en el alero)
function emitFaces(F, E, s, top, out, opt, others) {
  const TJ = out.TJ, TD = out.TJd || out.TJ, k = Math.sqrt(1 + s * s), lod = opt.lod, vo = opt.lod ? 0.25 : opt.style.ov;
  // ¿queda (x, z, h) por debajo o a ras de la cubierta de otra pieza de la misma planta? (L, T…)
  const covered = (x, z, h) => { if (others) for (const o of others) if (inConvex(o.E, x, z)) { let m = Infinity; for (const q of o.planes) m = Math.min(m, dPl(q, x, z)); if (s * m >= h - 0.02) return true; } return false; };
  F.forEach((f, fi) => {
    const pl = f.pl, nrm = [-s * pl.a, 1, -s * pl.b], nl = Math.hypot(nrm[0], 1, nrm[2]); nrm[0] /= nl; nrm[1] /= nl; nrm[2] /= nl;
    // tono y desfase de textura según el plano (no la pieza): dos piezas solapadas en el mismo plano coinciden
    const hp = hashStr(opt.seed + Math.round(pl.a * 1000) + ',' + Math.round(pl.b * 1000) + ',' + Math.round(pl.c * 50));
    const c = opt.tone, j = 1 + ((hp & 255) / 255 - 0.5) * 0.06, col = [c[0] * j, c[1] * j, c[2] * j];
    const ex = -pl.b, ez = pl.a, uo = (((hp >>> 8) & 1023) / 1024) * 4;      // dirección del alero
    const o = TJ.pos.length / 3, p = f.poly;
    for (const q of p) {
      const d = dPl(pl, q[0], q[1]);
      TJ.pos.push(q[0], top + s * d, q[1]); TJ.nor.push(nrm[0], nrm[1], nrm[2]);
      if (TJ.uv) TJ.uv.push((q[0] * ex + q[1] * ez) / 2 + uo, (d + vo) * k / 2);
      if (TJ.col) TJ.col.push(col[0], col[1], col[2]);
    }
    for (let i = 1; i < p.length - 1; i++) TJ.idx.push(o, o + i + 1, o + i);
    if (lod) return;
    // centroide del faldón (hacia dónde queda "dentro")
    let cx = 0, cz = 0; for (const q of p) { cx += q[0]; cz += q[1]; } cx /= p.length; cz /= p.length;
    for (let i = 0; i < p.length; i++) {
      const P = p[i], Q = p[(i + 1) % p.length], ln = Math.hypot(Q[0] - P[0], Q[1] - P[1]); if (ln < 0.25) continue;
      const mx = (P[0] + Q[0]) / 2, mz = (P[1] + Q[1]) / 2, dP = dPl(pl, P[0], P[1]), dQ = dPl(pl, Q[0], Q[1]);
      if (onBoundary(E, mx, mz)) {
        // boca de las tejas en el alero (canto inferior, horizontal)
        if (Math.abs(dP + pl.off) < 1e-3 && Math.abs(dQ + pl.off) < 1e-3 && !covered(mx, mz, -s * pl.off + 0.01)) {
          const y = top - s * pl.off, u0 = (P[0] * ex + P[1] * ez) / 2 + uo, u1 = (Q[0] * ex + Q[1] * ez) / 2 + uo;
          quad(TD, [[P[0], y, P[1]], [Q[0], y, Q[1]], [Q[0], y - 0.11, Q[1]], [P[0], y - 0.11, P[1]]], [-pl.a, 0, -pl.b], [u0, 0.035, u1, 0.035, u1, 0.002, u0, 0.002], [col[0] * 0.75, col[1] * 0.75, col[2] * 0.75], false);
        }
        continue;
      }
      // arista interior = cumbrera o limatesa: media pieza de remate a cada lado
      if (covered(mx, mz, s * (dP + dQ) / 2 + 0.01)) continue;   // limatesa tapada por otra pieza: no es arista real
      let mxn = -(Q[1] - P[1]) / ln, mzn = (Q[0] - P[0]) / ln; if ((cx - mx) * mxn + (cz - mz) * mzn < 0) { mxn = -mxn; mzn = -mzn; }
      const w = 0.15, P2 = [P[0] + mxn * w, P[1] + mzn * w], Q2 = [Q[0] + mxn * w, Q[1] + mzn * w];
      const yP = top + s * dP + 0.075, yQ = top + s * dQ + 0.075, yP2 = top + s * dPl(pl, P2[0], P2[1]) + 0.02, yQ2 = top + s * dPl(pl, Q2[0], Q2[1]) + 0.02;
      // normal casi vertical: la pieza de remate es curva y coge luz por los dos lados (si siguiera al faldón,
      // la mitad en sombra saldría casi negra)
      const nn = [nrm[0] * 0.22, nrm[1] * 0.22 + 0.78, nrm[2] * 0.22], l2 = Math.hypot(...nn), cc = [col[0] * 1.22, col[1] * 1.17, col[2] * 1.12];
      const v0 = (P[0] * (Q[0] - P[0]) + P[1] * (Q[1] - P[1])) / ln / 2, v1 = v0 + ln / 2;
      quad(TD, [[P[0], yP, P[1]], [Q[0], yQ, Q[1]], [Q2[0], yQ2, Q2[1]], [P2[0], yP2, P2[1]]], [nn[0] / l2, nn[1] / l2, nn[2] / l2], [0.0625, v0, 0.0625, v1, 0.082, v1, 0.082, v0], cc, false);
    }
  });
}

// Descomposición de una planta ortogonal (en el marco de su OBB) en rectángulos máximos que se solapan:
// cada uno lleva su tejado y las intersecciones dan las limahoyas solas (plantas en L, T, U…)
function rectCover(ring, ob) {
  const L = ring.map(q => { const x = q[0] - ob.c[0], z = q[1] - ob.c[1]; return [x * ob.u[0] + z * ob.u[1], x * ob.v[0] + z * ob.v[1]]; });
  const sn = Math.sin(9 * Math.PI / 180);
  for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l > 0.7 && Math.abs(dx) / l > sn && Math.abs(dz) / l > sn) return null; }
  const cluster = vals => { const s = vals.slice().sort((a, b) => a - b), o = []; let g = [s[0]]; for (let i = 1; i < s.length; i++) { if (s[i] - g[g.length - 1] < 0.5) g.push(s[i]); else { o.push(g.reduce((a, b) => a + b) / g.length); g = [s[i]]; } } o.push(g.reduce((a, b) => a + b) / g.length); return o; };
  const xs = cluster(L.map(p => p[0])), zs = cluster(L.map(p => p[1])), nx = xs.length - 1, nz = zs.length - 1;
  if (nx < 1 || nz < 1 || nx > 14 || nz > 14) return null;
  const inside = new Uint8Array(nx * nz), A = new Float32Array(nx * nz);
  let tot = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; inside[k] = pointInPoly((xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2, L) ? 1 : 0; A[k] = (xs[i + 1] - xs[i]) * (zs[j + 1] - zs[j]); if (inside[k]) tot += A[k]; }
  const W = nx + 1, ps = (arr) => { const P = new Float32Array(W * (nz + 1)); for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) P[(j + 1) * W + i + 1] = arr(j * nx + i) + P[j * W + i + 1] + P[(j + 1) * W + i] - P[j * W + i]; return P; };
  const sum = (P, i0, i1, j0, j1) => P[j1 * W + i1] - P[j0 * W + i1] - P[j1 * W + i0] + P[j0 * W + i0];
  const PI = ps(k => inside[k] ? 0 : 1), cov = new Uint8Array(nx * nz), rects = [];
  const full = (i0, i1, j0, j1) => i0 >= 0 && j0 >= 0 && i1 <= nx && j1 <= nz && sum(PI, i0, i1, j0, j1) === 0;
  for (let it = 0; it < 4; it++) {
    const PU = ps(k => inside[k] && !cov[k] ? A[k] : 0); let best = null;
    for (let i0 = 0; i0 < nx; i0++) for (let i1 = i0 + 1; i1 <= nx; i1++) for (let j0 = 0; j0 < nz; j0++) for (let j1 = j0 + 1; j1 <= nz; j1++) {
      if (!full(i0, i1, j0, j1)) break;
      const nw = sum(PU, i0, i1, j0, j1); if (nw < 0.5) continue;
      const ar = (xs[i1] - xs[i0]) * (zs[j1] - zs[j0]), sc = nw + ar * 0.05;
      if (!best || sc > best.sc) best = { sc, i0, i1, j0, j1 };
    }
    if (!best) break;
    let { i0, i1, j0, j1 } = best, grow = true;
    while (grow) { grow = false; if (full(i0 - 1, i1, j0, j1)) { i0--; grow = true; } if (full(i0, i1 + 1, j0, j1)) { i1++; grow = true; } if (full(i0, i1, j0 - 1, j1)) { j0--; grow = true; } if (full(i0, i1, j0, j1 + 1)) { j1++; grow = true; } }
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) cov[j * nx + i] = 1;
    rects.push([xs[i0], xs[i1], zs[j0], zs[j1]]);
  }
  let c2 = 0; for (let k = 0; k < cov.length; k++) if (cov[k] && inside[k]) c2 += A[k];
  if (c2 < tot * 0.95) return null;
  // a coordenadas del mundo, como anillos antihorarios
  const W2 = (x, z) => [ob.c[0] + ob.u[0] * x + ob.v[0] * z, ob.c[1] + ob.u[1] * x + ob.v[1] * z];
  return rects.map(([x0, x1, z0, z1]) => { const r = [W2(x0, z0), W2(x1, z0), W2(x1, z1), W2(x0, z1)]; if (area(r) < 0) r.reverse(); return r; });
}

// Tejado inclinado de un cuerpo. ctx.side(A, B) → 'party' | 'inner' | 'free' (lo que hay al otro lado
// del muro A→B, anillo antihorario). Devuelve { s, planes por pieza } para poner chimeneas.
export function pitchedRoof(ring, holes, top, ctx, out, opt) {
  const R0 = cleanRing(ring); if (R0.length < 3) return null;
  const ob = obb(R0); if (!ob) return null;
  const ar = Math.abs(area(R0)), st = opt.style;
  const sMax = st.slope, hMax = Math.min(st.hmax, 1.2 + ob.hv * 0.55);
  const res = [];
  const doConvex = (R, isRect, inPoly) => {
    const info = []; let nPlane = 0, freeN = 0;
    for (let i = 0; i < R.length; i++) {
      const A = R[i], B = R[(i + 1) % R.length], l = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const sd = l < 0.25 ? 'tiny' : ctx.side(A, B, inPoly);
      info.push({ sd, l, plane: false, off: 0 });
    }
    for (const q of info) if (q.sd === 'free') freeN++;
    // reparto de faldones: libres e interiores llevan faldón; medianeras, hastial
    let longest = 0; for (const q of info) longest = Math.max(longest, q.l);
    for (const q of info) {
      if (q.sd === 'free') { q.plane = true; q.off = opt.lod ? 0.25 : st.ov; }
      else if (q.sd === 'inner') { q.plane = true; q.off = 0; }
      else if (q.sd === 'tiny') { q.plane = false; q.off = 0; }
    }
    if (isRect && R.length === 4) {
      const isLong = i => info[i].l > info[(i + 1) % 4].l + 1e-6 || (Math.abs(info[i].l - info[(i + 1) % 4].l) <= 1e-6 && !(i % 2));
      // a dos aguas (estilo de la promoción): testeros cortos libres en piñón si algún lado largo vierte
      const longFree = [0, 1, 2, 3].some(i => isLong(i) && info[i].sd === 'free');
      if ((!st.hip || freeN < 4) && longFree) for (let i = 0; i < 4; i++) if (!isLong(i) && info[i].sd === 'free' && (!st.hip || h01(opt.seed, 40 + i) < 0.75)) { info[i].plane = false; info[i].off = opt.lod ? 0 : 0.12; }
      nPlane = info.filter(q => q.plane).length;
      if (!nPlane) { for (let i = 0; i < 4; i++) if (isLong(i)) { info[i].plane = true; } }
    }
    if (!info.some(q => q.plane)) { let bi = 0; info.forEach((q, i) => { if (q.l > info[bi].l) bi = i; }); info[bi].plane = true; info[(bi + Math.floor(R.length / 2)) % R.length].plane = true; }
    const r = prepConvex(R, info);
    if (r) res.push(r);
  };
  const rectness = ar / ob.A;
  if (opt.lod && (holes?.length || (rectness <= 0.8 && !isConvex(R0)))) return null;     // de lejos: solo formas sencillas
  if (!holes?.length && rectness > (opt.lod ? 0.8 : 0.9)) {
    const W = (x, z) => [ob.c[0] + ob.u[0] * x + ob.v[0] * z, ob.c[1] + ob.u[1] * x + ob.v[1] * z];
    const r = [W(-ob.hu, -ob.hv), W(ob.hu, -ob.hv), W(ob.hu, ob.hv), W(-ob.hu, ob.hv)]; if (area(r) < 0) r.reverse();
    doConvex(r, true, null);
  } else if (!holes?.length && isConvex(R0)) {
    doConvex(R0, false, null);
  } else {
    const rects = !holes?.length && rectCover(R0, ob);
    if (rects && rects.length) for (const r of rects) doConvex(r, true, R0);
    else if (!holes?.length && ar / Math.abs(area(convexHull(R0))) > 0.93) doConvex(cleanRing(convexHull(R0)), false, null);
    else return gridRoof(R0, holes || [], top, ctx, out, opt, ob, sMax, hMax);
  }
  if (!res.length) return null;
  // pendiente común: la del faldón más largo limitada por la altura máxima de cubierta
  let s = sMax; for (const r of res) s = Math.min(s, hMax / r.maxd); s = Math.max(0.12, s);
  for (const r of res) emitConvex(r, s, top, out, opt, res.length > 1 ? res.filter(q => q !== r) : null);
  return { s, parts: res, ob };
}
// Último recurso para plantas raras (no ortogonales, no convexas, con patios): la cubierta es la distancia
// al muro libre más cercano × pendiente, muestreada en una malla de 0,8 m recortada al alero.
export const GRID_ROOFS = [];          // cubiertas resueltas con malla (para depurar: id:parte)
function gridRoof(R, holes, top, ctx, out, opt, ob, sMax, hMax) {
  if (!opt.lod && GRID_ROOFS.length < 2000) GRID_ROOFS.push(opt.seed);
  const n = R.length, info = [];
  for (let i = 0; i < n; i++) info.push(ctx.side(R[i], R[(i + 1) % n], null));
  let free = []; for (let i = 0; i < n; i++) if (info[i] !== 'party') free.push([R[i], R[(i + 1) % n]]);
  if (!free.length) free = R.map((q, i) => [q, R[(i + 1) % n]]);
  for (const h of holes) for (let i = 0; i < h.length; i++) free.push([h[i], h[(i + 1) % h.length]]);
  const ov = opt.lod ? 0 : opt.style.ov * 0.7, E = offsetRing(R, info.map(sd => sd === 'party' ? 0 : ov));
  const dist = (x, z) => { let m = Infinity; for (const [a, b] of free) { const d = segDist(x, z, a, b); if (d < m) m = d; } return m; };
  const inHole = (x, z) => holes.some(h => pointInPoly(x, z, h));
  // dirección de máxima pendiente (horizontal, hacia arriba) en (x, z)
  const grad = (x, z) => {
    let m = Infinity, qx = 0, qz = 0;
    const near = (segs) => { for (const [a, b] of segs) { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9; let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; const px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(x - px, z - pz); if (d < m) { m = d; qx = px; qz = pz; } } };
    const inside = pointInPoly(x, z, R);
    near(inside ? free : R.map((q, i) => [q, R[(i + 1) % R.length]]));
    let gx = x - qx, gz = z - qz; const l = Math.hypot(gx, gz);
    if (l < 1e-6) return [ux[0], ux[1]];
    gx /= l; gz /= l; return inside ? [gx, gz] : [-gx, -gz];
  };
  const inR = (x, z) => pointInPoly(x, z, R);
  let maxd = 0.01; const H = (x, z) => inR(x, z) ? dist(x, z) : -Math.min(ov, segDistRing(x, z, R));
  // pendiente: limitada por la altura máxima
  const ux = ob.u, vx = ob.v, g = opt.lod ? 2 : 1.2;
  for (let u = -ob.hu; u <= ob.hu; u += 1.5) for (let v = -ob.hv; v <= ob.hv; v += 1.5) { const x = ob.c[0] + ux[0] * u + vx[0] * v, z = ob.c[1] + ux[1] * u + vx[1] * v; if (inR(x, z)) maxd = Math.max(maxd, dist(x, z)); }
  const s = Math.max(0.12, Math.min(sMax, hMax / maxd));
  const TJ = out.TJ, k = Math.sqrt(1 + s * s), c = opt.tone;
  const W = (u, v) => [ob.c[0] + ux[0] * u + vx[0] * v, ob.c[1] + ux[1] * u + vx[1] * v];
  // A, B, C = [x, z, h]
  const tri = (A, B, C) => {
    const cxm = (A[0] + B[0] + C[0]) / 3, czm = (A[1] + B[1] + C[1]) / 3; if (holes.length && inHole(cxm, czm)) return;
    const P = [A, B, C].map(q => [q[0], top + s * q[2], q[1]]);
    const e1 = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], e2 = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; P.reverse(); }
    // sombreado con el faldón analítico del centroide (no con la faceta: las celdas que cruzan una limatesa
    // quedarían con una normal intermedia y la arista se vería como una viga oscura)
    const [ga, gb] = grad(cxm, czm), nl = Math.hypot(s * ga, 1, s * gb);
    nx = -s * ga / nl; ny = 1 / nl; nz = -s * gb / nl;
    const o = TJ.pos.length / 3;
    for (const q of P) { TJ.pos.push(q[0], q[1], q[2]); TJ.nor.push(nx, ny, nz); if (TJ.uv) TJ.uv.push((q[0] * -gb + q[2] * ga) / 2, (q[0] * ga + q[2] * gb) * k / 2); if (TJ.col) TJ.col.push(c[0], c[1], c[2]); }
    TJ.idx.push(o, o + 1, o + 2);
  };
  const WH = (u, v) => { const w = W(u, v); w.push(H(w[0], w[1])); return w; };
  // celda completa: si cruza una cumbrera o limatesa (el centro se aparta de la media de las esquinas) se parte
  // en cuatro, hasta dos veces: la arista queda viva sin densificar todo el faldón
  const cell = (a0, a1, b0, b1, c00, c10, c11, c01, depth) => {
    const am = (a0 + a1) / 2, bm = (b0 + b1) / 2, m = WH(am, bm), hm = m[2];
    if (!opt.lod && depth < 2 && Math.abs((c00[2] + c10[2] + c11[2] + c01[2]) / 4 - hm) > 0.04) {
      const e0 = WH(am, b0), e1 = WH(a1, bm), e2 = WH(am, b1), e3 = WH(a0, bm);
      cell(a0, am, b0, bm, c00, e0, m, e3, depth + 1); cell(am, a1, b0, bm, e0, c10, e1, m, depth + 1);
      cell(am, a1, bm, b1, m, e1, c11, e2, depth + 1); cell(a0, am, bm, b1, e3, m, e2, c01, depth + 1);
      return;
    }
    const d1 = Math.abs((c00[2] + c11[2]) / 2 - hm), d2 = Math.abs((c10[2] + c01[2]) / 2 - hm);
    if (d1 <= d2) { tri(c00, c10, c11); tri(c00, c11, c01); } else { tri(c00, c10, c01); tri(c10, c11, c01); }
  };
  // E en el marco local
  const EL = E.map(q => { const x = q[0] - ob.c[0], z = q[1] - ob.c[1]; return [x * ux[0] + z * ux[1], x * vx[0] + z * vx[1]]; });
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (const q of EL) { u0 = Math.min(u0, q[0]); u1 = Math.max(u1, q[0]); v0 = Math.min(v0, q[1]); v1 = Math.max(v1, q[1]); }
  const nu = Math.max(1, Math.ceil((u1 - u0) / g)), nv = Math.max(1, Math.ceil((v1 - v0) / g)), gu = (u1 - u0) / nu, gv = (v1 - v0) / nv;
  // alturas en los nodos de la malla (cada una se calcula una vez)
  const NH = new Array((nu + 1) * (nv + 1));
  const node = (i, j) => { const k2 = j * (nu + 1) + i; return NH[k2] || (NH[k2] = WH(u0 + i * gu, v0 + j * gv)); };
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a0 = u0 + i * gu, a1 = a0 + gu, b0 = v0 + j * gv, b1 = b0 + gv;
    let pc = clip(clip(clip(clip(EL, 1, 0, -a0), -1, 0, a1), 0, 1, -b0), 0, -1, b1);
    if (pc.length < 3) continue; const pa = area(pc); if (Math.abs(pa) < 1e-4) continue;
    if (pc.length === 4 && Math.abs(Math.abs(pa) - gu * gv) < 1e-4) {
      cell(a0, a1, b0, b1, node(i, j), node(i + 1, j), node(i + 1, j + 1), node(i, j + 1), 0);
    } else {
      const V = pc.map(q => new THREE.Vector2(q[0], q[1])), T = THREE.ShapeUtils.triangulateShape(V, []), PW = pc.map(q => WH(q[0], q[1]));
      for (const t of T) tri(PW[t[0]], PW[t[1]], PW[t[2]]);
    }
  }
  // hastiales en las medianeras
  if (out.WB) for (let i = 0; i < n; i++) if (info[i] === 'party') {
    const A = R[i], B = R[(i + 1) % n], L = Math.hypot(B[0] - A[0], B[1] - A[1]), m = Math.max(1, Math.ceil(L / g)), dx = (B[0] - A[0]) / L, dz = (B[1] - A[1]) / L;
    for (let q = 0; q < m; q++) {
      const t0 = q * L / m, t1 = (q + 1) * L / m, X0 = A[0] + dx * t0, Z0 = A[1] + dz * t0, X1 = A[0] + dx * t1, Z1 = A[1] + dz * t1;
      const h0 = s * dist(X0 - dz * 1e-3, Z0 + dx * 1e-3), h1 = s * dist(X1 - dz * 1e-3, Z1 + dx * 1e-3);
      quad(out.WB, [[X1, top, Z1], [X0, top, Z0], [X0, top + h0, Z0], [X1, top + h1, Z1]], [dz, 0, -dx], null, out.wallCol || [1, 1, 1], false);
    }
  }
  return { s, parts: [], ob, grid: true, H: (x, z) => top + s * H(x, z) };
}
function segDistRing(x, z, R) { let m = Infinity; for (let i = 0; i < R.length; i++) m = Math.min(m, segDist(x, z, R[i], R[(i + 1) % R.length])); return m; }
// altura de la cubierta en (x, z) (para posar chimeneas)
export function roofHeightAt(info, top, x, z) {
  if (!info) return top;
  if (info.H) return info.H(x, z);
  let best = -Infinity;
  for (const p of info.parts) { let m = Infinity; for (const pl of p.planes) m = Math.min(m, dPl(pl, x, z)); if (m < Infinity) best = Math.max(best, top + p.s * m); }
  return best > -Infinity ? best : top;
}

// ---------------------------------------------------------------- azoteas
// Superficie de la azotea (o de la cubierta de chapa de una nave a dos aguas muy tendida)
export function flatRoof(ring, holes, top, finish, tone, out, seed, ob) {
  const B = out.FL(finish), sc = finish === 'blanco' || finish === 'gris' ? 4 : 2;
  const ou = (h01(seed, 9) * 8) | 0, ov = (h01(seed, 10) * 8) | 0;
  const contour = ring.map(p => new THREE.Vector2(p[0], p[1])), hs = (holes || []).map(h => h.map(p => new THREE.Vector2(p[0], p[1])));
  const tris = THREE.ShapeUtils.triangulateShape(contour, hs), all = contour.concat(...hs), o = B.pos.length / 3;
  const u = ob ? ob.u : [1, 0], c = ob ? ob.c : [0, 0];
  for (const v of all) {
    const x = v.x - c[0], z = v.y - c[1];
    B.pos.push(v.x, top, v.y); B.nor.push(0, 1, 0); if (B.uv) B.uv.push((x * u[0] + z * u[1]) / sc + ou / 8, (-x * u[1] + z * u[0]) / sc + ov / 8); if (B.col) B.col.push(tone[0], tone[1], tone[2]);
  }
  for (const t of tris) {
    const A = all[t[0]], Bv = all[t[1]], C = all[t[2]], cr = (Bv.x - A.x) * (C.y - A.y) - (Bv.y - A.y) * (C.x - A.x);
    if (cr > 0) B.idx.push(o + t[0], o + t[2], o + t[1]); else B.idx.push(o + t[0], o + t[1], o + t[2]);
  }
}
// nave: chapa a dos aguas muy tendida sobre el OBB, dentro del peto
export function naveRoof(ob, top, tone, out) {
  const B = out.FL('chapa'), s = 0.1, hv = ob.hv - 0.25, hu = ob.hu - 0.25; if (hv < 1 || hu < 1) return false;
  for (const sg of [1, -1]) {
    const W = (u, v) => [ob.c[0] + ob.u[0] * u + ob.v[0] * v, ob.c[1] + ob.u[1] * u + ob.v[1] * v];
    const P = [W(-hu, 0), W(hu, 0), W(hu, sg * hv), W(-hu, sg * hv)], y0 = top + s * hv, y1 = top + 0.02;
    const nl = Math.hypot(s, 1), n = [ob.v[0] * sg * s / nl, 1 / nl, ob.v[1] * sg * s / nl], k = Math.sqrt(1 + s * s);
    quad(B, [[P[0][0], y0, P[0][1]], [P[1][0], y0, P[1][1]], [P[2][0], y1, P[2][1]], [P[3][0], y1, P[3][1]]], n, [0, hv * k / 2, hu, hv * k / 2, hu, 0, 0, 0], tone, true);
    // piñones de chapa
    if (out.CAP) for (const e of [-1, 1]) {
      const A = W(e * hu, 0), C = W(e * hu, sg * hv), o = out.CAP.pos.length / 3;
      out.CAP.pos.push(A[0], top, A[1], A[0], y0, A[1], C[0], y1, C[1]); for (let q = 0; q < 3; q++) { out.CAP.nor.push(ob.u[0] * e, 0, ob.u[1] * e); out.CAP.col.push(0.78, 0.79, 0.8); }
      out.CAP.idx.push(o, o + 1, o + 2, o, o + 2, o + 1);
    }
  }
  return true;
}

// ---------------------------------------------------------------- trastos de azotea (instanciados)
let PROPS = null;
function colorize(g, c) { const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c[0]; a[i * 3 + 1] = c[1]; a[i * 3 + 2] = c[2]; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); if (g.index) return g.toNonIndexed(); return g; }
function piece(geo, c, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { geo.rotateX(rx); geo.rotateY(ry); geo.rotateZ(rz); geo.translate(x, y, z); if (geo.attributes.uv) geo.deleteAttribute('uv'); return colorize(geo, c); }
export function propGeometries() {
  if (PROPS) return PROPS;
  const W = [0.93, 0.92, 0.88], G = [0.62, 0.63, 0.64], D = [0.2, 0.2, 0.22], M = [0.72, 0.73, 0.74];
  const mk = list => { const g = mergeGeometries(list); g.computeBoundingSphere(); g.userData.shared = true; return g; };
  const P = (w, h) => new THREE.PlaneGeometry(w, h);
  PROPS = {
    // castillete de escalera: caja encalada con losa volada, puerta y ventanuco (origen: centro de la base)
    castillete: mk([piece(new THREE.BoxGeometry(2.6, 2.3, 2.2), W, 0, 1.15, 0), piece(new THREE.BoxGeometry(2.85, 0.14, 2.45), [0.86, 0.85, 0.82], 0, 2.36, 0),
      piece(P(0.85, 1.95), [0.36, 0.26, 0.18], 0.55, 0.98, 1.105), piece(P(0.5, 0.35), [0.3, 0.32, 0.34], -0.6, 1.7, 1.105)]),
    deposito: mk([piece(new THREE.CylinderGeometry(0.52, 0.55, 1.1, 8), [0.95, 0.95, 0.93], 0, 0.6, 0)]),
    aire: mk([piece(new THREE.BoxGeometry(0.85, 0.6, 0.32), [0.9, 0.9, 0.88], 0, 0.42, 0), piece(P(0.42, 0.42), D, 0.12, 0.42, 0.165)]),
    antena: mk([piece(new THREE.CylinderGeometry(0.025, 0.03, 3.2, 4, 1, true), M, 0, 1.6, 0), piece(P(1.2, 0.03), M, 0, 2.6, 0), piece(P(0.9, 0.03), M, 0, 2.85, 0), piece(P(0.6, 0.03), M, 0, 3.05, 0)]),
    parabolica: mk([piece(new THREE.CylinderGeometry(0.4, 0.05, 0.18, 10, 1, true), [0.9, 0.9, 0.9], 0, 1.3, 0, Math.PI / 2 - 0.5), piece(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 4, 1, true), M, 0, 0.65, -0.1)]),
    tendedero: mk([piece(new THREE.BoxGeometry(0.05, 1.7, 0.05), M, -1.1, 0.85, 0), piece(new THREE.BoxGeometry(0.05, 1.7, 0.05), M, 1.1, 0.85, 0), piece(P(0.05, 1.0), M, -1.1, 1.69, 0, -Math.PI / 2), piece(P(0.05, 1.0), M, 1.1, 1.69, 0, -Math.PI / 2),
      ...[-0.42, -0.14, 0.14, 0.42].map(z => piece(P(2.2, 0.015), [0.85, 0.85, 0.85], 0, 1.68, z, -Math.PI / 2)),
      piece(P(0.5, 0.6), [0.82, 0.4, 0.36], -0.4, 1.36, -0.14), piece(P(0.4, 0.5), [0.35, 0.45, 0.7], 0.3, 1.41, 0.14), piece(P(0.7, 0.4), [0.95, 0.95, 0.92], 0.1, 1.46, 0.42)]),
    chimenea: mk([piece(new THREE.BoxGeometry(0.5, 1.4, 0.5), W, 0, 0.7, 0), piece(new THREE.BoxGeometry(0.68, 0.08, 0.68), [0.72, 0.42, 0.3], 0, 1.5, 0)]),
    // termosifón solar: captador inclinado mirando al sur (+z) y depósito horizontal
    solar: mk([piece(new THREE.BoxGeometry(1.0, 0.06, 2.0), [0.12, 0.15, 0.24], 0, 0.95, 0, 0.62), piece(new THREE.CylinderGeometry(0.24, 0.24, 1.3, 8), [0.92, 0.92, 0.9], 0, 1.75, -0.85, 0, 0, Math.PI / 2),
      piece(P(0.04, 1.6), M, -0.45, 0.8, -0.8), piece(P(0.04, 1.6), M, 0.45, 0.8, -0.8)]),
  };
  return PROPS;
}

// Elige los trastos de una azotea. put(tipo, x, y, z, rotY, escala, color)
export function flatProps(b, pi, ring, top, ob, ar, floors, put, finish) {
  if (!ob || ar < 18 || finish === 'chapa') return;
  const id = b.id + ':' + pi, r = k => h01(id, 100 + k), man = b.id.slice(0, 5);
  const ins = (x, z, m) => { if (!pointInPoly(x, z, ring)) return false; for (let i = 0; i < ring.length; i++) if (segDist(x, z, ring[i], ring[(i + 1) % ring.length]) < m) return false; return true; };
  const W = (u, v) => [ob.c[0] + ob.u[0] * u + ob.v[0] * v, ob.c[1] + ob.u[1] * u + ob.v[1] * v];
  const rot = Math.atan2(-ob.u[1], ob.u[0]);       // giro Y que lleva el eje x local a ob.u
  const used = [];
  const free = (x, z, rad) => { for (const q of used) if (Math.hypot(q[0] - x, q[1] - z) < q[2] + rad) return false; used.push([x, z, rad]); return true; };
  const tryPut = (type, u, v, rad, rt, sc, col, y = top) => { const [x, z] = W(u, v); if (!ins(x, z, rad * 0.75) || !free(x, z, rad)) return false; put(type, x, y, z, rot + rt, sc, col); return true; };
  // castillete de escalera (viviendas de dos o más plantas con azotea transitable)
  let cast = null;
  if (floors >= 2 && ar >= 40 && ob.hu >= 2.6 && ob.hv >= 2.0 && r(0) < 0.8) {
    for (const sg of (r(1) < 0.5 ? [1, -1] : [-1, 1])) {
      const u = sg * (ob.hu - 1.75), v = (r(2) - 0.5) * Math.max(0, ob.hv * 2 - 3.2) * 0.8;
      const cs = W(u, v), corners = [[-1.35, -1.15], [1.35, -1.15], [1.35, 1.15], [-1.35, 1.15]].map(([a, c]) => W(u + a, v + c));
      if (corners.every(q => ins(q[0], q[1], 0.15)) && free(cs[0], cs[1], 1.8)) { put('castillete', cs[0], top, cs[1], rot + (sg > 0 ? Math.PI : 0), 1, [1, 1, 1]); cast = { u, v, sg }; break; }
    }
  }
  // depósitos de agua: sobre el castillete (lo típico) o junto al pretil
  const nDep = r(3) < 0.45 ? 1 + (r(4) < 0.3 ? 1 : 0) : 0;
  for (let k = 0; k < nDep; k++) {
    if (cast) { const [x, z] = W(cast.u + (k ? -0.6 : 0.5) * cast.sg, cast.v); put('deposito', x, top + 2.43, z, 0, 1, r(5 + k) < 0.75 ? [1, 1, 1] : [0.74, 0.76, 0.78]); }
    else tryPut('deposito', (r(6 + k) - 0.5) * ob.hu * 1.4, (ob.hv - 0.8) * (k ? -1 : 1), 0.65, 0, 1, [1, 1, 0.97]);
  }
  // antena de televisión (y alguna parabólica)
  if (r(8) < 0.55) { if (cast) { const [x, z] = W(cast.u - 0.9 * cast.sg, cast.v + 0.7); put('antena', x, top + 2.43, z, rot + r(9) * 3, 1, [1, 1, 1]); } else tryPut('antena', (r(9) - 0.5) * ob.hu, (ob.hv - 0.4), 0.3, r(10) * 3, 1, [1, 1, 1]); }
  if (r(11) < 0.22) tryPut('parabolica', (r(12) - 0.5) * ob.hu * 1.6, -(ob.hv - 0.45), 0.5, Math.PI, 1, [1, 1, 1]);
  // aparatos de aire acondicionado, pegados al pretil
  const nAC = r(13) < 0.6 ? 1 + ((r(14) * 3) | 0) : 0;
  for (let k = 0; k < nAC; k++) { const sg = r(15 + k) < 0.5 ? 1 : -1; tryPut('aire', (r(20 + k) - 0.5) * ob.hu * 1.7, sg * (ob.hv - 0.45), 0.5, sg > 0 ? Math.PI : 0, 1, [1, 1, 1]); }
  // tendedero
  if (r(25) < (ob.hv > 2.2 ? 0.45 : 0.15)) tryPut('tendedero', (cast ? -cast.sg : 1) * (r(26) * 0.4) * ob.hu, (r(27) - 0.5) * Math.max(0, ob.hv - 1.4), 1.25, 0, 1, [1, 1, 1]);
  // termosifón solar (mirando al sur)
  if (r(28) < (h01(man, 7) < 0.5 ? 0.28 : 0.1)) { const [x, z] = W((r(29) - 0.5) * ob.hu, (r(30) - 0.5) * ob.hv); if (ins(x, z, 1.1) && free(x, z, 1.3)) put('solar', x, top, z, 0, 1, [1, 1, 1]); }
  // chimenea
  if (r(31) < 0.2) tryPut('chimenea', (r(32) - 0.5) * ob.hu * 1.8, (r(33) < 0.5 ? 1 : -1) * (ob.hv - 0.5), 0.4, 0, 0.75, r(34) < 0.7 ? [1, 1, 1] : [0.8, 0.5, 0.4]);
}
