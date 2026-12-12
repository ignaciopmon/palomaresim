import * as THREE from 'three';
import { JUEGOS_MORERAS } from './moreras.js';
import { CAMPO, GINES } from './parks.js';
import { buildGines } from './gines.js';
import { buildPadel } from './padel-modelo.js';
import { buildAfueras2 } from './landmarks-afueras2.js';
import { buildAfueras3 } from './landmarks-afueras3.js';

// Lugares reconocibles FUERA del centro de Palomares del Río (complemento de landmarks.js).
//
//   buildAfueras(town, gh, H) -> { far, nears:[{ms,x,z,r}], ids:[refcat], lines:Float32Array, hide:[[x,z,r]], mats }
//     H: utilidades de landmarks.js (Mesher, box, tr, rotY…). `far` se dibuja siempre; cada `nears[i]`
//     es un grupo de detalle pequeño que solo se ve a menos de r metros de la cámara.
//
// Cada sitio se ha localizado sobre la ortofoto PNOA y/o OSM y, cuando ha sido posible, documentado
// con fotos (Wikimedia Commons, web municipal palomaresdelrio.es). Alturas contrastadas con el LiDAR
// (mdsn_e025 / mdsn_v025). Ver el informe de cada bloque.

// ───────────────────────── datos fijos (OSM, ortofoto) ─────────────────────────
// líneas eléctricas de OSM (power=line) que tocan el mapa: [kV, cables, [[x, z, esTorre]...]]
const POWER = [[66,6,[[894.8,1050.6,1],[1346.1,641.0,1]]],[66,3,[[-1446.4,-791.3,1],[-1112.7,-791.5,1],[-919.0,-771.9,1],[-613.8,-741.3,1],[-342.7,-713.4,1]]],[66,3,[[845.4,1075.4,1],[819.0,1118.0,1],[627.6,1332.8,1]]],[15,6,[[1363.5,1124.4,1],[1131.1,1073.6,1],[970.0,1107.5,1],[857.7,1102.5,1],[848.6,1103.0,0]]],[15,6,[[789.3,1100.6,1],[774.1,980.4,1],[746.8,759.5,1],[942.0,518.8,1],[1071.9,397.6,1],[1367.6,161.4,1]]],[66,6,[[1244.3,1024.2,1],[954.4,1059.5,1]]],[66,3,[[894.8,1050.6,1],[825.3,1064.3,0]]],[66,3,[[894.8,1050.6,1],[824.5,1059.3,0]]],[66,3,[[954.4,1059.5,1],[845.4,1075.4,1],[827.3,1076.9,0]]],[66,3,[[954.4,1059.5,1],[826.3,1070.5,0]]],[66,3,[[-342.7,-713.4,1],[-317.8,-745.3,0]]],[66,3,[[-342.7,-713.4,1],[-325.9,-743.5,0]]],[66,3,[[-342.7,-713.4,1],[165.9,-662.0,1],[366.2,-407.8,1],[521.7,-212.8,1],[652.5,135.2,1],[746.5,386.5,1],[854.1,679.2,1],[954.0,944.1,1],[908.2,1023.0,1],[820.5,1035.4,0]]]];
// embarrados (barras) de la subestación de Palomares (OSM)
const BUSBARS = [[[821.0,1038.7],[820.5,1035.4],[819.2,1026.9],[815.1,1027.5],[808.1,1028.6],[804.0,1029.2]],[[827.8,1080.2],[827.3,1076.9],[826.8,1073.8],[826.3,1070.5],[825.3,1064.3],[824.5,1059.3],[824.1,1056.4]],[[829.8,1098.1],[826.0,1098.6],[818.7,1099.6],[814.7,1100.2],[814.2,1097.1],[812.5,1085.5],[811.1,1076.4],[815.1,1075.7],[822.3,1074.5],[826.8,1073.8]],[[808.1,1028.6],[809.3,1037.1],[811.6,1052.2],[812.9,1061.0],[813.7,1066.2],[814.6,1072.4],[815.1,1075.7],[815.6,1079.0],[816.5,1084.9],[818.2,1096.4],[818.7,1099.6]],[[815.1,1027.5],[816.4,1036.0],[818.7,1051.1],[820.1,1059.9],[820.9,1065.0],[821.8,1071.2],[822.3,1074.5],[822.8,1077.7],[823.8,1083.8],[825.5,1095.3],[826.0,1098.6]],[[800.1,1087.4],[812.5,1085.5],[816.5,1084.9],[823.8,1083.8]],[[802.3,1098.9],[814.2,1097.1],[818.2,1096.4],[825.5,1095.3]],[[822.1,1044.5],[823.0,1050.4],[818.7,1051.1],[811.6,1052.2],[807.5,1052.8]],[[820.5,1035.4],[816.4,1036.0],[809.3,1037.1]],[[824.5,1059.3],[820.1,1059.9],[812.9,1061.0]],[[825.3,1064.3],[820.9,1065.0],[813.7,1066.2]],[[826.3,1070.5],[821.8,1071.2],[814.6,1072.4]],[[827.3,1076.9],[822.8,1077.7],[815.6,1079.0]]];
const SUB_PAL_FENCE = [[862.8,1114.4],[858.3,1084.4],[855.4,1084.9],[854.0,1077.1],[857.3,1076.5],[849.1,1016.2],[780.9,1026.5],[794.8,1114.5],[839.8,1131.5],[841.7,1126.3],[840.4,1117.3]];
const SUB_PAL_TRAFOS = [[800.1, 1087.4], [802.3, 1098.9]];
const SUB_LAM_WALL = [[-355.8,-761.0],[-349.0,-762.6],[-304.8,-773.1],[-296.2,-737.2],[-336.4,-727.7],[-335.9,-725.7],[-346.8,-723.2]];

// hitos sustituidos (refcat / volúmenes provisionales LiDAR que este módulo dibuja a mano)
// (los volúmenes sin Catastro cambian de id al regenerar los datos: se buscan además por posición)
export const AFUERAS_IDS = ['1046402QB5393N', 'OV007469', 'OV008641', 'OV008642', 'OV006910'];
// huellas provisionales que se sustituyen, por posición (Baños Árabes, gasolinera BP, subestación Laminillas)
const REPLACE_AT = [[200, 85, 212, 101], [-1190, 300, -1158, 319], [-345, -762, -306, -735]];

// ───────────────────────── utilidades ─────────────────────────
export function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export const C = hex => new THREE.Color(hex).toArray();
export function tex(w, h, draw, rx = 1, ry = 1, color = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(rx, ry); t.anisotropy = 8;
  return t;
}
export function pip(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i], b = p[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
// marco ortonormal con origen (x, z), eje u a `ang` rad (x = Este, z = Sur)
export function frameAt(x, z, ang) {
  const e1 = [Math.cos(ang), Math.sin(ang)], e2 = [-Math.sin(ang), Math.cos(ang)];
  return { e1, e2, w: (u, v) => [x + u * e1[0] + v * e2[0], z + u * e1[1] + v * e2[1]], ang };
}
// matriz: ejes locales x = e1, y = arriba, z = e2, en el punto (u, y, v) del marco
export function fm(F, u, y, v) {
  const [x, z] = F.w(u, v);
  return new THREE.Matrix4().makeBasis(new THREE.Vector3(F.e1[0], 0, F.e1[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(F.e2[0], 0, F.e2[1])).setPosition(x, y, z);
}
// geometría acumulada en un Mesher temporal → BufferGeometry reutilizable (una clave)
function bakeGeo(H, fill, key = 'k') {
  const t = new H.Mesher(); fill(t);
  const B = t.b.get(key); const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(B.u, 2));
  return g;
}

// ───────────────────────── texturas propias ─────────────────────────
export function grassTex() {
  const R = mulberry(5);
  return tex(256, 256, (g, w, h) => {
    g.fillStyle = '#5f8a3a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4000; i++) { const v = R(); g.fillStyle = `rgba(${60 + v * 70 | 0},${100 + v * 70 | 0},${30 + v * 30 | 0},0.5)`; g.fillRect(R() * w, R() * h, 1, 2 + R() * 4); }
  }, 1 / 3, 1 / 3);
}
function concreteTex() {
  const R = mulberry(11);
  return tex(256, 256, (g, w, h) => {
    g.fillStyle = '#b8b5ad'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) { const v = 150 + R() * 80 | 0; g.fillStyle = `rgba(${v},${v},${v - 4},0.25)`; g.fillRect(R() * w, R() * h, 1 + R() * 3, 1 + R() * 3); }
    g.strokeStyle = 'rgba(70,70,70,0.35)'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, w - 1, h - 1);
  }, 1 / 4, 1 / 4);
}
// mampostería de sillarejo (zócalo de la torre de la rotonda)
function sillarTex() {
  const R = mulberry(17);
  return tex(256, 128, (g, w, h) => {
    g.fillStyle = '#7d7468'; g.fillRect(0, 0, w, h);
    const rows = 3, rh = h / rows;
    for (let r = 0; r < rows; r++) for (let x = -(r % 2) * 20; x < w; ) {
      const bw = 34 + R() * 26, k = 0.8 + R() * 0.35;
      g.fillStyle = `rgb(${178 * k | 0},${165 * k | 0},${140 * k | 0})`; g.fillRect(x + 2, r * rh + 2, bw - 4, rh - 4);
      g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + 3, r * rh + 3, bw - 8, 4);
      x += bw;
    }
  }, 1 / 1.6, 1 / 0.45);
}
// fábrica de ladrillo y tapial encalada y descarnada (Baños Árabes)
function banosTex() {
  const R = mulberry(23);
  return tex(512, 512, (g, w, h) => {
    g.fillStyle = '#d9d0bd'; g.fillRect(0, 0, w, h);
    const rh = 14;
    for (let y = 0; y < h; y += rh) for (let x = -(y / rh % 2) * 22; x < w; x += 46) {
      const k = 0.85 + R() * 0.25;
      g.fillStyle = `rgba(${200 * k | 0},${178 * k | 0},${145 * k | 0},0.9)`; g.fillRect(x + 2, y + 2, 42, rh - 4);
    }
    // jalbegue blanco a manchas
    for (let i = 0; i < 90; i++) { const x = R() * w, y = R() * h, r = 10 + R() * 50; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(245,242,232,0.85)'); gr.addColorStop(1, 'rgba(245,242,232,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); }
    for (let i = 0; i < 25; i++) { g.fillStyle = `rgba(150,110,80,${0.15 + R() * 0.2})`; g.fillRect(R() * w, R() * h, 20 + R() * 60, 6 + R() * 18); }
  }, 1 / 3, 1 / 3);
}
// frente de nichos: lápidas de mármol con jardinerillas
function nichosTex() {
  const R = mulberry(29);
  return tex(512, 384, (g, w, h) => {
    g.fillStyle = '#e9e6de'; g.fillRect(0, 0, w, h);
    const cols = 4, rows = 3, cw = w / cols, rh = h / rows;
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
      const x = c * cw, y = r * rh, k = R();
      g.fillStyle = k < 0.15 ? '#d9d4c8' : k < 0.3 ? '#cfc9bd' : k < 0.36 ? '#5b5855' : '#f6f4ee'; g.fillRect(x + 7, y + 7, cw - 14, rh - 14);
      g.strokeStyle = 'rgba(120,120,120,0.45)'; g.lineWidth = 2; g.strokeRect(x + 7, y + 7, cw - 14, rh - 14);
      if (k > 0.12) { g.fillStyle = k < 0.4 ? '#d8c690' : '#3c3a38'; g.fillRect(x + cw * 0.3, y + rh * 0.25, cw * 0.4, 10); g.fillRect(x + cw * 0.35, y + rh * 0.4, cw * 0.3, 6); }
      if (R() < 0.6) { // búcaro con flores
        g.fillStyle = '#8f8a80'; g.fillRect(x + cw * 0.72, y + rh * 0.62, 12, 16);
        const fc = ['#c8283a', '#f0d040', '#f5f5f5', '#d0609a', '#e88a30'][R() * 5 | 0];
        g.fillStyle = fc; for (let f = 0; f < 6; f++) { g.beginPath(); g.arc(x + cw * 0.72 + 6 + (R() - 0.5) * 16, y + rh * 0.58 - R() * 14, 4, 0, 7); g.fill(); }
      }
    }
  });
}
// mural cerámico de olas y gaviotas (cuerda seca, Mariano Pérez) del CEIP Vicente Aleixandre: 16 m por tesela
function muralTex() {
  const R = mulberry(41);
  return tex(4096, 320, (g, w, h) => {
    g.fillStyle = '#f2f1ec'; g.fillRect(0, 0, w, h);
    const cols = ['#3d9ab8', '#1f3f8a', '#7a2a5a', '#3f9a7a', '#8ac6d8', '#2a6aa8', '#9a3a6a', '#5fb89a'];
    const spiral = (x, y, r, col, dir) => {
      g.strokeStyle = col; g.lineCap = 'round';
      g.lineWidth = r * 0.36; g.beginPath();
      for (let t = 0; t < 2.6 * Math.PI; t += 0.12) { const rr = r * (1 - t / (2.9 * Math.PI)); const px = x + dir * Math.cos(t) * rr, py = y + Math.sin(t) * rr; t ? g.lineTo(px, py) : g.moveTo(px, py); }
      g.stroke();
      g.strokeStyle = '#1b1b2a'; g.lineWidth = 3; g.stroke();
    };
    // banda de oleaje: cintas onduladas superpuestas
    for (let band = 0; band < 5; band++) {
      const col = cols[band % cols.length], y0 = h * (0.3 + band * 0.13), amp = 70 + band * 10;
      g.strokeStyle = col; g.lineWidth = 60 - band * 5; g.lineCap = 'round'; g.beginPath();
      for (let x = 0; x <= w; x += 8) { const y = y0 + Math.sin(x / (110 + band * 17) + band) * amp * 0.6; x ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
      g.strokeStyle = '#1b1b2a'; g.lineWidth = 2.5; g.stroke();
    }
    for (let i = 0; i < 46; i++) {
      const x = R() * w, y = h * (0.3 + R() * 0.5), r = 50 + R() * 70;
      spiral(x, y, r, cols[R() * cols.length | 0], R() < 0.5 ? 1 : -1);
    }
    // espuma: puntos blancos sobre negro
    for (let i = 0; i < 60; i++) { const x = R() * w, y = h * (0.45 + R() * 0.45); g.fillStyle = '#16161c'; g.beginPath(); g.arc(x, y, 14, 0, 7); g.fill(); for (let k = 0; k < 5; k++) { g.fillStyle = '#fff'; g.beginPath(); g.arc(x + (R() - 0.5) * 18, y + (R() - 0.5) * 18, 3, 0, 7); g.fill(); } }
    // gaviotas
    g.strokeStyle = '#3a3020'; g.lineWidth = 5; g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const x = R() * w, y = h * (0.08 + R() * 0.15), s = 14 + R() * 10;
      g.beginPath(); g.moveTo(x - s, y); g.quadraticCurveTo(x - s * 0.5, y - s * 0.6, x, y + s * 0.2); g.quadraticCurveTo(x + s * 0.5, y - s * 0.6, x + s, y); g.stroke();
    }
    // juntas de azulejo de 15 cm
    g.strokeStyle = 'rgba(80,80,80,0.25)'; g.lineWidth = 1.5;
    const t = w / 16 * 0.15;
    for (let x = 0; x < w; x += t) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    for (let y = 0; y < h; y += t) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    // filete ocre superior e inferior
    g.fillStyle = '#b88a2a'; g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8);
  });
}
// malla de simple torsión (vallas de pistas) con transparencia
// valla de barrotes verticales (paño de 1 m: 8 barrotes, pasamanos arriba y abajo); color por vértice
export function barrotesTex() {
  return tex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = '#ffffff';
    for (let i = 0; i < 8; i++) g.fillRect(i * w / 8 + 2, 0, 3, h);
    g.fillRect(0, 0, w, 4); g.fillRect(0, h - 4, w, 4);
  }, 1, 1);
}
export function mallaTex() {
  return tex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(70,80,70,1)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.stroke();
  }, 1, 1);
}
// azulejo «Villa de Palomares del Río» con el escudo (paloma de plata en campo de sinople, corona real)
function drawVilla(g, W, H) {
  g.fillStyle = '#f3f0e6'; g.fillRect(0, 0, W, H);
  // cenefa amarilla y negra
  const b = W * 0.07;
  for (let i = 0; i < 24; i++) for (const [x, y, ww, hh] of [[i * W / 24, 0, W / 24, b], [i * W / 24, H - b, W / 24, b], [0, i * H / 24, b, H / 24], [W - b, i * H / 24, b, H / 24]]) {
    g.fillStyle = i % 2 ? '#e2b52c' : '#1e1e1e'; g.fillRect(x, y, ww, hh);
  }
  g.fillStyle = '#e2b52c'; g.fillRect(b, b, W - 2 * b, 4); g.fillRect(b, H - b - 4, W - 2 * b, 4);
  // corona
  const cx = W / 2, cy = H * 0.24;
  g.fillStyle = '#d6a21e'; g.fillRect(cx - W * 0.09, cy, W * 0.18, H * 0.05);
  for (let i = -2; i <= 2; i++) { g.beginPath(); g.arc(cx + i * W * 0.04, cy - H * 0.01, W * 0.018, 0, 7); g.fill(); }
  g.fillStyle = '#b8282e'; g.fillRect(cx - W * 0.07, cy - H * 0.035, W * 0.14, H * 0.03);
  // escudo
  g.fillStyle = '#2f7a3e'; g.beginPath(); g.moveTo(cx - W * 0.11, cy + H * 0.07); g.lineTo(cx + W * 0.11, cy + H * 0.07); g.lineTo(cx + W * 0.11, cy + H * 0.25); g.quadraticCurveTo(cx + W * 0.1, cy + H * 0.36, cx, cy + H * 0.4); g.quadraticCurveTo(cx - W * 0.1, cy + H * 0.36, cx - W * 0.11, cy + H * 0.25); g.closePath(); g.fill();
  g.strokeStyle = '#1e1e1e'; g.lineWidth = 3; g.stroke();
  // paloma
  g.fillStyle = '#f7f7f2'; g.beginPath(); g.ellipse(cx, cy + H * 0.23, W * 0.055, H * 0.045, -0.3, 0, 7); g.fill();
  g.beginPath(); g.arc(cx + W * 0.05, cy + H * 0.17, W * 0.022, 0, 7); g.fill();
  g.beginPath(); g.moveTo(cx - W * 0.03, cy + H * 0.21); g.lineTo(cx - W * 0.08, cy + H * 0.13); g.lineTo(cx + W * 0.01, cy + H * 0.19); g.fill();
  // letrero
  g.fillStyle = '#1f3a28'; g.textAlign = 'center';
  g.font = `bold ${H * 0.075 | 0}px Georgia, serif`; g.fillText('VILLA', cx, H * 0.73);
  g.font = `${H * 0.05 | 0}px Georgia, serif`; g.fillText('DE', cx, H * 0.79);
  g.font = `bold ${H * 0.07 | 0}px Georgia, serif`; g.fillText('PALOMARES DEL RÍO', cx, H * 0.87);
  g.strokeStyle = 'rgba(60,60,60,0.25)'; g.lineWidth = 1;
  for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(b + i * (W - 2 * b) / 6, b); g.lineTo(b + i * (W - 2 * b) / 6, H - b); g.stroke(); g.beginPath(); g.moveTo(b, b + i * (H - 2 * b) / 6); g.lineTo(W - b, b + i * (H - 2 * b) / 6); g.stroke(); }
}

// solería de ladrillo a la palma / en espiga
function espigaTex() {
  const R = mulberry(51);
  return tex(256, 256, (g, w, h) => {
    g.fillStyle = '#8a6a55'; g.fillRect(0, 0, w, h);
    const u = 16;
    for (let y = -64; y < h + 64; y += u) for (let x = -64; x < w + 64; x += 4 * u) {
      for (const [dx, dy, vw, vh] of [[0, 0, 2 * u - 2, u - 2], [2 * u, -u, u - 2, 2 * u - 2]]) {
        const k = 0.8 + R() * 0.3; g.fillStyle = `rgb(${178 * k | 0},${118 * k | 0},${86 * k | 0})`;
        g.fillRect(x + dx + (y / u % 4) * u, y + dy, vw, vh);
      }
    }
  }, 1 / 2, 1 / 2);
}
// césped (artificial) que sigue el terreno sobre un polígono, en celdas de 1.5 m
export function lawn(ms, gh, poly, k = 'cesped', dy = 0.05, c = 1.5) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const q of poly) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
  for (let x = x0; x < x1; x += c) for (let z = z0; z < z1; z += c) {
    if (!pip(x + c / 2, z + c / 2, poly)) continue;
    const P = (a, b) => [a, gh(a, b) + dy, b];
    ms.quad(k, P(x, z), P(x + c, z), P(x + c, z + c), P(x, z + c), [[x, z], [x + c, z], [x + c, z + c], [x, z + c]], [0, 1, 0]);
  }
}

// ───────────────────────── piezas ─────────────────────────
export const P = { blanco: C(0xf2f2ee), rojo: C(0xc0262e), amarillo: C(0xf0c020), verde: C(0x2f9a3e), azul: C(0x2364b8), azulOsc: C(0x1f3a6a), naranja: C(0xe6782a), gris: C(0x6f747a), negro: C(0x222222), verdeBP: C(0x1f8a3a), verdeClaro: C(0x8ac23a), granate: C(0x8a2030) };

// segmentos de colisión [x1,z1,x2,z2] de los muros y volúmenes de este módulo (se rellenan al construir)
export const SEGS = [];
// Solo la huella de las piezas sólidas, sin encerrar las áreas de juego.
export function support(F, u0, v0, u1, v1, height) {
  const seg = [...F.w(u0,v0), ...F.w(u1,v1)];
  seg.h = seg.hTotal = height;
  seg.tipo = 'equipamiento';
  SEGS.push(seg);
}
// rectángulo de colisión (centro, ejes del marco F, medias dimensiones)
export function segRect(F, u, v, hu, hv) {
  const c = [F.w(u - hu, v - hv), F.w(u + hu, v - hv), F.w(u + hu, v + hv), F.w(u - hu, v + hv)];
  for (let i = 0; i < 4; i++) SEGS.push([...c[i], ...c[(i + 1) % 4]]);
}
// muro que sigue el terreno entre a y c (tramos ≤ 3 m); out: lado exterior (normal)
export function wallRun(H, ms, gh, a, c, h, t, k, opts = {}) {
  const L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 0.2) return;
  if (opts.seg !== false && h > 0.9) SEGS.push([a[0], a[1], c[0], c[1]]);
  const n = Math.max(1, Math.ceil(L / 3)), dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L, ang = Math.atan2(dz, dx);
  for (let i = 0; i < n; i++) {
    const s0 = L * i / n, s1 = L * (i + 1) / n, sm = (s0 + s1) / 2, x = a[0] + dx * sm, z = a[1] + dz * sm, y = gh(x, z);
    const M = new THREE.Matrix4().makeRotationY(-ang).setPosition(x, y, z);
    H.box(ms, k, M, 0, (h - 0.4) / 2, 0, s1 - s0 + 0.02, h + 0.4, t);
    if (opts.coping) H.box(ms, opts.coping, M, 0, h + 0.04, 0, s1 - s0 + 0.04, 0.08, t + 0.1);
    opts.each?.(M, s1 - s0, sm, y);
  }
}

// ═════════════════════════ 1. ROTONDA DEL MOLINO (C/ Murillo, entrada desde Mairena) ═════════════════════════
// Foto: commons.wikimedia.org/wiki/File:Rotonda_(Palomares).jpg — réplica de torre de molino: cilindro
// encalado sobre zócalo de sillarejo, dos fajas almagra, remate mixtilíneo con perinolas y azulejo
// «Villa de Palomares del Río» con el escudo; isleta de césped con olivos y bordillo amarillo.
// Ortofoto: isleta de r ≈ 8.5 m centrada en (28.9, −282.4); el azulejo mira al norte (llegada desde Mairena).
function buildRotonda(H, far, near, gh, mats, town, hide) {
  const X = 28.9, Z = -282.4, R = 8.5;
  let y0 = 0; for (let a = 0; a < 6.28; a += 0.5) y0 += gh(X + Math.cos(a) * R, Z + Math.sin(a) * R) / 13;
  const base = tr0(X, y0, Z);
  // bordillo (pintado de amarillo) e isleta de césped
  far.geo('pintura', H.ringGeo(R - 0.22, R, 0.7, 48), H.mul(base, H.tr(0, 0.15, 0), H.rotX(Math.PI / 2)), C(0xd9b030));
  far.geo('cesped', new THREE.CircleGeometry(R - 0.22, 40).rotateX(-Math.PI / 2), H.mul(base, H.tr(0, 0.12, 0)));
  // olivos (la ortofoto y el LiDAR dan cuatro copas de ~4 m; la foto, olivos de tronco retorcido)
  const R2 = mulberry(12);
  for (const t of town.realTrees || []) {
    if (Math.hypot(t[0] - X, t[1] - Z) > R - 0.5) continue;
    hide.push([t[0], t[1], 1.5]);
    olive(H, far, tr0(t[0], y0 + 0.1, t[1]), R2, Math.max(3.2, t[3] || 4));
  }
  // senda de losetas hasta la torre (desde el lado norte, como en la foto)
  const F = frameAt(X, Z, 0);
  H.box(far, 'loseta', fm(F, 0, y0, -R / 2 - 0.4), 0, 0.12, 0, 1.4, 0.1, R - 1.8);
  // ── torre
  const T = H.mul(base, H.tr(0, 0.17, 0));
  const r = 1.3;
  far.geo('sillar', new THREE.CylinderGeometry(r + 0.22, r + 0.26, 0.45, 32, 1).translate(0, 0.22, 0), T);
  // UV en metros para el estuco del cuerpo
  const body = new THREE.CylinderGeometry(r, r, 1.6, 32, 1, true).translate(0, 0.45 + 0.8, 0);
  far.geo('cal', body, T);
  const bandK = 'almagra';
  far.geo(bandK, new THREE.CylinderGeometry(r + 0.04, r + 0.04, 0.07, 32, 1, true).translate(0, 1.85, 0), T);
  far.geo('cal', new THREE.CylinderGeometry(r, r, 0.3, 32, 1, true).translate(0, 2.05 + 0.03, 0), T);
  far.geo(bandK, new THREE.CylinderGeometry(r + 0.06, r + 0.06, 0.08, 32, 1, true).translate(0, 2.23, 0), T);
  far.geo('cal', new THREE.CylinderGeometry(r + 0.05, r + 0.05, 0.12, 32, 1).translate(0, 2.33, 0), T);
  // remate mixtilíneo: hastial curvo (de lado a lado del cilindro) con pedestal central y perinolas
  const s = new THREE.Shape(), w = r * 0.98;
  s.moveTo(-w, 0); s.lineTo(-w, 0.3); s.lineTo(-w + 0.2, 0.3);
  s.bezierCurveTo(-w + 0.45, 0.32, -0.5, 0.55, -0.32, 0.82);
  s.lineTo(-0.32, 0.92); s.lineTo(0.32, 0.92); s.lineTo(0.32, 0.82);
  s.bezierCurveTo(0.5, 0.55, w - 0.45, 0.32, w - 0.2, 0.3); s.lineTo(w, 0.3); s.lineTo(w, 0); s.lineTo(-w, 0);
  const crest = new THREE.ExtrudeGeometry(s, { depth: 0.34, bevelEnabled: false, curveSegments: 10 });
  far.geo('cal', crest, H.mul(T, H.tr(0, 2.39, -0.17)));
  // molduras almagra del pedestal central y de los extremos
  H.box(far, bandK, T, 0, 2.39 + 0.92, 0, 0.74, 0.06, 0.4);
  for (const sx of [-1, 1]) H.box(far, bandK, T, sx * (w - 0.1), 2.39 + 0.3, 0, 0.26, 0.05, 0.4);
  const fin = H.lathe([[0, 0], [0.09, 0], [0.09, 0.05], [0.05, 0.08], [0.1, 0.16], [0.07, 0.24], [0.025, 0.28], [0.035, 0.33], [0, 0.38]], 10);
  far.geo('cal', fin, H.mul(T, H.tr(0, 2.39 + 0.95, 0)));
  for (const sx of [-1, 1]) far.geo('cal', fin, H.mul(T, H.tr(sx * (w - 0.1), 2.39 + 0.33, 0), new THREE.Matrix4().makeScale(0.75, 0.75, 0.75)));
  // azulejo del escudo, mirando al norte (−z)
  const az = H.mul(T, H.rotY(Math.PI), H.tr(0, 0, r - 0.02));
  mats.azVilla = new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 0.05, map: tex(400, 400, drawVilla) });
  far.geo('azVilla', new THREE.PlaneGeometry(1.15, 1.15), H.mul(az, H.tr(0, 1.2, 0.06)));
  H.box(far, 'cal', az, 0, 1.2, -0.1, 1.25, 1.25, 0.3);
  return [X, Z];
}
export const tr0 = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
// olivo: tronco grueso y retorcido, ramas abiertas y copa de masas gris verdosas
export function olive(H, ms, M, R, h) {
  H.troncos.push([M.elements[12], M.elements[14], .26]);
  const g = H.lathe([[0, 0], [0.32, 0], [0.26, 0.3], [0.2, 0.9], [0.23, 1.4], [0.12, 1.7], [0, 1.75]], 8), p = g.attributes.position;
  const tw = R() * 6;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x) + y * 0.8, r = Math.hypot(x, z) * (1 + 0.25 * Math.sin(a * 3 + tw)); p.setXYZ(i, Math.cos(a) * r + Math.sin(y * 1.7 + tw) * 0.12, y, Math.sin(a) * r); }
  g.computeVertexNormals();
  ms.geo('corteza', g, M);
  const k = h / 4.2;
  for (let i = 0; i < 4; i++) {
    const a = i / 4 * Math.PI * 2 + R(), A = [Math.cos(a) * 0.15, 1.5, Math.sin(a) * 0.15], B = [Math.cos(a) * 1.1 * k, 2.4 * k, Math.sin(a) * 1.1 * k];
    H.beam(ms, 'corteza', new THREE.Vector3(...A).applyMatrix4(M).toArray(), new THREE.Vector3(...B).applyMatrix4(M).toArray(), 0.14, 0.14);
  }
  for (let i = 0; i < 10; i++) {
    const a = R() * Math.PI * 2, r = (0.3 + R() * 1.2) * k, s = (0.55 + R() * 0.35) * k;
    const b = new THREE.IcosahedronGeometry(s, 1), q = b.attributes.position;
    for (let j = 0; j < q.count; j++) { const f = 0.85 + 0.3 * Math.abs(Math.sin(q.getX(j) * 5.1 + q.getY(j) * 3.3 + i)); q.setXYZ(j, q.getX(j) * f, q.getY(j) * f * 0.7, q.getZ(j) * f); }
    b.computeVertexNormals();
    ms.geo('olivo', b, H.mul(M, H.tr(Math.cos(a) * r, (2.6 + R() * 1.0) * k, Math.sin(a) * r)));
  }
}

// ═════════════════════════ 2. CEIP VICENTE ALEIXANDRE: mural cerámico y valla de lamas ═════════════════════════
// Web municipal (Turismo → Lugares de interés, «Cerámica mural»): mural de Mariano Pérez en cuerda seca,
// olas del mar y gaviotas, «a la entrada de la localidad». Foto: muro blanco de contención con el mural en
// banda y, encima, valla de lamas verticales de colores. Lindes del colegio: OSM way 126930133; el mural
// se coloca en el lindero NE (C/ Murillo, frente a la rotonda de entrada), la valla en NE y NO.
function buildAleixandre(H, far, near, gh, mats) {
  const NE = [[56.1, -206.3], [24.3, -258.7]], NW = [[19.0, -259.7], [-34.8, -203.5]];
  const inside = [10, -205];
  mats.mural = new THREE.MeshStandardMaterial({ map: muralTex(), roughness: 0.25, metalness: 0.05 });
  const lamaCols = [P.azul, P.granate, P.negro, P.amarillo, C(0x3a8fd0), P.verde];
  const R = mulberry(3);
  for (const [a, c] of [NE, NW]) {
    const L = Math.hypot(c[0] - a[0], c[1] - a[1]), dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L;
    let nx = -dz, nz = dx; if ((inside[0] - a[0]) * nx + (inside[1] - a[1]) * nz > 0) { nx = -nx; nz = -nz; }   // normal exterior
    const isMural = a === NE[0], hW = 2.0;
    let colRun = 0, col = lamaCols[0];
    wallRun(H, far, gh, a, c, hW, 0.3, 'cal', {
      coping: 'albardilla',
      each: (M, len, sm, y) => {
        // el marco M tiene x a lo largo del muro; z local = (−dz?, ...) → comprobamos el signo de la normal
        const zl = new THREE.Vector3(0, 0, 1).applyMatrix4(new THREE.Matrix4().extractRotation(M));
        const sg = zl.x * nx + zl.z * nz > 0 ? 1 : -1;
        if (isMural && sm > 3 && sm < L - 3) {
          // banda del mural (UV: 16 m por tesela a lo largo)
          const z0 = sg * 0.16, u0 = (sm - len / 2) / 16, u1 = (sm + len / 2) / 16;
          const A = new THREE.Vector3(-len / 2, 0.45, z0).applyMatrix4(M), B = new THREE.Vector3(len / 2, 0.45, z0).applyMatrix4(M);
          const Cc = new THREE.Vector3(len / 2, 1.75, z0).applyMatrix4(M), D = new THREE.Vector3(-len / 2, 1.75, z0).applyMatrix4(M);
          far.quad('mural', A.toArray(), B.toArray(), Cc.toArray(), D.toArray(), [[u0, 0], [u1, 0], [u1, 1], [u0, 1]], [nx, 0, nz]);
        }
        // valla de lamas verticales de colores sobre el muro (en tandas de un color)
        H.box(near, 'hierro', M, 0, hW + 0.12, 0, len, 0.06, 0.06);
        H.box(near, 'hierro', M, 0, hW + 1.45, 0, len, 0.06, 0.06);
        for (let s = -len / 2 + 0.08; s < len / 2; s += 0.17) {
          if (colRun-- <= 0) { col = lamaCols[R() * lamaCols.length | 0]; colRun = 8 + (R() * 10 | 0); }
          H.box(near, 'pintura', M, s, hW + 0.85, sg * 0.05, 0.12, 1.5, 0.025, col);
        }
      },
    });
  }
}

// ═════════════════════════ 3. PISTAS DEPORTIVAS (porterías, canastas, redes, vallas) ═════════════════════════
// deporte de cada pista según OSM (sport=*), por centroide
const PITCH_SPORT = [[-878, 1284, 'soccer'], [-1001, 1200, 'basketball'], [-974, 1214, 'tennis'], [-1015, 790, 'tennis'], [727, -1447, 'tennis'], [-1452, 287, 'basketball']];
function rectFrame(H, poly) {
  const F = H.frameOf([poly]);
  return F;
}
function goalAt(ms, H, M, hoop = true, w = 3, h = 2) {
  // portería (fútbol sala 3 × 2 m por defecto; z local hacia el campo)
  const d = w > 4 ? 1.8 : 0.9, t = w > 4 ? 0.12 : 0.08;
  for (const s of [-1, 1]) H.box(ms, 'pintura', M, s * (w / 2 + t / 2), h / 2, 0, t, h, t, P.blanco);
  H.box(ms, 'pintura', M, 0, h + t / 2, 0, w + 2 * t, t, t, P.blanco);
  for (const s of [-1, 1]) { H.box(ms, 'hierro', M, s * w / 2, 0.02, -d / 2, 0.04, 0.04, d); H.box(ms, 'hierro', M, s * w / 2, h / 2, -d, 0.04, h, 0.04); }
  H.box(ms, 'hierro', M, 0, h, -d / 2, w, 0.04, 0.04);
  ms.quad('malla', ...[[-w / 2, 0, -d], [w / 2, 0, -d], [w / 2, h, -d], [-w / 2, h, -d]].map(p => new THREE.Vector3(...p).applyMatrix4(M).toArray()), [[0, 0], [w * 6, 0], [w * 6, h * 6], [0, h * 6]]);
  ms.quad('malla', ...[[-w / 2, h, -d], [w / 2, h, -d], [w / 2, h, 0], [-w / 2, h, 0]].map(p => new THREE.Vector3(...p).applyMatrix4(M).toArray()), [[0, 0], [w * 6, 0], [w * 6, d * 6], [0, d * 6]]);
  for (const s of [-1, 1]) ms.quad('malla', ...[[s * w / 2, 0, 0], [s * w / 2, 0, -d], [s * w / 2, h, -d], [s * w / 2, h, 0]].map(p => new THREE.Vector3(...p).applyMatrix4(M).toArray()), [[0, 0], [d * 6, 0], [d * 6, h * 6], [0, h * 6]]);
  if (hoop) hoopAt(ms, H, H.mul(M, H.tr(0, 0, -1.3)));
}
function hoopAt(ms, H, M) {
  // canasta: poste curvo detrás de la línea de fondo, tablero 1.8 × 1.05, aro a 3.05 m
  H.box(ms, 'pintura', M, 0, 1.6, -0.2, 0.14, 3.2, 0.14, P.azulOsc);
  H.beam(ms, 'pintura', new THREE.Vector3(0, 3.1, -0.2).applyMatrix4(M).toArray(), new THREE.Vector3(0, 3.35, 0.95).applyMatrix4(M).toArray(), 0.12, 0.12);
  H.box(ms, 'pintura', M, 0, 3.4, 1.0, 1.8, 1.05, 0.04, P.blanco);
  H.box(ms, 'pintura', M, 0, 3.25, 1.03, 0.59, 0.45, 0.01, P.rojo);
  ms.geo('pintura', H.ringGeo(0.21, 0.235, 0.02, 16), H.mul(M, H.tr(0, 3.05, 1.25), H.rotX(Math.PI / 2)), P.naranja);
}
export function fenceRing(ms, H, gh, ring, h, opts = {}) {
  for (let i = 0; i < ring.length - (opts.open ? 1 : 0); i++) {
    const a = ring[i], c = ring[(i + 1) % ring.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 0.3) continue;
    const n = Math.max(1, Math.round(L / 2.5)), dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L;
    for (let k = 0; k <= n; k++) {
      const x = a[0] + dx * L * k / n, z = a[1] + dz * L * k / n, y = gh(x, z);
      if (k < n || (opts.open && i === ring.length-2)) ms.geo(opts.post || 'pintura', new THREE.CylinderGeometry(0.035, 0.035, h + 0.3, 6).translate(0, (h - 0.3) / 2, 0), tr0(x, y, z), opts.postCol || C(0x3f6a4a));
      if (k < n) {
        const x2 = a[0] + dx * L * (k + 1) / n, z2 = a[1] + dz * L * (k + 1) / n, y2 = gh(x2, z2), l = L / n;
        ms.quad(opts.mesh || 'malla', [x, y, z], [x2, y2, z2], [x2, y2 + h, z2], [x, y + h, z], [[0, 0], [l * 6, 0], [l * 6, h * 6], [0, h * 6]]);
      }
    }
  }
}
function buildPitches(H, far, near, town, gh) {
  const done = [];
  for (const a of town.areas || []) {
    if (a.k !== 'pitch' || a.padel || /skate/i.test(a.n || '')) continue;
    const c = a.p.reduce((s, q) => [s[0] + q[0] / a.p.length, s[1] + q[1] / a.p.length], [0, 0]);
    const hm = (town.meta?.half ?? 1200) - 20; if (Math.abs(c[0]) > hm || Math.abs(c[1]) > hm) continue;
    const sport = (PITCH_SPORT.find(q => Math.hypot(q[0] - c[0], q[1] - c[1]) < 10) || [])[2];
    const F = rectFrame(H, a.p), L = F.u1 - F.u0, W = F.v1 - F.v0, um = (F.u0 + F.u1) / 2, vm = (F.v0 + F.v1) / 2;
    if (L < 15 || W < 8) continue;
    const ms = near(c[0], c[1], 260);
    const y = gh(c[0], c[1]);
    if (sport === 'soccer' || L > 70) {
      // Las porterías deben caer sobre la línea de fondo, no en el contorno del andén.
      const municipal = Math.hypot(c[0]-CAMPO.x,c[1]-CAMPO.z) < 10;
      const frame = municipal ? frameAt(CAMPO.x,CAMPO.z,CAMPO.ang) : F;
      for (const s of [-1, 1]) {
        const [ex, ez] = municipal ? frame.w(s*CAMPO.L/2,0) : F.w(s < 0 ? F.u0 + 1 : F.u1 - 1, vm);
        const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(s * frame.e2[0], 0, s * frame.e2[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-s * frame.e1[0], 0, -s * frame.e1[1])).setPosition(ex, gh(ex, ez), ez);
        goalAt(ms, H, M, false, 7.32, 2.44);
      }
    } else if (sport === 'tennis') {
      // red de tenis y valla de 3.5 m (OSM way 206161325)
      const M = H.mul(fm(F, um, y, vm), H.rotY(Math.PI / 2));
      for (const s of [-1, 1]) H.box(ms, 'pintura', M, s * (W / 2 - 0.9 + 0.9), 0.53, 0, 0.08, 1.07, 0.08, P.verde);
      ms.quad('malla', ...[[-(W / 2), 0.0, 0], [W / 2, 0.0, 0], [W / 2, 0.95, 0], [-(W / 2), 0.95, 0]].map(p => new THREE.Vector3(...p).applyMatrix4(M).toArray()), [[0, 0], [W * 8, 0], [W * 8, 8], [0, 8]]);
      H.box(ms, 'pintura', M, 0, 0.95, 0, W, 0.05, 0.03, P.blanco);
      fenceRing(ms, H, gh, a.p, 3.5);
    } else {
      // pista polideportiva: portería con canasta detrás en cada fondo
      for (const s of [-1, 1]) {
        const uEnd = s < 0 ? F.u0 : F.u1, [ex, ez] = F.w(uEnd, vm);
        const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(s * F.e2[0], 0, s * F.e2[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-s * F.e1[0], 0, -s * F.e1[1])).setPosition(ex, gh(ex, ez), ez);
        const inset = H.mul(M, H.tr(0, 0, Math.min(1.0, L * 0.03)));
        if (L > 26 && sport !== 'basketball') goalAt(ms, H, inset, true); else hoopAt(ms, H, inset);
      }
    }
    done.push(c);
  }
  return done;
}

// ═════════════════════════ 4. BAÑOS ÁRABES (BIC, almohades s. XII–XIII) y su jardín ═════════════════════════
// Decreto 109/2001 (BOJA 81, 14/07/2001): Huerta de Santa Rita, X 761.035 Y 4.134.870 (ED50 → ~(207, 90) local).
// Fotos (Commons, 17-06-2020): «Imagen frontal…», «Vista desde la carretera…», «Lado derecho del interior…»:
// sala de planta rectangular ~8 m × 4 m de alto, muros de ladrillo y tapial encalados, bóveda esquifada con
// lucernarios de estrella de 8 puntas, puerta de arco con reja, restos de muros delante, todo bajo una
// marquesina de perfiles blancos con placas translúcidas a dos aguas, sobre césped. Ortofoto: marquesina
// de ~9 × 8.5 m centrada en (207.2, 94) con las correas en dirección NNO–SSE; LiDAR 3–4 m.
// Jardín (foto municipal «banosArabesJardin»): acequia central con pila avenerada, setos y palmeras,
// al O de los baños (ortofoto: canal N–S en x ≈ 178.5, z 116–152).
function buildBanos(H, far, near, gh, mats) {
  const X = 207.2, Z = 94.0, ang = Math.atan2(-1, 3);
  const F = frameAt(X, Z, ang), y = gh(X, Z) - 0.05;
  const Lu = 8.2, Lv = 5.0, hW = 3.0;
  mats.banos = new THREE.MeshStandardMaterial({ map: banosTex(), roughness: 0.95 });
  // muros (con la puerta al S, +v)
  const M0 = fm(F, 0, y, 0);
  segRect(F, 0, 0, Lu / 2, Lv / 2);
  H.box(far, 'banos', M0, 0, hW / 2 - 0.3, -Lv / 2 + 0.35, Lu, hW + 0.6, 0.7);
  for (const s of [-1, 1]) H.box(far, 'banos', M0, s * (Lu / 2 - 0.35), hW / 2 - 0.3, 0, 0.7, hW + 0.6, Lv - 1.4);
  // fachada con la puerta: dos machones y dintel sobre arco apuntado
  const dw = 1.5, dh = 2.1;
  for (const s of [-1, 1]) H.box(far, 'banos', M0, s * (dw / 2 + (Lu / 2 - dw / 2) / 2), hW / 2 - 0.3, Lv / 2 - 0.35, Lu / 2 - dw / 2, hW + 0.6, 0.7);
  const arch = new THREE.Shape();
  arch.moveTo(-dw / 2, dh); arch.lineTo(-dw / 2, hW); arch.lineTo(dw / 2, hW); arch.lineTo(dw / 2, dh);
  arch.quadraticCurveTo(dw / 2, dh + 0.55, 0, dh + 0.75); arch.quadraticCurveTo(-dw / 2, dh + 0.55, -dw / 2, dh);
  far.geo('banos', new THREE.ExtrudeGeometry(arch, { depth: 0.7, bevelEnabled: false, curveSegments: 6 }), H.mul(M0, H.tr(0, 0, Lv / 2 - 0.7)));
  // interior en sombra y reja
  H.box(far, 'vidrio', M0, 0, (dh + 0.6) / 2, Lv / 2 - 0.75, dw, dh + 0.6, 0.05);
  for (let i = 0; i <= 8; i++) H.box(far, 'hierro', M0, -dw / 2 + 0.05 + i * (dw - 0.1) / 8, (dh + 0.5) / 2, Lv / 2 - 0.2, 0.03, dh + 0.5, 0.03);
  for (const hh of [0.1, 1.2, dh + 0.4]) H.box(far, 'hierro', M0, 0, hh, Lv / 2 - 0.2, dw, 0.05, 0.04);
  // mechinales y ventanucos
  for (const [u, hh] of [[-2.5, 1.9], [2.3, 2.0], [-1.0, 2.3]]) H.box(far, 'vidrio', M0, u, hh, Lv / 2 + 0.005, 0.28, 0.4, 0.02);
  for (let i = 0; i < 9; i++) H.box(far, 'vidrio', M0, -Lu / 2 + 0.6 + i * 0.9, hW - 0.25, Lv / 2 + 0.005, 0.1, 0.1, 0.02);
  // trasdós de la bóveda esquifada (asoma sobre el muro)
  const vault = new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  far.geo('boveda', vault, H.mul(M0, H.tr(0, hW - 0.25, 0), new THREE.Matrix4().makeScale(Lu / 2 - 0.4, 1.0, Lv / 2 - 0.4)));
  // lucernarios de estrella (bocas de los «luceros») sobre la bóveda
  for (let i = 0; i < 4; i++) for (const sv of [-1, 1]) {
    const u = -2.1 + i * 1.4, v = sv * 0.9, hh = hW - 0.25 + Math.sqrt(Math.max(0, 1 - (u / (Lu / 2 - 0.4)) ** 2 - (v / (Lv / 2 - 0.4)) ** 2));
    far.geo('ceramicaB', new THREE.CylinderGeometry(0.13, 0.15, 0.12, 8), H.mul(M0, H.tr(u, hh + 0.02, v)));
  }
  // restos de muros delante (cimientos de otras salas) y solería de ladrillo en espiga
  const ruins = [[-3.6, 3.2, 0.3, 2.6, 0.6], [3.9, 3.4, 0.35, 3.0, 0.45], [0.2, 5.7, 7.8, 0.35, 0.35], [-1.6, 3.9, 0.3, 1.6, 0.5], [2.0, 4.1, 0.3, 1.8, 0.4]];
  for (const [u, v, a, b, h] of ruins) H.box(far, 'ocre', M0, u, h / 2 - 0.15, v, a, h + 0.3, b);
  H.box(far, 'ladrilloSuelo', M0, -0.5, 0.06, 3.8, 5.6, 0.1, 2.6);
  lawn(far, gh, [[186, 88], [211, 79], [218.5, 101], [192, 106]], 'cespedArt', 0.06);
  // marquesina: perfiles blancos y placas translúcidas a dos aguas (cumbrera paralela a la fachada)
  const cu = 9.4, cv = 8.4, eave = 3.75, ridge = 4.45, cv0 = 0.9;   // desplazada hacia la fachada
  for (const su of [-1, 0, 1]) for (const sv of [-1, 1]) H.box(far, 'pintura', M0, su * (cu / 2 - 0.1), eave / 2, cv0 + sv * (cv / 2 - 0.1), 0.12, eave, 0.12, P.blanco);
  const yE = eave, yR = ridge, nR = 9;
  for (let i = 0; i < nR; i++) {
    const u = -cu / 2 + i * cu / (nR - 1);
    for (const sv of [-1, 1]) H.beam(far, 'pintura', new THREE.Vector3(u, yE, cv0 + sv * cv / 2).applyMatrix4(M0).toArray(), new THREE.Vector3(u, yR, cv0).applyMatrix4(M0).toArray(), 0.09, 0.12, [0, 1, 0]);
  }
  for (const sv of [-1, 1]) { H.box(far, 'pintura', M0, 0, yE, cv0 + sv * cv / 2, cu + 0.3, 0.16, 0.16, P.blanco); }
  H.box(far, 'pintura', M0, 0, yR + 0.05, cv0, cu + 0.3, 0.12, 0.12, P.blanco);
  for (const sv of [-1, 1]) {
    const A = new THREE.Vector3(-cu / 2 - 0.15, yE + 0.08, cv0 + sv * (cv / 2 + 0.1)).applyMatrix4(M0), B = new THREE.Vector3(cu / 2 + 0.15, yE + 0.08, cv0 + sv * (cv / 2 + 0.1)).applyMatrix4(M0);
    const Cc = new THREE.Vector3(cu / 2 + 0.15, yR + 0.12, cv0).applyMatrix4(M0), D = new THREE.Vector3(-cu / 2 - 0.15, yR + 0.12, cv0).applyMatrix4(M0);
    far.quad('policarb', A.toArray(), B.toArray(), Cc.toArray(), D.toArray(), null, [0, 1, 0]);
  }
  // ── jardín: acequia N–S con pila avenerada, setos y solería de ladrillo
  const gx = 178.6, gz0 = 116, gz1 = 152, gms = near(gx, (gz0 + gz1) / 2, 200);
  const zc = (gz0 + gz1) / 2;
  for (let z = gz0; z < gz1; z += 3) {
    const zz = Math.min(gz1, z + 3), zm = (z + zz) / 2, yy = gh(gx, zm), M = tr0(gx, yy, zm), l = zz - z;
    if (Math.abs(zm - zc) < 2.6) continue;
    H.box(gms, 'ladrilloSuelo', M, -0.5, 0.06, 0, 0.35, 0.18, l);
    H.box(gms, 'ladrilloSuelo', M, 0.5, 0.06, 0, 0.35, 0.18, l);
    H.box(gms, 'agua', M, 0, 0.02, 0, 0.65, 0.02, l);
    for (const s of [-1, 1]) H.box(gms, 'seto', M, s * 3.2, 0.45, 0, 0.8, 0.95, l - 0.2);
  }
  // alberca con la pila avenerada en el centro
  const yc = gh(gx, zc), Mc = tr0(gx, yc, zc);
  for (const s of [-1, 1]) { H.box(gms, 'ladrilloSuelo', Mc, s * 2.1, 0.15, 0, 0.3, 0.35, 4.6); H.box(gms, 'ladrilloSuelo', Mc, 0, 0.15, s * 2.3, 4.5, 0.35, 0.3); }
  H.box(gms, 'agua', Mc, 0, 0.12, 0, 3.9, 0.02, 4.3);
  gms.geo('piedra', H.lathe([[0, 0], [0.22, 0], [0.18, 0.5], [0.12, 0.6], [0, 0.62]], 12), Mc);
  const shell = new THREE.LatheGeometry([[0, 0], [0.3, 0.02], [0.6, 0.12], [0.72, 0.28], [0.66, 0.3], [0.55, 0.18], [0, 0.12]].map(p => new THREE.Vector2(p[0], p[1])), 24);
  const sp = shell.attributes.position;
  for (let i = 0; i < sp.count; i++) { const x = sp.getX(i), z = sp.getZ(i), a = Math.atan2(z, x), r = Math.hypot(x, z), k = 1 + 0.07 * Math.cos(a * 12) * Math.min(1, r / 0.6); sp.setXYZ(i, x * k, sp.getY(i) + 0.03 * Math.cos(a * 12) * r, z * k); }
  shell.computeVertexNormals();
  gms.geo('piedra', shell, H.mul(Mc, H.tr(0, 0.58, 0)));
  gms.geo('chorro', new THREE.CylinderGeometry(0.02, 0.05, 0.5, 6).translate(0, 0.25, 0), H.mul(Mc, H.tr(0, 0.62, 0)));
}

// ═════════════════════════ 5. CEMENTERIO MUNICIPAL ═════════════════════════
// Memoria de exhumación (Junta de Andalucía, «Memoria_Preliminar_Palomares_del_Rio.pdf»): al S del pueblo,
// en la carretera hacia Coria, recinto original con esquinas UTM29 N(760908, 4134405) O(760900, 4134390)
// E(760933, 4134395) S(760925, 4134378) → local (200–234, 344–372), luego ampliado. Ortofoto: bloques de
// nichos (Catastro 1046402QB5393N, LiDAR 2–3 m), ampliación tapiada al N con paseo perimetral y fila de
// cipreses junto a la tapia E. La portada no se ha podido documentar: no se modela.
function buildCementerio(H, far, near, town, gh, mats, hide) {
  const b = town.buildings.find(q => q.id === '1046402QB5393N');
  // tapias encaladas del recinto antiguo y de la ampliación
  const old = [[210.7, 327.9], [240.0, 335.7], [222.9, 383.6], [193.6, 360.7]];
  const ext = [[225.7, 278.6], [262.0, 296.4], [245.0, 335.0], [211.4, 322.0]];
  const inRing = (x, z, R) => { let c = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) if ((R[i][1] > z) !== (R[j][1] > z) && x < (R[j][0] - R[i][0]) * (z - R[i][1]) / (R[j][1] - R[i][1]) + R[i][0]) c = !c; return c; };
  mats.nichos = new THREE.MeshStandardMaterial({ map: nichosTex(), roughness: 0.4 });
  if (b) for (const pa of b.parts) {
    if (!(pa.f > 0) || pa.p.length < 3) continue;
    const r = H.flatBlock(far, pa.p, gh, 2.75, { rel: true, wall: 'cal', parapet: 0.2, coping: 'teja', roof: 'azotea' });
    if (!r) continue;
    let g = 0; for (const q of r) g += gh(...q); g /= r.length;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], c = r[(i + 1) % r.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 2.4) continue;
      const n = H.outN(r, i);
      // los nichos dan al interior del recinto; la cara que mira afuera (a la calle: foto w6/sv/a_5, C. Velázquez) es tapia encalada lisa
      const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
      if (![1.2, 3, 6].some(o => inRing(mx + n[0] * o, mz + n[1] * o, old) || inRing(mx + n[0] * o, mz + n[1] * o, ext))) continue;
      const o = 0.03, y0 = g + 0.3, y1 = g + 2.4, k = Math.floor(L / 0.85) * 0.85, s0 = (L - k) / 2;
      const dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L;
      const A = [a[0] + dx * s0 + n[0] * o, y0, a[1] + dz * s0 + n[1] * o], B = [a[0] + dx * (s0 + k) + n[0] * o, y0, a[1] + dz * (s0 + k) + n[1] * o];
      far.quad('nichos', A, B, [B[0], y1, B[2]], [A[0], y1, A[2]], [[0, 0], [k / 3.4, 0], [k / 3.4, 1], [0, 1]], [n[0], 0, n[1]]);
      // tejaroz corrido sobre los nichos
      far.quad('teja', [A[0] + n[0] * 0.4, y1 + 0.22, A[2] + n[1] * 0.4], [B[0] + n[0] * 0.4, y1 + 0.22, B[2] + n[1] * 0.4], [B[0] - n[0] * 0.05, y1 + 0.42, B[2] - n[1] * 0.05], [A[0] - n[0] * 0.05, y1 + 0.42, A[2] - n[1] * 0.05], [[0, 0], [k, 0], [k, 0.6], [0, 0.6]], [0, 1, 0]);
    }
  }
  for (const ring of [old, ext]) for (let i = 0; i < ring.length; i++) {
    if (ring === ext && i === 3) continue;   // lado común con el recinto antiguo
    wallRun(H, far, gh, ring[i], ring[(i + 1) % ring.length], 2.6, 0.3, 'cal', { coping: 'albardilla' });
  }
  // cipreses: los árboles de la fila junto a la tapia E (de (262, 290) a (222, 392))
  const A = [262, 290], B = [222, 392], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const R = mulberry(77);
  const cyp = [];
  for (const t of town.realTrees || []) {
    const [x, z] = t; const s = ((x - A[0]) * (B[0] - A[0]) + (z - A[1]) * (B[1] - A[1])) / L;
    if (s < 0 || s > L) continue;
    const d = Math.abs((x - A[0]) * (B[1] - A[1]) - (z - A[1]) * (B[0] - A[0])) / L;
    if (d < 7) cyp.push([x, z]);
  }
  for (const [x, z] of cyp) {
    hide.push([x, z, 1.6]);
    const h = 7 + R() * 3, w = 0.9 + R() * 0.3;
    const prof = [[0, -0.2], [w * 0.75, 0.3], [w, h * 0.25], [w * 0.92, h * 0.5], [w * 0.65, h * 0.75], [w * 0.3, h * 0.93], [0, h]];
    const g = H.lathe(prof, 9), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const X = p.getX(i), Y = p.getY(i), Zz = p.getZ(i), a = Math.atan2(Zz, X), k = 1 + 0.13 * Math.sin(a * 3 + Y * 1.7 + x) + 0.08 * Math.sin(Y * 4.1 + z); p.setXYZ(i, X * k, Y, Zz * k); }
    g.computeVertexNormals();
    H.troncos.push([x,z,.3]);
    far.geo('cipres', g, tr0(x, gh(x, z), z));
    far.geo('corteza', new THREE.CylinderGeometry(0.12, 0.16, 0.8, 6).translate(0, 0.2, 0), tr0(x, gh(x, z), z));
  }
}

// ═════════════════════════ 6. ESTACIÓN DE SERVICIO BP (Avda. del Aljarafe / Ctra. de Almensilla) ═════════════════════════
// OSM: fuel «BP» (way 1260581014), tienda «Aurolan fuel S.L.» (1260581016), lavaderos (923665612, 1260581015).
// Ortofoto: marquesina de 22 × 16 m en x −1180…−1158, z 302…318 (LiDAR 6 m); tienda alargada al O (LiDAR
// 4–5 m); dos lavaderos con cubierta de chapa en arco al E. Colores genéricos verde/amarillo, sin logotipo.
function buildBP(H, far, near, gh, mats) {
  const cx = -1168.6, cz = 310.5, y = gh(cx, cz);
  const F = frameAt(cx, cz, 0), M = fm(F, 0, y, 0);
  const W = 21.5, D = 15.5, top = 6.0, fas = 1.0;
  // marquesina: losa, frente blanco con banda verde y filete amarillo, plafón con luminarias
  H.box(far, 'pintura', M, 0, top - fas / 2, -D / 2, W, fas, 0.12, P.blanco);
  H.box(far, 'pintura', M, 0, top - fas / 2, D / 2, W, fas, 0.12, P.blanco);
  for (const s of [-1, 1]) H.box(far, 'pintura', M, s * W / 2, top - fas / 2, 0, 0.12, fas, D, P.blanco);
  for (const [w, d] of [[W + 0.02, 0.14], [0.14, D + 0.02]]) for (const s of [-1, 1]) {
    const px = d === 0.14 ? 0 : s * W / 2, pz = d === 0.14 ? s * D / 2 : 0;
    H.box(far, 'pintura', M, px, top - fas + 0.2, pz, w, 0.36, d, P.verdeBP);
    H.box(far, 'pintura', M, px, top - fas + 0.43, pz, w, 0.08, d, P.amarillo);
  }
  H.box(far, 'pintura', M, 0, top - 0.12, 0, W, 0.24, D, C(0x9a6e60));
  H.box(far, 'pintura', M, 0, top - fas + 0.05, 0, W - 0.2, 0.06, D - 0.2, C(0xe9ecee));
  for (let i = -3; i <= 3; i++) for (const s of [-1, 1]) H.box(far, 'farol', M, i * 2.9, top - fas + 0.01, s * 3.5, 1.2, 0.03, 0.6);
  // islas de surtidores (circulación N–S), columnas y surtidores
  const pump = (Mi, zz) => {
    H.box(near.ms, 'pintura', Mi, 0, 0.95, zz, 0.62, 1.7, 0.95, P.blanco);
    H.box(near.ms, 'pintura', Mi, 0, 1.75, zz, 0.64, 0.25, 0.97, P.verdeBP);
    H.box(near.ms, 'pintura', Mi, 0, 0.18, zz, 0.66, 0.18, 0.99, P.amarillo);
    for (const s of [-1, 1]) { H.box(near.ms, 'vidrio', Mi, s * 0.32, 1.3, zz, 0.02, 0.3, 0.45); H.box(near.ms, 'hierro', Mi, s * 0.36, 0.9, zz + 0.25, 0.08, 0.35, 0.1); H.box(near.ms, 'hierro', Mi, s * 0.36, 0.9, zz - 0.25, 0.08, 0.35, 0.1); }
  };
  for (const u of [-6.5, 0, 6.5]) {
    const Mi = fm(F, u, gh(...F.w(u, 0)), 0);
    H.box(far, 'hormigon', Mi, 0, 0.1, 0, 1.3, 0.2, 7.0);
    for (const s of [-1, 1]) H.box(far, 'pintura', Mi, 0, 0.35, s * 3.6, 1.3, 0.5, 0.25, P.amarillo);
    H.box(far, 'pintura', Mi, 0, (top - fas) / 2, 0, 0.4, top - fas, 0.4, C(0xd8dcde));
    H.box(far, 'pintura', Mi, 0, 1.0, 0, 0.42, 0.6, 0.42, P.verdeBP);
    pump(Mi, -1.9); pump(Mi, 1.9);
    segRect(F, u, 0, 0.7, 3.65);   // isla con surtidores y columna: lo único sólido bajo la marquesina
  }
  // tienda: caja blanca con frente acristalado hacia la marquesina y banda verde
  const Mt = fm(F, -15.2, gh(-1183.8, 309.5), -0.5);
  H.box(far, 'cal', Mt, 0, 1.85, 0, 7.4, 4.7, 16.2);
  segRect(F, -15.2, -0.5, 3.75, 8.15);
  H.box(far, 'pintura', Mt, 0, 4.0, 0, 7.6, 0.55, 16.4, P.verdeBP);
  H.box(far, 'pintura', Mt, 0, 4.33, 0, 7.6, 0.1, 16.4, P.amarillo);
  H.box(far, 'vidrio', Mt, 3.72, 1.45, 1.5, 0.05, 2.5, 9.5);
  for (let i = 0; i < 6; i++) H.box(far, 'hierro', Mt, 3.76, 1.45, -3.25 + i * 1.9, 0.05, 2.5, 0.06);
  H.box(far, 'grisOsc', Mt, 3.76, 2.85, 1.5, 0.06, 0.12, 9.7);
  // lavaderos: cubiertas de chapa grecada en arco sobre pilares, con mamparas entre boxes
  const lav = (pts, h, closed) => {
    const [A, B, Cc] = pts, lu = Math.hypot(Cc[0] - B[0], Cc[1] - B[1]), lv = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const ang = Math.atan2(Cc[1] - B[1], Cc[0] - B[0]), mx = (A[0] + Cc[0]) / 2, mz = (A[1] + Cc[1]) / 2, F2 = frameAt(mx, mz, ang), yy = gh(mx, mz), M2 = fm(F2, 0, yy, 0);
    const roof = new THREE.CylinderGeometry(lv / 2 + 0.3, lv / 2 + 0.3, lu + 0.4, 24, 1, true, 0, Math.PI);
    const uv = roof.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.PI * (lv / 2), uv.getY(i) * (lu + 0.4));
    far.geo('grecada', roof, H.mul(M2, H.tr(0, h - 0.6, 0), H.rotZ(Math.PI / 2), new THREE.Matrix4().makeScale(0.35, 1, 1)));
    const nb = Math.max(2, Math.round(lu / 4));
    for (let i = 0; i <= nb; i++) {
      const u = -lu / 2 + i * lu / nb;
      for (const s of [-1, 1]) { H.box(far, 'pintura', M2, u, (h - 0.6) / 2, s * lv / 2, 0.16, h - 0.6, 0.16, P.gris); if (!closed) segRect(F2, u, s * lv / 2, 0.1, 0.1); }
      if (i > 0 && i < nb || closed) H.box(far, 'pintura', M2, u, 1.1, 0, 0.06, 2.2, lv - 0.4, closed ? P.verdeBP : C(0xdfe3e6));
    }
    if (closed) {
      for (const s of [-1, 1]) { H.box(far, 'pintura', M2, 0, 1.4, s * lv / 2, lu, 2.8, 0.08, P.blanco); SEGS.push([...F2.w(-lu / 2, s * lv / 2), ...F2.w(lu / 2, s * lv / 2)]); }
      H.box(far, 'pintura', M2, 0, 2.5, 0, 0.3, 0.3, lv - 0.6, P.azul);   // pórtico de rodillos
      for (const s of [-1, 1]) far.geo('pintura', new THREE.CylinderGeometry(0.35, 0.35, 2.1, 10).translate(0, 1.2, 0), H.mul(M2, H.tr(0.4, 0, s * (lv / 2 - 0.9))), P.azul);
    }
  };
  lav([[-1136.1, 288.7], [-1134.0, 294.0], [-1145.3, 298.3]], 4.4, false);
  lav([[-1127.6, 304.5], [-1128.7, 299.8], [-1138.1, 302.0]], 4.2, true);
}

// ═════════════════════════ 7. SKATEPARK PALOMARES ═════════════════════════
// OSM way 1365539760 (leisure=pitch, sport=skateboard). Ortofoto: explanada de hormigón con una caja
// central y módulos pequeños; la disposición de los módulos es aproximada.
function buildSkate(H, far, near, town, gh) {
  const a = (town.areas || []).find(q => q.k === 'pitch' && /skate/i.test(q.n || ''));
  if (!a) return;
  const F = H.frameOf([a.p]), um = (F.u0 + F.u1) / 2, vm = (F.v0 + F.v1) / 2, L = F.u1 - F.u0;
  const [cx, cz] = F.w(um, vm), y = gh(cx, cz);
  const ms = near(cx, cz, 260);
  const M = fm(F, um, y, vm);
  // losa de hormigón ligeramente elevada
  H.box(far, 'hormigon', M, 0, -0.25, 0, L - 0.4, 0.74, F.v1 - F.v0 - 0.4);
  // caja central con rampas (funbox) y bordillo de grind
  const wedge = (Mw, w, l, h) => {
    const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(l, h); s.lineTo(l, 0); s.lineTo(0, 0);
    ms.geo('hormigon', new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false }), H.mul(Mw, H.tr(0, 0, -w / 2)));
  };
  H.box(ms, 'hormigon', M, 0, 0.3, 0, 4, 0.6, 3);
  wedge(H.mul(M, H.tr(-4.4, 0, 0)), 3, 2.4, 0.6); wedge(H.mul(M, H.tr(4.4, 0, 0), H.rotY(Math.PI)), 3, 2.4, 0.6);
  H.box(ms, 'acero', M, 0, 0.61, 1.5, 4, 0.04, 0.06);
  H.box(ms, 'hormigon', M, 0, 0.22, 3.4, 4.5, 0.44, 0.6); H.box(ms, 'acero', M, 0, 0.45, 3.1, 4.5, 0.04, 0.04);
  // barandilla de grind
  for (const s of [-1, 1]) H.box(ms, 'acero', M, s * 2.2, 0.2, -3.8, 0.06, 0.4, 0.06);
  H.box(ms, 'acero', M, 0, 0.4, -3.8, 4.8, 0.06, 0.06);
  // quarters en los fondos (perfil curvo r = 1.8 m) con plataforma y barandilla
  for (const s of [-1, 1]) {
    const Mq = H.mul(M, H.tr(s * (L / 2 - 2.6), 0, 0), H.rotY(s > 0 ? 0 : Math.PI));
    const q = new THREE.Shape(), r = 1.8, h = 1.3;
    q.moveTo(-1.4, 0);
    for (let i = 0; i <= 10; i++) { const t = i / 10 * Math.acos(1 - h / r); q.lineTo(-1.4 + r * Math.sin(t), r - r * Math.cos(t)); }
    q.lineTo(1.6, h); q.lineTo(1.6, 0); q.lineTo(-1.4, 0);
    const wq = 6;
    ms.geo('hormigon', new THREE.ExtrudeGeometry(q, { depth: wq, bevelEnabled: false, curveSegments: 10 }), H.mul(Mq, H.tr(0, 0, -wq / 2)));
    ms.geo('acero', new THREE.CylinderGeometry(0.04, 0.04, wq, 8).rotateX(Math.PI / 2), H.mul(Mq, H.tr(-1.4 + r * Math.sin(Math.acos(1 - h / r)), h, 0)));
    for (const z of [-wq / 2, 0, wq / 2]) H.box(ms, 'acero', Mq, 1.55, h + 0.5, z, 0.05, 1.0, 0.05);
    H.box(ms, 'acero', Mq, 1.55, h + 1.0, 0, 0.05, 0.05, wq);
  }
}

// ═════════════════════════ 8. PARQUES INFANTILES ═════════════════════════
// Juegos genéricos para los parques de OSM sin inventario fotográfico.
function playKit(H, ms, gh, x, z, ang, small, painted, sand) {
  const F = frameAt(x, z, ang), y = gh(x, z);
  const M = fm(F, 0, y, 0);
  // suelo de caucho
  if (!painted && !sand) H.box(ms, 'caucho', M, 0, 0.0, 0, small ? 7 : 11, 0.06, small ? 6 : 7);
  // tobogán con torre y tejadillo
  const place = (u,v) => fm(F,u,gh(...F.w(u,v)),v);
  const tower = small ? 1.5 : painted ? -3.94 : 2.5, Mt = place(tower, 0);
  for (const s of [-1,1]) {
    support(F,tower-.6,s*.6,tower+.6,s*.6,2.5);
    support(F,tower+s*.6,-.6,tower+s*.6,.6,2.5);
  }
  support(F,tower+.6,0,tower+2.9,0,1.1);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) H.box(ms, 'pintura', Mt, sx * 0.6, 1.25, sz * 0.6, 0.1, 2.5, 0.1, P.azul);
  H.box(ms, 'pintura', Mt, 0, 1.2, 0, 1.3, 0.08, 1.3, P.amarillo);
  for (const sz of [-1, 1]) H.box(ms, 'pintura', Mt, 0, 1.6, sz * 0.62, 1.2, 0.7, 0.04, P.verde);
  ms.geo('pintura', H.pyramidGeo(4, 1.0, 0.7, Math.PI / 4), H.mul(Mt, H.tr(0, 2.5, 0)), P.rojo);
  // Tobogán con dos laterales, salida horizontal y peldaños apoyados en la escalera.
  const ramp = H.mul(Mt,H.tr(1.76,.736,0),H.rotZ(-.405));
  H.box(ms,'pintura',ramp,0,0,0,2.52,.07,.61,P.amarillo);
  for (const s of [-1,1]) H.box(ms,'pintura',ramp,0,.09,s*.31,2.52,.19,.05,P.rojo);
  H.box(ms,'pintura',Mt,3.19,.24,0,.6,.07,.62,P.amarillo);
  for (let i = 1; i <= 5; i++) H.box(ms, 'pintura', Mt, -1.3 + .113*i, i*.2, 0, .15,.05,.6,P.gris);
  for (const s of [-1, 1]) H.beam(ms, 'pintura', new THREE.Vector3(-1.3, 0, s * 0.3).applyMatrix4(Mt).toArray(), new THREE.Vector3(-0.62, 1.2, s * 0.3).applyMatrix4(Mt).toArray(), 0.06, 0.06);
  // columpio de dos asientos
  const swing = small ? -1.6 : painted ? 1.65 : -2.6;
  const swingZ = painted ? -4.06 : 0, Ms = place(swing, swingZ);
  for (const s of [-1,1]) support(F,swing+s*1.55,swingZ-.9,swing+s*1.55,swingZ+.9,2.3);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) H.beam(ms, 'pintura', new THREE.Vector3(sx * 1.6, 0, sz * 0.9).applyMatrix4(Ms).toArray(), new THREE.Vector3(sx * 1.5, 2.3, 0).applyMatrix4(Ms).toArray(), 0.1, 0.1);
  H.box(ms, 'pintura', Ms, 0, 2.3, 0, 3.3, 0.1, 0.1, P.rojo);
  for (const sx of [-0.7, 0.7]) {
    for (const d of [-0.2, 0.2]) H.box(ms, 'hierro', Ms, sx + d, 1.375, 0, 0.024, 1.85, 0.024);
    H.box(ms, 'caucho', Ms, sx, 0.45, 0, 0.45, 0.05, 0.2);
  }
  // balancín de muelle
  if (!small) {
    const Mr = painted ? place(3.7,3.8) : place(0, 2.6);
    ms.geo('acero', new THREE.CylinderGeometry(0.12, 0.12, 0.45, 8).translate(0, 0.22, 0), Mr);
    H.box(ms, 'pintura', Mr, 0, 0.6, 0, 0.9, 0.35, 0.25, P.verde);
    H.box(ms, 'pintura', Mr, 0.35, 0.85, 0, 0.2, 0.35, 0.2, P.verde);
    H.box(ms, 'pintura', Mr, 0.2, 1.0, 0, 0.05, 0.05, 0.4, P.amarillo);
  }
}
function buildPlaygrounds(H, far, near, town, gh) {
  const spots = [];
  for (const a of town.areas || []) {
    if (a.k !== 'playground') continue;
    const c = a.p.reduce((s, q) => [s[0] + q[0] / a.p.length, s[1] + q[1] / a.p.length], [0, 0]);
    const {x,z,ang} = JUEGOS_MORERAS;
    if (Math.hypot(c[0]-x,c[1]-z)<10) { spots.push([x,z,Math.PI+ang,false,true]); continue; }
    if (a.parcel === GINES) {
      const ms=near(-377,688,200); ms.cast=true;
      buildGines(H,ms,H.surfaceHeight || gh,{frameAt,fm,support});
      continue;
    }
    const F = H.frameOf([a.p]);
    spots.push([c[0], c[1], Math.atan2(F.e1[1], F.e1[0]), Math.min(F.u1 - F.u0, F.v1 - F.v0) < 15]);
  }
  const cab = (town.pois || []).find(p => p.k === 'playground' && /caballo/i.test(p.n || ''));
  // En la ortofoto de El Caballo se distingue albero continuo, sin losa roja.
  if (cab) spots.push([cab.p[0], cab.p[1], 0, false, false, true]);
  for (const [x,z,ang,small,painted,sand] of spots) {
    const ms = near(x,z,200);
    ms.cast = true;
    playKit(H,ms,H.surfaceHeight || gh,x,z,ang,small,painted,sand);
  }
}

// ═════════════════════════ 9. LÍNEAS DE ALTA TENSIÓN Y SUBESTACIONES ═════════════════════════
// OSM power=line/tower: «Laminillas – Palomares del Río» y «Aljarafe – Laminillas» (66 kV), «Isla Mayor –
// Palomares», «Alcalá de Guadaíra – Palomares», líneas de 15 kV; subestaciones «Laminillas» (interior, OSM
// way 667649763) y «de Palomares del Río» (intemperie, 828935509). LiDAR de vegetación: 16–22 m en los
// apoyos junto a las subestaciones → torres de celosía de ~24 m (66 kV) y ~14 m (15 kV).
function towerGeo(H, kind) {
  return bakeGeo(H, t => {
    const k = 'k';
    const lv = kind === 'M' ? [0, 2.5, 5, 7.5, 9.5, 11, 12.5, 14] : [0, 3.2, 6.4, 9.6, 12.4, 15, 17, 19.5, 22, 24.5];
    const hw = kind === 'M' ? y => y < 9.5 ? 1.3 - (1.3 - 0.45) * y / 9.5 : 0.45 : y => y < 17 ? 2.5 - (2.5 - 0.75) * y / 17 : 0.75 - 0.1 * (y - 17) / 7.5;
    const corner = (y, sx, sz) => [sx * hw(y), y, sz * hw(y)];
    const th = kind === 'M' ? 0.08 : 0.13, tb = kind === 'M' ? 0.04 : 0.06;
    for (let i = 0; i + 1 < lv.length; i++) {
      const y0 = lv[i], y1 = lv[i + 1];
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) H.beam(t, k, corner(y0, sx, sz), corner(y1, sx, sz), th, th);
      for (const [a, b] of [[[1, 1], [1, -1]], [[1, -1], [-1, -1]], [[-1, -1], [-1, 1]], [[-1, 1], [1, 1]]]) {
        H.beam(t, k, corner(y1, ...a), corner(y1, ...b), tb, tb);
        H.beam(t, k, corner(y0, ...a), corner(y1, ...b), tb * 0.8, tb * 0.8);
        H.beam(t, k, corner(y0, ...b), corner(y1, ...a), tb * 0.8, tb * 0.8);
      }
    }
    const top = lv[lv.length - 1];
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) H.beam(t, k, corner(top, sx, sz), [0, top + (kind === 'M' ? 0.8 : 1.6), 0], tb, tb);
    // crucetas (x local = transversal a la línea)
    for (const [y, L, sides] of towerArms(kind)) for (const s of sides) {
      const r = hw(y);
      for (const sz of [-1, 1]) {
        H.beam(t, k, [s * r, y, sz * r], [s * L, y, 0], tb, tb);
        H.beam(t, k, [s * r, y - (kind === 'M' ? 0.6 : 1.2), sz * r], [s * L, y, 0], tb * 0.8, tb * 0.8);
      }
      // cadena de aisladores
      H.beam(t, k, [s * L, y, 0], [s * L, y - (kind === 'M' ? 0.5 : 1.1), 0], 0.12, 0.12);
    }
  });
}
// [altura, vuelo, lados] de las crucetas
function towerArms(kind) {
  if (kind === 'M') return [[9.5, 1.5, [-1, 1]], [11, 1.6, [-1, 1]], [12.5, 1.5, [-1, 1]]];
  if (kind === 'S') return [[17, 2.8, [-1]], [19.5, 3.2, [1]], [22, 2.8, [-1]]];
  return [[17, 2.8, [-1, 1]], [19.5, 3.4, [-1, 1]], [22, 2.8, [-1, 1]]];
}
function buildPower(H, far, near, town, gh, lines, hide) {
  const IN = (town.meta?.half ?? 1200) - 2, inb = p => Math.abs(p[0]) <= IN && Math.abs(p[1]) <= IN;
  // torres: posición → {dirs, kind}
  const towers = new Map(), key = p => p[0].toFixed(1) + ',' + p[1].toFixed(1);
  for (const [kv, cab, pts] of POWER) for (let i = 0; i < pts.length; i++) {
    if (!pts[i][2]) continue;
    const k = key(pts[i]); let T = towers.get(k);
    if (!T) towers.set(k, T = { p: pts[i], dirs: [], kv, cab });
    T.kv = Math.max(T.kv, kv); T.cab = Math.max(T.cab, cab);
    for (const j of [i - 1, i + 1]) if (pts[j]) { const dx = pts[j][0] - pts[i][0], dz = pts[j][1] - pts[i][1], l = Math.hypot(dx, dz); if (l > 1) T.dirs.push([dx / l, dz / l]); }
  }
  const geos = {};
  for (const T of towers.values()) {
    T.kind = T.kv < 30 ? 'M' : T.cab > 3 ? 'D' : 'S';
    // dirección de la línea: media de las direcciones (invirtiendo las opuestas)
    let ax = 0, az = 0; const d0 = T.dirs[0] || [1, 0];
    for (const d of T.dirs) { const s = d[0] * d0[0] + d[1] * d0[1] >= 0 ? 1 : -1; ax += d[0] * s; az += d[1] * s; }
    const l = Math.hypot(ax, az) || 1; T.along = [ax / l, az / l]; T.perp = [T.along[1], -T.along[0]];
    T.y = gh(T.p[0], T.p[1]);
    if (!inb(T.p)) continue;
    const g = geos[T.kind] || (geos[T.kind] = towerGeo(H, T.kind));
    const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(T.perp[0], 0, T.perp[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(T.along[0], 0, T.along[1])).setPosition(T.p[0], T.y - 0.3, T.p[1]);
    far.geo('acero', g, M);
    hide.push([T.p[0], T.p[1], 4]);   // el LiDAR de vegetación «ve» la torre como un árbol
    // zapatas
    const hw = T.kind === 'M' ? 1.3 : 2.5;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) H.box(far, 'hormigon', M, sx * hw, 0.15, sz * hw, 0.7, 0.6, 0.7);
  }
  // puntos de amarre de los conductores
  const attach = (T, circuit, cab) => {
    const arms = towerArms(T.kind), out = [];
    for (const [y, L, sides] of arms) for (const s of sides) out.push([s, y - (T.kind === 'M' ? 0.5 : 1.1), L]);
    let sel = out;
    if (T.kind !== 'S' && cab <= 3) sel = out.filter(q => q[0] === (circuit ? 1 : -1));
    return sel.map(([s, y, L]) => [T.p[0] + T.perp[0] * s * L, T.y + y, T.p[1] + T.perp[1] * s * L]);
  };
  const wire = (A, B, sagMax) => {
    const L = Math.hypot(B[0] - A[0], B[2] - A[2]);
    let sag = Math.min(sagMax, L * L * 6.5e-5, L * 0.025);
    // respeta un gálibo mínimo de 7 m sobre el terreno
    for (let i = 1; i < 12; i++) { const t = i / 12, x = A[0] + (B[0] - A[0]) * t, z = A[2] + (B[2] - A[2]) * t, yl = A[1] + (B[1] - A[1]) * t, gy = gh(x, z); sag = Math.min(sag, Math.max(0.2, (yl - gy - 7) / (4 * t * (1 - t)))); }
    const n = Math.max(4, Math.min(24, Math.round(L / 15)));
    for (let i = 0; i < n; i++) {
      const P = t => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t - sag * 4 * t * (1 - t), A[2] + (B[2] - A[2]) * t];
      lines.push(...P(i / n), ...P((i + 1) / n));
    }
  };
  // recorta el vano al borde del mapa
  const clip = (a, b) => {
    let t = 1;
    for (const ax of [0, 1]) { const d = b[ax] - a[ax]; if (Math.abs(b[ax]) > IN && Math.abs(d) > 1e-6) t = Math.min(t, ((Math.sign(b[ax]) * IN) - a[ax]) / d); }
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  let circuitUse = new Map();
  for (const [kv, cab, pts] of POWER) {
    for (let i = 0; i + 1 < pts.length; i++) {
      let a = pts[i], b = pts[i + 1];
      if (!inb(a) && !inb(b)) continue;
      let flip = false; if (!inb(a)) { [a, b] = [b, a]; flip = true; }
      const Ta = a[2] ? towers.get(key(a)) : null, Tb = b[2] ? towers.get(key(b)) : null;
      if (!inb(b) && !Ta) continue;
      // circuito: en torres dobles compartidas por dos líneas de 3 cables, cada línea a un lado
      const cu = Ta ? (circuitUse.get(Ta) || new Map()) : null;
      let circuit = 0;
      if (Ta && cab <= 3 && Ta.kind === 'D') { const kk = pts.map(key).join('|'); if (!cu.has(kk)) cu.set(kk, cu.size % 2); circuit = cu.get(kk); circuitUse.set(Ta, cu); }
      const pa = Ta ? attach(Ta, circuit, cab) : null;
      let pb;
      if (!inb(b)) {
        const e = clip(a, b), dx = e[0] - a[0], dz = e[1] - a[1];
        pb = pa.map(q => [q[0] + dx, q[1] - Ta.y + gh(...e) - 1.5, q[2] + dz]);
      } else if (Tb) pb = attach(Tb, circuit, cab);
      else {
        // pórtico de la subestación: 3 fases separadas 1.6 m a 9.5 m de altura
        const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, px = -dz / l, pz = dx / l, yb = gh(b[0], b[1]) + 9.5;
        pb = [-1.6, 0, 1.6].map(s => [b[0] + px * s, yb, b[1] + pz * s]);
      }
      let pa2 = pa;
      if (!pa2) {
        const dx = a[0] - b[0], dz = a[1] - b[1], l = Math.hypot(dx, dz) || 1, px = -dz / l, pz = dx / l, ya = gh(a[0], a[1]) + 9.5;
        pa2 = [-1.6, 0, 1.6].map(s => [a[0] + px * s, ya, a[1] + pz * s]);
      }
      // empareja conductores por posición transversal
      const n = Math.min(pa2.length, pb.length);
      const sortT = (arr, o) => arr.slice().sort((p, q) => ((p[0] - o[0]) * -(b[1] - a[1]) + (p[2] - o[1]) * (b[0] - a[0])) - ((q[0] - o[0]) * -(b[1] - a[1]) + (q[2] - o[1]) * (b[0] - a[0])) || p[1] - q[1]);
      const A2 = sortT(pa2, a).slice(0, n), B2 = sortT(pb, b).slice(0, n);
      for (let k = 0; k < n; k++) wire(A2[k], B2[k], 14);
      // cable de tierra entre cumbres de torres
      if (Ta && (Tb || !inb(b))) {
        const topA = [a[0], Ta.y + (Ta.kind === 'M' ? 14.8 : 26.1), a[1]];
        const topB = Tb ? [b[0], Tb.y + (Tb.kind === 'M' ? 14.8 : 26.1), b[1]] : (() => { const e = clip(a, b); return [e[0], gh(...e) + 24.5, e[1]]; })();
        if (Ta.kind !== 'M') wire(topA, topB, 14);
      }
    }
  }
  return towers;
}
// subestación de Palomares del Río (intemperie, SE del término)
function buildSubPalomares(H, far, near, gh, lines) {
  const ms = far;
  fenceRing(ms, H, gh, SUB_PAL_FENCE, 2.4, { postCol: C(0x8a9096) });
  // soportes de embarrado y conductores a 6.5 m
  const seen = new Set();
  for (const bar of BUSBARS) {
    for (let i = 0; i < bar.length; i++) {
      const [x, z] = bar[i], k = x.toFixed(0) + ',' + z.toFixed(0);
      if (!seen.has(k)) {
        seen.add(k);
        const y = gh(x, z);
        H.box(ms, 'acero', tr0(x, y, z), 0, 3.0, 0, 0.35, 6.0, 0.35);
        H.box(ms, 'acero', tr0(x, y, z), 0, 6.1, 0, 2.6, 0.25, 0.25);
        for (const s of [-1.1, 0, 1.1]) ms.geo('ceramica', new THREE.CylinderGeometry(0.09, 0.12, 0.8, 8).translate(0, 6.6, 0), tr0(x + s * 0.7, y, z + s * 0.7));
      }
      if (i + 1 < bar.length) {
        const [x2, z2] = bar[i + 1], y1 = gh(x, z) + 7.0, y2 = gh(x2, z2) + 7.0;
        for (const s of [-0.8, 0, 0.8]) lines.push(x + s * 0.7, y1, z + s * 0.7, x2 + s * 0.7, y2, z2 + s * 0.7);
      }
    }
  }
  // pórticos de entrada de línea (celosía de 10 m)
  for (const [x, z] of [[820.5, 1035.4], [824.5, 1059.3], [825.3, 1064.3], [826.3, 1070.5], [827.3, 1076.9]]) {
    const y = gh(x, z), M = new THREE.Matrix4().makeRotationY(-0.15).setPosition(x, y, z);
    for (const s of [-1, 1]) H.box(ms, 'acero', M, 0, 5, s * 2.6, 0.5, 10, 0.5);
    H.box(ms, 'acero', M, 0, 9.8, 0, 0.5, 0.5, 5.8);
  }
  // transformadores de potencia
  for (const [x, z] of SUB_PAL_TRAFOS) {
    const y = gh(x, z), M = tr0(x, y, z);
    H.box(ms, 'hormigon', M, 0, 0.3, 0, 6, 0.6, 5);
    H.box(ms, 'pintura', M, 0, 2.0, 0, 3.6, 2.8, 2.6, C(0x8f9a8c));
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) H.box(ms, 'pintura', M, -1.5 + i * 0.6, 1.9, s * 1.6, 0.06, 2.2, 0.5, C(0x8a9488));
    ms.geo('pintura', new THREE.CylinderGeometry(0.5, 0.5, 2.6, 12).rotateX(Math.PI / 2).translate(0, 3.9, 0), M, C(0x8f9a8c));
    for (const s of [-1, 0, 1]) ms.geo('ceramica', new THREE.CylinderGeometry(0.1, 0.18, 1.4, 8).translate(0, 4.1, 0), H.mul(M, H.tr(s * 0.9, 0, -0.6)));
  }
}
// subestación Laminillas (interior): nave de 6.5 m y celdas de transformador descubiertas al S (LiDAR 6–7 / 4–5 m)
function buildSubLaminillas(H, far, gh) {
  const ang = Math.atan2(-12.1, 51), F = frameAt(-325.0, -753.0, ang), y = gh(-325, -750);
  const M = fm(F, 0, y, 0);
  H.box(far, 'cal', M, 0, 3.0, 0, 31, 7.0, 13);
  H.box(far, 'azotea', M, 0, 6.55, 0, 30.6, 0.1, 12.6);
  for (const s of [-1, 1]) H.box(far, 'cal', M, 0, 6.8, s * 6.4, 31, 0.5, 0.2);
  for (const s of [-1, 1]) H.box(far, 'cal', M, s * 15.4, 6.8, 0, 0.2, 0.5, 13);
  H.box(far, 'albardilla', M, 0, 7.08, 0, 31.2, 0.06, 13.2);
  H.box(far, 'pintura', M, 0, 0.3, 0, 31.05, 0.9, 13.05, C(0xb7ad98));
  // rejillas de ventilación en la fachada N y puertas metálicas
  for (let i = 0; i < 8; i++) H.box(far, 'lama', M, -12.5 + i * 3.6, 4.4, -6.55, 1.6, 1.2, 0.08);
  for (let i = 0; i < 3; i++) H.box(far, 'grisOsc', M, -8 + i * 8, 1.4, -6.55, 2.2, 2.8, 0.08);
  // celdas de transformador al S: muros de 4.5 m sin cubierta
  const Mb = H.mul(M, H.tr(0, 0, 10.0));
  H.box(far, 'cal', Mb, 0, 2.0, 3.4, 31, 5.0, 0.3);
  for (const u of [-15.4, -5, 5, 15.4]) H.box(far, 'cal', Mb, u, 2.0, 0, 0.3, 5.0, 7);
  for (const u of [-10.2, 0]) {
    H.box(far, 'pintura', Mb, u, 1.6, -0.6, 3.4, 2.6, 2.4, C(0x8f9a8c));
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) H.box(far, 'pintura', Mb, u - 1.2 + i * 0.6, 1.5, -0.6 + s * 1.45, 0.06, 2.0, 0.45, C(0x8a9488));
    for (const s of [-1, 0, 1]) far.geo('ceramica', new THREE.CylinderGeometry(0.09, 0.15, 1.2, 8).translate(0, 3.4, 0), H.mul(Mb, H.tr(u + s * 0.8, 0, -1.2)));
  }
  H.box(far, 'grisOsc', Mb, 10.2, 1.5, 3.56, 4.0, 3.0, 0.06);
  // tapia del recinto
  for (let i = 0; i < SUB_LAM_WALL.length; i++) wallRun(H, far, gh, SUB_LAM_WALL[i], SUB_LAM_WALL[(i + 1) % SUB_LAM_WALL.length], 2.4, 0.25, 'hormigon', { coping: 'albardilla' });
}

// pocas llamadas de dibujo: los materiales lisos se funden en 'pintura' (color por vértice)
const PLAIN = { almagra: 0x8e2a2a, vidrio: 0x1d2024, hierro: 0x1a1a1c, ceramicaB: 0xeae6da, farol: 0xfff8e6, grisOsc: 0x3a3d41, azotea: 0xb9b4aa,
  albardilla: 0xd8d4ca, lama: 0x8c9298, ceramica: 0x5f7a6a, acero: 0xa4aaae, corteza: 0x6f6252, olivo: 0x8d9a6a, cipres: 0x2c4626, boveda: 0xd9caa6,
  ocre: 0xc9b998, loseta: 0xc9bda6, caucho: 0x9a3a2e, seto: 0x3f5f2a, piedra: 0xe6e1d6, chapa: 0x8d9196 };
function consolidate(ms) {
  const dst = ms._g('pintura');
  for (const [k, B] of [...ms.b]) {
    if (!(k in PLAIN) || !B.p.length) continue;
    const c = new THREE.Color(PLAIN[k]);
    for (let i = 0; i < B.c.length; i += 3) { B.c[i] *= c.r; B.c[i + 1] *= c.g; B.c[i + 2] *= c.b; }
    for (const a of ['p', 'n', 'u', 'c']) for (const v of B[a]) dst[a].push(v);
    ms.b.delete(k);
  }
  if (ms.b.has('cespedArt')) { const B = ms.b.get('cespedArt'), D = ms._g('cesped'); for (const a of ['p', 'n', 'u', 'c']) for (const v of B[a]) D[a].push(v); ms.b.delete('cespedArt'); }
}

// ───────────────────────── API ─────────────────────────
export function buildAfueras(town, gh, H) {
  const far = new H.Mesher(), nears = [], lines = [], hide = [], mats = {};
  SEGS.length = 0;
  const near = (x, z, r = 220) => { const ms = new H.Mesher(); nears.push({ ms, x, z, r }); return ms; };
  const safe = (name, fn) => { try { fn(); } catch (e) { console.warn('landmarks-afueras:', name, e); } };
  safe('rotonda del molino', () => buildRotonda(H, far, near, gh, mats, town, hide));
  safe('CEIP Vicente Aleixandre', () => buildAleixandre(H, far, near(40, -230, 260), gh, mats));
  safe('pistas deportivas', () => buildPitches(H, far, near, town, gh));
  if(town.areas.some(a=>a.padel))safe('pádel de Umbrete', ()=>
    buildPadel(H,far,near,H.surfaceHeight || gh,mats,{frameAt,fm,support,segRect,mallaTex}));
  safe('Baños Árabes', () => buildBanos(H, far, near, gh, mats));
  safe('cementerio', () => buildCementerio(H, far, near, town, gh, mats, hide));
  safe('gasolinera BP', () => { const n = near(-1160, 305, 240); buildBP(H, far, { ms: n }, gh, mats); });
  safe('skatepark', () => buildSkate(H, far, near, town, gh));
  safe('parques infantiles', () => buildPlaygrounds(H, far, near, town, gh));
  safe('líneas eléctricas', () => buildPower(H, far, near, town, gh, lines, hide));
  safe('subestación Palomares', () => buildSubPalomares(H, far, near, gh, lines));
  // los «árboles» que el LiDAR de vegetación detecta dentro de las subestaciones son aparamenta
  for (const t of town.realTrees || []) if (pip(t[0], t[1], SUB_PAL_FENCE) || pip(t[0], t[1], SUB_LAM_WALL)) hide.push([t[0], t[1], 1.5]);
  safe('subestación Laminillas', () => buildSubLaminillas(H, far, gh));
  // segunda tanda (landmarks-afueras2.js): colegios, polideportivo, supermercados, haciendas, rotondas…
  const ids2 = [];
  safe('afueras2', () => ids2.push(...buildAfueras2(H, far, near, town, gh, mats, hide)));
  // tercera tanda (landmarks-afueras3.js): rotondas con su ornato, glorietas, medianas, parques, gasolineras de carretera
  safe('afueras3', () => ids2.push(...buildAfueras3(H, far, near, town, gh, mats, hide)));

  consolidate(far); for (const n of nears) consolidate(n.ms);
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, ...o });
  const conc = concreteTex(), concB = conc.clone(); concB.colorSpace = THREE.NoColorSpace; concB.needsUpdate = true;
  const grecT = tex(64, 64, (g, w, h) => { for (let x = 0; x < w; x++) { const v = 150 + 90 * Math.sin(x / w * Math.PI * 2 * 4) | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, h); } }, 1 / 0.8, 1, false);
  Object.assign(mats, {
    acero: std(0xa4aaae, { roughness: 0.5, metalness: 0.55 }),
    cesped: std(0xffffff, { map: grassTex(), roughness: 1 }),
    hormigon: std(0xffffff, { map: conc, bumpMap: concB, bumpScale: 1.2, roughness: 0.95 }),
    sillar: std(0xffffff, { map: sillarTex(), roughness: 0.95 }),
    loseta: std(0xc9bda6, { map: conc, roughness: 0.9 }),
    boveda: std(0xd9caa6, { roughness: 1, flatShading: false }),
    ladrilloSuelo: std(0xffffff, { map: espigaTex(), roughness: 0.95 }),
    cespedArt: std(0x86b04a, { map: grassTex(), roughness: 0.9 }),
    policarb: std(0xeef4f6, { roughness: 0.2, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }),
    cipres: std(0x2f4a28, { roughness: 1, flatShading: true }),
    malla: std(0x46504a, { map: mallaTex(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.3 }),
    barrotes: std(0xffffff, { map: barrotesTex(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.25, vertexColors: true }),
    grecada: std(0xd9dcde, { bumpMap: grecT, bumpScale: 4, roughness: 0.45, metalness: 0.4, side: THREE.DoubleSide }),
    caucho: std(0x9a3a2e, { roughness: 1 }),
    olivo: std(0x8d9a6a, { roughness: 1, flatShading: true }),
  });
  mats.malla.map.repeat.set(1, 1);
  const ids = AFUERAS_IDS.filter(id => town.buildings.some(b => b.id === id));
  for (const b of town.buildings) {
    if (ids.includes(b.id) || /^\d{7}[A-Z]{2}\d{4}[A-Z]$/.test(b.id)) continue;   // nunca una finca de Catastro
    for (const pa of b.parts) {
      if (!(pa.f > 0) || !pa.p.length) continue;
      const cx = pa.p.reduce((a, q) => a + q[0], 0) / pa.p.length, cz = pa.p.reduce((a, q) => a + q[1], 0) / pa.p.length;
      if (REPLACE_AT.some(r => cx > r[0] && cx < r[2] && cz > r[1] && cz < r[3])) { ids.push(b.id); break; }
    }
  }
  for (const id of ids2) if (!ids.includes(id)) ids.push(id);
  // huellas sustituidas cuya colisión aporta el propio hito (marquesinas transitables: gasolinera, Baños Árabes)
  const noSeg = new Set(), segBox = [[-1195, 280, -1120, 325], [190, 75, 225, 110]];
  for (const b of town.buildings) {
    if (!ids.includes(b.id)) continue;
    const pa = b.parts.find(q => q.f > 0 && q.p.length); if (!pa) continue;
    const cx = pa.p.reduce((a, q) => a + q[0], 0) / pa.p.length, cz = pa.p.reduce((a, q) => a + q[1], 0) / pa.p.length;
    if (segBox.some(r => cx > r[0] && cx < r[2] && cz > r[1] && cz < r[3]) || ids2.includes(b.id)) noSeg.add(b.id);
  }
  return { far, nears, ids, lines: new Float32Array(lines), hide, mats, segs: SEGS.slice(), noSeg };
}
