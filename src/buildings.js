import * as THREE from 'three';
import { pointInPoly } from './collide.js';

export const FLOOR_H = 3.1;

function area(p) { let a = 0; for (let i = 0, n = p.length; i < n; i++) { const q = p[(i + 1) % n]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }

// Edificios del Catastro: cada "parte" se levanta según su nº de plantas.
// Tejados texturizados con la ortofoto real; fachadas vía wallMaterial().
// ---- tejados de teja a dos aguas (cuerpos clasificados como teja en la ortofoto) ----
function tejaTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = '#8a5a3c'; g.fillRect(0, 0, S, S);
  const cols = 8, w = S / cols, rows = 6, h = S / rows; let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const v = 0.82 + rnd() * 0.36, gr = g.createLinearGradient(i * w, 0, (i + 1) * w, 0);
    const col = k => `rgb(${178 * v * k | 0},${112 * v * k | 0},${74 * v * k | 0})`;
    gr.addColorStop(0, col(0.55)); gr.addColorStop(0.5, col(1.08)); gr.addColorStop(1, col(0.55));
    g.fillStyle = gr; g.fillRect(i * w, j * h, w, h - 2);
    g.fillStyle = 'rgba(40,22,12,.55)'; g.fillRect(i * w, j * h + h - 3, w, 3);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// rectángulo orientado de área mínima: {c:[x,z], u:[x,z] (eje largo), v:[x,z], hu, hv}
function obb(p) {
  let best = null;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    if (l < 0.5) continue;
    const ux = dx / l, uz = dz / l; let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const q of p) { const U = q[0] * ux + q[1] * uz, V = -q[0] * uz + q[1] * ux; u0 = Math.min(u0, U); u1 = Math.max(u1, U); v0 = Math.min(v0, V); v1 = Math.max(v1, V); }
    const A = (u1 - u0) * (v1 - v0);
    if (!best || A < best.A) best = { A, ux, uz, u0, u1, v0, v1 };
  }
  if (!best) return null;
  let { ux, uz, u0, u1, v0, v1 } = best; let hu = (u1 - u0) / 2, hv = (v1 - v0) / 2; const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const c = [cu * ux - cv * uz, cu * uz + cv * ux]; let u = [ux, uz], v = [-uz, ux];
  if (hv > hu) { [u, v] = [v, [-u[0], -u[1]]]; [hu, hv] = [hv, hu]; }
  return { c, u, v, hu, hv, A: best.A };
}
function clipHalf(p, c, v, sign) {         // Sutherland–Hodgman contra la línea de cumbrera
  const out = [], d = q => sign * ((q[0] - c[0]) * v[0] + (q[1] - c[1]) * v[1]);
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], da = d(a), db = d(b);
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
const PRETIL = 0.8;   // peto de las azoteas
export function buildBuildings(town, terrain, wallMaterial, skipIds, roofKinds, lidar) {
  // altura de coronación del muro de cada cuerpo: LiDAR del PNOA si existe, si no plantas × 3.1 m
  const partTop = (b, pi) => {
    const part = b.parts[pi], h = lidar?.[b.id]?.[pi], kind = roofKinds?.[b.id]?.[pi];
    if (!h) return b.g1 + part.f * FLOOR_H + 0.25;
    return b.g1 + Math.max(2.4, h - (kind === 0 ? PRETIL : kind === 1 ? 0.7 : 0));   // el LiDAR mide el pretil o media vertiente
  };
  const group = new THREE.Group();
  const walls = new Map();          // material -> {pos,uv,nor,idx}
  const roofs = new Map();          // tile -> {pos,uv,idx}
  const segs = [];                  // segmentos de colisión [x1,z1,x2,z2]
  const tjs = new Map();            // tejados de teja, por tesela
  const faces = [];                 // fachadas a calle visibles: para añadirles relieve 3D (balcones, rejas, cornisas)
  const fallback = new THREE.MeshStandardMaterial({ color: 0xf3f0e8, roughness: .9 });
  const blank = new THREE.MeshStandardMaterial({ color: 0xefece4, roughness: .95 });   // medianeras: muro ciego
  // rejilla de volúmenes para detectar muros medianeros (pegados a otro cuerpo edificado)
  const G = 20, grid = new Map(), vols = [];
  for (const b of town.buildings) for (let pi = 0; pi < b.parts.length; pi++) {
    const part = b.parts[pi];
    if (part.f <= 0 || part.p.length < 3) continue;
    const v = { p: part.p, top: partTop(b, pi) }; vols.push(v);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const q of part.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(z0 / G); j <= Math.floor(z1 / G); j++) {
      const k = i * 100003 + j; let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(v);
    }
  }
  const topAt = (x, z, self) => {            // altura del volumen vecino en ese punto (o -inf si es espacio libre)
    const a = grid.get(Math.floor(x / G) * 100003 + Math.floor(z / G)); let t = -Infinity;
    if (a) for (const v of a) if (v.p !== self && v.top > t && pointInPoly(x, z, v.p)) t = v.top;
    return t;
  };

  for (const b of town.buildings) {
    const skip = skipIds?.has(b.id);          // hito modelado a mano: solo colisión
    const mat = (wallMaterial && wallMaterial(b)) || fallback;
    // la geometría se agrupa por tesela para que el motor descarte lo que no se ve
    const p0 = b.parts[0].p[0], bt = terrain.tileAt(p0[0], p0[1]), tk = bt.i + '_' + bt.j;
    const getW = m => { const k = m.uuid + '|' + tk; let w = walls.get(k); if (!w) walls.set(k, w = { mat: m, pos: [], uv: [], nor: [], idx: [] }); return w; };
    const WF = getW(mat), WB = getW(blank);
    let TJ = tjs.get(tk); if (!TJ) tjs.set(tk, TJ = { pos: [], uv: [], col: [], idx: [] });
    const base = b.g1, bottom = b.g0 - 1.5;
    for (let pi = 0; pi < b.parts.length; pi++) {
      const part = b.parts[pi];
      if (part.f <= 0 || part.p.length < 3) continue;
      const top = partTop(b, pi);
      const vS = Math.min(1.3, Math.max(0.75, (part.f * FLOOR_H + 0.25) / (top - base)));   // las plantas se estiran a la altura real
      const flat = roofKinds?.[b.id]?.[pi] === 0;
      const rings = [part.p, ...(part.h || [])];
      rings.forEach((ring, ri) => {
        let ccw = area(ring) > 0; if (ri > 0) ccw = !ccw;
        let u = 0;
        for (let i = 0, n = ring.length; i < n; i++) {
          const a = ring[i], c = ring[(i + 1) % n];
          const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.02) continue;
          if (skip) continue;                           // hito modelado a mano: su colisión la aporta el propio hito
          if (ri === 0) segs.push([a[0], a[1], c[0], c[1]]);
          const s = ccw ? 1 : -1, nx = s * dz / len, nz = -s * dx / len;
          // ¿muro medianero? se muestrea justo fuera del muro en tres puntos
          let hid = 0, adj = 0;
          for (const t of [0.2, 0.5, 0.8]) {
            const nt = topAt(a[0] + dx * t + nx * 0.35, a[1] + dz * t + nz * 0.35, part.p);
            if (nt > -Infinity) adj++; if (nt >= top - 0.6) hid++;
          }
          if (hid === 3) continue;                       // tapado por completo por el vecino
          const W = adj >= 2 || len < 2.4 ? WB : WF;   // medianeras y paños muy estrechos: muro ciego
          // los módulos de fachada (3,6 m) se centran en cada paño: ninguna ventana queda cortada en la esquina
          const nMod = Math.floor(len / 3.6), c0 = (i * 7 + pi * 3 + b.id.charCodeAt(b.id.length - 1)) % 4;
          const uF = nMod > 0 ? c0 * 3.6 - (len - nMod * 3.6) / 2 : c0 * 3.6 + (3.6 - len) / 2;
          // cada fachada arranca en la cota real de SU calle (en cuesta, la puerta queda a pie de acera)
          const fb = Math.min(base, (terrain.height(a[0], a[1]) + terrain.height(c[0], c[1])) / 2 + 0.04);
          const fS = Math.min(1.3, Math.max(0.62, (part.f * FLOOR_H + 0.25) / (top - fb)));
          if (adj < 2 && ri === 0 && len >= 2.4) faces.push({ a, c, nx, nz, len, u0: uF, base: fb, top, vS: fS, floors: part.f, flat, b });
          const wt = flat ? top + PRETIL : top;          // las azoteas llevan pretil
          if (flat) {                                    // cara interior del pretil
            const o2 = WB.pos.length / 3;
            WB.pos.push(a[0], top, a[1], c[0], top, c[1], c[0], wt, c[1], a[0], wt, a[1]);
            WB.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
            for (let k = 0; k < 4; k++) WB.nor.push(-nx, 0, -nz);
            if (ccw) WB.idx.push(o2, o2 + 1, o2 + 2, o2, o2 + 2, o2 + 3); else WB.idx.push(o2, o2 + 2, o2 + 1, o2, o2 + 3, o2 + 2);
          }
          const o = W.pos.length / 3;
          W.pos.push(a[0], bottom, a[1], c[0], bottom, c[1], c[0], wt, c[1], a[0], wt, a[1]);
          W.uv.push(uF, (bottom - fb) * fS, uF + len, (bottom - fb) * fS, uF + len, (wt - fb) * fS, uF, (wt - fb) * fS);
          for (let k = 0; k < 4; k++) W.nor.push(nx, 0, nz);
          if (ccw) W.idx.push(o, o + 2, o + 1, o, o + 3, o + 2); else W.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
          u += len;
        }
      });
      if (skip) continue;
      // tejado de teja a dos aguas cuando la forma del cuerpo lo permite
      if (roofKinds?.[b.id]?.[pi] === 1 && !part.h) {
        const ob = obb(part.p), ar = Math.abs(area(part.p));
        if (ob && ob.hv >= 1.6 && ob.hv <= 7.5 && ar / ob.A > 0.72) {
          const rise = Math.min(2.3, ob.hv * 0.46);
          const hgt = q => Math.max(0, rise * (1 - Math.abs((q[0] - ob.c[0]) * ob.v[0] + (q[1] - ob.c[1]) * ob.v[1]) / ob.hv));
          let hs = 0; for (let k = 0; k < b.id.length; k++) hs = (hs * 31 + b.id.charCodeAt(k) + pi * 7) >>> 0;
          const tn = 0.78 + (hs % 100) / 100 * 0.4, tr = tn * (0.95 + (hs >> 8) % 10 / 100), tg = tn * 0.97, tb = tn * (0.9 + (hs >> 12) % 12 / 100);
          for (const sign of [1, -1]) {
            const half = clipHalf(part.p, ob.c, ob.v, sign); if (half.length < 3) continue;
            const cont = half.map(q => new THREE.Vector2(q[0], q[1])), tris = THREE.ShapeUtils.triangulateShape(cont, []), o = TJ.pos.length / 3;
            for (const q of half) {
              TJ.pos.push(q[0], top + 0.04 + hgt(q), q[1]);
              TJ.uv.push(((q[0] - ob.c[0]) * ob.u[0] + (q[1] - ob.c[1]) * ob.u[1]) / 1.6, ((q[0] - ob.c[0]) * ob.v[0] + (q[1] - ob.c[1]) * ob.v[1]) / 1.8);
              TJ.col.push(tr, tg, tb);
            }
            for (const t of tris) {
              const A = cont[t[0]], B = cont[t[1]], C = cont[t[2]], cr = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
              if (cr > 0) TJ.idx.push(o + t[0], o + t[2], o + t[1]); else TJ.idx.push(o + t[0], o + t[1], o + t[2]);
            }
            // hastiales: cierre vertical entre el muro y el faldón
            for (let i = 0; i < half.length; i++) {
              const a = half[i], c = half[(i + 1) % half.length], ha = hgt(a), hc = hgt(c);
              if (ha < 0.03 && hc < 0.03) continue;
              const o2 = WB.pos.length / 3, dx = c[0] - a[0], dz = c[1] - a[1], l = Math.hypot(dx, dz) || 1;
              WB.pos.push(a[0], top, a[1], c[0], top, c[1], c[0], top + hc, c[1], a[0], top + ha, a[1]);
              WB.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
              const s2 = area(half) > 0 ? 1 : -1; for (let k = 0; k < 4; k++) WB.nor.push(s2 * dz / l, 0, -s2 * dx / l);
              WB.idx.push(o2, o2 + 1, o2 + 2, o2, o2 + 2, o2 + 3, o2, o2 + 2, o2 + 1, o2, o2 + 3, o2 + 2);
            }
          }
          continue;
        }
      }
      // tejado plano con la ortofoto real
      const cx = part.p.reduce((s, p) => s + p[0], 0) / part.p.length, cz = part.p.reduce((s, p) => s + p[1], 0) / part.p.length;
      const tile = terrain.tileAt(cx, cz);
      let R = roofs.get(tile); if (!R) roofs.set(tile, R = { pos: [], uv: [], idx: [] });
      const contour = part.p.map(p => new THREE.Vector2(p[0], p[1]));
      const holes = (part.h || []).map(h => h.map(p => new THREE.Vector2(p[0], p[1])));
      const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
      const all = contour.concat(...holes), o = R.pos.length / 3;
      for (const v of all) { R.pos.push(v.x, top, v.y); R.uv.push((v.x - tile.x0) / terrain.S, 1 - (v.y - tile.zN) / terrain.S); }
      for (const t of tris) {
        // orientar hacia arriba
        const A = all[t[0]], B = all[t[1]], C = all[t[2]];
        const cr = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
        if (cr > 0) R.idx.push(o + t[0], o + t[2], o + t[1]); else R.idx.push(o + t[0], o + t[1], o + t[2]);
      }
    }
  }
  for (const W of walls.values()) {
    const mat = W.mat;
    if (!W.idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(W.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(W.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(W.uv, 2));
    g.setIndex(W.idx);
    const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; group.add(m);
  }
  const tejaMat = new THREE.MeshStandardMaterial({ map: tejaTexture(), vertexColors: true, roughness: .9, side: THREE.DoubleSide });
  for (const TJ of tjs.values()) {
    if (!TJ.idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(TJ.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(TJ.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(TJ.col, 3));
    g.setIndex(TJ.idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, tejaMat);
    m.castShadow = m.receiveShadow = true; group.add(m);
  }
  for (const [tile, R] of roofs) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(R.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(R.uv, 2));
    g.setIndex(R.idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, tile.roofMat);
    m.castShadow = true; m.receiveShadow = true; group.add(m);
  }
  return { group, segs, faces };
}
