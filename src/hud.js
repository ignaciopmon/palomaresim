// HUD de Palomaresim: minimapa, placa de calle, velocímetro, ayuda, mapa grande y pantalla de inicio.
// API: createHud(town) -> {
//   update(state), toggleMap(open?), mapOpen, element, dispose(),
//   setMarkers(lista)   — marcadores para minimapa y mapa grande: [{ x, z, tipo, color, etiqueta, grupo? }]
//                         tipo: 'objetivo' (destino actual) | 'gps' (encargo marcado) | cualquier otro (encargo disponible)
//   toggleHelp(show?)   — muestra / oculta la ayuda de controles (F1; se recuerda en localStorage)
//   stats()             — { minimapMs, bigMs, tiles } para medir el coste
// }
// Coordenadas locales en metros: x = Este, z = Sur (norte = -z).
// heading en radianes: 0 = mirando al norte (-z), positivo hacia el este.
//
// El mapa se pinta por teselas perezosas (pirámide de niveles a 0,25…16 px de dispositivo por metro,
// teselas de 256 px cacheadas con un LRU). El minimapa y el mapa grande comparten la caché; mientras
// una tesela no está lista se dibuja la del nivel más grueso disponible, así nunca hay huecos.
import './hud.css';
import { ubicacionLocal } from './comercios.js';
import { clubPadel } from './padel.js';

/* ------------------------------------------------------------------ estilo */

const COL = {
  outside: '#2b3038', // fuera del término municipal: fondo neutro
  muniEdge: '#fbf6e6',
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
  club_padel: '#c4d6bb',
  padel: '#8faacc',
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
  primary: { w: 10, z: 6, major: true },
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
  clinic: { rank: 1, color: '#c23b33', glyph: 'plus', label: 'Centro de salud' },
  doctors: { rank: 1, color: '#c23b33', glyph: 'plus', label: 'Centro de salud' },
  hospital: { rank: 1, color: '#c23b33', glyph: 'plus', label: 'Hospital' },
  pharmacy: { rank: 2, color: '#1f8a4c', glyph: 'plus', label: 'Farmacia' },
  police: { rank: 2, color: '#22427a', glyph: 'PL', label: 'Policía Local' },
  fuel: { rank: 2, color: '#4a4f57', glyph: 'fuel', label: 'Gasolinera' },
  bus: { rank: 2, color: '#2f6fb0', glyph: 'bus', label: 'Parada de autobús' },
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
  sports_centre: { rank: 3, color: '#4f8a3a', label: 'Polideportivo' },
  shop: { rank: 3, color: '#a0522d', label: 'Comercio' },
};
// tiendas y servicios de OSM que se pintan como «comercio» (con su nombre real)
for (const k of ['supermarket', 'convenience', 'bakery', 'butcher', 'greengrocer', 'hairdresser', 'bank', 'kiosk', 'hardware', 'clothes', 'stationery', 'fast_food', 'pub', 'car_repair', 'dentist', 'florist', 'optician', 'beauty']) POI_STYLE[k] = POI_STYLE.shop;
// comercios del censo (survey/*.json, campo shop): shopKind → estilo
const SHOP_KIND = { bar: 'bar', farmacia: 'pharmacy', banco: 'shop', tienda: 'shop', otro: 'shop' };

const SYS_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const MM_SIZE = 220; // lado del canvas del minimapa (px CSS)
const MM_R = 98; // radio del círculo
const MM_SCALE_FOOT = 1.3; // px CSS por metro a pie
const MM_SCALE_CAR = 0.8; // px CSS por metro a velocidad alta en coche
const NEAR_M = 40; // radio para "cerca de"
const STREET_MAX_M = 45; // distancia máxima a una vía para rotularla
const GRID = 25; // celda de la rejilla espacial de calles (m)
const BUCKET = 100; // celda de la rejilla espacial de geometría para las teselas (m)

// Teselas: pirámide de niveles en px de dispositivo por metro; cada tesela mide TILE_PX (+ borde).
const LEVELS = [0.25, 0.5, 1, 2, 4, 8, 16];
const TILE_PX = 256; // teselas pequeñas: cada una se pinta en ~1–2 ms, así caben en el presupuesto de un frame
const TILE_PAD = 2;
const TILE_MAX = 160; // LRU (sin contar el nivel 0, que se queda siempre): ~0,27 MB por tesela
const BIG_MAX_S = 8; // zoom máximo del mapa grande (px CSS por metro)

const HELP_ROWS = [
  [['W', 'A', 'S', 'D'], 'o flechas: mover'],
  [['Mayús'], 'correr'],
  [['Ratón'], 'cámara (clic: capturar)'],
  [['F'], 'coche: entrar/salir · bus: subir/bajar · coche ajeno: robar'],
  [['V'], 'vista del autobús (dentro / fuera)'],
  [['Espacio'], 'freno de mano (a pie: saltar)'],
  [['C'], 'mirar atrás'],
  [['H'], 'claxon'],
  [['P'], 'reparar el coche (parado)'],
  [['R'], 'desatascar (vuelve a la calle)'],
  [['M'], 'mapa grande'],
  [['F2'], 'modo admin: clic derecho en el mapa = ir ahí'],
  [['J'], 'diario de encargos'],
  [['T'], 'avanzar la hora (Mayús: atrás)'],
  [['G'], 'calidad gráfica'],
  [['Q', 'E'], 'radio del coche: emisora (0: apagar)'],
  [['N'], 'sonido sí / no'],
  [['Esc'], 'pausa y opciones'],
  [['F1'], 'mostrar / ocultar esta ayuda'],
];
const HELP_KEY = 'palomaresim.ayuda2'; // nueva clave: la ayuda empieza recogida para todos

/* ---------------------------------------------------------------- utilidades */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fmtDist = (d) => (d < 1000 ? `${Math.round(d / 5) * 5} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`);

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

function bbox(p) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const q of p) {
    if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0];
    if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1];
  }
  return [x0, z0, x1, z1];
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

  // El plano y la escena usan los mismos vasos, patios interiores y cruces.
  const sports = town.areas?.some(a=>a.padel) ? [clubPadel] : [];
  const areas = [...(town.areas || []), ...sports, ...(town.pools || []).map(p => ({...p,k:'swimming_pool'}))]
    .filter((a) => a.p && a.p.length >= 3)
    .map((a) => ({ k: a.padel?'padel':a.k, n: a.n || '', p: a.p, area: polyArea(a.p), c: polyCentroid(a.p), bb: bbox(a.p) }))
    .sort((a, b) => b.area - a.area);

  const roads = (town.roads || [])
    .filter((r) => r.p && r.p.length >= 2 && r.p.some(near))
    .map((r) => ({ k: r.k, n: r.n || '', p: r.p, st: ROAD_STYLE[r.k] || ROAD_DEFAULT, bb: bbox(r.p) }))
    .sort((a, b) => a.st.z - b.st.z);

  const buildings = [];
  for (const b of town.buildings || []) {
    if (b.surveyMissing) continue;
    for (const part of b.parts || []) {
      if (part.f > 0 && part.p?.length >= 3) buildings.push({ p:part.p, holes:part.h, bb:bbox(part.p) });
    }
  }

  // Rejilla espacial de geometría (índices ordenados como en las listas: así se respeta el orden de pintado).
  const buckets = new Map();
  const addBucket = (type, idx, bb, m) => {
    const i0 = Math.floor((bb[0] - m) / BUCKET), i1 = Math.floor((bb[2] + m) / BUCKET);
    const j0 = Math.floor((bb[1] - m) / BUCKET), j1 = Math.floor((bb[3] + m) / BUCKET);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const key = i + ',' + j;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { a: [], r: [], b: [] }));
      b[type].push(idx);
    }
  };
  areas.forEach((a, i) => addBucket('a', i, a.bb, 2));
  roads.forEach((r, i) => addBucket('r', i, r.bb, 8));
  buildings.forEach((b, i) => addBucket('b', i, b.bb, 1));

  const seen = new Set();
  const pois = [];
  for (const p of town.pois || []) {
    const st = POI_STYLE[p.k];
    if (!p.n || !p.p) continue;
    // el icono «Policía Local» es el de la Jefatura (sale del censo de fachadas); el cuartel de la Guardia Civil
    // de OSM (fuera del término) no es la Policía Local
    if (p.k === 'police' && !/polic[ií]a local/i.test(p.n)) continue;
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
      chains.push({ n, text: shortStreet(n), p, len, z, bb: bbox(p) });
    }
  }
  chains.sort((a, b) => b.z - a.z || b.len - a.len);

  // término municipal (town.muni, ver termino.js): el mapa solo pinta lo de dentro
  const muni = town.muni && Array.isArray(town.muni.p) && town.muni.p.length >= 3 ? town.muni.p : null;
  const mbb = muni ? bbox(muni) : [-half, -half, half, half];
  return { half, muni, mbb, areas, roads, buildings, buckets, crossings:town.crossings || [], pois, grid, names, chains, namedAreas: areas.filter((a) => a.n) };
}

// Selección de geometría que toca un rectángulo, en orden de pintado.
function makeGatherer(D) {
  const sa = new Uint32Array(D.areas.length), sr = new Uint32Array(D.roads.length), sb = new Uint32Array(D.buildings.length);
  let stamp = 0;
  return (x0, z0, x1, z1) => {
    stamp++;
    const A = [], R = [], B = [];
    const i0 = Math.floor(x0 / BUCKET), i1 = Math.floor(x1 / BUCKET), j0 = Math.floor(z0 / BUCKET), j1 = Math.floor(z1 / BUCKET);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const b = D.buckets.get(i + ',' + j);
      if (!b) continue;
      for (const k of b.a) if (sa[k] !== stamp) { sa[k] = stamp; A.push(k); }
      for (const k of b.r) if (sr[k] !== stamp) { sr[k] = stamp; R.push(k); }
      for (const k of b.b) if (sb[k] !== stamp) { sb[k] = stamp; B.push(k); }
    }
    A.sort((a, b) => a - b); R.sort((a, b) => a - b);
    const crossings = D.crossings.filter(({px,pz,half}) => px+half>=x0 && px-half<=x1 && pz+half>=z0 && pz-half<=z1);
    return { areas: A.map((k) => D.areas[k]), roads: R.map((k) => D.roads[k]), buildings: B.map((k) => D.buildings[k]), crossings };
  };
}

/* ------------------------------------------------------------ dibujo del mapa */

function tracePoly(ctx, p) {
  ctx.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
}

// Dibuja la base del mapa (selección `S` de áreas, vías y edificios). El contexto ya debe estar
// transformado a metros (1 unidad = 1 m); `s` = píxeles de dispositivo por metro, para trazos mínimos.
function drawBase(ctx, D, S, s) {
  const h = D.half;
  const px = (n) => n / s;
  ctx.save();
  ctx.beginPath();
  if (D.muni) { tracePoly(ctx, D.muni); ctx.closePath(); } else ctx.rect(-h, -h, 2 * h, 2 * h);
  ctx.clip();
  ctx.fillStyle = COL.ground;
  ctx.fillRect(-h, -h, 2 * h, 2 * h);

  for (const a of S.areas) {
    const c = AREA_STYLE[a.k];
    if (!c) continue;
    ctx.beginPath();
    tracePoly(ctx, a.p);
    ctx.closePath();
    ctx.fillStyle = c;
    ctx.fill();
    if (a.k === 'plaza' || a.k === 'fountain' || a.k === 'pitch' || a.k === 'padel') {
      ctx.lineWidth = px(1);
      ctx.strokeStyle = 'rgba(90,80,60,0.35)';
      ctx.stroke();
    }
  }

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Carcasas y relleno, de menor a mayor categoría.
  for (let pass = 0; pass < 2; pass++) {
    for (const r of S.roads) {
      const st = r.st;
      if (st.dash) {
        if (pass === 0) continue;
        if (s < 0.6) continue; // a escala de pueblo entero, los caminos solo ensucian
        ctx.setLineDash(st.dash === 'track' ? [px(7), px(5)] : [px(3), px(3.5)]);
        ctx.lineCap = 'butt';
        ctx.strokeStyle = st.dash === 'track' ? COL.track : COL.path;
        ctx.lineWidth = Math.max(st.w * 0.55, px(1.3));
      } else if (pass === 0) {
        ctx.strokeStyle = st.major ? COL.roadMajorCasing : COL.roadCasing;
        ctx.lineWidth = Math.max(st.w, px(st.major ? 2.6 : 2)) + px(s < 1 ? 1.4 : 2.2);
      } else {
        ctx.strokeStyle = st.major ? COL.roadMajor : COL.road;
        ctx.lineWidth = Math.max(st.w, px(st.major ? 2.6 : 2));
      }
      ctx.beginPath();
      tracePoly(ctx, r.p);
      ctx.stroke();
      if (st.dash) { ctx.setLineDash([]); ctx.lineCap = 'round'; }
    }
  }

  // Marcas a escala de calle, horneadas en la tesela de mapa.
  if (s >= 1.15 && S.crossings.length) {
    ctx.beginPath();
    for (const {px:x,pz:z,dx,dz,half} of S.crossings) {
      const count = Math.max(2,Math.round(half*1.65));
      for (let i=0; i<count; i++) {
        const d = (2*(i+.5)/count-1)*half;
        const cx = x-dz*d, cz = z+dx*d;
        ctx.moveTo(cx-1.45*dx,cz-1.45*dz);
        ctx.lineTo(cx+1.45*dx,cz+1.45*dz);
      }
    }
    ctx.lineCap = 'butt';
    ctx.lineWidth = Math.max(.56,px(.85));
    ctx.strokeStyle = '#9daab0';
    ctx.stroke();
  }
  ctx.fillStyle = COL.building;
  ctx.strokeStyle = COL.buildingEdge;
  ctx.lineWidth = Math.min(Math.max(0.3, px(0.8)), px(1.6));
  ctx.beginPath();
  for (const {p,holes} of S.buildings) {
    if (holes?.length) continue;
    tracePoly(ctx, p); ctx.closePath();
  }
  ctx.fill();
  if (s >= 0.9) ctx.stroke();
  for (const {p,holes} of S.buildings) if (holes?.length) {
    ctx.beginPath(); tracePoly(ctx,p); ctx.closePath();
    for (const ring of holes) { tracePoly(ctx,ring); ctx.closePath(); }
    ctx.fill('evenodd');
    if (s >= .9) ctx.stroke();
  }
  ctx.restore();

  // linde del término: filete crema + trazo cobalto discontinuo (como el marco de un azulejo)
  if (D.muni) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.beginPath();
    tracePoly(ctx, D.muni);
    ctx.closePath();
    ctx.strokeStyle = COL.muniEdge;
    ctx.lineWidth = px(3.2);
    ctx.stroke();
    ctx.setLineDash([px(7), px(4)]);
    ctx.strokeStyle = COL.cobalt;
    ctx.lineWidth = px(1.6);
    ctx.stroke();
    ctx.restore();
  }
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
  } else if (st.glyph === 'fuel') {
    // surtidor: cuerpo + manguera
    ctx.fillRect(x - r * 0.42, y - r * 0.55, r * 0.6, r * 1.1);
    ctx.fillStyle = st.color;
    ctx.fillRect(x - r * 0.3, y - r * 0.42, r * 0.36, r * 0.3);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, r * 0.13);
    ctx.beginPath();
    ctx.moveTo(x + r * 0.18, y - r * 0.3); ctx.lineTo(x + r * 0.45, y - r * 0.1); ctx.lineTo(x + r * 0.45, y + r * 0.35);
    ctx.stroke();
  } else if (st.glyph === 'bus') {
    // autobús de frente: caja con luna y ruedas
    const w = r * 0.62, h = r * 0.66;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x - w, y - h, 2 * w, 1.75 * h, r * 0.16) : ctx.rect(x - w, y - h, 2 * w, 1.75 * h);
    ctx.fill();
    ctx.fillStyle = st.color;
    ctx.fillRect(x - w * 0.72, y - h * 0.68, w * 1.44, h * 0.7);
    ctx.fillRect(x - w * 0.6, y + h * 0.75, w * 0.36, h * 0.25);
    ctx.fillRect(x + w * 0.24, y + h * 0.75, w * 0.36, h * 0.25);
  } else {
    ctx.font = `700 ${(r * (st.glyph.length > 1 ? 0.95 : 1.35)).toFixed(1)}px ${SYS_FONT}`;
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

// Marcador de encargo / objetivo centrado en (x, y), en píxeles CSS.
function drawMarker(ctx, m, x, y, r, t) {
  const col = m.color || '#ff5fa2';
  ctx.save();
  if (m.tipo === 'patrulla' || m.tipo === 'coche') {
    // coche visto desde arriba (patrulla: azul con destello; el tuyo: crema con borde cobalto)
    const w = r * 0.8, h = r * 1.3;
    ctx.translate(x, y);
    if (m.rot) ctx.rotate(m.rot);
    if (m.tipo === 'patrulla') {
      const k = (t * 2.2) % 1;
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.1 + k), 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.35 * (1 - k);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(-w, -h, 2 * w, 2 * h, w * 0.6) : ctx.rect(-w, -h, 2 * w, 2 * h);
    ctx.fillStyle = m.tipo === 'coche' ? '#fbf6e6' : col;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.28);
    ctx.strokeStyle = m.tipo === 'coche' ? '#1d3f94' : '#fff';
    ctx.stroke();
    ctx.fillStyle = m.tipo === 'coche' ? '#1d3f94' : 'rgba(255,255,255,0.85)';
    ctx.fillRect(-w * 0.6, -h * 0.55, w * 1.2, h * 0.38); // luna delantera
    ctx.restore();
    return;
  }
  if (m.tipo === 'objetivo') {
    const k = (t * 0.9) % 1;
    ctx.beginPath();
    ctx.arc(x, y, r * (1.2 + 1.3 * k), 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = col;
    ctx.globalAlpha = 1 - k;
    ctx.stroke();
    ctx.globalAlpha = 1;
    // rombo
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.25); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r * 1.25); ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.28);
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.3);
    ctx.strokeStyle = m.tipo === 'gps' ? '#ffd35a' : '#fff';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(16,20,26,0.75)';
    ctx.fill();
  }
  ctx.restore();
}

/* --------------------------------------------------------- caché de teselas */

function createTileCache(D) {
  const half = D.half;
  const gather = makeGatherer(D);
  const lru = new Map(); // key -> tile (orden = uso)
  const pinned = new Map(); // nivel 0: siempre en memoria
  let rendered = 0, renderMs = 0, detailMax = 0, detailN = 0, detailMs = 0;
  const maxByLevel = LEVELS.map(() => 0);

  const worldOf = (li) => TILE_PX / LEVELS[li];
  const countOf = (li) => Math.ceil((2 * half) / worldOf(li));
  // teselas que no tocan el término: solo fondo neutro (no se pintan ni se guardan)
  const MB = D.mbb;
  const useful = (li, tx, tz) => {
    const W = worldOf(li), x0 = -half + tx * W, z0 = -half + tz * W;
    return x0 + W > MB[0] - 10 && x0 < MB[2] + 10 && z0 + W > MB[1] - 10 && z0 < MB[3] + 10;
  };

  function render(li, tx, tz) {
    const t0 = performance.now();
    const p = LEVELS[li], W = worldOf(li);
    const x0 = -half + tx * W, z0 = -half + tz * W;
    const cv = document.createElement('canvas');
    cv.width = cv.height = TILE_PX + 2 * TILE_PAD;
    const c = cv.getContext('2d');
    c.fillStyle = COL.outside;
    c.fillRect(0, 0, cv.width, cv.height);
    c.setTransform(p, 0, 0, p, TILE_PAD - x0 * p, TILE_PAD - z0 * p);
    const m = TILE_PAD / p + 1;
    drawBase(c, D, gather(x0 - m, z0 - m, x0 + W + m, z0 + W + m), p / 1.3);
    const dt = performance.now() - t0;
    rendered++;
    renderMs += dt;
    if (dt > maxByLevel[li]) maxByLevel[li] = dt;
    if (li > 0) { detailN++; detailMs += dt; if (dt > detailMax) detailMax = dt; }
    return { cv, li, tx, tz, x0, z0, W };
  }

  // Devuelve la tesela; la pinta si hace falta y queda tiempo (deadline en ms de performance.now()).
  function get(li, tx, tz, deadline) {
    const key = li + ':' + tx + ':' + tz;
    if (li === 0) {
      let t = pinned.get(key);
      if (!t) pinned.set(key, (t = render(li, tx, tz)));
      return t;
    }
    let t = lru.get(key);
    if (t) { lru.delete(key); lru.set(key, t); return t; }
    if (deadline == null || performance.now() > deadline) return null;
    t = render(li, tx, tz);
    lru.set(key, t);
    while (lru.size > TILE_MAX) {
      const [k, old] = lru.entries().next().value;
      lru.delete(k);
      old.cv.width = old.cv.height = 0; // libera memoria ya
    }
    return t;
  }

  function blit(ctx, t, clipTo) {
    // 1 px de solape con las vecinas (su contenido es idéntico en el borde): sin costuras al rotar.
    const o = 1, p = LEVELS[t.li];
    if (clipTo) {
      const e = 1 / clipTo[3]; // 1 px de dispositivo de solape para que no se vea la junta
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipTo[0] - e, clipTo[1] - e, clipTo[2] + 2 * e, clipTo[2] + 2 * e);
      ctx.clip();
    }
    ctx.drawImage(t.cv, TILE_PAD - o, TILE_PAD - o, TILE_PX + 2 * o, TILE_PX + 2 * o, t.x0 - o / p, t.z0 - o / p, t.W + (2 * o) / p, t.W + (2 * o) / p);
    if (clipTo) ctx.restore();
  }

  // Pinta el rectángulo de mundo [x0,x1]×[z0,z1] con teselas del nivel li en un contexto ya
  // transformado a metros. Devuelve cuántas teselas faltaban (se dibujó un nivel más grueso).
  function draw(ctx, li, x0, z0, x1, z1, deadline) {
    const W = worldOf(li), n = countOf(li);
    const tx0 = clamp(Math.floor((x0 + half) / W), 0, n - 1), tx1 = clamp(Math.floor((x1 + half) / W), 0, n - 1);
    const tz0 = clamp(Math.floor((z0 + half) / W), 0, n - 1), tz1 = clamp(Math.floor((z1 + half) / W), 0, n - 1);
    if (x1 < -half || z1 < -half || x0 > half || z0 > half) return 0;
    // de dentro hacia fuera: las del centro primero si el tiempo se acaba
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const list = [];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      if (!useful(li, tx, tz)) continue;
      const mx = -half + (tx + 0.5) * W, mz = -half + (tz + 0.5) * W;
      list.push([tx, tz, (mx - cx) ** 2 + (mz - cz) ** 2]);
    }
    list.sort((a, b) => a[2] - b[2]);
    let missing = 0;
    ctx.imageSmoothingEnabled = true;
    // Filtrado bilineal. La ruta de alta calidad de Chromium puede borrar
    // teselas al girar y recortar el lienzo circular, incluso estando en caché.
    ctx.imageSmoothingQuality = 'low';
    for (const [tx, tz] of list) {
      const t = get(li, tx, tz, deadline);
      if (t) { blit(ctx, t); continue; }
      missing++;
      const ox = -half + tx * W, oz = -half + tz * W;
      for (let j = li - 1; j >= 0; j--) {
        const Wj = worldOf(j);
        const ptx = Math.floor((ox + W / 2 + half) / Wj), ptz = Math.floor((oz + W / 2 + half) / Wj);
        const pt = j === 0 ? get(0, ptx, ptz) : lru.get(j + ':' + ptx + ':' + ptz);
        if (pt) { blit(ctx, pt, [ox, oz, W, LEVELS[li]]); break; }
      }
    }
    return missing;
  }

  // Nivel cuyo detalle cubre `need` px de dispositivo por metro.
  function levelFor(need) {
    for (let i = 0; i < LEVELS.length; i++) if (LEVELS[i] >= need) return i;
    return LEVELS.length - 1;
  }

  // Pinta en segundo plano (una tesela por hueco libre) el nivel 0 y los niveles indicados
  // (el del mapa grande a pantalla completa): al abrirlo con M ya está todo.
  function warm(extra = []) {
    const list = [];
    for (const li of [0, ...extra]) {
      const n = countOf(li);
      for (let tx = 0; tx < n; tx++) for (let tz = 0; tz < n; tz++) if (useful(li, tx, tz)) list.push([li, tx, tz]);
    }
    // No forzar otra tesela de zoom si el hilo está ocupado dibujando.
    // El mapa base tiene prioridad y las vistas abiertas se pintan bajo demanda.
    const idle = window.requestIdleCallback
      ? f => window.requestIdleCallback(f, list[0]?.[0] === 0 ? {timeout: 800} : {})
      : f => setTimeout(f, 70);
    const step = deadline => {
      if (deadline && !deadline.didTimeout && deadline.timeRemaining() < 5) {
        requestAnimationFrame(() => idle(step));
        return;
      }
      const t = list.shift();
      if (!t) return;
      get(t[0], t[1], t[2], Infinity);
      if (list.length) idle(step);
    };
    idle(step);
  }

  return { draw, levelFor, warm, stats: () => ({ cached: lru.size + pinned.size, rendered, renderMs: +renderMs.toFixed(1), tileAvgMs: +(detailMs / (detailN || 1)).toFixed(2), tileMaxMs: +detailMax.toFixed(2), maxByLevel: maxByLevel.map((v) => +v.toFixed(1)) }) };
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
  const MB = D.mbb; // caja del término (o del área entera si no hay término)
  const mcx = (MB[0] + MB[2]) / 2, mcz = (MB[1] + MB[3]) / 2, mw = MB[2] - MB[0], mh = MB[3] - MB[1];
  const tiles = createTileCache(D);
  const dprNow = () => clamp(window.devicePixelRatio || 1, 1, 3);
  const sources = (town && town.meta && town.meta.sources) || [];
  const Q = new URLSearchParams(location.search);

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

  // estado del coche (discreto: solo aparece con daños) y salud del jugador (solo si no está al 100 %)
  const carEl = el('div', 'hud-car is-hidden');
  carEl.innerHTML = '<div class="hud-car-row"><span class="hud-car-lbl">Motor</span><span class="hud-car-bar"><b></b></span></div>'
    + '<div class="hud-car-row"><span class="hud-car-lbl">Chapa</span><span class="hud-car-bar"><b></b></span></div><div class="hud-car-txt"></div>';
  const [carMotor, carBody] = carEl.querySelectorAll('.hud-car-bar b'), carTxt = carEl.querySelector('.hud-car-txt');
  const lifeEl = el('div', 'hud-life is-hidden');
  lifeEl.innerHTML = '<span class="hud-life-ico">♥</span><span class="hud-car-bar"><b></b></span>';
  const lifeBar = lifeEl.querySelector('b');
  let shownDano = -1, shownLife = -1, shownKO = false;
  const koEl = el('div', 'hud-ko'); koEl.innerHTML = '<div>Pierdes el conocimiento…</div>'; document.body.appendChild(koEl);
  function updateStatus() {
    const ps = globalThis.__game?.player?.state; if (!ps) return;
    const car = st.mode === 'coche' ? ps.car : null, D = car?.dano;
    const sig = D ? D.ver * 1000 + (D.calado ? 1 : 0) + Math.round(D.motor * 50) : -2;
    if (sig !== shownDano) {
      shownDano = sig;
      const hurt = D && (D.golpes > 0 || D.motor < 1);
      carEl.classList.toggle('is-hidden', !hurt);
      if (hurt) {
        const body = Math.max(0, 1 - (D.crush.f + D.crush.r + D.crush.l + D.crush.d) / 1.2);
        carMotor.style.width = Math.round(D.motor * 100) + '%'; carBody.style.width = Math.round(body * 100) + '%';
        carMotor.className = D.motor < 0.3 ? 'is-bad' : D.motor < 0.65 ? 'is-warn' : '';
        carBody.className = body < 0.4 ? 'is-bad' : body < 0.75 ? 'is-warn' : '';
        const list = [];
        if (D.calado) list.push('motor parado'); else if (D.motor < 0.35) list.push('el motor falla'); else if (D.motor < 0.7) list.push('pierde agua');
        const fl = D.ruedas.filter(r => !r).length; if (fl) list.push(fl > 1 ? fl + ' pinchazos' : 'pinchazo');
        if (Math.abs(D.dir) > 0.015) list.push(D.dir > 0 ? 'tira a la dcha.' : 'tira a la izda.');
        if (D.faros[0] + D.faros[1] < 2) list.push(D.faros[0] + D.faros[1] ? 'un faro roto' : 'sin faros');
        if (D.parabrisas) list.push('parabrisas roto');
        carTxt.textContent = list.slice(0, 3).join(' · ') + (list.length ? ' — P: reparar' : '');
      }
    }
    const ko = (ps.ko || 0) > 0;
    if (ko !== shownKO) { shownKO = ko; koEl.classList.toggle('is-on', ko); }
    const life = Math.round(ps.salud ?? 100);
    if (life !== shownLife) {
      shownLife = life;
      lifeEl.classList.toggle('is-hidden', life >= 100);
      lifeBar.style.width = life + '%'; lifeBar.className = life < 30 ? 'is-bad' : life < 60 ? 'is-warn' : '';
    }
  }

  const modeEl = el('div', 'hud-mode');
  const modeDot = el('span', 'hud-mode-dot');
  const modeTxt = el('span', 'hud-mode-txt', 'A pie');
  const modeSpd = el('span', 'hud-mode-spd', '');
  modeEl.append(modeDot, modeTxt, modeSpd);

  const helpRowsEl = (cls) => {
    const box = el('div', cls);
    for (const [keys, txt] of HELP_ROWS) {
      const row = el('div', 'hud-help-row');
      const ks = el('span', 'hud-keys');
      for (const k of keys) ks.append(el('kbd', null, k));
      row.append(ks, el('span', 'hud-help-txt', txt));
      box.append(row);
    }
    return box;
  };
  const help = helpRowsEl('hud-help');
  const helpChip = el('div', 'hud-help-chip');
  helpChip.innerHTML = '<kbd>F1</kbd> controles';
  const credits = el('div', 'hud-credits', sources.length ? 'Datos: Catastro · IGN · OpenStreetMap' : '');
  right.append(speedo, modeEl, carEl, lifeEl, help, helpChip, credits);

  const fpsEl = el('div', 'hud-fps is-hidden');

  root.append(top, mmWrap, right, fpsEl);

  // Mapa grande
  const big = el('div', 'hud-map');
  big.setAttribute('role', 'dialog');
  big.setAttribute('aria-label', 'Mapa');
  const bigBase = el('canvas', 'hud-map-base');
  const bigLab = el('canvas', 'hud-map-lab');
  const bigOver = el('canvas', 'hud-map-over');
  const bigHead = el('div', 'hud-map-head');
  const bigTitle = el('div', 'hud-plaque hud-map-title');
  bigTitle.append(el('div', 'hud-plaque-type', 'Mapa'), el('div', 'hud-plaque-name', ((town && town.meta && town.meta.name) || 'Mapa').split(/\s+[—–-]\s+/)[0]));
  bigHead.append(bigTitle);
  const bigHint = el('div', 'hud-map-hint');
  bigHint.innerHTML = '<kbd>M</kbd> cerrar<span class="hud-map-hint-x"> · rueda o <kbd>+</kbd>/<kbd>−</kbd>: zoom · arrastrar: mover</span> · <kbd>C</kbd> centrar';
  const bigTools = el('div', 'hud-map-tools');
  const mkBtn = (txt, title, fn) => {
    const b = el('button', 'hud-map-btn', txt);
    b.type = 'button';
    b.title = title;
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    bigTools.append(b);
    return b;
  };
  const bigLegend = el('div', 'hud-map-legend');
  const bigCredits = el('div', 'hud-map-credits', sources.join(' · '));
  big.append(bigBase, bigLab, bigOver, bigHead, bigHint, bigTools, bigLegend, bigCredits);

  document.body.append(root, big);

  /* ----------------------------------------------------------- estado */
  let dpr = dprNow();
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
  let markers = [];
  let frames = 0;
  let freeCamOn = false;
  const perf = { mm: 0, big: 0 };

  // el minimapa se escala con --hud-k (CSS): el lienzo se pinta a esa resolución para que no se vea borroso
  let mmK = 1, mmD = 1;
  function sizeMinimap() {
    try { mmK = clamp(parseFloat(getComputedStyle(root).getPropertyValue('--hud-k')) || 1, 0.5, 2); } catch (_) { mmK = 1; }
    mmD = dpr * mmK;
    mm.width = mm.height = Math.round(MM_SIZE * mmD);
  }
  sizeMinimap();
  // nivel grueso (pueblo entero) en cuanto haya un hueco: es el respaldo de todas las teselas
  try {
    const fit0 = Math.max(0.05, Math.min((window.innerWidth - 40) / mw, (window.innerHeight - 124) / mh));
    const lf = tiles.levelFor(fit0 * dpr);
    tiles.warm(lf === 2 ? [1, 2] : [1]); // los niveles de «pueblo entero» y del primer zoom
  } catch (e) { console.warn('hud: teselas', e); }

  /* ------------------------------------- paradas de autobús y comercios reales */
  // Se cargan aparte (en un hueco, tras arrancar): paradas con sus líneas (data/bus.json) y los
  // comercios del censo de fachadas (data/survey/*.json, campo «shop») en el centro de su edificio.
  const DATA = Q.get('d') || 'data';
  const muniIn = (x, z) => !(town && town.muni && town.muni.inside) || town.muni.inside(x, z, 15);
  const titleCase = (n) => (n === n.toUpperCase() && /[A-ZÁÉÍÓÚÑ]{3}/.test(n)
    ? n.toLowerCase().replace(/(^|[\s(«"'-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Del|La|Las|Los|El|Y|E|En)\b/g, (w) => w.toLowerCase()).replace(/^./, (c) => c.toUpperCase())
    : n);
  function addPois(list) {
    if (!list.length) return;
    for (const p of list) D.pois.push(p);
    D.pois.sort((a, b) => ((b.st && b.st.rank) || 9) - ((a.st && a.st.rank) || 9));
    if (mapOpen) invalidate(true);
  }
  const getJson = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  function loadExtraPois() {
    getJson(`${DATA}/bus.json`).then((j) => {
      if (!j || !Array.isArray(j.lines)) return;
      const stops = [];
      for (const ln of j.lines) for (const dir of ln.dirs || []) for (const sp of dir.stops || []) {
        if (!sp.p || !muniIn(sp.p[0], sp.p[1])) continue;
        const ref = ln.ref || ln.id || '';
        // las dos aceras de una misma parada se juntan en un icono
        let o = stops.find((q) => Math.hypot(q.x - sp.p[0], q.z - sp.p[1]) < 45);
        if (!o) stops.push((o = { x: sp.p[0], z: sp.p[1], n: titleCase(String(sp.n || 'Parada').replace(/\s*\((I|V|FRENTE)\)\s*$/i, '').replace(/\s*\(FRENTE[^)]*\)/i, '')), refs: new Set(), color: ln.color || POI_STYLE.bus.color }));
        if (ref) o.refs.add(ref);
      }
      const out = stops.map((o) => ({ k: 'bus', n: o.n + (o.refs.size ? ' · ' + [...o.refs].join(', ') : ''), x: o.x, z: o.z, st: { ...POI_STYLE.bus, color: o.color } }));
      if (out.length) {
        // sustituyen a las paradas sueltas de OSM (sin línea)
        for (let i = D.pois.length - 1; i >= 0; i--) if (D.pois[i].k === 'bus_stop') D.pois.splice(i, 1);
        addPois(out);
      }
    });
    const cen = new Map();
    Promise.all(['resto', 'lomas', 'casco'].map((z) => getJson(`${DATA}/survey/${z}.json`))).then((L) => {
      const seen = new Map();
      for (const p of D.pois) seen.set(p.n.toLowerCase(), p);
      for (const b of (town && town.buildings) || []) {
        const p = b.parts && b.parts[0] && b.parts[0].p;
        if (b.id && p && p.length) cen.set(b.id, p);
      }
      const out = [];
      for (const j of L) {
        if (!j || !j.buildings) continue;
        for (const [id, ficha] of Object.entries(j.buildings)) {
          addLocal(id,ficha,1);
          if (ficha?.shop2) addLocal(id,ficha.shop2,2);
        }
        function addLocal(id,f,slot){
          const name = f && typeof f.shop === 'string' ? f.shop.trim() : '';
          if (name.length < 3 || /^(repost|otro|local|\?)/i.test(name) || /…$/.test(name)) return;
          const poly = cen.get(id);
          if (!poly) return;
          const c = ubicacionLocal(id,slot) || polyCentroid(poly);
          if (!muniIn(c[0], c[1])) return;
          const n = titleCase(name);
          const prev = seen.get(n.toLowerCase());
          if (prev && Math.hypot(prev.x - c[0], prev.z - c[1]) < 80) return;
          // la Jefatura de la Policía Local (censo de fachadas): icono de Policía Local (base de las patrullas)
          const kind = /polic[ií]a local/i.test(name) ? 'police' : SHOP_KIND[f.shopKind] || 'shop';
          const p2 = { k: kind, n, x: c[0], z: c[1], st: POI_STYLE[kind] || POI_STYLE.shop };
          seen.set(n.toLowerCase(), p2);
          out.push(p2);
        }
      }
      addPois(out);
    });
  }
  setTimeout(() => { try { loadExtraPois(); } catch (e) { console.warn('hud: paradas y comercios', e); } }, 2500);

  /* ------------------------------------------------------------- ayuda (F1) */
  // por defecto recogida (solo «F1 controles»); la lista completa está en el menú y en la pausa
  let helpOn = false;
  try {
    const v = localStorage.getItem(HELP_KEY);
    if (v === '1') helpOn = true;
  } catch (_) { /* sin localStorage */ }
  function toggleHelp(v) {
    helpOn = v == null ? !helpOn : !!v;
    root.classList.toggle('is-help-off', !helpOn);
    try { localStorage.setItem(HELP_KEY, helpOn ? '1' : '0'); } catch (_) { /* sin localStorage */ }
  }
  root.classList.toggle('is-help-off', !helpOn);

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
      if (x < a.bb[0] - bd || x > a.bb[2] + bd || z < a.bb[1] - bd || z > a.bb[3] + bd) continue;
      const d = distToPoly(x, z, a.p);
      if (d < bd) { bd = d; best = { n: a.n, d, inside: d === 0 }; }
    }
    if (best && best.inside) return best;
    for (const p of D.pois) {
      if (p.k === 'bus_stop' || p.k === 'bus') continue;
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
  let lastMini = null;
  function drawMinimap(force = false) {
    const t0 = performance.now();
    // En reposo basta con refrescar los destellos y el GPS a 12 Hz. En marcha,
    // al girar o mientras llegan teselas se actualiza en cada fotograma.
    if (!force && lastMini && t0-lastMini.t < 80 && lastMini.x === st.x && lastMini.z === st.z &&
      lastMini.heading === st.heading && Math.abs(lastMini.zoom-mmScale) < .001 && lastMini.d === mmD) return;
    const c = mmCtx;
    const C = MM_SIZE / 2;
    c.setTransform(mmD, 0, 0, mmD, 0, 0);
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

    // Mapa rotado, por teselas (nivel fijo para el dpr: nítido a pie, algo sobremuestreado en coche)
    c.save();
    c.beginPath();
    c.arc(C, C, MM_R, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = COL.outside;
    c.fillRect(0, 0, MM_SIZE, MM_SIZE);
    c.translate(C, C);
    c.rotate(-st.heading);
    c.scale(mmScale, mmScale);
    c.translate(-st.x, -st.z); // ahora 1 unidad = 1 m en coordenadas del mundo
    const r = MM_R / mmScale + 2;
    const li = tiles.levelFor(MM_SCALE_FOOT * mmD * 1.15);
    // presupuesto: hasta 2,5 ms por frame para pintar teselas nuevas (normalmente 0)
    const missing = tiles.draw(c, li, st.x - r, st.z - r, st.x + r, st.z + r, t0 + 2.5);
    lastMini = missing ? null : { t:t0, x:st.x, z:st.z, heading:st.heading, zoom:mmScale, d:mmD };
    // precarga del anillo de alrededor si sobra tiempo y no falta nada en pantalla
    if (!missing) tiles.draw(prefetchCtx, li, st.x - r - 90, st.z - r - 90, st.x + r + 90, st.z + r + 90, t0 + 1.5);
    c.restore();

    // POIs y marcadores (siempre derechos)
    const cs = Math.cos(-st.heading), sn = Math.sin(-st.heading);
    const toMM = (x, z) => {
      const dx = (x - st.x) * mmScale, dz = (z - st.z) * mmScale;
      return [dx * cs - dz * sn, dx * sn + dz * cs];
    };
    c.save();
    c.beginPath();
    c.arc(C, C, MM_R, 0, Math.PI * 2);
    c.clip();
    const edge = MM_R - 9;
    for (const p of D.pois) {
      if (!p.st) continue;
      if (Math.abs(p.x - st.x) > 400 || Math.abs(p.z - st.z) > 400) { if (p.st.rank !== 1) continue; }
      let [sx, sy] = toMM(p.x, p.z);
      const d = Math.hypot(sx, sy);
      if (d > edge) {
        if (p.st.rank !== 1) continue;
        sx *= edge / d; sy *= edge / d; // hito lejano: anclado al borde
        drawPoi(c, p.st, C + sx, C + sy, 5.5, 0.8);
      } else {
        drawPoi(c, p.st, C + sx, C + sy, p.st.rank === 1 ? 8 : 6.5, 1);
      }
    }
    const tt = performance.now() / 1000;
    const goalM = goalMarker();
    if (goalM) {
      // ruta sugerida: línea recta discreta hasta el destino (no hay API de rutas)
      const [gx, gy] = toMM(goalM.x, goalM.z);
      c.save();
      c.setLineDash([5, 5]);
      c.lineDashOffset = -tt * 12;
      c.lineCap = 'round';
      c.lineWidth = 4.5;
      c.strokeStyle = 'rgba(255,255,255,0.75)';
      c.beginPath(); c.moveTo(C, C); c.lineTo(C + gx, C + gy); c.stroke();
      c.lineWidth = 2.5;
      c.strokeStyle = goalM.color || '#ffd35a';
      c.stroke();
      c.restore();
    }
    const mine = ownCar();
    for (const m of mine ? markers.concat(mine) : markers) {
      let [sx, sy] = toMM(m.x, m.z);
      const d = Math.hypot(sx, sy);
      const goal = m.tipo === 'objetivo' || m.tipo === 'gps';
      if (d > edge - 2) {
        if (!goal) continue;
        const k = (edge - 2) / d;
        sx *= k; sy *= k;
        // flechita hacia fuera
        c.save();
        c.translate(C + sx, C + sy);
        c.rotate(Math.atan2(sy, sx));
        c.beginPath();
        c.moveTo(11, 0); c.lineTo(4, -5); c.lineTo(4, 5); c.closePath();
        c.fillStyle = m.color || '#ffd35a';
        c.fill();
        c.restore();
      }
      drawMarker(c, m, C + sx, C + sy, goal ? 6 : 4.5, tt);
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
    const dt = performance.now() - t0;
    perf.mm = perf.mm ? perf.mm * 0.9 + dt * 0.1 : dt;
  }
  // contexto "nulo" para la precarga: solo pinta teselas en la caché, no dibuja nada
  const prefetchCtx = {
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, drawImage() {},
    set imageSmoothingEnabled(v) {}, set imageSmoothingQuality(v) {},
  };

  /* ------------------------------------------------------------ mapa grande */
  let mapOpen = false;
  const view = { cx: 0, cz: 0, s: 1, w: 0, h: 0, fit: 1 };
  const labView = { cx: 0, cz: 0, s: 1 };
  let baseDirty = false, labDirty = false, labT = 0, rafBig = 0, hover = null;
  const TOP_PAD = 64, BOT_PAD = 44;

  function fitScale() {
    return Math.min((view.w - 40) / mw, (view.h - TOP_PAD - BOT_PAD - 16) / mh);
  }

  function sizeBig() {
    dpr = dprNow();
    view.w = window.innerWidth;
    view.h = window.innerHeight;
    for (const cv of [bigBase, bigLab, bigOver]) {
      cv.width = Math.round(view.w * dpr);
      cv.height = Math.round(view.h * dpr);
      cv.style.width = view.w + 'px';
      cv.style.height = view.h + 'px';
    }
    view.fit = Math.max(0.05, fitScale());
    view.s = clamp(view.s, view.fit, BIG_MAX_S);
    clampView();
  }

  function clampView() {
    // No dejar que el término salga del todo de la pantalla.
    const mx = Math.max(0, mw / 2 - (view.w / 2 - 60) / view.s);
    const mz = Math.max(0, mh / 2 - (view.h / 2 - 60) / view.s);
    view.cx = clamp(view.cx, mcx - mx, mcx + mx);
    view.cz = clamp(view.cz, mcz - mz, mcz + mz);
  }

  const OY = (TOP_PAD - BOT_PAD) / 2; // el centro útil está algo más abajo que el de la pantalla
  const w2s = (x, z) => [(x - view.cx) * view.s + view.w / 2, (z - view.cz) * view.s + view.h / 2 + OY];
  const s2w = (sx, sy) => [(sx - view.w / 2) / view.s + view.cx, (sy - view.h / 2 - OY) / view.s + view.cz];

  function invalidate(labelsToo) {
    baseDirty = true;
    if (labelsToo) { labDirty = true; labT = performance.now() + 140; }
    if (!rafBig) rafBig = requestAnimationFrame(bigFrame);
  }

  function bigFrame() {
    rafBig = 0;
    if (!mapOpen) return;
    const now = performance.now();
    if (baseDirty) drawBigBase(now);
    if (labDirty) {
      if (now >= labT) drawLabels();
      else placeLabelLayer();
    }
    drawBigOverlay();
    if (baseDirty || labDirty) rafBig = requestAnimationFrame(bigFrame);
  }

  function haloText(c, text, x, y) {
    c.strokeText(text, x, y);
    c.fillText(text, x, y);
  }

  function drawBigBase(now) {
    const t0 = performance.now();
    const c = bigBase.getContext('2d');
    const s = view.s;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = COL.outside;
    c.fillRect(0, 0, view.w, view.h);
    const o = w2s(0, 0);
    c.save();
    c.translate(o[0], o[1]);
    c.scale(s, s);
    const a0 = s2w(0, 0), a1 = s2w(view.w, view.h);
    const li = tiles.levelFor(s * dpr);
    const missing = tiles.draw(c, li, a0[0], a0[1], a1[0], a1[1], now + 9);
    c.restore();
    baseDirty = missing > 0;
    if (!D.muni) {
      // Marco del área jugable (sin término municipal: el cuadrado de datos)
      const a = w2s(-half, -half), b = w2s(half, half);
      c.lineWidth = 2;
      c.strokeStyle = '#f6f1e2';
      c.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    }
    const dt = performance.now() - t0;
    perf.big = perf.big ? perf.big * 0.8 + dt * 0.2 : dt;
  }

  // Mientras se arrastra o se hace zoom, la capa de rótulos se mueve con CSS (gratis) y se
  // recompone al parar.
  function placeLabelLayer() {
    const k = view.s / labView.s;
    const ox = view.w / 2, oy = view.h / 2 + OY;
    const tx = (labView.cx - view.cx) * view.s + ox - ox * k;
    const ty = (labView.cz - view.cz) * view.s + oy - oy * k;
    bigLab.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${k.toFixed(4)})`;
  }

  function drawLabels() {
    labDirty = false;
    labView.cx = view.cx; labView.cz = view.cz; labView.s = view.s;
    bigLab.style.transform = '';
    const c = bigLab.getContext('2d');
    const s = view.s;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, view.w, view.h);
    const a = w2s(MB[0], MB[1]), b = w2s(MB[2], MB[3]);
    // Zona de rotulación = intersección del pueblo con la pantalla (sin la cabecera)
    const vx0 = Math.max(a[0], 0) + 4, vy0 = Math.max(a[1], 0) + 4;
    const vx1 = Math.min(b[0], view.w) - 4, vy1 = Math.min(b[1], view.h) - 4;
    c.save();
    c.beginPath();
    c.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    c.clip();

    const occ = new Occupancy(16);
    c.lineJoin = 'round';
    c.textBaseline = 'middle';

    // POIs con nombre (umbral de zoom por categoría)
    const poiFs = clamp(10.5 + (s - 1) * 0.9, 10.5, 13.5);
    const drawn = [];
    for (let i = D.pois.length - 1; i >= 0; i--) { // hitos primero
      const p = D.pois[i];
      if (!p.st) continue;
      if (Math.abs(p.x) > half || Math.abs(p.z) > half) continue;
      const rank = p.st.rank;
      if ((rank === 2 && s < 0.45) || (rank === 3 && s < 0.9)) continue;
      const q = w2s(p.x, p.z);
      if (q[0] < vx0 - 20 || q[0] > vx1 + 20 || q[1] < vy0 - 20 || q[1] > vy1 + 20) continue;
      const r = rank === 1 ? 9 : rank === 2 ? 7.5 : 6;
      if (rank > 1 && occ.hit(q[0], q[1], r)) continue;
      drawn.push([p, q, r, rank === 1 || (rank === 2 && s >= 0.9) || (rank === 3 && s >= 2)]);
      occ.add(q[0], q[1], r + 1);
    }
    for (const [p, q, r] of drawn) drawPoi(c, p.st, q[0], q[1], r, 1);
    for (const [p, q, r, lab] of drawn) {
      if (!lab) continue;
      const bold = p.st.rank === 1;
      c.font = `${bold ? 700 : 600} ${poiFs.toFixed(1)}px ${SYS_FONT}`;
      const w = c.measureText(p.n).width;
      const hgt = poiFs + 4;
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

    // Plazas y parques (si caben en pantalla)
    const areaFs = clamp(10 + (s - 1) * 0.9, 10, 13);
    c.font = `italic 600 ${areaFs.toFixed(1)}px ${SYS_FONT}`;
    const seenArea = new Set();
    for (const ar of D.namedAreas) {
      if (seenArea.has(ar.n)) continue;
      if (Math.abs(ar.c[0]) > half || Math.abs(ar.c[1]) > half) continue;
      const w = c.measureText(ar.n).width, hgt = areaFs + 4;
      const span = Math.max(ar.bb[2] - ar.bb[0], ar.bb[3] - ar.bb[1]) * s;
      if (span < w * 0.5 && s < 1.6) continue;
      const q = w2s(ar.c[0], ar.c[1]);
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

    // Nombres de calles a lo largo de las vías: las principales siempre; las demás según el zoom
    const fs = clamp(10 + (s - 1) * 1.1, 10, 14);
    c.font = `600 ${fs.toFixed(1)}px ${SYS_FONT}`;
    c.textAlign = 'center';
    c.lineWidth = 3;
    c.strokeStyle = 'rgba(255,255,255,0.9)';
    c.fillStyle = '#3a3a3a';
    const widths = new Map();
    const gr = fs * 0.52;
    const placedNames = new Map(); // nombre -> centros ya colocados
    const w0 = s2w(0, 0), w1 = s2w(view.w, view.h);
    for (const ch of D.chains) {
      const minS = ch.z >= 4 ? 0 : ch.z === 3 ? 0.5 : ch.z === 2 ? 1.4 : 2.6;
      if (s < minS) continue;
      if (ch.bb[2] < w0[0] || ch.bb[0] > w1[0] || ch.bb[3] < w0[1] || ch.bb[1] > w1[1]) continue;
      const textW = c.measureText(ch.text).width;
      if (ch.len * s < textW + 8) continue;
      const sp = ch.p.map((p) => w2s(p[0], p[1]));
      for (const run of clipLine(sp, vx0, vy0, vx1, vy1)) {
        const total = pathSampler(run).total;
        if (total < textW + 8) continue;
        const n = Math.max(1, Math.floor(total / (textW + 420)));
        for (let i = 0; i < n; i++) {
          const mid = (total * (i + 0.5)) / n;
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
  }

  function drawBigOverlay() {
    const c = bigOver.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, view.w, view.h);
    const tt = performance.now() / 1000;
    const s = view.s;

    const goalM = goalMarker();
    if (goalM) {
      const a = w2s(st.x, st.z), b = w2s(goalM.x, goalM.z);
      c.save();
      c.setLineDash([7, 6]);
      c.lineCap = 'round';
      c.lineWidth = 5;
      c.strokeStyle = 'rgba(255,255,255,0.7)';
      c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
      c.lineWidth = 2.5;
      c.strokeStyle = goalM.color || '#ffd35a';
      c.stroke();
      c.restore();
    }
    // Marcadores: encargos, luego GPS, luego objetivo
    const order = { objetivo: 3, gps: 2 };
    const list = markers.slice().sort((a, b) => (order[a.tipo] || 1) - (order[b.tipo] || 1));
    const labels = [];
    for (const m of list) {
      let q = w2s(m.x, m.z);
      const goal = m.tipo === 'objetivo' || m.tipo === 'gps';
      // zona libre de la interfaz del mapa (título, herramientas, leyenda, escala, créditos)
      const ex0 = 34, ex1 = view.w - 84, ey0 = TOP_PAD + 14, ey1 = view.h - 96;
      const out = q[0] < ex0 || q[0] > ex1 || q[1] < ey0 || q[1] > ey1;
      if (out && !goal) continue;
      if (out) {
        // pegado al borde con flecha
        const cx = (ex0 + ex1) / 2, cy = (ey0 + ey1) / 2;
        const vx = q[0] - cx, vy = q[1] - cy;
        const k = Math.min((ex1 - ex0) / 2 / Math.abs(vx || 1e-6), (ey1 - ey0) / 2 / Math.abs(vy || 1e-6));
        q = [cx + vx * k, cy + vy * k];
        c.save();
        c.translate(q[0], q[1]);
        c.rotate(Math.atan2(vy, vx));
        c.beginPath();
        c.moveTo(20, 0); c.lineTo(10, -7); c.lineTo(10, 7); c.closePath();
        c.fillStyle = m.color || '#ffd35a';
        c.fill();
        c.restore();
      }
      const r = goal ? 8 : clamp(4 + s * 2, 5, 7.5);
      drawMarker(c, m, q[0], q[1], r, tt);
      const show = m.etiqueta && (goal || hover === m || s >= 2.4);
      if (show) labels.push([m, q, r, goal || hover === m, goal ? m.etiqueta + ' · ' + fmtDist(Math.hypot(m.x - st.x, m.z - st.z)) : m.etiqueta]);
    }
    // Coche propio y ruta al destino
    const mine = ownCar(true);
    if (mine) drawMarker(c, mine, ...w2s(mine.x, mine.z), clamp(4 + s * 1.5, 5.5, 8), tt);
    // Jugador
    const p = w2s(st.x, st.z);
    c.save();
    c.translate(p[0], p[1]);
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

    // Rótulos de marcadores (cajita crema, como la etiqueta de destino del juego)
    c.font = `600 12px ${SYS_FONT}`;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    const boxes = [[p[0] - 18, p[1] - 18, 36, 36]]; // no tapar al jugador
    for (const [, q, r, strong, text] of labels.reverse()) {
      const w = c.measureText(text).width + 14, h = 20;
      let bx = clamp(q[0] - w / 2, 6, view.w - w - 6), by = q[1] - r - 8 - h;
      if (by < TOP_PAD) by = q[1] + r + 8;
      if (!strong && boxes.some((o) => bx < o[0] + o[2] && bx + w > o[0] && by < o[1] + o[3] && by + h > o[1])) continue;
      boxes.push([bx, by, w, h]);
      c.fillStyle = strong ? '#fbf6e6' : 'rgba(251,246,230,0.88)';
      c.strokeStyle = COL.cobalt;
      c.lineWidth = strong ? 2 : 1;
      c.beginPath();
      c.roundRect ? c.roundRect(bx, by, w, h, 3) : c.rect(bx, by, w, h);
      c.fill();
      c.stroke();
      c.fillStyle = COL.cobalt;
      c.fillText(text, bx + 7, by + h / 2 + 0.5);
    }

    // Escala gráfica (abajo a la izquierda)
    const targetPx = 120;
    const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
    let mStep = steps[0];
    for (const v of steps) if (v * s <= targetPx) mStep = v;
    const bw = mStep * s, bx = 22, by = view.h - 16;
    c.fillStyle = 'rgba(18,22,29,0.72)';
    c.beginPath();
    c.roundRect ? c.roundRect(bx - 10, by - 24, bw + 20, 32, 6) : c.rect(bx - 10, by - 24, bw + 20, 32);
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
    c.fillText(mStep >= 1000 ? mStep / 1000 + ' km' : mStep + ' m', bx + bw / 2, by - 8);

    // Rosa de norte (arriba a la derecha)
    const rx = view.w - 40, ry = 38;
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

  function zoomAt(f, sx, sy) {
    const before = s2w(sx, sy);
    view.s = clamp(view.s * f, view.fit, BIG_MAX_S);
    const after = s2w(sx, sy);
    view.cx += before[0] - after[0];
    view.cz += before[1] - after[1];
    clampView();
    invalidate(true);
  }
  function centerOnPlayer() {
    view.s = Math.max(view.s, 1.2);
    view.cx = st.x; view.cz = st.z;
    clampView();
    invalidate(true);
  }
  mkBtn('+', 'Acercar (+)', () => zoomAt(1.6, view.w / 2, view.h / 2 + OY));
  mkBtn('−', 'Alejar (−)', () => zoomAt(1 / 1.6, view.w / 2, view.h / 2 + OY));
  mkBtn('◎', 'Centrar en mí (C)', centerOnPlayer);
  mkBtn('⤢', 'Ver todo el término', () => { view.s = view.fit; view.cx = mcx; view.cz = mcz; clampView(); invalidate(true); });

  // iconos del mapa para la leyenda (pintados una vez con las mismas funciones que el mapa)
  let legendIcons = null, legendHtml = '';
  function legendIcon(fn) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 36;
    const c = cv.getContext('2d');
    c.scale(2, 2);
    fn(c);
    return cv.toDataURL();
  }
  function renderLegend() {
    if (!legendIcons) {
      legendIcons = [];
      for (const k of ['townhall', 'place_of_worship', 'clinic', 'school', 'pharmacy', 'bus', 'fuel', 'police', 'shop']) {
        const st0 = POI_STYLE[k];
        legendIcons.push([st0.rank >= 3 ? 'Comercio' : st0.label, legendIcon((c) => drawPoi(c, st0, 9, 9, st0.rank >= 3 ? 9 : 7.5, 1))]);
      }
      legendIcons.push(['Tu coche', legendIcon((c) => drawMarker(c, { tipo: 'coche' }, 9, 9, 6, 0))]);
    }
    const groups = new Map();
    for (const m of markers) {
      const key = m.tipo === 'objetivo' ? 'Objetivo' : m.tipo === 'gps' ? 'GPS' : m.grupo || 'Encargo';
      if (!groups.has(key)) groups.set(key, { color: m.color, tipo: m.tipo });
    }
    let html = '<span class="hud-lg"><i class="hud-lg-me"></i>Tú</span>';
    for (const [k, g] of groups) html += `<span class="hud-lg"><i class="${g.tipo === 'objetivo' ? 'hud-lg-goal' : g.tipo === 'patrulla' ? 'hud-lg-car' : ''}" style="--c:${g.color}"></i>${k}</span>`;
    html += '<span class="hud-lg-sep"></span>';
    for (const [k, url] of legendIcons) html += `<span class="hud-lg"><img alt="" src="${url}">${k}</span>`;
    html += '<span class="hud-lg"><i class="hud-lg-muni"></i>Término municipal</span>';
    if (html !== legendHtml) { legendHtml = html; bigLegend.innerHTML = html; }
  }

  function toggleMap(open) {
    const want = open == null ? !mapOpen : !!open;
    if (want === mapOpen) return;
    mapOpen = want;
    big.classList.toggle('is-open', mapOpen);
    root.classList.toggle('is-map-open', mapOpen);
    hover = null;
    if (mapOpen) {
      if (document.pointerLockElement && document.exitPointerLock) { ignoreUnlock = performance.now(); document.exitPointerLock(); }
      sizeBig();
      view.s = view.fit;
      view.cx = mcx; view.cz = mcz;
      clampView();
      renderLegend();
      drawBigBase(performance.now() + 40); // primera vez: algo más de margen para teselas
      drawLabels();
      drawBigOverlay();
      if (baseDirty && !rafBig) rafBig = requestAnimationFrame(bigFrame);
    } else if (rafBig) { cancelAnimationFrame(rafBig); rafBig = 0; }
  }

  // Interacción del mapa grande
  let drag = null;
  function onWheel(e) {
    e.preventDefault();
    e.stopPropagation(); // que la rueda no aleje también la cámara del juego
    const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
    zoomAt(Math.exp(-clamp(dy, -240, 240) * 0.0022), e.clientX, e.clientY);
  }
  function onDown(e) {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY };
    big.classList.add('is-drag');
    try { big.setPointerCapture(e.pointerId); } catch (_) { /* puntero sintético */ }
  }
  function onMove(e) {
    if (!drag) {
      // marcador bajo el ratón: muestra su nombre
      let best = null, bd = 14;
      for (const m of markers) {
        const q = w2s(m.x, m.z);
        const d = Math.hypot(q[0] - e.clientX, q[1] - e.clientY);
        if (d < bd) { bd = d; best = m; }
      }
      if (best !== hover) { hover = best; drawBigOverlay(); }
      return;
    }
    view.cx -= (e.clientX - drag.x) / view.s;
    view.cz -= (e.clientY - drag.y) / view.s;
    drag.x = e.clientX; drag.y = e.clientY;
    clampView();
    invalidate(true);
  }
  function onUp() {
    drag = null;
    big.classList.remove('is-drag');
  }
  function onDbl(e) { zoomAt(2, e.clientX, e.clientY); }
  big.addEventListener('wheel', onWheel, { passive: false });
  big.addEventListener('pointerdown', onDown);
  big.addEventListener('pointermove', onMove);
  big.addEventListener('pointerup', onUp);
  big.addEventListener('pointercancel', onUp);
  big.addEventListener('dblclick', onDbl);
  // Modo admin: F2 lo activa o desactiva (también ?admin=1); con él, clic derecho en el mapa grande lleva al
  // jugador (a pie o con su coche) a la calle más cercana a ese punto y muestra sus coordenadas.
  const ADMIN_KEY = 'palomaresim.admin';
  let admin = new URLSearchParams(location.search).get('admin') === '1' || (() => { try { return localStorage.getItem(ADMIN_KEY) === '1'; } catch (_) { return false; } })();
  const HINT0 = bigHint.innerHTML;
  const adminHint = (extra) => { bigHint.innerHTML = HINT0 + (admin ? ' · <b>ADMIN</b>: clic derecho = ir ahí' + (extra ? ' · ' + extra : '') : ''); };
  adminHint();
  addEventListener('keydown', (e) => {
    if (e.code !== 'F2' || e.repeat) return;
    e.preventDefault(); admin = !admin;
    try { localStorage.setItem(ADMIN_KEY, admin ? '1' : '0'); } catch (_) { /* sin almacenamiento */ }
    adminHint();
  });
  big.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!admin) return;
    const [x, z] = s2w(e.clientX, e.clientY);
    dispatchEvent(new CustomEvent('palomaresim:ir', { detail: { x, z } }));
    adminHint(`x ${x.toFixed(0)}, z ${z.toFixed(0)}`);
  });

  /* ------------------------------------------------------ opciones (menú y pausa) */
  // Calidad: la lleva el sistema render (tecla G, guarda 'palomaresim.calidad'); antes de que arranque,
  // se deja elegida en localStorage. Volumen: 'palomaresim.volumen' (0..1) + evento para ambiente y radio.
  const VOL_KEY = 'palomaresim.volumen';
  const QUALS = [['alta', 'Alta'], ['media', 'Media'], ['baja', 'Baja']];
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* sin localStorage */ } };
  const gctx = () => globalThis.__game && globalThis.__game.ctx;
  const curQuality = () => (gctx() && gctx().render && gctx().render.level) || lsGet('palomaresim.calidad') || 'alta';
  function setQuality(q) {
    const r = gctx() && gctx().render;
    if (r) {
      for (let i = 0; i < 3 && r.level !== q; i++) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', key: 'g' }));
    } else lsSet('palomaresim.calidad', q);
  }
  const curVolume = () => { const v = parseFloat(lsGet(VOL_KEY)); return Number.isFinite(v) ? clamp(v, 0, 1) : 1; };
  const audioApi = () => gctx() && gctx().ambience && gctx().ambience.audio;
  const optionSets = [];
  function optionsEl() {
    const box = el('div', 'hud-opts');
    // calidad
    const qRow = el('div', 'hud-opt');
    qRow.append(el('span', 'hud-opt-lbl', 'Calidad gráfica'));
    const seg = el('div', 'hud-seg');
    const qBtns = QUALS.map(([k, t]) => {
      const b = el('button', null, t);
      b.type = 'button';
      b.addEventListener('click', (e) => { e.stopPropagation(); setQuality(k); refresh(); });
      seg.append(b);
      return [k, b];
    });
    qRow.append(seg);
    // volumen
    const vRow = el('label', 'hud-opt');
    vRow.append(el('span', 'hud-opt-lbl', 'Volumen'));
    const vol = el('input', 'hud-range');
    vol.type = 'range'; vol.min = '0'; vol.max = '100'; vol.step = '5';
    const volTxt = el('span', 'hud-opt-val');
    vol.addEventListener('input', () => {
      const v = +vol.value / 100;
      lsSet(VOL_KEY, String(v));
      window.dispatchEvent(new CustomEvent('palomaresim:volumen', { detail: { volume: v } }));
      volTxt.textContent = vol.value + ' %';
    });
    vol.addEventListener('keydown', (e) => e.stopPropagation());
    vRow.append(vol, volTxt);
    // silencio (N)
    const mRow = el('div', 'hud-opt');
    mRow.append(el('span', 'hud-opt-lbl', 'Sonido'));
    const mute = el('button', 'hud-toggle');
    mute.type = 'button';
    mute.addEventListener('click', (e) => { e.stopPropagation(); const a = audioApi(); if (a) a.toggleMute(); refresh(); });
    mRow.append(mute, el('span', 'hud-opt-hint', 'tecla N'));
    // sensibilidad del ratón (player.js la lee de 'palomaresim.sensibilidad' en cada movimiento): 0,3×–3×
    const sRow = el('label', 'hud-opt');
    sRow.append(el('span', 'hud-opt-lbl', 'Sensibilidad del ratón'));
    const sens = el('input', 'hud-range');
    sens.type = 'range'; sens.min = '30'; sens.max = '300'; sens.step = '10';
    const sensTxt = el('span', 'hud-opt-val');
    const curSens = () => { const v = parseFloat(lsGet('palomaresim.sensibilidad')); return Number.isFinite(v) ? clamp(v, 0.3, 3) : 1; };
    sens.addEventListener('input', () => {
      lsSet('palomaresim.sensibilidad', String(+sens.value / 100));
      window.dispatchEvent(new CustomEvent('palomaresim:sensibilidad', { detail: { value: +sens.value / 100 } }));
      sensTxt.textContent = (+sens.value / 100).toFixed(1) + '×';
    });
    sens.addEventListener('keydown', (e) => e.stopPropagation());
    sRow.append(sens, sensTxt);
    box.append(qRow, vRow, mRow, sRow);
    function refresh() {
      sens.value = String(Math.round(curSens() * 100)); sensTxt.textContent = curSens().toFixed(1) + '×';
      const q = curQuality();
      for (const [k, b] of qBtns) b.classList.toggle('is-on', k === q);
      vol.value = String(Math.round(curVolume() * 100));
      volTxt.textContent = vol.value + ' %';
      const a = audioApi();
      mute.textContent = a ? (a.muted ? 'Desactivado' : 'Activado') : 'Activado';
      mute.classList.toggle('is-on', !(a && a.muted));
      mute.disabled = !a;
    }
    refresh();
    optionSets.push(refresh);
    return box;
  }

  /* ------------------------------------------------------------------- pausa */
  // Esc (o perder la captura del ratón) abre la pausa. Para la simulación con window.__game.setPaused(v)
  // si main.js lo ofrece; si no, detiene el bucle de render (renderer.setAnimationLoop(null)) y al seguir
  // lo vuelve a montar con __game.step(dt), que es el mismo fotograma que usa main.js.
  let paused = false, pauseT = 0, ignoreUnlock = 0, wasLocked = false;
  const pauseEl = el('div', 'hud-pause');
  pauseEl.setAttribute('role', 'dialog');
  pauseEl.setAttribute('aria-label', 'Pausa');
  {
    const card = el('div', 'hud-start-card hud-pause-card');
    const head = el('div', 'hud-pause-head');
    const pl = el('div', 'hud-plaque');
    pl.append(el('div', 'hud-plaque-type', 'Juego'), el('div', 'hud-plaque-name', 'En pausa'));
    head.append(pl);
    const resume = el('button', 'hud-start-play', 'Seguir jugando');
    resume.type = 'button';
    resume.addEventListener('click', (e) => { e.stopPropagation(); setPaused(false); });
    const cols = el('div', 'hud-pause-cols');
    const c1 = el('div');
    c1.append(el('div', 'hud-start-h', 'Opciones'), optionsEl());
    const c2 = el('div');
    c2.append(el('div', 'hud-start-h', 'Controles'), helpRowsEl('hud-start-help hud-pause-help'));
    cols.append(c1, c2);
    const cred = el('div', 'hud-start-credits', sources.length ? 'Datos: ' + sources.join(' · ') : '');
    card.append(head, resume, cols, cred);
    pauseEl.append(card);
    pauseEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    pauseEl.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    document.body.append(pauseEl);
  }
  function requestLock() {
    const cv = document.getElementById('c');
    try {
      const r = cv && cv.requestPointerLock && cv.requestPointerLock();
      if (r && r.catch) r.catch(() => { /* el navegador pide esperar tras Esc: basta un clic */ });
    } catch (_) { /* nada */ }
  }
  let ownLoop = false;
  function setPaused(v) {
    v = !!v;
    if (v === paused) return;
    if (v && ((start && start.open) || mapOpen)) return;
    paused = v;
    pauseT = performance.now();
    pauseEl.classList.toggle('is-open', v);
    root.classList.toggle('is-paused', v);
    const G = globalThis.__game;
    if (G) {
      G.paused = v;
      if (typeof G.setPaused === 'function') G.setPaused(v);
      else if (G.renderer && typeof G.step === 'function') {
        if (v) G.renderer.setAnimationLoop(null);
        else {
          let last = performance.now();
          ownLoop = true;
          G.renderer.setAnimationLoop(() => {
            const now = performance.now();
            const dt = Math.min((now - last) / 1000, 0.05);
            last = now;
            G.step(dt);
          });
        }
      }
    }
    try { window.dispatchEvent(new CustomEvent('palomaresim:pausa', { detail: { paused: v } })); } catch (_) { /* nada */ }
    if (v) {
      for (const f of optionSets) f();
      if (document.pointerLockElement && document.exitPointerLock) { ignoreUnlock = performance.now(); document.exitPointerLock(); }
    } else requestLock();
  }
  function onLockChange() {
    const locked = !!document.pointerLockElement;
    if (!locked && wasLocked && !paused && !mapOpen && !(start && start.open) && performance.now() - ignoreUnlock > 400) {
      // Esc con el ratón capturado: el navegador suelta la captura y se come la tecla
      if (!document.querySelector('.ms-journal:not(.is-off), .ro-bar:not(.is-off)')) setPaused(true);
    }
    wasLocked = locked;
  }
  document.addEventListener('pointerlockchange', onLockChange);

  /* ------------------------------------------------------- pantalla de inicio */
  let start = null;
  if (!Q.has('cam') && Q.get('nostart') !== '1') {
    try { start = createStart(); } catch (e) { console.warn('hud: inicio', e); start = null; }
  }

  function createStart() {
    const box = el('div', 'hud-start');
    const card = el('div', 'hud-start-card');
    const kicker = el('div', 'hud-start-kicker', 'Aljarafe · Sevilla');
    const h1 = el('h1', 'hud-start-title');
    h1.innerHTML = 'PalomareSim <span>— Palomares del Río</span>';
    const sub = el('p', 'hud-start-sub', 'El pueblo real, calle a calle, para recorrerlo a pie o en coche y hacer encargos a los vecinos.');
    const prog = el('div', 'hud-start-prog');
    const bar = el('i');
    prog.append(bar);
    const state = el('div', 'hud-start-state', 'Preparando el pueblo…');
    const play = el('button', 'hud-start-play', 'Jugar');
    play.type = 'button';
    play.disabled = true;
    const optH = el('div', 'hud-start-h', 'Opciones');
    const opts = optionsEl();
    const ctrlH = el('div', 'hud-start-h', 'Controles');
    const ctrl = helpRowsEl('hud-start-help');
    const cred = el('div', 'hud-start-credits');
    if (sources.length) {
      cred.append(el('div', 'hud-start-h', 'Datos'));
      const ul = el('div', 'hud-start-src');
      for (const s of sources) ul.append(el('div', null, s));
      cred.append(ul);
      cred.append(el('div', 'hud-start-note', 'Juego no oficial, hecho con datos abiertos. Las tiendas y los vecinos de los encargos son ficticios o están tomados de rótulos visibles en la calle.'));
    }
    const grid = el('div', 'hud-start-grid');
    const colA = el('div', 'hud-start-col');
    colA.append(optH, opts);
    const colB = el('div', 'hud-start-col');
    colB.append(ctrlH, ctrl);
    grid.append(colA, colB);
    card.append(kicker, h1, sub, prog, state, play, grid, cred);
    box.append(card);
    document.body.append(box);

    let target = 0.55, shown = 0.35, ready = false, raf = 0, closed = false;
    const t0 = performance.now();
    const setReady = () => {
      if (ready) return;
      ready = true;
      target = 1;
      play.disabled = false;
      state.textContent = 'Listo. Pulsa Jugar o Intro.';
      box.classList.add('is-ready');
      for (const f of optionSets) f();
      try { play.focus({ preventScroll: true }); } catch (_) { /* nada */ }
    };
    const tick = () => {
      raf = 0;
      if (closed) return;
      const el2 = performance.now() - t0;
      if (!ready) {
        if (window.__game) { target = Math.max(target, 0.85); state.textContent = 'Preparando gráficos…'; }
        else { target = Math.max(target, Math.min(0.82, 0.55 + el2 / 60000)); state.textContent = 'Cargando sistemas del juego…'; }
        if (frames >= 1) { target = Math.max(target, 0.95); }
        if (frames >= 3) setReady();
        if (el2 > 45000) setReady(); // nunca bloquear: si algo falla, se puede jugar igual
      }
      shown += (target - shown) * 0.12;
      bar.style.transform = `scaleX(${shown.toFixed(3)})`;
      if (!closed && (shown < 0.999 || !ready)) raf = requestAnimationFrame(tick);
    };
    // rAF puede ir a 1 fps mientras se compilan sombreadores: también con temporizador
    const iv = setInterval(() => { if (!raf) tick(); }, 250);
    tick();

    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(iv);
      if (raf) cancelAnimationFrame(raf);
      box.classList.add('is-out');
      setTimeout(() => box.remove(), 400);
      requestLock();
    };
    play.addEventListener('click', (e) => { e.stopPropagation(); if (ready) close(); });
    box.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    box.addEventListener('pointerdown', (e) => e.stopPropagation());
    return {
      get open() { return !closed; },
      key(e) {
        if (ready && (e.key === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter')) close();
      },
      close,
      dispose() { closed = true; clearInterval(iv); box.remove(); },
    };
  }

  /* ---------------------------------------------------------------- teclado */
  // En captura: mientras está la pantalla de inicio no llega ninguna tecla al juego.
  function onKeyCapture(e) {
    if (paused) {
      // en pausa no llega ninguna tecla al juego; Esc / Intro siguen
      const t = e.target;
      if (t && t.tagName === 'INPUT') return;
      if ((e.key === 'Escape' || e.key === 'Enter') && !e.repeat && performance.now() - pauseT > 250) setPaused(false);
      if (e.key === 'F1') e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (start && start.open) {
      if (e.key === 'F1' || e.code === 'Space' || e.key === 'Enter') e.preventDefault();
      start.key(e);
      // la tecla que cierra la pantalla sí sigue (p. ej. para que el audio se active con ella)
      if (start.open) e.stopImmediatePropagation();
    }
  }
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.key === 'F1' || e.code === 'F1') {
      e.preventDefault();
      if (!e.repeat) toggleHelp();
    } else if (e.code === 'KeyM' || e.key === 'm' || e.key === 'M') {
      if (!e.repeat) toggleMap();
    } else if (e.key === 'Escape' && mapOpen) {
      toggleMap(false);
    } else if (e.key === 'Escape' && !e.repeat) {
      // con el ratón capturado, el navegador suelta la captura (y la pausa llega por pointerlockchange)
      if (!document.pointerLockElement && !(start && start.open) && !document.querySelector('.ms-journal:not(.is-off), .ro-bar:not(.is-off)')) setPaused(true);
    } else if (mapOpen) {
      if (e.key === '+' || e.code === 'NumpadAdd' || e.code === 'Equal') zoomAt(1.4, view.w / 2, view.h / 2 + OY);
      else if (e.key === '-' || e.code === 'NumpadSubtract' || e.code === 'Minus') zoomAt(1 / 1.4, view.w / 2, view.h / 2 + OY);
      else if (e.code === 'KeyC' && !e.repeat) centerOnPlayer();
    }
  }
  function onResize() {
    const d = dprNow();
    dpr = d; sizeMinimap(); drawMinimap(true);
    if (mapOpen) { sizeBig(); invalidate(true); labT = 0; }
  }
  window.addEventListener('keydown', onKeyCapture, true);
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);

  /* -------------------------------------------------------------- marcadores */
  function setMarkers(list) {
    markers = (Array.isArray(list) ? list : [])
      .filter((m) => m && Number.isFinite(m.x) && Number.isFinite(m.z))
      .map((m) => ({ x: m.x, z: m.z, tipo: m.tipo || 'encargo', color: m.color || '#ff5fa2', etiqueta: m.etiqueta || '', grupo: m.grupo || '' }));
    if (hover && !markers.some((m) => m.x === hover.x && m.z === hover.z)) hover = null;
    if (mapOpen) { renderLegend(); drawBigOverlay(); }
  }

  // destino a señalar con la ruta: el objetivo actual o, si no hay, el encargo marcado (GPS)
  function goalMarker() {
    let g = null;
    for (const m of markers) { if (m.tipo === 'objetivo') return m; if (m.tipo === 'gps' && !g) g = m; }
    return g;
  }
  // tu coche, cuando vas a pie y lo has dejado a más de 8 m (big: rumbo para el mapa con el norte arriba)
  const carMk = { x: 0, z: 0, tipo: 'coche', color: '#fbf6e6', etiqueta: 'Tu coche', rot: 0 };
  function ownCar(big) {
    if (st.mode === 'coche' || freeCamOn) return null;
    const c = globalThis.__game?.player?.state?.car;
    if (!c || !Number.isFinite(c.x) || Math.hypot(c.x - st.x, c.z - st.z) < 8) return null;
    carMk.x = c.x; carMk.z = c.z;
    carMk.rot = (c.heading || 0) - (big ? 0 : st.heading);
    return carMk;
  }

  /* ----------------------------------------------------------------- update */
  function update(state) {
    if (state) {
      frames++;
      if (Number.isFinite(state.x)) st.x = state.x;
      if (Number.isFinite(state.z)) st.z = state.z;
      if (Number.isFinite(state.heading)) st.heading = state.heading;
      if (Number.isFinite(state.speed)) st.speed = state.speed;
      if (state.mode) st.mode = state.mode === 'coche' ? 'coche' : 'pie';
    }
    // cámara libre (?cam=…): el rótulo y el minimapa siguen a la cámara, no al jugador
    const G = globalThis.__game;
    freeCamOn = !!(G && G.freeCam && G.camera);
    if (freeCamOn) {
      const cam = G.camera, e = cam.matrixWorld.elements;
      st.x = cam.position.x; st.z = cam.position.z;
      const fx = -e[8], fz = -e[10];
      if (fx * fx + fz * fz > 1e-6) st.heading = Math.atan2(fx, -fz);
      st.speed = 0; st.mode = 'pie';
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

    updateStatus();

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
    window.removeEventListener('keydown', onKeyCapture, true);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    if (rafBig) cancelAnimationFrame(rafBig);
    if (start) start.dispose();
    document.removeEventListener('pointerlockchange', onLockChange);
    root.remove();
    big.remove();
    pauseEl.remove();
  }

  update(null);

  return {
    update,
    toggleMap,
    toggleHelp,
    setMarkers,
    dispose,
    element: root,
    get mapOpen() { return mapOpen; },
    get helpOpen() { return helpOn; },
    get startOpen() { return !!(start && start.open); },
    get paused() { return paused; },
    setPaused,
    closeStart() { if (start) start.close(); },
    stats: () => ({ minimapMs: +perf.mm.toFixed(2), bigMs: +perf.big.toFixed(2), tiles: tiles.stats(), markers: markers.length }),
    get pois() { return D.pois; },
  };
}
