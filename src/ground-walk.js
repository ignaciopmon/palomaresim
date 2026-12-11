// Aceras elevadas y bordillos (tools/ground_classes.py → gwalk_i_j.bin).
// La acera es una malla propia, cortada por los triángulos de 4 m del terreno y apoyada en ellos con un
// realce por vértice (12 cm junto a la calzada, rebajado en los pasos de peatones, que se desvanece lejos
// del bordillo). Las aristas de borde dan las caras verticales: bordillo de granito hacia la calzada y canto
// hacia jardines/parcelas. terrain.height(x, z) NO cambia: el realce es solo visual (ver ground-mat.js).
import * as THREE from 'three';

export function parseWalk(buf, x0, zN, S) {
  if (!buf || buf.byteLength < 16) return null;
  const [nv, nt, ne, small] = new Uint32Array(buf, 0, 4);
  const ib = small ? 2 : 4, p4 = v => Math.ceil(v / 4) * 4;
  const need = p4(p4(p4(16 + nv * 5) + nt * 3 * ib) + ne * 2 * ib + ne);
  if (small > 1 || need !== buf.byteLength) return null;     // no es un gwalk (p. ej. index.html)
  let o = 16;
  const al = k => { o = Math.ceil(o / k) * k; };
  const Q = new Uint16Array(buf, o, nv * 2); o += nv * 4;
  const R = new Uint8Array(buf, o, nv); o += nv; al(4);
  const IT = small ? Uint16Array : Uint32Array;
  const T = new IT(buf, o, nt * 3); o += nt * 3 * IT.BYTES_PER_ELEMENT; al(4);
  const E = new IT(buf, o, ne * 2); o += ne * 2 * IT.BYTES_PER_ELEMENT;
  const K = new Uint8Array(buf, o, ne);
  const V = new Float32Array(nv * 3), k = S / 65535;
  for (let i = 0; i < nv; i++) { V[i * 3] = x0 + Q[i * 2] * k; V[i * 3 + 1] = zN + Q[i * 2 + 1] * k; V[i * 3 + 2] = R[i] / 1000; }
  return { nv, nt, ne, V, T, E, K };
}

// hT(x,z): altura del triángulo de terreno renderizado; nT(x,z,out): su normal
// swAt(x, z): tipo de acera de la calle (bit 1 baldosa roja, bit 2 bordillo amarillo; ver terrain.js)
export function* buildWalk(w, hT, nT, walkMat, curbMat, out, swAt = null) {
  const { nv, nt, ne, V, T, E, K } = w;
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), rai = new Float32Array(nv), sw = new Float32Array(nv * 2);
  const n = new THREE.Vector3();
  for (let k = 0; k < nv; k++) {
    const x = V[k * 3], z = V[k * 3 + 1], r = V[k * 3 + 2];
    pos[k * 3] = x; pos[k * 3 + 1] = hT(x, z) + r; pos[k * 3 + 2] = z; rai[k] = r;
    if (swAt) { const q = swAt(x, z); sw[k * 2] = q & 1; sw[k * 2 + 1] = (q >> 1) & 1; }
    nT(x, z, n); nor[k * 3] = n.x; nor[k * 3 + 1] = n.y; nor[k * 3 + 2] = n.z;
    if ((k & 4095) === 4095) yield;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aRaise', new THREE.BufferAttribute(rai, 1));
  g.setAttribute('aSw', new THREE.BufferAttribute(sw, 2));
  // trozos de CH_S m (mismos atributos, índices propios): se descartan fuera de cámara y se ocultan lejos
  const CH_S = 100, chunks = new Map(), ckey = (x, z) => Math.floor(x / CH_S) + ',' + Math.floor(z / CH_S), corner = k => { const [i, j] = k.split(',').map(Number); return [i * CH_S, j * CH_S, CH_S]; };
  for (let t = 0; t < nt; t++) {
    const a = T[t * 3], b = T[t * 3 + 1], c = T[t * 3 + 2];
    const k = ckey((V[a * 3] + V[b * 3] + V[c * 3]) / 3, (V[a * 3 + 1] + V[b * 3 + 1] + V[c * 3 + 1]) / 3);
    let L = chunks.get(k); if (!L) chunks.set(k, L = []); L.push(a, b, c);
    if ((t & 16383) === 16383) yield;
  }
  const grp = new THREE.Group(); grp.name = 'aceras';
  const bsOf = (P, idx) => {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const i of idx) { const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    const bb = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
    return [bb, bb.getBoundingSphere(new THREE.Sphere())];
  };
  const IT = nv > 65535 ? Uint32Array : Uint16Array;
  for (const [k, L] of chunks) {
    const cg = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'aRaise', 'aSw']) cg.setAttribute(n, g.attributes[n]);
    cg.setIndex(new THREE.BufferAttribute(IT.from(L), 1));
    [cg.boundingBox, cg.boundingSphere] = bsOf(pos, L);
    const walk = new THREE.Mesh(cg, walkMat); walk.receiveShadow = true; walk.castShadow = false; walk.name = 'acera';
    walk.userData.c = corner(k);
    grp.add(walk);
    yield;
  }
  yield;
  // caras: bordillo (cara vertical + chaflán de 1,5 cm) por arista de borde
  const CH = 0.015, DEEP = 0.05;
  const cp = new Float32Array(ne * 6 * 3), cn = new Float32Array(ne * 6 * 3), cu = new Float32Array(ne * 6 * 2), cc = new Float32Array(ne * 6 * 3);
  const ci = new Uint32Array(ne * 12);
  let v = 0, q = 0;
  for (let e = 0; e < ne; e++) {
    const a = E[e * 2], b = E[e * 2 + 1];
    const ax = V[a * 3], az = V[a * 3 + 1], ra = V[a * 3 + 2], bx = V[b * 3], bz = V[b * 3 + 1], rb = V[b * 3 + 2];
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 1e-4) continue;
    const ox = dz / l, oz = -dx / l;                   // normal exterior (hacia la calzada)
    const ha = hT(ax, az), hb = hT(bx, bz);
    const ua = (ax * dx + az * dz) / l, ub = ua + l;     // u a lo largo del bordillo (continuo en tramos rectos)
    const curb = K[e] === 1, yel = curb && sw[a * 2 + 1] + sw[b * 2 + 1] > 0.9;
    const col = yel ? [1.55, 1.0, 0.07] : curb ? [1, 1, 1] : [0.82, 0.8, 0.76];   // amarillo: pintura sobre el granito
    const ca = Math.min(CH, ra * 0.5), cb = Math.min(CH, rb * 0.5);
    // 0: pie A, 1: pie B, 2: arista B, 3: arista A, 4: chaflán B (dentro), 5: chaflán A (dentro)
    const P = [[ax, ha - DEEP, az], [bx, hb - DEEP, bz], [bx, hb + rb - cb, bz], [ax, ha + ra - ca, az],
      [bx - ox * cb, hb + rb, bz - oz * cb], [ax - ox * ca, ha + ra, az - oz * ca]];
    const N = [[ox, 0, oz], [ox, 0, oz], [ox, 0, oz], [ox, 0, oz], [ox * .7, .7, oz * .7], [ox * .7, .7, oz * .7]];
    const U = [[ua, ha - DEEP], [ub, hb - DEEP], [ub, hb + rb], [ua, ha + ra], [ub, hb + rb + .02], [ua, ha + ra + .02]];
    for (let k = 0; k < 6; k++) {
      cp.set(P[k], (v + k) * 3); cn.set(N[k], (v + k) * 3); cu.set(U[k], (v + k) * 2); cc.set(col, (v + k) * 3);
    }
    // caras hacia fuera (orden horario visto desde dentro)
    ci.set([v, v + 2, v + 1, v, v + 3, v + 2, v + 3, v + 4, v + 2, v + 3, v + 5, v + 4], q);
    v += 6; q += 12;
    if ((e & 2047) === 2047) yield;
  }
  // bordillos: también por trozos (sombra solo de los cercanos)
  if (q) {
    const byC = new Map();
    for (let f = 0; f < q; f += 12) { const i0 = ci[f]; const k = ckey(cp[i0 * 3], cp[i0 * 3 + 2]); let L = byC.get(k); if (!L) byC.set(k, L = []); L.push(f); }
    for (const [k, L] of byC) {
      const n = L.length, hp = new Float32Array(n * 18), hn = new Float32Array(n * 18), hu = new Float32Array(n * 12), hc = new Float32Array(n * 18), hi = new Uint32Array(n * 12);
      L.forEach((f, j) => {
        const v0 = ci[f];
        hp.set(cp.subarray(v0 * 3, v0 * 3 + 18), j * 18); hn.set(cn.subarray(v0 * 3, v0 * 3 + 18), j * 18);
        hu.set(cu.subarray(v0 * 2, v0 * 2 + 12), j * 12); hc.set(cc.subarray(v0 * 3, v0 * 3 + 18), j * 18);
        for (let m = 0; m < 12; m++) hi[j * 12 + m] = ci[f + m] - v0 + j * 6;
      });
      const h = new THREE.BufferGeometry();
      h.setAttribute('position', new THREE.BufferAttribute(hp, 3)); h.setAttribute('normal', new THREE.BufferAttribute(hn, 3));
      h.setAttribute('aCuv', new THREE.BufferAttribute(hu, 2)); h.setAttribute('color', new THREE.BufferAttribute(hc, 3));
      h.setIndex(new THREE.BufferAttribute(hi, 1));
      h.computeBoundingSphere(); h.computeBoundingBox();
      const curbMesh = new THREE.Mesh(h, curbMat); curbMesh.castShadow = true; curbMesh.receiveShadow = true; curbMesh.name = 'bordillo';
      curbMesh.userData.c = corner(k);
      grp.add(curbMesh);
      yield;
    }
  }
  out.group = grp;
}
