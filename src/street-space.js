import { inPolygon } from './collide.js';

export function bbox(p) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const q of p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; } return [x0, z0, x1, z1]; }
const key = (i, j) => i * 100003 + j;

// índice de polígonos (con huecos) por celdas
export function polyIndex(polys, cell) {
  const grid = new Map();
  polys.forEach(pl => {
    const b = pl.bb || bbox(pl.p);
    for (let i = Math.floor(b[0] / cell); i <= Math.floor(b[2] / cell); i++) for (let j = Math.floor(b[1] / cell); j <= Math.floor(b[3] / cell); j++) {
      const k = key(i, j); let L = grid.get(k); if (!L) grid.set(k, L = []); L.push(pl);
    }
  });
  return (x, z) => {
    const L = grid.get(key(Math.floor(x / cell), Math.floor(z / cell)));
    if (!L) return null;
    for (const pl of L) if (inPolygon(pl, x, z)) return pl;   // franjas de aristas: los polígonos de calzada tienen miles de vértices
    return null;
  };
}

// índice de aristas: rayos y distancia mínima
export function edgeIndex(rings, cell) {
  const grid = new Map(), E = [];
  for (const ring of rings) {
    for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n], id = E.length; E.push([a[0], a[1], b[0], b[1]]);
      for (let gi = Math.floor(Math.min(a[0], b[0]) / cell); gi <= Math.floor(Math.max(a[0], b[0]) / cell); gi++)
        for (let gj = Math.floor(Math.min(a[1], b[1]) / cell); gj <= Math.floor(Math.max(a[1], b[1]) / cell); gj++) {
          const k = key(gi, gj); let L = grid.get(k); if (!L) grid.set(k, L = []); L.push(id);
        }
    }
  }
  let stamp = 1; const seen = new Uint32Array(E.length);
  function ray(x, z, dx, dz, maxT) {
    let best = maxT; stamp++;
    // Los rayos de bordillo son cortos. Visitar todo su rectángulo evita
    // saltarse una arista cuando el rayo recorta la esquina de una celda.
    const bx = x+dx*maxT, bz = z+dz*maxT;
    for (let i=Math.floor(Math.min(x,bx)/cell); i<=Math.floor(Math.max(x,bx)/cell); i++) {
      for (let j=Math.floor(Math.min(z,bz)/cell); j<=Math.floor(Math.max(z,bz)/cell); j++) {
        const L = grid.get(key(i,j)); if (!L) continue;
        for (const id of L) {
          if (seen[id] === stamp) continue; seen[id] = stamp;
          const e = E[id], ex = e[2] - e[0], ez = e[3] - e[1], den = dx * ez - dz * ex;
          if (Math.abs(den) < 1e-9) continue;
          const wx = e[0] - x, wz = e[1] - z, tt = (wx * ez - wz * ex) / den, u = (wx * dz - wz * dx) / den;
          if (tt >= 0 && tt < best && u >= 0 && u <= 1) best = tt;
        }
      }
    }
    return best;
  }
  function dist(x, z, r) {
    let best = r;
    for (let gi = Math.floor((x - r) / cell); gi <= Math.floor((x + r) / cell); gi++) for (let gj = Math.floor((z - r) / cell); gj <= Math.floor((z + r) / cell); gj++) {
      const L = grid.get(key(gi, gj)); if (!L) continue;
      for (const id of L) {
        const e = E[id], ex = e[2] - e[0], ez = e[3] - e[1], l2 = ex * ex + ez * ez || 1e-9;
        let t = ((x - e[0]) * ex + (z - e[1]) * ez) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(e[0] + ex * t - x, e[1] + ez * t - z); if (d < best) best = d;
      }
    }
    return best;
  }
  return { ray, dist };
}

// Las calzadas incluyen huecos: patios, refugios, isletas y glorietas.
// Usar los mismos bordes para colocar la pintura, las señales, los árboles y las tapias.
const streetCache = new WeakMap();
export function streetIndex(town) {
  const cached = streetCache.get(town);
  if (cached) return cached;
  const roadway = town.roadway || [];
  const inRoadway = polyIndex(roadway, 25);
  const rwEdges = edgeIndex(roadway.flatMap(r => [r.p, ...(r.h || [])]), 8);
  const index = { roadway, inRoadway, rwEdges };
  streetCache.set(town,index);
  return index;
}

const drive = /^(primary|secondary|tertiary|residential|unclassified|living_street|service)$/;
function direction(roads, x, z) {
  let best = 6, result;
  for (const r of roads) {
    for (let i=1; i<r.p.length; i++) {
      const [a,b] = r.p[i-1], [c,d] = r.p[i];
      if (x < Math.min(a,c)-best || x > Math.max(a,c)+best || z < Math.min(b,d)-best || z > Math.max(b,d)+best) continue;
      const dx = c-a, dz = d-b, len = Math.hypot(dx,dz);
      if (len < .2) continue;
      const t = Math.max(0, Math.min(1, ((x-a)*dx+(z-b)*dz)/(len*len)));
      const dist = Math.hypot(x-a-dx*t, z-b-dz*t) + (r.k === 'service' ? .6 : 0);
      if (dist >= best) continue;
      best = dist;
      result = { x,z, dx:dx/len, dz:dz/len };
    }
  }
  return result;
}

// Un paso puede tener dos nodos OSM en vías de sentido único que comparten
// asfalto. Solo emparejar nodos transversales sin un bordillo entre ellos.
export function streetCrossings(town, { inRoadway, rwEdges }) {
  const roads = (town.roads || []).filter(r => drive.test(r.k));
  const points = [];
  for (const poi of town.pois || []) {
    if (poi.k !== 'crossing' || !inRoadway(...poi.p)) continue;
    const p = direction(roads, ...poi.p);
    if (p) points.push(p);
  }
  const crossings = [], used = new Set();
  for (const p of points) {
    if (used.has(p)) continue;
    let {x,z,dx,dz} = p;
    let pair, distance = 10;
    for (const q of points) {
      if (p === q || used.has(q)) continue;
      const vx = q.x-x, vz = q.z-z, len = Math.hypot(vx,vz);
      if (len >= distance || len < .01 || Math.abs(dx*q.dx + dz*q.dz) < .75) continue;
      if (Math.abs(vx*dx+vz*dz) > len*.52 || Math.abs(vx*q.dx+vz*q.dz) > len*.52) continue;
      if (rwEdges.ray(x,z,vx/len,vz/len,len) < len) continue;
      pair = q; distance = len;
    }
    if (pair) {
      dx = (pair.z-z)/distance; dz = (x-pair.x)/distance;
      x = (x+pair.x)*.5; z = (z+pair.z)*.5;
      used.add(pair);
    }
    used.add(p);
    const a = rwEdges.ray(x,z,-dz,dx,24), b = rwEdges.ray(x,z,dz,-dx,24);
    if (a+b > 24 || a+b < 2) continue;
    const shift = (a-b)*.5;
    crossings.push({ px:x-dz*shift, pz:z+dx*shift, dx,dz, half:(a+b)*.5, paired:!!pair });
  }
  return crossings;
}
