// Ir de pasajero en los autobuses de línea (M-152) que mueve npc.js por su recorrido real.
// Sistema enchufable: init(ctx) → { update(dt), post(dt), riding, … }. npc.js llama a post(dt) al final de su
// update (con el autobús ya movido) para colocar al jugador y la cámara sin un fotograma de retraso.
//
// Controles (a pie, junto a la puerta delantera de un autobús parado con las puertas abiertas):
//   F  subir (se cobra el billete, 1,55 €) · dentro: F pide parada (o baja si está en una parada con las
//   puertas abiertas) · V cambia entre vista exterior y la del asiento · el ratón mira alrededor.
// Mientras se va dentro, el jugador viaja con el autobús: player.state.x/z siguen al autobús (minimapa,
// misiones y carga del mapa funcionan igual) y el cuerpo se oculta. Las teclas de andar no hacen nada.
import './autobus.css';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export function init(ctx) {
  const { player, camera, terrain, scene } = ctx;
  const ps = player.state;
  const bus = () => ctx.npc?.bus;
  let ride = null;                 // { v, view, req, look, pitch, yaw0, t }
  let offT = 0, person = null, lastYaw = ps.camYaw, nearV = null, holdUsed = new WeakMap();
  const stats = { boarded: 0, alighted: 0, paid: 0, requests: 0 };

  // ---------------------------------------------------------------- rótulos (DOM propio)
  const panel = document.createElement('div'); panel.className = 'bus-panel bus-off';
  const hint = document.createElement('div'); hint.className = 'bus-hint bus-off';
  document.body.append(panel, hint);
  let panelHtml = '', hintHtml = '';
  const setPanel = h => { if (h !== panelHtml) { panelHtml = h; panel.innerHTML = h; } panel.classList.toggle('bus-off', !h); };
  const setHint = h => { if (h !== hintHtml) { hintHtml = h; hint.innerHTML = h; } hint.classList.toggle('bus-off', !h); };
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const nice = s => esc(String(s || '').toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\bAv\b/g, 'Av.').replace(/\bUrb\b/g, 'Urb.').replace(/\bRtda\b/g, 'Rotonda').replace(/\bPena\b/g, 'Peña').replace(/\(V\)|\(I\)/g, '').trim());
  const euros = x => x.toFixed(2).replace('.', ',') + ' €';
  const sound = n => { try { ctx.ambience?.audio?.play?.(n, { volume: 0.6 }); } catch (e) { /* sin audio */ } };
  function notice(text) { try { ctx.missions?._debug?.toast?.(text); } catch (e) { /* */ } }

  // ---------------------------------------------------------------- subir / bajar
  function doorDist(v) { const d = bus().doorPt(v, true, 0.6); return Math.hypot(d.x - ps.x, d.z - ps.z); }
  function boardable() {
    const B = bus(); if (!B || ps.mode !== 'pie' || ride) return null;
    let best = null, bd = 4.2;
    for (const v of B.active()) {
      if (v.mode !== 'bus' || v.bus.doors < 0.55) continue;
      const d = doorDist(v); if (d < bd) { bd = d; best = v; }
    }
    return best;
  }
  function board(v) {
    const B = bus(); if (!B || !v?.line) return false;
    const fare = B.fare ?? 1.55;
    ride = { v, view: 'ext', req: null, look: 0, pitch: 0, t: 0, camDist0: ps.camDist };
    v.bus.rider = true; B.hold(v, 2.0);
    ctx.missions?.cobrar?.(-fare, 0, `Billete ${v.line.ref}: ${euros(fare)}`);
    stats.boarded++; stats.paid += fare; sound('coin');
    ps.vx = ps.vz = ps.vy = 0; ps.speed = 0;
    ps.camDist = Math.max(ps.camDist, 16); ps.camYaw = v.h; lastYaw = ps.camYaw;
    return true;
  }
  function alight() {
    const B = bus(); if (!ride) return false;
    const v = ride.v;
    // por la puerta de en medio, a la acera (si no hay sitio, por la delantera)
    let p = null;
    for (const [front, out] of [[false, 1.3], [true, 1.3], [false, 2.0], [true, 2.0]]) {
      const q = B.doorPt(v, front, out);
      const c = ctx.npc.graph.raster.at(q.x, q.z);
      if (!ctx.npc.graph.solids.pt(q.x, q.z) && c !== 3 && c !== 4) { p = q; if (c !== 2) break; }
    }
    if (!p) return false;
    ps.x = p.x; ps.z = p.z; ps.y = terrain.height(p.x, p.z); ps.vx = ps.vz = ps.vy = 0; ps.air = false; ps.speed = 0;
    ps.heading = v.h + Math.PI / 2; ps.camYaw = v.h - Math.PI / 2 + 0.5; offT = 6; ps.wpx = ps.x; ps.wpz = ps.z;
    v.bus.rider = false; v.bus.interior = false; B.hold(v, 1.5);
    ps.camDist = ride.camDist0; ride = null; stats.alighted++;
    if (person) person.visible = true;
    setPanel('');
    return true;
  }
  function requestStop() {
    if (!ride || ride.req) return;
    const st = bus().nextStop(ride.v); if (!st) return;
    ride.req = st; stats.requests++; sound('checkpoint');
  }

  // ---------------------------------------------------------------- teclas (fase de captura: antes que player.js)
  const BLOCK = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyR', 'KeyP', 'KeyX', 'KeyH']);
  addEventListener('keydown', e => {
    if (ride) {
      if (e.code === 'KeyF') {
        e.stopImmediatePropagation(); e.preventDefault(); if (e.repeat) return;
        const v = ride.v;
        if (v.mode === 'bus' && v.bus.doors > 0.5) alight(); else requestStop();
      } else if (e.code === 'KeyV') {
        e.stopImmediatePropagation(); if (!e.repeat) { ride.view = ride.view === 'ext' ? 'int' : 'ext'; ride.look = 0; }
      } else if (BLOCK.has(e.code)) { e.stopImmediatePropagation(); e.preventDefault(); }
      return;
    }
    if (e.code === 'KeyF' && !e.repeat && ps.mode === 'pie') {
      const v = boardable();
      if (v) { e.stopImmediatePropagation(); e.preventDefault(); board(v); }
    }
  }, true);

  // ---------------------------------------------------------------- cada fotograma
  function findPerson() {
    if (person) return person;
    for (const o of scene.children) if (o.position.x === ps.x && o.position.z === ps.z && o.position.y === ps.y && o.type !== 'Mesh' && !o.isInstancedMesh) { person = o; break; }
    return person;
  }
  function update(dt) {
    // (antes de npc): avisos para subir
    if (ride) return;
    const B = bus(); if (!B) return;
    if (offT > 0) { offT -= dt; setHint(''); return; }
    nearV = null;
    if (ps.mode === 'pie') {
      let bd = 9;
      for (const v of B.active()) {
        if (v.mode !== 'bus') continue;
        const d = doorDist(v); if (d < bd) { bd = d; nearV = v; }
      }
    }
    if (nearV) {
      // el conductor espera un poco si el jugador se acerca a la puerta (como mucho 20 s por parada)
      const used = holdUsed.get(nearV) || { st: null, t: 0 };
      if (used.st !== nearV.bus.at) { used.st = nearV.bus.at; used.t = 0; }
      if (used.t < 20) { B.hold(nearV, 0.6); used.t += dt; }
      holdUsed.set(nearV, used);
      const ok = nearV.bus.doors > 0.55 && doorDist(nearV) < 4.2;
      setHint(ok ? `<b>F</b> · subir al <b>${esc(nearV.line.ref)}</b> → ${nice(B.dest(nearV))} (${euros(B.fare ?? 1.55)})` : `Autobús <b>${esc(nearV.line.ref)}</b> → ${nice(B.dest(nearV))}: acércate a la puerta delantera`);
    } else setHint('');
  }
  function post(dt) {
    if (!ride) return;
    const B = bus(), v = ride.v;
    ride.t += dt;
    if (!v.active) { alight(); return; }
    findPerson(); if (person) person.visible = false;
    // el jugador viaja con el autobús (un poco por encima del suelo: así nada le «atropella»)
    ps.x = v.x; ps.z = v.z; ps.y = terrain.height(v.x, v.z) + 1.5; ps.vx = ps.vz = ps.vy = 0; ps.heading = v.h; ps.speed = 0;
    ps.wpx = ps.x; ps.wpz = ps.z;
    // parada pedida: al llegar y abrir puertas, se baja solo
    const atStop = v.mode === 'bus' && v.bus.at;
    if (ride.req && atStop && v.bus.at === ride.req && v.bus.doors > 0.8) { alight(); return; }
    if (ride.req && atStop && v.bus.at !== ride.req && ride.req.ls < B.loopS(v) - 30) ride.req = null;
    // ---- cámara
    const dy = wrap(ps.camYaw - lastYaw); lastYaw = ps.camYaw;
    const y0 = v.y ?? terrain.height(v.x, v.z), fx = Math.sin(v.h), fz = -Math.cos(v.h), rx = -fz, rz = fx;
    v.bus.interior = ride.view === 'int';
    if (ride.view === 'int') {
      // asiento de ventanilla a la derecha, en la mitad del autobús, mirando hacia delante
      ride.look = clamp(ride.look + dy, -2.7, 2.7);
      const ex = v.x + rx * 0.62 - fx * 1.0, ez = v.z + rz * 0.62 - fz * 1.0, ey = y0 + 0.62 + 1.22;
      const yaw = v.h + ride.look, pitch = -(ps.camPitch - 0.28) * 0.7;
      camera.position.set(ex, ey, ez);
      camera.lookAt(ex + Math.sin(yaw) * Math.cos(pitch) * 10, ey + Math.sin(pitch) * 10, ez - Math.cos(yaw) * Math.cos(pitch) * 10);
    } else {
      // por fuera: detrás y por encima, girando con el autobús salvo que se mueva el ratón
      if (Math.abs(dy) < 1e-4 && v.v > 0.5) ps.camYaw += wrap(v.h - ps.camYaw) * Math.min(1, dt * 1.2);
      lastYaw = ps.camYaw;
      const yaw = ps.camYaw, pitch = clamp(ps.camPitch, 0.12, 1.2), d = Math.max(ps.camDist, 13);
      const tx = v.x, tz = v.z, ty = y0 + 2.2;
      let px = tx - Math.sin(yaw) * Math.cos(pitch) * d, pz = tz + Math.cos(yaw) * Math.cos(pitch) * d, py = ty + Math.sin(pitch) * d;
      py = Math.max(py, terrain.height(px, pz) + 0.6);
      camera.position.set(px, py, pz); camera.lookAt(tx, ty, tz);
    }
    // ---- rótulo: próxima parada
    const st = atStop ? v.bus.at : B.nextStop(v);
    const head = `<span class="bus-line">${esc(v.line.ref)}</span>${nice(B.dest(v))}`;
    let body;
    if (atStop) body = `<span class="bus-next">Parada: <b>${nice(st.name)}</b></span>`;
    else body = `<span class="bus-next">Próxima parada: <b>${st ? nice(st.name) : '—'}</b></span>`;
    const req = ride.req ? `<span class="bus-req">● Parada solicitada: ${nice(ride.req.name)}</span>` : '';
    const keys = `<span class="bus-keys">${atStop && v.bus.doors > 0.5 ? '<b>F</b> bajar aquí' : '<b>F</b> pedir parada'} · <b>V</b> ${ride.view === 'ext' ? 'vista desde el asiento' : 'vista exterior'} · ratón: mirar</span>`;
    setPanel(`${head}<br>${body}${req}${keys}`);
    setHint('');
  }

  return {
    update, post, stats,
    get riding() { return !!ride; },
    get ride() { return ride; },
    board, alight, requestStop, boardable,
    setView(vw) { if (ride) ride.view = vw; },
  };
}
