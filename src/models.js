import * as THREE from 'three';
import * as People from './people.js';

// Modelos procedurales low-poly: peatón articulado y utilitario genérico (sin marcas).
// Convención de los modelos: el frente mira a -z, el suelo está en y = 0.

// ------------------------------------------------------------------ peatón
// Persona orgánica con esqueleto y skinning por shader (ver people.js). Se mantiene la API:
// makePerson({ skin, shirt, pants, hair }) → Object3D, animatePerson(p, dt, velocidad m/s).
export function makePerson(opts = {}) { return People.makeFigure(opts); }

// Anima el peatón. speed en m/s (0 parado, ~2.4 andar, ~6.5 correr). Con p.userData.wave saluda.
export function animatePerson(p, dt, speed) { People.animateFigure(p, dt, speed); }

// ------------------------------------------------------------------ coche
// Carrocerías procedurales por secciones (loft): perfil lateral (línea de cintura/capó/maletero y bajos),
// planta con morro y zaga redondeados (superelipse), sección con hombro, caída y faldón, pasos de rueda
// arqueados; habitáculo por cortes horizontales (parabrisas, lunas laterales, luneta) con techo, pilares y
// marcos. Faros, pilotos, rejilla, matrículas, manetas y juntas se apoyan sobre la chapa (rayos contra la malla).
// Sin marcas: tipologías genéricas del parque español.
// Paleta realista: muchos blancos, grises, platas y negros; algún rojo, azul, verde oscuro y beige.
// (el índice 0 es el coche del jugador)
export const CAR_COLORS = [0xb3261e, 0xe9ebec, 0x8d9296, 0x1d1f22, 0xf2f3f1, 0xbfc3c6, 0x5b6168, 0x1f3f78, 0xe6e8e6, 0x2f4d3a, 0xc9b48a, 0x7e1d1d, 0xdedfdc, 0x33383e, 0xa7acb0, 0x3d5a80, 0xeeeeec, 0x6f7478];
export const CAR_DIMS = { length: 4.05, width: 1.76, wheelBase: 2.55, track: 1.5, wheelR: 0.31 };

// Tipologías (s hacia delante, y arriba; ejes fz/rz en s). top: cintura/capó/maletero; bot: bajos.
// gh: habitáculo { a0: base del parabrisas, a1: arranque del techo, c1: fin del techo, c0: base de la luneta,
//   roof: altura del techo, tum: caída lateral, b: pilar B, c: inicio del pilar C (s en la base) }
export const CAR_KINDS = {
  compacto: { L: 4.05, W: 1.76, R: 0.31, track: 1.5, fz: 1.27, rz: -1.28, capF: 0.34, capR: 0.2, pF: 3.2, pR: 3.6, tl: [0.24, 0.11, 0.24, 0.13],
    top: [[-2.03, 0.8], [-1.97, 0.95], [-1.8, 0.99], [-1.0, 0.965], [0, 0.94], [0.8, 0.905], [1.3, 0.855], [1.72, 0.78], [1.96, 0.66], [2.03, 0.52]],
    bot: [[-2.03, 0.44], [-1.9, 0.25], [-1.6, 0.2], [1.6, 0.2], [1.9, 0.27], [2.03, 0.38]],
    gh: { a0: 0.8, a1: -0.02, c1: -1.55, c0: -1.9, roof: 1.535, tum: 0.13, b: -0.68, c: -1.3, rf: 0.3, rr: 0.2 }, hatch: true },
  // utilitario: corto y alto para su tamaño, zaga casi vertical, pilotos verticales
  utilitario: { L: 3.62, W: 1.66, R: 0.29, track: 1.42, fz: 1.17, rz: -1.14, capF: 0.3, capR: 0.14, pF: 3, pR: 4.4, tl: [0.1, 0.24, 0.19, 0.2],
    top: [[-1.81, 0.84], [-1.77, 0.98], [-1.6, 1.0], [-0.8, 0.98], [0, 0.96], [0.7, 0.92], [1.15, 0.86], [1.55, 0.76], [1.75, 0.64], [1.81, 0.5]],
    bot: [[-1.81, 0.44], [-1.72, 0.24], [-1.45, 0.19], [1.45, 0.19], [1.72, 0.26], [1.81, 0.38]],
    gh: { a0: 0.7, a1: -0.06, c1: -1.52, c0: -1.74, roof: 1.53, tum: 0.12, b: -0.62, c: -1.24, rf: 0.28, rr: 0.16 }, hatch: true },
  // berlina: tres volúmenes (capó largo, habitáculo bajo y maletero con su tapa horizontal), pilotos anchos
  berlina: { L: 4.66, W: 1.8, R: 0.32, track: 1.54, fz: 1.42, rz: -1.38, capF: 0.36, capR: 0.24, pF: 3.2, pR: 3.6, tl: [0.36, 0.1, 0.3, 0.1],
    top: [[-2.33, 0.8], [-2.27, 0.95], [-2.1, 1.0], [-1.75, 1.0], [-1.4, 0.985], [-0.6, 0.94], [0.4, 0.9], [1.2, 0.86], [1.7, 0.8], [2.12, 0.7], [2.33, 0.52]],
    bot: [[-2.33, 0.44], [-2.17, 0.24], [-1.8, 0.2], [1.8, 0.2], [2.15, 0.27], [2.33, 0.38]],
    gh: { a0: 0.98, a1: 0.12, c1: -0.86, c0: -1.5, roof: 1.43, tum: 0.16, b: -0.42, c: -0.92, rf: 0.32, rr: 0.34 } },
  // SUV: más altura libre, ruedas grandes, pasos de rueda con moldura negra, techo largo
  suv: { L: 4.36, W: 1.84, R: 0.36, track: 1.58, fz: 1.36, rz: -1.34, capF: 0.36, capR: 0.2, pF: 3.6, pR: 4.4, clad: true, tl: [0.3, 0.1, 0.26, 0.12],
    top: [[-2.18, 0.98], [-2.11, 1.12], [-1.92, 1.15], [-1.0, 1.13], [0, 1.1], [0.85, 1.07], [1.4, 1.04], [1.85, 0.97], [2.1, 0.8], [2.18, 0.62]],
    bot: [[-2.18, 0.56], [-2.02, 0.4], [-1.72, 0.35], [1.72, 0.35], [2.0, 0.42], [2.18, 0.5]],
    gh: { a0: 0.86, a1: 0.04, c1: -1.8, c0: -2.03, roof: 1.72, tum: 0.13, b: -0.66, c: -1.42, rf: 0.3, rr: 0.18 }, hatch: true },
  // monovolumen: alto, morro corto y parabrisas muy tendido que arranca casi en el paragolpes
  monovolumen: { L: 4.45, W: 1.82, R: 0.32, track: 1.56, fz: 1.48, rz: -1.27, capF: 0.36, capR: 0.16, pF: 3, pR: 5, tl: [0.12, 0.34, 0.2, 0.28],
    top: [[-2.22, 0.86], [-2.18, 1.03], [-2.0, 1.06], [-1.0, 1.03], [0, 1.0], [0.8, 0.98], [1.45, 0.95], [1.85, 0.88], [2.1, 0.72], [2.22, 0.52]],
    bot: [[-2.22, 0.44], [-2.08, 0.25], [-1.8, 0.2], [1.8, 0.2], [2.05, 0.27], [2.22, 0.38]],
    gh: { a0: 1.6, a1: 0.42, c1: -1.98, c0: -2.12, roof: 1.76, tum: 0.11, b: -0.24, c: -1.5, rf: 0.38, rr: 0.16 }, hatch: true },
  todoterreno: { L: 4.1, W: 1.74, R: 0.38, track: 1.46, fz: 1.22, rz: -1.18, capF: 0.16, capR: 0.1, pF: 6, pR: 7, old: true, clad: true, tl: [0.12, 0.12, 0.2, 0.08],
    top: [[-2.05, 1.02], [-1.98, 1.1], [-1.0, 1.1], [0, 1.08], [0.75, 1.06], [1.5, 1.02], [1.92, 0.98], [2.05, 0.84]],
    bot: [[-2.05, 0.5], [-1.9, 0.4], [1.85, 0.4], [2.05, 0.46]],
    gh: { a0: 0.72, a1: 0.52, c1: -1.95, c0: -2.0, roof: 1.84, tum: 0.06, b: -0.25, c: -1.55, rf: 0.12, rr: 0.1 }, hatch: true },
  // antiguo: pequeño y redondeado (años 70-80), techo bajo con mucha caída, pilotos pequeños
  antiguo: { L: 3.56, W: 1.5, R: 0.28, track: 1.28, fz: 1.1, rz: -1.08, capF: 0.46, capR: 0.44, pF: 2.2, pR: 2.2, old: true, round: true, tl: [0.12, 0.1, 0.18, 0.1],
    top: [[-1.78, 0.64], [-1.7, 0.78], [-1.45, 0.85], [-0.8, 0.87], [0, 0.87], [0.6, 0.85], [1.2, 0.8], [1.58, 0.7], [1.78, 0.55]],
    bot: [[-1.78, 0.4], [-1.63, 0.22], [1.58, 0.22], [1.78, 0.36]],
    gh: { a0: 0.6, a1: 0.16, c1: -0.92, c0: -1.4, roof: 1.37, tum: 0.2, b: -0.42, c: -0.86, rf: 0.34, rr: 0.4 } },
  furgoneta: { L: 4.6, W: 1.84, R: 0.32, track: 1.56, fz: 1.6, rz: -1.27, capF: 0.4, capR: 0.08, pF: 3, pR: 8,
    top: [[-2.3, 1.82], [-1.0, 1.84], [0.25, 1.84], [0.4, 1.0], [1.0, 0.98], [1.6, 0.94], [2.05, 0.82], [2.22, 0.66], [2.3, 0.5]],
    bot: [[-2.3, 0.42], [-2.2, 0.28], [-1.9, 0.24], [1.9, 0.24], [2.18, 0.3], [2.3, 0.4]],
    gh: { a0: 1.38, a1: 0.62, c1: 0.12, c0: 0.1, roof: 1.79, tum: 0.1, b: 0.11, c: 0.11, rf: 0.36, rr: 0.05 }, van: true },
  // furgón grande (ambulancia): misma familia que la furgoneta, más largo, ancho y alto (no sale en el tráfico)
  furgon: { L: 5.3, W: 2.02, R: 0.36, track: 1.72, fz: 1.75, rz: -1.75, capF: 0.42, capR: 0.08, pF: 3, pR: 8,
    top: [[-2.65, 2.5], [-1.0, 2.52], [0.75, 2.52], [0.88, 1.1], [1.4, 1.06], [1.95, 1.0], [2.38, 0.88], [2.56, 0.7], [2.65, 0.52]],
    bot: [[-2.65, 0.46], [-2.55, 0.32], [-2.2, 0.28], [2.2, 0.28], [2.5, 0.34], [2.65, 0.44]],
    gh: { a0: 1.72, a1: 0.98, c1: 0.62, c0: 0.6, roof: 2.12, tum: 0.1, b: 0.61, c: 0.61, rf: 0.38, rr: 0.05 }, van: true },
};
CAR_KINDS.default = CAR_KINDS.compacto;
for (const [k, sp] of Object.entries(CAR_KINDS)) sp.dims = { length: sp.L, width: sp.W, wheelBase: sp.fz - sp.rz, track: sp.track, wheelR: sp.R, kind: k };
// tipología determinista a partir de un número (p. ej. un hash de la plaza de aparcamiento)
const KIND_W = [['compacto', 5], ['utilitario', 4], ['berlina', 2.5], ['suv', 3], ['monovolumen', 1.5], ['furgoneta', 1], ['todoterreno', 0.6], ['antiguo', 0.6]];
// Un color «con tipología» (objeto Number con .kind): pasa intacto por los sistemas que solo guardan el color de un
// coche (aparcado → suelto, robado del tráfico) y makeCar lo desenvuelve, así el coche suelto conserva su forma.
export function kindColor(color, kind) { const n = new Number(+color); n.kind = kind; return n; }
const unwrapColor = c => (c != null && typeof c === 'object' && !c.isColor ? +c : c);
export function carKindFor(r) { let t = 0; for (const e of KIND_W) t += e[1]; let x = (r % 1) * t; for (const e of KIND_W) { x -= e[1]; if (x <= 0) return e[0]; } return 'compacto'; }

function plateTexture(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56; const g = c.getContext('2d');
  g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 256, 56);
  g.fillStyle = '#1d3f9a'; g.fillRect(0, 0, 30, 56);
  g.fillStyle = '#ffd23a'; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; g.fillRect(15 + Math.cos(a) * 9 - 1, 18 + Math.sin(a) * 9 - 1, 2.4, 2.4); }
  g.fillStyle = '#fff'; g.font = 'bold 14px sans-serif'; g.textAlign = 'center'; g.fillText('E', 15, 48);
  g.strokeStyle = '#222'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 253, 53);
  g.fillStyle = '#151515'; g.font = 'bold 40px "DejaVu Sans Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 143, 30);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
let _plateCache = null;
function plateMat() {
  if (!_plateCache) _plateCache = new THREE.MeshStandardMaterial({ map: typeof document !== 'undefined' ? plateTexture('4271 KBN') : null, roughness: 0.5 });
  return _plateCache;
}

export function carMaterials(color = CAR_COLORS[0], opts = {}) {
  const old = !!opts.old; color = unwrapColor(color);
  return {
    // barniz: capa transparente brillante sobre la pintura (los viejos, más mates)
    paint: old ? new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 })
      : new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, metalness: 0.28, clearcoat: 0.7, clearcoatRoughness: 0.12, envMapIntensity: 1.3 }),
    // lunas tintadas semitransparentes: dejan ver el interior oscuro (asientos, salpicadero) sin reflejar de más
    glass: glassMat(),
    trim: new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.72 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.92 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.3, metalness: 0.75 }),
    head: new THREE.MeshStandardMaterial({ color: 0xe8eef2, emissive: 0xfff4d0, emissiveIntensity: 0.35, roughness: 0.08, metalness: 0.3 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x8a0d0b, emissive: 0xff1a10, emissiveIntensity: 0.15, roughness: 0.15 }),
    rev: new THREE.MeshStandardMaterial({ color: 0xe6e6e6, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.15 }),
    plate: plateMat(),
  };
}

export function glassMat() {
  return new THREE.MeshStandardMaterial({ color: 0x0a0e12, roughness: 0.22, metalness: 0, envMapIntensity: 0.4, transparent: true, opacity: 0.88, depthWrite: false });
}

// ---- utilidades de malla
// perfil lateral (s = hacia delante, y = altura), extruido en el ancho (furgón de la ambulancia)
function profileGeo(pts, width, bevel = 0.05, steps = 1) {
  const sh = new THREE.Shape(); pts.forEach(([s, y], i) => (i ? sh.lineTo(s, y) : sh.moveTo(s, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: width - bevel * 2, steps, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(Math.PI / 2);
  g.computeVertexNormals();
  return g;
}
const _up = new THREE.Vector3(0, 1, 0);
function cr(pts) {                    // curva suave (Hermite con tangentes de Catmull-Rom) y(s)
  const n = pts.length;
  return s => {
    if (s <= pts[0][0]) return pts[0][1]; if (s >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0; while (pts[i + 1][0] < s) i++;
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)], h = p2[0] - p1[0];
    const m1 = (p2[1] - p0[1]) / (p2[0] - p0[0]) * h, m2 = (p3[1] - p1[1]) / (p3[0] - p1[0]) * h;
    const t = (s - p1[0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
  };
}
// malla de rejilla a partir de filas de puntos [x,y,z] (todas de igual longitud); wrap: columnas cerradas
function grid(rows, wrap = false, flip = false) {
  const nr = rows.length, nc = rows[0].length, pos = [], idx = [];
  for (const r of rows) for (const p of r) pos.push(p[0], p[1], p[2]);
  const cols = wrap ? nc : nc - 1;
  for (let i = 0; i < nr - 1; i++) for (let j = 0; j < cols; j++) {
    const a = i * nc + j, b = i * nc + (j + 1) % nc, c = (i + 1) * nc + j, d = (i + 1) * nc + (j + 1) % nc;
    if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function mergeList(list) {
  if (!list.length) return null;
  const gs = list.map(g => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); return g; });
  let n = 0; for (const g of gs) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3); let o = 0;
  for (const g of gs) { P.set(g.attributes.position.array, o); N.set(g.attributes.normal.array, o); o += g.attributes.position.array.length; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  return out;
}
// pieza plana con contorno redondeado (faros, pilotos, rejilla), extruida hacia fuera de la chapa
function chaikin(pts, it = 2) {
  for (let k = 0; k < it; k++) { const o = []; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); } pts = o; }
  return pts;
}
function lensGeo(pts, depth = 0.05, it = 2) {
  const sh = new THREE.Shape(chaikin(pts, it).map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -depth + 0.012); g.deleteAttribute('uv'); return g;
}
const rrect = (w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
// matriz para apoyar una pieza en un punto de la chapa con normal n (z local = n, y local ≈ arriba)
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bm = new THREE.Matrix4();
function onSurface(geo, hit, off = 0, sd = 0) {
  const n = hit.n; _bx.crossVectors(_up, n); if (_bx.lengthSq() < 1e-6) _bx.set(1, 0, 0); _bx.normalize(); _by.crossVectors(n, _bx);
  if (sd && _bx.x * sd > 0) {           // la forma "hacia fuera" (x local +) queda hacia el lado sd (espejo: invertir caras)
    geo.scale(-1, 1, 1);
    if (geo.index) { const I = geo.index.array; for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; } }
    else { const A = geo.attributes.position.array; for (let i = 0; i < A.length; i += 9) for (let k = 0; k < 3; k++) { const t = A[i + 3 + k]; A[i + 3 + k] = A[i + 6 + k]; A[i + 6 + k] = t; } geo.computeVertexNormals(); }
  }
  _bm.makeBasis(_bx, _by, n).setPosition(hit.p.x + n.x * off, hit.p.y + n.y * off, hit.p.z + n.z * off);
  return geo.applyMatrix4(_bm);
}

// ---- ruedas (compartidas por tamaño y nivel de detalle)
const _wheelCache = new Map();
function wheelGeos(R, w, det) {
  const key = R + ':' + w + ':' + det; let e = _wheelCache.get(key); if (e) return e;
  const seg = det >= 2 ? 12 : det ? 10 : 6;           // detalle 0 (aparcados lejanos): 6 lados
  // neumático con perfil: flanco abombado, hombro y banda de rodadura
  const tp = det >= 2 ? [[0.66, -0.5], [0.86, -0.53], [0.97, -0.44], [1, -0.25], [1, 0.25], [0.97, 0.44], [0.86, 0.53], [0.66, 0.5]] : det ? [[0.66, -0.5], [0.95, -0.5], [1, 0], [0.95, 0.5], [0.66, 0.5]] : [[0.66, -0.5], [1, -0.4], [1, 0.4], [0.66, 0.5]];
  const tire = new THREE.LatheGeometry(tp.map(([r, y]) => new THREE.Vector2(r * R, y * w)), seg); tire.deleteAttribute('uv');
  // llanta: plato con radios (huecos oscuros) y buje; hacia +y (luego hacia fuera de cada lado)
  const rp = det >= 2 ? [[0.05, 0.49], [0.2, 0.47], [0.58, 0.42], [0.66, 0.47], [0.67, 0.1]] : det ? [[0.05, 0.47], [0.6, 0.42], [0.67, 0.47]] : [[0.05, 0.47], [0.67, 0.44]];
  const rim = new THREE.LatheGeometry(rp.map(([r, y]) => new THREE.Vector2(r * R, y * w)), seg); rim.deleteAttribute('uv');
  const holes = [];
  if (det >= 2) for (let k = 0; k < 5; k++) {
    const a0 = k / 5 * Math.PI * 2 + 0.22, a1 = a0 + Math.PI * 2 / 5 - 0.44, r0 = 0.25 * R, r1 = 0.55 * R, y = 0.455 * w;
    const P = [[a0 + 0.08, r0], [a1 - 0.08, r0], [a1, r1], [a0, r1]].map(([a, r]) => [Math.cos(a) * r, y + (r - r0) / (r1 - r0) * -0.03 * w + 0.004, Math.sin(a) * r]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P.flat(), 3)); g.setIndex([0, 2, 1, 0, 3, 2]); g.computeVertexNormals(); holes.push(g);
  }
  const hole = holes.length ? mergeList(holes) : null;
  const side = (g, sd) => g && g.clone().rotateZ(sd > 0 ? -Math.PI / 2 : Math.PI / 2);
  e = { tire: side(tire, 1), rim: [side(rim, -1), side(rim, 1)], hole: hole && [side(hole, -1), side(hole, 1)] };
  _wheelCache.set(key, e); return e;
}

// sección de la carrocería (mitad derecha, de abajo al centro del techo): [x normalizada, y normalizada]
const SEC = [[0, 0], [0.86, 0.015], [0.955, 0.08], [0.992, 0.24], [1, 0.46], [0.996, 0.66], [0.982, 0.8], [0.95, 0.9], [0.86, 0.975], [0.6, 1], [0, 1]];
const SEC1 = [[0, 0], [0.86, 0.015], [0.97, 0.12], [1, 0.46], [0.99, 0.74], [0.95, 0.9], [0.8, 0.99], [0, 1]];
function secX(sec, yn) {            // x normalizada del costado a una altura normalizada
  for (let i = 2; i < sec.length; i++) if (sec[i][1] >= yn) { const a = sec[i - 1], b = sec[i], t = (yn - a[1]) / Math.max(1e-6, b[1] - a[1]); return a[0] + (b[0] - a[0]) * t; }
  return sec[sec.length - 2][0];
}

function bodyModel(sp) {
  const top = cr(sp.top), bot = cr(sp.bot), HL = sp.L / 2, HW = sp.W / 2, gh = sp.gh;
  const ra = sp.R + 0.075;
  const archY = s => { let y = -9; for (const c of [sp.fz, sp.rz]) { const d = s - c; if (Math.abs(d) < ra) y = Math.max(y, sp.R + Math.sqrt(ra * ra - d * d) - 0.01); } return y; };
  // puesto (s, factor de planta) para un parámetro de estación
  const station = (st, grow = 0) => {
    if (st.z === 'M') return { s: st.s, hw: (HW + grow) * (1 - 0.018 * (st.s / HL) ** 2) };
    const F = st.z === 'F', cap = F ? sp.capF : sp.capR, p = F ? sp.pF : sp.pR;
    const k = Math.pow(Math.sin(st.t), 2 / p), c = Math.pow(Math.cos(st.t), 2 / p);
    const s = (F ? 1 : -1) * ((HL - cap) + (cap + grow) * k);
    return { s, hw: Math.max(0.0005, (HW + grow) * (1 - 0.018) * c) };
  };
  const floorY = s => bot(s) + 0.3;
  const tubA = gh.a0 - 0.32, tubC = sp.van ? gh.c0 - 0.05 : gh.c0 + (sp.hatch ? 0.32 : 0.25);
  const point = (st, xn, yn, grow = 0, opt = {}) => {
    const { s, hw } = station(st, grow);
    const yb = bot(s), yt = top(s);
    let y = yb + yn * (yt - yb) + (yn >= 1 ? grow : yn <= 0 ? -grow : 0), x = xn * hw;
    if (opt.tub && st.z === 'M' && s < tubA && s > tubC && xn <= 0.62 && yn >= 1) y = floorY(s);
    if (!opt.noArch && xn >= 0.85 && yn < 0.75) { const ay = archY(s); if (y < ay) y = ay; }
    return [x, y, -s];
  };
  return { top, bot, station, point, archY, floorY, ra, HL, HW, tubA, tubC };
}

function stationsFor(sp, det) {
  const HL = sp.L / 2, st = [], nc = det >= 2 ? 4 : det ? 3 : 2;
  for (let i = nc; i >= 1; i--) st.push({ z: 'R', t: i / nc * Math.PI / 2 });
  const s0 = -HL + sp.capR, s1 = HL - sp.capF, ra = sp.R + 0.075;
  const ms = [s0, s1];
  const na = det >= 2 ? 5 : det ? 4 : 3;
  for (const c of [sp.fz, sp.rz]) for (let k = 0; k <= na; k++) ms.push(c - ra * Math.cos(k / na * Math.PI));
  const gh = sp.gh; ms.push(gh.a0 - 0.32, gh.a0 - 0.3, gh.c0 + 0.3, gh.c0 + 0.32);
  ms.sort((a, b) => a - b);
  const step = det >= 2 ? 0.45 : det ? 0.6 : 0.9, out = [];
  for (let i = 0; i < ms.length; i++) {
    const s = ms[i]; if (s < s0 - 1e-6 || s > s1 + 1e-6) continue;
    if (out.length) { const last = out[out.length - 1]; if (s - last < 0.015) continue; const n = Math.floor((s - last) / step); for (let k = 1; k <= n; k++) out.push(last + (s - last) * k / (n + 1)); }
    out.push(s);
  }
  for (const s of out) st.push({ z: 'M', s });
  for (let i = 1; i <= nc; i++) st.push({ z: 'F', t: i / nc * Math.PI / 2 });
  return st;
}
// planta de una rodaja del habitáculo: rectángulo redondeado (s delante = sF, detrás = sR), media anchura hw
function outline(sF, sR, hw, rf, rr, bow, sideU, nc) {
  const P = [];      // mitad derecha, de delante (centro) a detrás (centro): [x, s]
  const xf = hw - rf, xr = hw - rr;
  for (let i = 0; i < 2; i++) { const x = xf * i / 2; P.push([x, sF + bow * (1 - (x / hw) ** 2)]); }
  for (let i = 0; i <= nc; i++) { const a = Math.PI / 2 * (1 - i / nc); P.push([xf + Math.cos(a) * rf, sF - rf + Math.sin(a) * rf + bow * (1 - ((xf + Math.cos(a) * rf) / hw) ** 2) * (1 - i / nc)]); }
  for (const u of sideU) P.push([hw, (sF - rf) + ((sR + rr) - (sF - rf)) * u]);
  for (let i = 0; i <= nc; i++) { const a = -Math.PI / 2 * i / nc; P.push([xr + Math.cos(a) * rr, sR + rr + Math.sin(a) * rr]); }
  for (let i = 1; i <= 2; i++) { const x = xr * (1 - i / 2); P.push([x, sR - bow * 0.5 * (1 - (x / hw) ** 2)]); }
  const L = P.slice(1, -1).reverse().map(([x, s]) => [-x, s]);
  return P.concat(L);       // anillo cerrado
}

// Construye un coche (por defecto, el compacto de 5 puertas de CAR_DIMS). opts: { materials, damage, kind, detail }.
// Devuelve un Group con userData { wheels:[{pivot,spin}], front:[pivot,pivot], mats, parts, deform, kind, spec }.
export function makeCar(color = CAR_COLORS[0], opts = {}) {
  const kHint = color != null && typeof color === 'object' && !color.isColor ? color.kind : null; color = unwrapColor(color);
  const kind = CAR_KINDS[opts.kind] ? opts.kind : CAR_KINDS[kHint] ? kHint : 'compacto', sp = CAR_KINDS[kind];
  const M = opts.materials || carMaterials(color, { old: sp.old });
  const det = opts.detail ?? (opts.damage ? 2 : opts.materials ? 1 : 2);
  const g = new THREE.Group();
  const B = bodyModel(sp), gh = sp.gh, R = sp.R, HL = B.HL;
  const sec = det >= 2 ? SEC : SEC1;
  // ---------------- carrocería
  const ST = stationsFor(sp, det);
  const ringOf = (st, grow = 0, o = {}) => {
    const r = [];
    for (let i = 0; i < sec.length; i++) r.push(B.point(st, sec[i][0], sec[i][1], grow, o));
    for (let i = sec.length - 2; i >= 1; i--) { const p = B.point(st, sec[i][0], sec[i][1], grow, o); r.push([-p[0], p[1], p[2]]); }
    // costados monótonos (el paso de rueda sube los puntos bajos)
    const n = sec.length;
    for (let i = 1; i < n - 1; i++) if (r[i][1] < r[i - 1][1] && sec[i][1] > 0.02 && !(o.tub && sec[i][1] >= 1)) { r[i][1] = r[i - 1][1]; r[r.length - i][1] = r[i][1]; }
    return r;
  };
  const bodyGeo = grid(ST.map(st => ringOf(st, 0, { tub: false })), true, true);
  const body = new THREE.Mesh(bodyGeo, M.paint); g.add(body);
  const caster = new THREE.Mesh(bodyGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const rc = new THREE.Raycaster();
  const hit = (x, y, z, dx, dy, dz) => {
    rc.set(new THREE.Vector3(x - dx * 4, y - dy * 4, z - dz * 4), new THREE.Vector3(dx, dy, dz)); rc.far = 8;
    const h = rc.intersectObject(caster, false)[0]; if (!h) return null;
    const n = h.face.normal.clone(); if (n.dot(rc.ray.direction) > 0) n.negate();
    return { p: h.point, n };
  };
  const front = (x, y) => hit(x, y, -HL - 1, 0, 0, 1), rear = (x, y) => hit(x, y, HL + 1, 0, 0, -1);
  const side = (sd, y, s) => hit(sd * 3, y, -s, -sd, 0, 0);
  const P = [], T = [];          // detalles fusionados: pintura y negro
  // ---------------- habitáculo
  const nc = det >= 2 ? 3 : 2;
  const hw0 = B.HW * 0.935, hw1 = hw0 - gh.tum;
  const uOf = s => ((gh.a0 - gh.rf) - s) / ((gh.a0 - gh.rf) - (gh.c0 + gh.rr));
  const sideU = [...new Set([0, 0.33, uOf(gh.b + 0.06), uOf(gh.b - 0.06), uOf(gh.c), 1].map(u => +Math.min(1, Math.max(0, u)).toFixed(3)))].sort((a, b) => a - b);
  if (det >= 2) sideU.splice(1, 0, 0.16);
  const rf1 = Math.min(gh.rf * 0.75, hw1 * 0.8), rr1 = Math.min(gh.rr * 0.8, hw1 * 0.8);
  const O0 = outline(gh.a0, gh.c0, hw0, gh.rf, gh.rr, 0.05, sideU, nc), O1 = outline(gh.a1, gh.c1, hw1, rf1, rr1, 0.03, sideU, nc);
  const yRoof = gh.roof, yTopG = yRoof - 0.035;
  const baseY = (x, s) => { const st = { z: 'M', s }; const yb = B.bot(s), yt = B.top(s); const xn = Math.min(1, Math.abs(x) / Math.max(0.3, B.station(st).hw)); let yn = 1; for (let i = 1; i < SEC.length; i++) if (SEC[i][0] <= xn && SEC[i - 1][0] >= xn) { const a = SEC[i - 1], b = SEC[i]; yn = a[1] + (b[1] - a[1]) * (xn - a[0]) / (b[0] - a[0] || 1); } return yb + yn * (yt - yb) - 0.012; };
  const row0 = O0.map(([x, s]) => [x, baseY(x, s), -s]);
  const row2 = O1.map(([x, s]) => [x, yTopG - 0.02 * (x / hw1) ** 2, -s]);
  const mid = (k, bulge) => row0.map((a, i) => { const b = row2[i]; const p = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; const r = Math.hypot(p[0], p[2] + (gh.a0 + gh.c0) / -2 * -1); void r; const nx = Math.sign(p[0]) * Math.abs(p[0]) / hw0; return [p[0] + nx * bulge, p[1], p[2]]; });
  const glassRows = det ? [row0, mid(0.5, 0.012), row2] : [row0, row2];
  const cabinGeo = grid(glassRows, true, true);
  const cabin = new THREE.Mesh(cabinGeo, M.glass); g.add(cabin);
  // techo: borde, bombeo y centro
  const ctr = [0, -(gh.a1 + gh.c1) / 2];
  const ringScale = (k, y) => O1.map(([x, s]) => [x * k, y - 0.02 * (x / hw1) ** 2 * k, -(ctr[1] * -1 + (s - ctr[1] * -1) * k) ]);
  void ringScale;
  const sc = (k, dy) => O1.map(([x, s]) => { const cs = (gh.a1 + gh.c1) / 2; return [x * k, yRoof + dy - 0.02 * (x * k / hw1) ** 2, -(cs + (s - cs) * (k * (hw1 - 0.0) / hw1))]; });
  const roofRows = det ? [row2.map(p => [p[0], p[1] - 0.004, p[2]]), sc(0.985, -0.004), sc(0.93, 0.012), sc(0.6, 0.022), sc(0.0, 0.026)] : [row2.map(p => [p[0], p[1] - 0.004, p[2]]), sc(0.93, 0.012), sc(0.0, 0.026)];
  const roofGeo = grid(roofRows, true, true);
  const roof = new THREE.Mesh(roofGeo, M.paint); g.add(roof);
  // forro del techo (por dentro, para que a través de las lunas no se vea el cielo)
  // normales de planta del contorno (hacia fuera)
  const nrm = (O, i) => { const a = O[(i - 1 + O.length) % O.length], b = O[(i + 1) % O.length]; let nx = -(b[1] - a[1]), ns = (b[0] - a[0]); const l = Math.hypot(nx, ns) || 1; nx /= l; ns /= l; if (nx * O[i][0] + ns * (O[i][1] - (gh.a0 + gh.c0) / 2) < 0) { nx = -nx; ns = -ns; } return [nx, ns]; };
  const colStrip = (i, half, out = 0.007) => {     // pilar a lo largo de la columna i del habitáculo
    const rows = glassRows.map((R0, k) => {
      const p = R0[i], n = k === glassRows.length - 1 ? nrm(O1, i) : nrm(O0, i), tx = -n[1], tz = n[0];
      return [-1, 0, 1].map(e => [p[0] + n[0] * out + tx * e * half, p[1], p[2] - n[1] * out - tz * e * half * -1]);
    });
    return grid(rows, false, true);
  };
  const colRange = (i0, i1, out = 0.006) => {      // franja de columnas consecutivas (pilar C ancho)
    const rows = glassRows.map((R0, k) => { const o = []; for (let i = i0; i <= i1; i++) { const p = R0[i], n = k === glassRows.length - 1 ? nrm(O1, i) : nrm(O0, i); o.push([p[0] + n[0] * out, p[1], p[2] - n[1] * out]); } return o; });
    return grid(rows, false, true);
  };
  const nHalf = (O0.length + 2) / 2;            // columnas de la mitad derecha: 0 .. nHalf-1
  const iSide0 = 2 + nc, iSideN = iSide0 + sideU.length - 1;
  const colOfU = u => iSide0 + sideU.findIndex(v => Math.abs(v - +Math.min(1, Math.max(0, u)).toFixed(3)) < 1e-6);
  const mirrorI = i => (O0.length - i) % O0.length;
  const iB0 = colOfU(uOf(gh.b + 0.06)), iB1 = colOfU(uOf(gh.b - 0.06)), iC = colOfU(uOf(gh.c));
  for (const mi of [i => i, mirrorI]) {
    P.push(colStrip(mi(iSide0), 0.045));                                    // pilar A
    if (!sp.van) { const a = mi(iB0), b = mi(iB1); P.push(colRange(Math.min(a, b), Math.max(a, b))); }   // pilar B
    // pilar C (y D en los largos): desde su inicio hasta la esquina trasera
    if (!sp.van) { const a = mi(iC), b = mi(iSideN + Math.ceil(nc / 2)); P.push(colRange(Math.min(a, b), Math.max(a, b))); }
  }
  void nHalf;
  // marco negro de las lunas laterales (junquillo de cintura)
  for (const sd of [-1, 1]) {
    const ids = []; for (let i = iSide0; i <= iSideN; i++) ids.push(sd > 0 ? i : mirrorI(i));
    const r0 = ids.map(i => { const p = row0[i]; return [p[0] + sd * 0.009, p[1] + 0.002, p[2]]; }), r1 = ids.map(i => { const p = row0[i]; return [p[0] + sd * 0.004, p[1] + 0.032, p[2]]; });
    T.push(grid(sd > 0 ? [r0, r1] : [r1, r0], false, true));
  }
  // ---------------- paragolpes integrados (cuelgan de un pivote en su extremo izquierdo)
  const dyB = Math.max(0, B.bot(0) - 0.2);          // altura libre extra (SUV, todoterreno): todo lo bajo, más arriba
  const bumper = (F) => {
    const ys = [0.27, 0.3, 0.4, 0.5, 0.53].map(y => y + dyB), gr = [0.0, 0.012, 0.016, 0.012, 0.002];
    const sts = []; const ncap = det >= 2 ? 6 : det ? 4 : 3;
    const sEdge = F ? sp.fz + B.ra + 0.04 : sp.rz - B.ra - 0.04, sCap = F ? HL - sp.capF : -HL + sp.capR;
    for (let k = 0; k <= 2; k++) sts.push({ z: 'M', s: sEdge + (sCap - sEdge) * k / 2 });
    for (let i = 1; i <= ncap; i++) sts.push({ z: F ? 'F' : 'R', t: i / ncap * Math.PI / 2 * 0.999 });
    const half = sd => sts.map(st => ys.map((y, k) => { const s = B.station(st).s, yb = B.bot(s), yt = B.top(s); const yy = Math.max(yb + 0.01, Math.min(yt - 0.01, y + (F ? 0 : 0.03))); const yn = (yy - yb) / Math.max(0.05, yt - yb); const p = B.point(st, secX(SEC, yn), yn, gr[k], { noArch: true }); return [sd * p[0], yy, p[2]]; }));
    const R1 = half(1), L1 = half(-1);
    const rowsR = R1[0].map((_, k) => R1.map(r => r[k])), rowsL = L1[0].map((_, k) => L1.map(r => r[k]).reverse());
    const rows = rowsL.map((r, k) => r.concat(rowsR[k].slice(1)));
    return grid(rows, false, !F);
  };
  const W = sp.W;
  const mkBump = (F) => {
    const geo = bumper(F); const pv = new THREE.Group(); pv.position.set(-(W - 0.02) / 2, 0.33, F ? -(HL + 0.02) : HL + 0.02); g.add(pv);
    geo.translate((W - 0.02) / 2, -0.33, F ? HL + 0.02 : -(HL + 0.02));
    const m = new THREE.Mesh(geo, M.paint); pv.add(m); return pv;
  };
  const bumpF = mkBump(true), bumpR = mkBump(false);
  // ---------------- luces, rejilla, matrículas
  const lights = { head: [], tail: [], rev: [], mirror: [] };
  const lensIt = det >= 2 ? 2 : det ? 1 : 0;
  const lensAt = (h, pts, mat, sd, off = -0.004, depth = 0.045) => { if (!h) return null; const m = new THREE.Mesh(onSurface(lensGeo(pts, depth, lensIt), h, off, sd), mat); g.add(m); return m; };
  const hx = B.HW - 0.32, hy = B.top(HL - 0.15) - 0.09;
  const tl = sp.tl || [0.24, 0.11, 0.24, 0.13];
  const tx = sp.van ? B.HW - 0.24 : B.HW - tl[2], ty = sp.van ? (sp.top[0][1] > 2 ? 1.3 : 1.05) : B.top(-HL + 0.1) - tl[3];
  const headShape = sp.old ? rrect(0.17, 0.15) : [[-0.15, -0.04], [0.1, -0.055], [0.16, -0.01], [0.15, 0.045], [-0.14, 0.05]];
  const tailShape = sp.van ? rrect(0.12, 0.36) : sp.old ? rrect(tl[0], tl[1]) : [[-tl[0] / 2, -tl[1] * 0.45], [tl[0] * 0.46, -tl[1] * 0.6], [tl[0] / 2 + 0.01, tl[1] * 0.45], [-tl[0] * 0.46, tl[1] * 0.55]];
  for (const sd of [-1, 1]) {
    const hh = front(sd * hx, hy), th = rear(sd * tx, ty), rh = rear(sd * (tx - 0.2), ty - (sp.van ? 0.2 : 0.02));
    const h = lensAt(hh, headShape, M.head, -sd) || new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.05), M.head);
    const t = lensAt(th, tailShape, M.tail, -sd) || new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.05), M.tail);
    const r = lensAt(rh, rrect(0.08, 0.05), M.rev, 0) || new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.05), M.rev);
    if (!h.parent) g.add(h); if (!t.parent) g.add(t); if (!r.parent) g.add(r);
    lights.head.push(h); lights.tail.push(t); lights.rev.push(r);
    // intermitente delantero (ámbar no: va con el faro) y repetidor lateral
    // retrovisor: carcasa en pintura con brazo negro y espejo
    const sM = gh.a0 - 0.14, yM = B.top(sM) + 0.07, xM = hw0 + 0.02;
    const mg = new THREE.SphereGeometry(1, det >= 2 ? 8 : det ? 6 : 4, det >= 2 ? 5 : det ? 4 : 3); mg.scale(0.11, 0.065, 0.05); mg.translate(sd * (xM + 0.1), yM + 0.03, -sM + 0.03); mg.deleteAttribute('uv');
    const mir = new THREE.Mesh(mg, M.paint); g.add(mir); lights.mirror.push(mir);
    T.push(new THREE.BoxGeometry(0.1, 0.03, 0.05).translate(sd * (xM + 0.03), yM, -sM + 0.03));
    T.push(new THREE.PlaneGeometry(0.18, 0.09).rotateY(Math.PI).translate(sd * (xM + 0.1), yM + 0.03, -sM + 0.075).rotateY(0));
    // manetas y juntas de puertas
    const yH = B.top(0) - 0.1;
    const doorS = sp.van ? [gh.a0 - 0.35] : [gh.a0 - 0.45, gh.b - 0.18];
    for (const s of doorS) { const h2 = side(sd, yH, s); if (h2) T.push(onSurface(lensGeo(rrect(0.15, 0.03), 0.03, 1), h2, 0.008)); }
    const seams = sp.van ? [gh.a0 - 0.08, gh.c - 0.02, -0.3] : [gh.a0 - 0.06, gh.b + 0.05, gh.b - 0.05, (sp.hatch ? gh.c + 0.12 : gh.c0 + 0.1)];
    if (det) for (const s of seams) {
      const pts = []; const y0 = B.bot(s) + 0.06, y1 = B.top(s) - 0.035;
      if (B.archY(s) > y0 - 0.05) continue;
      for (let k = 0; k <= 4; k++) { const hs = side(sd, y0 + (y1 - y0) * k / 4, s); if (hs) pts.push(hs); }
      if (pts.length < 2) continue;
      const rows = [pts.map(h3 => [h3.p.x + h3.n.x * 0.003, h3.p.y, h3.p.z - 0.005]), pts.map(h3 => [h3.p.x + h3.n.x * 0.003, h3.p.y, h3.p.z + 0.005])];
      T.push(grid(sd > 0 ? rows : rows.reverse(), false, false));
    }
    // faldón negro (bajos) entre ruedas
    const sk = []; const sa = sp.rz + B.ra + 0.02, sb = sp.fz - B.ra - 0.02;
    for (let k = 0; k <= 4; k++) { const s = sa + (sb - sa) * k / 4, yb = B.bot(s); sk.push([[sd * (B.station({ z: 'M', s }).hw * 0.96 + 0.004), yb - 0.005, -s], [sd * (B.station({ z: 'M', s }).hw * 0.985 + 0.004), yb + 0.09, -s]]); }
    T.push(grid([sk.map(p => p[0]), sk.map(p => p[1])], false, sd < 0));
    // pasos de rueda: aleta interior oscura
    for (const c of [sp.fz, sp.rz]) {
      const rows = []; const n = det >= 2 ? 9 : det ? 6 : 4;
      for (const xx of [sd * (B.HW * 0.55), sd * (B.HW * 0.93)]) { const r = []; for (let k = 0; k <= n; k++) { const a = Math.PI * k / n; r.push([xx, R + Math.sin(a) * (B.ra - 0.012), -(c + Math.cos(a) * (B.ra - 0.012))]); } rows.push(r); }
      T.push(grid(rows, false, sd > 0));
      // SUV / todoterreno: moldura negra en el borde del paso de rueda (más marcado)
      if (sp.clad) {
        const r2 = []; const nA = det >= 2 ? 10 : det ? 7 : 5;
        for (const [rr, out] of [[B.ra - 0.01, 0.006], [B.ra + 0.075, 0.016]]) {
          const r = [];
          for (let k = 0; k <= nA; k++) {
            const a = Math.PI * k / nA, ss = c + Math.cos(a) * rr, y = Math.max(B.bot(ss) + 0.02, R + Math.sin(a) * rr * 1.02);
            const yn = Math.min(0.75, Math.max(0, (y - B.bot(ss)) / Math.max(0.05, B.top(ss) - B.bot(ss))));
            r.push([sd * (B.station({ z: 'M', s: ss }).hw * secX(SEC, yn) + out), y, -ss]);
          }
          r2.push(r);
        }
        T.push(grid(r2, false, sd < 0));
      }
    }
    // faldón del SUV / todoterreno: también negro y más alto
    if (sp.clad) {
      const sk2 = []; const sa = sp.rz + B.ra + 0.06, sb = sp.fz - B.ra - 0.06;
      for (let k = 0; k <= 2; k++) { const s = sa + (sb - sa) * k / 2, yb = B.bot(s), hw = B.station({ z: 'M', s }).hw; sk2.push([[sd * (hw * 0.99 + 0.012), yb + 0.03, -s], [sd * (hw * 0.995 + 0.012), yb + 0.17, -s]]); }
      T.push(grid([sk2.map(p => p[0]), sk2.map(p => p[1])], false, sd < 0));
    }
  }
  // rejilla (calandra) y toma inferior
  const gy = B.top(HL - 0.15) - 0.17, gh2 = front(0, gy) || front(0.03, gy) || front(0.03, gy - 0.05);
  const grille = new THREE.Mesh(gh2 ? onSurface(lensGeo(sp.old ? rrect(0.5, 0.14) : [[-0.3, -0.05], [0.3, -0.05], [0.27, 0.05], [-0.27, 0.05]], 0.04, 1), gh2, -0.004) : new THREE.BoxGeometry(0.7, 0.12, 0.04).translate(0, gy, -HL - 0.01), M.trim);
  g.add(grille);
  { const h2 = front(0, 0.33 + dyB); if (h2) { const lip = new THREE.Mesh(onSurface(lensGeo(rrect(1.0, 0.08), 0.05), h2, 0.02), M.trim); bumpF.add(lip); lip.applyMatrix4(new THREE.Matrix4().makeTranslation((W - 0.02) / 2 * -1, -0.33, HL + 0.02).invert().invert()); lip.position.set(-(W - 0.02) / 2 * -1 - (W - 0.02), 0, 0); lip.position.set(-bumpF.position.x, -bumpF.position.y, -bumpF.position.z); lip.name = 'lip'; } }
  // tercera luz de freno
  const s3 = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.035, 0.04), M.tail); if (sp.hatch) s3.position.set(0, yRoof - 0.06, -gh.c1 + 0.08); else s3.position.set(0, B.top(gh.c0 - 0.12) + 0.03, -(gh.c0 - 0.12)); if (!sp.van) g.add(s3);
  // matrículas (520x110 mm), sobre el paragolpes delantero y el portón
  const pg = new THREE.PlaneGeometry(0.52, 0.11);
  const pfh = front(0, 0.39 + dyB), prh = rear(0, sp.van ? 0.62 : Math.max(0.55, ty - 0.2));
  const pf = new THREE.Mesh(pg, M.plate); if (pfh) { pf.position.copy(pfh.p).addScaledVector(pfh.n, 0.03); pf.lookAt(pf.position.clone().add(pfh.n)); } else { pf.position.set(0, 0.36, -HL - 0.1); pf.rotation.y = Math.PI; } g.add(pf);
  const pr = new THREE.Mesh(pg, M.plate); if (prh) { pr.position.copy(prh.p).addScaledVector(prh.n, 0.012); pr.lookAt(pr.position.clone().add(prh.n)); } else pr.position.set(0, 0.6, HL + 0.03); g.add(pr);
  // limpiaparabrisas y antena
  for (const x of [-0.42, 0.18]) { const p = row0[1]; const wz = p[2] + 0.06; T.push(new THREE.BoxGeometry(0.62, 0.012, 0.018).rotateY(-0.12).rotateX(-0.6).translate(x, p[1] + 0.035, wz)); }
  if (det) T.push(new THREE.CylinderGeometry(0.004, 0.007, 0.36, 4).rotateX(0.45).translate(0.2, yRoof + 0.17, -gh.c1 - 0.25));
  // interior: salpicadero, volante y asientos (se ven a través de las lunas)
  if (opts.interior !== false && det === 0) {
    // lejos: un bloque oscuro que llena el habitáculo (las lunas son semitransparentes)
    const yf = B.floorY(0), s0 = Math.min(gh.a0 - 0.2, B.tubA), s1 = sp.van ? gh.c0 + 0.05 : Math.max(gh.c0 + 0.15, B.tubC);
    T.push(new THREE.BoxGeometry(hw0 * 1.8, Math.max(0.3, yTopG - yf - 0.1), Math.max(0.3, s0 - s1)).translate(0, (yTopG - 0.1 + yf) / 2, -(s0 + s1) / 2));
  } else if (opts.interior !== false) {
    const yf = B.floorY(0), sDash = B.tubA + 0.02;
    T.push(new THREE.BoxGeometry(sp.W - 0.3, 0.07, 0.5).translate(0, B.top(sDash) - 0.04, -sDash - 0.1));
    T.push(new THREE.BoxGeometry(sp.W - 0.3, 0.02, Math.max(0.2, B.tubA - B.tubC)).translate(0, yf + 0.01, -(B.tubA + B.tubC) / 2));
    const wheelG = new THREE.TorusGeometry(0.17, 0.018, 4, det >= 2 ? 12 : 8); wheelG.rotateX(-0.45);
    T.push(wheelG.translate(-0.37, B.top(sDash) + 0.02, -sDash + 0.32));
    const seat = (x, s, w) => { T.push(new THREE.BoxGeometry(w, 0.14, 0.48).translate(x, yf + 0.18, -s)); T.push(new THREE.BoxGeometry(w * 0.92, 0.56, 0.12).rotateX(0.18).translate(x, yf + 0.5, -s + 0.25)); T.push(new THREE.BoxGeometry(w * 0.5, 0.15, 0.09).translate(x, yf + 0.86, -s + 0.3)); };
    const sF = sDash - 0.75; seat(-0.37, sF, 0.48); seat(0.37, sF, 0.48);
    if (!sp.van && sF - 0.85 > B.tubC + 0.25) seat(0, sF - 0.85, sp.W - 0.42);
  }
  // ---------------- detalles fusionados
  const detP = P.length ? new THREE.Mesh(mergeList(P), M.paint) : null; if (detP) g.add(detP);
  const sill = new THREE.Mesh(mergeList(T), M.trim); g.add(sill);
  // ---------------- ruedas: neumático + llanta (+ huecos de los radios); pivote (dirección) -> giro
  const WG = wheelGeos(R, sp.W > 1.7 ? 0.21 : 0.19, det);
  const wheels = [], frontW = [];
  for (const [sx, s] of [[-1, sp.fz], [1, sp.fz], [-1, sp.rz], [1, sp.rz]]) {
    const pivot = new THREE.Group(); pivot.position.set(sx * sp.track / 2, R, -s); g.add(pivot);
    const spin = new THREE.Group(); pivot.add(spin);
    spin.add(new THREE.Mesh(WG.tire, M.tire), new THREE.Mesh(WG.rim[sx > 0 ? 1 : 0], M.rim));
    if (WG.hole) spin.add(new THREE.Mesh(WG.hole[sx > 0 ? 1 : 0], M.trim));
    wheels.push({ pivot, spin });
    if (s > 0) frontW.push(pivot);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = o.material !== M.glass; o.receiveShadow = true; } });
  // mallas deformables (abolladuras): se guardan sus posiciones originales para poder repararlas
  const deform = [body, roof, cabin, grille, sill, ...lights.mirror, ...lights.head, ...lights.tail, ...lights.rev, bumpF.children[0], bumpR.children[0]];
  if (detP) deform.push(detP);
  // puntos para las piezas de daño (capó, puertas, grietas) según la tipología
  const hard = {
    hood: { s: gh.a0 - 0.02, y: B.top(gh.a0 - 0.02) + 0.005, len: Math.max(0.4, gh.a0 - (HL - sp.capF * 0.4)), w: sp.W - 0.24 },
    door: { s: gh.a0 - 0.04, y: B.bot(gh.a0) + 0.04, h: B.top(0) - B.bot(0) - 0.08, len: sp.van ? 1.0 : Math.min(1.36, gh.a0 - gh.b + 0.1 + (gh.b - gh.c) * 0.95) },
    wsh: { a: [gh.a0, B.top(gh.a0)], b: [gh.a1, yRoof], w: hw0 * 2 - 0.2 },
    rwin: sp.van ? null : { a: [gh.c0, B.top(gh.c0)], b: [gh.c1, yRoof], w: hw1 * 2 - 0.1 },
  };
  g.userData = { wheels, front: frontW, mats: M, parts: { body, roof, cabin, grille, bumpF, bumpR, lights }, deform, kind, spec: sp, hard, bodyModel: B };
  return g;
}
// Banda pegada a la chapa de un costado (rotulación: franja de la patrulla, cuadros de la ambulancia). sd: lado
// (+1 derecho, −1 izquierdo); y0..y1 alturas; s0..s1 tramo (s hacia delante). La u de la textura crece de izquierda
// a derecha vista desde ese costado: el texto se lee bien (no en espejo) por los dos lados.
export function carBand(car, sd, y0, y1, s0, s1, n = 14, off = 0.008) {
  const B = car.userData.bodyModel, sp = car.userData.spec, pos = [], uv = [], idx = [];
  const lo = -B.HL + sp.capR + 0.01, hi = B.HL - sp.capF - 0.01; s0 = Math.max(lo, s0); s1 = Math.min(hi, s1);
  for (let i = 0; i <= n; i++) {
    const ss = s0 + (s1 - s0) * i / n, hw = B.station({ z: 'M', s: ss }).hw, yb = B.bot(ss), yt = B.top(ss), t = i / n;
    for (const [y, v] of [[y0, 0], [y1, 1]]) {
      const yn = Math.min(0.999, Math.max(0, (y - yb) / Math.max(0.05, yt - yb)));
      pos.push(sd * (hw * secX(SEC, yn) + off), y, -ss); uv.push(sd > 0 ? t : 1 - t, v);
    }
  }
  for (let i = 0; i < n; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; if (sd > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// ------------------------------------------------------------------ daños visibles del coche
// Textura de luna agrietada (telaraña desde un punto de impacto + grietas sueltas), transparente.
let _crackMat = null;
export function crackMat() {
  if (_crackMat) return _crackMat;
  if (typeof document === 'undefined') return (_crackMat = new THREE.MeshBasicMaterial({ visible: false }));
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  let s = 12345; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.strokeStyle = 'rgba(235,240,245,0.85)'; g.lineCap = 'round';
  const hub = (cx, cy, R, n) => {
    const rays = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + r() * 0.4; let x = cx, y = cy; const pts = [[x, y]];
      for (let k = 0; k < 7; k++) { const l = R / 7 * (0.6 + r() * 0.8), aa = a + (r() - 0.5) * 0.5; x += Math.cos(aa) * l; y += Math.sin(aa) * l; pts.push([x, y]); }
      rays.push(pts);
      g.lineWidth = 1.6 - i % 2 * 0.6; g.beginPath(); pts.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke();
    }
    for (let ring = 1; ring < 5; ring++) {          // anillos concéntricos entre radios
      g.lineWidth = 0.9; g.beginPath();
      rays.forEach((pts, i) => { const p = pts[Math.min(pts.length - 1, ring + (i % 2))]; if (!i) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
      g.closePath(); g.stroke();
    }
    g.fillStyle = 'rgba(240,244,248,0.55)'; g.beginPath(); g.arc(cx, cy, 6, 0, 7); g.fill();
  };
  hub(96, 110, 150, 13); hub(190, 60, 70, 8);
  for (let i = 0; i < 10; i++) { g.lineWidth = 0.8; g.beginPath(); let x = r() * 256, y = r() * 256; g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (r() - 0.5) * 60; y += (r() - 0.5) * 60; g.lineTo(x, y); } g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return (_crackMat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0.9 }));
}
// Piezas que solo existen con daños (no se crean en las plantillas fusionadas del tráfico ni de los aparcados):
// capó levantado (bisagra junto al parabrisas), puertas que no cierran (bisagra delantera) y lunas agrietadas.
export function ensureDamageParts(car) {
  const u = car.userData, P = u.parts; if (!P || P.hood) return P;
  const M = u.mats, W = u.spec?.W ?? CAR_DIMS.width, H = u.hard;
  const hd = H?.hood || { s: 0.78, y: 0.905, len: 1.12, w: W - 0.22 };
  const hood = new THREE.Group(); hood.position.set(0, hd.y, -hd.s); car.add(hood);
  { const hg = new THREE.BoxGeometry(hd.w, 0.025, hd.len, 6, 1, 4); const A = hg.attributes.position; for (let i = 0; i < A.count; i++) A.setY(i, A.getY(i) - 0.06 * (A.getX(i) / (hd.w / 2)) ** 2); hg.computeVertexNormals();
    const hm = new THREE.Mesh(hg, M.paint); hm.position.set(0, -0.03, -hd.len / 2); hm.rotation.x = 0.1; hm.castShadow = true; hood.add(hm); }
  hood.visible = false;
  const dd = H?.door || { s: 0.74, y: 0.24, h: 0.66, len: 1.36 };
  const doors = [];
  for (const sd of [-1, 1]) {
    const pv = new THREE.Group(); pv.position.set(sd * (W / 2 + 0.012), dd.y, -dd.s); car.add(pv);
    const dm = new THREE.Mesh(new THREE.BoxGeometry(0.035, dd.h, dd.len, 1, 2, 4), M.paint); dm.position.set(0, dd.h / 2, dd.len / 2); dm.castShadow = true; pv.add(dm);
    const hdl = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 0.14), M.trim); hdl.position.set(sd * 0.02, dd.h * 0.9, dd.len * 0.8); pv.add(hdl);
    pv.visible = false; pv.userData.side = sd; doors.push(pv);
  }
  const crack = crackMat();
  let wsh, rwin;
  if (H?.wsh) {
    const a = H.wsh.a, b = H.wsh.b, len = Math.hypot(a[0] - b[0], a[1] - b[1]);
    wsh = new THREE.Mesh(new THREE.PlaneGeometry(H.wsh.w, len * 0.92), crack); wsh.position.set(0, (a[1] + b[1]) / 2, -(a[0] + b[0]) / 2); wsh.rotation.x = Math.atan2(a[0] - b[0], b[1] - a[1]) + Math.PI; wsh.translateZ(0.014);
  } else { wsh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.0), crack); wsh.position.set(0, 1.2, -0.4); wsh.rotation.x = Math.atan2(-0.8, -0.6); wsh.translateZ(0.012); }
  if (H?.rwin) {
    const a = H.rwin.a, b = H.rwin.b, len = Math.hypot(a[0] - b[0], a[1] - b[1]);
    rwin = new THREE.Mesh(new THREE.PlaneGeometry(H.rwin.w, len * 0.92), crack); rwin.position.set(0, (a[1] + b[1]) / 2, -(a[0] + b[0]) / 2); rwin.rotation.x = Math.atan2(a[0] - b[0], b[1] - a[1]); rwin.translateZ(0.014);
  } else { rwin = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.62), crack); rwin.position.set(0, 1.22, 1.72); rwin.rotation.x = Math.atan2(-0.56, 0.83); rwin.translateZ(0.012); }
  car.add(wsh); car.add(rwin); wsh.visible = rwin.visible = false;
  Object.assign(P, { hood, doors, wsh, rwin });
  u.deform.push(hood.children[0], ...doors.map(d => d.children[0]));
  return P;
}
let _brokenLight = null;
export function brokenLightMat() {
  return _brokenLight || (_brokenLight = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.9, metalness: 0.1 }));
}

// matriz de una malla relativa al coche (sube por los padres hasta el grupo raíz)
const _m4 = new THREE.Matrix4(), _mi = new THREE.Matrix4(), _v3 = new THREE.Vector3(), _d3 = new THREE.Vector3();
function relMatrix(mesh, root, out) {
  out.identity();
  for (let o = mesh; o && o !== root; o = o.parent) { o.updateMatrix(); out.premultiply(o.matrix); }
  return out;
}
// Abolladura en el sistema del coche (x derecha, y arriba, z atrás; frente a −z): los vértices a menos de
// radius de (px,py,pz) se desplazan en la dirección (dx,dy,dz) hasta depth (caída suave + algo de arrugado);
// cada vértice no se aleja más de maxDisp de su posición original.
export function dentCar(car, px, py, pz, dx, dy, dz, radius, depth, maxDisp = 0.55) {
  const list = car.userData.deform; if (!list) return 0;
  let moved = 0;
  for (const m of list) {
    const geo = m.geometry, P = geo.attributes.position;
    relMatrix(m, car, _m4); _mi.copy(_m4).invert();
    _v3.set(px, py, pz).applyMatrix4(_mi);
    _d3.set(dx, dy, dz).transformDirection(_mi);
    // descarte rápido por esfera envolvente
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const bs = geo.boundingSphere;
    if (bs.center.distanceTo(_v3) > bs.radius + radius) continue;
    if (!m.userData.orig) m.userData.orig = Float32Array.from(P.array);
    const O = m.userData.orig, A = P.array, r2 = radius * radius;
    let any = false;
    for (let i = 0; i < A.length; i += 3) {
      const ex = A[i] - _v3.x, ey = A[i + 1] - _v3.y, ez = A[i + 2] - _v3.z, d2 = ex * ex + ey * ey + ez * ez;
      if (d2 >= r2) continue;
      const t = 1 - Math.sqrt(d2) / radius, w = t * t * (3 - 2 * t);
      // arrugado: ruido determinista según la posición original
      const n = Math.sin(O[i] * 23.1 + O[i + 2] * 17.3) * Math.sin(O[i + 1] * 19.7 - O[i + 2] * 11.1);
      const k = depth * w * (0.82 + 0.36 * n);
      let nx = A[i] + _d3.x * k, ny = A[i + 1] + _d3.y * k, nz = A[i + 2] + _d3.z * k;
      const ox = nx - O[i], oy = ny - O[i + 1], oz = nz - O[i + 2], ol = Math.hypot(ox, oy, oz);
      if (ol > maxDisp) { const f = maxDisp / ol; nx = O[i] + ox * f; ny = O[i + 1] + oy * f; nz = O[i + 2] + oz * f; }
      A[i] = nx; A[i + 1] = ny; A[i + 2] = nz; any = true;
    }
    if (any) { P.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere(); moved++; }
  }
  return moved;
}
// Deshace todas las abolladuras y piezas sueltas (taller / reparación)
export function repairCarMesh(car) {
  const u = car.userData; if (!u.deform) return;
  for (const m of u.deform) {
    const O = m.userData.orig; if (!O) continue;
    m.geometry.attributes.position.array.set(O); m.geometry.attributes.position.needsUpdate = true;
    m.geometry.computeVertexNormals(); m.geometry.computeBoundingSphere(); m.userData.orig = null;
  }
  const P = u.parts, M = u.mats;
  P.bumpF.rotation.set(0, 0, 0); P.bumpR.rotation.set(0, 0, 0);
  if (P.hood) {
    P.hood.visible = false; P.hood.rotation.set(0, 0, 0);
    for (const d of P.doors) { d.visible = false; d.rotation.set(0, 0, 0); }
    P.wsh.visible = P.rwin.visible = false;
  }
  P.lights.head.forEach(m => { m.material = M.head; }); P.lights.tail.forEach(m => { m.material = M.tail; }); P.lights.rev.forEach(m => { m.material = M.rev; });
  P.cabin.material = M.glass;
  for (const w of u.wheels) { w.spin.scale.set(1, 1, 1); }
}

// Actualiza ruedas y luces. steer en rad (+ = a la derecha), spinDelta en rad.
export function animateCar(car, steer, spinDelta, braking, reversing) {
  const u = car.userData;
  for (const p of u.front) p.rotation.y = -steer;
  for (const w of u.wheels) w.spin.rotation.x += spinDelta;
  u.mats.tail.emissiveIntensity = braking ? 2.2 : 0.15;
  u.mats.rev.emissiveIntensity = reversing ? 1.5 : 0;
}

// ------------------------------------------------------------------ ambulancia (furgón de transporte sanitario)
// Amarilla con banda de cuadros verdes y amarillos, rotativos azules y «AMBULANCIA» invertida en el frontal.
function checkerTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 32; const g = c.getContext('2d');
  for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#1f8a3c' : '#f3d61c'; g.fillRect(i * 16, j * 16, 16, 16); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; return t;
}
function wordTexture(text, mirror) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d');
  g.fillStyle = '#f3d61c'; g.fillRect(0, 0, 512, 96);
  if (mirror) { g.translate(512, 0); g.scale(-1, 1); }
  g.fillStyle = '#1f6b34'; g.font = 'bold 64px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function makeAmbulance() {
  // furgón grande de la familia de la furgoneta (carrocería por secciones), amarillo, con su rotulación
  const yellowHex = 0xf0d22a;
  const M = carMaterials(yellowHex, { old: true });
  M.paint.roughness = 0.45;
  const g = makeCar(yellowHex, { kind: 'furgon', materials: M, detail: 2 });
  const sp = g.userData.spec, B = g.userData.bodyModel, W = sp.W, L = sp.L, R = sp.R, HL = L / 2;
  const bandM = (tex) => new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 });
  const archTop = R + B.ra + 0.04, boxS0 = -HL + 0.12, boxS1 = sp.gh.c0 - 0.06;
  for (const sd of [-1, 1]) {
    // banda de cuadros a lo largo de todo el costado (por encima de los pasos de rueda)
    const tex = checkerTexture(); tex.repeat.set(2.6, 1);
    g.add(new THREE.Mesh(carBand(g, sd, archTop + 0.02, archTop + 0.3, -HL + 0.1, HL - 0.5, 18), bandM(tex)));
    // rótulo en el furgón, legible por los dos lados
    g.add(new THREE.Mesh(carBand(g, sd, 1.62, 2.02, boxS0 + 0.5, boxS1 - 0.2, 8), bandM(wordTexture('AMBULANCIA', false))));
  }
  // frontal: AMBULANCIA invertida sobre el capó (para leerse por el retrovisor)
  const front = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.2), new THREE.MeshStandardMaterial({ map: wordTexture('AMBULANCIA', true), roughness: 0.5 }));
  const fs = HL - 0.62; front.position.set(0, B.top(fs) + 0.012, -fs); front.rotation.x = -Math.PI / 2 + 0.28; g.add(front);
  // puertas traseras (se abren al cargar la camilla)
  const doors = [];
  for (const sd of [-1, 1]) {
    const pv = new THREE.Group(); pv.position.set(sd * (W / 2 - 0.06), 0.5, HL + 0.02); g.add(pv);
    const d = new THREE.Mesh(new THREE.BoxGeometry(W / 2 - 0.1, 1.9, 0.04), M.paint); d.position.set(-sd * (W / 4 - 0.05), 0.97, 0); pv.add(d);
    const wd = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.42), M.glass); wd.position.set(-sd * (W / 4 - 0.05), 1.45, 0.025); pv.add(wd);
    const ck = checkerTexture(); ck.repeat.set(0.45, 1);
    const cb = new THREE.Mesh(new THREE.PlaneGeometry(W / 2 - 0.12, 0.26), new THREE.MeshStandardMaterial({ map: ck, roughness: 0.5 })); cb.position.set(-sd * (W / 4 - 0.05), archTop - 0.34, 0.023); pv.add(cb);
    doors.push(pv);
  }
  // rotativos azules (barra sobre la cabina y dos detrás, en el techo del furgón)
  const lens = [];
  const yTop = sp.top[1][1];
  const bar = new THREE.Group(); bar.position.set(0, yTop + 0.06, -(sp.gh.c0 - 0.35)); g.add(bar);
  bar.add(new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, 0.28), new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.6 })));
  for (const sd of [-1, 1]) {
    const m = new THREE.MeshBasicMaterial({ color: 0x0b1f55 }); lens.push(m);
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.24), m); l.position.set(sd * 0.36, 0.08, 0); bar.add(l);
    const m2 = new THREE.MeshBasicMaterial({ color: 0x0b1f55 }); lens.push(m2);
    const l2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.16), m2); l2.position.set(sd * (W / 2 - 0.18), yTop + 0.07, HL - 0.2); g.add(l2);
  }
  g.traverse(o => { if (o.isMesh && o.material.map) o.castShadow = false; });
  Object.assign(g.userData, { lens, doors, halfL: L / 2, halfW: W / 2, wheelR: R });
  return g;
}

// ------------------------------------------------------------------ autobús interurbano
// Blanco con faldón y filetes verdes, sin logotipos. Carrocería por secciones (aristas redondeadas, frente con
// parabrisas de una pieza, pasos de rueda), lunas con montantes, paragolpes, grupos ópticos, retrovisores de
// brazo y climatizador. Frente a −z, suelo en y = 0. mats: { paint, glass, trim, misc (vertexColors), head, tail }.
// Medidas: largo 11,6, ancho 2,5; puertas (hueco oscuro) a la derecha en z = −hl + 1,6 y z = 0,8.
export function makeBusModel(mats = null) {
  const M = mats || { paint: new THREE.MeshStandardMaterial({ color: 0xf1f3f1, roughness: 0.4, metalness: 0.2 }), glass: glassMat(),
    trim: new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.75 }), misc: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, vertexColors: true }),
    head: new THREE.MeshStandardMaterial({ color: 0xf2f0e6, emissive: 0xfff4d0, emissiveIntensity: 0.3, roughness: 0.2 }), tail: new THREE.MeshStandardMaterial({ color: 0x8a0d0b, emissive: 0xff1a10, emissiveIntensity: 0.15 }) };
  const L = 11.6, W = 2.5, hl = L / 2, hw = W / 2, G = 0x2f8f4a, K = 0x141618, H = 3.18, y0 = 0.34;
  const g = new THREE.Group();
  const vcol = (geo, hex) => { geo = geo.index ? geo.toNonIndexed() : geo; for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal') geo.deleteAttribute(k); const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); return geo; };
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  // ---- casco: sección rectangular de esquinas redondeadas (radio abajo 0,1, arriba 0,32), extruida a lo largo;
  // los extremos se redondean en planta (radio 0,22) y el techo baja un poco sobre el parabrisas
  const axles = [-hl + 2.5, hl - 3.1], wr = 0.5, ra = wr + 0.1;
  const archY = z => { let y = -9; for (const c of axles) { const d = z - c; if (Math.abs(d) < ra) y = Math.max(y, wr + Math.sqrt(ra * ra - d * d)); } return y; };
  const ring = (z, inset, yTop) => {
    const P = [], rb = 0.1, rt = 0.32, w = hw - inset, yb = Math.max(y0 + inset * 0.6, archY(z)), yt = yTop - inset * 0.4;
    const arc = (cx, cy, r, a0, a1, n) => { for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; P.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } };
    P.push([0.001, yb]);
    arc(w - rb, yb + rb, rb, -Math.PI / 2, 0, 2);
    arc(w - rt, yt - rt, rt, 0, Math.PI / 2, 3);
    P.push([0.001, yt]);
    const half = P.map(([x, y]) => [x, y, z]);
    return half.concat(half.slice(1, -1).reverse().map(([x, y]) => [-x, y, z]));
  };
  const zs = [];
  const cap = 0.22, nC = 4;
  for (let i = nC; i >= 1; i--) zs.push([-(hl - cap + cap * Math.sin(i / nC * Math.PI / 2)), cap * (1 - Math.cos(i / nC * Math.PI / 2))]);
  const mids = [-hl + cap, ...axles.flatMap(c => [-1, -0.7, -0.35, 0, 0.35, 0.7, 1].map(k => c + k * ra)), -2.5, 2, hl - cap].sort((a, b) => a - b);
  for (const z of mids) zs.push([z, 0]);
  for (let i = 1; i <= nC; i++) zs.push([hl - cap + cap * Math.sin(i / nC * Math.PI / 2), cap * (1 - Math.cos(i / nC * Math.PI / 2))]);
  const roofAt = z => H - (z < -hl + 0.9 ? 0.12 * ((-hl + 0.9 - z) / 0.9) ** 2 : 0);
  const rows = zs.map(([z, ins]) => ring(z, ins, roofAt(z)));
  const bodyG = grid(rows, true, false);
  g.add(new THREE.Mesh(bodyG, M.paint));
  // ---- lunas: banda lateral sobre la chapa, parabrisas y luneta (todas algo por fuera del casco)
  const glassG = [], miscG = [], trimG = [];
  const winY0 = 1.6, winY1 = 2.78;
  for (const sd of [-1, 1]) {
    glassG.push(box(0.02, winY1 - winY0, L - 1.9, sd * (hw + 0.004), (winY0 + winY1) / 2, 0.55));
    // ventanilla del conductor
    glassG.push(box(0.02, 1.2, 0.95, sd * (hw + 0.004), 2.12, -hl + 0.62));
    // montantes negros entre lunas, marco superior e inferior
    for (let z = -hl + 1.4; z <= hl - 0.35; z += 1.55) miscG.push(vcol(box(0.03, winY1 - winY0 + 0.04, 0.09, sd * (hw + 0.012), (winY0 + winY1) / 2, z), K));
    miscG.push(vcol(box(0.03, 0.05, L - 1.0, sd * (hw + 0.012), winY1 + 0.03, 0.1), K), vcol(box(0.03, 0.05, L - 1.0, sd * (hw + 0.012), winY0 - 0.03, 0.1), K));
    // faldón verde con remate, filetes sobre y bajo las ventanas, y una cuña verde hacia atrás
    miscG.push(vcol(box(0.03, 0.46, L - 0.5, sd * (hw + 0.006), 0.82, 0.05), G));
    miscG.push(vcol(box(0.03, 0.06, L - 0.6, sd * (hw + 0.008), 1.5, 0.2), G), vcol(box(0.03, 0.06, L - 0.6, sd * (hw + 0.008), 2.9, 0.2), G));
    miscG.push(vcol(new THREE.PlaneGeometry(3.2, 0.5).rotateY(sd * Math.PI / 2).translate(sd * (hw + 0.01), 1.2, hl - 2.0).rotateX(0), G));
    // pasos de rueda: aleta interior oscura
    for (const c of axles) {
      const r0 = [], r1 = [];
      for (let k = 0; k <= 8; k++) { const a = Math.PI * k / 8; r0.push([sd * (hw - 0.02), wr + Math.sin(a) * (ra - 0.02), c + Math.cos(a) * (ra - 0.02)]); r1.push([sd * (hw - 0.45), wr + Math.sin(a) * (ra - 0.02), c + Math.cos(a) * (ra - 0.02)]); }
      trimG.push(grid(sd > 0 ? [r0, r1] : [r1, r0], false, false));
    }
    // retrovisores de brazo (tipo «oreja de conejo»)
    miscG.push(vcol(box(0.05, 0.05, 0.5, sd * (hw + 0.2), 2.78, -hl + 0.12).rotateY(0), K), vcol(box(0.09, 0.42, 0.16, sd * (hw + 0.44), 2.48, -hl - 0.12), K));
    // grupos ópticos y pilotos
  }
  // parabrisas (dos lunas con junta central) y luneta
  glassG.push(new THREE.PlaneGeometry(W - 0.16, 1.62).rotateY(Math.PI).rotateX(-0.05).translate(0, 2.02, -hl - 0.01));
  miscG.push(vcol(box(0.04, 1.62, 0.02, 0, 2.02, -hl - 0.02), K));
  miscG.push(vcol(box(W - 0.12, 0.08, 0.03, 0, 2.86, -hl - 0.02), K), vcol(box(W - 0.12, 0.06, 0.03, 0, 1.2, -hl - 0.02), K));
  glassG.push(new THREE.PlaneGeometry(W - 0.5, 0.72).translate(0, 2.32, hl + 0.01));
  // frente inferior: rejilla, paragolpes, faros; detrás: rejilla del motor y paragolpes
  miscG.push(vcol(box(W - 0.3, 0.36, 0.04, 0, 0.8, -hl - 0.01), K), vcol(box(2.1, 0.34, 0.08, 0, 2.95, -hl - 0.04), K), vcol(box(W - 0.4, 0.3, 0.05, 0, 2.95, hl + 0.03), K));
  for (let i = 0; i < 4; i++) miscG.push(vcol(box(W - 0.7, 0.025, 0.02, 0, 1.1 + i * 0.09, hl + 0.01), 0x3a3d40));
  trimG.push(box(W + 0.04, 0.3, 0.16, 0, 0.5, -hl - 0.02), box(W + 0.04, 0.3, 0.16, 0, 0.5, hl + 0.02));
  // huecos de las puertas (a la derecha): las hojas las pone npc.js (busExtra)
  for (const zc of [-hl + 1.6, 0.8]) miscG.push(vcol(box(0.03, 2.1, 1.2, hw + 0.01, 1.62, zc), 0x0d0f10));
  // climatizador del techo (con canto redondeado aproximado) y escotillas
  miscG.push(vcol(box(1.5, 0.22, 2.6, 0, H + 0.1, 0.8), 0xd9dcda), vcol(box(1.3, 0.06, 2.4, 0, H + 0.24, 0.8), 0xc9ccca), vcol(box(0.7, 0.06, 0.7, 0, H + 0.02, -2.6), 0xcfd2d0), vcol(box(0.7, 0.06, 0.7, 0, H + 0.02, 3.4), 0xcfd2d0));
  // limpiaparabrisas
  for (const x of [-0.55, 0.5]) miscG.push(vcol(box(0.02, 0.85, 0.03, x, 1.62, -hl - 0.04).rotateZ(0).translate(0, 0, 0), K));
  g.add(new THREE.Mesh(mergeList(glassG), M.glass));
  g.add(new THREE.Mesh(mergeGeoColor(miscG), M.misc));
  g.add(new THREE.Mesh(mergeList(trimG), M.trim));
  const headG = mergeList([-1, 1].map(sd => lensGeo([[-0.24, -0.08], [0.24, -0.08], [0.24, 0.08], [-0.2, 0.09]], 0.05, 1).rotateY(Math.PI).translate(sd * 0.88, 0.98, -hl - 0.03)));
  g.add(new THREE.Mesh(headG, M.head));
  const tailG = mergeList([-1, 1].map(sd => box(0.18, 0.6, 0.05, sd * 1.04, 1.3, hl + 0.02)));
  g.add(new THREE.Mesh(tailG, M.tail));
  g.userData = { halfL: hl, halfW: hw, wheelR: wr, axles };
  return g;
}
function mergeGeoColor(list) {
  const gs = list.map(g => (g.index ? g.toNonIndexed() : g));
  let n = 0; for (const g of gs) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0;
  for (const g of gs) { P.set(g.attributes.position.array, o); N.set(g.attributes.normal.array, o); C.set(g.attributes.color.array, o); o += g.attributes.position.array.length; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3)); out.setAttribute('color', new THREE.BufferAttribute(C, 3));
  return out;
}

// camilla con una persona tapada con una manta (vista desde fuera: respetuosa, sin detalles)
export function makeStretcher(skin = 0xd4986f) {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.4, metalness: 0.7 });
  const pad = new THREE.MeshStandardMaterial({ color: 0x2c3e66, roughness: 0.8 });
  const blanket = new THREE.MeshStandardMaterial({ color: 0xc8653a, roughness: 0.95 });
  const skinM = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.7 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.06, 1.95), metal); frame.position.y = 0.72; g.add(frame);
  const mat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 1.9), pad); mat.position.y = 0.79; g.add(mat);
  for (const sx of [-0.25, 0.25]) for (const sz of [-0.85, 0.85]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.62), metal); leg.position.set(sx, 0.4, sz); g.add(leg);
    const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 10).rotateZ(Math.PI / 2), pad); wh.position.set(sx, 0.07, sz); g.add(wh);
  }
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.2, 4, 10).rotateX(Math.PI / 2), blanket); body.position.set(0, 0.93, 0.12); body.scale.set(1, 0.7, 1); g.add(body);
  const headM = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), skinM); headM.position.set(0, 0.95, -0.72); g.add(headM);
  const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.06, 0.28), new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.9 })); pillow.position.set(0, 0.86, -0.75); g.add(pillow);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.userData = { body, head: headM };
  return g;
}
