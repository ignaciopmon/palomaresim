// Daños visibles y audibles: coches abollados, piezas sueltas, cristales y trozos en el suelo, humo del motor,
// y marcas de los choques en fachadas y tapias (capa aparte: no toca buildings.js ni tapias.js).
//
// · Coches (los sueltos de player.js y las patrullas; los del tráfico: trafico-danos.js): cada golpe que registra
//   danos-coche.js se convierte en una abolladura de la malla (models.js/dentCar) en su sitio y con su
//   profundidad; además, faros y pilotos que dejan de lucir, paragolpes descolgado (y que se cae si el golpe es
//   muy fuerte), capó levantado, parabrisas y luneta agrietados, puertas que no cierran (y se mueven con las
//   curvas), lunas laterales hechas añicos. Vapor del radiador y, con el motor muy tocado, humo oscuro.
// · Suelo: cristales, plásticos, trozos de pintura (pool de piezas instanciadas, persisten en la sesión).
// · Edificios: desconchón con grietas y ladrillo a la vista donde golpea el coche (normal del segmento del
//   colisionador), cascotes y polvo; en tapias, a alta velocidad, un boquete parcial con bloques por el suelo;
//   en muretes con reja, barrotes doblados. Persistentes (tope de marcas y de piezas).
// · Sonido: chapa, cristales y cascotes proporcionales a la energía (src/sonidos.js).
// API (ctx.danos): stats, marcas (lista de marcas en muros), on('marca', fn), reparar(coche).
import * as THREE from 'three';
import { dentCar, repairCarMesh, ensureDamageParts, brokenLightMat } from '../models.js';
import { sfx } from '../sonidos.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const MAX_PIEZAS = 420, MAX_CASCOTES = 360, MAX_MARCAS = 48;

export function init(ctx) {
  const { scene, camera, terrain, player, collider } = ctx;
  const ps = player.state;
  const stats = { ms: 0, msMax: 0, abolladuras: 0, marcas: 0, piezas: 0, cascotes: 0 };
  const listeners = {};
  const emitEv = (n, d) => { for (const fn of listeners[n] || []) { try { fn(d); } catch (e) { console.warn(e); } } };
  let now = 0, seed = 777;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const L = () => ({ x: camera.position.x, z: camera.position.z, rx: Math.cos(ps.camYaw), rz: Math.sin(ps.camYaw) });
  const play = (n, x, z, k) => sfx(n, { x, z, fuerza: k, listener: L(), muted: ctx.ambience?.audio?.muted });
  const parts = () => ctx.fisica?.particles;

  // ------------------------------------------------------------ piezas sueltas (cristales, plásticos, chapa)
  const geoP = new THREE.BoxGeometry(1, 1, 1);
  const matP = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.2 });
  const piezas = new THREE.InstancedMesh(geoP, matP, MAX_PIEZAS); piezas.name = 'danos-piezas';
  piezas.instanceMatrix.setUsage(THREE.DynamicDrawUsage); piezas.frustumCulled = false; piezas.castShadow = false; piezas.receiveShadow = true;
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0), col = new THREE.Color();
  for (let i = 0; i < MAX_PIEZAS; i++) { piezas.setMatrixAt(i, ZERO); piezas.setColorAt(i, col.setHex(0xffffff)); }
  scene.add(piezas);
  const P = [], m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  let pNext = 0, pDirty = false;
  // tipo: [color, tamaño (x,y,z)]
  const KIND = {
    cristal: [[0xcfe3ea, 0xe8f2f5, 0xb8cfd8], [0.05, 0.006, 0.04]],
    faro: [[0xf4f1e6, 0xffb43a, 0xb01a10], [0.06, 0.008, 0.05]],
    plastico: [[0x1a1b1d, 0x2a2b2e], [0.12, 0.02, 0.07]],
    pintura: [null, [0.07, 0.004, 0.05]],
    paragolpes: [[0x1a1b1d], [1.6, 0.14, 0.1]],
  };
  function spawnPiece(kind, x, y, z, vx, vy, vz, color) {
    const K = KIND[kind];
    const i = pNext; pNext = (pNext + 1) % MAX_PIEZAS;
    const s = K[1], c = color ?? K[0][Math.floor(rnd() * K[0].length)];
    const k = 0.6 + rnd() * 0.8;
    P[i] = { x, y, z, vx, vy, vz, rx: rnd() * 6, ry: rnd() * 6, rz: rnd() * 6, wx: (rnd() - 0.5) * 20, wz: (rnd() - 0.5) * 20, sx: s[0] * (kind === 'paragolpes' ? 1 : k), sy: s[1], sz: s[2] * (kind === 'paragolpes' ? 1 : k), rest: false, big: kind === 'paragolpes' };
    piezas.setColorAt(i, col.setHex(c)); piezas.instanceColor.needsUpdate = true;
    stats.piezas = Math.min(MAX_PIEZAS, stats.piezas + 1);
  }
  function stepPieces(dt) {
    for (let i = 0; i < P.length; i++) {
      const p = P[i]; if (!p || p.rest) continue;
      p.vy -= 9.81 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rx += p.wx * dt; p.rz += p.wz * dt;
      const g = terrain.height(p.x, p.z) + p.sy / 2 + 0.005;
      if (p.y < g) {
        p.y = g;
        if (p.vy < -1.5 && !p.big) { p.vy = -p.vy * 0.25; p.vx *= 0.5; p.vz *= 0.5; p.wx *= 0.4; p.wz *= 0.4; }
        else { p.vy = 0; p.vx *= 0.82; p.vz *= 0.82; p.wx *= 0.5; p.wz *= 0.5; if (Math.hypot(p.vx, p.vz) < 0.15) { p.rest = true; p.rx = (p.big ? 0 : Math.round(p.rx / Math.PI) * Math.PI); p.rz = (p.big ? 0.1 : Math.round(p.rz / Math.PI) * Math.PI); } }
      }
      e3.set(p.rx, p.ry, p.rz); q.setFromEuler(e3);
      m4.compose(v3.set(p.x, p.y, p.z), q, s3.set(p.sx, p.sy, p.sz)); piezas.setMatrixAt(i, m4); pDirty = true;
    }
    if (pDirty) { piezas.instanceMatrix.needsUpdate = true; pDirty = false; }
  }

  // ------------------------------------------------------------ coches: malla al día con el modelo de daños
  const SHATTER = new THREE.MeshStandardMaterial({ color: 0x9fb0b8, roughness: 0.55, metalness: 0.2, transparent: true, opacity: 0.75 });
  // punto del sistema del coche (lo, la, y) → mundo
  function carWorld(c, lo, la, y, out) {
    const h = c.heading ?? c.h, fx = Math.sin(h), fz = -Math.cos(h);
    out.x = c.x + fx * lo - fz * la; out.z = c.z + fz * lo + fx * la; out.y = (c.y ?? terrain.height(c.x, c.z)) + y; return out;
  }
  const _w = { x: 0, y: 0, z: 0 };
  function syncMesh(mesh, D, c, color, effects = true) {
    const u = mesh.userData; if (!u.parts) return;
    if (u.danoVer === D.ver) return;
    // reparado: deshacer todo
    if (!D.golpes && !D.hist.length) { repairCarMesh(mesh); restoreParts(mesh); u.danoVer = D.ver; u.histN = 0; return; }
    // abolladuras nuevas (o todas, si esta malla no las ha visto: coche robado/ascendido)
    const list = u.histN == null ? D.hist : D.pend;
    for (const d of list) {
      // dirección del empuje en el sistema del modelo: x = derecha, z = atrás
      dentCar(mesh, d.la, d.y, -d.lo, d.nla, d.ny || -0.12, -d.nlo, d.r, d.d);
      // la chapa de alrededor se hunde menos y más ancha
      dentCar(mesh, d.la, d.y + 0.25, -d.lo, d.nla, -0.3, -d.nlo, d.r * 1.6, d.d * 0.35);
      stats.abolladuras++;
    }
    D.pend.length = 0; u.histN = D.hist.length;
    const Pp = ensureDamageParts(mesh), M = u.mats;
    Pp.lights.head.forEach((m, i) => { m.material = D.faros[i] ? M.head : brokenLightMat(); });
    Pp.lights.tail.forEach((m, i) => { m.material = D.pilotos[i] ? M.tail : brokenLightMat(); });
    // paragolpes: colgando del lado bueno; si el golpe ha sido muy fuerte, al suelo
    for (const [k, b] of [[0, Pp.bumpF], [1, Pp.bumpR]]) {
      const v = D.paragolpes[k];
      b.rotation.set(0.05 * v, (k ? -1 : 1) * 0.12 * v, -0.42 * Math.min(v, 0.95));
      if (v >= 1 && b.visible) {
        b.visible = false;
        if (effects) { const hl = D.dims?.HL ?? 2.03, lo = k ? -hl : hl; carWorld(c, lo, 0, 0.33, _w); spawnPiece('paragolpes', _w.x, _w.y, _w.z, (rnd() - 0.5), 0.5, (rnd() - 0.5)); }
      }
      if (v < 1) b.visible = true;
    }
    Pp.hood.visible = D.capo > 0.05; Pp.hood.rotation.x = 0.06 + 0.3 * D.capo;
    Pp.doors.forEach((d, i) => { d.visible = !!D.puertas[i]; });
    Pp.wsh.visible = !!D.parabrisas; Pp.rwin.visible = !!D.luneta;
    Pp.cabin.material = (D.lunasLat[0] + D.lunasLat[1] >= 2 || (D.lunasLat[0] + D.lunasLat[1] && D.parabrisas && D.luneta)) ? SHATTER : M.glass;
    // la luz del faro del jugador (ambience.js la cuelga del coche): sin faros, sin haz
    mesh.traverse(o => { if (o.isSpotLight) o.visible = D.faros[0] + D.faros[1] > 0; });
    u.danoVer = D.ver;
    void color;
  }
  function restoreParts(mesh) {
    const Pp = mesh.userData.parts; if (!Pp) return;
    Pp.bumpF.visible = Pp.bumpR.visible = true;
    mesh.traverse(o => { if (o.isSpotLight) o.visible = true; });
  }
  // efectos nuevos: trozos, sonido
  function fxOf(c, D, color) {
    while (D.fx.length) {
      const f = D.fx.shift();
      const y = f.tipo === 'luna' ? 1.2 : f.tipo === 'faro' ? 0.7 : 0.5;
      carWorld(c, f.lo, f.la, y, _w);
      const h = c.heading ?? c.h, fx = Math.sin(h), fz = -Math.cos(h);
      const vx = (c.vx ?? fx * (c.speed || 0)) * 0.6, vz = (c.vz ?? fz * (c.speed || 0)) * 0.6;
      const n = f.tipo === 'luna' ? 34 : f.tipo === 'faro' ? 12 : f.tipo === 'pieza' ? 8 : 4;
      for (let i = 0; i < n; i++) {
        const kind = f.tipo === 'luna' ? 'cristal' : f.tipo === 'faro' ? 'faro' : i % 2 ? 'plastico' : 'pintura';
        spawnPiece(kind, _w.x + (rnd() - 0.5) * 0.5, _w.y + rnd() * 0.2, _w.z + (rnd() - 0.5) * 0.5, vx + (rnd() - 0.5) * 3, 0.5 + rnd() * 2, vz + (rnd() - 0.5) * 3, kind === 'pintura' ? color : undefined);
      }
      if (f.tipo === 'luna' || f.tipo === 'faro') play('cristal', _w.x, _w.z, f.tipo === 'luna' ? 1 : 0.5);
      else if (f.tipo === 'pieza') play('plastico', _w.x, _w.z, 0.8);
      else if (f.tipo === 'motor') parts()?.emit('motor', 20, _w.x, _w.y + 0.6, _w.z, 0, 1.2, 0, 0.5, [0.12, 0.12, 0.12]);
      else if (f.tipo === 'humo') parts()?.emit('humo', 10, _w.x, _w.y + 0.6, _w.z, 0, 1, 0, 0.4);
    }
  }
  // humo y vapor del motor (cualquier coche con el radiador o el motor tocados)
  const smokeAcc = new WeakMap();
  function smoke(c, D, dt, front) {
    if (D.motor > 0.65) return;
    const dist = Math.hypot(c.x - camera.position.x, c.z - camera.position.z); if (dist > 90) return;
    const rate = clamp((0.65 - D.motor) * 22, 1, 14);
    let a = (smokeAcc.get(c) || 0) + rate * dt;
    const h = c.heading ?? c.h, fx = Math.sin(h), fz = -Math.cos(h);
    while (a >= 1) {
      a -= 1;
      const x = c.x + fx * front, z = c.z + fz * front, y = (c.y ?? terrain.height(c.x, c.z)) + 0.95;
      const sp = c.speed ?? c.v ?? 0;
      if (D.motor < 0.3) parts()?.emit('motor', 1, x, y, z, fx * sp * 0.5, 0.7, fz * sp * 0.5, 0.35, D.motor < 0.1 ? [0.1, 0.1, 0.1] : [0.26, 0.26, 0.27]);
      else parts()?.emit('humo', 1, x, y, z, fx * sp * 0.5, 0.9, fz * sp * 0.5, 0.3);
    }
    smokeAcc.set(c, a);
  }
  // puertas descolgadas: se balancean con las curvas y los frenazos
  function doorSwing(c, mesh, D) {
    const Pp = mesh.userData.parts; if (!Pp?.doors) return;
    Pp.doors.forEach((d, i) => {
      if (!D.puertas[i]) return;
      const sd = i ? 1 : -1, acc = (c.accLat || 0) * -sd * 0.04 + (c.accLong || 0) * -0.03;
      d.userData.a = clamp((d.userData.a ?? 0.25) + (0.22 + acc - (d.userData.a ?? 0.25)) * 0.2 + Math.sin(now * 5 + i) * 0.004, 0.06, 0.9);
      d.rotation.y = sd * d.userData.a;
    });
  }

  // ------------------------------------------------------------ marcas en muros y tapias
  function canvasTex(draw, w = 256, h = 256) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  }
  function blob(g, cx, cy, R, n, rr) { g.beginPath(); for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2, r = R * (0.65 + rr() * 0.5); const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * 0.8; if (!i) g.moveTo(x, y); else g.lineTo(x, y); } g.closePath(); }
  function cracks(g, cx, cy, R, n, rr, w = 1.6) {
    g.strokeStyle = 'rgba(40,32,26,0.85)'; g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      let x = cx, y = cy, a = rr() * Math.PI * 2; g.lineWidth = w; g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 8; k++) { a += (rr() - 0.5) * 0.9; const l = R / 8 * (0.5 + rr()); x += Math.cos(a) * l; y += Math.sin(a) * l; g.lineTo(x, y); }
      g.stroke();
    }
  }
  function bricks(g, x0, y0, w, h) {
    for (let r = 0; r * 14 < h + 14; r++) for (let c = -1; c * 30 < w + 30; c++) {
      const x = x0 + c * 30 + (r % 2) * 15, y = y0 + r * 14;
      g.fillStyle = ['#9a4e32', '#a85a3a', '#8c4630', '#b0644a'][(r * 7 + c * 3) & 3]; g.fillRect(x, y, 28, 12);
    }
  }
  const VARS = [];
  if (typeof document !== 'undefined') {
    for (let v = 0; v < 3; v++) {
      let s = 1000 + v * 77; const rr = () => (s = (s * 16807) % 2147483647) / 2147483647;
      VARS.push(canvasTex((g, w, h) => {
        // desconchón: el enlucido salta y deja ver el ladrillo; grietas alrededor; tizne de goma y polvo
        g.clearRect(0, 0, w, h);
        g.fillStyle = 'rgba(70,60,52,0.18)'; blob(g, w / 2, h / 2, w * 0.46, 22, rr); g.fill();
        g.save(); blob(g, w / 2, h / 2 + 6, w * 0.27 + v * 8, 16, rr); g.clip(); bricks(g, 0, 0, w, h); g.fillStyle = 'rgba(30,20,14,0.25)'; g.fillRect(0, 0, w, h); g.restore();
        g.strokeStyle = 'rgba(235,230,220,0.6)'; g.lineWidth = 3; blob(g, w / 2, h / 2 + 6, w * 0.28 + v * 8, 16, rr); g.stroke();
        cracks(g, w / 2, h / 2, w * 0.5, 7 + v * 2, rr);
        g.fillStyle = 'rgba(20,20,22,0.35)'; g.fillRect(w * 0.2, h * 0.78, w * 0.6, 6);
      }));
    }
    // boquete en tapia de bloques: hueco oscuro de borde dentado con bloques rotos alrededor
    for (let v = 0; v < 2; v++) {
      let s = 3000 + v * 91; const rr = () => (s = (s * 16807) % 2147483647) / 2147483647;
      VARS.push(canvasTex((g, w, h) => {
        g.clearRect(0, 0, w, h);
        g.fillStyle = 'rgba(80,76,70,0.25)'; blob(g, w / 2, h * 0.58, w * 0.48, 24, rr); g.fill();
        // bloques de hormigón grises alrededor
        g.save(); blob(g, w / 2, h * 0.6, w * 0.4, 20, rr); g.clip();
        for (let r = 0; r < 14; r++) for (let c = -1; c < 8; c++) { g.fillStyle = ['#8e8b85', '#9a9790', '#85827c'][(r + c) % 3]; g.fillRect(c * 40 + (r % 2) * 20, r * 20, 38, 18); }
        g.restore();
        // el hueco
        g.fillStyle = 'rgba(14,12,11,0.94)'; g.beginPath();
        const n = 18; for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2, r = w * (0.2 + rr() * 0.11); const x = w / 2 + Math.cos(a) * r * 1.2, y = h * 0.62 + Math.sin(a) * r * 0.8; if (!i) g.moveTo(x, y); else g.lineTo(x, y); }
        g.closePath(); g.fill();
        cracks(g, w / 2, h * 0.6, w * 0.5, 9, rr, 2);
      }));
    }
  }
  const marcaMeshes = VARS.map((t, i) => {
    const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, roughness: 0.95 }), MAX_MARCAS);
    m.name = 'danos-marcas-' + i; m.frustumCulled = false; m.renderOrder = 1; m.count = 0; m.receiveShadow = true; scene.add(m); return m;
  });
  // barrotes doblados (muretes con reja)
  const barMat = new THREE.MeshStandardMaterial({ color: 0x1e1f21, roughness: 0.6, metalness: 0.5 });
  const bars = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 6).translate(0, 0.5, 0), barMat, 240);
  bars.name = 'danos-barrotes'; bars.frustumCulled = false; bars.count = 0; scene.add(bars);
  // cascotes (ladrillos, bloques, trozos de enlucido)
  const casc = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), MAX_CASCOTES);
  casc.name = 'danos-cascotes'; casc.frustumCulled = false; casc.castShadow = true; casc.receiveShadow = true;
  for (let i = 0; i < MAX_CASCOTES; i++) { casc.setMatrixAt(i, ZERO); casc.setColorAt(i, col.setHex(0xffffff)); }
  scene.add(casc);
  const C = []; let cNext = 0, cDirty = false;
  function spawnRubble(x, y, z, vx, vy, vz, size, color) {
    const i = cNext; cNext = (cNext + 1) % MAX_CASCOTES;
    C[i] = { x, y, z, vx, vy, vz, rx: rnd() * 3, ry: rnd() * 3, rz: rnd() * 3, wx: (rnd() - 0.5) * 8, wz: (rnd() - 0.5) * 8, sx: size[0], sy: size[1], sz: size[2], rest: false };
    casc.setColorAt(i, col.setHex(color)); casc.instanceColor.needsUpdate = true;
    stats.cascotes = Math.min(MAX_CASCOTES, stats.cascotes + 1);
  }
  function stepRubble(dt) {
    for (let i = 0; i < C.length; i++) {
      const p = C[i]; if (!p || p.rest) continue;
      p.vy -= 9.81 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rx += p.wx * dt; p.rz += p.wz * dt;
      const g = terrain.height(p.x, p.z) + p.sy / 2;
      if (p.y < g) { p.y = g; if (p.vy < -2) { p.vy *= -0.2; p.vx *= 0.5; p.vz *= 0.5; } else { p.vy = 0; p.vx *= 0.7; p.vz *= 0.7; p.wx *= 0.4; p.wz *= 0.4; if (Math.hypot(p.vx, p.vz) < 0.1) { p.rest = true; p.rx = Math.round(p.rx / (Math.PI / 2)) * Math.PI / 2 + (rnd() - 0.5) * 0.3; p.rz = Math.round(p.rz / (Math.PI / 2)) * Math.PI / 2 + (rnd() - 0.5) * 0.3; } } }
      e3.set(p.rx, p.ry, p.rz); q.setFromEuler(e3); m4.compose(v3.set(p.x, p.y, p.z), q, s3.set(p.sx, p.sy, p.sz)); casc.setMatrixAt(i, m4); cDirty = true;
    }
    if (cDirty) { casc.instanceMatrix.needsUpdate = true; cDirty = false; }
  }
  const marcas = [];
  const _n = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _x = new THREE.Vector3(), _mat = new THREE.Matrix4();
  function addMarca(x, z, nx, nz, E, seg, car) {
    // no repetir marca encima de otra reciente (golpes que se repiten en el mismo sitio la agrandan)
    const s = collider.segs[seg]; if (!s) return;
    const tapia = s.h != null, low = tapia && s.h < 1.25;
    for (const m of marcas) if (Math.hypot(m.x - x, m.z - z) < 0.7 && now - m.t < 1.5) { return; }
    const sev = clamp(E / 150000, 0, 1.4);
    const gy = terrain.height(x, z);
    const breach = tapia && !low && E > 90000;
    const variant = breach ? 3 + (marcas.length % 2) : marcas.length % 3;
    const size = breach ? 1.5 + sev * 0.9 : 0.7 + sev * 1.3;
    const yc = gy + (low ? Math.min(0.55, s.h * 0.55) : breach ? 0.75 : 0.45 + sev * 0.25);
    const mesh = marcaMeshes[variant]; if (!mesh) return;
    // orientación: la normal del muro (hacia el lado del coche)
    _n.set(nx, 0, nz).normalize(); _x.crossVectors(_up, _n).normalize();
    _mat.makeBasis(_x, _up, _n); q.setFromRotationMatrix(_mat);
    const sy = low ? Math.min(size * 0.8, s.h * 1.05) : size * 0.85;
    m4.compose(v3.set(x + nx * 0.04, yc, z + nz * 0.04), q, s3.set(size, sy, 1));
    const k = mesh.count < MAX_MARCAS ? mesh.count++ : (mesh.userData.next = ((mesh.userData.next || 0) + 1) % MAX_MARCAS);
    mesh.setMatrixAt(k, m4); mesh.instanceMatrix.needsUpdate = true;
    const mk = { x, z, nx, nz, E, t: now, tipo: breach ? 'boquete' : low ? 'murete' : tapia ? 'tapia' : 'fachada', seg };
    marcas.push(mk); if (marcas.length > 200) marcas.shift();
    stats.marcas++;
    // cascotes y polvo
    const n = Math.round(clamp(E / 6000, 3, breach ? 60 : 26));
    const brick = tapia ? [0x8e8b85, 0x9a9790, 0x7d7a74] : [0x9a4e32, 0xa85a3a, 0xd9d2c4, 0xe6e0d4];
    const cvx = car ? (car.vx ?? 0) : 0, cvz = car ? (car.vz ?? 0) : 0;
    for (let i = 0; i < n; i++) {
      const big = breach && i % 3 === 0;
      const sz = big ? [0.38, 0.19, 0.19] : tapia ? [0.12 + rnd() * 0.12, 0.07 + rnd() * 0.06, 0.1 + rnd() * 0.08] : [0.1 + rnd() * 0.12, 0.05 + rnd() * 0.04, 0.06 + rnd() * 0.06];
      const along = (rnd() - 0.5) * size, up = (rnd() - 0.3) * sy * 0.6;
      // la mayoría caen del lado del coche; en un boquete, también por el otro
      const side = breach && i % 2 ? -1 : 1;
      spawnRubble(x + _x.x * along + nx * 0.15 * side, yc + up, z + _x.z * along + nz * 0.15 * side, nx * side * (0.8 + rnd() * 2) + cvx * 0.1, 0.5 + rnd() * 1.5, nz * side * (0.8 + rnd() * 2) + cvz * 0.1, sz, brick[i % brick.length]);
    }
    parts()?.emit('polvo', Math.round(clamp(E / 8000, 4, 40)), x + nx * 0.3, yc, z + nz * 0.3, nx * 1.2, 0.6, nz * 1.2, 0.9 * size);
    if (low && E > 15000) bendBars(x, z, nx, nz, s, sev, gy);
    play('cascotes', x, z, clamp(0.3 + sev, 0.3, 1.3));
    emitEv('marca', mk);
  }
  function bendBars(x, z, nx, nz, s, sev, gy) {
    const base = gy + s.h, top = Math.max(0.5, 1.8 - s.h);
    for (let i = 0; i < 7 && bars.count < 240; i++) {
      const along = (i - 3) * 0.12;
      const bx = x + -nz * along, bz = z + nx * along;
      const bend = (0.5 + sev * 0.8) * (1 - Math.abs(i - 3) / 4);
      // barrote torcido hacia dentro de la parcela (lejos del coche)
      _n.set(-nx * Math.sin(bend), Math.cos(bend), -nz * Math.sin(bend)).normalize();
      q.setFromUnitVectors(_up, _n);
      m4.compose(v3.set(bx, base, bz), q, s3.set(1, top, 1));
      bars.setMatrixAt(bars.count++, m4);
    }
    bars.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------ eventos del jugador (impactos)
  function handleEvents() {
    for (const e of player.events || []) {
      if (e.type !== 'impacto' || e._danos) continue;
      e._danos = true;
      const E = e.E || 0;
      // chapa: sonido proporcional
      if (E > 3000) play('chapa', e.x, e.z, clamp(Math.sqrt(E / 60000), 0.25, 1.4));
      if (e.kind === 'muro' && e.seg >= 0 && E > 7000) {
        const c = e.car, h = c?.heading ?? 0;
        addMarca(e.x, e.z, e.nx, e.nz, E, e.seg, c ? { vx: Math.sin(h) * c.speed, vz: -Math.cos(h) * c.speed } : null);
      }
    }
  }

  // ------------------------------------------------------------ bucle
  let msAcc = 0, msN = 0;
  function update(dt) {
    const t0 = performance.now();
    dt = Math.min(dt, 0.05); now += dt;
    handleEvents();
    for (const c of player.cars || []) {
      if (!c.dano) continue;
      syncMesh(c.mesh, c.dano, c, c.color);
      if (c.dano.fx.length) fxOf(c, c.dano, c.color);
      smoke(c, c.dano, dt, (c.K?.HL ?? 2.03) - 0.48);
      doorSwing(c, c.mesh, c.dano);
    }
    for (const v of ctx.policia?.patrullas || []) {
      if (!v.dano || !v.mesh) continue;
      syncMesh(v.mesh, v.dano, v, 0xf1f3f5);
      if (v.dano.fx.length) fxOf(v, v.dano, 0xf1f3f5);
      if (v.active) smoke(v, v.dano, dt, 1.55);
    }
    stepPieces(dt); stepRubble(dt);
    const ms = performance.now() - t0; msAcc += ms; msN++;
    if (msN >= 60) { stats.ms = msAcc / msN; msAcc = 0; msN = 0; }
    stats.msMax = Math.max(stats.msMax * 0.995, ms);
  }
  return {
    update, stats, marcas,
    on(name, fn) { (listeners[name] ||= []).push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn); }; },
    // para trafico-danos.js: los mismos efectos con los vehículos del tráfico
    syncMesh, fxOf, smoke, spawnPiece, addMarca,
  };
}
