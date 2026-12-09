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
  brake: 15,           // freno de servicio
  hand: 9,             // freno de mano (Espacio)
  roll: 0.35,          // resistencia rodadura (m/s²)
  drag: 0.0028,        // aerodinámica (1/m)
  steerMax: 0.6,       // rad a baja velocidad
  grip: 9,             // agarre lateral (1/s)
  gripHand: 1.6,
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
    }
  }
  const ax = (a, b) => (keys.has(a) || keys.has(b) ? 1 : 0);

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

  function update(dt) {
    now += dt;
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
    const sMax = CAR.steerMax / (1 + Math.abs(c.speed) * 0.075);
    const sT = side * sMax, rate = side ? 2.6 : 4.5;
    c.steer += clamp(sT - c.steer, -rate * dt, rate * dt);
    // --- modelo bicicleta con derrape: velocidad lateral que se amortigua con el agarre
    const yawT = c.speed / CAR.wheelBase * Math.tan(c.steer) * (hand && Math.abs(c.speed) > 4 ? 1.35 : 1);
    c.yawRate += (yawT - c.yawRate) * Math.min(1, dt * 10);
    c.heading = wrap(c.heading + c.yawRate * dt);
    // al girar, parte de la velocidad queda "atrás" como deslizamiento lateral
    const slip = c.speed * c.yawRate * dt * (hand ? 0.9 : 0.25);
    c.vl += -slip;
    c.vl *= Math.exp(-(hand ? CAR.gripHand : CAR.grip) * dt);
    if (Math.abs(c.vl) < 0.01) c.vl = 0;
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading), rx = -fz, rz = fx;
    const ox = c.x, oz = c.z;
    // --- avance en subpasos (sin atravesar muros a alta velocidad) con colisiones
    const mx = (fx * c.speed + rx * c.vl) * dt, mz = (fz * c.speed + rz * c.vl) * dt;
    const nSub = Math.max(1, Math.ceil(Math.hypot(mx, mz) / 0.25));
    let n = null;
    for (let i = 0; i < nSub; i++) {
      c.x += mx / nSub; c.z += mz / nSub;
      const ni = pushCar(c); if (ni) n = ni;
    }
    // resbalar a lo largo del muro, perdiendo la componente normal
    if (n) {
      const vx = fx * c.speed + rx * c.vl, vz = fz * c.speed + rz * c.vl, vn = vx * n.x + vz * n.z;
      if (vn < 0) {
        const nfx = Math.sin(c.heading), nfz = -Math.cos(c.heading);
        const wx = vx - n.x * vn * 1.25, wz = vz - n.z * vn * 1.25;   // pequeño rebote
        const tang = 0.82;                                          // rozamiento con el muro
        c.speed = (wx * nfx + wz * nfz) * tang; c.vl = (wx * -nfz + wz * nfx) * tang * 0.5;
        c.hit = Math.max(c.hit, -vn);
      }
    }
    c.hit = Math.max(0, c.hit - dt * 8);
    c.accLong = (c.speed - v0) / Math.max(dt, 1e-3);
    st.x = c.x; st.z = c.z; st.heading = c.heading;
    st.speed = Math.hypot(c.speed, c.vl); if (st.speed < 0.05) st.speed = 0;
    c.moved = Math.hypot(c.x - ox, c.z - oz);
  }

  return { state: st, update, person, car };
}
