// Mobiliario urbano y vegetación de Palomares del Río: árboles (aquí) y calle (props-street.js:
// farolas, señales, bancos, papeleras, contenedores, marquesinas, cableado…).
// Todo va en InstancedMesh / mallas fusionadas (un draw call por tipo de objeto).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildStreet, setStreetGlow, vegZoneAt } from './props-street.js';
import { LOD } from './lod.js';
import { slice } from './stream.js';

// ---------------------------------------------------------------- utilidades
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// hash determinista de una posición (y un canal) a [0,1)
function h2(x, z, k = 0) {
  let h = Math.imul(Math.round(x * 100) | 0, 374761393) ^ Math.imul(Math.round(z * 100) | 0, 668265263) ^ Math.imul(k + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function pointInPoly(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const xi = p[i][0], zi = p[i][1], xj = p[j][0], zj = p[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function bbox(p) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const q of p) {
    if (q[0] < x0) x0 = q[0];
    if (q[0] > x1) x1 = q[0];
    if (q[1] < z0) z0 = q[1];
    if (q[1] > z1) z1 = q[1];
  }
  return [x0, z0, x1, z1];
}

class Grid {
  constructor(cell) {
    this.cell = cell;
    this.map = new Map();
  }
  key(i, j) {
    return i * 73856093 + j * 19349663;
  }
  insertBox(x0, z0, x1, z1, item) {
    const c = this.cell;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) {
      for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
        const k = this.key(i, j);
        let a = this.map.get(k);
        if (!a) this.map.set(k, (a = []));
        a.push(item);
      }
    }
  }
  at(x, z) {
    return this.map.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
  }
  // ¿hay algún punto [x,z] almacenado a menos de r?
  near(x, z, r) {
    const c = this.cell;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) {
      for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
        const a = this.map.get(this.key(i, j));
        if (!a) continue;
        for (const q of a) if ((q[0] - x) ** 2 + (q[1] - z) ** 2 < r * r) return true;
      }
    }
    return false;
  }
  addPoint(x, z) {
    this.insertBox(x, z, x, z, [x, z]);
  }
}

function segDist(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + dx * t, pz = az + dz * t;
  return [Math.hypot(x - px, z - pz), px, pz];
}

/** Semiancho de calzada supuesto (m) para una vía de town.roads. */
export function roadHalfWidth(r) {
  if (r.l > 0) return Math.max(1.8, r.l * 1.6);
  switch (r.k) {
    case 'secondary': return 3.5;
    case 'tertiary': return 3.2;
    case 'residential': return r.ow ? 2.3 : 2.9;
    case 'service': return 2.0;
    case 'track': return 1.6;
    default: return 1.1;
  }
}

// ---------------------------------------------------------------- geometría
const _c = new THREE.Color();

// Devuelve la geometría sin índice, solo con position/normal/color.
// colorFn(x,y,z) -> hex | THREE.Color permite degradados por vértice.
function paint(geo, color, colorFn) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    if (colorFn) _c.set(colorFn(pos.getX(i), pos.getY(i), pos.getZ(i)));
    else _c.set(color);
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function xform(geo, { t = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] }) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...t),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'YXZ')),
    new THREE.Vector3(...s),
  );
  geo.applyMatrix4(m);
  return geo;
}

function box(w, h, d, color, o = {}) {
  return paint(xform(new THREE.BoxGeometry(w, h, d), o), color);
}

// copa low-poly: icosaedro deformado con degradado vertical (oscuro abajo, claro arriba)
let LEAF_CARDS = true;      // false → geometría ligera para árboles lejanos
// árboles por celdas de T_CELL m (cerca / lejos / genérico) y bloques de T_BLK m (genérico, muy lejos)
const T_CELL = 100, T_BLK = 200;
const treeCells = [];       // {x0, z0, blk, near: [L], far: [L], U, lv}
const treeBlocks = [];      // {x0, z0, on, U}
let treeMatRef = null;
const treeTime = { value: 0 };
// UV de las partes macizas (tronco, masa interior): texel opaco de la textura de hojas
const SOLID_UV = [0.03, 0.5];
function withSolidUv(g) {
  if (!g.attributes.uv) {
    const n = g.attributes.position.count, uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { uv[i * 2] = SOLID_UV[0]; uv[i * 2 + 1] = SOLID_UV[1]; }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  return g;
}
const mergeTree = parts => mergeGeometries(parts.map(withSolidUv));

// textura de ramilletes de hojas (alpha-test); la franja izquierda es opaca para las partes macizas
function leafTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.clearRect(0, 0, S, S); g.fillStyle = '#fff'; g.fillRect(0, 0, S * 0.22, S);
  const R = rng(4242);
  for (let i = 0; i < 70; i++) {
    const x = S * (0.36 + R() * 0.58), y = S * (0.06 + R() * 0.88), l = 16 + R() * 20, w = l * (0.32 + R() * 0.2), v = 190 + R() * 65 | 0;
    g.save(); g.translate(x, y); g.rotate(R() * Math.PI * 2);
    const yl = R() * 22 | 0; g.fillStyle = `rgb(${v - 18 + yl},${v},${v - 30})`; g.beginPath(); g.ellipse(0, 0, l / 2, w / 2, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-l / 2, 0); g.lineTo(l / 2, 0); g.stroke(); g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// los verdes de la vegetación real del Aljarafe son apagados (polvo, sol fuerte): se les quita saturación
const _hsl = {};
function mute(c, k = 0.72) { const o = new THREE.Color(c); o.getHSL(_hsl); return o.setHSL(_hsl.h, _hsl.s * k, _hsl.l); }
// estrecha la geometría con la altura (y0..y1 → factor 1..k): ciprés en huso, copas cónicas
function taper(g, y0, y1, k) {
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) { const f = 1 + (k - 1) * THREE.MathUtils.clamp((P.getY(i) - y0) / (y1 - y0), 0, 1); P.setX(i, P.getX(i) * f); P.setZ(i, P.getZ(i) * f); }
  return g;
}
// masa de follaje: núcleo irregular de sombreado suave + ramilletes de hojas que rompen la silueta
function blob(radius, detail, seed, dark, light, squash = 1, wobble = 0.16) {
  const g0 = new THREE.IcosahedronGeometry(1, detail);
  const pos = g0.attributes.position;
  const leafy = !(detail === 0 && radius < 0.7);
  const core = leafy && LEAF_CARDS ? 0.86 : 1;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // mismo desplazamiento para vértices coincidentes -> sin grietas
    const n = (1 + (h2(x * 7.3 + y * 3.1, z * 5.7 - y * 2.3, seed) - 0.5) * 2 * wobble) * core;
    pos.setXYZ(i, x * n * radius, y * n * radius * squash, z * n * radius);
  }
  const cd = mute(dark), cl = mute(light);
  const tmp = new THREE.Color();
  const shadeAt = (x, y, z, k0 = 0) => {
    const k = THREE.MathUtils.clamp(y / (radius * squash) * 0.5 + 0.5 + (h2(x * 9, z * 9, seed + 5) - 0.5) * 0.25 + k0, 0, 1);
    return tmp.copy(cd).lerp(cl, k);
  };
  const g = paint(g0, null, (x, y, z) => shadeAt(x, y, z, leafy ? -0.25 : 0));
  // normales esféricas: luz suave, sin facetas
  const P = g.attributes.position, Nn = g.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) { v.set(P.getX(i), P.getY(i) / squash, P.getZ(i)).normalize(); Nn.setXYZ(i, v.x, v.y, v.z); }
  withSolidUv(g);
  if (!leafy || !LEAF_CARDS) return g;
  const R = rng(seed * 131 + 7), n = Math.max(14, Math.min(64, Math.round(radius * radius * 15)));
  const sz = 0.5 + radius * 0.3, ps = [], ns = [], cs = [], us = [];
  const d = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), c = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), ax = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    d.set(R() * 2 - 1, R() * 2 - 0.75, R() * 2 - 1).normalize();
    const rr = radius * (0.84 + R() * 0.2);
    c.set(d.x * rr, d.y * rr * squash, d.z * rr);
    t1.crossVectors(Math.abs(d.y) > 0.95 ? ax.set(1, 0, 0) : up, d).normalize(); t2.crossVectors(d, t1);
    const a = R() * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), tilt = (R() - 0.5) * 1.1;
    const e1 = t1.clone().multiplyScalar(ca).addScaledVector(t2, sa), e2 = t1.clone().multiplyScalar(-sa).addScaledVector(t2, ca).addScaledVector(d, tilt).normalize();
    const h = sz * (0.8 + R() * 0.5) / 2, col = shadeAt(c.x, c.y, c.z, (R() - 0.4) * 0.3).clone();
    const q = [[-1, -1, 0.26, 0.02], [1, -1, 0.98, 0.02], [1, 1, 0.98, 0.98], [-1, 1, 0.26, 0.98]];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [sx, sy, u, vv] = q[k];
      ps.push(c.x + e1.x * sx * h + e2.x * sy * h, c.y + e1.y * sx * h + e2.y * sy * h, c.z + e1.z * sx * h + e2.z * sy * h);
      ns.push(d.x, d.y, d.z); cs.push(col.r, col.g, col.b); us.push(u, vv);
    }
  }
  const cards = new THREE.BufferGeometry();
  cards.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3));
  cards.setAttribute('normal', new THREE.Float32BufferAttribute(ns, 3));
  cards.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3));
  cards.setAttribute('uv', new THREE.Float32BufferAttribute(us, 2));
  return mergeGeometries([g, cards]);
}

function trunk(r0, r1, h, color, sides = 6) {
  const g = new THREE.CylinderGeometry(r1, r0, h, sides, 1, true);
  g.translate(0, h / 2, 0);
  return paint(g, color);
}

// naranja en el árbol de noviembre a abril (la época real de la fruta en las calles de Sevilla)
const ORANGE_SEASON = (() => { const m = new Date().getMonth(); return m >= 10 || m <= 3; })();
// naranjo de alineación (Street View de la Plaza de Andalucía y del casco): fuste limpio de ~2 m ENCALADO hasta
// ~1.5 m y copa pequeña recortada en bola (≈2.6 m de diámetro, de 2 a 4.2 m de altura), verde claro y densa
// (el encalado es cosa del arbolado público: el naranjo de un jardín privado lleva el tronco al natural)
function geoNaranjo(encalado = true) {
  const parts = [trunk(0.12, 0.085, 2.25, '#6a5e52')];
  if (encalado) parts.push(trunk(0.135, 0.12, 1.5, '#f1efe8', 7));     // encalado
  // copa recortada: bola algo aplanada por abajo, con un lóbulo que rompe la silueta
  const canopy = blob(1.22, 1, 11, '#35552a', '#7c9f48', 0.85, 0.15);
  canopy.translate(0, 3.1, 0);
  parts.push(canopy);
  const l1 = blob(0.7, 1, 12, '#37572b', '#82a54b', 0.8, 0.16); l1.translate(0.6, 3.65, 0.25); parts.push(l1);
  // naranjas
  const R = rng(77);
  for (let i = 0; i < (LEAF_CARDS ? (ORANGE_SEASON ? 22 : 3) : 0); i++) {
    const th = R() * Math.PI * 2;
    const y = (R() - 0.55) * 1.5;
    const rr = Math.sqrt(Math.max(0.1, 1 - (y / 1.2) ** 2)) * 1.2;
    const o = new THREE.IcosahedronGeometry(0.065, 0);
    o.translate(Math.cos(th) * rr, 3.05 + y * 0.8, Math.sin(th) * rr);
    parts.push(paint(o, ORANGE_SEASON ? '#e8841e' : '#6f8a3a'));
  }
  return mergeTree(parts);
}

function geoMorera() {
  const parts = [trunk(0.24, 0.16, 2.6, '#6a5a48')];
  // ramas principales
  for (const [a, tilt] of [[0.3, 0.6], [2.4, 0.7], [4.4, 0.55]]) {
    const b = trunk(0.11, 0.06, 1.8, '#6a5a48', 5);
    xform(b, { t: [0, 2.3, 0], r: [tilt, a, 0] });
    parts.push(paint(b, '#6a5a48'));
  }
  const blobs = [
    [0, 4.6, 0, 2.3, 0.8],
    [1.5, 4.0, 0.6, 1.6, 0.8],
    [-1.3, 4.1, -0.9, 1.7, 0.8],
    [-0.3, 3.9, 1.5, 1.5, 0.8],
    [0.4, 5.6, -0.3, 1.5, 0.75],
  ];
  blobs.forEach(([x, y, z, r, s], i) => {
    const b = blob(r, 1, 30 + i, '#3c6b26', '#7fae3f', s, 0.14);
    b.translate(x, y, z);
    parts.push(b);
  });
  return mergeTree(parts);
}

// olivo: tronco corto, grueso y retorcido que se abre en varios brazos; copa abierta, con huecos, gris plateada
function geoOlivo() {
  const parts = [], bark = '#5b5248';
  const t0 = trunk(0.34, 0.24, 0.9, bark, 6); xform(t0, { r: [0.08, 0, 0.1] }); parts.push(t0);
  for (const [a, tilt, l] of [[0.4, 0.55, 1.7], [2.5, 0.65, 1.6], [4.3, 0.5, 1.5], [5.6, 0.3, 1.3]]) {
    const b = trunk(0.17, 0.07, l, bark, 5);
    xform(b, { t: [0, 0.75, 0], r: [tilt, a, 0] });
    parts.push(b);
  }
  [[1.0, 2.3, 0.5, 1.15, 0.7], [-1.0, 2.4, -0.5, 1.2, 0.68], [0.2, 2.25, -1.2, 1.0, 0.7], [-0.3, 2.9, 1.0, 1.05, 0.64]].forEach(([x, y, z, r, sq], i) => {
    const b = blob(r, 1, 50 + i, '#4a5440', '#a7ad94', sq, 0.24);
    b.translate(x, y, z);
    parts.push(b);
  });
  return mergeTree(parts);
}

// pino piñonero: tronco largo, algo inclinado y rojizo, que se abre arriba en tres brazos; copa en sombrilla,
// ancha, plana por debajo y hecha de varias masas oscuras con huecos entre ellas
function geoPino() {
  const bark = '#6e5040';
  const t0 = trunk(0.28, 0.18, 5.6, bark, 7); xform(t0, { r: [0.06, 0, -0.05] });
  const parts = [t0];
  for (const [a, tilt] of [[0.3, 0.55], [2.4, 0.6], [4.3, 0.5]]) {
    const b = trunk(0.13, 0.07, 2.0, bark, 5); xform(b, { t: [0.25, 5.3, 0], r: [tilt, a, 0] }); parts.push(b);
  }
  const lobes = [[0.2, 7.2, 0, 2.2, 0.38], [2.2, 6.9, 0.7, 1.55, 0.42], [-2.0, 6.95, -0.9, 1.65, 0.42], [-0.6, 6.85, 2.1, 1.45, 0.42],
    [0.9, 6.8, -2.1, 1.5, 0.4], [-1.9, 7.15, 1.4, 1.25, 0.45]];
  lobes.forEach(([x, y, z, r, s], i) => {
    const b = blob(r, 1, 70 + i, '#1f2c22', '#506446', s, 0.2);
    b.translate(x, y, z);
    parts.push(b);
  });
  return mergeTree(parts);
}

function geoPalmera() {
  const parts = [];
  const H = 7.2;
  // estípite con anillos
  const n = 8;
  for (let i = 0; i < n; i++) {
    const g = new THREE.CylinderGeometry(0.27 + (i % 2) * 0.03, 0.31 - (i % 2) * 0.02, H / n, 7, 1, true);
    g.translate(0, (i + 0.5) * (H / n), 0);
    parts.push(paint(g, i % 2 ? '#7b6a52' : '#6b5b46'));
  }
  const pine = blob(0.55, 0, 90, '#7a5a30', '#a8823c', 1.1, 0.05);
  pine.translate(0, H + 0.1, 0);
  parts.push(pine);
  // hojas: conos aplastados en tres coronas
  const R = rng(1234);
  const rings = [
    [7, 0.45, 3.0, '#5d7a3c'],
    [9, 1.0, 3.5, '#4c6a35'],
    [9, 1.55, 3.3, '#3f5a2e'],
    [6, 2.2, 2.6, '#7b7a4c'],          // hojas secas colgando
  ];
  for (const [count, tilt, len, col] of rings) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + R() * 0.5;
      const t = tilt + (R() - 0.5) * 0.25;
      // dos tramos para que la hoja se arquee
      // hoja arqueada: tres tramos planos que se doblan hacia abajo (raquis + foliolos como lámina)
      const segs = [], L = [len * 0.4, len * 0.35, len * 0.3], W = [0.5, 0.42, 0.22];
      let y = 0, z = 0, ang = 0;
      for (let k = 0; k < 3; k++) {
        const g = new THREE.PlaneGeometry(W[k] * 2, L[k], 1, 1);
        g.translate(0, L[k] / 2, 0); g.deleteAttribute('uv');
        xform(g, { t: [0, y, z], r: [ang, 0, 0] });
        y += Math.cos(ang) * L[k]; z += Math.sin(ang) * L[k]; ang += 0.42 + (k === 2 ? 0.3 : 0);
        segs.push(g.toNonIndexed());
      }
      const frond = mergeGeometries(segs);
      xform(frond, { t: [0, H + 0.2, 0], r: [t, a, 0] });
      parts.push(paint(frond, col));
    }
  }
  return mergeTree(parts);
}

// jacaranda: tronco algo torcido que abre en dos o tres ramas y copa ancha, aplastada, de verde claro
// con manchas lilas (florece en mayo-junio, pero en el resto del año se ve verde con vainas)
function geoJacaranda() {
  const parts = [trunk(0.17, 0.12, 2.4, '#6b5d50')];
  for (const [a, tilt] of [[0.6, 0.55], [2.7, 0.6], [4.6, 0.5]]) {
    const b = trunk(0.1, 0.05, 2.0, '#6b5d50', 5);
    xform(b, { t: [0, 2.2, 0], r: [tilt, a, 0] });
    parts.push(paint(b, '#6b5d50'));
  }
  [[0, 4.4, 0, 2.2, 0.55, '#4d7a34', '#8fb35a'], [1.6, 4.0, 0.7, 1.5, 0.6, '#5a6f8a', '#a58fd0'], [-1.5, 4.1, -0.6, 1.6, 0.6, '#4d7a34', '#9a8ccc'], [-0.2, 4.0, 1.6, 1.4, 0.6, '#4d7a34', '#8fb35a'], [0.5, 4.9, -1.2, 1.3, 0.55, '#5c6d86', '#b39ad8']]
    .forEach(([x, y, z, r, s, d, l], i) => { const b = blob(r, 1, 140 + i, d, l, s, 0.15); b.translate(x, y, z); parts.push(b); });
  return mergeTree(parts);
}

// ficus de alineación podado en bola (Ficus microcarpa): tronco grueso y claro, copa densa y redonda muy oscura
function geoFicus() {
  const parts = [trunk(0.26, 0.2, 2.5, '#9c968c', 7)];
  for (const [a, tilt] of [[0.2, 0.45], [2.3, 0.5], [4.3, 0.45]]) {
    const b = trunk(0.13, 0.08, 1.4, '#9c968c', 5);
    xform(b, { t: [0, 2.3, 0], r: [tilt, a, 0] });
    parts.push(paint(b, '#9c968c'));
  }
  const c = blob(2.0, 1, 160, '#22482a', '#4d8538', 0.78, 0.08); c.translate(0, 4.1, 0); parts.push(c);
  const c2 = blob(1.3, 1, 161, '#264d2b', '#56903e', 0.8, 0.1); c2.translate(0.4, 4.9, -0.3); parts.push(c2);
  return mergeTree(parts);
}

// ciprés (Cupressus sempervirens): huso estrecho y alto, más ancho en el tercio inferior y en punta de llama,
// verde muy oscuro; es también el seto alto típico tras las tapias
function geoCipres() {
  const parts = [trunk(0.12, 0.08, 0.6, '#4f4236', 5)];
  const b = blob(1, 1, 180, '#16231a', '#3e5236', 3.9, 0.09); b.translate(0, 4.2, 0);
  taper(b, 2.2, 8.1, 0.18); b.scale(0.95, 1, 0.95); parts.push(b);
  const b2 = blob(0.55, 1, 181, '#18261b', '#41563a', 2.2, 0.12); b2.translate(0.25, 3.0, 0.15); parts.push(b2);
  return mergeTree(parts);
}

// ---------------------------------------------------------------- instancias
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

// list: [{x,y,z,yaw,s,sy?,tint?}]
function instanced(name, geo, mat, list, { cast = true, receive = false } = {}) {
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  mesh.name = name;
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    _e.set(it.tiltX || 0, it.yaw || 0, it.tiltZ || 0, 'YXZ');
    _q.setFromEuler(_e);
    const s = it.s ?? 1;
    _m.compose(_p.set(it.x, it.y, it.z), _q, _s.set(s * (it.ax ?? 1), s * (it.sy ?? 1), s * (it.az ?? 1)));
    mesh.setMatrixAt(i, _m);
    if (it.tint) mesh.setColorAt(i, it.tint);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return mesh;
}

/**
 * Enciende/apaga (0..1) el brillo de los faroles. Opcional.
 */
export function setLampGlow(k) {
  setStreetGlow(k);
}

/**
 * Construye árboles, farolas, bancos y marquesinas.
 * @param town datos de town.json
 * @param groundHeight (x,z) -> altura del terreno
 * @returns THREE.Group (userData.counts lleva el recuento por tipo)
 */
export function buildProps(town, groundHeight, opt = {}) {
  const gh = typeof groundHeight === 'function' ? groundHeight : () => 0;
  const group = new THREE.Group();
  group.name = 'props';
  const half = (town.meta?.half ?? 400) - 3;
  const inBounds = (x, z) => Math.abs(x) <= half && Math.abs(z) <= half;

  // --- índices espaciales
  const bGrid = new Grid(16);
  for (const b of town.buildings || []) {
    for (const part of b.parts || []) {
      if (!(part.f > 0) || !part.p || part.p.length < 3) continue;
      const bb = bbox(part.p);
      bGrid.insertBox(bb[0] - 2, bb[1] - 2, bb[2] + 2, bb[3] + 2, { p: part.p, bb, h: part.h > 0 ? part.h : part.f * 3 + 0.8 });
    }
  }
  const inBuilding = (x, z, margin = 0) => {
    const cands = bGrid.at(x, z);
    if (!cands) return false;
    for (const c of cands) {
      const bb = c.bb;
      if (x < bb[0] - margin || x > bb[2] + margin || z < bb[1] - margin || z > bb[3] + margin) continue;
      if (pointInPoly(x, z, c.p)) return true;
      if (margin > 0) {
        const p = c.p;
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
          if (segDist(x, z, p[j][0], p[j][1], p[i][0], p[i][1])[0] < margin) return true;
        }
      }
    }
    return false;
  };

  const segs = [];
  const sGrid = new Grid(24);
  (town.roads || []).forEach((r, ri) => {
    const hw = roadHalfWidth(r);
    for (let i = 0; i + 1 < r.p.length; i++) {
      const s = { ax: r.p[i][0], az: r.p[i][1], bx: r.p[i + 1][0], bz: r.p[i + 1][1], hw, ri };
      segs.push(s);
      const m = hw + 6;
      sGrid.insertBox(Math.min(s.ax, s.bx) - m, Math.min(s.az, s.bz) - m, Math.max(s.ax, s.bx) + m, Math.max(s.az, s.bz) + m, s);
    }
  });
  // ¿está el punto a menos de `margin` del borde de alguna calzada? (margin <= 6)
  const onRoad = (x, z, margin = 0, skipRoad = -1) => {
    const cands = sGrid.at(x, z);
    if (!cands) return false;
    for (const s of cands) {
      if (s.ri === skipRoad) continue;
      if (segDist(x, z, s.ax, s.az, s.bx, s.bz)[0] < s.hw + margin) return true;
    }
    return false;
  };

  // --- árboles
  const TYPES = ['naranjo', 'naranjojardin', 'morera', 'olivo', 'pino', 'palmera', 'jacaranda', 'ficus', 'cipres'];
  const trees = Object.fromEntries(TYPES.map(t => [t, []]));
  const allTrees = [];         // registros {type, x, z, r, hgt, ...}: las fichas de calle (props-street.js) pueden cambiar la especie
  const tGrid = new Grid(8);
  const tint = (x, z) => {
    // cada ejemplar con su tono: más o menos luz y un sesgo amarillento (seco) o azulado (umbría)
    const v = 0.8 + h2(x, z, 3) * 0.34, w = h2(x, z, 4) - 0.5;
    return new THREE.Color(v * (1 + w * 0.22), v * (1 + w * 0.06), v * (0.94 - w * 0.12 + h2(x, z, 5) * 0.08));
  };
  // árboles reales detectados en la ortofoto (tools/detect_trees.py): [x, z, radio de copa, altura LiDAR]
  const BASE_H = { naranjo: 4.2, naranjojardin: 4.2, morera: 6.0, olivo: 4.6, pino: 9.0, palmera: 8.5, jacaranda: 6.5, ficus: 6.0, cipres: 8.0 };
  const BASE_R = { naranjo: 1.4, naranjojardin: 1.4, morera: 2.4, olivo: 2.0, pino: 3.2, palmera: 2.2, jacaranda: 2.6, ficus: 2.2, cipres: 1.0 };
  // escala de la instancia: de la copa y altura medidas (si las hay) o al azar
  const sizeTree = t => {
    const type = t.type, x = t.x, z = t.z, big = type === 'palmera' || type === 'pino';
    if (t.r > 0) {
      t.s = Math.min(2.3, Math.max(0.6, t.r / BASE_R[type]));
      if (type === 'palmera') t.s = Math.min(1.35, t.s);          // la copa de la palmera no ensancha el estípite
      t.sy = t.hgt > 0 ? Math.min(1.9, Math.max(0.55, t.hgt / (BASE_H[type] * t.s))) : 0.92 + h2(x, z, 6) * 0.2;
      if (type === 'cipres') { t.s = Math.min(1.6, Math.max(0.7, t.r / 1.4)); t.sy = t.hgt > 0 ? Math.min(2.2, Math.max(0.6, t.hgt / (BASE_H.cipres * t.s))) : 1; }
    } else {
      t.s = (big ? 0.85 : 0.78) + h2(x, z, 2) * (big ? 0.35 : 0.5);
      t.sy = 0.92 + h2(x, z, 6) * 0.2;
    }
    // naranjo de alcorque: siempre recortado a copa pequeña (el LiDAR funde copas vecinas y daba bolas de 4–5 m)
    if (type === 'naranjo' || type === 'naranjojardin') { t.s = Math.min(t.s, 1.0); t.sy = Math.min(1.12, Math.max(0.9, t.sy)); }
    // arbolado joven (ficha de calle) o LiDAR de menos de 3 m: arbolito de 2-3 m con copa pequeña
    if (t.young || (t.hgt > 0 && t.hgt < 3 && t.src !== 'real')) { t.s = Math.min(t.s, 0.42 + h2(x, z, 10) * 0.16); t.sy = Math.min(1.25, Math.max(t.sy, 1.05)); }
    return t;
  };
  const addTree = (type, x, z, r = 0, hgt = 0, src = 'osm', young = false) => {
    const t = sizeTree({ type, x, z, r, hgt, src, young, ax: 0.86 + h2(x, z, 11) * 0.28, az: 0.86 + h2(x, z, 12) * 0.28, y: gh(x, z) - 0.06, yaw: h2(x, z, 1) * Math.PI * 2, tiltX: (h2(x, z, 7) - 0.5) * 0.06, tiltZ: (h2(x, z, 8) - 0.5) * 0.06, tint: tint(x, z) });
    allTrees.push(t); tGrid.addPoint(x, z);
    return t;
  };
  const pick = (x, z, weights) => {
    let r = h2(x, z, 9), i = 0;
    for (; i < weights.length - 1; i++) {
      if (r < weights[i]) break;
      r -= weights[i];
    }
    return TYPES[i];
  };

  // olivares y huertos de OSM (orchard): sus árboles detectados son olivos
  const oGrid = new Grid(32);
  for (const a of town.areas || []) if ((a.k === 'orchard') && a.p?.length > 2) { const bb = bbox(a.p); oGrid.insertBox(bb[0], bb[1], bb[2], bb[3], { p: a.p, bb }); }
  const inOrchard = (x, z) => (oGrid.at(x, z) || []).some(c => x >= c.bb[0] && x <= c.bb[2] && z >= c.bb[1] && z <= c.bb[3] && pointInPoly(x, z, c.p));
  // especie de un árbol detectado según su forma LiDAR (radio de copa r, altura h), el uso del suelo y lo que
  // dice la nota de su zona en el censo (más pinos, palmeras, cipreses u olivos)
  const pickW = (x, z, w, zv) => {
    let tot = 0; const e = Object.entries(w).map(([k, v]) => { const q = v * (zv?.[k] ?? 1); tot += q; return [k, q]; });
    let u = h2(x, z, 9) * tot;
    for (const [k, q] of e) { if (u < q) return k; u -= q; }
    return e[e.length - 1][0];
  };
  const classify = (x, z, r, h) => {
    if (inOrchard(x, z)) return h2(x, z, 13) < 0.92 ? 'olivo' : 'cipres';
    const zv = vegZoneAt(x, z);
    if (!(h > 0)) return r < 1.9 ? pickW(x, z, { naranjo: 0.55, olivo: 0.15, cipres: 0.15, palmera: 0.1, morera: 0.05 }, zv)
      : r < 3.3 ? pickW(x, z, { naranjo: 0.2, morera: 0.3, olivo: 0.25, pino: 0.1, palmera: 0.1, jacaranda: 0.05 }, zv)
      : pickW(x, z, { morera: 0.45, pino: 0.4, olivo: 0.1, ficus: 0.05 }, zv);
    if (h >= 8.5 && r >= 2.8) return pickW(x, z, { pino: 0.62, morera: 0.28, ficus: 0.05, palmera: 0.05 }, zv);      // copa alta y ancha: pino piñonero
    if (h >= 6 && r < 1.6) return pickW(x, z, { cipres: 0.7, palmera: 0.3 }, zv);                                       // alto y estrecho
    if (h >= 6 && r < 2.8) return pickW(x, z, { palmera: 0.35, cipres: 0.2, morera: 0.25, pino: 0.15, jacaranda: 0.05 }, zv);
    if (h >= 6) return pickW(x, z, { morera: 0.45, pino: 0.3, jacaranda: 0.1, ficus: 0.1, olivo: 0.05 }, zv);
    if (h > 3) return r < 1.7 ? pickW(x, z, { naranjo: 0.42, cipres: 0.25, olivo: 0.15, palmera: 0.12, morera: 0.06 }, zv)
      : pickW(x, z, { olivo: 0.32, morera: 0.25, naranjo: 0.2, palmera: 0.1, jacaranda: 0.08, pino: 0.05 }, zv);
    return r < 2 ? pickW(x, z, { naranjo: 0.5, olivo: 0.25, cipres: 0.12, palmera: 0.13 }, zv)                          // bajos (≤3 m)
      : pickW(x, z, { olivo: 0.45, naranjo: 0.3, palmera: 0.25 }, zv);
  };
  const real = town.realTrees || [];
  // Plaza de Andalucía: los alcorques cartografiados son los naranjos reales; las copas LiDAR fundidas sobran
  const pAnd = (town.areas || []).find(a => a.k === 'plaza' && /andaluc/i.test(a.n || ''));
  const inAnd = (x, z) => !!pAnd && pointInPoly(x, z, pAnd.p);
  for (const t of real) {
    let [x, z, r, hgt] = t;
    if (!inBounds(x, z) || inBuilding(x, z, 0.3) || inAnd(x, z)) continue;
    if (onRoad(x, z, 0.4)) {            // la copa vuela sobre la calzada: el tronco va en la acera más cercana
      let found = null;
      for (let d = 1; d <= r + 2.5 && !found; d += 0.75) for (let a = 0; a < 12; a++) {
        const nx = x + Math.cos(a * Math.PI / 6) * d, nz = z + Math.sin(a * Math.PI / 6) * d;
        if (!onRoad(nx, nz, 0.4) && !inBuilding(nx, nz, 0.4)) { found = [nx, nz]; break; }
      }
      if (!found) continue;
      [x, z] = found;
    }
    addTree(classify(x, z, r, hgt), x, z, r, hgt, 'real');
  }
  // árboles cartografiados (alcorques de calle y plaza): sobre todo naranjos
  for (const t of town.trees || []) {
    const and = inAnd(t[0], t[1]);
    if (real.length && !and && tGrid.near(t[0], t[1], 2.5)) continue;
    if (!inBounds(t[0], t[1]) || inBuilding(t[0], t[1], 0.3)) continue;
    addTree(and ? 'naranjo' : pick(t[0], t[1], [0.72, 0.14, 0, 0, 0.14]), t[0], t[1]);
  }

  // dispersión determinista en parques, huertos y arboledas
  const scatter = (area, spacing, jitter, prob, weights, clearance) => {
    const p = area.p;
    if (!p || p.length < 3) return;
    const bb = bbox(p);
    const x0 = Math.max(bb[0], -half), x1 = Math.min(bb[2], half);
    const z0 = Math.max(bb[1], -half), z1 = Math.min(bb[3], half);
    for (let gx = Math.ceil(x0 / spacing); gx * spacing <= x1; gx++) {
      for (let gz = Math.ceil(z0 / spacing); gz * spacing <= z1; gz++) {
        const cx = gx * spacing, cz = gz * spacing;
        if (h2(cx, cz, 20) > prob) continue;
        const x = cx + (h2(cx, cz, 21) - 0.5) * spacing * jitter;
        const z = cz + (h2(cx, cz, 22) - 0.5) * spacing * jitter;
        if (!inBounds(x, z) || !pointInPoly(x, z, p)) continue;
        if (inBuilding(x, z, 2.0) || onRoad(x, z, 1.8)) continue;
        if (tGrid.near(x, z, clearance)) continue;
        addTree(pick(x, z, weights), x, z);
      }
    }
  };
  for (const a of real.length ? [] : town.areas || []) {
    if (a.k === 'park' || a.k === 'garden') {
      const moreras = /morera/i.test(a.n || '');
      scatter(a, 8.5, 0.85, 0.62, moreras ? [0.1, 0.8, 0.02, 0.04, 0.04] : [0.3, 0.3, 0.1, 0.2, 0.1], 4.5);
    } else if (a.k === 'orchard') {
      scatter(a, 7.5, 0.12, 0.94, [0, 0, 1, 0, 0], 4);
    } else if (a.k === 'wood') {
      scatter(a, 7, 0.9, 0.7, [0, 0.1, 0.15, 0.75, 0], 4);
    }
  }

  // --- mobiliario urbano, señales, farolas y cableado (props-street.js). Va antes de levantar las mallas
  // de árboles: las fichas de calle fijan la especie del arbolado de alineación y rellenan los huecos.
  const street = buildStreet({
    town, gh, half, inBuilding, tGrid, roadHalfWidth,
    trees: allTrees.map(q => [q.x, q.z]),
    treeRecs: allTrees,
    retype: (t, type, young) => { if (!trees[type]) return; if (young || (t.hgt > 0 && t.hgt < 3)) t.young = young = true; if (t.type === type && !young) return; t.type = type; sizeTree(t); },
    addTree: (type, x, z, r, young) => addTree(trees[type] ? type : 'naranjo', x, z, r || 0, 0, 'calle', !!young),
  });
  // copas que se meten en un edificio: el árbol se aparta un poco de la fachada y, si no cabe, se queda en
  // arbolito (en la realidad, junto a la fachada solo hay arbolitos jóvenes o copas podadas). Las copas que pasan
  // por encima del tejado (pinos, palmeras sobre casas de una planta) se dejan.
  const CROWN_LOW = { naranjo: 0.3, naranjojardin: 0.3, morera: 0.4, olivo: 0.3, pino: 0.55, palmera: 0.8, jacaranda: 0.4, ficus: 0.45, cipres: 0.08 };
  const nearB = (x, z, R) => {
    let best = null; const seen = new Set();
    for (const [dx, dz] of [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]]) {
      const cs = bGrid.at(x + dx, z + dz); if (!cs) continue;
      for (const c of cs) {
        if (seen.has(c)) continue; seen.add(c);
        if (x < c.bb[0] - R || x > c.bb[2] + R || z < c.bb[1] - R || z > c.bb[3] + R) continue;
        const p = c.p;
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const q = segDist(x, z, p[j][0], p[j][1], p[i][0], p[i][1]); if (!best || q[0] < best[0]) best = [q[0], q[1], q[2], c.h]; }
      }
    }
    return best;
  };
  let clipped = 0;
  for (const t of allTrees) {
    if (t.drop) continue;
    const R = BASE_R[t.type] * t.s * Math.max(t.ax, t.az) * 0.85, H = BASE_H[t.type] * t.s * t.sy;
    let b = nearB(t.x, t.z, R);
    if (!b || b[0] >= R || H * CROWN_LOW[t.type] > b[3] + 0.6) continue;
    const dx = t.x - b[1], dz = t.z - b[2], dl = Math.hypot(dx, dz) || 1, mv = Math.min(1.6, R - b[0]);
    const nx = t.x + dx / dl * mv, nz = t.z + dz / dl * mv;
    if (!inBuilding(nx, nz, 0.3) && !onRoad(nx, nz, 0.3)) { t.x = nx; t.z = nz; t.y = gh(nx, nz) - 0.06; b = nearB(nx, nz, R); }
    if (b && b[0] < R) { const k = Math.max(0.45, (b[0] + 0.35) / R); t.s *= k; t.sy = Math.min(1.9, t.sy / Math.sqrt(k)); clipped++; }
  }
  const counts = { copasRecortadas: clipped };
  // naranjos dentro de una parcela catastral (jardín, patio) que no es parque ni plaza: tronco sin encalar
  const pGrid = new Grid(32), pubGrid = new Grid(32);
  for (const pa of town.parcels || []) if (pa.p?.length >= 3) { const bb = bbox(pa.p); pGrid.insertBox(bb[0], bb[1], bb[2], bb[3], { p: pa.p, bb }); }
  for (const a of town.areas || []) if (/^(park|plaza|playground|pedestrian)$/.test(a.k) && a.p?.length >= 3) { const bb = bbox(a.p); pubGrid.insertBox(bb[0], bb[1], bb[2], bb[3], { p: a.p, bb }); }
  const inG = (G, x, z) => (G.at(x, z) || []).some(c => x >= c.bb[0] && x <= c.bb[2] && z >= c.bb[1] && z <= c.bb[3] && pointInPoly(x, z, c.p));
  let jard = 0;
  for (const t of allTrees) if (!t.drop && t.type === 'naranjo' && t.src === 'real' && inG(pGrid, t.x, t.z) && !inG(pubGrid, t.x, t.z)) { t.type = 'naranjojardin'; jard++; }
  counts.naranjosJardin = jard;
  for (const t of allTrees) if (!t.drop) trees[t.type].push(t);

  const treeMat = makeTreeMat();
  const treeGeo = { naranjo: geoNaranjo, naranjojardin: () => geoNaranjo(false), morera: geoMorera, olivo: geoOlivo, pino: geoPino, palmera: geoPalmera, jacaranda: geoJacaranda, ficus: geoFicus, cipres: geoCipres };
  treeCells.length = treeBlocks.length = 0; treeStream = opt.stream || null;
  const cellMap = new Map(), blkMap = new Map();
  const cellOf = (x, z) => {
    const i = Math.floor(x / T_CELL), j = Math.floor(z / T_CELL), k = i * 4099 + j; let c = cellMap.get(k);
    if (!c) {
      const bi = Math.floor(x / T_BLK), bj = Math.floor(z / T_BLK), bk = bi * 4099 + bj; let b = blkMap.get(bk);
      if (!b) { blkMap.set(bk, b = { x0: bi * T_BLK, z0: bj * T_BLK, on: false, U: { key: 'tb' + bk, parts: [], trunk: false, mesh: null, group } }); treeBlocks.push(b); }
      cellMap.set(k, c = { k, x0: i * T_CELL, z0: j * T_CELL, blk: b, near: [], far: [], U: { key: 'tu' + k, parts: [], trunk: true, mesh: null, group }, lv: 3 });
      treeCells.push(c);
    }
    return c;
  };
  for (const type of TYPES) {
    counts[type] = trees[type].length;
    if (!trees[type].length) continue;
    // niveles de detalle: hojas en tarjetas (cerca), copa simple (lejos) y una copa genérica de pocos
    // triángulos para lo muy lejano (todas las especies en la misma malla: una llamada por celda o bloque)
    LEAF_CARDS = true; const gNear = treeGeo[type]();
    LEAF_CARDS = false; const gFar = treeGeo[type](); LEAF_CARDS = true;
    gNear.userData.shared = gFar.userData.shared = true;
    ultraSpecies(type, gFar);
    // registro de TODOS los árboles de la especie (nunca se dibuja ni se sube a la GPU): es la fuente de las
    // matrices de las mallas por celdas, y lo leen fisica.js (troncos) y landmarks.js (árboles que ocultar)
    const reg = instanced('trees-' + type, gFar, treeMat, trees[type], { cast: false }); reg.visible = false; group.add(reg);
    const byCell = new Map();
    trees[type].forEach((t, i) => { const c = cellOf(t.x, t.z); let a = byCell.get(c); if (!a) byCell.set(c, a = []); a.push(i); });
    for (const [c, ids] of byCell) {
      const I = Uint32Array.from(ids);
      c.near.push({ key: 'tn' + type + c.k, reg, ids: I, geo: gNear, name: 'trees-' + type + '-cerca', cast: true, mesh: null, group });
      c.far.push({ key: 'tf' + type + c.k, reg, ids: I, geo: gFar, name: 'trees-' + type + '-lejos', cast: 'far', mesh: null, group });
      c.U.parts.push({ type, reg, ids: I }); c.blk.U.parts.push({ type, reg, ids: I });
    }
  }
  treeMatRef = treeMat;
  if (!treeStream) for (const c of treeCells) { for (const L of c.near) buildTreeMesh(L); for (const L of c.far) buildTreeMesh(L); }


  group.add(street.group);
  Object.assign(counts, street.counts);
  counts.farolas = street.lampPositions.length;
  group.userData.lampPositions = street.lampPositions;
  group.userData.stats = street.counts;

  group.userData.counts = counts;
  return group;
}

// material de las copas (fuera de buildProps: su cierre no debe retener los índices de construcción)
function makeTreeMat() {
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, map: leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide });
  // brisa: las copas se mecen suavemente (más cuanto más alto), con fase distinta por árbol
  treeMat.onBeforeCompile = sh => {
    sh.uniforms.uTime = treeTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float ph = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.27;
      #else
        float ph = 0.0;
      #endif
      float sw = smoothstep(1.2, 5.0, position.y);
      transformed.x += sin(uTime * 1.3 + ph + position.y * 0.6) * 0.06 * sw;
      transformed.z += cos(uTime * 1.1 + ph * 1.3 + position.x * 0.5) * 0.05 * sw;`);
  };
  return treeMat;
}

// ---- mallas de árboles perezosas: copian sus instancias del registro de la especie
let treeStream = null;
function buildTreeMesh(L) {
  if (L.mesh) return;
  const n = L.ids.length, reg = L.reg, M = reg.instanceMatrix.array, C = reg.instanceColor?.array;
  const mesh = new THREE.InstancedMesh(L.geo, reg.material, n);
  mesh.name = L.name;
  const dm = mesh.instanceMatrix.array, dc = C ? new Float32Array(n * 3) : null;
  for (let i = 0; i < n; i++) { const id = L.ids[i]; dm.set(M.subarray(id * 16, id * 16 + 16), i * 16); if (dc) { dc[i * 3] = C[id * 3]; dc[i * 3 + 1] = C[id * 3 + 1]; dc[i * 3 + 2] = C[id * 3 + 2]; } }
  if (dc) mesh.instanceColor = new THREE.InstancedBufferAttribute(dc, 3);
  mesh.castShadow = L.cast === 'far' ? LOD.treeFarCast : L.cast; mesh.receiveShadow = false; mesh.visible = false;
  mesh.computeBoundingSphere();
  L.mesh = mesh; L.group.add(mesh);
}
function dropTreeMesh(L) { treeStream?.cancel(L.key); if (!L.mesh) return; L.mesh.removeFromParent(); L.mesh.dispose?.(); if (L.mesh.isGroup) L.mesh.traverse(o => o.isInstancedMesh && o.dispose()); L.mesh = null; }
function want(L, pri, gen) { if (!L.mesh && treeStream) treeStream.request(L.key, pri, gen || function* () { buildTreeMesh(L); }); }

// ---- árbol genérico muy lejano: copa de 20 triángulos (icosaedro) y tronco de 6, con el color medio de la
// copa simple de cada especie. Mismo material que el resto (sin programa nuevo): sus UV caen en el texel opaco.
const U_SPEC = {};
const _um = new THREE.Matrix4(), _us = new THREE.Matrix4(), _ut = new THREE.Matrix4();
let U_CROWN = null, U_TRUNK = null;
function ultraGeos() {
  if (U_CROWN) return;
  const ico = new THREE.IcosahedronGeometry(1, 0), P = ico.attributes.position, n = P.count;
  const nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), l = Math.hypot(x, y, z) || 1;
    nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = z / l;
    const v = 0.72 + 0.4 * (y * 0.5 + 0.5); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
  }
  ico.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); ico.setAttribute('color', new THREE.BufferAttribute(col, 3));
  ico.deleteAttribute('uv'); U_CROWN = withSolidUv(ico); U_CROWN.userData.shared = true;
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 3, 1, true).translate(0, 0.5, 0); cyl.deleteAttribute('uv');
  const c2 = new Float32Array(cyl.attributes.position.count * 3).fill(1); cyl.setAttribute('color', new THREE.BufferAttribute(c2, 3));
  U_TRUNK = withSolidUv(cyl); U_TRUNK.userData.shared = true;
}
// medidas y colores de la copa genérica de una especie, sacados de su geometría lejana
const U_SHAPE = { naranjo: [0.58, 0.4], naranjojardin: [0.58, 0.4], morera: [0.62, 0.36], olivo: [0.56, 0.4], pino: [0.84, 0.15], palmera: [0.88, 0.12], jacaranda: [0.62, 0.36], ficus: [0.64, 0.34], cipres: [0.52, 0.48] };
function ultraSpecies(type, g) {
  ultraGeos();
  g.computeBoundingBox(); const bb = g.boundingBox, H = bb.max.y, R = Math.max(bb.max.x, -bb.min.x, bb.max.z, -bb.min.z);
  const [cy, chh] = U_SHAPE[type] || [0.6, 0.38], tTop = (cy - chh * 0.7) * H;
  const P = g.attributes.position, C = g.attributes.color, cr = [0, 0, 0, 0], tr = [0, 0, 0, 0];
  if (C) for (let i = 0; i < P.count; i++) { const a = P.getY(i) > tTop ? cr : tr; a[0] += C.getX(i); a[1] += C.getY(i); a[2] += C.getZ(i); a[3]++; }
  const avg = (a, d) => a[3] ? new THREE.Color(a[0] / a[3], a[1] / a[3], a[2] / a[3]) : new THREE.Color(d);
  U_SPEC[type] = { cy: cy * H, chh: chh * H, cr: R * (type === 'palmera' ? 0.8 : 0.92), th: Math.max(0.5, tTop + chh * H * 0.3), tr: Math.max(0.12, H * 0.028), crown: avg(cr, 0x3d5a2c).multiplyScalar(0.92), trunk: avg(tr, 0x6b5a48) };
}
// construye la malla genérica de un conjunto de árboles (todas las especies): copas y, si se pide, troncos
function* buildUltra(U) {
  if (U.mesh) return;
  const keep = LOD.treeKeep, grow = Math.pow(1 / Math.max(keep, 0.2), 0.3);
  let n = 0; for (const p of U.parts) n += p.ids.length;
  const crown = new THREE.InstancedMesh(U_CROWN, treeMatRef, Math.max(1, Math.ceil(n * Math.min(1, keep + 0.1))));
  const trunk = U.trunk ? new THREE.InstancedMesh(U_TRUNK, treeMatRef, crown.instanceMatrix.count) : null;
  const cc = new Float32Array(crown.instanceMatrix.count * 3), tc = trunk ? new Float32Array(cc.length) : null;
  let k = 0;
  for (const p of U.parts) {
    const S = U_SPEC[p.type], M = p.reg.instanceMatrix.array, C = p.reg.instanceColor?.array;
    for (const id of p.ids) {
      if (k >= crown.instanceMatrix.count) break;
      const o = id * 16, x = M[o + 12], z = M[o + 14];
      if (keep < 1 && h2(x, z, 31) > keep) continue;
      if (M[o] === 0 && M[o + 1] === 0 && M[o + 2] === 0) continue;          // árbol oculto (escala 0)
      _um.fromArray(M, o);
      _us.makeScale(S.cr * grow, S.chh * grow, S.cr * grow).setPosition(0, S.cy, 0);
      crown.setMatrixAt(k, _ut.multiplyMatrices(_um, _us));
      if (trunk) { _us.makeScale(S.tr, S.th, S.tr); trunk.setMatrixAt(k, _ut.multiplyMatrices(_um, _us)); }
      const r = C ? C[id * 3] : 1, gg = C ? C[id * 3 + 1] : 1, b = C ? C[id * 3 + 2] : 1;
      cc[k * 3] = S.crown.r * r; cc[k * 3 + 1] = S.crown.g * gg; cc[k * 3 + 2] = S.crown.b * b;
      if (tc) { tc[k * 3] = S.trunk.r; tc[k * 3 + 1] = S.trunk.g; tc[k * 3 + 2] = S.trunk.b; }
      k++;
    }
    if (slice()) yield;
  }
  const g = new THREE.Group(); g.visible = false;
  crown.count = k; crown.instanceColor = new THREE.InstancedBufferAttribute(cc, 3); crown.name = 'trees-ultra'; crown.castShadow = false; crown.computeBoundingSphere(); g.add(crown);
  if (trunk) { trunk.count = k; trunk.instanceColor = new THREE.InstancedBufferAttribute(tc, 3); trunk.name = 'trees-ultra-tronco'; trunk.castShadow = false; trunk.computeBoundingSphere(); g.add(trunk); }
  U.mesh = g; U.group.add(g);
}
const rectD = (x0, z0, S, x, z) => Math.hypot(Math.max(x0 - x, 0, x - x0 - S), Math.max(z0 - z, 0, z - z0 - S));
const allBuilt = Ls => { for (const L of Ls) if (!L.mesh) return false; return true; };
let lodQ = null;
/** Pide/libera las mallas de árboles según la posición de la cámara (lo llama main.js con el gestor de carga). */
export function planProps(x, z) {
  if (!treeStream) return;
  if (lodQ !== LOD.calidad) {          // cambio de calidad: densidad lejana y sombras nuevas
    if (lodQ) { for (const b of treeBlocks) dropTreeMesh(b.U); for (const c of treeCells) { dropTreeMesh(c.U); for (const L of c.far) if (L.mesh) L.mesh.castShadow = LOD.treeFarCast; } }
    lodQ = LOD.calidad;
  }
  const NEAR = LOD.treeNear, FAR = LOD.treeFar, FROM = LOD.treeBlockFrom, MAX = LOD.treeMax;
  for (const b of treeBlocks) {
    const d = rectD(b.x0, b.z0, T_BLK, x, z);
    if (d > FROM - 30 && d < MAX + 60) want(b.U, 300 + d, () => buildUltra(b.U)); else if (d < FROM - 90 || d > MAX + 250) dropTreeMesh(b.U);
  }
  for (const c of treeCells) {
    const d = rectD(c.x0, c.z0, T_CELL, x, z), bd = rectD(c.blk.x0, c.blk.z0, T_BLK, x, z);
    if (bd > FROM + 60) { for (const L of c.near) dropTreeMesh(L); for (const L of c.far) dropTreeMesh(L); dropTreeMesh(c.U); continue; }
    if (d < NEAR + 25) for (const L of c.near) want(L, d); else if (d > NEAR + 70) for (const L of c.near) dropTreeMesh(L);
    if (d < FAR + 30 && d > NEAR - 40) for (const L of c.far) want(L, d + 60); else if (d > FAR + 90 || d < NEAR - 70) for (const L of c.far) dropTreeMesh(L);
    if (d > FAR - 30) want(c.U, d + 150, () => buildUltra(c.U)); else if (d < FAR - 80) dropTreeMesh(c.U);
  }
}
const vis = (Ls, v) => { for (const L of Ls) if (L.mesh) L.mesh.visible = v; };

/** Actualización por fotograma: niveles de detalle de los árboles (con lo que ya esté construido). */
export function updateProps(dt, camera) {
  treeTime.value += dt;
  const x = camera.position.x, z = camera.position.z, NEAR = LOD.treeNear, FAR = LOD.treeFar, FROM = LOD.treeBlockFrom, MAX = LOD.treeMax;
  for (const b of treeBlocks) {
    const d = rectD(b.x0, b.z0, T_BLK, x, z);
    b.on = !!b.U.mesh && (b.on ? d > FROM - 10 : d > FROM + 10);
    if (b.U.mesh) b.U.mesh.visible = b.on && d < MAX;          // más allá, los árboles no se dibujan
  }
  for (const c of treeCells) {
    if (c.blk.on) { vis(c.near, false); vis(c.far, false); if (c.U.mesh) c.U.mesh.visible = false; c.lv = 3; continue; }
    const d = rectD(c.x0, c.z0, T_CELL, x, z), p = c.lv;
    // nivel deseado con histéresis (0 cerca, 1 lejos, 2 genérico)
    let want = d < NEAR ? 0 : d < FAR ? 1 : 2;
    if (p === 0 && want === 1 && d < NEAR + 8) want = 0; else if (p === 1 && want === 0 && d > NEAR - 8) want = 1;
    if (p === 1 && want === 2 && d < FAR + 10) want = 1; else if (p === 2 && want === 1 && d > FAR - 10) want = 2;
    // con lo que haya construido: el deseado o el más parecido
    const okN = c.near.length && allBuilt(c.near), okF = allBuilt(c.far), okU = !!c.U.mesh;
    let lv = want === 0 ? (okN ? 0 : okF ? 1 : okU ? 2 : -1) : want === 1 ? (okF ? 1 : okU ? 2 : okN ? 0 : -1) : (okU ? 2 : okF ? 1 : -1);
    vis(c.near, lv === 0); vis(c.far, lv === 1); if (c.U.mesh) c.U.mesh.visible = lv === 2;
    if (lv === 1) { const cs = LOD.treeFarCast && d < LOD.shadowFar; for (const L of c.far) if (L.mesh) L.mesh.castShadow = cs; }
    c.lv = lv;
  }
  // el mobiliario se actualiza con la cámara de dibujo (onBeforeRender en props-street.js)
}
