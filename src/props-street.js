// Mobiliario urbano de Palomares del Río: farolas (fernandinas, de brazos, báculos y faroles de pared),
// señales, bancos, papeleras, bolardos, pilonas, contenedores, buzón, fuentes, maceteros, alcorques,
// aparcabicis, armarios, tapas de registro, marquesinas y cableado aéreo.
//
// Colocación a partir de los datos reales: ejes de calle (town.roads), calzada exacta (town.roadway),
// linderos de parcela (fachadas/tapias), plazas (town.areas) y POIs de OSM (stop, give_way, crossing,
// bus_stop…). Todo escala con el tamaño del mapa: rejillas espaciales, y los tipos repetidos van en
// InstancedMesh "compactados" por celdas de 100 m: en cada actualización solo se copian a la GPU las
// instancias a menos de R metros de la cámara (un draw call por tipo, triángulos acotados).
import * as THREE from 'three';
import { LOD } from './lod.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as M from './props-models.js';
import { inPolygon } from './collide.js';

// ───────────────────────── utilidades ─────────────────────────
function h2(x, z, k = 0) {
  let h = Math.imul(Math.round(x * 100) | 0, 374761393) ^ Math.imul(Math.round(z * 100) | 0, 668265263) ^ Math.imul(k + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function pip(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}
function bbox(p) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const q of p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; } return [x0, z0, x1, z1]; }
function centroid(p) { let x = 0, z = 0; for (const q of p) { x += q[0]; z += q[1]; } return [x / p.length, z / p.length]; }
function areaOf(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return Math.abs(a / 2); }
const key = (i, j) => i * 100003 + j;

// índice de polígonos (con huecos) por celdas
function polyIndex(polys, cell) {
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
function edgeIndex(rings, cell) {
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
    // recorre las celdas a lo largo del rayo (DDA simple con paso de media celda)
    const n = Math.ceil(maxT / (cell * 0.5)) + 1;
    let lastK = null;
    for (let s = 0; s <= n; s++) {
      const t = Math.min(maxT, s * cell * 0.5);
      if (t > best + cell) break;
      const cx = Math.floor((x + dx * t) / cell), cz = Math.floor((z + dz * t) / cell);
      for (let oi = -1; oi <= 1; oi++) for (let oj = -1; oj <= 1; oj++) {
        if ((oi || oj) && s > 0) continue;
        const k = key(cx + oi, cz + oj); if (k === lastK) continue;
        const L = grid.get(k); if (!L) continue;
        for (const id of L) {
          if (seen[id] === stamp) continue; seen[id] = stamp;
          const e = E[id], ex = e[2] - e[0], ez = e[3] - e[1], den = dx * ez - dz * ex;
          if (Math.abs(den) < 1e-9) continue;
          const wx = e[0] - x, wz = e[1] - z, tt = (wx * ez - wz * ex) / den, u = (wx * dz - wz * dx) / den;
          if (tt >= 0 && tt < best && u >= 0 && u <= 1) best = tt;
        }
      }
      lastK = key(cx, cz);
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

// ocupación: círculos ya colocados
class Occ {
  constructor(cell = 4) { this.c = cell; this.m = new Map(); }
  add(x, z, r) { const k = key(Math.floor(x / this.c), Math.floor(z / this.c)); let a = this.m.get(k); if (!a) this.m.set(k, a = []); a.push([x, z, r]); }
  free(x, z, r) {
    const c = this.c, R = r + 5;
    for (let i = Math.floor((x - R) / c); i <= Math.floor((x + R) / c); i++) for (let j = Math.floor((z - R) / c); j <= Math.floor((z + R) / c); j++) {
      const a = this.m.get(key(i, j)); if (!a) continue;
      for (const q of a) if ((q[0] - x) ** 2 + (q[1] - z) ** 2 < (q[2] + r) ** 2) return false;
    }
    return true;
  }
  near(x, z, d) {   // ¿hay algún elemento a menos de d (centro a centro)?
    const c = this.c;
    for (let i = Math.floor((x - d) / c); i <= Math.floor((x + d) / c); i++) for (let j = Math.floor((z - d) / c); j <= Math.floor((z + d) / c); j++) {
      const a = this.m.get(key(i, j)); if (!a) continue;
      for (const q of a) if ((q[0] - x) ** 2 + (q[1] - z) ** 2 < d * d) return true;
    }
    return false;
  }
}

// ───────────────────────── instancias compactadas por celdas ─────────────────────────
let lastPut = null;   // última colocación (para el índice de depuración userData.debug)
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _col = new THREE.Color();
class CellSet {
  // r1: radio máximo de visibilidad; r0: radio mínimo (para el nivel lejano)
  constructor(name, geo, mat, { r1 = 120, r0 = 0, cast = true } = {}) {
    Object.assign(this, { name, geo, mat, r1, r0, cast });
    this.mats = []; this.cols = []; this.pos = []; this.hasColor = false;
  }
  add(x, y, z, yaw = 0, s = 1, sy = 1, color = null, tilt = 0) {
    lastPut = [x, z, yaw];
    _e.set(tilt, yaw, 0, 'YXZ'); _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(s, s * sy, s));
    this.mats.push(..._m.elements); this.pos.push(x, z);
    if (color) { this.hasColor = true; _col.set(color); this.cols.push(_col.r, _col.g, _col.b); } else this.cols.push(1, 1, 1);
  }
  get count() { return this.pos.length / 2; }
  small() { this.isSmall = true; return this; }
  build(group) {
    const n = this.count; if (!n) return;
    this.M = new Float32Array(this.mats); this.C = new Float32Array(this.cols); this.mats = this.cols = null;
    this.cells = new Map();
    for (let i = 0; i < n; i++) {
      const k = key(Math.floor(this.pos[i * 2] / 100), Math.floor(this.pos[i * 2 + 1] / 100));
      let a = this.cells.get(k); if (!a) this.cells.set(k, a = []); a.push(i);
    }
    const mesh = this.mesh = new THREE.InstancedMesh(this.geo, this.mat, n);
    mesh.name = 'street-' + this.name; mesh.castShadow = this.cast; mesh.receiveShadow = true;
    if (this.hasColor) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0; mesh.visible = false;
    group.add(mesh);
  }
  update(cx, cz) {
    if (!this.mesh) return;
    const im = this.mesh.instanceMatrix.array, ic = this.mesh.instanceColor?.array;
    // radios por calidad (src/lod.js: LOD.mobiliario, 120 m en media = ×0,8); lo pequeño no proyecta sombra fuera de alta
    const k = Math.min(1, LOD.mobiliario / 150), R1 = this.r0 ? this.r1 : this.r1 * k, R0 = this.r0 * k, ci0 = Math.floor((cx - R1) / 100), ci1 = Math.floor((cx + R1) / 100), cj0 = Math.floor((cz - R1) / 100), cj1 = Math.floor((cz + R1) / 100);
    let n = 0;
    for (let i = ci0; i <= ci1; i++) for (let j = cj0; j <= cj1; j++) {
      const a = this.cells.get(key(i, j)); if (!a) continue;
      for (const id of a) {
        const d2 = (this.pos[id * 2] - cx) ** 2 + (this.pos[id * 2 + 1] - cz) ** 2;
        if (d2 > R1 * R1 || d2 < R0 * R0) continue;
        im.set(this.M.subarray(id * 16, id * 16 + 16), n * 16);
        if (ic) { ic[n * 3] = this.C[id * 3]; ic[n * 3 + 1] = this.C[id * 3 + 1]; ic[n * 3 + 2] = this.C[id * 3 + 2]; }
        n++;
      }
    }
    const mesh = this.mesh;
    mesh.castShadow = this.cast && !(this.isSmall && LOD.calidad !== 'alta');
    mesh.count = n; mesh.visible = n > 0;
    mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, Math.max(16, n * 16)); mesh.instanceMatrix.needsUpdate = true;
    if (ic) { mesh.instanceColor.clearUpdateRanges(); mesh.instanceColor.addUpdateRange(0, Math.max(3, n * 3)); mesh.instanceColor.needsUpdate = true; }
    if (n) mesh.computeBoundingSphere();
  }
}

// geometría fusionada de elementos heterogéneos (señales, marquesinas, maceteros, tapas…): se guarda por
// celdas de 100 m solo la lista de piezas (prototipo + posición); la geometría de una celda se hornea al
// entrar en el radio r1 y se libera al salir de él (en el término completo, hornear todo eran >150 MB).
// En cada actualización se concatena en un único buffer solo lo que está a menos de r1.
class DynMerged {
  constructor(name, mat, { r1 = 250, cast = true } = {}) { Object.assign(this, { name, mat, r1, cast }); this.cells = new Map(); this.cap = 0; this.items = 0; this.protos = []; this.baked = 0; }
  put(src, x, y, z, yaw = 0, s = 1) {
    lastPut = [x, z, yaw];
    let pi = this.protos.indexOf(src); if (pi < 0) { pi = this.protos.length; this.protos.push(src); }
    const k = key(Math.floor(x / 100), Math.floor(z / 100));
    let c = this.cells.get(k); if (!c) this.cells.set(k, c = { it: [], cx: (Math.floor(x / 100) + 0.5) * 100, cz: (Math.floor(z / 100) + 0.5) * 100, a: null, n: 0 });
    c.it.push(pi, x, y, z, yaw, s); this.items++;
  }
  build(group) {
    if (!this.items) return;
    this.tris = 0;
    for (const c of this.cells.values()) { c.it = new Float64Array(c.it); for (let i = 0; i < c.it.length; i += 6) this.tris += this.protos[c.it[i]].attributes.position.count / 3; }
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.name = this.name; this.mesh.castShadow = this.cast; this.mesh.receiveShadow = true; this.mesh.visible = false;
    group.add(this.mesh);
  }
  bake(c) {                       // copia transformada de cada pieza (sin índice) en arrays de la celda
    const P = this.protos, it = c.it; let n = 0;
    for (let i = 0; i < it.length; i += 6) n += P[it[i]].attributes.position.count;
    const a = {}; for (const [k, sz] of ATTRS) a[k] = new Float32Array(n * sz);
    let o = 0;
    for (let i = 0; i < it.length; i += 6) {
      const g = P[it[i]], x = it[i + 1], y = it[i + 2], z = it[i + 3], cy = Math.cos(it[i + 4]), sy = Math.sin(it[i + 4]), sc = it[i + 5], m = g.attributes.position.count;
      const ps = g.attributes.position.array, pd = a.position, nd = a.normal, ns = g.attributes.normal?.array;
      for (let v = 0; v < m; v++) {
        const px = ps[v * 3] * sc, py = ps[v * 3 + 1] * sc, pz = ps[v * 3 + 2] * sc, q = (o + v) * 3;
        pd[q] = cy * px + sy * pz + x; pd[q + 1] = py + y; pd[q + 2] = -sy * px + cy * pz + z;
        if (ns) { const nx = ns[v * 3], nz = ns[v * 3 + 2]; nd[q] = cy * nx + sy * nz; nd[q + 1] = ns[v * 3 + 1]; nd[q + 2] = -sy * nx + cy * nz; }
      }
      for (const [k, sz] of ATTRS) if (k !== 'position' && k !== 'normal' && g.attributes[k]) a[k].set(g.attributes[k].array.subarray(0, m * sz), o * sz);
      o += m;
    }
    c.a = a; c.n = n; this.baked++;
  }
  update(x, z) {
    if (!this.mesh) return;
    const R = this.r1 * Math.min(1, LOD.mobiliario / 150) + 71, RF = R + 160, sel = []; let n = 0;
    for (const c of this.cells.values()) {
      const d2 = (c.cx - x) ** 2 + (c.cz - z) ** 2;
      if (d2 < R * R) { if (!c.a) this.bake(c); sel.push(c); n += c.n; } else if (c.a && d2 > RF * RF) { c.a = null; this.baked--; }
    }
    const g = this.mesh.geometry;
    if (n > this.cap || n < this.cap * 0.3) {          // el búfer crece y también encoge al salir de zonas densas
      this.cap = Math.ceil(Math.max(n, 64) * 1.25);
      g.dispose();
      for (const [k, sz] of ATTRS) { const a = new THREE.BufferAttribute(new Float32Array(this.cap * sz), sz); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); }
    }
    let o = 0;
    for (const c of sel) { for (const [k, sz] of ATTRS) g.attributes[k].array.set(c.a[k], o * sz); o += c.n; }
    for (const [k, sz] of ATTRS) { const a = g.attributes[k]; if (!a) continue; a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(sz, n * sz)); a.needsUpdate = true; }
    g.setDrawRange(0, n);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, 0, z), R + 80);
    this.mesh.visible = n > 0;
  }
}
const ATTRS = [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['glow', 1]];
const HALO_MAT = M.haloMaterial(), HALO_LED = '#fff0dc', HALO_WARM = '#ffb866';

// ───────────────────────── calles observadas (public/data/survey/*.json → streets) ─────────────────────────
// Cada censo puede traer un apartado `streets: { "Nombre de la vía": {…} }` mirado en Street View:
//   pavement, sidewalk, sidewalkW, trees (texto), lamps (farol_clasico | farola_alta | fernandina | farol_pared |
//   poste_brazo | ninguna), parking (línea | batería | ninguno), note
// y, si se observó, lampColor, lampSide (un_lado | dos_lados | tresbolillo | fachada | norte | sur | este | oeste),
// wireSide (norte | sur | este | oeste | farolas: acera de los postes del tendido), lampSpacing (m),
// treeSpecies, treeSpacing (m), treeSide, treePit (alcorque | parterre | ninguno), bollards (pilona | fundicion |
// ninguno), benches, bins (contenedores_superficie | soterrados | ninguno), overheadWires, y `tramos`:
// [{ bbox: [x0, z0, x1, z1], …campos }] para las vías que cambian a lo largo de su recorrido.
// Las zonas de detrás pisan los campos de las de delante (calles.json, la mía, va la última).
// Una vía sin nombre puede tener ficha por posición («@x,z»). Una vía sin ficha sigue la regla genérica de abajo.
const DATA_DIR = (typeof location !== 'undefined' && new URLSearchParams(location.search).get('d')) || 'data';
const STREET_ZONES = ['lomas', 'casco', 'resto', 'calles', 'calles_zonas'];
const normName = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/^(c\/|c\.|cl\.?)\s*/, 'calle ').replace(/^av\.?\s|^avda\.?\s/, 'avenida ').replace(/\s+/g, ' ').trim();
let STREETS = null, streetsAsync = null;
// zonas del resto del municipio (resto.json: zones + buildingZone) y perfil de calle por zona
// (calles_zonas.json: zoneProfiles): valor por defecto de las vías de la zona que no tienen ficha propia
const ZONEDATA = { zones: null, buildingZone: null, profiles: null };
function ingestStreets(L) {
  const M = new Map();
  for (const j of L) {
    if (j && j.zones && typeof j.zones === 'object') ZONEDATA.zones = j.zones;
    if (j && j.buildingZone && typeof j.buildingZone === 'object') ZONEDATA.buildingZone = j.buildingZone;
    if (j && j.zoneProfiles && typeof j.zoneProfiles === 'object') ZONEDATA.profiles = j.zoneProfiles;
    const S = j && j.streets; if (!S || typeof S !== 'object') continue;
    for (const [n, f] of Object.entries(S)) { if (!f || typeof f !== 'object') continue; const k = normName(n); M.set(k, { ...(M.get(k) || {}), ...f }); }
  }
  return M;
}
if (typeof fetch !== 'undefined') streetsAsync = Promise.all(STREET_ZONES.map(z => fetch(`${DATA_DIR}/survey/${z}.json`)
  .then(r => (r.ok && /json/.test(r.headers.get('content-type') || 'json') ? r.json() : null)).catch(() => null)))
  .then(L => { if (!STREETS) STREETS = ingestStreets(L); });
function ensureStreets() {
  if (STREETS) return STREETS;
  const L = [];
  if (typeof XMLHttpRequest !== 'undefined') for (const z of STREET_ZONES) {
    try { const x = new XMLHttpRequest(); x.open('GET', `${DATA_DIR}/survey/${z}.json`, false); x.send(); if (x.status === 200 && /^\s*\{/.test(x.responseText)) L.push(JSON.parse(x.responseText)); } catch (e) { /* zona sin censo */ }
  }
  return (STREETS = ingestStreets(L));
}
/**
 * Vegetación descrita en la nota de la zona del censo (resto.json: zones[z].note) que contiene el punto (la de
 * caja más pequeña): multiplicadores de probabilidad por especie para los árboles de jardín. null fuera de zonas.
 */
let VEGZ = null;
export function vegZoneAt(x, z) {
  if (!VEGZ) {
    ensureStreets(); VEGZ = [];
    for (const zn of Object.values(ZONEDATA.zones || {})) {
      let bb = zn && zn.bbox; if (typeof bb === 'string') { try { bb = JSON.parse(bb); } catch (e) { bb = null; } }
      if (!Array.isArray(bb) || bb.length < 4) continue;
      const t = String(zn.note || '').toLowerCase(), w = {};
      if (/pino|pinar/.test(t)) w.pino = 2.2;
      if (/palmer|washington/.test(t)) w.palmera = 2;
      if (/cipr[eé]s|tuya/.test(t)) w.cipres = 1.8;
      if (/olivo|olivar|acebuche/.test(t)) w.olivo = 2.2;
      if (/naranj/.test(t)) w.naranjo = 1.4;
      if (/muy arbolad|mucho arbolado|mucha vegetaci/.test(t)) { w.pino = (w.pino || 1) * 1.3; w.morera = 1.3; }
      VEGZ.push({ bb, a: (bb[2] - bb[0]) * (bb[3] - bb[1]), w });
    }
    VEGZ.sort((a, b) => a.a - b.a);
  }
  for (const v of VEGZ) if (x >= v.bb[0] && x <= v.bb[2] && z >= v.bb[1] && z <= v.bb[3]) return v.w;
  return null;
}
/** Promesa que se cumple cuando las fichas de calle están leídas (o no hay). */
export const streetsReady = streetsAsync || Promise.resolve();

// texto libre del censo → especie de árbol del juego (props.js: naranjo, morera, olivo, pino, palmera,
// jacaranda, ficus, cipres)
const SPECIES = [[/naranj/, 'naranjo'], [/jacarand/, 'jacaranda'], [/ficus|laurel de indias|podad.*bola/, 'ficus'], [/palmer|washington|phoenix/, 'palmera'],
  [/cipr/, 'cipres'], [/olivo|acebuche/, 'olivo'], [/pino|eucalipt/, 'pino'], [/morer|olmo|platan|melia|acacia|almez|tipuana|arbol|árbol|sophora|catalpa/, 'morera']];
function speciesOf(txt) {
  const t = String(txt || '').toLowerCase(), out = [];
  for (const [re, sp] of SPECIES) { const m = t.search(re); if (m >= 0) out.push([m, sp]); }
  return [...new Set(out.sort((a, b) => a[0] - b[0]).map(o => o[1]))];
}
// columna: columna recta galvanizada con luminaria LED (en punta o en brazo recto corto); baculo: báculo de
// brazo curvo
const LAMP_KINDS = [[/ningun|sin farol|no hay/, 'ninguno'], [/pared|fachada|brazo mural/, 'pared'], [/fernand|fundici/, 'fernandina'], [/poste|tendido/, 'poste'],
  [/villa|clasic|clásic/, 'villa'], [/columna|recta/, 'columna'], [/alta|baculo|báculo|led|vial/, 'baculo']];
const LAMP_COLORS = { negro: '#18191b', negra: '#18191b', gris: '#5d6267', 'gris oscuro': '#3a3e42', verde: '#1f3a2c', 'verde oscuro': '#1c3127', blanco: '#d8d8d2', blanca: '#d8d8d2', galvanizado: '#8f969b', 'gris claro': '#9a9fa3', marron: '#3b2f27', 'marrón': '#3b2f27' };
const COMPASS = { norte: [0, -1], sur: [0, 1], este: [1, 0], oeste: [-1, 0] };   // x = Este, z = Sur
const colorOf = c => (c ? LAMP_COLORS[String(c).toLowerCase()] || (/^#/.test(c) ? c : null) : null);
const truthy = v => v === true || /^(s[ií]|true|yes|1)$/i.test(String(v ?? ''));
const falsy = v => v === false || /^(no|ningun[oa]?|false|0|ninguno)$/i.test(String(v ?? ''));
// ficha cruda → especificación normalizada (solo los campos que de verdad se observaron)
function normSpec(f) {
  const s = { raw: f };
  const lt = String(f.lamps ?? '').toLowerCase();
  for (const [re, k] of LAMP_KINDS) if (re.test(lt)) { s.lamp = k; break; }
  if (f.lampSide) s.lampSide = String(f.lampSide).toLowerCase().replace(/\s+/g, '_');
  // lado fijo por rumbo (oeste | este | norte | sur, o «lado_oeste»…): un_lado en esa acera, no en la más ancha
  const dirOf = v => { const m = /(norte|sur|este|oeste)$/.exec(String(v || '').toLowerCase().replace(/\s+/g, '_')); return m ? COMPASS[m[1]] : null; };
  if (dirOf(f.lampSide)) { s.lampDir = dirOf(f.lampSide); s.lampSide = 'un_lado'; }
  if (dirOf(f.wireSide)) s.wireDir = dirOf(f.wireSide);       // acera de los postes del tendido
  else if (/farol/i.test(String(f.wireSide || ''))) s.wireWithLamps = true;   // tendido en la misma acera que las farolas
  if (s.lampSide === 'fachada' && !s.lamp) s.lamp = 'pared';
  if (+f.lampSpacing > 3) s.lampSpacing = +f.lampSpacing;
  if (f.lampColor) s.lampColor = colorOf(f.lampColor);
  if (f.lanternColor) s.lanternColor = colorOf(f.lanternColor);      // farol de otro color que el fuste
  if (+f.lampHeight > 2) s.lampH = +f.lampHeight;
  if (f.lampArm != null) s.lampArm = +f.lampArm || 0;                // columna: brazo recto (m); 0 = luminaria en punta
  if (f.poles) s.poles = /madera/i.test(f.poles) ? 'madera' : /hormig/i.test(f.poles) ? 'hormigon' : falsy(f.poles) ? 'ninguno' : null;   // postes del tendido
  const tt = String(f.treeSpecies ?? f.trees ?? '').toLowerCase();
  if (/^\s*(ningun[oa]?|no hay|sin [aá]rboles)/.test(tt)) s.noTrees = true;
  else if (tt) { const sp = speciesOf(tt); if (sp.length) s.species = sp; }
  if (/joven|j[oó]venes|reci[eé]n plantad|peque[nñ]/.test(tt)) s.young = true;      // arbolado recién plantado: arbolitos
  if (+f.treeSpacing > 2) s.treeSpacing = +f.treeSpacing;
  if (f.treeSide) s.treeSide = String(f.treeSide).toLowerCase().replace(/\s+/g, '_');
  if (f.treePit) s.treePit = String(f.treePit).toLowerCase();
  if (f.bollards != null) s.bollards = falsy(f.bollards) ? 'ninguno' : /fundic|hierro|negr/i.test(String(f.bollards)) ? 'fundicion' : 'pilona';
  if (+f.bollardSpacing > 0.8) s.bollardSpacing = +f.bollardSpacing;
  if (f.benches != null) s.benches = !falsy(f.benches) && (truthy(f.benches) || /banc|s[ií]/i.test(String(f.benches)));
  if (f.bins) s.bins = /soterr/i.test(f.bins) ? 'soterrados' : falsy(f.bins) ? 'ninguno' : 'superficie';
  if (f.overheadWires != null) s.wires = truthy(f.overheadWires);
  if (f.parking) s.parking = /bater/i.test(f.parking) ? 'bateria' : /ningun|no /i.test(f.parking) ? 'ninguno' : /l[ií]nea/i.test(f.parking) ? 'linea' : null;
  if (f.sidewalkW != null) s.sidewalkW = +f.sidewalkW;
  return s;
}
/**
 * Fichas de calle por nombre (normalizadas) y por vía de town.roads. specOf(ri, x, z) devuelve la ficha de la
 * vía `ri` (con el tramo que contiene (x,z) si lo hay) o null. También la deja en town.streetSpec para otros
 * módulos (aparcamiento en línea/batería en traffic.js: town.streetSpec.specOf(ri, x, z)?.parking).
 */
export function streetSpecs(town) {
  if (town.streetSpec) return town.streetSpec;
  const S = ensureStreets(), byName = new Map();
  const mk = f => {
    const base = normSpec(f);
    base.tramos = Array.isArray(f.tramos) ? f.tramos.filter(t => t && Array.isArray(t.bbox) && t.bbox.length === 4).map(t => ({ bbox: t.bbox, spec: normSpec({ ...f, ...t }) })) : [];
    return base;
  };
  for (const [k, f] of S) byName.set(k, mk(f));
  const roads = town.roads || [];
  // ficha de la vía → perfil de su zona (zona mayoritaria de los edificios junto a la vía) → regla genérica.
  // La ficha propia se monta sobre el perfil de la zona: lo que no se observó en la calle lo pone la zona.
  const zoneOf = roadZones(town, roads), P = ZONEDATA.profiles || {}, merged = new Map();
  // fichas por posición («@x,z», para vías sin nombre como el anillo de una glorieta): la vía sin nombre que
  // pasa a menos de 20 m de ese punto
  const atKeys = [...S.keys()].filter(k => /^@-?[\d.]+,-?[\d.]+$/.test(k)).map(k => [k, ...k.slice(1).split(',').map(Number)]);
  const atOf = r => {
    if (r.n || !atKeys.length || !r.p || r.p.length < 2) return '';
    for (const [k, x, z] of atKeys) for (let i = 0; i + 1 < r.p.length; i++) {
      const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1], ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
      if (Math.hypot(ax + ex * t - x, az + ez * t - z) < 20) return k;
    }
    return '';
  };
  const byRoad = roads.map((r, ri) => {
    const nk = r.n ? normName(r.n) : atOf(r), own = nk ? S.get(nk) : null, z = zoneOf[ri];
    const prof = z && P[z] ? { ...P[z], ...(MINOR_KINDS.has(r.k) ? MINOR_DEF : {}), ...((P[z].porTipo || {})[r.k] || {}) } : null;
    if (!prof) return own ? byName.get(nk) : null;
    const key = nk + '|' + z + '|' + r.k; let sp = merged.get(key);
    if (!sp) { sp = mk({ ...prof, ...(own || {}) }); sp.zone = z; sp.fromZone = !own; for (const t of sp.tramos) t.spec.zone = z; merged.set(key, sp); }
    return sp;
  });
  const specOf = (ri, x, z) => {
    const s = byRoad[ri]; if (!s) return null;
    for (const t of s.tramos) { const b = t.bbox; if (x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3]) return t.spec; }
    return s;
  };
  return (town.streetSpec = { byName, byRoad, specOf, zoneOf, count: byName.size + merged.size, normName });
}

// zona (resto.json) de cada vía: la mayoritaria entre los edificios a menos de 35 m de su eje si superan a los
// del casco/ensanche/Las Lomas (que no tienen zona); sin edificios cerca, la zona que la nombra en `roads` o
// cuya caja la contiene; los caminos sin nada alrededor van al diseminado. Las carreteras (primary,
// secondary…) no toman perfil de zona: tienen ficha propia o la regla genérica.
const MAJOR_RE = /^(motorway|trunk|primary|secondary)/;
// accesos, vías de servicio y peatonales de una zona: sin farolas, contenedores ni tendido salvo que el perfil
// diga otra cosa para ese tipo (porTipo)
const MINOR_KINDS = new Set(['service', 'pedestrian', 'living_street']);
const MINOR_DEF = { lamps: 'ninguna', bins: 'ninguno', overheadWires: false, trees: null, treeSpecies: null, treeSpacing: null, parking: 'ninguno' };
function roadZones(town, roads) {
  const Z = ZONEDATA.zones, BZ = ZONEDATA.buildingZone;
  if (!Z || !BZ || !ZONEDATA.profiles) return roads.map(() => null);
  const G = 40, grid = new Map(), R = 35;
  (town.buildings || []).forEach((b, i) => {
    const p = b.parts?.find(q => q.p?.length > 2)?.p; if (!p) return;
    const [x, z] = centroid(p), k = key(Math.floor(x / G), Math.floor(z / G));
    let a = grid.get(k); if (!a) grid.set(k, a = []); a.push([x, z, BZ[b.id] || '', i]);
  });
  const nameZone = new Map();
  for (const [zn, zd] of Object.entries(Z)) for (const n of zd.roads || []) if (zn !== 'diseminado' && !nameZone.has(normName(n))) nameZone.set(normName(n), zn);
  const boxes = Object.entries(Z).filter(([zn, zd]) => zn !== 'diseminado' && Array.isArray(zd.bbox)).map(([zn, zd]) => [zn, zd.bbox, (zd.bbox[2] - zd.bbox[0]) * (zd.bbox[3] - zd.bbox[1])]).sort((a, b) => a[2] - b[2]);
  return roads.map(r => {
    if (!r.p || r.p.length < 2 || MAJOR_RE.test(r.k) || !(DRIVE.has(r.k) || r.k === 'track')) return null;
    const votes = new Map(), seen = new Set(); let nz = 0, no = 0, len = 0;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1], L = Math.hypot(bx - ax, bz - az); len += L;
      for (let t = 0; t <= L; t += 10) {
        const x = ax + (bx - ax) * (t / (L || 1)), z = az + (bz - az) * (t / (L || 1));
        for (let gi = Math.floor((x - R) / G); gi <= Math.floor((x + R) / G); gi++) for (let gj = Math.floor((z - R) / G); gj <= Math.floor((z + R) / G); gj++) {
          for (const q of grid.get(key(gi, gj)) || []) {
            if (seen.has(q[3]) || (q[0] - x) ** 2 + (q[1] - z) ** 2 > R * R) continue;
            seen.add(q[3]); if (q[2]) { nz++; votes.set(q[2], (votes.get(q[2]) || 0) + 1); } else no++;
          }
        }
      }
    }
    if (nz >= 2 && nz > no) { let best = null, bv = 0; for (const [zn, v] of votes) if (v > bv) { bv = v; best = zn; } return best; }
    if (nz + no > 0) return null;
    const byName = r.n && nameZone.get(normName(r.n)); if (byName) return byName;
    const m = r.p[Math.floor(r.p.length / 2)];
    for (const [zn, b] of boxes) if (m[0] >= b[0] && m[0] <= b[2] && m[1] >= b[1] && m[1] <= b[3]) return zn;
    return (r.k === 'track' || r.k === 'unclassified') && Math.hypot(m[0] - CORE[0], m[1] - CORE[1]) > 900 ? 'diseminado' : null;
  });
}

// ───────────────────────── construcción ─────────────────────────
const DRIVE =new Set(['residential', 'tertiary', 'secondary', 'primary', 'service', 'unclassified', 'living_street', 'pedestrian']);
const CORE = [40, 0], CORE_R = 210;   // casco histórico (mismo centro que el adoquinado de terrain.js)

/**
 * @param o { town, gh, half, inBuilding(x,z,margin), trees: [[x,z]], tGrid (Grid de props.js), roadHalfWidth }
 * @returns { group, lampPositions, counts, update(x,z) }
 */
export function buildStreet(o) {
  const t0 = performance.now();
  const { town, gh, half, inBuilding, tGrid, roadHalfWidth } = o;
  const group = new THREE.Group(); group.name = 'street';
  const inBounds = (x, z, m = 0) => Math.abs(x) <= half - m && Math.abs(z) <= half - m;
  const core = (x, z) => Math.hypot(x - CORE[0], z - CORE[1]) < CORE_R;

  // ── índices ──
  const roadway = (town.roadway || []).map(r => ({ ...r, bb: bbox(r.p) }));
  const inRoadway = polyIndex(roadway, 25);
  const rwEdges = edgeIndex(roadway.flatMap(r => [r.p, ...(r.h || [])]), 8);
  const parcels = (town.parcels || []).filter(q => q.p && q.p.length > 2).map(q => ({ p: q.p, bb: bbox(q.p) }));
  const inParcel = polyIndex(parcels, 20);
  const pEdges = edgeIndex(parcels.map(q => q.p), 8);
  const parts = [];
  for (const b of town.buildings || []) for (const pa of b.parts || []) if (pa.f > 0 && pa.p?.length > 2) parts.push({ p: pa.p, bb: bbox(pa.p), top: (b.g1 ?? 0) + pa.f * 3.1, g1: b.g1 ?? 0, f: pa.f });
  const partAt = polyIndex(parts, 16);
  // anclaje en fachada sin chocar con balcones/rejas: src/systems/facade3d.js pone un hueco centrado en
  // cada módulo completo de 3.6 m medido desde el inicio del anillo (u acumulada), así que los entrepaños
  // entre módulos y los tramos parciales de los extremos quedan libres.
  const MOD = 3.6;
  const edgesOf = part => {
    if (part.E) return part.E;
    let u = 0; part.E = [];
    for (let i = 0, n = part.p.length; i < n; i++) {
      const a = part.p[i], c = part.p[(i + 1) % n], len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 0.02) continue;
      part.E.push({ a, c, len, u0: u }); u += len;
    }
    return part.E;
  };
  // (x,z) sobre la fachada, n = normal hacia la fachada; devuelve punto libre {x,z,part} o null
  const wallMount = (x, z, nx, nz, halfW = 0.3, maxShift = 2.2) => {
    const part = partAt(x + nx * 0.3, z + nz * 0.3); if (!part) return null;
    let best = null;
    for (const e of edgesOf(part)) {
      const ex = (e.c[0] - e.a[0]) / e.len, ez = (e.c[1] - e.a[1]) / e.len;
      const t = (x - e.a[0]) * ex + (z - e.a[1]) * ez, d = Math.abs((x - e.a[0]) * ez - (z - e.a[1]) * ex);
      if (t < -0.2 || t > e.len + 0.2 || d > 0.3) continue;
      if (!best || d < best.d) best = { e, t, d, ex, ez };
    }
    if (!best) return null;
    const { e, t, ex, ez } = best;
    const k0 = Math.ceil((e.u0 - 0.05) / MOD), k1 = Math.floor((e.u0 + e.len + 0.05) / MOD) - 1;
    const free = tt => { if (tt < halfW + 0.15 || tt > e.len - halfW - 0.15) return false; for (let k = k0; k <= k1; k++) if (Math.abs((k + 0.5) * MOD - e.u0 - tt) < 1.05 + halfW) return false; return true; };
    const cand = [t, Math.round((e.u0 + t) / MOD) * MOD - e.u0, halfW + 0.2, e.len - halfW - 0.2];
    for (let k = k0; k <= k1 + 1; k++) cand.push(k * MOD - e.u0);
    let bt = null;
    for (const c of cand) if (free(c) && Math.abs(c - t) <= maxShift && (bt == null || Math.abs(c - t) < Math.abs(bt - t))) bt = c;
    if (bt == null) return null;
    return { x: e.a[0] + ex * bt, z: e.a[1] + ez * bt, part, top: part.top + 0.25 };
  };
  const bEdges = edgeIndex(parts.map(q => q.p), 8);
  const areas = (town.areas || []).filter(a => a.p?.length > 2).map(a => ({ ...a, bb: bbox(a.p) }));
  const areaAt = polyIndex(areas, 25);
  const fountains = areas.filter(a => a.k === 'fountain').map(a => { const c = centroid(a.p); return [c[0], c[1], Math.max(...a.p.map(q => Math.hypot(q[0] - c[0], q[1] - c[1])))]; });

  // isletas: huecos de la calzada sin parcelas ni edificios que son la isleta central de una glorieta (casi
  // circulares), isletas de encauzamiento (pequeñas) o medianas (estrechas). Ahí no va mobiliario.
  const islands = [], rbouts = [];
  for (const r of roadway) for (const h of r.h || []) {
    const A = areaOf(h); if (A > 9000 || A < 0.5) continue;
    let P = 0; for (let i = 0; i < h.length; i++) { const q = h[(i + 1) % h.length]; P += Math.hypot(q[0] - h[i][0], q[1] - h[i][1]); }
    const comp = 4 * Math.PI * A / (P * P), meanW = 2 * A / P, c = centroid(h);
    const probes = [c, ...[0, 0.25, 0.5, 0.75].map(f => { const q = h[Math.floor(f * h.length)]; return [(q[0] + c[0]) / 2, (q[1] + c[1]) / 2]; })];
    if (probes.some(([x, z]) => pip(x, z, h) && (partAt(x, z) || (comp < 0.9 && inParcel(x, z))))) continue;   // glorieta casi redonda: la parcela que la pisa es un error catastral
    const isRb = comp > 0.75 && A > 30;
    if (!isRb && A > 900 && meanW > 6) continue;
    islands.push({ p: h, bb: bbox(h) });
    if (isRb) rbouts.push([c[0], c[1], Math.sqrt(A / Math.PI)]);
  }
  const islandAt = polyIndex(islands, 25);
  // ¿a menos de d del borde de una glorieta? (sin contenedores en su contorno)
  const nearRoundabout = (x, z, d) => rbouts.some(([cx, cz, R]) => Math.abs(x - cx) < R + d && Math.abs(z - cz) < R + d && Math.hypot(x - cx, z - cz) < R + d);
  // tapias, setos y vallas de OSM (líneas)
  const wallEdges = edgeIndex((town.walls || []).flatMap(w => (w.p || []).slice(1).map((q, i) => [w.p[i], q])), 8);

  const occ = new Occ(4);
  for (const f of fountains) occ.add(f[0], f[1], f[2] + 1.2);
  // punto libre sobre acera/plaza: fuera de calzada (con margen), de isletas, edificios y parcelas, y separado
  // edgeM de los linderos (donde van las tapias) y de las tapias/setos de OSM
  const okSpot = (x, z, r, roadM = 0.25, bldM = 0.3, edgeM = Math.min(0.12 + r * 0.45, 0.6)) => inBounds(x, z, 1) && !inRoadway(x, z) && rwEdges.dist(x, z, roadM + 0.01) > roadM
    && !islandAt(x, z) && !inBuilding(x, z, bldM) && !inParcel(x, z) && occ.free(x, z, r)
    && (edgeM <= 0 || (pEdges.dist(x, z, edgeM + 0.01) > edgeM && wallEdges.dist(x, z, edgeM + 0.01) > edgeM));

  // nodos de cruce
  // mismos índices que town.roads (y que las fichas: SPEC.byRoad[ri]); las vías vaciadas (fuera del término,
  // sin puntos) se quedan como huecos sin muestras. Antes se filtraban y todas las fichas de detrás del
  // primer hueco caían en la vía equivocada.
  const roads = (town.roads || []).map(r => (r.p?.length > 1 ? r : { ...r, k: r.k === 'fuera' ? r.k : 'fuera', p: [] }));
  const nk = p => Math.round(p[0] * 2) + ',' + Math.round(p[1] * 2);
  const nodeRoads = new Map();
  roads.forEach((r, ri) => { if (!DRIVE.has(r.k)) return; for (const p of r.p) { const k = nk(p); let s = nodeRoads.get(k); if (!s) nodeRoads.set(k, s = new Set()); s.add(ri); } });
  const jOcc = new Occ(20);
  const junctions = [];
  for (const [k, s] of nodeRoads) if (s.size > 1) { const [a, b] = k.split(',').map(v => v / 2); junctions.push([a, b, s]); jOcc.add(a, b, 0); }
  const crossOcc = new Occ(20);
  for (const p of town.pois || []) if (p.k === 'crossing') crossOcc.add(p.p[0], p.p[1], 0);

  // ── muestreo de las calles: bordillo y línea de fachada a cada lado ──
  const STEP = 2.5;
  const samples = [];   // por vía: [{x,z,dx,dz,s, side:[{curb,fac,bfac}x2]}]
  roads.forEach((r, ri) => {
    const list = [];
    samples[ri] = list;
    if (!DRIVE.has(r.k) && r.k !== 'track') return;
    let acc = 0, next = STEP / 2;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1], L = Math.hypot(bx - ax, bz - az);
      if (L < 1e-3) continue;
      const dx = (bx - ax) / L, dz = (bz - az) / L;
      while (next <= acc + L) {
        const t = next - acc, x = ax + dx * t, z = az + dz * t; next += STEP;
        if (!inBounds(x, z, 2)) continue;
        const onRw = !!inRoadway(x, z), side = [];
        for (const sd of [1, -1]) {
          const nx = -dz * sd, nz = dx * sd;
          const curb = onRw ? rwEdges.ray(x, z, nx, nz, 16) : null;
          const bfac = bEdges.ray(x, z, nx, nz, 30);
          const fac = Math.min(pEdges.ray(x, z, nx, nz, 30), bfac);
          side.push({ sd, nx, nz, curb: curb != null && curb < 16 ? curb : null, fac, bfac });
        }
        list.push({ x, z, dx, dz, s: next - STEP, side, W: side[0].fac + side[1].fac });
      }
      acc += L;
    }
  });
  const hwOf = r => roadHalfWidth(r);
  // punto en la acera a `off` m del bordillo (o del borde supuesto si no hay calzada catastral)
  const sidewalkPt = (smp, sd, off, r) => {
    const S = smp.side[sd === 1 ? 0 : 1];
    const c = S.curb ?? hwOf(r) + 0.3;
    return { x: smp.x + S.nx * (c + off), z: smp.z + S.nz * (c + off), w: S.fac - c, S, c };
  };

  // ── conjuntos ──
  const matMetal = M.streetMaterial();
  const matMatte = M.streetMaterial({ roughness: 0.85, metalness: 0 });
  const matFlat = M.streetMaterial({ roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const fern = M.geoFernandina(), bac = M.geoBaculo(9), wall = M.geoFarolPared();
  const sets = {
    fernandina: new CellSet('fernandina', fern.geo, matMetal, { r1: 150 }),
    baculo: new CellSet('baculo', bac.geo, matMetal, { r1: 170 }),
    farolPared: new CellSet('farol-pared', wall.geo, matMetal, { r1: 110 }),
    farolLejos: new CellSet('farol-lejos', M.geoFarolLejos(), matMetal, { r0: 150, r1: 520, cast: false }),
    farolLejosLed: new CellSet('farol-lejos-led', M.geoFarolLejos(true), matMetal, { r0: 150, r1: 520, cast: false }),
    halo: new CellSet('halo', M.geoHalo(), HALO_MAT, { r1: 560, cast: false }),
    banco: new CellSet('banco', M.geoBanco(), matMatte, { r1: 110 }),
    papelera: new CellSet('papelera', M.geoPapelera(), matMetal, { r1: 85 }).small(),
    bolardo: new CellSet('bolardo', M.geoBolardo(), matMetal, { r1: 75 }).small(),
    pilona: new CellSet('pilona', M.geoPilona(), matMetal, { r1: 75 }).small(),
    contenedor: new CellSet('contenedor', M.geoContenedor(), matMatte, { r1: 140 }),
    soterrado: new CellSet('soterrado', M.geoSoterrado(), matMatte, { r1: 120 }),
    alcorque: new CellSet('alcorque', M.geoAlcorque(1.2).geo(), matFlat, { r1: 90, cast: false }),
  };
  const solid = new DynMerged('street-fijos', matMetal, { r1: 260, cast: true }), flat = new DynMerged('street-suelo', matFlat, { r1: 110, cast: false });
  const lampPositions = [];
  const counts = {};
  const debug = {};
  const inc = k => { counts[k] = (counts[k] || 0) + 1; if (lastPut) (debug[k] ||= []).push(lastPut); };
  const cnt = k => { counts[k] = (counts[k] || 0) + 1; };
  const lampOcc = new Occ(12);
  // luz de cada farola (ambience.js) y su halo nocturno: LED de columnas, báculos y postes en blanco neutro;
  // faroles clásicos (fernandinas, de pared, de villa) en cálido
  const addLampLights = (lights, x, y, z, yaw, led = false, hs = 1) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (const [lx, ly, lz] of lights) {
      const px = x + lx * c + lz * s, py = y + ly, pz = z - lx * s + lz * c;
      lampPositions.push([px, py, pz]);
      sets.halo.add(px, py, pz, 0, (led ? 2.4 : 1.7) * hs, 1, led ? HALO_LED : HALO_WARM);
    }
  };

  // ════════════════ 1. SEÑALES ════════════════
  const G = {
    stop: M.geoSenal('stop', 0.6).geo(), ceda: M.geoSenal('ceda', 0.8).geo(), peatones: M.geoSenal('cuadrada', 0.6).geo(),
    prohibida: M.geoSenal('circular', 0.6).geo(), prohibidaPared: M.geoSenalBandera('circular', 0.5).geo(), espejo: M.geoEspejo().geo(),
    glorieta: M.geoSenalGlorieta().geo(),
  };
  // vía y segmento más cercanos a un punto
  const segGrid = new Map(), SG = 16;
  roads.forEach((r, ri) => {
    if (!DRIVE.has(r.k)) return;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1];
      for (let gi = Math.floor(Math.min(ax, bx) / SG); gi <= Math.floor(Math.max(ax, bx) / SG); gi++) for (let gj = Math.floor(Math.min(az, bz) / SG); gj <= Math.floor(Math.max(az, bz) / SG); gj++) {
        const k = key(gi, gj); let L = segGrid.get(k); if (!L) segGrid.set(k, L = []); L.push([ri, i]);
      }
    }
  });
  const nearestRoad = (x, z, maxD = 12) => {
    let best = null;
    for (let gi = Math.floor((x - maxD) / SG); gi <= Math.floor((x + maxD) / SG); gi++) for (let gj = Math.floor((z - maxD) / SG); gj <= Math.floor((z + maxD) / SG); gj++) {
      const L = segGrid.get(key(gi, gj)); if (!L) continue;
      for (const [ri, i] of L) {
        const r = roads[ri], [ax, az] = r.p[i], [bx, bz] = r.p[i + 1], ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez || 1e-9;
        let t = ((x - ax) * ex + (z - az) * ez) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(ax + ex * t - x, az + ez * t - z);
        if (d < maxD && (!best || d < best.d)) { const L2 = Math.sqrt(l2); best = { d, ri, i, t, dx: ex / L2, dz: ez / L2, px: ax + ex * t, pz: az + ez * t }; }
      }
    }
    return best;
  };
  // ════════════════ 0. ARBOLADO DE ALINEACIÓN SEGÚN LAS FICHAS DE CALLE ════════════════
  // Los árboles detectados (trees.json) mandan en la posición; la ficha fija la especie de los que están en la
  // acera de esa calle, saca a su jardín los de las calles que no tienen arbolado (son copas de jardín que
  // vuelan sobre la acera) y, con treeSpacing, rellena los huecos de la alineación.
  const SPEC = streetSpecs(town);
  const specOf = SPEC.specOf;
  const recs = o.treeRecs || [];
  const pickSp = (sp, x, z) => sp.species[sp.species.length > 1 ? Math.floor(h2(x, z, 55) * sp.species.length) : 0];
  // al jardín más cercano (copa de jardín que vuela sobre la acera) o fuera
  const toGarden = t => {
    let to = null;
    for (let d = 0.8; d <= 5 && !to; d += 0.6) for (let a = 0; a < 12; a++) {
      const x = t.x + Math.cos(a * Math.PI / 6) * d, z = t.z + Math.sin(a * Math.PI / 6) * d;
      if (inParcel(x, z) && !inBuilding(x, z, 0.5) && pEdges.dist(x, z, 0.7) > 0.6) { to = [x, z]; break; }
    }
    if (to) { t.x = to[0]; t.z = to[1]; t.y = gh(to[0], to[1]) - 0.06; tGrid.addPoint(to[0], to[1]); cnt('arbolesAlJardin'); }
    else { t.drop = true; cnt('arbolesQuitados'); }
  };
  const treeSideOf = new Map();    // vía con arbolado a un solo lado → lado (1 | -1) con más árboles detectados
  if (SPEC.count && recs.length && o.retype) {
    const oneSide = [];
    for (const t of recs) {
      if (!inBounds(t.x, t.z, 1) || inParcel(t.x, t.z) || partAt(t.x, t.z)) continue;
      const ar = areaAt(t.x, t.z); if (ar && ar.k !== 'plaza') continue;       // parques y jardines: su propio arbolado
      if (ar && /andaluc/i.test(ar.n || '')) continue;                          // Plaza de Andalucía: naranjos (props.js)
      const n = nearestRoad(t.x, t.z, 14); if (!n) continue;
      const r = roads[n.ri]; if (n.d > hwOf(r) + 7) continue;
      const sp = specOf(n.ri, t.x, t.z); if (!sp) continue;
      if (sp.noTrees && !ar) { toGarden(t); continue; }
      if (sp.species) { o.retype(t, pickSp(sp, t.x, t.z), sp.young); cnt('arbolesSegunCalle'); }
      if (sp.treeSide === 'un_lado' && !ar) {
        const sd = (t.x - n.px) * -n.dz + (t.z - n.pz) * n.dx >= 0 ? 1 : -1;
        oneSide.push([t, n.ri, sd]); treeSideOf.set(n.ri, (treeSideOf.get(n.ri) || 0) + sd);
      }
    }
    // la acera sin arbolado: lo que se detectó en ella son copas de los jardines
    for (const [t, ri, sd] of oneSide) if (sd !== ((treeSideOf.get(ri) || 1) >= 0 ? 1 : -1)) toGarden(t);
  }
  if (SPEC.count && recs.length && o.retype) {
    // huecos de la alineación
    if (o.addTree) roads.forEach((r, ri) => {
      const list = samples[ri]; if (!list?.length || !SPEC.byRoad[ri]) return;
      const next = [list[0].s + 4, list[0].s + 4];
      for (const smp of list) {
        const sp = specOf(ri, smp.x, smp.z); if (!sp?.species || !sp.treeSpacing || sp.noTrees) continue;
        const one = sp.treeSide === 'un_lado' ? (treeSideOf.has(ri) ? (treeSideOf.get(ri) >= 0 ? 1 : -1) : h2(r.p[0][0], r.p[0][1], 56) < 0.5 ? 1 : -1) : 0;
        for (const sd of [1, -1]) {
          const k = sd === 1 ? 0 : 1;
          if ((one && sd !== one) || smp.s < next[k]) continue;
          const P = sidewalkPt(smp, sd, 0.65, r);
          if (P.S.curb == null || P.w < 1.7 || jOcc.near(smp.x, smp.z, 6) || crossOcc.near(P.x, P.z, 3)) continue;
          if (tGrid.near(P.x, P.z, sp.treeSpacing * 0.6)) { next[k] = smp.s + sp.treeSpacing * 0.5; continue; }
          if (!okSpot(P.x, P.z, 0.5, 0.3, 0.6)) continue;
          o.addTree(pickSp(sp, P.x, P.z), P.x, P.z, 0, sp.young); cnt('arbolesRelleno');
          next[k] = smp.s + sp.treeSpacing;
        }
      }
    });
  }
  // árboles definitivos: ocupan su sitio en la acera
  const treePts = recs.length ? recs.filter(t => !t.drop).map(t => [t.x, t.z]) : o.trees;
  for (const t of treePts) occ.add(t[0], t[1], 0.45);

  // poste de señal a la derecha del sentido de marcha (dx,dz), en (x,z) del eje; la placa mira a los que llegan
  const placeSign = (geo, x, z, dx, dz, kind) => {
    const rx = -dz, rz = dx;   // derecha
    const onRw = !!inRoadway(x, z);
    const curb = onRw ? rwEdges.ray(x, z, rx, rz, 14) : null;
    for (const along of [0, -1.2, 1.2, -2.4, 2.4]) {
      for (const off of [0.35, 0.6, 0.9]) {
        const c = curb != null && curb < 14 ? curb : 3;
        const px = x + rx * (c + off) + dx * along, pz = z + rz * (c + off) + dz * along;
        if (!okSpot(px, pz, 0.25, 0.2, 0.25)) continue;
        solid.put(geo, px, gh(px, pz) - 0.05, pz, Math.atan2(-dx, -dz));
        occ.add(px, pz, 0.3); inc(kind); return true;
      }
    }
    return false;
  };
  for (const poi of town.pois || []) {
    if (poi.k !== 'stop' && poi.k !== 'give_way') continue;
    const [x, z] = poi.p; if (!inBounds(x, z, 2)) continue;
    const n = nearestRoad(x, z, 8); if (!n) continue;
    const r = roads[n.ri];
    // sentido de marcha: hacia el cruce más próximo de la vía (el nodo stop/ceda está justo antes)
    let bestJ = null;
    r.p.forEach((q, vi) => { const s = nodeRoads.get(nk(q)); if (s && s.size > 1) { const d = Math.hypot(q[0] - x, q[1] - z); if (!bestJ || d < bestJ.d) bestJ = { d, vi }; } });
    let dx = n.dx, dz = n.dz;
    if (bestJ && bestJ.vi <= n.i) { dx = -dx; dz = -dz; }
    if (bestJ && bestJ.d > 0.5) { const q = r.p[bestJ.vi]; const l = Math.hypot(q[0] - x, q[1] - z); dx = (q[0] - x) / l; dz = (q[1] - z) / l; }
    placeSign(poi.k === 'stop' ? G.stop : G.ceda, n.px - dx * 1.5, n.pz - dz * 1.5, dx, dz, poi.k === 'stop' ? 'stop' : 'cedaPaso');
  }
  // entradas de glorieta: R-402 + R-1 a la derecha, unos 9 m antes del anillo (no en las salidas de sentido único)
  for (const [cx, cz, R] of rbouts) {
    if (R < 4 || !inBounds(cx, cz, 2)) continue;
    roads.forEach((r, ri) => {
      if (!DRIVE.has(r.k) || r.k === 'service' || r.k === 'pedestrian' || r.p.length < 2) return;
      for (const end of [0, r.p.length - 1]) {
        const E = r.p[end], d = Math.hypot(E[0] - cx, E[1] - cz);
        if (d < R + 1 || d > R + 10) continue;
        if (r.ow && ((end === 0) === (r.ow === 1))) continue;                 // sentido único que sale de la glorieta
        // punto del eje 9 m antes del anillo
        let B = null, acc = 0;
        for (let i = end, st = end === 0 ? 1 : -1; i + st >= 0 && i + st < r.p.length; i += st) {
          const a = r.p[i], b = r.p[i + st], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (acc + L >= 9) { const t = (9 - acc) / (L || 1); B = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; break; }
          acc += L;
        }
        if (!B || Math.hypot(B[0] - cx, B[1] - cz) < d + 4) continue;     // tramo del propio anillo
        const l = Math.hypot(E[0] - B[0], E[1] - B[1]) || 1;
        placeSign(G.glorieta, B[0], B[1], (E[0] - B[0]) / l, (E[1] - B[1]) / l, 'entradaGlorieta');
      }
    });
  }
  // pasos de peatones: S-13 a cada lado (60 %) y pilonas flanqueando el rebaje
  const crossings = [];
  for (const poi of town.pois || []) {
    if (poi.k !== 'crossing') continue;
    const [x, z] = poi.p; if (!inBounds(x, z, 2)) continue;
    const n = nearestRoad(x, z, 6); if (!n) continue;
    crossings.push(n);
    if (h2(x, z, 301) < 0.6) {
      placeSign(G.peatones, n.px - n.dx * 1.0, n.pz - n.dz * 1.0, n.dx, n.dz, 'pasoPeatones');
      placeSign(G.peatones, n.px + n.dx * 1.0, n.pz + n.dz * 1.0, -n.dx, -n.dz, 'pasoPeatones');
    }
  }
  // dirección prohibida al final de cada vía de sentido único que desemboca en otra calle
  roads.forEach((r, ri) => {
    if (!r.ow || !DRIVE.has(r.k)) return;
    const pts = r.ow === -1 ? [...r.p].reverse() : r.p;
    const E = pts[pts.length - 1], P = pts[pts.length - 2];
    const s = nodeRoads.get(nk(E)); if (!s || s.size < 2) return;
    // continuación de la misma calle en el mismo sentido: no hay señal
    for (const j of s) {
      if (j === ri) continue; const q = roads[j];
      if (q.ow && q.n === r.n && nk(q.ow === -1 ? q.p[q.p.length - 1] : q.p[0]) === nk(E)) return;
    }
    let dx = E[0] - P[0], dz = E[1] - P[1]; const L = Math.hypot(dx, dz); if (L < 3) return; dx /= L; dz /= L;
    // quien intentase entrar circula en -d: su derecha es (dz,-dx)
    const ex = -dx, ez = -dz, x = E[0] - dx * Math.min(5, L * 0.5), z = E[1] - dz * Math.min(5, L * 0.5);
    if (!inBounds(x, z, 2)) return;
    const rx = -ez, rz = ex;
    const fac = Math.min(pEdges.ray(x, z, rx, rz, 20), bEdges.ray(x, z, rx, rz, 20));
    const curb = inRoadway(x, z) ? rwEdges.ray(x, z, rx, rz, 14) : null;
    if (curb != null && curb < 14 && fac - curb >= 1.1) { if (placeSign(G.prohibida, x, z, ex, ez, 'direccionProhibida')) return; }
    // calle estrecha: placa en la fachada
    const bf = bEdges.ray(x, z, rx, rz, 12);
    if (bf < 12 && Math.abs(bf - fac) < 0.6) {
      const W = wallMount(x + rx * bf, z + rz * bf, rx, rz, 0.2, 3); if (!W) return;
      const px = W.x - rx * 0.01, pz = W.z - rz * 0.01, y = gh(px, pz) + 2.7;
      if (W.top > y + 0.4) { solid.put(G.prohibidaPared, px, y, pz, Math.atan2(-rx, -rz)); inc('direccionProhibida'); }
    }
  });

  // espejos convexos en cruces en T ciegos de calles estrechas
  let nMirror = 0;
  for (const [jx, jz, s] of junctions) {
    if (!inBounds(jx, jz, 4) || s.size < 2 || h2(jx, jz, 401) > 0.55) continue;
    for (const ri of s) {
      const r = roads[ri], k0 = nk(r.p[0]), k1 = nk(r.p[r.p.length - 1]), kj = nk([jx, jz]);
      if (k0 !== kj && k1 !== kj) continue;   // la calle menor termina aquí
      const passes = [...s].some(j => j !== ri && nk(roads[j].p[0]) !== kj && nk(roads[j].p[roads[j].p.length - 1]) !== kj);
      if (!passes) continue;
      const P = k1 === kj ? r.p[r.p.length - 2] : r.p[1];
      let dx = jx - P[0], dz = jz - P[1]; const L = Math.hypot(dx, dz); if (L < 4) continue; dx /= L; dz /= L;
      // anchura de la calle menor a 6 m de la boca
      const mx = jx - dx * 6, mz = jz - dz * 6;
      const W = Math.min(pEdges.ray(mx, mz, -dz, dx, 15), bEdges.ray(mx, mz, -dz, dx, 15)) + Math.min(pEdges.ray(mx, mz, dz, -dx, 15), bEdges.ray(mx, mz, dz, -dx, 15));
      if (W > 9) continue;
      const f = Math.min(pEdges.ray(jx, jz, dx, dz, 14), bEdges.ray(jx, jz, dx, dz, 14));
      if (f > 13) continue;
      const px = jx + dx * (f - 0.35), pz = jz + dz * (f - 0.35);
      if (!okSpot(px, pz, 0.25, 0.15, 0.15)) continue;
      solid.put(G.espejo, px, gh(px, pz) - 0.05, pz, Math.atan2(-dx, -dz));
      occ.add(px, pz, 0.3); nMirror++; inc('espejos'); break;
    }
  }

  // ════════════════ 2. FAROLAS ════════════════
  // farolas de las fichas de calle: farol «villa» (un conjunto por color) y poste del tendido con brazo
  // farol villa (por color de fuste/farol y altura), columna recta (altura y brazo) y poste del tendido
  // (hormigón o madera): un CellSet por variante, creado al primer uso
  const lampKinds = new Map();
  const lampSetFor = (kind, sp = {}) => {
    const color = kind === 'villa' ? sp.lampColor || '#18191b' : kind === 'poste' ? (sp.poles === 'madera' ? 'madera' : '') : '';
    const lant = kind === 'villa' ? sp.lanternColor || '' : '';
    const H = kind === 'villa' ? sp.lampH || 3.7 : kind === 'columna' ? sp.lampH || 8 : 8, arm = kind === 'columna' ? sp.lampArm ?? (H >= 7 ? 0.6 : 0) : 0;
    const k = [kind, color, lant, H, arm].join('|'); let L = lampKinds.get(k);
    if (!L) {
      const m = kind === 'villa' ? M.geoFarolVilla(H, color, lant || null) : kind === 'columna' ? M.geoColumna(H, arm) : M.geoPosteBrazo(8, color === 'madera');
      // los conjuntos «farolVilla*» los derriba el coche como una fernandina (src/systems/fisica.js); la columna
      // recta, también de chapa, va con ellos
      const name = (kind === 'villa' ? 'farolVilla' : kind === 'columna' ? 'farolVillaColumna' : 'posteFarola') + lampKinds.size;
      L = { m, kind, set: sets[name] = new CellSet(name, m.geo, matMetal, { r1: kind === 'villa' ? 150 : 175 }),
        far: kind === 'poste' ? (color === 'madera' ? '#6a5644' : '#a7a59c') : kind === 'columna' ? '#8f969b' : lant || color };
      lampKinds.set(k, L);
    }
    return L;
  };
  const posteChains = new Map();   // vía → postes con farola (llevan el tendido)
  const addPostLamp = (kind, x, z, yaw, sp, ri) => {
    const y = gh(x, z) - 0.03;
    if (kind === 'baculo') { sets.baculo.add(x, y, z, yaw); addLampLights(bac.lights, x, y, z, yaw, true, 1.2); sets.farolLejosLed.add(x, y, z, yaw, 1, 9.1, '#8f969b'); }
    else if (kind === 'villa' || kind === 'poste' || kind === 'columna') {
      const L = lampSetFor(kind, sp || {});
      const led = kind !== 'villa';
      L.set.add(x, y, z, yaw); addLampLights(L.m.lights, x, y, z, yaw, led, led ? Math.min(1.2, L.m.h / 7) : 1); (led ? sets.farolLejosLed : sets.farolLejos).add(x, y, z, yaw, 1, L.m.h, L.far);
      // choque con el coche: el poste del tendido va como poste fijo del índice de depuración (fisica.js)
      if (kind === 'poste') (debug.postesMadera ||= []).push([x, z, yaw]);
      if (kind === 'poste' && ri != null) { let c = posteChains.get(ri); if (!c) posteChains.set(ri, c = []); c.push({ x, y, z, yaw, tips: L.m.wireTips }); }
      occ.add(x, z, 0.3); lampOcc.add(x, z, 0); inc(kind === 'villa' ? 'farolesVilla' : kind === 'columna' ? 'columnas' : 'postesFarola');
      return;
    }
    else { sets.fernandina.add(x, y, z, yaw); addLampLights(fern.lights, x, y, z, yaw); sets.farolLejos.add(x, y, z, yaw, 1, 4.5, '#1a1b1d'); }
    occ.add(x, z, 0.3); lampOcc.add(x, z, 0); inc(kind === 'baculo' ? 'baculos' : 'fernandinas');
  };
  // farola de pie en la acera del lado sd; true si cabe
  const LAMP_OFF = { baculo: 0.45, poste: 0.35, villa: 0.45, fernandina: 0.5, columna: 0.4 }, LAMP_W = { baculo: 1.15, poste: 0.9, villa: 1.0, fernandina: 1.0, columna: 0.9 };
  // sin acera (calles viejas y caminos): el poste o la columna van pegados a la tapia, en el borde de la calzada
  const tryPost = (kind, smp, sd, r, sp, ri) => {
    const S = smp.side[sd === 1 ? 0 : 1], P = sidewalkPt(smp, sd, LAMP_OFF[kind], r);
    if (P.w >= LAMP_W[kind] && okSpot(P.x, P.z, 0.35, 0.3, 0.45) && !tGrid.near(P.x, P.z, 1.8) && !crossOcc.near(P.x, P.z, 3)) {
      addPostLamp(kind, P.x, P.z, Math.atan2(-S.nx, -S.nz), sp, ri); return true;
    }
    return false;
  };
  const LAMP_SP = { fernandina: 20, villa: 22, baculo: 30, poste: 34, pared: 17, columna: 30 };
  const addWallLamp = (smp, S) => {
    if (S.bfac > 25 || S.bfac - S.fac > 0.5) return false;
    const W = wallMount(smp.x + S.nx * S.bfac, smp.z + S.nz * S.bfac, S.nx, S.nz, 0.25); if (!W) return false;
    const x = W.x - S.nx * 0.01, z = W.z - S.nz * 0.01;
    const g = gh(x, z), y = Math.min(g + 3.4, W.top - 1.15);
    if (y - g < 2.5 || lampOcc.near(x, z, 8)) return false;
    const yaw = Math.atan2(-S.nx, -S.nz);
    sets.farolPared.add(x, y, z, yaw); addLampLights(wall.lights, x, y, z, yaw);
    lampOcc.add(x, z, 0); inc('farolesPared');
    wallLamps.push([x, y, z]);
    return true;
  };
  const wallLamps = [];
  const GEN_RES = { lampH: 6, lampArm: 0.45 }, GEN_AVE = { lampH: 9, lampArm: 0.8 };
  roads.forEach((r, ri) => {
    const list = samples[ri]; if (!list?.length || ((r.k === 'service' || r.k === 'pedestrian' || r.k === 'track') && !SPEC.byRoad[ri]?.lamp)) return;   // vías de servicio con ficha (Avda. del Aljarafe) sí
    const avenue = (r.k === 'secondary' || r.k === 'tertiary' || r.k === 'primary');
    let side = h2(r.p[0][0], r.p[0][1], 40) < 0.5 ? 1 : -1;
    let next = list[0].s + 8 * h2(r.p[0][0], r.p[0][1], 41);
    // un_lado: el de la acera más ancha a lo largo de la vía
    let wa = 0, wb = 0;
    for (const smp of list) { wa += Math.min(6, smp.side[0].fac - (smp.side[0].curb ?? hwOf(r))); wb += Math.min(6, smp.side[1].fac - (smp.side[1].curb ?? hwOf(r))); }
    const fixedSide = wa >= wb ? 1 : -1;
    for (const smp of list) {
      if (smp.s < next) continue;
      const narrow = smp.W < 6.2;
      const sp = SPEC.byRoad[ri] && specOf(ri, smp.x, smp.z);
      if (sp?.lamp) {          // ficha de la calle: modelo, color, lado y separación observados
        if (sp.lamp === 'ninguno') continue;
        const kind = sp.lamp, SP = sp.lampSpacing || LAMP_SP[kind];
        if (lampOcc.near(smp.x, smp.z, SP * 0.55) || jOcc.near(smp.x, smp.z, 3.5)) continue;
        const mode = sp.lampSide || (kind === 'pared' ? 'fachada' : 'tresbolillo');
        const dirSide = sp.lampDir ? (smp.side[0].nx * sp.lampDir[0] + smp.side[0].nz * sp.lampDir[1] >= 0 ? 1 : -1) : fixedSide;
        const groups = mode === 'dos_lados' ? [[side, -side], [-side, side]] : mode === 'un_lado' ? [[dirSide]] : [[side, -side]];
        let placed = false;
        for (const alts of groups) {
          for (const sd of alts) {
            const S = smp.side[sd === 1 ? 0 : 1];
            if (kind !== 'pared' && mode !== 'fachada' && tryPost(kind, smp, sd, r, sp, ri)) { placed = true; break; }
            if ((kind === 'pared' || mode === 'fachada' || (narrow && !sp.zone)) && addWallLamp(smp, S)) { placed = true; break; }
          }
        }
        if (placed) { next = smp.s + SP; side = -side; }
        continue;
      }
      // regla genérica (vías sin ficha ni perfil de zona): fernandina y farol de pared solo en el casco; fuera,
      // columna recta galvanizada (alta con brazo en avenidas, de 6 m en las calles)
      const inCore = core(smp.x, smp.z);
      const kind = inCore ? 'fernandina' : 'columna', gsp = avenue && smp.W > 9 ? GEN_AVE : GEN_RES;
      const SP = inCore ? (narrow ? 15 : 18) : avenue && smp.W > 9 ? 32 : 28;
      if (lampOcc.near(smp.x, smp.z, SP * 0.55) || jOcc.near(smp.x, smp.z, 3.5)) continue;
      let placed = false;
      for (const sd of [side, -side]) {
        const S = smp.side[sd === 1 ? 0 : 1];
        if (!inCore) { if (tryPost('columna', smp, sd, r, gsp, ri)) { placed = true; break; } continue; }
        if (!narrow) {
          const P = sidewalkPt(smp, sd, 0.5, r);
          if (P.w >= 1.35 && okSpot(P.x, P.z, 0.35, 0.3, 0.45) && !tGrid.near(P.x, P.z, 1.8) && !crossOcc.near(P.x, P.z, 3)) {
            addPostLamp(kind, P.x, P.z, Math.atan2(-S.nx, -S.nz)); placed = true; break;
          }
        }
        if (addWallLamp(smp, S)) { placed = true; break; }
      }
      if (placed) { next = smp.s + SP; side = -side; }
    }
  });
  // plazas: fernandinas de 2–3 brazos en el interior y sencillas en el perímetro
  const brazos3 = M.geoFernandinaBrazos(3), brazos2 = M.geoFernandinaBrazos(2);
  const plazas = areas.filter(a => a.k === 'plaza');
  const PLAZA_COL = { lampH: 4.5, lampArm: 0 };
  for (const a of plazas) {
    const A = areaOf(a.p), [cx, cz] = centroid(a.p);
    const want = A > 1500 ? 2 : 1, old = core(cx, cz);   // fuera del casco: columnas de punta, no fernandinas
    if (!old) {
      let acc = 0, next = 6;
      for (let i = 0; i < a.p.length; i++) {
        const p0 = a.p[i], p1 = a.p[(i + 1) % a.p.length], L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); if (L < 0.1) continue;
        const dx = (p1[0] - p0[0]) / L, dz = (p1[1] - p0[1]) / L;
        while (next <= acc + L) {
          const t = next - acc; next += 3;
          let nx = -dz, nz = dx; const ex = p0[0] + dx * t, ez = p0[1] + dz * t;
          if (!pip(ex + nx * 0.8, ez + nz * 0.8, a.p)) { nx = -nx; nz = -nz; }
          const x = ex + nx * 0.9, z = ez + nz * 0.9;
          if (lampOcc.near(x, z, 16) || !okSpot(x, z, 0.4, 0.3, 1.0) || tGrid.near(x, z, 1.8)) continue;
          addPostLamp('columna', x, z, Math.atan2(nx, nz), PLAZA_COL); next += 14;
        }
        acc += L;
      }
      continue;
    }
    const cands = [];
    for (let i = 0; i < 40; i++) {
      const t = 0.25 + 0.5 * h2(cx, cz, 500 + i), q = a.p[Math.floor(h2(cx, cz, 600 + i) * a.p.length)];
      const x = cx + (q[0] - cx) * t, z = cz + (q[1] - cz) * t;
      if (!pip(x, z, a.p) || !okSpot(x, z, 1.2, 1.5, 2.5) || tGrid.near(x, z, 2.4)) continue;
      cands.push([x, z, Math.hypot(x - cx, z - cz)]);
    }
    cands.sort((p, q) => p[2] - q[2]);
    let n = 0;
    for (const [x, z] of cands) {
      if (n >= want || lampOcc.near(x, z, 12)) continue;
      const g = A > 900 ? brazos3 : brazos2, y = gh(x, z) - 0.03, yaw = h2(x, z, 7) * Math.PI;
      solid.put(g.geo, x, y, z, yaw); addLampLights(g.lights, x, y, z, yaw); sets.farolLejos.add(x, y, z, 0, 1.3, 4.9, '#1a1b1d');
      occ.add(x, z, 0.4); lampOcc.add(x, z, 0); n++; inc('fernandinasBrazos');
    }
    // perímetro (la Plaza de Andalucía real solo tiene la fernandina central y faroles de fachada)
    if (/andaluc/i.test(a.n || '')) continue;
    let acc = 0, next = 6;
    for (let i = 0; i < a.p.length; i++) {
      const p0 = a.p[i], p1 = a.p[(i + 1) % a.p.length], L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); if (L < 0.1) continue;
      const dx = (p1[0] - p0[0]) / L, dz = (p1[1] - p0[1]) / L;
      while (next <= acc + L) {
        const t = next - acc; next += 3;
        let nx = -dz, nz = dx; const ex = p0[0] + dx * t, ez = p0[1] + dz * t;
        if (!pip(ex + nx * 0.8, ez + nz * 0.8, a.p)) { nx = -nx; nz = -nz; }
        const x = ex + nx * 0.9, z = ez + nz * 0.9;
        if (lampOcc.near(x, z, 14) || !okSpot(x, z, 0.4, 0.3, 1.0) || tGrid.near(x, z, 1.8)) continue;
        addPostLamp('fernandina', x, z, Math.atan2(nx, nz)); next += 12;
      }
      acc += L;
    }
  }

  // ════════════════ 3. MOBILIARIO ════════════════
  // paradas de autobús con marquesina, papelera
  const marquesina = M.geoMarquesina();
  for (const poi of town.pois || []) {
    if (poi.k !== 'bus_stop') continue;
    const n = nearestRoad(poi.p[0], poi.p[1], 30); if (!n) continue;
    let done = false;
    for (const sd of [1, -1]) {
      const rx = -n.dz * sd, rz = n.dx * sd;
      const curb = inRoadway(n.px, n.pz) ? rwEdges.ray(n.px, n.pz, rx, rz, 14) : roadHalfWidth(roads[n.ri]);
      const fac = Math.min(pEdges.ray(n.px, n.pz, rx, rz, 30), bEdges.ray(n.px, n.pz, rx, rz, 30));
      // ¿en qué lado está el nodo?
      const pref = ((poi.p[0] - n.px) * rx + (poi.p[1] - n.pz) * rz) >= 0;
      if (!pref && sd === 1 && n.d > 0.5) continue;
      if (fac - curb < 2.2 && sd === 1) continue;
      const off = Math.min(1.25, Math.max(0.95, (fac - curb) / 2));
      const x = n.px + rx * (curb + off), z = n.pz + rz * (curb + off);
      if (inBuilding(x, z, 0.8) || inRoadway(x, z) || islandAt(x, z) || inParcel(x, z) || !occ.free(x, z, 0.9)) continue;
      const yaw = Math.atan2(-rx, -rz);
      solid.put(marquesina, x, gh(x, z), z, yaw);
      for (let k = -2.2; k <= 2.6; k += 0.8) occ.add(x + n.dx * k, z + n.dz * k, 1.0);
      const c = Math.cos(yaw), s = Math.sin(yaw), wx = -2.5, wz = -0.2;   // papelera junto al lateral
      const px = x + wx * c + wz * s, pz = z - wx * s + wz * c;
      if (!inRoadway(px, pz) && !inBuilding(px, pz, 0.2) && !inParcel(px, pz)) { sets.papelera.add(px, gh(px, pz), pz, yaw); inc('papeleras'); }
      lastPut = [px, pz, yaw]; inc('paradas'); done = true; break;
    }
    if (!done) inc('paradasSinSitio');
  }

  // bancos: plazas y parques (perímetro mirando al centro / dispersos)
  const benches = [];
  const addBench = (x, z, yaw) => {
    if (!okSpot(x, z, 1.0, 0.8, 0.9) || tGrid.near(x, z, 1.4)) return false;
    sets.banco.add(x, gh(x, z), z, yaw); occ.add(x, z, 1.0); benches.push([x, z, yaw]); inc('bancos'); return true;
  };
  for (const a of areas) {
    if (!inBounds(...centroid(a.p))) continue;
    if ((a.k === 'plaza' && /andaluc/i.test(a.n || ''))) continue;   // sus bancos de fundición van en landmarks.js
    if (a.k === 'plaza' || a.k === 'playground') {
      const [cx, cz] = centroid(a.p), step = a.k === 'plaza' ? 9 : 8;
      let next = step * 0.5, acc = 0;
      for (let i = 0; i < a.p.length; i++) {
        const a0 = a.p[i], a1 = a.p[(i + 1) % a.p.length], len = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]); if (len < 1e-6) continue;
        const dx = (a1[0] - a0[0]) / len, dz = (a1[1] - a0[1]) / len;
        while (next <= acc + len) {
          const t = next - acc, ex = a0[0] + dx * t, ez = a0[1] + dz * t;
          let nx = -dz, nz = dx; if (nx * (cx - ex) + nz * (cz - ez) < 0) { nx = -nx; nz = -nz; }
          let ok = false;
          for (const d of [2.0, 2.8, 3.6]) { const x = ex + nx * d, z = ez + nz * d; if (pip(x, z, a.p) && addBench(x, z, Math.atan2(nx, nz))) { ok = true; break; } }
          next += ok ? step : 2;
        }
        acc += len;
      }
    } else if (a.k === 'park' || a.k === 'garden') {
      const b = a.bb, sp = 19;
      for (let gx = Math.ceil(Math.max(b[0], -half) / sp); gx * sp <= Math.min(b[2], half); gx++) for (let gz = Math.ceil(Math.max(b[1], -half) / sp); gz * sp <= Math.min(b[3], half); gz++) {
        const cx = gx * sp, cz = gz * sp; if (h2(cx, cz, 60) > 0.6) continue;
        const x = cx + (h2(cx, cz, 61) - 0.5) * sp * 0.7, z = cz + (h2(cx, cz, 62) - 0.5) * sp * 0.7;
        if (pip(x, z, a.p)) addBench(x, z, Math.floor(h2(cx, cz, 63) * 8) * (Math.PI / 4));
      }
    }
  }
  // papeleras junto a la mitad de los bancos
  for (const [x, z, yaw] of benches) {
    if (h2(x, z, 70) > 0.5) continue;
    const c = Math.cos(yaw), s = Math.sin(yaw), sx = h2(x, z, 71) < 0.5 ? -1 : 1;
    const px = x + sx * 1.35 * c, pz = z - sx * 1.35 * s;
    if (okSpot(px, pz, 0.25, 0.3, 0.3)) { sets.papelera.add(px, gh(px, pz), pz, yaw + Math.PI); occ.add(px, pz, 0.25); inc('papeleras'); }
  }

  // elementos singulares de las plazas: buzón de Correos, fuente de beber, maceteros, bolardos de borde
  const buzon = M.geoBuzon(), fuente = M.geoFuenteBeber();
  const th = (town.pois || []).find(p => p.k === 'townhall');
  const spotInArea = (a, r, seed, prefer, bldM = 1.0) => {
    let best = null;
    for (let i = 0; i < 80; i++) {
      const b = a.bb, x = b[0] + (b[2] - b[0]) * h2(b[0], b[1], seed + i * 2), z = b[1] + (b[3] - b[1]) * h2(b[2], b[3], seed + i * 2 + 1);
      if (!pip(x, z, a.p) || !okSpot(x, z, r, 0.4, bldM) || tGrid.near(x, z, 1.2)) continue;
      const sc = prefer ? prefer(x, z) : 0;
      if (!best || sc < best[2]) best = [x, z, sc];
    }
    return best;
  };
  const andalucia = plazas.find(a => /andaluc/i.test(a.n || ''));
  const inAndP = (x, z) => !!andalucia && pip(x, z, andalucia.p);   // Plaza de Andalucía: sin bolardos ni pilonas (Street View)
  if (andalucia) {
    // buzón: borde de la plaza hacia la calle, cerca del Ayuntamiento
    const b = spotInArea(andalucia, 0.4, 900, (x, z) => rwEdges.dist(x, z, 8) + (th ? 0.25 * Math.hypot(x - th.p[0], z - th.p[1]) : 0));
    if (b) {
      const n = nearestRoad(b[0], b[1], 40); let yaw = 0;
      if (n) { yaw = Math.atan2(b[0] - n.px, b[1] - n.pz) + Math.PI; }
      solid.put(buzon, b[0], gh(b[0], b[1]) - 0.02, b[1], yaw); occ.add(b[0], b[1], 0.6); inc('buzon');
    }
    const f = spotInArea(andalucia, 0.5, 950, (x, z) => -rwEdges.dist(x, z, 10) + (fountains[0] ? 0.3 * Math.abs(Math.hypot(x - fountains[0][0], z - fountains[0][1]) - 7) : 0));
    if (f) { solid.put(fuente, f[0], gh(f[0], f[1]) - 0.02, f[1], h2(f[0], f[1], 3) * 6.28); occ.add(f[0], f[1], 0.6); inc('fuentesBeber'); }
  }
  for (const a of areas) {
    if (!['park', 'playground'].includes(a.k) || !inBounds(...centroid(a.p)) || areaOf(a.p) < 400) continue;
    if (h2(...centroid(a.p), 960) > 0.7) continue;
    const f = spotInArea(a, 0.5, 970, null); if (f) { solid.put(fuente, f[0], gh(f[0], f[1]) - 0.02, f[1], h2(f[0], f[1], 3) * 6.28); occ.add(f[0], f[1], 0.6); inc('fuentesBeber'); }
  }
  // maceteros grandes en las plazas, junto a los bordes que dan a la calzada
  const maceteros = [M.geoMacetero(1).geo(), M.geoMacetero(2.3).geo(), M.geoMacetero(4.1).geo()];
  for (const a of plazas) {
    if (/andaluc/i.test(a.n || '')) continue;                    // jardineras de ladrillo propias (landmarks.js)
    const A = areaOf(a.p), want = Math.min(8, Math.max(2, Math.round(A / 350)));
    let n = 0;
    for (let i = 0; i < 120 && n < want; i++) {
      const b = a.bb, x = b[0] + (b[2] - b[0]) * h2(b[0], b[1], 1000 + i * 2), z = b[1] + (b[3] - b[1]) * h2(b[2], b[3], 1001 + i * 2);
      if (!pip(x, z, a.p) || rwEdges.dist(x, z, 4) > 3.5 || !okSpot(x, z, 1.1, 0.6, 1.2) || tGrid.near(x, z, 1.8) || lampOcc.near(x, z, 1.5)) continue;
      solid.put(maceteros[n % 3], x, gh(x, z) - 0.02, z, h2(x, z, 5) * 6.28); occ.add(x, z, 0.9); n++; inc('maceteros');
    }
  }
  // bolardos de fundición en el borde plaza/calzada
  for (const a of plazas) {
    if (/andaluc/i.test(a.n || '')) continue;                    // la real tiene bordillo y murete, sin bolardos
    for (let i = 0; i < a.p.length; i++) {
      const p0 = a.p[i], p1 = a.p[(i + 1) % a.p.length], L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); if (L < 1) continue;
      const dx = (p1[0] - p0[0]) / L, dz = (p1[1] - p0[1]) / L;
      for (let t = 0.8; t < L - 0.8; t += 1.7) {
        let nx = -dz, nz = dx; const ex = p0[0] + dx * t, ez = p0[1] + dz * t;
        if (!pip(ex + nx * 0.5, ez + nz * 0.5, a.p)) { nx = -nx; nz = -nz; }
        // el bolardo va donde la plaza toca la calzada
        let placed = false;
        for (const d of [0.35, 0.7, 1.1]) {
          const x = ex + nx * d, z = ez + nz * d;
          const rd = rwEdges.dist(x, z, 2); if (rd > 1.3 || rd < 0.25) continue;
          if (!okSpot(x, z, 0.3, 0.2, 0.5)) continue;
          sets.bolardo.add(x, gh(x, z) - 0.03, z, 0); occ.add(x, z, 0.3); inc('bolardos'); placed = true; break;
        }
        if (!placed) continue;
      }
    }
  }

  // ── a lo largo de las calles: bolardos en esquinas del casco, pilonas en los pasos, contenedores,
  //    papeleras, armarios y tapas de registro
  const contColors = ['#3e5a3c', '#3e5a3c', '#e8b923', '#2c63b5', '#2f8a43'];
  roads.forEach((r, ri) => {
    const list = samples[ri]; if (!list?.length) return;
    const seed = h2(r.p[0][0], r.p[0][1], 77);
    let nextCont = 40 + seed * 90, nextPap = 20 + seed * 30, nextArm = 30 + seed * 120, nextTapa = seed * 30, nextTapaAcera = 10 + seed * 40;
    const nextBol = [list[0].s + 1, list[0].s + 2], hasSpec = !!SPEC.byRoad[ri];
    let nextBanco = list[0].s + 15 + seed * 25;
    for (const smp of list) {
      const inCore = core(smp.x, smp.z), nearJ = jOcc.near(smp.x, smp.z, 9), atJ = jOcc.near(smp.x, smp.z, 2.5);
      const sp = hasSpec ? specOf(ri, smp.x, smp.z) : null;
      // ficha: hilera de pilonas/bolardos junto al bordillo (aceras estrechas del casco)
      if (sp?.bollards && sp.bollards !== 'ninguno' && !atJ) {
        const step = sp.bollardSpacing || 3.2;
        for (const sd of [1, -1]) {
          const k = sd === 1 ? 0 : 1; if (smp.s < nextBol[k]) continue;
          const P = sidewalkPt(smp, sd, 0.25, r);
          if (P.S.curb == null || P.w < 0.8 || crossOcc.near(P.x, P.z, 1.2)) continue;
          if (okSpot(P.x, P.z, 0.2, 0.12, 0.3, 0) && !inAndP(P.x, P.z)) {
            (sp.bollards === 'fundicion' ? sets.bolardo : sets.pilona).add(P.x, gh(P.x, P.z) - 0.03, P.z, 0); occ.add(P.x, P.z, 0.2); inc(sp.bollards === 'fundicion' ? 'bolardos' : 'pilonas');
            nextBol[k] = smp.s + step;
          }
        }
      }
      // ficha: bancos en las aceras anchas (contra la fachada, mirando a la calle)
      if (sp?.benches && smp.s >= nextBanco && !nearJ) {
        for (const sd of [h2(smp.x, smp.z, 85) < 0.5 ? 1 : -1]) {
          const S = smp.side[sd === 1 ? 0 : 1], c = S.curb ?? hwOf(r) + 0.3;
          if (S.fac - c < 2.6 || S.fac > 20) continue;
          const d = Math.max(c + 1.0, S.fac - 0.75), x = smp.x + S.nx * d, z = smp.z + S.nz * d;
          if (addBench(x, z, Math.atan2(-S.nx, -S.nz))) nextBanco = smp.s + 40 + h2(smp.x, smp.z, 86) * 30;
        }
      }
      // esquinas del casco: 2–3 bolardos junto al bordillo, a 3–8 m del cruce
      if (sp?.bollards !== 'ninguno' && !(sp?.bollards) && inCore && nearJ && !atJ && !jOcc.near(smp.x, smp.z, 3.5) && !crossOcc.near(smp.x, smp.z, 2)) {
        for (const sd of [1, -1]) {
          const P = sidewalkPt(smp, sd, 0.25, r);
          if (P.S.curb == null || P.w < 0.9 || P.w > 4) continue;
          if (okSpot(P.x, P.z, 0.55, 0.12, 0.3) && !inAndP(P.x, P.z)) { sets.bolardo.add(P.x, gh(P.x, P.z) - 0.03, P.z, 0); occ.add(P.x, P.z, 0.3); inc('bolardos'); }
        }
      }
      // contenedores en grupo (acera ancha, lejos de cruces)
      if (smp.s >= nextCont && !nearJ && !crossOcc.near(smp.x, smp.z, 10) && r.k !== 'service' && sp?.bins !== 'ninguno' && !nearRoundabout(smp.x, smp.z, 14)) {
        const sot = sp?.bins === 'soterrados';
        for (const sd of [h2(smp.x, smp.z, 80) < 0.5 ? 1 : -1, 0]) {
          if (!sd) continue;
          const S = smp.side[sd === 1 ? 0 : 1];
          if (S.curb == null || S.fac - S.curb < 2.7) continue;
          const n = 3 + (h2(smp.x, smp.z, 81) < 0.5 ? 1 : 0);
          const base = sidewalkPt(smp, sd, sot ? 1.0 : 0.7, r);
          if (sot && base.w < 2.6) continue;
          const yaw = Math.atan2(-S.nx, -S.nz);
          const pts = [];
          for (let k = 0; k < n; k++) {
            const along = (k - (n - 1) / 2) * (sot ? 1.75 : 1.85), x = base.x + smp.dx * along, z = base.z + smp.dz * along;
            const ar = areaAt(x, z);
            if ((ar && ar.k === 'plaza') || !okSpot(x, z, sot ? 0.85 : 1.05, 0.08, 0.5) || tGrid.near(x, z, 1.4) || lampOcc.near(x, z, 2.2)) { pts.length = 0; break; }
            pts.push([x, z]);
          }
          if (pts.length !== n) continue;
          // orden habitual: resto, resto, envases, papel, vidrio
          const order = n === 4 ? [0, 2, 3, 4] : [0, 2, 3];
          pts.forEach(([x, z], k) => { (sot ? sets.soterrado : sets.contenedor).add(x, gh(x, z) - 0.02, z, yaw, 1, 1, contColors[order[k]]); occ.add(x, z, sot ? 0.85 : 0.95); inc(sot ? 'soterrados' : 'contenedores'); });
          nextCont = smp.s + 130 + h2(smp.x, smp.z, 82) * 80; inc('gruposContenedores');
          break;
        }
      }
      // papeleras sueltas en aceras de ≥ 1,8 m
      if (smp.s >= nextPap && !atJ && !crossOcc.near(smp.x, smp.z, 3)) {
        const sd = h2(smp.x, smp.z, 90) < 0.5 ? 1 : -1, P = sidewalkPt(smp, sd, 0.35, r);
        if (P.w >= 1.8 && okSpot(P.x, P.z, 0.3, 0.15, 0.4)) {
          sets.papelera.add(P.x, gh(P.x, P.z), P.z, Math.atan2(P.S.nx, P.S.nz)); occ.add(P.x, P.z, 0.3); inc('papeleras');
          nextPap = smp.s + 55 + h2(smp.x, smp.z, 91) * 40;
        }
      }
      // armario de telecomunicaciones contra la tapia/fachada
      if (smp.s >= nextArm && !nearJ) {
        const sd = h2(smp.x, smp.z, 95) < 0.5 ? 1 : -1, S = smp.side[sd === 1 ? 0 : 1];
        const c = S.curb ?? hwOf(r) + 0.3;
        if (S.fac < 25 && S.fac - c >= 1.6) {
          const x = smp.x + S.nx * (S.fac - 0.22), z = smp.z + S.nz * (S.fac - 0.22);
          if (okSpot(x, z, 0.45, 0.8, 0.05, 0) && !tGrid.near(x, z, 1.0)) {
            solid.put(armario, x, gh(x, z) - 0.03, z, Math.atan2(-S.nx, -S.nz)); occ.add(x, z, 0.45); inc('armarios');
            nextArm = smp.s + 140 + h2(smp.x, smp.z, 96) * 120;
          }
        }
      }
      // tapas de registro: en el eje de la calzada y en la acera
      if (smp.s >= nextTapa && inRoadway(smp.x, smp.z)) {
        const off = (h2(smp.x, smp.z, 97) - 0.5) * 1.2, x = smp.x - smp.dz * off, z = smp.z + smp.dx * off;
        if (!crossOcc.near(x, z, 2.5)) { flat.put(h2(x, z, 98) < 0.75 ? tapaRed : tapaRed2, x, gh(x, z) + 0.012, z, h2(x, z, 99) * 6.28); inc('tapas'); }
        nextTapa = smp.s + 28 + h2(smp.x, smp.z, 100) * 30;
      }
      if (smp.s >= nextTapaAcera) {
        const sd = h2(smp.x, smp.z, 101) < 0.5 ? 1 : -1, P = sidewalkPt(smp, sd, 0.6, r);
        if (P.S.curb != null && P.w >= 1.3 && okSpot(P.x, P.z, 0.35, 0.3, 0.3)) {
          flat.put(tapaCuad, P.x, gh(P.x, P.z) + 0.012, P.z, Math.atan2(P.S.nx, P.S.nz)); occ.add(P.x, P.z, 0.3); inc('tapas');
          nextTapaAcera = smp.s + 35 + h2(smp.x, smp.z, 102) * 50;
        }
      }
    }
  });
  // pilonas a ambos lados de los pasos de peatones (rebaje del bordillo)
  for (const n of crossings) {
    for (const sd of [1, -1]) {
      const rx = -n.dz * sd, rz = n.dx * sd;
      const curb = inRoadway(n.px, n.pz) ? rwEdges.ray(n.px, n.pz, rx, rz, 14) : null; if (curb == null || curb > 13) continue;
      for (const al of [-1.7, 1.7]) {
        const x = n.px + rx * (curb + 0.3) + n.dx * al, z = n.pz + rz * (curb + 0.3) + n.dz * al;
        if (okSpot(x, z, 0.15, 0.1, 0.3)) { sets.pilona.add(x, gh(x, z) - 0.02, z, 0); occ.add(x, z, 0.2); inc('pilonas'); }
      }
    }
  }
  // aparcabicis junto a colegios, Ayuntamiento, centros cívicos, teatro y parques
  const aparca = M.geoAparcabicis(4);
  for (const poi of town.pois || []) {
    if (!['school', 'townhall', 'community_centre', 'theatre', 'park', 'playground', 'childcare'].includes(poi.k)) continue;
    const [px, pz] = poi.p; if (!inBounds(px, pz, 4)) continue;
    let done = false;
    for (let rr = 4; rr < 40 && !done; rr += 2) for (let k = 0; k < 16 && !done; k++) {
      const a = k / 16 * Math.PI * 2 + h2(px, pz, 110), x = px + Math.cos(a) * rr, z = pz + Math.sin(a) * rr;
      const n = nearestRoad(x, z, 12); if (!n) continue;
      const yaw = Math.atan2(n.dx, n.dz) + Math.PI / 2;   // las horquillas perpendiculares a la calle
      const ux = Math.cos(yaw), uz = -Math.sin(yaw);
      let ok = true;
      for (const t of [-1.4, 0, 1.4]) if (!okSpot(x + ux * t, z + uz * t, 0.55, 0.6, 0.6)) { ok = false; break; }
      if (!ok || tGrid.near(x, z, 1.6) || inAndP(x, z)) continue;
      solid.put(aparca, x, gh(x, z) - 0.02, z, yaw);
      for (const t of [-1.2, 0, 1.2]) occ.add(x + ux * t, z + uz * t, 0.5);
      inc('aparcabicis'); done = true;
    }
  }
  // alcorques cuadrados alrededor de los árboles de acera y plaza
  for (const [x, z] of treePts) {
    if (!inBounds(x, z, 1) || inParcel(x, z) || partAt(x, z) || inRoadway(x, z)) continue;
    const ar = areaAt(x, z);
    if (ar && ar.k !== 'plaza') continue;
    if (ar && /andaluc/i.test(ar.n || '')) continue;            // alcorques de césped con bordillo blanco (landmarks.js)
    const rd = rwEdges.dist(x, z, 6); if (!ar && rd > 5) continue;
    if (rd < 0.6) continue;
    const n = nearestRoad(x, z, 20), yaw = n ? Math.atan2(n.dx, n.dz) : 0;
    const pit = n && SPEC.byRoad[n.ri] ? specOf(n.ri, x, z)?.treePit : null;
    if (pit && !/alcorque/.test(pit)) continue;                 // parterre corrido o sin alcorque (ficha)
    sets.alcorque.add(x, gh(x, z) + 0.004, z, yaw); inc('alcorques');
  }

  // ════════════════ 4. CABLEADO AÉREO ════════════════
  const wires = [];   // pares de puntos (LineSegments)
  const catenary = (a, b, sag, n = 6) => {
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      const P = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
      wires.push(...P(t0), ...P(t1));
    }
  };
  // punto de grapa bajo el alero (por encima de balcones y rejas)
  const wallPt = (smp, S, drop) => {
    if (S.bfac > 25 || S.bfac - S.fac > 0.4) return null;
    const x = smp.x + S.nx * (S.bfac - 0.06), z = smp.z + S.nz * (S.bfac - 0.06);
    const part = partAt(x + S.nx * 0.3, z + S.nz * 0.3); if (!part) return null;
    const g = gh(x, z), y = part.top + 0.25 - drop;
    if (y - g < 2.9) return null;
    return [x, y, z];
  };
  const poleGeo = M.geoPosteMadera(8), poleGeoH = M.geoPosteHormigon(8), poleWires = M.POLE_WIRES(8);
  roads.forEach((r, ri) => {
    const list = samples[ri]; if (!list?.length) return;
    // casco: cables de fachada a fachada y tendidos grapados a lo largo de las fachadas
    let nextX = list[0].s + 6 + 10 * h2(r.p[0][0], r.p[0][1], 130);
    const runs = [[], []];
    const flush = k => { const R = runs[k]; for (let i = 0; i + 1 < R.length; i++) catenary(R[i], R[i + 1], 0.04, 2); runs[k] = []; };
    const RS = SPEC.byRoad[ri];
    for (const smp of list) {
      const sp = RS ? specOf(ri, smp.x, smp.z) : null;
      const wired = sp?.wires ?? core(smp.x, smp.z);          // la ficha manda; sin ficha, solo el casco
      if (!wired || smp.W > 10) { flush(0); flush(1); continue; }
      for (const k of [0, 1]) {
        const S = smp.side[k], p = h2(r.p[0][0], r.p[0][1], 131 + k) < 0.7 ? wallPt(smp, S, 0.45 + 0.08 * k) : null;
        const R = runs[k];
        if (!p || (R.length && Math.hypot(p[0] - R[R.length - 1][0], p[2] - R[R.length - 1][2]) > 3.6) || (R.length && Math.abs(p[1] - R[R.length - 1][1]) > 0.35)) flush(k);
        if (p) runs[k].push(p);
      }
      if (smp.s >= nextX && smp.W < 8.5 && !jOcc.near(smp.x, smp.z, 4)) {
        const a = wallPt(smp, smp.side[0], 0.6), skew = (h2(smp.x, smp.z, 133) - 0.5) * 4;
        const smp2 = list.find(q => q.s >= smp.s + skew - 1.3 && q.s <= smp.s + skew + 1.3) || smp;
        const b = wallPt(smp2, smp2.side[1], 0.6);
        if (a && b && Math.hypot(a[0] - b[0], a[2] - b[2]) < 11 && Math.abs(a[1] - b[1]) < 2.5) {
          catenary(a, b, 0.25, 8);
          if (h2(smp.x, smp.z, 134) < 0.35) catenary([a[0], a[1] - 0.25, a[2]], [b[0], b[1] - 0.2, b[2]], 0.3, 8);
          inc('cablesCruce'); nextX = smp.s + 14 + h2(smp.x, smp.z, 135) * 12;
        }
      }
    }
    flush(0); flush(1);
    // afueras: postes de madera con tendido a un lado de la calle
    // (en las urbanizaciones modernas el tendido va enterrado: solo caminos y algunas calles periféricas)
    // farolas en poste del tendido (ficha): los cables van de poste a poste
    const PC = posteChains.get(ri);
    if (PC) for (let i = 1; i < PC.length; i++) {
      const A = PC[i - 1], B = PC[i]; if (Math.hypot(A.x - B.x, A.z - B.z) > 48) continue;
      const tip = (P, lx, ly) => [P.x + lx * Math.cos(P.yaw), P.y + ly, P.z - lx * Math.sin(P.yaw)];
      for (const [lx, ly] of [[-0.38, 7.86], [0.38, 7.86]]) catenary(tip(A, lx, ly), tip(B, lx, ly), 0.4, 8);
    }
    if (PC || RS?.wires === false || RS?.lamp === 'poste' || RS?.poles === 'ninguno') return;
    const forced = RS?.wires === true;
    const rural = ['track', 'service', 'unclassified'].includes(r.k);
    // con perfil de zona manda el perfil: sin tendido observado, no hay postes
    if (RS?.zone && !forced) return;
    if (!rural && !forced && !(r.k === 'residential' && h2(r.p[0][0], r.p[0][1], 142) < 0.3)) return;
    let sd = h2(r.p[0][0], r.p[0][1], 140) < 0.5 ? 1 : -1;
    if (RS?.wireDir) {   // acera observada (ficha: wireSide)
      let d = 0; for (const smp of list) d += smp.side[0].nx * RS.wireDir[0] + smp.side[0].nz * RS.wireDir[1];
      sd = d >= 0 ? 1 : -1;
    } else if (RS?.zone) {   // urbanizaciones: el tendido va por la acera estrecha (la ancha lleva las farolas)
      let wa = 0, wb = 0;
      for (const smp of list) { wa += Math.min(6, smp.side[0].fac - (smp.side[0].curb ?? hwOf(r))); wb += Math.min(6, smp.side[1].fac - (smp.side[1].curb ?? hwOf(r))); }
      sd = (wa >= wb) !== !!RS.wireWithLamps ? -1 : 1;
    }
    const pGeo = RS?.poles === 'hormigon' ? poleGeoH : poleGeo;
    // tramos de postes consecutivos: solo se dibujan cadenas de 3 o más (un poste suelto no tiene sentido)
    let next = list[0].s + 5, chain = [];
    const flushChain = () => {
      if (chain.length >= 3) for (let i = 0; i < chain.length; i++) {
        const P = chain[i];
        solid.put(pGeo, P.x, P.y, P.z, P.yaw); occ.add(P.x, P.z, 0.3); inc('postesMadera');
        if (i) for (let w = 0; w < P.tips.length; w++) catenary(chain[i - 1].tips[w], P.tips[w], 0.45, 8);
      }
      chain = [];
    };
    for (const smp of list) {
      if (!forced && Math.hypot(smp.x - CORE[0], smp.z - CORE[1]) < CORE_R + (rural ? 60 : 220)) { flushChain(); continue; }
      if (smp.s < next) continue;
      const S = smp.side[sd === 1 ? 0 : 1];
      // solo donde no hay fachada a la calle (afueras con tapias/jardines o campo)
      if (S.bfac - S.fac < 0.5 && S.bfac < 20) continue;
      const P = sidewalkPt(smp, sd, 0.4, r);
      if (P.w < 0.8 || !okSpot(P.x, P.z, 0.3, 0.2, 0.6) || tGrid.near(P.x, P.z, 1.2)) continue;
      const last = chain[chain.length - 1];
      if (last && Math.hypot(last.x - P.x, last.z - P.z) > 48) flushChain();
      const yaw = Math.atan2(smp.dx, smp.dz), y = gh(P.x, P.z) - 0.05, c = Math.cos(yaw), sn = Math.sin(yaw);
      chain.push({ x: P.x, y, z: P.z, yaw, tips: poleWires.map(([lx, ly]) => [P.x + lx * c, y + ly, P.z - lx * sn]) });
      next = smp.s + 36 + h2(smp.x, smp.z, 141) * 8;
    }
    flushChain();
  });

  // ── validación: ninguna pieza de pie en calzada, isleta, edificio o parcela (las tapas de registro van en
  //    la calzada a propósito; los faroles de pared, en la fachada) → counts.malColocados / debug.malColocados
  {
    const bad = {}, chk = (k, x, z) => {
      const w = inRoadway(x, z) ? 'calzada' : islandAt(x, z) ? 'isleta' : inBuilding(x, z, 0) ? 'edificio' : inParcel(x, z) ? 'parcela' : null;
      if (w) { (bad[k + ':' + w] ||= []).push([x, z]); }
    };
    for (const [k, L] of Object.entries(debug)) if (!/tapa|alcorque|farolesPared|direccionProhibida|arboles/.test(k)) for (const q of L) {
      if (k !== 'paradas') { chk(k, q[0], q[1]); continue; }
      const c = Math.cos(q[2]), s = Math.sin(q[2]);      // el índice de paradas guarda el sitio de la papelera
      chk(k, q[0] - (-2.5 * c - 0.2 * s), q[1] - (2.5 * s - 0.2 * c));
    }
    counts.malColocados = Object.values(bad).reduce((a, L) => a + L.length, 0);
    if (counts.malColocados) { debug.malColocados = Object.values(bad).flat(); counts.malColocadosPorTipo = Object.fromEntries(Object.entries(bad).map(([k, L]) => [k, L.length])); }
  }
  // ── mallas ──
  for (const s of Object.values(sets)) { s.build(group); counts['n_' + s.name] = s.count; }
  solid.build(group); flat.build(group);
  counts.triFijos = Math.round(solid.tris || 0); counts.triSuelo = Math.round(flat.tris || 0);
  if (wires.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x1c1c1e }));
    lines.name = 'street-cables'; lines.frustumCulled = true; g.computeBoundingSphere();
    group.add(lines); counts.cableSegs = wires.length / 6;
  }
  counts.ms = Math.round(performance.now() - t0);

  // el actualizador se crea fuera de esta función: así su cierre no retiene los índices y muestras de la
  // construcción (cientos de MB en el término completo)
  const update = makeUpdater(group, sets, solid, flat, matMetal);
  group.userData.sets = sets; group.userData.debug = debug;
  return { group, lampPositions, counts, update };
}
function makeUpdater(group, sets, solid, flat, matMetal) {
  let lx = 1e9, lz = 1e9, lfx = 1e9, lfz = 1e9;
  const update = (x, z, force = false) => {
    if (force || (x - lx) ** 2 + (z - lz) ** 2 > 36) { lx = x; lz = z; for (const s of Object.values(sets)) s.update(x, z); }
    if (force || (x - lfx) ** 2 + (z - lfz) ** 2 > 400) { lfx = x; lfz = z; solid.update(x, z); flat.update(x, z); }
  };
  // la cámara que de verdad se usa para dibujar (cámara libre, cinemáticas…) manda: un objeto sin
  // geometría que no se recorta nunca recibe onBeforeRender en cada fotograma sin coste de dibujo
  const hook = new THREE.Mesh(new THREE.BufferGeometry(), matMetal);
  hook.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
  hook.geometry.setDrawRange(0, 0); hook.frustumCulled = false; hook.name = 'street-camara';
  hook.onBeforeRender = (r, sc, cam) => { if (cam.isPerspectiveCamera) update(cam.position.x, cam.position.z); };
  group.add(hook);
  return update;
}
// prototipos que dependen del atlas (se crean al importar el módulo, son baratos)
const armario = M.geoArmario();
const tapaRed = M.geoTapa('red').geo(), tapaRed2 = M.geoTapa('red2').geo(), tapaCuad = M.geoTapa('cuad').geo();
export const setStreetGlow = k => {
  k = THREE.MathUtils.clamp(k, 0, 1);
  M.glowUniform.value = 3.2 * k;
  M.haloUniform.value = 0.75 * k; HALO_MAT.visible = k > 0.02;   // de día el halo ni se dibuja
};
