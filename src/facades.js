// Fachadas procedurales para Palomares del Río (pueblo encalado del Aljarafe).
//
// Contrato de UV de los muros (en METROS):
//   u = distancia recorrida a lo largo del muro
//   v = altura sobre la base del edificio (cada planta = FLOOR_H)
//
// Cada textura es un atlas de COLS módulos de ancho × 2 filas de alto:
//   fila inferior  -> planta baja (zócalo, puertas, ventanas con reja, cocheras, escaparates)
//   fila superior  -> planta tipo (balcones, ventanas con persiana)
// Un shader (onBeforeCompile) muestrea la fila inferior cuando v < FLOOR_H y repite la
// superior en el resto de plantas. Si el parche no se aplicase, map.repeat deja la
// textura repitiéndose cada 2 plantas (6.2 m), que también es aceptable.
import * as THREE from 'three';

export const FLOOR_H = 3.1; // altura de planta (m)
export const MODULE_W = 3.6; // ancho de un módulo de fachada (m)
export const FACADE_COLS = 4; // módulos por textura (la textura se repite cada 14.4 m)

const TW = 1024;
const TH = 512;

// ---------------------------------------------------------------- utilidades
function hashStr(s) {
  let h = 2166136261;
  s = String(s ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return h >>> 0;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shade(hex, k) {
  const c = new THREE.Color(hex);
  if (k >= 0) c.lerp(new THREE.Color('#ffffff'), k);
  else c.lerp(new THREE.Color('#000000'), -k);
  return '#' + c.getHexString();
}

// ---------------------------------------------------------------- estilos
const BLACK_IRON = '#17181a';
const RELIEF_3D = true; // src/systems/facade3d.js pone balcones y rejas de verdad

// kind: 'res' | 'retail' | 'ind' | 'pub'
// ground / upper: tipo de elemento en cada uno de los 4 módulos
const STYLES = [
  // 0 — blanca, zócalo gris, persianas verdes
  { kind: 'res', wall: '#f5f3ec', zoc: 'paint', zocColor: '#8a8d8c', trim: '#f5f3ec', blind: '#2f6b46', frame: '#f1efe8', door: '#5a3a22',
    ground: ['win', 'door', 'win', 'garage'], upper: ['balcony', 'win', 'balcony', 'win'], garage: '#6c4a2e' },
  // 1 — blanca, zócalo y recercados albero, persianas marrones
  { kind: 'res', wall: '#f6f4ee', zoc: 'paint', zocColor: '#d9a441', trim: '#dcaa4a', blind: '#6b4428', frame: '#5d3b22', door: '#4d2f1a',
    ground: ['win', 'door', 'win', 'win'], upper: ['balcony', 'win', 'win', 'balcony'], garage: '#5a3a22' },
  // 2 — blanca, zócalo almagra
  { kind: 'res', wall: '#f4f1ea', zoc: 'paint', zocColor: '#8e3b2c', trim: '#f4f1ea', blind: '#2d5f40', frame: '#efece4', door: '#2f5a3e',
    ground: ['door', 'win', 'garage', 'win'], upper: ['win', 'balcony', 'win', 'balcony'], garage: '#2f5a3e' },
  // 3 — blanca, zócalo de azulejo azul
  { kind: 'res', wall: '#f6f5ef', zoc: 'tile', zocColor: '#2a5c9a', zocColor2: '#e9c85a', trim: '#f6f5ef', blind: '#2f6b46', frame: '#5d3b22', door: '#5a3a22',
    ground: ['win', 'win', 'door', 'win'], upper: ['balcony', 'win', 'balcony', 'win'], garage: '#5a3a22' },
  // 4 — crema, zócalo de piedra, persianas marrones
  { kind: 'res', wall: '#f1e7cf', zoc: 'stone', zocColor: '#9c9a93', trim: '#fbf8ef', blind: '#74502f', frame: '#f4f1e8', door: '#5e3d24',
    ground: ['garage', 'win', 'door', 'win'], upper: ['win', 'balcony', 'win', 'win'], garage: '#e6e2d6' },
  // 5 — moderna (adosado años 2000): blanca, zócalo gris oscuro, aluminio blanco, sin rejas
  { kind: 'res', modern: true, wall: '#f4f3ee', zoc: 'stone', zocColor: '#6f7173', trim: '#f4f3ee', blind: '#e9e7df', frame: '#e9e7df', door: '#3b3f44',
    ground: ['garage', 'door', 'win', 'win'], upper: ['win', 'win', 'balcony', 'win'], garage: '#ecebe5' },
  // 6 — albero suave con recercados blancos
  { kind: 'res', wall: '#ecd9a4', zoc: 'paint', zocColor: '#f7f5ee', trim: '#fbf9f2', blind: '#2f6b46', frame: '#f4f1e8', door: '#2f5a3e',
    ground: ['win', 'door', 'win', 'win'], upper: ['balcony', 'win', 'balcony', 'win'], garage: '#2f5a3e' },
  // 7 — comercio: rótulo verde, piso encima
  { kind: 'retail', wall: '#f5f3ec', zoc: 'stone', zocColor: '#8d8c88', trim: '#f5f3ec', blind: '#2f6b46', frame: '#f1efe8', door: '#5a3a22', sign: '#1f6a4a', awning: '#2e7d57',
    ground: ['shop', 'shutter', 'door', 'shop'], upper: ['balcony', 'win', 'win', 'balcony'] },
  // 8 — comercio: rótulo almagra
  { kind: 'retail', wall: '#f3efe4', zoc: 'paint', zocColor: '#7d7f80', trim: '#f3efe4', blind: '#6b4428', frame: '#5d3b22', door: '#4d2f1a', sign: '#9a2f2a', awning: '#b5892f',
    ground: ['shutter', 'shop', 'shop', 'door'], upper: ['win', 'balcony', 'win', 'win'] },
  // 9 — nave: blanca con portón verde
  { kind: 'ind', wall: '#e9e6dc', zoc: 'paint', zocColor: '#8f9290', gate: '#2f6048', sheet: '#c9ccc7' },
  // 10 — nave: crema con portón azul
  { kind: 'ind', wall: '#e4dcc6', zoc: 'paint', zocColor: '#7f7c72', gate: '#2f4f73', sheet: '#b9c0c4' },
  // 11 — edificio público: blanco con recercados albero, zócalo de piedra
  { kind: 'pub', wall: '#f7f5ef', zoc: 'stone', zocColor: '#a9a59a', trim: '#d8a640', blind: null, frame: '#4a3220', door: '#4a2f1c',
    ground: ['win', 'win', 'bigdoor', 'win'], upper: ['balcony', 'win', 'balcony', 'win'] },

  // ---- estilos para lo que hay fuera del casco (adosados, chalets, bloques, naves) ----
  // 12 — volumen LiDAR / vivienda reciente sencilla: blanca, pocos huecos y bien proporcionados
  { kind: 'res', modern: true, wide: true, clean: true, wall: '#f6f5f0', zoc: 'paint', zocColor: '#77797a', trim: '#f6f5f0', blind: '#dcdad3', frame: '#4a4d50', door: '#3a3d40', garage: '#e4e3de',
    ground: ['win', 'blank', 'door', 'blank'], upper: ['win', 'blank', 'win', 'blank'] },
  // 13 — adosado de los 90/2000: crema con recercados blancos, cochera, balcón
  { kind: 'res', modern: true, wide: true, wall: '#efe3c8', zoc: 'stone', zocColor: '#8f8a80', trim: '#f8f6ef', blind: '#efece4', frame: '#f2f0ea', door: '#6b4a30', garage: '#f0eee8',
    ground: ['garage', 'door', 'win', 'blank'], upper: ['win', 'balcony', 'win', 'blank'] },
  // 14 — chalet con porche: blanco, zócalo de piedra, carpintería de madera
  { kind: 'res', chalet: true, wide: true, wall: '#f7f5ef', zoc: 'stone', zocColor: '#a49c8a', trim: '#f7f5ef', blind: '#7a5536', frame: '#7a5536', door: '#5b3a22', garage: '#7a5536',
    ground: ['win', 'porch', 'win', 'blank'], upper: ['blank', 'win', 'blank', 'win'] },
  // 15 — bloque de 3 plantas con bajos comerciales y portal
  { kind: 'res', block: true, modern: true, wall: '#f2eee4', zoc: 'stone', zocColor: '#8c8b86', trim: '#f2eee4', blind: '#e8e5dc', frame: '#d9d7d0', door: '#55585b', sign: '#2b5d8a', awning: '#2b5d8a',
    ground: ['shop', 'portal', 'shutter', 'shop'], upper: ['balcony', 'win', 'win', 'balcony'] },
  // 16 — bloque de ladrillo visto con recercados blancos y bajos comerciales
  { kind: 'res', block: true, modern: true, brick: true, wall: '#a95e40', zoc: 'stone', zocColor: '#7c7a74', trim: '#efe9dc', blind: '#eceae2', frame: '#e9e7df', door: '#4a3a2c', sign: '#8a2a24', awning: '#9a3a2a',
    ground: ['shutter', 'portal', 'shop', 'win'], upper: ['win', 'balcony', 'win', 'win'] },
  // 17 — nave moderna de panel sándwich gris claro con portón seccional
  { kind: 'ind', wall: '#e3e5e6', zoc: 'paint', zocColor: '#6d7378', gate: '#7f8790', sheet: '#dfe3e6' },
];
// portones con montante acristalado (determinista por estilo y módulo: el relieve 3D lo respeta)
STYLES.forEach((S, i) => { const R = rng(0x51f15e + i * 977); S.fan = [0, 1, 2, 3].map(() => !S.modern && !S.chalet && R() < 0.6); S.index = i; });

const RES_OLD = [0, 1, 2, 3, 4, 6, 1, 2, 3, 0];
const RES_NEW = [5, 13, 5, 14, 0, 4, 12, 1];

function maxFloors(b) { let m = 0; for (const p of b.parts || []) m = Math.max(m, p.f | 0); return m; }

function styleIndex(building) {
  const b = building || {};
  const h = hashStr(b.id);
  // volúmenes provisionales (LiDAR) y huellas de fuera del Catastro (IGN/Overture): vivienda reciente sencilla
  const year = b.year | 0, fl = maxFloors(b), vol = b.lidar || b.src === 'ign', recent = year >= 1990 || vol;
  switch (b.use) {
    case 'retail':
      return fl >= 3 ? [15, 7, 8][h % 3] : 7 + (h % 2);
    case 'industrial':
    case 'agriculture':
      return recent ? [17, 9, 17, 10][h % 4] : 9 + (h % 2);
    case 'publicServices':
    case 'office':
      return 11;
    default: {
      if (vol) return fl >= 3 ? [15, 16][h % 2] : [12, 13, 14, 12, 13][h % 5];
      if (fl >= 3) return year >= 1990 ? [15, 16, 5][h % 3] : [15, 4, 0][h % 3];
      const list = year >= 1990 ? RES_NEW : RES_OLD;
      return list[h % list.length];
    }
  }
}

/** Medidas del hueco de cada tipo de módulo, en metros dentro del módulo (x centrado en 1.8, y desde el suelo de la planta). */
export function holeDims(S, kind, ground) {
  const pub = S.kind === 'pub';
  switch (kind) {
    case 'win':
      if (ground) return pub ? { w: 1.15, h: 1.65, y: 1.12 } : S.wide ? { w: 1.5, h: 1.25, y: 1.0 } : { w: 1.1, h: 1.45, y: 1.08 };
      return pub ? { w: 1.15, h: 1.65, y: 0.85 } : S.wide ? { w: 1.45, h: 1.3, y: 0.95 } : { w: 1.05, h: 1.3, y: 0.95 };
    case 'balcony': return { w: 1.12, h: 2.2, y: 0.44 };
    case 'door': case 'porch': return { w: 1.1, h: 2.3, y: 0.07 };
    case 'bigdoor': return { w: 1.7, h: 2.6, y: 0.07 };
    case 'garage': return { w: 2.55, h: 2.25, y: 0 };
    case 'shop': return { w: 3.0, h: 1.95, y: 0.4 };
    case 'shutter': return { w: 2.7, h: 2.35, y: 0 };
    case 'portal': return { w: 1.6, h: 2.5, y: 0.05 };
    default: return null;
  }
}
/** Rectángulo que ocupa todo lo pintado del hueco (recercado, alféizar, rótulo…): {x0,x1,y0,y1} en el módulo. */
export function holeExtent(S, kind, ground) {
  const c = MODULE_W / 2;
  if (S.kind === 'ind') {
    if (!ground) return null;
    return kind === 1 ? { x0: 0.12, x1: 3.48, y0: 0, y1: 2.95 } : kind === 3 ? { x0: 0.85, x1: 2.75, y0: 1.2, y1: 2.65 } : null;
  }
  const d = holeDims(S, kind, ground); if (!d) return null;
  switch (kind) {
    case 'win': { const hw = Math.max(d.w / 2 + 0.2, d.w / 2 + 0.13) + 0.04; return { x0: c - hw, x1: c + hw, y0: d.y - 0.2, y1: d.y + d.h + 0.17 }; }
    case 'balcony': return { x0: c - 1.0, x1: c + 1.0, y0: 0.3, y1: d.y + d.h + 0.17 };
    case 'shop': case 'shutter': return { x0: 0.2, x1: 3.4, y0: 0, y1: 2.98 };
    case 'portal': return { x0: c - 0.95, x1: c + 0.95, y0: 0, y1: 2.8 };
    default: return { x0: c - d.w / 2 - 0.22, x1: c + d.w / 2 + 0.22, y0: 0, y1: d.y + d.h + 0.18 };
  }
}

// ---------------------------------------------------------------- pintor
// G = { c: ctx color, r: ctx rugosidad }. Dentro de cell() las coordenadas son metros,
// con el origen en la esquina inferior izquierda del módulo e Y hacia arriba.
function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

function cell(G, col, row, fn) {
  for (const ctx of [G.c, G.r]) {
    const cw = ctx.canvas.width / FACADE_COLS;
    const ch = ctx.canvas.height / 2;
    ctx.save();
    ctx.translate(col * cw, row === 0 ? 2 * ch : ch);
    ctx.scale(cw / MODULE_W, -ch / FLOOR_H);
    ctx.beginPath();
    ctx.rect(0, 0, MODULE_W, FLOOR_H);
    ctx.clip();
  }
  fn();
  G.c.restore();
  G.r.restore();
}

function fill(G, color, x, y, w, h) {
  G.c.fillStyle = color;
  G.c.fillRect(x, y, w, h);
}

// rugosidad 0..1 (canal G del roughnessMap)
function rough(G, val, x, y, w, h) {
  const v = Math.round(val * 255);
  G.r.fillStyle = `rgb(${v},${v},${v})`;
  G.r.fillRect(x, y, w, h);
}

function hlines(G, color, x, y, w, h, step, lw) {
  G.c.fillStyle = color;
  for (let yy = y + step; yy < y + h - 1e-3; yy += step) G.c.fillRect(x, yy - lw / 2, w, lw);
}

function vlines(G, color, x, y, w, h, step, lw) {
  G.c.fillStyle = color;
  for (let xx = x + step; xx < x + w - 1e-3; xx += step) G.c.fillRect(xx - lw / 2, y, lw, h);
}

// ---------------------------------------------------------------- elementos
function drawZocalo(G, S, R, hgt = 0.9) {
  const W = MODULE_W;
  if (S.zoc === 'tile') {
    const t = 0.15;
    fill(G, '#f1efe6', 0, 0, W, hgt);
    const n = Math.round(W / t);
    const tw = W / n;
    for (let j = 0; j < Math.floor((hgt - 0.12) / t); j++) {
      for (let i = 0; i < n; i++) {
        const x = i * tw;
        const y = 0.06 + j * t;
        const cx = x + tw / 2;
        const cy = y + t / 2;
        const c = G.c;
        c.fillStyle = S.zocColor;
        c.beginPath();
        c.moveTo(cx, cy + t * 0.44);
        c.lineTo(cx + tw * 0.44, cy);
        c.lineTo(cx, cy - t * 0.44);
        c.lineTo(cx - tw * 0.44, cy);
        c.closePath();
        c.fill();
        c.fillStyle = S.zocColor2;
        c.fillRect(cx - tw * 0.12, cy - t * 0.12, tw * 0.24, t * 0.24);
        c.fillStyle = shade(S.zocColor, -0.25);
        c.fillRect(x - 0.006, y, 0.012, t);
      }
    }
    fill(G, S.zocColor, 0, hgt - 0.09, W, 0.09);
    fill(G, S.zocColor, 0, 0, W, 0.06);
    fill(G, shade(S.zocColor, 0.35), 0, hgt - 0.03, W, 0.03);
    rough(G, 0.35, 0, 0, W, hgt);
  } else if (S.zoc === 'stone') {
    fill(G, S.zocColor, 0, 0, W, hgt);
    const slab = W / 6;
    for (let i = 0; i < 6; i++) {
      const k = (R() - 0.5) * 0.16;
      fill(G, shade(S.zocColor, k), i * slab + 0.01, 0, slab - 0.02, hgt - 0.05);
      for (let s = 0; s < 40; s++) {
        fill(G, shade(S.zocColor, (R() - 0.5) * 0.5), i * slab + R() * slab, R() * (hgt - 0.06), 0.02, 0.015);
      }
    }
    fill(G, shade(S.zocColor, 0.25), 0, hgt - 0.05, W, 0.05);
    fill(G, 'rgba(0,0,0,0.22)', 0, hgt - 0.065, W, 0.015);
    rough(G, 0.6, 0, 0, W, hgt);
  } else {
    fill(G, S.zocColor, 0, 0, W, hgt);
    for (let s = 0; s < 30; s++) {
      fill(G, shade(S.zocColor, (R() - 0.5) * 0.12), R() * W, R() * hgt * 0.9, 0.2 + R() * 0.5, 0.03 + R() * 0.1);
    }
    fill(G, shade(S.zocColor, -0.18), 0, hgt - 0.025, W, 0.025);
  }
  // sombra del zócalo sobre sí mismo y suciedad junto al suelo
  const g = G.c.createLinearGradient(0, 0, 0, 0.35);
  g.addColorStop(0, 'rgba(60,50,40,0.30)');
  g.addColorStop(1, 'rgba(60,50,40,0)');
  fill(G, g, 0, 0, W, 0.35);
}

function drawTrim(G, S, x, y, w, h, t = 0.13) {
  if (S.trim && S.trim !== S.wall) {
    fill(G, S.trim, x - t, y - t, w + 2 * t, h + 2 * t);
    fill(G, 'rgba(0,0,0,0.16)', x - t, y - t - 0.015, w + 2 * t, 0.015);
    fill(G, 'rgba(0,0,0,0.10)', x + w + t, y - t, 0.012, h + 2 * t);
  } else {
    // recercado en relieve del mismo color: solo sombra y luz
    fill(G, 'rgba(0,0,0,0.13)', x - t, y - t - 0.018, w + 2 * t, 0.018);
    fill(G, 'rgba(0,0,0,0.09)', x + w + t, y - t, 0.014, h + 2 * t);
    fill(G, 'rgba(255,255,255,0.55)', x - t, y + h + t - 0.014, w + 2 * t, 0.014);
    fill(G, 'rgba(0,0,0,0.05)', x - t - 0.012, y - t, 0.012, h + 2 * t);
  }
}

function drawGlass(G, x, y, w, h, R) {
  const g = G.c.createLinearGradient(x, y + h, x + w, y);
  g.addColorStop(0, '#3a4c5c');
  g.addColorStop(0.45, '#1c2731');
  g.addColorStop(1, '#10171e');
  fill(G, g, x, y, w, h);
  // visillo
  if (R() < 0.6) fill(G, 'rgba(235,232,220,0.30)', x, y, w, h * (0.5 + R() * 0.5));
  // reflejo
  const c = G.c;
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.fillStyle = 'rgba(190,215,235,0.16)';
  c.beginPath();
  c.moveTo(x + w * 0.1, y + h);
  c.lineTo(x + w * 0.45, y + h);
  c.lineTo(x + w * 0.05, y + h * 0.3);
  c.lineTo(x - w * 0.3, y + h * 0.3);
  c.fill();
  c.restore();
  rough(G, 0.12, x, y, w, h);
}

function drawPersiana(G, S, x, y, w, h, frac) {
  if (!S.blind || frac <= 0) return;
  const ph = h * frac;
  const py = y + h - ph;
  fill(G, S.blind, x, py, w, ph);
  hlines(G, shade(S.blind, -0.28), x, py, w, ph, 0.055, 0.014);
  fill(G, shade(S.blind, -0.4), x, py, w, 0.03);
  fill(G, shade(S.blind, 0.15), x, y + h - 0.12, w, 0.12); // cajón
  rough(G, 0.7, x, py, w, ph);
}

function drawRecess(G, x, y, w, h) {
  fill(G, 'rgba(0,0,0,0.38)', x, y + h - 0.06, w, 0.06);
  fill(G, 'rgba(0,0,0,0.22)', x, y, 0.04, h);
}

function drawBars(G, x, y, w, h, o = {}) {
  const step = o.step ?? 0.115;
  const lw = o.lw ?? 0.024;
  const n = Math.max(2, Math.round(w / step));
  const st = w / n;
  for (let pass = 0; pass < 2; pass++) {
    const ox = pass === 0 ? 0.035 : 0;
    const oy = pass === 0 ? -0.04 : 0;
    const col = pass === 0 ? 'rgba(0,0,0,0.20)' : BLACK_IRON;
    G.c.fillStyle = col;
    for (let i = 0; i <= n; i++) G.c.fillRect(x + ox + i * st - lw / 2, y + oy, lw, h);
    for (const fy of o.rails ?? [0, 0.14, 0.86, 1]) {
      G.c.fillRect(x + ox - lw / 2, y + oy + fy * (h - lw * 1.4), w + lw, lw * 1.4);
    }
  }
  // adorno de forja: fila de anillas entre los dos travesaños superiores
  if (o.rings !== false) {
    const c = G.c;
    c.strokeStyle = BLACK_IRON;
    c.lineWidth = 0.016;
    const ry = y + h * 0.93;
    for (let i = 0; i < n; i++) {
      c.beginPath();
      c.ellipse(x + (i + 0.5) * st, ry, st * 0.3, Math.min(st * 0.3, h * 0.05), 0, 0, Math.PI * 2);
      c.stroke();
    }
  }
}

function drawSashes(G, S, x, y, w, h, leaves = 2, cross = true) {
  const f = 0.055;
  const col = S.frame;
  fill(G, col, x, y, w, f);
  fill(G, col, x, y + h - f, w, f);
  fill(G, col, x, y, f, h);
  fill(G, col, x + w - f, y, f, h);
  for (let i = 1; i < leaves; i++) fill(G, col, x + (w * i) / leaves - f * 0.7, y, f * 1.4, h);
  if (cross) fill(G, col, x, y + h * 0.62, w, f * 0.8);
  fill(G, 'rgba(0,0,0,0.25)', x + f, y + h - f - 0.012, w - 2 * f, 0.012);
}

function grime(G, x, y, w, len) {
  const g = G.c.createLinearGradient(0, y, 0, y - len);
  g.addColorStop(0, 'rgba(90,85,70,0.16)');
  g.addColorStop(1, 'rgba(90,85,70,0)');
  fill(G, g, x, y - len, w, len);
}

function drawWindow(G, S, R, o = {}) {
  const w = o.w ?? 1.1;
  const h = o.h ?? 1.45;
  const cx = o.cx ?? MODULE_W / 2;
  const y = o.y ?? 1.08;
  const x = cx - w / 2;
  drawTrim(G, S, x, y, w, h);
  // alféizar
  grime(G, x - 0.12, y - 0.2, 0.05, 0.5);
  grime(G, x + w + 0.07, y - 0.2, 0.05, 0.6);
  fill(G, 'rgba(0,0,0,0.22)', x - 0.2, y - 0.125, w + 0.4, 0.035);
  fill(G, S.modern ? '#c9c8c2' : shade(S.wall, -0.06), x - 0.2, y - 0.09, w + 0.4, 0.09);
  fill(G, 'rgba(255,255,255,0.5)', x - 0.2, y - 0.012, w + 0.4, 0.012);
  drawGlass(G, x, y, w, h, R);
  drawSashes(G, S, x, y, w, h, 2, !S.modern);
  drawPersiana(G, S, x + 0.03, y + 0.03, w - 0.06, h - 0.06, o.blind ?? 0);
  drawRecess(G, x, y, w, h);
  if (o.reja && !RELIEF_3D) drawBars(G, x - 0.1, y - 0.1, w + 0.2, h + 0.22);
}

function drawGeraniums(G, R, x, y, n) {
  const c = G.c;
  for (let i = 0; i < n; i++) {
    const px = x + i * 0.34;
    fill(G, '#b5572f', px - 0.09, y, 0.18, 0.15);
    fill(G, '#8f3f20', px - 0.1, y + 0.13, 0.2, 0.03);
    for (let k = 0; k < 16; k++) {
      c.fillStyle = k % 3 === 0 ? (R() < 0.5 ? '#d2202f' : '#e2487a') : R() < 0.5 ? '#2f7a3a' : '#3f8f45';
      c.beginPath();
      c.arc(px + (R() - 0.5) * 0.3, y + 0.2 + R() * 0.2, 0.045, 0, Math.PI * 2);
      c.fill();
    }
  }
}

function drawBalcony(G, S, R, o = {}) {
  // Todo el balcón queda por encima de B0: los primeros 30 cm de la fila alta deben ser
  // muro liso, porque también se ven como peto en la coronación del edificio.
  const B0 = 0.3;
  const w = o.w ?? 1.12;
  const h = o.h ?? 2.2;
  const cx = MODULE_W / 2;
  const y = B0 + 0.14;
  const x = cx - w / 2;
  const bw = w + 0.8;
  const bx = cx - bw / 2;
  drawTrim(G, S, x, y, w, h);
  drawGlass(G, x, y, w, h, R);
  drawSashes(G, S, x, y, w, h, 2, false);
  fill(G, S.frame, x + 0.055, y, w - 0.11, 0.5); // paño bajo ciego de la puerta balconera
  fill(G, shade(S.frame, -0.15), x + 0.12, y + 0.08, w / 2 - 0.2, 0.34);
  fill(G, shade(S.frame, -0.15), cx + 0.08, y + 0.08, w / 2 - 0.2, 0.34);
  rough(G, 0.7, x, y, w, 0.5);
  drawPersiana(G, S, x + 0.03, y + 0.03, w - 0.06, h - 0.06, o.blind ?? 0.3);
  drawRecess(G, x, y, w, h);
  if (o.flowers) drawGeraniums(G, R, bx + 0.25, y, 2 + Math.floor(R() * 3));
  if (RELIEF_3D) return;
  // sombra arrojada por la losa y la baranda
  fill(G, 'rgba(0,0,0,0.10)', bx + 0.06, y, bw, 0.9);
  // losa
  fill(G, '#b9b6ad', bx, B0 + 0.02, bw, 0.12);
  fill(G, '#d9d6cd', bx, B0 + 0.115, bw, 0.025);
  fill(G, 'rgba(0,0,0,0.3)', bx, B0, bw, 0.03);
  if (o.flowers) drawGeraniums(G, R, bx + 0.25, y, 2 + Math.floor(R() * 3));
  // baranda de forja
  drawBars(G, bx + 0.03, y, bw - 0.06, 0.95, { step: 0.105, lw: 0.022, rails: [0, 0.1, 1], rings: false });
  fill(G, BLACK_IRON, bx, y + 0.93, bw, 0.035);
}

function drawPanels(G, color, x, y, w, h, rows) {
  const ph = h / rows;
  for (let j = 0; j < rows; j++) {
    const py = y + j * ph + 0.07;
    const hh = ph - 0.14;
    fill(G, shade(color, -0.3), x + 0.07, py, w - 0.14, hh);
    fill(G, shade(color, 0.1), x + 0.09, py, w - 0.18, hh - 0.02);
    fill(G, shade(color, -0.08), x + 0.13, py + 0.04, w - 0.26, hh - 0.1);
  }
}

function drawDoor(G, S, R, o = {}) {
  const w = o.w ?? 1.1;
  const h = o.h ?? 2.3;
  const cx = MODULE_W / 2;
  const x = cx - w / 2;
  const y = 0.07;
  drawTrim(G, S, x, 0, w, h + y, 0.14);
  fill(G, shade(S.door, -0.45), x, y, w, h);
  const fan = o.fan ? 0.42 : 0;
  const dh = h - fan;
  const leaves = o.leaves ?? (w > 1.3 ? 2 : 1);
  const lw = w / leaves;
  for (let i = 0; i < leaves; i++) {
    fill(G, S.door, x + i * lw + 0.02, y, lw - 0.04, dh - 0.02);
    drawPanels(G, S.door, x + i * lw + 0.02, y + 0.05, lw - 0.04, dh - 0.1, 3);
  }
  // tirador y buzón de latón
  fill(G, '#c9a24a', leaves === 1 ? x + w - 0.2 : cx - 0.1, y + 1.02, 0.05, 0.16);
  if (leaves === 2) fill(G, '#c9a24a', cx + 0.05, y + 1.02, 0.05, 0.16);
  rough(G, 0.55, x, y, w, dh);
  if (fan) {
    drawGlass(G, x + 0.05, y + dh + 0.03, w - 0.1, fan - 0.08, R);
    drawBars(G, x + 0.05, y + dh + 0.03, w - 0.1, fan - 0.08, { step: 0.12, lw: 0.02, rails: [0, 1], rings: false });
  }
  drawRecess(G, x, y, w, h);
  // escalón
  fill(G, '#a9a59b', x - 0.18, 0, w + 0.36, 0.07);
  fill(G, '#c9c5ba', x - 0.18, 0.055, w + 0.36, 0.015);
  rough(G, 0.6, x - 0.18, 0, w + 0.36, 0.07);
}

function drawGarage(G, S, R) {
  const w = 2.55;
  const h = 2.25;
  const x = (MODULE_W - w) / 2;
  const col = S.garage || S.door;
  drawTrim(G, S, x, 0, w, h, 0.12);
  fill(G, col, x, 0.02, w, h - 0.02);
  hlines(G, shade(col, -0.3), x, 0.02, w, h, h / 5, 0.022);
  hlines(G, shade(col, 0.18), x, 0.0, w, h, h / 5, 0.012);
  // cuarterones
  for (let j = 0; j < 5; j++) {
    for (let i = 0; i < 4; i++) {
      const px = x + 0.1 + i * ((w - 0.2) / 4);
      const py = 0.09 + j * (h / 5);
      fill(G, shade(col, -0.12), px + 0.04, py, (w - 0.2) / 4 - 0.08, h / 5 - 0.14);
      fill(G, shade(col, 0.06), px + 0.055, py, (w - 0.2) / 4 - 0.11, h / 5 - 0.155);
    }
  }
  fill(G, '#2a2a2a', x + w / 2 - 0.08, 0.95, 0.16, 0.05);
  rough(G, 0.5, x, 0, w, h);
  drawRecess(G, x, 0, w, h);
  fill(G, 'rgba(40,35,30,0.35)', x, 0, w, 0.05);
}

function drawSign(G, S, R, x, w) {
  fill(G, 'rgba(0,0,0,0.2)', x + 0.03, 2.4, w, 0.5);
  fill(G, S.sign, x, 2.43, w, 0.5);
  fill(G, shade(S.sign, 0.25), x, 2.9, w, 0.03);
  fill(G, shade(S.sign, -0.25), x, 2.43, w, 0.03);
  // "letras" ilegibles
  let lx = x + 0.3;
  const end = x + w - 0.3;
  while (lx < end) {
    const lw = 0.08 + R() * 0.1;
    if (R() > 0.15) fill(G, 'rgba(250,246,230,0.92)', lx, 2.58, lw, 0.2);
    lx += lw + 0.045;
  }
  rough(G, 0.4, x, 2.43, w, 0.5);
}

function drawShop(G, S, R) {
  const x = 0.3;
  const w = MODULE_W - 0.6;
  const y = 0.4;
  const h = 1.95;
  const alu = '#8e9396';
  fill(G, alu, x - 0.05, y - 0.05, w + 0.1, h + 0.1);
  // interior tenue
  const g = G.c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, '#3d4a50');
  g.addColorStop(0.5, '#27343b');
  g.addColorStop(1, '#141b20');
  fill(G, g, x, y, w, h);
  // género expuesto
  for (let i = 0; i < 9; i++) {
    const bw = 0.15 + R() * 0.25;
    const bh = 0.15 + R() * 0.45;
    fill(G, `hsla(${Math.floor(R() * 360)},35%,${45 + R() * 25}%,0.55)`, x + 0.1 + R() * (w - 0.5), y + 0.05, bw, bh);
  }
  fill(G, 'rgba(230,225,205,0.25)', x, y + 1.25, w, 0.03); // balda
  // reflejo
  const c = G.c;
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.fillStyle = 'rgba(200,225,240,0.13)';
  c.beginPath();
  c.moveTo(x + 0.3, y + h);
  c.lineTo(x + 1.3, y + h);
  c.lineTo(x + 0.4, y);
  c.lineTo(x - 0.6, y);
  c.fill();
  c.restore();
  rough(G, 0.1, x, y, w, h);
  // puerta de cristal a la derecha
  const dx = x + w - 0.95;
  fill(G, alu, dx - 0.05, 0.05, 0.06, h + y - 0.05);
  fill(G, g, dx, 0.07, 0.95, y - 0.07);
  fill(G, alu, dx, y + h * 0.5, 0.05, 0.3);
  fill(G, alu, x, y + h - 0.32, w, 0.04);
  fill(G, alu, dx, 0.03, 1.0, 0.05);
  rough(G, 0.1, dx, 0.07, 0.95, y);
  drawRecess(G, x, y, w, h);
  if (S.awning && R() < 0.6 && !RELIEF_3D) {   // con relieve, el toldo es 3D
    // toldo de rayas
    const ay = 2.05;
    const ah = 0.42;
    fill(G, 'rgba(0,0,0,0.25)', x - 0.1, ay - 0.1, w + 0.3, 0.1);
    for (let i = 0; i < 14; i++) {
      fill(G, i % 2 ? '#f1ecdc' : S.awning, x - 0.1 + (i * (w + 0.2)) / 14, ay, (w + 0.2) / 14 + 0.005, ah);
    }
    fill(G, 'rgba(0,0,0,0.18)', x - 0.1, ay, w + 0.2, 0.05);
    rough(G, 0.85, x - 0.1, ay, w + 0.2, ah);
  }
  drawSign(G, S, R, 0.25, MODULE_W - 0.5);
}

function drawShutter(G, S, R) {
  const x = 0.45;
  const w = MODULE_W - 0.9;
  const h = 2.35;
  const col = '#9a9d9c';
  fill(G, '#6f7375', x - 0.06, 0, w + 0.12, h + 0.06);
  fill(G, col, x, 0.03, w, h - 0.03);
  hlines(G, shade(col, -0.3), x, 0.03, w, h, 0.09, 0.02);
  hlines(G, shade(col, 0.25), x, 0.045, w, h, 0.09, 0.014);
  fill(G, '#55585a', x, 0.03, w, 0.1);
  fill(G, '#3a3c3d', x + w / 2 - 0.06, 0.05, 0.12, 0.06);
  // pintada/desgaste sutil
  grime(G, x, h, w, 1.2);
  rough(G, 0.45, x, 0, w, h);
  drawRecess(G, x, 0, w, h);
  drawSign(G, S, R, 0.25, MODULE_W - 0.5);
}

function drawPortal(G, S, R) {
  // portal de bloque: puerta de aluminio y vidrio con montante
  const w = 1.6, h = 2.5, x = (MODULE_W - w) / 2, y = 0.05, alu = '#7d8285';
  fill(G, alu, x - 0.06, 0, w + 0.12, h + y + 0.06);
  drawGlass(G, x, y, w, h, R);
  fill(G, 'rgba(20,24,28,0.45)', x, y, w, h * 0.78);
  fill(G, alu, x, y + h * 0.78, w, 0.05);
  fill(G, alu, x + w / 2 - 0.03, y, 0.06, h * 0.78);
  fill(G, '#c9c9c4', x + w / 2 - 0.14, y + 1.0, 0.04, 0.3);
  fill(G, '#b9b6ad', x - 0.25, 0, w + 0.5, 0.05);
  rough(G, 0.25, x, y, w, h);
  drawRecess(G, x, y, w, h);
  // número de portal
  fill(G, '#2a2c2e', MODULE_W / 2 - 0.12, y + h + 0.12, 0.24, 0.18);
}

function paintBrick(G, S, R) {
  // ladrillo visto a soga: hiladas de 7.5 cm, piezas de 24 cm con llaga de 1 cm
  const c = G.c, sx = TW / (MODULE_W * FACADE_COLS), sy = TH / (FLOOR_H * 2);
  const bh = 0.075 * sy, bw = 0.25 * sx;
  c.fillStyle = '#cfc6b6'; c.fillRect(0, 0, TW, TH);
  for (let r = 0, y = 0; y < TH; r++, y += bh) {
    for (let x = (r % 2) * bw / 2 - bw; x < TW; x += bw) {
      c.fillStyle = shade(S.wall, (R() - 0.5) * 0.22);
      c.fillRect(x + 0.6, y + 0.6, bw - 1.2, bh - 1.2);
    }
  }
  G.r.fillStyle = 'rgb(225,225,225)';
  G.r.fillRect(0, 0, G.r.canvas.width, G.r.canvas.height);
}

function floorBand(G, top) {
  // línea de imposta / cornisa en lo alto de cada planta
  fill(G, 'rgba(0,0,0,0.07)', 0, FLOOR_H - 0.16, MODULE_W, 0.02);
  fill(G, 'rgba(255,255,255,0.35)', 0, FLOOR_H - 0.14, MODULE_W, 0.14);
  fill(G, 'rgba(0,0,0,0.05)', 0, FLOOR_H - 0.03, MODULE_W, 0.03);
  if (top) fill(G, 'rgba(0,0,0,0.04)', 0, FLOOR_H - 0.6, MODULE_W, 0.44);
}

// ---------------------------------------------------------------- composición
function paintWallBase(G, S, R) {
  const c = G.c;
  c.fillStyle = S.wall;
  c.fillRect(0, 0, TW, TH);
  G.r.fillStyle = 'rgb(235,235,235)';
  G.r.fillRect(0, 0, G.r.canvas.width, G.r.canvas.height);
  // manos de cal irregulares
  for (let i = 0; i < 260; i++) {
    const x = R() * TW;
    const y = R() * TH;
    const rx = 20 + R() * 70;
    const ry = 10 + R() * 40;
    c.fillStyle = R() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(120,110,90,0.022)';
    for (const ox of [-TW, 0, TW]) {
      c.beginPath();
      c.ellipse(x + ox, y, rx, ry, 0, 0, Math.PI * 2);
      c.fill();
    }
  }
}

function speckle(G, R) {
  const c = G.c;
  const img = c.getImageData(0, 0, TW, TH);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (R() - 0.5) * 9;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  c.putImageData(img, 0, 0);
}

function paintIndustrial(G, S, R) {
  // planta baja: muro de bloque pintado con portón
  for (let col = 0; col < FACADE_COLS; col++) {
    cell(G, col, 0, () => {
      // llagas de bloque apenas visibles
      hlines(G, 'rgba(0,0,0,0.035)', 0, 0, MODULE_W, FLOOR_H, 0.2, 0.012);
      drawZocalo(G, S, R, 1.0);
      if (col === 1) {
        const w = 3.2;
        const h = 2.85;
        const x = (MODULE_W - w) / 2;
        fill(G, shade(S.gate, -0.45), x - 0.06, 0, w + 0.12, h + 0.06);
        fill(G, S.gate, x, 0.02, w, h - 0.02);
        vlines(G, shade(S.gate, -0.25), x, 0.02, w, h, 0.16, 0.03);
        vlines(G, shade(S.gate, 0.18), x + 0.03, 0.02, w, h, 0.16, 0.015);
        fill(G, shade(S.gate, -0.4), x + w / 2 - 0.015, 0.02, 0.03, h);
        fill(G, shade(S.gate, -0.3), x, h * 0.5, w, 0.06);
        // puerta peatonal inserta
        G.c.strokeStyle = shade(S.gate, -0.45);
        G.c.lineWidth = 0.03;
        G.c.strokeRect(x + w * 0.56, 0.05, 0.85, 2.0);
        fill(G, '#222', x + w * 0.56 + 0.7, 1.0, 0.05, 0.14);
        grime(G, x, h, w, 0.9);
        fill(G, 'rgba(110,60,30,0.14)', x, 0.02, w, 0.25); // óxido en el bajo
        rough(G, 0.45, x, 0, w, h);
        drawRecess(G, x, 0, w, h);
      } else if (col === 3) {
        // ventana alta apaisada con reja
        const x = 0.9;
        const w = 1.8;
        const y = 1.9;
        const h = 0.7;
        drawGlass(G, x, y, w, h, R);
        fill(G, '#6f7375', x, y, w, 0.04);
        fill(G, '#6f7375', x + w / 2 - 0.02, y, 0.04, h);
        drawRecess(G, x, y, w, h);
        drawBars(G, x, y, w, h, { step: 0.14, lw: 0.022, rails: [0, 1], rings: false });
        grime(G, x, y, 0.06, 0.7);
        grime(G, x + w - 0.06, y, 0.06, 0.8);
      }
      for (let i = 0; i < 3; i++) grime(G, R() * MODULE_W, FLOOR_H, 0.05 + R() * 0.1, 0.5 + R() * 1.2);
    });
    // plantas altas: chapa grecada con franja de lucernario
    cell(G, col, 1, () => {
      fill(G, S.sheet, 0, 0.5, MODULE_W, FLOOR_H - 0.5);
      vlines(G, shade(S.sheet, -0.2), 0, 0.5, MODULE_W + 0.2, FLOOR_H - 0.5, 0.2, 0.035);
      vlines(G, shade(S.sheet, 0.3), 0.045, 0.5, MODULE_W + 0.2, FLOOR_H - 0.5, 0.2, 0.02);
      fill(G, 'rgba(0,0,0,0.25)', 0, 0.46, MODULE_W, 0.04);
      rough(G, 0.5, 0, 0.5, MODULE_W, FLOOR_H - 0.5);
      if (col % 2 === 0) {
        fill(G, '#c8d2cf', 0.5, 1.5, 2.6, 0.8);
        vlines(G, 'rgba(255,255,255,0.35)', 0.5, 1.5, 2.6, 0.8, 0.2, 0.03);
        fill(G, 'rgba(0,0,0,0.2)', 0.5, 2.27, 2.6, 0.03);
        rough(G, 0.3, 0.5, 1.5, 2.6, 0.8);
      }
      fill(G, shade(S.sheet, -0.3), 0, FLOOR_H - 0.07, MODULE_W, 0.07);
    });
  }
}

function paintStyle(G, S, R) {
  if (S.brick) paintBrick(G, S, R); else paintWallBase(G, S, R);
  if (S.kind === 'ind') {
    paintIndustrial(G, S, R);
    speckle(G, R);
    return;
  }
  const pub = S.kind === 'pub';
  for (let col = 0; col < FACADE_COLS; col++) {
    cell(G, col, 0, () => {
      floorBand(G, false);
      drawZocalo(G, S, R, pub ? 1.0 : 0.9);
      const kind = S.ground[col];
      const d = holeDims(S, kind, true);
      if (kind === 'win') {
        drawWindow(G, S, R, pub
          ? { ...d, reja: true }
          : { ...d, reja: !S.modern, blind: R() < 0.75 ? 0.25 + R() * 0.75 : 0 });
      } else if (kind === 'door' || kind === 'porch') {
        drawDoor(G, S, R, { fan: S.fan[col] });
      } else if (kind === 'bigdoor') {
        drawDoor(G, S, R, { w: 1.7, h: 2.6, leaves: 2, fan: true });
      } else if (kind === 'garage') {
        drawGarage(G, S, R);
      } else if (kind === 'shop') {
        drawShop(G, S, R);
      } else if (kind === 'shutter') {
        drawShutter(G, S, R);
      } else if (kind === 'portal') {
        drawPortal(G, S, R);
      }
    });
    cell(G, col, 1, () => {
      floorBand(G, true);
      const kind = S.upper[col];
      const d = holeDims(S, kind, false);
      if (kind === 'balcony') {
        drawBalcony(G, S, R, pub ? { blind: 0 } : { blind: 0.15 + R() * 0.6, flowers: R() < 0.6 });
      } else if (kind === 'win') {
        drawWindow(G, S, R, pub ? d : { ...d, blind: R() < 0.85 ? 0.2 + R() * 0.8 : 0 });
      }
    });
  }
  speckle(G, R);
}

// ---------------------------------------------------------------- material
const SHADER_MAP = /* glsl */ `
#ifdef USE_MAP
	// u: módulos repetidos; v: fila 0 = planta baja, fila 1 = planta tipo repetida
	vec2 facUv = vMapUv;
	vec2 facDx = dFdx( vMapUv );
	vec2 facDy = dFdy( vMapUv );
	float facFloor = vMapUv.y * 2.0 - 0.0005;
	float facRow = facFloor < 1.0 ? clamp( facFloor, 0.0, 1.0 ) : fract( facFloor );
	facRow = clamp( facRow, 0.006, 0.994 );
	facUv.y = ( facFloor < 1.0 ? 0.0 : 0.5 ) + facRow * 0.5;
	vec4 sampledDiffuseColor = textureGrad( map, facUv, facDx, facDy );
	diffuseColor *= sampledDiffuseColor;
#endif
`;

const SHADER_ROUGH = /* glsl */ `
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	#ifdef USE_MAP
		roughnessFactor *= textureGrad( roughnessMap, facUv, facDx, facDy ).g;
	#else
		roughnessFactor *= texture2D( roughnessMap, vRoughnessMapUv ).g;
	#endif
#endif
`;

// el relieve de la cal se desvanece con la distancia (derivada de la UV por píxel): de cerca se nota la
// llana; a media distancia el muro se lee liso y luminoso, sin moteado
const SHADER_BUMP = THREE.ShaderChunk.bumpmap_pars_fragment.replace(
  'return vec2( dBx, dBy );',
  'float facBumpFade = 1.0 - smoothstep( 0.003, 0.012, max( length( dSTdx ), length( dSTdy ) ) );\n\t\treturn vec2( dBx, dBy ) * facBumpFade;');

function patchShader(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <bumpmap_pars_fragment>', SHADER_BUMP)
    .replace('#include <map_fragment>', SHADER_MAP)
    .replace('#include <roughnessmap_fragment>', SHADER_ROUGH);
}

const cache = new Map();

function setupTexture(tex, srgb) {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1 / (MODULE_W * FACADE_COLS), 1 / (FLOOR_H * 2));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// relieve fino del enlucido de cal (irregularidades de llana y grano), compartido por todas las fachadas
let plasterBump = null;
function plasterTexture() {
  if (plasterBump) return plasterBump;
  const N = 256, cv = makeCanvas(N, N), g = cv.getContext('2d'), R = rng(771);
  g.fillStyle = '#808080'; g.fillRect(0, 0, N, N);
  for (let i = 0; i < 260; i++) {                 // ondulación suave
    const x = R() * N, y = R() * N, r = 10 + R() * 34, v = R() < 0.5 ? 0 : 255;
    for (const [ox, oy] of [[0, 0], [N, 0], [-N, 0], [0, N], [0, -N]]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, `rgba(${v},${v},${v},0.10)`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, 2 * r, 2 * r);
    }
  }
  for (let i = 0; i < 5000; i++) { const v = R() * 255 | 0; g.fillStyle = `rgba(${v},${v},${v},0.07)`; g.fillRect(R() * N, R() * N, 2, 2); }   // grano fino y suave
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 1.6, 1 / 1.6); t.anisotropy = 4;
  return (plasterBump = t);
}

function buildMaterial(idx) {
  const S = STYLES[idx];
  const cc = makeCanvas(TW, TH);
  const rc = makeCanvas(TW / 2, TH / 2);
  const G = { c: cc.getContext('2d', { willReadFrequently: true }), r: rc.getContext('2d') };
  paintStyle(G, S, rng(0x9e3779b9 ^ (idx * 7919)));

  const map = setupTexture(new THREE.CanvasTexture(cc), true);
  const roughnessMap = setupTexture(new THREE.CanvasTexture(rc), false);
  const mat = new THREE.MeshStandardMaterial({ map, roughnessMap, roughness: 1, metalness: 0, bumpMap: plasterTexture(), bumpScale: 0.6 });
  mat.name = `facade-${idx}-${S.kind}`;
  mat.userData.facadeStyle = idx;
  mat.onBeforeCompile = patchShader;
  mat.customProgramCacheKey = () => 'palomares-facade-v3';
  return mat;
}

/** Número de variantes de fachada (materiales compartidos como máximo). */
export const FACADE_VARIANTS = STYLES.length;

/** Estilo completo (disposición de huecos por módulo, colores) para colocar relieve 3D encima de la textura. */
export function facadeStyle(building) {
  return STYLES[styleIndex(building)];
}

/** Índice de variante (0..FACADE_VARIANTS-1), determinista por id/use/year. */
export function facadeVariant(building) {
  return styleIndex(building);
}

/**
 * Material de muro compartido para un edificio de town.json.
 * UV esperadas en metros: u = recorrido a lo largo del muro, v = altura sobre la base.
 */
export function wallMaterial(building) {
  const idx = styleIndex(building);
  let m = cache.get(idx);
  if (!m) {
    m = buildMaterial(idx);
    cache.set(idx, m);
  }
  return m;
}
