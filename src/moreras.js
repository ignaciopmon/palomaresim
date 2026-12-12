// Coordenadas compartidas por pintura, mallas y colisiones. Ver docs/vegetacion.md.
export const FUENTE = {x:48.74, z:56.26, r:4.85, kind:'fuente'};
export const OMBU = {x:61, z:58.6, r:1.26, kind:'ombu'};
export const JUEGOS_MORERAS = {x:41.46, z:82.48, ang:-.04};
export const ALCORQUES = [[33.25,79.6],[49.57,79.3]];

// [modelo, x, z, radio de copa, altura]. Las formas de frondosa son
// equivalencias visuales, no una identificación botánica de cada ejemplar.
export const ARBOLADO_MORERAS = [
  ...ALCORQUES.map(([x,z])=>['palmera',x,z,1.78,12]),
  // Glorieta de la fuente
  ['morera',34.5,52.9,2.4,3], ['morera',41.8,50.7,3.2,4],
  ['morera',49.8,47.7,2.6,3], ['morera',56.9,44.9,2.4,4],
  ['morera',36.9,59.7,2.25,4], ['morera',39,67.1,2.7,4],
  ['morera',45.7,66.1,2.4,4],
  // Acceso oeste y parte trasera de las casas
  ['ficus',-7.6,70.5,5.3,7], ['ficus',-2.15,84.8,5.1,5],
  ['palmera',-.72,69.6,3,12], ['palmera',5.6,64.4,1.6,16],
  ['palmera',-1.4,94,1.65,10], ['palmera',5.9,93.65,1.5,7],
  ['palmera',8.95,93.35,1.5,11], ['palmera',17.6,92,1.65,10],
  // Alineación central y extremo este
  ['morera',18.5,65.8,7.6,13], ['morera',24.5,64,4,9],
  ['ficus',19.25,79.8,5,10], ['ficus',16,80,3.2,9],
  ['palmera',21,87,1.65,12], ['ficus',22.2,74,3.3,10],
  ['morera',56.7,80,4.7,12], ['ficus',71.4,84,8.8,7],
];
