// Sistema enchufable de física de objetos: init(ctx) → { update(dt), on(evento, fn), … }
//
//  · Mobiliario urbano con colisión (capa de círculos del colisionador, solo para el jugador):
//    papeleras, pilonas, bolardos de fundición, contenedores, bancos, farolas, señales, maceteros…
//    Al golpearlo fuerte con el coche se arranca y pasa a ser un sólido rígido simplificado (caja con
//    traslación + rotación 3D, gravedad, fricción y reposo); los golpes flojos a farolas/señales las doblan.
//    Pool de 40 cuerpos activos; vuelven a su sitio cuando no se ven al cabo de un rato.
//  · Coches aparcados empujables: cuerpos 2D del colisionador (collide.js) con masa, inercia y fricción de
//    neumático frenado; alarma con intermitentes al golpearlos (evento 'alarma').
//  · Troncos de árbol con colisión (capa de círculos) y hojas al chocar.
//  · Partículas: polvo, humo de neumático, chispas, hojas, humo de motor dañado.
// Eventos: 'golpe' {x,z,kind,v}, 'derribo' {x,z,type,v}, 'alarma' {x,z,car}.
//
// GANCHO EXTERNO (sin editar props-street.js): para ocultar una pieza derribada se escala a 0 su matriz
// en el array fuente de su CellSet (userData.sets[...].M) y se fuerza CellSet.update(); las piezas que van
// fusionadas en 'street-fijos' (señales, maceteros) se ocultan aplastando sus vértices en el búfer que
// sube DynMerged, y se reaplica cada vez que ese búfer se rehace. Si props-street cambia esos internos
// (nombres M/pos/update, o el formato del búfer) esto deja de ocultar las piezas, pero no rompe nada.
import { geoSenal, geoEspejo, geoMacetero } from '../props-models.js';
import { makeParticles } from '../fisica-particulas.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const G = 9.81;
const POOL = 40;
const RESPAWN_T = 25;             // s mínimos antes de volver a su sitio (y sin que se vea)

// tipos de mobiliario: forma (semiejes de la caja en m, base en y=0), masa, umbral de derribo (m/s de
// cierre), anclaje (impulso extra que pierde el coche al arrancarlo, N·s), altura saltable, círculos
//   brk = Infinity: no se derriba nunca (bolardo de fundición); bendV: velocidad a la que se dobla
const TYPES = {
  papelera: { hx: 0.22, hy: 0.5, hz: 0.25, com: 0.62, m: 14, brk: 1.4, anchor: 120, h: 0.98, r: 0.23, snd: 0.25 },
  pilona: { hx: 0.07, hy: 0.42, hz: 0.07, com: 0.42, m: 16, brk: 4, anchor: 700, h: 0.85, r: 0.07, bendV: 1.8, snd: 0.35 },
  bolardo: { hx: 0.11, hy: 0.5, hz: 0.11, com: 0.4, m: 60, brk: Infinity, h: 1.0, r: 0.11 },
  contenedor: { hx: 0.88, hy: 0.73, hz: 0.53, com: 0.7, m: 160, brk: 0.7, anchor: 0, h: 1.45, mu: 0.32, circles: [[-0.42, 0, 0.53], [0.42, 0, 0.53]], snd: 0.5 },
  banco: { hx: 0.9, hy: 0.45, hz: 0.33, com: 0.42, m: 55, brk: 5.5, anchor: 1300, h: 0.48, circles: [[-0.62, -0.05, 0.3], [0, -0.05, 0.3], [0.62, -0.05, 0.3]], snd: 0.45 },
  fernandina: { hx: 0.16, hy: 2.1, hz: 0.16, com: 1.4, m: 170, brk: 8, anchor: 5200, h: Infinity, r: 0.16, bendV: 3.2, snd: 0.9, lamp: true },
  baculo: { hx: 0.15, hy: 4.6, hz: 0.15, com: 3.2, m: 230, brk: 10, anchor: 7000, h: Infinity, r: 0.15, bendV: 3.5, snd: 1, lamp: true },
  senal: { hx: 0.3, hy: 1.4, hz: 0.06, com: 1.3, m: 22, brk: 3.2, anchor: 500, h: Infinity, r: 0.08, bendV: 1.5, snd: 0.35 },
  macetero: { hx: 0.6, hy: 0.55, hz: 0.6, com: 0.4, m: 280, brk: 6.5, anchor: 0, h: 0.72, r: 0.6, mu: 0.6, snd: 0.6 },
  // fijos (no se derriban)
  armario: { r: 0.36, h: 1.3, brk: Infinity },
  poste: { r: 0.14, h: Infinity, brk: Infinity },
  fuente: { r: 0.25, h: 1.0, brk: Infinity },
  buzon: { r: 0.3, h: 1.1, brk: Infinity },
  marquesina: { h: Infinity, brk: Infinity, circles: [[-1.55, -0.62, 0.3], [-0.5, -0.62, 0.3], [0.5, -0.62, 0.3], [1.55, -0.62, 0.3], [-1.74, 0.45, 0.12], [1.74, 0.45, 0.12]] },
};
const SET_TYPE = { papelera: 'papelera', pilona: 'pilona', bolardo: 'bolardo', contenedor: 'contenedor', banco: 'banco', fernandina: 'fernandina', baculo: 'baculo' };
const SIGN_KINDS = { pasoPeatones: ['cuadrada', 0.6], cedaPaso: ['ceda', 0.8], stop: ['stop', 0.6], direccionProhibida: ['circular', 0.6], espejos: null };
const TRUNK = { naranjo: 0.13, morera: 0.2, olivo: 0.2, pino: 0.2, palmera: 0.24, ficus: 0.22, jacaranda: 0.2, cipres: 0.18 };

export function init(ctx) {
  const { THREE, scene, camera, terrain, player, collider, renderer } = ctx;
  if (!collider.addCircle) return null;                       // colisionador antiguo
  const t0 = performance.now();
  const listeners = {};
  const emitEv = (n, d) => { for (const fn of listeners[n] || []) { try { fn(d); } catch (e) { console.warn(e); } } };
  const audio = () => ctx.ambience?.audio;
  const parts = makeParticles(scene, 700);
  const stats = { ms: 0, msMax: 0, props: 0, trees: 0, active: 0, parkedAwake: 0, knocked: 0, init: 0 };
  let now = 0;

  // ------------------------------------------------------------------ árboles: troncos
  let nTrees = 0;
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
  scene.traverse(o => {
    const mm = o.isInstancedMesh && /^trees-([a-z]+)$/.exec(o.name); if (!mm) return;
    const base = TRUNK[mm[1]] || 0.18;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, _m); _m.decompose(_p, _q, _s);
      const r = clamp(base * _s.x, 0.15, 0.35);
      collider.addCircle(_p.x, _p.z, r, { kind: 'arbol', tree: true, y: _p.y, crown: 2.2 + 2 * _s.y }, Infinity);
      nTrees++;
    }
  });

  // ------------------------------------------------------------------ mobiliario
  const street = scene.getObjectByName('street');
  const sets = street?.userData.sets || {}, dbg = street?.userData.debug || {};
  const lamps = scene.children.find(o => o.userData?.lampPositions)?.userData.lampPositions || [];
  const lampGrid = new Map(), LGC = 4;
  lamps.forEach((l, i) => { const k = Math.floor(l[0] / LGC) * 100003 + Math.floor(l[2] / LGC); let a = lampGrid.get(k); if (!a) lampGrid.set(k, a = []); a.push(i); });
  const lampsNear = (x, z, r) => { const out = []; for (let i = Math.floor((x - r) / LGC); i <= Math.floor((x + r) / LGC); i++) for (let j = Math.floor((z - r) / LGC); j <= Math.floor((z + r) / LGC); j++) for (const id of lampGrid.get(i * 100003 + j) || []) if ((lamps[id][0] - x) ** 2 + (lamps[id][2] - z) ** 2 < r * r) out.push(id); return out; };
  // farol lejano (otro CellSet) en la misma posición
  const farIdx = new Map();
  if (sets.farolLejos?.pos) { const P = sets.farolLejos.pos; for (let i = 0; i < P.length / 2; i++) farIdx.set(Math.round(P[i * 2] * 10) + ',' + Math.round(P[i * 2 + 1] * 10), i); }
  const props = [];
  const probeC = {};
  function addProp(type, x, z, yaw, src) {
    const T = TYPES[type]; if (!T) return null;
    const ref = { kind: type, type, T, x, z, yaw, y: terrain.height(x, z), src, brk: T.brk, m: T.m || 100, anchor: T.anchor || 0, state: 'fijo', circles: [], body: null, t: 0, bend: null, lampIds: null };
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    // el eje x local de la pieza va a (cos yaw, -sin yaw) en planta (Euler Y de three)
    for (const [lx, lz, r] of T.circles || [[0, 0, T.r]]) ref.circles.push(collider.addCircle(x + lx * cy + lz * sy, z - lx * sy + lz * cy, r, ref, T.h));
    if (Number.isFinite(T.brk)) ref.knock = info => knock(ref, info);
    props.push(ref);
    return ref;
  }
  // CellSet: posición y giro desde su matriz fuente
  for (const name of Object.keys(sets)) {
    const type = SET_TYPE[name] || (/^farolVilla/.test(name) ? 'fernandina' : null); if (!type) continue;   // faroles villa: se derriban como la fernandina
    const s = sets[name]; if (!s?.M || !s.pos) continue;
    const n = s.pos.length / 2;
    for (let i = 0; i < n; i++) {
      const e = s.M.subarray(i * 16, i * 16 + 16);
      const yaw = Math.atan2(-e[2], e[0]);
      addProp(type, e[12], e[14], yaw, { set: s, id: i, far: type === 'fernandina' || name === 'baculo' ? farIdx.get(Math.round(e[12] * 10) + ',' + Math.round(e[14] * 10)) : undefined });
    }
  }
  // piezas fusionadas (posición del índice de depuración [x, z, yaw])
  const fij = scene.getObjectByName('street-fijos');
  for (const [k, spec] of Object.entries(SIGN_KINDS)) for (const [x, z, yaw] of dbg[k] || []) {
    if (collider.clearance(x, z, 0.6) < 0.3) continue;          // en fachada (placa en bandera): no es un poste
    addProp('senal', x, z, yaw, { merged: true, sign: k, spec, rho: 0.48, top: 3.3 });
  }
  (dbg.maceteros || []).forEach(([x, z, yaw], i) => addProp('macetero', x, z, yaw, { merged: true, seed: [1, 2.3, 4.1][i % 3], rho: 0.82, top: 1.8 }));
  // marquesinas de autobús: el índice guarda la papelera que va a su lado (local -2.5, -0.2)
  for (const [px, pz, yaw] of dbg.paradas || []) {
    const c = Math.cos(yaw), s = Math.sin(yaw), wx = -2.5, wz = -0.2;
    addProp('marquesina', px - (wx * c + wz * s), pz - (-wx * s + wz * c), yaw, null);
  }
  for (const [k, type] of [['armarios', 'armario'], ['postesMadera', 'poste'], ['fuentesBeber', 'fuente'], ['buzon', 'buzon']]) for (const [x, z, yaw] of dbg[k] || []) addProp(type, x, z, yaw, null);
  stats.props = props.length; stats.trees = nTrees;

  // ---- ocultar / doblar piezas
  const _e = new THREE.Euler(), _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4(), _ax = new THREE.Vector3();
  const touched = new Set();
  function setMatrix(src, mat16) { src.set.M.set(mat16, src.id * 16); touched.add(src.set); }
  function hideSet(ref) {
    const s = ref.src.set, id = ref.src.id;
    if (!ref.saveM) ref.saveM = s.M.slice(id * 16, id * 16 + 16);
    s.M.fill(0, id * 16, id * 16 + 16); touched.add(s);
    if (ref.src.far != null && sets.farolLejos) { const f = sets.farolLejos; if (!ref.saveF) ref.saveF = f.M.slice(ref.src.far * 16, ref.src.far * 16 + 16); f.M.fill(0, ref.src.far * 16, ref.src.far * 16 + 16); touched.add(f); }
  }
  function restoreSet(ref) {
    if (ref.saveM) { ref.src.set.M.set(ref.saveM, ref.src.id * 16); touched.add(ref.src.set); }
    if (ref.saveF) { sets.farolLejos.M.set(ref.saveF, ref.src.far * 16); touched.add(sets.farolLejos); }
  }
  function bendMatrix(ref, ang, dx, dz) {
    // giro alrededor del pie (eje horizontal perpendicular al golpe)
    const s = ref.src.set, id = ref.src.id;
    if (!ref.saveM) ref.saveM = s.M.slice(id * 16, id * 16 + 16);
    _m.fromArray(ref.saveM);
    _ax.set(-dz, 0, dx).normalize();
    _m2.makeTranslation(ref.x, ref.y, ref.z).multiply(_m3.makeRotationAxis(_ax, ang)).multiply(new THREE.Matrix4().makeTranslation(-ref.x, -ref.y, -ref.z));
    _m2.multiply(_m); setMatrix(ref.src, _m2.elements);
  }
  // modificaciones de los vértices fusionados (street-fijos)
  const mods = [];
  let fijAttr = null, fijVer = -1;
  function applyMods(force) {
    if (!fij) return;
    const g = fij.geometry, pa = g.attributes.position, na = g.attributes.normal; if (!pa) return;
    if (!force && pa === fijAttr && pa.version === fijVer) return;
    const n = Math.min(pa.count, g.drawRange.count === Infinity ? pa.count : g.drawRange.count);
    const P = pa.array, Nn = na?.array;
    let any = false;
    for (const md of mods) md.back = [];
    if (mods.length) for (let i = 0; i < n; i++) {
      const x = P[i * 3], z = P[i * 3 + 2];
      for (const md of mods) {
        const dx = x - md.x, dz = z - md.z; if (dx * dx + dz * dz > md.rho2) continue;
        const y = P[i * 3 + 1]; if (y < md.y - 0.3 || y > md.y + md.top) continue;
        md.back.push(i, x, y, z, Nn ? Nn[i * 3] : 0, Nn ? Nn[i * 3 + 1] : 0, Nn ? Nn[i * 3 + 2] : 0);
        if (md.mode === 'hide') { P[i * 3] = md.x; P[i * 3 + 1] = md.y - 0.5; P[i * 3 + 2] = md.z; }
        else {
          // giro de ángulo md.ang alrededor del eje (ax,0,az) que pasa por el pie
          const c = Math.cos(md.ang), s = Math.sin(md.ang), kx = md.ax, kz = md.az;
          const rot = (vx, vy, vz, o) => {   // Rodrigues con k = (kx, 0, kz)
            const kv = kx * vx + kz * vz, cx = -kz * vy, cy = kz * vx - kx * vz, cz = kx * vy;   // k×v
            o[0] = vx * c + cx * s + kx * kv * (1 - c); o[1] = vy * c + cy * s; o[2] = vz * c + cz * s + kz * kv * (1 - c);
          };
          const o = [0, 0, 0]; rot(dx, y - md.y, dz, o);
          P[i * 3] = md.x + o[0]; P[i * 3 + 1] = md.y + o[1]; P[i * 3 + 2] = md.z + o[2];
          if (Nn) { rot(Nn[i * 3], Nn[i * 3 + 1], Nn[i * 3 + 2], o); Nn[i * 3] = o[0]; Nn[i * 3 + 1] = o[1]; Nn[i * 3 + 2] = o[2]; }
        }
        any = true; break;
      }
    }
    if (any || force) { pa.needsUpdate = true; if (na) na.needsUpdate = true; }
    fijAttr = pa; fijVer = pa.version;
  }
  function addMod(ref, mode, ang = 0, dx = 0, dz = 0) {
    removeMod(ref, false);
    const l = Math.hypot(dx, dz) || 1;
    ref.mod = { x: ref.x, z: ref.z, y: ref.y, rho2: ref.src.rho * ref.src.rho, top: ref.src.top, mode, ang, ax: -dz / l, az: dx / l, back: [] };
    mods.push(ref.mod); applyMods(true);
  }
  function removeMod(ref, apply = true) {
    const md = ref.mod; if (!md) return;
    ref.mod = null; mods.splice(mods.indexOf(md), 1);
    if (!fij || !apply) return;
    const g = fij.geometry, pa = g.attributes.position, na = g.attributes.normal;
    if (pa === fijAttr && pa.version === fijVer) {     // mismo búfer: deshacer a mano
      const P = pa.array, Nn = na?.array, B = md.back;
      for (let k = 0; k < B.length; k += 7) { const i = B[k]; P[i * 3] = B[k + 1]; P[i * 3 + 1] = B[k + 2]; P[i * 3 + 2] = B[k + 3]; if (Nn) { Nn[i * 3] = B[k + 4]; Nn[i * 3 + 1] = B[k + 5]; Nn[i * 3 + 2] = B[k + 6]; } }
      pa.needsUpdate = true; if (na) na.needsUpdate = true; fijVer = pa.version;
    }
  }
  function hideLamp(ref, on) {
    if (!ref.T.lamp) return;
    if (on) { ref.lampIds = lampsNear(ref.x, ref.z, 2.2).map(i => [i, lamps[i][0]]); for (const [i] of ref.lampIds) lamps[i][0] = 1e7; }
    else if (ref.lampIds) { for (const [i, x] of ref.lampIds) lamps[i][0] = x; ref.lampIds = null; }
  }

  // ------------------------------------------------------------------ cuerpos rígidos del mobiliario
  const bodies = [];        // activos
  const geoCache = new Map();
  function meshFor(ref) {
    const src = ref.src;
    if (src.set) {
      const s = src.set, im = new THREE.InstancedMesh(s.geo, s.mesh.material, 1);
      im.setMatrixAt(0, new THREE.Matrix4());
      if (s.mesh.instanceColor && s.C) { const c = new THREE.Color(s.C[src.id * 3], s.C[src.id * 3 + 1], s.C[src.id * 3 + 2]); im.setColorAt(0, c); }
      im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      return im;
    }
    const key = src.sign ? 'senal:' + src.sign : 'mac:' + src.seed;
    let g = geoCache.get(key);
    if (!g) {
      g = src.sign ? (src.spec ? geoSenal(src.spec[0], src.spec[1]).geo() : geoEspejo().geo()) : geoMacetero(src.seed).geo();
      geoCache.set(key, g);
    }
    const m = new THREE.Mesh(g, fij.material); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
    return m;
  }
  function makeBody(ref, info) {
    const T = ref.T, m = ref.m;
    const hx = T.hx, hy = T.hy, hz = T.hz, com = T.com;
    // inercia de la caja (semiejes) → inversa en el sistema del cuerpo
    const Ix = m / 3 * (hy * hy + hz * hz), Iy = m / 3 * (hx * hx + hz * hz), Iz = m / 3 * (hx * hx + hy * hy);
    const pts = [];
    for (const sx of [-1, 1]) for (const yy of [0, 2 * hy]) for (const sz of [-1, 1]) pts.push([sx * hx, yy - com, sz * hz]);
    const mesh = meshFor(ref); scene.add(mesh);
    const q = new THREE.Quaternion().setFromEuler(_e.set(0, ref.yaw, 0));
    const b = {
      ref, mesh, m, inv: [1 / Ix, 1 / Iy, 1 / Iz], pts, com, rad: Math.max(hx, hz) + 0.05, mu: T.mu ?? 0.55,
      p: new THREE.Vector3(ref.x, ref.y + com, ref.z), v: new THREE.Vector3(info.vx, info.vy, info.vz), q, w: new THREE.Vector3(), sleepT: 0, asleep: false, t: now,
    };
    // vuelco: giro alrededor del eje horizontal perpendicular al golpe, más rápido cuanto más alto el CdG
    const hv = Math.hypot(info.vx, info.vz) || 1;
    const tip = clamp(hv * (com > 1 ? 0.5 : 1.6) / Math.max(0.5, com), 0, 9);
    b.w.set(info.vz / hv * tip, Math.sin(ref.x * 7.1 + ref.z * 3.3) * 1.5, -info.vx / hv * tip);
    return b;
  }
  function knock(ref, info) {
    if (ref.state === 'suelto') return;
    if (bodies.length >= POOL) recycle(true);
    for (const c of ref.circles) collider.removeCircle(c);
    if (ref.bend) unbend(ref);
    if (ref.src.set) hideSet(ref); else addMod(ref, 'hide');
    hideLamp(ref, true);
    ref.state = 'suelto'; ref.t = now;
    const b = makeBody(ref, info); ref.body = b; bodies.push(b);
    stats.knocked++;
    const v = info.closing;
    parts.emit('polvo', 4, ref.x, ref.y + 0.3, ref.z, info.vx * 0.2, 0.3, info.vz * 0.2, 0.6);
    if (ref.T.lamp || ref.type === 'senal' || ref.type === 'pilona') parts.emit('chispa', 8 + Math.min(16, v * 1.5) | 0, ref.x, ref.y + 0.4, ref.z, info.vx * 0.3, 2.5, info.vz * 0.3, 2.2);
    audio()?.play('crash', { x: ref.x, z: ref.z, strength: clamp(ref.T.snd * (0.4 + v / 14), 0.2, 1.3), volume: 0.5 + ref.T.snd * 0.5 });
    emitEv('derribo', { x: ref.x, z: ref.z, type: ref.type, v });
  }
  function bend(ref, v, nx, nz) {
    // doblar (sin arrancar): ángulo creciente con la fuerza del golpe; se acumula hasta ~35°
    const T = ref.T; if (!T.bendV || ref.state === 'suelto') return;
    const prev = ref.bend?.ang || 0;
    const ang = clamp(prev + (v - T.bendV) * 0.07, 0, 0.62); if (ang - prev < 0.02) return;
    ref.bend = { ang, dx: -nx, dz: -nz }; ref.t = now; ref.state = 'doblado';
    if (ref.src.set) bendMatrix(ref, ang, -nx, -nz); else addMod(ref, 'tilt', ang, -nx, -nz);
    audio()?.play('crash', { x: ref.x, z: ref.z, strength: 0.25 + 0.1 * v, volume: 0.45 });
    parts.emit('chispa', 6, ref.x, ref.y + 0.5, ref.z, -nx * 2, 2, -nz * 2, 1.5);
  }
  function unbend(ref) {
    if (ref.src.set) restoreSet(ref); else removeMod(ref);
    ref.bend = null;
  }
  function restore(ref) {
    const b = ref.body;
    if (b) { scene.remove(b.mesh); if (b.mesh.isInstancedMesh) b.mesh.dispose(); bodies.splice(bodies.indexOf(b), 1); ref.body = null; }
    if (ref.src.set) restoreSet(ref); else removeMod(ref);
    ref.bend = null; ref.saveM = ref.saveF = null;
    hideLamp(ref, false);
    for (const c of ref.circles) collider.restoreCircle(c);
    ref.state = 'fijo';
  }
  // visibilidad (para volver a su sitio sin que se vea)
  const frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();
  const seen = (x, y, z, r) => { _sph.center.set(x, y, z); _sph.radius = r; return frustum.intersectsSphere(_sph) && camera.position.distanceToSquared(_sph.center) < 300 * 300; };
  function recycle(force) {
    // el más antiguo que no se vea (o el más antiguo, si hay que hacer sitio)
    let best = null;
    for (const b of bodies) if (!best || b.t < best.t) { if (!seen(b.p.x, b.p.y, b.p.z, 3) || force) best = b; }
    if (best) restore(best.ref);
  }

  // integración de un cuerpo (subpaso h)
  const _r = new THREE.Vector3(), _vp = new THREE.Vector3(), _t = new THREE.Vector3(), _n = new THREE.Vector3(0, 1, 0), _tmp = new THREE.Vector3(), _w2 = new THREE.Vector3();
  const _R = new THREE.Matrix3(), _me = [];
  function invIw(b, v, out) {   // I⁻¹ en mundo aplicado a v: R·diag(inv)·Rᵀ·v
    const e = _me;
    const lx = e[0] * v.x + e[1] * v.y + e[2] * v.z, ly = e[3] * v.x + e[4] * v.y + e[5] * v.z, lz = e[6] * v.x + e[7] * v.y + e[8] * v.z;
    const ax = lx * b.inv[0], ay = ly * b.inv[1], az = lz * b.inv[2];
    out.set(e[0] * ax + e[3] * ay + e[6] * az, e[1] * ax + e[4] * ay + e[7] * az, e[2] * ax + e[5] * ay + e[8] * az);
    return out;
  }
  const wallProbe = { x: 0, z: 0 }, wallHits = [], wallOpt = { hits: wallHits };
  function stepBody(b, h) {
    b.v.y -= G * h;
    b.p.addScaledVector(b.v, h);
    // orientación
    const wl = b.w.length();
    if (wl > 1e-6) { _q.setFromAxisAngle(_tmp.copy(b.w).divideScalar(wl), wl * h); b.q.premultiply(_q).normalize(); }
    _R.setFromMatrix4(_m.makeRotationFromQuaternion(b.q));
    const E = _R.elements;   // columnas
    // _me = filas de Rᵀ… guardamos R por columnas: R·x = col0*x + col1*y + col2*z; Rᵀ·v = (col0·v, col1·v, col2·v)
    _me[0] = E[0]; _me[1] = E[1]; _me[2] = E[2]; _me[3] = E[3]; _me[4] = E[4]; _me[5] = E[5]; _me[6] = E[6]; _me[7] = E[7]; _me[8] = E[8];
    // contactos con el suelo (esquinas de la caja)
    let maxPen = 0, nC = 0;
    for (const pt of b.pts) {
      _r.set(E[0] * pt[0] + E[3] * pt[1] + E[6] * pt[2], E[1] * pt[0] + E[4] * pt[1] + E[7] * pt[2], E[2] * pt[0] + E[5] * pt[1] + E[8] * pt[2]);
      const px = b.p.x + _r.x, py = b.p.y + _r.y, pz = b.p.z + _r.z;
      const g = terrain.height(px, pz), pen = g - py;
      if (pen <= 0) continue;
      nC++; if (pen > maxPen) maxPen = pen;
      _vp.copy(b.w).cross(_r).add(b.v);
      const vn = _vp.y;
      if (vn < 0) {
        // impulso normal
        _tmp.copy(_r).cross(_n); invIw(b, _tmp, _w2); _w2.cross(_r);
        const k = 1 / b.m + _w2.y;
        const e = vn < -2.5 ? 0.25 : 0;
        const j = -(1 + e) * vn / k;
        b.v.y += j / b.m;
        _tmp.copy(_r).cross(_n).multiplyScalar(j); invIw(b, _tmp, _w2); b.w.add(_w2);
        // rozamiento (Coulomb)
        _vp.copy(b.w).cross(_r).add(b.v); _t.set(_vp.x, 0, _vp.z);
        const vt = _t.length();
        if (vt > 1e-4) {
          _t.divideScalar(vt);
          _tmp.copy(_r).cross(_t); invIw(b, _tmp, _w2); _w2.cross(_r);
          const kt = 1 / b.m + _w2.dot(_t);
          const jt = Math.min(b.mu * j, vt / kt);
          b.v.addScaledVector(_t, -jt / b.m);
          _tmp.copy(_r).cross(_t).multiplyScalar(-jt); invIw(b, _tmp, _w2); b.w.add(_w2);
        }
      }
    }
    if (maxPen > 0) b.p.y += maxPen * 0.8;
    if (nC) { b.w.multiplyScalar(Math.exp(-1.2 * h)); }
    b.w.multiplyScalar(Math.exp(-0.2 * h)); b.v.multiplyScalar(Math.exp(-0.05 * h));
    if (b.w.lengthSq() > 400) b.w.setLength(20);
    if (b.v.lengthSq() > 900) b.v.setLength(30);
    // muros y coches aparcados (en planta)
    wallProbe.x = b.p.x; wallProbe.z = b.p.z; wallHits.length = 0;
    if (collider.resolve(wallProbe, b.rad, wallOpt)) {
      const dx = wallProbe.x - b.p.x, dz = wallProbe.z - b.p.z, l = Math.hypot(dx, dz);
      if (l > 1e-5) {
        const nx = dx / l, nz = dz / l, vn = b.v.x * nx + b.v.z * nz;
        if (vn < 0) { b.v.x -= nx * vn * 1.3; b.v.z -= nz * vn * 1.3; b.w.multiplyScalar(0.7); }
      }
      b.p.x = wallProbe.x; b.p.z = wallProbe.z;
    }
    // reposo
    if (nC && b.v.lengthSq() < 0.02 && b.w.lengthSq() < 0.05) { b.sleepT += h; if (b.sleepT > 0.6) { b.asleep = true; b.v.set(0, 0, 0); b.w.set(0, 0, 0); } } else b.sleepT = 0;
  }
  function placeMesh(b) {
    // la malla tiene el origen en el pie: p - R·(0, com, 0)
    _tmp.set(0, -b.com, 0).applyQuaternion(b.q).add(b.p);
    b.mesh.position.copy(_tmp); b.mesh.quaternion.copy(b.q);
  }
  // coche del jugador / peatón contra cuerpos sueltos (en planta, con altura)
  function carVsBodies() {
    const st = player.state, c = st.car;
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), rx = -fz, rz = fx;
    const HL = 2.03, HW = 0.88;
    for (const b of bodies) {
      // coche
      const dx = b.p.x - c.x, dz = b.p.z - c.z;
      if (dx * dx + dz * dz < 16 && b.p.y - b.com < c.y + 1.4) {
        const lo = dx * fx + dz * fz, la = dx * rx + dz * rz;
        const clo = clamp(lo, -HL, HL), cla = clamp(la, -HW, HW);
        let nx = lo - clo, nl = la - cla; let d = Math.hypot(nx, nl);
        const R = b.rad;
        if (d < R) {
          let wnx, wnz;
          if (d < 1e-4) { // dentro: salir por el lado más cercano
            const ex = HL - Math.abs(lo), ey = HW - Math.abs(la);
            if (ex < ey) { wnx = fx * Math.sign(lo || 1); wnz = fz * Math.sign(lo || 1); d = -ex; } else { wnx = rx * Math.sign(la || 1); wnz = rz * Math.sign(la || 1); d = -ey; }
          } else { wnx = (fx * nx + rx * nl) / d; wnz = (fz * nx + rz * nl) / d; }
          const push = R - d;
          b.p.x += wnx * push; b.p.z += wnz * push;
          // velocidad del coche en el punto de contacto
          const px = c.x + fx * clo + rx * cla, pz = c.z + fz * clo + rz * cla, ox = px - c.x, oz = pz - c.z;
          const Vx = fx * c.speed - fz * c.vl - c.yawRate * oz, Vz = fz * c.speed + fx * c.vl + c.yawRate * ox;
          const vc = Vx * wnx + Vz * wnz, vb = b.v.x * wnx + b.v.z * wnz;
          if (vc > vb) {
            const M = 1250, dv = (vc - vb);
            const jb = dv * 1.25 / (1 / b.m + 1 / M);
            b.v.x += wnx * jb / b.m; b.v.z += wnz * jb / b.m; b.v.y += Math.min(4, dv * 0.25) * (b.m < 100 ? 1 : 0.3);
            b.w.x += wnz * dv * 0.8; b.w.z -= wnx * dv * 0.8;
            // el coche pierde ese momento
            const cvx = -wnx * jb / M, cvz = -wnz * jb / M;
            c.speed += cvx * fx + cvz * fz; c.vl += cvx * rx + cvz * rz;
            b.asleep = false; b.sleepT = 0;
            if (dv > 2 && now - (b.sndT || 0) > 0.3) { b.sndT = now; audio()?.play('crash', { x: b.p.x, z: b.p.z, strength: clamp(b.ref.T.snd * dv / 12, 0.15, 1), volume: 0.4 }); }
          }
        }
      }
      // a pie: se pueden patear los objetos ligeros
      if (st.mode === 'pie') {
        const ex = b.p.x - st.x, ez = b.p.z - st.z, d = Math.hypot(ex, ez), R = b.rad + 0.32;
        if (d < R && d > 1e-4 && b.p.y - b.com < st.y + 0.8) {
          const nx = ex / d, nz = ez / d;
          if (b.m < 80) {
            b.p.x += nx * (R - d); b.p.z += nz * (R - d);
            const vp = st.vx * nx + st.vz * nz, vb = b.v.x * nx + b.v.z * nz;
            if (vp > vb) { b.v.x += nx * (vp - vb) * 1.4; b.v.z += nz * (vp - vb) * 1.4; b.v.y += 0.6 + (vp - vb) * 0.2; b.w.x += nz * 3; b.w.z -= nx * 3; b.asleep = false; b.sleepT = 0; }
          } else { st.x -= nx * (R - d); st.z -= nz * (R - d); }
        }
      }
    }
    // separación simple entre cuerpos
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i], b = bodies[j], dx = b.p.x - a.p.x, dz = b.p.z - a.p.z, R = a.rad + b.rad, d2 = dx * dx + dz * dz;
      if (d2 > R * R || d2 < 1e-8 || Math.abs(a.p.y - b.p.y) > 1.5) continue;
      const d = Math.sqrt(d2), k = (R - d) / d * 0.5, wa = b.m / (a.m + b.m), wb = a.m / (a.m + b.m);
      a.p.x -= dx * k * wa * 2; a.p.z -= dz * k * wa * 2; b.p.x += dx * k * wb * 2; b.p.z += dz * k * wb * 2;
      a.asleep = b.asleep = false;
    }
  }

  // ------------------------------------------------------------------ coches aparcados (cuerpos 2D)
  const parkedGroup = scene.getObjectByName('parked-cars');
  const parkedCars = parkedGroup?.userData.cars || [];
  const parkedMeshes = parkedGroup ? parkedGroup.children.filter(o => o.isInstancedMesh) : [];
  const pBodies = [];
  for (const b of collider.bodies || []) {
    const m = /^parked(\d+)$/.exec(b.tag); if (!m) continue;
    b.car = +m[1]; b.info = parkedCars[b.car]; b.m = 1150; b.I = 1800; b.alarmT = 0; b.lastHit = -1e9;
    pBodies.push(b);
  }
  const awake = new Set();
  const _pm4 = new THREE.Matrix4(), _pe = new THREE.Euler(), _pq = new THREE.Quaternion(), _pp = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
  function placeParked(b) {
    if (!parkedMeshes.length) return;
    const fx = Math.sin(b.h), fz = -Math.cos(b.h), rx = -fz, rz = fx;
    const hF = terrain.height(b.x + fx * 1.3, b.z + fz * 1.3), hB = terrain.height(b.x - fx * 1.3, b.z - fz * 1.3);
    const hR = terrain.height(b.x + rx * 0.75, b.z + rz * 0.75), hL = terrain.height(b.x - rx * 0.75, b.z - rz * 0.75);
    const bounce = b.bounce || 0;
    _pe.set(Math.atan2(hF - hB, 2.6) + bounce * 0.03, -b.h, -Math.atan2(hR - hL, 1.5) + (b.rock || 0) * 0.04, 'YXZ'); _pq.setFromEuler(_pe);
    _pp.set(b.x, (hF + hB + hR + hL) / 4 - 0.02 + Math.abs(bounce) * 0.03, b.z);
    _pm4.compose(_pp, _pq, ONE);
    for (const im of parkedMeshes) { im.setMatrixAt(b.car, _pm4); im.instanceMatrix.needsUpdate = true; }
  }
  const pProbe = { x: 0, z: 0 }, pHits = [], pOpt = { hits: pHits, skip: null };
  // aparcado → coche suelto (player.promoteParked): se oculta su instancia y deja de moverlo este sistema
  const ZERO4 = new THREE.Matrix4().makeScale(0, 0, 0);
  function promote(b) {
    if (!b || b.promoted || b.car == null) return null;
    awake.delete(b); alarmCars.delete(b); b.awake = false; b.vx = b.vz = b.w = 0;
    for (const im of parkedMeshes) { im.setMatrixAt(b.car, ZERO4); im.instanceMatrix.needsUpdate = true; }
    b.promoted = true;
    return { color: b.info?.color ?? 0xe9ebec, x: b.x, z: b.z, h: b.h };
  }
  function stepParked(b, dt) {
    if (b.promoted) { awake.delete(b); return; }
    // neumáticos frenados (marcha metida / freno de mano): fricción de deslizamiento
    const v = Math.hypot(b.vx, b.vz), dec = 0.75 * G * dt;
    if (v <= dec) { b.vx = b.vz = 0; } else { b.vx -= b.vx / v * dec; b.vz -= b.vz / v * dec; }
    const wd = 3.6 * dt; b.w = Math.abs(b.w) <= wd ? 0 : b.w - Math.sign(b.w) * wd;
    b.bounce = (b.bounce || 0) * Math.exp(-5 * dt); b.rock = (b.rock || 0) * Math.exp(-4 * dt);
    let x = b.x + b.vx * dt, z = b.z + b.vz * dt, h = b.h + b.w * dt;
    // contra muros y otros coches: círculos a lo largo del eje
    const fx = Math.sin(h), fz = -Math.cos(h);
    pOpt.skip = b;
    for (let it = 0; it < 2; it++) for (const o of [-1.25, 0, 1.25]) {
      pProbe.x = x + fx * o; pProbe.z = z + fz * o; pHits.length = 0;
      if (!collider.resolve(pProbe, 0.86, pOpt)) continue;
      const dx = pProbe.x - x - fx * o, dz = pProbe.z - z - fz * o, l = Math.hypot(dx, dz);
      x += dx; z += dz;
      if (l > 1e-5) {
        const nx = dx / l, nz = dz / l, vn = b.vx * nx + b.vz * nz;
        if (vn < 0) {
          b.vx -= nx * vn * 1.15; b.vz -= nz * vn * 1.15; b.w *= 0.6;
          // empuja al otro coche aparcado
          for (const hh of pHits) if (hh.body && hh.body !== b && hh.body.m) { hh.body.vx -= nx * vn * 0.45; hh.body.vz -= nz * vn * 0.45; awake.add(hh.body); hh.body.awake = true; }
        }
      }
    }
    collider.moveBody(b, x, z, h);
    placeParked(b);
    if (Math.abs(b.vx) + Math.abs(b.vz) < 0.01 && Math.abs(b.w) < 0.005) { b.awake = false; awake.delete(b); }
  }
  function alarm(b, v) {
    b.lastHit = now;
    if (b.alarmT > 0) return;
    b.alarmT = 9 + (b.car % 4);
    b.alarmPh = 0;
    emitEv('alarma', { x: b.x, z: b.z, car: b.car, v });
  }
  // intermitentes de la alarma (pool pequeño de 4 juegos de pilotos naranjas)
  const blinkMat = new THREE.MeshBasicMaterial({ color: 0xffa21a });
  const blinkGeo = new THREE.BoxGeometry(0.16, 0.09, 0.06);
  const blinkers = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.Group(); g.name = 'fisica-alarma'; g.visible = false;
    for (const [sx, sz] of [[-0.68, -2.03], [0.68, -2.03], [-0.72, 2.05], [0.72, 2.05]]) { const m = new THREE.Mesh(blinkGeo, blinkMat); m.position.set(sx, sz < 0 ? 0.67 : 0.8, sz); g.add(m); }
    scene.add(g); blinkers.push({ g, b: null });
  }
  const alarmCars = new Set();
  function updateAlarms(dt) {
    for (const b of alarmCars) {
      b.alarmT -= dt; b.alarmPh = (b.alarmPh || 0) + dt;
      if (b.alarmT <= 0) { alarmCars.delete(b); continue; }
      // sonido: dos tonos alternos cada 0.45 s
      const k = Math.floor(b.alarmPh / 0.45), kp = Math.floor((b.alarmPh - dt) / 0.45);
      if (k !== kp) audio()?.play('honk', { x: b.x, z: b.z, duration: 0.2, pitch: k % 2 ? 1.35 : 1.1, volume: 0.55 });
    }
    // asignar pilotos a las alarmas más cercanas a la cámara
    const list = [...alarmCars].sort((a, b) => ((a.x - camera.position.x) ** 2 + (a.z - camera.position.z) ** 2) - ((b.x - camera.position.x) ** 2 + (b.z - camera.position.z) ** 2));
    blinkers.forEach((bl, i) => {
      const b = list[i]; bl.b = b || null;
      if (!b) { bl.g.visible = false; return; }
      bl.g.visible = (b.alarmPh % 0.9) < 0.45;
      const fx = Math.sin(b.h), fz = -Math.cos(b.h);
      bl.g.position.set(b.x, terrain.height(b.x, b.z), b.z); bl.g.rotation.set(0, -b.h, 0);
      void fx; void fz;
    });
  }

  // ------------------------------------------------------------------ eventos del jugador → efectos
  const st = player.state;
  const sparkCD = new Map();
  let lastTreeLeaves = -1;
  function handleEvents() {
    const evs = player.events; if (!evs) return;
    for (const e of evs) {
      if (e.type === 'impacto') {
        if (e.kind === 'aparcado' && e.body) {
          const b = e.body; b.awake = true; awake.add(b);
          if (e.v > 0.8) { alarm(b, e.v); alarmCars.add(b); b.bounce = Math.min(1, e.v / 6); b.rock = (b.rock || 0) + Math.min(1, e.v / 8) * (((b.car * 7) % 2) ? 1 : -1); }
        }
        // chispas al rozar (muros y coches) con velocidad tangencial
        if ((e.kind === 'muro' || e.kind === 'aparcado' || e.kind === 'coche' || e.kind === 'trafico') && e.vt > 2.5) {
          const k = Math.round(e.x * 2) + ',' + Math.round(e.z * 2);
          if (now - (sparkCD.get(k) || -1) > 0.04) {
            sparkCD.set(k, now);
            const c = e.car || st.car, fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
            const vx = fx * c.speed, vz = fz * c.speed;
            parts.emit('chispa', clamp(e.vt * 0.7, 2, 10) | 0, e.x, c.y + 0.45, e.z, vx * 0.5 + e.nx * 1.5, 1.2, vz * 0.5 + e.nz * 1.5, 1.6);
          }
        }
        if (e.ref?.tree && e.v > 1.5 && now - lastTreeLeaves > 0.25) {
          lastTreeLeaves = now;
          const r = e.ref, n = clamp(8 + e.v * 3, 8, 50) | 0;
          parts.emit('hoja', n, e.x, r.y + r.crown, e.z, 0, -0.5, 0, 2.6);
          parts.emit('hoja', n >> 2, e.x, r.y + 1.5, e.z, 0, 0.5, 0, 1.4);
          emitEv('golpe', { x: e.x, z: e.z, kind: 'arbol', v: e.v });
        }
        // farolas, señales y pilonas: se doblan con golpes medianos
        if (e.ref && e.ref.T && e.ref.T.bendV && e.v > e.ref.T.bendV) bend(e.ref, e.v, e.nx, e.nz);
        if (e.ref && !e.ref.tree && e.v > 2 && e.ref.T && !e.ref.T.bendV) {
          // obstáculo que resiste (bolardo de fundición, armario…): golpe seco
          if (now - (e.ref.sndT || 0) > 0.4) { e.ref.sndT = now; audio()?.play('crash', { x: e.x, z: e.z, strength: clamp(e.v / 10, 0.2, 1.1), volume: 0.6 }); }
        }
      } else if (e.type === 'atropello') {
        audio()?.play('crash', { x: e.x, z: e.z, strength: 0.3, volume: 0.5 });
      }
    }
    evs.length = 0;
  }

  // ------------------------------------------------------------------ partículas del coche
  let emitAcc = { humo: 0, polvo: 0, motor: 0 };
  function carParticles(dt) {
    const c = st.car; if (!c) return;
    const inCar = st.mode === 'coche';
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), rx = -fz, rz = fx;
    const sp = Math.abs(c.speed);
    const dusty = c.surf === 'tierra' || c.surf === 'hierba';
    // humo de neumáticos (asfalto) / tierra levantada (campo)
    const slip = Math.max(c.slipR || 0, (c.slipF || 0) * 0.8);
    const smokeRate = !dusty && !c.air ? clamp((slip - 2.6) * 9, 0, 45) : 0;
    const dustRate = dusty && !c.air ? clamp(sp * 1.4 + slip * 5, 0, 50) * (sp > 1.5 || slip > 2 ? 1 : 0) : 0;
    for (const [kind, rate] of [['humo', smokeRate], ['polvo', dustRate]]) {
      emitAcc[kind] += rate * dt;
      while (emitAcc[kind] >= 1) {
        emitAcc[kind] -= 1;
        const side = (emitAcc.flip = !emitAcc.flip) ? 1 : -1;
        const o = (c.slipF || 0) > (c.slipR || 0) && c.drive === 'FWD' ? 1.27 : -1.28;
        const x = c.x + fx * o + rx * side * 0.75, z = c.z + fz * o + rz * side * 0.75;
        const vx = fx * c.speed * 0.25 - fz * c.vl * 0.2, vz = fz * c.speed * 0.25 + fx * c.vl * 0.2;
        parts.emit(kind, 1, x, c.y + 0.25, z, vx, 0.2, vz, kind === 'polvo' ? 0.9 : 0.6);
        if (kind === 'polvo' && slip > 3) parts.emit('tierra', 1, x, c.y + 0.15, z, -fx * 2 + vx, 2.2, -fz * 2 + vz, 1.2);
      }
    }
    if (!inCar && sp < 0.1) emitAcc.humo = emitAcc.polvo = 0;
    // motor dañado
    const dm = c.dmg || 0;
    if (dm > 0.45) {
      emitAcc.motor += clamp((dm - 0.45) * 30, 0, 18) * dt;
      while (emitAcc.motor >= 1) { emitAcc.motor -= 1; parts.emit('motor', 1, c.x + fx * 1.55, c.y + 0.95, c.z + fz * 1.55, fx * c.speed * 0.6, 0.6, fz * c.speed * 0.6, 0.35, dm > 0.8 ? [0.12, 0.12, 0.12] : null); }
    }
  }

  // ------------------------------------------------------------------ actualización
  let checkT = 0;
  function update(dt) {
    const ta = performance.now();
    dt = Math.min(dt, 0.1); now += dt;
    handleEvents();
    // coches aparcados despiertos
    for (const b of awake) stepParked(b, dt);
    updateAlarms(dt);
    // cuerpos sueltos
    const nSub = dt > 1 / 70 ? 2 : 1, h = dt / nSub;
    let act = 0;
    for (const b of bodies) {
      if (b.asleep) continue;
      act++;
      for (let s = 0; s < nSub; s++) stepBody(b, h);
      placeMesh(b);
    }
    if (bodies.length) carVsBodies();
    for (const b of bodies) if (!b.asleep) placeMesh(b);
    stats.active = act; stats.parkedAwake = awake.size;
    // piezas fusionadas: reaplicar si el búfer se ha rehecho
    if (mods.length) applyMods(false);
    // matrices fuente cambiadas: recompactar esos CellSet ya
    if (touched.size) { for (const s of touched) s.update?.(camera.position.x, camera.position.z); touched.clear(); }
    // vuelta a su sitio (no visibles y al cabo de un rato)
    if ((checkT -= dt) <= 0) {
      checkT = 0.5;
      _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(_pm);
      const cx = camera.position.x, cz = camera.position.z;
      for (const b of bodies.slice()) {
        const ref = b.ref;
        if (now - b.t < RESPAWN_T || (now - b.t < 90 && !b.asleep)) continue;
        if (seen(b.p.x, b.p.y, b.p.z, 3) || seen(ref.x, ref.y + 1, ref.z, 3)) continue;
        restore(ref);
      }
      for (const ref of props) if (ref.state === 'doblado' && now - ref.t > RESPAWN_T * 2 && !seen(ref.x, ref.y + 1.5, ref.z, 4)) { unbend(ref); ref.state = 'fijo'; ref.saveM = null; }
      for (const b of pBodies) {
        if (b.promoted || b.awake || now - b.lastHit < 60) continue;
        if (Math.abs(b.x - b.x0) + Math.abs(b.z - b.z0) + Math.abs(b.h - b.h0) < 0.02) continue;
        if ((b.x - cx) ** 2 + (b.z - cz) ** 2 < 60 * 60 || seen(b.x, b.info?.y ?? terrain.height(b.x, b.z), b.z, 3) || seen(b.x0, terrain.height(b.x0, b.z0), b.z0, 3)) continue;
        collider.moveBody(b, b.x0, b.z0, b.h0); b.vx = b.vz = b.w = 0; b.bounce = b.rock = 0; placeParked(b);
      }
    }
    carParticles(dt);
    parts.floor(terrain.height);
    parts.update(dt, camera, renderer);
    const ms = performance.now() - ta;
    stats.ms += (ms - stats.ms) * 0.05; stats.msMax = Math.max(stats.msMax * 0.995, ms);
  }

  stats.init = Math.round(performance.now() - t0);
  console.info(`fisica: ${stats.props} piezas de mobiliario, ${nTrees} troncos, ${pBodies.length} coches aparcados empujables, init ${stats.init} ms`);
  return {
    update, stats, props, bodies, parked: pBodies, particles: parts, promote, alarm: (b, v = 2) => { alarm(b, v); alarmCars.add(b); },
    on(name, fn) { (listeners[name] ||= []).push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn); }; },
    // depuración / pruebas
    knockNearest(x, z, v = 8) { let best = null, bd = 1e9; for (const r of props) { if (!r.knock || r.state === 'suelto') continue; const d = (r.x - x) ** 2 + (r.z - z) ** 2; if (d < bd) { bd = d; best = r; } } if (best) best.knock({ x: best.x, z: best.z, vx: v, vz: 0, vy: 2, closing: v }); return best; },
  };
}
