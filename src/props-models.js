// Modelos de mobiliario urbano (geometría low/mid-poly con color por vértice) y su atlas de texturas.
// Todas las piezas comparten formato: no indexadas, con position / normal / color / uv / glow, para que
// cualquier combinación se pueda fusionar o instanciar con el mismo material (streetMaterial).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ───────────────────────── atlas (canvas) ─────────────────────────
// Rejilla de 8×4 celdas de 128 px. Celda 0 = blanco (partes sin textura).
const CELL = 128, COLS = 8, ROWS = 4, AW = CELL * COLS, AH = CELL * ROWS;
export const TEX = { white: 0, stop: 1, ceda: 2, peatones: 3, prohibida: 4, espejo: 5, correos: 6, tapaRed: 7, tapaCuad: 8, alcorque: 9, bus: 10, panel: 11, rejilla: 12, tapaRed2: 13, glorieta: 14 };
// rectángulo UV [u0, v0, u1, v1] de una celda (con margen para el mipmap)
export function cellUV(i, inset = 3) {
  const cx = i % COLS, cy = Math.floor(i / COLS);
  return [(cx * CELL + inset) / AW, 1 - ((cy + 1) * CELL - inset) / AH, ((cx + 1) * CELL - inset) / AW, 1 - (cy * CELL + inset) / AH];
}
const W_UV = (() => { const r = cellUV(0, 20); return [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2]; })();

function poly(g, n, r, a0, cx = 64, cy = 64) {
  g.beginPath();
  for (let i = 0; i < n; i++) { const a = a0 + i * Math.PI * 2 / n; g.lineTo(cx + Math.cos(a) * r, cy - Math.sin(a) * r); }
  g.closePath();
}
function noise(g, n, a, seed = 1) {
  let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) { const v = r() * 255 | 0; g.fillStyle = `rgba(${v},${v},${v},${a})`; g.fillRect(r() * CELL, r() * CELL, 1 + r() * 2, 1 + r() * 2); }
}
const DRAW = {
  [TEX.white]: g => { g.fillStyle = '#fff'; g.fillRect(0, 0, CELL, CELL); },
  [TEX.stop]: g => {   // R-2: octógono rojo, orla blanca, «STOP»
    g.fillStyle = '#fff'; poly(g, 8, 64, Math.PI / 8); g.fill();
    g.fillStyle = '#c4122f'; poly(g, 8, 58, Math.PI / 8); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2.5; poly(g, 8, 53, Math.PI / 8); g.stroke();
    g.fillStyle = '#fff'; g.font = 'bold 34px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('STOP', 64, 66);
  },
  [TEX.glorieta]: g => {   // R-402: intersección de sentido giratorio obligatorio (disco azul, tres flechas blancas)
    g.fillStyle = '#fff'; g.fillRect(0, 0, CELL, CELL);
    g.fillStyle = '#1d4f9c'; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 9;
    for (let i = 0; i < 3; i++) {
      const a0 = i * 2 * Math.PI / 3 - Math.PI / 2, a1 = a0 + 1.45;
      g.beginPath(); g.arc(64, 64, 34, a0, a1); g.stroke();
      const hx = 64 + Math.cos(a0) * 34, hz = 64 + Math.sin(a0) * 34, tx = Math.sin(a0), tz = -Math.cos(a0);   // punta en sentido antihorario visto de frente
      g.beginPath(); g.moveTo(hx + tx * 14, hz + tz * 14); g.lineTo(hx - tz * 11, hz + tx * 11); g.lineTo(hx + tz * 11, hz - tx * 11); g.closePath(); g.fill();
    }
  },
  [TEX.ceda]: g => {   // R-1: triángulo invertido, orla roja
    g.fillStyle = '#c4122f'; poly(g, 3, 64, -Math.PI / 2); g.fill();
    g.fillStyle = '#fff'; poly(g, 3, 40, -Math.PI / 2); g.fill();
  },
  [TEX.peatones]: g => {   // S-13: paso para peatones
    g.fillStyle = '#fff'; g.fillRect(0, 0, CELL, CELL);
    g.fillStyle = '#1d5bb0'; g.fillRect(5, 5, CELL - 10, CELL - 10);
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(64, 16); g.lineTo(114, 108); g.lineTo(14, 108); g.closePath(); g.fill();
    g.fillStyle = '#111';
    for (let i = 0; i < 5; i++) { g.beginPath(); const y = 100; g.moveTo(26 + i * 16, y); g.lineTo(36 + i * 16, y); g.lineTo(40 + i * 16, y - 7); g.lineTo(30 + i * 16, y - 7); g.fill(); }
    // peatón
    g.beginPath(); g.arc(66, 44, 6, 0, 7); g.fill();
    g.lineWidth = 6; g.strokeStyle = '#111'; g.lineCap = 'round';
    g.beginPath(); g.moveTo(64, 52); g.lineTo(60, 72); g.lineTo(50, 88); g.moveTo(60, 72); g.lineTo(70, 88); g.moveTo(63, 56); g.lineTo(52, 66); g.moveTo(63, 56); g.lineTo(74, 64); g.stroke();
  },
  [TEX.prohibida]: g => {   // R-101: entrada prohibida
    g.fillStyle = '#fff'; g.beginPath(); g.arc(64, 64, 64, 0, 7); g.fill();
    g.fillStyle = '#c4122f'; g.beginPath(); g.arc(64, 64, 60, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.fillRect(18, 52, 92, 24);
  },
  [TEX.espejo]: g => {   // espejo convexo: cielo, fachadas y suelo deformados
    const gr = g.createRadialGradient(54, 50, 4, 64, 64, 64);
    gr.addColorStop(0, '#f4f8fb'); gr.addColorStop(0.35, '#b9cfdf'); gr.addColorStop(0.75, '#8b97a1'); gr.addColorStop(1, '#4a4f55');
    g.fillStyle = gr; g.fillRect(0, 0, CELL, CELL);
    g.fillStyle = 'rgba(240,236,226,.55)'; g.beginPath(); g.ellipse(64, 86, 60, 26, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(70,70,74,.45)'; g.beginPath(); g.ellipse(64, 108, 54, 16, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,255,255,.7)'; g.beginPath(); g.ellipse(44, 36, 16, 8, -0.6, 0, 7); g.fill();
  },
  [TEX.correos]: g => {   // frontal del buzón: amarillo con corona y corneta azules
    g.fillStyle = '#f5c400'; g.fillRect(0, 0, CELL, CELL);
    g.fillStyle = '#123f8c';
    g.beginPath(); g.arc(64, 62, 22, 0, 7); g.fill();
    g.fillStyle = '#f5c400'; g.beginPath(); g.arc(64, 62, 13, 0, 7); g.fill();
    g.fillStyle = '#123f8c'; g.fillRect(40, 30, 48, 8); for (let i = 0; i < 5; i++) g.fillRect(40 + i * 11, 22, 5, 10);
    g.font = 'bold 18px Arial, sans-serif'; g.textAlign = 'center'; g.fillText('CORREOS', 64, 108);
    g.fillStyle = '#222'; g.fillRect(30, 4, 68, 8);
  },
  [TEX.tapaRed]: g => {   // tapa de saneamiento redonda (fundición)
    g.fillStyle = '#56544f'; g.beginPath(); g.arc(64, 64, 64, 0, 7); g.fill();
    g.strokeStyle = '#2f2e2b'; g.lineWidth = 5; g.beginPath(); g.arc(64, 64, 58, 0, 7); g.stroke();
    g.lineWidth = 3; for (let r = 16; r < 52; r += 9) { g.beginPath(); g.arc(64, 64, r, 0, 7); g.stroke(); }
    for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g.beginPath(); g.moveTo(64 + Math.cos(a) * 16, 64 + Math.sin(a) * 16); g.lineTo(64 + Math.cos(a) * 52, 64 + Math.sin(a) * 52); g.stroke(); }
    g.fillStyle = '#6e6b64'; g.beginPath(); g.arc(64, 64, 13, 0, 7); g.fill();
    g.fillStyle = '#2f2e2b'; g.font = 'bold 9px Arial'; g.textAlign = 'center'; g.fillText('ALJARAFESA', 64, 67);
    noise(g, 500, 0.12, 3);
  },
  [TEX.tapaRed2]: g => {   // tapa redonda de pluviales con rejilla
    g.fillStyle = '#4c4a46'; g.beginPath(); g.arc(64, 64, 64, 0, 7); g.fill();
    g.fillStyle = '#2a2927'; for (let y = 22; y < 110; y += 10) g.fillRect(24, y, 80, 4);
    g.strokeStyle = '#2a2927'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 57, 0, 7); g.stroke();
    noise(g, 500, 0.12, 5);
  },
  [TEX.tapaCuad]: g => {   // arqueta cuadrada de telecomunicaciones
    g.fillStyle = '#6a6862'; g.fillRect(0, 0, CELL, CELL);
    g.strokeStyle = '#3a3936'; g.lineWidth = 6; g.strokeRect(6, 6, CELL - 12, CELL - 12);
    g.lineWidth = 2; for (let i = -CELL; i < CELL; i += 12) { g.beginPath(); g.moveTo(i + 14, 14); g.lineTo(i + 14 + 100, 114); g.stroke(); g.beginPath(); g.moveTo(i + 114, 14); g.lineTo(i + 14, 114); g.stroke(); }
    g.fillStyle = '#6a6862'; g.fillRect(44, 48, 40, 32); g.fillStyle = '#2b2a28'; g.font = 'bold 30px Arial'; g.textAlign = 'center'; g.fillText('T', 64, 75);
    noise(g, 500, 0.12, 7);
  },
  [TEX.alcorque]: g => {   // alcorque: tierra con hojas secas
    g.fillStyle = '#5a4430'; g.fillRect(0, 0, CELL, CELL);
    let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 900; i++) { const v = 50 + r() * 60 | 0; g.fillStyle = `rgba(${v + 30},${v + 12},${v - 10},.7)`; g.fillRect(r() * CELL, r() * CELL, 2 + r() * 3, 2 + r() * 2); }
    for (let i = 0; i < 40; i++) { g.fillStyle = r() < 0.5 ? 'rgba(120,110,50,.8)' : 'rgba(150,100,40,.8)'; g.beginPath(); g.ellipse(r() * CELL, r() * CELL, 4, 2, r() * 3, 0, 7); g.fill(); }
  },
  [TEX.rejilla]: g => {   // rejilla de fundición para alcorque
    g.clearRect(0, 0, CELL, CELL); g.fillStyle = '#5a4430'; g.fillRect(0, 0, CELL, CELL);
    g.strokeStyle = '#232220'; g.lineWidth = 5;
    for (let r = 18; r < 64; r += 11) { g.beginPath(); g.rect(64 - r, 64 - r, r * 2, r * 2); g.stroke(); }
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; g.beginPath(); g.moveTo(64 + Math.cos(a) * 18, 64 + Math.sin(a) * 18); g.lineTo(64 + Math.cos(a) * 90, 64 + Math.sin(a) * 90); g.stroke(); }
    g.lineWidth = 8; g.strokeRect(4, 4, CELL - 8, CELL - 8);
  },
  [TEX.bus]: g => {   // panel informativo del Consorcio de Transportes
    g.fillStyle = '#f4f2ea'; g.fillRect(0, 0, CELL, CELL);
    g.fillStyle = '#1b7a4d'; g.fillRect(0, 0, CELL, 30);
    g.fillStyle = '#fff'; g.font = 'bold 15px Arial'; g.textAlign = 'center'; g.fillText('CONSORCIO', 64, 20);
    g.fillStyle = '#1b7a4d'; g.font = 'bold 22px Arial'; g.fillText('M-152', 64, 58); g.fillText('M-153', 64, 84);
    g.fillStyle = '#888'; for (let i = 0; i < 4; i++) g.fillRect(14, 94 + i * 8, 100 - i * 15, 3);
  },
  [TEX.panel]: g => {   // cartel publicitario retroiluminado de la marquesina
    const gr = g.createLinearGradient(0, 0, 0, CELL); gr.addColorStop(0, '#e9b44c'); gr.addColorStop(0.55, '#d9573a'); gr.addColorStop(1, '#5b2a4e');
    g.fillStyle = gr; g.fillRect(0, 0, CELL, CELL);
    g.fillStyle = 'rgba(255,255,255,.9)'; g.font = 'bold 20px Georgia, serif'; g.textAlign = 'center'; g.fillText('FERIA', 64, 40); g.font = '13px Georgia, serif'; g.fillText('Palomares del Río', 64, 60);
    g.fillStyle = 'rgba(255,240,200,.85)'; g.beginPath(); g.arc(64, 96, 16, 0, 7); g.fill();
  },
};
let ATLAS = null;
export function atlasTexture() {
  if (ATLAS) return ATLAS;
  const c = document.createElement('canvas'); c.width = AW; c.height = AH;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, AW, AH);
  for (const [k, f] of Object.entries(DRAW)) {
    const i = +k, x = (i % COLS) * CELL, y = Math.floor(i / COLS) * CELL;
    g.save(); g.translate(x, y); g.beginPath(); g.rect(0, 0, CELL, CELL); g.clip();
    if (i !== TEX.white) { g.fillStyle = '#888'; g.fillRect(0, 0, CELL, CELL); }
    f(g); g.restore();
  }
  ATLAS = new THREE.CanvasTexture(c); ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 4;
  return ATLAS;
}

// ───────────────────────── material con brillo nocturno ─────────────────────────
// glow (atributo por vértice) marca los vidrios de los faroles; uGlowK lo enciende de noche.
export const glowUniform = { value: 0 };
export function streetMaterial(opts = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: atlasTexture(), roughness: 0.62, metalness: 0.22, ...opts });
  m.onBeforeCompile = sh => {
    sh.uniforms.uGlowK = glowUniform;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow; varying float vGlow;')
      // farola derribada o muy doblada (src/systems/fisica.js la gira con la matriz del objeto o de la
      // instancia): si su eje vertical se tumba, el vidrio deja de lucir
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 upAx = (modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        #ifdef USE_INSTANCING
          upAx = (modelMatrix * instanceMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        #endif
        float upL = length(upAx);
        vGlow = upL > 1e-5 ? glow * smoothstep(0.55, 0.8, upAx.y / upL) : 0.0;
        vLed = step(1.25, glow);`).replace('varying float vGlow;', 'varying float vGlow; varying float vLed;');
    // glow ≥ 1.25: luminaria LED (columnas, báculos, postes del tendido) → blanco neutro; < 1.25: farol clásico
    // (fernandinas, faroles de pared y de villa) → cálido
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow; varying float vLed; uniform float uGlowK;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += mix(vec3(1.0, 0.74, 0.40), vec3(1.0, 0.93, 0.82), vLed) * vGlow * uGlowK;');
  };
  m.customProgramCacheKey = () => 'street-glow';
  return m;
}

// ───────────────────────── kit de piezas ─────────────────────────
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
function mat({ t = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
  return _m4.compose(_v.set(t[0], t[1], t[2]), _q.setFromEuler(_e.set(r[0], r[1], r[2], 'YXZ')), _s.set(s[0], s[1], s[2]));
}

export class Kit {
  constructor() { this.parts = []; }
  // geo: geometría de three; color: hex/Color; o: {t,r,s, flat, tex:celda, glow, uvRect}
  add(geo, color, o = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.applyMatrix4(mat(o));
    if (o.flat || !g.attributes.normal) { g.deleteAttribute('normal'); g.computeVertexNormals(); }
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3), uv = new Float32Array(n * 2), gl = new Float32Array(n);
    _c.set(color);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    if (o.tex != null && g.attributes.uv) {
      const [u0, v0, u1, v1] = o.uvRect || cellUV(o.tex), src = g.attributes.uv;
      for (let i = 0; i < n; i++) { uv[i * 2] = u0 + (u1 - u0) * src.getX(i); uv[i * 2 + 1] = v0 + (v1 - v0) * src.getY(i); }
    } else for (let i = 0; i < n; i++) { uv[i * 2] = W_UV[0]; uv[i * 2 + 1] = W_UV[1]; }
    if (o.glow) gl.fill(o.glow);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('glow', new THREE.BufferAttribute(gl, 1));
    this.parts.push(g);
    return this;
  }
  box(w, h, d, color, o) { return this.add(new THREE.BoxGeometry(w, h, d), color, o); }
  cyl(rt, rb, h, seg, color, o, open = false) { return this.add(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), color, o); }
  sphere(r, ws, hs, color, o) { return this.add(new THREE.SphereGeometry(r, ws, hs), color, o); }
  // perfil de revolución [[r, y], ...] de abajo arriba
  lathe(prof, seg, color, o) { return this.add(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg), color, o); }
  // barra prismática entre dos puntos 3D
  rod(a, b, th, color, sides = 0) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz);
    const g = sides ? new THREE.CylinderGeometry(th / 2, th / 2, L, sides, 1, true) : new THREE.BoxGeometry(th, L, th);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / L, dy / L, dz / L));
    g.applyQuaternion(q); g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    return this.add(g, color);
  }
  // polilínea de barras
  path(pts, th, color, sides = 0) { for (let i = 0; i + 1 < pts.length; i++) this.rod(pts[i], pts[i + 1], th, color, sides); return this; }
  // incorpora otro kit transformado
  kit(k, o) {
    const m = mat(o).clone();
    for (const p of k.parts) this.parts.push(p.clone().applyMatrix4(m));
    return this;
  }
  geo() { return mergeGeometries(this.parts); }
}

// fuste estriado: cilindro con radio alterno entre aristas
function fluted(rt, rb, h, flutes, depth) {
  const g = new THREE.CylinderGeometry(rt, rb, h, flutes * 2, 1, true);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x), k = Math.round(a / (Math.PI / flutes));
    if (k % 2) { p.setX(i, x * (1 - depth)); p.setZ(i, z * (1 - depth)); }
  }
  g.deleteAttribute('normal');
  return g;
}

// ───────────────────────── faroles ─────────────────────────
const IRON = '#18191b', IRON2 = '#26282b', GLASS = '#f3ead2', GALV = '#8f969b';

// farol de cuatro caras con tejadillo; base del farol en y=0, altura total ~0.95 m
function lantern(scale = 1) {
  const k = new Kit(), s = scale;
  k.box(0.2 * s, 0.05 * s, 0.2 * s, IRON, { t: [0, 0.025 * s, 0] });
  k.lathe([[0.05, -0.12], [0.09, -0.05], [0.1, 0], [0, 0]].map(([r, y]) => [r * s, y * s]), 8, IRON);
  // vidrios (tronco de pirámide invertido)
  k.cyl(0.26 * s, 0.155 * s, 0.52 * s, 4, GLASS, { t: [0, 0.31 * s, 0], r: [0, Math.PI / 4, 0], glow: 1, flat: true });
  // montantes de las aristas
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.rod([sx * 0.112 * s, 0.05 * s, sz * 0.112 * s], [sx * 0.186 * s, 0.58 * s, sz * 0.186 * s], 0.022 * s, IRON);
  // aro superior y crestería
  k.box(0.42 * s, 0.035 * s, 0.42 * s, IRON, { t: [0, 0.6 * s, 0] });
  k.box(0.38 * s, 0.03 * s, 0.38 * s, IRON2, { t: [0, 0.2 * s, 0] });
  // tejadillo a cuatro aguas con vuelo
  k.cyl(0.02 * s, 0.33 * s, 0.2 * s, 4, IRON, { t: [0, 0.72 * s, 0], r: [0, Math.PI / 4, 0], flat: true });
  k.cyl(0.07 * s, 0.07 * s, 0.07 * s, 6, IRON, { t: [0, 0.83 * s, 0] });
  k.sphere(0.045 * s, 6, 4, IRON, { t: [0, 0.89 * s, 0] });
  k.cyl(0.0, 0.018 * s, 0.1 * s, 4, IRON, { t: [0, 0.97 * s, 0] });
  // remates en las esquinas del tejadillo
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.sphere(0.022 * s, 4, 3, IRON, { t: [sx * 0.2 * s, 0.63 * s, sz * 0.2 * s] });
  return k;
}

// columna fernandina (basa, fuste estriado, capitel); devuelve [kit, altura del capitel]
function fernColumn(H = 3.15) {
  const k = new Kit();
  k.box(0.44, 0.1, 0.44, IRON, { t: [0, 0.05, 0] });
  k.box(0.36, 0.06, 0.36, IRON2, { t: [0, 0.13, 0] });
  // basa abalaustrada
  k.lathe([[0.17, 0.16], [0.17, 0.22], [0.15, 0.25], [0.155, 0.3], [0.13, 0.36], [0.14, 0.5], [0.12, 0.62], [0.085, 0.7], [0.1, 0.74], [0.1, 0.78], [0.08, 0.8]], 12, IRON);
  // fuste estriado en dos tramos con anillo intermedio
  const h1 = H * 0.42 - 0.8, h2 = H - 0.25 - H * 0.42 - 0.05;
  k.add(fluted(0.07, 0.08, h1, 8, 0.14), IRON, { t: [0, 0.8 + h1 / 2, 0] });
  const yr = 0.8 + h1;
  k.lathe([[0.08, yr], [0.1, yr + 0.02], [0.1, yr + 0.06], [0.075, yr + 0.09]], 10, IRON);
  k.add(fluted(0.058, 0.07, h2, 8, 0.14), IRON, { t: [0, yr + 0.09 + h2 / 2, 0] });
  // capitel con collarino y ábaco
  const yc = yr + 0.09 + h2;
  k.lathe([[0.058, yc], [0.075, yc + 0.02], [0.065, yc + 0.05], [0.07, yc + 0.08], [0.11, yc + 0.16], [0.13, yc + 0.2], [0.13, yc + 0.22], [0, yc + 0.22]], 10, IRON);
  k.box(0.24, 0.04, 0.24, IRON, { t: [0, yc + 0.24, 0] });
  return [k, yc + 0.26];
}

export function geoFernandina() {
  const [k, top] = fernColumn(3.2);
  // cuello y cartelas que sostienen el farol
  k.cyl(0.04, 0.05, 0.2, 8, IRON, { t: [0, top + 0.1, 0] });
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4, ca = Math.cos(a), sa = Math.sin(a);
    k.path([[ca * 0.05, top + 0.02, sa * 0.05], [ca * 0.12, top + 0.1, sa * 0.12], [ca * 0.1, top + 0.2, sa * 0.1], [ca * 0.06, top + 0.26, sa * 0.06]], 0.018, IRON);
  }
  k.kit(lantern(1), { t: [0, top + 0.27, 0] });
  return { geo: k.geo(), lights: [[0, top + 0.6, 0]] };
}

// fernandina de 2 o 3 brazos (plazas)
export function geoFernandinaBrazos(n) {
  const [k, top] = fernColumn(3.5);
  k.cyl(0.045, 0.055, 0.35, 8, IRON, { t: [0, top + 0.175, 0] });
  k.lathe([[0.05, top + 0.35], [0.1, top + 0.4], [0.1, top + 0.44], [0.04, top + 0.48]], 10, IRON);
  const lights = [], R = 0.62, yA = top + 0.42;
  for (let i = 0; i < n; i++) {
    const a = (n === 2 ? 0 : Math.PI / 2) + i * Math.PI * 2 / n, ca = Math.cos(a), sa = Math.sin(a);
    const P = (r, y) => [ca * r, y, sa * r];
    // brazo en S con voluta inferior
    k.path([P(0.05, yA), P(0.25, yA + 0.03), P(0.45, yA + 0.02), P(R - 0.05, yA + 0.06), P(R, yA + 0.14)], 0.035, IRON, 6);
    k.path([P(0.05, top - 0.25), P(0.18, top - 0.12), P(0.3, yA - 0.04), P(0.42, yA)], 0.025, IRON, 5);
    k.add(new THREE.TorusGeometry(0.06, 0.012, 4, 10), IRON, { t: P(0.3, yA - 0.1), r: [0, -a, 0] });
    k.kit(lantern(0.9), { t: P(R, yA + 0.14) });
    lights.push(P(R, yA + 0.14 + 0.3));
  }
  // remate central: bola y aguja
  k.sphere(0.08, 8, 6, IRON, { t: [0, top + 0.56, 0] });
  k.cyl(0, 0.025, 0.25, 5, IRON, { t: [0, top + 0.74, 0] });
  return { geo: k.geo(), lights };
}

// farol de brazo sobre fachada: pletina en z=0 (pared), brazo hacia +z; el farol queda ~0.25 m por encima del anclaje
export function geoFarolPared() {
  const k = new Kit();
  k.box(0.16, 0.42, 0.03, IRON, { t: [0, 0, 0.015] });
  k.path([[0, 0.12, 0.03], [0, 0.12, 0.3], [0, 0.13, 0.5], [0, 0.18, 0.58], [0, 0.24, 0.6]], 0.03, IRON, 6);
  k.path([[0, -0.17, 0.03], [0, -0.1, 0.2], [0, 0.02, 0.36], [0, 0.11, 0.44]], 0.022, IRON, 5);
  k.add(new THREE.TorusGeometry(0.07, 0.012, 4, 10), IRON, { t: [0, 0.0, 0.25], r: [0, Math.PI / 2, 0] });
  k.kit(lantern(0.85), { t: [0, 0.24, 0.6] });
  return { geo: k.geo(), lights: [[0, 0.55, 0.6]] };
}

// báculo moderno de avenida: fuste troncocónico galvanizado y luminaria LED en brazo hacia +z
export function geoBaculo(H = 9) {
  const k = new Kit();
  k.box(0.36, 0.03, 0.36, GALV, { t: [0, 0.015, 0] });
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.cyl(0.018, 0.018, 0.05, 6, '#55595c', { t: [sx * 0.13, 0.055, sz * 0.13] });
  k.cyl(0.1, 0.12, 0.5, 10, '#7f868b', { t: [0, 0.27, 0] });
  k.box(0.08, 0.2, 0.02, '#6c7377', { t: [0, 0.8, 0.095] });   // portezuela de registro
  k.cyl(0.055, 0.095, H - 0.5, 10, GALV, { t: [0, 0.5 + (H - 0.5) / 2, 0] });
  // brazo curvo
  const pts = [];
  for (let i = 0; i <= 6; i++) { const a = i / 6 * Math.PI / 2; pts.push([0, H - 0.6 + Math.sin(a) * 0.6, (1 - Math.cos(a)) * 0.6]); }
  pts.push([0, H + 0.06, 1.5]);
  k.path(pts, 0.065, GALV, 8);
  // luminaria
  k.box(0.32, 0.09, 0.66, '#5d6368', { t: [0, H + 0.04, 1.78], r: [-0.08, 0, 0] });
  k.box(0.28, 0.02, 0.56, '#fff8e6', { t: [0, H - 0.015, 1.8], r: [-0.08, 0, 0], glow: 1.4 });
  return { geo: k.geo(), lights: [[0, H - 0.2, 1.78]] };
}

// farol «villa» de urbanización: fuste liso de tubo con basa y anillo, farol hexagonal de vidrio que se
// abre hacia arriba y sombrerete abombado (Las Lomas, Loma Verdejana, Avda. de Coria…). Color del metal
// por calle (negro casi siempre; gris o verde en algunas).
// lantern: color del farol si es distinto del fuste (urbanizaciones de las afueras: fuste galvanizado o gris
// y farol gris oscuro)
export function geoFarolVilla(H = 3.7, color = IRON, lanternColor = null) {
  const k = new Kit(), col = color, dark = lanternColor || color;
  k.box(0.3, 0.04, 0.3, col, { t: [0, 0.02, 0] });
  k.lathe([[0.13, 0.04], [0.13, 0.1], [0.11, 0.14], [0.1, 0.42], [0.085, 0.5], [0.07, 0.56]], 10, col);
  k.cyl(0.045, 0.06, H - 0.56 - 0.15, 10, col, { t: [0, 0.56 + (H - 0.71) / 2, 0] });
  k.lathe([[0.06, H * 0.62 - 0.03], [0.075, H * 0.62], [0.06, H * 0.62 + 0.03]], 10, col);
  k.lathe([[0.045, H - 0.15], [0.08, H - 0.08], [0.1, H - 0.02], [0, H - 0.02]], 10, dark);
  // farol: cuenco inferior, vidrios hexagonales abocinados, cornisa, sombrerete y pináculo
  const y0 = H;
  k.lathe([[0.03, y0 - 0.04], [0.1, y0], [0.13, y0 + 0.03], [0, y0 + 0.03]], 6, dark);
  k.cyl(0.21, 0.13, 0.42, 6, GLASS, { t: [0, y0 + 0.24, 0], glow: 1, flat: true });
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; k.rod([Math.cos(a) * 0.13, y0 + 0.03, Math.sin(a) * 0.13], [Math.cos(a) * 0.21, y0 + 0.45, Math.sin(a) * 0.21], 0.02, dark); }
  k.cyl(0.25, 0.23, 0.04, 6, dark, { t: [0, y0 + 0.47, 0], flat: true });
  k.lathe([[0.27, y0 + 0.49], [0.25, y0 + 0.53], [0.18, y0 + 0.62], [0.09, y0 + 0.7], [0.05, y0 + 0.74], [0, y0 + 0.75]], 6, dark);
  k.sphere(0.035, 6, 4, dark, { t: [0, y0 + 0.78, 0] });
  k.cyl(0, 0.015, 0.1, 4, dark, { t: [0, y0 + 0.85, 0] });
  return { geo: k.geo(), lights: [[0, y0 + 0.25, 0]], h: y0 + 0.9 };
}

// columna recta de chapa galvanizada (troncocónica, sin brazo curvo) con luminaria LED plana: en punta
// (arm = 0, «post-top» de las urbanizaciones) o en un brazo recto corto hacia +z (avenidas y polígono).
export function geoColumna(H = 8, arm = 0.6) {
  const k = new Kit();
  k.box(0.34, 0.03, 0.34, GALV, { t: [0, 0.015, 0] });
  k.cyl(0.085, 0.1, 0.45, 10, '#7f868b', { t: [0, 0.255, 0] });
  k.box(0.07, 0.18, 0.02, '#6c7377', { t: [0, 0.75, 0.075] });   // portezuela de registro
  k.cyl(0.042, 0.075, H - 0.48, 10, GALV, { t: [0, 0.48 + (H - 0.48) / 2, 0] });
  if (arm > 0.05) {
    k.cyl(0.05, 0.05, 0.16, 8, '#7d8488', { t: [0, H - 0.08, 0] });
    k.rod([0, H - 0.1, 0], [0, H + 0.02, arm], 0.06, GALV, 8);
    k.box(0.26, 0.08, 0.62, '#5d6368', { t: [0, H + 0.02, arm + 0.28] });
    k.box(0.22, 0.02, 0.52, '#fff8e6', { t: [0, H - 0.03, arm + 0.28], glow: 1.4 });
    return { geo: k.geo(), lights: [[0, H - 0.2, arm + 0.28]], h: H + 0.1 };
  }
  // luminaria de punta: disco plano con difusor
  k.cyl(0.05, 0.045, 0.2, 8, '#7d8488', { t: [0, H + 0.1, 0] });
  k.cyl(0.3, 0.26, 0.09, 12, '#5d6368', { t: [0, H + 0.24, 0] });
  k.cyl(0.25, 0.25, 0.02, 12, '#fff8e6', { t: [0, H + 0.19, 0], glow: 1.3 });
  k.cyl(0.12, 0.3, 0.07, 12, '#5d6368', { t: [0, H + 0.31, 0] });
  return { geo: k.geo(), lights: [[0, H + 0.05, 0]], h: H + 0.35 };
}

// poste de hormigón (o madera) del tendido con brazo y luminaria de vial: las calles del extrarradio
// del casco (Ignacio Gómez Millán, Primavera, Virgen del Rocío…) se alumbran desde los propios postes.
// Brazo hacia +z.
export function geoPosteBrazo(H = 8, madera = false) {
  const k = new Kit(), C = madera ? '#6a5644' : '#a7a59c', C2 = madera ? '#3e3328' : '#8e8c84';
  if (madera) k.cyl(0.085, 0.13, H, 7, C, { t: [0, H / 2, 0] });
  else k.cyl(0.08, 0.15, H, 4, C, { t: [0, H / 2, 0], r: [0, Math.PI / 4, 0], flat: true });   // troncopiramidal de hormigón
  k.cyl(0.14, 0.15, 0.5, madera ? 7 : 4, C2, { t: [0, 0.25, 0], r: [0, Math.PI / 4, 0] });
  // pequeña cruceta con aisladores (lleva el tendido)
  k.box(0.9, 0.08, 0.08, '#5b5b58', { t: [0, H - 0.3, 0] });
  for (const x of [-0.38, 0.38]) k.cyl(0.03, 0.04, 0.1, 6, '#d8dcd0', { t: [x, H - 0.2, 0] });
  // abrazadera, brazo inclinado y luminaria tipo «cobra»
  const yA = H - 1.3;
  k.cyl(0.11, 0.11, 0.14, 8, '#6f7579', { t: [0, yA, 0] });
  k.path([[0, yA, 0.1], [0, yA + 0.25, 0.7], [0, yA + 0.38, 1.25]], 0.05, '#8f969b', 6);
  k.box(0.26, 0.1, 0.56, '#7d8488', { t: [0, yA + 0.4, 1.5], r: [-0.12, 0, 0] });
  k.box(0.22, 0.02, 0.44, '#fff8e6', { t: [0, yA + 0.34, 1.52], r: [-0.12, 0, 0], glow: 1.4 });
  return { geo: k.geo(), lights: [[0, yA + 0.2, 1.5]], h: H, wireTips: [[-0.38, H - 0.14], [0.38, H - 0.14]] };
}

// isla de contenedores soterrados: plataforma de acero a ras de suelo y buzón de vertido con tapa de
// color (se tiñe el buzón por instancia: el cuerpo es blanco). Largo en x, boca hacia +z.
export function geoSoterrado() {
  const k = new Kit();
  k.box(1.7, 0.03, 1.7, '#8d9194', { t: [0, 0.015, 0] });
  for (let i = -3; i <= 3; i++) k.box(1.6, 0.006, 0.02, '#6d7174', { t: [0, 0.033, i * 0.22] });
  k.box(0.62, 1.05, 0.62, '#ffffff', { t: [0, 0.555, 0] });
  k.box(0.66, 0.08, 0.66, '#ffffff', { t: [0, 1.12, 0] });
  k.cyl(0.25, 0.25, 0.08, 12, '#2a2a2a', { t: [0, 0.82, 0.31], r: [Math.PI / 2, 0, 0] });   // boca circular
  k.box(0.44, 0.22, 0.01, '#f2f2f2', { t: [0, 0.45, 0.315] });
  return k.geo();
}

// farol lejano (todos los tipos de poste): fuste y farol en cajas; escala vertical = altura real
export function geoFarolLejos(led = false) {
  const k = new Kit();   // blanco: se tiñe por instancia (hierro o galvanizado)
  k.box(0.14, 0.86, 0.14, '#ffffff', { t: [0, 0.43, 0] });
  k.box(0.34, 0.12, 0.34, '#ffffff', { t: [0, 0.92, 0], glow: led ? 1.3 : 1 });
  k.box(0.4, 0.03, 0.4, '#ffffff', { t: [0, 0.995, 0] });
  return k.geo();
}

// halo de las farolas de noche: cuadrado que mira siempre a la cámara (se orienta en el sombreador), con
// mezcla aditiva y sin escribir profundidad; un InstancedMesh por conjunto. La posición del prototipo es
// toda (0,0,0) y las esquinas van en `corner`: así las pasadas que pintan la escena con otro material
// (sombras, GTAO) lo ven como un punto sin área. Tamaño (diámetro, m) = escala de la instancia; color por
// instancia (LED neutro o cálido). Se enciende con el mismo mando que los vidrios (setStreetGlow).
export const haloUniform = { value: 0 };
export function geoHalo() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(18), 3));
  g.setAttribute('corner', new THREE.Float32BufferAttribute([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5], 2));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
  return g;
}
export function haloMaterial() {
  const m = new THREE.ShaderMaterial({
    uniforms: { uK: haloUniform },
    vertexShader: `attribute vec2 corner; uniform float uK; varying vec2 vC; varying vec3 vCol; varying float vA;
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vec4 mv = viewMatrix * modelMatrix * im * vec4(0.0, 0.0, 0.0, 1.0);
        float d = max(-mv.z, 0.1), s = length(im[0].xyz);
        // un poco hacia la cámara para no cortarse con la propia luminaria; algo mayor de lejos para que se vea
        mv.xyz *= max(d - 0.45 * s, 0.05) / d;
        mv.xy += corner * s * (1.0 + d / 110.0);
        gl_Position = projectionMatrix * mv;
        vC = corner * 2.0;
        vCol = vec3(1.0, 0.8, 0.55);
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #endif
        vA = uK * mix(0.35, 1.0, smoothstep(2.0, 14.0, d)) * (1.0 - smoothstep(380.0, 600.0, d));
      }`,
    fragmentShader: `varying vec2 vC; varying vec3 vCol; varying float vA;
      void main() {
        float r2 = dot(vC, vC); if (r2 > 1.0) discard;
        float a = (exp(-r2 * 5.0) * 0.8 + exp(-r2 * 40.0) * 0.6) * (1.0 - r2);
        gl_FragColor = vec4(vCol, a * vA);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
  });
  m.visible = false;
  return m;
}

// ───────────────────────── mobiliario ─────────────────────────
// banco de fundición y listones (mira a +z), 1.8 m
export function geoBanco() {
  const k = new Kit(), L = 1.8;
  const woods = ['#7a4a26', '#86532c', '#704222', '#80502a', '#76472a'];
  for (let i = 0; i < 5; i++) k.box(L, 0.032, 0.075, woods[i], { t: [0, 0.44 - (i === 0 ? 0.01 : 0), -0.16 + i * 0.085], r: [i === 0 ? 0.25 : 0, 0, 0] });
  for (let i = 0; i < 4; i++) k.box(L, 0.085, 0.028, woods[(i + 2) % 5], { t: [0, 0.54 + i * 0.1, -0.27 - i * 0.026], r: [-0.25, 0, 0] });
  for (const sx of [-1, 1]) {
    const x = sx * (L / 2 - 0.16);
    // pata delantera curva, pata trasera prolongada en respaldo, voluta y reposabrazos
    k.path([[x, 0, 0.2], [x, 0.18, 0.17], [x, 0.42, 0.14]], 0.045, IRON, 0);
    k.path([[x, 0, -0.3], [x, 0.2, -0.24], [x, 0.43, -0.22], [x, 0.7, -0.31], [x, 0.9, -0.36]], 0.045, IRON, 0);
    k.box(0.04, 0.035, 0.44, IRON, { t: [x, 0.42, -0.04] });
    k.path([[x, 0.43, -0.25], [x, 0.62, -0.19], [x, 0.66, 0.05], [x, 0.63, 0.16], [x, 0.52, 0.18], [x, 0.43, 0.15]], 0.04, IRON, 0);
    k.add(new THREE.TorusGeometry(0.06, 0.014, 4, 10), IRON, { t: [x, 0.25, -0.05], r: [0, Math.PI / 2, 0] });
    k.box(0.12, 0.02, 0.1, IRON, { t: [x, 0.01, 0.2] }); k.box(0.12, 0.02, 0.1, IRON, { t: [x, 0.01, -0.3] });
  }
  k.box(L - 0.4, 0.03, 0.03, IRON, { t: [0, 0.2, -0.05] });   // travesaño
  return k.geo();
}

// papelera cilíndrica de chapa perforada sobre poste (verde oscuro)
export function geoPapelera() {
  const k = new Kit(), C = '#2c4a3a';
  k.cyl(0.03, 0.035, 1.0, 6, '#2a2c2e', { t: [0, 0.5, -0.24] });
  k.box(0.1, 0.03, 0.1, '#2a2c2e', { t: [0, 0.015, -0.24] });
  k.cyl(0.2, 0.18, 0.5, 12, C, { t: [0, 0.68, 0] }, true);
  k.cyl(0.185, 0.165, 0.02, 12, '#1d2a22', { t: [0, 0.44, 0] });
  k.add(new THREE.TorusGeometry(0.2, 0.015, 4, 12), '#24262a', { t: [0, 0.93, 0], r: [Math.PI / 2, 0, 0] });
  k.add(new THREE.TorusGeometry(0.19, 0.01, 4, 12), '#24262a', { t: [0, 0.6, 0], r: [Math.PI / 2, 0, 0] });
  k.box(0.08, 0.2, 0.06, '#2a2c2e', { t: [0, 0.75, -0.2] });
  // interior oscuro y bolsa
  k.cyl(0.17, 0.16, 0.46, 10, '#151515', { t: [0, 0.68, 0], s: [-1, 1, 1] }, true);
  return k.geo();
}

// bolardo de fundición tipo Sevilla
export function geoBolardo() {
  const k = new Kit();
  k.lathe([[0.11, -0.05], [0.11, 0.04], [0.09, 0.07], [0.075, 0.12], [0.065, 0.55], [0.08, 0.58], [0.08, 0.62], [0.06, 0.65], [0.062, 0.78], [0.075, 0.8], [0.075, 0.83], [0.05, 0.86], [0.06, 0.9], [0.045, 0.96], [0.02, 0.99], [0, 1.0]], 10, '#1c1d1f');
  return k.geo();
}

// pilona de acero con banda reflectante
export function geoPilona() {
  const k = new Kit();
  k.cyl(0.045, 0.045, 0.82, 8, '#6f7579', { t: [0, 0.41, 0] });
  k.cyl(0.047, 0.047, 0.06, 8, '#e8e8e2', { t: [0, 0.72, 0] });
  k.sphere(0.045, 8, 3, '#6f7579', { t: [0, 0.82, 0], s: [1, 0.5, 1] });
  k.cyl(0.07, 0.07, 0.015, 8, '#55595c', { t: [0, 0.008, 0] });
  return k.geo();
}

// contenedor de carga lateral (cuerpo blanco: se tiñe por instancia); largo en x, frente (calzada) a +z
export function geoContenedor() {
  const k = new Kit(), Lx = 1.75, D = 1.05, H = 1.45, BODY = '#ffffff', DARK = '#4a4a4a';
  k.box(Lx, H - 0.2, D, BODY, { t: [0, 0.15 + (H - 0.2) / 2, 0] });
  k.box(Lx + 0.04, 0.12, D + 0.04, '#d8d8d8', { t: [0, 0.2, 0] });   // zócalo
  // tapa abombada en dos hojas
  for (const sx of [-1, 1]) k.add(new THREE.CylinderGeometry(D / 2 + 0.03, D / 2 + 0.03, Lx / 2 - 0.02, 10, 1, false, 0, Math.PI), BODY, { t: [sx * Lx / 4, H - 0.05, 0], r: [0, 0, Math.PI / 2], s: [0.36, 1, 1] });
  // barra de elevación lateral (lado de calzada) y escuadras
  k.box(Lx - 0.2, 0.08, 0.08, DARK, { t: [0, H - 0.35, D / 2 + 0.06] });
  for (const sx of [-0.6, 0.6]) k.box(0.08, 0.35, 0.06, DARK, { t: [sx, H - 0.5, D / 2 + 0.04] });
  // pedal y ruedas
  k.box(0.3, 0.05, 0.14, DARK, { t: [0.45, 0.28, D / 2 + 0.08] });
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.cyl(0.08, 0.08, 0.06, 8, '#202020', { t: [sx * (Lx / 2 - 0.15), 0.08, sz * (D / 2 - 0.15)], r: [0, 0, Math.PI / 2] });
  // boca de vertido y etiqueta frontal
  k.box(0.5, 0.18, 0.02, '#303030', { t: [-0.3, H - 0.3, -D / 2 - 0.01] });
  k.box(0.42, 0.3, 0.01, '#f2f2f2', { t: [0.2, 0.85, D / 2 + 0.005] });
  k.box(0.42, 0.3, 0.01, '#f2f2f2', { t: [0.2, 0.85, -D / 2 - 0.005] });
  return k.geo();
}

// macetero grande de barro con arbusto
export function geoMacetero(seed = 1) {
  const k = new Kit();
  k.lathe([[0.42, 0], [0.5, 0.06], [0.56, 0.62], [0.62, 0.66], [0.62, 0.72], [0.56, 0.72], [0.53, 0.66], [0, 0.66]], 12, '#b56a45');
  const g = new THREE.IcosahedronGeometry(0.62, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 1 + 0.18 * Math.sin(x * 9 + seed) * Math.cos(z * 7 + y * 5); p.setXYZ(i, x * n, y * n * 0.75, z * n); }
  k.add(g, '#3f6b2e', { t: [0, 1.0, 0], flat: true });
  for (let i = 0; i < 7; i++) { const a = i * 0.9 + seed; k.sphere(0.07, 5, 3, i % 2 ? '#d43a5c' : '#f0e2e6', { t: [Math.cos(a) * 0.45, 1.05 + (i % 3) * 0.12, Math.sin(a) * 0.45] }); }
  return k;
}

// marquesina de autobús (frente abierto a +z, hacia la calzada)
export function geoMarquesina() {
  const k = new Kit(), metal = '#3e4549', glass = '#b9d3dc', L = 3.6, D = 1.5, H = 2.5;
  for (const x of [-L / 2 + 0.06, L / 2 - 0.06]) {
    k.box(0.09, H, 0.09, metal, { t: [x, H / 2, -D / 2 + 0.05] });
    k.box(0.07, H - 0.05, 0.07, metal, { t: [x, (H - 0.05) / 2, D / 2 - 0.3] });
  }
  k.box(0.09, H, 0.09, metal, { t: [0, H / 2, -D / 2 + 0.05] });
  // cubierta curva de policarbonato
  for (let i = 0; i < 4; i++) {   // cubierta curva de policarbonato (4 lamas)
    const a0 = -0.36 + i * 0.18, a1 = a0 + 0.18, R = 2.4, y0 = H - 2.32;
    const zc = 0.05 + Math.sin((a0 + a1) / 2) * R, yc = y0 + Math.cos((a0 + a1) / 2) * R;
    k.box(L + 0.3, 0.04, R * 0.18 + 0.02, '#7e8a8f', { t: [0, yc, zc], r: [(a0 + a1) / 2, 0, 0] });
  }
  k.box(L + 0.3, 0.16, 0.08, '#1b7a4d', { t: [0, H - 0.06, D / 2 + 0.2] });   // frontis verde del Consorcio
  k.box(L + 0.3, 0.05, 0.08, '#eeeeee', { t: [0, H + 0.04, D / 2 + 0.2] });
  // trasera de vidrio con montantes
  k.box(L - 0.15, 1.7, 0.02, glass, { t: [0, 1.25, -D / 2 + 0.05] });
  for (const y of [0.38, 2.12]) k.box(L - 0.15, 0.05, 0.05, metal, { t: [0, y, -D / 2 + 0.05] });
  k.box(L - 0.4, 0.08, 0.01, '#c9552f', { t: [0, 1.5, -D / 2 + 0.065] });   // banda antichoque
  // lateral: panel publicitario (opaco) y vidrio
  k.box(0.08, 1.75, D - 0.5, '#2d3336', { t: [-L / 2 + 0.06, 1.3, -0.17] });
  k.add(new THREE.PlaneGeometry(D - 0.6, 1.6), '#ffffff', { t: [-L / 2 + 0.105, 1.3, -0.17], r: [0, Math.PI / 2, 0], tex: TEX.panel, glow: 0.35 });
  k.add(new THREE.PlaneGeometry(D - 0.6, 1.6), '#ffffff', { t: [-L / 2 + 0.015, 1.3, -0.17], r: [0, -Math.PI / 2, 0], tex: TEX.panel, glow: 0.35 });
  k.box(0.02, 1.7, D - 0.45, glass, { t: [L / 2 - 0.06, 1.25, -0.17] });
  // panel informativo
  k.add(new THREE.PlaneGeometry(0.7, 0.9), '#ffffff', { t: [0.9, 1.45, -D / 2 + 0.075], tex: TEX.bus });
  // banco de varillas
  k.box(1.9, 0.04, 0.38, '#9aa1a4', { t: [-0.25, 0.47, -D / 2 + 0.3] });
  k.box(1.9, 0.25, 0.03, '#9aa1a4', { t: [-0.25, 0.72, -D / 2 + 0.11], r: [-0.12, 0, 0] });
  for (const x of [-1.1, 0.6]) k.box(0.05, 0.47, 0.3, metal, { t: [x, 0.235, -D / 2 + 0.3] });
  // poste de parada con banderola
  const px = L / 2 + 0.8, pz = D / 2 - 0.1;
  k.cyl(0.04, 0.04, 2.8, 8, '#6f7579', { t: [px, 1.4, pz] });
  k.box(0.46, 0.46, 0.03, '#1b7a4d', { t: [px, 2.5, pz] });
  k.add(new THREE.PlaneGeometry(0.42, 0.42), '#ffffff', { t: [px, 2.5, pz + 0.017], tex: TEX.bus });
  k.box(0.3, 0.5, 0.03, '#f4f2ea', { t: [px, 1.85, pz] });
  return k.geo();
}

// buzón de Correos (columna amarilla); frente a +z
export function geoBuzon() {
  const k = new Kit(), Y = '#f2c200';
  k.box(0.46, 0.08, 0.46, '#3a3a3a', { t: [0, 0.04, 0] });
  k.cyl(0.2, 0.22, 0.9, 16, Y, { t: [0, 0.53, 0] });
  k.lathe([[0.22, 0.98], [0.24, 1.0], [0.24, 1.04], [0.2, 1.06], [0.15, 1.16], [0.08, 1.21], [0, 1.23]], 16, Y);
  k.add(new THREE.CylinderGeometry(0.205, 0.205, 0.36, 10, 1, true, -0.75, 1.5), '#ffffff', { t: [0, 0.6, 0], tex: TEX.correos });
  k.box(0.2, 0.025, 0.05, '#222', { t: [0, 0.9, 0.2] });   // boca
  k.box(0.22, 0.03, 0.06, Y, { t: [0, 0.925, 0.2] });
  return k.geo();
}

// fuente de beber de fundición
export function geoFuenteBeber() {
  const k = new Kit(), C = '#22352c';
  k.box(0.7, 0.04, 0.7, '#9b968c', { t: [0, 0.02, 0] });
  k.add(new THREE.PlaneGeometry(0.5, 0.5), '#ffffff', { t: [0, 0.045, 0.0], r: [-Math.PI / 2, 0, 0], tex: TEX.rejilla });
  k.lathe([[0.16, 0.04], [0.16, 0.12], [0.12, 0.16], [0.1, 0.3], [0.08, 0.7], [0.1, 0.74], [0.1, 0.78], [0.13, 0.84], [0.11, 0.98], [0.06, 1.04], [0, 1.06]], 10, C);
  // pila
  k.lathe([[0.04, 0.78], [0.15, 0.8], [0.2, 0.86], [0.2, 0.9], [0.17, 0.9], [0.13, 0.85], [0, 0.84]], 12, C, { t: [0, 0, 0.17] });
  k.path([[0, 0.96, 0.08], [0, 0.98, 0.16], [0, 0.95, 0.2]], 0.025, '#b08a3a', 6);   // grifo de latón
  k.sphere(0.03, 6, 4, '#b08a3a', { t: [0.09, 0.94, 0.06] });
  return k.geo();
}

// aparcabicis de 4 horquillas en U invertida (alineadas en x)
export function geoAparcabicis(n = 4) {
  const k = new Kit(), C = '#7d8488';
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.8;
    const pts = [[x, 0, -0.35], [x, 0.62, -0.35]];
    for (let j = 1; j < 6; j++) { const a = j / 6 * Math.PI; pts.push([x, 0.62 + Math.sin(a) * 0.2, -Math.cos(a) * 0.35]); }
    pts.push([x, 0.62, 0.35], [x, 0, 0.35]);
    k.path(pts, 0.05, C, 6);
    k.box(0.06, 0.02, 0.86, '#5a5f62', { t: [x, 0.01, 0] });
  }
  return k.geo();
}

// armario de telecomunicaciones (espalda a -z contra la tapia)
export function geoArmario() {
  const k = new Kit(), C = '#c4c0b2';
  k.box(0.8, 0.08, 0.36, '#8c877d', { t: [0, 0.04, 0] });
  k.box(0.76, 1.15, 0.32, C, { t: [0, 0.655, 0] });
  k.box(0.82, 0.04, 0.38, '#b2ae9f', { t: [0, 1.25, 0] });
  k.box(0.005, 1.0, 0.005, '#6d6a62', { t: [0, 0.64, 0.162] });
  for (const sx of [-0.12, 0.12]) k.box(0.03, 0.1, 0.02, '#3a3a3a', { t: [sx, 0.75, 0.17] });
  k.box(0.2, 0.06, 0.005, '#1d5bb0', { t: [-0.22, 1.08, 0.161] });
  return k.geo();
}

// poste de madera de tendido eléctrico/telefónico; cruceta según x
export function geoPosteMadera(H = 8) {
  const k = new Kit();
  k.cyl(0.085, 0.13, H, 7, '#6a5644', { t: [0, H / 2, 0] });
  k.cyl(0.135, 0.14, 0.7, 7, '#3e3328', { t: [0, 0.3, 0] });
  k.box(1.1, 0.09, 0.09, '#5b4a3a', { t: [0, H - 0.45, 0] });
  k.rod([-0.35, H - 0.45, 0], [0, H - 0.95, 0], 0.05, '#5b4a3a');
  k.rod([0.35, H - 0.45, 0], [0, H - 0.95, 0], 0.05, '#5b4a3a');
  for (const x of [-0.45, 0, 0.45]) k.cyl(0.03, 0.04, 0.12, 6, '#d8dcd0', { t: [x, H - 0.34 + (x === 0 ? 0.3 : 0), 0] });
  return k.geo();
}
// poste troncopiramidal de hormigón del tendido de baja tensión (sin farola), misma cruceta que el de madera
export function geoPosteHormigon(H = 8) {
  const k = new Kit();
  k.cyl(0.075, 0.15, H, 4, '#a7a59c', { t: [0, H / 2, 0], r: [0, Math.PI / 4, 0], flat: true });
  k.cyl(0.14, 0.155, 0.5, 4, '#8e8c84', { t: [0, 0.25, 0], r: [0, Math.PI / 4, 0], flat: true });
  k.box(1.1, 0.09, 0.09, '#5b5b58', { t: [0, H - 0.45, 0] });
  k.rod([-0.35, H - 0.45, 0], [0, H - 0.95, 0], 0.05, '#5b5b58');
  k.rod([0.35, H - 0.45, 0], [0, H - 0.95, 0], 0.05, '#5b5b58');
  for (const x of [-0.45, 0, 0.45]) k.cyl(0.03, 0.04, 0.12, 6, '#d8dcd0', { t: [x, H - 0.34 + (x === 0 ? 0.3 : 0), 0] });
  return k.geo();
}
export const POLE_WIRES = H => [[-0.45, H - 0.28], [0.45, H - 0.28], [0, H + 0.02]];

// ───────────────────────── señales ─────────────────────────
// placa de señal: forma ∈ stop|ceda|cuadrada|circular; centrada en (0,0,0), frente a +z
function plate(k, kind, size, t) {
  const back = '#9aa0a4';
  let geo;
  if (kind === 'stop') geo = () => new THREE.CircleGeometry(size / 2, 8, Math.PI / 8);
  else if (kind === 'ceda') geo = () => new THREE.CircleGeometry(size / 2, 3, -Math.PI / 2);
  else if (kind === 'circular' || kind === 'glorieta') geo = () => new THREE.CircleGeometry(size / 2, 20);
  else geo = () => new THREE.PlaneGeometry(size, size);
  k.add(geo(), '#ffffff', { t: [t[0], t[1], t[2] + 0.012], tex: TEX[kind === 'cuadrada' ? 'peatones' : kind === 'circular' ? 'prohibida' : kind] });
  k.add(geo(), back, { t: [t[0], t[1], t[2] - 0.002], r: [0, Math.PI, 0] });
  if (kind === 'cuadrada') k.box(size, size, 0.012, back, { t: [t[0], t[1], t[2] + 0.005] });
}
// señal sobre poste (placa con frente a +z, el poste queda detrás)
export function geoSenal(kind, size = 0.6) {
  const k = new Kit(), yc = kind === 'ceda' ? 2.25 : 2.3;
  k.cyl(0.038, 0.038, yc + size / 2 + 0.05, 8, '#9ca3a7', { t: [0, (yc + size / 2 + 0.05) / 2, -0.05] });
  k.cyl(0.04, 0.04, 0.03, 8, '#9ca3a7', { t: [0, yc + size / 2 + 0.065, -0.05] });
  for (const dy of [-size * 0.25, size * 0.25]) k.box(0.1, 0.04, 0.05, '#8a9094', { t: [0, yc + dy, -0.02] });
  plate(k, kind, size, [0, yc, 0]);
  return k;
}
// entrada de glorieta: R-402 (sentido giratorio) encima de R-1 (ceda el paso) en el mismo poste
export function geoSenalGlorieta() {
  const k = new Kit(), yT = 2.85, sT = 0.6, yB = 2.1, sB = 0.7, H = yT + sT / 2 + 0.05;
  k.cyl(0.038, 0.038, H, 8, '#9ca3a7', { t: [0, H / 2, -0.05] });
  k.cyl(0.04, 0.04, 0.03, 8, '#9ca3a7', { t: [0, H + 0.015, -0.05] });
  for (const [y, s] of [[yT, sT], [yB, sB]]) for (const dy of [-s * 0.25, s * 0.25]) k.box(0.1, 0.04, 0.05, '#8a9094', { t: [0, y + dy, -0.02] });
  plate(k, 'glorieta', sT, [0, yT, 0]); plate(k, 'ceda', sB, [0, yB, 0]);
  return k;
}
// señal en bandera sobre fachada: pletina en la pared (z=0), ménsula hacia +z y placa mirando a +x
export function geoSenalBandera(kind, size = 0.5) {
  const k = new Kit(), p = new Kit();
  k.box(0.08, 0.36, 0.02, '#8a9094', { t: [0, 0, 0.01] });
  k.box(0.04, 0.04, size * 0.5 + 0.12, '#8a9094', { t: [0, size * 0.25, size * 0.25 + 0.06] });
  k.box(0.04, 0.04, size * 0.5 + 0.12, '#8a9094', { t: [0, -size * 0.25, size * 0.25 + 0.06] });
  plate(p, kind, size, [0, 0, 0]);
  k.kit(p, { t: [0.02, 0, size / 2 + 0.14], r: [0, Math.PI / 2, 0] });
  return k;
}
// espejo convexo sobre poste, mirando a +z (algo inclinado hacia abajo)
export function geoEspejo() {
  const k = new Kit(), R = 0.32, y = 2.75;
  k.cyl(0.04, 0.04, y + 0.1, 8, '#9ca3a7', { t: [0, (y + 0.1) / 2, -0.12] });
  k.box(0.08, 0.08, 0.14, '#8a9094', { t: [0, y, -0.06] });
  const tilt = 0.12;
  const cap = new THREE.SphereGeometry(R * 1.6, 18, 6, 0, Math.PI * 2, 0, 0.66);   // casquete esférico
  cap.rotateX(Math.PI / 2); cap.translate(0, 0, -R * 1.6 * Math.cos(0.66) + 0.04);
  // UV planas sobre el casquete
  const p = cap.attributes.position, uv = cap.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / (2 * R), 0.5 + p.getY(i) / (2 * R));
  k.add(cap, '#ffffff', { t: [0, y, 0.02], r: [tilt, 0, 0], tex: TEX.espejo });
  k.add(new THREE.TorusGeometry(R, 0.035, 5, 20), '#d8411f', { t: [0, y, 0.02], r: [tilt, 0, 0] });
  k.add(new THREE.CylinderGeometry(R + 0.02, R + 0.02, 0.08, 20, 1, true), '#d8411f', { t: [0, y, -0.02], r: [Math.PI / 2 + tilt, 0, 0] });
  k.add(new THREE.CircleGeometry(R + 0.02, 20), '#3a3d40', { t: [0, y, -0.06], r: [tilt, Math.PI, 0] });
  return k;
}

// alcorque cuadrado (bordillo de granito + tierra o rejilla); plano, centrado; lado L
export function geoAlcorque(L = 1.2, rejilla = false) {
  const k = new Kit(), b = 0.1, C = '#a39d92';
  for (const s of [-1, 1]) {
    k.box(L, 0.05, b, C, { t: [0, 0.025, s * (L - b) / 2] });
    k.box(b, 0.05, L - 2 * b, C, { t: [s * (L - b) / 2, 0.025, 0] });
  }
  k.add(new THREE.PlaneGeometry(L - 2 * b, L - 2 * b), '#ffffff', { t: [0, 0.012, 0], r: [-Math.PI / 2, 0, 0], tex: rejilla ? TEX.rejilla : TEX.alcorque });
  return k;
}
// tapa de registro (calcomanía)
export function geoTapa(kind) {
  const k = new Kit();
  if (kind === 'cuad') k.add(new THREE.PlaneGeometry(0.55, 0.55), '#ffffff', { r: [-Math.PI / 2, 0, 0], tex: TEX.tapaCuad });
  else k.add(new THREE.CircleGeometry(0.36, 16), '#ffffff', { r: [-Math.PI / 2, 0, 0], tex: kind === 'red2' ? TEX.tapaRed2 : TEX.tapaRed });
  return k;
}
