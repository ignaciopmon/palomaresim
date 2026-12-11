import * as THREE from 'three';
import { makePerson, animatePerson, makeCar, animateCar, CAR_COLORS, CAR_DIMS, CAR_KINDS } from './models.js';
import { curbSpot } from './traffic.js';
import { makeSurface, SURF } from './fisica-suelo.js';
import { obbContact } from './collide.js';
import { newDano, impacto, danoGlobal, efectos, reparar, dimsOf } from './danos-coche.js';

// Convención: heading 0 = norte (-z), positivo hacia el este (+x). En el sistema del coche:
// "o" = longitudinal (+ adelante), "l" = lateral (+ derecha); yawRate > 0 = gira a la derecha.
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = THREE.MathUtils.clamp;
const G = 9.81;

// ------------------------------------------------------------------ parámetros del coche
// Modelo de vehículo: sólido 2D (x, z, rumbo) con fuerzas por eje (modelo bicicleta con curva de
// deslizamiento y círculo de fricción) + caja con 3 grados de libertad verticales (altura, cabeceo,
// balanceo) sobre 4 muelle-amortiguadores. Las cargas de las ruedas salen de los muelles, así que la
// transferencia de peso (frenar, acelerar, girar, aterrizar) cambia el agarre de cada eje.
// Choques: sólido rígido 2D (masa e inercia reales) contra muros, mobiliario, coches aparcados, el tráfico y
// otros coches sueltos: impulso en el punto de contacto con restitución baja (la chapa se deforma) y rozamiento
// de Coulomb; la energía que se pierde en cada golpe la absorbe la carrocería (danos-coche.js).
export const CAR = {
  m: 1250,               // kg
  Iz: 2150,              // inercia de guiñada (kg·m²)
  Ip: 1700, Ir: 520,     // inercias de cabeceo y balanceo
  a: 1.27, b: 1.28,      // CdG → eje delantero / trasero (m)
  hCG: 0.58,             // altura del CdG (transferencia de carga)
  power: 54000,          // W en las ruedas (≈ 90 CV de motor menos transmisión y cambios): 0–100 en ~11,6 s
  fEng: 5000,            // fuerza máxima de tracción en 1ª (N; ≈ 0,4 g): 0–50 en ~3,7 s (medido: antes 2,9 / 9,1 s)
  vMax: 32,              // m/s (≈ 115 km/h, limitador)
  vRev: 7, fRev: 4200,   // marcha atrás
  brakeF: 16000, bias: 0.66,          // freno de servicio (ABS + reparto: el trasero no pasa de ~55% de su agarre)
  handMu: 0.8,           // freno de mano: el eje trasero se bloquea y desliza con 0.8·μ
  engBrake: 420, engBrakeK: 24,       // freno motor: N + N/(m/s)
  cd: 0.42,              // resistencia aerodinámica (N/(m/s)²)
  steerMax: 0.6, steerRate: 2.7, steerBack: 4.5,
  alphaF: 0.15, alphaR: 0.115,        // ángulo de deriva del pico de agarre (rad): delante más blando → subviraje
  slide: 0.76,           // agarre en deslizamiento / agarre máximo
  k: 33000, damp: 2700,  // muelle y amortiguador por rueda
  bumpTravel: 0.13,      // recorrido de compresión antes del tope
  drive: 'RWD',          // 'RWD' (propulsión) o 'FWD' (tracción), tecla X
  wheelBase: CAR_DIMS.wheelBase,
};
const REST = CAR.m * G / 4 / CAR.k;      // compresión estática (≈ 9 cm): recorrido de extensión disponible
const WHEELS = [[CAR.a, -CAR_DIMS.track / 2], [CAR.a, CAR_DIMS.track / 2], [-CAR.b, -CAR_DIMS.track / 2], [-CAR.b, CAR_DIMS.track / 2]];   // FL FR RL RR
const HL = CAR_DIMS.length / 2, HWD = CAR_DIMS.width / 2;
// círculos que aproximan la carrocería (longitudinal, lateral, radio): perímetro + tres interiores
const CAR_CIRCLES = (() => {
  const out = [[1.1, 0, 0.7], [0, 0, 0.7], [-1.1, 0, 0.7]];
  const O = CAR_DIMS.length / 2 - 0.3, Lt = CAR_DIMS.width / 2 - 0.3;
  for (let i = 0; i <= 8; i++) { const o = -O + 2 * O * i / 8; out.push([o, Lt, 0.3], [o, -Lt, 0.3]); }
  for (let i = 1; i < 3; i++) { const l = -Lt + 2 * Lt * i / 3; out.push([O, l, 0.3], [-O, l, 0.3]); }
  return out;
})();
// ------------------------------------------------------------------ física por tipología (models.js: CAR_KINDS)
// Cada coche suelto lleva su juego de parámetros (c.K): masa, inercias, batalla y posición del CdG (los ejes del
// modelo), vía, huella (círculos de colisión), potencia, altura del CdG y suspensión con la misma frecuencia
// propia. El compacto es exactamente CAR. Masas en orden de marcha de turismos del parque español.
const KIND_PHYS = {
  //            kg    kW   CdG(m)  v máx  Cx·A rel.  agarre rel. (neumático comercial/mixto/viejo, CdG alto)
  compacto:    [1250, 66,  0.58,  32,   1,     1],
  utilitario:  [1040, 55,  0.56,  31,   0.92,  1],
  berlina:     [1420, 85,  0.55,  33,   1.02,  1],
  suv:         [1560, 92,  0.68,  32,   1.18,  0.95],
  monovolumen: [1500, 81,  0.64,  31,   1.15,  0.95],
  todoterreno: [1780, 80,  0.74,  29,   1.35,  0.86],
  antiguo:     [ 830, 34,  0.54,  27,   0.95,  0.85],
  furgoneta:   [1700, 70,  0.76,  30,   1.4,   0.87],
  furgon:      [2650, 103, 0.85,  30,   1.75,  0.84],
};
const SPECS = new Map();
export function carSpec(kind) {
  if (!CAR_KINDS[kind] || !KIND_PHYS[kind]) kind = 'compacto';
  let K = SPECS.get(kind); if (K) return K;
  const sp = CAR_KINDS[kind], [m, kW, hCG, vMax, cdk, muK] = KIND_PHYS[kind], r = m / CAR.m;
  const L = sp.L, W = sp.W, gyr = (L * L + W * W) / (CAR_DIMS.length ** 2 + CAR_DIMS.width ** 2);
  K = { ...CAR, kind, m, power: kW * 1000 * CAR.power / 66000, fEng: CAR.fEng * r * Math.min(1.1, (kW / 66) / r * 0.5 + 0.5), vMax, hCG,
    Iz: CAR.Iz * r * gyr, Ip: CAR.Ip * r * (L / CAR_DIMS.length) ** 2, Ir: CAR.Ir * r * (W / CAR_DIMS.width) ** 2,
    a: sp.fz, b: -sp.rz, wheelBase: sp.fz - sp.rz, track: sp.track, wheelR: sp.R,
    k: CAR.k * r, damp: CAR.damp * r, brakeF: CAR.brakeF * r, fRev: CAR.fRev * r, engBrake: CAR.engBrake * r, engBrakeK: CAR.engBrakeK * r,
    cd: CAR.cd * cdk, muK, HL: L / 2, HWD: W / 2 };
  K.wheels = [[K.a, -K.track / 2], [K.a, K.track / 2], [-K.b, -K.track / 2], [-K.b, K.track / 2]];
  K.circles = (() => {
    const out = [[K.HL - 0.95, 0, 0.7], [0, 0, 0.7], [-(K.HL - 0.95), 0, 0.7]];
    const O = K.HL - 0.3, Lt = K.HWD - 0.3, n = Math.max(8, Math.round(O * 4.5));
    for (let i = 0; i <= n; i++) { const o = -O + 2 * O * i / n; out.push([o, Lt, 0.3], [o, -Lt, 0.3]); }
    for (let i = 1; i < 3; i++) { const l = -Lt + 2 * Lt * i / 3; out.push([O, l, 0.3], [-O, l, 0.3]); }
    return out;
  })();
  if (kind === 'compacto') Object.assign(K, CAR, { kind, muK: 1, HL, HWD, wheelR: CAR_DIMS.wheelR, track: CAR_DIMS.track, circles: CAR_CIRCLES, wheels: WHEELS });
  K.REST = K.m * G / 4 / K.k;
  K.dims = dimsOf(K.HL, K.HWD, K.wheels);
  SPECS.set(kind, K);
  return K;
}
// curva de agarre lateral: sube lineal-suave hasta el pico (x = 1) y cae hasta "slide" en x = 3
function tireCurve(x) {
  if (x < 1) return x * (2 - x);
  return 1 - (1 - CAR.slide) * Math.min(1, (x - 1) / 2);
}
// masa e inercia de los vehículos del tráfico según su tipo (npc.js)
export function npcMass(v) {
  const tp = v.tp || {};
  if (tp.bus) return { m: 11500, I: 11500 * (4 * v.halfL * v.halfL + 4 * v.halfW * v.halfW) / 12 };
  if (tp.moto) return { m: 230, I: 60 };
  if (tp.tractor) return { m: 3200, I: 5200 };
  if (tp.patrol || v.type === 'patrol') return { m: 1350, I: 2300 };
  const m = v.type === 'van' ? 1900 : 1250;
  return { m, I: m * (4 * v.halfL * v.halfL + 4 * v.halfW * v.halfW) / 12 };
}

// personaje a pie
const WALK = { walk: 2.4, run: 6.5, acc: 12, dec: 16, air: 3, jump: 4.7, step: 0.36, r: 0.32 };

// ------------------------------------------------------------------ coches pisables a pie (por zonas)
// Altura de la chapa sobre la base del coche a lo largo del eje (s hacia delante, models.js: CAR_KINDS.top/gh):
// capó y maletero siguen el perfil de la cintura; el habitáculo (parabrisas + techo + luneta) es un bloque a la
// altura del techo (el cristal no se sube andando: hay que saltar del capó al techo). Furgonetas: caja alta.
const CAR_TOPS = new Map();
export function carTopProfile(kind) {
  let P = CAR_TOPS.get(kind); if (P) return P;
  const sp = CAR_KINDS[kind] || CAR_KINDS.compacto, gh = sp.gh, top = sp.top;
  const at = s => { if (s <= top[0][0]) return top[0][1]; for (let i = 1; i < top.length; i++) if (s <= top[i][0]) { const a = top[i - 1], b = top[i], t = (s - a[0]) / (b[0] - a[0] || 1); return a[1] + (b[1] - a[1]) * t; } return top[top.length - 1][1]; };
  const HL = sp.L / 2, HW = sp.W / 2, N = 48, y = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) { const s = -HL + 2 * HL * i / N; y[i] = s < gh.a0 && s > gh.c0 ? Math.max(gh.roof, at(s)) : at(s); }
  P = { kind, HL, HW, N, y, roof: gh.roof, hood: at((gh.a0 + HL) / 2), trunk: at((gh.c0 - HL) / 2) };
  P.h = s => { const u = (s + HL) / (2 * HL) * N; if (u <= 0) return y[0]; if (u >= N) return y[N]; const i = u | 0; return Math.max(y[i], y[Math.min(N, i + 1)]); };
  CAR_TOPS.set(kind, P);
  return P;
}

export function createPlayer(scene, camera, dom, terrain, collider, spawn) {
  const person = makePerson(); scene.add(person);
  const h0 = spawn.heading || 0;
  const cars = [];                     // coches físicos sueltos: el del jugador, robados, abandonados
  let carSeq = 0;
  function makeFreeCar(color, x, z, heading, opts = {}) {
    const mesh = makeCar(color, { damage: true }); scene.add(mesh);
    const K = carSpec(mesh.userData.kind);
    const c = {
      id: carSeq++, color, mesh, owned: !!opts.owned, stolen: !!opts.stolen, from: opts.from || null,
      x, z, heading, speed: 0, steer: 0, vl: 0, yawRate: 0, braking: false, hit: 0, y: terrain.height(x, z), pitch: 0, roll: 0,
      vy: 0, pv: 0, rv: 0, air: false, airT: 0, dmg: 0, surf: 'asfalto', slipF: 0, slipR: 0, spin: 0, lock: false, accLong: 0, accLat: 0, slope: 0,
      load: [0, 0, 0, 0], drive: CAR.drive, dano: opts.dano || newDano(K.dims), surfT: 0, t: 0, lastUse: 0, alarm: 0, K, kind: K.kind,
      wst: K.wheels.map(([o, l]) => ({ o, l, g: null, gv: 0, F: 0, off: 0, cls: -1, bump: 0, bs: 0, surf: SURF.asfalto, s: 0, comp: 0 })),
    };
    if (!c.dano.dims) c.dano.dims = K.dims;     // daños de antes (tráfico): en las medidas de su tipología
    c.dmg = danoGlobal(c.dano);
    // cuerpo en el colisionador: el tráfico, los peatones y la cámara lo ven como un obstáculo más
    c.body = opts.body || collider.addBody?.('suelto' + c.id, x, z, heading, K.HL + 0.05, K.HWD + 0.03);
    if (c.body) { c.body.free = c; c.body.m = undefined; if (opts.body) collider.moveBody(c.body, x, z, heading); }
    cars.push(c);
    return c;
  }
  function syncBody(c) {
    const b = c.body; if (!b) return;
    if (b.x !== c.x || b.z !== c.z || b.h !== c.heading) collider.moveBody(b, c.x, c.z, c.heading);
  }
  // quitar un coche suelto del mundo (los abandonados lejos, para no acumularlos)
  function removeFreeCar(c) {
    if (c === st.car) return false;
    const i = cars.indexOf(c); if (i < 0) return false;
    cars.splice(i, 1); scene.remove(c.mesh); collider.removeBody?.(c.body);
    c.mesh.traverse(o => { if (o.isMesh) o.geometry?.dispose?.(); });
    c.removed = true; api.onRemove?.(c);
    return true;
  }
  const st = {
    mode: 'pie', x: spawn.x, z: spawn.z, heading: h0, speed: 0,
    car: null,
    camYaw: h0, camPitch: 0.28, camDist: 6, walkT: 0,
    y: 0, vy: 0, air: false, vx: 0, vz: 0, stun: 0, shake: 0, lookBack: false,
    salud: 100, saludT: 0, rag: null, cojera: 0, golpeDV: 0, ko: 0,
  };
  st.car = makeFreeCar(CAR_COLORS[0], spawn.x + 4, spawn.z + 2, h0, { owned: true });
  st.y = terrain.height(st.x, st.z);
  const api = { surfOverride: null, cars, makeFreeCar, removeFreeCar, golpes: [] };   // golpes: últimos daños al coche propio (pruebas)  // surfOverride: forzar un firme (pruebas)
  Object.defineProperty(api, 'car', { get: () => st.car.mesh });
  const events = [];                   // impactos, chispas, golpes: los consumen danos.js y fisica.js
  const emit = e => { if (events.length < 64) events.push(e); };
  const keys = new Set();
  let lastMouse = -1e9, now = 0, camD = st.camDist, jumpQ = false;
  // modo admin (mapa grande, clic derecho): el HUD pide ir a un punto
  addEventListener('palomaresim:ir', (e) => { const d = e.detail || {}; rescue(+d.x, +d.z); });
  addEventListener('keydown', e => {
    keys.add(e.code);
    if (e.code === 'KeyF' && !e.repeat) toggleCar();
    if (e.code === 'KeyR' && !e.repeat && !e.ctrlKey && !e.metaKey) rescue();
    if (e.code === 'Space' && !e.repeat && st.mode === 'pie') jumpQ = true;
    if (e.code === 'KeyX' && !e.repeat && st.mode === 'coche') {
      st.car.drive = st.car.drive === 'RWD' ? 'FWD' : 'RWD';
      notice(st.car.drive === 'RWD' ? 'Propulsión trasera (más fácil de cruzar)' : 'Tracción delantera (más noble)', 2);
    }
    if (e.code === 'KeyP' && !e.repeat && st.mode === 'coche') repair(false);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  // ratón «en bruto» (sin la aceleración del sistema) si el navegador lo admite; si no, la captura normal
  dom.addEventListener('click', () => {
    if (document.pointerLockElement === dom || !dom.requestPointerLock) return;
    let r; try { r = dom.requestPointerLock({ unadjustedMovement: true }); } catch (_) { r = null; }
    if (r && typeof r.catch === 'function') r.catch(() => { try { dom.requestPointerLock(); } catch (_) { /* sin captura */ } });
    else if (r === null) { try { dom.requestPointerLock(); } catch (_) { /* sin captura */ } }
  });
  // Cámara con el ratón: movementX/Y se ACUMULAN entre fotogramas y se aplican enteros una vez por fotograma
  // (el ángulo girado no depende de los fps ni hay suavizado que meta retardo). Se descartan los saltos
  // espurios del navegador justo al capturar/soltar el puntero (primer evento con un movementX enorme).
  // Sensibilidad: localStorage 'palomaresim.sensibilidad' (multiplicador 0,3–3; 1 = 0,0026 rad por píxel).
  const MOUSE_K = 0.0026, MOUSE_KY = 0.0022;
  let sens = 1, lockT = -1e9, mdx = 0, mdy = 0;
  const readSens = () => { try { const v = parseFloat(localStorage.getItem('palomaresim.sensibilidad')); sens = Number.isFinite(v) ? clamp(v, 0.3, 3) : 1; } catch (_) { sens = 1; } };
  readSens();
  addEventListener('palomaresim:sensibilidad', readSens);
  addEventListener('storage', e => { if (e.key === 'palomaresim.sensibilidad') readSens(); });
  document.addEventListener('pointerlockchange', () => { lockT = performance.now(); mdx = mdy = 0; });
  function mouseLook(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (Math.abs(dx) > 400 || Math.abs(dy) > 400) return;           // salto espurio (cambio de captura, alt-tab)
    mdx += dx; mdy += dy; lastMouse = now;
  }
  function applyMouse() {
    if (!mdx && !mdy) return;
    st.camYaw += mdx * MOUSE_K * sens;
    st.camPitch = clamp(st.camPitch + mdy * MOUSE_KY * sens, -0.15, 1.35);
    mdx = mdy = 0;
  }
  addEventListener('mousemove', e => {
    if (document.pointerLockElement !== dom) return;
    if (performance.now() - lockT < 60) return;                       // primer evento tras capturar: suele venir corrupto
    mouseLook(e.movementX, e.movementY);
  });
  addEventListener('wheel', e => { st.camDist = clamp(st.camDist * (e.deltaY > 0 ? 1.1 : 0.9), 2.5, 40); }, { passive: true });
  const gctx = () => globalThis.__game?.ctx;

  // ------------------------------------------------------------ suelo (tipo de firme) — se crea al tener el pueblo
  let surface = null;
  const getTown = () => spawn.town || globalThis.__game?.town;
  function surfAt(x, z) {
    if (api.surfOverride) return api.surfOverride;
    if (!surface) { const t = getTown(); if (!t) return SURF.asfalto; surface = makeSurface(t); }
    return surface.at(x, z);
  }

  // ------------------------------------------------------------ choques: impulso entre dos sólidos 2D
  // A y B: { m, I, x, z, vx, vz, w } (B con m = Infinity es fijo). n: normal de B hacia A en el punto (px,pz).
  // Devuelve { j, vn, vt, dE } (impulso normal, velocidad de acercamiento, de roce y energía disipada).
  const RES = { j: 0, vn: 0, vt: 0, dE: 0, jt: 0 };
  function solveContact(A, B, px, pz, nx, nz, e, mu) {
    const rAx = px - A.x, rAz = pz - A.z, rBx = px - B.x, rBz = pz - B.z;
    const vax = A.vx - A.w * rAz, vaz = A.vz + A.w * rAx, vbx = B.vx - B.w * rBz, vbz = B.vz + B.w * rBx;
    const rvx = vax - vbx, rvz = vaz - vbz, vn = rvx * nx + rvz * nz;
    RES.j = 0; RES.vn = vn; RES.vt = 0; RES.dE = 0; RES.jt = 0;
    if (vn >= -0.02) return RES;
    const iA = 1 / A.m, iB = Number.isFinite(B.m) ? 1 / B.m : 0, iIA = 1 / A.I, iIB = Number.isFinite(B.I) ? 1 / B.I : 0;
    const kA = rAx * nz - rAz * nx, kB = rBx * nz - rBz * nx;
    const invM = iA + kA * kA * iIA + iB + kB * kB * iIB;
    const j = -(1 + e) * vn / invM;
    const tx = -nz, tz = nx, vt = rvx * tx + rvz * tz;
    const kAt = rAx * tz - rAz * tx, kBt = rBx * tz - rBz * tx;
    const invMt = iA + kAt * kAt * iIA + iB + kBt * kBt * iIB;
    const jt = clamp(-vt / invMt, -mu * j, mu * j);
    const Jx = nx * j + tx * jt, Jz = nz * j + tz * jt;
    const ke = b => (Number.isFinite(b.m) ? 0.5 * b.m * (b.vx * b.vx + b.vz * b.vz) + 0.5 * b.I * b.w * b.w : 0);
    const E0 = ke(A) + ke(B);
    A.vx += Jx * iA; A.vz += Jz * iA; A.w += (rAx * Jz - rAz * Jx) * iIA;
    B.vx -= Jx * iB; B.vz -= Jz * iB; B.w -= (rBx * Jz - rBz * Jx) * iIB;
    RES.j = j; RES.jt = jt; RES.vt = vt; RES.dE = Math.max(0, E0 - ke(A) - ke(B));
    return RES;
  }
  // cuerpo rígido del coche en coordenadas de mundo (y vuelta)
  const BA = { m: CAR.m, I: CAR.Iz, x: 0, z: 0, vx: 0, vz: 0, w: 0 }, BB = { m: 0, I: 0, x: 0, z: 0, vx: 0, vz: 0, w: 0 };
  function bodyFromCar(c, B) {
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    B.m = c.K.m; B.I = c.K.Iz; B.x = c.x; B.z = c.z; B.vx = fx * c.speed - fz * c.vl; B.vz = fz * c.speed + fx * c.vl; B.w = c.yawRate;
    return B;
  }
  function carFromBody(c, B) {
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    c.speed = B.vx * fx + B.vz * fz; c.vl = B.vx * -fz + B.vz * fx; c.yawRate = clamp(B.w, -5, 5);
  }
  // punto y dirección de mundo → sistema del coche (lo, la)
  function toLocal(c, px, pz, out) {
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), dx = px - c.x, dz = pz - c.z;
    out.lo = dx * fx + dz * fz; out.la = dx * -fz + dz * fx; return out;
  }
  const _L = { lo: 0, la: 0 };
  // daño por un golpe: E (J) en el punto (px,pz), empujado en la dirección (nx,nz) de mundo
  function damageCar(c, px, pz, nx, nz, E, opts) {
    if (!c?.dano || E < 300) return 0;
    toLocal(c, px, pz, _L);
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    const d = impacto(c.dano, _L.lo, _L.la, nx * fx + nz * fz, nx * -fz + nz * fx, E, opts);
    if (c === st.car) { const H = api.golpes; H.push({ E: Math.round(E), d: +d.toFixed(3), narrow: !!opts?.narrow, src: opts?.src || '' }); if (H.length > 16) H.shift(); }
    c.dmg = danoGlobal(c.dano);
    return d;
  }
  api.damageCar = damageCar;

  // ------------------------------------------------------------ colisiones del coche
  // Resuelve los círculos de la carrocería contra muros, coches aparcados (cuerpos móviles) y obstáculos
  // (mobiliario, troncos); corrige la posición y luego aplica un impulso en el punto de contacto.
  const hitsBuf = [], q = { x: 0, z: 0 }, carOpt = { mask: 1, hits: hitsBuf, skipFree: true };
  const agg = { w: 0, px: 0, pz: 0, nx: 0, nz: 0, circle: null, seg: -1, dmax: 0 };
  const bodyAgg = new Map();
  // contorno de colisión que encoge con la chapa hundida (si no, quedaría un hueco entre el morro arrugado y
  // el muro): cada círculo retrocede lo que se ha hundido su zona
  function circlesFor(c) {
    const D = c.dano;
    if (c.circV === D.ver && c.circ) return c.circ;
    const k = D.crush, OMAX = c.K.HL - 0.3, LMAX = c.K.HWD - 0.3;
    c.circ = c.K.circles.map(([o, l, r]) => {
      let o2 = o, l2 = l;
      if (o > 0.6) o2 -= Math.min(k.f, 0.7) * clamp((o - 0.6) / (OMAX - 0.6), 0, 1);
      if (o < -0.6) o2 += Math.min(k.r, 0.7) * clamp((-o - 0.6) / (OMAX - 0.6), 0, 1);
      if (l > 0.2) l2 -= Math.min(k.d, 0.35) * clamp((l - 0.2) / (LMAX - 0.2), 0, 1);
      if (l < -0.2) l2 += Math.min(k.l, 0.35) * clamp((-l - 0.2) / (LMAX - 0.2), 0, 1);
      return [o2, l2, r];
    });
    c.circV = D.ver;
    return c.circ;
  }
  function pushCar(c, impulses = true) {
    let any = false;
    agg.w = agg.px = agg.pz = agg.nx = agg.nz = agg.dmax = 0; agg.circle = null; agg.seg = -1; bodyAgg.clear();
    for (let it = 0; it < 3; it++) {
      let moved = false;
      for (const [o, l, r] of circlesFor(c)) {
        const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
        const ax_ = fx * o - fz * l, az_ = fz * o + fx * l;
        q.x = c.x + ax_; q.z = c.z + az_;
        hitsBuf.length = 0;
        if (!collider.resolve(q, r, carOpt)) continue;
        const dx = q.x - c.x - ax_, dz = q.z - c.z - az_;
        if (dx * dx + dz * dz < 1e-8) continue;
        for (const hh of hitsBuf) {
          const px = c.x + ax_ - hh.nx * r, pz = c.z + az_ - hh.nz * r, w = hh.d + 1e-3;
          if (hh.body?.free) continue;
          if (hh.body) {
            let B = bodyAgg.get(hh.body); if (!B) bodyAgg.set(hh.body, B = { w: 0, px: 0, pz: 0, nx: 0, nz: 0 });
            B.w += w; B.px += px * w; B.pz += pz * w; B.nx += hh.nx * w; B.nz += hh.nz * w;
          } else {
            agg.w += w; agg.px += px * w; agg.pz += pz * w; agg.nx += hh.nx * w; agg.nz += hh.nz * w;
            if (hh.circle) agg.circle = hh.circle;
            if (hh.seg >= 0 && hh.d > agg.dmax) { agg.dmax = hh.d; agg.seg = hh.seg; }
          }
        }
        // corrección de posición repartida entre traslación y giro (como un pseudo-impulso en el punto)
        const k2 = o * o + l * l, sh = k2 / (k2 + 2.2);
        c.x += dx * (1 - sh * 0.5); c.z += dz * (1 - sh * 0.5);
        c.heading += (ax_ * dz - az_ * dx) / (k2 + 2.2) * 0.5;
        any = moved = true;
      }
      if (!moved) break;
    }
    if (!any || !impulses) return any;
    if (agg.w > 0) {
      const nl = Math.hypot(agg.nx, agg.nz) || 1;
      const ref = agg.circle?.ref;
      contactStatic(c, agg.px / agg.w, agg.pz / agg.w, agg.nx / nl, agg.nz / nl, ref ? (ref.kind || 'obstaculo') : 'muro', ref, agg.seg);
    }
    for (const [b, B] of bodyAgg) {
      const nl = Math.hypot(B.nx, B.nz) || 1;
      contactParked(c, B.px / B.w, B.pz / B.w, B.nx / nl, B.nz / nl, b);
    }
    return any;
  }

  // golpe contra algo fijo (muro, tapia, bolardo, árbol)
  function contactStatic(c, px, pz, nx, nz, kind, ref, seg) {
    bodyFromCar(c, BA); BB.m = Infinity; BB.I = Infinity; BB.x = px; BB.z = pz; BB.vx = BB.vz = BB.w = 0;
    // la chapa se deforma: poco rebote a partir de unos km/h
    const vn0 = -((BA.vx - BA.w * (pz - BA.z)) * nx + (BA.vz + BA.w * (px - BA.x)) * nz);
    const e = vn0 > 3 ? 0.12 : 0.3, mu = kind === 'arbol' ? 0.5 : 0.4;
    const r = solveContact(BA, BB, px, pz, nx, nz, e, mu);
    if (!r.j) return 0;
    carFromBody(c, BA);
    const imp = -r.vn;
    const narrow = kind !== 'muro';
    hitEffects(c, imp, r.j / c.K.m);
    const dNew = damageCar(c, px, pz, nx, nz, r.dE * (narrow ? 0.9 : 0.95), { narrow, y: 0.5, src: kind });
    // la chapa se ha hundido dNew: el coche llega hasta donde le deja el morro arrugado (el contorno de
    // colisión ya ha encogido lo mismo), así el golpe dura lo que tarda en aplastarse y no queda hueco
    if (dNew > 0.01 && !narrow) { const k = Math.min(dNew, 0.6) * 0.92; if (!collider.crosses(c.x, c.z, c.x - nx * k, c.z - nz * k, c.body)) { c.x -= nx * k; c.z -= nz * k; } c.lastCrush = dNew; }
    emit({ type: 'impacto', kind, x: px, z: pz, y: c.y + 0.5, nx, nz, v: imp, vt: Math.abs(r.vt), E: r.dE, body: null, ref, seg, car: c });
    return imp;
  }
  // golpe contra un coche aparcado (cuerpo 2D de fisica.js): si es fuerte, el aparcado pasa a ser un coche
  // suelto con su propia física y sus abolladuras
  function contactParked(c, px, pz, nx, nz, b) {
    bodyFromCar(c, BA);
    BB.m = b.m || 1150; BB.I = b.I || 1800; BB.x = b.x; BB.z = b.z; BB.vx = b.vx; BB.vz = b.vz; BB.w = b.w;
    const r = solveContact(BA, BB, px, pz, nx, nz, 0.15, 0.35);
    if (!r.j) return 0;
    carFromBody(c, BA);
    b.vx = BB.vx; b.vz = BB.vz; b.w = BB.w; b.awake = true;
    const imp = -r.vn;
    hitEffects(c, imp, r.j / c.K.m);
    damageCar(c, px, pz, nx, nz, r.dE * 0.5, { y: 0.55 });
    emit({ type: 'impacto', kind: 'aparcado', x: px, z: pz, y: c.y + 0.5, nx, nz, v: imp, vt: Math.abs(r.vt), E: r.dE, body: b, ref: null, car: c });
    // golpe serio: se convierte en coche suelto (con física completa y daños visibles)
    if (r.dE > 2500 && !b.promoted) {
      const fc = api.promoteParked?.(b);
      if (fc) {
        fc.speed = 0; fc.vl = 0;
        const fx = Math.sin(fc.heading), fz = -Math.cos(fc.heading);
        fc.speed = BB.vx * fx + BB.vz * fz; fc.vl = BB.vx * -fz + BB.vz * fx; fc.yawRate = BB.w;
        damageCar(fc, px, pz, -nx, -nz, r.dE * 0.5, { y: 0.55 });
      }
    }
    return imp;
  }
  function hitEffects(c, imp, dv) {
    c.hit = Math.max(c.hit, imp);
    const driven = c === st.car && st.mode === 'coche';
    if (driven) { st.golpeDV = Math.max(st.golpeDV, Math.abs(dv)); if (imp > 1.5) st.shake = Math.min(1, st.shake + imp * 0.06); }
  }

  // mobiliario derribable: si el golpe supera su umbral, se arranca (pasa a cuerpo dinámico en fisica.js)
  // y el coche pierde el momento que se lleva el objeto (choque inelástico + anclaje)
  const nearBuf = [];
  function knockPass(c) {
    const K = c.K, HL = K.HL, HWD = K.HWD;
    collider.circlesNear(c.x, c.z, HL + 0.8, nearBuf);
    if (!nearBuf.length) return;
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), rx = -fz, rz = fx;
    for (const ci of nearBuf) {
      const ref = ci.ref; if (!ref || !ref.knock || !ci.on) continue;
      const dx = ci.x - c.x, dz = ci.z - c.z, lo = dx * fx + dz * fz, la = dx * rx + dz * rz;
      const clo = clamp(lo, -HL, HL), cla = clamp(la, -HWD, HWD);
      const px = c.x + fx * clo + rx * cla, pz = c.z + fz * clo + rz * cla;
      let nx = ci.x - px, nz = ci.z - pz, d = Math.hypot(nx, nz);
      if (d > ci.r + 0.08) continue;
      if (d < 1e-4) { nx = dx; nz = dz; d = Math.hypot(nx, nz) || 1; }
      nx /= d; nz /= d;
      bodyFromCar(c, BA);
      const ox = px - c.x, oz = pz - c.z;
      const vpx = BA.vx - c.yawRate * oz, vpz = BA.vz + c.yawRate * ox;
      const closing = vpx * nx + vpz * nz;
      if (closing < ref.brk) continue;
      // impulso (el objeto, libre, sale despedido; el anclaje roba algo más al coche)
      const kn = -oz * -nx + ox * -nz;
      const invM = 1 / K.m + kn * kn / K.Iz + 1 / ref.m;
      const j = 1.15 * closing / invM + (ref.anchor || 0);
      const Jx = -nx * j, Jz = -nz * j;
      BA.vx += Jx / K.m; BA.vz += Jz / K.m; BA.w = clamp(c.yawRate + (-oz * Jx + ox * Jz) / K.Iz, -4, 4);
      carFromBody(c, BA);
      const vo = 1.15 * closing / invM / ref.m;
      ref.knock({ circle: ci, x: px, z: pz, vx: nx * vo + vpx * 0.12, vz: nz * vo + vpz * 0.12, vy: Math.min(6, 0.8 + closing * 0.22), closing, carVx: vpx, carVz: vpz });
      c.hit = Math.max(c.hit, Math.min(closing, (ref.anchor || 0) / 400 + closing * ref.m / (ref.m + K.m) * 2));
      if (c === st.car && st.mode === 'coche') st.shake = Math.min(1, st.shake + 0.05 + closing * 0.01 * (ref.m / 100));
      // energía que se queda en la chapa: la del objeto arrancado + el anclaje
      // (el anclaje que se arranca se lleva la mayor parte de su trabajo: a la chapa le llega una cuarta parte)
      const E = 0.5 * (ref.m * K.m / (ref.m + K.m)) * closing * closing + (ref.anchor || 0) * closing * 0.125;
      if (ref.m > 40) damageCar(c, px, pz, -nx, -nz, E, { narrow: true, y: 0.55, src: 'derribo:' + ref.kind });
    }
  }

  // ------------------------------------------------------------ choques coche–coche (OBB): tráfico, patrullas, sueltos
  const OA = { x: 0, z: 0, h: 0, hl: 0, hw: 0 }, OB = { x: 0, z: 0, h: 0, hl: 0, hw: 0 }, CT = {};
  const npcBody = (v, B) => {
    const ms = npcMass(v), fx = Math.sin(v.h), fz = -Math.cos(v.h), sp = v.choque ? 0 : (v.v || 0);
    B.m = ms.m; B.I = ms.I; B.x = v.x; B.z = v.z;
    B.vx = fx * sp + (v.choque?.vx || 0); B.vz = fz * sp + (v.choque?.vz || 0); B.w = (v.choque ? v.choque.w : (v.yawRate || 0));
    return B;
  };
  function otherVehicles() {
    const out = otherBuf; out.length = 0;
    const c = gctx();
    for (const v of c?.npc?.vehicles || []) if (v.active) out.push(v);
    for (const v of c?.policia?.patrullas || []) if (v.active) out.push(v);
    for (const v of c?.policia?.controles || []) if (v.active) out.push(v);
    return out;
  }
  const otherBuf = [];
  // caja de un coche suelto con la chapa hundida descontada
  function obbOf(c, O) {
    const k = c.dano.crush, f = Math.min(k.f, 0.7), r = Math.min(k.r, 0.7), fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    O.hl = c.K.HL - (f + r) / 2; O.hw = c.K.HWD - Math.min(k.l + k.d, 0.6) / 4;
    O.x = c.x + fx * (r - f) / 2; O.z = c.z + fz * (r - f) / 2; O.h = c.heading;
    return O;
  }
  function carCarPass(c, others) {
    obbOf(c, OA);
    let any = false;
    // otros coches sueltos (ambos con la física completa)
    for (const o of cars) {
      if (o === c) continue;
      if ((o.x - c.x) ** 2 + (o.z - c.z) ** 2 > 25) continue;
      obbOf(o, OB);
      if (!obbContact(OA, OB, CT)) continue;
      // separar a medias
      c.x += CT.nx * CT.depth * 0.5; c.z += CT.nz * CT.depth * 0.5; o.x -= CT.nx * CT.depth * 0.5; o.z -= CT.nz * CT.depth * 0.5;
      bodyFromCar(c, BA); bodyFromCar(o, BB);
      const r = solveContact(BA, BB, CT.px, CT.pz, CT.nx, CT.nz, 0.12, 0.35);
      if (r.j) {
        carFromBody(c, BA); carFromBody(o, BB); o.settled = 0; o.wake = 1;
        hitEffects(c, -r.vn, r.j / c.K.m); o.hit = Math.max(o.hit, -r.vn);
        damageCar(c, CT.px, CT.pz, CT.nx, CT.nz, r.dE * 0.5, { y: 0.55 });
        damageCar(o, CT.px, CT.pz, -CT.nx, -CT.nz, r.dE * 0.5, { y: 0.55 });
        emit({ type: 'impacto', kind: 'coche', x: CT.px, z: CT.pz, y: c.y + 0.55, nx: CT.nx, nz: CT.nz, v: -r.vn, vt: Math.abs(r.vt), E: r.dE, other: o, car: c });
      }
      any = true;
    }
    // tráfico y patrullas
    for (const v of others) if (npcVsCar(c, v)) any = true;
    return any;
  }
  // choque físico coche suelto ↔ vehículo del tráfico (también lo llama npc.js cuando es el tráfico el que se
  // mete en uno de nuestros coches)
  function npcVsCar(c, v) {
    if ((v.x - c.x) ** 2 + (v.z - c.z) ** 2 > (v.halfL + 3) ** 2) return false;
    obbOf(c, OA);
    OB.x = v.x; OB.z = v.z; OB.h = v.h; OB.hl = v.halfL || 2.05; OB.hw = v.halfW || 0.9;
    if (!obbContact(OA, OB, CT)) return false;
    const ms = npcMass(v), share = ms.m / (ms.m + c.K.m);
    // separar repartiendo según la masa (sin meter al otro en un muro)
    c.x += CT.nx * CT.depth * share; c.z += CT.nz * CT.depth * share;
    const ox = v.x - CT.nx * CT.depth * (1 - share), oz = v.z - CT.nz * CT.depth * (1 - share);
    if (!collider.crosses(v.x, v.z, ox, oz, v.body)) { v.x = ox; v.z = oz; }
    bodyFromCar(c, BA); npcBody(v, BB);
    const r = solveContact(BA, BB, CT.px, CT.pz, CT.nx, CT.nz, 0.12, 0.35);
    if (r.j) {
      carFromBody(c, BA); c.settled = 0; c.wake = 1;
      const imp = -r.vn;
      hitEffects(c, imp, r.j / c.K.m);
      // el otro: sale despedido según la física (su conductor ya no lo controla durante el golpe)
      if (r.j / ms.m > 0.25 || imp > 1.2) startNpcCrash(v, BB);
      const eMine = r.dE * (v.tp?.bus ? 0.8 : 0.5);
      damageCar(c, CT.px, CT.pz, CT.nx, CT.nz, eMine, { y: 0.55 });
      damageNpc(v, CT.px, CT.pz, -CT.nx, -CT.nz, r.dE - eMine);
      emit({ type: 'impacto', kind: 'trafico', x: CT.px, z: CT.pz, y: c.y + 0.55, nx: CT.nx, nz: CT.nz, v: imp, vt: Math.abs(r.vt), E: r.dE, vehicle: v, car: c });
      if (imp > 1.2) {
        v.choqueCon = c; v.choqueT = now; v.choqueE = r.dE;
        // ¿quién se ha metido en quién? (la velocidad de cada uno hacia el otro)
        const vc = -(BA.vx * CT.nx + BA.vz * CT.nz), vv = (BB.vx * CT.nx + BB.vz * CT.nz);
        v.culpa = vv > vc + 1 ? 'suya' : 'otro';
        api.onTrafficCrash?.(v, imp, r.dE, c);
        gctx()?.npc?.emit?.('crash', { x: CT.px, z: CT.pz, speed: imp, strength: clamp(imp / 10, 0.3, 1), vehicle: v, porJugador: c === st.car && st.mode === 'coche' });
      }
    }
    return true;
  }
  api.collideNpc = v => { let any = false; for (const c of cars) if (npcVsCar(c, v)) any = true; return any; };
  // golpe a un vehículo del tráfico: su estado de daños (los mismos que el nuestro)
  function damageNpc(v, px, pz, nx, nz, E) {
    if (E < 300) return;
    // daños en las medidas de SU tipología (las abolladuras caen donde le han dado en su malla)
    if (!v.dano) { const kd = v.color?.kind; v.dano = newDano(kd && CAR_KINDS[kd] && KIND_PHYS[kd] ? carSpec(kd).dims : dimsOf(v.halfL || HL, v.halfW || HWD)); }
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), dx = px - v.x, dz = pz - v.z;
    impacto(v.dano, dx * fx + dz * fz, dx * -fz + dz * fx, nx * fx + nz * fz, nx * -fz + nz * fx, E * (v.tp?.bus ? 0.4 : 1), { y: 0.55 });
    v.dmg = danoGlobal(v.dano);
  }
  api.damageNpc = damageNpc;
  // deslizamiento físico de un vehículo del tráfico tras un golpe (el conductor frena: neumáticos bloqueados)
  function startNpcCrash(v, B) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h);
    v.choque = { vx: B.vx, vz: B.vz, w: clamp(B.w, -4, 4), t: 0 };
    v.v = 0; v.stun = Math.max(v.stun || 0, 2.5); v.braking = true;
    void fx; void fz;
  }
  api.startNpcCrash = startNpcCrash;
  const npcProbe = { x: 0, z: 0 }, npcHits = [], npcOpt = { hits: npcHits };
  function stepNpcCrashes(dt) {
    for (const v of otherVehicles()) {
      const k = v.choque; if (!k) continue;
      k.t += dt;
      const sp = Math.hypot(k.vx, k.vz), mu = (v.tp?.moto ? 0.5 : 0.75) * G * dt;
      if (sp <= mu) { k.vx = k.vz = 0; } else { k.vx -= k.vx / sp * mu; k.vz -= k.vz / sp * mu; }
      const wd = 3.5 * dt; k.w = Math.abs(k.w) <= wd ? 0 : k.w - Math.sign(k.w) * wd;
      let x = v.x + k.vx * dt, z = v.z + k.vz * dt; const h = wrap(v.h + k.w * dt);
      // contra muros y aparcados: círculos a lo largo del eje
      const fx = Math.sin(h), fz = -Math.cos(h), hl = (v.halfL || 2) - (v.halfW || 0.9) * 0.9;
      for (const o of [-hl, 0, hl]) {
        npcProbe.x = x + fx * o; npcProbe.z = z + fz * o; npcHits.length = 0;
        if (!collider.resolve(npcProbe, (v.halfW || 0.9) * 0.95, npcOpt)) continue;
        const dx = npcProbe.x - x - fx * o, dz = npcProbe.z - z - fz * o, l = Math.hypot(dx, dz);
        x += dx; z += dz;
        if (l > 1e-5) { const nx = dx / l, nz = dz / l, vn = k.vx * nx + k.vz * nz; if (vn < 0) { k.vx -= nx * vn * 1.15; k.vz -= nz * vn * 1.15; k.w *= 0.6; if (-vn > 3) damageNpc(v, x - nx, z - nz, nx, nz, 0.5 * npcMass(v).m * vn * vn); } }
      }
      if (!collider.crosses(v.x, v.z, x, z)) { v.x = x; v.z = z; }
      v.h = h; v.v = 0; v.stun = Math.max(v.stun || 0, 0.5); v.braking = true;
      if (v.sol) { v.sol.x = v.x; v.sol.z = v.z; v.sol.h = v.h; }
      if ((sp < 0.05 && Math.abs(k.w) < 0.02) || k.t > 8) { v.choque = null; v.choqueFin = now; }
    }
  }

  // separación peatón–coche (rectángulo orientado) contra cualquier coche suelto
  function pushOutOfCars(p, r) {
    let hit = false;
    for (const c of cars) {
      const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
      const dx = p.x - c.x, dz = p.z - c.z;
      if (dx * dx + dz * dz > 16) continue;
      const lo = dx * fx + dz * fz, la = dx * -fz + dz * fx;      // longitudinal, lateral (+ = derecha)
      const hl = c.K.HL + r, hw = c.K.HWD + r;
      if (Math.abs(lo) >= hl || Math.abs(la) >= hw) continue;
      if (p.y != null && p.y > c.y + 1.45) continue;            // encima (saltando)
      if (hl - Math.abs(lo) < hw - Math.abs(la)) {
        const k = Math.sign(lo || 1) * hl - lo; p.x += fx * k; p.z += fz * k;
      } else {
        const k = Math.sign(la || 1) * hw - la; p.x += -fz * k; p.z += fx * k;
      }
      hit = true;
    }
    return hit;
  }

  function freeSpot(x, z, r) {
    const p = { x, z }; collider.resolve(p, r, { mask: 1 });
    if (Math.hypot(p.x - x, p.z - z) >= 0.15) return null;
    const p2 = { x, z }; if (pushOutOfCars(p2, r)) return null;
    return p;
  }

  function resetCarVert(c) {
    c.vy = c.pv = c.rv = 0; c.pitch = c.roll = 0; c.air = false; c.airT = 0;
    c.y = terrain.height(c.x, c.z); for (const w of c.wst) { w.g = null; w.bump = 0; w.cls = -1; }
  }

  // ------------------------------------------------------------ coches aparcados → coches sueltos
  // Un aparcado (instancia de traffic.js con cuerpo 2D en el colisionador) pasa a ser un coche suelto con su
  // propia malla (para abollarse) y la física completa: tras un golpe serio o al robarlo. Conserva su color y
  // su cuerpo del colisionador (que ahora mueve este coche).
  api.promoteParked = b => {
    if (!b || b.promoted) return b?.freeCar || null;
    const info = gctx()?.fisica?.promote?.(b); if (!info) return null;
    const c = makeFreeCar(info.color, b.x, b.z, b.h, { body: b });
    b.promoted = true; b.freeCar = c; c.parked = true; c.from = 'aparcado';
    c.speed = 0; c.vl = 0;
    return c;
  };
  // ------------------------------------------------------------ subir y bajar (y robar: src/systems/robo.js)
  // distancia al contorno de un coche suelto
  function reachCar(c) {
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), dx = st.x - c.x, dz = st.z - c.z;
    const lo = Math.abs(dx * fx + dz * fz) - c.K.HL, la = Math.abs(dx * -fz + dz * fx) - c.K.HWD;
    return Math.hypot(Math.max(lo, 0), Math.max(la, 0));
  }
  function enterCar(c) {
    if (st.rag) return false;
    if (c !== st.car) { st.car = c; c.owned = true; }
    st.mode = 'coche'; person.visible = false; st.camDist = Math.max(st.camDist, 7.5);
    c.speed = 0; c.vl = 0; c.yawRate = 0; st.heading = c.heading; c.lastUse = now; c.settled = 0;
    lastOk.cx = c.x; lastOk.cz = c.z;
    api.onEnter?.(c);
    return true;
  }
  api.enterCar = enterCar;
  function exitCar(force = false) {
    const c = st.car;
    if (!force && (Math.abs(c.speed) >= 3 || c.air)) return false;
    const h = c.heading, rx = Math.cos(h), rz = Math.sin(h), fx = Math.sin(h), fz = -Math.cos(h);
    // puerta del conductor (izquierda); si está bloqueada, derecha, delante o detrás
    const cands = [[-1.45, 0.3], [1.45, 0.3], [0, 2.8], [0, -2.8], [-1.9, -1], [1.9, -1]];
    let spot = null;
    for (const [a, b] of cands) { spot = freeSpot(c.x + rx * a + fx * b, c.z + rz * a + fz * b, 0.4); if (spot) break; }
    if (!spot) return false;                        // atrapado: no se puede bajar aquí
    st.mode = 'pie'; person.visible = true; if (!force) { c.speed = 0; c.vl = 0; c.yawRate = 0; } c.steer = 0; c.braking = false;
    st.x = spot.x; st.z = spot.z; st.heading = h; st.vx = st.vz = 0; st.vy = 0; st.air = false;
    st.y = terrain.height(st.x, st.z);
    lastOk.x = st.x; lastOk.z = st.z; c.lastUse = now;
    api.onExit?.(c);
    return true;
  }
  api.exitCar = exitCar; api.mouseLook = mouseLook; api.carTop = (x, z, r = 0) => { refreshEnts(x, z); const t = carTop(x, z, r); return { top: t.top, k: t.e?.k || null }; }; Object.defineProperty(api, "sensibilidad", { get: () => sens });
  function toggleCar() {
    if (st.rag || st.ko > 0) return;
    if (st.mode === 'pie') {
      // el coche suelto más cercano al alcance (el propio entra sin más; los demás, a través de robo.js)
      let best = null, bd = 2.2;
      for (const c of cars) { const d = reachCar(c); if (d < bd && st.y < c.y + 1.2) { bd = d; best = c; } }
      if (best && (best.owned || best === st.car || best.keys)) { enterCar(best); return; }
      if (api.robo?.intentar?.(best)) return;        // coches ajenos: aparcados, del tráfico, sueltos
      if (best) enterCar(best);
    } else exitCar();
  }
  const ax = (a, b) => (keys.has(a) || keys.has(b) ? 1 : 0);

  // ------------------------------------------------------------ avisos breves en pantalla
  let noteEl = null, noteT = 0, noteLast = '';
  function notice(html, secs = 3.5) {
    if (typeof document === 'undefined') return;
    if (!noteEl) {
      noteEl = document.createElement('div');
      Object.assign(noteEl.style, { position: 'fixed', left: '50%', top: '16%', transform: 'translateX(-50%)', padding: '9px 16px 10px', borderRadius: '10px',
        background: 'rgba(18,24,32,.78)', color: '#fff', font: '500 15px/1.35 system-ui,sans-serif', textAlign: 'center', pointerEvents: 'none',
        zIndex: 40, transition: 'opacity .5s', opacity: 0, maxWidth: '80vw', textShadow: '0 1px 2px rgba(0,0,0,.6)' });
      document.body.appendChild(noteEl);
    }
    if (html !== noteLast) { noteEl.innerHTML = html; noteLast = html; }
    noteEl.style.opacity = 1; noteT = secs;
  }
  function noticeTick(dt) { if (noteEl && noteT > 0 && (noteT -= dt) <= 0) noteEl.style.opacity = 0; }

  // ------------------------------------------------------------ reparación (tecla P parado, o en la gasolinera/lavadero)
  let repairPts = null, repairCD = 0;
  function repair(auto) {
    const c = st.car;
    if (c.dmg < 0.02 && c.dano.golpes === 0) { if (!auto) notice('El coche está como nuevo', 1.6); return; }
    if (Math.abs(c.speed) > 1) { if (!auto) notice('Para el coche para repararlo (<b>P</b>)', 1.8); return; }
    reparar(c.dano); c.dmg = 0;
    api.onRepair?.(c);
    notice(auto ? '<b>Taller:</b> coche reparado' : 'Coche reparado (chapa y pintura de urgencia)', 2.2);
  }
  function repairTick(dt) {
    repairCD -= dt;
    if (repairCD > 0 || st.mode !== 'coche' || (st.car.dmg < 0.05 && !st.car.dano.golpes)) return;
    repairCD = 0.5;
    if (!repairPts) { const t = getTown(); repairPts = (t?.pois || []).filter(p => p.k === 'fuel' || p.k === 'car_wash' || p.k === 'car_repair').map(p => p.p); }
    for (const p of repairPts) if ((p[0] - st.car.x) ** 2 + (p[1] - st.car.z) ** 2 < 64 && Math.abs(st.car.speed) < 2) { repair(true); return; }
  }

  // ------------------------------------------------------------ límite del mapa (muro invisible suave)
  const HALF = (Math.sqrt(terrain.tiles?.length || 0) * (terrain.S || 0)) / 2 || 1200;
  const LIM = HALF - 12, WARN = HALF - 45;
  const SIDE = { e: 'Gelves', w: 'Almensilla', n: 'Mairena del Aljarafe', s: 'Coria del Río' };
  // empuja p hacia dentro; devuelve la normal hacia dentro (o null)
  function bound(p) {
    let nx = 0, nz = 0;
    if (p.x > LIM) { p.x = LIM; nx = -1; } else if (p.x < -LIM) { p.x = -LIM; nx = 1; }
    if (p.z > LIM) { p.z = LIM; nz = -1; } else if (p.z < -LIM) { p.z = -LIM; nz = 1; }
    if (!nx && !nz) return null;
    const l = Math.hypot(nx, nz); return { x: nx / l, z: nz / l };
  }
  let edgeCD = 0;
  function edgeWarn(x, z, vx, vz, dt) {
    edgeCD -= dt;
    const ax_ = Math.abs(x), az_ = Math.abs(z);
    if (ax_ < WARN && az_ < WARN) return;
    const out = (ax_ >= WARN && x * vx > 0) || (az_ >= WARN && z * vz > 0) || ax_ >= LIM - 0.5 || az_ >= LIM - 0.5;
    if (!out) return;
    if (edgeCD > 0 && noteT > 0) { noteT = Math.max(noteT, 1.5); return; }
    edgeCD = 6;
    const dir = ax_ > az_ ? (x > 0 ? 'e' : 'w') : (z > 0 ? 's' : 'n');
    notice(`<b>Fin del término municipal… por ahora</b><br><small>Más allá, camino de ${SIDE[dir]}. Da la vuelta: Palomares sigue a tus espaldas.</small>`, 4);
  }

  // ------------------------------------------------------------ término municipal (src/termino.js: town.muni)
  // Fuera del término no hay pueblo (ni casas ni calles). Límite suave: al salir, aviso; a partir de 20 m fuera,
  // el coche pierde empuje si sigue alejándose (y a pie no se avanza más allá); a 40 m, tope (como un muro sin
  // rebote); si algo lo lanza más lejos (> 60 m), se recoloca en el último punto válido dentro del término.
  let muni;
  const getMuni = () => { if (muni === undefined) { const t = getTown(); if (t) muni = t.muni || null; } return muni; };
  const lastIn = { x: spawn.x, z: spawn.z, cx: NaN, cz: NaN };
  // 0 dentro · 1 fuera (< 20 m) · 2 fuera (20–40 m) · 3 tope (40–60 m) · 4 perdido (> 60 m)
  function muniLevel(x, z) {
    const M = getMuni(); if (!M) return 0;
    if (M.inside(x, z)) return 0;
    if (M.inside(x, z, 20)) return 1;
    if (M.inside(x, z, 40)) return 2;
    return M.inside(x, z, 60) ? 3 : 4;
  }
  const NEIGH = [[-Math.PI * 0.75, 'Almensilla'], [-Math.PI * 0.25, 'Mairena del Aljarafe'], [Math.PI * 0.25, 'Gelves'], [Math.PI * 0.75, 'Coria del Río']];
  let muniCD = 0;
  function muniWarn(x, z, dt) {
    muniCD -= dt;
    if (muniCD > 0) { if (noteT > 0) noteT = Math.max(noteT, 1.2); return; }
    muniCD = 7;
    // hacia dónde queda (desde el centro del pueblo): norte Mairena, este Gelves, sur Coria, oeste Almensilla
    const a = Math.atan2(x - 20, -(z - 12));
    let lado = 'Coria del Río'; for (const [a0, n] of NEIGH) if (a < a0) { lado = n; break; }
    if (a >= Math.PI * 0.75) lado = 'Almensilla';
    notice(`<b>Fin del término municipal de Palomares del Río</b><br><small>Más allá, camino de ${lado}. Da la vuelta: el pueblo sigue a tus espaldas.</small>`, 4);
  }
  api.muniLevel = muniLevel;

  // ------------------------------------------------------------ desatascar (R): al punto de calle libre más cercano
  const DRIVE = new Set(['residential', 'tertiary', 'secondary', 'primary', 'service', 'unclassified', 'living_street', 'track']);
  let roadPts = null, bGrid = null;
  const BC = 20, bkey = (i, j) => i * 100003 + j;
  function rescueIndex() {
    const town = getTown(); if (!town) return false;
    roadPts = [];
    for (const r of town.roads || []) {
      if (!r.p || r.p.length < 2) continue;
      const drive = DRIVE.has(r.k);
      for (let i = 0; i + 1 < r.p.length; i++) {
        const [ax0, az0] = r.p[i], [bx, bz] = r.p[i + 1], len = Math.hypot(bx - ax0, bz - az0); if (len < 0.05) continue;
        const dx = (bx - ax0) / len, dz = (bz - az0) / len;
        for (let t = 0; t < len; t += 2) roadPts.push({ x: ax0 + dx * t, z: az0 + dz * t, dx, dz, drive });
      }
    }
    bGrid = new Map();
    for (const b of town.buildings || []) for (const part of b.parts) {
      if (!(part.f > 0) || part.p.length < 3) continue;
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const q2 of part.p) { x0 = Math.min(x0, q2[0]); x1 = Math.max(x1, q2[0]); z0 = Math.min(z0, q2[1]); z1 = Math.max(z1, q2[1]); }
      for (let i = Math.floor(x0 / BC); i <= Math.floor(x1 / BC); i++) for (let j = Math.floor(z0 / BC); j <= Math.floor(z1 / BC); j++) {
        const k = bkey(i, j); let L = bGrid.get(k); if (!L) bGrid.set(k, L = []); L.push(part.p);
      }
    }
    return true;
  }
  const inBuilding = (x, z) => {
    const L = bGrid.get(bkey(Math.floor(x / BC), Math.floor(z / BC))); if (!L) return false;
    for (const p of L) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; if (c) return true; }
    return false;
  };
  const clearAt = (x, z, r) => {
    if (collider.clearance) return collider.clearance(x, z, r + 0.5) >= r && !collider.circlesNear?.(x, z, r, nearBuf)?.length;
    const q2 = { x, z }; return !collider.resolve(q2, r);
  };
  function carFits(x, z, h, self) {
    const fx = Math.sin(h), fz = -Math.cos(h);
    for (const o of [-1.4, 0, 1.4]) { const px = x + fx * o, pz = z + fz * o; if (!clearAt(px, pz, 1.25) || inBuilding(px, pz)) return false; }
    for (const v of otherVehicles()) if ((v.x - x) ** 2 + (v.z - z) ** 2 < 4.5 ** 2) return false;
    for (const c of cars) if (c !== self && (c.x - x) ** 2 + (c.z - z) ** 2 < 4.5 ** 2) return false;
    return true;
  }
  api.inBuilding = (x, z) => { if (!bGrid) rescueIndex(); return bGrid ? inBuilding(x, z) : false; };
  let lastRescue = null;
  // rescue(): tecla R, vuelve a la calle más cercana. rescue(tx, tz): modo admin, lleva al jugador (a pie o con su
  // coche) al punto de calle libre más cercano a (tx, tz).
  function rescue(tx, tz) {
    if (!roadPts && !rescueIndex()) return;
    if (st.rag) return;
    const goto = Number.isFinite(tx) && Number.isFinite(tz);
    const inCar = st.mode === 'coche', c = st.car, x0 = goto ? tx : inCar ? c.x : st.x, z0 = goto ? tz : inCar ? c.z : st.z;
    if (!goto && inCar && Math.abs(c.speed) > 4) return;     // solo parado o casi
    // pulsar R otra vez en el mismo sitio (hueco cerrado): buscar cada vez más lejos
    const again = !goto && lastRescue && now - lastRescue.t < 20 && Math.hypot(x0 - lastRescue.x, z0 - lastRescue.z) < 4;
    const tries = again ? lastRescue.n + 1 : 0, minD = tries * 12;
    const cands = [];
    for (const p of roadPts) {
      if (inCar && !p.drive) continue;
      if (Math.abs(p.x) > LIM - 4 || Math.abs(p.z) > LIM - 4) continue;
      if (getMuni() && !getMuni().inside(p.x, p.z)) continue;
      const d2 = (p.x - x0) ** 2 + (p.z - z0) ** 2; if (d2 < 400 * 400 && d2 >= minD * minD) cands.push([d2, p]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    for (const [, p] of cands) {
      for (const off of [0, 1.5, -1.5, 3, -3]) {
        const x = p.x - p.dz * off, z = p.z + p.dx * off;
        if (inCar) {
          let h = Math.atan2(p.dx, -p.dz); if (Math.cos(h - c.heading) < 0) h = wrap(h + Math.PI);
          if (!carFits(x, z, h, c)) continue;
          Object.assign(c, { x, z, heading: h, speed: 0, vl: 0, yawRate: 0, steer: 0, hit: 0 });
          resetCarVert(c); st.x = x; st.z = z; st.heading = h; st.camYaw = h;
        } else {
          if (!clearAt(x, z, 0.5) || inBuilding(x, z)) continue;
          const q2 = { x, z }; pushOutOfCars(q2, 0.4); if (Math.hypot(q2.x - x, q2.z - z) > 0.01) continue;
          st.x = x; st.z = z; st.vx = st.vz = st.vy = 0; st.y = terrain.height(x, z); st.air = false;
        }
        lastOk.x = st.x; lastOk.z = st.z; lastOk.cx = c.x; lastOk.cz = c.z;
        lastRescue = { t: now, x: inCar ? c.x : st.x, z: inCar ? c.z : st.z, n: tries };
        notice(tries ? 'Recolocado algo más lejos (pulsa <b>R</b> otra vez si sigues encerrado)' : 'Recolocado en la calle más cercana', 2.5);
        return;
      }
    }
  }

  // ------------------------------------------------------------ cámara: oclusión con muros
  const probe = { x: 0, z: 0 }, camOpt = { skip: null };
  function camClear(tx, ty, tz, px, py, pz, d) {
    camOpt.skip = st.mode === 'coche' ? st.car.body : null;
    // recorre el rayo en planta cada 0.25 m; un muro corta si el rayo pasa por debajo de ~10 m sobre el suelo
    const steps = Math.ceil(d / 0.25);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, x = tx + (px - tx) * t, z = tz + (pz - tz) * t, y = ty + (py - ty) * t;
      if (y - terrain.height(x, z) > 10.5) continue;
      probe.x = x; probe.z = z;
      if (collider.resolve(probe, 0.3, camOpt)) return Math.max(0.3, d * t - 0.45);
    }
    return d;
  }

  // ------------------------------------------------------------ salud del jugador
  // 0..100. Golpes en el coche (deceleración del choque), caídas y atropellos (src/systems/atropello.js) la
  // bajan; se recupera despacio. A 0: se pierde el conocimiento y se despierta en el centro de salud.
  function herir(n, causa = '') {
    if (!(n > 0) || st.ko > 0) return;
    st.salud = Math.max(0, st.salud - n); st.saludT = 0;
    st.shake = Math.min(1, st.shake + Math.min(0.6, n * 0.02));
    api.onHurt?.(n, causa);
    if (st.salud <= 0) knockOut(causa);
  }
  api.herir = herir;
  function knockOut(causa) {
    st.ko = 3.5;                  // segundos de fundido a negro antes de despertar
    api.onKO?.(causa);
  }
  function wakeUp() {
    st.ko = 0;
    const c = st.car;
    if (st.mode === 'coche') { st.mode = 'pie'; person.visible = true; c.speed = c.vl = c.yawRate = 0; }
    st.rag = null;
    const spot = api.hospitalSpot?.() || hospitalSpot();
    st.x = spot.x; st.z = spot.z; st.vx = st.vz = st.vy = 0; st.air = false; st.y = terrain.height(st.x, st.z);
    st.salud = 55; st.cojera = 1; lastOk.x = st.x; lastOk.z = st.z;
    const cost = 150;
    gctx()?.missions?.cobrar?.(-cost, 0, '');
    notice(spot.centro === false ? `<b>Te dan el alta en urgencias</b><br><small>Te dejan en el centro, junto al Ayuntamiento. Contusiones y un buen susto. La atención y el parte: ${cost} €.</small>`
      : `<b>Te despiertas en el centro de salud</b><br><small>Contusiones y un buen susto. La atención de urgencias y el parte: ${cost} €.</small>`, 6);
    api.onWake?.();
  }
  // dónde se despierta: el centro de salud del pueblo si está en los datos (POI clinic/doctors/hospital dentro del
  // término); si no, la acera libre más cercana al Ayuntamiento de Palomares (el del pueblo: el más cercano al
  // origen; los hay de municipios vecinos en el mapa). Siempre en la calle: fuera de edificios y sin obstáculos.
  let hospSpot = null;
  function hospitalSpot() {
    if (hospSpot) return hospSpot;
    const t = getTown(), pois = t?.pois || [], M = t?.muni;
    const inM = p => !M || M.inside(p.p[0], p.p[1]);
    const d0 = p => Math.hypot(p.p[0], p.p[1]);
    const cs = pois.filter(p => (p.k === 'clinic' || p.k === 'doctors' || p.k === 'hospital') && inM(p)).sort((a, b) => d0(a) - d0(b))[0];
    const base = (cs || pois.filter(p => p.k === 'townhall' && inM(p)).sort((a, b) => d0(a) - d0(b))[0])?.p || [spawn.x, spawn.z];
    if (!bGrid) rescueIndex();
    for (let r = 1; r < 40 && !hospSpot; r += 1) for (let a = 0; a < 6.28 && !hospSpot; a += 0.25) {
      const x = base[0] + Math.cos(a) * r, z = base[1] + Math.sin(a) * r;
      if (M && !M.inside(x, z)) continue;
      const sf = surfAt(x, z); if (sf !== SURF.acera && sf !== SURF.adoquin) continue;
      if (!clearAt(x, z, 0.6) || (bGrid && inBuilding(x, z))) continue;
      hospSpot = { x, z, centro: !!cs };
    }
    return hospSpot || { x: spawn.x, z: spawn.z };
  }
  api.hospitalSpot0 = hospitalSpot;
  function healthTick(dt) {
    st.saludT += dt;
    if (st.golpeDV > 0) {
      // deceleración brusca dentro del coche (cinturón y airbag: hasta ~25 km/h de golpe casi no pasa nada)
      if (st.mode === 'coche' && st.golpeDV > 7) herir(Math.pow(st.golpeDV - 7, 1.6) * 1.6, 'choque');
      st.golpeDV = 0;
    }
    if (st.ko > 0) { st.ko -= dt; if (st.ko <= 0) wakeUp(); return; }
    if (st.saludT > 8 && st.salud < 100) st.salud = Math.min(100, st.salud + dt * 0.5);
    st.cojera = Math.max(0, st.cojera - dt / 90) * (st.salud > 70 ? 0.999 : 1);
  }

  // ------------------------------------------------------------ actualización
  // el coche se deja junto al bordillo más cercano (town llega por spawn.town o window.__game)
  let carPlaced = false;
  function placeCar() {
    const town = getTown(); if (!town) return;
    carPlaced = true;
    if (spawn.car) Object.assign(st.car, spawn.car);
    else { try { const p = curbSpot(town, spawn.x, spawn.z, collider);
      if (p) {     // 1,1 m separado del bordillo: pegado a él rozaba el mobiliario, giraba solo y salía torcido
        p.x -= Math.cos(p.heading) * 1.1; p.z -= Math.sin(p.heading) * 1.1; Object.assign(st.car, p, { speed: 0, vl: 0, yawRate: 0, steer: 0 });
      } } catch (e) { console.warn(e); } }
    resetCarVert(st.car);
    if (typeof lastOk !== 'undefined') { lastOk.cx = st.car.x; lastOk.cz = st.car.z; }   // la recolocación inicial no es un «empujón» que deshacer
  }

  // última posición válida (fin del fotograma anterior): si algo externo (tráfico, scripts) nos
  // ha empujado a través de un muro entre fotogramas, se deshace el empujón
  const lastOk = { x: st.x, z: st.z, cx: st.car.x, cz: st.car.z };
  function guardPush() {
    if (!collider.crosses) return;
    const c = st.car;
    if (st.mode === 'pie' && !st.rag && (st.x !== lastOk.x || st.z !== lastOk.z) && Math.hypot(st.x - lastOk.x, st.z - lastOk.z) < 3 && collider.crosses(lastOk.x, lastOk.z, st.x, st.z)) { st.x = lastOk.x; st.z = lastOk.z; }
    if ((c.x !== lastOk.cx || c.z !== lastOk.cz) && Math.hypot(c.x - lastOk.cx, c.z - lastOk.cz) < 3 && collider.crosses(lastOk.cx, lastOk.cz, c.x, c.z)) { c.x = lastOk.cx; c.z = lastOk.cz; }
  }
  // saneamiento: nada de NaN ni coches perdidos en el cielo o bajo tierra
  function sane(c) {
    const bad = v => !Number.isFinite(v);
    if ([c.x, c.z, c.heading, c.speed, c.vl, c.yawRate, c.y, c.vy, c.pitch, c.roll, c.pv, c.rv].some(bad)) {
      const own = c === st.car;
      Object.assign(c, { x: own && Number.isFinite(lastOk.cx) ? lastOk.cx : (Number.isFinite(c.px) ? c.px : st.x), z: own && Number.isFinite(lastOk.cz) ? lastOk.cz : (Number.isFinite(c.pz) ? c.pz : st.z), heading: Number.isFinite(c.heading) ? c.heading : 0, speed: 0, vl: 0, yawRate: 0, steer: 0 });
      resetCarVert(c);
    }
    const gy = terrain.height(c.x, c.z);
    if (c.y < gy - 0.6 || c.y > gy + 40) { c.y = gy; c.vy = 0; }
  }
  function sanePlayer() {
    const bad = v => !Number.isFinite(v);
    if ([st.x, st.z, st.y, st.vx, st.vz, st.vy].some(bad)) { st.x = lastOk.x; st.z = lastOk.z; st.vx = st.vz = st.vy = 0; st.y = terrain.height(st.x, st.z); }
  }

  function poseCar(c, dt) {
    const m = c.mesh;
    m.position.set(c.x, c.y, c.z);
    m.rotation.set(c.pitch, -c.heading, -c.roll, 'YXZ');
    const driven = c === st.car && st.mode === 'coche';
    animateCar(m, c.steer + (c.dano?.dir || 0) * 2, -(c.speed * dt) / c.K.wheelR, c.braking && driven, driven && c.speed < -0.2);
    const wh = m.userData.wheels;
    if (wh) for (let i = 0; i < 4; i++) wh[i].pivot.position.y = c.K.wheelR + c.wst[i].off - (c.dano.ruedas[i] ? 0 : 0.07);
  }

  function update(dt) {
    dt = Math.min(Math.max(dt, 0), 0.1);
    now += dt; noticeTick(dt);
    guardPush();
    if (!carPlaced && st.mode === 'pie') placeCar();
    const ko = st.ko > 0;
    const fwd = ko ? 0 : ax('KeyW', 'ArrowUp') - ax('KeyS', 'ArrowDown'), side = ko ? 0 : ax('KeyD', 'ArrowRight') - ax('KeyA', 'ArrowLeft');
    const others = otherVehicles();
    stepNpcCrashes(dt);
    if (st.mode === 'pie') walk(dt, fwd, side);
    for (const c of cars) {
      const driven = c === st.car && st.mode === 'coche';
      if (driven) { driveCar(c, dt, fwd, side, ko || keys.has('Space'), others); repairTick(dt); }
      else driveCar(c, dt, 0, 0, true, others);     // los demás siguen vivos aparcados (asientan la suspensión, ruedan si los empujan)
      sane(c);
      syncBody(c);
      if (driven || !c.asleep) poseCar(c, dt);
      // sombras y dibujo según la distancia a la cámara (src/lod.js: shadowFar; un coche, el doble)
      const dcx = c.x - camera.position.x, dcz = c.z - camera.position.z, dc2 = dcx * dcx + dcz * dcz, sf = (gctx()?.lod?.shadowFar ?? 90) * 2;
      const sh = dc2 < sf * sf, vis = dc2 < 650 * 650;
      if (c.shadowOn !== sh) { c.shadowOn = sh; c.mesh.traverse(o => { if (o.isMesh) { if (o.userData.cs0 === undefined) o.userData.cs0 = o.castShadow; o.castShadow = sh && o.userData.cs0; } }); }
      if (c.mesh.visible !== vis) c.mesh.visible = vis;
    }
    sanePlayer();
    healthTick(dt);
    const c = st.car;

    lastOk.x = st.x; lastOk.z = st.z; lastOk.cx = c.x; lastOk.cz = c.z;
    if (!st.rag) { person.position.set(st.x, st.y, st.z); person.rotation.y = -st.heading; }

    // ---- cámara en tercera persona con órbita
    const inCar = st.mode === 'coche';
    applyMouse();
    if (inCar && now - lastMouse > 1.2) {
      // detrás del coche, girando hacia la dirección de la marcha (no al dar marcha atrás)
      const v = c.speed;
      if (v > 1.0) st.camYaw += wrap(c.heading + Math.atan2(c.vl, Math.max(v, 4)) * 0.5 - st.camYaw) * (1 - Math.exp(-dt * (1.5 + v * 0.06)));
    } else if (!inCar && !st.rag && now - lastMouse > 2.5 && st.speed > 0.5 && !(fwd < 0 && !side)) {
      st.camYaw += wrap(st.heading - st.camYaw) * (1 - Math.exp(-dt * 0.6));
    }
    st.lookBack = keys.has('KeyC');
    const yaw = st.camYaw + (st.lookBack ? Math.PI : 0);
    const eye = inCar ? 1.6 : st.rag ? 0.6 : 1.55;
    const want = st.camDist + (inCar ? Math.max(0, c.speed) * 0.08 : 0);
    const cp = Math.cos(st.camPitch), sp2 = Math.sin(st.camPitch);
    const tx = inCar ? c.x : st.x, tz = inCar ? c.z : st.z, ty = (inCar ? c.y : st.y) + eye;
    const dirX = -Math.sin(yaw) * cp, dirZ = Math.cos(yaw) * cp;
    let d = want;
    for (let kk = 0; kk < 6; kk++) {                      // no atravesar el terreno
      const px = tx + dirX * d, pz = tz + dirZ * d, py = ty + sp2 * d;
      if (py > terrain.height(px, pz) + 0.4) break; d *= 0.8;
    }
    d = camClear(tx, ty, tz, tx + dirX * d, ty + sp2 * d, tz + dirZ * d, d);
    camD = d < camD ? d : camD + (d - camD) * (1 - Math.exp(-dt * 2.5));   // acercar al instante, alejar suave
    if (camD > d) camD = d;
    const px = tx + dirX * camD, pz = tz + dirZ * camD;
    // sacudida en impactos (determinista: suma de senos)
    st.shake = Math.max(0, st.shake - dt * 2.2);
    const sk = st.shake * st.shake * 0.35;
    const sx = sk * Math.sin(now * 41.3), sy = sk * Math.sin(now * 33.1 + 1.3), sz = sk * Math.sin(now * 37.7 + 2.1);
    camera.position.set(px + sx, Math.max(ty + sp2 * camD, terrain.height(px, pz) + 0.4) + sy, pz + sz);
    camera.lookAt(tx + sx * 0.5, ty + (inCar ? 0.2 : 0) + sy * 0.5, tz + sz * 0.5);
    // campo de visión: se abre con la velocidad
    const fovT = baseFov + (inCar ? clamp((Math.abs(c.speed) - 8) / 22, 0, 1) * 11 : 0);
    const nf = camera.fov + (fovT - camera.fov) * (1 - Math.exp(-dt * 2.5));
    if (Math.abs(nf - camera.fov) > 0.01) { camera.fov = nf; camera.updateProjectionMatrix(); }
    if (!inCar) person.visible = camD > 0.75;          // cámara pegada a la cabeza: ocultar el cuerpo
  }
  const baseFov = camera.fov;

  // ------------------------------------------------------------ a pie
  const pp = { x: 0, z: 0, y: 0 }, walkOpt = { mask: 1, footY: 0, groundY: 0, skipCars: true }, supBuf = [];
  // altura de apoyo bajo (x,z): terreno o la parte de arriba de un obstáculo bajo que quede bajo los pies
  function support(x, z, y) {
    let g = terrain.height(x, z);
    if (collider.circlesNear) for (const ci of collider.circlesNear(x, z, 0.05, supBuf)) {
      if (!Number.isFinite(ci.h)) continue;
      const top = terrain.height(ci.x, ci.z) + ci.h;
      if (top <= y + WALK.step && top > g && (ci.x - x) ** 2 + (ci.z - z) ** 2 < ci.r * ci.r) g = top;
    }
    // capó, techo o maletero de un coche (aparcado, suelto o del tráfico)
    const ct = carTop(x, z, 0, y + WALK.step);
    if (ct.top > g) { g = ct.top; supEnt = ct.e; } else supEnt = null;
    return g;
  }
  // ---- coches pisables: lista de coches cercanos (cada 0,25 s) y altura de la chapa en un punto
  // e = { ref, k: 'aparcado'|'suelto'|'trafico'|'patrulla', P: perfil, x, z, h, y, vx, vz }
  let entT = 0, parkedData = null; const ents = [], entPool = [];
  function entPose(e) {
    const r = e.ref;
    if (e.k === 'suelto') { e.x = r.x; e.z = r.z; e.h = r.heading; e.y = r.y; return !r.removed; }
    if (e.k === 'aparcado') { if (r.promoted || r.removed) return false; e.x = r.x; e.z = r.z; e.h = r.h; e.y = e.y0 + (r.x !== e.bx || r.z !== e.bz ? terrain.height(r.x, r.z) - terrain.height(e.bx, e.bz) : 0); return true; }
    if (!r.active) return false;
    e.x = r.x; e.z = r.z; e.h = r.h; e.y = terrain.height(r.x, r.z); return true;
  }
  function refreshEnts(x, z) {
    for (const e of ents) entPool.push(e); ents.length = 0;
    const R2 = 12 * 12, mk = (ref, k, kind, extra) => { const e = entPool.pop() || {}; e.ref = ref; e.k = k; e.P = carTopProfile(kind); e.solidTop = extra || 0; e.px = e.pz = e.ph = null; ents.push(e); return e; };
    for (const c of cars) if ((c.x - x) ** 2 + (c.z - z) ** 2 < R2) mk(c, 'suelto', c.K.kind);
    if (!parkedData) { const g = scene.getObjectByName?.('parked-cars'); parkedData = g?.userData?.cars || []; }
    for (const b of collider.bodies || []) {
      if (b.promoted || b.removed || b.free || b.solid || (b.x - x) ** 2 + (b.z - z) ** 2 > R2 || !/^parked/.test(b.tag)) continue;
      const pc = parkedData[+b.tag.slice(6)]; const e = mk(b, 'aparcado', pc?.kind || 'compacto');
      e.y0 = pc?.y ?? terrain.height(b.x, b.z); e.bx = pc?.x ?? b.x; e.bz = pc?.z ?? b.z;
    }
    const gc = gctx();
    for (const v of gc?.npc?.vehicles || []) {
      if (!v.active || v.tp?.moto || (v.x - x) ** 2 + (v.z - z) ** 2 > R2) continue;
      if (v.tp?.bus || v.tp?.tractor) { const e = mk(v, 'trafico', 'furgon', 3.1); e.HL = v.halfL; e.HW = v.halfW; continue; }
      const kd = v.color?.kind && CAR_KINDS[v.color.kind] ? v.color.kind : v.type === 'van' ? 'furgoneta' : 'compacto';
      mk(v, 'trafico', kd);
    }
    for (const v of gc?.policia?.patrullas || []) if (v.active && (v.x - x) ** 2 + (v.z - z) ** 2 < R2) mk(v, 'patrulla', 'compacto');
    for (const v of gc?.policia?.controles || []) if (v.active && (v.x - x) ** 2 + (v.z - z) ** 2 < R2) mk(v, 'patrulla', 'compacto');
  }
  // la chapa más alta que toca un círculo de radio r en (x,z) (absoluta); con maxY, solo las que quedan por
  // debajo (para apoyarse). Devuelve CT = { top, e }
  const CTP = { top: -1e9, e: null };
  function carTop(x, z, r, maxY = Infinity) {
    CTP.top = -1e9; CTP.e = null;
    for (const e of ents) {
      if (!entPose(e)) continue;
      const P = e.P, HL = e.HL || P.HL, HW = e.HW || P.HW;
      const fx = Math.sin(e.h), fz = -Math.cos(e.h), dx = x - e.x, dz = z - e.z;
      const s = dx * fx + dz * fz, l = dx * -fz + dz * fx;
      if (Math.abs(s) > HL + r || Math.abs(l) > HW + r) continue;
      // esquinas redondeadas: fuera del círculo de la esquina no toca
      const es = Math.abs(s) - HL, el = Math.abs(l) - HW; if (es > 0 && el > 0 && es * es + el * el > r * r) continue;
      let t;
      if (e.solidTop) t = e.solidTop;
      else { const s0 = clamp(s - r, -HL, HL), s1 = clamp(s + r, -HL, HL); t = Math.max(P.h(s0), P.h(s1), P.h(clamp(s, -HL, HL))); }
      const top = e.y + t;
      if (top > maxY) continue;
      if (top > CTP.top) { CTP.top = top; CTP.e = e; }
    }
    return CTP;
  }
  let supEnt = null, platE = null;
  const plat = { lo: 0, la: 0, dh: 0, h: 0, x: 0, z: 0 };
  // de pie sobre un coche: se mueve con él (y si arranca o frena fuerte, te tira)
  function platformCarry(dt) {
    if (!platE || st.air || !entPose(platE)) { platE = null; return; }
    const e = platE, fx = Math.sin(e.h), fz = -Math.cos(e.h);
    const nx = e.x + fx * plat.lo - fz * plat.la, nz = e.z + fz * plat.lo + fx * plat.la;
    const vx = (e.x - plat.x) / Math.max(dt, 1e-3), vz = (e.z - plat.z) / Math.max(dt, 1e-3);
    const acc = Math.hypot(vx - (plat.vx || 0), vz - (plat.vz || 0)) / Math.max(dt, 1e-3);
    if (Math.hypot(nx - st.x, nz - st.z) < 3) {
      st.x = nx; st.z = nz; st.wpx = st.x; st.wpz = st.z; st.heading += wrap(e.h - plat.h);
      if (st.mode === 'pie') st.camYaw += wrap(e.h - plat.h);
    }
    plat.vx = vx; plat.vz = vz;
    if (Math.hypot(vx, vz) > 9 || (acc > 6 && plat.n > 3)) {          // te caes
      st.air = true; st.vy = 1.2; st.vx = vx * 0.7 + (Math.random() - 0.5) * 2; st.vz = vz * 0.7 + (Math.random() - 0.5) * 2; st.stun = Math.max(st.stun, 0.8); st.shake = Math.min(1, st.shake + 0.3);
      platE = null; emit({ type: 'caidaCoche', x: st.x, z: st.z });
    }
  }
  const platOwn = {};          // copia propia (las entradas de ents se reciclan cada 0,25 s)
  function platformGrab() {
    if (st.air || !supEnt) { platE = null; return; }
    if (!platE || platE.ref !== supEnt.ref) { Object.assign(platOwn, supEnt); plat.n = 0; plat.vx = plat.vz = 0; }
    const e = platE = platOwn; entPose(e); plat.n = (plat.n || 0) + 1;
    const fx = Math.sin(e.h), fz = -Math.cos(e.h), dx = st.x - e.x, dz = st.z - e.z;
    plat.lo = dx * fx + dz * fz; plat.la = dx * -fz + dz * fx; plat.h = e.h; plat.x = e.x; plat.z = e.z;
  }
  // bloquear el paso contra una chapa más alta que un escalón (deslizando por los lados)
  function carBlock(p) {
    const lim = st.y + WALK.step + 0.02, r = WALK.r * 0.9;
    const t = carTop(p.x, p.z, r); if (t.top <= lim) return false;
    const e = t.e;
    if (carTop(st.x, st.z, r).top > lim) return false;      // ya metido (te ha arrollado un coche, apareces encima…): que salga
    // deslizar a lo largo de la chapa: se quita la componente del movimiento que entra en el escalón (en los
    // ejes del coche: contra el costado se sigue a lo largo; contra el parabrisas, no se cae por los lados)
    const fx = Math.sin(e.h), fz = -Math.cos(e.h), dx = p.x - st.x, dz = p.z - st.z;
    const ds = dx * fx + dz * fz, dl = dx * -fz + dz * fx;
    for (const [a, b] of [[0, 1], [1, 0]]) {
      const qx = st.x + fx * ds * a - fz * dl * b, qz = st.z + fz * ds * a + fx * dl * b;
      if (carTop(qx, qz, r).top <= lim) {
        p.x = qx; p.z = qz;
        const vs = st.vx * fx + st.vz * fz, vl = st.vx * -fz + st.vz * fx;
        st.vx = fx * vs * a - fz * vl * b; st.vz = fz * vs * a + fx * vl * b;
        return true;
      }
    }
    p.x = st.x; p.z = st.z; st.vx = st.vz = 0; return true;
  }
  // choque a pie con los vecinos: contacto de verdad (se frena uno, se tambalea el otro), no empujones
  const PED_R = 0.66;
  function pedContacts(dt) {
    const peds = gctx()?.npc?.pedestrians; if (!peds) return;
    for (const p of peds) {
      if (!p.active || p.state === 'sit' || p.rag) continue;
      const dx = pp.x - p.x, dz = pp.z - p.z, d2 = dx * dx + dz * dz;
      if (d2 >= PED_R * PED_R || d2 < 1e-8) continue;
      if (st.y > (p.y ?? st.y) + 1.2) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d;
      // separar: el jugador no atraviesa a nadie ni lo arrastra
      pp.x = p.x + nx * PED_R; pp.z = p.z + nz * PED_R;
      // velocidad relativa hacia la persona (la suya, aproximada, sale de su rumbo y su paso)
      const pvx = Math.sin(p.h || 0) * (p.v || 0), pvz = -Math.cos(p.h || 0) * (p.v || 0);
      const vn = (st.vx - pvx) * nx + (st.vz - pvz) * nz;
      if (vn < 0) {
        // choque casi plástico entre dos personas: el que va más rápido pierde casi todo
        const mP = 75, mQ = p.look?.child ? 30 : p.look?.elder ? 65 : 72;
        const dv = -vn * mQ / (mP + mQ) * 1.25;
        st.vx += nx * dv; st.vz += nz * dv;
        if (-vn > 2.2) { st.stun = Math.max(st.stun, 0.25 + -vn * 0.06); st.shake = Math.min(1, st.shake + 0.08); }
        api.onBump?.(p, -vn);
      }
    }
  }
  function walk(dt, fwd, side) {
    if (st.rag) { st.speed = 0; st.wpx = st.x; st.wpz = st.z; return; }  // muñeco: lo mueve atropello.js
    const run = (keys.has('ShiftLeft') || keys.has('ShiftRight')) && st.cojera < 0.5;
    st.stun = Math.max(0, st.stun - dt);
    const ctl = st.stun > 0 ? 0.15 : 1;
    let tvx = 0, tvz = 0;
    if (fwd || side) {
      const dir = st.camYaw + Math.atan2(side, fwd), sp = (run ? WALK.run : WALK.walk) * (1 - st.cojera * 0.45);
      tvx = Math.sin(dir) * sp; tvz = -Math.cos(dir) * sp;
      st.heading += wrap(dir - st.heading) * Math.min(1, dt * 10);
    }
    // inercia leve: aceleración limitada hacia la velocidad deseada (poco control en el aire)
    const acc = (st.air ? WALK.air : (fwd || side) ? WALK.acc : WALK.dec) * ctl * dt;
    let ex = tvx - st.vx, ez = tvz - st.vz; const el = Math.hypot(ex, ez);
    if (el > acc) { ex *= acc / el; ez *= acc / el; }
    st.vx += ex; st.vz += ez;
    // salto
    if (jumpQ && !st.air && st.stun <= 0) { st.vy = WALK.jump; st.air = true; }
    jumpQ = false;
    // atropellos: un vehículo que nos alcanza → src/systems/atropello.js (muñeco articulado); sin ese sistema,
    // un empujón simple como antes
    if (!api.onFootHit) for (const v of gctx()?.npc?.vehicles || []) {
      if (!v.active || Math.abs(v.v || 0) < 1.2 || (v.x - st.x) ** 2 + (v.z - st.z) ** 2 > 16) continue;
      const fx = Math.sin(v.h), fz = -Math.cos(v.h), dx = st.x - v.x, dz = st.z - v.z, lo = dx * fx + dz * fz, la = dx * -fz + dz * fx;
      if (Math.abs(lo) < (v.halfL || 2) + 0.55 && Math.abs(la) < (v.halfW || 0.9) + 0.55 && st.y < terrain.height(st.x, st.z) + 1.2) {
        const sgn = Math.sign(la || 1), vv = v.v;
        st.vx = fx * vv * 0.8 + -fz * sgn * (1.5 + vv * 0.15); st.vz = fz * vv * 0.8 + fx * sgn * (1.5 + vv * 0.15);
        st.vy = Math.min(5, 1.5 + vv * 0.2); st.air = true; st.stun = 0.6 + vv * 0.05;
        st.shake = Math.min(1, st.shake + 0.4); emit({ type: 'atropello', x: st.x, z: st.z, v: vv });
        break;
      }
    }
    // recolocado desde fuera (scripts, misiones): pegar al suelo
    if (Math.abs(st.x - (st.wpx ?? st.x)) + Math.abs(st.z - (st.wpz ?? st.z)) > 6 || st.y < terrain.height(st.x, st.z) - 0.3) { st.y = terrain.height(st.x, st.z); st.vy = 0; st.air = false; }
    // coches cercanos (pisables por zonas) y, si vas encima de uno, te lleva
    entT -= dt; if (entT <= 0) { entT = 0.25; refreshEnts(st.x, st.z); }
    platformCarry(dt);
    // horizontal con colisiones (muros, mobiliario; los obstáculos bajos se saltan)
    const gHere = terrain.height(st.x, st.z);
    pp.x = st.x + st.vx * dt; pp.z = st.z + st.vz * dt; pp.y = st.y;
    walkOpt.footY = st.y + 0.06; walkOpt.groundY = gHere;
    collider.resolve(pp, WALK.r, walkOpt); pedContacts(dt); collider.resolve(pp, WALK.r, walkOpt); carBlock(pp);
    bound(pp); edgeWarn(pp.x, pp.z, pp.x - st.x, pp.z - st.z, dt);
    {
      const lv = muniLevel(pp.x, pp.z);
      if (lv === 0) { lastIn.x = pp.x; lastIn.z = pp.z; }
      else {
        muniWarn(pp.x, pp.z, dt);
        // más allá de 20 m fuera, solo se puede andar de vuelta (o a lo largo del límite)
        if (lv >= 2 && muniLevel(st.x, st.z) <= lv) {
          const ox = st.x - lastIn.x, oz = st.z - lastIn.z, ol = Math.hypot(ox, oz) || 1, mv = ((pp.x - st.x) * ox + (pp.z - st.z) * oz) / ol;
          if (mv > 0) { pp.x -= ox / ol * mv; pp.z -= oz / ol * mv; const vo = (st.vx * ox + st.vz * oz) / ol; if (vo > 0) { st.vx -= ox / ol * vo; st.vz -= oz / ol * vo; } }
        }
      }
    }
    const mvx = (pp.x - st.x) / dt, mvz = (pp.z - st.z) / dt;
    // perder la velocidad que el obstáculo ha absorbido
    if (Math.abs(mvx - st.vx) > 0.3 || Math.abs(mvz - st.vz) > 0.3) { st.vx = st.vx * 0.5 + mvx * 0.5; st.vz = st.vz * 0.5 + mvz * 0.5; }
    st.x = pp.x; st.z = pp.z;
    // vertical: gravedad, escalones, caídas
    const g = support(st.x, st.z, st.y);
    if (st.air) {
      st.vy -= G * dt; st.y += st.vy * dt;
      if (st.y <= g) {
        if (st.vy < -6) st.shake = Math.min(1, st.shake + 0.25);
        // caída desde altura: duele (a partir de ~2,5 m)
        if (st.vy < -7) { herir(Math.pow(-st.vy - 7, 1.5) * 6, 'caida'); st.stun = Math.max(st.stun, 0.6); if (st.vy < -10.5) api.onFall?.(-st.vy); }
        st.y = g; st.vy = 0; st.air = false;
      }
    } else if (g < st.y - WALK.step) {             // borde: a caer
      st.air = true; st.vy = 0;
    } else st.y = g;                                // sigue el suelo (y sube escalones bajos)
    platformGrab();
    const hs = Math.hypot(st.vx, st.vz);
    st.walkT += dt * hs * 2.2;
    st.speed = hs < 0.05 ? 0 : hs;
    person.userData.limp = st.cojera;
    animatePerson(person, dt, st.air ? Math.min(hs, 1) : st.speed);
    st.wpx = st.x; st.wpz = st.z;
  }

  // ------------------------------------------------------------ coche
  const surfBy = (s) => s === SURF.asfalto || s === SURF.adoquin ? 0 : s === SURF.acera ? 1 : 2;
  function wheelGround(c, w, fx, fz, rx, rz) {
    const x = c.x + fx * w.o + rx * w.l, z = c.z + fz * w.o + rz * w.l;
    let g = terrain.height(x, z);
    if (w.surf.rough) g += w.surf.rough * 0.003 * Math.sin(x * 2.9 + z * 0.7) * Math.sin(z * 3.3 - x * 0.9);
    if (w.bump) { const t = w.bs / 0.45; g += t < 1 ? w.bump * Math.sin(Math.PI * t) : 0; }
    if (w.flat) g -= 0.07 + 0.01 * Math.sin(w.s * 9);                    // rueda pinchada: la llanta casi en el suelo
    return g;
  }
  function updateSurfaces(c, dt, fx, fz, rx, rz) {
    // tipo de firme de cada rueda (~20 veces por segundo) y bordillos al pasar de calzada a acera
    c.surfT -= dt;
    const doSurf = c.surfT <= 0; if (doSurf) c.surfT = 0.05;
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const w = c.wst[i];
      w.flat = !c.dano.ruedas[i]; w.s += c.speed * dt;
      if (w.bump) { w.bs += Math.abs(c.speed) * dt; if (w.bs > 0.45) w.bump = 0; }
      if (!doSurf) continue;
      const x = c.x + fx * w.o + rx * w.l, z = c.z + fz * w.o + rz * w.l;
      w.surf = surfAt(x, z);
      const cls = surfBy(w.surf);
      if (w.cls >= 0 && cls !== w.cls && (cls <= 1 && w.cls <= 1) && Math.abs(c.speed) > 1.5) {
        w.bump = cls === 1 ? 0.12 : -0.08; w.bs = 0;      // subir / bajar un bordillo de 12 cm
        n++;
        // subir un bordillo rápido golpea la rueda (llanta y dirección)
        if (cls === 1 && Math.abs(c.speed) > 11 && i < 2) { c.dano.dir = clamp(c.dano.dir + (w.l > 0 ? -1 : 1) * 0.004 * (Math.abs(c.speed) - 11), -0.09, 0.09); c.dano.ver++; }
        if (cls === 1 && Math.abs(c.speed) > 17 && c.dano.ruedas[i]) { c.dano.ruedas[i] = 0; c.dano.ver++; c.dano.fx.push({ tipo: 'rueda', lo: w.o, la: w.l }); }
      }
      w.cls = cls;
    }
    if (n && Math.abs(c.speed) > 6 && c === st.car && st.mode === 'coche') emit({ type: 'bordillo', x: c.x, z: c.z, v: Math.abs(c.speed) });
    // firme dominante (para el HUD / partículas / sonido)
    c.surf = (c.wst[2].surf.mu <= c.wst[0].surf.mu ? c.wst[2].surf : c.wst[0].surf).name;
  }

  // integra suspensión (vertical) y plano de un subpaso h
  const SUBH = 1 / 120;
  function driveCar(c, dt, fwd, side, hand, others) {
    const driven = c === st.car && st.mode === 'coche';
    const parked = !driven, K = c.K, REST = K.REST;
    const wst = c.wst;
    c.t += dt;
    // reposo: coche aparcado quieto y asentado → no gastar nada
    if (parked && Math.abs(c.speed) < 0.02 && Math.abs(c.vl) < 0.02 && Math.abs(c.yawRate) < 0.01 && !c.air && Math.abs(c.vy) < 0.01 && Math.abs(c.pv) < 0.01 && Math.abs(c.rv) < 0.01 && c.settled > 1 && !c.wake && c.px === c.x && c.pz === c.z && c.ph === c.heading) {
      c.speed = c.vl = c.yawRate = 0; c.braking = false; c.hit = Math.max(0, c.hit - dt * 8); c.moved = 0; c.px = c.x; c.pz = c.z; c.ph = c.heading;
      // aun quieto, si algo se le mete encima (otro coche suelto) se resuelve desde el otro
      c.asleep = true;
      return;
    }
    c.asleep = false; c.wake = 0;
    const ox = c.x, oz = c.z;
    // recolocado desde fuera (scripts, R, tráfico): no inventar golpes de suspensión
    {
      const g0 = terrain.height(c.x, c.z);
      const jumped = c.px == null || Math.abs(c.x - c.px) + Math.abs(c.z - c.pz) > 6;
      if (jumped || c.y < g0 - 0.35) {
        if (c.y < g0 - 0.35 || jumped) { c.y = g0; c.vy = Math.max(0, c.vy); c.pitch = c.roll = c.pv = c.rv = 0; }
        for (const w of wst) w.g = null;
      }
    }
    const ef = efectos(c.dano, c.t);
    // --- dirección: menos ángulo a más velocidad, contravolante natural (las ruedas se alinean con la marcha)
    const vAbs = Math.abs(c.speed);
    const beta = vAbs > 2 ? Math.atan2(c.vl, vAbs) : 0;
    // límite de giro "inteligente": el ángulo que da el máximo agarre a esta velocidad (con teclado no se
    // pasa de vueltas y el morro no se va recto); en derrape se permite más para el contravolante
    const muS = (wst[0].surf.mu + wst[1].surf.mu) / 2 * K.muK;
    let sMax = Math.min(K.steerMax, K.wheelBase * muS * G / Math.max(vAbs * vAbs, 1) + K.alphaF * 1.15);
    if (Math.abs(beta) > 0.12) sMax = Math.min(K.steerMax, Math.max(sMax, Math.abs(beta) + 0.2));   // derrape: más contravolante
    let sT = side * sMax;
    if (!side && vAbs > 3 && c.speed > 0) sT = clamp(Math.atan2(c.vl + K.a * c.yawRate, vAbs) * 0.55, -sMax, sMax);   // autoalineado
    const rate = side ? K.steerRate : K.steerBack;
    c.steer += clamp(sT - c.steer, -rate * dt, rate * dt);
    const nSub = Math.max(1, Math.ceil(dt / SUBH)), h = dt / nSub;
    const fx0 = Math.sin(c.heading), fz0 = -Math.cos(c.heading);
    updateSurfaces(c, dt, fx0, fz0, -fz0, fx0);
    // término municipal (solo el coche que se conduce): fuera, pierde empuje al alejarse; a 40 m, tope
    const mLv = driven ? muniLevel(c.x, c.z) : 0;
    if (driven) { if (mLv === 0) { lastIn.cx = c.x; lastIn.cz = c.z; } else muniWarn(c.x, c.z, dt); }
    let mox = 0, moz = 0;
    if (mLv >= 1 && Number.isFinite(lastIn.cx)) { mox = c.x - lastIn.cx; moz = c.z - lastIn.cz; const l = Math.hypot(mox, moz) || 1; mox /= l; moz /= l; }
    c.braking = false; c.spin = 0; c.lock = false;
    let slipF = 0, slipR = 0, hitAny = false;
    for (let s = 0; s < nSub; s++) {
      const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), rx = -fz, rz = fx;
      // ---------- vertical: 4 muelle-amortiguadores
      let Fsum = 0, Mp = 0, Mr = 0, grounded = 0;
      let gF = 0, gB = 0, gL = 0, gR = 0;
      for (const w of wst) {
        const g = wheelGround(c, w, fx, fz, rx, rz);
        if (w.g == null) w.g = g;
        w.gv = (g - w.g) / h; w.g = g;
        const Y = c.y + w.o * c.pitch - w.l * c.roll;
        const Yv = c.vy + w.o * c.pv - w.l * c.rv;
        const comp = g - Y + REST;                      // compresión del muelle
        let F = 0;
        if (comp > 0) {
          F = K.k * comp + K.damp * clamp(w.gv - Yv, -6, 6);
          if (comp > REST + K.bumpTravel) F += K.k * 9 * (comp - REST - K.bumpTravel);   // tope
          if (F < 0) F = 0; else if (F > 70000) F = 70000;
          grounded++;
        }
        w.F = F; w.comp = comp;
        w.off = clamp(g - Y, -REST, REST + K.bumpTravel);
        Fsum += F; Mp += F * w.o; Mr -= F * w.l;
        if (w.o > 0) gF += g; else gB += g;
        if (w.l > 0) gR += g; else gL += g;
      }
      const slopeP = Math.atan2((gF - gB) / 2, K.a + K.b), slopeR = Math.atan2((gR - gL) / 2, K.track);
      c.slope = slopeP;
      const air = grounded === 0;
      // ---------- plano: fuerzas por eje
      const vx = c.speed, vy = c.vl, r = c.yawRate;
      const FzF = wst[0].F + wst[1].F, FzR = wst[2].F + wst[3].F;
      // sensibilidad a la carga: el agarre por kN baja algo con la carga (estabiliza la transferencia)
      const FzF0 = K.m * G * K.b / (K.a + K.b), FzR0 = K.m * G - FzF0;
      const muF = (wst[0].surf.mu + wst[1].surf.mu) / 2 * K.muK * ef.muF * clamp(1 - 0.12 * (FzF / FzF0 - 1), 0.8, 1.12);
      const muR = (wst[2].surf.mu + wst[3].surf.mu) / 2 * K.muK * ef.muR * clamp(1 - 0.12 * (FzR / FzR0 - 1), 0.8, 1.12);
      const rr = (wst[0].surf.rr + wst[1].surf.rr + wst[2].surf.rr + wst[3].surf.rr) / 4;
      const rwd = c.drive !== 'FWD';
      const muFz = ax_ => ax_ ? muR * FzR : muF * FzF;
      // motor, freno, marcha atrás (motor dañado: menos potencia, tirones; parado: nada)
      let Fd = 0, Fb = 0;
      const pw = K.power * ef.power;
      if (fwd > 0) {
        if (vx < -0.5) { Fb = K.brakeF; c.braking = true; }
        else Fd = Math.min(K.fEng * Math.min(1, ef.power * 1.3), pw / Math.max(vx, 1)) * clamp((K.vMax - vx) / 2, 0, 1);
      } else if (fwd < 0) {
        if (vx > 0.5) { Fb = K.brakeF; c.braking = true; }
        else Fd = -K.fRev * Math.min(1, ef.power * 1.5) * clamp((K.vRev + vx) / 2, 0, 1);
      } else if (Math.abs(vx) > 0.3) Fd = -Math.sign(vx) * (K.engBrake + K.engBrakeK * Math.abs(vx)) * (parked || ef.dead ? 0 : 1);
      if (hand) c.braking = true;
      // fuerzas longitudinales por eje (frenos con ABS: limitados al agarre, sin invertir el sentido)
      const sv = Math.sign(vx) || 0;
      const brakeCap = Math.abs(vx) * K.m / h * 0.5;
      let FxF = -sv * Math.min(Fb * K.bias, brakeCap), FxR = -sv * Math.min(Fb * (1 - K.bias), brakeCap);
      if (Fb > 0) {   // ABS delante (92 %) y reparto electrónico detrás (55 %): frenando aún se puede girar
        const cF = muFz(0) * 0.92, cR = muFz(1) * 0.55;
        if (Math.abs(FxF) > cF) FxF = Math.sign(FxF) * cF;
        if (Math.abs(FxR) > cR) FxR = Math.sign(FxR) * cR;
      }
      if (rwd) FxR += hand ? 0 : Fd; else FxF += Fd;
      // dirección delantera (con la desviación de una dirección torcida): deriva en el sistema de la rueda
      const dl = c.steer + ef.steer, cs = Math.cos(dl), sn = Math.sin(dl);
      const vyf = vy + K.a * r, uF = vx * cs + vyf * sn, wF = -vx * sn + vyf * cs;
      const vyr = vy - K.b * r;
      const vlow = 2.5;
      // eje delantero
      const capF = muF * FzF;
      let FyF = 0;
      {
        const aF = Math.atan2(wF, Math.max(Math.abs(uF), vlow));
        let spinF = false;
        if (Math.abs(FxF) > capF * 0.97) {
          if (Fb > 0) FxF = Math.sign(FxF) * capF * 0.97;            // ABS
          else { FxF = Math.sign(FxF) * capF * K.slide; spinF = true; c.spin = 1; }
        }
        const capY = spinF ? capF * 0.35 : Math.sqrt(Math.max(0, capF * capF - FxF * FxF));
        FyF = -Math.sign(aF) * Math.min(capY, capF * tireCurve(Math.abs(aF) / K.alphaF));
        slipF = Math.max(slipF, Math.abs(wF));
      }
      // eje trasero
      const capR = muR * FzR;
      let FyR = 0;
      if (hand && Math.hypot(vx, vyr) > 0.4) {
        // bloqueado: desliza contra su propia velocidad
        const sl = Math.hypot(vx, vyr), f = capR * K.handMu;
        FxR += -vx / sl * f; FyR = -vyr / sl * f; c.lock = true;
        slipR = Math.max(slipR, sl);
      } else {
        const aR = Math.atan2(vyr, Math.max(Math.abs(vx), vlow));
        let spinR = false;
        if (Math.abs(FxR) > capR * 0.97) {
          if (Fb > 0) FxR = Math.sign(FxR) * capR * 0.97;
          else { FxR = Math.sign(FxR) * capR * K.slide; spinR = true; c.spin = 1; }
        }
        const capY = spinR ? capR * 0.35 : Math.sqrt(Math.max(0, capR * capR - FxR * FxR));
        FyR = -Math.sign(aR) * Math.min(capY, capR * tireCurve(Math.abs(aR) / K.alphaR));
        if (hand) { FxR = -vx * K.m / h * 0.5; FyR = -vyr * K.m / h * 0.25; }   // casi parado con el freno de mano: se queda
        slipR = Math.max(slipR, Math.abs(vyr) + (spinR ? 4 : 0));
      }
      if (c.spin && !rwd) slipF += 4;
      // resultante en el sistema del coche
      let Fx = FxF * cs - FyF * sn + FxR;
      let Fy = FxF * sn + FyF * cs + FyR;
      const Mz = K.a * (FxF * sn + FyF * cs) - K.b * FyR;
      // resistencias (rodadura sobre el suelo, aire, ruedas pinchadas) y pendiente
      if (!air) {
        Fx -= sv * (rr * K.m * G + ef.drag) * Math.min(1, Math.abs(vx) / 0.5);
        Fx -= K.m * G * Math.sin(slopeP);
        Fy -= K.m * G * Math.sin(slopeR);
        Fy += ef.pull * Math.min(1, Math.abs(vx) / 6);
      }
      Fx -= K.cd * vx * Math.abs(vx); Fy -= K.cd * 2 * vy * Math.abs(vy);
      if (air) { Fx = -K.cd * vx * Math.abs(vx); Fy = 0; }
      c.speed += (Fx / K.m + r * vy) * h;
      c.vl += (Fy / K.m - r * vx) * h;
      if (!air) c.yawRate += Mz / K.Iz * h;
      // parado sin pedales: el coche se queda quieto (freno de estacionamiento implícito)
      if (!fwd && !air && Math.abs(c.speed) < 0.25 && Math.abs(c.vl) < 0.4) {
        c.speed *= Math.exp(-14 * h); c.vl *= Math.exp(-14 * h); c.yawRate *= Math.exp(-14 * h);
        if (Math.abs(c.speed) < 0.02) c.speed = 0;
      }
      if (air) { c.airT += h; } else c.airT = 0;
      c.air = air;
      // vertical: transferencia de carga = momentos de las fuerzas en el suelo respecto al CdG
      const ax_ = Fx / K.m, ay_ = Fy / K.m;
      c.accLong = ax_; c.accLat = ay_;
      c.vy += (Fsum / K.m - G * Math.cos(slopeP)) * h;
      c.pv += (Mp + (air ? 0 : Fx * K.hCG)) / K.Ip * h;
      c.rv += (Mr - (air ? 0 : Fy * K.hCG)) / K.Ir * h;
      if (air) { c.pv *= Math.exp(-0.6 * h); c.rv *= Math.exp(-0.6 * h); }
      c.y += c.vy * h; c.pitch += c.pv * h; c.roll += c.rv * h;
      if (Math.abs(c.pitch) > 0.55) { c.pitch = Math.sign(c.pitch) * 0.55; c.pv *= -0.2; }
      if (Math.abs(c.roll) > 0.45) { c.roll = Math.sign(c.roll) * 0.45; c.rv *= -0.2; }
      // la carrocería nunca bajo el suelo
      const gMin = Math.min(wst[0].g, wst[1].g, wst[2].g, wst[3].g) - REST - K.bumpTravel - 0.05;
      if (c.y < gMin) { c.y = gMin; if (c.vy < 0) c.vy = 0; }
      // ---------- avance con colisiones
      c.heading = wrap(c.heading + c.yawRate * h);
      const fx2 = Math.sin(c.heading), fz2 = -Math.cos(c.heading);
      // límite suave del mapa
      {
        const ex = Math.abs(c.x) > WARN ? Math.sign(c.x) : 0, ez = Math.abs(c.z) > WARN ? Math.sign(c.z) : 0;
        if ((ex || ez) && (fx2 * ex + fz2 * ez) * c.speed > 0) {
          const t = clamp((Math.max(Math.abs(c.x), Math.abs(c.z)) - WARN) / (LIM - WARN), 0, 1);
          c.speed *= Math.exp(-h * 6 * t);
        }
      }
      if (mLv >= 2) {
        const away = (fx2 * c.speed - fz2 * c.vl) * mox + (fz2 * c.speed + fx2 * c.vl) * moz;
        if (away > 0) { fwd = Math.min(fwd, 0); c.speed *= Math.exp(-h * (mLv >= 3 ? 8 : 1.6)); }
      }
      const mx = (fx2 * c.speed - fz2 * c.vl) * h, mz = (fz2 * c.speed + fx2 * c.vl) * h;
      const nMove = Math.max(1, Math.ceil(Math.hypot(mx, mz) / 0.25));
      for (let i = 0; i < nMove; i++) {
        c.x += mx / nMove; c.z += mz / nMove;
        if (driven || Math.abs(c.speed) > 0.3) knockPass(c);
        if (pushCar(c)) hitAny = true;
        if (carCarPass(c, others)) hitAny = true;
      }
      const nb = bound(c);
      if (nb) { bodyFromCar(c, BA); const vn = BA.vx * nb.x + BA.vz * nb.z; if (vn < 0) { BA.vx -= nb.x * vn * 1.2; BA.vz -= nb.z * vn * 1.2; carFromBody(c, BA); } }
    }
    if (mLv >= 3 && muniLevel(c.x, c.z) >= 3) {
      // tope: no se pasa de aquí (sin rebote); perdido muy lejos: de vuelta al último sitio válido
      if (mLv === 4 && Number.isFinite(lastIn.cx)) { c.x = lastIn.cx; c.z = lastIn.cz; c.speed = c.vl = c.yawRate = 0; resetCarVert(c); }
      else if ((c.x - ox) * mox + (c.z - oz) * moz > 0) { c.x = ox; c.z = oz; bodyFromCar(c, BA); const vn = BA.vx * mox + BA.vz * moz; if (vn > 0) { BA.vx -= mox * vn; BA.vz -= moz * vn; carFromBody(c, BA); } }
    }
    c.settled = (Math.abs(c.vy) < 0.01 && Math.abs(c.pv) < 0.01 && Math.abs(c.rv) < 0.01) ? (c.settled || 0) + dt : 0;
    c.slipF = slipF; c.slipR = slipR;
    for (let i = 0; i < 4; i++) c.load[i] = wst[i].F;
    if (driven) edgeWarn(c.x, c.z, Math.sin(c.heading) * c.speed, -Math.cos(c.heading) * c.speed, dt);
    if (!Number.isFinite(c.speed) || Math.abs(c.speed) > 60) c.speed = clamp(c.speed || 0, -60, 60);
    c.vl = clamp(c.vl, -30, 30);
    c.hit = Math.max(0, c.hit - dt * 8);
    if (!hitAny) c.hit = Math.max(0, c.hit - dt * 4);
    if (driven) { st.x = c.x; st.z = c.z; st.heading = c.heading; st.y = c.y; st.speed = Math.hypot(c.speed, c.vl); if (st.speed < 0.05) st.speed = 0; }
    c.moved = Math.hypot(c.x - ox, c.z - oz);
    c.px = c.x; c.pz = c.z; c.ph = c.heading;
  }

  Object.assign(api, {
    state: st, update, person, rescue, notice, events, emit, CAR, SURF, repair, surfAt, herir, freeSpot, pushOutOfCars, reachCar, bodyFromCar, carFromBody, solveContact, now: () => now,
    shake: a => { st.shake = Math.min(1, st.shake + a); },
    resetCarVert,
  });
  // el coche inicial no debe aparecer dentro de un muro
  { const c = st.car; for (let k = 0; k < 4; k++) pushCar(c, false); c.y = terrain.height(c.x, c.z); }
  return api;
}
