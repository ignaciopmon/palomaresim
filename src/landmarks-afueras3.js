import * as THREE from 'three';
import { C, tex, frameAt, fm, tr0, SEGS, segRect, support, olive, mulberry, pip, fenceRing, P } from './landmarks-afueras.js';
import { GINES, GELVES, COURT, onCourt, pathClearance } from './parks.js';
import { LANDMARK_IDS } from './landmarks.js';

// Huellas provisionales (Overture) que dibujan a mano este módulo y landmarks-afueras2.js. main.js llama a
// buildBuildings (que copia LANDMARK_IDS) ANTES que a buildLandmarks, así que los ids que devuelven los
// constructores llegan tarde para el dibujo: se registran aquí en cuanto termina de evaluarse el grafo de
// módulos (la importación es circular; el Set ya existe cuando corre la microtarea).
//   afueras2: IES Palomares (OV010074), Cash Barea (OV010115); afueras3: marquesinas de las gasolineras.
export const AFUERAS3_IDS = ['OV010074', 'OV010115', 'OV013283', 'OV002785'];
queueMicrotask(() => { try { for (const id of AFUERAS3_IDS) LANDMARK_IDS.add(id); } catch (e) { /* sin landmarks.js */ } });

// Tercera tanda de lugares reconocibles FUERA del centro (llamada desde landmarks-afueras.js).
//
//   buildAfueras3(H, far, near, town, gh, mats, hide) -> ids de huellas que se sustituyen
//
// Mismo esquema que landmarks-afueras.js / -afueras2.js: `far` se dibuja siempre (fundido por material),
// `near(x, z, r)` devuelve un Mesher de detalle que solo se ve a menos de r metros, los muros y volúmenes
// aportan su colisión a SEGS y `hide` retira los árboles genéricos (LiDAR) que se sustituyen por la especie
// real. Referencias: Street View (sept. 2026 salvo indicación), ortofoto PNOA del juego y OSM (town.json).
// Todo es procedural; los rótulos van en tipografía neutra, sin logotipos.

// ───────────────────────── rótulos: atlas propio (una llamada de dibujo) ─────────────────────────
const ROW = 128, ATW = 1024, ROWS = 8;
const signs = [];
function signUV(text, aspect, o = {}) {
  let i = signs.findIndex(q => q.text === text && q.aspect === aspect);
  if (i < 0) { i = signs.length; signs.push({ text, aspect, ...o }); }
  const w = Math.min(1, aspect * ROW / ATW), u0 = 0.5 - w / 2, u1 = 0.5 + w / 2;
  const v1 = 1 - i / ROWS, v0 = 1 - (i + 1) / ROWS;
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
}
function drawAtlas() {
  return tex(ATW, ROW * ROWS, (g) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, ATW, ROW * ROWS);
    signs.forEach((s, i) => {
      const w = Math.min(ATW, s.aspect * ROW), x0 = (ATW - w) / 2, y0 = i * ROW;
      g.fillStyle = s.bg || '#f4f4f0'; g.fillRect(x0, y0, w, ROW);
      if (s.draw) { s.draw(g, x0, y0, w, ROW); return; }
      g.fillStyle = s.fg || '#1d2a3a'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const lines = s.text.split('\n'), fs = Math.min(ROW * (lines.length > 1 ? 0.36 : 0.56), (w - 30) / Math.max(...lines.map(l => l.length)) * 1.6);
      g.font = `bold ${fs | 0}px Helvetica, Arial, sans-serif`;
      lines.forEach((l, k) => g.fillText(l, ATW / 2, y0 + ROW / 2 + (k - (lines.length - 1) / 2) * fs * 1.1, w - 24));
    });
  });
}
function signQuad(ms, M, x, y, z, w, h, uv) {
  const P4 = [[x - w / 2, y - h / 2, z], [x + w / 2, y - h / 2, z], [x + w / 2, y + h / 2, z], [x - w / 2, y + h / 2, z]].map(p => new THREE.Vector3(...p).applyMatrix4(M).toArray());
  const n = new THREE.Vector3(0, 0, 1).transformDirection(M);
  ms.quad('rotulos3', ...P4, uv, [n.x, n.y, n.z]);
}

// ───────────────────────── texturas ─────────────────────────
function noiseTex(seed, base, spots, rep = 1 / 3) {
  const R = mulberry(seed);
  return tex(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (const [n, col, s0, s1] of spots) for (let i = 0; i < n; i++) { g.fillStyle = col(R()); const s = s0 + R() * (s1 - s0); g.fillRect(R() * w, R() * h, s, s * (0.6 + R() * 0.8)); }
  }, rep, rep);
}
// grava blanca de mármol (isletas de rotonda)
const gravaTex = () => noiseTex(61, '#d9d6cf', [[2600, v => `rgba(${235 + v * 20 | 0},${232 + v * 20 | 0},${226 + v * 20 | 0},0.9)`, 2, 6], [1400, v => `rgba(${130 + v * 60 | 0},${126 + v * 60 | 0},${118 + v * 60 | 0},0.55)`, 1, 3]], 1 / 1.5);
// corteza de pino triturada (alcorques y parterres)
const mantilloTex = () => noiseTex(62, '#5a3d2a', [[2200, v => `rgba(${110 + v * 60 | 0},${70 + v * 40 | 0},${45 + v * 25 | 0},0.8)`, 2, 7], [900, v => `rgba(${40 + v * 20 | 0},${28 + v * 10 | 0},${20},0.6)`, 1, 4]], 1 / 1.5);
// tierra seca de albero y arcilla
const tierraTex = () => noiseTex(63, '#b89a72', [[1800, v => `rgba(${160 + v * 50 | 0},${130 + v * 40 | 0},${95 + v * 30 | 0},0.5)`, 2, 9], [500, v => `rgba(${120 + v * 30 | 0},${110 + v * 30 | 0},${70},0.45)`, 1, 3]], 1 / 3);
// hormigón impreso (losas de 0.6 × 0.4 con junta) de los paseos de las glorietas
function impresoTex() {
  const R = mulberry(64);
  return tex(256, 256, (g, w, h) => {
    g.fillStyle = '#cfc7b6'; g.fillRect(0, 0, w, h);
    const cw = w / 4, ch = h / 6;
    for (let r = 0; r < 6; r++) for (let c = 0; c < 4; c++) {
      const x = c * cw + (r % 2) * cw / 2, k = 0.9 + R() * 0.12;
      g.fillStyle = `rgb(${214 * k | 0},${206 * k | 0},${190 * k | 0})`;
      g.fillRect(x + 2, r * ch + 2, cw - 4, ch - 4); g.fillRect(x - w + 2, r * ch + 2, cw - 4, ch - 4);
    }
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(120,110,95,${R() * 0.18})`; g.fillRect(R() * w, R() * h, 2, 2); }
  }, 1 / 2.4, 1 / 2.4);
}



// ───────────────────────── utilidades geométricas ─────────────────────────
// sector de corona circular que sigue el terreno (normales arriba, UV en metros)
function annulus(ms, k, gh, cx, cz, r0, r1, dy, col = null, a0 = 0, a1 = Math.PI * 2, step = 1.4) {
  const na = Math.max(3, Math.ceil(Math.abs(a1 - a0) * r1 / step)), nr = Math.max(1, Math.ceil((r1 - r0) / 2.5));
  const pt = (r, a) => { const x = cx + r * Math.cos(a), z = cz + r * Math.sin(a); return [x, gh(x, z) + dy, z]; };
  for (let j = 0; j < nr; j++) {
    const ra = r0 + (r1 - r0) * j / nr, rb = r0 + (r1 - r0) * (j + 1) / nr;
    for (let i = 0; i < na; i++) {
      const t0 = a0 + (a1 - a0) * i / na, t1 = a0 + (a1 - a0) * (i + 1) / na;
      const A = pt(ra, t0), B = pt(ra, t1), Cc = pt(rb, t1), D = pt(rb, t0);
      if (ra < 1e-3) ms.tri(k, A, Cc, D, [A[0], A[2]], [Cc[0], Cc[2]], [D[0], D[2]], col, [0, 1, 0]);
      else ms.quad(k, A, B, Cc, D, [[A[0], A[2]], [B[0], B[2]], [Cc[0], Cc[2]], [D[0], D[2]]], [0, 1, 0], col);
    }
  }
}
// bordillo bajo (canto superior a dy) a lo largo de un arco
function edgeArc(ms, gh, cx, cz, r, a0, a1, dy, w = 0.1, col = C(0xd8d4ca)) {
  const n = Math.max(3, Math.ceil(Math.abs(a1 - a0) * r / 1.0));
  for (let i = 0; i < n; i++) {
    const t0 = a0 + (a1 - a0) * i / n, t1 = a0 + (a1 - a0) * (i + 1) / n;
    const P0 = [cx + r * Math.cos(t0), cz + r * Math.sin(t0)], P1 = [cx + r * Math.cos(t1), cz + r * Math.sin(t1)];
    edgeLine(ms, gh, P0, P1, dy, w, col);
  }
}
function edgeLine(ms, gh, A, B, dy, w = 0.1, col = C(0xd8d4ca)) {
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 0.05) return;
  const x = (A[0] + B[0]) / 2, z = (A[1] + B[1]) / 2, y = gh(x, z);
  const M = new THREE.Matrix4().makeRotationY(-Math.atan2(B[1] - A[1], B[0] - A[0])).setPosition(x, y, z);
  ms.geo('pintura', boxGeoW(L + 0.02, dy + 0.25, w), new THREE.Matrix4().multiplyMatrices(M, tr0(0, (dy - 0.25) / 2, 0)), col);
}
const _bx = new Map();
function boxGeoW(w, h, d) { const k = w.toFixed(2) + h.toFixed(2) + d.toFixed(2); let g = _bx.get(k); if (!g) _bx.set(k, g = new THREE.BoxGeometry(w, h, d)); return g; }
// banda recta que sigue el terreno (paseo), de A a B con ancho w
function strip(ms, k, gh, A, B, w, dy, col = null) {
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 0.05) return;
  const dx = (B[0] - A[0]) / L, dz = (B[1] - A[1]) / L, nx = -dz * w / 2, nz = dx * w / 2, n = Math.max(1, Math.ceil(L / 2));
  const p = (s, e) => { const x = A[0] + dx * s + nx * e, z = A[1] + dz * s + nz * e; return [x, gh(x, z) + dy, z]; };
  for (let i = 0; i < n; i++) {
    const s0 = L * i / n, s1 = L * (i + 1) / n, Q = [p(s0, -1), p(s1, -1), p(s1, 1), p(s0, 1)];
    ms.quad(k, ...Q, Q.map(q => [q[0], q[2]]), [0, 1, 0], col);
  }
}
// arbusto redondeado (lentisco, pitosporo, ciprés recortado…) con masa deformada
function bushGeo(R, w, h) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, s = R() * 10;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), f = 0.88 + 0.16 * Math.sin(x * 4.1 + s) * Math.cos(z * 3.7 + y * 2.3 + s);
    p.setXYZ(i, x * w / 2 * f, (y * 0.5 + 0.5) * h * (0.96 + 0.06 * f), z * w / 2 * f);
  }
  g.computeVertexNormals(); return g;
}
const BUSH_HEX = [0x3f5f2a, 0x4a6a2e, 0x55703a, 0x2f4a24, 0x6a7a44];
const bushCol = i => C(BUSH_HEX[i]);
function bush(ms, R, x, y, z, w, h, col) { ms.geo('pintura', bushGeo(R, w, h), tr0(x, y - 0.05, z), col || bushCol(R() * BUSH_HEX.length | 0)); }
// media del terreno sobre un círculo (isletas casi planas)
function ringAvg(gh, x, z, r) { let y = 0; for (let a = 0; a < 6.28; a += 0.5) y += gh(x + Math.cos(a) * r, z + Math.sin(a) * r) / 13; return y; }
// máscara de calzada (town.roadway, con huecos) rasterizada por barrido en una ventana: fn(x, z) → bool
function rwMask(town, x0, z0, x1, z1, c = 0.4) {
  const W = Math.ceil((x1 - x0) / c), Hn = Math.ceil((z1 - z0) / c), m = new Uint8Array(W * Hn), rows = Array.from({ length: Hn }, () => []);
  for (const r of town.roadway || []) for (const ring of [r.p, ...(r.h || [])]) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]; if (a[1] === b[1]) continue;
    const za = Math.min(a[1], b[1]), zb = Math.max(a[1], b[1]); if (zb < z0 || za > z1) continue;
    for (let k = Math.max(0, Math.ceil((za - z0) / c - 0.5)); k < Hn; k++) {
      const zc = z0 + (k + 0.5) * c; if (zc >= zb) break; if (zc < za) continue;
      rows[k].push(a[0] + (b[0] - a[0]) * (zc - a[1]) / (b[1] - a[1]));
    }
  }
  rows.forEach((xs, k) => { xs.sort((p, q) => p - q); for (let i = 0; i + 1 < xs.length; i += 2) { const i0 = Math.max(0, Math.ceil((xs[i] - x0) / c - 0.5)), i1 = Math.min(W - 1, Math.floor((xs[i + 1] - x0) / c - 0.5)); for (let j = i0; j <= i1; j++) m[k * W + j] = 1; } });
  return (x, z) => { const i = Math.floor((x - x0) / c), k = Math.floor((z - z0) / c); return i >= 0 && k >= 0 && i < W && k < Hn && m[k * W + i] === 1; };
}
const treesIn = (town, x, z, r) => (town.realTrees || []).filter(t => Math.hypot(t[0] - x, t[1] - z) < r);

// ───────────────────────── palmeras ─────────────────────────
// Washingtonia (palmera de abanico de tronco esbelto) y Chamaerops / Washingtonia joven (baja)
function fanLeaf(ms, M, len, w, col) {
  // abanico: peciolo y lámina plisada en 9 segmentos (dos caras)
  const pts = [], n = 9;
  for (let i = 0; i <= n; i++) { const a = -1.15 + 2.3 * i / n, r = len * (i % 2 ? 0.92 : 1); pts.push([Math.sin(a) * r * w, Math.cos(a) * r * 0.25 - 0.05 * (i % 2), Math.cos(a) * r]); }
  const base = [0, 0, len * 0.45];
  for (let i = 0; i < n; i++) {
    const A = new THREE.Vector3(...base).applyMatrix4(M).toArray(), B = new THREE.Vector3(...pts[i]).applyMatrix4(M).toArray(), Cc = new THREE.Vector3(...pts[i + 1]).applyMatrix4(M).toArray();
    ms.tri('palma', A, B, Cc, [0, 0], [1, 0], [1, 1], col);
  }
  const p0 = new THREE.Vector3(0, 0, 0).applyMatrix4(M).toArray(), p1 = new THREE.Vector3(...base).applyMatrix4(M).toArray();
  return [p0, p1];
}
function palmFan(H, ms, R, x, y, z, h, tall) {
  if (tall) H.troncos.push([x,z,.29]);
  // tronco: esbelto y algo engrosado en la base; enagua de hojas secas bajo la copa (Washingtonia)
  const tw = tall ? 0.24 : 0.22, M = tr0(x, y, z);
  const lean = (R() - 0.5) * 0.05;
  const trunk = H.lathe([[0, 0], [tw * 1.7, 0], [tw * 1.3, 0.6], [tw * 1.05, h * 0.3], [tw, h * 0.7], [tw * 0.95, h], [0, h]], 9);
  ms.geo('pintura', trunk, H.mul(M, H.rotZ(lean)), C(0x8a7a64));
  const top = new THREE.Vector3(-Math.sin(lean) * h, Math.cos(lean) * h, 0).applyMatrix4(M);
  if (tall) ms.geo('pintura', H.lathe([[0, -2.2], [tw * 1.15, -2.2], [tw * 2.2, -0.3], [tw * 1.8, 0.15], [0, 0.2]], 9), tr0(top.x, top.y, top.z), C(0x9a8460));
  const nl = tall ? 26 : 20, len = tall ? 1.6 : 1.1;
  for (let i = 0; i < nl; i++) {
    const a = i / nl * Math.PI * 2 + R() * 0.3, el = -0.35 + R() * 1.25;   // elevación del peciolo
    const Mi = H.mul(tr0(top.x, top.y, top.z), H.rotY(a), H.rotX(-el), tr0(0, 0, 0.25));
    const g = 0.75 + R() * 0.3;
    fanLeaf(ms, Mi, len, 0.75, C(new THREE.Color(0x6a8a44).multiplyScalar(g).getHex()));
    H.beam(ms, 'pintura', new THREE.Vector3(0, 0, -0.25).applyMatrix4(Mi).toArray(), new THREE.Vector3(0, 0, len * 0.45).applyMatrix4(Mi).toArray(), 0.05, 0.03, [0, 1, 0]);
  }
}
// Phoenix canariensis: tronco grueso con cicatrices y copa de hojas pinnadas arqueadas
function palmPhoenix(H, ms, R, x, y, z, h) {
  H.troncos.push([x,z,.45]);
  const M = tr0(x, y, z);
  ms.geo('pintura', H.lathe([[0, 0], [0.55, 0], [0.45, 0.5], [0.38, h * 0.5], [0.4, h], [0, h]], 10), M, C(0x7d6a52));
  ms.geo('pintura', H.lathe([[0, -0.4], [0.42, -0.4], [0.62, 0.1], [0.3, 0.5], [0, 0.55]], 10), H.mul(M, tr0(0, h, 0)), C(0x8a7a40));
  const nl = 26;
  for (let i = 0; i < nl; i++) {
    const a = i / nl * Math.PI * 2 + R() * 0.2, el = 0.9 - (i % 3) * 0.45 + R() * 0.2, L = 3.2 + R() * 0.8;
    // fronde arqueada: 6 tramos con raquis y foliolos (cinta ancha, dos caras)
    let px = 0, py = h + 0.3, pz = 0, ang = el;
    const ca = Math.cos(a), sa = Math.sin(a), col = C(new THREE.Color(0x587a30).multiplyScalar(0.8 + R() * 0.3).getHex());
    for (let s = 0; s < 6; s++) {
      const d = L / 6, nx = px + Math.cos(ang) * d, ny = py + Math.sin(ang) * d, w0 = 0.45 * (1 - s / 7), w1 = 0.45 * (1 - (s + 1) / 7);
      const A = [x + ca * px - sa * w0, y + py, z + sa * px + ca * w0], B = [x + ca * px + sa * w0, y + py, z + sa * px - ca * w0];
      const Cc = [x + ca * nx + sa * w1, y + ny, z + sa * nx - ca * w1], D = [x + ca * nx - sa * w1, y + ny, z + sa * nx + ca * w1];
      ms.quad('palma', A, B, Cc, D, null, null, col);
      px = nx; py = ny; ang -= 0.32;
    }
  }
}
// pita (Agave americana): roseta de hojas carnosas glaucas
function agave(H, ms, R, x, y, z, s = 1) {
  for (let i = 0; i < 18; i++) {
    const a = i / 18 * Math.PI * 2 + R() * 0.3, el = 0.35 + (i % 3) * 0.3 + R() * 0.2, L = (1.0 + R() * 0.4) * s;
    const g = new THREE.ConeGeometry(0.11 * s, L, 4, 1); g.translate(0, L / 2, 0); g.scale(1, 1, 0.35);
    ms.geo('pintura', g, H.mul(tr0(x, y, z), H.rotY(a), H.rotX(Math.PI / 2 - el)), C(0x7f9a8a));
  }
}

// ═════════════════════════ 1. ROTONDA DE LA AVDA. DE CORIA (Avda. del Aljarafe / Ctra. de Coria) ═════════════════════════
// La entrada al pueblo desde Coria y el acceso a Las Lomas. Street View (sept. 2026, desde (−214, 582) y
// (−188, 604)): en la isleta, templete blanco de dos cuerpos —pedestal con lápida y cuerpo alto con dos
// arquillos por cara, cornisa, chapitel de teja a cuatro aguas y perinola— sobre una peana de piedra;
// alrededor, paseo perimetral de hormigón impreso, sendas hasta el templete, césped, macizos de arbustos y
// olivos de tronco retorcido. Bordillo exterior pintado de amarillo (ver landmarks-afueras2.js).
// Posición del templete por intersección de las dos visuales: (−199, 590).
function buildRotondaCoria(H, far, near, town, gh, hide) {
  const X = -202, Z = 590.5, R = 9.36, ms = near(X, Z, 320), Rr = mulberry(31);
  const y0 = ringAvg(gh, X, Z, R);
  const g = () => y0;   // la isleta es plana (relleno sobre la rasante)
  // paseo perimetral y sendas cruzadas hasta la peana; el resto, césped con macizos
  annulus(far, 'impreso', g, X, Z, 7.4, R, 0.17);
  annulus(far, 'cesped', g, X, Z, 0, 7.4, 0.14);
  edgeArc(far, g, X, Z, 7.4, 0, Math.PI * 2, 0.2, 0.12, C(0xe9e6dc));
  const TX = -199.0, TZ = 590.0, ang = -Math.PI / 4;   // ejes de las sendas: SO–NE y NO–SE
  const F = frameAt(TX, TZ, ang);
  for (const [u, v] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    // de la peana al paseo
    let s = 1.6; for (; s < 12; s += 0.25) { const [x, z] = F.w(u * s, v * s); if (Math.hypot(x - X, z - Z) > 7.6) break; }
    strip(far, 'impreso', g, F.w(u * 1.4, v * 1.4), F.w(u * s, v * s), 1.5, 0.18);
    for (const e of [-0.8, 0.8]) edgeLine(far, g, F.w(u * 1.4 + v * e, v * 1.4 - u * e), F.w(u * s + v * e, v * s - u * e), 0.21, 0.1, C(0xe9e6dc));
  }
  // peana de piedra en dos escalones
  const M = fm(F, 0, y0 + 0.14, 0);
  H.box(far, 'granito', M, 0, 0.08, 0, 3.0, 0.3, 3.0);
  H.box(far, 'granito', M, 0, 0.26, 0, 2.3, 0.2, 2.3);
  // pedestal encalado con zócalo y moldura
  const yb = 0.36;
  H.box(far, 'cal', M, 0, yb + 0.85, 0, 1.5, 1.7, 1.5);
  H.box(far, 'pintura', M, 0, yb + 0.12, 0, 1.56, 0.24, 1.56, C(0xb7b0a2));
  H.box(far, 'cal', M, 0, yb + 1.76, 0, 1.68, 0.12, 1.68);
  H.box(far, 'cal', M, 0, yb + 1.86, 0, 1.56, 0.08, 1.56);
  // lápidas en las cuatro caras (mármol claro con marco oscuro)
  for (let k = 0; k < 4; k++) {
    const Mk = H.mul(M, H.rotY(k * Math.PI / 2));
    H.box(far, 'pintura', Mk, 0, yb + 0.95, 0.755, 0.86, 0.68, 0.02, C(0x5c564c));
    H.box(far, 'pintura', Mk, 0, yb + 0.95, 0.765, 0.76, 0.58, 0.02, C(0xe8e2d2));
  }
  // cuerpo alto con dos arquillos por cara
  const yc = yb + 1.9, hc = 1.25;
  H.box(far, 'cal', M, 0, yc + hc / 2, 0, 1.15, hc, 1.15);
  for (let k = 0; k < 4; k++) {
    const Mk = H.mul(M, H.rotY(k * Math.PI / 2));
    for (const s of [-0.24, 0.24]) {
      H.box(far, 'vidrio', Mk, s, yc + 0.52, 0.577, 0.26, 0.5, 0.02);
      far.geo('vidrio', new THREE.CircleGeometry(0.13, 8, 0, Math.PI), H.mul(Mk, tr0(s, yc + 0.77, 0.588)));
    }
    H.box(far, 'cal', Mk, 0, yc + 0.22, 0.6, 1.0, 0.05, 0.06);
  }
  // cornisa, chapitel de teja a cuatro aguas y perinola
  H.box(far, 'cal', M, 0, yc + hc + 0.06, 0, 1.38, 0.12, 1.38);
  H.box(far, 'pintura', M, 0, yc + hc + 0.15, 0, 1.3, 0.06, 1.3, C(0x9a3c2c));
  far.geo('teja', H.pyramidGeo(4, 0.98, 0.62, Math.PI / 4), H.mul(M, tr0(0, yc + hc + 0.18, 0)));
  far.geo('cal', H.lathe([[0, 0], [0.12, 0], [0.12, 0.08], [0.06, 0.14], [0.1, 0.24], [0.07, 0.34], [0.03, 0.38], [0.04, 0.46], [0, 0.55]], 10), H.mul(M, tr0(0, yc + hc + 0.72, 0)));
  segRect(F, 0, 0, 1.0, 1.0);
  // olivos: los dos del LiDAR y dos más a los lados del templete (Street View)
  for (const t of treesIn(town, X, Z, R - 0.5)) hide.push([t[0], t[1], 1.6]);
  for (const [u, v, h] of [[-3.6, 2.4, 4.2], [2.9, -3.0, 4.6], [-2.6, -3.4, 3.8], [3.6, 2.6, 4.0]]) { const [x, z] = F.w(u, v); olive(H, far, tr0(x, y0 + 0.14, z), Rr, h); }
  // macizos de arbustos recortados (pitosporo, romero, lentisco) en los cuarteles de césped
  for (let i = 0; i < 16; i++) {
    const a = Rr() * Math.PI * 2, r = 3.0 + Rr() * 3.6, [x, z] = [X + Math.cos(a) * r, Z + Math.sin(a) * r];
    const [u, v] = [(x - TX) * F.e1[0] + (z - TZ) * F.e1[1], (x - TX) * F.e2[0] + (z - TZ) * F.e2[1]];
    if (Math.abs(u) < 1.6 || Math.abs(v) < 1.6) continue;   // fuera de las sendas
    bush(ms, Rr, x, y0 + 0.14, z, 1.0 + Rr() * 0.9, 0.6 + Rr() * 0.5);
  }
}

// Entorno de la rotonda (Street View sept. 2026, w6/fin/01–05): tótem informativo rojo en la isleta, junto al
// templete (foto 05, rumbo 315), y valla publicitaria grande verde azulada sobre dos postes al SO (fotos 03 y 04).
function buildRotondaCoriaEntorno(H, far, near, town, gh) {
  const ms = near(-202, 600, 320);
  // tótem: fuste rojo de ~3,6 m con paneles claros en las dos caras
  { const x = -196.0, z = 592.0, y = ringAvg(gh, -202, 590.5, 9.36) + 0.14, M = H.mul(tr0(x, y, z), H.rotY(Math.PI / 4));
    H.box(ms, 'pintura', M, 0, 1.8, 0, 0.42, 3.6, 0.14, C(0xc0272d));
    for (const s of [-1, 1]) H.box(ms, 'pintura', M, 0, 2.0, s * 0.075, 0.32, 2.6, 0.01, C(0xe6e2d6));
    H.box(ms, 'pintura', M, 0, 0.06, 0, 0.6, 0.12, 0.3, C(0x6b6e70)); }
  // valla publicitaria: panel de 8 × 3 m sobre dos postes de 3 m, mirando a la rotonda
  { const x = -218.0, z = 626.0, y = gh(x, z), yaw = Math.atan2(-202 - x, 606 - z), M = H.mul(tr0(x, y, z), H.rotY(yaw));
    for (const s of [-2.6, 2.6]) H.box(far, 'pintura', M, s, 1.6, -0.15, 0.22, 3.2, 0.22, C(0x55595c));
    H.box(far, 'pintura', M, 0, 4.6, -0.12, 8.2, 3.2, 0.16, C(0x2c3134));
    signQuad(far, M, 0, 4.6, -0.03, 8.0, 3.0, signUV('Minería moderna\nque transforma · EMERITA', 8 / 3, { bg: '#1e7a74', fg: '#ffffff' }));
    SEGS.push([x - 2.7 * Math.cos(yaw), z + 2.7 * Math.sin(yaw), x + 2.7 * Math.cos(yaw), z - 2.7 * Math.sin(yaw)]); }
}

// ═════════════════════════ 2. ROTONDA DE LA GASOLINERA (Avda. del Aljarafe / Ctra. de Almensilla) ═════════════════════════
// Street View (sept. 2026, desde (−1262, 300)): isleta de grava blanca de mármol con un montículo central de
// corteza y césped, dos medialunas de corteza en el lado sur (ortofoto), una Washingtonia de ~12 m (la copa
// de 5 m del LiDAR), palmitos/washingtonias jóvenes y una palmera canaria. Bordillo pintado de amarillo.
function buildRotondaBP(H, far, near, town, gh, hide) {
  const X = -1280, Z = 313.5, R = 11.16, Rr = mulberry(37), ms = near(X, Z, 320);
  const y0 = ringAvg(gh, X, Z, R), g = () => y0;
  const cx = -1278.5, cz = 315.5, rm = 6.4;   // montículo central (ortofoto)
  annulus(far, 'grava', g, X, Z, 0, R, 0.15);
  annulus(far, 'mantillo', g, cx, cz, 0, rm, 0.2);
  for (const [a0, a1] of [[0.3, 1.5], [2.0, 3.2], [3.9, 5.2]]) annulus(far, 'cesped', g, cx, cz, 2.0, rm - 0.5, 0.23, null, a0, a1);
  edgeArc(far, g, cx, cz, rm, 0, Math.PI * 2, 0.24, 0.12, C(0x8a5a3e));   // canto de chapa corten
  // medialunas de corteza en la grava (SO y SE)
  for (const a of [1.05 * Math.PI / 2 + 0.55, Math.PI / 2 - 0.55]) annulus(far, 'mantillo', g, X, Z, 8.0, 9.4, 0.18, null, a - 0.32, a + 0.32);
  // palmeras: la mayor del LiDAR es la Washingtonia alta; el resto, palmitos y una canaria
  const T = treesIn(town, X, Z, R).sort((a, b) => b[2] - a[2]);
  for (const t of treesIn(town, X, Z, R + 1.5)) hide.push([t[0], t[1], 1.6]);
  if (T[0]) palmFan(H, far, Rr, T[0][0], y0 + 0.2, T[0][1], 12.5, true);
  palmPhoenix(H, far, Rr, -1273.0, y0 + 0.15, 319.5, 5.5);
  const small = T.slice(1).map(t => [t[0], t[1]]);
  for (const p of [[-1284.5, 308.5], [-1271.5, 309.0]]) small.push(p);
  for (const [x, z] of small) for (let k = 0; k < 3; k++) palmFan(H, ms, Rr, x + (Rr() - 0.5) * 0.8, y0 + 0.15, z + (Rr() - 0.5) * 0.8, 0.3 + Rr() * 0.8, false);   // palmitos en mata
  for (let i = 0; i < 7; i++) { const a = Rr() * 6.28, r = 3 + Rr() * 3; bush(ms, Rr, cx + Math.cos(a) * r, y0 + 0.2, cz + Math.sin(a) * r, 0.8 + Rr() * 0.6, 0.5 + Rr() * 0.4); }
}

// ═════════════════════════ 3. ROTONDA DE MAMPELA (Avda. del Aljarafe / Ctra. de Almensilla, oeste) ═════════════════════════
// Street View (sept. 2026, desde (−1570, 76)): anillo montable adoquinado de ~2.8 m con bordillo blanco,
// isleta de tierra seca con cuatro olivos jóvenes y una pita grande en el centro.
function buildRotondaMampela(H, far, near, town, gh, hide) {
  const X = -1590.5, Z = 63.5, Rr = mulberry(41);
  const y0 = ringAvg(gh, X, Z, 12), g = () => y0;
  annulus(far, 'impreso', g, X, Z, 9.4, 12.16, 0.1);
  annulus(far, 'tierra3', g, X, Z, 0, 9.4, 0.16);
  for (const t of treesIn(town, X, Z, 9.5)) hide.push([t[0], t[1], 1.6]);
  for (const [dx, dz, h] of [[-3.0, 6.8, 3.6], [2.4, 4.6, 3.2], [-4.6, -2.2, 3.4], [4.8, -3.6, 3.0]]) olive(H, far, tr0(X + dx, y0 + 0.16, Z + dz), Rr, h);
  agave(H, far, Rr, X + 0.8, y0 + 0.16, Z + 2.0, 1.3);
}

// ═════════════════════════ 4. ROTONDAS DE BARRIO: césped y setos ═════════════════════════
// Ctra. de Almensilla / C/ Cuatrovientos (Maxi Dia; Street View feb. 2025): isleta de césped con un árbol y
// palmitos. Avda. del Aljarafe junto al ambulatorio (sept. 2026): césped con macizos de boj recortado.
function buildRotondasCesped(H, far, near, town, gh) {
  const Rr = mulberry(43);
  { const X = -761.5, Z = 129, y0 = ringAvg(gh, X, Z, 4); annulus(far, 'cesped', () => y0, X, Z, 0, 4.08, 0.18); }
  {
    const X = -376, Z = 511.5, rx = 12.26, rz = 7.06, a = 0.5, y0 = ringAvg(gh, X, Z, 6), ca = Math.cos(a), sa = Math.sin(a);
    const poly = []; for (let i = 0; i < 40; i++) { const t = i / 40 * Math.PI * 2, x = rx * Math.cos(t), z = rz * Math.sin(t); poly.push([X + x * ca - z * sa, Z + x * sa + z * ca]); }
    // césped en abanico desde el centro (la isleta es ovalada)
    for (let i = 0; i < poly.length; i++) { const A = poly[i], B = poly[(i + 1) % poly.length]; far.tri('cesped', [X, y0 + 0.16, Z], [B[0], y0 + 0.16, B[1]], [A[0], y0 + 0.16, A[1]], [X, Z], [B[0], B[1]], [A[0], A[1]], null, [0, 1, 0]); }
    const ms = near(X, Z, 260);
    for (let i = 0; i < 12; i++) { const t = Rr() * 6.28, r = 0.2 + Rr() * 0.6, x = rx * r * Math.cos(t), z = rz * r * Math.sin(t); bush(ms, Rr, X + x * ca - z * sa, y0 + 0.16, Z + x * sa + z * ca, 1.1 + Rr() * 0.8, 0.7 + Rr() * 0.4, C(0x3a5a26)); }
  }
}

// ═════════════════════════ 5. GLORIETAS-PLAZA DE LA URBANIZACIÓN LA LAGUNA ═════════════════════════
// Ortofoto y Street View (sept. 2026, desde (−522, 812) y (−455, 1100)): grandes glorietas peatonales con
// suelo de hormigón impreso, cuatro parterres en corona (N, E, S y O) separados por sendas diagonales con
// bancos, un parterre circular en el centro, corteza, arbustos redondeados y cipreses recortados. La segunda
// (La Laguna / La Estrella) conserva grandes árboles en los parterres (copas del LiDAR).
function laguna(H, far, near, town, gh, X, Z, R, ri, ro, rc, seed, nb) {
  // la solería llega hasta el bordillo de la isleta (Street View): va por encima de la acera elevada del suelo
  // modelado (bordillo de 12 cm), que si no asomaba como un anillo de baldosa gris entre la plaza y la calzada
  const Rr = mulberry(seed), ms = near(X, Z, 280), y0 = ringAvg(gh, X, Z, R - 1), g = (x, z) => Math.max(y0, gh(x, z) + 0.06);
  annulus(far, 'impreso', g, X, Z, rc, R, 0.15);
  annulus(far, 'mantillo', g, X, Z, 0, rc, 0.2);
  edgeArc(far, g, X, Z, rc, 0, Math.PI * 2, 0.32, 0.18, C(0xdedad0));
  const half = 0.5;   // semiancho angular (rad) de cada parterre
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2, a0 = a - half, a1 = a + half;
    annulus(far, 'mantillo', g, X, Z, ri, ro, 0.2, null, a0, a1);
    edgeArc(far, g, X, Z, ri, a0, a1, 0.32, 0.18, C(0xdedad0)); edgeArc(far, g, X, Z, ro, a0, a1, 0.32, 0.18, C(0xdedad0));
    for (const t of [a0, a1]) edgeLine(far, g, [X + ri * Math.cos(t), Z + ri * Math.sin(t)], [X + ro * Math.cos(t), Z + ro * Math.sin(t)], 0.32, 0.18, C(0xdedad0));
    // arbustos y algún ciprés recortado
    for (let i = 0; i < nb; i++) {
      const t = a0 + 0.08 + Rr() * (a1 - a0 - 0.16), r = ri + 0.9 + Rr() * (ro - ri - 1.8), x = X + r * Math.cos(t), z = Z + r * Math.sin(t);
      // Street View (C/ Claveles, sept. 2026): matas grandes y frondosas (1,5–2,5 m) y cipreses recortados
      if (Rr() < 0.25) bush(ms, Rr, x, g(x, z) + 0.2, z, 1.3 + Rr() * 0.5, 2.6 + Rr() * 1.2, C(0x2f4a24));
      else bush(ms, Rr, x, g(x, z) + 0.2, z, 1.7 + Rr() * 1.3, 1.4 + Rr() * 1.1);
    }
    // banco en la senda diagonal, mirando al centro
    const b = a + Math.PI / 4, rb = (ri + ro) / 2, bx = X + (rb) * Math.cos(b) + 1.3 * Math.cos(b + Math.PI / 2), bz = Z + rb * Math.sin(b) + 1.3 * Math.sin(b + Math.PI / 2);
    bench(H, ms, bx, g(bx, bz) + 0.15, bz, -b - Math.PI / 2);
  }
  for (let i = 0; i < 3; i++) { const t = Rr() * 6.28, r = Rr() * (rc - 1.2); bush(ms, Rr, X + r * Math.cos(t), y0 + 0.2, Z + r * Math.sin(t), 1.0 + Rr() * 0.6, 0.8 + Rr() * 0.5); }
}
// banco de listones de madera sobre patas de fundición (1.8 m)
function bench(H, ms, x, y, z, yaw) {
  const M = H.mul(tr0(x, y, z), H.rotY(yaw));
  for (const s of [-0.75, 0.75]) { H.box(ms, 'pintura', M, s, 0.22, 0, 0.06, 0.44, 0.5, C(0x2a2c2e)); H.box(ms, 'pintura', M, s, 0.62, 0.22, 0.06, 0.4, 0.06, C(0x2a2c2e)); }
  for (let i = 0; i < 3; i++) H.box(ms, 'pintura', M, 0, 0.44, -0.16 + i * 0.13, 1.8, 0.04, 0.1, C(0x8a6040));
  for (let i = 0; i < 2; i++) H.box(ms, 'pintura', M, 0, 0.6 + i * 0.15, 0.26, 1.8, 0.1, 0.03, C(0x8a6040));
  SEGS.push([...[x + Math.cos(-yaw) * -0.9, z + Math.sin(-yaw) * -0.9], ...[x + Math.cos(-yaw) * 0.9, z + Math.sin(-yaw) * 0.9]]);
}
function buildLaguna(H, far, near, town, gh) {
  laguna(H, far, near, town, gh, -498.5, 831.8, 20.8, 9.2, 14.6, 4.4, 47, 7);
  laguna(H, far, near, town, gh, -438.0, 1119.0, 18.8, 6.2, 13.8, 4.0, 53, 3);
}

// ═════════════════════════ 6. MEDIANAS AJARDINADAS DE LA AVDA. DEL ALJARAFE ═════════════════════════
// Street View (sept. 2026, C/ Camas y Avda. del Aljarafe 50): entre la calzada central y las vías de
// servicio hay medianas estrechas con seto continuo (pitosporo / fotinia) y árboles (estos, del LiDAR).
// Se trazan midiendo, desde cada vía de servicio, el hueco sin calzada (town.roadway) hasta la calzada
// central; solo donde ese hueco mide 1.2–7 m y lejos de los pasos de peatones.
function buildMedianas(H, far, near, town, gh) {
  const inRW = rwMask(town, -1660, 30, -140, 650, 0.4);
  const roads = town.roads.filter(r => r.n === 'Avenida del Aljarafe');
  const main = roads.filter(r => r.k !== 'service'), serv = roads.filter(r => r.k === 'service');
  const xing = (town.pois || []).filter(p => p.k === 'crossing').map(p => p.p);
  const nearestMain = (x, z) => {
    let best = null;
    for (const r of main) for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], b = r.p[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2)), px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(px - x, pz - z);
      if (!best || d < best[0]) best = [d, px, pz];
    }
    return best;
  };
  const chunks = new Map(), Rr = mulberry(59);
  const chunk = (x, z) => { const k = Math.round(x / 200) + ',' + Math.round(z / 200); let m = chunks.get(k); if (!m) chunks.set(k, m = near(Math.round(x / 200) * 200, Math.round(z / 200) * 200, 340)); return m; };
  for (const r of serv) {
    let prev = null;
    const k = Rr() * 0.12, hedgeCol = C(new THREE.Color(0x46652c).multiplyScalar(0.94 + k).getHex()), hedgeCol2 = C(new THREE.Color(0x527436).multiplyScalar(0.94 + k).getHex());
    for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], b = r.p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let s = 0; s < L; s += 1.5) {
        const x = a[0] + (b[0] - a[0]) * s / L, z = a[1] + (b[1] - a[1]) * s / L, m = nearestMain(x, z);
        let pt = null;
        if (m && m[0] > 3 && m[0] < 22 && !xing.some(q => Math.hypot(q[0] - x, q[1] - z) < 7 || Math.hypot(q[0] - m[1], q[1] - m[2]) < 7)) {
          // recorre la transversal: fin de la calzada de servicio → inicio de la central
          const ux = (m[1] - x) / m[0], uz = (m[2] - z) / m[0];
          let t0 = null, t1 = null;
          for (let t = 0; t <= m[0]; t += 0.2) { const o = inRW(x + ux * t, z + uz * t); if (!o && t0 == null) t0 = t; if (o && t0 != null) { t1 = t; break; } }
          if (t0 != null && t1 != null && t1 - t0 > 1.2 && t1 - t0 < 7) { const tm = (t0 + t1) / 2; pt = [x + ux * tm, z + uz * tm, Math.min(1.1, t1 - t0 - 0.5)]; }
        }
        if (pt && prev && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 2.4) {
          const ms = chunk(pt[0], pt[1]), mx = (pt[0] + prev[0]) / 2, mz = (pt[1] + prev[1]) / 2, l = Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) + 0.1, w = Math.min(0.9, pt[2], prev[2]), h = 0.9;
          const M = new THREE.Matrix4().makeRotationY(-Math.atan2(pt[1] - prev[1], pt[0] - prev[0])).setPosition(mx, gh(mx, mz) + 0.12, mz);
          // seto recortado: cuerpo y copete redondeado algo más estrecho (mismo tono en todo el tramo)
          H.box(ms, 'pintura', M, 0, h * 0.4, 0, l, h * 0.8, w, hedgeCol);
          H.box(ms, 'pintura', M, 0, h * 0.86, 0, l, h * 0.14, w * 0.78, hedgeCol2);
          SEGS.push([prev[0], prev[1], pt[0], pt[1]]);
        }
        prev = pt;
      }
    }
  }
}

// ═════════════════════════ 7. PARQUES ═════════════════════════
// Parque de San Antonio (OSM, dos tramos a lo largo de la Ctra. de Almensilla / Avda. del Aljarafe): Street
// View (sept. 2026, desde (−1560, 540)): solar arbolado con olivos y caminos de tierra, cercado con malla de
// simple torsión verde de ~1.8 m sobre postes verdes. Se cerca el linde de OSM salvo los tramos que caen
// en calzada, dejando libres cruces y accesos.
// Parque Jesús Rosado Jiménez (OSM; Street View sept. 2026 desde C/ Joaquín Rodrigo y C/ Jesús Guridi):
// murete de hormigón de 0.7 m con malla al norte, malla sobre bordillo en el resto, piedras sueltas por el
// parque y, en el centro (ortofoto), una pista de resina roja de 33 × 13 m y un estanque seco de lámina azul.
function parkFence(H, ms, gh, ring, blocked, h, wall, open = false) {
  // Cada vano decide a la vez la malla, el zócalo y la colisión. También en los
  // extremos de una entrada: antes quedaban bloques de hormigón en el hueco.
  for (let i = 0; i < ring.length - (open ? 1 : 0); i++) {
    const a = ring[i], c = ring[(i+1) % ring.length], L = Math.hypot(c[0]-a[0], c[1]-a[1]);
    if (L < 0.3) continue;
    const n = Math.max(1, Math.ceil(L / 2.5));
    const at = k => [a[0]+(c[0]-a[0])*k/n, a[1]+(c[1]-a[1])*k/n];
    let run = [];
    const flush = () => {
      if (run.length) fenceRing(ms,H,gh,run,h,{ open:true, postCol:C(0x38694f) });
      run = [];
    };
    for (let j = 0; j < n; j++) {
      const p = at(j), q = at(j+1);
      if (blocked(...p) || blocked(...q) || blocked(...at(j+.5))) { flush(); continue; }
      if (!run.length) run.push(p);
      run.push(q);
      const seg = [...p,...q];
      seg.h = wall ? .7 : 0; seg.hTotal = h; seg.tipo = 'valla_parque';
      SEGS.push(seg);
      if (wall) H.beam(ms,'hormigon',[p[0],gh(...p)+.2,p[1]],[q[0],gh(...q)+.2,q[1]],.23,1);
    }
    flush();
  }
}

function buildParques(H, far, near, town, gh) {
  const m1 = rwMask(town, -2160, 280, -1270, 880, 0.5), m2 = rwMask(town, -600, -570, -340, -310, 0.5);
  const m0 = (x, z) => m1(x, z) || m2(x, z);
  const inRW = (x, z) => m0(x,z) || m0(x+.6,z) || m0(x-.6,z) || m0(x,z+.6) || m0(x,z-.6);
  const onPath = pathClearance(town.roads);
  // Pasos aproximados sobre los paseos, cruces y bocacalles visibles en PNOA.
  const accesses = [[-543,-486],[-471,-520],[-451,-529],[-413,-453],[-398,-411],[-391,-347],[-493,-416],[-538,-447],
    [-2100,788],[-1974,723],[-1840,655],[-1680,574],[-1646,592],[-1635,551],[-1510,485],[-1410,425],[-1320,315],[-1375,440],[-1595,581]];
  const blocked = (x,z) => inRW(x,z) || onPath(x,z) || accesses.some(([ax,az]) => (x-ax)**2 + (z-az)**2 < 3.5**2);
  // Gelves y Gines: malla verde observada solo en los frentes a la calle.
  // Los tramos separados dejan libres los accesos, sin cerrar los linderos laterales.
  for (const a of town.areas || []) {
    if (a.parcel === GELVES) {
      const ms = near(-800,325,310);
      const gaps = (x,z) => onPath(x,z) || Math.hypot(x+817,z-399)<3 || Math.hypot(x+815,z-300)<3;
      parkFence(H,ms,gh,[[-810,448],[-783,460],[-760,470]],gaps,1.6,false,true);
      parkFence(H,ms,gh,[[-829,424],[-818,398],[-812,370],[-810,342],[-812,317],[-830,204]],gaps,1.6,false,true);
    }
    if (a.parcel === GINES && a.k === 'park') {
      const ms = near(-375,684,220);
      for (const line of [[[-406,653],[-383,664]],[[-376,667],[-351,679]],[[-345,682],[-334,687]]])
        parkFence(H,ms,gh,line,onPath,1.5,false,true);
    }
  }
  for (const a of town.areas || []) {
    if (a.k !== 'park' || !/San Antonio/.test(a.n || '')) continue;
    const c = a.p.reduce((s, q) => [s[0] + q[0] / a.p.length, s[1] + q[1] / a.p.length], [0, 0]);
    parkFence(H, near(c[0], c[1], 420), gh, a.p, blocked, 1.8, false);
  }
  const ros = (town.areas || []).find(a => a.k === 'park' && /Rosado/.test(a.n || ''));
  if (ros) {
    const ms = near(-450, -440, 360), Rr = mulberry(67);
    // linde: el tramo norte (C/ Joaquín Rodrigo) lleva murete
    const N = ros.p.slice(0, 5), rest = ros.p.slice(4).concat([ros.p[0]]);
    parkFence(H, ms, gh, N, blocked, 1.5, true, true);
    parkFence(H, ms, gh, rest, blocked, 1.5, false, true);
    // pista de resina roja con líneas, porterías y canastas
    const F = frameAt(COURT.x,COURT.z,COURT.angle), ground = H.surfaceHeight || gh;
    const l2 = 15, w2 = 6.5;
    // La pintura sigue los triángulos del MDT, incluidos los cambios de rasante.
    const line = (u0,v0,u1,v1) => {
      const n = Math.ceil(Math.hypot(u1-u0,v1-v0)/.9);
      const at = k => {
        const [x,z] = F.w(u0 + (u1-u0)*k/n,v0 + (v1-v0)*k/n);
        return [x,ground(x,z)+.024,z];
      };
      for (let j=0; j<n; j++) H.beam(ms,'pintura',at(j),at(j+1),.093,.012);
    };
    line(0,-w2,0,w2);
    for (const s of [-1,1]) {
      line(-l2,s*w2,l2,s*w2);
      line(s*l2,-w2,s*l2,w2);
      for (const side of [-1,1]) line(s*l2,side*2.45,s*9.2,side*2.45);
      line(s*9.2,-2.45,s*9.2,2.45);
      for (let i=0; i<24; i++) {
        const a = i*Math.PI/24, b = (i+1)*Math.PI/24;
        line(s*(l2-6*Math.sin(a)),6*Math.cos(a),s*(l2-6*Math.sin(b)),6*Math.cos(b));
        line(s*1.8*Math.sin(a),1.8*Math.cos(a),s*1.8*Math.sin(b),1.8*Math.cos(b));
      }
    }
    for (const s of [-1, 1]) {
      const Mg = H.mul(fm(F, s*l2, ground(...F.w(s*l2,0))+.02, 0), H.rotY(s > 0 ? -Math.PI / 2 : Math.PI / 2));
      for (const e of [-1.5,1.5]) support(F,s*l2,e,s*(l2+.8),e,2);
      support(F,s*(l2+.8),-1.5,s*(l2+.8),1.5,2);
      support(F,s*(l2+1.5),-.07,s*(l2+1.5),.07,3.2);
      for (const e of [-1.5, 1.5]) H.box(ms, 'pintura', Mg, e, 1.0, 0, 0.08, 2.0, 0.08, P.blanco);
      H.box(ms, 'pintura', Mg, 0, 2.04, 0, 3.08, 0.08, 0.08, P.blanco);
      for (const e of [-1.5, 1.5]) for (let j = 0; j < 5; j++)
        H.box(ms, 'pintura', Mg, e, .2 + j*.4, 0, .084, .2, .084, P.rojo);
      for (let j = -3; j <= 3; j++)
        H.box(ms, 'pintura', Mg, j*.4, 2.04, 0, .2, .084, .084, P.rojo);
      for (const e of [-1.5, 1.5]) H.box(ms, 'hierro', Mg, e, 1.0, -0.8, 0.04, 2.0, 0.04);
      H.box(ms, 'hierro', Mg, 0, 2.0, -0.4, 3.0, 0.04, 0.8);
      ms.quad('malla', ...[[-1.5, 0, -0.8], [1.5, 0, -0.8], [1.5, 2, -0.8], [-1.5, 2, -0.8]].map(p => new THREE.Vector3(...p).applyMatrix4(Mg).toArray()), [[0, 0], [18, 0], [18, 12], [0, 12]]);
      // canasta detrás de la portería
      H.box(ms, 'pintura', Mg, 0, 1.6, -1.5, 0.14, 3.2, 0.14, P.azulOsc);
      H.box(ms, 'pintura', Mg, 0, 3.4, -0.4, 1.8, 1.05, 0.04, P.blanco);
      for (const e of [-1,1]) {
        H.box(ms,'pintura',Mg,e*.3,3.28,-.375,.04,.48,.012,P.rojo);
        H.box(ms,'pintura',Mg,0,3.28+e*.22,-.375,.62,.04,.012,P.rojo);
      }
      ms.geo('pintura', H.ringGeo(0.21, 0.235, 0.02, 16), H.mul(Mg, tr0(0, 3.05, -0.15), H.rotX(Math.PI / 2)), P.naranja);
      H.beam(ms, 'pintura', new THREE.Vector3(0, 3.1, -1.5).applyMatrix4(Mg).toArray(), new THREE.Vector3(0, 3.4, -0.45).applyMatrix4(Mg).toArray(), 0.1, 0.1);
    }
    // estanque seco: vaso de lámina azul con borde de piedra
    const ex = -450, ez = -487, rx = 9, rz = 5, ea = 0.4;
    const ca = Math.cos(ea), sa = Math.sin(ea), pt = (t, k) => { const x = rx * k * Math.cos(t), z = rz * k * Math.sin(t) * (1 + 0.25 * Math.sin(2 * t)); return [ex + x * ca - z * sa, ez + x * sa + z * ca]; };
    for (let i = 0; i < 28; i++) {
      const t0 = i / 28 * 6.283, t1 = (i + 1) / 28 * 6.283, a0 = pt(t0, 1), a1 = pt(t1, 1), b0 = pt(t0, 1.15), b1 = pt(t1, 1.15);
      const point = (p,dy) => [p[0],ground(...p)+dy,p[1]];
      ms.quad('pintura',point(a0,.05),point(a1,.05),point(b1,.17),point(b0,.17),null,[0,1,0],C(0xb8b0a0));
      if (i%2 === 0) ms.geo('pintura', new THREE.DodecahedronGeometry(.35 + Rr()*.25,0),H.mul(tr0(...point(b0,.12)),new THREE.Matrix4().makeScale(1,.6,.8),H.rotY(Rr()*6)),C(0x6a6660));
    }
    // piedras sueltas por el parque (Street View)
    for (let i = 0; i < 60; i++) {
      const x = -560 + Rr() * 190, z = -530 + Rr() * 190; if (!pip(x, z, ros.p) || inRW(x, z)) continue;
      if (onCourt(x,z,1) || Math.hypot(x - ex, z - ez) < 11) continue;
      ms.geo('pintura', new THREE.DodecahedronGeometry(0.3 + Rr() * 0.35, 0), H.mul(tr0(x, gh(x, z) + 0.1, z), new THREE.Matrix4().makeScale(1, 0.55, 0.8), H.rotY(Rr() * 6)), C(0x5e5a54));
    }
  }
}

// ═════════════════════════ 8. ESTACIONES DE SERVICIO DE CARRETERA ═════════════════════════
// Las huellas provisionales (Overture) de las marquesinas se dibujaban como edificios macizos: se
// sustituyen por la marquesina real sobre pilares, islas de surtidores y el monolito de precios.
// - E.S. de la SE-660 junto al Canal (OSM «ERG Canges Palomares», OV013283). Street View (sept. 2026, desde
//   (2040, 745)): marquesina blanca de ~29 × 12 m y 5.5 m con frente blanco y franja azul, pilares
//   blancos, sin tienda; monolito de precios en la esquina NE.
// - E.S. de la Ctra. de Almensilla junto a la Venta San Diego (OSM «Estación de Servicio Beffa Ponta»,
//   OV002785). Street View (ene. 2025, desde (−3120, 1130)): marquesina de frente blanco y gris con placas
//   solares encima, tienda blanca al oeste y monolito alto de precios junto a la entrada.
// Rótulos en letra neutra (sin la marca); colores propios.
function canopy(H, far, near, gh, ring, o) {
  const F = H.frameOf([ring]), um = (F.u0 + F.u1) / 2, vm = (F.v0 + F.v1) / 2, L = F.u1 - F.u0, W = F.v1 - F.v0;
  const [cx, cz] = F.w(um, vm), y = gh(cx, cz), M = fm(F, um, y, vm), top = o.top, fas = o.fas;
  const ms = near(cx, cz, 260);
  // frente perimetral y plafón con luminarias
  for (const s of [-1, 1]) { H.box(far, 'pintura', M, 0, top - fas / 2, s * W / 2, L, fas, 0.12, P.blanco); H.box(far, 'pintura', M, s * L / 2, top - fas / 2, 0, 0.12, fas, W, P.blanco); }
  for (const s of [-1, 1]) {
    H.box(far, 'pintura', M, 0, top - 0.18, s * W / 2, L + 0.04, 0.28, 0.14, o.band); H.box(far, 'pintura', M, s * L / 2, top - 0.18, 0, 0.14, 0.28, W + 0.04, o.band);
  }
  H.box(far, 'pintura', M, 0, top - 0.1, 0, L, 0.2, W, C(0x8a8e90));
  H.box(far, 'pintura', M, 0, top - fas + 0.05, 0, L - 0.2, 0.06, W - 0.2, C(0xe9ecee));
  for (let u = -L / 2 + 2.5; u < L / 2 - 1; u += 3) for (const s of [-1, 1]) H.box(far, 'farol', M, u, top - fas + 0.01, s * W / 4, 1.2, 0.03, 0.6);
  if (o.solar) for (let u = -L / 2 + 1.2; u < L / 2 - 1; u += 2.1) H.box(far, 'pintura', H.mul(M, tr0(u, top + 0.25, 0), H.rotX(0.12)), 0, 0, 0, 2.0, 0.05, W - 1.2, C(0x1c2a44));
  // islas con pilar y surtidores (circulación a lo largo de la marquesina)
  for (const v of o.islands) {
    const Mi = fm(F, um, gh(...F.w(um, vm + v)), vm + v);
    H.box(far, 'hormigon', Mi, 0, 0.1, 0, L * 0.55, 0.2, 1.2);
    for (const u of o.cols) { H.box(far, 'pintura', Mi, u, (top - fas) / 2, 0, 0.42, top - fas, 0.42, P.blanco); segRect(F, um + u, vm + v, 0.3, 0.3); }
    for (const u of o.pumps) {
      H.box(ms, 'pintura', Mi, u, 0.95, 0, 0.95, 1.7, 0.6, P.blanco);
      H.box(ms, 'pintura', Mi, u, 1.75, 0, 0.97, 0.25, 0.62, o.band);
      for (const s of [-1, 1]) { H.box(ms, 'vidrio', Mi, u, 1.3, s * 0.31, 0.45, 0.3, 0.02); H.box(ms, 'hierro', Mi, u + 0.25, 0.9, s * 0.35, 0.1, 0.35, 0.08); }
      segRect(F, um + u, vm + v, 0.5, 0.35);
    }
    for (const s of [-1, 1]) H.box(far, 'pintura', Mi, s * L * 0.28, 0.35, 0, 0.25, 0.5, 1.2, P.amarillo);
  }
  return { F, M, L, W, y };
}
// monolito de precios: fuste de chapa, cabecera con el nombre y tres carburantes con cifras LED
function totem(H, far, gh, x, z, yaw, h, name, colTop) {
  const y = gh(x, z), M = H.mul(tr0(x, y, z), H.rotY(yaw)), w = 1.6;
  H.box(far, 'pintura', M, 0, h / 2, 0, w, h, 0.4, C(0x34383c));
  H.box(far, 'hormigon', M, 0, 0.15, 0, w + 0.4, 0.3, 0.8);
  for (const s of [-1, 1]) {
    const Ms = H.mul(M, H.rotY(s > 0 ? 0 : Math.PI));
    H.box(far, 'pintura', Ms, 0, h - 0.75, 0.205, w - 0.1, 1.2, 0.01, colTop);
    signQuad(far, Ms, 0, h - 0.75, 0.215, w - 0.2, 0.9, signUV(name, (w - 0.2) / 0.9, { bg: '#f4f4f0', fg: '#22303e' }));
    const Pq = [[-(w - 0.2) / 2, h - 3.7, 0.215], [(w - 0.2) / 2, h - 3.7, 0.215], [(w - 0.2) / 2, h - 1.5, 0.215], [-(w - 0.2) / 2, h - 1.5, 0.215]].map(p => new THREE.Vector3(...p).applyMatrix4(Ms).toArray());
    far.quad('precios', ...Pq, [[0, 0], [1, 0], [1, 1], [0, 1]], new THREE.Vector3(0, 0, 1).transformDirection(Ms).toArray());
  }
  SEGS.push([...[x - 0.8 * Math.cos(yaw), z + 0.8 * Math.sin(yaw)], ...[x + 0.8 * Math.cos(yaw), z - 0.8 * Math.sin(yaw)]]);
}
function drawPrices(g, w, h) {
  const x0 = 0, y0 = 0;
  g.fillStyle = '#202326'; g.fillRect(x0, y0, w, h);
  const rows = [['GASÓLEO A', '1.459'], ['GASOLINA 95', '1.539'], ['GASÓLEO A+', '1.519']];
  rows.forEach(([n, p], i) => {
    const yy = y0 + h * (i + 0.5) / 3;
    g.fillStyle = '#f0f0ea'; g.font = `bold ${h * 0.09 | 0}px Helvetica, Arial, sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(n, x0 + 4, yy, w * 0.5);
    g.fillStyle = '#ff3a2a'; g.font = `bold ${h * 0.16 | 0}px monospace`; g.textAlign = 'right'; g.fillText(p, x0 + w - 4, yy, w * 0.45);
  });
}
function buildGasolineras(H, far, near, town, gh) {
  const ids = [];
  const erg = town.buildings.find(b => b.id === 'OV013283');
  if (erg) {
    const r = canopy(H, far, near, gh, erg.parts[0].p, { top: 5.6, fas: 1.0, band: C(0x1f4aa8), islands: [-2.6, 2.6], cols: [-6.5, 6.5], pumps: [-3.2, 0, 3.2], solar: false });
    signQuad(far, H.mul(r.M, H.rotY(Math.PI / 2)), 0, 5.6 - 0.6, r.L / 2 + 0.07, 6, 0.6, signUV('ESTACIÓN DE SERVICIO', 10, { bg: '#ffffff', fg: '#1f4aa8' }));
    totem(H, far, gh, 2026.5, 758.5, -0.35, 6.0, 'CANGES', C(0x1f4aa8));
    ids.push(erg.id);
  }
  const bp = town.buildings.find(b => b.id === 'OV002785');
  if (bp) {
    const r = canopy(H, far, near, gh, bp.parts[0].p, { top: 5.4, fas: 0.9, band: C(0x4a4e52), islands: [-3.0, 3.0], cols: [-4.5, 4.5], pumps: [-2.2, 2.2], solar: true });
    totem(H, far, gh, -3124.0, 1125.5, 0.5, 7.0, 'E.S. SAN DIEGO', C(0x4a4e52));
    ids.push(bp.id);
  }
  // Venta San Diego (OSM, Overture OV002786): rótulo corrido sobre la fachada sur, hacia la carretera
  const vs = town.buildings.find(b => b.id === 'OV002786');
  if (vs) {
    const A = [-3096.0, 1103.3], B = [-3085.0, 1101.3], y = Math.max(gh(...A), gh(...B));
    const ang = Math.atan2(B[1] - A[1], B[0] - A[0]), M = new THREE.Matrix4().makeBasis(new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang)), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-Math.sin(ang), 0, Math.cos(ang))).setPosition((A[0] + B[0]) / 2, y, (A[1] + B[1]) / 2);
    H.box(far, 'pintura', M, 0, 2.9, 0.12, 9.5, 0.75, 0.12, C(0xb02a26));
    signQuad(far, M, 0, 2.9, 0.19, 8.6, 0.62, signUV('VENTA SAN DIEGO', 8.6 / 0.62, { bg: '#f2d23c', fg: '#8a1e1a' }));
  }
  return ids;
}

// ───────────────────────── API ─────────────────────────
export function buildAfueras3(H, far, near, town, gh, mats, hide) {
  signs.length = 0;
  const ids = [];
  const safe = (name, fn) => { try { const r = fn(); if (Array.isArray(r)) ids.push(...r); } catch (e) { console.warn('landmarks-afueras3:', name, e); } };
  safe('rotonda Avda. de Coria', () => buildRotondaCoria(H, far, near, town, gh, hide));
  safe('entorno rotonda Avda. de Coria', () => buildRotondaCoriaEntorno(H, far, near, town, gh));
  safe('rotonda gasolinera', () => buildRotondaBP(H, far, near, town, gh, hide));
  safe('rotonda Mampela', () => buildRotondaMampela(H, far, near, town, gh, hide));
  safe('rotondas de césped', () => buildRotondasCesped(H, far, near, town, gh));
  safe('glorietas La Laguna', () => buildLaguna(H, far, near, town, gh));
  safe('medianas Avda. del Aljarafe', () => buildMedianas(H, far, near, town, gh));
  safe('parques', () => buildParques(H, far, near, town, gh));
  safe('gasolineras', () => buildGasolineras(H, far, near, town, gh));
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, ...o });
  Object.assign(mats, {
    precios: new THREE.MeshStandardMaterial({ map: tex(240, 330, drawPrices), roughness: 0.4, emissive: 0x111111 }),
    rotulos3: new THREE.MeshStandardMaterial({ map: drawAtlas(), roughness: 0.45, metalness: 0.02 }),
    grava: std(0xffffff, { map: gravaTex() }),
    mantillo: std(0xffffff, { map: mantilloTex() }),
    tierra3: std(0xffffff, { map: tierraTex() }),
    impreso: std(0xffffff, { map: impresoTex(), roughness: 0.85 }),

    palma: std(0xffffff, { vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 }),
  });
  return ids;
}
