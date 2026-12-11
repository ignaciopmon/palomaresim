// Robar coches (tecla F junto a un coche que no es tuyo).
//
// · Aparcados (cerrados): forzar la cerradura lleva unos segundos sin moverse; puede saltar la alarma (luces y
//   pitidos) y alguien puede verlo. Al abrirlo, el coche pasa a ser un coche suelto con su color y sus daños.
// · Del tráfico, parados o casi: el conductor se baja (o lo bajas). Según quién sea, protesta, se resiste un
//   momento o sale corriendo; en todos los casos acaba llamando a la policía.
// · Los dueños y los testigos lo denuncian: sube el nivel de búsqueda y el coche queda «denunciado» (en la
//   Fase 2 la policía lo reconoce al verlo). Las motos, el autobús, los furgones y las patrullas no se roban.
// API (ctx.robo): estado, coches robados (lista), stats, on('robo', fn) {x,z,coche,tipo,testigos}.
import './robo.css';
import * as People from '../people.js';
import { pedLibre } from './testigos.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const DUENO_T = [120, 300];       // s de juego hasta que el dueño de un coche robado sin testigos lo denuncia
const LINES = {
  testigo: ['¡Eh! ¿Ese coche es tuyo?', '¡Al ladrón!', '¡Que están robando un coche!', 'Voy a llamar a la policía…'],
  conductor: ['¡¿Pero qué hace?! ¡Mi coche!', '¡Ladrón! ¡Socorro!', '¡Que me roban el coche!', '¡Suelte, suelte!'],
  huye: ['¡No me haga nada!', '¡Llévese lo que quiera!'],
  resiste: ['¡De aquí no me saca!', '¡Suelte el volante!'],
};

export function init(ctx) {
  const { player, collider, terrain } = ctx;
  const ps = player.state;
  const listeners = {};
  const emit = (n, d) => { for (const fn of listeners[n] || []) { try { fn(d); } catch (e) { console.warn(e); } } };
  const stats = { intentos: 0, robados: 0, alarmas: 0, denuncias: 0 };
  let now = 0, seed = 4242;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const say = (who, a, s = 2.6, cls) => ctx.bocadillos?.decir(who, typeof a === 'string' ? a : pick(a), s, { cls });
  const robados = [];
  let job = null;          // forcejeo en curso

  // ------------------------------------------------------------ interfaz
  const ui = document.createElement('div'); ui.className = 'ro-bar is-off';
  ui.innerHTML = '<div class="ro-t"></div><div class="ro-track"><b></b></div><small>Pulsa <kbd>F</kbd> para dejarlo</small>';
  document.body.appendChild(ui);
  const uiT = ui.querySelector('.ro-t'), uiB = ui.querySelector('.ro-track b');
  function showUI(t, k) { ui.classList.remove('is-off'); uiT.textContent = t; uiB.style.width = Math.round(clamp(k, 0, 1) * 100) + '%'; }
  function hideUI() { ui.classList.add('is-off'); }

  // ------------------------------------------------------------ candidatos
  function reachBox(x, z, h, hl, hw) {
    const fx = Math.sin(h), fz = -Math.cos(h), dx = ps.x - x, dz = ps.z - z;
    const lo = Math.abs(dx * fx + dz * fz) - hl, la = Math.abs(dx * -fz + dz * fx) - hw;
    return Math.hypot(Math.max(lo, 0), Math.max(la, 0));
  }
  function candidates(best) {
    const out = [];
    if (best && !best.owned) out.push({ tipo: 'suelto', c: best, d: player.reachCar(best) });
    for (const b of collider.bodies || []) {
      if (b.promoted || b.removed || b.free || !/^parked/.test(b.tag)) continue;
      if ((b.x - ps.x) ** 2 + (b.z - ps.z) ** 2 > 16) continue;
      const d = reachBox(b.x, b.z, b.h, 2.05, 0.9); if (d < 2.0) out.push({ tipo: 'aparcado', b, d });
    }
    for (const v of ctx.npc?.vehicles || []) {
      if (!v.active || (v.x - ps.x) ** 2 + (v.z - ps.z) ** 2 > 36) continue;
      const d = reachBox(v.x, v.z, v.h, v.halfL, v.halfW); if (d < 2.0) out.push({ tipo: 'trafico', v, d });
    }
    for (const v of ctx.policia?.patrullas || []) if (v.active && reachBox(v.x, v.z, v.h, 2.05, 0.9) < 2) out.push({ tipo: 'patrulla', v, d: 0 });
    out.sort((a, b) => a.d - b.d);
    return out;
  }
  // F a pie (player.js llama aquí si no hay un coche tuyo al alcance)
  function intentar(best) {
    if (job) { cancel('Lo dejas estar'); return true; }
    const cs = candidates(best); if (!cs.length) return false;
    const k = cs[0]; stats.intentos++;
    if (k.tipo === 'patrulla') { player.notice('<b>¿Un coche de la Policía Local?</b><br><small>Mejor no: eso no acaba bien.</small>', 2.5); return true; }
    if (k.tipo === 'trafico') {
      const v = k.v;
      if (v.tp?.bus || v.tp?.moto || v.tp?.tractor || v.type !== 'car') { player.notice('Ese no te lo vas a llevar', 1.8); return true; }
      if (Math.abs(v.v) > 1.2 && !v.choque) { player.notice('Está en marcha: espera a que pare', 1.8); return true; }
      startJob({ tipo: 'trafico', v, dur: 1.4, x: ps.x, z: ps.z });
      return true;
    }
    if (k.tipo === 'aparcado') { startJob({ tipo: 'aparcado', b: k.b, dur: 3 + rnd() * 2.5, x: ps.x, z: ps.z }); return true; }
    if (k.tipo === 'suelto') {
      const c = k.c;
      // un coche suelto ajeno (aparcado al que le diste, coche de otro): también hay que forzarlo
      if (c.keys || c.from === 'trafico-abierto') { player.enterCar(c); return true; }
      startJob({ tipo: 'suelto', c, dur: 3 + rnd() * 2, x: ps.x, z: ps.z }); return true;
    }
    return false;
  }
  function startJob(j) {
    job = { ...j, t: 0, alarm: false, seenBy: [] };
    // la alarma: casi la mitad de los coches la tienen y salta al tocar la cerradura
    if (j.tipo !== 'trafico' && rnd() < 0.45) job.alarmAt = 0.4 + rnd() * 1.2;
    if (j.tipo === 'trafico') {
      const v = j.v;
      v.stun = Math.max(v.stun || 0, 6); v.robo = true;
      job.reac = rnd(); job.dur = job.reac < 0.15 ? 3.2 : job.reac < 0.4 ? 1.0 : 1.6;
      ctx.bocadillos?.decir(() => ({ x: v.x, y: terrain.height(v.x, v.z) + 1.9, z: v.z }), job.reac < 0.15 ? pick(LINES.resiste) : pick(LINES.conductor), 2.6, { cls: 'is-angry' });
    }
  }
  function cancel(msg) { if (job?.v) { job.v.robo = false; } job = null; hideUI(); if (msg) player.notice(msg, 1.5); }

  // testigos: vecinos que lo ven (en Fase 2, testigos.js con percepción completa)
  function witnesses(x, z, R = 28) {
    const out = [];
    for (const p of ctx.npc?.pedestrians || []) {
      if (!p.active || p.rag || p.state === 'sit' && rnd() < 0.5) continue;
      const d = Math.hypot(p.x - x, p.z - z); if (d > R) continue;
      if (collider.crosses(p.x, p.z, x, z)) continue;
      // campo de visión: delante o girando la cabeza (con alarma, oyen y miran)
      const rel = Math.abs(Math.atan2(Math.sin(Math.atan2(x - p.x, -(z - p.z)) - p.h), Math.cos(Math.atan2(x - p.x, -(z - p.z)) - p.h)));
      if (rel > 1.9 && !(job?.alarm) && d > 6) continue;
      out.push(p);
    }
    return out;
  }
  // denuncia: sube el nivel de búsqueda (Fase 2: aviso con descripción por testigos.js / policia.js)
  // dueno: nadie lo vio; es el dueño quien echa en falta el coche (no hay descripción del ladrón ni sitio)
  function denunciar(x, z, c, quien, retraso = 0, dueno = false) {
    pend.push({ x, z, c, quien, t: now + retraso, dueno });
  }
  const pend = [];
  function denunciaTick() {
    for (let i = pend.length - 1; i >= 0; i--) {
      const d = pend[i]; if (now < d.t) continue;
      pend.splice(i, 1);
      stats.denuncias++;
      if (d.c) { if (d.c.removed) continue; d.c.denunciado = true; d.c.denunciaT = now; }
      if (ctx.testigos?.avisar) ctx.testigos.avisar({ tipo: 'robo', x: d.x, z: d.z, coche: d.c, quien: d.quien, dueno: d.dueno });
      else if (d.dueno) ctx.policia?.avisar?.({ tipo: 'robo', x: d.x, z: d.z, coche: d.c, dueno: true });
      else if (ctx.policia?._debug?.setLio) {
        const lio = ctx.policia.lio; ctx.policia._debug.setLio(Math.max(lio, Math.floor(lio) + 1.6));
        player.notice('<b>Han denunciado el robo</b><br><small>La Policía Local busca el coche</small>', 3);
      }
      emit('denuncia', d);
    }
  }

  function finish() {
    const j = job; job = null; hideUI();
    let c = null;
    if (j.tipo === 'aparcado') { c = player.promoteParked(j.b); if (!c) return; c.from = 'aparcado'; }
    else if (j.tipo === 'suelto') c = j.c;
    else if (j.tipo === 'trafico') c = fromTraffic(j);
    if (!c) return;
    c.stolen = true; c.keys = true; c.owner = j.tipo;
    robados.push(c); stats.robados++;
    player.enterCar(c);
    // un vecino que ya lo vio forcejear: su aviso es de ESTE coche
    for (const d of pend) if (!d.c && Math.hypot(d.x - c.x, d.z - c.z) < 6) d.c = c;
    const ws = witnesses(c.x, c.z);
    emit('robo', { x: c.x, z: c.z, coche: c, tipo: j.tipo, testigos: ws.length });
    // los que lo han visto dan el aviso (tarda lo que tarda una llamada); si no, el dueño lo echará en falta
    if (ws.length) { say(ws[0], LINES.testigo, 2.8, 'is-angry'); denunciar(c.x, c.z, c, ws[0], 8 + rnd() * 6); }
    // sin testigos no hay delito conocido: como mucho, el dueño lo echa en falta al cabo de unos minutos de juego
    // (y no siempre) y el coche queda «denunciado»: solo una patrulla que lo vea de cerca lo reconoce
    else if (j.tipo !== 'trafico' && !j.denunciado && rnd() < 0.85) denunciar(c.x, c.z, c, null, DUENO_T[0] + rnd() * (DUENO_T[1] - DUENO_T[0]), true);
  }
  // del tráfico: el coche pasa a ser suelto y el conductor, un vecino más (enfadado, asustado o huyendo)
  function fromTraffic(j) {
    const v = j.v;
    const c = player.makeFreeCar(v.color ?? 0xe9ebec, v.x, v.z, v.h, { dano: v.dano || undefined });
    c.from = 'trafico'; c.speed = 0; c.y = terrain.height(v.x, v.z);
    player.resetCarVert(c);
    v.dano = null; v.robo = false; v.choque = null;
    v.active = false; v.retryT = 20;          // npc.js lo volverá a sacar lejos, más tarde
    // el conductor sale por su puerta (izquierda)
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), rx = -fz, rz = fx;
    const dx = v.x - rx * 1.6 - fx * 0.3, dz = v.z - rz * 1.6 - fz * 0.3;
    const p = pedLibre(ctx.npc, ps.x, ps.z);
    if (p) {
      const spot = player.freeSpot(dx, dz, 0.35) || { x: dx, z: dz };
      p.active = true; p.x = spot.x; p.z = spot.z; p.y = terrain.height(p.x, p.z); p.h = Math.atan2(ps.x - p.x, -(ps.z - p.z));
      p.route = null; p.goal = null; p.dog = null; p.fall = null; p.pitch = p.roll = p.lift = p.spin = 0; p.to = null; p.from = null; p.rag = null;
      if (j.reac < 0.4 && j.reac >= 0.15) { p.state = 'flee'; p.fleeX = rx; p.fleeZ = rz; p.timer = 3; p.v = 3; say(p, LINES.huye, 2.4); }
      else { p.state = 'angry'; p.timer = 3.5; say(p, LINES.conductor, 3, 'is-angry'); }
      c.conductor = p;
    }
    if (j.reac < 0.15) { player.herir?.(6, 'forcejeo'); ps.shake = Math.min(1, ps.shake + 0.3); }
    denunciar(c.x, c.z, c, p, 10 + rnd() * 8);
    return c;
  }

  function update(dt) {
    dt = Math.min(dt, 0.05); now += dt;
    denunciaTick();
    if (!job) return;
    job.t += dt;
    if (ps.mode !== 'pie' || ps.rag || Math.hypot(ps.x - job.x, ps.z - job.z) > 1.2) { cancel('Lo has dejado a medias'); return; }
    if (job.tipo === 'trafico' && !job.v.active) { cancel(); return; }
    const k = job.t / job.dur;
    showUI(job.tipo === 'trafico' ? (job.reac < 0.15 ? 'Forcejeando con el conductor…' : 'Sacando al conductor…') : 'Forzando la cerradura…', k);
    // alarma
    if (job.alarmAt != null && !job.alarm && job.t > job.alarmAt) {
      job.alarm = true; stats.alarmas++;
      if (job.b) ctx.fisica?.alarm?.(job.b, 2);
      else if (job.c) { job.c.alarm = 10; }
      const ws = witnesses(ps.x, ps.z, 40);
      for (const p of ws.slice(0, 2)) { p.headYawT = 0; p.headT = 3; }
      if (ws.length) { say(ws[0], LINES.testigo, 2.8, 'is-angry'); denunciar(ps.x, ps.z, job.c || null, ws[0], 8 + rnd() * 5); job.denunciado = true; }
    }
    // alguien mira mientras forcejeas
    if (!job.seen && job.t > 1 && rnd() < dt * 0.6) {
      const ws = witnesses(ps.x, ps.z, 22);
      if (ws.length) { job.seen = true; say(ws[0], LINES.testigo, 2.6, 'is-angry'); if (!job.denunciado) { denunciar(ps.x, ps.z, null, ws[0], 9 + rnd() * 6); job.denunciado = true; } }
    }
    // la persona mira hacia el coche y «trabaja» con las manos
    const tgt = job.v || job.c || job.b;
    if (tgt) { ps.heading = Math.atan2(tgt.x - ps.x, -(tgt.z - ps.z)); }
    if (k >= 1) finish();
  }
  addEventListener('keydown', e => { if (e.code === 'Escape' && job) cancel(); });
  player.robo = { intentar };
  void People;
  return {
    update, stats, robados,
    pendientes: pend, DUENO_T, get now() { return now; },
    get estado() { return job ? { tipo: job.tipo, t: job.t, dur: job.dur, alarma: job.alarm } : null; },
    on(name, fn) { (listeners[name] ||= []).push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn); }; },
    intentar,
  };
}
