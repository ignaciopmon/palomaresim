// HUD de Palomaresim: minimapa, placa de calle, velocímetro, ayuda y mapa grande.
// API: createHud(town) -> { update(state), toggleMap(open?), mapOpen, element, dispose() }
// Coordenadas locales en metros: x = Este, z = Sur (norte = -z).
// heading en radianes: 0 = mirando al norte (-z), positivo hacia el este.
import './hud.css';

/* ------------------------------------------------------------------ estilo */

const COL = {
  outside: '#232830',
  ground: '#ebe5d6',
  building: '#cbbca4',
  buildingEdge: '#a39379',
  roadCasing: '#b3ab9b',
  road: '#ffffff',
  roadMajor: '#fff3c4',
  roadMajorCasing: '#c9a94e',
  track: '#a48a62',
  path: '#8d8676',
  cobalt: '#1d3f94',
  ink: '#2b2a26',
};

const AREA_STYLE = {
  park: '#bcd6a2',
  playground: '#cfe0a8',
  pitch: '#a9cf9b',
  grass: '#cfe1b4',
  wood: '#a9c794',
  scrub: '#cdd6ae',
  heath: '#dcd9b4',
  orchard: '#d3ddb0',
  farmland: '#e6dcbb',
  plaza: '#f3e6c6',
  fountain: '#9cc4dc',
  garden: '#c4dba8',
  swimming_pool: '#8fc3e0',
  parking: '#dedbd2',
};

// Anchura en metros y orden de pintado por tipo de vía.
const ROAD_STYLE = {
  secondary: { w: 9, z: 5, major: true },
  tertiary: { w: 8, z: 4, major: true },
  residential: { w: 6, z: 3 },
  living_street: { w: 5, z: 3 },
  unclassified: { w: 6, z: 3 },
  pedestrian: { w: 5, z: 2 },
  service: { w: 3.6, z: 2 },
  track: { w: 2.6, z: 1, dash: 'track' },
  footway: { w: 1.6, z: 0, dash: 'path' },
  path: { w: 1.6, z: 0, dash: 'path' },
  cycleway: { w: 1.8, z: 0, dash: 'path' },
  steps: { w: 1.6, z: 0, dash: 'path' },
};
const ROAD_DEFAULT = { w: 4, z: 2 };

// POIs: rank 1 = hitos (siempre visibles, se anclan al borde del minimapa),
// rank 2 = con icono, rank 3 = punto pequeño. Los no listados no se pintan.
const POI_STYLE = {
  townhall: { rank: 1, color: '#1d3f94', glyph: 'A', label: 'Ayuntamiento' },
  place_of_worship: { rank: 1, color: '#7a3b2e', glyph: 'cross', label: 'Iglesia' },
  theatre: { rank: 1, color: '#8a2f5b', glyph: 'T', label: 'Teatro' },
  pharmacy: { rank: 2, color: '#1f8a4c', glyph: 'plus', label: 'Farmacia' },
  school: { rank: 2, color: '#b5651d', glyph: 'E', label: 'Colegio' },
  community_centre: { rank: 2, color: '#56608a', glyph: 'C', label: 'Centro cívico' },
  social_facility: { rank: 2, color: '#56608a', glyph: 'S', label: 'Servicios sociales' },
  library: { rank: 2, color: '#56608a', glyph: 'B', label: 'Biblioteca' },
  cafe: { rank: 3, color: '#8a6a3c', label: 'Cafetería' },
  bar: { rank: 3, color: '#8a6a3c', label: 'Bar' },
  restaurant: { rank: 3, color: '#8a6a3c', label: 'Restaurante' },
  childcare: { rank: 3, color: '#b5651d', label: 'Escuela infantil' },
  kindergarten: { rank: 3, color: '#b5651d', label: 'Escuela infantil' },
  playground: { rank: 3, color: '#4f8a3a', label: 'Parque infantil' },
  bus_stop: { rank: 3, color: '#2f6fb0', label: 'Parada de autobús' },
};

const SYS_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const MM_SIZE = 220; // lado del canvas del minimapa (px CSS)
const MM_R = 98; // radio del círculo
const MM_SCALE_FOOT = 1.3; // px CSS por metro a pie
const MM_SCALE_CAR = 0.8; // px CSS por metro a velocidad alta en coche
const NEAR_M = 40; // radio para "cerca de"
const STREET_MAX_M = 45; // distancia máxima a una vía para rotularla
const GRID = 25; // celda de la rejilla espacial (m)

/* ---------------------------------------------------------------- utilidades */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function distToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function pointInPoly(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const xi = p[i][0], zi = p[i][1], xj = p[j][0], zj = p[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distToPoly(x, z, p) {
  if (pointInPoly(x, z, p)) return 0;
  let d = Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    d = Math.min(d, distToSeg(x, z, p[j][0], p[j][1], p[i][0], p[i][1]));
  }
  return d;
}

function polyArea(p) {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return Math.abs(a) / 2;
}

function polyCentroid(p) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const f = p[j][0] * p[i][1] - p[i][0] * p[j][1];
    a += f; cx += (p[j][0] + p[i][0]) * f; cz += (p[j][1] + p[i][1]) * f;
  }
  if (Math.abs(a) < 1e-6) {
    let sx = 0, sz = 0;
    for (const q of p) { sx += q[0]; sz += q[1]; }
    return [sx / p.length, sz / p.length];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

// "Calle Virgen del Rocío" -> { type: 'Calle', name: 'Virgen del Rocío' }
const STREET_TYPES = /^(Calle|Callejón|Avenida|Plaza|Plazuela|Paseo|Camino|Carretera|Travesía|Ronda|Glorieta|Pasaje|Barriada|Urbanización|Cuesta)\s+(.+)$/i;
function splitStreet(n) {
  const m = STREET_TYPES.exec(n);
  return m ? { type: m[1], name: m[2] } : { type: '', name: n };
}
const ABBR = { calle: 'C.', avenida: 'Av.', plaza: 'Pl.', callejón: 'Cjón.', carretera: 'Ctra.', travesía: 'Trav.' };
function shortStreet(n) {
  const s = splitStreet(n);
  if (!s.type) return n;
  const a = ABBR[s.type.toLowerCase()];
  return (a || s.type) + ' ' + s.name;
}

/* ------------------------------------------------------- preparación de datos */

function prepare(town) {
  const half = (town.meta && town.meta.half) || 400;
  const lim = half + 80;
  const near = (p) => p[0] > -lim && p[0] < lim && p[1] > -lim && p[1] < lim;

  const areas = (town.areas || [])
    .filter((a) => a.p && a.p.length >= 3)
    .map((a) => ({ k: a.k, n: a.n || '', p: a.p, area: polyArea(a.p), c: polyCentroid(a.p) }))
    .sort((a, b) => b.area - a.area);

  const roads = (town.roads || [])
    .filter((r) => r.p && r.p.length >= 2 && r.p.some(near))
    .map((r) => ({ k: r.k, n: r.n || '', p: r.p, st: ROAD_STYLE[r.k] || ROAD_DEFAULT }))
    .sort((a, b) => a.st.z - b.st.z);

  const buildings = [];
  for (const b of town.buildings || []) for (const part of b.parts || []) if (part.p && part.p.length >= 3) buildings.push(part.p);

  const seen = new Set();
  const pois = [];
  for (const p of town.pois || []) {
    const st = POI_STYLE[p.k];
    if (!p.n || !p.p) continue;
    const key = p.k + '|' + p.n;
    if (seen.has(key)) continue;
    seen.add(key);
    pois.push({ k: p.k, n: p.n, x: p.p[0], z: p.p[1], st: st || null });
  }
  pois.sort((a, b) => ((b.st && b.st.rank) || 9) - ((a.st && a.st.rank) || 9)); // hitos al final (encima)

  // Rejilla espacial de segmentos de vías con nombre.
  const grid = new Map();
  const names = [];
  const nameIdx = new Map();
  for (const r of roads) {
    if (!r.n) continue;
    let ni = nameIdx.get(r.n);
    if (ni === undefined) { ni = names.length; names.push(r.n); nameIdx.set(r.n, ni); }
    for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], b = r.p[i + 1];
      if (!near(a) && !near(b)) continue;
      const seg = [a[0], a[1], b[0], b[1], ni];
      const x0 = Math.floor(Math.min(a[0], b[0]) / GRID), x1 = Math.floor(Math.max(a[0], b[0]) / GRID);
      const z0 = Math.floor(Math.min(a[1], b[1]) / GRID), z1 = Math.floor(Math.max(a[1], b[1]) / GRID);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const key = gx + ',' + gz;
        let cell = grid.get(key);
        if (!cell) grid.set(key, (cell = []));
        cell.push(seg);
      }
    }
  }

  // Cadenas de vías con el mismo nombre (para rotular el mapa grande).
  const byName = new Map();
  for (const r of roads) {
    if (!r.n) continue;
    if (!byName.has(r.n)) byName.set(r.n, []);
    byName.get(r.n).push(r);
  }
  const chains = [];
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.6 && Math.abs(a[1] - b[1]) < 0.6;
  for (const [n, list] of byName) {
    const lines = list.map((r) => r.p.slice());
    let merged = true;
    while (merged && lines.length > 1) {
      merged = false;
      outer: for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
        const A = lines[i], B = lines[j];
        let m = null;
        if (same(A[A.length - 1], B[0])) m = A.concat(B.slice(1));
        else if (same(B[B.length - 1], A[0])) m = B.concat(A.slice(1));
        else if (same(A[0], B[0])) m = A.slice().reverse().concat(B.slice(1));
        else if (same(A[A.length - 1], B[B.length - 1])) m = A.concat(B.slice().reverse().slice(1));
        if (m) { lines[i] = m; lines.splice(j, 1); merged = true; break outer; }
      }
    }
    const z = Math.max(...list.map((r) => r.st.z));
    for (const p of lines) {
      let len = 0;
      for (let i = 0; i + 1 < p.length; i++) len += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
      chains.push({ n, text: shortStreet(n), p, len, z });
    }
  }
  chains.sort((a, b) => b.z - a.z || b.len - a.len);

  return { half, areas, roads, buildings, pois, grid, names, chains, namedAreas: areas.filter((a) => a.n) };
}

/* ------------------------------------------------------------ dibujo del mapa */

function tracePoly(ctx, p) {
  ctx.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
}

// Dibuja la base del mapa. El contexto ya debe estar transformado a metros
// (1 unidad = 1 m); `s` = píxeles de dispositivo por metro, para trazos mínimos.
function drawBase(ctx, D, s) {
  const h = D.half;
  const px = (n) => n / s;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-h, -h, 2 * h, 2 * h);
  ctx.clip();
  ctx.fillStyle = COL.ground;
  ctx.fillRect(-h, -h, 2 * h, 2 * h);

  for (const a of D.areas) {
    const c = AREA_STYLE[a.k];
    if (!c) continue;
    ctx.beginPath();
    tracePoly(ctx, a.p);
    ctx.closePath();
    ctx.fillStyle = c;
    ctx.fill();
    if (a.k === 'plaza' || a.k === 'fountain' || a.k === 'pitch') {
      ctx.lineWidth = px(1);
      ctx.strokeStyle = 'rgba(90,80,60,0.35)';
      ctx.stroke();
    }
  }

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Carcasas y relleno, de menor a mayor categoría.
  for (let pass = 0; pass < 2; pass++) {
    for (const r of D.roads) {
      const st = r.st;
      if (st.dash) {
        if (pass === 0) continue;
        ctx.setLineDash(st.dash === 'track' ? [px(7), px(5)] : [px(3), px(3.5)]);
        ctx.lineCap = 'butt';
        ctx.strokeStyle = st.dash === 'track' ? COL.track : COL.path;
        ctx.lineWidth = Math.max(st.w * 0.55, px(1.3));
      } else if (pass === 0) {
        ctx.strokeStyle = st.major ? COL.roadMajorCasing : COL.roadCasing;
        ctx.lineWidth = Math.max(st.w, px(2)) + px(2.2);
      } else {
        ctx.strokeStyle = st.major ? COL.roadMajor : COL.road;
        ctx.lineWidth = Math.max(st.w, px(2));
      }
      ctx.beginPath();
      tracePoly(ctx, r.p);
      ctx.stroke();
      if (st.dash) { ctx.setLineDash([]); ctx.lineCap = 'round'; }
    }
  }

  ctx.fillStyle = COL.building;
  ctx.strokeStyle = COL.buildingEdge;
  ctx.lineWidth = Math.min(Math.max(0.3, px(0.8)), px(1.6));
  ctx.beginPath();
  for (const p of D.buildings) { tracePoly(ctx, p); ctx.closePath(); }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// Icono de POI centrado en (x, y), en píxeles del contexto actual.
function drawPoi(ctx, st, x, y, r, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha == null ? 1 : alpha;
  if (!st || st.rank >= 3 || !st.glyph) {
    const rr = r * 0.42;
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    ctx.fillStyle = (st && st.color) || '#666';
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.16);
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = st.color;
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.2);
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.fillStyle = '#fff';
  if (st.glyph === 'plus') {
    const a = r * 0.58, b = r * 0.2;
    ctx.fillRect(x - a, y - b, 2 * a, 2 * b);
    ctx.fillRect(x - b, y - a, 2 * b, 2 * a);
  } else if (st.glyph === 'cross') {
    const b = r * 0.14;
    ctx.fillRect(x - b, y - r * 0.64, 2 * b, r * 1.28);
    ctx.fillRect(x - r * 0.42, y - r * 0.3, r * 0.84, 2 * b);
  } else {
    ctx.font = `700 ${(r * 1.35).toFixed(1)}px ${SYS_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(st.glyph);
    const asc = m.actualBoundingBoxAscent || r, desc = m.actualBoundingBoxDescent || 0;
    ctx.fillText(st.glyph, x, y + (asc - desc) / 2);
  }
  ctx.restore();
}

// Flecha del jugador apuntando hacia -y, centrada en el origen.
function drawArrow(ctx, size) {
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.72, size * 0.78);
  ctx.lineTo(0, size * 0.38);
  ctx.lineTo(-size * 0.72, size * 0.78);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.34;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.fillStyle = COL.cobalt;
  ctx.fill();
}

/* --------------------------------------------------- texto a lo largo de vías */

// Recorta una polilínea a un rectángulo y devuelve los tramos visibles.
function clipLine(pts, x0, y0, x1, y1) {
  const runs = [];
  let run = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
    const dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1, ok = true;
    const edges = [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]];
    for (const [p, q] of edges) {
      if (p === 0) { if (q < 0) { ok = false; break; } }
      else {
        const t = q / p;
        if (p < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; }
        else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
      }
    }
    if (!ok) { run = null; continue; }
    const a = [ax + dx * t0, ay + dy * t0], b = [ax + dx * t1, ay + dy * t1];
    if (run && t0 === 0) run.push(b);
    else { run = [a, b]; runs.push(run); }
    if (t1 < 1) run = null;
  }
  return runs;
}

function pathSampler(pts) {
  const cum = [0];
  for (let i = 0; i + 1 < pts.length; i++) cum.push(cum[i] + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  const total = cum[cum.length - 1];
  let k = 0;
  const at = (d) => {
    d = clamp(d, 0, total);
    if (d < cum[k]) k = 0;
    while (k + 2 < cum.length && cum[k + 1] < d) k++;
    const seg = cum[k + 1] - cum[k] || 1;
    const t = (d - cum[k]) / seg;
    return [pts[k][0] + (pts[k + 1][0] - pts[k][0]) * t, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * t];
  };
  return { total, at };
}

class Occupancy {
  constructor(cell) { this.cell = cell; this.m = new Map(); }
  _k(x, y) { return Math.floor(x / this.cell) + ',' + Math.floor(y / this.cell); }
  hit(x, y, r) {
    const c = this.cell, n = Math.ceil(r / c);
    const gx = Math.floor(x / c), gy = Math.floor(y / c);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const l = this.m.get(gx + i + ',' + (gy + j));
      if (!l) continue;
      for (const q of l) if (Math.abs(q[0] - x) < r + q[2] && Math.abs(q[1] - y) < r + q[2]) return true;
    }
    return false;
  }
  add(x, y, r) {
    const k = this._k(x, y);
    let l = this.m.get(k);
    if (!l) this.m.set(k, (l = []));
    l.push([x, y, r]);
  }
  hitBox(x, y, w, h) {
    const step = h;
    for (let px = x + h / 2; px < x + w; px += step) if (this.hit(px, y + h / 2, h / 2)) return true;
    return this.hit(x + w - h / 2, y + h / 2, h / 2);
  }
  addBox(x, y, w, h) {
    for (let px = x + h / 2; px < x + w; px += h) this.add(px, y + h / 2, h / 2);
    this.add(x + w - h / 2, y + h / 2, h / 2);
  }
}

// Calcula la colocación de `text` centrado en la distancia `mid` del camino.
function layoutAlong(ctx, pts, text, mid, widthCache) {
  let w = 0;
  const ws = [];
  for (const ch of text) {
    let cw = widthCache.get(ch);
    if (cw === undefined) { cw = ctx.measureText(ch).width; widthCache.set(ch, cw); }
    ws.push(cw); w += cw;
  }
  let S = pathSampler(pts);
  if (S.total < w + 8) return null;
  let start = clamp(mid - w / 2, 4, S.total - w - 4);
  const a = S.at(start), b = S.at(start + w);
  if (b[0] < a[0]) {
    pts = pts.slice().reverse();
    S = pathSampler(pts);
    start = S.total - start - w;
  }
  const glyphs = [];
  let d = start, prev = null, i = 0;
  for (const ch of text) {
    const cw = ws[i++];
    const p0 = S.at(d), p1 = S.at(d + cw);
    const ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
    if (prev !== null) {
      let da = ang - prev;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      if (Math.abs(da) > 0.7) return null; // quiebro demasiado brusco
    }
    prev = ang;
    glyphs.push([ch, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, ang]);
    d += cw;
  }
  return glyphs;
}

/* ================================================================== createHud */

export function createHud(town) {
  const D = prepare(town || {});
  const half = D.half;
  const dprNow = () => clamp(window.devicePixelRatio || 1, 1, 3);

  /* ---------------------------------------------------------------- DOM */
  const root = el('div', 'hud');
  root.setAttribute('aria-hidden', 'true');

  // Placa de calle
  const top = el('div', 'hud-top');
  const plaque = el('div', 'hud-plaque is-hidden');
  const plaqueType = el('div', 'hud-plaque-type');
  const plaqueName = el('div', 'hud-plaque-name');
  plaque.append(plaqueType, plaqueName);
  const nearEl = el('div', 'hud-near is-hidden');
  top.append(plaque, nearEl);

  // Minimapa
  const mmWrap = el('div', 'hud-minimap');
  const mm = el('canvas');
  mm.style.width = mm.style.height = MM_SIZE + 'px';
  mmWrap.append(mm);
  const mmCtx = mm.getContext('2d');

  // Panel derecho: velocímetro, modo, ayuda
  const right = el('div', 'hud-right');
  const speedo = el('div', 'hud-speedo is-hidden');
  const ARC_R = 46, ARC_LEN = 2 * Math.PI * ARC_R * 0.75;
  speedo.innerHTML =
    `<svg viewBox="0 0 120 120" width="120" height="120">` +
    `<circle class="hud-speedo-track" cx="60" cy="60" r="${ARC_R}" stroke-dasharray="${ARC_LEN.toFixed(1)} 999" transform="rotate(135 60 60)"/>` +
    `<circle class="hud-speedo-arc" cx="60" cy="60" r="${ARC_R}" stroke-dasharray="0 999" transform="rotate(135 60 60)"/>` +
    `</svg><div class="hud-speedo-num">0</div><div class="hud-speedo-unit">km/h</div>`;
  const speedoArc = speedo.querySelector('.hud-speedo-arc');
  const speedoNum = speedo.querySelector('.hud-speedo-num');

  const modeEl = el('div', 'hud-mode');
  const modeDot = el('span', 'hud-mode-dot');
  const modeTxt = el('span', 'hud-mode-txt', 'A pie');
  const modeSpd = el('span', 'hud-mode-spd', '');
  modeEl.append(modeDot, modeTxt, modeSpd);

  const help = el('div', 'hud-help');
  const helpRows = [
    [['W', 'A', 'S', 'D'], 'o flechas: mover'],
    [['Mayús'], 'correr'],
    [['F'], 'entrar / salir del coche'],
    [['Ratón'], 'cámara'],
    [['M'], 'mapa grande'],
  ];
  for (const [keys, txt] of helpRows) {
    const row = el('div', 'hud-help-row');
    const ks = el('span', 'hud-keys');
    for (const k of keys) ks.append(el('kbd', null, k));
    row.append(ks, el('span', 'hud-help-txt', txt));
    help.append(row);
  }
  right.append(speedo, modeEl, help);

  // Créditos y FPS
  const sources = (town && town.meta && town.meta.sources) || [];
  const credits = el('div', 'hud-credits');
  if (sources.length) {
    credits.append(el('span', 'hud-credits-h', 'Datos'));
    for (const s of sources) credits.append(el('span', null, s));
  }
  const fpsEl = el('div', 'hud-fps is-hidden');

  root.append(top, mmWrap, right, credits, fpsEl);

  // Mapa grande
  const big = el('div', 'hud-map');
  big.setAttribute('role', 'dialog');
  big.setAttribute('aria-label', 'Mapa');
  const bigBase = el('canvas', 'hud-map-base');
  const bigOver = el('canvas', 'hud-map-over');
  const bigHead = el('div', 'hud-map-head');
  const bigTitle = el('div', 'hud-plaque hud-map-title');
  bigTitle.append(el('div', 'hud-plaque-type', 'Mapa'), el('div', 'hud-plaque-name', ((town && town.meta && town.meta.name) || 'Mapa').split(/\s+[—–-]\s+/)[0]));
  bigHead.append(bigTitle);
  const bigHint = el('div', 'hud-map-hint');
  bigHint.innerHTML = '<kbd>M</kbd> / <kbd>Esc</kbd> cerrar &nbsp;·&nbsp; rueda: zoom &nbsp;·&nbsp; arrastrar: mover';
  const bigCredits = el('div', 'hud-map-credits', sources.join(' · '));
  big.append(bigBase, bigOver, bigHead, bigHint, bigCredits);

  document.body.append(root, big);

  /* ------------------------------------------- mapa pre-renderizado (offscreen) */
  let dpr = dprNow();
  // Resolución del mapa completo: suficiente para el minimapa al dpr actual, máx. 4 px/m.
  const ppm = Math.min(clamp(Math.ceil(MM_SCALE_FOOT * dpr * 1.5), 2, 4), 6000 / (2 * half));   // tope de memoria en mapas grandes
  const off = document.createElement('canvas');
  off.width = off.height = Math.round(2 * half * ppm);
  {
    const c = off.getContext('2d');
    c.setTransform(ppm, 0, 0, ppm, half * ppm, half * ppm);
    drawBase(c, D, ppm);
  }

  function sizeMinimap() {
    mm.width = mm.height = Math.round(MM_SIZE * dpr);
  }
  sizeMinimap();

  /* --------------------------------------------------------------- estado */
  const st = { x: 0, z: 0, heading: 0, speed: 0, mode: 'pie' };
  let mmScale = MM_SCALE_FOOT;
  let lastT = 0;
  let curStreet = -1; // índice en D.names
  let shownStreet = null;
  let shownNear = null;
  let shownMode = null;
  let shownKmh = -1;
  let shownFps = -1;
  let lastQuery = -1e9;
  let lastQx = 1e9, lastQz = 1e9;
  let fpsAcc = 0, fpsN = 0, fpsT = 0;

  /* ------------------------------------------------------ calle y cercanía */
  function nearestStreet(x, z) {
    const gx = Math.floor(x / GRID), gz = Math.floor(z / GRID);
    const n = Math.ceil(STREET_MAX_M / GRID);
    let best = Infinity, bi = -1, cur = Infinity;
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const cell = D.grid.get(gx + i + ',' + (gz + j));
      if (!cell) continue;
      for (const s of cell) {
        const d = distToSeg(x, z, s[0], s[1], s[2], s[3]);
        if (d < best) { best = d; bi = s[4]; }
        if (s[4] === curStreet && d < cur) cur = d;
      }
    }
    if (best > STREET_MAX_M) return -1;
    // Histéresis: no cambiar de calle salvo que la otra esté claramente más cerca.
    if (curStreet >= 0 && cur <= best + 3) return curStreet;
    return bi;
  }

  function nearestPlace(x, z) {
    let best = null, bd = NEAR_M;
    for (const a of D.namedAreas) {
      if (Math.abs(a.c[0] - x) > 700 || Math.abs(a.c[1] - z) > 700) continue;
      const d = distToPoly(x, z, a.p);
      if (d < bd) { bd = d; best = { n: a.n, d, inside: d === 0 }; }
    }
    if (best && best.inside) return best;
    for (const p of D.pois) {
      if (p.k === 'bus_stop') continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bd && !(best && best.n === p.n)) { bd = d; best = { n: p.n, d, inside: false }; }
    }
    return best;
  }

  function refreshLabels(now) {
    const moved = Math.hypot(st.x - lastQx, st.z - lastQz);
    if (now - lastQuery < 120 && moved < 4) return;
    lastQuery = now; lastQx = st.x; lastQz = st.z;

    curStreet = nearestStreet(st.x, st.z);
    const name = curStreet >= 0 ? D.names[curStreet] : null;
    if (name !== shownStreet) {
      shownStreet = name;
      if (name) {
        const s = splitStreet(name);
        plaqueType.textContent = s.type;
        plaqueType.style.display = s.type ? '' : 'none';
        plaqueName.textContent = s.name;
        plaqueName.classList.toggle('is-long', s.name.length > 24);
      }
      plaque.classList.toggle('is-hidden', !name);
    }

    const pl = nearestPlace(st.x, st.z);
    const txt = pl ? (pl.inside ? pl.n : 'Junto a ' + pl.n) : null;
    if (txt !== shownNear) {
      shownNear = txt;
      if (txt) nearEl.textContent = txt;
      nearEl.classList.toggle('is-hidden', !txt);
    }
  }

  /* --------------------------------------------------------------- minimapa */
  function drawMinimap() {
    const c = mmCtx;
    const C = MM_SIZE / 2;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, MM_SIZE, MM_SIZE);

    // Sombra + fondo
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.45)';
    c.shadowBlur = 10;
    c.shadowOffsetY = 2;
    c.beginPath();
    c.arc(C, C, MM_R + 3, 0, Math.PI * 2);
    c.fillStyle = '#12161d';
    c.fill();
    c.restore();

    // Mapa rotado
    c.save();
    c.beginPath();
    c.arc(C, C, MM_R, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = COL.outside;
    c.fillRect(0, 0, MM_SIZE, MM_SIZE);
    c.translate(C, C);
    c.rotate(-st.heading);
    c.scale(mmScale, mmScale); // ahora 1 unidad = 1 m, origen en el jugador
    const r = MM_R / mmScale + 2;
    const x0 = Math.max(-half, st.x - r), x1 = Math.min(half, st.x + r);
    const z0 = Math.max(-half, st.z - r), z1 = Math.min(half, st.z + r);
    if (x1 > x0 && z1 > z0) {
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(off, (x0 + half) * ppm, (z0 + half) * ppm, (x1 - x0) * ppm, (z1 - z0) * ppm, x0 - st.x, z0 - st.z, x1 - x0, z1 - z0);
    }
    c.restore();

    // POIs (siempre derechos)
    const cs = Math.cos(-st.heading), sn = Math.sin(-st.heading);
    c.save();
    c.beginPath();
    c.arc(C, C, MM_R, 0, Math.PI * 2);
    c.clip();
    for (const p of D.pois) {
      if (!p.st) continue;
      const dx = (p.x - st.x) * mmScale, dz = (p.z - st.z) * mmScale;
      let sx = dx * cs - dz * sn, sy = dx * sn + dz * cs;
      const d = Math.hypot(sx, sy);
      const edge = MM_R - 9;
      if (d > edge) {
        if (p.st.rank !== 1) continue;
        sx *= edge / d; sy *= edge / d; // hito lejano: anclado al borde
        drawPoi(c, p.st, C + sx, C + sy, 5.5, 0.8);
      } else {
        drawPoi(c, p.st, C + sx, C + sy, p.st.rank === 1 ? 8 : 6.5, 1);
      }
    }
    c.restore();

    // Flecha del jugador (arriba = hacia donde mira)
    c.save();
    c.translate(C, C);
    c.shadowColor = 'rgba(0,0,0,0.35)';
    c.shadowBlur = 3;
    drawArrow(c, 8);
    c.restore();

    // Aro
    c.beginPath();
    c.arc(C, C, MM_R, 0, Math.PI * 2);
    c.lineWidth = 3;
    c.strokeStyle = '#f6f1e2';
    c.stroke();
    c.beginPath();
    c.arc(C, C, MM_R + 2.25, 0, Math.PI * 2);
    c.lineWidth = 1.5;
    c.strokeStyle = COL.cobalt;
    c.stroke();

    // Marca de norte sobre el aro
    const nx = C - Math.sin(st.heading) * MM_R, ny = C - Math.cos(st.heading) * MM_R;
    c.beginPath();
    c.arc(nx, ny, 9.5, 0, Math.PI * 2);
    c.fillStyle = COL.cobalt;
    c.fill();
    c.lineWidth = 1.5;
    c.strokeStyle = '#f6f1e2';
    c.stroke();
    c.fillStyle = '#fff';
    c.font = `700 11px ${SYS_FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('N', nx, ny + 0.5);
  }

  /* ------------------------------------------------------------ mapa grande */
  let mapOpen = false;
  const view = { cx: 0, cz: 0, s: 1, w: 0, h: 0, fit: 1 };
  let baseDirty = false;
  let rafBase = 0;

  function fitScale() {
    return Math.min(view.w - 32, view.h - 104) / (2 * half);
  }

  function sizeBig() {
    dpr = dprNow();
    view.w = window.innerWidth;
    view.h = window.innerHeight;
    for (const cv of [bigBase, bigOver]) {
      cv.width = Math.round(view.w * dpr);
      cv.height = Math.round(view.h * dpr);
      cv.style.width = view.w + 'px';
      cv.style.height = view.h + 'px';
    }
    view.fit = Math.max(0.2, fitScale());
    view.s = clamp(view.s, view.fit, 6);
    clampView();
  }

  function clampView() {
    // No dejar que el pueblo salga del todo de la pantalla.
    const mx = Math.max(0, half - (view.w / 2 - 60) / view.s);
    const mz = Math.max(0, half - (view.h / 2 - 60) / view.s);
    view.cx = clamp(view.cx, -mx, mx);
    view.cz = clamp(view.cz, -mz, mz);
  }

  const w2s = (x, z) => [(x - view.cx) * view.s + view.w / 2, (z - view.cz) * view.s + view.h / 2 + 14];
  const s2w = (sx, sy) => [(sx - view.w / 2) / view.s + view.cx, (sy - view.h / 2 - 14) / view.s + view.cz];

  function requestBase() {
    baseDirty = true;
    if (!rafBase) rafBase = requestAnimationFrame(() => { rafBase = 0; if (mapOpen && baseDirty) { drawBig(); drawBigOverlay(); } });
  }

  function haloText(c, text, x, y) {
    c.strokeText(text, x, y);
    c.fillText(text, x, y);
  }

  function drawBig() {
    baseDirty = false;
    const c = bigBase.getContext('2d');
    const s = view.s;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = COL.outside;
    c.fillRect(0, 0, view.w, view.h);

    const o = w2s(0, 0);
    c.save();
    c.translate(o[0], o[1]);
    c.scale(s, s);
    drawBase(c, D, s * dpr);
    c.restore();

    // Marco del área jugable
    const a = w2s(-half, -half), b = w2s(half, half);
    c.lineWidth = 2;
    c.strokeStyle = '#f6f1e2';
    c.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    c.lineWidth = 1;
    c.strokeStyle = COL.cobalt;
    c.strokeRect(a[0] - 3, a[1] - 3, b[0] - a[0] + 6, b[1] - a[1] + 6);

    // Zona de rotulación = intersección del pueblo con la pantalla
    const vx0 = Math.max(a[0], 0) + 4, vy0 = Math.max(a[1], 0) + 4;
    const vx1 = Math.min(b[0], view.w) - 4, vy1 = Math.min(b[1], view.h) - 4;
    c.save();
    c.beginPath();
    c.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    c.clip();

    const occ = new Occupancy(16);
    c.lineJoin = 'round';
    c.textBaseline = 'middle';

    // POIs con nombre
    const poiFs = clamp(10.5 + (s - 1) * 0.9, 10.5, 13.5);
    const drawn = [];
    for (let i = D.pois.length - 1; i >= 0; i--) { // hitos primero
      const p = D.pois[i];
      if (!p.st) continue;
      if (Math.abs(p.x) > half || Math.abs(p.z) > half) continue;
      const q = w2s(p.x, p.z);
      if (q[0] < vx0 - 20 || q[0] > vx1 + 20 || q[1] < vy0 - 20 || q[1] > vy1 + 20) continue;
      const rank = p.st.rank;
      const r = rank === 1 ? 9 : rank === 2 ? 7.5 : 6;
      const minS = rank === 1 ? 0 : rank === 2 ? 0 : view.fit * 1.35;
      drawn.push([p, q, r]);
      occ.add(q[0], q[1], r + 1);
      p._label = s >= minS;
    }
    for (const [p, q, r] of drawn) drawPoi(c, p.st, q[0], q[1], r, 1);
    for (const [p, q, r] of drawn) {
      if (!p._label) continue;
      const bold = p.st.rank === 1;
      c.font = `${bold ? 700 : 600} ${poiFs.toFixed(1)}px ${SYS_FONT}`;
      const w = c.measureText(p.n).width;
      const hgt = poiFs + 4;
      // Probar a la derecha, izquierda, debajo y encima
      const opts = [
        [q[0] + r + 4, q[1] - hgt / 2],
        [q[0] - r - 4 - w, q[1] - hgt / 2],
        [q[0] - w / 2, q[1] + r + 2],
        [q[0] - w / 2, q[1] - r - 2 - hgt],
      ];
      for (const [bx, by] of opts) {
        if (bx < vx0 || bx + w > vx1 || by < vy0 || by + hgt > vy1) continue;
        if (occ.hitBox(bx, by, w, hgt)) continue;
        occ.addBox(bx, by, w, hgt);
        c.textAlign = 'left';
        c.lineWidth = 3.5;
        c.strokeStyle = 'rgba(255,255,255,0.92)';
        c.fillStyle = p.st.color;
        haloText(c, p.n, bx, by + hgt / 2);
        break;
      }
    }

    // Plazas y parques
    const areaFs = clamp(10 + (s - 1) * 0.9, 10, 13);
    c.font = `italic 600 ${areaFs.toFixed(1)}px ${SYS_FONT}`;
    const seenArea = new Set();
    for (const ar of D.namedAreas) {
      if (seenArea.has(ar.n)) continue;
      if (Math.abs(ar.c[0]) > half || Math.abs(ar.c[1]) > half) continue;
      const q = w2s(ar.c[0], ar.c[1]);
      const w = c.measureText(ar.n).width, hgt = areaFs + 4;
      const bx = q[0] - w / 2, by = q[1] - hgt / 2;
      if (bx < vx0 || bx + w > vx1 || by < vy0 || by + hgt > vy1) continue;
      if (occ.hitBox(bx, by, w, hgt)) continue;
      occ.addBox(bx, by, w, hgt);
      seenArea.add(ar.n);
      c.textAlign = 'left';
      c.lineWidth = 3.5;
      c.strokeStyle = 'rgba(255,255,255,0.9)';
      c.fillStyle = ar.k === 'plaza' ? '#7a5a1e' : '#2f6b2a';
      haloText(c, ar.n, bx, q[1]);
    }

    // Nombres de calles a lo largo de las vías
    const fs = clamp(9.5 + (s - 1) * 1.1, 9.5, 14);
    c.font = `600 ${fs.toFixed(1)}px ${SYS_FONT}`;
    c.textAlign = 'center';
    c.lineWidth = 3;
    c.strokeStyle = 'rgba(255,255,255,0.9)';
    c.fillStyle = '#3a3a3a';
    const widths = new Map();
    const gr = fs * 0.52;
    const placedNames = new Map(); // nombre -> centros ya colocados
    for (const ch of D.chains) {
      const sp = ch.p.map((p) => w2s(p[0], p[1]));
      for (const run of clipLine(sp, vx0, vy0, vx1, vy1)) {
        const total = pathSampler(run).total;
        const textW = c.measureText(ch.text).width;
        if (total < textW + 8) continue;
        const n = Math.max(1, Math.floor(total / (textW + 420)));
        for (let i = 0; i < n; i++) {
          const mid = (total * (i + 0.5)) / n;
          // probar el centro y desplazamientos laterales
          const span = Math.min(total / n / 2 - textW / 2, 160);
          const tries = span > 20 ? [0, -span * 0.5, span * 0.5, -span, span] : [0];
          for (const off of tries) {
            const g = layoutAlong(c, run, ch.text, mid + off, widths);
            if (!g) continue;
            const mx = g[g.length >> 1][1], my = g[g.length >> 1][2];
            const prev = placedNames.get(ch.n);
            if (prev && prev.some((q) => Math.hypot(q[0] - mx, q[1] - my) < 260)) continue;
            let hit = false;
            for (const q of g) if (occ.hit(q[1], q[2], gr)) { hit = true; break; }
            if (hit) continue;
            for (const q of g) occ.add(q[1], q[2], gr);
            if (prev) prev.push([mx, my]); else placedNames.set(ch.n, [[mx, my]]);
            for (let pass = 0; pass < 2; pass++) for (const q of g) {
              if (q[0] === ' ') continue;
              c.save();
              c.translate(q[1], q[2]);
              c.rotate(q[3]);
              if (pass === 0) c.strokeText(q[0], 0, 0.5); else c.fillText(q[0], 0, 0.5);
              c.restore();
            }
            break;
          }
        }
      }
    }
    c.restore();

    // Escala gráfica
    const targetPx = 120;
    const steps = [10, 20, 25, 50, 100, 200, 250, 500];
    let m = steps[0];
    for (const v of steps) if (v * s <= targetPx) m = v;
    const bw = m * s, bx = 20, by = view.h - 26;
    c.fillStyle = 'rgba(18,22,29,0.72)';
    c.beginPath();
    c.roundRect ? c.roundRect(bx - 10, by - 24, bw + 20, 36, 6) : c.rect(bx - 10, by - 24, bw + 20, 36);
    c.fill();
    c.strokeStyle = '#fff';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(bx, by - 5); c.lineTo(bx, by); c.lineTo(bx + bw, by); c.lineTo(bx + bw, by - 5);
    c.stroke();
    c.fillStyle = '#fff';
    c.font = `600 11px ${SYS_FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.fillText(m + ' m', bx + bw / 2, by - 8);

    // Rosa de norte
    const rx = view.w - 44, ry = 50;
    c.beginPath();
    c.arc(rx, ry, 22, 0, Math.PI * 2);
    c.fillStyle = 'rgba(18,22,29,0.72)';
    c.fill();
    c.beginPath();
    c.moveTo(rx, ry - 17); c.lineTo(rx + 5.5, ry - 3); c.lineTo(rx - 5.5, ry - 3);
    c.closePath();
    c.fillStyle = '#e9e4d6';
    c.fill();
    c.fillStyle = '#fff';
    c.font = `700 12px ${SYS_FONT}`;
    c.textBaseline = 'middle';
    c.fillText('N', rx, ry + 8);
  }

  function drawBigOverlay() {
    const c = bigOver.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, view.w, view.h);
    const q = w2s(st.x, st.z);
    c.save();
    c.translate(q[0], q[1]);
    c.beginPath();
    c.arc(0, 0, 17, 0, Math.PI * 2);
    c.fillStyle = 'rgba(29,63,148,0.18)';
    c.fill();
    c.lineWidth = 1.5;
    c.strokeStyle = 'rgba(29,63,148,0.55)';
    c.stroke();
    c.rotate(st.heading);
    c.shadowColor = 'rgba(0,0,0,0.35)';
    c.shadowBlur = 3;
    drawArrow(c, 10);
    c.restore();
  }

  function toggleMap(open) {
    const want = open == null ? !mapOpen : !!open;
    if (want === mapOpen) return;
    mapOpen = want;
    big.classList.toggle('is-open', mapOpen);
    root.classList.toggle('is-map-open', mapOpen);
    if (mapOpen) {
      if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
      sizeBig();
      view.s = view.fit;
      view.cx = 0; view.cz = 0;
      clampView();
      drawBig();
      drawBigOverlay();
    }
  }

  // Interacción del mapa grande
  let drag = null;
  function onWheel(e) {
    e.preventDefault();
    const before = s2w(e.clientX, e.clientY);
    const f = Math.exp(-clamp(e.deltaY, -240, 240) * 0.0022);
    view.s = clamp(view.s * f, view.fit, 6);
    const after = s2w(e.clientX, e.clientY);
    view.cx += before[0] - after[0];
    view.cz += before[1] - after[1];
    clampView();
    requestBase();
  }
  function onDown(e) {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY };
    big.classList.add('is-drag');
    try { big.setPointerCapture(e.pointerId); } catch (_) { /* puntero sintético */ }
  }
  function onMove(e) {
    if (!drag) return;
    view.cx -= (e.clientX - drag.x) / view.s;
    view.cz -= (e.clientY - drag.y) / view.s;
    drag.x = e.clientX; drag.y = e.clientY;
    clampView();
    requestBase();
  }
  function onUp() {
    drag = null;
    big.classList.remove('is-drag');
  }
  big.addEventListener('wheel', onWheel, { passive: false });
  big.addEventListener('pointerdown', onDown);
  big.addEventListener('pointermove', onMove);
  big.addEventListener('pointerup', onUp);
  big.addEventListener('pointercancel', onUp);
  big.addEventListener('contextmenu', (e) => e.preventDefault());

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.code === 'KeyM' || e.key === 'm' || e.key === 'M') {
      if (!e.repeat) toggleMap();
    } else if (e.key === 'Escape' && mapOpen) {
      toggleMap(false);
    }
  }
  function onResize() {
    const d = dprNow();
    if (d !== dpr) { dpr = d; sizeMinimap(); drawMinimap(); }
    if (mapOpen) { sizeBig(); drawBig(); drawBigOverlay(); }
  }
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);

  /* ----------------------------------------------------------------- update */
  function update(state) {
    if (state) {
      if (Number.isFinite(state.x)) st.x = state.x;
      if (Number.isFinite(state.z)) st.z = state.z;
      if (Number.isFinite(state.heading)) st.heading = state.heading;
      if (Number.isFinite(state.speed)) st.speed = state.speed;
      if (state.mode) st.mode = state.mode === 'coche' ? 'coche' : 'pie';
    }
    const now = performance.now();
    const dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0;
    lastT = now;
    const car = st.mode === 'coche';
    const kmhF = Math.abs(st.speed) * 3.6;

    // Zoom del minimapa: se aleja con la velocidad en coche.
    const target = car ? MM_SCALE_FOOT + (MM_SCALE_CAR - MM_SCALE_FOOT) * clamp(kmhF / 50, 0.25, 1) : MM_SCALE_FOOT;
    mmScale += (target - mmScale) * (dt ? 1 - Math.exp(-dt * 3) : 1);

    const d = dprNow();
    if (d !== dpr) { dpr = d; sizeMinimap(); }

    refreshLabels(now);
    if (mapOpen) drawBigOverlay(); else drawMinimap();

    if (st.mode !== shownMode) {
      shownMode = st.mode;
      modeTxt.textContent = car ? 'En coche' : 'A pie';
      modeEl.classList.toggle('is-car', car);
      speedo.classList.toggle('is-hidden', !car);
      root.classList.toggle('is-car', car);
      shownKmh = -1;
    }
    const kmh = Math.round(kmhF);
    if (kmh !== shownKmh) {
      shownKmh = kmh;
      if (car) {
        speedoNum.textContent = String(kmh);
        speedoArc.setAttribute('stroke-dasharray', `${(ARC_LEN * clamp(kmh / 120, 0, 1)).toFixed(1)} 999`);
        modeSpd.textContent = '';
      } else {
        modeSpd.textContent = kmh > 0 ? kmh + ' km/h' : '';
      }
    }

    if (state && Number.isFinite(state.fps)) {
      fpsAcc += state.fps; fpsN++;
      if (now - fpsT > 500) {
        const f = Math.round(fpsAcc / fpsN);
        fpsAcc = 0; fpsN = 0; fpsT = now;
        if (f !== shownFps) {
          if (shownFps < 0) fpsEl.classList.remove('is-hidden');
          shownFps = f;
          fpsEl.textContent = f + ' fps';
        }
      }
    }
  }

  function dispose() {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    if (rafBase) cancelAnimationFrame(rafBase);
    root.remove();
    big.remove();
  }

  update(null);

  return {
    update,
    toggleMap,
    dispose,
    element: root,
    get mapOpen() { return mapOpen; },
  };
}
