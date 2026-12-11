import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCar, carMaterials, CAR_COLORS, CAR_DIMS, CAR_KINDS, carKindFor, kindColor } from './models.js';
import { inPolygon } from './collide.js';
import { streetSpecs } from './props-street.js';

// Coches aparcados en línea junto al bordillo de las calles residenciales (y en batería donde la ficha de la
// calle lo dice).
// Determinista (hash de la posición). Devuelve { group, segs, cars }:
//   segs: segmentos [x1,z1,x2,z2] del contorno de cada coche (para makeCollider)
//   cars: [{x,z,heading}]
const hash = (x, z, k = 0) => { let h = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453; return h - Math.floor(h); };

function edgeGrid(polys, cell) {
  const grid = new Map(), edges = [];
  for (const pl of polys || []) for (const ring of [pl.p, ...(pl.h || [])]) {
    for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n], id = edges.length; edges.push([a[0], a[1], b[0], b[1]]);
      for (let gi = Math.floor(Math.min(a[0], b[0]) / cell); gi <= Math.floor(Math.max(a[0], b[0]) / cell); gi++)
        for (let gj = Math.floor(Math.min(a[1], b[1]) / cell); gj <= Math.floor(Math.max(a[1], b[1]) / cell); gj++) {
          const k = gi * 100003 + gj; let L = grid.get(k); if (!L) grid.set(k, L = []); L.push(id);
        }
    }
  }
  // distancia a lo largo del rayo (x,z)+t(dx,dz) hasta el primer borde (o maxT)
  function ray(x, z, dx, dz, maxT) {
    let best = maxT; const seen = new Set();
    const x1 = x + dx * maxT, z1 = z + dz * maxT;
    for (let gi = Math.floor(Math.min(x, x1) / cell); gi <= Math.floor(Math.max(x, x1) / cell); gi++)
      for (let gj = Math.floor(Math.min(z, z1) / cell); gj <= Math.floor(Math.max(z, z1) / cell); gj++) {
        const L = grid.get(gi * 100003 + gj); if (!L) continue;
        for (const id of L) {
          if (seen.has(id)) continue; seen.add(id);
          const e = edges[id], ex = e[2] - e[0], ez = e[3] - e[1], den = dx * ez - dz * ex;
          if (Math.abs(den) < 1e-9) continue;
          const wx = e[0] - x, wz = e[1] - z, t = (wx * ez - wz * ex) / den, u = (wx * dz - wz * dx) / den;
          if (t >= 0 && t < best && u >= 0 && u <= 1) best = t;
        }
      }
    return best;
  }
  return { ray };
}

function polyIndex(polys, cell) {
  const grid = new Map();
  polys.forEach(pl => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const q of pl.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
      const k = i * 100003 + j; let L = grid.get(k); if (!L) grid.set(k, L = []); L.push(pl);
    }
  });
  return (x, z) => {
    const L = grid.get(Math.floor(x / cell) * 100003 + Math.floor(z / cell));
    return !!L && L.some(pl => inPolygon(pl, x, z));
  };
}

// Plantillas por tipología y nivel de detalle, fusionadas en pocas mallas: pintura (color por instancia), lunas
// (semitransparentes, con el interior oscuro detrás), matrículas (textura) y «resto» con colores por vértice (negros,
// neumáticos, llantas, faros y pilotos apagados). De lejos (det 0) las lunas y la matrícula van en el «resto».
const KINDS = Object.keys(CAR_KINDS).filter(k => k !== 'default' && k !== 'furgon');
let _shared = null;
function sharedMats() {
  if (_shared) return _shared;
  const base = carMaterials(0xffffff);
  return (_shared = { base, paint: base.paint, glass: base.glass, plate: base.plate, misc: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.15, vertexColors: true }) });
}
function carTemplate(kind, det) {
  const S = sharedMats(), B = S.base;
  const car = makeCar(0xffffff, { kind, materials: B, detail: det });
  car.updateMatrixWorld(true);
  const lists = { paint: [], glass: [], plate: [], misc: [] };
  const GLASS = new THREE.Color(0x0d1216), PLATE = new THREE.Color(0xd8d8d2), HEAD = new THREE.Color(0xc9d0d4), TAIL = new THREE.Color(0x6a0c0a);
  car.traverse(o => {
    if (!o.isMesh) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    const m = o.material;
    let key = m === B.paint ? 'paint' : m === B.glass ? (det ? 'glass' : 'misc') : m === B.plate ? (det ? 'plate' : 'misc') : 'misc';
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (key !== 'plate') g.deleteAttribute('uv');
    if (key === 'misc') {
      const c = m === B.glass ? GLASS : m === B.plate ? PLATE : m === B.head ? HEAD : m === B.tail ? TAIL : m.color, n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    }
    lists[key].push(g);
  });
  return Object.entries(lists).filter(([, gs]) => gs.length).map(([k, gs]) => ({ mat: S[k], geo: mergeGeometries(gs), paint: k === 'paint' }));
}

// Hueco junto al bordillo más cercano a (x,z) para dejar un coche (p. ej. el del jugador).
// Devuelve {x,z,heading} o null.
export function curbSpot(town, x, z, collider, maxDist = 60) {
  const roadEdges = edgeGrid(town.roadway, 10), inRoad = polyIndex(town.roadway || [], 25);
  const solid = []; for (const b of town.buildings) for (const p of b.parts) if (p.f > 0 && p.p.length > 2) solid.push({ p: p.p });
  const inBuilding = polyIndex(solid, 20);
  const cand = [];
  for (const r of town.roads) {
    if (!['residential', 'tertiary', 'secondary', 'living_street', 'unclassified'].includes(r.k) || !r.p) continue;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1], len = Math.hypot(bx - ax, bz - az); if (len < 1e-3) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let s = 1; s < len; s += 2) {
        const cx = ax + dx * s, cz = az + dz * s, d = Math.hypot(cx - x, cz - z);
        if (d < maxDist) cand.push({ d, cx, cz, dx, dz, ow: r.ow });
      }
    }
  }
  cand.sort((a, b) => a.d - b.d);
  const HW = CAR_DIMS.width / 2, L = CAR_DIMS.length, probe = { x: 0, z: 0 };
  for (const c of cand) {
    if (!inRoad(c.cx, c.cz)) continue;
    const nx = -c.dz, nz = c.dx;
    const curb = roadEdges.ray(c.cx, c.cz, nx, nz, 9); if (curb > 8) continue;
    const off = curb - HW - 0.25; if (off < 0) continue;
    const px = c.cx + nx * off, pz = c.cz + nz * off;
    let ok = true;
    for (const [a, b] of [[-L / 2, -HW], [-L / 2, HW], [L / 2, -HW], [L / 2, HW]]) {
      const qx = px + c.dx * a + nx * b, qz = pz + c.dz * a + nz * b;
      if (!inRoad(qx, qz) || inBuilding(qx, qz)) { ok = false; break; }
    }
    if (!ok) continue;
    if (collider) {
      for (const o of [-1.4, 0, 1.4]) { probe.x = px + c.dx * o; probe.z = pz + c.dz * o; if (collider.resolve(probe, 1.0)) { ok = false; break; } }
      if (!ok) continue;
    }
    return { x: px, z: pz, heading: Math.atan2(c.dx, -c.dz) };
  }
  return null;
}

// ocupación de las plazas en línea por zona del censo (public/data/survey/resto.json: zones[*].kind) [mín, máx]
const ZONE_PARK_KIND = { chalets: [0.1, 0.2], pareados: [0.16, 0.3], mixto: [0.2, 0.34], adosados: [0.4, 0.62], rural: [0.05, 0.12], industrial: [0.3, 0.5] };
const ZONE_PARK = {
  aljarafe_oeste: ZONE_PARK_KIND.mixto, cuatrovientos: [0.3, 0.5], diamantino: ZONE_PARK_KIND.pareados, musicos: ZONE_PARK_KIND.pareados, olivas: [0.2, 0.34],
  aves: ZONE_PARK_KIND.chalets, estrellas: ZONE_PARK_KIND.chalets, flores: [0.14, 0.26], jardinillo: ZONE_PARK_KIND.chalets, poetas: [0.16, 0.28], rios: ZONE_PARK_KIND.chalets,
  sorozabal: ZONE_PARK_KIND.chalets, valle_verde: ZONE_PARK_KIND.chalets, zorrero: ZONE_PARK_KIND.chalets,
  haciendas: [0.08, 0.16],                            // ensanches nuevos (Hacienda de Regla, Santa María…): casi vacíos
  gelves_norte: [0.5, 0.7], hasekura: ZONE_PARK_KIND.adosados, verdejana: ZONE_PARK_KIND.adosados,
  carramolos: ZONE_PARK_KIND.rural, ctra_mairena: ZONE_PARK_KIND.rural, diseminado: ZONE_PARK_KIND.rural, riopudio: ZONE_PARK_KIND.rural,
  rural_oeste: ZONE_PARK_KIND.rural, sur_corredor: ZONE_PARK_KIND.rural, poligono: ZONE_PARK_KIND.industrial, puebla_rio_ctra: ZONE_PARK_KIND.industrial,
};
export function buildParked(town, groundHeight, collider, avoid, opt = {}) {
  const group = new THREE.Group(); group.name = 'parked-cars';
  const roadEdges = edgeGrid(town.roadway, 10);
  const inRoad = polyIndex(town.roadway || [], 25);
  const solid = [];
  for (const b of town.buildings) for (const p of b.parts) if (p.f > 0 && p.p.length > 2) solid.push({ p: p.p });
  const inBuilding = polyIndex(solid, 20);
  // nodos de cruce: vértices compartidos por dos o más vías rodadas + pasos de peatones
  const DRIVE = new Set(['residential', 'tertiary', 'secondary', 'primary', 'service', 'unclassified', 'living_street', 'track']);
  const roads = town.roads.filter(r => DRIVE.has(r.k) && r.p?.length > 1);
  const nodeCount = new Map(), nk = (p) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
  roads.forEach(r => new Set(r.p.map(nk)).forEach(k => nodeCount.set(k, (nodeCount.get(k) || 0) + 1)));
  const junctions = [];
  roads.forEach(r => { for (const p of r.p) if (nodeCount.get(nk(p)) > 1) junctions.push(p); junctions.push(r.p[0], r.p[r.p.length - 1]); });
  for (const p of town.pois || []) if (p.k === 'crossing') junctions.push(p.p);
  const jGrid = new Map(); const JC = 20;
  for (const p of junctions) { const k = Math.floor(p[0] / JC) * 100003 + Math.floor(p[1] / JC); let L = jGrid.get(k); if (!L) jGrid.set(k, L = []); L.push(p); }
  const nearJunction = (x, z, d) => {
    for (let i = Math.floor((x - d) / JC); i <= Math.floor((x + d) / JC); i++) for (let j = Math.floor((z - d) / JC); j <= Math.floor((z + d) / JC); j++) {
      const L = jGrid.get(i * 100003 + j); if (L) for (const p of L) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < d * d) return true;
    }
    return false;
  };
  const placed = []; const PC = 10, pGrid = new Map();
  const nearCar = (x, z, d) => {
    for (let i = Math.floor((x - d) / PC); i <= Math.floor((x + d) / PC); i++) for (let j = Math.floor((z - d) / PC); j <= Math.floor((z + d) / PC); j++) {
      const L = pGrid.get(i * 100003 + j); if (L) for (const c of L) if ((c.x - x) ** 2 + (c.z - z) ** 2 < d * d) return true;
    }
    return false;
  };

  // medidas por tipología (la de cada plaza sale de un hash de su posición: siempre la misma)
  let L = CAR_DIMS.length + 0.1, HW = CAR_DIMS.width / 2, DEPTH = L + 0.3;
  const setKind = (x, z) => { const k = carKindFor(hash(x, z, 9)), d = CAR_KINDS[k].dims; L = d.length + 0.1; HW = d.width / 2; DEPTH = L + 0.3; return k; };
  const probe = { x: 0, z: 0 };
  const addCar = c => { placed.push(c); const k = Math.floor(c.x / PC) * 100003 + Math.floor(c.z / PC); let Lp = pGrid.get(k); if (!Lp) pGrid.set(k, Lp = []); Lp.push(c); };
  // Aparcamiento en batería (ficha de la calle: parking = batería): coches perpendiculares al bordillo, de
  // frente, en plazas de ~2,5 m. Solo donde la calzada tiene fondo para el coche (≈ 4,5 m) y aún queda al lado
  // un carril libre de ≥ 3,2 m; en calles muy anchas, a los dos lados.
  const SLOT = 2.5, FREE = 3.2;
  let inWalkF = null; const inWalk = (x, z) => (inWalkF || (inWalkF = polyIndex(town.sidewalks || [], 25)))(x, z);
  function batteryRoad(r, ri) {
    const SP = town.streetSpec, dens = 0.62 + 0.25 * hash(r.p[0][0], r.p[0][1], 2);
    const side0 = hash(r.p[0][0], r.p[0][1], 4) < 0.5 ? 1 : -1;
    let carry = SLOT * hash(r.p[0][0], r.p[0][1], 3);
    for (let i = 0; i + 1 < r.p.length; i++) {
      const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1];
      const len = Math.hypot(bx - ax, bz - az); if (len < 1e-3) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len, nx = -dz, nz = dx;
      let s = carry;
      for (; s < len; s += SLOT) {
        const cx = ax + dx * s, cz = az + dz * s;
        if (!inRoad(cx, cz) || nearJunction(cx, cz, 11)) continue;
        if (SP.specOf?.(ri, cx, cz)?.parking !== 'bateria') continue;
        const kind = setKind(cx, cz);
        const dR = roadEdges.ray(cx, cz, nx, nz, 14), dL = roadEdges.ray(cx, cz, -nx, -nz, 14), wid = dR + dL;
        if (wid > 26) continue;
        // sin fondo en la calzada (polígonos industriales: se aparca en la explanada delante de las naves, fuera
        // de la calzada): de frente al bordillo, pero al otro lado, si todo el coche cabe en la acera/explanada
        if (wid < DEPTH + FREE + 0.2) {
          if (wid < FREE) continue;
          for (const sd of [side0, -side0]) {
            if (hash(cx, cz, 15 + sd) > dens) continue;
            const curb = sd > 0 ? dR : dL, fx = nx * sd, fz = nz * sd;
            let ok = true;
            for (const t of [-SLOT / 2, 0, SLOT / 2]) { const c2 = roadEdges.ray(cx + dx * t, cz + dz * t, fx, fz, 14); if (Math.abs(c2 - curb) > 0.4) { ok = false; break; } }
            if (!ok) continue;
            const off = curb + 0.35 + L / 2, x = cx + fx * off, z = cz + fz * off;
            for (const [a, b] of [[-L / 2, -HW], [-L / 2, HW], [L / 2, -HW], [L / 2, HW], [0, 0], [L / 2 + 1.2, 0], [L / 2 + 1.2, -HW], [L / 2 + 1.2, HW]]) {
              const qx = x + fx * a - fz * b, qz = z + fz * a + fx * b;
              if (!inWalk(qx, qz) || inRoad(qx, qz) || inBuilding(qx, qz)) { ok = false; break; }
            }
            if (!ok || nearCar(x, z, 2.3)) continue;
            if (collider) { probe.x = x; probe.z = z; if (collider.resolve(probe, 1.3)) continue; }
            const heading = Math.atan2(fx, -fz) + (hash(x, z, 9) - 0.5) * 0.08 + (hash(x, z, 10) < 0.25 ? Math.PI : 0);
            const c = { x, z, heading, kind, color: kindColor(CAR_COLORS[Math.floor(hash(x, z, 7) * CAR_COLORS.length)], kind), bat: true };
            if (avoid && (c.x - avoid.x) ** 2 + (c.z - avoid.z) ** 2 < avoid.r * avoid.r) continue;
            addCar(c); break;
          }
          continue;
        }
        const sides = wid >= 2 * DEPTH + FREE + 0.4 ? [1, -1] : [side0];
        for (const sd of sides) {
          if (hash(cx, cz, 15 + sd) > dens) continue;
          const curb = sd > 0 ? dR : dL;
          // bordillo recto a lo ancho de la plaza
          let ok = true;
          for (const t of [-SLOT / 2, 0, SLOT / 2]) { const c2 = roadEdges.ray(cx + dx * t, cz + dz * t, nx * sd, nz * sd, 14); if (Math.abs(c2 - curb) > 0.4) { ok = false; break; } }
          if (!ok) continue;
          const off = sd * (curb - DEPTH / 2 - 0.05), x = cx + nx * off, z = cz + nz * off;
          // el coche: eje a lo largo de la normal (morro hacia el bordillo)
          const fx = nx * sd, fz = nz * sd;
          for (const [a, b] of [[-L / 2, -HW], [-L / 2, HW], [L / 2, -HW], [L / 2, HW], [0, 0]]) {
            const qx = x + fx * a - fz * b, qz = z + fz * a + fx * b;
            if (!inRoad(qx, qz) || inBuilding(qx, qz)) { ok = false; break; }
          }
          if (!ok) continue;
          // carril libre detrás del coche (hacia el centro de la calle)
          for (const t of [-HW, HW]) for (const w of [0.4, 1.2, 2.0, 2.8, FREE]) {
            const qx = x - fx * (L / 2 + w) + dx * t, qz = z - fz * (L / 2 + w) + dz * t;
            if (!inRoad(qx, qz) || inBuilding(qx, qz)) { ok = false; break; }
          }
          if (!ok || nearCar(x, z, 2.3)) continue;
          if (collider) { probe.x = x; probe.z = z; if (collider.resolve(probe, 1.3)) continue; }
          const heading = Math.atan2(fx, -fz) + (hash(x, z, 9) - 0.5) * 0.08 + (hash(x, z, 10) < 0.25 ? Math.PI : 0);   // alguno, de culo
          const c = { x: x + fx * (hash(x, z, 8) - 0.5) * 0.3, z: z + fz * (hash(x, z, 8) - 0.5) * 0.3, heading, kind, color: kindColor(CAR_COLORS[Math.floor(hash(x, z, 7) * CAR_COLORS.length)], kind), bat: true };
          if (avoid && (c.x - avoid.x) ** 2 + (c.z - avoid.z) ** 2 < avoid.r * avoid.r) continue;
          addCar(c);
        }
      }
      carry = s - len;
    }
  }
  const STEP = 5.6;                                   // plaza de aparcamiento en línea
  // fichas de calle (censo): si aún no se han indexado, se indexan aquí (lectura síncrona ya en caché)
  if (!town.streetSpec) { try { streetSpecs(town); } catch (e) { /* sin fichas */ } }
  for (const r of roads) {
    const ri = town.roads.indexOf(r), SP = town.streetSpec;   // ficha de la calle (censo): aparcamiento real
    const pk0 = SP?.specOf?.(ri, r.p[0][0], r.p[0][1])?.parking;
    if (pk0 === 'bateria') { batteryRoad(r, ri); continue; }
    const sp0 = SP?.byRoad?.[ri] || null, zone = sp0?.zone || SP?.zoneOf?.[ri] || null;
    // el «línea» que pone el perfil de zona (sin ficha propia) no basta para llenar accesos y vías de servicio
    if (r.k !== 'residential' && !((pk0 === 'linea' || pk0 === 'línea') && !sp0?.fromZone)) continue;
    const seed = hash(r.p[0][0], r.p[0][1], 1);
    if (seed < 0.12 && !pk0) continue;                // alguna calle sin coches (si no hay ficha)
    // ocupación: la ficha dice si se aparca (línea / ninguno), no cuánto. Con perfil de zona (resto.json), la
    // densidad sale del tipo de zona: urbanizaciones de chalets / pareados con cochera, casi vacías; adosados sin
    // cochera, más llenas; sin zona (casco, ensanche, Las Lomas), la de siempre
    const zd = zone ? ZONE_PARK[zone] ?? ZONE_PARK_KIND.mixto : null;
    const density = zd ? zd[0] + (zd[1] - zd[0]) * hash(r.p[0][0], r.p[0][1], 2) : 0.35 + 0.35 * hash(r.p[0][0], r.p[0][1], 2);
    let carry = STEP * hash(r.p[0][0], r.p[0][1], 3);
    for (let i = 0; i + 1 < r.p.length; i++) {
      const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1];
      const len = Math.hypot(bx - ax, bz - az); if (len < 1e-3) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len, nx = -dz, nz = dx;
      let s = carry;
      for (; s < len; s += STEP) {
        const cx = ax + dx * s, cz = az + dz * s;
        if (!inRoad(cx, cz) || nearJunction(cx, cz, 13)) continue;
        if (SP) { const pk = SP.specOf?.(ri, cx, cz)?.parking; if (pk === 'ninguno') continue; }
        const kind = setKind(cx, cz);
        // bordillos a ambos lados
        const dR = roadEdges.ray(cx, cz, nx, nz, 9), dL = roadEdges.ray(cx, cz, -nx, -nz, 9);
        const wid = dR + dL; if (wid < 5.4 || wid > 13) continue;
        // lados: en calles estrechas solo uno (fijo por calle), en anchas los dos
        const sides = wid >= 8.6 ? [1, -1] : [hash(r.p[0][0], r.p[0][1], 4) < 0.5 ? 1 : -1];
        for (const sd of sides) {
          if (hash(cx, cz, 5 + sd) > density) continue;
          const curb = sd > 0 ? dR : dL;
          const off = sd * (curb - HW - 0.22);
          const x = cx + nx * off, z = cz + nz * off;
          // el bordillo debe ser recto a lo largo del coche (sin vados ni esquinas)
          let ok = true;
          for (const t of [-L / 2, -L / 4, L / 4, L / 2]) {
            const qx = cx + dx * t, qz = cz + dz * t;
            const c2 = roadEdges.ray(qx, qz, nx * sd, nz * sd, 9);
            if (Math.abs(c2 - curb) > 0.45) { ok = false; break; }
          }
          if (!ok) continue;
          // esquinas del coche: dentro de la calzada y fuera de edificios
          for (const [a, b] of [[-L / 2, -HW], [-L / 2, HW], [L / 2, -HW], [L / 2, HW], [0, 0]]) {
            const qx = x + dx * a + nx * b, qz = z + dz * a + nz * b;
            if (!inRoad(qx, qz) || inBuilding(qx, qz)) { ok = false; break; }
          }
          if (!ok) continue;
          // ancho libre junto al coche: al menos 3 m de calzada sin edificios hacia el centro de la calle
          for (const t of [-L / 2, 0, L / 2]) {
            for (const w of [0.4, 1.2, 2.0, 2.8, 3.1]) {
              const qx = x + dx * t - nx * sd * (HW + w), qz = z + dz * t - nz * sd * (HW + w);
              if (!inRoad(qx, qz) || inBuilding(qx, qz)) { ok = false; break; }
            }
            if (!ok) break;
          }
          if (!ok || nearCar(x, z, Math.max(5.0, L / 2 + 2.75))) continue;
          if (collider) { probe.x = x; probe.z = z; if (collider.resolve(probe, 1.3)) continue; }
          // en el sentido de la marcha del carril (derecha) o, en calles de un sentido, el de la vía
          let heading = Math.atan2(dx, -dz);
          if (!r.ow && sd < 0) heading += Math.PI;
          heading += (hash(x, z, 9) - 0.5) * 0.05;
          const c = { x: x + dx * (hash(x, z, 8) - 0.5) * 0.5, z: z + dz * (hash(x, z, 8) - 0.5) * 0.5, heading, kind, color: kindColor(CAR_COLORS[Math.floor(hash(x, z, 7) * CAR_COLORS.length)], kind) };
          if (avoid && (c.x - avoid.x) ** 2 + (c.z - avoid.z) ** 2 < avoid.r * avoid.r) continue;   // hueco libre donde aparece el coche del jugador
          addCar(c);
        }
      }
      carry = s - len;
    }
  }

  // Mallas: una maestra de poses (invisible, una instancia por coche: fisica.js la mueve por índice de coche) y la
  // vista compactada (abajo), con una InstancedMesh por tipología, nivel de detalle y material.
  const N = placed.length;
  const segs = [];
  if (N) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const tiny = new THREE.BufferGeometry(); tiny.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
    const master = new THREE.InstancedMesh(tiny, new THREE.MeshBasicMaterial(), N); master.name = 'parked-cars-poses'; master.visible = false;
    placed.forEach((c, i) => {
      const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), rx = -fz, rz = fx;
      const hF = groundHeight(c.x + fx * 1.3, c.z + fz * 1.3), hB = groundHeight(c.x - fx * 1.3, c.z - fz * 1.3);
      const hR = groundHeight(c.x + rx * 0.75, c.z + rz * 0.75), hL = groundHeight(c.x - rx * 0.75, c.z - rz * 0.75);
      e.set(Math.atan2(hF - hB, 2.6), -c.heading, -Math.atan2(hR - hL, 1.5), 'YXZ'); q.setFromEuler(e);
      pos.set(c.x, (hF + hB + hR + hL) / 4 - 0.02, c.z);
      // contorno para colisión (rectángulo algo redondeado: 8 lados), con las medidas de su tipología
      const d = CAR_KINDS[c.kind]?.dims || CAR_DIMS;
      const hl = d.length / 2 + 0.05, hw = d.width / 2 + 0.03, ch = 0.35;
      const P = [[-hw + ch, -hl], [hw - ch, -hl], [hw, -hl + ch], [hw, hl - ch], [hw - ch, hl], [-hw + ch, hl], [-hw, hl - ch], [-hw, -hl + ch]]
        .map(([a, b]) => [c.x + rx * a - fx * b, c.z + rz * a - fz * b]);
      // cada segmento lleva el índice del coche (body) y su pose: makeCollider los agrupa en un cuerpo móvil
      // que src/systems/fisica.js puede desplazar (coches empujables)
      const ci = segs.length / 8 | 0;
      for (let k = 0; k < P.length; k++) { const A = P[k], B = P[(k + 1) % P.length], s = [A[0], A[1], B[0], B[1]]; s.body = 'parked' + ci; if (!k) s.pose = [c.x, c.z, c.heading]; segs.push(s); }
      c.y = pos.y; c.pitch0 = e.x; c.roll0 = e.z; c.ki = KINDS.indexOf(c.kind);
      master.setMatrixAt(i, m4.compose(pos, q, one));
    });
    group.add(master);
  }
  group.userData.count = N;
  group.userData.cars = placed;            // {x,z,heading,color,kind,y}: la física los reconoce por s.body = 'parked'+índice
  return { group, segs, cars: placed, update: N ? makeParkedView(group, placed, opt.lod) : () => {} };
}

// Vista compactada: solo los coches a menos de R m de la cámara, copiados de la malla maestra de poses cuando la
// cámara se mueve o la física mueve algún coche (versión del búfer). Cerca (< PARK_NEAR) con detalle 1 (lunas con
// interior, matrículas); lejos, detalle 0 (menos triángulos y dos mallas por tipología).
// Distancias por calidad (src/lod.js: lod.aparcados y lod.aparcadosCerca; se leen en cada actualización, así que
// cambiar de calidad en marcha se nota al momento). Sin tabla, las de antes. Sombra: solo la capa cercana.
const PARK_R = 480, PARK_CELL = 100, PARK_NEAR = 70;
function makeParkedView(group, cars, lod = null) {
  const master = group.children.find(o => o.isInstancedMesh);
  const view = new THREE.Group(); view.name = 'parked-cars-cerca'; group.add(view);
  const cells = new Map();
  cars.forEach((c, i) => { const k = Math.floor(c.x / PARK_CELL) * 100003 + Math.floor(c.z / PARK_CELL); let a = cells.get(k); if (!a) cells.set(k, a = []); a.push(i); });
  // capas: [tipología][lod] → { parts, meshes, cap, sel }; las plantillas se crean la primera vez que hacen falta
  const layers = KINDS.map(k => [0, 1].map(lod => ({ kind: k, det: lod ? 0 : 1, parts: null, meshes: [], cap: 0, sel: [] })));
  const alloc = (Ly, n) => {
    if (!Ly.parts) Ly.parts = carTemplate(Ly.kind, Ly.det);
    for (const m of Ly.meshes) { m.removeFromParent(); m.dispose(); }
    Ly.cap = Math.max(16, Math.ceil(n * 1.3));
    Ly.meshes = Ly.parts.map(p => {
      const m = new THREE.InstancedMesh(p.geo, p.mat, Ly.cap); m.name = 'parked-cars-vista';
      if (p.paint) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Ly.cap * 3), 3);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = Ly.det === 1 && !p.mat.transparent; m.receiveShadow = p.paint; m.count = 0; m.userData.paint = p.paint;
      view.add(m); return m;
    });
  };
  let lx = 1e9, lz = 1e9, ver = -1, lsig = '';
  const col = new THREE.Color();
  return function update(x, z) {
    const v = master.instanceMatrix.version;
    const RR = lod?.aparcados ?? PARK_R, NR = Math.min(RR, lod?.aparcadosCerca ?? PARK_NEAR), sig = RR + '|' + NR;
    if ((x - lx) ** 2 + (z - lz) ** 2 < 100 && v === ver && sig === lsig) return;
    lx = x; lz = z; ver = v; lsig = sig;
    for (const K of layers) for (const Ly of K) Ly.sel.length = 0;
    const R2 = RR * RR, N2 = NR * NR;
    for (let i = Math.floor((x - RR) / PARK_CELL); i <= Math.floor((x + RR) / PARK_CELL); i++) for (let j = Math.floor((z - RR) / PARK_CELL); j <= Math.floor((z + RR) / PARK_CELL); j++) {
      const a = cells.get(i * 100003 + j); if (a) for (const id of a) { const c = cars[id], d2 = (c.x - x) ** 2 + (c.z - z) ** 2; if (d2 < R2) layers[c.ki < 0 ? 0 : c.ki][d2 < N2 ? 0 : 1].sel.push(id); }
    }
    const src = master.instanceMatrix.array;
    for (const K of layers) for (const Ly of K) {
      const sel = Ly.sel;
      if (!sel.length && !Ly.meshes.length) continue;
      if (sel.length > Ly.cap || (sel.length < Ly.cap * 0.25 && Ly.cap > 16)) alloc(Ly, sel.length);
      for (const m of Ly.meshes) {
        const dst = m.instanceMatrix.array, dc = m.userData.paint ? m.instanceColor.array : null;
        for (let n = 0; n < sel.length; n++) { const id = sel[n]; dst.set(src.subarray(id * 16, id * 16 + 16), n * 16); if (dc) { col.set(+cars[id].color); dc[n * 3] = col.r; dc[n * 3 + 1] = col.g; dc[n * 3 + 2] = col.b; } }
        m.count = sel.length; m.visible = sel.length > 0;
        m.instanceMatrix.needsUpdate = true; if (dc) m.instanceColor.needsUpdate = true;
        if (sel.length) m.computeBoundingSphere();
      }
    }
  };
}
