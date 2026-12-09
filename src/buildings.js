import * as THREE from 'three';
import { pointInPoly } from './collide.js';
import { freeAfterUpload, disposeTree, slice } from './stream.js';
import { area, obb, decodeRoof, h01, roofMaterials, propGeometries, pitchedRoof, roofHeightAt, flatRoof, naveRoof, flatFinish, flatProps, tintFor } from './roofs.js';

export const FLOOR_H = 3.1;

// Edificios del Catastro: cada "parte" se levanta según su nº de plantas (o su altura LiDAR).
// Cubiertas procedurales (roofs.js): teja árabe a dos/cuatro aguas con aleros y remates, azoteas con
// solería o impermeabilización, petos con albardilla y trastos de azotea instanciados. La ortofoto solo
// aporta el tipo (teja / azotea) y el tono de cada cubierta (roofs.json), nunca la imagen.
const PRETIL = 0.8;   // peto de las azoteas
const PRETIL_T = 0.22; // grueso del peto
// Construcción por teselas (las mismas de 400 m del terreno):
//  · al inicio, para TODO el mapa: segmentos de colisión y fachadas (`faces`, para el relieve de facade3d)
//    — solo números —, más un volumen lejano barato por tesela (muros con color de cal y cubiertas
//    simplificadas con color por vértice: faldones sin remates, azoteas planas) en una sola malla;
//  · la geometría detallada (muros con textura de fachada, medianeras, petos con albardilla, tejados con
//    aleros, cumbreras y limatesas, azoteas con solería y sus trastos) solo en las teselas a menos de NEAR m
//    de la cámara, construida a trozos con el presupuesto por fotograma de `stream` y liberada al alejarse.
// Sin `opt.stream` se construye todo el detalle de golpe (comportamiento anterior).
export const BLD_NEAR = 520, BLD_FAR_KEEP = 220;
const DETAIL = 150, SUB = 150;   // remates, albardillas y trastos: celdas de SUB m a menos de DETAIL m de la cámara
// color medio (lineal) de cada textura de cubierta: para el volumen lejano sin textura
const FAR_COL = { teja: [0.2, 0.073, 0.034], baldosin: [0.43, 0.163, 0.1], blanco: [0.684, 0.661, 0.616], gris: [0.24, 0.229, 0.21], chapa: [0.361, 0.371, 0.366] };
// muestra del manzanero / promoción: los 5 primeros caracteres de la referencia catastral; los edificios
// sin referencia (OV…) se agrupan por celdas de 80 m
const manzana = b => b.id.startsWith('OV') ? 'C' + Math.floor(b.parts[0].p[0][0] / 80) + '_' + Math.floor(b.parts[0].p[0][1] / 80) : b.id.slice(0, 5);
function roofStyle(b) {
  const m = manzana(b), old = b.year && b.year < 1965;
  return {
    hip: h01(m, 1) < (old ? 0.25 : 0.72),                 // chalets: casi siempre a cuatro aguas
    slope: 0.36 + 0.1 * h01(m, 2),                         // 20–24°
    ov: old ? 0.2 + 0.08 * h01(m, 3) : 0.3 + 0.16 * h01(m, 3),
    hmax: 2.3 + 0.7 * h01(m, 4),
  };
}
// ingletes de un anillo (peto): vector por vértice tal que v + t·m queda a t de las dos aristas, hacia fuera
function insetRing(ring, sgn) {
  const n = ring.length, N = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i], c = ring[(i + 1) % n], dx = c[0] - a[0], dz = c[1] - a[1], l = Math.hypot(dx, dz);
    N.push(l > 1e-6 ? [sgn * dz / l, -sgn * dx / l] : null);
  }
  for (let i = 0; i < n; i++) if (!N[i]) N[i] = N[(i + n - 1) % n] || [0, 0];
  const out = [];
  for (let i = 0; i < n; i++) {
    const n1 = N[(i + n - 1) % n], n2 = N[i], d = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    let mx = (n1[0] + n2[0]) / Math.max(d, 0.3), mz = (n1[1] + n2[1]) / Math.max(d, 0.3); const m = Math.hypot(mx, mz); if (m > 2.5) { mx *= 2.5 / m; mz *= 2.5 / m; }
    out.push([mx, mz]);
  }
  return out;
}

export function buildBuildings(town, terrain, wallMaterial, skipIds, roofKinds, lidar, opt = {}) {
  skipIds = new Set(skipIds || []);   // copia: landmarks.js rehace su conjunto después, y el detalle se construye más tarde
  const kindOf = (b, pi) => { const v = roofKinds?.[b.id]?.[pi]; return v == null ? undefined : v & 1; };
  // altura de coronación del muro de cada cuerpo: LiDAR del PNOA si existe, si no plantas × 3.1 m
  const partTop = (b, pi) => {
    const part = b.parts[pi], h = lidar?.[b.id]?.[pi], kind = kindOf(b, pi);
    if (!h) return b.g1 + part.f * FLOOR_H + 0.25;
    return b.g1 + Math.max(2.4, h - (kind === 0 ? PRETIL : kind === 1 ? 0.7 : 0));   // el LiDAR mide el pretil o media vertiente
  };
  const group = new THREE.Group(); group.name = 'edificios';
  const segs = [];                  // segmentos de colisión [x1,z1,x2,z2]
  const faces = [];                 // fachadas a calle visibles: para añadirles relieve 3D (balcones, rejas, cornisas)
  const fallback = new THREE.MeshStandardMaterial({ color: 0xf3f0e8, roughness: .9 });
  const blank = new THREE.MeshStandardMaterial({ color: 0xefece4, roughness: .95 });   // medianeras: muro ciego
  // rejilla de volúmenes para detectar muros medianeros (pegados a otro cuerpo edificado)
  const G = 20, grid = new Map();
  for (const b of town.buildings) for (let pi = 0; pi < b.parts.length; pi++) {
    const part = b.parts[pi];
    if (part.f <= 0 || part.p.length < 3) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const q of part.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    const v = { p: part.p, top: partTop(b, pi), x0, x1, z0, z1 };
    for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(z0 / G); j <= Math.floor(z1 / G); j++) {
      const k = i * 100003 + j; let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(v);
    }
  }
  const topAt = (x, z, self) => {            // altura del volumen vecino en ese punto (o -inf si es espacio libre)
    const a = grid.get(Math.floor(x / G) * 100003 + Math.floor(z / G)); let t = -Infinity;
    if (a) for (const v of a) if (v.p !== self && v.top > t && x >= v.x0 && x <= v.x1 && z >= v.z0 && z <= v.z1 && pointInPoly(x, z, v.p)) t = v.top;
    return t;
  };
  // ¿qué hay al otro lado del muro A→B (anillo antihorario)? medianera (vecino igual o más alto), interior
  // de la propia planta (piezas de una L) o espacio libre (alero)
  const sideCtx = (self, top) => ({
    side(A, B, inPoly) {
      const dx = B[0] - A[0], dz = B[1] - A[1], l = Math.hypot(dx, dz) || 1, nx = dz / l, nz = -dx / l;
      let party = 0, inner = 0;
      for (const t of [0.2, 0.5, 0.8]) {
        const x = A[0] + dx * t + nx * 0.4, z = A[1] + dz * t + nz * 0.4;
        if (inPoly && pointInPoly(x, z, inPoly)) { inner++; continue; }
        if (topAt(x, z, self) >= top - 0.3) party++;
      }
      return inner >= 2 ? 'inner' : party >= 2 ? 'party' : 'free';
    },
  });
  const tejaTone = (b, pi, col) => { const m = manzana(b); return tintFor('teja', col, (h01(m, 6) - 0.5) * 0.14 + (h01(b.id, pi + 7) - 0.5) * 0.06); };

  // Recorre los muros de un edificio. out.segs/out.faces reciben colisión y fachadas; geo (opcional)
  // recibe la geometría detallada: { getW(mat), WB, TJ, FL(acabado), cellOf(b) → D = { TJd, CAP, put(trasto…) } }.
  function walk(b, out, geo) {
    const skip = skipIds?.has(b.id);          // hito modelado a mano: solo lo dibuja (y lo choca) el propio hito
    if (skip) return;
    if (geo) geo.D = geo.cellOf(b);           // celda de detalle cercano (remates, albardillas, trastos)
    const WF = geo && geo.getW((wallMaterial && wallMaterial(b)) || fallback), WB = geo?.WB, CAP = geo?.D.CAP;
    const base = b.g1, bottom = b.g0 - 1.5, man = geo && manzana(b);
    // albardilla: blanca, de ladrillo o de piedra artificial gris según la promoción
    const capCol = geo && (h01(man, 11) < 0.55 ? [0.9, 0.89, 0.86] : h01(man, 11) < 0.85 ? [0.62, 0.34, 0.24] : [0.66, 0.65, 0.62]);
    for (let pi = 0; pi < b.parts.length; pi++) {
      const part = b.parts[pi];
      if (part.f <= 0 || part.p.length < 3) continue;
      const top = partTop(b, pi);
      const flat = kindOf(b, pi) === 0;
      const rings = [part.p, ...(part.h || [])];
      rings.forEach((ring, ri) => {
        let ccw = area(ring) > 0; if (ri > 0) ccw = !ccw;
        const mit = geo && flat ? insetRing(ring, ccw ? 1 : -1) : null;
        for (let i = 0, n = ring.length; i < n; i++) {
          const a = ring[i], c = ring[(i + 1) % n];
          const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.02) continue;
          if (out && ri === 0) out.segs.push([a[0], a[1], c[0], c[1]]);
          const s = ccw ? 1 : -1, nx = s * dz / len, nz = -s * dx / len;
          // ¿muro medianero? se muestrea justo fuera del muro en tres puntos
          let hid = 0, adj = 0;
          for (const t of [0.2, 0.5, 0.8]) {
            const nt = topAt(a[0] + dx * t + nx * 0.35, a[1] + dz * t + nz * 0.35, part.p);
            if (nt > -Infinity) adj++; if (nt >= top - 0.6) hid++;
          }
          if (hid === 3) continue;                       // tapado por completo por el vecino
          // los módulos de fachada (3,6 m) se centran en cada paño: ninguna ventana queda cortada en la esquina
          const nMod = Math.floor(len / 3.6), c0 = (i * 7 + pi * 3 + b.id.charCodeAt(b.id.length - 1)) % 4;
          const uF = nMod > 0 ? c0 * 3.6 - (len - nMod * 3.6) / 2 : c0 * 3.6 + (3.6 - len) / 2;
          // cada fachada arranca en la cota real de SU calle (en cuesta, la puerta queda a pie de acera)
          const fb = Math.min(base, (terrain.height(a[0], a[1]) + terrain.height(c[0], c[1])) / 2 + 0.04);
          const fS = Math.min(1.3, Math.max(0.62, (part.f * FLOOR_H + 0.25) / (top - fb)));
          if (out && adj < 2 && ri === 0 && len >= 2.5) out.faces.push({ a, c, nx, nz, len, u0: uF, base: fb, top, vS: fS, floors: part.f, flat, b });
          if (!geo) continue;
          const W = adj >= 2 || len < 2.5 ? WB : WF;   // medianeras y paños muy estrechos: muro ciego
          const wt = flat ? top + PRETIL : top;          // las azoteas llevan pretil
          if (flat) {
            // peto con grueso: cara interior retranqueada y albardilla volada por encima
            const ma = mit[i], mc = mit[(i + 1) % n], T = PRETIL_T;
            const ia = [a[0] - ma[0] * T, a[1] - ma[1] * T], ic = [c[0] - mc[0] * T, c[1] - mc[1] * T];
            const o2 = WB.pos.length / 3;
            WB.pos.push(ia[0], top, ia[1], ic[0], top, ic[1], ic[0], wt, ic[1], ia[0], wt, ia[1]);
            WB.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
            for (let k = 0; k < 4; k++) WB.nor.push(-nx, 0, -nz);
            if (ccw) WB.idx.push(o2, o2 + 1, o2 + 2, o2, o2 + 2, o2 + 3); else WB.idx.push(o2, o2 + 2, o2 + 1, o2, o2 + 3, o2 + 2);
            const O = 0.04, I = T + 0.03, yc = wt + 0.06;
            const oa = [a[0] + ma[0] * O, a[1] + ma[1] * O], oc = [c[0] + mc[0] * O, c[1] + mc[1] * O], ja = [a[0] - ma[0] * I, a[1] - ma[1] * I], jc = [c[0] - mc[0] * I, c[1] - mc[1] * I];
            const o3 = CAP.pos.length / 3;
            CAP.pos.push(oa[0], yc, oa[1], oc[0], yc, oc[1], jc[0], yc, jc[1], ja[0], yc, ja[1], oa[0], wt - 0.03, oa[1], oc[0], wt - 0.03, oc[1], oc[0], yc, oc[1], oa[0], yc, oa[1]);
            for (let k = 0; k < 4; k++) { CAP.nor.push(0, 1, 0); CAP.col.push(capCol[0], capCol[1], capCol[2]); }
            for (let k = 0; k < 4; k++) { CAP.nor.push(nx, 0, nz); CAP.col.push(capCol[0] * 0.92, capCol[1] * 0.92, capCol[2] * 0.92); }
            if (ccw) CAP.idx.push(o3, o3 + 2, o3 + 1, o3, o3 + 3, o3 + 2, o3 + 4, o3 + 6, o3 + 5, o3 + 4, o3 + 7, o3 + 6);
            else CAP.idx.push(o3, o3 + 1, o3 + 2, o3, o3 + 2, o3 + 3, o3 + 4, o3 + 5, o3 + 6, o3 + 4, o3 + 6, o3 + 7);
          }
          const o = W.pos.length / 3;
          W.pos.push(a[0], bottom, a[1], c[0], bottom, c[1], c[0], wt, c[1], a[0], wt, a[1]);
          W.uv.push(uF, (bottom - fb) * fS, uF + len, (bottom - fb) * fS, uF + len, (wt - fb) * fS, uF, (wt - fb) * fS);
          for (let k = 0; k < 4; k++) W.nor.push(nx, 0, nz);
          if (ccw) W.idx.push(o, o + 2, o + 1, o, o + 3, o + 2); else W.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
        }
      });
      if (!geo) continue;
      roofOf(b, pi, part, top, geo, false);
    }
  }
  // cubierta de un cuerpo (detallada, o simplificada para el volumen lejano con lod = true)
  function roofOf(b, pi, part, top, geo, lod) {
    const { kind, col } = decodeRoof(roofKinds?.[b.id]?.[pi]), seed = b.id + ':' + pi;
    if (roofKinds?.[b.id]?.[pi] == null) { flatRoof(part.p, part.h, top, 'gris', lod ? FAR_COL.gris : [1, 1, 1], lod ? { FL: () => geo.W } : geo, seed, null); return; }
    if (kind === 1) {
      const tone = tejaTone(b, pi, col);
      const info = pitchedRoof(part.p, part.h, top, sideCtx(part.p, top), lod ? { TJ: geo.W, WB: geo.W, wallCol: geo.wallCol } : { TJ: geo.TJ, TJd: geo.D.TJd, WB: geo.WB },
        { style: roofStyle(b), tone: lod ? tone.map((v, i) => v * FAR_COL.teja[i]) : tone, seed, lod });
      if (info) {
        // chimenea sobre el faldón, cerca de la cumbrera
        if (!lod && info.ob && h01(seed, 60) < 0.38 && info.ob.hu > 2.5) {
          const ob = info.ob, su = h01(seed, 61) < 0.5 ? 1 : -1, x = ob.c[0] + ob.u[0] * su * ob.hu * 0.4 + ob.v[0] * ob.hv * 0.18, z = ob.c[1] + ob.u[1] * su * ob.hu * 0.4 + ob.v[1] * ob.hv * 0.18;
          if (pointInPoly(x, z, part.p)) geo.D.put('chimenea', x, roofHeightAt(info, top, x, z) - 0.45, z, Math.atan2(-ob.u[1], ob.u[0]), 1, h01(seed, 62) < 0.75 ? [1, 1, 1] : [0.78, 0.5, 0.4]);
        }
        return;
      }
      if (lod) { flatRoof(part.p, part.h, top + 0.9, 'teja', tejaTone(b, pi, col).map((v, i) => v * FAR_COL.teja[i]), { FL: () => geo.W }, seed, null); return; }
    }
    // azotea
    const ob = obb(part.p), ar = Math.abs(area(part.p)), fin = flatFinish(b, part, col, ar);
    const tone = tintFor(fin, col, (h01(b.id, pi + 21) - 0.5) * 0.08);
    if (lod) { flatRoof(part.p, part.h, top + PRETIL, fin, tone.map((v, i) => v * FAR_COL[fin][i]), { FL: () => geo.W }, seed, ob); return; }
    if (fin === 'chapa' && ob && !part.h && ar / ob.A > 0.9 && naveRoof(ob, top, tone, { FL: geo.FL, CAP: geo.D.CAP })) return;
    flatRoof(part.p, part.h, top, fin, tone, geo, seed, ob);
    if (kind === 0) flatProps(b, pi, part.p, top, ob, ar, part.f, geo.D.put, fin);
  }

  // ---- teselas: edificios agrupados por la tesela de su primer vértice
  const tiles = new Map();
  for (const b of town.buildings) {
    const p0 = b.parts[0].p[0], bt = terrain.tileAt(p0[0], p0[1]), k = bt.i * 1000 + bt.j;
    let T = tiles.get(k); if (!T) tiles.set(k, T = { k, t: bt, list: [], near: null, far: null, nearV: false });
    T.list.push(b);
  }
  const out = { segs, faces };
  for (const b of town.buildings) walk(b, out, null);

  const mk = (pos, nor, uv, col, idx, mat, normals) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (nor) g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); if (normals) g.computeVertexNormals();
    g.computeBoundingSphere();
    return new THREE.Mesh(g, mat);
  };
  const buf = () => ({ pos: [], nor: [], uv: [], col: [], idx: [] });
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _y = new THREE.Vector3(0, 1, 0), _c = new THREE.Color();
  // geometría detallada de una tesela, a trozos. Los remates de teja, las albardillas y los trastos de
  // azotea van aparte, por celdas de SUB m, y solo se ven en las celdas a menos de DETAIL m de la cámara
  function* nearGen(T) {
    const mats = roofMaterials(), PG = propGeometries();
    const walls = new Map(), flats = new Map(), cells = new Map();
    const getW = m => { let w = walls.get(m); if (!w) walls.set(m, w = { mat: m, pos: [], uv: [], nor: [], idx: [] }); return w; };
    const geo = {
      getW, WB: getW(blank), TJ: buf(), D: null,
      FL: f => { let B = flats.get(f); if (!B) flats.set(f, B = buf()); return B; },
      cellOf: b => {
        const p = b.parts[0].p[0], i = Math.floor(p[0] / SUB), j = Math.floor(p[1] / SUB), k = i * 7919 + j; let D = cells.get(k);
        if (!D) {
          const props = new Map();
          cells.set(k, D = { cx: (i + 0.5) * SUB, cz: (j + 0.5) * SUB, TJd: buf(), CAP: { pos: [], nor: [], col: [], idx: [] }, props,
            put: (type, x, y, z, ry, sc, col) => { let L = props.get(type); if (!L) props.set(type, L = []); L.push(x, y, z, ry, sc, col[0], col[1], col[2]); } });
        }
        return D;
      },
    };
    for (const b of T.list) { walk(b, null, geo); if (slice()) yield; }
    const g = new THREE.Group(); g.name = 'edificios-' + T.k;
    for (const W of walls.values()) {
      if (!W.idx.length) continue;
      yield;
      const m = mk(W.pos, W.nor, W.uv, null, W.idx, W.mat); m.castShadow = m.receiveShadow = true; g.add(m);
    }
    yield;
    const TJ = geo.TJ;
    if (TJ.idx.length) { const m = mk(TJ.pos, TJ.nor, TJ.uv, TJ.col, TJ.idx, mats.teja); m.castShadow = m.receiveShadow = true; m.name = 'tejados'; g.add(m); }
    for (const [f, B] of flats) { if (!B.idx.length) continue; yield; const m = mk(B.pos, B.nor, B.uv, B.col, B.idx, mats.flat[f]); m.castShadow = f === 'chapa'; m.receiveShadow = true; m.name = 'azoteas-' + f; g.add(m); }
    T.dets = [];
    for (const D of cells.values()) {
      yield;
      const det = new THREE.Group(); det.name = 'detalle';
      if (D.TJd.idx.length) { const m = mk(D.TJd.pos, D.TJd.nor, D.TJd.uv, D.TJd.col, D.TJd.idx, mats.teja); m.receiveShadow = true; m.name = 'remates'; det.add(m); }
      if (D.CAP.idx.length) { const m = mk(D.CAP.pos, D.CAP.nor, null, D.CAP.col, D.CAP.idx, mats.cap); m.receiveShadow = true; m.name = 'albardillas'; det.add(m); }
      // todos los trastos de la celda en una sola llamada de dibujo (BatchedMesh: varias geometrías instanciadas)
      let ni = 0, nv = 0; for (const [type, L] of D.props) { ni += L.length / 8; nv += PG[type].attributes.position.count; }
      if (ni) {
        const bm = new THREE.BatchedMesh(ni, nv, 0, mats.prop); bm.name = 'trastos'; bm.castShadow = true; bm.receiveShadow = true;
        for (const [type, L] of D.props) {
          const gid = bm.addGeometry(PG[type]);
          for (let k = 0; k < L.length; k += 8) {
            const id = bm.addInstance(gid); _p.set(L[k], L[k + 1], L[k + 2]); _q.setFromAxisAngle(_y, L[k + 3]); _s.setScalar(L[k + 4]);
            bm.setMatrixAt(id, _m.compose(_p, _q, _s)); bm.setColorAt(id, _c.setRGB(L[k + 5], L[k + 6], L[k + 7]));
          }
        }
        bm.computeBoundingSphere(); bm.computeBoundingBox();
        det.add(bm);
      }
      if (!det.children.length) continue;
      g.add(det); T.dets.push({ g: det, cx: D.cx, cz: D.cz });
    }
    freeAfterUpload(g);
    T.near = g; group.add(g); setVis(T);
  }

  // ---- volumen lejano: muros encalados y cubiertas simplificadas, todo con color por vértice en una malla
  const farWallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .95 });
  function* farGen(T) {
    const W = { pos: [], nor: [], col: [], idx: [] };
    for (const b of T.list) {
      if (skipIds?.has(b.id)) continue;
      let hs = 0; for (let k = 0; k < b.id.length; k++) hs = (hs * 31 + b.id.charCodeAt(k)) >>> 0;
      const tint = 0.9 + (hs % 100) / 1000, cr = 0.93 * tint, cg = 0.91 * tint, cb = 0.87 * tint;
      const bottom = b.g0 - 1.5, fgeo = { W, wallCol: [cr, cg, cb] };
      for (let pi = 0; pi < b.parts.length; pi++) {
        const part = b.parts[pi];
        if (part.f <= 0 || part.p.length < 3) continue;
        const kind = kindOf(b, pi), top = partTop(b, pi), wt = kind === 0 ? top + PRETIL : top;
        const ring = part.p, ccw = area(ring) > 0;
        for (let i = 0, nn = ring.length; i < nn; i++) {
          const a = ring[i], c = ring[(i + 1) % nn], dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.3) continue;
          const s = ccw ? 1 : -1, nx = s * dz / len, nz = -s * dx / len, o = W.pos.length / 3;
          W.pos.push(a[0], bottom, a[1], c[0], bottom, c[1], c[0], wt, c[1], a[0], wt, a[1]);
          for (let k = 0; k < 4; k++) { W.nor.push(nx, 0, nz); W.col.push(cr, cg, cb); }
          if (ccw) W.idx.push(o, o + 2, o + 1, o, o + 3, o + 2); else W.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
        }
        try { roofOf(b, pi, part, top, fgeo, true); } catch (e) { console.warn('cubierta lejana', b.id, e); }
      }
      if (slice()) yield;
    }
    yield;
    const g = new THREE.Group(); g.name = 'edificios-lejos-' + T.k;
    if (W.idx.length) g.add(mk(W.pos, W.nor, null, W.col, W.idx, farWallMat));
    freeAfterUpload(g);
    T.far = g; group.add(g); setVis(T);
  }
  function setVis(T) {
    if (T.far) T.far.visible = !(T.near && T.nearV); if (T.near) T.near.visible = T.nearV;
    if (T.dets) for (const d of T.dets) d.g.visible = allDet || Math.hypot(Math.max(Math.abs(camX - d.cx) - SUB / 2, 0), Math.max(Math.abs(camZ - d.cz) - SUB / 2, 0)) < DETAIL;
  }
  let camX = 0, camZ = 0, allDet = false;
  // BatchedMesh guarda matrices y colores en texturas propias que disposeTree no suelta
  const dispose = g => { g.traverse(o => { if (o.isBatchedMesh) { o._matricesTexture?.dispose(); o._indirectTexture?.dispose(); o._colorsTexture?.dispose(); } }); disposeTree(g); };

  const stream = opt.stream;
  if (!stream) {                                  // sin streaming: todo el detalle de una vez
    allDet = true;
    for (const T of tiles.values()) { T.nearV = true; const it = nearGen(T); while (!it.next().done); }
    return { group, segs, faces, update() {}, tiles };
  }
  // las texturas de fachada (facades.js) se pintan la primera vez que se piden: se precalientan todas en la
  // carga para que entrar en una zona con un estilo nuevo no dé un tirón
  if (wallMaterial) stream.request('bmat', -1, function* () { for (const b of town.buildings) { if (!skipIds.has(b.id)) wallMaterial(b); if (slice()) yield; } });
  const dist = (T, x, z) => { const t = T.t, S = terrain.S; return Math.hypot(Math.max(t.x0 - x, 0, x - t.x0 - S), Math.max(t.zN - z, 0, z - t.zN - S)); };
  const NEAR = opt.near ?? BLD_NEAR;
  function update(x, z) {
    camX = x; camZ = z;
    for (const T of tiles.values()) {
      const d = dist(T, x, z), kN = 'bn' + T.k, kF = 'bf' + T.k;
      if (!T.far && !stream.has(kF)) stream.request(kF, 400 + d, () => farGen(T));
      if (d < NEAR) {
        if (!T.near) stream.request(kN, d, () => nearGen(T));
        T.nearV = true;
      } else {
        T.nearV = false;
        if (d > NEAR + BLD_FAR_KEEP) { stream.cancel(kN); if (T.near) { dispose(T.near); T.near = null; T.dets = null; } }
      }
      setVis(T);
    }
  }
  return { group, segs, faces, update, tiles, stats: () => ({ near: [...tiles.values()].filter(T => T.near).length, far: [...tiles.values()].filter(T => T.far).length, tiles: tiles.size }) };
}
