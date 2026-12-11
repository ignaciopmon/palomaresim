// Testigos, llamadas y conductores con criterio propio.
//
// · Percepción: cuando pasa algo (choque, atropello, robo, daños en una fachada, conducción temeraria, alguien
//   plantado en mitad de la calle), los vecinos y conductores que lo ven (campo de visión + línea de vista con
//   el colisionador) o lo oyen (los golpes se oyen más lejos) reaccionan: miran, se apartan o huyen si está cerca,
//   alguno lo graba con el móvil y ALGUNOS llaman a la policía. La llamada tarda unos segundos; si el jugador se
//   ha ido antes de que termine (o no hay testigos), no hay aviso (salvo un herido grave: ese se denuncia igual).
//   El aviso lleva una descripción con la imprecisión propia de un testigo (color que a veces no es, sitio
//   aproximado, hacia dónde se fue).
// · Jugador parado en la calzada: primero pitidos y gestos, se forma cola, alguien se baja a ver qué pasa y,
//   pasado un rato, alguien llama; llega una patrulla (policia.js: ordena despejar → advertencia, multa o
//   persecución si desobedece).
// · Conductores tras un golpe: si es leve, se bajan a mirar los daños y discuten; si el jugador se va, lo
//   denuncian (fuga). Si el culpable es el conductor y el golpe es leve, a veces se da a la fuga él.
// API (ctx.testigos): avisar(aviso), llamadas (en curso), stats, on('llamada'|'reaccion', fn).
import * as People from '../people.js';

// un vecino para hacer de conductor: uno libre del grupo o, si no hay, uno lejano que nadie está mirando
export function pedLibre(npc, x, z) {
  const ps = npc?.pedestrians || [];
  let p = ps.find(o => !o.active && o.role === 'walk' && !o.lead && !o.follower && !o.rag && !o.ext);
  if (p) return p;
  let best = null, bd = 80;
  for (const o of ps) { if (!o.active || o.role !== 'walk' || o.rag || o.ext || o.lead || o.follower || o.state !== 'walk') continue; const d = Math.hypot(o.x - x, o.z - z); if (d > bd) { bd = d; best = o; } }
  if (best) best.active = false;
  return best;
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const COLORES = { 0xb3261e: 'rojo', 0xe9ebec: 'blanco', 0x1f3f78: 'azul', 0x8d9296: 'gris', 0x1d1f22: 'negro', 0x2f5d3a: 'verde', 0xc9a15a: 'beige', 0xf1f3f5: 'blanco' };
const CONFUSION = { blanco: 'gris', gris: 'blanco', azul: 'negro', negro: 'azul', verde: 'azul', rojo: 'granate', beige: 'blanco' };
const RUMBO = ['el norte', 'el nordeste', 'el este', 'el sudeste', 'el sur', 'el sudoeste', 'el oeste', 'el noroeste'];
const L = {
  llama: ['¿Policía Local? Ha habido un accidente…', '¿Oiga? Sí, quería denunciar…', 'Llamo porque acabo de ver…'],
  seFue: ['Se ha ido… no me ha dado tiempo a ver nada.', 'Uy, ya se ha ido. Bueno, da igual.'],
  susto: ['¡Ay, por Dios!', '¡Qué susto!', '¿Pero qué hace ese?', '¡Madre mía!'],
  graba: ['Esto lo subo yo…', 'Lo estoy grabando, ¿eh?'],
  bocina: ['¡Venga, hombre!', '¡Quítate de en medio!', '¿Te vas a quedar ahí todo el día?', '¡Que hay gente esperando!'],
  bajaVer: ['¿Pero qué hace usted ahí parado?', '¿Le pasa algo? ¿Está bien?', 'Oiga, que esto es una calle, no una plaza.'],
  danos: ['¡Mire cómo me ha dejado el coche!', 'Esto lo paga su seguro, ¿eh?', '¿Pero usted no ha visto que venía?', 'Deme sus datos ahora mismo.'],
  fuga: ['¡Eh! ¡Que se va! ¡Apunten la matrícula!', 'Se ha dado a la fuga… voy a llamar.'],
  socorre: ['¡Ay, Dios mío! ¿Está usted bien?', 'No se mueva, no se mueva…', 'Perdone, no le he visto, se lo juro…', 'Tranquilo, que ya llamamos a la ambulancia.'],
  alivio: ['Menos mal… ¿seguro que está bien?', 'Lo siento muchísimo, de verdad.', 'Si le duele algo, vaya al centro de salud, ¿eh?'],
  culpaPeaton: ['¡Pero mire por dónde cruza, hombre!', '¡Que ha salido sin mirar!', 'Por ahí no se cruza… ¿Está bien, al menos?'],
  llama112: ['¿112? He atropellado a una persona… sí, respira.', 'Una ambulancia, por favor, en Palomares…'],
};

export function init(ctx) {
  const { player, collider, terrain, town } = ctx;
  const ps = player.state;
  const listeners = {};
  const emit = (n, d) => { for (const fn of listeners[n] || []) { try { fn(d); } catch (e) { console.warn(e); } } };
  const stats = { sucesos: 0, testigos: 0, llamadas: 0, avisos: 0, sinAviso: 0, ms: 0, msMax: 0 };
  let now = 0, seed = 9091;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const say = (who, a, s = 2.6, cls) => ctx.bocadillos?.decir(who, typeof a === 'string' ? a : pick(a), s, { cls });
  const R = () => ctx.npc?.graph?.raster;
  const peds = () => ctx.npc?.pedestrians || [];
  const playerPos = () => (ps.mode === 'coche' ? { x: ps.car.x, z: ps.car.z } : { x: ps.x, z: ps.z });

  // ------------------------------------------------------------ percepción
  // quién lo ve o lo oye: { p, d, ve } ordenados por distancia
  function perceive(x, z, { ver = 45, oir = 0 } = {}) {
    const out = [];
    for (const p of peds()) {
      if (!p.active || p.rag || p.ext || p.state === 'board') continue;
      const d = Math.hypot(p.x - x, p.z - z); if (d > Math.max(ver, oir)) continue;
      const clear = !collider.crosses(p.x, p.z, x, z);
      const rel = Math.abs(wrap(Math.atan2(x - p.x, -(z - p.z)) - (p.h + (p.headYaw || 0) * -1)));
      const ve = clear && d < ver && (rel < 1.7 || d < 8);
      const oye = d < oir;
      if (ve || oye) out.push({ p, d, ve });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }
  // conductores que lo ven (también llaman)
  function drivers(x, z, R0 = 40) {
    const out = [];
    for (const v of ctx.npc?.vehicles || []) {
      if (!v.active || v.tp?.bus) continue;
      const d = Math.hypot(v.x - x, v.z - z); if (d > R0 || collider.crosses(v.x, v.z, x, z)) continue;
      out.push({ v, d });
    }
    return out.sort((a, b) => a.d - b.d);
  }

  // ------------------------------------------------------------ descripción del testigo
  let roadIdx = null;
  function streetName(x, z) {
    if (!roadIdx) {
      roadIdx = new Map();
      for (const r of town.roads || []) { if (!r.n || !r.p) continue; for (const q of r.p) { const k = Math.floor(q[0] / 40) * 100003 + Math.floor(q[1] / 40); let a = roadIdx.get(k); if (!a) roadIdx.set(k, a = []); a.push([q[0], q[1], r.n]); } }
    }
    let best = null, bd = 60;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of roadIdx.get((Math.floor(x / 40) + i) * 100003 + Math.floor(z / 40) + j) || []) { const d = Math.hypot(q[0] - x, q[1] - z); if (d < bd) { bd = d; best = q[2]; } }
    return best;
  }
  function describe(tipo, x, z, fiab, ajeno) {
    const car = ps.mode === 'coche' ? ps.car : null;
    let quien;
    if (ajeno) {
      let col = COLORES[ajeno.color] || 'oscuro';
      if (rnd() > fiab) col = CONFUSION[col] || col;
      quien = `${ajeno.type === 'van' ? 'una furgoneta' : 'un turismo'} ${col}`;
    } else if (car) {
      let col = COLORES[car.color] || 'de color raro';
      if (rnd() > fiab) col = CONFUSION[col] || col;
      quien = `un turismo ${col}`;
    } else quien = rnd() < fiab ? 'un chico joven, con polo azul y vaqueros' : 'un chico joven, con camiseta oscura';
    const calle = streetName(x, z);
    const pp = ajeno ? { x: ajeno.x, z: ajeno.z } : playerPos();
    const vx = pp.x - x, vz = pp.z - z, m = Math.hypot(vx, vz);
    const hacia = m > 8 ? `; se ha ido hacia ${RUMBO[(Math.round(Math.atan2(vx, -vz) / (Math.PI / 4)) + 8) % 8]}` : '';
    const que = { choque: 'un choque', atropello: 'un atropello', robo: 'un robo de coche', danos: 'un coche se ha empotrado contra una casa', temeraria: 'un loco conduciendo', obstruccion: 'alguien plantado en mitad de la calle', fuga: 'un coche que se ha dado a la fuga', fuga_ajena: 'un atropello con fuga' }[tipo] || tipo;
    return `«${que[0].toUpperCase() + que.slice(1)}${calle ? ' en ' + calle : ''}: ${quien}${hacia}»`;
  }

  // ------------------------------------------------------------ peatones controlados (npc.js no los toca: p.ext)
  const owned = new Map();     // p → { modo, t, dur, ... }
  function own(p, info) { p.ext = true; p.state = 'ext'; p.v = 0; owned.set(p, { t: 0, p, ...info }); stats.testigos++; return owned.get(p); }
  function release(p) {
    const o = owned.get(p); owned.delete(p);
    p.ext = false;
    if (o?.temporal) { p.active = false; return; }
    if (p.active) { p.state = 'walk'; p.to = null; }
  }
  function walkTo(p, tx, tz, sp, dt) {
    const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
    if (d < 0.3) return 0;
    const s = Math.min(sp, d * 1.5 + 0.3), q = { x: p.x + dx / d * s * dt, z: p.z + dz / d * s * dt };
    collider.resolve(q, 0.3);
    if (!collider.crosses(p.x, p.z, q.x, q.z)) { p.x = q.x; p.z = q.z; }
    p.h += wrap(Math.atan2(dx, -dz) - p.h) * Math.min(1, dt * 6);
    return s;
  }
  function face(p, x, z, dt) { p.h += wrap(Math.atan2(x - p.x, -(z - p.z)) - p.h) * Math.min(1, dt * 4); }
  function tickOwned(dt) {
    for (const [p, o] of owned) {
      o.t += dt;
      if (!p.active) { owned.delete(p); p.ext = false; continue; }
      const a = p.anim; let sp = 0;
      switch (o.modo) {
        case 'llama': {
          face(p, o.x, o.z, dt);
          if (o.t > o.dur) { finishCall(p, o); release(p); continue; }
          break;
        }
        case 'graba': { face(p, o.x, o.z, dt); if (o.t > o.dur) { release(p); continue; } break; }
        case 'mira': { face(p, o.x, o.z, dt); if (o.t > o.dur) { release(p); continue; } break; }
        case 'conductor': {
          // se baja, mira los daños, discute con el jugador; si este se va, llama (fuga)
          const pp = playerPos(), dp = Math.hypot(pp.x - p.x, pp.z - p.z);
          if (o.fase === 'mirar') { sp = walkTo(p, o.x, o.z, 1.4, dt); if (!sp) { face(p, o.vx, o.vz, dt); if (o.t > 4) { o.fase = dp < 22 ? 'discute' : 'vuelve'; o.t = 0; } } }
          else if (o.fase === 'discute') {
            if (dp > 2.2) sp = walkTo(p, pp.x, pp.z, 1.6, dt); else face(p, pp.x, pp.z, dt);
            if (o.t > (o.sayT || 0)) { o.sayT = o.t + 3.5; say(p, L.danos, 2.8, 'is-angry'); }
            if (dp > 40 || (ps.mode === 'coche' && Math.abs(ps.car.speed) > 6 && dp > 15)) { say(p, L.fuga, 3, 'is-angry'); o.fase = 'llama'; o.t = 0; o.tipo = 'fuga'; o.x = pp.x; o.z = pp.z; }
            else if (o.t > 14) { o.fase = 'vuelve'; o.t = 0; }
          } else if (o.fase === 'llama') {
            People.overlayPhone(a, a.tgt, dt, 1);
            if (o.t > 9) { report({ tipo: 'fuga', x: o.x, z: o.z, fiab: 0.85, quien: p, coche: o.coche }); o.fase = 'vuelve'; o.t = 0; }
          } else if (o.fase === 'vuelve') {
            const v = o.v; sp = walkTo(p, o.door.x, o.door.z, 1.5, dt);
            if (!sp || o.t > 15) { if (v?.active) { v.stun = 0; v.conductorFuera = false; } release(p); continue; }
          }
          break;
        }
        case 'socorre': {
          // el conductor que ha atropellado a alguien: se baja, va a socorrerle, se agacha a su lado y espera
          const vic = o.vic, alive = vic && (vic.kind === 'jugador' ? !!ps.rag || o.fase !== 'junto' : ctxVict().includes(vic));
          const tx = vic ? vic.rd.x[0] : o.x, tz = vic ? vic.rd.x[2] : o.z;
          if (o.fase === 'va') {
            const dx = p.x - tx, dz = p.z - tz, d = Math.hypot(dx, dz) || 1;
            sp = walkTo(p, tx + dx / d * 0.85, tz + dz / d * 0.85, o.culpa ? 2.6 : 1.8, dt);
            if (!sp || o.t > 14) { o.fase = 'junto'; o.t = 0; say(p, o.culpa ? L.socorre : L.culpaPeaton, 3, o.culpa ? '' : 'is-angry'); }
          } else if (o.fase === 'junto') {
            face(p, tx, tz, dt);
            const est = vic?.estado;
            if (est === 'herido' && !o.llamo && o.t > 3) { o.llamo = true; say(p, L.llama112, 3.2); }
            if (o.t > (o.sayT || 4)) { o.sayT = o.t + 6 + rnd() * 3; if (est === 'herido' || est === 'suelo' || est === 'aire') say(p, L.socorre, 2.6); }
            if (!alive || est === 'levanta' || est === 'recogido' || o.t > 150) { o.fase = 'habla'; o.t = 0; if (alive || est === 'levanta') say(p, L.alivio, 3); }
          } else if (o.fase === 'habla') {
            if (vic?.p?.active) face(p, vic.p.x, vic.p.z, dt);
            if (o.t > 6) { o.fase = 'vuelve'; o.t = 0; }
          } else {
            const v = o.v; sp = walkTo(p, o.door.x, o.door.z, 1.5, dt);
            if (!sp || o.t > 15) { if (v?.active) { v.stun = 0; v.conductorFuera = false; } release(p); continue; }
          }
          if (o.v?.active && o.fase !== 'vuelve') o.v.stun = Math.max(o.v.stun || 0, 2);
          break;
        }
        case 'bajaVer': {
          const pp = playerPos(), dp = Math.hypot(pp.x - p.x, pp.z - p.z);
          if (o.fase === 'va') { if (dp > 2.4) sp = walkTo(p, pp.x, pp.z, 1.5, dt); else { o.fase = 'habla'; o.t = 0; say(p, L.bajaVer, 3, 'is-angry'); } if (o.t > 12) { o.fase = 'habla'; o.t = 0; } }
          else if (o.fase === 'habla') { face(p, pp.x, pp.z, dt); if (o.t > 8) { o.fase = 'vuelve'; o.t = 0; } }
          else { sp = walkTo(p, o.door.x, o.door.z, 1.5, dt); if (!sp || o.t > 15) { if (o.v) o.v.stun = 0; release(p); continue; } }
          break;
        }
      }
      // pose
      People.poseLoco(a, a.tgt, dt, sp, p.look);
      if (o.modo === 'llama' || (o.modo === 'conductor' && o.fase === 'llama')) People.overlayPhone(a, a.tgt, dt, 1);
      if (o.modo === 'graba') People.overlayFilm(a, a.tgt, dt, 1);
      if (o.modo === 'mira' && o.t < 3) People.overlayShock(a, a.tgt, dt, 1 - o.t / 3);
      if (o.modo === 'socorre' && o.fase === 'junto') { const st = o.vic?.estado; if (st === 'herido' || st === 'suelo' || st === 'aire' || st === 'ko') People.poseKneel(a, a.tgt, dt, p.look, 0.8); if (o.llamo && o.t < 12) People.overlayPhone(a, a.tgt, dt, 1); }
      if ((o.modo === 'conductor' && o.fase === 'discute') || (o.modo === 'bajaVer' && o.fase === 'habla') || (o.modo === 'socorre' && o.fase === 'habla')) { a.talkW = Math.min(1, (a.talkW || 0) + dt * 3); People.overlayTalk(a, a.tgt, dt, a.talkW); }
      p.akey = 'loco'; p.v = sp;
    }
  }

  // ------------------------------------------------------------ llamadas
  const llamadas = [];
  function startCall(p, ev) {
    const o = own(p, { modo: 'llama', dur: 7 + rnd() * 6, x: ev.x, z: ev.z, ev });
    say(p, L.llama, 3);
    llamadas.push(o); stats.llamadas++;
    emit('llamada', { quien: p, tipo: ev.tipo, x: ev.x, z: ev.z });
    return o;
  }
  function finishCall(p, o) {
    const i = llamadas.indexOf(o); if (i >= 0) llamadas.splice(i, 1);
    const ev = o.ev, pp = playerPos();
    const near = Math.hypot(pp.x - ev.x, pp.z - ev.z) < 80 || (!collider.crosses(p.x, p.z, pp.x, pp.z) && Math.hypot(pp.x - p.x, pp.z - p.z) < 60);
    if (!near && !ev.grave && !ev.ajeno) { say(p, L.seFue, 2.6); stats.sinAviso++; return; }
    report({ ...ev, quien: p, fiab: near ? 0.8 : 0.5 });
  }
  function report(ev) {
    const j = ev.fiab > 0.75 ? 6 : 22;
    const x = ev.x + (rnd() - 0.5) * j, z = ev.z + (rnd() - 0.5) * j;
    const pp = playerPos();
    if (ev.ajeno) {
      // un conductor del tráfico que se ha dado a la fuga: no va contigo; la policía manda a alguien a mirar
      const aviso = { tipo: ev.tipo, x, z, desc: describe(ev.tipo, ev.x, ev.z, ev.fiab ?? 0.75, ev.ajeno), ajeno: ev.ajeno, fiab: ev.fiab };
      stats.avisos++; ctx.policia?.avisar?.(aviso); emit('aviso', aviso); return;
    }
    if (ev.dueno) {
      // el dueño de un coche robado sin testigos: sabe qué coche y dónde lo dejó; del ladrón, nada
      const c = ev.coche, col = COLORES[c?.color] || 'de un color', calle = streetName(ev.x, ev.z);
      const aviso = { tipo: 'robo', dueno: true, x: ev.x, z: ev.z, coche: c || null, desc: `«Me han robado el coche${calle ? ' en ' + calle : ''}: un turismo ${col}»`, fiab: 1 };
      stats.avisos++; ctx.policia?.avisar?.(aviso); emit('aviso', aviso); return;
    }
    const aviso = { tipo: ev.tipo, x, z, desc: describe(ev.tipo, ev.x, ev.z, ev.fiab ?? 0.75), coche: ps.mode === 'coche' ? ps.car : null, pie: ps.mode !== 'coche', fiab: ev.fiab, vx: (pp.x - ev.x) * 0.1, vz: (pp.z - ev.z) * 0.1 };
    if (ev.coche) aviso.coche = ev.coche;
    stats.avisos++;
    ctx.policia?.avisar?.(aviso);
    emit('aviso', aviso);
  }
  // un suceso: reparte reacciones entre los que lo perciben
  const PCALL = { atropello: 0.75, choque: 0.4, robo: 0.6, danos: 0.45, temeraria: 0.25, fuga: 0.8, obstruccion: 1 };
  const cool = {};
  function suceso(ev) {
    if ((cool[ev.tipo] || 0) > now && !ev.force) return;
    cool[ev.tipo] = now + (ev.tipo === 'temeraria' ? 20 : 4);
    stats.sucesos++;
    const ws = perceive(ev.x, ev.z, { ver: 45, oir: ev.ruido || 0 });
    let called = llamadas.some(o => o.ev.tipo === ev.tipo && Math.hypot(o.ev.x - ev.x, o.ev.z - ev.z) < 30);
    let filmed = 0;
    for (const { p, d, ve } of ws.slice(0, 8)) {
      p.headYawT = 0; p.headT = 3; p.h += wrap(Math.atan2(ev.x - p.x, -(ev.z - p.z)) - p.h) * 0.5;
      const k = ((p.i * 2654435761) >>> 0) % 100 / 100;          // carácter de cada vecino (determinista)
      if (d < 7 && ev.peligro && p.state !== 'sit') { p.state = 'flee'; const dx = p.x - ev.x, dz = p.z - ev.z, l = Math.hypot(dx, dz) || 1; p.fleeX = dx / l; p.fleeZ = dz / l; p.timer = 1.5; p.v = 3; if (rnd() < 0.5) say(p, L.susto, 2); continue; }
      if (p.state === 'sit' || p.state === 'busq') continue;
      if (!called && ve && rnd() < (PCALL[ev.tipo] ?? 0.3) * (0.6 + k * 0.6)) { startCall(p, ev); called = true; continue; }
      if (ve && filmed < 1 && k > 0.7 && d < 30) { own(p, { modo: 'graba', dur: 6 + rnd() * 6, x: ev.x, z: ev.z }); say(p, L.graba, 2.4); filmed++; continue; }
      if (ve && d < 25 && owned.size < 10) { own(p, { modo: 'mira', dur: 3 + rnd() * 4, x: ev.x, z: ev.z }); if (rnd() < 0.3) say(p, L.susto, 2); }
    }
    // si no hay peatones, a veces llama un conductor que lo ha visto
    if (!called && ev.tipo !== 'temeraria') {
      const ds = drivers(ev.x, ev.z);
      if (ds.length && rnd() < (PCALL[ev.tipo] ?? 0.3) * 0.6) { const v = ds[0].v; called = true; llamadas.push({ t: 0, dur: 10, ev, conductor: v }); stats.llamadas++; }
    }
    if (!ws.length && !called) stats.sinAviso++;
    emit('reaccion', { tipo: ev.tipo, testigos: ws.length, llamada: called });
  }
  function tickDriverCalls(dt) {
    for (const o of llamadas.slice()) {
      if (!o.conductor) continue;
      o.t += dt;
      if (o.t > o.dur) {
        llamadas.splice(llamadas.indexOf(o), 1);
        const pp = playerPos();
        if (Math.hypot(pp.x - o.ev.x, pp.z - o.ev.z) < 80 || o.ev.grave) report({ ...o.ev, fiab: 0.7 }); else stats.sinAviso++;
      }
    }
  }

  // ------------------------------------------------------------ fuentes de sucesos
  ctx.atropello?.on('atropello', e => { if (e.porJugador) suceso({ tipo: 'atropello', x: e.x, z: e.z, ruido: 50, peligro: true, grave: e.v > 9 }); });
  ctx.atropello?.on('herido', e => { if (e.porJugador) suceso({ tipo: 'atropello', x: e.x, z: e.z, ruido: 0, grave: true, force: true }); });
  ctx.danos?.on('marca', m => { if (m.E > 15000) suceso({ tipo: 'danos', x: m.x, z: m.z, ruido: 70, peligro: true }); });
  const prevCrash = player.onTrafficCrash;
  player.onTrafficCrash = (v, imp, E, c) => {
    prevCrash?.(v, imp, E, c);
    if (c !== ps.car || ps.mode !== 'coche') return;
    suceso({ tipo: 'choque', x: v.x, z: v.z, ruido: 60, peligro: true });
    conductorTrasGolpe(v, E, c);
  };
  // un coche del tráfico atropella a alguien (vecino o jugador): el conductor para y se baja a socorrer o a
  // discutir; si la culpa es suya, el golpe ha sido leve y nadie mira, a veces se da a la fuga
  const ctxVict = () => ctx.atropello?.victimas || [];
  ctx.atropello?.on('atropello', e => {
    const v = e.vehiculo;
    if (!v || e.porJugador || v === ps.car || !(ctx.npc?.vehicles || []).includes(v)) return;
    if (!v.active || v.tp?.bus || v.tp?.moto || v.conductorFuera || v.fugaT) return;
    conductorAtropella(v, e);
  });
  function conductorAtropella(v, e) {
    const vic = e.victima;
    // ¿culpa suya? el peatón en la acera o cruzando por un paso: sí; cruzando por en medio de la calle: menos
    const onRoad = R()?.at(e.x, e.z) === 2, cruzaMal = onRoad && vic?.p && !vic.p.cross;
    const culpa = !cruzaMal || rnd() < 0.3;
    const ws = perceive(e.x, e.z, { ver: 40 }).filter(w => w.ve);
    const visto = ws.length > 0 || (vic?.kind === 'jugador');
    stats.atropellosTrafico = (stats.atropellosTrafico || 0) + 1;
    if (culpa && e.v < 9 && rnd() < (visto ? 0.12 : 0.4)) { fugaDe(v, e.x, e.z, ws); return; }
    const p = pedLibre(ctx.npc, e.x, e.z); if (!p) { v.stun = Math.max(v.stun || 0, 20); return; }
    v.stun = 60; v.conductorFuera = true;
    pendingSocorro.push({ v, p, t: now + 1.2 + rnd() * 1.5, vic, culpa, x: e.x, z: e.z });
  }
  const pendingSocorro = [];
  function tickSocorro() {
    for (let i = pendingSocorro.length - 1; i >= 0; i--) {
      const d = pendingSocorro[i]; if (now < d.t) continue;
      pendingSocorro.splice(i, 1);
      const { v } = d;
      // (el vecino reservado puede haber salido a la calle entretanto: se coge otro libre)
      const p = !d.p.active && !d.p.ext ? d.p : pedLibre(ctx.npc, d.x, d.z);
      if (!v.active || !p || p.active) { if (v.active) { v.stun = 0; v.conductorFuera = false; } continue; }
      const fx = Math.sin(v.h), fz = -Math.cos(v.h), rx = -fz, rz = fx;
      const door = { x: v.x - rx * (v.halfW + 0.6) + fx * 0.3, z: v.z - rz * (v.halfW + 0.6) + fz * 0.3 };
      const spot = player.freeSpot(door.x, door.z, 0.32) || door;
      Object.assign(p, { active: true, x: spot.x, z: spot.z, y: terrain.height(spot.x, spot.z), h: v.h, route: null, goal: null, dog: null, fall: null, pitch: 0, roll: 0, lift: 0, spin: 0, to: null, from: null });
      own(p, { modo: 'socorre', fase: 'va', vic: d.vic, v, door: spot, culpa: d.culpa, x: d.x, z: d.z, temporal: true });
    }
  }
  // un conductor del tráfico se da a la fuga: si alguien lo ve, grita y llama (aviso a la policía, que no va
  // contigo); si nadie lo ve, se queda así
  function fugaDe(v, x, z, ws) {
    v.fugaT = now; v.stun = 0;
    stats.fugas = (stats.fugas || 0) + 1;
    const ajeno = { color: v.color, type: v.type, x: v.x + Math.sin(v.h) * 40, z: v.z - Math.cos(v.h) * 40 };
    const w = (ws || perceive(x, z, { ver: 40 }).filter(o => o.ve))[0]?.p;
    if (!w) return;
    say(w, L.fuga, 3, 'is-angry');
    const ev = { tipo: 'fuga_ajena', x, z, ajeno, grave: true, force: true };
    if (!owned.has(w)) startCall(w, ev); else setTimeoutSim(() => report({ ...ev, fiab: 0.8 }), 8);
  }

  // golpes contra coches aparcados o muros (sin conductor): se oye y se ve
  function playerEvents() {
    for (const e of player.events || []) {
      if (e.type !== 'impacto' || e._testigos || !(e.E > 6000)) continue;
      e._testigos = true;
      if (e.car !== ps.car || ps.mode !== 'coche') continue;
      if (e.kind === 'aparcado' || e.kind === 'coche') suceso({ tipo: 'choque', x: e.x, z: e.z, ruido: 60, peligro: true });
    }
  }

  // conductor del tráfico tras un golpe con el jugador
  function conductorTrasGolpe(v, E, c) {
    if (!v.active || v.tp?.bus || v.tp?.moto || v.conductorFuera) return;
    // golpe leve y culpa suya: a veces se da a la fuga
    if (v.culpa === 'suya' && E < 25000 && rnd() < 0.45) { fugaDe(v, v.x, v.z); return; }
    if (E > 90000) return;                 // golpe fuerte: se queda dentro (atropello.js/ambulancia para heridos: Fase futura)
    const p = pedLibre(ctx.npc, playerPos().x, playerPos().z);
    if (!p) return;
    pendingDrivers.push({ v, p, t: now + 1.5 + rnd() * 1.5, c });
  }
  const pendingDrivers = [];
  function tickPendingDrivers() {
    for (let i = pendingDrivers.length - 1; i >= 0; i--) {
      const d = pendingDrivers[i]; if (now < d.t) continue;
      pendingDrivers.splice(i, 1);
      const { v, c } = d;
      const p = !d.p.active && !d.p.ext ? d.p : pedLibre(ctx.npc, v.x, v.z);
      if (!v.active || v.choque || !p || p.active) continue;
      const fx = Math.sin(v.h), fz = -Math.cos(v.h), rx = -fz, rz = fx;
      const door = { x: v.x - rx * (v.halfW + 0.6) + fx * 0.3, z: v.z - rz * (v.halfW + 0.6) + fz * 0.3 };
      const spot = player.freeSpot(door.x, door.z, 0.32) || door;
      Object.assign(p, { active: true, x: spot.x, z: spot.z, y: terrain.height(spot.x, spot.z), h: v.h, route: null, goal: null, dog: null, fall: null, pitch: 0, roll: 0, lift: 0, spin: 0, to: null, from: null });
      const hit = { x: v.x + fx * (v.choqueE && v.culpa === 'suya' ? v.halfL : -v.halfL) * 0.9, z: v.z + fz * (v.culpa === 'suya' ? v.halfL : -v.halfL) * 0.9 };
      const q = { x: hit.x - rx * (v.halfW + 0.7), z: hit.z - rz * (v.halfW + 0.7) };
      v.stun = 60; v.conductorFuera = true;
      own(p, { modo: 'conductor', fase: 'mirar', x: q.x, z: q.z, vx: hit.x, vz: hit.z, v, door: spot, temporal: true, coche: c });
    }
  }

  // ------------------------------------------------------------ conducción temeraria (cerca de gente)
  let tempT = 0;
  function reckless(dt) {
    if (ps.mode !== 'coche') { tempT = 0; return; }
    const c = ps.car, sp = Math.abs(c.speed); if (sp < 13) { tempT = Math.max(0, tempT - dt); return; }
    let near = 0;
    for (const p of peds()) if (p.active && !p.rag && Math.hypot(p.x - c.x, p.z - c.z) < 7) near++;
    const onWalk = R()?.at(c.x, c.z) === 1;
    if (near || onWalk || Math.abs(c.vl) > 4) tempT += dt;
    if (tempT > 1.5) { tempT = 0; suceso({ tipo: 'temeraria', x: c.x, z: c.z, ruido: 0, peligro: true }); }
  }

  // ------------------------------------------------------------ jugador parado en mitad de la calzada
  const par = { t: 0, off: 0, gest: 0, bajo: null, llamado: false };
  function plantado(dt) {
    const pp = playerPos(), Rr = R(); if (!Rr) return;
    const still = ps.mode === 'coche' ? Math.abs(ps.car.speed) < 0.3 : (ps.speed || 0) < 0.5 && !ps.rag;
    const onRoad = Rr.at(pp.x, pp.z) === 2;
    // coches esperando por su culpa
    let cola = 0, first = null, fd = 1e9;
    for (const v of ctx.npc?.vehicles || []) {
      if (!v.active || v.v > 0.4) continue;
      const d = Math.hypot(v.x - pp.x, v.z - pp.z); if (d > 45) continue;
      if (v.limit === 'jugador' || v.holdFor === 'jugador' || (v.wk === 'P' && d < 12)) { cola++; if (d < fd) { fd = d; first = v; } }
    }
    if (still && onRoad) { par.t += dt; par.off = 0; } else { par.off += dt; if (par.off > 3) { par.t = 0; par.llamado = false; par.gest = 0; } }
    par.cola = cola;
    if (par.t < 3) return;
    // gestos y pitidos (los pitidos los da npc.js)
    par.gest -= dt;
    if (first && par.gest <= 0 && par.t > 5) { par.gest = 6 + rnd() * 4; ctx.bocadillos?.decir(() => ({ x: first.x, y: terrain.height(first.x, first.z) + 1.8, z: first.z }), pick(L.bocina), 2.4, { cls: 'is-angry' }); }
    // alguien se baja a ver
    if (first && !par.bajo && par.t > 16 && cola >= 1 && !first.tp?.bus) {
      const p = pedLibre(ctx.npc, playerPos().x, playerPos().z);
      if (p) {
        const fx = Math.sin(first.h), fz = -Math.cos(first.h), rx = -fz, rz = fx;
        const door = { x: first.x - rx * (first.halfW + 0.6), z: first.z - rz * (first.halfW + 0.6) };
        const spot = player.freeSpot(door.x, door.z, 0.32) || door;
        Object.assign(p, { active: true, x: spot.x, z: spot.z, y: terrain.height(spot.x, spot.z), h: first.h, route: null, goal: null, dog: null, fall: null, pitch: 0, roll: 0, lift: 0, spin: 0, to: null, from: null });
        first.stun = 40;
        par.bajo = own(p, { modo: 'bajaVer', fase: 'va', v: first, door: spot, temporal: true });
      }
    }
    if (par.bajo && !owned.has(par.bajo.p)) par.bajo = null;
    // pasado un rato, alguien llama
    if (!par.llamado && par.t > 32) {
      par.llamado = true;
      const ev = { tipo: 'obstruccion', x: pp.x, z: pp.z, force: true };
      const ws = perceive(pp.x, pp.z, { ver: 50 });
      const caller = (par.bajo && par.bajo.p?.active && par.bajo.p) || ws.find(w => w.ve)?.p;
      if (caller && !owned.has(caller)) startCall(caller, ev);
      else if (caller) { say(caller, L.llama, 3); setTimeoutSim(() => report({ ...ev, fiab: 0.9 }), 8); stats.llamadas++; }
      else report({ ...ev, fiab: 0.8 });       // un conductor de la cola llama desde el coche
    }
  }
  const timers = [];
  function setTimeoutSim(fn, s) { timers.push({ fn, t: now + s }); }

  // ------------------------------------------------------------ avisos que llegan de otros sistemas (robo.js)
  function avisar(a) {
    const ev = { tipo: a.tipo, x: a.x, z: a.z, fiab: 0.8, coche: a.coche, grave: a.tipo === 'robo', dueno: !!a.dueno };
    if (a.dueno) { report(ev); return; }
    if (a.quien && a.quien.active && !a.quien.rag && !owned.has(a.quien)) startCall(a.quien, ev);
    else report(ev);
  }

  let msAcc = 0, msN = 0;
  function update(dt) {
    const t0 = performance.now();
    dt = Math.min(dt, 0.05); now += dt;
    playerEvents();
    reckless(dt);
    plantado(dt);
    tickPendingDrivers();
    tickSocorro();
    tickOwned(dt);
    tickDriverCalls(dt);
    for (let i = timers.length - 1; i >= 0; i--) if (now >= timers[i].t) { const f = timers[i].fn; timers.splice(i, 1); f(); }
    // el conductor que se da a la fuga: arranca con prisa
    for (const v of ctx.npc?.vehicles || []) if (v.fugaT && now - v.fugaT < 8) { v.stun = 0; v.drv = Math.max(v.drv, 1.2); } else if (v.fugaT) { v.fugaT = 0; v.drv = Math.min(v.drv, 1.05); }
    const ms = performance.now() - t0; msAcc += ms; msN++;
    if (msN >= 60) { stats.ms = msAcc / msN; msAcc = 0; msN = 0; }
    stats.msMax = Math.max(stats.msMax * 0.995, ms);
  }
  void clamp;
  return {
    update, stats, llamadas, owned, avisar, suceso, plantado: par,
    _debug: { fuga: (v, x, z) => fugaDe(v, x, z, []), now: () => now },   // pruebas
    on(name, fn) { (listeners[name] ||= []).push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn); }; },
  };
}
