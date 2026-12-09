// Vida en el pueblo: vecinos que pasean por aceras y plazas, y tráfico por la red de calles.
// Sistema enchufable: init(ctx) → { update(dt), pedestrians, vehicles, on(evento, fn) }
// Eventos: 'honk' {x,z,vehicle}, 'crash' {x,z,speed,strength,vehicle}, 'pedHit' {x,z,speed,ped}, 'panic' {x,z}.
// Escala con el mapa: la rejilla de usos y los grafos se precalculan una vez (≈0,3–0,5 s en 2,4 km), pero solo
// se simulan y dibujan ~64 peatones y 16 vehículos alrededor del jugador (aparecen fuera de cámara).
// De noche (ctx.ambience.night > 0.6) se recogen casi todos los peatones.
// Convención: x = Este, z = Sur, heading 0 = norte (-z), positivo hacia el este.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as Models from '../models.js';
import { pointInPoly } from '../collide.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
function mulberry(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ======================================================================= rejilla de usos
// 0 = privado/fuera, 1 = acera o plaza, 2 = calzada, 3 = edificio, 4 = fuente u obstáculo
const RES = 0.5;
function makeRaster(town) {
  const H = town.meta.half, N = Math.ceil(2 * H / RES), g = new Uint8Array(N * N);
  function fill(rings, code, keep) {
    const rows = new Map();
    for (const ring of rings) for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n]; if (a[1] === b[1]) continue;
      const z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
      const j0 = Math.max(0, Math.ceil((z0 + H) / RES - 0.5)), j1 = Math.min(N - 1, Math.ceil((z1 + H) / RES - 0.5) - 1);
      for (let j = j0; j <= j1; j++) {
        const zc = -H + (j + 0.5) * RES, x = a[0] + (b[0] - a[0]) * (zc - a[1]) / (b[1] - a[1]);
        let L = rows.get(j); if (!L) rows.set(j, L = []); L.push(x);
      }
    }
    for (const [j, L] of rows) {
      L.sort((p, q) => p - q);
      for (let k = 0; k + 1 < L.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((L[k] + H) / RES - 0.5)), i1 = Math.min(N - 1, Math.ceil((L[k + 1] + H) / RES - 0.5) - 1);
        for (let i = i0; i <= i1; i++) { const o = j * N + i; if (!keep || !keep(g[o])) g[o] = code; }
      }
    }
  }
  for (const s of town.sidewalks || []) fill([s.p, ...(s.h || [])], 1);
  for (const s of town.roadway || []) fill([s.p, ...(s.h || [])], 2);
  for (const b of town.buildings) for (const p of b.parts) if (p.f > 0 && p.p.length > 2) fill([p.p], 3);
  for (const a of town.areas || []) if (a.k === 'fountain' && a.p.length > 2) fill([a.p], 4);
  for (const p of town.pools || []) { const r = p.p || p; if (Array.isArray(r) && r.length > 2 && Array.isArray(r[0])) fill([r], 4, c => c === 0); }
  const at = (x, z) => {
    const i = Math.floor((x + H) / RES), j = Math.floor((z + H) / RES);
    return i < 0 || j < 0 || i >= N || j >= N ? 0 : g[j * N + i];
  };
  // calles sin calzada/aceras dibujadas (zonas del mapa aún sin ese detalle): calzada y aceras
  // "virtuales" a lo largo del eje, solo sobre celdas vacías
  const WIDTH = { secondary: 7, tertiary: 6.5, residential: 5.5, unclassified: 5, living_street: 4.5, secondary_link: 6, tertiary_link: 5.5, service: 3.5, pedestrian: 3, footway: 1.8, path: 1.5 };
  function strip(a, b, half, code, keepOuter) {
    const x0 = Math.min(a[0], b[0]) - half, x1 = Math.max(a[0], b[0]) + half, z0 = Math.min(a[1], b[1]) - half, z1 = Math.max(a[1], b[1]) + half;
    const i0 = Math.max(0, Math.floor((x0 + H) / RES)), i1 = Math.min(N - 1, Math.floor((x1 + H) / RES));
    const j0 = Math.max(0, Math.floor((z0 + H) / RES)), j1 = Math.min(N - 1, Math.floor((z1 + H) / RES));
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const o = j * N + i; if (g[o] !== 0) continue;
      const x = -H + (i + 0.5) * RES, z = -H + (j + 0.5) * RES;
      let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      if ((x - a[0] - dx * t) ** 2 + (z - a[1] - dz * t) ** 2 < half * half) g[o] = code;
    }
  }
  const vsegs = [];
  for (const r of town.roads || []) {
    const w = WIDTH[r.k]; if (!w || r.p.length < 2) continue;
    const foot = w < 3.2;
    for (let k = 0; k + 1 < r.p.length; k++) {
      const a = r.p[k], b = r.p[k + 1];
      if (Math.max(Math.abs(a[0]), Math.abs(a[1]), Math.abs(b[0]), Math.abs(b[1])) > H) continue;
      // solo donde el eje cae en terreno sin clasificar
      if (at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) !== 0 && at(a[0], a[1]) !== 0) continue;
      strip(a, b, w / 2, foot ? 1 : 2);
      if (!foot && r.k !== 'service') vsegs.push([a, b, w]);
    }
  }
  for (const [a, b, w] of vsegs) strip(a, b, w / 2 + 1.8, 1);
  const virt = vsegs.length;
  // recorre el segmento: devuelve false si toca algún código prohibido; cuenta muestras de calzada
  function los(ax, az, bx, bz, maxRoad, max0 = 1) {
    const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 0.3));
    let road = 0, zero = 0;
    for (let k = 0; k <= n; k++) {
      const t = k / n, c = at(ax + (bx - ax) * t, az + (bz - az) * t);
      if (c === 3 || c === 4) return false;
      if (c === 0 && ++zero > max0) return false;
      if (c === 2 && ++road > maxRoad) return false;
    }
    return true;
  }
  return { at, los, N, H, virt };
}

class Grid {
  constructor(cell) { this.c = cell; this.m = new Map(); }
  key(i, j) { return i * 100003 + j; }
  add(o) { const k = this.key(Math.floor(o.x / this.c), Math.floor(o.z / this.c)); let L = this.m.get(k); if (!L) this.m.set(k, L = []); L.push(o); }
  near(x, z, r, out = []) {
    out.length = 0; const c = this.c;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
      const L = this.m.get(this.key(i, j)); if (!L) continue;
      for (const o of L) if ((o.x - x) ** 2 + (o.z - z) ** 2 < r * r) out.push(o);
    }
    return out;
  }
  clear() { this.m.clear(); }
}

// muestreo aleatorio cerca de un punto (escala con el tamaño del mapa: solo mira celdas cercanas)
class Buckets {
  constructor(cell = 40) { this.c = cell; this.m = new Map(); }
  add(x, z, item) { const k = Math.floor(x / this.c) * 100003 + Math.floor(z / this.c); let L = this.m.get(k); if (!L) this.m.set(k, L = []); L.push(item); }
  // devuelve un elemento al azar cuya posición (pos(item)) esté entre minD y maxD de (x,z), o null
  sample(x, z, minD, maxD, rand, pos, ok, tries = 40) {
    const c = this.c, cells = [];
    const i0 = Math.floor((x - maxD) / c), i1 = Math.floor((x + maxD) / c), j0 = Math.floor((z - maxD) / c), j1 = Math.floor((z + maxD) / c);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const L = this.m.get(i * 100003 + j); if (!L) continue;
      const cx = (i + 0.5) * c - x, cz = (j + 0.5) * c - z, d = Math.hypot(cx, cz);
      if (d < maxD + c * 0.71 && d > minD - c * 0.71) cells.push(L);
    }
    if (!cells.length) return null;
    for (let t = 0; t < tries; t++) {
      const L = cells[Math.floor(rand() * cells.length)], it = L[Math.floor(rand() * L.length)], p = pos(it);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d >= minD && d <= maxD && (!ok || ok(it, d, t))) return it;
    }
    return null;
  }
}

// remuestreo de una polilínea cada ≤ step metros (con tangentes)
function resample(pts, step) {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], L = Math.hypot(bx - ax, bz - az);
    if (L < 1e-3) continue;
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) out.push({ x: ax + (bx - ax) * k / n, z: az + (bz - az) * k / n });
  }
  const l = pts[pts.length - 1]; out.push({ x: l[0], z: l[1] });
  for (let i = 0; i < out.length; i++) {
    const a = out[Math.max(0, i - 1)], b = out[Math.min(out.length - 1, i + 1)], L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    out[i].dx = (b.x - a.x) / L; out[i].dz = (b.z - a.z) / L;
  }
  return out;
}

// ======================================================================= grafo peatonal
function buildPedGraph(town, R, collider) {
  const nodes = [], grid = new Grid(6);
  const probe = { x: 0, z: 0 };
  function addNode(x, z, tag) {
    if (R.at(x, z) !== 1) return null;
    const near = grid.near(x, z, 1.6); if (near.length) return near[0];
    probe.x = x; probe.z = z;
    if (collider.resolve(probe, 0.45) && Math.hypot(probe.x - x, probe.z - z) > 0.3) return null;
    if (R.at(probe.x, probe.z) !== 1) return null;
    const n = { id: nodes.length, x: probe.x, z: probe.z, adj: [], tag };
    nodes.push(n); grid.add(n); return n;
  }
  const linked = (a, b) => a.adj.some(e => e.n === b);
  function link(a, b, cross = false) { if (!a || !b || a === b || linked(a, b)) return; a.adj.push({ n: b, cross }); b.adj.push({ n: a, cross }); }
  const crossPois = (town.pois || []).filter(p => p.k === 'crossing').map(p => ({ x: p.p[0], z: p.p[1] }));

  for (const r of town.roads) {
    if (r.p.length < 2) continue;
    const S = resample(r.p, 7);
    const side = { '1': [], '-1': [] };
    S.forEach((s, k) => {
      const c0 = R.at(s.x, s.z);
      if (c0 === 1) { const n = addNode(s.x, s.z, 'foot'); side['1'][k] = side['-1'][k] = n; return; }
      for (const sg of [1, -1]) {
        const nx = -s.dz * sg, nz = s.dx * sg;        // sg=1: derecha
        let tc = -1, te = -1;
        for (let t = 0.25; t < 16; t += 0.5) {
          const c = R.at(s.x + nx * t, s.z + nz * t);
          if (tc < 0) { if (c === 1) tc = t; else if (c === 3 || c === 4 || (c === 0 && t > 1.5)) break; }
          else if (c !== 1 || t > tc + 7) { te = t; break; }
        }
        if (tc < 0) { side[sg][k] = null; continue; }
        if (te < 0) te = tc + 7;
        const t = tc + clamp((te - tc) * 0.5, 0.3, 1.2);
        side[sg][k] = addNode(s.x + nx * t, s.z + nz * t, 'walk');
      }
    });
    for (const sg of ['1', '-1']) {
      const L = side[sg];
      for (let k = 0; k + 1 < S.length; k++) {
        const a = L[k], b = L[k + 1];
        if (a && b && R.los(a.x, a.z, b.x, b.z, 2)) link(a, b);
      }
    }
    // pasos de peatones: cerca de los extremos, en pasos marcados y alguno a mitad de manzana
    for (let k = 0; k < S.length; k++) {
      const a = side['1'][k], b = side['-1'][k];
      if (!a || !b || a === b) continue;
      const atEnd = k === 1 || k === S.length - 2;
      const marked = crossPois.some(p => (p.x - S[k].x) ** 2 + (p.z - S[k].z) ** 2 < 64);
      if (!(atEnd || marked || k % 11 === 5)) continue;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < 3 || d > 24) continue;
      if (R.los(a.x, a.z, b.x, b.z, 999, 2)) link(a, b, true);
    }
  }
  // interiores de plazas, parques y zonas peatonales
  for (const a of town.areas || []) {
    if (!['plaza', 'park', 'playground', 'garden', 'pedestrian'].includes(a.k) || a.p.length < 3) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const q of a.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    const sp = a.k === 'plaza' ? 5 : 7;
    for (let x = Math.ceil(x0 / sp) * sp; x <= x1; x += sp) for (let z = Math.ceil(z0 / sp) * sp; z <= z1; z += sp) {
      if (!pointInPoly(x, z, a.p)) continue;
      let ok = true;
      for (const [ox, oz] of [[0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]]) if (R.at(x + ox, z + oz) !== 1) { ok = false; break; }
      if (ok) addNode(x, z, a.k === 'plaza' ? 'plaza' : 'park');
    }
  }
  // uniones en esquinas y con las plazas
  const near = [];
  for (const n of nodes) {
    grid.near(n.x, n.z, 9.5, near);
    near.sort((p, q) => ((p.x - n.x) ** 2 + (p.z - n.z) ** 2) - ((q.x - n.x) ** 2 + (q.z - n.z) ** 2));
    let added = 0;
    for (const m of near) {
      if (m === n || linked(n, m)) continue;
      if (R.los(n.x, n.z, m.x, m.z, 1)) { link(n, m); if (++added >= 3) break; }
    }
  }
  // componentes conexas: solo valen las grandes
  const comp = new Int32Array(nodes.length).fill(-1); let nc = 0; const sizes = [];
  for (const n of nodes) {
    if (comp[n.id] >= 0) continue;
    const st = [n]; comp[n.id] = nc; let sz = 0;
    while (st.length) { const u = st.pop(); sz++; for (const e of u.adj) if (comp[e.n.id] < 0) { comp[e.n.id] = nc; st.push(e.n); } }
    sizes.push(sz); nc++;
  }
  for (const n of nodes) n.ok = sizes[comp[n.id]] >= 12 && n.adj.length > 0;
  const good = nodes.filter(n => n.ok);
  const goodGrid = new Grid(8); good.forEach(n => goodGrid.add(n));
  const buckets = new Buckets(40); good.forEach(n => buckets.add(n.x, n.z, n));
  return { nodes, good, grid: goodGrid, buckets };
}

// ======================================================================= grafo vial
const DRIVE = new Set(['residential', 'tertiary', 'secondary', 'unclassified', 'living_street', 'tertiary_link', 'secondary_link']);
function buildRoadGraph(town, R, collider) {
  const roads = town.roads.filter(r => DRIVE.has(r.k) && r.p.length > 1);
  const key = p => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
  const use = new Map();
  for (const r of roads) for (const k of new Set(r.p.map(key))) use.set(k, (use.get(k) || 0) + 1);
  const nodes = new Map();
  const node = p => { const k = key(p); let n = nodes.get(k); if (!n) nodes.set(k, n = { k, x: p[0], z: p[1], edges: [], out: [], inn: [] }); return n; };
  const edges = [];
  for (const r of roads) {
    let cur = [r.p[0]];
    for (let i = 1; i < r.p.length; i++) {
      cur.push(r.p[i]);
      if (i === r.p.length - 1 || use.get(key(r.p[i])) > 1) {
        if (cur.length > 1) {
          const a = node(cur[0]), b = node(cur[cur.length - 1]);
          let len = 0; for (let j = 1; j < cur.length; j++) len += Math.hypot(cur[j][0] - cur[j - 1][0], cur[j][1] - cur[j - 1][1]);
          const add = (pts, a, b, len) => { const e = { a, b, pts, k: r.k, ow: r.ow, len, name: r.n }; edges.push(e); a.edges.push(e); b.edges.push(e); };
          if (len > 0.5 && a !== b) add(cur, a, b, len);
          else if (a === b && cur.length > 3) {                 // anillo cerrado: partirlo en dos
            const m = cur.length >> 1, mid = node(cur[m]);
            add(cur.slice(0, m + 1), a, mid, len / 2); add(cur.slice(m), mid, b, len / 2);
          }
        }
        cur = [r.p[i]];
      }
    }
  }
  // fuera fondos de saco (sin sitio para dar la vuelta): poda iterativa de nodos de grado 1
  for (let changed = true; changed;) {
    changed = false;
    for (let i = edges.length - 1; i >= 0; i--) {
      const e = edges[i];
      if (e.a.edges.length > 1 && e.b.edges.length > 1) continue;
      edges.splice(i, 1); changed = true;
      for (const n of [e.a, e.b]) n.edges.splice(n.edges.indexOf(e), 1);
    }
  }
  // carriles dirigidos con desplazamiento a la derecha según el ancho real de la calzada
  const lanes = [];
  const probe = { x: 0, z: 0 };
  const dropped = [];
  function makeLane(e, fwd) {
    const raw = fwd ? e.pts : e.pts.slice().reverse();
    const from = fwd ? e.a : e.b, to = fwd ? e.b : e.a;
    const S = resample(raw, 3);
    const offs = S.map(s => {
      const rx = -s.dz, rz = s.dx;
      let dR = 0, dL = 0;
      for (let t = 0.25; t < 10; t += 0.5) { if (R.at(s.x + rx * t, s.z + rz * t) !== 2) break; dR = t; }
      for (let t = 0.25; t < 10; t += 0.5) { if (R.at(s.x - rx * t, s.z - rz * t) !== 2) break; dL = t; }
      if (dR + dL < 2) return 0;
      const mid = (dR - dL) / 2, w = dR + dL;
      return e.ow ? mid : mid + clamp(w / 4, 1.0, 1.9);
    });
    // suavizado del desplazamiento
    const sm = offs.map((_, i) => { let s = 0, n = 0; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < offs.length) { s += offs[j]; n++; } return s / n; });
    let pts = S.map((s, i) => ({ x: s.x - s.dz * sm[i], z: s.z + s.dx * sm[i] }));
    // apartarse de coches aparcados y muros
    for (let it = 0; it < 3; it++) {
      for (const p of pts) { probe.x = p.x; probe.z = p.z; if (collider.resolve(probe, 1.05)) { p.x = probe.x; p.z = probe.z; } }
      pts = pts.map((p, i) => {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        return { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 };
      });
    }
    // coche aparcado invadiendo el carril (p. ej. en un cruce): buscar hueco lateral y rodearlo
    let shifted = false;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]; probe.x = p.x; probe.z = p.z;
      if (!collider.resolve(probe, 1.0)) continue;
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], d = norm(b.x - a.x, b.z - a.z);
      for (const o of [0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 2.5, -2.5, 3, -3]) {
        const x = p.x - d.z * o, z = p.z + d.x * o; probe.x = x; probe.z = z;
        if (R.at(x, z) === 2 && !collider.resolve(probe, 1.0)) { p.x = x; p.z = z; shifted = true; break; }
      }
    }
    if (shifted) pts = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      return { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 };
    });
    for (const p of pts) { probe.x = p.x; probe.z = p.z; if (collider.resolve(probe, 0.95)) { p.x = probe.x; p.z = probe.z; } }
    // recorte en los cruces para dejar sitio a las curvas de enlace
    const trimAt = (end) => {
      const n = end ? to : from; if (n.edges.length < 2) return 0;
      return Math.min(4.5, e.len * 0.3);
    };
    const t0 = trimAt(false), t1 = trimAt(true);
    pts = trimPolyline(pts, t0, t1);
    if (pts.length < 2) return null;
    // carril obstruido (tapia, coche aparcado en medio, edificio): se descarta
    for (let i = 0; i + 1 < pts.length; i++) {
      const L = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z), n = Math.max(1, Math.ceil(L));
      for (let k = 0; k < n; k++) {
        const x = lerp(pts[i].x, pts[i + 1].x, k / n), z = lerp(pts[i].z, pts[i + 1].z, k / n);
        probe.x = x; probe.z = z; collider.resolve(probe, 0.75);
        const c = R.at(x, z);
        if (Math.hypot(probe.x - x, probe.z - z) > 0.3 || c === 3 || c === 4) { dropped.push([+x.toFixed(1), +z.toFixed(1), c, +Math.hypot(probe.x - x, probe.z - z).toFixed(2), e.name, e.k]); return null; }
      }
    }
    let s = 0; pts[0].s = 0;
    for (let i = 1; i < pts.length; i++) { s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); pts[i].s = s; }
    const L = pts.length;
    const d0 = norm(pts[1].x - pts[0].x, pts[1].z - pts[0].z), d1 = norm(pts[L - 1].x - pts[L - 2].x, pts[L - 1].z - pts[L - 2].z);
    const lane = { id: lanes.length, e, fwd, from, to, pts, len: s, d0, d1, next: [], vmax: e.k === 'residential' || e.k === 'living_street' ? 7.5 : 10.5 };
    lanes.push(lane); from.out.push(lane); to.inn.push(lane);
    return lane;
  }
  for (const e of edges) { makeLane(e, true); if (!e.ow) makeLane(e, false); }
  for (const l of lanes) {
    // nunca media vuelta; además, nada de giros imposibles (> ~150°)
    l.next = l.to.out.filter(o => o.e !== l.e && l.d1.x * o.d0.x + l.d1.z * o.d0.z > -0.85);
  }
  // nos quedamos con la mayor componente fuertemente conexa (Kosaraju)
  const n = lanes.length, order = [], seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (seen[i]) continue;
    const st = [[i, 0]]; seen[i] = 1;
    while (st.length) {
      const top = st[st.length - 1], l = lanes[top[0]];
      if (top[1] < l.next.length) { const m = l.next[top[1]++].id; if (!seen[m]) { seen[m] = 1; st.push([m, 0]); } }
      else { order.push(top[0]); st.pop(); }
    }
  }
  const prev = lanes.map(() => []); lanes.forEach(l => l.next.forEach(m => prev[m.id].push(l.id)));
  const comp = new Int32Array(n).fill(-1); let nc = 0; const sizes = [];
  for (let k = n - 1; k >= 0; k--) {
    const i = order[k]; if (comp[i] >= 0) continue;
    const st = [i]; comp[i] = nc; let sz = 0;
    while (st.length) { const u = st.pop(); sz += lanes[u].len; for (const v of prev[u]) if (comp[v] < 0) { comp[v] = nc; st.push(v); } }
    sizes.push(sz); nc++;
  }
  const best = sizes.indexOf(Math.max(...sizes));
  const live = lanes.filter(l => comp[l.id] === best);
  for (const l of live) l.next = l.next.filter(m => comp[m.id] === best);
  for (const nd of nodes.values()) nd.deg = nd.edges.length;
  if (dropped.length) console.info(`npc: ${dropped.length} carriles descartados por obstáculos`);
  const buckets = new Buckets(40);
  for (const l of live) for (let i = 0; i + 1 < l.pts.length; i += 2) if (l.len - l.pts[i].s > 6) buckets.add(l.pts[i].x, l.pts[i].z, { lane: l, i });
  return { lanes: live, nodes, edges, buckets, dropped };
}
function norm(x, z) { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }
function trimPolyline(pts, a, b) {
  let total = 0; for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  if (a + b > total - 1) { const k = (total - 1) / Math.max(a + b, 1e-3); a *= k; b *= k; }
  const at = d => {
    let s = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      if (s + l >= d) { const t = (d - s) / (l || 1); return { i, p: { x: lerp(pts[i - 1].x, pts[i].x, t), z: lerp(pts[i - 1].z, pts[i].z, t) } }; }
      s += l;
    }
    return { i: pts.length - 1, p: { ...pts[pts.length - 1] } };
  };
  const A = at(Math.max(0, a)), B = at(Math.max(0, total - b));
  const out = [A.p];
  for (let i = A.i; i < B.i; i++) out.push({ x: pts[i].x, z: pts[i].z });
  out.push(B.p);
  return out.filter((p, i) => i === 0 || Math.hypot(p.x - out[i - 1].x, p.z - out[i - 1].z) > 0.05);
}

// ======================================================================= modelos de peatón (instanciados)
function personGeos(THREE) {
  const bake = (g, f) => { f(g); return g; };
  const T = (g, x, y, z) => g.translate(x, y, z);
  const pelvis = bake(new THREE.CylinderGeometry(0.15, 0.135, 0.2, 8), g => { g.scale(1, 1, 0.7); T(g, 0, 0.02, 0); });
  const chest = bake(new THREE.CylinderGeometry(0.2, 0.15, 0.5, 8, 1), g => { T(g, 0, 0.25, 0); g.scale(1, 1, 0.62); });
  const sh = bake(new THREE.SphereGeometry(0.2, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), g => { g.scale(1, 0.35, 0.62); T(g, 0, 0.5, 0); });
  const torso = mergeGeometries([chest.toNonIndexed(), sh.toNonIndexed()]);
  const head = mergeGeometries([
    bake(new THREE.SphereGeometry(0.105, 10, 8), g => { g.scale(0.92, 1.12, 1); T(g, 0, 0.1, 0); }).toNonIndexed(),
    bake(new THREE.ConeGeometry(0.018, 0.04, 4), g => { g.rotateX(-Math.PI / 2); T(g, 0, 0.09, -0.105); }).toNonIndexed(),
    bake(new THREE.CylinderGeometry(0.05, 0.055, 0.12, 6), g => T(g, 0, -0.04, 0)).toNonIndexed(),
  ]);
  const cap = () => bake(new THREE.SphereGeometry(0.112, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), g => { g.rotateX(-0.25); g.scale(0.95, 1.1, 1.04); T(g, 0, 0.115, 0.008); });
  const hairShort = cap();
  const hairLong = mergeGeometries([cap().toNonIndexed(), bake(new THREE.BoxGeometry(0.2, 0.26, 0.07), g => T(g, 0, 0.02, 0.075)).toNonIndexed()]);
  // moño de señora mayor
  const hairBun = mergeGeometries([cap().toNonIndexed(), bake(new THREE.SphereGeometry(0.05, 8, 6), g => T(g, 0, 0.16, 0.09)).toNonIndexed()]);
  const limb = bake(new THREE.CylinderGeometry(1, 0.8, 1, 7, 1), g => T(g, 0, -0.47, 0));
  const foot = bake(new THREE.BoxGeometry(0.095, 0.07, 0.25), g => T(g, 0, -0.035, -0.06));
  const skirt = bake(new THREE.CylinderGeometry(0.16, 0.25, 0.55, 10, 1, true), g => T(g, 0, -0.2, 0));
  const cane = bake(new THREE.CylinderGeometry(0.013, 0.013, 0.88, 5), g => T(g, 0, 0.44, 0));
  return { pelvis, torso, head, hairShort, hairLong, hairBun, limb, foot, skirt, cane };
}

const SKIN = [0xe0b090, 0xd2a07a, 0xc98f68, 0xb57a52, 0x9a6440, 0x7a4c30, 0xe8c0a0];
const SHIRT = [0xf2f2ee, 0x2f6b8f, 0xb3261e, 0x3f7a3a, 0xe0c040, 0x222326, 0x8a5aa8, 0xe07b39, 0x6fa8dc, 0xd88aa0, 0x5b6b7a, 0x9c8a6a, 0xf0e2c8, 0x1f3f78];
const PANTS = [0x2b3a5a, 0x1d2230, 0x3a4a6a, 0x5a5048, 0xc8b898, 0x444448, 0x6a7a8a, 0x2a2a2a];
const HAIR = [0x1a120c, 0x2a1c12, 0x3a2614, 0x5a3a1c, 0x8a6a3a, 0xc8a060];
const GREY = [0xb8b4ae, 0xd8d6d2, 0x8a8682, 0xeeeeea];
const SHOES = [0x2a2522, 0x111111, 0xeeeeee, 0x6a4a30, 0x3a3a50];

// ======================================================================= vehículos (instanciados)
function templateFromGroup(THREE, grp, skip) {
  grp.updateMatrixWorld(true);
  const byMat = new Map();
  grp.traverse(o => {
    if (!o.isMesh) return;
    for (let p = o; p; p = p.parent) if (skip.has(p)) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    let L = byMat.get(o.material); if (!L) byMat.set(o.material, L = []); L.push(g);
  });
  return [...byMat].map(([mat, gs]) => ({ mat, geo: mergeGeometries(gs) }));
}

function vehicleTemplates(THREE) {
  const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.45 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1b252e, roughness: 0.08, metalness: 0.6 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.75 });
  const head = new THREE.MeshStandardMaterial({ color: 0xf2f0e6, emissive: 0xfff4d0, emissiveIntensity: 0.3, roughness: 0.2 });   // se enciende de noche
  const tail = new THREE.MeshBasicMaterial({ color: 0xffffff });         // color por instancia (freno)
  const misc = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, vertexColors: true });
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const T = {};
  // ---- utilitario (modelo de models.js, fusionado por material y sin ruedas)
  let carParts = null;
  try {
    if (Models.makeCar && Models.carMaterials) {
      const mats = Models.carMaterials(0xffffff);
      const car = Models.makeCar(0xffffff, { materials: mats });
      const skip = new Set((car.userData.wheels || []).map(w => w.pivot));
      carParts = templateFromGroup(THREE, car, skip).map(p => {
        let mat = p.mat;
        if (mat === mats.paint) mat = paint; else if (mat === mats.tail) mat = tail; else if (mat === mats.head) mat = head;
        else if (mat === mats.glass) mat = glass; else if (mat === mats.trim || mat === mats.rev) mat = trim;
        return { mat, geo: p.geo };
      });
    }
  } catch (e) { console.warn('npc: makeCar', e); carParts = null; }
  if (!carParts) {
    carParts = [
      { mat: paint, geo: mergeGeometries([box(1.76, 0.6, 4.0, 0, 0.6, 0), box(1.6, 0.5, 2.0, 0, 1.15, 0.3)]) },
      { mat: glass, geo: box(1.62, 0.42, 1.9, 0, 1.17, 0.3) },
      { mat: trim, geo: mergeGeometries([box(1.78, 0.18, 0.16, 0, 0.34, -2.02), box(1.78, 0.18, 0.16, 0, 0.34, 2.02)]) },
      { mat: head, geo: mergeGeometries([box(0.36, 0.12, 0.06, -0.6, 0.67, -2.02), box(0.36, 0.12, 0.06, 0.6, 0.67, -2.02)]) },
      { mat: tail, geo: mergeGeometries([box(0.28, 0.2, 0.06, -0.7, 0.8, 2.02), box(0.28, 0.2, 0.06, 0.7, 0.8, 2.02)]) },
    ];
  }
  const CD = Models.CAR_DIMS || { length: 4.05, width: 1.76, wheelBase: 2.55, track: 1.5, wheelR: 0.31 };
  T.car = {
    parts: carParts, halfL: CD.length / 2, halfW: CD.width / 2, wheelR: CD.wheelR, wheelW: 0.2, wheelBase: CD.wheelBase,
    wheels: [[-CD.track / 2, -1.27, 1], [CD.track / 2, -1.27, 1], [-CD.track / 2, 1.28, 0], [CD.track / 2, 1.28, 0]],
    circles: [[1.3, 0.92], [0, 0.92], [-1.3, 0.92]], vf: 1, colors: Models.CAR_COLORS || [0xb3261e, 0xe9ebec, 0x1f3f78, 0x8d9296, 0x1d1f22, 0x2f5d3a, 0xc9a15a],
  };
  // ---- furgoneta de reparto (genérica, sin rótulos)
  {
    const L = 4.95, W = 1.96, R = 0.33, fz = -1.6, rz = 1.45;
    const body = [box(W, 1.5, 3.6, 0, 1.45, 0.62), box(W, 0.75, 1.35, 0, 0.92, -1.8), box(W - 0.06, 0.5, 0.9, 0, 1.5, -1.45)];
    const hood = new THREE.BoxGeometry(W - 0.04, 0.12, 0.95).rotateX(0.32).translate(0, 1.33, -2.12);
    T.van = {
      parts: [
        { mat: paint, geo: mergeGeometries([...body, hood]) },
        { mat: glass, geo: mergeGeometries([new THREE.BoxGeometry(W - 0.14, 0.62, 0.06).rotateX(-0.5).translate(0, 1.62, -1.95), box(W + 0.02, 0.45, 0.8, 0, 1.6, -1.42)]) },
        { mat: trim, geo: mergeGeometries([box(W + 0.04, 0.26, 0.18, 0, 0.42, -2.45), box(W + 0.04, 0.26, 0.18, 0, 0.42, 2.45), box(W + 0.02, 0.18, 4.2, 0, 0.38, 0.1), box(0.9, 0.18, 0.04, 0, 0.78, -2.48), box(0.02, 1.3, 0.02, 0, 1.4, 2.43)]) },
        { mat: head, geo: mergeGeometries([box(0.3, 0.14, 0.05, -0.68, 0.98, -2.48), box(0.3, 0.14, 0.05, 0.68, 0.98, -2.48)]) },
        { mat: tail, geo: mergeGeometries([box(0.16, 0.36, 0.05, -0.86, 1.0, 2.44), box(0.16, 0.36, 0.05, 0.86, 1.0, 2.44)]) },
      ],
      halfL: L / 2, halfW: W / 2, wheelR: R, wheelW: 0.22, wheelBase: rz - fz,
      wheels: [[-0.84, fz, 1], [0.84, fz, 1], [-0.84, rz, 0], [0.84, rz, 0]],
      circles: [[1.75, 1.02], [0.6, 1.02], [-0.6, 1.02], [-1.75, 1.02]], vf: 0.88, colors: [0xf2f2f0, 0xeeeeea, 0xe8e2d0, 0x9aa4ae, 0xf4d030],
    };
  }
  // ---- ciclomotor con conductor (casco del color de la moto)
  {
    const vc = (g, hex) => { g = g.toNonIndexed(); const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
    const cyl = (r0, r1, l, x, y, z, rx = 0) => new THREE.CylinderGeometry(r0, r1, l, 7).rotateX(rx).translate(x, y, z);
    const paintG = mergeGeometries([
      box(0.36, 0.5, 0.18, 0, 0.62, -0.5).rotateX(0), box(0.4, 0.32, 0.7, 0, 0.55, 0.35), box(0.3, 0.12, 0.55, 0, 0.3, -0.1),
      new THREE.SphereGeometry(0.15, 10, 8).scale(1, 1.05, 1.1).translate(0, 1.6, 0.12),
    ].map(g => g.toNonIndexed()));
    const jacket = 0x3a4a5a, jeans = 0x2b3a5a;
    const miscG = mergeGeometries([
      vc(box(0.28, 0.08, 0.5, 0, 0.76, 0.32), 0x1a1a1a),                    // asiento
      vc(cyl(0.02, 0.02, 0.62, 0, 0.98, -0.52, 0).rotateZ(Math.PI / 2), 0x333333), // manillar
      vc(cyl(0.025, 0.025, 0.7, 0, 0.62, -0.58, -0.35), 0x444444),           // horquilla
      vc(box(0.12, 0.1, 0.06, 0, 0.88, -0.62), 0xfff2d0),                    // faro
      vc(box(0.3, 0.48, 0.2, 0, 1.12, 0.28).rotateX(0), jacket),             // tronco
      vc(box(0.3, 0.12, 0.46, 0, 0.83, 0.12), jeans),                        // muslos
      vc(box(0.26, 0.38, 0.12, 0, 0.55, -0.15), jeans),                      // espinillas
      vc(box(0.1, 0.1, 0.48, -0.17, 1.15, -0.2).rotateX(0.25), jacket), vc(box(0.1, 0.1, 0.48, 0.17, 1.15, -0.2).rotateX(0.25), jacket),
      vc(box(0.12, 0.13, 0.08, 0, 1.5, -0.03), 0x1b252e),                    // visera
      vc(box(0.18, 0.08, 0.06, 0, 0.62, 0.72), 0x8a0a0a),                    // piloto
    ]);
    T.moto = {
      parts: [{ mat: paint, geo: paintG }, { mat: misc, geo: miscG }],
      halfL: 0.95, halfW: 0.38, wheelR: 0.24, wheelW: 0.1, wheelBase: 1.25,
      wheels: [[0, -0.66, 1], [0, 0.6, 0]], circles: [[0.45, 0.45], [-0.45, 0.45]], vf: 0.78, moto: true,
      colors: [0xb3261e, 0x2f6b8f, 0xe9ebec, 0x1d1f22, 0x3f7a3a, 0xe0c040],
    };
  }
  // ruedas compartidas: neumático y llanta (eje x, radio 1, ancho 1)
  const tireG = new THREE.CylinderGeometry(1, 1, 1, 14, 1).rotateZ(Math.PI / 2);
  const rimG = mergeGeometries([
    new THREE.CylinderGeometry(0.62, 0.62, 1.03, 9, 1).rotateZ(Math.PI / 2).toNonIndexed(),
    ...[0, 1, 2].map(k => new THREE.BoxGeometry(1.05, 1.1, 0.16).rotateX(k * Math.PI / 3).toNonIndexed()),
  ]);
  const tireM = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.95 });
  const rimM = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.35, metalness: 0.7 });
  return { T, tireG, rimG, tireM, rimM, tail, paint, head };
}

// ======================================================================= sistema
export function init(ctx) {
  const { THREE, scene, camera, town, terrain, player, collider } = ctx;
  const t0 = performance.now();
  const rand = mulberry(20240611);
  const pick = a => a[Math.floor(rand() * a.length)];
  const R = makeRaster(town);
  const PG = buildPedGraph(town, R, collider);
  const RG = buildRoadGraph(town, R, collider);
  const listeners = {};
  const emit = (name, d) => { for (const fn of listeners[name] || []) { try { fn(d); } catch (e) { console.warn(e); } } };
  const ps = player.state;
  const _nb = [], _nn = [], _dir = new THREE.Vector3();
  let simT = 0;                                  // reloj de simulación (s)

  // ------------------------------------------------------------ peatones: mallas instanciadas
  const MAXP = 64;
  const G = personGeos(THREE);
  const pedMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  const mk = (geo, n, name) => {
    const m = new THREE.InstancedMesh(geo, pedMat, n); m.name = 'npc-' + name;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = true; m.receiveShadow = false;
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    const z = new THREE.Matrix4().makeScale(0, 0, 0); for (let i = 0; i < n; i++) m.setMatrixAt(i, z);
    scene.add(m); return m;
  };
  const IM = {
    pelvis: mk(G.pelvis, MAXP, 'pelvis'), torso: mk(G.torso, MAXP, 'torso'), head: mk(G.head, MAXP, 'head'),
    hairS: mk(G.hairShort, MAXP, 'hairS'), hairL: mk(G.hairLong, MAXP, 'hairL'), hairB: mk(G.hairBun, MAXP, 'hairB'),
    limb: mk(G.limb, MAXP * 8, 'limb'), foot: mk(G.foot, MAXP * 2, 'foot'), skirt: mk(G.skirt, MAXP, 'skirt'), cane: mk(G.cane, MAXP, 'cane'),
  };
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  const col = new THREE.Color();

  function makeLook(kind) {
    const elder = kind === 'elder' || (kind !== 'young' && rand() < 0.2);
    const female = rand() < 0.5;
    const L = {
      elder, female, scale: elder ? lerp(0.9, 1.0, rand()) : lerp(0.92, 1.08, rand()) * (female ? 0.96 : 1.0),
      skin: pick(SKIN), shirt: pick(SHIRT), pants: pick(PANTS), shoe: pick(SHOES),
      hair: elder ? pick(GREY) : pick(HAIR), hairStyle: 0, skirt: false, shorts: false, longSleeve: rand() < 0.3, cane: false,
      speed: elder ? lerp(0.75, 1.0, rand()) : lerp(1.15, 1.55, rand()),
    };
    if (kind === 'teen') { L.scale *= 0.86; L.speed *= 1.1; }
    if (female) { L.hairStyle = elder ? 2 : rand() < 0.75 ? 1 : 0; L.skirt = rand() < (elder ? 0.7 : 0.3); }
    else L.hairStyle = elder && rand() < 0.35 ? -1 : 0;
    if (!elder && !L.skirt && rand() < 0.25) L.shorts = true;
    if (elder) { L.cane = rand() < 0.5; if (female && L.skirt && rand() < 0.5) { L.shirt = 0x1c1c1e; L.pants = 0x1c1c1e; } L.longSleeve = rand() < 0.6; }
    return L;
  }
  function applyLook(i, L) {
    const c = v => col.setHex(v);
    IM.pelvis.setColorAt(i, c(L.skirt ? L.pants : L.pants)); IM.torso.setColorAt(i, c(L.shirt)); IM.head.setColorAt(i, c(L.skin));
    IM.hairS.setColorAt(i, c(L.hair)); IM.hairL.setColorAt(i, c(L.hair)); IM.hairB.setColorAt(i, c(L.hair));
    IM.skirt.setColorAt(i, c(L.pants)); IM.cane.setColorAt(i, c(0x5a3a20));
    const legU = L.skirt ? (L.elder ? 0x3a3030 : L.skin) : L.pants, legL = L.skirt || L.shorts ? (L.elder && L.skirt ? 0x3a3030 : L.skin) : L.pants;
    const armL = L.longSleeve ? L.shirt : L.skin;
    // orden de miembros: muslo I, espinilla I, muslo D, espinilla D, brazo I, antebrazo I, brazo D, antebrazo D
    [legU, legL, legU, legL, L.shirt, armL, L.shirt, armL].forEach((v, k) => IM.limb.setColorAt(i * 8 + k, c(v)));
    IM.foot.setColorAt(i * 2, c(L.shoe)); IM.foot.setColorAt(i * 2 + 1, c(L.shoe));
    for (const m of Object.values(IM)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  // ------------------------------------------------------------ peatones: estado
  const peds = [];
  const plazaA = (town.areas || []).find(a => a.k === 'plaza' && /andaluc/i.test(a.n || ''));
  const nearPed = new Grid(4);
  function nearestNode(x, z, needLos = true) {
    // candidatos por distancia creciente; como mucho 12 pruebas de visibilidad
    for (const r of [10, 25, 60]) {
      const L = PG.grid.near(x, z, r, _nn);
      if (!L.length) continue;
      L.sort((a, b) => ((a.x - x) ** 2 + (a.z - z) ** 2) - ((b.x - x) ** 2 + (b.z - z) ** 2));
      if (!needLos) return L[0];
      for (let k = 0; k < L.length && k < 12; k++) if (R.los(x, z, L[k].x, L[k].z, 40, 3)) return L[k];
    }
    return null;
  }
  function newPed(role, kind) {
    const i = peds.length;
    const p = {
      i, role, look: makeLook(kind), x: 0, z: 0, y: 0, h: 0, v: 0, state: role === 'walk' ? 'walk' : role, timer: 0,
      from: null, to: null, prev: null, cross: false, lane: (rand() - 0.5) * 0.7, active: false,
      t: rand() * 10, amp: 0, run: 0, home: null, talk: 0, talkT: rand() * 3, headYaw: 0, headT: rand() * 5,
      fall: null, pitch: 0, roll: 0, lift: 0, spin: 0, stuckT: 0, lastD: 1e9, fleeX: 0, fleeZ: 0, wait: 0, gest: rand() * 6,
      nightKeep: rand() < 0.22,
    };
    applyLook(i, p.look);
    peds.push(p); return p;
  }
  function placeWalker(p, minD, maxD, initial) {
    const cx = ps.x, cz = ps.z;
    const fx = Math.sin(ps.camYaw ?? 0), fz = -Math.cos(ps.camYaw ?? 0);
    {
      const n = PG.buckets.sample(cx, cz, minD, maxD, rand, q => q, (n, d, tries) =>
        !(!initial && d < 120 && ((n.x - cx) * fx + (n.z - cz) * fz) / d > -0.1 && tries < 30 && visible(n.x, n.z)) &&   // fuera de la vista
        !nearPed.near(n.x, n.z, 2, _nb).length);
      if (!n) return false;
      p.from = null; p.prev = null; p.to = n; p.x = n.x + (rand() - 0.5); p.z = n.z + (rand() - 0.5);
      chooseNext(p, n); p.from = n; p.x = n.x; p.z = n.z;
      if (p.to) { p.h = Math.atan2(p.to.x - p.x, -(p.to.z - p.z)); if (initial) { const t = rand() * 0.8; p.x = lerp(n.x, p.to.x, t); p.z = lerp(n.z, p.to.z, t); } }
      p.state = 'walk'; p.v = p.look.speed; p.active = true; p.fall = null; p.pitch = p.roll = p.lift = 0;
      return true;
    }
    return false;
  }
  function chooseNext(p, at) {
    const opts = at.adj.filter(e => e.n.ok && e.n !== p.prev);
    const list = opts.length ? opts : at.adj.filter(e => e.n.ok);
    if (!list.length) { p.to = null; return; }
    // los cruces se toman con menos frecuencia
    let tot = 0; const w = list.map(e => { const v = e.cross ? 0.45 : 1; tot += v; return v; });
    let r = rand() * tot, k = 0; for (; k < list.length - 1; k++) { r -= w[k]; if (r <= 0) break; }
    const e = list[k];
    p.prev = at; p.from = at; p.to = e.n; p.cross = e.cross;
    if (e.cross) { p.state = 'wait'; p.wait = 0; }
  }

  // reparto: caminantes, grupos charlando en la Plaza de Andalucía y gente sentada en bancos
  const statics = [];
  if (plazaA) {
    const groups = [3, 2, 4, 3];
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const q of plazaA.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    const centers = [];
    for (let tries = 0; tries < 400 && centers.length < groups.length; tries++) {
      const x = lerp(x0, x1, rand()), z = lerp(z0, z1, rand());
      if (!pointInPoly(x, z, plazaA.p)) continue;
      let ok = true;
      for (let a = 0; a < 6.28 && ok; a += 0.5) for (const rr of [0.8, 1.6, 2.4]) if (R.at(x + Math.cos(a) * rr, z + Math.sin(a) * rr) !== 1) { ok = false; break; }
      if (!ok || centers.some(c => Math.hypot(c.x - x, c.z - z) < 9)) continue;
      const pr = { x, z }; if (collider.resolve(pr, 2.0)) continue;
      centers.push({ x, z });
    }
    centers.forEach((c, gi) => {
      const n = groups[gi], a0 = rand() * 6.28;
      for (let k = 0; k < n; k++) {
        const a = a0 + k / n * Math.PI * 2 + (rand() - 0.5) * 0.4, r = n === 2 ? 0.5 : 0.62 + rand() * 0.1;
        const p = newPed('chat', k === 0 && rand() < 0.5 ? 'elder' : (rand() < 0.15 ? 'teen' : 'adult'));
        const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
        p.home = { x, z, h: Math.atan2(c.x - x, -(c.z - z)), cx: c.x, cz: c.z };
        statics.push(p);
      }
    });
  }
  // gente sentada en bancos: los bancos se leen de las mallas instanciadas del mobiliario (que solo
  // contienen los cercanos a la cámara), así que se van descubriendo según se recorre el pueblo
  const benchSeen = new Map(), benchB = new Buckets(40);
  const _m4 = new THREE.Matrix4(), _bp = new THREE.Vector3(), _bq = new THREE.Quaternion(), _bs = new THREE.Vector3(), _be = new THREE.Euler();
  function scanBenches() {
    for (const name of ['benches', 'street-banco']) {
      const m = scene.getObjectByName(name); if (!m?.isInstancedMesh) continue;
      for (let i = 0; i < m.count; i++) {
        m.getMatrixAt(i, _m4); _m4.decompose(_bp, _bq, _bs);
        const k = Math.round(_bp.x * 2) * 100003 + Math.round(_bp.z * 2);
        if (benchSeen.has(k) || _bs.x < 0.5) continue;
        _be.setFromQuaternion(_bq, 'YXZ');
        const b = { x: _bp.x, z: _bp.z, yaw: _be.y, occ: 0 };
        benchSeen.set(k, b); benchB.add(b.x, b.z, b);
      }
    }
  }
  function seat(p, initial) {
    const cx = ps.mode === 'coche' ? ps.car.x : ps.x, cz = ps.mode === 'coche' ? ps.car.z : ps.z;
    const b = benchB.sample(cx, cz, initial ? 0 : 25, 75, rand, q => q, (b, d, t) => b.occ < 2 && (initial || !visible(b.x, b.z, 0.15)), 25);
    if (!b) return false;
    // el banco mira a +z local: sentado con la cadera hacia el respaldo
    const h = Math.PI - b.yaw, fx = Math.sin(h), fz = -Math.cos(h), rx = -fz, rz = fx;
    const o = b.occ ? -Math.sign(b.side || 1) * 0.42 : (b.side = rand() < 0.5 ? 0.4 : -0.4) * (rand() < 0.5 ? 1 : 0.2);
    b.occ++;
    p.home = { x: b.x + rx * o - fx * 0.1, z: b.z + rz * o - fz * 0.1, h, b };
    p.x = p.home.x; p.z = p.home.z; p.h = h; p.state = 'sit'; p.active = true; p.fall = null; p.pitch = p.roll = p.lift = p.spin = 0;
    return true;
  }
  function unseat(p) { if (p.home?.b) p.home.b.occ = Math.max(0, p.home.b.occ - 1); p.home = null; if (p.active) hidePed(p); p.active = false; }
  scanBenches();
  for (let k = 0; k < 10; k++) newPed('sit', rand() < 0.55 ? 'elder' : 'adult');
  while (peds.length < MAXP) newPed('walk', rand() < 0.12 ? 'teen' : 'adult');
  for (const p of statics) { p.x = p.home.x; p.z = p.home.z; p.h = p.home.h; p.state = p.role; p.active = true; }
  for (const p of peds) if (p.role === 'sit') seat(p, true);
  nearPed.clear(); for (const p of peds) if (p.active) nearPed.add(p);
  for (const p of peds) if (p.role === 'walk') { if (!placeWalker(p, 0, 150, true)) p.active = false; nearPed.add(p); }

  // ------------------------------------------------------------ vehículos
  const VT = vehicleTemplates(THREE);
  const vehicles = [];
  const fleet = [...Array(12).fill('car'), 'van', 'van', 'moto', 'moto'];
  const vMeshes = {};
  for (const type of ['car', 'van', 'moto']) {
    const n = fleet.filter(f => f === type).length, tp = VT.T[type];
    vMeshes[type] = tp.parts.map(p => {
      const m = new THREE.InstancedMesh(p.geo, p.mat, n); m.name = 'npc-veh-' + type;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = true; m.receiveShadow = p.mat === VT.paint;
      for (let i = 0; i < n; i++) { m.setMatrixAt(i, ZERO); m.setColorAt(i, col.setHex(0xffffff)); }
      scene.add(m); return m;
    });
  }
  const NW = fleet.reduce((s, f) => s + VT.T[f].wheels.length, 0);
  const tires = new THREE.InstancedMesh(VT.tireG, VT.tireM, NW), rims = new THREE.InstancedMesh(VT.rimG, VT.rimM, NW);
  for (const m of [tires, rims]) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = true; for (let i = 0; i < NW; i++) m.setMatrixAt(i, ZERO); scene.add(m); m.name = 'npc-wheels'; }
  {
    let wi = 0; const cnt = { car: 0, van: 0, moto: 0 };
    fleet.forEach((type, id) => {
      const tp = VT.T[type];
      const v = {
        id, type, tp, slot: cnt[type]++, wheel0: wi, x: 0, z: 0, y: 0, h: 0, v: 0, yawRate: 0, steer: 0, spin: 0, pitch: 0, roll: 0,
        P: [], k: 0, s: 0, J: [], lane: null, last: null, active: false, braking: false, blockT: 0, honkCD: 0, stun: 0, ghost: 0,
        drv: lerp(0.85, 1.1, rand()), color: pick(tp.colors), halfL: tp.halfL, halfW: tp.halfW, limit: '',
        off: 0, offT: 0, passS: 0, waitT: 0, lockWait: 0, stall: 0,
      };
      wi += tp.wheels.length;
      vMeshes[type].forEach(m => { if (m.material === VT.paint) m.setColorAt(v.slot, col.setHex(v.color)); });
      vehicles.push(v);
    });
    for (const ms of Object.values(vMeshes)) for (const m of ms) m.instanceColor.needsUpdate = true;
  }
  // charco de luz de los faros (un solo draw call, aditivo, solo de noche)
  const beamTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 128; const g = cv.getContext('2d');
    g.setTransform(1, 0, 0, 2.3, 0, 0);                  // elipse alargada hacia delante
    const gr = g.createRadialGradient(32, 50, 2, 32, 50, 31);
    gr.addColorStop(0, 'rgba(255,240,200,1)'); gr.addColorStop(0.5, 'rgba(255,232,185,0.4)'); gr.addColorStop(1, 'rgba(255,230,180,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, fog: true });
  const beams = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), beamMat, vehicles.length);
  beams.name = 'npc-beams'; beams.frustumCulled = false; beams.renderOrder = 2; beams.visible = false;
  for (let i = 0; i < vehicles.length; i++) beams.setMatrixAt(i, ZERO);
  scene.add(beams);
  const locks = new Map();     // nodo de cruce → { v, t }

  function pathAppend(v, lane) {
    const P = v.P; let s = P.length ? P[P.length - 1].s : 0;
    const push = (x, z) => { const l = P[P.length - 1]; if (l) { const d = Math.hypot(x - l.x, z - l.z); if (d < 0.05) return; s += d; } P.push({ x, z, s }); };
    if (v.last) {
      // curva de enlace (Bézier cúbica) entre el final del carril anterior y el inicio del nuevo
      const a = v.last.pts[v.last.pts.length - 1], b = lane.pts[0], d0 = v.last.d1, d1 = lane.d0;
      const dist = Math.hypot(b.x - a.x, b.z - a.z), k = dist * 0.42;
      const c1x = a.x + d0.x * k, c1z = a.z + d0.z * k, c2x = b.x - d1.x * k, c2z = b.z - d1.z * k;
      const n = Math.max(2, Math.ceil(dist / 1.5)), sJ = s + dist / 2;
      for (let i = 1; i < n; i++) {
        const t = i / n, u = 1 - t;
        push(u * u * u * a.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * b.x, u * u * u * a.z + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * b.z);
      }
      if (lane.from.deg >= 3) v.J.push({ s: sJ, node: lane.from, held: false });
    }
    for (const p of lane.pts) push(p.x, p.z);
    v.last = lane;
  }
  function pathExtend(v) {
    while (v.P[v.P.length - 1].s - v.s < 70) {
      let nx = v.last.next; if (!nx.length) break;
      // evitar calles cortadas (p. ej. por el coche del jugador mal aparcado)
      if (nx.some(l => l.closed > simT)) { const open = nx.filter(l => !(l.closed > simT)); if (open.length) nx = open; }
      const straight = nx.filter(l => l.d0.x * v.last.d1.x + l.d0.z * v.last.d1.z > 0.7);
      const pickL = straight.length && rand() < 0.45 ? pick(straight) : pick(nx);
      pathAppend(v, pickL);
    }
    // descartar lo ya recorrido
    let cut = 0; while (cut < v.k - 1 && v.P[cut + 1].s < v.s - 8) cut++;
    if (cut > 0) { v.P.splice(0, cut); v.k -= cut; }
    while (v.J.length && v.J[0].s < v.s - 9) { const j = v.J.shift(); const L = locks.get(j.node); if (L && L.v === v) locks.delete(j.node); }
  }
  function pointAt(v, s, out) {
    const P = v.P; let i = Math.max(0, v.k);
    while (i < P.length - 2 && P[i + 1].s < s) i++;
    const a = P[i], b = P[Math.min(i + 1, P.length - 1)], L = b.s - a.s || 1, t = clamp((s - a.s) / L, 0, 1.5);
    out.x = a.x + (b.x - a.x) * t; out.z = a.z + (b.z - a.z) * t; out.dx = (b.x - a.x) / L; out.dz = (b.z - a.z) / L;
    return out;
  }
  function visible(x, z, margin = 0) {
    const dx = x - camera.position.x, dz = z - camera.position.z, d = Math.hypot(dx, dz) || 1;
    camera.getWorldDirection(_dir);
    const fl = Math.hypot(_dir.x, _dir.z) || 1;
    return (dx * _dir.x + dz * _dir.z) / (d * fl) > 0.35 - margin && d < 260;
  }
  function spawnVehicle(v, minD, maxD, initial) {
    const cx = ps.mode === 'coche' ? ps.car.x : ps.x, cz = ps.mode === 'coche' ? ps.car.z : ps.z;
    {
      const it = RG.buckets.sample(cx, cz, minD, maxD, rand, q => q.lane.pts[q.i], (q, d, tries) => {
        const p = q.lane.pts[q.i];
        if (!initial && tries < 30 && visible(p.x, p.z)) return false;
        if (vehicles.some(o => o !== v && o.active && Math.hypot(o.x - p.x, o.z - p.z) < 16)) return false;
        return Math.hypot(ps.car.x - p.x, ps.car.z - p.z) > 10 && Math.hypot(ps.x - p.x, ps.z - p.z) > 8;
      }, 60);
      if (!it) return false;
      const lane = it.lane, i = it.i, p = lane.pts[i];
      v.P = []; v.J = []; v.last = null; v.k = 0;
      for (const [n, l] of locks) if (l.v === v) locks.delete(n);
      const sub = { ...lane, pts: lane.pts.slice(i) };
      pathAppend(v, sub); v.last = lane;
      v.s = 0; v.x = p.x; v.z = p.z;
      const q = lane.pts[i + 1]; v.h = Math.atan2(q.x - p.x, -(q.z - p.z));
      v.v = initial ? lane.vmax * 0.6 : lane.vmax * 0.8; v.vmax = lane.vmax; v.active = true; v.stun = 0; v.blockT = 0; v.ghost = 0;
      v.off = v.offT = v.waitT = v.lockWait = v.stall = 0;
      v.y = terrain.height(v.x, v.z);
      pathExtend(v);
      return true;
    }
    return false;
  }
  for (const v of vehicles) spawnVehicle(v, 0, 190, true);

  // ------------------------------------------------------------ utilidades de composición de matrices
  const mR = new THREE.Matrix4(), mH = new THREE.Matrix4(), mS = new THREE.Matrix4(), mJ = new THREE.Matrix4(), mJ2 = new THREE.Matrix4(), mJ3 = new THREE.Matrix4(), mL = new THREE.Matrix4(), mD = new THREE.Matrix4();
  const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
  const loc = (x, y, z, rx, ry, rz, order = 'XYZ') => { _e.set(rx, ry, rz, order); _q.setFromEuler(_e); return mL.compose(_p.set(x, y, z), _q, ONE); };
  const child = (out, parent, x, y, z, rx, ry, rz) => out.multiplyMatrices(parent, loc(x, y, z, rx, ry, rz));
  const draw = (mesh, idx, m, sx, sy, sz) => { mD.copy(m); if (sx !== undefined) mD.scale(_s.set(sx, sy, sz)); mesh.setMatrixAt(idx, mD); };

  // pose por peatón
  const P0 = { hipsY: 0.94, hipYaw: 0, hipRoll: 0, spX: 0, spY: 0, hdX: 0, hdY: 0, leg: [[0, 0, 0, 0], [0, 0, 0, 0]], arm: [[0, 0, 0], [0, 0, 0]] };
  function walkPose(p, speed, dt) {
    const L = p.look, P = P0;
    const run = clamp((speed - 3) / 3, 0, 1), amp = clamp(speed / (L.elder ? 1.1 : 1.6), 0, 1);
    p.amp += (amp - p.amp) * Math.min(1, dt * 8); p.run += (run - p.run) * Math.min(1, dt * 6);
    const stride = lerp(L.elder ? 1.0 : 1.4, 2.35, p.run) * L.scale;
    p.t += speed > 0.05 ? dt * speed / stride * Math.PI : dt * 1.2;
    const A = p.amp * (L.elder ? 0.7 : 1), Rn = p.run, s = Math.sin(p.t), c = Math.cos(p.t);
    const thighA = A * (0.42 + 0.38 * Rn), kneeA = A * (0.55 + 0.75 * Rn);
    for (let k = 0; k < 2; k++) { const sg = k ? -1 : 1;
      const ss = s * sg, cc = c * sg, lg = P.leg[k];
      lg[0] = thighA * ss + Rn * 0.15 * A; lg[1] = 0;
      lg[2] = -(kneeA * Math.max(0, cc) + 0.08 * A + Rn * 0.35 * A * Math.max(0, -ss));
      lg[3] = -lg[0] - lg[2] * 0.6 + A * 0.25 * Math.max(0, -ss);
    }
    const armA = A * (0.35 + 0.35 * Rn);
    for (let k = 0; k < 2; k++) { const sg = k ? -1 : 1;
      const ar = P.arm[k];
      ar[0] = -armA * s * sg; ar[1] = 0.06; ar[2] = 0.18 + A * 0.15 + Rn * 1.25 + Math.max(0, -s * sg) * 0.25 * A;
    }
    const idle = (1 - A) * Math.sin(p.t * 0.9);
    P.hipsY = 0.94 - A * (0.018 + 0.05 * Rn) * (1 - Math.cos(2 * p.t)) * 0.5 - Rn * 0.04 * A;
    P.hipYaw = A * 0.1 * s; P.hipRoll = A * 0.035 * c; P.spY = -A * 0.16 * s;
    P.spX = -(0.04 * A + 0.2 * Rn * A) + idle * 0.012 - (L.elder ? 0.22 : 0);
    P.hdX = 0.12 * Rn * A + (L.elder ? 0.15 : 0); P.hdY = p.headYaw;
    if (L.cane && Rn < 0.3) { const ar = P.arm[1]; ar[0] = 0.32 + 0.12 * s; ar[2] = 0.35; }
  }
  function sitPose(p) {
    const P = P0;
    P.hipsY = 0.5; P.hipYaw = 0; P.hipRoll = 0; P.spX = 0.08 - (p.look.elder ? 0.12 : 0); P.spY = 0; P.hdX = 0.05; P.hdY = p.headYaw;
    for (let k = 0; k < 2; k++) { const sg = k ? -1 : 1; const lg = P.leg[k]; lg[0] = 1.5; lg[1] = sg * 0.06; lg[2] = -1.45 - (p.i % 3) * 0.08; lg[3] = 0; }
    for (let k = 0; k < 2; k++) { const ar = P.arm[k]; ar[0] = 0.45; ar[1] = 0.12; ar[2] = 0.75; }
  }
  function chatPose(p, dt) {
    walkPose(p, 0, dt);
    const P = P0;
    p.gest += dt * (p.talk ? 5.5 : 1.2);
    if (p.talk) {                                        // gesticula al hablar (muy andaluz)
      const g = Math.sin(p.gest), g2 = Math.sin(p.gest * 0.7 + 1);
      P.arm[0][0] = 0.5 + 0.35 * g; P.arm[0][2] = 1.1 + 0.3 * g2; P.arm[0][1] = 0.25;
      P.arm[1][0] = 0.35 + 0.3 * g2; P.arm[1][2] = 0.9 + 0.35 * g; P.arm[1][1] = 0.2;
      P.hdX += 0.06 * Math.sin(p.gest * 1.3);
    } else if (p.look.cane) { P.arm[1][0] = 0.32; P.arm[1][2] = 0.35; }
    else { P.arm[0][0] = P.arm[1][0] = 0.1; P.arm[0][2] = P.arm[1][2] = 0.5; }
  }
  function downPose(p) {
    const P = P0;
    P.hipsY = 0.94; P.hipYaw = 0; P.hipRoll = 0; P.spX = 0.1; P.spY = 0; P.hdX = -0.3; P.hdY = 0.3;
    const w = Math.sin(p.t * 9) * (p.fall && p.fall.air ? 0.6 : 0.05);    // braceo en el aire
    P.leg[0][0] = 0.3 + w; P.leg[0][1] = 0.35; P.leg[0][2] = -0.4; P.leg[0][3] = 0.2;
    P.leg[1][0] = -0.1 - w; P.leg[1][1] = -0.3; P.leg[1][2] = -0.2; P.leg[1][3] = 0.2;
    P.arm[0][0] = 0.4 + w; P.arm[0][1] = 1.25; P.arm[0][2] = 0.5;
    P.arm[1][0] = -0.3 - w; P.arm[1][1] = 1.1; P.arm[1][2] = 0.4;
  }
  function renderPed(p) {
    const i = p.i, L = p.look, P = P0, sc = L.scale;
    _e.set(p.pitch, -p.h + p.spin, p.roll, 'YXZ'); _q.setFromEuler(_e);
    mR.compose(_p.set(p.x, p.y + p.lift, p.z), _q, _s.set(sc, sc, sc));
    child(mH, mR, 0, P.hipsY, 0, 0, P.hipYaw, P.hipRoll);
    draw(IM.pelvis, i, mH);
    IM.skirt.setMatrixAt(i, L.skirt ? mH : ZERO);
    child(mS, mH, 0, 0.1, 0, P.spX, P.spY, 0);
    draw(IM.torso, i, mS);
    child(mJ, mS, 0, 0.64, 0, P.hdX, P.hdY, 0);
    draw(IM.head, i, mJ);
    IM.hairS.setMatrixAt(i, L.hairStyle === 0 ? mJ : ZERO);
    IM.hairL.setMatrixAt(i, L.hairStyle === 1 ? mJ : ZERO);
    IM.hairB.setMatrixAt(i, L.hairStyle === 2 ? mJ : ZERO);
    for (let k = 0; k < 2; k++) {
      const sg = k ? 1 : -1, lg = P.leg[k], ar = P.arm[k];
      child(mJ, mH, sg * 0.09, 0, 0, lg[0], 0, sg * lg[1]);
      draw(IM.limb, i * 8 + k * 2, mJ, 0.075, 0.47, 0.075);
      child(mJ2, mJ, 0, -0.45, 0, lg[2], 0, 0);
      draw(IM.limb, i * 8 + k * 2 + 1, mJ2, 0.056, 0.44, 0.056);
      child(mJ3, mJ2, 0, -0.42, 0, lg[3], 0, 0);
      draw(IM.foot, i * 2 + k, mJ3);
      child(mJ, mS, sg * 0.215, 0.47, 0, ar[0], 0, sg * ar[1]);
      draw(IM.limb, i * 8 + 4 + k * 2, mJ, 0.05, 0.3, 0.05);
      child(mJ2, mJ, 0, -0.29, 0, ar[2], 0, 0);
      draw(IM.limb, i * 8 + 5 + k * 2, mJ2, 0.04, 0.31, 0.04);
    }
    if (L.cane && (p.state === 'walk' || p.state === 'wait' || p.state === 'return' || p.state === 'chat' || p.state === 'idle')) {
      const sw = p.state === 'walk' ? Math.sin(p.t) * 0.12 : 0;
      child(mJ, mR, 0.3, 0, -0.22 - sw, -0.05 + sw * 0.5, 0, 0.04);
      IM.cane.setMatrixAt(i, mJ);
    } else if (L.cane && p.state === 'sit') {
      child(mJ, mR, 0.42, 0, -0.28, -0.25, 0, -0.15); IM.cane.setMatrixAt(i, mJ);
    } else IM.cane.setMatrixAt(i, ZERO);
  }
  function hidePed(p) {
    const i = p.i;
    for (const k of ['pelvis', 'torso', 'head', 'hairS', 'hairL', 'hairB', 'skirt', 'cane']) IM[k].setMatrixAt(i, ZERO);
    for (let k = 0; k < 8; k++) IM.limb.setMatrixAt(i * 8 + k, ZERO);
    IM.foot.setMatrixAt(i * 2, ZERO); IM.foot.setMatrixAt(i * 2 + 1, ZERO);
  }

  // ------------------------------------------------------------ peatones: comportamiento
  const probe = { x: 0, z: 0 };
  const movers = [];                       // vehículos en movimiento (incluye el del jugador)
  function knock(p, vx, vz, speed) {
    const sp = Math.hypot(vx, vz) || 1;
    p.fall = { vx: vx * 0.55 + (rand() - 0.5), vz: vz * 0.55 + (rand() - 0.5), vy: clamp(2.2 + speed * 0.28, 2.5, 7.5), air: true, side: rand() < 0.5 ? 1 : -1, spinV: (rand() - 0.5) * 14, t: 0 };
    p.state = 'down'; p.timer = 0; p.h = Math.atan2(-vx / sp, vz / sp);     // de espaldas al golpe
    emit('pedHit', { x: p.x, z: p.z, speed, ped: p });
  }
  function resume(p) {
    p.pitch = p.roll = p.lift = 0; p.spin = 0; p.fall = null;
    if (p.role === 'walk') {
      const n = nearestNode(p.x, p.z);
      if (!n) { p.active = false; hidePed(p); return; }
      p.prev = null; p.from = null; p.to = n; p.cross = false; p.state = 'walk';
    } else p.state = 'return';
  }
  function updatePed(p, dt) {
    const L = p.look;
    p.headT -= dt;
    if (p.headT < 0) { p.headT = 2 + rand() * 5; p.headYawT = rand() < 0.5 ? 0 : (rand() - 0.5) * 1.4; }
    p.headYaw += ((p.headYawT || 0) - p.headYaw) * Math.min(1, dt * 3);
    // por si algo lo ha metido en un edificio: devolverlo a la acera más cercana
    const c0 = R.at(p.x, p.z);
    p.inWall = c0 === 3 || c0 === 4 ? (p.inWall || 0) + dt : 0;
    if (p.inWall > 0.5 && p.state !== 'sit' && p.state !== 'chat') {
      const n = nearestNode(p.x, p.z, false);
      if (n) { p.x = n.x; p.z = n.z; p.inWall = 0; if (p.role === 'walk' && p.state !== 'down') { p.prev = null; p.from = n; chooseNext(p, n); p.state = 'walk'; } }
    }

    // --- atropellos / sustos
    if (p.state !== 'down' && p.state !== 'getup') {
      for (const m of movers) {
        const dx = p.x - m.x, dz = p.z - m.z; if (dx * dx + dz * dz > 900) continue;
        const fx = Math.sin(m.h), fz = -Math.cos(m.h), lo = dx * fx + dz * fz, la = dx * -fz + dz * fx;
        const sv = m.v;
        if (Math.abs(lo) < m.halfL + 0.25 && Math.abs(la) < m.halfW + 0.25) {
          if (Math.abs(sv) > 2.6 && m.player) {
            knock(p, fx * sv, fz * sv, Math.abs(sv));
            ps.car.speed *= 0.94;
            break;
          }
          // empujón suave fuera de la carrocería
          const ex = m.halfW + 0.3 - Math.abs(la);
          step(p, p.x - fz * Math.sign(la || 1) * ex, p.z + fx * Math.sign(la || 1) * ex);
          continue;
        }
        // un coche viene rápido hacia mí: apartarse corriendo
        const ahead = sv >= 0 ? lo : -lo;                    // distancia por delante en el sentido de la marcha
        if (Math.abs(sv) > 4.5 && ahead > 0 && ahead < Math.abs(sv) * 1.7 + 4 + m.halfL && Math.abs(la) < m.halfW + 1.6 && p.state !== 'flee' && (m.player || (p.role === 'walk' && R.at(p.x, p.z) === 2))) {
          const sg = Math.sign(la || (rand() - 0.5));
          p.fleeX = -fz * sg; p.fleeZ = fx * sg; p.state = 'flee'; p.timer = 1.2 + rand() * 0.6; p.v = Math.max(p.v, 2.5);
          if (m.player && rand() < 0.5) emit('panic', { x: p.x, z: p.z });
        }
      }
      // el jugador a pie empuja
      if (ps.mode === 'pie') {
        const dx = p.x - ps.x, dz = p.z - ps.z, d = Math.hypot(dx, dz);
        if (d < 0.65 && d > 1e-3) step(p, p.x + dx / d * (0.65 - d), p.z + dz / d * (0.65 - d));
      }
    }

    let speed = 0;
    switch (p.state) {
      case 'walk': case 'wait': case 'idle': {
        if (!p.to) { resume(p); break; }
        if (p.state === 'idle') { p.timer -= dt; if (p.timer < 0) p.state = 'walk'; walkPose(p, 0, dt); break; }
        if (p.state === 'wait') {
          // en el bordillo: mirar a ambos lados y esperar hueco
          const mx = (p.from.x + p.to.x) / 2, mz = (p.from.z + p.to.z) / 2;
          let safe = true;
          for (const m of movers) {
            if (m.v < 0.8) continue;
            const dx = mx - m.x, dz = mz - m.z, d = Math.hypot(dx, dz);
            if (d < 7 + m.v * 3 && dx * Math.sin(m.h) - dz * Math.cos(m.h) > -3) { safe = false; break; }
          }
          p.wait += dt;
          p.headYawT = Math.sin(p.wait * 1.7) * 0.9;
          const dxn = p.from.x - p.x, dzn = p.from.z - p.z;
          if (Math.hypot(dxn, dzn) > 0.6) { speed = L.speed; moveToward(p, p.from.x, p.from.z, speed, dt); walkPose(p, speed, dt); break; }
          if (safe && p.wait > 0.6) { p.state = 'walk'; p.headYawT = 0; }
          else if (p.wait > 9) { const o = p.from.adj.find(e => !e.cross && e.n.ok); if (o) { p.to = o.n; p.cross = false; p.state = 'walk'; } }
          p.h += wrap(Math.atan2(p.to.x - p.x, -(p.to.z - p.z)) - p.h) * Math.min(1, dt * 4);
          walkPose(p, 0, dt); break;
        }
        // caminar hacia el nodo con desplazamiento lateral propio (circular por la derecha)
        const dx = p.to.x - p.x, dz = p.to.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.9) {
          const at = p.to;
          if (!p.cross && rand() < 0.04) { p.state = 'idle'; p.timer = 1.5 + rand() * 4; }
          chooseNext(p, at); if (!p.to) { resume(p); break; }
          p.stuckT = 0; p.lastD = 1e9; break;
        }
        // progreso (atascos)
        p.stuckT += dt;
        if (p.stuckT > 2.5) {
          if (d > p.lastD - 0.5) {
            p.stuckN = (p.stuckN || 0) + 1;
            if (p.stuckN >= 3) {
              // atascado de verdad (coche aparcado, esquina rara): reaparece en el nodo si nadie mira, si no se va
              p.stuckN = 0;
              if (!visible(p.x, p.z, 0.2)) { p.x = p.to.x; p.z = p.to.z; }
              else if (p.role === 'walk' && !placeWalker(p, 70, 150, false)) { p.active = false; hidePed(p); }
              break;
            }
            const b = p.from && p.from !== p.to ? p.from : nearestNode(p.x, p.z, true);
            if (b) p.to = b; p.cross = false;
          } else p.stuckN = 0;
          p.stuckT = 0; p.lastD = d;
        }
        const ux = dx / d, uz = dz / d, off = d > 2 ? p.lane : 0;
        const tx = p.to.x - uz * off * -1, tz = p.to.z + ux * off * -1;
        speed = L.speed * (p.cross ? 1.25 : 1);
        moveToward(p, tx - uz * 0, tz, speed, dt);
        walkPose(p, speed, dt);
        break;
      }
      case 'flee': {
        p.timer -= dt; speed = 5.2;
        const nx = p.x + p.fleeX * speed * dt, nz = p.z + p.fleeZ * speed * dt;
        step(p, nx, nz);
        p.h += wrap(Math.atan2(p.fleeX, -p.fleeZ) - p.h) * Math.min(1, dt * 10);
        walkPose(p, speed, dt);
        if (p.timer < 0) resume(p);
        break;
      }
      case 'down': {
        const f = p.fall; f.t += dt; p.timer += dt;
        if (f.air) {
          f.vy -= 9.8 * dt; p.lift += f.vy * dt; p.spin += f.spinV * dt;
          p.pitch = Math.min(Math.PI / 2, p.pitch + dt * 4.5);
          step(p, p.x + f.vx * dt, p.z + f.vz * dt);
          if (p.lift <= 0.13 && f.vy < 0) {
            if (f.vy < -3) { f.vy = -f.vy * 0.3; f.vx *= 0.6; f.vz *= 0.6; }
            else { f.air = false; p.lift = 0.13; }
          }
        } else {
          const k = Math.exp(-dt * 5); f.vx *= k; f.vz *= k; f.spinV *= k;
          step(p, p.x + f.vx * dt, p.z + f.vz * dt); p.spin += f.spinV * dt;
          p.pitch += (Math.PI / 2 - p.pitch) * Math.min(1, dt * 8); p.lift = 0.13;
          if (p.timer > 3.5 + (p.i % 4) * 0.6) { p.state = 'getup'; p.timer = 0; p.h -= p.spin; p.spin = 0; }
        }
        p.t += dt; downPose(p);
        break;
      }
      case 'getup': {
        p.timer += dt; const t = clamp(p.timer / 1.3, 0, 1), e = t * t * (3 - 2 * t);
        p.pitch = (1 - e) * Math.PI / 2; p.lift = 0.13 * (1 - e);
        walkPose(p, 0, dt);
        const P = P0; P.leg[0][0] = P.leg[1][0] = 1.2 * Math.sin(e * Math.PI); P.leg[0][2] = P.leg[1][2] = -1.8 * Math.sin(e * Math.PI);
        P.hipsY = 0.94 - 0.35 * Math.sin(e * Math.PI);
        if (t >= 1) { p.state = 'angry'; p.timer = 1.6; }
        break;
      }
      case 'angry': {
        // se queja agitando el puño hacia el jugador
        p.timer -= dt;
        const tx = ps.mode === 'coche' ? ps.car.x : ps.x, tz = ps.mode === 'coche' ? ps.car.z : ps.z;
        p.h += wrap(Math.atan2(tx - p.x, -(tz - p.z)) - p.h) * Math.min(1, dt * 6);
        walkPose(p, 0, dt);
        const P = P0; P.arm[1][0] = 2.6 + 0.25 * Math.sin(p.timer * 18); P.arm[1][2] = 0.9; P.arm[1][1] = 0.15; P.hdX = -0.15;
        if (p.timer < 0) resume(p);
        break;
      }
      case 'return': {
        const dx = p.home.x - p.x, dz = p.home.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.25) { p.x = p.home.x; p.z = p.home.z; p.state = p.role; break; }
        speed = Math.min(p.look.speed, d * 2 + 0.3);
        moveToward(p, p.home.x, p.home.z, speed, dt); walkPose(p, speed, dt);
        p.stuckT += dt; if (p.stuckT > 20) { p.x = p.home.x; p.z = p.home.z; p.stuckT = 0; }
        break;
      }
      case 'sit': {
        p.h = p.home.h; p.x = p.home.x; p.z = p.home.z;
        sitPose(p); break;
      }
      case 'chat': {
        p.h += wrap(p.home.h - p.h) * Math.min(1, dt * 3);
        p.talkT -= dt; if (p.talkT < 0) { p.talk = rand() < 0.4 ? 1 : 0; p.talkT = 1.5 + rand() * 3.5; }
        chatPose(p, dt); break;
      }
    }
    p.v = speed;
    p.y = terrain.height(p.x, p.z);
  }
  function step(p, nx, nz) {
    probe.x = nx; probe.z = nz; collider.resolve(probe, 0.3);
    // nada de meterse en edificios ni en fuentes
    const c = R.at(probe.x, probe.z);
    if (c === 3 || c === 4) {
      const c0 = R.at(p.x, p.z);
      if (c0 !== 3 && c0 !== 4) { probe.x = p.x; probe.z = p.z; }      // (si ya estaba dentro, dejarle salir)
    }
    p.x = probe.x; p.z = probe.z;
  }
  function moveToward(p, tx, tz, speed, dt) {
    const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz) || 1;
    const want = Math.atan2(dx, -dz);
    p.h += wrap(want - p.h) * Math.min(1, dt * 6);
    // avanzar en la dirección del cuerpo (giro rápido) + separación con vecinos
    let vx = Math.sin(p.h) * speed, vz = -Math.cos(p.h) * speed;
    for (const o of nearPed.near(p.x, p.z, 0.9, _nb)) {
      if (o === p || !o.active) continue;
      const ex = p.x - o.x, ez = p.z - o.z, e = Math.hypot(ex, ez) || 0.01;
      const k = (0.9 - e) / 0.9 * 1.6;
      vx += ex / e * k; vz += ez / e * k;
      // si viene de frente, apartarse a la derecha
      if (o.v > 0.3 && Math.cos(o.h - p.h) < -0.5) { vx += -Math.cos(p.h) * 0.6; vz += -Math.sin(p.h) * 0.6; }
    }
    step(p, p.x + vx * dt, p.z + vz * dt);
  }

  // ------------------------------------------------------------ vehículos: conducción
  const _pt = { x: 0, z: 0, dx: 0, dz: 0 }, _pt2 = { x: 0, z: 0, dx: 0, dz: 0 }, _pt3 = { x: 0, z: 0, dx: 0, dz: 0 };
  const obstacles = [];
  function updateVehicle(v, dt) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h);
    // proyección sobre la ruta
    const P = v.P;
    while (v.k < P.length - 2) {
      const a = P[v.k], b = P[v.k + 1], ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
      const t = ((v.x - a.x) * ex + (v.z - a.z) * ez) / L2;
      if (t > 1) v.k++; else { v.s = a.s + clamp(t, 0, 1) * Math.sqrt(L2); break; }
    }
    pathExtend(v);
    const tp = v.tp;
    // --- velocidad objetivo
    let vt = clamp(v.vmax * v.drv * tp.vf, 5.6, 11.1);      // 20–40 km/h
    if (v.last && v.last.vmax !== v.vmax) v.vmax += (v.last.vmax - v.vmax) * Math.min(1, dt);
    // curvas por delante
    pointAt(v, v.s + 4, _pt); pointAt(v, v.s + 4 + Math.max(8, v.v * 1.6), _pt2);
    const turn = Math.acos(clamp(_pt.dx * _pt2.dx + _pt.dz * _pt2.dz, -1, 1));
    const turnNow = Math.acos(clamp(fx * _pt.dx + fz * _pt.dz, -1, 1));
    vt = Math.min(vt, lerp(vt, 3.6, clamp(Math.max(turn, turnNow) / 1.1, 0, 1)));
    let limit = '';
    // obstáculos en la trayectoria (la trayectoria puede ir desplazada v.off m a la izquierda al esquivar)
    const look = 8 + v.v * 2.2;
    let blocker = null, bLa = 0, bLo = 0, bOn = false;
    pointAt(v, v.s, _pt3);
    const curLat = (v.x - _pt3.x) * _pt3.dz - (v.z - _pt3.z) * _pt3.dx;     // desplazamiento lateral real ahora (+ izquierda)
    for (const o of obstacles) {
      if (o.ref === v) continue;
      const dx = o.x - v.x, dz = o.z - v.z;
      if (dx * dx + dz * dz > (look + 4) ** 2) continue;
      const lo = dx * fx + dz * fz;
      if (lo <= 0.3) continue;
      pointAt(v, v.s + lo, _pt);
      const lx = _pt.dz, lz = -_pt.dx, la = (o.x - _pt.x) * lx + (o.z - _pt.z) * lz;
      const lat = Math.abs(la - (curLat + (v.off - curLat) * clamp((lo - v.halfL) / 7, 0, 1)));
      const oncoming = o.veh && Math.cos(o.h - v.h) < -0.4;
      if (v.ghost > 0 && oncoming && o.ref) continue;           // cruce apretado con otro coche de frente
      const thr = oncoming ? v.halfW + 0.6 : v.halfW + o.r + 0.35;
      if (lat > thr) continue;
      const gap = lo - v.halfL - o.r - (o.ped ? 2.2 : 1.6);
      const va = Math.sqrt(2 * 3.2 * Math.max(0, gap)) + (o.veh && !oncoming ? Math.max(0, o.v) * 0.3 : 0);
      if (va < vt) { vt = va; limit = o.kind; blocker = o; bLa = la; bLo = lo; bOn = oncoming; }
    }
    // obstáculo quieto (el jugador, su coche aparcado, alguien en el suelo): esperar, pitar y rodearlo
    if (blocker && v.v < 0.6) v.waitT += dt; else if (!blocker) v.waitT = 0;
    const passable = blocker && Math.abs(blocker.v) < 0.4 && (blocker.veh ? blocker.kind === 'jugador' : blocker.still || (blocker.kind === 'jugador' && v.waitT > 3));
    if (passable && v.offT === 0 && (v.waitT > 2.5 || bLo > v.halfL + blocker.r + 7)) {
      const need = v.halfW + blocker.r + (blocker.veh ? 1.2 : 0.6);
      for (const cand of [bLa + need, bLa - need]) {
        if (Math.abs(cand) > 4.6) continue;
        let ok = true;
        // no invadir el otro carril si viene alguien de frente
        for (const o of obstacles) {
          if (!o.ref || o.ref === v || o.v < 0.5 || Math.cos(o.h - v.h) > -0.4) continue;
          const dx = o.x - v.x, dz = o.z - v.z, lo = dx * fx + dz * fz;
          if (lo < 0 || lo > 40) continue;
          pointAt(v, v.s + lo, _pt2);
          if (Math.abs((o.x - _pt2.x) * _pt2.dz - (o.z - _pt2.z) * _pt2.dx - cand) < v.halfW + o.r + 0.6) { ok = false; break; }
        }
        for (const t of [bLo - 4, bLo, bLo + 4]) {
          if (!ok) break;
          pointAt(v, v.s + t, _pt2);
          probe.x = _pt2.x + _pt2.dz * cand; probe.z = _pt2.z - _pt2.dx * cand;
          const c = R.at(probe.x, probe.z);
          if (c === 3 || c === 4 || collider.resolve(probe, v.halfW + 0.1)) { ok = false; break; }
        }
        if (ok) { v.offT = cand; v.passS = v.s + bLo + v.halfL + (blocker.veh ? 8 : 4); break; }
      }
      // imposible rodearlo: la calle queda "cortada" un rato para los que vengan detrás
      if (v.offT === 0 && blocker.kind === 'jugador' && blocker.veh && v.last) v.last.closed = simT + 25;
      v.waitT = 0;
    }
    // ceder el paso a una sirena que se acerca (por detrás o de frente)
    for (const q of sirens) {
      const dx = v.x - q.x, dz = v.z - q.z, d2 = dx * dx + dz * dz;
      if (d2 < 38 * 38 && dx * Math.sin(q.h) - dz * Math.cos(q.h) > 0) { v.yieldT = 1.6; break; }
    }
    if (v.yieldT > 0) {
      v.yieldT -= dt; vt = Math.min(vt, 0.9);
      if (v.offT === 0) {
        pointAt(v, v.s + 3, _pt2);
        probe.x = _pt2.x + _pt2.dz * -1.15; probe.z = _pt2.z - _pt2.dx * -1.15;
        const cc = R.at(probe.x, probe.z);
        if (cc !== 3 && cc !== 4 && !collider.resolve(probe, v.halfW + 0.1)) { v.offT = -1.15; v.passS = v.s + 14; }
      }
    }
    if (v.offT !== 0 && v.s > v.passS) v.offT = 0;
    v.off += clamp(v.offT - v.off, -dt * 1.3, dt * 1.3);
    if (v.offT !== 0 && Math.abs(v.off - v.offT) > 0.3) vt = Math.min(vt, 2.5);
    // cruces: ceda el paso sencillo con reserva de nodos. Se reservan a la vez todos los cruces próximos
    // (así dos cruces seguidos no se bloquean mutuamente); quien ya está dentro de uno no se para en medio
    const win = Math.max(16, 9 + v.v * v.v / 6.4);
    let blocked = false, stopD = 1e9;
    for (const j of v.J) {
      const d = j.s - v.s; if (d > win) break;
      if (d < -6) continue;
      if (d >= 4 && d < stopD) stopD = d;
      if (d < 4) continue;
      const L = locks.get(j.node);
      const mine = !L || L.v === v || !L.v.active || simT - L.t > 12 || (v.lockWait > 4 && L.v.v < 0.3);
      if (!mine) blocked = true;
    }
    if (blocked) {
      v.lockWait += dt;
      const va = Math.sqrt(2 * 3.2 * Math.max(0, stopD - 7.5));
      if (va < vt) { vt = va; limit = 'cruce'; }
    } else {
      v.lockWait = 0;
      for (const j of v.J) {
        const d = j.s - v.s; if (d > win) break;
        if (d < -6) continue;
        const L = locks.get(j.node);
        if (!L || L.v !== v) locks.set(j.node, { v, t: simT });
      }
    }
    if (v.stun > 0) { v.stun -= dt; vt = 0; }
    // atascos (dos coches frente a frente en calle estrecha): uno pasa "de lado"
    if (vt < 0.3 && limit === 'veh' && bOn) { v.blockT += dt; if (v.blockT > 5) { v.ghost = 2.5; v.blockT = 0; } } else if (limit !== 'jugador') v.blockT = 0;
    v.ghost = Math.max(0, v.ghost - dt);
    // pitido si el jugador estorba
    v.honkCD -= dt;
    if (limit === 'jugador' && v.v < 1) { v.blockT += dt; if (v.blockT > 1.4 && v.honkCD <= 0) { emit('honk', { x: v.x, z: v.z, vehicle: v }); v.honkCD = 4 + rand() * 3; } }
    v.limit = limit;
    // --- aceleración
    const acc = vt > v.v ? 2.2 : -Math.min(8, (v.v - vt) * 3 + 1.5);
    v.braking = acc < -1 || (vt < 0.2 && v.v < 0.5);
    v.v = clamp(v.v + acc * dt, 0, 14);
    if (vt < 0.05 && v.v < 0.15) v.v = 0;
    v.stall = v.v < 0.2 ? v.stall + dt : 0;
    // --- dirección (persecución pura) hacia la trayectoria (desplazada si esquiva)
    const Ld = 3.2 + v.v * 0.55;
    pointAt(v, v.s + Ld, _pt);
    const tx = _pt.x + _pt.dz * v.off, tz = _pt.z - _pt.dx * v.off;
    const want = Math.atan2(tx - v.x, -(tz - v.z)), err = wrap(want - v.h);
    const dist = Math.hypot(tx - v.x, tz - v.z) || 1;
    const kappa = clamp(2 * Math.sin(err) / dist, -1 / 3.4, 1 / 3.4);
    const yr = v.v * kappa;
    v.yawRate += (yr - v.yawRate) * Math.min(1, dt * 8);
    v.h = wrap(v.h + v.yawRate * dt);
    v.steer = Math.atan(kappa * tp.wheelBase);
    v.x += Math.sin(v.h) * v.v * dt; v.z += -Math.cos(v.h) * v.v * dt;
    // muros y coches aparcados: nunca dentro
    probe.x = v.x; probe.z = v.z;
    if (collider.resolve(probe, v.halfW * 0.9)) { v.x = probe.x; v.z = probe.z; }
    // muy fuera de la ruta (tras un choque) o atasco eterno: reaparecer en otro sitio
    if (dist > 25 || (v.stall > (limit === 'jugador' ? 10 : 30) && (!visible(v.x, v.z, 0.2) || v.stall > (limit === 'jugador' ? 14 : 60)))) v.active = false;
  }

  function vehicleVsPlayer(v, dt) {
    const c = ps.car, pc = [[1.38, 0.86], [0.45, 0.9], [-0.45, 0.9], [-1.38, 0.86]];
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), cfx = Math.sin(c.heading), cfz = -Math.cos(c.heading);
    if ((v.x - c.x) ** 2 + (v.z - c.z) ** 2 < 49) {
      let px = 0, pz = 0, n = 0;
      for (const [o1, r1] of v.tp.circles) for (const [o2, r2] of pc) {
        const ax = v.x + fx * o1, az = v.z + fz * o1, bx = c.x + cfx * o2, bz = c.z + cfz * o2;
        const dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz), m = r1 + r2;
        if (d < m && d > 1e-4) { px += dx / d * (m - d); pz += dz / d * (m - d); n++; }
      }
      if (n) {
        const l = Math.hypot(px, pz) || 1, nx = px / l, nz = pz / l, depth = Math.min(l / n, 1.2);
        // velocidades relativas a lo largo de la normal (de v hacia el jugador)
        const pvx = cfx * c.speed, pvz = cfz * c.speed, vvx = fx * v.v, vvz = fz * v.v;
        const closing = (vvx - pvx) * nx + (vvz - pvz) * nz;
        const kp = ps.mode === 'coche' ? 0.35 : 0.3;
        c.x += nx * depth * kp; c.z += nz * depth * kp; v.x -= nx * depth * (1 - kp); v.z -= nz * depth * (1 - kp);
        if (closing > 0.6) {
          // choque: el jugador pierde velocidad en la normal, el NPC frena en seco
          const pn = pvx * nx + pvz * nz;
          if (pn < 0 && ps.mode === 'coche') c.speed *= 0.55;
          if (ps.mode === 'coche') c.hit = Math.max(c.hit || 0, closing);
          v.v = 0; v.stun = Math.max(v.stun, 1.5);
          if (!v.crashCD || v.crashCD <= 0) {
            if (closing > 1.5) emit('crash', { x: (v.x + c.x) / 2, z: (v.z + c.z) / 2, speed: closing, strength: clamp(closing / 10, 0.3, 1), vehicle: v });
            v.crashCD = 1.2;
            if (v.honkCD <= 0) { setTimeout(() => emit('honk', { x: v.x, z: v.z, vehicle: v, long: true }), 450); v.honkCD = 5; }
          }
        }
      }
    }
    v.crashCD = (v.crashCD || 0) - dt;
    // el jugador a pie: se le aparta (el coche ya frena antes)
    if (ps.mode === 'pie') {
      const dx = ps.x - v.x, dz = ps.z - v.z, lo = dx * fx + dz * fz, la = dx * -fz + dz * fx;
      const hl = v.halfL + 0.35, hw = v.halfW + 0.35;
      if (Math.abs(lo) < hl && Math.abs(la) < hw) {
        if (hl - Math.abs(lo) < hw - Math.abs(la)) { const k = Math.sign(lo || 1) * hl - lo; ps.x += fx * k; ps.z += fz * k; }
        else { const k = Math.sign(la || 1) * hw - la; ps.x += -fz * k; ps.z += fx * k; }
        if (v.v > 2 && v.honkCD <= 0) { emit('honk', { x: v.x, z: v.z, vehicle: v }); v.honkCD = 3; }
      }
    }
  }

  function renderVehicle(v, dt) {
    const tp = v.tp, ms = vMeshes[v.type];
    if (!v.active) { for (const m of ms) m.setMatrixAt(v.slot, ZERO); for (let w = 0; w < tp.wheels.length; w++) { tires.setMatrixAt(v.wheel0 + w, ZERO); rims.setMatrixAt(v.wheel0 + w, ZERO); } return; }
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), rx = -fz, rz = fx, hb = tp.halfL * 0.65, hw = tp.moto ? 0 : tp.halfW * 0.8;
    const hF = terrain.height(v.x + fx * hb, v.z + fz * hb), hB = terrain.height(v.x - fx * hb, v.z - fz * hb);
    const hR = hw ? terrain.height(v.x + rx * hw, v.z + rz * hw) : 0, hL = hw ? terrain.height(v.x - rx * hw, v.z - rz * hw) : 0;
    const gy = hw ? (hF + hB + hR + hL) / 4 : (hF + hB) / 2;
    v.y += (gy - v.y) * Math.min(1, dt * 12); if (Math.abs(gy - v.y) > 0.5) v.y = gy;
    const pitch = Math.atan2(hF - hB, 2 * hb), roll = tp.moto ? clamp(v.v * v.yawRate * 0.09, -0.4, 0.4) : (hw ? Math.atan2(hR - hL, 2 * hw) : 0) + clamp(v.v * v.yawRate, -6, 6) * 0.006;
    v.pitch += (pitch - v.pitch) * Math.min(1, dt * 10); v.roll += (roll - v.roll) * Math.min(1, dt * 6);
    _e.set(v.pitch, -v.h, -v.roll, 'YXZ'); _q.setFromEuler(_e);
    mR.compose(_p.set(v.x, v.y, v.z), _q, ONE);
    for (const m of ms) {
      m.setMatrixAt(v.slot, mR);
      if (m.material === VT.tail) m.setColorAt(v.slot, col.setHex(v.braking ? 0xff2a18 : 0x6a0c0a));
    }
    v.spin -= v.v * dt / tp.wheelR;
    for (let w = 0; w < tp.wheels.length; w++) {
      const [lx, lz, front] = tp.wheels[w];
      child(mJ, mR, lx, tp.wheelR, lz, 0, front ? -clamp(v.steer, -0.6, 0.6) : 0, 0);
      mJ.multiply(loc(0, 0, 0, v.spin, 0, 0));
      mJ.scale(_s.set(tp.wheelW, tp.wheelR, tp.wheelR));
      tires.setMatrixAt(v.wheel0 + w, mJ);
      mJ.scale(_s.set(1, 0.98, 0.98));
      rims.setMatrixAt(v.wheel0 + w, mJ);
    }
  }

  // ------------------------------------------------------------ bucle
  const stats = { prof: { obs: 0, peds: 0, veh: 0, draw: 0 }, ms: 0, msMax: 0, peds: 0, vehicles: 0, init: 0, nodes: PG.good.length, lanes: RG.lanes.length };
  let frame = 0, msAcc = 0, msN = 0;
  // reservas de objetos para no generar basura en cada fotograma
  const obsPool = [], movPool = []; let nObs = 0, nMov = 0;
  const sirens = [];
  function addObs(x, z, h, v, r, kind, veh, ped, still, ref) {
    const o = obsPool[nObs] || (obsPool[nObs] = {}); nObs++;
    o.x = x; o.z = z; o.h = h; o.v = v; o.r = r; o.kind = kind; o.veh = veh; o.ped = ped; o.still = still; o.ref = ref;
    obstacles.push(o);
  }
  function addMov(x, z, h, v, halfL, halfW, ref, pl) {
    const o = movPool[nMov] || (movPool[nMov] = {}); nMov++;
    o.x = x; o.z = z; o.h = h; o.v = v; o.halfL = halfL; o.halfW = halfW; o.ref = ref; o.player = pl;
    movers.push(o);
  }
  function update(dt) {
    const tA = performance.now();
    dt = Math.min(dt, 0.05); frame++; simT += dt;
    const night = ctx.ambience?.night ?? 0, fewer = night > 0.6;
    const px = ps.mode === 'coche' ? ps.car.x : ps.x, pz = ps.mode === 'coche' ? ps.car.z : ps.z;
    // --- obstáculos para el tráfico y vehículos en movimiento para los peatones
    obstacles.length = 0; movers.length = 0; nObs = 0; nMov = 0;
    const c = ps.car;
    // el coche del jugador como 3 puntos a lo largo de la carrocería
    for (let o = -1.4; o < 1.5; o += 1.4) addObs(c.x + Math.sin(c.heading) * o, c.z - Math.cos(c.heading) * o, c.heading, c.speed, 1.0, 'jugador', true, false, false, null);
    if (ps.mode === 'coche') addMov(c.x, c.z, c.heading, c.speed, 2.05, 0.9, null, true);
    else addObs(ps.x, ps.z, ps.heading, 0, 0.4, 'jugador', false, true, false, null);
    for (const v of vehicles) if (v.active) {
      const fx = Math.sin(v.h), fz = -Math.cos(v.h), off = v.halfL * 0.6;
      if (v.tp.moto) addObs(v.x, v.z, v.h, v.v, 0.9, 'veh', true, false, false, v);
      else for (let o = -off; o <= off; o += 2 * off) addObs(v.x + fx * o, v.z + fz * o, v.h, v.v, v.halfW + 0.1, 'veh', true, false, false, v);
      addMov(v.x, v.z, v.h, v.v, v.halfL, v.halfW, v, false);
    }
    // las patrullas de la Policía Local son tráfico como cualquier otro: se les guarda distancia,
    // y con la sirena puesta los demás coches se echan a la derecha y casi se paran para dejar paso
    const pats = ctx.policia?.patrullas; sirens.length = 0;
    if (pats) for (const q of pats) if (q.active) {
      const qx = Math.sin(q.h), qz = -Math.cos(q.h);
      for (const o of [-1.3, 1.3]) addObs(q.x + qx * o, q.z + qz * o, q.h, q.v, 1.0, 'patrulla', true, false, false, null);
      addMov(q.x, q.z, q.h, q.v, 2.2, 0.95, null, false);
      if (q.siren) sirens.push(q);
    }
    for (const p of peds) if (p.active && p.state !== 'sit' && (p.x - px) ** 2 + (p.z - pz) ** 2 < 200 * 200 && (p.cross || p.state === 'down' || R.at(p.x, p.z) !== 1)) addObs(p.x, p.z, p.h, p.v, p.state === 'down' ? 0.9 : 0.35, 'peaton', false, true, p.state === 'down' || p.state === 'getup' || p.state === 'angry' || p.state === 'chat', null);

    const tB = performance.now();
    // --- peatones
    nearPed.clear(); for (const p of peds) if (p.active) nearPed.add(p);
    if (frame % 60 === 1 || frame < 4) scanBenches();
    let na = 0;
    for (const p of peds) {
      const d2 = (p.x - px) ** 2 + (p.z - pz) ** 2;
      // de noche se recogen casi todos (desaparecen cuando nadie los ve)
      if (fewer && !p.nightKeep) {
        if (p.active && p.state !== 'down' && p.state !== 'getup' && (d2 > 45 * 45 || !visible(p.x, p.z, 0.25))) { if (p.role === 'sit') unseat(p); else { p.active = false; hidePed(p); if (p.home) { p.x = p.home.x; p.z = p.home.z; p.state = p.role; } } }
        if (!p.active) continue;
      }
      if (p.role === 'walk') {
        if (!p.active || (d2 > 165 * 165 && p.state !== 'down')) {
          if (!placeWalker(p, 70, 150, false)) { if (p.active) hidePed(p); p.active = false; continue; }
        }
      } else if (p.role === 'sit') {
        if (p.home && (p.x - px) ** 2 + (p.z - pz) ** 2 > 100 * 100 && (p.home.x - px) ** 2 + (p.home.z - pz) ** 2 > 100 * 100) unseat(p);
        if (!p.home) { if ((frame + p.i) % 20 !== 0 || (fewer && !p.nightKeep) || !seat(p, frame < 120)) continue; }
      } else {
        const show = d2 < 160 * 160;
        if (!show) { if (p.active) { p.active = false; hidePed(p); p.state = p.role; p.x = p.home.x; p.z = p.home.z; } continue; }
        if (!p.active) { p.active = true; p.x = p.home.x; p.z = p.home.z; p.h = p.home.h; p.state = p.role; }
      }
      updatePed(p, dt);
      if (p.active) { renderPed(p); na++; }
    }
    const tC = performance.now();
    // --- vehículos
    let nv = 0;
    for (const v of vehicles) {
      const d2 = (v.x - px) ** 2 + (v.z - pz) ** 2;
      if (!v.active || d2 > 230 * 230) {
        for (const [n, l] of locks) if (l.v === v) locks.delete(n);
        if (!spawnVehicle(v, 90, 200, false)) v.active = false;
      }
      if (v.active) { updateVehicle(v, dt); vehicleVsPlayer(v, dt); nv++; }
    }
    // separación entre vehículos del tráfico (por si acaso)
    for (let i = 0; i < vehicles.length; i++) for (let j = i + 1; j < vehicles.length; j++) {
      const a = vehicles[i], b = vehicles[j]; if (!a.active || !b.active) continue;
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), m = Math.min(a.halfL, a.halfW + 0.5) + Math.min(b.halfL, b.halfW + 0.5);
      if (d < m && d > 1e-3) { const k = (m - d) / d * 0.5; a.x -= dx * k; a.z -= dz * k; b.x += dx * k; b.z += dz * k; }
    }
    for (const v of vehicles) if (v.active) { probe.x = v.x; probe.z = v.z; if (collider.resolve(probe, v.halfW * 0.9)) { v.x = probe.x; v.z = probe.z; } }
    const tD = performance.now();
    for (const v of vehicles) renderVehicle(v, dt);
    // luces: faros encendidos al anochecer y charcos de luz en el suelo
    VT.head.emissiveIntensity = 0.3 + 3.2 * clamp((night - 0.25) / 0.5, 0, 1);
    beamMat.opacity = 0.55 * clamp((night - 0.3) / 0.4, 0, 1);
    beams.visible = beamMat.opacity > 0.01;
    if (beams.visible) for (const v of vehicles) {
      if (!v.active || v.tp.moto) { beams.setMatrixAt(v.id, ZERO); continue; }
      const fx = Math.sin(v.h), fz = -Math.cos(v.h), bx = v.x + fx * (v.halfL + 4.2), bz = v.z + fz * (v.halfL + 4.2);
      _e.set(0, -v.h, 0, 'YXZ'); _q.setFromEuler(_e);
      mR.compose(_p.set(bx, terrain.height(bx, bz) + 0.06, bz), _q, _s.set(3.4, 1, 9));
      beams.setMatrixAt(v.id, mR);
    }
    beams.instanceMatrix.needsUpdate = true;

    for (const m of Object.values(IM)) m.instanceMatrix.needsUpdate = true;
    for (const ms of Object.values(vMeshes)) for (const m of ms) { m.instanceMatrix.needsUpdate = true; if (m.material === VT.tail) m.instanceColor.needsUpdate = true; }
    tires.instanceMatrix.needsUpdate = true; rims.instanceMatrix.needsUpdate = true;

    const ms = performance.now() - tA;
    const pr = stats.prof; pr.obs = Math.max(pr.obs, tB - tA); pr.peds = Math.max(pr.peds, tC - tB); pr.veh = Math.max(pr.veh, tD - tC); pr.draw = Math.max(pr.draw, tA + ms - tD);
    msAcc += ms; msN++;
    if (msN >= 60) { stats.ms = msAcc / msN; msAcc = 0; msN = 0; }
    stats.msMax = Math.max(stats.msMax * 0.995, ms);
    stats.peds = na; stats.vehicles = nv;
  }

  stats.init = performance.now() - t0;
  console.info(`npc: ${peds.length} peatones (${statics.length} en corrillos, ${peds.filter(p => p.role === 'sit').length} para bancos, ${benchSeen.size} bancos vistos), ${vehicles.length} vehículos, grafo peatonal ${PG.good.length} nodos, ${RG.lanes.length} carriles, init ${stats.init.toFixed(0)} ms`);
  return {
    update, pedestrians: peds, vehicles, stats,
    on(name, fn) { (listeners[name] ||= []).push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn); }; },
    onHonk(fn) { return this.on('honk', fn); },
    onCrash(fn) { return this.on('crash', fn); },
    graph: { ped: PG, road: RG, raster: R },
  };
}
