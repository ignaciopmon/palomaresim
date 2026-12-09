import * as THREE from 'three';
import { makePerson, animatePerson, makeCar, animateCar, CAR_COLORS, CAR_DIMS } from './models.js';
import { curbSpot } from './traffic.js';
import { makeSurface, SURF } from './fisica-suelo.js';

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
export const CAR = {
  m: 1250,               // kg
  Iz: 2150,              // inercia de guiñada (kg·m²)
  Ip: 1700, Ir: 520,     // inercias de cabeceo y balanceo
  a: 1.27, b: 1.28,      // CdG → eje delantero / trasero (m)
  hCG: 0.58,             // altura del CdG (transferencia de carga)
  power: 66000,          // W (≈ 90 CV)
  fEng: 6600,            // fuerza máxima de tracción del motor en 1ª (N)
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
// curva de agarre lateral: sube lineal-suave hasta el pico (x = 1) y cae hasta "slide" en x = 3
function tireCurve(x) {
  if (x < 1) return x * (2 - x);
  return 1 - (1 - CAR.slide) * Math.min(1, (x - 1) / 2);
}

// personaje a pie
const WALK = { walk: 2.4, run: 6.5, acc: 12, dec: 16, air: 3, jump: 4.7, step: 0.36, r: 0.32 };

export function createPlayer(scene, camera, dom, terrain, collider, spawn) {
  const person = makePerson(); scene.add(person);
  const car = makeCar(CAR_COLORS[0]); scene.add(car);
  const h0 = spawn.heading || 0;
  const st = {
    mode: 'pie', x: spawn.x, z: spawn.z, heading: h0, speed: 0,
    car: {
      x: spawn.x + 4, z: spawn.z + 2, heading: h0, speed: 0, steer: 0, vl: 0, yawRate: 0, braking: false, hit: 0, y: 0, pitch: 0, roll: 0,
      vy: 0, pv: 0, rv: 0, air: false, airT: 0, dmg: 0, surf: 'asfalto', slipF: 0, slipR: 0, spin: 0, lock: false, accLong: 0, accLat: 0, slope: 0,
      load: [0, 0, 0, 0], drive: CAR.drive,
    },
    camYaw: h0, camPitch: 0.28, camDist: 6, walkT: 0,
    y: 0, vy: 0, air: false, vx: 0, vz: 0, stun: 0, shake: 0, lookBack: false,
  };
  st.y = terrain.height(st.x, st.z);
  const api = { surfOverride: null };  // surfOverride: forzar un firme (pruebas)
  const events = [];                   // impactos, chispas, golpes: los consume src/systems/fisica.js
  const emit = e => { if (events.length < 64) events.push(e); };
  const keys = new Set();
  let lastMouse = -1e9, now = 0, camD = st.camDist, jumpQ = false;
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
  dom.addEventListener('click', () => { if (document.pointerLockElement !== dom) dom.requestPointerLock?.(); });
  addEventListener('mousemove', e => {
    if (document.pointerLockElement !== dom) return;
    st.camYaw += e.movementX * 0.0026;
    st.camPitch = clamp(st.camPitch + e.movementY * 0.0022, -0.15, 1.35);
    lastMouse = now;
  });
  addEventListener('wheel', e => { st.camDist = clamp(st.camDist * (e.deltaY > 0 ? 1.1 : 0.9), 2.5, 40); }, { passive: true });

  // ------------------------------------------------------------ suelo (tipo de firme) — se crea al tener el pueblo
  let surface = null;
  const getTown = () => spawn.town || globalThis.__game?.town;
  function surfAt(x, z) {
    if (api.surfOverride) return api.surfOverride;
    if (!surface) { const t = getTown(); if (!t) return SURF.asfalto; surface = makeSurface(t); }
    return surface.at(x, z);
  }

  // ------------------------------------------------------------ colisiones del coche
  // Resuelve los círculos de la carrocería contra muros, coches aparcados (cuerpos móviles) y obstáculos
  // (mobiliario, troncos); corrige la posición y luego aplica un impulso en el punto de contacto (rebote
  // + giro inducido). Devuelve true si hubo contacto.
  const hitsBuf = [], q = { x: 0, z: 0 }, carOpt = { mask: 1, hits: hitsBuf };
  const agg = { w: 0, px: 0, pz: 0, nx: 0, nz: 0, circle: null, tree: false };
  const bodyAgg = new Map();
  function pushCar(c, impulses = true) {
    let any = false;
    agg.w = agg.px = agg.pz = agg.nx = agg.nz = 0; agg.circle = null; bodyAgg.clear();
    for (let it = 0; it < 3; it++) {
      let moved = false;
      for (const [o, l, r] of CAR_CIRCLES) {
        const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
        const ax_ = fx * o - fz * l, az_ = fz * o + fx * l;
        q.x = c.x + ax_; q.z = c.z + az_;
        hitsBuf.length = 0;
        if (!collider.resolve(q, r, carOpt)) continue;
        const dx = q.x - c.x - ax_, dz = q.z - c.z - az_;
        if (dx * dx + dz * dz < 1e-8) continue;
        // el punto de contacto, antes de corregir: borde del círculo en la dirección de la normal
        for (const hh of hitsBuf) {
          const px = c.x + ax_ - hh.nx * r, pz = c.z + az_ - hh.nz * r, w = hh.d + 1e-3;
          if (hh.body) {
            let B = bodyAgg.get(hh.body); if (!B) bodyAgg.set(hh.body, B = { w: 0, px: 0, pz: 0, nx: 0, nz: 0 });
            B.w += w; B.px += px * w; B.pz += pz * w; B.nx += hh.nx * w; B.nz += hh.nz * w;
          } else {
            agg.w += w; agg.px += px * w; agg.pz += pz * w; agg.nx += hh.nx * w; agg.nz += hh.nz * w;
            if (hh.circle) agg.circle = hh.circle;
          }
        }
        c.x += dx; c.z += dz;
        c.heading += (ax_ * dz - az_ * dx) / (o * o + l * l + 2.5) * 0.3;   // ayuda a deslizar en esquinas
        any = moved = true;
      }
      if (!moved) break;
    }
    if (!any || !impulses) return any;
    if (agg.w > 0) {
      const nl = Math.hypot(agg.nx, agg.nz) || 1;
      const ref = agg.circle?.ref;
      contactImpulse(c, agg.px / agg.w, agg.pz / agg.w, agg.nx / nl, agg.nz / nl, null, ref ? (ref.kind || 'obstaculo') : 'muro', ref);
    }
    for (const [b, B] of bodyAgg) {
      const nl = Math.hypot(B.nx, B.nz) || 1;
      contactImpulse(c, B.px / B.w, B.pz / B.w, B.nx / nl, B.nz / nl, b, 'aparcado', null);
    }
    return any;
  }

  // el coche no debe aparecer dentro de un muro
  { const c = st.car; for (let k = 0; k < 4; k++) pushCar(c, false); }
  st.car.y = terrain.height(st.car.x, st.car.z);

  // velocidad del coche en mundo y en un punto
  const V = { x: 0, z: 0 };
  function worldVel(c) {
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    V.x = fx * c.speed - fz * c.vl; V.z = fz * c.speed + fx * c.vl; return V;
  }
  function setWorldVel(c, vx, vz) {
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    c.speed = vx * fx + vz * fz; c.vl = vx * -fz + vz * fx;
  }
  // impulso en el punto (px,pz) con normal n (hacia fuera del obstáculo); b: cuerpo móvil (coche aparcado)
  function contactImpulse(c, px, pz, nx, nz, b, kind, ref) {
    const v = worldVel(c);
    const dx = px - c.x, dz = pz - c.z;
    let vpx = v.x - c.yawRate * dz, vpz = v.z + c.yawRate * dx;
    let bdx = 0, bdz = 0;
    if (b) { bdx = px - b.x; bdz = pz - b.z; vpx -= b.vx - b.w * bdz; vpz -= b.vz + b.w * bdx; }
    const vn = vpx * nx + vpz * nz;
    if (vn >= -0.05) return 0;
    const kn = -dz * nx + dx * nz, kb = b ? -bdz * nx + bdx * nz : 0;
    const invM = 1 / CAR.m + kn * kn / CAR.Iz + (b ? 1 / b.m + kb * kb / b.I : 0);
    const e = -vn > 3 ? (b ? 0.18 : 0.25) : 0.05;
    const j = -(1 + e) * vn / invM;
    // rozamiento en la tangente (limitado por Coulomb)
    const tx = -nz, tz = nx, vt = vpx * tx + vpz * tz;
    const kt = -dz * tx + dx * tz, kbt = b ? -bdz * tx + bdx * tz : 0;
    const invMt = 1 / CAR.m + kt * kt / CAR.Iz + (b ? 1 / b.m + kbt * kbt / b.I : 0);
    const mu = b ? 0.3 : 0.35;
    const jt = clamp(-vt / invMt, -mu * j, mu * j);
    const Jx = nx * j + tx * jt, Jz = nz * j + tz * jt;
    setWorldVel(c, v.x + Jx / CAR.m, v.z + Jz / CAR.m);
    c.yawRate += (-dz * Jx + dx * Jz) / CAR.Iz;
    c.yawRate = clamp(c.yawRate, -4, 4);
    if (b) { b.vx -= Jx / b.m; b.vz -= Jz / b.m; b.w -= (-bdz * Jx + bdx * Jz) / b.I; b.awake = true; }
    const imp = -vn;
    c.hit = Math.max(c.hit, imp);
    if (imp > 4) c.dmg = Math.min(1, c.dmg + (imp - 4) * (b ? 0.012 : kind === 'arbol' ? 0.02 : 0.016));
    emit({ type: 'impacto', kind, x: px, z: pz, y: c.y + 0.5, nx, nz, v: imp, vt: Math.abs(vt), body: b, ref });
    if (imp > 1.5) st.shake = Math.min(1, st.shake + imp * 0.06);
    return imp;
  }

  // mobiliario derribable: si el golpe supera su umbral, se arranca (pasa a cuerpo dinámico en fisica.js)
  // y el coche pierde el momento que se lleva el objeto (choque inelástico + anclaje)
  const nearBuf = [];
  function knockPass(c) {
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
      const v = worldVel(c), ox = px - c.x, oz = pz - c.z;
      const vpx = v.x - c.yawRate * oz, vpz = v.z + c.yawRate * ox;
      const closing = vpx * nx + vpz * nz;
      if (closing < ref.brk) continue;
      // impulso (el objeto, libre, sale despedido; el anclaje roba algo más al coche)
      const kn = -oz * -nx + ox * -nz;
      const invM = 1 / CAR.m + kn * kn / CAR.Iz + 1 / ref.m;
      const j = 1.15 * closing / invM + (ref.anchor || 0);
      const Jx = -nx * j, Jz = -nz * j;
      setWorldVel(c, v.x + Jx / CAR.m, v.z + Jz / CAR.m);
      c.yawRate = clamp(c.yawRate + (-oz * Jx + ox * Jz) / CAR.Iz, -4, 4);
      const vo = 1.15 * closing / invM / ref.m;
      ref.knock({ circle: ci, x: px, z: pz, vx: nx * vo + vpx * 0.12, vz: nz * vo + vpz * 0.12, vy: Math.min(6, 0.8 + closing * 0.22), closing, carVx: vpx, carVz: vpz });
      c.hit = Math.max(c.hit, Math.min(closing, (ref.anchor || 0) / 400 + closing * ref.m / (ref.m + CAR.m) * 2));
      st.shake = Math.min(1, st.shake + 0.05 + closing * 0.01 * (ref.m / 100));
      if (closing > 4 && ref.m > 60) c.dmg = Math.min(1, c.dmg + closing * ref.m * 2e-5);
    }
  }

  // separación peatón–coche (rectángulo orientado)
  function pushOutOfCar(p, r) {
    const c = st.car, fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    const dx = p.x - c.x, dz = p.z - c.z;
    const lo = dx * fx + dz * fz, la = dx * -fz + dz * fx;      // longitudinal, lateral (+ = derecha)
    const hl = CAR_DIMS.length / 2 + r, hw = CAR_DIMS.width / 2 + r;
    if (Math.abs(lo) >= hl || Math.abs(la) >= hw) return false;
    if (p.y != null && p.y > c.y + 1.45) return false;            // encima (saltando)
    if (hl - Math.abs(lo) < hw - Math.abs(la)) {
      const k = Math.sign(lo || 1) * hl - lo; p.x += fx * k; p.z += fz * k;
    } else {
      const k = Math.sign(la || 1) * hw - la; p.x += -fz * k; p.z += fx * k;
    }
    return true;
  }

  function freeSpot(x, z, r) {
    const p = { x, z }; collider.resolve(p, r, { mask: 1 });
    return Math.hypot(p.x - x, p.z - z) < 0.15 ? p : null;
  }

  function resetCarVert(c) {
    c.vy = c.pv = c.rv = 0; c.pitch = c.roll = 0; c.air = false; c.airT = 0;
    c.y = terrain.height(c.x, c.z); for (const w of wst) { w.g = null; w.bump = 0; w.cls = -1; }
  }

  function toggleCar() {
    const c = st.car;
    if (st.mode === 'pie') {
      // distancia al contorno del coche
      const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), dx = st.x - c.x, dz = st.z - c.z;
      const lo = Math.abs(dx * fx + dz * fz) - CAR_DIMS.length / 2, la = Math.abs(dx * -fz + dz * fx) - CAR_DIMS.width / 2;
      if (Math.hypot(Math.max(lo, 0), Math.max(la, 0)) < 2.2 && st.y < c.y + 1.2) {
        st.mode = 'coche'; person.visible = false; st.camDist = Math.max(st.camDist, 7.5);
        c.speed = 0; c.vl = 0; c.yawRate = 0; st.heading = c.heading;
      }
    } else if (Math.abs(c.speed) < 3 && !c.air) {
      const h = c.heading, rx = Math.cos(h), rz = Math.sin(h), fx = Math.sin(h), fz = -Math.cos(h);
      // puerta del conductor (izquierda); si está bloqueada, derecha, delante o detrás
      const cands = [[-1.45, 0.3], [1.45, 0.3], [0, 2.8], [0, -2.8], [-1.9, -1], [1.9, -1]];
      let spot = null;
      for (const [a, b] of cands) { spot = freeSpot(c.x + rx * a + fx * b, c.z + rz * a + fz * b, 0.4); if (spot) break; }
      if (!spot) return;                        // atrapado: no se puede bajar aquí
      st.mode = 'pie'; person.visible = true; c.speed = 0; c.vl = 0; c.yawRate = 0; c.steer = 0; c.braking = false;
      st.x = spot.x; st.z = spot.z; st.heading = h; st.vx = st.vz = 0; st.vy = 0; st.air = false;
      st.y = terrain.height(st.x, st.z);
      lastOk.x = st.x; lastOk.z = st.z;
    }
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
    if (c.dmg < 0.02) { if (!auto) notice('El coche está como nuevo', 1.6); return; }
    if (Math.abs(c.speed) > 1) { if (!auto) notice('Para el coche para repararlo (<b>P</b>)', 1.8); return; }
    c.dmg = 0;
    notice(auto ? '<b>Taller:</b> coche reparado' : 'Coche reparado (chapa y pintura de urgencia)', 2.2);
  }
  function repairTick(dt) {
    repairCD -= dt;
    if (repairCD > 0 || st.mode !== 'coche' || st.car.dmg < 0.05) return;
    repairCD = 0.5;
    if (!repairPts) { const t = getTown(); repairPts = (t?.pois || []).filter(p => p.k === 'fuel' || p.k === 'car_wash').map(p => p.p); }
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
      for (const q of part.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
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
  function carFits(x, z, h) {
    const fx = Math.sin(h), fz = -Math.cos(h);
    for (const o of [-1.4, 0, 1.4]) { const px = x + fx * o, pz = z + fz * o; if (!clearAt(px, pz, 1.25) || inBuilding(px, pz)) return false; }
    for (const v of globalThis.__game?.ctx?.npc?.vehicles || []) if (v.active && (v.x - x) ** 2 + (v.z - z) ** 2 < 4.5 ** 2) return false;
    return true;
  }
  let lastRescue = null;
  function rescue() {
    if (!roadPts && !rescueIndex()) return;
    const inCar = st.mode === 'coche', c = st.car, x0 = inCar ? c.x : st.x, z0 = inCar ? c.z : st.z;
    if (inCar && Math.abs(c.speed) > 4) return;              // solo parado o casi
    // pulsar R otra vez en el mismo sitio (hueco cerrado): buscar cada vez más lejos
    const again = lastRescue && now - lastRescue.t < 20 && Math.hypot(x0 - lastRescue.x, z0 - lastRescue.z) < 4;
    const tries = again ? lastRescue.n + 1 : 0, minD = tries * 12;
    const cands = [];
    for (const p of roadPts) {
      if (inCar && !p.drive) continue;
      if (Math.abs(p.x) > LIM - 4 || Math.abs(p.z) > LIM - 4) continue;
      const d2 = (p.x - x0) ** 2 + (p.z - z0) ** 2; if (d2 < 400 * 400 && d2 >= minD * minD) cands.push([d2, p]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    for (const [, p] of cands) {
      for (const off of [0, 1.5, -1.5, 3, -3]) {
        const x = p.x - p.dz * off, z = p.z + p.dx * off;
        if (inCar) {
          let h = Math.atan2(p.dx, -p.dz); if (Math.cos(h - c.heading) < 0) h = wrap(h + Math.PI);
          if (!carFits(x, z, h)) continue;
          Object.assign(c, { x, z, heading: h, speed: 0, vl: 0, yawRate: 0, steer: 0, hit: 0 });
          resetCarVert(c); st.x = x; st.z = z; st.heading = h; st.camYaw = h;
        } else {
          if (!clearAt(x, z, 0.5) || inBuilding(x, z)) continue;
          const q2 = { x, z }; pushOutOfCar(q2, 0.4); if (Math.hypot(q2.x - x, q2.z - z) > 0.01) continue;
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
  const probe = { x: 0, z: 0 };
  function camClear(tx, ty, tz, px, py, pz, d) {
    // recorre el rayo en planta cada 0.25 m; un muro corta si el rayo pasa por debajo de ~10 m sobre el suelo
    const steps = Math.ceil(d / 0.25);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, x = tx + (px - tx) * t, z = tz + (pz - tz) * t, y = ty + (py - ty) * t;
      if (y - terrain.height(x, z) > 10.5) continue;
      probe.x = x; probe.z = z;
      if (collider.resolve(probe, 0.3)) return Math.max(0.3, d * t - 0.45);
    }
    return d;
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
    if (st.mode === 'pie' && (st.x !== lastOk.x || st.z !== lastOk.z) && Math.hypot(st.x - lastOk.x, st.z - lastOk.z) < 3 && collider.crosses(lastOk.x, lastOk.z, st.x, st.z)) { st.x = lastOk.x; st.z = lastOk.z; }
    if ((c.x !== lastOk.cx || c.z !== lastOk.cz) && Math.hypot(c.x - lastOk.cx, c.z - lastOk.cz) < 3 && collider.crosses(lastOk.cx, lastOk.cz, c.x, c.z)) { c.x = lastOk.cx; c.z = lastOk.cz; }
  }
  // saneamiento: nada de NaN ni coches perdidos en el cielo o bajo tierra
  function sane() {
    const c = st.car;
    const bad = v => !Number.isFinite(v);
    if ([c.x, c.z, c.heading, c.speed, c.vl, c.yawRate, c.y, c.vy, c.pitch, c.roll, c.pv, c.rv].some(bad)) {
      Object.assign(c, { x: Number.isFinite(lastOk.cx) ? lastOk.cx : st.x, z: Number.isFinite(lastOk.cz) ? lastOk.cz : st.z, heading: Number.isFinite(c.heading) ? c.heading : 0, speed: 0, vl: 0, yawRate: 0, steer: 0 });
      resetCarVert(c);
    }
    const gy = terrain.height(c.x, c.z);
    if (c.y < gy - 0.6 || c.y > gy + 40) { c.y = gy; c.vy = 0; }
    if ([st.x, st.z, st.y, st.vx, st.vz, st.vy].some(bad)) { st.x = lastOk.x; st.z = lastOk.z; st.vx = st.vz = st.vy = 0; st.y = terrain.height(st.x, st.z); }
  }

  function update(dt) {
    dt = Math.min(Math.max(dt, 0), 0.1);
    now += dt; noticeTick(dt);
    guardPush();
    if (!carPlaced && st.mode === 'pie') placeCar();
    const fwd = ax('KeyW', 'ArrowUp') - ax('KeyS', 'ArrowDown'), side = ax('KeyD', 'ArrowRight') - ax('KeyA', 'ArrowLeft');
    const c = st.car;
    if (st.mode === 'pie') {
      walk(dt, fwd, side);
      // el coche sigue vivo aparcado (asienta la suspensión, puede rodar si lo empujan)
      driveCar(dt, 0, 0, true);
    } else {
      driveCar(dt, fwd, side, keys.has('Space'));
      repairTick(dt);
    }
    sane();
    // ---- coche: pose
    car.position.set(c.x, c.y, c.z);
    car.rotation.set(c.pitch, -c.heading, -c.roll, 'YXZ');
    animateCar(car, c.steer, -(c.speed * dt) / CAR_DIMS.wheelR, c.braking, st.mode === 'coche' && c.speed < -0.2);
    const wh = car.userData.wheels;
    if (wh) for (let i = 0; i < 4; i++) wh[i].pivot.position.y = CAR_DIMS.wheelR + wst[i].off;

    lastOk.x = st.x; lastOk.z = st.z; lastOk.cx = c.x; lastOk.cz = c.z;
    person.position.set(st.x, st.y, st.z); person.rotation.y = -st.heading;

    // ---- cámara en tercera persona con órbita
    const inCar = st.mode === 'coche';
    if (inCar && now - lastMouse > 1.2) {
      // detrás del coche, girando hacia la dirección de la marcha (no al dar marcha atrás)
      const v = c.speed;
      if (v > 1.0) st.camYaw += wrap(c.heading + Math.atan2(c.vl, Math.max(v, 4)) * 0.5 - st.camYaw) * Math.min(1, dt * (1.5 + v * 0.06));
    } else if (!inCar && now - lastMouse > 2.5 && st.speed > 0.5 && !(fwd < 0 && !side)) {
      st.camYaw += wrap(st.heading - st.camYaw) * Math.min(1, dt * 0.6);
    }
    st.lookBack = keys.has('KeyC');
    const yaw = st.camYaw + (st.lookBack ? Math.PI : 0);
    const eye = inCar ? 1.6 : 1.55;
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
    camD = d < camD ? d : camD + (d - camD) * Math.min(1, dt * 2.5);   // acercar al instante, alejar suave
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
    const nf = camera.fov + (fovT - camera.fov) * Math.min(1, dt * 2.5);
    if (Math.abs(nf - camera.fov) > 0.01) { camera.fov = nf; camera.updateProjectionMatrix(); }
    if (!inCar) person.visible = camD > 0.75;          // cámara pegada a la cabeza: ocultar el cuerpo
  }
  const baseFov = camera.fov;

  // ------------------------------------------------------------ a pie
  const pp = { x: 0, z: 0, y: 0 }, walkOpt = { mask: 1, footY: 0, groundY: 0 }, supBuf = [];
  // altura de apoyo bajo (x,z): terreno o la parte de arriba de un obstáculo bajo que quede bajo los pies
  function support(x, z, y) {
    let g = terrain.height(x, z);
    if (collider.circlesNear) for (const ci of collider.circlesNear(x, z, 0.05, supBuf)) {
      if (!Number.isFinite(ci.h)) continue;
      const top = terrain.height(ci.x, ci.z) + ci.h;
      if (top <= y + WALK.step && top > g && (ci.x - x) ** 2 + (ci.z - z) ** 2 < ci.r * ci.r) g = top;
    }
    // techo del coche propio (aparcado)
    const c = st.car, fx = Math.sin(c.heading), fz = -Math.cos(c.heading), dx = x - c.x, dz = z - c.z;
    if (Math.abs(dx * fx + dz * fz) < HL - 0.3 && Math.abs(dx * -fz + dz * fx) < HWD - 0.15) { const top = c.y + 1.5; if (top <= y + WALK.step) g = Math.max(g, top); }
    return g;
  }
  function walk(dt, fwd, side) {
    const run = keys.has('ShiftLeft') || keys.has('ShiftRight');
    st.stun = Math.max(0, st.stun - dt);
    const ctl = st.stun > 0 ? 0.15 : 1;
    let tvx = 0, tvz = 0;
    if (fwd || side) {
      const dir = st.camYaw + Math.atan2(side, fwd), sp = run ? WALK.run : WALK.walk;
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
    // empujones del tráfico: un coche que nos alcanza nos lanza (además del apartado de npc.js)
    for (const v of globalThis.__game?.ctx?.npc?.vehicles || []) {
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
    // horizontal con colisiones (muros, mobiliario; los obstáculos bajos se saltan)
    const gHere = terrain.height(st.x, st.z);
    pp.x = st.x + st.vx * dt; pp.z = st.z + st.vz * dt; pp.y = st.y;
    walkOpt.footY = st.y + 0.06; walkOpt.groundY = gHere;
    collider.resolve(pp, WALK.r, walkOpt); pushOutOfCar(pp, WALK.r); collider.resolve(pp, WALK.r, walkOpt);
    bound(pp); edgeWarn(pp.x, pp.z, pp.x - st.x, pp.z - st.z, dt);
    const mvx = (pp.x - st.x) / dt, mvz = (pp.z - st.z) / dt;
    // perder la velocidad que el obstáculo ha absorbido
    if (Math.abs(mvx - st.vx) > 0.3 || Math.abs(mvz - st.vz) > 0.3) { st.vx = st.vx * 0.5 + mvx * 0.5; st.vz = st.vz * 0.5 + mvz * 0.5; }
    st.x = pp.x; st.z = pp.z;
    // vertical: gravedad, escalones, caídas
    const g = support(st.x, st.z, st.y);
    if (st.air) {
      st.vy -= G * dt; st.y += st.vy * dt;
      if (st.y <= g) { if (st.vy < -6) st.shake = Math.min(1, st.shake + 0.25); st.y = g; st.vy = 0; st.air = false; }
    } else if (g < st.y - WALK.step) {             // borde: a caer
      st.air = true; st.vy = 0;
    } else st.y = g;                                // sigue el suelo (y sube escalones bajos)
    const hs = Math.hypot(st.vx, st.vz);
    st.walkT += dt * hs * 2.2;
    st.speed = hs < 0.05 ? 0 : hs;
    animatePerson(person, dt, st.air ? Math.min(hs, 1) : st.speed);
    st.wpx = st.x; st.wpz = st.z;
  }

  // ------------------------------------------------------------ coche
  // estado por rueda: suelo, golpe de bordillo, desplazamiento visual
  const wst = WHEELS.map(([o, l]) => ({ o, l, g: null, gv: 0, F: 0, off: 0, cls: -1, bump: 0, bs: 0, surf: SURF.asfalto, s: 0 }));
  const surfBy = (s) => s === SURF.asfalto || s === SURF.adoquin ? 0 : s === SURF.acera ? 1 : 2;
  function wheelGround(c, w, fx, fz, rx, rz) {
    const x = c.x + fx * w.o + rx * w.l, z = c.z + fz * w.o + rz * w.l;
    let g = terrain.height(x, z);
    if (w.surf.rough) g += w.surf.rough * 0.003 * Math.sin(x * 2.9 + z * 0.7) * Math.sin(z * 3.3 - x * 0.9);
    if (w.bump) { const t = w.bs / 0.45; g += t < 1 ? w.bump * Math.sin(Math.PI * t) : 0; }
    return g;
  }
  let surfT = 0;
  function updateSurfaces(c, dt, fx, fz, rx, rz) {
    // tipo de firme de cada rueda (~20 veces por segundo) y bordillos al pasar de calzada a acera
    surfT -= dt;
    const doSurf = surfT <= 0; if (doSurf) surfT = 0.05;
    let n = 0;
    for (const w of wst) {
      if (w.bump) { w.bs += Math.abs(c.speed) * dt; if (w.bs > 0.45) w.bump = 0; }
      if (!doSurf) continue;
      const x = c.x + fx * w.o + rx * w.l, z = c.z + fz * w.o + rz * w.l;
      w.surf = surfAt(x, z);
      const cls = surfBy(w.surf);
      if (w.cls >= 0 && cls !== w.cls && (cls <= 1 && w.cls <= 1) && Math.abs(c.speed) > 1.5) {
        w.bump = cls === 1 ? 0.11 : -0.07; w.bs = 0;      // subir / bajar un bordillo
        n++;
      }
      w.cls = cls;
    }
    if (n && Math.abs(c.speed) > 6 && st.mode === 'coche') emit({ type: 'bordillo', x: c.x, z: c.z, v: Math.abs(c.speed) });
    // firme dominante (para el HUD / partículas / sonido)
    c.surf = (wst[2].surf.mu <= wst[0].surf.mu ? wst[2].surf : wst[0].surf).name;
  }

  // integra suspensión (vertical) y plano de un subpaso h
  const SUBH = 1 / 120;
  function driveCar(dt, fwd, side, hand) {
    const c = st.car;
    const parked = st.mode !== 'coche';
    // reposo: coche aparcado quieto y asentado → no gastar nada
    if (parked && Math.abs(c.speed) < 0.02 && Math.abs(c.vl) < 0.02 && Math.abs(c.yawRate) < 0.01 && !c.air && Math.abs(c.vy) < 0.01 && Math.abs(c.pv) < 0.01 && Math.abs(c.rv) < 0.01 && c.settled > 1) {
      c.speed = c.vl = c.yawRate = 0; c.braking = false; c.hit = Math.max(0, c.hit - dt * 8); c.moved = 0; c.px = c.x; c.pz = c.z;
      return;
    }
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
    // --- dirección: menos ángulo a más velocidad, contravolante natural (las ruedas se alinean con la marcha)
    const vAbs = Math.abs(c.speed);
    const beta = vAbs > 2 ? Math.atan2(c.vl, vAbs) : 0;
    // límite de giro "inteligente": el ángulo que da el máximo agarre a esta velocidad (con teclado no se
    // pasa de vueltas y el morro no se va recto); en derrape se permite más para el contravolante
    const muS = (wst[0].surf.mu + wst[1].surf.mu) / 2;
    let sMax = Math.min(CAR.steerMax, CAR.wheelBase * muS * G / Math.max(vAbs * vAbs, 1) + CAR.alphaF * 1.15);
    if (Math.abs(beta) > 0.12) sMax = Math.min(CAR.steerMax, Math.max(sMax, Math.abs(beta) + 0.2));   // derrape: más contravolante
    let sT = side * sMax;
    if (!side && vAbs > 3 && c.speed > 0) sT = clamp(Math.atan2(c.vl + CAR.a * c.yawRate, vAbs) * 0.55, -sMax, sMax);   // autoalineado
    const rate = side ? CAR.steerRate : CAR.steerBack;
    c.steer += clamp(sT - c.steer, -rate * dt, rate * dt);
    const nSub = Math.max(1, Math.ceil(dt / SUBH)), h = dt / nSub;
    const fx0 = Math.sin(c.heading), fz0 = -Math.cos(c.heading);
    updateSurfaces(c, dt, fx0, fz0, -fz0, fx0);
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
          F = CAR.k * comp + CAR.damp * clamp(w.gv - Yv, -6, 6);
          if (comp > REST + CAR.bumpTravel) F += CAR.k * 9 * (comp - REST - CAR.bumpTravel);   // tope
          if (F < 0) F = 0; else if (F > 70000) F = 70000;
          grounded++;
        }
        w.F = F; w.comp = comp;
        w.off = clamp(g - Y, -REST, REST + CAR.bumpTravel);
        Fsum += F; Mp += F * w.o; Mr -= F * w.l;
        if (w.o > 0) gF += g; else gB += g;
        if (w.l > 0) gR += g; else gL += g;
      }
      const slopeP = Math.atan2((gF - gB) / 2, CAR.a + CAR.b), slopeR = Math.atan2((gR - gL) / 2, CAR_DIMS.track);
      c.slope = slopeP;
      const air = grounded === 0;
      // ---------- plano: fuerzas por eje
      const vx = c.speed, vy = c.vl, r = c.yawRate;
      const FzF = wst[0].F + wst[1].F, FzR = wst[2].F + wst[3].F;
      const dm = 1 - c.dmg * 0.08;
      // sensibilidad a la carga: el agarre por kN baja algo con la carga (estabiliza la transferencia)
      const FzF0 = CAR.m * G * CAR.b / (CAR.a + CAR.b), FzR0 = CAR.m * G - FzF0;
      const muF = (wst[0].surf.mu + wst[1].surf.mu) / 2 * dm * clamp(1 - 0.12 * (FzF / FzF0 - 1), 0.8, 1.12);
      const muR = (wst[2].surf.mu + wst[3].surf.mu) / 2 * dm * clamp(1 - 0.12 * (FzR / FzR0 - 1), 0.8, 1.12);
      const rr = (wst[0].surf.rr + wst[1].surf.rr + wst[2].surf.rr + wst[3].surf.rr) / 4;
      const rwd = c.drive !== 'FWD';
      const muFz = ax => ax ? muR * FzR : muF * FzF;
      // motor, freno, marcha atrás
      let Fd = 0, Fb = 0;
      const pw = CAR.power * (1 - 0.5 * clamp((c.dmg - 0.55) / 0.45, 0, 1));
      if (fwd > 0) {
        if (vx < -0.5) { Fb = CAR.brakeF; c.braking = true; }
        else Fd = Math.min(CAR.fEng, pw / Math.max(vx, 1)) * clamp((CAR.vMax - vx) / 2, 0, 1);
      } else if (fwd < 0) {
        if (vx > 0.5) { Fb = CAR.brakeF; c.braking = true; }
        else Fd = -CAR.fRev * clamp((CAR.vRev + vx) / 2, 0, 1);
      } else if (Math.abs(vx) > 0.3) Fd = -Math.sign(vx) * (CAR.engBrake + CAR.engBrakeK * Math.abs(vx)) * (parked ? 0 : 1);
      if (hand) c.braking = true;
      // fuerzas longitudinales por eje (frenos con ABS: limitados al agarre, sin invertir el sentido)
      const sv = Math.sign(vx) || 0;
      const brakeCap = Math.abs(vx) * CAR.m / h * 0.5;
      let FxF = -sv * Math.min(Fb * CAR.bias, brakeCap), FxR = -sv * Math.min(Fb * (1 - CAR.bias), brakeCap);
      if (Fb > 0) {   // ABS delante (92 %) y reparto electrónico detrás (55 %): frenando aún se puede girar
        const cF = muFz(0) * 0.92, cR = muFz(1) * 0.55;
        if (Math.abs(FxF) > cF) FxF = Math.sign(FxF) * cF;
        if (Math.abs(FxR) > cR) FxR = Math.sign(FxR) * cR;
      }
      if (rwd) FxR += hand ? 0 : Fd; else FxF += Fd;
      // dirección delantera: deriva en el sistema de la rueda
      const dl = c.steer, cs = Math.cos(dl), sn = Math.sin(dl);
      const vyf = vy + CAR.a * r, uF = vx * cs + vyf * sn, wF = -vx * sn + vyf * cs;
      const vyr = vy - CAR.b * r;
      const vlow = 2.5;
      // eje delantero
      const capF = muF * FzF;
      let FyF = 0;
      {
        const aF = Math.atan2(wF, Math.max(Math.abs(uF), vlow));
        let spinF = false;
        if (Math.abs(FxF) > capF * 0.97) {
          if (Fb > 0) FxF = Math.sign(FxF) * capF * 0.97;            // ABS
          else { FxF = Math.sign(FxF) * capF * CAR.slide; spinF = true; c.spin = 1; }
        }
        const capY = spinF ? capF * 0.35 : Math.sqrt(Math.max(0, capF * capF - FxF * FxF));
        FyF = -Math.sign(aF) * Math.min(capY, capF * tireCurve(Math.abs(aF) / CAR.alphaF));
        slipF = Math.max(slipF, Math.abs(wF));
      }
      // eje trasero
      const capR = muR * FzR;
      let FyR = 0;
      if (hand && Math.hypot(vx, vyr) > 0.4) {
        // bloqueado: desliza contra su propia velocidad
        const sl = Math.hypot(vx, vyr), f = capR * CAR.handMu;
        FxR += -vx / sl * f; FyR = -vyr / sl * f; c.lock = true;
        slipR = Math.max(slipR, sl);
      } else {
        const aR = Math.atan2(vyr, Math.max(Math.abs(vx), vlow));
        let spinR = false;
        if (Math.abs(FxR) > capR * 0.97) {
          if (Fb > 0) FxR = Math.sign(FxR) * capR * 0.97;
          else { FxR = Math.sign(FxR) * capR * CAR.slide; spinR = true; c.spin = 1; }
        }
        const capY = spinR ? capR * 0.35 : Math.sqrt(Math.max(0, capR * capR - FxR * FxR));
        FyR = -Math.sign(aR) * Math.min(capY, capR * tireCurve(Math.abs(aR) / CAR.alphaR));
        if (hand) { FxR = -vx * CAR.m / h * 0.5; FyR = -vyr * CAR.m / h * 0.25; }   // casi parado con el freno de mano: se queda
        slipR = Math.max(slipR, Math.abs(vyr) + (spinR ? 4 : 0));
      }
      if (c.spin && !rwd) slipF += 4;
      // resultante en el sistema del coche
      let Fx = FxF * cs - FyF * sn + FxR;
      let Fy = FxF * sn + FyF * cs + FyR;
      const Mz = CAR.a * (FxF * sn + FyF * cs) - CAR.b * FyR;
      // resistencias (rodadura sobre el suelo, aire) y pendiente
      if (!air) {
        Fx -= sv * rr * CAR.m * G * Math.min(1, Math.abs(vx) / 0.5);
        Fx -= CAR.m * G * Math.sin(slopeP);
        Fy -= CAR.m * G * Math.sin(slopeR);
      }
      Fx -= CAR.cd * vx * Math.abs(vx); Fy -= CAR.cd * 2 * vy * Math.abs(vy);
      if (air) { Fx = -CAR.cd * vx * Math.abs(vx); Fy = 0; }
      c.speed += (Fx / CAR.m + r * vy) * h;
      c.vl += (Fy / CAR.m - r * vx) * h;
      if (!air) c.yawRate += Mz / CAR.Iz * h;
      // parado sin pedales: el coche se queda quieto (freno de estacionamiento implícito)
      if (!fwd && !air && Math.abs(c.speed) < 0.25 && Math.abs(c.vl) < 0.4) {
        c.speed *= Math.exp(-14 * h); c.vl *= Math.exp(-14 * h); c.yawRate *= Math.exp(-14 * h);
        if (Math.abs(c.speed) < 0.02) c.speed = 0;
      }
      if (air) { c.airT += h; } else c.airT = 0;
      c.air = air;
      // vertical: transferencia de carga = momentos de las fuerzas en el suelo respecto al CdG
      const ax_ = Fx / CAR.m, ay_ = Fy / CAR.m;
      c.accLong = ax_; c.accLat = ay_;
      c.vy += (Fsum / CAR.m - G * Math.cos(slopeP)) * h;
      c.pv += (Mp + (air ? 0 : Fx * CAR.hCG)) / CAR.Ip * h;
      c.rv += (Mr - (air ? 0 : Fy * CAR.hCG)) / CAR.Ir * h;
      if (air) { c.pv *= Math.exp(-0.6 * h); c.rv *= Math.exp(-0.6 * h); }
      c.y += c.vy * h; c.pitch += c.pv * h; c.roll += c.rv * h;
      if (Math.abs(c.pitch) > 0.55) { c.pitch = Math.sign(c.pitch) * 0.55; c.pv *= -0.2; }
      if (Math.abs(c.roll) > 0.45) { c.roll = Math.sign(c.roll) * 0.45; c.rv *= -0.2; }
      // la carrocería nunca bajo el suelo
      const gMin = Math.min(wst[0].g, wst[1].g, wst[2].g, wst[3].g) - REST - CAR.bumpTravel - 0.05;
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
      const mx = (fx2 * c.speed - fz2 * c.vl) * h, mz = (fz2 * c.speed + fx2 * c.vl) * h;
      const nMove = Math.max(1, Math.ceil(Math.hypot(mx, mz) / 0.25));
      for (let i = 0; i < nMove; i++) {
        c.x += mx / nMove; c.z += mz / nMove;
        if (st.mode === 'coche' || Math.abs(c.speed) > 0.3) knockPass(c);
        if (pushCar(c)) hitAny = true;
      }
      const nb = bound(c);
      if (nb) { const v = worldVel(c), vn = v.x * nb.x + v.z * nb.z; if (vn < 0) setWorldVel(c, v.x - nb.x * vn * 1.2, v.z - nb.z * vn * 1.2); }
    }
    c.settled = (Math.abs(c.vy) < 0.01 && Math.abs(c.pv) < 0.01 && Math.abs(c.rv) < 0.01) ? (c.settled || 0) + dt : 0;
    c.slipF = slipF; c.slipR = slipR;
    c.load = c.load || [0, 0, 0, 0]; for (let i = 0; i < 4; i++) c.load[i] = wst[i].F;
    edgeWarn(c.x, c.z, Math.sin(c.heading) * c.speed, -Math.cos(c.heading) * c.speed, dt);
    if (!Number.isFinite(c.speed) || Math.abs(c.speed) > 60) c.speed = clamp(c.speed || 0, -60, 60);
    c.vl = clamp(c.vl, -30, 30);
    c.hit = Math.max(0, c.hit - dt * 8);
    if (!hitAny) c.hit = Math.max(0, c.hit - dt * 4);
    if (!parked) { st.x = c.x; st.z = c.z; st.heading = c.heading; st.y = c.y; st.speed = Math.hypot(c.speed, c.vl); if (st.speed < 0.05) st.speed = 0; }
    c.moved = Math.hypot(c.x - ox, c.z - oz);
    c.px = c.x; c.pz = c.z;
  }

  Object.assign(api, { state: st, update, person, car, rescue, notice, events, CAR, SURF, repair, shake: a => { st.shake = Math.min(1, st.shake + a); }, surfAt });
  return api;
}
