// Relieve real sobre las fachadas: balcones con losa y baranda de forja, rejas voladas, alféizares,
// escalones, cornisas, aleros de teja y albardillas de pretil. Se coloca exactamente donde la textura
// de src/facades.js dibuja cada hueco (misma disposición por módulos de 3.6 m × planta).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { facadeStyle, MODULE_W, FLOOR_H, FACADE_COLS } from '../facades.js';

const CELL = 100, NEAR = 170;

function box(w, h, d, x, y, z) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }
function ironTexture() {            // barrotes de forja con pletinas, sobre fondo transparente
  const W = 256, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  g.clearRect(0, 0, W, H); g.fillStyle = '#16171a';
  const n = 8; for (let i = 0; i < n; i++) g.fillRect((i + 0.5) * W / n - 5, 0, 10, H);
  g.fillRect(0, 0, W, 14); g.fillRect(0, H - 14, W, 14); g.fillRect(0, H * 0.14, W, 9);
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// panel vertical de barrotes: plano en XY (o ZY) con UV repetida cada 0.85 m
function panel(w, h, x, y, z, rotY = 0) {
  const g = new THREE.PlaneGeometry(w, h); const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * w / 0.85);
  g.rotateY(rotY); g.translate(x, y + h / 2, z); return g;
}

export function init(ctx) {
  const faces = ctx.blds?.faces; if (!faces?.length || ctx.query.get('relieve') === '0') return null;
  const iron = new THREE.MeshStandardMaterial({ map: ironTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.5, color: 0xffffff });
  const stone = new THREE.MeshStandardMaterial({ roughness: 0.9, color: 0xffffff });
  const trimMat = new THREE.MeshStandardMaterial({ roughness: 0.92, vertexColors: true });

  // geometrías en espacio local del módulo: origen = centro del módulo a cota de suelo de la planta, x a lo largo del muro, z hacia fuera
  const BW = 1.92, BD = 0.42;
  const gBalcony = mergeGeometries([panel(BW, 0.95, 0, 0.42, BD), panel(BD, 0.95, -BW / 2, 0.42, BD / 2, Math.PI / 2), panel(BD, 0.95, BW / 2, 0.42, BD / 2, Math.PI / 2)]);
  const rejaGeo = (w, h, y, d = 0.13) => mergeGeometries([panel(w, h, 0, y, d), panel(d, h, -w / 2, y, d / 2, Math.PI / 2), panel(d, h, w / 2, y, d / 2, Math.PI / 2)]);
  const gReja = rejaGeo(1.3, 1.67, 0.98), gRejaPub = rejaGeo(1.35, 1.87, 1.02);
  const gUnit = new THREE.BoxGeometry(1, 1, 1);

  const cells = new Map();
  const cellOf = (x, z) => { const k = Math.floor(x / CELL) * 4099 + Math.floor(z / CELL); let c = cells.get(k); if (!c) cells.set(k, c = { cx: (Math.floor(x / CELL) + .5) * CELL, cz: (Math.floor(z / CELL) + .5) * CELL, balc: [], reja: [], rejaP: [], boxes: [], trim: { pos: [], col: [], idx: [] } }); return c; };
  const col = new THREE.Color(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  const hash = (a, b) => { let h = (Math.imul(a | 0, 73856093) ^ Math.imul(b | 0, 19349663)) >>> 0; h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0; return (h & 0xffff) / 0xffff; };

  function quad(T, p0, p1, p2, p3, c) { const o = T.pos.length / 3; for (const p of [p0, p1, p2, p3]) { T.pos.push(p[0], p[1], p[2]); T.col.push(c.r, c.g, c.b); } T.idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }

  for (const f of faces) {
    const S = facadeStyle(f.b); const dx = (f.c[0] - f.a[0]) / f.len, dz = (f.c[1] - f.a[1]) / f.len;
    const mx = (f.a[0] + f.c[0]) / 2, mz = (f.a[1] + f.c[1]) / 2, cell = cellOf(mx, mz), yaw = Math.atan2(f.nx, f.nz);
    q.setFromAxisAngle(up, yaw);
    const ys = 1 / f.vS;                                    // las plantas se estiran a la altura real
    const P = (t, out, y) => [f.a[0] + dx * t + f.nx * out, y, f.a[1] + dz * t + f.nz * out];
    // --- coronación: cornisa, y alero de teja o albardilla de pretil
    const wallC = col.set(S.wall).clone().multiplyScalar(0.97), trimC = col.set(S.trim && S.kind !== 'ind' ? S.trim : S.wall).clone();
    const T = cell.trim, y1 = f.top, e0 = -0.02, e1 = f.len + 0.02;
    if (f.len > 1.5) {
      quad(T, P(e0, 0.09, y1 - 0.16), P(e1, 0.09, y1 - 0.16), P(e1, 0.09, y1), P(e0, 0.09, y1), trimC);                 // frente de cornisa
      quad(T, P(e0, 0, y1 - 0.16), P(e1, 0, y1 - 0.16), P(e1, 0.09, y1 - 0.16), P(e0, 0.09, y1 - 0.16), trimC.clone().multiplyScalar(0.8)); // sofito
      quad(T, P(e0, 0.09, y1), P(e1, 0.09, y1), P(e1, 0, y1), P(e0, 0, y1), trimC);
      if (f.flat) {                                         // albardilla del pretil
        const yt = y1 + 0.8;
        quad(T, P(e0, 0.05, yt), P(e1, 0.05, yt), P(e1, 0.05, yt + 0.05), P(e0, 0.05, yt + 0.05), wallC);
        quad(T, P(e0, 0.05, yt + 0.05), P(e1, 0.05, yt + 0.05), P(e1, -0.3, yt + 0.05), P(e0, -0.3, yt + 0.05), wallC);
        quad(T, P(e0, -0.02, yt), P(e1, -0.02, yt), P(e1, 0.05, yt), P(e0, 0.05, yt), wallC.clone().multiplyScalar(0.8));
      } else {                                              // alero de teja volado
        const tj = col.setRGB(0.62, 0.36, 0.24).clone();
        quad(T, P(e0, 0.38, y1 - 0.04), P(e1, 0.38, y1 - 0.04), P(e1, -0.05, y1 + 0.14), P(e0, -0.05, y1 + 0.14), tj);
        quad(T, P(e0, 0.38, y1 - 0.09), P(e1, 0.38, y1 - 0.09), P(e1, 0.38, y1 - 0.04), P(e0, 0.38, y1 - 0.04), tj.clone().multiplyScalar(0.7));
        quad(T, P(e0, 0.09, y1 - 0.02), P(e1, 0.09, y1 - 0.02), P(e1, 0.38, y1 - 0.09), P(e0, 0.38, y1 - 0.09), tj.clone().multiplyScalar(0.5));
      }
    }
    if (S.kind === 'ind' || !S.ground) continue;
    // --- huecos por módulo y planta
    const k0 = Math.ceil((f.u0 - 0.05) / MODULE_W), k1 = Math.floor((f.u0 + f.len + 0.05) / MODULE_W) - 1;
    for (let k = k0; k <= k1; k++) {
      const c4 = ((k % FACADE_COLS) + FACADE_COLS) % FACADE_COLS, t = (k + 0.5) * MODULE_W - f.u0;
      const wx = f.a[0] + dx * t, wz = f.a[1] + dz * t;
      const inst = (arr, yBase, extra) => arr.push({ x: wx, y: yBase, z: wz, q: q.clone(), ys, ...extra });
      const addBox = (w, h, d, lx, ly, lz, c) => cell.boxes.push({ x: wx + dx * lx + f.nx * lz, y: ly, z: wz + dz * lx + f.nz * lz, q: q.clone(), w, h, d, c });
      for (let fl = 0; fl < f.floors; fl++) {
        const y0 = f.base + fl * FLOOR_H * ys; if (y0 + 2.2 * ys > f.top + 0.3) break;
        const kind = fl === 0 ? S.ground[c4] : S.upper[c4], pub = S.kind === 'pub';
        const sill = col.set(S.modern ? '#c9c8c2' : S.wall).clone().multiplyScalar(0.93);
        if (fl === 0) {
          if (kind === 'win') {
            const w = pub ? 1.15 : 1.1, y = pub ? 1.12 : 1.08;
            addBox(w + 0.4, 0.09 * ys, 0.2, 0, y0 + (y - 0.045) * ys, 0.07, sill);
            if (pub) inst(cell.rejaP, y0); else if (!S.modern) inst(cell.reja, y0);
          } else if (kind === 'door' || kind === 'bigdoor') {
            const w = kind === 'door' ? 1.1 : 1.7;
            addBox(w + 0.5, 0.16, 0.36, 0, y0 + 0.02, 0.16, col.set('#b9b6ad').clone());                 // escalón de entrada
          }
        } else if (kind === 'balcony') {
          inst(cell.balc, y0);
          addBox(BW, 0.12 * ys, BD + 0.04, 0, y0 + 0.36 * ys, BD / 2 + 0.02, col.set('#c8c5bb').clone());   // losa
          addBox(BW + 0.04, 0.04, 0.05, 0, y0 + 1.375 * ys, BD, col.set('#1b1c1f').clone());              // pasamanos
          if (hash(k * 7 + fl, f.b.g1 * 10) < 0.45) for (const lx of [-0.6, 0.55]) {                      // macetas con geranios
            addBox(0.2, 0.17, 0.2, lx, y0 + 0.505 * ys, BD - 0.15, col.set('#a5552f').clone());
            addBox(0.3, 0.16, 0.26, lx, y0 + 0.67 * ys, BD - 0.15, col.set('#2f6e35').clone());
            addBox(0.2, 0.07, 0.18, lx + 0.02, y0 + 0.78 * ys, BD - 0.15, col.set(hash(k, fl) < 0.6 ? '#c7262b' : '#d9569a').clone());
          }
        } else {
          const w = pub ? 1.15 : 1.05, y = pub ? 0.85 : 0.95;
          addBox(w + 0.4, 0.09 * ys, 0.2, 0, y0 + (y - 0.045) * ys, 0.07, sill);
          if (!S.modern && !pub && hash(k * 13 + fl * 5, f.len * 100) < 0.12)                             // aire acondicionado
            addBox(0.8, 0.55, 0.3, 1.2, y0 + 0.45 * ys, 0.17, col.set('#e6e6e2').clone());
        }
      }
    }
  }

  const root = new THREE.Group(); root.name = 'facade3d'; ctx.scene.add(root);
  const mkInst = (geo, mat, list, shadow = true) => {
    if (!list.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => { m4.compose(v3.set(it.x, it.y, it.z), it.q, sc.set(1, it.ys, 1)); m.setMatrixAt(i, m4); });
    m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false; return m;
  };
  let tris = 0, n = 0;
  for (const c of cells.values()) {
    const g = new THREE.Group(); c.group = g; root.add(g);
    for (const m of [mkInst(gBalcony, iron, c.balc), mkInst(gReja, iron, c.reja), mkInst(gRejaPub, iron, c.rejaP)]) if (m) { g.add(m); tris += m.count * 6; }
    if (c.boxes.length) {
      const m = new THREE.InstancedMesh(gUnit, stone, c.boxes.length);
      c.boxes.forEach((b, i) => { m4.compose(v3.set(b.x, b.y, b.z), b.q, sc.set(b.w, b.h, b.d)); m.setMatrixAt(i, m4); m.setColorAt(i, b.c); });
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false; g.add(m); tris += m.count * 12; n += m.count;
    }
    if (c.trim.idx.length) {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(c.trim.pos, 3));
      bg.setAttribute('color', new THREE.Float32BufferAttribute(c.trim.col, 3));
      bg.setIndex(c.trim.idx); bg.computeVertexNormals();
      const m = new THREE.Mesh(bg, trimMat); m.material.side = THREE.DoubleSide; m.castShadow = m.receiveShadow = true; g.add(m); c.trimMesh = m; tris += c.trim.idx.length / 3;
    }
  }
  const cam = ctx.camera;
  return {
    stats: { cells: cells.size, tris, boxes: n },
    update() {      // relieve fino solo cerca; cornisas y aleros siempre
      for (const c of cells.values()) {
        const near = Math.hypot(cam.position.x - c.cx, cam.position.z - c.cz) < NEAR + CELL * 0.71;
        for (const ch of c.group.children) if (ch !== c.trimMesh) ch.visible = near;
      }
    },
  };
}
