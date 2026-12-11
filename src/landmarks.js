import * as THREE from 'three';
import { buildAfueras } from './landmarks-afueras.js';
import { TERRACES } from './terrain.js';
import { cableMaterial } from './cables.js';
import { registerNightMaterial } from './facades.js';

// focos de noche: iglesia y Ayuntamiento iluminados desde abajo (emisivo falso, sin luces reales).
// Cada hito apunta su huella: [x, z, radio, cota de la base]
const FLOOD = [];
function floodOf(b, base) {
  const P = b.parts.filter(p => p.f > 0).flatMap(p => p.p); if (!P.length) return;
  const [cx, cz] = centroid(P); let r = 0; for (const q of P) r = Math.max(r, Math.hypot(q[0] - cx, q[1] - cz));
  FLOOD.push([cx, cz, r + 1.5, base]);
}
// emisivo = color propio × intensidad (0 de día) × peso del foco (dentro de la huella, paredes, más fuerte abajo)
function floodPatch(mat) {
  mat.emissive = new THREE.Color(0xfff0d8);
  const n = FLOOD.length; if (!n) return;
  const U = { lmFlood: { value: FLOOD.map(f => new THREE.Vector4(...f)) } };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLmW;\nvarying vec3 vLmN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n\tvLmW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n\tvLmN = normalize( mat3( modelMatrix ) * objectNormal );');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vLmW;\nvarying vec3 vLmN;\nuniform vec4 lmFlood[${n}];`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
	{ float lmW = 0.0;
	  for ( int i = 0; i < ${n}; i ++ ) { vec4 f = lmFlood[ i ]; float d = length( vLmW.xz - f.xy );
	    float hy = vLmW.y - f.w; lmW = max( lmW, ( 1.0 - smoothstep( f.z * 0.85, f.z, d ) ) * mix( 1.0, 0.4, smoothstep( 0.0, 20.0, hy ) ) ); }
	  totalEmissiveRadiance *= diffuseColor.rgb * lmW * ( 1.0 - 0.75 * smoothstep( 0.6, 0.9, abs( vLmN.y ) ) ); }`);
  };
  mat.customProgramCacheKey = () => 'lm-flood-' + n;
}


// Hitos del centro de Palomares del Río modelados a mano (low-poly) sobre los
// datos reales: cada hito se localiza por su POI / área de town.json y por la
// huella de Catastro que lo contiene; orientación y medidas salen de la huella.
//
//   buildLandmarks(town, groundHeight) -> THREE.Group
//   LANDMARK_IDS  -> refcat de edificios que este módulo sustituye por completo
//                    (se rellena/ajusta al llamar a buildLandmarks; viene
//                    precargado con los valores esperados para los datos actuales).
//
// Uso previsto en main.js: llamar a buildLandmarks ANTES de buildBuildings y
// filtrar town.buildings con LANDMARK_IDS solo para el dibujo; si también se
// filtran para la colisión, group.userData.segs trae los segmentos [x1,z1,x2,z2]
// de esas huellas.
//
// Toda la geometría se agrupa por material: ~50 draw calls y ~50 k triángulos en total.
// Alturas calibradas con el LiDAR PNOA (mdsn_e025, celdas de 2.5 m; desfase LiDAR↔Catastro ~1.75 m en x).

export const LANDMARK_IDS = new Set(['0849703QB6304N', '0849417QB6304N', '0849416QB6304N', '0849701QB6304N', '0849704QB6304N', '0849702QB6304N',
  // afueras (landmarks-afueras.js): cementerio, Baños Árabes, gasolinera BP, subestación Laminillas
  '1046402QB5393N', 'OV007469', 'OV008641', 'OV008642', 'OV006910',
  // afueras 2 y 3: IES, Cash Barea, marquesinas de las dos gasolineras
  'OV010074', 'OV010115', 'OV013283', 'OV002785']);

const FLOOR_H = 3.1;
const COL = {
  cal: 0xf4f2ec, albero: 0xd9a426, almagra: 0x8e2a2a, teja: 0xa9825a, azul: 0x2f4e8c,
  ladrillo: 0x9a5a3c, granito: 0x9b968c, madera: 0x3e2516, hierro: 0x1a1a1c, bronce: 0x7a5a22,
};

// ───────────────────────── utilidades 2D ─────────────────────────
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len2 = a => Math.hypot(a[0], a[1]);
function areaOf(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }
function centroid(p) { let x = 0, z = 0; for (const q of p) { x += q[0]; z += q[1]; } return [x / p.length, z / p.length]; }
function pointInPoly(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i], b = p[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function distToPoly(x, z, p) {
  if (pointInPoly(x, z, p)) return 0;
  let d = Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    d = Math.min(d, Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z));
  }
  return d;
}
// limpia vértices repetidos y casi colineales; devuelve anillo con área > 0
function cleanRing(p, tol = 0.12) {
  let r = p.map(q => [q[0], q[1]]);
  let changed = true;
  while (changed && r.length > 3) {
    changed = false;
    for (let i = 0; i < r.length && r.length > 3; i++) {
      const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
      const ac = sub(c, a), L = len2(ac);
      const dev = L < 1e-6 ? 0 : Math.abs(ac[0] * (b[1] - a[1]) - ac[1] * (b[0] - a[0])) / L;
      if (len2(sub(b, a)) < tol || dev < tol * 0.6) { r.splice(i, 1); changed = true; i--; }
    }
  }
  if (areaOf(r) < 0) r.reverse();
  return r;
}
// normal exterior de la arista i de un anillo con área > 0
function outN(r, i) { const a = r[i], b = r[(i + 1) % r.length], d = sub(b, a), L = len2(d) || 1; return [d[1] / L, -d[0] / L]; }
function offsetRing(r, d) {
  const n = r.length, out = [];
  for (let i = 0; i < n; i++) {
    const n0 = outN(r, (i - 1 + n) % n), n1 = outN(r, i);
    let k = 1 + n0[0] * n1[0] + n0[1] * n1[1]; k = Math.max(k, 0.35);
    out.push([r[i][0] + d * (n0[0] + n1[0]) / k, r[i][1] + d * (n0[1] + n1[1]) / k]);
  }
  return out;
}
// recorta polígono por el semiplano a·x + b·z + c <= 0 (Sutherland–Hodgman)
function clipHalf(poly, a, b, c) {
  const out = [], f = q => a * q[0] + b * q[1] + c;
  for (let i = 0; i < poly.length; i++) {
    const P = poly[i], Q = poly[(i + 1) % poly.length], fp = f(P), fq = f(Q);
    if (fp <= 0) out.push(P);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) { const t = fp / (fp - fq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
  }
  return out;
}
// marco local: u a lo largo del eje principal (orientación dominante de las aristas)
function frameOf(rings) {
  let sx = 0, sy = 0;
  for (const p of rings) for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz;
    const ang = Math.atan2(dz, dx) * 4; sx += L2 * Math.cos(ang); sy += L2 * Math.sin(ang);
  }
  let th = Math.atan2(sy, sx) / 4;
  const mk = th => {
    const e1 = [Math.cos(th), Math.sin(th)], e2 = [-Math.sin(th), Math.cos(th)];
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of rings) for (const q of p) {
      const u = q[0] * e1[0] + q[1] * e1[1], v = q[0] * e2[0] + q[1] * e2[1];
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    return { e1, e2, u0, u1, v0, v1 };
  };
  let F = mk(th);
  if (F.v1 - F.v0 > F.u1 - F.u0) F = mk(th + Math.PI / 2);
  return finishFrame(F);
}
function finishFrame(F) {
  F.uv = (x, z) => [x * F.e1[0] + z * F.e1[1], x * F.e2[0] + z * F.e2[1]];
  F.w = (u, v) => [u * F.e1[0] + v * F.e2[0], u * F.e1[1] + v * F.e2[1]];
  return F;
}
// gira el marco 180° (u -> -u, v -> -v)
function flipFrame(F) {
  return finishFrame({ e1: [-F.e1[0], -F.e1[1]], e2: [-F.e2[0], -F.e2[1]], u0: -F.u1, u1: -F.u0, v0: -F.v1, v1: -F.v0 });
}
// marco con e2 (v) apuntando hacia un punto de referencia (p.ej. la plaza)
function frameFacing(F, x, z) {
  const [, v] = F.uv(x, z);
  return v < (F.v0 + F.v1) / 2 ? flipFrame(F) : F;
}

// ───────────────────────── texturas procedurales ─────────────────────────
function canvasTex(w, h, draw, repeatM = 1) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(1 / repeatM, 1 / repeatM); t.anisotropy = 4;
  return t;
}
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function tejaTex() {
  // 1 m x 1 m: canales de teja árabe a lo largo de la pendiente (v), hiladas cada ~0.4 m
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#7d5c3c'; g.fillRect(0, 0, w, h);
    const cols = 5, cw = w / cols, rows = 5, rh = h / rows;
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
      const off = (c % 2) * rh * 0.5, y = r * rh + off;
      const k = 0.82 + rnd() * 0.3, base = [169 * k, 130 * k, 90 * k];
      for (let yy of [y, y - h]) {
        const gr = g.createLinearGradient(c * cw, 0, (c + 1) * cw, 0);
        gr.addColorStop(0, `rgb(${base.map(v => v * 0.55 | 0)})`);
        gr.addColorStop(0.45, `rgb(${base.map(v => Math.min(255, v * 1.12) | 0)})`);
        gr.addColorStop(1, `rgb(${base.map(v => v * 0.6 | 0)})`);
        g.fillStyle = gr; g.fillRect(c * cw + 2, yy + 2, cw - 4, rh - 1);
        g.fillStyle = 'rgba(30,20,10,0.45)'; g.fillRect(c * cw + 2, yy + rh - 5, cw - 4, 4);
        if (rnd() < 0.35) { g.fillStyle = 'rgba(90,95,70,0.25)'; g.fillRect(c * cw + 4, yy + rnd() * rh * 0.6, cw - 8, rh * 0.3); }
      }
    }
  });
}
function checkerTex(a, b, cells = 2, sizeM = 0.36) {
  return canvasTex(64, 64, (g, w, h) => {
    const s = w / cells;
    for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) { g.fillStyle = (i + j) % 2 ? a : b; g.fillRect(i * s, j * s, s, s); }
    g.strokeStyle = 'rgba(0,0,0,0.15)'; g.lineWidth = 1;
    for (let i = 0; i <= cells; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, h); g.moveTo(0, i * s); g.lineTo(w, i * s); g.stroke(); }
  }, sizeM);
}
// teja árabe vidriada en canales alternos azul cobalto / blanco a lo largo de la pendiente (quiosco de la plaza)
function stripeTex() {
  return canvasTex(64, 64, (g, w, h) => {
    for (let c = 0; c < 2; c++) {
      const base = c ? [242, 240, 232] : [38, 72, 140], x0 = c * w / 2;
      const gr = g.createLinearGradient(x0, 0, x0 + w / 2, 0);
      gr.addColorStop(0, `rgb(${base.map(v => v * 0.6 | 0)})`); gr.addColorStop(0.45, `rgb(${base.map(v => Math.min(255, v * 1.1) | 0)})`); gr.addColorStop(1, `rgb(${base.map(v => v * 0.65 | 0)})`);
      g.fillStyle = gr; g.fillRect(x0, 0, w / 2, h);
    }
    g.fillStyle = 'rgba(20,25,40,0.35)'; for (const y of [h / 2 - 2, h - 2]) g.fillRect(0, y, w, 2);   // hiladas
  }, 0.44);
}
function brickTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#c9b8a0'; g.fillRect(0, 0, w, h);
    const rows = 13, rh = h / rows, bw = w / 4;
    for (let r = 0; r < rows; r++) for (let c = -1; c < 5; c++) {
      const x = c * bw + (r % 2) * bw / 2, k = 0.85 + rnd() * 0.25;
      g.fillStyle = `rgb(${154 * k | 0},${90 * k | 0},${60 * k | 0})`;
      g.fillRect(x + 2, r * rh + 2, bw - 4, rh - 3);
    }
  }, 1);
}
function stoneTex() {
  // paramento de mortero envejecido (relieve): manchas suaves y grietas finas
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#bdbdbd'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { const v = 150 + rnd() * 100 | 0; g.fillStyle = `rgba(${v},${v},${v},0.25)`; g.beginPath(); g.arc(rnd() * w, rnd() * h, 2 + rnd() * 9, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(60,60,60,0.35)'; g.lineWidth = 1;
    for (let i = 0; i < 8; i++) { let x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (rnd() - 0.5) * 14; y += rnd() * 9; g.lineTo(x, y); } g.stroke(); }
  }, 2);
}
function stuccoTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) { const v = 238 + rnd() * 17 | 0; g.fillStyle = `rgba(${v},${v},${v - 3},0.35)`; g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 5, 2 + rnd() * 5); }
  }, 2.5);
}

// ───────────────────────── acumulador de geometría por material ─────────────────────────
class Mesher {
  constructor() { this.b = new Map(); }
  _g(k) { let B = this.b.get(k); if (!B) this.b.set(k, B = { p: [], n: [], u: [], c: [] }); return B; }
  tri(k, A, B, C, ua = [0, 0], ub = [0, 0], uc = [0, 0], col = null, nrm = null) {
    const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], ac = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    let n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const L = Math.hypot(...n); if (L < 1e-9) return; n = nrm || n.map(v => v / L);
    const G = this._g(k), cc = col || [1, 1, 1];
    for (const [P, U] of [[A, ua], [B, ub], [C, uc]]) { G.p.push(...P); G.n.push(...n); G.u.push(...U); G.c.push(...cc); }
  }
  // cuadrilátero A,B,C,D (en orden); si hay `hint`, se orienta para que la normal mire hacia él
  quad(k, A, B, C, D, uvs = null, hint = null, col = null, nrm = null) {
    const U = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    if (hint) {
      const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], ac = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
      if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) { [B, D] = [D, B]; U.splice(0, 4, U[0], U[3], U[2], U[1]); }
    }
    this.tri(k, A, B, C, U[0], U[1], U[2], col, nrm); this.tri(k, A, C, D, U[0], U[2], U[3], col, nrm);
  }
  geo(k, g, m, col = null) {
    let G = g.index ? g.toNonIndexed() : g;
    G = G.clone(); G.applyMatrix4(m);
    const P = G.attributes.position, N = G.attributes.normal, UV = G.attributes.uv, B = this._g(k), cc = col || [1, 1, 1];
    for (let i = 0; i < P.count; i++) {
      B.p.push(P.getX(i), P.getY(i), P.getZ(i));
      B.n.push(N.getX(i), N.getY(i), N.getZ(i));
      B.u.push(UV ? UV.getX(i) : 0, UV ? UV.getY(i) : 0);
      B.c.push(...cc);
    }
  }
  build(mats) {
    const group = new THREE.Group();
    for (const [k, B] of this.b) {
      if (!B.p.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(B.u, 2));
      if (mats[k]?.vertexColors) g.setAttribute('color', new THREE.Float32BufferAttribute(B.c, 3));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mats[k] || mats.cal);
      m.name = 'landmark-' + k;
      m.castShadow = !mats[k]?.transparent; m.receiveShadow = true;
      group.add(m);
    }
    return group;
  }
}

// caja con UV en metros
const _boxCache = new Map();
function boxGeo(w, h, d) {
  const key = `${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}`;
  let g = _boxCache.get(key); if (g) return g;
  g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv, sc = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * sc[f][0], uv.getY(i) * sc[f][1]); }
  _boxCache.set(key, g); return g;
}
const tr = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const rotY = a => new THREE.Matrix4().makeRotationY(a);
const rotX = a => new THREE.Matrix4().makeRotationX(a);
const rotZ = a => new THREE.Matrix4().makeRotationZ(a);
const mul = (...ms) => ms.reduce((a, b) => a.clone().multiply(b));
// matriz de un marco F en el punto (u, y, v): x local = e1, y = arriba, z local = e2
function frameM(F, u, y, v) {
  const [x, z] = F.w(u, v);
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(F.e1[0], 0, F.e1[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(F.e2[0], 0, F.e2[1]));
  m.setPosition(x, y, z); return m;
}
// marco sobre una arista de pared: x a lo largo, y arriba, z hacia fuera (dextrógiro)
function edgeM(a, c, out, y0) {
  let A = a, C = c, d = sub(C, A);
  if (-d[1] * out[0] + d[0] * out[1] < 0) { A = c; C = a; d = sub(C, A); }
  const L = len2(d), ex = [d[0] / L, d[1] / L];
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(ex[0], 0, ex[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(out[0], 0, out[1]));
  m.setPosition(A[0], y0, A[1]);
  return { m, L, A, C, flipped: A !== a };
}
function box(ms, k, m, cx, cy, cz, w, h, d, col) { ms.geo(k, boxGeo(w, h, d), mul(m, tr(cx, cy, cz)), col); }

// ───────────────────────── tejados: mínimo de planos sobre una huella ─────────────────────────
// planes: [{a,b,c}] con altura y = a·x + b·z + c ; el tejado es min(planos) (a dos/cuatro aguas)
function hAt(planes, x, z) { let h = Infinity; for (const P of planes) h = Math.min(h, P.a * x + P.b * z + P.c); return h; }
function splitSeg(planes, P, Q) {
  const ts = [0, 1];
  for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) {
    const f = q => (planes[i].a - planes[j].a) * q[0] + (planes[i].b - planes[j].b) * q[1] + planes[i].c - planes[j].c;
    const fp = f(P), fq = f(Q);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) ts.push(fp / (fp - fq));
  }
  ts.sort((a, b) => a - b);
  return ts.map(t => [P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]);
}
// arista de alero: altura del tejado lineal y casi horizontal a lo largo de ella
function isEave(planes, e) {
  const l = len2(sub(e.c, e.a)), m = [(e.a[0] + e.c[0]) / 2, (e.a[1] + e.c[1]) / 2];
  return Math.abs(hAt(planes, ...m) - (e.ha + e.hc) / 2) < 0.08 && Math.abs(e.ha - e.hc) / l < 0.25;
}
function planeFrom(gradX, gradZ, x0, z0, h0) { return { a: gradX, b: gradZ, c: h0 - gradX * x0 - gradZ * z0 }; }

/**
 * Edificio con tejado inclinado.
 * ring: huella; planes: planos del tejado; opts: {bottom(x,z), wall:'cal', roof:'teja', over:0.4,
 *   fascia:0.14, wallsFrom: y mínima de las paredes (opcional, p.ej. tejado sobre volumen genérico)}
 */
function pitchedRoof(ms, ring, planes, gh, opts = {}) {
  const r = cleanRing(ring), over = opts.over ?? 0.4, roofK = opts.roof || 'teja', wallK = opts.wall || 'cal';
  const outer = offsetRing(r, over);
  // faldones
  for (let i = 0; i < planes.length; i++) {
    let poly = outer;
    for (let j = 0; j < planes.length && poly.length >= 3; j++) {
      if (j === i) continue;
      const P = planes[i], Q = planes[j];
      poly = clipHalf(poly, P.a - Q.a, P.b - Q.b, P.c - Q.c);
    }
    poly = poly.filter((q, k) => len2(sub(q, poly[(k + 1) % poly.length])) > 1e-4);
    if (poly.length < 3) continue;
    const P = planes[i], g = Math.hypot(P.a, P.b);
    const dn = g > 1e-6 ? [-P.a / g, -P.b / g] : [0, 1], al = [-dn[1], dn[0]], sl = Math.sqrt(1 + g * g);
    const uvOf = q => [q[0] * al[0] + q[1] * al[1], (q[0] * dn[0] + q[1] * dn[1]) * sl];
    const v2 = poly.map(q => new THREE.Vector2(q[0], q[1]));
    const tris = THREE.ShapeUtils.triangulateShape(v2, []);
    for (const t of tris) {
      const A = poly[t[0]], B = poly[t[1]], C = poly[t[2]];
      const pA = [A[0], P.a * A[0] + P.b * A[1] + P.c, A[1]], pB = [B[0], P.a * B[0] + P.b * B[1] + P.c, B[1]], pC = [C[0], P.a * C[0] + P.b * C[1] + P.c, C[1]];
      const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      if (cr < 0) ms.tri(roofK, pA, pB, pC, uvOf(A), uvOf(B), uvOf(C)); else ms.tri(roofK, pA, pC, pB, uvOf(A), uvOf(C), uvOf(B));
    }
  }
  // canto del tejado (grosor de la teja)
  const fas = opts.fascia ?? 0.14;
  for (let i = 0; i < outer.length; i++) {
    const n = outN(outer, i), pts = splitSeg(planes, outer[i], outer[(i + 1) % outer.length]);
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], c = pts[k + 1], ha = hAt(planes, ...a), hc = hAt(planes, ...c);
      ms.quad(opts.fasciaK || roofK, [a[0], ha - fas, a[1]], [c[0], hc - fas, c[1]], [c[0], hc, c[1]], [a[0], ha, a[1]], null, [n[0], 0, n[1]]);
      // bocatejas: canales y cobijas con volumen asomando en los aleros (no en los piñones)
      if ((opts.tiles ?? roofK.startsWith('teja')) && Math.abs(ha - hc) < 0.02) {
        const m = [(a[0] + c[0]) / 2 - n[0] * 0.3, (a[1] + c[1]) / 2 - n[1] * 0.3];
        if (hAt(planes, ...m) - (ha + hc) / 2 > 0.08) eaveTiles(ms, roofK, a, c, n, (ha + hc) / 2, (hAt(planes, ...m) - (ha + hc) / 2) / 0.3);
      }
    }
  }
  // paredes hasta el tejado (los piñones salen solos)
  const edges = [];
  for (let i = 0; i < r.length; i++) {
    const n = outN(r, i), pts = splitSeg(planes, r[i], r[(i + 1) % r.length]);
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], c = pts[k + 1], ha = hAt(planes, ...a), hc = hAt(planes, ...c);
      const ba = opts.wallsFrom ?? gh(a[0], a[1]) - 1.2, bc = opts.wallsFrom ?? gh(c[0], c[1]) - 1.2;
      if (ha - ba < 0.02 && hc - bc < 0.02) continue;
      const L = len2(sub(c, a));
      ms.quad(wallK, [a[0], ba, a[1]], [c[0], bc, c[1]], [c[0], hc, c[1]], [a[0], ha, a[1]], [[0, ba], [L, bc], [L, hc], [0, ha]], [n[0], 0, n[1]]);
    }
    edges.push({ i, a: r[i], c: r[(i + 1) % r.length], n, ha: hAt(planes, ...r[i]), hc: hAt(planes, ...r[(i + 1) % r.length]) });
  }
  return { ring: r, edges };
}
// fila de tejas árabes en el alero a-c (n: normal exterior, y: altura del alero, slope: pendiente)
const _tileCover = new THREE.CylinderGeometry(0.085, 0.075, 0.42, 7, 1, true, Math.PI / 2, Math.PI);    // cobija (convexa, hacia arriba)
const _tileCanal = new THREE.CylinderGeometry(0.1, 0.09, 0.42, 7, 1, true, -Math.PI / 2, Math.PI);      // canal (cóncava)
function eaveTiles(ms, k, a, c, n, y, slope) {
  const d = sub(c, a), L = len2(d); if (L < 0.6) return;
  const ex = [d[0] / L, d[1] / L], step = 0.27, cnt = Math.floor((L - 0.1) / step), s0 = (L - (cnt - 1) * step) / 2;
  const tilt = Math.atan(slope);
  const base = new THREE.Matrix4().makeBasis(new THREE.Vector3(ex[0], 0, ex[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(n[0], 0, n[1]));
  for (let i = 0; i < cnt; i++) {
    const s = s0 + i * step, p = [a[0] + ex[0] * s, a[1] + ex[1] * s];
    // eje del cilindro (Y) → hacia fuera y hacia abajo según la pendiente
    const m = mul(new THREE.Matrix4().setPosition(p[0], y, p[1]), base, rotX(tilt), tr(0, 0, -0.1), rotX(Math.PI / 2));
    if (i % 2) ms.geo(k, _tileCover, mul(m, tr(0, 0, -0.07)));
    else ms.geo(k, _tileCanal, mul(m, tr(0, 0, 0.02)));
  }
}
// banda en relieve alrededor del anillo (zócalo, impostas, cornisas). yA/yB: (x,z,i)->altura
function band(ms, k, r, d, y0f, y1f, filter = null, caps = true) {
  const o = offsetRing(r, d);
  for (let i = 0; i < r.length; i++) {
    if (filter && !filter(i)) continue;
    const j = (i + 1) % r.length, n = outN(r, i), N = [n[0], 0, n[1]];
    const a = o[i], c = o[j], ia = r[i], ic = r[j];
    const a0 = y0f(ia[0], ia[1], i), a1 = y1f(ia[0], ia[1], i), c0 = y0f(ic[0], ic[1], i), c1 = y1f(ic[0], ic[1], i);
    const L = len2(sub(c, a));
    ms.quad(k, [a[0], a0, a[1]], [c[0], c0, c[1]], [c[0], c1, c[1]], [a[0], a1, a[1]], [[0, a0], [L, c0], [L, c1], [0, a1]], N);
    if (caps) {
      ms.quad(k, [ia[0], a1, ia[1]], [ic[0], c1, ic[1]], [c[0], c1, c[1]], [a[0], a1, a[1]], null, [0, 1, 0]);
      ms.quad(k, [ia[0], a0, ia[1]], [ic[0], c0, ic[1]], [c[0], c0, c[1]], [a[0], a0, a[1]], null, [0, -1, 0]);
    }
  }
}

// ───────────────────────── piezas reutilizables ─────────────────────────
// pirámide de n lados (UV en metros sobre cada cara)
function pyramidGeo(n, r, h, rot = Math.PI / n) {
  const pos = [], uv = [];
  const side = 2 * r * Math.sin(Math.PI / n), slant = Math.hypot(h, r * Math.cos(Math.PI / n));
  for (let i = 0; i < n; i++) {
    const a0 = rot + i * 2 * Math.PI / n, a1 = rot + (i + 1) * 2 * Math.PI / n;
    pos.push(r * Math.cos(a1), 0, r * Math.sin(a1), r * Math.cos(a0), 0, r * Math.sin(a0), 0, h, 0);
    uv.push(0, 0, side, 0, side / 2, slant);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
// enjuta de arco de medio punto: rectángulo de ancho 2r y alto top (>r) con el arco recortado abajo
function archFillGeo(r, top, depth) {
  const s2 = new THREE.Shape();
  s2.moveTo(-r, 0); s2.lineTo(-r, top); s2.lineTo(r, top); s2.lineTo(r, 0);
  for (let i = 1; i < 12; i++) { const a = i / 12 * Math.PI; s2.lineTo(r * Math.cos(a), r * Math.sin(a)); }
  s2.lineTo(-r, 0);
  return new THREE.ExtrudeGeometry(s2, { depth, bevelEnabled: false, curveSegments: 12 });
}
// rosca de arco (media corona) en el plano XY
function archRingGeo(r0, r1, depth) {
  const s = new THREE.Shape();
  s.moveTo(r1, 0); s.absarc(0, 0, r1, 0, Math.PI, false); s.lineTo(-r0, 0); s.absarc(0, 0, r0, Math.PI, 0, true); s.lineTo(r1, 0);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 14 });
}
function ringGeo(r0, r1, depth, seg = 28) {
  const s = new THREE.Shape(); s.absarc(0, 0, r1, 0, Math.PI * 2, false);
  const h = new THREE.Path(); h.absarc(0, 0, r0, 0, Math.PI * 2, true); s.holes.push(h);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: seg });
}
function lathe(profile, seg) { return new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(p[0], p[1])), seg); }
function bellGeo(s = 1) {
  return lathe([[0, 0.95], [0.12, 0.95], [0.2, 0.88], [0.24, 0.7], [0.27, 0.4], [0.34, 0.15], [0.42, 0.02], [0.4, 0], [0.3, 0.08], [0, 0.08]].reverse().map(([x, y]) => [x * s, y * s]), 14);
}
// cruz de forja (en el plano XY, centrada en x=0, base en y=0)
function ironCross(ms, m, h = 1.4, t = 0.06) {
  box(ms, 'hierro', m, 0, h / 2, 0, t, h, t);
  box(ms, 'hierro', m, 0, h * 0.68, 0, h * 0.62, t, t);
  for (const sx of [-1, 1]) box(ms, 'hierro', m, sx * h * 0.31, h * 0.68, 0, t * 1.8, t * 1.8, t * 1.4);
  box(ms, 'hierro', m, 0, h, 0, t * 1.8, t * 1.8, t * 1.4);
}
function weatherVane(ms, m, y) {
  box(ms, 'hierro', m, 0, y + 0.5, 0, 0.04, 1.0, 0.04);
  box(ms, 'hierro', m, 0.15, y + 0.85, 0, 0.7, 0.18, 0.02);
  box(ms, 'hierro', m, -0.25, y + 0.85, 0, 0.12, 0.3, 0.02);
}
// ventana en un marco de pared: hueco oscuro + recercado + reja opcional
function windowAt(ms, m, x, y, w, h, o = {}) {
  box(ms, 'vidrio', m, x, y + h / 2, 0.02, w, h, 0.06);
  if (o.frame) {
    const f = o.frame, t = 0.16;
    box(ms, f, m, x, y + h + t / 2, 0.04, w + 2 * t, t, 0.1);
    box(ms, f, m, x, y - t / 2, 0.06, w + 2 * t + 0.1, t, 0.14);
    for (const s of [-1, 1]) box(ms, f, m, x + s * (w / 2 + t / 2), y + h / 2, 0.04, t, h, 0.1);
  }
  if (o.bars) {
    const n = Math.max(2, Math.round(w / 0.14));
    for (let i = 1; i < n; i++) box(ms, 'hierro', m, x - w / 2 + i * w / n, y + h / 2, 0.11, 0.025, h, 0.025);
    for (const yy of [0.08, h / 2, h - 0.08]) box(ms, 'hierro', m, x, y + yy, 0.11, w, 0.035, 0.03);
  }
  if (o.balcony) {
    const bw = w + 0.6, bd = 0.55;
    box(ms, o.balconySlab || 'albero', m, x, y - 0.08, bd / 2, bw, 0.14, bd);
    box(ms, 'hierro', m, x, y + 0.95, bd - 0.02, bw, 0.04, 0.04);
    for (let i = 0; i <= Math.round(bw / 0.13); i++) box(ms, 'hierro', m, x - bw / 2 + i * bw / Math.round(bw / 0.13), y + 0.47, bd - 0.02, 0.02, 0.95, 0.02);
    for (const s of [-1, 1]) box(ms, 'hierro', m, x + s * bw / 2, y + 0.47, bd / 2, 0.03, 0.95, bd);
  }
}

// farol de pared de forja (fernandino): pletina, brazo con voluta y farol troncopiramidal
function wallLantern(ms, m, x, y, s = 1) {
  const M = mul(m, tr(x, y, 0), new THREE.Matrix4().makeScale(s, s, s));
  box(ms, 'hierro', M, 0, 0, 0.02, 0.12, 0.5, 0.04);
  box(ms, 'hierro', M, 0, 0.12, 0.3, 0.035, 0.035, 0.6);
  ms.geo('hierro', ringGeo(0.1, 0.125, 0.03, 12), mul(M, tr(0.015, -0.02, 0.2), rotY(Math.PI / 2)));
  const L = mul(M, tr(0, -0.05, 0.58));
  box(ms, 'hierro', L, 0, 0.1, 0, 0.03, 0.12, 0.03);
  ms.geo('farol', lathe([[0.07, -0.42], [0.13, -0.38], [0.17, -0.08], [0, -0.08]], 6), L);
  ms.geo('hierro', lathe([[0.0, -0.08], [0.21, -0.08], [0.19, -0.03], [0.06, 0.04], [0.02, 0.06], [0, 0.06]], 6), L);
  ms.geo('hierro', lathe([[0, -0.5], [0.09, -0.46], [0.09, -0.42], [0, -0.42]], 6), L);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; ms.geo('hierro', boxGeo(0.015, 0.36, 0.015), mul(L, tr(Math.cos(a) * 0.15, -0.25, Math.sin(a) * 0.15), rotZ(Math.cos(a) * 0.13), rotX(-Math.sin(a) * 0.13))); }
}
// panel de azulejos pintado (lienzo) con marco albero; w×h en metros, z hacia fuera
function azulejoPanel(ms, key, m, x, y, w, h, draw, frame = 'albero') {
  extraMats[key] = new THREE.MeshStandardMaterial({ roughness: 0.22, metalness: 0.05, map: signTex(Math.round(w * 200), Math.round(h * 200), (g, W, H) => {
    draw(g, W, H);
    g.strokeStyle = 'rgba(40,40,40,0.18)'; g.lineWidth = 1;
    const t = 0.15 * 200 * W / Math.round(w * 200);
    for (let i = t; i < W; i += t) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, H); g.stroke(); }
    for (let j = t; j < H; j += t) { g.beginPath(); g.moveTo(0, j); g.lineTo(W, j); g.stroke(); }
  }) });
  if (frame) box(ms, frame, m, x, y, 0.025, w + 0.12, h + 0.12, 0.05);
  ms.geo(key, new THREE.PlaneGeometry(w, h), mul(m, tr(x, y, 0.055)));
}
function drawVirgen(g, cx, cy, s) {
  // Virgen de la Estrella: manto azul en campana, rostro, corona y estrellas
  g.fillStyle = '#2a4f9e'; g.beginPath(); g.moveTo(cx, cy - 0.32 * s); g.quadraticCurveTo(cx + 0.34 * s, cy + 0.1 * s, cx + 0.3 * s, cy + 0.5 * s); g.lineTo(cx - 0.3 * s, cy + 0.5 * s); g.quadraticCurveTo(cx - 0.34 * s, cy + 0.1 * s, cx, cy - 0.32 * s); g.fill();
  g.fillStyle = '#f2e3c4'; g.beginPath(); g.moveTo(cx, cy - 0.18 * s); g.lineTo(cx + 0.12 * s, cy + 0.5 * s); g.lineTo(cx - 0.12 * s, cy + 0.5 * s); g.fill();
  g.fillStyle = '#e8c9a8'; g.beginPath(); g.arc(cx, cy - 0.3 * s, 0.07 * s, 0, 7); g.fill();
  g.fillStyle = '#d9a426'; g.beginPath(); g.arc(cx, cy - 0.3 * s, 0.19 * s, Math.PI * 1.1, Math.PI * 1.9); g.lineWidth = 0.03 * s; g.strokeStyle = '#d9a426'; g.stroke();
  for (let i = 0; i < 9; i++) { const a = Math.PI * (1.05 + i * 0.1); g.beginPath(); g.arc(cx + Math.cos(a) * 0.25 * s, cy - 0.3 * s + Math.sin(a) * 0.25 * s, 0.018 * s, 0, 7); g.fill(); }
}

// ───────────────────────── localización ─────────────────────────
function findPoi(town, k, re, near) {
  let best = null, bd = Infinity;
  for (const p of town.pois || []) {
    if (p.k !== k || (re && !re.test(p.n || ''))) continue;
    const d = near ? Math.hypot(p.p[0] - near[0], p.p[1] - near[1]) : 0;
    if (d < bd) { bd = d; best = p; }
  }
  return best && (!near || bd < 120) ? best : null;
}
function findArea(town, k, re, near) {
  let best = null, bd = Infinity;
  for (const a of town.areas || []) {
    if (a.k !== k || (re && !re.test(a.n || ''))) continue;
    const c = centroid(a.p), d = near ? Math.hypot(c[0] - near[0], c[1] - near[1]) : 0;
    if (d < bd) { bd = d; best = a; }
  }
  return best && (!near || bd < 120) ? best : null;
}
function findBuilding(town, x, z, filter = null, maxD = 25) {
  let best = null, bd = Infinity;
  for (const b of town.buildings) {
    if (filter && !filter(b)) continue;
    for (const pa of b.parts) {
      if (!(pa.f > 0) || pa.p.length < 3) continue;
      const d = distToPoly(x, z, pa.p);
      if (d < bd) { bd = d; best = b; }
    }
  }
  return bd <= maxD ? best : null;
}
const mainPart = b => b.parts.filter(p => p.f > 0 && p.p.length >= 3).reduce((a, p) => !a || Math.abs(areaOf(p.p)) > Math.abs(areaOf(a.p)) ? p : a, null);

// ───────────────────────── 1. IGLESIA DE NTRA. SRA. DE LA ESTRELLA ─────────────────────────
function buildChurch(ms, town, gh) {
  const poi = findPoi(town, 'place_of_worship', /estrella/i) || findPoi(town, 'place_of_worship', null, [88, 14]);
  if (!poi) return null;
  const b = findBuilding(town, poi.p[0], poi.p[1], null, 15);
  if (!b) return null;
  const ring = cleanRing(mainPart(b).p, 0.25);
  let F = frameOf([ring]);
  // portada principal: extremo del eje largo más cercano a la plaza de la iglesia
  const plaza = findArea(town, 'plaza', /estrella/i, poi.p);
  const ref = plaza ? centroid(plaza.p) : null;
  if (ref) { const [u] = F.uv(...ref); if (Math.abs(u - F.u1) < Math.abs(u - F.u0)) F = flipFrame(F); }
  const base = (b.g0 + b.g1) / 2, L = F.u1 - F.u0, W = F.v1 - F.v0;
  // hastial: cadena de vértices en el extremo de los pies (puede venir partida en varias aristas)
  const fvs = ring.map(q => F.uv(...q)).filter(([u]) => u < F.u0 + 1.5);
  if (fvs.length < 2) return null;
  const fv0 = Math.min(...fvs.map(q => q[1])), fv1 = Math.max(...fvs.map(q => q[1]));
  const vr = (fv0 + fv1) / 2, half = (fv1 - fv0) / 2;
  // calibrado con LiDAR PNOA (celdas de 2.5 m): cumbrera de la nave ~9.3 m y aleros ~5.6 m
  // (antes 8.4 / 5.2: el modelo quedaba ~1 m por debajo en toda la nave)
  const R = base + Math.max(9.1, Math.min(10.9, 6.2 + half * 0.5));     // cumbrera
  const k = (R - (base + 5.6)) / half;                                    // alero del hastial a ~5.6 m
  const kh = 0.9, uh = F.u1 - (R - (base + 5.6)) / kh;                    // faldón trasero (cabecera)
  const e2 = F.e2, e1 = F.e1;
  const planes = [
    planeFrom(-k * e2[0], -k * e2[1], ...F.w(0, vr), R),   // faldón hacia +v
    planeFrom(k * e2[0], k * e2[1], ...F.w(0, vr), R),     // faldón hacia -v
    planeFrom(-kh * e1[0], -kh * e1[1], ...F.w(uh, 0), R), // testero de la cabecera
  ];
  const H = (x, z) => hAt(planes, x, z);
  const res = pitchedRoof(ms, ring, planes, gh, { over: 0.35 });
  // zócalo albero y cornisa albero bajo los aleros (no en los piñones)
  band(ms, 'albero', res.ring, 0.05, (x, z) => gh(x, z) - 0.5, (x, z) => gh(x, z) + 1.1);
  const eave = i => isEave(planes, res.edges[i]) && Math.max(res.edges[i].ha, res.edges[i].hc) < R - 0.8;
  band(ms, 'albero', res.ring, 0.16, (x, z) => H(x, z) - 0.5, (x, z) => H(x, z) - 0.06, eave);
  band(ms, 'albero', res.ring, 0.28, (x, z) => H(x, z) - 0.2, (x, z) => H(x, z) - 0.06, eave, true);

  // crucero: piñón con óculo sobre el faldón NO, delante de la torre
  // lado de la calle = lado en que la huella se ensancha tras el tramo de los pies (quiebro)
  const sgn = (fv0 - F.v0) >= (F.v1 - fv1) ? -1 : 1, nwFront = sgn < 0 ? fv0 : fv1;
  // torre (ortofoto: su sombra cae en la cabecera, en el lado de la calle)
  const tU = F.u0 + 0.74 * L, tV = sgn < 0 ? F.v0 + 0.38 * W : F.v1 - 0.38 * W, TS = 3.6;
  const cu = Math.min(tU - TS / 2 - 3.0, F.u0 + 0.58 * L), cw = 2.7;
  const Rt = R - 0.5, kt = 0.8;
  const tring = [F.w(cu - cw, nwFront), F.w(cu + cw, nwFront), F.w(cu + cw, vr), F.w(cu - cw, vr)];
  const tplanes = [planeFrom(-kt * e1[0], -kt * e1[1], ...F.w(cu, 0), Rt), planeFrom(kt * e1[0], kt * e1[1], ...F.w(cu, 0), Rt)];
  pitchedRoof(ms, tring, tplanes, gh, { over: 0.3, wallsFrom: base + 2 });
  {
    const m = frameM(F, cu, 0, nwFront);
    const face = sgn < 0 ? mul(m, rotY(Math.PI)) : m;  // z local hacia fuera
    const yo = Rt - cw * kt - 0.2 - 0.9;
    ms.geo('almagra', ringGeo(0.35, 0.6, 0.12), mul(face, tr(0, yo, 0.0)));
    ms.geo('vidrio', new THREE.CircleGeometry(0.36, 16), mul(face, tr(0, yo, 0.04)));
  }

  // hastial principal
  // plano del hastial a la altura de la portada (u del muro en v = vr)
  let uF = F.u0;
  for (let i = 0; i < ring.length; i++) {
    const [ua, va] = F.uv(...ring[i]), [uc, vc] = F.uv(...ring[(i + 1) % ring.length]);
    if (ua < F.u0 + 1.5 && uc < F.u0 + 1.5 && (va - vr) * (vc - vr) <= 0 && va !== vc) uF = ua + (uc - ua) * (vr - va) / (vc - va);
  }
  const fm = edgeM(F.w(uF, fv0), F.w(uF, fv1), [-e1[0], -e1[1]], base);
  const fx = fm.L / 2;
  {
    const m = fm.m, gy = gh(...F.w(F.u0, vr)) - base;
    // puerta de madera y recercado
    box(ms, 'madera', m, fx, gy + 2.1, 0.03, 2.2, 4.2, 0.08);
    box(ms, 'cal', m, fx, gy + 4.35, 0.06, 2.6, 0.3, 0.12);
    // pilastras albero con basas almagra, entablamento volado y remates
    for (const sx of [-1, 1]) {
      box(ms, 'albero', m, fx + sx * 1.75, gy + 2.6, 0.15, 0.6, 5.2, 0.3);
      box(ms, 'almagra', m, fx + sx * 1.75, gy + 0.3, 0.2, 0.78, 0.6, 0.4);
      box(ms, 'albero', m, fx + sx * 1.75, gy + 6.0, 0.13, 0.42, 1.1, 0.24);
      box(ms, 'albero', m, fx + sx * 1.75, gy + 6.6, 0.13, 0.26, 0.3, 0.2);
      ms.geo('albero', new THREE.SphereGeometry(0.16, 8, 6), mul(m, tr(fx + sx * 1.75, gy + 6.9, 0.13)));
    }
    box(ms, 'albero', m, fx, gy + 4.6, 0.12, 3.6, 0.35, 0.24);
    box(ms, 'albero', m, fx, gy + 5.05, 0.24, 4.5, 0.4, 0.48);   // entablamento volado
    box(ms, 'albero', m, fx, gy + 5.55, 0.08, 3.1, 0.2, 0.16);
    box(ms, 'albero', m, fx, gy + 6.25, 0.08, 3.1, 0.18, 0.16);
    // óculo
    const yo = R - base - 1.7;
    ms.geo('almagra', ringGeo(0.45, 0.78, 0.16), mul(m, tr(fx, yo, 0)));
    ms.geo('vidrio', new THREE.CircleGeometry(0.46, 18), mul(m, tr(fx, yo, 0.03)));
    for (let i = 0; i < 4; i++) ms.geo('hierro', boxGeo(0.9, 0.03, 0.03), mul(m, tr(fx, yo, 0.1), rotZ(i * Math.PI / 4)));
    ironCross(ms, mul(m, tr(fx, R - base + 0.05, 0)), 0.8, 0.04);
    // rótulo cerámico de la plaza (con la Virgen) y lápida blanca con su imagen, a la izquierda de la portada
    azulejoPanel(ms, 'azPlaza', m, fx - 3.2, gy + 2.7, 0.9, 0.55, (g, W, H) => {
      g.fillStyle = '#e2b52c'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#efe6cf'; g.fillRect(W * 0.66, H * 0.06, W * 0.3, H * 0.88); drawVirgen(g, W * 0.81, H * 0.45, H * 0.85);
      g.fillStyle = '#5a2a12'; g.font = `bold ${H * 0.21 | 0}px Georgia, serif`; g.textAlign = 'center';
      g.fillText('PLAZA DE', W * 0.33, H * 0.3); g.fillText('Nª Sª DE LA', W * 0.33, H * 0.56); g.fillText('ESTRELLA', W * 0.33, H * 0.82);
    }, null);
    azulejoPanel(ms, 'azLapida', m, fx - 3.2, gy + 4.1, 0.75, 0.95, (g, W, H) => {
      g.fillStyle = '#f1eee6'; g.fillRect(0, 0, W, H); drawVirgen(g, W / 2, H * 0.52, H * 0.75);
      g.strokeStyle = '#b9b2a2'; g.lineWidth = 6; g.strokeRect(10, 10, W - 20, H - 20);
    }, 'cal');
  }
  // portada lateral en el muro de la calle (tramo delantero, junto al quiebro)
  {
    let se = null;
    for (const e of res.edges) {
      const [ua, vA] = F.uv(...e.a), [uc, vC] = F.uv(...e.c), l = len2(sub(e.c, e.a));
      if (Math.abs(vA - nwFront) < 0.8 && Math.abs(vC - nwFront) < 0.8 && l > 5 && (!se || l > se.l)) se = { ...e, l, ua, uc };
    }
    if (se) {
      const em = edgeM(se.a, se.c, se.n, base);
      // posición: a ~70% del tramo desde la fachada
      const sFromFront = 0.72 * em.L;
      const uA = F.uv(...em.A)[0], x = (uA < F.uv(...em.C)[0]) ? sFromFront : em.L - sFromFront;
      const m = em.m, gy = gh(...se.a) - base;
      box(ms, 'madera', m, x, gy + 1.45, 0.03, 1.3, 2.9, 0.08);
      for (const s of [-1, 1]) { box(ms, 'albero', m, x + s * 0.95, gy + 1.7, 0.1, 0.36, 3.4, 0.2); box(ms, 'almagra', m, x + s * 0.95, gy + 0.25, 0.13, 0.46, 0.5, 0.26); }
      box(ms, 'albero', m, x, gy + 3.5, 0.2, 2.6, 0.25, 0.4);
      ms.geo('albero', pyramidGeo(4, 1.45, 0.45, Math.PI / 4), mul(m, tr(x, gy + 3.62, 0.05), new THREE.Matrix4().makeScale(1, 1, 0.25)));
      for (const f of [0.3, 0.5]) box(ms, 'vidrio', m, (uA < F.uv(...em.C)[0]) ? f * em.L : em.L - f * em.L, gy + 3.2, 0.02, 0.3, 0.8, 0.06);
      // foto: farol de forja junto a la portada lateral y gran retablo cerámico de la Virgen más allá
      const away = uA < F.uv(...em.C)[0] ? 1 : -1;
      wallLantern(ms, m, x + away * 1.55, gy + 3.0);
      azulejoPanel(ms, 'azRetablo', m, x + away * 3.6, gy + 2.15, 1.6, 0.9, (g, W, H) => {
        g.fillStyle = '#f0ead8'; g.fillRect(0, 0, W, H);
        g.fillStyle = '#2f4e8c'; g.fillRect(0, 0, W, H * 0.12); g.fillRect(0, H * 0.88, W, H * 0.12); g.fillRect(0, 0, W * 0.06, H); g.fillRect(W * 0.94, 0, W * 0.06, H);
        g.fillStyle = '#d9a426'; for (let i = 0; i < 14; i++) { g.beginPath(); g.arc(W * (0.08 + i * 0.065), H * 0.06, H * 0.03, 0, 7); g.fill(); g.beginPath(); g.arc(W * (0.08 + i * 0.065), H * 0.94, H * 0.03, 0, 7); g.fill(); }
        g.fillStyle = '#c9b48a'; g.fillRect(W * 0.12, H * 0.2, W * 0.76, H * 0.6);
        g.fillStyle = '#7a9a6a'; g.fillRect(W * 0.12, H * 0.55, W * 0.76, H * 0.25);
        drawVirgen(g, W * 0.5, H * 0.47, H * 0.62);
        g.fillStyle = '#8e2a2a'; g.fillRect(W * 0.18, H * 0.36, W * 0.12, H * 0.3); g.fillRect(W * 0.7, H * 0.36, W * 0.12, H * 0.3);
      }, 'albero');
    }
    // ventanitas en el muro trasero escalonado
    for (const e of res.edges) {
      const [, vA] = F.uv(...e.a), [, vC] = F.uv(...e.c), l = len2(sub(e.c, e.a));
      if (l > 6 && Math.abs(vA - vC) < 1 && Math.abs(vA - nwFront) > 1.2 && Math.sign(vA - vr) === Math.sign(nwFront - vr)) {
        const em = edgeM(e.a, e.c, e.n, base), gy = gh(...e.a) - base;
        for (const f of [0.25, 0.55]) box(ms, 'vidrio', em.m, f * em.L, gy + 2.4, 0.02, 0.32, 0.9, 0.06);
      }
    }
  }

  // ── torre campanario
  const tower = frameM(F, tU, base, tV);
  const s = TS, gyT = gh(...F.w(tU, tV)) - base;
  const H1 = 9.4, H2 = H1 + 0.35 + 3.3;
  box(ms, 'cal', tower, 0, (gyT - 1 + H1) / 2, 0, s, H1 - gyT + 1, s);
  box(ms, 'albero', tower, 0, gyT + 0.35, 0, s + 0.1, 1.5, s + 0.1);
  // pequeño vano lobulado decorativo (recercado albero) en dos caras
  for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const m = mul(tower, rotY(r));
    box(ms, 'albero', m, 0, H1 - 3.0, s / 2 + 0.02, 0.9, 0.7, 0.06);
    box(ms, 'vidrio', m, 0, H1 - 3.05, s / 2 + 0.04, 0.5, 0.45, 0.04);
    box(ms, 'vidrio', m, 0, H1 - 6.0, s / 2 + 0.02, 0.3, 0.9, 0.04);
  }
  box(ms, 'albero', tower, 0, H1 + 0.17, 0, s + 0.4, 0.35, s + 0.4);
  // cuerpo de campanas: machones albero, enjutas blancas y rosca albero
  const y0 = H1 + 0.35, pier = 0.7, op = s - 2 * pier, ra = op / 2, spring = y0 + 3.3 - 0.35 - ra;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(ms, 'albero', tower, sx * (s - pier) / 2, y0 + 1.65, sz * (s - pier) / 2, pier, 3.3, pier);
  box(ms, 'cal', tower, 0, y0 + 0.4, 0, s - 0.1, 0.8, s - 0.1);   // antepecho
  for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const m = mul(tower, rotY(r));
    ms.geo('cal', archFillGeo(ra, y0 + 3.3 - spring, 0.32), mul(m, tr(0, spring, s / 2 - 0.32)));
    ms.geo('albero', archRingGeo(ra - 0.01, ra + 0.14, 0.08), mul(m, tr(0, spring, s / 2 - 0.02)));
    box(ms, 'albero', m, 0, y0 + 0.82, s / 2 + 0.02, s - 0.1, 0.1, 0.1);
  }
  ms.geo('bronce', bellGeo(1.3), mul(tower, tr(0, y0 + 0.95, 0)));
  box(ms, 'madera', tower, 0, y0 + 2.3, 0, 0.12, 0.12, s - 0.4);
  box(ms, 'albero', tower, 0, H2 + 0.17, 0, s + 0.45, 0.35, s + 0.45);
  box(ms, 'cal', tower, 0, H2 + 0.6, 0, s - 0.3, 0.5, s - 0.3);
  box(ms, 'albero', tower, 0, H2 + 0.9, 0, s - 0.1, 0.12, s - 0.1);
  // pináculos de esquina
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    box(ms, 'cal', tower, sx * (s / 2 - 0.05), H2 + 0.6, sz * (s / 2 - 0.05), 0.36, 0.5, 0.36);
    ms.geo('albero', pyramidGeo(4, 0.22, 0.7, Math.PI / 4), mul(tower, tr(sx * (s / 2 - 0.05), H2 + 0.85, sz * (s / 2 - 0.05))));
  }
  // chapitel alicatado en damero
  const ch = 4.1, chY = H2 + 0.96;
  ms.geo('azulejo', pyramidGeo(8, (s - 0.5) / 2 / Math.cos(Math.PI / 8), ch), mul(tower, tr(0, chY, 0)));
  ms.geo('albero', new THREE.SphereGeometry(0.15, 10, 8), mul(tower, tr(0, chY + ch + 0.05, 0)));
  ironCross(ms, mul(tower, tr(0, chY + ch + 0.15, 0)), 1.2, 0.05);
  weatherVane(ms, mul(tower, rotY(0.6)), chY + ch + 1.25);
  floodOf(b, base);
  return b.id;
}

// ───────────────────────── 2. AYUNTAMIENTO ─────────────────────────
function buildTownHall(ms, town, gh, clock) {
  const poi = findPoi(town, 'townhall', null);
  if (!poi) return null;
  const b = findBuilding(town, poi.p[0], poi.p[1], null, 15);
  if (!b) return null;
  const parts = b.parts.filter(p => p.f > 0);
  const main = mainPart(b), ring = cleanRing(main.p, 0.25);
  let F = frameOf([ring]);
  const plaza = findArea(town, 'plaza', /andaluc/i, poi.p);
  const ref = plaza ? centroid(plaza.p) : [poi.p[0], poi.p[1] + 10];
  F = frameFacing(F, ...ref);                         // +v hacia la plaza (fachada)
  const base = b.g1 - 0.25, nF = main.f;
  // LiDAR: cuerpo principal 7–8 m en celdas interiores → alero ~6.7 m y faldones tendidos
  // (antes alero 7.1 m y pendiente 0.5: el modelo salía 1–2 m por encima)
  const E = base + nF * 3.3 + 0.1;                    // alero (~6.7 m con 2 plantas)
  const k = 0.36, o = 0;
  const e1 = F.e1, e2 = F.e2;
  // cubierta a cuatro aguas sobre el rectángulo envolvente
  const planes = [
    planeFrom(-k * e2[0], -k * e2[1], ...F.w(0, F.v1 + o), E),
    planeFrom(k * e2[0], k * e2[1], ...F.w(0, F.v0 - o), E),
    planeFrom(-k * e1[0], -k * e1[1], ...F.w(F.u1 + o, 0), E),
    planeFrom(k * e1[0], k * e1[1], ...F.w(F.u0 - o, 0), E),
  ];
  const rect = [F.w(F.u0, F.v0), F.w(F.u1, F.v0), F.w(F.u1, F.v1), F.w(F.u0, F.v1)];
  // paredes: huella real hasta el alero
  pitchedRoof(ms, ring, [{ a: 0, b: 0, c: E }], gh, { over: 0.0, fascia: 0.0, roof: 'cal' });
  pitchedRoof(ms, rect, planes, gh, { over: 0.55, wallsFrom: E - 0.01 });
  band(ms, 'ladrillo', ring, 0.06, (x, z) => gh(x, z) - 0.5, (x, z) => gh(x, z) + 1.2);
  band(ms, 'albero', ring, 0.06, () => base + 3.35, () => base + 3.6);
  band(ms, 'albero', ring, 0.14, () => E - 0.55, () => E - 0.05);
  band(ms, 'albero', ring, 0.3, () => E - 0.2, () => E - 0.03);

  // torre: sobre la parte de más plantas (si existe) o en el centro de la fachada
  const tp = parts.filter(p => p !== main).sort((a, c) => c.f - a.f)[0];
  let tu0, tu1;
  if (tp && tp.f > nF) {
    const us = tp.p.map(q => F.uv(...q)[0]); tu0 = Math.min(...us); tu1 = Math.max(...us);
  } else { const c = (F.u0 + F.u1) / 2; tu0 = c - 2; tu1 = c + 2; }
  const TW = Math.max(3.6, tu1 - tu0 + 0.2), tcu = (tu0 + tu1) / 2;
  const tfront = F.v1 + 0.15, tcv = tfront - TW / 2;
  const T = frameM(F, tcu, base, tcv);
  const gyT = gh(...F.w(tcu, tfront)) - base;
  const Hc = nF * 3.3 + 3.6;                 // cornisa volada de la torre (~10.2; LiDAR 13 m en el mirador)
  box(ms, 'cal', T, 0, (gyT - 1 + Hc) / 2, 0, TW, Hc - gyT + 1, TW);
  // ventanas de la fachada (dos plantas), evitando la torre
  const tw0 = tcu - TW / 2 - 0.3, tw1 = tcu + TW / 2 + 0.3;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], c = ring[(i + 1) % ring.length], n = outN(ring, i), l = len2(sub(c, a));
    if (l < 3.2) continue;
    const em = edgeM(a, c, n, base), front = n[0] * e2[0] + n[1] * e2[1] > 0.7;
    const cnt = Math.floor((l - 1.2) / 3.4);
    for (let j = 0; j < cnt; j++) {
      const sx = (l - (cnt - 1) * 3.4) / 2 + j * 3.4;
      const P = [em.A[0] + (em.C[0] - em.A[0]) * sx / l, em.A[1] + (em.C[1] - em.A[1]) * sx / l];
      const [pu] = F.uv(...P);
      if (front && pu > tw0 && pu < tw1) continue;
      const gy = gh(...P) - base;
      // Street View: en la fachada a la plaza, la planta baja son huecos altos de cerrajería oscura casi
      // hasta el suelo (sobre el zócalo de ladrillo bajo) y la alta, balcones con carpintería de madera, sin recercados albero
      if (front) windowAt(ms, em.m, sx, gy + 0.35, 1.6, 2.55, { frame: 'hierro', bars: true });
      else windowAt(ms, em.m, sx, gy + 1.0, 1.25, 1.9, { bars: true });
      windowAt(ms, em.m, sx, 3.95, 1.25, front ? 2.1 : 1.6, { frame: front ? 'madera' : null, bars: !front, balcony: front });
    }
  }
  // fachada de la torre (z local = +v = hacia la plaza)
  const fz = TW / 2;
  box(ms, 'ladrillo', T, 0, gyT + 0.1, fz - 0.02, TW + 0.14, 2.2, 0.18);
  box(ms, 'vidrio', T, 0, gyT + 1.5, fz + 0.04, 1.9, 2.9, 0.06);
  box(ms, 'albero', T, 0, gyT + 3.05, fz + 0.06, 2.4, 0.22, 0.14);
  for (const sx of [-1, 1]) box(ms, 'albero', T, sx * 1.07, gyT + 1.5, fz + 0.06, 0.22, 2.9, 0.14);
  // farol sobre la puerta, escalinata y jardineras-banco de ladrillo con naranjos a los lados (foto)
  wallLantern(ms, T, 0, gyT + 3.55, 1.1);
  for (let i = 0; i < 2; i++) box(ms, 'granito', T, 0, gyT - 0.2 + i * 0.15, fz + 0.95 - i * 0.35, TW + 2.6 - i * 0.6, 0.3 + i * 0.0, 1.3 - i * 0.7);
  {
    const tm = frameM(F, tcu, base, F.v1);   // z = 0 en la línea de fachada, hacia la plaza
    for (const sx of [-1, 1]) {
      const cx = sx * (TW / 2 + 2.4), gyj = gh(...F.w(tcu + cx, F.v1 + 1.5)) - base;
      for (const zc of [0.45, 2.55]) box(ms, 'ladrillo', tm, cx, gyj + 0.22, zc, 3.2, 0.62, 0.3);
      for (const ex of [-1.45, 1.45]) box(ms, 'ladrillo', tm, cx + ex, gyj + 0.22, 1.5, 0.3, 0.62, 2.4);
      box(ms, 'albero', tm, cx, gyj + 0.56, 0.45, 3.3, 0.07, 0.38);
      box(ms, 'albero', tm, cx, gyj + 0.56, 2.55, 3.3, 0.07, 0.38);
      box(ms, 'tierra', tm, cx, gyj + 0.4, 1.5, 2.6, 0.04, 1.8);
    }
  }
  // balcón corrido de la planta alta con 4 mástiles y banderas
  box(ms, 'vidrio', T, 0, 4.0 + 1.1, fz + 0.03, 1.5, 2.2, 0.06);
  box(ms, 'albero', T, 0, 3.85, fz + 0.35, TW + 0.5, 0.16, 0.7);
  box(ms, 'hierro', T, 0, 4.85, fz + 0.68, TW + 0.5, 0.05, 0.05);
  for (let i = 0; i <= 26; i++) box(ms, 'hierro', T, -(TW + 0.5) / 2 + i * (TW + 0.5) / 26, 4.38, fz + 0.68, 0.02, 0.95, 0.02);
  const flags = [
    [[0.0, 0.2, 0.6]],                                             // UE
    [[0.67, 0.08, 0.11], [0.98, 0.76, 0.0], [0.98, 0.76, 0.0], [0.67, 0.08, 0.11]], // España
    [[0.0, 0.47, 0.24], [1, 1, 1], [0.0, 0.47, 0.24]],             // Andalucía
    [[0.05, 0.45, 0.25], [1, 1, 1], [0.15, 0.35, 0.75]],           // municipal (aprox.)
  ];
  flags.forEach((cols, i) => {
    const x = -TW / 2 + 0.25 + i * (TW - 0.5) / 3, ang = 0.5;
    const pole = mul(T, tr(x, 3.95, fz + 0.62), rotX(ang));
    box(ms, 'hierro', pole, 0, 1.2, 0, 0.035, 2.4, 0.035);
    // bandera colgando del mástil, en un plano perpendicular a la fachada
    const top = new THREE.Vector3(x, 3.95 + Math.cos(ang) * 2.35, fz + 0.62 + Math.sin(ang) * 2.35).applyMatrix4(T);
    const mid = new THREE.Vector3(x, 3.95 + Math.cos(ang) * 1.15, fz + 0.62 + Math.sin(ang) * 1.15).applyMatrix4(T);
    const n = cols.length, fh = 0.95;
    for (let j = 0; j < n; j++) {
      const y0 = -fh * j / n, y1 = -fh * (j + 1) / n, c = cols[j];
      const A = [mid.x, mid.y + y0, mid.z], B = [top.x, top.y + y0, top.z], C = [top.x, top.y + y1, top.z], D = [mid.x, mid.y + y1, mid.z];
      ms.quad('tela', A, B, C, D, null, null, c);
    }
  });
  // escudo en azulejo y reloj
  box(ms, 'azulejoP', T, 0, E - base + 0.9, fz + 0.02, 1.0, 1.25, 0.06, [1, 1, 1]);
  box(ms, 'pintura', T, 0, E - base + 0.9, fz + 0.06, 0.6, 0.75, 0.04, [0.15, 0.45, 0.3]);
  box(ms, 'pintura', T, 0, E - base + 1.05, fz + 0.08, 0.3, 0.3, 0.04, [0.85, 0.7, 0.2]);
  const cy = Hc - 1.25;
  ms.geo('pintura', new THREE.CylinderGeometry(0.62, 0.62, 0.08, 24), mul(T, tr(0, cy, fz + 0.04), rotX(Math.PI / 2)), [0.97, 0.97, 0.95]);
  ms.geo('hierro', ringGeo(0.58, 0.64, 0.1, 24), mul(T, tr(0, cy, fz + 0.01)));
  clock.applyMatrix4(mul(T, tr(0, cy, fz + 0.11)));
  for (let i=0; i<12; i++) {
    const mark = boxGeo(i%3 ? .022 : .04, i%3 ? .065 : .105, .02);
    ms.geo('hierro', mark, mul(clock.matrix, rotZ(i*Math.PI/6), tr(0,.5,-.016)));
  }
  ms.geo('bronce', new THREE.SphereGeometry(.055,8,6), mul(clock.matrix,tr(0,0,.035)));
  clock.name = 'reloj-ayuntamiento';
  // cornisa volada con balcón perimetral
  box(ms, 'albero', T, 0, Hc + 0.15, 0, TW + 1.1, 0.3, TW + 1.1);
  box(ms, 'albero', T, 0, Hc - 0.1, 0, TW + 0.5, 0.2, TW + 0.5);
  const rw = TW + 1.0;
  for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const m = mul(T, rotY(r));
    box(ms, 'hierro', m, 0, Hc + 1.3, rw / 2, rw, 0.05, 0.05);
    box(ms, 'hierro', m, 0, Hc + 0.4, rw / 2, rw, 0.04, 0.04);
    for (let i = 0; i < 28; i++) box(ms, 'hierro', m, -rw / 2 + i * rw / 28, Hc + 0.85, rw / 2, 0.022, 0.9, 0.022);
  }
  // mirador: machones, arco central de medio punto y dos huecos laterales por cara
  const my0 = Hc + 0.3, mh = 2.8, MW = TW - 0.3, pw = 0.4, mul_w = 0.28;
  const side = (MW - 2 * pw - 2 * mul_w) / 4, cen = 2 * side;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(ms, 'cal', T, sx * (MW - pw) / 2, my0 + mh / 2, sz * (MW - pw) / 2, pw, mh, pw);
  for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const m = mul(T, rotY(r)), zf = MW / 2 - 0.3;
    for (const sx of [-1, 1]) {
      box(ms, 'cal', m, sx * (cen / 2 + mul_w / 2), my0 + mh / 2, zf + 0.15, mul_w, mh, 0.3);
      // dintel albero del hueco lateral
      const xs = sx * (cen / 2 + mul_w + side / 2);
      box(ms, 'cal', m, xs, my0 + mh - 0.55, zf + 0.15, side + 0.02, 0.5, 0.3);   // Street View: mirador todo encalado
      box(ms, 'cal', m, xs, my0 + mh - 0.15, zf + 0.15, side + 0.02, 0.3, 0.3);
    }
    const ra = cen / 2, spring = my0 + mh - 0.3 - ra;
    if (spring > my0 + 0.6) ms.geo('cal', archFillGeo(ra, my0 + mh - spring, 0.3), mul(m, tr(0, spring, zf)));
    ms.geo('cal', archRingGeo(ra - 0.01, ra + 0.1, 0.06), mul(m, tr(0, spring, zf + 0.29)));
    box(ms, 'cal', m, 0, my0 + 0.45, zf + 0.15, MW - 2 * pw, 0.9, 0.3);   // pretil del mirador
  }
  box(ms, 'cal', T, 0, my0 + mh + 0.12, 0, MW + 0.5, 0.24, MW + 0.5);
  ms.geo('teja', pyramidGeo(4, (MW + 1.3) / Math.SQRT2, 1.25, Math.PI / 4), mul(T, tr(0, my0 + mh + 0.2, 0)));
  box(ms, 'cal', T, 0, my0 + 0.05, 0, MW - 0.1, 0.1, MW - 0.1);
  box(ms, 'cal', T, 0, my0 + mh - 0.1, 0, MW - 0.1, 0.2, MW - 0.1);   // techo del mirador

  // anexos de menos plantas: volumen sencillo con azotea
  for (const p of parts) {
    if (p === main || p === tp) continue;
    const top = base + p.f * 3.3 + 0.1;
    const r = cleanRing(p.p, 0.2);
    pitchedRoof(ms, r, [{ a: 0, b: 0, c: top }], gh, { over: 0.0, fascia: 0, roof: 'azotea' });
    band(ms, 'ladrillo', r, 0.05, (x, z) => gh(x, z) - 0.5, (x, z) => gh(x, z) + 1.2);
    band(ms, 'albero', r, 0.12, () => top - 0.35, () => top + 0.25);
  }
  floodOf(b, base);
  return b.id;
}

// ───────────────────────── 3. PLAZA DE ANDALUCÍA: fuente y quiosco ─────────────────────────
function buildPlazaAndalucia(ms, town, gh, used, segs = []) {
  const th = findPoi(town, 'townhall', null);
  const plaza = findArea(town, 'plaza', /andaluc/i, th?.p);
  if (!plaza) return null;
  // fuente: área 'fountain' dentro de la plaza
  const fa = (town.areas || []).filter(a => a.k === 'fountain').map(a => ({ a, c: centroid(a.p) })).find(o => pointInPoly(o.c[0], o.c[1], plaza.p));
  if (fa) {
    const [x, z] = fa.c, r = fa.a.p.reduce((s, q) => s + Math.hypot(q[0] - x, q[1] - z), 0) / fa.a.p.length;
    const y = gh(x, z), R = Math.max(1.8, Math.min(2.5, r * 1.15));
    const m = tr(x, y, z);
    // Street View: vaso octogonal bajo (~0.55 m) de piedra artificial beis con albardilla ancha;
    // en el centro un pedestal corto y una taza circular ancha y plana a ~0.9 m (sin surtidor alto)
    ms.geo('piedraF', lathe([[R + 0.08, -0.3], [R + 0.08, 0.5], [R + 0.12, 0.5], [R + 0.12, 0.6], [R - 0.3, 0.6], [R - 0.3, 0.5], [R - 0.26, 0.3]], 8), mul(m, rotY(Math.PI / 8)));
    ms.geo('agua', new THREE.CircleGeometry(R - 0.26, 8).rotateX(-Math.PI / 2), mul(m, tr(0, 0.4, 0), rotY(Math.PI / 8)));
    ms.geo('piedraF', lathe([[0, 0.3], [0.42, 0.3], [0.38, 0.45], [0.26, 0.55], [0.24, 0.66], [0.4, 0.72], [0.85, 0.76], [0.98, 0.8], [1.02, 0.95], [0.95, 0.98], [0.3, 0.9], [0.12, 1.0], [0, 1.02]], 24), m);
    ms.geo('agua', new THREE.CircleGeometry(0.94, 24).rotateX(-Math.PI / 2), mul(m, tr(0, 0.93, 0)));
    ms.geo('chorro', new THREE.CylinderGeometry(0.02, 0.04, 0.35, 6, 1, true), mul(m, tr(0, 1.15, 0)));
    for (let i = 0; i < 6; i++) ms.geo('chorro', new THREE.CylinderGeometry(0.015, 0.03, 0.55, 5, 1, true), mul(m, rotY(i * Math.PI / 3), tr(1.08, 0.68, 0), rotZ(0.15)));
  }
  plazaAndaluciaMobiliario(ms, town, gh, plaza.p, fa ? fa.c : centroid(plaza.p), segs);
  // quiosco de prensa: edificio pequeño exento dentro de la plaza
  let kb = null, ka = Infinity;
  for (const b of town.buildings) {
    const p = mainPart(b); if (!p) continue;
    const c = centroid(p.p), a = Math.abs(areaOf(p.p));
    if (a < 30 && pointInPoly(c[0], c[1], plaza.p) && a < ka) { ka = a; kb = b; }
  }
  if (!kb) return null;
  const ring = cleanRing(mainPart(kb).p, 0.15), F = frameOf([ring]);
  const base = Math.max(kb.g1, gh(...centroid(ring))), Hk = 2.75;     // sobre la plataforma de la plaza
  pitchedRoof(ms, ring, [{ a: 0, b: 0, c: base + Hk }], gh, { over: 0, fascia: 0, roof: 'cal', wall: 'ladrilloK' });
  const cu = (F.u0 + F.u1) / 2, cv = (F.v0 + F.v1) / 2, w = F.u1 - F.u0, d = F.v1 - F.v0;
  const M = frameM(F, cu, base, cv);
  box(ms, 'cal', M, 0, Hk + 0.08, 0, w + 0.3, 0.16, d + 0.3);
  // esquinas revestidas de azulejo azul y blanco (pilastras) bajo la cornisa
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(ms, 'azulejoP', M, sx * w / 2, 0.25 + (Hk - 0.25) / 2, sz * d / 2, 0.3, Hk - 0.25, 0.3);
  // tejadillo a cuatro aguas en damero azul/blanco
  const hip = new THREE.Matrix4().makeScale((w + 1.1) / (d + 1.1), 1, 1);
  ms.geo('azulejoK', pyramidGeo(4, (d + 1.1) / Math.SQRT2, 1.05, Math.PI / 4), mul(M, tr(0, Hk + 0.16, 0), hip));
  ms.geo('albero', new THREE.SphereGeometry(0.1, 8, 6), mul(M, tr(0, Hk + 1.25, 0)));
  // frente (mirando fuera del Ayuntamiento): persiana metálica y rótulo
  const away = [-1, 0.25];   // Street View: la persiana de cerrajería da a C/ Cortinales (oeste)
  let best = null;
  for (let i = 0; i < ring.length; i++) { const n = outN(ring, i), dd = n[0] * away[0] + n[1] * away[1]; if (!best || dd > best.dd) best = { i, dd, n }; }
  const a = ring[best.i], c = ring[(best.i + 1) % ring.length], em = edgeM(a, c, best.n, base);
  box(ms, 'persiana', em.m, em.L / 2, 1.1, 0.03, em.L - 0.9, 2.0, 0.05);
  for (let i = 0; i < 14; i++) box(ms, 'hierro', em.m, em.L / 2 - (em.L - 0.9) / 2 + i * (em.L - 0.9) / 13, 1.1, 0.07, 0.03, 2.0, 0.03);
  box(ms, 'pintura', em.m, em.L / 2, 2.35, 0.08, em.L - 0.2, 0.42, 0.08, [0.95, 0.85, 0.4]);
  box(ms, 'pintura', em.m, em.L / 2, 2.35, 0.13, em.L - 0.9, 0.18, 0.02, [0.12, 0.15, 0.3]);
  for (let i = 0; i < ring.length; i++) {
    if (i === best.i) continue;
    const e2m = edgeM(ring[i], ring[(i + 1) % ring.length], outN(ring, i), base);
    box(ms, 'pintura', e2m.m, e2m.L / 2, 1.55, 0.03, 0.9, 0.7, 0.05, [0.92, 0.92, 0.9]);
    box(ms, 'pintura', e2m.m, e2m.L / 2, 1.55, 0.04, 1.0, 0.8, 0.04, [0.15, 0.15, 0.17]);
  }
  used.add(kb.id);
  return kb.id;
}

// matriz con x local a lo largo de u (unitario, en planta), y arriba y z = u × y (base directa)
function segM(x, y, z, u) {
  return new THREE.Matrix4().makeBasis(new THREE.Vector3(u[0], 0, u[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-u[1], 0, u[0])).setPosition(x, y, z);
}
// Hojas a varias escalas, de las ramas en sombra a las puntas al sol.
function hedgeTexture() {
  return canvasTex(256,256, g => {
    g.fillStyle = '#294024'; g.fillRect(0,0,256,256);
    for (let i=0; i<680; i++) {
      const x = rnd()*256, y = rnd()*256, lum = rnd();
      for (let j=0; j<9; j++) {
        const a = 2.4*j, k = lum*.7 + rnd()*.3;
        g.fillStyle = 'rgb('+(43+100*k)+','+(69+106*k)+','+(29+45*k)+')';
        g.beginPath();
        g.ellipse((256+x+j*1.6*Math.cos(a))%256,(256+y+j*1.6*Math.sin(a))%256,4+rnd()*3,2+rnd(),a,0,Math.PI*2);
        g.fill();
      }
    }
  },1.65);
}

// murete, peldaños y zancas de una terraza: aristas [índice, seto]; las del norte (0, 1) quedan abiertas
function plazaMurete(ms, gh, T, segs) {
  const W = 0.34, y = T.y;
  const seg = (a, b, hh) => { const q = [a[0], a[1], b[0], b[1]]; q.h = hh; segs.push(q); };
  for (const [i, seto] of [[2, true], [3, false], [4, false], [5, false]]) {
    const e = T.E[i], u = e.u, n = e.n, L = e.L, sgn = n[0] * -u[1] + n[1] * u[0];   // z local de segM = ±n
    const at = (s, d) => [e.a[0] + u[0] * s + n[0] * d, e.a[1] + u[1] * s + n[1] * d];
    const gaps = T.steps.filter(st => st.e === i).map(st => [st.s0 - W, st.s1 + W]);
    for (let sA = 0; sA < L - 0.05;) {
      let sB = Math.min(L, sA + 1.2);
      const g = gaps.find(q => sA < q[1] && sB > q[0]);
      if (g) { if (sA < g[0] - 0.02) sB = g[0]; else { sA = g[1]; continue; } }
      const m = (sA + sB) / 2, c = at(m, -W / 2), o = at(m, -0.6), go = gh(o[0], o[1]);
      const top = Math.max(y + 0.25, go + 0.3), bot = Math.min(go, y) - 0.25, M = segM(c[0], 0, c[1], u), w = sB - sA + 0.02;
      box(ms, 'ladrillo', M, 0, (top + bot) / 2, 0, w, top - bot, W);
      box(ms, 'albardilla', M, 0, top + 0.035, 0, w + 0.01, 0.07, 0.44);
      if (seto) {
        const hs = 1.32 + .1*Math.sin(sA*.9), ws = .86 + .07*Math.sin(sA*1.7);
        const off = sgn * (W / 2 + ws / 2 - 0.1);
        box(ms, 'seto', M, 0, top + hs / 2 - 0.05, off, w + 0.06, hs, ws);
        for (let j=0; j<3; j++) {
          const cap = new THREE.IcosahedronGeometry(.46,0).scale(.95,.62,1.12);
          ms.geo('seto', cap, mul(M,tr(w*(j-1)/3,top+hs-.12+.08*Math.sin(j+sA),off),rotY(j)));
        }
        if (Math.round(sA / 1.2) % 3 === 0) box(ms, 'ladrillo', M, -w / 2 + 0.2, (top + 2.1 + bot) / 2, 0, 0.42, top + 2.1 - bot, 0.42);   // pilares
      }
      seg(at(sA, -W / 2), at(sB, -W / 2), (seto ? top + 1.2 : top) - go);
      sA = sB;
    }
  }
  // accesos: peldaños de ladrillo con huella de piedra clara metidos en la plataforma, zancas a los lados
  for (const st of T.steps) {
    const e = T.E[st.e], u = e.u, n = e.n, sgn = n[0] * -u[1] + n[1] * u[0], w = st.s1 - st.s0, sm = (st.s0 + st.s1) / 2;
    const at = (s, d) => [e.a[0] + u[0] * s + n[0] * d, e.a[1] + u[1] * s + n[1] * d];
    if (st.ramp) {
      // acera en rampa: bordillo pintado de amarillo al pie (por tramos de 1 m, sigue la calle) y, en el lado
      // que no da a la esquina, canto de ladrillo enrasado con la plataforma
      const sa = Math.max(0, st.s0), sb = Math.min(e.L, st.s1), nk = Math.max(1, Math.round(sb - sa));
      for (let k = 0; k < nk; k++) {
        const s0 = sa + (sb - sa) * k / nk, s1 = sa + (sb - sa) * (k + 1) / nk, c = at((s0 + s1) / 2, 0.07), o = at((s0 + s1) / 2, -0.4);
        const top = gh(c[0], c[1]), bot = gh(o[0], o[1]) - 0.08, M = segM(c[0], 0, c[1], u);
        box(ms, 'pintura', M, 0, (top + bot) / 2, 0, s1 - s0 + 0.01, top - bot, 0.14, [0.78, 0.6, 0.16]);
      }
      for (const [s, cond] of [[sa, st.s0 > 0], [sb, st.s1 < e.L]]) {
        if (!cond) continue;
        for (let k = 0; k < 4; k++) {
          const d0 = st.D * k / 4, d1 = st.D * (k + 1) / 4, c = at(s, (d0 + d1) / 2), o = at(s, -0.6), go = gh(o[0], o[1]);
          const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(n[0], 0, n[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-n[1], 0, n[0])).setPosition(c[0], 0, c[1]);
          box(ms, 'ladrillo', M, 0, (y + go - 0.2) / 2, 0, d1 - d0, y - go + 0.2, 0.22);
          box(ms, 'albardilla', M, 0, y + 0.01, 0, d1 - d0 + 0.01, 0.03, 0.26);
        }
      }
      continue;
    }
    const D = st.n * st.D, bot = Math.min(st.foot, y) - 0.3;
    for (let k = 0; k < st.n; k++) {
      const hk = st.foot + (y - st.foot) * (k + 1) / (st.n + 1), c = at(sm, (k + 0.5) * st.D), M = segM(c[0], 0, c[1], u);
      box(ms, 'ladrillo', M, 0, (hk - 0.03 + bot) / 2, 0, w, hk - 0.03 - bot, st.D);
      box(ms, 'albardilla', M, 0, hk - 0.015, -sgn * 0.02, w, 0.03, st.D + 0.04);
    }
    if (st.n) {      // tabica del último peldaño (la tapa de la plataforma empieza en D)
      const hl = st.foot + (y - st.foot) * st.n / (st.n + 1), c = at(sm, D - 0.03), M = segM(c[0], 0, c[1], u);
      box(ms, 'ladrillo', M, 0, (hl + y) / 2, 0, w, y - hl, 0.06);
      box(ms, 'albardilla', M, 0, y - 0.012, sgn * 0.03, w, 0.025, 0.14);
    }
    for (const s of [st.s0 - W / 2, st.s1 + W / 2]) {          // zancas: del pie de la calle hasta la plataforma
      const d0 = -W, d1 = Math.max(D, 0.4), c = at(s, (d0 + d1) / 2), o = at(s, -0.6), go = gh(o[0], o[1]);
      const top = Math.max(y + 0.25, go + 0.3), b2 = Math.min(go, y) - 0.25;
      const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(n[0], 0, n[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-n[1], 0, n[0])).setPosition(c[0], 0, c[1]);
      box(ms, 'ladrillo', M, 0, (top + b2) / 2, 0, d1 - d0, top - b2, W);
      box(ms, 'albardilla', M, 0, top + 0.035, 0, d1 - d0 + 0.02, 0.07, 0.44);
      seg(at(s, d0), at(s, d1), top - go);
    }
  }
}

// Street View (sept. 2026): la plaza es un andén de solería sobre murete de ladrillo visto con albardilla blanca hacia
// C/ Iglesia (más alto donde la calle baja, al este) y seto alto tras pilares de ladrillo en el lindero oriental; hacia
// C/ Cortinales, poyete bajo de ladrillo. Naranjos en alcorques cuadrados de césped artificial con bordillo blanco,
// bancos de fundición gris oscuro con papeleras de fundición. La plataforma es una terraza del terreno (TERRACES en
// src/terrain.js: cota plana, peldaños y borde del enlosado); aquí van el murete sobre su contorno, con colisión
// (segs, con la altura vista desde la calle para poder saltarlo), los peldaños y sus zancas.
function plazaAndaluciaMobiliario(ms, town, gh, P, fc, segs) {
  const T = TERRACES.find(t => /andaluc/i.test(t.name) && t.E);
  if (T) plazaMurete(ms, gh, T, segs);
  if (T) P = T.p;
  // alcorques: césped artificial con bordillo blanco, alineados con el lado largo de la plaza
  const e0 = sub(P[2], P[1]), yaw = Math.atan2(-e0[1], e0[0]);
  for (const t of town.trees || []) {
    if (!pointInPoly(t[0], t[1], P)) continue;
    const M = mul(tr(t[0], gh(t[0], t[1]), t[1]), rotY(yaw));
    box(ms, 'albardilla', M, 0, 0.03, 0, 1.3, 0.1, 1.3);
    box(ms, 'cesped', M, 0, 0.075, 0, 1.05, 0.03, 1.05);
  }
  // bancos de fundición (respaldo y asiento de pletinas) mirando a la fuente, y papeleras de fundición
  const trees = (town.trees || []).filter(t => pointInPoly(t[0], t[1], P));
  let nb = 0;
  const kio = town.buildings.find(b => b.id.startsWith('0849416')), kc = kio ? centroid(mainPart(kio).p) : [1e9, 0];
  const placed = [], edgeD = (x, z) => { let d = Infinity; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z)); } return d; };
  for (let k = 0; k < 48 && nb < 7; k++) {
    const a = (k % 16) * Math.PI / 8 + 0.2, R = 4.6 + Math.floor(k / 16) * 1.4, x = fc[0] + Math.cos(a) * R, z = fc[1] + Math.sin(a) * R;
    if (!pointInPoly(x, z, P) || edgeD(x, z) < 2.0 || trees.some(t => Math.hypot(t[0] - x, t[1] - z) < 1.25)) continue;
    if (Math.hypot(kc[0] - x, kc[1] - z) < 3.5 || placed.some(q => Math.hypot(q[0] - x, q[1] - z) < 4.5)) continue;
    placed.push([x, z]);
    // z local del banco = hacia la fuente (el que se sienta mira a la fuente)
    const f = [fc[0] - x, fc[1] - z], fl = Math.hypot(...f), M = mul(tr(x, gh(x, z), z), rotY(Math.atan2(f[0] / fl, f[1] / fl)));
    for (const sx of [-0.72, 0.72]) {
      box(ms, 'fundicion', M, sx, 0.22, 0.05, 0.06, 0.44, 0.5);
      box(ms, 'fundicion', M, sx, 0.62, -0.22, 0.06, 0.4, 0.06);
      box(ms, 'fundicion', M, sx, 0.62, 0.18, 0.06, 0.05, 0.46);   // brazo
    }
    for (let j = 0; j < 5; j++) box(ms, 'fundicion', M, 0, 0.45, -0.17 + j * 0.09, 1.6, 0.03, 0.06);
    for (let j = 0; j < 4; j++) box(ms, 'fundicion', M, 0, 0.56 + j * 0.1, -0.24, 1.6, 0.05, 0.025);
    if (nb % 2 === 0) {
      const pm = mul(M, tr(1.25, 0, 0.1));
      ms.geo('fundicion', new THREE.CylinderGeometry(0.21, 0.19, 0.62, 12, 1, true), mul(pm, tr(0, 0.52, 0)));
      box(ms, 'fundicion', pm, 0, 0.42, 0, 0.06, 0.84, 0.06);
      ms.geo('fundicion', new THREE.CylinderGeometry(0.22, 0.22, 0.04, 12), mul(pm, tr(0, 0.84, 0)));
    }
    nb++;
  }
}

// ───────────────────────── 4. HACIENDA ULLOA ─────────────────────────
function buildHaciendaUlloa(ms, town, gh) {
  const poi = findPoi(town, 'community_centre', /ulloa/i);
  if (!poi) return null;
  const b = findBuilding(town, poi.p[0], poi.p[1], null, 15);
  if (!b) return null;
  const parts = b.parts.filter(p => p.f > 0 && p.p.length >= 3);
  const BF = frameOf(parts.map(p => p.p));
  const park = findArea(town, 'park', /morera/i, poi.p);
  // calle = lado opuesto al parque
  const F0 = park ? frameFacing(BF, ...centroid(park.p)) : BF;   // +v hacia el parque
  // torre de contrapeso: sobre la medianera entre partes más próxima al POI
  let best = null;
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const A = parts[i].p, B = parts[j].p;
    for (let a = 0; a < A.length; a++) {
      const p0 = A[a], p1 = A[(a + 1) % A.length];
      const shared = B.some(q => Math.hypot(q[0] - p0[0], q[1] - p0[1]) < 0.3) && B.some(q => Math.hypot(q[0] - p1[0], q[1] - p1[1]) < 0.3);
      if (!shared || len2(sub(p1, p0)) < 3) continue;
      const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2], d = Math.hypot(mid[0] - poi.p[0], mid[1] - poi.p[1]);
      if (!best || d < best.d) best = { d, mid, top: b.g1 + Math.max(parts[i].f, parts[j].f) * FLOOR_H + 0.25 };
    }
  }
  const tc = best ? best.mid : poi.p;
  // portón de medio punto en la fachada a la calle, a ~4.5 m de la torre hacia el lado contrario a la Plaza de Andalucía
  const toStreet = [-F0.e2[0], -F0.e2[1]];
  const pa0 = findArea(town, 'plaza', /andaluc/i, poi.p);
  const dir = pa0 ? Math.sign(F0.e1[0] * (tc[0] - centroid(pa0.p)[0]) + F0.e1[1] * (tc[1] - centroid(pa0.p)[1])) || 1 : 1;
  const want = [tc[0] + F0.e1[0] * 4.5 * dir, tc[1] + F0.e1[1] * 4.5 * dir];
  let door = null;
  for (const pa of parts) {
    const r = cleanRing(pa.p, 0.2);
    for (let i = 0; i < r.length; i++) {
      const n = outN(r, i), dd = n[0] * toStreet[0] + n[1] * toStreet[1], a = r[i], c = r[(i + 1) % r.length], l = len2(sub(c, a));
      if (dd < 0.9 || l < 5) continue;
      const em = edgeM(a, c, n, b.g1);
      const x = Math.max(1.8, Math.min(em.L - 1.8, (want[0] - em.A[0]) * (em.C[0] - em.A[0]) / em.L + (want[1] - em.A[1]) * (em.C[1] - em.A[1]) / em.L));
      const P = [em.A[0] + (em.C[0] - em.A[0]) * x / em.L, em.A[1] + (em.C[1] - em.A[1]) * x / em.L], d = Math.hypot(P[0] - want[0], P[1] - want[1]);
      if (!door || d < door.d) door = { d, em, x, p: P };
    }
  }
  // muros encalados casi ciegos + tejado de teja árabe a dos aguas (cumbrera a lo largo de la crujía)
  // alturas por crujía calibradas con LiDAR: la crujía oeste (la de la foto con la torre,
  // frente a C/ Cortinales) da 8–9.5 m → alero 7.0 / cumbrera ~9.2; la oriental, hacia la
  // iglesia, solo 5–7 m → alero 4.9 / cumbrera ~7 (antes todas 6.45 / ~8.5)
  const k = 0.5, EAVE_W = 7.0, EAVE_E = 4.9;
  const westWing = pa => { const c = centroid(pa.p); return (F0.e1[0] * (c[0] - tc[0]) + F0.e1[1] * (c[1] - tc[1])) * Math.sign(F0.e1[0] || 1) < 0; };   // al oeste de la torre
  for (const pa of parts) {
    const top = b.g1 + (westWing(pa) ? EAVE_W : EAVE_E), r = cleanRing(pa.p, 0.2);
    let v0 = Infinity, v1 = -Infinity;
    for (const q of r) { const v = F0.uv(...q)[1]; v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    // cumbrera a ~4.4 m de la fachada a la calle (−v): los salientes hacia el parque quedan bajo el faldón
    // largo (LiDAR: 8–9.5 m junto a la calle y 4–5 m en el lado del parque)
    const vr = v0 + Math.min(4.4, (v1 - v0) / 2), e2 = F0.e2, Rr = top + k * (vr - v0);
    const k2 = Math.max(k, Math.min(0.8, (Rr - EAVE_E) / Math.max(1, v1 - vr)));   // faldón al parque hasta ~4.9 m
    const planes = [planeFrom(-k2 * e2[0], -k2 * e2[1], ...F0.w(0, vr), Rr), planeFrom(k * e2[0], k * e2[1], ...F0.w(0, vr), Rr)];
    const res = pitchedRoof(ms, r, planes, gh, { over: 0.45 });
    const ev = i => isEave(planes, res.edges[i]);
    band(ms, 'almagra', r, 0.06, () => top - 0.5, () => top - 0.36, ev);
    band(ms, 'cal', r, 0.14, () => top - 0.36, () => top - 0.12, ev);
    band(ms, 'gris', r, 0.03, (x, z) => gh(x, z) - 0.5, (x, z) => gh(x, z) + 0.45);
    // pocas ventanas con reja y guardapolvo almagra
    for (const e of res.edges) {
      const l = len2(sub(e.c, e.a)), n = e.n, dd = Math.abs(n[0] * e2[0] + n[1] * e2[1]);
      if (l < 5 || dd < 0.85) continue;
      const em = edgeM(e.a, e.c, n, b.g1), cnt = Math.floor(l / 7.5);
      for (let j = 0; j < cnt; j++) {
        const x = (l - (cnt - 1) * 7.5) / 2 + j * 7.5, P = [em.A[0] + (em.C[0] - em.A[0]) * x / l, em.A[1] + (em.C[1] - em.A[1]) * x / l];
        if (Math.hypot(P[0] - tc[0], P[1] - tc[1]) < 3.8 || (door && Math.hypot(P[0] - door.p[0], P[1] - door.p[1]) < 2.8)) continue;
        const gy = gh(...P) - b.g1;
        if (top - b.g1 > 6) {
          windowAt(ms, em.m, x, top - b.g1 - 2.6, 1.0, 1.35, { bars: true });
          box(ms, 'almagra', em.m, x, top - b.g1 - 1.1, 0.08, 1.5, 0.14, 0.16);
        }
        if ((j + 1) % 2) windowAt(ms, em.m, x + 1.2, gy + 1.3, 0.8, 0.8, { bars: true });
      }
    }
  }

  const [tu, tv] = F0.uv(...tc);
  const T = frameM(F0, tu, b.g1, tv), gy = gh(...tc) - b.g1;
  const a = 4.0, c = 5.0, H = EAVE_W + 3.0;   // cornisa ~10 m: la foto la da ~1.5 m más alta que antes (LiDAR 12 = cota inferior)
  box(ms, 'cal', T, 0, (gy - 1 + H) / 2, 0, a, H - gy + 1, c);
  for (const y of [H - 2.4, H - 0.25]) box(ms, 'almagra', T, 0, y, 0, a + 0.1, 0.16, c + 0.1);
  box(ms, 'cal', T, 0, H + 0.12, 0, a + 0.35, 0.24, c + 0.35);
  // remate escalonado
  box(ms, 'cal', T, 0, H + 0.6, 0, a - 0.2, 0.7, c - 0.2);
  box(ms, 'cal', T, 0, H + 1.15, 0, a - 1.0, 0.4, c - 1.0);
  for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const m = mul(T, rotY(r)), ext = (r === 0 || r === Math.PI) ? c / 2 : a / 2, w = (r === 0 || r === Math.PI) ? a : c;
    box(ms, 'cal', m, 0, H + 1.25, ext - 0.25, Math.max(1, w - 2.4), 1.0, 0.3);           // frontón escalonado central
    box(ms, 'almagra', m, 0, H + 1.8, ext - 0.25, Math.max(1, w - 2.4) + 0.1, 0.1, 0.34);
  }
  const pin = (x, z, s = 1) => {
    box(ms, 'almagra', T, x, H + 0.35 + 0.25 * s, z, 0.34 * s, 0.5 * s, 0.34 * s);
    ms.geo('ceramica', lathe([[0, 0], [0.16, 0], [0.18, 0.15], [0.1, 0.3], [0.17, 0.48], [0.1, 0.66], [0.04, 0.8], [0, 0.9]].map(([x, y]) => [x * s, y * s]), 10), mul(T, tr(x, H + 0.35 + 0.5 * s, z)));
  };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pin(sx * (a / 2 - 0.15), sz * (c / 2 - 0.15));
  for (const sx of [-1, 1]) { pin(sx * (a / 2 - 0.15), 0, 0.8); pin(0, sx * (c / 2 - 0.15), 0.8); }
  ms.geo('pizarra', pyramidGeo(4, (Math.min(a, c) - 1.2) / Math.SQRT2, 2.4, Math.PI / 4), mul(T, tr(0, H + 1.35, 0), new THREE.Matrix4().makeScale(1, 1, (c - 1.2) / (a - 1.2))));
  ms.geo('ceramica', new THREE.SphereGeometry(0.16, 10, 8), mul(T, tr(0, H + 3.8, 0)));
  box(ms, 'hierro', T, 0, H + 4.2, 0, 0.04, 0.6, 0.04);
  // vanos de la torre
  for (const r of [0, Math.PI]) { const m = mul(T, rotY(r)); box(ms, 'vidrio', m, 0, H - 1.3, c / 2 + 0.01, 0.6, 1.1, 0.04); }
  if (door) {
    const { em, x } = door, g0 = gh(...door.p) - b.g1;
    // foto: arco de medio punto cerrado con cancela de forja (no portón de madera)
    box(ms, 'vidrio', em.m, x, g0 + 1.25, -0.3, 2.6, 2.5, 0.06);
    ms.geo('vidrio', new THREE.CircleGeometry(1.3, 14, 0, Math.PI), mul(em.m, tr(x, g0 + 2.5, -0.27)));
    for (let i = 1; i < 14; i++) { const xx = -1.3 + i * 2.6 / 14, hh = 2.5 + Math.sqrt(Math.max(0, 1.69 - xx * xx)); box(ms, 'hierro', em.m, x + xx, g0 + hh / 2, 0.02, 0.025, hh, 0.025); }
    for (const yy of [0.15, 1.1, 2.5]) box(ms, 'hierro', em.m, x, g0 + yy, 0.02, 2.6, 0.05, 0.03);
    ms.geo('hierro', ringGeo(1.24, 1.3, 0.04, 20), mul(em.m, tr(x, g0 + 2.5, 0.0)));
    ms.geo('cal', archRingGeo(1.3, 1.55, 0.12), mul(em.m, tr(x, g0 + 2.5, 0)));
    for (const s of [-1, 1]) box(ms, 'cal', em.m, x + s * 1.42, g0 + 1.25, 0.06, 0.25, 2.5, 0.12);
  }
  return b.id;
}

// ───────────────────────── 5. PLAZA DE COLÓN: Cruz de Ugena ─────────────────────────
function buildCruzColon(ms, town, gh) {
  const plaza = findArea(town, 'plaza', /col[oó]n/i);
  if (!plaza) return;
  const c = centroid(plaza.p);
  // en la ortofoto el pedestal está en el extremo oriental de la plaza, junto a los naranjos del borde sur
  const bb = plaza.p.reduce((o, q) => [Math.min(o[0], q[0]), Math.max(o[1], q[0]), Math.min(o[2], q[1]), Math.max(o[3], q[1])], [Infinity, -Infinity, Infinity, -Infinity]);
  let x = bb[0] + (bb[1] - bb[0]) * 0.74, z = c[1] + 1.5;
  if (!pointInPoly(x, z, plaza.p)) { x = c[0]; z = c[1]; }
  const y = gh(x, z), m = mul(tr(x, y, z), rotY(-0.15));
  ms.geo('cal', lathe([[0, -0.3], [0.62, -0.3], [0.62, 0.0], [0.7, 0.05], [0.7, 0.22], [0.55, 0.25], [0.36, 1.35], [0.44, 1.4], [0.44, 1.5], [0, 1.5]], 4), mul(m, rotY(Math.PI / 4)));
  // cruz de forja calada
  const cm = mul(m, tr(0, 1.5, 0));
  box(ms, 'hierro', cm, 0, 0.9, 0, 0.07, 1.8, 0.07);
  box(ms, 'hierro', cm, 0, 1.25, 0, 1.0, 0.07, 0.07);
  for (const sx of [-1, 1]) {
    box(ms, 'hierro', cm, sx * 0.5, 1.25, 0, 0.05, 0.3, 0.05);
    ms.geo('hierro', ringGeo(0.08, 0.11, 0.04, 10), mul(cm, tr(sx * 0.24, 1.25, -0.02)));
    ms.geo('hierro', ringGeo(0.08, 0.11, 0.04, 10), mul(cm, tr(0, 1.25 + sx * 0.24, -0.02)));
    for (const h of [0.25, 0.55]) ms.geo('hierro', boxGeo(0.03, 0.3, 0.03), mul(cm, tr(sx * 0.1, h, 0), rotZ(sx * 0.6)));
  }
  box(ms, 'hierro', cm, 0, 1.8, 0, 0.18, 0.05, 0.05);
  ms.geo('hierro', ringGeo(0.12, 0.16, 0.04, 12), mul(cm, tr(0, 1.25, -0.02)));
}

// ───────────────────────── 6. PARQUE DE LAS MORERAS ─────────────────────────
function buildMoreras(ms, town, gh) {
  const park = findArea(town, 'park', /morera/i);
  const ppoi = findPoi(town, 'park', /morera/i);
  if (!park) return;
  const ref = ppoi ? ppoi.p : centroid(park.p);
  // fuente ornamental (ortofoto: glorieta circular ~16 m al E del POI del parque)
  let fx = ref[0] + 15.7, fz = ref[1] - 6.1;
  if (!pointInPoly(fx, fz, park.p)) [fx, fz] = centroid(park.p);
  const y = gh(fx, fz), m = tr(fx, y, fz);
  // vaso lobulado blanco
  const s = new THREE.Shape(), lobes = 8, R0 = 2.9;
  for (let i = 0; i <= 96; i++) { const a = i / 96 * Math.PI * 2, r = R0 + 0.35 * Math.cos(a * lobes); i ? s.lineTo(r * Math.cos(a), r * Math.sin(a)) : s.moveTo(r * Math.cos(a), r * Math.sin(a)); }
  const hole = new THREE.Path();
  for (let i = 0; i <= 96; i++) { const a = -i / 96 * Math.PI * 2, r = R0 - 0.3 + 0.35 * Math.cos(a * lobes); i ? hole.lineTo(r * Math.cos(a), r * Math.sin(a)) : hole.moveTo(r * Math.cos(a), r * Math.sin(a)); }
  s.holes.push(hole);
  ms.geo('cal', new THREE.ExtrudeGeometry(s, { depth: 0.75, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1, curveSegments: 4 }), mul(m, tr(0, 0.75 - 0.2, 0), rotX(Math.PI / 2)));
  ms.geo('agua', new THREE.CircleGeometry(R0 - 0.3, 32).rotateX(-Math.PI / 2), mul(m, tr(0, 0.38, 0)));
  // pedestal y estatua
  ms.geo('cal', lathe([[0, 0.3], [0.7, 0.3], [0.7, 0.6], [0.5, 0.75], [0.42, 1.9], [0.58, 2.05], [0.58, 2.2], [0, 2.2]], 8), m);
  ms.geo('piedra', lathe([[0, 2.2], [0.3, 2.2], [0.34, 2.6], [0.26, 3.1], [0.22, 3.4], [0.26, 3.65], [0.2, 3.85], [0.08, 3.95], [0.13, 4.05], [0.11, 4.25], [0, 4.3]], 10), m);
  for (const sx of [-1, 1]) ms.geo('piedra', new THREE.CylinderGeometry(0.06, 0.07, 0.6, 6), mul(m, tr(sx * 0.3, 3.65, 0.05), rotZ(sx * 2.6)));
  // parterre circular
  ms.geo('seto', ringGeo(4.2, 4.85, 0.5, 40), mul(m, tr(0, 0.45, 0), rotX(Math.PI / 2)));

  // ombú: el gran árbol de copa redonda entre la fuente y la Casa de las Luces (ortofoto: copa
  // de ~13 m centrada ~11 m al E de la fuente; LiDAR de vegetación 8–9 m)
  let ox = fx + 11.0, oz = fz + 1.2;
  if (!pointInPoly(ox, oz, park.p)) [ox, oz] = [fx + 8, fz];
  buildOmbu(ms, ox, gh(ox, oz), oz);
  return [ox, oz];
}

// ───────────────────────── utilidades para los hitos nuevos ─────────────────────────
// viga/caja entre dos puntos 3D (sección w × h; h en la dirección `up` proyectada)
function beam(ms, k, A, B, w, h, up = [0, 1, 0]) {
  const d = new THREE.Vector3(B[0] - A[0], B[1] - A[1], B[2] - A[2]), L = d.length(); if (L < 1e-4) return;
  const z = d.clone().divideScalar(L), u = new THREE.Vector3(...up), x = new THREE.Vector3().crossVectors(u, z);
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0); x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  const m = new THREE.Matrix4().makeBasis(x, y, z).setPosition((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2);
  ms.geo(k, boxGeo(w, h, L), m);
}
// prisma de cubierta plana sobre un anillo: muros, azotea y pretil con albardilla
function flatBlock(ms, ring, gh, top, o = {}) {
  const r = cleanRing(ring, 0.1); if (r.length < 3 || Math.abs(areaOf(r)) < 0.5) return null;
  if (o.rel) { let g = 0; for (const q of r) g += gh(...q); top += g / r.length; }   // altura sobre el suelo medio del bloque (LiDAR)
  pitchedRoof(ms, r, [{ a: 0, b: 0, c: top }], gh, { over: 0, fascia: 0, roof: o.roof || 'azotea', wall: o.wall || 'cal', tiles: false });
  if (o.parapet !== false) {
    const ph = o.parapet ?? 0.45;
    for (let i = 0; i < r.length; i++) {
      const em = edgeM(r[i], r[(i + 1) % r.length], outN(r, i), top);
      box(ms, o.wall || 'cal', em.m, em.L / 2, ph / 2, -0.09, em.L, ph, 0.18);
      box(ms, o.coping || 'albardilla', em.m, em.L / 2, ph + 0.03, -0.08, em.L + 0.04, 0.06, 0.26);
    }
  }
  if (o.plinth) band(ms, o.plinth, r, 0.02, (x, z) => gh(x, z) - 0.4, (x, z) => gh(x, z) + 0.35);
  return r;
}
// rótulo: textura de lienzo con texto (cada rótulo es un material propio)
function signTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const extraMats = {};   // materiales que crean los hitos (rótulos, hojas…)
// recorre una polilínea de fachada: fn(em, x0, x1) para el tramo [s0, s1] (s en metros desde el inicio)
function alongFront(pts, out, y0, s0, s1, fn) {
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], c = pts[i + 1], L = len2(sub(c, a));
    const x0 = Math.max(0, s0 - acc), x1 = Math.min(L, s1 - acc);
    if (x1 - x0 > 0.02) {
      const em = edgeM(a, c, out(i), y0);
      fn(em, em.flipped ? L - x1 : x0, em.flipped ? L - x0 : x1, i);
    }
    acc += L;
  }
}

// ───────────────────────── 7. TORRE-MIRADOR DE LA HACIENDA SAN RAFAEL ─────────────────────────
// Manzana Iglesia/Cortinales/Murillo, detrás del Ayuntamiento (atribuida a Aníbal González).
// Ortofoto: cubierta de pabellón con 8 limas en (27.6–35.3, −25.7…−19.4) (desplazada por la
// perspectiva); LiDAR: pico de 15–16 m en cuatro celdas de 2.5 m centrado en (31.2, −24.6) una vez
// corregido el desfase global LiDAR↔Catastro (~1.75 m en x). Cuerpo ~5.5 m; mirador sobre la nave de la
// hacienda (LiDAR 8–9 m); alero ~14.4 m, cumbrera ~17.3 m (más que los 12–14 m que se le suponían).
function buildSanRafael(ms, town, gh) {
  const th = findPoi(town, 'townhall', null);
  const X = 31.2, Z = -24.6;
  const host = findBuilding(town, X, Z, null, 6);
  if (!th || !host || Math.hypot(X - th.p[0], Z - th.p[1]) > 60) return;
  // orientación: arista larga de la nave anexa (C/ Cortinales–Iglesia), la de la huella que la contiene
  const P = mainPart(host), r = cleanRing(P.p, 0.3);
  let best = null;
  for (let i = 0; i < r.length; i++) { const a = r[i], c = r[(i + 1) % r.length], l = len2(sub(c, a)); if (distToPoly(X, Z, [a, c, a]) < 12 && (!best || l > best.l)) best = { l, d: sub(c, a) }; }
  const ang = best ? Math.atan2(best.d[1], best.d[0]) : -1.76;
  const e1 = [Math.cos(ang), Math.sin(ang)];
  const F = finishFrame({ e1, e2: [-e1[1], e1[0]], u0: 0, u1: 0, v0: 0, v1: 0 });
  const g0 = gh(X, Z), [tu0, tv0] = F.uv(X, Z), T = frameM(F, tu0, g0, tv0);
  const W = 5.5, Hs = 10.3, Hm = 13.95;     // fuste hasta el mirador, cornisa del mirador (LiDAR: celdas de 15–16 m)
  // fuste: paramento ocre-gris (sobresale de la nave de la hacienda)
  box(ms, 'ocre', T, 0, (Hs - 1) / 2, 0, W, Hs + 1, W);
  box(ms, 'ladrilloR', T, 0, Hs - 0.12, 0, W + 0.12, 0.24, W + 0.12);       // imposta de ladrillo
  box(ms, 'ladrilloR', T, 0, Hs + 0.07, 0, W + 0.22, 0.14, W + 0.22);
  // mirador: tres arcos de medio punto por cara recercados de ladrillo rojo
  const y0 = Hs + 0.14, n = 3, pier = 0.55, op = (W - 0.3 - (n + 1) * pier) / n + 0.03, ra = op / 2, spring = y0 + 2.05;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(ms, 'ocre', T, sx * (W / 2 - 0.35), (y0 + Hm) / 2, sz * (W / 2 - 0.35), 0.7, Hm - y0, 0.7);
  for (let f = 0; f < 4; f++) {
    const m = mul(T, rotY(f * Math.PI / 2)), zf = W / 2;
    // antepecho y balaustrada de hierro en los vanos
    box(ms, 'ocre', m, 0, y0 + 0.45, zf - 0.2, W - 0.2, 0.9, 0.4);
    box(ms, 'ladrilloR', m, 0, y0 + 0.93, zf - 0.18, W - 0.3, 0.08, 0.46);
    for (let i = 0; i < n; i++) {
      const cx = -W / 2 + 0.15 + pier + ra + i * (op + pier) + (i ? 0 : 0);
      // machón entre arcos con imposta de ladrillo
      if (i) box(ms, 'ocre', m, cx - ra - pier / 2, (y0 + spring) / 2, zf - 0.2, pier, spring - y0, 0.4);
      box(ms, 'ladrilloR', m, cx - ra - 0.06, spring - 0.06, zf - 0.17, 0.2, 0.12, 0.46);
      box(ms, 'ladrilloR', m, cx + ra + 0.06, spring - 0.06, zf - 0.17, 0.2, 0.12, 0.46);
      ms.geo('ocre', archFillGeo(ra, Hm - 0.75 - spring, 0.4), mul(m, tr(cx, spring, zf - 0.4)));
      ms.geo('ladrilloR', archRingGeo(ra - 0.005, ra + 0.17, 0.07), mul(m, tr(cx, spring, zf - 0.02)));
      // jambas de ladrillo
      for (const s of [-1, 1]) box(ms, 'ladrilloR', m, cx + s * (ra + 0.06), (y0 + 0.97 + spring) / 2, zf - 0.02, 0.12, spring - y0 - 0.97, 0.06);
      // reja de balcón dentro del vano
      box(ms, 'hierro', m, cx, y0 + 1.95, zf - 0.32, op, 0.04, 0.04);
      for (let j = 1; j < 8; j++) box(ms, 'hierro', m, cx - op / 2 + j * op / 8, y0 + 1.45, zf - 0.32, 0.018, 1.0, 0.018);
    }
    // friso y cornisa de ladrillo escalonada
    box(ms, 'ocre', m, 0, Hm - 0.37, zf - 0.2, W, 0.75, 0.4);
    box(ms, 'ladrilloR', m, 0, Hm - 0.62, zf + 0.0, W + 0.02, 0.07, 0.05);
  }
  box(ms, 'ocre', T, 0, (y0 + Hm) / 2, 0, W - 1.0, Hm - y0, W - 1.0);           // núcleo (escalera)
  box(ms, 'vidrio', T, 0, (y0 + Hm) / 2, 0, W - 0.9, Hm - y0 - 0.1, W - 0.9);
  box(ms, 'ladrilloR', T, 0, Hm + 0.08, 0, W + 0.2, 0.16, W + 0.2);
  box(ms, 'ladrilloR', T, 0, Hm + 0.22, 0, W + 0.45, 0.12, W + 0.45);
  box(ms, 'ladrilloR', T, 0, Hm + 0.34, 0, W + 0.7, 0.12, W + 0.7);
  // cubierta de pabellón: teja ocre, limas y alero vidriados en azul y verde
  const E = Hm + 0.4, half = (W + 0.7) / 2, rise = 2.9;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => new THREE.Vector3(a * half, E, b * half).applyMatrix4(T));
  const apex = new THREE.Vector3(0, E + rise, 0).applyMatrix4(T);
  const ring = corners.map(v => [v.x, v.z]);
  const kk = rise / half, planes = [];
  for (let i = 0; i < 4; i++) {
    const a = ring[i], c = ring[(i + 1) % 4], mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], ctr = [apex.x, apex.z];
    const dn = sub(mid, ctr), L = len2(dn);
    planes.push(planeFrom(-kk * dn[0] / L, -kk * dn[1] / L, ...ctr, apex.y));
  }
  pitchedRoof(ms, ring, planes, gh, { over: 0.0, roof: 'tejaSR', wallsFrom: g0 + E - 0.01, fascia: 0.12, fasciaK: 'vidriadoV' });
  corners.forEach((v, i) => {
    const A = [v.x, v.y + 0.05, v.z], B = [apex.x, apex.y + 0.05, apex.z];
    beam(ms, i % 2 ? 'vidriadoA' : 'vidriadoV', A, B, 0.16, 0.12);
    const c2 = corners[(i + 1) % 4], M = [(v.x + c2.x) / 2, v.y + 0.04, (v.z + c2.z) / 2];
    beam(ms, i % 2 ? 'vidriadoV' : 'vidriadoA', M, B, 0.1, 0.07);                     // verdugada central
    beam(ms, 'vidriadoA', [v.x, v.y + 0.02, v.z], [c2.x, c2.y + 0.02, c2.z], 0.14, 0.1);   // hilada vidriada del alero
  });
  // remates cerámicos de esquina sobre dados de ladrillo
  const fin = (m, s) => {
    box(ms, 'ladrilloR', m, 0, 0.3 * s, 0, 0.4 * s, 0.6 * s, 0.4 * s);
    box(ms, 'ladrilloR', m, 0, 0.64 * s, 0, 0.5 * s, 0.08 * s, 0.5 * s);
    ms.geo('ceramicaB', lathe([[0, 0], [0.16, 0], [0.2, 0.12], [0.12, 0.25], [0.2, 0.42], [0.16, 0.58], [0.06, 0.72], [0.09, 0.8], [0.03, 0.95], [0, 1.0]].map(([x, y]) => [x * s, y * s]), 12), mul(m, tr(0, 0.68 * s, 0)));
  };
  for (const v of corners) fin(new THREE.Matrix4().setPosition(v.x, v.y - 0.05, v.z), 0.9);
  fin(new THREE.Matrix4().setPosition(apex.x, apex.y - 0.25, apex.z), 1.1);
  const top = new THREE.Matrix4().setPosition(apex.x, apex.y + 1.0, apex.z);
  ironCross(ms, top, 0.9, 0.04);
  weatherVane(ms, mul(top, rotY(0.4)), 0.65);
}

// ───────────────────────── 8. HACIENDA DE SANTA MARÍA (C/ Cortinales) ─────────────────────────
// Torre de contrapeso baja: ortofoto, tejadillo a cuatro aguas de ~3.4 m en (−5.4…−2.1, −47.8…−45.3),
// en la crujía de 2 plantas de 0849406 a fachada de C/ Cortinales; LiDAR 10 m (mediana del entorno 5).
// La tapia con el rótulo y el portón negro se pone en el único tramo del lindero a la calle sin
// edificar (entre la nave y la esquina norte de la parcela; LiDAR ~4 m: tapia alta).
function buildSantaMaria(ms, town, gh) {
  const X = -3.6, Z = -46.5;
  const b = findBuilding(town, X, Z, null, 3);
  if (!b) return;
  const part = b.parts.filter(p => p.f > 0 && p.p.length >= 3).find(p => pointInPoly(X, Z, p.p)) || mainPart(b);
  const F = frameOf([cleanRing(part.p, 0.3)]);
  const g0 = gh(X, Z), [tu, tv] = F.uv(X, Z), T = frameM(F, tu, g0, tv);
  const S = 3.4, Hb = 9.3;
  box(ms, 'cal', T, 0, (Hb - 1) / 2, 0, S, Hb + 1, S);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(ms, 'albero', T, sx * (S / 2 - 0.12), Hb / 2 + 2.2, sz * (S / 2 - 0.12), 0.3, Hb - 4.4, 0.3);   // filetes de esquina (planta alta)
  for (const y of [6.8, Hb - 0.25]) box(ms, 'albero', T, 0, y, 0, S + 0.08, 0.18, S + 0.08);
  box(ms, 'albero', T, 0, Hb + 0.06, 0, S + 0.4, 0.14, S + 0.4);
  for (let f = 0; f < 4; f++) {
    const m = mul(T, rotY(f * Math.PI / 2));
    box(ms, 'vidrio', m, 0, 7.9, S / 2 + 0.01, 0.55, 0.9, 0.04);                        // ventanuco alto
    box(ms, 'albero', m, 0, 8.4, S / 2 + 0.03, 0.85, 0.1, 0.08);
  }
  const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => { const v = new THREE.Vector3(a * S / 2, 0, c * S / 2).applyMatrix4(T); return [v.x, v.z]; });
  const C0 = new THREE.Vector3().applyMatrix4(T), E = g0 + Hb + 0.13, kk = 0.62, ctr = [C0.x, C0.z];
  const planes = ring.map((a, i) => { const c = ring[(i + 1) % 4], mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], dn = sub(mid, ctr), L = len2(dn); return planeFrom(-kk * dn[0] / L, -kk * dn[1] / L, ...ctr, E + kk * (S / 2)); });
  pitchedRoof(ms, ring, planes, gh, { over: 0.35, wallsFrom: E - 0.01 });
  ms.geo('ceramica', new THREE.SphereGeometry(0.13, 10, 8), tr(ctr[0], E + kk * S / 2 + 0.1, ctr[1]));

  // tapia a la calle con portón negro y rótulo cerámico
  const pr = (town.parcels || []).find(p => p.id === b.id);
  if (!pr) return;
  const road = (town.roads || []).find(r => /cortinales/i.test(r.n || ''));
  const pp = areaOf(pr.p) < 0 ? pr.p.slice().reverse() : pr.p;
  const dRoad = q => road ? Math.min(...road.p.slice(1).map((r2, k) => distToPoly(q[0], q[1], [road.p[k], r2, road.p[k]]))) : 99;
  // tramo más largo del lindero a C/ Cortinales sin crujía edificada detrás (muestreo cada 0.25 m)
  let seg = null;
  for (let i = 0; i < pp.length; i++) {
    const a = pp[i], c = pp[(i + 1) % pp.length], L = len2(sub(c, a)), n = outN(pp, i);
    if (L < 1) continue;
    let run = null;
    for (let t = 0; t <= L + 1e-6; t += 0.25) {
      const q = [a[0] + (c[0] - a[0]) * t / L, a[1] + (c[1] - a[1]) * t / L], qi = [q[0] - n[0] * 0.8, q[1] - n[1] * 0.8];
      const free = dRoad(q) < 9 && !b.parts.some(p => p.f > 0 && pointInPoly(qi[0], qi[1], p.p));
      if (free) { if (!run) run = { t0: t }; run.t1 = t; }
      if ((!free || t + 0.25 > L) && run) {
        const l = run.t1 - run.t0;
        if (l >= 4 && l <= 12 && (!seg || l > seg.L)) seg = { a: [a[0] + (c[0] - a[0]) * run.t0 / L, a[1] + (c[1] - a[1]) * run.t0 / L], c: [a[0] + (c[0] - a[0]) * run.t1 / L, a[1] + (c[1] - a[1]) * run.t1 / L], n, L: l };
        run = null;
      }
    }
  }
  if (!seg) return;
  const em = edgeM(seg.a, seg.c, seg.n, 0), L = em.L, gy = x => gh(em.A[0] + (em.C[0] - em.A[0]) * x / L, em.A[1] + (em.C[1] - em.A[1]) * x / L);
  const gmin = Math.min(gy(0), gy(L / 2), gy(L)), H = 3.6, m = mul(new THREE.Matrix4().makeTranslation(0, gmin, 0), em.m);
  const dw = 3.0, dh = 3.0, xc = L / 2;
  // muro (dos paños a los lados del portón y dintel)
  for (const [x0, x1] of [[-0.1, xc - dw / 2 - 0.3], [xc + dw / 2 + 0.3, L + 0.1]]) box(ms, 'cal', m, (x0 + x1) / 2, (H - 0.6) / 2, -0.12, x1 - x0, H + 0.6, 0.36);
  box(ms, 'cal', m, xc, (dh + 0.2 + H) / 2, -0.15, dw + 0.6, H - dh - 0.2, 0.3);
  for (const s of [-1, 1]) box(ms, 'albero', m, xc + s * (dw / 2 + 0.15), (dh + 0.2) / 2 - 0.3, -0.13, 0.3, dh + 0.8, 0.34);   // jambas albero
  box(ms, 'albero', m, xc, dh + 0.12, -0.13, dw + 0.6, 0.24, 0.36);
  box(ms, 'albero', m, L / 2, H + 0.05, -0.15, L + 0.1, 0.1, 0.4);                        // albardilla
  box(ms, 'albero', m, L / 2, -0.05, -0.1, L + 0.2, 0.7, 0.4);                               // zócalo
  // portón negro de dos hojas con clavazón
  box(ms, 'portonN', m, xc, dh / 2 - 0.1, 0.03, dw, dh + 0.2, 0.08);     // por delante de la tapia genérica
  box(ms, 'hierro', m, xc, dh / 2, 0.08, 0.03, dh, 0.02);
  for (let i = 0; i < 3; i++) box(ms, 'hierro', m, xc, 0.6 + i * 1.0, 0.08, dw - 0.1, 0.05, 0.02);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 6; j++) ms.geo('hierro', new THREE.SphereGeometry(0.03, 6, 4), mul(m, tr(xc - dw / 2 + 0.3 + j * (dw - 0.6) / 5, 0.35 + i * 0.75, 0.08)));
  // rótulo de azulejo sobre el portón
  extraMats.rotuloSM = new THREE.MeshStandardMaterial({ roughness: 0.25, map: signTex(512, 128, (g, w, h) => {
    g.fillStyle = '#f3efe2'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#1f3f8a'; g.lineWidth = 10; g.strokeRect(8, 8, w - 16, h - 16);
    g.strokeStyle = '#d9a426'; g.lineWidth = 4; g.strokeRect(20, 20, w - 40, h - 40);
    g.fillStyle = '#1f3f8a'; g.font = 'bold 50px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('HACIENDA DE SANTA MARÍA', w / 2, h / 2 + 2, w - 60);
  }) });
  ms.geo('rotuloSM', new THREE.PlaneGeometry(2.4, 0.6), mul(m, tr(xc, dh + 0.75, 0.035)));
  box(ms, 'albero', m, xc, dh + 0.75, 0.0, 2.55, 0.75, 0.05);
}

// ───────────────────────── 9. CASA DE LAS LUCES «MANUEL CASADO MORENO» + TEATRO ─────────────────────────
// Edificio contemporáneo (huella 0849704 completa). Volúmenes por LiDAR en el marco de la fachada al
// Parque de las Moreras (origen en su esquina NO, u hacia el ESE, v hacia el SSO):
//   sala del teatro u 16–37 · v −4–10.5 → 9.2 m;  vestíbulo/Casa de las Luces u < 16 · v 0–21 → 6.6 m;
//   franja sur u 16–37 · v 10.5–21 → 6 m;  crujía de entrada v −4–0 → 4.6 m;  patio descubierto junto a la
//   cabecera de la iglesia (u > 33, v < −4);  resto (servicios) 4–4.4 m.
function buildCasaLuces(ms, town, gh) {
  const th = findPoi(town, 'theatre', /teatro|álvarez|alvarez/i) || findPoi(town, 'theatre', null, [92, 35]);
  const cc = findPoi(town, 'community_centre', /luces/i);
  if (!th || !cc) return null;
  const b = findBuilding(town, th.p[0], th.p[1], null, 4);
  if (!b || !pointInPoly(cc.p[0], cc.p[1], mainPart(b).p) && distToPoly(cc.p[0], cc.p[1], mainPart(b).p) > 12) return null;
  const ring = cleanRing(mainPart(b).p, 0.15);
  // esquina NO de la fachada al parque: vértice de la huella más al oeste en la mitad norte
  const park = findArea(town, 'park', /morera/i, cc.p);
  const ang = -21 * Math.PI / 180, e1 = [Math.cos(ang), Math.sin(ang)], e2 = [-e1[1], e1[0]];
  let O = ring[0], bo = Infinity;
  for (const q of ring) { const s = q[0] * e1[0] + q[1] * e1[1] + 0.25 * (q[0] * e2[0] + q[1] * e2[1]); if (s < bo) { bo = s; O = q; } }
  const F = finishFrame({ e1, e2, u0: 0, u1: 0, v0: 0, v1: 0 });
  const [Ou, Ov] = F.uv(...O), W = (u, v) => F.w(Ou + u, Ov + v);
  const base = (b.g0 + b.g1) / 2;
  const UB = [-99, 16, 33, 37, 99], VB = [-99, -4, 0, 10.5, 21, 99];
  // 0 = patio de servicio descubierto (LiDAR 0–1 m junto a la cabecera de la iglesia)
  const HT = [[4.6, 4.6, 6.6, 6.6, 4.0], [4.4, 9.2, 9.2, 6.0, 4.0], [0, 9.2, 9.2, 6.0, 4.0], [0, 8.0, 8.0, 5.5, 4.0]];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) {
    if (!HT[i][j]) continue;
    let poly = ring.slice();
    const cut = (u, v, s) => { const [x, z] = W(u, v); const nx = s[0], nz = s[1]; poly = clipHalf(poly, nx, nz, -(nx * x + nz * z)); };
    cut(UB[i], 0, [-e1[0], -e1[1]]); cut(UB[i + 1], 0, e1); cut(0, VB[j], [-e2[0], -e2[1]]); cut(0, VB[j + 1], e2);
    if (poly.length < 3 || Math.abs(areaOf(poly)) < 1.5) continue;
    flatBlock(ms, poly, gh, HT[i][j], { rel: true, parapet: HT[i][j] > 9 ? 0.6 : 0.4, plinth: 'gris' });
  }
  // lucernario corrido sobre el vestíbulo (LiDAR 8 m en u 9–14, v 9–14)
  flatBlock(ms, [W(9.5, 8.5), W(13.5, 8.5), W(13.5, 14.5), W(9.5, 14.5)], gh, 7.7, { rel: true, parapet: 0.15, wall: 'chapa', roof: 'chapa' });
  // fachada al parque: aristas de la huella con normal hacia el parque (−u) y u < 6
  const front = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], c = ring[(i + 1) % ring.length], n = outN(ring, i);
    const [ua, va] = F.uv(...a).map((q, k) => q - (k ? Ov : Ou)), [uc, vc] = F.uv(...c).map((q, k) => q - (k ? Ov : Ou));
    if (n[0] * -e1[0] + n[1] * -e1[1] > 0.8 && ua < 7 && uc < 7 && va > -1 && vc > -1) front.push({ a, c, n, v: Math.min(va, vc) });
  }
  front.sort((p, q) => p.v - q.v);
  if (!front.length) return b.id;
  // polilínea de fachada de norte a sur (v creciente)
  const vOf = q => F.uv(...q)[1];
  const segs = front.map(f => vOf(f.a) <= vOf(f.c) ? [f.a, f.c, f.n] : [f.c, f.a, f.n]);
  const pts = [segs[0][0], ...segs.map(sg => sg[1])];
  const outs = i => segs[i]?.[2] || [-e1[0], -e1[1]];
  const Ltot = pts.reduce((s, q, i) => i ? s + len2(sub(q, pts[i - 1])) : 0, 0);
  const fy = gh(...pts[0]) * 0.5 + gh(...pts[pts.length - 1]) * 0.5, gF = fy;   // cota de la acera del parque
  const sA = 0.0, sE = Math.min(4.6, Ltot), sP = Math.min(8.0, Ltot), sF = Math.min(11.5, Ltot);
  // entrada retranqueada: jamba ocre, carpintería gris oscuro y vidrio
  alongFront(pts, outs, gF, sA, sE, (em, x0, x1) => {
    const m = em.m, w = x1 - x0, xc = (x0 + x1) / 2;
    box(ms, 'grisOsc', m, xc, 1.6, -0.55, w, 3.2, 1.1);                    // fondo del retranqueo
    box(ms, 'vidrio', m, xc, 1.5, 0.02, w - 0.5, 2.9, 0.06);
    for (let k = 0; k <= Math.round(w / 1.1); k++) box(ms, 'grisOsc', m, x0 + 0.25 + k * (w - 0.5) / Math.round(w / 1.1), 1.5, 0.06, 0.08, 2.95, 0.1);
    box(ms, 'grisOsc', m, xc, 2.4, 0.06, w - 0.5, 0.08, 0.1);
    box(ms, 'grisOsc', m, xc, 3.0, 0.06, w - 0.4, 0.12, 0.12);
  });
  alongFront(pts, outs, gF, sA, sA + 0.55, (em, x0, x1) => box(ms, 'ocreLuces', em.m, (x0 + x1) / 2, 1.65, 0.12, 0.55, 3.3, 0.3));
  alongFront(pts, outs, gF, sE - 0.35, sE, (em, x0, x1) => box(ms, 'cal', em.m, (x0 + x1) / 2, 1.65, 0.08, 0.35, 3.3, 0.2));
  // gran paño gris oscuro (portón del montaje)
  alongFront(pts, outs, gF, sE + 0.2, sP, (em, x0, x1) => {
    box(ms, 'grisOsc', em.m, (x0 + x1) / 2, 1.6, 0.04, x1 - x0, 3.2, 0.08);
    for (let k = 1; k < 4; k++) box(ms, 'chapa', em.m, (x0 + x1) / 2, k * 0.8, 0.09, x1 - x0 - 0.1, 0.03, 0.02);
  });
  // marquesina-friso blanca con el rótulo
  extraMats.rotuloLuces = new THREE.MeshStandardMaterial({ roughness: 0.6, map: signTex(1024, 128, (g, w, h) => {
    g.fillStyle = '#f7f7f4'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#151515'; g.textBaseline = 'middle';
    g.font = '600 50px Helvetica, Arial, sans-serif'; g.fillText('Manuel Casado Moreno', 18, h / 2 + 3, 470);
    g.fillRect(500, 18, 5, h - 36);
    g.font = 'bold 78px Helvetica, Arial, sans-serif'; g.fillText('Casa de las Luces', 528, h / 2 + 4, 482);
  }) });
  alongFront(pts, outs, gF, sA, sF, (em, x0, x1) => {
    const m = em.m, xc = (x0 + x1) / 2, w = x1 - x0;
    box(ms, 'cal', m, xc, 3.75, 0.4, w, 0.95, 0.8);                         // friso volado
    box(ms, 'grisOsc', m, xc, 3.25, 0.4, w, 0.04, 0.78);
    // lamas grises verticales sobre el friso y paño marrón-anaranjado de remate
    box(ms, 'vidrio', m, xc, 4.95, 0.02, w, 1.4, 0.04);
    for (let k = 0; k < Math.round(w / 0.22); k++) box(ms, 'lama', m, x0 + 0.11 + k * w / Math.round(w / 0.22), 4.95, 0.09, 0.07, 1.4, 0.14);
    box(ms, 'panoLuces', m, xc, 6.05, 0.05, w, 0.8, 0.1);
  });
  // rótulo (en el tramo más largo del friso)
  {
    let bestSeg = null;
    alongFront(pts, outs, gF, sA, sF, (em, x0, x1) => { if (!bestSeg || x1 - x0 > bestSeg.x1 - bestSeg.x0) bestSeg = { em, x0, x1 }; });
    const { em, x0, x1 } = bestSeg, wl = Math.min(x1 - x0 - 0.3, 6.6);
    ms.geo('rotuloLuces', new THREE.PlaneGeometry(wl, wl * 128 / 1024), mul(em.m, tr((x0 + x1) / 2, 3.75, 0.81)));
  }
  // cuerpo norte (0849702): bloque blanco ciego hacia el parque (foto 01575) y fachada de dos plantas a la
  // Plaza de la Estrella, junto a la iglesia (fotos de la iglesia). LiDAR: 8 m al oeste, 5 m al este.
  const ids = [b.id];
  const nb = findBuilding(town, ...W(6, -9), null, 1.5);
  if (nb && nb !== b) {
    const nr = cleanRing(mainPart(nb).p, 0.15);
    for (const [ua, ub, hh] of [[-99, 15, 8.0], [15, 99, 5.0]]) {
      let poly = nr.slice();
      const [xa, za] = W(ua, 0), [xb, zb] = W(ub, 0);
      poly = clipHalf(poly, -e1[0], -e1[1], e1[0] * xa + e1[1] * za);
      poly = clipHalf(poly, e1[0], e1[1], -(e1[0] * xb + e1[1] * zb));
      if (poly.length >= 3 && Math.abs(areaOf(poly)) > 1.5) flatBlock(ms, poly, gh, hh, { rel: true, parapet: 0.5, plinth: 'gris' });
    }
    // fachada a la plaza: arista de la huella más orientada a −v (hacia la iglesia y C/ Iglesia)
    let fe = null;
    for (let i = 0; i < nr.length; i++) { const n = outN(nr, i), a = nr[i], c = nr[(i + 1) % nr.length], l = len2(sub(c, a)), dd = -(n[0] * e2[0] + n[1] * e2[1]); if (dd > 0.8 && F.uv(...a)[0] - Ou < 15 && (!fe || l > fe.l)) fe = { a, c, n, l }; }
    if (fe) {
      const em = edgeM(fe.a, fe.c, fe.n, 0), gy = x => gh(em.A[0] + (em.C[0] - em.A[0]) * x / em.L, em.A[1] + (em.C[1] - em.A[1]) * x / em.L);
      let gm = 0; for (const q of nr) gm += gh(...q); gm /= nr.length;
      const L = em.L, g0 = Math.min(gy(0.5), gy(L - 0.5)), m = mul(tr(0, g0, 0), em.m), top = gm + 8.0 - g0;
      box(ms, 'albero', m, L / 2, top - 0.55, 0.08, L, 0.22, 0.16);                 // cornisa albero
      box(ms, 'albero', m, L / 2, top - 0.3, 0.16, L + 0.1, 0.12, 0.32);
      eaveTiles(ms, 'teja', [em.A[0], em.A[1]], [em.C[0], em.C[1]], fe.n, g0 + top - 0.05, 0.35);
      box(ms, 'albero', m, L / 2, 0.3, 0.03, L, 0.7, 0.06);                          // zócalo
      const n = Math.max(2, Math.floor(L / 3.3));
      for (let j = 0; j < n; j++) {
        const x = (j + 0.5) * L / n;
        windowAt(ms, m, x, 4.0, j === 1 ? 1.4 : 1.0, 1.5, { frame: 'cal' });
        box(ms, 'persianaV', m, x, 5.2, 0.07, j === 1 ? 1.4 : 1.0, 0.5, 0.05);       // persiana enrollada
        if (j % 2 === 0) { box(ms, 'madera', m, x, 1.25, 0.03, 1.2, 2.5, 0.08); box(ms, 'cal', m, x, 2.6, 0.06, 1.5, 0.18, 0.12); }
        else windowAt(ms, m, x, 1.1, 1.0, 1.4, { bars: true });
      }
      wallLantern(ms, m, L * 0.5 / n + L / n * 0.5, 3.0);
    }
    ids.push(nb.id);
  }
  // resto de la fachada: franja de ventanales con lamas grises
  if (Ltot > sP + 1) alongFront(pts, outs, gF, sP + 0.8, Ltot - 0.8, (em, x0, x1) => {
    const m = em.m, xc = (x0 + x1) / 2, w = x1 - x0;
    box(ms, 'vidrio', m, xc, 2.55, 0.02, w, 1.3, 0.05);
    for (let k = 0; k < 7; k++) box(ms, 'lama', m, xc, 2.0 + k * 0.19, 0.1, w, 0.04, 0.16);
    box(ms, 'grisOsc', m, xc, 1.85, 0.08, w + 0.1, 0.06, 0.16);
  });
  return ids;
}

// ───────────────────────── 10. OMBÚ ─────────────────────────
// Phytolacca dioica: tronco muy grueso que se abre en raíces tabulares, pocas ramas maestras gruesas
// y copa ancha y densa de hojas grandes (copa de ~13 m y ~9 m de alto en ortofoto/LiDAR).
function buildOmbu(ms, x, y, z) {
  const R = mulberry(9157);
  const om = tr(x, y, z);
  // tronco: lathe irregular, ensanchado en la base
  const prof = [[0.0, -0.3], [1.55, -0.3], [1.45, 0.12], [1.12, 0.45], [0.95, 0.9], [0.86, 1.5], [0.88, 2.1], [0.95, 2.6], [0.6, 3.0], [0, 3.05]];
  const tg = lathe(prof, 18), p = tg.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i), a = Math.atan2(Z, X);
    const k = 1 + 0.12 * Math.sin(a * 3 + 0.7) + 0.08 * Math.sin(a * 5 + Y * 1.3) + 0.25 * Math.max(0, 0.8 - Y) * Math.max(0, Math.cos(a * 4 + 0.4));
    p.setXYZ(i, X * k, Y, Z * k);
  }
  tg.computeVertexNormals();
  ms.geo('corteza', tg, om);
  // raíces tabulares: aletas que bajan del tronco al suelo
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * Math.PI * 2 + R() * 0.4, len = 1.6 + R() * 1.4, hh = 0.9 + R() * 0.7;
    const s = new THREE.Shape(); s.moveTo(0, 1.0 + hh * 0.6); s.quadraticCurveTo(0.6, 0.45, len, 0.0); s.lineTo(len, -0.25); s.lineTo(0, -0.25); s.lineTo(0, 1.0 + hh * 0.6);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.32, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 6 });
    g.translate(0.6, 0, -0.16);
    ms.geo('corteza', g, mul(om, rotY(a)));
  }
  // ramas maestras
  const tips = [];
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2 + R() * 0.5, tilt = 0.75 + R() * 0.35, L = 3.4 + R() * 1.6;
    const A = [Math.cos(a) * 0.4, 2.4 + R() * 0.4, Math.sin(a) * 0.4];
    const B = [A[0] + Math.cos(a) * Math.sin(tilt) * L, A[1] + Math.cos(tilt) * L, A[2] + Math.sin(a) * Math.sin(tilt) * L];
    const d = new THREE.Vector3(B[0] - A[0], B[1] - A[1], B[2] - A[2]), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    const g = new THREE.CylinderGeometry(0.22, 0.48, d.length(), 9, 1, true); g.translate(0, d.length() / 2, 0);
    ms.geo('corteza', g, mul(om, tr(...A), new THREE.Matrix4().makeRotationFromQuaternion(q)));
    tips.push(B);
    // rama secundaria
    const a2 = a + (R() - 0.5) * 1.6, L2 = 1.8 + R();
    const C = [B[0] + Math.cos(a2) * L2 * 0.8, B[1] + L2 * 0.6, B[2] + Math.sin(a2) * L2 * 0.8];
    const d2 = new THREE.Vector3(C[0] - B[0], C[1] - B[1], C[2] - B[2]), q2 = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d2.clone().normalize());
    const g2 = new THREE.CylinderGeometry(0.1, 0.22, d2.length(), 7, 1, true); g2.translate(0, d2.length() / 2, 0);
    ms.geo('corteza', g2, mul(om, tr(...B), new THREE.Matrix4().makeRotationFromQuaternion(q2)));
    tips.push(C);
  }
  // copa: masas de follaje (núcleo opaco oscuro) + ramilletes de hojas con alpha-test
  const masses = [[0, 7.0, 0, 4.4], ...tips.map(t => [t[0] * 0.95, t[1] + 0.9, t[2] * 0.95, 2.4 + R() * 0.7])];
  for (let i = 0; i < 6; i++) { const a = R() * Math.PI * 2, rr = 3.5 + R() * 1.8; masses.push([Math.cos(a) * rr, 5.0 + R() * 1.2, Math.sin(a) * rr, 2.0 + R() * 0.6]); }
  const dark = new THREE.Color(0x3b6a2c), light = new THREE.Color(0x8cbf52), tmp = new THREE.Color();
  for (const [bx, by, bz, br] of masses) {
    const g = new THREE.IcosahedronGeometry(br * 0.86, 2), P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const X = P.getX(i), Y = P.getY(i), Z = P.getZ(i), h = Math.sin(X * 3.1 + Y * 7.7 + Z * 5.3 + bx) * 43758.5, k = 0.88 + (h - Math.floor(h)) * 0.2;
      P.setXYZ(i, X * k, Y * k * 0.78, Z * k);
    }
    g.computeVertexNormals();
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.04, 0.5);
    const kc = THREE.MathUtils.clamp((by - 4) / 5, 0, 1);
    ms.geo('hojas', g, mul(om, tr(bx, by, bz)), tmp.copy(dark).lerp(light, kc * 0.35).toArray());
    // ramilletes
    const n = Math.round(br * br * 9);
    for (let i = 0; i < n; i++) {
      const d = new THREE.Vector3(R() * 2 - 1, R() * 1.7 - 0.6, R() * 2 - 1).normalize();
      const c = new THREE.Vector3(bx + d.x * br * (0.84 + R() * 0.25), by + d.y * br * 0.78 * (0.84 + R() * 0.25), bz + d.z * br * (0.84 + R() * 0.25));
      const t1 = new THREE.Vector3().crossVectors(Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), d).normalize(), t2 = new THREE.Vector3().crossVectors(d, t1);
      const a = R() * Math.PI * 2, e1 = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a)), e2 = t1.clone().multiplyScalar(-Math.sin(a)).addScaledVector(t2, Math.cos(a)).addScaledVector(d, (R() - 0.5) * 1.2).normalize();
      const hs = 0.55 + R() * 0.35, col = tmp.copy(dark).lerp(light, THREE.MathUtils.clamp(0.25 + d.y * 0.45 + (R() - 0.5) * 0.3 + kc * 0.2, 0, 1)).toArray();
      const Q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [x + c.x + (e1.x * sx + e2.x * sy) * hs, y + c.y + (e1.y * sx + e2.y * sy) * hs, z + c.z + (e1.z * sx + e2.z * sy) * hs]);
      ms.quad('hojas', Q[0], Q[1], Q[2], Q[3], [[0.26, 0.02], [0.98, 0.02], [0.98, 0.98], [0.26, 0.98]], [d.x, d.y, d.z], col, [d.x, d.y, d.z]);
    }
  }
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
// hojas grandes, lanceoladas y lustrosas; la franja izquierda es opaca para el núcleo de la copa
function ombuLeafTex() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.clearRect(0, 0, S, S); g.fillStyle = '#fff'; g.fillRect(0, 0, S * 0.2, S);
  const R = mulberry(31);
  for (let i = 0; i < 26; i++) {
    const x = S * (0.36 + R() * 0.56), y = S * (0.1 + R() * 0.8), l = 46 + R() * 34, w = l * (0.42 + R() * 0.12), v = 175 + R() * 80 | 0;
    g.save(); g.translate(x, y); g.rotate(R() * Math.PI * 2);
    const gr = g.createLinearGradient(0, -w / 2, 0, w / 2); gr.addColorStop(0, `rgb(${v - 25},${v},${v - 40})`); gr.addColorStop(1, `rgb(${v - 70},${v - 40},${v - 85})`);
    g.fillStyle = gr; g.beginPath(); g.ellipse(0, 0, l / 2, w / 2, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,230,.35)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-l / 2, 0); g.lineTo(l / 2, 0); g.stroke(); g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
// los árboles genéricos (props) que caen dentro de la copa del ombú se ocultan en el primer fotograma
function hideTreesUnder(group, x, z, r) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
  const probe = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  probe.frustumCulled = false; probe.name = 'landmark-ombu-limpieza';
  let done = false; const M = new THREE.Matrix4(), P = new THREE.Vector3(), Z = new THREE.Matrix4().makeScale(0, 0, 0);
  probe.onBeforeRender = (renderer, scene) => {
    if (done) return; done = true;
    scene.traverse(o => {
      if (!o.isInstancedMesh || !/^trees-/.test(o.name)) return;
      let ch = false;
      for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); P.setFromMatrixPosition(M).applyMatrix4(o.matrixWorld); if (Math.hypot(P.x - x, P.z - z) < r) { o.setMatrixAt(i, Z); ch = true; } }
      if (ch) o.instanceMatrix.needsUpdate = true;
    });
  };
  group.add(probe);
}

// parte una malla (sin instancias) en trozos por celdas de C m según el centroide de cada triángulo
function splitByCell(mesh, C) {
  const g = mesh.geometry, P = g.attributes.position; if (!P || P.count < 3000) return null;
  g.computeBoundingSphere(); if (g.boundingSphere.radius < C) return null;
  const idx = g.index ? g.index.array : null, nt = (idx ? idx.length : P.count) / 3, vi = k => idx ? idx[k] : k;
  const cells = new Map();
  for (let t = 0; t < nt; t++) {
    const a = vi(t * 3), b = vi(t * 3 + 1), c = vi(t * 3 + 2);
    const key = Math.floor((P.getX(a) + P.getX(b) + P.getX(c)) / 3 / C) + ',' + Math.floor((P.getZ(a) + P.getZ(b) + P.getZ(c)) / 3 / C);
    let L = cells.get(key); if (!L) cells.set(key, L = []); L.push(a, b, c);
  }
  if (cells.size < 2) return null;
  const out = [];
  for (const L of cells.values()) {
    const map = new Map(), order = [];
    const ix = L.map(v => { let n = map.get(v); if (n === undefined) { n = order.length; map.set(v, n); order.push(v); } return n; });
    const ng = new THREE.BufferGeometry();
    for (const [name, at] of Object.entries(g.attributes)) {
      const isz = at.itemSize, arr = new at.array.constructor(order.length * isz);
      order.forEach((v, j) => { for (let k = 0; k < isz; k++) arr[j * isz + k] = at.array[v * isz + k]; });
      ng.setAttribute(name, new THREE.BufferAttribute(arr, isz, at.normalized));
    }
    ng.setIndex(ix); ng.computeBoundingSphere();
    const m = new THREE.Mesh(ng, mesh.material); m.name = mesh.name; m.castShadow = mesh.castShadow; m.receiveShadow = mesh.receiveShadow;
    m.position.copy(mesh.position); m.quaternion.copy(mesh.quaternion); m.scale.copy(mesh.scale);
    out.push(m);
  }
  return out;
}

// hitos de las afueras: malla lejana (siempre), grupos de detalle con visibilidad por distancia,
// tendidos eléctricos (LineSegments) y árboles genéricos que se sustituyen (cipreses del cementerio)
function addAfueras(group, afu, mats) {
  Object.assign(mats, afu.mats);
  const fg = afu.far.build(mats); fg.name = 'landmarks-afueras'; group.add(fg);
  // la malla lejana abarca todo el término (radio de 2 km): partida en celdas para que la cámara y la sombra
  // descarten lo que no ven (antes se dibujaba entera dos veces por fotograma)
  for (const m of [...fg.children]) if (m.isMesh && !m.isInstancedMesh) { const parts = splitByCell(m, 400); if (parts) { m.removeFromParent(); m.geometry.dispose(); for (const q of parts) fg.add(q); } }
  const lod = [];
  for (const n of afu.nears) {
    const g = n.ms.build(mats); g.name = 'landmarks-afueras-detalle'; g.visible = false;
    for (const m of g.children) m.castShadow = !!n.ms.cast;
    group.add(g); lod.push([g, n.x, n.z, n.r * n.r]);
  }
  if (afu.lines.length) {
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(afu.lines, 3)); lg.computeBoundingSphere();
    const ls = new THREE.LineSegments(lg, cableMaterial(0x2e3032)); ls.name = 'landmarks-cables'; group.add(ls);
  }
  const hide = afu.hide;
  let hidden = !hide.length;
  group.userData.updateLOD = (scene, camera) => {
    for (const [o, x, z, r2] of lod) { const dx = camera.position.x - x, dz = camera.position.z - z; o.visible = dx * dx + dz * dz < r2; }
    if (hidden) return; hidden = true;
    const M = new THREE.Matrix4(), P = new THREE.Vector3(), Z = new THREE.Matrix4().makeScale(0, 0, 0);
    scene.traverse(o => {
      if (!o.isInstancedMesh || !/^trees-/.test(o.name)) return;
      let ch = false;
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, M); P.setFromMatrixPosition(M).applyMatrix4(o.matrixWorld);
        for (const [x, z, r] of hide) if (Math.abs(P.x - x) < r && Math.abs(P.z - z) < r) { o.setMatrixAt(i, Z); ch = true; break; }
      }
      if (ch) o.instanceMatrix.needsUpdate = true;
    });
  };
}

// ───────────────────────── API ─────────────────────────
export function buildLandmarks(town, groundHeight, surfaceHeight = groundHeight) {
  const gh = typeof groundHeight === 'function' ? groundHeight : () => 0;
  FLOOD.length = 0;
  const ms = new Mesher();
  const used = new Set();
  const safe = (name, fn) => { try { const id = fn(); for (const i of [].concat(id || [])) used.add(i); } catch (e) { console.warn('landmarks:', name, e); } };
  safe('iglesia', () => buildChurch(ms, town, gh));
  const clock = new THREE.Group();
  safe('ayuntamiento', () => buildTownHall(ms, town, gh, clock));
  const plazaSegs = [];
  safe('plaza de Andalucía', () => buildPlazaAndalucia(ms, town, gh, used, plazaSegs));
  safe('hacienda Ulloa', () => buildHaciendaUlloa(ms, town, gh));
  safe('cruz de Colón', () => buildCruzColon(ms, town, gh));
  let ombu = null;
  safe('parque de las Moreras', () => { ombu = buildMoreras(ms, town, gh); });
  safe('torre de San Rafael', () => buildSanRafael(ms, town, gh));
  safe('hacienda de Santa María', () => buildSantaMaria(ms, town, gh));
  safe('Casa de las Luces y teatro', () => buildCasaLuces(ms, town, gh));
  // lugares reconocibles fuera del centro (módulo aparte; comparte utilidades y materiales)
  let afu = null;
  const H = { Mesher, box, boxGeo, tr, rotX, rotY, rotZ, mul, lathe, ringGeo, pyramidGeo, beam, flatBlock, frameOf, outN, cleanRing, surfaceHeight };
  safe('afueras', () => { afu = buildAfueras(town, gh, H); return afu.ids; });
  LANDMARK_IDS.clear(); for (const id of used) LANDMARK_IDS.add(id);

  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, ...o });
  const stucco = stuccoTex(), tejaT = tejaTex(), brickT = brickTex();
  const bumpOf = t => { const b = t.clone(); b.colorSpace = THREE.NoColorSpace; b.needsUpdate = true; return b; };
  const stuccoB = bumpOf(stucco), tejaB = bumpOf(tejaT), brickB = bumpOf(brickT), stoneB = bumpOf(stoneTex());
  const mats = {
    cal: std(COL.cal, { map: stucco, bumpMap: stuccoB, bumpScale: 1.2 }),
    albero: std(COL.albero, { roughness: 0.8, bumpMap: stuccoB, bumpScale: 0.8 }),
    almagra: std(COL.almagra, { bumpMap: stuccoB, bumpScale: 0.8 }),
    teja: std(0xffffff, { map: tejaT, bumpMap: tejaB, bumpScale: 3, roughness: 0.92, side: THREE.DoubleSide }),
    tejaSR: std(0xf3dca6, { map: tejaT, bumpMap: tejaB, bumpScale: 3, roughness: 0.9, side: THREE.DoubleSide }),
    ocre: std(0xcdbe9c, { map: stucco, bumpMap: stoneB, bumpScale: 1.5, roughness: 0.92 }),
    ladrilloR: std(0xffffff, { map: brickT, bumpMap: brickB, bumpScale: 2, color: 0xd08a6c }),
    vidriadoA: std(0x1f5aa0, { roughness: 0.25, metalness: 0.05 }),
    vidriadoV: std(0x2f7d4a, { roughness: 0.25, metalness: 0.05 }),
    ceramicaB: std(0xeae6da, { roughness: 0.3 }),
    portonN: std(0x151516, { roughness: 0.6, metalness: 0.2 }),
    grisOsc: std(0x3a3d41, { roughness: 0.5, metalness: 0.3 }),
    chapa: std(0x8d9196, { roughness: 0.45, metalness: 0.5 }),
    lama: std(0x8c9298, { roughness: 0.45, metalness: 0.35 }),
    ocreLuces: std(0xd8a531, { roughness: 0.6 }),
    panoLuces: std(0xb56d3e, { roughness: 0.8 }),
    albardilla: std(0xd8d4ca, { roughness: 0.9 }),
    farol: std(0xf4ecd0, { roughness: 0.15, emissive: 0x2a2416, transparent: true, opacity: 0.85 }),
    tierra: std(0x6b5238, { roughness: 1 }),
    persianaV: std(0x3e4a3a, { roughness: 0.7 }),
    hojas: std(0xffffff, { vertexColors: true, map: ombuLeafTex(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.6 }),
    azulejo: std(0xffffff, { map: checkerTex('#2f4e8c', '#f2f0ea', 2, 0.34), roughness: 0.3, metalness: 0.05 }),
    azulejoK: std(0xffffff, { map: stripeTex(), roughness: 0.3, side: THREE.DoubleSide }),
    azulejoP: std(0xffffff, { map: checkerTex('#2f4e8c', '#e9e3d0', 4, 0.6), roughness: 0.35 }),
    ladrillo: std(0xffffff, { map: brickT, bumpMap: brickB, bumpScale: 2 }),
    ladrilloK: std(0xffffff, { map: brickTex() }),
    azotea: std(0xb9b4aa, { roughness: 0.95 }),
    vidrio: std(0x1d2024, { roughness: 0.35, metalness: 0.2 }),
    madera: std(COL.madera, { roughness: 0.75 }),
    hierro: std(COL.hierro, { roughness: 0.5, metalness: 0.6 }),
    bronce: std(COL.bronce, { roughness: 0.4, metalness: 0.8 }),
    persiana: std(0x6d6f70, { roughness: 0.55, metalness: 0.5 }),
    granito: std(COL.granito, { roughness: 0.6 }),
    piedra: std(0xe6e1d6, { roughness: 0.7 }),
    piedraF: std(0xc9bba0, { roughness: 0.75, map: stucco }),
    agua: std(0x5f8798, { roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
    chorro: std(0xdfeef5, { roughness: 0.1, transparent: true, opacity: 0.45, depthWrite: false }),
    gris: std(0xb8b3a8, { roughness: 0.95 }),
    pizarra: std(0x8a8a86, { roughness: 0.7 }),
    ceramica: std(0x3f8a5a, { roughness: 0.35, vertexColors: false }),
    seto: std(0xffffff, { map: hedgeTexture(), roughness: 1 }),
    cesped: std(0x4c8a3c, { roughness: 1 }),
    fundicion: std(0x2c2f2e, { roughness: 0.55, metalness: 0.35, side: THREE.DoubleSide }),
    corteza: std(0x7b6d5c, { roughness: 1, flatShading: true }),
    copa: std(0x4e6e2c, { roughness: 0.95, flatShading: true }),
    pintura: std(0xffffff, { vertexColors: true, roughness: 0.5 }),
    tela: std(0xffffff, { vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }),
  };
  Object.assign(mats, extraMats);
  // noche: faroles encendidos y focos en la iglesia y el Ayuntamiento (materiales compartidos, sin copias)
  registerNightMaterial(mats.farol, 1, 24);          // de día, el brillo de siempre; de noche, luz cálida
  for (const k of ['cal', 'albero', 'almagra', 'ocre', 'ladrilloR', 'ladrillo', 'piedra', 'piedraF', 'azulejo', 'granito']) { floodPatch(mats[k]); registerNightMaterial(mats[k], 0, 0.45); }
  const group = ms.build(mats);
  group.name = 'landmarks';
  if (clock.name) {
    const hand = (w,h,d) => new THREE.Mesh(new THREE.BoxGeometry(w,h,.016).translate(0,h/2-.04,d), mats.hierro);
    const short = hand(.052,.34,0), long = hand(.032,.475,.02);
    clock.add(short, long); group.add(clock);
    group.userData.setHour = hour => {
      short.rotation.z = -hour * Math.PI / 6;
      long.rotation.z = -hour * Math.PI * 2;
    };
  }
  if (ombu) hideTreesUnder(group, ombu[0], ombu[1], 6.2);
  if (afu) addAfueras(group, afu, mats);
  // segmentos de colisión de las huellas sustituidas (por si se filtran de buildBuildings)
  const segs = [];
  for (const b of town.buildings) {
    if (!LANDMARK_IDS.has(b.id) || afu?.noSeg?.has(b.id)) continue;
    for (const pa of b.parts) {
      if (!(pa.f > 0) || pa.p.length < 3) continue;
      for (let i = 0; i < pa.p.length; i++) { const a = pa.p[i], c = pa.p[(i + 1) % pa.p.length]; segs.push([a[0], a[1], c[0], c[1]]); }
    }
  }
  segs.push(...plazaSegs);                  // murete y zancas de la plaza de Andalucía
  if (afu?.segs) segs.push(...afu.segs);   // muros y volúmenes propios de los hitos de las afueras
  group.userData.segs = segs;
  return group;
}
