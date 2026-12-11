// Encargos del pueblo: misiones, progreso, coleccionables y diario.
//
// API devuelta por init(ctx) (queda en ctx.missions):
//   update(dt)          — llamado por main.js cada frame
//   state               — { money, rep, tiles:[ids], done:{id:n}, best:{id:s}, medal:{id} } (se guarda en localStorage)
//   startMission(id)    — arranca un encargo por id (ver list())
//   abort()             — abandona el encargo en curso
//   list()              — [{ id, kind, title, x, z }]  · active — encargo en curso (o null)
//   publica sus marcadores (encargos disponibles / objetivo actual) en ctx.hud.setMarkers([{ x, z, tipo, color, etiqueta, grupo }])
//   tiles               — coleccionables [{ id, name, x, z, got }]
//
// Controles: entrar en un anillo de luz inicia el encargo · J diario · en el diario: 1–9 marca en el GPS,
//            Retroceso abandona el encargo en curso · Esc cierra.
//
// Todos los puntos salen de los datos (portales, POIs, plazas y calles con nombre dentro de ±meta.half),
// ajustados a la calzada/acera y fuera de edificios, así que al crecer el mapa aparecen más encargos.

import { pointInPoly } from '../collide.js';
import { makePerson, animatePerson } from '../models.js';
import './missions.css';

const SAVE_KEY = 'palomaresim.encargos.v1';
const TILE_COUNT = 30;
const COL = { reparto: 0xffb02e, taxi: 0x3ddc84, carrera: 0x4f8cff, encargo: 0xff5fa2, pick: 0xffd23f };
const KIND_NAME = { reparto: 'Reparto', taxi: 'Taxi', carrera: 'Carrera', encargo: 'Encargo' };
const ICON_OF = { reparto: 'box', taxi: 'car', carrera: 'flag', encargo: 'star' };
const DRIVE = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service', 'pedestrian']);

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const hashStr = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fmtT = s => { s = Math.max(0, s); const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`; };
const fmtE = n => `${Math.round(n).toLocaleString('es-ES')} €`;
const fmtD = d => d < 1000 ? `${Math.round(d / 5) * 5} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

const REP_TITLES = [[-1e9, 'De mala fama'], [0, 'Forastero'], [10, 'Recién llegado'], [25, 'Vecino'], [50, 'Vecino de toda la vida'],
  [90, 'Conocido en el bar'], [140, 'Le saludan en misa'], [200, 'Hijo predilecto']];
const repTitle = r => REP_TITLES.reduce((t, [min, n]) => r >= min ? n : t, '');

export function init(ctx) {
  const t0 = performance.now();
  const { THREE, scene, camera, town, terrain, player } = ctx;
  const collider = ctx.collider;
  const half = town.meta?.half || 400;
  const H = half - 14;
  const inB = (x, z) => Math.abs(x) < H && Math.abs(z) < H;
  const st = player.state;
  const ppos = () => st.mode === 'coche' ? st.car : st;
  const sfx = (n, o) => { try { ctx.ambience?.audio?.play?.(n, o); } catch { /* sin audio */ } };
  const hy = (x, z) => terrain.height(x, z);

  // ════════════════════════════════════════════════════ geometría: edificios y puntos libres
  const SC = 20, solidGrid = new Map();
  const gk = (i, j) => i * 73856093 ^ j * 19349663;
  for (const b of town.buildings || []) for (const part of b.parts || []) {
    if (!(part.f > 0) || !part.p?.length) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of part.p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const e = { p: part.p, x0, x1, z0, z1 };
    for (let i = Math.floor(x0 / SC); i <= Math.floor(x1 / SC); i++) for (let j = Math.floor(z0 / SC); j <= Math.floor(z1 / SC); j++) {
      const k = gk(i, j); let a = solidGrid.get(k); if (!a) solidGrid.set(k, a = []); a.push(e);
    }
  }
  const inSolid = (x, z) => {
    const a = solidGrid.get(gk(Math.floor(x / SC), Math.floor(z / SC))); if (!a) return false;
    for (const e of a) if (x >= e.x0 && x <= e.x1 && z >= e.z0 && z <= e.z1 && pointInPoly(x, z, e.p)) return true;
    return false;
  };
  const free = (x, z, r = 1.2) => {
    if (!inB(x, z) || inSolid(x, z)) return false;
    for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; if (inSolid(x + Math.cos(a) * r, z + Math.sin(a) * r)) return false; }
    if (collider?.resolve) { const q = { x, z }; collider.resolve(q, r * 0.8); if (Math.hypot(q.x - x, q.z - z) > 0.05) return false; }
    return true;
  };
  const snapFree = (x, z, r = 1.2) => {
    x = clamp(x, -H + 1, H - 1); z = clamp(z, -H + 1, H - 1);
    if (free(x, z, r)) return { x, z };
    for (let d = 1; d < 60; d += 1) for (let k = 0, n = Math.max(8, Math.round(d * 2.2)); k < n; k++) {
      const a = k / n * Math.PI * 2, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      if (free(px, pz, r)) return { x: px, z: pz };
    }
    return null;
  };

  // ════════════════════════════════════════════════════ calles: grafo y proyección
  const nodes = [], nkey = new Map(), edges = [];
  const nodeAt = (x, z) => {
    const k = Math.round(x * 2) + ',' + Math.round(z * 2); let i = nkey.get(k);
    if (i === undefined) { i = nodes.length; nodes.push({ x, z, adj: [], names: new Set() }); nkey.set(k, i); }
    return i;
  };
  for (const r of town.roads || []) {
    if (!DRIVE.has(r.k)) continue;
    let prev = -1;
    for (const p of r.p) {
      const i = nodeAt(p[0], p[1]); if (r.n) nodes[i].names.add(r.n);
      if (prev >= 0 && prev !== i) {
        const L = Math.hypot(nodes[i].x - nodes[prev].x, nodes[i].z - nodes[prev].z);
        nodes[prev].adj.push([i, L]); nodes[i].adj.push([prev, L]); edges.push({ a: prev, b: i, n: r.n || '', k: r.k });
      }
      prev = i;
    }
  }
  const EC = 25, edgeGrid = new Map(), nodeGrid = new Map();
  edges.forEach((e, id) => {
    const A = nodes[e.a], B = nodes[e.b];
    for (let i = Math.floor(Math.min(A.x, B.x) / EC); i <= Math.floor(Math.max(A.x, B.x) / EC); i++)
      for (let j = Math.floor(Math.min(A.z, B.z) / EC); j <= Math.floor(Math.max(A.z, B.z) / EC); j++) {
        const k = gk(i, j); let a = edgeGrid.get(k); if (!a) edgeGrid.set(k, a = []); a.push(id);
      }
  });
  nodes.forEach((n, id) => { if (!n.adj.length) return; const k = gk(Math.floor(n.x / EC), Math.floor(n.z / EC)); let a = nodeGrid.get(k); if (!a) nodeGrid.set(k, a = []); a.push(id); });
  // punto de calzada más cercano: { x, z, d, name }
  function roadPoint(x, z, maxR = 60) {
    let best = null;
    const ci = Math.floor(x / EC), cj = Math.floor(z / EC), R = Math.ceil(maxR / EC), seen = new Set();
    for (let i = ci - R; i <= ci + R; i++) for (let j = cj - R; j <= cj + R; j++) {
      for (const id of edgeGrid.get(gk(i, j)) || []) {
        if (seen.has(id)) continue; seen.add(id);
        const e = edges[id], A = nodes[e.a], B = nodes[e.b], dx = B.x - A.x, dz = B.z - A.z, l2 = dx * dx + dz * dz || 1e-9;
        const t = clamp(((x - A.x) * dx + (z - A.z) * dz) / l2, 0, 1), qx = A.x + dx * t, qz = A.z + dz * t, d = Math.hypot(x - qx, z - qz);
        if (d <= maxR && (!best || d < best.d)) best = { x: qx, z: qz, d, name: e.n };
      }
    }
    return best;
  }
  function nearestNode(x, z) {
    const ci = Math.floor(x / EC), cj = Math.floor(z / EC);
    for (let R = 0; R < 40; R++) {
      let best = -1, bd = 1e18;
      for (let i = ci - R; i <= ci + R; i++) for (let j = cj - R; j <= cj + R; j++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== R && R > 0) continue;
        for (const id of nodeGrid.get(gk(i, j)) || []) { const n = nodes[id], d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd && inB(n.x, n.z)) { bd = d; best = id; } }
      }
      if (best >= 0 && Math.sqrt(bd) < (R + 0.5) * EC) return best;
      if (best >= 0 && R > 2) return best;
    }
    return -1;
  }
  function route(a, b) {
    if (a < 0 || b < 0) return null; if (a === b) return [a];
    const D = new Float64Array(nodes.length).fill(Infinity), P = new Int32Array(nodes.length).fill(-1);
    const heap = [[0, a]]; D[a] = 0;
    const push = (it) => { heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, u] = pop(); if (d > D[u]) continue; if (u === b) break;
      for (const [v, L] of nodes[u].adj) { const nd = d + L; if (nd < D[v]) { D[v] = nd; P[v] = u; push([nd, v]); } }
    }
    if (!isFinite(D[b])) return null;
    const out = []; for (let v = b; v >= 0; v = P[v]) out.push(v); return out.reverse();
  }
  const polyLen = pts => { let L = 0; for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]); return L; };
  // punto de bordillo (acera junto a la calzada) para un portal: accesible a pie y en coche
  function curbSpot(x, z) {
    const rp = roadPoint(x, z, 45);
    if (rp) {
      const k = Math.min(2.6, rp.d * 0.45), dx = (x - rp.x) / (rp.d || 1), dz = (z - rp.z) / (rp.d || 1);
      for (const kk of [k, k * 0.5, 0]) { const px = rp.x + dx * kk, pz = rp.z + dz * kk; if (free(px, pz)) return { x: px, z: pz, street: rp.name }; }
      const s = snapFree(rp.x, rp.z); if (s) return { ...s, street: rp.name };
    }
    const s = snapFree(x, z); return s ? { ...s, street: rp?.name || '' } : null;
  }

  // ════════════════════════════════════════════════════ datos del pueblo
  const addresses = (town.addresses || []).filter(a => a.p && inB(a.p[0], a.p[1]) && a.s);
  const addrCache = new Map();
  const addrSpot = a => {
    const k = a.s + '|' + a.n; if (addrCache.has(k)) return addrCache.get(k);
    const c = curbSpot(a.p[0], a.p[1]); const v = c ? { x: c.x, z: c.z, label: `${a.s}, ${a.n}`, street: a.s } : null;
    addrCache.set(k, v); return v;
  };
  const randomAddr = (from, dmin, dmax, avoid = [], minSep = 30) => {
    const cand = shuffle(addresses.filter(a => { const d = Math.hypot(a.p[0] - from.x, a.p[1] - from.z); return d >= dmin && d <= dmax; }));
    for (const a of cand.slice(0, 80)) {
      const s = addrSpot(a); if (!s) continue;
      if (avoid.some(o => dist(o, s) < minSep)) continue;
      return s;
    }
    return null;
  };
  const SKIP_POI = new Set(['crossing', 'give_way', 'stop', 'traffic_signals', 'atm', 'bench', 'waste_basket']);
  const namedPois = (town.pois || []).filter(p => p.n && !SKIP_POI.has(p.k) && inB(p.p[0], p.p[1]));
  const poiCache = new Map();
  const poiSpot = p => {
    if (poiCache.has(p)) return poiCache.get(p);
    const c = curbSpot(p.p[0], p.p[1]); const v = c ? { x: c.x, z: c.z, label: p.n, k: p.k } : null;
    poiCache.set(p, v); return v;
  };
  const findPoi = (...kinds) => namedPois.filter(p => kinds.includes(p.k)).sort((a, b) => Math.hypot(...a.p) - Math.hypot(...b.p))[0];
  const centroid = poly => { let x = 0, z = 0; for (const p of poly) { x += p[0]; z += p[1]; } return { x: x / poly.length, z: z / poly.length }; };
  const namedAreas = (town.areas || []).filter(a => a.n && a.p?.length > 2).map(a => ({ ...a, c: centroid(a.p) })).filter(a => inB(a.c.x, a.c.z));
  const areaSpot = a => { const s = snapFree(a.c.x, a.c.z, 1.5); return s ? { x: s.x, z: s.z, label: a.n } : null; };
  const findArea = re => namedAreas.find(a => re.test(a.n));
  const randomInArea = (a, n, minSep = 6) => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of a.p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const out = [];
    for (let t = 0; t < 400 && out.length < n; t++) {
      const x = x0 + Math.random() * (x1 - x0), z = z0 + Math.random() * (z1 - z0);
      if (!pointInPoly(x, z, a.p) || !free(x, z, 1.0)) continue;
      if (out.some(o => Math.hypot(o.x - x, o.z - z) < minSep)) continue;
      out.push({ x, z });
    }
    return out;
  };
  // hitos del centro (con respaldo si faltan en los datos)
  const HITO = {};
  const setHito = (k, poi, fb) => { const s = poi ? poiSpot(poi) : null, s2 = !s && fb ? snapFree(fb.x, fb.z) : null; HITO[k] = s || (s2 ? { ...s2, label: fb.label } : null); };
  setHito('ayto', findPoi('townhall'), { x: 20, z: 12, label: 'Ayuntamiento' });
  setHito('iglesia', findPoi('place_of_worship'), { x: 84, z: 20, label: 'Iglesia de Ntra. Sra. de la Estrella' });
  setHito('ulloa', namedPois.find(p => /Ulloa/i.test(p.n)), { x: 33, z: 43, label: 'Hacienda Ulloa' });
  setHito('luces', namedPois.find(p => /Luces/i.test(p.n)), null);
  setHito('teatro', findPoi('theatre'), null);
  const plazaAnd = findArea(/Plaza de Andaluc/i), moreras = findArea(/Moreras/i);

  // ════════════════════════════════════════════════════ guardado
  const state = { money: 0, rep: 0, tiles: [], done: {}, best: {}, medal: {}, seen: false };
  try { Object.assign(state, JSON.parse(localStorage.getItem(SAVE_KEY) || '{}')); } catch { /* guardado corrupto */ }
  let saveT = 0;
  const save = () => { saveT = 0.5; };
  const flush = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch { /* sin localStorage */ } };
  addEventListener('beforeunload', flush);

  // ════════════════════════════════════════════════════ DOM
  const root = document.createElement('div'); root.className = 'ms-root'; document.body.appendChild(root);
  const el = (tag, cls, parent = root, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; parent.appendChild(e); return e; };
  const statusEl = el('div', 'ms-status');
  const trackEl = el('div', 'ms-track is-off');
  const toastsEl = el('div', 'ms-toasts');
  const dialogEl = el('div', 'ms-dialog is-off');
  const cdEl = el('div', 'ms-count');
  const flashEl = el('div', 'ms-flash');
  const resultEl = el('div', 'ms-result is-off');
  const labelEl = el('div', 'ms-target is-off', root, '<div class="ms-target-arrow"></div><div class="ms-target-txt"></div>');
  const promptEl = el('div', 'ms-prompt is-off');
  const journalEl = el('div', 'ms-journal is-off');

  function renderStatus() {
    const got = state.tiles.length;
    statusEl.innerHTML =
      `<div class="ms-st-money">${fmtE(state.money)}</div>` +
      `<div class="ms-st-row"><span class="ms-st-rep">Rep. ${state.rep}</span><span class="ms-st-title">${esc(repTitle(state.rep))}</span></div>` +
      `<div class="ms-st-row"><span class="ms-tile-ico"></span><span>Azulejos ${got}/${tiles.length}</span><span class="ms-st-key">J diario</span></div>`;
  }
  let moneyShown = null;
  function bumpStatus() { statusEl.classList.remove('is-bump'); void statusEl.offsetWidth; statusEl.classList.add('is-bump'); }

  function toast(html, cls = '') {
    const t = el('div', 'ms-toast ' + cls, toastsEl, html);
    while (toastsEl.children.length > 4) toastsEl.firstChild.remove();
    layT = 0;   // remaquetar (obstáculos de la etiqueta de destino)
    setTimeout(() => t.classList.add('is-out'), 3400);
    setTimeout(() => t.remove(), 3900);
  }
  // diálogos: cola no bloqueante
  const dq = []; let dCur = null, dT = 0;
  function say(who, text, dur) { dq.push({ who, text, dur: dur || clamp(1.6 + text.length * 0.05, 2.6, 7) }); }
  function sayNow(who, text) { dq.length = 0; dCur = null; say(who, text); }
  function updateDialog(dt) {
    if (dCur) { dT -= dt; if (dT <= 0) { dCur = null; dialogEl.classList.add('is-off'); } }
    if (!dCur && dq.length) {
      dCur = dq.shift(); dT = dCur.dur;
      dialogEl.innerHTML = `<div class="ms-dlg-who">${esc(dCur.who)}</div><div class="ms-dlg-txt">${esc(dCur.text)}</div>`;
      dialogEl.classList.remove('is-off'); dialogEl.classList.remove('is-pop'); void dialogEl.offsetWidth; dialogEl.classList.add('is-pop');
      layT = 0;
    }
  }
  function flash(color = '#ffd35a') {
    flashEl.style.setProperty('--c', color);
    flashEl.classList.remove('is-on'); void flashEl.offsetWidth; flashEl.classList.add('is-on');
  }
  let cdTimer = null;
  function bigText(txt, cls = '') {
    cdEl.className = 'ms-count'; void cdEl.offsetWidth; cdEl.className = 'ms-count is-on ' + cls; cdEl.textContent = txt;
    clearTimeout(cdTimer); cdTimer = setTimeout(() => { cdEl.className = 'ms-count'; }, 900);
  }
  let resultTimer = null;
  function showResult(ok, title, sub, rows, medal) {
    resultEl.className = 'ms-result ' + (ok ? 'is-ok' : 'is-ko');
    resultEl.innerHTML =
      `<div class="ms-res-card">` +
      `<div class="ms-res-kicker">${ok ? 'Encargo cumplido' : 'Encargo fallido'}</div>` +
      `<div class="ms-res-title">${esc(title)}</div>` +
      (medal ? `<div class="ms-medal ms-medal-${medal}">${medal === 'oro' ? 'Oro' : medal === 'plata' ? 'Plata' : 'Bronce'}</div>` : '') +
      (sub ? `<div class="ms-res-sub">${esc(sub)}</div>` : '') +
      (rows?.length ? `<div class="ms-res-rows">${rows.map(([a, b, c]) => `<div class="ms-res-row ${c || ''}"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('')}</div>` : '') +
      `</div>`;
    clearTimeout(resultTimer); resultTimer = setTimeout(() => resultEl.classList.add('is-off'), 5200);
  }

  // ════════════════════════════════════════════════════ 3D: texturas y marcadores
  const T = { value: 0 };
  const iconCache = new Map();
  function drawIcon(g, kind, c) {
    g.fillStyle = c; g.strokeStyle = c; g.lineWidth = 6; g.lineCap = 'round'; g.lineJoin = 'round';
    const star = (cx, cy, R, r) => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R; g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } g.closePath(); g.fill(); };
    if (kind === 'box') { g.fillRect(38, 46, 52, 40); g.fillStyle = '#fbf6e6'; g.fillRect(60, 46, 8, 40); g.fillRect(38, 58, 52, 4); }
    else if (kind === 'car') { g.beginPath(); g.roundRect(30, 58, 68, 22, 7); g.fill(); g.beginPath(); g.moveTo(44, 60); g.lineTo(52, 44); g.lineTo(78, 44); g.lineTo(86, 60); g.fill(); g.fillStyle = '#fbf6e6'; g.beginPath(); g.arc(46, 82, 8, 0, 7); g.arc(82, 82, 8, 0, 7); g.fill(); g.fillStyle = c; g.beginPath(); g.arc(46, 82, 5, 0, 7); g.fill(); g.beginPath(); g.arc(82, 82, 5, 0, 7); g.fill(); g.fillRect(56, 34, 16, 8); }
    else if (kind === 'flag') { g.fillRect(36, 30, 6, 66); for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { g.fillStyle = (i + j) % 2 ? '#fbf6e6' : c; g.fillRect(42 + i * 13, 32 + j * 12, 13, 12); } g.strokeRect(42, 32, 52, 36); }
    else if (kind === 'star') star(64, 66, 32, 14);
    else if (kind === 'house') { g.beginPath(); g.moveTo(32, 62); g.lineTo(64, 34); g.lineTo(96, 62); g.closePath(); g.fill(); g.fillRect(40, 60, 48, 32); g.fillStyle = '#fbf6e6'; g.fillRect(58, 72, 12, 20); }
    else if (kind === 'person') { g.beginPath(); g.arc(64, 44, 12, 0, 7); g.fill(); g.beginPath(); g.roundRect(46, 60, 36, 34, 12); g.fill(); }
    else if (kind === 'orange') { g.fillStyle = '#f08a1c'; g.beginPath(); g.arc(64, 68, 24, 0, 7); g.fill(); g.fillStyle = '#3d8a3a'; g.beginPath(); g.ellipse(74, 42, 12, 6, -0.5, 0, 7); g.fill(); }
    else if (kind === 'bell') { g.beginPath(); g.moveTo(40, 84); g.quadraticCurveTo(46, 40, 64, 38); g.quadraticCurveTo(82, 40, 88, 84); g.closePath(); g.fill(); g.beginPath(); g.arc(64, 90, 7, 0, 7); g.fill(); }
    else if (kind === 'jug') { g.beginPath(); g.roundRect(44, 48, 40, 44, 10); g.fill(); g.fillRect(56, 34, 16, 16); g.lineWidth = 5; g.beginPath(); g.arc(84, 64, 9, -1.4, 1.4); g.stroke(); }
    else if (kind === 'num') { /* nada */ }
  }
  function iconTex(kind, color) {
    const k = kind + color; if (iconCache.has(k)) return iconCache.get(k);
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d');
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(66, 68, 56, 0, 7); g.fill();
    g.fillStyle = '#fbf6e6'; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.fill();
    g.lineWidth = 7; g.strokeStyle = '#1d3f94'; g.beginPath(); g.arc(64, 64, 52, 0, 7); g.stroke();
    g.lineWidth = 3; g.strokeStyle = '#' + color.toString(16).padStart(6, '0'); g.beginPath(); g.arc(64, 64, 45, 0, 7); g.stroke();
    drawIcon(g, kind, '#1d3f94');
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    iconCache.set(k, t); return t;
  }
  // Marcador: anillo fino en el suelo + haz de luz estrecho (cartel cilíndrico que mira a la cámara,
  // con el centro brillante y bordes suaves, que se desvanece con la altura) + icono flotante.
  // Se ve de lejos (el haz y el icono crecen con la distancia) y casi desaparece de cerca (< 8 m).
  const beamGeo = new THREE.PlaneGeometry(2, 1); beamGeo.translate(0, 0.5, 0);
  const ringGeo = new THREE.RingGeometry(0.9, 1, 72); ringGeo.rotateX(-Math.PI / 2);
  const discGeo = new THREE.CircleGeometry(1, 48); discGeo.rotateX(-Math.PI / 2);
  const colVS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
  const beamFS = `varying vec2 vUv; uniform vec3 uC; uniform float uT, uA;
    void main(){ float cx = (vUv.x - 0.5) * 2.0; float core = exp(-cx * cx * 7.0);
      float fade = pow(1.0 - vUv.y, 1.25) * smoothstep(0.0, 0.04, vUv.y);
      float shimmer = 0.85 + 0.15 * sin(vUv.y * 18.0 - uT * 2.4);
      gl_FragColor = vec4(mix(uC, vec3(1.0), core * 0.35), core * fade * shimmer * uA); }`;
  const discFS = `varying vec2 vUv; uniform vec3 uC; uniform float uT, uA;
    void main(){ float r = length(vUv - 0.5) * 2.0; float w = fract(r * 1.2 - uT * 0.6);
      float a = smoothstep(1.0, 0.9, r) * (0.06 + 0.22 * pow(w, 6.0)); gl_FragColor = vec4(uC, a * uA); }`;
  // el haz va con mezcla normal (la aditiva no se ve contra fachadas encaladas a pleno sol)
  function addMat(fs, color, alpha, additive = true) {
    return new THREE.ShaderMaterial({
      uniforms: { uC: { value: new THREE.Color(color) }, uT: T, uA: { value: alpha } }, vertexShader: colVS, fragmentShader: fs,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, side: THREE.DoubleSide, toneMapped: false, fog: false,
    });
  }
  // o: { x, z, r (radio de activación), ring (radio visual del anillo), color, icon, height, iconY, iconSize }
  function makeMarker(o) {
    const { x, z, r = 3, color = COL.encargo, icon = 'star', height = 14, iconY = 3.2 } = o;
    const ringR = o.ring || Math.min(r, 2.6);
    const g = new THREE.Group(); g.position.set(x, hy(x, z) + 0.06, z);
    g.userData = { r, ringR, height, phase: Math.random() * 6, iconSize: o.iconSize || 1.5 };
    const beam = new THREE.Mesh(beamGeo, addMat(beamFS, color, 0.55, false)); beam.scale.set(0.6, height, 1); beam.renderOrder = 5;
    const disc = new THREE.Mesh(discGeo, addMat(discFS, color, 1)); disc.scale.setScalar(ringR); disc.renderOrder = 4;
    const rm = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, rm); ring.scale.setScalar(ringR); ring.position.y = 0.04; ring.renderOrder = 4;
    // onda que se abre por el suelo desde el centro
    const ring2 = new THREE.Mesh(ringGeo, rm.clone()); ring2.position.y = 0.05; ring2.renderOrder = 4;
    g.add(beam, disc, ring, ring2);
    if (icon) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTex(icon, color), toneMapped: false, depthWrite: false, transparent: true }));
      sp.scale.setScalar(g.userData.iconSize); sp.position.y = iconY; sp.renderOrder = 6; g.add(sp); g.userData.sp = sp; g.userData.iconY = iconY;
    }
    g.userData.ring = ring; g.userData.ring2 = ring2; g.userData.beam = beam; g.userData.disc = disc;
    scene.add(g); return g;
  }
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  function animMarker(g, t, dim = 1, passive = false) {
    const u = g.userData, p = t + u.phase, cp = camera.position;
    const dx = cp.x - g.position.x, dz = cp.z - g.position.z, dCam = Math.hypot(dx, dz, cp.y - g.position.y);
    // rendimiento: una baliza a más de 420 m no se dibuja (eran ~65 órdenes de dibujo permanentes)
    // Los encargos sin seleccionar siguen en el mapa. En la calle basta el
    // distintivo y un aro fino de cerca. Reservar el haz y las ondas al GPS.
    const lejos = dCam > (passive ? 145 : 420);
    if (lejos !== u.lejos || passive !== u.passive) {
      u.lejos = lejos; u.passive = passive;
      u.beam.visible = u.disc.visible = u.ring2.visible = !lejos && !passive;
      u.ring.visible = !lejos;
      if (u.sp) u.sp.visible = !lejos;
    }
    if (lejos) return;
    if (passive) {
      u.ring.visible = dCam < 38;
      u.ring.scale.setScalar(u.ringR);
      u.ring.material.opacity = dim * (.13 + .42*smooth(3,10,dCam)) * (1-smooth(24,38,dCam));
      if (u.sp) {
        const s = u.iconSize * clamp(.027*dCam,.2,2.4);
        u.sp.scale.setScalar(s);
        u.sp.position.y = u.iconY + .35*s + .06*Math.sin(p*2);
        u.sp.material.opacity = dim * smooth(3,8,dCam) * (1-smooth(95,145,dCam));
      }
      return;
    }
    u.ring.scale.setScalar(u.ringR * (1 + 0.03 * Math.sin(p * 3)));
    const k = (p * 0.55) % 1;
    u.ring2.scale.setScalar(u.ringR * (0.25 + 0.75 * k)); u.ring2.material.opacity = (1 - k) * 0.5 * dim;
    // haz: mira a la cámara (solo gira en vertical), más ancho y alto de lejos, casi invisible de cerca
    const near = 0.04 + 0.96 * smooth(3, 12, dCam);
    // de noche el haz no puede ser un rayo de colores en el cielo: más bajo, más estrecho y muy tenue
    // (de día, igual que siempre)
    const nk = clamp(ctx.ambience?.night ?? 0, 0, 1);
    const w = Math.max(0.6, dCam * 0.009 * (1 - 0.5 * nk)), h0 = Math.max(u.height, dCam * 0.13), h = h0 + (Math.min(h0, u.height * 1.25) - h0) * nk;
    u.beam.rotation.y = Math.atan2(dx, dz); u.beam.scale.set(w, h, 1);
    u.beam.material.uniforms.uA.value = (0.55 + 0.3 * smooth(60, 250, dCam)) * dim * near * (1 - 0.8 * nk);
    u.disc.material.uniforms.uA.value = 0.6 + 0.4 * near;
    u.ring.material.opacity = 0.85 * dim;
    if (u.sp) {
      // icono: tamaño casi constante en pantalla de lejos; se aparta y se apaga si la cámara está encima
      const s = u.iconSize * clamp(0.45 + dCam * 0.025, 0.6, 5);
      u.sp.scale.setScalar(s);
      u.sp.position.y = u.iconY + s * 0.35 + Math.sin(p * 2) * 0.15;
      u.sp.material.opacity = dim * (0.1 + 0.9 * smooth(5, 12, dCam));
    }
  }
  function disposeMarker(g) {
    if (!g) return; scene.remove(g);
    g.traverse(o => { if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose()); } });
  }

  // flecha de rumbo sobre el jugador
  const arrow = new THREE.Group();
  {
    const s = new THREE.Shape(); s.moveTo(0, 1.1); s.lineTo(0.75, 0.15); s.lineTo(0.28, 0.15); s.lineTo(0.28, -0.8); s.lineTo(-0.28, -0.8); s.lineTo(-0.28, 0.15); s.lineTo(-0.75, 0.15); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: false }); geo.rotateX(-Math.PI / 2); geo.translate(0, 0, 0);
    const front = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffc531, toneMapped: false, depthTest: false, transparent: true }));
    const back = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x1d3f94, toneMapped: false, depthTest: false, transparent: true }));
    back.scale.set(1.22, 1, 1.18); back.position.y = -0.03; back.renderOrder = 998; front.renderOrder = 999;
    arrow.add(back, front); arrow.scale.setScalar(0.55); arrow.visible = false; scene.add(arrow);
  }
  // migas de ruta sobre la calzada
  const CRUMBS = 90;
  const crumbs = (() => {
    const s = new THREE.Shape(); s.moveTo(0, 0.55); s.lineTo(0.7, -0.15); s.lineTo(0.7, -0.55); s.lineTo(0, 0.15); s.lineTo(-0.7, -0.55); s.lineTo(-0.7, -0.15); s.closePath();
    const geo = new THREE.ShapeGeometry(s); geo.rotateX(-Math.PI / 2);
    const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffd35a, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }), CRUMBS);
    m.count = 0; m.frustumCulled = false; m.renderOrder = 3; scene.add(m); return m;
  })();
  let routeCache = { key: '', pts: null, px: 1e9, pz: 1e9, t: 0 };
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _up = new THREE.Vector3(0, 1, 0);
  function updateCrumbs(target, dt) {
    if (!target) { crumbs.count = 0; return; }
    const p = ppos(); routeCache.t -= dt;
    const key = `${target.x.toFixed(1)},${target.z.toFixed(1)}`;
    if (key !== routeCache.key || (routeCache.t <= 0 && Math.hypot(p.x - routeCache.px, p.z - routeCache.pz) > 6)) {
      routeCache.key = key; routeCache.t = 1; routeCache.px = p.x; routeCache.pz = p.z;
      const ids = route(nearestNode(p.x, p.z), nearestNode(target.x, target.z));
      routeCache.pts = ids ? [{ x: p.x, z: p.z }, ...ids.map(i => nodes[i]), target] : null;
    }
    const pts = routeCache.pts; if (!pts || dist(p, target) < 25) { crumbs.count = 0; return; }
    let n = 0, carry = 3;
    const phase = (T.value * 6) % 5;
    for (let i = 1; i < pts.length && n < CRUMBS; i++) {
      const A = pts[i - 1], B = pts[i], L = dist(A, B); if (L < 0.01) continue;
      const dx = (B.x - A.x) / L, dz = (B.z - A.z) / L, ang = Math.atan2(dx, -dz);
      for (let s = carry; s < L && n < CRUMBS; s += 5) {
        const x = A.x + dx * (s + phase * 0), z = A.z + dz * s;
        _q.setFromAxisAngle(_up, -ang); _v.set(x, hy(x, z) + 0.2, z);
        const k = 1 - n / CRUMBS; _s.setScalar(0.6 + 0.25 * k);
        _m.compose(_v, _q, _s); crumbs.setMatrixAt(n++, _m);
      }
      carry = ((carry - L) % 5 + 5) % 5;
    }
    crumbs.count = n; crumbs.instanceMatrix.needsUpdate = true;
    crumbs.material.opacity = 0.55 + 0.3 * Math.sin(T.value * 4);
  }

  // ════════════════════════════════════════════════════ figurantes (vecinos, gato, naranjas, paso)
  const props3d = new Set();
  function addProp(o) { scene.add(o); props3d.add(o); return o; }
  function dropProp(o) { if (!o) return; scene.remove(o); props3d.delete(o); }
  function makeNeighbor(look = {}) {
    let p; try { p = makePerson(look); } catch { p = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 1.1), new THREE.MeshStandardMaterial({ color: look.shirt || 0x888888 })); }
    p.userData.wave = true; return p;
  }
  function placeProp(o, x, z, face) { o.position.set(x, hy(x, z), z); if (face) o.rotation.y = -Math.atan2(face.x - x, -(face.z - z)); return o; }
  function makeCat() {
    const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: 0xd98b3a, roughness: 0.9 }), w = new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.9 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.46), m); body.position.y = 0.26;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.18), m); head.position.set(0, 0.4, -0.28);
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.04), w); snout.position.set(0, 0.37, -0.38);
    const ear = new THREE.ConeGeometry(0.05, 0.1, 4);
    const e1 = new THREE.Mesh(ear, m); e1.position.set(-0.06, 0.53, -0.28); const e2 = e1.clone(); e2.position.x = 0.06;
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.4), m); tail.position.set(0, 0.42, 0.3); tail.rotation.x = -0.6;
    const legG = new THREE.BoxGeometry(0.06, 0.18, 0.06);
    for (const [lx, lz] of [[-0.07, -0.16], [0.07, -0.16], [-0.07, 0.16], [0.07, 0.16]]) { const l = new THREE.Mesh(legG, w); l.position.set(lx, 0.09, lz); g.add(l); }
    g.add(body, head, snout, e1, e2, tail); g.userData.tail = tail; g.traverse(o => { o.castShadow = true; });
    return g;
  }
  function makeOrange() {
    const g = new THREE.Group();
    const o = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshStandardMaterial({ color: 0xf08a1c, roughness: 0.6, emissive: 0x6a2a00, emissiveIntensity: 0.25 }));
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshStandardMaterial({ color: 0x3d8a3a })); l.scale.set(1, 0.3, 0.6); l.position.set(0.08, 0.22, 0);
    g.add(o, l); g.userData.bob = 1; return g;
  }
  function makePaso() {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a22, roughness: 0.5, metalness: 0.3 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd9a531, roughness: 0.35, metalness: 0.7, emissive: 0x3a2400, emissiveIntensity: 0.3 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.22, 0.9), wood); g.add(base);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.06, 0.98), gold); rim.position.y = 0.13; g.add(rim);
    const mantle = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.75, 16), new THREE.MeshStandardMaterial({ color: 0x1d3f94, roughness: 0.6 })); mantle.position.y = 0.5; g.add(mantle);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), new THREE.MeshStandardMaterial({ color: 0xf1d2b6 })); face.position.y = 0.92; g.add(face);
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.025, 6, 16), gold); crown.position.y = 1.03; crown.rotation.x = Math.PI / 2; g.add(crown);
    const cg = new THREE.CylinderGeometry(0.025, 0.025, 0.28), fg = new THREE.SphereGeometry(0.035, 8, 6);
    const wax = new THREE.MeshStandardMaterial({ color: 0xf7f1e3 }), fire = new THREE.MeshBasicMaterial({ color: 0xffc04a, toneMapped: false });
    for (let i = 0; i < 8; i++) { const x = -0.55 + (i % 4) * 0.37, z = i < 4 ? -0.34 : 0.34; const c = new THREE.Mesh(cg, wax); c.position.set(x, 0.25, z); const f = new THREE.Mesh(fg, fire); f.position.set(x, 0.42, z); f.scale.y = 1.6; g.add(c, f); }
    return g;
  }

  // ════════════════════════════════════════════════════ coleccionables: azulejos dorados
  const tiles = [];
  function buildTiles() {
    const cands = [];
    for (const p of namedPois) cands.push({ id: 'poi:' + slug(p.n), name: p.k === 'bus_stop' ? `Parada de autobús ${p.n}` : p.n, x: p.p[0], z: p.p[1], pri: 0 });
    for (const a of namedAreas) cands.push({ id: 'area:' + slug(a.n), name: a.n, x: a.c.x, z: a.c.z, pri: 0, area: a });
    const byStreet = new Map();
    for (const a of addresses) { let l = byStreet.get(a.s); if (!l) byStreet.set(a.s, l = []); l.push(a); }
    const streetC = [];
    for (const [s, l] of byStreet) {
      l.sort((a, b) => (parseInt(a.n) || 0) - (parseInt(b.n) || 0));
      for (const a of [l[Math.floor(l.length / 2)], l.length > 14 ? l[Math.floor(l.length / 6)] : null, l.length > 14 ? l[Math.floor(l.length * 5 / 6)] : null]) {
        if (a) streetC.push({ id: 'addr:' + slug(a.s + '-' + a.n), name: `${a.s}, ${a.n}`, x: a.p[0], z: a.p[1], pri: 1 });
      }
    }
    const spots = [];
    const tryAdd = c => {
      let s = c.area ? snapFree(c.x, c.z, 1.0) : curbSpot(c.x, c.z); if (!s) return false;
      if (nearStart(s, 12)) {   // que coger un azulejo no arranque un encargo
        let q = null;
        for (let r = 12; r < 30 && !q; r += 2) for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2, x = s.x + Math.cos(a) * r, z = s.z + Math.sin(a) * r; if (!nearStart({ x, z }, 12) && free(x, z, 1.0) && roadPoint(x, z, 12)) { q = { x, z }; break; } }
        if (!q) return false; s = q;
      }
      if (spots.some(o => Math.hypot(o.x - s.x, o.z - s.z) < 28)) return false;
      spots.push({ id: c.id, name: c.name, x: s.x, z: s.z }); return true;
    };
    const land = cands.slice(0, 200);
    for (const c of land) { if (spots.length >= Math.round(TILE_COUNT * 0.55)) break; tryAdd(c); }
    // resto: muestreo del punto más lejano entre calles con portales (reparte por todo el mapa)
    const pool = streetC.slice();
    while (spots.length < TILE_COUNT && pool.length) {
      let bi = -1, bd = -1;
      for (let i = 0; i < pool.length; i++) {
        let d = 1e9; for (const s of spots) d = Math.min(d, Math.hypot(s.x - pool[i].x, s.z - pool[i].z));
        if (!spots.length) d = -Math.hypot(pool[i].x, pool[i].z);
        if (d > bd) { bd = d; bi = i; }
      }
      const [c] = pool.splice(bi, 1); tryAdd(c);
    }
    const tex = (() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 128, 128); gr.addColorStop(0, '#ffe38a'); gr.addColorStop(0.5, '#e0a92a'); gr.addColorStop(1, '#ffd25c');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = '#1d3f94'; g.lineWidth = 6; g.strokeRect(5, 5, 118, 118);
      g.fillStyle = '#1d3f94';
      for (const [cx, cy] of [[0, 0], [128, 0], [0, 128], [128, 128]]) { g.beginPath(); g.arc(cx, cy, 26, 0, 7); g.fill(); }
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; g.beginPath(); g.ellipse(64 + Math.cos(a) * 20, 64 + Math.sin(a) * 20, 17, 10, a, 0, 7); g.fill(); }
      g.fillStyle = '#fff4c2'; g.beginPath(); g.arc(64, 64, 9, 0, 7); g.fill();
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const glowTex = (() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,220,120,0.9)'); gr.addColorStop(0.4, 'rgba(255,190,60,0.35)'); gr.addColorStop(1, 'rgba(255,190,60,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(cv);
    })();
    const geo = new THREE.BoxGeometry(0.8, 0.8, 0.08);
    const face = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffc040, emissiveMap: tex, emissiveIntensity: 0.55, metalness: 0.5, roughness: 0.3 });
    const edge = new THREE.MeshStandardMaterial({ color: 0xd9a531, metalness: 0.8, roughness: 0.3, emissive: 0x6a4a00, emissiveIntensity: 0.4 });
    const mats = [edge, edge, edge, edge, face, face];
    const glowMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    for (const s of spots) {
      const g = new THREE.Group(); g.position.set(s.x, hy(s.x, s.z), s.z);
      const m = new THREE.Mesh(geo, mats); m.position.y = 1.25; m.castShadow = true;
      const gl = new THREE.Sprite(glowMat); gl.scale.setScalar(2.4); gl.position.y = 1.25;
      g.add(gl, m); g.userData.tile = m;
      const got = state.tiles.includes(s.id); g.visible = !got;
      scene.add(g);
      tiles.push({ ...s, got, obj: g, phase: Math.random() * 6 });
    }
  }
  function updateTiles(dt) {
    const p = ppos(), r = st.mode === 'coche' ? 3.6 : 2.0;
    for (const t of tiles) {
      if (t.got) continue;
      const dx = p.x - t.x, dz = p.z - t.z, d2 = dx * dx + dz * dz;
      if (d2 > 160 * 160) { t.obj.visible = false; continue; }
      t.obj.visible = true;
      const m = t.obj.userData.tile; m.rotation.y += dt * 2.2; m.position.y = 1.25 + Math.sin(T.value * 2 + t.phase) * 0.15;
      if (d2 < r * r) {
        t.got = true; t.obj.visible = false; state.tiles.push(t.id);
        state.money += 10; state.rep += 1;
        const n = state.tiles.length;
        sfx('coin', { volume: 0.9, pitch: 1 + n * 0.01 }); flash('#ffd35a');
        toast(`<span class="ms-tile-ico"></span><b>Azulejo dorado ${n}/${tiles.length}</b><br><small>${esc(t.name)} · +10 €</small>`, 'is-gold');
        if (n === tiles.length) {
          state.money += 500; state.rep += 30; sfx('success');
          showResult(true, '¡Colección completa!', 'Has encontrado todos los azulejos dorados. El Ayuntamiento te va a poner una placa. De azulejo, claro.', [['Premio', '+500 €'], ['Reputación', '+30']]);
        } else if (n % 10 === 0) { state.money += 50; toast(`<b>¡${n} azulejos!</b> El de la tienda de cerámica te da 50 € por la colección`, 'is-gold'); }
        save(); bumpStatus();
      }
    }
  }

  // ════════════════════════════════════════════════════ catálogo de encargos
  const defs = [];
  const nearStart = (q, r) => defs.some(o => dist(o.start, q) < r);
  // separa los puntos de inicio para que no se amontonen columnas (p. ej. en la plaza)
  const spread = s => {
    if (!nearStart(s, 16)) return s;
    for (let r = 16; r < 48; r += 3) for (let k = 0; k < 18; k++) {
      const a = k / 18 * Math.PI * 2, q = { x: s.x + Math.cos(a) * r, z: s.z + Math.sin(a) * r };
      if (!nearStart(q, 16) && free(q.x, q.z, 1.5) && roadPoint(q.x, q.z, 14)) return { ...s, ...q };
    }
    return s;
  };
  const addDef = d => { if (!d.start || !inB(d.start.x, d.start.z) || defs.some(o => o.id === d.id)) return; if (d.kind !== 'carrera') d.start = spread(d.start); defs.push(d); };

  // ── vecinos y frases
  const NAMES = ['Doña Encarna', 'Manolo el del bar', 'Rocío', 'Paco «el Rubio»', 'Mari Carmen', 'El Chiqui', 'Doña Remedios', 'Antonio el fontanero',
    'Lola la de la mercería', 'Curro', 'Pepi', 'Juanma', 'Doña Puri', 'Rafi', 'Tío Andrés', 'Conchi', 'Fali', 'Doña Angustias', 'Josemi', 'Maripaz'];
  const LOOKS = [{ shirt: 0x7a3b6b, hair: 0xcfcfcf }, { shirt: 0x2f6b8f }, { shirt: 0xc0392b, hair: 0x5a3a1a }, { shirt: 0x3d8a3a }, { shirt: 0xe0a020, hair: 0x222222 }, { shirt: 0x6b5b95, hair: 0xd8d8d8 }];
  const THANKS = ['¡Gracias, hijo!', '¡Qué rapidez, mi arma!', 'Espera, que te doy una propinilla... ¡ya se fue!', '¡Ole tú!', '¿Ya? Si no me había dado tiempo ni a quitarme la bata.',
    'Dile a tu madre que muchas gracias.', '¡Hombre, por fin!', 'Pasa y tómate un cafelito... ¿no? Bueno, otro día.', '¡Que Dios te lo pague! Porque yo no tengo suelto.'];
  const destReason = (p) => {
    const n = p.label; const k = p.k || '';
    if (k === 'pharmacy') return `A la ${n}, que se me ha acabao la pastilla de la tensión. Y la del azúcar. Y la otra.`;
    if (k === 'place_of_worship') return `A la iglesia, que hoy me toca poner las flores y como lleguen antes las de la calle de arriba, me las cambian.`;
    if (k === 'townhall') return `Al Ayuntamiento, que vengo a quejarme de la farola. Otra vez. Ya me conocen.`;
    if (k === 'theatre') return `Al teatro, que actúa el sobrino de mi cuñada y le prometí aplaudir la primera.`;
    if (k === 'community_centre') return `A la ${n}, que hay taller de sevillanas y yo no me lo pierdo ni con fiebre.`;
    if (k === 'school' || k === 'childcare') return `Al cole, que al niño se le ha olvidado el bocadillo. Otra vez. Como su padre.`;
    if (k === 'cafe' || k === 'bar' || k === 'restaurant') return `A ${n}, que sin mi desayuno no soy persona.`;
    if (/Parque|park/i.test(n + k)) return `Al ${n}, que he quedao con las amigas en el banco de siempre. El de la sombra.`;
    if (/Plaza/i.test(n)) return `A la ${n}, que allí se entera una de todo lo que pasa en el pueblo.`;
    if (k === 'bus_stop') return `A la parada del autobús, que me voy a Sevilla a ver escaparates.`;
    return `A ${n}, y no corras, que me mareo.`;
  };
  const QUIP_CRASH = ['¡Ay, la virgen!', '¡Que llevo la permanente recién hecha!', '¡Mi nieto conduce mejor y tiene doce años!', '¡Eso era un bordillo, criatura!', '¡Ozú, qué porrazo!', '¡Mira que se lo digo a tu madre!'];
  const QUIP_BRAKE = ['¡Frena con cariño, hombre!', '¡Que se me sale el corazón por la boca!', '¡Las lentejas que llevo en el táper, por Dios!', '¡Despacito, que no es la Feria!'];
  const QUIP_TURN = ['¡Que esto no es el Rocío, no hace falta correr!', '¡Ay, que me voy pa\' un lao!', '¡Agárrate, Catalina!'];
  const QUIP_PED = ['¡Que es la vecina del cuarto!', '¡Ay, que lo has atropellao! Bueno, se levanta... se levanta.'];

  // ── REPARTOS (a partir de POIs con nombre; más POIs → más repartos)
  const repartoKinds = [
    { k: ['townhall'], title: 'Cartas del Ayuntamiento', giver: 'Encarna, la de Registro', speed: 8.5, n: [4, 5], bonus: 1,
      intro: ['Niño, ¿tú tienes coche? Pues toma: notificaciones urgentes del padrón.', 'Bueno, urgentes... son del año pasado. Pero que lleguen hoy, que me miran mal.'] },
    { k: ['pharmacy'], title: 'Recetas de la farmacia', giver: 'La farmacéutica', speed: 9, n: [3, 4], bonus: 1.2,
      intro: ['Estas medicinas son para los mayores del barrio. Con cuidaíto.', 'Si alguno te ofrece magdalenas, di que sí: es de mala educación decir que no.'] },
    { k: ['cafe', 'bar', 'restaurant', 'fast_food'], title: 'Churros a domicilio', giver: 'El churrero', speed: 10.5, n: [3, 4], bonus: 1.4,
      intro: ['¡Churros calentitos para media calle!', 'Los churros fríos no los quiere nadie, así que corre, que se ponen como suela de zapato.'] },
    { k: ['bakery', 'convenience', 'supermarket'], title: 'El pan de la mañana', giver: 'La panadera', speed: 9.5, n: [4, 5], bonus: 1.2,
      intro: ['Que se me ha puesto malo el repartidor. Tú tienes cara de saber dónde vive todo el mundo.', 'Las teleras para los de la esquina, ¡y no te comas los picos!'] },
  ];
  {
    let cnt = 0;
    for (const rk of repartoKinds) for (const p of namedPois.filter(p => rk.k.includes(p.k)).slice(0, 2)) {
      if (cnt >= 5) break;
      const s = poiSpot(p); if (!s) continue;
      const dup = defs.some(o => o.title === rk.title);
      const title = rk.k[0] === 'pharmacy' ? (/^Farmacia/i.test(p.n) ? `Recetas de la ${p.n}` : `Recetas de la farmacia ${defs.some(o => o.title === 'Recetas de la farmacia de guardia') ? 'de la esquina' : 'de guardia'}`) : dup ? `${rk.title} (${p.n})` : rk.title;
      addDef({ id: 'reparto:' + slug(p.n), kind: 'reparto', title, giver: rk.k[0] === 'townhall' || rk.k[0] === 'pharmacy' ? rk.giver : `${rk.giver} · ${p.n}`, start: s, where: p.n,
        blurb: `Reparte a ${rk.n[0]}–${rk.n[1]} portales antes de que se acabe el tiempo. Cuanto antes, más propina.`, build: () => buildReparto(s, rk, p.n) });
      cnt++;
    }
    if (!cnt && HITO.ayto) addDef({ id: 'reparto:ayto', kind: 'reparto', title: 'Cartas del Ayuntamiento', giver: repartoKinds[0].giver, start: HITO.ayto, where: 'Ayuntamiento', blurb: 'Reparte notificaciones a varios portales.', build: () => buildReparto(HITO.ayto, repartoKinds[0], 'Ayuntamiento') });
  }
  function buildReparto(start, rk, where) {
    const n = rk.n[0] + Math.floor(Math.random() * (rk.n[1] - rk.n[0] + 1));
    const maxR = Math.min(H * 0.9, 330);
    const drops = [];
    for (let i = 0; i < n * 3 && drops.length < n; i++) { const s = randomAddr(start, 45, maxR, [start, ...drops], 45); if (s) drops.push(s); }
    if (!drops.length) return null;
    // ruta voraz para calcular el tiempo
    let L = 0, cur = start; const rest = drops.slice();
    while (rest.length) { rest.sort((a, b) => dist(cur, a) - dist(cur, b)); L += dist(cur, rest[0]) * 1.35; cur = rest.shift(); }
    const limit = Math.round(22 + L / rk.speed + drops.length * 3);
    return {
      limit, intro: rk.intro.map(t => [rk.giver, t]),
      objective: 'Entrega en todos los portales (en el orden que quieras)',
      stages: [{ pts: drops.map(d => ({ ...d, r: 5, icon: 'house', color: COL.reparto })), counter: 'Entregas' }],
      onPoint: (run, pt) => { toast(`<b>Entregado</b> · ${esc(pt.label)}<br><small>«${esc(pick(THANKS))}»</small>`); },
      reward: (run) => {
        const left = Math.max(0, run.limit - run.t), base = Math.round((15 + 8 * drops.length) * rk.bonus), tip = Math.round(left / run.limit * 45 * rk.bonus);
        return { money: base + tip, rep: 3 + (tip > 15 ? 2 : 0), rows: [['Entregas', `${drops.length}/${drops.length}`], ['Tiempo', fmtT(run.t)], ['Pago', `+${base} €`], ['Propina', `+${tip} €`, tip > 15 ? 'is-good' : '']],
          sub: tip > 25 ? '«¡Esto es un servicio y lo demás son tonterías!»' : tip > 8 ? '«Bien, bien. Sin prisa pero sin pausa.»' : '«Ha llegado... que no es poco.»' };
      },
      failText: `Se acabó el tiempo. En ${where} ya están diciendo que «el nuevo» es un poco parado.`,
    };
  }

  // ── TAXI DE PUEBLO
  const destinations = [...namedPois.filter(p => !['bus_stop'].includes(p.k)).map(p => ({ poi: p })), ...namedAreas.filter(a => /Plaza|Parque/i.test(a.n)).map(a => ({ area: a }))];
  const destSpot = d => d.poi ? poiSpot(d.poi) : areaSpot(d.area);
  {
    const starts = [];
    const colon = findArea(/Plaza de Col/i); if (colon) { const s = areaSpot(colon); if (s) starts.push({ s, where: 'Plaza de Colón' }); }
    for (const p of namedPois.filter(p => p.k === 'bus_stop').slice(0, 3)) { const s = poiSpot(p); if (s) starts.push({ s, where: 'la parada del autobús' }); }
    if (!starts.length && HITO.ayto) starts.push({ s: snapFree(HITO.ayto.x + 30, HITO.ayto.z) || HITO.ayto, where: 'la plaza' });
    const sel = []; for (const o of starts) if (sel.length < 3 && !sel.some(q => dist(q.s, o.s) < 120)) sel.push(o);
    sel.forEach((o, i) => addDef({ id: 'taxi:' + slug(o.where), kind: 'taxi', title: i ? `Taxi de pueblo (${o.where})` : 'Taxi de pueblo', giver: 'Centralita de la tienda', start: o.s, where: o.where, need: 'coche',
      blurb: 'Recoge a un vecino y llévalo a su destino. Cada frenazo y cada golpe le quitan comodidad (y propina).', build: () => buildTaxi(o.s) }));
  }
  function buildTaxi(start) {
    const pickup = randomAddr(start, 40, Math.min(260, H), [start], 30); if (!pickup) return null;
    const cands = shuffle(destinations.slice());
    let dest = null, dspot = null;
    for (const d of cands) { const s = destSpot(d); if (s && dist(s, pickup) > 140 && dist(s, pickup) < Math.min(520, H * 1.4)) { dest = d; dspot = s; break; } }
    if (!dspot) for (const d of cands) { const s = destSpot(d); if (s && dist(s, pickup) > 60) { dest = d; dspot = s; break; } }
    if (!dspot) return null;
    const who = pick(NAMES), look = pick(LOOKS);
    const fig = placeProp(makeNeighbor(look), pickup.x, pickup.z, start);
    const L = (dist(start, pickup) + dist(pickup, dspot)) * 1.35;
    const label = dspot.label;
    return {
      limit: Math.round(40 + L / 7.5), meter: { label: 'Comodidad', v: 100, color: '#3ddc84' }, delicate: true,
      intro: [['Centralita', `Ring, ring... «Que dice ${who} que si le puedes acercar. Está en ${pickup.label}.»`]],
      objective: `Recoge a ${who} en ${pickup.label}`,
      stages: [
        { pts: [{ ...pickup, r: 5, stop: true, icon: 'person', color: COL.taxi, obj: addProp(fig), needCar: true }], text: `Recoge a ${who} · para junto a la acera` },
        { pts: [{ ...dspot, r: 6, stop: true, icon: 'flag', color: COL.taxi, label }], text: `Lleva a ${who} a ${label}` },
      ],
      who,
      onStage: (run, i) => { if (i === 1) { dropProp(fig); sfx('coin', { pitch: 0.8 }); say(who, '¡Buenas! ' + destReason(dspot)); run.objective = `Lleva a ${who} a ${label}`; run.carrying = true; } },
      reward: (run) => {
        const c = run.meter.v, fare = Math.round(8 + L / 30), tip = Math.round(clamp((c - 40) / 60, 0, 1) * 25);
        const rep = c > 75 ? 4 : c > 45 ? 2 : -1;
        const sub = c > 85 ? `«${who}: ¡Qué gusto de viaje! Como en el AVE pero con más curvas.»` : c > 50 ? `«${who}: Bueno... he llegao enterita, que es lo importante.»` : `«${who}: La próxima vez me vengo andando. Y con el andador.»`;
        return { money: fare + tip, rep, rows: [['Comodidad', `${Math.round(c)} %`, c > 75 ? 'is-good' : c < 45 ? 'is-bad' : ''], ['Carrera', `+${fare} €`], ['Propina', `+${tip} €`]], sub };
      },
      failText: `${who} se ha bajado del coche. «Prefiero ir a pie, hijo, que llego antes y con todos los huesos.»`,
      cleanup: () => dropProp(fig),
    };
  }

  // ── CONTRARRELOJ POR CIRCUITO
  function streetNames(ids) {
    const lens = new Map();
    for (let i = 1; i < ids.length; i++) {
      const A = nodes[ids[i - 1]], B = nodes[ids[i]], L = dist(A, B);
      for (const n of A.names) if (B.names.has(n)) lens.set(n, (lens.get(n) || 0) + L);
    }
    return [...lens].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  }
  const short = n => n.replace(/^(Calle|Avenida de|Avenida|Plaza de|Plaza)\s+/i, '');
  function makeCircuit(cx, cz, R, K, seed) {
    const rnd = rng(seed), ids = [];
    for (let k = 0; k < K; k++) {
      const a = k / K * Math.PI * 2 + rnd() * 0.5, rr = R * (0.75 + 0.45 * rnd());
      const n = nearestNode(clamp(cx + Math.cos(a) * rr, -H + 10, H - 10), clamp(cz + Math.sin(a) * rr, -H + 10, H - 10));
      if (n >= 0 && !ids.includes(n)) ids.push(n);
    }
    if (ids.length < 3) return null;
    let path = [];
    for (let i = 0; i < ids.length; i++) { const seg = route(ids[i], ids[(i + 1) % ids.length]); if (!seg) return null; path.push(...(path.length ? seg.slice(1) : seg)); }
    const stack = []; for (const id of path) { if (stack.length >= 2 && stack[stack.length - 2] === id) stack.pop(); else if (stack[stack.length - 1] !== id) stack.push(id); }
    return stack;
  }
  function checkpointsOf(ids, every, loop) {
    const pts = ids.map(i => nodes[i]); const L = polyLen(pts);
    const out = []; let acc = 0, next = every;
    for (let i = 1; i < pts.length; i++) {
      const A = pts[i - 1], B = pts[i], l = dist(A, B);
      while (acc + l >= next && next < L - every * 0.6) { const t = (next - acc) / l; const p = { x: A.x + (B.x - A.x) * t, z: A.z + (B.z - A.z) * t }; out.push(snapFree(p.x, p.z, 0.8) || p); next += every; }
      acc += l;
    }
    const end = loop ? pts[0] : pts[pts.length - 1];
    out.push({ x: end.x, z: end.z, finish: true });
    return { cps: out, L, pts };
  }
  {
    const ctr = HITO.ayto || { x: 0, z: 0 };
    const specs = [{ key: 'centro', cx: ctr.x, cz: ctr.z, R: clamp(H * 0.28, 70, 140), K: 5, label: 'Vuelta al centro' },
      { key: 'pueblo', cx: 0, cz: 0, R: H * 0.62, K: 7, label: 'Gran Vuelta del Aljarafe' }];
    if (H > 600) for (const [sx, sz, nm] of [[-1, -1, 'noroeste'], [1, -1, 'noreste'], [-1, 1, 'suroeste'], [1, 1, 'sureste']]) specs.push({ key: nm, cx: sx * H * 0.5, cz: sz * H * 0.5, R: H * 0.25, K: 6, label: `Circuito del ${nm}` });
    for (const sp of specs) {
      const ids = makeCircuit(sp.cx, sp.cz, sp.R, sp.K, hashStr(sp.key + half));
      if (!ids || ids.length < 4) continue;
      const cp = checkpointsOf(ids, clamp(sp.R * 0.7, 70, 110), true);
      if (cp.L < 250 || cp.cps.length < 3) continue;
      const names = streetNames(ids).slice(0, 2).map(short);
      addRace('carrera:' + sp.key, sp.label, names.length ? `Por ${names.join(' y ')}` : '', cp, true);
    }
    // sprint por las calles principales: los dos nudos más alejados
    const big = nodes.map((n, i) => i).filter(i => inB(nodes[i].x, nodes[i].z) && nodes[i].adj.length && [...nodes[i].names].length).filter((_, k) => k % 2 === 0);
    let bi = -1, bj = -1, bd = 0;
    for (let a = 0; a < big.length; a++) for (let b = a + 1; b < big.length; b++) { const d = dist(nodes[big[a]], nodes[big[b]]); if (d > bd) { bd = d; bi = big[a]; bj = big[b]; } }
    if (bi >= 0) {
      const ids = route(bi, bj);
      if (ids && ids.length > 3) {
        const cp = checkpointsOf(ids, 95, false);
        const names = streetNames(ids); const main = names[0] ? short(names[0]) : 'el pueblo';
        if (cp.L > 300) addRace('carrera:sprint', `Sprint de ${main}`, `De punta a punta del pueblo`, cp, false);
      }
    }
  }
  function addRace(id, title, sub, cp, loop) {
    const L = cp.L;
    const medals = { oro: Math.round(L / 14.5 + 4), plata: Math.round(L / 11.5 + 6), bronce: Math.round(L / 9 + 8) };
    const start = snapFree(cp.pts[0].x, cp.pts[0].z, 0.8) || cp.pts[0];
    addDef({ id, kind: 'carrera', title, giver: 'Cronometrador del Club Ciclista', start, need: 'coche', medals, L, sub,
      blurb: `${sub ? sub + '. ' : ''}${fmtD(L)}${loop ? ' en circuito' : ''}, ${cp.cps.length} puntos de control. Oro ${fmtT(medals.oro)} · Plata ${fmtT(medals.plata)} · Bronce ${fmtT(medals.bronce)}.`,
      build: () => ({
        countUp: true, hold: true, path: cp.pts, maxT: medals.bronce * 2.2,
        intro: [['Cronometrador', pick(['Aquí no hay premio en metálico... bueno, un poco sí. Y la gloria, que es lo que cuenta.', 'Mi récord lo hice con un Seiscientos en el ochenta y tantos. A ver qué haces tú.', 'Respeta los pasos de cebra, que te estoy viendo.'])]],
        objective: 'Pasa por todos los puntos de control',
        stages: [{ seq: true, pts: cp.cps.map((c, i) => ({ ...c, r: 8, icon: c.finish ? 'flag' : null, color: c.finish ? 0xffffff : COL.carrera, label: c.finish ? 'Meta' : `Control ${i + 1}`, cp: true })), counter: 'Controles' }],
        reward: (run) => {
          const t = run.t, medal = t <= medals.oro ? 'oro' : t <= medals.plata ? 'plata' : t <= medals.bronce ? 'bronce' : null;
          const prev = state.best[id], rec = !prev || t < prev; if (rec) state.best[id] = +t.toFixed(2);
          const rank = { oro: 3, plata: 2, bronce: 1 }; if (medal && (rank[medal] > (rank[state.medal[id]] || 0))) state.medal[id] = medal;
          const money = (medal === 'oro' ? 60 : medal === 'plata' ? 35 : medal === 'bronce' ? 20 : 5) + (rec && prev ? 15 : 0);
          return { money, rep: medal === 'oro' ? 5 : medal ? 2 : 0, medal,
            rows: [['Tiempo', fmtT(t), 'is-big'], ['Récord', rec ? (prev ? `¡Nuevo! (antes ${fmtT(prev)})` : '¡Nuevo!') : fmtT(prev), rec ? 'is-good' : ''], ['Oro / Plata / Bronce', `${fmtT(medals.oro)} / ${fmtT(medals.plata)} / ${fmtT(medals.bronce)}`], ['Premio', `+${money} €`]],
            sub: medal === 'oro' ? '«¡Esto hay que contarlo en el bar!»' : medal ? '«Nada mal, nada mal.»' : '«Mi abuela con el carro de la compra hace mejor tiempo.»' };
        },
        failText: 'Demasiado lento. Hasta los caracoles de la feria te han adelantado.',
      }) });
  }

  // ── ENCARGOS SINGULARES (con guion)
  if (HITO.iglesia) {
    addDef({ id: 'encargo:campanas', kind: 'encargo', title: 'Las campanas de las doce', giver: 'Rafael, el sacristán', start: HITO.iglesia, once: true,
      blurb: 'Don Ignacio se ha liado de cháchara y quedan minutos para tocar las campanas. Ve a buscarlo y tráelo a la iglesia a tiempo.',
      build: () => {
        const cura = randomAddr(HITO.iglesia, 150, Math.min(320, H), [HITO.iglesia], 40); if (!cura) return null;
        const back = HITO.iglesia;
        const fig = placeProp(makeNeighbor({ shirt: 0x161616, pants: 0x161616, hair: 0x9a9a9a }), cura.x, cura.z, back);
        const L = dist(back, cura) * 2 * 1.35;
        return {
          limit: Math.round(25 + L / 8),
          intro: [['Rafael, el sacristán', '¡Menos mal que te veo! Que son menos diez y Don Ignacio sigue de palique en ' + cura.label + '.'],
            ['Rafael, el sacristán', 'Si a las doce no suenan las campanas, la Hermandad me cuelga del campanario a mí.'], ['Rafael, el sacristán', '¡Corre, que tú eres joven!']],
          objective: `Recoge a Don Ignacio en ${cura.label}`,
          stages: [{ pts: [{ ...cura, r: 5, icon: 'person', color: COL.encargo, obj: addProp(fig) }] },
            { pts: [{ ...back, r: 6, icon: 'bell', color: COL.encargo, label: 'Iglesia de Ntra. Sra. de la Estrella' }] }],
          onStage: (run, i) => { if (i === 1) { dropProp(fig); run.objective = 'Lleva a Don Ignacio a la iglesia'; say('Don Ignacio', '¿Ya es la hora? ¡Si estaba la conversación en lo mejor! Venga, venga, a la iglesia.'); say('Don Ignacio', 'Y no corras, hijo, que el Señor me espera pero el traumatólogo también.'); } },
          reward: (run) => {
            for (let i = 0; i < 4; i++) setTimeout(() => sfx('bell', { volume: 0.9, x: back.x, z: back.z }), i * 900);
            const left = run.limit - run.t;
            return { money: 70 + Math.round(left), rep: 8, rows: [['Tiempo', fmtT(run.t)], ['Margen', fmtT(left), 'is-good'], ['Donativo', `+${70 + Math.round(left)} €`]],
              sub: '«¡Talán, talán! Rafael: Que Dios te lo pague. Y si no, la Hermandad, que tiene más fondos.»' };
          },
          failText: 'Las doce y cuarto y ni una campanada. En el bar ya dicen que el reloj de la iglesia «va a su aire».',
          cleanup: () => dropProp(fig),
        };
      } });
  }
  if (HITO.ulloa) {
    addDef({ id: 'encargo:mosto', kind: 'encargo', title: 'El reparto del mosto', giver: 'Mari Ángeles, de la peña', start: HITO.ulloa, once: true,
      blurb: 'Recoge las garrafas de mosto en la bodega de Juanillo y repártelas sin romper ninguna. Cada golpe, una garrafa menos.',
      build: () => {
        // la bodega: el portal más alejado del centro (las bodegas, en las afueras)
        const far = shuffle(addresses.slice()).sort((a, b) => Math.hypot(...b.p) - Math.hypot(...a.p)).slice(0, 20);
        let bodega = null; for (const a of far) { const s = addrSpot(a); if (s && dist(s, HITO.ulloa) > 150) { bodega = s; break; } }
        if (!bodega) bodega = randomAddr(HITO.ulloa, 120, H, [], 0); if (!bodega) return null;
        const outs = [HITO.ulloa, HITO.luces, HITO.teatro, HITO.ayto].filter(Boolean).filter((p, i, a) => a.findIndex(q => dist(q, p) < 15) === i).slice(0, 3);
        const L = (dist(HITO.ulloa, bodega) + dist(bodega, outs[0]) + 120) * 1.35;
        return {
          limit: Math.round(50 + L / 7.5), meter: { label: 'Garrafas', v: 100, color: '#c47a2c', fmt: v => `${Math.ceil(v / 100 * 12)}/12` }, delicate: true,
          intro: [['Mari Ángeles', 'Para la convivencia de esta noche falta lo más importante: ¡el mosto!'], ['Mari Ángeles', `Juanillo lo tiene preparado en su bodega, en ${bodega.label}. Doce garrafas.`],
            ['Mari Ángeles', 'Y ojito con los baches: mosto derramado, mosto que no se bebe. Y eso es pecado en el Aljarafe.']],
          objective: `Recoge las garrafas en la bodega de Juanillo (${bodega.label})`,
          stages: [{ pts: [{ ...bodega, r: 5, stop: true, icon: 'jug', color: COL.encargo, label: 'Bodega de Juanillo' }] },
            { pts: outs.map(o => ({ ...o, r: 6, icon: 'jug', color: COL.encargo })), counter: 'Entregas' }],
          onStage: (run, i) => { if (i === 1) { run.objective = 'Reparte las garrafas (en cualquier orden)'; run.carrying = true; say('Juanillo', 'Doce garrafas del mejor mosto de la comarca. Si se rompe una, no me lo cuentes, que lloro.'); } },
          onPoint: (run, pt) => { if (run.si === 1) toast(`<b>Garrafas entregadas</b> · ${esc(pt.label)}<br><small>«¡Esto ya huele a fiesta!»</small>`); },
          reward: (run) => {
            const g = Math.ceil(run.meter.v / 100 * 12);
            return { money: 30 + g * 6, rep: g >= 10 ? 7 : 4, rows: [['Garrafas enteras', `${g}/12`, g >= 10 ? 'is-good' : ''], ['Tiempo', fmtT(run.t)], ['Pago', `+${30 + g * 6} €`]],
              sub: g === 12 ? '«¡Ni una gota perdida! Tú vienes a la convivencia, que te lo has ganao.»' : '«Alguna se ha quedao por el camino... pero la fiesta se salva.»' };
          },
          failText: 'Ha llegado más mosto al asfalto que a la fiesta. Las hormigas del pueblo te lo agradecen.',
          meterFail: 'Se han roto todas las garrafas.',
        };
      } });
  }
  if (plazaAnd || moreras) {
    const area = plazaAnd || moreras;
    const st0 = areaSpot(area);
    addDef({ id: 'encargo:naranjas', kind: 'encargo', title: 'Las naranjas de la abuela', giver: 'La abuela Carmen', start: st0, once: true,
      blurb: 'La abuela Carmen necesita naranjas amargas de la plaza para su mermelada. Recoge cinco y llévaselas antes de la siesta.',
      build: () => {
        const areas = [plazaAnd, moreras].filter(Boolean);
        let pts = []; for (const a of areas) pts.push(...randomInArea(a, 4, 7));
        pts = shuffle(pts).slice(0, 5); if (pts.length < 3) return null;
        const calleIglesia = addresses.filter(a => /Calle Iglesia/i.test(a.s));
        let casa = null; for (const a of shuffle(calleIglesia.slice())) { const s = addrSpot(a); if (s && dist(s, st0) > 50) { casa = s; break; } }
        if (!casa) casa = randomAddr(st0, 60, 220, [], 0); if (!casa) return null;
        const oranges = pts.map(p => addProp(placeProp(makeOrange(), p.x, p.z)));
        oranges.forEach(o => { o.position.y += 0.3; o.userData.y0 = o.position.y; });
        return {
          limit: Math.round(70 + pts.length * 12 + dist(st0, casa) / 3),
          intro: [['La abuela Carmen', 'Ay, hijo, ¿me haces un favor? Que voy a hacer mermelada y me faltan naranjas.'], ['La abuela Carmen', 'De las amargas, de los naranjos de la plaza. Las del súper no valen, que saben a plástico.'],
            ['La abuela Carmen', `Cinco, que yo vivo en ${casa.label}. Y date prisa, que a las cuatro me echo la siesta y no abro ni al cartero.`]],
          objective: 'Recoge las naranjas amargas de la plaza',
          stages: [{ pts: pts.map((p, i) => ({ ...p, r: 2.6, icon: 'orange', color: COL.pick, label: 'Naranja amarga', obj: oranges[i], small: true })), counter: 'Naranjas' },
            { pts: [{ ...casa, r: 5, icon: 'house', color: COL.encargo }] }],
          onPoint: (run, pt) => { if (pt.obj) dropProp(pt.obj); if (run.si === 0) { sfx('coin', { pitch: 1.3 }); } },
          onStage: (run, i) => { if (i === 1) { run.objective = `Lleva las naranjas a la abuela (${casa.label})`; say('Tú', '(Huelen a azahar y a domingo. Normal que la abuela las quiera.)'); } },
          reward: (run) => ({ money: 45, rep: 6, rows: [['Naranjas', `${pts.length}/${pts.length}`], ['Tiempo', fmtT(run.t)], ['Pago', '+45 €'], ['Extra', 'Un tarro de mermelada', 'is-good']],
            sub: '«La abuela Carmen: ¡Qué niño más apañao! Llévate un tarro, que es pa\' chuparse los dedos.»' }),
          failText: 'La abuela Carmen ya se ha echado la siesta. Se oyen los ronquidos desde la calle.',
          cleanup: () => oranges.forEach(dropProp),
        };
      } });
  }
  if (HITO.iglesia) {
    addDef({ id: 'encargo:procesion', kind: 'encargo', title: 'La procesión sin costaleros', giver: 'El capataz', start: snapFree(HITO.iglesia.x - 6, HITO.iglesia.z + 4) || HITO.iglesia, need: 'pie', once: true,
      blurb: 'Los costaleros están en una boda en el pueblo de al lado. Lleva el paso tú solo, andando y con solemnidad: si corres, se tambalea.',
      build: () => {
        const via = [HITO.iglesia, plazaAnd ? areaSpot(plazaAnd) : null, HITO.ayto, HITO.iglesia].filter(Boolean);
        let ids = []; for (let i = 1; i < via.length; i++) { const r = route(nearestNode(via[i - 1].x, via[i - 1].z), nearestNode(via[i].x, via[i].z)); if (r) ids.push(...(ids.length ? r.slice(1) : r)); }
        if (ids.length < 3) return null;
        const cp = checkpointsOf(ids, 45, true);
        const paso = makePaso(); addProp(paso);
        const lines = ['¡Al cielo con ella!', '¡Valiente!', '¡Esa es la Estrella del Aljarafe!', '¡Más despacito, que la gente quiere verla!', '¡Guapa, guapa y guapa!', '¡Y ahora, pa\'trás... no, no, pa\'lante!'];
        return {
          limit: Math.round(60 + cp.L / 1.6), meter: { label: 'Solemnidad', v: 100, color: '#b28ae6' }, path: cp.pts, paso,
          intro: [['El capataz', 'Los veinticuatro costaleros, ¡en una boda en Bormujos! ¡Todos!'], ['El capataz', 'La Virgen no se puede quedar sin salir. Así que la llevas tú.'],
            ['El capataz', 'Andando, ¿eh? Nada de correr. Que esto es una procesión, no la San Silvestre.']],
          objective: 'Recorre el itinerario andando (sin correr)',
          stages: [{ seq: true, pts: cp.cps.map((c, i) => ({ ...c, r: 4.5, color: COL.encargo, icon: c.finish ? 'star' : null, label: c.finish ? 'Vuelta al templo' : `Parada ${i + 1}`, cp: true })), counter: 'Paradas' }],
          onPoint: (run, pt) => { if (!pt.finish) say('Una vecina', pick(lines)); },
          tick: (run, dt) => {
            if (st.mode !== 'pie') { run.failNow = '¡Con el coche no se lleva un paso, hombre! El capataz se ha desmayado.'; return; }
            const v = st.speed;
            if (v > 3.0) { run.meter.v -= dt * (8 + (v - 3) * 4); if (!run.warned || T.value - run.warned > 4) { run.warned = T.value; sayNow('El capataz', pick(['¡Despacio, que se nos cae!', '¡Esto no es una carrera!', '¡Poquito a poco, valiente!'])); } }
            else run.meter.v = Math.min(100, run.meter.v + dt * 3);
            const s = ppos(), y = hy(s.x, s.z);
            paso.position.set(s.x, y + 2.05, s.z); paso.rotation.y = -st.heading;
            paso.rotation.z = Math.sin(T.value * 2.2) * 0.04 + (v > 3 ? Math.sin(T.value * 11) * 0.12 : 0);
          },
          reward: (run) => {
            setTimeout(() => sfx('bell', { volume: 0.8, x: HITO.iglesia.x, z: HITO.iglesia.z }), 300);
            const m = Math.round(run.meter.v);
            return { money: 60, rep: m > 80 ? 12 : 8, rows: [['Solemnidad', `${m} %`, m > 80 ? 'is-good' : ''], ['Tiempo', fmtT(run.t)], ['Pago', '+60 €']],
              sub: '«El capataz: ¡Así se anda! El año que viene, tú de capataz y yo a la boda.»' };
          },
          failText: 'El paso se ha tambaleado tanto que la Virgen casi sale volando. El capataz necesita una tila.',
          meterFail: '¡El paso se ha ido al suelo! Bueno... casi.',
          cleanup: () => dropProp(paso),
        };
      } });
  }
  if (HITO.ayto) {
    addDef({ id: 'encargo:gato', kind: 'encargo', title: 'Bigotes se ha escapado', giver: 'La alcaldesa', start: snapFree(HITO.ayto.x + 8, HITO.ayto.z + 6) || HITO.ayto, once: true,
      blurb: 'El gato del Ayuntamiento se ha perdido. Nada de flecha: guíate por «frío» y «caliente» y sigue los maullidos.',
      build: () => {
        const parks = namedAreas.filter(a => /Parque|Plaza/i.test(a.n) && dist(a.c, HITO.ayto) < Math.min(320, H));
        let spot = null;
        for (let t = 0; t < 6 && !spot; t++) {
          if (parks.length && Math.random() < 0.5) { const p = randomInArea(pick(parks), 1)[0]; if (p && dist(p, HITO.ayto) > 70) spot = p; }
          else spot = randomAddr(HITO.ayto, 90, Math.min(260, H), [], 0);
        }
        if (!spot) return null;
        const cat = addProp(placeProp(makeCat(), spot.x, spot.z, HITO.ayto));
        return {
          limit: 150, hot: true,
          intro: [['La alcaldesa', '¡Bigotes se ha escapado! El gato del Ayuntamiento, el que duerme en el sillón del Pleno.'], ['La alcaldesa', 'Tiene más antigüedad que medio funcionariado. Sin él no se aprueba nada.'],
            ['La alcaldesa', 'Escucha los maullidos y fíjate: cuanto más «caliente», más cerca.']],
          objective: 'Encuentra a Bigotes (frío / caliente)',
          stages: [{ pts: [{ ...spot, r: 3.2, hidden: true, label: 'Bigotes', obj: cat }] }],
          tick: (run, dt) => {
            const p = ppos(), d = dist(p, spot);
            run.heat = d < 25 ? '¡Te quemas!' : d < 60 ? 'Caliente' : d < 120 ? 'Templado' : d < 200 ? 'Frío' : 'Helado';
            run.heatK = clamp(1 - d / 220, 0, 1);
            run.meowT = (run.meowT ?? 2) - dt;
            if (run.meowT <= 0) { run.meowT = 5; sfx('coin', { x: spot.x, z: spot.z, pitch: 2.2, volume: 0.35 }); }
            cat.userData.tail.rotation.z = Math.sin(T.value * 5) * 0.5;
          },
          reward: (run) => ({ money: 50 + Math.round(run.limit - run.t) / 2 | 0, rep: 6, rows: [['Tiempo', fmtT(run.t)], ['Recompensa', `+${50 + Math.round(run.limit - run.t) / 2 | 0} €`]],
            sub: '«La alcaldesa: ¡Bigotes! Ya podemos celebrar el Pleno. Tú tienes una calle con tu nombre... bueno, un callejón.»' }),
          failText: 'Bigotes sigue desaparecido. El Pleno se aplaza «por motivos felinos».',
          cleanup: () => dropProp(cat),
        };
      } });
  }

  // ════════════════════════════════════════════════════ marcadores de inicio
  for (const d of defs) {
    d.marker = makeMarker({ x: d.start.x, z: d.start.z, r: 2.8, ring: 2.5, color: COL[d.kind], icon: ICON_OF[d.kind], height: 16, iconY: 3.0, iconSize: 1.6 });
    d.armed = true;
  }

  buildTiles();

  // ════════════════════════════════════════════════════ motor de encargos
  let active = null, gpsDef = null, npcHooked = false, lastPen = -9;

  function startMission(id) {
    const d = defs.find(o => o.id === id); if (!d) return false;
    if (active) abort(true);
    let spec = null; try { spec = d.build(); } catch (e) { console.warn('missions: build', id, e); }
    if (!spec) { toast('Este encargo no está disponible ahora mismo.'); return false; }
    active = { def: d, ...spec, si: 0, t: 0, phase: 'countdown', cd: 3.6, cdShown: 4, markers: [], hit0: 0, brakeT: 0, quipT: 0, hold: spec.hold ? { ...ppos(), h: st.car.heading } : null };
    active.stages.forEach(s => s.pts.forEach(p => { p.done = false; }));
    gpsDef = null;
    for (const o of defs) o.marker.visible = false;
    for (const [who, txt] of spec.intro || []) say(who, txt);
    toast(`<span class="ms-tag ms-tag-${d.kind}">${KIND_NAME[d.kind]}</span> <b>${esc(d.title)}</b>`);
    sfx('checkpoint', { pitch: 0.8 });
    buildStageMarkers();
    renderJournal();
    return true;
  }
  function activePts() {
    if (!active) return [];
    const s = active.stages[active.si]; if (!s) return [];
    const left = s.pts.filter(p => !p.done);
    return s.seq ? left.slice(0, 1) : left;
  }
  function buildStageMarkers() {
    for (const m of active.markers) disposeMarker(m); active.markers = [];
    const s = active.stages[active.si]; if (!s) return;
    s.pts.forEach((p, i) => {
      p.marker = null;
      if (p.hidden || p.done) return;
      if (s.seq && i > s.pts.findIndex(q => !q.done) + 1) return;
      p.marker = makeMarker({ x: p.x, z: p.z, r: p.r, ring: p.cp ? p.r : Math.min(p.r, p.small ? 1.4 : 2.6), color: p.color ?? COL[active.def.kind], icon: p.icon === undefined ? 'house' : p.icon,
        height: p.small ? 5 : p.cp ? 20 : 16, iconY: p.small ? 1.8 : 3.0, iconSize: p.small ? 1.0 : 1.6 });
      active.markers.push(p.marker);
    });
  }
  function end(ok, reason) {
    const run = active; if (!run) return;
    active = null;
    for (const m of run.markers) disposeMarker(m);
    try { run.cleanup?.(); } catch { /* nada */ }
    for (const s of run.stages) for (const p of s.pts) if (p.obj) dropProp(p.obj);
    crumbs.count = 0; arrow.visible = false;
    const d = run.def;
    if (ok) {
      let r = null; try { r = run.reward(run); } catch (e) { console.warn(e); r = { money: 10, rep: 1 }; }
      const first = !state.done[d.id];
      let money = r.money | 0, rep = r.rep | 0;
      if (d.once && !first) { money = Math.round(money * 0.5); rep = Math.min(rep, 2); }
      state.money += money; state.rep += rep; state.done[d.id] = (state.done[d.id] || 0) + 1;
      const rows = (r.rows || []).slice(); rows.push(['Reputación', `${rep >= 0 ? '+' : ''}${rep}`, rep > 0 ? 'is-good' : rep < 0 ? 'is-bad' : '']);
      if (d.once && !first) rows.push(['Repetición', 'paga a medias', '']);
      showResult(true, d.title, r.sub, rows, r.medal);
      sfx('success'); flash('#7dffb0');
      bigText(d.kind === 'carrera' ? '¡Meta!' : '¡Hecho!', 'is-ok');
    } else {
      state.rep = state.rep - 1;
      showResult(false, d.title, reason || run.failText, [['Reputación', '-1', 'is-bad']]);
      sfx('fail'); flash('#ff5a5a');
    }
    for (const o of defs) { o.marker.visible = true; o.armed = dist(ppos(), o.start) > o.marker.userData.r + 2; }
    save(); bumpStatus(); renderJournal();
    dq.length = 0; dCur = null; dialogEl.classList.add('is-off');
  }
  function abort(silent) {
    if (!active) return false;
    if (silent) { const run = active; active = null; for (const m of run.markers) disposeMarker(m); try { run.cleanup?.(); } catch { /* nada */ } for (const s of run.stages) for (const p of s.pts) if (p.obj) dropProp(p.obj); for (const o of defs) { o.marker.visible = true; o.armed = false; } return true; }
    end(false, 'Has abandonado el encargo. «Bueno, ya si eso otro día», dicen en el pueblo.');
    return true;
  }
  function reachPoint(p) {
    const run = active; p.done = true;
    if (p.marker) { disposeMarker(p.marker); run.markers = run.markers.filter(m => m !== p.marker); p.marker = null; }
    const s = run.stages[run.si], left = s.pts.filter(q => !q.done).length;
    sfx('checkpoint', { pitch: 1 + (s.pts.length - left) * 0.06, volume: 0.9 });
    flash(p.finish ? '#ffffff' : '#' + (p.color ?? COL[run.def.kind]).toString(16).padStart(6, '0'));
    try { run.onPoint?.(run, p); } catch (e) { console.warn(e); }
    if (p.cp && !p.finish) bigText(`${s.pts.length - left}/${s.pts.length}`, 'is-small');
    if (!left) {
      run.si++;
      if (run.si >= run.stages.length) { end(true); return; }
      try { run.onStage?.(run, run.si); } catch (e) { console.warn(e); }
      buildStageMarkers();
    } else if (s.seq) buildStageMarkers();
  }
  function penalize(amount, quips) {
    const run = active; if (!run?.meter || !run.delicate || run.phase !== 'run') return;
    if (run.stages[0]?.pts[0]?.needCar && !run.carrying) return;
    if (run.def.id === 'encargo:mosto' && !run.carrying) return;
    run.meter.v = Math.max(0, run.meter.v - amount);
    trackEl.classList.remove('is-hurt'); void trackEl.offsetWidth; trackEl.classList.add('is-hurt');
    if (quips && T.value - run.quipT > 2.5) { run.quipT = T.value; sayNow(run.who || 'Pasajero', pick(quips)); }
  }
  function hookNpc() {
    if (npcHooked || !ctx.npc?.on) return; npcHooked = true;
    try {
      ctx.npc.on('crash', ev => {
        const p = ppos(); if (st.mode !== 'coche' || (ev && Math.hypot((ev.x ?? p.x) - p.x, (ev.z ?? p.z) - p.z) > 9)) return;
        penalize(clamp((ev?.speed || 4) * 3, 8, 30), active?.def.id === 'encargo:mosto' ? ['¡Crac! Eso ha sonado a garrafa...'] : QUIP_CRASH);
        if (T.value - lastPen > 3) { lastPen = T.value; state.rep -= 1; toast('<b>Golpe con un vecino</b> · Reputación -1', 'is-bad'); save(); }
      });
      ctx.npc.on('pedHit', ev => {
        if (T.value - lastPen < 2) return; lastPen = T.value;
        if (!ctx.policia) {      // con Policía Local activa, la multa la pone ella (no se cobra dos veces)
          state.money = Math.max(0, state.money - 15); state.rep -= 3;
          toast('<b>Multa de la Policía Local</b> · -15 € · Rep. -3<br><small>«¡Que por aquí pasan las abuelas, hombre!»</small>', 'is-bad');
        }
        penalize(25, QUIP_PED); save(); bumpStatus();
      });
    } catch (e) { console.warn('missions: npc', e); }
  }

  function updateActive(dt) {
    const run = active, p = ppos();
    if (run.phase === 'countdown') {
      run.cd -= dt;
      const n = Math.ceil(run.cd);
      if (n < run.cdShown && n <= 3 && n >= 1) { run.cdShown = n; bigText(String(n)); sfx('checkpoint', { pitch: 0.7, volume: 0.7 }); }
      if (run.hold && st.mode === 'coche') { const c = st.car; c.x = run.hold.x; c.z = run.hold.z; c.speed = 0; c.vl = 0; }
      if (run.cd <= 0) { run.phase = 'run'; bigText('¡Vamos!', 'is-go'); sfx('checkpoint', { pitch: 1.5 }); }
      return;
    }
    run.t += dt;
    try { run.tick?.(run, dt); } catch (e) { console.warn(e); }
    if (run.failNow) { end(false, run.failNow); return; }
    // sensores de conducción (comodidad / garrafas)
    if (run.meter && run.delicate && st.mode === 'coche') {
      const c = st.car;
      if (c.hit > 1.6 && c.hit > run.hit0 + 0.8) penalize(clamp(c.hit * 3.2, 6, 30), run.def.id === 'encargo:mosto' ? ['¡Crac! Eso ha sonado a garrafa...', '¡Que se derrama el mosto!'] : QUIP_CRASH);
      run.hit0 = c.hit;
      if ((c.accLong || 0) < -11.5 && Math.abs(c.speed) > 2) { run.brakeT += dt; if (run.brakeT > 0.25) { run.brakeT = -0.8; penalize(6, run.def.id === 'encargo:mosto' ? ['¡Las garrafas, que van sueltas!'] : QUIP_BRAKE); } } else run.brakeT = Math.min(0, run.brakeT + dt);
      const lat = Math.abs(c.speed * (c.yawRate || 0));
      if (lat > 9) { penalize(dt * 6, null); if (T.value - run.quipT > 5 && lat > 11) { run.quipT = T.value; sayNow(run.who || 'Pasajero', pick(QUIP_TURN)); } }
    }
    if (run.meter && run.meter.v <= 0) { end(false, run.meterFail || run.failText); return; }
    if (run.limit && !run.countUp && run.t >= run.limit) { end(false, run.failText); return; }
    if (run.maxT && run.t > run.maxT) { end(false, run.failText); return; }
    // ¿has llegado?
    let hint = '';
    for (const q of activePts()) {
      const d = dist(p, q);
      if (d < q.r) {
        if (q.needCar && st.mode !== 'coche') { hint = 'Ven con el coche: así no se monta nadie (F junto al coche)'; continue; }
        if (q.stop && st.speed > 3) { hint = 'Para aquí para recoger / descargar'; continue; }
        reachPoint(q); if (!active) return;
      }
    }
    setPrompt(hint);
    // animación de figurantes
    for (const s of run.stages) for (const q of s.pts) if (q.obj && !q.done) {
      if (q.obj.userData.wave !== undefined) { try { animatePerson(q.obj, dt, 0); } catch { /* sin animación */ } q.obj.rotation.y = -Math.atan2(p.x - q.x, -(p.z - q.z)); }
      if (q.obj.userData.bob) q.obj.position.y = q.obj.userData.y0 + Math.sin(T.value * 3 + q.x) * 0.12;
    }
  }

  // inicio por proximidad
  function updateStarts() {
    const p = ppos();
    let hint = '';
    for (const d of defs) {
      const dd = dist(p, d.start), r = d.marker.userData.r;
      d.marker.visible = dd < 900;
      if (dd > r + 2) { d.armed = true; continue; }
      if (dd > r || !d.armed) continue;
      if (d.need === 'coche' && st.mode !== 'coche') { hint = `«${d.title}»: necesitas el coche (pulsa F junto a él)`; continue; }
      if (d.need === 'pie' && st.mode !== 'pie') { hint = `«${d.title}»: bájate del coche (F), que esto se hace andando`; continue; }
      d.armed = false; startMission(d.id); return;
    }
    setPrompt(hint);
  }
  let promptTxt = null;
  function setPrompt(t) { if (t === promptTxt) return; promptTxt = t; promptEl.textContent = t; promptEl.classList.toggle('is-off', !t); }

  // ════════════════════════════════════════════════════ seguimiento (panel, flecha, etiqueta)
  function currentTarget() {
    if (active) {
      if (active.phase === 'countdown' && active.hold) return activePts()[0] || null;
      const pts = activePts().filter(q => !q.hidden); if (!pts.length) return null;
      const p = ppos(); return pts.reduce((a, b) => dist(p, a) < dist(p, b) ? a : b);
    }
    if (gpsDef) return { x: gpsDef.start.x, z: gpsDef.start.z, label: gpsDef.title };
    return null;
  }
  let trackHtml = '';
  function renderTrack() {
    const run = active;
    if (!run) { if (trackHtml) { trackHtml = ''; trackEl.classList.add('is-off'); } return; }
    const s = run.stages[run.si], tot = s?.pts.length || 0, got = s ? s.pts.filter(q => q.done).length : 0;
    let time = '', timeCls = '';
    if (run.countUp) time = fmtT(run.t);
    else if (run.limit) { const left = run.limit - run.t; time = fmtT(left); if (left < 10) timeCls = 'is-alarm'; else if (left < 20) timeCls = 'is-warn'; }
    let med = '';
    if (run.def.medals) { const m = run.def.medals, t = run.t; const nm = t <= m.oro ? ['oro', m.oro] : t <= m.plata ? ['plata', m.plata] : t <= m.bronce ? ['bronce', m.bronce] : null; med = nm ? `<span class="ms-pill ms-medal-${nm[0]}">${nm[0]} ${fmtT(nm[1] - t)}</span>` : '<span class="ms-pill">sin medalla</span>'; }
    const meter = run.meter ? `<div class="ms-meter"><span>${esc(run.meter.label)}</span><div class="ms-bar"><i style="width:${run.meter.v.toFixed(1)}%;background:${run.meter.color}"></i></div><b>${run.meter.fmt ? run.meter.fmt(run.meter.v) : Math.round(run.meter.v) + ' %'}</b></div>` : '';
    const heat = run.hot && run.heat ? `<div class="ms-heat" style="--k:${run.heatK.toFixed(2)}">${esc(run.heat)}</div>` : '';
    const html = `<div class="ms-tr-head"><span class="ms-tag ms-tag-${run.def.kind}">${KIND_NAME[run.def.kind]}</span><span class="ms-tr-title">${esc(run.def.title)}</span></div>` +
      `<div class="ms-tr-obj">${esc(run.phase === 'countdown' ? 'Preparado…' : (s?.text && run.si > 0 ? s.text : run.objective || ''))}</div>` +
      `<div class="ms-tr-row">${time ? `<span class="ms-time ${timeCls}">${time}</span>` : ''}${tot > 1 ? `<span class="ms-pill">${esc(s.counter || 'Puntos')} ${got}/${tot}</span>` : ''}${med}</div>` + meter + heat;
    if (html !== trackHtml) { trackHtml = html; trackEl.innerHTML = html; trackEl.classList.remove('is-off'); }
  }
  const _p = new THREE.Vector3();
  function updateGuide(dt) {
    const tgt = currentTarget(), p = ppos();
    if (!tgt) { arrow.visible = false; labelEl.classList.add('is-off'); updateCrumbs(null); return; }
    const dx = tgt.x - p.x, dz = tgt.z - p.z, d = Math.hypot(dx, dz);
    const y = (st.mode === 'coche' ? st.car.y || hy(p.x, p.z) : hy(p.x, p.z)) + (st.mode === 'coche' ? 2.9 : 2.5) + (active?.paso ? 1.4 : 0);
    arrow.visible = d > 6;
    arrow.position.set(p.x, y + Math.sin(T.value * 3) * 0.08, p.z);
    arrow.rotation.set(0.75, -Math.atan2(dx, -dz), 0, 'YXZ');   // inclinada hacia la cámara para que se lea
    if (!active?.hot) updateCrumbs(tgt, dt); else updateCrumbs(null);
    // etiqueta en pantalla (se pega al borde si el objetivo queda fuera)
    _p.set(tgt.x, hy(tgt.x, tgt.z) + 3, tgt.z).project(camera);
    const W = innerWidth, Hh = innerHeight, behind = _p.z > 1;
    let sx = (_p.x * 0.5 + 0.5) * W, sy = (-_p.y * 0.5 + 0.5) * Hh;
    if (behind) { sx = W - sx; sy = Hh - sy; }
    const mx = 70, my = 135, off = behind || sx < mx || sx > W - mx || sy < my || sy > Hh - my;
    if (off) {
      const cx = W / 2, cy = Hh / 2; let vx = sx - cx, vy = sy - cy; if (behind && vy < 1) vy = Math.max(vy, Hh * 0.1);
      const k = Math.min((W / 2 - mx) / Math.abs(vx || 1e-6), (Hh / 2 - my) / Math.abs(vy || 1e-6));
      sx = cx + vx * k; sy = cy + vy * k;
      labelArrow.style.transform = `rotate(${Math.atan2(vy, vx)}rad)`;
    }
    const isR = off && sx > W * 0.66, isL = off && sx < W * 0.34;
    labelEl.classList.toggle('is-edge', off);
    labelEl.classList.toggle('is-r', isR); labelEl.classList.toggle('is-l', isL);
    const txt = `${tgt.label ? esc(tgt.label) + ' · ' : ''}<b>${fmtD(d)}</b>`;
    if (labelTxt._t !== txt) { labelTxt._t = txt; labelTxt.innerHTML = txt; labelTxt._w = labelTxt.offsetWidth || labelTxt._w || 160; }
    // que no se monte sobre el diálogo, el minimapa, los paneles…: se desplaza en vertical
    [sx, sy] = avoidObstacles(sx, sy, off, isR, isL, labelTxt._w || 160);
    labelEl.style.transform = `translate(${sx.toFixed(0)}px, ${sy.toFixed(0)}px)`;
    labelEl.classList.remove('is-off');
  }
  const labelArrow = labelEl.querySelector('.ms-target-arrow'), labelTxt = labelEl.querySelector('.ms-target-txt');
  // caja que ocupa la etiqueta (con su flecha) para un ancla (sx, sy), según cómo se pinta en CSS
  function labelBox(sx, sy, edge, isR, isL, w) {
    const h = 22;
    if (!edge) return [sx - w / 2, sy - 8 - h, w, h];
    if (isR) return [sx - 18 - w, sy - Math.max(h, 24) / 2, w + 30, 24];
    if (isL) return [sx - 12, sy - 12, w + 30, 24];
    return [sx - Math.max(w, 24) / 2, sy - 12, Math.max(w, 24), h + 30];
  }
  // Busca el desplazamiento vertical más pequeño que deja la etiqueta libre de obstáculos
  // (candidatos: justo encima o debajo de cada obstáculo con el que choca, en cadena).
  function avoidObstacles(sx, sy, edge, isR, isL, w) {
    const Hh = innerHeight, Wd = innerWidth, M = 6;
    const hitAt = (x, y) => {
      const [bx, by, bw, bh] = labelBox(x, y, edge, isR, isL, w);
      if (by < 4 || by + bh > Hh - 4 || bx < 4 || bx + bw > Wd - 4) return { off: true };
      return obstacles.find(o => bx < o.r + M && bx + bw > o.l - M && by < o.b + M && by + bh > o.t - M) || null;
    };
    {   // primero, dentro de la pantalla
      const [bx, by, bw, bh] = labelBox(sx, sy, edge, isR, isL, w);
      if (bx < 4) sx += 4 - bx; else if (bx + bw > Wd - 4) sx -= bx + bw - (Wd - 4);
      if (by < 4) sy += 4 - by; else if (by + bh > Hh - 4) sy -= by + bh - (Hh - 4);
    }
    const first = hitAt(sx, sy);
    if (!first || first.off) return [sx, sy];
    const tried = new Set(), queue = [sy];
    let best = null;
    for (let n = 0; n < 24 && queue.length; n++) {
      const y = queue.shift(), key = Math.round(y);
      if (tried.has(key)) continue; tried.add(key);
      const h = hitAt(sx, y);
      if (!h) { if (best === null || Math.abs(y - sy) < Math.abs(best - sy)) best = y; continue; }
      if (h.off) continue;
      const [, by, , bh] = labelBox(sx, y, edge, isR, isL, w);
      queue.push(y + (h.t - M - 1 - (by + bh)), y + (h.b + M + 1 - by));
    }
    if (best !== null) return [sx, best];
    // sin hueco vertical: hacia el centro de la pantalla, en horizontal
    for (let dx = 40; dx < Wd / 2; dx += 40) for (const x of [sx + dx, sx - dx]) if (!hitAt(x, sy)) return [x, sy];
    return [sx, sy];
  }

  // ════════════════════════════════════════════════════ maquetación: diálogo, indicación y obstáculos
  // Se mide la interfaz (HUD incluido) cada 0,25 s: así nada se solapa a ningún tamaño de ventana.
  let obstacles = [];
  const rectOf = (e) => {
    if (!e || e.classList.contains('is-off') || e.classList.contains('is-hidden')) return null;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null;
  };
  function layoutUI() {
    const W = innerWidth, Hh = innerHeight;
    const q = (s) => document.querySelector(s);
    const mm = rectOf(q('.hud-minimap')), rc = rectOf(q('.hud-right'));
    const L = mm ? mm.r + 12 : 12, R = rc ? rc.l - 12 : W - 12;
    const WANT = 560, MIN = 320;
    let w, cx, bottom = 18;
    const sym = 2 * Math.min(W / 2 - L, R - W / 2);
    if (sym >= MIN) { w = Math.min(WANT, sym); cx = W / 2; }
    else if (R - L >= MIN) { w = Math.min(WANT, R - L); cx = (L + R) / 2; }
    else {   // no cabe entre minimapa y panel derecho: por encima de ambos
      w = Math.min(WANT, W - 24); cx = W / 2;
      bottom = Math.max(mm ? Hh - mm.t : 0, rc ? Hh - rc.t : 0) + 10;
    }
    dialogEl.style.width = `${Math.round(w)}px`; dialogEl.style.left = `${Math.round(cx)}px`; dialogEl.style.bottom = `${bottom}px`;
    const dlgOn = !dialogEl.classList.contains('is-off');
    const pb = dlgOn ? bottom + dialogEl.offsetHeight + 16 : bottom + 8;
    promptEl.style.left = `${Math.round(cx)}px`; promptEl.style.bottom = `${Math.round(pb)}px`;
    promptEl.style.maxWidth = `${Math.round(Math.max(w, Math.min(W - 24, R - L)))}px`;
    // avisos: que no bajen hasta el panel derecho
    const tt = toastsEl.getBoundingClientRect().top, lim = (rc ? rc.t : Hh) - 10 - tt;
    toastsEl.style.maxHeight = `${Math.max(60, lim)}px`;
    while (toastsEl.children.length > 1 && toastsEl.scrollHeight > Math.max(60, lim)) toastsEl.firstChild.remove();
    obstacles = [mm, rc, rectOf(dialogEl), rectOf(promptEl), rectOf(statusEl), rectOf(trackEl), rectOf(toastsEl), rectOf(q('.hud-top .hud-plaque')), rectOf(q('.hud-top .hud-near'))].filter(Boolean);
  }

  // ════════════════════════════════════════════════════ marcadores para el minimapa y el mapa grande (ctx.hud.setMarkers)
  const cssCol = (c) => '#' + (c >>> 0).toString(16).padStart(6, '0');
  let markersSig = '';
  function publishMarkers() {
    if (!ctx.hud?.setMarkers) return;
    const list = [];
    if (active) {
      const run = active, s = run.stages[run.si];
      if (s) for (const q of activePts()) if (!q.hidden) list.push({ x: q.x, z: q.z, tipo: 'objetivo', color: cssCol(q.color ?? COL[run.def.kind]), etiqueta: q.label || run.def.title, grupo: KIND_NAME[run.def.kind] });
    } else {
      for (const d of defs) list.push({ x: d.start.x, z: d.start.z, tipo: gpsDef === d ? 'gps' : 'encargo', color: cssCol(COL[d.kind]), etiqueta: d.title, grupo: KIND_NAME[d.kind] });
    }
    const sig = list.map(m => `${m.x.toFixed(1)},${m.z.toFixed(1)},${m.tipo},${m.etiqueta}`).join('|');
    if (sig === markersSig) return;
    markersSig = sig;
    try { ctx.hud.setMarkers(list); } catch (e) { console.warn('missions: setMarkers', e); }
  }

  // ════════════════════════════════════════════════════ diario (J)
  let journalOpen = false;
  function renderJournal() {
    if (!journalOpen) return;
    const p = ppos();
    const avail = defs.filter(d => !(d.once && state.done[d.id]) || true).map(d => ({ d, dd: dist(p, d.start) })).sort((a, b) => a.dd - b.dd);
    const todo = avail.filter(o => !state.done[o.d.id]), done = avail.filter(o => state.done[o.d.id]);
    const row = (o, i) => {
      const d = o.d, med = state.medal[d.id], best = state.best[d.id];
      return `<div class="ms-j-item ${gpsDef === d ? 'is-gps' : ''}">` +
        `${i < 9 ? `<span class="ms-j-key">${i + 1}</span>` : '<span class="ms-j-key is-blank"></span>'}` +
        `<span class="ms-tag ms-tag-${d.kind}">${KIND_NAME[d.kind]}</span>` +
        `<div class="ms-j-main"><div class="ms-j-name">${esc(d.title)}${med ? ` <span class="ms-pill ms-medal-${med}">${med}</span>` : ''}${state.done[d.id] > 1 ? ` <small>×${state.done[d.id]}</small>` : ''}</div>` +
        `<div class="ms-j-desc">${esc(d.blurb)}${best ? ` Récord: <b>${fmtT(best)}</b>.` : ''}</div>` +
        `<div class="ms-j-meta">${esc(d.giver)}${d.need === 'coche' ? ' · en coche' : d.need === 'pie' ? ' · a pie' : ''}</div></div>` +
        `<span class="ms-j-dist">${fmtD(o.dd)}</span></div>`;
    };
    const list = [...todo, ...done];
    const curr = active ? `<div class="ms-j-cur"><span class="ms-tag ms-tag-${active.def.kind}">${KIND_NAME[active.def.kind]}</span> <b>${esc(active.def.title)}</b> — ${esc(active.objective || '')}<div class="ms-j-hint">Retroceso: abandonar el encargo</div></div>` : '';
    const tileGrid = tiles.map(t => `<i class="${t.got ? 'is-got' : ''}" title="${t.got ? esc(t.name) : '?'}"></i>`).join('');
    journalEl.innerHTML = `<div class="ms-j-card">` +
      `<div class="ms-j-head"><div><div class="ms-j-kicker">Palomares del Río</div><div class="ms-j-title">Diario de encargos</div></div>` +
      `<div class="ms-j-stats"><b>${fmtE(state.money)}</b><span>Rep. ${state.rep} · ${esc(repTitle(state.rep))}</span></div></div>` + curr +
      `<div class="ms-j-sec">Disponibles <small>${todo.length}</small></div><div class="ms-j-list">${todo.map((o) => row(o, list.indexOf(o))).join('') || '<div class="ms-j-empty">¡Lo has hecho todo! El pueblo te debe una.</div>'}</div>` +
      (done.length ? `<div class="ms-j-sec">Completados <small>${done.length}</small></div><div class="ms-j-list is-done">${done.map((o) => row(o, list.indexOf(o))).join('')}</div>` : '') +
      `<div class="ms-j-sec">Azulejos dorados <small>${state.tiles.length}/${tiles.length}</small></div><div class="ms-j-tiles">${tileGrid}</div>` +
      `<div class="ms-j-foot">1–9 marcar en el GPS · Retroceso abandonar · J / Esc cerrar</div></div>`;
    journalEl._list = list.map(o => o.d);
  }
  function toggleJournal(v = !journalOpen) { journalOpen = v; journalEl.classList.toggle('is-off', !v); if (v) renderJournal(); }
  addEventListener('keydown', e => {
    if (e.code === 'KeyJ' && !e.repeat) { toggleJournal(); return; }
    if (!journalOpen) return;
    if (e.code === 'Escape') { toggleJournal(false); e.stopPropagation(); }
    else if (e.code === 'Backspace') { e.preventDefault(); if (active) { abort(); toggleJournal(false); } }
    else if (/^Digit[1-9]$/.test(e.code)) {
      const d = journalEl._list?.[+e.code.slice(5) - 1];
      if (d) { gpsDef = gpsDef === d ? null : d; if (gpsDef) toast(`GPS: <b>${esc(d.title)}</b>`); renderJournal(); }
    }
  }, true);

  // ════════════════════════════════════════════════════ bucle
  let uiT = 0, mapCheck = 0, layT = 0;
  renderStatus();
  if (!state.seen) {
    state.seen = true; save();
    setTimeout(() => toast('<b>Encargos del pueblo</b><br><small>Entra en los anillos de luz para empezar. J abre el diario.</small>'), 2500);
  }

  function update(dt) {
    dt = Math.min(dt, 0.25);
    T.value += dt;
    hookNpc();
    if (active) updateActive(dt); else updateStarts();
    for (const d of defs) if (d.marker.visible) animMarker(d.marker, T.value, gpsDef && gpsDef !== d ? 0.55 : 1, gpsDef !== d);
    if (active) for (const m of active.markers) animMarker(m, T.value);
    updateTiles(dt);
    updateGuide(dt);
    updateDialog(dt);
    uiT -= dt;
    layT -= dt;
    if (layT <= 0) { layT = 0.12; try { layoutUI(); } catch (e) { console.warn('missions: layout', e); } publishMarkers(); }
    if (uiT <= 0) {
      uiT = 0.1; renderTrack();
      if (moneyShown !== `${state.money}|${state.rep}|${state.tiles.length}`) { moneyShown = `${state.money}|${state.rep}|${state.tiles.length}`; renderStatus(); }
    }
    mapCheck -= dt;
    if (mapCheck <= 0) { mapCheck = 0.3; root.classList.toggle('is-hidden', !!document.querySelector('.hud.is-map-open')); if (journalOpen) renderJournal(); }
    if (saveT > 0) { saveT -= dt; if (saveT <= 0) flush(); }
  }

  console.info(`missions: ${defs.length} encargos, ${tiles.length} azulejos, ${nodes.length} nudos de calle, init ${(performance.now() - t0).toFixed(0)} ms`);
  return {
    update, state, startMission, abort: () => abort(false),
    // cobro o pago desde otros sistemas (multas, compras): guarda y refresca el panel
    cobrar(euros = 0, rep = 0, motivo = '') { state.money = Math.max(0, state.money + euros); state.rep += rep; if (motivo) toast(motivo, euros < 0 || rep < 0 ? 'is-bad' : ''); save(); bumpStatus(); },
    get active() { return active; },
    list: () => defs.map(d => ({ id: d.id, kind: d.kind, title: d.title, x: d.start.x, z: d.start.z })),
    tiles,
    toggleJournal,
    setGps: id => { gpsDef = defs.find(d => d.id === id) || null; },
    reset: () => { Object.assign(state, { money: 0, rep: 0, tiles: [], done: {}, best: {}, medal: {}, seen: true }); tiles.forEach(t => { t.got = false; }); flush(); },
    _debug: { route, nearestNode, free, curbSpot, defs, toast, say },
  };
}
