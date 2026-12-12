import * as THREE from 'three';
import { LOD } from './lod.js';
export { THREE };

// Personas procedurales: malla orgánica con esqueleto (18 huesos) y skinning en el shader.
// Una única malla por nivel de detalle sirve para todos: el aspecto (colores, prendas, complementos,
// proporciones, cara) y la pose de cada persona viven en una fila de una textura de datos float
// (huesos 3x4 + colores + parámetros), así 64 vecinos se dibujan con unas pocas llamadas.
// Convención: frente a -z, suelo en y = 0, derecha = +x. Unidades: metros de un adulto de 1,75 m.

// ======================================================================= esqueleto
export const NB = 18;
export const BONE = { pelvis: 0, spine: 1, chest: 2, neck: 3, head: 4, uaL: 5, uaR: 6, faL: 7, faR: 8, hdL: 9, hdR: 10, thL: 11, thR: 12, shL: 13, shR: 14, ftL: 15, ftR: 16, prop: 17 };
const PAR = [-1, 0, 1, 2, 3, 2, 2, 5, 6, 7, 8, 0, 0, 11, 12, 13, 14, -1];
const REST = Float32Array.from([
  0, 0.95, 0, 0, 1.05, 0, 0, 1.27, 0, 0, 1.50, 0, 0, 1.60, 0,
  -0.178, 1.45, 0, 0.178, 1.45, 0, -0.178, 1.16, 0, 0.178, 1.16, 0, -0.178, 0.91, 0, 0.178, 0.91, 0,
  -0.092, 0.92, 0, 0.092, 0.92, 0, -0.092, 0.495, 0, 0.092, 0.495, 0, -0.092, 0.075, 0, 0.092, 0.075, 0,
  0, 0, 0,
]);
export const TEXW = 72;                 // texels por fila: 54 de huesos, 12 colores, 4 de parámetros
const COL0 = 54, PRM0 = 66;
export const POSE_N = NB * 3 + 3;       // Euler XYZ por hueso + posición de la pelvis
const RO = NB * 3;
export const PART = { SKIN: 0, FACE: 1, TORSO: 2, ARM: 3, LEG: 4, SHOE: 5, HAIR: 6, SKIRT: 7, HAT: 8, ACC: 9, CART: 10, WOOD: 11, BREAD: 12, APRON: 13, METAL: 14, COLLAR: 15, PHONE: 16, PLASTIC: 17 };
// bits de máscara (1 = bit 0): prendas y complementos opcionales dentro de la malla del cuerpo
const MB = { skirt: 1, apron: 2, bag: 3, backpack: 4, cart: 5, cane: 6, bread: 7, collar: 8, shop: 9, walker: 10 };
const HB = 12;          // pelo/sombrero en LOD1: bit HB + estilo
// complementos que van en la malla «extras» (LOD0): todo menos el cuello de la camisa
const XMASK = ((1 << 7) - 1) | (1 << (MB.shop - 1)) | (1 << (MB.walker - 1));
export const HAIR_STYLES = ['corto', 'media melena', 'moño', 'melena', 'coronilla', 'gorra', 'sombrero de paja', 'boina', 'coleta', 'rizado', 'entradas'];
const NTOP = HAIR_STYLES.length;
// índice del ángulo X del hueso libre (17) en la pose: se usa como «móvil en la mano» (0..1)
const PHONE_I = 17 * 3;
// Los otros dos canales del hueso libre viajan con la pose y sus transiciones.
const BLINK_I = PHONE_I+1, SPEECH_I = PHONE_I+2;
// uniformes (texel 71.x)
export const UNIFORM = { none: 0, policia: 1, sanitario: 2, repartidor: 3 };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const gauss = x => Math.exp(-x * x);
const TAU = Math.PI * 2;

// ======================================================================= constructor de geometría
class GB {
  constructor() { this.P = []; this.F = []; this.H = []; this.LO = []; this.UV = []; this.BI = []; this.BW = []; this.IN = []; this.I = []; }
  v(o) {
    const i = this.P.length / 3, p = o.p, pf = o.pf || p, ph = o.ph || p, lo = o.lo || [0, 0, 0], uv = o.uv || [0, 0];
    this.P.push(p[0], p[1], p[2]);
    this.F.push(pf[0] - p[0], pf[1] - p[1], pf[2] - p[2]);
    this.H.push(ph[0] - p[0], ph[1] - p[1], ph[2] - p[2]);
    this.LO.push(lo[0], lo[1], lo[2]); this.UV.push(uv[0], uv[1]);
    const w = o.w; let s = 0; for (const e of w) s += e[1];
    for (let k = 0; k < 4; k++) { const e = w[k]; this.BI.push(e ? e[0] : 0); this.BW.push(e ? e[1] / s : 0); }
    this.IN.push(o.part, o.mask || 0, o.t || 0, o.ao ?? 1);
    return i;
  }
  t(a, b, c) { this.I.push(a, b, c); }
  geo() {
    const g = new THREE.BufferGeometry(), f = (a, n) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute('position', f(this.P, 3)); g.setAttribute('aFem', f(this.F, 3)); g.setAttribute('aHeavy', f(this.H, 3));
    g.setAttribute('aLoose', f(this.LO, 3)); g.setAttribute('aUvP', f(this.UV, 2)); g.setAttribute('aBi', f(this.BI, 4));
    g.setAttribute('aBw', f(this.BW, 4)); g.setAttribute('aInfo', f(this.IN, 4));
    g.setIndex(this.I); g.computeVertexNormals();
    return g;
  }
}
function avgSpec(L) {
  const n = L.length, s = (k, d) => { const o = new Array(d).fill(0); for (const e of L) { const v = e[k] || e.p; for (let i = 0; i < d; i++) o[i] += v[i] / n; } return o; };
  return { p: s('p', 3), pf: s('pf', 3), ph: s('ph', 3), lo: L[0].lo ? s('lo', 3) : [0, 0, 0], uv: L[0].uv ? s('uv', 2) : undefined, w: L[0].w, part: L[0].part, mask: L[0].mask, t: L.reduce((a, e) => a + (e.t || 0), 0) / n, ao: L.reduce((a, e) => a + (e.ao ?? 1), 0) / n };
}
// superficie por anillos: f(i, j) → vértice; anillos cerrados salvo o.open. La orientación se deduce sola.
function loft(gb, nr, na, f, o = {}) {
  const ids = [], specs = [];
  for (let i = 0; i < nr; i++) { const r = [], s = []; for (let j = 0; j < na; j++) { const v = f(i, j); s.push(v); r.push(gb.v(v)); } ids.push(r); specs.push(s); }
  const P = gb.P, cen = r => { let x = 0, y = 0, z = 0; for (const k of r) { x += P[3 * k]; y += P[3 * k + 1]; z += P[3 * k + 2]; } return [x / r.length, y / r.length, z / r.length]; };
  const nd = (a, b, d, c) => {
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * d] - P[3 * a], vy = P[3 * d + 1] - P[3 * a + 1], vz = P[3 * d + 2] - P[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    return nx * (P[3 * a] - c[0]) + ny * (P[3 * a + 1] - c[1]) + nz * (P[3 * a + 2] - c[2]);
  };
  const jn = o.open ? na - 1 : na;
  const ref = o.ref ?? clamp(nr >> 1, 0, nr - 2);
  let acc = 0; const c = o.center || cen(ids[ref]);
  for (let j = 0; j < jn; j++) acc += nd(ids[ref][j], ids[ref + 1][j], ids[ref][(j + 1) % na], c);
  let flip = acc < 0; if (o.inward) flip = !flip;
  const T = flip ? (a, b, d) => gb.t(a, d, b) : (a, b, d) => gb.t(a, b, d);
  for (let i = 0; i < nr - 1; i++) for (let j = 0; j < jn; j++) {
    const j2 = (j + 1) % na, a = ids[i][j], b = ids[i + 1][j], d = ids[i][j2], e = ids[i + 1][j2];
    T(a, b, d); T(d, b, e);
  }
  const cap = (i, inner, extra) => {
    const sp = avgSpec(specs[i]); if (extra) extra(sp);
    const ci = gb.v(sp), ci2 = cen(ids[inner]);
    let s = 0; for (let j = 0; j < na; j++) s += nd(ci, ids[i][(j + 1) % na], ids[i][j], ci2);
    for (let j = 0; j < na; j++) { const a = ids[i][j], b = ids[i][(j + 1) % na]; if ((s > 0) !== !!o.inward) gb.t(ci, b, a); else gb.t(ci, a, b); }
  };
  if (o.cap0 && nr > 1) cap(0, 1, o.cap0 === true ? null : o.cap0);
  if (o.cap1 && nr > 1) cap(nr - 1, nr - 2, o.cap1 === true ? null : o.cap1);
  return ids;
}
// tubo a lo largo de una polilínea (marcos por transporte paralelo)
function tube(gb, pts, radii, na, spec, o = {}) {
  const n = pts.length, T = [], N = [], B = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], nrm = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (let i = 0; i < n; i++) T.push(nrm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])));
  let nv = Math.abs(T[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  for (let i = 0; i < n; i++) {
    const t = T[i], d = nv[0] * t[0] + nv[1] * t[1] + nv[2] * t[2];
    nv = nrm([nv[0] - t[0] * d, nv[1] - t[1] * d, nv[2] - t[2] * d]); N.push(nv); B.push(cross(t, nv));
  }
  return loft(gb, n, na, (i, j) => {
    const a = j / na * TAU, r = radii[i] ?? radii[radii.length - 1], c = Math.cos(a) * r, s = Math.sin(a) * r, p = pts[i];
    const P = [p[0] + N[i][0] * c + B[i][0] * s, p[1] + N[i][1] * c + B[i][1] * s, p[2] + N[i][2] * c + B[i][2] * s];
    return { p: P, ...spec(i, j, P) };
  }, { cap0: o.cap0 ?? true, cap1: o.cap1 ?? true, center: undefined });
}
// caja redondeada (superelipse) a lo largo de y
function roundBox(gb, c, sx, sy, sz, na, nr, spec, sh = {}) {
  const VS = nr >= 5 ? [-1, -0.94, -0.65, 0, 0.65, 0.94, 1] : [-1, -0.88, 0.88, 1];
  return loft(gb, VS.length, na, (i, j) => {
    const v = VS[i], k = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v), 6)), 1 / 6) * (Math.abs(v) === 1 ? 0.55 : 1);
    const a = j / na * TAU, sa = Math.sin(a), ca = Math.cos(a);
    const x = c[0] + sx / 2 * Math.sign(sa) * Math.pow(Math.abs(sa), 0.35) * k * (1 + (sh.taper || 0) * v);
    const z = c[2] - sz / 2 * Math.sign(ca) * Math.pow(Math.abs(ca), 0.35) * k * (1 + (sh.taperZ || 0) * v);
    const p = [x, c[1] + sy / 2 * v, z];
    return { p, uv: [j / na, (v + 1) / 2], ...spec(p, v) };
  }, { cap0: true, cap1: true });
}

// ----------------------------------------------------------------------- tronco
// y, semiancho x, fondo delantero, fondo trasero, exponente de superelipse
const TR = [
  [0.845, 0.075, 0.05, 0.055, 2.2], [0.875, 0.13, 0.072, 0.085, 2.2], [0.925, 0.158, 0.082, 0.1, 2.3], [0.975, 0.162, 0.084, 0.098, 2.3],
  [1.03, 0.153, 0.084, 0.085, 2.4], [1.09, 0.142, 0.086, 0.078, 2.4], [1.15, 0.145, 0.092, 0.08, 2.5], [1.21, 0.152, 0.1, 0.088, 2.6],
  [1.27, 0.16, 0.106, 0.095, 2.6], [1.33, 0.166, 0.106, 0.098, 2.6], [1.38, 0.172, 0.1, 0.096, 2.7], [1.418, 0.186, 0.09, 0.09, 3.0],
  [1.448, 0.195, 0.077, 0.079, 3.4], [1.472, 0.176, 0.065, 0.069, 3.0], [1.493, 0.14, 0.058, 0.062, 2.5], [1.511, 0.1, 0.053, 0.057, 2.2],
  [1.527, 0.072, 0.05, 0.054, 2.0],
];
function torsoRow(y) {
  if (y <= TR[0][0]) return TR[0];
  for (let k = 0; k + 1 < TR.length; k++) if (y <= TR[k + 1][0]) { const t = (y - TR[k][0]) / (TR[k + 1][0] - TR[k][0]); return TR[k].map((v, i) => lerp(v, TR[k + 1][i], t)); }
  return TR[TR.length - 1];
}
function torsoPt(a, y, v) {
  let [, rx, zf, zb, n] = torsoRow(y);
  if (v === 1) { rx += 0.017 * gauss((y - 0.95) / 0.07) - 0.017 * gauss((y - 1.1) / 0.06) - 0.008 * smooth(1.3, 1.44, y); zb += 0.006 * gauss((y - 0.93) / 0.06); }
  if (v === 2) { rx += 0.02 * gauss((y - 1.05) / 0.13); zb += 0.012 * gauss((y - 1.02) / 0.1); zf += 0.01 * gauss((y - 1.3) / 0.1); }
  const s = Math.sin(a), c = Math.cos(a), e = 2 / n, ab = Math.abs(a);
  const x = rx * Math.sign(s) * Math.pow(Math.abs(s), e);
  let z = c > 0 ? -zf * Math.pow(c, e) : zb * Math.pow(-c, e);
  z += (v === 1 ? 0.026 : 0.017) * gauss((y - 0.925) / 0.05) * gauss((ab - (Math.PI - 0.55)) / 0.42);    // nalgas
  z += 0.006 * gauss((y - 1.36) / 0.06) * gauss((ab - (Math.PI - 0.55)) / 0.4);                           // omóplatos
  if (v === 1) z -= 0.036 * gauss((y - 1.29) / 0.052) * gauss((ab - 0.42) / 0.3);                         // pecho
  else z -= 0.007 * gauss((y - 1.335) / 0.05) * gauss((ab - 0.45) / 0.35);
  if (v === 2) z -= 0.058 * gauss((y - 1.11) / 0.095) * gauss(a / 0.95);                                  // barriga
  return [x, y, z];
}
function torsoW(y) {
  if (y < 0.98) return [[0, 1]];
  if (y < 1.08) { const t = (y - 0.98) / 0.1; return [[0, 1 - t], [1, t]]; }
  if (y < 1.16) return [[1, 1]];
  if (y < 1.3) { const t = (y - 1.16) / 0.14; return [[1, 1 - t], [2, t]]; }
  if (y < 1.5) return [[2, 1]];
  return [[2, 0.75], [3, 0.25]];
}
const pushOut = (p, m, up = 0) => { const r = Math.hypot(p[0], p[2]) || 1, k = (r + m) / r; return [p[0] * k, p[1] + up, p[2] * k]; };
const wrapA = a => (a > Math.PI ? a - TAU : a);

function addTorso(gb, D) {
  const ys = (D.full ? TR : TR.filter((r, i) => i % 2 === 0 || i === TR.length - 1)).map(r => r[0]);
  const na = D.tA;
  loft(gb, ys.length, na, (i, j) => {
    const y = ys[i], a = wrapA(j / na * TAU);
    const ao = (1 - 0.3 * gauss((y - 1.37) / 0.06) * gauss((Math.abs(Math.sin(a)) - 1) / 0.25)) * (y < 0.87 ? 0.78 : 1);
    return { p: torsoPt(a, y, 0), pf: torsoPt(a, y, 1), ph: torsoPt(a, y, 2), uv: [0.5 + a / TAU, (y - 0.845) / 0.68], w: torsoW(y), part: PART.TORSO, ao };
  }, { cap0: true, cap1: true });
}
function addNeck(gb, D) {
  const NR = [[1.43, 0.058, 0.004], [1.48, 0.057, 0.008], [1.53, 0.053, 0.012], [1.58, 0.05, 0.012], [1.63, 0.048, 0.006]];
  const na = D.neckA;
  loft(gb, NR.length, na, (i, j) => {
    const [y, r, cz] = NR[i], a = j / na * TAU, sa = Math.sin(a), ca = Math.cos(a);
    const w = y < 1.5 ? [[2, 1]] : y < 1.56 ? [[2, 0.3], [3, 0.7]] : y < 1.6 ? [[3, 1]] : [[3, 0.5], [4, 0.5]];
    return { p: [r * sa, y, cz - r * ca * (ca > 0 ? 0.95 : 1)], w, part: PART.SKIN, ao: ca > 0.2 && y > 1.55 ? 0.72 : ca > 0.2 && y > 1.5 ? 0.88 : 1 };
  }, { cap1: true });
}

// ----------------------------------------------------------------------- brazos, manos, piernas, zapatos
const AR = [[-0.012, 0.014], [-0.004, 0.03], [0.014, 0.04], [0.045, 0.0455], [0.08, 0.046], [0.14, 0.0435], [0.2, 0.041], [0.255, 0.038], [0.29, 0.036],
  [0.325, 0.037], [0.36, 0.039], [0.42, 0.035], [0.48, 0.03], [0.53, 0.026], [0.55, 0.024]];
function addArm(gb, D, s) {
  const rows = D.full ? AR : AR.filter((r, i) => i % 2 === 0 || i === AR.length - 1), na = D.limbA;
  const sx = s * 0.178, sy = 1.45, ua = s < 0 ? 5 : 6, fa = s < 0 ? 7 : 8, hd = s < 0 ? 9 : 10;
  loft(gb, rows.length, na, (i, j) => {
    const [d, r] = rows[i], a = j / na * TAU, sa = Math.sin(a), ca = Math.cos(a);
    const cx = sx + s * 0.004 * gauss((d - 0.03) / 0.05);
    const p = [cx + r * 0.94 * sa, sy - d, -r * ca * (ca > 0 ? 1 : 1.06)];
    let w;
    if (d < 0.0) w = [[2, 0.3], [ua, 0.7]];
    else if (d < 0.265) w = [[ua, 1]];
    else if (d < 0.32) { const u = (d - 0.265) / 0.055; w = [[ua, 1 - u], [fa, u]]; }
    else if (d > 0.51) w = [[fa, 0.75], [hd, 0.25]];
    else w = [[fa, 1]];
    const L = 0.003 + 0.007 * smooth(0.0, 0.15, d) + 0.008 * smooth(0.25, 0.55, d);
    const t = clamp(d / 0.545, 0, 1);
    return { p, lo: [sa * L, 0, -ca * L], uv: [j / na, t], w, part: PART.ARM, t, ao: s * sa < -0.4 && d < 0.2 ? 0.82 : 1 };
  }, { cap0: true, cap1: true });
}
const HR = [[-0.015, 0.017, 0.024, 0], [0.005, 0.019, 0.028, 0], [0.035, 0.02, 0.038, 0], [0.07, 0.018, 0.043, 0.001], [0.095, 0.016, 0.042, 0.003],
  [0.12, 0.014, 0.038, 0.008], [0.145, 0.012, 0.032, 0.015], [0.163, 0.009, 0.024, 0.022], [0.175, 0.005, 0.014, 0.027]];
function addHand(gb, D, s) {
  const rows = D.full ? HR : [HR[0], HR[2], HR[4], HR[6], HR[8]], na = D.handA;
  const wx = s * 0.178, wy = 0.91, hd = s < 0 ? 9 : 10, fa = s < 0 ? 7 : 8;
  loft(gb, rows.length, na, (i, j) => {
    const [d, rx, rz, curl] = rows[i], a = j / na * TAU, sa = Math.sin(a), ca = Math.cos(a);
    return { p: [wx - s * curl + rx * sa, wy - d, -0.004 - rz * ca], w: i === 0 ? [[fa, 0.4], [hd, 0.6]] : [[hd, 1]], part: PART.SKIN, ao: 0.95 };
  }, { cap0: true, cap1: true });
  if (D.full) {
    tube(gb, [[wx - s * 0.008, wy - 0.025, -0.02], [wx - s * 0.014, wy - 0.055, -0.034], [wx - s * 0.02, wy - 0.08, -0.04], [wx - s * 0.024, wy - 0.098, -0.038]],
      [0.0115, 0.011, 0.0095, 0.008], D.handA > 6 ? 6 : 5, () => ({ w: [[hd, 1]], part: PART.SKIN, ao: 0.95 }));
  }
}
const LR = [[-0.1, 0.05, 0.05, 0.05], [-0.05, 0.08, 0.078, 0.085], [0, 0.088, 0.084, 0.09], [0.08, 0.083, 0.08, 0.082], [0.18, 0.073, 0.072, 0.07],
  [0.28, 0.063, 0.062, 0.06], [0.36, 0.055, 0.056, 0.052], [0.425, 0.05, 0.053, 0.046], [0.48, 0.049, 0.048, 0.055], [0.55, 0.051, 0.045, 0.066],
  [0.63, 0.046, 0.04, 0.056], [0.71, 0.038, 0.035, 0.04], [0.79, 0.032, 0.03, 0.032], [0.85, 0.029, 0.03, 0.029]];
function addLeg(gb, D, s) {
  const rows = D.full ? LR : LR.filter((r, i) => i % 2 === 0 || i === LR.length - 1), na = D.legA;
  const hx = s * 0.092, hy = 0.92, th = s < 0 ? 11 : 12, sh = s < 0 ? 13 : 14, ft = s < 0 ? 15 : 16;
  loft(gb, rows.length, na, (i, j) => {
    const [d, rx, zf, zb] = rows[i], a = j / na * TAU, sa = Math.sin(a), ca = Math.cos(a);
    const kz = -0.006 * gauss((d - 0.43) / 0.04);
    const mk = (ex, ez) => [hx + (rx + ex) * sa, hy - d, kz - (ca > 0 ? zf + ez : zb + ez) * ca];
    let w;
    if (d < 0.02) { const u = smooth(-0.1, 0.02, d); w = [[0, 0.55 * (1 - u)], [th, 1 - 0.55 * (1 - u)]]; }
    else if (d < 0.37) w = [[th, 1]];
    else if (d < 0.48) { const u = (d - 0.37) / 0.11; w = [[th, 1 - u], [sh, u]]; }
    else if (d > 0.8) w = [[sh, 0.7], [ft, 0.3]];
    else w = [[sh, 1]];
    const L = clamp(0.064 - (rx + zf + zb) / 3, 0.004, 0.032), t = clamp(d / 0.845, 0, 1);
    return {
      p: mk(0, 0), pf: mk(0.011 * gauss((d - 0.02) / 0.13), 0.004 * gauss(d / 0.13)), ph: mk(0.009 * gauss(d / 0.16), 0.008 * gauss(d / 0.16)),
      lo: [sa * L, 0, -ca * L], uv: [j / na, t], w, part: PART.LEG, t, ao: s * sa < -0.3 && d < 0.12 ? 0.8 : 1,
    };
  }, { cap0: true, cap1: true });
}
const SR = [[0.068, 0.024, 0.05], [0.055, 0.037, 0.082], [0.03, 0.042, 0.1], [-0.02, 0.044, 0.094], [-0.07, 0.047, 0.074], [-0.12, 0.047, 0.057],
  [-0.16, 0.042, 0.047], [-0.185, 0.031, 0.04], [-0.2, 0.016, 0.032]];
function addShoe(gb, D, s) {
  const rows = D.full ? SR : [SR[0], SR[2], SR[4], SR[6], SR[8]], na = D.shoeA, ft = s < 0 ? 15 : 16;
  loft(gb, rows.length, na, (i, j) => {
    const [z, hw, top] = rows[i], b = j / na * TAU, sb = Math.sin(b), cb = Math.cos(b);
    const x = s * 0.092 + s * 0.008 * smooth(0, -0.16, z) + hw * Math.sign(sb) * Math.pow(Math.abs(sb), 0.6);
    const y = Math.max(0, top / 2 + top / 2 * Math.sign(cb) * Math.pow(Math.abs(cb), 0.6));
    return { p: [x, y, z], uv: [j / na, y / top], w: [[ft, 1]], part: PART.SHOE, ao: 1 };
  }, { cap0: true, cap1: true });
}

// ----------------------------------------------------------------------- cabeza
const HC = [0, 1.675, -0.006];
function headPt(a, e, extra = 0) {
  const ce = Math.cos(e), se = Math.sin(e), sa = Math.sin(a), ca = Math.cos(a), aa = Math.abs(a);
  const rx = 0.079, ry = 0.111, rzF = 0.094, rzB = 0.1;
  let x = rx * ce * sa, y = ry * se, z = -(ca > 0 ? rzF : rzB) * ce * ca;
  const low = smooth(0.05, -1.25, e);
  x *= 1 - 0.24 * low * low;                                              // mandíbula
  if (ca < 0) z *= 1 - 0.5 * low; else z *= 1 - 0.1 * low;
  if (ca > 0) z *= 1 - 0.07 * ca * ca * gauss(e / 0.7) - 0.045 * smooth(0.35, 1.2, e) * ca;   // cara plana, frente inclinada
  if (ca < 0) z += 0.012 * -ca * smooth(-0.2, 0.6, e) * (1 - smooth(0.9, 1.5, e));            // occipucio
  x += Math.sign(sa) * 0.004 * gauss((e + 0.05) / 0.25) * gauss((aa - 1.0) / 0.4);           // pómulos
  z += 0.006 * gauss((aa - 0.4) / 0.17) * gauss(e / 0.12) * (ca > 0 ? 1 : 0);                 // cuencas
  z -= 0.003 * gauss((aa - 0.35) / 0.3) * gauss((e - 0.17) / 0.08) * (ca > 0 ? 1 : 0);        // arco superciliar
  z -= 0.004 * gauss(a / 0.4) * gauss((e + 0.47) / 0.15);                                     // boca
  z -= 0.004 * gauss(a / 0.35) * gauss((e + 0.95) / 0.18);                                    // barbilla
  if (extra) {
    let nx = x / (rx * rx), ny = y / (ry * ry), nz = z / (rzB * rzB); const l = Math.hypot(nx, ny, nz) || 1;
    x += nx / l * extra; y += ny / l * extra; z += nz / l * extra;
  }
  return [HC[0] + x, HC[1] + y, HC[2] + z];
}
const faceUV = p => (p[2] > 0.004 ? [-3, -3] : [0.5 + p[0] / 0.2, 0.5 + (p[1] - 1.67) / 0.24]);
function addHead(gb, D) {
  const nLat = D.headLat, nLon = D.headLon;
  loft(gb, nLat, nLon, (i, j) => {
    const e = -Math.PI / 2 + (i + 1) / (nLat + 1) * Math.PI, a = wrapA(j / nLon * TAU);
    const p = headPt(a, e);
    return { p, uv: faceUV(p), w: e < -1.1 ? [[3, 0.3], [4, 0.7]] : [[4, 1]], part: PART.FACE, ao: e < -0.9 ? 0.85 : 1 };
  }, { cap0: true, cap1: true });
  if (!D.full) return;
  // nariz
  const NS = [[1.676, 0.006, 0.001], [1.663, 0.0075, 0.005], [1.65, 0.0095, 0.0105], [1.639, 0.0135, 0.0155], [1.631, 0.0125, 0.0125], [1.625, 0.008, 0.004]];
  loft(gb, NS.length, 8, (i, j) => {
    const [y, hw, pr] = NS[i], th = j / 8 * TAU, e = Math.asin(clamp((y - HC[1]) / 0.114, -1, 1)), zs = headPt(0, e)[2];
    const ct = Math.cos(th);
    const p = [hw * Math.sin(th) * (ct > 0 ? 1 : 0.7), y, zs + (ct > 0 ? -pr * ct : 0.008 * -ct)];
    return { p, uv: faceUV([p[0], p[1], -0.1]), w: [[4, 1]], part: PART.FACE, ao: 1 };
  }, { cap0: true, cap1: true });
  // orejas
  for (const s of [-1, 1]) {
    loft(gb, 5, 7, (i, j) => {
      const e = -Math.PI / 2 + (i + 1) / 6 * Math.PI, a = j / 7 * TAU;
      const p = [s * (0.077 + 0.011 * Math.cos(e) * Math.sin(a)), 1.666 + 0.028 * Math.sin(e), 0.01 - 0.019 * Math.cos(e) * Math.cos(a) + 0.006 * Math.sin(e)];
      return { p, w: [[4, 1]], part: PART.SKIN, ao: 0.88 };
    }, { cap0: true, cap1: true });
  }
}

// ----------------------------------------------------------------------- pelo y sombreros
function hairline(aa) {      // elevación del nacimiento del pelo según el ángulo (0 frente, π nuca)
  const T = [[0, 0.42], [0.55, 0.36], [0.85, 0.22], [1.2, 0.1], [1.55, 0.06], [1.9, -0.18], [2.4, -0.45], [Math.PI, -0.56]];
  for (let k = 0; k + 1 < T.length; k++) if (aa <= T[k + 1][0]) return lerp(T[k][1], T[k + 1][1], smooth(T[k][0], T[k + 1][0], aa));
  return T[T.length - 1][1];
}
const HAIRTK = {
  0: (a, e) => { const aa = Math.abs(a), hl = hairline(aa) + 0.16 * gauss(aa / 0.7); return e > hl ? (0.005 + 0.016 * smooth(0.2, 1.1, e) * (0.6 + 0.4 * smooth(0.0, 0.8, Math.cos(a)))) * smooth(hl, hl + 0.12, e) : -0.004; },
  1: (a, e) => {   // media melena con flequillo ladeado
    const aa = Math.abs(a); let hl = hairline(aa);
    if (aa < 0.9) hl -= 0.1 * gauss((a - 0.35) / 0.35);
    const hem = lerp(hl, -0.82, smooth(0.95, 1.45, aa));
    if (e < hem) return -0.004;
    return (0.014 + 0.012 * smooth(0.2, 1.2, e) + 0.03 * smooth(0.1, -0.8, e) * smooth(1.0, 1.6, aa)) * smooth(hem, hem + 0.12, e);
  },
  2: (a, e) => { const hl = hairline(Math.abs(a)) - 0.04; return e > hl ? (0.006 + 0.006 * smooth(0.4, 1.3, e)) * smooth(hl, hl + 0.1, e) : -0.004; },
  3: (a, e) => {
    const aa = Math.abs(a); let hl = hairline(aa); if (aa < 0.9) hl -= 0.06 * gauss((a + 0.3) / 0.3);
    const hem = lerp(hl, -0.6, smooth(0.95, 1.5, aa));
    return e > hem ? (0.011 + 0.01 * smooth(0.2, 1.2, e) + 0.012 * smooth(0.2, -0.6, e) * smooth(1.0, 1.6, aa)) * smooth(hem, hem + 0.12, e) : -0.004;
  },
  4: (a, e) => { const aa = Math.abs(a), hl = hairline(aa); return e > hl && e < 0.42 && aa > 0.85 ? 0.008 * smooth(hl, hl + 0.1, e) * (1 - smooth(0.25, 0.42, e)) * smooth(0.85, 1.15, aa) : -0.004; },
  // coleta: recogido y tirante hacia atrás (la cola va aparte)
  8: (a, e) => { const hl = hairline(Math.abs(a)) - 0.03; return e > hl ? (0.006 + 0.005 * smooth(0.4, 1.3, e)) * smooth(hl, hl + 0.08, e) : -0.004; },
  // rizado: volumen con bucles (ondulación en ángulo y altura)
  9: (a, e) => {
    const aa = Math.abs(a), hl = hairline(aa) + 0.03 * gauss(aa / 0.6), hem = lerp(hl, -0.35, smooth(1.0, 1.5, aa));
    if (e < hem) return -0.004;
    const curl = 0.5 + 0.25 * Math.sin(a * 13 + 2 * e) * Math.sin(e * 15 + a * 3) + 0.25 * Math.sin(a * 7 - e * 9);
    return (0.016 + 0.014 * smooth(0.0, 1.0, e) + 0.008 * curl) * smooth(hem, hem + 0.1, e);
  },
  // corto con entradas: la línea del pelo retrocede en las sienes y clarea arriba
  10: (a, e) => {
    const aa = Math.abs(a), hl = hairline(aa) + 0.2 * gauss((aa - 0.6) / 0.3) + 0.12 * gauss(aa / 0.35);
    return e > hl ? (0.004 + 0.01 * smooth(0.2, 1.0, e) * (0.5 + 0.5 * smooth(0.6, 1.6, aa))) * smooth(hl, hl + 0.1, e) : -0.004;
  },
};
const capLine = a => 0.2 + 0.12 * Math.cos(a);
const SIDE = (lineFn) => (a, e) => { const hl = hairline(Math.abs(a)), top = lineFn(a) + 0.06; return e > hl && e < top ? 0.009 * smooth(hl, hl + 0.12, e) : -0.004; };
function shell(gb, D, tk, eMin, mask, part = PART.HAIR, wfn) {
  const nLat = D.hairLat, nLon = D.hairLon;
  // Ajustar el primer anillo a la raíz del cabello. Una retícula de latitud
  // constante dejaba escalones de varios centímetros en flequillo y patillas.
  const roots = D.full && part===PART.HAIR && tk(0,1.3)>0 ? Array.from({length:nLon},(_,j)=>{
    const a=wrapA(j/nLon*TAU);
    let lo=eMin, hi=1.3;
    for(let n=0;n<10;n++){const e=(lo+hi)*.5; if(tk(a,e)>0) hi=e; else lo=e;}
    return hi;
  }) : null;
  loft(gb, nLat, nLon, (i, j) => {
    const a=wrapA(j/nLon*TAU);
    const e=roots ? lerp(roots[j]-.018,Math.PI/2,i/(nLat-.5)) : lerp(eMin,Math.PI/2,(i+.5)/nLat);
    const k = tk(a, e), p = headPt(a, e, k);
    return { p, uv: [0.5 + a / TAU, (e + 1) / 2.6], w: wfn ? wfn(p) : [[4, 1]], part, mask, ao: k < 0.002 ? 0.75 : 0.95 + 0.05 * smooth(-0.5, 0.5, e) };
  }, { cap1: true });
}
function curtain(gb, D, mask) {        // melena larga que cae por la espalda
  const nr = D.full ? 7 : 4, m = D.full ? 9 : 5, gm = 1.95, th = 0.014;
  loft(gb, nr, 2 * m, (i, j) => {
    const u = i / (nr - 1), inner = j >= m, k = inner ? 2 * m - 1 - j : j;
    const a = Math.PI - gm + 2 * gm * k / (m - 1), sa = Math.sin(a), ca = Math.cos(a);
    const yb = lerp(1.37, 1.47, smooth(0.3, gm, Math.abs(a - Math.PI)));
    const y = lerp(1.69, yb, u);
    const rx = 0.088 + 0.05 * smooth(1.62, 1.4, y) - (inner ? th : 0), rz = 0.1 + 0.03 * smooth(1.6, 1.4, y) - (inner ? th : 0), cz = 0.0 + 0.025 * smooth(1.62, 1.4, y);
    const wc = smooth(0.3, 1, u) * 0.75;
    return { p: [rx * sa, y, cz - rz * ca], uv: [k / (m - 1), 0.6 + u], w: [[4, 1 - wc], [2, wc]], part: PART.HAIR, mask, ao: inner ? 0.7 : 1 };
  }, { ref: 1 });
}
function sphereAt(gb, c, r, nLat, nLon, spec) {
  loft(gb, nLat, nLon, (i, j) => {
    const e = -Math.PI / 2 + (i + 1) / (nLat + 1) * Math.PI, a = wrapA(j / nLon * TAU);
    const p = [c[0] + r[0] * Math.cos(e) * Math.sin(a), c[1] + r[1] * Math.sin(e), c[2] - r[2] * Math.cos(e) * Math.cos(a)];
    return { p, uv: [j / nLon, (e + 1.6) / 3.2], ...spec(p, e) };
  }, { cap0: true, cap1: true });
}
function lathe(gb, prof, na, rzk, spec, ref) {
  loft(gb, prof.length, na, (i, j) => {
    const [r, y] = prof[i], a = j / na * TAU;
    const p = [r * Math.sin(a), y, -r * rzk * Math.cos(a)];
    return { p, uv: [j / na, i / (prof.length - 1)], ...spec(p, i) };
  }, { ref, center: undefined });
}
// estilo de cabeza (pelo o sombrero) → piezas
function addTop(gb, D, st, mask) {
  const H = { w: [[4, 1]] };
  if (st <= 4 || st >= 8) {
    shell(gb, D, HAIRTK[st], st === 1 ? -1.05 : st === 3 ? -0.95 : st === 9 ? -0.7 : -0.8, mask);
    if (st === 8) {        // cola de caballo con su goma
      const na = D.full ? 8 : 5;
      tube(gb, [[0, 1.745, 0.1], [0, 1.715, 0.135], [0, 1.66, 0.15], [0, 1.6, 0.145], [0, 1.54, 0.132], [0, 1.5, 0.125]], [0.026, 0.03, 0.03, 0.025, 0.016, 0.004], na,
        (i) => ({ w: i < 3 ? [[4, 1]] : [[4, 0.6], [3, 0.4]], part: PART.HAIR, mask, ao: 0.92 }));
      tube(gb, [[0, 1.732, 0.112], [0, 1.722, 0.126]], [0.022], na, () => ({ w: [[4, 1]], part: PART.HAT, mask, ao: 0.9 }));
    }
    if (st === 2) sphereAt(gb, [0, 1.748, 0.088], [0.046, 0.04, 0.038], D.full ? 6 : 4, D.full ? 10 : 6, () => ({ ...H, part: PART.HAIR, mask, ao: 0.95 }));
    if (st === 3) curtain(gb, D, mask);
    return;
  }
  if (st === 5) {         // gorra
    if (D.full) shell(gb, D, SIDE(capLine), -0.8, mask);
    shell(gb, D, (a, e) => { const l = capLine(a); return e > l ? 0.02 * smooth(l, l + 0.04, e) + 0.004 : -0.004; }, -0.2, mask, PART.HAT);
    const n = D.full ? 7 : 4;
    loft(gb, n, 4, (i, j) => {
      const x = lerp(-0.088, 0.088, i / (n - 1)), out = 0.072 * Math.sqrt(Math.max(0, 1 - (x / 0.092) ** 2));
      const z0 = -0.078, zo = z0 - out, y0 = 1.713 + 0.004 * (x / 0.09) ** 2, yo = y0 - 0.012;
      const q = [[z0, y0 + 0.004], [zo, yo + 0.003], [zo, yo - 0.003], [z0, y0 - 0.004]][j];
      return { p: [x * (1 + 0.15 * (q[0] - z0) / -0.072), q[1], q[0]], uv: [i / n, j / 4], w: [[4, 1]], part: PART.HAT, mask, ao: j >= 2 ? 0.7 : 1 };
    }, { cap0: true, cap1: true });
    return;
  }
  if (st === 6) {         // sombrero de paja
    if (D.full) shell(gb, D, HAIRTK[4], -0.8, mask);
    const P = !D.full ? [[0.0, 1.835], [0.095, 1.82], [0.104, 1.735], [0.226, 1.695], [0.104, 1.722]] : [[0.0, 1.835], [0.055, 1.833], [0.088, 1.822], [0.1, 1.8], [0.104, 1.745], [0.108, 1.728], [0.15, 1.722], [0.2, 1.71], [0.226, 1.697],
      [0.226, 1.691], [0.2, 1.703], [0.15, 1.715], [0.108, 1.72], [0.098, 1.72]];
    lathe(gb, P, D.full ? 18 : 8, 1.08, (p, i) => ({ w: [[4, 1]], part: PART.HAT, mask, ao: i >= (D.full ? 9 : 4) ? 0.72 : 1 }), D.full ? 3 : 1);
    return;
  }
  if (st === 7) {         // boina
    if (D.full) shell(gb, D, SIDE(() => 0.2), -0.8, mask);
    loft(gb, D.full ? 6 : 3, D.full ? 16 : 8, (i, j) => {
      const n = D.full ? 6 : 3, e = -Math.PI / 2 + (i + 1) / (n + 1) * Math.PI, a = j / (D.full ? 16 : 8) * TAU;
      const x = 0.104 * Math.cos(e) * Math.sin(a), z = -0.112 * Math.cos(e) * Math.cos(a);
      const p = [x + 0.012, 1.768 + 0.034 * Math.sin(e) - 0.018 * (x / 0.1), z + 0.008];
      return { p, uv: [j / 16, i / n], w: [[4, 1]], part: PART.HAT, mask, ao: e < -0.5 ? 0.75 : 1 };
    }, { cap0: true, cap1: true });
    tube(gb, [[0.012, 1.8, 0.008], [0.014, 1.818, 0.006]], [0.004, 0.002], 4, () => ({ w: [[4, 1]], part: PART.HAT, mask }));
  }
}

// ----------------------------------------------------------------------- prendas y complementos
function skirtRing(a, y, v) {
  const pt = pushOut(torsoPt(a, Math.max(y, 0.85), v), 0.012);
  const t = clamp((0.98 - y) / 0.45, 0, 1), rx = lerp(0.17, 0.218, t), zf = lerp(0.1, 0.165, t), zb = lerp(0.122, 0.17, t);
  const s = Math.sin(a), c = Math.cos(a), pc = [rx * s, y, c > 0 ? -zf * c : -zb * c];
  return Math.hypot(pt[0], pt[2]) > Math.hypot(pc[0], pc[2]) && y > 0.85 ? [pt[0], y, pt[2]] : pc;
}
function skirtW(a, y, p) {
  if (y > 0.98) return torsoW(y);
  const u = smooth(0.97, 0.55, y), ff = Math.pow(Math.max(0, Math.cos(a)), 0.7), wt = u * (0.2 + 0.62 * ff);
  if (Math.abs(p[0]) < 0.03) return [[0, 1 - wt], [11, wt / 2], [12, wt / 2]];
  return [[0, 1 - wt], [p[0] < 0 ? 11 : 12, wt]];
}
function addSkirt(gb, D) {
  const ys = D.full ? [1.06, 1.0, 0.94, 0.88, 0.8, 0.71, 0.62, 0.54] : [1.06, 0.94, 0.8, 0.54], na = D.tA;
  for (const inner of D.full ? [false, true] : [false]) {
    loft(gb, ys.length, na, (i, j) => {
      const y = ys[i], a = wrapA(j / na * TAU), u = smooth(0.97, 0.54, y), m = inner ? -0.004 : 0;
      const p = pushOut(skirtRing(a, y, 0), m), pf = pushOut(skirtRing(a, y, 1), m), ph = pushOut(skirtRing(a, y, 2), m);
      const r = Math.hypot(p[0], p[2]) || 1;
      return { p, pf, ph, lo: [p[0] / r * 0.035 * u, -0.17 * u, p[2] / r * 0.035 * u], uv: [0.5 + a / TAU, u], w: skirtW(a, y, p), part: PART.SKIRT, mask: MB.skirt, t: u, ao: inner ? 0.6 : 1 };
    }, { open: false, inward: inner });
  }
}
function addApron(gb, D) {
  const ys = D.full ? [1.04, 0.96, 0.86, 0.75, 0.64] : [1.04, 0.86, 0.64], m = D.full ? 9 : 5, A0 = 0.95;
  loft(gb, ys.length, 2 * m, (i, j) => {
    const y = ys[i], inner = j >= m, k = inner ? 2 * m - 1 - j : j, a = lerp(-A0, A0, k / (m - 1));
    const off = inner ? 0.004 : 0.011, u = smooth(0.97, 0.54, y);
    const p = pushOut(skirtRing(a, y, 0), off), pf = pushOut(skirtRing(a, y, 1), off), ph = pushOut(skirtRing(a, y, 2), off);
    const r = Math.hypot(p[0], p[2]) || 1;
    return { p, pf, ph, lo: [p[0] / r * 0.035 * u, -0.12 * u, p[2] / r * 0.035 * u], uv: [k / (m - 1), u], w: skirtW(a, y, p), part: PART.APRON, mask: MB.apron, t: u, ao: inner ? 0.7 : 1 };
  }, { ref: 1 });
}
function strapPath(gb, D, path, r, mask, part = PART.ACC) {
  const P0 = path.map(q => (q.p ? q.p : pushOut(torsoPt(q[0], q[1], 0), 0.008, q[2] || 0)));
  const P1 = path.map(q => (q.p ? q.pf || q.p : pushOut(torsoPt(q[0], q[1], 1), 0.008, q[2] || 0)));
  const P2 = path.map(q => (q.p ? q.p : pushOut(torsoPt(q[0], q[1], 2), 0.008, q[2] || 0)));
  const ids = tube(gb, P0, [r], D.full ? 4 : 3, (i, j, P) => {
    const y = P0[i][1];
    return { pf: [P[0] + P1[i][0] - P0[i][0], P[1] + P1[i][1] - P0[i][1], P[2] + P1[i][2] - P0[i][2]], ph: [P[0] + P2[i][0] - P0[i][0], P[1], P[2] + P2[i][2] - P0[i][2]], w: torsoW(y), part, mask, ao: 0.9 };
  });
  return ids;
}
function addBag(gb, D) {
  const c = [-0.207, 0.965, 0.0];
  roundBox(gb, c, 0.06, 0.19, 0.25, D.full ? 10 : 6, D.full ? 5 : 3, p => ({ pf: [p[0] - 0.017, p[1], p[2]], ph: [p[0] - 0.02, p[1], p[2]], w: [[0, 0.75], [1, 0.25]], part: PART.ACC, mask: MB.bag, ao: 1 }), { taperZ: -0.1 });
  if (D.full) strapPath(gb, D, [{ p: [-0.205, 1.06, -0.1], pf: [-0.222, 1.06, -0.1] }, [-1.05, 1.22], [-0.95, 1.37], [-Math.PI / 2, 1.49, 0.006], [-2.25, 1.37], [-2.15, 1.22], { p: [-0.205, 1.06, 0.1], pf: [-0.222, 1.06, 0.1] }], 0.007, MB.bag);
}
function addBackpack(gb, D) {
  roundBox(gb, [0, 1.235, 0.165], 0.27, 0.36, 0.12, D.full ? 10 : 6, D.full ? 5 : 3, p => ({ ph: [p[0], p[1], p[2] + 0.02], w: p[1] > 1.2 ? [[2, 1]] : [[2, 0.7], [1, 0.3]], part: PART.ACC, mask: MB.backpack, ao: 1 }), { taperZ: 0.15 });
  if (D.full) for (const s of [-1, 1]) strapPath(gb, D, [{ p: [s * 0.075, 1.4, 0.12] }, [s * (Math.PI - 0.5), 1.45], [s * 1.45, 1.488, 0.008], [s * 0.78, 1.4], [s * 0.86, 1.22], [s * 1.25, 1.1], { p: [s * 0.13, 1.08, 0.12] }], 0.011, MB.backpack);
}
function addCollar(gb, D) {
  const R = [[1.462, 0.074, 0.008], [1.49, 0.07, 0.01], [1.515, 0.064, 0.012]], na = D.tA;
  for (const inner of [false]) loft(gb, 3, na, (i, j) => {
    const [y, r0, cz] = R[i], a = j / na * TAU, r = r0 - (inner ? 0.004 : 0), sa = Math.sin(a), ca = Math.cos(a);
    const open = ca > 0.85 ? (ca - 0.85) * 0.25 : 0;
    return { p: [r * sa, y - open * (i === 2 ? 1 : 0), cz - r * ca], w: i === 2 ? [[2, 0.7], [3, 0.3]] : [[2, 1]], part: PART.COLLAR, mask: MB.collar, ao: inner ? 0.7 : 1 };
  }, { inward: inner });
}
function addBread(gb, D) {
  if (!D.full) return;
  const x = -0.181, hd = 9;
  roundBox(gb, [x, 0.69, -0.012], 0.055, 0.2, 0.13, D.full ? 8 : 5, 3, () => ({ w: [[hd, 1]], part: PART.BREAD, mask: MB.bread, ao: 1, uv: [0, 0] }));
  tube(gb, [[x, 0.7, -0.035], [x + 0.004, 0.86, -0.075], [x + 0.006, 0.92, -0.09]], [0.021, 0.02, 0.013], D.full ? 6 : 4, () => ({ w: [[hd, 1]], part: PART.BREAD, mask: MB.bread, uv: [1, 1], ao: 1 }));
}
// bolsa de la compra (plástico) colgando de la mano izquierda, con asas y algo de bulto
function addShopBag(gb, D) {
  const x = -0.183, hd = 9, mask = MB.shop, part = PART.PLASTIC;
  const n = D.full ? 6 : 4, na = D.full ? 10 : 6;
  // cuerpo: sección que se ensancha y se redondea abajo (fruta, botellas…)
  loft(gb, n, na, (i, j) => {
    const u = i / (n - 1), y = lerp(0.79, 0.5, u), a = j / na * TAU;
    const hw = lerp(0.012, 0.075, smooth(0, 0.45, u)) * (1 - 0.25 * smooth(0.8, 1, u)), hd2 = lerp(0.03, 0.15, smooth(0, 0.4, u)) * (1 - 0.2 * smooth(0.8, 1, u));
    const bump = 1 + 0.08 * Math.sin(a * 3 + u * 5) * smooth(0.3, 0.7, u);
    return { p: [x + hw * Math.sin(a) * bump, y, -0.01 - hd2 * Math.cos(a) * bump], uv: [j / na, u], w: [[hd, 1]], part, mask, t: u, ao: u > 0.9 ? 0.8 : 1 };
  }, { cap1: true });
  if (D.full) for (const s of [-1, 1]) tube(gb, [[x, 0.79, -0.01 + s * 0.03], [x, 0.835, -0.01 + s * 0.012], [x, 0.85, -0.01]], [0.005], 4, () => ({ w: [[hd, 1]], part, mask, t: 0, ao: 0.9 }));
}
// móvil en la mano derecha (se ve solo cuando la pose lo pide: PHONE_I)
function addPhone(gb, D) {
  roundBox(gb, [0.152, 0.79, -0.03], 0.011, 0.14, 0.068, D.full ? 8 : 4, 3, p => ({ w: [[10, 1]], part: PART.PHONE, ao: 1, uv: [p[0] < 0.152 ? 1 : 0, 0] }));
}
// andador de aluminio: asas a la altura de las manos (hueso libre en la mano derecha, como el carrito)
function addWalker(gb, D) {
  const w = [[17, 1]], na = D.full ? 6 : 3, m = { w, part: PART.METAL, mask: MB.walker, uv: [2, 2] };
  const X0 = -0.178, hw = 0.27;      // centrado entre las dos manos
  for (const s of [-1, 1]) {
    const cx = X0 + s * hw;
    tube(gb, [[cx, 0, 0.02], [cx, -0.02, -0.05], [cx, -0.86, -0.12]], [0.012], na, () => m);
    tube(gb, [[cx, 0, 0.02], [cx, -0.86, 0.2]], [0.012], na, () => m);
    tube(gb, [[cx, -0.5, -0.09], [cx, -0.5, 0.13]], [0.009], na, () => m);
    roundBox(gb, [cx, 0.0, 0.0], 0.032, 0.032, 0.11, na, 3, () => ({ w, part: PART.METAL, mask: MB.walker, ao: 0.9, uv: [0, 0] }));
    for (const z of [-0.12, 0.2]) roundBox(gb, [cx, -0.86, z], 0.03, 0.025, 0.04, 4, 3, () => ({ w, part: PART.METAL, mask: MB.walker, ao: 0.8, uv: [0, 0] }));
  }
  tube(gb, [[X0 - hw, -0.3, -0.08], [X0 + hw, -0.3, -0.08]], [0.01], na, () => m);
}
// complementos en el espacio del hueso libre (17): asa en el origen
function addCart(gb, D) {
  const w = [[17, 1]], na = D.full ? 6 : 3;
  tube(gb, [[-0.16, 0, 0], [0.16, 0, 0]], [0.013], na, () => ({ w, part: PART.METAL, mask: MB.cart }));
  for (const s of [-1, 1]) tube(gb, [[s * 0.15, 0, 0], [s * 0.15, -0.3, 0.035], [s * 0.15, -0.86, 0.035]], [0.009], na, () => ({ w, part: PART.METAL, mask: MB.cart }));
  roundBox(gb, [0, -0.52, 0.1], 0.3, 0.5, 0.2, D.full ? 10 : 6, D.full ? 5 : 3, p => ({ w, part: PART.CART, mask: MB.cart, ao: 1 }));
  for (const s of [-1, 1]) {
    const n = D.full ? 12 : 5;
    loft(gb, 2, n, (i, j) => {
      const a = j / n * TAU; return { p: [s * (0.165 + i * 0.03), -0.86 + 0.075 * Math.cos(a), 0.035 + 0.075 * Math.sin(a)], w, part: PART.METAL, mask: MB.cart, ao: 0.8 };
    }, { cap0: true, cap1: true });
  }
}
function addCane(gb, D) {
  const w = [[17, 1]];
  tube(gb, [[0, -1, 0], [0, -0.5, 0], [0, 0, 0], [0, 0.03, -0.012], [0, 0.038, -0.045], [0, 0.022, -0.07], [0, 0.0, -0.074]], [0.011], D.full ? 6 : 4, () => ({ w, part: PART.WOOD, mask: MB.cane }));
}

// ----------------------------------------------------------------------- ensamblado por nivel de detalle
const DET = [
  { full: false, tA: 8, neckA: 5, limbA: 5, legA: 6, handA: 4, shoeA: 4, headLon: 8, headLat: 6, hairLon: 7, hairLat: 4 },
  { full: true, tA: 12, neckA: 7, limbA: 7, legA: 8, handA: 5, shoeA: 6, headLon: 14, headLat: 11, hairLon: 14, hairLat: 8 },
  { full: true, tA: 22, neckA: 12, limbA: 12, legA: 13, handA: 9, shoeA: 11, headLon: 22, headLat: 16, hairLon: 22, hairLat: 14 },
  // 3: muy lejos (multitud a más de LOD.peopleShadow m): pocas caras, sin sombra
  { full: false, tA: 5, neckA: 3, limbA: 4, legA: 4, handA: 3, shoeA: 3, headLon: 6, headLat: 4, hairLon: 5, hairLat: 3 },
];
const GEO = {};
export function geometries(detail = 1) {
  if (GEO[detail]) return GEO[detail];
  const D = DET[detail], gb = new GB();
  addTorso(gb, D); addNeck(gb, D); addHead(gb, D);
  for (const s of [-1, 1]) { addArm(gb, D, s); addHand(gb, D, s); addLeg(gb, D, s); addShoe(gb, D, s); }
  if (D.full) addCollar(gb, D);
  const lo = !D.full;                 // detalle 0 y 3: complementos y pelo en la misma malla del cuerpo
  const gx = detail === 0 ? gb : new GB();             // detalle 3 (muy lejos): sin complementos
  addSkirt(gx, D); addApron(gx, D); addBag(gx, D); addBackpack(gx, D); addCart(gx, D); addCane(gx, D); addBread(gx, D);
  addShopBag(gx, D); addWalker(gx, D); addPhone(gx, D);
  const tops = [];
  if (lo) for (let st = 0; st < NTOP; st++) addTop(gb, D, st, HB + st);
  else for (let st = 0; st < NTOP; st++) { const g = new GB(); addTop(g, D, st, 0); tops.push(g.geo()); }
  return (GEO[detail] = { body: gb.geo(), extras: lo ? null : gx.geo(), tops });
}

// ======================================================================= caras (atlas en canvas)
// A: R cejas/barba (color del pelo), G trazos oscuros, B blanco de los ojos.  B: R labios/colorete, G sombreado.
const FACES = [
  { m: 1 }, { m: 1, beard: 1 }, { m: 1, beard: 2 }, { m: 1, beard: 3 },
  { f: 1 }, { f: 1, lip: 1 }, { f: 1, lash: 1, lip: 0.8 }, { f: 1, freck: 1 },
  { m: 1, old: 1, beard: 3 }, { m: 1, old: 1, glass: 1 }, { f: 1, old: 1 }, { f: 1, old: 1, glass: 1 },
  { m: 1, kid: 1 }, { f: 1, kid: 1 }, { m: 1, glass: 1, beard: 1 }, { f: 1, glass: 1, lip: 0.6 },
];
export const FACE_SETS = { m: [0, 1, 2, 3, 14], f: [4, 5, 6, 7, 15], om: [8, 9, 3, 2], of: [10, 11], km: [12], kf: [13], tm: [0, 12], tf: [4, 7, 13] };
let FACETEX = null;
function faceTextures() {
  if (FACETEX) return FACETEX;
  const S = 256, N = 4;
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S * N; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, S * N, S * N); return [c, g]; };
  const [cA, A] = mk(), [cB, B] = mk();
  FACES.forEach((F, idx) => {
    const ox = (idx % N) * S, oy = (N - 1 - Math.floor(idx / N)) * S;
    const X = xm => ox + (0.5 + xm / 0.2) * S, Y = ym => oy + (1 - (0.5 + (ym - 1.67) / 0.24)) * S;
    for (const g of [A, B]) { g.save(); g.beginPath(); g.rect(ox, oy, S, S); g.clip(); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round'; g.lineJoin = 'round'; }
    const col = (r, gg, b) => `rgb(${r},${gg},${b})`;
    const blur = (g, px) => { g.filter = px ? `blur(${px}px)` : 'none'; };
    const kid = F.kid, old = F.old, fem = F.f;
    const eW = (kid ? 0.0135 : fem ? 0.0128 : 0.012) * 1280, eH = (kid ? 0.0062 : fem ? 0.0056 : 0.0049) * 1067;
    // sombreado general: cuencas, lados de la nariz, bajo la nariz y el labio, surcos
    blur(B, 5); B.fillStyle = col(0, old ? 80 : 55, 0);
    for (const s of [-1, 1]) { B.beginPath(); B.ellipse(X(s * 0.03), Y(1.678), eW * 1.25, eH * 2.0, 0, 0, TAU); B.fill(); }
    blur(B, 2.5); B.strokeStyle = col(0, 60, 0); B.lineWidth = 3;
    for (const s of [-1, 1]) { B.beginPath(); B.moveTo(X(s * 0.011), Y(1.668)); B.quadraticCurveTo(X(s * 0.012), Y(1.65), X(s * 0.016), Y(1.637)); B.stroke(); }
    B.fillStyle = col(0, 70, 0); B.beginPath(); B.ellipse(X(0), Y(1.627), 0.014 * 1280, 0.004 * 1067, 0, 0, TAU); B.fill();
    B.fillStyle = col(0, 50, 0); B.beginPath(); B.ellipse(X(0), Y(1.595), 0.014 * 1280, 0.005 * 1067, 0, 0, TAU); B.fill();
    if (!kid) {
      B.strokeStyle = col(0, old ? 120 : 45, 0); B.lineWidth = old ? 4 : 3;
      for (const s of [-1, 1]) { B.beginPath(); B.moveTo(X(s * 0.018), Y(1.642)); B.quadraticCurveTo(X(s * 0.03), Y(1.622), X(s * 0.028), Y(1.6)); B.stroke(); }
    }
    if (old) {
      for (const s of [-1, 1]) { B.beginPath(); B.ellipse(X(s * 0.031), Y(1.661), eW * 0.9, eH * 0.6, 0, 0, Math.PI); B.stroke(); }
      blur(A, 0.6); A.strokeStyle = col(0, 55, 0); A.lineWidth = 1.2;
      for (const yy of [1.712, 1.722, 1.732]) { A.beginPath(); A.moveTo(X(-0.032), Y(yy)); A.quadraticCurveTo(X(0), Y(yy + 0.003), X(0.032), Y(yy)); A.stroke(); }
      for (const s of [-1, 1]) for (const k of [-1, 0, 1]) { A.beginPath(); A.moveTo(X(s * 0.047), Y(1.672 + k * 0.003)); A.lineTo(X(s * 0.055), Y(1.672 + k * 0.006)); A.stroke(); }
    }
    // colorete y labios
    blur(B, 7);
    if (fem || kid) { B.fillStyle = col(kid ? 70 : 55, 0, 0); for (const s of [-1, 1]) { B.beginPath(); B.arc(X(s * 0.042), Y(1.642), 0.014 * 1280, 0, TAU); B.fill(); } }
    blur(B, 0.8);
    const mw = (kid ? 0.017 : fem ? 0.021 : 0.022) * 1280, my = Y(1.612), lipV = F.lip ? Math.round(150 + 105 * F.lip) : fem ? 135 : 110;
    B.fillStyle = col(lipV, 0, 0);
    B.beginPath(); B.moveTo(X(0) - mw, my); B.quadraticCurveTo(X(0) - mw * 0.5, my - (fem ? 6 : 4.5), X(0) - mw * 0.12, my - (fem ? 5 : 3.5));
    B.lineTo(X(0), my - (fem ? 4 : 3)); B.lineTo(X(0) + mw * 0.12, my - (fem ? 5 : 3.5)); B.quadraticCurveTo(X(0) + mw * 0.5, my - (fem ? 6 : 4.5), X(0) + mw, my);
    B.quadraticCurveTo(X(0), my + (fem ? 9 : 7), X(0) - mw, my); B.fill();
    blur(A, 0.5); A.strokeStyle = col(0, 150, 0); A.lineWidth = 1.6;
    A.beginPath(); A.moveTo(X(0) - mw * 0.95, my - 0.5); A.quadraticCurveTo(X(0), my + 1.5, X(0) + mw * 0.95, my - 0.5); A.stroke();
    // nariz: aletas
    A.fillStyle = col(0, 110, 0); for (const s of [-1, 1]) { A.beginPath(); A.ellipse(X(s * 0.0075), Y(1.632), 2.6, 1.6, s * 0.3, 0, TAU); A.fill(); }
    // ojos
    for (const s of [-1, 1]) {
      const cx = X(s * 0.031), cy = Y(1.672), tilt = s * (fem ? 1.0 : 0.5);
      const almond = g => { g.beginPath(); g.moveTo(cx - eW, cy + tilt * (s < 0 ? -1 : 1) * 0); g.quadraticCurveTo(cx - eW * 0.1, cy - eH * 2.0, cx + eW, cy - 0.5); g.quadraticCurveTo(cx + eW * 0.1, cy + eH * 1.5, cx - eW, cy); g.closePath(); };
      blur(A, 0.6); A.fillStyle = col(0, 0, 230); almond(A); A.fill();
      A.save(); almond(A); A.clip(); blur(A, 0.4);
      A.fillStyle = col(0, 145, 0); A.beginPath(); A.arc(cx - s * 0.45, cy - eH * 0.18, eH * 1.12, 0, TAU); A.fill();
      A.fillStyle = col(0, 110, 0); A.beginPath(); A.arc(cx - s * 0.45, cy - eH * 0.18, eH * 0.55, 0, TAU); A.fill();
      A.restore();
      // Reflejo corneal en el canal azul libre del segundo atlas.
      B.save(); almond(B); B.clip(); blur(B,.32); B.fillStyle=col(0,0,220);
      B.beginPath(); B.arc(cx-2.25,cy-2.65,1.65,0,TAU); B.fill(); B.restore();
      A.strokeStyle = col(0, 235, 0); A.lineWidth = fem ? (F.lash ? 3.4 : 2.6) : 2.1;
      A.beginPath(); A.moveTo(cx - eW * 1.02, cy + 0.3); A.quadraticCurveTo(cx - eW * 0.1, cy - eH * 2.0, cx + eW * 1.02, cy - 0.5); A.stroke();
      if (F.lash) { A.beginPath(); A.moveTo(cx + s * eW * 0.95, cy - 0.8); A.lineTo(cx + s * eW * 1.3, cy - eH * 1.0); A.stroke(); }
      A.strokeStyle = col(0, 80, 0); A.lineWidth = 1;
      A.beginPath(); A.moveTo(cx - eW * 0.8, cy + eH * 0.75); A.quadraticCurveTo(cx, cy + eH * 1.45, cx + eW * 0.85, cy + eH * 0.3); A.stroke();
      // ceja
      blur(A, 0.7); A.strokeStyle = col(old ? 170 : fem ? 200 : 235, 0, 0); A.lineWidth = kid ? 2.6 : fem ? 3 : 4.6;
      const bx0 = X(s * 0.014), bx1 = X(s * 0.05), by = Y(fem ? 1.694 : 1.691);
      A.beginPath(); A.moveTo(bx0, by + 1); A.quadraticCurveTo((bx0 + bx1) / 2, by - (fem ? 6 : 4), bx1, by + 3); A.stroke();
      blur(B, 2); B.strokeStyle = col(0, 70, 0); B.lineWidth = 2;
      B.beginPath(); B.moveTo(cx - eW * 0.9, cy - eH * 2.2); B.quadraticCurveTo(cx, cy - eH * 3.3, cx + eW * 0.9, cy - eH * 2.0); B.stroke();
    }
    // barba / bigote (en un lienzo aparte para recortar la boca)
    if (F.beard) {
      const t = document.createElement('canvas'); t.width = t.height = S; const g = t.getContext('2d');
      const x = xm => (0.5 + xm / 0.2) * S, y = ym => (1 - (0.5 + (ym - 1.67) / 0.24)) * S;
      g.fillStyle = col(F.beard === 1 ? 95 : 225, 0, 0); g.filter = `blur(${F.beard === 1 ? 3 : 2}px)`;
      if (F.beard <= 2) {
        g.beginPath(); g.moveTo(x(-0.072), y(1.665)); g.lineTo(x(-0.068), y(1.61)); g.quadraticCurveTo(x(-0.05), y(1.56), x(0), y(1.552));
        g.quadraticCurveTo(x(0.05), y(1.56), x(0.068), y(1.61)); g.lineTo(x(0.072), y(1.665)); g.lineTo(x(0.06), y(1.66)); g.quadraticCurveTo(x(0.048), y(1.628), x(0.03), y(1.627));
        g.quadraticCurveTo(x(0.012), y(1.631), x(0), y(1.63)); g.quadraticCurveTo(x(-0.012), y(1.631), x(-0.03), y(1.627)); g.quadraticCurveTo(x(-0.048), y(1.628), x(-0.06), y(1.66)); g.closePath(); g.fill();
        if (F.beard === 1) { g.filter = 'none'; g.globalCompositeOperation = 'destination-out'; for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(0,0,0,${0.5 * Math.random()})`; g.fillRect(Math.random() * S, Math.random() * S, 1.5, 1.5); } g.globalCompositeOperation = 'source-over'; }
      }
      g.filter = 'blur(1px)'; g.fillStyle = col(F.beard === 1 ? 120 : 235, 0, 0);
      if (F.beard >= 2) { g.beginPath(); g.moveTo(x(-0.026), y(1.611)); g.quadraticCurveTo(x(-0.02), y(1.628), x(0), y(1.627)); g.quadraticCurveTo(x(0.02), y(1.628), x(0.026), y(1.611)); g.quadraticCurveTo(x(0), y(1.619), x(-0.026), y(1.611)); g.fill(); }
      g.globalCompositeOperation = 'destination-out'; g.filter = 'blur(1px)'; g.fillStyle = '#000';
      g.beginPath(); g.ellipse(x(0), y(1.6105), 0.019 * 1280, 0.0042 * 1067, 0, 0, TAU); g.fill();
      A.filter = 'none'; A.drawImage(t, ox, oy);
    }
    if (F.freck) { blur(A, 0.3); A.fillStyle = col(0, 40, 0); for (let k = 0; k < 40; k++) { const s = Math.random() < 0.5 ? -1 : 1; A.beginPath(); A.arc(X(s * (0.015 + Math.random() * 0.04)), Y(1.635 + Math.random() * 0.025), 1.1, 0, TAU); A.fill(); } }
    if (F.glass) {
      blur(A, 0.4); A.strokeStyle = col(0, 240, 0); A.lineWidth = 2.4;
      for (const s of [-1, 1]) { const cx = X(s * 0.031), cy = Y(1.671); A.beginPath(); A.roundRect(cx - 0.019 * 1280, cy - 0.0115 * 1067, 0.038 * 1280, 0.022 * 1067, 7); A.stroke(); A.beginPath(); A.moveTo(X(s * 0.05), Y(1.675)); A.lineTo(X(s * 0.074), Y(1.678)); A.stroke(); }
      A.beginPath(); A.moveTo(X(-0.012), Y(1.673)); A.quadraticCurveTo(X(0), Y(1.678), X(0.012), Y(1.673)); A.stroke();
    }
    for (const g of [A, B]) { g.filter = 'none'; g.restore(); }
  });
  const tex = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; return t; };
  return (FACETEX = { A: tex(cA), B: tex(cB) });
}

// ======================================================================= material (skinning en el shader)
const VHEAD = /* glsl */`
uniform highp sampler2D peData;
attribute float aRow;
attribute vec4 aBi; attribute vec4 aBw; attribute vec4 aInfo;
attribute vec3 aFem; attribute vec3 aHeavy; attribute vec3 aLoose; attribute vec2 aUvP;
flat varying float vPeRow; flat varying float vPePart;
varying vec3 vPeLoc; varying vec3 vPeUv; varying float vPeAO;
vec4 peTx(int x, int r) { return texelFetch(peData, ivec2(x, r), 0); }
void peSkin(int r, out vec4 a0, out vec4 a1, out vec4 a2) {
  a0 = vec4(0.0); a1 = vec4(0.0); a2 = vec4(0.0);
  int pt = int(aInfo.x + 0.5);
  // sentado: la falda pasa de la pelvis a los muslos (queda sobre el regazo)
  float sm = (pt == 7 || pt == 13) ? peTx(70, r).x * smoothstep(0.1, 0.55, aInfo.z) : 0.0;
  int th = (position.x < 0.0 ? 11 : 12) * 3;
  for (int k = 0; k < 4; k++) {
    float w = aBw[k];
    if (w > 0.0) {
      int b = int(aBi[k] + 0.5) * 3;
      if (b == 0 && sm > 0.0) { float wt = w * sm; a0 += wt * peTx(th, r); a1 += wt * peTx(th + 1, r); a2 += wt * peTx(th + 2, r); w -= wt; }
      a0 += w * peTx(b, r); a1 += w * peTx(b + 1, r); a2 += w * peTx(b + 2, r);
    }
  }
}
`;
const V_NORMAL = /* glsl */`
int peR = int(aRow + 0.5);
vec4 pa0, pa1, pa2; peSkin(peR, pa0, pa1, pa2);
#define PE_SKINNED
vec3 objectNormal = vec3(dot(pa0.xyz, normal), dot(pa1.xyz, normal), dot(pa2.xyz, normal));
`;
const V_POS = /* glsl */`
#ifndef PE_SKINNED
int peR = int(aRow + 0.5);
vec4 pa0, pa1, pa2; peSkin(peR, pa0, pa1, pa2);
#endif
vec4 pq0 = peTx(66, peR), pq1 = peTx(67, peR), pq3 = peTx(69, peR);
int pePart = int(aInfo.x + 0.5);
vec3 pp = position + aFem * pq3.x + aHeavy * pq3.y;
bool peSk = pePart == 7 || pePart == 13;
float peLim = pePart == 3 ? pq0.w : (pePart == 4 ? pq1.x : (peSk ? 2.0 : -1.0));
if (aInfo.z <= peLim + 0.012) pp += aLoose * (peSk ? pq3.w : pq3.z);
vec3 transformed = vec3(dot(pa0.xyz, pp) + pa0.w, dot(pa1.xyz, pp) + pa1.w, dot(pa2.xyz, pp) + pa2.w);
int peBit = int(aInfo.y + 0.5);
if (peBit > 0 && ((int(pq0.x + 0.5) >> (peBit - 1)) & 1) == 0) transformed = vec3(0.0);
if (pePart == 16 && peTx(70, peR).y < 0.5) transformed = vec3(0.0);
vPeRow = aRow; vPePart = aInfo.x; vPeLoc = position; vPeUv = vec3(aUvP, aInfo.z); vPeAO = aInfo.w;
`;
const FHEAD = /* glsl */`
uniform highp sampler2D peData; uniform sampler2D peFaceA; uniform sampler2D peFaceB;
flat varying float vPeRow; flat varying float vPePart;
varying vec3 vPeLoc; varying vec3 vPeUv; varying float vPeAO;
int peRw;
vec3 peC(int i) { return texelFetch(peData, ivec2(54 + i, peRw), 0).rgb; }
vec4 peP(int i) { return texelFetch(peData, ivec2(66 + i, peRw), 0); }
float peHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float peNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(peHash(i), peHash(i + vec2(1.0, 0.0)), f.x), mix(peHash(i + vec2(0.0, 1.0)), peHash(i + vec2(1.0, 1.0)), f.x), f.y); }
vec3 pePattern(int st, vec3 c, vec3 c2, float h, float y) {
  if (st == 3) return mix(c, c2, step(0.55, fract(y * 19.0)));
  if (st == 4) { float a = step(0.5, fract(y * 11.0)), b = step(0.5, fract(h * 11.0)); vec3 r = mix(c, c2, 0.5 * (a + b));
    float th = step(0.92, fract(y * 33.0)) + step(0.92, fract(h * 33.0)); return r * (1.0 - 0.1 * min(th, 1.0)); }
  if (st == 5) { vec2 q = vec2(h, y) * 24.0; q.x += 0.5 * floor(q.y); vec2 f = fract(q) - 0.5;
    float pet = length(f) - 0.2 - 0.06 * cos(5.0 * atan(f.y, f.x)); vec3 r = mix(c, c2, smoothstep(0.03, -0.01, pet));
    r = mix(r, vec3(0.95, 0.8, 0.3), smoothstep(0.07, 0.05, length(f)));
    vec2 g = fract(q + 0.5) - 0.5; return mix(r, mix(c, vec3(0.25, 0.45, 0.22), 0.6), smoothstep(0.08, 0.05, length(g * vec2(1.0, 2.2)))); }
  if (st == 9) return mix(c, c2, step(0.75, fract(h * 26.0)));
  if (st == 10) { vec2 q = vec2(h, y) * 17.0; q.x += 0.5 * floor(q.y); return mix(c, c2, smoothstep(0.24, 0.2, length(fract(q) - 0.5))); }
  if (st == 7) return c * (0.9 + 0.1 * step(0.5, fract(y * 90.0)));
  return c;
}
`;
const F_COLOR = /* glsl */`
peRw = int(vPeRow + 0.5);
int pePt = int(vPePart + 0.5);
vec3 pL = vPeLoc;
vec3 peSk = peC(0);
vec3 peCol = peSk; float peRough = 0.85; float fab = 1.0;
vec4 q0 = peP(0), q1 = peP(1), q2 = peP(2);
int topSt = int(q0.z + 0.5), botSt = int(q1.z + 0.5);
int uni = int(texelFetch(peData, ivec2(71, peRw), 0).x + 0.5);
const vec3 peRefl = vec3(0.74, 0.76, 0.78);
bool peRefOn = false;
bool peFront = pL.z < 0.0;
if (pePt == 0) { peCol = peSk; peRough = 0.6; fab = 0.0; }
else if (pePt == 1) {
  peRough = 0.58; fab = 0.0; peCol = peSk;
  vec2 uv = vPeUv.xy;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
    float fi = q0.y; vec2 cell = vec2(mod(fi, 4.0), floor(fi / 4.0));
    vec2 a = (cell + uv) / 4.0;
    vec3 m1 = texture2D(peFaceA, a).rgb, m2 = texture2D(peFaceB, a).rgb;
    peCol = peSk * (1.0 - 0.42 * m2.g);
    vec3 lip = mix(peSk * vec3(0.8, 0.52, 0.5), vec3(0.6, 0.08, 0.13), smoothstep(0.62, 0.95, m2.r));
    peCol = mix(peCol, lip, min(1.0, m2.r * 1.7));
    peCol = mix(peCol, vec3(0.9, 0.88, 0.84), m1.b * 0.92);
    peCol = mix(peCol, peC(1) * 0.55 + vec3(0.02), m1.r);
    peCol = mix(peCol, vec3(0.035, 0.023, 0.019), m1.g);
    peCol += m2.b * vec3(0.82,0.87,0.91);
    // Las gafas, las cejas y la nariz quedan fuera de la zona de los párpados.
    vec2 motion = peP(4).zw;
    if (motion.x > 0.001) {
      vec2 eye = vec2(abs(uv.x-0.5)-0.155,uv.y-0.5083);
      float side = 1.0-smoothstep(0.056,0.073,abs(eye.x));
      float line = mix(0.034,-0.022,motion.x) + 2.4*eye.x*eye.x;
      float lid = smoothstep(line-0.005,line+0.001,eye.y)*(1.0-smoothstep(0.03,0.041,eye.y));
      float lash = 1.0-smoothstep(0.002,0.006,abs(eye.y-line));
      peCol = mix(peCol, mix(peSk*0.78,vec3(0.045,0.027,0.02),lash), side*max(lid,lash)*min(1.0,4.0*motion.x));
    }
    if (motion.y > 0.001) {
      vec2 mouth=vec2(uv.x-0.5,uv.y-0.257);
      float opening=motion.y*max(0.0,1.0-188.0*mouth.x*mouth.x);
      float gap=1.0-smoothstep(0.010*opening,0.010*opening+0.004,abs(mouth.y));
      peCol=mix(peCol,vec3(0.063,0.016,0.012),gap*min(1.0,opening*6.0));
    }
  }
}
else if (pePt == 2 || pePt == 15) {
  float h = atan(pL.x, -pL.z) * 0.16;
  float waist = q2.x > 0.5 ? -1.0 : q1.y;
  if (pePt == 15 || pL.y > waist) {
    peCol = pePattern(topSt, peC(2), peC(3), h, pL.y);
    if (pePt == 15) peCol = topSt == 7 ? peC(3) : peC(2);
    int neck = int(q2.w + 0.5);
    if (pePt == 2) {
      if (neck == 1 && peFront && abs(pL.x) < (pL.y - 1.39) * 0.6) peCol = peSk;
      if (neck == 2 && peFront && abs(pL.x) < (pL.y - 1.43) * 0.75) peCol = peSk;
      if (topSt == 7 && peFront && abs(pL.x) < 0.028 && pL.y > 0.98) peCol = peC(3);
      if ((topSt == 1 || topSt == 2 || topSt == 9 || topSt == 7) && peFront) {
        float yb = topSt == 1 ? 1.37 : 0.95, bx = topSt == 7 ? 0.034 : 0.0;
        if (topSt != 7 && abs(pL.x) < 0.011 && pL.y > yb) peCol *= 0.9;
        vec2 bq = vec2(abs(pL.x) - bx, mod(pL.y - yb, 0.07) - 0.035);
        if (pL.y > yb && pL.y < 1.47 && length(bq) < 0.0055) peCol = topSt == 7 ? peC(2) * 0.55 : vec3(0.9, 0.89, 0.86);
      }
      if (topSt == 6 && peFront && abs(pL.x) < 0.0035) peCol = vec3(0.8);
      if (topSt == 6 && abs(abs(atan(pL.x, -pL.z)) - 1.57) < 0.06) peCol = peC(3);
      if (topSt == 8 && peFront && abs(pL.x + 0.065) < 0.042 && pL.y > 1.23 && pL.y < 1.32) peCol *= (abs(pL.x + 0.065) > 0.037 || pL.y > 1.31) ? 0.72 : 0.94;
      if (topSt == 11) {         // sudadera: bolsillo canguro, cordones, capucha caída y bajo de canalé
        float px = abs(pL.x), pw = 0.1 - (pL.y - 0.97) * 0.35;
        if (peFront && pL.y > 0.97 && pL.y < 1.12 && px < pw) { peCol *= 0.96; if (pL.y > 1.112 || px > pw - 0.006 || (px > pw - 0.03 && pL.y < 1.0)) peCol *= 0.8; }
        if (peFront && abs(px - 0.028) < 0.0035 && pL.y > 1.3 && pL.y < 1.44) peCol = vec3(0.9, 0.89, 0.86);
        if (!peFront && pL.y > 1.33) { float hd = 1.33 + 0.1 * smoothstep(0.16, 0.0, px); if (pL.y > hd) peCol *= 0.82; if (abs(pL.y - hd) < 0.006) peCol *= 0.75; }
        if (pL.y < 0.94) peCol *= 0.86 + 0.06 * step(0.5, fract(h * 160.0));
      }
      if (topSt == 12) {         // chaqueta abierta sobre camiseta: solapas, bolsillos y costuras
        float px = abs(pL.x), ed = 0.028 + max(0.0, pL.y - 1.2) * 0.32;
        if (peFront && px < ed && pL.y < 1.47) peCol = peC(3) * (0.95 + 0.05 * peNoise(pL.xy * 200.0));
        else if (peFront && px < ed + 0.008 && pL.y < 1.47) peCol *= 0.72;
        if (peFront && abs(pL.y - 1.03) < 0.004 && abs(px - 0.095) < 0.035) peCol *= 0.6;
        if (abs(abs(atan(pL.x, -pL.z)) - 1.57) < 0.025) peCol *= 0.85;
      }
      if (q2.y > 0.5 && peFront && abs(pL.x) < 0.115 - max(0.0, pL.y - 1.2) * 0.25 && pL.y < 1.36 && pL.y > 0.9) {
        peCol = peC(10); if (q2.y > 1.5) peCol *= 1.0 - 0.18 * (step(0.5, fract(pL.y * 60.0)) + step(0.5, fract(pL.x * 60.0))) * 0.5;
        if (pL.y > 1.345) peCol *= 0.85;
      }
      if (waist > 0.0 && pL.y < waist + 0.012) peCol *= 0.82;
      if (uni == 1) {            // policía local: chaleco de alta visibilidad, cintas reflectantes y damero
        if (pL.y > 1.12 && pL.y < 1.32) peCol = peC(3) * (0.95 + 0.05 * peNoise(pL.xy * 150.0));
        if (abs(pL.y - 1.15) < 0.01 || abs(pL.y - 1.29) < 0.01) peRefOn = true;
        if (pL.y > 1.065 && pL.y < 1.105) { float ck = mod(floor(h * 70.0) + floor(pL.y * 50.0), 2.0); peCol = ck > 0.5 ? vec3(0.9, 0.9, 0.88) : vec3(0.06, 0.12, 0.38); }
        if (!peFront && pL.y > 1.335 && pL.y < 1.375 && abs(pL.x) < 0.1) peCol = vec3(0.85, 0.86, 0.86);
        if (peFront && pL.y > 1.33 && pL.y < 1.37 && abs(pL.x + 0.09) < 0.02) peCol = vec3(0.8, 0.7, 0.3);
      } else if (uni == 2) {     // sanitario: amarillo con canesú verde y dos cintas
        if (pL.y > 1.36) peCol = peC(3);
        if (abs(pL.y - 1.12) < 0.011 || abs(pL.y - 1.23) < 0.011) peRefOn = true;
        if (pL.y < 0.98) peCol = peC(3);
        if (!peFront && pL.y > 1.27 && pL.y < 1.33 && abs(pL.x) < 0.1) peCol = vec3(0.92, 0.93, 0.92);
      }
    }
  } else {
    peCol = peC(4);
    if (botSt == 0) peCol *= 0.92 + 0.12 * peNoise(vec2(h * 300.0, pL.y * 60.0));
    if (botSt <= 1 && pL.y > waist - 0.032 && q2.x < 0.5) { peCol = vec3(0.1, 0.07, 0.05); peRough = 0.45; if (peFront && abs(pL.x) < 0.017) peCol = vec3(0.62, 0.56, 0.42); }
    if (peFront && abs(pL.x) < 0.004 && pL.y < waist - 0.03 && pL.y > 0.86) peCol *= 0.75;
  }
}
else if (pePt == 3) {
  float t = vPeUv.z, sl = q0.w;
  if (t <= sl) {
    float ax = sign(pL.x) * 0.178, a = atan(pL.x - ax, -pL.z);
    peCol = pePattern(topSt, peC(2), peC(3), a * 0.05, pL.y);
    if (topSt == 6 && abs(a - sign(pL.x) * 1.57) < 0.32 && abs(a - sign(pL.x) * 1.57) > 0.12) peCol = peC(3);
    if (t > sl - 0.035 && sl < 0.97) peCol *= 0.84;
    if (topSt == 11 && t > sl - 0.06) peCol *= 0.86 + 0.06 * step(0.5, fract(a * 6.0));
    if (uni == 1) { if (t > 0.3 && t < 0.42) peCol = peC(3); if (abs(t - 0.36) < 0.014) peRefOn = true; }
    if (uni == 2) { if (t < 0.2) peCol = peC(3); if (abs(t - 0.55) < 0.018 || abs(t - 0.64) < 0.018) peRefOn = true; }
  } else { peCol = peSk; peRough = 0.6; fab = 0.0; }
}
else if (pePt == 4) {
  float t = vPeUv.z, lt = q1.x;
  float ax = sign(pL.x) * 0.092, a = atan(pL.x - ax, -pL.z);
  if (t <= lt) {
    peCol = peC(4);
    if (botSt == 0) { peCol *= 0.9 + 0.14 * peNoise(vec2(a * 30.0, pL.y * 70.0)); if (abs(a - sign(pL.x) * 1.57) < 0.05) peCol *= 1.12; }
    if (botSt == 2 && abs(a - sign(pL.x) * 1.57) < 0.3 && abs(a - sign(pL.x) * 1.57) > 0.1) peCol = peC(5);
    if (t > lt - 0.03) peCol *= 0.82;
    if (uni == 1 && abs(t - 0.76) < 0.012) peRefOn = true;
    if (uni == 2 && (abs(t - 0.7) < 0.014 || abs(t - 0.78) < 0.014)) peRefOn = true;
  } else {
    peCol = peC(7); peRough = 0.6; fab = 0.0;
    if (t > 0.9 && int(q1.w + 0.5) == 0) { peCol = vec3(0.92); fab = 1.0; peRough = 0.9; }
  }
}
else if (pePt == 5) {
  int ss = int(q1.w + 0.5);
  peCol = peC(6); peRough = ss == 1 ? 0.38 : 0.8;
  float ax = sign(pL.x) * 0.092;
  if (pL.y < (ss == 2 ? 0.028 : 0.018)) { peCol = peC(11); if (ss == 2) peCol *= 0.85 + 0.15 * step(0.5, fract(pL.y * 260.0)); peRough = 0.9; }
  else if (ss == 0) {
    if (pL.z < -0.14 && pL.y < 0.035) peCol = peC(11);
    if (peFront && pL.y > 0.055 && abs(pL.x - ax) < 0.016 && pL.z > -0.11 && fract(pL.z * 55.0) < 0.45) peCol = vec3(0.93);
    if (abs(abs(pL.x - ax) - 0.04) < 0.008 && pL.y > 0.03 && pL.y < 0.06) peCol = mix(peCol, peC(11), 0.7);
  }
  else if (ss == 2) peCol *= 0.88 + 0.12 * peNoise(pL.xz * 500.0);
}
else if (pePt == 6) {
  float strand = vPeUv.x + .025*vPeUv.y*(vPeUv.y-.6);
  float lock = peNoise(vec2(strand*78.0,vPeUv.y*3.0));
  peCol = peC(1)*(.64+.55*lock) + vec3(.021,.017,.013)*lock*peNoise(vec2(strand*350.0,vPeUv.y*4.0));
  peRough = 0.5; fab = 0.0;
}
else if (pePt == 7) {
  float a = atan(pL.x, -pL.z), h = a * 0.17;
  bool dress = q2.x > 0.5;
  peCol = dress ? pePattern(topSt, peC(2), peC(3), h, pL.y) : pePattern(botSt, peC(4), peC(5), h, pL.y);
  peCol *= 0.9 + 0.1 * cos(a * 22.0);
  if (vPeUv.y > 0.97) peCol *= 0.85;
}
else if (pePt == 8) {
  peCol = peC(9); int hs = int(q2.z + 0.5);
  if (hs == 6) { peCol *= 0.84 + 0.16 * step(0.5, fract(vPeUv.x * 90.0 + step(0.5, fract(vPeUv.y * 70.0)) * 0.5)); if (pL.y > 1.727 && pL.y < 1.755 && length(pL.xz) < 0.115) peCol = vec3(0.12, 0.1, 0.09); peRough = 0.9; }
  else if (hs == 7) { peCol *= 0.9 + 0.1 * peNoise(pL.xz * 300.0); peRough = 0.95; }
  else {
    peRough = 0.7; if (pL.z < -0.07 && pL.y > 1.75 && abs(pL.x) < 0.03) peCol = mix(peCol, vec3(0.9), 0.6);
    if (uni == 1 && hs == 5) {
      float ca = (vPeUv.x - 0.5) * 6.2832, e = vPeUv.y * 2.6 - 1.0, l = 0.2 + 0.12 * cos(ca);
      if (e > l + 0.02 && e < l + 0.16) peCol = mod(floor(ca * 9.0) + floor((e - l) * 14.0), 2.0) > 0.5 ? vec3(0.9, 0.9, 0.88) : vec3(0.06, 0.12, 0.38);
      if (pL.z < -0.07 && pL.y > 1.75 && abs(pL.x) < 0.02) peCol = vec3(0.8, 0.7, 0.3);
    }
  }
}
else if (pePt == 9) { peCol = peC(8) * (0.92 + 0.1 * peNoise(pL.xy * 120.0)); peRough = 0.55; if (pL.z > 0.0 && pL.z < 0.2 && abs(pL.y - 1.38) < 0.004) peCol *= 0.6; }
else if (pePt == 10) { vec3 c = peC(8); float a = step(0.8, fract(pL.y * 18.0)), b = step(0.8, fract(pL.x * 18.0)), d = step(0.93, fract(pL.y * 54.0)) + step(0.93, fract(pL.x * 54.0));
  peCol = mix(c, c * 0.35, max(a, b) * 0.7); peCol = mix(peCol, vec3(0.9, 0.85, 0.4), min(d, 1.0) * 0.5); }
else if (pePt == 11) { peCol = vec3(0.3, 0.18, 0.09) * (0.85 + 0.15 * peNoise(vec2(pL.x * 400.0, pL.y * 30.0))); peRough = 0.45; fab = 0.0; }
else if (pePt == 12) { if (vPeUv.y > 0.5) { peCol = vec3(0.78, 0.5, 0.22) * (0.85 + 0.2 * peNoise(pL.yz * 200.0)); peRough = 0.7; } else peCol = vec3(0.8, 0.7, 0.52); fab = 0.0; }
else if (pePt == 13) { peCol = peC(10); if (q2.y > 1.5) peCol *= 1.0 - 0.18 * (step(0.5, fract(pL.y * 60.0)) + step(0.5, fract(atan(pL.x, -pL.z) * 10.0))) * 0.5; }
else if (pePt == 14) { peCol = vPeUv.x > 1.5 ? vec3(0.66, 0.68, 0.7) : vec3(0.16, 0.16, 0.17); peRough = vPeUv.x > 1.5 ? 0.3 : 0.4; fab = 0.0; }
else if (pePt == 16) { peCol = vPeUv.x > 0.5 ? vec3(0.1, 0.16, 0.22) + 0.12 * vec3(0.4, 0.6, 0.8) * step(0.5, fract(pL.y * 40.0)) : vec3(0.08, 0.08, 0.09); peRough = 0.25; fab = 0.0; }
else if (pePt == 17) { peCol = vec3(0.9, 0.9, 0.87) * (0.9 + 0.12 * peNoise(pL.xy * 90.0)); if (abs(vPeUv.y - 0.35) < 0.08) peCol = peC(8); peRough = 0.35; fab = 0.0; }
if (fab > 0.0) peCol *= 0.95 + 0.07 * peNoise(pL.xy * 260.0 + pL.zz * 130.0);
if (peRefOn) { peCol = peRefl * (0.92 + 0.08 * step(0.5, fract(pL.x * 90.0 + pL.z * 90.0))); peRough = 0.3; }
diffuseColor.rgb = peCol * vPeAO;
`;
function patchV(src) { return VHEAD + src.replace('#include <beginnormal_vertex>', V_NORMAL).replace('#include <begin_vertex>', V_POS); }
export function makeMaterials(dataTex) {
  const F = faceTextures();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { peData: { value: dataTex }, peFaceA: { value: F.A }, peFaceB: { value: F.B } });
    sh.vertexShader = patchV(sh.vertexShader);
    sh.fragmentShader = FHEAD + sh.fragmentShader.replace('#include <color_fragment>', F_COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = peRough;');
  };
  mat.customProgramCacheKey = () => 'people-v2';
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = sh => { sh.uniforms.peData = { value: dataTex }; sh.vertexShader = patchV(sh.vertexShader); };
  depth.customProgramCacheKey = () => 'people-depth-v2';
  return { mat, depth };
}
function instGeo(base, max) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index; for (const k in base.attributes) g.setAttribute(k, base.attributes[k]);
  const a = new THREE.InstancedBufferAttribute(new Float32Array(max), 1); a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aRow', a); g.instanceCount = 0;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2);
  return g;
}

// ======================================================================= aspecto (determinista por semilla)
const SKIN = [0xf0c8a8, 0xe6b48f, 0xdca47e, 0xd4986f, 0xc98b62, 0xbd7d55, 0xa86c48, 0x8a5538, 0x6c4029];
const SKIN_W = [1, 2, 3, 3, 3, 2, 1, 0.5, 0.35];
const HAIR = [0x16100c, 0x221812, 0x2e2117, 0x3d2b1d, 0x523a26, 0x6b4c30, 0x8a6740, 0xb08a58, 0xcdb07a];
const HAIR_W = [2, 3, 3, 3, 2, 1.5, 1, 0.6, 0.4];
const DYED = [0x5e2a1c, 0x7a3522, 0x4a2a30, 0xa07a4a, 0xc4a070];
const GREY = [0x8e8984, 0xaaa59f, 0xc4c0ba, 0xdcd9d4, 0xefece8, 0x6e6a66];
const TOPS = [0xf3f2ee, 0xe9e2d0, 0x9cc3e0, 0x26365a, 0x2f5d45, 0x7b2836, 0xd9a72e, 0xe8806a, 0xb4b4b0, 0x1e1e21, 0xd99ab0, 0x6b7a3a, 0xb5582f, 0x9d8ac0, 0x3f7fb5, 0xf2d6b3, 0x46a39b, 0xc23b32];
const TOPS_M = [0xf3f2ee, 0x9cc3e0, 0x26365a, 0x2f5d45, 0x7b2836, 0xb4b4b0, 0x1e1e21, 0x6b7a3a, 0x3f7fb5, 0xe9e2d0, 0xc9b38e, 0x5c6f8a, 0xb5582f];
const ELDER_M = [0xe8e2d2, 0xcfc6b2, 0x9fb7cc, 0x8a8a84, 0x6e5a48, 0x3c4458, 0xf2f0ea, 0xa8936e, 0x55606e];
const ELDER_F = [0x1c1c1e, 0x2b2d3a, 0x3c4458, 0x5a2f3a, 0x6a5a6e, 0x8a7a6a, 0x2e4a5c, 0x4a3a32, 0x7a8aa0];
const PATTERN2 = [0xf3f2ee, 0xe9d37a, 0xd98aa6, 0x9fc4e6, 0xe8a07a, 0xffffff];
const DRESS = [0x26365a, 0x7b2836, 0x1e1e21, 0x3f7a6a, 0xc95b4a, 0xe3c66b, 0x8c6bb1, 0xf0ead8, 0x5d8fc4, 0xd77a8f, 0x4f7f4a];
const JEANS = [0x3a5478, 0x2c3f5e, 0x4e6a90, 0x23324c, 0x5a7aa0];
const TROUS = [0xc8b48e, 0x8a7a5e, 0x4f5a42, 0x2a2c30, 0x3a3a40, 0x55504a, 0x6a6e74, 0x2c3a52];
const SHORTS = [0xc8b48e, 0x26365a, 0x4e6a90, 0x6b7a3a, 0x8a8a84, 0xb3261e];
const SNEAK = [0xeeeeea, 0xd8d8d4, 0x2a3a5e, 0x1e1e21, 0x9a9a98, 0xb3261e];
const LEATHER = [0x2a1e16, 0x4a3020, 0x161414, 0x5e3e26];
const ESPA = [0x1e2a44, 0x1e1e21, 0xd9cdb0, 0x7b2836];
const BAGS = [0x5a3420, 0x1e1e21, 0x8a5a35, 0xa23b3b, 0xc9b49a, 0x2e3a5a];
const PACKS = [0x26365a, 0x1e1e21, 0xb3261e, 0x3f7a3a, 0xe0a020, 0x7a6a8e, 0x46a39b];
const CARTS = [0x8a2a2a, 0x26365a, 0x2f5d45, 0x5a2f4a];
const CAPS = [0x1f3f78, 0xb3261e, 0xeeeeea, 0x2a2a2a, 0x3f7a3a, 0xc9b38e];
const APRONS = [0xf1efe8, 0x3a5a8a, 0x7aa0c8, 0x6a6a6a, 0xd88aa0];

function wpick(rand, arr, w) { let t = 0; for (const x of w) t += x; let r = rand() * t; for (let i = 0; i < arr.length; i++) { r -= w[i]; if (r <= 0) return arr[i]; } return arr[arr.length - 1]; }
function oneOf(rand, list) { let t = 0; for (const e of list) t += e[0]; let r = rand() * t; for (const e of list) { r -= e[0]; if (r <= 0) return e[1]; } return list[list.length - 1][1]; }

// kind: 'adult' | 'elder' | 'teen' | 'child'
export function makeLook(rand, kind = 'adult', force = {}) {
  const pick = a => a[Math.floor(rand() * a.length)];
  const female = force.female ?? rand() < 0.5;
  const elder = kind === 'elder', child = kind === 'child', teen = kind === 'teen';
  const L = { kind, female, elder, child, teen };
  L.g = child ? lerp(0.64, 0.76, rand()) : teen ? lerp(0.88, 0.96, rand()) * (female ? 0.97 : 1) : female ? lerp(0.9, 0.98, rand()) : lerp(0.97, 1.06, rand());
  if (elder) L.g *= lerp(0.93, 0.98, rand());
  L.legK = child ? 0.9 : 1; L.stepK = elder ? 0.8 : 1; L.armK = elder ? 0.55 : child ? 1.15 : 1; L.armOut = 0;
  L.stoop = elder ? lerp(0.1, 0.3, rand()) : 0; L.kneeBend = elder ? lerp(0.03, 0.1, rand()) : 0;
  const heavy = child || teen ? 0 : elder ? (rand() < 0.55 ? lerp(0.35, 1, rand()) : 0) : (rand() < 0.28 ? lerp(0.25, 1, rand()) : 0);
  const fem = female ? (child ? 0 : teen ? 0.65 : 1) : 0;
  // proporciones por hueso
  const S = new Float32Array(NB * 3).fill(1);
  const set = (b, x, y, z) => { S[b * 3] = x; S[b * 3 + 1] = y; S[b * 3 + 2] = z; };
  const limb = female ? 0.9 : child ? 0.92 : 1 + heavy * 0.08;
  const shK = female ? 0.9 : child ? 0.92 : lerp(0.98, 1.06, rand());
  set(0, female ? 1.05 : 1 + heavy * 0.03, 1, 1);
  set(1, 1 + heavy * 0.02, 1, 1);
  set(2, shK, child ? 0.95 : 1, 1);
  set(3, female ? 0.9 : child ? 0.85 : 1 + heavy * 0.06, child ? 0.72 : female ? 0.9 : 0.84, female ? 0.92 : 1);
  const hk = child ? 1.3 : female ? 0.96 : 1; set(4, hk, hk, hk);
  for (const b of [5, 6, 7, 8]) set(b, limb, 1, limb);
  for (const b of [9, 10]) set(b, female ? 0.9 : 1, female ? 0.92 : 1, female ? 0.9 : 1);
  for (const b of [11, 12, 13, 14]) set(b, limb, L.legK, limb);
  for (const b of [15, 16]) set(b, female ? 0.9 : 1, L.legK, female ? 0.9 : 1);
  L.S = S; L.hipY = 0.92 * L.legK + 0.03; L.scale = L.g;

  const skin = force.skin ?? wpick(rand, SKIN, SKIN_W);
  let hair = elder ? (female && rand() < 0.3 ? pick(DYED) : pick(GREY)) : female && rand() < 0.2 ? pick(DYED) : wpick(rand, HAIR, HAIR_W);
  if (force.hair !== undefined) hair = force.hair;
  // pelo
  let hs;
  if (child) hs = female ? oneOf(rand, [[4, 3], [3, 8], [3, 1], [1.5, 2], [1, 9]]) : oneOf(rand, [[8, 0], [1, 5], [1, 9]]);
  else if (teen) hs = female ? oneOf(rand, [[5, 3], [4, 8], [2.5, 1], [1.5, 2], [1, 9]]) : oneOf(rand, [[7, 0], [2, 5], [1.2, 9]]);
  else if (elder) hs = female ? oneOf(rand, [[5, 2], [4, 0], [1.5, 1], [1.5, 9], [0.4, 6]]) : oneOf(rand, [[3.5, 4], [2, 0], [2.5, 10], [2, 7], [0.7, 6], [0.3, 5], [0.4, -1]]);
  else hs = female ? oneOf(rand, [[3, 1], [3, 3], [2.5, 8], [1.5, 2], [1.2, 0], [1, 9], [0.4, 6]]) : oneOf(rand, [[6, 0], [1.6, 10], [1, 4], [1, 5], [0.8, 9], [0.5, -1]]);
  if (force.hairStyle !== undefined) hs = force.hairStyle;
  L.top = hs;
  // cara
  const fs = child ? (female ? FACE_SETS.kf : FACE_SETS.km) : teen ? (female ? FACE_SETS.tf : FACE_SETS.tm) : elder ? (female ? FACE_SETS.of : FACE_SETS.om) : female ? FACE_SETS.f : FACE_SETS.m;
  const face = pick(fs);

  // ropa
  let topSt = 0, top = pick(TOPS), top2 = pick(PATTERN2), neck = 0, sleeve = rand() < 0.6 ? lerp(0.3, 0.38, rand()) : 0.97;
  let bottom = pick(JEANS), bottom2 = 0xeeeeee, botSt = 0, legT = 1.0, waistY = 0.97, dress = 0, apron = 0, skirt = false, skirtLong = 0, collar = false;
  let legwear = skin, shoeSt = 0, shoe = pick(SNEAK), sole = 0xf2f2ee, loose = 1;
  const trousers = () => { botSt = 1; bottom = pick(TROUS); };
  const doDress = (pal) => { dress = 1; skirt = true; topSt = oneOf(rand, [[3, 0], [3, 5], [2, 10], [1, 4]]); top = pick(pal); top2 = pick(PATTERN2); neck = rand() < 0.5 ? 1 : 0; };
  if (child) {
    topSt = oneOf(rand, [[3, 0], [2, 3], [1, 10], [1, 6]]); top = pick([0xe0a020, 0x3f7fb5, 0xc23b32, 0x46a39b, 0xd99ab0, 0x3f7a3a, 0xf3f2ee]); sleeve = 0.32;
    if (female && rand() < 0.55) { if (rand() < 0.5) doDress(DRESS); else { skirt = true; botSt = 4; bottom = pick(DRESS); } legT = 0; }
    else { legT = rand() < 0.7 ? 0.4 : 1; bottom = legT < 1 ? pick(SHORTS) : pick(JEANS); }
    if (topSt === 6) { botSt = 2; bottom = top; bottom2 = 0xf3f2ee; top2 = 0xf3f2ee; legT = 1; }
  } else if (elder && female) {
    const r = rand();
    if (r < 0.45) { doDress(ELDER_F); sleeve = lerp(0.5, 0.97, rand()); skirtLong = lerp(0.4, 1, rand()); }
    else if (r < 0.8) { skirt = true; botSt = rand() < 0.3 ? 6 : 4; bottom = pick(ELDER_F); bottom2 = pick([0x6a6a6a, 0x8a7a6a]); topSt = 7; top = pick(ELDER_F.concat([0x9a8a7a, 0xb8a890])); top2 = pick([0xf2f0ea, 0xe8d8d8, 0xd8e0ea]); sleeve = 0.97; skirtLong = lerp(0.3, 0.9, rand()); }
    else { trousers(); bottom = pick([0x2a2c30, 0x3a3a40, 0x55504a, 0x2c3a52]); topSt = rand() < 0.5 ? 7 : 2; top = pick(ELDER_F.concat([0xb8a890])); top2 = pick([0xf2f0ea, 0xe8d8d8]); sleeve = 0.97; neck = 2; }
    if (skirt) { legT = 0; legwear = rand() < 0.5 ? 0x2a2426 : 0xc79a7c; }
    if (rand() < 0.28 && skirt) apron = rand() < 0.5 ? 2 : 1;
    shoeSt = 1; shoe = pick(LEATHER); sole = 0x1a1614; if (rand() < 0.25) { shoeSt = 2; shoe = pick(ESPA); sole = 0xc9a46a; }
  } else if (elder) {
    topSt = oneOf(rand, [[4, 2], [2.5, 1], [1.5, 7], [1, 4], [1, 9]]); top = pick(ELDER_M); top2 = pick([0x9fb7cc, 0xf2f0ea, 0x6e5a48]);
    if (topSt === 7) { top = pick([0x6e5a48, 0x55606e, 0x8a8a84, 0x3c4458, 0xa8936e]); top2 = pick([0xf2f0ea, 0x9fb7cc]); }
    sleeve = rand() < 0.65 ? 0.97 : 0.35; trousers(); bottom = pick([0x8a7a5e, 0x55504a, 0x6a6e74, 0x3a3a40, 0xa89878, 0x4a4438]); waistY = 1.02;
    collar = topSt !== 0 && topSt !== 4 ? true : rand() < 0.5; neck = topSt === 2 || topSt === 9 ? 2 : 0;
    shoeSt = 1; shoe = pick(LEATHER); sole = 0x1a1614;
  } else if (female) {
    const r = rand();
    if (r < 0.2) { doDress(DRESS); sleeve = rand() < 0.4 ? 0.04 : lerp(0.2, 0.35, rand()); legT = 0; skirtLong = rand() * 0.6; }
    else if (r < 0.38) { skirt = true; botSt = rand() < 0.5 ? 4 : 5; bottom = pick(DRESS); bottom2 = pick(PATTERN2); legT = 0; topSt = oneOf(rand, [[3, 0], [1, 3], [1, 2]]); skirtLong = rand() * 0.5; }
    else if (r < 0.85) { botSt = 0; bottom = pick(JEANS); topSt = oneOf(rand, [[4, 0], [1.5, 3], [1.5, 2], [1, 10], [0.6, 4], [teen ? 2 : 0.6, 11], [teen ? 0 : 0.8, 12]]); if (teen && rand() < 0.3) { legT = 0.36; bottom = pick(SHORTS); } }
    else { trousers(); topSt = oneOf(rand, [[2, 2], [1, 0], [1, 7]]); }
    if (topSt === 2) { neck = 2; collar = rand() < 0.5; } else if (!dress) neck = rand() < 0.4 ? 1 : 0;
    if (topSt === 3) { top = pick([0xf3f2ee, 0x26365a]); top2 = top === 0xf3f2ee ? pick([0x26365a, 0xc23b32]) : 0xf3f2ee; }
    if (skirt && rand() < 0.3) legwear = rand() < 0.5 ? 0x2a2426 : 0xc79a7c;
    const sr = rand();
    if (sr < 0.5) { shoeSt = 0; shoe = pick(SNEAK); } else if (sr < 0.78) { shoeSt = 2; shoe = pick(ESPA); sole = 0xc9a46a; } else { shoeSt = 1; shoe = pick(LEATHER); sole = 0x1a1614; }
  } else {
    topSt = teen ? oneOf(rand, [[4, 0], [1.5, 6], [1, 3], [2.2, 11]]) : oneOf(rand, [[4, 0], [2.5, 1], [1.2, 2], [0.8, 9], [0.8, 4], [0.7, 6], [0.4, 8], [0.6, 3], [0.9, 11], [0.9, 12]]);
    top = pick(TOPS_M);
    if (topSt === 3) { top = 0xf3f2ee; top2 = pick([0x26365a, 0x1e1e21, 0xc23b32]); }
    if (topSt === 4) { top2 = pick([0x1e1e21, 0xf3f2ee, 0x7b2836]); }
    if (topSt === 9) { top = pick([0xf3f2ee, 0x9cc3e0]); top2 = pick([0x3f7fb5, 0x26365a]); }
    const br = rand();
    if (br < 0.52) { botSt = 0; bottom = pick(JEANS); } else if (br < 0.75) trousers(); else { legT = 0.4; bottom = pick(SHORTS); botSt = 1; }
    if (topSt === 1 || topSt === 2 || topSt === 9) { collar = true; neck = topSt === 1 ? 0 : 2; }
    if (topSt === 6) { top = pick([0x26365a, 0x1e1e21, 0xb3261e, 0x3f7a3a, 0x5c6f8a]); top2 = 0xf3f2ee; bottom = top; bottom2 = 0xf3f2ee; botSt = 2; legT = 1; sleeve = 0.97; }
    if (topSt === 8) { top = pick([0x2c4a7a, 0x3a4a5a, 0x6a6e74]); bottom = top; legT = 1; waistY = 0.5; botSt = 3; sleeve = rand() < 0.5 ? 0.35 : 0.97; }
    if (topSt === 2 && rand() < 0.5) waistY = 0.93;     // camisa por fuera
    const sr = rand();
    if (sr < 0.62 || teen) { shoeSt = 0; shoe = pick(SNEAK); } else if (sr < 0.82) { shoeSt = 1; shoe = pick(LEATHER); sole = 0x1a1614; } else { shoeSt = 2; shoe = pick(ESPA); sole = 0xc9a46a; }
  }
  if (topSt === 11) { top = pick([0x26365a, 0x1e1e21, 0x8a8a84, 0x7b2836, 0x2f5d45, 0x5c6f8a, 0xc9b38e, 0xd99ab0, 0x46a39b]); sleeve = 0.97; waistY = Math.min(waistY, 0.9); neck = 0; collar = false; }
  if (topSt === 12) { top = pick([0x2a2c30, 0x3a4458, 0x6e5a48, 0x4f5a42, 0x8a7a5e, 0x26365a, 0x55606e]); top2 = pick([0xf3f2ee, 0x1e1e21, 0x9cc3e0, 0xb4b4b0, 0x7b2836]); sleeve = 0.97; waistY = Math.min(waistY, 0.9); neck = 1; collar = rand() < 0.6; }
  if (topSt === 0 && !dress && rand() < 0.15) { top2 = pick(PATTERN2); topSt = 3; }
  if (force.top !== undefined) { top = force.top; if (topSt >= 3 && topSt !== 6 && topSt !== 7) topSt = 0; }
  if (force.bottom !== undefined) { bottom = force.bottom; if (!skirt) { botSt = 1; } }
  if (dress) waistY = -1;
  // complementos
  let bag = 0, pack = 0, cart = 0, cane = 0, bread = 0;
  if (!child && female && !teen && rand() < 0.45) bag = 1;
  else if (!child && !female && !teen && !elder && rand() < 0.06) bag = 1;
  if (!bag && (teen ? rand() < 0.45 : child ? rand() < 0.5 : !elder && rand() < 0.12)) pack = 1;
  if (elder && rand() < (female ? 0.25 : 0.4)) cane = 1;
  if (elder && female && !cane && rand() < 0.3) cart = 1;
  if (!child && !cart && rand() < 0.12) bread = 1;
  // andador (mayores): va como el carrito (mismo hueso libre y misma postura de manos al frente)
  let walker = 0, shop = 0, uni = 0;
  if (elder && !cart && !cane && rand() < 0.12) { walker = 1; cart = 1; bread = 0; }
  if (!child && !walker && !bread && rand() < (elder ? 0.22 : teen ? 0.04 : 0.14)) shop = 1;
  // repartidor ocasional: polo y gorra a juego, mochila de reparto y pantalón oscuro
  if (!child && !teen && !elder && !force.plain && rand() < 0.035) {
    uni = 3; const c = pick([0xc23b32, 0x2a6ab3, 0xe0a020, 0x2f8a4a, 0xe8702a]);
    topSt = 1; top = c; top2 = 0xf3f2ee; sleeve = 0.33; collar = true; neck = 0; dress = 0; skirt = false; apron = 0; legT = rand() < 0.5 ? 0.4 : 1; bottom = 0x2a2c30; botSt = 1; waistY = 0.97;
    hs = 5; pack = 1; bag = 0; shop = 0; bread = 0; shoeSt = 0; shoe = pick(SNEAK); legwear = skin;
  }
  if (force.plain) { bag = pack = cart = cane = bread = apron = shop = walker = 0; }
  L.bag = bag; L.backpack = pack; L.cart = cart; L.cane = !!cane; L.bread = bread; L.apron = apron; L.shop = shop; L.walker = walker; L.top = hs;
  let mask = 0;
  const bit = k => { mask |= 1 << (k - 1); };
  if (skirt) bit(MB.skirt); if (apron) bit(MB.apron); if (bag) bit(MB.bag); if (pack) bit(MB.backpack); if (cart && !walker) bit(MB.cart); if (cane) bit(MB.cane); if (bread) bit(MB.bread); if (collar) bit(MB.collar);
  if (shop) bit(MB.shop); if (walker) bit(MB.walker);
  if (hs >= 0) mask |= 1 << (HB - 1 + hs);
  L.mask = mask; L.uni = uni;
  const hat = uni === 3 ? top : hs === 5 ? pick(CAPS) : hs === 6 ? pick([0xd8c08a, 0xcdb27a, 0xe0cca0]) : hs === 7 ? pick([0x1c1c22, 0x2a3048, 0x3a3030]) : hs === 8 ? pick([0x1e1e21, 0xc23b32, 0x3f7fb5, 0xd99ab0, 0xe0a020]) : 0;
  L.cols = [skin, hair, top, top2, bottom, bottom2, shoe, legwear, cart && !walker ? pick(CARTS) : pack ? (uni === 3 ? top : pick(PACKS)) : shop ? pick([0x2f8a4a, 0xc23b32, 0x2a6ab3, 0xe0a020]) : pick(BAGS), hat, pick(APRONS), sole];
  L.prm = [mask, face, topSt, sleeve, legT, waistY, botSt, shoeSt, dress, apron, hs, neck, fem, heavy, loose, skirtLong];
  L.armOut = (bag ? 0.08 : 0) + (skirt ? 0.06 : 0) + heavy * 0.06 + (shop ? 0.05 : 0);
  L.speed = elder ? lerp(0.72, 0.98, rand()) * (cane || cart ? 0.88 : 1) : child ? lerp(1.1, 1.4, rand()) : lerp(1.15, 1.5, rand()) * (teen ? 1.06 : 1);
  return L;
}
const _c = new THREE.Color();
export function writeLook(data, row, L) {
  const o = row * TEXW * 4;
  L.cols.forEach((h, i) => { _c.setHex(h); const k = o + (COL0 + i) * 4; data[k] = _c.r; data[k + 1] = _c.g; data[k + 2] = _c.b; data[k + 3] = 1; });
  for (let i = 0; i < 16; i++) data[o + PRM0 * 4 + i] = L.prm[i];
  data[o + 71 * 4] = L.uni || 0;
}

// ======================================================================= animación
export function newAnim(seed = 0) {
  return { ph: (seed * 0.37) % 1, amp: 0, run: 0, t: seed * 3.1, hy: 0.95, ws: 0, wsT: 2 + (seed % 3), wsTgt: seed % 2 ? 1 : -1, gest: seed * 2, talkW: 0, waveW: 0, waveT: 0, fistW: 0,
    lookY: 0, lookP: 0, still: 0, idle: Math.floor(((seed * 7.31) % 1 + 1) % 1 * 97), idleT: 6 + (seed * 5.7) % 9, idleW: 0, pose: new Float32Array(POSE_N), from: new Float32Array(POSE_N), tgt: new Float32Array(POSE_N), fade: 1, fadeDur: 0.3, key: '' };
}
function zero(P, look) { P.fill(0); P[RO + 1] = look.hipY; }
const BX = b => b * 3;
function blink(a,P,dt) {
  // Cierre rápido y apertura algo más larga, con ritmo propio por vecino.
  if (a.blinkIn == null) a.blinkIn = .35 + (a.idle%31)*.126;
  a.blinkIn -= dt;
  if (a.blinkIn<-.19) a.blinkIn = 2.1 + ((a.idle+Math.floor(a.t*13))%29)*.112;
  const t=-a.blinkIn;
  P[BLINK_I] = t<0 ? 0 : smooth(0,.068,t)*(1-smooth(.086,.19,t));
}
// andar / correr / parado (con la velocidad real en m/s)
export function poseLoco(a, P, dt, v, look) {
  const k = look.legK, thL = 0.425 * k, shL = 0.42 * k, an = 0.075 * k;
  const vv = Math.max(0, v) / look.g;
  a.t += dt;
  a.amp += (clamp(vv / 0.45, 0, 1) - a.amp) * Math.min(1, dt * 6);
  a.run += (smooth(2.4, 3.9, vv) - a.run) * Math.min(1, dt * 4);
  const A = a.amp, r = a.run;
  a.busyL = look.shop || look.bag ? 1 : 0;
  const step = lerp(0.36 + 0.22 * Math.min(vv, 2.6), 0.5 + 0.26 * vv, r) * k * look.stepK;
  if (vv > 0.01) a.ph = (a.ph + vv * dt / (2 * step)) % 1;
  const beta = lerp(0.6, 0.31, r), L = thL + shL, exc = 2 * beta * step;
  const thF = Math.min(lerp(0.62, 0.72, r), Math.asin(clamp(0.56 * exc / L, 0, 0.95))), thB = Math.min(0.5, Math.asin(clamp(0.44 * exc / L, 0, 0.95)));
  const kSw = lerp(1.05, 1.95, r), kSt = lerp(0.14, 0.45, r);
  zero(P, look); blink(a,P,dt);
  let hip = 1e9, any = false; const th2 = [0, 0], st = [0, 0];
  for (let s = 0; s < 2; s++) {
    const psi = (a.ph + s * 0.5) % 1;
    let th, kn, ft;
    if (psi < beta) { const u = psi / beta; th = thF - (thF + thB) * u; kn = -kSt * Math.sin(Math.PI * u); ft = 0.2 * (1 - smooth(0, 0.22, u)) - 0.55 * smooth(0.72, 1, u); st[s] = 1; }
    else { const u = (psi - beta) / (1 - beta), e = u * u * (3 - 2 * u); th = -thB + (thF + thB) * e + 0.05 * Math.sin(Math.PI * u); kn = -kSw * Math.sin(Math.PI * Math.min(1, u * 1.12)); ft = lerp(-0.55, 0.2, smooth(0, 0.75, u)); }
    th = th * A + look.kneeBend * 0.5; kn = kn * A - look.kneeBend; ft *= A;
    th2[s] = th;
    const b = 11 + s;
    P[BX(b)] = th; P[BX(b + 2)] = kn; P[BX(b + 4)] = ft - th - kn;
    const reach = thL * Math.cos(th) + shL * Math.cos(th + kn) + an * Math.cos(ft) + Math.max(0, -ft) * 0.13 * k;
    if (st[s] || A < 0.05) { hip = Math.min(hip, reach); any = true; }
  }
  if (!any) hip = thL * Math.cos(thF * A) + shL + an - 0.01 + 0.04 * r * A;
  a.hy += (hip - a.hy) * Math.min(1, dt * 30); if (Math.abs(hip - a.hy) > 0.08) a.hy = hip;
  P[RO + 1] = a.hy + 0.03;
  const diff = th2[0] - th2[1], n = lerp(diff / Math.max(0.12, thF + thB), Math.cos((a.ph - 0.12) * TAU) * 0.9, r), stw = (st[0] - st[1]) * A * (1 - r);
  P[1] = -0.2 * diff;                                  // pelvis: giro con la pierna adelantada
  P[2] = -0.045 * stw;                                 // cae la cadera del lado en vuelo
  P[RO] = -0.016 * stw;
  P[BX(11) + 1] = P[BX(12) + 1] = 0.2 * diff;
  P[BX(1)] = -(0.03 * A + 0.2 * r * A) - look.stoop * 0.55; P[BX(1) + 1] = 0.08 * diff;
  P[BX(2)] = -0.03 * r * A - look.stoop * 0.35; P[BX(2) + 1] = 0.16 * diff;
  P[BX(3)] = look.stoop * 0.5 + 0.03 * r * A;
  P[BX(4)] = look.stoop * 0.38 + 0.08 * r * A + 0.025 * A * Math.cos(a.ph * 4 * Math.PI);
  P[BX(4) + 1] = -0.04 * diff;
  // brazos (contrabalanceo)
  const sw = lerp(0.4, 1.15, r) * look.armK, el = 0.2 + 0.06 * A + 1.25 * r * A;
  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1, ua = 5 + s, fa = 7 + s, hd = 9 + s, fwd = s ? n : -n;
    P[BX(ua)] = A * sw * fwd + 0.07 - 0.25 * r * A;
    P[BX(ua) + 2] = side * (0.07 + 0.1 * r * A + look.armOut * (s ? 0.3 : 1));
    P[BX(fa)] = el + A * Math.max(0, fwd) * 0.32 * (1 - r) + 0.1 * (1 - A);
    P[BX(hd)] = 0.1; P[BX(hd) + 2] = -side * 0.05;
  }
  // parado: respiración, cambio de peso, brazos sueltos
  const I = 1 - A;
  if (I > 0.01) {
    a.wsT -= dt; if (a.wsT < 0) { a.wsT = 3.5 + 4 * ((Math.sin(a.t * 12.9898) * 43758.5) % 1 + 1) % 1; a.wsTgt = -a.wsTgt; }
    a.ws += (a.wsTgt - a.ws) * Math.min(1, dt * 1.6);
    const ws = a.ws * I, rl = ws > 0 ? 1 : 0, wa = Math.abs(ws);
    P[RO] += -0.028 * ws; P[2] += -0.05 * ws;
    P[BX(11) + 2] += 0.03 * ws; P[BX(12) + 2] += 0.03 * ws;
    P[BX(11 + rl)] += 0.08 * wa; P[BX(13 + rl)] -= 0.17 * wa; P[BX(15 + rl)] += 0.09 * wa;
    P[RO + 1] -= 0.006 * wa;
    P[BX(1) + 2] += 0.03 * ws; P[BX(2) + 2] += 0.02 * ws;
    const br = Math.sin(a.t * 1.6) * I;
    P[BX(2)] += 0.014 * br; P[BX(3)] -= 0.01 * br; P[BX(4)] -= 0.004 * br;
    P[BX(5) + 2] -= 0.012 * br; P[BX(6) + 2] += 0.012 * br;
    P[BX(7)] += 0.06 * I; P[BX(8)] += 0.06 * I;
  }
  // parado un rato: gestos de esperar (según la persona y cambiando de vez en cuando)
  a.still = A < 0.08 ? a.still + dt : 0;
  a.idleW += ((a.still > 1.2 ? 1 : 0) - a.idleW) * Math.min(1, dt * (a.still > 1.2 ? 1.5 : 6));
  if (a.idleW > 0.01) {
    a.idleT -= dt; if (a.idleT < 0) { a.idleT = 9 + (a.idle * 3.7) % 10; a.idle = (a.idle * 31 + 17) % 97; }
    const w = a.idleW * I;
    const g = idleGesture(a, look);
    idleArms(P, g, w, a.t);
  }
  P[BX(2) + 1] += a.lookY * 0.12; P[BX(3) + 1] += a.lookY * 0.3; P[BX(4) + 1] += a.lookY * 0.55; P[BX(4)] += a.lookP;
  if (I > 0.5 && !a.lookY) P[BX(4) + 1] += 0.22 * I * Math.sin(a.t * 0.31 + a.idle) * Math.sin(a.t * 0.17 + 1.3);   // mira alrededor
  // cojera (tras un golpe o un atropello leve): la pierna derecha apenas carga, el cuerpo cae hacia ella y
  // el tronco compensa hacia la buena
  const lp = a.limp || 0;
  if (lp > 0.01 && A > 0.05) {
    const onBad = st[1] ? 1 : 0;
    P[RO + 1] -= 0.035 * lp * A * onBad;
    P[BX(12)] *= 1 - 0.45 * lp; P[BX(14)] *= 1 - 0.5 * lp;
    P[BX(1) + 2] += (0.1 * onBad - 0.03) * lp * A; P[2] += 0.06 * lp * A * onBad;
    P[BX(6)] *= 1 - 0.6 * lp; P[BX(6) + 2] += 0.1 * lp;
    P[BX(4)] += 0.08 * lp * A * onBad;
  }
  if (look.cane) {                                    // bastón en la derecha: el brazo acompaña
    P[BX(6)] = 0.3 + 0.12 * A * n; P[BX(6) + 2] = 0.12; P[BX(8)] = 0.42; P[BX(10)] = 0.15; P[BX(10) + 1] = -0.3;
  }
  if (look.walker) {                                 // andador: las dos manos en las asas, algo inclinado
    for (let s = 0; s < 2; s++) { const side = s ? 1 : -1; P[BX(5 + s)] = 0.62; P[BX(5 + s) + 2] = side * 0.08; P[BX(5 + s) + 1] = 0; P[BX(7 + s)] = 0.55; P[BX(9 + s)] = -0.3; }
    P[BX(1)] -= 0.12; P[BX(2)] -= 0.05; P[BX(4)] += 0.1;
  } else if (look.cart) { P[BX(6)] = -0.32 + 0.04 * A * n; P[BX(6) + 2] = 0.16; P[BX(8)] = 0.32; P[BX(10)] = -0.3; }
  if (look.shop && !look.cart) { P[BX(5) + 2] -= 0.08; P[BX(7)] *= 0.5; }
  if (look.bread) { P[BX(5)] *= 0.6; P[BX(7)] = 0.25; }
}
// gesto de espera: 0 brazos sueltos, 1 manos en los bolsillos, 2 brazos cruzados, 3 manos atrás, 4 mirar el móvil
function idleGesture(a, look) {
  if (look.cane || look.cart || look.bread) return 0;
  const r = a.idle % 10;
  if (look.child) return r < 7 ? 0 : 1;
  if (look.elder) return r < 4 ? 3 : r < 6 ? 2 : 0;
  if (look.uni === 1) return r < 5 ? 3 : 2;
  const busyL = look.bag || look.shop;
  if (r < 3) return 4;
  if (r < 5) return look.female && look.prm[8] ? 2 : 1;
  if (r < 7) return 2;
  if (r < 8) return busyL ? 0 : 3;
  return 0;
}
function idleArms(P, g, w, t) {
  if (!g || w < 0.01) return;
  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1, ua = BX(5 + s), fa = BX(7 + s), hd = BX(9 + s);
    if (g === 1) { mixTo(P, ua, -0.08, w); mixTo(P, ua + 1, side * 0.35, w); mixTo(P, ua + 2, side * 0.2, w); mixTo(P, fa, 0.55, w); mixTo(P, fa + 1, 0, w); mixTo(P, hd, 0.25, w); mixTo(P, hd + 2, -side * 0.1, w); }
    else if (g === 2) { const k = s ? 0.04 : 0; mixTo(P, ua, 0.3 + k, w); mixTo(P, ua + 1, side * 0.95, w); mixTo(P, ua + 2, side * 0.12, w); mixTo(P, fa, 1.95 - k * 2, w); mixTo(P, fa + 1, 0, w); mixTo(P, hd, 0.1, w); }
    else if (g === 3) { mixTo(P, ua, -0.32, w); mixTo(P, ua + 1, side * 1.15, w); mixTo(P, ua + 2, side * 0.1, w); mixTo(P, fa, 1.15, w); mixTo(P, fa + 1, 0, w); mixTo(P, hd, 0.2, w); }
    else if (g === 4) {
      if (s) { mixTo(P, ua, 0.2, w); mixTo(P, ua + 1, side * 0.4, w); mixTo(P, ua + 2, side * 0.04, w); mixTo(P, fa, 1.75, w); mixTo(P, fa + 1, -0.9, w); mixTo(P, hd, 0.35, w); mixTo(P, hd + 2, 0.15, w); }
      else { mixTo(P, ua, 0.05, w); mixTo(P, ua + 2, -0.08, w); mixTo(P, fa, 0.25, w); }
    }
  }
  if (g === 4) { P[BX(4)] += 0.38 * w; P[BX(3)] += 0.12 * w; P[PHONE_I] = w > 0.6 ? 1 : 0; P[BX(10) + 1] += 0.05 * Math.sin(t * 0.7) * w; }
  if (g === 2) { P[BX(1)] -= 0.03 * w; }
  if (g === 3) { P[BX(2)] += 0.03 * w; }
}
// sentado en un banco (asiento a 0,46 m)
export function poseSit(a, P, dt, look, variant = 0) {
  zero(P, look); a.t += dt;
  blink(a,P,dt);
  const g = look.g, kid = g < 0.8;
  P[RO + 1] = 0.555 / g; P[RO + 2] = 0.03 / g;
  P[0] = 0.06;
  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1;
    P[BX(11 + s)] = 1.44; P[BX(11 + s) + 2] = side * 0.07;
    P[BX(13 + s)] = kid ? -0.9 : -1.42 - 0.08 * ((variant + s) % 2); P[BX(15 + s)] = -(P[BX(11 + s)] + P[0] + P[BX(13 + s)]) + 0.04;
  }
  P[BX(1)] = -0.03 - look.stoop * 0.6; P[BX(2)] = -0.02 - look.stoop * 0.3; P[BX(3)] = look.stoop * 0.45; P[BX(4)] = look.stoop * 0.3 - 0.04;
  for (let s = 0; s < 2; s++) { const side = s ? 1 : -1; P[BX(5 + s)] = 0.42; P[BX(5 + s) + 2] = side * 0.1; P[BX(7 + s)] = 0.95; P[BX(9 + s)] = 0.15; }
  if (variant === 1) {         // manos sobre el bastón
    for (let s = 0; s < 2; s++) { const side = s ? 1 : -1; P[BX(5 + s)] = 0.62; P[BX(5 + s) + 2] = -side * 0.16; P[BX(7 + s)] = 0.62; P[BX(5 + s) + 1] = -side * 0.25; P[BX(9 + s)] = 0.3; }
  } else if (variant === 2) {  // brazo por el respaldo
    P[BX(6)] = -0.35; P[BX(6) + 2] = 0.75; P[BX(8)] = 0.35; P[BX(2) + 1] = -0.08;
  }
  const br = Math.sin(a.t * 1.5);
  P[BX(2)] += 0.012 * br; P[BX(3)] -= 0.008 * br;
  P[BX(3) + 1] += a.lookY * 0.35; P[BX(4) + 1] += a.lookY * 0.65; P[BX(4)] += a.lookP;
}
const mixTo = (P, i, v, w) => { P[i] += (v - P[i]) * w; };
// gesticular al hablar (peso w 0..1)
export function overlayTalk(a, P, dt, w, sitting = false) {
  a.gest += dt * 5.0;
  if (w < 0.01) return;
  P[SPEECH_I]=w*(.5+.5*Math.sin(5.1*a.gest))*(.68+.32*Math.sin(2.32*a.gest));
  const g1 = Math.sin(a.gest), g2 = Math.sin(a.gest * 0.73 + 1.3), g3 = Math.sin(a.gest * 1.37 + 0.5);
  const up = sitting ? 0.2 : 0, wl = a.busyL ? w * 0.2 : w;    // con la bolsa colgada, esa mano apenas gesticula
  mixTo(P, BX(5), 0.45 + up + 0.3 * g1, wl); mixTo(P, BX(5) + 2, -0.22 - 0.1 * g2, wl); mixTo(P, BX(7), 1.3 + 0.35 * g2, wl); mixTo(P, BX(9) + 1, 0.9, wl); mixTo(P, BX(9), -0.25, wl);
  mixTo(P, BX(6), 0.35 + up + 0.32 * g2, w); mixTo(P, BX(6) + 2, 0.24 + 0.1 * g3, w); mixTo(P, BX(8), 1.15 + 0.4 * g3, w); mixTo(P, BX(10) + 1, -0.9, w); mixTo(P, BX(10), -0.2, w);
  P[BX(4)] += 0.07 * g3 * w; P[BX(4) + 2] += 0.06 * g1 * w; P[BX(2) + 1] += 0.06 * g2 * w; P[BX(1)] -= 0.03 * w;
}
// saludar con la mano derecha
export function overlayWave(a, P, dt, w) {
  if (w < 0.01) return;
  const t = a.t;
  mixTo(P, BX(6), 0.3, w); mixTo(P, BX(6) + 1, 0, w); mixTo(P, BX(6) + 2, 1.7, w);
  mixTo(P, BX(8), 0.15, w); mixTo(P, BX(8) + 2, 1.25 + 0.38 * Math.sin(t * 10), w);
  mixTo(P, BX(10), 0, w); mixTo(P, BX(10) + 1, -1.45, w); mixTo(P, BX(10) + 2, 0, w);
  P[BX(4) + 2] -= 0.08 * w; P[BX(2) + 2] -= 0.04 * w;
}
// puño en alto (enfadado)
export function overlayFist(a, P, dt, w) {
  if (w < 0.01) return;
  mixTo(P, BX(6), 2.45, w); mixTo(P, BX(6) + 2, 0.25, w); mixTo(P, BX(8), 0.9 + 0.3 * Math.sin(a.t * 18), w); mixTo(P, BX(10), 0.4, w);
  P[BX(4)] -= 0.15 * w; P[BX(1)] += 0.05 * w;
}
// de rodillas (una en el suelo) atendiendo a alguien: manos hacia delante y abajo
export function poseKneel(a, P, dt, look, reach = 1) {
  zero(P, look); a.t += dt;
  P[RO + 1] = 0.55; P[RO + 2] = 0.02;
  P[BX(11)] = 1.45; P[BX(13)] = -1.5; P[BX(15)] = 0.05; P[BX(11) + 2] = -0.08;     // izquierda: pie delante
  P[BX(12)] = 0.05; P[BX(14)] = -1.55; P[BX(16)] = 0.75; P[BX(12) + 2] = 0.06;      // derecha: rodilla en el suelo
  const br = Math.sin(a.t * 1.7), wk = Math.sin(a.t * 2.3) * 0.12 * reach;
  P[BX(1)] = 0.32 + 0.04 * br; P[BX(2)] = 0.18; P[BX(3)] = 0.1; P[BX(4)] = 0.35;
  for (let s = 0; s < 2; s++) { const side = s ? 1 : -1; P[BX(5 + s)] = 0.9 * reach + (s ? wk : -wk); P[BX(5 + s) + 2] = side * 0.12; P[BX(7 + s)] = 0.55; P[BX(9 + s)] = 0.2; }
}
// teléfono en la oreja (mano derecha)
export function overlayPhone(a, P, dt, w) {
  if (w < 0.01) return;
  mixTo(P, BX(6), 0.35, w); mixTo(P, BX(6) + 2, 0.55, w); mixTo(P, BX(8), 2.35, w); mixTo(P, BX(8) + 1, 0.3, w); mixTo(P, BX(10), 0.3, w); mixTo(P, BX(10) + 1, -0.6, w);
  P[BX(4) + 2] += 0.08 * w; if (w > 0.5) P[PHONE_I] = 1;
}
// grabando con el móvil (dos manos delante, a la altura de la cara)
export function overlayFilm(a, P, dt, w) {
  if (w < 0.01) return;
  for (let s = 0; s < 2; s++) { const side = s ? 1 : -1; mixTo(P, BX(5 + s), 1.05, w); mixTo(P, BX(5 + s) + 2, -side * 0.12, w); mixTo(P, BX(7 + s), 1.25, w); mixTo(P, BX(7 + s) + 1, side * 0.4, w); }
  P[BX(4)] += 0.05 * w; if (w > 0.5) P[PHONE_I] = 1;
}
// manos a la cabeza (susto)
export function overlayShock(a, P, dt, w) {
  if (w < 0.01) return;
  for (let s = 0; s < 2; s++) { const side = s ? 1 : -1; mixTo(P, BX(5 + s), 2.3, w); mixTo(P, BX(5 + s) + 2, side * 0.55, w); mixTo(P, BX(7 + s), 2.0, w); mixTo(P, BX(9 + s), 0.3, w); }
  P[BX(4)] -= 0.12 * w; P[BX(1)] += 0.06 * w;
}
// tirado en el suelo (o volando tras el golpe)
export function poseDown(a, P, dt, look, air) {
  zero(P, look); a.t += dt;
  const fl = air ? Math.sin(a.t * 9) * 0.6 : 0;
  P[BX(11)] = 0.25 + fl; P[BX(11) + 2] = -0.3; P[BX(13)] = -0.45; P[BX(15)] = 0.3;
  P[BX(12)] = -0.05 - fl; P[BX(12) + 2] = 0.22; P[BX(14)] = -0.15; P[BX(16)] = 0.3;
  P[BX(5)] = 0.3 + fl; P[BX(5) + 2] = -1.2; P[BX(7)] = 0.5;
  P[BX(6)] = -0.2 - fl; P[BX(6) + 2] = 1.05; P[BX(8)] = 0.35;
  P[BX(1)] = 0.05; P[BX(4)] = -0.25; P[BX(4) + 1] = 0.5; P[BX(3) + 1] = 0.2;
}
// levantarse (e: 0 tumbado → 1 de pie); se combina con el giro de la raíz
export function poseGetup(a, P, dt, look, e) {
  poseLoco(a, P, dt, 0, look);
  const s = Math.sin(e * Math.PI);
  P[BX(11)] = P[BX(12)] = 1.25 * s; P[BX(13)] = P[BX(14)] = -1.9 * s; P[BX(15)] = P[BX(16)] = 0.6 * s;
  P[RO + 1] = look.hipY - 0.4 * s;
  P[BX(1)] = -0.5 * s; P[BX(5)] = P[BX(6)] = 0.6 * s; P[BX(7)] = P[BX(8)] = 0.5 * s;
}
// fundido entre estados: al cambiar de clave se parte de la pose anterior
export function settle(a, key, dt, dur = 0.3) {
  if (key !== a.key) { if (a.key) { a.from.set(a.pose); a.fade = 0; a.fadeDur = dur; } else a.fade = 1; a.key = key; }
  a.fade = Math.min(1, a.fade + dt / a.fadeDur);
  if (a.fade >= 1) { a.pose.set(a.tgt); return a.pose; }
  const e = a.fade * a.fade * (3 - 2 * a.fade), F = a.from, T = a.tgt, O = a.pose;
  for (let i = 0; i < POSE_N; i++) O[i] = F[i] + (T[i] - F[i]) * e;
  return O;
}

// ======================================================================= cinemática directa → textura
const WR = new Float32Array(NB * 9), WT = new Float32Array(NB * 3), LM = new Float32Array(9), DM = new Float32Array(NB * 12);
function eulerXYZ(o, x, y, z) {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  const ae = a * e, af = a * f, be = b * e, bf = b * f;
  o[0] = c * e; o[1] = -c * f; o[2] = d;
  o[3] = af + be * d; o[4] = ae - bf * d; o[5] = -b * c;
  o[6] = bf - ae * d; o[7] = be + af * d; o[8] = a * c;
}
function mul3(out, o, A, ao, B) {
  for (let i = 0; i < 3; i++) {
    const a0 = A[ao + i * 3], a1 = A[ao + i * 3 + 1], a2 = A[ao + i * 3 + 2];
    out[o + i * 3] = a0 * B[0] + a1 * B[3] + a2 * B[6];
    out[o + i * 3 + 1] = a0 * B[1] + a1 * B[4] + a2 * B[7];
    out[o + i * 3 + 2] = a0 * B[2] + a1 * B[5] + a2 * B[8];
  }
}
export function rootYXZ(R, x, y, z) {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  const ce = c * e, cf = c * f, de = d * e, df = d * f;
  R[0] = ce + df * b; R[1] = de * b - cf; R[2] = a * d;
  R[3] = a * f; R[4] = a * e; R[5] = -b;
  R[6] = cf * b - de; R[7] = df + ce * b; R[8] = a * c;
  return R;
}
const xf = (b, x, y, z, out, k) => { const m = b * 12; out[k] = DM[m] * x + DM[m + 1] * y + DM[m + 2] * z + DM[m + 3]; out[k + 1] = DM[m + 4] * x + DM[m + 5] * y + DM[m + 6] * z + DM[m + 7]; out[k + 2] = DM[m + 8] * x + DM[m + 9] * y + DM[m + 10] * z + DM[m + 11]; };
const _g = new Float32Array(6), _M9 = new Float32Array(9);
// propMode: 0 nada, 1 bastón en la mano, 2 carrito, 3 bastón sentado (entre las manos)
// cinemática directa: posiciones de las articulaciones (WT) y rotaciones de mundo (WR) de los 17 huesos
function fk(R, tx, ty, tz, P, look) {
  const S = look.S, g = look.g;
  for (let b = 0; b < 17; b++) {
    eulerXYZ(LM, P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
    if (b === 0) {
      mul3(WR, 0, R, 0, LM);
      const ox = P[RO] * g, oy = P[RO + 1] * g, oz = P[RO + 2] * g;
      WT[0] = tx + R[0] * ox + R[1] * oy + R[2] * oz; WT[1] = ty + R[3] * ox + R[4] * oy + R[5] * oz; WT[2] = tz + R[6] * ox + R[7] * oy + R[8] * oz;
    } else {
      const p = PAR[b], r = p * 9;
      const dx = (REST[b * 3] - REST[p * 3]) * S[p * 3] * g, dy = (REST[b * 3 + 1] - REST[p * 3 + 1]) * S[p * 3 + 1] * g, dz = (REST[b * 3 + 2] - REST[p * 3 + 2]) * S[p * 3 + 2] * g;
      WT[b * 3] = WT[p * 3] + WR[r] * dx + WR[r + 1] * dy + WR[r + 2] * dz;
      WT[b * 3 + 1] = WT[p * 3 + 1] + WR[r + 3] * dx + WR[r + 4] * dy + WR[r + 5] * dz;
      WT[b * 3 + 2] = WT[p * 3 + 2] + WR[r + 6] * dx + WR[r + 7] * dy + WR[r + 8] * dz;
      mul3(WR, b * 9, WR, r, LM);
    }
  }
}
export function writeBones(data, row, R, tx, ty, tz, P, look, propMode = 0, groundY = 0, sit = 0) {
  const S = look.S, g = look.g;
  for (let b = 0; b < 17; b++) {
    eulerXYZ(LM, P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
    if (b === 0) {
      mul3(WR, 0, R, 0, LM);
      const ox = P[RO] * g, oy = P[RO + 1] * g, oz = P[RO + 2] * g;
      WT[0] = tx + R[0] * ox + R[1] * oy + R[2] * oz; WT[1] = ty + R[3] * ox + R[4] * oy + R[5] * oz; WT[2] = tz + R[6] * ox + R[7] * oy + R[8] * oz;
    } else {
      const p = PAR[b], r = p * 9;
      const dx = (REST[b * 3] - REST[p * 3]) * S[p * 3] * g, dy = (REST[b * 3 + 1] - REST[p * 3 + 1]) * S[p * 3 + 1] * g, dz = (REST[b * 3 + 2] - REST[p * 3 + 2]) * S[p * 3 + 2] * g;
      WT[b * 3] = WT[p * 3] + WR[r] * dx + WR[r + 1] * dy + WR[r + 2] * dz;
      WT[b * 3 + 1] = WT[p * 3 + 1] + WR[r + 3] * dx + WR[r + 4] * dy + WR[r + 5] * dz;
      WT[b * 3 + 2] = WT[p * 3 + 2] + WR[r + 6] * dx + WR[r + 7] * dy + WR[r + 8] * dz;
      mul3(WR, b * 9, WR, r, LM);
    }
    const r = b * 9, sx = S[b * 3] * g, sy = S[b * 3 + 1] * g, sz = S[b * 3 + 2] * g, rx = REST[b * 3], ry = REST[b * 3 + 1], rz = REST[b * 3 + 2], m = b * 12;
    for (let i = 0; i < 3; i++) {
      const m0 = WR[r + i * 3] * sx, m1 = WR[r + i * 3 + 1] * sy, m2 = WR[r + i * 3 + 2] * sz;
      DM[m + i * 4] = m0; DM[m + i * 4 + 1] = m1; DM[m + i * 4 + 2] = m2; DM[m + i * 4 + 3] = WT[b * 3 + i] - (m0 * rx + m1 * ry + m2 * rz);
    }
  }
  // hueso libre de los complementos
  const m = 17 * 12; DM.fill(0, m, m + 12);
  if (propMode === 1 || propMode === 3) {
    xf(10, 0.176, 0.835, -0.012, _g, 0);
    if (propMode === 3) { xf(9, -0.176, 0.835, -0.012, _g, 3); _g[0] = (_g[0] + _g[3]) / 2; _g[1] = (_g[1] + _g[4]) / 2 + 0.02; _g[2] = (_g[2] + _g[5]) / 2; }
    const sy = Math.max(0.2, _g[1] - groundY);
    for (let i = 0; i < 3; i++) { DM[m + i * 4] = R[i * 3] * g; DM[m + i * 4 + 1] = R[i * 3 + 1] * sy; DM[m + i * 4 + 2] = R[i * 3 + 2] * g; DM[m + i * 4 + 3] = _g[i]; }
  } else if (propMode === 2) {
    xf(10, 0.176, 0.84, -0.01, _g, 0);
    const hh = _g[1] - (groundY + 0.075 * g), c = clamp(hh / (0.86 * g), 0.2, 1), t = -Math.acos(c);
    eulerXYZ(LM, t, 0, 0); const M = _M9; mul3(M, 0, R, 0, LM);
    for (let i = 0; i < 3; i++) { DM[m + i * 4] = M[i * 3] * g; DM[m + i * 4 + 1] = M[i * 3 + 1] * g; DM[m + i * 4 + 2] = M[i * 3 + 2] * g; DM[m + i * 4 + 3] = _g[i]; }
  }
  data.set(DM, row * TEXW * 4);
  // falda sobre el regazo según lo flexionados que estén los muslos (sentado, levantándose)
  data[row * TEXW * 4 + 70 * 4] = sit || clamp(((P[33] + P[36]) / 2 + P[0] - 0.6) / 0.7, 0, 1);
  data[row * TEXW * 4 + 70 * 4 + 1] = P[PHONE_I] || 0;
  data[row * TEXW * 4 + 70 * 4 + 2] = P[BLINK_I] || 0;
  data[row * TEXW * 4 + 70 * 4 + 3] = P[SPEECH_I] || 0;
}

// ======================================================================= multitud (vecinos)
// Un cuerpo detallado (LOD0, < lodDist) y uno simple (LOD1, pelo incluido); el pelo/sombrero de LOD0 va
// en mallas aparte por estilo (sin sombra). Cada malla dibuja solo las filas que le tocan.
export function createCrowd(scene, max, { lodDist = 40 } = {}) {
  const data = new Float32Array(TEXW * max * 4);
  const tex = new THREE.DataTexture(data, TEXW, max, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.needsUpdate = true;
  const { mat, depth } = makeMaterials(tex);
  const G0 = geometries(1), G1 = geometries(0), G3 = geometries(3);
  const mk = (geo, name, shadow) => {
    const m = new THREE.Mesh(instGeo(geo, max), mat); m.name = name; m.customDepthMaterial = depth;
    m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = true; m.visible = false; scene.add(m); return m;
  };
  const body0 = mk(G0.body, 'people-body0', true), body1 = mk(G1.body, 'people-body1', true), extra = mk(G0.extras, 'people-extra0', true);
  const tops = G0.tops.map((g, i) => mk(g, 'people-top' + i, false));
  const body2 = mk(G3.body, 'people-body2', false);
  const B2 = 3 + tops.length;
  const frustum = new THREE.Frustum(), vp = new THREE.Matrix4();
  const bounds = new THREE.Sphere(new THREE.Vector3(),3);
  let recortar = false;
  const meshes = [body0, body1, extra, ...tops, body2], cnt = new Int32Array(meshes.length);
  const XM = XMASK;                 // falda, delantal, bolso, mochila, carrito, bastón, pan, bolsa, andador (+ móvil según la pose)
  const R = new Float32Array(9);
  const lod2 = lodDist * lodDist;
  return {
    data, tex, meshes, lodDist,
    setLook(row, look) { writeLook(data, row, look); },
    begin(camera) {
      cnt.fill(0);
      recortar=!!camera;
      if (camera) {
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      }
    },
    // pose: Float32Array POSE_N; root: posición, yaw/pitch/roll (YXZ); d2: distancia² a la cámara
    add(row, look, pose, x, y, z, pitch, yaw, roll, d2, propMode = 0, groundY = y, sit = 0) {
      if (d2 >= LOD.peopleFar * LOD.peopleFar) return;             // no se dibuja: ni huesos que escribir
      // Los lejanos no proyectan sombra. Mantener la simulación y las
      // poses, pero omitir el envío de sus huesos si están fuera de cámara.
      if (recortar && d2>=LOD.peopleShadow*LOD.peopleShadow) {
        bounds.center.set(x,y+.9,z);
        if (!frustum.intersectsSphere(bounds)) return;
      }
      rootYXZ(R, pitch, yaw, roll);
      writeBones(data, row, R, x, y, z, pose, look, propMode, groundY, sit);
      const put = mi => { meshes[mi].geometry.attributes.aRow.array[cnt[mi]++] = row; };
      // distancias por calidad (src/lod.js): detallado, simple con sombra, muy simple sin sombra, nada
      const nr = Math.min(lod2, LOD.peopleNear * LOD.peopleNear);
      if (d2 < nr) { put(0); if ((look.mask & XM) || pose[PHONE_I] > 0.5) put(2); if (look.top >= 0) put(3 + look.top); }
      else if (d2 < LOD.peopleShadow * LOD.peopleShadow) put(1);
      else put(B2);
    },
    end() {
      meshes.forEach((m, i) => { const g = m.geometry; g.instanceCount = cnt[i]; m.visible = cnt[i] > 0; if (cnt[i]) { const a = g.attributes.aRow; a.clearUpdateRanges(); a.addUpdateRange(0, cnt[i]); a.needsUpdate = true; } });
      tex.needsUpdate = true;
    },
    triangles() { let t = 0; meshes.forEach((m, i) => { t += cnt[i] * m.geometry.index.count / 3; }); return t; },
  };
}

// ======================================================================= figura suelta (jugador, misiones)
const isGrey = h => { _c.setHex(h); const mx = Math.max(_c.r, _c.g, _c.b), mn = Math.min(_c.r, _c.g, _c.b); return mx > 0.25 && mx - mn < 0.06 * mx + 0.02; };
function hash(n) { let s = n | 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function lookFromOpts(opts = {}) {
  if (!Object.keys(opts).length) {
    // protagonista: chaval del pueblo con polo, vaqueros y zapatillas
    const L = makeLook(hash(7), 'adult', { female: false, plain: true, hairStyle: 0, skin: 0xd4986f, hair: 0x221812 });
    L.cols[2] = 0x2f6b8f; L.cols[3] = 0xf3f2ee; L.cols[4] = 0x34507a; L.cols[6] = 0xeeeeea; L.cols[11] = 0xf2f2ee;
    L.prm[2] = 1; L.prm[3] = 0.33; L.prm[4] = 1; L.prm[5] = 0.97; L.prm[6] = 0; L.prm[7] = 0; L.prm[11] = 0; L.prm[13] = 0;
    L.prm[0] = (L.prm[0] | (1 << (MB.collar - 1))) & ~(1 << (MB.skirt - 1)); L.prm[8] = 0; L.prm[1] = 1;
    L.g = 1.0; L.S.set([1.03, 1, 1], 6); L.mask = L.prm[0];
    return L;
  }
  const seed = ((opts.shirt ?? 1) * 31 + (opts.hair ?? 7) * 17 + (opts.pants ?? 3)) | 0;
  const rand = hash(seed);
  const elder = opts.hair !== undefined && isGrey(opts.hair);
  // uniformes: explícito (opts.uniform) o reconocido por los colores con que lo piden policia.js y ambulancia.js
  const uni = typeof opts.uniform === 'string' ? UNIFORM[opts.uniform] || 0 : opts.uniform || (opts.shirt === 0xc8e632 && opts.pants === 0x1c2638 ? 1 : opts.shirt === 0xe8d23a && opts.pants === 0x2f5d3a ? 2 : 0);
  const L = makeLook(rand, opts.kind || (elder ? 'elder' : 'adult'), { female: opts.female, skin: opts.skin, hair: opts.hair, top: opts.shirt, bottom: opts.pants, plain: true, hairStyle: uni === 1 ? 5 : uni === 2 ? (opts.female ? 8 : 0) : undefined });
  if (opts.pants !== undefined && opts.pants === opts.shirt) { L.prm[5] = 0.5; L.prm[6] = 3; L.prm[8] = 0; }   // traje entero (cura)
  if (uni === 1 || uni === 2) {
    // prm: [mask, cara, estilo arriba, manga, pierna, cintura, estilo abajo, zapato, vestido, delantal, pelo, escote, fem, peso, holgura, falda]
    const navy = 0x1b2440;
    L.cols[2] = uni === 1 ? navy : opts.shirt; L.cols[3] = uni === 1 ? opts.shirt : 0x2f6b3a; L.cols[4] = uni === 1 ? navy : opts.pants;
    L.cols[6] = 0x161414; L.cols[11] = 0x111111; L.cols[7] = L.cols[0]; L.cols[9] = navy;
    L.prm[2] = 0; L.prm[3] = uni === 1 ? 0.97 : 0.36; L.prm[4] = 1; L.prm[5] = 0.97; L.prm[6] = 1; L.prm[7] = 1; L.prm[8] = 0; L.prm[9] = 0; L.prm[11] = 0;
    L.prm[0] = (L.prm[0] | (1 << (MB.collar - 1))) & ~(1 << (MB.skirt - 1)) & ~(1 << (MB.apron - 1));
    if (uni === 2 && opts.female) L.cols[9] = 0x1e1e21;      // goma de la coleta
    L.mask = L.prm[0];
  }
  L.uni = uni;
  return L;
}
const I3 = Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]);
export function makeFigure(opts = {}) {
  const look = lookFromOpts(opts);
  const data = new Float32Array(TEXW * 4);
  const tex = new THREE.DataTexture(data, TEXW, 1, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  const { mat, depth } = makeMaterials(tex);
  const G = geometries(2), root = new THREE.Group();
  const add = (geo, shadow) => {
    const g = instGeo(geo, 1); g.instanceCount = 1;
    const m = new THREE.Mesh(g, mat); m.customDepthMaterial = depth; m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false; root.add(m); return m;
  };
  add(G.body, true); add(G.extras, true).visible = !!(look.mask & XMASK); if (look.top >= 0) add(G.tops[look.top], true);
  writeLook(data, 0, look);
  root.userData = { look, anim: newAnim(1), data, tex, clock: 0 };
  animateFigure(root, 0, 0);
  return root;
}
export function animateFigure(root, dt, speed) {
  const u = root.userData, a = u.anim, look = u.look, T = a.tgt;
  if (!a) return;
  a.limp = u.limp || 0;
  poseLoco(a, T, dt, speed, look);
  if (u.wave) {         // vecino esperando: saluda de vez en cuando
    u.clock += dt; const ph = u.clock % 5;
    a.waveW += ((ph < 2.4 ? 1 : 0) - a.waveW) * Math.min(1, dt * 5);
    overlayWave(a, T, dt, a.waveW);
  }
  settle(a, 'loco', dt);
  writeBones(u.data, 0, I3, 0, 0, 0, a.pose, look, look.cane ? 1 : look.cart ? 2 : 0, 0);
  u.tex.needsUpdate = true;
}

// ======================================================================= muñeco articulado (atropellos, caídas)
// Partículas con restricciones (Verlet + proyección de posiciones): cabeza, cuello, pecho, pelvis, hombros,
// codos, muñecas, caderas, rodillas, tobillos y punteras, con masas reales, articulaciones con topes (rodilla y
// codo de bisagra, sin hiperextensión; cadera, columna y cuello con límites), contacto con el suelo (rozamiento),
// con los muros del colisionador y con cajas móviles (coches: capó, parabrisas, techo). Al final, la pose se
// vuelve a escribir como ángulos de los huesos del esqueleto de arriba, así que se dibuja con la misma malla.
export const RJ = { pelvis: 0, chest: 1, neck: 2, head: 3, shL: 4, shR: 5, elL: 6, elR: 7, haL: 8, haR: 9, hipL: 10, hipR: 11, knL: 12, knR: 13, anL: 14, anR: 15, toL: 16, toR: 17 };
const NJ = 18;
const RMASS = [0.15, 0.2, 0.03, 0.08, 0.035, 0.035, 0.022, 0.022, 0.013, 0.013, 0.07, 0.07, 0.055, 0.055, 0.022, 0.022, 0.01, 0.01];
const RRAD = [0.13, 0.14, 0.06, 0.11, 0.06, 0.06, 0.05, 0.05, 0.045, 0.045, 0.08, 0.08, 0.06, 0.06, 0.05, 0.05, 0.035, 0.035];
// restricciones de distancia [a, b, rigidez]
const RCON = [
  [0, 10, 1], [0, 11, 1], [10, 11, 1], [0, 1, 0.9], [1, 4, 1], [1, 5, 1], [4, 5, 1], [1, 2, 1], [2, 3, 1],
  [10, 4, 0.5], [11, 5, 0.5], [10, 5, 0.35], [11, 4, 0.35], [0, 4, 0.5], [0, 5, 0.5], [2, 4, 0.8], [2, 5, 0.8], [3, 4, 0.35], [3, 5, 0.35], [3, 1, 0.5],
  [4, 6, 1], [6, 8, 1], [5, 7, 1], [7, 9, 1],
  [10, 12, 1], [12, 14, 1], [14, 16, 1], [12, 16, 1], [11, 13, 1], [13, 15, 1], [15, 17, 1], [13, 17, 1],
];
// distancias mínimas [a, b, d] (topes: no doblarse del todo, piernas y brazos que no se atraviesan)
const RMIN = [[10, 14, 0.28], [11, 15, 0.28], [4, 8, 0.12], [5, 9, 0.12], [12, 13, 0.1], [14, 15, 0.08], [3, 0, 0.5], [3, 10, 0.5], [3, 11, 0.5], [6, 0, 0.12], [7, 0, 0.12], [8, 3, 0.12], [9, 3, 0.12], [1, 12, 0.35], [1, 13, 0.35]];
const _r3 = new Float64Array(3);
export function makeRagdoll(look, R, tx, ty, tz, P) {
  const g = look.g, n = NJ;
  const x = new Float64Array(n * 3), xp = new Float64Array(n * 3), m = new Float64Array(n), im = new Float64Array(n);
  fk(R, tx, ty, tz, P, look);
  const J = (b, k) => WT[b * 3 + k];
  const put = (i, b, ox = 0, oy = 0, oz = 0) => {   // articulación b + desplazamiento en el sistema de su hueso
    const r = b * 9;
    for (let k = 0; k < 3; k++) x[i * 3 + k] = J(b, k) + (WR[r + k * 3] * ox + WR[r + k * 3 + 1] * oy + WR[r + k * 3 + 2] * oz) * g;
  };
  put(0, 0); put(1, 2); put(2, 3); put(3, 4, 0, 0.09, -0.01);
  put(4, 5); put(5, 6); put(6, 7); put(7, 8); put(8, 9, 0, -0.07, 0); put(9, 10, 0, -0.07, 0);
  put(10, 11); put(11, 12); put(12, 13); put(13, 14); put(14, 15); put(15, 16); put(16, 15, 0, -0.05, -0.15); put(17, 16, 0, -0.05, -0.15);
  const W = look.child ? 28 : look.teen ? 55 : 72 * (1 + (look.prm?.[13] || 0) * 0.3) * (look.female ? 0.88 : 1);
  for (let i = 0; i < n; i++) { m[i] = RMASS[i] * W; im[i] = 1 / m[i]; }
  xp.set(x);
  const rest = RCON.map(([a, b]) => Math.hypot(x[a * 3] - x[b * 3], x[a * 3 + 1] - x[b * 3 + 1], x[a * 3 + 2] - x[b * 3 + 2]));
  return { look, n, x, xp, m, im, rest, W, t: 0, rest_t: 0, asleep: false, contact: new Uint8Array(n), maxHit: 0, headHit: 0, carHit: 0, ground: 0 };
}
// fija la velocidad inicial (m/s) de todas las partículas
export function ragdollVel(rd, vx, vy, vz, h = 1 / 120) {
  for (let i = 0; i < rd.n; i++) { rd.xp[i * 3] = rd.x[i * 3] - vx * h; rd.xp[i * 3 + 1] = rd.x[i * 3 + 1] - vy * h; rd.xp[i * 3 + 2] = rd.x[i * 3 + 2] - vz * h; }
}
// Un paso. env: { ground(x,z) → y, walls(p:{x,z}, r, top) → bool (empuja p fuera), boxes: [{x,z,h,hl,hw,y0,vx,vz,w,top(lo,la)→y, J:{x,z,n}, mass}] }
export function stepRagdoll(rd, h, env) {
  const { x, xp, im, n } = rd;
  const damp = rd.asleep ? 0 : 0.998;
  // integración (Verlet)
  for (let i = 0; i < n; i++) {
    const k = i * 3;
    const vx = (x[k] - xp[k]) * damp, vy = (x[k + 1] - xp[k + 1]) * damp, vz = (x[k + 2] - xp[k + 2]) * damp;
    xp[k] = x[k]; xp[k + 1] = x[k + 1]; xp[k + 2] = x[k + 2];
    x[k] += vx; x[k + 1] += vy - 9.81 * h * h; x[k + 2] += vz;
  }
  rd.contact.fill(0);
  for (let it = 0; it < 6; it++) {
    for (let c = 0; c < RCON.length; c++) {
      const [a, b, st] = RCON[c], ka = a * 3, kb = b * 3;
      const dx = x[kb] - x[ka], dy = x[kb + 1] - x[ka + 1], dz = x[kb + 2] - x[ka + 2], d = Math.hypot(dx, dy, dz) || 1e-6;
      const w = im[a] + im[b], f = (d - rd.rest[c]) / d / w * st;
      x[ka] += dx * f * im[a]; x[ka + 1] += dy * f * im[a]; x[ka + 2] += dz * f * im[a];
      x[kb] -= dx * f * im[b]; x[kb + 1] -= dy * f * im[b]; x[kb + 2] -= dz * f * im[b];
    }
    for (const [a, b, dm] of RMIN) {
      const ka = a * 3, kb = b * 3, dx = x[kb] - x[ka], dy = x[kb + 1] - x[ka + 1], dz = x[kb + 2] - x[ka + 2], d = Math.hypot(dx, dy, dz) || 1e-6;
      if (d >= dm * rd.look.g) continue;
      const w = im[a] + im[b], f = (d - dm * rd.look.g) / d / w;
      x[ka] += dx * f * im[a]; x[ka + 1] += dy * f * im[a]; x[ka + 2] += dz * f * im[a];
      x[kb] -= dx * f * im[b]; x[kb + 1] -= dy * f * im[b]; x[kb + 2] -= dz * f * im[b];
    }
    hinges(rd);
  }
  collide(rd, h, env);
  rd.t += h;
}
// bisagras: rodillas sin hiperextensión (la rodilla queda por delante de la línea cadera–tobillo) y codos al revés
function hinges(rd) {
  const x = rd.x;
  // ejes del cuerpo: derecha (caderas), arriba (pelvis→pecho), delante = arriba × derecha
  const rx = x[33] - x[30], ry = x[34] - x[31], rz = x[35] - x[32], rl = Math.hypot(rx, ry, rz) || 1;
  const ux = x[3] - x[0], uy = x[4] - x[1], uz = x[5] - x[2], ul = Math.hypot(ux, uy, uz) || 1;
  const Rx = rx / rl, Ry = ry / rl, Rz = rz / rl, Ux = ux / ul, Uy = uy / ul, Uz = uz / ul;
  const Fx = Uy * Rz - Uz * Ry, Fy = Uz * Rx - Ux * Rz, Fz = Ux * Ry - Uy * Rx;
  const fix = (top, mid, bot, sgn) => {
    const kt = top * 3, km = mid * 3, kb = bot * 3;
    const ax = x[kb] - x[kt], ay = x[kb + 1] - x[kt + 1], az = x[kb + 2] - x[kt + 2], al = Math.hypot(ax, ay, az) || 1;
    const dx = ax / al, dy = ay / al, dz = az / al;
    // dirección "delante" perpendicular al segmento
    let px = Fx * sgn, py = Fy * sgn, pz = Fz * sgn; const dp = px * dx + py * dy + pz * dz; px -= dx * dp; py -= dy * dp; pz -= dz * dp;
    const pl = Math.hypot(px, py, pz); if (pl < 0.2) return; px /= pl; py /= pl; pz /= pl;
    const mx = (x[kt] + x[kb]) / 2, my = (x[kt + 1] + x[kb + 1]) / 2, mz = (x[kt + 2] + x[kb + 2]) / 2;
    const e = (x[km] - mx) * px + (x[km + 1] - my) * py + (x[km + 2] - mz) * pz;
    if (e >= 0.01) return;
    const k = (0.01 - e) * 0.7;
    x[km] += px * k; x[km + 1] += py * k; x[km + 2] += pz * k;
    x[kt] -= px * k * 0.25; x[kt + 1] -= py * k * 0.25; x[kt + 2] -= pz * k * 0.25;
    x[kb] -= px * k * 0.25; x[kb + 1] -= py * k * 0.25; x[kb + 2] -= pz * k * 0.25;
  };
  fix(10, 12, 14, 1); fix(11, 13, 15, 1);      // rodillas: hacia delante
  fix(4, 6, 8, -1); fix(5, 7, 9, -1);          // codos: hacia atrás
  // la cadera no se va muy atrás (extensión) ni la cabeza se dobla del todo hacia atrás
  for (const [hip, kn] of [[10, 12], [11, 13]]) {
    const kh = hip * 3, kk = kn * 3, tx = x[kk] - x[kh], ty = x[kk + 1] - x[kh + 1], tz = x[kk + 2] - x[kh + 2];
    const tl = Math.hypot(tx, ty, tz) || 1, back = -(tx * Fx + ty * Fy + tz * Fz) / tl;
    if (back > 0.45) { const k = (back - 0.45) * tl * 0.5; x[kk] += Fx * k; x[kk + 1] += Fy * k; x[kk + 2] += Fz * k; }
  }
  {
    const kh = 9, kn = 6, tx = x[kh] - x[kn], ty = x[kh + 1] - x[kn + 1], tz = x[kh + 2] - x[kn + 2], tl = Math.hypot(tx, ty, tz) || 1;
    const back = -(tx * Fx + ty * Fy + tz * Fz) / tl;
    if (back > 0.6) { const k = (back - 0.6) * tl * 0.5; x[kh] += Fx * k; x[kh + 1] += Fy * k; x[kh + 2] += Fz * k; }
  }
}
const _wp = { x: 0, z: 0 };
function collide(rd, h, env) {
  const { x, xp, n, im } = rd;
  // cajas móviles (coches): la parte de arriba sigue el perfil del coche (paragolpes, capó, parabrisas, techo)
  for (const B of env.boxes || []) {
    const fx = Math.sin(B.h), fz = -Math.cos(B.h), rx = -fz, rz = fx;
    for (let i = 0; i < n; i++) {
      const k = i * 3, r = RRAD[i];
      const dx = x[k] - B.x, dz = x[k + 2] - B.z;
      const lo = dx * fx + dz * fz, la = dx * rx + dz * rz;
      if (Math.abs(lo) > B.hl + r || Math.abs(la) > B.hw + r) continue;
      const top = B.top(lo, la) + r, y = x[k + 1] - B.y0;
      if (y > top || y < -0.2) continue;
      // salida más corta: por arriba, por los lados o por delante/detrás
      const pu = top - y, pf = B.hl + r - lo, pb = lo + B.hl + r, pr = B.hw + r - la, pl = la + B.hw + r;
      let nx = 0, ny = 0, nz = 0, pen = pu;
      ny = 1;
      if (pf < pen) { pen = pf; nx = fx; ny = 0; nz = fz; }
      if (pb < pen) { pen = pb; nx = -fx; ny = 0; nz = -fz; }
      if (pr < pen) { pen = pr; nx = rx; ny = 0; nz = rz; }
      if (pl < pen) { pen = pl; nx = -rx; ny = 0; nz = -rz; }
      // velocidad del coche en ese punto
      const cvx = B.vx - B.w * dz, cvz = B.vz + B.w * dx;
      const vx = (x[k] - xp[k]) / h, vy = (x[k + 1] - xp[k + 1]) / h, vz = (x[k + 2] - xp[k + 2]) / h;
      const rvx = vx - cvx, rvy = vy, rvz = vz - cvz, vn = rvx * nx + rvy * ny + rvz * nz;
      x[k] += nx * pen; x[k + 1] += ny * pen; x[k + 2] += nz * pen;
      if (vn < 0) {
        // choque casi plástico + rozamiento con la chapa
        const e = 0.12, mu = 0.45;
        let nvx = rvx - nx * vn * (1 + e), nvy = rvy - ny * vn * (1 + e), nvz = rvz - nz * vn * (1 + e);
        const tvx = nvx - nx * (nvx * nx + nvy * ny + nvz * nz), tvy = nvy - ny * (nvx * nx + nvy * ny + nvz * nz), tvz = nvz - nz * (nvx * nx + nvy * ny + nvz * nz);
        const tl = Math.hypot(tvx, tvy, tvz), cut = Math.min(tl, mu * -vn * (1 + e));
        if (tl > 1e-6) { nvx -= tvx / tl * cut; nvy -= tvy / tl * cut; nvz -= tvz / tl * cut; }
        const ovx = nvx + cvx, ovy = nvy, ovz = nvz + cvz;
        xp[k] = x[k] - ovx * h; xp[k + 1] = x[k + 1] - ovy * h; xp[k + 2] = x[k + 2] - ovz * h;
        const dvx = ovx - vx, dvy = ovy - vy, dvz = ovz - vz, dv = Math.hypot(dvx, dvy, dvz);
        // reacción sobre el coche (cantidad de movimiento que se lleva la persona)
        if (B.J) { const mi = 1 / im[i]; B.J.x -= dvx * mi; B.J.z -= dvz * mi; B.J.n++; B.J.px += x[k]; B.J.pz += x[k + 2]; B.J.py += x[k + 1] - B.y0; }
        rd.carHit = Math.max(rd.carHit, dv);
        if (i === 3) { rd.headHit = Math.max(rd.headHit, dv); if (ny > 0.5 && B.J) B.J.head = Math.max(B.J.head || 0, dv); }
        rd.maxHit = Math.max(rd.maxHit, dv);
      }
      rd.contact[i] = 2;
    }
  }
  // muros (en planta) y suelo
  for (let i = 0; i < n; i++) {
    const k = i * 3, r = RRAD[i];
    if (env.walls) {
      _wp.x = x[k]; _wp.z = x[k + 2];
      if (env.walls(_wp, r, x[k + 1])) {
        const ex = _wp.x - x[k], ez = _wp.z - x[k + 2], el = Math.hypot(ex, ez) || 1;
        const vx = (x[k] - xp[k]) / h, vz = (x[k + 2] - xp[k + 2]) / h, vn = (vx * ex + vz * ez) / el;
        x[k] = _wp.x; x[k + 2] = _wp.z;
        if (vn < 0) { const nx = ex / el, nz = ez / el; xp[k] = x[k] - (vx - nx * vn * 1.2) * h * 0.7; xp[k + 2] = x[k + 2] - (vz - nz * vn * 1.2) * h * 0.7; if (-vn > rd.maxHit) rd.maxHit = -vn; if (i === 3) rd.headHit = Math.max(rd.headHit, -vn); }
      }
    }
    const gy = env.ground(x[k], x[k + 2]) + r;
    if (x[k + 1] < gy) {
      const vy = (x[k + 1] - xp[k + 1]) / h;
      x[k + 1] = gy;
      // rozamiento de Coulomb con el suelo (la ropa sobre el asfalto: μ ≈ 0,6)
      const vx = (x[k] - xp[k]) / h, vz = (x[k + 2] - xp[k + 2]) / h, vt = Math.hypot(vx, vz);
      const cut = Math.min(vt, 0.6 * Math.max(0, -vy) + 9.81 * 0.6 * h * 4);
      const nvx = vt > 1e-6 ? vx - vx / vt * cut : 0, nvz = vt > 1e-6 ? vz - vz / vt * cut : 0;
      xp[k] = x[k] - nvx * h; xp[k + 2] = x[k + 2] - nvz * h;
      xp[k + 1] = x[k + 1] - Math.max(0, -vy * 0.15) * h;      // casi sin rebote
      if (-vy > 1.5) { rd.maxHit = Math.max(rd.maxHit, -vy); if (i === 3) rd.headHit = Math.max(rd.headHit, -vy); }
      rd.contact[i] = 1;
    }
  }
}
// energía cinética media (para saber cuándo se ha quedado quieto)
export function ragdollSpeed(rd, h) {
  let s = 0; for (let i = 0; i < rd.n * 3; i++) { const d = rd.x[i] - rd.xp[i]; s += d * d; }
  return Math.sqrt(s / rd.n) / h;
}
export function ragdollCenter(rd, out = {}) { out.x = rd.x[0]; out.y = rd.x[1]; out.z = rd.x[2]; return out; }

// ---- de partículas a ángulos de hueso
const FR = new Float64Array(17 * 9);       // marcos de mundo por hueso (columnas X, Y, Z)
function nrm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; }
const _X = [0, 0, 0], _Y = [0, 0, 0], _Z = [0, 0, 0], _T = [0, 0, 0];
function setFrame(b, X, Y) {
  // ortonormaliza: Y manda, X se ajusta; Z = X × Y
  nrm(Y); const d = X[0] * Y[0] + X[1] * Y[1] + X[2] * Y[2];
  X[0] -= Y[0] * d; X[1] -= Y[1] * d; X[2] -= Y[2] * d;
  if (Math.hypot(X[0], X[1], X[2]) < 1e-4) { X[0] = Y[1]; X[1] = -Y[0]; X[2] = 0; if (Math.hypot(X[0], X[1]) < 1e-4) { X[0] = 1; X[1] = 0; X[2] = 0; } }
  nrm(X);
  const Zx = X[1] * Y[2] - X[2] * Y[1], Zy = X[2] * Y[0] - X[0] * Y[2], Zz = X[0] * Y[1] - X[1] * Y[0];
  const o = b * 9;
  FR[o] = X[0]; FR[o + 3] = X[1]; FR[o + 6] = X[2];
  FR[o + 1] = Y[0]; FR[o + 4] = Y[1]; FR[o + 7] = Y[2];
  FR[o + 2] = Zx; FR[o + 5] = Zy; FR[o + 8] = Zz;
}
const colX = (b, out) => { const o = b * 9; out[0] = FR[o]; out[1] = FR[o + 3]; out[2] = FR[o + 6]; return out; };
const sub = (x, a, b, out) => { out[0] = x[a * 3] - x[b * 3]; out[1] = x[a * 3 + 1] - x[b * 3 + 1]; out[2] = x[a * 3 + 2] - x[b * 3 + 2]; return out; };
// hueso de bisagra (brazo/muslo): Y = −dirección del segmento; la flexión del siguiente decide Z
function limbFrame(b, x, top, mid, bot, hintB, sgnZ) {
  sub(x, top, mid, _Y); nrm(_Y);
  const fx = x[bot * 3] - x[mid * 3], fy = x[bot * 3 + 1] - x[mid * 3 + 1], fz = x[bot * 3 + 2] - x[mid * 3 + 2], fl = Math.hypot(fx, fy, fz) || 1;
  const d = (fx * _Y[0] + fy * _Y[1] + fz * _Y[2]) / fl;
  const px = fx / fl - _Y[0] * d, py = fy / fl - _Y[1] * d, pz = fz / fl - _Y[2] * d, pl = Math.hypot(px, py, pz);
  colX(hintB, _X);
  if (pl > 0.2) {
    // Z = sgnZ · perpendicular de la flexión; X = Y × Z
    const Zx = px / pl * sgnZ, Zy = py / pl * sgnZ, Zz = pz / pl * sgnZ;
    const Xx = _Y[1] * Zz - _Y[2] * Zy, Xy = _Y[2] * Zx - _Y[0] * Zz, Xz = _Y[0] * Zy - _Y[1] * Zx;
    // transición suave hacia el eje de referencia cuando casi está recto
    const w = Math.min(1, (pl - 0.2) / 0.25);
    _X[0] = _X[0] * (1 - w) + Xx * w; _X[1] = _X[1] * (1 - w) + Xy * w; _X[2] = _X[2] * (1 - w) + Xz * w;
  }
  setFrame(b, _X, _Y);
}
function toEuler(M, o, P, b) {
  // M: matriz local fila-mayor (9) → Euler XYZ (como eulerXYZ)
  const m02 = clamp(M[o + 2], -1, 1);
  P[b * 3 + 1] = Math.asin(m02);
  if (Math.abs(m02) < 0.9999) { P[b * 3] = Math.atan2(-M[o + 5], M[o + 8]); P[b * 3 + 2] = Math.atan2(-M[o + 1], M[o]); }
  else { P[b * 3] = Math.atan2(M[o + 7], M[o + 4]); P[b * 3 + 2] = 0; }
}
const LOC = new Float64Array(9);
function localOf(Rp, op, b) {
  // LOC = Rpᵀ · FR[b]
  const o = b * 9;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) LOC[i * 3 + j] = Rp[op + i] * FR[o + j] + Rp[op + 3 + i] * FR[o + 3 + j] + Rp[op + 6 + i] * FR[o + 6 + j];
}
// Escribe en P (pose) los ángulos que reproducen el muñeco con la raíz (rx, ry, rz) y giro R (YXZ, solo yaw).
export function ragdollPose(rd, P, R, rx, ry, rz) {
  const x = rd.x, g = rd.look.g;
  // pelvis: X = caderas, Y = pelvis→pecho
  sub(x, 11, 10, _X); sub(x, 1, 0, _Y); setFrame(0, _X, _Y);
  sub(x, 5, 4, _X); sub(x, 2, 1, _Y); setFrame(2, _X, _Y);
  // columna: a medio camino
  colX(0, _X); colX(2, _T); _X[0] += _T[0]; _X[1] += _T[1]; _X[2] += _T[2];
  _Y[0] = FR[1] + FR[2 * 9 + 1]; _Y[1] = FR[4] + FR[2 * 9 + 4]; _Y[2] = FR[7] + FR[2 * 9 + 7]; setFrame(1, _X, _Y);
  colX(2, _X); sub(x, 3, 2, _Y); setFrame(3, _X, _Y); colX(2, _X); sub(x, 3, 2, _Y); setFrame(4, _X, _Y);
  // brazos: Z hacia delante de la flexión del codo (sgn −1), piernas: Z hacia atrás de la rodilla (+1)
  limbFrame(5, x, 4, 6, 8, 2, -1); limbFrame(6, x, 5, 7, 9, 2, -1);
  colX(5, _X); sub(x, 6, 8, _Y); setFrame(7, _X, _Y); colX(6, _X); sub(x, 7, 9, _Y); setFrame(8, _X, _Y);
  colX(7, _X); sub(x, 6, 8, _Y); setFrame(9, _X, _Y); colX(8, _X); sub(x, 7, 9, _Y); setFrame(10, _X, _Y);
  limbFrame(11, x, 10, 12, 14, 0, 1); limbFrame(12, x, 11, 13, 15, 0, 1);
  colX(11, _X); sub(x, 12, 14, _Y); setFrame(13, _X, _Y); colX(12, _X); sub(x, 13, 15, _Y); setFrame(14, _X, _Y);
  // pies: la puntera respecto al eje de la tibia
  for (const [b, an, to, sh] of [[15, 14, 16, 13], [16, 15, 17, 14]]) {
    colX(sh, _X);
    const tx = x[to * 3] - x[an * 3], ty = x[to * 3 + 1] - x[an * 3 + 1], tz = x[to * 3 + 2] - x[an * 3 + 2];
    const d = tx * _X[0] + ty * _X[1] + tz * _X[2]; let ux = tx - _X[0] * d, uy = ty - _X[1] * d, uz = tz - _X[2] * d; const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const a = -0.366, bb = -0.93, Wx = _X[1] * uz - _X[2] * uy, Wy = _X[2] * ux - _X[0] * uz, Wz = _X[0] * uy - _X[1] * ux;
    _Y[0] = a * ux - bb * Wx; _Y[1] = a * uy - bb * Wy; _Y[2] = a * uz - bb * Wz;
    setFrame(b, _X, _Y);
  }
  // ángulos locales
  P.fill(0);
  const Rr = new Float64Array(R);
  localOf(Rr, 0, 0); toEuler(LOC, 0, P, 0);
  for (let b = 1; b < 17; b++) { localOf(FR, PAR[b] * 9, b); toEuler(LOC, 0, P, b); }
  // raíz: desplazamiento de la pelvis en el sistema de la raíz
  const dx = x[0] - rx, dy = x[1] - ry, dz = x[2] - rz;
  P[RO] = (R[0] * dx + R[3] * dy + R[6] * dz) / g; P[RO + 1] = (R[1] * dx + R[4] * dy + R[7] * dz) / g; P[RO + 2] = (R[2] * dx + R[5] * dy + R[8] * dz) / g;
  return P;
}
// pose actual de una persona → punto de partida del muñeco (para npc: raíz con pitch/yaw/roll)
export function ragdollFromPose(look, pose, x, y, z, pitch, yaw, roll) {
  const R = rootYXZ(new Float32Array(9), pitch, yaw, roll);
  return makeRagdoll(look, R, x, y, z, pose);
}
// en el suelo, ¿boca arriba? (el pecho mira hacia arriba)
export function ragdollFaceUp(rd) {
  const x = rd.x;
  const rx = x[33] - x[30], ry = x[34] - x[31], rz = x[35] - x[32], ux = x[3] - x[0], uy = x[4] - x[1], uz = x[5] - x[2];
  const Fy = uz * rx - ux * rz;     // componente vertical de (arriba × derecha) = delante
  void ry; void uy;
  return Fy > 0;
}
// (pruebas) posiciones de las articulaciones de una pose
export function jointPositions(R, tx, ty, tz, P, look) { fk(R, tx, ty, tz, P, look); return Float64Array.from(WT); }
// pose arbitraria (muñeco, levantarse…) en una figura suelta (jugador): R = giro de la raíz, (x,y,z) en el
// sistema de la figura (si la figura está en el origen sin girar, coordenadas de mundo)
export function writeFigurePose(root, P, R, x, y, z) {
  const u = root.userData;
  writeBones(u.data, 0, R, x, y, z, P, u.look, 0, y);
  u.tex.needsUpdate = true;
}
