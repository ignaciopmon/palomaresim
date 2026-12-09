// Mobiliario urbano y vegetación de Palomares del Río: árboles (aquí) y calle (props-street.js:
// farolas, señales, bancos, papeleras, contenedores, marquesinas, cableado…).
// Todo va en InstancedMesh / mallas fusionadas (un draw call por tipo de objeto).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildStreet, setStreetGlow } from './props-street.js';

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
const treeLOD = [];         // {cx, cz, near: Mesh, far: Mesh, su}
const treeSuper = [];       // bloques de 400 m para lo muy lejano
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
  const c = blob(2.0, 1, 160, '#183a1c', '#3a6b2c', 0.78, 0.08); c.translate(0, 4.1, 0); parts.push(c);
  const c2 = blob(1.3, 1, 161, '#1c401f', '#447a31', 0.8, 0.1); c2.translate(0.4, 4.9, -0.3); parts.push(c2);
  return mergeTree(parts);
}

// ciprés: columna estrecha y alta de verde oscuro
function geoCipres() {
  const parts = [trunk(0.13, 0.08, 0.9, '#5a4a3a', 5)];
  [[0, 2.1, 1.0, 1.6], [0, 4.2, 0.85, 1.5], [0, 6.0, 0.6, 1.3], [0, 7.4, 0.35, 1.2]].forEach(([x, y, r, s], i) => {
    const b = blob(r, 1, 180 + i, '#1a3320', '#3d5f33', s, 0.1); b.translate(x, y, 0); parts.push(b);
  });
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

  // --- árboles
  const TYPES = ['naranjo', 'morera', 'olivo', 'pino', 'palmera', 'jacaranda', 'ficus', 'cipres'];
  const trees = Object.fromEntries(TYPES.map(t => [t, []]));
  const allTrees = [];         // registros {type, x, z, r, hgt, ...}: las fichas de calle (props-street.js) pueden cambiar la especie
  const tGrid = new Grid(8);
  const tint = (x, z) => {
    const v = 0.86 + h2(x, z, 3) * 0.26;
    return new THREE.Color(v * (0.96 + h2(x, z, 4) * 0.08), v, v * (0.92 + h2(x, z, 5) * 0.1));
  };
  // árboles reales detectados en la ortofoto (tools/detect_trees.py): [x, z, radio de copa, altura LiDAR]
  const BASE_H = { naranjo: 3.8, morera: 6.0, olivo: 4.6, pino: 9.0, palmera: 8.5, jacaranda: 6.5, ficus: 6.0, cipres: 8.0 };
  const BASE_R = { naranjo: 1.4, morera: 2.4, olivo: 2.0, pino: 3.2, palmera: 2.2, jacaranda: 2.6, ficus: 2.2, cipres: 1.0 };
  // escala de la instancia: de la copa y altura medidas (si las hay) o al azar
  const sizeTree = t => {
    const type = t.type, x = t.x, z = t.z, big = type === 'palmera' || type === 'pino';
    if (t.r > 0) {
      t.s = Math.min(2.3, Math.max(0.6, t.r / BASE_R[type]));
      t.sy = t.hgt > 0 ? Math.min(1.9, Math.max(0.55, t.hgt / (BASE_H[type] * t.s))) : 0.92 + h2(x, z, 6) * 0.2;
      if (type === 'cipres') { t.s = Math.min(1.6, Math.max(0.7, t.r / 1.4)); t.sy = t.hgt > 0 ? Math.min(2.2, Math.max(0.6, t.hgt / (BASE_H.cipres * t.s))) : 1; }
    } else {
      t.s = (big ? 0.85 : 0.78) + h2(x, z, 2) * (big ? 0.35 : 0.5);
      t.sy = 0.92 + h2(x, z, 6) * 0.2;
    }
    return t;
  };
  const addTree = (type, x, z, r = 0, hgt = 0, src = 'osm') => {
    const t = sizeTree({ type, x, z, r, hgt, src, y: gh(x, z) - 0.06, yaw: h2(x, z, 1) * Math.PI * 2, tiltX: (h2(x, z, 7) - 0.5) * 0.06, tiltZ: (h2(x, z, 8) - 0.5) * 0.06, tint: tint(x, z) });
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

  const real = town.realTrees || [];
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
    addTree(type, x, z, r, hgt, 'real');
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

  // --- mobiliario urbano, señales, farolas y cableado (props-street.js). Va antes de levantar las mallas
  // de árboles: las fichas de calle fijan la especie del arbolado de alineación y rellenan los huecos.
  const street = buildStreet({
    town, gh, half, inBuilding, tGrid, roadHalfWidth,
    trees: allTrees.map(q => [q.x, q.z]),
    treeRecs: allTrees,
    retype: (t, type) => { if (!trees[type] || t.type === type) return; t.type = type; sizeTree(t); },
    addTree: (type, x, z, r) => addTree(trees[type] ? type : 'naranjo', x, z, r || 0, 0, 'calle'),
  });
  const counts = {};
  for (const t of allTrees) if (!t.drop) trees[t.type].push(t);

  const treeMat = makeTreeMat();
  const treeGeo = { naranjo: geoNaranjo, morera: geoMorera, olivo: geoOlivo, pino: geoPino, palmera: geoPalmera, jacaranda: geoJacaranda, ficus: geoFicus, cipres: geoCipres };
  treeLOD.length = treeSuper.length = 0; treeStream = opt.stream || null;
  for (const type of TYPES) {
    counts[type] = trees[type].length;
    if (!trees[type].length) continue;
    // dos niveles de detalle por celdas de 100 m: completo cerca, masa simple lejos
    LEAF_CARDS = true; const gNear = treeGeo[type]();
    LEAF_CARDS = false; const gFar = treeGeo[type](); LEAF_CARDS = true;
    gNear.userData.shared = gFar.userData.shared = true;
    // registro de TODOS los árboles de la especie (nunca se dibuja ni se sube a la GPU): es la fuente de las
    // matrices de las mallas por celdas, y lo leen fisica.js (troncos) y landmarks.js (árboles que ocultar)
    const reg = instanced('trees-' + type, gFar, treeMat, trees[type], { cast: false }); reg.visible = false; group.add(reg);
    const byCell = new Map(), bySuper = new Map();
    trees[type].forEach((t, i) => {
      const k = Math.floor(t.x / 100) * 4099 + Math.floor(t.z / 100); let a = byCell.get(k); if (!a) byCell.set(k, a = { t, ids: [] }); a.ids.push(i);
      const k2 = Math.floor(t.x / 400) * 4099 + Math.floor(t.z / 400); let b = bySuper.get(k2); if (!b) bySuper.set(k2, b = { t, ids: [] }); b.ids.push(i);
    });
    // tercer nivel: lo muy lejano se dibuja en bloques de 400 m (una llamada por especie y bloque)
    const supers = new Map();
    for (const [k2, { t, ids }] of bySuper) {
      const su = { key: 'ts' + type + k2, reg, ids: Uint32Array.from(ids), geo: gFar, name: 'trees-' + type + '-bloque', cast: false, x0: Math.floor(t.x / 400) * 400, z0: Math.floor(t.z / 400) * 400, mesh: null, on: false, group };
      supers.set(k2, su); treeSuper.push(su);
    }
    for (const [k, { t, ids }] of byCell) {
      const cx = (Math.floor(t.x / 100) + 0.5) * 100, cz = (Math.floor(t.z / 100) + 0.5) * 100, I = Uint32Array.from(ids);
      treeLOD.push({ cx, cz, group, su: supers.get(Math.floor(t.x / 400) * 4099 + Math.floor(t.z / 400)),
        near: { key: 'tn' + type + k, reg, ids: I, geo: gNear, name: 'trees-' + type + '-cerca', cast: true, mesh: null, group },
        far: { key: 'tf' + type + k, reg, ids: I, geo: gFar, name: 'trees-' + type + '-lejos', cast: true, mesh: null, group } });
    }
  }
  if (!treeStream) { for (const c of treeLOD) { buildTreeMesh(c.near); buildTreeMesh(c.far); } for (const su of treeSuper) buildTreeMesh(su); }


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
  mesh.castShadow = L.cast; mesh.receiveShadow = false; mesh.visible = false;
  mesh.computeBoundingSphere();
  L.mesh = mesh; L.group.add(mesh);
}
function dropTreeMesh(L) { treeStream?.cancel(L.key); if (!L.mesh) return; L.mesh.removeFromParent(); L.mesh.dispose(); L.mesh = null; }
function want(L, pri) { if (!L.mesh) treeStream.request(L.key, pri, function* () { buildTreeMesh(L); }); }
const rectDist = (x0, z0, S, x, z) => Math.hypot(Math.max(x0 - x, 0, x - x0 - S), Math.max(z0 - z, 0, z - z0 - S));
/** Pide/libera las mallas de árboles según la posición de la cámara (lo llama main.js con el gestor de carga). */
export function planProps(x, z) {
  if (!treeStream) return;
  for (const su of treeSuper) {
    const d = rectDist(su.x0, su.z0, 400, x, z);
    if (d > 360 && d < 1320) want(su, 300 + d); else if (d < 250 || d > 1500) dropTreeMesh(su);
  }
  for (const c of treeLOD) {
    const d = Math.hypot(x - c.cx, z - c.cz);
    if (d < 260) want(c.near, d); else if (d > 340) dropTreeMesh(c.near);
    if (d > 120 && d < 620) want(c.far, d + 60); else if (d < 60 || d > 760) dropTreeMesh(c.far);
  }
}

/** Actualización por fotograma: niveles de detalle de los árboles (con lo que ya esté construido). */
export function updateProps(dt, camera) {
  treeTime.value += dt;
  const x = camera.position.x, z = camera.position.z;
  for (const su of treeSuper) {
    const d = rectDist(su.x0, su.z0, 400, x, z);
    su.on = d > 430 && !!su.mesh; if (su.mesh) su.mesh.visible = su.on && d < 1250;      // más allá de 1,25 km los árboles no se dibujan
  }
  for (const c of treeLOD) {
    const N = c.near.mesh, F = c.far.mesh;
    if (c.su.on) { if (N) N.visible = false; if (F) F.visible = false; continue; }
    const n = Math.hypot(x - c.cx, z - c.cz) < 190;
    if (N) N.visible = n || !F;
    if (F) F.visible = !(n && N);
  }
  // el mobiliario se actualiza con la cámara de dibujo (onBeforeRender en props-street.js)
}
