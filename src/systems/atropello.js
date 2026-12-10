// Atropellos, caídas y heridos: muñeco articulado (people.js) para vecinos y jugador.
//
// · Un vehículo que alcanza a alguien a más de ~5 km/h (relativos) lo convierte en muñeco: el paragolpes barre
//   las piernas, el cuerpo cae sobre el capó, la cabeza puede dar contra el parabrisas (que se agrieta) y sale
//   despedido o resbala al suelo según la velocidad y el punto del golpe. La persona se lleva su cantidad de
//   movimiento del coche (reacción) y el capó se abolla.
// · Lesiones según la velocidad del golpe y el golpe en la cabeza: a poca velocidad se cae, se levanta dolorida
//   y cojea (y protesta); con más, queda herida en el suelo, la gente se acerca, alguien llama al 112 y llega la
//   ambulancia (src/systems/ambulancia.js), que la atiende y se la lleva. Sin sangre ni recrearse: realista y serio.
// · El jugador también: atropellos y caídas fuertes → muñeco, salud (player.herir) y, si no puede levantarse,
//   se despierta en el centro de salud.
// · A pie, chocar con alguien es un contacto de verdad (player.js): se frenan; corriendo, a veces se cae.
//
// API (ctx.atropello): victimas (lista), golpear(quien, vx, vy, vz) (pruebas), heridos(), stats, estadoDe(p),
//   on(evento, fn): 'atropello' {x,z,v,quien,porJugador,lesion} · 'herido' {x,z,victima} · 'levanta' {…}.
// Fase 2: los conductores (npc.js) y los testigos (testigos.js) reaccionan a estos eventos.
import * as People from '../people.js';
import { CAR_DIMS } from '../models.js';
import { npcMass } from '../player.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const H = 1 / 120;
const MAXRAG = 6;

// perfil superior (m sobre el suelo) de cada tipo de vehículo según la posición longitudinal lo (desde el centro)
function carTop(lo, hl) {
  const s = lo * 2.025 / hl;
  if (s > 1.95) return 0.62;
  if (s > 0.78) return 0.73 + (1.95 - s) * 0.155;
  if (s > 0) return 0.91 + (0.78 - s) / 0.78 * 0.6;
  if (s > -1.5) return 1.53;
  return Math.max(0.95, 1.53 - (-1.5 - s) * 1.1);
}
const TOPS = {
  car: carTop,
  van: (lo, hl) => (lo > hl - 0.35 ? 1.05 : lo > hl - 0.9 ? 1.1 + (hl - 0.35 - lo) * 0.9 : lo > hl - 1.5 ? 1.6 + (hl - 0.9 - lo) * 0.6 : 2.0),
  bus: () => 2.9, moto: () => 0.95, tractor: (lo, hl) => (lo > hl - 1.2 ? 1.3 : 2.4), patrol: carTop, amb: (lo, hl) => (lo > hl - 0.4 ? 1.0 : lo > hl - 1.1 ? 1.3 + (hl - 0.4 - lo) * 0.7 : 2.5),
};
const LINES = {
  bump: ['¡Eh, cuidado!', '¡Mira por dónde vas!', '¡Uy! ¿Tienes prisa o qué?', 'Perdona, ¿eh?', '¡Que no estás solo en la acera!'],
  leve: ['¡¿Pero usted está loco?!', '¡Mire por dónde va!', '¡Ay, mi pierna…!', '¡Casi me mata!', 'Me ha dado de lleno…'],
  dolor: ['Ay…', 'No me puedo levantar…', 'Me duele mucho la pierna…', 'Llamad a alguien, por favor…'],
  curioso: ['¡Ay, Dios mío!', '¿Está usted bien?', '¡No lo mováis!', '¡Qué barbaridad!', 'Iba muy rápido…', 'Tranquilo, que ya viene la ambulancia'],
  llama: ['¿112? Ha habido un atropello…', 'Sí, aquí en Palomares, una persona en el suelo…', 'Respira, pero no se levanta…'],
};

export function init(ctx) {
  const { scene, terrain, player, collider } = ctx;
  const ps = player.state;
  const listeners = {};
  const emit = (n, d) => { for (const fn of listeners[n] || []) { try { fn(d); } catch (e) { console.warn(e); } } };
  let now = 0, seed = 12345;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const say = (who, a, secs, cls) => ctx.bocadillos?.decir(who, typeof a === 'string' ? a : pick(a), secs, { cls });
  const stats = { ms: 0, msMax: 0, golpes: 0, activos: 0 };
  const victims = [];

  // ------------------------------------------------------------ vehículos como cajas móviles
  const boxPool = []; let nBox = 0;
  function box() { const b = boxPool[nBox] || (boxPool[nBox] = { J: { x: 0, z: 0, n: 0, px: 0, pz: 0, py: 0, head: 0 } }); nBox++; return b; }
  function movers() {
    nBox = 0; const out = moverList; out.length = 0;
    for (const c of player.cars || []) {
      const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
      const b = box(); Object.assign(b, { x: c.x, z: c.z, h: c.heading, hl: CAR_DIMS.length / 2 - Math.min(c.dano?.crush?.f || 0, 0.5) * 0.5, hw: CAR_DIMS.width / 2, y0: c.y - 0.02, vx: fx * c.speed - fz * c.vl, vz: fz * c.speed + fx * c.vl, w: c.yawRate, top: carTop, car: c, npc: null, m: 1250, byPlayer: c === ps.car && ps.mode === 'coche' });
      out.push(b);
    }
    const veh = ctx.npc?.vehicles || [];
    for (const v of veh) if (v.active) addNpc(v, v.tp?.bus ? 'bus' : v.tp?.moto ? 'moto' : v.tp?.tractor ? 'tractor' : v.type === 'van' ? 'van' : 'car');
    for (const v of ctx.policia?.patrullas || []) if (v.active) addNpc(v, 'patrol');
    for (const v of ctx.ambulancia?.vehiculos || []) if (v.active) addNpc(v, 'amb');
    return out;
  }
  const moverList = [];
  function addNpc(v, kind) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), sp = v.choque ? 0 : (v.v || 0);
    const b = box();
    Object.assign(b, { x: v.x, z: v.z, h: v.h, hl: v.halfL || 2.05, hw: v.halfW || 0.9, y0: terrain.height(v.x, v.z) - 0.02, vx: fx * sp + (v.choque?.vx || 0), vz: fz * sp + (v.choque?.vz || 0), w: v.choque ? v.choque.w : (v.yawRate || 0), top: TOPS[kind] || carTop, car: null, npc: v, m: npcMass(v).m, byPlayer: false, kind });
    moverList.push(b);
  }

  // ------------------------------------------------------------ entorno del muñeco
  const wallOpt = { mask: 1, footY: 0, groundY: 0, skipFree: true };
  const env = {
    ground: (x, z) => terrain.height(x, z),
    walls: (p, r, y) => { wallOpt.groundY = terrain.height(p.x, p.z); wallOpt.footY = y - r; return collider.resolve(p, r, wallOpt); },
    boxes: [],
  };

  // ------------------------------------------------------------ crear un muñeco
  const R0 = new Float32Array(9);
  function startPed(p, mv, pv) {
    const L = p.look, a = p.anim;
    const pose = a.pose || a.tgt;
    const rd = People.ragdollFromPose(L, pose, p.x, (p.y ?? terrain.height(p.x, p.z)) + (p.lift || 0), p.z, p.pitch || 0, -(p.h || 0) + (p.spin || 0), p.roll || 0);
    People.ragdollVel(rd, pv.x, 0, pv.z, H);
    const vic = { kind: 'ped', p, rd, look: L, P: new Float32Array(People.POSE_N), estado: 'aire', t: 0, quietoT: 0, salud: 100, lesion: 0, porJugador: !!mv?.byPlayer, mover: mv, rootX: p.x, rootZ: p.z, h: p.h || 0, hit0: 0, getT: 0, waitT: 0, carDone: false };
    p.rag = vic; p.fall = null; p.dog = null;
    if (p.follower) { p.follower.lead = null; p.follower = null; } if (p.lead) { p.lead.follower = null; p.lead = null; }
    own(p);
    victims.push(vic);
    return vic;
  }
  function own(p) { p.state = 'rag'; p.v = 0; p.pitch = p.roll = p.lift = p.spin = 0; p.akey = 'rag'; }
  function startPlayer(mv, pv) {
    const person = player.person, u = person.userData;
    const R = People.rootYXZ(R0, 0, -ps.heading, 0);
    const rd = People.makeRagdoll(u.look, R, ps.x, ps.y, ps.z, u.anim.pose);
    People.ragdollVel(rd, pv.x, pv.y || 0, pv.z, H);
    const vic = { kind: 'jugador', p: null, rd, look: u.look, P: new Float32Array(People.POSE_N), estado: 'aire', t: 0, quietoT: 0, salud: ps.salud, lesion: 0, porJugador: false, mover: mv, rootX: ps.x, rootZ: ps.z, h: ps.heading, getT: 0, waitT: 0, carDone: false };
    ps.rag = vic; ps.vx = ps.vz = ps.vy = 0; ps.air = false;
    victims.push(vic);
    return vic;
  }

  // ------------------------------------------------------------ detección de golpes
  const pvBuf = { x: 0, z: 0 };
  function pedVel(p) { pvBuf.x = Math.sin(p.h || 0) * (p.v || 0); pvBuf.z = -Math.cos(p.h || 0) * (p.v || 0); return pvBuf; }
  function inBox(b, x, z, m) {
    const fx = Math.sin(b.h), fz = -Math.cos(b.h), dx = x - b.x, dz = z - b.z;
    return Math.abs(dx * fx + dz * fz) < b.hl + m && Math.abs(-dx * fz + dz * fx) < b.hw + m;
  }
  function pointVel(b, x, z, out) { out.x = b.vx - b.w * (z - b.z); out.z = b.vz + b.w * (x - b.x); return out; }
  const _pv = { x: 0, z: 0 };
  function detect(list) {
    if (victims.length >= MAXRAG) return;
    const peds = ctx.npc?.pedestrians || [];
    for (const b of list) {
      const sp = Math.hypot(b.vx, b.vz) + Math.abs(b.w) * b.hl;
      if (sp < 1.3) continue;
      // vecinos
      for (const p of peds) {
        if (!p.active || p.rag || p.state === 'board') continue;
        const dx = p.x - b.x, dz = p.z - b.z; if (dx * dx + dz * dz > (b.hl + 1.5) ** 2) continue;
        if (!inBox(b, p.x, p.z, 0.28)) {
          // por los pelos: el coche del jugador le pasa rozando o frena encima → susto, protesta y mirada
          if (b.byPlayer && sp > 1.0 && p.state !== 'sit' && !p.ext && inBox(b, p.x, p.z, 0.75) && now - (p.bumpT || -9) > 4) {
            p.bumpT = now; p.headYawT = -clamp(wrap(Math.atan2(b.x - p.x, -(b.z - p.z)) - p.h), -1.15, 1.15); p.headT = 3;
            say(p, sp > 4 ? LINES.leve : LINES.bump, 2.4, 'is-angry'); stats.sustos = (stats.sustos || 0) + 1;
            emit('susto', { x: p.x, z: p.z, ped: p, v: sp, porJugador: true });
          }
          continue;
        }
        if (p.state === 'sit' && b.npc) continue;
        pointVel(b, p.x, p.z, _pv); const v = pedVel(p);
        const rel = Math.hypot(_pv.x - v.x, _pv.z - v.z);
        if (rel < (b.npc ? 2.5 : 0.5)) continue;          // (el tráfico que se arrima despacio solo aparta: npc.js)
        // a poca velocidad (coche que frena, maniobra): un empujón, no un atropello. Se aparta trastabillando y
        // protesta; solo una persona mayor o un niño puede llegar a caerse, y ya con algo de velocidad.
        if (b.car && rel < 3.2) {
          const L = p.look || {}, pf = rel > 2.2 ? (L.elder ? 0.5 : L.child ? 0.35 : 0.06) : 0;
          if (!(rnd() < pf)) { stumble(p, b, rel); continue; }
        }
        hit(startPed(p, b, v), b, rel);
        if (victims.length >= MAXRAG) return;
      }
      // el jugador a pie
      if (ps.mode === 'pie' && !ps.rag && !(b.car && b.car === ps.car && false) && ps.ko <= 0) {
        if (ps.y > terrain.height(ps.x, ps.z) + 1.0) continue;
        if (!inBox(b, ps.x, ps.z, 0.3)) continue;
        pointVel(b, ps.x, ps.z, _pv);
        const rel = Math.hypot(_pv.x - ps.vx, _pv.z - ps.vz);
        if (rel < 1.6) continue;
        hit(startPlayer(b, { x: ps.vx, z: ps.vz }), b, rel);
      }
    }
  }
  // ------------------------------------------------------------ empujón a poca velocidad: trastabillar y protestar
  const tropiezos = new Map();       // p → { vx, vz, t, dur, car, said }
  function stumble(p, b, rel) {
    if (tropiezos.has(p) || p.ext || curiosos.has(p)) return;
    // hacia fuera de la carrocería por el lado más cercano (el paragolpes empuja; nadie queda debajo)
    const fx = Math.sin(b.h), fz = -Math.cos(b.h), dx = p.x - b.x, dz = p.z - b.z, lo = dx * fx + dz * fz, la = -dx * fz + dz * fx;
    let nx, nz;
    if (b.hl - Math.abs(lo) < b.hw - Math.abs(la) + 0.25) { const s = Math.sign(lo || 1), side = Math.sign(la || (rnd() - 0.5)) * 0.45; nx = fx * s - fz * side; nz = fz * s + fx * side; }
    else { const s = Math.sign(la || 1); nx = -fz * s; nz = fx * s; }
    const nl = Math.hypot(nx, nz) || 1, k = 0.9 + rel * 0.55;
    tropiezos.set(p, { vx: nx / nl * k, vz: nz / nl * k, t: 0, dur: 0.55 + rel * 0.18, car: b.car, said: false, rel });
    p.ext = true; p.state = 'ext'; p.v = 0;
    stats.empujones = (stats.empujones || 0) + 1;
    emit('empujon', { x: p.x, z: p.z, ped: p, v: rel, coche: b.car, porJugador: !!b.byPlayer });
  }
  function stumbleTick(dt) {
    for (const [p, s] of tropiezos) {
      s.t += dt;
      if (!p.active || p.rag) { tropiezos.delete(p); p.ext = false; continue; }
      const a = p.anim, c = s.car;
      let sp = 0;
      if (s.t < s.dur) {
        // trastabilla: unos pasos rápidos hacia fuera que se frenan, el cuerpo echado hacia atrás
        const e = 1 - s.t / s.dur, vx = s.vx * e, vz = s.vz * e; sp = Math.hypot(vx, vz);
        const q = { x: p.x + vx * dt, z: p.z + vz * dt }; collider.resolve(q, 0.3);
        if (!collider.crosses(p.x, p.z, q.x, q.z)) { p.x = q.x; p.z = q.z; }
        People.poseLoco(a, a.tgt, dt, sp * 1.3, p.look);
        People.overlayShock(a, a.tgt, dt, Math.min(1, e * 1.4));
      } else {
        // se encara con el coche y protesta (gesto con la mano)
        if (c) p.h += wrap(Math.atan2(c.x - p.x, -(c.z - p.z)) - p.h) * Math.min(1, dt * 5);
        People.poseLoco(a, a.tgt, dt, 0, p.look);
        a.talkW = lerp(a.talkW || 0, 1, Math.min(1, dt * 3)); People.overlayTalk(a, a.tgt, dt, a.talkW);
        if (s.t > s.dur + 0.4 && s.t < s.dur + 2.2) People.overlayFist?.(a, a.tgt, dt, 0.7);
        if (!s.said) { s.said = true; say(p, s.rel > 2 ? LINES.leve : LINES.bump, 2.8, 'is-angry'); }
        if (s.t > s.dur + 3.2) { tropiezos.delete(p); p.ext = false; a.talkW = 0; p.state = 'walk'; p.to = null; p.headYawT = 0; continue; }
      }
      if (c) { p.headYawT = -clamp(wrap(Math.atan2(c.x - p.x, -(c.z - p.z)) - p.h), -1.15, 1.15); p.headYaw = lerp(p.headYaw || 0, p.headYawT, Math.min(1, dt * 4)); a.lookY = p.headYaw; }
      p.y = terrain.height(p.x, p.z); p.v = sp; p.akey = 'loco';
    }
  }

  function hit(vic, b, rel) {
    stats.golpes++;
    vic.hit0 = rel; vic.boxRef = b.car || b.npc;
    const x = vic.rd.x[0], z = vic.rd.x[2];
    // el coche pierde la cantidad de movimiento que se lleva la persona (choque casi plástico)
    if (b.car && player.bodyFromCar) {
      const B = player.bodyFromCar(b.car, {}), mP = vic.rd.W, k = mP / (mP + B.m);
      const rvx = B.vx - (vic.kind === 'jugador' ? ps.vx : pedVel(vic.p).x), rvz = B.vz - (vic.kind === 'jugador' ? ps.vz : pedVel(vic.p).z);
      B.vx -= rvx * k; B.vz -= rvz * k; B.w -= ((x - B.x) * -rvz * k - (z - B.z) * -rvx * k) * B.m / B.I * 0.5;
      player.carFromBody(b.car, B);
    }
    // la chapa: abolladura en el capó (objeto estrecho) proporcional a la energía del golpe
    const mP = vic.rd.W, mC = b.m || 1250, E = 0.5 * (mP * mC / (mP + mC)) * rel * rel;
    const fx = Math.sin(b.h), fz = -Math.cos(b.h), nx = -(x - b.x), nz = -(z - b.z), nl = Math.hypot(nx, nz) || 1;
    if (b.car) player.damageCar?.(b.car, x, z, nx / nl, nz / nl, E, { narrow: true, y: 0.75 });
    else if (b.npc) player.damageNpc?.(b.npc, x, z, nx / nl, nz / nl, E);
    void fx; void fz;
    // el que conduce frena (los del tráfico, a fondo: Fase 2 → su reacción en npc.js)
    if (b.npc) { b.npc.stun = Math.max(b.npc.stun || 0, 2.5); b.npc.atropello = now; }
    vic.porJugador = !!b.byPlayer;
    if (b.byPlayer) {
      player.shake?.(Math.min(0.6, 0.1 + rel * 0.03));
      if (ctx.npc?.emit) ctx.npc.emit('pedHit', { x, z, speed: rel, ped: vic.p, jugador: vic.kind === 'jugador' });
      else ctx.policia?._debug?.infraction?.('atropello', x, z, null, vic.p);
    }
    player.emit?.({ type: 'atropello', x, z, v: rel, quien: vic.kind });
    emit('atropello', { x, z, v: rel, quien: vic.kind, victima: vic, porJugador: vic.porJugador, vehiculo: b.npc || b.car });
  }

  // a pie: choque con un vecino (player.js → onBump): protesta y, corriendo, a veces se cae
  player.onBump = (p, vn) => {
    if (!p || p.rag) return;
    if (now - (p.bumpT || -9) < 2.5) return;
    p.bumpT = now;
    const L = p.look || {};
    const fallP = vn > 4.5 ? (L.elder ? 0.65 : L.child ? 0.5 : 0.3) : vn > 3 ? (L.elder ? 0.3 : 0.08) : 0;
    if (rnd() < fallP && victims.length < MAXRAG) {
      const s = ps, nx = p.x - s.x, nz = p.z - s.z, nl = Math.hypot(nx, nz) || 1;
      const vic = startPed(p, null, { x: nx / nl * vn * 0.7, z: nz / nl * vn * 0.7 });
      vic.porJugador = true; vic.empujon = true;
      // un empujón en el pecho: la parte de arriba sale hacia atrás
      for (const i of [1, 2, 3, 4, 5]) { vic.rd.xp[i * 3] -= nx / nl * vn * 0.35 * H; vic.rd.xp[i * 3 + 2] -= nz / nl * vn * 0.35 * H; }
      say(p, pick(LINES.bump), 2.4, 'is-angry');
      emit('caida', { x: p.x, z: p.z, victima: vic, porJugador: true });
      return;
    }
    // se tambalea, se queja y le mira mal
    if (p.state !== 'sit' && p.state !== 'chat') { p.state = 'angry'; p.timer = 1.6; }
    p.headYawT = 0; p.headT = 2;
    say(p, pick(LINES.bump), 2.2, 'is-angry');
    emit('empujon', { x: p.x, z: p.z, ped: p, v: vn });
  };
  // caída fuerte del jugador (desde un muro, un tejado…): muñeco
  player.onFall = vy => { if (!ps.rag && victims.length < MAXRAG) { const v = startPlayer(null, { x: ps.vx, y: -vy, z: ps.vz }); v.caida = true; } };
  player.onFootHit = true;       // (player.js: los atropellos al jugador los lleva este sistema)

  // ------------------------------------------------------------ lesiones
  function injury(vic) {
    const rd = vic.rd;
    const v = Math.max(vic.hit0 || 0, rd.carHit);
    // la velocidad del golpe manda; el golpe de la cabeza (parabrisas, suelo) suma, acotado (el muñeco por
    // partículas tiene picos numéricos que no son golpes reales)
    let n = 2.2 * Math.pow(vic.hit0 || v, 1.35) + clamp(rd.headHit - 6, 0, 8) * 3;
    if (vic.empujon) n = Math.min(n, 12) + 3;
    const L = vic.look; if (L?.elder) n *= 1.35; if (L?.child) n *= 1.15;
    return n;
  }

  // ------------------------------------------------------------ simulación y pose
  const Ry = new Float32Array(9), _wake = { x: 0, z: 0 };
  function simulate(vic, dt, list) {
    const rd = vic.rd;
    // cajas cercanas (vehículos)
    env.boxes.length = 0;
    const px = rd.x[0], pz = rd.x[2];
    for (const b of list) {
      if ((b.x - px) ** 2 + (b.z - pz) ** 2 > (b.hl + 4) ** 2) continue;
      b.J.x = b.J.z = 0; b.J.n = 0; b.J.px = b.J.pz = b.J.py = 0; b.J.head = 0;
      env.boxes.push(b);
    }
    const n = Math.max(1, Math.round(dt / H));
    for (let i = 0; i < n; i++) {
      if (rd.asleep && !env.boxes.some(b => Math.hypot(b.vx, b.vz) > 0.3)) break;
      People.stepRagdoll(rd, dt / n, env);
    }
    // reacción sobre los coches sueltos (la persona se lleva su cantidad de movimiento)
    for (const b of env.boxes) {
      if (!b.J.n) continue;
      if (b.car) {
        // cabeza contra el parabrisas
        if (b.J.head > 5.5 && b.J.py / b.J.n > 0.85 && b.car.dano && !b.car.dano.parabrisas) { b.car.dano.parabrisas = 1; b.car.dano.ver++; b.car.dano.fx.push({ tipo: 'luna', lo: 0.5, la: 0 }); }
      }
      if (b.npc && b.J.head > 5.5 && b.npc.dano && !b.npc.dano.parabrisas) { b.npc.dano.parabrisas = 1; b.npc.dano.ver++; }
    }
    // quieto
    const sp = People.ragdollSpeed(rd, H);
    if (sp < 0.12) vic.quietoT += dt; else vic.quietoT = 0;
    if (vic.quietoT > 1.2 && !rd.asleep) rd.asleep = true;
    if (sp > 0.4) rd.asleep = false;
    // por si acaso: nada de NaN ni muñecos bajo tierra o en el cielo
    let bad = false; for (let i = 0; i < rd.x.length; i++) if (!Number.isFinite(rd.x[i])) { bad = true; break; }
    if (bad) {
      const p0 = vic.kind === 'jugador' ? { x: ps.x, z: ps.z } : { x: vic.rootX, z: vic.rootZ };
      const R = People.rootYXZ(Ry, 0, -vic.h, 0);
      const r2 = People.makeRagdoll(vic.look, R, p0.x, terrain.height(p0.x, p0.z), p0.z, vic.P.every(Number.isFinite) ? vic.P : new Float32Array(People.POSE_N));
      vic.rd = r2; stats.nanFix = (stats.nanFix || 0) + 1;
    }
  }
  // raíz del dibujo: la pelvis en planta, pero fuera de cualquier vehículo (npc.js no debe volver a «atropellarlo»)
  function rootFor(vic, list) {
    let x = vic.rd.x[0], z = vic.rd.x[2], skip = null;
    for (const b of list) {
      if (!inBox(b, x, z, 0.4)) continue;
      if (b.car?.body) skip = b.car.body; else if (b.npc?.body) skip = b.npc.body;
      const fx = Math.sin(b.h), fz = -Math.cos(b.h), dx = x - b.x, dz = z - b.z, lo = dx * fx + dz * fz, la = -dx * fz + dz * fx;
      if (b.hl + 0.45 - Math.abs(lo) < b.hw + 0.45 - Math.abs(la)) { const k = Math.sign(lo || 1) * (b.hl + 0.45) - lo; x += fx * k; z += fz * k; }
      else { const k = Math.sign(la || 1) * (b.hw + 0.45) - la; x += -fz * k; z += fx * k; }
    }
    _wake.x = x; _wake.z = z;
    if (collider.crosses(vic.rd.x[0], vic.rd.x[2], x, z, skip)) { _wake.x = vic.rd.x[0]; _wake.z = vic.rd.x[2]; }
    return _wake;
  }
  function writePose(vic, list) {
    const r = rootFor(vic, list);
    vic.rootX = r.x; vic.rootZ = r.z;
    const ry = terrain.height(r.x, r.z);
    const R = People.rootYXZ(Ry, 0, -vic.h, 0);
    if (vic.estado === 'levanta') return;          // la escribe getup()
    People.ragdollPose(vic.rd, vic.P, R, r.x, ry, r.z);
    applyPose(vic, vic.P, R, r.x, ry, r.z);
  }
  function applyPose(vic, P, R, x, y, z) {
    if (vic.kind === 'ped') {
      const p = vic.p;
      p.x = x; p.z = z; p.h = vic.h; p.y = y; own(p);
      p.anim.tgt.set(P); p.anim.pose.set(P); p.anim.key = 'rag'; p.anim.fade = 1;
    } else {
      const person = player.person;
      person.position.set(0, 0, 0); person.rotation.set(0, 0, 0);
      People.writeFigurePose(person, P, R, x, y, z);
      ps.x = vic.rd.x[0]; ps.z = vic.rd.x[2]; ps.y = terrain.height(ps.x, ps.z); ps.speed = 0;
    }
  }
  // levantarse: de la pose del suelo a la de pie, pasando por la de incorporarse (people.js/poseGetup)
  const GP = new Float32Array(People.POSE_N);
  function getup(vic, dt) {
    vic.getT += dt;
    const dur = vic.lesion > 30 ? 2.6 : 1.7, t = clamp(vic.getT / dur, 0, 1);
    const a = vic.kind === 'ped' ? vic.p.anim : player.person.userData.anim;
    const e = t < 0.35 ? 0 : (t - 0.35) / 0.65;
    People.poseGetup(a, GP, dt, vic.look, e * e * (3 - 2 * e));
    const k = clamp(t / 0.4, 0, 1), w = k * k * (3 - 2 * k);
    for (let i = 0; i < GP.length; i++) GP[i] = lerp(vic.P0[i], GP[i], w);
    const x = vic.rootX, z = vic.rootZ, y = terrain.height(x, z);
    const R = People.rootYXZ(Ry, 0, -vic.h, 0);
    applyPose(vic, GP, R, x, y, z);
    if (vic.kind === 'jugador') { ps.x = x; ps.z = z; }
    return t >= 1;
  }
  function release(vic) {
    const i = victims.indexOf(vic); if (i >= 0) victims.splice(i, 1);
    if (vic.kind === 'ped') {
      const p = vic.p; p.rag = null;
      if (!p.active) return;
      p.anim.limp = vic.lesion > 10 ? clamp(vic.lesion / 45, 0.3, 1) : 0;
      if (p.anim.limp > 0) { p.limpUntil = now + 40 + vic.lesion * 2; if (!p.speed0) p.speed0 = p.look.speed; p.look.speed = p.speed0 * (1 - 0.45 * p.anim.limp); limping.add(p); }
      if (vic.porJugador) { p.state = 'angry'; p.timer = 2.2; say(p, LINES.leve, 2.8, 'is-angry'); }
      else { p.state = 'walk'; p.to = null; }
      p.anim.key = 'rag'; p.akey = 'loco';
    } else {
      ps.rag = null;
      player.person.position.set(ps.x, ps.y, ps.z);
      ps.cojera = Math.max(ps.cojera, clamp(vic.lesion / 40, 0, 1));
    }
    emit('levanta', { victima: vic });
  }
  const limping = new Set();
  function limpTick() {
    for (const p of limping) {
      if (!p.active || now > p.limpUntil) { p.anim.limp = 0; if (p.speed0) p.look.speed = p.speed0; limping.delete(p); }
    }
  }

  // ------------------------------------------------------------ heridos: curiosos y ambulancia
  const curiosos = new Map();         // ped → { vic, x, z, h, papel, t }
  function gather(vic) {
    const peds = ctx.npc?.pedestrians || []; if (!peds.length) return;
    const x = vic.rd.x[0], z = vic.rd.x[2];
    const cand = peds.filter(p => p.active && !p.rag && !curiosos.has(p) && p.state !== 'sit' && p.state !== 'board' && p.state !== 'busq' && Math.hypot(p.x - x, p.z - z) < 35 && !collider.crosses(p.x, p.z, x, z))
      .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, 4);
    cand.forEach((p, i) => {
      const ang = i * 1.7 + rnd() * 0.6, r = 1.7 + rnd() * 1.2;
      let tx = x + Math.cos(ang) * r, tz = z + Math.sin(ang) * r;
      const q = { x: tx, z: tz }; if (collider.resolve(q, 0.35)) { tx = q.x; tz = q.z; }
      curiosos.set(p, { vic, x: tx, z: tz, papel: i === 0 ? 'llama' : i === 1 ? 'graba' : 'mira', t: 0, said: false });
      p.state = 'cur'; p.v = 0;
    });
  }
  function curiosoTick(dt) {
    for (const [p, c] of curiosos) {
      c.t += dt;
      if (!p.active || !victims.includes(c.vic) || c.t > 90 || c.vic.estado === 'recogido') { curiosos.delete(p); if (p.active && p.state === 'cur') { p.state = 'walk'; p.to = null; } continue; }
      const dx = c.x - p.x, dz = c.z - p.z, d = Math.hypot(dx, dz);
      const a = p.anim;
      const vx = c.vic.rd.x[0], vz = c.vic.rd.x[2];
      let speed = 0;
      if (d > 0.3) {
        speed = Math.min(p.look.speed * 1.25, d * 1.5 + 0.4);
        const nx = p.x + dx / d * speed * dt, nz = p.z + dz / d * speed * dt;
        const q = { x: nx, z: nz }; collider.resolve(q, 0.3);
        if (!collider.crosses(p.x, p.z, q.x, q.z)) { p.x = q.x; p.z = q.z; }
        p.h += wrap(Math.atan2(dx, -dz) - p.h) * Math.min(1, dt * 6);
      } else p.h += wrap(Math.atan2(vx - p.x, -(vz - p.z)) - p.h) * Math.min(1, dt * 4);
      p.state = 'cur'; p.v = speed;
      People.poseLoco(a, a.tgt, dt, speed, p.look);
      const close = d < 0.5;
      a.talkW = lerp(a.talkW || 0, close && c.papel === 'mira' ? 0.6 : 0, Math.min(1, dt * 3));
      if (a.talkW > 0.01) People.overlayTalk(a, a.tgt, dt, a.talkW);
      if (close && c.papel === 'llama') People.overlayPhone(a, a.tgt, dt, 1);
      if (close && c.papel === 'graba') People.overlayFilm(a, a.tgt, dt, 1);
      if (close && c.papel === 'mira' && c.t < 6) People.overlayShock(a, a.tgt, dt, clamp(1 - c.t / 6, 0, 1));
      p.akey = 'loco';
      if (close && !c.said && c.t > 1.5 + (p.i % 4) * 0.7) { c.said = true; say(p, c.papel === 'llama' ? LINES.llama : LINES.curioso, 3.2); if (c.papel === 'llama') emit('llamada', { x: p.x, z: p.z, quien: p, motivo: 'herido', victima: c.vic }); }
    }
  }

  // ------------------------------------------------------------ máquina de estados de cada víctima
  function tickVictim(vic, dt, list) {
    vic.t += dt;
    if (vic.kind === 'ped' && !vic.p.active) { release(vic); return; }
    switch (vic.estado) {
      case 'aire': {
        simulate(vic, dt, list);
        writePose(vic, list);
        // dirección del cuerpo (para levantarse luego): de la pelvis a la cabeza, en planta
        if (vic.quietoT > 1.0 || vic.t > 9) {
          vic.lesion = injury(vic);
          vic.salud = Math.max(0, (vic.kind === 'jugador' ? ps.salud : 100) - vic.lesion);
          const x = vic.rd.x[0], z = vic.rd.x[2];
          if (vic.kind === 'jugador') {
            player.herir?.(vic.lesion * 0.8, vic.caida ? 'caida' : 'atropello');
            vic.salud = ps.salud;
            vic.estado = ps.ko > 0 || ps.salud <= 0 ? 'ko' : 'suelo'; vic.waitT = 0.8 + vic.lesion * 0.03;
          } else if (vic.salud < 45) {
            vic.estado = 'herido'; vic.waitT = 0;
            emit('herido', { x, z, victima: vic, porJugador: vic.porJugador });
            say(vic.p, LINES.dolor, 3, 'is-pain');
            gather(vic);
            vic.llamadaT = 6 + rnd() * 8;
          } else { vic.estado = 'suelo'; vic.waitT = 1.2 + vic.lesion * 0.06 + rnd(); if (vic.lesion > 15) say(vic.p, LINES.dolor, 2.2, 'is-pain'); }
        }
        break;
      }
      case 'suelo': {
        simulate(vic, dt, list); writePose(vic, list);
        vic.waitT -= dt;
        if (vic.waitT <= 0 && vic.rd.asleep) {
          vic.estado = 'levanta'; vic.getT = 0; vic.P0 = Float32Array.from(vic.P);
          // de pie mirando hacia donde quedaron los pies → la cabeza (como al incorporarse)
          const x = vic.rd.x, hx = x[9] - x[0], hz = x[11] - x[2];
          if (Math.hypot(hx, hz) > 0.2) vic.h = Math.atan2(hx, -hz);
          // la pose de partida, recalculada con el nuevo rumbo de la raíz
          const R = People.rootYXZ(Ry, 0, -vic.h, 0); const r = rootFor(vic, list);
          vic.rootX = r.x; vic.rootZ = r.z;
          People.ragdollPose(vic.rd, vic.P0, R, r.x, terrain.height(r.x, r.z), r.z);
        }
        break;
      }
      case 'levanta': {
        if (getup(vic, dt)) release(vic);
        break;
      }
      case 'herido': {
        simulate(vic, dt, list); writePose(vic, list);
        vic.llamadaT -= dt;
        if (vic.llamadaT <= 0 && !vic.pedida) {
          vic.pedida = true;
          ctx.ambulancia?.pedir?.({ x: vic.rd.x[0], z: vic.rd.x[2], victima: vic, recogido: () => recogido(vic) });
        }
        if ((vic.p.i + Math.floor(vic.t)) % 23 === 0 && vic.t - (vic.sayT || 0) > 12) { vic.sayT = vic.t; say(vic.p, LINES.dolor, 2.5, 'is-pain'); }
        break;
      }
      case 'ko': {                     // el jugador sin conocimiento: player.js lo lleva al centro de salud
        simulate(vic, dt, list); writePose(vic, list);
        if (!(ps.ko > 0)) { const i = victims.indexOf(vic); if (i >= 0) victims.splice(i, 1); ps.rag = null; }
        break;
      }
      case 'recogido': break;
    }
  }
  function recogido(vic) {
    vic.estado = 'recogido';
    const i = victims.indexOf(vic); if (i >= 0) victims.splice(i, 1);
    if (vic.p) { vic.p.rag = null; vic.p.active = false; vic.p.state = 'walk'; vic.p.to = null; }
  }

  // ------------------------------------------------------------ bucle
  let msAcc = 0, msN = 0;
  function update(dt) {
    const t0 = performance.now();
    dt = Math.min(dt, 0.05); now += dt;
    const list = movers();
    detect(list);
    for (const vic of victims.slice()) tickVictim(vic, dt, list);
    // el jugador: si un script lo ha soltado (misión, R…), el muñeco se olvida
    if (!ps.rag) for (const v of victims) if (v.kind === 'jugador' && v.estado !== 'ko') { victims.splice(victims.indexOf(v), 1); break; }
    curiosoTick(dt);
    stumbleTick(dt);
    limpTick();
    stats.activos = victims.length;
    const ms = performance.now() - t0; msAcc += ms; msN++;
    if (msN >= 60) { stats.ms = msAcc / msN; msAcc = 0; msN = 0; }
    stats.msMax = Math.max(stats.msMax * 0.995, ms);
  }
  void scene;

  return {
    update, stats, victimas: victims, curiosos, tropiezos,
    heridos: () => victims.filter(v => v.estado === 'herido'),
    estadoDe: p => p?.rag?.estado || null,
    on(name, fn) { (listeners[name] ||= []).push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn); }; },
    // pruebas: lanzar a alguien (vecino o 'jugador') con una velocidad dada
    golpear(who, vx, vy, vz) {
      if (who === 'jugador') return startPlayer(null, { x: vx, y: vy, z: vz });
      const v = startPed(who, null, { x: vx, z: vz }); People.ragdollVel(v.rd, vx, vy, vz, H); return v;
    },
  };
}
