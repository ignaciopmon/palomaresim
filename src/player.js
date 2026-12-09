import * as THREE from 'three';
import { makePerson, animatePerson, makeCar, animateCar, CAR_COLORS, CAR_DIMS } from './models.js';
import { curbSpot } from './traffic.js';

// Convención: heading 0 = norte (-z), positivo hacia el este (+x).
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = THREE.MathUtils.clamp;

// parámetros del coche (arcade)
const CAR = {
  vMax: 30,            // m/s (~108 km/h)
  vRev: 7,             // marcha atrás
  accel: 7.5,          // m/s² con poca velocidad
  brake: 11.5,         // freno de servicio (~1.2 g: 50 km/h → 0 en ~8 m)
  hand: 5.5,           // freno de mano (Espacio): bloquea atrás, frena menos pero hace derrapar
  roll: 0.35,          // resistencia rodadura (m/s²)
  drag: 0.0028,        // aerodinámica (1/m)
  steerMax: 0.6,       // rad a baja velocidad
  grip: 9,             // agarre lateral (1/s)
  gripHand: 1.1,
  yawHand: 1.7,        // multiplicador de giro con el freno de mano echado
  wheelBase: CAR_DIMS.wheelBase,
};
// círculos que aproximan la carrocería (desplazamiento longitudinal, radio)
// (longitudinal, lateral, radio): perímetro de círculos pequeños + tres interiores
const CAR_CIRCLES = (() => {
  const out = [[1.1, 0, 0.7], [0, 0, 0.7], [-1.1, 0, 0.7]];
  const O = CAR_DIMS.length / 2 - 0.3, Lt = CAR_DIMS.width / 2 - 0.3;
  for (let i = 0; i <= 8; i++) { const o = -O + 2 * O * i / 8; out.push([o, Lt, 0.3], [o, -Lt, 0.3]); }
  for (let i = 1; i < 3; i++) { const l = -Lt + 2 * Lt * i / 3; out.push([O, l, 0.3], [-O, l, 0.3]); }
  return out;
})();

export function createPlayer(scene, camera, dom, terrain, collider, spawn) {
  const person = makePerson(); scene.add(person);
  const car = makeCar(CAR_COLORS[0]); scene.add(car);
  const h0 = spawn.heading || 0;
  const st = {
    mode: 'pie', x: spawn.x, z: spawn.z, heading: h0, speed: 0,
    car: { x: spawn.x + 4, z: spawn.z + 2, heading: h0, speed: 0, steer: 0, vl: 0, yawRate: 0, braking: false, hit: 0, y: 0, pitch: 0, roll: 0 },
    camYaw: h0, camPitch: 0.28, camDist: 6, walkT: 0,
  };
  // el coche no debe aparecer dentro de un muro
  { const c = st.car; for (let k = 0; k < 4; k++) pushCar(c); }
  st.car.y = terrain.height(st.car.x, st.car.z);

  const keys = new Set();
  let lastMouse = -1e9, now = 0, walkV = 0, camD = st.camDist;
  addEventListener('keydown', e => {
    keys.add(e.code);
    if (e.code === 'KeyF' && !e.repeat) toggleCar();
    if (e.code === 'KeyR' && !e.repeat && !e.ctrlKey && !e.metaKey) rescue();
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

  // ------------------------------------------------------------ colisiones del coche
  // Resuelve los círculos de la carrocería contra los muros; traslada y gira el coche
  // según el empuje (así resbala en las esquinas en lugar de engancharse).
  // Devuelve la normal media de contacto (o null).
  function pushCar(c) {
    let nx = 0, nz = 0, any = false;
    const q = { x: 0, z: 0 };
    for (let it = 0; it < 3; it++) {
      let moved = false;
      for (const [o, l, r] of CAR_CIRCLES) {
        const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
        const ax_ = fx * o - fz * l, az_ = fz * o + fx * l;
        q.x = c.x + ax_; q.z = c.z + az_;
        if (!collider.resolve(q, r)) continue;
        const dx = q.x - c.x - ax_, dz = q.z - c.z - az_;
        if (dx * dx + dz * dz < 1e-8) continue;
        c.x += dx; c.z += dz;
        c.heading += (ax_ * dz - az_ * dx) / (o * o + l * l + 2.5) * 0.5;   // par = r × F
        nx += dx; nz += dz; any = moved = true;
      }
      if (!moved) break;
    }
    if (!any) return null;
    const l = Math.hypot(nx, nz) || 1; return { x: nx / l, z: nz / l };
  }

  // separación peatón–coche (rectángulo orientado)
  function pushOutOfCar(p, r) {
    const c = st.car, fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    const dx = p.x - c.x, dz = p.z - c.z;
    const lo = dx * fx + dz * fz, la = dx * -fz + dz * fx;      // longitudinal, lateral (+ = derecha)
    const hl = CAR_DIMS.length / 2 + r, hw = CAR_DIMS.width / 2 + r;
    if (Math.abs(lo) >= hl || Math.abs(la) >= hw) return;
    if (hl - Math.abs(lo) < hw - Math.abs(la)) {
      const k = Math.sign(lo || 1) * hl - lo; p.x += fx * k; p.z += fz * k;
    } else {
      const k = Math.sign(la || 1) * hw - la; p.x += -fz * k; p.z += fx * k;
    }
  }

  function freeSpot(x, z, r) {
    const p = { x, z }; collider.resolve(p, r);
    return Math.hypot(p.x - x, p.z - z) < 0.15 ? p : null;
  }

  function toggleCar() {
    const c = st.car;
    if (st.mode === 'pie') {
      // distancia al contorno del coche
      const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), dx = st.x - c.x, dz = st.z - c.z;
      const lo = Math.abs(dx * fx + dz * fz) - CAR_DIMS.length / 2, la = Math.abs(dx * -fz + dz * fx) - CAR_DIMS.width / 2;
      if (Math.hypot(Math.max(lo, 0), Math.max(la, 0)) < 2.2) {
        st.mode = 'coche'; person.visible = false; st.camDist = Math.max(st.camDist, 7.5);
        c.speed = 0; c.vl = 0; st.heading = c.heading;
      }
    } else if (Math.abs(c.speed) < 3) {
      const h = c.heading, rx = Math.cos(h), rz = Math.sin(h), fx = Math.sin(h), fz = -Math.cos(h);
      // puerta del conductor (izquierda); si está bloqueada, derecha, delante o detrás
      const cands = [[-1.45, 0.3], [1.45, 0.3], [0, 2.8], [0, -2.8], [-1.9, -1], [1.9, -1]];
      let spot = null;
      for (const [a, b] of cands) { spot = freeSpot(c.x + rx * a + fx * b, c.z + rz * a + fz * b, 0.4); if (spot) break; }
      if (!spot) return;                        // atrapado: no se puede bajar aquí
      st.mode = 'pie'; person.visible = true; c.speed = 0; c.vl = 0; c.steer = 0; c.braking = false;
      st.x = spot.x; st.z = spot.z; st.heading = h; walkV = 0;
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
    const town = spawn.town || globalThis.__game?.town; if (!town) return false;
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
    if (collider.clearance) return collider.clearance(x, z, r + 0.5) >= r;
    const q = { x, z }; return !collider.resolve(q, r);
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
          Object.assign(c, { x, z, heading: h, speed: 0, vl: 0, yawRate: 0, steer: 0, hit: 0, pitch: 0, roll: 0 });
          c.y = terrain.height(x, z); st.x = x; st.z = z; st.heading = h; st.camYaw = h;
        } else {
          if (!clearAt(x, z, 0.5) || inBuilding(x, z)) continue;
          const q = { x, z }; pushOutOfCar(q, 0.4); if (Math.hypot(q.x - x, q.z - z) > 0.01) continue;
          st.x = x; st.z = z; walkV = 0;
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
    const town = spawn.town || globalThis.__game?.town; if (!town) return;
    carPlaced = true;
    if (spawn.car) Object.assign(st.car, spawn.car);
    else { try { const p = curbSpot(town, spawn.x, spawn.z, collider); if (p) Object.assign(st.car, p); } catch (e) { console.warn(e); } }
    st.car.y = terrain.height(st.car.x, st.car.z);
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
  function update(dt) {
    now += dt; noticeTick(dt);
    guardPush();
    if (!carPlaced && st.mode === 'pie') placeCar();
    const fwd = ax('KeyW', 'ArrowUp') - ax('KeyS', 'ArrowDown'), side = ax('KeyD', 'ArrowRight') - ax('KeyA', 'ArrowLeft');
    if (st.mode === 'pie') {
      const run = keys.has('ShiftLeft') || keys.has('ShiftRight');
      const target = (fwd || side) ? (run ? 6.5 : 2.4) : 0;
      walkV += clamp(target - walkV, -dt * 14, dt * (run ? 10 : 8));
      if (fwd || side) {
        const dir = st.camYaw + Math.atan2(side, fwd);
        st.heading += wrap(dir - st.heading) * Math.min(1, dt * 10);
      }
      if (walkV > 0.01) {
        // se avanza hacia donde mira (el giro es rápido), así el cuerpo y la marcha cuadran
        const p = { x: st.x + Math.sin(st.heading) * walkV * dt, z: st.z - Math.cos(st.heading) * walkV * dt };
        collider.resolve(p, 0.32); pushOutOfCar(p, 0.32); collider.resolve(p, 0.32);
        bound(p); edgeWarn(p.x, p.z, p.x - st.x, p.z - st.z, dt);
        const moved = Math.hypot(p.x - st.x, p.z - st.z) / dt;
        st.x = p.x; st.z = p.z; st.walkT += dt * walkV * 2.2;
        st.speed = Math.min(walkV, moved + 0.3 * walkV);
      } else st.speed = 0;
      animatePerson(person, dt, st.speed);
    } else {
      driveCar(dt, fwd, side);
    }
    // ---- coche: suelo con suspensión suave
    const c = st.car, fx = Math.sin(c.heading), fz = -Math.cos(c.heading), rx = -fz, rz = fx;
    const wb = CAR.wheelBase / 2, tr = CAR_DIMS.track / 2;
    const hFL = terrain.height(c.x + fx * wb - rx * tr, c.z + fz * wb - rz * tr), hFR = terrain.height(c.x + fx * wb + rx * tr, c.z + fz * wb + rz * tr);
    const hBL = terrain.height(c.x - fx * wb - rx * tr, c.z - fz * wb - rz * tr), hBR = terrain.height(c.x - fx * wb + rx * tr, c.z - fz * wb + rz * tr);
    const gy = (hFL + hFR + hBL + hBR) / 4;
    const gp = Math.atan2((hFL + hFR) - (hBL + hBR), 2 * CAR.wheelBase), gr = Math.atan2((hFR + hBR) - (hFL + hBL), 2 * CAR_DIMS.track);
    const k = Math.min(1, dt * 14); c.slope = gp;
    c.y += (gy - c.y) * k; if (Math.abs(gy - c.y) > 0.4) c.y = gy;
    // inclinación por inercia (cabeceo al frenar/acelerar, balanceo en curva)
    const accLong = c.accLong || 0, accLat = (c.speed * c.yawRate) || 0;
    c.pitch += (gp - clamp(accLong, -14, 10) * 0.0035 - c.pitch) * k;
    c.roll += (gr + clamp(accLat, -12, 12) * 0.006 - c.roll) * k;
    car.position.set(c.x, c.y, c.z);
    car.rotation.set(c.pitch, -c.heading, -c.roll, 'YXZ');
    animateCar(car, c.steer, -(c.speed * dt) / CAR_DIMS.wheelR, c.braking, st.mode === 'coche' && c.speed < -0.2);

    lastOk.x = st.x; lastOk.z = st.z; lastOk.cx = c.x; lastOk.cz = c.z;
    const y = terrain.height(st.x, st.z);
    person.position.set(st.x, y, st.z); person.rotation.y = -st.heading;

    // ---- cámara en tercera persona con órbita
    const inCar = st.mode === 'coche';
    if (inCar && now - lastMouse > 1.2) {
      // detrás del coche, girando hacia la dirección de la marcha (no al dar marcha atrás)
      const v = c.speed;
      if (v > 1.0) st.camYaw += wrap(c.heading + c.vl * 0.02 - st.camYaw) * Math.min(1, dt * (1.5 + v * 0.06));
    } else if (!inCar && now - lastMouse > 2.5 && st.speed > 0.5 && !(fwd < 0 && !side)) {
      st.camYaw += wrap(st.heading - st.camYaw) * Math.min(1, dt * 0.6);
    }
    const eye = inCar ? 1.6 : 1.55;
    const want = st.camDist + (inCar ? Math.max(0, c.speed) * 0.08 : 0);
    const cp = Math.cos(st.camPitch), sp2 = Math.sin(st.camPitch);
    const tx = inCar ? c.x : st.x, tz = inCar ? c.z : st.z, ty = (inCar ? c.y : y) + eye;
    const dirX = -Math.sin(st.camYaw) * cp, dirZ = Math.cos(st.camYaw) * cp;
    let d = want;
    for (let kk = 0; kk < 6; kk++) {                      // no atravesar el terreno
      const px = tx + dirX * d, pz = tz + dirZ * d, py = ty + sp2 * d;
      if (py > terrain.height(px, pz) + 0.4) break; d *= 0.8;
    }
    d = camClear(tx, ty, tz, tx + dirX * d, ty + sp2 * d, tz + dirZ * d, d);
    camD = d < camD ? d : camD + (d - camD) * Math.min(1, dt * 2.5);   // acercar al instante, alejar suave
    const px = tx + dirX * camD, pz = tz + dirZ * camD;
    camera.position.set(px, Math.max(ty + sp2 * camD, terrain.height(px, pz) + 0.4), pz);
    camera.lookAt(tx, ty + (inCar ? 0.2 : 0), tz);
    if (!inCar) person.visible = camD > 0.75;          // cámara pegada a la cabeza: ocultar el cuerpo
  }

  function driveCar(dt, fwd, side) {
    const c = st.car, hand = keys.has('Space');
    const v0 = c.speed;
    // --- motor / freno / marcha atrás
    let a = 0; c.braking = false;
    if (fwd > 0) {
      if (c.speed < -0.3) { a = CAR.brake; c.braking = true; }
      else a = CAR.accel * (1 - 0.75 * Math.max(0, c.speed) / CAR.vMax);
    } else if (fwd < 0) {
      if (c.speed > 0.3) { a = -CAR.brake; c.braking = true; }
      else a = -CAR.accel * 0.55 * (1 + c.speed / CAR.vRev);
    }
    c.speed += a * dt;
    // resistencias (no cambian el signo)
    const res = (CAR.roll + CAR.drag * c.speed * c.speed + (hand ? CAR.hand : 0) + (!fwd ? 0.9 : 0)) * dt;
    if (hand) c.braking = true;
    c.speed = Math.abs(c.speed) <= res ? 0 : c.speed - Math.sign(c.speed) * res;
    // pendiente: g·sen(cabeceo)
    c.speed -= 9.8 * Math.sin(c.slope || 0) * dt * 0.6;
    c.speed = clamp(c.speed, -CAR.vRev, CAR.vMax);
    if (!fwd && Math.abs(c.speed) < 0.15) c.speed = 0;
    // --- dirección: menor ángulo a más velocidad, vuelve al centro sola
    const drift = hand && Math.abs(c.speed) > 3;
    const sMax = CAR.steerMax / (1 + Math.abs(c.speed) * (drift ? 0.035 : 0.075));
    const sT = side * sMax, rate = side ? 2.6 : 4.5;
    c.steer += clamp(sT - c.steer, -rate * dt, rate * dt);
    // --- modelo bicicleta con derrape: velocidad lateral que se amortigua con el agarre
    const yawT = c.speed / CAR.wheelBase * Math.tan(c.steer) * (drift ? CAR.yawHand : 1);
    c.yawRate += (yawT - c.yawRate) * Math.min(1, dt * 10);
    c.heading = wrap(c.heading + c.yawRate * dt);
    // al girar, parte de la velocidad queda "atrás" como deslizamiento lateral
    const slip = c.speed * c.yawRate * dt * (hand ? 0.9 : 0.25);
    c.vl += -slip;
    c.vl *= Math.exp(-(hand ? CAR.gripHand : CAR.grip) * dt);
    if (Math.abs(c.vl) < 0.01) c.vl = 0;
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), rx = -fz, rz = fx;
    const ox = c.x, oz = c.z;
    // cerca del fin del mapa el coche se frena solo si sigue hacia fuera (límite suave, sin golpe seco)
    {
      const ex = Math.abs(c.x) > WARN ? Math.sign(c.x) : 0, ez = Math.abs(c.z) > WARN ? Math.sign(c.z) : 0;
      if ((ex || ez) && (fx * ex + fz * ez) * c.speed > 0) {
        const t = clamp((Math.max(Math.abs(c.x), Math.abs(c.z)) - WARN) / (LIM - WARN), 0, 1);
        c.speed *= Math.exp(-dt * 6 * t);
      }
    }
    // --- avance en subpasos (sin atravesar muros a alta velocidad) con colisiones
    const mx = (fx * c.speed + rx * c.vl) * dt, mz = (fz * c.speed + rz * c.vl) * dt;
    const nSub = Math.max(1, Math.ceil(Math.hypot(mx, mz) / 0.25));
    let n = null;
    for (let i = 0; i < nSub; i++) {
      c.x += mx / nSub; c.z += mz / nSub;
      const ni = pushCar(c); if (ni) n = ni;
    }
    const nb = bound(c); if (nb) n = nb;                  // fin del mapa: muro invisible
    edgeWarn(c.x, c.z, fx * c.speed, fz * c.speed, dt);
    // resbalar a lo largo del muro, perdiendo la componente normal
    if (n) {
      const vx = fx * c.speed + rx * c.vl, vz = fz * c.speed + rz * c.vl, vn = vx * n.x + vz * n.z;
      if (vn < 0) {
        // se pierde la componente normal; el rozamiento depende de la fuerza del golpe
        // (rozar un coche aparcado o un bordillo de tapia no debe dejar el coche clavado)
        const imp = -vn, nfx = Math.sin(c.heading), nfz = -Math.cos(c.heading);
        const e = imp > 3 ? 0.25 : 0;                                // rebote solo en choques de verdad
        const wx = vx - n.x * vn * (1 + e), wz = vz - n.z * vn * (1 + e);
        const tang = 1 - Math.min(0.35, 0.04 * imp);
        c.speed = (wx * nfx + wz * nfz) * tang; c.vl = (wx * -nfz + wz * nfx) * tang * 0.5;
        c.hit = Math.max(c.hit, imp);
      }
    }
    c.hit = Math.max(0, c.hit - dt * 8);
    c.accLong = (c.speed - v0) / Math.max(dt, 1e-3);
    st.x = c.x; st.z = c.z; st.heading = c.heading;
    st.speed = Math.hypot(c.speed, c.vl); if (st.speed < 0.05) st.speed = 0;
    c.moved = Math.hypot(c.x - ox, c.z - oz);
  }

  return { state: st, update, person, car, rescue, notice };
}
