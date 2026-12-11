// Modelo de daños de un coche (puro, sin three.js): lo usan player.js (física y conducción), los sistemas de
// daños (lo que se ve y se oye) y el HUD.
//
// Cada golpe llega como energía absorbida por la carrocería (J) en un punto del coche. La deformación sale de
// una rigidez de aplastamiento por zona (E = ½·K·d²) descontado un umbral que se traga el paragolpes (E_PARAG):
// un frontal a 50 km/h contra un muro (~120 kJ) hunde el morro ~0,5 m, como en los ensayos reales; un golpe
// contra algo estrecho (farola, árbol, persona) concentra la energía y hunde algo más con menos. De la deformación salen las averías: faros y pilotos rotos, paragolpes
// descolgado, capó levantado, lunas agrietadas, puertas que no cierran, dirección torcida, ruedas pinchadas y
// el motor (radiador, humo, pérdida de potencia y, al final, se para).
//
// Sistema del coche: lo = longitudinal (+ adelante), la = lateral (+ derecha). La dirección (nlo, nla) es hacia
// donde empuja el golpe al coche (hacia dentro de la carrocería).
import { CAR_DIMS } from './models.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const HL0 = CAR_DIMS.length / 2, HW0 = CAR_DIMS.width / 2;
// rigidez de aplastamiento (N/m) por zona, para un golpe a todo lo ancho
const K = { f: 9.0e5, r: 7.5e5, l: 4.5e5, d: 4.5e5 };
const MIN_CRUSH = 0.025;          // por debajo, el paragolpes lo absorbe sin marcas
// Umbral: el paragolpes y sus absorbedores se tragan los primeros julios de cada golpe sin deformar la chapa
// (≈ 7 km/h de un compacto contra algo rígido): un roce o un toque de aparcamiento no deja marca
const E_PARAG = 2500;
// objeto estrecho (poste, farola, árbol): concentra la energía y hunde más con la misma energía, pero no tanto
// como un 1/3 de la rigidez (una farola a 30 km/h abolla el frontal y como mucho rompe un faro)
const NARROW_K = 0.6;
// motor y radiador: detrás del paragolpes y la traviesa (~20 cm de morro hundido antes de tocarlos); a partir de
// ahí pierden salud con el hundimiento. 50 km/h contra un muro (~0,5 m) lo deja tocado, 60 km/h muy tocado y
// 100 km/h (o varios golpes fuertes) lo para
const MOTOR_D0 = 0.2, MOTOR_K = 1.6;
// posición de las ruedas (lo, la): FL FR RL RR
const WHEELS0 = [[1.27, -0.75], [1.27, 0.75], [-1.28, -0.75], [-1.28, 0.75]];

// dims (opcional): medidas de la tipología { HL, HW, wheels: [[lo, la] ×4] } (por defecto, el compacto). Así
// la zona del golpe, las abolladuras y las ruedas afectadas caen donde están en ESE coche (furgoneta, utilitario…)
export function dimsOf(HLk, HWk, wheels) {
  return { HL: HLk, HW: HWk, wheels: wheels || [[HLk * 0.63, -HWk * 0.85], [HLk * 0.63, HWk * 0.85], [-HLk * 0.63, -HWk * 0.85], [-HLk * 0.63, HWk * 0.85]] };
}
export function newDano(dims = null) {
  return {
    dims,                                   // medidas de la tipología (null: compacto)
    crush: { f: 0, r: 0, l: 0, d: 0 },     // hundimiento acumulado por zona (m)
    motor: 1,                               // salud del motor y el radiador (0..1)
    dir: 0,                                 // dirección torcida (rad, + tira a la derecha)
    ruedas: [1, 1, 1, 1],                   // 1 sana, 0 pinchada (FL FR RL RR)
    faros: [1, 1], pilotos: [1, 1],         // izquierda, derecha
    parabrisas: 0, luneta: 0, lunasLat: [0, 0],
    puertas: [0, 0], paragolpes: [0, 0], capo: 0,
    calado: false, energia: 0, golpes: 0,
    pend: [],                               // abolladuras por dibujar {lo, la, y, nlo, nla, ny, r, d}
    hist: [],                               // todas las abolladuras (para rehacerlas en otra malla: coche robado)
    fx: [],                                 // efectos nuevos para sonido/partículas {tipo, lo, la}
    ver: 0,                                 // versión (cambia con cada daño: el HUD y la vista se refrescan)
  };
}

// zona del golpe según la dirección y el punto
function zoneOf(lo, la, nlo, nla, HL, HW) {
  if (Math.abs(nlo) * HW > Math.abs(nla) * HL * 0.55 || Math.abs(lo) > HL - 0.35) return lo >= 0 ? 'f' : 'r';
  return la < 0 ? 'l' : 'd';
}

// Aplica un golpe. E: energía (J) que absorbe ESTE coche. opts: { y (altura del golpe, m), narrow (objeto
// estrecho: poste, árbol, persona), seed (determinismo) }. Devuelve el hundimiento nuevo (m).
export function impacto(D, lo, la, nlo, nla, E, opts = {}) {
  if (!(E > 0)) return 0;
  const HL = D.dims?.HL ?? HL0, HW = D.dims?.HW ?? HW0, WHEELS = D.dims?.wheels ?? WHEELS0;
  const zone = zoneOf(lo, la, nlo, nla, HL, HW);
  const k = K[zone] * (opts.narrow ? NARROW_K : 1);
  const prev = D.crush[zone];
  D.energia += E;
  E -= E_PARAG; if (E <= 0) return 0;
  // la carrocería ya hundida es más dura (los largueros): cada golpe suma sobre la deformación previa
  const tot = Math.sqrt(prev * prev + 2 * E / k);
  let dNew = Math.max(0, tot - prev - (prev < MIN_CRUSH ? MIN_CRUSH : 0));
  if (dNew <= 0.002) return 0;
  dNew = Math.min(dNew, 0.9 - prev);
  D.crush[zone] = prev + dNew;
  D.golpes++; D.ver++;
  const c = D.crush[zone];
  const sd = la < 0 ? 0 : 1;
  const seed = opts.seed ?? (Math.abs(lo * 7.3 + la * 13.1 + E * 1e-3) % 1);
  // abolladura para la vista
  const y = opts.y ?? 0.55;
  const dent = { lo: clamp(lo, -HL, HL), la: clamp(la, -HW, HW), y, nlo, nla, ny: opts.ny ?? 0, r: opts.narrow ? 0.32 + dNew * 0.5 : 0.45 + dNew * 0.9, d: Math.min(0.5, dNew * (opts.narrow ? 1.25 : 1)) };
  D.pend.push(dent); if (D.pend.length > 12) D.pend.shift();
  D.hist.push(dent); if (D.hist.length > 40) D.hist.shift();
  const fx = t => { D.fx.push({ tipo: t, lo, la }); if (D.fx.length > 16) D.fx.shift(); };
  const corner = Math.abs(la) > HW * 0.35;
  if (zone === 'f') {
    // motor y radiador: a partir de ~20 cm de morro hundido (MOTOR_D0)
    const before = D.motor;
    D.motor = clamp(D.motor - Math.max(0, c - MOTOR_D0 - Math.max(0, prev - MOTOR_D0)) * MOTOR_K, 0, 1);
    if (before > 0.6 && D.motor <= 0.6) fx('humo');
    if (D.motor <= 0.02 && !D.calado) { D.calado = true; fx('motor'); }
    // faros: un golpe en la esquina rompe el de ese lado en cuanto abolla; uno centrado (poste en el morro), solo
    // si el frontal se hunde de verdad
    for (const s of [0, 1]) if (D.faros[s] && (corner ? sd === s && c > 0.06 : c > 0.18)) { D.faros[s] = 0; fx('faro'); }
    if (c > 0.1) { const b = D.paragolpes[0]; D.paragolpes[0] = clamp((c - 0.1) * 3.5, b, 1); if (b < 0.3 && D.paragolpes[0] >= 0.3) fx('pieza'); }
    if (c > 0.22 && D.capo < 1) { D.capo = clamp((c - 0.2) * 3, D.capo, 1); fx('pieza'); }
    if ((c > 0.34 || (opts.narrow && c > 0.22)) && D.parabrisas < 1) { D.parabrisas = 1; fx('luna'); }
  } else if (zone === 'r') {
    for (const s of [0, 1]) if (D.pilotos[s] && (corner ? sd === s && c > 0.06 : c > 0.16)) { D.pilotos[s] = 0; fx('faro'); }
    if (c > 0.1) { const b = D.paragolpes[1]; D.paragolpes[1] = clamp((c - 0.1) * 3.5, b, 1); if (b < 0.3 && D.paragolpes[1] >= 0.3) fx('pieza'); }
    if (c > 0.3 && D.luneta < 1) { D.luneta = 1; fx('luna'); }
  } else {
    const s = zone === 'l' ? 0 : 1;
    if (Math.abs(lo) < 1.1 && c > 0.08 && !D.lunasLat[s]) { D.lunasLat[s] = 1; fx('luna'); }
    if (Math.abs(lo) < 1.2 && c > 0.12 && !D.puertas[s]) { D.puertas[s] = 1; fx('pieza'); }
  }
  // ruedas: golpe junto a una rueda → pinchazo o dirección torcida (las delanteras)
  for (let i = 0; i < 4; i++) {
    const [wo, wl] = WHEELS[i];
    if (Math.abs(lo - wo) > 0.75 || Math.sign(la || 1) !== Math.sign(wl) && Math.abs(la) > 0.3) continue;
    const near = 1 - Math.abs(lo - wo) / 0.75;
    if (i < 2) D.dir = clamp(D.dir + Math.sign(wl) * -1 * dNew * near * 0.16 * (zone === 'f' ? 0.5 : 1), -0.09, 0.09);
    if (D.ruedas[i] && dNew * near > 0.1 && (seed + i * 0.37) % 1 < clamp(dNew * near * 3, 0, 0.9)) { D.ruedas[i] = 0; fx('rueda'); }
  }
  return dNew;
}

// daño global 0..1 (compatibilidad: humo del motor en fisica.js, HUD, misiones)
export function danoGlobal(D) {
  const body = (D.crush.f + D.crush.r + D.crush.l + D.crush.d) / 1.6;
  return clamp((1 - D.motor) * 0.8 + body * 0.35, 0, 1);
}

// efectos en la conducción: { power, steer, muF, muR, pullN, dead }
export function efectos(D, t = 0) {
  const m = D.motor;
  let power = m >= 0.6 ? 1 - (1 - m) * 0.2 : 0.35 + m;
  if (m < 0.3 && m > 0.02) power *= 0.6 + 0.4 * Math.max(0, Math.sin(t * 7.3) * Math.sin(t * 2.9 + 1));   // tirones (falla)
  const fl = 1 - D.ruedas[0], fr = 1 - D.ruedas[1], rl = 1 - D.ruedas[2], rr = 1 - D.ruedas[3];
  return {
    power: D.calado ? 0 : power,
    steer: D.dir,
    muF: 1 - 0.22 * (fl + fr), muR: 1 - 0.22 * (rl + rr),
    // una rueda pinchada frena su lado: el coche tira hacia él (N, + derecha)
    pull: (fr + rr - fl - rl) * 900,
    drag: (fl + fr + rl + rr) * 160,
    dead: D.calado,
  };
}

export function reparar(D) { const n = newDano(D.dims); n.ver = D.ver + 1; Object.assign(D, n); }

// resumen corto para el HUD
export function resumen(D) {
  const out = [];
  if (D.calado) out.push('motor parado'); else if (D.motor < 0.35) out.push('motor muy tocado'); else if (D.motor < 0.7) out.push('pierde agua');
  const fl = D.ruedas.filter(r => !r).length; if (fl) out.push(fl > 1 ? `${fl} ruedas pinchadas` : 'rueda pinchada');
  if (Math.abs(D.dir) > 0.015) out.push(D.dir > 0 ? 'tira a la derecha' : 'tira a la izquierda');
  if (D.faros[0] + D.faros[1] < 2) out.push(D.faros[0] + D.faros[1] ? 'un faro roto' : 'sin faros');
  if (D.parabrisas) out.push('parabrisas roto');
  if (D.puertas[0] || D.puertas[1]) out.push('puerta descolgada');
  return out;
}
