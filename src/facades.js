// Fachadas procedurales para Palomares del Río (Aljarafe sevillano), calibradas con Street View:
//  · casco (Catastro anterior a ~1978): cal blanca con zócalos altos de azulejo imitación ladrillo,
//    granito pulido, plaqueta de piedra, azulejo vidriado o pintura; recercados de cenefa cerámica o
//    granito; rejas de forja, puertas de madera de cuarterones o claveteadas, portones de dos hojas
//  · adosados de promoción (80s–2000s): todos iguales en la misma hilera (blanco con recercados y
//    pilastras de almagra o albero, albero con blanco, salmón con blanco, blanco "de aluminio")
//  · pareados y chalets de urbanización (Las Lomas, La Virreina, Las Escobanas…): almagra, salmón,
//    albero, blanco o ladrillo visto, con impostas y cornisas blancas y tejadillos
//  · vivienda nueva (2010+): cubos blancos con carpintería antracita y ventanales
//  · bloques con bajos comerciales, comercios, naves y edificios públicos
//
// Contrato de UV de los muros (en METROS):
//   u = distancia recorrida a lo largo del muro
//   v = altura sobre la base del edificio (cada planta = FLOOR_H)
//
// Cada textura es un atlas de COLS módulos de ancho × 2 filas de alto:
//   fila inferior  -> planta baja (zócalo, puertas, ventanas, cocheras, escaparates)
//   fila superior  -> planta tipo (balcones, ventanas con persiana)
// Un módulo puede llevar varios huecos (p. ej. cochera + puerta en un adosado estrecho).
// Un shader (onBeforeCompile) muestrea la fila inferior cuando v < FLOOR_H y repite la superior.
//
// El estilo se elige por PROMOCIÓN, no casa a casa: prepareFacades(town) agrupa los edificios que se
// tocan (hileras de adosados, pareados) y los de la misma manzana catastral y año; toda la hilera
// comparte textura y colores de relieve (src/systems/facade3d.js).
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

// ---------------------------------------------------------------- paleta (Street View, sept 2026)
const BLACK_IRON = '#17181a';
const CAL = '#f6f4ee';
const ALMAGRA = '#a8402f';
const ALBERO = '#dba640';
const BRICK_TILE = '#a85d38';       // azulejo imitación ladrillo de los zócalos del casco
const GRANITO = '#b3a49b';          // granito rosa pulido
const PLAQUETA = '#c9b08a';         // plaqueta de piedra beige
const CARAVISTA = '#d6b47a';        // ladrillo visto amarillo-beige
const LADRILLO = '#c27b55';         // ladrillo visto rojizo (chalets, torres)
const ANTRACITA = '#33363a';

// Huecos compuestos: [tipo, centro x en el módulo, ancho]
const COMPOSITE = {
  gardoor: [['garage', 1.38, 2.05], ['door', 2.93, 0.84]],
  doorgar: [['door', 0.67, 0.84], ['garage', 2.22, 2.05]],
  doorwin: [['door', 1.05, 0.95], ['win', 2.62, 0.95]],
  windoor: [['win', 0.98, 0.95], ['door', 2.55, 0.95]],
  win2: [['win', 0.95, 0.95], ['win', 2.65, 0.95]],
  balwin: [['balcony', 1.1, 1.0], ['win', 2.72, 0.85]],
  winbal: [['win', 0.88, 0.85], ['balcony', 2.5, 1.0]],
  wLdoor: [['winL', 1.3, 1.9], ['door', 3.0, 0.9]],
  wLclad: [['winL', 1.25, 1.9], ['clad', 2.95, 0.9]],
  wLwL: [['winL', 1.8, 2.4]],
  glasswL: [['glass', 1.8, 2.5]],
};

// kind: 'res' | 'retail' | 'ind' | 'pub';  fam: familia tipológica (decide el relieve)
// zoc: tipo de zócalo ('paint' | 'brick' | 'granite' | 'stone' | 'tile' | 'none'), zocH su altura
// trimT: recercado ('band' color plano | 'relief' mismo color | 'cenefa' | 'granite' | 'stone' | 'brick' | 'none')
// door: 'wood' | 'stud' | 'panel' | 'modern';  gar: 'leaves' | 'sectional' | 'slat'
// reja: rejas de planta baja ('forja' | 'plana' | null);  rejaUp: también en planta alta
// tejadillo / imposta / pilas: tejadillos de teja sobre huecos de planta baja, impostas y pilastras (relieve)
// sets de relieve (por promoción): trimSet, zocSet, carpSet, gateSet
const STYLES = [
  // ---- CASCO ----
  // 0 — cal con zócalo de azulejo imitación ladrillo y recercados de cenefa cerámica (C. Murillo)
  { name: 'casco-ladrillo', kind: 'res', fam: 'casco', wall: CAL, zoc: 'brick', zocH: 1.05, zocColor: BRICK_TILE, trim: BRICK_TILE, trimT: 'cenefa',
    blind: '#a7a9a6', frame: '#8a5a36', door: '#6b4426', garage: '#5a3a22', door2: 'wood', gar: 'leaves', reja: 'forja', winW: 1.3,
    ground: ['win', 'door', 'win', 'garage'], upper: ['balcony', 'win', 'win', 'balcony'],
    carpSet: ['#6b4426', '#5a3a22', '#4d2f1a', '#7a4f2c'], gateSet: ['#5a3a22', '#6c4a2e', '#2f5a3e', '#7c8288'] },
  // 1 — cal con zócalo y recercados de granito pulido (C. Cortinales)
  { name: 'casco-granito', kind: 'res', fam: 'casco', wall: CAL, zoc: 'granite', zocH: 1.15, zocColor: GRANITO, trim: GRANITO, trimT: 'granite',
    blind: '#cfd0cc', frame: '#e8e6e0', door: '#4a4d50', garage: '#6c6f72', door2: 'panel', gar: 'leaves', reja: 'forja', winW: 1.25,
    ground: ['win', 'door', 'win', 'win'], upper: ['win', 'balcony', 'win', 'win'],
    carpSet: ['#4a4d50', '#5a3a22', '#3d2a1c', '#6e6a62'], gateSet: ['#6c6f72', '#5a3a22', '#2f4f3a'] },
  // 2 — cal con zócalo pintado (gris, almagra, albero, verde…) y recercado en relieve (C. Cervantes)
  { name: 'casco-pintado', kind: 'res', fam: 'casco', wall: CAL, zoc: 'paint', zocH: 1.0, zocColor: '#8a8d8c', trim: CAL, trimT: 'relief',
    blind: '#2f6b46', frame: '#f1efe8', door: '#5a3a22', garage: '#2f5a3e', door2: 'wood', gar: 'leaves', reja: 'forja',
    ground: ['win', 'door', 'garage', 'win'], upper: ['win', 'balcony', 'win', 'balcony'],
    zocSet: ['#8a8d8c', '#6f6f6a', '#8e3b2c', '#d9a441', '#3f5d7a', '#5f6b5a', '#545a5e', '#a3472f', '#7a7c7b'],
    carpSet: ['#2f5a3e', '#5a3a22', '#3d2a1c', '#6b2e26', '#24476a', '#4d2f1a'], gateSet: ['#2f5a3e', '#5a3a22', '#6c4a2e', '#7c8288', '#24476a', '#3f8f7a'] },
  // 3 — planta baja de cal con zócalo y portada de plaqueta de piedra; planta alta de ladrillo visto (C. Iglesia)
  { name: 'casco-plaqueta', kind: 'res', fam: 'casco', wall: CAL, upBrick: CARAVISTA, zoc: 'stone', zocH: 1.0, zocColor: PLAQUETA, trim: PLAQUETA, trimT: 'stone',
    blind: '#d8d6cf', frame: '#8a5a36', door: '#5a2e1c', garage: '#7a3b22', door2: 'stud', gar: 'leaves', reja: 'forja',
    ground: ['win', 'door', 'garage', 'win'], upper: ['balcony', 'win', 'balcony', 'win'],
    carpSet: ['#5a2e1c', '#4d2f1a', '#6b3a22'], gateSet: ['#7a3b22', '#6c4a2e', '#5a3a22'] },
  // 4 — cal con zócalo y recercados de albero
  { name: 'casco-albero', kind: 'res', fam: 'casco', wall: CAL, zoc: 'paint', zocH: 1.0, zocColor: ALBERO, trim: ALBERO, trimT: 'band',
    blind: '#6b4428', frame: '#5d3b22', door: '#4d2f1a', garage: '#5a3a22', door2: 'wood', gar: 'leaves', reja: 'forja',
    ground: ['win', 'door', 'win', 'win'], upper: ['balcony', 'win', 'win', 'balcony'],
    trimSet: [ALBERO, '#d9a441', '#e3b45a'], zocSet: [ALBERO, '#d9a441', '#c98f3a'],
    carpSet: ['#4d2f1a', '#5a3a22', '#2f5a3e'], gateSet: ['#5a3a22', '#2f5a3e', '#6c4a2e'] },
  // 5 — cal con zócalo de azulejo vidriado (marrón, burdeos) — casas de los 70–80 del casco y su ensanche
  { name: 'casco-azulejo', kind: 'res', fam: 'casco', wall: CAL, zoc: 'tile', zocH: 1.0, zocColor: '#7a3427', zocColor2: '#9a4a36', trim: CAL, trimT: 'relief',
    blind: '#b9bab6', frame: '#e8e6e0', door: '#5a3a22', garage: '#3f8f7a', door2: 'panel', gar: 'leaves', reja: 'forja',
    ground: ['win', 'door', 'garage', 'win'], upper: ['win', 'balcony', 'win', 'win'],
    carpSet: ['#5a3a22', '#4a4d50', '#6e4a2a'], gateSet: ['#3f8f7a', '#2f5a3e', '#6c4a2e', '#7c8288', '#ecebe5'] },

  // ---- ADOSADOS DE PROMOCIÓN (módulos iguales: toda la hilera se ve igual) ----
  // 6 — blanco con recercados, pilastras y cornisa de almagra, zócalo de azulejo marrón (C. Andalucía)
  { name: 'adosado-almagra', kind: 'res', fam: 'adosado', wall: CAL, zoc: 'tile', zocH: 0.9, zocColor: '#6e3a28', zocColor2: '#8a4c34', trim: ALMAGRA, trimT: 'band',
    blind: '#d8d6cf', frame: '#f1efe8', door: '#6b4426', garage: '#6c4a2e', door2: 'wood', gar: 'leaves', reja: 'forja', pilas: true, imposta: true,
    ground: ['doorwin', 'doorwin', 'doorwin', 'doorwin'], upper: ['balwin', 'balwin', 'balwin', 'balwin'],
    trimSet: [ALMAGRA, ALMAGRA, '#9a3a2a', ALBERO], carpSet: ['#6b4426', '#5a3a22'], gateSet: ['#6c4a2e', '#5a3a22'] },
  // 7 — albero con recercados, impostas y cocheras blancas (C. Juan Crisóstomo Arriaga, Pdte. F. González)
  { name: 'adosado-albero', kind: 'res', fam: 'adosado', wall: '#e8c46c', zoc: 'paint', zocH: 0.6, zocColor: '#8a8d8c', trim: '#f6f4ee', trimT: 'band',
    blind: '#e9e7df', frame: '#f1efe8', door: '#6b4426', garage: '#f1efe8', door2: 'panel', gar: 'sectional', reja: 'forja', imposta: true,
    ground: ['gardoor', 'gardoor', 'gardoor', 'gardoor'], upper: ['win2', 'win2', 'win2', 'win2'],
    trimSet: ['#f6f4ee', '#f6f4ee', ALMAGRA], zocSet: ['#8a8d8c', '#e8c46c', '#a3472f'], carpSet: ['#6b4426', '#f1efe8', '#5a3a22'], gateSet: ['#f1efe8', '#ecebe5', '#6c4a2e'] },
  // 8 — salmón con recercados y cornisa blancos, balconcillo de forja (C. Juan Méndez Casado)
  { name: 'adosado-salmon', kind: 'res', fam: 'adosado', wall: '#e3907c', zoc: 'paint', zocH: 0.6, zocColor: '#8f4a3c', trim: '#f6f4ee', trimT: 'band',
    blind: '#e9e7df', frame: '#f1efe8', door: '#5a3a22', garage: '#ecebe5', door2: 'panel', gar: 'sectional', reja: 'forja', imposta: true, rejaUp: true,
    ground: ['windoor', 'windoor', 'windoor', 'windoor'], upper: ['winbal', 'winbal', 'winbal', 'winbal'],
    trimSet: ['#f6f4ee'], zocSet: ['#8f4a3c', '#6f6f6a', '#e3907c'], carpSet: ['#5a3a22', '#f1efe8'], gateSet: ['#ecebe5', '#6c4a2e'] },
  // 9 — blanco "de aluminio": persianas y carpintería blancas, rejas planas, cochera seccional (C. Méndez Moreno, Manuel de Falla)
  { name: 'adosado-blanco', kind: 'res', fam: 'adosado', modern: true, wall: '#f4f3ee', zoc: 'paint', zocH: 0.5, zocColor: '#b9b6ad', trim: '#f4f3ee', trimT: 'relief',
    blind: '#ecebe5', frame: '#ecebe5', door: '#ecebe5', garage: '#f1f0ec', door2: 'panel', gar: 'sectional', reja: 'plana', imposta: false,
    ground: ['doorgar', 'doorgar', 'doorgar', 'doorgar'], upper: ['win2', 'win2', 'win2', 'win2'],
    zocSet: ['#b9b6ad', '#8c8f92', '#a9a59b'], carpSet: ['#ecebe5', '#6b4a30', '#ecebe5'], gateSet: ['#f1f0ec', '#ecebe5', '#e4e1d8'] },

  // ---- PAREADOS Y CHALETS DE URBANIZACIÓN ----
  // 10 — almagra con impostas, recercados y cornisa blancos (C. Joaquín Turina, Benacazón, Otoño)
  { name: 'chalet-almagra', kind: 'res', fam: 'chalet', chalet: true, wide: true, wall: '#bb4a3c', zoc: 'paint', zocH: 0.5, zocColor: '#7f7c78', trim: '#f4f1e8', trimT: 'band',
    blind: '#ece9de', frame: '#f1efe8', door: '#5b3a22', garage: '#5b3a22', door2: 'wood', gar: 'sectional', reja: 'forja', rejaUp: true, imposta: true, tejadillo: true,
    ground: ['win', 'porch', 'win', 'blank'], upper: ['win', 'blank', 'win', 'win'],
    trimSet: ['#f4f1e8', '#efe7d2'], zocSet: ['#7f7c78', '#d8cdb8', '#bb4a3c'], carpSet: ['#5b3a22', '#f1efe8', '#3a3d40'], gateSet: ['#5b3a22', '#3a3d40'] },
  // 11 — salmón / melocotón con blanco (C. Castilleja de Guzmán)
  { name: 'chalet-salmon', kind: 'res', fam: 'chalet', chalet: true, wide: true, wall: '#ecbc9a', zoc: 'paint', zocH: 0.5, zocColor: '#b07a5c', trim: '#f6f2ea', trimT: 'band',
    blind: '#f1efe8', frame: '#f1efe8', door: '#6b4a30', garage: '#f1efe8', door2: 'panel', gar: 'sectional', reja: 'forja', imposta: true,
    ground: ['win', 'porch', 'blank', 'win'], upper: ['win', 'balcony', 'win', 'blank'],
    trimSet: ['#f6f2ea'], zocSet: ['#b07a5c', '#ecbc9a', '#8a8d8c'], carpSet: ['#6b4a30', '#f1efe8'], gateSet: ['#f1efe8', '#6b4a30'] },
  // 12 — albero con blanco (C. Olivares, C. Primavera)
  { name: 'chalet-albero', kind: 'res', fam: 'chalet', chalet: true, wide: true, wall: '#e4b956', zoc: 'paint', zocH: 0.5, zocColor: '#8f8a80', trim: '#f6f4ee', trimT: 'band',
    blind: '#efece4', frame: '#f2f0ea', door: '#f2f0ea', garage: '#f0eee8', door2: 'panel', gar: 'sectional', reja: 'forja', rejaUp: true, imposta: true, tejadillo: true,
    ground: ['win', 'blank', 'porch', 'win'], upper: ['blank', 'win', 'win', 'win'],
    trimSet: ['#f6f4ee', ALMAGRA], zocSet: ['#8f8a80', '#e4b956', '#c27b55'], carpSet: ['#f2f0ea', '#6b4a30'], gateSet: ['#f0eee8', '#3a3d40'] },
  // 13 — blanco con recercados de color y teja (C. Aznalcázar, Las Escobanas, Pensamientos)
  { name: 'chalet-blanco', kind: 'res', fam: 'chalet', chalet: true, wide: true, wall: '#f7f5ef', zoc: 'paint', zocH: 0.6, zocColor: '#a49c8a', trim: '#f7f5ef', trimT: 'relief',
    blind: '#7a5536', frame: '#7a5536', door: '#5b3a22', garage: '#7a5536', door2: 'wood', gar: 'leaves', reja: 'forja', imposta: true,
    ground: ['win', 'porch', 'win', 'blank'], upper: ['blank', 'win', 'blank', 'win'],
    trimSet: ['#f7f5ef', '#9fc7b4', '#dcaa4a', '#c27b55', '#b9bab6', '#f7f5ef'], zocSet: ['#a49c8a', '#c27b55', '#7f7c78', '#9fc7b4'],
    carpSet: ['#7a5536', '#5b3a22', '#f1efe8', '#2f5a3e'], gateSet: ['#7a5536', '#2f5a3e', '#3a3d40'] },
  // 14 — ladrillo visto con recercados de cal (C. Virgen del Rocío, C. Primavera)
  { name: 'chalet-ladrillo', kind: 'res', fam: 'chalet', chalet: true, wide: true, brick: true, wall: LADRILLO, zoc: 'none', zocH: 0, zocColor: '#8a6a55', trim: '#efe9dc', trimT: 'band',
    blind: '#e9e7df', frame: '#e9e7df', door: '#6b3a22', garage: '#6b4a30', door2: 'wood', gar: 'sectional', reja: 'forja', rejaUp: true,
    ground: ['win', 'porch', 'win', 'blank'], upper: ['win', 'blank', 'win', 'win'],
    trimSet: ['#efe9dc'], carpSet: ['#6b3a22', '#5a3a22'], gateSet: ['#6b4a30', '#3a3d40'] },
  // 15 — vivienda nueva: cubo blanco, carpintería antracita, ventanales y chapado de lamas (C. Zafairón, C. Canela)
  { name: 'moderna', kind: 'res', fam: 'moderno', modern: true, wide: true, wall: '#f5f5f2', zoc: 'paint', zocH: 0.3, zocColor: '#8c8f92', trim: '#f5f5f2', trimT: 'none',
    blind: null, frame: ANTRACITA, door: ANTRACITA, garage: ANTRACITA, door2: 'modern', gar: 'slat', reja: null, glassRail: true,
    ground: ['wLdoor', 'blank', 'wLclad', 'wLwL'], upper: ['glasswL', 'blank', 'wLwL', 'wLclad'],
    zocSet: ['#8c8f92', '#5f6266', '#c9c6bd'], carpSet: [ANTRACITA, '#4a4d50'], gateSet: [ANTRACITA, '#4a4d50'] },

  // ---- BLOQUES, COMERCIO, NAVES, PÚBLICOS ----
  // 16 — bloque crema con bajos comerciales entre machones de ladrillo (C. Mairena, Av. Almensilla)
  { name: 'bloque-crema', kind: 'res', fam: 'bloque', block: true, modern: true, wall: '#efe6d0', zoc: 'stone', zocH: 0.4, zocColor: '#8c8b86', trim: '#efe6d0', trimT: 'relief',
    blind: '#e8e5dc', frame: '#d9d7d0', door: '#55585b', garage: '#8c8f8f', door2: 'panel', gar: 'sectional', reja: null, pierBrick: true, sign: '#2b5d8a', awning: '#2b5d8a',
    ground: ['shop', 'portal', 'shutter', 'shop'], upper: ['balcony', 'win', 'win', 'balcony'],
    carpSet: ['#55585b', '#6b4a30'], gateSet: ['#8c8f8f'] },
  // 17 — bloque de ladrillo visto con recercados blancos y bajos comerciales
  { name: 'bloque-ladrillo', kind: 'res', fam: 'bloque', block: true, modern: true, brick: true, wall: '#a95e40', zoc: 'stone', zocH: 0.6, zocColor: '#7c7a74', trim: '#efe9dc', trimT: 'band',
    blind: '#eceae2', frame: '#e9e7df', door: '#4a3a2c', garage: '#8c8f8f', door2: 'panel', gar: 'sectional', reja: null, sign: '#8a2a24', awning: '#9a3a2a',
    ground: ['shutter', 'portal', 'shop', 'win'], upper: ['win', 'balcony', 'win', 'win'],
    trimSet: ['#efe9dc'], carpSet: ['#4a3a2c'], gateSet: ['#8c8f8f'] },
  // 18 — comercio de una o dos plantas con rótulo
  { name: 'comercio', kind: 'retail', fam: 'casco', wall: '#f5f3ec', zoc: 'granite', zocH: 0.5, zocColor: '#9a928b', trim: CAL, trimT: 'relief',
    blind: '#a7a9a6', frame: '#e8e6e0', door: '#5a3a22', garage: '#8c8f8f', door2: 'panel', gar: 'sectional', reja: null, sign: '#1f6a4a', awning: '#2e7d57',
    ground: ['shop', 'shutter', 'door', 'shop'], upper: ['balcony', 'win', 'win', 'balcony'],
    carpSet: ['#5a3a22', '#4a4d50'], gateSet: ['#8c8f8f'] },
  // 19 — nave: blanca con portón verde
  { name: 'nave-blanca', kind: 'ind', wall: '#e9e6dc', zoc: 'paint', zocH: 1.0, zocColor: '#8f9290', gate: '#2f6048', sheet: '#c9ccc7' },
  // 20 — nave moderna de panel sándwich gris claro con portón seccional
  { name: 'nave-panel', kind: 'ind', wall: '#e3e5e6', zoc: 'paint', zocH: 1.0, zocColor: '#6d7378', gate: '#7f8790', sheet: '#dfe3e6' },
  // 21 — edificio público: blanco con recercados albero, zócalo de piedra
  { name: 'publico', kind: 'pub', fam: 'casco', wall: '#f7f5ef', zoc: 'granite', zocH: 1.0, zocColor: '#a9a59a', trim: '#d8a640', trimT: 'band', blind: null, frame: '#4a3220', door: '#4a2f1c',
    door2: 'wood', gar: 'leaves', reja: 'forja',
    ground: ['win', 'win', 'bigdoor', 'win'], upper: ['balcony', 'win', 'balcony', 'win'],
    trimSet: ['#d8a640'], carpSet: ['#4a2f1c'], gateSet: ['#4a2f1c'] },
  // 22 — supermercado / local grande de una pieza: escaparate corrido de aluminio, sin rótulos pintados (el rótulo
  // y la marquesina los pone el relieve según la ficha); planta alta, si la hay, con ventanas apaisadas oscuras
  { name: 'super', kind: 'retail', fam: 'super', modern: true, noSign: true, wall: '#f1efe8', zoc: 'paint', zocH: 0.4, zocColor: '#8c8f92', trim: '#f1efe8', trimT: 'none',
    blind: null, frame: ANTRACITA, door: ANTRACITA, garage: '#8c8f8f', door2: 'modern', gar: 'sectional', reja: null,
    ground: ['shop', 'shop', 'shop', 'shop'], upper: ['wLwL', 'wLwL', 'wLwL', 'wLwL'],
    carpSet: [ANTRACITA], gateSet: ['#8c8f8f'] },
  // 23 — colegio / guardería / instituto: pabellón enfoscado de ventanales de aluminio con reja plana, puerta de
  // dos hojas, sin balcones ni forja (CEIP La Regüela, Vicente Aleixandre, Ágora)
  { name: 'colegio', kind: 'pub', fam: 'moderno', modern: true, wall: '#f1efe8', zoc: 'paint', zocH: 1.0, zocColor: '#d9a55c', trim: '#f1efe8', trimT: 'none',
    blind: null, frame: '#e4e3de', door: '#3f5f9a', garage: '#3f5f9a', door2: 'panel', gar: 'sectional', reja: 'plana',
    ground: ['winL', 'winL', 'door', 'winL'], upper: ['winL', 'winL', 'winL', 'winL'],
    carpSet: ['#3f5f9a'], gateSet: ['#3f5f9a'] },
  // 24 — edificio a medio construir (ficha obra: true): estructura de hormigón vista, forjados y pilares, sin
  // cerramientos salvo algún paño de bloque en el bajo (rotonda Av. de Coria / Av. del Aljarafe)
  { name: 'obra', kind: 'obra', wall: '#b9b6ae', zoc: 'none', zocH: 0, zocColor: '#b9b6ae', trim: '#b9b6ae', trimT: 'none', blind: null, frame: '#b9b6ae',
    door: '#55585b', garage: '#8c8f8f', door2: 'panel', gar: 'sectional', reja: null,
    ground: ['blank', 'blank', 'blank', 'blank'], upper: ['blank', 'blank', 'blank', 'blank'] },
];
const SI = Object.fromEntries(STYLES.map((S, i) => [S.name, i]));
// portones con montante acristalado (determinista por estilo y módulo: el relieve 3D lo respeta)
function finishStyle(S, i) {
  const R = rng(0x51f15e + i * 977);
  S.fan = [0, 1, 2, 3].map(() => S.door2 === 'wood' && S.fam === 'casco' && R() < 0.6);
  S.index = i;
  S.patTrim = ['cenefa', 'granite', 'stone'].includes(S.trimT);         // recercado con dibujo: el relieve no lo tapa
  S.zocAvg = S.zoc === 'none' ? S.wall : S.zocColor;
  if (!S.zocSet) S.zocSet = [S.zocColor];
  if (!S.trimSet) S.trimSet = [S.trim || S.wall];
  if (!S.carpSet) S.carpSet = [S.door || '#5a3a22'];
  if (!S.gateSet) S.gateSet = [S.garage || '#5a3a22'];
}
STYLES.forEach(finishStyle);

// ---------------------------------------------------------------- censo casa a casa (public/data/survey/*.json)
// Fichas tomadas con Street View: { version, buildings: { id: { wall, wall2, wallMat, plinth, plinthMat, trim,
// floors, door, doorColor, garage, garageColor, windows, shutters, shutterColor, grilles, balcony, roofEdge,
// shop, shopKind, fence: {type, color, h, gate, gateColor}, side, faces: [{street, …}], conf, note, missing } } }.
// Locales: shop (nombre), shopKind, front (tipo de bajo, ver shopFront), sign (texto real del rótulo si no es el
// nombre; '' sin rótulo), signSub (segunda línea), signBg / signColor (fondo y letras), signW (ancho en m),
// awning (color del toldo: hex, «rayas #hex» o palabra; false sin toldo), awningW (ancho del toldo en m), canopy (marquesina corrida: true o hex).
// Lo que trae la ficha manda; lo que falta sale de la regla por promoción. Se piden al importar el módulo
// (mucho antes de levantar ningún edificio) y, si aún no han llegado cuando hacen falta, se leen en síncrono.
const DATA_DIR = (typeof location !== 'undefined' && new URLSearchParams(location.search).get('d')) || 'data';
const SURVEY_ZONES = ['resto', 'lomas', 'perfiles_lomas', 'casco'];  // las de detrás pisan a las de delante si repiten edificio
const SURVEY = new Map();
const SURVEY_P = new Map();
const PROFILES = new Map();                        // perfiles por calle (distribuciones vistas): rellenan las casas sin ficha
const ZONE_P = [];                                 // perfiles de zona ('*', con bbox [x0, z0, x1, z1])
const ZPROF = new Map();                           // perfiles por zona del censo «resto» (clave zona o «zona/vía normalizada»)
const BZONE = new Map();                           // edificio -> zona (resto.json: buildingZone)
const ZMETA = new Map();                           // zona -> { name, kind, bbox, note }
let surveyState = 0;                               // 0 sin pedir, 1 pidiendo, 2 listo
function ingestSurvey(json) {
  const PP = json && json.parcels;
  if (PP && typeof PP === 'object') for (const [id, f] of Object.entries(PP)) { if (f && typeof f === 'object') SURVEY_P.set(id, { ...(SURVEY_P.get(id) || {}), ...f }); }
  const PR = json && json.profiles;
  const zoned = !!(json && (json.zones || json.buildingZone));      // formato por zonas (resto.json)
  if (zoned) {
    for (const [k, z] of Object.entries(json.zones || {})) if (z && typeof z === 'object') ZMETA.set(k, z);
    for (const [id, z] of Object.entries(json.buildingZone || {})) if (typeof z === 'string') BZONE.set(id, z);
  }
  if (PR && typeof PR === 'object') for (const [k, pr] of Object.entries(PR)) {
    if (!pr || typeof pr !== 'object') continue;
    if (zoned) { const i = k.indexOf('/'); pr._zoned = true; pr._ind = ZMETA.get(i < 0 ? k : k.slice(0, i))?.kind === 'industrial'; ZPROF.set(i < 0 ? k : k.slice(0, i) + '/' + normStreet(k.slice(i + 1)), pr); continue; }
    if (k === '*' || /^\*/.test(k)) { if (Array.isArray(pr.bbox) && pr.bbox.length === 4) ZONE_P.push(pr); } else PROFILES.set(normStreet(k), pr);
  }
  const B = json && json.buildings; if (!B || typeof B !== 'object') return;
  for (const [id, f] of Object.entries(B)) { if (!f || typeof f !== 'object') continue; const o = SURVEY.get(id); SURVEY.set(id, o ? { ...o, ...f } : f); }
}
const surveyUrl = z => `${DATA_DIR}/survey/${z}.json`;
const isJson = r => r.ok && /json/.test(r.headers.get('content-type') || 'json');
const surveyReady = typeof fetch === 'undefined' ? Promise.resolve() : (surveyState = 1, Promise.all(SURVEY_ZONES.map(z =>
  fetch(surveyUrl(z)).then(r => (isJson(r) ? r.json() : null)).catch(() => null)))
  .then(L => { if (surveyState !== 2) { L.forEach(ingestSurvey); surveyState = 2; } }));
function ensureSurvey() {
  if (surveyState === 2 || typeof XMLHttpRequest === 'undefined') return;
  for (const z of SURVEY_ZONES) {
    try {
      const x = new XMLHttpRequest(); x.open('GET', surveyUrl(z), false); x.send();
      if (x.status === 200 && /^\s*\{/.test(x.responseText)) ingestSurvey(JSON.parse(x.responseText));
    } catch (e) { /* zona sin censo */ }
  }
  surveyState = 2;
}
/** Promesa que se cumple cuando las fichas del censo están cargadas (o no hay). */
export { surveyReady };
/** Ficha del censo de un edificio (o null). Con `street`, mezclada con la de esa fachada si la ficha trae `faces`. */
export function surveyOf(b, street) {
  ensureSurvey();
  const F = b && SURVEY.get(b.id); if (!F) return null;
  if (!street || !Array.isArray(F.faces)) return F;
  const k = normStreet(street), fc = F.faces.find(o => o && normStreet(o.street) === k);
  return fc ? { ...F, ...fc } : F;
}
// ---- perfiles: los edificios sin ficha se sortean (de forma determinista) del perfil de su calle o de su zona
let synthDone = false, synthN = 0;
const pickD = (L, u) => {                          // L: [[valor, peso], ...]
  if (!Array.isArray(L) || !L.length) return undefined;
  let t = 0; for (const e of L) t += Array.isArray(e) ? +e[1] || 0 : 0;
  if (!(t > 0)) return undefined;
  let a = u * t; for (const e of L) { if (!Array.isArray(e)) continue; a -= +e[1] || 0; if (a < 0) return e[0]; }
  return L[L.length - 1][0];
};
const scal = v => (typeof v === 'number' || (typeof v === 'string' && v) ? v : undefined);   // campo fijo (no distribución)
const lum = v => { const n = parseInt(hex(v).slice(1), 16); return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; };   // luminancia sRGB 0..1
const MODEL_F = new Set(['wall', 'wall2', 'trim', 'roofEdge', 'balcony', 'shutters', 'shutterColor', 'windows', 'roof', 'floors', 'grilles']);
const PFIELDS = ['wall', 'wall2', 'wallMat', 'plinth', 'plinthMat', 'plinthH', 'trim', 'floors', 'door', 'doorColor', 'garageColor', 'windows', 'shutters', 'shutterColor', 'grilles', 'balcony', 'roofEdge', 'roof', 'garden'];
function synthFrom(pr, key, blockP = 0) {
  const F = { synth: true, conf: 0 };
  // perfiles por zona (resto.json): distribuciones sueltas, ordenadas de más a menos frecuente. Los campos que
  // definen el «modelo» de casa se sortean con el mismo número (lo frecuente va con lo frecuente: p. ej. almagra
  // con azotea y antepechos de obra, crema con teja y contraventanas) para no mezclar modelos al azar
  const MODEL = pr._zoned ? h01(key, 'pmodel') : -1;
  for (const f of PFIELDS) {
    if (!(f in pr)) continue;
    const u = MODEL >= 0 && MODEL_F.has(f) ? Math.min(0.999, MODEL * 0.85 + h01(key, 'p' + f) * 0.15) : h01(key, 'p' + f);
    const v = scal(pr[f]) ?? pickD(pr[f], u); if (v !== undefined) F[f] = v;
  }
  // distribuciones independientes: que el sorteo no junte cosas que no van juntas. En los perfiles el material
  // solo se anota en las casas de ladrillo (las pintadas casi nunca lo llevan), así que «ladrillo» sale casi
  // siempre: es ladrillo visto solo si el color sorteado es de ladrillo; si no, fábrica enfoscada y pintada
  if (/^ladrillo/.test(F.wallMat || '') && hexOk(F.wall) && !brickColor(F.wall, F.wallMat)) F.wallMat = 'pintura';
  if (hexOk(F.wall2) && hexOk(F.wall) && hex(F.wall2) === hex(F.wall)) F.wall2 = null;
  // en los perfiles de zona de viviendas, «wall2» es el color de acento (recercados, impostas, cornisa), no el de
  // la planta alta: las promociones son blancas o crema con los adornos de color
  if (pr._zoned && !pr._ind && hexOk(F.wall2)) { if (!hexOk(F.trim)) F.trim = F.wall2; F.wall2 = null; }
  if (typeof pr.garage === 'number') F.garage = h01(key, 'pgar') < pr.garage;
  if (typeof pr.carport === 'number') F.carport = h01(key, 'pcarport') < pr.carport;  // porche de aparcamiento / pérgola
  if (typeof pr.carportKind === 'string') F.carportKind = pr.carportKind;
  if (typeof pr.porch === 'number') F.porch = h01(key, 'pporch') < pr.porch;          // porche: sorteado por casa
  else if (typeof pr.porch === 'boolean') F.porch = pr.porch;
  const ps = pickD(pr.plinthSet, h01(key, 'pplinth'));          // zócalo: color, material y altura vistos juntos
  if (Array.isArray(ps)) { F.plinth = ps[0]; if (ps[1] !== undefined) F.plinthMat = ps[1]; if (ps[2] != null) F.plinthH = ps[2]; }
  const fs = pickD(pr.fenceSet, h01(key, 'pfence'));
  const fp = pr.fence;
  if (fs && typeof fs === 'object' && fs.type) {
    // valla tipo de la zona (tipo, material, paños, colores vistos juntos); sus campos pueden ser a su vez
    // distribuciones ([[valor, peso]…]) y `hedge` una probabilidad
    F.fence = {};
    for (const [k, v] of Object.entries(fs)) {
      if (k === 'hedge' && typeof v === 'number') F.fence.hedge = h01(key, 'pfshedge') < v;
      else if (k === 'wire' && typeof v === 'number') F.fence.wire = h01(key, 'pfswire') < v;
      else if (Array.isArray(v) && Array.isArray(v[0])) { const x = pickD(v, h01(key, 'pfs' + k)); if (x !== undefined && x !== null) F.fence[k] = x; }
      else F.fence[k] = v;
    }
  }
  else if (fp && typeof fp === 'object') {
    const fe = {};
    for (const f of ['type', 'color', 'baseColor', 'h', 'gate', 'gateColor', 'panel', 'gatePanel', 'mat', 'matColor', 'pil', 'pilColor', 'baseH', 'hedgeH', 'cope']) { const v = scal(fp[f]) ?? pickD(fp[f], h01(key, 'pf' + f)); if (v !== undefined) fe[f] = v; }
    if (typeof fp.hedge === 'number') fe.hedge = h01(key, 'pfhedge') < fp.hedge;
    if (typeof fp.wire === 'number') fe.wire = h01(key, 'pfwire') < fp.wire;
    // tapias y muretes: solo los colores claros de la lista (los oscuros son de cancelas, chapas y mallas);
    // mallas: los oscuros / verdes
    const cols = Array.isArray(fp.color) ? fp.color.filter(e => Array.isArray(e) && hexOk(e[0])) : [];
    const pickCol = ok => { const L = cols.filter(e => ok(lum(e[0]))); return L.length ? pickD(L, h01(key, 'pfcolor2')) : undefined; };
    if (/^(tapia|murete)/.test(fe.type || '') && hexOk(fe.color) && lum(fe.color) < 0.4) fe.color = pickCol(l => l >= 0.4) || '#ece8de';
    if (fe.type === 'malla' && hexOk(fe.color) && lum(fe.color) > 0.75) fe.color = pickCol(l => l < 0.75) || '#2f5a34';
    if (fe.type === 'reja_sobre_murete' && hexOk(fe.baseColor) && hexOk(fe.color) && hex(fe.baseColor) === hex(fe.color) && lum(fe.color) > 0.6) fe.color = pickCol(l => l < 0.6) || BLACK_IRON;
    if (fe.type === 'seto') delete fe.gateColor;
    // muro de bloque de hormigón visto: probabilidad del perfil (fp.block), la de las fichas de la calle o,
    // si la nota del perfil / zona lo menciona, la mitad
    const bp = typeof fp.block === 'number' ? fp.block : Math.max(blockP, /bloque/i.test((fp.note || '') + ' ' + (pr.note || '')) ? 0.5 : 0);
    if (/^(tapia|reja_sobre_murete|murete|malla)/.test(fe.type || '') && h01(key, 'pfblk') < bp) fe.block = true;
    if (fe.type) F.fence = fe;
  }
  if (F.plinth === null) F.plinthMat = null;
  return F;
}
/**
 * Rellena con los perfiles del censo los edificios residenciales sin ficha: la calle es la vía con nombre más
 * cercana a su planta (< 35 m); sin perfil de calle, el de la zona que lo contiene. Con `uniform`, toda la
 * manzana de esa calle sale igual. Idempotente; la llaman tapias.js y prepareFacades (lo que llegue antes).
 */
// fichas por POSICIÓN (clave «@x,z» en `buildings`): para huellas que cambian de id (manzanas partidas en
// edificios); la ficha va al edificio cuya huella contiene el punto, solo si ese edificio no tiene ficha propia
function resolvePosFichas(town) {
  const pip = (x, z, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  for (const k of [...SURVEY.keys()]) {
    if (k[0] !== '@') continue;
    const F = SURVEY.get(k), [x, z] = k.slice(1).split(',').map(Number); SURVEY.delete(k);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    for (const b of town.buildings) {
      if (!b.parts?.some(p => p.f > 0 && p.p?.length >= 3 && Math.abs(p.p[0][0] - x) < 300 && Math.abs(p.p[0][1] - z) < 300 && pip(x, z, p.p))) continue;
      if (!SURVEY.has(b.id)) SURVEY.set(b.id, { ...F, at: k });
      break;
    }
  }
}
export function prepareSurvey(town) {
  if (synthDone || !town?.buildings) return; synthDone = true;
  ensureSurvey();
  resolvePosFichas(town);
  if (!PROFILES.size && !ZONE_P.length && !ZPROF.size) return;
  const G = 40, grid = new Map();
  for (const r of town.roads || []) {
    if (!r.n || !r.p || /footway|path|cycleway|steps|track/.test(r.k || '')) continue;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], c = r.p[i + 1];
      for (let x = Math.floor(Math.min(a[0], c[0]) / G); x <= Math.floor(Math.max(a[0], c[0]) / G); x++) for (let z = Math.floor(Math.min(a[1], c[1]) / G); z <= Math.floor(Math.max(a[1], c[1]) / G); z++) {
        const k = x * 100003 + z; let L = grid.get(k); if (!L) grid.set(k, L = []); L.push([a, c, r.n]);
      }
    }
  }
  const sd = (px, pz, a, c) => { const dx = c[0] - a[0], dz = c[1] - a[1], l2 = dx * dx + dz * dz || 1e-9; let f = ((px - a[0]) * dx + (pz - a[1]) * dz) / l2; f = f < 0 ? 0 : f > 1 ? 1 : f; return Math.hypot(px - a[0] - dx * f, pz - a[1] - dz * f); };
  const nearRoad = (cx, cz, ok) => {
    let best = null, bd = 35;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, c, n] of grid.get((Math.floor(cx / G) + i) * 100003 + Math.floor(cz / G) + j) || []) {
      const d = sd(cx, cz, a, c); if (d < bd && ok(n)) { bd = d; best = n; }
    }
    return best;
  };
  // fracción de vallas de bloque visto entre las fichas de parcela de cada calle (para las parcelas sin ficha)
  const blk = new Map();
  for (const q of town.parcels || []) {
    const f = SURVEY_P.get(q.id); if (!f?.fence?.type || !q.p?.length) continue;
    let cx = 0, cz = 0; for (const v of q.p) { cx += v[0]; cz += v[1]; } cx /= q.p.length; cz /= q.p.length;
    const n = nearRoad(cx, cz, () => true); if (!n) continue;
    const k = normStreet(n), o = blk.get(k) || [0, 0]; o[0] += /bloque/i.test(f.note || '') ? 1 : 0; o[1]++; blk.set(k, o);
  }
  const blockOf = n => { const o = n && blk.get(normStreet(n)); return o && o[1] >= 2 ? o[0] / o[1] : 0; };
  const inZoneP = (cx, cz, m) => ZONE_P.some(z => cx >= z.bbox[0] - m && cx <= z.bbox[2] + m && cz >= z.bbox[1] - m && cz <= z.bbox[3] + m);
  for (const b of town.buildings) {
    if (SURVEY.has(b.id)) continue;
    const zone = BZONE.get(b.id), zk = zone && ZMETA.get(zone)?.kind;
    // los perfiles describen viviendas; en los polígonos industriales, también las naves
    if (b.use !== 'residential' && !(zk === 'industrial' && /industrial|agriculture|retail|office/.test(b.use || ''))) continue;
    const P = b.parts?.[0]?.p; if (!P || P.length < 3) continue;
    let cx = 0, cz = 0; for (const q of P) { cx += q[0]; cz += q[1]; } cx /= P.length; cz /= P.length;
    if (!zone && !(ZONE_P.length && inZoneP(cx, cz, 30)) && ZONE_P.length) continue;   // solo dentro de las zonas censadas
    // vía más cercana (< 35 m) con perfil «zona/vía» y, aparte, con perfil de calle
    let bestZ = null, bdZ = 35, best = null, bd = 35;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, c, n] of grid.get((Math.floor(cx / G) + i) * 100003 + Math.floor(cz / G) + j) || []) {
      const d = sd(cx, cz, a, c); if (d >= 35) continue;
      const nn = normStreet(n);
      if (zone && d < bdZ && ZPROF.has(zone + '/' + nn)) { bdZ = d; bestZ = nn; }
      if (d < bd && PROFILES.has(nn)) { bd = d; best = n; }
    }
    let pr = null, key = b.id, ukey = '';
    if (bestZ) { pr = ZPROF.get(zone + '/' + bestZ); ukey = zone + '/' + bestZ; }
    // el perfil de calle solo vale dentro de la zona censada (hay calles homónimas) y, si la casa es de una zona del
    // resto con perfil propio, solo si está bien medido (n ≥ 4: p. ej. C. Loma Verdejana tiene 2 fichas del casco)
    else if (best && (!ZONE_P.length || inZoneP(cx, cz, 30)) && !(zone && ZPROF.has(zone) && (+PROFILES.get(normStreet(best))?.n || 0) < 4)) {
      pr = PROFILES.get(normStreet(best)); ukey = best; }
    else if (zone && ZPROF.has(zone)) { pr = ZPROF.get(zone); ukey = zone; }
    else { pr = ZONE_P.find(z => cx >= z.bbox[0] && cx <= z.bbox[2] && cz >= z.bbox[1] && cz <= z.bbox[3]); ukey = '*'; }
    if (!pr) continue;
    if (pr.uniform) key = 'u:' + ukey + ':' + b.id.slice(0, 5);
    const F = synthFrom(pr, key, blockOf(best || nearRoad(cx, cz, () => true)) || (zone && /bloque/i.test(ZMETA.get(zone)?.note || '') ? 0.35 : 0));
    if (zone) F.zone = zone;
    SURVEY.set(b.id, F); synthN++;
  }
}

/** Ficha de una parcela catastral (apartado `parcels` del censo) o null. */
export function surveyParcel(id) { ensureSurvey(); return SURVEY_P.get(id) || null; }
/** Zona del censo «resto» de un edificio (o null) y su nota (vegetación, vallas…). */
export function surveyZone(id) { ensureSurvey(); const z = BZONE.get(id); return z ? { zone: z, note: String(ZMETA.get(z)?.note || ''), kind: ZMETA.get(z)?.kind } : null; }
/** Número de fichas cargadas. */
export function surveyCount() { ensureSurvey(); return SURVEY.size; }
const normStreet = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^(calle|c\.|c\/|avenida|av\.|avda\.?|plaza|pl\.|callejon)\s+/, '').replace(/\s+/g, ' ').trim();
const HEX = /^#?[0-9a-f]{6}$/i;
const hexOk = v => typeof v === 'string' && HEX.test(v.trim());
const hex = v => (v.trim()[0] === '#' ? v.trim() : '#' + v.trim()).toLowerCase();
// (HSL en sRGB, el espacio en el que se apuntaron los colores: en lineal los rosas y melocotones pintados salían «de ladrillo»)
const brickish = v => { const c = new THREE.Color(hex(v)), h = {}; c.getHSL(h, THREE.SRGBColorSpace); return h.h < 0.12 && h.s > 0.3 && h.l > 0.25 && h.l < 0.6; };
// color de ladrillo visto: rojo / naranja / rosado (Las Lomas) o, para «ladrillo_amarillo», el amarillo-beige de la
// cara vista (no el crema ni el albero claro de las casas pintadas)
const brickColor = (v, mat) => {
  if (!hexOk(v)) return false;
  const c = new THREE.Color(hex(v)), h = {}; c.getHSL(h, THREE.SRGBColorSpace);
  if (brickish(v) || (h.h < 0.075 && h.s > 0.35 && h.l < 0.75)) return true;
  // (el albero y el melocotón pintados son más saturados o más claros: #e0b860, #e8b890)
  return mat === 'ladrillo_amarillo' && h.h >= 0.075 && h.h < 0.14 && h.s > 0.28 && h.s < 0.62 && h.l > 0.5 && h.l < 0.715;
};
// ¿ladrillo visto? solo si la ficha lo dice con conf ≥ 2 (y no habla de ladrillo pintado / enfoscado) o el color es de ladrillo
function isBrick(F) {
  if (!/^ladrillo/.test(F.wallMat || '')) return false;
  if (/pintad|enfoscad|encalad|vidriad/i.test(F.note || '')) return false;
  return (!F.synth && (+F.conf || 1) >= 2) || brickColor(F.wall, F.wallMat);
}

// ¿qué pide la ficha de la textura? (tipos de zócalo y recercado del pintor)
const ZOC_OF = { azulejo: 'tile', granito: 'granite', piedra: 'stone', plaqueta: 'stone', ladrillo: 'brick', pintado: 'paint' };
const hasK = (L, re) => L.some(k => re.test(k || ''));
const hasGarage = S => hasK(S.ground || [], /^(garage|gardoor|doorgar)$/);
const hasBalcony = S => hasK(S.upper || [], /^(balcony|balwin|winbal|glasswL)$/);
function surveyScore(S, F, rule, fl) {
  let s = S.index === rule.index ? 1.2 : S.fam === rule.fam ? 1 : 0;
  const zw = F.plinth === null || F.plinthMat === null ? 'none' : ZOC_OF[F.plinthMat];
  if (zw) s += zw === S.zoc ? 3 : (zw === 'none' && S.zoc === 'paint') || (zw === 'paint' && S.zoc === 'none') ? 1.5 : 0;
  if (F.trim === null) s += S.trimT === 'relief' || S.trimT === 'none' ? 2 : S.trimT === 'band' ? 1 : 0;
  else if (hexOk(F.trim)) s += S.trimT === 'band' ? 2 : S.patTrim ? 1.2 : 0;
  // «ladrillo» con un color de muro pintado (amarillo, rosa, blanco…) es fábrica de ladrillo enfoscada y pintada
  const brick = isBrick(F), brickUp = /^ladrillo/.test(F.wall2Mat || '') || (hexOk(F.wall2) && /ladrillo/i.test(F.note || ''));
  if (F.wallMat) s += brick === !!S.brick ? 1 : -5;
  else if (hexOk(F.wall) && S.brick && !brickish(F.wall)) s -= 4;          // muro liso de color: nada de ladrillo visto
  if (S.upBrick) s += brickUp || (brick && fl >= 2) ? 2 : -3;
  if (typeof F.garage === 'boolean') s += F.garage === hasGarage(S) ? 2 : 0;
  if (F.balcony) s += (F.balcony !== 'ninguno') === hasBalcony(S) ? 1 : 0;
  if (F.windows === 'aluminio_oscuro') s += S.fam === 'moderno' ? 1.5 : 0;
  else if (F.windows) s += S.fam === 'moderno' ? -1.5 : 0;
  if (F.shutters === 'persiana') s += S.blind ? 0.5 : -1;
  if (F.door === 'madera') s += S.door2 === 'wood' || S.door2 === 'stud' ? 0.6 : 0;
  else if (F.door) s += S.door2 === 'panel' || S.door2 === 'modern' ? 0.6 : 0;
  if (F.roofEdge === 'alero_teja') s += S.tejadillo || S.chalet ? 0.3 : 0;
  // machones de ladrillo del bloque comercial: solo si la ficha habla de ladrillo
  if (S.pierBrick && hexOk(F.wall) && !brickish(F.wall) && !/ladrillo/i.test(F.note || '')) s -= 2.5;
  if ((F.shop || F.shopKind) && S.kind === 'retail' && fl <= 2) s += 1;          // local de una o dos plantas
  return s;
}
// variantes de un estilo con o sin cochera / balcones (solo las que pide el censo; cada una es una textura más)
const derived = new Map();
const MAX_DERIVED = 26;
function deriveStyle(S, garage, balc, glass = 0) {
  const key = S.index + '|' + garage + '|' + balc + (glass > 0 ? '|esc' : glass < 0 ? '|cierre' : '');
  if (derived.has(key)) return derived.get(key);
  if (derived.size >= MAX_DERIVED) return S.index;
  const D = { ...S, name: S.name + (garage === 1 ? '+coch' : garage === 0 ? '-coch' : '') + (balc === 1 ? '+balc' : balc === 0 ? '-balc' : '') + (glass > 0 ? '+esc' : glass < 0 ? '+cierre' : ''), ground: S.ground.slice(), upper: S.upper.slice() };
  delete D.fan; delete D.zocSet; delete D.trimSet; delete D.carpSet; delete D.gateSet;
  Object.assign(D, { zocSet: S.zocSet, trimSet: S.trimSet, carpSet: S.carpSet, gateSet: S.gateSet });
  const G = D.ground, U = D.upper;
  if (garage === 0) for (let i = 0; i < 4; i++) G[i] = { garage: 'win', gardoor: 'doorwin', doorgar: 'doorwin' }[G[i]] || G[i];
  if (garage === 1 && !hasGarage(D)) {
    const swap = { doorwin: 'doorgar', windoor: 'gardoor' };
    let i = G.findIndex(k => swap[k]); if (i >= 0) G[i] = swap[G[i]];
    else { i = [3, 0, 2, 1].find(j => G[j] === 'blank' || G[j] === 'win' || G[j] === 'wLwL'); if (i == null) i = 3; G[i] = 'garage'; }
  }
  if (glass > 0) for (let i = 0; i < 4; i++) if (G[i] === 'shutter') G[i] = 'shop';  // escaparates acristalados, sin cierres de persiana
  if (glass < 0) for (let i = 0; i < 4; i++) if (G[i] === 'shop') G[i] = 'shutter';  // locales cerrados con persiana metálica
  if (balc === 0) for (let i = 0; i < 4; i++) U[i] = { balcony: 'win', balwin: 'win2', winbal: 'win2', glasswL: 'wLwL' }[U[i]] || U[i];
  if (balc === 1 && !hasBalcony(D)) {
    const swap = { win2: 'balwin', wLwL: 'glasswL', win: 'balcony' };
    const i = [1, 2, 0, 3].find(j => swap[U[j]]); if (i != null) U[i] = swap[U[i]];
  }
  const idx = STYLES.length; STYLES.push(D); finishStyle(D, idx);
  derived.set(key, idx);
  return idx;
}
/**
 * Tipo de bajo de un local según su ficha (`front`, o deducido de la nota):
 *   'escaparate' local con escaparate acristalado (lo normal) · 'persiana' cerrado con persianas metálicas ·
 *   'puerta' local tradicional del casco: puerta y ventana enrejada, sin escaparate (bares de toda la vida) ·
 *   'super' supermercado / local grande de una pieza: escaparate corrido, marquesina y rótulo en banda ·
 *   'nave' nave con portón y rótulo en banda · 'oficina' oficina pública: ventanales de vidrio sin género expuesto.
 *   null si no es un local.
 */
export function shopFront(F) {
  if (!F || !(F.shop || F.shopKind)) return null;
  if (/^(escaparate|persiana|puerta|super|nave|oficina)$/.test(F.front || '')) return F.front;
  const n = F.note || '';
  if (/supermercado|cash\b/i.test(n + ' ' + (F.shop || ''))) return 'super';
  if (/persiana|cierre met/i.test(n) && !/escaparate/i.test(n)) return 'persiana';
  return 'escaparate';
}
function surveyStyle(b, ruleIdx) {
  const F = surveyOf(b); if (!F || F.missing) return ruleIdx;
  if (F.obra === true) return SI.obra;
  const rule = STYLES[ruleIdx];
  // centros de enseñanza (ficha que lo dice): pabellón de ventanales, no la fachada de edificio público del casco
  const EDU = /colegio|\bCEIP?\b|instituto|\bIES\b|guarder|escuela infantil/i;
  if (EDU.test(F.shop || '') || (rule.kind === 'pub' && EDU.test(F.note || ''))) return SI.colegio;
  if (rule.kind === 'pub' && !F.front) return ruleIdx;
  const front = shopFront(F);
  if (front === 'nave') return rule.kind === 'ind' ? ruleIdx : SI['nave-panel'];
  if (rule.kind === 'ind' && !F.front) return ruleIdx;      // nave del mapa: lo sigue siendo salvo que la ficha diga otro bajo
  if (front === 'super') return SI.super;
  if (front === 'oficina') return SI.colegio;               // oficina pública (Policía Local…): ventanales de vidrio, sin escaparate
  // plantas: las vistas en la calle (ficha con conf ≥ 2) mandan sobre las del mapa (un local de 2 plantas que el
  // mapa da de 3 no es un bloque de pisos)
  const fl = (+F.conf || 1) >= 2 && +F.floors > 0 ? +F.floors : maxFloors(b);
  let cands;
  if (front && front !== 'puerta') cands = fl >= 3 ? ['bloque-crema', 'bloque-ladrillo'] : ['comercio', 'bloque-crema', 'bloque-ladrillo'];
  else cands = STYLES.slice(0, SI['nave-blanca']).filter(S => S.kind === 'res' && (S.fam !== 'bloque' || fl >= 3)).map(S => S.name);
  let best = ruleIdx, bs = -1e9;
  for (const n of cands) { const S = STYLES[SI[n]]; const s = surveyScore(S, F, rule, fl); if (s > bs + 1e-6) { bs = s; best = S.index; } }
  const S = STYLES[best];
  const g = typeof F.garage === 'boolean' && F.garage !== hasGarage(S) && !S.block && front !== 'persiana' ? +F.garage : -1;
  const bl = F.balcony && (F.balcony !== 'ninguno') !== hasBalcony(S) && fl >= 2 ? +(F.balcony !== 'ninguno') : -1;
  // local con escaparate: sin el cierre metálico de la textura; local cerrado: persianas en lugar de escaparates
  const G = S.ground || [];
  const glass = front === 'escaparate' && G.includes('shutter') ? 1 : front === 'persiana' && G.includes('shop') ? -1 : 0;
  return g < 0 && bl < 0 && !glass ? best : deriveStyle(S, g, bl, glass);
}

// ---------------------------------------------------------------- huecos
/** Medidas de un hueco simple, en metros (y desde el suelo de la planta). */
export function holeDims(S, k, ground, w) {
  const pub = S.kind === 'pub';
  switch (k) {
    case 'win': {
      const W = w ?? S.winW ?? (pub ? 1.15 : S.wide ? 1.4 : 1.1);
      const zy = (S.zocH || 0) + 0.07;
      if (ground) return pub ? { w: W, h: 1.65, y: Math.max(1.12, zy) } : S.wide ? { w: W, h: 1.25, y: Math.max(1.0, zy) } : { w: W, h: 1.4, y: Math.max(1.05, zy) };
      return pub ? { w: W, h: 1.65, y: 0.85 } : S.wide ? { w: W, h: 1.3, y: 0.95 } : { w: W, h: 1.3, y: 0.95 };
    }
    case 'winL': return { w: w ?? 2.0, h: ground ? 1.55 : 1.5, y: ground ? 0.85 : 0.75 };
    case 'glass': return { w: w ?? 2.4, h: 2.25, y: 0.3 };
    case 'clad': return { w: w ?? 0.9, h: 2.75, y: 0.05 };
    case 'balcony': return { w: w ?? 1.12, h: 2.2, y: 0.44 };
    case 'door': case 'porch': return { w: w ?? 1.1, h: 2.3, y: 0.07 };
    case 'bigdoor': return { w: 1.7, h: 2.6, y: 0.07 };
    case 'garage': return { w: w ?? 2.55, h: 2.25, y: 0 };
    case 'shop': return { w: 3.0, h: 1.95, y: 0.4 };
    case 'shutter': return { w: 2.7, h: 2.35, y: 0 };
    case 'portal': return { w: 1.6, h: 2.5, y: 0.05 };
    default: return null;
  }
}
function holeExt(S, k, cx, d, ground) {
  switch (k) {
    case 'win': { const hw = d.w / 2 + 0.24; return { x0: cx - hw, x1: cx + hw, y0: d.y - 0.2, y1: d.y + d.h + (ground && S.tejadillo ? 0.5 : 0.17) }; }
    case 'winL': case 'glass': case 'clad': return { x0: cx - d.w / 2 - 0.1, x1: cx + d.w / 2 + 0.1, y0: Math.max(0, d.y - 0.12), y1: d.y + d.h + 0.1 };
    case 'balcony': { const bw = Math.max(d.w + 0.8, 1.3) / 2 + 0.04; return { x0: cx - bw, x1: cx + bw, y0: 0.3, y1: d.y + d.h + 0.17 }; }
    case 'shop': case 'shutter': return { x0: 0.2, x1: 3.4, y0: 0, y1: 2.98 };
    case 'portal': return { x0: cx - 1.07, x1: cx + 1.07, y0: 0, y1: 2.9 };
    default: return { x0: cx - d.w / 2 - 0.25, x1: cx + d.w / 2 + 0.25, y0: 0, y1: d.y + d.h + (ground && S.tejadillo && k !== 'garage' ? 0.5 : 0.18) };
  }
}
const holeCache = new Map();
/**
 * Huecos de un módulo: [{ k, cx, d: {w,h,y}, ext: {x0,x1,y0,y1} }] en metros dentro del módulo
 * (x desde su borde izquierdo, y desde el suelo de la planta). Lista vacía si el módulo es ciego.
 */
export function moduleHoles(S, kind, ground) {
  const key = S.index + '|' + kind + '|' + (ground ? 1 : 0);
  let L = holeCache.get(key);
  if (L) return L;
  L = [];
  if (S.kind === 'ind') {
    if (ground && (kind === 1 || kind === 3)) {
      const e = kind === 1 ? { x0: 0.12, x1: 3.48, y0: 0, y1: 2.95 } : { x0: 0.85, x1: 2.75, y0: 1.2, y1: 2.65 };
      L.push({ k: kind, cx: MODULE_W / 2, d: null, ext: e });
    }
  } else if (kind) {
    for (const [k, cx, w] of COMPOSITE[kind] || [[kind, MODULE_W / 2]]) {
      const d = holeDims(S, k, ground, w); if (!d) continue;
      L.push({ k, cx, d, ext: holeExt(S, k, cx, d, ground) });
    }
  }
  holeCache.set(key, L);
  return L;
}

// ---------------------------------------------------------------- promociones y elección de estilo
// Se agrupan los edificios que se tocan (hileras, pareados) y, en el Catastro, los de la misma manzana y
// año que además se tocan. La elección es determinista (hash del grupo) y respeta el lenguaje de cada zona.
const info = new WeakMap();          // edificio -> { s: estilo, g: clave de grupo, i: índice en el grupo, n: tamaño }
let prepared = false;
const isCat = b => /^\d/.test(b.id);
function maxFloors(b) { let m = 0; for (const p of b.parts || []) m = Math.max(m, p.f | 0); return m; }
function polyArea(P) { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], c = P[(i + 1) % P.length]; s += a[0] * c[1] - c[0] * a[1]; } return Math.abs(s / 2); }
const h01 = (s, k) => (hashStr(s + '#' + k) % 100000) / 100000;
function pickW(u, list) {           // list: [[valor, peso], ...]
  let t = 0; for (const [, w] of list) t += w;
  let a = u * t; for (const [v, w] of list) { a -= w; if (a < 0) return v; }
  return list[list.length - 1][0];
}
// barrios de vivienda nueva (2005+): Hacienda Santa María / Canela / Laurel, Zafairón y Guadalquivir
const NEW_ZONES = [[-1720, -1240, 760, 1460], [-1290, -900, -430, -90]];
const inNew = (x, z) => NEW_ZONES.some(([x0, x1, z0, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
const CORE = [40, 0];

function classify(b, grp) {
  const h = h01(grp.key, 'st'), fl = maxFloors(b), year = b.year | 0;
  switch (b.use) {
    case 'retail': return fl >= 3 ? SI['bloque-crema'] : SI.comercio;
    case 'industrial': case 'agriculture': return year >= 1990 || !isCat(b) ? (h < 0.6 ? SI['nave-panel'] : SI['nave-blanca']) : SI['nave-blanca'];
    case 'publicServices': case 'office': return SI.publico;
  }
  let A = 0; for (const p of b.parts) if (p.f > 0) A += polyArea(p.p);
  if (fl >= 4 || (fl >= 3 && A >= 250)) return h01(b.id, 'bl') < 0.6 ? SI['bloque-crema'] : SI['bloque-ladrillo'];
  const [cx, cz] = grp.c, rCore = Math.hypot(cx - CORE[0], cz - CORE[1]);
  const casco = isCat(b) && ((year > 0 && year < 1978) || (rCore < 210 && year < 1995));
  if (casco) {                                     // en el casco cada casa es distinta: se elige por edificio
    const u = h01(b.id, 'casco');
    return pickW(u, [[SI['casco-ladrillo'], 22], [SI['casco-granito'], 17], [SI['casco-pintado'], 26], [SI['casco-plaqueta'], fl >= 2 ? 14 : 3],
      [SI['casco-albero'], 12], [SI['casco-azulejo'], 12]]);
  }
  const row = grp.n >= 3 && grp.area < 230;
  if (row || (isCat(b) && year >= 1978)) {        // adosados: un diseño por promoción
    if (grp.year && grp.year < 1998) return pickW(h, [[SI['adosado-almagra'], 30], [SI['casco-azulejo'], 15], [SI['adosado-albero'], 20], [SI['casco-pintado'], 15], [SI['adosado-salmon'], 10], [SI['adosado-blanco'], 10]]);
    return pickW(h, [[SI['adosado-almagra'], 28], [SI['adosado-albero'], 25], [SI['adosado-blanco'], 22], [SI['adosado-salmon'], 18], [SI['chalet-ladrillo'], 4], [SI['casco-azulejo'], 3]]);
  }
  // pareados y chalets: un diseño por pareja, colores variados dentro del lenguaje de la urbanización
  if (b.lidar || (year >= 2008) || (inNew(cx, cz) && (grp.flat > 0.5 || h01(grp.key, 'nw') < 0.55))) {
    return h01(grp.key, 'md') < 0.8 ? SI.moderna : pickW(h, [[SI['chalet-blanco'], 1], [SI['chalet-ladrillo'], 1]]);
  }
  if (grp.fl <= 1) return pickW(h, [[SI['chalet-blanco'], 66], [SI['chalet-albero'], 13], [SI['chalet-ladrillo'], 8], [SI['chalet-salmon'], 8], [SI['chalet-almagra'], 5]]);
  return pickW(h, [[SI['chalet-almagra'], 25], [SI['chalet-salmon'], 21], [SI['chalet-albero'], 19], [SI['chalet-blanco'], 28], [SI['chalet-ladrillo'], 7]]);
}

/**
 * Agrupa los edificios del pueblo por promoción. Llamar una vez con town.json antes de pedir materiales
 * (facade3d lo hace al iniciarse); `flat` opcional: Map id -> fracción de fachadas con azotea.
 * Sin llamarla, cada edificio forma su propio grupo (sigue siendo determinista).
 */
export function prepareFacades(town, opt = {}) {
  if (prepared || !town?.buildings) return;
  prepared = true;
  ensureSurvey(); prepareSurvey(town);
  if (typeof window !== 'undefined' && /[?&]dbgfac=1/.test(location.search)) window.__facadeDbg = id => {   // depuración: estilo y ficha de un edificio
    const b = town.buildings.find(o => o.id === id); if (!b) return null;
    const F = surveyOf(b), S = STYLES[styleIndex(b)], rule = STYLES[infoOf(b).r ?? styleIndex(b)];
    return { style: S.name, F, scores: F ? STYLES.slice(0, SI['nave-blanca']).map(T => [T.name, +surveyScore(T, F, rule, maxFloors(b)).toFixed(2)]) : null, derived: [...derived.keys()] };
  };
  const B = town.buildings, n = B.length;
  const par = new Int32Array(n).map((_, i) => i);
  const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const bb = [];
  B.forEach((b, bi) => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of b.parts) if (p.f > 0) for (const q of p.p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; }
    bb[bi] = [x0, x1, z0, z1];
  });
  const segd = (px, pz, a, c) => { const dx = c[0] - a[0], dz = c[1] - a[1], l2 = dx * dx + dz * dz || 1e-9; let f = ((px - a[0]) * dx + (pz - a[1]) * dz) / l2; f = f < 0 ? 0 : f > 1 ? 1 : f; return Math.hypot(px - a[0] - dx * f, pz - a[1] - dz * f); };
  // dos edificios se tocan si el punto medio de una arista larga de uno cae sobre una arista del otro
  // (solo se prueban los pares cuyas cajas se solapan: los chalets aislados no cuestan nada)
  const touch = (bi, bj) => {
    const s = bb[bj];
    for (const p of B[bi].parts) {
      if (p.f <= 0) continue;
      const P = p.p;
      for (let e = 0; e < P.length; e++) {
        const a = P[e], c = P[(e + 1) % P.length];
        if (Math.abs(c[0] - a[0]) + Math.abs(c[1] - a[1]) < 1.5) continue;
        const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
        if (mx < s[0] - 0.5 || mx > s[1] + 0.5 || mz < s[2] - 0.5 || mz > s[3] + 0.5) continue;
        for (const q of B[bj].parts) { if (q.f <= 0) continue; const Q = q.p; for (let k = 0; k < Q.length; k++) if (segd(mx, mz, Q[k], Q[(k + 1) % Q.length]) < 0.5) return true; }
      }
    }
    return false;
  };
  // barrido por x de las cajas: solo los pares que se solapan
  const ord = [];
  for (let i = 0; i < n; i++) if (bb[i][0] <= bb[i][1]) ord.push(i);
  ord.sort((i, j) => bb[i][0] - bb[j][0]);
  for (let x = 0; x < ord.length; x++) {
    const bi = ord[x], r = bb[bi];
    for (let y = x + 1; y < ord.length; y++) {
      const bj = ord[y], s = bb[bj];
      if (s[0] > r[1] + 0.5) break;
      if (r[2] > s[3] + 0.5 || s[2] > r[3] + 0.5 || find(bi) === find(bj)) continue;
      if (touch(bi, bj) || touch(bj, bi)) par[find(bi)] = find(bj);
    }
  }
  // en el Catastro, misma manzana + mismo año + contiguos ya están unidos; se añade la manzana a la clave
  const groups = new Map();
  B.forEach((b, bi) => {
    const r = find(bi); let g = groups.get(r);
    if (!g) groups.set(r, g = { list: [], area: 0, fl: 0, cx: 0, cz: 0, years: new Map(), flat: 0, nf: 0 });
    g.list.push(b);
    let A = 0; for (const p of b.parts) if (p.f > 0) A += polyArea(p.p);
    g.area += A; g.fl = Math.max(g.fl, maxFloors(b));
    const r0 = bb[bi]; if (r0[0] <= r0[1]) { g.cx += (r0[0] + r0[1]) / 2; g.cz += (r0[2] + r0[3]) / 2; }
    if (b.year) g.years.set(b.year, (g.years.get(b.year) || 0) + 1);
    const fv = opt.flat?.get(b.id); if (fv != null) { g.flat += fv; g.nf++; }
  });
  for (const g of groups.values()) {
    const m = g.list.length;
    let year = 0, best = 0; for (const [y, c] of g.years) if (c > best) { best = c; year = y; }
    const first = g.list.reduce((a, b) => (a.id < b.id ? a : b));
    const grp = { key: (isCat(first) ? first.id.slice(0, 5) + first.id.slice(7) : 'G') + ':' + first.id, n: m, area: g.area / m, fl: g.fl, c: [g.cx / m, g.cz / m], year, flat: g.nf ? g.flat / g.nf : 0 };
    // orden a lo largo de la hilera (para alternar colores de zócalo)
    const sorted = g.list.slice().sort((a, b) => (a.parts[0].p[0][0] + a.parts[0].p[0][1]) - (b.parts[0].p[0][0] + b.parts[0].p[0][1]));
    sorted.forEach((b, i) => info.set(b, { s: surveyStyle(b, classify(b, grp)), g: grp.key, i, n: m }));
  }
  try { buildSurveyGrid(town); } catch (e) { console.warn('censo: sin rejilla de colores', e); }
}

function infoOf(building) {
  const b = building || {};
  let o = info.get(b);
  if (!o) {
    const P = b.parts?.[0]?.p || [[0, 0]];
    let A = 0; for (const p of b.parts || []) if (p.f > 0) A += polyArea(p.p);
    const grp = { key: b.id, n: 1, area: A, fl: maxFloors(b), c: P[0], year: b.year | 0, flat: 0 };
    o = { s: surveyStyle(b, classify(b, grp)), g: String(b.id), i: 0, n: 1 };
    if (building) info.set(b, o);
  }
  return o;
}
function styleIndex(building) { return infoOf(building).s; }

/** Grupo (promoción / pareja / casa) del edificio: { key, i (posición en la hilera), n }. */
export function facadeGroup(building) { const o = infoOf(building); return { key: o.g, i: o.i, n: o.n }; }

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

// ---------------------------------------------------------------- materiales pintados
// ladrillo (a soga) dentro de un rectángulo: piezas de bw×bh con llaga
function bricks(G, R, base, x, y, w, h, bw = 0.24, bh = 0.07, joint = '#d8ccb8', k = 0.18) {
  fill(G, shade(joint,-.13), x, y, w, h);
  for (let r = 0, yy = y; yy < y + h - 1e-3; r++, yy += bh) {
    for (let xx = x - ((r % 2) * bw) / 2; xx < x + w; xx += bw) {
      G.c.fillStyle = shade(base, (R() - 0.5) * k * 1.45);
      const left = Math.max(x,xx+.005), right = Math.min(x+w,xx+bw-.005), height = Math.min(bh-.009,y+h-yy-.005);
      if (right <= left || height <= 0) continue;
      G.c.fillRect(left,yy+.005,right-left,height);
      G.c.fillStyle = 'rgba(45,28,12,.18)';
      G.c.fillRect(left,yy+.005,right-left,.007);
      G.c.fillStyle = 'rgba(255,235,204,.18)';
      G.c.fillRect(left,yy+height,right-left,.005);
    }
  }
}
// granito pulido moteado
function granite(G, R, base, x, y, w, h, slabW = 0.6, slabH = 0.4) {
  fill(G, shade(base, -0.25), x, y, w, h);
  for (let yy = y; yy < y + h - 1e-3; yy += slabH) {
    for (let xx = x; xx < x + w - 1e-3; xx += slabW) {
      const sw = Math.min(slabW, x + w - xx) - 0.006, sh = Math.min(slabH, y + h - yy) - 0.006;
      fill(G, shade(base, (R() - 0.5) * 0.08), xx + 0.003, yy + 0.003, sw, sh);
      for (let s = 0; s < 120 * sw * sh / 0.24; s++) {
        const u = R();
        G.c.fillStyle = u < 0.45 ? 'rgba(60,52,50,0.55)' : u < 0.75 ? 'rgba(250,245,240,0.55)' : 'rgba(190,140,125,0.5)';
        G.c.fillRect(xx + R() * sw, yy + R() * sh, 0.012 + R() * 0.02, 0.01 + R() * 0.015);
      }
    }
  }
  rough(G, 0.28, x, y, w, h);
}
// plaqueta de piedra: tiras horizontales de largo y tono variables
function plaqueta(G, R, base, x, y, w, h) {
  fill(G, shade(base, -0.4), x, y, w, h);
  for (let yy = y; yy < y + h - 1e-3;) {
    const bh = 0.045 + R() * 0.05;
    for (let xx = x - R() * 0.3; xx < x + w;) {
      const bw = 0.12 + R() * 0.38;
      G.c.fillStyle = shade(base, (R() - 0.5) * 0.35);
      G.c.fillRect(Math.max(x, xx + 0.006), yy + 0.006, Math.min(bw - 0.012, x + w - xx), Math.min(bh - 0.012, y + h - yy - 0.006));
      xx += bw;
    }
    yy += bh;
  }
  rough(G, 0.8, x, y, w, h);
}
// cenefa cerámica: banda terracota con zigzag crema (recercados y remate del zócalo de "ladrillo")
function cenefaH(G, x, y, w, t, col) {
  fill(G, col, x, y, w, t);
  const c = G.c, n = Math.max(2, Math.round(w / (t * 0.9)));
  c.fillStyle = '#efe2c8';
  for (let i = 0; i < n; i++) {
    const x0 = x + (i * w) / n, x1 = x + ((i + 1) * w) / n, xm = (x0 + x1) / 2;
    c.beginPath(); c.moveTo(x0, y + t * 0.3); c.lineTo(xm, y + t * 0.72); c.lineTo(x1, y + t * 0.3); c.lineTo(x1, y + t * 0.45); c.lineTo(xm, y + t * 0.87); c.lineTo(x0, y + t * 0.45); c.fill();
  }
  fill(G, shade(col, -0.3), x, y, w, t * 0.12);
  fill(G, shade(col, -0.3), x, y + t * 0.88, w, t * 0.12);
  rough(G, 0.3, x, y, w, t);
}
function cenefaV(G, x, y, h, t, col) {
  const c = G.c;
  c.save(); c.translate(x + t, y); c.rotate(Math.PI / 2); cenefaH(G, 0, 0, h, t, col); c.restore();
}

// ---------------------------------------------------------------- elementos
function drawZocalo(G, S, R, hgt) {
  const W = MODULE_W;
  if (!hgt || S.zoc === 'none') return;
  if (S.zoc === 'brick') {                                   // azulejo imitación ladrillo + cenefa
    bricks(G, R, S.zocColor, 0, 0, W, hgt - 0.08, 0.25, 0.065, '#d6c6ae', 0.22);
    G.c.fillStyle = 'rgba(255,255,255,0.08)'; G.c.fillRect(0, 0, W, hgt - 0.08);
    rough(G, 0.35, 0, 0, W, hgt);
    cenefaH(G, 0, hgt - 0.09, W, 0.09, S.trim || S.zocColor);
  } else if (S.zoc === 'granite') {
    granite(G, R, S.zocColor, 0, 0, W, hgt - 0.03, 0.6, hgt > 0.8 ? hgt / 2 : hgt);
    fill(G, shade(S.zocColor, 0.2), 0, hgt - 0.03, W, 0.03);
    fill(G, 'rgba(0,0,0,0.25)', 0, hgt - 0.04, W, 0.012);
  } else if (S.zoc === 'tile') {                             // azulejo vidriado 20×20 con rombo
    const t = 0.2, n = Math.round(W / t), tw = W / n, c = G.c;
    fill(G, '#d9d2c4', 0, 0, W, hgt);
    for (let j = 0; j * t < hgt - 0.06; j++) for (let i = 0; i < n; i++) {
      const x = i * tw, y = j * t, th = Math.min(t, hgt - 0.06 - y);
      c.fillStyle = shade(S.zocColor, (R() - 0.5) * 0.14); c.fillRect(x + 0.005, y + 0.005, tw - 0.01, th - 0.01);
      if (th > t * 0.8) {
        c.fillStyle = S.zocColor2 || shade(S.zocColor, 0.2);
        c.beginPath(); c.moveTo(x + tw / 2, y + 0.03); c.lineTo(x + tw - 0.03, y + t / 2); c.lineTo(x + tw / 2, y + t - 0.03); c.lineTo(x + 0.03, y + t / 2); c.fill();
        c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x + 0.02, y + t - 0.05, tw * 0.5, 0.02);
      }
    }
    fill(G, shade(S.zocColor, -0.25), 0, hgt - 0.06, W, 0.06);
    fill(G, 'rgba(255,255,255,0.25)', 0, hgt - 0.015, W, 0.015);
    rough(G, 0.22, 0, 0, W, hgt);
  } else if (S.zoc === 'stone') {
    plaqueta(G, R, S.zocColor, 0, 0, W, hgt - 0.04);
    fill(G, shade(S.zocColor, 0.15), 0, hgt - 0.04, W, 0.04);
    fill(G, 'rgba(0,0,0,0.22)', 0, hgt - 0.05, W, 0.012);
  } else {
    fill(G, S.zocColor, 0, 0, W, hgt);
    for (let s = 0; s < 30; s++) {
      fill(G, shade(S.zocColor, (R() - 0.5) * 0.12), R() * W, R() * hgt * 0.9, 0.2 + R() * 0.5, 0.03 + R() * 0.1);
    }
    fill(G, shade(S.zocColor, -0.18), 0, hgt - 0.025, W, 0.025);
  }
  // suciedad junto al suelo
  const g = G.c.createLinearGradient(0, 0, 0, 0.35);
  g.addColorStop(0, 'rgba(60,50,40,0.30)');
  g.addColorStop(1, 'rgba(60,50,40,0)');
  fill(G, g, 0, 0, W, 0.35);
}

function drawTrim(G, S, R, x, y, w, h, t = 0.13, sill = true) {
  const y0 = sill ? y - t : y;
  const hh = h + t + (sill ? t : 0);
  switch (S.trimT) {
    case 'cenefa':
      cenefaH(G, x - t, y + h, w + 2 * t, t, S.trim);
      cenefaV(G, x - t, y0, hh - t, t, S.trim);
      cenefaV(G, x + w, y0, hh - t, t, S.trim);
      if (sill) cenefaH(G, x - t, y - t, w + 2 * t, t, S.trim);
      break;
    case 'granite':
      granite(G, R, S.trim, x - t, y0, w + 2 * t, hh, 0.5, 0.5);
      fill(G, 'rgba(0,0,0,0.18)', x - t, y0 - 0.015, w + 2 * t, 0.015);
      break;
    case 'stone':
      plaqueta(G, R, S.trim, x - t, y0, w + 2 * t, hh);
      fill(G, 'rgba(0,0,0,0.2)', x - t, y0 - 0.015, w + 2 * t, 0.015);
      break;
    case 'none': break;
    case 'band':
      if (S.trim && S.trim !== S.wall) {
        fill(G, S.trim, x - t, y0, w + 2 * t, hh);
        fill(G, 'rgba(0,0,0,0.16)', x - t, y0 - 0.015, w + 2 * t, 0.015);
        fill(G, 'rgba(0,0,0,0.10)', x + w + t, y0, 0.012, hh);
        break;
      }
    // falls through
    default:
      // recercado en relieve del mismo color: solo sombra y luz
      fill(G, 'rgba(0,0,0,0.13)', x - t, y0 - 0.018, w + 2 * t, 0.018);
      fill(G, 'rgba(0,0,0,0.09)', x + w + t, y0, 0.014, hh);
      fill(G, 'rgba(255,255,255,0.55)', x - t, y0 + hh - 0.014, w + 2 * t, 0.014);
      fill(G, 'rgba(0,0,0,0.05)', x - t - 0.012, y0, 0.012, hh);
  }
}

function drawGlass(G, x, y, w, h, R, curtain = 0.6) {
  const g = G.c.createLinearGradient(x, y + h, x + w, y);
  g.addColorStop(0, '#3a4c5c');
  g.addColorStop(0.45, '#1c2731');
  g.addColorStop(1, '#10171e');
  fill(G, g, x, y, w, h);
  // visillo
  if (R() < curtain) fill(G, 'rgba(235,232,220,0.30)', x, y, w, h * (0.5 + R() * 0.5));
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
  hlines(G, shade(S.blind, -0.22), x, py, w, ph, 0.05, 0.012);
  fill(G, shade(S.blind, -0.4), x, py, w, 0.03);
  rough(G, 0.6, x, py, w, ph);
}

function drawRecess(G, x, y, w, h) {
  fill(G, 'rgba(0,0,0,0.38)', x, y + h - 0.06, w, 0.06);
  fill(G, 'rgba(0,0,0,0.22)', x, y, 0.04, h);
}

function drawSashes(G, S, x, y, w, h, leaves = 2, cross = true, f = 0.055) {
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
  drawTrim(G, S, R, x, y, w, h, S.patTrim ? 0.12 : 0.13, S.trimT === 'cenefa' || S.trimT === 'granite' || S.trimT === 'stone');
  // alféizar
  grime(G, x - 0.12, y - 0.2, 0.05, 0.5);
  grime(G, x + w + 0.07, y - 0.2, 0.05, 0.6);
  if (!S.patTrim) {
    fill(G, 'rgba(0,0,0,0.22)', x - 0.2, y - 0.125, w + 0.4, 0.035);
    fill(G, S.modern || S.chalet ? '#c9c8c2' : shade(S.wall, -0.06), x - 0.2, y - 0.09, w + 0.4, 0.09);
    fill(G, 'rgba(255,255,255,0.5)', x - 0.2, y - 0.012, w + 0.4, 0.012);
  }
  drawGlass(G, x, y, w, h, R);
  drawSashes(G, S, x, y, w, h, 2, S.fam === 'casco' && S.frame !== '#e8e6e0');
  if (S.fam !== 'casco' && S.blind) fill(G, shade(S.blind, -0.05), x, y + h - 0.16, w, 0.16);   // cajón de persiana
  drawPersiana(G, S, x + 0.03, y + 0.03, w - 0.06, h - 0.06, o.blind ?? 0);
  drawRecess(G, x, y, w, h);
}

function drawWinL(G, S, R, o) {                                // ventanal de carpintería antracita
  const { w, h, y, cx } = o, x = cx - w / 2;
  fill(G, 'rgba(0,0,0,0.25)', x - 0.03, y - 0.05, w + 0.06, 0.05);
  fill(G, '#d9d8d3', x - 0.04, y - 0.04, w + 0.08, 0.04);
  drawGlass(G, x, y, w, h, R, 0.4);
  const f = 0.05, col = S.frame;
  fill(G, col, x, y, w, f); fill(G, col, x, y + h - f, w, f); fill(G, col, x, y, f, h); fill(G, col, x + w - f, y, f, h);
  const n = w > 2 ? 3 : 2;
  for (let i = 1; i < n; i++) fill(G, col, x + (w * i) / n - 0.025, y, 0.05, h);
  drawRecess(G, x, y, w, h);
  rough(G, 0.15, x, y, w, h);
}

function drawClad(G, S, R, o) {                                // chapado de lamas horizontales (madera / antracita)
  const { w, h, y, cx } = o, x = cx - w / 2, col = R() < 0.5 ? '#8a6446' : '#4a4d50';
  fill(G, shade(col, -0.4), x, y, w, h);
  for (let yy = y; yy < y + h - 0.01; yy += 0.075) fill(G, shade(col, (R() - 0.5) * 0.15), x, yy + 0.012, w, 0.058);
  rough(G, 0.7, x, y, w, h);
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
  const cx = o.cx ?? MODULE_W / 2;
  const y = B0 + 0.14;
  const x = cx - w / 2;
  drawTrim(G, S, R, x, y, w, h, 0.12, false);
  drawGlass(G, x, y, w, h, R);
  drawSashes(G, S, x, y, w, h, 2, false);
  if (S.fam === 'casco' || S.fam === 'bloque') {
    fill(G, S.frame, x + 0.055, y, w - 0.11, 0.5); // paño bajo ciego de la puerta balconera
    fill(G, shade(S.frame, -0.15), x + 0.12, y + 0.08, w / 2 - 0.2, 0.34);
    fill(G, shade(S.frame, -0.15), cx + 0.08, y + 0.08, w / 2 - 0.2, 0.34);
    rough(G, 0.7, x, y, w, 0.5);
  }
  if (S.blind) fill(G, shade(S.blind, -0.05), x, y + h - 0.16, w, 0.16);
  drawPersiana(G, S, x + 0.03, y + 0.03, w - 0.06, h - 0.06, o.blind ?? 0.3);
  drawRecess(G, x, y, w, h);
  if (o.flowers) drawGeraniums(G, R, cx - w / 2 - 0.15, y, 2 + Math.floor(R() * 2));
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
  const cx = o.cx ?? MODULE_W / 2;
  const x = cx - w / 2;
  const y = 0.07;
  if (S.trimT !== 'none') drawTrim(G, S, R, x, 0, w, h + y, 0.14, false);
  fill(G, shade(S.door, -0.45), x, y, w, h);
  const fan = o.fan ? 0.42 : 0;
  const dh = h - fan;
  const leaves = o.leaves ?? (w > 1.3 ? 2 : 1);
  const lw = w / leaves;
  const type = S.door2;
  for (let i = 0; i < leaves; i++) {
    const lx = x + i * lw + 0.02;
    fill(G, S.door, lx, y, lw - 0.04, dh - 0.02);
    if (type === 'wood') drawPanels(G, S.door, lx, y + 0.05, lw - 0.04, dh - 0.1, 3);
    else if (type === 'stud') {                               // tablas verticales con clavos
      vlines(G, shade(S.door, -0.35), lx, y, lw - 0.04, dh - 0.02, 0.12, 0.012);
      for (let yy = y + 0.25; yy < y + dh - 0.1; yy += 0.45) for (let xx = lx + 0.06; xx < lx + lw - 0.06; xx += 0.12) fill(G, '#2a2218', xx - 0.012, yy, 0.024, 0.024);
    } else if (type === 'panel') {                            // aluminio / PVC con dos paneles
      fill(G, shade(S.door, -0.18), lx + 0.1, y + 0.15, lw - 0.24, dh * 0.42);
      fill(G, shade(S.door, -0.18), lx + 0.1, y + dh * 0.55, lw - 0.24, dh * 0.38);
      fill(G, shade(S.door, 0.08), lx + 0.12, y + 0.17, lw - 0.28, dh * 0.42 - 0.04);
      fill(G, shade(S.door, 0.08), lx + 0.12, y + dh * 0.55 + 0.02, lw - 0.28, dh * 0.38 - 0.04);
    } else if (type === 'modern') {                           // lisa con tirador de barra y franja de vidrio
      fill(G, '#22313a', lx + lw - 0.3, y + 0.25, 0.12, dh - 0.5);
      fill(G, '#c0c2c4', lx + 0.12, y + 0.6, 0.03, 1.0);
    }
  }
  if (type === 'wood' || type === 'stud') {                   // tirador y buzón de latón
    fill(G, '#c9a24a', leaves === 1 ? x + w - 0.2 : cx - 0.1, y + 1.02, 0.05, 0.16);
    if (leaves === 2) fill(G, '#c9a24a', cx + 0.05, y + 1.02, 0.05, 0.16);
  }
  rough(G, 0.55, x, y, w, dh);
  if (fan) {
    drawGlass(G, x + 0.05, y + dh + 0.03, w - 0.1, fan - 0.08, R);
    vlines(G, BLACK_IRON, x + 0.05, y + dh + 0.03, w - 0.1, fan - 0.08, 0.12, 0.02);
  }
  drawRecess(G, x, y, w, h);
  // escalón
  fill(G, '#a9a59b', x - 0.18, 0, w + 0.36, 0.07);
  fill(G, '#c9c5ba', x - 0.18, 0.055, w + 0.36, 0.015);
  rough(G, 0.6, x - 0.18, 0, w + 0.36, 0.07);
}

function drawGarage(G, S, R, o = {}) {
  const w = o.w ?? 2.55;
  const h = 2.25;
  const cx = o.cx ?? MODULE_W / 2;
  const x = cx - w / 2;
  const col = S.garage || S.door;
  if (S.trimT !== 'none') drawTrim(G, S, R, x, 0, w, h, 0.12, false);
  fill(G, col, x, 0.02, w, h - 0.02);
  if (S.gar === 'leaves') {                                   // portón metálico de dos hojas con cuarterones verticales
    fill(G, shade(col, -0.4), cx - 0.015, 0.02, 0.03, h);
    for (const lx of [x, cx]) {
      for (let i = 0; i < 2; i++) {
        const px = lx + 0.1 + i * (w / 4 - 0.05), pw = w / 4 - 0.2;
        fill(G, shade(col, -0.18), px, 0.15, pw, h * 0.55); fill(G, shade(col, 0.07), px + 0.02, 0.17, pw - 0.04, h * 0.55 - 0.04);
        fill(G, shade(col, -0.18), px, h * 0.62 + 0.1, pw, h * 0.3); fill(G, shade(col, 0.07), px + 0.02, h * 0.62 + 0.12, pw - 0.04, h * 0.3 - 0.04);
      }
    }
    fill(G, '#2a2a2a', cx + 0.05, 1.0, 0.05, 0.16);
    fill(G, 'rgba(110,60,30,0.12)', x, 0.02, w, 0.2);
  } else if (S.gar === 'slat') {
    hlines(G, shade(col, -0.35), x, 0.02, w, h, 0.1, 0.014);
    hlines(G, shade(col, 0.2), x, 0.03, w, h, 0.1, 0.008);
  } else {                                                    // seccional de paneles horizontales
    hlines(G, shade(col, -0.25), x, 0.02, w, h, h / 5, 0.02);
    hlines(G, shade(col, 0.15), x, 0.0, w, h, h / 5, 0.01);
    fill(G, '#2a2a2a', cx - 0.08, 0.95, 0.16, 0.05);
  }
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

function drawPier(G, R, x, w) {                                 // machón de ladrillo entre locales
  bricks(G, R, '#b0603e', x, 0, w, 2.98, 0.24, 0.07, '#d2c2aa', 0.2);
  rough(G, 0.85, x, 0, w, 2.98);
}

function drawShop(G, S, R) {
  const x = 0.3;
  const w = MODULE_W - 0.6;
  const y = 0.4;
  const h = 1.95;
  const alu = '#8e9396';
  if (S.pierBrick) { drawPier(G, R, 0, 0.25); drawPier(G, R, MODULE_W - 0.25, 0.25); }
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
  if (!S.noSign) drawSign(G, S, R, 0.25, MODULE_W - 0.5);
}

function drawShutter(G, S, R) {
  const x = 0.45;
  const w = MODULE_W - 0.9;
  const h = 2.35;
  const col = '#9a9d9c';
  if (S.pierBrick) { drawPier(G, R, 0, 0.4); drawPier(G, R, MODULE_W - 0.4, 0.4); }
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
  if (!S.noSign) drawSign(G, S, R, 0.25, MODULE_W - 0.5);
}

function drawPortal(G, S, R) {
  // portal de bloque: puerta de aluminio y vidrio con montante
  const w = 1.6, h = 2.5, x = (MODULE_W - w) / 2, y = 0.05, alu = '#7d8285';
  if (S.pierBrick) { drawPier(G, R, 0, 0.5); drawPier(G, R, MODULE_W - 0.5, 0.5); }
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

function paintBrickAll(G, S, R, y0px = 0, y1px = TH) {
  // ladrillo visto a soga en una banda de la textura: hiladas de 7.5 cm, piezas de 25 cm con llaga de 1 cm
  const c = G.c, sx = TW / (MODULE_W * FACADE_COLS), sy = TH / (FLOOR_H * 2);
  const bh = 0.075 * sy, bw = 0.25 * sx;
  c.fillStyle = '#d6cbb8'; c.fillRect(0, y0px, TW, y1px - y0px);
  for (let r = 0, y = y0px; y < y1px; r++, y += bh) {
    for (let x = (r % 2) * bw / 2 - bw; x < TW; x += bw) {
      c.fillStyle = shade(S.upBrick && y0px === 0 ? S.upBrick : S.wall, (R() - 0.5) * 0.22);
      c.fillRect(x + 0.6, y + 0.6, bw - 1.2, Math.min(bh - 1.2, y1px - y - 0.6));
    }
  }
  const rs = G.r.canvas.width / TW;
  G.r.fillStyle = 'rgb(225,225,225)';
  G.r.fillRect(0, y0px * rs, G.r.canvas.width, (y1px - y0px) * rs);
}

function floorBand(G, S, top) {
  // línea de imposta / cornisa en lo alto de cada planta
  if (S.imposta) {                                            // imposta pintada (el relieve pone la moldura)
    fill(G, S.trim || '#f6f4ee', 0, FLOOR_H - 0.2, MODULE_W, 0.18);
    fill(G, 'rgba(0,0,0,0.12)', 0, FLOOR_H - 0.22, MODULE_W, 0.02);
    return;
  }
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
  // manos de cal irregulares (más marcadas en las paredes pintadas de color)
  const tint = S.wall !== CAL && S.wall !== '#f4f3ee' && S.wall !== '#f7f5ef' && S.wall !== '#f5f5f2';
  for (let i = 0; i < 260; i++) {
    const x = R() * TW;
    const y = R() * TH;
    const rx = 20 + R() * 70;
    const ry = 10 + R() * 40;
    c.fillStyle = R() < 0.5 ? `rgba(255,255,255,${tint ? 0.035 : 0.05})` : `rgba(120,110,90,${tint ? 0.04 : 0.022})`;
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
        // ventana alta apaisada
        const x = 0.9;
        const w = 1.8;
        const y = 1.9;
        const h = 0.7;
        drawGlass(G, x, y, w, h, R);
        fill(G, '#6f7375', x, y, w, 0.04);
        fill(G, '#6f7375', x + w / 2 - 0.02, y, 0.04, h);
        drawRecess(G, x, y, w, h);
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

function paintHole(G, S, R, hole, ground, col) {
  const { k, cx, d } = hole, pub = S.kind === 'pub';
  switch (k) {
    case 'win':
      drawWindow(G, S, R, { ...d, cx, blind: S.fam === 'moderno' ? 0 : ground ? (R() < 0.75 ? 0.25 + R() * 0.6 : 0) : (R() < 0.85 ? 0.2 + R() * 0.7 : 0) });
      break;
    case 'winL': drawWinL(G, S, R, { ...d, cx }); break;
    case 'glass': drawWinL(G, S, R, { ...d, cx }); break;
    case 'clad': drawClad(G, S, R, { ...d, cx }); break;
    case 'balcony': drawBalcony(G, S, R, pub ? { ...d, cx, blind: 0 } : { ...d, cx, blind: 0.15 + R() * 0.55, flowers: S.fam === 'casco' && R() < 0.5 }); break;
    case 'door': case 'porch': drawDoor(G, S, R, { w: d.w, h: d.h, cx, fan: S.fan[col] }); break;
    case 'bigdoor': drawDoor(G, S, R, { w: 1.7, h: 2.6, leaves: 2, fan: true, cx }); break;
    case 'garage': drawGarage(G, S, R, { w: d.w, cx }); break;
    case 'shop': drawShop(G, S, R); break;
    case 'shutter': drawShutter(G, S, R); break;
    case 'portal': drawPortal(G, S, R); break;
  }
}

function paintObra(G, S, R) {
  const C = '#b9b6ae', interior = '#2b2a27';
  for (let col = 0; col < FACADE_COLS; col++) for (const row of [0, 1]) cell(G, col, row, () => {
    const g = G.c, y0 = 0.32;
    // hueco entre forjados: interior en sombra, con el techo algo más claro y pilares interiores al fondo
    const gr = g.createLinearGradient(0, FLOOR_H, 0, y0); gr.addColorStop(0, '#4a4843'); gr.addColorStop(0.25, interior); gr.addColorStop(1, '#1f1e1c');
    fill(G, gr, 0, y0, MODULE_W, FLOOR_H - y0);
    fill(G, 'rgba(120,118,110,0.35)', 1.75, y0, 0.22, FLOOR_H - y0);
    // cerramiento de bloque de hormigón en algunos paños del bajo (blanco y gris), como en la foto
    if (row === 0 && (col === 1 || col === 2)) {
      const bc = col === 1 ? '#e4e1d8' : '#9d9a92';
      fill(G, bc, 0, y0, MODULE_W, FLOOR_H - y0 - 0.4);
      hlines(G, 'rgba(0,0,0,0.18)', 0, y0, MODULE_W, FLOOR_H - y0 - 0.4, 0.2, 0.012);
      for (let yy = y0, k = 0; yy < FLOOR_H - 0.4; yy += 0.2, k++) vlines(G, 'rgba(0,0,0,0.16)', (k % 2) * 0.2, yy, MODULE_W, 0.2, 0.4, 0.012);
      rough(G, 0.9, 0, y0, MODULE_W, FLOOR_H - y0);
    }
    // forjado (canto de la losa) y pilares de hormigón en los extremos del módulo
    fill(G, C, 0, 0, MODULE_W, y0); fill(G, 'rgba(0,0,0,0.18)', 0, y0, MODULE_W, 0.04);
    fill(G, C, 0, 0, 0.3, FLOOR_H); fill(G, shade(C, -0.12), 0.26, y0, 0.04, FLOOR_H - y0);
    for (let i = 0; i < 4; i++) grime(G, R() * MODULE_W, y0, 0.04 + R() * 0.08, 0.3 + R() * 0.5);
    rough(G, 0.9, 0, 0, MODULE_W, y0); rough(G, 0.9, 0, 0, 0.3, FLOOR_H);
  });
}

function paintStyle(G, S, R) {
  if (S.kind === 'obra') { paintObra(G, S, R); speckle(G, R); return; }
  if (S.brick) paintBrickAll(G, S, R); else paintWallBase(G, S, R);
  if (S.kind === 'ind') {
    paintIndustrial(G, S, R);
    speckle(G, R);
    return;
  }
  if (S.upBrick) paintBrickAll(G, S, R, 0, TH / 2 - Math.round(0.3 * TH / (2 * FLOOR_H)));   // fila alta de ladrillo (salvo el peto)
  for (let col = 0; col < FACADE_COLS; col++) {
    cell(G, col, 0, () => {
      floorBand(G, S, false);
      drawZocalo(G, S, R, S.zocH);
      for (const h of moduleHoles(S, S.ground[col], true)) paintHole(G, S, R, h, true, col);
    });
    cell(G, col, 1, () => {
      floorBand(G, S, true);
      for (const h of moduleHoles(S, S.upper[col], false)) paintHole(G, S, R, h, false, col);
    });
  }
  speckle(G, R);
}

// ---------------------------------------------------------------- máscara de recoloreado (censo)
// En los canales R y B del roughnessMap (el shader solo lee G como rugosidad):
//   R = 255 muro, 128 zócalo, 0 otra cosa;   B = 255 recercado/imposta, 128 hueco de ventana (carpintería y persiana)
// Se dibuja con la misma geometría de huecos que usa el pintor (moduleHoles), en el mismo atlas de 4 módulos × 2 filas.
function paintMask(S, rc) {
  const W = rc.width, H = rc.height, cv = makeCanvas(W, H), g = cv.getContext('2d', { willReadFrequently: true });
  const sx = W / (MODULE_W * FACADE_COLS), sy = H / (FLOOR_H * 2);
  g.fillStyle = 'rgb(255,0,0)'; g.fillRect(0, 0, W, H);
  const rect = (col, row, x0, y0, x1, y1, css) => {
    x0 = Math.max(0, x0); x1 = Math.min(MODULE_W, x1); y0 = Math.max(0, y0); y1 = Math.min(FLOOR_H, y1);
    if (x1 <= x0 || y1 <= y0) return;
    const base = row === 0 ? H : H / 2;
    g.fillStyle = css; g.fillRect((col * MODULE_W + x0) * sx, base - y1 * sy, (x1 - x0) * sx, (y1 - y0) * sy);
  };
  const TRIM = 'rgb(0,0,255)', OPEN = 'rgb(0,0,128)', NONE = 'rgb(0,0,0)', SHOPGL = 'rgb(40,0,20)', SIGN = 'rgb(20,0,40)';
  for (let col = 0; col < FACADE_COLS; col++) {
    for (const row of [0, 1]) {
      const ground = row === 0;
      if (S.kind === 'obra') { rect(col, row, 0, 0, MODULE_W, FLOOR_H, NONE); continue; }
      if (S.kind === 'ind') {
        if (!ground) continue;   // chapa de la nave: se tiñe con el color alto de la ficha (wall2; si no, el del muro)
        if (S.zocH) rect(col, row, 0, 0, MODULE_W, S.zocH, 'rgb(128,0,0)');
        for (const h of moduleHoles(S, col, true)) rect(col, row, h.ext.x0, h.ext.y0, h.ext.x1, h.ext.y1, NONE);
        continue;
      }
      if (ground && S.zoc !== 'none' && S.zocH) rect(col, row, 0, 0, MODULE_W, S.zocH, 'rgb(128,0,0)');
      if (S.imposta) rect(col, row, 0, FLOOR_H - 0.2, MODULE_W, FLOOR_H - 0.02, TRIM);
      for (const h of moduleHoles(S, ground ? S.ground[col] : S.upper[col], ground)) {
        const { k, cx, d, ext } = h;
        if (k === 'shop') {
          // escaparate: solo el marco y el vidrio quedan fuera del muro; las fajas de 5 cm a los lados y el paño
          // de encima (si no hay rótulo pintado) son muro y toman el color de la ficha (antes salían blancas)
          rect(col, row, S.pierBrick ? ext.x0 : 0.25, 0, S.pierBrick ? ext.x1 : MODULE_W - 0.25, 2.4, NONE);
          if (!S.noSign) rect(col, row, ext.x0, 2.4, ext.x1, ext.y1, NONE);
        }
        if (!d || /^(shop|shutter|portal)$/.test(k)) {
          if (k !== 'shop') rect(col, row, ext.x0, ext.y0, ext.x1, ext.y1, NONE);
          // marcas para la noche (R y B < 0,2: no tocan muro/zócalo/recercado/carpintería del censo), con R y B a
          // la vez para que el filtrado en los bordes muro↔hueco (solo R o solo B intermedios) no las imite:
          // vidrio del escaparate (R ≈ 0,16, B ≈ 0,08) y rótulo pintado (R ≈ 0,08, B ≈ 0,16)
          if (k === 'shop') { rect(col, row, 0.3, 0.07, MODULE_W - 0.3, 2.35, SHOPGL); }
          if ((k === 'shop' || k === 'shutter') && !S.noSign) rect(col, row, 0.25, 2.43, MODULE_W - 0.25, 2.93, SIGN);
          continue;
        }
        const x0 = cx - d.w / 2, x1 = cx + d.w / 2;
        if (k === 'win' || k === 'balcony') {
          const t = 0.13, sill = k === 'win' && S.patTrim;
          if (S.trimT !== 'none') rect(col, row, x0 - t, d.y - (sill ? t : 0), x1 + t, d.y + d.h + t, TRIM);
          rect(col, row, x0, d.y, x1, d.y + d.h, OPEN);
        } else if (k === 'winL' || k === 'glass') {
          rect(col, row, x0 - 0.05, d.y - 0.05, x1 + 0.05, d.y + d.h + 0.05, OPEN);
        } else if (k === 'clad') {
          rect(col, row, x0, d.y, x1, d.y + d.h, NONE);
        } else {                                                  // puertas, porches y cocheras
          const t = k === 'garage' ? 0.12 : 0.14;
          if (S.trimT !== 'none') rect(col, row, x0 - t, 0, x1 + t, d.y + d.h + t, TRIM);
          rect(col, row, x0, 0, x1, d.y + d.h, NONE);
          if (k !== 'garage') rect(col, row, x0 - 0.18, 0, x1 + 0.18, 0.07, NONE);   // escalón
        }
      }
    }
  }
  const ctx = rc.getContext('2d', { willReadFrequently: true });
  const R = ctx.getImageData(0, 0, W, H), M = g.getImageData(0, 0, W, H), r = R.data, m = M.data;
  for (let i = 0; i < r.length; i += 4) { r[i] = m[i]; r[i + 2] = m[i + 2]; }
  ctx.putImageData(R, 0, 0);
}

// ---------------------------------------------------------------- rejilla de ids y paleta del censo
// svId: rejilla (RG8, id de 16 bits) de los edificios con ficha; svPal: 8 colores por edificio (sRGB, alfa = hay dato):
//   0 muro · 1 planta alta · 2 zócalo · 3 recercado · 4 carpintería de ventanas · 5 persianas · 6 altura del zócalo (R/255·4 m)
// mando de la noche, compartido por todos los materiales de fachada (un solo uniform)
const GLOW_UNI = { facGlow: { value: new THREE.Vector3(0, 0, 0) } };
const NIGHT_MATS = [];                                   // materiales de hitos que se encienden de noche: [mat, día, noche]
/** Ventanas encendidas (k 0..1; frac = fracción de ventanas con luz, por defecto ~30 %). */
export function setWindowGlow(k, frac = 0.3) { const v = GLOW_UNI.facGlow.value; v.x = Math.max(0, Math.min(1, k)); v.y = Math.max(0, Math.min(1, frac)); }
/** Escaparates y rótulos encendidos (0..1); también los focos de los hitos registrados con registerNightMaterial. */
export function setShopGlow(k) {
  k = Math.max(0, Math.min(1, k)); GLOW_UNI.facGlow.value.z = k;
  for (const [m, i0, i1] of NIGHT_MATS) m.emissiveIntensity = i0 + (i1 - i0) * k;
}
/** Material de hito cuyo emisivo sigue a la noche (intensidad de día i0 → de noche i1). */
export function registerNightMaterial(m, i0, i1) { NIGHT_MATS.push([m, i0, i1]); m.emissiveIntensity = i0 + (i1 - i0) * GLOW_UNI.facGlow.value.z; }
/**
 * Curvas de la noche según la hora (0..24) y la oscuridad (0 día … 1 noche cerrada): win = intensidad de
 * las ventanas, frac = fracción encendida (≈30 % al anochecer, pocas de madrugada), shop = escaparates,
 * rótulos y focos (del anochecer a la 1; apagados de madrugada).
 */
export function nightCurves(hour, dark) {
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const h = ((hour % 24) + 24) % 24, late = h < 12 ? h : h - 24;      // horas desde medianoche (−12..12)
  const frac = late < -1 ? 0.32 : late < 2.5 ? 0.32 - 0.26 * ss(-1, 2.5, late) : 0.06 + 0.12 * ss(4.5, 6.5, late);
  const shop = dark * (late < 0 ? 1 : 1 - ss(0, 1, late));
  return { win: dark, frac, shop };
}
const SV_UNI = { svIdx: { value: null }, svId: { value: null }, svPal: { value: null }, svGrid: { value: new THREE.Vector4(0, 0, 1, 0) } };
const WIN_COL = { aluminio_blanco: '#ecebe6', pvc: '#f0efea', aluminio_oscuro: '#3a3c3f', madera: '#6b4426' };
/** Colores reales que el shader pondrá a un edificio (o null): para el relieve y el volumen lejano. */
export function surveyColors(b) {
  const F = surveyOf(b); if (!F || F.missing) return null;
  const S = STYLES[styleIndex(b)];
  const wall = hexOk(F.wall) ? hex(F.wall) : null, base = wall || S.wall;
  const o = { wall, wall2: hexOk(F.wall2) ? hex(F.wall2) : null, plinth: null, trim: null, frame: null, blind: null };
  if (hexOk(F.plinth)) o.plinth = hex(F.plinth);
  else if (F.plinth === null || F.plinthMat === null) o.plinth = base;            // sin zócalo: el del muro
  if (hexOk(F.trim)) o.trim = hex(F.trim);
  else if (F.trim === null && S.trimT !== 'relief' && S.trimT !== 'none') o.trim = base;
  else if (wall && (S.trimT === 'relief' || S.imposta)) o.trim = wall;
  if (WIN_COL[F.windows]) o.frame = WIN_COL[F.windows];
  if (F.plinth === null || F.plinthMat === null) o.plinthH = 0;
  else if (+F.plinthH > 0) o.plinthH = Math.min(3.9, +F.plinthH);
  if (F.shutters === 'persiana' && hexOk(F.shutterColor)) o.blind = hex(F.shutterColor);
  return o;
}
// La rejilla cubre todo el término (el censo «resto» llega a todos los barrios): se guarda por teselas de
// TS×TS celdas de 0,5 m; solo existen las teselas con algún edificio con ficha (índice de teselas svIdx →
// atlas svId de TPR teselas por fila).
const TS = 16, TPR = 256;
function buildSurveyGrid(town) {
  const L = [];
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  for (const b of town.buildings) {
    const F = SURVEY.get(b.id); if (!F || F.missing) continue;
    const parts = (b.parts || []).filter(p => p.f > 0 && p.p.length >= 3); if (!parts.length) continue;
    L.push([b, parts]);
    for (const p of parts) for (const q of p.p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; }
  }
  if (!L.length || L.length > 65000) return;
  x0 -= 2; z0 -= 2; x1 += 2; z1 += 2;
  let cell = 0.5, NX, NZ;
  for (;;) { NX = Math.ceil((x1 - x0) / cell / TS); NZ = Math.ceil((z1 - z0) / cell / TS); if (NX <= 4096 && NZ <= 4096) break; cell *= 1.25; }
  const GW = NX * TS, GH = NZ * TS;
  const tiles = new Map();                                     // índice de tesela -> Uint16Array(TS*TS)
  const put = (i, j, e) => {
    const k = (j / TS | 0) * NX + (i / TS | 0); let t = tiles.get(k);
    if (!t) { t = new Uint16Array(TS * TS); tiles.set(k, t); }
    t[(j % TS) * TS + (i % TS)] = e;
  };
  const PW = 256, PH = Math.ceil((L.length + 1) / 32), pal = new Uint8Array(PW * PH * 4), col = new THREE.Color();
  L.forEach(([b, parts], k) => {
    const e = k + 1, C = surveyColors(b) || {};
    if (C.plinthH != null) { const o = (Math.floor(e / 32) * PW + (e % 32) * 8 + 6) * 4; pal[o] = Math.round(C.plinthH / 4 * 255); pal[o + 3] = 255; }
    ['wall', 'wall2', 'plinth', 'trim', 'frame', 'blind'].forEach((key, s) => {
      if (!C[key]) return;
      col.setStyle(C[key], THREE.NoColorSpace);                  // bytes sRGB tal cual: el shader los pasa a lineal
      const o = (Math.floor(e / 32) * PW + (e % 32) * 8 + s) * 4;
      pal[o] = Math.round(col.r * 255); pal[o + 1] = Math.round(col.g * 255); pal[o + 2] = Math.round(col.b * 255); pal[o + 3] = 255;
    });
    for (const p of parts) {                                     // relleno por barrido de filas
      const P = p.p, n = P.length; let c0 = 1e9, c1 = -1e9;
      for (const q of P) { if (q[1] < c0) c0 = q[1]; if (q[1] > c1) c1 = q[1]; }
      const X = [];
      for (let j = Math.max(0, Math.floor((c0 - z0) / cell)); j <= Math.min(GH - 1, Math.floor((c1 - z0) / cell)); j++) {
        const z = z0 + (j + 0.5) * cell; X.length = 0;
        for (let a = 0, b = n - 1; a < n; b = a++) {
          const A = P[a], B = P[b];
          if ((A[1] > z) !== (B[1] > z)) X.push(A[0] + (z - A[1]) * (B[0] - A[0]) / (B[1] - A[1]));
        }
        X.sort((u, v) => u - v);
        for (let k = 0; k + 1 < X.length; k += 2) {
          const i0 = Math.max(0, Math.ceil((X[k] - x0) / cell - 0.5)), i1 = Math.min(GW - 1, Math.floor((X[k + 1] - x0) / cell - 0.5));
          for (let i = i0; i <= i1; i++) put(i, j, e);
        }
      }
    }
  });
  const nT = tiles.size; if (!nT || nT >= 65535) return;
  const AW = TPR * TS, AH = Math.ceil(nT / TPR) * TS;
  const idx = new Uint8Array(NX * NZ * 2), id = new Uint8Array(AW * AH * 2);
  let t = 0;
  for (const [k, T] of tiles) {
    const ti = t++, ax = (ti % TPR) * TS, ay = (ti / TPR | 0) * TS;
    idx[k * 2] = (ti + 1) & 255; idx[k * 2 + 1] = (ti + 1) >> 8;
    for (let r = 0; r < TS; r++) for (let c = 0; c < TS; c++) { const v = T[r * TS + c], o = ((ay + r) * AW + ax + c) * 2; id[o] = v & 255; id[o + 1] = v >> 8; }
  }
  const tex = (data, w, h, fmt) => {
    const t = new THREE.DataTexture(data, w, h, fmt, THREE.UnsignedByteType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true;
    t.onUpdate = () => { t.image.data = null; };                  // ya en la GPU: fuera la copia
    return t;
  };
  SV_UNI.svIdx.value = tex(idx, NX, NZ, THREE.RGFormat);
  SV_UNI.svId.value = tex(id, AW, AH, THREE.RGFormat);
  SV_UNI.svPal.value = tex(pal, PW, PH, THREE.RGBAFormat);
  SV_UNI.svGrid.value.set(x0, z0, 1 / cell, 1);
  surveyGridInfo = { n: L.length, tiles: nT, idx: [NX, NZ], atlas: [AW, AH], cell: +cell.toFixed(3), MB: +((NX * NZ * 2 + AW * AH * 2 + PW * PH * 4) / 1048576).toFixed(1) };
}
let surveyGridInfo = null;
/** Estado del censo en el juego (para depurar): fichas, rejilla, estilos derivados. */
export function surveyStats() { return { fichas: SURVEY.size, sinteticas: synthN, perfiles: PROFILES.size, zonas: ZONE_P.length, parcelas: SURVEY_P.size, grid: surveyGridInfo, derived: [...derived.keys()], materials: cache.size }; }
if (typeof window !== 'undefined') window.__survey = surveyStats;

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
	vec3 facTex = sampledDiffuseColor.rgb;
	#ifdef USE_ROUGHNESSMAP
	vec4 facMk = textureGrad( roughnessMap, facUv, facDx, facDy );     // máscara: una sola lectura (censo, rugosidad y noche)
	// censo casa a casa: el edificio se busca en la rejilla de ids (un poco dentro del muro) y sus colores
	// reales sustituyen a los de la textura compartida donde la máscara (canales R y B del roughnessMap) dice
	// muro / zócalo / recercado / carpintería; se conserva el dibujo (luminancia) de la textura
	if ( svGrid.w > 0.5 ) {
		vec2 svN = vFacN.xz; float svL = length( svN );
		vec2 gp = ( vFacW.xz - ( svL > 0.1 ? svN / svL : vec2( 0.0 ) ) * 0.35 - svGrid.xy ) * svGrid.z;
		ivec2 gi = ivec2( floor( gp ) ), gt = gi / 16, gs = textureSize( svIdx, 0 );
		if ( svL > 0.1 && gi.x >= 0 && gi.y >= 0 && gt.x < gs.x && gt.y < gs.y ) {
			vec2 tv = texelFetch( svIdx, gt, 0 ).rg;
			int ti = int( tv.r * 255.0 + 0.5 ) + 256 * int( tv.g * 255.0 + 0.5 ) - 1;
			vec2 idv = ti < 0 ? vec2( 0.0 ) : texelFetch( svId, ivec2( ( ti % 256 ) * 16 + gi.x % 16, ( ti / 256 ) * 16 + gi.y % 16 ), 0 ).rg;
			int e = int( idv.r * 255.0 + 0.5 ) + 256 * int( idv.g * 255.0 + 0.5 );
			if ( e > 0 ) {
				vec4 mk = facMk;
				vec3 c = sampledDiffuseColor.rgb, o = c;
				bool up = facFloor >= 1.0;
				vec4 w1 = svTex( e, 0 ), w2 = svTex( e, 1 ), pl = svTex( e, 2 ), tr = svTex( e, 3 ), fr = svTex( e, 4 ), bl = svTex( e, 5 );
				vec4 wt = ( up && w2.a > 0.5 ) ? w2 : w1;
				vec4 zh = texelFetch( svPal, ivec2( ( e % 32 ) * 8 + 6, e / 32 ), 0 );     // r: altura del zócalo / 4 m
				// región original de la textura (para la luminancia de referencia) y región que pide la ficha
				float rW = smoothstep( 0.62, 0.9, mk.r ), rP = smoothstep( 0.2, 0.42, mk.r ) * ( 1.0 - smoothstep( 0.6, 0.85, mk.r ) );
				float wT = smoothstep( 0.62, 0.9, mk.b ), wO = smoothstep( 0.2, 0.42, mk.b ) * ( 1.0 - smoothstep( 0.6, 0.85, mk.b ) );
				vec3 wallB = up ? fbWall2 : fbWall, baseC = rW >= rP ? wallB : fbPlinth;
				float tP = rP, has = zh.a > 0.5 && ! up ? 1.0 : 0.0;
				if ( has > 0.5 ) { float zt = zh.r * 4.0, yl = facRow * 3.1; tP = ( rW + rP ) * ( 1.0 - smoothstep( zt - 0.03, zt + 0.03, yl ) ); }
				float tW = rW + rP - tP;
				if ( wt.a > 0.5 || has > 0.5 ) o = mix( o, facRe( c, baseC, wt.a > 0.5 ? wt.rgb : wallB ), tW );
				if ( pl.a > 0.5 || has > 0.5 ) o = mix( o, facRe( c, baseC, pl.a > 0.5 ? pl.rgb : fbPlinth ), tP );
				if ( tr.a > 0.5 ) o = mix( o, facRe( c, fbTrim, tr.rgb ), wT );
				if ( bl.a > 0.5 ) o = mix( o, facRe( c, fbBlind, bl.rgb ), wO * ( 1.0 - smoothstep( 0.04, 0.1, distance( c, fbBlind ) ) ) );
				if ( fr.a > 0.5 ) o = mix( o, facRe( c, fbFrame, fr.rgb ), wO * ( 1.0 - smoothstep( 0.04, 0.1, distance( c, fbFrame ) ) ) );
				sampledDiffuseColor.rgb = o;
			}
		}
	}
	#endif
	// Variación del enlucido a escala de calle, sin modificar la paleta de la ficha.
	// Las marcas de lluvia se anclan en el mundo y el reflejo del cielo sigue al observador.
	#ifdef USE_ROUGHNESSMAP
	vec3 toEye = cameraPosition - vFacW;
	float facDist = length(toEye);
	if (facDist < 95.) {
		float closeK = 1. - smoothstep(48.,95.,facDist);
		float enamel = 1. - smoothstep(.16,.29,facMk.g);
		float roughWall = smoothstep(.4,.8,facMk.g);
		float h = max(0.,facFloor*3.1);
		float runoff = facHash(vec4(floor(vFacW.xz*4.),1.,4.));
		float pores = facHash(vec4(floor(vFacW.xyz*36.),3.));
		float fine = 1. - smoothstep(6.,22.,facDist);
		float damp = (1.-smoothstep(.0,.68+.28*runoff,h))*(.21+.11*runoff);
		float baseAO = .28*(1.-smoothstep(.0,.16,h));
		float tone = (.055*(runoff-.5)+.16*fine*(pores-.5))*roughWall;
		sampledDiffuseColor.rgb *= 1. + closeK*(tone-damp-baseAO);
		vec3 view = toEye/max(.01,facDist);
		float fresnel = pow(1.-clamp(abs(dot(view,vFacN)),0.,1.),3.);
		float sky = smoothstep(-.18,.34,-view.y+.13*(facRow-.5));
		sampledDiffuseColor.rgb += closeK*enamel*(.16+.84*sky)*(.055+.14*fresnel)*vec3(.62,.81,1.);
	}
	#endif
	diffuseColor *= sampledDiffuseColor;
#endif
`;
const SHADER_PARS_F = /* glsl */ `
varying vec3 vFacW;
varying vec3 vFacN;
uniform sampler2D svIdx;
uniform sampler2D svId;
uniform sampler2D svPal;
uniform vec4 svGrid;
uniform vec3 fbWall, fbWall2, fbPlinth, fbTrim, fbFrame, fbBlind;
uniform vec3 facGlow;     // noche: x intensidad de las ventanas encendidas, y fracción encendida, z escaparates y rótulos
float facHash( vec4 p ) { p = fract( p * vec4( 0.1031, 0.1030, 0.0973, 0.1099 ) ); p += dot( p, p.wzxy + 33.33 ); return fract( ( p.x + p.y ) * ( p.z + p.w ) ); }
float facL( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
vec3 facRe( vec3 c, vec3 base, vec3 tgt ) { return tgt * clamp( facL( c ) / max( facL( base ), 0.02 ), 0.0, 1.6 ); }
vec4 svTex( int e, int s ) { vec4 t = texelFetch( svPal, ivec2( ( e % 32 ) * 8 + s, e / 32 ), 0 ); return vec4( pow( t.rgb, vec3( 2.2 ) ), t.a ); }
`;

// ventanas encendidas de noche: el vidrio (zona «hueco» de la máscara y oscuro en la textura) y, muy tenue, la
// persiana bajada o el marco de esa ventana (la luz se cuela por las rendijas); cada
// ventana (módulo × planta × paño) se enciende o no de forma estable con un hash de su posición; luz cálida
// y alguna fría (televisor). Escaparates y rótulos pintados (marcas propias de la máscara) aparte.
const SHADER_EMIS = /* glsl */ `
#include <emissivemap_fragment>
#if defined( USE_MAP ) && defined( USE_ROUGHNESSMAP )
if ( facGlow.x + facGlow.z > 0.001 ) {
	vec2 fgN = vFacN.xz; float fgL = length( fgN );
	if ( fgL > 0.5 ) {
		fgN /= fgL;
		float fgHash = facHash( vec4( floor( vMapUv.x * 4.0 ), floor( facFloor ), floor( dot( vFacW.xz, fgN ) * 0.5 + 0.5 ), floor( atan( fgN.y, fgN.x ) * 4.0 + 0.5 ) ) );
		float fgWin = smoothstep( 0.2, 0.42, facMk.b ) * ( 1.0 - smoothstep( 0.6, 0.85, facMk.b ) );
		float fgDark = 1.0 - smoothstep( 0.03, 0.1, facL( facTex ) );
		float fgK = fract( fgHash * 37.17 );
		vec3 fgC = fgK < 0.16 ? vec3( 0.42, 0.56, 1.0 ) : mix( vec3( 1.0, 0.6, 0.28 ), vec3( 1.0, 0.8, 0.52 ), fgK );
		totalEmissiveRadiance += fgC * ( fgWin * max( fgDark, 0.1 ) * step( fgHash, facGlow.y ) * facGlow.x * ( 0.7 + 0.8 * fract( fgHash * 91.7 ) ) * 2.2 );
		vec2 fgRB = facMk.rb * 255.0;
		float fgShop = ( 1.0 - smoothstep( 6.0, 11.0, abs( fgRB.x - 40.0 ) ) ) * ( 1.0 - smoothstep( 6.0, 11.0, abs( fgRB.y - 20.0 ) ) );
		float fgSign = ( 1.0 - smoothstep( 6.0, 11.0, abs( fgRB.x - 20.0 ) ) ) * ( 1.0 - smoothstep( 6.0, 11.0, abs( fgRB.y - 40.0 ) ) );
		totalEmissiveRadiance += facGlow.z * ( fgShop * ( vec3( 1.0, 0.8, 0.55 ) * 0.22 + facTex * 3.0 ) + fgSign * facTex * 1.6 );
	}
}
#endif
`;

const SHADER_ROUGH = /* glsl */ `
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	#ifdef USE_MAP
		roughnessFactor *= facMk.g;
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

function patchShader(shader, mat) {
  Object.assign(shader.uniforms, SV_UNI, GLOW_UNI, mat.userData.fb);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vFacW;\nvarying vec3 vFacN;')
    .replace('#include <project_vertex>', '#include <project_vertex>\n\tvFacW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n\tvFacN = mat3( modelMatrix ) * objectNormal;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + SHADER_PARS_F)
    .replace('#include <bumpmap_pars_fragment>', SHADER_BUMP)
    .replace('#include <map_fragment>', SHADER_MAP)
    .replace('#include <roughnessmap_fragment>', SHADER_ROUGH)
    .replace('#include <emissivemap_fragment>', SHADER_EMIS);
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
  // una vez subida a la GPU, el lienzo (2 MB) ya no hace falta en memoria
  tex.onUpdate = () => { const im = tex.image; if (im && im.width > 1) { im.width = 1; im.height = 1; } };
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
  paintMask(S, rc);

  const map = setupTexture(new THREE.CanvasTexture(cc), true);
  const roughnessMap = setupTexture(new THREE.CanvasTexture(rc), false);
  const flatWall = S.brick || S.fam === 'moderno';
  const mat = new THREE.MeshStandardMaterial({ map, roughnessMap, roughness: 1, metalness: 0, bumpMap: plasterTexture(), bumpScale: flatWall ? 0.25 : 0.6 });
  mat.name = `facade-${idx}-${S.name}`;
  mat.userData.facadeStyle = idx;
  const lin = c => new THREE.Color(c || '#ffffff');      // THREE.Color guarda el color en lineal
  const trimBase = S.trimT === 'relief' || S.trimT === 'none' || !S.trim ? S.wall : S.trim;
  mat.userData.fb = {
    fbWall: { value: lin(S.wall) }, fbWall2: { value: lin(S.upBrick || S.wall) }, fbPlinth: { value: lin(S.zoc === 'none' ? S.wall : S.zocColor) },
    fbTrim: { value: lin(trimBase) }, fbFrame: { value: lin(S.frame) }, fbBlind: { value: lin(S.blind || '#000000') },
  };
  mat.onBeforeCompile = sh => patchShader(sh, mat);
  mat.customProgramCacheKey = () => 'palomares-facade-v7';
  return mat;
}

/** Número de variantes de fachada (materiales compartidos como máximo). */
export const FACADE_VARIANTS = STYLES.length;

/** Estilo completo (disposición de huecos por módulo, colores) para colocar relieve 3D encima de la textura. */
export function facadeStyle(building) {
  return STYLES[styleIndex(building)];
}

/** Índice de variante (0..FACADE_VARIANTS-1), determinista por promoción. */
export function facadeVariant(building) {
  return styleIndex(building);
}

/**
 * Material de muro compartido para un edificio de town.json.
 * UV esperadas en metros: u = recorrido a lo largo del muro, v = altura sobre la base.
 */
export function wallMaterial(building) {
  if (building && surveyOf(building)?.missing) return null;     // en la realidad no hay edificio: muro liso
  const idx = styleIndex(building);
  let m = cache.get(idx);
  if (!m) {
    m = buildMaterial(idx);
    cache.set(idx, m);
  }
  return m;
}
