import * as THREE from 'three';
import { parkSurfaces } from './park-surfaces.js';
import { cotaPadel } from './padel.js';
import { LOD } from './lod.js';
import { freeAfterUpload } from './stream.js';
const DATA = new URLSearchParams(location.search).get('d') || 'data';   // carpeta de datos (?d=data_full para el pueblo completo)

import { loadGround } from './ground-mat.js';
import { parseWalk, buildWalk } from './ground-walk.js';

// Una celda de 2 m guarda el centro y el semieje del paso más próximo.
// Las franjas se resuelven en metros en el shader, incluso en los bordes de tesela.
function crossingMap(tile, size, crossings) {
  const n = Math.ceil(size / 2), step = size / n;
  let pixels, best;
  for (const {px,pz,dx,dz,half} of crossings) {
    const x = px-tile.x0, z = pz-tile.zN, r = half+7;
    if (x < -r || x > size+r || z < -r || z > size+r) continue;
    if (!pixels) {
      pixels = new Float32Array(n*n*4);
      best = new Float32Array(n*n).fill(Infinity);
    }
    for (let j=Math.max(0, Math.floor((z-r)/step)); j<n && j*step<=z+r; j++)
      for (let i=Math.max(0, Math.floor((x-r)/step)); i<n && i*step<=x+r; i++) {
        const a = (i+.5)*step-x, b = (j+.5)*step-z;
        const u = Math.abs(a*dx+b*dz), v = Math.max(0, Math.abs(b*dx-a*dz)-half);
        const k = j*n+i, dist = u*u+v*v;
        if (dist > 49 || dist >= best[k]) continue;
        best[k] = dist;
        pixels.set([x,z,dx*half,dz*half],4*k);
      }
  }
  if (!pixels) return null;
  const tex = new THREE.DataTexture(pixels,n,n,THREE.RGBAFormat,THREE.FloatType);
  tex.needsUpdate = true;
  return tex;
}
import { streetSpecs, streetsReady } from './props-street.js';
import { terrainCuller } from './terrain-cull.js';

// Terreno real: MDT05 del IGN remuestreado a malla de 4 m. De lejos, ortofoto PNOA; de cerca, suelo «modelado»:
// materiales procedurales por clase (calzada, adoquín, acera, losas, albero, césped, tierra…) con relieve,
// marcas viales nítidas, tinte de baja frecuencia con el color real y aceras elevadas con bordillo
// (tools/ground_classes.py, src/ground-mat.js, src/ground-walk.js).

// Alturas: heights.u16 (cabecera <offset, escala> en float32 + uint16, la mitad que el float32 de
// heights.bin, error < 1 mm) y, si no existe, heights.bin. Se guardan tal cual en memoria.
async function loadHeights(n) {
  try {
    const r = await fetch(DATA + '/heights.u16');
    if (r.ok) { const buf = await r.arrayBuffer(); const hd = new Float32Array(buf, 0, 2); if ((buf.byteLength - 8) / 2 === n * n) return { h: new Uint16Array(buf, 8), off: hd[0], sc: hd[1] }; }
  } catch { /* formato antiguo */ }
  return { h: new Float32Array(await (await fetch(DATA + '/heights.bin')).arrayBuffer()), off: 0, sc: 1 };
}

// Malla de una tesela: rejilla (seg+1)² con normales analíticas (diferencias centrales del MDT, sin
// costuras entre teselas) y faldón de 3 m en el borde para tapar las grietas entre niveles de detalle.
// Las UV son las de PlaneGeometry (u hacia el este, v = 1 en el borde norte).
// cob(x, z, out): giro del adoquín por vértice (atributo aCob; ver ground-mat.js), opcional.
function* tileGeometry(x0, zN, S, seg, height, e, out, cob = null) {
  const n = seg + 1, d = S / seg, nb = 4 * seg, nv = n * n + nb;
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const cb = cob ? new Float32Array(nv * 2) : null, cv = [0, 0];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i, x = x0 + i * d, z = zN + j * d;
      pos[k * 3] = x; pos[k * 3 + 1] = height(x, z); pos[k * 3 + 2] = z;
      const gx = (height(x + e, z) - height(x - e, z)) / (2 * e), gz = (height(x, z + e) - height(x, z - e)) / (2 * e), l = Math.hypot(gx, 1, gz);
      nor[k * 3] = -gx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -gz / l;
      uv[k * 2] = i / seg; uv[k * 2 + 1] = 1 - j / seg;
      if (cb && cob(x, z, cv)) { cb[k * 2] = cv[0]; cb[k * 2 + 1] = cv[1]; }
    }
    if (j % 25 === 24) yield;
  }
  // contorno: norte (i ↑), este (j ↑), sur (i ↓), oeste (j ↓)
  const ring = [];
  for (let i = 0; i < seg; i++) ring.push(i);
  for (let j = 0; j < seg; j++) ring.push(j * n + seg);
  for (let i = seg; i > 0; i--) ring.push(seg * n + i);
  for (let j = seg; j > 0; j--) ring.push(j * n);
  ring.forEach((k, r) => {
    const o = n * n + r;
    pos[o * 3] = pos[k * 3]; pos[o * 3 + 1] = pos[k * 3 + 1] - 3; pos[o * 3 + 2] = pos[k * 3 + 2];
    nor.copyWithin(o * 3, k * 3, k * 3 + 3); uv[o * 2] = uv[k * 2]; uv[o * 2 + 1] = uv[k * 2 + 1];
    if (cb) { cb[o * 2] = cb[k * 2]; cb[o * 2 + 1] = cb[k * 2 + 1]; }
  });
  const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(seg * seg * 6 + nb * 12);
  let q = 0;
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const a = j * n + i, b = a + 1, c = a + n, dd = c + 1;
    idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = dd;
  }
  for (let r = 0; r < nb; r++) {           // faldón por las dos caras
    const p = ring[r], pn = ring[(r + 1) % nb], s0 = n * n + r, s1 = n * n + (r + 1) % nb;
    idx[q++] = p; idx[q++] = pn; idx[q++] = s1; idx[q++] = p; idx[q++] = s1; idx[q++] = s0;
    idx[q++] = p; idx[q++] = s1; idx[q++] = pn; idx[q++] = p; idx[q++] = s0; idx[q++] = s1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (cb) g.setAttribute('aCob', new THREE.BufferAttribute(cb, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  out.g = g;
}
const runGen = it => { while (!it.next().done); };

// ── Terrazas: plataformas planas que el MDT de 4 m no recoge (andenes sobre murete). Dentro del polígono
// terrain.height() da la cota `y` (o la de los peldaños); fuera, el MDT, salvo donde el terreno queda más
// alto que la plataforma: ahí baja en rampa suave hasta ella en CUT m. El borde hacia la calle es vertical
// (salto sin transición). La malla del MDT se hunde bajo el polígono y una «tapa» plana con faldón dibuja la
// plataforma; los muretes, peldaños y su colisión los pone quien la construye (src/landmarks.js).
// steps: accesos sobre la arista e (de p[e] a p[e+1]) entre s0 y s1 m; los peldaños (n, huella D, que
// loadTerrain calcula con la cota de la calle: tabica ≤ 18 cm) entran hacia dentro de la plataforma.
// Coordenadas: borde del enlosado de la ortofoto (las aristas OSM van por el eje de C/ Iglesia y Cortinales).
export const TERRACES = [
  { name: 'Plaza de Andalucía', y: 35.2,
    p: [[10.73, 16.06], [13.17, 15.42], [33.41, 10.11], [38.69, 27.41], [24.6, 33.49], [16.41, 36.55]],
    // esquina del quiosco hacia Cortinales (Street View, sv/hitos/p_2): acera en rampa con bordillo amarillo, sin murete
    steps: [{ e: 3, s0: 11.5, s1: 14.9 }, { e: 5, s0: -1.2, s1: 9.4, ramp: 2.6 }, { e: 5, s0: 9.45, s1: 11.85 }] },
];
const STEP_D = 0.34, CUT = 3, RAMP_K = 0.15;     // RAMP_K: bordillo al pie de una rampa (st.ramp = fondo en m)
function prepTerrace(T, raw) {
  const p = T.p, m = p.length;
  T.E = p.map((a, i) => {
    const b = p[(i + 1) % m], L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    return { a, b, L, u, n: [0, 0] };
  });
  // normal hacia dentro (por el signo del área)
  let A2 = 0; for (let i = 0; i < m; i++) { const a = p[i], b = p[(i + 1) % m]; A2 += a[0] * b[1] - b[0] * a[1]; }
  const sg = A2 > 0 ? 1 : -1;          // x este, z sur: área positiva → giro horario visto desde arriba
  for (const e of T.E) e.n = [-e.u[1] * sg, e.u[0] * sg];
  for (const st of T.steps || []) {
    const e = T.E[st.e], sm = (st.s0 + st.s1) / 2, ft = s => raw(e.a[0] + e.u[0] * s - e.n[0] * 0.4, e.a[1] + e.u[1] * s - e.n[1] * 0.4);
    st.foot = ft(sm);
    if (st.ramp) { st.f0 = ft(Math.max(0, st.s0)); st.f1 = ft(Math.min(e.L, st.s1)); st.n = 0; st.D = st.ramp; continue; }
    const rise = T.y - st.foot;
    st.n = rise > 0.2 ? Math.ceil(rise / 0.18) - 1 : 0; st.D = STEP_D;
  }
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  for (const q of p) { x0 = Math.min(x0, q[0]); z0 = Math.min(z0, q[1]); x1 = Math.max(x1, q[0]); z1 = Math.max(z1, q[1]); }
  T.bb = [x0 - CUT, z0 - CUT, x1 + CUT, z1 + CUT];
}
function inPoly(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}
// rampa: del pie (cota de la calle + bordillo, interpolada a lo largo de la arista) a la plataforma en st.D m
function rampY(T, st, s, d) {
  const e = T.E[st.e], t = Math.min(1, Math.max(0, (s - Math.max(0, st.s0)) / Math.max(0.1, Math.min(e.L, st.s1) - Math.max(0, st.s0))));
  const lo = Math.min(T.y, st.f0 + (st.f1 - st.f0) * t + RAMP_K);
  return lo + (T.y - lo) * Math.min(1, Math.max(0, d / st.D));
}
function rampAt(T, st, x, z) {
  const e = T.E[st.e], s = (x - e.a[0]) * e.u[0] + (z - e.a[1]) * e.u[1], d = (x - e.a[0]) * e.n[0] + (z - e.a[1]) * e.n[1];
  return s >= st.s0 && s <= st.s1 && d >= -0.01 && d < st.D ? rampY(T, st, s, d) : NaN;
}
// altura de la terraza en (x, z) o NaN si no afecta; r = altura del MDT en el punto
function terraceAt(T, x, z, r) {
  if (x < T.bb[0] || x > T.bb[2] || z < T.bb[1] || z > T.bb[3]) return NaN;
  if (inPoly(x, z, T.p)) {
    for (const st of T.steps) {
      if (st.ramp) { const v = rampAt(T, st, x, z); if (!Number.isNaN(v)) return v; continue; }
      if (!st.n) continue;
      const e = T.E[st.e], s = (x - e.a[0]) * e.u[0] + (z - e.a[1]) * e.u[1], d = (x - e.a[0]) * e.n[0] + (z - e.a[1]) * e.n[1];
      if (s >= st.s0 && s <= st.s1 && d >= 0 && d < st.n * st.D) return st.foot + (T.y - st.foot) * (Math.floor(d / st.D) + 1) / (st.n + 1);
    }
    return T.y;
  }
  if (r <= T.y) return NaN;
  let dm = CUT;
  for (const e of T.E) {
    const t = Math.max(0, Math.min(e.L, (x - e.a[0]) * e.u[0] + (z - e.a[1]) * e.u[1]));
    dm = Math.min(dm, Math.hypot(e.a[0] + e.u[0] * t - x, e.a[1] + e.u[1] * t - z));
  }
  return dm >= CUT ? NaN : T.y + (r - T.y) * dm / CUT;
}
// tapa de la plataforma recortada a la tesela [x0, x0+S] × [zN, zN+S]: polígono (con las muescas de los
// peldaños) triangulado a la cota y, más un faldón vertical de 1,6 m por todo el contorno
function terraceCap(T, x0, zN, S) {
  let ring = [];
  T.E.forEach((e, i) => {
    const sts = T.steps.filter(st => st.e === i && (st.n || st.ramp)).sort((a, b) => a.s0 - b.s0);
    // rampa que arranca en la esquina: la muesca empieza sobre el lado anterior, a st.D de esta arista
    const pv = T.E[(i - 1 + T.E.length) % T.E.length], c0 = sts[0]?.ramp && sts[0].s0 <= 0 ? sts[0] : null;
    if (c0) { const k = -(pv.u[0] * e.n[0] + pv.u[1] * e.n[1]) || 1, t = c0.D / Math.max(0.3, k); ring.push([e.a[0] - pv.u[0] * t, e.a[1] - pv.u[1] * t]); }
    else ring.push(e.a);
    for (const st of sts) {
      const D = st.ramp ? st.D : st.n * st.D, P = s => [e.a[0] + e.u[0] * s, e.a[1] + e.u[1] * s];
      const a = P(Math.max(0, st.s0)), b = P(Math.min(e.L, st.s1));
      if (st !== c0) ring.push(a);
      ring.push([a[0] + e.n[0] * D, a[1] + e.n[1] * D], [b[0] + e.n[0] * D, b[1] + e.n[1] * D], b);
    }
  });
  // recorte (Sutherland–Hodgman) contra los cuatro lados de la tesela
  const clip = (pts, f, v) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], ia = a[f] >= v[0] && a[f] <= v[1], ib = b[f] >= v[0] && b[f] <= v[1];
      if (ia) out.push(a);
      if (ia !== ib) { const lim = (ia ? b : a)[f] < v[0] ? v[0] : v[1], t = (lim - a[f]) / (b[f] - a[f]); const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; q[f] = lim; out.push(q); }
    }
    return out;
  };
  ring = clip(clip(ring, 0, [x0, x0 + S]), 1, [zN, zN + S]);
  if (ring.length < 3) return null;
  const tri = THREE.ShapeUtils.triangulateShape(ring.map(q => new THREE.Vector2(q[0], q[1])), []);
  const pos = [], nor = [], uv = [], idx = [];
  const V = (x, y, z, nx, ny, nz) => { pos.push(x, y, z); nor.push(nx, ny, nz); uv.push((x - x0) / S, 1 - (z - zN) / S); return pos.length / 3 - 1; };
  ring.forEach(q => V(q[0], T.y, q[1], 0, 1, 0));
  // orientación: la cara superior debe mirar hacia arriba
  for (const [a, b, c] of tri) {
    const A = ring[a], B = ring[b], C = ring[c], cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    if (cr < 0) idx.push(a, b, c); else idx.push(a, c, b);
  }
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    if (l < 1e-3 || ((a[0] === b[0]) && (a[0] === x0 || a[0] === x0 + S)) || ((a[1] === b[1]) && (a[1] === zN || a[1] === zN + S))) continue;   // corte de tesela: sin faldón
    const nx = dz / l, nz = -dx / l, k = [V(a[0], T.y, a[1], nx, 0, nz), V(b[0], T.y, b[1], nx, 0, nz), V(b[0], T.y - 1.6, b[1], nx, 0, nz), V(a[0], T.y - 1.6, a[1], nx, 0, nz)];
    idx.push(k[0], k[1], k[2], k[0], k[2], k[3], k[0], k[2], k[1], k[0], k[3], k[2]);   // por las dos caras
  }
  // rampas: superficie inclinada (rejilla 6 × 2 a lo largo de la arista) dentro de la muesca, si cae en la tesela
  for (const st of T.steps) {
    if (!st.ramp) continue;
    const e = T.E[st.e], sa = Math.max(0, st.s0), sb = Math.min(e.L, st.s1), NS = 6, ND = 2, base = pos.length / 3;
    const at = (s, d) => [e.a[0] + e.u[0] * s + e.n[0] * d, e.a[1] + e.u[1] * s + e.n[1] * d];
    const ins = [[sa, 0], [sb, 0], [sa, st.D], [sb, st.D]].every(([s, d]) => { const q = at(s, d); return q[0] >= x0 && q[0] <= x0 + S && q[1] >= zN && q[1] <= zN + S; });
    if (!ins) continue;
    for (let jd = 0; jd <= ND; jd++) for (let is = 0; is <= NS; is++) {
      const s = sa + (sb - sa) * is / NS, d = st.D * jd / ND, q = at(s, d), y = rampY(T, st, s, d);
      const gs = (rampY(T, st, s + 0.2, d) - rampY(T, st, s - 0.2, d)) / 0.4, gd = (rampY(T, st, s, Math.min(st.D, d + 0.2)) - rampY(T, st, s, Math.max(0, d - 0.2))) / (Math.min(st.D, d + 0.2) - Math.max(0, d - 0.2));
      const nx = -(gs * e.u[0] + gd * e.n[0]), nz = -(gs * e.u[1] + gd * e.n[1]), l = Math.hypot(nx, 1, nz);
      V(q[0], y, q[1], nx / l, 1 / l, nz / l);
    }
    for (let jd = 0; jd < ND; jd++) for (let is = 0; is < NS; is++) {
      const k = base + jd * (NS + 1) + is, A = pos.slice(k * 3, k * 3 + 3), B = pos.slice((k + 1) * 3, (k + 1) * 3 + 3), Cc = pos.slice((k + NS + 1) * 3, (k + NS + 1) * 3 + 3);
      const up = (B[2] - A[2]) * (Cc[0] - A[0]) - (B[0] - A[0]) * (Cc[2] - A[2]) > 0;   // y de (B−A)×(C−A)
      if (up) idx.push(k, k + 1, k + NS + 1, k + 1, k + NS + 2, k + NS + 1); else idx.push(k, k + NS + 1, k + 1, k + 1, k + NS + 1, k + NS + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}

// detalle de malla: 4 m (rejilla del MDT) hasta HI_R del borde de la tesela; más lejos, 16 m
const HI_R = 650, HI_DROP = 900;
export async function loadTerrain(meta, renderer, town, opt = {}) {
  const n = meta.grid, cell = meta.cell, half = meta.half;
  const { h, off: hOff, sc: hSc } = await loadHeights(n);
  const padel=town?.areas?.some(a=>a.padel);

  function rawHeight(x, z) {
    let fx = (x + half) / cell, fz = (z + half) / cell;
    fx = Math.min(Math.max(fx, 0), n - 1.001); fz = Math.min(Math.max(fz, 0), n - 1.001);
    const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * n + i;
    return (h[o] * (1 - a) * (1 - b) + h[o + 1] * a * (1 - b) + h[o + n] * (1 - a) * b + h[o + n + 1] * a * b) * hSc + hOff;
  }
  // terrazas (ver TERRACES): cota lógica y nodos de la malla hundidos bajo la tapa
  const TER = (opt.terraces ?? TERRACES).filter(T => T.p?.length >= 3 && Math.abs(T.p[0][0]) < half && Math.abs(T.p[0][1]) < half);
  const ovr = new Map(); let ob = null;            // nodo de la rejilla → altura dibujada; caja de los nodos tocados
  for (const T of TER) {
    prepTerrace(T, rawHeight);
    const [bx0, bz0, bx1, bz1] = T.bb;
    for (let j = Math.floor((bz0 + half) / cell); j <= Math.ceil((bz1 + half) / cell); j++)
      for (let i = Math.floor((bx0 + half) / cell); i <= Math.ceil((bx1 + half) / cell); i++) {
        const x = -half + i * cell, z = -half + j * cell, o = j * n + i, r = h[o] * hSc + hOff;
        let v;
        if (inPoly(x, z, T.p)) v = Math.min(r, T.y) - 0.15 - (T.steps.some(st => st.n) ? 0.1 : 0) - (T.steps.some(st => st.ramp) ? 0.15 : 0);
        else { v = terraceAt(T, x, z, r); if (Number.isNaN(v)) continue; }
        ovr.set(o, v);
        ob = ob ? [Math.min(ob[0], x), Math.min(ob[1], z), Math.max(ob[2], x), Math.max(ob[3], z)] : [x, z, x, z];
      }
  }
  if (ob) { ob[0] -= cell; ob[1] -= cell; ob[2] += cell; ob[3] += cell; }
  const nodeH = o => { const v = ovr.get(o); return v === undefined ? h[o] * hSc + hOff : v; };
  const inOb = (x, z) => ob && x > ob[0] && x < ob[2] && z > ob[1] && z < ob[3];
  function height(x, z) {
    const r = rawHeight(x, z);
    if(padel && x<-1232 && x>-1315 && z>369 && z<441){
      const y=cotaPadel(x,z,r);
      if(Number.isFinite(y))return y;
    }
    if (!TER.length) return r;
    for (const T of TER) { const v = terraceAt(T, x, z, r); if (!Number.isNaN(v)) return v; }
    return r;
  }
  // altura de la malla dibujada en los nodos (bilineal; con terrazas, los nodos hundidos)
  function drawHeight(x, z) {
    if (!inOb(x, z)) return rawHeight(x, z);
    let fx = (x + half) / cell, fz = (z + half) / cell;
    const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * n + i;
    return nodeH(o) * (1 - a) * (1 - b) + nodeH(o + 1) * a * (1 - b) + nodeH(o + n) * (1 - a) * b + nodeH(o + n + 1) * a * b;
  }

  // triángulo de la malla de 4 m tal como se dibuja (diagonal de (i+1, j) a (i, j+1)): las aceras elevadas
  // se apoyan exactamente en él. height() (bilineal) sigue siendo la referencia de todos los sistemas.
  function hTri(x, z) {
    let fx = (x + half) / cell, fz = (z + half) / cell;
    fx = Math.min(Math.max(fx, 0), n - 1.001); fz = Math.min(Math.max(fz, 0), n - 1.001);
    const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * n + i;
    if (inOb(x, z)) {
      const h0 = nodeH(o), h1 = nodeH(o + 1), h2 = nodeH(o + n), h3 = nodeH(o + n + 1);
      return a + b < 1 ? h0 + (h1 - h0) * a + (h2 - h0) * b : h3 + (h2 - h3) * (1 - a) + (h1 - h3) * (1 - b);
    }
    const v = a + b < 1 ? h[o] + (h[o + 1] - h[o]) * a + (h[o + n] - h[o]) * b : h[o + n + 1] + (h[o + n] - h[o + n + 1]) * (1 - a) + (h[o + 1] - h[o + n + 1]) * (1 - b);
    return v * hSc + hOff;
  }
  function nTri(x, z, out) {
    const e = cell * 0.5, gx = (hTri(x + e, z) - hTri(x - e, z)) / (2 * e), gz = (hTri(x, z + e) - hTri(x, z - e)) / (2 * e);
    return out.set(-gx, 1, -gz).normalize();
  }

  // tipo de acera por calle (fichas del censo: survey/*.json → town.streetSpec): bit 1 = baldosa roja,
  // bit 2 = bordillo pintado de amarillo. Se busca la vía con nombre más cercana (≤ 14 m) a cada punto.
  // La ficha propia de la calle tapa a la de su zona ({...zona, ...propia}); si la propia no dice nada del
  // bordillo pero la zona lo vio pintado (calles_zonas.json → zoneProfiles: «baldosa_gris (bordillo amarillo)»
  // en Joaquín Turina, Albéniz…), vale lo de la zona.
  let swIdx = null, swOk = false, zoneSw = {};
  const zonesP = fetch(DATA + '/survey/calles_zonas.json').then(r => r.ok ? r.json() : null).then(j => {
    for (const [k, v] of Object.entries(j?.zoneProfiles || {})) zoneSw[k] = (String(v.sidewalk || '') + ' ' + String(v.note || '')).toLowerCase();
  }).catch(() => {});
  const swReady = Promise.all([streetsReady, zonesP]).then(() => { swOk = true; }).catch(() => { swOk = true; });
  function swIndex() {
    if (swIdx || !swOk) return swIdx;
    let sp = town?.streetSpec;
    if (!sp) { try { sp = streetSpecs(town); } catch (e) { sp = null; } }
    const G = 32, grid = new Map(), segs = [];
    const roads = town?.roads || [];
    const kindOf = (ri, x, z) => {
      const f = sp?.specOf(ri, x, z)?.raw; if (!f) return 0;
      const sw = String(f.sidewalk || '').toLowerCase();
      let all = sw + ' ' + String(f.note || '').toLowerCase();
      const zt = zoneSw[sp.zoneOf?.[ri]];
      if (zt && !/bordillo/.test(all) && /bordillo (pintado de |pintado )?amarill/.test(zt)) all += ' ' + zt.match(/bordillo[^,;)]*/)[0];
      let k = 0;
      if (/baldosa[_ ]roj/.test(sw) && !/franja roja/.test(sw)) k |= 1;
      if (/bordillo (pintado de |pintado )?amarill/.test(all)) k |= /esquina/.test(all) ? 4 : 2;
      return k;
    };
    roads.forEach((r, ri) => {
      if (!r.n || !r.p || r.p.length < 2) return;
      for (let i = 0; i + 1 < r.p.length; i++) {
        const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1];
        const k = kindOf(ri, (ax + bx) / 2, (az + bz) / 2), sg = segs.length;
        segs.push([ax, az, bx, bz, k, i === 0, i + 2 === r.p.length]);
        for (let gi = Math.floor((Math.min(ax, bx) - 14) / G); gi <= Math.floor((Math.max(ax, bx) + 14) / G); gi++)
          for (let gj = Math.floor((Math.min(az, bz) - 14) / G); gj <= Math.floor((Math.max(az, bz) + 14) / G); gj++) {
            const key = gi * 100003 + gj; let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(sg);
          }
      }
    });
    return (swIdx = { G, grid, segs });
  }
  function swAt(x, z) {
    const I = swIndex(); if (!I) return 0;
    const a = I.grid.get(Math.floor(x / I.G) * 100003 + Math.floor(z / I.G)); if (!a) return 0;
    let best = 196, k = 0;
    for (const sg of a) {
      const [ax, az, bx, bz, kk, s0, s1] = I.segs[sg], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)), d = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
      if (d < best) {
        best = d; k = kk & 3;
        // «bordillo amarillo en esquinas»: solo a menos de 10 m de los extremos de la vía
        if (kk & 4) { const L = Math.sqrt(l2); if ((s0 && t * L < 10) || (s1 && (1 - t) * L < 10)) k |= 2; }
      }
    }
    return k;
  }

  // adoquín orientado: en las calles adoquinadas del casco (gclass.json → cobbleRoads) las hiladas van
  // perpendiculares al eje de la calle. Por vértice de la malla fina (4 m) se guarda el giro (cos, sen) de la
  // vía más cercana; en los cruces manda la vía dominante (la más larga) dentro de su calzada, y entre
  // vértices el giro se interpola (el signo se mantiene a lo largo de cada vía: sin saltos de fase).
  let cobIdx = null;
  function cobIndex() {
    if (cobIdx) return cobIdx;
    const G = 32, grid = new Map(), segs = [], R = 20, bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ri of GR?.cobble || []) {
      const p = town?.roads?.[ri]?.p; if (!p || p.length < 2) continue;
      let L = 0; for (let i = 0; i + 1 < p.length; i++) L += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
      let px = 0, pz = 0;
      for (let i = 0; i + 1 < p.length; i++) {
        const [ax, az] = p[i], [bx, bz] = p[i + 1], l = Math.hypot(bx - ax, bz - az); if (l < 0.05) continue;
        let tx = (bx - ax) / l, tz = (bz - az) / l;
        if (tx * px + tz * pz < 0) { tx = -tx; tz = -tz; }     // mismo sentido que el tramo anterior
        px = tx; pz = tz;
        const sg = segs.length; segs.push([ax, az, bx, bz, L, -tz, -tx]);   // giro φ = −(θ + 90°)
        bb[0] = Math.min(bb[0], ax, bx); bb[1] = Math.min(bb[1], az, bz); bb[2] = Math.max(bb[2], ax, bx); bb[3] = Math.max(bb[3], az, bz);
        for (let gi = Math.floor((Math.min(ax, bx) - R) / G); gi <= Math.floor((Math.max(ax, bx) + R) / G); gi++)
          for (let gj = Math.floor((Math.min(az, bz) - R) / G); gj <= Math.floor((Math.max(az, bz) + R) / G); gj++) {
            const key = gi * 100003 + gj; let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(sg);
          }
      }
    }
    return (cobIdx = { G, grid, segs, R, bb });
  }
  function cobAt(x, z, out) {
    const I = cobIndex(), a = I.grid.get(Math.floor(x / I.G) * 100003 + Math.floor(z / I.G)); if (!a) return false;
    let best = I.R * I.R, bs = -1, dom = -1, ds = -1;
    for (const sg of a) {
      const [ax, az, bx, bz, L] = I.segs[sg], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)), d = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
      if (d < best) { best = d; bs = sg; }
      if (d < 4.5 * 4.5 && L > dom) { dom = L; ds = sg; }
    }
    const s = ds >= 0 ? ds : bs; if (s < 0) return false;
    out[0] = I.segs[s][5]; out[1] = I.segs[s][6]; return true;
  }
  const cobFor = (x0, zN, S) => {
    if (!GR?.cobble?.length) return null;
    const b = cobIndex().bb, R = cobIndex().R;
    return b[0] - R > x0 + S || b[2] + R < x0 || b[1] - R > zN + S || b[3] + R < zN ? null : cobAt;
  };

  const group = new THREE.Group();
  const loader = new THREE.TextureLoader();
  const T = meta.tiles, S = meta.tile, seg = S / cell;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const prep = t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t; };
  // datos de clase/tinte: valores crudos, sin voltear (fila 0 = borde norte de la tesela)
  const raw = (t, mip) => { t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = mip; t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.anisotropy = mip ? Math.min(4, aniso) : 1; return t; };
  let GR = null;
  try { GR = await loadGround(DATA, renderer); } catch (e) { console.warn('suelo: sin materiales', e); }

  // Mapa grande: una vista general de baja resolución cubre todo; el detalle (ortofoto a 25 cm, clases)
  // se carga solo en las teselas cercanas al jugador y se libera al alejarse.
  const stream = !!meta.overview;
  const overview = stream ? prep(await loader.loadAsync(DATA + "/overview.jpg")) : null;
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true;
  const tiles = [], timeU = { value: 0 };
  const surfaceAt = GR && parkSurfaces(town);
  const avail = meta.avail ? new Set(meta.avail.map(t => t[0] + '_' + t[1])) : null;
  const groundMat = (tile, map, raised) => {
    const m = new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0 });
    if (GR) {
      m.defines = raised ? { GROUND: '', RAISED: '' } : { GROUND: '' };
      m.onBeforeCompile = sh => GR.patch(sh, tile.uni, raised);
      m.customProgramCacheKey = () => raised ? 'gwalk' : 'gterr';
    }
    return m;
  };
  for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) {
    const x0 = -half + i * S, zN = half - (j + 1) * S;       // esquina noroeste de la tesela
    let low = blank;
    if (overview) { low = overview.clone(); low.repeat.set(1 / T, 1 / T); low.offset.set(i / T, j / T); low.needsUpdate = true; }
    const has = !avail || avail.has(i + '_' + j);          // teselas sin detalle (fuera del término): malla gruesa y solo vista general
    const sg = Math.max(8, seg >> 2), lo = {};             // malla gruesa (16 m) para todas; la fina se construye al acercarse
    runGen(tileGeometry(x0, zN, S, sg, drawHeight, cell, lo));
    freeAfterUpload(lo.g);
    const g = lo.g;
    const tile = { i, j, has, x0, zN, cx: x0 + S / 2, cz: zN + S / 2, state: 0, low, tex: null, gtex: null, gLo: g, gHi: null, hiJob: false,
      gstate: 0, cls: null, tint: null, walk: null, walkGrp: null,
      uni: { uCls: { value: blank }, uTint: { value: blank }, uHi: { value: 0 }, uClsN: { value: 1600 }, uTime: timeU, uTile: { value: new THREE.Vector3(x0, zN, S) } } };
    const park = surfaceAt?.(x0, zN, S);
    tile.uni.uPark = { value: park?.texture || blank };
    tile.uni.uCross = { value: blank };
    tile.uni.uParkRect = { value: park?.rect || new THREE.Vector4(0,0,0,0) };
    tile.mat = groundMat(tile, low, false);
    tile.roofPhoto = { value: blank }; tile.roofReady = { value: 0 };
    const m = tile.mesh = new THREE.Mesh(g, tile.mat);
    // Ejecutar el sombreado caro del suelo después de los edificios opacos.
    m.renderOrder = 2; m.matrixAutoUpdate = false;
    m.receiveShadow = true;
    group.add(m); tiles.push(tile);
    for (const Tr of TER) {
      if (Tr.bb[2] < x0 || Tr.bb[0] > x0 + S || Tr.bb[3] < zN || Tr.bb[1] > zN + S) continue;
      const cg = terraceCap(Tr, x0, zN, S); if (!cg) continue;
      const cap = new THREE.Mesh(cg, tile.mat); cap.name = 'terraza'; cap.receiveShadow = true; group.add(cap);
    }
  }

  // Terreno lejano fusionado: todas las teselas en una sola malla gruesa (40 m) con la vista general; las teselas
  // cercanas (con ortofoto, malla fina o a menos de LOD.terrainHi) se dibujan aparte y se quitan del índice de
  // la fusionada. Ahorra ~150 llamadas de dibujo (una por tesela lejana) a cambio de unos 50 000 triángulos.
  let far = null;
  if (stream && overview) {
    const SG = 10, parts = [];
    let nv = 0, ni = 0;
    for (const t of tiles) { const o = {}; runGen(tileGeometry(t.x0, t.zN, S, SG, drawHeight, cell, o)); parts.push(o.g); t.fv = nv; t.fi = ni; nv += o.g.attributes.position.count; ni += o.g.index.count; t.fn = o.g.index.count; }
    const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2), src = new Uint32Array(ni);
    tiles.forEach((t, k) => {
      const g = parts[k], v0 = t.fv;
      t.farBox = g.boundingBox;
      P.set(g.attributes.position.array, v0 * 3); N.set(g.attributes.normal.array, v0 * 3);
      const uv = g.attributes.uv.array; for (let i = 0; i < uv.length; i += 2) { U[v0 * 2 + i] = (uv[i] + t.i) / T; U[v0 * 2 + i + 1] = (uv[i + 1] + t.j) / T; }
      const id = g.index.array; for (let i = 0; i < id.length; i++) src[t.fi + i] = id[i] + v0;
      g.dispose();
    });
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(P, 3)); fg.setAttribute('normal', new THREE.BufferAttribute(N, 3)); fg.setAttribute('uv', new THREE.BufferAttribute(U, 2));
    const ix = new THREE.BufferAttribute(new Uint32Array(ni), 1); ix.setUsage(THREE.DynamicDrawUsage); fg.setIndex(ix);
    fg.computeBoundingSphere(); fg.computeBoundingBox(); fg.setDrawRange(0, 0);
    const fm = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ map: overview, roughness: 1, metalness: 0 }));
    fm.name = 'terreno-lejano'; fm.receiveShadow = true; group.add(fm);
    far = { mesh: fm, src, ix, dirty: true };
  }
  // qué teselas van aparte (las demás, en la malla fusionada)
  function farSync() {
    if (!far) return;
    for (const t of tiles) t.individual = !!(t.gHi || t.state || t.gstate === 1 || t.gstate === 2 || t.walkGrp || t.ind);
  }
  // La malla fusionada conserva una sola llamada, pero solo sube índices de las
  // teselas visibles. No se toca el búfer si la lista sigue siendo la misma.
  const frustum = new THREE.Frustum(), vp = new THREE.Matrix4();
  function cull(camera) {
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!far) return frustum;
    for (const t of tiles) {
      // El terreno solo recibe sombra. Ocultarlo no elimina sombras de otros objetos.
      t.mesh.visible = t.individual && frustum.intersectsBox(t.mesh.geometry.boundingBox);
      if (t.mesh.visible && t.cullHi) t.cullHi(frustum);
      if (t.walkGrp) for (const m of t.walkGrp.children) {
        if (!m.castShadow) m.visible = m.userData.near && frustum.intersectsBox(m.geometry.boundingBox);
      }
      const visible = !t.individual && frustum.intersectsBox(t.farBox);
      if (visible !== t.inFar) { t.inFar = visible; far.dirty = true; }
    }
    if (!far.dirty) return frustum;
    far.dirty = false;
    const a = far.ix.array; let n = 0;
    for (const t of tiles) if (t.inFar) { a.set(far.src.subarray(t.fi, t.fi + t.fn), n); n += t.fn; }
    far.mesh.geometry.setDrawRange(0, n); far.ix.clearUpdateRanges(); far.ix.addUpdateRange(0, n); far.ix.needsUpdate = true;
    far.mesh.visible = n > 0;
    return frustum;
  }
  function ensure(t) {
    if (t.state || !t.has) return; t.state = 1;
    const done = g => {
      if (t.state !== 1) { g.dispose(); return; }
      t.gtex = t.tex = g; t.mat.map = g; t.roofPhoto.value = g; t.roofReady.value = 1; if (t.walkMat) t.walkMat.map = g;
      t.state = 2;
    };
    // ortofoto real sin vehículos (tools/clean_ortho.py); si no existe, la original
    const gtex = prep(loader.load(`${DATA}/ground_${t.i}_${t.j}.jpg`, () => done(gtex), undefined, () => { const o = prep(loader.load(`${DATA}/ortho_${t.i}_${t.j}.jpg`, () => done(o), undefined, () => { t.state = 0; t.has = false; })); }));
  }
  function release(t) {
    if (t.state !== 2) return;
    t.mat.map = t.low; t.roofPhoto.value = blank; t.roofReady.value = 0; if (t.walkMat) t.walkMat.map = t.low;
    t.gtex?.dispose(); t.gtex = t.tex = null; t.state = 0;
  }
  // Sombra de contacto de fachadas y tapias. Solo se traza al cargar la tesela
  // cercana y ocupa el canal alfa libre del tinte. Los 2 m de margen evitan
  // costuras. Se indexa antes de añadir coches y otros objetos móviles.
  function indexWalls(segs) {
    if (!GR) return;
    const bin = x => Math.max(0, Math.min(T-1, Math.floor((x+half)/S)));
    for (const s of segs) {
      if (s.h < .4 || s.tipo === 'valla_parque' || s.tipo === 'equipamiento') continue;
      const [x,z,bx,bz] = s;
      const i1 = bin(Math.max(x,bx)+2), j1 = bin(-Math.min(z,bz)+2);
      for (let i=bin(Math.min(x,bx)-2); i<=i1; i++)
        for (let j=bin(-Math.max(z,bz)-2); j<=j1; j++) {
          const t = tiles[i*T+j];
          if (t.has) (t.walls ||= []).push(s);
        }
    }
  }
  function contactShade(t, tint) {
    if (!t.walls) return;
    const c = document.createElement('canvas'), size = tint.image.width, scale = size/S;
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    ctx.drawImage(tint.image,0,0);
    ctx.setTransform(scale,0,0,scale,-t.x0*scale,-t.zN*scale);
    ctx.lineCap = 'round';
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    for (const s of t.walls) { ctx.moveTo(s[0],s[1]); ctx.lineTo(s[2],s[3]); }
    ctx.lineWidth = 2.4; ctx.globalAlpha = .11; ctx.stroke();
    ctx.lineWidth = .82; ctx.globalAlpha = .36; ctx.stroke();
    tint.image = c;
    tint.needsUpdate = true;
  }
  // suelo modelado de la tesela: clases + pintura + bordillo exacto (gcls), tinte (gtint) y aceras (gwalk)
  function ensureGround(t) {
    if (!GR || t.gstate || !t.has) return; t.gstate = 1;
    const id = t.i + '_' + t.j;
    Promise.all([
      loader.loadAsync(`${DATA}/gcls_${id}.png`).then(x => raw(x, true)),
      loader.loadAsync(`${DATA}/gtint_${id}.jpg`).then(x => raw(x, false)),
      fetch(`${DATA}/gwalk_${id}.bin`).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null),
    ]).then(([cls, tint, wb]) => {
      if (t.gstate !== 1) { cls.dispose(); tint.dispose(); return; }
      contactShade(t, tint);
      t.uni.uCross.value = crossingMap(t, S, town?.crossings || []) || blank;
      t.cls = cls; t.tint = tint; t.walk = wb && wb.byteLength > 16 ? parseWalk(wb, t.x0, t.zN, S) : null;
      t.uni.uCls.value = cls; t.uni.uTint.value = tint; t.uni.uClsN.value = cls.image.width; t.uni.uHi.value = 1;
      t.gstate = 2; wantWalk(t);
    }).catch(() => { if (t.gstate === 1) t.gstate = 3; });           // tesela sin clasificar: solo ortofoto
  }
  function releaseGround(t) {
    if (t.gstate !== 2) { if (t.gstate === 1) t.gstate = 0; return; }
    dropWalk(t);
    if (t.uni.uCross.value !== blank) t.uni.uCross.value.dispose();
    t.uni.uCross.value = blank;
    t.uni.uHi.value = 0; t.uni.uCls.value = blank; t.uni.uTint.value = blank;
    t.cls?.dispose(); t.tint?.dispose(); t.cls = t.tint = t.walk = null; t.gstate = 0;
  }
  // aceras elevadas: solo con la malla fina (se apoyan en sus triángulos)
  function wantWalk(t) {
    if (!GR || t.walkGrp || t.gstate !== 2 || !t.walk || !t.gHi || t.walkOK === false) return;
    if (!t.walkMat) t.walkMat = groundMat(t, t.gtex || t.low, true);
    const out = {}, key = 'acera' + t.i + '_' + t.j;
    const gen = function* () {
      yield* buildWalk(t.walk, hTri, nTri, t.walkMat, GR.curbMat, out, swAt);
      if (t.gstate !== 2 || !t.gHi) { out.group?.traverse(o => o.geometry?.dispose()); return; }
      t.walkGrp = out.group; freeAfterUpload(t.walkGrp); group.add(t.walkGrp);
    };
    if (job) job.request(key, 1, gen); else runGen(gen());
  }
  function dropWalk(t) {
    job?.cancel('acera' + t.i + '_' + t.j);
    if (!t.walkGrp) return;
    t.walkGrp.removeFromParent(); t.walkGrp.traverse(o => o.geometry?.dispose()); t.walkGrp = null;
  }
  // malla fina de la tesela (4 m): por trozos con el gestor de carga, o de golpe sin él
  const job = opt.stream;
  function wantHi(t, d) {
    if (t.gHi || !t.has) return;
    const out = {}, gen = function* () {
      yield* tileGeometry(t.x0, t.zN, S, seg, drawHeight, cell, out, cobFor(t.x0, t.zN, S));
      t.gHi = out.g;
      if (stream && far) t.cullHi = terrainCuller(t.gHi,seg);
      freeAfterUpload(t.gHi); t.mesh.geometry = t.gHi; wantWalk(t);
    };
    if (job) job.request('ter' + t.i + '_' + t.j, d * 0.5, gen); else runGen(gen());
  }
  function dropHi(t) {
    job?.cancel('ter' + t.i + '_' + t.j);
    if (!t.gHi) return;
    dropWalk(t);
    t.mesh.geometry = t.gLo; t.gHi.dispose(); t.gHi = null; t.cullHi = null;
  }
  let acc = 1;
  function update(x, z, dt = 1) {
    timeU.value += Math.min(dt, 0.1);
    if (GR) GR.shared.uGQ.value.set(LOD.groundFar[0], LOD.groundFar[1], LOD.groundRot);
    // trozos de acera/bordillo: visibles solo cerca; el bordillo proyecta sombra solo muy cerca
    for (const t of tiles) if (t.walkGrp) for (const m of t.walkGrp.children) {
      const c = m.userData.c; if (!c) continue;
      const d = Math.hypot(Math.max(c[0] - x, 0, x - c[0] - c[2]), Math.max(c[1] - z, 0, z - c[1] - c[2]));
      m.visible = m.userData.near = d < LOD.walk;
      if (m.name === 'bordillo') m.castShadow = d < LOD.shadowFar;
    }
    if ((acc += dt) < 0.4) return; acc = 0;
    plan(x, z);
  }
  function plan(x, z) {
    for (const t of tiles) {
      const d = Math.hypot(Math.max(Math.abs(x - t.cx) - S / 2, 0), Math.max(Math.abs(z - t.cz) - S / 2, 0));   // distancia al borde de la tesela
      if (!stream || d < 260) ensure(t); else if (d > 520) release(t);
      if (!stream || d < 200) ensureGround(t); else if (d > 330) releaseGround(t);
      if (!job || d < LOD.terrainHi) wantHi(t, d); else if (d > LOD.terrainHi + HI_DROP - HI_R) dropHi(t);
      t.ind = d < LOD.terrainHi;
      // aceras elevadas (bordillo en 3D) solo cerca: más lejos el bordillo lo dibuja el shader del suelo
      t.walkOK = !job || d < LOD.walk;
      if (t.walkOK) wantWalk(t); else if (d > LOD.walk + 120) dropWalk(t);
    }
    farSync();
  }
  if (!stream) update(0, 0);
  // las aceras que se montaron antes de tener las fichas de calle salieron sin color: se rehacen
  swReady.then(() => { for (const t of tiles) if (t.walkGrp) { dropWalk(t); wantWalk(t); } });

  // paisaje lejano real (6 × 6 km a baja resolución): el horizonte es el de verdad
  try {
    const fb = new Float32Array(await (await fetch(DATA + '/far.bin')).arrayBuffer()), fn = Math.round(Math.sqrt(fb.length));
    if (fn > 2 && fn * fn === fb.length && half < 2600) {
      const FH = 3000, ftex = prep(await loader.loadAsync(DATA + '/far.jpg'));
      const fg = new THREE.PlaneGeometry(2 * FH, 2 * FH, fn - 1, fn - 1), fp = fg.attributes.position;
      for (let k = 0; k < fp.count; k++) {
        const x = fp.getX(k), z = -fp.getY(k), i = Math.round((x + FH) / (2 * FH) * (fn - 1)), j = Math.round((z + FH) / (2 * FH) * (fn - 1));
        const inside = Math.abs(x) < half - 40 && Math.abs(z) < half - 40;      // bajo el terreno detallado, hundido
        fp.setXYZ(k, x, fb[j * fn + i] - (inside ? 14 : 1.2), z);
      }
      fg.computeVertexNormals();
      const fm = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ map: ftex, roughness: 1 })); fm.name = 'paisaje-lejano';
      group.add(fm);
    }
  } catch (e) { /* sin paisaje lejano */ }
  // faldón exterior para que el borde del recorte no se vea cortado en seco
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshStandardMaterial({ color: 0x8f9a6c, roughness: 1 }));
  let hMin = Infinity; for (let k = 0; k < h.length; k += 7) if (h[k] < hMin) hMin = h[k];
  hMin = hMin * hSc + hOff;
  skirt.rotation.x = -Math.PI / 2; skirt.position.y = hMin - 30;     // siempre por debajo del terreno real
  group.add(skirt);

  // tesela que cubre un punto (para texturizar tejados con su ortofoto)
  function tileAt(x, z) {
    const i = Math.min(T - 1, Math.max(0, Math.floor((x + half) / S)));
    const j = Math.min(T - 1, Math.max(0, Math.floor((half - z) / S)));
    return tiles[i * T + j];
  }
  return { group, height, rawHeight, hTri, indexWalls, terraces: TER, swAt, tileAt, S, update, plan, cull, tiles, stats: () => ({ hi: tiles.filter(t => t.gHi).length, tex: tiles.filter(t => t.state === 2).length, suelo: tiles.filter(t => t.gstate === 2).length, aceras: tiles.filter(t => t.walkGrp).length }) };
}
