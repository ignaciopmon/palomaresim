// Mobiliario urbano y vegetación de Palomares del Río: árboles, farolas, bancos y paradas.
// Todo va en InstancedMesh (un draw call por tipo de objeto).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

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

function centroid(p) {
  let x = 0, z = 0;
  for (const q of p) {
    x += q[0];
    z += q[1];
  }
  return [x / p.length, z / p.length];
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
const treeLOD = [];         // {cx, cz, near: Mesh, far: Mesh}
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
    g.fillStyle = `rgb(${v - 30},${v},${v - 45})`; g.beginPath(); g.ellipse(0, 0, l / 2, w / 2, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-l / 2, 0); g.lineTo(l / 2, 0); g.stroke(); g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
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
  const cd = new THREE.Color(dark), cl = new THREE.Color(light);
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

function geoNaranjo() {
  const parts = [trunk(0.13, 0.09, 1.9, '#5b4a3a')];
  const canopy = blob(1.35, 1, 11, '#1f4a22', '#3f7a2c', 0.88, 0.12);
  canopy.translate(0, 2.75, 0);
  parts.push(canopy);
  // naranjas
  const R = rng(77);
  for (let i = 0; i < (LEAF_CARDS ? 12 : 0); i++) {
    const th = R() * Math.PI * 2;
    const y = (R() - 0.55) * 1.5;
    const rr = Math.sqrt(Math.max(0.1, 1 - (y / 1.2) ** 2)) * 1.3;
    const o = new THREE.IcosahedronGeometry(0.065, 0);
    o.translate(Math.cos(th) * rr, 2.75 + y * 0.88, Math.sin(th) * rr);
    parts.push(paint(o, '#f08a1c'));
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

function geoOlivo() {
  const parts = [trunk(0.3, 0.2, 1.3, '#57493b', 5)];
  const b1 = trunk(0.16, 0.08, 1.3, '#57493b', 5);
  xform(b1, { t: [0, 1.1, 0], r: [0.7, 0.5, 0] });
  parts.push(paint(b1, '#57493b'));
  const b2 = trunk(0.16, 0.08, 1.3, '#57493b', 5);
  xform(b2, { t: [0, 1.1, 0], r: [0.7, 3.4, 0] });
  parts.push(paint(b2, '#57493b'));
  [[0.7, 2.6, 0.4, 1.45], [-0.8, 2.7, -0.3, 1.5], [0, 3.3, 0, 1.3]].forEach(([x, y, z, r], i) => {
    const b = blob(r, 1, 50 + i, '#55683f', '#a3b08a', 0.78, 0.18);
    b.translate(x, y, z);
    parts.push(b);
  });
  return mergeTree(parts);
}

function geoPino() {
  // pino piñonero: tronco alto y copa en sombrilla
  const parts = [trunk(0.26, 0.17, 6.2, '#7a5a44', 6)];
  [[0, 7.3, 0, 3.1, 0.42], [1.6, 6.9, 0.8, 1.9, 0.45], [-1.5, 6.9, -1.0, 2.0, 0.45], [-0.4, 6.8, 1.7, 1.7, 0.45]].forEach(
    ([x, y, z, r, s], i) => {
      const b = blob(r, 1, 70 + i, '#1f4226', '#4d7a36', s, 0.13);
      b.translate(x, y, z);
      parts.push(b);
    },
  );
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
    [7, 0.55, 3.1, '#3f7a2f'],
    [9, 1.15, 3.5, '#2f6a2a'],
    [9, 1.75, 3.3, '#285a26'],
  ];
  for (const [count, tilt, len, col] of rings) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + R() * 0.5;
      const t = tilt + (R() - 0.5) * 0.25;
      // dos tramos para que la hoja se arquee
      const s1 = new THREE.ConeGeometry(0.42, len * 0.55, 4, 1, true);
      s1.scale(1, 1, 0.12);
      s1.translate(0, len * 0.275, 0);
      // el primer tramo es un "rombo" truncado: lo dejamos como cono invertido corto
      xform(s1, { r: [0, 0, Math.PI] });
      s1.translate(0, len * 0.55, 0);
      const s2 = new THREE.ConeGeometry(0.42, len * 0.6, 4, 1, true);
      s2.scale(1, 1, 0.12);
      s2.translate(0, len * 0.3, 0);
      xform(s2, { t: [0, len * 0.55, 0], r: [0.55, 0, 0] });
      const frond = mergeGeometries([s1.toNonIndexed(), s2.toNonIndexed()]);
      xform(frond, { t: [0, H + 0.2, 0], r: [t, a, 0] });
      parts.push(paint(frond, col));
    }
  }
  return mergeTree(parts);
}

function geoFarola() {
  // farola fernandina: basa, fuste estriado, capitel, brazos y farol
  const iron = '#161719';
  const prof = [
    [0.0, 0.0], [0.2, 0.0], [0.2, 0.12], [0.15, 0.2], [0.15, 0.62], [0.11, 0.72], [0.085, 0.8], [0.1, 0.86],
    [0.075, 0.95], [0.065, 2.2], [0.085, 2.26], [0.06, 2.34], [0.05, 3.3], [0.085, 3.36], [0.05, 3.44], [0.04, 3.62],
    [0.13, 3.68], [0.13, 3.72], [0.0, 3.72],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const post = paint(new THREE.LatheGeometry(prof, 8), iron);
  const parts = [post];
  // corona real simplificada + remate
  const cap = new THREE.ConeGeometry(0.3, 0.2, 6);
  cap.translate(0, 4.32, 0);
  parts.push(paint(cap, iron));
  const fin = new THREE.SphereGeometry(0.06, 6, 4);
  fin.translate(0, 4.47, 0);
  parts.push(paint(fin, iron));
  const fin2 = new THREE.ConeGeometry(0.03, 0.14, 5);
  fin2.translate(0, 4.57, 0);
  parts.push(paint(fin2, iron));
  // aros y montantes del farol
  const ringB = new THREE.CylinderGeometry(0.15, 0.13, 0.04, 6);
  ringB.translate(0, 3.74, 0);
  parts.push(paint(ringB, iron));
  const ringT = new THREE.CylinderGeometry(0.29, 0.27, 0.04, 6);
  ringT.translate(0, 4.22, 0);
  parts.push(paint(ringT, iron));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const bar = new THREE.BoxGeometry(0.022, 0.5, 0.022);
    xform(bar, { t: [Math.sin(a) * 0.205, 3.98, Math.cos(a) * 0.205], r: [0.27, a, 0] });
    parts.push(paint(bar, iron));
  }
  return mergeGeometries(parts);
}

function geoFarolaGlass() {
  const g = new THREE.CylinderGeometry(0.255, 0.125, 0.46, 6, 1, false);
  g.translate(0, 3.98, 0);
  return paint(g, '#fff1c4');
}

function geoBanco() {
  const wood = '#7b4b27';
  const wood2 = '#8a5630';
  const iron = '#1b1c1e';
  const L = 1.8;
  const parts = [];
  // asiento (3 listones) y respaldo (3 listones inclinados); el banco mira a +z
  for (let i = 0; i < 3; i++) parts.push(box(L, 0.035, 0.13, i % 2 ? wood2 : wood, { t: [0, 0.45, -0.14 + i * 0.15] }));
  for (let i = 0; i < 3; i++) {
    parts.push(box(L, 0.11, 0.03, i % 2 ? wood : wood2, { t: [0, 0.58 + i * 0.13, -0.24 - i * 0.035], r: [-0.26, 0, 0] }));
  }
  for (const sx of [-1, 1]) {
    const x = sx * (L / 2 - 0.12);
    parts.push(box(0.05, 0.45, 0.05, iron, { t: [x, 0.225, 0.18] }));
    parts.push(box(0.05, 0.92, 0.05, iron, { t: [x, 0.46, -0.27], r: [-0.2, 0, 0] }));
    parts.push(box(0.05, 0.04, 0.5, iron, { t: [x, 0.42, -0.03] }));
    parts.push(box(0.05, 0.035, 0.42, iron, { t: [x, 0.66, 0.0] })); // reposabrazos
    parts.push(box(0.05, 0.22, 0.04, iron, { t: [x, 0.55, 0.19] }));
  }
  return mergeGeometries(parts);
}

function geoMarquesina() {
  // marquesina abierta hacia +z (la calzada), 3.6 m de largo
  const metal = '#4a5257';
  const glass = '#a9cbd6';
  const parts = [];
  const L = 3.6, D = 1.45, H = 2.45;
  for (const x of [-L / 2 + 0.05, 0, L / 2 - 0.05]) parts.push(box(0.08, H, 0.08, metal, { t: [x, H / 2, -D / 2] }));
  for (const x of [-L / 2 + 0.05, L / 2 - 0.05]) parts.push(box(0.08, H - 0.1, 0.08, metal, { t: [x, (H - 0.1) / 2, D / 2 - 0.25] }));
  // cubierta ligeramente inclinada
  parts.push(box(L + 0.3, 0.07, D + 0.35, '#3a4146', { t: [0, H + 0.02, 0.02], r: [0.06, 0, 0] }));
  parts.push(box(L + 0.3, 0.12, 0.06, '#1f6a4a', { t: [0, H - 0.07, D / 2 + 0.17] })); // frontal verde del Consorcio
  // cerramiento trasero de vidrio y panel lateral
  parts.push(box(L - 0.2, 1.5, 0.03, glass, { t: [0, 1.35, -D / 2] }));
  parts.push(box(L - 0.2, 0.05, 0.05, metal, { t: [0, 0.58, -D / 2] }));
  parts.push(box(L - 0.2, 0.05, 0.05, metal, { t: [0, 2.12, -D / 2] }));
  parts.push(box(0.05, 1.75, D - 0.45, '#e9e6dc', { t: [-L / 2 + 0.05, 1.3, -0.12] }));
  parts.push(box(0.06, 1.2, D - 0.75, '#c9552f', { t: [-L / 2 + 0.05, 1.35, -0.12] }));
  // banco
  parts.push(box(2.0, 0.05, 0.36, '#8a8f92', { t: [0.4, 0.48, -D / 2 + 0.3] }));
  for (const x of [-0.45, 1.25]) parts.push(box(0.05, 0.48, 0.05, metal, { t: [x, 0.24, -D / 2 + 0.3] }));
  // poste de parada con disco
  parts.push(box(0.07, 2.7, 0.07, metal, { t: [L / 2 + 0.7, 1.35, D / 2 - 0.1] }));
  parts.push(box(0.5, 0.5, 0.04, '#1f6a4a', { t: [L / 2 + 0.7, 2.5, D / 2 - 0.1] }));
  parts.push(box(0.34, 0.2, 0.05, '#f4f1e6', { t: [L / 2 + 0.7, 2.52, D / 2 - 0.1] }));
  parts.push(box(0.4, 0.55, 0.04, '#f4f1e6', { t: [L / 2 + 0.7, 1.85, D / 2 - 0.1] }));
  return mergeGeometries(parts);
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
    _m.compose(_p.set(it.x, it.y, it.z), _q, _s.set(s, s * (it.sy ?? 1), s));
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

let lampGlassMaterial = null;

/**
 * Enciende/apaga (0..1) el brillo de los faroles. Opcional.
 */
export function setLampGlow(k) {
  if (lampGlassMaterial) lampGlassMaterial.emissiveIntensity = 0.15 + 2.6 * THREE.MathUtils.clamp(k, 0, 1);
}

/**
 * Construye árboles, farolas, bancos y marquesinas.
 * @param town datos de town.json
 * @param groundHeight (x,z) -> altura del terreno
 * @returns THREE.Group (userData.counts lleva el recuento por tipo)
 */
export function buildProps(town, groundHeight) {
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
      bGrid.insertBox(bb[0] - 2, bb[1] - 2, bb[2] + 2, bb[3] + 2, { p: part.p, bb });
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
  const nearestSeg = (x, z) => {
    let best = null, bd = Infinity, bx = 0, bz = 0;
    for (const s of segs) {
      const [d, px, pz] = segDist(x, z, s.ax, s.az, s.bx, s.bz);
      if (d < bd) {
        bd = d;
        best = s;
        bx = px;
        bz = pz;
      }
    }
    return best && { seg: best, d: bd, px: bx, pz: bz };
  };

  // --- árboles
  const TYPES = ['naranjo', 'morera', 'olivo', 'pino', 'palmera'];
  const trees = { naranjo: [], morera: [], olivo: [], pino: [], palmera: [] };
  const tGrid = new Grid(8);
  const tint = (x, z) => {
    const v = 0.86 + h2(x, z, 3) * 0.26;
    return new THREE.Color(v * (0.96 + h2(x, z, 4) * 0.08), v, v * (0.92 + h2(x, z, 5) * 0.1));
  };
  const addTree = (type, x, z, sOverride, syOverride) => {
    const big = type === 'palmera' || type === 'pino';
    trees[type].push({
      x, z, y: gh(x, z) - 0.06,
      yaw: h2(x, z, 1) * Math.PI * 2,
      s: sOverride || (big ? 0.85 : 0.78) + h2(x, z, 2) * (big ? 0.35 : 0.5),
      sy: syOverride || 0.92 + h2(x, z, 6) * 0.2,
      tiltX: (h2(x, z, 7) - 0.5) * 0.06,
      tiltZ: (h2(x, z, 8) - 0.5) * 0.06,
      tint: tint(x, z),
    });
    tGrid.addPoint(x, z);
  };
  const pick = (x, z, weights) => {
    let r = h2(x, z, 9), i = 0;
    for (; i < weights.length - 1; i++) {
      if (r < weights[i]) break;
      r -= weights[i];
    }
    return TYPES[i];
  };

  // árboles reales detectados en la ortofoto (tools/detect_trees.py): [x, z, radio de copa]
  const real = town.realTrees || [];
  const BASE_H = { naranjo: 3.8, morera: 6.0, olivo: 4.6, pino: 9.0, palmera: 8.5 };
  const BASE_R = { naranjo: 1.4, morera: 2.4, olivo: 2.0, pino: 3.2, palmera: 2.2 };
  for (const t of real) {
    let [x, z, r, hgt] = t;
    if (!inBounds(x, z) || inBuilding(x, z, 0.3)) continue;
    if (onRoad(x, z, 0.4)) {            // la copa vuela sobre la calzada: el tronco va en la acera más cercana
      let found = null;
      for (let d = 1; d <= r + 2.5 && !found; d += 0.75) for (let a = 0; a < 12; a++) {
        const nx = x + Math.cos(a * Math.PI / 6) * d, nz = z + Math.sin(a * Math.PI / 6) * d;
        if (!onRoad(nx, nz, 0.4) && !inBuilding(nx, nz, 0.4)) { found = [nx, nz]; break; }
      }
      if (!found) continue;
      [x, z] = found;
    }
    const type = r < 1.9 ? pick(x, z, [0.8, 0.05, 0.1, 0, 0.05]) : r < 3.3 ? pick(x, z, [0.25, 0.35, 0.3, 0.05, 0.05]) : pick(x, z, [0, 0.55, 0.1, 0.35, 0]);
    const sc = Math.min(2.3, Math.max(0.6, r / BASE_R[type]));
    // altura real de la copa medida por LiDAR (si existe)
    addTree(type, x, z, sc, hgt > 0 ? Math.min(1.9, Math.max(0.55, hgt / (BASE_H[type] * sc))) : 0);
  }
  // árboles cartografiados (alcorques de calle y plaza): sobre todo naranjos
  for (const t of town.trees || []) {
    if (real.length && tGrid.near(t[0], t[1], 2.5)) continue;
    if (!inBounds(t[0], t[1]) || inBuilding(t[0], t[1], 0.3)) continue;
    addTree(pick(t[0], t[1], [0.72, 0.14, 0, 0, 0.14]), t[0], t[1]);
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

  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, map: leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide });
  const treeGeo = { naranjo: geoNaranjo, morera: geoMorera, olivo: geoOlivo, pino: geoPino, palmera: geoPalmera };
  const counts = {};
  for (const type of TYPES) {
    counts[type] = trees[type].length;
    if (!trees[type].length) continue;
    // dos niveles de detalle por celdas de 100 m: completo cerca, masa simple lejos
    LEAF_CARDS = true; const gNear = treeGeo[type]();
    LEAF_CARDS = false; const gFar = treeGeo[type](); LEAF_CARDS = true;
    const byCell = new Map();
    for (const t of trees[type]) { const k = Math.floor(t.x / 100) * 4099 + Math.floor(t.z / 100); let a = byCell.get(k); if (!a) byCell.set(k, a = []); a.push(t); }
    for (const list of byCell.values()) {
      const cx = (Math.floor(list[0].x / 100) + 0.5) * 100, cz = (Math.floor(list[0].z / 100) + 0.5) * 100;
      const near = instanced('trees-' + type, gNear, treeMat, list), far = instanced('trees-' + type + '-lejos', gFar, treeMat, list);
      far.visible = false;
      group.add(near, far); treeLOD.push({ cx, cz, near, far });
    }
  }

  // --- farolas
  const lamps = [];
  const lGrid = new Grid(12);
  const LAMP_KINDS = new Set(['residential', 'tertiary', 'secondary']);
  const SPACING = 25;
  (town.roads || []).forEach((r, ri) => {
    if (!LAMP_KINDS.has(r.k) || !r.p || r.p.length < 2) return;
    const hw = roadHalfWidth(r);
    const off = Math.max(3.0, hw + 0.9);
    let side = h2(r.p[0][0], r.p[0][1], 40) < 0.5 ? 1 : -1;
    let next = SPACING * (0.3 + 0.4 * h2(r.p[0][0], r.p[0][1], 41));
    let acc = 0;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const ax = r.p[i][0], az = r.p[i][1], bx = r.p[i + 1][0], bz = r.p[i + 1][1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-6) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      while (next <= acc + len) {
        const t = next - acc;
        const cx = ax + dx * t, cz = az + dz * t;
        next += SPACING;
        let placed = false;
        // lado preferido, luego el contrario; también se prueba algo más pegado al bordillo
        for (const sd of [side, -side]) {
          for (const o of [off, off - 0.6, off + 1.0]) {
            const x = cx - dz * sd * o, z = cz + dx * sd * o;
            if (!inBounds(x, z) || inBuilding(x, z, 0.45)) continue;
            if (onRoad(x, z, 0.25, ri) || lGrid.near(x, z, 11) || tGrid.near(x, z, 1.6)) continue;
            lamps.push({ x, z, y: gh(x, z) - 0.03, yaw: Math.atan2(dx, dz), s: 1 });
            lGrid.addPoint(x, z);
            placed = true;
            break;
          }
          if (placed) break;
        }
        side = -side;
      }
      acc += len;
    }
  });
  counts.farolas = lamps.length;
  if (lamps.length) {
    const ironMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
    group.add(instanced('lamps', geoFarola(), ironMat, lamps));
    lampGlassMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.3, metalness: 0, emissive: new THREE.Color('#ffd58a'), emissiveIntensity: 0.15,
    });
    group.add(instanced('lamp-glass', geoFarolaGlass(), lampGlassMaterial, lamps, { cast: false }));
  }
  group.userData.lampPositions = lamps.map((l) => [l.x, l.y + 4.0, l.z]);

  // --- bancos
  const benches = [];
  const benchGrid = new Grid(8);
  const addBench = (x, z, yaw) => {
    if (!inBounds(x, z) || inBuilding(x, z, 0.9) || onRoad(x, z, 0.8)) return false;
    if (tGrid.near(x, z, 1.5) || lGrid.near(x, z, 1.3) || benchGrid.near(x, z, 5)) return false;
    benches.push({ x, z, y: gh(x, z), yaw, s: 1 });
    benchGrid.addPoint(x, z);
    return true;
  };
  for (const a of town.areas || []) {
    const p = a.p;
    if (!p || p.length < 3) continue;
    if (a.k === 'plaza' || a.k === 'playground') {
      // a lo largo del perímetro, metidos hacia dentro y mirando al centro
      const [cx, cz] = centroid(p);
      const step = a.k === 'plaza' ? 11 : 9;
      let next = step * 0.5, acc = 0;
      for (let i = 0; i < p.length; i++) {
        const a0 = p[i], a1 = p[(i + 1) % p.length];
        const len = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]);
        if (len < 1e-6) continue;
        const dx = (a1[0] - a0[0]) / len, dz = (a1[1] - a0[1]) / len;
        while (next <= acc + len) {
          const t = next - acc;
          next += step;
          const ex = a0[0] + dx * t, ez = a0[1] + dz * t;
          // normal interior
          let nx = -dz, nz = dx;
          if (nx * (cx - ex) + nz * (cz - ez) < 0) {
            nx = -nx;
            nz = -nz;
          }
          const x = ex + nx * 2.2, z = ez + nz * 2.2;
          if (!pointInPoly(x, z, p)) continue;
          addBench(x, z, Math.atan2(nx, nz));
        }
        acc += len;
      }
    } else if (a.k === 'park' || a.k === 'garden') {
      const bb = bbox(p);
      const sp = 19;
      for (let gx = Math.ceil(Math.max(bb[0], -half) / sp); gx * sp <= Math.min(bb[2], half); gx++) {
        for (let gz = Math.ceil(Math.max(bb[1], -half) / sp); gz * sp <= Math.min(bb[3], half); gz++) {
          const cx = gx * sp, cz = gz * sp;
          if (h2(cx, cz, 60) > 0.6) continue;
          const x = cx + (h2(cx, cz, 61) - 0.5) * sp * 0.7;
          const z = cz + (h2(cx, cz, 62) - 0.5) * sp * 0.7;
          if (!pointInPoly(x, z, p)) continue;
          addBench(x, z, Math.floor(h2(cx, cz, 63) * 8) * (Math.PI / 4));
        }
      }
    }
  }
  counts.bancos = benches.length;
  const furnMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.1 });
  if (benches.length) group.add(instanced('benches', geoBanco(), furnMat, benches, { receive: true }));

  // --- paradas de autobús
  const stops = [];
  for (const poi of town.pois || []) {
    if (poi.k !== 'bus_stop' || !poi.p) continue;
    let [x, z] = poi.p;
    let yaw = 0;
    const n = nearestSeg(x, z);
    if (n && n.d < 30) {
      let dx = x - n.px, dz = z - n.pz;
      let d = Math.hypot(dx, dz);
      if (d < 0.05) {
        // el nodo está sobre el eje: elegir el lado libre
        const s = n.seg;
        const l = Math.hypot(s.bx - s.ax, s.bz - s.az) || 1;
        dx = -(s.bz - s.az) / l;
        dz = (s.bx - s.ax) / l;
        d = 1;
        const want0 = s.hw + 1.7;
        if (inBuilding(n.px + dx * want0, n.pz + dz * want0, 1)) {
          dx = -dx;
          dz = -dz;
        }
      } else {
        dx /= d;
        dz /= d;
      }
      // sobre la acera: a semiancho + 1.7 m del eje; si cae en un edificio, al otro lado
      const want = n.seg.hw + 1.7;
      let px = n.px + dx * want, pz = n.pz + dz * want;
      if (inBuilding(px, pz, 0.8) && !inBuilding(n.px - dx * want, n.pz - dz * want, 0.8)) {
        dx = -dx;
        dz = -dz;
        px = n.px + dx * want;
        pz = n.pz + dz * want;
      }
      x = px;
      z = pz;
      yaw = Math.atan2(-dx, -dz); // el frente abierto (+z local) mira a la calzada
    }
    if (!inBounds(x, z)) continue;
    stops.push({ x, z, y: gh(x, z), yaw, s: 1 });
  }
  counts.paradas = stops.length;
  if (stops.length) group.add(instanced('bus-stops', geoMarquesina(), furnMat, stops, { receive: true }));

  group.userData.counts = counts;
  return group;
}

/** Actualización por fotograma (no hay nada animado por ahora). */
export function updateProps(dt, camera) {
  const x = camera.position.x, z = camera.position.z;
  for (const c of treeLOD) { const n = Math.hypot(x - c.cx, z - c.cz) < 190; c.near.visible = n; c.far.visible = !n; }
}
