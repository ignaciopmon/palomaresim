// Vida en el pueblo: vecinos que pasean por aceras y plazas, y tráfico por la red de calles.
// Sistema enchufable: init(ctx) → { update(dt), pedestrians, vehicles, on(evento, fn) }
// Eventos: 'honk' {x,z,vehicle}, 'crash' {x,z,speed,strength,vehicle}, 'pedHit' {x,z,speed,ped}, 'panic' {x,z}.
// Escala con el mapa: la rejilla de usos y los grafos se precalculan una vez (≈0,3–0,5 s en 2,4 km), pero solo
// se simulan y dibujan ~64 peatones y 16 vehículos alrededor del jugador (aparecen fuera de cámara).
// De noche (ctx.ambience.night > 0.6) se recogen casi todos los peatones.
// Ningún vehículo pisa un edificio: los carriles se validan al construir el grafo contra las plantas reales
// (makeSolids), las tapias del colisionador y la calzada (fitLane); las curvas de enlace, igual (connClear); al
// aparecer se comprueba toda la huella (footFree) y en marcha cada movimiento (tryMove) y una salvaguarda final.
// Autobuses de línea M-152 por su recorrido real (public/data/bus.json, tools/build_bus.py), con horario,
// paradas, puertas y pasajeros; ir de pasajero: src/systems/autobus.js (API en .bus).
// URL: ?buslog=1 detalla la reconstrucción de los recorridos; ?nobus=1 los desactiva (pruebas).
// Convención: x = Este, z = Sur, heading 0 = norte (-z), positivo hacia el este.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as Models from '../models.js';
import { rimUV, vehicleDetails } from '../vehicle-atlas.js';
import { vehicleContact } from '../vehicle-contact.js';
import * as People from '../people.js';
import { pointInPoly } from '../collide.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
function mulberry(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ======================================================================= rejilla de usos
// 0 = privado/fuera, 1 = acera o plaza, 2 = calzada, 3 = edificio, 4 = fuente u obstáculo
// Resolución 0,5 m en todo el término (12 800 × 12 800 celdas), pero guardada por filas en tramos
// (run-length): cada fila es un Uint32Array de (inicio << 3 | código). Se rellena por bandas de filas
// densas que se comprimen al terminar: ~5 MB en vez de 164 MB, y la consulta es una búsqueda binaria.
const RES = 0.5;
function makeRaster(town) {
  const H = town.meta.half, N = Math.ceil(2 * H / RES), BAND = 128;
  const band = new Uint8Array(BAND * N);
  let bj0 = 0, bj1 = -1;                         // filas de la banda en curso
  // polígonos por capa (el orden importa: cada capa pisa a la anterior)
  const layers = [];
  const poly = (rings, code, keepZero) => {
    let z0 = 1e9, z1 = -1e9; for (const q of rings[0]) { if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; }
    return { rings, code, keepZero, j0: Math.floor((z0 + H) / RES), j1: Math.ceil((z1 + H) / RES) };
  };
  layers.push((town.sidewalks || []).map(s => poly([s.p, ...(s.h || [])], 1)));
  layers.push((town.roadway || []).map(s => poly([s.p, ...(s.h || [])], 2)));
  { const L = []; for (const b of town.buildings) for (const p of b.parts) if (p.f > 0 && p.p.length > 2) L.push(poly([p.p], 3)); layers.push(L); }
  layers.push((town.areas || []).filter(a => a.k === 'fountain' && a.p.length > 2).map(a => poly([a.p], 4)));
  { const L = []; for (const p of town.pools || []) { const r = p.p || p; if (Array.isArray(r) && r.length > 2 && Array.isArray(r[0])) L.push(poly([r], 4, true)); } layers.push(L); }
  for (const L of layers) L.sort((a, b) => a.j0 - b.j0);
  // Solo comprimir la parte de cada fila a la que llegó algún polígono.
  // El borde sin calles del mapa cubre buena parte de la malla de terreno.
  const minCol = new Int32Array(BAND), maxCol = new Int32Array(BAND);
  const cortes = Array.from({length:BAND},()=>[]), activas = [];
  function marcar(fila,desde,hasta) {
    if (desde<minCol[fila]) minCol[fila]=desde;
    if (hasta>maxCol[fila]) maxCol[fila]=hasta;
  }
  function fill(P) {
    activas.length=0;
    for (const ring of P.rings) for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n]; if (a[1] === b[1]) continue;
      const z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
      const j0 = Math.max(bj0, Math.ceil((z0 + H) / RES - 0.5)), j1 = Math.min(bj1, Math.ceil((z1 + H) / RES - 0.5) - 1);
      for (let j = j0; j <= j1; j++) {
        const zc = -H + (j + 0.5) * RES, x = a[0] + (b[0] - a[0]) * (zc - a[1]) / (b[1] - a[1]);
        const fila=j-bj0, L=cortes[fila];
        if (!L.length) activas.push(fila);
        L.push(x);
      }
    }
    for (const fila of activas) {
      const L=cortes[fila];
      L.sort((p, q) => p - q);
      const o0 = fila*N;
      for (let k = 0; k + 1 < L.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((L[k] + H) / RES - 0.5)), i1 = Math.min(N - 1, Math.ceil((L[k + 1] + H) / RES - 0.5) - 1);
        if (i0>i1) continue;
        marcar(fila,i0,i1);
        if (P.keepZero) { for (let i = i0; i <= i1; i++) if (band[o0 + i] === 0) band[o0 + i] = P.code; }
        else band.fill(P.code, o0 + i0, o0 + i1 + 1);
      }
      L.length=0;
    }
  }
  const ptr = layers.map(() => 0);
  function fillBand(j0) {
    bj0 = j0; bj1 = Math.min(N - 1, j0 + BAND - 1); band.fill(0);
    minCol.fill(N); maxCol.fill(-1);
    layers.forEach((L, li) => {
      while (ptr[li] < L.length && L[ptr[li]].j1 < bj0) ptr[li]++;      // (ordenados por j0: los ya pasados no vuelven)
      for (let k = ptr[li]; k < L.length && L[k].j0 <= bj1; k++) if (L[k].j1 >= bj0) fill(L[k]);
    });
  }
  // calles sin calzada/aceras dibujadas (zonas del mapa aún sin ese detalle): calzada y aceras
  // "virtuales" a lo largo del eje, solo sobre celdas vacías
  const WIDTH = { secondary: 7, tertiary: 6.5, residential: 5.5, unclassified: 5, living_street: 4.5, secondary_link: 6, tertiary_link: 5.5, service: 3.5, pedestrian: 3, footway: 1.8, path: 1.5 };
  const cand = [];          // tramos candidatos: [a, b, w, foot, filaDelPuntoMedio, filaDeA]
  for (const r of town.roads || []) {
    const w = WIDTH[r.k]; if (!w || r.p.length < 2) continue;
    for (let k = 0; k + 1 < r.p.length; k++) {
      const a = r.p[k], b = r.p[k + 1];
      if (Math.max(Math.abs(a[0]), Math.abs(a[1]), Math.abs(b[0]), Math.abs(b[1])) > H) continue;
      cand.push({ a, b, w, foot: w < 3.2, svc: r.k === 'service', m: 0, ok: false });
    }
  }
  // 1.ª pasada: ¿cae el eje en terreno sin clasificar? (se mira en la banda densa)
  const byRow = new Map();
  const cell = (x, z) => [Math.floor((x + H) / RES), Math.floor((z + H) / RES)];
  cand.forEach((c, k) => {
    for (const [x, z, bit] of [[(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2, 1], [c.a[0], c.a[1], 2]]) {
      const [i, j] = cell(x, z); if (i < 0 || j < 0 || i >= N || j >= N) continue;
      let L = byRow.get(j); if (!L) byRow.set(j, L = []); L.push(k, i, bit);
    }
  });
  for (let j0 = 0; j0 < N; j0 += BAND) {
    let any = false; for (let j = j0; j < j0 + BAND && !any; j++) if (byRow.has(j)) any = true;
    if (!any) continue;
    fillBand(j0);
    for (let j = bj0; j <= bj1; j++) {
      const L = byRow.get(j); if (!L) continue;
      for (let q = 0; q < L.length; q += 3) if (band[(j - bj0) * N + L[q + 1]] !== 0) cand[L[q]].m |= L[q + 2];
    }
  }
  const vsegs = [], strips = [];
  for (const c of cand) {
    if (c.m === 3) continue;                     // punto medio y extremo ya clasificados
    strips.push([c.a, c.b, c.w / 2, c.foot ? 1 : 2]);
    if (!c.foot && !c.svc) vsegs.push([c.a, c.b, c.w]);
  }
  for (const [a, b, w] of vsegs) strips.push([a, b, w / 2 + 1.8, 1]);
  for (const s of strips) {
    const [a, b, half] = s;
    s.j0 = Math.floor((Math.min(a[1], b[1]) - half + H) / RES); s.j1 = Math.floor((Math.max(a[1], b[1]) + half + H) / RES);
  }
  function strip(a, b, half, code) {
    const x0 = Math.min(a[0], b[0]) - half, x1 = Math.max(a[0], b[0]) + half, z0 = Math.min(a[1], b[1]) - half, z1 = Math.max(a[1], b[1]) + half;
    const i0 = Math.max(0, Math.floor((x0 + H) / RES)), i1 = Math.min(N - 1, Math.floor((x1 + H) / RES));
    const j0 = Math.max(bj0, Math.floor((z0 + H) / RES)), j1 = Math.min(bj1, Math.floor((z1 + H) / RES));
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
    for (let j=j0; j<=j1; j++) marcar(j-bj0,i0,i1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const o = (j - bj0) * N + i; if (band[o] !== 0) continue;
      const x = -H + (i + 0.5) * RES, z = -H + (j + 0.5) * RES;
      let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      if ((x - a[0] - dx * t) ** 2 + (z - a[1] - dz * t) ** 2 < half * half) band[o] = code;
    }
  }
  // 2.ª pasada: banda densa (polígonos + franjas virtuales) → tramos por fila
  ptr.fill(0);
  const rows = new Array(N), EMPTY = new Uint32Array(1);
  let runs = 0; const tmp = new Uint32Array(N + 1);
  for (let j0 = 0; j0 < N; j0 += BAND) {
    fillBand(j0);
    for (const s of strips) if (s.j1 >= bj0 && s.j0 <= bj1) strip(s[0], s[1], s[2], s[3]);
    for (let j = bj0; j <= bj1; j++) {
      const fila=j-bj0, o=fila*N, a=minCol[fila], b=maxCol[fila];
      if (b<a) { rows[j]=EMPTY; runs++; continue; }
      let n=0, prev=-1;
      if (a>0) { tmp[n++]=0; prev=0; }
      for (let i=a; i<=b; i++) {
        const c=band[o+i];
        if (c!==prev) { tmp[n++]=(i<<3)|c; prev=c; }
      }
      if (b+1<N && prev!==0) tmp[n++]=(b+1)<<3;
      rows[j] = n === 1 && tmp[0] === 0 ? EMPTY : tmp.slice(0, n); runs += n;
    }
  }
  const at = (x, z) => {
    const i = Math.floor((x + H) / RES), j = Math.floor((z + H) / RES);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    const r = rows[j]; let lo = 0, hi = r.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if ((r[m] >>> 3) <= i) lo = m; else hi = m - 1; }
    return r[lo] & 7;
  };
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
  return { at, los, N, H, virt, runs, mb: +(runs * 4 / 1048576).toFixed(1) };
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
    const n = { id: nodes.length, x: probe.x, z: probe.z, an: [], af: [], tag };
    nodes.push(n); grid.add(n); return n;
  }
  // aristas compactas (memoria): vecinos en n.an y, en paralelo, n.af = 1 (cruce de calzada) | 2 (paso marcado)
  const linked = (a, b) => a.an.includes(b);
  function link(a, b, cross = false, marked = false) {
    if (!a || !b || a === b || linked(a, b)) return;
    const f = (cross ? 1 : 0) | (marked ? 2 : 0);
    a.an.push(b); a.af.push(f); b.an.push(a); b.af.push(f);
  }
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
    // pasos de peatones: los marcados de verdad (pois 'crossing') y, sin marcar, solo en las esquinas
    // (cerca de los extremos), como cruza la gente; nada de cruzar a mitad de manzana
    for (let k = 0; k < S.length; k++) {
      const a = side['1'][k], b = side['-1'][k];
      if (!a || !b || a === b) continue;
      const atEnd = k === 1 || k === S.length - 2;
      const marked = crossPois.some(p => (p.x - S[k].x) ** 2 + (p.z - S[k].z) ** 2 < 42);
      if (!(atEnd || marked)) continue;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < 3 || d > 24) continue;
      if (R.los(a.x, a.z, b.x, b.z, 999, 2)) link(a, b, true, marked);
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
    while (st.length) { const u = st.pop(); sz++; for (const w of u.an) if (comp[w.id] < 0) { comp[w.id] = nc; st.push(w); } }
    sizes.push(sz); nc++;
  }
  for (const n of nodes) n.ok = sizes[comp[n.id]] >= 12 && n.an.length > 0;
  const good = nodes.filter(n => n.ok);
  const goodGrid = new Grid(8); good.forEach(n => goodGrid.add(n));
  const buckets = new Buckets(40); good.forEach(n => buckets.add(n.x, n.z, n));
  return { nodes, good, grid: goodGrid, buckets };
}

// ======================================================================= grafo vial
const DRIVE = new Set(['residential', 'tertiary', 'secondary', 'unclassified', 'living_street', 'tertiary_link', 'secondary_link']);
function buildRoadGraph(town, R, collider, SX) {
  // glorietas: anillos cerrados pequeños y casi circulares → sentido único antihorario (visto desde arriba,
  // con el norte arriba: se circula por la derecha). Copia local: no se tocan los datos del pueblo.
  const roads = [], mini = [];
  for (const r of town.roads) {
    if (!DRIVE.has(r.k) || r.p.length < 2) continue;
    const n = r.p.length, a = r.p[0], b = r.p[n - 1];
    if (n > 4 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.5) {
      let per = 0, A = 0;
      for (let i = 0; i + 1 < n; i++) { const p = r.p[i], q = r.p[i + 1]; per += Math.hypot(q[0] - p[0], q[1] - p[1]); A += p[0] * -q[1] - q[0] * -p[1]; }
      A /= 2;
      if (per < 300 && 4 * Math.PI * Math.abs(A) / (per * per) > 0.7) {
        // minirrotonda con isleta PINTADA (< ~14 m de radio y sin isleta física en el ráster): se trata como un
        // cruce normal en su centro. Si la isleta es de verdad (bordillo, césped: no es calzada), es una glorieta
        // más: se circula por el anillo y nadie (ni el autobús) pasa por encima de la isleta
        if (per < 90) {
          let cx = 0, cz = 0; for (let i = 0; i + 1 < n; i++) { cx += r.p[i][0]; cz += r.p[i][1]; } cx /= n - 1; cz /= n - 1;
          let isl = 0; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; let q = 0; while (q < 6 && R.at(cx + Math.cos(a) * q, cz + Math.sin(a) * q) !== 2) q += 0.25; isl += q / 8; }
          if (isl < 2.5) { mini.push({ pts: r.p, c: [cx, cz] }); continue; }
        }
        roads.push({ ...r, p: A > 0 ? r.p : r.p.slice().reverse(), ow: 1, ring: true }); continue;
      }
    }
    roads.push(r);
  }
  const key0 = p => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
  const miniMap = new Map(); for (const m of mini) for (const q of m.pts) miniMap.set(key0(q), m.c);
  const key = p => key0(miniMap.get(key0(p)) || p);
  const use = new Map();
  for (const r of roads) for (const k of new Set(r.p.map(key))) use.set(k, (use.get(k) || 0) + 1);
  const nodes = new Map();
  const node = p => { const k = key(p); let n = nodes.get(k); if (!n) { const q = miniMap.get(key0(p)) || p; nodes.set(k, n = { k, x: q[0], z: q[1], edges: [], out: [], inn: [], mini: miniMap.has(key0(p)) }); } return n; };
  const edges = [];
  for (const r of roads) {
    let cur = [r.p[0]];
    for (let i = 1; i < r.p.length; i++) {
      cur.push(r.p[i]);
      if (i === r.p.length - 1 || use.get(key(r.p[i])) > 1) {
        if (cur.length > 1) {
          const a = node(cur[0]), b = node(cur[cur.length - 1]);
          let len = 0; for (let j = 1; j < cur.length; j++) len += Math.hypot(cur[j][0] - cur[j - 1][0], cur[j][1] - cur[j - 1][1]);
          const add = (pts, a, b, len) => { const e = { a, b, pts, k: r.k, ow: r.ow, len, name: r.n, ring: !!r.ring, nl: r.l | 0 }; edges.push(e); a.edges.push(e); b.edges.push(e); };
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
  // extremos cortados en el límite del término (src/termino.js corta las vías 25 m más allá de la linde): ahí el
  // tráfico entra y sale del mapa (carriles fuente/sumidero), no es un fondo de saco
  const MP = town.muni?.p;
  const borderNode = n => {
    if (!MP || n.edges.length !== 1) return false;
    if (!town.muni.inside(n.x, n.z, 0)) return true;
    for (let i = 0, m = MP.length; i < m; i++) {
      const [ax, az] = MP[i], [bx, bz] = MP[(i + 1) % m], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
      const t = clamp(((n.x - ax) * dx + (n.z - az) * dz) / L2, 0, 1);
      if (Math.hypot(n.x - ax - dx * t, n.z - az - dz * t) < 40) return true;
    }
    return false;
  };
  for (const n of nodes.values()) n.border = borderNode(n);
  // fuera fondos de saco (sin sitio para dar la vuelta): poda iterativa de nodos de grado 1
  for (let changed = true; changed;) {
    changed = false;
    for (let i = edges.length - 1; i >= 0; i--) {
      const e = edges[i];
      if (e.a.edges.length > 1 && e.b.edges.length > 1) continue;
      if ((e.a.border && e.b.edges.length > 1) || (e.b.border && e.a.edges.length > 1)) continue;
      edges.splice(i, 1); changed = true;
      for (const n of [e.a, e.b]) n.edges.splice(n.edges.indexOf(e), 1);
    }
  }
  // carriles dirigidos con desplazamiento a la derecha según el ancho real de la calzada
  const lanes = [];
  const probe = { x: 0, z: 0 };
  const dropped = [], fstat = { shifted: 0, pts: 0, toRoad: 0, dropped: 0 };
  // ---- validación lateral: perfil de usos perpendicular al carril (cada 0,25 m hasta ±PR)
  const NEED = 1.2, PR = 4, PS = 0.25, PN = Math.round(PR / PS) * 2 + 1, prof = new Uint8Array(PN);
  const isHard = c => c === 3 || c === 4;
  // rango [lo, hi] de desplazamientos laterales (+ = derecha) donde la huella cabe sin tocar nada duro
  // El perfil se muestrea cada 25 cm. Un solo recorrido de los
  // segmentos da el mismo escalón inferior que cuatro bisecciones.
  function wallDist(x, z, dx, dz) {
    const t=collider.intersection(x,z,x+dx*PR,z+dz*PR);
    return t===1 ? PR+1 : Math.floor(t*PR/PS)*PS;
  }
  function lateralRange(x, z, nx, nz, out) {
    for (let k = 0; k < PN; k++) { const t = -PR + k * PS; prof[k] = R.at(x + nx * t, z + nz * t); }
    // las tapias y muros cuentan como obstáculo duro en el perfil
    const wr = wallDist(x, z, nx, nz), wl = wallDist(x, z, -nx, -nz);
    for (let k = 0; k < PN; k++) { const t = -PR + k * PS; if ((t > 0 && t >= wr) || (t < 0 && -t >= wl)) prof[k] = 3; }
    // intervalos libres de obstáculos duros; nos quedamos con el factible más cercano a 0
    let best = null, bd = 1e9;
    for (let k = 0; k < PN;) {
      if (isHard(prof[k])) { k++; continue; }
      let j = k; while (j + 1 < PN && !isHard(prof[j + 1])) j++;
      const a = k === 0 ? -1e3 : -PR + k * PS - PS / 2, b = j === PN - 1 ? 1e3 : -PR + j * PS + PS / 2;
      const lo = a + NEED, hi = b - NEED;
      if (lo <= hi) { const d = lo > 0 ? lo : hi < 0 ? -hi : 0; if (d < bd) { bd = d; best = [Math.max(lo, -PR), Math.min(hi, PR)]; } }
      k = j + 1;
    }
    if (!best) return false;
    out.lo = best[0]; out.hi = best[1];
    // dentro del rango: el desplazamiento más pequeño con el eje en la calzada (y mejor si cabe entera)
    const o0 = clamp(0, out.lo, out.hi);
    let pick = o0, pd = 1e9;
    if (prof[Math.round((o0 + PR) / PS)] !== 2 || prof[Math.round((o0 - 0.8 + PR) / PS)] !== 2 || prof[Math.round((o0 + 0.8 + PR) / PS)] !== 2) {
      for (let k = 0; k < PN; k++) {
        const t = -PR + k * PS; if (t < out.lo || t > out.hi || prof[k] !== 2) continue;
        const whole = prof[Math.max(0, k - 3)] === 2 && prof[Math.min(PN - 1, k + 3)] === 2;
        const d = Math.abs(t - o0) + (whole ? 0 : 1.2);
        if (d < pd && Math.abs(t - o0) < 2.6) { pd = d; pick = t; }
      }
    }
    out.o = pick;
    return true;
  }
  const _lr = { lo: 0, hi: 0, o: 0 }, _lm = { lo: 0, hi: 0, o: 0 };
  function fitLane(pts, e) {
    const n = pts.length, lo = new Float32Array(n), hi = new Float32Array(n), off = new Float32Array(n);
    const dir = i => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)]; return norm(b.x - a.x, b.z - a.z); };
    for (let i = 0; i < n; i++) {
      const p = pts[i], d = dir(i), nx = -d.z, nz = d.x;
      if (!lateralRange(p.x, p.z, nx, nz, _lr)) { fstat.dropped++; dropped.push([+p.x.toFixed(1), +p.z.toFixed(1), 'sin hueco', e.name, e.k]); return null; }
      lo[i] = _lr.lo; hi[i] = _lr.hi; off[i] = _lr.o;
      // puntos intermedios (cada ≤ 1 m) hasta el siguiente: el rango tiene que valer en todo el tramo
      if (i + 1 < n) {
        const q = pts[i + 1], L = Math.hypot(q.x - p.x, q.z - p.z), m = Math.max(1, Math.ceil(L));
        for (let k = 1; k < m; k++) {
          const x = lerp(p.x, q.x, k / m), z = lerp(p.z, q.z, k / m);
          if (!lateralRange(x, z, nx, nz, _lm)) { fstat.dropped++; dropped.push([+x.toFixed(1), +z.toFixed(1), 'sin hueco', e.name, e.k]); return null; }
          lo[i] = Math.max(lo[i], _lm.lo); hi[i] = Math.min(hi[i], _lm.hi);
        }
        if (lo[i] > hi[i]) { fstat.dropped++; dropped.push([+p.x.toFixed(1), +p.z.toFixed(1), 'estrecho', e.name, e.k]); return null; }
        off[i] = clamp(off[i], lo[i], hi[i]);
      }
    }
    // suavizado del desplazamiento sin salirse del rango de cada punto
    const sm = new Float32Array(n);
    for (let it = 0; it < 2; it++) {
      for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < n) { s += off[j]; c++; } sm[i] = clamp(s / c, lo[i], hi[i]); }
      off.set(sm);
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i], d = dir(i), o = off[i];
      fstat.pts++; if (Math.abs(o) > 0.05) fstat.shifted++;
      out.push({ x: p.x - d.z * o, z: p.z + d.x * o });
    }
    // tapias, muros y coches aparcados (segmentos del colisionador): apartarse si sigue dentro del rango;
    // comprobación final cada metro (eje y bordes de la huella)
    for (let i = 0; i < n; i++) {
      const p = out[i]; probe.x = p.x; probe.z = p.z;
      if (collider.resolve(probe, NEED - 0.1)) {
        const d = dir(i), dl = (probe.x - p.x) * -d.z + (probe.z - p.z) * d.x;
        if (off[i] + dl >= lo[i] - 0.05 && off[i] + dl <= hi[i] + 0.05) { p.x = probe.x; p.z = probe.z; }
      }
    }
    for (let i = 0; i + 1 < n; i++) {
      const a = out[i], b = out[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z), m = Math.max(1, Math.ceil(L)), d = norm(b.x - a.x, b.z - a.z);
      for (let k = 0; k <= m; k++) {
        const x = lerp(a.x, b.x, k / m), z = lerp(a.z, b.z, k / m);
        if (SX.box(x, z, Math.atan2(d.x, -d.z), 0.55, 1.0)) { fstat.dropped++; dropped.push([+x.toFixed(1), +z.toFixed(1), 'edificio', e.name, e.k]); return null; }
        probe.x = x; probe.z = z; collider.resolve(probe, NEED - 0.25);
        if (Math.hypot(probe.x - x, probe.z - z) > 0.2) { fstat.dropped++; dropped.push([+x.toFixed(1), +z.toFixed(1), 'tapia', e.name, e.k]); return null; }
      }
    }
    for (const p of out) if (R.at(p.x, p.z) !== 2) fstat.toRoad++;
    return out;
  }
  const HM = town.meta.half - 4;
  // Calle de doble sentido donde no se cruzan dos coches (calzada dibujada < 4,9 m de media): un solo carril
  // centrado que se usa por turnos (pasillo reservado por sentido), como se circula en la realidad: por el
  // centro, no pegado al bordillo.
  function oneLaneEdge(e) {
    if (e.ow) return false;
    const S = resample(e.pts, 3); let ws = 0, n = 0;
    for (const p of S) {
      const rx = -p.dz, rz = p.dx; let dR = 0, dL = 0;
      for (let t = 0.25; t < 8; t += 0.5) { if (R.at(p.x + rx * t, p.z + rz * t) !== 2) break; dR = t + 0.25; }
      for (let t = 0.25; t < 8; t += 0.5) { if (R.at(p.x - rx * t, p.z - rz * t) !== 2) break; dL = t + 0.25; }
      if (dR + dL >= 2) { ws += dR + dL; n++; }
    }
    return n >= Math.max(2, S.length * 0.6) && ws / n < 4.9;
  }
  // Banda elástica: suaviza el trazado (sin quiebros que el vehículo no pueda seguir y que le hagan recortar)
  // y lo aparta del bordillo hasta dejar ≥ m (medio coche y un poco) de calzada dibujada a cada lado, o lo
  // centra si la calzada no da para tanto. Nunca hacia algo duro (edificio, tapia, coche aparcado).
  function relax(P, fixA, fixB, m = 1.05, iters = 4, wS = 0.5) {
    const n = P.length; if (n < 3) return P;
    for (let it = 0; it < iters; it++) {
      for (let i = fixA; i < n - fixB; i++) {
        const p = P[i], a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], d = norm(b.x - a.x, b.z - a.z), rx = -d.z, rz = d.x;
        let x = p.x, z = p.z;
        if (i > 0 && i < n - 1) { x += ((a.x + b.x) / 2 - p.x) * wS; z += ((a.z + b.z) / 2 - p.z) * wS; }
        if (R.at(x, z) === 2) {
          let rc = 0, lc = 0;
          for (let t = 0.25; t <= 2.5; t += 0.25) { if (R.at(x + rx * t, z + rz * t) !== 2) break; rc = t; }
          for (let t = 0.25; t <= 2.5; t += 0.25) { if (R.at(x - rx * t, z - rz * t) !== 2) break; lc = t; }
          const mm = Math.min(m, (rc + lc) / 2);
          if (rc < mm) { x -= rx * (mm - rc); z -= rz * (mm - rc); } else if (lc < mm) { x += rx * (mm - lc); z += rz * (mm - lc); }
        } else if (R.at(p.x, p.z) === 2) continue;
        if (x === p.x && z === p.z) continue;
        if (footHard(SX, x, z, Math.atan2(d.x, -d.z), 1.0, 0.9)) continue;
        probe.x = p.x; probe.z = p.z; const was = collider.resolve(probe, 0.95);
        probe.x = x; probe.z = z; if (!was && collider.resolve(probe, 0.95)) continue;
        p.x = x; p.z = z;
      }
    }
    return P;
  }
  function makeLane(e, fwd) {
    // fuera del mapa (más allá del borde del término dibujado) no hay calzada ni suelo: sin carril
    for (const q of e.pts) if (Math.abs(q[0]) > HM || Math.abs(q[1]) > HM) return null;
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
      return e.ow || e.one ? mid : mid + clamp(w / 4, 1.0, 1.9);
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
    // huella libre: a cada lado del eje del carril tiene que caber medio vehículo (NEED) sin tocar edificios,
    // fuentes ni tapias. Si no cabe, el carril se desplaza al hueco libre más cercano (y dentro de él, a la
    // calzada dibujada); si en algún punto no hay hueco, el tramo no tiene paso y se descarta.
    const fit = fitLane(pts, e);
    if (!fit) return null;
    pts = fit;
    // sin calzada dibujada en un tramo largo (la vía de OSM va por la acera: falta la calzada o está mal
    // dibujada): no se circula por ahí (un paso o un vado de pocos metros sí)
    if (e.k === 'residential' || e.k === 'living_street' || e.k === 'unclassified') { let run = 0, best = 0; for (let i = 0; i < pts.length; i++) { if (R.at(pts[i].x, pts[i].z) === 1) { run += i ? Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z) : 0; best = Math.max(best, run); } else run = 0; }
      if (best > 9) { fstat.dropped++; dropped.push([+pts[0].x.toFixed(1), +pts[0].z.toFixed(1), 'sin calzada', e.name, e.k]); fstat.noRoad = (fstat.noRoad || 0) + 1; return null; } }
    relax(pts, 0, 0);
    let s = 0; pts[0].s = 0;
    for (let i = 1; i < pts.length; i++) { s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); pts[i].s = s; }
    const L = pts.length;
    // holgura lateral real de la calzada a cada lado del carril (para arrimarse, aparcar, cruzarse o adelantar)
    for (let i = 0; i < L; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(L - 1, i + 1)], d = norm(b.x - a.x, b.z - a.z);
      let rc = 0, lc = 0;
      if (R.at(p.x, p.z) === 2) {
        for (let t = 0.25; t < 9; t += 0.5) { if (R.at(p.x - d.z * t, p.z + d.x * t) !== 2) break; rc = t + 0.25; }
        for (let t = 0.25; t < 9; t += 0.5) { if (R.at(p.x + d.z * t, p.z - d.x * t) !== 2) break; lc = t + 0.25; }
      }
      p.rc = Math.max(rc, 1.0); p.lc = Math.max(lc, 1.0);
    }
    const d0 = norm(pts[1].x - pts[0].x, pts[1].z - pts[0].z), d1 = norm(pts[L - 1].x - pts[L - 2].x, pts[L - 1].z - pts[L - 2].z);
    const lane = { id: lanes.length, e, fwd, from, to, pts, len: s, d0, d1, next: [], vmax: e.k === 'residential' || e.k === 'living_street' ? 7.5 : 10.5 };
    lanes.push(lane); from.out.push(lane); to.inn.push(lane);
    return lane;
  }
  for (const e of edges) e.one = oneLaneEdge(e);
  for (const e of edges) { makeLane(e, true); if (!e.ow) makeLane(e, false); }
  // calzadas separadas (dos vías de sentido único dibujadas casi encima, p. ej. donde una avenida desdoblada
  // llega a una glorieta): cada carril se aparta a su derecha hasta dejar ~3,2 m entre ejes
  {
    const G = new Grid(6), sep = 3.2; let moved = 0;
    for (const l of lanes) if (l) l.pts.forEach((p, i) => G.add({ x: p.x, z: p.z, l, i }));
    const near = [];
    for (const l of lanes) {
      if (!l || !l.e.ow) continue;
      const sh = new Float32Array(l.pts.length);
      for (let i = 0; i < l.pts.length; i++) {
        const p = l.pts[i], a = l.pts[Math.max(0, i - 1)], b = l.pts[Math.min(l.pts.length - 1, i + 1)], d = norm(b.x - a.x, b.z - a.z);
        let best = sep;
        for (const q of G.near(p.x, p.z, sep, near)) {
          if (q.l === l || q.l.e === l.e) continue;
          const qa = q.l.pts[Math.max(0, q.i - 1)], qb = q.l.pts[Math.min(q.l.pts.length - 1, q.i + 1)], e = norm(qb.x - qa.x, qb.z - qa.z);
          if (d.x * e.x + d.z * e.z > -0.8) continue;                       // solo los de sentido contrario
          const dd = Math.hypot(q.x - p.x, q.z - p.z); if (dd < best) best = dd;
        }
        if (best < sep) {
          const o = (sep - best) / 2 + 0.1, x = p.x - d.z * o, z = p.z + d.x * o;
          if (R.at(x, z) === 2 && !footHard(SX, x, z, Math.atan2(d.x, -d.z), 1.0, 1.0)) sh[i] = o;
        }
      }
      if (!sh.some(v => v > 0)) continue;
      for (let i = 0; i < l.pts.length; i++) {
        let m = 0; for (let j = Math.max(0, i - 2); j <= Math.min(l.pts.length - 1, i + 2); j++) m = Math.max(m, sh[j] * (1 - Math.abs(j - i) * 0.25));
        if (m <= 0) continue;
        const p = l.pts[i], a = l.pts[Math.max(0, i - 1)], b = l.pts[Math.min(l.pts.length - 1, i + 1)], d = norm(b.x - a.x, b.z - a.z);
        const x = p.x - d.z * m, z = p.z + d.x * m;
        if (R.at(x, z) === 2 && !footHard(SX, x, z, Math.atan2(d.x, -d.z), 1.0, 1.0)) { p.x = x; p.z = z; moved++; }
      }
      let s2 = 0; l.pts[0].s = 0; for (let i = 1; i < l.pts.length; i++) { s2 += Math.hypot(l.pts[i].x - l.pts[i - 1].x, l.pts[i].z - l.pts[i - 1].z); l.pts[i].s = s2; }
      l.len = s2;
      const L = l.pts.length; l.d0 = norm(l.pts[1].x - l.pts[0].x, l.pts[1].z - l.pts[0].z); l.d1 = norm(l.pts[L - 1].x - l.pts[L - 2].x, l.pts[L - 1].z - l.pts[L - 2].z);
    }
    fstat.sepMoved = moved;
  }
  // ¿cabe una caja (hl × hw) recorriendo la curva de enlace inL → outL sin tocar nada duro?
  const _cc = { x: 0, z: 0, dx: 0, dz: 0 };
  function connClear(inL, outL, hl, hw, kf = 0.42) {
    const C = linkCurve(inL, outL, kf), n = Math.max(2, Math.ceil(C.dist / 0.8));
    for (let i = 0; i <= n; i++) {
      C.at(i / n, _cc);
      if (footHard(SX, _cc.x, _cc.z, Math.atan2(_cc.dx, -_cc.dz), hl, hw)) return false;
      probe.x = _cc.x; probe.z = _cc.z; collider.resolve(probe, hw);
      if (Math.hypot(probe.x - _cc.x, probe.z - _cc.z) > 0.25) return false;
    }
    return true;
  }
  let connCut = 0;
  for (const l of lanes) {
    // nunca media vuelta; además, nada de giros imposibles (> ~150°) ni curvas de enlace en las que la
    // huella del vehículo (furgoneta) pisaría un edificio, una fuente o una tapia
    l.next = l.to.out.filter(o => o.e !== l.e && l.d1.x * o.d0.x + l.d1.z * o.d0.z > -0.85);
    const n0 = l.next.length;
    // de las curvas posibles (más o menos abierta), la que deja libre la huella y pisa menos acera
    const kfs = [], cps = [];
    l.next = l.next.filter(o => {
      let best = -1, bo = 1e9;
      // (simétricas y asimétricas: abrirse antes o después del vértice, como hace el conductor si no cabe)
      for (const kf of [0.42, 0.3, 0.55, 0.22, 0.68, [0.6, 0.3], [0.3, 0.6], [0.75, 0.4], [0.4, 0.75], [0.85, 0.6], [0.6, 0.85]]) {
        if (!connClear(l, o, 2.3, 0.95, kf)) continue;
        const C = linkCurve(l, o, kf), n = Math.max(2, Math.ceil(C.dist / 0.7)); let off = 0;
        // huella del coche: eje (cuenta entero) y costados a ±0,9 m (sobre la acera cuentan algo)
        for (let i = 1; i < n; i++) { C.at(i / n, _cc); if (R.at(_cc.x, _cc.z) !== 2) off++; for (const sd of [-0.9, 0.9]) if (R.at(_cc.x - _cc.dz * sd, _cc.z + _cc.dx * sd) !== 2) off += 0.3; }
        if (off < bo - 0.01) { bo = off; best = kf; }
        if (off === 0) break;
      }
      if (best === -1) return false;
      kfs.push(best);
      // trazado final del enlace: la Bézier elegida, apartada del bordillo con la banda elástica (extremos
      // fijos y tangentes); si la furgoneta no cabe por el trazado retocado, se queda la Bézier
      const C = linkCurve(l, o, best), n = Math.max(3, Math.ceil(C.dist / 1.2)), cp = [];
      for (let i = 0; i <= n; i++) { C.at(i / n, _cc); cp.push({ x: _cc.x, z: _cc.z }); }
      const orig = cp.map(q => ({ x: q.x, z: q.z }));
      if (n >= 4) relax(cp, 2, 2, 1.05, 5, 0.35);
      let okc = true;
      for (let i = 1; i < cp.length && okc; i++) { const a = cp[i - 1], b = cp[i], h = Math.atan2(b.x - a.x, -(b.z - a.z)); if (footHard(SX, (a.x + b.x) / 2, (a.z + b.z) / 2, h, 2.3, 0.95)) okc = false; }
      cps.push(okc ? cp : orig);
      return true;
    });
    l.nkf = kfs; l.ncp = cps;
    connCut += n0 - l.next.length;
  }
  // nos quedamos con la mayor componente fuertemente conexa (Kosaraju). Los extremos cortados del término
  // cuentan como un único nodo virtual «fuera» (n): se sale por uno y se puede volver a entrar por cualquier otro
  const n = lanes.length, order = [], seen = new Uint8Array(n + 1);
  const srcL = lanes.filter(l => l.from.border).map(l => l.id);
  const succ = i => (i === n ? srcL : lanes[i].to.border ? [n] : lanes[i].next.map(m => m.id));
  for (let i = 0; i <= n; i++) {
    if (seen[i]) continue;
    const st = [[i, 0, succ(i)]]; seen[i] = 1;
    while (st.length) {
      const top = st[st.length - 1];
      if (top[1] < top[2].length) { const m = top[2][top[1]++]; if (!seen[m]) { seen[m] = 1; st.push([m, 0, succ(m)]); } }
      else { order.push(top[0]); st.pop(); }
    }
  }
  const prev = Array.from({ length: n + 1 }, () => []); for (let i = 0; i <= n; i++) for (const m of succ(i)) prev[m].push(i);
  const comp = new Int32Array(n + 1).fill(-1); let nc = 0; const sizes = [];
  for (let k = n; k >= 0; k--) {
    const i = order[k]; if (comp[i] >= 0) continue;
    const st = [i]; comp[i] = nc; let sz = 0;
    while (st.length) { const u = st.pop(); sz += u < n ? lanes[u].len : 0; for (const v of prev[u]) if (comp[v] < 0) { comp[v] = nc; st.push(v); } }
    sizes.push(sz); nc++;
  }
  const best = sizes.indexOf(Math.max(...sizes));
  const live = lanes.filter(l => comp[l.id] === best);
  for (const l of live) { l.sink = !!l.to.border; l.src = !!l.from.border; }
  fstat.sinks = live.filter(l => l.sink).length; fstat.srcs = live.filter(l => l.src).length;
  for (const l of live) { const keep = l.next.map(m => comp[m.id] === best); l.next = l.next.filter((m, i) => keep[i]); l.nkf = l.nkf.filter((k, i) => keep[i]); l.ncp = l.ncp.filter((k, i) => keep[i]); }
  for (const nd of nodes.values()) nd.deg = nd.edges.length;
  console.info(`npc: carriles: ${dropped.length} descartados sin paso, ${fstat.shifted} de ${fstat.pts} puntos desplazados, ${fstat.toRoad} fuera de la calzada dibujada, ${connCut} giros sin sitio quitados, ${fstat.srcs} entradas y ${fstat.sinks} salidas en el límite del término`);
  const buckets = new Buckets(40);
  for (const l of live) for (let i = 0; i + 1 < l.pts.length; i += 2) if (l.len - l.pts[i].s > 6) buckets.add(l.pts[i].x, l.pts[i].z, { lane: l, i });
  return { lanes: live, nodes, edges, buckets, dropped, fstat, connCut, connClear, minis: mini, linkCurve };
}
function norm(x, z) { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }
// curva de enlace entre dos carriles (Bézier cúbica tangente a ambos): punto y tangente en t∈[0,1]
function linkCurve(inL, outL, kf = 0.42) {
  const a = inL.pts[inL.pts.length - 1], b = outL.pts[0], d0 = inL.d1, d1 = outL.d0;
  const dist = Math.hypot(b.x - a.x, b.z - a.z), k = dist * (kf.length ? kf[0] : kf), k2 = dist * (kf.length ? kf[1] : kf);
  const c1x = a.x + d0.x * k, c1z = a.z + d0.z * k, c2x = b.x - d1.x * k2, c2z = b.z - d1.z * k2;
  return {
    a, b, dist, d0, d1,
    at(t, o) {
      const u = 1 - t;
      o.x = u * u * u * a.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * b.x;
      o.z = u * u * u * a.z + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * b.z;
      const tx = 3 * u * u * (c1x - a.x) + 6 * u * t * (c2x - c1x) + 3 * t * t * (b.x - c2x), tz = 3 * u * u * (c1z - a.z) + 6 * u * t * (c2z - c1z) + 3 * t * t * (b.z - c2z);
      const l = Math.hypot(tx, tz) || 1; o.dx = tx / l; o.dz = tz / l; return o;
    },
  };
}
// puntos de la huella de una caja orientada (esquinas, centros de los lados y centro)
const FOOT = [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1], [0.5, 1], [0.5, -1], [-0.5, 1], [-0.5, -1], [0, 0]];
// Índice exacto de lo que un vehículo nunca puede pisar: plantas de los edificios (partes con f > 0) y
// fuentes, con sus polígonos reales (la rejilla de 0,5 m puede errar ±0,35 m en los bordes).
// box(x,z,h,hl,hw) → nº de contactos: puntos de la huella dentro de un polígono + vértices dentro de la caja.
export function makeSolids(town) {
  const C = 16, grid = new Map(), polys = [], key = (i, j) => i * 100003 + j;
  const add = p => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; }
    const id = polys.length; polys.push({ p, x0, x1, z0, z1 });
    for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++) { const k = key(i, j); let L = grid.get(k); if (!L) grid.set(k, L = []); L.push(id); }
  };
  for (const b of town.buildings) for (const p of b.parts) if (p.f > 0 && p.p.length > 2) add(p.p);
  for (const a of town.areas || []) if (a.k === 'fountain' && a.p.length > 2) add(a.p);
  const stamp = new Int32Array(polys.length); let gen = 0;
  function pt(x, z) {
    const L = grid.get(key(Math.floor(x / C), Math.floor(z / C))); if (!L) return false;
    for (const id of L) { const q = polys[id]; if (x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1 && pointInPoly(x, z, q.p)) return true; }
    return false;
  }
  // Consultar las celdas que toca el coche una sola vez. Una misma muestra puede caer en
  // varios polígonos solapados: se cuenta una vez, igual que con las consultas puntuales pt.
  function box(x, z, h, hl, hw) {
    const fx = Math.sin(h), fz = -Math.cos(h);
    const rx = Math.abs(fx * hl) + Math.abs(fz * hw) + 1e-8;
    const rz = Math.abs(fz * hl) + Math.abs(fx * hw) + 1e-8;
    const x0 = x - rx, x1 = x + rx, z0 = z - rz, z1 = z + rz;
    let n = 0, hits = 0;
    gen++;
    for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++) {
      const L = grid.get(key(i, j)); if (!L) continue;
      for (const id of L) {
        if (stamp[id] === gen) continue; stamp[id] = gen;
        const q = polys[id];
        if (q.x1 < x0 || q.x0 > x1 || q.z1 < z0 || q.z0 > z1) continue;
        for (let k = 0; k < FOOT.length; k++) {
          const bit = 1 << k;
          if (hits & bit) continue;
          const a = FOOT[k][0], b = FOOT[k][1];
          const px = x + fx * hl * a - fz * hw * b;
          if (px < q.x0 || px > q.x1) continue;
          const pz = z + fz * hl * a + fx * hw * b;
          if (pz >= q.z0 && pz <= q.z1 && pointInPoly(px, pz, q.p)) { hits |= bit; n++; }
        }
        for (const v of q.p) { const dx = v[0] - x, dz = v[1] - z; if (Math.abs(dx * fx + dz * fz) < hl && Math.abs(-dx * fz + dz * fx) < hw) n++; }
      }
    }
    return n;
  }
  return { pt, box, n: polys.length };
}
function footHard(S, x, z, h, hl, hw) { return S.box(x, z, h, hl, hw); }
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

// Los peatones se dibujan con el generador compartido de personas (people.js): malla orgánica con
// esqueleto y skinning en el shader, aspecto y pose por fila de una textura de datos.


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
  const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.36, metalness: 0.35 });
  // lunas tintadas semitransparentes (el interior oscuro de models.js se ve detrás)
  const glass = Models.glassMat ? Models.glassMat() : new THREE.MeshStandardMaterial({ color: 0x0b1014, roughness: 0.16, metalness: 0 });
  const glassO = new THREE.MeshStandardMaterial({ color: 0x18222a, roughness: 0.12, metalness: 0.3 });   // opaca (autobús, tractor: sin interior detrás)
  const trim = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.75 });
  const head = new THREE.MeshStandardMaterial({ color: 0xf2f0e6, emissive: 0xfff4d0, emissiveIntensity: 0.3, roughness: 0.2 });   // se enciende de noche
  const tail = new THREE.MeshBasicMaterial({ color: 0xffffff });         // color por instancia (freno)
  // Solo los turismos y furgonetas tienen las coordenadas del atlas óptico.
  const carHead = head.clone(), carTail = tail.clone();
  carHead.map = carTail.map = vehicleDetails().map;
  const indL = new THREE.MeshBasicMaterial({ color: 0xffffff });         // intermitentes: color por instancia
  const indR = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const misc = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, vertexColors: true });
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const vc = (g, hex) => { g = g.index ? g.toNonIndexed() : g; const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  // intermitentes (delante y detrás en cada esquina, y repetidor lateral opcional)
  const inds = (pts) => [-1, 1].map(sd => ({ mat: sd < 0 ? indL : indR, geo: mergeGeometries(pts.map(([x, y, z, w, h, d]) => box(w, h, d, sd * x, y, z).toNonIndexed())) }));
  const T = {};
  // ---- turismos y furgoneta: tipologías de models.js (carrocería por secciones), fusionadas por material y sin
  // ruedas (las ruedas van instanciadas aparte). Clave 'car_<tipología>'; la furgoneta conserva la clave 'van'.
  const CD = Models.CAR_DIMS || { length: 4.05, width: 1.76, wheelBase: 2.55, track: 1.5, wheelR: 0.31 };
  const fromKind = (kind) => {
    const mats = Models.carMaterials(0xffffff);
    const car = Models.makeCar(0xffffff, { materials: mats, kind, detail: 1 });
    const sp = car.userData.spec || { L: CD.length, W: CD.width, R: CD.wheelR, track: CD.track, fz: 1.27, rz: -1.28 };
    const skip = new Set((car.userData.wheels || []).map(w => w.pivot));
    const parts = templateFromGroup(THREE, car, skip).map(p => {
      let mat = p.mat;
      if (mat === mats.paint) mat = paint; else if (mat === mats.tail) mat = carTail; else if (mat === mats.head) mat = carHead;
      else if (mat === mats.glass) mat = glass; else if (mat === mats.trim || mat === mats.rev) mat = trim;
      return { mat, geo: p.geo };
    });
    // intermitentes junto a faros y pilotos (en el borde exterior de cada grupo óptico)
    const bb = new THREE.Box3(), hB = new THREE.Box3(), tB = new THREE.Box3();
    const L0 = car.userData.parts?.lights;
    if (L0) { for (const m of L0.head) hB.union(bb.setFromObject(m)); for (const m of L0.tail) tB.union(bb.setFromObject(m)); }
    const hx = hB.isEmpty() ? sp.W / 2 - 0.15 : hB.max.x - 0.02, hy = hB.isEmpty() ? 0.65 : (hB.min.y + hB.max.y) / 2, hz = hB.isEmpty() ? -sp.L / 2 : hB.min.z + 0.02;
    const tx = tB.isEmpty() ? sp.W / 2 - 0.15 : tB.max.x - 0.04, ty = tB.isEmpty() ? 0.75 : tB.min.y - 0.035, tz = tB.isEmpty() ? sp.L / 2 : tB.max.z - 0.01;
    const yM = Models.CAR_KINDS ? Math.min(1.1, (sp.top?.[4]?.[1] ?? 0.95)) : 0.95;
    // grupos ópticos y lunas de la tipología (trafico-danos.js pone ahí los faros rotos y las grietas)
    const lb = (B) => { const c = B.getCenter(new THREE.Vector3()), d = B.getSize(new THREE.Vector3()); return [Math.abs(c.x) + d.x / 4, c.y, c.z, Math.max(0.12, d.x / 2), Math.max(0.06, d.y)]; };
    const broken = hB.isEmpty() || tB.isEmpty() ? null : { head: lb(hB), tail: lb(tB), hard: car.userData.hard || null };
    return {
      broken,
      parts: [...parts, ...inds([[hx, hy, hz, 0.1, 0.06, 0.07], [tx, ty, tz, 0.1, 0.05, 0.05], [sp.W / 2 + 0.005, yM - 0.06, -(sp.fz + sp.R + 0.2), 0.04, 0.04, 0.09]])],
      halfL: sp.L / 2, halfW: sp.W / 2, wheelR: sp.R, wheelW: sp.W > 1.7 ? 0.21 : 0.19, wheelBase: sp.fz - sp.rz,
      wheels: [[-sp.track / 2, -sp.fz, 1], [sp.track / 2, -sp.fz, 1], [-sp.track / 2, -sp.rz, 0], [sp.track / 2, -sp.rz, 0]],
      kind,
    };
  };
  const CAR_COLS = Models.CAR_COLORS || [0xb3261e, 0xe9ebec, 0x1f3f78, 0x8d9296, 0x1d1f22, 0x2f5d3a, 0xc9a15a];
  // giro y empuje según la tipología (los grandes giran algo más abierto y aceleran menos)
  const KDYN = { compacto: [3.4, 1.7, 1], utilitario: [3.2, 1.6, 0.98], berlina: [3.7, 1.75, 1.02], suv: [3.7, 1.6, 1], monovolumen: [3.7, 1.5, 0.97], todoterreno: [3.9, 1.3, 0.92], antiguo: [3.3, 1.3, 0.9] };
  try {
    for (const k of Object.keys(KDYN)) {
      if (Models.CAR_KINDS && !Models.CAR_KINDS[k]) continue;
      const t = fromKind(k), [r, acc, vf] = KDYN[k];
      T['car_' + k] = Object.assign(t, { kmax: 1 / r, acc, vf, colors: k === 'antiguo' ? [0xc9b48a, 0xe9ebec, 0x7e1d1d, 0x3d5a80, 0x2f4d3a] : k === 'todoterreno' ? [0x2f4d3a, 0xe9ebec, 0x8d9296, 0x6f5a3a, 0x1d1f22] : CAR_COLS });
    }
  } catch (e) { console.warn('npc: makeCar', e); }
  if (!T.car_compacto) {
    T.car_compacto = {
      parts: [
        { mat: paint, geo: mergeGeometries([box(1.76, 0.6, 4.0, 0, 0.6, 0), box(1.6, 0.5, 2.0, 0, 1.15, 0.3)]) },
        { mat: glass, geo: box(1.62, 0.42, 1.9, 0, 1.17, 0.3) },
        { mat: head, geo: mergeGeometries([box(0.36, 0.12, 0.06, -0.6, 0.67, -2.02), box(0.36, 0.12, 0.06, 0.6, 0.67, -2.02)]) },
        { mat: tail, geo: mergeGeometries([box(0.28, 0.2, 0.06, -0.7, 0.8, 2.02), box(0.28, 0.2, 0.06, 0.7, 0.8, 2.02)]) },
        ...inds([[0.8, 0.6, -2.03, 0.13, 0.07, 0.08], [0.8, 0.62, 2.06, 0.12, 0.08, 0.04]]),
      ],
      halfL: CD.length / 2, halfW: CD.width / 2, wheelR: CD.wheelR, wheelW: 0.2, wheelBase: CD.wheelBase, kmax: 1 / 3.4, acc: 1.7,
      wheels: [[-CD.track / 2, -1.27, 1], [CD.track / 2, -1.27, 1], [-CD.track / 2, 1.28, 0], [CD.track / 2, 1.28, 0]], vf: 1, colors: CAR_COLS, kind: 'compacto',
    };
  }
  // ---- furgoneta de reparto (tipología «furgoneta» de models.js, genérica y sin rótulos)
  {
    let t = null;
    try { if (Models.CAR_KINDS?.furgoneta) t = fromKind('furgoneta'); } catch (e) { console.warn('npc: furgoneta', e); }
    if (!t) t = Object.assign({}, T.car_compacto);
    T.van = Object.assign(t, { kmax: 1 / 3.9, acc: 1.4, vf: 0.92, colors: [0xf2f2f0, 0xeeeeea, 0xe8e2d0, 0x9aa4ae, 0xf4d030] });
  }
  // ---- ciclomotor con conductor (casco del color de la moto)
  {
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
    ]);
    T.moto = {
      parts: [{ mat: paint, geo: paintG }, { mat: misc, geo: miscG }, { mat: tail, geo: box(0.18, 0.08, 0.06, 0, 0.62, 0.72) },
        ...inds([[0.2, 0.9, -0.62, 0.06, 0.05, 0.05], [0.14, 0.66, 0.72, 0.06, 0.05, 0.04]])],
      halfL: 0.95, halfW: 0.38, wheelR: 0.24, wheelW: 0.1, wheelBase: 1.25, kmax: 1 / 2.8, acc: 2.2,
      wheels: [[0, -0.66, 1], [0, 0.6, 0]], vf: 0.9, moto: true,
      colors: [0xb3261e, 0x2f6b8f, 0xe9ebec, 0x1d1f22, 0x3f7a3a, 0xe0c040],
    };
  }
  // ---- autobús interurbano del Consorcio (líneas M-15x): blanco con faldón y filetes verdes, sin logotipos.
  // Carrocería de models.js (makeBusModel). Las puertas (que se abren), los letreros de línea y destino y el interior
  // van aparte, por autobús (busExtra).
  {
    const L = 11.6, W = 2.5, hl = L / 2;
    let parts = null;
    try {
      if (Models.makeBusModel) {
        const bm = Models.makeBusModel({ paint, glass: glassO, trim, misc, head, tail });
        parts = templateFromGroup(THREE, bm, new Set());
      }
    } catch (e) { console.warn('npc: bus', e); }
    if (!parts) parts = [{ mat: paint, geo: mergeGeometries([box(W, 2.5, L, 0, 1.83, 0)]) }, { mat: glassO, geo: box(W + 0.02, 1.1, L - 3.0, 0, 2.17, 0.95) }];
    T.bus = {
      parts: [...parts, ...inds([[1.1, 0.98, -hl - 0.04, 0.16, 0.1, 0.05], [1.04, 0.92, hl + 0.03, 0.16, 0.14, 0.04], [1.26, 1.15, -hl + 2.6, 0.04, 0.08, 0.16]])],
      halfL: hl, halfW: W / 2, wheelR: 0.5, wheelW: 0.32, wheelBase: 6.0, kmax: 1 / 7.5, acc: 1.0,
      wheels: [[-1.02, -hl + 2.5, 1], [1.02, -hl + 2.5, 1], [-1.02, hl - 3.1, 0], [1.02, hl - 3.1, 0]],
      vf: 0.85, bus: true, colors: [0xf1f3f1],
    };
  }
  // ---- tractor (afueras: huertas del Guadalquivir)
  {
    T.tractor = {
      parts: [
        { mat: paint, geo: mergeGeometries([box(0.86, 0.85, 1.7, 0, 1.15, -0.75), box(0.45, 0.12, 1.25, -0.86, 1.62, 0.85), box(0.45, 0.12, 1.25, 0.86, 1.62, 0.85), box(1.5, 0.09, 1.35, 0, 2.62, 0.78)]) },
        { mat: glassO, geo: box(1.3, 1.0, 1.15, 0, 2.05, 0.78) },
        { mat: trim, geo: mergeGeometries([box(1.1, 0.5, 1.2, 0, 1.0, 0.7), box(0.06, 1.1, 0.06, -0.68, 2.05, 0.2), box(0.06, 1.1, 0.06, 0.68, 2.05, 0.2), box(0.06, 1.1, 0.06, -0.68, 2.05, 1.38), box(0.06, 1.1, 0.06, 0.68, 2.05, 1.38), box(0.12, 0.9, 0.12, 0.3, 2.0, -1.1), box(0.9, 0.14, 0.3, 0, 0.6, -1.6)]) },
        { mat: head, geo: mergeGeometries([box(0.2, 0.12, 0.05, -0.32, 1.3, -1.62), box(0.2, 0.12, 0.05, 0.32, 1.3, -1.62)]) },
        { mat: tail, geo: mergeGeometries([box(0.12, 0.1, 0.05, -1.0, 1.55, 1.48), box(0.12, 0.1, 0.05, 1.0, 1.55, 1.48)]) },
        ...inds([[0.45, 1.4, -1.62, 0.1, 0.08, 0.05], [1.0, 1.7, 1.48, 0.1, 0.08, 0.05]]),
      ],
      halfL: 1.9, halfW: 1.0, wheelR: 0.45, wheelW: 0.28, wheelBase: 2.1, kmax: 1 / 4.2, acc: 0.9,
      wheels: [[-0.74, -1.25, 1, 0.45, 0.28], [0.74, -1.25, 1, 0.45, 0.28], [-0.86, 0.85, 0, 0.8, 0.42], [0.86, 0.85, 0, 0.8, 0.42]],
      vf: 1, vcap: 6.4, tractor: true, colors: [0x2e7d32, 0xc62828, 0x1565c0, 0x2e7d32],
    };
  }
  for (const tp of Object.values(T)) {
    const first=tp.wheels[0], last=tp.wheels.at(-1);
    tp.axles = { fz:-first[1], rz:-last[1], track:Math.abs(last[0]-first[0]) };
  }
  // ruedas compartidas: neumático y llanta (eje x, radio 1, ancho 1)
  const tireG = new THREE.CylinderGeometry(1, 1, 1, 14, 1).rotateZ(Math.PI / 2);
  // El disco encaja sobre la tapa opaca del neumático. Los dos lados comparten
  // el mismo dibujo y giran con la matriz de la rueda.
  const disc = rimUV(new THREE.CircleGeometry(.65,14).rotateX(-Math.PI/2),.65);
  const rimG = mergeGeometries([-1,1].map(s=>disc.clone().rotateZ(-s*Math.PI/2).translate(s*.512,0,0)));
  const tireM = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.95 });
  const rimM = vehicleDetails();
  return { T, tireG, rimG, tireM, rimM, tail, paint, head, carHead, carTail, indL, indR };
}

// perro sencillo (instanciado), con color por instancia
function dogGeometry(THREE) {
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
  const legs = [[-0.09, -0.17], [0.09, -0.17], [-0.09, 0.17], [0.09, 0.17]].map(([x, z]) => box(0.06, 0.24, 0.06, x, 0.12, z));
  return mergeGeometries([box(0.2, 0.18, 0.5, 0, 0.32, 0), box(0.16, 0.16, 0.2, 0, 0.44, -0.3), box(0.1, 0.08, 0.12, 0, 0.4, -0.44), box(0.05, 0.05, 0.22, 0, 0.42, 0.32).rotateX(-0.5), box(0.04, 0.07, 0.04, -0.06, 0.55, -0.28), box(0.04, 0.07, 0.04, 0.06, 0.55, -0.28), ...legs]);
}

// geometría de cajas orientadas: penetración (positiva si se solapan) entre dos rectángulos
function obbDepth(ax, az, afx, afz, ahl, ahw, bx, bz, bfx, bfz, bhl, bhw) {
  let m = 1e9;
  const dx = bx - ax, dz = bz - az;
  for (let k = 0; k < 4; k++) {
    const ux = k === 0 ? afx : k === 1 ? -afz : k === 2 ? bfx : -bfz, uz = k === 0 ? afz : k === 1 ? afx : k === 2 ? bfz : bfx;
    const ra = ahl * Math.abs(afx * ux + afz * uz) + ahw * Math.abs(-afz * ux + afx * uz);
    const rb = bhl * Math.abs(bfx * ux + bfz * uz) + bhw * Math.abs(-bfz * ux + bfx * uz);
    const o = ra + rb - Math.abs(dx * ux + dz * uz);
    if (o < m) m = o;
    if (m < -1) return m;
  }
  return m;
}
// distancia de un punto a un rectángulo orientado (0 si está dentro; negativa = profundidad)
function boxDist(px, pz, x, z, fx, fz, hl, hw) {
  const dx = px - x, dz = pz - z, lo = Math.abs(dx * fx + dz * fz) - hl, la = Math.abs(-dx * fz + dz * fx) - hw;
  if (lo > 0 || la > 0) return Math.hypot(Math.max(lo, 0), Math.max(la, 0));
  return Math.max(lo, la);
}

// ======================================================================= sistema
// Un único motor para peatones y tráfico: cada fotograma se construye la lista de «sólidos» (coches del
// tráfico, patrullas, el coche del jugador, el jugador a pie, peatones en la calzada) y todos la usan:
//  · coches: modelo de seguimiento IDM (distancia de seguridad proporcional a la velocidad), límites por tipo de
//    vía y curvatura, cruces con reserva de movimientos que se cortan, stop/ceda reales, prioridad en glorietas,
//    ceda a la derecha entre iguales, pasos de peatones, adelantar obstáculos quietos, cruzarse en calles
//    estrechas (arrimarse, y si no cabe, marcha atrás hasta un ensanche o el cruce anterior), ceder a la sirena,
//    aparcar/repartir/paradas de autobús. Antes de moverse, cada coche comprueba que su nueva posición no se
//    solape con nada (veto duro): nunca se solapan ni arrollan, y nadie empuja a nadie.
//  · nunca se teletransporta ni desaparece un coche a la vista: solo se recoloca fuera de cámara y a > 120 m.
//  · peatones: rutas con sentido según la hora (colegio, compras, bares, plazas), pasos de peatones reales,
//    charlas al cruzarse, perros, reacción al claxon, a la sirena y a un coche por la acera.
export async function init(ctx) {
  const { THREE, scene, camera, town, terrain, player, collider } = ctx;
  // recorridos reales de las líneas de autobús (tools/build_bus.py → public/data/bus.json)
  const busData = await fetch((ctx.query?.get('d') || 'data') + '/bus.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  const t0 = performance.now();
  const rand = mulberry(20240611);
  const probe = { x: 0, z: 0 };
  const mR = new THREE.Matrix4(), mJ = new THREE.Matrix4(), mL = new THREE.Matrix4();
  const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
  const pick = a => a[Math.floor(rand() * a.length)];
  const R = makeRaster(town);
  const PG = buildPedGraph(town, R, collider);
  const SX = makeSolids(town);
  const RG = buildRoadGraph(town, R, collider, SX);
  const listeners = {};
  const riding = () => !!ctx.autobus?.riding;
  const emit = (name, d) => { for (const fn of listeners[name] || []) { try { fn(d); } catch (e) { console.warn(e); } } };
  const ps = player.state;
  const _nb = [], _nn = [], _vp = [], _dir = new THREE.Vector3();
  let simT = 0, lastDt = 0.05;                   // reloj de simulación (s) y último paso
  const hourNow = () => { const h = ctx.ambience?.hour; return Number.isFinite(h) ? h : 10.5; };

  // ------------------------------------------------------------ densidad edificada (casco / urbanización / afueras)
  const DC = 25, cover = new Map(), dk = (i, j) => i * 100003 + j;
  for (const b of town.buildings) for (const p of b.parts) {
    if (!(p.f > 0) || p.p.length < 3) continue;
    let a = 0, cx = 0, cz = 0;
    for (let i = 0, n = p.p.length; i < n; i++) { const q = p.p[i], r = p.p[(i + 1) % n]; a += q[0] * r[1] - r[0] * q[1]; cx += q[0]; cz += q[1]; }
    const k = dk(Math.floor(cx / p.p.length / DC), Math.floor(cz / p.p.length / DC)); cover.set(k, (cover.get(k) || 0) + Math.abs(a / 2));
  }
  function density(x, z) {            // fracción edificada en ~75 × 75 m
    const i = Math.floor(x / DC), j = Math.floor(z / DC); let s = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s += cover.get(dk(i + a, j + b)) || 0;
    return Math.min(1, s / (9 * DC * DC));
  }

  // ------------------------------------------------------------ peatones: mallas instanciadas
  const MAXP = 64;
  const crowd = People.createCrowd(scene, MAXP, { lodDist: 40 });
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  const col = new THREE.Color();

  // kind: 'adult' (puede salir mayor o niño), 'elder', 'teen', 'young' (adulto joven), 'child'
  function makeLook(kind) {
    let k = kind === 'young' ? 'adult' : kind;
    if (kind === 'adult') { const r = rand(); k = r < 0.2 ? 'elder' : r < 0.27 ? 'child' : 'adult'; }
    return People.makeLook(rand, k);
  }
  function applyLook(i, L) { crowd.setLook(i, L); }

  // ------------------------------------------------------------ peatones: destinos con sentido
  const CAT = {
    school: ['school', 'kindergarten', 'childcare', 'language_school'],
    shop: ['supermarket', 'bakery', 'pharmacy', 'greengrocer', 'butcher', 'convenience', 'hairdresser', 'kiosk', 'newsagent', 'stationery', 'hardware', 'clothes', 'bank', 'atm', 'post_box', 'tobacco', 'seafood', 'beauty', 'optician', 'florist', 'variety_store', 'houseware', 'pet', 'laundry', 'dentist', 'clinic', 'veterinary', 'townhall', 'library', 'general', 'chocolate', 'health_food', 'computer', 'electronics', 'fabric'],
    bar: ['cafe', 'restaurant', 'bar', 'pub', 'fast_food', 'ice_cream', 'coffee'],
    leisure: ['park', 'playground', 'fountain', 'bench', 'place_of_worship', 'social_centre', 'community_centre', 'dog_park', 'pitch', 'sports_centre', 'drinking_water'],
  };
  const catOf = {}; for (const [c, L] of Object.entries(CAT)) for (const k of L) catOf[k] = c;
  const destB = { school: new Buckets(60), shop: new Buckets(60), bar: new Buckets(60), leisure: new Buckets(60) };
  const _gn = [];
  function nodeNear(x, z, r) {
    const L = PG.grid.near(x, z, r, _gn); let best = null, bd = 1e9;
    for (const n of L) { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; best = n; } }
    return best;
  }
  for (const p of town.pois || []) {
    const c = catOf[p.k]; if (!c) continue;
    const n = nodeNear(p.p[0], p.p[1], 30) || (c === 'school' || c === 'leisure' ? nodeNear(p.p[0], p.p[1], 70) : null);
    if (n) destB[c].add(n.x, n.z, { n, x: p.p[0], z: p.p[1], k: p.k, name: p.n });
  }
  PG.good.forEach((n, i) => { if ((n.tag === 'plaza' || n.tag === 'park') && i % 3 === 0) destB.leisure.add(n.x, n.z, { n, x: n.x, z: n.z, k: n.tag }); });
  function goalWeights(h) {
    if (h >= 7.6 && h < 9.4) return { school: 0.5, shop: 0.1, bar: 0.17, leisure: 0.05, wander: 0.18 };
    if (h >= 9.4 && h < 13.5) return { school: 0.02, shop: 0.5, bar: 0.14, leisure: 0.12, wander: 0.22 };
    if (h >= 13.5 && h < 16) return { school: h < 14.4 ? 0.22 : 0, shop: 0.08, bar: 0.45, leisure: 0.05, wander: 0.35 };
    if (h >= 16 && h < 21) return { school: h < 17.2 ? 0.14 : 0, shop: 0.24, bar: 0.12, leisure: 0.45, wander: 0.15 };
    if (h >= 21 || h < 1.5) return { bar: 0.55, leisure: 0.08, wander: 0.37 };
    return { bar: 0.15, wander: 0.85 };
  }
  // A* sobre el grafo peatonal (pasos marcados preferidos; cruzar sin paso, solo si compensa mucho)
  const NPN = PG.nodes.length, gS = new Float32Array(NPN), stamp = new Int32Array(NPN), fromN = new Int32Array(NPN); let gen = 0;
  const hp = [];
  const hpush = (f, i) => { hp.push(f, i); let k = hp.length / 2 - 1; while (k > 0) { const q = (k - 1) >> 1; if (hp[2 * q] <= hp[2 * k]) break; [hp[2 * q], hp[2 * k]] = [hp[2 * k], hp[2 * q]]; [hp[2 * q + 1], hp[2 * k + 1]] = [hp[2 * k + 1], hp[2 * q + 1]]; k = q; } };
  const hpop = () => {
    const i = hp[1], n = hp.length / 2 - 1; hp[0] = hp[2 * n]; hp[1] = hp[2 * n + 1]; hp.length -= 2;
    let k = 0; for (;;) { const a = 2 * k + 1, b = a + 1; let m = k; if (a < n && hp[2 * a] < hp[2 * m]) m = a; if (b < n && hp[2 * b] < hp[2 * m]) m = b; if (m === k) break; [hp[2 * m], hp[2 * k]] = [hp[2 * k], hp[2 * m]]; [hp[2 * m + 1], hp[2 * k + 1]] = [hp[2 * k + 1], hp[2 * m + 1]]; k = m; }
    return i;
  };
  function pedRoute(a, b, maxN = 2600) {
    if (!a || !b) return null;
    gen++; hp.length = 0; gS[a.id] = 0; stamp[a.id] = gen; fromN[a.id] = -1; hpush(Math.hypot(a.x - b.x, a.z - b.z), a.id);
    let pops = 0;
    while (hp.length) {
      const u = hpop(); if (u === b.id) break;
      if (++pops > maxN) return null;
      const nu = PG.nodes[u];
      for (let k = 0; k < nu.an.length; k++) {
        const w = nu.an[k]; if (!w.ok) continue;
        const f = nu.af[k], len = Math.hypot(w.x - nu.x, w.z - nu.z);
        const c = gS[u] + len * (f & 1 ? (f & 2 ? 1.2 : 2.2) : 1) + (f === 1 ? 10 : 0);
        if (stamp[w.id] === gen && gS[w.id] <= c) continue;
        stamp[w.id] = gen; gS[w.id] = c; fromN[w.id] = u; hpush(c + Math.hypot(w.x - b.x, w.z - b.z), w.id);
      }
    }
    if (stamp[b.id] !== gen) return null;
    const out = []; for (let u = b.id; u !== -1; u = fromN[u]) out.push(PG.nodes[u]);
    return out.reverse();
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
      from: null, to: null, prev: null, cross: false, marked: false, lane: (rand() - 0.5) * 0.7, active: false,
      t: rand() * 10, amp: 0, run: 0, home: null, talk: 0, talkT: rand() * 3, headYaw: 0, headT: rand() * 5,
      fall: null, pitch: 0, roll: 0, lift: 0, spin: 0, stuckT: 0, lastD: 1e9, fleeX: 0, fleeZ: 0, wait: 0, gest: rand() * 6,
      nightKeep: rand() < 0.22, anim: People.newAnim(i + rand()), vs: 0, lx: 0, lz: 0, greetT: 0, waveT: 0,
      route: null, ri: 0, goal: null, goalCat: '', lead: null, follower: null, partner: null, metT: 0, dog: null, angryAfter: false, hurry: 1,
    };
    p.baseLook = p.look;
    applyLook(i, p.look);
    peds.push(p); return p;
  }
  function setLook(p, L) { p.look = L; applyLook(p.i, L); }
  // destino según la hora: ruta con A*; si no hay nada cerca, paseo sin rumbo (vuelta a casa)
  let routeBudget = 3;                     // A* por fotograma (para no tener picos)
  function assignGoal(p, at) {
    p.route = null; p.goal = null; p.goalCat = '';
    if (routeBudget <= 0) return;
    const w = goalWeights(hourNow()); let tot = 0; for (const k in w) tot += w[k];
    let r = rand() * tot, cat = 'wander'; for (const k in w) { r -= w[k]; if (r <= 0) { cat = k; break; } }
    if (cat === 'wander') return;
    const cx = ps.mode === 'coche' ? ps.car.x : ps.x, cz = ps.mode === 'coche' ? ps.car.z : ps.z;
    const d = destB[cat].sample(at.x, at.z, 20, 150, rand, q => q.n, q => Math.hypot(q.n.x - cx, q.n.z - cz) < 175, 12);
    if (!d) return;
    routeBudget--;
    const rt = pedRoute(at, d.n, 1800); if (!rt || rt.length < 2) return;
    p.route = rt; p.ri = 0; p.goal = d; p.goalCat = cat;
  }
  function placeWalker(p, minD, maxD, initial) {
    const cx = ps.mode === 'coche' ? ps.car.x : ps.x, cz = ps.mode === 'coche' ? ps.car.z : ps.z;
    const n = PG.buckets.sample(cx, cz, minD, maxD, rand, q => q, (n, d) =>
      (initial || !visible(n.x, n.z, 0.15)) && !nearPed.near(n.x, n.z, 2, _nb).length, 40);
    if (!n) return false;
    p.lead = null; p.partner = null; p.follower = null;
    p.from = n; p.prev = null; p.x = n.x; p.z = n.z;
    assignGoal(p, n);
    // de camino al cole: muchos son niños (y a veces van con un adulto)
    const kid = p.goalCat === 'school' && rand() < 0.55;
    if (kid !== !!p.look.child || p.look !== p.baseLook) setLook(p, kid ? makeLook('child') : p.baseLook.child && p.goalCat !== 'school' ? makeLook('adult') : p.baseLook);
    chooseNext(p, n);
    if (p.to) { p.h = Math.atan2(p.to.x - p.x, -(p.to.z - p.z)); if (initial && !p.cross) { const t = rand() * 0.8; p.x = lerp(n.x, p.to.x, t); p.z = lerp(n.z, p.to.z, t); } }
    if (p.cross) { p.state = 'wait'; p.wait = 0; } else p.state = 'walk';
    p.v = p.look.speed; p.active = true; p.fall = null; p.pitch = p.roll = p.lift = 0; p.hurry = 1;
    p.dog = null;
    if (!p.look.child && (p.goalCat === 'leisure' || p.goalCat === '') && rand() < 0.2) giveDog(p);
    if (!initial && p.look.child && p.goalCat === 'school') addCompanion(p);
    return true;
  }
  function addCompanion(kid) {
    const q = peds.find(o => o.role === 'walk' && !o.active && o !== kid);
    if (!q || rand() < 0.35) return;
    if (q.look !== q.baseLook || q.look.child) setLook(q, q.baseLook.child ? makeLook('adult') : q.baseLook);
    q.active = true; q.lead = kid; kid.follower = q; q.route = null; q.goal = null; q.goalCat = 'school';
    q.x = kid.x + (rand() - 0.5); q.z = kid.z + (rand() - 0.5); q.h = kid.h; q.state = 'follow'; q.fall = null; q.pitch = q.roll = q.lift = 0; q.dog = null;
  }
  function chooseNext(p, at) {
    // con ruta: el siguiente nodo de la ruta
    if (p.route) {
      if (p.route[p.ri] !== at) { const k = p.route.indexOf(at, p.ri); if (k >= 0) p.ri = k; else p.route = null; }
      if (p.route && p.ri + 1 < p.route.length) {
        const nx = p.route[p.ri + 1], k = at.an.indexOf(nx);
        if (k >= 0) { const f = at.af[k]; p.ri++; p.prev = at; p.from = at; p.to = nx; p.cross = !!(f & 1); p.marked = !!(f & 2); if (p.cross) { p.state = 'wait'; p.wait = 0; } return; }
        p.route = null;
      }
    }
    // sin rumbo: de vez en cuando se acuerda de un recado (según la hora)
    if (!p.route && !p.lead && !p.follower && p.role === 'walk' && rand() < 0.07) {
      assignGoal(p, at);
      if (p.route) {
        if (p.goalCat === 'school' && !p.look.child && !visible(p.x, p.z, 0.2) && rand() < 0.5) setLook(p, makeLook('child'));
        return chooseNext(p, at);
      }
    }
    const all = at.an.map((n, k) => ({ n, cross: !!(at.af[k] & 1), marked: !!(at.af[k] & 2) }));
    const opts = all.filter(e => e.n.ok && e.n !== p.prev);
    const list = opts.length ? opts : all.filter(e => e.n.ok);
    if (!list.length) { p.to = null; return; }
    // sin rumbo: se cruza poco, y mejor por los pasos marcados
    let tot = 0; const w = list.map(e => { const v = e.cross ? (e.marked ? 0.5 : 0.15) : 1; tot += v; return v; });
    let r = rand() * tot, k = 0; for (; k < list.length - 1; k++) { r -= w[k]; if (r <= 0) break; }
    const e = list[k];
    p.prev = at; p.from = at; p.to = e.n; p.cross = e.cross; p.marked = e.marked;
    if (e.cross) { p.state = 'wait'; p.wait = 0; }
  }

  // ------------------------------------------------------------ perros (algunos paseantes)
  const MAXDOG = 8, dogs = [];
  const dogMesh = new THREE.InstancedMesh(dogGeometry(THREE), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), MAXDOG);
  const leashMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5), new THREE.MeshBasicMaterial({ color: 0x2a2a2a }), MAXDOG);
  for (const m of [dogMesh, leashMesh]) { m.name = 'npc-dogs'; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); for (let i = 0; i < MAXDOG; i++) m.setMatrixAt(i, ZERO); scene.add(m); }
  dogMesh.castShadow = true;
  const DOGC = [0x7a5230, 0xe8dcc0, 0x222222, 0xb08850, 0x9a9a9a, 0x5a3a20];
  for (let i = 0; i < MAXDOG; i++) { dogs.push({ i, owner: null, x: 0, z: 0, h: 0, t: rand() * 5, side: rand() < 0.5 ? 1 : -1, sniff: 0 }); dogMesh.setColorAt(i, col.setHex(DOGC[i % DOGC.length])); }
  dogMesh.instanceColor.needsUpdate = true;
  function giveDog(p) {
    const d = dogs.find(d => !d.owner || !d.owner.active || d.owner.dog !== d); if (!d) return;
    if (d.owner && d.owner.dog === d) d.owner.dog = null;
    d.owner = p; p.dog = d; d.x = p.x + Math.sin(p.h) * 1.2; d.z = p.z - Math.cos(p.h) * 1.2; d.h = p.h;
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
  function visible(x, z, margin = 0) {
    const dx = x - camera.position.x, dz = z - camera.position.z, d = Math.hypot(dx, dz) || 1;
    camera.getWorldDirection(_dir);
    const fl = Math.hypot(_dir.x, _dir.z) || 1;
    return (dx * _dir.x + dz * _dir.z) / (d * fl) > 0.35 - margin && d < 280;
  }
  scanBenches();
  for (let k = 0; k < 10; k++) newPed('sit', rand() < 0.55 ? 'elder' : 'adult');
  while (peds.length < MAXP) newPed('walk', rand() < 0.12 ? 'teen' : 'adult');
  for (const p of statics) { p.x = p.home.x; p.z = p.home.z; p.h = p.home.h; p.state = p.role; p.active = true; }
  for (const p of peds) if (p.role === 'sit') seat(p, true);
  nearPed.clear(); for (const p of peds) if (p.active) nearPed.add(p);

  // ------------------------------------------------------------ red vial: metadatos por carril
  // velocidad por tipo de vía y zona (avenidas 40–50, calles 20–30, casco 15–20 km/h), jerarquía para la
  // prioridad, señales reales de stop/ceda al final del carril, pasos de peatones y paradas de autobús
  const RANK = { secondary: 3, secondary_link: 2, tertiary: 2, tertiary_link: 2, unclassified: 1, residential: 1, living_street: 0 };
  const crossG = new Grid(8); for (const p of town.pois || []) if (p.k === 'crossing') crossG.add({ x: p.p[0], z: p.p[1] });
  const endG = new Grid(16), laneG = new Grid(12);
  RG.lanes.forEach((l, ix) => {
    l.ix = ix;
    const mid = l.pts[l.pts.length >> 1];
    l.dens = density(mid.x, mid.z);
    const k = l.e.k, avenida = /^avenida/i.test(l.e.name || '') || ((k === 'secondary' || k === 'tertiary') && l.e.nl >= 2);
    let vm = avenida ? 13.2 : ({ secondary: 12, tertiary: 10.5, secondary_link: 9.5, tertiary_link: 9, unclassified: 9.5, residential: 7.8, living_street: 4.4 }[k] || 7.5);
    if (l.dens > 0.4) vm = Math.min(vm, avenida ? 10 : 5.4);
    else if (l.dens > 0.2) vm = Math.min(vm, avenida ? 12.5 : 7.6);
    let ws = 0; for (const p of l.pts) ws += p.rc + p.lc; l.wAvg = ws / l.pts.length;
    if (l.wAvg < 4.6) vm = Math.min(vm, 5.6);
    if (l.e.ring) vm = Math.min(vm, 7.5);
    l.vmax = vm; l.avenida = avenida;
    l.rank = l.e.ring ? 9 : (RANK[k] ?? 1) + (avenida ? 1 : 0);
    l.sign = null; l.cross = []; l.stops = []; l.closed = 0;
    for (const p of l.pts) for (const c of crossG.near(p.x, p.z, 3.2, _nb)) {
      const d = Math.hypot(c.x - p.x, c.z - p.z), q = l.cross.find(q => q.c === c);
      if (!q) l.cross.push({ s: p.s, c, d }); else if (d < q.d) { q.s = p.s; q.d = d; }
    }
    l.cross.sort((a, b) => a.s - b.s);
    const e = l.pts[l.pts.length - 1]; endG.add({ x: e.x, z: e.z, l });
    for (let i = 0; i + 1 < l.pts.length; i++) laneG.add({ x: l.pts[i].x, z: l.pts[i].z, l, i });
  });
  let nSign = 0;
  for (const poi of town.pois || []) {
    if (poi.k !== 'stop' && poi.k !== 'give_way') continue;
    const [x, z] = poi.p; let best = null, bd = 9;
    for (const q of endG.near(x, z, 14, _nb)) {
      const l = q.l, rx = -l.d1.z, rz = l.d1.x;
      const d = Math.hypot(x - (q.x + rx * 2.5 - l.d1.x), z - (q.z + rz * 2.5 - l.d1.z));
      if (d < bd) { bd = d; best = l; }
    }
    if (best) { best.sign = poi.k === 'stop' ? 'stop' : best.sign || 'give_way'; nSign++; }
  }
  for (const l of RG.lanes) { const n = l.to; n.maxIn = Math.max(n.maxIn || 0, l.e.ring ? 0 : l.rank); if (l.e.ring) n.ring = true; }
  // glorietas: grupos de carriles del anillo y su capacidad (para no entrar si está llena o atascada)
  const rings = [];
  for (const l of RG.lanes) {
    if (!l.e.ring || l.ringG !== undefined) continue;
    const g = { id: rings.length, len: 0, cap: 1 }; rings.push(g);
    const st = [l]; l.ringG = g.id;
    while (st.length) {
      const u = st.pop(); g.len += u.len + 4; u.from.ringG = u.to.ringG = g.id;
      for (const o of [...u.next, ...u.to.out, ...u.from.inn]) if (o.e.ring && o.ringG === undefined) { o.ringG = g.id; st.push(o); }
    }
  }
  for (const g of rings) g.cap = Math.max(2, Math.floor(g.len / 9));
  // calles de doble sentido donde no caben dos coches: se espera en la esquina si viene alguien de frente
  { const byE = new Map(); for (const l of RG.lanes) { let L = byE.get(l.e); if (!L) byE.set(l.e, L = []); L.push(l); }
    for (const L of byE.values()) if (L.length === 2 && Math.min(L[0].wAvg, L[1].wAvg) < 4.2) for (const l of L) l.narrow = true;
    // calles de doble sentido de < 4,5 m: sentido único «efectivo» para el tráfico (el contrario casi no se elige)
    for (const L of byE.values()) if (L.length === 2 && Math.max(L[0].wAvg, L[1].wAvg) < 4.5) for (const l of L) if (!l.fwd) l.contra = true;
    // Tramos estrechos (calles de doble sentido donde no se cruzan dos coches con holgura, < 4,9 m): se agrupan
    // los tramos estrechos seguidos (unidos por nodos sin cruce) en un «pasillo» que se reserva por sentido,
    // como en los pueblos: si viene alguien de frente por el pasillo, se espera en la boca hasta que salga.
    // Dos niveles: «estrecho» (< 4,9 m: no se cruzan dos coches; reserva para todos) y «estrecho para el
    // autobús» (< 6,8 m: un autobús no se cruza con nadie; ahí solo choca la reserva si uno de los dos es autobús).
    // separación entre los ejes de los dos sentidos (donde los carriles casi se tocan no se cruzan dos coches
    // aunque la calzada dibujada sea ancha: calles sin calzada dibujada, estrechamientos, coches aparcados)
    const sepOf = (A, B) => {
      let m = 0, n = 0;
      for (let i = 0; i < A.pts.length; i += 2) {
        const p = A.pts[i]; let b = 1e9;
        for (let k = 0; k + 1 < B.pts.length; k++) {
          const a0 = B.pts[k], a1 = B.pts[k + 1], dx = a1.x - a0.x, dz = a1.z - a0.z, L2 = dx * dx + dz * dz || 1e-9;
          const t = clamp(((p.x - a0.x) * dx + (p.z - a0.z) * dz) / L2, 0, 1), d = Math.hypot(p.x - a0.x - dx * t, p.z - a0.z - dz * t);
          if (d < b) b = d;
        }
        if (b < 1e8) { m += Math.min(b, 6); n++; }
      }
      return n ? m / n : 9;
    };
    for (const L of byE.values()) if (L.length === 2) L.sep = sepOf(L[0], L[1]);
    let nCor = 0;
    for (const [W, SEP, strict, key] of [[4.9, 2.6, true, 'cor'], [6.8, 3.4, false, 'corB']]) {
      const narrowE = new Set();
      for (const L of byE.values()) if (L.length === 2 && (Math.min(L[0].wAvg, L[1].wAvg) < W || L.sep < SEP)) { narrowE.add(L[0].e); if (strict) for (const l of L) l.narrow = true; }
      for (const e0 of narrowE) {
        if (e0[key]) continue;
        const cor = { id: nCor++, users: new Map(), want: null, len: 0, strict };
        e0[key] = cor; e0[key + 's'] = 1; const st = [e0];
        while (st.length) {
          const e = st.pop(); cor.len += e.len;
          for (const [n, sg] of [[e.b, e[key + 's']], [e.a, -e[key + 's']]]) {         // (sg: sentido del pasillo al salir por n)
            if (n.edges.length !== 2) continue;
            const o = n.edges[0] === e ? n.edges[1] : n.edges[0];
            if (!narrowE.has(o) || o[key]) continue;
            o[key] = cor; o[key + 's'] = o.a === n ? sg : -sg; st.push(o);
          }
        }
      }
    }
    // lane.cl: pasillos a los que pertenece el carril, como [pasillo, sentido, …]
    for (const l of RG.lanes) {
      const cl = [];
      for (const key of ['cor', 'corB']) if (l.e[key]) cl.push(l.e[key], l.fwd ? l.e[key + 's'] : -l.e[key + 's']);
      l.cl = cl.length ? cl : null;
      // pasillo estrecho de doble sentido (no se cruzan dos coches): en la práctica los vecinos lo usan casi
      // como de sentido único (un sentido por pasillo, el mismo en todos sus tramos) y el tráfico de paso va
      // por las colectoras; el otro sentido sigue permitido pero casi no se elige
      if (l.e.cor && l.e.cor.strict && (l.fwd ? l.e.cors : -l.e.cors) < 0) l.contra = true;
    } }
  // calles sin más salida que una media vuelta cerrada (el resto del cruce no tiene paso): se evitan
  // (y las que solo llevan a una de esas)
  for (const l of RG.lanes) l.trap = l.next.length > 0 && l.next.every(o => l.d1.x * o.d0.x + l.d1.z * o.d0.z < -0.5);
  for (let it = 0, ch = true; ch && it < 8; it++) { ch = false; for (const l of RG.lanes) if (!l.trap && l.next.length && l.next.every(o => o.trap || l.d1.x * o.d0.x + l.d1.z * o.d0.z < -0.5)) { l.trap = true; ch = true; } }
  // carriles que solo llevan fuera del término (la patrulla de ronda no se va del pueblo)
  for (const l of RG.lanes) l.exitOnly = !!l.sink;
  for (let it = 0, ch = true; ch && it < 30; it++) { ch = false; for (const l of RG.lanes) if (!l.exitOnly && l.next.length && l.next.every(o => o.exitOnly)) { l.exitOnly = true; ch = true; } }
  // ------------------------------------------------------------ líneas reales de autobús (public/data/bus.json)
  // Recorrido del Consorcio (api.ctan.es) dentro del término: se casa la polilínea real con el grafo de carriles
  // (Dijkstra con coste de pasillo: lejos de la polilínea o a contramano sale carísimo), parada a parada; en los
  // extremos donde la línea real sale del término, el autobús da la vuelta por el camino más corto sin salir de
  // él (glorieta o manzana) y hace el sentido contrario. Solo carriles y giros por los que cabe un autobús.
  const BL = { lines: [], stops: [], log: [] };
  const muniRing = busData?.muni || null;
  const inMuni = (x, z) => !muniRing || pointInPoly(x, z, muniRing);
  const borderD = (x, z) => {
    if (!muniRing) return 1e9; let b = 1e9;
    for (let i = 0, n = muniRing.length; i < n; i++) {
      const [ax, az] = muniRing[i], [bx, bz] = muniRing[(i + 1) % n], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1); b = Math.min(b, Math.hypot(x - ax - dx * t, z - az - dz * t));
    }
    return b;
  };
  const BHL = 5.8, BHW = 1.25;
  const laneBusC = new Map(), transBusC = new Map();
  function laneOkBus(l) {
    let r = laneBusC.get(l); if (r !== undefined) return r;
    r = l.wAvg >= 4.4 && !l.e.k.startsWith('living');
    for (let i = 0; r && i < l.pts.length; i++) {
      const a = l.pts[Math.max(0, i - 1)], b = l.pts[Math.min(l.pts.length - 1, i + 1)], p = l.pts[i];
      const back = Math.min(BHL, p.s + 2), fwd = Math.min(BHL, l.len - p.s + 2), c = (fwd - back) / 2, h = Math.atan2(b.x - a.x, -(b.z - a.z));
      if (SX.box(p.x + Math.sin(h) * c, p.z - Math.cos(h) * c, h, (fwd + back) / 2, BHW)) r = false;
    }
    laneBusC.set(l, r); return r;
  }
  // isletas de glorieta (anillos cerrados casi circulares del callejero): el autobús nunca las pisa
  const islands = [];
  for (const r of town.roads || []) {
    const n = r.p?.length || 0; if (n < 5 || Math.hypot(r.p[0][0] - r.p[n - 1][0], r.p[0][1] - r.p[n - 1][1]) > 0.5) continue;
    let per = 0, A = 0, cx = 0, cz = 0; for (let i = 0; i + 1 < n; i++) { const p = r.p[i], q = r.p[i + 1]; per += Math.hypot(q[0] - p[0], q[1] - p[1]); A += p[0] * q[1] - q[0] * p[1]; cx += p[0]; cz += p[1]; }
    if (per > 300 || 4 * Math.PI * Math.abs(A / 2) / (per * per) < 0.7) continue;
    islands.push({ p: r.p, x: cx / (n - 1), z: cz / (n - 1), rad: per / (2 * Math.PI) });
  }
  const onIsland = (x, z) => { if (R.at(x, z) === 2) return false; for (const q of islands) if ((x - q.x) ** 2 + (z - q.z) ** 2 < (q.rad + 1) ** 2 && pointInPoly(x, z, q.p)) return true; return false; };
  // huella del autobús en la curva de enlace: isleta (descarta la curva) y ruedas sobre la acera (se prefiere la que menos)
  const _bc = { x: 0, z: 0, dx: 0, dz: 0 }; let busIslN = 0;
  function busLinkScore(l, m, kf) {
    const C = RG.linkCurve(l, m, kf), n = Math.max(2, Math.ceil(C.dist / 0.8)); let off = 0;
    for (let i = 0; i <= n; i++) {
      C.at(i / n, _bc); const fx = _bc.dx, fz = _bc.dz, rx = -fz, rz = fx;
      for (let o = -BHL + 0.3; o <= BHL - 0.3; o += 1.4) for (const w of [-BHW + 0.15, 0, BHW - 0.15]) {
        const x = _bc.x + fx * o + rx * w, z = _bc.z + fz * o + rz * w;
        if (onIsland(x, z)) return -1;
      }
      for (const o of [BHL - 2.6, -BHL + 3]) for (const w of [-1.05, 1.05]) if (R.at(_bc.x + fx * o + rx * w, _bc.z + fz * o + rz * w) !== 2) off++;
    }
    return off;
  }
  function transBus(l, m) {            // curvatura de enlace con la que cabe el autobús (o -1)
    const k = l.ix * 16384 + m.ix; let r = transBusC.get(k); if (r !== undefined) return r;
    r = -1; let best = 1e9, any = -1;
    for (const kf of [l.nkf?.[l.next.indexOf(m)] ?? 0.42, 0.55, 0.68, 0.3, 0.22, 0.85, [0.6, 0.3], [0.3, 0.6], [0.75, 0.4], [0.4, 0.75]]) {
      if (!RG.connClear(l, m, BHL, BHW, kf)) continue;
      if (any === -1) any = kf;
      const sc = busLinkScore(l, m, kf); if (sc < 0) continue;       // pisa una isleta: no
      if (sc < best) { best = sc; r = kf; if (!sc) break; }
    }
    if (r === -1 && any !== -1) { r = any; busIslN++; }
    transBusC.set(k, r); return r;
  }
  // metros de carril fuera del término (un carril que roza el límite unos metros no cuenta como «salir del pueblo»)
  const laneOutC = new Map();
  function laneOut(l) {
    let r = laneOutC.get(l); if (r !== undefined) return r; r = 0;
    for (let i = 0; i + 1 < l.pts.length; i++) { const a = l.pts[i], b = l.pts[i + 1]; if (!inMuni((a.x + b.x) / 2, (a.z + b.z) / 2)) r += b.s - a.s; }
    laneOutC.set(l, r); return r;
  }
  const laneIn = l => laneOut(l) < 1;
  // pasillo: distancia (con penalización por sentido) de un punto a un trozo de la polilínea real
  function makeCorr(P) {
    const C = 25, g = new Map(), S = [];
    for (let k = 0; k + 1 < P.length; k++) {
      const [ax, az] = P[k], [bx, bz] = P[k + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.2) continue;
      const sg = { ax, az, dx: (bx - ax) / L, dz: (bz - az) / L, L }; S.push(sg);
      for (let i = Math.floor(Math.min(ax, bx) / C) - 1; i <= Math.floor(Math.max(ax, bx) / C) + 1; i++) for (let j = Math.floor(Math.min(az, bz) / C) - 1; j <= Math.floor(Math.max(az, bz) / C) + 1; j++) { const key = i * 100003 + j; let L2 = g.get(key); if (!L2) g.set(key, L2 = []); L2.push(sg); }
    }
    return (x, z, dx, dz) => {
      const L = g.get(Math.floor(x / C) * 100003 + Math.floor(z / C)); let best = 60;
      if (L) for (const sg of L) {
        let t = (x - sg.ax) * sg.dx + (z - sg.az) * sg.dz; t = t < 0 ? 0 : t > sg.L ? sg.L : t;
        const d = Math.hypot(x - sg.ax - sg.dx * t, z - sg.az - sg.dz * t), dot = dx * sg.dx + dz * sg.dz;
        const pn = d + (dot < 0.4 ? 40 : (1 - dot) * 8); if (pn < best) best = pn;
      }
      return best;
    };
  }
  function laneCost(l, corr) {
    let c;
    if (corr) {
      let sum = 0, n = 0;
      for (let i = 0; i + 1 < l.pts.length; i++) { const a = l.pts[i], b = l.pts[i + 1], d = norm(b.x - a.x, b.z - a.z); sum += corr((a.x + b.x) / 2, (a.z + b.z) / 2, d.x, d.z); n++; }
      const m = sum / Math.max(1, n); c = l.len * (1 + (m / 4) ** 2) + 2;
    } else c = l.len * (l.wAvg < 5 ? 3 : 1) * (l.rank < 1 ? 3 : 1) + 4;
    const out = laneOut(l);
    return out < 1 ? c : out < 30 ? c + out * 30 : c + 1e5;
  }
  // Dijkstra entre carriles (montículo propio con coste)
  const NL = RG.lanes.length, ld = new Float64Array(NL), lst = new Int32Array(NL), lpv = new Int32Array(NL); let lgen = 0;
  function busLeg(la, lb, corr, strict = false) {
    lgen++; const H = []; const push = (c, i) => { H.push([c, i]); let k = H.length - 1; while (k > 0) { const q = (k - 1) >> 1; if (H[q][0] <= H[k][0]) break; [H[q], H[k]] = [H[k], H[q]]; k = q; } };
    const pop = () => { const top = H[0], last = H.pop(); if (H.length) { H[0] = last; let k = 0; for (;;) { const a = 2 * k + 1, b = a + 1; let m = k; if (a < H.length && H[a][0] < H[m][0]) m = a; if (b < H.length && H[b][0] < H[m][0]) m = b; if (m === k) break; [H[m], H[k]] = [H[k], H[m]]; k = m; } } return top; };
    const cost = new Map(), cOf = l => { let c = cost.get(l); if (c === undefined) cost.set(l, c = laneCost(l, corr)); return c; };
    for (const o of la.next) { if (!laneOkBus(o) || transBus(la, o) < 0 || (strict && laneOut(o) >= 6)) continue; const c = cOf(o); ld[o.ix] = c; lst[o.ix] = lgen; lpv[o.ix] = -1; push(c, o.ix); }
    let pops = 0, found = false;
    while (H.length) {
      const [c, u] = pop(); if (c > ld[u]) continue;
      if (u === lb.ix) { found = true; break; }
      if (++pops > 30000) break;
      const lu = RG.lanes[u];
      for (const o of lu.next) {
        if (lst[o.ix] === lgen && ld[o.ix] <= c) continue;
        if (!laneOkBus(o) || transBus(lu, o) < 0 || (strict && laneOut(o) >= 6)) continue;
        // media vuelta encubierta (dos giros seguidos por un tramo corto, sin glorieta): un autobús no la hace
        const uturn = !o.e.ring && o.len < 28 && lu.d1.x * o.d1.x + lu.d1.z * o.d1.z < -0.7 ? 3000 : 0;
        const cc = c + cOf(o) + uturn;
        if (lst[o.ix] === lgen && ld[o.ix] <= cc) continue;
        lst[o.ix] = lgen; ld[o.ix] = cc; lpv[o.ix] = u; push(cc, o.ix);
      }
    }
    if (!found) return null;
    const out = []; for (let u = lb.ix; u !== -1; u = lpv[u]) out.push(RG.lanes[u]);
    return out.reverse();
  }
  // punto de la polilínea más cercano a (x,z), buscando hacia delante desde k0
  function projPoly(P, x, z, k0 = 0) {
    let best = 1e9, bk = k0, bt = 0;
    for (let k = k0; k + 1 < P.length; k++) {
      const [ax, az] = P[k], [bx, bz] = P[k + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - ax) * dx + (z - az) * dz) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      if (d < best - 1e-6) { best = d; bk = k; bt = t; }
    }
    const [ax, az] = P[bk], [bx, bz] = P[Math.min(bk + 1, P.length - 1)], dd = norm(bx - ax, bz - az);
    return { k: bk, t: bt, d: best, x: ax + (bx - ax) * bt, z: az + (bz - az) * bt, dx: dd.x, dz: dd.z };
  }
  // carril (apto para el autobús) en el sentido dado más cercano a un punto; con «right», el punto a la derecha
  function snapWay(x, z, dx, dz, right, maxD = 32) {
    let best = null, bs = 1e9;
    for (const q of laneG.near(x, z, maxD, [])) {
      const l = q.l, a = l.pts[q.i], b = l.pts[q.i + 1], L = Math.hypot(b.x - a.x, b.z - a.z) || 1, ux = (b.x - a.x) / L, uz = (b.z - a.z) / L;
      const dot = ux * dx + uz * dz; if (dot < 0.5 || (right && l.e.ring)) continue;
      let t = ((x - a.x) * ux + (z - a.z) * uz); const tc = clamp(t, 0, L);
      const lat = (x - a.x) * -uz + (z - a.z) * ux;
      if (right && lat < -0.5) continue;
      const dist = Math.hypot(x - a.x - ux * tc, z - a.z - uz * tc);
      // las paradas, en un tramo recto y largo (nunca en una glorieta ni en un trocito de cruce)
      const sc = dist + (1 - dot) * 6 + (laneOkBus(l) ? 0 : 400) + (laneOut(l) < 30 ? 0 : 40) + (right && lat > 9 ? 20 : 0) + (right && l.len < 6 ? 12 : 0);
      const s = a.s + tc;
      const lo = Math.min(right ? 0.5 : 3, l.len / 2), hi = Math.max(l.len - (right ? 0.5 : 3), l.len / 2);
      const ss = clamp(s, lo, hi);
      if (sc < bs) { bs = sc; best = { l, s: ss, i: q.i, x: a.x + ux * tc, z: a.z + uz * tc, lat, sc }; }
    }
    return best;
  }
  const osmStops = (town.pois || []).filter(p => p.k === 'bus_stop');
  for (const LD of (ctx.query?.get('nobus') ? [] : busData?.lines) || []) {
    // 1) cada sentido: puntos de paso cada ~250 m a lo largo de la polilínea real (solo dentro del término)
    const dirs = LD.dirs.map((D, di) => {
      const P = D.pts || []; if (P.length < 2) return null;
      let k0 = 0, k1 = P.length - 1;
      if (D.in) { while (k0 < k1 && !inMuni(P[k0][0], P[k0][1])) k0++; k0 = Math.min(k0 + 1, k1); }
      if (D.out) { while (k1 > k0 && !inMuni(P[k1][0], P[k1][1])) k1--; k1 = Math.max(k1 - 1, k0); }
      const via = []; let acc = 1e9;
      for (let k = k0; k <= k1; k++) {
        if (k > k0) acc += Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]);
        if (acc < 250 && k !== k1) continue;
        const [x, z] = P[k], q = P[Math.min(k + 1, P.length - 1)], pq = P[Math.max(k - 1, 0)], dd = norm(q[0] - pq[0], q[1] - pq[1]);
        const sn = snapWay(x, z, dd.x, dd.z, false, 26);
        if (sn && sn.sc < 40) { via.push({ di, pk: k, l: sn.l, s: sn.s, x, z }); acc = 0; }
      }
      return via.length ? { di, D, P, via } : null;
    }).filter(Boolean);
    if (!dirs.length) { BL.log.push(`${LD.id}: sin recorrido encajable`); continue; }
    if (ctx.query?.get('buslog')) for (const A of dirs) BL.log.push(`  sentido ${A.di + 1}: ` + A.via.map(w => `(${w.x.toFixed(0)},${w.z.toFixed(0)})→#${w.l.ix}${w.l.e.ring ? 'R' : ''}@${w.s.toFixed(0)}/${w.l.len.toFixed(0)}`).join(' '));
    const lenOf = L => L.reduce((a, l) => a + l.len, 0);
    // 2) vueltas en los extremos: del último punto de un sentido al primero del siguiente, SIN salir del término
    //    (glorieta o manzana por la que quepa el autobús). Si desde el límite no se puede, se da la vuelta antes
    //    (se recortan los extremos); si la vuelta sale muy larga, también se prueba a darla antes.
    const turns = [];
    for (let k = 0; k < dirs.length; k++) {
      const A = dirs[k], B = dirs[(k + 1) % dirs.length];
      let r = null, guard = 0;
      while (guard++ < 14 && A.via.length > 1 && B.via.length > 1) {
        r = busLeg(A.via[A.via.length - 1].l, B.via[0].l, null, true);
        if (ctx.query?.get('buslog')) { const ea = A.via[A.via.length - 1], eb = B.via[0]; BL.log.push(`  vuelta ${A.di + 1}→${B.di + 1}: (${ea.x.toFixed(0)},${ea.z.toFixed(0)}) ${ea.l.e.name || '-'}#${ea.l.ix} ok=${laneOkBus(ea.l)} → (${eb.x.toFixed(0)},${eb.z.toFixed(0)}) ${eb.l.e.name || '-'}#${eb.l.ix} ok=${laneOkBus(eb.l)}: ${r ? lenOf(r).toFixed(0) + ' m' : 'no'}`); }
        if (r && lenOf(r) > 450) {
          // ¿sale más a cuenta dar la vuelta antes (p. ej. en una glorieta) que meterse por calles del límite?
          // coste = vuelta + 2 × lo que se deja de recorrer de la línea real
          const viaD = (V, a, b) => { let d = 0; for (let q = a; q < b; q++) d += Math.hypot(V[q + 1].x - V[q].x, V[q + 1].z - V[q].z); return d; };
          // (dar la vuelta por calles residenciales «cuesta» el triple: mejor una glorieta en una vía principal)
          const nat = L => L.reduce((a, l) => a + l.len * (l.rank <= 1 && !l.e.ring ? 3 : 1), 0);
          let bestAlt = null;
          for (let na = 0; na <= 3; na++) for (let nb = 0; nb <= 3; nb++) {
            if ((!na && !nb) || A.via.length - na < 2 || B.via.length - nb < 2) continue;
            const rr = busLeg(A.via[A.via.length - 1 - na].l, B.via[nb].l, null, true); if (!rr) continue;
            const cost = nat(rr) + 2 * (viaD(A.via, A.via.length - 1 - na, A.via.length - 1) + viaD(B.via, 0, nb));
            if (!bestAlt || cost < bestAlt.cost) bestAlt = { na, nb, rr, cost };
          }
          if (ctx.query?.get('buslog')) BL.log.push(`  vuelta ${A.di + 1}: ${lenOf(r).toFixed(0)} m; alternativa ${bestAlt ? bestAlt.na + '/' + bestAlt.nb + ' ' + bestAlt.cost.toFixed(0) : 'ninguna'}`);
          if (bestAlt && bestAlt.cost < nat(r) - 100) {
            BL.log.push(`${LD.id}: la vuelta del sentido ${A.di + 1} se da antes del límite (${lenOf(bestAlt.rr).toFixed(0)} m en vez de ${lenOf(r).toFixed(0)} m)`);
            A.via.length -= bestAlt.na; B.via.splice(0, bestAlt.nb); r = bestAlt.rr; break;
          }
        }
        if (r) break;
        // recortar el extremo más cercano al límite
        const ea = A.via[A.via.length - 1], eb = B.via[0];
        if (borderD(ea.x, ea.z) <= borderD(eb.x, eb.z)) A.via.pop(); else B.via.shift();
      }
      if (!r) { BL.log.push(`${LD.id}: no hay dónde dar la vuelta tras el sentido ${A.di + 1}`); turns.push(null); continue; }
      turns.push(r);
    }
    if (turns.some(t => !t)) continue;
    // 3) ciclo completo: cada sentido por su pasillo (trozo de polilínea entre puntos de paso) + vuelta
    const loop = [dirs[0].via[0].l]; let ok = true;
    const range = [];
    for (let k = 0; k < dirs.length && ok; k++) {
      const A = dirs[k]; range[k] = { from: loop.length - 1 };
      for (let j = 0; j + 1 < A.via.length; j++) {
        const u = A.via[j], w = A.via[j + 1];
        if (u.l === w.l && w.s > u.s + 1) continue;
        const r = busLeg(u.l, w.l, makeCorr(A.P.slice(Math.max(0, u.pk - 1), Math.min(A.P.length, w.pk + 2))));
        if (!r) { BL.log.push(`${LD.id}: sin camino en el sentido ${A.di + 1} cerca de (${w.x.toFixed(0)}, ${w.z.toFixed(0)})`); ok = false; break; }
        for (const l of r) loop.push(l);
      }
      range[k].to = loop.length - 1;
      const T = turns[k];
      range[k].toT = range[k].to + Math.max(0, T.length - 1);          // (las paradas pueden caer ya en la vuelta)
      if (k + 1 < dirs.length) for (const l of T) loop.push(l);
      else for (let m = 0; m < T.length - 1; m++) loop.push(T[m]);              // cierra el ciclo en loop[0]
    }
    if (!ok) continue;
    // 4) paradas reales sobre el recorrido de su sentido (a la derecha, a ≤ 30 m); con marquesina de OSM al lado, a su altura
    const s0 = [0]; for (let j = 0; j < loop.length; j++) s0.push(s0[j] + loop[j].len + 6);
    const line = { id: LD.id, ref: LD.ref || LD.id, name: LD.name, loop, s0, len: s0[loop.length], stops: [], dirs: LD.dirs.map(D => D.dest), signAt: [] };
    dirs.forEach((A, k) => {
      let cur = range[k].from;
      line.signAt.push({ li: range[k].from, di: A.di });
      const place = (x, z, maxD) => {
        let best = null, bd = maxD;
        for (let j = cur; j <= Math.min(range[k].toT, loop.length - 1); j++) {
          const l = loop[j]; if (l.e.ring) continue;
          for (let i = 0; i + 1 < l.pts.length; i++) {
            const p = l.pts[i], q = l.pts[i + 1], L = q.s - p.s || 1e-6, ux = (q.x - p.x) / L, uz = (q.z - p.z) / L;
            const t = clamp((x - p.x) * ux + (z - p.z) * uz, 0, L), d = Math.hypot(x - p.x - ux * t, z - p.z - uz * t), lat = (x - p.x) * -uz + (z - p.z) * ux;
            if (lat < -0.5 && d > 2) continue;
            if (d < bd) { bd = d; best = { j, i, s: p.s + t, l, lat }; }
          }
        }
        return best;
      };
      for (const st of A.D.stops) {
        // marquesina de OpenStreetMap junto a la parada del Consorcio y a la derecha del recorrido: se para a su altura
        let shelter = null, best = null;
        for (const o of osmStops) {
          if (Math.hypot(o.p[0] - st.p[0], o.p[1] - st.p[1]) > 28) continue;
          const b = place(o.p[0], o.p[1], 16); if (b && b.lat > 0.5) { shelter = o; best = b; }
        }
        if (!best) best = place(st.p[0], st.p[1], 32);
        const [x, z] = shelter ? shelter.p : st.p;
        if (!best) { BL.log.push(`${LD.id}: parada «${st.n}» fuera del recorrido dentro del término (se omite)`); continue; }
        // el autobús parado (11,6 m) no puede quedarse con la cola en el cruce o la glorieta de atrás ni con el
        // morro en el de delante: la parada se corre hacia delante dentro del tramo (o al siguiente)
        let j = best.j, sS = best.s;
        for (let g2 = 0; g2 < 5; g2++) {
          const l2 = loop[j], lo = BHL * 2 - 1.8, hi = l2.len - 3.4;
          if (l2.e.ring || hi < lo) { j = (j + 1) % loop.length; sS = 0; continue; }
          sS = clamp(sS, lo, hi); break;
        }
        cur = j;
        const l = loop[j]; let ii = 0; while (ii + 2 < l.pts.length && l.pts[ii + 1].s <= sS) ii++;
        const stop = { id: BL.stops.length, cid: st.id, name: st.n, x: st.p[0], z: st.p[1], shelter: !!shelter, sx: x, sz: z, line, li: j, s: sS, ls: s0[j] + sS, di: A.di, lane: l, rc: l.pts[ii].rc };
        if (j !== best.j || Math.abs(sS - best.s) > 8) { stop.sx = null; stop.shelter = false; }      // (ya no está junto a la marquesina)
        line.stops.push(stop); BL.stops.push(stop);
      }
    });
    line.stops.sort((a, b) => a.ls - b.ls);
    // cabecera real dentro del término (p. ej. la gasolinera de Pozoblanco): ahí el autobús descansa un poco
    LD.dirs.forEach((D, di) => { if (!D.in) { const st = line.stops.find(q => q.di === di); if (st) st.layover = 50; } });
    // el letrero cambia al empezar cada sentido
    line.signAt.sort((a, b) => a.li - b.li);
    line.byLi = new Map(); for (const st of line.stops) { let L = line.byLi.get(st.li); if (!L) line.byLi.set(st.li, L = []); L.push(st); }
    // horario: velocidad comercial ~26 km/h y ~16 s por parada; autobuses repartidos cada 6–10 min
    const VAV = 7.2, DW = 16;
    line.T = line.len / VAV + line.stops.length * DW + line.stops.reduce((a, q) => a + (q.layover || 0), 0);
    line.nb = Math.max(1, Math.round(line.T / 480)); if (line.T / line.nb > 600) line.nb++;
    // si el reparto queda por debajo de 6 min, la cabecera descansa más (como en la realidad)
    const lay = line.stops.find(q => q.layover);
    if (lay && line.T / line.nb < 360) { const add = 360 * line.nb - line.T + 5; lay.layover += add; line.T += add; }
    line.head = line.T / line.nb; line.VAV = VAV; line.DW = DW;
    // tiempo de llegada a cada parada dentro del ciclo
    let t = 0, sPrev = 0;
    for (const st of line.stops) { t += (st.ls - sPrev) / VAV; st.tArr = t; t += DW + (st.layover || 0); st.tDep = t; sPrev = st.ls; }
    line.streets = []; for (const l of loop) { const n = l.e.name || '(sin nombre)'; if (line.streets[line.streets.length - 1] !== n) line.streets.push(n); }
    BL.lines.push(line);
    BL.log.push(`${LD.id}: ${loop.length} carriles, ${(line.len / 1000).toFixed(2)} km, ${line.stops.length} paradas, vuelta ${(line.T / 60).toFixed(1)} min, ${line.nb} autobuses (cada ${(line.head / 60).toFixed(1)} min)`);
  }
  for (const m of BL.log) console.info('npc: autobús ' + m);
  const busStops = BL.stops;
  // sitio de espera de cada parada (junto a la marquesina o al poste, en la acera de la derecha) y postes
  // propios donde OpenStreetMap no tiene parada (y por tanto no hay marquesina)
  const posts = [];
  for (const st of busStops) {
    const l = st.lane, p = l.pts[clamp(Math.round(st.s / 3), 0, l.pts.length - 1)];
    let i = 0; while (i + 2 < l.pts.length && l.pts[i + 1].s <= st.s) i++;
    const a = l.pts[i], b = l.pts[i + 1], d = norm(b.x - a.x, b.z - a.z), t = clamp((st.s - a.s) / Math.max(0.01, b.s - a.s), 0, 1);
    const x0 = lerp(a.x, b.x, t), z0 = lerp(a.z, b.z, t);
    st.dx = d.x; st.dz = d.z; st.lx = x0; st.lz = z0;
    let spot = null;
    for (let r = Math.max(1.2, a.rc + 0.4); r < a.rc + 4 && !spot; r += 0.3) {
      const x = x0 - d.z * r, z = z0 + d.x * r;
      if (R.at(x, z) === 1 && !SX.pt(x, z)) { probe.x = x; probe.z = z; if (!collider.resolve(probe, 0.3)) spot = { x, z, r }; }
    }
    if (!spot) spot = { x: x0 - d.z * (a.rc + 0.6), z: z0 + d.x * (a.rc + 0.6), r: a.rc + 0.6 };
    if (!st.shelter) { st.sx = spot.x; st.sz = spot.z; posts.push({ x: spot.x, z: spot.z, h: Math.atan2(d.x, -d.z) }); st.post = true; }
    else if (R.at(st.sx, st.sz) !== 1) { st.sx = spot.x; st.sz = spot.z; }
  }
  // posición en el ciclo de la línea a partir del tiempo de horario τ ∈ [0, T)
  function busTauToS(line, tau) {
    let sPrev = 0, tPrev = 0;
    for (const st of line.stops) {
      if (tau < st.tArr) return sPrev + (tau - tPrev) * line.VAV;
      if (tau < st.tDep) return st.ls;
      sPrev = st.ls; tPrev = st.tDep;
    }
    return Math.min(line.len - 1, sPrev + (tau - tPrev) * line.VAV);
  }
  function busSToTau(line, s) {
    let sPrev = 0, tPrev = 0;
    for (const st of line.stops) { if (s <= st.ls) return tPrev + (s - sPrev) / line.VAV; sPrev = st.ls; tPrev = st.tDep; }
    return (tPrev + (s - sPrev) / line.VAV) % line.T;
  }

  // ------------------------------------------------------------ vehículos
  const VT = vehicleTemplates(THREE);
  const vehicles = [];
  // 14 turismos repartidos por tipologías (muchos compactos, utilitarios y SUV; alguna berlina y monovolumen; un
  // todoterreno y un antiguo), 3 furgonetas, 2 motos, un tractor y los autobuses. La clave es la de la malla; el
  // tipo lógico (v.type) de los turismos sigue siendo 'car'.
  const CARK = ['compacto', 'compacto', 'compacto', 'utilitario', 'utilitario', 'utilitario', 'suv', 'suv', 'suv', 'berlina', 'berlina', 'monovolumen', 'todoterreno', 'antiguo'].map(k => (VT.T['car_' + k] ? 'car_' + k : 'car_compacto'));
  const fleet = [...CARK, 'van', 'van', 'van', 'moto', 'moto', 'tractor', ...Array(BL.lines.length ? 4 : 0).fill('bus')];
  const vMeshes = {};
  for (const type of Object.keys(VT.T)) {
    const n = fleet.filter(f => f === type).length, tp = VT.T[type]; if (!n) continue;
    vMeshes[type] = tp.parts.map(p => {
      if (p.mat === VT.rimM) p.geo.setAttribute('vehicleId',new THREE.InstancedBufferAttribute(new Float32Array(n),1));
      const m = new THREE.InstancedMesh(p.geo, p.mat, n); m.name = 'npc-veh-' + type;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = true; m.castShadow = p.mat !== VT.indL && p.mat !== VT.indR; m.receiveShadow = p.mat === VT.paint;
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1); m.visible = false;
      for (let i = 0; i < n; i++) { m.setMatrixAt(i, ZERO); m.setColorAt(i, col.setHex(0xffffff)); }
      scene.add(m); return m;
    });
  }
  const vBox = {}; for (const k of Object.keys(vMeshes)) vBox[k] = { n: 0, x0: 0, x1: 0, z0: 0, z1: 0, y: 0 };
  const wBox = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, y: 0 };
  const NW = fleet.reduce((s, f) => s + VT.T[f].wheels.length, 0);
  const wheelIds = new THREE.InstancedBufferAttribute(new Float32Array(NW),1).setUsage(THREE.DynamicDrawUsage);
  let wheelIdsChanged = false;
  VT.rimG.setAttribute('vehicleId',wheelIds);
  const tires = new THREE.InstancedMesh(VT.tireG, VT.tireM, NW), rims = new THREE.InstancedMesh(VT.rimG, VT.rimM, NW);
  for (const m of [tires, rims]) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = true; m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1); m.visible = false; m.castShadow = true; for (let i = 0; i < NW; i++) m.setMatrixAt(i, ZERO); scene.add(m); m.name = 'npc-wheels'; }
  {
    const cnt = {};
    fleet.forEach((type, id) => {
      const tp = VT.T[type], mk = type;
      const v = {
        id, type: mk.startsWith('car_') ? 'car' : mk, mk, tp, slot: (cnt[mk] = (cnt[mk] ?? -1) + 1), wheel0: 0, x: 0, z: 0, y: 0, h: 0, v: 0, yawRate: 0, steer: 0, spin: 0, pitch: 0, roll: 0,
        P: [], k: 0, s: 0, J: [], CR: [], lane: null, last: null, active: false, braking: false, blink: 0, mode: 'drive', modeT: 0,
        drv: lerp(0.9, 1.08, rand()), T: lerp(1.0, 1.5, rand()), color: tp.kind && Models.kindColor ? Models.kindColor(pick(tp.colors), tp.kind) : pick(tp.colors), halfL: tp.halfL, halfW: tp.halfW, limit: '',
        off: 0, offT: 0, passS: 0, waitT: 0, faceT: 0, holdT: 0, revS: 0, revBlk: 0, backReq: 0, stall: 0, stun: 0, vetoT: 0,
        honked: false, honkCD: 0, crashCD: 0, sirenT: 0, plan: null, nextPark: 60 + rand() * 200, route: null, avoid: null, yieldC: null,
        bus: tp.bus ? { queue: [], at: null, doors: 0, req: false, hold: 0, vb: null } : null, cors: new Set(), wf: null, wk: '', ovrT: 0, unstickT: 0, npcV: true, line: null, liApp: 0, lsegs: [], retryT: 0, sol: null, rerouteT: 0, stuckLong: 0, cantBack: -1e9, stillWait: 0, passFailT: 0, revWhy: "",
      };

      vMeshes[mk].forEach(m => { if (m.material === VT.paint) m.setColorAt(v.slot, col.setHex(+v.color)); });
      vehicles.push(v);
    });
    for (const ms of Object.values(vMeshes)) for (const m of ms) m.instanceColor.needsUpdate = true;
  }
  // Conductores «delegados»: las patrullas de la Policía Local, cuando hacen la ronda sin sirena, las conduce
  // este mismo motor (cruces, glorietas, pasillos estrechos, bloqueos…) como un coche más; policia.js solo
  // copia la posición y las dibuja. Con la sirena (o multando) las lleva policia.js.
  const proxies = []; let TV = vehicles;          // TV: todo el tráfico que razona (flota + delegados)
  const TP_PAT = { halfL: 2.05, halfW: 0.9, kmax: 1 / 4.4, acc: 1.9, vf: 1.05, wheelBase: 2.55, wheels: [], patrol: true, colors: [0xffffff] };
  function makeProxy(pat) {
    const d = {
      id: 100 + proxies.length, type: 'patrol', tp: TP_PAT, pat, slot: -1, x: 0, z: 0, y: 0, h: 0, v: 0, yawRate: 0, steer: 0, spin: 0, pitch: 0, roll: 0,
      P: [], k: 0, s: 0, J: [], CR: [], lane: null, last: null, active: false, braking: false, blink: 0, mode: 'drive', modeT: 0,
      drv: 1.0, T: 1.2, halfL: TP_PAT.halfL, halfW: TP_PAT.halfW, limit: '', off: 0, offT: 0, passS: 0, waitT: 0, faceT: 0, holdT: 0, revS: 0, revBlk: 0, backReq: 0,
      stall: 0, stun: 0, vetoT: 0, honked: false, honkCD: 0, crashCD: 0, sirenT: 0, plan: null, nextPark: 1e9, route: null, avoid: null, yieldC: null, bus: null,
      cors: new Set(), wf: null, wk: '', ovrT: 0, unstickT: 0, npcV: true, line: null, liApp: 0, lsegs: [], retryT: 0, sol: null, rerouteT: 0, stuckLong: 0,
      cantBack: -1e9, stillWait: 0, passFailT: 0, revWhy: '',
    };
    proxies.push(d); TV = vehicles.concat(proxies);
    return d;
  }
  function proxyOn(d, x, z, h, sp) {
    d.x = x; d.z = z; d.h = h; d.P = []; d.J = []; d.CR = []; d.last = null;
    relane(d);
    if (!d.P.length) return false;
    d.active = true; d.v = Math.max(0, Math.min(sp, 6)); d.mode = 'drive'; d.modeT = 0; d.stun = 0; d.off = d.offT = d.waitT = d.faceT = d.holdT = d.stall = d.vetoT = d.stuckLong = 0;
    d.passS = 0; d.honked = false; d.backReq = 0; d.ovrT = 0; d.unstickT = simT + 10; d.okX = x; d.okZ = z; d.okH = h; d.okT = simT; d.y = terrain.height(x, z);
    return true;
  }
  function proxyOff(d) { if (!d) return; releaseAll(d); corClear(d); d.active = false; d.v = 0; d.wf = null; }
  // ---- autobús: letreros de línea y destino (LED ámbar), puertas que se abren e interior (para ir de pasajero)
  const busX = new Map();
  function ledTexture(w, h) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return { cv, g: cv.getContext('2d'), t, text: '' };
  }
  function drawLed(S, line, dest) {
    const { cv, g } = S, W = cv.width, H = cv.height;
    g.fillStyle = '#0b0c0d'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#ffb21e'; g.textBaseline = 'middle'; g.font = `bold ${Math.round(H * 0.62)}px "DejaVu Sans Mono", monospace`;
    g.textAlign = 'left'; g.fillText(line, H * 0.25, H * 0.53);
    if (dest) { g.textAlign = 'right'; g.font = `bold ${Math.round(H * 0.56)}px "DejaVu Sans", sans-serif`; let fs = H * 0.56; while (g.measureText(dest).width > W * 0.6 && fs > 8) { fs -= 2; g.font = `bold ${fs}px "DejaVu Sans", sans-serif`; } g.fillText(dest, W - H * 0.25, H * 0.53); }
    g.fillStyle = 'rgba(0,0,0,0.55)';                                     // rejilla de LED
    for (let x = 0; x < W; x += 4) g.fillRect(x, 0, 1, H);
    for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
    S.t.needsUpdate = true;
  }
  function makeBusExtra(v) {
    const g = new THREE.Group(); g.matrixAutoUpdate = false; g.name = 'npc-bus-extra'; g.visible = false;
    const hl = v.halfL, W = v.halfW * 2;
    const ledMat = S => new THREE.MeshBasicMaterial({ map: S.t, toneMapped: false });
    const front = ledTexture(512, 64), side = ledTexture(256, 48), rear = ledTexture(128, 48);
    const fm = new THREE.Mesh(new THREE.PlaneGeometry(1.96, 0.27).rotateY(Math.PI), ledMat(front)); fm.position.set(0, 2.95, -hl - 0.075); g.add(fm);
    const sm = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.2).rotateY(Math.PI / 2), ledMat(side)); sm.position.set(W / 2 + 0.02, 2.62, -hl + 3.1); g.add(sm);
    const rm = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.22), ledMat(rear)); rm.position.set(0, 2.95, hl + 0.06); g.add(rm);
    // hojas de las puertas (dos por puerta): vidrio oscuro con marco
    const leafG = mergeGeometries([new THREE.BoxGeometry(0.05, 2.0, 0.56).toNonIndexed()]);
    const leafM = new THREE.MeshStandardMaterial({ color: 0x23303a, roughness: 0.15, metalness: 0.5 });
    const frameG = new THREE.BoxGeometry(0.06, 2.04, 0.04);
    const frameM = new THREE.MeshStandardMaterial({ color: 0xcfd3d0, roughness: 0.5 });
    const leaves = [];
    for (const zc of [-hl + 1.6, 0.8]) for (const sd of [-1, 1]) {
      const m = new THREE.Mesh(leafG, leafM); m.castShadow = true;
      const f = new THREE.Mesh(frameG, frameM); f.position.z = sd * 0.27; m.add(f);
      m.userData = { zc, sd }; g.add(m); leaves.push(m);
    }
    const interior = makeBusInterior(hl, W); interior.visible = false; g.add(interior);
    scene.add(g);
    const X = { g, front, side, rear, leaves, interior, key: '' };
    busX.set(v, X); return X;
  }
  // interior sencillo: suelo, asientos azules, barras amarillas, paneles bajo las ventanas, montantes y techo
  function makeBusInterior(hl, W) {
    const g = new THREE.Group(); g.name = 'npc-bus-interior';
    const parts = new Map();
    const add = (hex, geo) => { let L = parts.get(hex); if (!L) parts.set(hex, L = []); L.push(geo.index ? geo.toNonIndexed() : geo); };
    const B = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const y0 = 0.62, x0 = W / 2 - 0.06;
    add(0x5d6266, B(W - 0.1, 0.04, hl * 2 - 0.2, 0, y0, 0));                                        // suelo
    add(0xe9ebe6, B(W - 0.1, 0.04, hl * 2 - 0.2, 0, 2.98, 0));                                      // techo
    for (const sd of [-1, 1]) {
      add(0xd5d8d2, B(0.04, 1.0, hl * 2 - 0.4, sd * x0, y0 + 0.5, 0));                              // paneles bajo las ventanas
      add(0xd5d8d2, B(0.04, 0.3, hl * 2 - 0.4, sd * x0, 2.83, 0));                                  // bandeja sobre las ventanas
      for (let z = -hl + 2.4; z < hl - 0.4; z += 1.55) add(0x22262a, B(0.05, 1.12, 0.09, sd * x0, 2.18, z));   // montantes
      add(0xf2c200, B(0.035, 0.035, hl * 2 - 1.2, sd * (W / 2 - 0.45), 2.6, 0.3));                  // barras del techo
    }
    // asientos 2 + 2 con pasillo (las puertas a la derecha quedan libres)
    for (let z = -hl + 3.0; z < hl - 0.9; z += 0.82) for (const x of [-0.85, -0.42, 0.42, 0.85]) {
      if (x > 0 && (Math.abs(z - (-hl + 1.6)) < 1.0 || Math.abs(z - 0.8) < 0.9)) continue;
      add(0x234a8c, B(0.4, 0.1, 0.42, x, y0 + 0.42, z));
      add(0x234a8c, B(0.4, 0.55, 0.08, x, y0 + 0.75, z + 0.2));
      add(0x6f7579, B(0.05, 0.4, 0.05, x, y0 + 0.2, z));
    }
    for (let z = -hl + 3.0; z < hl - 1; z += 2.46) add(0xf2c200, new THREE.CylinderGeometry(0.02, 0.02, 2.35, 6).translate(0.2, y0 + 1.18, z));   // barras verticales
    // puesto del conductor
    add(0x2b2f33, B(W - 0.2, 0.75, 0.5, 0, y0 + 0.38, -hl + 0.35));                                 // salpicadero
    add(0x1c1f22, new THREE.TorusGeometry(0.22, 0.03, 6, 16).rotateX(-1.1).translate(-0.62, y0 + 0.95, -hl + 0.8));
    add(0x3a3f44, B(0.5, 0.55, 0.5, -0.62, y0 + 0.3, -hl + 1.35)); add(0x3a3f44, B(0.5, 0.7, 0.1, -0.62, y0 + 0.9, -hl + 1.6));
    add(0x2e3a52, B(0.42, 0.55, 0.28, -0.62, y0 + 1.05, -hl + 1.45));                               // conductor
    add(0xc9a27e, new THREE.SphereGeometry(0.12, 10, 8).translate(-0.62, y0 + 1.48, -hl + 1.42));
    add(0x22262a, B(0.06, 2.3, 0.08, 0.35, y0 + 1.15, -hl + 1.0));                                  // mampara del conductor
    for (const [hex, gs] of parts) {
      const m = new THREE.Mesh(mergeGeometries(gs), new THREE.MeshStandardMaterial({ color: hex, roughness: 0.75, side: THREE.DoubleSide }));
      m.receiveShadow = true; g.add(m);
    }
    return g;
  }
  function busDest(v) {
    const line = v.line; if (!line) return '';
    let li = v.liApp; for (const q of v.lsegs) if (q.s <= v.s) li = q.li;
    let di = line.signAt.length ? line.signAt[line.signAt.length - 1].di : 0;
    for (const sa of line.signAt) if (sa.li <= li) di = sa.di;
    return line.dirs[di] || '';
  }
  function renderBusExtra(v) {
    let X = busX.get(v); if (!X) X = makeBusExtra(v);
    X.g.visible = v.active && !!v.line;
    if (!X.g.visible) return;
    X.g.matrix.copy(mR); X.g.matrixWorldNeedsUpdate = true;
    const o = v.bus.doors, hw = v.halfW;
    for (const m of X.leaves) {
      const { zc, sd } = m.userData, e = o * o * (3 - 2 * o);
      m.position.set(hw + 0.03 + 0.12 * Math.min(1, o * 3), 1.6, zc + sd * (0.28 + 0.5 * e));
    }
    const ref = v.line.ref, dest = busDest(v), key = ref + '|' + dest;
    if (X.key !== key) { X.key = key; drawLed(X.front, ref, dest); drawLed(X.side, ref, dest); drawLed(X.rear, ref, ''); }
    X.interior.visible = !!v.bus.interior;
  }
  // postes de parada (poste gris, banderola verde con el autobús en blanco y cuadro de horarios)
  if (posts.length) {
    const box = (w, h, d, x, y, z, hex) => { const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed(); const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
    const cyl = new THREE.CylinderGeometry(0.045, 0.045, 2.9, 8).translate(0, 1.45, 0).toNonIndexed();
    { const c = new THREE.Color(0x6f7579), n = cyl.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); cyl.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
    for (const k of Object.keys(cyl.attributes)) if (!['position', 'normal', 'color'].includes(k)) cyl.deleteAttribute(k);
    const parts = [cyl, box(0.5, 0.5, 0.04, 0, 2.55, 0, 0x1b7a4d), box(0.3, 0.12, 0.05, 0, 2.6, 0, 0xffffff), box(0.06, 0.05, 0.05, -0.09, 2.51, 0, 0xffffff), box(0.06, 0.05, 0.05, 0.09, 2.51, 0, 0xffffff),
      box(0.36, 0.5, 0.03, 0, 1.9, 0.0, 0xf2f0e8), box(0.3, 0.04, 0.035, 0, 2.08, 0, 0x1b7a4d)];
    for (const g of parts) for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
    const pm = new THREE.InstancedMesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6 }), posts.length);
    pm.name = 'npc-bus-posts'; pm.castShadow = true;
    posts.forEach((q, i) => { _e.set(0, -q.h + Math.PI / 2, 0, 'YXZ'); _q.setFromEuler(_e); mR.compose(_p.set(q.x, terrain.height(q.x, q.z), q.z), _q, ONE); pm.setMatrixAt(i, mR); });
    pm.instanceMatrix.needsUpdate = true; pm.computeBoundingSphere(); scene.add(pm);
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

  // ------------------------------------------------------------ cruces: reservas por movimiento
  const locks = new Map();                 // nodo → entradas J con reserva
  const confCache = new Map();
  function mvConflict(a, b) {
    if (a.inL === b.inL) return false;      // misma cola: se sigue al de delante
    // (con un autobús, que barre mucho, cruzarse de frente dentro del cruce también cuenta como conflicto)
    const wd = !!(a.v?.tp.bus || b.v?.tp.bus);
    if (!wd && a.inL.e === b.outL.e && a.outL.e === b.inL.e) return false;   // se cruzan de frente entre dos calles: cada uno por su lado
    if (a.outL === b.outL) return true;     // incorporarse al mismo carril
    const key = (a.key < b.key ? a.key * 5e7 + b.key : b.key * 5e7 + a.key) * 2 + (wd ? 1 : 0);
    let r = confCache.get(key);
    if (r === undefined) {
      r = false; const R2 = wd ? 3.8 * 3.8 : 2.6 * 2.6;
      for (const p of a.cp) { for (const q of b.cp) if ((p.x - q.x) ** 2 + (p.z - q.z) ** 2 < R2) { r = true; break; } if (r) break; }
      confCache.set(key, r);
    }
    return r;
  }
  let jBlk = null;                          // quién impide pasar (para el grafo de esperas)
  function lockFree(v, j) {
    const L = locks.get(j.node); if (!L) return true;
    for (let i = L.length - 1; i >= 0; i--) {
      const h = L[i];
      if (!h.held || !h.v.active) { L.splice(i, 1); continue; }
      if (h.v === v) continue;
      if (mvConflict(h, j)) { jBlk = h.v; return false; }
    }
    return true;
  }
  // ---- pasillos estrechos (reserva por sentido). who: vehículo del tráfico o patrulla; sg: sentido (±1).
  // En los pasillos «del autobús» (no estrictos) solo choca la reserva si uno de los dos es un autobús.
  const wide = u => !!u.tp?.bus;
  const corClash = (cor, a, b) => cor.strict || wide(a) || wide(b);
  function corFree(cor, sg, who) {
    for (const [u, s] of cor.users) {
      if (!u.active) { cor.users.delete(u); continue; }
      // (solo bloquea quien está comprometido con el pasillo: dentro, en marcha o recién entrado; el que espera
      // parado fuera, aunque lo tenga reservado como parte de su tramo, no: así no se esperan dos tramos cruzados)
      if (u !== who && s !== sg && corClash(cor, u, who) && (!u.npcV || u.corIn?.has(cor) || Math.abs(u.v) > 0.5 || simT - (u.corT || -9) < 1.5)) {
        // en un pasillo «del autobús» (cabe un coche junto al autobús, apurando): si el de enfrente está parado
        // esperando a entrar en el mío (cara a cara a ambos lados de un cruce), se pasa despacio cruzándose
        // (en uno estricto, cara a cara así pasa uno —el autobús, o el de menor número— y el otro le cede reculando)
        if (u.npcV && u.stall > 3 && u.wf === who && who.stall > 3 && (!cor.strict || (wide(who) && !wide(u)) || (wide(who) === wide(u) && who.id < u.id))) continue;
        // (el de enfrente lleva más de un minuto sin moverse —atascado en otro sitio—: no se le espera para
        // siempre; se entra despacio y el veto de solapes impide cualquier choque)
        if (u.npcV && u.stall > 60 && who.stall > 25) continue;
        if (who.stall > 45 && (u.x - who.x) ** 2 + (u.z - who.z) ** 2 > 80 * 80) continue;     // (o sigue lejos tras mucho esperar)
        jBlk = u; return false;
      }
    }
    // turno: si alguien espera hace rato en la otra boca, no entra nadie más por esta
    const w = cor.want;
    if (w && w.sg !== sg && w.who !== who && w.who.active && simT - w.t1 < 1.5 && simT - w.t0 > 7 && !cor.users.has(who) && corClash(cor, w.who, who)) { jBlk = w.who; return false; }
    return true;
  }
  // (para que aparezca un autobús: nadie dentro en sentido contrario)
  function corClear0(cor, sg) { for (const [u, s] of cor.users) if (u.active && s !== sg) return false; return true; }
  function corWant(cor, sg, who) {
    const w = cor.want;
    if (w && w.who === who) { w.t1 = simT; return; }
    if (!w || !w.who.active || simT - w.t1 > 1.5 || cor.users.has(w.who)) cor.want = { who, sg, t0: simT, t1: simT };
  }
  function corEnter(cor, sg, who) {
    if (!corFree(cor, sg, who)) { corWant(cor, sg, who); return false; }
    cor.users.set(who, sg); if (cor.want?.who === who) cor.want = null;
    return true;
  }
  // entrar en todos los pasillos de un carril (o en ninguno): para las patrullas con sirena
  function laneCorEnter(v, l, force) {
    const cl = l.cl; if (!cl) return true;
    if (!force) for (let q = 0; q < cl.length; q += 2) if (!v.cors.has(cl[q]) && !corFree(cl[q], cl[q + 1], v)) { corWant(cl[q], cl[q + 1], v); return false; }
    for (let q = 0; q < cl.length; q += 2) if (!v.cors.has(cl[q])) { cl[q].users.set(v, cl[q + 1]); v.cors.add(cl[q]); if (cl[q].want?.who === v) cl[q].want = null; }
    return true;
  }
  const laneCorsIn = (v, l) => { const cl = l.cl; if (!cl) return true; for (let q = 0; q < cl.length; q += 2) if (!v.cors.has(cl[q])) return false; return true; };
  // Tramo estrecho completo de la ruta desde el punto i: los pasillos seguidos (aunque haya cruces entre ellos)
  // se reservan juntos, para no quedarse dentro de uno esperando a entrar en el siguiente mientras el de enfrente
  // espera a entrar en el mío.
  const _ch = [];
  function chainOf(v, i0) {
    _ch.length = 0; const P = v.P;
    for (let i = i0; i < P.length; i++) {
      const p = P[i]; if (p.s > v.s + (v.line ? 300 : 105)) break;
      if (!p.lane) continue;                     // curva de enlace: sigue el tramo
      const cl = p.lane.cl; if (!cl) break;
      for (let q = 0; q < cl.length; q += 2) if (!_ch.includes(cl[q])) _ch.push(cl[q], cl[q + 1]);
      while (i + 1 < P.length && P[i + 1].lane === p.lane) i++;
    }
    return _ch;
  }
  function chainEnter(v, i0, force) {
    const ch = chainOf(v, i0);
    // (también los ya reservados: hasta estar dentro, quien venga de frente comprometido manda)
    // (con «ovr» —bloqueo circular— solo mandan los pasillos estrictos: en los del autobús se pasa apurando)
    const ovr = v.ovrT > simT;
    if (!force) for (let q = 0; q < ch.length; q += 2) if (!v.corIn?.has(ch[q]) && !(ovr && !ch[q].strict) && !corFree(ch[q], ch[q + 1], v)) { corWant(ch[q], ch[q + 1], v); return false; }
    for (let q = 0; q < ch.length; q += 2) if (!v.cors.has(ch[q])) { ch[q].users.set(v, ch[q + 1]); v.cors.add(ch[q]); v.corT = simT; if (ch[q].want?.who === v) ch[q].want = null; }
    return true;
  }
  const pIdx = (v, l) => { for (let i = v.k; i < v.P.length; i++) if (v.P[i].lane === l) return i; return -1; };
  // pasillos de la ruta: se mantiene la reserva de los que se recorren o están a punto (≤ 80 m); el que está
  // parado fuera de todos ellos y lejos de la boca (> 3 m) la suelta para no bloquear a los del otro lado
  const _cors = new Map();
  function corKeep(v) {
    _cors.clear(); let insideAny = false;
    for (let i = Math.max(0, v.k - 2); i < v.P.length; i++) {
      const p = v.P[i]; if (p.s > v.s + (v.line ? 300 : 105)) break;
      const cl = p.lane?.cl; if (!cl) continue;
      const inside = p.s < v.s + v.halfL + 0.5 && p.s >= v.s - v.halfL - 1;
      if (inside) insideAny = true;
      for (let q = 0; q < cl.length; q += 2) {
        const c = cl[q], e = _cors.get(c);
        if (!e) _cors.set(c, { sg: cl[q + 1], inside, entry: p.s });
        else if (inside) e.inside = true;
      }
    }
    for (const c of v.cors) {
      const e = _cors.get(c);
      if (!e || (v.v < 0.5 && !insideAny && !v.inBox && v.mode !== 'rev' && e.entry - v.s - v.halfL > 3)) { c.users.delete(v); v.cors.delete(c); }
    }
    if (!v.corIn) v.corIn = new Set(); v.corIn.clear();
    for (const [c, e] of _cors) { if (e.inside) v.corIn.add(c); if (e.inside && !v.cors.has(c)) { c.users.set(v, e.sg); v.cors.add(c); } }
  }
  // ¿hay sitio para todo el vehículo a la salida del cruce (o de la glorieta)? (no entrar si no se puede salir)
  // Devuelve el sólido que ocupa la zona [sFrom, sA + need] de mi ruta (parado o muy lento), o null.
  function spaceBlk(v, sFrom, sA, need) {
    const reach = sA + need - v.s;
    for (const o of solids) {
      if (o.ref === v || o.ped || o.circ || Math.abs(o.v) > 2.2) continue;
      const dx = o.x - v.x, dz = o.z - v.z, rr = reach + o.hl + 4; if (dx * dx + dz * dz > rr * rr) continue;
      if (!projectOnPath(v, o.x, o.z, reach + o.hl + 2, _pr)) continue;
      if (Math.abs(_pr.la) > 1.8) continue;
      const c = Math.sin(o.h) * _pr.dx - Math.cos(o.h) * _pr.dz; if (c < -0.4) continue;      // de frente: va por su lado
      const lonE = o.hl * Math.abs(c) + o.hw * Math.sqrt(Math.max(0, 1 - c * c));
      if (_pr.s + lonE > sFrom && _pr.s - lonE < sA + need) return o;
    }
    return null;
  }
  // entrar en la glorieta: hueco en el anillo y la salida que voy a tomar no saturada (nunca pararse dentro)
  function ringEntryOk(v, j) {
    // nadie del anillo a punto de pasar por mi incorporación (aunque esté parado: la cola de dentro tiene preferencia)
    for (const o of TV) {
      if (o === v || !o.active || o.mode === 'rev') continue;
      if ((o.x - j.node.x) ** 2 + (o.z - j.node.z) ** 2 > 30 * 30) continue;
      for (const k of o.J) {
        if (k.node !== j.node || !k.inL.e.ring) continue;
        const d = k.s0 - o.s - o.halfL;
        if (o.s - o.halfL > k.s1) break;
        if (d < 9 + Math.max(0, o.v) * 2.2 && mvConflict(k, j)) { jBlk = o; return false; }
        break;
      }
    }
    let ex = null;
    for (const k of v.J) { if (k.s0 < j.s0) continue; if (k.inL.e.ring && !k.outL.e.ring) { ex = k; break; } if (k.s0 - j.s0 > 160) break; }
    const need = 2 * v.halfL + 1.5;
    let o = spaceBlk(v, j.s0, j.s1, need);                     // sitio justo después de incorporarse
    if (!o && ex) o = spaceBlk(v, ex.s0 - 1, ex.s1, need);   // y a la salida
    if (o) { jBlk = o.ref && o.npc ? o.ref : o.kind === 'patrulla' ? o.ref : null; return false; }
    // la calle estrecha por la que voy a salir, libre (se reserva ya: dentro del anillo no se espera)
    if (ex && ex.outL.cl) { const pi = pIdx(v, ex.outL); if (pi >= 0 && !chainEnter(v, pi, false)) return false; }
    // nadie parado dentro del anillo en mi tramo (cola dentro de la glorieta)
    if (ex) { const q = spaceBlk(v, j.s1, ex.s0, 0); if (q && q.npc && q.ref.stall > 1.5) { jBlk = q.ref; return false; } }
    return true;
  }
  const waiters = new Map();               // nodo → entradas J esperando (para respetar el turno)
  function turnOk(v, j) {
    const W = waiters.get(j.node); if (!W) return true;
    for (const w of W) {
      if (!w.v.active || w.held || !w.v.J.includes(w) || w.s1 < w.v.s - w.v.halfL || w.v.mode !== 'drive') { W.delete(w); continue; }
      if (w.v === v || w.waitT < 6 || w.waitT < j.waitT + 2) continue;
      if (w.s0 - w.v.s - w.v.halfL > 4) continue;
      if (mvConflict(w, j)) { jBlk = w.v; return false; }
    }
    return true;
  }
  function acquire(j) { if (j.held) return; j.held = true; let L = locks.get(j.node); if (!L) locks.set(j.node, L = []); L.push(j); }
  function release(j) { if (!j.held) return; j.held = false; const L = locks.get(j.node); if (L) { const i = L.indexOf(j); if (i >= 0) L.splice(i, 1); } }
  function releaseAll(v) { for (const j of v.J) release(j); }
  // ¿tiene k (otro coche que llega al mismo nodo) preferencia sobre j?
  function prio(k, j) {
    const kr = k.inL.e.ring, jr = j.inL.e.ring;
    if (kr !== jr) return kr;                                   // glorieta: el de dentro
    const ks = k.sign ? 1 : 0, js = j.sign ? 1 : 0;
    if (ks !== js) return js > ks;                              // stop / ceda el paso
    if (k.inL.rank !== j.inL.rank) return k.inL.rank > j.inL.rank;   // vía principal
    const d = j.inL.d1, e = k.inL.d1;
    return e.x * -d.z + e.z * d.x < -0.5;                       // iguales: el que viene por la derecha
  }
  // ¿alguien en la calle estrecha j.outL en sentido contrario (o ya comprometido a entrar por el otro lado)?
  function edgeBusy(lane, v) {
    const n = lane.from;
    for (const o of vehicles) {
      if (o === v || !o.active) continue;
      const ol = laneAt(o);
      // (el que ya está saliendo por este mismo cruce no cuenta: nos cruzamos en la boca de la calle)
      if (ol && ol.e === lane.e && ol !== lane && !(ol.to === n && Math.hypot(o.x - n.x, o.z - n.z) < 12)) return true;
      for (const k of o.J) if (k.held && k.outL.e === lane.e && k.outL !== lane) return true;
    }
    return false;
  }
  // ¿glorieta llena o con alguien parado dentro? (entonces no se entra: así no se forma el bloqueo circular)
  function ringBusy(gid, v) {
    const g = rings[gid]; let n = 0;
    for (const o of TV) {
      if (o === v || !o.active) continue;
      const l = laneAt(o); let inside = l?.ringG === gid;
      if (!inside) for (const k of o.J) if (k.node.ringG === gid && o.s > k.s0 - 1 && o.s < k.s1 + o.halfL) { inside = true; break; }
      if (!inside) continue;
      n += o.tp.bus ? 3 : 1;
    }
    return n >= g.cap;
  }
  // ¿un autobús de línea a punto de pasar por este cruce? (barre mucho al girar: se espera un poco más atrás)
  function busTurning(node, v) {
    for (const o of vehicles) {
      if (o === v || !o.active || !o.line || (o.x - node.x) ** 2 + (o.z - node.z) ** 2 > 35 * 35) continue;
      for (const k of o.J) { if (k.node !== node) continue; if (o.s - o.halfL < k.s1 && k.s0 - o.s < 30) return true; break; }
    }
    return false;
  }
  function busOnEdge(lane, v) {
    for (const o of vehicles) {
      if (o === v || !o.active || !o.line) continue;
      const ol = laneAt(o);
      if (ol && ol.e === lane.e && ol !== lane && !(ol.to === lane.from && Math.hypot(o.x - lane.from.x, o.z - lane.from.z) < 14)) { jBlk = o; return true; }
      for (const k of o.J) if (k.held && k.outL.e === lane.e && k.outL !== lane) { jBlk = o; return true; }
    }
    return false;
  }
  // Tramos estrechos para el autobús a lo largo de su recorrido (calzada < 6,8 m, varios cruces seguidos, p. ej.
  // Calle Gelves): dos autobuses no se cruzan ahí. Se reservan enteros: el que llega con otro autobús dentro en
  // sentido contrario espera antes de entrar, en la boca ancha del tramo, hasta que salga.
  let busTr = null;
  function busTramos() {
    if (busTr) return busTr;
    busTr = new Map();                       // arista → tramo { id, edges:Set, in: Map(bus → sentido) }
    const narrow = l => l.wAvg < 6.8 && !l.e.ring;
    let id = 0;
    for (const line of BL.lines) {
      const L = line.loop, n = L.length; if (!n) continue;
      let k0 = 0; while (k0 < n && narrow(L[k0])) k0++;        // empezar en un tramo ancho
      if (k0 === n) continue;
      // sentido de recorrido dentro del tramo (sg: carril → ±1): dos autobuses del mismo tramo se estorban solo
      // si van en sentidos contrarios, aunque estén en aristas distintas (uno detrás de otro no)
      let cur = null, f = 1;
      for (let q = 1; q <= n; q++) {
        const l = L[(k0 + q) % n];
        if (!narrow(l)) { cur = null; continue; }
        if (!cur) { cur = { edges: new Set(), sg: new Map() }; f = 1; }
        cur.edges.add(l.e);
        // unir con tramos ya hechos que compartan arista (el mismo tramo recorrido en el otro sentido)
        const o = busTr.get(l.e);
        if (o && o !== cur) {
          let g = 1; for (const [ol, os] of o.sg) if (ol.e === l.e) { g = ol === l ? os : -os; break; }
          for (const e of cur.edges) o.edges.add(e);
          for (const [cl, cs] of cur.sg) if (!o.sg.has(cl)) o.sg.set(cl, cs * g);
          f = g; cur = o;
        }
        if (!cur.sg.has(l)) cur.sg.set(l, f); else f = cur.sg.get(l);
        for (const e of cur.edges) busTr.set(e, cur);
      }
    }
    // glorietas del recorrido: tramo propio por anillo. Antes de entrar se mira también el tramo estrecho que
    // sigue a la salida y se reservan los dos: así nadie espera turno de tramo dentro del anillo. Las
    // minirrotondas (anillo corto, p. ej. la del casco) son además exclusivas: un solo autobús dentro
    for (const line of BL.lines) for (const l of line.loop) {
      if (!l.e.ring || l.ringG === undefined || busTr.has(l.e)) continue;
      const g = rings[l.ringG]; let t = g.busT;
      if (!t) t = g.busT = { edges: new Set(), sg: new Map(), ring: true, excl: g.len < 75 };
      t.edges.add(l.e); busTr.set(l.e, t);
    }
    for (const t of new Set(busTr.values())) { t.id = id++; t.in = new Map(); }
    return busTr;
  }
  // (cada autobús renueva su reserva en cada paso mientras está dentro o a < 12 m de la boca; quien llega y
  // encuentra otro autobús dentro o comprometido, espera antes de la boca — salvo que vaya detrás en su sentido)
  // (la reserva se renueva en cada paso en cualquier modo: también parado en una parada dentro del tramo,
  // reculando o esperando; si no, caducaba al segundo y el de enfrente entraba y se quedaban cara a cara)
  function busTramoRenew(v) {
    const T = busTramos(); if (!T.size) return null;
    const cur = laneAt(v), tin = cur && T.get(cur.e);
    if (tin) tin.in.set(v, { e: cur.e, fw: cur.fwd, t: simT, sg: tin.sg.get(cur) || 0 });
    return tin;
  }
  function busTramoWait(v) {
    const T = busTramos(); if (!T.size) return null;
    const tin = busTramoRenew(v);
    let first = null, lim = 70; const chk = [], seen = new Set([tin]);
    for (let i = v.k; i < v.P.length; i++) {
      const p = v.P[i], ds = p.s - v.s; if (ds > lim) break;
      const l = p.lane; if (!l) continue;
      const t = T.get(l.e); if (!t || seen.has(t)) continue;
      seen.add(t);
      if (!(t.in.get(v)?.t > simT - 0.5)) {                       // (ya comprometido: no se vuelve a mirar)
        for (const [o, r] of t.in) {
          if (o === v) continue;
          if (!o.active || simT - r.t > 1) { t.in.delete(o); continue; }
          // (tras ~40 s esperando —el otro se ha quedado atascado dentro—, se entra igual: el veto de solapes y
          // los pasillos siguen impidiendo el choque, y el atascado puede recular)
          const ms = t.sg.get(l) || 0, same = t.ring ? !t.excl : ms && r.sg ? ms === r.sg : r.e === l.e && r.fw === l.fwd;
          if (!same) {
            if (v.v < 0.3) v.btW = (v.btW || 0) + lastDt;
            if (v.btW > 40) return null;
            // se espera antes del primer tramo (la boca ancha o la entrada a la glorieta), nunca dentro del anillo
            v.wf = o; v.wk = 'L';
            if (tin?.ring && !first) return null;
            return (first || p).s - 3;
          }
        }
      }
      chk.push([t, l]); if (!first) first = p;
      if (!t.ring) break;
      lim = ds + 90;                                              // tras la glorieta, el tramo que sigue
    }
    if (first && (first.s - v.s - v.halfL < 12 || tin?.ring)) {
      for (const [t, l] of chk) t.in.set(v, { e: l.e, fw: l.fwd, t: simT, sg: t.sg.get(l) || 0 });
      v.btW = 0;
    }
    return null;
  }
  function gapOk(v, j) {
    for (const o of TV) {
      if (o === v || !o.active || o.mode !== 'drive' || Math.abs(o.v) < 0.5) continue;      // los parados no amenazan: si arrancan, reservan antes
      if ((o.x - j.node.x) ** 2 + (o.z - j.node.z) ** 2 > 50 * 50) continue;
      for (const k of o.J) {
        if (k.node !== j.node) continue;
        const d = k.s0 - o.s;
        if (d < -1 || d > 42 || k.s1 < o.s - o.halfL) break;
        if (!mvConflict(k, j) || !prio(k, j)) break;
        if (d / Math.max(o.v, 0.5) < 4.5 || k.held) { jBlk = o; return false; }
        break;
      }
    }
    // patrullas y el coche del jugador: si se acercan al cruce, se les deja pasar
    for (const o of solids) {
      if (!o.veh || o.npc || Math.abs(o.v) < 1.5) continue;
      const dx = j.node.x - o.x, dz = j.node.z - o.z, d = Math.hypot(dx, dz);
      if (d > 40 || d < 2) continue;
      if ((dx * Math.sin(o.h) - dz * Math.cos(o.h)) / d < 0.55) continue;
      if (d / Math.abs(o.v) < 4.5) { jBlk = o.kind === 'patrulla' ? o.ref : null; return false; }
    }
    return true;
  }

  // ------------------------------------------------------------ rutas de los vehículos
  function pathAppend(v, lane, i0 = 0) {
    const P = v.P; let s = P.length ? P[P.length - 1].s : 0;
    const push = (x, z, rc, lc, ln) => { const l = P[P.length - 1]; if (l) { const d = Math.hypot(x - l.x, z - l.z); if (d < 0.05) return; s += d; } P.push({ x, z, s, rc, lc, lane: ln }); };
    if (v.last && i0 === 0) {
      // curva de enlace (Bézier cúbica) entre el final del carril anterior y el inicio del nuevo
      const inL = v.last, a = inL.pts[inL.pts.length - 1], b = lane.pts[0], d0 = inL.d1, d1 = lane.d0;
      const ni = inL.next.indexOf(lane), pre = !v.line && inL.ncp?.[ni];
      const dist = Math.hypot(b.x - a.x, b.z - a.z), s0 = s;
      let cp;
      if (pre) {                     // trazado precalculado (banda elástica)
        cp = pre;
        for (let i = 1; i + 1 < pre.length; i++) push(pre[i].x, pre[i].z, 1.8, 1.8, null);
      } else {
        const tb = v.line ? transBus(inL, lane) : 0, kf = v.line ? (tb.length ? tb : Math.max(0.3, tb)) : inL.nkf?.[ni] ?? 0.42;
        const k = dist * (kf.length ? kf[0] : kf), k2 = dist * (kf.length ? kf[1] : kf);
        const c1x = a.x + d0.x * k, c1z = a.z + d0.z * k, c2x = b.x - d1.x * k2, c2z = b.z - d1.z * k2;
        const n = Math.max(2, Math.ceil(dist / 1.5)); cp = [{ x: a.x, z: a.z }];
        for (let i = 1; i < n; i++) {
          const t = i / n, u = 1 - t;
          const x = u * u * u * a.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * b.x, z = u * u * u * a.z + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * b.z;
          push(x, z, 1.8, 1.8, null); cp.push({ x, z });
        }
        cp.push({ x: b.x, z: b.z });
      }
      if (lane.from.deg >= 3) {
        const ang = Math.atan2(d0.x * d1.z - d0.z * d1.x, d0.x * d1.x + d0.z * d1.z);
        v.J.push({ v, node: lane.from, inL, outL: lane, s0, s1: s0 + dist + 1, key: inL.ix * 8192 + lane.ix, cp, turn: Math.abs(ang) > 0.45 ? Math.sign(ang) : 0, sign: inL.sign, held: false, stopT: 0, stopped: false, waitT: 0 });
      }
    }
    let sL = 0;
    for (let i = i0; i < lane.pts.length; i++) { const p = lane.pts[i]; push(p.x, p.z, p.rc, p.lc, lane); if (i === i0) sL = s; }
    const base = sL - lane.pts[i0].s;
    for (const c of lane.cross) if (c.s >= lane.pts[i0].s) v.CR.push({ s: base + c.s, x: c.c.x, z: c.c.z });
    if (v.line) {
      // autobús de línea: tramo del ciclo y paradas que trae este carril
      v.lsegs.push({ s: sL, li: v.liApp, s0: lane.pts[i0].s });
      for (const st of v.line.byLi.get(v.liApp) || []) if (i0 === 0 || st.s > lane.pts[i0].s + 0.5) v.bus.queue.push({ s: base + st.s, st });
    }
    v.last = lane;
  }
  function chooseVehNext(v) {
    const nx = v.last.next; if (!nx.length) return null;
    if (v.line) {
      const L = v.line.loop, n = L.length;
      // por si el índice del ciclo se ha descolocado (recolocación, marcha atrás…): resincronizar con v.last
      if (L[v.liApp] !== v.last) { for (let d = 1; d < n; d++) { const a = (v.liApp + d) % n, b = (v.liApp - d + n) % n; if (L[a] === v.last) { v.liApp = a; break; } if (L[b] === v.last) { v.liApp = b; break; } } v.bus.resync = (v.bus.resync || 0) + 1; }
      const j = (v.liApp + 1) % n;
      if (L[v.liApp] !== v.last || !nx.includes(L[j])) { v.bus.lost = (v.bus.lost || 0) + 1; return null; }
      v.liApp = j; return L[j];
    }
    if (v.route && v.route.length) { const r = v.route.shift(); if (nx.includes(r) && !(r.closed > simT)) return r; v.route = null; }
    let open = nx.filter(l => !(l.closed > simT) && l !== v.avoid && !(v.tp.patrol && l.exitOnly));
    if (!open.length) open = nx.filter(l => l !== v.avoid);
    if (!open.length) return null;
    const px = ps.mode === 'coche' ? ps.car.x : ps.x, pz = ps.mode === 'coche' ? ps.car.z : ps.z;
    let tot = 0;
    const w = open.map(l => {
      let x = (l.d0.x * v.last.d1.x + l.d0.z * v.last.d1.z > 0.7 ? 1.6 : 1) * (0.6 + Math.min(l.rank, 4) * 0.25);
      if (v.tp.bus) x *= l.rank >= 2 && l.wAvg >= 5 ? 3 : 0.15;
      if (v.tp.tractor) x *= l.dens < 0.12 ? 3 : 0.15;
      if (l.e.k === 'living_street') x *= 0.2;
      if (l.contra) x *= 0.06;                                                  // calle estrecha a contramano «efectiva»
      else if (l.narrow) x *= 0.5;                                              // mejor por las colectoras
      if (l.trap) x *= 0.03;                                                    // calle que acaba en media vuelta
      if (l.sink) x *= v.tp.patrol ? 0.001 : 0.6;                                // sale del término (se va del mapa)
      if (l.d0.x * v.last.d1.x + l.d0.z * v.last.d1.z < -0.5) x *= 0.12;        // giro muy cerrado (casi media vuelta)
      if (l.dens > 0.35 && !l.avenida && l.rank < 2) x *= 0.55;                 // casco: mejor por las avenidas
      else if (l.avenida) x *= 1.4;
      const e = l.pts[l.pts.length - 1], d = Math.hypot(e.x - px, e.z - pz);
      if (d > 170) x *= clamp(1 - (d - 170) / 120, 0.2, 1);                   // no alejarse mucho del jugador
      tot += x; return x;
    });
    let r = rand() * tot; for (let i = 0; i < open.length; i++) { r -= w[i]; if (r <= 0) return open[i]; }
    return open[open.length - 1];
  }
  function pathExtend(v) {
    let guard = 0;
    // (el autobús mira más lejos: reserva entera la calle estrecha por la que va, aunque sea larga)
    const hor = v.line ? 300 : 110;
    while (v.P[v.P.length - 1].s - v.s < hor && guard++ < (v.line ? 40 : 18)) { const nl = chooseVehNext(v); if (!nl) break; pathAppend(v, nl); }
    // se guardan ~60 m recorridos por si hay que recular
    let cut = 0; while (cut < v.k - 1 && v.P[cut + 1].s < v.s - 60) cut++;
    if (cut > 0) { v.P.splice(0, cut); v.k -= cut; }
    while (v.J.length && v.J[0].s1 < v.s - 60) release(v.J.shift());
    while (v.CR.length && v.CR[0].s < v.s - 12) v.CR.shift();
    if (v.line) while (v.lsegs.length > 1 && v.lsegs[1].s < v.s - 60) v.lsegs.shift();
  }
  function pointAt(v, s, out) {
    const P = v.P; let i = clamp(v.k, 0, P.length - 2);
    while (i > 0 && P[i].s > s) i--;
    while (i < P.length - 2 && P[i + 1].s < s) i++;
    const a = P[i], b = P[Math.min(i + 1, P.length - 1)], L = b.s - a.s || 1, t = clamp((s - a.s) / L, 0, 1.5);
    out.x = a.x + (b.x - a.x) * t; out.z = a.z + (b.z - a.z) * t; out.dx = (b.x - a.x) / L; out.dz = (b.z - a.z) / L; out.i = i;
    return out;
  }
  // proyección del vehículo sobre su ruta (hacia delante o hacia atrás)
  function track(v) {
    const P = v.P;
    for (let it = 0; it < 80; it++) {
      const a = P[v.k], b = P[v.k + 1]; if (!b) { v.s = a.s; break; }
      const ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1e-6;
      const t = ((v.x - a.x) * ex + (v.z - a.z) * ez) / L2;
      if (t > 1 && v.k < P.length - 2) { v.k++; continue; }
      if (t < 0 && v.k > 0) {
        const c = P[v.k - 1], fx = a.x - c.x, fz = a.z - c.z, t2 = ((v.x - c.x) * fx + (v.z - c.z) * fz) / (fx * fx + fz * fz || 1e-6);
        if (t2 <= 1) { v.k--; continue; }
      }
      v.s = a.s + clamp(t, 0, 1) * Math.sqrt(L2); break;
    }
  }
  const _pr = { s: 0, la: 0, dx: 0, dz: 0, i: 0 };
  function projectOnPath(v, x, z, ahead, out) {
    const P = v.P; let best = 1e9, bi = -1, bt = 0; const sMax = v.s + ahead;
    for (let i = Math.max(0, v.k - 1); i < P.length - 1; i++) {
      const a = P[i]; if (a.s > sMax) break;
      const b = P[i + 1], ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1e-6;
      let t = ((x - a.x) * ex + (z - a.z) * ez) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d2 = (x - a.x - ex * t) ** 2 + (z - a.z - ez * t) ** 2;
      if (d2 < best) { best = d2; bi = i; bt = t; }
    }
    if (bi < 0 || best > 49) return false;
    const a = P[bi], b = P[bi + 1], L = Math.hypot(b.x - a.x, b.z - a.z) || 1e-6, dx = (b.x - a.x) / L, dz = (b.z - a.z) / L;
    out.s = a.s + bt * L; out.dx = dx; out.dz = dz; out.la = (x - a.x) * dz - (z - a.z) * dx; out.i = bi;
    return true;
  }
  const offAt = (v, ds) => {
    const tgt = v.offT !== 0 && v.s + ds > v.passS + 3 ? 0 : v.offT;
    return v.off + (tgt - v.off) * clamp((ds - v.halfL * 0.5) / 6, 0, 1);
  };
  function spawnVehicle(v, minD, maxD, initial) {
    const cx = ps.mode === 'coche' ? ps.car.x : ps.x, cz = ps.mode === 'coche' ? ps.car.z : ps.z;
    const tp = v.tp;
    let lane = null, i = 0;
    const clear = (p, h) => {
      for (const o of TV) if (o !== v && o.active && Math.hypot(o.x - p.x, o.z - p.z) < 14 + o.halfL) return false;
      for (const q of ctx.policia?.patrullas || []) if (q.active && Math.hypot(q.x - p.x, q.z - p.z) < 16) return false;
      if (!(Math.hypot(ps.car.x - p.x, ps.car.z - p.z) > 12 && Math.hypot(ps.x - p.x, ps.z - p.z) > 10)) return false;
      return h === undefined || footFree(p.x, p.z, h, v.halfL, v.halfW, v);
    };
    if (tp.bus) return false;                     // los autobuses salen de su horario (busManager)
    {
      const it = RG.buckets.sample(cx, cz, minD, maxD, rand, q => q.lane.pts[q.i], (q) => {
        const p = q.lane.pts[q.i];
        // (a la vista, solo entrando por el final de una vía cortada en el límite del término)
        if (!initial && visible(p.x, p.z, 0.15) && !(q.lane.src && q.i === 0)) return false;
        if (tp.tractor && q.lane.dens > 0.05) return false;
        if (tp.moto === undefined && q.lane.wAvg < 3.6) return false;
        if (q.lane.contra && rand() < 0.85) return false;
        const cl = q.lane.cl; if (cl) for (let k = 0; k < cl.length; k += 2) if (!corFree(cl[k], cl[k + 1], v)) return false;
        if (q.lane.contra || q.lane.trap) return false;
        const q2 = q.lane.pts[q.i + 1];
        return clear(p, Math.atan2(q2.x - p.x, -(q2.z - p.z)));
      }, 60);
      if (!it) return false;
      lane = it.lane; i = it.i;
    }
    placeOn(v, lane, i, initial);
    return true;
  }
  function corClear(v) { for (const c of v.cors) c.users.delete(v); v.cors.clear(); }
  function placeOn(v, lane, i, initial) {
    const tp = v.tp;
    releaseAll(v); corClear(v); v.ovrT = 0; v.unstickT = simT + 10;
    v.P = []; v.J = []; v.CR = []; v.last = null; v.k = 0; v.plan = null; v.route = null; v.avoid = null;
    if (v.bus) { v.lsegs = []; v.bus.queue = []; v.bus.at = null; v.bus.doors = 0; v.bus.doorT = 0; v.bus.req = false; v.bus.hold = 0; }
    const p = lane.pts[i], q = lane.pts[i + 1];
    v.x = p.x; v.z = p.z; v.h = Math.atan2(q.x - p.x, -(q.z - p.z));
    pathAppend(v, lane, i);
    v.s = v.P[0].s; v.k = 0;
    v.v = initial ? lane.vmax * 0.5 : lane.vmax * 0.7; v.active = true; v.stun = 0; v.mode = 'drive'; v.modeT = 0; v.okX = v.x; v.okZ = v.z; v.okH = v.h; v.okT = simT;
    v.off = v.offT = v.waitT = v.faceT = v.holdT = v.stall = v.vetoT = v.sirenT = v.stuckLong = 0; v.passS = 0; v.honked = false; v.backReq = 0; v.yieldC = null;
    v.y = terrain.height(v.x, v.z);
    if (tp.tractor) v.color = pick(tp.colors);
    pathExtend(v);
  }
  // ------------------------------------------------------------ autobuses de línea: horario virtual
  // Cada línea tiene nb autobuses repartidos a lo largo de su ciclo según el horario (τ). Solo se «materializan»
  // como vehículos cerca del jugador (aparecen fuera de cámara o lejos); el resto sigue su horario en abstracto.
  const busVeh = () => vehicles.filter(v => v.tp.bus);
  for (const line of BL.lines) {
    line.vbs = []; for (let k = 0; k < line.nb; k++) line.vbs.push({ line, k, tau: (k * line.head + rand() * 30) % line.T, veh: null });
    line.liOf = new Map(); line.loop.forEach((l, j) => { let L = line.liOf.get(l); if (!L) line.liOf.set(l, L = []); L.push(j); });
  }
  function busLoopS(v) {
    let g = v.lsegs[0]; for (const q of v.lsegs) if (q.s <= v.s) g = q;
    if (!g) return 0;
    const l = v.line.loop[g.li];
    return v.line.s0[g.li] + clamp(g.s0 + v.s - g.s, 0, l.len);
  }
  function busLocate(line, S) {          // carril del ciclo y punto para una distancia S
    let j = 0; while (j + 1 < line.loop.length && line.s0[j + 1] <= S) j++;
    const l = line.loop[j], ls = clamp(S - line.s0[j], 0, l.len);
    let i = 0; while (i + 2 < l.pts.length && l.pts[i + 1].s <= ls) i++;
    return { j, l, i, p: l.pts[i] };
  }
  let busMgrT = 0;
  function busManager(dt, px, pz) {
    busMgrT -= dt;
    for (const line of BL.lines) for (const vb of line.vbs) {
      const v = vb.veh;
      if (v && v.active && v.line === line && v.bus.vb === vb) { vb.tau = busSToTau(line, busLoopS(v)); continue; }
      vb.veh = null; vb.tau = (vb.tau + dt) % line.T;
    }
    if (busMgrT > 0) return; busMgrT = 0.5;
    for (const line of BL.lines) for (const vb of line.vbs) {
      if (vb.veh) continue;
      const S = busTauToS(line, vb.tau), L = busLocate(line, Math.max(0, S - 6)), p = L.p;
      const d = Math.hypot(p.x - px, p.z - pz);
      if (d > 235 || (d < 150 && visible(p.x, p.z, 0.15)) || d < 60) continue;
      const v = busVeh().find(o => !o.active); if (!v) continue;
      const q = L.l.pts[L.i + 1], h = Math.atan2(q.x - p.x, -(q.z - p.z));
      let free = footFree(p.x, p.z, h, v.halfL, v.halfW, v);
      for (const o of TV) if (o !== v && o.active && Math.hypot(o.x - p.x, o.z - p.z) < 16 + o.halfL) free = false;
      const cl = L.l.cl; if (cl) for (let k = 0; k < cl.length; k += 2) if (!corClear0(cl[k], cl[k + 1])) free = false;
      if (!free) continue;
      v.line = line; v.liApp = L.j; vb.veh = v; v.bus.vb = vb;
      placeOn(v, L.l, L.i, false);
      v.v = Math.min(v.v, 6);
    }
  }

  // ¿está libre TODA la huella? (edificios, fuentes, tapias y muros, coches aparcados, otros vehículos, peatones)
  function footFree(x, z, h, hl, hw, self) {
    if (footHard(SX, x, z, h, hl, hw)) return false;
    const fx = Math.sin(h), fz = -Math.cos(h);
    for (let a = -1; a <= 1; a += hl > 3 ? 0.25 : 1) {
      const px = x + fx * (hl - hw) * a, pz = z + fz * (hl - hw) * a;
      probe.x = px; probe.z = pz; collider.resolve(probe, hw);
      if (Math.hypot(probe.x - px, probe.z - pz) > 0.05) return false;
    }
    return pen(x, z, h, hl + 0.5, hw + 0.2, self) < 0;
  }
  // ------------------------------------------------------------ espacio compartido: sólidos y veto de solapes
  const solids = [], solPool = []; let nSol = 0;
  function addSol(x, z, h, v, hl, hw, kind, ref, still, npc, circ, ped) {
    const o = solPool[nSol] || (solPool[nSol] = {}); nSol++;
    o.x = x; o.z = z; o.h = h; o.v = v; o.hl = hl; o.hw = hw; o.kind = kind; o.ref = ref; o.still = still; o.npc = npc; o.circ = circ; o.ped = ped; o.veh = !circ && !ped; o.onWalk = false;
    solids.push(o); return o;
  }
  // penetración máxima de una caja (x,z,h,hl,hw) con lo que hay alrededor (con márgenes de respeto)
  let penBy = null;
  function pen(x, z, h, hl, hw, self, skipPlayerCar = false) {
    const fx = Math.sin(h), fz = -Math.cos(h); let w = -1; penBy = null;
    // (un coche lanzado no se para por arte de magia ante alguien a pie: si no ha frenado a tiempo, le alcanza y
    // el atropello lo resuelve atropello.js; despacio, el veto de siempre)
    const fast = self && self.npcV && self.v > 3 && ctx.atropello;
    for (const o of solids) {
      if (o.ped || (self && o.ref === self) || (skipPlayerCar && o.kind === 'jugador' && o.veh)) continue;
      if (fast && o.kind === 'jugador' && o.circ) continue;
      const dx = o.x - x, dz = o.z - z, rr = hl + o.hl + 1.2; if (dx * dx + dz * dz > rr * rr) continue;
      const p = o.circ ? o.circ + (o.onWalk ? 0.12 : 0.6) - boxDist(o.x, o.z, x, z, fx, fz, hl, hw)
        : obbDepth(x, z, fx, fz, hl, hw, o.x, o.z, Math.sin(o.h), -Math.cos(o.h), o.hl, o.hw) + 0.06;
      if (p > w) { w = p; penBy = o; }
    }
    if (!fast) for (const p of nearPed.near(x, z, hl + 1.5, _vp)) {
      if (!p.active || p.state === 'sit' || p.state === 'busq' || p.state === 'board' || p.alightT > simT) continue;
      const q = 0.5 - boxDist(p.x, p.z, x, z, fx, fz, hl, hw); if (q > w) { w = q; penBy = p; }
    }
    return w;
  }
  function wallHits(x, z, h, hl) {
    const fx = Math.sin(h) * (hl - 0.35), fz = -Math.cos(h) * (hl - 0.35); let n = 0;
    for (let k = -1; k <= 1; k++) { const c = R.at(x + fx * k, z + fz * k); if (c === 3 || c === 4) n++; }
    return n;
  }
  // mover solo si la nueva posición no se mete en nada (o no empeora un contacto que ya había)
  function tryMove(v, nx, nz, nh) {
    const pa = pen(nx, nz, nh, v.halfL, v.halfW, v), by = penBy;
    if (pa > 0 && pa > pen(v.x, v.z, v.h, v.halfL, v.halfW, v) + 1e-3) { v.vetoBy = by; return false; }
    // edificios y fuentes: ninguna parte de la huella puede entrar (salvo para salir de donde ya estaba metido)
    const fh = footHard(SX, nx, nz, nh, v.halfL, v.halfW);
    if (fh && !(footHard(SX, v.x, v.z, v.h, v.halfL, v.halfW) > fh)) { v.vetoBy = 'muro'; return false; }
    // tapias y muros del colisionador: no atravesarlos
    if (collider.crosses(v.x, v.z, nx, nz)) { v.vetoBy = 'muro'; return false; }
    v.x = nx; v.z = nz; v.h = nh;
    if (v.sol) { v.sol.x = nx; v.sol.z = nz; v.sol.h = nh; }
    return true;
  }
  // el sólido que tengo justo detrás (para pedirle que recule)
  function behindOf(v) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h); let best = null, bd = 1e9;
    for (const o of solids) {
      if (o.ref === v || o.ped) continue;
      const dx = o.x - v.x, dz = o.z - v.z, lo = dx * fx + dz * fz, la = -dx * fz + dz * fx;
      if (lo > 0 || lo < -(v.halfL + o.hl + 4) || Math.abs(la) > v.halfW + o.hw + 0.4) continue;
      if (-lo < bd) { bd = -lo; best = o; }
    }
    return best;
  }

  // ------------------------------------------------------------ conducción
  const _pt = { x: 0, z: 0, dx: 0, dz: 0, i: 0 }, _pt2 = { x: 0, z: 0, dx: 0, dz: 0, i: 0 };
  const LEAD = { o: null, gap: 0, vl: 0, la: 0, latE: 0, lonE: 0, c: 0, ds: 0, latGap: 0 };
  const sirens = [];
  let playerStillT = 0;
  function idm(v, v0, gap, vl, s0, T) {
    const a = v.tp.acc, b = 2.4, sv = Math.max(0, v.v);
    const free = 1 - (sv / Math.max(v0, 0.3)) ** 4;
    if (gap === Infinity) return a * free;
    const ss = s0 + Math.max(0, sv * T + sv * (sv - vl) / (2 * Math.sqrt(a * b)));
    return a * (free - (ss / Math.max(gap, 0.05)) ** 2);
  }
  // límite por curvas y por el tipo de vía que viene (frenar antes, no en la curva)
  function aheadLimit(v, vmax) {
    let lim = vmax;
    pointAt(v, v.s, _pt2); let pdx = _pt2.dx, pdz = _pt2.dz;
    for (let d = 3; d <= 36; d += 3) {
      pointAt(v, v.s + d, _pt2);
      const ang = Math.acos(clamp(pdx * _pt2.dx + pdz * _pt2.dz, -1, 1)); pdx = _pt2.dx; pdz = _pt2.dz;
      const kap = ang / 3;
      if (kap > 0.01) { const vc = Math.max(2.6, Math.sqrt(2.0 / kap)); lim = Math.min(lim, Math.sqrt(vc * vc + 2 * 1.8 * Math.max(0, d - 3))); }
      const ln = v.P[_pt2.i]?.lane; if (ln) { const vl = ln.vmax * v.drv * v.tp.vf; if (vl < lim) lim = Math.min(lim, Math.sqrt(vl * vl + 2 * 1.4 * d)); }
    }
    return lim;
  }
  // coche quieto de verdad (aparcado, repartiendo, en la parada, esperando hace rato…)
  const stillVeh = v => v.mode === 'parked' || v.mode === 'deliver' || v.mode === 'bus' || (v.mode === 'hold' && v.holdT > 6) || v.stuckLong > 25;
  let nearOnc = false;
  function scanLeaders(v, v0, look) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h);
    nearOnc = false;
    let aMin = idm(v, v0, Infinity, 0, 0, 0); LEAD.o = null;
    for (const o of solids) {
      if (o.ref === v) continue;
      // (el autobús no se queda esperando a quien le espera a él en el borde de la parada)
      if (o.ped && v.line && (o.ref?.state === 'busq' || o.ref?.state === 'board')) continue;
      const dx = o.x - v.x, dz = o.z - v.z, rr = look + o.hl + 3; if (dx * dx + dz * dz > rr * rr) continue;
      if (dx * fx + dz * fz < -o.hl - 2) continue;
      if (!projectOnPath(v, o.x, o.z, look + o.hl + 2, _pr)) continue;
      const ds = _pr.s - v.s; if (ds < 0.4) continue;
      const c = Math.sin(o.h) * _pr.dx - Math.cos(o.h) * _pr.dz, ac = Math.abs(c), as = Math.sqrt(Math.max(0, 1 - c * c));
      const latE = o.circ || (o.ped ? o.hw : o.hl * as + o.hw * ac), lonE = o.circ || (o.ped ? o.hw : o.hl * ac + o.hw * as);   // (tendido en el suelo, ~0,9 m)
      const latGap = Math.abs(_pr.la - offAt(v, ds)) - latE - v.halfW;
      // cruzarse de frente en calle estrecha: se pasa despacito con poco margen (como hace todo el mundo)
      const onc = c < -0.5 && o.veh && !(o.npc && inRing(o.ref) && inRing(v));
      if (onc && latGap > -0.02 && latGap < 0.6 && ds < 18) { nearOnc = true; if (latGap > 0.1 + 0.04 * v.v) continue; }
      if (latGap > (o.ped ? 0.55 : o.circ ? (o.onWalk ? 0.1 : 0.8) : 0.3)) continue;
      const gap = ds - v.halfL - lonE, vl = o.ped || o.circ ? 0 : o.v * c;
      const a = idm(v, v0, gap, vl, o.circ ? (o.onWalk ? 1 : 4.5) : o.ped ? 3 : 2, v.T);
      if (a < aMin) { aMin = a; LEAD.o = o; LEAD.gap = gap; LEAD.vl = vl; LEAD.la = _pr.la; LEAD.latE = latE; LEAD.lonE = lonE; LEAD.c = c; LEAD.ds = ds; LEAD.latGap = latGap; }
    }
    return aMin;
  }
  // holgura a la derecha mínima en los próximos metros (para arrimarse sin rozar)
  function rcAhead(v, d) {
    let m = 9;
    for (let i = Math.max(0, v.k - 1); i < v.P.length; i++) { const p = v.P[i]; if (p.s > v.s + d) break; if (p.s >= v.s - v.halfL && p.rc < m) m = p.rc; }
    return m === 9 ? 1.5 : m;
  }
  function lastJExit(v) { let s = v.P[0].s; for (const j of v.J) if (j.s1 <= v.s) s = j.s1; return s; }
  function prevJ(v) { let r = null; for (const j of v.J) if (j.s1 <= v.s - v.halfL) r = j; return r; }
  function inRing(v) {
    const l = laneAt(v); if (l?.e.ring) return true;
    for (const j of v.J) if (j.node.ring && v.s > j.s0 - v.halfL && v.s < j.s1 + v.halfL) return true;
    return false;
  }
  function startReverse(v, toS, why) {
    if (inRing(v)) return false;                // dentro de una glorieta no se da marcha atrás
    if (v.line && why !== 'frente' && why !== 'req' && why !== 'veto') return false;   // el autobús de línea espera, no da marcha atrás
    const minS = v.P[0].s + v.halfL + 0.5;
    v.revS = Math.max(toS, minS);
    if (v.s - v.revS < 1) return false;
    v.mode = 'rev'; v.modeT = 0; v.revBlk = 0; v.revWhy = why; v.offT = 0; v.passS = 0; v.plan = null;
    return true;
  }
  // marcha atrás hasta un ensanche o hasta antes del cruce anterior
  function reverseTarget(v, need) {
    for (let i = v.k; i >= 0; i--) {
      const p = v.P[i]; if (p.s < v.s - 55) break;
      if (p.s < v.s - 3 && p.rc + p.lc >= need) return p.s - v.halfL - 1;
    }
    const j = prevJ(v);
    if (j && v.s - j.s0 < 60) return j.s0 - v.halfL - 1.5;
    return v.s - 10;
  }
  // tomar otro camino en el cruce j (que aún no se ha cruzado)
  function rerouteAt(v, j) {
    if (v.line) return false;                   // el autobús de línea no se sale de su recorrido
    if (v.s > j.s0 - v.halfL * 0.3) return false;
    const alt = j.inL.next.filter(l => l !== j.outL && !(l.closed > simT));
    if (!alt.length) return false;
    let n = v.P.length; while (n > 2 && v.P[n - 1].s > j.s0 + 0.01) n--;
    v.P.length = n; v.k = Math.min(v.k, n - 2);
    for (const q of v.J) if (q.s0 >= j.s0 - 0.01) release(q);
    v.J = v.J.filter(q => q.s0 < j.s0 - 0.01); v.CR = v.CR.filter(c => c.s < j.s0);
    if (v.plan && v.plan.s > j.s0) v.plan = null;
    v.last = j.inL; v.avoid = j.outL; v.route = null;
    pathExtend(v); v.avoid = null;
    return true;
  }
  function honk(v, long = false) { if (v.honkCD > 0) return; emit('honk', { x: v.x, z: v.z, vehicle: v, long }); v.honkCD = 6; hornReact(v.x, v.z, v.h, 18); }
  function laneAt(v) { return v.P[v.k]?.lane || v.P[v.k + 1]?.lane || v.last; }

  function updateVehicle(v, dt) {
    v.wf = null; v.wk = '';
    if (v.line) busTramoRenew(v);
    if (v.bus) { if (v.mode !== 'bus') v.bus.doorT = 0; v.bus.doors += clamp(v.bus.doorT - v.bus.doors, -dt * 1.3, dt * 1.3); }
    track(v);
    if (v.mode !== 'rev') pathExtend(v);
    corKeep(v);
    v.modeT += dt; v.honkCD -= dt; v.crashCD -= dt;
    const tp = v.tp, fx = Math.sin(v.h), fz = -Math.cos(v.h);
    const lane = laneAt(v);
    v.blink = 0; v.limit = '';
    // ---- sirena cerca: arrimarse a la derecha y casi parar (salvo dentro de un cruce)
    v.sirenT = Math.max(0, v.sirenT - dt);
    for (const q of sirens) {
      const dx = v.x - q.x, dz = v.z - q.z, d2 = dx * dx + dz * dz; if (d2 > 46 * 46) continue;
      const qf = Math.sin(q.h) * fx - Math.cos(q.h) * fz, ahead = dx * Math.sin(q.h) - dz * Math.cos(q.h);
      if ((ahead > 0 && qf > 0.3) || (ahead > 0 && qf < -0.3 && (q.x - v.x) * fx + (q.z - v.z) * fz > 0)) {
        v.sirenT = 1.6; v.sirenQ = q; v.sirenLa = Math.abs(dx * Math.cos(q.h) + dz * Math.sin(q.h)); v.sirenD = Math.sqrt(d2); v.sirenSame = qf > 0.3; break;
      }
    }
    if (v.mode === 'parked' || v.mode === 'deliver' || v.mode === 'bus') return parkedLogic(v, dt);
    if (v.mode === 'unpark') return unparkLogic(v, dt);
    if (v.mode === 'rev') return reverseLogic(v, dt);
    // ---- velocidad deseada
    let v0 = Math.min((lane?.vmax ?? 7.5) * v.drv * tp.vf, tp.vcap || 99);
    v0 = Math.min(v0, aheadLimit(v, v0));
    if (v.offT !== 0 && Math.abs(v.off) > 0.5) v0 = Math.min(v0, 4);
    const rem = v.P[v.P.length - 1].s - v.s;
    const look = clamp(12 + v.v * 3, 14, 48);
    let a = scanLeaders(v, v0, look);
    a = perceive(v, a, dt);
    if (nearOnc) { v0 = Math.min(v0, 2.2); a = Math.min(a, idm(v, 2.2, Infinity, 0, 0, 0)); v.limit = 'cruzarse'; }
    const L = LEAD.o ? { ...LEAD } : null;
    if (L && L.o.kind === 'veh' || L?.o.kind === 'patrulla' || L?.o.kind === 'jugador') v.limit = L.o.kind;
    else if (L) v.limit = L.o.ped ? 'peaton' : L.o.kind;
    v.wf = L && (L.o.npc || L.o.kind === 'patrulla') ? L.o.ref : null; v.wk = L ? 'P' : '';
    // ---- paso de peatones: parar si hay alguien cruzando o esperando en uno marcado
    v.yieldC = null;
    for (const c of v.CR) {
      const ds = c.s - v.s; if (ds < v.halfL * 0.3) continue; if (ds > 32) break;
      let busy = false, onRoad = false;
      for (const p of nearPed.near(c.x, c.z, 5.5, _zp)) {
        if (!p.active || p.state === 'sit' || p.state === 'chat') continue;
        if (R.at(p.x, p.z) === 2) { busy = onRoad = true; break; }
        // (quien espera en la acera para cruzar: se le cede, pero si tras unos segundos parados no se decide —o
        // espera a que pasemos—, se pasa)
        if (p.state === 'wait' && p.marked && p.to && !(v.pasoT > 3.5) && Math.hypot((p.from.x + p.to.x) / 2 - c.x, (p.from.z + p.to.z) / 2 - c.z) < 6) { busy = true; break; }
      }
      if (busy && !onRoad && v.v < 0.3) v.pasoT = (v.pasoT || 0) + dt; else if (!busy) v.pasoT = Math.max(0, (v.pasoT || 0) - dt * 0.2);
      if (busy) { const ac = idm(v, v0, ds - 2.6 - v.halfL, 0, 0.6, 0.6); if (ac < a) { a = ac; v.limit = 'paso'; } v.yieldC = c; }
      else if (lane && lane.dens > 0.3 && ds < 14) v0 = Math.min(v0, Math.sqrt(4.4 * 4.4 + 2 * 1.5 * Math.max(0, ds - 3)));   // paso elevado
    }
    // ---- cruces: stop/ceda, prioridad, glorietas y reserva de movimientos (sin quedarse en medio)
    const win = Math.max(20, 10 + v.v * v.v / 3);
    let stopS = Infinity, blocked = false;
    const pend = [];
    let prevJ1 = -1e9;
    for (const j of v.J) {
      if (j.s1 < v.s - v.halfL) continue;
      const d = j.s0 - v.s;
      // cruces encadenados (sin sitio para esperar entre ellos) se reservan juntos, aunque estén lejos
      if (d > win && j.s0 - prevJ1 > 2 * v.halfL + 3) break;
      prevJ1 = j.s1;
      if (d > 1 && j.turn && d < 34) v.blink = j.turn;
      if (d <= 1 && v.s < j.s1 && j.turn) v.blink = j.turn;
      if (j.held) continue;
      pend.push(j);
    }
    // (con «ovr», concedido al romper un bloqueo circular, las reglas lógicas no mandan unos segundos: el veto
    // de solapes sigue impidiendo cualquier choque)
    // con la sirena pegada detrás, las reglas de turno del cruce no detienen (hay que abrirle paso; el veto de
    // solapes sigue impidiendo cualquier choque)
    const sirenPush = v.sirenT > 0 && v.sirenSame && (v.sirenLa || 0) < 2.4 && v.sirenD < 35;
    const ovr = v.ovrT > simT || sirenPush;
    let jb = null;
    for (const j of pend) {
      const d = j.s0 - v.s - v.halfL;
      // dentro de la glorieta se tiene preferencia: nadie se para en el anillo por una regla, solo por lo que
      // tenga físicamente delante (la salida se comprobó al entrar)
      if (j.inL.e.ring) continue;
      const entRing = j.outL.e.ring;
      const minor = !!j.sign || entRing || j.inL.rank < (j.node.maxIn || 0);
      let ok = true; jBlk = null;
      // una ambulancia o una patrulla con sirena se acerca al cruce: no entrar, dejarle hueco
      if (sirens.length && !sirenPush && d > -1) for (const q of sirens) {
        if (q === v || q.drv === v || q.ref === v || !(Math.abs(q.v) > 0.8)) continue;
        const dx = j.node.x - q.x, dz = j.node.z - q.z, dq = Math.hypot(dx, dz);
        if (dq < 38 && dq > 2 && dx * Math.sin(q.h) - dz * Math.cos(q.h) > 0) { ok = false; v.jwhy = 'sirena'; break; }
      }
      if (j.sign === 'stop' && !j.stopped && !ovr) {
        if (v.v < 0.25 && (d < 2.2 || (d < 9 && v.stall > 1.5))) { j.stopT += dt; if (j.stopT > 0.9) j.stopped = true; }
        ok = false; v.jwhy = 'stop';
      }
      // (tras mucho rato esperando, las reservas lógicas dejan de mandar: el veto de solapes sigue impidiendo
      // cualquier choque, y así se deshacen los bloqueos circulares en glorietas y cruces)
      const longWait = ovr || j.waitT > 25 + (v.id % 4) * 3;
      if (ok && entRing && !ovr && j.waitT < 30 && (ringBusy(j.node.ringG, v) || !ringEntryOk(v, j))) { ok = false; v.jwhy = 'glorieta'; }
      if (ok && !longWait && !lockFree(v, j)) { ok = false; v.jwhy = 'lock'; }
      // turno: si alguien lleva bastante más rato esperando para un movimiento que se cruza con el mío, primero él
      if (ok && !longWait && !turnOk(v, j)) { ok = false; v.jwhy = 'turno'; }
      // ceder el paso a quien tenga preferencia (gapOk solo mira a esos); tras una espera larga se entra igual
      if (ok && !ovr && !(j.waitT > (minor ? 14 : 5)) && !gapOk(v, j)) { ok = false; v.jwhy = 'gap'; }
      // no entrar si no hay sitio a la salida (no bloquear el cruce): sitio para todo el vehículo al otro lado
      if (ok && !longWait && !entRing && j === pend[pend.length - 1]) {
        const o = spaceBlk(v, j.s0 + 0.5, j.s1, 2 * v.halfL + 1.5);
        if (o) { ok = false; v.jwhy = 'salida'; jBlk = o.npc ? o.ref : o.kind === 'patrulla' ? o.ref : null; }
      }
      // calle estrecha (pasillo) con alguien dentro en sentido contrario: esperar en la esquina
      // (esto no lo salta ni «ovr»: entrar con alguien de frente en el pasillo solo crea un cara a cara)
      if (ok && j.outL.cl) { const pi = pIdx(v, j.outL); if (pi >= 0 && !chainEnter(v, pi, false)) { ok = false; v.jwhy = 'estrecha'; } }
      // con un autobús de frente en una calle donde no caben los dos, se espera en la esquina
      if (ok && !ovr && j.waitT < 40 + (v.id % 5) * 4 && j.outL.wAvg < (v.line ? 7.5 : 5.6) && busOnEdge(j.outL, v)) { ok = false; v.jwhy = 'estrecha'; }
      if (!ok) {
        jb = jBlk;
        if (v.v < 0.3 && d < 3) { j.waitT += dt; let W = waiters.get(j.node); if (!W) waiters.set(j.node, W = new Set()); W.add(j); }
        // mucho rato sin poder pasar (cruce atascado): tirar por otra calle, como haría cualquiera
        if (j.waitT > 12 + (v.id % 5) && v.jwhy !== 'stop' && j === pend[0] && rerouteAt(v, j)) { v.jwhy = 'otra'; return; }
        // (esperando a que salga alguien de la calle estrecha: un poco antes de la línea, para no estorbarle el giro)
        stopS = j.s0 - (v.jwhy === 'estrecha' ? (v.tp.bus ? 7 : 2.5) : 0) - (!v.line && busTurning(j.node, v) ? 5 : 0); blocked = true; break;
      }
    }
    if (!blocked) for (const j of pend) acquire(j);
    // pasillo estrecho al que se entra sin cruce (la calle se estrecha): esperar antes de la boca
    if (!blocked) {
      for (let i = v.k; i < v.P.length; i++) {
        const p = v.P[i], ds = p.s - v.s; if (ds > 30) break;
        const l = p.lane; if (!l?.cl) continue;
        { let allIn = true; for (let q = 0; q < l.cl.length; q += 2) if (!v.corIn?.has(l.cl[q])) allIn = false; if (allIn) continue; }
        if (ds - v.halfL < 1.5) break;                                   // ya en la boca: corKeep la registra
        let viaJ = false; for (const j of v.J) if (j.outL === l && Math.abs(j.s1 - p.s) < 3) viaJ = true;
        if (viaJ) break;
        jBlk = null;
        if (!chainEnter(v, i, false)) { stopS = p.s - 0.5; blocked = true; v.jwhy = 'estrecha'; jb = jBlk; }
        break;
      }
    }
    if (!blocked && v.line) { const w = busTramoWait(v); if (w !== null && w > v.s - 1) { stopS = w; blocked = true; v.jwhy = 'tramoBus'; jb = v.wf; } }
    if (blocked) {
      const ac = idm(v, v0, stopS - v.s - v.halfL - 0.3, 0, 0.4, 0.5);
      if (ac < a) { a = ac; v.limit = 'cruce'; v.wf = jb; v.wk = 'L'; }
      // ceda el paso: llegar despacio
      if (stopS - v.s < 30) v0 = Math.min(v0, Math.sqrt(3 * 3 + 2 * 2 * Math.max(0, stopS - v.s - v.halfL)));
    }
    // liberar los cruces ya pasados; y si está parado sin haber entrado en ninguno, no acapara reservas
    let entered = false;
    for (const j of v.J) { if (j.held && v.s - v.halfL > j.s1) release(j); else if (j.held && j.s0 - v.s - v.halfL <= 3) entered = true; }
    if (v.v < 0.8 && !entered) for (const j of v.J) if (j.held) release(j);
    v.inBox = entered;
    if (!blocked) for (const j of pend) { const W = waiters.get(j.node); if (W) W.delete(j); }
    // ---- fin de la ruta (sin salida): parar
    // (salvo si la ruta sale del término: sigue hasta el final del tramo cortado y ahí deja el mapa)
    if (rem < 40 && !v.last?.sink) { const ac = idm(v, v0, rem - v.halfL - 1, 0, 0.5, 0.5); if (ac < a) a = ac; }
    // ---- autobús de línea: la siguiente parada de la cola es su plan (la puerta delantera a la altura del poste)
    if (v.line && !v.plan) {
      while (v.bus.queue.length && v.bus.queue[0].s - (v.halfL - 2.2) < v.s - 2) v.bus.queue.shift();
      const q = v.bus.queue[0];
      if (q) v.plan = { s: q.s - (v.halfL - 2.2), off: -clamp(q.st.rc - v.halfW - 0.35, 0, 2.2), mode: 'bus', dur: 9 + rand() * 5 + (q.st.layover || 0), st: q.st };
    }
    // ---- planes: aparcar, repartir, parada de autobús
    if (v.plan) {
      const ds = v.plan.s - v.s;
      if (ds < -3) v.plan = null;
      else if (ds < 32) {
        v.offT = v.plan.off; v.passS = v.plan.s + 1e5; v.blink = v.plan.off < -0.2 ? 1 : v.blink;
        const ac = idm(v, v0, ds + 0.3, 0, 0.2, 0.6); if (ac < a) { a = ac; v.limit = 'plan'; }
        // (si no puede arrimarse del todo —algo al lado—, a los pocos segundos para donde está)
        if (ds < 1.2 && v.v < 0.25) v.planW = (v.planW || 0) + dt; else v.planW = 0;
        if (ds < 1.2 && v.v < 0.25 && (Math.abs(v.off - v.offT) < 0.25 || v.planW > 5)) {
          v.planW = 0;
          v.mode = v.plan.mode; v.modeT = 0; v.parkT = v.plan.dur; v.v = 0;
          if (v.plan.st) { v.bus.queue.shift(); busArrive(v, v.plan.st); }
          v.plan = null;
          return;
        }
      }
    } else if (!tp.bus && !tp.tractor && !tp.patrol && v.mode === 'drive') {
      v.nextPark -= dt;
      if (v.nextPark < 0) { v.nextPark = 20 + rand() * 30; planPark(v); }
    }
    // ---- sirena: a la derecha y casi parado
    const inBox = v.J.some(j => v.s > j.s0 - 1 && v.s < j.s1 + v.halfL);
    if (v.sirenT > 0 && !inBox && v.mode === 'drive') {
      const room = rcAhead(v, 12) - v.halfW - 0.2, sq = -clamp(room, 0, 2.6);
      v.blink = 1; v.limit = 'sirena';
      // separación lateral que necesita la ambulancia o la patrulla para pasar (su huella + la nuestra + margen)
      const q = v.sirenQ, need = (q?.halfW || 1) + v.halfW + 0.45, la = v.sirenLa || 0;
      if (la >= need) { /* ya no estorba (otro carril): sigue, sin acelerar */ v0 = Math.min(v0, Math.max(3, v.v)); }
      // si apartándose a la derecha le deja sitio (o viene de frente por una calle estrecha): arrimarse y parar
      else if (la + room >= need || (!v.sirenSame && room > 0.6) || (L && L.o.kind === 'patrulla' && L.c < -0.5)) {
        if (v.offT > sq || v.offT === 0) { v.offT = sq; v.passS = v.s + 6; }
        const st = Math.abs(v.off - sq) < 0.3 ? 0 : 1.2;
        v0 = Math.min(v0, st); a = Math.min(a, st ? idm(v, st, Infinity, 0, 0, 0) : -3);
      }
      // si la calle no deja sitio, seguir a la marcha normal hasta donde se pueda apartar (no tapón a 1 km/h);
      // y sin quedarse a esperar turno en un cruce con la sirena pegada detrás (el veto de solapes sigue mandando)
    }
    // ---- obstáculos: adelantar los quietos, cruzarse con los que vienen de frente, recular si no hay sitio
    const mode0 = v.mode;
    if (v.mode === 'hold') holdLogic(v, dt, L);
    else if (L) obstacleLogic(v, dt, L);
    else { v.waitT = 0; v.faceT = Math.max(0, v.faceT - dt); v.pedRef = null; v.pedWait = 0; }
    if (v.mode === 'rev' && mode0 !== 'rev') return;
    if (v.mode === 'hold') { a = Math.min(a, -3); v.limit = v.limit || 'espera'; }
    // el que huye no se acerca más a la víctima tendida si no la va a rodear
    if (L && v.fugaVict && L.o.ref === v.fugaVict && v.offT === 0 && L.gap < 6 && v.mode === 'drive') a = Math.min(a, -4);
    // ---- petición de recular (el de delante necesita sitio o el jugador empuja)
    if (v.backReq > simT && v.mode !== 'rev') {
      const j = prevJ(v);
      if (startReverse(v, j && v.s - j.s0 < 40 && v.revWhy === 'chain' ? j.s0 - v.halfL - 1.5 : v.s - 5, 'req')) { v.backReq = 0; return; }
    }
    if (v.passS && v.offT !== 0 && v.s > v.passS && !v.plan) { v.offT = 0; }
    if (v.offT > 0.4 && Math.abs(v.off - v.offT) > 0.2) v.blink = -1;
    else if (v.offT === 0 && v.off > 0.5) v.blink = 1;
    if (v.stun > 0) { v.stun -= dt; a = -8; }
    // bloqueado por el veto (rozaría un muro, un coche o a alguien): volver al centro, recular un poco, esperar
    if (v.vetoT > 1.5 && v.offT !== 0 && !v.plan) { v.offT = 0; v.passFailT = simT + 20; }
    if (v.vetoT > 4) {
      const by = v.vetoBy;
      if ((by === 'muro' || (by && by.veh)) && !(v.line && behindOf(v))) { if (startReverse(v, v.s - 3, 'veto')) { v.vetoT = 0; return; } }
      else if (by && (by.circ || by === ps) && !v.honked) { honk(v); v.honked = true; }
    }
    // ---- integración
    const acc = clamp(a, -8, tp.acc);
    v.braking = acc < -0.7 || (v.v < 0.15 && a < 0.05);
    v.v = clamp(v.v + acc * dt, 0, v.vcap || 15);
    if (a < 0 && v.v < 0.06) v.v = 0;
    v.off += clamp(v.offT === 0 || v.s <= v.passS || v.plan ? v.offT - v.off : -v.off, -dt * 1.1, dt * 1.1);
    steerAndMove(v, dt);
    // parado esperando a que pase alguien de frente: arrimarse a la derecha poquito a poco (maniobra corta)
    if (v.v < 0.05 && (v.mode === 'hold' || v.faceT > 0.3 || v.sirenT > 0) && v.offT < 0) {
      pointAt(v, v.s, _pt2);
      const la = (v.x - _pt2.x) * _pt2.dz - (v.z - _pt2.z) * _pt2.dx, st = clamp(v.offT - la, -0.3 * dt, 0.3 * dt);
      if (Math.abs(v.offT - la) > 0.08) tryMove(v, v.x + _pt2.dz * st, v.z - _pt2.dx * st, v.h);
    }
    v.stall = Math.abs(v.v) < 0.2 ? v.stall + dt : 0;
    if (v.v > 1.5) v.stillWait = 0;
    v.stuckLong = v.stall > 0 && v.limit !== 'cruce' && v.limit !== 'paso' ? v.stuckLong + dt : 0;
    // proactivo: si más adelante hay una calle cortada, cambiar de ruta antes de llegar
    v.rerouteT -= dt;
    if (v.rerouteT < 0) {
      v.rerouteT = 0.5;
      for (const j of v.J) { const d = j.s0 - v.s; if (d < v.halfL + 2) continue; if (d > 70) break; if (j.outL.closed > simT && !j.held) { rerouteAt(v, j); break; } }
    }
  }
  const _zp = [];
  function steerAndMove(v, dt) {
    const tp = v.tp;
    // Seguimiento del eje de la ruta (el que se validó contra edificios, tapias y calzada, con la huella centrada
    // en él): rumbo = tangente de la ruta un poco por delante + corrección del error lateral, con la curvatura de
    // la ruta como término directo. Así no se recortan las esquinas (la persecución pura sí las recorta).
    const Ld = 2.4 + v.v * 0.42 + (tp.bus ? 2.0 : 0);
    pointAt(v, v.s + Ld, _pt);
    // (referencia de rumbo y curvatura casi en el punto actual: solo se adelanta lo que tarda en responder la
    // dirección; mirando más lejos se recortan las curvas por dentro y se pisa el bordillo)
    const pre = 0.15 + v.v * 0.06;
    pointAt(v, v.s, _pt2); const h0 = Math.atan2(_pt2.dx, -_pt2.dz);
    const la = (v.x - _pt2.x) * _pt2.dz - (v.z - _pt2.z) * _pt2.dx;            // + = a la izquierda de la ruta
    const e = la - offAt(v, 0);
    pointAt(v, v.s + pre, _pt2); const h1 = Math.atan2(_pt2.dx, -_pt2.dz);
    pointAt(v, v.s + pre + 2, _pt2); const kap = wrap(Math.atan2(_pt2.dx, -_pt2.dz) - h1) / 2;
    const want = h1 + Math.atan2(1.4 * e, Math.max(v.v, 0.5) + 1.2) + (offAt(v, 4) - offAt(v, 0)) * -0.12;
    let kappa = kap + clamp(wrap(want - v.h), -1.2, 1.2) * 2.2 / Math.max(v.v + 1.5, 2.2);
    kappa = clamp(kappa, -tp.kmax * 1.15, tp.kmax * 1.15);
    if (Math.abs(wrap(h0 - v.h)) > 1.2 || Math.abs(e) > 4) {
      // muy desviado (tras una maniobra o un golpe): persecución pura hacia la ruta
      const offL = offAt(v, Ld), tx = _pt.x + _pt.dz * offL, tz = _pt.z - _pt.dx * offL;
      const err = wrap(Math.atan2(tx - v.x, -(tz - v.z)) - v.h), dist = Math.hypot(tx - v.x, tz - v.z) || 1;
      kappa = clamp(2 * Math.sin(err) / Math.max(dist, 1), -tp.kmax, tp.kmax);
    }
    v.yawRate += (v.v * kappa - v.yawRate) * Math.min(1, dt * 14);
    v.steer = Math.atan(kappa * tp.wheelBase);
    if (v.v < 0.01) { v.yawRate = 0; v.vetoT = 0; return; }
    const nh = wrap(v.h + v.yawRate * dt), nx = v.x + Math.sin(nh) * v.v * dt, nz = v.z - Math.cos(nh) * v.v * dt;
    if (tryMove(v, nx, nz, nh)) v.vetoT = 0;
    else {
      v.v = 0; v.yawRate = 0; v.vetoT += dt; v.braking = true;
      const vb = v.vetoBy; if (vb && vb !== 'muro' && (vb.npc || vb.kind === 'patrulla')) { v.wf = vb.ref; v.wk = 'P'; }
      // dentro de una glorieta (o un autobús girando) y le estorba uno parado esperando para entrar: que recule un poco
      const by = v.vetoBy;
      if (v.vetoT > 2 && by?.npc && by.ref && Math.abs(by.ref.v) < 0.3 && (inRing(v) || v.tp.bus) && !inRing(by.ref) && by.ref.mode !== 'rev') { by.ref.backReq = simT + 1.5; by.ref.revWhy = 'req'; }
    }
    // muros y coches aparcados: un empujoncito hacia fuera, si no mete en otro sitio
    probe.x = v.x; probe.z = v.z;
    if (collider.resolve(probe, v.halfW * 0.85) && Math.hypot(probe.x - v.x, probe.z - v.z) < 0.3) tryMove(v, probe.x, probe.z, v.h);
    // muy fuera de la ruta (tras un golpe fuerte): volver al carril más cercano
    if (Math.hypot(_pt.x - v.x, _pt.z - v.z) > 14 + Ld) relane(v);
  }
  function relane(v) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h); let best = null, bc = 1e9;
    for (const q of laneG.near(v.x, v.z, 14, _nn)) {
      if (v.line && !v.line.liOf.has(q.l)) continue;      // el autobús, solo a su recorrido
      const nx = q.l.pts[q.i + 1], dx = nx.x - q.x, dz = nx.z - q.z, L = Math.hypot(dx, dz) || 1;
      const c = Math.hypot(q.x - v.x, q.z - v.z) + (1 - (dx * fx + dz * fz) / L) * 6;
      if (c < bc) { bc = c; best = q; }
    }
    if (!best) return;
    releaseAll(v);
    v.P = []; v.J = []; v.CR = []; v.last = null; v.k = 0; v.plan = null; v.route = null;
    v.P.push({ x: v.x, z: v.z, s: 0, rc: 1.5, lc: 1.5, lane: best.l });
    if (v.line) { v.lsegs = []; v.bus.queue = []; const js = v.line.liOf.get(best.l), cur = v.liApp; v.liApp = js.reduce((a, b) => (((b - cur + 9999) % v.line.loop.length) < ((a - cur + 9999) % v.line.loop.length) ? b : a), js[0]); }
    pathAppend(v, best.l, Math.min(best.i + 1, best.l.pts.length - 1));
    v.s = 0; v.k = 0; v.off = v.offT = 0; v.mode = 'drive';
    pathExtend(v);
  }
  // Percepción y reacción del conductor ante alguien a pie en la calzada (el jugador, o un vecino fuera de un paso):
  // hasta que «lo ve» pasa su tiempo de reacción (0,7–1,3 s, más si va distraído) sin frenar; luego frena con todo
  // el agarre (≈ 0,8 g, el tope de la integración) y, si no le da para parar y hay hueco al lado, da un volantazo.
  // Si no le da tiempo, hay atropello (atropello.js). Tras un susto conduce más despacio un rato y pita.
  function perceive(v, a, dt) {
    if (v.tr == null) v.tr = 0.7 + rand() * 0.6;
    if (v.susto && simT > v.susto) { v.susto = 0; if (v.drv0) v.drv = v.drv0; }
    const o = LEAD.o;
    const hazard = o && (o.kind === 'jugador' && o.circ || (o.ped && o.ref && !o.ref.cross && !o.ref.marked));
    if (!hazard || v.v < 2.5) { if (!hazard) v.rx = null; return a; }
    const key = o.ref || 'jugador';
    if (!v.rx || v.rx.key !== key) {
      // se le ve con tiempo (lejos y sin frenar fuerte): reacción normal, sin susto
      if (a > -2) { v.rx = { key, t: 0, tr: 0, done: true }; return a; }
      v.rx = { key, t: 0, tr: v.tr + (rand() < 0.12 ? 0.6 + rand() * 0.6 : 0), done: false, gap0: LEAD.gap };
    }
    const r = v.rx;
    if (!r.done) {
      r.t += dt;
      if (r.t < r.tr) return Math.max(a, -0.3);          // aún no ha reaccionado: sigue (soltando gas)
      r.done = true;
      // frenada de emergencia: ¿le da para parar? si no, volantazo si hay hueco
      const stopD = v.v * v.v / (2 * 7.8);
      if (stopD > LEAD.gap - 0.5 && v.offT === 0 && v.v > 5) {
        for (const sg of [1, -1]) { const cand = LEAD.la + sg * (LEAD.latE + v.halfW + 0.7); if (Math.abs(cand) < 3.8 && passFree(v, cand, LEAD, false)) { v.offT = cand; v.passS = v.s + LEAD.ds + 6; v.evade = simT; break; } }
      }
      if (!v.susto) { v.drv0 = v.drv; v.drv *= 0.82; }
      v.susto = simT + 30; v.honkCD = 0; honk(v, true);
      emit('frenazo', { x: v.x, z: v.z, vehicle: v, v: v.v, gap: LEAD.gap, quien: key });
    }
    return Math.min(a, LEAD.gap < v.v * v.v / (2 * 6) + 2 ? -8 : a);
  }
  // obstáculo delante (en modo normal)
  function obstacleLogic(v, dt, L) {
    const o = L.o;
    // peatón plantado en la calzada delante: claxon (se apartan) y, si sigue, se le manda a la acera
    // (también si «anda» sin avanzar: p. ej. en la acera de una parada, delante del autobús que se ha arrimado,
    // cada uno esperando al otro; si a los 10 s sigue ahí se le manda por otro lado y, si ni así, se aparta)
    if (o.ped && L.gap < 8 && v.v < 0.3 && (Math.abs(o.v) < 0.25 || (v.pedRef && Math.hypot(o.x - v.pedX, o.z - v.pedZ) < 4))) {
      if (!v.pedRef) { v.pedX = o.x; v.pedZ = o.z; v.pedTot = 0; }
      v.pedRef = o.ref;
      v.pedWait = (v.pedWait || 0) + dt; v.pedTot += dt;
      if (v.pedWait > 3 && !v.honked) { honk(v); v.honked = true; }
      if (v.pedWait > 10) {
        const p = o.ref;
        if (p?.active && !p.rag && !p.ext && p.state !== 'down' && p.state !== 'getup') {
          p.busSt = null;
          if (v.pedTot < 15) resume(p);
          else if (!visible(p.x, p.z, 0.5)) p.active = false;          // fuera de cámara: se va (como los atascados)
          else { const fx = Math.sin(v.h), fz = -Math.cos(v.h), la = -(p.x - v.x) * fz + (p.z - v.z) * fx, sg = Math.sign(la || 1); p.fleeX = -fz * sg; p.fleeZ = fx * sg; p.state = 'flee'; p.timer = 1.6; p.v = Math.max(p.v, 1.6); }
        }
        v.pedWait = 0; v.honked = false;
      }
    } else { v.pedWait = 0; v.pedRef = null; }
    // conductor que se da a la fuga (testigos.js: v.fugaT) con la víctima tendida delante: la trata como un
    // obstáculo quieto (la rodea si cabe; si no, marcha atrás hasta el cruce anterior y por otra calle)
    // (la víctima se recuerda: aunque testigos.js ya haya bajado v.fugaT, sigue sin pasarle por encima)
    const fuga = (v.fugaT > 0 || (v.fugaVict && v.fugaVict === o.ref)) && o.ped && o.ref && (o.ref.rag || o.ref.state === 'down' || o.ref.state === 'getup');
    if (fuga) v.fugaVict = o.ref;
    // pegado a la víctima (no cabe la maniobra para rodearla): una marcha atrás corta, si hay sitio detrás
    // (rodeo empezado pero sin poder moverse: dejarlo e ir a por la otra salida —atrás hasta el cruce—)
    if (fuga && v.offT !== 0 && v.v < 0.1 && v.stillWait > 4) { v.offT = 0; v.passS = 0; v.passFailT = simT + 20; }
    if (fuga && L.gap < 4.5 && v.v < 0.3 && v.offT === 0 && !(v.fugaRevT > simT - 8) && !behindOf(v)) {
      v.fugaRevT = simT;
      if (startReverse(v, v.s - clamp(10 - L.gap, 3, 8), 'fuga')) { v.waitT = 0; return; }
    }
    const still = o.npc ? stillVeh(o.ref) : o.kind === 'jugador' ? (o.circ ? Math.abs(o.v) < 0.3 && playerStillT > 0.5 : o.still) : o.kind === 'patrulla' ? o.still : o.ped ? fuga : o.still;
    // en una glorieta todos van en el mismo sentido: lo que «parece» venir de frente es la curva del anillo
    const oncoming = L.c < -0.5 && !o.ped && !o.circ && !inRing(v) && !(o.npc && inRing(o.ref));
    if (oncoming && L.gap < 16) {
      // de frente en calle estrecha: arrimarse a la derecha; si no cabemos, uno de los dos recula
      const sq = -clamp(rcAhead(v, 10) - v.halfW - 0.2, 0, 2.4);
      if (v.offT > sq || v.offT === 0) { v.offT = sq; v.passS = v.s + L.ds + L.lonE + v.halfL + 2; }
      if (v.v < 0.3 && L.latGap < 0.3) v.faceT += dt; else v.faceT = Math.max(0, v.faceT - dt * 0.5);
      if (o.kind === 'jugador' && v.faceT > 1.5 && !v.honked) { honk(v); v.honked = true; }
      if (v.faceT > 2.5) {
        // quién cede: el que lo tiene más fácil para recular (menos metros desde su último cruce); ambos
        // calculan lo mismo. Si uno ya no puede recular más, cede el otro.
        let iYield = true;
        if (o.npc) {
          const w = o.ref;
          if (w.mode === 'rev') iYield = false;
          else if (w.line && !v.line) iYield = true;           // el autobús de línea no recula: cede el coche
          else if (v.line && !w.line) iYield = false;
          else if (w.cantBack > simT - 6) iYield = true;
          else if (v.cantBack > simT - 6) iYield = false;
          else { const mine = v.s - lastJExit(v), theirs = w.s - lastJExit(w); iYield = mine < theirs - 1 || (Math.abs(mine - theirs) <= 1 && v.id > w.id); }
        }
        if (iYield) {
          const blockedByPlayer = o.kind === 'jugador' && still;
          if (blockedByPlayer) { const ln = laneAt(v); if (ln) ln.closed = simT + 45; }
          v.holdFor = o.ref || (o.kind === 'jugador' ? 'jugador' : null);
          const need = 2 * v.halfW + 2 * L.latE + 0.9, pj = prevJ(v);
          // con el jugador plantado: atrás hasta el cruce anterior y por otra calle; si no, hasta un ensanche
          const tgt = blockedByPlayer && pj && v.s - pj.s0 < 60 ? pj.s0 - v.halfL - 1.5 : reverseTarget(v, need);
          if (startReverse(v, tgt, blockedByPlayer ? 'cortada' : 'frente')) { v.faceT = 0; }
          else { v.mode = 'hold'; v.holdT = 0; v.cantBack = simT; v.faceT = 0; }
        }
      }
      return;
    }
    v.faceT = Math.max(0, v.faceT - dt);
    if (L.gap < 14 && v.v < 0.5) v.waitT += dt; else if (L.gap > 18 || !still) v.waitT = Math.max(0, v.waitT - dt);
    // atasco de los gordos (el de delante tampoco se mueve desde hace rato): si hay sitio detrás,
    // marcha atrás hasta el cruce anterior y por otra calle
    if (!still && o.npc && v.stall > 35 && o.ref.stall > 30 && !behindOf(v) && (v.id + Math.floor(simT)) % 7 === 0) {
      const j = prevJ(v);
      if (j && v.s - j.s0 < 45 && startReverse(v, j.s0 - v.halfL - 1.5, 'cortada')) { v.holdFor = null; return; }
    }
    if (!still) return;
    v.stillWait += dt;
    // obstáculo quieto: rodearlo por la izquierda (o por la derecha si está a la izquierda) si cabe
    // (al autobús que va a salir de la parada no se le adelanta: tiene preferencia)
    const busLeaving = o.npc && o.ref.line && (o.ref.mode === 'unpark' || (o.ref.mode === 'bus' && o.ref.parkT < 4));
    if (v.offT === 0 && L.gap < 16 && (v.waitT > 1.2 || (o.npc && L.gap > 4)) && (simT > v.passFailT || fuga) && !busLeaving) {
      const cl = o.ped || o.circ ? 0.8 : 0.5, side = L.la > 0.3 ? -1 : 1;
      for (const sg of [side, -side]) {
        const cand = L.la + sg * (L.latE + v.halfW + cl);
        if (Math.abs(cand) > 4.2) continue;
        if (passFree(v, cand, L, v.waitT > 6 && !(o.npc && o.ref.line))) { v.offT = cand; v.passS = v.s + L.ds + L.lonE + v.halfL + 3; break; }
      }
    }
    if (o.kind === 'jugador' && v.waitT > 1.6 && !v.honked) { honk(v); v.honked = true; }
    // imposible rodearlo: avisar a los que vienen (calle cortada) y dar la vuelta por el cruce anterior
    if (v.offT === 0 && v.stillWait > (fuga ? 2.5 : o.kind === 'jugador' ? 7 : 12)) {
      const ln = v.P[_pt.i]?.lane || laneAt(v); if (ln) ln.closed = simT + 45;
      v.holdFor = o.ref || (o.kind === 'jugador' ? 'jugador' : null);
      const j = prevJ(v);
      if (j && v.s - j.s0 < 55 && startReverse(v, j.s0 - v.halfL - 1.5, 'cortada')) { v.waitT = 0; v.stillWait = 0; return; }
      v.mode = 'hold'; v.holdT = 0; v.waitT = 0; v.stillWait = 0;
    }
  }
  // ¿se puede pasar con desplazamiento lateral cand (+ izquierda)?
  function passFree(v, cand, L, curb) {
    // se recorre la maniobra completa (rampa lateral incluida): si en algún punto rozaría algo, no se intenta
    const end = L.ds + L.lonE + v.halfL + 2;
    for (let t = 1; t <= end + 0.01; t += 1.5) {
      pointAt(v, v.s + t, _pt2);
      const lat = cand * clamp((t - v.halfL * 0.5) / 6, 0, 1);
      const x = _pt2.x + _pt2.dz * lat, z = _pt2.z - _pt2.dx * lat;
      if (R.at(x, z) !== 2) return false;
      const ex = x + _pt2.dz * Math.sign(cand) * v.halfW, ez = z - _pt2.dx * Math.sign(cand) * v.halfW, ce = R.at(ex, ez);
      if (ce !== 2 && !(curb && ce === 1)) return false;
      probe.x = x; probe.z = z; if (collider.resolve(probe, v.halfW * 0.9) && Math.hypot(probe.x - x, probe.z - z) > 0.12) return false;
      if (pen(x, z, Math.atan2(_pt2.dx, -_pt2.dz), v.halfL, v.halfW, v) > 0) return false;
    }
    // nadie de frente por el hueco
    for (const o of solids) {
      if (!o.veh || o.ref === v || o === L.o) continue;
      const dx = o.x - v.x, dz = o.z - v.z; if (dx * dx + dz * dz > 60 * 60) continue;
      if (!projectOnPath(v, o.x, o.z, 60, _pr)) continue;
      const c = Math.sin(o.h) * _pr.dx - Math.cos(o.h) * _pr.dz;
      if (_pr.s > v.s && Math.abs(_pr.la - cand) < v.halfW + o.hw + 0.8 && (c < -0.3 || Math.abs(o.v) < 0.5)) return false;
    }
    return true;
  }
  function holdLogic(v, dt, L) {
    v.holdT += dt; v.waitT = 0;
    if (v.holdFor && v.holdFor !== 'jugador') { v.wf = v.holdFor; v.wk = 'L'; }
    if (v.revWhy === 'frente' || v.revWhy === 'cortada') { v.offT = -clamp(rcAhead(v, 6) - v.halfW - 0.2, 0, 2.4); v.passS = v.s + 1e5; }
    // ¿la calle que venía cortada? → otro camino en el próximo cruce
    for (const j of v.J) { const d = j.s0 - v.s; if (d < v.halfL * 0.3) continue; if (d > 60) break; if ((j.outL.closed > simT || v.revWhy === 'cortada') && rerouteAt(v, j)) { v.mode = 'drive'; v.offT = 0; v.passS = 0; v.revWhy = ''; return; } break; }
    // se espera a quien obligó a apartarse (mientras siga delante) o a quien venga de frente;
    // con los de delante en mi sentido, a la cola normal
    let there = false; const hf = v.holdFor;
    if (hf) {
      const hx = hf === 'jugador' ? (ps.mode === 'coche' ? ps.car.x : ps.x) : hf.x, hz = hf === 'jugador' ? (ps.mode === 'coche' ? ps.car.z : ps.z) : hf.z;
      if ((hf === 'jugador' || hf.active) && projectOnPath(v, hx, hz, 45, _pr) && _pr.s > v.s && Math.abs(_pr.la - v.off) < 3.2) there = true;
    }
    const blockedAhead = there || (L && L.gap < 22 && (L.c < -0.3 || L.o.circ || (L.o.ped && L.o.still)));
    if (!blockedAhead && v.holdT > 1.2) { v.mode = 'drive'; v.offT = 0; v.passS = v.s; v.honked = false; v.holdFor = null; return; }
    // dos esperando cara a cara: sigue el que no tiene que ceder
    if (blockedAhead && L?.o.npc && L.o.ref.mode === 'hold' && v.holdT > 2 && L.o.ref.holdT > 2) {
      const w = L.o.ref, mine = v.s - lastJExit(v), theirs = w.s - lastJExit(w);
      const iYield = w.line && !v.line ? true : v.line && !w.line ? false : w.cantBack > simT - 6 ? true : v.cantBack > simT - 6 ? false : mine < theirs - 1 || (Math.abs(mine - theirs) <= 1 && v.id > w.id);
      if (!iYield) { v.mode = 'drive'; v.offT = 0; v.passS = v.s; v.faceT = 0; return; }
    }
    // sigo estorbando al que viene de frente (parado delante de mí): recular más si se puede; si no, que ceda él
    if (blockedAhead && L && L.c < -0.5 && L.latGap < 0.3 && L.o.npc && L.o.ref.faceT > 2 && v.holdT > 3) {
      const need = 2 * v.halfW + 2 * L.latE + 0.9;
      if (!startReverse(v, reverseTarget(v, need), v.revWhy || 'frente')) v.cantBack = simT;
      v.holdT = 0; return;
    }
    if (v.holdT > 12) v.blink = 2;
    // mucho rato esperando: otro camino en el próximo cruce (si aún no se ha entrado), o volver a negociar
    if (v.holdT > 10) for (const j of v.J) { const d = j.s0 - v.s; if (d < v.halfL * 0.3) continue; if (d > 60) break; if (rerouteAt(v, j)) { v.mode = 'drive'; v.offT = 0; v.passS = 0; v.revWhy = ''; return; } break; }
    if (v.holdT > 16 && blockedAhead && L?.o.npc) { v.mode = 'drive'; v.faceT = 0; v.offT = 0; v.passS = v.s; return; }
    for (const j of v.J) if (j.held && j.s0 - v.s - v.halfL > 1) release(j);
    if (v.holdT > 25 && v.holdFor === 'jugador' && !v.honked2) { honk(v); v.honked2 = true; }
  }
  function reverseLogic(v, dt) {
    const remain = v.s - v.revS;
    v.stall = Math.abs(v.v) < 0.2 ? v.stall + dt : 0;
    const vt = -Math.min(2.4, Math.max(0.5, remain * 0.7));
    v.v += clamp(vt - v.v, -1.8 * dt, 1.8 * dt);
    v.blink = 0; v.braking = false; v.limit = 'atras';
    if (remain < 0.25 || v.modeT > 30) { v.v = 0; endReverse(v); return; }
    pointAt(v, v.s + v.v * dt, _pt);
    const want = Math.atan2(_pt.dx, -_pt.dz);
    const nh = wrap(v.h + wrap(want - v.h) * Math.min(1, dt * 2.5));
    const step = v.v * dt;     // negativo
    let nx = v.x + Math.sin(nh) * step, nz = v.z - Math.cos(nh) * step;
    // corrección lateral suave hacia la ruta
    const la = (v.x - _pt.x) * _pt.dz - (v.z - _pt.z) * _pt.dx, corr = clamp(-la, -0.4 * Math.abs(step) - 0.004, 0.4 * Math.abs(step) + 0.004);
    nx += _pt.dz * corr; nz -= _pt.dx * corr;
    v.steer = -clamp(wrap(want - v.h) * 2, -0.5, 0.5);
    if (tryMove(v, nx, nz, nh)) {
      v.revBlk = 0;
      // fuera (por detrás) de un cruce que tenía reservado: se libera
      for (const j of v.J) if (j.held && v.s + v.halfL < j.s0 - 0.5) { release(j); j.stopped = false; j.stopT = 0; }
    }
    else {
      v.v = 0; v.revBlk += dt;
      const b = behindOf(v);
      // solo se le pide recular al que viene detrás en mi mismo sentido (no al que está de culo)
      if (b && (b.npc || b.kind === 'patrulla')) { v.wf = b.ref; v.wk = 'P'; }
      if (b?.npc && b.ref.mode !== 'rev' && v.revBlk > 0.4 && Math.cos(b.h - v.h) > 0.5) { b.ref.backReq = simT + 1.2; b.ref.revWhy = 'chain'; }
      if (v.revBlk > 6) { v.cantBack = simT; endReverse(v); }
    }
    v.off = 0;
  }
  function endReverse(v) {
    // (el que huye tras atropellar: tras la marcha atrás corta, sigue intentando rodear a la víctima o irse por otro lado)
    if (v.revWhy === 'fuga') { v.mode = 'drive'; v.modeT = 0; v.v = 0; v.waitT = 2; v.stillWait = 2.4; v.offT = 0; v.passFailT = 0; return; }
    v.mode = 'hold'; v.holdT = 0; v.modeT = 0; v.v = 0; v.honked = false;
  }
  // ---- aparcar / repartir
  function planPark(v) {
    const lane = laneAt(v); if (!lane || lane.e.ring || lane.vmax > 9 || v.sirenT > 0) return;
    const px = ps.mode === 'coche' ? ps.car.x : ps.x, pz = ps.mode === 'coche' ? ps.car.z : ps.z;
    if (Math.hypot(v.x - px, v.z - pz) > 170) return;
    const s = v.s + 24 + rand() * 14;
    for (const j of v.J) if (j.s1 > s - 14 && j.s0 < s + 14) return;
    pointAt(v, s, _pt2); const p = v.P[_pt2.i]; if (!p?.lane || v.P[v.P.length - 1].s < s + 10) return;
    const van = v.type === 'van';
    const need = van ? 0 : 2 * v.halfW + 0.9 + v.halfW;
    if (p.rc < need) return;
    const off = -clamp(p.rc - v.halfW - (van ? 0.15 : 0.3), 0, 3);
    const x = _pt2.x + _pt2.dz * off, z = _pt2.z - _pt2.dx * off;
    if (R.at(x, z) !== 2) return;
    probe.x = x; probe.z = z; if (collider.resolve(probe, v.halfW) && Math.hypot(probe.x - x, probe.z - z) > 0.1) return;
    for (const c of v.CR) if (Math.abs(c.s - s) < 8) return;
    v.plan = { s, off, mode: van ? 'deliver' : 'parked', dur: van ? 14 + rand() * 20 : 18 + rand() * 50 };
    v.nextPark = 150 + rand() * 250;
  }
  function parkedLogic(v, dt) {
    v.v = 0; v.braking = false; v.limit = v.mode; v.yawRate = 0;
    v.blink = v.mode === 'deliver' ? 2 : 0;
    v.parkT -= dt;
    if (v.mode === 'bus') return busStopLogic(v, dt);
    if (v.parkT < 0) { v.mode = 'unpark'; v.modeT = 0; }
  }
  // ---- autobús en la parada: abre puertas, bajan y suben vecinos (y el jugador), cierra, intermitente y sale
  function doorPt(v, front, out = 0.9) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), lo = front ? v.halfL - 1.6 : -0.8, rw = v.halfW + out;
    return { x: v.x + fx * lo - fz * rw, z: v.z + fz * lo + fx * rw };
  }
  function busArrive(v, st) {
    const B = v.bus; B.at = st; B.doorT = 0; B.arrT = simT; B.off = 0; B.on = 0;
    st.lastBus = simT;
    // bajan 0–2 vecinos (más en el casco)
    B.alight = rand() < 0.35 ? 0 : rand() < 0.6 ? 1 : 2;
    emit('busStop', { x: v.x, z: v.z, vehicle: v, stop: st });
  }
  function busStopLogic(v, dt) {
    const B = v.bus, st = B.at;
    B.doorT = v.modeT > 0.9 && v.parkT > 1.8 ? 1 : 0;
    let busy = false;
    if (B.doors > 0.85 && st) {
      // bajan por la puerta de en medio
      if (B.alight > 0 && simT - (B.lastOff || 0) > 1.3) {
        const p = walkers.find(q => !q.active && !q.lead && !q.follower);
        if (p && busAlight(p, v)) { B.alight--; B.lastOff = simT; B.off++; } else B.alight = 0;
      }
      if (B.alight > 0) busy = true;
      // suben los que esperaban
      for (const p of peds) {
        if (!p.active || p.busSt !== st || (p.state !== 'busq' && p.state !== 'board')) continue;
        if (p.state === 'busq') { p.state = 'board'; p.busV = v; p.timer = 0; }
        busy = true;
      }
    }
    if (B.hold > simT) busy = true;                 // el jugador está subiendo / bajando
    if (busy) v.parkT = Math.max(v.parkT, 2.6);
    if (v.parkT < 2) v.blink = -1;
    if (v.parkT < 0 && B.doors < 0.03) {
      v.mode = 'unpark'; v.modeT = 0.8; B.at = null;
      for (const p of peds) if (p.busSt === st && p.state === 'busq' && p.busV === v) { p.busSt = null; resume(p); }
    }
  }
  function busAlight(p, v) {
    const d = doorPt(v, false, 1.2);
    if (R.at(d.x, d.z) === 2 || SX.pt(d.x, d.z)) { const e = doorPt(v, false, 1.8); if (R.at(e.x, e.z) === 2 || SX.pt(e.x, e.z)) return false; d.x = e.x; d.z = e.z; }
    p.alightT = simT + 4;
    if (p.look !== p.baseLook) setLook(p, p.baseLook);
    p.active = true; p.x = d.x; p.z = d.z; p.h = v.h + Math.PI / 2; p.fall = null; p.pitch = p.roll = p.lift = p.spin = 0; p.dog = null;
    p.route = null; p.goal = null; p.lead = p.follower = p.partner = null; p.busSt = null;
    resume(p); if (!p.active) return false;
    if (p.route == null && routeBudget > 0) { routeBudget--; assignGoal(p, p.to); }
    return true;
  }
  // vecinos esperando en las paradas cercanas por las que va a pasar un autobús
  function busPrepare(px, pz) {
    for (const v of vehicles) {
      if (!v.active || !v.line) continue;
      const q = v.bus.queue[0]; if (!q) continue;
      const st = q.st, ds = q.s - v.s;
      if (ds > 140 || ds < 15 || st.prepFor === v) continue;
      if (Math.hypot(st.sx - px, st.sz - pz) > 170) continue;
      st.prepFor = v;
      const n = rand() < 0.3 ? 0 : rand() < 0.6 ? 1 : rand() < 0.7 ? 2 : 3;
      for (let k = 0; k < n; k++) {
        const p = walkers.find(o => !o.active && !o.lead && !o.follower); if (!p) break;
        // un sitio en la acera junto al poste / la marquesina
        let ok = false, x = 0, z = 0;
        for (let t = 0; t < 14 && !ok; t++) {
          x = st.sx + (rand() - 0.5) * 4; z = st.sz + (rand() - 0.5) * 4;
          ok = R.at(x, z) === 1 && !SX.pt(x, z) && !nearPed.near(x, z, 0.8, _nb).length;
          // lejos del bordillo (el autobús se arrima a la acera)
          for (let a = 0; ok && a < 6.28; a += 0.8) if (R.at(x + Math.cos(a) * 1.5, z + Math.sin(a) * 1.5) === 2) ok = false;
          if (ok) { probe.x = x; probe.z = z; if (collider.resolve(probe, 0.35)) ok = false; }
        }
        if (!ok || visible(x, z, 0.05) && Math.hypot(x - px, z - pz) < 60) continue;
        if (p.look !== p.baseLook) setLook(p, p.baseLook);
        p.active = true; p.x = x; p.z = z; p.state = 'busq'; p.busSt = st; p.busV = null; p.v = 0; p.route = null; p.goal = null; p.dog = null;
        p.fall = null; p.pitch = p.roll = p.lift = p.spin = 0; p.to = null; p.from = null;
        p.faceX = st.lane.pts[Math.min(st.lane.pts.length - 1, 1)].x; p.faceZ = st.lane.pts[Math.min(st.lane.pts.length - 1, 1)].z;
        const lp = st.lane.pts, ii = clamp(Math.round(st.s / 3), 0, lp.length - 1);
        p.h = Math.atan2(lp[ii].x - x, -(lp[ii].z - z));
        nearPed.add(p);
      }
    }
  }
  function unparkLogic(v, dt) {
    v.v = 0; v.blink = -1; v.limit = 'salir';
    if (v.modeT < 1.6) return;
    // mirar por el retrovisor: nadie acercándose por detrás (el autobús de línea tiene preferencia al salir de
    // la parada: solo espera si alguien está ya casi a su altura; los demás frenan y le dejan salir)
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), dMax = v.line ? 9 : Math.max(10, 32 - 2 * v.modeT);
    for (const o of solids) {
      if (!o.veh || o.ref === v || Math.abs(o.v) < 0.8) continue;
      const dx = o.x - v.x, dz = o.z - v.z, d = Math.hypot(dx, dz);
      if (d < dMax + v.halfL && dx * fx + dz * fz < 2 && Math.sin(o.h) * fx - Math.cos(o.h) * fz > 0.5) return;
    }
    if (v.line) v.busOut = simT + 6;
    v.mode = 'drive'; v.offT = 0; v.passS = v.s; v.modeT = 0;
  }


  // ---- contacto con el coche del jugador: separar sin meter a nadie en un muro; ceder si le empujan
  function contactPlayerCar(v, dt) {
    // choque físico de verdad con los coches sueltos (impulso, daños, deslizamiento): player.js
    if (player.collideNpc) { player.collideNpc(v); return; }
    const c = ps.car; if ((v.x - c.x) ** 2 + (v.z - c.z) ** 2 > (v.halfL + 2.4) ** 2) return;
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), cfx = Math.sin(c.heading), cfz = -Math.cos(c.heading);
    let m = 1e9, nx = 0, nz = 0;
    const dx = c.x - v.x, dz = c.z - v.z;
    for (let k = 0; k < 4; k++) {
      const ux = k === 0 ? fx : k === 1 ? -fz : k === 2 ? cfx : -cfz, uz = k === 0 ? fz : k === 1 ? fx : k === 2 ? cfz : cfx;
      const ra = v.halfL * Math.abs(fx * ux + fz * uz) + v.halfW * Math.abs(-fz * ux + fx * uz);
      const rb = 2.03 * Math.abs(cfx * ux + cfz * uz) + 0.9 * Math.abs(-cfz * ux + cfx * uz);
      const pr = dx * ux + dz * uz, o = ra + rb - Math.abs(pr);
      if (o < m) { m = o; const sg = pr >= 0 ? 1 : -1; nx = ux * sg; nz = uz * sg; }
    }
    if (m <= 0) return;
    const depth = Math.min(m, 1.0);
    const pvx = cfx * c.speed, pvz = cfz * c.speed;
    const closing = (fx * v.v - pvx) * nx + (fz * v.v - pvz) * nz;
    // reparto de la separación: la mitad cada uno si el del tráfico cabe; si no, todo el jugador
    const tx = v.x - nx * depth * 0.5, tz = v.z - nz * depth * 0.5;
    let kn = 0.5;
    const pa = pen(tx, tz, v.h, v.halfL, v.halfW, v, true);
    if ((pa > 0 && pa > pen(v.x, v.z, v.h, v.halfL, v.halfW, v, true)) || wallHits(tx, tz, v.h, v.halfL) > wallHits(v.x, v.z, v.h, v.halfL)) kn = 0;
    if (kn) { v.x = tx; v.z = tz; if (v.sol) { v.sol.x = v.x; v.sol.z = v.z; } }
    c.x += nx * depth * (1 - kn); c.z += nz * depth * (1 - kn);
    if (closing > 0.6) {
      const pn = pvx * nx + pvz * nz;
      if (pn < 0 && ps.mode === 'coche') c.speed *= 0.55;
      if (ps.mode === 'coche') c.hit = Math.max(c.hit || 0, closing);
      if (closing > 1.5) {
        v.v = 0; v.stun = Math.max(v.stun, 0.8);
        if (v.crashCD <= 0) { emit('crash', { x: (v.x + c.x) / 2, z: (v.z + c.z) / 2, speed: closing, strength: clamp(closing / 10, 0.3, 1), vehicle: v }); v.crashCD = 1.2; v.honkCD = 0; setTimeout(() => honk(v, true), 450); }
      }
    }
    // empujón suave de frente: el del tráfico cede y recula
    const push = -(pvx * nx + pvz * nz);
    if (push > 0.15 && nx * fx + nz * fz > 0.4 && v.mode !== 'rev' && v.mode !== 'parked') { v.backReq = simT + 1.5; v.revWhy = 'empujon'; }
  }
  function contactPlayerFoot(v) {
    if (ps.mode !== 'pie' || riding() || ps.rag) return;
    if (ctx.atropello && Math.abs(v.v) > 1.6) return;      // golpe de verdad: atropello.js
    const fx = Math.sin(v.h), fz = -Math.cos(v.h);
    const dx = ps.x - v.x, dz = ps.z - v.z, lo = dx * fx + dz * fz, la = dx * -fz + dz * fx;
    const hl = v.halfL + 0.35, hw = v.halfW + 0.35;
    if (Math.abs(lo) < hl && Math.abs(la) < hw) {
      if (hl - Math.abs(lo) < hw - Math.abs(la)) { const k = Math.sign(lo || 1) * hl - lo; ps.x += fx * k; ps.z += fz * k; }
      else { const k = Math.sign(la || 1) * hw - la; ps.x += -fz * k; ps.z += fx * k; }
    }
  }

  const trafficContact = {};
  function renderVehicle(v, dt) {
    const tp = v.tp, ms = vMeshes[v.mk || v.type];
    if (!v.active) return;
    const {y:gy,pitch,roll:bank} = vehicleContact(trafficContact,terrain.height,v.x,v.z,v.h,tp.axles);
    v.y += (gy - v.y) * Math.min(1, dt * 12); if (Math.abs(gy - v.y) > 0.5) v.y = gy;
    // v.roll es el balanceo del chasis, se resta al componer la matriz.
    const roll = tp.moto ? clamp(v.v * v.yawRate * 0.09, -0.4, 0.4) : -bank + clamp(v.v * v.yawRate, -6, 6) * 0.006;
    v.pitch += (pitch - v.pitch) * Math.min(1, dt * 10); v.roll += (roll - v.roll) * Math.min(1, dt * 6);
    _e.set(v.pitch, -v.h, -v.roll, 'YXZ'); _q.setFromEuler(_e);
    mR.compose(_p.set(v.x, v.y, v.z), _q, ONE);
    const night = ctx.ambience?.night ?? 0;
    const parked = v.mode === 'parked';
    const blinkOn = (simT * 1.45 + v.id * 0.17) % 1 < 0.5;
    const onL = blinkOn && (v.blink === -1 || v.blink === 2), onR = blinkOn && (v.blink === 1 || v.blink === 2);
    for (const m of ms) {
      m.setMatrixAt(v.slot, mR);
      if (m.material===VT.rimM) {
        const ids=m.geometry.attributes.vehicleId;
        if(ids.array[v.slot]!==v.id) { ids.array[v.slot]=v.id; ids.needsUpdate=true; }
      }
      if (m.material === VT.paint) m.setColorAt(v.slot, col.setHex(+v.color));
      else if (m.material === VT.carTail) m.setColorAt(v.slot, col.setHex(v.braking && !parked ? 0xffffff : parked ? 0x7d7777 : night > 0.3 ? 0xdfbbbb : 0xb7b0b0));
      else if (m.material === VT.tail) m.setColorAt(v.slot, col.setHex(v.braking && !parked ? 0xff2a18 : parked ? 0x3a0806 : night > 0.3 ? 0xa0140c : 0x6a0c0a));
      else if (m.material === VT.indL) m.setColorAt(v.slot, col.setHex(onL ? 0xffa81a : 0x3b2a0e));
      else if (m.material === VT.indR) m.setColorAt(v.slot, col.setHex(onR ? 0xffa81a : 0x3b2a0e));
    }
    if (tp.bus) renderBusExtra(v);
    v.spin -= v.v * dt;
    for (let w = 0; w < tp.wheels.length; w++) {
      const [lx, lz, front, wr = tp.wheelR, ww = tp.wheelW] = tp.wheels[w];
      child(mJ, mR, lx, wr, lz, 0, front ? -clamp(v.steer, -0.6, 0.6) : 0, 0);
      mJ.multiply(loc(0, 0, 0, v.spin / wr, 0, 0));
      mJ.scale(_s.set(ww, wr, wr));
      tires.setMatrixAt(v.wheel0 + w, mJ);
      mJ.scale(_s.set(1, 0.98, 0.98));
      if (wheelIds.array[v.wheel0+w]!==v.id) {
        wheelIds.array[v.wheel0+w]=v.id;
        wheelIdsChanged=true;
      }
      rims.setMatrixAt(v.wheel0 + w, mJ);
    }
  }

  // ------------------------------------------------------------ utilidades de composición de matrices
  const loc = (x, y, z, rx, ry, rz, order = 'XYZ') => { _e.set(rx, ry, rz, order); _q.setFromEuler(_e); return mL.compose(_p.set(x, y, z), _q, ONE); };
  const child = (out, parent, x, y, z, rx, ry, rz) => out.multiplyMatrices(parent, loc(x, y, z, rx, ry, rz));

  // pose por peatón: cada estado escribe la pose objetivo (p.anim.tgt) y una clave; al cambiar de clave
  // se funde desde la pose anterior (people.js/settle)
  function walkPose(p, speed, dt) {
    let v = 0;
    if (speed > 0) {          // zancada ligada a la velocidad real (medida), no a la deseada: sin patinar
      const mv = Math.hypot(p.x - p.lx, p.z - p.lz) / Math.max(dt, 1e-3);
      p.vs += (Math.min(mv, speed * 1.25 + 0.2) - p.vs) * Math.min(1, dt * 10); v = p.vs;
    } else p.vs *= 0.8;
    People.poseLoco(p.anim, p.anim.tgt, dt, v, p.look); p.akey = 'loco';
  }
  function sitPose(p, dt) {
    const v = p.look.cane ? 1 : p.i % 4 === 0 ? 2 : 0;
    People.poseSit(p.anim, p.anim.tgt, dt, p.look, v); p.akey = 'sit';
    talkOverlay(p, dt, true);
  }
  function talkOverlay(p, dt, sitting) {
    const a = p.anim; a.talkW += ((p.talk ? 1 : 0) - a.talkW) * Math.min(1, dt * 3);
    People.overlayTalk(a, a.tgt, dt, a.talkW, sitting);
  }
  function chatPose(p, dt) { walkPose(p, 0, dt); talkOverlay(p, dt, false); }
  function downPose(p, dt) { People.poseDown(p.anim, p.anim.tgt, dt, p.look, !!(p.fall && p.fall.air)); p.akey = 'down'; }
  const WALKISH = new Set(['walk', 'wait', 'idle', 'return', 'chat', 'angry', 'follow', 'talk2']);
  function renderPed(p, dt) {
    const L = p.look, a = p.anim;
    // nivel de detalle (src/lod.js): más allá de peopleFar no se dibuja; más allá de peopleShadow, la pose se
    // rehace a 10 Hz (entre medias se reutiliza la última)
    const LD = ctx.lod, ddx = p.x - camera.position.x, ddz = p.z - camera.position.z, d2 = ddx * ddx + ddz * ddz;
    if (LD) {
      if (d2 > LD.peopleFar * LD.peopleFar) { p.lodAcc = 0.1; return; }
      if (d2 > LD.peopleShadow * LD.peopleShadow && a.pose) {
        p.lodAcc = (p.lodAcc || 0) + dt;
        if (p.lodAcc < 0.1) {
          const prop0 = L.cane ? (p.state === 'sit' ? 3 : WALKISH.has(p.state) ? 1 : 0) : L.cart ? (WALKISH.has(p.state) ? 2 : 0) : 0;
          crowd.add(p.i, L, a.pose, p.x, p.y + p.lift, p.z, p.pitch, -p.h + p.spin, p.roll, d2, prop0, p.y);
          return;
        }
        dt = p.lodAcc; p.lodAcc = 0;
      }
    }
    a.lookY = p.headYaw;
    if (p.waveT > 0) p.waveT -= dt;
    a.waveW += ((p.waveT > 0 ? 1 : 0) - a.waveW) * Math.min(1, dt * 6);
    People.overlayWave(a, a.tgt, dt, a.waveW);
    const pose = People.settle(a, p.akey || 'loco', dt, p.akey === 'sit' || a.key === 'sit' ? 0.6 : 0.3);
    const dx = p.x - camera.position.x, dz = p.z - camera.position.z;
    const prop = L.cane ? (p.state === 'sit' ? 3 : WALKISH.has(p.state) ? 1 : 0) : L.cart ? (WALKISH.has(p.state) ? 2 : 0) : 0;
    crowd.add(p.i, L, pose, p.x, p.y + p.lift, p.z, p.pitch, -p.h + p.spin, p.roll, dx * dx + dz * dz, prop, p.y);
  }
  function hidePed() { /* las filas se rehacen cada fotograma: basta con no dibujarlo */ }

  // ------------------------------------------------------------ peatones: comportamiento
  const movers = [], movPool = []; let nMov = 0;            // vehículos en movimiento (incluye el del jugador)
  function addMov(x, z, h, v, halfL, halfW, ref, pl) {
    const o = movPool[nMov] || (movPool[nMov] = {}); nMov++;
    o.x = x; o.z = z; o.h = h; o.v = v; o.halfL = halfL; o.halfW = halfW; o.ref = ref; o.player = pl;
    movers.push(o);
  }
  function knock(p, vx, vz, speed) {
    const sp = Math.hypot(vx, vz) || 1;
    p.fall = { vx: vx * 0.55 + (rand() - 0.5), vz: vz * 0.55 + (rand() - 0.5), vy: clamp(2.2 + speed * 0.28, 2.5, 7.5), air: true, side: rand() < 0.5 ? 1 : -1, spinV: (rand() - 0.5) * 14, t: 0 };
    p.state = 'down'; p.timer = 0; p.h = Math.atan2(-vx / sp, vz / sp);     // de espaldas al golpe
    if (p.follower) { p.follower.lead = null; p.follower = null; }
    emit('pedHit', { x: p.x, z: p.z, speed, ped: p });
  }
  function resume(p) {
    p.pitch = p.roll = p.lift = 0; p.spin = 0; p.fall = null; p.partner = null;
    if (p.role === 'walk') {
      const n = nearestNode(p.x, p.z);
      if (!n) { p.active = false; hidePed(p); return; }
      // retomar la ruta si el nodo está en ella
      if (p.route) { const k = p.route.indexOf(n); if (k >= 0) p.ri = k; else p.route = null; }
      p.prev = null; p.from = null; p.to = n; p.cross = false; p.state = 'walk';
    } else p.state = 'return';
  }
  // claxon (del jugador o de un coche del tráfico): los que estorban delante se apartan; los demás miran
  function hornReact(x, z, h, range = 20, fromPlayer = false) {
    const fx = Math.sin(h), fz = -Math.cos(h);
    for (const p of nearPed.near(x, z, range, _hr)) {
      if (!p.active || p.rag || p.ext || p.state === 'sit' || p.state === 'down' || p.state === 'getup') continue;
      const dx = p.x - x, dz = p.z - z, lo = dx * fx + dz * fz, la = -dx * fz + dz * fx;
      p.headYawT = clamp(-wrap(Math.atan2(-dx, dz) - p.h), -1.15, 1.15); p.headT = Math.max(p.headT, 1.5);
      if (lo > -1 && lo < range && Math.abs(la) < 2.6 && (R.at(p.x, p.z) !== 1 || fromPlayer)) {
        const sg = Math.sign(la || (rand() - 0.5));
        p.fleeX = -fz * sg; p.fleeZ = fx * sg; p.state = 'flee'; p.timer = 0.7 + rand() * 0.4; p.v = Math.max(p.v, 2.2);
        p.angryAfter = fromPlayer && rand() < 0.3;
      }
    }
  }
  const _hr = [];
  addEventListener('keydown', e => {
    if (e.code !== 'KeyH' || e.repeat || ps.mode !== 'coche') return;
    const c = ps.car; hornReact(c.x, c.z, c.heading, 22, true);
  });
  let sirenNear = null;
  function updatePed(p, dt) {
    const L = p.look;
    // en manos de otro sistema (atropello.js: muñeco o curioso; testigos.js): solo se le pega al suelo
    if (p.rag || p.ext) { p.y = terrain.height(p.x, p.z); p.lx = p.x; p.lz = p.z; p.v = p.v || 0; return; }
    p.headT -= dt;
    if (p.headT < 0) { p.headT = 2 + rand() * 5; p.headYawT = rand() < 0.5 ? 0 : (rand() - 0.5) * 1.4; }
    // el jugador pasa cerca: se le mira (y a veces se le saluda)
    if (ps.mode === 'pie' && p.state !== 'down' && p.state !== 'getup' && p.state !== 'flee') {
      const dx = ps.x - p.x, dz = ps.z - p.z, d2 = dx * dx + dz * dz;
      if (d2 < 49 && d2 > 0.04) {
        const rel = wrap(Math.atan2(dx, -dz) - p.h);
        if (Math.abs(rel) < 1.9) { p.headYawT = -clamp(rel, -1.15, 1.15); p.headT = Math.max(p.headT, 0.6); }
        if (d2 < 16 && simT > p.greetT && Math.abs(rel) < 1.0) {
          p.greetT = simT + 40 + rand() * 40;
          if (rand() < (p.look.elder || p.state === 'chat' || p.state === 'sit' ? 0.5 : 0.25)) p.waveT = 1.6 + rand();
        }
      }
    }
    // la sirena: se la mira
    if (sirenNear && p.state !== 'down' && p.state !== 'sit') {
      const dx = sirenNear.x - p.x, dz = sirenNear.z - p.z;
      if (dx * dx + dz * dz < 50 * 50) { p.headYawT = -clamp(wrap(Math.atan2(dx, -dz) - p.h), -1.15, 1.15); p.headT = Math.max(p.headT, 0.5); }
    }
    p.headYaw += ((p.headYawT || 0) - p.headYaw) * Math.min(1, dt * 3);
    // por si algo lo ha metido en un edificio: devolverlo a la acera más cercana
    const c0 = R.at(p.x, p.z);
    p.inWall = c0 === 3 || c0 === 4 ? (p.inWall || 0) + dt : 0;
    if (p.inWall > 0.5 && p.state !== 'sit' && p.state !== 'chat') {
      const n = nearestNode(p.x, p.z, false);
      if (n) { p.x = n.x; p.z = n.z; p.inWall = 0; if (p.role === 'walk' && p.state !== 'down') { p.prev = null; p.from = n; chooseNext(p, n); p.state = p.cross ? 'wait' : 'walk'; } }
    }

    // --- atropellos (solo el jugador) / sustos
    if (p.state !== 'down' && p.state !== 'getup') {
      for (const m of movers) {
        const dx = p.x - m.x, dz = p.z - m.z; if (dx * dx + dz * dz > 900) continue;
        const fx = Math.sin(m.h), fz = -Math.cos(m.h), lo = dx * fx + dz * fz, la = dx * -fz + dz * fx;
        const sv = m.v;
        if (Math.abs(lo) < m.halfL + 0.25 && Math.abs(la) < m.halfW + 0.25) {
          if (Math.abs(sv) > 2.6 && m.player) {
            if (ctx.atropello) break;            // el golpe lo resuelve atropello.js (muñeco articulado, lesiones)
            knock(p, fx * sv, fz * sv, Math.abs(sv));
            ps.car.speed *= 0.94;
            break;
          }
          // empujón suave fuera de la carrocería
          const ex = m.halfW + 0.3 - Math.abs(la);
          step(p, p.x - fz * Math.sign(la || 1) * ex, p.z + fx * Math.sign(la || 1) * ex);
          continue;
        }
        // un coche viene hacia mí (o el jugador va por la acera): apartarse corriendo
        const ahead = sv >= 0 ? lo : -lo;
        const onWalk = m.player && R.at(m.x, m.z) === 1;
        const thr = onWalk ? 0.8 : 4.5;
        if (Math.abs(sv) > thr && ahead > 0 && ahead < Math.abs(sv) * 1.7 + 4 + m.halfL && Math.abs(la) < m.halfW + (onWalk ? 2.4 : 1.6) && p.state !== 'flee' && (m.player || (p.role === 'walk' && R.at(p.x, p.z) === 2))) {
          const sg = Math.sign(la || (rand() - 0.5));
          p.fleeX = -fz * sg; p.fleeZ = fx * sg; p.state = 'flee'; p.timer = 1.2 + rand() * 0.6; p.v = Math.max(p.v, 2.5);
          p.angryAfter = m.player && (onWalk ? rand() < 0.45 : rand() < 0.2);
          if (m.player && rand() < 0.5) emit('panic', { x: p.x, z: p.z });
        }
      }
      // el jugador a pie empuja
      if (ps.mode === 'pie' && !riding() && !ps.rag && !player.onBump) {
        const dx = p.x - ps.x, dz = p.z - ps.z, d = Math.hypot(dx, dz);
        if (d < 0.65 && d > 1e-3) step(p, p.x + dx / d * (0.65 - d), p.z + dz / d * (0.65 - d));
      }
    }

    let speed = 0;
    switch (p.state) {
      case 'walk': case 'wait': case 'idle': {
        if (!p.to) { resume(p); break; }
        if (p.state === 'idle') {
          p.timer -= dt;
          if (p.atGoal && p.goal) { p.h += wrap(Math.atan2(p.goal.x - p.x, -(p.goal.z - p.z)) - p.h) * Math.min(1, dt * 3); }
          if (p.timer < 0) {
            if (p.atGoal) {
              p.atGoal = false;
              // entra en la tienda / el colegio / el bar (si nadie mira) o sigue con otro recado
              if (p.goalCat && p.goalCat !== 'leisure' && !visible(p.x, p.z, 0.2)) {
                const f = p.follower; if (f) { f.lead = null; p.follower = null; f.state = 'walk'; resume(f); assignGoal(f, f.to); }
                p.active = false; p.goalCat = ''; if (p.dog) { p.dog.owner = null; p.dog = null; } break;
              }
              assignGoal(p, p.to); chooseNext(p, p.to);
              if (p.follower) { p.follower.state = 'follow'; }
            }
            if (p.state === 'idle') p.state = 'walk';
          }
          walkPose(p, 0, dt); break;
        }
        if (p.state === 'wait') {
          // en el bordillo: mirar a ambos lados y esperar hueco (o a que el coche pare en el paso marcado)
          const mx = (p.from.x + p.to.x) / 2, mz = (p.from.z + p.to.z) / 2;
          let safe = !(sirenNear && Math.hypot(sirenNear.x - mx, sirenNear.z - mz) < 60);
          if (safe) for (const m of movers) {
            if (Math.abs(m.v) < 0.8) continue;
            if (m.ref?.yieldC && Math.hypot(m.ref.yieldC.x - mx, m.ref.yieldC.z - mz) < 7) continue;
            const dx = mx - m.x, dz = mz - m.z, d = Math.hypot(dx, dz);
            if (d < 8 + Math.abs(m.v) * 3.2 && (dx * Math.sin(m.h) - dz * Math.cos(m.h)) * Math.sign(m.v || 1) > -3) { safe = false; break; }
          }
          p.wait += dt;
          p.headYawT = Math.sin(p.wait * 1.7) * 0.9;
          const dxn = p.from.x - p.x, dzn = p.from.z - p.z;
          if (R.at(p.x, p.z) === 2) { p.state = 'walk'; p.headYawT = 0; break; }      // nunca plantado en la calzada
          if (Math.hypot(dxn, dzn) > 0.6) { speed = L.speed; moveToward(p, p.from.x, p.from.z, speed, dt); walkPose(p, speed, dt); break; }
          if (safe && p.wait > 0.8 + (p.i % 3) * 0.3) { p.state = 'walk'; p.headYawT = 0; p.hurry = 1.25; }
          else if (p.wait > (p.marked ? 20 : 12)) { const k = p.from.an.findIndex((n, j) => !(p.from.af[j] & 1) && n.ok), o = k >= 0 ? { n: p.from.an[k] } : null; if (o) { p.to = o.n; p.cross = false; p.route = null; p.state = 'walk'; } }
          p.h += wrap(Math.atan2(p.to.x - p.x, -(p.to.z - p.z)) - p.h) * Math.min(1, dt * 4);
          walkPose(p, 0, dt); break;
        }
        // caminar hacia el nodo con desplazamiento lateral propio (circular por la derecha)
        const dx = p.to.x - p.x, dz = p.to.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.9) {
          const at = p.to; p.hurry = 1;
          if (p.route && p.route[p.route.length - 1] === at) {
            // llegado al destino: un rato en la puerta (o junto al banco, la fuente, el columpio…)
            p.route = null; p.state = 'idle'; p.timer = 4 + rand() * 10; p.atGoal = true; p.from = at;
            if (p.follower) p.follower.state = 'follow';
            break;
          }
          if (!p.cross && !p.route && rand() < 0.04) { p.state = 'idle'; p.timer = 1.5 + rand() * 4; }
          chooseNext(p, at); if (!p.to) { resume(p); break; }
          p.stuckT = 0; p.lastD = 1e9; break;
        }
        // progreso (atascos)
        p.stuckT += dt;
        if (p.stuckT > 2.5) {
          if (d > p.lastD - 0.5) {
            p.stuckN = (p.stuckN || 0) + 1;
            if (p.stuckN >= 3) {
              // atascado de verdad (coche aparcado, esquina rara): reaparece en el nodo si nadie mira, si no se da la vuelta
              p.stuckN = 0;
              if (!visible(p.x, p.z, 0.2)) { p.x = p.to.x; p.z = p.to.z; }
              else { const b = p.from && p.from !== p.to ? p.from : nearestNode(p.x, p.z, true); if (b) { p.to = b; p.cross = false; p.route = null; } }
              break;
            }
            const b = p.from && p.from !== p.to ? p.from : nearestNode(p.x, p.z, true);
            if (b && !p.cross) { p.to = b; p.route = null; }
          } else p.stuckN = 0;
          p.stuckT = 0; p.lastD = d;
        }
        // charlar con un conocido al cruzarse (en la acera, sin prisa)
        if ((frame + p.i) % 12 === 0 && simT > p.metT && !p.cross && !p.lead && !p.follower && R.at(p.x, p.z) === 1) {
          for (const o of nearPed.near(p.x, p.z, 1.9, _nb)) {
            if (o === p || o.role !== 'walk' || o.state !== 'walk' || o.cross || o.lead || o.follower || simT < o.metT) continue;
            if (rand() < 0.16) {
              const tt = 5 + rand() * 10;
              for (const [a, b] of [[p, o], [o, p]]) { a.state = 'talk2'; a.partner = b; a.timer = tt; a.metT = simT + 70; a.talkT = rand(); }
            } else { p.metT = simT + 25; o.metT = simT + 25; }
            break;
          }
        }
        const ux = dx / d, uz = dz / d, off = d > 2 && !p.cross ? p.lane : 0;
        const tx = p.to.x + uz * off, tz = p.to.z - ux * off;
        speed = L.speed * (p.cross ? 1.3 * p.hurry * (sirenNear ? 1.3 : 1) : 1);
        moveToward(p, tx, tz, speed, dt);
        walkPose(p, speed, dt);
        break;
      }
      case 'follow': {
        // acompañante (un adulto con su niño): a su lado, a su paso
        const q = p.lead;
        if (!q || !q.active || q.state === 'down' || Math.hypot(q.x - p.x, q.z - p.z) > 18) { p.lead = null; if (q) q.follower = null; resume(p); break; }
        if (q.cross && q.state === 'wait') { /* espera con él en el bordillo */ }
        const qx = Math.sin(q.h), qz = -Math.cos(q.h);
        const tx = q.x - qz * 0.75 - qx * 0.3, tz = q.z + qx * 0.75 - qz * 0.3;
        const d = Math.hypot(tx - p.x, tz - p.z);
        speed = d < 0.25 ? 0 : clamp(q.v * 1.05 + d * 0.8, 0, 2.6);
        if (speed > 0) moveToward(p, tx, tz, speed, dt); else p.h += wrap(q.h - p.h) * Math.min(1, dt * 3);
        p.cross = R.at(p.x, p.z) === 2;
        walkPose(p, speed, dt);
        break;
      }
      case 'talk2': {
        const o = p.partner;
        p.timer -= dt;
        if (!o || !o.active || o.state !== 'talk2' || p.timer < 0) { p.state = 'walk'; p.partner = null; break; }
        p.h += wrap(Math.atan2(o.x - p.x, -(o.z - p.z)) - p.h) * Math.min(1, dt * 4);
        const d = Math.hypot(o.x - p.x, o.z - p.z);
        if (d < 0.95) step(p, p.x - (o.x - p.x) / (d || 1) * dt * 0.4, p.z - (o.z - p.z) / (d || 1) * dt * 0.4);
        p.talkT -= dt; if (p.talkT < 0) { p.talk = p.talk ? 0 : rand() < 0.6 ? 1 : 0; p.talkT = 1.2 + rand() * 3; }
        chatPose(p, dt); break;
      }
      case 'flee': {
        p.timer -= dt; speed = 5.0;
        const nx = p.x + p.fleeX * speed * dt, nz = p.z + p.fleeZ * speed * dt;
        step(p, nx, nz);
        p.h += wrap(Math.atan2(p.fleeX, -p.fleeZ) - p.h) * Math.min(1, dt * 10);
        walkPose(p, speed, dt);
        if (p.timer < 0) { if (p.angryAfter) { p.angryAfter = false; p.state = 'angry'; p.timer = 1.4; } else resume(p); }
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
        p.t += dt; downPose(p, dt);
        break;
      }
      case 'getup': {
        p.timer += dt; const t = clamp(p.timer / 1.3, 0, 1), e = t * t * (3 - 2 * t);
        p.pitch = (1 - e) * Math.PI / 2; p.lift = 0.13 * (1 - e);
        People.poseGetup(p.anim, p.anim.tgt, dt, p.look, e); p.akey = 'getup';
        if (t >= 1) { p.state = 'angry'; p.timer = 1.6; }
        break;
      }
      case 'angry': {
        // se queja agitando el puño hacia el jugador
        p.timer -= dt;
        const tx = ps.mode === 'coche' ? ps.car.x : ps.x, tz = ps.mode === 'coche' ? ps.car.z : ps.z;
        p.h += wrap(Math.atan2(tx - p.x, -(tz - p.z)) - p.h) * Math.min(1, dt * 6);
        walkPose(p, 0, dt); People.overlayFist(p.anim, p.anim.tgt, dt, 1);
        if (p.timer < 0) resume(p);
        break;
      }
      case 'return': {
        const dx = p.home.x - p.x, dz = p.home.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.25) { p.x = p.home.x; p.z = p.home.z; p.state = p.role; break; }
        speed = Math.min(p.look.speed, d * 2 + 0.3);
        moveToward(p, p.home.x, p.home.z, speed, dt); walkPose(p, speed, dt);
        p.stuckT += dt; if (p.stuckT > 20 && !visible(p.home.x, p.home.z, 0.2) && !visible(p.x, p.z, 0.2)) { p.x = p.home.x; p.z = p.home.z; p.stuckT = 0; }
        break;
      }
      case 'busq': {
        // esperando el autobús en la parada: de pie, mirando de vez en cuando hacia donde viene
        if (!p.busSt) { resume(p); break; }
        p.wait = (p.wait || 0) + dt;
        if (p.busSt.lastBus && simT - p.busSt.lastBus > 40 && p.busSt.prepFor?.mode !== 'bus' && !p.busSt.prepFor?.active) { p.busSt = null; resume(p); break; }
        p.headYawT = Math.sin(p.wait * 0.4 + p.i) * 0.8;
        walkPose(p, 0, dt); break;
      }
      case 'board': {
        // subir al autobús por la puerta delantera
        const v = p.busV;
        if (!v || !v.active || v.mode !== 'bus') { p.busSt = null; p.busV = null; resume(p); break; }
        if (v.bus.doors < 0.5) { walkPose(p, 0, dt); break; }
        const d = doorPt(v, true, 0.5), dd = Math.hypot(d.x - p.x, d.z - p.z);
        if (dd < 0.45) { p.active = false; p.busSt = null; p.busV = null; v.bus.on++; break; }
        speed = Math.min(L.speed, dd * 2 + 0.4);
        moveToward(p, d.x, d.z, speed, dt); walkPose(p, speed, dt);
        p.timer += dt; if (p.timer > 25) { p.active = false; p.busSt = null; }
        break;
      }
      case 'sit': {
        p.h = p.home.h; p.x = p.home.x; p.z = p.home.z;
        sitPose(p, dt); break;
      }
      case 'chat': {
        p.h += wrap(p.home.h - p.h) * Math.min(1, dt * 3);
        p.talkT -= dt; if (p.talkT < 0) { p.talk = rand() < 0.4 ? 1 : 0; p.talkT = 1.5 + rand() * 3.5; }
        chatPose(p, dt); break;
      }
    }
    p.v = speed;
    p.y = terrain.height(p.x, p.z);
    p.lx = p.x; p.lz = p.z;
  }
  function step(p, nx, nz) {
    // nadie se mete andando contra un coche (parado o en marcha): se queda a su lado
    for (const m of movers) {
      const dx = nx - m.x, dz = nz - m.z; if (dx * dx + dz * dz > (m.halfL + 1.5) ** 2) continue;
      const fx = Math.sin(m.h), fz = -Math.cos(m.h), dn = boxDist(nx, nz, m.x, m.z, fx, fz, m.halfL, m.halfW);
      if (dn < 0.32 && dn < boxDist(p.x, p.z, m.x, m.z, fx, fz, m.halfL, m.halfW)) {
        // rodearlo: deslizar a lo largo de la carrocería (se quita la parte del paso que va hacia ella)
        const ox = p.x - m.x, oz = p.z - m.z, lo = ox * fx + oz * fz, la = -ox * fz + oz * fx;
        const lat = Math.abs(la) - m.halfW > Math.abs(lo) - m.halfL;
        const nX = lat ? -fz * Math.sign(la || 1) : fx * Math.sign(lo || 1), nZ = lat ? fx * Math.sign(la || 1) : fz * Math.sign(lo || 1);
        const mx = nx - p.x, mz = nz - p.z, into = mx * nX + mz * nZ;
        if (into >= 0) return;
        let sx = mx - nX * into, sz = mz - nZ * into; const sl = Math.hypot(sx, sz), ml = Math.hypot(mx, mz);
        if (sl < 1e-4) { sx = lat ? fx : -fz; sz = lat ? fz : fx; } else { sx *= ml / sl; sz *= ml / sl; }
        nx = p.x + sx; nz = p.z + sz;
        if (boxDist(nx, nz, m.x, m.z, fx, fz, m.halfL, m.halfW) < 0.3) return;
      }
    }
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
    const dx = tx - p.x, dz = tz - p.z;
    const want = Math.atan2(dx, -dz);
    p.h += wrap(want - p.h) * Math.min(1, dt * 6);
    // avanzar en la dirección del cuerpo (giro rápido) + separación con vecinos
    let vx = Math.sin(p.h) * speed, vz = -Math.cos(p.h) * speed;
    for (const o of nearPed.near(p.x, p.z, 0.9, _nb)) {
      if (o === p || !o.active || o === p.lead || o === p.follower) continue;
      const ex = p.x - o.x, ez = p.z - o.z, e = Math.hypot(ex, ez) || 0.01;
      const k = (0.9 - e) / 0.9 * 1.6;
      vx += ex / e * k; vz += ez / e * k;
      // si viene de frente, apartarse a la derecha
      if (o.v > 0.3 && Math.cos(o.h - p.h) < -0.5) { vx += -Math.cos(p.h) * 0.6; vz += -Math.sin(p.h) * 0.6; }
    }
    step(p, p.x + vx * dt, p.z + vz * dt);
  }
  // perros: trotan delante del dueño, a un lado, olisqueando; correa hasta la mano
  function updateDogs(dt) {
    let i = 0;
    for (const d of dogs) {
      const p = d.owner;
      if (!p || !p.active || p.dog !== d || p.state === 'down') { if (p && p.dog === d && !p.active) p.dog = null; d.owner = null; dogMesh.setMatrixAt(d.i, ZERO); leashMesh.setMatrixAt(d.i, ZERO); continue; }
      const fx = Math.sin(p.h), fz = -Math.cos(p.h);
      d.sniff -= dt; if (d.sniff < -4 - rand() * 4) d.sniff = 1 + rand() * 2;
      const lead = p.v > 0.2 ? (d.sniff > 0 ? -0.2 : 1.1) : 0.6;
      const tx = p.x + fx * lead - fz * 0.55 * d.side, tz = p.z + fz * lead + fx * 0.55 * d.side;
      const dx = tx - d.x, dz = tz - d.z, dd = Math.hypot(dx, dz);
      const sp = dd > 0.08 ? Math.min(dd * 3, 3.2) : 0;
      if (dd > 3) { d.x = tx; d.z = tz; }
      else if (sp) { d.h += wrap(Math.atan2(dx, -dz) - d.h) * Math.min(1, dt * 6); d.x += dx / dd * sp * dt; d.z += dz / dd * sp * dt; }
      d.t += dt * (2 + sp * 4);
      const y = terrain.height(d.x, d.z) + (sp > 0.2 ? Math.abs(Math.sin(d.t)) * 0.04 : 0);
      _e.set(d.sniff > 0 ? 0.15 : Math.sin(d.t) * 0.04, -d.h, 0, 'YXZ'); _q.setFromEuler(_e);
      mR.compose(_p.set(d.x, y, d.z), _q, ONE); dogMesh.setMatrixAt(d.i, mR);
      // correa: de la mano del dueño al collar
      const hx = p.x - fz * 0.25 * d.side + fx * 0.15, hz = p.z + fx * 0.25 * d.side + fz * 0.15, hy = p.y + 0.85 * (p.look.g || 1);
      const cx = d.x - Math.sin(d.h) * 0.28, cz = d.z + Math.cos(d.h) * 0.28, cy = y + 0.45;
      const lx = cx - hx, ly = cy - hy, lz = cz - hz, len = Math.hypot(lx, ly, lz) || 0.01;
      _p.set(hx, hy, hz); _s.set(0.012, 0.012, len);
      mL.lookAt(_p, new THREE.Vector3(cx, cy, cz), camera.up); _q.setFromRotationMatrix(mL);
      mJ.compose(_p, _q, _s); leashMesh.setMatrixAt(d.i, mJ);
      i++;
    }
    dogMesh.instanceMatrix.needsUpdate = true; leashMesh.instanceMatrix.needsUpdate = true;
    return i;
  }

  // ------------------------------------------------------------ bucle
  const stats = { prof: { obs: 0, peds: 0, veh: 0, draw: 0 }, ms: 0, msMax: 0, peds: 0, vehicles: 0, init: 0, nodes: PG.good.length, lanes: RG.lanes.length, dogs: 0, signs: nSign, busStops: busStops.length, walkTarget: 0, bldFix: 0, rasterMB: R.mb, cycles: 0, cycL: 0, cycP: 0, cycX: 0, unstick: 0, respawn: 0 };
  let frame = 0, msAcc = 0, msN = 0, walkTarget = 40, densT = 0, walkDens = 0.3, narrowF = 0;
  // longitud de calle (carriles) y de calle estrecha de doble sentido por celdas de 50 m
  const NFC = 50, nfG = new Map();
  for (const l of RG.lanes) {
    const nar = !!(l.cl && l.cl[0].strict) || l.wAvg < 4.9;
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const p = l.pts[i], k = Math.floor(p.x / NFC) * 100003 + Math.floor(p.z / NFC), d = l.pts[i + 1].s - p.s;
      let c = nfG.get(k); if (!c) nfG.set(k, c = [0, 0]); c[0] += d; if (nar) c[1] += d;
    }
  }
  function narrowFrac(x, z) {
    let t = 0, n = 0; const r = 220;
    for (let i = Math.floor((x - r) / NFC); i <= Math.floor((x + r) / NFC); i++) for (let j = Math.floor((z - r) / NFC); j <= Math.floor((z + r) / NFC); j++) {
      const c = nfG.get(i * 100003 + j); if (!c) continue;
      const w = Math.hypot((i + 0.5) * NFC - x, (j + 0.5) * NFC - z) < r ? 1 : 0; t += c[0] * w; n += c[1] * w;
    }
    return t > 0 ? n / t : 0;
  }
  const walkers = peds.filter(p => p.role === 'walk');
  // ------------------------------------------------------------ bloqueos mutuos (grafo de esperas)
  // Cada vehículo parado apunta a quién espera (v.wf; v.wk: 'L' = por una regla —reserva, turno, ceda, pasillo,
  // salida— o 'P' = por algo físico delante). Cada 0,25 s se buscan ciclos (A espera a B … espera a A) y se
  // rompen de forma determinista: si alguno espera por una regla, pasa él (prioridad: autobús, el que está en
  // la vía principal, el de menor número); si todo es físico, recula el que tenga sitio detrás (y luego cambia
  // de camino); si hay una patrulla en el ciclo, cede ella.
  let cycGen = 0, cycT = 0;
  const isStill = u => (u.npcV ? u.stall > 1.2 && Math.abs(u.v) < 0.3 : Math.abs(u.v) < 0.3);
  function breakCycles() {
    cycGen++;
    const C = [];
    for (const v of TV) {
      if (!v.active || v.cyc === cycGen || !(v.stall > 2.5)) continue;
      C.length = 0; let u = v;
      while (u && u.cyc !== cycGen) {
        u.cyc = cycGen; C.push(u);
        const w = u.wf; if (!w || !w.active || !isStill(w)) { u = null; break; }
        u = w;
      }
      if (!u) continue;
      const i0 = C.indexOf(u); if (i0 < 0) continue;
      resolveCycle(C.slice(i0));
    }
  }
  const cycLog = [];
  function resolveCycle(C) {
    stats.cycles++;
    if (ctx.query?.get('cyclog') && cycLog.length < 400) cycLog.push([+simT.toFixed(1), ...C.map(u => u.npcV ? [u.id, u.type, u.mode, u.wk, u.limit, u.jwhy, inRing(u) ? 'R' : '', behindOf(u) ? 'B' : '', +u.x.toFixed(0), +u.z.toFixed(0), +u.stall.toFixed(0), u.vetoBy === 'muro' ? 'muro' : u.vetoBy?.kind || ''] : ['pat' + u.id, u.mode, u.lim, +u.x.toFixed(0), +u.z.toFixed(0)])]);
    const pat = C.find(u => !u.npcV);
    if (pat) { if (!(pat.yieldReq > 0)) pat.yieldReq = 7; for (const u of C) if (u.npcV && u.wf === pat) { u.ovrT = simT + 3; if (u.mode === 'hold') { u.mode = 'drive'; u.holdFor = null; } } return; }
    const logic = C.filter(u => u.wk === 'L' && u.mode !== 'rev');
    if (logic.length) {
      logic.sort((a, b) => (b.line ? 1 : 0) - (a.line ? 1 : 0) || (inRing(b) ? 1 : 0) - (inRing(a) ? 1 : 0) || (laneAt(b)?.rank || 0) - (laneAt(a)?.rank || 0) || a.id - b.id);
      const u = logic[0]; u.ovrT = simT + 4; stats.cycL++;
      // si espera por una calle estrecha (eso no se lo salta) y además estorba físicamente a otro del ciclo: recula
      if (u.jwhy === 'estrecha' && C.some(o => o !== u && o.wf === u && o.wk === 'P') && !behindOf(u) && !inRing(u)) { startReverse(u, u.s - 5 - (u.tp.bus ? 4 : 0), 'frente'); return; }
      if (u.mode === 'hold') { u.mode = 'drive'; u.holdFor = null; u.offT = 0; u.passS = u.s; }
      return;
    }
    // todo físico: recula el que pueda (fuera de la glorieta, con sitio detrás); el autobús, solo si no hay otro
    const cand = C.filter(u => u.mode !== 'rev' && !inRing(u) && !u.line);      // (el autobús de línea no recula)
    for (const u of cand) u._bh = behindOf(u) ? 1 : 0;
    cand.sort((a, b) => a._bh - b._bh || (a.line ? 1 : 0) - (b.line ? 1 : 0) || a.id - b.id);
    for (const u of cand) {
      if (startReverse(u, u.s - 6 - u.halfL, u.line ? 'veto' : 'cortada')) { u.holdFor = null; stats.cycP++; return; }
    }
    // solo autobuses (o nadie más puede): recula el autobús que tenga sitio detrás
    for (const u of C) if (u.line && u.mode !== 'rev' && !inRing(u) && !behindOf(u) && startReverse(u, u.s - 8, 'frente')) { stats.cycP++; return; }
    stats.cycX++;
  }
  // parado mucho rato sin que se mueva lo que tiene delante: maniobra creíble (otro camino en el próximo cruce,
  // recular unos metros y cambiar de calle, o pasar si solo le detiene una regla)
  function unstick(v) {
    if (v.mode !== 'drive' && v.mode !== 'hold') return;
    v.unstickT = simT + 12; stats.unstick++;
    for (const j of v.J) { const d = j.s0 - v.s; if (d < v.halfL * 0.3) continue; if (d > 50) break; if (rerouteAt(v, j)) { v.mode = 'drive'; v.holdFor = null; return; } break; }
    if ((v.wk === 'L' || v.mode === 'hold') && !(v.ovrN > 1 && simT - v.ovrLast < 40)) {
      v.ovrN = simT - (v.ovrLast || -1e9) < 40 ? (v.ovrN || 0) + 1 : 1; v.ovrLast = simT;
      v.ovrT = simT + 4; if (v.mode === 'hold') { v.mode = 'drive'; v.holdFor = null; v.offT = 0; v.passS = v.s; } return;
    }
    // (bloqueado físicamente —por un coche, un muro, alguien a pie— o pasar no ha servido): recular unos metros
    const w = v.wf;
    if (!v.line && (!w || !(w.npcV && w.stall < 1))) { if (!inRing(v) && startReverse(v, v.s - 6 - v.halfL, 'cortada')) return; }
    if (w && !w.npcV && !(w.yieldReq > 0)) w.yieldReq = 7;
  }

  function update(dt) {
    const tA = performance.now();
    dt = Math.min(dt, 0.05); frame++; simT += dt; lastDt = dt;
    const night = ctx.ambience?.night ?? 0, fewer = night > 0.6;
    const px = ps.mode === 'coche' ? ps.car.x : ps.x, pz = ps.mode === 'coche' ? ps.car.z : ps.z;
    const c = ps.car;
    playerStillT = Math.abs(c.speed) < 0.3 ? playerStillT + dt : 0;
    // --- espacio compartido: sólidos (tráfico, patrullas, jugador, peatones en la calzada) y vehículos en movimiento
    solids.length = 0; nSol = 0; movers.length = 0; nMov = 0; sirens.length = 0;
    addSol(c.x, c.z, c.heading, c.speed, 2.03, 0.9, 'jugador', null, playerStillT > 1.5, false, 0, false);
    if (ps.mode === 'coche') addMov(c.x, c.z, c.heading, c.speed, 2.05, 0.9, null, true);
    else if (!riding()) addSol(ps.x, ps.z, ps.heading, ps.speed || 0, 0.4, 0.4, 'jugador', null, (ps.speed || 0) < 0.3, false, 0.4, false).onWalk = R.at(ps.x, ps.z) !== 2;
    for (const v of TV) if (v.active) {
      v.sol = addSol(v.x, v.z, v.h, v.v, v.halfL, v.halfW, 'veh', v, false, true, 0, false);
      addMov(v.x, v.z, v.h, v.v, v.halfL, v.halfW, v, false);
    }
    // las patrullas de la Policía Local son tráfico como cualquier otro: se les guarda distancia,
    // y con la sirena puesta los demás coches se echan a la derecha y casi se paran para dejar paso
    const pats = ctx.policia?.patrullas; sirenNear = null; let sd = 1e9;
    if (pats) for (const q of pats) if (q.active) {
      if (q.drv?.active) continue;                 // de ronda: la conduce este motor (ya está en la lista)
      addSol(q.x, q.z, q.h, q.v, 2.05, 0.9, 'patrulla', q, q.mode === 'multa' || Math.abs(q.v) < 0.2, false, 0, false);
      addMov(q.x, q.z, q.h, q.v, 2.2, 0.95, null, false);
      if (q.siren) { sirens.push(q); const d = (q.x - px) ** 2 + (q.z - pz) ** 2; if (d < sd) { sd = d; sirenNear = q; } }
    }
    // control de carretera de la policía (policia.js: controles): coches parados en la calzada
    for (const q of ctx.policia?.controles || []) if (q.active !== false && (q.x - px) ** 2 + (q.z - pz) ** 2 < 260 * 260)
      addSol(q.x, q.z, q.h, 0, q.halfL || 2.05, q.halfW || 0.9, 'patrulla', q, true, false, 0, false);
    for (const p of peds) if (p.active && p.state !== 'sit' && (p.x - px) ** 2 + (p.z - pz) ** 2 < 220 * 220 && (p.cross || p.rag || p.state === 'down' || p.state === 'getup' || R.at(p.x, p.z) !== 1))
      addSol(p.x, p.z, p.h, p.v, p.rag || p.state === 'down' ? 0.9 : 0.3, p.rag || p.state === 'down' ? 0.9 : 0.3, 'peaton', p, !!p.rag || p.state === 'down' || p.state === 'getup' || p.state === 'angry' || p.v < 0.2, false, 0, true);
    // coches sueltos (robados, abandonados, aparcados tras un golpe: player.cars) y ambulancias: obstáculos
    for (const o of player.cars || []) if (o !== c && (o.x - px) ** 2 + (o.z - pz) ** 2 < 260 * 260)
      addSol(o.x, o.z, o.heading, o.speed, 2.03, 0.9, 'suelto', o, Math.abs(o.speed) < 0.3, false, 0, false);
    for (const a of ctx.ambulancia?.vehiculos || []) if (a.active) {
      addSol(a.x, a.z, a.h, a.v, a.halfL, a.halfW, 'patrulla', a, Math.abs(a.v) < 0.2, false, 0, false);
      addMov(a.x, a.z, a.h, a.v, a.halfL, a.halfW, null, false);
      if (a.siren) sirens.push(a);
    }

    const tB = performance.now();
    routeBudget = 2;
    // --- peatones
    nearPed.clear(); for (const p of peds) if (p.active) nearPed.add(p);
    if (frame % 60 === 1 || frame < 4) scanBenches();
    // densidad según la zona (casco > urbanización > afueras) y la hora (siesta, madrugada)
    densT -= dt;
    if (densT <= 0) {
      densT = 1;
      const h = hourNow(), dz = density(px, pz) * 0.6 + density(px + 60, pz) * 0.1 + density(px - 60, pz) * 0.1 + density(px, pz + 60) * 0.1 + density(px, pz - 60) * 0.1;
      walkDens = dz;
      narrowF = narrowFrac(px, pz); stats.narrowF = +narrowF.toFixed(2);
      const hf = h < 7 ? 0.35 : h < 8 ? 0.7 : h >= 14.5 && h < 17 ? 0.6 : 1;
      walkTarget = Math.round(walkers.length * clamp(0.22 + dz * 1.7, 0.22, 1) * hf);
      stats.walkTarget = walkTarget;
    }
    let activeWalk = 0; for (const p of walkers) if (p.active) activeWalk++;
    let na = 0;
    // Como pasajero la cámara se actualiza al terminar el movimiento del bus.
    crowd.begin(riding() ? null : camera);
    for (const p of peds) {
      const d2 = (p.x - px) ** 2 + (p.z - pz) ** 2;
      // de noche se recogen casi todos (desaparecen cuando nadie los ve)
      if (fewer && !p.nightKeep) {
        if (p.active && !p.rag && !p.ext && p.state !== 'down' && p.state !== 'getup' && (d2 > 45 * 45 || !visible(p.x, p.z, 0.25))) { if (p.role === 'sit') unseat(p); else { p.active = false; hidePed(p); if (p.home) { p.x = p.home.x; p.z = p.home.z; p.state = p.role; } } }
        if (!p.active) continue;
      }
      if (p.role === 'walk') {
        if (p.active && !p.rag && !p.ext && p.state !== 'down' && p.state !== 'getup' && ((d2 > 170 * 170 && !visible(p.x, p.z, 0.1)) || d2 > 230 * 230)) { p.active = false; activeWalk--; if (p.follower) { p.follower.lead = null; p.follower = null; } }
        // sobran (zona con poca gente): se van cuando nadie mira
        if (p.active && activeWalk > walkTarget + 2 && !p.lead && !p.follower && (frame + p.i) % 30 === 0 && !visible(p.x, p.z, 0.2) && p.state === 'walk') { p.active = false; activeWalk--; }
        if (!p.active) {
          if (activeWalk >= walkTarget || (frame + p.i) % 8 !== 0) continue;
          if (!placeWalker(p, 60, 150, false)) continue;
          activeWalk++;
        }
      } else if (p.role === 'sit') {
        if (p.home && (p.x - px) ** 2 + (p.z - pz) ** 2 > 100 * 100 && (p.home.x - px) ** 2 + (p.home.z - pz) ** 2 > 100 * 100 && !visible(p.x, p.z, 0.1)) unseat(p);
        if (!p.home) { if ((frame + p.i) % 20 !== 0 || (fewer && !p.nightKeep) || !seat(p, frame < 120)) continue; }
      } else {
        const show = d2 < 160 * 160;
        if (!show) { if (p.active) { p.active = false; hidePed(p); p.state = p.role; p.x = p.home.x; p.z = p.home.z; } continue; }
        if (!p.active) { p.active = true; p.x = p.home.x; p.z = p.home.z; p.h = p.home.h; p.state = p.role; }
      }
      updatePed(p, dt);
      if (p.active) { renderPed(p, dt); na++; }
    }
    crowd.end();
    stats.dogs = updateDogs(dt);
    const tC = performance.now();
    // --- vehículos
    let nv = 0, spawnBudget = 2;
    // en el casco (calles estrechas) hay menos coches circulando que en las avenidas y urbanizaciones
    // (yendo en autobús, algo menos de tráfico alrededor: el autobús ya ocupa lo suyo)
    // y en las urbanizaciones de calles estrechas de doble sentido (no se cruzan dos coches) pasan pocos coches:
    // es tráfico de vecinos, no de paso (narrowF: fracción de calle estrecha en ~220 m)
    const vTarget = Math.min(Math.round((walkDens > 0.35 ? 12 : walkDens > 0.2 ? 16 : 19) * (1 - 0.6 * narrowF)), riding() ? 13 : 99);
    let nAct = 0; for (const v of vehicles) if (v.active && !v.tp.bus) nAct++;
    busManager(dt, px, pz);
    if (frame % 10 === 0) busPrepare(px, pz);
    for (const v of vehicles) {
      if (v.active) {
        const d = Math.hypot(v.x - px, v.z - pz);
        if (nAct > vTarget && d > 120 && !visible(v.x, v.z, 0.2) && v.mode === 'drive' && !v.tp.bus) { releaseAll(v); v.active = false; nAct--; v.retryT = 2; continue; }
        // solo se recolocan fuera de la vista y lejos (> 120 m); el autobús con el jugador dentro, nunca
        const far = d > 240 && (!visible(v.x, v.z, 0.15) || d > 340);
        // último recurso (las maniobras no han bastado): se recoloca, pero solo fuera de la vista
        const stuck = v.mode !== 'parked' && v.mode !== 'deliver' && v.mode !== 'bus' && v.stall > (v.tp.bus ? 55 : 40) && d > 25 && !visible(v.x, v.z, 0.25);
        if ((far || stuck) && !(v.bus && v.bus.rider)) { if (stuck && !far) stats.respawn++; releaseAll(v); corClear(v); v.active = false; if (v.bus) { v.line = null; v.bus.vb = null; } }
      }
      if (!v.active && v.tp.bus) { renderBusExtra(v); continue; }
      if (!v.active) {
        v.retryT -= dt;
        if (v.retryT > 0 || spawnBudget <= 0 || nAct >= vTarget) continue;
        nAct++;
        spawnBudget--;
        if (!spawnVehicle(v, 95, 215, false)) { v.active = false; v.retryT = 0.5 + rand(); nAct--; continue; }
        v.sol = addSol(v.x, v.z, v.h, v.v, v.halfL, v.halfW, 'veh', v, false, true, 0, false);
      }
      updateVehicle(v, dt); contactPlayerCar(v, dt); contactPlayerFoot(v); nv++;
      // llegó al final de una vía cortada en el límite del término: sale del mapa (y otro entrará por otra)
      if (v.active && v.last?.sink && !v.line && (v.mode === 'drive' || v.mode === 'hold') && v.P[v.P.length - 1].s - v.s < 1.5 && !(v.bus && v.bus.rider)) {
        releaseAll(v); corClear(v); v.active = false; v.retryT = 1; stats.exits = (stats.exits || 0) + 1; if (v.sol) v.sol.x = 1e9; continue;
      }
      if (v.stall > 20 && simT > v.unstickT && v.active) unstick(v);
      // salvaguarda: si por lo que sea (empujón, maniobra) alguna parte de la huella ha quedado dentro de un
      // edificio o una fuente, vuelve a su última posición válida y replanifica desde el carril más cercano
      if (footHard(SX, v.x, v.z, v.h, v.halfL, v.halfW)) {
        stats.bldFix++;
        if (v.okT !== undefined) { v.x = v.okX; v.z = v.okZ; v.h = v.okH; }
        v.v = 0; v.off = v.offT = 0; v.passS = 0;
        if (v.mode === 'drive' || v.mode === 'rev' || v.mode === 'hold') { v.mode = 'drive'; relane(v); }
      } else { v.okX = v.x; v.okZ = v.z; v.okH = v.h; v.okT = simT; }
      if (v.sol) { v.sol.x = v.x; v.sol.z = v.z; v.sol.h = v.h; v.sol.v = v.v; }
    }
    // patrullas de ronda (conducidas aquí)
    for (const d of proxies) {
      if (!d.active) continue;
      // (si policia.js la lleva por su cuenta —aviso, aparcada— o se ha separado de la patrulla real, el
      // delegado se apaga: si no, quedaba un coche fantasma en la calzada que los demás esperaban)
      if (!d.pat.active || d.pat.siren || d.pat.mode === 'multa' || d.pat.mode === 'aparcada' || d.pat.aviso || Math.hypot(d.pat.x - d.x, d.pat.z - d.z) > 3) { proxyOff(d); continue; }
      updateVehicle(d, dt);
      // (la patrulla de ronda no sale del término: si su ruta acaba en una vía cortada, al final del tramo da
      // la vuelta y vuelve al pueblo por el otro carril)
      if (d.active && d.last?.sink && d.P[d.P.length - 1].s - d.s < 2 && d.mode === 'drive') { d.h = wrap(d.h + Math.PI); d.v = 0; relane(d); }
      if (d.stall > 20 && simT > d.unstickT && d.active) unstick(d);
      if (footHard(SX, d.x, d.z, d.h, d.halfL, d.halfW)) { d.x = d.okX; d.z = d.okZ; d.h = d.okH; d.v = 0; d.off = d.offT = 0; d.mode = 'drive'; relane(d); }
      else { d.okX = d.x; d.okZ = d.z; d.okH = d.h; }
      if (d.sol) { d.sol.x = d.x; d.sol.z = d.z; d.sol.h = d.h; d.sol.v = d.v; }
    }
    cycT -= dt; if (cycT <= 0) { cycT = 0.25; breakCycles(); }
    const tD = performance.now();
    // Dibujar un prefijo compacto. El id del vehículo no cambia. Los daños
    // leen v.slot después del render y necesitan la posición de este fotograma.
    let wheelCount = 0;
    for (const k in vBox) vBox[k].used = 0;
    for (const v of vehicles) {
      if (!v.active) continue;
      v.slot = vBox[v.mk || v.type].used++;
      v.wheel0 = wheelCount;
      wheelCount += v.tp.wheels.length;
      renderVehicle(v, dt);
    }
    // luces: faros encendidos al anochecer y charcos de luz en el suelo
    VT.carHead.emissiveIntensity = VT.head.emissiveIntensity = 0.3 + 3.2 * clamp((night - 0.25) / 0.5, 0, 1);
    beamMat.opacity = 0.55 * clamp((night - 0.3) / 0.4, 0, 1);
    beams.visible = beamMat.opacity > 0.01;
    if (beams.visible) for (const v of vehicles) {
      if (!v.active || v.tp.moto || v.mode === 'parked') { beams.setMatrixAt(v.id, ZERO); continue; }
      const fx = Math.sin(v.h), fz = -Math.cos(v.h), bx = v.x + fx * (v.halfL + 4.2), bz = v.z + fz * (v.halfL + 4.2);
      _e.set(0, -v.h, 0, 'YXZ'); _q.setFromEuler(_e);
      mR.compose(_p.set(bx, terrain.height(bx, bz) + 0.06, bz), _q, _s.set(3.4, 1, 9));
      beams.setMatrixAt(v.id, mR);
    }
    beams.instanceMatrix.needsUpdate = true;
    // mallas por tipo: ocultas si no hay ningún vehículo de ese tipo activo; si hay, esfera envolvente de los
    // activos (el recorte por frustum funciona: antes iban todas con frustumCulled = false, siempre dibujadas)
    for (const k in vBox) { const b = vBox[k]; b.n = 0; b.x0 = b.z0 = 1e9; b.x1 = b.z1 = -1e9; b.y = 0; }
    let wAny = false;
    for (const v of vehicles) {
      if (!v.active) continue;
      const b = vBox[v.mk || v.type]; if (!b) continue;
      b.n++; wAny = true; b.y += v.y;
      if (v.x - v.halfL < b.x0) b.x0 = v.x - v.halfL; if (v.x + v.halfL > b.x1) b.x1 = v.x + v.halfL;
      if (v.z - v.halfL < b.z0) b.z0 = v.z - v.halfL; if (v.z + v.halfL > b.z1) b.z1 = v.z + v.halfL;
      const w = wBox; if (v.x < w.x0) w.x0 = v.x; if (v.x > w.x1) w.x1 = v.x; if (v.z < w.z0) w.z0 = v.z; if (v.z > w.z1) w.z1 = v.z; w.y = v.y;
    }
    for (const k in vMeshes) {
      const b = vBox[k], vis = b.n > 0;
      for (const m of vMeshes[k]) {
        m.visible = vis;
        if (!vis) continue;
        m.count = b.n;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        const sp = m.boundingSphere || (m.boundingSphere = new THREE.Sphere());
        sp.center.set((b.x0 + b.x1) / 2, b.y / b.n + 1.5, (b.z0 + b.z1) / 2); sp.radius = Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2 + 4;
      }
    }
    if (wheelIdsChanged) { wheelIds.needsUpdate=true; wheelIdsChanged=false; }
    for (const m of [tires, rims]) {
      m.count = wheelCount; m.visible = wAny; if (!wAny) continue;
      const sp = m.boundingSphere || (m.boundingSphere = new THREE.Sphere());
      sp.center.set((wBox.x0 + wBox.x1) / 2, wBox.y, (wBox.z0 + wBox.z1) / 2); sp.radius = Math.hypot(wBox.x1 - wBox.x0, wBox.z1 - wBox.z0) / 2 + 8;
      m.instanceMatrix.needsUpdate = true;
    }
    wBox.x0 = wBox.z0 = 1e9; wBox.x1 = wBox.z1 = -1e9;

    ctx.autobus?.post?.(dt);                   // pasajero: cámara y posición con el autobús ya movido
    const ms = performance.now() - tA;
    const pr = stats.prof; pr.obs = Math.max(pr.obs, tB - tA); pr.peds = Math.max(pr.peds, tC - tB); pr.veh = Math.max(pr.veh, tD - tC); pr.draw = Math.max(pr.draw, tA + ms - tD);
    msAcc += ms; msN++;
    if (msN >= 60) { stats.ms = msAcc / msN; msAcc = 0; msN = 0; }
    stats.msMax = Math.max(stats.msMax * 0.995, ms);
    stats.peds = na; stats.vehicles = nv;
  }

  // reparto inicial
  routeBudget = 1e9;
  for (const p of walkers) { if (!placeWalker(p, 0, 150, true)) p.active = false; nearPed.add(p); }
  for (const v of vehicles) spawnVehicle(v, 0, 190, true);

  stats.init = performance.now() - t0;
  console.info(`npc: ${peds.length} peatones (${statics.length} en corrillos, ${peds.filter(p => p.role === 'sit').length} para bancos, ${benchSeen.size} bancos vistos), ${vehicles.length} vehículos, grafo peatonal ${PG.good.length} nodos, ${RG.lanes.length} carriles, ${nSign} stop/ceda, ${busStops.length} paradas de bus, init ${stats.init.toFixed(0)} ms`);
  return {
    update, pedestrians: peds, vehicles, stats, emit,
    // pruebas: poner un vehículo en un carril (punto i) con velocidad sp
    _dbg: { placeOn: (v, l, i, sp) => { releaseAll(v); corClear(v); v.active = true; placeOn(v, l, i, false); v.v = sp; v.stun = 0; v.mode = 'drive'; return v; } },
    on(name, fn) { (listeners[name] ||= []).push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn); }; },
    onHonk(fn) { return this.on('honk', fn); },
    onCrash(fn) { return this.on('crash', fn); },
    graph: { ped: PG, road: RG, raster: R, solids: SX, pedRoute, nearestNode },
    // autobuses de línea (recorrido real): para src/systems/autobus.js (ir de pasajero) y el minimapa
    bus: {
      lines: BL.lines, stops: BL.stops, log: BL.log, fare: busData?.fare ?? 1.55,
      active: () => vehicles.filter(v => v.active && v.line),
      doorPt, loopS: v => busLoopS(v), dest: v => busDest(v),
      nextStop(v) {
        if (!v?.line) return null;
        if (v.mode === 'bus' && v.bus.at) return v.bus.at;
        if (v.bus.queue.length) return v.bus.queue[0].st;
        const S = busLoopS(v); return v.line.stops.find(st => st.ls > S + 1) || v.line.stops[0];
      },
      hold(v, secs) { if (v?.bus) v.bus.hold = simT + secs; },
      dbg: {
        laneOkBus, transBus, laneOut, busLocate, inMuni,
        // pruebas: trazado completo de una línea (carriles + curvas de enlace del autobús, como pathAppend)
        path(line) {
          const f = { P: [], last: null, line, J: [], CR: [], lsegs: [], bus: { queue: [] }, liApp: 0 };
          line.loop.forEach((l, j) => { f.liApp = j; pathAppend(f, l); });
          if (line.loop.length) { f.liApp = 0; pathAppend(f, line.loop[0]); }
          return f.P.map(p => ({ x: p.x, z: p.z, s: p.s, link: !p.lane }));
        },
        BHL, BHW, get islaSinAlternativa() { return busIslN; }, onIsland,
        // pruebas: materializa ya el autobús k de la línea en la distancia S de su ciclo
        spawn(line, k, S) {
          const vb = line.vbs[k], L = busLocate(line, S), v = vb.veh || vehicles.find(o => o.tp.bus && !o.active); if (!v) return null;
          v.line = line; v.liApp = L.j; vb.veh = v; v.bus.vb = vb; placeOn(v, L.l, L.i, false); return v;
        },
      },
      get simT() { return simT; },
      cycLog,
    },
    // espacio compartido para otros sistemas (policía): penetración de una caja con el tráfico, peatones y jugador
    traffic: {
      pen: (x, z, h, hl, hw, self) => pen(x, z, h, hl, hw, self), wallHits, solids, density,
      // pasillos estrechos (reserva por sentido) para las patrullas: corEnter(cor, sentido, patrulla) → bool
      makeProxy, proxyOn, proxyOff,
      laneEnter: (l, who, force) => { if (!who.cors) who.cors = new Set(); return laneCorEnter(who, l, force); },
      laneIn: (l, who) => laneCorsIn(who, l), corLeave: (cor, who) => { cor.users.delete(who); who.cors?.delete(cor); },
      get simT() { return simT; },
    },
  };
}
