import * as THREE from 'three';

function makePerson() {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9a47a, roughness: .8 });
  const shirt = new THREE.MeshStandardMaterial({ color: 0x2f6b4f, roughness: .9 });
  const jeans = new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: .9 });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(.46, .6, .26), shirt); torso.position.y = 1.15;
  const head = new THREE.Mesh(new THREE.SphereGeometry(.13, 16, 12), skin); head.position.y = 1.62;
  const hair = new THREE.Mesh(new THREE.SphereGeometry(.135, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2a1c12 })); hair.position.y = 1.64;
  const limb = (m, w, h) => { const p = new THREE.Group(); const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), m); b.position.y = -h / 2; p.add(b); return p; };
  const lL = limb(jeans, .17, .85), lR = limb(jeans, .17, .85), aL = limb(shirt, .12, .6), aR = limb(shirt, .12, .6);
  lL.position.set(-.12, .85, 0); lR.position.set(.12, .85, 0); aL.position.set(-.3, 1.42, 0); aR.position.set(.3, 1.42, 0);
  g.add(torso, head, hair, lL, lR, aL, aR);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  g.userData = { lL, lR, aL, aR };
  return g;
}

function makeCar(color = 0xb7261e) {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, roughness: .35, metalness: .5 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1a2530, roughness: .1, metalness: .8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: .9 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.75, .62, 4.1), paint); body.position.y = .62;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.55, .55, 2.1), glass); cab.position.set(0, 1.2, .15);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.5, .06, 1.9), paint); roof.position.set(0, 1.49, .15);
  g.add(body, cab, roof);
  const wg = new THREE.CylinderGeometry(.32, .32, .22, 18); wg.rotateZ(Math.PI / 2);
  const wheels = [];
  for (const [x, z] of [[-.86, -1.3], [.86, -1.3], [-.86, 1.3], [.86, 1.3]]) { const w = new THREE.Mesh(wg, dark); w.position.set(x, .32, z); g.add(w); wheels.push(w); }
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff3c0, emissive: 0xfff3c0, emissiveIntensity: .6 });
  for (const x of [-.6, .6]) { const l = new THREE.Mesh(new THREE.BoxGeometry(.32, .14, .05), lamp); l.position.set(x, .7, -2.06); g.add(l); }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.userData = { wheels };
  return g;
}

// Convención: heading 0 = norte (-z), positivo hacia el este (+x).
export function createPlayer(scene, camera, dom, terrain, collider, spawn) {
  const person = makePerson(); scene.add(person);
  const car = makeCar(); scene.add(car);
  const st = {
    mode: 'pie', x: spawn.x, z: spawn.z, heading: spawn.heading || 0, speed: 0,
    car: { x: spawn.x + 4, z: spawn.z + 2, heading: spawn.heading || 0, speed: 0, steer: 0 },
    camYaw: spawn.heading || 0, camPitch: 0.28, camDist: 6, walkT: 0,
  };
  const keys = new Set();
  addEventListener('keydown', e => {
    keys.add(e.code);
    if (e.code === 'KeyF') toggleCar();
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  dom.addEventListener('click', () => { if (document.pointerLockElement !== dom) dom.requestPointerLock?.(); });
  addEventListener('mousemove', e => {
    if (document.pointerLockElement !== dom) return;
    st.camYaw += e.movementX * 0.0026;
    st.camPitch = Math.min(1.35, Math.max(-0.15, st.camPitch + e.movementY * 0.0022));
  });
  addEventListener('wheel', e => { st.camDist = Math.min(40, Math.max(2.5, st.camDist * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: true });

  function toggleCar() {
    if (st.mode === 'pie') {
      if (Math.hypot(st.x - st.car.x, st.z - st.car.z) < 4.5) { st.mode = 'coche'; person.visible = false; st.camDist = Math.max(st.camDist, 8); }
    } else if (Math.abs(st.car.speed) < 3) {
      st.mode = 'pie'; person.visible = true; st.car.speed = 0;
      const h = st.car.heading; const p = { x: st.car.x - Math.cos(h) * 1.7, z: st.car.z - Math.sin(h) * 1.7 };
      collider.resolve(p, 0.4); st.x = p.x; st.z = p.z; st.heading = h;
    }
  }
  const ax = (a, b) => (keys.has(a) || keys.has(b) ? 1 : 0);

  function update(dt) {
    const fwd = ax('KeyW', 'ArrowUp') - ax('KeyS', 'ArrowDown'), side = ax('KeyD', 'ArrowRight') - ax('KeyA', 'ArrowLeft');
    if (st.mode === 'pie') {
      const run = keys.has('ShiftLeft') || keys.has('ShiftRight');
      const sp = (fwd || side) ? (run ? 6.5 : 2.4) : 0;
      if (sp) {
        const dir = st.camYaw + Math.atan2(side, fwd);
        let d = dir - st.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
        st.heading += d * Math.min(1, dt * 12);
        const p = { x: st.x + Math.sin(dir) * sp * dt, z: st.z - Math.cos(dir) * sp * dt };
        collider.resolve(p, 0.35); st.x = p.x; st.z = p.z; st.walkT += dt * sp * 2.2;
      }
      st.speed = sp;
      const sw = sp ? Math.sin(st.walkT) * (run ? 0.9 : 0.55) : 0, u = person.userData;
      u.lL.rotation.x = sw; u.lR.rotation.x = -sw; u.aL.rotation.x = -sw * .8; u.aR.rotation.x = sw * .8;
    } else {
      const c = st.car, brake = keys.has('Space');
      const acc = fwd > 0 ? 7 : fwd < 0 ? (c.speed > 0.5 ? -14 : -4) : 0;
      c.speed += acc * dt; c.speed -= c.speed * (brake ? 3.5 : 0.35) * dt;
      c.speed = Math.min(33, Math.max(-7, c.speed)); if (!fwd && Math.abs(c.speed) < 0.15) c.speed = 0;
      c.steer += (side * 0.55 / (1 + Math.abs(c.speed) * 0.06) - c.steer) * Math.min(1, dt * 6);
      c.heading += (c.speed / 2.6) * Math.tan(c.steer) * dt;
      const p = { x: c.x + Math.sin(c.heading) * c.speed * dt, z: c.z - Math.cos(c.heading) * c.speed * dt };
      // dos círculos (morro y zaga) para aproximar la carrocería
      let hit = false;
      for (const o of [1.25, -1.25]) {
        const q = { x: p.x + Math.sin(c.heading) * o, z: p.z - Math.cos(c.heading) * o };
        if (collider.resolve(q, 1.0)) { hit = true; p.x = q.x - Math.sin(c.heading) * o; p.z = q.z + Math.cos(c.heading) * o; }
      }
      if (hit) c.speed *= Math.pow(0.02, dt);
      c.x = p.x; c.z = p.z; st.x = c.x; st.z = c.z; st.heading = c.heading; st.speed = Math.abs(c.speed);
      // la cámara sigue suavemente al coche si no se mueve el ratón
      let d = c.heading - st.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(c.speed) > 1.5) st.camYaw += d * Math.min(1, dt * 2.2);
      for (const w of car.userData.wheels) w.rotation.x -= c.speed * dt / 0.32;
    }
    // colocar modelos sobre el terreno
    const c = st.car, cy = terrain.height(c.x, c.z);
    car.position.set(c.x, cy, c.z);
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    const pitch = Math.atan2(terrain.height(c.x + fx * 1.5, c.z + fz * 1.5) - terrain.height(c.x - fx * 1.5, c.z - fz * 1.5), 3);
    const roll = Math.atan2(terrain.height(c.x - fz * .9, c.z + fx * .9) - terrain.height(c.x + fz * .9, c.z - fx * .9), 1.8);
    car.rotation.set(pitch, -c.heading, -roll, 'YXZ');
    const y = terrain.height(st.x, st.z);
    person.position.set(st.x, y, st.z); person.rotation.y = -st.heading;

    // cámara en tercera persona con órbita
    const eye = st.mode === 'pie' ? 1.55 : 1.5;
    const cp = Math.cos(st.camPitch), sp2 = Math.sin(st.camPitch);
    let d = st.camDist;
    const tx = st.x, ty = y + eye, tz = st.z;
    let px, py, pz;
    for (let k = 0; k < 6; k++) {                       // no atravesar el terreno
      px = tx - Math.sin(st.camYaw) * cp * d; pz = tz + Math.cos(st.camYaw) * cp * d; py = ty + sp2 * d;
      if (py > terrain.height(px, pz) + 0.4) break; d *= 0.8;
    }
    camera.position.set(px, Math.max(py, terrain.height(px, pz) + 0.4), pz);
    camera.lookAt(tx, ty, tz);
  }
  return { state: st, update, person, car };
}
