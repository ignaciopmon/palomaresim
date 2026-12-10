import * as THREE from 'three';
import * as People from './people.js';

// Modelos procedurales low-poly: peatón articulado y utilitario genérico (sin marcas).
// Convención de los modelos: el frente mira a -z, el suelo está en y = 0.

// ------------------------------------------------------------------ peatón
// Persona orgánica con esqueleto y skinning por shader (ver people.js). Se mantiene la API:
// makePerson({ skin, shirt, pants, hair }) → Object3D, animatePerson(p, dt, velocidad m/s).
export function makePerson(opts = {}) { return People.makeFigure(opts); }

// Anima el peatón. speed en m/s (0 parado, ~2.4 andar, ~6.5 correr). Con p.userData.wave saluda.
export function animatePerson(p, dt, speed) { People.animateFigure(p, dt, speed); }

// ------------------------------------------------------------------ coche
export const CAR_COLORS = [0xb3261e, 0xe9ebec, 0x1f3f78, 0x8d9296, 0x1d1f22, 0x2f5d3a, 0xc9a15a];
export const CAR_DIMS = { length: 4.05, width: 1.76, wheelBase: 2.55, track: 1.5, wheelR: 0.31 };

function plateTexture(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56; const g = c.getContext('2d');
  g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 256, 56);
  g.fillStyle = '#1d3f9a'; g.fillRect(0, 0, 30, 56);
  g.fillStyle = '#ffd23a'; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; g.fillRect(15 + Math.cos(a) * 9 - 1, 18 + Math.sin(a) * 9 - 1, 2.4, 2.4); }
  g.fillStyle = '#fff'; g.font = 'bold 14px sans-serif'; g.textAlign = 'center'; g.fillText('E', 15, 48);
  g.strokeStyle = '#222'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 253, 53);
  g.fillStyle = '#151515'; g.font = 'bold 40px "DejaVu Sans Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 143, 30);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
let _plateCache = null;
function plateMat() {
  if (!_plateCache) _plateCache = new THREE.MeshStandardMaterial({ map: plateTexture('4271 KBN'), roughness: 0.5 });
  return _plateCache;
}

// perfil lateral (s = hacia delante, y = altura), extruido en el ancho
function profileGeo(pts, width, bevel = 0.05, steps = 1) {
  const sh = new THREE.Shape(); pts.forEach(([s, y], i) => (i ? sh.lineTo(s, y) : sh.moveTo(s, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: width - bevel * 2, steps, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(Math.PI / 2);                     // s -> -z (frente a -z)
  g.computeVertexNormals();
  return g;
}
function archPts(sc, r, y0, n = 7) {          // borde inferior con pasos de rueda (de detrás hacia delante)
  const out = [];
  for (const c of [...sc].sort((a, b) => a - b)) {
    out.push([c - r, y0]);
    for (let i = n - 1; i > 0; i--) { const a = i / n * Math.PI; out.push([c + Math.cos(a) * r, y0 + Math.sin(a) * r]); }
    out.push([c + r, y0]);
  }
  return out;
}

export function carMaterials(color = CAR_COLORS[0]) {
  return {
    paint: new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.12 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x1b252e, roughness: 0.08, metalness: 0.6 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.75 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.95 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.35, metalness: 0.7 }),
    head: new THREE.MeshStandardMaterial({ color: 0xf2f0e6, emissive: 0xfff4d0, emissiveIntensity: 0.35, roughness: 0.2 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x7a0a0a, emissive: 0xff1a10, emissiveIntensity: 0.15, roughness: 0.3 }),
    rev: new THREE.MeshStandardMaterial({ color: 0xdedede, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 }),
    plate: plateMat(),
  };
}

// Construye un utilitario de 5 puertas genérico. Devuelve un Group con userData
// { wheels:[{pivot,spin}], front:[pivot,pivot], mats } para animarlo.
export function makeCar(color = CAR_COLORS[0], opts = {}) {
  const M = opts.materials || carMaterials(color);
  const { width: W, wheelR: R } = CAR_DIMS;
  const g = new THREE.Group();
  const fz = 1.27, rz = -1.28;                 // ejes (s: delante +)
  const yb = 0.2;                              // bajos de la carrocería
  // carrocería inferior: paragolpes, capó, cintura, portón (de delante abajo, en sentido horario)
  const lower = [
    [2.0, 0.3], [2.04, 0.48], [2.01, 0.63], [1.88, 0.73], [1.5, 0.8], [1.1, 0.86], [0.76, 0.91],
    [-1.6, 0.98], [-1.9, 0.95], [-2.0, 0.82], [-2.02, 0.5], [-1.98, 0.3], [-1.85, yb],
    ...archPts([rz, fz], R + 0.06, yb),
    [1.9, yb],
  ];
  const ST = opts.damage ? 6 : 1, ST2 = opts.damage ? 4 : 1;   // más anillos a lo ancho: abolladuras localizadas
  const body = new THREE.Mesh(profileGeo(lower, W, 0.05, ST), M.paint); g.add(body);
  // caída lateral del habitáculo (tumblehome): se estrecha con la altura
  const taper = geo => {
    const P = geo.attributes.position;
    for (let i = 0; i < P.count; i++) { const y = P.getY(i), f = 1 - 0.12 * THREE.MathUtils.clamp((y - 0.93) / 0.62, 0, 1); P.setX(i, P.getX(i) * f); }
    geo.computeVertexNormals(); return geo;
  };
  // habitáculo (cristal): parabrisas inclinado, techo y portón trasero
  const cabin = [[0.8, 0.9], [-1.62, 0.97], [-1.9, 0.96], [-1.79, 1.37], [-1.52, 1.5], [-0.15, 1.535], [0.0, 1.5]];
  const cabinM = new THREE.Mesh(taper(profileGeo(cabin, W - 0.14, 0.03, ST2)), M.glass); g.add(cabinM);
  // techo
  const roofM = new THREE.Mesh(taper(profileGeo([[-1.8, 1.42], [-1.52, 1.54], [-0.14, 1.57], [-0.01, 1.53], [-0.15, 1.505], [-1.52, 1.475], [-1.77, 1.38]], W - 0.12, 0.03, ST2)), M.paint); g.add(roofM);
  // pilares A, B, C (pintura) en ambos lados
  const pillar = (s0, y0, s1, y1, th = 0.07) => {
    const len = Math.hypot(s1 - s0, y1 - y0);
    for (const sd of [-1, 1]) {
      const m = new THREE.Object3D();
      m.position.set(sd * ((W - 0.14) / 2 + 0.005), (y0 + y1) / 2, -(s0 + s1) / 2);
      m.rotation.x = -Math.atan2(s1 - s0, y1 - y0); m.updateMatrix();
      g.add(new THREE.Mesh(taper(new THREE.BoxGeometry(0.05, len, th).applyMatrix4(m.matrix)), M.paint));
    }
  };
  pillar(0.74, 0.92, -0.01, 1.52, 0.08);       // A
  pillar(-0.66, 0.95, -0.7, 1.54, 0.1);        // B
  pillar(-1.48, 0.97, -1.62, 1.5, 0.3);        // C
  // moldura de cintura
  for (const sd of [-1, 1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.025, 2.5), M.trim); m.position.set(sd * (W / 2 - 0.06), 0.935, 0.42); m.rotation.x = 0.03; g.add(m); }
  // paragolpes y bajos en negro
  // (cada paragolpes cuelga de un pivote en su extremo izquierdo: con un golpe fuerte se descuelga)
  const bump = s => {
    const pv = new THREE.Group(); pv.position.set(-(W - 0.02) / 2, 0.33, -s); g.add(pv);
    const m = new THREE.Mesh(new THREE.BoxGeometry(W - 0.02, 0.15, 0.1, 6, 1, 1), M.trim); m.position.set((W - 0.02) / 2, 0, 0); pv.add(m); return pv;
  };
  const bumpF = bump(2.05), bumpR = bump(-2.04);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(W + 0.01, 0.08, 1.7), M.trim); sill.position.set(0, 0.24, 0); g.add(sill);
  // rejilla
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 0.04), M.trim); grille.position.set(0, 0.58, -2.075); g.add(grille);
  // faros y pilotos
  const lights = { head: [], tail: [], rev: [], mirror: [] };
  for (const sd of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.1), M.head); h.position.set(sd * 0.6, 0.67, -2.02); h.rotation.x = 0.35; g.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.06), M.tail); t.position.set(sd * 0.7, 0.8, 2.04); g.add(t);
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.07), M.rev); r.position.set(sd * 0.5, 0.72, 2.04); g.add(r);
    // retrovisores
    const mir = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.07), M.paint); mir.position.set(sd * (W / 2 + 0.04), 0.99, -0.62); g.add(mir);
    lights.head.push(h); lights.tail.push(t); lights.rev.push(r); lights.mirror.push(mir);
    // manetas
    for (const s of [0.05, -0.95]) { const hd = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 0.14), M.trim); hd.position.set(sd * (W / 2 + 0.005), 0.86, -s); g.add(hd); }
  }
  // tercera luz de freno
  const s3 = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.04, 0.04), M.tail); s3.position.set(0, 1.44, 1.785); g.add(s3);
  // matrículas (520x110 mm)
  const pg = new THREE.PlaneGeometry(0.52, 0.11);
  const pf = new THREE.Mesh(pg, M.plate); pf.position.set(0, 0.36, -2.145); pf.rotation.y = Math.PI; g.add(pf);
  const pr = new THREE.Mesh(pg, M.plate); pr.position.set(0, 0.6, 2.085); g.add(pr);

  // ruedas: neumático + llanta + buje; pivote (dirección) -> giro
  const tireG = new THREE.CylinderGeometry(R, R, 0.2, 18, 1); tireG.rotateZ(Math.PI / 2);
  const rimG = new THREE.CylinderGeometry(R * 0.62, R * 0.62, 0.205, 10, 1); rimG.rotateZ(Math.PI / 2);
  const spokeG = new THREE.BoxGeometry(0.21, R * 1.1, 0.05);
  const wheels = [], front = [];
  for (const [sx, s] of [[-1, fz], [1, fz], [-1, rz], [1, rz]]) {
    const pivot = new THREE.Group(); pivot.position.set(sx * CAR_DIMS.track / 2, R, -s); g.add(pivot);
    const spin = new THREE.Group(); pivot.add(spin);
    spin.add(new THREE.Mesh(tireG, M.tire), new THREE.Mesh(rimG, M.rim));
    for (let k = 0; k < 3; k++) { const sp = new THREE.Mesh(spokeG, M.rim); sp.rotation.x = k * Math.PI / 3; spin.add(sp); }
    wheels.push({ pivot, spin });
    if (s > 0) front.push(pivot);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  // mallas deformables (abolladuras): se guardan sus posiciones originales para poder repararlas
  const deform = [body, roofM, cabinM, grille, sill, ...lights.mirror, ...lights.head, ...lights.tail, ...lights.rev, bumpF.children[0], bumpR.children[0]];
  g.userData = { wheels, front, mats: M, parts: { body, roof: roofM, cabin: cabinM, grille, bumpF, bumpR, lights }, deform };
  return g;
}

// ------------------------------------------------------------------ daños visibles del coche
// Textura de luna agrietada (telaraña desde un punto de impacto + grietas sueltas), transparente.
let _crackMat = null;
export function crackMat() {
  if (_crackMat) return _crackMat;
  if (typeof document === 'undefined') return (_crackMat = new THREE.MeshBasicMaterial({ visible: false }));
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  let s = 12345; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.strokeStyle = 'rgba(235,240,245,0.85)'; g.lineCap = 'round';
  const hub = (cx, cy, R, n) => {
    const rays = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + r() * 0.4; let x = cx, y = cy; const pts = [[x, y]];
      for (let k = 0; k < 7; k++) { const l = R / 7 * (0.6 + r() * 0.8), aa = a + (r() - 0.5) * 0.5; x += Math.cos(aa) * l; y += Math.sin(aa) * l; pts.push([x, y]); }
      rays.push(pts);
      g.lineWidth = 1.6 - i % 2 * 0.6; g.beginPath(); pts.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke();
    }
    for (let ring = 1; ring < 5; ring++) {          // anillos concéntricos entre radios
      g.lineWidth = 0.9; g.beginPath();
      rays.forEach((pts, i) => { const p = pts[Math.min(pts.length - 1, ring + (i % 2))]; if (!i) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
      g.closePath(); g.stroke();
    }
    g.fillStyle = 'rgba(240,244,248,0.55)'; g.beginPath(); g.arc(cx, cy, 6, 0, 7); g.fill();
  };
  hub(96, 110, 150, 13); hub(190, 60, 70, 8);
  for (let i = 0; i < 10; i++) { g.lineWidth = 0.8; g.beginPath(); let x = r() * 256, y = r() * 256; g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (r() - 0.5) * 60; y += (r() - 0.5) * 60; g.lineTo(x, y); } g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return (_crackMat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0.9 }));
}
// Piezas que solo existen con daños (no se crean en las plantillas fusionadas del tráfico ni de los aparcados):
// capó levantado (bisagra junto al parabrisas), puertas que no cierran (bisagra delantera) y lunas agrietadas.
export function ensureDamageParts(car) {
  const u = car.userData, P = u.parts; if (!P || P.hood) return P;
  const M = u.mats, W = CAR_DIMS.width;
  const hood = new THREE.Group(); hood.position.set(0, 0.905, -0.78); car.add(hood);
  { const hm = new THREE.Mesh(new THREE.BoxGeometry(W - 0.22, 0.025, 1.12, 4, 1, 4), M.paint); hm.position.set(0, 0, -0.56); hm.rotation.x = 0.1; hm.castShadow = true; hood.add(hm); }
  hood.visible = false;
  const doors = [];
  for (const sd of [-1, 1]) {
    const pv = new THREE.Group(); pv.position.set(sd * (W / 2 + 0.012), 0.24, -0.74); car.add(pv);
    const dm = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.66, 1.36), M.paint); dm.position.set(0, 0.33, 0.68); dm.castShadow = true; pv.add(dm);
    const hd = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 0.14), M.trim); hd.position.set(sd * 0.02, 0.62, 1.1); pv.add(hd);
    pv.visible = false; pv.userData.side = sd; doors.push(pv);
  }
  const crack = crackMat();
  const wsh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.0), crack); wsh.position.set(0, 1.2, -0.4); wsh.rotation.x = Math.atan2(-0.8, -0.6); wsh.translateZ(0.012); car.add(wsh); wsh.visible = false;
  const rwin = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.62), crack); rwin.position.set(0, 1.22, 1.72); rwin.rotation.x = Math.atan2(-0.56, 0.83); rwin.translateZ(0.012); car.add(rwin); rwin.visible = false;
  Object.assign(P, { hood, doors, wsh, rwin });
  u.deform.push(hood.children[0], ...doors.map(d => d.children[0]));
  return P;
}
let _brokenLight = null;
export function brokenLightMat() {
  return _brokenLight || (_brokenLight = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.9, metalness: 0.1 }));
}

// matriz de una malla relativa al coche (sube por los padres hasta el grupo raíz)
const _m4 = new THREE.Matrix4(), _mi = new THREE.Matrix4(), _v3 = new THREE.Vector3(), _d3 = new THREE.Vector3();
function relMatrix(mesh, root, out) {
  out.identity();
  for (let o = mesh; o && o !== root; o = o.parent) { o.updateMatrix(); out.premultiply(o.matrix); }
  return out;
}
// Abolladura en el sistema del coche (x derecha, y arriba, z atrás; frente a −z): los vértices a menos de
// radius de (px,py,pz) se desplazan en la dirección (dx,dy,dz) hasta depth (caída suave + algo de arrugado);
// cada vértice no se aleja más de maxDisp de su posición original.
export function dentCar(car, px, py, pz, dx, dy, dz, radius, depth, maxDisp = 0.55) {
  const list = car.userData.deform; if (!list) return 0;
  let moved = 0;
  for (const m of list) {
    const geo = m.geometry, P = geo.attributes.position;
    relMatrix(m, car, _m4); _mi.copy(_m4).invert();
    _v3.set(px, py, pz).applyMatrix4(_mi);
    _d3.set(dx, dy, dz).transformDirection(_mi);
    // descarte rápido por esfera envolvente
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const bs = geo.boundingSphere;
    if (bs.center.distanceTo(_v3) > bs.radius + radius) continue;
    if (!m.userData.orig) m.userData.orig = Float32Array.from(P.array);
    const O = m.userData.orig, A = P.array, r2 = radius * radius;
    let any = false;
    for (let i = 0; i < A.length; i += 3) {
      const ex = A[i] - _v3.x, ey = A[i + 1] - _v3.y, ez = A[i + 2] - _v3.z, d2 = ex * ex + ey * ey + ez * ez;
      if (d2 >= r2) continue;
      const t = 1 - Math.sqrt(d2) / radius, w = t * t * (3 - 2 * t);
      // arrugado: ruido determinista según la posición original
      const n = Math.sin(O[i] * 23.1 + O[i + 2] * 17.3) * Math.sin(O[i + 1] * 19.7 - O[i + 2] * 11.1);
      const k = depth * w * (0.82 + 0.36 * n);
      let nx = A[i] + _d3.x * k, ny = A[i + 1] + _d3.y * k, nz = A[i + 2] + _d3.z * k;
      const ox = nx - O[i], oy = ny - O[i + 1], oz = nz - O[i + 2], ol = Math.hypot(ox, oy, oz);
      if (ol > maxDisp) { const f = maxDisp / ol; nx = O[i] + ox * f; ny = O[i + 1] + oy * f; nz = O[i + 2] + oz * f; }
      A[i] = nx; A[i + 1] = ny; A[i + 2] = nz; any = true;
    }
    if (any) { P.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere(); moved++; }
  }
  return moved;
}
// Deshace todas las abolladuras y piezas sueltas (taller / reparación)
export function repairCarMesh(car) {
  const u = car.userData; if (!u.deform) return;
  for (const m of u.deform) {
    const O = m.userData.orig; if (!O) continue;
    m.geometry.attributes.position.array.set(O); m.geometry.attributes.position.needsUpdate = true;
    m.geometry.computeVertexNormals(); m.geometry.computeBoundingSphere(); m.userData.orig = null;
  }
  const P = u.parts, M = u.mats;
  P.bumpF.rotation.set(0, 0, 0); P.bumpR.rotation.set(0, 0, 0);
  if (P.hood) {
    P.hood.visible = false; P.hood.rotation.set(0, 0, 0);
    for (const d of P.doors) { d.visible = false; d.rotation.set(0, 0, 0); }
    P.wsh.visible = P.rwin.visible = false;
  }
  P.lights.head.forEach(m => { m.material = M.head; }); P.lights.tail.forEach(m => { m.material = M.tail; }); P.lights.rev.forEach(m => { m.material = M.rev; });
  P.cabin.material = M.glass;
  for (const w of u.wheels) { w.spin.scale.set(1, 1, 1); }
}

// Actualiza ruedas y luces. steer en rad (+ = a la derecha), spinDelta en rad.
export function animateCar(car, steer, spinDelta, braking, reversing) {
  const u = car.userData;
  for (const p of u.front) p.rotation.y = -steer;
  for (const w of u.wheels) w.spin.rotation.x += spinDelta;
  u.mats.tail.emissiveIntensity = braking ? 2.2 : 0.15;
  u.mats.rev.emissiveIntensity = reversing ? 1.5 : 0;
}

// ------------------------------------------------------------------ ambulancia (furgón de transporte sanitario)
// Amarilla con banda de cuadros verdes y amarillos, rotativos azules y «AMBULANCIA» invertida en el frontal.
function checkerTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 32; const g = c.getContext('2d');
  for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#1f8a3c' : '#f3d61c'; g.fillRect(i * 16, j * 16, 16, 16); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; return t;
}
function wordTexture(text, mirror) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d');
  g.fillStyle = '#f3d61c'; g.fillRect(0, 0, 512, 96);
  if (mirror) { g.translate(512, 0); g.scale(-1, 1); }
  g.fillStyle = '#1f6b34'; g.font = 'bold 64px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function makeAmbulance() {
  const g = new THREE.Group();
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf0d22a, roughness: 0.45, metalness: 0.1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1b252e, roughness: 0.08, metalness: 0.6 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.75 });
  const tire = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.95 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.35, metalness: 0.7 });
  const W = 2.04, L = 5.3, R = 0.36;
  // perfil lateral (delante → arriba → atrás → abajo)
  const prof = [[2.65, 0.38], [2.67, 0.95], [2.45, 1.12], [1.85, 1.2], [1.05, 2.02], [0.85, 2.04], [0.85, 2.56], [-2.65, 2.56], [-2.65, 0.38]];
  g.add(new THREE.Mesh(profileGeo(prof, W, 0.06), yellow));
  // parabrisas y ventanillas de la cabina
  const ws = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.2, 1.0), glass); ws.position.set(0, 1.62, -1.44); ws.rotation.x = -Math.atan2(0.82, 0.8) + Math.PI; ws.rotation.y = Math.PI; g.add(ws);
  for (const sd of [-1, 1]) {
    const sw = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.6), glass); sw.position.set(sd * (W / 2 + 0.006), 1.55, -1.2); sw.rotation.y = sd * Math.PI / 2; g.add(sw);
    // banda de cuadros
    const tex = checkerTexture(); tex.repeat.set(2.2, 1);
    const band = new THREE.Mesh(new THREE.PlaneGeometry(L - 0.2, 0.3), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }));
    band.position.set(sd * (W / 2 + 0.008), 0.98, 0); band.rotation.y = sd * Math.PI / 2; g.add(band);
    const word = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.42), new THREE.MeshStandardMaterial({ map: wordTexture('AMBULANCIA', sd > 0), roughness: 0.5 }));
    word.position.set(sd * (W / 2 + 0.009), 1.85, 0.8); word.rotation.y = sd * Math.PI / 2; g.add(word);
  }
  const front = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.22), new THREE.MeshStandardMaterial({ map: wordTexture('AMBULANCIA', true), roughness: 0.5 }));
  front.position.set(0, 1.05, -2.47); front.rotation.y = Math.PI; front.rotation.x = 0.3; g.add(front);
  const rearTex = checkerTexture(); rearTex.repeat.set(1, 1);
  const rear = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.2, 0.3), new THREE.MeshStandardMaterial({ map: rearTex, roughness: 0.5 })); rear.position.set(0, 1.0, 2.66); g.add(rear);
  // puertas traseras (se abren al cargar la camilla)
  const doors = [];
  for (const sd of [-1, 1]) {
    const pv = new THREE.Group(); pv.position.set(sd * (W / 2 - 0.02), 0.45, 2.67); g.add(pv);
    const d = new THREE.Mesh(new THREE.BoxGeometry(W / 2 - 0.04, 2.0, 0.04), yellow); d.position.set(-sd * (W / 4 - 0.02), 1.0, 0); pv.add(d);
    const wd = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.45), glass); wd.position.set(-sd * (W / 4 - 0.02), 1.5, 0.025); pv.add(wd);
    doors.push(pv);
  }
  // paragolpes, faros
  const bf = new THREE.Mesh(new THREE.BoxGeometry(W, 0.22, 0.12), trim); bf.position.set(0, 0.45, -2.7); g.add(bf);
  const head = new THREE.MeshStandardMaterial({ color: 0xf2f0e6, emissive: 0xfff4d0, emissiveIntensity: 0.4, roughness: 0.2 });
  for (const sd of [-1, 1]) { const h = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.06), head); h.position.set(sd * 0.72, 0.86, -2.66); g.add(h); }
  // rotativos azules (barra en la cabina y dos atrás)
  const lens = [];
  const bar = new THREE.Group(); bar.position.set(0, 2.62, -0.55); g.add(bar);
  for (const sd of [-1, 1]) {
    const m = new THREE.MeshBasicMaterial({ color: 0x0b1f55 }); lens.push(m);
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.24), m); l.position.set(sd * 0.36, 0, 0); bar.add(l);
    const m2 = new THREE.MeshBasicMaterial({ color: 0x0b1f55 }); lens.push(m2);
    const l2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.16), m2); l2.position.set(sd * 0.85, 2.62, 2.5); g.add(l2);
  }
  // ruedas
  const tireG = new THREE.CylinderGeometry(R, R, 0.26, 18, 1); tireG.rotateZ(Math.PI / 2);
  const rimG = new THREE.CylinderGeometry(R * 0.6, R * 0.6, 0.265, 10, 1); rimG.rotateZ(Math.PI / 2);
  const wheels = [];
  for (const [sx, s] of [[-1, 1.75], [1, 1.75], [-1, -1.75], [1, -1.75]]) {
    const pivot = new THREE.Group(); pivot.position.set(sx * (W / 2 - 0.16), R, -s); g.add(pivot);
    const spin = new THREE.Group(); pivot.add(spin); spin.add(new THREE.Mesh(tireG, tire), new THREE.Mesh(rimG, rim));
    wheels.push({ pivot, spin });
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = !o.material.map || o.material === yellow; o.receiveShadow = true; } });
  g.userData = { wheels, lens, doors, halfL: L / 2, halfW: W / 2, wheelR: R };
  return g;
}

// camilla con una persona tapada con una manta (vista desde fuera: respetuosa, sin detalles)
export function makeStretcher(skin = 0xd4986f) {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.4, metalness: 0.7 });
  const pad = new THREE.MeshStandardMaterial({ color: 0x2c3e66, roughness: 0.8 });
  const blanket = new THREE.MeshStandardMaterial({ color: 0xc8653a, roughness: 0.95 });
  const skinM = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.7 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.06, 1.95), metal); frame.position.y = 0.72; g.add(frame);
  const mat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 1.9), pad); mat.position.y = 0.79; g.add(mat);
  for (const sx of [-0.25, 0.25]) for (const sz of [-0.85, 0.85]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.62), metal); leg.position.set(sx, 0.4, sz); g.add(leg);
    const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 10).rotateZ(Math.PI / 2), pad); wh.position.set(sx, 0.07, sz); g.add(wh);
  }
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.2, 4, 10).rotateX(Math.PI / 2), blanket); body.position.set(0, 0.93, 0.12); body.scale.set(1, 0.7, 1); g.add(body);
  const headM = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), skinM); headM.position.set(0, 0.95, -0.72); g.add(headM);
  const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.06, 0.28), new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.9 })); pillow.position.set(0, 0.86, -0.75); g.add(pillow);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.userData = { body, head: headM };
  return g;
}
