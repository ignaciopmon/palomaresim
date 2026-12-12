// Coordenadas locales en metros. Las dos zonas verdes de Las Lomas figuran en las
// fichas de calle y en la ortofoto PNOA, pero faltan en la capa de ocio de town.json.
// Se conserva el lindero de los patios colindantes (incluidos los de la acera opuesta).
import { pointInPoly } from './collide.js';
import { incluirPadel } from './padel.js';

export const CABALLO = '9849301QB5394N';
export const JUEGOS_CABALLO = { x: -978.29, z: -69.42 }; // POI OSM
export const GINES = '0442401QB6304S', GELVES = '0046611QB6304N';
export const GAMES = [[-386,698],[-378,686],[-370,686],[-353,699],[-355,702],[-368,709],[-379,705]];
export const PISTA_GINES = { x: -392.3, z: 676, angle: Math.atan2(14,9), halfLength: 7.46, halfWidth: 4.93 };
export const SKATING = [[-402,672],[-392,666],[-383,680],[-392,686]];
// Rectángulo interior de juego medido en PNOA, sin el andén rojo que incluye OSM.
export const CAMPO = { x: -875.4, z: 1298.0, ang: Math.atan2(0.946, -0.324), L: 105.2, W: 62.8 };
export const COURT = { x: -458.9, z: -422.5, angle: Math.atan2(-25, 21.7) };
export function onCourt(x, z, margin = 0) {
  const dx = x - COURT.x, dz = z - COURT.z;
  if (Math.abs(dx) + Math.abs(dz) > 40 + margin * 2) return false;
  const c = Math.cos(COURT.angle), s = Math.sin(COURT.angle);
  return Math.abs(c * dx + s * dz) < 16 + margin && Math.abs(c * dz - s * dx) < 7.5 + margin;
}

// Ni los colores del caucho confundidos con copas ni las marcas de la pista
// deben producir troncos, bancos o colisiones en el área de uso.
export function parkEquipment(x, z) {
  if (Math.abs(x-JUEGOS_CABALLO.x)<6.4 && Math.abs(z-JUEGOS_CABALLO.z)<4) return true;
  if (x > -405 && x < -350 && z > 660 && z < 712) return pointInPoly(x,z,GAMES) || pointInPoly(x,z,SKATING);
  if (x > 28 && x < 55 && z > 75 && z < 91) return true;
  if (x < -400 && x > -500 && z < -385 && z > -510) return onCourt(x,z,1) || ((x + 450) / 11) ** 2 + ((z + 487) / 7) ** 2 < 1;
  return false;
}

export function completeParks(town) {
  const areas = town.areas ||= [];
  incluirPadel(town);
  for (const q of town.parcels || []) {
    if (q.id === CABALLO) {
      // En ground_5_8 el cuadrilátero de OSM incluye parte del patio 9849302.
      // El lindero quebrado de Catastro sigue la medianera de la vivienda.
      const park=areas.find(a=>a.k==='park' && pointInPoly(JUEGOS_CABALLO.x,JUEGOS_CABALLO.z,a.p));
      if (park) { park.p=q.p; park.parcel=q.id; }
      continue;
    }
    if (q.id !== GINES && q.id !== GELVES) continue;
    const gines = q.id === GINES, x = gines ? -382 : -800, z = gines ? 688 : 340;
    if (!areas.some(a => a.k === 'park' && pointInPoly(x, z, a.p))) {
      // La punta NO de la parcela de Gines es acera de la glorieta.
      const p = gines ? [[-420,646],[-323,691],[-363.7,716],[-384,731],[-396,706],[-405,689]] : q.p;
      areas.push({ k: 'park', n: '', p, parcel: q.id });
    }
    if (gines && !areas.some(a => a.k === 'playground' && pointInPoly(-372,696,a.p))) {
      areas.push({ k: 'playground', n: '', p: GAMES, parcel: q.id });
    }
  }
}

// Índice de itinerarios peatonales y ciclistas. Los dos tipos de valla usan el
// mismo gálibo, tanto para la malla de dibujo como para el colisionador.
export function pathClearance(roads) {
  const cells = new Map(), cell = x => Math.floor(x / 20);
  for (const road of roads || []) {
    if (!/^(footway|path|cycleway|pedestrian|steps)$/.test(road.k)) continue;
    const r = road.k === 'cycleway' ? 1.65 : 1.35;
    for (let k = 1; k < road.p.length; k++) {
      const [x,z] = road.p[k-1], [bx,bz] = road.p[k];
      const dx = bx-x, dz = bz-z, seg = { x,z,dx,dz, l2: dx*dx+dz*dz || 1, r2: r*r };
      for (let i = cell(Math.min(x,bx)-r); i <= cell(Math.max(x,bx)+r); i++)
        for (let j = cell(Math.min(z,bz)-r); j <= cell(Math.max(z,bz)+r); j++) {
          const key = i * 4099 + j;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(seg);
        }
    }
  }
  return (x,z) => {
    const list = cells.get(cell(x) * 4099 + cell(z));
    if (!list) return false;
    for (const s of list) {
      const a = x-s.x, b = z-s.z, t = Math.max(0, Math.min(1, (a*s.dx + b*s.dz) / s.l2));
      if ((a-t*s.dx)**2 + (b-t*s.dz)**2 < s.r2) return true;
    }
    return false;
  };
}
