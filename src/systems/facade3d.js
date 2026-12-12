// Relieve real sobre las fachadas, colocado exactamente donde la textura de src/facades.js pinta cada
// hueco (módulos de 3.6 m × planta, centrados en cada paño):
//  · huecos con grosor: recercados y jambas salientes, alféizares, puertas de madera con cuarterones y
//    tirador, portones de cochera con lamas, cajones de persiana, contraventanas, umbrales
//  · balcones con losa y baranda de forja, rejas voladas, macetas, aparatos de aire
//  · coronación: cornisas, aleros con tejas en volumen, canalones y bajantes, albardillas y remates
//    cerámicos de pretil
//  · zócalo pintado en relieve con color propio de cada casa
//  · comercios: rótulos con el nombre real del POI más cercano, cruz de farmacia, toldos y terrazas
// Los huecos que quedan cortados por una esquina o por la coronación se tapan con un parche de muro.
//
// Coste: por celda cercana de 100 m, 1 malla instanciada de cajas (las piezas finas se recortan con
// .count a media distancia) + 1 de forja + 1 de tejas + 1 de rótulos (si hay); la coronación lejana
// va fusionada en celdas de 400 m (1 llamada cada una).
import * as THREE from 'three';
import { hasShopLabel, lettering, storefront, baysOf, drawFront, drawLabel, packSigns } from '../storefronts.js';
import { alzadoNave } from '../naves-material.js';
import { facadeStyle, facadeGroup, moduleHoles, prepareFacades, surveyOf, MODULE_W, FLOOR_H, FACADE_COLS as COLS, setWindowGlow, setShopGlow, nightCurves } from '../facades.js';
import { pointInPoly, inPolygon } from '../collide.js';
import { freeAfterUpload, disposeTree, slice } from '../stream.js';
import { LOD } from '../lod.js';
import { matchEntrances } from '../entrances.js';
import { relieveCasa, escalaCasa } from '../casas-material.js';

// distancias (relieve cercano, piezas finas, tejas, coronación lejana): LOD.facade* en src/lod.js, por calidad.
// Construcción perezosa: las celdas se hornean un poco antes de verse y se liberan bastante después.
const CELL = 100, FAR_CELL = 200;


function ironTexture() {            // forja sobre fondo transparente: mitad alta = reja de forja, mitad baja = pletina lisa
  const W = 256, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  g.clearRect(0, 0, W, H); g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff';     // blanco: el color va por instancia (ficha grilleColor; si no, hierro negro)
  const n = 8, bw = W / n;
  // --- forja (y 0..256): barrotes con nudos, pasamanos, banda de ces y anillas
  const F = 256;
  for (let i = 0; i < n; i++) { const x = (i + 0.5) * bw; g.fillRect(x - 4, 0, 8, F); g.fillRect(x - 7, F * 0.5 - 6, 14, 12); }
  g.fillRect(0, 0, W, 12); g.fillRect(0, F - 12, W, 12); g.fillRect(0, F * 0.16, W, 7); g.fillRect(0, F * 0.84 - 7, W, 7);
  g.lineWidth = 4;
  for (let i = 0; i < n; i++) {                       // ces enfrentadas entre barrotes (banda alta)
    const x0 = (i + 0.5) * bw, x1 = x0 + bw, xm = (x0 + x1) / 2, y0 = 12, y1 = F * 0.16;
    g.beginPath(); g.arc(xm - bw * 0.18, (y0 + y1) / 2, (y1 - y0) * 0.32, Math.PI * 0.4, Math.PI * 1.6, false); g.stroke();
    g.beginPath(); g.arc(xm + bw * 0.18, (y0 + y1) / 2, (y1 - y0) * 0.32, Math.PI * 1.4, Math.PI * 0.6, false); g.stroke();
    g.beginPath(); g.arc(xm, F * 0.92, (F * 0.08) * 0.62, 0, Math.PI * 2); g.stroke();    // anillas abajo
  }
  // --- pletina lisa (y 256..512): barrotes planos y tres travesaños
  for (let i = 0; i < n; i++) g.fillRect((i + 0.5) * bw - 3, F, 6, F);
  g.fillRect(0, F, W, 9); g.fillRect(0, H - 9, W, 9); g.fillRect(0, F + F * 0.5 - 4, W, 8);
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function strHash(s) { let h = 2166136261; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 2246822507); return (h ^ (h >>> 13)) >>> 0; }
function rnd(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = (R, a) => a[Math.floor(R() * a.length) % a.length];

// paletas de relieve: la textura es compartida por estilo; el relieve da los colores de cada PROMOCIÓN
// (recercados, zócalo pintado, carpintería, cochera). En el casco cada casa va por libre; en las hileras de
// adosados todas iguales salvo alguna casa reformada, y a veces el zócalo alterna de color casa a casa.
const SIGN_COL = ['#1f6a4a', '#9a2f2a', '#2b5d8a', '#3a3a3a', '#b5892f', '#6a2c5a'];
const ANTR = '#33363a';
const AWN = 4;      // toldos al azar: los 4 primeros de rayas (verde, almagra, azul, albero)
// toldos del atlas: 8 de rayas con blanco y 8 lisos (los de los locales salen de la ficha: awning o la nota)
const AWN_COL = ['#2e7d57', '#9a2f2a', '#2b5d8a', '#c08a2a', '#b8282a', '#6b6f73', '#5a3a24', '#2a2b2d',
  '#2a2b2d', '#e0b52a', '#b8282a', '#efe9d8', '#2e7d57', '#2b5d8a', '#5a3a24', '#6b6f73'];
const AWN_N = AWN_COL.length, AWN_STRIPED = 8;
const AWN_WORD = [[/toldos? (?:de )?(?:color )?negro|toldo (?:gris )?oscuro|toldo antracita/i, 8], [/toldos? marr[oó]n/i, 14], [/toldos? amarill/i, 9], [/toldos? roj/i, 10],
  [/toldos? blanc|toldos? crema|toldos? beige/i, 11], [/toldos? verde/i, 0], [/toldos? azul/i, 2], [/toldos? gris/i, 15]];
const awnOf = note => { for (const [re, i] of AWN_WORD) if (re.test(note || '')) return i; return -1; };
// toldo de un local: ficha (awning: hex → el liso más parecido, «rayas #hex» → el de rayas; palabra; false sin
// toldo) o, si no, lo que diga la nota
const hexRgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
function awnIdx(F, note) {
  const a = F?.awning;
  if (a === false || a === 'no' || a === 'ninguno') return -1;
  if (typeof a === 'string' && a) {
    const m = a.match(/#?[0-9a-f]{6}/i);
    if (m) {
      const c = hexRgb(m[0][0] === '#' ? m[0] : '#' + m[0]), striped = /raya/i.test(a);
      let bi = -1, bd = 1e9;
      for (let i = striped ? 0 : AWN_STRIPED; i < (striped ? AWN_STRIPED : AWN_N); i++) { const q = hexRgb(AWN_COL[i]), d = (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2 + (q[2] - c[2]) ** 2; if (d < bd) { bd = d; bi = i; } }
      return bi;
    }
    const w = awnOf('toldo ' + a); if (w >= 0) return w;
  }
  return awnOf(note);
}

const HEXC = v => (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim()) ? (v.trim()[0] === '#' ? v.trim() : '#' + v.trim()) : null);
const DOOR_T = { madera: 'wood', metal: 'panel', aluminio: 'panel', forja: 'panel' };
const IRON_COL = '#16171a', _gc = new THREE.Color();
function palette(b, S, F) {
  const P = rulePalette(b, S);
  P.wall = S.wall; P.wall2 = S.upBrick || S.wall; P.doorType = S.door2; P.balc = null; P.edge = null; P.rejaPlain = S.reja === 'plana'; P.shutC = P.carp;
  if (!F) return P;
  // censo casa a casa: lo visto en la calle manda sobre la regla de la promoción
  const wall = HEXC(F.wall), wall2 = HEXC(F.wall2);
  if (wall) { P.wall = wall; P.wall2 = S.upBrick ? P.wall2 : wall; }
  if (wall2) P.wall2 = wall2;
  if (HEXC(F.trim)) { P.trim = HEXC(F.trim); P.colTrim = P.trim.toLowerCase() !== P.wall.toLowerCase(); }
  else if (F.trim === null) { P.trim = P.wall; P.colTrim = false; }
  else if (!P.colTrim) P.trim = P.wall;
  if (HEXC(F.plinth)) P.zoc = HEXC(F.plinth); else if (F.plinth === null) P.zoc = P.wall;
  P.zocSurvey = HEXC(F.plinth) || (F.plinth === null ? P.wall : null);
  if (F.plinth === null || F.plinthMat === null) P.zocH = 0; else if (+F.plinthH > 0) P.zocH = Math.min(3.9, +F.plinthH);
  if (HEXC(F.doorColor)) P.carp = HEXC(F.doorColor);
  if (HEXC(F.garageColor)) P.gate = HEXC(F.garageColor);
  if (DOOR_T[F.door]) P.doorType = S.door2 === 'stud' && F.door === 'madera' ? 'stud' : DOOR_T[F.door];
  P.doorForja = F.door === 'forja';
  if (F.grilles) { P.reja = F.grilles !== 'ninguna'; P.rejaPlain = F.grilles === 'plana'; if (!P.reja) P.rejaUp = false; }
  if (F.shutters) P.shutters = F.shutters === 'contraventana';
  if (HEXC(F.grilleColor)) P.grille = HEXC(F.grilleColor);
  P.shutC = HEXC(F.shutterColor) || P.carp;
  if (F.balcony) P.balc = F.balcony;
  if (F.roofEdge) P.edge = F.roofEdge;
  if (F.windows === 'pvc' || F.windows === 'aluminio_blanco') P.pvc = '#e4e3de';
  return P;
}
function rulePalette(b, S) {
  const gr = facadeGroup(b), R = rnd(strHash(b.id) ^ 0x2545f491);
  const casco = S.fam === 'casco' || S.fam === 'bloque' || gr.n === 1;
  const RG = casco ? R : rnd(strHash(gr.key) ^ 0x7f4a7c15);
  const own = !casco && R() < (S.fam === 'adosado' ? 0.12 : 0.2);           // casa reformada por su dueño
  const RO = own ? R : RG;
  const trim = S.patTrim || S.trimT === 'none' ? null : S.trimT === 'relief' ? S.wall : pick(RG, S.trimSet);
  let zoc = pick(RG, S.zocSet);
  if (S.fam === 'adosado' && S.zocSet.length > 1 && strHash(gr.key) % 3 === 0) zoc = S.zocSet[gr.i % 2];   // zócalos alternos
  const modern = S.modern || S.chalet;
  return {
    R,
    carp: pick(RO, S.carpSet),
    trim: trim || S.wall,
    colTrim: !!trim && trim !== S.wall,
    frames: !S.patTrim && S.trimT !== 'none',
    zoc: own && R() < 0.5 ? pick(R, S.zocSet) : zoc,
    gate: pick(RO, S.gateSet),
    sign: S.sign ? (R() < 0.4 ? S.sign : pick(R, SIGN_COL)) : pick(R, SIGN_COL),
    awn: Math.floor(R() * AWN),
    shutters: S.fam === 'casco' && S.kind === 'res' && R() < 0.12,
    gutter: (b.lidar || b.src === 'ign' || (b.year | 0) >= 1960) && R() < 0.75,
    pvc: R() < 0.5 ? '#e4e3de' : R() < 0.5 ? '#8c8f92' : '#9a5a3c',
    remates: !modern && !b.lidar && b.src !== 'ign' && R() < 0.5,
    reja: S.reja ? (casco ? R() < 0.92 : RG() < 0.85 || own) : false,
    rejaUp: S.rejaUp ? RG() < 0.6 : false,
    tejadillo: S.tejadillo ? RG() < 0.7 : false,
    ac: S.fam === 'moderno' ? 0 : S.fam === 'casco' ? 0.12 : 0.2,
  };
}

// colores con nombre de las notas del censo y marcas con rótulo corporativo conocido
const COLW = { azul: '#1f4f9a', blanco: '#f4f2ec', negro: '#1d1f22', verde: '#1f7a44', rojo: '#b8262a', gri: '#6b6f73', gris: '#6b6f73', amarillo: '#e8b923', naranjo: '#e07a1f', marron: '#5a3a24', burdeo: '#6e1f2a', dorado: '#b8922f', morado: '#5a3a7a' };
const BRANDS = [[/caixabank/i, { bg: '#f4f4f2', fg: '#0d6fb8' }], [/caja rural/i, { bg: '#0b7a3e', fg: '#ffffff' }], [/^dia\b|maxi dia/i, { bg: '#e2231a', fg: '#ffffff' }], [/unicaja/i, { bg: '#f4f4f2', fg: '#00843d' }], [/santander/i, { bg: '#ec0000', fg: '#ffffff' }], [/correos/i, { bg: '#ffcd00', fg: '#003b7a' }]];
const lumHex = h => { const n = parseInt(String(h).slice(1), 16); return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; };
// nombres reales de comercios (POIs) que se rotulan
const SIGN_POI = {
  pharmacy: { bg: '#0d7a3e', fg: '#ffffff', text: () => 'FARMACIA', sub: n => n, cross: true },
  supermarket: { bg: '#d8232a', fg: '#ffffff', text: n => n },
  cafe: { bg: '#5a2d17', fg: '#f3dfb6', text: n => n, terrace: true },
  bar: { bg: '#3b2a1e', fg: '#f3dfb6', text: n => n, terrace: true },
  restaurant: { bg: '#3b2a1e', fg: '#f3dfb6', text: n => n, terrace: true },
  convenience: { bg: '#1f4f8a', fg: '#ffffff', text: n => n },
  tobacco: { bg: '#7a1d1d', fg: '#f6e27a', text: () => 'ESTANCO', sub: n => n },
  bakery: { bg: '#8a5a2a', fg: '#fff3dc', text: n => n || 'PANADERÍA' },
  hairdresser: { bg: '#2a2a2a', fg: '#ffffff', text: n => n },
};

// noche: ventanas, escaparates, rótulos y focos de los hitos siguen la hora del ciclo de luz (ambience), como
// las farolas; se lee la hora cada fotograma (barato) y solo se tocan uniforms compartidos
function nightDriver(ctx) {
  let last = '';
  return sign => {
    const amb = ctx.ambience; if (!amb) return;
    const dark = Math.sqrt(Math.max(0, Math.min(1, amb.night ?? 0)));
    const N = nightCurves(amb.hour ?? 12, dark), key = N.win.toFixed(3) + N.frac.toFixed(3) + N.shop.toFixed(3);
    if (key === last) return; last = key;
    setWindowGlow(N.win, N.frac); setShopGlow(N.shop);
    if (sign) sign.emissiveIntensity = 0.35 + 1.1 * N.shop;
  };
}

// Comprueba el ancho del umbral en dos secciones paralelas a la fachada.
// sightBlocked solo considera obra fija, incluso si hay un coche aparcado delante.
function cutsEntrance(f, t, hole, collider) {
  if (!/^(door|bigdoor|garage|porch|portal|shutter)$/.test(hole.k)) return false;
  const dx = (f.c[0]-f.a[0])/f.len, dz = (f.c[1]-f.a[1])/f.len;
  const w = hole.d.w*.5, cx = f.a[0]+dx*t, cz = f.a[1]+dz*t;
  for (const offset of [.12,.45]) {
    const x = cx+offset*f.nx, z = cz+offset*f.nz;
    if (collider.sightBlocked(x-w*dx,z-w*dz,x+w*dx,z+w*dz,.35)) return true;
  }
  return false;
}

function alignEntrances(faces,collider,addresses,numberPlates) {
  const targets = matchEntrances(faces,addresses);
  let adjusted = 0, surveyed = 0;
  for (const f of faces) {
    if (f.casaUV) continue;  // la posición de cada hueco ya está fijada en el alzado
    const S = facadeStyle(f.b);
    if (!S.ground || S.kind === 'ind' || S.kind === 'obra') continue;
    const count = offset => {
      let open = 0, cut = 0, clipped = 0;
      for (let k=Math.floor(offset/MODULE_W); k*MODULE_W < offset+f.len; k++) {
        const col = ((k%COLS)+COLS)%COLS, left = k*MODULE_W-offset;
        for (const h of moduleHoles(S,S.ground[col],true)) {
          if (left+h.ext.x0 < 0 || left+h.ext.x1 > f.len) { clipped++; continue; }
          if (cutsEntrance(f,left+h.cx,h,collider)) cut++;
          else if (h.d.y < .1 && h.k !== 'clad') open++;
        }
      }
      return { open, cut, clipped };
    };
    const target = targets.get(f);
    if (target) {
      // Fase común de la textura y del relieve, incluida la recarga de la celda.
      // El hueco, su marco y el umbral deben caber por completo en la pared.
      const {t,d,a} = target;
      let chosen;
      for (let col=0; col<COLS; col++) for (const h of moduleHoles(S,S.ground[col],true)) {
        if (!/^(door|bigdoor|portal|porch)$/.test(h.k)) continue;
        const left = t - h.cx, x0 = left+h.ext.x0, x1 = left+h.ext.x1;
        if (x0 < 0 || x1 > f.len || f.base+h.ext.y1/f.vS > f.top-.12 || cutsEntrance(f,t,h,collider)) continue;
        const period = COLS * MODULE_W, u = ((col*MODULE_W-left)%period+period)%period;
        const {cut,clipped} = count(u);
        if (!chosen || cut < chosen.cut || (cut === chosen.cut && clipped < chosen.clipped)) chosen = {u,cut,clipped,x0,x1};
      }
      if (chosen) {
        f.u0 = chosen.u;
        f.obstructed = chosen.cut > 0;
        f.entrance = { t, d };
        surveyed++;
        const plate = numberPlates?.get(a);
        if (plate && plate.nx*f.nx+plate.nz*f.nz > .999) {
          // Mantener el azulejo sobre el revoco, a un lado del marco.
          const p = chosen.x1+.16 < f.len-.13 ? chosen.x1+.16 : chosen.x0-.16;
          if (p > .13) {
            plate.move(f.a[0]+(f.c[0]-f.a[0])*p/f.len, f.a[1]+(f.c[1]-f.a[1])*p/f.len);
          }
        }
        continue;
      }
    }
    const original = count(f.u0);
    if (!original.cut) continue;
    // Rotar módulos del MISMO estilo. Priorizar conservar el acceso en el paño.
    let best = original, start = f.u0;
    for (let i=1; i<COLS; i++) {
      const offset = f.u0+i*MODULE_W, alt = count(offset);
      if (alt.cut >= original.cut || alt.open < original.open || alt.open === 0) continue;
      if (alt.cut < best.cut || (alt.cut === best.cut && alt.open < best.open)) {
        best = alt;
        start = offset;
      }
    }
    if (start !== f.u0) { f.u0 = start; adjusted++; }
    if (best.cut) f.obstructed = true;
  }
  return { adjusted, surveyed };
}

export function init(ctx) {
  const night = nightDriver(ctx);
  const faces = ctx.blds?.faces; if (!faces?.length || ctx.query.get('relieve') === '0') return { update() { night(null); } };
  const { town, terrain } = ctx;
  const gh = (x, z) => terrain.height(x, z);
  // estilos por promoción: se agrupan los edificios antes de pintar ninguna textura (fracción de azotea por edificio)
  {
    const fl = new Map(), tot = new Map();
    for (const f of faces) { tot.set(f.b.id, (tot.get(f.b.id) || 0) + f.len); if (f.flat) fl.set(f.b.id, (fl.get(f.b.id) || 0) + f.len); }
    const flat = new Map(); for (const [id, L] of tot) flat.set(id, (fl.get(id) || 0) / L);
    prepareFacades(town, { flat });
  }

  const { adjusted, surveyed } = alignEntrances(faces,ctx.collider,
    town.addresses?.filter(a => !ctx.gateAddresses?.has(a)),ctx.numberPlates);

  // ---------------- materiales
  const iron = new THREE.MeshStandardMaterial({ map: ironTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.5, color: 0xffffff });
  iron.onBeforeCompile = sh => {   // los barrotes mantienen su paso (0.85 m por repetición) con cualquier anchura de panel
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_INSTANCING\n\tvMapUv.x *= length( instanceMatrix[ 0 ].xyz ) / 0.85;\n\tvMapUv.y = vMapUv.y * 0.5 + ( length( instanceMatrix[ 2 ].xyz ) > 1.5 ? 0.0 : 0.5 );\n#endif');
  };
  iron.customProgramCacheKey = () => 'facade3d-iron2';
  const stone = new THREE.MeshStandardMaterial({ roughness: 0.85, color: 0xffffff });
  const trimMat = new THREE.MeshStandardMaterial({ roughness: 0.92, vertexColors: true, side: THREE.DoubleSide });
  const tileMat = new THREE.MeshStandardMaterial({ roughness: 0.8, vertexColors: true, side: THREE.DoubleSide });

  // ---------------- índices espaciales: volúmenes edificados y calzada (para porches y terrazas)
  const G = 20, bgrid = new Map();
  for (const b of town.buildings) for (const part of b.parts) {
    if (part.p.length < 3) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const q of part.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(z0 / G); j <= Math.floor(z1 / G); j++) {
      const k = i * 100003 + j; let a = bgrid.get(k); if (!a) bgrid.set(k, a = []); a.push(part.p);
    }
  }
  const inBuilding = (x, z) => { const a = bgrid.get(Math.floor(x / G) * 100003 + Math.floor(z / G)); return !!a && a.some(p => pointInPoly(x, z, p)); };
  const roadway = town.roadway || [];
  const inRoad = (x, z) => roadway.some(r => inPolygon(r, x, z));
  const inOwn = (b, x, z) => b.parts.some(p => p.f > 0 && pointInPoly(x, z, p.p));
  const tgrid = new Map();                                 // troncos de árbol (alcorques): las terrazas los esquivan
  for (const tr of [...(town.trees || []), ...(town.realTrees || [])]) { const k = Math.floor(tr[0] / 4) * 100003 + Math.floor(tr[1] / 4); let a = tgrid.get(k); if (!a) tgrid.set(k, a = []); a.push(tr); }
  const nearTree = (x, z, r) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = tgrid.get((Math.floor(x / 4) + i) * 100003 + Math.floor(z / 4) + j); if (a) for (const tr of a) if (Math.hypot(tr[0] - x, tr[1] - z) < r) return true; } return false; };
  // mobiliario urbano ya colocado (props-street: bancos, papeleras, maceteros, contenedores, señales…) y
  // segmentos de colisión (hitos, tapias, quioscos): las terrazas de bar no se montan encima
  const occ = new Map(), OG = 3;
  {
    const R0 = { bancos: 1.2, contenedores: 1.2, maceteros: 1.0, fuentesBeber: 0.8, buzon: 0.7, armarios: 0.7, quioscos: 2.5 };
    const dbg = ctx.scene.getObjectByName('street')?.userData.debug || {};
    for (const [k, L] of Object.entries(dbg)) {
      if (!Array.isArray(L) || /tapa|alcorque|cable/i.test(k)) continue;
      const r = R0[k] ?? 0.55;
      for (const p of L) { if (!p) continue; const key = Math.floor(p[0] / OG) * 100003 + Math.floor(p[1] / OG); let a = occ.get(key); if (!a) occ.set(key, a = []); a.push([p[0], p[1], r]); }
    }
  }
  const furnitureNear = (x, z, r) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = occ.get((Math.floor(x / OG) + i) * 100003 + Math.floor(z / OG) + j); if (a) for (const q of a) if (Math.hypot(q[0] - x, q[1] - z) < r + q[2]) return true; }
    return false;
  };
  const clearOf = (x, z, r) => !ctx.collider?.clearance || ctx.collider.clearance(x, z, r + 0.5) >= r;
  const plazas = (town.areas || []).filter(a => a.k === 'plaza');
  const nearPlaza = (x, z) => plazas.some(a => { if (pointInPoly(x, z, a.p)) return true; for (let i = 0; i < a.p.length; i++) { const p = a.p[i], q = a.p[(i + 1) % a.p.length]; if (segDist(x, z, p[0], p[1], q[0], q[1]) < 10) return true; } return false; });

  // ---------------- celdas
  // celdas: solo la lista de fachadas; la geometría se hornea al acercarse (ver más abajo)
  const cells = new Map(), far = new Map();
  const cellOf = (x, z) => {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), k = i * 4099 + j; let c = cells.get(k);
    if (!c) cells.set(k, c = { k, cx: (i + .5) * CELL, cz: (j + .5) * CELL, faces: [], group: null });
    return c;
  };
  const farOf = (x, z) => { const i = Math.floor(x / FAR_CELL), j = Math.floor(z / FAR_CELL), k = i * 4099 + j; let c = far.get(k); if (!c) far.set(k, c = { k, cx: (i + .5) * FAR_CELL, cz: (j + .5) * FAR_CELL, faces: [], mesh: null }); return c; };
  const nearAcc = () => ({ coarse: [], fine: [], iron: [], tiles: { pos: [], col: [], idx: [] }, signs: { pos: [], uv: [], idx: [] }, reqs: [] });
  const farAcc = () => ({ pos: [], col: [], idx: [], nor: [] });
  const col = new THREE.Color();
  const C = hex => { col.set(hex); return [col.r, col.g, col.b]; };
  const Cm = (hex, k) => { col.set(hex).multiplyScalar(k); return [col.r, col.g, col.b]; };
  const hash = (a, b) => { let h = (Math.imul(a | 0, 73856093) ^ Math.imul(b | 0, 19349663)) >>> 0; h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0; return (h & 0xffff) / 0xffff; };
  function quad(T, p0, p1, p2, p3, c) {
    if (!T) return; const o = T.pos.length / 3;
    for (const p of [p0, p1, p2, p3]) { T.pos.push(p[0], p[1], p[2]); T.col.push(c[0], c[1], c[2]); }
    T.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    if (T.nor) {                       // normal del cuadrilátero (producto de las diagonales): evita computeVertexNormals al hornear
      const ax = p2[0] - p0[0], ay = p2[1] - p0[1], az = p2[2] - p0[2], bx = p3[0] - p1[0], by = p3[1] - p1[1], bz = p3[2] - p1[2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      T.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    }
  }

  // rótulos: se reúnen primero y luego se pinta el atlas
  const signPos = [];
  let nBoxes = 0, nSigns = 0;

  // ---------------- POIs comerciales → fachada más cercana (< 12 m)
  const poiFace = new Map(), FG = 60, fgrid = new Map();
  faces.forEach((f, i) => { const k = Math.floor(f.a[0] / FG) * 100003 + Math.floor(f.a[1] / FG); let a = fgrid.get(k); if (!a) fgrid.set(k, a = []); a.push(i); });
  for (const poi of town.pois || []) {
    const st = SIGN_POI[poi.k]; if (!st || !poi.n) continue;
    let best = null, bd = Infinity;
    const near = [];                                       // fachadas a menos de 60 m en x y z, en el orden original
    for (let i = Math.floor((poi.p[0] - 60) / FG); i <= Math.floor((poi.p[0] + 60) / FG); i++) for (let j = Math.floor((poi.p[1] - 60) / FG); j <= Math.floor((poi.p[1] + 60) / FG); j++) for (const id of fgrid.get(i * 100003 + j) || []) near.push(id);
    near.sort((a, b) => a - b);
    for (const id of near) {
      const f = faces[id];
      if (f.len < 2.4 || Math.abs(f.a[0] - poi.p[0]) > 60 || Math.abs(f.a[1] - poi.p[1]) > 60) continue;
      const d = segDist(poi.p[0], poi.p[1], f.a[0], f.a[1], f.c[0], f.c[1]);
      // el POI debe quedar delante de la fachada (o justo dentro del edificio, si el punto está en el portal);
      // se prefieren los locales comerciales y los paños anchos
      const front = (poi.p[0] - f.a[0]) * f.nx + (poi.p[1] - f.a[1]) * f.nz;
      if (d >= 12 || front < -3) continue;
      const score = d - (f.b.use === 'retail' ? 3 : 0) - Math.min(f.len, 8) * 0.15;
      if (score < bd) { bd = score; best = f; }
    }
    if (best) { const L = poiFace.get(best) || []; L.push({ poi, st }); poiFace.set(best, L); }
  }

  // ---------------- censo casa a casa: calle de cada fachada (fichas por fachada) y rótulos reales de los locales
  {
    const RG = 40, rgrid = new Map();
    for (const r of town.roads || []) {
      if (!r.n || !r.p || /footway|path|cycleway|steps|track/.test(r.k || '')) continue;
      for (let i = 0; i + 1 < r.p.length; i++) {
        const a = r.p[i], c = r.p[i + 1];
        for (let x = Math.floor(Math.min(a[0], c[0]) / RG); x <= Math.floor(Math.max(a[0], c[0]) / RG); x++) for (let z = Math.floor(Math.min(a[1], c[1]) / RG); z <= Math.floor(Math.max(a[1], c[1]) / RG); z++) {
          const k = x * 100003 + z; let L = rgrid.get(k); if (!L) rgrid.set(k, L = []); L.push([a, c, r.n]);
        }
      }
    }
    const streetOf = f => {
      const mx = (f.a[0] + f.c[0]) / 2 + f.nx * 3, mz = (f.a[1] + f.c[1]) / 2 + f.nz * 3, ex = (f.c[0] - f.a[0]) / f.len, ez = (f.c[1] - f.a[1]) / f.len;
      let best = null, bs = 25;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, c, n] of rgrid.get((Math.floor(mx / RG) + i) * 100003 + Math.floor(mz / RG) + j) || []) {
        const L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, par = Math.abs(((c[0] - a[0]) * ex + (c[1] - a[1]) * ez) / L);
        const sc = segDist(mx, mz, a[0], a[1], c[0], c[1]) + (1 - par) * 10;
        if (sc < bs) { bs = sc; best = n; }
      }
      f.streetD = bs;
      return best;
    };
    // ¿la fachada da a un patio o a la trasera de otra casa? (hay otro edificio justo delante)
    const blocked = f => { const mx = (f.a[0] + f.c[0]) / 2, mz = (f.a[1] + f.c[1]) / 2; return [1.5, 4, 7].some(o => { const x = mx + f.nx * o, z = mz + f.nz * o; return inBuilding(x, z) && !inOwn(f.b, x, z); }); };
    const norm = v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^(calle|c\.|c\/|avenida|av\.|plaza)\s+/, '').trim();
    const SHOP_ST = {
      bar: SIGN_POI.bar, farmacia: SIGN_POI.pharmacy, tienda: SIGN_POI.convenience,
      banco: { bg: '#123f73', fg: '#ffffff', text: n => n }, taller: { bg: '#2b2b2b', fg: '#f2c94c', text: n => n }, otro: { bg: '#3a3a3a', fg: '#ffffff', text: n => n },
    };
    const shopFaces = new Map();
    for (const f of faces) {
      const F = surveyOf(f.b); if (!F) continue;
      f.street = streetOf(f);
      if (!hasShopLabel(f.b.id, F)) {
        if (F.sign === '' || F.shop || F.missing) poiFace.delete(f);
        continue;
      }
      const cur = shopFaces.get(f.b.id), side = F.side && norm(F.side);
      // Un hueco observado tiene prioridad sobre la longitud de la fachada.
      // En Arriaga 17 la tienda ocupa solo una de las dos mitades de la casa.
      if (f.casa?.placa || f.casa?.rotulos?.some(r=>r[0]===1)) {
        shopFaces.set(f.b.id,{f,sc:Infinity,F});
        continue;
      }
      const sc = Math.min(f.len, 40) + (side && norm(f.street) === side ? 100 : 0) + (f.street ? 50 - 2 * f.streetD : 0) - (blocked(f) ? 60 : 0);   // la fachada a una calle, cerca y despejada
      if (!cur || sc > cur.sc) shopFaces.set(f.b.id, { f, sc, F });
    }
    // segundo local del mismo edificio en otra calle (ficha: shop2 = { shop, side, shopKind, signBg, signColor, signSub, signW }),
    // p. ej. Correos en la fachada de C. Virgen del Amparo del edificio de COKA'S (Av. Coria)
    for (const [id, o] of [...shopFaces]) {
      const F2 = o.F.shop2; if (!F2 || !(F2.shop || F2.sign)) continue;
      if (F2.sameFace) {
        shopFaces.set(id+'|2',{f:o.f,F:F2,slot:2});
        continue;
      }
      const side = norm(F2.side); let best = null;
      for (const f of faces) {
        if (f.b.id !== id || f === o.f) continue;
        const sc = Math.min(f.len, 40) + (side && norm(f.street) === side ? 100 : 0) - (blocked(f) ? 60 : 0);
        if (!best || sc > best.sc) best = { f, sc };
      }
      if (best) shopFaces.set(id + '|2', { f: best.f, sc: best.sc, F: { ...F2, note: '' },slot:2 });
    }
    for (const { f, F, slot=1 } of shopFaces.values()) {
      const kind = SHOP_ST[F.shopKind] ? F.shopKind : 'otro', text = String(F.sign || F.shop);
      let st = kind === 'farmacia' && /farmacia/i.test(text) ? { ...SIGN_POI.pharmacy, text: n => n, sub: undefined } : SHOP_ST[kind];
      // colores reales del rótulo (ficha: signBg fondo, signColor letras)
      const hx = v => (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim()) ? (v.trim()[0] === '#' ? v.trim() : '#' + v.trim()) : null);
      if (hx(F.signBg) || hx(F.signColor)) st = { ...st, bg: hx(F.signBg) || st.bg, fg: hx(F.signColor) || st.fg };
      else {
        const nt = String(F.note || ''), brand = BRANDS.find(([re]) => re.test(text));
        if (brand) st = { ...st, ...brand[1] };
        else {                                            // «rótulo azul», «cartel blanco», «letras verdes sobre friso blanco»…
          const cw = (re) => { const m = nt.match(re); return m && COLW[m[1].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/s$/, '').replace(/a$/, 'o')]; };
          const bg = cw(/(?:r[oó]tulo|cartel|letrero|friso|fondo)\s+(?:de\s+)?(?:color\s+)?(\p{L}+)/iu), fg = cw(/letras\s+(?:en\s+)?(\p{L}+)/iu);
          if (bg || fg) {
            const b2 = bg || (/sobre (?:el )?(?:friso|fachada|muro)/i.test(nt) ? HEXC(F.wall) || '#f1efe8' : st.bg);
            st = { ...st, bg: b2, fg: fg || (lumHex(b2) > 0.6 ? '#1d1f22' : '#ffffff') };
          }
        }
      }
      if (facadeStyle(f.b).kind === 'ind') st = { ...st, big: true, terrace: false };
      if (F.signSub) st = { ...st, sub: () => String(F.signSub) };
      if (+F.signW > 0) st = { ...st, w: +F.signW };
      const item={ poi: { n: text, k: 'censo-' + kind + (F.signSub ? '|' + F.signSub : ''), p: [(f.a[0] + f.c[0]) / 2, (f.a[1] + f.c[1]) / 2] }, st,slot };
      if (F.sameFace && poiFace.has(f)) poiFace.get(f).push(item);
      else poiFace.set(f,[item]);
    }
    // un comercio con ficha ya lleva su rótulo: el POI del mapa del mismo tipo a < 20 m (p. ej. la farmacia de
    // Av. Coria 30, cuyo punto cae en la casa vecina) no se rotula otra vez en otra fachada
    const CAT = { pharmacy: 'farmacia', cafe: 'bar', bar: 'bar', restaurant: 'bar', convenience: 'tienda', supermarket: 'tienda' };
    // (farmacias: basta el tipo; el resto, solo si el nombre comparte una palabra de 4+ letras)
    const words = s => new Set(norm(s).split(/[^a-z0-9ñ]+/).filter(w => w.length >= 4));
    const censo = [...poiFace.values()].flat().filter(e => e.poi.k.startsWith('censo-')).map(e => [e.poi.k.slice(6).split('|')[0], e.poi.p, words(e.poi.n)]);
    const same = (poi, k, W) => (k === CAT[poi.k] || (k === 'restaurante' && CAT[poi.k] === 'bar')) && (poi.k === 'pharmacy' || [...words(poi.n)].some(w => W.has(w)));
    for (const [f, L] of [...poiFace]) {
      const keep = L.filter(({ poi }) => {
        if (poi.k.startsWith('censo-')) return true;
        const compact = n => norm(n).replace(/[^a-z0-9]/g, '');
        return !censo.some(([k,p,W]) => Math.hypot(p[0]-poi.p[0],p[1]-poi.p[1]) < 20 &&
          (same(poi,k,W) || (compact(poi.n).length >= 5 && W.has(compact(poi.n)))));
      });
      if (keep.length !== L.length) { if (keep.length) poiFace.set(f, keep); else poiFace.delete(f); }
    }
    // La misma banda de Caja Rural da a dos calles. Solo ocupa una
    // entrada del atlas y un marcador en el mapa.
    for (const f of faces) if (f.casa?.copia) {
      const main=shopFaces.get(f.b.id);
      if(main && poiFace.has(main.f)) poiFace.set(f,poiFace.get(main.f));
    }
  }


  for (const [f, signs] of poiFace) {
    signs.sort((a,b)=>(a.poi.p[0]-b.poi.p[0])*(f.c[0]-f.a[0])+(a.poi.p[1]-b.poi.p[1])*(f.c[1]-f.a[1]));
    for (const s of signs) s.art=lettering(f.b.id,s.poi.n,s.st);
  }
  for (const f of faces) { const mx = (f.a[0] + f.c[0]) / 2, mz = (f.a[1] + f.c[1]) / 2; cellOf(mx, mz).faces.push(f); farOf(mx, mz).faces.push(f); }
  // relieve de una fachada: cell recibe lo cercano (cajas, forja, tejas, rótulos), T la coronación lejana;
  // cualquiera de los dos puede ser null (se hornean por separado)
  function emitFace(f, cell, T) {
    const SF = surveyOf(f.b, f.street);
    if (SF?.missing || f.b.surveyMissing) return;                                // en la realidad ahí no hay casa: sin decorado
    const S = facadeStyle(f.b), Pl = palette(f.b, S, SF);
    if (S.kind === 'obra') return;                                                // estructura de obra: sin huecos ni remates
    const dx = (f.c[0] - f.a[0]) / f.len, dz = (f.c[1] - f.a[1]) / f.len, nx = f.nx, nz = f.nz;
    const mx = (f.a[0] + f.c[0]) / 2, mz = (f.a[1] + f.c[1]) / 2;
    const yaw = Math.atan2(nx, nz), ys = 1 / f.vS, y1 = f.top, wallTop = f.top + (f.flat ? 0.8 : 0);
    const W = (t, out) => [f.a[0] + dx * t + nx * out, f.a[1] + dz * t + nz * out];
    const P = (t, out, y) => [f.a[0] + dx * t + nx * out, y, f.a[1] + dz * t + nz * out];
    // caja: t a lo largo del muro, out hacia fuera (centro), y centro; w a lo largo, h alto, d fondo
    const box = (t, out, y, w, h, d, c, fine = false, tilt = 0, yw = yaw) => {
      if (!cell) return; const [x, z] = W(t, out); (fine ? cell.fine : cell.coarse).push(x, y, z, yw, tilt, w, h, d, c[0], c[1], c[2]); nBoxes++;
    };
    const raw = (x, y, z, yw, tilt, w, h, d, c, fine = false) => { if (!cell) return; cell.coarse.push(x, y, z, yw, tilt, w, h, d, c[0], c[1], c[2]); nBoxes++; void fine; };
    const gc = _gc.set(Pl.grille || IRON_COL);
    const ironP = (t, out, yb, w, h, side = false, plain = false) => { if (!cell) return; const [x, z] = W(t, out); cell.iron.push(x, yb, z, side ? yaw + Math.PI / 2 : yaw, w, h, plain ? 2 : 1, gc.r, gc.g, gc.b); };
    // ¿una pieza saliente de la fachada (t0..t1, hasta `out` m) choca con otro edificio?
    const freeOut = (t0, t1, out) => { if (!cell) return true; for (const tt of [t0, (t0 + t1) / 2, t1]) { const [x, z] = W(tt, out); if (inBuilding(x, z) && !inOwn(f.b, x, z)) return false; } return true; };
    const rowY = (fl, ly) => f.base + (fl * FLOOR_H + ly) * ys;           // cota de un punto del módulo
    const wallC = C(Pl.wall), trimC = C(Pl.trim), carpC = C(Pl.carp);
    const rs = dx * nz - dz * nx < 0 ? -1 : 1;              // sentido de "derecha" visto desde la calle
    if (f.casaUV) {
      if (!cell) return;
      const signs=poiFace.get(f);
      if(f.casa.nave) {
        if(!cell.signPos)alzadoNave(f,null,{rs,box,C,ironP});
        if(f.casa.dos)awning((rs>0?.242:.758)*f.len,f.base+2.88,.36*f.len,11,'TOLDOS RAMÍREZ');
        if(signs?.length && f.casa.placa){
          const [u,w,y,h]=f.casa.placa, H=f.top+f.parapet-f.base;
          poiSign(signs[0],(rs>0?u:1-u)*f.len,f.base+y*H,{w:w*f.len,h:h*H,out:.064});
        }
        return;
      }
      // La pasada que empaqueta el atlas solo necesita carteles.
      if(!cell.signPos) relieveCasa(f,{box,C,ironP,rs,frame,threshold,P,tiles:cell.tiles,quad});
      if(signs){
        const d=f.casa, scale=escalaCasa(f);
        const boards=d.copia ? [[1,...d.copia]] : d.rotulos || [];
        for(const [slot,u,w,y,h,out] of boards){
          const s=signs.find(s=>s.slot===slot);
          if(!s) continue;
          const t=f.len*(rs>0 ? u : 1-u);
          const high=d.friso ? h : h*scale;
          const start=d.friso ? f.top-3.52-high/2 : f.base+y*scale;
          poiSign(s,t,start,{w:w*f.len,h:high,out:out ?? (d.friso ? .15 : .03),copy:!!d.copia});
        }
      }
      return;
    }

    // ===== coronación (siempre visible, celdas lejanas)
    const e0 = -0.02, e1 = f.len + 0.02;
    const corn = C(S.kind !== 'ind' && Pl.colTrim ? Pl.trim : Pl.wall);
    if (f.len > 1.5) {
      quad(T, P(e0, 0.09, y1 - 0.16), P(e1, 0.09, y1 - 0.16), P(e1, 0.09, y1), P(e0, 0.09, y1), corn);
      quad(T, P(e0, 0, y1 - 0.16), P(e1, 0, y1 - 0.16), P(e1, 0.09, y1 - 0.16), P(e0, 0.09, y1 - 0.16), corn.map(v => v * 0.8));
      if (Pl.edge === 'cornisa' && S.kind !== 'ind') {      // censo: cornisa moldurada volada
        const cy = f.flat ? y1 + 0.05 : y1 - 0.2;
        quad(T, P(e0, 0.24, cy), P(e1, 0.24, cy), P(e1, 0.24, cy + 0.14), P(e0, 0.24, cy + 0.14), corn);
        quad(T, P(e0, 0, cy - 0.1), P(e1, 0, cy - 0.1), P(e1, 0.24, cy), P(e0, 0.24, cy), corn.map(v => v * 0.72));
        quad(T, P(e0, 0.24, cy + 0.14), P(e1, 0.24, cy + 0.14), P(e1, 0, cy + 0.16), P(e0, 0, cy + 0.16), corn.map(v => v * 1.04));
      }
      if (f.flat) {                                         // albardilla del pretil
        const yt = y1 + 0.8, wc = wallC.map(v => v * 0.97);
        quad(T, P(e0, 0.05, yt), P(e1, 0.05, yt), P(e1, 0.05, yt + 0.05), P(e0, 0.05, yt + 0.05), wc);
        quad(T, P(e0, 0.05, yt + 0.05), P(e1, 0.05, yt + 0.05), P(e1, -0.3, yt + 0.05), P(e0, -0.3, yt + 0.05), wc);
        quad(T, P(e0, -0.02, yt), P(e1, -0.02, yt), P(e1, 0.05, yt), P(e0, 0.05, yt), wc.map(v => v * 0.8));
      } else {                                              // alero de teja volado
        const tjC = C('#a8603f');
        quad(T, P(e0, 0.38, y1 - 0.04), P(e1, 0.38, y1 - 0.04), P(e1, -0.05, y1 + 0.14), P(e0, -0.05, y1 + 0.14), tjC);
        quad(T, P(e0, 0.38, y1 - 0.09), P(e1, 0.38, y1 - 0.09), P(e1, 0.38, y1 - 0.04), P(e0, 0.38, y1 - 0.04), tjC.map(v => v * 0.7));
        quad(T, P(e0, 0.09, y1 - 0.02), P(e1, 0.09, y1 - 0.02), P(e1, 0.38, y1 - 0.09), P(e0, 0.38, y1 - 0.09), tjC.map(v => v * 0.5));
        // tejas árabes en volumen (solo cerca): cobijas y canales ondulando a lo largo del alero
        if (cell) {
        const TT = cell.tiles, PER = 0.24, STEP = PER / 3, rnd2 = rnd(strHash(f.b.id) + Math.round(f.len * 100));
        const n = Math.max(2, Math.round((e1 - e0) / STEP)), st = (e1 - e0) / n;
        const o = TT.pos.length / 3;
        for (let i = 0; i <= n; i++) {
          const t = e0 + i * st, ph = Math.abs(Math.sin(Math.PI * t / PER)), off = 0.055 * ph + 0.012;
          const k = 0.75 + 0.3 * ph + (i % 3 === 0 ? (rnd2() - 0.5) * 0.12 : 0);
          const c1 = [0.55 * k, 0.24 * k, 0.13 * k];
          for (const [out, y, dy] of [[0.42, y1 - 0.05, off], [-0.05, y1 + 0.15, off], [0.42, y1 - 0.05, off - 0.075]]) {
            TT.pos.push(f.a[0] + dx * t + nx * out, y + dy, f.a[1] + dz * t + nz * out); TT.col.push(c1[0], c1[1], c1[2]);
          }
          if (i < n) { const a = o + i * 3, b = a + 3; TT.idx.push(a, b, b + 1, a, b + 1, a + 1, a + 2, b + 2, b, a + 2, b, a); }
        }
        }
        if (Pl.gutter && f.len > 2) {                        // canalón y bajante
          const pc = C(Pl.pvc);
          box(f.len / 2, 0.47, y1 - 0.1, f.len + 0.04, 0.1, 0.11, pc);
          const tb = hash(f.len * 100, 7) < 0.5 ? 0.18 : f.len - 0.18, hb = y1 - 0.12 - f.base;
          box(tb, 0.27, y1 - 0.12, 0.08, 0.08, 0.42, pc);
          box(tb, 0.07, f.base + hb / 2, 0.08, hb, 0.08, pc);
          box(tb, 0.12, f.base + 0.1, 0.1, 0.2, 0.18, pc, true);
        }
      }
      // remates cerámicos en las esquinas del pretil y bajante de azotea
      if (f.flat && Pl.remates && f.len > 2.4) {
        const yt = y1 + 0.85, rc = C(hash(f.len * 31, 3) < 0.5 ? '#b5653f' : Pl.wall);
        for (const t of [0.15, f.len - 0.15]) { box(t, -0.12, yt + 0.04, 0.34, 0.08, 0.34, rc); box(t, -0.12, yt + 0.24, 0.2, 0.32, 0.2, rc); box(t, -0.12, yt + 0.44, 0.1, 0.08, 0.1, rc, true); }
      }
      if (f.flat && hash(f.len * 77, 11) < 0.3 && f.len > 3) {
        const pc = C(Pl.pvc), tb = f.len - 0.25, hb = y1 + 0.5 - f.base;
        box(tb, 0.06, f.base + hb / 2, 0.09, hb, 0.09, pc);
      }
    }


    // ===== huecos: módulo a módulo (incluidos los cortados por las esquinas, que se parchean)
    const k0 = Math.floor(f.u0 / MODULE_W), k1 = Math.floor((f.u0 + f.len) / MODULE_W - 1e-6);
    const zocIntervals = [];                                // tramos del zócalo en relieve (se interrumpe en puertas)
    let zcur = 0;
    const zocH = Pl.zocH ?? S.zocH, zocTop = f.base + (zocH || 0) * ys, zocC = C(S.zoc === 'paint' || Pl.zocSurvey ? Pl.zoc : S.zocAvg), upC = Pl.wall2 !== Pl.wall ? Cm(Pl.wall2, Pl.wall2 === S.upBrick ? 0.92 : 1) : wallC;
    const patch = (t0, t1, yb, yt, fl) => {               // parche de muro liso sobre un hueco cortado
      t0 = Math.max(0, t0); t1 = Math.min(f.len, t1); yt = Math.min(yt, wallTop); if (t1 - t0 < 0.02 || yt - yb < 0.02) return;
      if (fl === 0 && zocH && yb < zocTop) {             // la parte baja, del color del zócalo
        const zt = Math.min(yt, zocTop);
        quad(T, P(t0, 0.006, yb), P(t1, 0.006, yb), P(t1, 0.006, zt), P(t0, 0.006, zt), zocC);
        yb = zt; if (yt - yb < 0.02) return;
      }
      const wc = fl > 0 ? upC : wallC;
      quad(T, P(t0, 0.006, yb), P(t1, 0.006, yb), P(t1, 0.006, yt), P(t0, 0.006, yt), wc);
    };
    const shortFace = f.len < 2.5;
    // añadidos que se ven desde la calle en pareados y chalets: balcón de obra corrido, toldos, pavés, cochera con
    // tejadillo de chapa. Lo pide la ficha (balcony, porch, nota) o, sin ficha, se sortea con poca probabilidad.
    const note = SF && !SF.synth ? String(SF.note || '') : '';
    const urb = S.fam !== 'casco' && S.fam !== 'bloque' && S.kind === 'res';
    const styleBal = (S.upper || []).some(u => /^(balcony|balwin|winbal|glasswL)$/.test(u));
    const fakeObra = urb && Pl.balc === 'obra' && !styleBal;        // la textura no trae balconera: peto delante de la ventana
    // balcón de forja / vidrio / cierro pedido por el censo en un estilo sin balconera: en chalets y pareados uno
    // por fachada; en el casco y los bloques, más o menos la mitad de los huecos altos
    const fakeBal = SF && !styleBal && S.kind === 'res' && /^(forja|vidrio|cierro|obra)$/.test(Pl.balc || '') && !fakeObra ? (urb ? 1 : 0.55) : 0;
    let fakeBalN = 0;
    const RA = rnd(strHash(f.b.id) ^ 0x51ed27);
    const toldo = urb && (/toldo/i.test(note) ? 0.9 : SF?.synth || !SF ? 0.12 : 0.06);
    const pavesK = /pav[eé]s/i.test(note) ? 1 + Math.floor(RA() * 2) : 0;     // ventanas de pavés en la fachada
    // porche de aparcamiento: el de la ficha / perfil (carport: true/false; carportKind: chapa | pergola |
    // policarbonato), el de la nota o, sin nada, uno de cada cinco chalets
    const rc = RA();
    const carport = urb && (SF?.carport === true || /cochera[^.;]{0,30}(chapa|cubierta|p[eé]rgola)|p[eé]rgola|tejadillo de chapa/i.test(note) || (!note && SF?.carport !== false && rc < 0.22));
    const carportKind = /^(chapa|pergola|policarbonato)$/.test(SF?.carportKind || '') ? SF.carportKind : /p[eé]rgola/i.test(note) ? 'pergola' : /policarbonato/i.test(note) ? 'policarbonato' : RA() < 0.3 ? 'pergola' : RA() < 0.3 ? 'policarbonato' : 'chapa';
    const carportC = /verde/i.test(note) ? '#3f6a46' : /madera/i.test(note) || carportKind === 'pergola' && RA() < 0.6 ? '#6a4a30' : /blanc/i.test(note) ? '#e6e4de' : carportKind === 'policarbonato' ? '#cfd8d6' : RA() < 0.5 ? '#9a9ea0' : '#e6e4de';
    let nPaves = 0, carDone = false;
    const balDone = new Set();
    const sign = poiFace.get(f);
    const front = sign && storefront(f.b.id);
    // marquesina corrida sobre el bajo (ficha canopy, o supermercado de una pieza): lleva el rótulo en su frente
    const canopyW = sign && (SF?.canopy || (S.fam === 'super' && SF?.canopy !== false)) && f.len >= 3 ? Math.min(f.len - 0.3, 24) : 0;
    let signDone = false, terraceDone = false, awnDone = false;
    for (let k = k0; k <= k1; k++) {
      const c4 = ((k % COLS) + COLS) % COLS, m0 = k * MODULE_W - f.u0;     // t del borde izquierdo del módulo
      for (let fl = 0; ; fl++) {
        const ground = fl === 0;
        if (ground && front) continue;
        if (rowY(fl, 0) > wallTop) break;
        const kind = S.kind === 'ind' ? (ground ? c4 : null) : ground ? S.ground[c4] : S.upper[c4];
        const holes = moduleHoles(S, kind, ground);
        for (const H of holes) {
          const ext = H.ext, X0 = m0 + ext.x0, X1 = m0 + ext.x1, Y0 = rowY(fl, ext.y0), Y1 = rowY(fl, ext.y1);
          const full = !shortFace && X0 >= -1e-3 && X1 <= f.len + 1e-3 && Y1 <= f.top - 0.12;
          if (!full || (ground && f.obstructed && cutsEntrance(f,m0+H.cx,H,ctx.collider))) { patch(X0, X1, Math.max(Y0, f.base - 0.3), Y1, fl); continue; }
          if (S.kind === 'ind') { indGate(H.k, m0 + H.cx, fl); continue; }
          hole(H, ground, m0 + H.cx, fl, k, holes.length);
        }
      }
    }
    if (front) fittedFront();
    if (!front && S.kind !== 'ind' && (S.zoc !== 'none' || Pl.zocSurvey) && zocH !== 0) { zocIntervals.push([zcur, f.len]); zocalo(); }
    if (carport && !carDone && S.kind === 'res' && f.len > 4.5 && (SF?.carport === true || note)) { carDone = true; carShed(Math.min(f.len - 1.7, 1.8 + f.len * 0.1), f.base); }   // sin portón: junto a la entrada
    if (canopyW && !signDone) canopyFront();
    if (sign && !signDone) placeSign(f.len / 2);
    // impostas entre plantas y pilastras en los extremos de cada casa (relieve barato en la malla lejana)
    // la ficha con color de recercado/imposta en un pareado o chalet: imposta corrida entre plantas de ese color
    if ((S.imposta || (urb && SF && Pl.colTrim)) && f.len > 1.5) {
      const ic = Pl.colTrim ? trimC : Cm(Pl.wall, 1.02);
      for (let fl = 1; rowY(fl, 0) < wallTop - 0.4; fl++) {
        const yb = rowY(fl - 1, FLOOR_H - 0.21), yt = rowY(fl - 1, FLOOR_H - 0.01), o = 0.07;
        quad(T, P(e0, o, yb), P(e1, o, yb), P(e1, o, yt), P(e0, o, yt), ic);
        quad(T, P(e0, 0, yt), P(e1, 0, yt), P(e1, o, yt), P(e0, o, yt), ic.map(v => v * 1.05));
        quad(T, P(e0, o, yb), P(e1, o, yb), P(e1, 0, yb), P(e0, 0, yb), ic.map(v => v * 0.6));
      }
    }
    if (S.pilas && Pl.colTrim && f.len > 3) {
      for (const [t0, t1] of [[0, 0.32], [f.len - 0.32, f.len]]) {
        const o = 0.025, yb = f.base - 0.3, yt = wallTop;
        quad(T, P(t0, o, yb), P(t1, o, yb), P(t1, o, yt), P(t0, o, yt), trimC);
        quad(T, P(t1, o, yb), P(t1, 0, yb), P(t1, 0, yt), P(t1, o, yt), trimC.map(v => v * 0.75));
        quad(T, P(t0, 0, yb), P(t0, o, yb), P(t0, o, yt), P(t0, 0, yt), trimC.map(v => v * 0.75));
      }
    }

    // ---------- piezas de cada hueco
    function frame(t, yb, w, h, tw, prot, c, sill = true) {      // recercado/jambas con grosor
      box(t - w / 2 - tw / 2, prot / 2, yb + h / 2, tw, h + (sill ? 0 : tw), prot, c);
      box(t + w / 2 + tw / 2, prot / 2, yb + h / 2, tw, h + (sill ? 0 : tw), prot, c);
      box(t, prot / 2, yb + h + tw / 2, w + 2 * tw, tw, prot, c);
      if (!sill) return;
      box(t, prot / 2, yb - tw / 2, w + 2 * tw, tw, prot, c);
    }
    function tejadillo(t, y, w) {                           // tejadillo de teja árabe sobre un hueco
      const D = 0.5, a = 0.42;
      if (!freeOut(t - w / 2, t + w / 2, D + 0.1)) return;
      box(t, D / 2, y - Math.sin(a) * D / 2, w, 0.06, D / Math.cos(a), C('#a8603f'), false, a);
      for (let x = -w / 2 + 0.08; x < w / 2; x += 0.16) box(t + x, D / 2 + 0.01, y - Math.sin(a) * D / 2 + 0.05, 0.08, 0.05, D / Math.cos(a), C('#9a5236'), true, a);
      box(t, D - 0.02, y - Math.sin(a) * D - 0.04, w, 0.06, 0.08, C('#8f4a30'), true);
    }
    function hole(H, ground, t, fl, k, nH) {
      const kind = H.k, d = H.d, y0 = rowY(fl, 0), yb = rowY(fl, d.y), h = d.h * ys, pub = S.kind === 'pub';
      const sillC = Cm(S.modern || S.chalet ? '#c9c8c2' : Pl.wall, 0.93);
      const tw = Pl.colTrim ? 0.13 : S.modern ? 0.07 : 0.11, prot = S.modern ? 0.03 : Pl.colTrim ? 0.05 : 0.045;
      if (kind === 'win') {
        if (Pl.frames) frame(t, yb, d.w, h, tw, prot, trimC, false);
        if (!S.patTrim) box(t, 0.07, yb - 0.045 * ys, d.w + 0.4, 0.09 * ys, 0.2, sillC);       // alféizar
        if (S.fam !== 'casco' && S.blind) {                                                        // cajón de persiana enrollable y guías
          box(t, 0.05, yb + h - 0.09, d.w + 0.02, 0.18, 0.1, Cm(S.blind, 0.95));
          for (const s of [-1, 1]) box(t + s * (d.w / 2 - 0.02), 0.035, yb + h / 2, 0.035, h, 0.04, C('#b9bab6'), true);
        }
        if (ground) {
          if (pub) ironReja(t, yb - 0.1 * ys, d.w + 0.25, (d.h + 0.22) * ys, 0.13);
          else if (Pl.reja) ironReja(t, yb - 0.1 * ys, d.w + 0.2, (d.h + 0.22) * ys, Pl.rejaPlain ? 0.08 : 0.13, Pl.rejaPlain);
          if (Pl.tejadillo) tejadillo(t, yb + h + 0.42, d.w + 0.55);
          if (pavesK && nPaves < pavesK && d.w < 1.6) { nPaves++; paves(t, yb, d.w, h); }
        } else {
          if (fakeObra && fl === 1 && !balDone.has(k)) { balDone.add(k); obraBalc(k * MODULE_W - f.u0 + MODULE_W / 2, fl); }
          // balconera que la textura no trae (el censo pide balcón y el estilo no tiene): puerta acristalada hasta el
          // suelo y balcón volado de forja / vidrio delante de la ventana; uno por módulo en la primera planta y,
          // en el casco y los bloques, en todas
          else if (fakeBal && (urb ? fl === 1 && fakeBalN < 1 && f.len >= 3 : true) && !balDone.has(k + '/' + fl) && d.w <= 1.7 && hash(k * 7 + 3, f.len * 5 + fl) < fakeBal) {
            balDone.add(k + '/' + fl); fakeBalN++;
            box(t, 0.012, (y0 + 0.08 + yb) / 2, d.w * 0.92, yb - y0 - 0.08, 0.02, Cm(Pl.pvc && !S.modern ? Pl.pvc : Pl.carp, 0.55), true);   // parte baja de la balconera
            balconyBox(t, fl, k, { w: d.w, h: d.h }, y0);
            return;
          }
          if (toldo && hash(k * 3 + fl, f.len * 7 + 1) < toldo && freeOut(t - d.w / 2, t + d.w / 2, 0.9)) awning(t, yb + h + 0.3, d.w + 0.5, (strHash(f.b.id) >>> 3) % AWN);
          if (Pl.rejaUp) ironReja(t, yb - 0.05 * ys, d.w + 0.12, (d.h + 0.1) * ys, 0.06, Pl.rejaPlain);
          if (Pl.shutters && hash(k * 5 + fl, f.len * 10) < 0.8) for (const s of [-1, 1]) {      // contraventanas abiertas
            const lw = d.w / 2 + 0.02, xs = t + s * (d.w / 2 + tw + lw / 2 + 0.02);
            box(xs, 0.025, yb + h / 2, lw, h, 0.035, C(Pl.shutC));
            for (let j = 1; j < 6; j++) box(xs, 0.045, yb + (j / 6) * h, lw - 0.06, 0.025, 0.012, Cm(Pl.shutC, 0.7), true);
          }
          if (!pub && nH === 1 && d.w < 1.6 && hash(k * 13 + fl * 5, f.len * 100) < Pl.ac) {    // aire acondicionado junto a la ventana
            const ta = t + (hash(k, fl * 3 + 1) < 0.5 ? -1.25 : 1.25);
            if (ta > 0.5 && ta < f.len - 0.5 && freeOut(ta - 0.4, ta + 0.4, 0.35)) {
              box(ta, 0.17, y0 + 0.5 * ys, 0.8, 0.55, 0.3, C('#e6e6e2'));
              box(ta + 0.12, 0.33, y0 + 0.5 * ys, 0.4, 0.4, 0.02, C('#9a9c9e'), true);              // rejilla del ventilador
            }
          }
        }
      } else if (kind === 'winL' || kind === 'glass') {
        const ac = C(ANTR);
        frame(t, yb, d.w, h, 0.05, 0.04, ac, true);
        box(t, 0.04, yb - 0.03, d.w + 0.1, 0.04, 0.1, C('#d9d8d3'));
        if (kind === 'glass' && freeOut(t - d.w / 2, t + d.w / 2, 0.15)) {                           // barandilla de vidrio
          box(t, 0.09, y0 + 0.92 * ys, d.w + 0.04, 1.0, 0.02, C('#8fa6b0'));
          box(t, 0.09, y0 + 1.43 * ys, d.w + 0.06, 0.04, 0.05, C('#b9bcbf'), true);
        }
      } else if (kind === 'balcony') {
        if (Pl.frames) frame(t, yb, d.w, h, tw, prot, trimC, false);
        if (Pl.balc === 'ninguno') return;                     // censo: balconera sin balcón volado
        balconyBox(t, fl, k, d, y0);
      } else if (kind === 'door' || kind === 'bigdoor' || kind === 'porch') {
        zocIntervals.push([zcur, t - d.w / 2 - 0.15]); zcur = t + d.w / 2 + 0.15;
        const fan = kind === 'bigdoor' || S.fan[((k % COLS) + COLS) % COLS] ? 0.42 : 0, dh = (d.h - fan) * ys, yl = rowY(fl, d.y);
        const ft = 0.14, fp = S.modern ? 0.06 : 0.1, type = Pl.doorType;
        if (Pl.frames) frame(t, rowY(fl, 0), d.w, (d.h + d.y) * ys, ft, fp, Pl.colTrim ? trimC : Cm(Pl.wall, 0.97), false);
        box(t, 0.02, yl + dh / 2, d.w, dh, 0.04, carpC);                                       // hoja
        const leaves = d.w > 1.3 ? 2 : 1, lw = d.w / leaves, pc = Cm(Pl.carp, 1.12);
        for (let i = 0; i < leaves; i++) {
          const lx = t - d.w / 2 + (i + 0.5) * lw;
          if (type === 'modern') { box(lx + lw / 2 - 0.22, 0.03, yl + dh * 0.5, 0.12, dh - 0.5, 0.02, C('#22313a'), true); continue; }
          if (type === 'panel') { for (const [yy, hh] of [[0.15 + 0.21, 0.42], [0.55 + 0.19, 0.38]]) box(lx, 0.045, yl + dh * yy, lw - 0.24, dh * hh - 0.04, 0.012, Cm(Pl.carp, 0.88), true); continue; }
          if (type === 'stud') {                                                               // tablas claveteadas
            for (let x = -lw / 2 + 0.12; x < lw / 2 - 0.05; x += 0.12) box(lx + x, 0.042, yl + dh / 2, 0.012, dh - 0.04, 0.006, Cm(Pl.carp, 0.6), true);
            for (let yy = 0.3; yy < dh / ys - 0.1; yy += 0.45) for (let x = -lw / 2 + 0.07; x < lw / 2 - 0.03; x += 0.12) box(lx + x, 0.046, yl + yy * ys, 0.03, 0.03, 0.015, C('#2a2218'), true);
            continue;
          }
          for (let j = 0; j < 3; j++) {                                                        // cuarterones con moldura
            box(lx, 0.045, yl + dh * (j + 0.5) / 3, lw - 0.2, dh / 3 - 0.16, 0.012, Cm(Pl.carp, 0.55), true);
            box(lx, 0.055, yl + dh * (j + 0.5) / 3, lw - 0.28, dh / 3 - 0.24, 0.025, pc, true);
          }
        }
        const hx = leaves === 1 ? t + d.w / 2 - 0.16 : t - 0.08, brass = type === 'wood' || type === 'stud';
        if (type !== 'modern') box(hx, 0.07, yl + 1.05, 0.04, brass ? 0.16 : 0.3, 0.04, C(brass ? '#c9a24a' : '#c0c2c4'), true);   // tirador
        if (Pl.doorForja) ironP(t, 0.075, yl + 0.05, d.w - 0.08, dh - 0.1);                      // cancela de forja delante de la puerta
        if (brass) box(t, 0.06, yl + 1.45, 0.24, 0.05, 0.03, C('#c9a24a'), true);                                       // buzón
        threshold(t,y0+.1,d.w+.5,.36,C('#b9b6ad'));
        box(t, 0.02, y0 + 0.08, d.w, 0.02, 0.06, C('#8f8b82'), true);                                           // umbral
        if (kind === 'porch') porch(t, y0);
        else if (Pl.tejadillo && ground) tejadillo(t, rowY(fl, d.y + d.h) + 0.42, d.w + 0.6);
        if (sign && !signDone && !canopyW) { signDone = true; placeSign(t); }
      } else if (kind === 'garage') {
        zocIntervals.push([zcur, t - d.w / 2 - 0.12]); zcur = t + d.w / 2 + 0.12;
        const gc = C(Pl.gate), hh = d.h * ys;
        if (Pl.frames) frame(t, y0, d.w, hh, 0.12, 0.06, Pl.colTrim ? trimC : Cm(Pl.wall, 0.97), false);
        box(t, 0.015, y0 + hh / 2, d.w, hh, 0.03, gc);
        if (S.gar === 'leaves') {                                                             // portón de dos hojas
          box(t, 0.033, y0 + hh / 2, 0.03, hh - 0.04, 0.012, Cm(Pl.gate, 0.6), true);
          for (const s of [-1, 1]) for (const [yy, ph] of [[0.15 + 0.55 * 2.25 / 2, 0.55 * 2.25], [0.62 * 2.25 + 0.1 + 0.15 * 2.25, 0.3 * 2.25]])
            box(t + s * d.w / 4, 0.035, y0 + yy * ys, d.w / 2 - 0.22, ph * ys - 0.06, 0.012, Cm(Pl.gate, 0.82), true);
        } else {
          const step = S.gar === 'slat' ? 0.1 : 0.45;
          for (let yy = step; yy < d.h - 0.05; yy += step) box(t, 0.033, y0 + yy * ys, d.w - 0.06, 0.022, 0.012, Cm(Pl.gate, 0.72), true);   // lamas
        }
        box(t, 0.05, y0 + 0.95 * ys, 0.18, 0.05, 0.04, C('#2a2a2a'), true);
        box(t, 0.2, y0 + 0.02, d.w + 0.3, 0.04, 0.4, C('#a9a59b'));                            // rebaje de acera
        if (carport && !carDone && ground) { carDone = true; carShed(t, y0); }
      } else if (kind === 'shop') {
        zocIntervals.push([zcur, t - 1.55]); zcur = t + 1.55;
        const alu = C('#8e9396'), yb2 = rowY(fl, 0.4), hh = 1.95 * ys;
        frame(t, yb2, 3.0, hh, 0.06, 0.05, alu, true);
        box(t + 1.5 - 0.95, 0.025, yb2 + hh / 2, 0.05, hh, 0.05, alu);                        // montante de la puerta
        box(t, 0.025, yb2 + hh - 0.32 * ys, 3.0, 0.04, 0.05, alu, true);
        shopFront(t, fl, k);
      } else if (kind === 'shutter') {
        zocIntervals.push([zcur, t - 1.45]); zcur = t + 1.45;
        const hh = 2.35 * ys, gc = C('#6f7375');
        for (const s of [-1, 1]) box(t + s * 1.39, 0.035, y0 + hh / 2, 0.07, hh, 0.07, gc);   // guías
        box(t, 0.08, y0 + hh + 0.06, 2.9, 0.14, 0.16, C('#8c8f8f'));                           // cajón
        box(t, 0.02, y0 + 0.06, 2.7, 0.1, 0.04, C('#55585a'), true);
        shopFront(t, fl, k, true);
      } else if (kind === 'portal') {
        zocIntervals.push([zcur, t - 0.95]); zcur = t + 0.95;
        const alu = C('#7d8285'), hh = 2.5 * ys;
        frame(t, y0 + 0.05 * ys, 1.6, hh, 0.07, 0.06, alu, false);
        if (freeOut(t - 1.05, t + 1.05, 0.75)) box(t, 0.35, y0 + 2.78 * ys, 2.1, 0.1, 0.7, C('#e8e6df'));   // marquesina
        box(t, 0.16, y0 + 0.02, 2.2, 0.16, 0.36, C('#b9b6ad'));
        if (sign && !signDone && !canopyW) { signDone = true; placeSign(t); }
      }
    }
    function balconyBox(t, fl, k, d, y0) {                 // balcón volado: losa y baranda (forja, vidrio, obra o cierro)
      {
        const cierro = Pl.balc === 'cierro';
        const BW = d.w + (cierro ? 0.5 : 0.8), BD = cierro ? 0.45 : S.fam === 'casco' || S.fam === 'bloque' ? 0.42 : 0.32, ys0 = y0 + 0.36 * ys, top = ys0 + 0.06;
        if (!freeOut(t - BW / 2, t + BW / 2, BD + 0.05)) return;
        box(t, BD / 2 + 0.02, ys0, BW, 0.12, BD + 0.04, S.fam === 'casco' ? C('#c8c5bb') : Pl.colTrim ? trimC : C('#e6e3da'));  // losa
        box(t, BD / 2 + 0.02, ys0 - 0.09, BW - 0.1, 0.06, BD - 0.06, C('#a9a69d'), true);       // canto inferior
        if (Pl.balc === 'obra' && urb) { if (!balDone.has(k)) { balDone.add(k); obraBalc(k * MODULE_W - f.u0 + MODULE_W / 2, fl); } return; }
        if (Pl.balc === 'obra') {                               // peto de obra encalado
          box(t, BD - 0.06, top + 0.5, BW, 1.0, 0.12, Cm(Pl.wall, 0.97));
          for (const sd of [-1, 1]) box(t + sd * (BW / 2 - 0.06), BD / 2, top + 0.5, 0.12, 1.0, BD - 0.1, Cm(Pl.wall, 0.95));
          box(t, BD - 0.06, top + 1.03, BW + 0.04, 0.06, 0.18, Pl.colTrim ? trimC : Cm(Pl.wall, 0.9));
          return;
        }
        if (cierro) {                                           // cierro: caja acristalada de forja hasta el dintel
          const hc = (d.h + 0.15) * ys;
          ironP(t, BD, top, BW, hc); ironP(t - BW / 2, BD / 2, top, BD, hc, true); ironP(t + BW / 2, BD / 2, top, BD, hc, true);
          box(t, BD - 0.03, top + hc / 2 + 0.2, BW - 0.06, hc - 0.4, 0.02, C('#4d6470'));
          box(t, BD / 2 + 0.02, top + hc + 0.05, BW + 0.06, 0.1, BD + 0.1, C('#1b1c1f'));
          return;
        }
        if (S.glassRail || Pl.balc === 'vidrio') {
          box(t, BD, top + 0.5, BW, 0.95, 0.02, C('#8fa6b0'));
        } else {
          ironP(t, BD, top, BW, 0.95); ironP(t - BW / 2, BD / 2, top, BD, 0.95, true); ironP(t + BW / 2, BD / 2, top, BD, 0.95, true);
        }
        box(t, BD, top + 0.955, BW + 0.04, 0.04, 0.05, C(S.glassRail ? '#b9bcbf' : '#1b1c1f'));                           // pasamanos
        for (const s of [-1, 1]) box(t + s * BW / 2, BD / 2, top + 0.955, 0.04, 0.04, BD, C(S.glassRail ? '#b9bcbf' : '#1b1c1f'), true);
        if (S.fam === 'casco' && hash(k * 7 + fl, f.b.g1 * 10) < 0.45) for (const lx of [-0.6, 0.55]) {             // macetas con geranios
          box(t + lx, top + 0.085, BD - 0.15, 0.2, 0.17, 0.2, C('#a5552f'), true);
          box(t + lx, top + 0.25, BD - 0.15, 0.3, 0.16, 0.26, C('#2f6e35'), true);
          box(t + lx + 0.02, top + 0.36, BD - 0.15, 0.2, 0.07, 0.18, C(hash(k, fl) < 0.6 ? '#c7262b' : '#d9569a'), true);
        }
      }
    }
    function ironReja(t, yb, w, h, dd, plain = false) {
      if (!freeOut(t - w / 2, t + w / 2, dd + 0.02)) dd = 0.02;
      ironP(t, dd, yb, w, h, false, plain); if (dd > 0.03) { ironP(t - w / 2, dd / 2, yb, dd, h, true, plain); ironP(t + w / 2, dd / 2, yb, dd, h, true, plain); }
    }
    function porch(t, y0) {                                 // porche del chalet: tejadillo de teja a un agua sobre dos pilares
      if (!cell) return;
      // con ficha o perfil, solo si lo pide (porch true); sin censo, la regla del estilo
      if (SF && SF.porch !== true) return;
      const deep = 1.8, ok = [[-1.4, deep + 0.2], [1.4, deep + 0.2], [0, deep + 0.3]].every(([a, o]) => { const [x, z] = W(t + a, o); return !inBuilding(x, z) && !inRoad(x, z); });
      const D = ok ? deep : 0.8, yh = y0 + 3.0, yl = y0 + 2.6, a = Math.atan2(yh - yl, D), Lr = Math.hypot(D, yh - yl) + 0.25;
      box(t, D / 2 + 0.1, (yh + yl) / 2, 3.0, 0.07, Lr, C('#a8603f'), false, a);                          // faldón de teja
      for (let x = -1.42; x < 1.45; x += 0.16) box(t + x, D / 2 + 0.12, (yh + yl) / 2 + 0.05, 0.08, 0.05, Lr, C(x * 7 % 2 < 1 ? '#9a5236' : '#b0603e'), true, a);   // canales y cobijas
      box(t, D + 0.15, yl - 0.07, 3.0, 0.06, 0.1, C('#8f4a30'), true);                                // borde del alero
      box(t, D / 2, yl - 0.14, 2.8, 0.05, D - 0.1, C('#d8d4c8'), true);                               // techo del porche
      if (!ok) return;
      for (const s of [-1, 1]) box(t + s * 1.25, D - 0.12, y0 + 1.36, 0.18, 2.72, 0.18, Cm(Pl.wall, 0.95));
      box(t, D / 2, y0 + 0.04, 2.9, 0.08, D, C('#b3735a'));                               // solería del porche
    }
    function obraBalc(tc, fl) {                             // balcón de obra corrido: losa, peto macizo del color de la casa y albardilla
      if (!cell) return;
      const BW = MODULE_W - 0.12, BD = 0.6, y0 = rowY(fl, 0), ys0 = y0 + 0.02, top = ys0 + 0.08;
      const ta = Math.max(0.05, tc - BW / 2), tb = Math.min(f.len - 0.05, tc + BW / 2), w = tb - ta, t = (ta + tb) / 2;
      if (w < 1.2 || !freeOut(ta, tb, BD + 0.05)) return;
      const pc = Cm(Pl.wall, 0.98), alb = Pl.colTrim ? trimC : C('#f1efe8');
      box(t, BD / 2, ys0 - 0.06, w, 0.16, BD, alb);                                            // canto de la losa
      box(t, BD - 0.06, top + 0.52, w, 1.04, 0.12, pc);                                         // peto frontal
      for (const sd of [-1, 1]) box(t + sd * (w / 2 - 0.06), BD / 2, top + 0.52, 0.12, 1.04, BD - 0.1, Cm(Pl.wall, 0.94));
      box(t, BD - 0.06, top + 1.07, w + 0.06, 0.07, 0.2, alb);                                  // albardilla
    }
    function paves(t, yb, w, h) {                           // ventana de bloques de vidrio (pavés)
      if (!cell) return;
      box(t, 0.03, yb + h / 2, w, h, 0.05, C('#c6dcdc'));
      for (let x = -w / 2 + 0.19; x < w / 2 - 0.05; x += 0.19) box(t + x, 0.06, yb + h / 2, 0.02, h, 0.01, C('#e8eeec'), true);
      for (let y = 0.19; y < h - 0.05; y += 0.19) box(t, 0.06, yb + y, w, 0.02, 0.01, C('#e8eeec'), true);
    }
    function carShed(t, y0) {                               // tejadillo de chapa (o pérgola) sobre el coche, en el jardín delantero
      const D = 3.4, W2 = 3.0;
      const ok = [[-W2 / 2, D], [W2 / 2, D], [0, D + 0.4], [-W2 / 2, D / 2], [W2 / 2, D / 2]].every(([a, o]) => { const [x, z] = W(t + a, o); return !inBuilding(x, z) && !inRoad(x, z); });
      if (!ok || !freeOut(t - W2 / 2, t + W2 / 2, D + 0.3)) return;
      if (carportKind === 'pergola') {                      // pérgola: pies, dos jácenas y viguetas (madera o metal)
        const wc = C(carportC), yt = y0 + 2.5;
        for (const sd of [-1, 1]) { box(t + sd * (W2 / 2 - 0.06), D - 0.06, y0 + 1.25, 0.12, 2.5, 0.12, wc); box(t + sd * (W2 / 2 - 0.06), D / 2, yt + 0.08, 0.1, 0.16, D + 0.2, wc); }
        box(t, D - 0.06, yt - 0.05, W2 + 0.3, 0.16, 0.1, wc, true);
        for (let x = -W2 / 2; x <= W2 / 2 + 1e-3; x += 0.42) box(t + x, D / 2, yt + 0.21, 0.07, 0.1, D + 0.3, Cm(carportC, 0.9), true);
        return;
      }
      const sc = C(carportC), pc = C(carportC === '#5a3f2c' ? '#5a3f2c' : '#7d8285'), yh = y0 + 2.75, yl = y0 + 2.4, ang = Math.atan2(yh - yl, D);
      box(t, D / 2, (yh + yl) / 2, W2 + 0.2, 0.05, Math.hypot(D, yh - yl) + 0.2, sc, false, ang);      // chapa inclinada hacia la calle
      for (let x = -W2 / 2 + 0.25; x < W2 / 2; x += 0.5) box(t + x, D / 2, (yh + yl) / 2 + 0.035, 0.04, 0.03, Math.hypot(D, yh - yl), Cm(carportC, 0.8), true, ang);   // grecas
      for (const sd of [-1, 1]) box(t + sd * (W2 / 2 - 0.05), D - 0.05, y0 + (yl - y0) / 2, 0.08, yl - y0, 0.08, pc);          // pilares
      box(t, D - 0.05, yl - 0.06, W2, 0.1, 0.08, pc, true);                                    // viga
    }
    function shopAwn(t) {                                   // toldo que cita la ficha del local, bajo su rótulo (una vez)
      const ai = (SF?.shop || SF?.sign) && !awnDone && !canopyW ? awnIdx(SF, note) : -1;
      const aw = Math.min(+SF?.awningW || 3.2, f.len - 0.2);
      if (ai >= 0) { awnDone = true; awning(Math.max(aw / 2 + 0.1, Math.min(f.len - aw / 2 - 0.1, t)), rowY(0, 2.33), aw, ai,sign?.[0].art.valance); }
    }
    function shopFront(t, fl, k, closed = false) {         // rótulo y toldo de los comercios
      if (sign && !signDone && !canopyW) {
        signDone = true; placeSign(t, rowY(fl, 2.43));
        return;
      }
      if (SF && !SF.synth && !canopyW) { const ai = awnIdx(SF, note); if (ai >= 0 && !closed && !((SF.shop || SF.sign) && awnDone)) awning(t, rowY(fl, 2.38), 3.2, ai); }
      if (S.noSign || sign || SF) return;
      // Sin nombre documentado, dejar libre el friso. Las cajas aleatorias que
      // imitaban letras también añadían docenas de instancias por escaparate.
      if (!closed && hash(k * 11, f.len * 13) < 0.6) awning(t, rowY(fl, 2.38), 3.2, Pl.awn);
      if (!closed && fl === 0 && !terraceDone && nearPlaza(mx, mz) && hash(k * 17, f.len * 3) < 0.7) { terraceDone = true; terrace(t); }
    }
    // La cota de planta es común a todo el edificio. En pendiente, prolongar
    // la tabica hasta el punto más bajo del solar sin añadir otra malla.
    function threshold(t,top,w,depth,color) {
      const bottom=Math.min(top-.12,f.b.g0-.12);
      box(t,depth/2-.02,(top+bottom)/2,w,top-bottom,depth,color);
    }
    // Paños con distribución documentada, independientes de la modulación residencial.
    function fittedFront() {
      signDone = true;
      if (!cell) return;
      const len = f.len, at = u => len * (rs > 0 ? u : 1-u), Y = v => rowY(0,v);
      const panel = (key,left,right,low,high,out,data) => {
        const a=at(left), b=at(right), y=Y(low), yt=Y(high);
        cell.reqs.push({ key,w:Math.abs(b-a),h:yt-y, ...data, quad:[
          P(a,out,y),P(b,out,y),P(b,out,yt),P(a,out,yt)
        ] });
      };
      panel('front:'+f.b.id,0,1,-.3,3,.014,{ facade:{front,F:SF,len} });
      for(const {kind,center,width,bottom,top} of baysOf(front)) {
        const t=at(center), w=len*width, y=Y(bottom), h=Y(top)-y;
        const bars=kind==='bars', display=kind==='display';
        const c = C(front.granite?'#8c8f92':front.brick?'#b46c49':kind==='metal'?'#27292b':front.frame);
        frame(t,y,w,h,front.granite||front.brick ? .135:.062,.087,c,bars||display);
        if (front.brick) for(const side of [-1,1]) for(let v=.08;v<h;v+=.085)
          box(t+side*(w+.135)/2,.089,y+v,.135,.006,.008,C('#d4c2b1'),true);
        if (bars) {
          ironP(t,.142,y-.04,w+.05,h+.08,false,!!front.plaque);
          box(t,.09,y-.064,w+.22,.067,.2,C('#c6bcaa'));
        } else if (!display) {
          threshold(t,Y(.09),w+.18,.26,C('#ada69c'));
          box(t+rs*(w*.39),.097,Y(1.09),.035,.34,.08,C(kind==='wood'?'#c2984f':'#bdc1c2'),true);
        }
      }
      const s=sign[0];
      if(front.plaque) {
        poiSign(s,len/2,Y(1.31),{ w:s.st.w, h:.72*ys });
      } else if(front.awning) {
        awnSign(at(front.bays[0][1]),true);
        panel('bar-placa',.344,.421,1.56,1.84,.041,{ art:{text:'BAR',sub:'ESCALERA',font:'bold',fg:'#233750',bg:'#f3ede1'} });
      } else {
        poiSign(s,len/2,Y(2.42),{ w:front.fascia*len, h:.49*ys });
        if (front.cornerShade) awning(at(.81),Y(2.4),len*.31,13);
        if (front.shade) awning(len/2,Y(2.4),len*.79,awnIdx(SF,note));
        if (front.brick) for (const [kind,u,w] of front.bays) if (kind==='display')
          awning(at(u),Y(2.39),len*w+.26,awnIdx(SF,note));
      }
    }
    // Toldo de puerta y toldo grande de terraza con el texto sobre el faldón.
    function awnSign(t, small=false) {
      if (awnDone) return; awnDone = true;
      const aw = Math.min(+SF?.awningW || (sign[0].art.onCloth ? 4.8 : small ? 2.45 : 3.2), f.len - 0.2), tc = Math.max(aw / 2 + 0.1, Math.min(f.len - aw / 2 - 0.1, t));
      const y=rowY(0,small?2.78:2.97), D=small?1.12:2.6, drop=small ? .28:.39, vh=small ? .33:.56;
      const ai = awnIdx(SF, note), bg = C(sign[0].art.bg);
      if (cell && ai >= 0) {
        const SG = cell.signs, du = 1 / AWN_N, u0 = (ai % AWN_N) * du + 0.001, u1 = u0 + du - 0.002, o = SG.pos.length / 3;
        for (const q of [P(tc - aw / 2, 0.02, y), P(tc + aw / 2, 0.02, y), P(tc + aw / 2, D, y - drop), P(tc - aw / 2, D, y - drop)]) SG.pos.push(q[0], q[1], q[2]);
        SG.uv.push(u0, 0.122, u1, 0.122, u1, 0.05, u0, 0.05); SG.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
      }
      box(tc, D, y - drop - vh / 2 + 0.02, aw, vh, 0.04, bg);                                   // faldón
      for (const sd of [-1, 1]) box(tc + sd * (aw / 2 - 0.05), D / 2, y - drop / 2 - 0.02, 0.04, 0.04, D, Cm('#3a3c3e', 1), true);   // brazos
      if (!cell) return;
      const s = sign[0], w = Math.min(aw - 0.3, s.st.w || aw * 0.9), h = vh - 0.14, L = tc - rs * w / 2, Rr = tc + rs * w / 2, yb = y - drop - vh + 0.09;
      cell.reqs.push({ quad: [P(L, D + 0.025, yb), P(Rr, D + 0.025, yb), P(Rr, D + 0.025, yb + h), P(L, D + 0.025, yb + h)], w, h, s });
      if (cell.signPos) cell.signPos.push([s.poi.n, ...W(tc, 0).map(v => +v.toFixed(1))]);
    }
    // rótulo de un local en t: en el toldo si la ficha lo pide, si no en la fachada (yAt) con el toldo debajo
    function placeSign(t, yAt) {
      if (sign[0].art.onCloth) { awnSign(t,true); return; }
      if (SF?.signOnAwning && awnIdx(SF, note) >= 0) { awnSign(t); return; }
      if (sign.length===1) poiSign(sign[0], t, yAt);
      else {
        // Si hay varios POI sin ficha, repartir el paño en el orden de la calle.
        const span=f.len/sign.length;
        sign.forEach((s,i)=>poiSign(s,span*(i+.5),yAt,{w:Math.min(4.2,span-.18),h:.5*ys}));
      }
      shopAwn(t);
    }
    function awning(t, y, w, ai, valance) {                 // toldo de rayas inclinado con faldón
      if (!cell) return;
      const SG = cell.signs, D = 1.0, drop = 0.38, du = 1 / AWN_N, u0 = (ai % AWN_N) * du + 0.001, u1 = u0 + du - 0.002, o = SG.pos.length / 3;
      const p = [P(t - w / 2, 0.02, y), P(t + w / 2, 0.02, y), P(t + w / 2, D, y - drop), P(t - w / 2, D, y - drop), P(t - w / 2, D, y - drop - 0.22), P(t + w / 2, D, y - drop - 0.22)];
      for (const q of p) SG.pos.push(q[0], q[1], q[2]);
      SG.uv.push(u0, 0.122, u1, 0.122, u1, 0.05, u0, 0.05, u0, 0.012, u1, 0.012);   // lona y faldón festoneado
      SG.idx.push(o, o + 1, o + 2, o, o + 2, o + 3, o + 3, o + 2, o + 5, o + 3, o + 5, o + 4);
      if (valance) {
        const l=t-rs*w*.49,r=t+rs*w*.49,bot=y-drop-.215,top=y-drop-.005;
        cell.reqs.push({ key:'cloth:'+valance, w:w*.98, h:.21,
          art:{text:valance,bg:AWN_COL[ai],fg:'#694934',font:'serif',fabric:true,lit:false},
          quad:[P(l,D+.009,bot),P(r,D+.009,bot),P(r,D+.009,top),P(l,D+.009,top)] });
      }
    }
    function canopyFront() {                                // marquesina corrida sobre el bajo con el rótulo en su frente
      let D = 1.3; const h = 0.6 * ys, y = rowY(0, 2.6), tc = f.len / 2, W2 = canopyW;
      if (!freeOut(tc - W2 / 2, tc + W2 / 2, D)) D = 0.5;
      const cc = HEXC(SF?.canopy) ? C(HEXC(SF.canopy)) : C('#eeece6');
      box(tc, D / 2, y + h / 2, W2, h, D, cc);
      box(tc, D / 2, y - 0.02, W2 - 0.1, 0.04, D - 0.1, Cm(HEXC(SF?.canopy) || '#eeece6', 0.8), true);   // falso techo
      signDone = true;
      const span=W2/sign.length;
      sign.forEach((s,i)=>poiSign(s, tc-W2/2+span*(i+.5), y+.06*ys,
        { out:D, w:Math.min(span-.3,s.st.w || Math.max(4.2,span*.55)), h:h-.12*ys }));
    }
    function poiSign(s, t, yAt, o) {                        // rótulo con el nombre real del comercio
      let w = Math.min(f.len - 0.3, o?.w || s.st.w || (s.st.cross ? 3.2 : 4.2)), h = o?.h || (yAt ? 0.5 * ys : 0.55);
      if (s.st.w && !o) h = Math.max(h, Math.min(1.2, s.st.w / 7));
      let y = yAt ?? f.base + 2.62 * ys;
      const out = o?.out ?? 0;
      if (!o && !s.st.big) y = Math.max(f.base + 2.3, Math.min(y, f.top - h - 0.06));      // que no asome por encima del peto
      if (s.st.big && !o) {                                 // nave: banda corrida o cartel grande en lo alto del frontal, sobre los portones
        const H = f.top - f.base;                            // alto del frontal
        w = Math.min(f.len - 0.4, s.st.w || Math.max(6, f.len * 0.92), 34); h = Math.max(1.1, Math.min(3.2, w / 5.5, H - 3.35));
        y = Math.max(f.base + 3.1, Math.min(f.top - h - 0.2, f.base + 7));
        t = f.len / 2;
      }
      const tt = Math.max(w / 2 + 0.1, Math.min(f.len - w / 2 - 0.1, t));
      const painted = s.art?.painted;
      if (!painted) box(tt, 0.04 + out, y + h / 2, w + 0.04, h + 0.04, 0.08, C(s.st.bg));
      const L = tt - rs * w / 2, Rr = tt + rs * w / 2;      // el texto se lee de izquierda a derecha desde la calle
      if (!cell) return;
      if (cell.signPos && !o?.copy) cell.signPos.push([s.poi.n, ...W(tt, 0).map(v => +v.toFixed(1))]);
      const depth = out + (painted ? .034 : .09);
      cell.reqs.push({ quad: [P(L,depth,y), P(Rr,depth,y), P(Rr,depth,y+h), P(L,depth,y+h)], w, h, s });
      if (s.st.cross) {                                     // cruz verde en banderola
        const tx = Math.min(f.len - 0.2, tt + w / 2 + 0.1), yc = y + 0.9, cw = 0.8;
        box(tx, 0.2, yc, 0.06, 0.06, 0.4, C('#555'), true);
        // El soporte y la placa tienen silueta de cruz, incluso vistos de canto.
        box(tx,.4+cw/2,yc,.092,cw,cw/3,C('#1a2e26'));
        box(tx,.4+cw/2,yc,.09,cw/3,cw,C('#1a2e26'));
        for (const e of [-.051,.051]) for (const [b,d,dy] of [[cw/3,cw,0],[cw/3,cw/3,-cw/3],[cw/3,cw/3,cw/3]]) {
          const A=.4+(cw-d)/2, B=A+d;
          cell.reqs.push({ key:dy?'cross-tip':'cross',cross:true,w:d,h:b,quad:[
            P(tx+e,A,yc+dy-b/2),P(tx+e,B,yc+dy-b/2),P(tx+e,B,yc+dy+b/2),P(tx+e,A,yc+dy+b/2)
          ] });
        }
      }
      if (s.st.terrace && !cell.signPos) terrace(tt,s.slot);
    }
    function terrace(t,slot) {                              // mesas y sillas en la acera o la plaza, si hay sitio
      if (!cell) return;
      let n = 0;
      for (const off of [0, -2.6, 2.6, -5.2, 5.2]) {
        const tt = t + off; if (tt < 0.8 || tt > f.len - 0.8) continue;
        if(f.casa?.rotulos){
          const u=rs>0 ? tt/f.len : 1-tt/f.len;
          if(f.casa.rotulos.some(([id,x,w])=>slot!==id && Math.abs(u-x)*f.len<w*f.len/2+.92)) continue;
          if(f.casa.bays.some(([kind,x,,lo,,,finish])=>lo<.5 && (kind==='door'||finish==='entry') && Math.abs(u-x)*f.len<1.38))continue;
        }
        for (const out of [1.9, 2.6, 3.3]) {
          const [qx, qz] = W(tt, out);
          const ok = [[0, 0], [0.9, 0.9], [-0.9, 0.9], [0.9, -0.9], [-0.9, -0.9]].every(([a, c]) => { const [x, z] = W(tt + a, out + c); return !inBuilding(x, z) && !inRoad(x, z); })
            && !nearTree(qx, qz, 2.0) && !furnitureNear(qx, qz, 1.0) && clearOf(qx, qz, 1.05);
          if (!ok) continue;
          table(tt, out); n++; break;
        }
        if (n >= 4) break;
      }
    }
    function table(t, out) {
      const [x, z] = W(t, out), g = gh(x, z), alu = C('#b9bcbf'), wh = C(hash(t * 10, out) < 0.5 ? '#f1efe8' : '#3b3d40');
      box(t, out, g + 0.73, 0.7, 0.03, 0.7, alu); box(t, out, g + 0.36, 0.05, 0.72, 0.05, alu, true); box(t, out, g + 0.01, 0.45, 0.02, 0.45, alu, true);
      for (const [a, c, r] of [[0.62, 0, 1], [-0.62, 0, 1], [0, 0.62, 0], [0, -0.62, 0]]) {   // cuatro sillas
        const sx = t + a, so = out + c;
        box(sx, so, g + 0.45, 0.42, 0.04, 0.42, wh);
        const bx = r ? sx + Math.sign(a) * 0.2 : sx, bo = r ? so : so + Math.sign(c) * 0.2;
        box(bx, bo, g + 0.68, r ? 0.04 : 0.42, 0.42, r ? 0.42 : 0.04, wh);
        for (const e of [-0.18, 0.18]) box(r ? sx : sx + e, r ? so + e : so, g + 0.22, r ? 0.36 : 0.025, 0.44, r ? 0.025 : 0.36, Cm('#b9bcbf', 0.9), true);   // patas de trineo
      }
      if (!f.casa?.toldos && hash(t * 7, out * 3) < 0.6) { // sombrilla donde no hay toldo fijo
        const pc = C(hash(t, out) < 0.5 ? '#f1ecdc' : '#2e7d57');
        box(t, out, g + 1.2, 0.04, 2.4, 0.04, C('#d8d6d0'), true);
        for (let i = 0; i < 4; i++) { const yw = yaw + i * Math.PI / 2; raw(x + Math.sin(yw) * 0.5, g + 2.28, z + Math.cos(yw) * 0.5, yw, 0.3, 2.0, 0.03, 1.05, pc); }
      }
    }
    function indGate(kind, t, fl) {
      const y0 = rowY(fl, 0);
      if (kind === 1) {                                     // portón de nave con nervios verticales
        const gcol = SF && !SF.synth && HEXC(SF.garageColor) ? HEXC(SF.garageColor) : S.gate, hh = 2.85 * ys, gc = C(gcol);
        frame(t, y0, 3.2, hh, 0.08, 0.06, Cm(gcol, 0.6), false);
        box(t, 0.015, y0 + hh / 2, 3.2, hh, 0.03, gc);
        for (let x = -1.44; x <= 1.45; x += 0.32) box(t + x, 0.035, y0 + hh / 2, 0.03, hh, 0.012, Cm(gcol, 0.75), true);
        box(t, 0.035, y0 + hh * 0.5, 3.2, 0.06, 0.02, Cm(gcol, 0.7), true);
        zocIntervals.push([zcur, t - 1.7]); zcur = t + 1.7;
      } else if (kind === 3) {
        box(t, 0.07, rowY(fl, 1.88), 1.9, 0.05, 0.14, C('#9a9c98'));
        ironP(t, 0.08, rowY(fl, 1.9), 1.8, 0.7 * ys);
      }
    }
    function zocalo() {                                     // zócalo en relieve con el color de cada casa
      const zt = f.base + (zocH || 0.9) * ys, zb = f.base - 0.4;
      const zc = C(Pl.zoc), out = S.zoc === 'paint' ? 0.012 : 0.025;
      for (const [a, c] of zocIntervals) {
        if (c - a < 0.05) continue;
        if (S.zoc === 'paint' || (Pl.zocSurvey && zocH !== S.zocH)) {
          quad(T, P(a, out, zb), P(c, out, zb), P(c, out, zt), P(a, out, zt), zc);
        } else if (S.zoc !== 'brick') {                     // aplacado: solo el remate superior en relieve
          const sc = Pl.zocSurvey ? Cm(Pl.zocSurvey, 1.1) : Cm(S.zocColor, 1.2);
          quad(T, P(a, out, zt - 0.04), P(c, out, zt - 0.04), P(c, out, zt), P(a, out, zt), sc);
          quad(T, P(a, 0, zt), P(c, 0, zt), P(c, out, zt), P(a, out, zt), sc);
        }
      }
    }
  }

  // ---------------- atlas de rótulos (nombres reales) y toldos
  // Atlas único. Los rótulos que emiten luz se agrupan en la parte superior,
  // franjas de toldo en la banda inferior (y 1792..2048 → v 0..0.125)
  const AT = 2048, atlas = document.createElement('canvas'); atlas.width = atlas.height = AT;

  const g = atlas.getContext('2d');
  g.fillStyle = '#777'; g.fillRect(0, 0, AT, AT);
  // toldos: 8 de rayas con blanco y 8 lisos, 128 px cada uno (8 franjas)
  const AWW = AT / AWN_N;
  AWN_COL.forEach((c, i) => {
    const x0 = i * AWW, plain = i >= AWN_STRIPED, n = 8, sw = AWW / n, c2 = plain ? c : '#f1ecdc';
    for (let k = 0; k < n; k++) { g.fillStyle = k % 2 ? c2 : c; g.fillRect(x0 + k * sw, 1792, sw + 1, 256); }
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x0, 1792, AWW, 12);
    g.fillStyle = '#777'; g.fillRect(x0, 2048 - 20, AWW, 20);
    for (let k = 0; k < n; k++) { g.fillStyle = k % 2 ? c2 : c; g.beginPath(); g.arc(x0 + (k + 0.5) * sw, 2048 - 72, sw / 2, 0, Math.PI); g.fill(); }
  });
  const panelKey = r => r.key || r.s;
  const rows = new Map(), panels = new Map();
  const pre = nearAcc(); pre.signPos = signPos;
  for (const f of faces) if (poiFace.has(f)) emitFace(f, pre, null);
  for (const r of pre.reqs) {
    const key=panelKey(r), a=r.art || r.s?.art;
    if (!panels.has(key)) panels.set(key,{
      key, ratio:r.w/r.h, art:a, facade:r.facade, cross:r.cross,
      pixels:r.cross ? 40 : r.facade ? 256 : a.sub ? 112 : 80,
      lit:!!(r.cross || a?.lit)
    });
  }
  nSigns=signPos.length;
  const {rects,split}=packSigns([...panels.values()]);
  for(const {key,x,y,w,h} of rects) {
    const {art,facade,cross}=panels.get(key);
    g.save(); g.translate(x,y);
    g.beginPath(); g.rect(-4,-4,w+8,h+8); g.clip();
    if (cross) {
      g.fillStyle='#06562a'; g.fillRect(-4,-4,w+8,h+8);
      g.fillStyle='#21ff76';
      const cols=key==='cross'?21:7;
      for(let j=0;j<7;j++) for(let i=0;i<cols;i++) {
        g.beginPath(); g.arc((i+.5)*w/cols,(j+.5)*h/7,h/18,0,Math.PI*2); g.fill();
      }
    } else if (facade) drawFront(g,facade,w,h);
    else drawLabel(g,art,w,h);
    g.restore();
    const u0=x/AT,u1=(x+w)/AT,v0=1-(y+h)/AT,v1=1-y/AT;
    rows.set(key,[u0,v0,u1,v0,u1,v1,u0,v1]);
  }
  const map=new THREE.CanvasTexture(atlas); map.colorSpace=THREE.SRGBColorSpace; map.anisotropy=8;
  const signMat = new THREE.MeshStandardMaterial({ map, emissive:0xffffff, emissiveIntensity:.35, roughness:.6, side:THREE.DoubleSide });
  // Reutilizar la muestra de color lineal. Evita otro atlas RGBA de 2048² y su lectura.
  signMat.onBeforeCompile=shader=>{
    shader.uniforms.signSplit={value:1-split/AT};
    shader.fragmentShader='uniform float signSplit;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',
      'totalEmissiveRadiance *= diffuseColor.rgb * (0.19 * step(signSplit, vMapUv.y));');
  };
  signMat.customProgramCacheKey=()=> 'storefront-glow-1';

  // ---------------- mallas (horneadas por celdas al acercarse la cámara, liberadas al alejarse)
  const root = new THREE.Group(); root.name = 'facade3d'; ctx.scene.add(root);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), qt = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), ax = new THREE.Vector3(1, 0, 0), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  const gUnit = new THREE.BoxGeometry(1, 1, 1); gUnit.userData.shared = true;
  const gPanel = new THREE.PlaneGeometry(1, 1); gPanel.translate(0, 0.5, 0); gPanel.userData.shared = true;
  const merged = (T, mat, uv) => {
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(T.pos, 3));
    if (T.col) bg.setAttribute('color', new THREE.Float32BufferAttribute(T.col, 3));
    if (uv) bg.setAttribute('uv', new THREE.Float32BufferAttribute(T.uv, 2));
    bg.setIndex(T.idx); if (T.nor) bg.setAttribute('normal', new THREE.Float32BufferAttribute(T.nor, 3)); else bg.computeVertexNormals();
    const m = new THREE.Mesh(bg, mat); m.castShadow = m.receiveShadow = true; return m;
  };
  let tris = 0, farTris = 0;
  function* bakeFar(T) {
    const A = farAcc(); let n = 0;
    for (const f of T.faces) { emitFace(f, null, A); if (slice()) yield; }
    yield;
    if (A.idx.length) { A.pos = new Float32Array(A.pos); yield; A.col = new Float32Array(A.col); A.nor = new Float32Array(A.nor); yield; T.mesh = merged(A, trimMat); T.tris = A.idx.length / 3; farTris += T.tris; freeAfterUpload(T.mesh); root.add(T.mesh); builtFar.add(T); }
    else T.mesh = false;
  }
  const near = new THREE.Group(); root.add(near);
  function* bakeNear(c) {
    const A = nearAcc(); let n = 0;
    for (const f of c.faces) { emitFace(f, A, null); if (slice()) yield; }
    yield;
    const g2 = new THREE.Group(); g2.visible = false; c.tris = 0;
    // cajas por cuadrantes de 50 m (gruesas primero, finas después: .count recorta las finas a media
    // distancia): así la cámara y la sombra descartan los cuadrantes que no ven y se ocultan los lejanos
    c.quads = [];
    const H = CELL / 2, x0 = c.cx - H, z0 = c.cz - H;
    const qOf = (L, j) => (L[j] >= c.cx ? 1 : 0) + (L[j + 2] >= c.cz ? 2 : 0);
    for (let qd = 0; qd < 4; qd++) {
      let nC = 0, nF = 0;
      for (let j = 0; j < A.coarse.length; j += 11) if (qOf(A.coarse, j) === qd) nC++;
      for (let j = 0; j < A.fine.length; j += 11) if (qOf(A.fine, j) === qd) nF++;
      if (!nC && !nF) continue;
      const m = new THREE.InstancedMesh(gUnit, stone, nC + nF); let i = 0;
      for (const L of [A.coarse, A.fine]) for (let j = 0; j < L.length; j += 11) {
        if (qOf(L, j) !== qd) continue;
        q.setFromAxisAngle(up, L[j + 3]); if (L[j + 4]) q.multiply(qt.setFromAxisAngle(ax, L[j + 4]));
        m4.compose(v3.set(L[j], L[j + 1], L[j + 2]), q, sc.set(L[j + 5], L[j + 6], L[j + 7])); m.setMatrixAt(i, m4);
        m.setColorAt(i, col.setRGB(L[j + 8], L[j + 9], L[j + 10]));
        i++;
        if ((i & 255) === 255 && slice()) yield;
      }
      m.castShadow = m.receiveShadow = true; m.computeBoundingSphere(); g2.add(m); c.tris += (nC + nF) * 12;
      c.quads.push({ m, nC, nAll: nC + nF, cx: x0 + (qd & 1 ? H * 1.5 : H * 0.5), cz: z0 + (qd & 2 ? H * 1.5 : H * 0.5) });
      yield;
    }
    const ni = A.iron.length / 10;
    if (ni) {
      const m = new THREE.InstancedMesh(gPanel, iron, ni);
      for (let i = 0, j = 0; i < ni; i++, j += 10) { q.setFromAxisAngle(up, A.iron[j + 3]); m4.compose(v3.set(A.iron[j], A.iron[j + 1], A.iron[j + 2]), q, sc.set(A.iron[j + 4], A.iron[j + 5], A.iron[j + 6])); m.setMatrixAt(i, m4); m.setColorAt(i, col.setRGB(A.iron[j + 7], A.iron[j + 8], A.iron[j + 9])); if ((i & 255) === 255 && slice()) yield; }
      m.castShadow = true; m.receiveShadow = true; g2.add(m); c.tris += ni * 2; m.computeBoundingSphere();
    }
    yield;
    if (A.tiles.idx.length) { yield; c.tileMesh = merged(A.tiles, tileMat); c.tileMesh.castShadow = false; g2.add(c.tileMesh); c.tris += A.tiles.idx.length / 3; }
    for (const r of A.reqs) {
      const uv = rows.get(panelKey(r)); if (!uv) continue;
      const SG = A.signs, o = SG.pos.length / 3;
      for (const qq of r.quad) SG.pos.push(qq[0], qq[1], qq[2]);
      SG.uv.push(...uv); SG.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    yield;
    if (A.signs.idx.length) { const m = merged(A.signs, signMat, true); m.castShadow = false; g2.add(m); c.tris += A.signs.idx.length / 3; }
    freeAfterUpload(g2);
    c.group = g2; near.add(g2); tris += c.tris; builtNear.add(c);
  }
  const builtNear = new Set(), builtFar = new Set();     // solo se recorren las celdas construidas en cada fotograma
  function dropNear(c) { if (c.group) { disposeTree(c.group); tris -= c.tris; } c.group = null; c.quads = c.tileMesh = null; builtNear.delete(c); }
  function dropFar(T) { if (T.mesh) { disposeTree(T.mesh); farTris -= T.tris; } T.mesh = null; builtFar.delete(T); }
  const cam = ctx.camera, stream = ctx.stream;
  // sin gestor de carga (o con ?relieve=todo): todo de golpe, como antes
  const all = !stream || ctx.query.get('relieve') === 'todo';
  if (all) { for (const T of far.values()) { const it = bakeFar(T); while (!it.next().done); } for (const c of cells.values()) { const it = bakeNear(c); while (!it.next().done); } }
  let lx = 1e9, lz = 1e9;
  // distancias de src/lod.js (por calidad): la distancia es al borde de la celda, no a su centro
  const rd = (c, S, x, z) => Math.hypot(Math.max(Math.abs(x - c.cx) - S / 2, 0), Math.max(Math.abs(z - c.cz) - S / 2, 0));
  let farCast = null;
  function plan(x, z) {          // pide/descarta celdas según la distancia
    const NEAR_BUILD = LOD.facadeNear + 60, NEAR_DROP = LOD.facadeNear + 160, FAR_BUILD = LOD.facadeFar + 120, FAR_DROP = LOD.facadeFar + 300;
    for (const T of far.values()) {
      const d = rd(T, FAR_CELL, x, z), key = 'ff' + T.k;
      if (d < FAR_BUILD) { if (T.mesh == null) stream.request(key, d + 150, () => bakeFar(T)); }
      else if (d > FAR_DROP) { stream.cancel(key); dropFar(T); }
    }
    for (const c of cells.values()) {
      const d = rd(c, CELL, x, z), key = 'fn' + c.k;
      if (d < NEAR_BUILD) { if (!c.group) stream.request(key, d, () => bakeNear(c)); }
      else if (d > NEAR_DROP) { stream.cancel(key); dropNear(c); }
    }
  }
  return {
    stats: { adjusted, surveyed, cells: cells.size, farCells: far.size, get tris() { return tris; }, get farTris() { return farTris; }, get boxes() { return nBoxes; }, signs: nSigns, pois: poiFace.size, signPos, atlasPanels: rows.size,
      get built() { let n = 0, f = 0; for (const c of cells.values()) if (c.group) n++; for (const T of far.values()) if (T.mesh) f++; return { near: n, far: f }; } },
    plan,
    update() {      // relieve cerca; piezas finas a media distancia; coronación hasta LOD.facadeFar
      night(signMat);
      const px = cam.position.x, pz = cam.position.z;
      if (!all && (px - lx) ** 2 + (pz - lz) ** 2 > 100) { lx = px; lz = pz; plan(px, pz); }
      const cast = LOD.facadeFarCast;
      for (const T of builtFar) { const d = rd(T, FAR_CELL, px, pz); T.mesh.visible = d < LOD.facadeFar; T.mesh.castShadow = cast || d < 1; }
      for (const c of builtNear) {
        const d = rd(c, CELL, px, pz), nearC = d < LOD.facadeNear;
        c.group.visible = nearC;
        if (nearC && c.quads) for (const Q of c.quads) {
          const dq = rd(Q, CELL / 2, px, pz);
          Q.m.visible = dq < LOD.facadeNear; Q.m.count = dq < LOD.facadeFine ? Q.nAll : Q.nC; Q.m.castShadow = dq < LOD.facadeCast;
        }
        if (c.tileMesh) c.tileMesh.visible = d < LOD.facadeTiles;
      }
    },
  };
}

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9;
  let t = ((px - ax) * dx + (pz - az) * dz) / l2; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
