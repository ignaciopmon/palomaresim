// Distancias de detalle por calidad gráfica (m). Un único objeto mutable: los módulos lo leen en cada
// actualización, así que cambiar de calidad en marcha (tecla G, autoajuste) se nota sin recargar.
// Las distancias de «construcción» (qué se hornea) se fijan al arrancar con la calidad inicial.
//
//   trees*     árboles: hojas en tarjetas (cerca), copa simple (lejos), bloque barato (muy lejos)
//   treeKeep   fracción de árboles que se dibujan en los bloques lejanos (densidad lejana)
//   people*    vecinos: cuerpo detallado < peopleNear, simple con sombra < peopleShadow, muy simple sin
//              sombra < peopleMid, nada más allá de peopleFar
//   facade*    relieve 3D de fachadas (facade3d): cajas/forja < facadeNear, piezas finas < facadeFine,
//              tejas < facadeTiles, coronación lejana fusionada < facadeFar; sombra del relieve < facadeCast
//   walk       aceras elevadas con bordillo en 3D (más lejos el bordillo lo pinta el shader del suelo)
//   terrainHi  malla fina del terreno (4 m); más lejos, 16 m
//   blds       edificios con detalle (aleros, tejas, azoteas); más lejos, volumen fusionado
//   tapias     tapias con detalle (pilares, rejas, setos con volumen, trepadoras); más lejos, plana
//   mobiliario mobiliario urbano por celdas
//   aparcados  coches aparcados: detalle 1 < aparcadosCerca, detalle 0 < aparcados, nada más allá
//   shadowFar  los objetos pequeños solo proyectan sombra a menos de esta distancia
export const LOD_TABLE = {
  alta: {
    treeNear: 70, treeFar: 300, treeBlockFrom: 330, treeMax: 1250, treeKeep: 1, treeFarCast: true,
    peopleNear: 30, peopleShadow: 60, peopleMid: 120, peopleFar: 200,
    facadeNear: 130, facadeFine: 40, facadeTiles: 80, facadeFar: 600, facadeFarCast: true, facadeCast: 90,
    walk: 400, terrainHi: 650, blds: 520, tapias: 140, mobiliario: 200, aparcadosCerca: 40, aparcados: 220, shadowFar: 90,
    groundFar: [70, 190], groundRot: 120,
  },
  media: {
    treeNear: 45, treeFar: 190, treeBlockFrom: 210, treeMax: 900, treeKeep: 0.6, treeFarCast: true,
    peopleNear: 25, peopleShadow: 45, peopleMid: 90, peopleFar: 130,
    facadeNear: 65, facadeFine: 25, facadeTiles: 50, facadeFar: 320, facadeFarCast: false, facadeCast: 35,
    walk: 220, terrainHi: 420, blds: 300, tapias: 90, mobiliario: 120, aparcadosCerca: 25, aparcados: 120, shadowFar: 60,
    groundFar: [45, 120], groundRot: 30,
  },
  baja: {
    treeNear: 30, treeFar: 130, treeBlockFrom: 150, treeMax: 600, treeKeep: 0.4, treeFarCast: false,
    peopleNear: 18, peopleShadow: 30, peopleMid: 60, peopleFar: 90,
    facadeNear: 45, facadeFine: 15, facadeTiles: 30, facadeFar: 200, facadeFarCast: false, facadeCast: 20,
    walk: 140, terrainHi: 300, blds: 220, tapias: 60, mobiliario: 80, aparcadosCerca: 18, aparcados: 80, shadowFar: 40,
    groundFar: [28, 75], groundRot: 0,
  },
};
export const LOD = { calidad: 'media', ...LOD_TABLE.media };
const subs = new Set();
/** Cambia la calidad (copia la tabla en LOD) y avisa a los suscriptores. */
export function setLodQuality(q) {
  if (!LOD_TABLE[q]) q = 'media';
  const prev = LOD.calidad;
  Object.assign(LOD, LOD_TABLE[q], { calidad: q });
  if (prev !== q) for (const f of subs) { try { f(q, prev); } catch (e) { console.warn('lod', e); } }
}
/** fn(calidad, anterior) al cambiar de calidad. */
export function onLodChange(fn) { subs.add(fn); return () => subs.delete(fn); }
