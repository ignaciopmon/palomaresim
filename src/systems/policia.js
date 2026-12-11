// Policía Local de Palomares del Río: nivel de «lío», patrullas, persecuciones, multas y sermones.
//
// API devuelta por init(ctx) (queda en ctx.policia):
//   update(dt)       — llamado por main.js cada frame
//   nivel            — getter: 0..5 (parte entera del lío; 0 = tranquilo)
//   lio              — getter: valor continuo 0..5,99
//   patrullas        — coches patrulla [{ x, z, h, v, mode, active, sees }]
//   limpiar()        — lío a cero y patrullas de vuelta a la ronda
//   on(evento, fn)   — 'infraccion' {tipo, texto, testigo, lio, nivel, x, z} · 'nivel' {nivel, antes}
//                      'visto' {x, z} · 'despistados' {nivel} · 'multa' {importe, pagado, nivel, motivo, voluntaria}
//                      devuelve una función para darse de baja
//
// Reglas: las infracciones (atropello, choque con el tráfico, > 60 km/h sostenidos en el casco, coche por plazas
// y parques, saltarse un stop, dirección prohibida, claxon repetido de noche, embestir a la patrulla) solo
// cuentan si hay testigos: un peatón o una patrulla a < 40 m con línea de vista. Con lío ≥ 1 te buscan
// (1–3 patrullas según el nivel). Si te alcanzan y te paras (o te bloquean 3 s): multa, sermón y lío a 0.
// Si los despistas (fuera de vista unos segundos) el lío baja poco a poco; más rápido si te escondes parado en
// un callejón o una cochera. También se puede pagar en el Ayuntamiento («pronto pago»: mitad de precio).
// URL: ?policia=0 desactiva el sistema.
//
// Convención: x = Este, z = Sur, heading 0 = norte (-z), positivo hacia el este.
import { makeCar, animateCar, carMaterials, makePerson, animatePerson, CAR_DIMS, carBand } from '../models.js';
import * as People from '../people.js';
import { pointInPoly } from '../collide.js';
import './policia.css';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const pick = a => a[Math.floor(Math.random() * a.length)];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DRIVE = new Set(['residential', 'tertiary', 'secondary', 'primary', 'unclassified', 'living_street', 'service', 'secondary_link', 'tertiary_link']);

const MAXLIO = 5.99;
const FINES = [0, 30, 60, 100, 150, 220];          // € por nivel
const WITNESS_R = 40;                               // m
const KMH60 = 60 / 3.6;
const INF = {
  atropello: { amt: 1.6, txt: 'Atropello a un vecino' },
  choque: { amt: 0.7, txt: 'Choque con otro coche' },
  velocidad: { amt: 0.6, txt: 'Más de 60 por el casco' },
  plaza: { amt: 0.8, txt: 'Coche por zona peatonal' },
  stop: { amt: 0.7, txt: 'Saltarse un stop' },
  sentido: { amt: 0.7, txt: 'Dirección prohibida' },
  claxon: { amt: 0.6, txt: 'Claxon a deshoras' },
  embestir: { amt: 1.3, txt: 'Embestir a la patrulla' },
  robo: { amt: 1.8, txt: 'Robo de un coche' },
  danos: { amt: 0.8, txt: 'Daños en una fachada' },
  obstruccion: { amt: 0.4, txt: 'Cortar la calle' },
  desobediencia: { amt: 1.2, txt: 'Desobedecer a un agente' },
  fuga: { amt: 0.9, txt: 'Darse a la fuga tras un accidente' },
  temeraria: { amt: 0.6, txt: 'Conducción temeraria' },
};
// infracciones leves: la primera vez, con la patrulla delante, se queda en advertencia
const LEVES = new Set(['claxon', 'velocidad', 'obstruccion', 'plaza', 'stop', 'sentido', 'temeraria']);
const SERMON = {
  atropello: ['¡Que el vecino iba a por el pan, no a hacer de bolo! Como lo repitas te pongo a cruzar niños en la puerta del colegio un mes.',
    'Ese señor lleva cuarenta años cruzando por ahí y nunca le había pasado nada. Hasta hoy. Felicidades.'],
  choque: ['Esto no son los coches de choque de la feria, que aquí no se paga por ficha. Bueno, sí: se paga ahora.',
    'El otro conductor dice que le has dado "con alegría". Yo lo pongo en el parte como "sin cuidado".'],
  velocidad: ['¿A más de sesenta por el casco? Si tienes prisa, te levantas antes. Esto es Palomares, no la autovía.',
    'Por aquí hay abuelas con el carrito de la compra que van más tranquilas que tú, y llegan antes.'],
  plaza: ['Por la plaza se va andando, en bici como mucho y despacito, que están los niños con la pelota y los mayores en los bancos.',
    'Los bancos de la plaza son para sentarse, no para hacer eslalon con el coche.'],
  stop: ['Esa señal roja de ocho lados no es decoración. Pone STOP, que en el Aljarafe significa lo mismo que en todas partes.',
    'Stop es pararse. Del todo. No "aflojar un poquito mirando de reojo".'],
  sentido: ['Esa calle es de dirección única. Única. Una. Como el bar abierto en agosto a las cuatro de la tarde.',
    'Las flechas del suelo no son una sugerencia, son una flecha. Para un lado. El otro.'],
  claxon: ['¡Pitando a estas horas! Medio pueblo despierto y la otra mitad llamándome a mí.',
    'Mi suegra me ha llamado tres veces por tu claxon. TRES. Eso no te lo perdono.'],
  embestir: ['¿A la patrulla? ¿A la única que tenemos con el aire acondicionado funcionando?',
    'El coche es del Ayuntamiento, o sea, un poquito tuyo también. Muy listo no has estado.'],
  general: ['Venga, que nos conocemos todos. A la próxima, con más cabeza.'],
  robo: ['El coche tiene dueño, y el dueño tiene muy mala leche y nuestro teléfono. Esto va al juzgado.',
    'Robar un coche en un pueblo donde todo el mundo conoce el coche de todo el mundo… no ha sido tu mejor idea.'],
  danos: ['Esa fachada la acababan de encalar. El parte de daños te va a llegar a casa.', 'Las paredes no se apartan, por si no lo sabías.'],
  obstruccion: ['La calle es para pasar, no para plantarse. Medio pueblo pitándote y tú como una estatua.'],
  desobediencia: ['Cuando un agente te dice que te apartes, te apartas. No es una sugerencia.'],
  fuga: ['Después de un golpe uno se para, da los papeles y pide perdón. Salir corriendo lo empeora todo.'],
  temeraria: ['Esto no es un circuito. Aquí hay niños, abuelos y perros sueltos.'],
};
const CLOSING = ['Y saluda a tu madre de mi parte.', 'Venga, circulando… despacito.', 'Y ponte el cinturón, que te estoy viendo.',
  'Que no te vuelva a ver hasta la feria, ¿estamos?', 'Ea, ya está. Y no me pongas esa cara.'];
const AGENTS = ['La agente Reyes', 'El agente Martín', 'La agente Toscano', 'El agente Fuentes'];
const BROKE = 'Como no llevas suelto, te lo apuntamos: el domingo, a echar una mano barriendo la plaza.';

export function init(ctx) {
  const { THREE, scene, camera, town, terrain, player, collider } = ctx;
  if (ctx.query?.get('policia') === '0') return null;
  const npc = ctx.npc;
  const RG = npc?.graph?.road, R = npc?.graph?.raster;
  if (!RG?.lanes?.length || !R) { console.warn('policia: hace falta el grafo de calles de npc.js'); return null; }
  const t0 = performance.now();
  const ps = player.state;
  const listeners = {};
  const emit = (name, d) => { for (const fn of listeners[name] || []) { try { fn(d); } catch (e) { console.warn(e); } } };
  let now = 0;

  // ================================================================ red de calles (carriles de npc.js)
  // carriles de vuelta para calles de dirección única: solo los usa la patrulla con la sirena puesta
  const lanes = RG.lanes.slice();
  for (const l of RG.lanes) if (l.e.ow) {
    const pts = l.pts.slice().reverse().map(p => ({ x: p.x, z: p.z, s: 0 }));
    for (let i = 1; i < pts.length; i++) pts[i].s = pts[i - 1].s + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    lanes.push({ e: l.e, from: l.to, to: l.from, pts, len: l.len, d0: { x: -l.d1.x, z: -l.d1.z }, d1: { x: -l.d0.x, z: -l.d0.z }, vmax: l.vmax, rev: true });
  }
  const idx = new Map(lanes.map((l, i) => [l, i]));
  const outAll = new Map();
  for (const l of lanes) { let L = outAll.get(l.from); if (!L) outAll.set(l.from, L = []); L.push(l); }
  const okTurn = (l, o) => o.e !== l.e && l.d1.x * o.d0.x + l.d1.z * o.d0.z > -0.85;
  const nextF = lanes.map(l => (l.rev ? [] : (l.next || []).filter(o => idx.has(o))).map(o => idx.get(o)));
  const nextA = lanes.map(l => (outAll.get(l.to) || []).filter(o => okTurn(l, o)).map(o => idx.get(o)));
  // rejilla de puntos de carril para buscar el más cercano
  const LC = 16, laneGrid = new Map(), gk = (i, j) => i * 100003 + j;
  lanes.forEach((l, li) => l.pts.forEach((p, i) => {
    if (i === l.pts.length - 1) return;
    const k = gk(Math.floor(p.x / LC), Math.floor(p.z / LC)); let L = laneGrid.get(k); if (!L) laneGrid.set(k, L = []); L.push(li, i);
  }));
  // línea de vista sobre la rejilla de usos (3 = edificio)
  function los(ax, az, bx, bz, step = 1.5) {
    const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k < n; k++) { const t = k / n; if (R.at(ax + (bx - ax) * t, az + (bz - az) * t) === 3) return false; }
    return true;
  }
  // punto de carril más cercano (preferencia por la orientación hx,hz y los carriles normales)
  function nearestLane(x, z, maxR = 40, hx = 0, hz = 0, allowRev = true, needLos = true) {
    let best = null, bc = 1e9;
    const r = Math.ceil(maxR / LC);
    const ci = Math.floor(x / LC), cj = Math.floor(z / LC);
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const L = laneGrid.get(gk(i, j)); if (!L) continue;
      for (let q = 0; q < L.length; q += 2) {
        const l = lanes[L[q]], pi = L[q + 1], p = l.pts[pi]; if (l.rev && !allowRev) continue;
        const d = Math.hypot(p.x - x, p.z - z); if (d > maxR) continue;
        const nx = l.pts[pi + 1], dx = nx.x - p.x, dz = nx.z - p.z, dl = Math.hypot(dx, dz) || 1;
        const al = hx || hz ? (dx * hx + dz * hz) / dl : 0;
        const c = d + (1 - al) * 6 + (l.rev ? 4 : 0);
        if (c < bc && (!needLos || d < 2 || los(x, z, p.x, p.z, 1))) { bc = c; best = { l, i: pi }; }
      }
    }
    return best;
  }
  // Dijkstra entre carriles (montículo binario)
  const NL = lanes.length, dist = new Float64Array(NL), prev = new Int32Array(NL), seenG = new Int32Array(NL); let gen = 0;
  const heap = [];
  const hpush = (c, i) => { heap.push(c, i); let k = heap.length / 2 - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[2 * p] <= heap[2 * k]) break; [heap[2 * p], heap[2 * k]] = [heap[2 * k], heap[2 * p]]; [heap[2 * p + 1], heap[2 * k + 1]] = [heap[2 * k + 1], heap[2 * p + 1]]; k = p; } };
  const hpop = () => {
    const c = heap[0], i = heap[1], n = heap.length / 2 - 1;
    heap[0] = heap[2 * n]; heap[1] = heap[2 * n + 1]; heap.length -= 2;
    let k = 0; for (;;) { const a = 2 * k + 1, b = a + 1; let m = k; if (a < n && heap[2 * a] < heap[2 * m]) m = a; if (b < n && heap[2 * b] < heap[2 * m]) m = b; if (m === k) break; [heap[2 * m], heap[2 * k]] = [heap[2 * k], heap[2 * m]]; [heap[2 * m + 1], heap[2 * k + 1]] = [heap[2 * k + 1], heap[2 * m + 1]]; k = m; }
    return [c, i];
  };
  function route(from, goal, allowRev) {
    const nx = allowRev ? nextA : nextF, s = idx.get(from), g = idx.get(goal);
    gen++; heap.length = 0;
    const relax = (o, c, p) => { if (seenG[o] === gen && dist[o] <= c) return; seenG[o] = gen; dist[o] = c; prev[o] = p; hpush(c, o); };
    // las calles estrechas (un solo carril útil) se evitan si hay alternativa: con tráfico no se puede adelantar
    const cost = o => lanes[o].len * (lanes[o].rev ? 1.3 : 1) * (lanes[o].wAvg && lanes[o].wAvg < 4.6 ? 1.8 : 1);
    for (const o of nx[s]) relax(o, cost(o), -1);
    let found = false, pops = 0;
    while (heap.length && pops++ < 4000) {
      const [c, u] = hpop(); if (c > dist[u]) continue;
      if (u === g) { found = true; break; }
      for (const o of nx[u]) relax(o, c + cost(o) + 4, u);
    }
    if (!found) return null;
    const out = []; for (let u = g; u !== -1; u = prev[u]) out.push(lanes[u]);
    return out.reverse();
  }

  // ================================================================ datos para las infracciones
  // casco urbano: celdas de 25 m con edificios alrededor
  const CC = 25, cascoCnt = new Map();
  for (const b of town.buildings) {
    const p = b.parts?.[0]?.p; if (!p?.length) continue;
    let x = 0, z = 0; for (const q of p) { x += q[0]; z += q[1]; }
    const k = gk(Math.floor(x / p.length / CC), Math.floor(z / p.length / CC)); cascoCnt.set(k, (cascoCnt.get(k) || 0) + 1);
  }
  function casco(x, z) {
    const ci = Math.floor(x / CC), cj = Math.floor(z / CC); let n = 0;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) n += cascoCnt.get(gk(i, j)) || 0;
    return n >= 4;
  }
  // plazas y parques (peatonales)
  const zones = (town.areas || []).filter(a => (a.k === 'plaza' || a.k === 'park') && a.p?.length > 2).map(a => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of a.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    return { p: a.p, n: a.n || (a.k === 'plaza' ? 'la plaza' : 'el parque'), k: a.k, x0, x1, z0, z1 };
  });
  const inZone = (x, z) => { for (const zn of zones) if (x > zn.x0 && x < zn.x1 && z > zn.z0 && z < zn.z1 && pointInPoly(x, z, zn.p)) return zn; return null; };
  // calles de dirección única: tramos con su sentido
  const OC = 20, owGrid = new Map();
  for (const r of town.roads || []) {
    if (!r.ow || !DRIVE.has(r.k) || r.p.length < 2) continue;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1], len = Math.hypot(bx - ax, bz - az); if (len < 0.3) continue;
      const s = [ax, az, bx, bz, (bx - ax) / len, (bz - az) / len, len];
      for (let ci = Math.floor((Math.min(ax, bx) - 4) / OC); ci <= Math.floor((Math.max(ax, bx) + 4) / OC); ci++)
        for (let cj = Math.floor((Math.min(az, bz) - 4) / OC); cj <= Math.floor((Math.max(az, bz) + 4) / OC); cj++) {
          const k = gk(ci, cj); let L = owGrid.get(k); if (!L) owGrid.set(k, L = []); L.push(s);
        }
    }
  }
  function onewayAt(x, z, fx, fz) {       // -1: a contramano, 1: a favor, 0: no es calle de sentido único
    const L = owGrid.get(gk(Math.floor(x / OC), Math.floor(z / OC))); if (!L) return 0;
    let best = 3.8, res = 0;
    for (const s of L) {
      const t = clamp(((x - s[0]) * s[4] + (z - s[1]) * s[5]) / s[6], 0, 1) * s[6];
      const d = Math.hypot(x - s[0] - s[4] * t, z - s[1] - s[5] * t);
      const al = fx * s[4] + fz * s[5];
      if (d < best && Math.abs(al) > 0.6) { best = d; res = al < 0 ? -1 : 1; }
    }
    return res;
  }
  // stops: el sentido obligado sale de la calle donde está la señal (el de circulación si es de sentido único;
  // si no, hacia el extremo más cercano, que es donde está el cruce)
  const stops = (town.pois || []).filter(p => p.k === 'stop').map(p => {
    const [x, z] = p.p; let best = null, bd = 4;
    for (const r of town.roads || []) {
      if (!DRIVE.has(r.k) || r.p.length < 2) continue;
      let acc = 0; const segs = [];
      for (let i = 0; i + 1 < r.p.length; i++) { const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1]; segs.push(acc); acc += Math.hypot(bx - ax, bz - az); }
      for (let i = 0; i + 1 < r.p.length; i++) {
        const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1], len = Math.hypot(bx - ax, bz - az); if (len < 0.2) continue;
        const ux = (bx - ax) / len, uz = (bz - az) / len, t = clamp((x - ax) * ux + (z - az) * uz, 0, len);
        const d = Math.hypot(x - ax - ux * t, z - az - uz * t);
        if (d < bd) { bd = d; const sp = segs[i] + t, fwd = r.ow ? true : sp > acc - sp; best = { dx: fwd ? ux : -ux, dz: fwd ? uz : -uz }; }
      }
    }
    if (!best) return null;
    return { x, z, dx: best.dx, dz: best.dz, track: false, minV: 99 };
  }).filter(Boolean);

  // Ayuntamiento: punto de pago (acera libre junto al POI)
  const ayto = (() => {
    const poi = (town.pois || []).filter(p => p.k === 'townhall').sort((a, b) => Math.hypot(a.p[0], a.p[1]) - Math.hypot(b.p[0], b.p[1]))[0] || { p: [19.78, 7.43] };   // el del pueblo (hay otros en el mapa: municipios vecinos)
    const [x0, z0] = poi.p;
    for (let r = 0; r < 30; r += 1) for (let a = 0; a < 6.28; a += 0.3) {
      const x = x0 + Math.cos(a) * r, z = z0 + Math.sin(a) * r;
      if (R.at(x, z) === 1 && collider.clearance(x, z, 3) >= 2) return { x, z };
    }
    return { x: x0 + 6, z: z0 + 6 };
  })();

  // Jefatura de la Policía Local (censo de fachadas: edificio blanco de una planta con cuerpo acristalado hacia
  // la Av. Aljarafe, en el extremo norte de la calle Villanueva del Ariscal). Es la BASE: patrullas aparcadas
  // delante, agentes que entran y salen, las patrullas salen de aquí y vuelven aquí, y el detenido sale por esta
  // puerta. Si el edificio no está en el mapa (recorte), se usa la posición del censo.
  const jefatura = (() => {
    const IDS = ['OV008193', 'OV008190', 'OV008189'];
    let poly = null, cx = -396.3, cz = 469.2;
    for (const id of IDS) { const b = (town.buildings || []).find(o => o.id === id); if (b?.parts?.[0]?.p?.length) { poly = b.parts[0].p; break; } }
    if (poly) { cx = 0; cz = 0; for (const q of poly) { cx += q[0]; cz += q[1]; } cx /= poly.length; cz /= poly.length; }
    // calle de servicio: el carril más cercano
    const ln = nearestLane(cx, cz, 90, 0, 0, false, false);
    const lp = ln ? ln.l.pts[ln.i] : { x: cx + 20, z: cz };
    // puerta: la acera libre más cercana al edificio, del lado de la calle
    let door = null, bd = 1e9;
    for (let r = 3; r < 40; r += 1) {
      for (let a = 0; a < 6.283; a += 0.15) {
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        if (R.at(x, z) !== 1 || collider.clearance(x, z, 3) < 0.8) continue;
        const c = r + Math.hypot(x - lp.x, z - lp.z) * 0.35; if (c < bd) { bd = c; door = { x, z }; }
      }
      if (door && r > bd) break;
    }
    if (!door) door = { x: lp.x, z: lp.z };
    // dos plazas para las patrullas, fuera de la calzada (la plaza de delante) o, si no cabe, junto al bordillo
    const spots = [], hl = ln ? Math.atan2(ln.l.pts[Math.min(ln.i + 1, ln.l.pts.length - 1)].x - lp.x, -(ln.l.pts[Math.min(ln.i + 1, ln.l.pts.length - 1)].z - lp.z)) : 0;
    const okSpot = (x, z, h, road) => {
      if (R.at(x, z) === 3 || (!road && R.at(x, z) === 2) || collider.clearance(x, z, 3) < 1.15) return false;
      if (npc.graph.solids?.box?.(x, z, h, 2.15, 0.95)) return false;
      const fx = Math.sin(h), fz = -Math.cos(h), rx = -fz, rz = fx;
      for (const [o, l] of [[1.9, 0.8], [1.9, -0.8], [-1.9, 0.8], [-1.9, -0.8], [0, 0]]) { const px = x + fx * o + rx * l, pz = z + fz * o + rz * l; if (R.at(px, pz) === 3 || collider.clearance(px, pz, 2) < 0.25) return false; }
      for (const o of spots) if (Math.hypot(o.x - x, o.z - z) < 5.2) return false;
      if (road && nearestLane(x, z, 2.6, 0, 0, true, false)) return false;
      return true;
    };
    for (const road of [false, true]) for (let r = 5; r < 28 && spots.length < 3; r += 1) for (let a = 0; a < 6.283 && spots.length < 3; a += 0.25) {
      const x = door.x + Math.cos(a) * r, z = door.z + Math.sin(a) * r;
      for (const h of [hl, hl + Math.PI / 2]) if (spots.length < 3 && okSpot(x, z, h, road)) spots.push({ x, z, h, road });
    }
    return { x: cx, z: cz, door, spots, lane: ln, inMap: !!poly };
  })();
  ctx.jefatura = jefatura;
  // entradas del pueblo por carretera: carriles que salen de un nodo del borde del término (npc.js: node.border)
  const entradas = (() => {
    const out = [];
    for (const l of RG.lanes) if (l.from?.border && l.len > 25 && l.pts.length > 3 && (l.vmax || 0) >= 8) { const i = Math.min(l.pts.length - 2, 3); out.push({ l, i, x: l.pts[i].x, z: l.pts[i].z }); }
    return out;
  })();

  // ================================================================ modelos: coche patrulla y agente
  function stripeTex() {
    const c = document.createElement('canvas'); c.width = 512; c.height = 48; const g = c.getContext('2d');
    g.fillStyle = '#1d4fd8'; g.fillRect(0, 0, 512, 48);
    g.fillStyle = '#f2f5fa'; for (let i = 0; i < 512; i += 24) { g.fillRect(i, 0, 12, 7); g.fillRect(i + 12, 41, 12, 7); }
    g.fillStyle = '#ffffff'; g.font = 'bold 26px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('POLICÍA LOCAL', 256, 25);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  }
  function glowTex() {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 1, 32, 32, 31);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(120,170,255,0.8)'); gr.addColorStop(1, 'rgba(40,90,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  const STRIPE = new THREE.MeshStandardMaterial({ map: stripeTex(), roughness: 0.45, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2 });
  const GLOW = glowTex();
  const barBase = new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.6 });
  function makePatrolCar() {
    const M = carMaterials(0xf1f3f5);
    const g = makeCar(0xf1f3f5, { materials: M });
    const W = CAR_DIMS.width, sp = g.userData.spec;
    // franja azul con rótulo a ambos lados, pegada a la chapa a media puerta y entre los pasos de rueda (no los
    // cruza); la textura se lee bien (no en espejo) por los dos costados
    if (carBand && g.userData.bodyModel) {
      const ra = g.userData.bodyModel.ra;
      for (const sd of [-1, 1]) g.add(new THREE.Mesh(carBand(g, sd, 0.49, 0.66, sp.rz + ra + 0.05, sp.fz - ra - 0.05, 10), STRIPE));
    } else {
      const sg = new THREE.PlaneGeometry(1.7, 0.15);
      for (const sd of [-1, 1]) { const m = new THREE.Mesh(sg, STRIPE); m.position.set(sd * (W / 2 + 0.012), 0.8, 0.08); m.rotation.y = sd * Math.PI / 2; g.add(m); }
    }
    // capó: banda azul
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.012, 0.7), new THREE.MeshStandardMaterial({ color: 0x1d4fd8, roughness: 0.45 }));
    const BM = g.userData.bodyModel, hy = BM ? BM.top(1.2) + 0.008 : 0.885, ha = BM ? Math.atan2(BM.top(0.85) - BM.top(1.55), 0.7) : 0.08;
    hood.position.set(0, hy, -1.2); hood.rotation.x = ha; g.add(hood);
    // rotativos: base oscura + dos tulipas (izquierda/derecha) + halos aditivos
    // puente de luces sobre el techo, con sus dos patas
    const roofY = (sp?.gh?.roof ?? 1.535) + 0.02, barZ = -((sp?.gh?.a1 ?? 0) + (sp?.gh?.c1 ?? -1.1)) / 2 - 0.15;
    const bar = new THREE.Group(); bar.position.set(0, roofY + 0.07, barZ); g.add(bar);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.06, 0.28), barBase); bar.add(base);
    for (const sd of [-1, 1]) { const ft = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, 0.2), barBase); ft.position.set(sd * 0.48, -0.06, 0); bar.add(ft); }
    const lens = [], glows = [];
    for (const sd of [-1, 1]) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x0b1f55 });
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.22), mat); l.position.set(sd * 0.27, 0.075, 0); bar.add(l); lens.push(mat);
      const sm = new THREE.SpriteMaterial({ map: GLOW, color: 0x4d86ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 });
      const sp = new THREE.Sprite(sm); sp.position.set(sd * 0.3, 0.12, 0); sp.scale.setScalar(1.6); sp.renderOrder = 3; bar.add(sp); glows.push(sp);
    }
    g.userData.police = { lens, glows, mats: M };
    g.traverse(o => { if (o.isMesh) o.castShadow = true; });
    return g;
  }
  function makeAgent() {
    const p = makePerson({ uniform: 'policia', shirt: 0xc8e632, pants: 0x1c2638, hair: 0x2b1d14, skin: 0xc18a62 });
    // gorra azul marino con visera
    let head = null; p.traverse(o => { if (!head && o.isMesh && o.geometry?.parameters?.radius === 0.105) head = o; });
    if (head) {
      const capM = new THREE.MeshStandardMaterial({ color: 0x15213d, roughness: 0.7 });
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.118, 0.07, 14), capM); cap.position.set(0, 0.2, 0); head.parent.add(cap);
      const vis = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.08), capM); vis.position.set(0, 0.17, -0.12); head.parent.add(vis);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.119, 0.119, 0.02, 14), new THREE.MeshStandardMaterial({ color: 0xe8edf5 })); band.position.set(0, 0.18, 0); head.parent.add(band);
    }
    p.visible = false; scene.add(p);
    return p;
  }

  // ================================================================ patrullas
  const MAXPAT = 3;
  const patrols = [];
  for (let i = 0; i < MAXPAT; i++) {
    const mesh = makePatrolCar(); mesh.visible = false; scene.add(mesh);
    patrols.push({ id: i, mesh, x: 0, z: 0, y: 0, h: 0, v: 0, steer: 0, yawRate: 0, pitch: 0, roll: 0, active: false, mode: 'patrulla',
      P: [], k: 0, s: 0, last: null, route: null, planT: 0, planX: 1e9, planZ: 1e9, off: 0, offT: 0, stuck: 0, rev: 0, sees: false, seeT: 0,
      siren: false, multaT: 0, role: 0, hitCD: 0, lostLos: 0, blockT: 0, blockLa: 0, offS: 0, lim: '',
      wf: null, blockRef: null, yieldReq: 0, cors: new Set(), avoid: null });
  }
  // de ronda (sin sirena), a la patrulla la conduce el motor de tráfico de npc.js como a un coche más (respeta
  // cruces, glorietas y calles estrechas, y entra en la resolución de bloqueos); aquí solo se copia su posición
  const TSx = npc.traffic;
  if (TSx?.makeProxy) for (const v of patrols) v.drv = TSx.makeProxy(v);
  const agent = makeAgent();
  const pp = { x: 0, z: 0, vx: 0, vz: 0, speed: 0, car: false, fx: 0, fz: -1 };
  function readPlayer() {
    const c = ps.car; pp.car = ps.mode === 'coche';
    if (pp.car) { pp.x = c.x; pp.z = c.z; pp.fx = Math.sin(c.heading); pp.fz = -Math.cos(c.heading); pp.vx = pp.fx * c.speed; pp.vz = pp.fz * c.speed; pp.speed = Math.abs(c.speed); }
    else { pp.x = ps.x; pp.z = ps.z; pp.fx = Math.sin(ps.heading); pp.fz = -Math.cos(ps.heading); pp.vx = pp.fx * ps.speed; pp.vz = pp.fz * ps.speed; pp.speed = ps.speed; }
  }
  const _dir = new THREE.Vector3();
  function onCamera(x, z, margin = 0) {
    const dx = x - camera.position.x, dz = z - camera.position.z, d = Math.hypot(dx, dz) || 1;
    camera.getWorldDirection(_dir); const fl = Math.hypot(_dir.x, _dir.z) || 1;
    return (dx * _dir.x + dz * _dir.z) / (d * fl) > 0.35 - margin && d < 300;
  }

  // ---- ruta (polilínea con longitud acumulada; cada punto sabe a qué carril pertenece)
  function push(v, x, z, lane) {
    const P = v.P, l = P[P.length - 1]; let s = 0;
    if (l) { const d = Math.hypot(x - l.x, z - l.z); if (d < 0.05) return; s = l.s + d; }
    P.push({ x, z, s, lane });
  }
  function pathReset(v, lane, i) {
    v.P = []; v.k = 0; v.s = 0; v.route = null;
    push(v, v.x, v.z, lane);
    for (let j = i; j < lane.pts.length; j++) push(v, lane.pts[j].x, lane.pts[j].z, lane);
    v.last = lane;
  }
  function pathAppend(v, lane) {
    const a = v.P[v.P.length - 1], b = lane.pts[0], d0 = v.last.d1, d1 = lane.d0;
    const dist = Math.hypot(b.x - a.x, b.z - a.z), k = dist * 0.42;
    const c1x = a.x + d0.x * k, c1z = a.z + d0.z * k, c2x = b.x - d1.x * k, c2z = b.z - d1.z * k;
    const n = Math.max(2, Math.ceil(dist / 1.5));
    for (let i = 1; i < n; i++) {
      const t = i / n, u = 1 - t;
      push(v, u * u * u * a.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * b.x, u * u * u * a.z + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * b.z, lane);
    }
    for (const p of lane.pts) push(v, p.x, p.z, lane);
    v.last = lane;
  }
  function pathExtend(v, chase) {
    const P = v.P;
    while (P[P.length - 1].s - v.s < 70) {
      if (v.route) { if (!v.route.length) break; pathAppend(v, v.route.shift()); continue; }
      const li = idx.get(v.last); let nx = chase ? nextA[li] : nextF[li]; if (!nx.length) break;
      if (v.avoid) { const f = nx.filter(o => lanes[o] !== v.avoid); if (f.length) nx = f; v.avoid = null; }
      const straight = nx.filter(o => lanes[o].d0.x * v.last.d1.x + lanes[o].d0.z * v.last.d1.z > 0.7);
      pathAppend(v, lanes[straight.length && Math.random() < 0.5 ? pick(straight) : pick(nx)]);
    }
    let cut = 0; while (cut < v.k - 1 && P[cut + 1].s < v.s - 8) cut++;
    if (cut > 0) { P.splice(0, cut); v.k -= cut; }
  }
  // ceder y cambiar de camino (tras dejar pasar a alguien en un bloqueo): otra salida en el próximo cruce
  function reroll(v) {
    const cur = v.P[Math.min(v.k + 1, v.P.length - 1)]?.lane; if (!cur || cur.rev) return;
    let end = v.P.length - 1; while (end > v.k + 1 && v.P[end].lane !== cur) end--;
    v.avoid = v.P[end + 1]?.lane || null;
    v.P.length = end + 1; v.last = cur; v.route = null;
    pathExtend(v, false);
  }
  // pasillos estrechos (reserva por sentido, compartida con el tráfico de npc.js)
  function corLeaveAll(v) { for (const c of [...v.cors]) npc.traffic?.corLeave?.(c, v); v.cors.clear(); }
  const _cs = new Set();
  function corridors(v) {
    const TS = npc.traffic; if (!TS?.laneEnter) return Infinity;
    _cs.clear(); let stopAt = Infinity;
    for (let i = Math.max(0, v.k - 1); i < v.P.length; i++) {
      const p = v.P[i], ds = p.s - v.s; if (ds > 35) break;
      const l = p.lane; if (!l?.cl || l.rev) continue;
      for (let q = 0; q < l.cl.length; q += 2) _cs.add(l.cl[q]);
      if (stopAt < Infinity || TS.laneIn(l, v)) continue;
      if (!TS.laneEnter(l, v, v.siren || ds < 3.5)) stopAt = ds;
    }
    for (const c of [...v.cors]) if (!_cs.has(c)) TS.corLeave(c, v);
    return stopAt;
  }
  const _a = { x: 0, z: 0, dx: 0, dz: 0 }, _b = { x: 0, z: 0, dx: 0, dz: 0 };
  function pointAt(v, s, out) {
    const P = v.P; let i = Math.max(0, v.k);
    while (i < P.length - 2 && P[i + 1].s < s) i++;
    const a = P[i], b = P[Math.min(i + 1, P.length - 1)], L = b.s - a.s || 1, t = clamp((s - a.s) / L, 0, 1);
    out.x = a.x + (b.x - a.x) * t; out.z = a.z + (b.z - a.z) * t; out.dx = (b.x - a.x) / L; out.dz = (b.z - a.z) / L;
    return out;
  }
  // replanificar hacia (tx,tz): se conserva el carril actual y se calcula la ruta más corta (con sirena,
  // también a contramano por las calles de sentido único)
  function plan(v, tx, tz, rev = true) {
    v.planT = 0.9 + Math.random() * 0.3; v.planX = tx; v.planZ = tz;
    const goal = nearestLane(tx, tz, 45, 0, 0, rev, false); if (!goal) return false;
    let cur = v.P[Math.min(v.k + 1, v.P.length - 1)]?.lane;
    if (!cur || !v.P[v.k] || Math.hypot(v.P[v.k].x - v.x, v.P[v.k].z - v.z) > 12 || (!rev && cur.rev)) {      // fuera de la ruta: volver al carril más cercano
      const n = nearestLane(v.x, v.z, 30, Math.sin(v.h), -Math.cos(v.h), rev); if (!n) return false;
      pathReset(v, n.l, Math.min(n.i + 1, n.l.pts.length - 1)); cur = n.l;
    }
    // recortar la ruta al final del carril actual
    let end = v.P.length - 1; while (end > v.k + 1 && v.P[end].lane !== cur) end--;
    v.P.length = end + 1; v.last = cur;
    if (goal.l === cur) {
      // ¿el objetivo está por delante en este mismo carril?
      const gp = goal.l.pts[goal.i]; let ahead = false;
      for (let j = v.k; j < v.P.length; j++) if (Math.hypot(v.P[j].x - gp.x, v.P[j].z - gp.z) < 3.5) { ahead = true; break; }
      if (ahead) { v.route = []; return true; }
    }
    const r = route(cur, goal.l, rev);
    v.route = r || null;
    return !!r;
  }
  // ---- base: aparcar en la Jefatura, salir de ella y volver
  function freeK(self) {
    const n = Math.max(1, jefatura.spots.length);
    for (let k = 0; k < n; k++) if (!patrols.some(o => o !== self && o.active && o.mode === 'base' && o.baseK === k)) return k;
    return 0;
  }
  function baseSpot(k) { return jefatura.spots[k] || { x: jefatura.door.x + 3 * k, z: jefatura.door.z, h: 0 }; }
  function parkAtBase(v, k = freeK(v)) {
    const sp = baseSpot(k);
    corLeaveAll(v); if (v.drv?.active) TSx.proxyOff(v.drv);
    Object.assign(v, { x: sp.x, z: sp.z, h: sp.h, v: 0, active: true, mode: 'base', siren: false, lights: false, aviso: null, vuelta: false, salida: false, route: null, baseK: k, stuck: 0, rev: 0, multaT: 0, offT: 0, P: [], k: 0, s: 0, needPath: true });
    v.y = terrain.height(sp.x, sp.z);
    return v;
  }
  function placeOnLane(v, l, i) {
    const p = l.pts[i], q = l.pts[Math.min(i + 1, l.pts.length - 1)];
    corLeaveAll(v); TSx?.proxyOff?.(v.drv);
    Object.assign(v, { x: p.x, z: p.z, h: Math.atan2(q.x - p.x, -(q.z - p.z)), v: 5, active: true, mode: 'patrulla', stuck: 0, rev: 0, off: 0, offT: 0, multaT: 0, sees: false, yieldReq: 0, wf: null, vuelta: false, salida: false });
    v.y = terrain.height(v.x, v.z);
    pathReset(v, l, Math.min(i + 1, l.pts.length - 1)); pathExtend(v, false);
    v.mesh.visible = true;
  }
  // una patrulla de la base sale a la calle. Con aviso urgente y la Jefatura muy lejos del sitio, el refuerzo es
  // el que entraba al pueblo por carretera (aparece en una entrada del término, fuera de la vista, y viene)
  function salir(v, urgent, tx = pp.x, tz = pp.z) {
    const dJ = Math.hypot(jefatura.x - tx, jefatura.z - tz);
    if (urgent && entradas.length && dJ > 450 && !onCamera(v.x, v.z, 0.2)) {
      let best = null, bd = 1e9;
      for (const e of entradas) {
        const d = Math.hypot(e.x - tx, e.z - tz); if (d < 110 || d > bd || d > dJ - 200 || onCamera(e.x, e.z, 0.15)) continue;
        if (npc.vehicles.some(o => o.active && Math.hypot(o.x - e.x, o.z - e.z) < 12 + o.halfL)) continue;
        if (patrols.some(o => o !== v && o.active && Math.hypot(o.x - e.x, o.z - e.z) < 20)) continue;
        bd = d; best = e;
      }
      if (best) { placeOnLane(v, best.l, best.i); v.desde = 'entrada'; stats.desdeEntrada = (stats.desdeEntrada || 0) + 1; return true; }
    }
    const n = nearestLane(v.x, v.z, 45, Math.sin(v.h), -Math.cos(v.h), true, false); if (!n) return false;
    v.mode = 'patrulla'; v.desde = 'jefatura'; v.vuelta = false; corLeaveAll(v);
    pathReset(v, n.l, Math.min(n.i + 1, n.l.pts.length - 1)); v.salida = true; v.needPath = false; v.v = 0;
    stats.salidas = (stats.salidas || 0) + 1;
    return true;
  }
  function vueltaDrive(v, dt) {
    const k = v.baseK ?? freeK(v), sp = baseSpot(k), d = Math.hypot(v.x - sp.x, v.z - sp.z);
    if (d < 10 || (!onCamera(v.x, v.z, 0.2) && Math.hypot(v.x - pp.x, v.z - pp.z) > 260)) { parkAtBase(v, freeK(v)); stats.vueltas = (stats.vueltas || 0) + 1; return; }
    if (v.drv?.active) TSx.proxyOff(v.drv);
    if (v.needPath) { v.needPath = false; const n = nearestLane(v.x, v.z, 30, Math.sin(v.h), -Math.cos(v.h), false); if (n) pathReset(v, n.l, Math.min(n.i + 1, n.l.pts.length - 1)); v.route = null; v.planT = 0; }
    v.planT -= dt;
    if (v.planT <= 0 && (!v.route || v.P[v.P.length - 1].s - v.s < 10)) { if (!plan(v, sp.x, sp.z, false)) v.planT = 2; }
    else if (v.planT <= 0) v.planT = 0.8;
    drive(v, dt, false, null, 0.9);
  }
  function spawnPatrol(v, minD, maxD, any) {
    const it = RG.buckets.sample(pp.x, pp.z, minD, maxD, Math.random, q => q.lane.pts[q.i], (q, d, tries) => {
      const p = q.lane.pts[q.i];
      if (!any && onCamera(p.x, p.z, 0.15)) return false;             // nunca aparece a la vista
      for (const o of patrols) if (o !== v && o.active && Math.hypot(o.x - p.x, o.z - p.z) < 25) return false;
      for (const o of npc.vehicles) if (o.active && Math.hypot(o.x - p.x, o.z - p.z) < 12 + o.halfL) return false;
      // toda la huella libre: nada de aparecer metida en un edificio, una tapia o encima de alguien
      const q2 = q.lane.pts[q.i + 1], h = Math.atan2(q2.x - p.x, -(q2.z - p.z));
      if (npc.graph.solids?.box(p.x, p.z, h, 2.05, 0.9)) return false;
      if (npc.traffic?.pen && npc.traffic.pen(p.x, p.z, h, 2.5, 1.1, v) > 0) return false;
      return true;
    }, 60);
    if (!it) return false;
    const l = it.lane, p = l.pts[it.i], q = l.pts[it.i + 1];
    v.x = p.x; v.z = p.z; v.h = Math.atan2(q.x - p.x, -(q.z - p.z)); v.v = 5; v.y = terrain.height(v.x, v.z);
    corLeaveAll(v); TSx?.proxyOff?.(v.drv);
    v.active = true; v.mode = 'patrulla'; v.stuck = 0; v.rev = 0; v.off = v.offT = 0; v.multaT = 0; v.sees = false; v.yieldReq = 0; v.wf = null; v.vuelta = false; v.salida = false;
    pathReset(v, l, it.i + 1); pathExtend(v, false);
    v.mesh.visible = true;
    return true;
  }

  // ---- movimiento de una patrulla
  const probe = { x: 0, z: 0 };
  const CIRC = [-1.3, 0, 1.3];
  function drive(v, dt, chase, direct, slow = 1) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h);
    const P = v.P;
    while (v.k < P.length - 2) {
      const a = P[v.k], b = P[v.k + 1], ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
      const t = ((v.x - a.x) * ex + (v.z - a.z) * ez) / L2;
      if (t > 1) v.k++; else { v.s = a.s + clamp(t, 0, 1) * Math.sqrt(L2); break; }
    }
    pathExtend(v, chase);
    const lvl = nivel();
    const vmax = (chase ? Math.min(20, 12.5 + 1.5 * lvl) : 8.3) * slow;
    let vt = vmax, tx, tz; v.lim = '';
    if (direct) {
      tx = direct.x; tz = direct.z;
      const d = Math.hypot(tx - v.x, tz - v.z);
      vt = clamp(direct.v + (d - direct.stop) * 0.9, 0, vmax);
    } else {
      // curvas por delante
      pointAt(v, v.s + 4, _a); pointAt(v, v.s + 4 + Math.max(8, v.v * 1.7), _b);
      const turn = Math.acos(clamp(_a.dx * _b.dx + _a.dz * _b.dz, -1, 1));
      const turnNow = Math.acos(clamp(fx * _a.dx + fz * _a.dz, -1, 1));
      const vc = lerp(vt, chase ? 5.2 : 3.8, clamp(Math.max(turn, turnNow) / 1.1, 0, 1)); if (vc < vt) { vt = vc; v.lim = 'curva'; }
      const rem = P[P.length - 1].s - v.s;
      const vf = Math.sqrt(2 * 5 * Math.max(0, rem - 2)); if (vf < vt) { vt = vf; v.lim = 'fin'; }
      const Ld = 3.2 + Math.abs(v.v) * 0.5;
      pointAt(v, v.s + Ld, _a);
      tx = _a.x + _a.dz * v.off; tz = _a.z - _a.dx * v.off;
    }
    // obstáculos por delante: tráfico, peatones y el jugador (la patrulla no atropella a nadie ni se mete en
    // otro coche). Con la sirena, los coches se arriman a la derecha y la patrulla pasa por el hueco que dejan.
    let blocker = 0;
    const look = 6 + Math.abs(v.v) * 1.3;
    const check = (ox, oz, r, isCar, ov, down, onc, ref) => {
      const dx = ox - v.x, dz = oz - v.z, lo = dx * fx + dz * fz; if (lo < 1 || lo > look + 3) return;
      // lateral respecto a la trayectoria prevista (con el desplazamiento que lleve)
      pointAt(v, v.s + lo, _b);
      const lc = (ox - _b.x) * _b.dz - (oz - _b.z) * _b.dx;
      if (Math.abs(lc - v.off) > 1.0 + r) return;
      const gap = lo - 2.1 - r - (isCar ? 1.2 : 1.8);
      const va = Math.sqrt(2 * 4 * Math.max(0, gap)) + (isCar ? Math.max(0, ov) * 0.4 : 0);
      if (va < vt) { vt = va; v.lim = isCar ? 'coche' : 'peaton'; blocker = down ? 2 : 1; v.blockLa = lc; v.blockR = r; v.blockLo = lo; v.blockOnc = !!onc; v.blockRef = ref || null; }
    };
    for (const o of npc.vehicles) {
      if (!o.active || (o.x - v.x) ** 2 + (o.z - v.z) ** 2 > 1600) continue;
      const ofx = Math.sin(o.h), ofz = -Math.cos(o.h), k = Math.max(0, o.halfL - o.halfW), al = ofx * fx + ofz * fz, ov = o.v * al, onc = al < -0.5;
      check(o.x, o.z, o.halfW, true, ov, false, onc, o);
      if (k > 0.3) { check(o.x + ofx * k, o.z + ofz * k, o.halfW, true, ov, false, onc, o); check(o.x - ofx * k, o.z - ofz * k, o.halfW, true, ov, false, onc, o); }
    }
    for (const p of npc.pedestrians) if (p.active && p.state !== 'sit' && (p.x - v.x) ** 2 + (p.z - v.z) ** 2 < 400) check(p.x, p.z, p.state === 'down' ? 0.9 : 0.4, false, 0, p.state === 'down');
    if (!direct) check(pp.x, pp.z, pp.car ? 1 : 0.4, pp.car, pp.speed);
    for (const o of patrols) if (o !== v && o.active && (o.x - v.x) ** 2 + (o.z - v.z) ** 2 < 400) check(o.x, o.z, 0.9, true, o.v, false, false, o);
    // calle estrecha (pasillo) ocupada en sentido contrario: esperar antes de la boca
    if (!direct) { const cs = corridors(v); if (cs < Infinity) { const va = Math.sqrt(2 * 4 * Math.max(0, cs - 2.6)); if (va < vt) { vt = va; v.lim = 'estrecha'; } } }
    // ronda tranquila (sin sirena): en los cruces cede a quien esté cruzando o a punto de llegar (el tráfico de
    // npc.js no espera a una patrulla parada, así que nunca se esperan los dos)
    if (!direct && !chase) {
      const cur = v.P[Math.min(v.k + 1, v.P.length - 1)]?.lane; let sJ = -1, node = null;
      for (let i = v.k + 1; i < v.P.length; i++) { const p = v.P[i]; if (p.s - v.s > 16) break; if (p.lane !== cur) { sJ = v.P[i - 1].s; node = p.lane?.from; break; } }
      let busy = false;
      if (node && (node.deg || node.edges?.length || 0) >= 3 && sJ - v.s > 0.5) {
        for (const o of npc.vehicles) {
          if (!o.active || o.mode === 'parked' || o.mode === 'deliver' || o.mode === 'bus') continue;
          const dx = node.x - o.x, dz = node.z - o.z, d = Math.hypot(dx, dz);
          if (d < 8.5 || (d < 32 && o.v > 1 && (dx * Math.sin(o.h) - dz * Math.cos(o.h)) / (d || 1) > 0.5 && d / o.v < 4)) { busy = true; break; }
        }
      }
      v.jWait = busy ? (v.jWait || 0) + dt : 0;
      if (busy && v.jWait < 10) { const va = Math.sqrt(2 * 4 * Math.max(0, sJ - v.s - 3.2)); if (va < vt) { vt = va; v.lim = 'cruce'; } }
    }
    v.blockT = blocker && Math.abs(v.v) < 2 ? v.blockT + dt : blocker ? v.blockT : 0;
    // para el grafo de esperas de npc.js (bloqueos mutuos): a quién espero
    v.wf = blocker && Math.abs(v.v) < 0.5 ? v.blockRef : null;
    // el autobús de línea de frente (o saliendo de la parada): la patrulla sin sirena le cede el paso
    if (!chase && blocker && v.blockRef?.line && (v.blockOnc || v.blockRef.mode === 'unpark') && v.blockT > 1 && v.yieldReq <= 0) v.yieldReq = 5;
    // rodear: por el hueco que queda junto al obstáculo (el otro carril o, con la sirena, la acera),
    // nunca contra un muro; el veto de solapes de npc.js impide meterse en otro coche
    if (blocker && v.offT === 0 && !direct && (blocker === 2 || v.blockT > (chase ? 0.5 : 3))) {
      const need = (v.blockR || 0.9) + 0.95 + 0.45, lc = v.blockLa || 0;
      const side = lc <= 0 ? [lc + need, lc - need] : [lc - need, lc + need];
      for (const cand of side) {
        if (Math.abs(cand) > 3.6) continue;
        let ok = true;
        for (const t of [Math.max(3, (v.blockLo || 8) - 4), (v.blockLo || 8), (v.blockLo || 8) + 5]) {
          pointAt(v, v.s + t, _b); const x = _b.x + _b.dz * cand, z = _b.z - _b.dx * cand, c = R.at(x, z);
          probe.x = x; probe.z = z;
          if ((c !== 2 && !(chase && c === 1)) || collider.resolve(probe, 1.0)) { ok = false; break; }
        }
        if (ok) { v.offT = cand; v.offS = v.s + (v.blockLo || 8) + 10; break; }
      }
    }
    if (v.offT !== 0 && v.s > v.offS) v.offT = 0;
    v.off += clamp(v.offT - v.off, -dt * 2, dt * 2);
    if (blocker && v.offT !== 0 && Math.abs(v.off - v.offT) < 0.3) vt = Math.max(vt, chase ? 3.5 : 2.5);
    // ceder (bloqueo mutuo detectado por npc.js, o un autobús de frente): recular un poco, esperar y cambiar de camino
    if (v.yieldReq > 0 && !chase) {
      v.yieldReq -= dt; v.offT = 0;
      vt = v.yieldReq > 3 ? -2.2 : 0; v.lim = 'cede';
      if (v.yieldReq <= 0) { v.yieldReq = 0; reroll(v); v.stuck = 0; v.blockT = 0; }
    } else if (v.rev > 0) { v.rev -= dt; vt = -3; v.lim = 'atras'; }
    else {
      v.stuck = Math.abs(v.v) < 0.4 && vt > 1 ? v.stuck + dt : Math.max(0, v.stuck - dt);
      if (v.stuck > 2.5) { v.stuck = 0; v.rev = 1.4; v.planT = 0; }
      // un coche parado delante que no se aparta (calle estrecha, de frente): dejarle sitio
      if (v.blockT > 6 && v.lim === 'coche' && v.blockOnc) { v.blockT = 0; v.rev = 1.8; v.planT = 0; }
    }
    // aceleración y dirección (persecución pura)
    const acc = vt > v.v ? (chase ? 5 : 2.5) : -Math.min(10, (v.v - vt) * 3 + 2);
    v.braking = acc < -1.5;
    v.v = clamp(v.v + acc * dt, -4, vmax);
    if (Math.abs(vt) < 0.05 && Math.abs(v.v) < 0.2) v.v = 0;
    const want = Math.atan2(tx - v.x, -(tz - v.z)); let err = wrap(want - v.h);
    if (v.v < 0) err = -err * 0.6;
    const dist = Math.hypot(tx - v.x, tz - v.z) || 1;
    const kappa = clamp(2 * Math.sin(err) / Math.max(dist, 2.5), -1 / 4.4, 1 / 4.4);
    v.yawRate += (v.v * kappa - v.yawRate) * Math.min(1, dt * 8);
    v.steer = Math.atan(kappa * CAR_DIMS.wheelBase) * Math.sign(v.v || 1);
    const ox = v.x, oz = v.z;
    // espacio compartido con el tráfico (npc.js): no meterse en otro coche, en un peatón ni en el jugador
    const nh = wrap(v.h + v.yawRate * dt), nx = v.x + Math.sin(nh) * v.v * dt, nz = v.z - Math.cos(nh) * v.v * dt;
    const TS = npc.traffic;
    if (TS && Math.abs(v.v) > 0.01) {
      const pa = TS.pen(nx, nz, nh, 2.05, 0.9, v);
      if (pa > 0 && pa > TS.pen(v.x, v.z, v.h, 2.05, 0.9, v) + 1e-3) { v.v = 0; v.yawRate = 0; v.vetoT = (v.vetoT || 0) + dt; return; }
    }
    v.vetoT = 0;
    const oh = v.h;
    v.h = nh; v.x = nx; v.z = nz;
    // muros: tres círculos a lo largo de la carrocería
    let hit = false;
    for (let it = 0; it < 2; it++) for (const o of CIRC) {
      const cx = v.x + Math.sin(v.h) * o, cz = v.z - Math.cos(v.h) * o;
      probe.x = cx; probe.z = cz;
      if (collider.resolve(probe, 0.92)) { v.x += probe.x - cx; v.z += probe.z - cz; hit = true; }
    }
    if (hit) v.v *= Math.exp(-dt * 3);
    // ninguna parte de la carrocería dentro de un edificio (polígonos reales, como el tráfico de npc.js)
    const SXp = npc.graph.solids;
    const fhN = SXp ? SXp.box(v.x, v.z, v.h, 2.05, 0.9) : 0;
    if (R.at(v.x, v.z) === 3 || collider.crosses(ox, oz, v.x, v.z) || (fhN && !(SXp.box(ox, oz, oh, 2.05, 0.9) > fhN))) { v.x = ox; v.z = oz; v.h = oh; v.v *= 0.5; v.yawRate = 0; v.stuck += dt; }
    // fuera de la ruta (tras un empujón): replanificar
    if (!direct && dist > 22) v.planT = 0;
  }

  // ---- colisiones patrulla ↔ jugador / tráfico (círculos)
  const PC = [[1.38, 0.86], [0.45, 0.9], [-0.45, 0.9], [-1.38, 0.86]];
  function separate(v, dt) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h);
    // coche del jugador (aunque esté aparcado)
    const c = ps.car;
    if ((c.x - v.x) ** 2 + (c.z - v.z) ** 2 < 36) {
      const cfx = Math.sin(c.heading), cfz = -Math.cos(c.heading);
      let px = 0, pz = 0, n = 0;
      for (const [o1, r1] of PC) for (const [o2, r2] of PC) {
        const ax = v.x + fx * o1, az = v.z + fz * o1, bx = c.x + cfx * o2, bz = c.z + cfz * o2;
        const dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz), m = r1 + r2;
        if (d < m && d > 1e-4) { px += dx / d * (m - d); pz += dz / d * (m - d); n++; }
      }
      if (n) {
        const l = Math.hypot(px, pz) || 1, nx = px / l, nz = pz / l, depth = Math.min(l / n, 1.2);
        const vin = (fx * v.v) * nx + (fz * v.v) * nz, pin = -((cfx * c.speed) * nx + (cfz * c.speed) * nz);   // velocidades hacia el otro
        const closing = vin + pin;
        c.x += nx * depth * 0.4; c.z += nz * depth * 0.4; v.x -= nx * depth * 0.6; v.z -= nz * depth * 0.6;
        if (pin > 3.5 && pin > vin && pp.car && v.hitCD <= 0) { v.hitCD = 3; infraction('embestir', c.x, c.z, v); }
        if (Math.abs(closing) > 0.5) { v.v *= 0.5; if (ps.mode === 'coche') c.speed *= 0.8; }
      }
    }
    // jugador a pie: se le aparta
    if (!pp.car) {
      const dx = ps.x - v.x, dz = ps.z - v.z, lo = dx * fx + dz * fz, la = dx * -fz + dz * fx, hl = 2.4, hw = 1.25;
      if (Math.abs(lo) < hl && Math.abs(la) < hw) {
        if (hl - Math.abs(lo) < hw - Math.abs(la)) { const k = Math.sign(lo || 1) * hl - lo; ps.x += fx * k; ps.z += fz * k; }
        else { const k = Math.sign(la || 1) * hw - la; ps.x += -fz * k; ps.z += fx * k; }
      }
    }
    // tráfico: nunca se empuja a un coche del pueblo (el tráfico cede el paso a la sirena por sí mismo, ver
    // npc.js). Si por lo que sea quedan en contacto, es la patrulla la que se separa (si no la mete en un muro).
    for (const o of npc.vehicles) {
      if (!o.active || (o.x - v.x) ** 2 + (o.z - v.z) ** 2 > (o.halfL + 2.6) ** 2) continue;
      const ofx = Math.sin(o.h), ofz = -Math.cos(o.h);
      let m = 1e9, nx = 0, nz = 0;
      const dx = o.x - v.x, dz = o.z - v.z;
      for (let k = 0; k < 4; k++) {
        const ux = k === 0 ? fx : k === 1 ? -fz : k === 2 ? ofx : -ofz, uz = k === 0 ? fz : k === 1 ? fx : k === 2 ? ofz : ofx;
        const ra = 2.05 * Math.abs(fx * ux + fz * uz) + 0.9 * Math.abs(-fz * ux + fx * uz);
        const rb = o.halfL * Math.abs(ofx * ux + ofz * uz) + o.halfW * Math.abs(-ofz * ux + ofx * uz);
        const pr = dx * ux + dz * uz, ov = ra + rb - Math.abs(pr);
        if (ov < m) { m = ov; const sg = pr >= 0 ? 1 : -1; nx = ux * sg; nz = uz * sg; }
      }
      if (m > 0) {
        const depth = Math.min(m, 1.2), tx = v.x - nx * depth, tz = v.z - nz * depth;
        if (R.at(tx, tz) !== 3 && !collider.crosses(v.x, v.z, tx, tz) && !npc.graph.solids?.box(tx, tz, v.h, 2.05, 0.9)) { v.x = tx; v.z = tz; }
        v.v *= Math.exp(-dt * 4);
      }
    }
    // entre patrullas
    for (const o of patrols) if (o.id > v.id && o.active) {
      const dx = o.x - v.x, dz = o.z - v.z, d = Math.hypot(dx, dz);
      if (d < 2.6 && d > 1e-3) { const k = (2.6 - d) / d * 0.5; v.x -= dx * k; v.z -= dz * k; o.x += dx * k; o.z += dz * k; }
    }
    v.hitCD -= dt;
  }

  // ---- dibujo
  const _e = new THREE.Euler();
  function render(v, dt, night) {
    const g = v.mesh; if (!v.active) { g.visible = false; return; }
    if (v.mode === 'base') {            // aparcada en la Jefatura: quieta; de lejos ni se dibuja
      g.visible = Math.hypot(v.x - camera.position.x, v.z - camera.position.z) < 450;
      if (!g.visible || v.baseDrawn === v.baseK + ':' + v.x) return;
      v.baseDrawn = v.baseK + ':' + v.x;
    } else { g.visible = true; v.baseDrawn = null; }
    // sombras según la distancia (src/lod.js: shadowFar; un coche es grande: el doble)
    { const dc = Math.hypot(v.x - camera.position.x, v.z - camera.position.z), sh = dc < (ctx.lod?.shadowFar ?? 90) * 2;
      if (v.shadowOn !== sh) { v.shadowOn = sh; g.traverse(o => { if (o.isMesh) { if (o.userData.cs0 === undefined) o.userData.cs0 = o.castShadow; o.castShadow = sh && o.userData.cs0; } }); }
      if (dc > 650) { g.visible = false; return; } }
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), rx = -fz, rz = fx, hb = 1.3, hw = 0.7;
    const hF = terrain.height(v.x + fx * hb, v.z + fz * hb), hB = terrain.height(v.x - fx * hb, v.z - fz * hb);
    const hR = terrain.height(v.x + rx * hw, v.z + rz * hw), hL = terrain.height(v.x - rx * hw, v.z - rz * hw);
    const gy = (hF + hB + hR + hL) / 4;
    v.y += (gy - v.y) * Math.min(1, dt * 12); if (Math.abs(gy - v.y) > 0.5) v.y = gy;
    v.pitch += (Math.atan2(hF - hB, 2 * hb) - v.pitch) * Math.min(1, dt * 10);
    v.roll += (Math.atan2(hR - hL, 2 * hw) + clamp(v.v * v.yawRate, -8, 8) * 0.006 - v.roll) * Math.min(1, dt * 6);
    g.position.set(v.x, v.y, v.z); _e.set(v.pitch, -v.h, -v.roll, 'YXZ'); g.rotation.copy(_e);
    animateCar(g, v.steer, -(v.v * dt) / CAR_DIMS.wheelR, v.braking, v.v < -0.2);
    const u = g.userData.police;
    u.mats.head.emissiveIntensity = 0.3 + 3.2 * clamp((night - 0.25) / 0.5, 0, 1);
    // rotativos: destellos alternos (patrón doble) con la sirena; apagados de ronda
    const on = v.siren || v.lights || v.mode === 'multa' || v.mode === 'aparcada';
    const ph = (now * 2.6 + v.id * 0.37) % 1;
    for (let s = 0; s < 2; s++) {
      const half = s === 0 ? ph < 0.5 : ph >= 0.5, q = (ph % 0.5) / 0.5;
      const flash = on && half && (q < 0.22 || (q > 0.36 && q < 0.58));
      u.lens[s].color.setHex(flash ? 0x9cc0ff : on ? 0x123a9a : 0x0b1f55);
      const sp = u.glows[s]; sp.material.opacity = flash ? 0.95 : 0;
      sp.scale.setScalar(flash ? 1.4 + 3.2 * night : 1);
    }
  }

  // ================================================================ control de carretera
  // Con lío ≥ 2 y huyendo en coche a la vista, la central monta un control por delante: dos patrullas cruzadas
  // en V sobre la calzada (fuera de cámara, ~130–190 m más allá por el carril que lleva el jugador; con
  // preferencia por las salidas del pueblo) y dos agentes a pie a los lados dando el alto. Si paras cerca, te
  // multan/detienen como en una persecución; si lo embistes, es «embestir a la patrulla». Se recoge al pasarlo,
  // al acabar el lío o a los dos minutos. (El tráfico de npc.js aún no lo ve como obstáculo: ver informe.)
  const controles = [];          // los dos coches (para choques: player.js los suma a otherVehicles)
  const ctrl = { on: false, x: 0, z: 0, fx: 0, fz: 0, t: 0, cd: 20, cars: [], agents: [], passed: false };
  for (let i = 0; i < 2; i++) {
    const mesh = makePatrolCar(); mesh.visible = false; scene.add(mesh);
    const c = { id: 10 + i, mesh, x: 0, z: 0, y: 0, h: 0, v: 0, steer: 0, yawRate: 0, pitch: 0, roll: 0, active: false, mode: 'aparcada', type: 'patrol', tp: { patrol: true }, halfL: CAR_DIMS.length / 2, halfW: CAR_DIMS.width / 2, lights: true, siren: false, control: true };
    ctrl.cars.push(c); controles.push(c);
    const ag = makeAgent(); ctrl.agents.push(ag);
  }
  function followLane(l, i, dist) {
    // avanza dist metros por el carril (y los siguientes, los más rectos), devuelve el punto y el rumbo
    let acc = 0, guard = 0;
    for (;;) {
      if (++guard > 400) return null;
      if (i >= l.pts.length - 1) {
        if (!l.next?.length) return null;
        const d1 = l.d1 || { x: 0, z: 0 }; let best = l.next[0], bd = -9;
        for (const o of l.next) { const al = (o.d0?.x || 0) * d1.x + (o.d0?.z || 0) * d1.z; if (al > bd) { bd = al; best = o; } }
        l = best; i = 0; continue;
      }
      const a = l.pts[i], b = l.pts[i + 1], sl = Math.hypot(b.x - a.x, b.z - a.z);
      if (acc + sl >= dist) { const k = (dist - acc) / (sl || 1); return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, fx: (b.x - a.x) / (sl || 1), fz: (b.z - a.z) / (sl || 1), l }; }
      acc += sl; i++;
    }
  }
  function tryControl() {
    if (pp.speed < 8) return false;
    const n0 = nearestLane(pp.x, pp.z, 25, pp.fx, pp.fz, false, false); if (!n0) return false;
    let best = null, bs = -1e9;
    for (const D of [130, 150, 170, 190]) {
      const q = followLane(n0.l, n0.i, D); if (!q) continue;
      if (onCamera(q.x, q.z, 0.1) && Math.hypot(q.x - pp.x, q.z - pp.z) < 160) continue;
      if (R.at(q.x, q.z) !== 2) continue;
      // anchura de la calzada a cada lado (para cruzar los coches sin meterlos en una tapia)
      const rx = -q.fz, rz = q.fx; let wl = 0, wr = 0;
      for (let k = 0.5; k < 6; k += 0.5) { if (!wr && (R.at(q.x + rx * k, q.z + rz * k) !== 2 || collider.clearance(q.x + rx * k, q.z + rz * k, 1.5) < 0.6)) wr = k; if (!wl && (R.at(q.x - rx * k, q.z - rz * k) !== 2 || collider.clearance(q.x - rx * k, q.z - rz * k, 1.5) < 0.6)) wl = k; }
      wl = wl || 6; wr = wr || 6;
      if (wl + wr < 5) continue;
      const sc = (casco(q.x, q.z) ? 0 : 40) + Math.min(wl + wr, 9) - Math.abs(D - 160) * 0.05;
      if (sc > bs) { bs = sc; best = { ...q, wl, wr }; }
    }
    if (!best) return false;
    const rx = -best.fz, rz = best.fx, mid = (best.wr - best.wl) / 2, h0 = Math.atan2(best.fx, -best.fz);
    ctrl.on = true; ctrl.t = 0; ctrl.passed = false; ctrl.x = best.x + rx * mid; ctrl.z = best.z + rz * mid; ctrl.fx = best.fx; ctrl.fz = best.fz;
    ctrl.cars.forEach((c, k) => {
      const sd = k ? 1 : -1, lat = sd * 1.45, lon = k ? 1.1 : -1.1;
      c.x = ctrl.x + rx * lat + best.fx * lon; c.z = ctrl.z + rz * lat + best.fz * lon;
      c.h = h0 + Math.PI / 2 + sd * 0.55; c.y = terrain.height(c.x, c.z); c.v = 0; c.choque = null; c.active = true; c.lights = true;
    });
    ctrl.agents.forEach((a, k) => {
      const sd = k ? 1 : -1, q = { x: ctrl.x + rx * sd * (Math.min(k ? best.wr : best.wl, 5) - 0.6) - best.fx * 3.5, z: ctrl.z + rz * sd * (Math.min(k ? best.wr : best.wl, 5) - 0.6) - best.fz * 3.5 };
      collider.resolve(q, 0.4); a.position.set(q.x, terrain.height(q.x, q.z), q.z); a.rotation.y = -Math.atan2(-best.fx, best.fz); a.visible = true;
    });
    stats.controles = (stats.controles || 0) + 1;
    notify('<b>Control policial</b><small>Han cortado la carretera más adelante</small>', 'is-hunt');
    emit('control', { x: ctrl.x, z: ctrl.z });
    return true;
  }
  function endControl() { ctrl.on = false; ctrl.cd = 45; for (const c of ctrl.cars) { c.active = false; c.mesh.visible = false; } for (const a of ctrl.agents) a.visible = false; }
  function controlTick(dt, night) {
    ctrl.cd -= dt;
    const lv = nivel();
    if (!ctrl.on) { if (lv >= 2 && pp.car && seenT < 4 && ctrl.cd <= 0 && grace <= 0 && !sensitive()) { if (!tryControl()) ctrl.cd = 3; } return; }
    ctrl.t += dt;
    const dx = pp.x - ctrl.x, dz = pp.z - ctrl.z, d = Math.hypot(dx, dz), along = dx * ctrl.fx + dz * ctrl.fz;
    if (along > 25) ctrl.passed = true;
    const gone = (lv === 0 || ctrl.t > 120 || (ctrl.passed && d > 90)) && !onCamera(ctrl.x, ctrl.z, 0.1);
    if (gone || (lv === 0 && d > 60) || d > 450) { endControl(); return; }
    // los coches: quietos (un empujón los desplaza y se frenan en seco)
    for (const c of ctrl.cars) {
      if (c.choque) { c.x += (c.choque.vx || 0) * dt; c.z += (c.choque.vz || 0) * dt; c.h += (c.choque.w || 0) * dt; const k = Math.max(0, 1 - dt * 4); c.choque.vx *= k; c.choque.vz *= k; c.choque.w = (c.choque.w || 0) * k; if (Math.hypot(c.choque.vx, c.choque.vz) < 0.05) c.choque = null; }
      render(c, dt, night);
    }
    // agentes: de cara al que llega, con el brazo en alto (dando el alto) mientras se acerca
    for (const a of ctrl.agents) {
      animatePerson(a, dt, 0);
      a.rotation.y = -Math.atan2(pp.x - a.position.x, -(pp.z - a.position.z));
      const arm = a.userData?.armR || a.userData?.arms?.[1]; if (arm && d < 80 && !ctrl.passed) arm.rotation.x = -2.6;
    }
    // parar ante el control = te has entregado
    if (lv >= 1 && d < 16 && pp.speed < 1 && grace <= 0) { nearT += dt; if (nearT > 1.5 && !ag && !cap && !fade) { startStop(ctrl.cars[0]); nearT = 0; } }
  }

  // ================================================================ estado del lío
  let heat = 0, lastLevel = 0, seenT = 1e9, lostSaid = true, grace = 0, mainReason = 'general';
  const lastKnown = { x: 0, z: 0, vx: 0, vz: 0, t: -1e9 };
  const reasons = [];
  const nivel = () => (heat >= 1 ? Math.min(5, Math.floor(heat)) : 0);
  // Subir el lío con mesura: cada aviso o infracción sube COMO MUCHO un nivel, y entre dos subidas de nivel
  // tiene que pasar un tiempo mínimo (RISE_GAP); dentro de ese tiempo solo se llena la barra del nivel actual.
  // Los delitos pasados no se acumulan de golpe: lo que no se ha visto no cuenta, y lo que se denuncia tarde
  // (el dueño de un coche robado) solo sirve para reconocer el coche al verlo.
  const RISE_GAP = 12;
  let riseT = -1e9;
  function raise(amt) {
    if (!(amt > 0)) return;
    const lv0 = nivel(), base = lv0 >= 1 ? lv0 : 0;
    let cap = base + 1 + 0.5;                                  // un nivel más (y media barra)
    if (lv0 >= 1 && now - riseT < RISE_GAP) cap = lv0 + 0.95;  // recién subido: solo llena el nivel actual
    heat = Math.min(MAXLIO, Math.max(heat, Math.min(heat + amt, cap)));
    if (nivel() > lv0) { riseT = now; stats.subidas = (stats.subidas || 0) + 1; }
  }
  function sensitive() {
    const a = ctx.missions?.active; const id = a?.def?.id || '';
    return id === 'encargo:procesion' || id === 'encargo:gato';
  }
  // ¿hay testigos? peatón o patrulla a < 40 m con línea de vista
  function witness(x, z, extraPed) {
    // línea de visión: ni edificios (ráster) ni tapias altas en medio (collider.sightBlocked)
    const sees = (ax, az, st = 2) => los(ax, az, x, z, st) && !collider.sightBlocked?.(ax, az, x, z);
    for (const v of patrols) if (v.active && v.mode !== 'multa' && Math.hypot(v.x - x, v.z - z) < WITNESS_R && sees(v.x, v.z, 1.5)) return { tipo: 'patrulla', v };
    const ap = pieWitness(x, z); if (ap) return { tipo: 'patrulla', v: null, agentePie: ap };
    if (extraPed && extraPed.active) return { tipo: 'vecino' };
    for (const p of npc.pedestrians) {
      if (!p.active || p.state === 'down') continue;
      const d = Math.hypot(p.x - x, p.z - z); if (d < WITNESS_R && sees(p.x, p.z)) return { tipo: 'vecino', p };
    }
    return null;
  }
  const cd = {};
  function infraction(tipo, x, z, byPatrol, extraPed) {
    if (grace > 0 || sensitive()) return false;
    if ((cd[tipo] || 0) > now) return false;
    const w = byPatrol === PIEW ? { tipo: 'patrulla', v: null, agentePie: pieWitness(x, z) } : byPatrol ? { tipo: 'patrulla', v: byPatrol } : witness(x, z, extraPed);
    stats.intentos++;
    if (!w) { stats.sinTestigos++; return false; }
    cd[tipo] = now + ({ atropello: 2, choque: 3, velocidad: 5, plaza: 6, stop: 4, sentido: 10, claxon: 15, embestir: 3 }[tipo] || 4);
    const before = nivel();
    raise(INF[tipo].amt);
    if (INF[tipo].amt >= (INF[mainReason]?.amt || 0) || before === 0) mainReason = tipo;
    reasons.push(tipo); if (reasons.length > 8) reasons.shift();
    if (w.tipo === 'patrulla' || nivel() >= 1) { lastKnown.x = x; lastKnown.z = z; lastKnown.vx = pp.vx; lastKnown.vz = pp.vz; lastKnown.t = now; }
    if (w.tipo === 'patrulla') describe(pp.car ? ps.car : null, !pp.car, 1);
    if (w.tipo === 'patrulla') { seenT = 0; lostSaid = false; }
    if (w.agentePie) pieActua(w.agentePie, tipo);
    const lv = nivel();
    const head = lv > before ? (before === 0 ? `Te han visto · <em>Te buscan</em>` : `Te han visto · <em>Lío ${lv}</em>`) : 'Te han visto';
    const sub = w.agentePie ? `El agente ${w.agentePie.name} lo ha visto y avisa por radio` : w.tipo === 'patrulla' ? 'La patrulla lo ha visto todo' : lv >= 1 ? 'Un vecino ha llamado a la Policía Local' : 'Un vecino toma nota… y te mira mal';
    notify(`<b>${head}</b> · ${esc(INF[tipo].txt)}<small>${sub}${lv > before && lv >= 3 ? ' · Han pedido refuerzos' : ''}</small>`, lv >= 1 ? 'is-hunt' : 'is-seen');
    if (lv !== lastLevel) { lostSaid = false; emit('nivel', { nivel: lv, antes: lastLevel }); lastLevel = lv; }
    emit('infraccion', { tipo, texto: INF[tipo].txt, testigo: w.tipo, lio: heat, nivel: lv, x, z });
    return true;
  }

  // ---- escucha de eventos del tráfico
  // (con testigos.js, los vecinos dan el aviso llamando, con su retraso y su descripción: aquí solo cuenta lo que
  // ve una patrulla presente)
  const patrolWitness = (x, z) => patrols.find(v => v.active && v.mode !== 'multa' && Math.hypot(v.x - x, v.z - z) < WITNESS_R && los(v.x, v.z, x, z)) || (pieWitness(x, z) ? PIEW : null);
  const PIEW = { pie: true };
  npc.on('pedHit', ev => { if (ev?.jugador) return; readPlayer(); if (ctx.testigos) { const w = patrolWitness(ev?.x ?? pp.x, ev?.z ?? pp.z); if (w) infraction('atropello', ev.x, ev.z, w); return; } infraction('atropello', ev?.x ?? pp.x, ev?.z ?? pp.z, null, ev?.ped); });
  npc.on('crash', ev => { if (ps.mode === 'coche' && Math.abs(ps.car.speed) > 2.5 && ev?.porJugador !== false) { readPlayer(); if (ctx.testigos) { const w = patrolWitness(ev?.x ?? pp.x, ev?.z ?? pp.z); if (w) infraction('choque', ev.x, ev.z, w); return; } infraction('choque', ev?.x ?? pp.x, ev?.z ?? pp.z); } });
  // claxon de noche (H en coche, como ambience.js)
  const hornTimes = []; let hornDown = -1;
  addEventListener('keydown', e => {
    if (e.code !== 'KeyH' || e.repeat || ps.mode !== 'coche') return;
    hornDown = now; hornTimes.push(now);
  });
  addEventListener('keyup', e => { if (e.code === 'KeyH') hornDown = -1; });
  function hornCheck() {
    while (hornTimes.length && hornTimes[0] < now - 10) hornTimes.shift();
    const night = (ctx.ambience?.night ?? 0) > 0.6;
    if (!night || ps.mode !== 'coche') return;
    if (hornTimes.length >= 3 || (hornDown >= 0 && now - hornDown > 3)) {
      if (infraction('claxon', pp.x, pp.z)) { hornTimes.length = 0; hornDown = -1; }
    }
  }
  // ---- vigilancia continua (en coche)
  let overT = 0, zoneT = 0, wrongT = 0;
  function watch(dt) {
    if (!pp.car) { overT = zoneT = wrongT = 0; for (const s of stops) s.track = false; return; }
    const c = ps.car, sp = c.speed;
    // velocidad sostenida en el casco
    if (sp > KMH60 && casco(pp.x, pp.z)) { overT += dt; if (overT > 3) { if (infraction('velocidad', pp.x, pp.z)) overT = 0; } }
    else overT = Math.max(0, overT - dt * 2);
    // plazas y parques (si no es calzada)
    if (Math.abs(sp) > 1.5 && R.at(pp.x, pp.z) !== 2 && inZone(pp.x, pp.z)) { zoneT += dt; if (zoneT > 1.2) { if (infraction('plaza', pp.x, pp.z)) zoneT = 0; } }
    else zoneT = Math.max(0, zoneT - dt);
    // dirección prohibida
    if (sp > 3 && onewayAt(pp.x, pp.z, pp.fx, pp.fz) < 0) { wrongT += dt; if (wrongT > 2.5) { if (infraction('sentido', pp.x, pp.z)) wrongT = 0; } }
    else wrongT = Math.max(0, wrongT - dt);
    // stops
    for (const s of stops) {
      const dx = pp.x - s.x, dz = pp.z - s.z; if (dx * dx + dz * dz > 900) { s.track = false; continue; }
      const a = dx * s.dx + dz * s.dz, lat = Math.abs(dx * -s.dz + dz * s.dx), al = pp.fx * s.dx + pp.fz * s.dz;
      // se sigue la aproximación desde 14 m antes de la señal; al rebasarla sin haber bajado de ~8 km/h, infracción
      if (!s.track) { if (a > -14 && a < 1.5 && lat < 6 && al > 0.5) { s.track = true; s.minV = Math.abs(sp); } }
      else if (a < -16 || lat > 8 || al < 0) s.track = false;
      else if (a >= 1.5) { s.track = false; if (s.minV > 2.2) infraction('stop', pp.x, pp.z); }
      else s.minV = Math.min(s.minV, Math.abs(sp));
    }
  }

  // ================================================================ interfaz (DOM propio)
  const root = document.createElement('div'); root.className = 'po-root'; document.body.appendChild(root);
  const meter = document.createElement('div'); meter.className = 'po-meter is-off'; root.appendChild(meter);
  meter.innerHTML = `<div class="po-m-head"><span class="po-m-lbl">Lío</span><span class="po-m-state"></span></div><div class="po-m-pips">${'<i><b></b></i>'.repeat(5)}</div>`;
  const pipEls = [...meter.querySelectorAll('.po-m-pips b')], stateEl = meter.querySelector('.po-m-state');
  const alertEl = document.createElement('div'); alertEl.className = 'po-alert is-off'; root.appendChild(alertEl);
  const ticket = document.createElement('div'); ticket.className = 'po-ticket is-off'; root.appendChild(ticket);
  const payEl = document.createElement('div'); payEl.className = 'po-pay is-off'; root.appendChild(payEl);
  const fadeEl = document.createElement('div'); fadeEl.className = 'po-fade'; root.appendChild(fadeEl);
  fadeEl.innerHTML = '<div class="po-fade-box"><div class="po-fade-k">Policía Local · Palomares del Río</div><div class="po-fade-t"></div><div class="po-fade-m"></div><div class="po-fade-s"></div></div>';
  let fade = null, cap = null;
  let alertT = 0, ticketT = 0, meterShownT = 0;
  function notify(html, cls) {
    alertEl.className = 'po-alert ' + cls; alertEl.innerHTML = html;
    void alertEl.offsetWidth; alertEl.classList.add('is-pop'); alertT = 3.2;
  }
  let uiSig = '';
  function renderMeter(dt) {
    const lv = nivel(), hunting = lv >= 1 && !sensitive();
    meterShownT = heat > 0.01 ? 4 : Math.max(0, meterShownT - dt);
    const st = !hunting ? (heat > 0.01 ? 'Te miran mal' : 'Tranquilo') : seenT < 1.5 ? 'Te persiguen' : lostFor() < loseTime() ? 'Te buscan' : 'Despistados';
    const blink = hunting && seenT < 1.5 && Math.floor(now * 4) % 2 === 0;
    const sig = `${heat.toFixed(2)}|${st}|${blink}|${meterShownT > 0}`;
    if (sig === uiSig) return; uiSig = sig;
    meter.classList.toggle('is-off', meterShownT <= 0);
    meter.classList.toggle('is-hunt', hunting);
    meter.classList.toggle('is-blink', blink);
    stateEl.textContent = st;
    for (let i = 0; i < 5; i++) pipEls[i].style.width = `${clamp(heat - i, 0, 1) * 100}%`;
  }
  function showTicket(who, motivo, importe, pagado, text, foot) {
    ticket.innerHTML =
      `<div class="po-tk-head"><span class="po-tk-badge"></span><div class="po-tk-hd"><div class="po-tk-kicker">Policía Local · Palomares del Río</div>` +
      `<div class="po-tk-title">Boletín de denuncia</div></div><div class="po-tk-amount">−${pagado} €</div></div>` +
      `<div class="po-tk-row"><span>Motivo</span><b>${esc(motivo)}</b></div>` +
      (pagado < importe ? `<div class="po-tk-row"><span>Importe</span><b>${importe} € (pagas ${pagado} €)</b></div>` : '') +
      `<div class="po-tk-who">${esc(who)}</div><div class="po-tk-txt">«${esc(text)}»</div><div class="po-tk-foot">${esc(foot)}</div>`;
    ticket.className = 'po-ticket'; void ticket.offsetWidth; ticket.classList.add('is-pop');
    ticketT = clamp(4 + text.length * 0.045, 6, 11);
  }
  addEventListener('keydown', e => { if (ticketT > 0 && (e.code === 'Enter' || e.code === 'Escape')) ticketT = 0.01; });

  // marcadores del minimapa: se combinan con los de las misiones (setMarkers reemplaza la lista,
  // así que envolvemos la función: los demás siguen llamándola igual y conservamos su lista)
  const hud = ctx.hud;
  let baseMarkers = [], myMarkers = [], mkSig = '';
  const hudSet = hud?.setMarkers;
  if (hudSet) hud.setMarkers = list => { baseMarkers = Array.isArray(list) ? list : []; hudSet(baseMarkers.concat(myMarkers)); };
  function publishMarkers() {
    if (!hudSet) return;
    const L = [];
    for (const v of patrols) if (v.active && Math.hypot(v.x - pp.x, v.z - pp.z) < 400) L.push({ x: Math.round(v.x), z: Math.round(v.z), tipo: 'patrulla', color: v.siren ? '#3b7bff' : '#9db7f2', etiqueta: 'Policía Local', grupo: 'Policía Local' });
    if (nivel() >= 1) L.push({ x: ayto.x, z: ayto.z, tipo: 'encargo', color: '#3b7bff', etiqueta: 'Pagar la multa (Ayuntamiento)', grupo: 'Policía Local' });
    const sig = L.map(m => `${m.x},${m.z},${m.color}`).join('|');
    if (sig === mkSig) return; mkSig = sig; myMarkers = L;
    try { hudSet(baseMarkers.concat(myMarkers)); } catch (e) { console.warn('policia: setMarkers', e); }
  }

  // anillo de pago en el Ayuntamiento
  const payRing = new THREE.Group(); payRing.visible = false; scene.add(payRing);
  {
    const ringM = new THREE.MeshBasicMaterial({ color: 0x3b7bff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 2.9, 40).rotateX(-Math.PI / 2), ringM); ring.position.y = 0.06; payRing.add(ring);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 3.2, 32, 1, true), new THREE.MeshBasicMaterial({ color: 0x3b7bff, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    col.position.y = 1.6; payRing.add(col);
    const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
    g.fillStyle = 'rgba(16,30,70,0.85)'; g.beginPath(); g.roundRect(4, 6, 248, 52, 12); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 26px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Pago de multas', 128, 33);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true })); sp.scale.set(3.2, 0.8, 1); sp.position.y = 3.8; payRing.add(sp);
    payRing.position.set(ayto.x, terrain.height(ayto.x, ayto.z), ayto.z);
  }
  let payT = 0;
  function payCheck(dt) {
    const lv = nivel(); payRing.visible = lv >= 1;
    if (lv < 1) { payT = 0; payEl.classList.add('is-off'); return; }
    const d = Math.hypot(pp.x - ayto.x, pp.z - ayto.z);
    const inside = d < 3 && pp.speed < 1;
    if (!inside) { payT = 0; payEl.classList.add('is-off'); return; }
    if (seenT < 4) { payEl.textContent = 'Con la sirena detrás no atienden en ventanilla. Despístalos primero.'; payEl.classList.remove('is-off'); payT = 0; return; }
    payT += dt;
    const fine = fineOf(lv, true);
    payEl.textContent = `Pronto pago en ventanilla: ${fine} € (mitad de precio)… ${Math.max(0, 1.5 - payT).toFixed(1)} s`;
    payEl.classList.remove('is-off');
    if (payT >= 1.5) { payT = 0; payEl.classList.add('is-off'); fineNow(lv, true); }
  }

  // ================================================================ sirena (WebAudio propio, sencillo)
  let ac = null, sir = null;
  const ensureAudio = () => {
    try {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        ac = new AC();
        const o = ac.createOscillator(); o.type = 'triangle'; o.frequency.value = 660;
        const o2 = ac.createOscillator(); o2.type = 'square'; o2.frequency.value = 660; const g2 = ac.createGain(); g2.gain.value = 0.18;
        const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2400;
        const g = ac.createGain(); g.gain.value = 0;
        const pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
        o.connect(f); o2.connect(g2).connect(f); f.connect(g); if (pan) g.connect(pan).connect(ac.destination); else g.connect(ac.destination);
        o.start(); o2.start();
        sir = { o, o2, g, pan, f, hi: false, t: 0, base: 655 };
      } else if (ac.state === 'suspended') ac.resume();
    } catch (e) { console.warn('policia: audio', e); }
  };
  addEventListener('pointerdown', ensureAudio, true);
  addEventListener('keydown', ensureAudio, true);
  function sirenUpdate(dt) {
    if (!sir) return;
    let best = null, bd = 1e9;
    for (const v of patrols) if (v.active && v.siren) { const d = Math.hypot(v.x - camera.position.x, v.z - camera.position.z); if (d < bd) { bd = d; best = v; } }
    const muted = ctx.ambience?.audio?.muted || document.hidden;
    const vol = best && !muted ? 0.11 * clamp(1 - bd / 260, 0, 1) ** 1.5 : 0;
    const t = ac.currentTime;
    sir.g.gain.setTargetAtTime(vol, t, 0.08);
    if (!vol) return;
    sir.t -= dt;
    if (sir.t <= 0) { sir.t = 0.48; sir.hi = !sir.hi; sir.base = sir.hi ? 870 : 655; }   // dos tonos alternos
    // efecto Doppler (la patrulla que se acerca suena más aguda; la que se aleja, más grave) y, de lejos, más
    // apagada (los agudos se pierden con la distancia y los edificios)
    const ux = (camera.position.x - best.x) / Math.max(bd, 1), uz = (camera.position.z - best.z) / Math.max(bd, 1);
    const vs = (best.v || 0) * (Math.sin(best.h) * ux - Math.cos(best.h) * uz);
    const lc = ps.mode === 'coche' ? ps.car : null, vl = lc ? -(Math.sin(lc.heading) * lc.speed * ux - Math.cos(lc.heading) * lc.speed * uz) : 0;
    const dop = clamp((343 + vl) / (343 - vs), 0.88, 1.12), fq = sir.base * dop;
    sir.o.frequency.setTargetAtTime(fq, t, 0.012); sir.o2.frequency.setTargetAtTime(fq, t, 0.012);
    sir.f.frequency.setTargetAtTime(900 + 1500 * clamp(1 - bd / 180, 0, 1), t, 0.1);
    if (sir.pan) {
      camera.getWorldDirection(_dir); const rx = -_dir.z, rz = _dir.x, l = Math.hypot(rx, rz) || 1;
      const dx = best.x - camera.position.x, dz = best.z - camera.position.z;
      sir.pan.pan.setTargetAtTime(clamp((dx * rx + dz * rz) / l / Math.max(bd, 1), -0.8, 0.8), t, 0.1);
    }
  }

  // ================================================================ multas
  let agentT = 0;
  function fineNow(lv, voluntaria, v, fig = null) {
    // proporcionalidad: lo leve y por primera vez, advertencia; lo grave (lío 4–5, robo, atropello), detención
    if (!voluntaria && lv <= 1 && LEVES.has(mainReason) && !warned.has(mainReason)) { warned.add(mainReason); return warnNow(v); }
    if (!voluntaria && (lv >= 4 || (mainReason === 'robo' && lv >= 2))) return arrestNow(lv, v);
    const importe = fineOf(lv, voluntaria);
    const ms = ctx.missions?.state;
    const money = ms ? ms.money : 0;
    const pagado = Math.min(importe, Math.max(0, money));
    if (ms) { ms.money = money - pagado; ms.rep -= voluntaria ? 0 : lv; }
    const motivo = INF[mainReason]?.txt || 'Alterar la paz del pueblo';
    const who = voluntaria ? 'Ventanilla del Ayuntamiento' : pick(AGENTS);
    let text;
    if (voluntaria) text = pick(['Pagado y archivado. Y que sepas que la funcionaria te ha reconocido.', 'Muy bien, eso es civismo. Aquí tiene su recibo y un caramelo.', 'Pronto pago, mitad de precio. La próxima, mejor no haya próxima.']);
    else text = `${pick(SERMON[mainReason] || SERMON.general)} ${pagado < importe ? BROKE : pick(CLOSING)}`;
    showTicket(who, motivo, importe, pagado, text, voluntaria ? 'Lío a cero · Asunto zanjado' : `Lío a cero · Rep. −${lv}`);
    alertT = 0; alertEl.classList.add('is-off');
    if (ctx.ambience?.audio?.play) ctx.ambience.audio.play(voluntaria ? 'coin' : 'fail', { volume: 0.7 });
    const antes = lv;
    clearAll();
    grace = voluntaria ? 3 : 10;
    emit('multa', { importe, pagado, nivel: antes, motivo, voluntaria });
    emit('nivel', { nivel: 0, antes });
    if (v) {   // la patrulla se queda parada con el agente fuera mientras dura el sermón
      v.mode = 'multa'; v.multaT = ticketT + 1; v.v = 0;
      if (fig !== agent || !agent.visible) {
        let dx = pp.x - v.x, dz = pp.z - v.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
        const q = { x: v.x + dx * Math.min(2.4, d - 1.6), z: v.z + dz * Math.min(2.4, d - 1.6) };
        collider.resolve(q, 0.4);
        agent.position.set(q.x, terrain.height(q.x, q.z), q.z);
      }
      agent.rotation.y = -Math.atan2(pp.x - agent.position.x, -(pp.z - agent.position.z));
      if (fig === agent || !fig) { agent.visible = true; agentT = v.multaT; }
    }
  }
  function clearAll() {
    heat = 0; lastLevel = 0; seenT = 1e9; lostSaid = true; mainReason = 'general'; reasons.length = 0;
    nearT = 0;
    for (const v of patrols) { if (v.mode === 'base') continue; v.siren = false; if (v.mode !== 'multa') { v.mode = 'patrulla'; v.route = null; } v.offT = 0; }
  }
  const loseTime = () => 10 + 3 * nivel();
  const lostFor = () => Math.min(seenT, now - lastKnown.t);
  const fineOf = (lv, vol) => Math.round(FINES[clamp(lv, 1, 5)] / (vol ? 2 : 1));

  // ================================================================ cerebro: persecución
  let sightT = 0, nearT = 0, pedT = 0, mkT = 0, mapT = 0, hidden = false, refT = 0;
  const RONDA = 1;                 // patrullas de ronda en calma (un pueblo de 9.000 habitantes)
  const _tgt = { x: 0, z: 0, v: 0, stop: 6 };
  function isHidden() {
    if (pp.speed > 0.5) return false;
    const c = R.at(pp.x, pp.z);
    if (c === 2) return false;
    // callejón: muros cerca a ambos lados; cochera/patio: fuera de la calle y pegado a una pared
    const rx = -pp.fz, rz = pp.fx;
    const narrow = collider.crosses(pp.x, pp.z, pp.x + rx * 4.5, pp.z + rz * 4.5) && collider.crosses(pp.x, pp.z, pp.x - rx * 4.5, pp.z - rz * 4.5);
    return narrow || (c === 0 && collider.clearance(pp.x, pp.z, 5) < 3.5);
  }
  const RECON_R = 30;
  function reconoce(car, v) {
    car.reconocido = true; describe(car, false, 1);
    const before = nivel();
    // si un testigo ya dio el aviso de ESE coche y te están buscando, verlo es solo recuperar el contacto
    if (!(car.avisoTestigo && before >= 1)) raise(1.5);
    if (before === 0 || INF.robo.amt >= (INF[mainReason]?.amt || 0)) mainReason = 'robo';
    reasons.push('robo'); if (reasons.length > 8) reasons.shift();
    seenT = 0; lostSaid = false; lastKnown.x = pp.x; lastKnown.z = pp.z; lastKnown.vx = pp.vx; lastKnown.vz = pp.vz; lastKnown.t = now;
    stats.reconocidos = (stats.reconocidos || 0) + 1;
    const lv = nivel();
    notify(`<b>¡Es el coche robado!</b>${lv > before ? ` · <em>${before === 0 ? 'Te buscan' : 'Lío ' + lv}</em>` : ''}<small>${v?.pie ? 'Un agente' : 'La patrulla'} ha reconocido la matrícula</small>`, 'is-hunt');
    if (lv !== lastLevel) { emit('nivel', { nivel: lv, antes: lastLevel }); lastLevel = lv; }
    emit('infraccion', { tipo: 'robo', texto: INF.robo.txt, testigo: 'patrulla', lio: heat, nivel: lv, x: pp.x, z: pp.z, reconocido: true });
  }
  function brain(dt) {
    const lv = nivel(), hunting = lv >= 1 && !sensitive();
    // vista: cada 0,2 s
    sightT -= dt;
    if (sightT <= 0) {
      sightT = 0.2;
      const night = ctx.ambience?.night ?? 0, R0 = lerp(65, 45, night);
      let any = false;
      for (const v of patrols) {
        v.sees = false; if (!v.active || v.mode === 'multa') continue;
        const d = Math.hypot(v.x - pp.x, v.z - pp.z);
        if (d < R0 && los(v.x, v.z, pp.x, pp.z)) {
          v.sees = true;
          // un coche denunciado por robo se reconoce al verlo DE CERCA (matrícula y color) y con línea de vista:
          // sube un nivel, una sola vez por coche
          if (pp.car && ps.car.denunciado && !ps.car.reconocido && d < RECON_R && grace <= 0 && !sensitive() && !collider.sightBlocked?.(v.x, v.z, pp.x, pp.z)) reconoce(ps.car, v);
          if (!hunting || recognizes(v, d)) any = true;
        }
      }
      if (any && hunting) {
        if (lostFor() > loseTime()) notify('<b>¡Te tienen a la vista!</b><small>La patrulla te ha vuelto a encontrar</small>', 'is-hunt');
        seenT = 0; lostSaid = false; lastKnown.x = pp.x; lastKnown.z = pp.z; lastKnown.vx = pp.vx; lastKnown.vz = pp.vz; lastKnown.t = now;
        emit('visto', { x: pp.x, z: pp.z });
      }
      hidden = isHidden();
    }
    seenT += dt;
    // vecinos chivatos: un peatón cercano que te ve da el aviso (cada 1,5 s)
    pedT -= dt;
    // (solo si la descripción encaja: buscan un coche y vas a pie → el vecino no sabe que eres tú)
    if (hunting && pedT <= 0 && (pp.car || !susp || susp.pie)) {
      pedT = 1.5;
      for (const p of npc.pedestrians) if (p.active && p.state !== 'down' && Math.hypot(p.x - pp.x, p.z - pp.z) < 22 && los(p.x, p.z, pp.x, pp.z, 2)) { lastKnown.x = pp.x; lastKnown.z = pp.z; lastKnown.vx = pp.vx; lastKnown.vz = pp.vz; lastKnown.t = now; break; }
    }
    // persecución: ¿cuántas patrullas hacen falta?
    const need = hunting ? Math.min(MAXPAT, lv >= 3 ? 3 : lv) : 0;
    // En calma: UNA patrulla de ronda (el resto, aparcadas en la Jefatura). Con aviso o persecución salen
    // refuerzos de la Jefatura (o llegan por una entrada del pueblo); al acabar, vuelven a la base.
    for (const v of patrols) if (!v.active) parkAtBase(v);            // (una que se perdió lejos: de vuelta en la base)
    const outN = patrols.filter(v => v.active && v.mode !== 'base' && !v.vuelta).length;
    refT -= dt;
    if (outN < Math.max(RONDA, need) && refT <= 0) {
      refT = 1.5;
      const back = patrols.find(o => o.active && o.vuelta && !o.aviso);
      if (back) back.vuelta = false;                                     // la que volvía se da la vuelta
      else { const v = patrols.find(o => o.active && o.mode === 'base'); if (v) salir(v, hunting); }
    }
    // reciclar las lejanas
    const ronda = patrols.filter(v => v.active && v.mode !== 'base' && !v.vuelta && !v.aviso && v.mode !== 'multa').sort((a, b) => a.id - b.id)[0];
    for (const v of patrols) {
      if (!v.active || v.mode === 'multa' || v.mode === 'base' || v.vuelta || v.aviso || v.salida) continue;
      const d = Math.hypot(v.x - pp.x, v.z - pp.z);
      if (!hunting) {
        if (v !== ronda) { v.vuelta = true; v.siren = false; v.needPath = true; v.route = null; v.planT = 0; continue; }
        // la de ronda, lejos y fuera de la vista: se recoloca (sigue de ronda por otra zona del pueblo)
        if (d > 320 && (!onCamera(v.x, v.z, 0.15) || d > 420)) spawnPatrol(v, 90, 220, false);
      } else if (v.siren && d > 260 && !onCamera(v.x, v.z, 0.2)) spawnPatrol(v, 80, 160, false);
    }
    // reparto de papeles: las más cercanas persiguen
    const cand = patrols.filter(v => v.active && v.mode !== 'multa' && !v.aviso && v.mode !== 'aparcada' && v.mode !== 'base').sort((a, b) => Math.hypot(a.x - lastKnown.x, a.z - lastKnown.z) - Math.hypot(b.x - lastKnown.x, b.z - lastKnown.z));
    cand.forEach((v, i) => {
      const chase = i < need;
      if (chase && v.vuelta) { v.vuelta = false; }
      if (chase && !v.siren) { v.siren = true; v.route = null; v.planT = 0; v.salida = false; v.needPath = true; }
      if (!chase && v.siren) { v.siren = false; v.mode = 'patrulla'; v.route = null; v.offT = 0; }
      v.role = i;
    });
    // ¿alcanzado? cerca de una patrulla y parado (o bloqueado 3 s)
    let close = null;
    if (hunting && grace <= 0) for (const v of patrols) { if (!v.active || !v.siren) continue; const d = Math.hypot(v.x - pp.x, v.z - pp.z); // (si la patrulla no puede acercarse más por el tráfico y estás parado, el agente se baja y va andando)
      if ((d < 8.5 || (d < 12 && pp.speed < 1) || (d < 26 && pp.speed < 0.5 && ((v.vetoT || 0) > 1 || v.blockT > 2))) && los(v.x, v.z, pp.x, pp.z, 1)) { close = v; break; } }
    if (close && pp.speed < 3.5) nearT += dt; else nearT = Math.max(0, nearT - dt * 2);
    // la patrulla se detiene, el agente se baja y se acerca andando (agentTick, modo 'detiene'): nada de multas a
    // distancia ni teletransportes
    if (close && !ag && !cap && !fade && ((pp.speed < 1 && nearT > 1.2) || nearT > 3)) { startStop(close); nearT = 0; }
    // lío: sube un poco si huyes a la vista; baja si los despistas
    if (hunting) {
      if (seenT < 1 && pp.speed > 12) raise(0.03 * dt);
      if (lostFor() > loseTime()) {
        if (!lostSaid) { lostSaid = true; notify('<b>Despistados</b><small>Ya no te ven. Quédate quietecito y el lío irá bajando</small>', 'is-lost'); emit('despistados', { nivel: lv }); }
        heat = Math.max(0, heat - (hidden ? 0.25 : 0.08) * dt);
      }
    } else heat = Math.max(0, heat - (sensitive() ? 0.12 : 0.04) * dt);
    const lv2 = nivel();
    if (lv2 !== lastLevel) {
      if (lv2 > lastLevel) {
        if (lastLevel === 0) { notify(`<b>Te buscan</b><small>La Policía Local va a por ti · Lío ${lv2}</small>`, 'is-hunt'); lostSaid = false; }
        else notify(`<b>Más lío: ${lv2}</b><small>${lv2 >= 3 ? 'Han pedido refuerzos al turno de tarde' : 'Ahora van más en serio'}</small>`, 'is-hunt');
      } else if (lv2 === 0) { notify('<b>Asunto olvidado</b><small>La Policía Local vuelve a la ronda</small>', 'is-lost'); mainReason = 'general'; }
      emit('nivel', { nivel: lv2, antes: lastLevel });
      lastLevel = lv2;
    }
  }
  function steerPatrol(v, dt) {
    if (v.mode === 'base') { v.v = 0; if (v.drv?.active) TSx.proxyOff(v.drv); return; }
    if (v.siren) v.salida = false;
    if (v.aviso && avisoDrive(v, dt)) return;
    if (v.mode === 'aparcada') { v.v = 0; if (v.drv?.active) TSx.proxyOff(v.drv); return; }
    if (v.salida && v.mode !== 'multa') {
      // saliendo de la plaza de aparcamiento de la Jefatura hasta el carril
      if (v.drv?.active) TSx.proxyOff(v.drv);
      drive(v, dt, false, null, 0.55);
      if (v.k >= 2 || v.salidaT > 20) { v.salida = false; v.needPath = true; v.salidaT = 0; } else v.salidaT = (v.salidaT || 0) + dt;
      return;
    }
    if (v.vuelta && !v.siren && v.mode !== 'multa') { vueltaDrive(v, dt); return; }
    if (v.mode === 'multa') {
      if (v.drv?.active) TSx.proxyOff(v.drv);
      v.v = 0; v.multaT -= dt;
      if (v.multaT <= 0) { v.mode = 'patrulla'; const n = nearestLane(v.x, v.z, 30, Math.sin(v.h), -Math.cos(v.h), false); if (n) pathReset(v, n.l, Math.min(n.i + 1, n.l.pts.length - 1)); }
      return;
    }
    if (!v.siren) {
      v.mode = 'patrulla';
      const d = v.drv;
      if (d && (d.active || (corLeaveAll(v), TSx.proxyOn(d, v.x, v.z, v.h, v.v)))) {
        // (npc.js ya la ha movido en este fotograma)
        v.x = d.x; v.z = d.z; v.h = d.h; v.v = d.v; v.yawRate = d.yawRate; v.steer = d.steer; v.braking = d.braking; v.lim = d.limit;
        v.wf = null; v.yieldReq = 0; v.stuck = 0; v.rev = 0; v.blockT = 0; v.vetoT = 0;
        v.needPath = true;
        return;
      }
      if (v.route || v.last?.rev || v.needPath) { v.needPath = false; const n = nearestLane(v.x, v.z, 30, Math.sin(v.h), -Math.cos(v.h), false); if (n) pathReset(v, n.l, Math.min(n.i + 1, n.l.pts.length - 1)); v.route = null; }
      drive(v, dt, false, null); return;
    }
    if (v.drv?.active) TSx.proxyOff(v.drv);
    if (v.needPath) { v.needPath = false; const n = nearestLane(v.x, v.z, 30, Math.sin(v.h), -Math.cos(v.h), true); if (n) pathReset(v, n.l, Math.min(n.i + 1, n.l.pts.length - 1)); v.route = null; v.planT = 0; }
    // con sirena: objetivo según el papel
    const fresh = now - lastKnown.t < 2.5;
    let tx = lastKnown.x, tz = lastKnown.z;
    if (fresh && v.role === 1) { const k = clamp(Math.hypot(v.x - pp.x, v.z - pp.z) / 12, 1, 4); tx = pp.x + pp.vx * k; tz = pp.z + pp.vz * k; }   // cortar el paso
    else if (fresh && v.role === 2) { tx = pp.x + pp.vx * 6; tz = pp.z + pp.vz * 6; }   // la tercera corta la salida, más adelante
    else if (fresh) { tx = pp.x; tz = pp.z; }
    else {
      // sin contacto: búsqueda por la zona, hacia donde iba (cada patrulla por un lado y cada vez más lejos)
      const lost = Math.min(lostFor(), 40), sp = Math.hypot(lastKnown.vx, lastKnown.vz);
      const reach = Math.min(90, 8 + lost * Math.min(sp, 8) * 0.6);
      const ang = Math.atan2(lastKnown.vx, -lastKnown.vz) + (v.role === 1 ? 0.9 : v.role === 2 ? -0.9 : 0) + Math.sin(now * 0.1 + v.id) * 0.4;
      tx = lastKnown.x + Math.sin(ang) * (sp > 0.5 ? reach : reach * 0.5); tz = lastKnown.z - Math.cos(ang) * (sp > 0.5 ? reach : reach * 0.5);
    }
    const d = Math.hypot(v.x - pp.x, v.z - pp.z);
    // a la vista y sin muros por medio: directo a por él
    const clear = v.sees && d < 32 && !collider.crosses(v.x, v.z, pp.x, pp.z) && los(v.x, v.z, pp.x, pp.z, 1);
    if (clear) v.lostLos = 0; else v.lostLos += dt;
    if (clear || (v.mode === 'directo' && v.lostLos < 0.6)) {
      v.mode = 'directo';
      _tgt.x = pp.x + pp.vx * 0.5; _tgt.z = pp.z + pp.vz * 0.5; _tgt.v = pp.speed; _tgt.stop = pp.speed < 3 ? 5.2 : 2;
      drive(v, dt, true, _tgt);
      return;
    }
    if (v.mode === 'directo') { v.mode = 'persigue'; v.planT = 0; }
    // ruta por calles hacia la última posición conocida
    if (v.mode !== 'busca' && Math.hypot(v.x - tx, v.z - tz) < 14 && !fresh) v.mode = 'busca';
    if (v.mode === 'busca') {
      if (fresh) { v.mode = 'persigue'; v.planT = 0; }
      else if (Math.hypot(v.x - lastKnown.x, v.z - lastKnown.z) > 110) { v.mode = 'persigue'; v.planT = 0; }   // no alejarse de la zona
      else { if (v.route) { v.route = null; } drive(v, dt, true, null, 0.6); return; }
    }
    v.mode = 'persigue';
    v.planT -= dt;
    if (v.planT <= 0 && (Math.hypot(tx - v.planX, tz - v.planZ) > 8 || !v.route || v.P[v.P.length - 1].s - v.s < 10)) plan(v, tx, tz);
    else if (v.planT <= 0) v.planT = 0.5;
    drive(v, dt, true, null);
  }

  // ================================================================ Fase 2: avisos, sospechoso, agente a pie
  // Descripción del sospechoso que maneja la policía: coche (id, color) o a pie. Si cambias de coche sin que te
  // vean, la patrulla que te cruza no te reconoce; un coche denunciado se reconoce al verlo.
  let susp = null;
  const warned = new Set();
  function describe(car, pie, fiab = 1) {
    susp = { carId: car ? car.id : null, color: car ? car.color : null, pie: !!pie, t: now, fiab };
  }
  function recognizes(v, d) {
    if (lostFor() < loseTime() * 0.5) return true;          // aún en contacto (no se le ha perdido)
    if (!susp) return d < 22;
    if (pp.car) {
      const c = ps.car;
      if (susp.carId != null && c.id === susp.carId) return true;
      if (c.denunciado && d < 45) return true;
      if (susp.color != null && c.color === susp.color && d < 25) return true;   // «un coche de ese color…»
      return false;
    }
    return susp.pie ? d < 28 : d < 9;
  }
  // aviso de un vecino (testigos.js) o de otro sistema: { tipo, x, z, desc, coche, pie, aprox }
  const avisos = [];
  function avisar(a) {
    if (!a || grace > 0 || sensitive()) return false;
    readPlayer();
    a.t = now; avisos.push(a); if (avisos.length > 20) avisos.shift();
    stats.avisos = (stats.avisos || 0) + 1;
    if (a.ajeno) {
      // un suceso que no va contigo (un conductor del tráfico que se ha dado a la fuga): una patrulla va a mirar
      dispatch(a, true);
      notify(`<b>Aviso a la Policía Local</b><small>${esc(a.desc || 'Un conductor se ha dado a la fuga')}</small>`, 'is-seen');
      emit('aviso', a);
      return true;
    }
    // el dueño echa en falta su coche (nadie vio el robo): queda denunciado, pero la policía no sabe dónde está
    // ni quién lo lleva. No sube el lío: solo una patrulla que LO VEA de cerca lo reconoce (brain → reconoce)
    if (a.dueno) {
      if (a.coche) { a.coche.denunciado = true; a.coche.denunciaContada = true; }
      stats.denunciasDueno = (stats.denunciasDueno || 0) + 1;
      notify(`<b>Denuncia de un robo</b><small>${esc(a.desc || 'El dueño de un coche lo ha echado en falta')} · Las patrullas tienen la matrícula</small>`, 'is-seen');
      emit('aviso', a);
      return true;
    }
    if (a.coche !== undefined || a.pie !== undefined) describe(a.coche || null, !!a.pie, a.fiab ?? 0.7);
    const inf = INF[a.tipo] || INF.choque;
    // el mismo suceso denunciado por varios (o el mismo coche robado): una sola vez el lío, el resto solo afina
    const dup = avisos.slice(0, -1).find(o => o.tipo === a.tipo && now - o.t < 90 && (Math.hypot(o.x - a.x, o.z - a.z) < 70 || (a.coche && o.coche === a.coche)));
    if (a.coche && a.tipo === 'robo') { a.coche.denunciaContada = true; a.coche.avisoTestigo = true; a.coche.denunciado = true; }
    if (dup && a.tipo !== 'obstruccion') { lastKnown.x = a.x; lastKnown.z = a.z; lastKnown.t = now - 3; if (heat < 1) raise(1 - heat); return true; }
    if (a.tipo === 'obstruccion') {
      // no es para perseguir a nadie: una patrulla va a ver qué pasa
      dispatch(a, false);
      notify(`<b>Un vecino ha llamado a la Policía Local</b><small>${esc(a.desc || 'Alguien está cortando la calle')}</small>`, 'is-seen');
      emit('aviso', a);
      return true;
    }
    const before = nivel();
    raise(inf.amt);
    if (inf.amt >= (INF[mainReason]?.amt || 0) || before === 0) mainReason = INF[a.tipo] ? a.tipo : 'choque';
    reasons.push(mainReason); if (reasons.length > 8) reasons.shift();
    lastKnown.x = a.x; lastKnown.z = a.z; lastKnown.vx = a.vx || 0; lastKnown.vz = a.vz || 0; lastKnown.t = now - 3;   // posición aproximada
    const lv = nivel();
    if (lv < 1) dispatch(a, false);                     // poca cosa: que pase una patrulla a mirar
    notify(`<b>Un vecino ha llamado a la Policía Local</b>${lv > before ? ` · <em>${before === 0 ? 'Te buscan' : 'Lío ' + lv}</em>` : ''}<small>${esc(a.desc || inf.txt)}</small>`, lv >= 1 ? 'is-hunt' : 'is-seen');
    if (lv !== lastLevel) { lostSaid = false; emit('nivel', { nivel: lv, antes: lastLevel }); lastLevel = lv; }
    emit('infraccion', { tipo: a.tipo, texto: inf.txt, testigo: 'llamada', lio: heat, nivel: lv, x: a.x, z: a.z });
    emit('aviso', a);
    return true;
  }
  // la patrulla libre más cercana acude por las calles al sitio del aviso (luces; sirena si es urgente)
  function dispatch(a, urgent) {
    let best = null, bd = 1e9;
    for (const v of patrols) { if (!v.active || v.mode === 'multa' || v.mode === 'base' || v.aviso || v.siren) continue; const d = Math.hypot(v.x - a.x, v.z - a.z); if (d < bd) { bd = d; best = v; } }
    // la más cercana está lejos: sale otra de la Jefatura (o llega por la entrada del pueblo más cercana)
    if (!best || bd > 170) {
      const v = patrols.find(o => o.active && o.mode === 'base');
      if (v && salir(v, true, a.x, a.z)) best = v;
    }
    if (!best) return null;
    best.aviso = { ...a, fase: 'va', t: 0, urgent }; best.siren = true; best.route = null; best.planT = 0; best.needPath = true;
    if (best.drv?.active) TSx.proxyOff(best.drv);
    return best;
  }
  const _tg = { x: 0, z: 0, v: 0, stop: 6 };
  function avisoDrive(v, dt) {
    const A = v.aviso; A.t += dt;
    if (A.fase === 'va') {
      if (v.needPath) { v.needPath = false; const n = nearestLane(v.x, v.z, 30, Math.sin(v.h), -Math.cos(v.h), true); if (n) pathReset(v, n.l, Math.min(n.i + 1, n.l.pts.length - 1)); v.planT = 0; }
      // para el corte de calle, el sitio es donde esté ahora el jugador (lo ve al llegar)
      const tx = A.tipo === 'obstruccion' ? pp.x : A.x, tz = A.tipo === 'obstruccion' ? pp.z : A.z;
      const d = Math.hypot(v.x - tx, v.z - tz);
      if (A.tipo === 'obstruccion' && d < 16 && los(v.x, v.z, pp.x, pp.z)) {
        // se detiene detrás, con las luces, y baja el agente
        v.v = 0; v.mode = 'aparcada'; A.fase = 'agente'; A.t = 0; v.siren = false; v.lights = true;
        agentOut(v, 'orden'); return true;
      }
      if (d < 18 && A.tipo !== 'obstruccion') { A.fase = 'mira'; A.t = 0; v.siren = false; v.lights = true; }
      v.mode = 'persigue';
      v.planT -= dt;
      if (v.planT <= 0) plan(v, tx, tz);
      drive(v, dt, true, null);
      if (A.t > 120) endAviso(v);
      return true;
    }
    if (A.fase === 'mira') {           // busca por la zona un rato; si te ve y te reconoce, va a por ti
      v.mode = 'busca'; drive(v, dt, true, null, 0.5);
      if (v.sees && recognizes(v, Math.hypot(v.x - pp.x, v.z - pp.z))) { heat = Math.max(heat, 1); seenT = 0; lastKnown.x = pp.x; lastKnown.z = pp.z; lastKnown.t = now; endAviso(v); }
      else if (A.t > 25) endAviso(v);
      return true;
    }
    if (A.fase === 'agente') { v.v = 0; v.mode = 'aparcada'; if (!ag) { endAviso(v); } return true; }
    return false;
  }
  function endAviso(v) { v.aviso = null; v.lights = false; if (v.mode === 'aparcada') v.mode = 'patrulla'; v.siren = false; v.route = null; v.needPath = true; }

  // ---- agente a pie: baja de la patrulla para ordenar (despejar la calzada) o para alcanzar al que huye andando
  let ag = null;
  const AGL = { orden: ['¡Policía Local! Despeje la calzada, por favor.', 'Caballero, apártese de la calzada. Ya.'], obedece: ['Gracias. Que no se repita, ¿eh?', 'Eso es. Circulando.'],
    megaCoche: ['¡Policía Local! Pare el motor y baje del vehículo despacio.', '¡Policía Local! Apague el motor y quédese donde está.'],
    megaPie: ['¡Policía Local! ¡Quieto ahí, no se mueva!', '¡Policía! Quédese donde está, con las manos a la vista.'],
    rinde: ['Muy bien, sin hacer tonterías.', 'Así me gusta. Tranquilo.'],
    huye: ['¡Alto! ¡Central, se nos escapa!', '¡Que se va! ¡Pide apoyo!'],
    alto: ['¡Alto! ¡Policía!', '¡Quieto ahí!'], cogido: ['Se acabó la carrera.', 'Las manos donde las vea.'] };
  const sayAg = (lines, s = 2.6) => ctx.bocadillos?.decir(() => ({ x: agent.position.x, y: agent.position.y + 1.95, z: agent.position.z }), pick(lines), s, { cls: 'is-radio' });
  function agentOut(v, modo) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), rx = -fz, rz = fx;
    const q = { x: v.x - rx * 1.4 + fx * 0.4, z: v.z - rz * 1.4 + fz * 0.4 }; collider.resolve(q, 0.35);
    ag = { v, modo, x: q.x, z: q.z, h: v.h, t: 0, said: false, warnT: 0, sta: 7 };
    agent.visible = true; agent.position.set(q.x, terrain.height(q.x, q.z), q.z);
    v.mode = 'aparcada'; v.v = 0;
    emit('agente', { modo, x: q.x, z: q.z });
  }
  function agentBack(keep = false) {
    const v = ag.v; if (!keep) agent.visible = false; ag = null;
    if (v.aviso) endAviso(v); else if (v.mode === 'aparcada') v.mode = 'patrulla';
  }
  function agentTick(dt) {
    readPlayer();
    // a pie y buscado: si una patrulla está cerca y te ve, se baja un agente a por ti
    if (!ag && nivel() >= 1 && !pp.car && grace <= 0) {
      for (const v of patrols) if (v.active && v.siren && v.sees && Math.hypot(v.x - pp.x, v.z - pp.z) < 26 && Math.abs(v.v) < 4 && !ps.rag) { agentOut(v, 'persigue'); sayAg(AGL.alto); break; }
    }
    if (!ag) return;
    ag.t += dt;
    let dx = pp.x - ag.x, dz = pp.z - ag.z, d = Math.hypot(dx, dz);
    let sp = 0, tx = pp.x, tz = pp.z;
    const dP = d;
    if (ag.modo === 'detiene' && pp.car && ps.car) {
      // en coche: el agente va a la puerta del conductor (izquierda)
      const c = ps.car, fx = Math.sin(c.heading), fz = -Math.cos(c.heading), hw = (c.K?.HWD ?? 0.9) + 0.55;
      tx = c.x + fz * hw + fx * 0.4; tz = c.z - fx * hw + fz * 0.4;
      // si esa puerta da contra un muro, la otra
      if (collider.clearance(tx, tz, 1) < 0.35) { tx = c.x - fz * hw + fx * 0.4; tz = c.z + fx * hw + fz * 0.4; }
      dx = tx - ag.x; dz = tz - ag.z; d = Math.hypot(dx, dz);
    }
    if (ag.modo === 'orden') {
      // se acerca a 2,5 m, ordena despejar; si obedece, advertencia; si no, multa; si sale corriendo, persecución
      if (!ag.said && d < 6) { ag.said = true; sayAg(AGL.orden, 3); notify('<b>Un agente te ordena despejar la calzada</b><small>Apártate a la acera (o mueve el coche) en unos segundos</small>', 'is-seen'); }
      sp = d > 2.6 ? 1.8 : 0;
      if (ag.said) ag.warnT += dt;
      const onRoad = R.at(pp.x, pp.z) === 2, fled = pp.speed > 7 || d > 40;
      if (ag.said && (!onRoad || (pp.car && pp.speed > 1.5 && d > 8)) && !fled) {
        sayAg(AGL.obedece); notify('<b>Advertencia</b><small>Por esta vez se queda en un aviso</small>', 'is-lost');
        emit('advertencia', { motivo: 'obstruccion' }); agentBack(); return;
      }
      if (fled && ag.said) { infraction('desobediencia', pp.x, pp.z, ag.v); seenT = 0; agentBack(); return; }
      if (ag.warnT > 14) { mainReason = 'obstruccion'; heat = Math.max(heat, 1); warned.add('obstruccion'); fineNow(1, false, ag.v); agentBack(); return; }
    } else if (ag.modo === 'detiene') {
      // se baja, da la orden por megafonía y se acerca andando. Quieto = te entregas; si arrancas o echas a
      // correr, vuelve a la persecución (en coche: vuelve a la patrulla; a pie: corre detrás)
      if (!ag.said) { ag.said = true; sayAg(pp.car ? AGL.megaCoche : AGL.megaPie, 3.2); notify(`<b>¡Alto, Policía Local!</b><small>${pp.car ? 'Para el motor y quédate quieto para entregarte' : 'Quédate quieto para entregarte'} · Si huyes, irán a por ti</small>`, 'is-hunt'); emit('alto', { x: ag.x, z: ag.z, coche: pp.car }); }
      const fled = pp.car ? pp.speed > 4 || dP > 30 : (pp.speed > 2.6 && dP > 3) || dP > 22;
      if (fled && ag.t > 0.6) {
        sayAg(AGL.huye, 2.4); infraction('desobediencia', pp.x, pp.z, ag.v); seenT = 0;
        if (pp.car) { const v = ag.v; agentBack(); if (!v.control) { v.mode = 'persigue'; v.siren = true; v.planT = 0; v.needPath = true; } return; }
        ag.modo = 'persigue'; ag.sta = ag.sta ?? 7; return;
      }
      const near = pp.car ? 0.7 : 1.5;
      sp = d > near ? (ag.t < 1.2 ? 0 : 1.7) : 0;          // primero se baja del coche
      if (d < near + 0.15 && pp.speed < 1.2 && ag.t > 1.5) { if (pp.speed < 0.5) sayAg(AGL.rinde, 2); const v = ag.v, fig = agent; agentBack(true); capture(fig, v, ag0 => ag0); return; }
    } else {
      // persecución a pie: arranca fuerte pero se cansa (más lento que tú en un esprint largo, salvo que cojees)
      if (pp.car || d > 45 || nivel() < 1) { agentBack(); return; }
      ag.sta = Math.max(0, (ag.sta ?? 7) - dt);
      sp = ag.sta > 0 ? 6.1 : 4.3;
      if (d < 1.15) { sayAg(AGL.cogido); const v = ag.v, fig = agent; agentBack(true); readPlayer(); capture(fig, v); return; }
    }
    if (sp > 0) {
      const nx = ag.x + dx / (d || 1) * sp * dt, nz = ag.z + dz / (d || 1) * sp * dt;
      const q = { x: nx, z: nz }; collider.resolve(q, 0.32);
      if (!collider.crosses(ag.x, ag.z, q.x, q.z, ps.car?.body || null)) { ag.x = q.x; ag.z = q.z; }
    }
    ag.h = Math.atan2((ag.modo === 'detiene' && d < 1.2 ? pp.x : tx) - ag.x, -((ag.modo === 'detiene' && d < 1.2 ? pp.z : tz) - ag.z));
    agent.position.set(ag.x, terrain.height(ag.x, ag.z), ag.z); agent.rotation.y = -ag.h;
    gesture(agent, dt, sp, ag.modo === 'detiene' && ag.t < 2.2 ? 'radio' : ag.modo === 'orden' && ag.said ? 'alto' : null);
  }
  function warnNow(v) {
    const motivo = INF[mainReason]?.txt || 'Alterar la paz del pueblo';
    showTicket(pick(AGENTS), motivo, 0, 0, 'Por esta vez te libras con un aviso. La próxima, multa. ' + pick(CLOSING), 'Advertencia · Lío a cero');
    const antes = nivel(); clearAll(); grace = 8;
    emit('advertencia', { motivo: mainReason }); emit('nivel', { nivel: 0, antes });
    if (v) { v.mode = 'multa'; v.multaT = 5; v.v = 0; }
  }
  // detención: la noche en el calabozo de la Jefatura y el coste (multa, grúa, abogado de oficio)
  // detención: gesto, fundido a negro con el texto, la noche en el calabozo de la Jefatura (avanza la hora) y
  // amaneces saliendo por la puerta de la Jefatura de la Policía Local, con un texto de salida
  function arrestNow(lv, v) {
    const ms = ctx.missions?.state, importe = 150 + 60 * lv;
    const pagado = ms ? Math.min(importe, Math.max(0, ms.money)) : 0;
    if (ms) { ms.money -= pagado; ms.rep -= lv * 2; }
    const motivo = INF[mainReason]?.txt || 'Alterar la paz del pueblo';
    const antes = nivel(); clearAll(); grace = 30;
    if (v) { v.mode = 'multa'; v.multaT = 4; v.v = 0; }
    stats.detenciones = (stats.detenciones || 0) + 1;
    fade = { t: 0, lv: antes, importe, pagado, motivo, moved: false, done: false };
    fadeEl.querySelector('.po-fade-t').textContent = 'Detenido';
    fadeEl.querySelector('.po-fade-s').textContent = `Pasas la noche en el calabozo de la Jefatura de la Policía Local. Multa: ${importe} €${pagado < importe ? ` (pagas ${pagado} €; el resto, en trabajos para la comunidad)` : ''}.`;
    fadeEl.querySelector('.po-fade-m').textContent = motivo;
    fadeEl.className = 'po-fade is-on';
    alertT = 0; alertEl.classList.add('is-off');
    emit('detencion', { nivel: antes, importe, pagado, motivo }); emit('nivel', { nivel: 0, antes });
  }
  // fases: 0–1,2 s fundido a negro · negro con el texto · a los 2,5 s, traslado y hora · 5,5–7 s vuelve la imagen
  function fadeTick(dt) {
    if (!fade) return;
    fade.t += dt;
    freezePlayer();
    if (!fade.moved && fade.t > 2.5) {
      fade.moved = true;
      if (ps.mode === 'coche') { if (player.exitCar) player.exitCar(true); else { ps.mode = 'pie'; player.person.visible = true; } }
      if (ps.car) { ps.car.denunciado = false; ps.car.speed = 0; }
      ps.rag = null; ps.ko = 0; ps.stun = 0;
      const dq = jefatura.door, q = { x: dq.x, z: dq.z }; collider.resolve(q, 0.5);
      ps.x = q.x; ps.z = q.z; ps.y = terrain.height(q.x, q.z); ps.vx = ps.vz = ps.vy = 0; ps.air = false; ps.wpx = ps.x; ps.wpz = ps.z;
      // de espaldas a la puerta, mirando a la calle
      ps.heading = Math.atan2(q.x - jefatura.x, -(q.z - jefatura.z)); ps.camYaw = ps.heading;
      const am = ctx.ambience; if (am?.setHour) am.setHour(8.25);
      readPlayer();
    }
    if (fade.t > 5.5 && !fade.out) { fade.out = true; fadeEl.className = 'po-fade is-on is-out'; }
    if (fade.t > 7) {
      fadeEl.className = 'po-fade';
      notify('<b>Jefatura de la Policía Local</b><small>Sales a la calle a primera hora, con el sermón aprendido. Tus cosas, en la bolsa; el coche, en el depósito.</small>', 'is-lost');
      emit('liberado', { x: ps.x, z: ps.z });
      fade = null;
    }
  }
  function freezePlayer() {
    if (ps.mode === 'coche' && ps.car) { ps.car.speed *= 0.8; ps.car.vl *= 0.8; }
    else { ps.vx = ps.vz = 0; ps.stun = Math.max(ps.stun || 0, 0.3); }
  }
  // detenido/multado en el sitio: el agente llega hasta ti, gesto de detención (brazo, te sujeta) y se resuelve
  function capture(fig, v) {
    readPlayer();
    if (pp.car && player.exitCar) player.exitCar(true);
    cap = { t: 0, fig, v, lv: Math.max(1, nivel()) };
    stats.capturas = (stats.capturas || 0) + 1;
    emit('captura', { x: pp.x, z: pp.z });
  }
  function capTick(dt) {
    if (!cap) return;
    cap.t += dt; readPlayer(); freezePlayer();
    const f = cap.fig, dx = pp.x - f.position.x, dz = pp.z - f.position.z, d = Math.hypot(dx, dz) || 1;
    if (d > 0.9) { f.position.x += dx / d * Math.min(1.2 * dt, d - 0.9); f.position.z += dz / d * Math.min(1.2 * dt, d - 0.9); f.position.y = terrain.height(f.position.x, f.position.z); }
    f.rotation.y = -Math.atan2(dx, -dz);
    ps.heading += wrap(Math.atan2(-dx, dz) - ps.heading) * Math.min(1, dt * 4);   // el jugador, de cara al agente
    gesture(f, dt, d > 0.95 ? 1 : 0, 'esposa');
    if (cap.t > 1.6) {
      const c = cap; cap = null;
      if (c.fig === agent) agentT = 0.01;
      fineNow(c.lv, false, c.v, c.fig);
      if (c.fig.userData.pie) { c.fig.userData.pie.mode = 'mira'; c.fig.userData.pie.t = 0; }
    }
  }
  // poses de los agentes: andar + gesto (megáfono/radio = mano a la boca; alto = brazo arriba; esposa = brazos al frente)
  const I3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  function gesture(fig, dt, speed, g) {
    const u = fig.userData, a = u.anim; if (!a) { animatePerson(fig, dt, speed); return; }
    a.limp = 0;
    People.poseLoco(a, a.tgt, dt, speed, u.look);
    if (g === 'radio') People.overlayPhone(a, a.tgt, dt, 1);
    else if (g === 'alto') People.overlayWave(a, a.tgt, dt, 1);
    else if (g === 'charla' || g === 'esposa') { a.talkW = Math.min(1, (a.talkW || 0) + dt * 3); People.overlayTalk(a, a.tgt, dt, a.talkW); }
    if (g === 'esposa') People.overlayFist(a, a.tgt, dt, 1);
    People.settle(a, 'loco', dt);
    People.writeBones(u.data, 0, I3, 0, 0, 0, a.pose, u.look, 0, 0);
    u.tex.needsUpdate = true;
  }
  function startStop(v) {
    // la patrulla se queda parada con las luces; baja el agente y da la orden
    v.v = 0; v.lights = true;
    agentOut(v, 'detiene');
    stats.altos = (stats.altos || 0) + 1;
  }

  // ================================================================ bucle
  // ================================================================ agentes a pie (Policía Local patrullando)
  // Dos parejas: una alrededor de la Jefatura (entran y salen del edificio) y otra por la plaza, el Ayuntamiento
  // y las calles comerciales del centro. Andan por el grafo peatonal de npc.js, se paran a mirar y a charlar con
  // los vecinos, y son testigos cualificados: si ven un delito, actúan y avisan por radio AL INSTANTE (sin la
  // llamada de un vecino). Persiguen corriendo (arrancan fuerte, se cansan: en un esprint largo el jugador les
  // gana), piden apoyo y, si te alcanzan, te detienen como el agente de la patrulla.
  const PG = npc.graph.ped, pedRoute = npc.graph.pedRoute, nearestNode = npc.graph.nearestNode;
  const plazaC = (() => { const a = (town.areas || []).find(o => o.k === 'plaza' && /andaluc/i.test(o.n || '')); if (!a) return { x: 24, z: 24 }; let x = 0, z = 0; for (const q of a.p) { x += q[0]; z += q[1]; } return { x: x / a.p.length, z: z / a.p.length }; })();
  const ZONAS = [
    { n: 'jefatura', x: jefatura.door.x, z: jefatura.door.z, r: 110, door: jefatura.door },
    { n: 'centro', x: (plazaC.x + ayto.x) / 2, z: (plazaC.z + ayto.z) / 2, r: 170, door: ayto },
  ];
  for (const Z of ZONAS) Z.nodes = (PG?.good || PG?.nodes || []).filter(n => Math.hypot(n.x - Z.x, n.z - Z.z) < Z.r);
  const AGP = { ronda: 1.25, corre: 6.1, cansado: 4.2, sta: 8 };
  const PIE_NAMES = ['Reyes', 'Martín', 'Toscano', 'Fuentes'];
  const pie = [];
  if (pedRoute && nearestNode) ZONAS.forEach((Z, zi) => {
    if (!Z.nodes.length) return;
    for (let k = 0; k < 2; k++) {
      const female = (zi + k) % 2 === 1;
      const fig = makePerson({ uniform: 'policia', female, shirt: 0xc8e632, pants: 0x1c2638, hair: female ? 0x3a2418 : 0x2b1d14, skin: k ? 0xd09a72 : 0xb98560 });
      fig.visible = false; scene.add(fig);
      const n0 = Z.nodes[(Math.random() * Z.nodes.length) | 0];
      const a = { id: pie.length, pie: true, fig, zona: Z, x: n0.x + k * 0.8, z: n0.z, h: 0, v: 0, mode: 'ronda', t: 0, wait: Math.random() * 6, route: null, ri: 0, lead: k ? null : undefined, sta: AGP.sta, sees: false, seeT: 0, radioT: 0, name: PIE_NAMES[pie.length % 4], dentro: false, lodT: 0 };
      fig.userData.pie = a;
      pie.push(a);
    }
    pie[pie.length - 1].lead = pie[pie.length - 2];        // el segundo de la pareja sigue al primero
  });
  const sayPie = (a, txt, s = 2.6, cls = 'is-radio') => ctx.bocadillos?.decir(() => ({ x: a.x, y: terrain.height(a.x, a.z) + 1.95, z: a.z }), txt, s, { cls });
  function pieGoal(a) {
    const Z = a.zona;
    // en la Jefatura, de vez en cuando entran (y salen al rato)
    if (Z.n === 'jefatura' && Math.random() < 0.3) return { x: Z.door.x, z: Z.door.z, entra: true };
    const n = Z.nodes[(Math.random() * Z.nodes.length) | 0]; return { x: n.x, z: n.z };
  }
  function pieWalkTo(a, tx, tz, sp, dt) {
    const dx = tx - a.x, dz = tz - a.z, d = Math.hypot(dx, dz);
    if (d < 0.25) { a.v = 0; return true; }
    const st = Math.min(sp * dt, d), q = { x: a.x + dx / d * st, z: a.z + dz / d * st };
    collider.resolve(q, 0.3);
    if (!collider.crosses(a.x, a.z, q.x, q.z)) { a.x = q.x; a.z = q.z; }
    a.h += wrap(Math.atan2(dx, -dz) - a.h) * Math.min(1, dt * 8); a.v = sp;
    return d < 0.6;
  }
  function pieSeesPlayer(a, R0) {
    const d = Math.hypot(pp.x - a.x, pp.z - a.z); if (d > R0) return false;
    const rel = Math.abs(wrap(Math.atan2(pp.x - a.x, -(pp.z - a.z)) - a.h));
    if (rel > 2.0 && d > 8) return false;                                       // campo de visión amplio (miran a su alrededor)
    return los(a.x, a.z, pp.x, pp.z, 1.5) && !collider.sightBlocked?.(a.x, a.z, pp.x, pp.z);
  }
  // un agente a pie ve un delito: actúa (va a por ti si vas andando y estás cerca) y avisa por radio al instante
  function pieActua(a, tipo) {
    a.radioT = 3; a.mode = pp.car ? 'radio' : 'persigue'; a.t = 0; a.sta = AGP.sta;
    sayPie(a, pp.car ? '¡Central! Un turismo acaba de… Lo tengo a la vista, mandad una patrulla.' : '¡Alto, Policía Local! ¡Central, persigo a uno a pie!', 3);
    if (a.lead === null || a.lead === undefined) { for (const o of pie) if (o.lead === a && !o.dentro) { o.mode = a.mode; o.t = 0; o.sta = AGP.sta; } }
    else if (a.lead && !a.lead.dentro) { a.lead.mode = a.mode; a.lead.t = 0; a.lead.sta = AGP.sta; }
    stats.radioPie = (stats.radioPie || 0) + 1;
    emit('radio', { agente: a.name, tipo, x: pp.x, z: pp.z });
  }
  function pieTick(dt) {
    if (!pie.length) return;
    const camX = camera.position.x, camZ = camera.position.z;
    for (const a of pie) pieOne(a, dt, camX, camZ);
  }
  function pieOne(a, dt, camX, camZ) {
      const dCam = Math.hypot(a.x - camX, a.z - camZ), dP = Math.hypot(a.x - pp.x, a.z - pp.z);
      // lejos de todo: se mueven a saltos (0,5 s) y no se dibujan
      if (!Number.isFinite(a.h)) a.h = 0;
      const far = dCam > 220 && dP > 220 && a.mode === 'ronda';
      if (far) { a.lodT -= dt; if (a.lodT > 0) { a.fig.visible = false; return; } dt = 0.5; a.lodT = 0.5; }
      a.t += dt; a.radioT = Math.max(0, a.radioT - dt);
      let sp = 0, g = null;
      if (a.dentro) {                                              // dentro de la Jefatura
        a.fig.visible = false; a.wait -= dt;
        if (a.wait <= 0) { a.dentro = false; a.mode = 'ronda'; a.route = null; a.wait = 1; const d = a.zona.door; a.x = d.x; a.z = d.z; }
        return;
      }
      if (a.mode === 'persigue') {
        // persecución a pie: arranca fuerte y se cansa
        if (pp.car || dP > 60 || nivel() < 1 && a.t > 4 || grace > 0 || fade) { a.mode = 'ronda'; a.route = null; }
        else {
          a.sta = Math.max(0, a.sta - dt); sp = a.sta > 0 ? AGP.corre : AGP.cansado;
          pieWalkTo(a, pp.x, pp.z, sp, dt);
          if (pieSeesPlayer(a, 40)) { seenT = 0; lastKnown.x = pp.x; lastKnown.z = pp.z; lastKnown.vx = pp.vx; lastKnown.vz = pp.vz; lastKnown.t = now; }
          if (dP < 1.1 && !cap && !fade && !ps.rag) { a.mode = 'captura'; capture(a.fig, null); }
          if (a.t > 2.5 && a.t < 2.5 + dt * 1.5) sayPie(a, '¡Central, que no se me escapa! Pido apoyo.', 2.4);
        }
      } else if (a.mode === 'radio') {
        // se queda mirando y dando el aviso; con el jugador a pie y cerca, va a por él
        g = 'radio'; a.h += wrap(Math.atan2(pp.x - a.x, -(pp.z - a.z)) - a.h) * Math.min(1, dt * 5);
        if (!pp.car && dP < 25 && nivel() >= 1) { a.mode = 'persigue'; a.t = 0; }
        else if (a.t > 6) { a.mode = 'ronda'; a.route = null; }
      } else if (a.mode === 'mira' || a.mode === 'captura') {
        a.h += wrap(Math.atan2(pp.x - a.x, -(pp.z - a.z)) - a.h) * Math.min(1, dt * 4);
        if (!cap && a.t > 4) { a.mode = 'ronda'; a.route = null; }
        if (a.mode === 'captura' && cap?.fig === a.fig) { a.x = a.fig.position.x; a.z = a.fig.position.z; return; }
      } else if (a.lead) {
        // el compañero: al lado del primero (charla con él andando)
        const L = a.lead;
        if (L.dentro) { a.dentro = true; a.wait = L.wait + 0.8; a.fig.visible = false; return; }
        const tx = L.x - Math.cos(L.h) * 0.85, tz = L.z - Math.sin(L.h) * 0.85;
        const d = Math.hypot(tx - a.x, tz - a.z);
        if (d > 8 && (far || dCam > 60 || !onCamera(a.x, a.z, 0.2))) { a.x = tx; a.z = tz; a.h = L.h; }   // se había quedado atrás (un muro, la LOD)
        else if (d > 0.3) { sp = Math.min(d > 3 ? 2.4 : L.v + 0.3, Math.max(0.6, d * 2)); pieWalkTo(a, tx, tz, sp, dt); }
        else { a.v = 0; a.h += wrap(L.h - a.h) * Math.min(1, dt * 3); }
        if (L.mode === 'charla') g = 'charla';
      } else {
        // ronda: de un punto a otro del grafo peatonal; en cada parada, miran o charlan con un vecino
        if (a.wait > 0) {
          a.wait -= dt;
          if (a.mode === 'charla') { g = 'charla'; const p = a.with; if (p?.active) a.h += wrap(Math.atan2(p.x - a.x, -(p.z - a.z)) - a.h) * Math.min(1, dt * 3); }
          if (a.wait <= 0) { if (a.with) { a.with.ext = false; if (a.with.state === 'ext') a.with.state = 'walk'; } a.with = null; a.mode = 'ronda'; }
        } else if (!a.route) {
          const G0 = pieGoal(a), n0 = nearestNode(a.x, a.z, false), n1 = nearestNode(G0.x, G0.z, false);
          a.route = (n0 && n1 && pedRoute(n0, n1, 1200)) || [{ x: G0.x, z: G0.z }];
          a.ri = 0; a.entra = !!G0.entra;
        } else {
          const q = a.route[a.ri];
          if (!q) { a.route = null; return; }
          sp = AGP.ronda;
          if (pieWalkTo(a, q.x, q.z, sp, dt)) {
            a.ri++;
            if (a.ri >= a.route.length) {
              a.route = null;
              if (a.entra) { a.dentro = true; a.wait = 15 + Math.random() * 30; a.fig.visible = false; stats.entradasJefatura = (stats.entradasJefatura || 0) + 1; return; }
              // ¿un vecino cerca? se para a charlar
              let who = null;
              for (const p of npc.pedestrians) if (p.active && !p.ext && !p.rag && p.state === 'walk' && Math.hypot(p.x - a.x, p.z - a.z) < 4) { who = p; break; }
              if (who && Math.random() < 0.6) { a.mode = 'charla'; a.with = who; who.ext = true; who.state = 'ext'; who.v = 0; who.h = Math.atan2(a.x - who.x, -(a.z - who.z)); a.wait = 5 + Math.random() * 8; stats.charlas = (stats.charlas || 0) + 1; }
              else a.wait = 2 + Math.random() * 6;
            }
          }
        }
      }
      // vista: cada 0,25 s. Ve el coche denunciado de cerca, o un sospechoso que buscan
      a.seeT -= dt;
      if (a.seeT <= 0 && a.mode !== 'persigue') {
        a.seeT = 0.25;
        a.sees = dP < 45 && pieSeesPlayer(a, 45);
        if (a.sees && !grace && !sensitive()) {
          if (pp.car && ps.car?.denunciado && !ps.car.reconocido && dP < 20) { reconoce(ps.car, a); pieActua(a, 'robo'); }
          else if (nivel() >= 1 && recognizes(a, dP)) {
            seenT = 0; lastKnown.x = pp.x; lastKnown.z = pp.z; lastKnown.vx = pp.vx; lastKnown.vz = pp.vz; lastKnown.t = now;
            if (a.mode === 'ronda' || a.mode === 'charla') { if (a.with) { a.with.ext = false; a.with.state = 'walk'; a.with = null; } a.wait = 0; pieActua(a, 'busca'); }
          }
        }
      }
      // dibujo
      a.fig.visible = !far && dCam < 260;
      if (a.fig.visible) {
        a.fig.position.set(a.x, terrain.height(a.x, a.z), a.z); a.fig.rotation.y = -a.h;
        gesture(a.fig, dt, sp, g || (a.radioT > 0 ? 'radio' : null));
      }
    }

  // testigo a pie: a < 35 m con línea de vista
  function pieWitness(x, z) {
    for (const a of pie) {
      if (a.dentro || a.mode === 'captura') continue;
      const d = Math.hypot(a.x - x, a.z - z); if (d > 35) continue;
      if (los(a.x, a.z, x, z, 1.5) && !collider.sightBlocked?.(a.x, a.z, x, z)) return a;
    }
    return null;
  }

  const stats = { ms: 0, msMax: 0, intentos: 0, sinTestigos: 0, init: 0 };
  let msAcc = 0, msN = 0;
  readPlayer(); spawnPatrol(patrols[0], 50, 200, true);
  patrols.slice(1).forEach(v => parkAtBase(v));
  let initDone = false;
  function update(dt) {
    const tA = performance.now();
    dt = Math.min(dt, 0.05); now += dt;
    readPlayer();
    if (!initDone) { initDone = true; if (!patrols[0].active || patrols[0].mode === 'base') spawnPatrol(patrols[0], 50, 200, true); }
    grace = Math.max(0, grace - dt);
    for (const k in cd) if (cd[k] < now - 60) delete cd[k];
    watch(dt); hornCheck();
    brain(dt);
    const night = ctx.ambience?.night ?? 0;
    for (const v of patrols) if (v.active) { steerPatrol(v, dt); if (v.mode !== 'base') separate(v, dt); }
    for (const v of patrols) render(v, dt, night);
    controlTick(dt, night);
    // agente del sermón
    pieTick(dt);
    capTick(dt); fadeTick(dt);
    if (cap) { /* el agente lo mueve capTick */ }
    else if (agentT > 0) { agentT -= dt; gesture(agent, dt, 0, 'charla'); if (agentT <= 0) agent.visible = false; }
    else agentTick(dt);
    payCheck(dt);
    sirenUpdate(dt);
    // interfaz
    if (alertT > 0 && (alertT -= dt) <= 0) alertEl.classList.add('is-off');
    if (ticketT > 0 && (ticketT -= dt) <= 0) ticket.classList.add('is-off');
    renderMeter(dt);
    mkT -= dt; if (mkT <= 0) { mkT = 0.25; publishMarkers(); }
    mapT -= dt; if (mapT <= 0) { mapT = 0.3; root.classList.toggle('is-hidden', !!document.querySelector('.hud.is-map-open')); }
    if (payRing.visible) { payRing.children[0].material.opacity = 0.4 + 0.25 * Math.sin(now * 3); payRing.children[2].position.y = 3.8 + Math.sin(now * 1.6) * 0.12; }
    const ms = performance.now() - tA; msAcc += ms; msN++;
    if (msN >= 60) { stats.ms = msAcc / msN; msAcc = 0; msN = 0; }
    stats.msMax = Math.max(stats.msMax * 0.995, ms);
  }

  stats.init = performance.now() - t0;
  console.info(`policia: ${lanes.length} carriles (${lanes.length - RG.lanes.length} a contramano para emergencias), ${stops.length} stops, ${zones.length} plazas/parques, Ayuntamiento en (${ayto.x.toFixed(1)}, ${ayto.z.toFixed(1)}), init ${stats.init.toFixed(0)} ms`);
  return {
    update,
    get nivel() { return nivel(); },
    get lio() { return heat; },
    patrullas: patrols, controles, get control() { return ctrl; },
    limpiar() { const antes = nivel(); clearAll(); payRing.visible = false; if (antes) emit('nivel', { nivel: 0, antes }); },
    avisar, get sospechoso() { return susp; }, get agente() { return ag; }, get avisos() { return avisos; },
    agentesPie: pie, jefatura, entradas, get detencion() { return fade ? { fase: fade.moved ? 'fuera' : 'fundido', t: fade.t } : cap ? { fase: 'captura', t: cap.t } : ag?.modo === 'detiene' ? { fase: 'alto', t: ag.t } : null; },
    on(name, fn) { (listeners[name] ||= []).push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn); }; },
    stats,
    _debug: { tryControl, endControl, infraction, witness, setLio: v => { heat = clamp(v, 0, MAXLIO); }, fine: (voluntaria = false) => fineNow(Math.max(1, nivel()), voluntaria, patrols.find(v => v.active)), ayto, stops, zones, lastKnown, get seenT() { return seenT; }, get hidden() { return hidden; }, onewayAt, casco, inZone, plan, nearestLane, route, spawnPatrol, parkAtBase, salir, raise, reconoce, startStop, capture, get riseT() { return riseT; }, get grace() { return grace; }, set grace(v) { grace = v; } },
  };
}
