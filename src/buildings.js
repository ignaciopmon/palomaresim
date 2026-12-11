import * as THREE from 'three';
import { LOD } from './lod.js';
import { pointInPoly } from './collide.js';
import { freeAfterUpload, disposeTree, slice } from './stream.js';
import { area, obb, decodeRoof, h01, roofMaterials, propGeometries, pitchedRoof, roofHeightAt, flatRoof, naveRoof, flatFinish, flatProps, tintFor } from './roofs.js';

export const FLOOR_H = 3.1;

// Edificios del Catastro: cada "parte" se levanta según su nº de plantas (o su altura LiDAR).
// Cubiertas procedurales (roofs.js): teja árabe a dos/cuatro aguas con aleros y remates, azoteas con
// solería o impermeabilización, petos con albardilla y trastos de azotea instanciados. La ortofoto solo
// aporta el tipo (teja / azotea) y el tono de cada cubierta (roofs.json), nunca la imagen.
const PRETIL = 0.8;   // peto de las azoteas
const PRETIL_T = 0.22; // grueso del peto
// Construcción por teselas (las mismas de 400 m del terreno):
//  · al inicio, para TODO el mapa: segmentos de colisión y fachadas (`faces`, para el relieve de facade3d)
//    — solo números —, más un volumen lejano barato por tesela (muros con color de cal y cubiertas
//    simplificadas con color por vértice: faldones sin remates, azoteas planas) en una sola malla;
//  · la geometría detallada (muros con textura de fachada, medianeras, petos con albardilla, tejados con
//    aleros, cumbreras y limatesas, azoteas con solería y sus trastos) solo en las teselas a menos de NEAR m
//    de la cámara, construida a trozos con el presupuesto por fotograma de `stream` y liberada al alejarse.
// Sin `opt.stream` se construye todo el detalle de golpe (comportamiento anterior).
export const BLD_NEAR = 520, BLD_FAR_KEEP = 220;
const DETAIL = 150, SUB = 150;   // remates, albardillas y trastos: celdas de SUB m a menos de DETAIL m de la cámara
// color medio (lineal) de cada textura de cubierta: para el volumen lejano sin textura
const FAR_COL = { teja: [0.2, 0.073, 0.034], baldosin: [0.43, 0.163, 0.1], blanco: [0.684, 0.661, 0.616], gris: [0.24, 0.229, 0.21], chapa: [0.361, 0.371, 0.366] };
// muestra del manzanero / promoción: los 5 primeros caracteres de la referencia catastral; los edificios
// sin referencia (OV…) se agrupan por celdas de 80 m
const manzana = b => b.id.startsWith('OV') ? 'C' + Math.floor(b.parts[0].p[0][0] / 80) + '_' + Math.floor(b.parts[0].p[0][1] / 80) : b.id.slice(0, 5);
function roofStyle(b) {
  const m = manzana(b), old = b.year && b.year < 1965;
  return {
    hip: h01(m, 1) < (old ? 0.25 : 0.72),                 // chalets: casi siempre a cuatro aguas
    slope: 0.36 + 0.1 * h01(m, 2),                         // 20–24°
    ov: old ? 0.2 + 0.08 * h01(m, 3) : 0.3 + 0.16 * h01(m, 3),
    hmax: 2.3 + 0.7 * h01(m, 4),
  };
}
// ---------------------------------------------------------------- censo con Street View (data/survey/*.json)
// Fichas por edificio (`buildings[id]`: floors, roofEdge, roof, wall, wall2, porch, missing, conf) y perfiles por
// vía o zona (`profiles`, distribuciones [[valor, peso]…]; `buildingZone[id]` = zona). Aquí solo se usan para el
// volumen y la cubierta: tipo de cubierta, color de la teja, color de los hastiales, plantas, solares vacíos y
// porches. Se piden al importar el módulo (antes que town.json termine de llegar); si aún no están cuando se
// levantan los edificios, se leen en síncrono. Las zonas que no existen se ignoran.
const PORCH_ALL = typeof location !== 'undefined' && /[?&]porches=1/.test(location.search);   // depuración: porche de teja aunque la fachada traiga el suyo
const FAC = Object.values(import.meta.glob('./facades.js', { eager: true }))[0] || null;   // solo lectura: colores de fachada
const SV_DIR = (typeof location !== 'undefined' && new URLSearchParams(location.search).get('d')) || 'data';
const SV_FILES = ['resto', 'lomas', 'perfiles_lomas', 'casco'];      // las de detrás pisan a las de delante (mismo orden que facades.js)
const svUrl = z => `${SV_DIR}/survey/${z}.json`;
let svRaw = null;                                                   // [json | null] en el orden de SV_FILES
if (typeof fetch !== 'undefined') Promise.all(SV_FILES.map(z => fetch(svUrl(z)).then(r => (r.ok && /json/.test(r.headers.get('content-type') || 'json') ? r.json() : null)).catch(() => null)))
  .then(L => { if (!svRaw) svRaw = L; });
function svLoad() {
  if (svRaw || typeof XMLHttpRequest === 'undefined') return svRaw || [];
  svRaw = SV_FILES.map(z => { try { const x = new XMLHttpRequest(); x.open('GET', svUrl(z), false); x.send(); return x.status === 200 && /^\s*\{/.test(x.responseText) ? JSON.parse(x.responseText) : null; } catch (e) { return null; } });
  return svRaw;
}
const normStreet = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^(calle|c\.|c\/|avenida|av\.|avda\.?|plaza|pl\.|callejon)\s+/, '').replace(/\s+/g, ' ').trim();
const hexOk = v => typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim());
const s2l = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hexLin = v => { const h = v.trim().replace('#', ''); return [0, 2, 4].map(i => s2l(parseInt(h.slice(i, i + 2), 16) / 255)); };
const pickD = (L, u) => {                             // L: [[valor, peso], …] → valor sorteado con u ∈ [0, 1)
  if (!Array.isArray(L) || !L.length) return undefined;
  let t = 0; for (const e of L) t += Array.isArray(e) ? +e[1] || 0 : 0;
  if (!(t > 0)) return undefined;
  let a = u * t; for (const e of L) { if (!Array.isArray(e)) continue; a -= +e[1] || 0; if (a < 0) return e[0]; }
  return L[L.length - 1][0];
};
// verosimilitud de lo que dice la ortofoto (roofs.json) para cada tipo de remate, medida con las fichas de
// conf ≥ 2 de Las Lomas y el casco: la mitad de los tejados de teja salen «azotea» en la ortofoto (tejas oscuras o
// sucias), pero casi ninguna azotea con peto sale «teja». Entre los «azotea», el color separa algo: pardo-rojizo
// y no muy claro → teja; gris o claro → azotea.
function orthoLik(edge, k0, col) {
  const P1 = edge === 'alero_teja' ? 0.5 : edge === 'peto' ? 0.12 : 0.3;
  if (k0 === 1) return P1;
  let lr = 1;
  if (col) { const rb = col[0] - col[2], lum = (col[0] + col[1] + col[2]) / 3; lr = rb >= 16 && lum < 160 ? 3 : rb <= 8 || lum >= 164 ? 0.3 : 1; }
  return (1 - P1) * (edge === 'alero_teja' ? lr : 1);
}
// ¿el perfil es de azoteas con peto? (≥ 70 % con n ≥ 6, o uniforme y mayoritariamente peto)
// En esas vías la ortofoto tampoco manda cuando ve la azotea «parda» (gris sucio con algo de rojo): son azoteas
function petoZone(r) {
  const L = r.roofEdgeD; if (!L) return false;
  let t = 0, p = 0; for (const e of L) if (Array.isArray(e)) { t += +e[1] || 0; if (e[0] === 'peto') p += +e[1] || 0; }
  // (≥ 85 % con n ≥ 3: subperfiles de una vía, p. ej. «haciendas/Calle Hacienda de Regla», de cubos blancos con azotea)
  return t > 0 && ((p / t >= 0.7 && r.n >= 6) || (p / t >= 0.85 && r.n >= 3) || (r.uniform && p / t > 0.5));
}
// color de ortofoto claramente de teja roja saturada (no la confunde con solería ni con tela)
const tejaRoja = col => !!col && col[0] - col[2] >= 48 && col[0] >= col[1] * 1.22;
const probOf = v => {                                  // probabilidad de un perfil: número o [[true, w], [false, w]]
  if (typeof v === 'number') return v;
  if (!Array.isArray(v)) return 0;
  let t = 0, y = 0; for (const e of v) if (Array.isArray(e)) { t += +e[1] || 0; if (e[0] === true || e[0] === 1 || e[0] === 'si') y += +e[1] || 0; }
  return t > 0 ? y / t : 0;
};
// color de teja de referencia (sRGB de la teja iluminada de la textura procedural): el color del censo se
// aplica como factor relativo a este, acotado, para no perder el dibujo de la textura
const TEJA_REF = hexLin('#b0684a');
function roofToneOf(hex) {
  const c = hexLin(hex), r = c.map((v, i) => v / TEJA_REF[i]);
  const L = 0.2126 * r[0] + 0.7152 * r[1] + 0.0722 * r[2], k = Math.min(1.25, Math.max(0.7, L)) / L;
  return r.map(v => Math.min(1.7, Math.max(0.45, v * k)));
}
// índice del censo para un town: fichas, perfiles por vía, perfiles de zona y zona por edificio
function surveyIndex(town) {
  const fichas = new Map(), prof = new Map(), zoneP = [], bZone = new Map(), streets = new Set();
  for (const J of svLoad()) {
    if (!J || typeof J !== 'object') continue;
    const zones = J.zones && typeof J.zones === 'object' ? J.zones : null;
    // los perfiles de calle valen solo dentro de la zona censada del archivo (su perfil '*'): hay calles con el
    // mismo nombre en otras urbanizaciones (C. Isla en el casco y en Las Lomas)
    const star = J.profiles && Object.entries(J.profiles).find(([k, pr]) => /^\*/.test(k) && Array.isArray(pr?.bbox) && pr.bbox.length === 4);
    const fbb = star ? star[1].bbox : null;
    if (J.profiles && typeof J.profiles === 'object') for (const [k, pr] of Object.entries(J.profiles)) {
      if (!pr || typeof pr !== 'object') continue;
      if (/^\*/.test(k)) { if (Array.isArray(pr.bbox) && pr.bbox.length === 4) zoneP.push(pr); }
      else if (zones?.[k]) prof.set('zona:' + k, pr);                                   // perfil de zona
      else if (k.includes('/')) { const i = k.indexOf('/'), st = normStreet(k.slice(i + 1)); prof.set('zs:' + k.slice(0, i) + '/' + st, pr); streets.add(st); }   // calle dentro de una zona
      else { const ns = normStreet(k); if (!prof.has(ns)) prof.set(ns, []); prof.get(ns).unshift({ pr, bb: fbb }); streets.add(ns); }
    }
    if (J.buildingZone && typeof J.buildingZone === 'object') for (const [id, z] of Object.entries(J.buildingZone)) bZone.set(id, z);
    if (J.buildings && typeof J.buildings === 'object') for (const [id, f] of Object.entries(J.buildings)) {
      if (!f || typeof f !== 'object') continue; const o = fichas.get(id); fichas.set(id, o ? { ...o, ...f } : f);
    }
  }
  // vías con nombre en rejilla de 40 m (para el perfil de la vía más cercana)
  const G = 40, grid = new Map();
  if (streets.size) for (const r of town.roads || []) {
    if (!r.n || !r.p || /footway|path|cycleway|steps|track/.test(r.k || '') || !streets.has(normStreet(r.n))) continue;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], c = r.p[i + 1];
      for (let x = Math.floor(Math.min(a[0], c[0]) / G); x <= Math.floor(Math.max(a[0], c[0]) / G); x++) for (let z = Math.floor(Math.min(a[1], c[1]) / G); z <= Math.floor(Math.max(a[1], c[1]) / G); z++) {
        const k = x * 100003 + z; let L = grid.get(k); if (!L) grid.set(k, L = []); L.push([a, c, r.n]);
      }
    }
  }
  const sd = (px, pz, a, c) => { const dx = c[0] - a[0], dz = c[1] - a[1], l2 = dx * dx + dz * dz || 1e-9; let f = ((px - a[0]) * dx + (pz - a[1]) * dz) / l2; f = f < 0 ? 0 : f > 1 ? 1 : f; return Math.hypot(px - a[0] - dx * f, pz - a[1] - dz * f); };
  const cache = new Map();
  // registro del censo de un edificio: { ficha, conf, roofEdge, roof, wall, porch (prob.), floors, missing, key }
  return function rec(b) {
    if (cache.has(b)) return cache.get(b);
    let o = null;
    const F = fichas.get(b.id);
    if (F) {
      o = { ficha: true, conf: +F.conf || 1, roofEdge: F.roofEdge, roof: hexOk(F.roof) ? F.roof : null, wall: hexOk(F.wall2) ? F.wall2 : hexOk(F.wall) ? F.wall : null,
        porch: F.porch === true ? 1 : 0, floors: +F.floors || 0, floorsFix: F.floorsFix === true, missing: F.missing === true, key: b.id,
        ruin: !F.missing && (+F.conf || 1) >= 2 && /derribad|ruina/i.test(F.note || '') };
    } else if (b.use === 'residential' && (prof.size || zoneP.length)) {
      const P = b.parts?.[0]?.p;
      if (P && P.length >= 3) {
        let cx = 0, cz = 0; for (const q of P) { cx += q[0]; cz += q[1]; } cx /= P.length; cz /= P.length;
        // trozos de una huella partida (tools/split_blocks.py, b.split = id original): heredan la zona del censo
        const zn = bZone.get(b.id) ?? (b.split ? bZone.get(b.split) : undefined), M = 60;
        const stProf = n => { const ns = normStreet(n); if (zn && prof.has('zs:' + zn + '/' + ns)) return prof.get('zs:' + zn + '/' + ns);
          const L = prof.get(ns), q = Array.isArray(L) ? L.find(e => !e.bb || (cx >= e.bb[0] - M && cx <= e.bb[2] + M && cz >= e.bb[1] - M && cz <= e.bb[3] + M))?.pr || null : null;
          return q && zn && prof.has('zona:' + zn) && (+q.n || 0) < 4 ? null : q; };   // perfil de calle flojo: manda el de la zona
        let best = null, bd = 35, pr = null;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, c, n] of grid.get((Math.floor(cx / G) + i) * 100003 + Math.floor(cz / G) + j) || []) {
          const d = sd(cx, cz, a, c); if (d < bd) { const q = stProf(n); if (q) { bd = d; best = n; pr = q; } }
        }
        if (!pr && zn) pr = prof.get('zona:' + zn);
        if (!pr) pr = zoneP.find(z => cx >= z.bbox[0] && cx <= z.bbox[2] && cz >= z.bbox[1] && cz <= z.bbox[3]);
        if (pr) {
          const key = pr.uniform ? 'u:' + (best || zn || '*') + ':' + b.id.slice(0, 5) : b.id;
          const wall = pickD(pr.wall2, h01(key, 51)) || pickD(pr.wall, h01(key, 52)), roof = pickD(pr.roof, h01(key, 53));
          // remate sorteado por facades.js junto con el resto del «modelo» de casa de la zona (almagra con azotea,
          // crema con teja…): así la cubierta casa con la fachada
          let edgeSynth = null; try { const SF = FAC?.surveyOf?.(b); if (SF?.synth && /^(peto|alero_teja|cornisa)$/.test(SF.roofEdge || '')) edgeSynth = SF.roofEdge; } catch (e) { /* */ }
          o = { ficha: false, conf: 0, roofEdgeD: Array.isArray(pr.roofEdge) ? pr.roofEdge : null, roof: hexOk(roof) ? roof : null, wall: hexOk(wall) ? wall : null,
            porch: probOf(pr.porch), floors: 0, missing: false, key, uniform: !!pr.uniform, n: +pr.n || 0, edgeSynth };
        }
      }
    }
    cache.set(b, o);
    return o;
  };
}
// ingletes de un anillo (peto): vector por vértice tal que v + t·m queda a t de las dos aristas, hacia fuera
function insetRing(ring, sgn) {
  const n = ring.length, N = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i], c = ring[(i + 1) % n], dx = c[0] - a[0], dz = c[1] - a[1], l = Math.hypot(dx, dz);
    N.push(l > 1e-6 ? [sgn * dz / l, -sgn * dx / l] : null);
  }
  for (let i = 0; i < n; i++) if (!N[i]) N[i] = N[(i + n - 1) % n] || [0, 0];
  const out = [];
  for (let i = 0; i < n; i++) {
    const n1 = N[(i + n - 1) % n], n2 = N[i], d = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    let mx = (n1[0] + n2[0]) / Math.max(d, 0.3), mz = (n1[1] + n2[1]) / Math.max(d, 0.3); const m = Math.hypot(mx, mz); if (m > 2.5) { mx *= 2.5 / m; mz *= 2.5 / m; }
    out.push([mx, mz]);
  }
  return out;
}

export function buildBuildings(town, terrain, wallMaterial, skipIds, roofKinds, lidar, opt = {}) {
  skipIds = new Set(skipIds || []);   // copia: landmarks.js rehace su conjunto después, y el detalle se construye más tarde
  // vértices casi alineados (< 9 cm de la recta de sus vecinos): el Catastro parte a veces una fachada recta en
  // tramos de 0,5–2 m; sin fundirlos, ninguno llega a «fachada» (≥ 2,5 m) y el frente sale liso, sin huecos ni
  // rótulo (Panadería de C. Ignacio Gómez Millán: el rótulo acababa en el patio de atrás)
  for (const b of town.buildings) for (const pa of b.parts || []) {
    const p = pa.p; if (!p || p.length < 5) continue;
    for (let i = 0; i < p.length && p.length > 4;) {
      const a = p[(i - 1 + p.length) % p.length], c = p[(i + 1) % p.length], v = p[i];
      const dx = c[0] - a[0], dz = c[1] - a[1], L = Math.hypot(dx, dz);
      const d = L > 0.5 ? Math.abs((v[0] - a[0]) * dz - (v[1] - a[1]) * dx) / L : 1;
      const t = L > 0.5 ? ((v[0] - a[0]) * dx + (v[1] - a[1]) * dz) / (L * L) : -1;
      if (d < 0.09 && t > 0 && t < 1) p.splice(i, 1); else i++;
    }
  }
  // ---- censo: solares vacíos fuera (sin volumen ni colisión; f = 0 para que nadie más los trate como edificio)
  try { FAC?.prepareSurvey?.(town); } catch (e) { /* sin censo de fachadas */ }
  const rec = surveyIndex(town);
  const SV = { tipo: 0, tipoFicha: 0, aTeja: 0, aAzotea: 0, cornisa: 0, tejaColor: 0, plantas: 0, solares: 0, ruinas: 0, aPeto: 0, porches: 0, porchFachada: 0, muroColor: 0, muroLejos: 0, tejaroz: 0 };
  const SVL = { plantas: [], tipo: [], porches: [], tejaroz: [], aPeto: [], ruinas: [] };       // detalle para depurar (window.__bldSurvey)
  if (typeof window !== 'undefined') window.__bldSurvey = { SV, SVL };
  for (const b of town.buildings) {
    const r = rec(b); if (!r?.missing || r.conf < 2) continue;
    for (const p of b.parts) if (p.f > 0) { p.f0 = p.f; p.f = 0; }
    b.surveyMissing = true; SV.solares++;
  }
  // ---- por cuerpo: tipo de cubierta (ortofoto ⊕ censo), cornisa, plantas vistas
  const PINFO = new Map();
  const info = b => {
    let A = PINFO.get(b); if (A) return A;
    const raw = roofKinds?.[b.id], r = rec(b); A = [];
    const ar = b.parts.map(p => (p.f > 0 && p.p.length >= 3 ? Math.abs(area(p.p)) : 0)), amax = Math.max(0, ...ar);
    let fmax = 0; for (const p of b.parts) fmax = Math.max(fmax, p.f);
    let changed = false, corn = false;
    for (let pi = 0; pi < b.parts.length; pi++) {
      const v = raw?.[pi], k0 = v == null ? undefined : v & 1, part = b.parts[pi];
      const o = { k0, kind: k0, cornice: false, col: decodeRoof(v).col, raw: v, main: ar[pi] > 0 && ar[pi] >= amax * 0.3, floors: part.f, top: null, tone: null };
      if (r && o.main) {
        let edge;
        if (r.ficha) { if (r.conf >= 2 || k0 === undefined) edge = r.roofEdge; }
        else if (r.roofEdgeD) {
          // perfil: se sortea por id (o por hilera si es uniforme). La ortofoto, cuando la hay, manda salvo en un
          // caso: «azotea» de color pardo-rojizo, que según las fichas es casi siempre teja oscura o sucia (contrastado
          // con Street View: los cambios de tipo contra la ortofoto fuera de ese caso salían mal 3 de cada 4)
          if (k0 === undefined) edge = r.edgeSynth || pickD(r.roofEdgeD, h01(r.key, 54));
          // caso inverso: vía o zona de azoteas con peto (≥ 70 %, n ≥ 6, o hilera uniforme de peto) → azotea aunque la
          // ortofoto diga teja, salvo teja rojiza saturada
          else if (k0 === 1 && petoZone(r) && !tejaRoja(o.col)) edge = 'peto';
          else if (k0 === 0 && petoZone(r)) edge = 'peto';
          else if (k0 === 0 && orthoLik('alero_teja', 0, o.col) > 1) edge = pickD(r.roofEdgeD.map(e => [e[0], (+e[1] || 0) * orthoLik(e[0], k0, o.col) * (e[0] === r.edgeSynth ? 3 : 1)]), h01(r.key, 54));
        }
        // alero de teja sobre una cubierta que la ortofoto ve clara (cal, solería, tela): azotea con tejaroz a la
        // calle, lo típico del casco; si la ortofoto la ve parda, tejado de teja entero
        if (edge === 'alero_teja' && k0 === 0 && orthoLik('alero_teja', 0, o.col) < 1) o.tejaroz = true;
        else if (edge === 'alero_teja') o.kind = 1;
        else if (edge === 'peto') o.kind = 0;
        else if (edge === 'cornisa') { o.cornice = true; if (o.kind === undefined) o.kind = 0; }
        if (o.kind !== k0) { o.col = null; changed = true; }
        if (o.cornice) corn = true;
        if (r.roof && (o.kind === 1 || o.tejaroz)) o.tone = roofToneOf(r.roof);
      }
      A.push(o);
    }
    // altura: plantas de la ficha (conf ≥ 2) si discrepan claramente de las del mapa / LiDAR
    for (let pi = 0; pi < b.parts.length; pi++) {
      const o = A[pi], part = b.parts[pi];
      o.top = topRaw(b, pi, o);
      if (r?.ruin) { o.ruin = true; o.kind = undefined; o.top = Math.min(o.top, b.g1 + 1.9); o.floors = 0; continue; }
      if (!(r?.ficha && r.conf >= 2 && r.floors > 0 && part.f > 0 && part.f === fmax && o.main)) continue;
      const est = (o.top - b.g1 - 0.25) / FLOOR_H, hasL = !!lidar?.[b.id]?.[pi];
      if (r.floors - est >= 0.7 || (r.floorsFix ? est - r.floors >= 0.15 : !hasL && est - r.floors >= 1))   // floorsFix: la ficha manda sobre el LiDAR (marquesinas, depósitos; Cash Fresh: LiDAR 8 m = 2,24 plantas, son 2 bajas)
 { o.top0 = o.top; o.top = b.g1 + r.floors * FLOOR_H + 0.25; o.floors = r.floors; o.hChanged = true; }
      // el LiDAR manda en la altura, pero la fachada lleva las plantas vistas en la calle (un local de 2 plantas
      // altas no se pinta como un bloque de 3)
      else if (r.floors < part.f) o.floors = r.floors;
    }
    if (A.some(o => o.ruin)) { SV.ruinas++; SVL.ruinas.push(b.id); }
    if (!r?.ficha && A.some(o => o.k0 === 1 && o.kind === 0)) { SV.aPeto++; SVL.aPeto.push(b.id); }
    if (changed) {
      SV.tipo++; if (r.ficha) SV.tipoFicha++; if (A.some(o => o.kind !== o.k0 && o.kind === 1)) SV.aTeja++; else SV.aAzotea++;
      SVL.tipo.push(b.id + (r.ficha ? ' ficha ' : ' perfil ') + A.map(o => o.k0 + '>' + o.kind).join(','));
    }
    if (corn) SV.cornisa++; if (A.some(o => o.tone)) SV.tejaColor++; if (A.some(o => o.tejaroz)) { SV.tejaroz++; SVL.tejaroz.push(b.id); }
    if (A.some(o => o.hChanged)) { SV.plantas++; SVL.plantas.push(b.id + ' ' + A.map(o => (o.top0 ? (o.top0 - b.g1).toFixed(1) + "→" : "") + o.floors + "@" + (o.top - b.g1).toFixed(1)).join(',') + ' ficha ' + r.floors); }
    PINFO.set(b, A);
    return A;
  };
  const kindOf = (b, pi) => info(b)[pi].kind;
  const pretilOf = (b, pi) => (info(b)[pi].cornice ? 0.5 : PRETIL);
  // altura de coronación del muro de cada cuerpo: LiDAR del PNOA si existe, si no plantas × 3.1 m
  function topRaw(b, pi, o) {
    const part = b.parts[pi], h = lidar?.[b.id]?.[pi], kind = o.kind;
    if (!h) return b.g1 + part.f * FLOOR_H + 0.25;
    return b.g1 + Math.max(2.4, h - (kind === 0 ? (o.cornice ? 0.5 : PRETIL) : kind === 1 ? 0.7 : 0));   // el LiDAR mide el pretil o media vertiente
  }
  const partTop = (b, pi) => info(b)[pi].top;
  // color del muro (para hastiales, paños ciegos y el volumen lejano): el de la ficha / perfil que usa
  // facades.js, si no el del estilo de fachada que le toca (lineal)
  const WCOL = new Map(), BLANK_COL = [0.863, 0.84, 0.776];
  const wallHex = (b, styleToo) => {
    let F = null; try { F = FAC?.surveyOf?.(b); } catch (e) { /* */ }
    if (F && !F.missing) { if (hexOk(F.wall2)) return F.wall2; if (hexOk(F.wall)) return F.wall; }
    const r = rec(b); if (r?.wall) return r.wall;
    if (!styleToo) return null;
    try { const S = FAC?.facadeStyle?.(b); if (S) return hexOk(S.upBrick) ? S.upBrick : hexOk(S.wall) ? S.wall : null; } catch (e) { /* */ }
    return null;
  };
  const wallCol = b => {
    let c = WCOL.get(b); if (c) return c;
    const h = wallHex(b, true); c = h ? hexLin(h) : BLANK_COL; if (h) SV.muroColor++;
    WCOL.set(b, c); return c;
  };
  const group = new THREE.Group(); group.name = 'edificios';
  const segs = [];                  // segmentos de colisión [x1,z1,x2,z2]
  const faces = [];                 // fachadas a calle visibles: para añadirles relieve 3D (balcones, rejas, cornisas)
  const fallback = new THREE.MeshStandardMaterial({ color: 0xf3f0e8, roughness: .9 });
  const blank = new THREE.MeshStandardMaterial({ color: 0xefece4, roughness: .95 });   // medianeras: muro ciego
  // hastiales, paños estrechos y porches: liso, con el color del muro de cada edificio (color por vértice)
  const gableMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .93, side: THREE.DoubleSide }); gableMat.name = 'hastiales';
  // rejilla de volúmenes para detectar muros medianeros (pegados a otro cuerpo edificado)
  const G = 20, grid = new Map();
  for (const b of town.buildings) for (let pi = 0; pi < b.parts.length; pi++) {
    const part = b.parts[pi];
    if (part.f <= 0 || part.p.length < 3) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const q of part.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    const v = { p: part.p, top: partTop(b, pi), x0, x1, z0, z1 };
    for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(z0 / G); j <= Math.floor(z1 / G); j++) {
      const k = i * 100003 + j; let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(v);
    }
  }
  const topAt = (x, z, self) => {            // altura del volumen vecino en ese punto (o -inf si es espacio libre)
    const a = grid.get(Math.floor(x / G) * 100003 + Math.floor(z / G)); let t = -Infinity;
    if (a) for (const v of a) if (v.p !== self && v.top > t && x >= v.x0 && x <= v.x1 && z >= v.z0 && z <= v.z1 && pointInPoly(x, z, v.p)) t = v.top;
    return t;
  };
  // ¿qué hay al otro lado del muro A→B (anillo antihorario)? medianera (vecino igual o más alto), interior
  // de la propia planta (piezas de una L) o espacio libre (alero)
  const sideCtx = (self, top) => ({
    side(A, B, inPoly) {
      const dx = B[0] - A[0], dz = B[1] - A[1], l = Math.hypot(dx, dz) || 1, nx = dz / l, nz = -dx / l;
      let party = 0, inner = 0;
      for (const t of [0.2, 0.5, 0.8]) {
        const x = A[0] + dx * t + nx * 0.4, z = A[1] + dz * t + nz * 0.4;
        if (inPoly && pointInPoly(x, z, inPoly)) { inner++; continue; }
        if (topAt(x, z, self) >= top - 0.3) party++;
      }
      return inner >= 2 ? 'inner' : party >= 2 ? 'party' : 'free';
    },
  });
  const tejaTone = (b, pi, col) => { const m = manzana(b); return tintFor('teja', col, (h01(m, 6) - 0.5) * 0.14 + (h01(b.id, pi + 7) - 0.5) * 0.06); };

  // ---- porches de entrada (ficha `porch` o perfil con probabilidad alta): tejadillo de teja a un agua sobre
  // dos pilares, en la fachada del cuerpo principal que mira a la calle, dentro de la parcela (sin pisar acera
  // ni tapia) y sin tocar otros cuerpos
  const PARCEL = new Map(), PG = 50; let parcelGrid = null;
  for (const pc of town.parcels || []) if (pc?.id && pc.p?.length >= 3) PARCEL.set(pc.id, pc.p);
  const parcelOf = b => {                  // la de su referencia catastral o, si no (OV…, LIDAR…), la que contiene su planta
    const own = PARCEL.get(b.id); if (own) return own;
    if (!parcelGrid) {
      parcelGrid = new Map();
      for (const P of PARCEL.values()) {
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of P) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
        if (x1 - x0 > 400 || z1 - z0 > 400) continue;
        for (let i = Math.floor(x0 / PG); i <= Math.floor(x1 / PG); i++) for (let j = Math.floor(z0 / PG); j <= Math.floor(z1 / PG); j++) { const k = i * 100003 + j; let L = parcelGrid.get(k); if (!L) parcelGrid.set(k, L = []); L.push(P); }
      }
    }
    const R = b.parts.find(p => p.f > 0 && p.p.length >= 3)?.p; if (!R) return null;
    let cx = 0, cz = 0; for (const q of R) { cx += q[0]; cz += q[1]; } cx /= R.length; cz /= R.length;
    return (parcelGrid.get(Math.floor(cx / PG) * 100003 + Math.floor(cz / PG)) || []).find(P => pointInPoly(cx, cz, P)) || null;
  };
  const RG = 30; let roadGrid = null;
  const nearRoad = (x, z) => {
    if (!roadGrid) {
      roadGrid = new Map();
      for (const r of town.roads || []) {
        if (!r.p || /footway|path|cycleway|steps|track|pedestrian/.test(r.k || '')) continue;
        for (let i = 0; i + 1 < r.p.length; i++) {
          const a = r.p[i], c = r.p[i + 1];
          for (let gx = Math.floor(Math.min(a[0], c[0]) / RG); gx <= Math.floor(Math.max(a[0], c[0]) / RG); gx++) for (let gz = Math.floor(Math.min(a[1], c[1]) / RG); gz <= Math.floor(Math.max(a[1], c[1]) / RG); gz++) {
            const k = gx * 100003 + gz; let L = roadGrid.get(k); if (!L) roadGrid.set(k, L = []); L.push(a, c);
          }
        }
      }
    }
    let best = null, bd = 30;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const L = roadGrid.get((Math.floor(x / RG) + i) * 100003 + Math.floor(z / RG) + j); if (!L) continue;
      for (let k = 0; k < L.length; k += 2) {
        const a = L[k], c = L[k + 1], dx = c[0] - a[0], dz = c[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
        let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(x - px, z - pz);
        if (d < bd) { bd = d; best = [px, pz, d]; }
      }
    }
    return best;
  };
  const ringDist = (x, z, R) => { let m = Infinity; for (let i = 0; i < R.length; i++) { const a = R[i], c = R[(i + 1) % R.length], dx = c[0] - a[0], dz = c[1] - a[1], l2 = dx * dx + dz * dz || 1e-9; let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; m = Math.min(m, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)); } return m; };
  const PORCH = new Map();
  function porchOf(b) {
    if (PORCH.has(b)) return PORCH.get(b);
    let res = null;
    const r = rec(b);
    let want = r && b.use === 'residential' && (r.ficha ? r.porch === 1 : r.porch >= 0.5 && h01(r.key, 55) < r.porch);
    // si su estilo de fachada ya trae porche (facade3d lo levanta: losa y dos pilares), no se duplica
    if (want && !PORCH_ALL) { try { if (FAC?.facadeStyle?.(b)?.ground?.includes('porch')) { want = false; SV.porchFachada++; } } catch (e) { /* */ } }
    const parcel = want && parcelOf(b);
    if (parcel) {
      // cuerpo principal: el de más superficie (chalets y pareados: ≤ 2 plantas, < 320 m²)
      let pi = -1, am = 0; b.parts.forEach((p, i) => { if (p.f > 0 && p.p.length >= 3) { const a = Math.abs(area(p.p)); if (a > am) { am = a; pi = i; } } });
      const part = b.parts[pi], I = pi >= 0 && info(b)[pi];
      if (part && am < 320 && I.floors <= 2) {
        const ring = part.p, ccw = area(ring) > 0, s = ccw ? 1 : -1, top = partTop(b, pi);
        const hw = b.g1 + Math.min(top - b.g1 - 0.3, 3.0);
        let best = null;
        for (let i = 0, n = ring.length; i < n && hw - b.g1 >= 2.4; i++) {
          const a = ring[i], c = ring[(i + 1) % n], dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 3.4) continue;
          const nx = s * dz / len, nz = -s * dx / len, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
          if (topAt(mx + nx * 0.4, mz + nz * 0.4, ring) > -Infinity) continue;      // medianera
          const rd = nearRoad(mx, mz); if (!rd) continue;
          const dot = ((rd[0] - mx) * nx + (rd[1] - mz) * nz) / (rd[2] || 1);
          if (dot < 0.55) continue;
          const sc = dot * Math.min(len, 9) - rd[2] * 0.05;
          if (!best || sc > best.sc) best = { sc, a, c, len, nx, nz, ux: dx / len, uz: dz / len };
        }
        if (best) {
          const { a, len, nx, nz, ux, uz } = best, W = Math.min(4.6, Math.max(2.8, len * 0.5));
          const tc = len / 2 + (h01(b.id, 56) - 0.5) * (len - W) * 0.8;
          const ok = (x, z) => pointInPoly(x, z, parcel) && ringDist(x, z, parcel) >= 0.6 && topAt(x, z, null) === -Infinity && !(nearRoad(x, z)?.[2] < 3);
          for (const D of [2.2, 1.8, 1.4]) {
            if (hw - D * 0.27 - b.g1 < 2.15) continue;
            const A = [a[0] + ux * (tc - W / 2), a[1] + uz * (tc - W / 2)], B = [a[0] + ux * (tc + W / 2), a[1] + uz * (tc + W / 2)];
            const F1 = [A[0] + nx * D, A[1] + nz * D], F2 = [B[0] + nx * D, B[1] + nz * D];
            const ov = 0.2, o1 = [F1[0] + nx * ov, F1[1] + nz * ov], o2 = [F2[0] + nx * ov, F2[1] + nz * ov];
            if (!ok(o1[0], o1[1]) || !ok(o2[0], o2[1]) || !ok((o1[0] + o2[0]) / 2, (o1[1] + o2[1]) / 2)) continue;
            // pilares de 26 cm, metidos 15 cm desde las esquinas del tejadillo
            const pil = (P, su) => { const cx = P[0] - nx * 0.15 + ux * 0.15 * su, cz = P[1] - nz * 0.15 + uz * 0.15 * su, h = 0.13; return [[cx - ux * h - nx * h, cz - uz * h - nz * h], [cx + ux * h - nx * h, cz + uz * h - nz * h], [cx + ux * h + nx * h, cz + uz * h + nz * h], [cx - ux * h + nx * h, cz - uz * h + nz * h]]; };
            res = { A, B, F1, F2, o1, o2, D, ov, hw, sl: 0.27, nx, nz, ux, uz, pi, cols: [pil(F1, 1), pil(F2, -1)] };
            break;
          }
        }
      }
    }
    if (res) { SV.porches++; SVL.porches.push(b.id); }
    PORCH.set(b, res);
    return res;
  }
  function emitPorch(b, P, geo, wc) {
    const { A, B, o1, o2, D, ov, hw, sl, nx, nz, ux, uz } = P, HS = geo.HS, TJ = geo.TJ, TD = geo.D.TJd;
    const tone = info(b)[P.pi].kind === 1 ? roofTone(b, P.pi) : tejaTone(b, P.pi, null);
    const yf = hw - (D + ov) * sl, nl = Math.hypot(sl, 1), N = [nx * sl / nl, 1 / nl, nz * sl / nl], k = Math.sqrt(1 + sl * sl);
    const hq = (Bf, P4, n, c) => {     // cuadrilátero con color (sin uv); se emite por las dos caras si hace falta
      const o = Bf.pos.length / 3;
      for (const q of P4) { Bf.pos.push(q[0], q[1], q[2]); Bf.nor.push(n[0], n[1], n[2]); if (Bf.col) Bf.col.push(c[0], c[1], c[2]); }
      Bf.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    };
    // faldón de teja (de la pared al alero), con v = 0 en el alero como los demás faldones
    const u = q => (q[0] * ux + q[1] * uz) / 2, vT = (D + ov) * k / 2;
    let o = TJ.pos.length / 3;
    for (const [q, y, v] of [[o1, yf, 0], [o2, yf, 0], [B, hw, vT], [A, hw, vT]]) { TJ.pos.push(q[0], y + 0.04, q[1]); TJ.nor.push(N[0], N[1], N[2]); TJ.uv.push(u(q), v); TJ.col.push(tone[0], tone[1], tone[2]); }
    TJ.idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
    // boca de las tejas en el alero
    o = TD.pos.length / 3;
    for (const [q, y, v] of [[o1, yf + 0.04, 0.035], [o2, yf + 0.04, 0.035], [o2, yf - 0.07, 0.002], [o1, yf - 0.07, 0.002]]) { TD.pos.push(q[0], y, q[1]); TD.nor.push(nx, 0, nz); TD.uv.push(u(q), v); TD.col.push(tone[0] * 0.75, tone[1] * 0.75, tone[2] * 0.75); }
    TD.idx.push(o, o + 1, o + 2, o, o + 2, o + 3, o, o + 2, o + 1, o, o + 3, o + 2);
    // intradós (techo del porche), viga del frente y pilares: del color del muro
    const cc = [wc[0] * 0.88, wc[1] * 0.88, wc[2] * 0.88];
    hq(HS, [[A[0], hw - 0.02, A[1]], [B[0], hw - 0.02, B[1]], [o2[0], yf - 0.02, o2[1]], [o1[0], yf - 0.02, o1[1]]], [-N[0], -N[1], -N[2]], cc);
    const yb = hw - D * sl, F1 = P.F1, F2 = P.F2, f1 = [F1[0] - nx * 0.02, F1[1] - nz * 0.02], f2 = [F2[0] - nx * 0.02, F2[1] - nz * 0.02];
    hq(HS, [[f1[0], yb - 0.26, f1[1]], [f2[0], yb - 0.26, f2[1]], [f2[0], yb, f2[1]], [f1[0], yb, f1[1]]], [nx, 0, nz], wc);
    const g1 = [f1[0] - nx * 0.26, f1[1] - nz * 0.26], g2 = [f2[0] - nx * 0.26, f2[1] - nz * 0.26];
    hq(HS, [[f1[0], yb - 0.26, f1[1]], [g1[0], yb - 0.26, g1[1]], [g2[0], yb - 0.26, g2[1]], [f2[0], yb - 0.26, f2[1]]], [0, -1, 0], cc);
    hq(HS, [[g2[0], yb - 0.26, g2[1]], [g1[0], yb - 0.26, g1[1]], [g1[0], yb, g1[1]], [g2[0], yb, g2[1]]], [-nx, 0, -nz], cc);
    for (const C of P.cols) {
      let cx = 0, cz = 0; for (const q of C) { cx += q[0]; cz += q[1]; } cx /= 4; cz /= 4;
      const y0 = terrain.height(cx, cz) - 0.2, y1 = yb - 0.26;
      for (let i = 0; i < 4; i++) {
        const p = C[i], q = C[(i + 1) % 4], ex = q[0] - p[0], ez = q[1] - p[1], l = Math.hypot(ex, ez) || 1, mx = (p[0] + q[0]) / 2 - cx, mz = (p[1] + q[1]) / 2 - cz;
        let fx = ez / l, fz = -ex / l; const flip = fx * mx + fz * mz < 0; if (flip) { fx = -fx; fz = -fz; }
        const Q4 = [[p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]]];
        hq(HS, flip ? Q4 : [Q4[1], Q4[0], Q4[3], Q4[2]], [fx, 0, fz], wc);
      }
    }
  }
  // tejaroz: faldón corto de teja sobre el peto de una fachada que da a la calle (azotea detrás)
  function tejaroz(b, pi, a, c, nx, nz, len, wt, geo) {
    const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2, rd = nearRoad(mx, mz);
    if (!rd || rd[2] > 16 || ((rd[0] - mx) * nx + (rd[1] - mz) * nz) / (rd[2] || 1) < 0.5) return;
    const tone = roofTone(b, pi), TJ = geo.TJ, TD = geo.D.TJd, dIn = 0.6, dOut = 0.38, yIn = wt + 0.14, yOut = wt - 0.2;
    const ux = (c[0] - a[0]) / len, uz = (c[1] - a[1]) / len, sl = (yIn - yOut) / (dIn + dOut), nl = Math.hypot(sl, 1), k = Math.sqrt(1 + sl * sl);
    const N = [nx * sl / nl, 1 / nl, nz * sl / nl], u = q => (q[0] * ux + q[1] * uz) / 2;
    const oa = [a[0] + nx * dOut, a[1] + nz * dOut], oc = [c[0] + nx * dOut, c[1] + nz * dOut], ia = [a[0] - nx * dIn, a[1] - nz * dIn], ic = [c[0] - nx * dIn, c[1] - nz * dIn];
    let o = TJ.pos.length / 3;
    for (const [q, y, v] of [[oa, yOut, 0], [oc, yOut, 0], [ic, yIn, (dIn + dOut) * k / 2], [ia, yIn, (dIn + dOut) * k / 2]]) { TJ.pos.push(q[0], y, q[1]); TJ.nor.push(N[0], N[1], N[2]); TJ.uv.push(u(q), v); TJ.col.push(tone[0], tone[1], tone[2]); }
    TJ.idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
    o = TD.pos.length / 3;
    for (const [q, y, v] of [[oa, yOut, 0.035], [oc, yOut, 0.035], [oc, yOut - 0.1, 0.002], [oa, yOut - 0.1, 0.002]]) { TD.pos.push(q[0], y, q[1]); TD.nor.push(nx, 0, nz); TD.uv.push(u(q), v); TD.col.push(tone[0] * 0.75, tone[1] * 0.75, tone[2] * 0.75); }
    TD.idx.push(o, o + 1, o + 2, o, o + 2, o + 3, o, o + 2, o + 1, o, o + 3, o + 2);
  }
  // Recorre los muros de un edificio. out.segs/out.faces reciben colisión y fachadas; geo (opcional)
  // recibe la geometría detallada: { getW(mat), WB, TJ, FL(acabado), cellOf(b) → D = { TJd, CAP, put(trasto…) } }.
  function walk(b, out, geo) {
    const skip = skipIds?.has(b.id);          // hito modelado a mano: solo lo dibuja (y lo choca) el propio hito
    if (skip) return;
    if (geo) geo.D = geo.cellOf(b);           // celda de detalle cercano (remates, albardillas, trastos)
    const WF = geo && geo.getW((wallMaterial && wallMaterial(b)) || fallback), WB = geo?.WB, CAP = geo?.D.CAP;
    const base = b.g1, bottom = b.g0 - 1.5, man = geo && manzana(b);
    // albardilla: blanca, de ladrillo o de piedra artificial gris según la promoción
    const capCol = geo && (h01(man, 11) < 0.55 ? [0.9, 0.89, 0.86] : h01(man, 11) < 0.85 ? [0.62, 0.34, 0.24] : [0.66, 0.65, 0.62]);
    const I = info(b), wc = geo && wallCol(b);
    for (let pi = 0; pi < b.parts.length; pi++) {
      const part = b.parts[pi];
      if (part.f <= 0 || part.p.length < 3) continue;
      const top = partTop(b, pi), fl = I[pi].floors, corn = I[pi].cornice;
      const flat = kindOf(b, pi) === 0, PR = corn ? 0.5 : PRETIL, ruin = I[pi].ruin;
      const rings = [part.p, ...(part.h || [])];
      rings.forEach((ring, ri) => {
        let ccw = area(ring) > 0; if (ri > 0) ccw = !ccw;
        const mit = geo && flat ? insetRing(ring, ccw ? 1 : -1) : null;
        for (let i = 0, n = ring.length; i < n; i++) {
          const a = ring[i], c = ring[(i + 1) % n];
          const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.02) continue;
          if (out && ri === 0) out.segs.push([a[0], a[1], c[0], c[1]]);
          const s = ccw ? 1 : -1, nx = s * dz / len, nz = -s * dx / len;
          // ¿muro medianero? se muestrea justo fuera del muro en tres puntos
          let hid = 0, adj = 0;
          for (const t of [0.2, 0.5, 0.8]) {
            const nt = topAt(a[0] + dx * t + nx * 0.35, a[1] + dz * t + nz * 0.35, part.p);
            if (nt > -Infinity) adj++; if (nt >= top - 0.6) hid++;
          }
          if (hid === 3) continue;                       // tapado por completo por el vecino
          // los módulos de fachada (3,6 m) se centran en cada paño: ninguna ventana queda cortada en la esquina
          const nMod = Math.floor(len / 3.6), c0 = (i * 7 + pi * 3 + b.id.charCodeAt(b.id.length - 1)) % 4;
          const uF = nMod > 0 ? c0 * 3.6 - (len - nMod * 3.6) / 2 : c0 * 3.6 + (3.6 - len) / 2;
          // cada fachada arranca en la cota real de SU calle (en cuesta, la puerta queda a pie de acera)
          const fb = Math.min(base, (terrain.height(a[0], a[1]) + terrain.height(c[0], c[1])) / 2 + 0.04);
          const fS = Math.min(1.3, Math.max(0.62, (fl * FLOOR_H + 0.25) / (top - fb)));
          if (out && adj < 2 && ri === 0 && len >= 2.5 && !ruin) out.faces.push({ a, c, nx, nz, len, u0: uF, base: fb, top, vS: fS, floors: fl, flat, b });
          if (!geo) continue;
          const wt = flat ? top + PR : top;              // las azoteas llevan pretil
          if (ruin || (adj < 2 && len < 2.5)) {          // ruina o paño muy estrecho a la calle: liso, del color del muro
            const o = geo.HS.pos.length / 3;
            geo.HS.pos.push(a[0], bottom, a[1], c[0], bottom, c[1], c[0], wt, c[1], a[0], wt, a[1]);
            for (let k = 0; k < 4; k++) { geo.HS.nor.push(nx, 0, nz); geo.HS.col.push(wc[0], wc[1], wc[2]); }
            if (ccw) geo.HS.idx.push(o, o + 2, o + 1, o, o + 3, o + 2); else geo.HS.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
          }
          const W = ruin ? null : adj >= 2 ? WB : len < 2.5 ? null : WF;   // medianeras: muro ciego
          if (flat && I[pi].tejaroz && adj < 2 && ri === 0 && len >= 2) tejaroz(b, pi, a, c, nx, nz, len, wt, geo);
          if (flat) {
            // peto con grueso: cara interior retranqueada y albardilla volada por encima
            const ma = mit[i], mc = mit[(i + 1) % n], T = PRETIL_T;
            const ia = [a[0] - ma[0] * T, a[1] - ma[1] * T], ic = [c[0] - mc[0] * T, c[1] - mc[1] * T];
            const o2 = WB.pos.length / 3;
            WB.pos.push(ia[0], top, ia[1], ic[0], top, ic[1], ic[0], wt, ic[1], ia[0], wt, ia[1]);
            WB.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
            for (let k = 0; k < 4; k++) WB.nor.push(-nx, 0, -nz);
            if (ccw) WB.idx.push(o2, o2 + 1, o2 + 2, o2, o2 + 2, o2 + 3); else WB.idx.push(o2, o2 + 2, o2 + 1, o2, o2 + 3, o2 + 2);
            // albardilla (o cornisa volada si la ficha lo dice)
            const O = corn ? 0.2 : 0.04, I = T + 0.03, yc = wt + (corn ? 0.12 : 0.06);
            const oa = [a[0] + ma[0] * O, a[1] + ma[1] * O], oc = [c[0] + mc[0] * O, c[1] + mc[1] * O], ja = [a[0] - ma[0] * I, a[1] - ma[1] * I], jc = [c[0] - mc[0] * I, c[1] - mc[1] * I];
            const o3 = CAP.pos.length / 3;
            const yb = corn ? wt - 0.16 : wt - 0.03;
            CAP.pos.push(oa[0], yc, oa[1], oc[0], yc, oc[1], jc[0], yc, jc[1], ja[0], yc, ja[1], oa[0], yb, oa[1], oc[0], yb, oc[1], oc[0], yc, oc[1], oa[0], yc, oa[1]);
            for (let k = 0; k < 4; k++) { CAP.nor.push(0, 1, 0); CAP.col.push(capCol[0], capCol[1], capCol[2]); }
            for (let k = 0; k < 4; k++) { CAP.nor.push(nx, 0, nz); CAP.col.push(capCol[0] * 0.92, capCol[1] * 0.92, capCol[2] * 0.92); }
            if (ccw) CAP.idx.push(o3, o3 + 2, o3 + 1, o3, o3 + 3, o3 + 2, o3 + 4, o3 + 6, o3 + 5, o3 + 4, o3 + 7, o3 + 6);
            else CAP.idx.push(o3, o3 + 1, o3 + 2, o3, o3 + 2, o3 + 3, o3 + 4, o3 + 5, o3 + 6, o3 + 4, o3 + 6, o3 + 7);
            if (corn) {                                  // intradós de la cornisa
              const o4 = CAP.pos.length / 3;
              CAP.pos.push(a[0], yb, a[1], c[0], yb, c[1], oc[0], yb, oc[1], oa[0], yb, oa[1]);
              for (let k = 0; k < 4; k++) { CAP.nor.push(0, -1, 0); CAP.col.push(capCol[0] * 0.8, capCol[1] * 0.8, capCol[2] * 0.8); }
              if (ccw) CAP.idx.push(o4, o4 + 1, o4 + 2, o4, o4 + 2, o4 + 3); else CAP.idx.push(o4, o4 + 2, o4 + 1, o4, o4 + 3, o4 + 2);
            }
          }
          if (!W) continue;
          const o = W.pos.length / 3;
          W.pos.push(a[0], bottom, a[1], c[0], bottom, c[1], c[0], wt, c[1], a[0], wt, a[1]);
          W.uv.push(uF, (bottom - fb) * fS, uF + len, (bottom - fb) * fS, uF + len, (wt - fb) * fS, uF, (wt - fb) * fS);
          for (let k = 0; k < 4; k++) W.nor.push(nx, 0, nz);
          if (ccw) W.idx.push(o, o + 2, o + 1, o, o + 3, o + 2); else W.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
        }
      });
      if (!geo || ruin) continue;                  // ruina: muros bajos sin cubierta
      roofOf(b, pi, part, top, geo, false);
    }
    // porche: se decide al construir el detalle (ya con los estilos de fachada agrupados) y sin colisión
    const P = geo && porchOf(b);
    if (P) emitPorch(b, P, geo, wc);
  }
  // cubierta de un cuerpo (detallada, o simplificada para el volumen lejano con lod = true)
  // tono de la teja: color del censo (ficha o perfil) si lo hay, si no el de la ortofoto
  const roofTone = (b, pi) => { const o = info(b)[pi]; return o.tone ? o.tone.map(v => v * (1 + (h01(b.id, pi + 7) - 0.5) * 0.06)) : tejaTone(b, pi, o.col); };
  function roofOf(b, pi, part, top, geo, lod) {
    const o = info(b)[pi], kind = o.kind, col = o.col, seed = b.id + ':' + pi;
    if (kind === undefined) { flatRoof(part.p, part.h, top, 'gris', lod ? FAR_COL.gris : [1, 1, 1], lod ? { FL: () => geo.W } : geo, seed, null); return; }
    if (kind === 1) {
      const tone = roofTone(b, pi), st = roofStyle(b);
      if (o.cornice) st.ov = 0.16;                     // cornisa: vuelo corto
      const info = pitchedRoof(part.p, part.h, top, sideCtx(part.p, top), lod ? { TJ: geo.W, WB: geo.W, wallCol: geo.wallCol } : { TJ: geo.TJ, TJd: geo.D.TJd, WB: geo.HS, wallCol: wallCol(b) },
        { style: st, tone: lod ? tone.map((v, i) => v * FAR_COL.teja[i]) : tone, seed, lod });
      if (info) {
        // chimenea sobre el faldón, cerca de la cumbrera
        if (!lod && info.ob && h01(seed, 60) < 0.38 && info.ob.hu > 2.5) {
          const ob = info.ob, su = h01(seed, 61) < 0.5 ? 1 : -1, x = ob.c[0] + ob.u[0] * su * ob.hu * 0.4 + ob.v[0] * ob.hv * 0.18, z = ob.c[1] + ob.u[1] * su * ob.hu * 0.4 + ob.v[1] * ob.hv * 0.18;
          if (pointInPoly(x, z, part.p)) geo.D.put('chimenea', x, roofHeightAt(info, top, x, z) - 0.45, z, Math.atan2(-ob.u[1], ob.u[0]), 1, h01(seed, 62) < 0.75 ? [1, 1, 1] : [0.78, 0.5, 0.4]);
        }
        return;
      }
      if (lod) { flatRoof(part.p, part.h, top + 0.9, 'teja', tone.map((v, i) => v * FAR_COL.teja[i]), { FL: () => geo.W }, seed, null); return; }
    }
    // azotea
    const ob = obb(part.p), ar = Math.abs(area(part.p)), fin = flatFinish(b, part, col, ar);
    const tone = tintFor(fin, col, (h01(b.id, pi + 21) - 0.5) * 0.08);
    if (lod) { flatRoof(part.p, part.h, top + pretilOf(b, pi), fin, tone.map((v, i) => v * FAR_COL[fin][i]), { FL: () => geo.W }, seed, ob); return; }
    if (fin === 'chapa' && ob && !part.h && ar / ob.A > 0.9 && naveRoof(ob, top, tone, { FL: geo.FL, CAP: geo.D.CAP })) return;
    flatRoof(part.p, part.h, top, fin, tone, geo, seed, ob);
    if (kind === 0) flatProps(b, pi, part.p, top, ob, ar, o.floors, geo.D.put, fin);
  }

  // ---- teselas: edificios agrupados por la tesela de su primer vértice
  const tiles = new Map();
  for (const b of town.buildings) {
    const p0 = b.parts[0].p[0], bt = terrain.tileAt(p0[0], p0[1]), k = bt.i * 1000 + bt.j;
    let T = tiles.get(k); if (!T) tiles.set(k, T = { k, t: bt, list: [], near: null, far: null, nearV: false });
    T.list.push(b);
  }
  const out = { segs, faces };
  for (const b of town.buildings) walk(b, out, null);

  const f32 = (a, n) => a instanceof Float32Array ? new THREE.BufferAttribute(a, n) : new THREE.Float32BufferAttribute(a, n);
  const mk = (pos, nor, uv, col, idx, mat, normals) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', f32(pos, 3));
    if (nor) g.setAttribute('normal', f32(nor, 3));
    if (uv) g.setAttribute('uv', f32(uv, 2));
    if (col) g.setAttribute('color', f32(col, 3));
    g.setIndex(ArrayBuffer.isView(idx) ? new THREE.BufferAttribute(idx, 1) : idx); if (normals) g.computeVertexNormals();
    g.computeBoundingSphere();
    return new THREE.Mesh(g, mat);
  };
  const buf = () => ({ pos: [], nor: [], uv: [], col: [], idx: [] });
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _y = new THREE.Vector3(0, 1, 0), _c = new THREE.Color();
  // geometría detallada de una tesela, a trozos. Los remates de teja, las albardillas y los trastos de
  // azotea van aparte, por celdas de SUB m, y solo se ven en las celdas a menos de DETAIL m de la cámara
  function* nearGen(T) {
    const mats = roofMaterials(), PG = propGeometries();
    const walls = new Map(), flats = new Map(), cells = new Map();
    const getW = m => { let w = walls.get(m); if (!w) walls.set(m, w = { mat: m, pos: [], uv: [], nor: [], idx: [] }); return w; };
    const geo = {
      getW, WB: getW(blank), TJ: buf(), HS: { pos: [], nor: [], col: [], idx: [] }, D: null,
      FL: f => { let B = flats.get(f); if (!B) flats.set(f, B = buf()); return B; },
      cellOf: b => {
        const p = b.parts[0].p[0], i = Math.floor(p[0] / SUB), j = Math.floor(p[1] / SUB), k = i * 7919 + j; let D = cells.get(k);
        if (!D) {
          const props = new Map();
          cells.set(k, D = { cx: (i + 0.5) * SUB, cz: (j + 0.5) * SUB, TJd: buf(), CAP: { pos: [], nor: [], col: [], idx: [] }, props,
            put: (type, x, y, z, ry, sc, col) => { let L = props.get(type); if (!L) props.set(type, L = []); L.push(x, y, z, ry, sc, col[0], col[1], col[2]); } });
        }
        return D;
      },
    };
    for (const b of T.list) { walk(b, null, geo); if (slice()) yield; }
    const g = new THREE.Group(); g.name = 'edificios-' + T.k;
    for (const W of walls.values()) {
      if (!W.idx.length) continue;
      yield;
      // muros de toda la tesela: los arrays grandes se pasan a binario por partes (sin tirones al conducir)
      W.pos = new Float32Array(W.pos); yield; W.nor = new Float32Array(W.nor); yield; W.uv = new Float32Array(W.uv); yield;
      W.idx = W.pos.length / 3 > 65535 ? new Uint32Array(W.idx) : new Uint16Array(W.idx); yield;
      const m = mk(W.pos, W.nor, W.uv, null, W.idx, W.mat); m.castShadow = m.receiveShadow = true; g.add(m);
    }
    yield;
    if (geo.HS.idx.length) { const m = mk(geo.HS.pos, geo.HS.nor, null, geo.HS.col, geo.HS.idx, gableMat); m.castShadow = m.receiveShadow = true; m.name = 'hastiales'; g.add(m); }
    const TJ = geo.TJ;
    if (TJ.idx.length) { const m = mk(TJ.pos, TJ.nor, TJ.uv, TJ.col, TJ.idx, mats.teja); m.castShadow = m.receiveShadow = true; m.name = 'tejados'; g.add(m); }
    for (const [f, B] of flats) { if (!B.idx.length) continue; yield; const m = mk(B.pos, B.nor, B.uv, B.col, B.idx, mats.flat[f]); m.castShadow = f === 'chapa'; m.receiveShadow = true; m.name = 'azoteas-' + f; g.add(m); }
    T.dets = [];
    for (const D of cells.values()) {
      yield;
      const det = new THREE.Group(); det.name = 'detalle';
      if (D.TJd.idx.length) { const m = mk(D.TJd.pos, D.TJd.nor, D.TJd.uv, D.TJd.col, D.TJd.idx, mats.teja); m.receiveShadow = true; m.name = 'remates'; det.add(m); }
      if (D.CAP.idx.length) { const m = mk(D.CAP.pos, D.CAP.nor, null, D.CAP.col, D.CAP.idx, mats.cap); m.receiveShadow = true; m.name = 'albardillas'; det.add(m); }
      // todos los trastos de la celda en una sola llamada de dibujo (BatchedMesh: varias geometrías instanciadas)
      let ni = 0, nv = 0; for (const [type, L] of D.props) { ni += L.length / 8; nv += PG[type].attributes.position.count; }
      if (ni) {
        const bm = new THREE.BatchedMesh(ni, nv, 0, mats.prop); bm.name = 'trastos'; bm.castShadow = true; bm.receiveShadow = true;
        for (const [type, L] of D.props) {
          const gid = bm.addGeometry(PG[type]);
          for (let k = 0; k < L.length; k += 8) {
            const id = bm.addInstance(gid); _p.set(L[k], L[k + 1], L[k + 2]); _q.setFromAxisAngle(_y, L[k + 3]); _s.setScalar(L[k + 4]);
            bm.setMatrixAt(id, _m.compose(_p, _q, _s)); bm.setColorAt(id, _c.setRGB(L[k + 5], L[k + 6], L[k + 7]));
          }
        }
        bm.computeBoundingSphere(); bm.computeBoundingBox();
        det.add(bm);
      }
      if (!det.children.length) continue;
      g.add(det); T.dets.push({ g: det, cx: D.cx, cz: D.cz });
    }
    freeAfterUpload(g);
    T.near = g; group.add(g); setVis(T);
  }

  // ---- volumen lejano: muros encalados y cubiertas simplificadas, todo con color por vértice en una malla
  const farWallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .95 });
  function* farGen(T) {
    const W = { pos: [], nor: [], col: [], idx: [] };
    for (const b of T.list) {
      if (skipIds?.has(b.id)) continue;
      let hs = 0; for (let k = 0; k < b.id.length; k++) hs = (hs * 31 + b.id.charCodeAt(k)) >>> 0;
      const tint = 0.9 + (hs % 100) / 1000, wh = wallHex(b, false), wl = wh && hexLin(wh);
      if (wl) SV.muroLejos++;
      const cr = wl ? wl[0] : 0.93 * tint, cg = wl ? wl[1] : 0.91 * tint, cb = wl ? wl[2] : 0.87 * tint;
      const bottom = b.g0 - 1.5, fgeo = { W, wallCol: [cr, cg, cb] };
      for (let pi = 0; pi < b.parts.length; pi++) {
        const part = b.parts[pi];
        if (part.f <= 0 || part.p.length < 3) continue;
        const kind = kindOf(b, pi), top = partTop(b, pi), wt = kind === 0 ? top + pretilOf(b, pi) : top;
        const ring = part.p, ccw = area(ring) > 0;
        for (let i = 0, nn = ring.length; i < nn; i++) {
          const a = ring[i], c = ring[(i + 1) % nn], dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.3) continue;
          const s = ccw ? 1 : -1, nx = s * dz / len, nz = -s * dx / len, o = W.pos.length / 3;
          W.pos.push(a[0], bottom, a[1], c[0], bottom, c[1], c[0], wt, c[1], a[0], wt, a[1]);
          for (let k = 0; k < 4; k++) { W.nor.push(nx, 0, nz); W.col.push(cr, cg, cb); }
          if (ccw) W.idx.push(o, o + 2, o + 1, o, o + 3, o + 2); else W.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
        }
        if (!info(b)[pi].ruin) try { roofOf(b, pi, part, top, fgeo, true); } catch (e) { console.warn('cubierta lejana', b.id, e); }
      }
      if (slice()) yield;
    }
    yield;
    const g = new THREE.Group(); g.name = 'edificios-lejos-' + T.k;
    if (W.idx.length) g.add(mk(W.pos, W.nor, null, W.col, W.idx, farWallMat));
    freeAfterUpload(g);
    T.far = g; group.add(g); setVis(T);
  }
  function setVis(T) {
    if (T.far) T.far.visible = !(T.near && T.nearV); if (T.near) T.near.visible = T.nearV;
    if (T.dets) for (const d of T.dets) d.g.visible = allDet || Math.hypot(Math.max(Math.abs(camX - d.cx) - SUB / 2, 0), Math.max(Math.abs(camZ - d.cz) - SUB / 2, 0)) < DETAIL;
  }
  let camX = 0, camZ = 0, allDet = false;
  // BatchedMesh guarda matrices y colores en texturas propias que disposeTree no suelta
  const dispose = g => { g.traverse(o => { if (o.isBatchedMesh) { o._matricesTexture?.dispose(); o._indirectTexture?.dispose(); o._colorsTexture?.dispose(); } }); disposeTree(g); };

  const stream = opt.stream;
  if (!stream) {                                  // sin streaming: todo el detalle de una vez
    allDet = true;
    for (const T of tiles.values()) { T.nearV = true; const it = nearGen(T); while (!it.next().done); }
    return { group, segs, faces, update() {}, tiles, survey: SV };
  }
  // las texturas de fachada (facades.js) se pintan la primera vez que se piden: se precalientan todas en la
  // carga para que entrar en una zona con un estilo nuevo no dé un tirón
  if (wallMaterial) stream.request('bmat', -1, function* () { for (const b of town.buildings) { if (!skipIds.has(b.id)) wallMaterial(b); if (slice()) yield; } });
  const dist = (T, x, z) => { const t = T.t, S = terrain.S; return Math.hypot(Math.max(t.x0 - x, 0, x - t.x0 - S), Math.max(t.zN - z, 0, z - t.zN - S)); };
  function update(x, z) {
    camX = x; camZ = z;
    // se construye el detalle hasta BLD_NEAR (como antes: nada de obra nueva al conducir), pero solo se ve hasta LOD.blds
    const NEAR = opt.near ?? BLD_NEAR, VIS = Math.min(NEAR, LOD.blds);
    for (const T of tiles.values()) {
      const d = dist(T, x, z), kN = 'bn' + T.k, kF = 'bf' + T.k;
      if (!T.far && !stream.has(kF)) stream.request(kF, 400 + d, () => farGen(T));
      if (d < NEAR) {
        if (!T.near) stream.request(kN, d, () => nearGen(T));
        T.nearV = d < VIS;
      } else {
        T.nearV = false;
        if (d > NEAR + BLD_FAR_KEEP) { stream.cancel(kN); if (T.near) { dispose(T.near); T.near = null; T.dets = null; } }
      }
      setVis(T);
    }
  }
  return { group, segs, faces, update, tiles, survey: SV, stats: () => ({ survey: SV, near: [...tiles.values()].filter(T => T.near).length, far: [...tiles.values()].filter(T => T.far).length, tiles: tiles.size }) };
}
