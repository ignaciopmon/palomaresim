import { accesosPadel } from './padel.js';
import * as THREE from 'three';
import { freeAfterUpload, disposeTree, slice } from './stream.js';
import { surveyOf, surveyParcel, prepareSurvey, surveyZone } from './facades.js';
import { LOD } from './lod.js';
import { pathClearance } from './parks.js';
import { storefront, numberOnWall } from './storefronts.js';
import { matchCasa, puertasPatio } from './casas.js';
import { escalerasArriaga } from './comercios.js';
import { patiosNave, entradaNave } from './naves.js';
import { matchEntrances, gateLayout } from './entrances.js';

// Tapias encaladas, números de portal y placas de calle de Palomares del Río.
//
//   buildTapias(town, groundHeight[, { stream }]) -> { group: THREE.Group, segs: [[x1,z1,x2,z2], ...], update(x,z) }
//
// Con `stream`, al inicio solo se calcula el trazado (clasificación de linderos, segmentos de colisión de TODO
// el término y colocación de números y placas); la geometría se construye por celdas de CELL m alrededor
// de la cámara (muros hasta WALL_R, azulejos hasta TILE_R) y se libera al alejarse.
//
// · Tapias: muros de cerramiento (cal, zócalo, albardilla de teja/ladrillo) sobre los
//   linderos de cada parcela con edificio que dan a la calle y no están ocupados por
//   una fachada. Si hay una fachada justo detrás (jardín delantero) el muro es un
//   murete bajo con reja. Entre parcelas vecinas: medianera de patio, más baja y sencilla.
//   Siguen el terreno (tramos ≤ 3 m) y llevan alguna cancela/portón en tramos largos.
// · Números de portal: azulejo blanco con número azul cobalto sobre la fachada más cercana.
// · Placas de calle: azulejo crema con el nombre de la vía en las esquinas.
//
// Draw calls: 4 (muros, cancelas/rejas, números, placas).

const CAL = 0xf4f2ec;
const ZOCALOS = [0x8f8a80, 0x8a4a3c, 0xc2a05a, 0x8f8a80, null, null, null, null, null];   // null = sin zócalo
const REMATES = [0xa3543a, 0x9a5a3c, 0xb36a48, 0xd9d4c8];                       // teja, ladrillo, teja clara, cemento
const CHAPAS = [0x2e4a3a, 0x3b2a22, 0x26292c, 0x6b2420, 0x1f3b5a];
const WIRE = new THREE.Color(0x9aa0a4);

const T_STREET = 0.25;     // grosor de tapia a calle
const T_MED = 0.2;         // grosor de medianera
const H_MED = 2.0;         // altura de medianera
const H_LOW = 0.95;        // murete con reja
const MAX_PARCEL = 4000;   // m²: parcelas mayores (rústicas, industriales): solo el frente a la calle junto a las casas
const NEAR_HOUSE = 30;     // m
const PIECE = 1.0;         // resolución de clasificación del lindero (m)
const SEG = 3.0;           // longitud máxima de tramo que se apoya en el terreno (m)
const CELL = 200, WALL_R = 450, TILE_R = 260, DROP = 200;   // celdas perezosas (m)
// distancia de detalle de las tapias: la de la calidad gráfica actual (src/lod.js: LOD.tapias); 90 m si no hay
const LOD_T = () => (LOD && LOD.tapias > 0 ? LOD.tapias : 90);

// ───────────────────────── utilidades ─────────────────────────
function areaOf(p) { let a = 0; for (let i = 0, n = p.length; i < n; i++) { const q = p[(i + 1) % n]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }
function pip(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const frac = x => x - Math.floor(x);
const rnd01 = (s, k = 0) => frac(Math.sin(s * 12.9898 + k * 78.233) * 43758.5453);

// rejilla espacial genérica por caja envolvente
class Grid {
  constructor(cell) { this.c = cell; this.m = new Map(); }
  key(i, j) { return i * 100003 + j; }
  add(x0, z0, x1, z1, item) {
    const c = this.c;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
      const k = this.key(i, j); let a = this.m.get(k); if (!a) this.m.set(k, a = []); a.push(item);
    }
  }
  at(x, z) { return this.m.get(this.key(Math.floor(x / this.c), Math.floor(z / this.c))) || EMPTY; }
  near(x, z, r, out) {
    const c = this.c; out.length = 0; const seen = new Set();
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
      const a = this.m.get(this.key(i, j)); if (!a) continue;
      for (const it of a) if (!seen.has(it)) { seen.add(it); out.push(it); }
    }
    return out;
  }
}
const EMPTY = [];
function bbox(p) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; } return [x0, z0, x1, z1]; }
function segDist(px, pz, s) {
  const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz || 1e-9;
  let t = ((px - s.ax) * dx + (pz - s.az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
  return { d: Math.hypot(s.ax + dx * t - px, s.az + dz * t - pz), t };
}

// ───────────────────────── geometría acumulada ─────────────────────────
class Buf {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.uv = []; this.idx = []; }
  // cuadrilátero p0,p1,p2,p3 (en orden de contorno); n = normal deseada; se corrige el sentido
  quad(p0, p1, p2, p3, n, c, uv) {
    const o = this.pos.length / 3;
    for (const p of [p0, p1, p2, p3]) this.pos.push(p[0], p[1], p[2]);
    // Oclusión junto al suelo en paños altos. El albardín recibe luz por arriba.
    const vertical = n[1] === 0 && p3[1]-p0[1] > .75;
    for (let k = 0; k < 4; k++) {
      const t = vertical ? (k < 2 ? .72 : 1.035) : 1;
      this.nor.push(n[0], n[1], n[2]); this.col.push(c.r*t, c.g*t, c.b*t);
    }
    if (uv) this.uv.push(...uv); else this.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2], bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    if (cx * n[0] + cy * n[1] + cz * n[2] >= 0) this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    else this.idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
  }
  // cuadrilátero con normal y color por vértice (follaje): mismo criterio de sentido que quad
  quadV(p, n, c, uv) {
    const o = this.pos.length / 3;
    for (let k = 0; k < 4; k++) { this.pos.push(p[k][0], p[k][1], p[k][2]); this.nor.push(n[k][0], n[k][1], n[k][2]); this.col.push(c[k][0], c[k][1], c[k][2]); }
    this.uv.push(...uv);
    const ax = p[1][0] - p[0][0], ay = p[1][1] - p[0][1], az = p[1][2] - p[0][2], bx = p[2][0] - p[0][0], by = p[2][1] - p[0][1], bz = p[2][2] - p[0][2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx, m = [n[0][0] + n[2][0], n[0][1] + n[2][1], n[0][2] + n[2][2]];
    if (cx * m[0] + cy * m[1] + cz * m[2] >= 0) this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    else this.idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
  }
  mesh(mat, color = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return new THREE.Mesh(g, mat);
  }
}

// ───────────────────────── texturas en canvas ─────────────────────────
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function stuccoTex() {   // atlas de muro, 4 bandas de 3 m (v): [0,.25) estuco · [.25,.5) bloque de hormigón · [.5,.75) ladrillo visto · [.75,1) mampostería
  const c = canvas(256, 1024), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 1024);
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (const y0 of [768]) {
    for (let i = 0; i < 9000; i++) { const v = 236 + r() * 19 | 0; g.fillStyle = `rgba(${v},${v},${v - 3},.6)`; g.fillRect(r() * 256, y0 + r() * 256, 1 + r() * 3, 1 + r() * 3); }
    for (let i = 0; i < 5; i++) { g.fillStyle = 'rgba(150,140,120,.035)'; g.beginPath(); g.ellipse(r() * 256, y0 + 200 + r() * 56, 30 + r() * 50, 8 + r() * 20, 0, 0, 7); g.fill(); }
  }
  // bloque 40 × 20 cm a soga (85 px/m): tono por pieza, poro y junta rehundida suave (suelen ir pintados)
  { const bw = 256 / 7.5, bh = 256 / 15;
    for (let j = 0; j < 15; j++) for (let i = -1; i < 8; i++) {
      const x = (i + (j % 2) * 0.5) * bw, y = 512 + j * bh, v = 234 + r() * 16 | 0;
      g.fillStyle = `rgb(${v},${v},${v - 4})`; g.fillRect(x, y, bw, bh);
      for (let k = 0; k < 14; k++) { const d = 205 + r() * 35 | 0; g.fillStyle = `rgba(${d},${d},${d - 6},.5)`; g.fillRect(x + r() * bw, y + r() * bh, 1.5, 1.5); }
      g.fillStyle = 'rgba(150,142,128,.6)'; g.fillRect(x, y, bw, 1.4); g.fillRect(x, y, 1.4, bh);
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x + 1.4, y + 1.4, bw - 1.4, 0.9);
    }
  }
  // ladrillo visto 24 × 7 cm a soga: piezas algo más oscuras que la llaga (el color lo pone el vértice)
  { const bw = 256 / 12.5, bh = 256 / 42;
    g.fillStyle = '#f4f0ea'; g.fillRect(0, 256, 256, 256);
    for (let j = 0; j < 42; j++) for (let i = -1; i < 14; i++) {
      const x = (i + (j % 2) * 0.5) * bw, y = 256 + j * bh, v = 196 + r() * 40 | 0;
      g.fillStyle = `rgb(${v},${v - 4},${v - 8})`; g.fillRect(x + 1, y + 1, bw - 1.6, bh - 1.3);
    }
  }
  // mampostería de piedra (y 0..256): mampuestos irregulares en hiladas, tono por pieza y llaga clara rehundida
  { g.fillStyle = '#d9d4ca'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256;) {
      const hh = 14 + r() * 16;
      for (let x = -r() * 20; x < 256;) {
        const ww = 18 + r() * 30, v = 150 + r() * 80 | 0, j = 1.6 + r() * 1.4;
        g.fillStyle = `rgb(${v},${v - 6},${v - 14})`;
        g.beginPath(); g.moveTo(x + j, y + j + r() * 3); g.lineTo(x + ww - j, y + j + r() * 3); g.lineTo(x + ww - j - r() * 3, y + hh - j); g.lineTo(x + j + r() * 3, y + hh - j); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(x + j + 2, y + j + 2, ww * 0.5, 2);
        x += ww;
      }
      y += hh;
    }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
// textura de cancelas y paños en 7 bandas de v (repite en U cada metro):
//   chapa grecada (nervios verticales) · lamas horizontales · chapa perforada / celosía (alfa) ·
//   balaustrada (alfa) · reja de barrotes (alfa) · cañizo / brezo (alfa en el borde) · concertina (alfa)
//   + malla de simple torsión (alfa) · tela de ocultación (opaca, tejido de punto)
const MBN = 9, mb = i => [(i + 0.04) / MBN, (i + 0.96) / MBN];
const MB = { tela: mb(8), malla: mb(7), chapa: mb(6), lamas: mb(5), perf: mb(4), balaustre: mb(3), reja: mb(2), canizo: mb(1), concertina: mb(0) };
function metalTex() {
  const c = canvas(128, 128 * MBN), g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128 * MBN);
  // y del canvas crece hacia abajo (v alta = arriba): banda i (desde abajo) en y = (MBN - 1 - i) · 128
  const Y = i => (MBN - 1 - i) * 128;
  // reja
  let y0 = Y(2); g.fillStyle = '#ffffff';
  g.fillRect(0, y0 + 4, 128, 8); g.fillRect(0, y0 + 116, 128, 8); g.fillRect(0, y0 + 84, 128, 4);
  for (let x = 6; x < 128; x += 16) g.fillRect(x, y0 + 4, 4, 120);
  // balaustrada: pasamanos, zócalo y balaustres de perfil abombado
  y0 = Y(3) - 128;
  g.fillStyle = '#f4f2ec'; g.fillRect(0, y0 + 130, 128, 14); g.fillRect(0, y0 + 240, 128, 14);
  for (let x = 16; x < 128; x += 32) {
    g.beginPath(); g.moveTo(x - 6, y0 + 144); g.lineTo(x + 6, y0 + 144); g.lineTo(x + 5, y0 + 156);
    g.bezierCurveTo(x + 15, y0 + 190, x + 14, y0 + 214, x + 6, y0 + 228); g.lineTo(x + 8, y0 + 240); g.lineTo(x - 8, y0 + 240); g.lineTo(x - 6, y0 + 228);
    g.bezierCurveTo(x - 14, y0 + 214, x - 15, y0 + 190, x - 5, y0 + 156); g.closePath(); g.fill();
  }
  g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, y0 + 142, 128, 2); g.fillRect(0, y0 + 252, 128, 2);
  // chapa perforada / celosía
  y0 = Y(4); g.fillStyle = '#e4e4e4'; g.fillRect(0, y0, 128, 128);
  for (let y = y0 + 12; y < y0 + 116; y += 9) for (let x = ((y - y0 - 12) / 9 % 2) * 4 + 3; x < 126; x += 8) g.clearRect(x, y, 4, 5);
  g.fillStyle = '#9a9a9a'; g.fillRect(0, y0, 128, 7); g.fillRect(0, y0 + 121, 128, 7);
  // lamas horizontales
  y0 = Y(5); g.fillStyle = '#c8c8c8'; g.fillRect(0, y0, 128, 128);
  for (let y = y0 + 6; y < y0 + 124; y += 9) { g.fillStyle = '#f2f2f2'; g.fillRect(0, y, 128, 4); g.fillStyle = '#8c8c8c'; g.fillRect(0, y + 6, 128, 2); }
  g.fillStyle = '#7a7a7a'; g.fillRect(0, y0, 128, 5); g.fillRect(0, y0 + 123, 128, 5);
  // chapa grecada
  y0 = Y(6); g.fillStyle = '#d8d8d8'; g.fillRect(0, y0, 128, 128);
  for (let x = 4; x < 128; x += 10) { g.fillStyle = '#ffffff'; g.fillRect(x, y0, 3, 128); g.fillStyle = '#a8a8a8'; g.fillRect(x + 3, y0, 2, 128); }
  g.fillStyle = '#8a8a8a'; g.fillRect(0, y0, 128, 6); g.fillRect(0, y0 + 122, 128, 6); g.fillRect(0, y0 + 60, 128, 4); g.fillRect(0, y0 + 0, 3, 128);
  // cañizo / brezo: varas verticales finas de tono irregular, borde superior deshilachado
  y0 = Y(1); let sd = 11; const rr = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  for (let x = 0; x < 128; x += 1.6 + rr() * 1.2) { const v = 170 + rr() * 85 | 0; g.fillStyle = `rgb(${v},${v - 8},${v - 20})`; g.fillRect(x, y0 + 2 + rr() * 8, 1.6, 126); }
  g.fillStyle = 'rgba(60,45,30,0.35)'; g.fillRect(0, y0 + 40, 128, 3); g.fillRect(0, y0 + 96, 128, 3);   // alambres de atado
  // concertina: espiras de alambre (círculos solapados) sobre dos alambres tensores
  y0 = Y(0); g.strokeStyle = '#ffffff'; g.lineWidth = 2.2;
  for (let x = -16; x < 144; x += 14) { g.beginPath(); g.ellipse(x, y0 + 64, 26, 52, 0.5, 0, Math.PI * 2); g.stroke(); }
  g.fillStyle = '#ffffff'; g.fillRect(0, y0 + 112, 128, 3); g.fillRect(0, y0 + 16, 128, 2);
  // malla de simple torsión: rombos de alambre (≈ 6 cm) con alambres tensores arriba, en medio y abajo
  y0 = Y(7); g.strokeStyle = '#ffffff'; g.lineWidth = 1.05;
  for (let x = -128; x < 256; x += 8) { g.beginPath(); g.moveTo(x, y0); g.lineTo(x + 128, y0 + 128); g.stroke(); g.beginPath(); g.moveTo(x + 128, y0); g.lineTo(x, y0 + 128); g.stroke(); }
  g.fillStyle = '#ffffff'; g.fillRect(0, y0 + 2, 128, 3); g.fillRect(0, y0 + 62, 128, 2); g.fillRect(0, y0 + 123, 128, 3);
  // tela de ocultación: tejido de punto con ojales de atado arriba y abajo y pliegues verticales suaves
  y0 = Y(8); g.fillStyle = '#d8d8d8'; g.fillRect(0, y0, 128, 128);
  for (let y = y0; y < y0 + 128; y += 2) { g.fillStyle = (y >> 1) % 2 ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.10)'; g.fillRect(0, y, 128, 1); }
  for (let x = 0; x < 128; x += 3) { g.fillStyle = 'rgba(0,0,0,.06)'; g.fillRect(x, y0, 1, 128); }
  for (let x = 0; x < 128; x += 32) { const gr = g.createLinearGradient(x, 0, x + 32, 0); gr.addColorStop(0, 'rgba(0,0,0,.12)'); gr.addColorStop(0.5, 'rgba(255,255,255,.12)'); gr.addColorStop(1, 'rgba(0,0,0,.12)'); g.fillStyle = gr; g.fillRect(x, y0, 32, 128); }
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, y0, 128, 4); g.fillRect(0, y0 + 124, 128, 4);
  for (let x = 8; x < 128; x += 32) { g.fillStyle = '#eeeeee'; g.fillRect(x, y0 + 1, 3, 3); g.fillRect(x, y0 + 124, 3, 3); }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
// follaje en 3 bandas de v (256 px): [0, 1/3) hoja neutra (la tiñe el color del vértice: seto, ciprés, hiedra) ·
// [1/3, 2/3) buganvilla (brácteas fucsia sobre hoja) · [2/3, 1) jazmín (estrellas blancas sobre hoja oscura).
// Hojas sueltas superpuestas con huecos de sombra: hace a la vez de color y de relieve (bumpMap)
const LB = [[0.004, 0.329], [0.337, 0.662], [0.671, 0.996]];
function leafTex() {
  const c = canvas(256, 768), g = c.getContext('2d');
  let sd = 23; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const leaves = (y0, base, hi, n, size) => {
    g.fillStyle = base; g.fillRect(0, y0, 256, 256);
    for (let i = 0; i < n; i++) {
      const x = r() * 256, y = y0 + r() * 256, l = size * (0.6 + r() * 0.8), a = r() * Math.PI, v = r();
      g.fillStyle = v < 0.18 ? 'rgba(0,0,0,0.45)' : hi(v);
      for (const dx of [0, -256, 256]) { if (x + dx < -20 || x + dx > 276) continue; g.beginPath(); g.ellipse(x + dx, y, l, l * 0.45, a, 0, 7); g.fill(); }
    }
  };
  leaves(512, '#5d6658', v => { const k = 150 + v * 105 | 0; return `rgb(${k},${k + 6},${k - 14})`; }, 5200, 4.5);
  leaves(256, '#2a4422', v => (v < 0.55 ? `rgb(${60 + v * 60 | 0},${95 + v * 60 | 0},${45 + v * 30 | 0})` : v < 0.8 ? `rgb(${190 + v * 50 | 0},${30 + v * 30 | 0},${110 + v * 40 | 0})` : `rgb(${215},${55 + v * 40 | 0},${150})`), 5200, 4.5);
  leaves(0, '#1f3519', v => (v < 0.78 ? `rgb(${40 + v * 50 | 0},${72 + v * 60 | 0},${32 + v * 25 | 0})` : '#f6f4ec'), 5600, 3.6);
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
// caja (pilar, buzón, contador) en el buffer de muros: centro (x,z), eje a lo largo (dx,dz), normal (nx,nz)
function boxW(W, x, z, y0, y1, dx, dz, hw, hd, c, bk = 0) {
  const nx = dz, nz = -dx, P = (a, b, y) => [x + dx * a + nx * b, y, z + dz * a + nz * b], h = (y1 - y0) / 3, w = hw * 2 / 3;
  const uv = [0, bk, w, bk, w, bk + h, 0, bk + h];
  W.quad(P(-hw, hd, y0), P(hw, hd, y0), P(hw, hd, y1), P(-hw, hd, y1), [nx, 0, nz], c, uv);
  W.quad(P(hw, -hd, y0), P(-hw, -hd, y0), P(-hw, -hd, y1), P(hw, -hd, y1), [-nx, 0, -nz], c, uv);
  W.quad(P(hw, hd, y0), P(hw, -hd, y0), P(hw, -hd, y1), P(hw, hd, y1), [dx, 0, dz], c, uv);
  W.quad(P(-hw, -hd, y0), P(-hw, hd, y0), P(-hw, hd, y1), P(-hw, -hd, y1), [-dx, 0, -dz], c, uv);
  W.quad(P(-hw, hd, y1), P(hw, hd, y1), P(hw, -hd, y1), P(-hw, -hd, y1), [0, 1, 0], c, [0, 0, 0.1, 0, 0.1, 0.1, 0, 0.1]);
}
function makeAtlas(items, cw, ch, draw) {
  const cols = Math.max(1, Math.min(items.length, Math.floor(2048 / cw))), rows = Math.max(1, Math.ceil(items.length / cols));
  const W = cols * cw, H = rows * ch, c = canvas(W, H), g = c.getContext('2d');
  const uv = new Map();
  items.forEach((it, i) => {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    g.save(); g.translate(x, y); g.beginPath(); g.rect(0, 0, cw, ch); g.clip(); draw(g, it, cw, ch); g.restore();
    const e = 1.5;   // margen para que el mipmap no sangre
    uv.set(it, [(x + e) / W, (x + cw - e) / W, 1 - (y + ch - e) / H, 1 - (y + e) / H]);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex: t, uv };
}
function drawNumber(g, n, w, h) {
  g.fillStyle = '#f7f5ef'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#1d3f9a'; g.lineWidth = w * 0.05; g.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88);
  g.lineWidth = w * 0.015; g.strokeRect(w * 0.13, h * 0.13, w * 0.74, h * 0.74);
  // esquineros
  g.fillStyle = '#1d3f9a';
  for (const [x, y] of [[.13, .13], [.87, .13], [.13, .87], [.87, .87]]) { g.beginPath(); g.arc(x * w, y * h, w * 0.04, 0, 7); g.fill(); }
  let fs = h * 0.46; g.font = `bold ${fs}px Georgia, 'Times New Roman', serif`;
  const tw = g.measureText(n).width; if (tw > w * 0.56) { fs = Math.floor(fs * w * 0.56 / tw); g.font = `bold ${fs}px Georgia, 'Times New Roman', serif`; }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n, w / 2, h * 0.53);
}
function splitName(name) {
  const m = name.match(/^(Calle|Avenida|Plaza|Camino|Callejón|Travesía|Paseo|Carretera|Ronda|Glorieta|Pasaje)\s+(.*)$/);
  return m ? [m[1], m[2]] : ['', name];
}
function drawPlate(g, name, w, h) {
  g.fillStyle = '#f1dd96'; g.fillRect(0, 0, w, h);
  // cenefa de azulejo: borde azul con trazo amarillo oscuro
  g.strokeStyle = '#1c3d8f'; g.lineWidth = h * 0.06; g.strokeRect(h * 0.04, h * 0.04, w - h * 0.08, h - h * 0.08);
  g.strokeStyle = '#b8892c'; g.lineWidth = h * 0.015; g.strokeRect(h * 0.11, h * 0.11, w - h * 0.22, h - h * 0.22);
  // juntas de los 6 azulejos (3×2)
  g.strokeStyle = 'rgba(120,100,60,.35)'; g.lineWidth = 1;
  for (let i = 1; i < 3; i++) { g.beginPath(); g.moveTo(w * i / 3, 0); g.lineTo(w * i / 3, h); g.stroke(); }
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  const [via, rest] = splitName(name);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const fam = "Georgia, 'Times New Roman', serif";
  if (via) { g.fillStyle = '#1c3d8f'; g.font = `bold ${h * 0.15}px ${fam}`; g.fillText(via.toUpperCase(), w / 2, h * 0.25); }
  g.fillStyle = '#141414';
  const maxW = w * 0.84;
  const fit = (txt, fs0) => { g.font = `bold ${fs0}px ${fam}`; const w0 = g.measureText(txt).width; return w0 > maxW ? Math.max(8, Math.floor(fs0 * maxW / w0)) : fs0; };
  const one = fit(rest, h * 0.3);
  if (one >= h * 0.2 || !rest.includes(' ')) { g.font = `bold ${one}px ${fam}`; g.fillText(rest, w / 2, via ? h * 0.6 : h / 2); return; }
  // dos líneas equilibradas
  const words = rest.split(' '); let best = null;
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(' '), b = words.slice(k).join(' ');
    g.font = `bold 10px ${fam}`; const m = Math.max(g.measureText(a).width, g.measureText(b).width);
    if (!best || m < best.m) best = { a, b, m };
  }
  const fs = Math.min(fit(best.a, h * 0.22), fit(best.b, h * 0.22));
  g.font = `bold ${fs}px ${fam}`;
  g.fillText(best.a, w / 2, h * (via ? 0.5 : 0.38)); g.fillText(best.b, w / 2, h * (via ? 0.74 : 0.64));
}

// follaje (seto, ciprés, trepadora) a lo largo de un tramo de muro, entre las fracciones ta..tb: secciones cada
// ~0,8 m con el perfil prof(d, r) → [[w (hacia fuera), y (sobre el suelo), nOut, nUp, luz], …] (de fuera adentro).
// La textura de hoja va por cuadrilátero (u a lo largo, v dentro de la banda), con color y normal por vértice
function foliage(Hb, a, b, oa, ob, ga, gb, nx, nz, ta, tb, u0, prof, col, band, seed, caps) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) * (tb - ta); if (L < 0.3) return;
  const n = Math.max(1, Math.ceil(L / 0.8)), S = [];
  for (let j = 0; j <= n; j++) {
    const t = ta + (tb - ta) * j / n, d = u0 + L * j / n, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
    const ox = oa[0] + (ob[0] - oa[0]) * t, oz = oa[1] + (ob[1] - oa[1]) * t, g = ga + (gb - ga) * t;
    const rj = rnd01(seed + Math.round(d * 10), 7), pr = prof(d, rj);
    S.push(pr.map(([w, y, no, nu, sh], i) => {
      const nl = Math.hypot(no, nu) || 1, k = sh * (0.86 + 0.28 * rnd01(seed + Math.round(d * 10) * 13 + i, 3));
      return { p: [x + ox * w, g + y, z + oz * w], n: [nx * no / nl, nu / nl, nz * no / nl], c: [col.r * k, col.g * k, col.b * k], d };
    }));
  }
  const m = S[0].length, dv = band[1] - band[0];
  for (let j = 0; j < n; j++) for (let i = 0; i + 1 < m; i++) {
    const A = S[j][i], B = S[j + 1][i], C2 = S[j + 1][i + 1], D = S[j][i + 1];
    const pl = Math.hypot(D.p[0] - A.p[0], D.p[1] - A.p[1], D.p[2] - A.p[2]), v1 = band[0] + dv * Math.min(1, Math.max(0.25, pl));
    Hb.quadV([A.p, B.p, C2.p, D.p], [A.n, B.n, C2.n, D.n], [A.c, B.c, C2.c, D.c], [A.d, band[0], B.d, band[0], B.d, v1, A.d, v1]);
  }
  if (caps) for (const [j, sg] of [[0, -1], [n, 1]]) {        // tapas en los extremos del tramo (abanico)
    const R = S[j]; let cx = 0, cy = 0, cz = 0; for (const v of R) { cx += v.p[0]; cy += v.p[1]; cz += v.p[2]; } cx /= m; cy /= m; cz /= m;
    const dx = (b[0] - a[0]) * sg, dz = (b[1] - a[1]) * sg, dl = Math.hypot(dx, dz) || 1, nn = [dx / dl, 0.3, dz / dl];
    for (let i = 0; i + 1 < m; i++) Hb.quadV([R[i].p, R[i + 1].p, [cx, cy, cz], [cx, cy, cz]], [nn, nn, nn, nn], [R[i].c, R[i + 1].c, R[i].c, R[i].c], [0, band[0], 0.5, band[0], 0.5, band[0] + dv * 0.5, 0, band[0] + dv * 0.5]);
  }
}
// perfiles: ciprés recortado alto (copas de cada pie insinuadas) y seto bajo de aligustre / boj recortado a caja
function hedgeProf(kind, wc, hw, ht) {
  if (kind === 'cipres') return (d, r) => {
    const ph = Math.sin(Math.PI * d / 0.75), h = ht * (0.92 + 0.08 * ph * ph) + (r - 0.5) * 0.14, w = hw * (0.94 + r * 0.12);
    return [[wc + w, -0.1, 1, 0, 0.62], [wc + w * 1.06, h * 0.45, 1, 0.15, 0.82], [wc + w * 0.97, h * 0.8, 0.85, 0.5, 1], [wc + w * 0.55, h * 0.96, 0.45, 0.9, 1.12],
      [wc - w * 0.55, h * 0.96, -0.45, 0.9, 1.08], [wc - w * 0.97, h * 0.8, -0.85, 0.5, 0.95], [wc - w * 1.06, h * 0.45, -1, 0.15, 0.8], [wc - w, -0.1, -1, 0, 0.6]];
  };
  return (d, r) => {
    const h = ht + (r - 0.5) * 0.1 + 0.04 * Math.sin(d * 2.3), w = hw * (0.95 + r * 0.1);
    return [[wc + w, -0.1, 1, 0, 0.65], [wc + w * 1.04, h * 0.7, 1, 0.1, 0.88], [wc + w * 0.9, h * 0.97, 0.6, 0.8, 1.08], [wc - w * 0.9, h * 0.97, -0.6, 0.8, 1.05], [wc - w * 1.04, h * 0.7, -1, 0.1, 0.85], [wc - w, -0.1, -1, 0, 0.62]];
  };
}
// trepadora que asoma por encima de la valla y cuelga por fuera (buganvilla, jazmín, hiedra): wo = cara exterior
function climbProf(wo, wi, top, drop) {
  return (d, r) => {
    const dr = drop * (0.45 + 0.55 * Math.abs(Math.sin(d * 1.7 + r))) , mo = 0.25 + 0.35 * Math.abs(Math.sin(d * 0.9)) + r * 0.12;
    return [[wo + 0.08, top - dr, 1, -0.3, 0.72], [wo + 0.16, top - 0.12, 1, 0.25, 0.92], [wo + 0.06, top + mo * 0.75, 0.6, 0.8, 1.06], [(wo + wi) / 2, top + mo, 0, 1, 1.12], [wi - 0.25, top + mo * 0.5, -0.7, 0.7, 0.95], [wi - 0.35, top - 0.5, -1, 0, 0.78]];
  };
}

// ───────────────────────── API ─────────────────────────
// Cada testero termina un tramo visible. Si se recorta una tapia por una
// entrada o un carril, el borde se desplaza al corte y no queda flotando.
export function testeros(mask, closed) {
  const ends=[], n=mask.length;
  for(let i=0;i<n;i++){
    if(mask[i])continue;
    const j=(i+1)%n;
    if((!closed && i===0) || mask[(i+n-1)%n]) ends.push([i,i,1]);
    if((!closed && j===0) || mask[j]) ends.push([closed ? j : i+1,i,-1]);
  }
  return ends;
}

export function buildTapias(town, groundHeight, opt = {}) {
  const t0 = performance.now();
  const gh = typeof groundHeight === 'function' ? groundHeight : () => 0;
  try { prepareSurvey(town); } catch (e) { console.warn('censo: perfiles', e); }
  const group = new THREE.Group(); group.name = 'tapias';
  const segs = [];

  // ── índices: parcelas y volúmenes edificados ──
  const parcels = town.parcels || [];
  const lim = (town.meta?.half ?? 1e6) - 2;
  let pGrid = new Grid(16);
  parcels.forEach((q, i) => { const b = bbox(q.p); pGrid.add(b[0], b[1], b[2], b[3], i); });
  const parcelAt = (x, z, skip = -1) => { for (const i of pGrid.at(x, z)) if (i !== skip && pip(x, z, parcels[i].p)) return i; return -1; };

  let parts = [];             // {p, b, top}
  let bGrid = new Grid(12);   // volúmenes
  let eGrid = new Grid(8);    // aristas de fachada
  let edges = [];
  let byId = new Map();
  for (const b of town.buildings) {
    if (b.surveyMissing) continue;                    // solar (el censo dice que ahí no hay casa)
    for (const pa of b.parts) {
      if (!(pa.f > 0) || pa.p.length < 3) continue;
      const v = { p: pa.p, b, top: b.g1 + pa.f * 3.1 + 0.25 }; parts.push(v);
      const bb = bbox(pa.p); bGrid.add(bb[0], bb[1], bb[2], bb[3], v);
      let a = byId.get(b.id); if (!a) byId.set(b.id, a = []); a.push(v);
      const s = areaOf(pa.p) > 0 ? 1 : -1;
      for (let i = 0, n = pa.p.length; i < n; i++) {
        const A = pa.p[i], C = pa.p[(i + 1) % n], dx = C[0] - A[0], dz = C[1] - A[1], L = Math.hypot(dx, dz);
        if (L < 0.3) continue;
        const e = { ax: A[0], az: A[1], bx: C[0], bz: C[1], L, nx: s * dz / L, nz: -s * dx / L, v, kind: 'b' };
        edges.push(e);
        eGrid.add(Math.min(A[0], C[0]), Math.min(A[1], C[1]), Math.max(A[0], C[0]), Math.max(A[1], C[1]), e);
      }
    }
  }
  // parcelas aproximadas (sin referencia catastral): se les asignan los volúmenes que caen dentro
  for (const v of parts) {
    if (!/^(OV|LIDAR)/.test(v.b.id)) continue;
    let cx = 0, cz = 0; for (const q of v.p) { cx += q[0]; cz += q[1]; } cx /= v.p.length; cz /= v.p.length;
    const i = parcelAt(cx, cz); if (i < 0) continue;      // parcela real de Catastro o aproximada: da igual
    let a = byId.get(parcels[i].id); if (!a) byId.set(parcels[i].id, a = []); a.push(v);
  }
  const inBuilding = (x, z) => { for (const v of bGrid.at(x, z)) if (pip(x, z, v.p)) return v; return null; };
  const tmp = [];
  const nearBuilding = (x, z, r) => {
    if (inBuilding(x, z)) return true;
    for (const e of eGrid.near(x, z, r, tmp)) if (segDist(x, z, e).d < r) return true;
    return false;
  };

  // parcelas candidatas: con edificio, no enormes, no en parques ni plazas
  // (parques, plazas, pistas y zonas verdes de OSM: la parcela que está, en su mayor parte, dentro de una de ellas
  // es espacio público y no lleva tapia; ni la que el censo marca como parque — ficha de parcela `pub`)
  const openAreas = (town.areas || []).filter(a => /^(park|parking|plaza|pitch|playground|grass|garden|pedestrian)$/.test(a.k)).map(a => ({
    p: a.p, b: bbox(a.p), publicWalk: /^(park|playground|plaza|pedestrian)$/.test(a.k),
  }));
  const openGrid = new Grid(32);
  for (const o of openAreas) openGrid.add(...o.b, o);
  const inOpen = (x, z, walk = false) => {
    for (const o of openGrid.at(x,z)) if ((!walk || o.publicWalk) && x >= o.b[0] && x <= o.b[2] && z >= o.b[1] && z <= o.b[3] && pip(x, z, o.p)) return true;
    return false;
  };
  const onPath = pathClearance(town.roads);
  const parkParcels = new Set((town.areas || []).filter(a => a.k === 'park' && a.parcel).map(a => a.parcel));
  const openFrac = q => {         // fracción de la parcela dentro de un área pública (muestreo en rejilla de ≤ 8×8)
    const b = bbox(q.p); if (!openAreas.some(o => o.b[0] < b[2] && o.b[2] > b[0] && o.b[1] < b[3] && o.b[3] > b[1])) return 0;
    let n = 0, k = 0; const sx = (b[2] - b[0]) / 8, sz = (b[3] - b[1]) / 8;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { const x = b[0] + sx * (i + 0.5), z = b[1] + sz * (j + 0.5); if (!pip(x, z, q.p)) continue; n++; if (inOpen(x, z)) k++; }
    return n ? k / n : 0;
  };
  const poolIn = new Set();
  for (const pl of town.pools || []) { if (!pl.p?.length) continue; let cx = 0, cz = 0; for (const p of pl.p) { cx += p[0]; cz += p[1]; } cx /= pl.p.length; cz /= pl.p.length; const i = parcelAt(cx, cz); if (i >= 0) poolIn.add(i); }
  let eligible = new Uint8Array(parcels.length);
  parcels.forEach((q, i) => {
    if (q.p.length < 3 || parkParcels.has(q.id)) return;
    if (surveyParcel(q.id)?.pub) { eligible[i] = 4; return; }      // parque / plaza / pista del censo: su valla real, sin tapia
    const vs = byId.get(q.id); if (!vs) return;
    const A = Math.abs(areaOf(q.p));
    const built = vs.reduce((s, v) => s + Math.abs(areaOf(v.p)), 0);
    // sin casa de verdad (casetas, quioscos, volúmenes LiDAR sueltos de pocos m², sin piscina): no es un patio
    // privado, no lleva tapia de vivienda (zonas verdes sin cartografiar, solares con un cuarto de contadores…)
    if (built < 30 && built < 0.04 * A && !poolIn.has(i)) return;
    // parcelas grandes poco edificadas (rústicas, manzanas de promoción): solo el cerramiento a la calle cerca de
    // las viviendas (≤ NEAR_HOUSE m), sin medianeras
    const big = A > MAX_PARCEL && built / A < 0.35;
    if (big && (A > 200000 || !vs.some(v => v.b.use === 'residential'))) return;
    let cx = 0, cz = 0; for (const p of q.p) { cx += p[0]; cz += p[1]; } cx /= q.p.length; cz /= q.p.length;
    // parcelas sintéticas (SYN…, sin Catastro: suelen abarcar parque + equipamiento + aparcamiento) con un cuarto en
    // un área pública: no son patio de vivienda
    if (inOpen(cx, cz) || openFrac(q) > (/^SYN/.test(q.id) ? 0.25 : 0.5)) return;
    eligible[i] = big ? 2 : 1;
  });

  // ── colores ──
  const C = hex => new THREE.Color(hex);
  let facadeTargets = [];    // tramos de tapia a calle donde se pueden poner azulejos

  const stats = { street: 0, low: 0, med: 0, gates: 0 };

  // ── muro a lo largo de una polilínea (puntos de lindero, normales hacia fuera por tramo) ──
  // B: puntos del lindero; N: normal exterior de cada tramo; spec: {t, d0, H, zoc, cope, low, cal}
  // ejes de calles transitables: una tapia nunca puede invadir el paso de los coches
  let dGrid = new Map(); const DK = new Set(['secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service']);
  for (const r of town.roads || []) {
    if (!DK.has(r.k) || !r.p) continue;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], b = r.p[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10));
      for (let k = 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n, key = Math.floor(x / 20) * 4099 + Math.floor(z / 20); let l = dGrid.get(key); if (!l) dGrid.set(key, l = []); if (l[l.length - 1] !== a) l.push(a, b); }
    }
  }
  // ejes de todas las vías (también caminos y pistas): en las parcelas rústicas grandes el camino suele ser otra
  // parcela del Catastro, así que el frente a la calle se reconoce por la cercanía al eje
  let aGrid = new Map();
  for (const r of town.roads || []) {
    if (!r.p || /footway|path|cycleway|steps|pedestrian/.test(r.k || '')) continue;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], b = r.p[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10));
      for (let k = 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n, key = Math.floor(x / 20) * 4099 + Math.floor(z / 20); let l = aGrid.get(key); if (!l) aGrid.set(key, l = []); if (l[l.length - 1] !== a) l.push(a, b); }
    }
  }
  const nearAxis = (x, z, r) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const l = aGrid.get((Math.floor(x / 20) + i) * 4099 + Math.floor(z / 20) + j); if (!l) continue;
      for (let k = 0; k < l.length; k += 2) {
        const a = l[k], b = l[k + 1], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
        let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        if (Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < r) return true;
      }
    }
    return false;
  };
  // En callejones el eje de OSM y en glorietas el contorno del asfalto aportan
  // información distinta. Reajustar el lindero antes de recortar un tramo.
  const inside = (x,z) => opt.streets?.inRoadway(x,z) && opt.streets.rwEdges.dist(x,z,.15) > .10;
  const intrudes = (a,b) => {
    if (inside(...a) || inside(...b)) return true;
    const dx = b[0]-a[0], dz = b[1]-a[1], l = Math.hypot(dx,dz);
    // Solo muestrear cuando el segmento alcanza un borde (también isletas).
    if (!opt.streets || l < .01 || opt.streets.rwEdges.ray(...a,dx/l,dz/l,l) >= l) return false;
    const n = Math.ceil(l/.12);
    for (let i=1; i<n; i++) if (inside(a[0]+dx*i/n,a[1]+dz*i/n)) return true;
    return false;
  };
  const onLane = (x, z, r) => {
    if (r <= 1.7 && inside(x,z)) return true;
    const l = dGrid.get(Math.floor(x / 20) * 4099 + Math.floor(z / 20)); if (!l) return false;
    for (let i = 0; i < l.length; i += 2) {
      const a = l[i], b = l[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      if (Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < r) return true;
    }
    return false;
  };

  // solares y campos sin edificar junto a las casas: malla verde de simple torsión (a veces con tela) a la calle.
  // Parcelas compactas (no tiras de viario), fuera de parques y plazas, con alguna casa a menos de 60 m
  const isEl = i => i >= 0 && (eligible[i] === 1 || eligible[i] === 2);
  parcels.forEach((q, i) => {
    if (eligible[i] || q.p.length < 3 || parkParcels.has(q.id)) return;
    const vs = byId.get(q.id); if (vs && vs.length) return;
    const A = Math.abs(areaOf(q.p)); if (A < 60 || A > 60000) return;
    let per = 0; for (let k = 0; k < q.p.length; k++) { const a = q.p[k], b = q.p[(k + 1) % q.p.length]; per += Math.hypot(b[0] - a[0], b[1] - a[1]); }
    if (A / (per * per) < 0.025) return;
    let cx = 0, cz = 0; for (const p of q.p) { cx += p[0]; cz += p[1]; } cx /= q.p.length; cz /= q.p.length;
    if (inOpen(cx, cz) || openFrac(q) > 0.5 || onLane(cx, cz, 4) || inBuilding(cx, cz)) return;
    if (!bGrid.near(cx, cz, 60, tmp).length) return;
    eligible[i] = 3;
  });

  // altura TOTAL del cerramiento (murete + reja / panel / malla, o seto, o concertina): lo que de verdad cierra el paso
  const totalH = spec => {
    let h = spec.hedgeOnly ? (spec.hedgeH || spec.H) : spec.H + (spec.cope != null ? 0.07 : 0) + (spec.low ? (spec.rh || 0.85) : 0);
    if (spec.hedge) h = Math.max(h, spec.hedgeH || Math.max(spec.H + (spec.rh || 0), 1.2) + 0.6);
    if (spec.wire) h += 0.5;
    return +h.toFixed(2);
  };
  const tipoOf = spec => spec.tipo || (spec.hedgeOnly ? 'seto' : spec.panel === 'malla' ? 'malla' : spec.low ? 'reja_sobre_murete' : spec.med ? 'medianera' : 'tapia');
  // plan (sink null): colisión y soportes de azulejos; con sink {W, M}: geometría
  function wall(B, N, closed, spec, sink, mask) {
    const n = B.length; if (n < 2) return;
    if (!sink) mask = [];
    const W = sink?.W, M = sink?.M;
    const panel = spec.panel === 'malla' && sink?.wire ? sink.wire : M;
    const nsg = closed ? n : n - 1;
    // desplazamiento en inglete por vértice
    const off = [];
    for (let k = 0; k < n; k++) {
      let a = closed ? N[(k - 1 + nsg) % nsg] : (k > 0 ? N[k - 1] : null), b = (closed || k < nsg) ? N[k % nsg] : null;
      if (!a) a = b; if (!b) b = a;
      let mx = a[0] + b[0], mz = a[1] + b[1]; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
      const sc = 1 / Math.max(0.35, mx * b[0] + mz * b[1]);
      off.push([mx * sc, mz * sc]);
    }
    const ctr = B.map((p, k) => [p[0] - off[k][0] * spec.d0, p[1] - off[k][1] * spec.d0]);
    const G = ctr.map(p => gh(p[0], p[1]));
    const h2 = spec.t / 2, hc = h2 + 0.05, cH = 0.07;
    const P = (k, w, y) => [ctr[k][0] + off[k][0] * w, y, ctr[k][1] + off[k][1] * w];
    const cal = spec.cal, zc = spec.zoc != null ? C(spec.zoc) : cal, cp = spec.cope != null ? C(spec.cope) : null;
    let u = 0;
    for (let s = 0; s < nsg; s++) {
      const k0 = s;
      // A distancia, unir paños rectos. Conservar esquinas, huecos y desniveles.
      if (sink?.plain && !spec.open && !mask[s]) {
        while (s+1 < nsg && s-k0 < 6 && !mask[s+1]) {
          const end = (s+2)%n;
          const vx = ctr[end][0]-ctr[k0][0], vz = ctr[end][1]-ctr[k0][1];
          const len2 = vx*vx+vz*vz;
          if (len2 < .01 || len2 > 225) break;
          let flat = true;
          for (let j=k0+1; j<=s+1; j++) {
            const x = ctr[j][0]-ctr[k0][0], z = ctr[j][1]-ctr[k0][1], t = (vx*x+vz*z)/len2;
            if (t <= 0 || t >= 1 || (x*vz-z*vx)**2 > .0004*len2 ||
                Math.abs(G[j]-G[k0]-(G[end]-G[k0])*t) > .045) { flat = false; break; }
          }
          if (!flat) break;
          s++;
        }
      }
      const k1 = (s + 1) % n;
      const nx = N[s][0], nz = N[s][1];
      const L = Math.hypot(ctr[k1][0] - ctr[k0][0], ctr[k1][1] - ctr[k0][1]);
      if(!sink && spec.panel==='malla'){
        // Entradas a las pistas desde Almensilla y Umbrete, plano 02.
        const x=(ctr[k0][0]+ctr[k1][0])/2,z=(ctr[k0][1]+ctr[k1][1])/2;
        if(x<-1244 && x>-1301 && z>387 && z<421 && accesosPadel.some(a=>Math.hypot(x-a.x,z-a.z)<.8)){
          mask[s]=1;continue;
        }
      }
      if (!sink && spec.paso) {
        const {x,z,n,w}=spec.paso, dx=(ctr[k0][0]+ctr[k1][0])*.5-x, dz=(ctr[k0][1]+ctr[k1][1])*.5-z;
        // El lindero pasa por el centro de algunos tramos de escalera.
        // Conservar los cierres de patio por detrás del rellano.
        const depth=-(dx*n[0]+dz*n[1]), offset=Math.abs(dx*n[1]-dz*n[0]);
        if((Math.abs(depth)<.39 && offset<w/2+.24) ||
           (spec.med && depth>=0 && depth<5.68 && offset<w/2+.06)){
          mask[s]=1;
          continue;
        }
      }
      if (spec.open && Math.floor((u + 0.01) / spec.open) !== Math.floor((u + L) / spec.open)) {
        if(!sink) mask[s]=1;
        u += L; continue;   // paso abierto (parques)
      }
      if (sink ? mask[s] : (mask[s] = intrudes(ctr[k0],ctr[k1]) || onLane((ctr[k0][0] + ctr[k1][0]) / 2, (ctr[k0][1] + ctr[k1][1]) / 2, 1.7) ? 1 : 0)) { if (!sink) { stats.laneDrop = (stats.laneDrop || 0) + L; if (DBG) (window.__tapiasDrop ||= []).push([ctr[k0][0], ctr[k0][1], ctr[k1][0], ctr[k1][1]]); } u += L; continue; }   // dejaría la calle impracticable
      if (!sink) {
        { const sg = [ctr[k0][0], ctr[k0][1], ctr[k1][0], ctr[k1][1]]; sg.h = spec.H; sg.hTotal = totalH(spec); sg.tipo = tipoOf(spec); if (DBG) sg.pid = spec.pid; segs.push(sg); }   // h: murete (obra); hTotal: cerramiento entero (contrato con collide.js)
        if (spec.target) facadeTargets.push({ ax: P(k0, h2, 0)[0], az: P(k0, h2, 0)[2], bx: P(k1, h2, 0)[0], bz: P(k1, h2, 0)[2], nx, nz, L, kind: 't', H: spec.H });
        u += L; continue;
      }
      const y0a = G[k0] - 0.35, y0b = G[k1] - 0.35, ya = G[k0] + spec.H, yb = G[k1] + spec.H;
      if (sink.plain) {   // LOD lejano: muro plano (dos caras y coronación), paño de reja en un solo plano, seto como caja
        if (!spec.hedgeOnly) {
          const yt = cp ? cH : 0, bk = spec.brick ? 2 : spec.block ? 1 : spec.stone ? 3 : 0, cc = spec.zoc != null ? cal.clone().lerp(zc, 0.25) : cal;
          for (const side of [1, -1]) W.quad(P(k0, side * h2, y0a), P(k1, side * h2, y0b), P(k1, side * h2, yb + yt), P(k0, side * h2, ya + yt), [nx * side, 0, nz * side], cc, [u / 3, bk, (u + L) / 3, bk, (u + L) / 3, bk + spec.H / 3, u / 3, bk + spec.H / 3]);
          W.quad(P(k0, h2, ya + yt), P(k1, h2, yb + yt), P(k1, -h2, yb + yt), P(k0, -h2, ya + yt), [0, 1, 0], cp || cal);
          if (spec.low) { const r0 = ya + yt, r1 = yb + yt, rh = spec.rh || 0.85, vb = MB[spec.panel] || MB.reja, nr = spec.panel && spec.panel !== 'reja' ? L : Math.max(1, Math.round(L)); panel.quad(P(k0, 0, r0), P(k1, 0, r1), P(k1, 0, r1 + rh), P(k0, 0, r0 + rh), [nx, 0, nz], spec.iron, [u, vb[0], u + nr, vb[0], u + nr, vb[1], u, vb[1]]); }
        }
        if (spec.hedge || spec.hedgeOnly) {
          const ht = spec.hedgeOnly ? (spec.hedgeH || spec.H) : spec.hedgeH || Math.max(spec.H + (spec.rh || 0), 1.2) + 0.6, hw = spec.hedgeOnly ? 0.4 : 0.32, wc = spec.hedgeOnly ? 0 : -h2 - 0.04 - hw;
          const hc = spec.hedgeC || (ht >= 2 ? CIPRES : SETO), uvb = [u, LB[0][0], u + L, LB[0][0], u + L, LB[0][1], u, LB[0][1]];
          const Q = (k, w, y) => P(k, w, y), q4 = (a, b, c, d, nn) => sink.H.quadV([a, b, c, d], [nn, nn, nn, nn], [[hc.r, hc.g, hc.b], [hc.r, hc.g, hc.b], [hc.r, hc.g, hc.b], [hc.r, hc.g, hc.b]], uvb);
          q4(Q(k0, wc + hw, G[k0] - 0.1), Q(k1, wc + hw, G[k1] - 0.1), Q(k1, wc + hw, G[k1] + ht), Q(k0, wc + hw, G[k0] + ht), [nx, 0, nz]);
          q4(Q(k0, wc - hw, G[k0] - 0.1), Q(k1, wc - hw, G[k1] - 0.1), Q(k1, wc - hw, G[k1] + ht), Q(k0, wc - hw, G[k0] + ht), [-nx, 0, -nz]);
          q4(Q(k0, wc + hw, G[k0] + ht), Q(k1, wc + hw, G[k1] + ht), Q(k1, wc - hw, G[k1] + ht), Q(k0, wc - hw, G[k0] + ht), [0, 1, 0]);
        }
        u += L; continue;
      }
      const za = G[k0] + 0.5, zb = G[k1] + 0.5;
      const bk = spec.brick ? 2 : spec.block ? 1 : spec.stone ? 3 : 0;   // banda del atlas de muro: bloque visto, ladrillo visto o mampostería
      if (!spec.hedgeOnly) {
      for (const side of [1, -1]) {
        const w = side * h2, nn = [nx * side, 0, nz * side];
        if (spec.zoc != null && side === 1) {
          W.quad(P(k0, w, y0a), P(k1, w, y0b), P(k1, w, zb), P(k0, w, za), nn, zc, [u / 3, 0, (u + L) / 3, 0, (u + L) / 3, .3, u / 3, .3]);
          W.quad(P(k0, w, za), P(k1, w, zb), P(k1, w, yb), P(k0, w, ya), nn, cal, [u / 3, bk + .5 / 3, (u + L) / 3, bk + .5 / 3, (u + L) / 3, bk + spec.H / 3, u / 3, bk + spec.H / 3]);
        } else {
          W.quad(P(k0, w, y0a), P(k1, w, y0b), P(k1, w, yb), P(k0, w, ya), nn, cal, [u / 3, bk, (u + L) / 3, bk, (u + L) / 3, bk + spec.H / 3, u / 3, bk + spec.H / 3]);
        }
      }
      if (cp) {   // albardilla
        W.quad(P(k0, hc, ya + cH), P(k1, hc, yb + cH), P(k1, -hc, yb + cH), P(k0, -hc, ya + cH), [0, 1, 0], cp);
        W.quad(P(k0, hc, ya - 0.01), P(k1, hc, yb - 0.01), P(k1, hc, yb + cH), P(k0, hc, ya + cH), [nx, 0, nz], cp);
        W.quad(P(k0, -hc, ya - 0.01), P(k1, -hc, yb - 0.01), P(k1, -hc, yb + cH), P(k0, -hc, ya + cH), [-nx, 0, -nz], cp);
        W.quad(P(k0, hc, ya - 0.01), P(k1, hc, yb - 0.01), P(k1, -hc, yb - 0.01), P(k0, -hc, ya - 0.01), [0, -1, 0], cp);
      } else {
        W.quad(P(k0, h2, ya), P(k1, h2, yb), P(k1, -h2, yb), P(k0, -h2, ya), [0, 1, 0], cal);
      }
      }
      if (spec.low) {   // reja sobre el murete
        const r0 = ya + (cp ? cH : 0), r1 = yb + (cp ? cH : 0), rh = spec.rh || 0.85;
        const nb = Math.max(1, Math.round(L));
        const vb = MB[spec.panel] || MB.reja, nr = spec.panel && spec.panel !== 'reja' ? L / 1.0 : nb;
        panel.quad(P(k0, 0, r0), P(k1, 0, r1), P(k1, 0, r1 + rh), P(k0, 0, r0 + rh), [nx, 0, nz], spec.iron, [u, vb[0], u + nr, vb[0], u + nr, vb[1], u, vb[1]]);
        if (spec.screen) {   // tela de ocultación, brezo o cañizo atado por dentro de la reja / malla
          const sb = MB[spec.screen.band], sh = rh - 0.06, so = -0.04, rp = spec.screen.band === 'tela' ? L / 1.0 : L / 1.0;
          M.quad(P(k0, so, r0 + 0.03), P(k1, so, r1 + 0.03), P(k1, so, r1 + 0.03 + sh), P(k0, so, r0 + 0.03 + sh), [nx, 0, nz], spec.screen.col, [u, sb[0], u + rp, sb[0], u + rp, sb[1], u, sb[1]]);
        }
        if (spec.posts) {    // postes de la malla cada 2,5 m
          const dx = (ctr[k1][0] - ctr[k0][0]) / (L || 1), dz = (ctr[k1][1] - ctr[k0][1]) / (L || 1);
          for (let a = (s === 0 ? 0.05 : 2.5 - (u % 2.5)); a <= L; a += 2.5) {
            const x = ctr[k0][0] + dx * a, z = ctr[k0][1] + dz * a, g = G[k0] + (G[k1] - G[k0]) * (a / (L || 1));
            boxW(W, x, z, g - 0.2, g + spec.H + rh + 0.05, dx, dz, 0.025, 0.025, spec.iron, 1);
          }
        }
      }
      if (spec.wire) {  // concertina sobre la coronación
        const tp = spec.H + (spec.low ? (spec.rh || 0.85) : 0) + (cp ? cH : 0) + 0.04, vb = MB.concertina;
        M.quad(P(k0, 0, G[k0] + tp), P(k1, 0, G[k1] + tp), P(k1, 0, G[k1] + tp + 0.5), P(k0, 0, G[k0] + tp + 0.5), [nx, 0, nz], WIRE, [u / 0.55, vb[0], (u + L) / 0.55, vb[0], (u + L) / 0.55, vb[1], u / 0.55, vb[1]]);
      }
      if (spec.pil) {                // pilares con remate cada ~3,3 m (y en los extremos)
        const dx = (ctr[k1][0] - ctr[k0][0]) / (L || 1), dz = (ctr[k1][1] - ctr[k0][1]) / (L || 1);
        const sp = spec.pilS || 3.3, topH = spec.H + (spec.low ? (spec.rh || 0.85) + (cp ? cH : 0) : 0) + 0.08;
        const first = s === 0 && !closed ? 0 : Math.ceil((u + 0.4) / sp) * sp - u;
        const tl = [];
        for (let a = first; a <= L - 0.4 + 1e-6; a += sp) tl.push(a);
        if (s === nsg - 1 && !closed) tl.push(L);
        for (const a of tl) {
          const x = ctr[k0][0] + dx * a, z = ctr[k0][1] + dz * a, g = G[k0] + (G[k1] - G[k0]) * (a / (L || 1));
          const pc = spec.pilC || cal;
          boxW(W, x, z, g - 0.3, g + topH, dx, dz, 0.19, h2 + 0.05, pc, spec.pilBrick ? 2 : spec.pilBlock ? 1 : bk);
          boxW(W, x, z, g + topH, g + topH + 0.07, dx, dz, 0.25, h2 + 0.1, cp && !spec.pilC ? cp : pc.clone().multiplyScalar(1.04));
        }
      }
      if (spec.hedge) {   // seto por dentro de la valla, asomando por encima (o seto solo, sobre el lindero)
        const ht = spec.hedgeH || Math.max(spec.H + (spec.rh || 0), 1.2) + 0.6, kind = spec.hedgeKind || (ht >= 2 ? 'cipres' : 'bajo');
        const hw = spec.hedgeOnly ? (kind === 'cipres' ? 0.45 : 0.38) : kind === 'cipres' ? 0.45 : 0.32, wc = spec.hedgeOnly ? 0 : -h2 - 0.04 - hw;
        const hcol = spec.hedgeC || (kind === 'cipres' ? CIPRES : SETO);
        foliage(sink.H, ctr[k0], ctr[k1], off[k0], off[k1], G[k0], G[k1], nx, nz, 0, 1, u, hedgeProf(kind, wc, hw, ht), hcol, LB[0], spec.seed || 1, !closed && (s === 0 || s === nsg - 1));
      }
      if (spec.climber && L > 1.2 && rnd01((spec.seed || 1) + s * 31, 11) < 0.7) {   // trepadora en parte del tramo
        const ra = rnd01((spec.seed || 1) + s * 31, 12), ta = ra * 0.45, tb = Math.min(1, ta + 0.35 + rnd01((spec.seed || 1) + s, 13) * 0.6);
        const top = spec.H + (spec.low ? (spec.rh || 0.85) : 0) + (cp ? cH : 0), wo = spec.low ? 0.03 : h2, wi = spec.low ? -0.03 : -h2;
        foliage(sink.H, ctr[k0], ctr[k1], off[k0], off[k1], G[k0], G[k1], nx, nz, ta, tb, u, climbProf(wo, wi, top, Math.min(1.3, top * 0.5)), spec.climber.col, spec.climber.band, (spec.seed || 1) + s, true);
      }
      u += L;
    }
    if (!sink) return mask;
    if (!spec.hedgeOnly && !sink.plain) {
      for (const [k, sg, dir] of testeros(mask,closed)) {
        const next=(k+dir+n)%n;
        const dx = ctr[next][0] - ctr[k][0], dz = ctr[next][1] - ctr[k][1], l = Math.hypot(dx, dz) || 1;
        const en = [-dx / l, 0, -dz / l];
        const y0 = G[k] - 0.35, y1 = G[k] + spec.H;
        if (spec.zoc != null) {
          W.quad(P(k, h2, y0), P(k, -h2, y0), P(k, -h2, G[k] + 0.5), P(k, h2, G[k] + 0.5), en, zc);
          W.quad(P(k, h2, G[k] + 0.5), P(k, -h2, G[k] + 0.5), P(k, -h2, y1), P(k, h2, y1), en, cal);
        } else W.quad(P(k, h2, y0), P(k, -h2, y0), P(k, -h2, y1), P(k, h2, y1), en, cal);
        if (cp) {
          const ex = en[0] * 0.04, ez = en[2] * 0.04, Q = (w, y) => { const p = P(k, w, y); p[0] += ex; p[2] += ez; return p; };
          W.quad(Q(hc, y1 - 0.01), Q(-hc, y1 - 0.01), Q(-hc, y1 + cH), Q(hc, y1 + cH), en, cp);
          // prolonga la albardilla 4 cm para cubrir el testero
          const nx = N[sg][0], nz = N[sg][1];
          W.quad(P(k, hc, y1 + cH), Q(hc, y1 + cH), Q(-hc, y1 + cH), P(k, -hc, y1 + cH), [0, 1, 0], cp);
          W.quad(P(k, hc, y1 - 0.01), Q(hc, y1 - 0.01), Q(hc, y1 + cH), P(k, hc, y1 + cH), [nx, 0, nz], cp);
          W.quad(P(k, -hc, y1 - 0.01), Q(-hc, y1 - 0.01), Q(-hc, y1 + cH), P(k, -hc, y1 + cH), [-nx, 0, -nz], cp);
        }
      }
    }
  }

  // El mismo borde que cierra el patio define la anchura del portón y su
  // colisión. La cerrajería se hornea en los lotes de tapias de esta celda.
  function patio(a,b,n,observed,y,top,col,sink) {
    const L=Math.hypot(b[0]-a[0],b[1]-a[1]), dx=(b[0]-a[0])/L, dz=(b[1]-a[1])/L;
    const point=(u,h)=>[a[0]+u*L*dx,h,a[1]+u*L*dz];
    const post=(u,lo,hi,w,d,c,out=0)=>{
      const [x,,z]=point(u,0);
      boxW(sink.W,x+n[0]*out,z+n[1]*out,lo,hi,dx,dz,w/2,d/2,c);
    };
    const bars=observed.type==='bars';
    const base=bars ? y+.56 : y-.04, rise=bars ? 0 : .19;
    const height=u=>top+4*rise*u*(1-u);
    const [v0,v1]=bars ? MB.reja : MB.chapa;
    const count=bars ? 1 : sink.plain ? 4 : 16;
    for(let i=0; i<count; i++){
      const u=i/count, v=(i+1)/count;
      sink.M.quad(point(u,base),point(v,base),point(v,height(v)),point(u,height(u)),
        [n[0],0,n[1]],col,[3*u,v0,3*v,v0,3*v,v1,3*u,v1]);
    }
    if(bars) post(.5,y-.04,base,L,.045,col);
    if(sink.plain) return;
    const edge=col.clone().multiplyScalar(.69);
    for(const u of [.005,.5,.995]) post(u,y,height(u),.043,.08,edge);
    if(bars){
      for(const h of [base,top]) post(.5,h-.036,h+.02,L,.064,edge);
      post(.934,top-.58,top-.32,.26,.124,edge,.035);
    }else{
      const stud=C(0x937763);
      for(let j=0; j<22; j++){
        const u=(j+.5)/22;
        for(const h of [top-.94,top-.21,height(u)-.09]) post(u,h,h+.018,.018,.02,stud,.016);
      }
      if(observed.pillar){
        const u=-.13/L, cap=C(0x233555);
        post(u,y-.02,top+.32,.225,.245,C(0xe4b48a));
        post(u,top+.32,top+.36,.305,.296,C(0xedd7b8));
        for(const [lo,hi,w] of [[.36,.41,.109],[.41,.52,.148],[.52,.62,.065],[.62,.66,.08]])
          post(u,top+lo,top+hi,w,w,cap);
      }
    }
  }

  function escalera(a,b,n,base,top,L,sink){
    const dx=(b[0]-a[0])/L,dz=(b[1]-a[1])/L;
    const tile=C(0x293d80), tread=C(0xa67254), iron=C(0x393834), shade=C(0x71503c);
    const box=(u,depth,y,h,w,d,c)=>boxW(sink.W,a[0]+dx*u-n[0]*depth,a[1]+dz*u-n[1]*depth,
      base+y,base+y+h,dx,dz,w/2,d/2,c);
    if(sink.plain){
      box(L/2,.27,0,top-base,L,.11,shade);
      return;
    }
    // Escalones con contrahuella azul y peldaño de barro cocido, detrás de la verja.
    for(let i=0;i<17;i++){
      const depth=.37+i*.279;
      box(L/2,depth,i*.18,.179,L-.029,.28,tile);
      box(L/2,depth,(i+1)*.18-.029,.032,L-.022,.306,tread);
    }
    box(L/2,5.25,2.96,.14,L,.88,tread);
    const count=Math.ceil(L/.112), height=top-base;
    for(let i=0;i<=count;i++){
      const end=i===0||i===count;
      const u=.019+i*(L-.038)/count;
      box(u,0,0,height-.107,end ? .043 : .019,.037,iron);
    }
    for(const y of [.107,.89,height-.145])box(L/2,0,y,.034,L,.055,iron);
    box(.082,-.036,.898,.127,.106,.043,iron);
    // Abanico de forja en el remate y pasamanos de la escalera. Emitir en
    // el mismo lote de hierro y fábrica, sin mallas por barrote.
    const line=(u,y,v,h,depth,d,r)=>{
      const length=Math.hypot(v-u,h-y,d-depth), sy=(v-u)/length*r, sx=(y-h)/length*r;
      const point=(t,z,Y,s)=>[a[0]+dx*(t+s*sx)-n[0]*z,base+Y+s*sy,a[1]+dz*(t+s*sx)-n[1]*z];
      const front=depth===d;
      const normal=front ? [n[0],0,n[1]] : [-dx,0,-dz];
      const quad=[point(u,depth,y,-1),point(v,d,h,-1),point(v,d,h,1),point(u,depth,y,1)];
      const uv=[0,0,.1,0,.1,.1,0,.1];
      sink.W.quad(...quad,normal,iron,uv);
      sink.W.quad(...quad.reverse(),normal.map(k=>-k),iron,uv);
    };
    const R=L/2-.022,Y=height-.133;
    for(let i=0;i<16;i++){
      const angle=Math.PI*i/16, next=angle+Math.PI/16;
      const u=L/2+R*Math.cos(angle), y=Y+R*.84*Math.sin(angle);
      line(u,y,L/2+R*Math.cos(next),Y+R*.84*Math.sin(next),0,0,.013);
      if(i%2===0 && i)line(L/2,Y,u+.085*Math.cos(angle),y+.085*Math.sin(angle),0,0,.009);
    }
    line(.062,1.04,.062,3.92,.38,4.84,.045);
    for(let i=0;i<=16;i+=4) box(.062,.38+i*.279,.18*(i+1),.87,.028,.028,iron);
  }

  // cancela/portón entre dos puntos de la línea del muro
  // kind: 0 cancela sola, 1 portón de coches (corredera de chapa), 2 puerta peatonal (con buzón y contador al lado)
  function gate(a, b, n, spec, hsh, sink, kind = 0) {
    const ga = gh(a[0], a[1]), gb = gh(b[0], b[1]);
    const fullH = Math.max(spec.H + (spec.low ? (spec.rh || 0.85) : 0), Math.min(totalH(spec), 2.2));   // con seto detrás, la hoja llega a la altura del seto
    const g0 = Math.min(ga, gb), top = Math.max(ga, gb) + Math.min(Math.max(fullH - 0.12, spec.low ? 1.5 : 0, Math.min(fullH, 1.5)), 2.15);   // la hoja, como mínimo, a la altura del muro
    const pa = [a[0] - n[0] * spec.d0, a[1] - n[1] * spec.d0], pb = [b[0] - n[0] * spec.d0, b[1] - n[1] * spec.d0];
    if (!sink && (intrudes(pa,pb) || inside((pa[0]+pb[0])*.5,(pa[1]+pb[1])*.5))) return false;
    const col = spec.gateCol || C(CHAPAS[hsh % CHAPAS.length]);
    const L = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    const reja = spec.gateReja ?? rnd01(hsh, 3) < 0.35;
    const band = reja ? MB.reja : spec.gatePanel ? MB[spec.gatePanel] : MB.chapa;
    const rep = Math.max(1, Math.round(L)), v0 = band[0], v1 = band[1];
    if (sink) {
      if (spec.stairs) return escalera(pa,pb,n,g0,top,L,sink);
      if (spec.observed) return patio(pa,pb,n,spec.observed,g0,top,col,sink);
      sink.M.quad([pa[0], g0 - 0.05, pa[1]], [pb[0], g0 - 0.05, pb[1]], [pb[0], top, pb[1]], [pa[0], top, pa[1]], [n[0], 0, n[1]], col, [0, v0, rep, v0, rep, v1, 0, v1]);
      if (sink.plain) return;
      if (kind === 1 && !reja) {        // portón: guía inferior y marco
        const dx = (pb[0] - pa[0]) / L, dz = (pb[1] - pa[1]) / L, fc = col.clone().multiplyScalar(0.7);
        boxW(sink.W, (pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, top - 0.06, top, dx, dz, L / 2, 0.04, fc);
      }
      if (kind === 2) {   // buzón y contador junto a la puerta peatonal (lado calle)
        const dx = (pb[0] - pa[0]) / L, dz = (pb[1] - pa[1]) / L, sd = rnd01(hsh, 9) < 0.5 ? -1 : 1;
        const ox = sd < 0 ? pa[0] - dx * 0.55 : pb[0] + dx * 0.55, oz = sd < 0 ? pa[1] - dz * 0.55 : pb[1] + dz * 0.55;
        const o = spec.t / 2 + 0.06, x = ox + n[0] * o, z = oz + n[1] * o, g = gh(x, z);
        if (spec.H >= 0.9) boxW(sink.W, x, z, g + 0.35, g + 0.85, dx, dz, 0.22, 0.04, C(0xeeeeea));                 // contador
        const yb = spec.H >= 1.6 ? 1.2 : Math.max(0.45, spec.H - 0.45);
        boxW(sink.W, x + dx * sd * 0.02, z + dz * sd * 0.02, g + yb, g + yb + 0.32, dx, dz, 0.14, 0.06, C(rnd01(hsh, 10) < 0.5 ? 0x3a3c3e : 0xb8b0a0));   // buzón
      }
      return;
    }
    { const sg = [pa[0], pa[1], pb[0], pb[1]]; sg.h = sg.hTotal = top - g0; sg.tipo = kind === 1 ? 'porton' : 'cancela'; if (kind === 1) { sg.nx = n[0]; sg.nz = n[1]; } segs.push(sg); }   // cancela cerrada
    stats.gates++;
  }

  // ── celdas: cada tramo de muro/cancela se apunta en la celda de su primer punto y se rehace al construirla
  const cells = new Map();
  const cellAt = (x, z) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL), k = i * 4099 + j; let c = cells.get(k); if (!c) cells.set(k, c = { k, cx: (i + .5) * CELL, cz: (j + .5) * CELL, jobs: [], tiles: [], walls: null, deco: null }); return c; };
  // el tramo se guarda compacto (coordenadas en Float64Array) con la máscara de tramos omitidos
  const putWall = (B, N, closed, spec) => {
    // vértice del muro sobre el carril de una vía (Catastro y el eje de OSM no casan): se mete hacia dentro de la
    // parcela lo justo (≤ 4,2 m) para dejar paso, sin entrar en la casa; el muro sigue continuo (tramos en diagonal)
    const n = B.length, nsg = closed ? n : n - 1;
    for (let k = 0; k < n; k++) {
      const p = B[k], cx = p[0], cz = p[1];
      const na = N[closed ? (k - 1 + nsg) % nsg : Math.max(0, k - 1)], nb = N[closed ? k % nsg : Math.min(nsg - 1, k)];
      let nx = na[0] + nb[0], nz = na[1] + nb[1]; const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      if (!onLane(cx - nx * spec.d0, cz - nz * spec.d0, 1.7)) continue;
      for (const e of [0.6, 1.2, 1.8, 2.4, 3.0, 3.6, 4.2]) {
        const x = cx - nx * (spec.d0 + e), z = cz - nz * (spec.d0 + e);
        if (inBuilding(x, z)) break;
        if (!onLane(x, z, 1.7)) { B[k] = [cx - nx * e, cz - nz * e]; stats.vshift = (stats.vshift || 0) + 1; break; }
      }
    }
    const mask = wall(B, N, closed, spec, null); if (!mask) return;
    cellAt(B[0][0], B[0][1]).jobs.push([0, Float64Array.from(B.flat()), Float32Array.from(N.flat()), closed, spec, Uint8Array.from(mask)]);
  };
  const unpack = (F, k) => { const o = []; for (let i = 0; i < F.length; i += k) o.push(k === 2 ? [F[i], F[i + 1]] : [F[i]]); return o; };
  const putGate = (a, b, n, spec, hsh, kind = 0) => { if (gate(a, b, n, spec, hsh, null, kind) === false) return; cellAt(a[0], a[1]).jobs.push([1, a, b, n, spec, hsh, kind]); };

  // ── censo: valla real de la parcela (ficha del edificio de la parcela o de los volúmenes que caen dentro) ──
  const HEDGE = C(0x2f4a26), CIPRES = C(0x4a7030), SETO = C(0x557a32);
  const HEXV = v => (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim()) ? C(v.trim()[0] === '#' ? v.trim() : '#' + v.trim()) : null);
  const BLOCK_NOTE = /(tapia|muro|murete|valla|cerca)[^.;]{0,30}bloque|bloque[^.;]{0,25}(tapia|muro|murete|valla)/i;
  const fenceOf = q => {
    const PF = surveyParcel(q.id)?.fence;                 // la ficha de la parcela manda (Las Lomas)
    if (PF && typeof PF === 'object' && PF.type) { const b0 = surveyOf({ id: q.id }), note = surveyParcel(q.id)?.note || ''; return { ...PF, plinth: b0?.plinth, block: /bloque/i.test(note), note, ficha: true }; }
    let F = surveyOf({ id: q.id }), zb = null;
    for (const v of byId.get(q.id) || []) { if (!zb) zb = surveyZone(v.b.id); if (!F?.fence) { const f2 = surveyOf(v.b); if (f2?.fence) F = f2; } }
    const f = F?.fence; if (!f || typeof f !== 'object' || !f.type) return null;
    return { ...f, plinth: F.plinth, block: !!f.block || BLOCK_NOTE.test(F.note || ''), note: F.synth ? '' : F.note || '', znote: zb?.note || '', ficha: true };
  };
  const fenceSpec = (f, H, zoc, cope, calC, hsh) => {
    const h = +f.h > 0 ? Math.min(4, +f.h) : null, col = HEXV(f.color);
    const gateCol = HEXV(f.gateColor) || (f.gate === 'madera' ? C(0x6b4426) : null), gateReja = f.gate ? f.gate === 'forja' : undefined;
    // paños entre pilares y hoja de las cancelas: los del perfil / ficha (panel) o los que cita la nota (lamas,
    // chapa perforada, malla, cañizo…)
    const note = String(f.note || '');
    const PAN = /^(reja|lamas|chapa|perf|balaustre|canizo|malla)$/;
    const panel = PAN.test(f.panel || '') ? f.panel : /balaustr/i.test(note) ? 'balaustre' : /lamas|pal[eé]|madera|tablas/i.test(note) ? 'lamas' : /perforad|celos/i.test(note) ? 'perf' : /malla/i.test(note) ? 'malla' : /chapa/i.test(note) ? 'chapa' : null;
    const gatePanel = PAN.test(f.gatePanel || '') && f.gatePanel !== 'reja' ? f.gatePanel : /lamas/i.test(note) ? 'lamas' : /perforad|malla/i.test(note) ? 'perf' : null;
    // material del muro: el del perfil / ficha (mat) o el de la nota («tapia/murete de ladrillo»); pilares aparte
    const mat = /^(ladrillo|ladrillo_amarillo|bloque|piedra|enfoscado)$/.test(f.mat || '') ? f.mat
      : /(tapia|murete|muro|valla)( bajo| bajos)?( de)? ladrillo/i.test(note) && !f.block ? (/ladrillo (visto )?(amarill|beig|bei)/i.test(note) ? 'ladrillo_amarillo' : 'ladrillo')
      : /(murete|muro|zócalo)( de)? (mampost|piedra)/i.test(note) ? 'piedra' : f.block ? 'bloque' : null;
    const brick = /^ladrillo/.test(mat || ''), block = mat === 'bloque', stone = mat === 'piedra';
    const pilM = f.pil || (/pilar(es|illas)?( de)? ladrillo/i.test(note) ? (/pilar(es)? de ladrillo (visto )?(amarill|beig)/i.test(note) ? 'ladrillo_amarillo' : 'ladrillo') : null);
    // tela de ocultación / brezo / cañizo por dentro de la reja o la malla: el de la ficha (screen) o el de la nota
    const SCR = { tela_verde: ['tela', 0x2f4a30], tela_negra: ['tela', 0x262a28], tela_gris: ['tela', 0x7d8280], tela_marron: ['tela', 0x5a4632], brezo: ['canizo', 0xb09880], canizo: ['canizo', 0xe6d2a6] };
    let scr = SCR[f.screen] ? f.screen : null;
    if (!scr && f.screen !== 'ninguna') {
      const m = note.match(/(tela|lona|ocultaci[oó]n)[^.;]{0,25}?(verde|negr|gris|marr[oó]n)?/i);
      if (m && (f.type === 'malla' || f.type === 'reja_sobre_murete')) { const c = (m[2] || '').toLowerCase(); scr = /negr/.test(c) ? 'tela_negra' : /gris/.test(c) ? 'tela_gris' : /marr/.test(c) ? 'tela_marron' : 'tela_verde'; }
      else if (/brezo/i.test(note)) scr = 'brezo'; else if (/ca[ñn]izo/i.test(note) && f.type !== 'tapia') scr = 'canizo';
    }
    const screen = scr ? { band: SCR[scr][0], col: C(SCR[scr][1]) } : null;
    // trepadora (buganvilla, jazmín, hiedra) asomando por encima: la de la ficha (climber: tipo o probabilidad) o,
    // en una fracción de las parcelas, la que citan las notas de la casa o de la zona
    const CLB = { buganvilla: [LB[1], 0xf2eef0], jazmin: [LB[2], 0xf4f4f0], hiedra: [LB[0], 0x2b4a22] };
    let clk = typeof f.climber === 'string' && CLB[f.climber] ? f.climber : null;
    if (!clk && f.climber !== 'ninguna' && /^(tapia|reja_sobre_murete|malla)$/.test(f.type || 'tapia')) {
      const txt = note + ' ' + (f.znote || ''), cited = /buganvill|jazm[ií]n|hiedra|trepador|enredader|madreselva/i.test(txt);
      const pr = typeof f.climber === 'number' ? f.climber : cited ? 0.32 : 0.1;
      if (rnd01(hsh, 21) < pr) {
        const ks = [/buganvill/i.test(txt) && 'buganvilla', /jazm/i.test(txt) && 'jazmin', /hiedra|enredader/i.test(txt) && 'hiedra'].filter(Boolean);
        const r = rnd01(hsh, 22); clk = ks.length ? ks[Math.floor(r * ks.length)] : r < 0.55 ? 'buganvilla' : r < 0.8 ? 'hiedra' : 'jazmin';
      }
    }
    const climber = clk ? { band: CLB[clk][0], col: C(CLB[clk][1]).multiplyScalar(0.92 + rnd01(hsh, 23) * 0.08), kind: clk } : null;
    const hedgeKind = f.hedgeKind || (/cipr[eé]s|tuya/i.test(note) ? 'cipres' : null);
    const YEL = 0xd9b47c, RED = 0xb8664a;
    const brickC = HEXV(f.matColor) || C(mat === 'ladrillo_amarillo' ? YEL : RED);
    const pilC = /^ladrillo/.test(pilM || '') ? C(pilM === 'ladrillo_amarillo' ? YEL : RED) : HEXV(f.pilColor);
    const base = { seed: hsh, climber, hedgeKind, t: T_STREET, d0: T_STREET / 2 + 0.02, cope: f.cope === 'teja' ? REMATES[0] : f.cope === 'ninguna' ? null : cope, gateCol, gateReja, gatePanel, target: true,
      hedge: f.hedge === true, hedgeH: +f.hedgeH > 0 ? +f.hedgeH : null, block, brick, stone, pilBrick: /^ladrillo/.test(pilM || ''), pilBlock: pilM === 'bloque', pilC, wire: f.wire === true, ficha: true };
    const baseC = HEXV(f.baseColor);
    const pz = typeof f.plinth === 'string' && /^#?[0-9a-f]{6}$/i.test(f.plinth.trim()) ? f.plinth.trim().replace(/^#?/, '#') : null;
    // color de la fábrica: ladrillo y mampostería con su tono (o el de la ficha si es de ese material)
    const matC = c => (brick ? brickC : stone ? (c && c.getHSL({}).l < 0.75 ? c : C(0xb9ad9a)) : c);
    switch (f.type) {
      // con baseColor: color = reja, baseColor = murete; sin él (fichas del casco): color = murete
      case 'reja_sobre_murete': {   // murete (≈1 m) con paños entre pilares de obra que llegan a la altura total
        const hh = h || 1.8, m = +f.baseH > 0 ? Math.min(1.6, +f.baseH) : Math.max(0.45, Math.min(1.15, hh * 0.55));
        const pn = panel || (gateReja === false && /chapa/.test(f.gate || '') && !baseC ? 'chapa' : 'reja');
        return { ...base, H: m, zoc: null, low: true, rh: Math.max(0.4, hh - m), cal: matC(baseC || col || calC), iron: (baseC && col) || HEXV(f.gateColor) || C(0x1e1f21), target: false, pil: f.pil === false ? false : hh >= 1.3 || !!pilM, posts: f.pil === false, panel: pn, screen };   // pil: false = sin pilares de obra (postes)
      }
      case 'parque': {   // valla baja de parque (barandilla de madera o malla baja), con pasos abiertos cada ~25 m
        const hh = h || 0.9; return { ...base, H: 0.05, zoc: null, cope: null, low: true, rh: hh - 0.05, cal: C(0x8a8478), iron: col || C(0x7a5a3a), target: false, panel: /^(malla|reja|lamas)$/.test(f.panel || '') ? f.panel : 'lamas', pil: false, posts: true, screen: null, climber: null, tipo: 'valla_parque', open: 25 };
      }
      case 'malla': { const hh = h || 1.6; return { ...base, H: +f.baseH > 0 ? +f.baseH : 0.35, zoc: null, cope: null, low: true, rh: Math.max(0.5, hh - (+f.baseH || 0.35)), cal: matC(baseC || calC), iron: col || C(0x5d6b5c), target: false, panel: /^(perf|reja|lamas|canizo)$/.test(f.panel || '') ? f.panel : 'malla', pil: !!pilM, posts: !pilM, screen }; }
      case 'seto':                                        // con baseColor: murete y seto detrás
        if (baseC || mat) return { ...base, H: +f.baseH > 0 ? +f.baseH : 0.6, zoc: null, cal: matC(baseC || calC), hedge: true, hedgeH: h || 1.8, hedgeC: col && col.getHSL({}).l < 0.4 ? col : null, target: false, pil: !!pilM };
        return { ...base, t: 0.7, d0: 0.37, H: h || 1.5, zoc: null, cope: null, cal: col || C(0x3c5a2c), target: false, hedge: true, hedgeOnly: true, hedgeH: h || 1.5, hedgeC: col && col.getHSL({}).l < 0.4 ? col : null, climber: null };
      default: return { ...base, H: h || H, zoc: baseC ? baseC : pz, cal: matC(brick && !col ? brickC : col || calC), pil: block || !!pilM || (h || H) >= 1.5, pilS: block ? 3.2 : 4.2 };   // tapia (baseColor = zócalo)
    }
  };

  // ── tapias por parcela ──
  const DBG = typeof location !== 'undefined' && /[?&]dbgtapias=1/.test(location.search) ? (window.__tapiasDbg = []) : null;   // depuración
  const CLS_NONE = 0, CLS_STREET = 1, CLS_LOW = 2, CLS_MED = 3;
  // Dos pasadas: (1) clasificación de las piezas de ~1 m de TODOS los linderos; (2) por parcela, se resuelven las
  // medianeras que cada parcela espera que dibuje la vecina (si la vecina no la dibuja, la dibuja ésta), se ajustan
  // los encuentros con las fachadas al centímetro y se trazan los tramos. El cerramiento queda continuo: los únicos
  // huecos son las cancelas (cerradas, con colisión).
  const W_NONE = 0, W_FAC = 1, W_MEDO = 2, W_PASS = 3;   // otra causa, fachada, la vecina, paso público
  // ¿el lindero en (x,z) lo cierra una fachada? (edificio sobre él, o a ≤ 0,45 m a uno u otro lado, en la normal)
  const facadeAt = (x, z, nx, nz) => !!(inBuilding(x, z) || inBuilding(x - nx * 0.45, z - nz * 0.45) || inBuilding(x + nx * 0.45, z + nz * 0.45));
  const allPcs = new Array(parcels.length);
  parcels.forEach((q, pi) => {
    if (!eligible[pi]) return;
    const ring = q.p, nE = ring.length, s = areaOf(ring) > 0 ? 1 : -1;
    const vacant = eligible[pi] >= 3, bigP = eligible[pi] === 2;
    const houses = bigP ? (byId.get(q.id) || []).filter(v => v.b.use === 'residential').map(v => ({ bb: bbox(v.p) })) : null;
    // piezas de ~1 m a lo largo del contorno
    const pcs = [];
    for (let i = 0; i < nE; i++) {
      const A = ring[i], B = ring[(i + 1) % nE], dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      const nx = s * dz / L, nz = -s * dx / L, k = Math.max(1, Math.round(L / PIECE));
      for (let j = 0; j < k; j++) {
        const tm = (j + 0.5) / k, mx = A[0] + dx * tm, mz = A[1] + dz * tm;
        let cls = CLS_NONE, why = W_NONE, nb = -1;
        if (Math.abs(mx) > lim || Math.abs(mz) > lim) cls = CLS_NONE;          // borde del recorte: no se sabe qué hay fuera
        // Examinar el lado INTERIOR de la parcela: en una finca mixta queda libre
        // el frente del parque, sin abrir el jardín de la casa que linda con él.
        else if (onPath(mx, mz) || (eligible[pi] !== 4 && inOpen(mx - nx * 1.2, mz - nz * 1.2, true))) why = W_PASS;
        else if (vacant && !nearAxis(mx + nx * 3, mz + nz * 3, 7)) cls = CLS_NONE;           // solar: solo el frente a la calle
        else if (bigP && !houses.some(v => { const b = v.bb; return mx > b[0] - NEAR_HOUSE && mx < b[2] + NEAR_HOUSE && mz > b[1] - NEAR_HOUSE && mz < b[3] + NEAR_HOUSE; })) cls = CLS_NONE;
        else if (facadeAt(mx, mz, nx, nz)) why = W_FAC;
        else {
          const o1 = parcelAt(mx + nx * 0.6, mz + nz * 0.6, pi), o2 = parcelAt(mx + nx * 1.4, mz + nz * 1.4, pi);
          if (o1 < 0 && o2 < 0) {
            // fachada justo detrás (jardín delantero): murete con reja
            let low = false;
            for (const d of [1.2, 2.2, 3.4, 4.6]) if (inBuilding(mx - nx * d, mz - nz * d)) { low = true; break; }
            cls = low ? CLS_LOW : CLS_STREET;
          } else {
            nb = o1 >= 0 ? o1 : o2;
            // al otro lado, otra parcela: si es un camino (parcela sin casa sobre el eje de una vía), frente a la calle
            const road = !isEl(nb) && eligible[nb] < 3 && nearAxis(mx + nx * 3, mz + nz * 3, bigP || vacant ? 6 : 4.5);
            // medianera: una sola vez por pareja (la dibuja la de índice menor; si ésa no lo hace, la otra: 2.ª pasada)
            if (road) cls = CLS_STREET;
            else if (bigP || vacant) cls = CLS_NONE;
            else if (isEl(nb) && nb < pi) why = W_MEDO;
            else cls = CLS_MED;
          }
        }
        pcs.push({ e: i, t0: j / k, t1: (j + 1) / k, cls, why, nb, A, B, n: [nx, nz], L });
      }
    }
    allPcs[pi] = pcs;
  });
  // ¿la parcela nb cierra (con cualquier muro) el punto (x,z) de su lindero?
  const drawnBy = (nb, x, z) => {
    const P = allPcs[nb]; if (!P) return false;
    for (const pc of P) {
      if (pc.cls === CLS_NONE) continue;
      const ax = pc.A[0] + (pc.B[0] - pc.A[0]) * pc.t0, az = pc.A[1] + (pc.B[1] - pc.A[1]) * pc.t0, bx = pc.A[0] + (pc.B[0] - pc.A[0]) * pc.t1, bz = pc.A[1] + (pc.B[1] - pc.A[1]) * pc.t1;
      if (segDist(x, z, { ax, az, bx, bz }).d < 0.6) return true;
    }
    return false;
  };
  // medianeras que la vecina no dibuja (vecina grande, solar, o lindero que ella ve como fachada / calle): las pone ésta
  parcels.forEach((q, pi) => {
    const pcs = allPcs[pi]; if (!pcs) return;
    for (const pc of pcs) {
      if (pc.why !== W_MEDO) continue;
      const tm = (pc.t0 + pc.t1) / 2, x = pc.A[0] + (pc.B[0] - pc.A[0]) * tm, z = pc.A[1] + (pc.B[1] - pc.A[1]) * tm;
      if (!drawnBy(pc.nb, x, z)) pc.res = 1;       // se marca aparte: drawnBy de otras parcelas lee cls de la 1.ª pasada
    }
  });
  for (const pcs of allPcs) if (pcs) for (const pc of pcs) if (pc.res) pc.cls = CLS_MED;

  // Solo linderos a la calle. No crear un cerramiento por tener dirección.
  const fronts = [];
  for (const pcs of allPcs) if (pcs) {
    for (const {A:a,B:c,cls} of pcs) {
      if ((cls === CLS_STREET || cls === CLS_LOW) && fronts.at(-1)?.a !== a)
        fronts.push({a,c,len:Math.hypot(c[0]-a[0],c[1]-a[1])});
    }
  }
  const measured = new Map(), gateAddresses = new Set();
  for (const [front,m] of matchEntrances(fronts,town.addresses)) if (m) measured.set(front.a,m);

  // No retirar una tapia hasta que la cancela haya pasado los controles
  // de calzada y tenga colisión. Una sola hoja aunque haya dos linderos.
  const pasos=new Map();
  for(const {ids,a,b} of escalerasArriaga){
    if(!ids.every((id,i)=>town.buildings.find(o=>o.id===id)?.parts.some(part=>part.p.some(
      ([x,z])=>Math.hypot(x-[a,b][i][0],z-[a,b][i][1])<.04)))) continue;
    const w=Math.hypot(b[0]-a[0],b[1]-a[1]), n=[(b[1]-a[1])/w,(a[0]-b[0])/w];
    const before=segs.length;
    putGate(a,b,n,{stairs:true,H:2.08,d0:.081,gateReja:true,t:T_STREET},0);
    if(segs.length>before)for(const id of ids)pasos.set(id,{x:(a[0]+b[0])/2,z:(a[1]+b[1])/2,w,n});
  }

  parcels.forEach((q, pi) => {
    const pcs = allPcs[pi]; if (!pcs) return;
    allPcs[pi] = null;
    const nE = q.p.length;
    const hsh = hashStr(q.id);
    const H = 2.2 + rnd01(hsh, 1) * 0.4;
    const zoc = ZOCALOS[hsh % ZOCALOS.length], cope = REMATES[(hsh >>> 3) % REMATES.length];
    const calC = C(CAL).multiplyScalar(0.97 + rnd01(hsh, 2) * 0.03);
    const vacant = eligible[pi] === 3, bigP = eligible[pi] === 2;
    const fence = eligible[pi] === 4 ? fenceOf(q) || { type: 'ninguna' } : vacant ? (fenceOf(q) || { type: 'malla', color: rnd01(hsh, 4) < 0.8 ? '#2f5a34' : '#8a9094', h: 1.8 + rnd01(hsh, 5) * 0.3, baseH: 0.12, gate: 'ninguna', ficha: true,
      screen: rnd01(hsh, 6) < 0.3 ? 'tela_verde' : 'ninguna', climber: 'ninguna', note: '' }) : fenceOf(q);   // censo casa a casa: tipo, color y cancela reales de la valla a la calle
    if (DBG) DBG.push({ id: q.id, el: eligible[pi], fence, c: q.p[0] });
    const np = pcs.length; if (!np) return;
    // limpieza: piezas sueltas de 1 m rodeadas de otra clase
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < np; i++) {
      const a = pcs[(i - 1 + np) % np].cls, b = pcs[(i + 1) % np].cls;
      // nunca se quita un trozo de muro (dejaría un hueco): solo se rellenan piezas sueltas o se igualan clases
      const c = pcs[i].cls;
      if (pcs[i].why !== W_PASS && a === b && a !== CLS_NONE && c !== a && (c !== CLS_NONE || (a !== CLS_MED && pcs[i].why !== W_MEDO))) pcs[i].cls = a;
    }
    // encuentro con la fachada: el muro entra en la pieza de fachada hasta donde empieza el edificio (bisección al
    // centímetro) y 0,2 m más, así que muro y fachada se solapan y no queda rendija
    {
      const out = [];
      const fac = (pc, t) => facadeAt(pc.A[0] + (pc.B[0] - pc.A[0]) * t, pc.A[1] + (pc.B[1] - pc.A[1]) * t, pc.n[0], pc.n[1]);
      const edge = (pc, ta, tm) => {     // primer t (desde ta hacia tm) en que hay fachada
        if (fac(pc, ta)) return ta;
        let lo = ta, hi = tm; for (let it = 0; it < 9; it++) { const m = (lo + hi) / 2; if (fac(pc, m)) hi = m; else lo = m; }
        return hi;
      };
      for (let i = 0; i < np; i++) {
        const pc = pcs[i];
        if (pc.cls !== CLS_NONE || pc.why !== W_FAC) { out.push(pc); continue; }
        const pv = pcs[(i - 1 + np) % np], nx = pcs[(i + 1) % np], tm = (pc.t0 + pc.t1) / 2, ext = 0.2 / pc.L;
        let a = pc.t0, b = pc.t1;
        if (pv.cls !== CLS_NONE) { const t = Math.min(tm, edge(pc, pc.t0, tm) + ext); if (t > pc.t0 + 1e-4) { out.push({ ...pc, t1: t, cls: pv.cls }); a = t; } }
        let tail = null;
        if (nx.cls !== CLS_NONE) { const t = Math.max(a, edge(pc, pc.t1, tm) - ext); if (t < pc.t1 - 1e-4) { tail = { ...pc, t0: t, cls: nx.cls }; b = t; } }
        if (b > a + 1e-4) out.push({ ...pc, t0: a, t1: b });
        if (tail) out.push(tail);
      }
      pcs.length = 0; pcs.push(...out);
    }
    const np2 = pcs.length;
    if (DBG) DBG[DBG.length - 1].pcs = pcs.map(p => [+(p.A[0] + (p.B[0] - p.A[0]) * p.t0).toFixed(2), +(p.A[1] + (p.B[1] - p.A[1]) * p.t0).toFixed(2), +(p.A[0] + (p.B[0] - p.A[0]) * p.t1).toFixed(2), +(p.A[1] + (p.B[1] - p.A[1]) * p.t1).toFixed(2), p.cls, p.why]);
    // tramos (runs) de la misma clase, empezando en un cambio
    let st = 0; while (st < np2 && pcs[st].cls === pcs[(st - 1 + np2) % np2].cls) st++;
    const allSame = st === np2; if (allSame) st = 0;
    const runs = []; let cur = null;
    for (let k = 0; k < np2; k++) {
      const pc = pcs[(st + k) % np2];
      if (!cur || pc.cls !== cur.cls) { cur = { cls: pc.cls, pcs: [] }; runs.push(cur); }
      cur.pcs.push(pc);
    }
    for (const run of runs) {
      if (run.cls === CLS_NONE) continue;
      // tramos rectos por arista del lindero
      const straights = [];
      for (const pc of run.pcs) {
        const last = straights[straights.length - 1];
        if (last && last.e === pc.e) last.t1 = pc.t1; else straights.push({ e: pc.e, t0: pc.t0, t1: pc.t1, A: pc.A, B: pc.B, n: pc.n });
      }
      const len = st => Math.hypot(st.B[0] - st.A[0], st.B[1] - st.A[1]) * (st.t1 - st.t0);
      const total = straights.reduce((a, st) => a + len(st), 0);
      if (total < 0.1) continue;                 // (antes 0,8 m: dejaba rendijas junto a las esquinas)
      const closed = allSame && runs.length === 1;
      const nave=run.cls!==CLS_MED ? patiosNave.get(q.id) : null;
      if(nave?.datos.dos)continue; // dos portones, explanada abierta en todo el frente
      // En la primera nave de Umbrete el portón recto abarca tres tramos
      // de lindero consecutivos. Conservar el resto del chaflán.
      if(nave?.datos.numero===38){
        const k=straights.findIndex(s=>Math.hypot(s.A[0]+1200.24,s.A[1]-375.85)<.02);
        const fin=straights[k+2];
        if(k>=0 && fin && straights[k].t0===0 && fin.t1===1 &&
           Math.hypot(fin.B[0]+1197.51,fin.B[1]-371.43)<.02){
          const A=straights[k].A,B=fin.B,L=Math.hypot(B[0]-A[0],B[1]-A[1]);
          straights.splice(k,3,{A,B,t0:0,t1:1,n:[(B[1]-A[1])/L,(A[0]-B[0])/L]});
        }
      }
      if (fence && fence.type === 'ninguna' && run.cls !== CLS_MED) continue;
      const street = run.cls === CLS_STREET || (fence && run.cls === CLS_LOW);
      let spec = run.cls === CLS_MED ? { t: T_MED, d0: 0, H: H_MED, zoc: null, cope: null, cal: calC.clone().multiplyScalar(0.97), med: true }
        : fence ? fenceSpec(fence, H, zoc, cope, calC, hsh)
        : run.cls === CLS_LOW ? { t: T_STREET, d0: T_STREET / 2 + 0.02, H: H_LOW, zoc, cope, low: true, cal: calC, iron: C(CHAPAS[hsh % CHAPAS.length]) }
          : { t: T_STREET, d0: T_STREET / 2 + 0.02, H, zoc, cope, cal: calC, target: true, seed: hsh, climber: rnd01(hsh, 21) < 0.06 ? { band: LB[1], col: C(0xf2eef0), kind: 'buganvilla' } : null };
      // lindero del Catastro encima de la calzada (el eje de la vía y la parcela no casan): en vez de quitar la valla,
      // se mete en la parcela lo justo para dejar paso (hasta 3,6 m), si no topa con la casa
      if (run.cls !== CLS_MED) {
        const onRun = (d, test) => straights.some(st => { const L = len(st), k = Math.max(1, Math.ceil(L / 1.5)); for (let j = 0; j <= k; j++) { const t = st.t0 + (st.t1 - st.t0) * j / k, x = st.A[0] + (st.B[0] - st.A[0]) * t - st.n[0] * d, z = st.A[1] + (st.B[1] - st.A[1]) * t - st.n[1] * d; if (test(x, z, st)) return true; } return false; });
        if (onRun(spec.d0, (x, z) => onLane(x, z, 1.7))) {
          for (const sh of [1.2, 2.4, 3.6]) {
            const d = spec.d0 + sh;
            if (onRun(d, (x, z) => onLane(x, z, 1.7))) continue;
            if (onRun(d, (x, z, st) => inBuilding(x, z) || inBuilding(x - st.n[0] * 0.5, z - st.n[1] * 0.5))) break;
            spec = { ...spec, d0: d }; stats.shifted = (stats.shifted || 0) + 1; break;
          }
        }
      }
      if (pasos.has(q.id)) spec.paso=pasos.get(q.id);
      if (DBG) spec = { ...spec, pid: q.id };
      stats[run.cls === CLS_MED ? 'med' : run.cls === CLS_LOW ? 'low' : 'street'] += total;
      // ¿cancela? en tramos largos a calle
      let gateAt = -1, gw = 0, gt = 0, pair = false;
      const wantGate = fence ? fence.gate && fence.gate !== 'ninguna' : true;
      let layout;
      if(nave){
        const col=C(nave.datos.metal);
        spec={t:T_STREET,d0:spec.d0,H:.71,rh:.72,low:true,cal:C(0x9f988b),
          cope:C(0xbcb7a9),iron:col,gateCol:col,gateReja:true};
        for(let i=0;i<straights.length;i++){
          const vado=entradaNave(nave,straights[i]);
          if(!vado)continue;
          layout=vado; gateAt=i; gw=vado.width;
          break;
        }
      }
      const observed = puertasPatio[q.id];
      if (observed && street && spec.d0 < .5) {
        const [x,z,bearing,width]=observed.at, a=bearing*Math.PI/180;
        const i=straights.findIndex(st=>{
          const t=(st.t0+st.t1)/2;
          return Math.abs(len(st)-width)<.06 && st.n[0]*Math.sin(a)-st.n[1]*Math.cos(a)>.999 &&
            Math.hypot(st.A[0]+t*(st.B[0]-st.A[0])-x,st.A[1]+t*(st.B[1]-st.A[1])-z)<.08;
        });
        if(i>=0){
          const bars=observed.type==='bars';
          gateAt=i; gw=len(straights[i])-.26; layout={center:len(straights[i])/2};
          spec={observed, t:T_STREET, d0:spec.d0, H:bars ? 2.12 : 2.25, cal:bars ? calC : C(0xdda98b),
            gateCol:C(bars ? 0x515354 : 0x382a26), gateReja:bars};
        }
      }
      if (!nave && !layout && wantGate && run.cls !== CLS_MED && spec.d0 < .5) {
        for (let i=0; i<straights.length; i++) {
          const st = straights[i], m = measured.get(st.A);
          if (!m || gateAddresses.has(m.a)) continue;
          const place = gateLayout(len(st),m.t-st.t0*m.f.len,!!fence?.ficha);
          if (!place) continue;
          layout = place; gateAt = i; gw = place.width; pair = place.carFirst !== null;
          break;
        }
      }
      if (!nave && !layout && street && wantGate && total >= (fence?.gate ? 3 : 6.5)) {
        gw = rnd01(hsh, 5) < 0.45 ? 1.1 : 2.8;
        let best = -1, bl = 0;
        straights.forEach((st, i) => { const l = len(st); if (l >= gw + 1.4 && l > bl) { bl = l; best = i; } });
        if (best < 0 && fence?.gate) { gw = 1.0; straights.forEach((st, i) => { const l = len(st); if (l >= gw + 1.0 && l > bl) { bl = l; best = i; } }); }
        if (best >= 0) { gateAt = best; gt = 0.3 + rnd01(hsh, 6) * 0.4; }
        // fichas del censo: casi todas las parcelas tienen portón de coches y puerta peatonal separados
        if (fence?.ficha && fence.gate !== 'ninguna' && best >= 0 && len(straights[best]) >= 4.35 + 1.6) { pair = true; gw = 4.35; }
      }
      // polilíneas (se parten en la cancela)
      const lines = []; let Bp = [], Np = [];
      const pt = (st, t) => [st.A[0] + (st.B[0] - st.A[0]) * t, st.A[1] + (st.B[1] - st.A[1]) * t];
      const pushRange = (st, ta, tb) => {
        const L = Math.hypot(st.B[0] - st.A[0], st.B[1] - st.A[1]) * (tb - ta), k = Math.max(1, Math.ceil(L / SEG - 1e-6));
        if (!Bp.length) Bp.push(pt(st, ta));
        for (let j = 1; j <= k; j++) { Bp.push(pt(st, ta + (tb - ta) * j / k)); Np.push(st.n); }
      };
      straights.forEach((st, i) => {
        if (i !== gateAt) {
          if (Bp.length && i > 0) {   // esquina: el punto final del anterior es el inicial de éste
            const p = pt(st, st.t0), l = Bp[Bp.length - 1];
            if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 0.05) { lines.push([Bp, Np]); Bp = []; Np = []; }
          }
          pushRange(st, st.t0, st.t1); return;
        }
        const Lst = len(st), span = st.t1 - st.t0;
        const center = layout?.center ?? (gt * (Lst - gw - 1.4) + .7 + gw / 2);
        const c = st.t0 + span * center / Lst;
        const ga = c - span * (gw / 2) / Lst, gb = c + span * (gw / 2) / Lst;
        pushRange(st, st.t0, ga); lines.push([Bp, Np]); Bp = []; Np = [];
        const firstSeg = segs.length;
        if (pair) {                      // portón de coches + pilar + puerta peatonal
          const f1 = span / Lst, ord = layout?.carFirst ?? (rnd01(hsh, 8) < 0.5);
          const wA = ord ? 2.9 : 1.0, ta = ga + wA * f1, tb = ta + 0.45 * f1;
          putGate(pt(st, ga), pt(st, ta), st.n, spec, hsh + i, ord ? 1 : 2);
          putWall([pt(st, ta), pt(st, tb)], [st.n], false, spec);
          putGate(pt(st, tb), pt(st, gb), st.n, spec, hsh + i + 7, ord ? 2 : 1);
        } else if(!nave?.datos.abierto)putGate(pt(st, ga), pt(st, gb), st.n, spec, hsh + i, gw < 2 ? 2 : 1);
        if (layout && !spec.observed && segs.slice(firstSeg).some(s => s.tipo === 'cancela')) gateAddresses.add(measured.get(st.A).a);
        Bp.push(pt(st, gb)); pushRange(st, gb, st.t1);
      });
      if (Bp.length > 1) lines.push([Bp, Np]);
      for (const [Bl, Nl] of lines) {
        if (Bl.length < 2) continue;
        const isClosed = closed && lines.length === 1;
        if (isClosed) { Bl.pop(); }
        putWall(Bl, Nl, isClosed, spec);
      }
    }
  });


  // ── soportes para azulejos: fachadas a calle (y tapias a calle) ──
  let tGrid = new Grid(8);
  for (const e of edges) {
    const mx = (e.ax + e.bx) / 2 + e.nx * 0.5, mz = (e.az + e.bz) / 2 + e.nz * 0.5;
    if (inBuilding(mx, mz)) continue;
    e.pub = parcelAt(mx + e.nx * 0.4, mz + e.nz * 0.4) < 0;
    tGrid.add(Math.min(e.ax, e.bx), Math.min(e.az, e.bz), Math.max(e.ax, e.bx), Math.max(e.az, e.bz), e);
  }
  for (const e of facadeTargets) { e.pub = true; tGrid.add(Math.min(e.ax, e.bx), Math.min(e.az, e.bz), Math.max(e.ax, e.bx), Math.max(e.az, e.bz), e); }
  // punto de colocación válido sobre el soporte e en el parámetro t
  const spot = (e, t, half) => {
    const m = half / e.L; if (m * 2 >= 1) return null;
    t = Math.min(1 - m, Math.max(m, t));
    const x = e.ax + (e.bx - e.ax) * t, z = e.az + (e.bz - e.az) * t;
    if (inBuilding(x + e.nx * 0.3, z + e.nz * 0.3)) return null;
    return { x, z, t };
  };
  const yOn = (e, x, z, hWanted, hh) => {
    const g = gh(x + e.nx * 0.5, z + e.nz * 0.5);
    if (e.kind === 't') return Math.min(g + hWanted, gh(x, z) + e.H - hh - 0.12);
    return Math.min(Math.max(g, e.v.b.g1) + hWanted, e.v.top - hh - 0.15);
  };
  function tile(B, e, x, z, y, w, h, uv) {
    if (B === null) {
      const item = [null, { nx: e.nx, nz: e.nz }, x, z, y, w, h, uv, tile.kind];
      cellAt(x, z).tiles.push(item);
      return item;
    }
    const off = 0.02, rx = e.nz, rz = -e.nx;     // derecha vista desde la calle
    const cx = x + e.nx * off, cz = z + e.nz * off;
    const p = (a, b) => [cx + rx * a, y + b, cz + rz * a];
    const [u0, u1, v0, v1] = uv;
    B.quad(p(-w / 2, -h / 2), p(w / 2, -h / 2), p(w / 2, h / 2), p(-w / 2, h / 2), [e.nx, 0, e.nz], WHITE, [u0, v0, u1, v0, u1, v1, u0, v1]);
  }
  const WHITE = new THREE.Color(1, 1, 1);

  // ── números de portal ──
  const numberPlates = new WeakMap();
  let addrs = [], seenA = [];
  for (const a of town.addresses || []) {
    if (!a.n || !a.p) continue;
    if (seenA.some(o => o.n === a.n && o.s === a.s && Math.hypot(o.p[0] - a.p[0], o.p[1] - a.p[1]) < 3)) continue;
    seenA.push(a);
    let best = null, bs = 1e9;
    for (const e of tGrid.near(a.p[0], a.p[1], 6, tmp)) {
      if (e.kind === 't' && e.H < 1.9) continue;
      const { d, t } = segDist(a.p[0], a.p[1], e);
      if (d > 6) continue;
      const sc = d + (e.pub ? 0 : 2.5) + (e.kind === 't' ? 0.5 : 0);
      if (sc < bs) { const sp = spot(e, t, 0.15); if (sp) { bs = sc; best = { e, sp }; } }
    }
    if (best) addrs.push({ address: a, n: a.n, ...best });
  }
  let numMat = null;
  if (addrs.length) {
    const atlas = makeAtlas([...new Set(addrs.map(a => a.n))].sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b)), 96, 96, drawNumber);
    tile.kind = 0;
    for (const a of addrs) {
      const { e } = a;
      let sp = a.sp;
      const casa = e.kind === 'b' && matchCasa(e.v.b.id,(e.ax+e.bx)/2,(e.az+e.bz)/2,e.nx,e.nz,e.L);
      const front = casa ? {bays:casa.bays.filter(b=>b[3]<3),margin:.245,edge:casa.posts ? .36 : casa.pipe ? .26 : .14}
        : e.kind === 'b' && e.L > 4 && storefront(e.v.b.id);
      if (front) {
        const forward = (e.bx-e.ax)*e.nz-(e.bz-e.az)*e.nx > 0;
        const u = numberOnWall(front,forward ? sp.t : 1-sp.t,e.L);
        if (u !== undefined) sp = spot(e,forward ? u : 1-u,.12) || sp;
      }
      const item = tile(null, e, sp.x, sp.z, yOn(e, sp.x, sp.z, 2.1, 0.09), 0.18, 0.18, atlas.uv.get(a.n));
      if (!front && e.kind === 'b' && a.address.k === 'e') numberPlates.set(a.address, {
        nx: e.nx, nz: e.nz, move(x,z) { item[2] = x; item[3] = z; },
      });
    }
    numMat = new THREE.MeshStandardMaterial({ map: atlas.tex, roughness: 0.3, metalness: 0.02 });
  }

  // ── placas de calle en esquinas ──
  const roads = (town.roads || []).filter(r => r.p && r.p.length >= 2);
  const nodeKey = p => Math.round(p[0] * 10) + ',' + Math.round(p[1] * 10);
  let nodeRoads = new Map();
  roads.forEach((r, i) => { for (const p of r.p) { const k = nodeKey(p); let a = nodeRoads.get(k); if (!a) nodeRoads.set(k, a = new Set()); a.add(i); } });
  const SKIPK = /footway|cycleway|path|track|steps/;
  let plates = [];
  roads.forEach((r, ri) => {
    if (!r.n || SKIPK.test(r.k)) return;
    r.p.forEach((P, vi) => {
      const others = [...nodeRoads.get(nodeKey(P))].filter(j => j !== ri && roads[j].n !== r.n && !SKIPK.test(roads[j].k));
      if (!others.length) return;
      // dirección de la calle desde la esquina, hacia dentro (una por cada sentido si es vértice intermedio)
      const dirs = [];
      if (vi < r.p.length - 1) dirs.push(r.p[vi + 1]);
      if (vi > 0) dirs.push(r.p[vi - 1]);
      for (const Q of dirs) {
        let dx = Q[0] - P[0], dz = Q[1] - P[1]; const l = Math.hypot(dx, dz); if (l < 0.5) continue; dx /= l; dz /= l;
        const side = [null, null];
        for (const e of tGrid.near(P[0], P[1], 16, tmp)) {
          if (!e.pub || (e.kind === 't' && e.H < 1.9)) continue;
          const ex = (e.bx - e.ax) / e.L, ez = (e.bz - e.az) / e.L;
          if (Math.abs(ex * dx + ez * dz) < 0.85) continue;     // fachada paralela a la calle
          const { t } = segDist(P[0], P[1], e);
          const sp = spot(e, t, 0.45); if (!sp) continue;
          const vx = sp.x - P[0], vz = sp.z - P[1];
          const along = vx * dx + vz * dz, lat = dx * vz - dz * vx;
          if (along < -2 || along > 14 || Math.abs(lat) < 1.5 || Math.abs(lat) > 14) continue;
          // la fachada mira hacia el eje de la calle
          const toAxis = lat > 0 ? [dz, -dx] : [-dz, dx];
          if (e.nx * toAxis[0] + e.nz * toAxis[1] < 0.8) continue;
          const sc = Math.hypot(vx, vz) + (e.kind === 't' ? 1.5 : 0), sd = lat > 0 ? 0 : 1;
          if (!side[sd] || sc < side[sd].sc) side[sd] = { e, sp, sc };
        }
        for (const c of side) {
          if (!c) continue;
          if (plates.some(o => o.n === r.n && Math.hypot(o.sp.x - c.sp.x, o.sp.z - c.sp.z) < 12)) continue;
          // otra placa (de la otra calle de la esquina) en el mismo sitio: se desplaza a lo largo del muro
          const clash = sp => plates.some(o => Math.hypot(o.sp.x - sp.x, o.sp.z - sp.z) < 0.75 && Math.abs(o.y - yOn(c.e, sp.x, sp.z, 2.8, 0.175)) < 0.4);
          if (clash(c.sp)) {
            let ok = null;
            for (const dt of [0.75, -0.75, 1.5, -1.5]) { const sp = spot(c.e, c.sp.t + dt / c.e.L, 0.45); if (sp && !clash(sp)) { ok = sp; break; } }
            if (!ok) continue; c.sp = ok;
          }
          plates.push({ n: r.n, ...c, y: yOn(c.e, c.sp.x, c.sp.z, 2.8, 0.175) });
        }
      }
    });
  });
  let plateMat = null;
  if (plates.length) {
    // 256×150 px por placa (≈ 430 px/m): el atlas de todo el término cabe sin reescalar (antes 1920×10752 → 64 MB en la GPU)
    const atlas = makeAtlas([...new Set(plates.map(p => p.n))], 256, 150, drawPlate);
    tile.kind = 1;
    for (const p of plates) tile(null, p.e, p.sp.x, p.sp.z, p.y, 0.6, 0.35, atlas.uv.get(p.n));
    plateMat = new THREE.MeshStandardMaterial({ map: atlas.tex, roughness: 0.3, metalness: 0.02 });
  }

  // ── el trazado ya está hecho: se sueltan los índices de la planificación (el cierre de update los retendría)
  pGrid = parts = bGrid = eGrid = edges = byId = eligible = dGrid = aGrid = tGrid = seenA = facadeTargets = null;
  const nAddr = addrs.length, nPlates = plates.length; addrs = plates = nodeRoads = null;

  // ── geometría por celdas ──
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, map: stuccoTex(), roughness: 0.93, metalness: 0 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, map: metalTex(), roughness: 0.55, metalness: 0.35, alphaTest: 0.45, side: THREE.DoubleSide });
  // Al reducir la textura, el alfa medio de una malla representa su cobertura.
  // El mismo umbral para todos los píxeles haría desaparecer el paño o lo volvería opaco.
  metalMat.alphaToCoverage = !!opt.msaa;
  // Sin multisampling, mezclar solo la malla de alambre. Los portones y
  // las telas opacas conservan el búfer de profundidad y las sombras.
  const wireMat = opt.msaa ? null : new THREE.MeshStandardMaterial({
    vertexColors:true, map:metalMat.map, transparent:true, depthWrite:false,
    alphaTest:.02, side:THREE.DoubleSide, roughness:.74, forceSinglePass:true,
  });
  if (opt.msaa) metalMat.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', 'if (diffuseColor.a < .025) discard;');
  };
  const leafT = leafTex();
  const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, map: leafT, bumpMap: leafT, bumpScale: .7, roughness: 0.88, metalness: 0 });
  let verts = 0;
  function* buildWalls(c, plain) {
    const sink = { W: new Buf(), M: new Buf(), wire: wireMat ? new Buf() : null, H: new Buf(), plain }; let n = 0;
    for (const j of c.jobs) { if (j[0]) gate(j[1], j[2], j[3], j[4], j[5], sink, j[6]); else wall(unpack(j[1], 2), unpack(j[2], 2), j[3], j[4], sink, j[5]); if (slice()) yield; }
    yield;
    const g = new THREE.Group(); g.name = 'tapias-' + c.k;
    if (sink.W.idx.length) { const uv = sink.W.uv; for (let i = 1; i < uv.length; i += 2) uv[i] *= 0.25; const m = sink.W.mesh(wallMat); m.castShadow = m.receiveShadow = true; m.name = 'tapias-muros'; g.add(m); }
    yield;
    if (sink.wire?.idx.length) {
      const wire = sink.wire.mesh(wireMat);
      wire.name = 'tapias-malla';
      g.add(wire);
    }
    if (sink.M.idx.length) { const m = sink.M.mesh(metalMat); m.castShadow = m.receiveShadow = true; m.name = 'tapias-cancelas'; g.add(m); }
    if (sink.H.idx.length) { const m = sink.H.mesh(leafMat); m.castShadow = m.receiveShadow = true; m.name = 'tapias-setos'; g.add(m); }
    const nv = sink.W.pos.length / 3 + sink.M.pos.length / 3 + sink.H.pos.length / 3 + (sink.wire?.pos.length || 0) / 3;
    // cambio de nivel sin hueco: el nuevo entra y el anterior se suelta en el mismo paso
    if (c.walls) { disposeTree(c.walls); verts -= c.nv; }
    c.nv = nv; verts += nv; c.mode = plain ? 1 : 2; c.want = 0;
    { const cs = (c.d ?? 0) < (LOD && LOD.shadowFar > 0 ? LOD.shadowFar : 60); g.userData.cast = cs; for (const m of g.children) m.castShadow = cs; }
    freeAfterUpload(g); c.walls = g; group.add(g);
  }
  function* buildDeco(c) {
    const B = [new Buf(), new Buf()];
    for (const t of c.tiles) tile(B[t[8]], t[1], t[2], t[3], t[4], t[5], t[6], t[7]);
    const g = new THREE.Group(); g.name = 'tapias-azulejos-' + c.k;
    if (B[0].idx.length) { const m = B[0].mesh(numMat, false); m.receiveShadow = true; m.name = 'numeros-portal'; g.add(m); }
    if (B[1].idx.length) { const m = B[1].mesh(plateMat, false); m.receiveShadow = true; m.name = 'placas-calle'; g.add(m); }
    freeAfterUpload(g); c.deco = g; group.add(g);
    yield;
  }
  const stream = opt.stream;
  const update = (x, z) => {
    for (const c of cells.values()) {
      const d = Math.hypot(Math.max(Math.abs(x - c.cx) - CELL / 2, 0), Math.max(Math.abs(z - c.cz) - CELL / 2, 0));
      c.d = d;
      if (c.jobs.length) {
        // LOD: detalle (pilares, albardilla, zócalo, rejas con tela, setos con volumen, trepadoras, testeros, buzones)
        // en las celdas a menos de LOD.tapias (src/lod.js, según la calidad); más lejos, muro plano
        const near = LOD_T(), m = d < near ? 2 : d < near + 40 && c.mode === 2 ? 2 : 1;   // 40 m de histéresis
        if (d < WALL_R) {
          if (c.mode !== m && c.want !== m) { if (c.want) stream.cancel('tw' + c.k + c.want); c.want = m; stream.request('tw' + c.k + m, d + (m === 2 ? 0 : 20), () => buildWalls(c, m === 1)); }
        } else if (d > WALL_R + DROP) { if (c.want) { stream.cancel('tw' + c.k + c.want); c.want = 0; } if (c.walls) { disposeTree(c.walls); verts -= c.nv; c.walls = null; c.mode = 0; } }
        // sombra proyectada solo en las celdas a menos de LOD.shadowFar (las lejanas solo la reciben)
        if (c.walls) { const cs = d < (LOD && LOD.shadowFar > 0 ? LOD.shadowFar : 60); if (c.walls.userData.cast !== cs) { c.walls.userData.cast = cs; for (const m of c.walls.children) m.castShadow = cs; } }
      }
      if (c.tiles.length) {
        if (d < TILE_R) { if (!c.deco) stream.request('td' + c.k, d + 30, () => buildDeco(c)); }
        else if (d > TILE_R + DROP) { stream.cancel('td' + c.k); if (c.deco) { disposeTree(c.deco); c.deco = null; } }
      }
    }
  };
  if (!stream) for (const c of cells.values()) { for (const it of [buildWalls(c, false), buildDeco(c)]) while (!it.next().done); }

  group.userData.stats = {
    ms: Math.round(performance.now() - t0), streetM: Math.round(stats.street), lowM: Math.round(stats.low), medM: Math.round(stats.med),
    gates: stats.gates, surveyed:gateAddresses.size, shifted: stats.shifted || 0, vshift: stats.vshift || 0, laneDropM: Math.round(stats.laneDrop || 0), lod: LOD_T(),
    get modos() { const m = [0, 0, 0]; for (const c of cells.values()) if (c.jobs.length) m[c.mode || 0]++; return m; },
    numbers: nAddr, plates: nPlates, segs: segs.length, cells: cells.size, get verts() { return verts; },
  };
  return { group, segs, numberPlates, gateAddresses, update: stream ? update : () => {} };
}
