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
function profileGeo(pts, width, bevel = 0.05) {
  const sh = new THREE.Shape(); pts.forEach(([s, y], i) => (i ? sh.lineTo(s, y) : sh.moveTo(s, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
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
  const body = new THREE.Mesh(profileGeo(lower, W), M.paint); g.add(body);
  // caída lateral del habitáculo (tumblehome): se estrecha con la altura
  const taper = geo => {
    const P = geo.attributes.position;
    for (let i = 0; i < P.count; i++) { const y = P.getY(i), f = 1 - 0.12 * THREE.MathUtils.clamp((y - 0.93) / 0.62, 0, 1); P.setX(i, P.getX(i) * f); }
    geo.computeVertexNormals(); return geo;
  };
  // habitáculo (cristal): parabrisas inclinado, techo y portón trasero
  const cabin = [[0.8, 0.9], [-1.62, 0.97], [-1.9, 0.96], [-1.79, 1.37], [-1.52, 1.5], [-0.15, 1.535], [0.0, 1.5]];
  g.add(new THREE.Mesh(taper(profileGeo(cabin, W - 0.14, 0.03)), M.glass));
  // techo
  g.add(new THREE.Mesh(taper(profileGeo([[-1.8, 1.42], [-1.52, 1.54], [-0.14, 1.57], [-0.01, 1.53], [-0.15, 1.505], [-1.52, 1.475], [-1.77, 1.38]], W - 0.12, 0.03)), M.paint));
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
  const bump = s => { const m = new THREE.Mesh(new THREE.BoxGeometry(W - 0.02, 0.15, 0.1), M.trim); m.position.set(0, 0.33, -s); g.add(m); };
  bump(2.05); bump(-2.04);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(W + 0.01, 0.08, 1.7), M.trim); sill.position.set(0, 0.24, 0); g.add(sill);
  // rejilla
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 0.04), M.trim); grille.position.set(0, 0.58, -2.075); g.add(grille);
  // faros y pilotos
  for (const sd of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.1), M.head); h.position.set(sd * 0.6, 0.67, -2.02); h.rotation.x = 0.35; g.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.06), M.tail); t.position.set(sd * 0.7, 0.8, 2.04); g.add(t);
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.07), M.rev); r.position.set(sd * 0.5, 0.72, 2.04); g.add(r);
    // retrovisores
    const mir = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.07), M.paint); mir.position.set(sd * (W / 2 + 0.04), 0.99, -0.62); g.add(mir);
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
  g.userData = { wheels, front, mats: M };
  return g;
}

// Actualiza ruedas y luces. steer en rad (+ = a la derecha), spinDelta en rad.
export function animateCar(car, steer, spinDelta, braking, reversing) {
  const u = car.userData;
  for (const p of u.front) p.rotation.y = -steer;
  for (const w of u.wheels) w.spin.rotation.x += spinDelta;
  u.mats.tail.emissiveIntensity = braking ? 2.2 : 0.15;
  u.mats.rev.emissiveIntensity = reversing ? 1.5 : 0;
}
