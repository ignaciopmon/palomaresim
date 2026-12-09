import * as THREE from 'three';
import { pointInPoly } from './collide.js';

export const FLOOR_H = 3.1;

function area(p) { let a = 0; for (let i = 0, n = p.length; i < n; i++) { const q = p[(i + 1) % n]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }

// Edificios del Catastro: cada "parte" se levanta según su nº de plantas.
// Tejados texturizados con la ortofoto real; fachadas vía wallMaterial().
const PRETIL = 0.8;   // peto de las azoteas
export function buildBuildings(town, terrain, wallMaterial, skipIds, roofKinds) {
  const group = new THREE.Group();
  const walls = new Map();          // material -> {pos,uv,nor,idx}
  const roofs = new Map();          // tile -> {pos,uv,idx}
  const segs = [];                  // segmentos de colisión [x1,z1,x2,z2]
  const fallback = new THREE.MeshStandardMaterial({ color: 0xf3f0e8, roughness: .9 });
  const blank = new THREE.MeshStandardMaterial({ color: 0xefece4, roughness: .95 });   // medianeras: muro ciego
  // rejilla de volúmenes para detectar muros medianeros (pegados a otro cuerpo edificado)
  const G = 20, grid = new Map(), vols = [];
  for (const b of town.buildings) for (const part of b.parts) {
    if (part.f <= 0 || part.p.length < 3) continue;
    const v = { p: part.p, top: b.g1 + part.f * FLOOR_H + 0.25 }; vols.push(v);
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
    let WF = walls.get(mat); if (!WF) walls.set(mat, WF = { pos: [], uv: [], nor: [], idx: [] });
    let WB = walls.get(blank); if (!WB) walls.set(blank, WB = { pos: [], uv: [], nor: [], idx: [] });
    const base = b.g1, bottom = b.g0 - 1.5;
    for (let pi = 0; pi < b.parts.length; pi++) {
      const part = b.parts[pi];
      if (part.f <= 0 || part.p.length < 3) continue;
      const top = base + part.f * FLOOR_H + 0.25;
      const flat = roofKinds?.[b.id]?.[pi] === 0;
      const rings = [part.p, ...(part.h || [])];
      rings.forEach((ring, ri) => {
        let ccw = area(ring) > 0; if (ri > 0) ccw = !ccw;
        let u = 0;
        for (let i = 0, n = ring.length; i < n; i++) {
          const a = ring[i], c = ring[(i + 1) % n];
          const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.02) continue;
          if (ri === 0) segs.push([a[0], a[1], c[0], c[1]]);
          if (skip) continue;
          const s = ccw ? 1 : -1, nx = s * dz / len, nz = -s * dx / len;
          // ¿muro medianero? se muestrea justo fuera del muro en tres puntos
          let hid = 0, adj = 0;
          for (const t of [0.2, 0.5, 0.8]) {
            const nt = topAt(a[0] + dx * t + nx * 0.35, a[1] + dz * t + nz * 0.35, part.p);
            if (nt > -Infinity) adj++; if (nt >= top - 0.6) hid++;
          }
          if (hid === 3) continue;                       // tapado por completo por el vecino
          const W = adj >= 2 ? WB : WF;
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
          W.uv.push(u, bottom - base, u + len, bottom - base, u + len, wt - base, u, wt - base);
          for (let k = 0; k < 4; k++) W.nor.push(nx, 0, nz);
          if (ccw) W.idx.push(o, o + 2, o + 1, o, o + 3, o + 2); else W.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
          u += len;
        }
      });
      if (skip) continue;
      // tejado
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
  for (const [mat, W] of walls) {
    if (!W.idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(W.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(W.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(W.uv, 2));
    g.setIndex(W.idx);
    const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; group.add(m);
  }
  for (const [tile, R] of roofs) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(R.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(R.uv, 2));
    g.setIndex(R.idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tile.tex, roughness: .95 }));
    m.castShadow = true; m.receiveShadow = true; group.add(m);
  }
  return { group, segs };
}
