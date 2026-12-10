import * as THREE from 'three';
import { C, tex, frameAt, fm, tr0, wallRun, SEGS, segRect } from './landmarks-afueras.js';

// Segunda tanda de lugares reconocibles FUERA del centro (llamada desde landmarks-afueras.js).
//
//   buildAfueras2(H, far, near, town, gh, mats, hide) -> ids de huellas que se sustituyen
//
// Mismo esquema que landmarks-afueras.js: `far` se dibuja siempre (fundido por material), `near(x, z, r)`
// devuelve un Mesher de detalle que solo se ve a menos de r metros. Los muros y volúmenes nuevos
// aportan su colisión a SEGS. Cada bloque documenta sus fuentes; lo que no se ha podido documentar o
// localizar con seguridad se ha dejado fuera (ver comentarios «no se modela»).

// ───────────────────────── rótulos: un único atlas de texto (una llamada de dibujo) ─────────────────────────
// Cada rótulo ocupa una fila de 128 px de un lienzo de 2048 × 2048; el texto va en tipografía neutra (sin
// logotipos ni colores corporativos).
const ROW = 128, ATW = 2048, ROWS = 16;
const signs = [];
function signUV(text, aspect, o = {}) {
  const i = signs.length; signs.push({ text, aspect, ...o });
  const w = Math.min(1, aspect * ROW / ATW), u0 = 0.5 - w / 2, u1 = 0.5 + w / 2;
  const v1 = 1 - i / ROWS, v0 = 1 - (i + 1) / ROWS;
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
}
function drawAtlas() {
  return tex(ATW, ATW, (g) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, ATW, ATW);
    signs.forEach((s, i) => {
      const w = Math.min(ATW, s.aspect * ROW), x0 = (ATW - w) / 2, y0 = i * ROW;
      g.fillStyle = s.bg || '#f4f4f0'; g.fillRect(x0, y0, w, ROW);
      if (s.border) { g.strokeStyle = s.border; g.lineWidth = 6; g.strokeRect(x0 + 5, y0 + 5, w - 10, ROW - 10); }
      g.fillStyle = s.fg || '#1d2a3a'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const lines = s.text.split('\n'), fs = Math.min(ROW * (lines.length > 1 ? 0.36 : 0.56), (w - 30) / Math.max(...lines.map(l => l.length)) * 1.6);
      g.font = `${s.bold === false ? '' : 'bold '}${fs | 0}px ${s.font || 'Helvetica, Arial, sans-serif'}`;
      lines.forEach((l, k) => g.fillText(l, ATW / 2, y0 + ROW / 2 + (k - (lines.length - 1) / 2) * fs * 1.1, w - 24));
    });
  });
}
// panel de rótulo plano de w × h m en el marco M (x a lo largo, z hacia fuera), centrado en (x, y), cara en +z
function signQuad(ms, M, x, y, z, w, h, uv) {
  const P4 = [[x - w / 2, y - h / 2, z], [x + w / 2, y - h / 2, z], [x + w / 2, y + h / 2, z], [x - w / 2, y + h / 2, z]].map(p => new THREE.Vector3(...p).applyMatrix4(M).toArray());
  const n = new THREE.Vector3(0, 0, 1).transformDirection(M);
  ms.quad('rotulos', ...P4, uv, [n.x, n.y, n.z]);
}
// matriz sobre la arista a→c con z hacia el exterior `out` (y en la cota y0)
function edgeFrame(a, c, out, y0) {
  let A = a, B = c; let dx = B[0] - A[0], dz = B[1] - A[1];
  if (-dz * out[0] + dx * out[1] < 0) { [A, B] = [B, A]; dx = -dx; dz = -dz; }   // (x, arriba, z) dextrógiro con z hacia fuera
  const L = Math.hypot(dx, dz), ex = [dx / L, dz / L], ez = [-ex[1], ex[0]];
  const s = ez[0] * out[0] + ez[1] * out[1] < 0 ? -1 : 1;
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(ex[0], 0, ex[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(s * ez[0], 0, s * ez[1]));
  m.setPosition((A[0] + B[0]) / 2, y0, (A[1] + B[1]) / 2);
  return { m, L, A, B, flip: s < 0 };
}
const ringArea = p => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
// normal exterior de la arista i de un anillo cualquiera
const outOf = (r, i) => { const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, s = ringArea(r) > 0 ? 1 : -1; return [s * dz / L, -s * dx / L]; };
const ringSegs = r => { for (let i = 0; i < r.length; i++) SEGS.push([...r[i], ...r[(i + 1) % r.length]]); };

// ═════════════════════════ 1. ROTONDAS: bordillo de la isleta ═════════════════════════
// Todas las glorietas del término (OSM junction=roundabout) revisadas sobre la ortofoto PNOA: centro y radio
// de la isleta medidos en la imagen (±0.5 m). La decoración interior (gravas blancas en forma de paloma,
// yin-yang, parterres, olivos y palmeras) ya está en el suelo (ortofoto) y en los árboles LiDAR; aquí se
// levanta el bordillo. No se modelan esculturas: la del centro de la glorieta de la Avda. del Aljarafe junto
// a la gasolinera (objeto de ~5 m en el LiDAR, (−1281, 311)) no se ha podido documentar.
//   [x, z, rx, rz, ángulo, bordillo interior (r) | 0]
const Y = 0xd8b23a, W = 0xe8e6e0;   // bordillo pintado de amarillo / de blanco (Street View)
const ROTONDAS = [
  [-761.5, 129.0, 7.6, 7.6, 0, 4.3, Y],   // Ctra. de Almensilla / C/ Cuatrovientos (Maxi Dia, entrada a Las Lomas): anillo montable + isleta
  [-1628.0, 602.5, 8.4, 8.4, 0, 0],    // Avda. del Aljarafe (oeste): gravas en yin-yang
  [-1590.5, 63.5, 12.4, 12.4, 0, 9.4, W],   // Avda. del Aljarafe / Ctra. de Almensilla (Mampela): anillo adoquinado montable
  [-1280.0, 313.5, 11.4, 11.4, 0, 0, Y],  // Avda. del Aljarafe junto a la gasolinera BP y el IES
  [-202.0, 590.5, 9.6, 9.6, 0, 0, Y],     // Avda. de Coria / Avda. del Aljarafe (templete: landmarks-afueras3.js)
  [-852.5, 450.5, 7.8, 7.8, 0, 0],     // Avda. del Aljarafe / C/ Gelves: gravas blancas en forma de paloma
  [-376.0, 511.5, 12.5, 7.3, 0.5, 0],  // Avda. del Aljarafe (ambulatorio): isleta ovalada
  [-498.5, 831.8, 21.0, 21.0, 0, 0],   // La Laguna: glorieta-plaza con paseos (centro medido en la ortofoto)
  [-438.0, 1119.0, 19.0, 19.0, 0, 0],  // La Laguna / La Estrella
  [-390.0, 1370.0, 3.4, 3.4, 0, 0],    // La Estrella
  [-2757.0, 1062.5, 9.3, 9.3, 0, 0],   // Ctra. de Almensilla (oeste, junto a la Venta San Diego)
  [151.0, 317.0, 3.3, 3.3, 0, 0],      // C/ Larga (sur)
  [229.0, 155.0, 6.0, 6.0, 0, 0],      // C/ Iglesia / Ctra. de Coria (Baños Árabes)
  [-171.0, -128.0, 7.0, 7.0, 0, 0],    // Avda. de Almensilla / Avda. de Coria
  [-59.5, -197.5, 6.6, 6.6, 0, 0],     // C/ Murillo (CEIP Vicente Aleixandre)
];
function kerbRing(ms, gh, cx, cz, rx, rz, ang, h = 0.17, w = 0.24, col = C(0xcfcbc2)) {
  const n = Math.max(24, Math.round(2 * Math.PI * Math.max(rx, rz) / 1.2));
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const pt = (t, d) => { const x = (rx + d) * Math.cos(t), z = (rz + d) * Math.sin(t); return [cx + x * ca - z * sa, cz + x * sa + z * ca]; };
  for (let i = 0; i < n; i++) {
    const t0 = i / n * Math.PI * 2, t1 = (i + 1) / n * Math.PI * 2;
    const o0 = pt(t0, 0), o1 = pt(t1, 0), i0 = pt(t0, -w), i1 = pt(t1, -w);
    const y = q => gh(q[0], q[1]);
    const O0 = [o0[0], y(o0) + h, o0[1]], O1 = [o1[0], y(o1) + h, o1[1]], I0 = [i0[0], y(i0) + h, i0[1]], I1 = [i1[0], y(i1) + h, i1[1]];
    const Ob0 = [o0[0], y(o0) - 0.25, o0[1]], Ob1 = [o1[0], y(o1) - 0.25, o1[1]], Ib0 = [i0[0], y(i0) - 0.25, i0[1]], Ib1 = [i1[0], y(i1) - 0.25, i1[1]];
    const L = Math.hypot(o1[0] - o0[0], o1[1] - o0[1]);
    ms.quad('pintura', O0, O1, I1, I0, [[0, 0], [L, 0], [L, w], [0, w]], [0, 1, 0], col);
    const nx = (o0[0] + o1[0]) / 2 - cx, nz = (o0[1] + o1[1]) / 2 - cz;
    ms.quad('pintura', Ob0, Ob1, O1, O0, [[0, 0], [L, 0], [L, 0.4], [0, 0.4]], [nx, 0, nz], col);
    ms.quad('pintura', Ib0, Ib1, I1, I0, [[0, 0], [L, 0], [L, 0.4], [0, 0.4]], [-nx, 0, -nz], col);
  }
}
function buildRotondas(far, gh) {
  for (const [x, z, rx, rz, a, rin, col] of ROTONDAS) {
    kerbRing(far, gh, x, z, rx, rz, a, rin ? 0.1 : 0.17, 0.24, col != null ? C(col) : undefined);   // anillo montable: bordillo rebajado
    if (rin) kerbRing(far, gh, x, z, rin, rin, 0, 0.2, 0.22, col != null ? C(col) : undefined);
  }
}

// ═════════════════════════ 2. POLIDEPORTIVO MUNICIPAL: campo de fútbol ═════════════════════════
// OSM: leisure=sports_centre «Polideportivo Municipal» (way 439151853) y leisure=stadium (439151854).
// Ortofoto: campo de césped artificial de 105 × 63 m (esquinas (−888.2, 1238.0), (−828.8, 1258.4),
// (−862.2, 1358.0), (−922.3, 1337.5)), andén perimetral rojo, grada de asientos azules en el lateral oeste
// (≈ 25 m, frente a los vestuarios). LiDAR: tres torres de iluminación de 22–24 m en (−901, 1259),
// (−830.5, 1286) y (−854, 1348); la cuarta no aparece en el LiDAR y no se modela. Las porterías las pone
// el módulo de pistas (pitch de OSM).
const CAMPO = { x: -875.4, z: 1298.0, ang: Math.atan2(0.946, -0.324), L: 105.2, W: 62.8 };
const FOCOS = [[-901.0, 1259.0, 24], [-830.5, 1286.0, 22], [-854.1, 1347.7, 22]];
function buildPolideportivo(H, far, near, gh, hide) {
  const F = frameAt(CAMPO.x, CAMPO.z, CAMPO.ang);
  // el detector de copas de la ortofoto confunde el césped artificial oscuro con arbolado: se retira
  for (let u = -CAMPO.L / 2; u <= CAMPO.L / 2; u += 6) for (let v = -CAMPO.W / 2; v <= CAMPO.W / 2 + 8; v += 6) hide.push([...F.w(u, v), 3.4]);
  // torres de iluminación: fuste troncocónico de acero galvanizado, escalerilla y corona de proyectores
  for (const [x, z, h] of FOCOS) {
    hide.push([x, z, 4]);
    const y = gh(x, z), M = tr0(x, y, z);
    far.geo('acero', new THREE.CylinderGeometry(0.2, 0.36, h - 1.2, 10).translate(0, (h - 1.2) / 2, 0), M);
    H.box(far, 'hormigon', M, 0, 0.1, 0, 1.4, 0.5, 1.4);
    // corona: bastidor de 3.6 × 2.2 m inclinado hacia el centro del campo, con 3 × 3 proyectores
    const yaw = Math.atan2(CAMPO.x - x, CAMPO.z - z);
    const K = H.mul(M, H.tr(0, h - 1.1, 0), H.rotY(yaw), H.rotX(0.35));
    H.box(far, 'acero', K, 0, 0, -0.3, 3.8, 0.12, 0.12); H.box(far, 'acero', K, 0, 1.9, -0.3, 3.8, 0.12, 0.12);
    for (const s of [-1, 1]) H.box(far, 'acero', K, s * 1.85, 0.95, -0.3, 0.12, 2.0, 0.12);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      H.box(far, 'grisOsc', K, -1.2 + i * 1.2, 0.35 + j * 0.62, 0, 1.0, 0.5, 0.35);
      H.box(far, 'farol', K, -1.2 + i * 1.2, 0.35 + j * 0.62, 0.18, 0.88, 0.4, 0.02);
    }
    const nm = near(x, z, 200);
    for (let k = 0; k < Math.floor(h / 0.9); k++) H.box(nm, 'hierro', M, 0, 0.6 + k * 0.9, 0.42, 0.4, 0.03, 0.03);
    segRect(frameAt(x, z, 0), 0, 0, 0.7, 0.7);
  }
  // grada: 5 escalones de hormigón con asientos azules, de espaldas al poniente
  const u0 = 14.3, len = 25, v0 = 36.6, rows = 5, rd = 0.85, rh = 0.42;
  const yg = gh(...F.w(u0, v0 + 2));
  const Mg = fm(F, u0, yg, v0);
  const ms = near(...F.w(u0, v0), 240);
  for (let r = 0; r < rows; r++) {
    H.box(far, 'hormigon', Mg, 0, (r + 1) * rh / 2 - 0.2, (r + 0.5) * rd, len, (r + 1) * rh + 0.4, rd);
    // asientos individuales (detalle cercano) y banda azul continua (lejos)
    H.box(far, 'pintura', Mg, 0, (r + 1) * rh + 0.12, (r + 0.35) * rd, len - 0.4, 0.22, 0.38, C(0x2a5bb0));
    for (let s = -len / 2 + 0.5; s < len / 2 - 0.2; s += 0.5) H.box(ms, 'pintura', Mg, s, (r + 1) * rh + 0.36, (r + 0.62) * rd, 0.42, 0.3, 0.06, C(0x2f62bd));
  }
  H.box(far, 'hormigon', Mg, 0, rows * rh / 2, rows * rd + 0.1, len, rows * rh + 1.1, 0.2);   // murete trasero
  for (const s of [-1, 1]) H.box(far, 'hormigon', Mg, s * (len / 2 + 0.1), rows * rh / 2, rows * rd / 2, 0.2, rows * rh + 0.9, rows * rd + 0.3);
  // barandilla delantera
  for (let s = -len / 2; s <= len / 2 + 0.01; s += 2.5) H.box(ms, 'acero', Mg, s, 0.55, -0.1, 0.05, 1.1, 0.05);
  H.box(ms, 'acero', Mg, 0, 1.1, -0.1, len, 0.05, 0.05);
  segRect(F, u0, v0 + rows * rd / 2, len / 2 + 0.2, rows * rd / 2 + 0.15);
}

// ═════════════════════════ 3. COLEGIOS E INSTITUTO ═════════════════════════
// Recintos escolares de OSM (amenity=school, operador Junta de Andalucía): IES Palomares (way 1365545664),
// CEIP Ágora (1365546305), CEIP La Regüela (1509236480), CEIP Vicente Aleixandre (126930133).
// - Cerramiento: murete encalado de 0.6 m con malla metálica hasta 2.2 m sobre el lindero de OSM (en el
//   Vicente Aleixandre solo donde no está ya el muro del mural y las lamas de colores).
// - Rótulo con el nombre oficial del centro en el tramo de cerramiento más próximo al acceso (punto de OSM).
// - IES Palomares: la huella de Overture (OV010074) es de 1 planta pero el LiDAR da 9 m (percentil 60): se
//   sustituye por el pabellón real de dos plantas con bandas de ventanales.
// Volúmenes del resto: huellas reales con altura LiDAR (aulas prefabricadas de 4 m del Ágora, pabellones de
// 6–7 m de La Regüela, 5–8 m del Aleixandre) que ya dibuja buildings.js. No se han encontrado fotos de las
// fachadas: colores neutros (blanco y zócalo gris). Los edificios nuevos que la ortofoto reciente muestra al
// oeste del IES (x ≈ −1450, z 245–290) no tienen huella ni LiDAR: no se modelan.
const SCHOOLS = [
  // fence: valla vista en Street View (Ágora t9: murete blanco con barrotes blancos); false: la pone tapias.js con la
  // de la ficha (IES s189: muro de bloque gris con paños metálicos grises); sin ella, murete de 0,6 m con malla verde
  { name: 'I.E.S. PALOMARES', sub: 'Junta de Andalucía', fence: false, poi: [-1408.8, 286.3], ring: [[-1437.73, 291.95], [-1468.58, 267.15], [-1426.72, 214.67], [-1318.08, 300.8], [-1363.83, 351.01]], skip: [] },
  { name: 'C.E.I.P. ÁGORA', sub: 'Junta de Andalucía', fence: { wallH: 0.6, wall: 'cal', bars: 0xf2f2ee, h: 1.4, post: 0xf2f2ee }, poi: [-1490.0, 290.3], ring: [[-1520.0, 267.07], [-1499.06, 242.2], [-1468.58, 267.15], [-1437.73, 291.95], [-1479.58, 343.21], [-1494.53, 316.21], [-1490.98, 312.42], [-1500.03, 305.02]], skip: [2] },
  { name: 'C.E.I.P. LA REGÜELA', sub: 'Junta de Andalucía', parcel: '9843519QB5394S', poi: [-771.6, 516.2], ring: [[-857.86, 475.12], [-861.49, 477.7], [-873.62, 491.63], [-853.88, 508.37], [-858.7, 527.76], [-787.53, 545.07], [-755.36, 551.47], [-739.82, 551.93], [-729.55, 551.71], [-724.66, 552.69], [-700.0, 559.32], [-694.6, 561.33], [-677.94, 576.92], [-664.45, 585.13], [-622.64, 512.17], [-698.83, 517.29], [-711.65, 518.16], [-717.64, 518.45], [-723.66, 517.5], [-742.81, 514.11], [-753.78, 510.09], [-777.02, 499.82], [-787.1, 495.37], [-832.53, 475.28], [-836.08, 474.55], [-840.19, 474.2], [-844.13, 475.74], [-851.93, 476.08]], skip: [] },
  { name: 'C.E.I.P. VICENTE ALEIXANDRE', sub: 'Junta de Andalucía', poi: [9.3, -175.1], ring: [[48.68, -133.01], [44.04, -185.45], [39.97, -195.5], [61.66, -195.57], [62.65, -195.57], [56.12, -206.33], [24.35, -258.66], [19.02, -259.67], [-34.84, -203.48], [-41.72, -195.79], [-46.19, -184.79], [-48.81, -167.46], [-49.08, -165.65], [-50.85, -135.31], [-20.31, -141.99], [-2.42, -144.98], [18.08, -146.59], [18.91, -125.78], [38.82, -127.7]], skip: [5, 6, 7] },
];
// huellas sustituidas: [id, altura LiDAR sobre el suelo medio, plantas]
const SCHOOL_BLOCKS = [['OV010074', 9.0, 2]];
function schoolBlock(H, far, gh, ring, top, floors) {
  const r = H.flatBlock(far, ring, gh, top, { rel: true, wall: 'cal', parapet: 0.6, coping: 'albardilla', roof: 'azotea' });
  if (!r) return;
  let g = 0; for (const q of r) g += gh(...q); g /= r.length;
  const fh = (top - 0.6) / floors;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], c = r[(i + 1) % r.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const n = outOf(r, i), dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L, o = 0.03;
    // zócalo gris
    const ya = gh(...a), yc = gh(...c);
    far.quad('pintura', [a[0] + n[0] * o, ya - 0.3, a[1] + n[1] * o], [c[0] + n[0] * o, yc - 0.3, c[1] + n[1] * o], [c[0] + n[0] * o, g + 0.6, c[1] + n[1] * o], [a[0] + n[0] * o, g + 0.6, a[1] + n[1] * o], null, [n[0], 0, n[1]], C(0x8d8f8c));
    if (L < 5) continue;
    // bandas de ventanales por planta, con montantes cada 1.5 m
    const s0 = 1.2, s1 = L - 1.2;
    for (let f = 0; f < floors; f++) {
      const y0 = g + f * fh + 1.0, y1 = g + f * fh + fh - 0.6;
      const A = [a[0] + dx * s0 + n[0] * 0.05, y0, a[1] + dz * s0 + n[1] * 0.05], B = [a[0] + dx * s1 + n[0] * 0.05, y0, a[1] + dz * s1 + n[1] * 0.05];
      far.quad('vidrio', A, B, [B[0], y1, B[2]], [A[0], y1, A[2]], null, [n[0], 0, n[1]]);
      far.quad('pintura', [A[0], y0 - 0.12, A[2]], [B[0], y0 - 0.12, B[2]], [B[0], y0, B[2]], [A[0], y0, A[2]], null, [n[0], 0, n[1]], C(0xd9d6cf));
      for (let s = s0; s <= s1 + 0.01; s += (s1 - s0) / Math.max(1, Math.round((s1 - s0) / 1.5))) {
        const x = a[0] + dx * s + n[0] * 0.07, z = a[1] + dz * s + n[1] * 0.07;
        H.box(far, 'pintura', tr0(x, (y0 + y1) / 2, z), 0, 0, 0, 0.07, y1 - y0, 0.07, C(0xe8e8e4));
      }
    }
  }
  ringSegs(r);
}
function ringDist(x, z, R) {
  let m = Infinity;
  for (let i = 0; i < R.length; i++) {
    const a = R[i], c = R[(i + 1) % R.length], dx = c[0] - a[0], dz = c[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)); m = Math.min(m, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  }
  return m;
}
function buildSchools(H, far, near, town, gh) {
  const ids = [];
  for (const [id, top, floors] of SCHOOL_BLOCKS) {
    const b = town.buildings.find(q => q.id === id); if (!b) continue;
    for (const pa of b.parts) if (pa.f > 0 && pa.p.length >= 3) schoolBlock(H, far, gh, pa.p, top, floors);
    ids.push(id);
  }
  for (const S of SCHOOLS) {
    const R = S.ring, PR = S.parcel ? town.parcels?.find(q => q.id === S.parcel)?.p : null;
    // tramo más próximo al acceso → rótulo y cancela
    let best = 0, bd = Infinity;
    for (let i = 0; i < R.length; i++) {
      if (S.skip.includes(i)) continue;
      const a = R[i], c = R[(i + 1) % R.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 8) continue;
      const m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], d = Math.hypot(m[0] - S.poi[0], m[1] - S.poi[1]);
      if (d < bd) { bd = d; best = i; }
    }
    for (let i = 0; i < R.length; i++) {
      if (S.skip.includes(i)) continue;
      const a = R[i], c = R[(i + 1) % R.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 0.5) continue;
      const dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L;
      // en el tramo del acceso queda un hueco de 5 m para la cancela (centrado)
      let runs = i === best ? [[0, L / 2 - 2.5], [L / 2 + 2.5, L]] : [[0, L]];
      // donde la parcela del colegio ya tiene su valla de ficha (tapias.js, vista en Street View) no se dibuja
      // la malla genérica encima: se trocea el tramo en paños de ~2,5 m y se quitan los que caen junto al lindero
      if (PR) {
        const out = [];
        for (const [r0, r1] of runs) {
          const n = Math.max(1, Math.round((r1 - r0) / 2.5)); let st = null;
          for (let k = 0; k <= n; k++) {
            const u0 = r0 + (r1 - r0) * k / n, u1 = r0 + (r1 - r0) * (k + 1) / n, um = (u0 + u1) / 2;
            const keep = k < n && ringDist(a[0] + dx * um, a[1] + dz * um, PR) > 3.5;
            if (keep && st == null) st = u0;
            if (!keep && st != null) { out.push([st, u0]); st = null; }
          }
        }
        runs = out;
      }
      for (const [s0, s1] of runs) {
        if (s1 - s0 < 0.3 || S.fence === false) continue;
        const A = [a[0] + dx * s0, a[1] + dz * s0], B = [a[0] + dx * s1, a[1] + dz * s1];
        const Fs = S.fence, wh = Fs?.wallH ?? 0.6, fh = Fs?.h ?? 1.6;
        wallRun(H, far, gh, A, B, wh, 0.25, Fs?.wall || 'cal', { coping: 'albardilla', seg: false });
        // malla de 1.6 m (o paño de barrotes) sobre el murete
        const n = Math.max(1, Math.round((s1 - s0) / 2.5));
        for (let k = 0; k < n; k++) {
          const p0 = [A[0] + (B[0] - A[0]) * k / n, A[1] + (B[1] - A[1]) * k / n], p1 = [A[0] + (B[0] - A[0]) * (k + 1) / n, A[1] + (B[1] - A[1]) * (k + 1) / n];
          const y0 = gh(...p0) + wh + 0.02, y1 = gh(...p1) + wh + 0.02, l = (s1 - s0) / n;
          if (Fs?.bars) far.quad('barrotes', [p0[0], y0, p0[1]], [p1[0], y1, p1[1]], [p1[0], y1 + fh, p1[1]], [p0[0], y0 + fh, p0[1]], [[0, 0], [l, 0], [l, 1], [0, 1]], null, C(Fs.bars));
          else far.quad('malla', [p0[0], y0, p0[1]], [p1[0], y1, p1[1]], [p1[0], y1 + 1.6, p1[1]], [p0[0], y0 + 1.6, p0[1]], [[0, 0], [l * 6, 0], [l * 6, 9.6], [0, 9.6]]);
          H.box(far, 'pintura', tr0(p0[0], y0, p0[1]), 0, fh / 2, 0, 0.06, fh + 0.05, 0.06, C(Fs?.post ?? 0x2f5a3a));
        }
        SEGS.push([...A, ...B]);
      }
      if (i === best) {
        // pilares de la cancela, cancela corredera abierta y rótulo sobre el pilar
        const out = outOf(R, i);
        for (const s of S.fence === false ? [] : [L / 2 - 2.6, L / 2 + 2.6]) {
          const x = a[0] + dx * s, z = a[1] + dz * s;
          if (PR && ringDist(x, z, PR) < 3.5) continue;          // acceso por la valla de la parcela: sin pilares de obra
          H.box(far, 'pintura', tr0(x, gh(x, z), z), 0, 1.05, 0, 0.5, 2.5, 0.5, C(0xb0705a));
          SEGS.push([x - 0.25, z - 0.25, x + 0.25, z + 0.25]);
        }
        const xs = a[0] + dx * (L / 2 - 2.6 - 3.2), zs = a[1] + dz * (L / 2 - 2.6 - 3.2);
        const ys = gh(xs, zs);
        const E = edgeFrame(a, c, out, 0);
        const Ms = new THREE.Matrix4().copy(E.m).setPosition(xs + out[0] * 0.2, ys, zs + out[1] * 0.2);
        const w = Math.min(5.5, 1.0 + S.name.length * 0.19), hh = 0.9;
        H.box(far, 'pintura', Ms, 0, 1.7, -0.04, w + 0.12, hh + 0.12, 0.06, C(0x1f5a3a));
        signQuad(far, Ms, 0, 1.7, 0.0, w, hh, signUV(S.name + '\n' + S.sub, w / hh, { bg: '#ffffff', fg: '#1f5a3a', border: '#1f8a4a' }));
        for (const s of [-1, 1]) H.box(far, 'acero', Ms, s * w * 0.4, 0.6, -0.08, 0.07, 1.25, 0.07);
      }
    }
  }
  return ids;
}

// ═════════════════════════ 4. SUPERMERCADOS ═════════════════════════
// OSM: «Cash Barea» (way 666786422, shop=supermarket, building), «Mas» (nodo, Avda. del Aljarafe), «Maxi
// Dia» (nodo, Ctra. de Almensilla). Cash Barea: la huella de Overture (OV010115) es de 1 planta pero el LiDAR
// da una nave de 10–11 m: se sustituye por la nave con el cuerpo de entrada (esquina SE) y el rótulo con el
// nombre en letra neutra. Mas y Maxi Dia ya llevan rótulo (systems/facade3d.js rotula los supermercados de
// OSM). Mercadona (Puebla del Marqués) y el Club Airbus quedan fuera de las teselas con detalle del mapa.
// No se han podido documentar marquesinas de aparcamiento ni guardacarros: no se modelan.
function buildSupers(H, far, near, town, gh) {
  const ids = [];
  const b = town.buildings.find(q => q.id === 'OV010115');
  if (b) {
    const ring = b.parts[0].p;
    const r = H.flatBlock(far, ring, gh, 10.3, { rel: true, wall: 'cal', parapet: 0.8, coping: 'albardilla', roof: 'azotea' });
    if (r) {
      let g = 0; for (const q of r) g += gh(...q); g /= r.length;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], c = r[(i + 1) % r.length], n = outOf(r, i), o = 0.04;
        const ya = gh(...a), yc = gh(...c), L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        // Street View (sept. 2026, C/ Villamanrique 71): panel liso blanco-gris con franja alta gris; zócalo de bloque gris
        far.quad('pintura', [a[0] + n[0] * o, g + 2.6, a[1] + n[1] * o], [c[0] + n[0] * o, g + 2.6, c[1] + n[1] * o], [c[0] + n[0] * o, g + 9.1, c[1] + n[1] * o], [a[0] + n[0] * o, g + 9.1, a[1] + n[1] * o], null, [n[0], 0, n[1]], C(0xdcdcd8));
        far.quad('pintura', [a[0] + n[0] * o, g + 9.1, a[1] + n[1] * o], [c[0] + n[0] * o, g + 9.1, c[1] + n[1] * o], [c[0] + n[0] * o, g + 10.3, c[1] + n[1] * o], [a[0] + n[0] * o, g + 10.3, a[1] + n[1] * o], null, [n[0], 0, n[1]], C(0x8a8e90));
        for (let k = 1; k * 3 < L; k++) { const t = k * 3 / L, x = a[0] + (c[0] - a[0]) * t + n[0] * (o + 0.01), z = a[1] + (c[1] - a[1]) * t + n[1] * (o + 0.01); H.box(far, 'pintura', new THREE.Matrix4().makeRotationY(-Math.atan2(c[1] - a[1], c[0] - a[0])).setPosition(x, g, z), 0, 5.85, 0, 0.03, 6.5, 0.02, C(0xc4c4c0)); }   // juntas de panel
        far.quad('pintura', [a[0] + n[0] * o, ya - 0.3, a[1] + n[1] * o], [c[0] + n[0] * o, yc - 0.3, c[1] + n[1] * o], [c[0] + n[0] * o, g + 2.6, c[1] + n[1] * o], [a[0] + n[0] * o, g + 2.6, a[1] + n[1] * o], null, [n[0], 0, n[1]], C(0x9a9890));
      }
      // cuerpo de entrada (vestíbulo en la esquina SE): frente acristalado y rótulo
      const A = [-1335.43, 563.26], B = [-1320.11, 552.23], out = [0.586, 0.81];
      const E = edgeFrame(A, B, out, g);
      H.box(far, 'vidrio', E.m, 0, 1.6, 0.06, E.L - 2, 3.2, 0.04);
      H.box(far, 'grisOsc', E.m, 0, 3.35, 0.4, E.L, 0.3, 0.9);   // visera
      // gran rótulo «BAREA» rojo sobre óvalo blanco en lo alto de la fachada (t8)
      signQuad(far, E.m, 0, 7.6, 0.08, Math.min(E.L - 1, 9), 2.2, signUV('BAREA', Math.min(E.L - 1, 9) / 2.2, { bg: '#ffffff', fg: '#c8332b' }));
      signQuad(far, E.m, 0, 5.7, 0.08, 4.2, 0.9, signUV('CASH', 4.2 / 0.9, { bg: '#ffffff', fg: '#c8332b' }));
      ringSegs(r);
      ids.push(b.id);
    }
  }
  return ids;
}

// ═════════════════════════ 5. HACIENDAS CASA ALEGRE Y EL MOLINO (C/ Iglesia) ═════════════════════════
// Fuentes: palomaresdelrio.es (Turismo → Lugares de interés: «H. Casa Alegre», «H. El Molino», con fotos);
// E. Benítez Llorens, «Haciendas de olivar en Palomares del Río» (UPO): «A distancia del conjunto [Ulloa y
// Córdoba] por una calle se halla el molino… torre contrapeso coronada por pirámide lobulada y almenilla…
// Separada de la anterior por un pasillo se encuentra la hacienda de Casa Alegre… El señorío y frente
// principal, reconstruido en el año 1927, mezcla de neoclasicismo y arquitectura regionalista sevillana».
// Localización: finca catastral 0950805QB6305S (1900) frente a la iglesia, al norte de la C/ Iglesia; el
// señorío de dos plantas es la parte de 16.8 m sobre la calle ((133.5, 4.3)–(150.2, 2.3)), la portada el
// cuerpo de 7.5 m siguiente (LiDAR 8 m) y a su derecha el ala de dos plantas que vuelve hacia el norte
// (como en la foto municipal, tomada desde el oeste). El Molino: torre de contrapeso de 4 × 4 m y 13–14 m en
// el LiDAR en (97.6, −4.3), junto a la calle. La rampa con piedras de molino de la foto no se ha podido situar
// con seguridad en la ortofoto: no se modela. Las tres torres de contrapeso interiores de Casa Alegre
// (LiDAR ~12 m en (123, −28) y (136, −26)) no se pueden asignar a sus remates documentados: no se modelan.
function fachadaCATex() {
  // 16.8 × 8.4 m a 61 px/m: zócalo de ladrillo visto, recercados almagra, balcones y rejas, estrellas de David
  const W = 1024, Hh = 512, k = W / 16.8, Y = m => Hh - m * k;
  return tex(W, Hh, (g) => {
    g.fillStyle = '#f3f1ea'; g.fillRect(0, 0, W, Hh);
    for (let i = 0; i < 1600; i++) { g.fillStyle = `rgba(200,195,185,${Math.random() * 0.12})`; g.fillRect(Math.random() * W, Math.random() * Hh, 3, 3); }
    // zócalo de ladrillo visto (0–1.35 m)
    g.fillStyle = '#9c7a5c'; g.fillRect(0, Y(1.35), W, 1.35 * k);
    for (let r = 0; r < 18; r++) for (let x = -(r % 2) * 9; x < W; x += 18) { const v = 0.8 + Math.random() * 0.35; g.fillStyle = `rgb(${172 * v | 0},${130 * v | 0},${96 * v | 0})`; g.fillRect(x + 1, Y(1.35) + r * 4.6 + 1, 16, 3.4); }
    g.fillStyle = '#7a2a28'; g.fillRect(0, Y(1.42), W, 0.07 * k);
    // imposta entre plantas y cornisa de albero con dentículos de ladrillo
    g.fillStyle = '#7f3a2e'; g.fillRect(0, Y(3.75), W, 0.08 * k);
    g.fillStyle = '#d9b66a'; g.fillRect(0, Y(7.4), W, 0.75 * k);
    for (let x = 0; x < W; x += 14) { g.fillStyle = '#b07848'; g.fillRect(x, Y(6.9), 8, 0.16 * k); }
    g.fillStyle = '#c09a50'; g.fillRect(0, Y(6.68), W, 0.05 * k);
    const bays = [2.2, 6.3, 10.4, 14.5];
    const surround = (cx, y0, y1, w) => {
      g.fillStyle = '#9a2b2c'; g.fillRect((cx - w / 2 - 0.2) * k, Y(y1 + 0.2), (w + 0.4) * k, (y1 - y0 + 0.2) * k);
      // guardapolvo curvo (blanco con filete)
      g.fillStyle = '#e9e3d4'; g.beginPath(); g.ellipse(cx * k, Y(y1 + 0.32), (w / 2 + 0.38) * k, 0.24 * k, 0, Math.PI, 0); g.fill();
      g.strokeStyle = '#a88f6a'; g.lineWidth = 2; g.stroke();
    };
    bays.forEach((cx, i) => {
      // planta baja: ventana con reja
      surround(cx, 1.6, 3.45, 1.35);
      g.fillStyle = '#26302a'; g.fillRect((cx - 0.67) * k, Y(3.45), 1.35 * k, 1.85 * k);
      g.strokeStyle = '#111'; g.lineWidth = 3;
      for (let b = 0; b <= 7; b++) { g.beginPath(); g.moveTo((cx - 0.67 + b * 1.35 / 7) * k, Y(3.45)); g.lineTo((cx - 0.67 + b * 1.35 / 7) * k, Y(1.6)); g.stroke(); }
      for (const yy of [1.9, 2.6, 3.2]) { g.beginPath(); g.moveTo((cx - 0.67) * k, Y(yy)); g.lineTo((cx + 0.68) * k, Y(yy)); g.stroke(); }
      // planta alta: balcón (1.ª y 3.ª) o ventana con persiana (2.ª y 4.ª) con la estrella de David debajo
      const balc = i % 2 === 0, y0 = balc ? 4.05 : 4.55;
      surround(cx, y0, 6.05, 1.25);
      g.fillStyle = balc ? '#2f4a36' : '#263028'; g.fillRect((cx - 0.62) * k, Y(6.05), 1.25 * k, (6.05 - y0) * k);
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 2;
      for (let yy = y0 + 0.1; yy < 6.0; yy += 0.12) { g.beginPath(); g.moveTo((cx - 0.6) * k, Y(yy)); g.lineTo((cx + 0.6) * k, Y(yy)); g.stroke(); }
      g.beginPath(); g.moveTo(cx * k, Y(6.05)); g.lineTo(cx * k, Y(y0)); g.stroke();
      if (!balc) {
        g.fillStyle = '#b89a78'; g.fillRect((cx - 0.5) * k, Y(4.4), 1.0 * k, 0.6 * k);
        g.strokeStyle = '#6a4a32'; g.lineWidth = 3;
        const sx = cx * k, sy = Y(4.1), R = 0.24 * k;
        for (const rot of [0, Math.PI]) { g.beginPath(); for (let t = 0; t < 3; t++) { const a = rot - Math.PI / 2 + t * 2 * Math.PI / 3; t ? g.lineTo(sx + R * Math.cos(a), sy + R * Math.sin(a)) : g.moveTo(sx + R * Math.cos(a), sy + R * Math.sin(a)); } g.closePath(); g.stroke(); }
      }
    });
  });
}
function buildHaciendas(H, far, near, town, gh, mats) {
  const b = town.buildings.find(q => q.id === '0950805QB6305S'); if (!b) return;
  const g1 = b.g1 ?? gh(140, 2);
  mats.fachadaCA = new THREE.MeshStandardMaterial({ map: fachadaCATex(), roughness: 0.85 });
  const ms = near(150, 0, 250);
  // ── fachada del señorío y del ala derecha: lámina de 0.35 m sobre el muro con el alzado pintado
  // [extremo, extremo, desfase u, altura del alero sobre g1 (LiDAR de la parte − cubierta)]
  const fronts = [[[133.5, 4.3], [150.2, 2.3], 0, 7.15], [[157.4, -0.3], [169.9, -4.8], 0.2, 5.5]];
  for (const [A, B, uoff, eave] of fronts) {
    const E = edgeFrame(A, B, [0.12, 0.99], 0), L = E.L, d = 0.35;
    const yb = Math.min(gh(...A), gh(...B)) - 0.4, yt = g1 + eave;
    const M0 = new THREE.Matrix4().copy(E.m).setPosition((A[0] + B[0]) / 2, 0, (A[1] + B[1]) / 2);
    H.box(far, 'cal', M0, 0, (yb + yt) / 2, d / 2 - 0.02, L, yt - yb, d);
    // alzado: v = cota sobre la calle en el punto medio (el zócalo de ladrillo sigue la pendiente)
    const yS = gh((A[0] + B[0]) / 2, (A[1] + B[1]) / 2);
    const P4 = [[-L / 2, yb, d + 0.005], [L / 2, yb, d + 0.005], [L / 2, yt, d + 0.005], [-L / 2, yt, d + 0.005]].map(p => new THREE.Vector3(...p).applyMatrix4(M0).toArray());
    // el alzado (alero a 7.4 m en la textura) se ajusta a la altura real de cada cuerpo sobre la calle
    const u0 = uoff, u1 = uoff + L / 16.8, vk = 7.4 / 8.4 / (yt - yS);
    far.quad('fachadaCA', ...P4, [[u0, (yb - yS) * vk], [u1, (yb - yS) * vk], [u1, (yt - yS) * vk], [u0, (yt - yS) * vk]], new THREE.Vector3(0, 0, 1).transformDirection(M0).toArray());
    // tejaroz/cornisa volada
    H.box(far, 'pintura', M0, 0, yt + 0.06, d / 2 + 0.1, L + 0.1, 0.14, d + 0.25, C(0xd9b66a));
    SEGS.push([...E.A.map((v, i) => v), ...E.B]);
    // balcones de forja de la planta alta (1.ª y 3.ª calle del señorío)
    if (uoff === 0) for (const bx of [2.2, 10.4]) {
      const x = -L / 2 + bx, yB = yS + 4.0;
      H.box(ms, 'piedra', M0, x, yB, d + 0.22, 1.7, 0.1, 0.5);
      H.box(ms, 'hierro', M0, x, yB + 0.95, d + 0.45, 1.7, 0.04, 0.04);
      H.box(ms, 'hierro', M0, x, yB + 0.25, d + 0.45, 1.7, 0.03, 0.03);
      for (let s = -0.82; s <= 0.83; s += 0.12) H.box(ms, 'hierro', M0, x + s, yB + 0.5, d + 0.45, 0.02, 0.9, 0.02);
      for (const s of [-1, 1]) H.box(ms, 'hierro', M0, x + s * 0.84, yB + 0.5, d + 0.25, 0.02, 0.9, 0.42);
    }
    // rejas voladas de la planta baja
    for (const bx of [2.2, 6.3, 10.4, 14.5]) {
      if (bx > L * (uoff ? 1 : 1) - 1) continue;
      const x = -L / 2 + bx, y0 = yS + 1.55;
      for (let s = -0.7; s <= 0.71; s += 0.2) H.box(ms, 'hierro', M0, x + s, y0 + 0.95, d + 0.14, 0.025, 1.95, 0.025);
      for (const yy of [0, 0.7, 1.4, 1.95]) H.box(ms, 'hierro', M0, x, y0 + yy, d + 0.14, 1.45, 0.03, 0.03);
    }
  }
  // ── portada (1927): cuerpo almagra con arco de medio punto, rosca blanca, rótulo, faroles y remates;
  // a ambos lados de la puerta, dos cañones de hierro fundido del s. XIX hincados en vertical
  const A = [150.2, 2.3], B = [157.3, -0.2];
  const E = edgeFrame(A, B, [0.33, 0.94], 0), L = E.L, ys = gh((A[0] + B[0]) / 2, (A[1] + B[1]) / 2);
  const M = new THREE.Matrix4().copy(E.m).setPosition((A[0] + B[0]) / 2, ys, (A[1] + B[1]) / 2);
  const red = C(0x9b2a2c), white = C(0xf1eee6), Hp = Math.max(7.4, g1 + 7.9 - ys), aw = 1.7, spring = 3.3, d = 0.55, yC = 6.05;
  const pier = (L - 2 * aw) / 2;
  for (const s of [-1, 1]) H.box(far, 'pintura', M, s * (aw + pier / 2), (Hp - 0.4) / 2, d / 2, pier, Hp + 0.4, d, red);
  const fill = new THREE.Shape();
  fill.moveTo(-aw, spring); fill.lineTo(-aw, Hp); fill.lineTo(aw, Hp); fill.lineTo(aw, spring);
  for (let i = 1; i < 16; i++) { const t = i / 16 * Math.PI; fill.lineTo(aw * Math.cos(t), spring + aw * Math.sin(t)); }
  fill.lineTo(-aw, spring);
  far.geo('pintura', new THREE.ExtrudeGeometry(fill, { depth: d, bevelEnabled: false, curveSegments: 16 }), M, red);
  // rosca y jambas blancas, impostas
  const ring = new THREE.Shape(); ring.absarc(0, spring, aw + 0.32, 0, Math.PI, false); ring.lineTo(-aw, spring); ring.absarc(0, spring, aw, Math.PI, 0, true); ring.lineTo(aw + 0.32, spring);
  far.geo('pintura', new THREE.ExtrudeGeometry(ring, { depth: 0.08, bevelEnabled: false, curveSegments: 16 }), H.mul(M, H.tr(0, 0, d)), white);
  for (const s of [-1, 1]) {
    H.box(far, 'pintura', M, s * (aw + 0.16), spring / 2, d + 0.04, 0.32, spring, 0.08, white);
    H.box(far, 'pintura', M, s * (aw + 0.3), spring, d + 0.06, 0.62, 0.14, 0.14, white);
  }
  // paños blancos del ático y cornisas
  for (const s of [-1, 1]) H.box(far, 'pintura', M, s * 1.55, (yC + Hp) / 2, d + 0.02, 2.3, Hp - yC - 0.6, 0.04, white);
  H.box(far, 'pintura', M, 0, yC, d / 2 + 0.06, L + 0.2, 0.16, d + 0.2, red);
  H.box(far, 'pintura', M, 0, Hp + 0.06, d / 2 + 0.05, L + 0.25, 0.16, d + 0.25, red);
  H.box(far, 'pintura', M, 0, 0.18, d / 2 + 0.1, L + 0.2, 0.36, d + 0.3, C(0x7d2424));
  // rótulo «Hacienda Casa Alegre» (letras oscuras sobre lápida blanca, sobre la clave del arco)
  H.box(far, 'pintura', M, 0, 5.6, d + 0.03, 1.5, 0.58, 0.05, white);
  signQuad(far, M, 0, 5.6, d + 0.06, 1.36, 0.46, signUV('HACIENDA\nCASA ALEGRE', 1.36 / 0.46, { bg: '#f1eee6', fg: '#2a2422', font: 'Georgia, serif' }));
  // remates: pedestales y perinolas
  const fin = H.lathe([[0, 0], [0.16, 0], [0.16, 0.1], [0.08, 0.16], [0.17, 0.32], [0.12, 0.48], [0.04, 0.55], [0.05, 0.62], [0, 0.7]], 10);
  for (const s of [-1, 1]) { H.box(far, 'pintura', M, s * (L / 2 - 0.3), Hp + 0.35, d / 2, 0.5, 0.45, 0.5, white); far.geo('pintura', fin, H.mul(M, H.tr(s * (L / 2 - 0.3), Hp + 0.58, d / 2)), white); }
  // portón de madera oscura de dos hojas (en el fondo del arco)
  const door = new THREE.Shape(); door.moveTo(-aw, 0); door.lineTo(aw, 0); door.lineTo(aw, spring);
  for (let i = 1; i < 16; i++) { const t = i / 16 * Math.PI; door.lineTo(aw * Math.cos(t), spring + aw * Math.sin(t)); }
  far.geo('pintura', new THREE.ExtrudeGeometry(door, { depth: 0.08, bevelEnabled: false, curveSegments: 16 }), H.mul(M, H.tr(0, 0, 0.1)), C(0x1c1d1f));
  H.box(ms, 'hierro', M, 0, (spring + aw) / 2, 0.2, 0.05, spring + aw - 0.1, 0.03);
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) H.box(ms, 'hierro', M, s * (0.3 + 0.45 * (i % 3)), 0.6 + Math.floor(i / 3) * 2.2, 0.2, 0.08, 0.08, 0.03);
  // cañones de hierro (boca arriba, ligeramente inclinados contra los machones)
  const can = H.lathe([[0, 0], [0.17, 0], [0.18, 0.12], [0.16, 0.2], [0.17, 0.26], [0.14, 0.3], [0.13, 1.0], [0.15, 1.04], [0.15, 1.12], [0.1, 1.15], [0.07, 1.15], [0.07, 1.0], [0, 1.0]], 12);
  for (const s of [-1, 1]) far.geo('hierro', can, H.mul(M, H.tr(s * (aw + 0.25), -0.08, d + 0.42), H.rotZ(-s * 0.08), H.rotX(-0.1)));
  // faroles de pared
  for (const s of [-1, 1]) {
    H.box(ms, 'hierro', M, s * (aw + 0.75), 3.55, d + 0.2, 0.06, 0.06, 0.35);
    H.box(ms, 'hierro', M, s * (aw + 0.75), 3.35, d + 0.38, 0.32, 0.05, 0.32);
    H.box(ms, 'farol', M, s * (aw + 0.75), 3.1, d + 0.38, 0.26, 0.42, 0.26);
    H.box(ms, 'hierro', M, s * (aw + 0.75), 2.86, d + 0.38, 0.3, 0.05, 0.3);
  }
  SEGS.push([...new THREE.Vector3(-L / 2, 0, d + 0.3).applyMatrix4(M).toArray().filter((v, i) => i !== 1), ...new THREE.Vector3(-aw, 0, d + 0.3).applyMatrix4(M).toArray().filter((v, i) => i !== 1)]);
  SEGS.push([...new THREE.Vector3(aw, 0, d + 0.3).applyMatrix4(M).toArray().filter((v, i) => i !== 1), ...new THREE.Vector3(L / 2, 0, d + 0.3).applyMatrix4(M).toArray().filter((v, i) => i !== 1)]);

  // ── El Molino: torre de contrapeso encalada con pilastras almagra, cornisa, pirámide lobulada y almenilla
  const tx = 97.6, tz = -4.3, ang = Math.atan2(14.5, 3.2), Ft = frameAt(tx, tz, ang), yt0 = gh(tx, tz + 3);
  const Mt = fm(Ft, 0, yt0, 0), s4 = 4.0, hb = 11.6;
  H.box(far, 'cal', Mt, 0, (hb - 0.5) / 2, 0, s4, hb + 0.5, s4);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) H.box(far, 'almagra', Mt, sx * (s4 / 2 - 0.15), hb / 2, sz * (s4 / 2 - 0.15), 0.34, hb, 0.34);
  H.box(far, 'cal', Mt, 0, hb + 0.12, 0, s4 + 0.3, 0.24, s4 + 0.3);
  H.box(far, 'almagra', Mt, 0, hb - 0.3, 0, s4 + 0.06, 0.12, s4 + 0.06);
  // ventanucos (respiraderos del contrapeso)
  for (const [x, z, ry] of [[0, s4 / 2 + 0.01, 0], [0, -s4 / 2 - 0.01, 0], [s4 / 2 + 0.01, 0, 1], [-s4 / 2 - 0.01, 0, 1]]) H.box(far, 'vidrio', Mt, x, 8.6, z, ry ? 0.04 : 0.5, 0.9, ry ? 0.5 : 0.04);
  // pirámide lobulada (cuatro faldones convexos) y almenilla escalonada de remate
  const pyr = new THREE.LatheGeometry([[0, 0], [2.0, 0], [1.75, 0.45], [1.35, 0.95], [0.85, 1.4], [0.35, 1.75], [0, 1.85]].map(p => new THREE.Vector2(p[0], p[1])), 4);
  pyr.rotateY(Math.PI / 4); pyr.computeVertexNormals();
  far.geo('cal', pyr, H.mul(Mt, H.tr(0, hb + 0.24, 0)));
  H.box(far, 'cal', Mt, 0, hb + 2.15, 0, 0.36, 0.3, 0.36);
  far.geo('cal', H.pyramidGeo(4, 0.2, 0.35, Math.PI / 4), H.mul(Mt, H.tr(0, hb + 2.3, 0)));
  segRect(Ft, 0, 0, s4 / 2, s4 / 2);
}

// ═════════════════════════ 6. ANTENA DE TELEFONÍA (Mampela) ═════════════════════════
// LiDAR: pico aislado de 26 m en (−572, −493.5) (1–2 celdas); la ortofoto muestra un fuste con su sombra
// alargada junto a una caseta de equipos. Se modela un monoposte de acero con plataforma y paneles
// sectoriales (tipo habitual; el modelo exacto no se ha podido documentar).
function buildAntena(H, far, gh, hide) {
  const x = -574.0, z = -494.0, h = 26, y = gh(x, z), M = tr0(x, y, z);
  hide.push([x, z, 4.5]);
  far.geo('acero', new THREE.CylinderGeometry(0.28, 0.6, h - 2, 12).translate(0, (h - 2) / 2, 0), M);
  H.box(far, 'hormigon', M, 0, 0.15, 0, 2.2, 0.6, 2.2);
  // plataforma triangular con barandilla y tres sectores de dos paneles
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI * 2 / 3, K = H.mul(M, H.rotY(a));
    H.box(far, 'acero', K, 0, h - 2.6, 1.0, 0.12, 0.12, 2.0);
    H.box(far, 'acero', K, 0, h - 1.6, 1.9, 2.2, 0.08, 0.08);
    for (const s of [-0.6, 0.6]) H.box(far, 'pintura', K, s, h - 1.2, 1.95, 0.32, 2.2, 0.14, C(0xe8e8e6));
    H.box(far, 'acero', K, 0, h - 2.0, 1.6, 0.06, 1.3, 0.06);
  }
  far.geo('acero', new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6).translate(0, h + 1.0, 0), M);
  far.geo('pintura', new THREE.CylinderGeometry(0.35, 0.35, 0.18, 16).rotateX(Math.PI / 2).translate(0, h - 3.4, 0.55), M, C(0xe8e8e6));
  segRect(frameAt(x, z, 0), 0, 0, 1.1, 1.1);
}

// ───────────────────────── API ─────────────────────────
export function buildAfueras2(H, far, near, town, gh, mats, hide) {
  signs.length = 0;
  const ids = [];
  const safe = (name, fn) => { try { const r = fn(); if (Array.isArray(r)) ids.push(...r); } catch (e) { console.warn('landmarks-afueras2:', name, e); } };
  safe('rotondas', () => buildRotondas(far, gh));
  safe('polideportivo', () => buildPolideportivo(H, far, near, gh, hide));
  safe('colegios', () => buildSchools(H, far, near, town, gh));
  safe('supermercados', () => buildSupers(H, far, near, town, gh));
  safe('haciendas Casa Alegre y El Molino', () => buildHaciendas(H, far, near, town, gh, mats));
  safe('antena', () => buildAntena(H, far, gh, hide));
  mats.rotulos = new THREE.MeshStandardMaterial({ map: drawAtlas(), roughness: 0.45, metalness: 0.02 });
  return ids;
}
