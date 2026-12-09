// Tipo de suelo bajo un punto (para el agarre del coche, la rodadura y el polvo) y bordillos.
// Determinista y barato: índices por celdas de los polígonos de calzada, aceras y plazas, y de los ejes
// de las vías fuera de los polígonos (carreteras del término municipal).
import { pointInPoly } from './collide.js';

//   mu: agarre máximo (calzada seca = 1); rr: coef. de rodadura; dust: levanta polvo; rough: vibración
export const SURF = {
  asfalto: { id: 0, name: 'asfalto', mu: 1.15, rr: 0.013, dust: 0, rough: 0 },
  adoquin: { id: 1, name: 'adoquín', mu: 1.0, rr: 0.02, dust: 0, rough: 1 },
  acera: { id: 2, name: 'acera', mu: 1.02, rr: 0.016, dust: 0, rough: 0.3 },
  tierra: { id: 3, name: 'tierra', mu: 0.7, rr: 0.05, dust: 1, rough: 0.6 },
  hierba: { id: 4, name: 'hierba', mu: 0.6, rr: 0.06, dust: 0.5, rough: 0.5 },
};
const COBBLE = new Set([20, 23, 130, 350, 439, 505, 664, 759, 792, 1237]);   // índices de vía adoquinada (gclass.json → cobbleRoads)
const CORE = [30, 10], CORE_R = 200;           // casco histórico (adoquín), como terrain.js

function polyIndex(polys, cell) {
  const grid = new Map();
  for (const pl of polys) {
    if (!pl.p || pl.p.length < 3) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const q of pl.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
      const k = i * 100003 + j; let L = grid.get(k); if (!L) grid.set(k, L = []); L.push(pl);
    }
  }
  return (x, z) => {
    const L = grid.get(Math.floor(x / cell) * 100003 + Math.floor(z / cell)); if (!L) return null;
    for (const pl of L) if (pointInPoly(x, z, pl.p) && !(pl.h || []).some(h => pointInPoly(x, z, h))) return pl;
    return null;
  };
}
const HW = { primary: 4, secondary: 3.5, tertiary: 3.2, residential: 2.9, unclassified: 2.9, living_street: 2.8, service: 2.0, track: 1.8 };

export function makeSurface(town) {
  const inRoad = polyIndex(town.roadway || [], 25);
  const inWalk = polyIndex(town.sidewalks || [], 25);
  const paved = polyIndex((town.areas || []).filter(a => ['plaza', 'parking', 'playground', 'fountain'].includes(a.k)), 25);
  const green = polyIndex((town.areas || []).filter(a => ['park', 'grass', 'pitch', 'garden'].includes(a.k)), 25);
  // ejes de vías (para las carreteras que no tienen polígono de calzada)
  const SC = 20, sgrid = new Map();
  for (const r of town.roads || []) {
    const hw = HW[r.k]; if (!hw || !r.p) continue;
    const dirt = r.k === 'track', cob = COBBLE.has(town.roads.indexOf(r));
    for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], b = r.p[i + 1], s = [a[0], a[1], b[0], b[1], hw + 0.3, dirt, cob];
      for (let gi = Math.floor((Math.min(a[0], b[0]) - hw) / SC); gi <= Math.floor((Math.max(a[0], b[0]) + hw) / SC); gi++)
        for (let gj = Math.floor((Math.min(a[1], b[1]) - hw) / SC); gj <= Math.floor((Math.max(a[1], b[1]) + hw) / SC); gj++) {
          const k = gi * 100003 + gj; let L = sgrid.get(k); if (!L) sgrid.set(k, L = []); L.push(s);
        }
    }
  }
  function cobbled(x, z) {   // calles adoquinadas reales (las mismas que pinta el suelo: gclass.json)
    const L = sgrid.get(Math.floor(x / SC) * 100003 + Math.floor(z / SC)); if (!L) return false;
    for (const s of L) {
      if (!s[6]) continue;
      const dx = s[2] - s[0], dz = s[3] - s[1], l2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - s[0]) * dx + (z - s[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - s[0] - dx * t, ez = z - s[1] - dz * t, w = s[4] + 2;
      if (ex * ex + ez * ez < w * w) return true;
    }
    return false;
  }
  function axis(x, z) {   // 0: nada, 1: asfalto, 2: camino de tierra
    const L = sgrid.get(Math.floor(x / SC) * 100003 + Math.floor(z / SC)); if (!L) return 0;
    let res = 0;
    for (const s of L) {
      const dx = s[2] - s[0], dz = s[3] - s[1], l2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - s[0]) * dx + (z - s[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - s[0] - dx * t, ez = z - s[1] - dz * t;
      if (ex * ex + ez * ez < s[4] * s[4]) { if (!s[5]) return 1; res = 2; }
    }
    return res;
  }
  // clase: 0 calzada, 1 acera/plaza, 2 fuera (campo); y el material
  function at(x, z) {
    if (inRoad(x, z)) return cobbled(x, z) ? SURF.adoquin : SURF.asfalto;
    if (inWalk(x, z) || paved(x, z)) return SURF.acera;
    const a = axis(x, z);
    if (a === 1) return SURF.asfalto;
    if (a === 2) return SURF.tierra;
    if (green(x, z)) return SURF.hierba;
    return SURF.tierra;
  }
  return { at };
}
