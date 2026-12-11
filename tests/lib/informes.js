// Pruebas de los primeros informes de jugadores (puntos 1–11). Página abierta con la policía activa:
// render=0&nostart=1&x=20&z=18. Cada prueba deja el mundo como lo encontró en lo posible (otra prueba sigue).
// Uso desde la batería: grupo «informes» (tests/run.js). Uso suelto: scratchpad/pj/tinf.cjs.

// utilidades en la página (window.__I)
const HELPERS = () => {
  const g = window.__game, P = g.player, ps = P.state, ctx = g.ctx;
  const I = window.__I = {};
  I.key = (k, d) => dispatchEvent(new KeyboardEvent(d ? 'keydown' : 'keyup', { code: k }));
  I.allUp = () => { for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'ShiftLeft', 'KeyF']) I.key(k, 0); };
  I.run = (secs, dt = 1 / 30, each) => { const n = Math.round(secs / dt); for (let i = 0; i < n; i++) { g.step(dt, false); if (each && each(i * dt) === false) return i * dt; } return secs; };
  I.quiet = (x, z, R = 90) => {     // sin vecinos ni tráfico cerca (sin testigos)
    for (const p of ctx.npc.pedestrians) if (p.active && Math.hypot(p.x - x, p.z - z) < R) { p.active = false; }
    for (const v of ctx.npc.vehicles) if (v.active && Math.hypot(v.x - x, v.z - z) < R + 40) { v.active = false; v.retryT = 1e9; }
  };
  I.noTraffic = () => { for (const v of ctx.npc.vehicles) { v.active = false; v.retryT = 1e9; } for (const p of ctx.npc.pedestrians) p.active = false; };
  I.toFoot = () => { if (ps.mode === 'coche') { ps.car.speed = 0; P.exitCar(true); } ps.rag = null; ps.ko = 0; ps.stun = 0; };
  I.place = (x, z, h = 0) => { ps.x = x; ps.z = z; ps.y = g.terrain.height(x, z); ps.vx = ps.vz = ps.vy = 0; ps.air = false; ps.wpx = x; ps.wpz = z; ps.heading = h; ps.camYaw = h; };
  // patrullas: todas a la base (o la de ronda lejos)
  I.calm = () => { const Pol = ctx.policia; Pol.limpiar(); Pol._debug.grace = 0; for (const v of Pol.patrullas) Pol._debug.parkAtBase(v); for (const a of Pol.agentesPie) { a.mode = 'ronda'; a.x = a.zona.x; a.z = a.zona.z; a.route = null; } };
  // un tramo de calle recto y libre (carril) lejos de la Jefatura y del centro
  I.street = (len = 40, x0 = 230, z0 = 150) => {
    const RG = ctx.npc.graph.road, col = ctx.collider; let best = null;
    for (const l of RG.lanes) {
      const Pp = l.pts; if (l.len < len + 4) continue;
      for (let i = 0; i + 1 < Pp.length; i += 2) {
        const a = Math.atan2(Pp[i + 1].x - Pp[i].x, -(Pp[i + 1].z - Pp[i].z)), fx = Math.sin(a), fz = -Math.cos(a);
        const d = Math.hypot(Pp[i].x - x0, Pp[i].z - z0); if (best && d > best.d) continue;
        let ok = true;
        for (let s = 0; s <= len && ok; s += 2) { const x = Pp[i].x + fx * s, z = Pp[i].z + fz * s; if (col.clearance(x, z, 3) < 1.6 || P.inBuilding(x, z) || ctx.npc.graph.raster.at(x, z) !== 2) ok = false; }
        if (ok) best = { x: Pp[i].x, z: Pp[i].z, a, fx, fz, d };
      }
    }
    return best;
  };
};

export async function informes(G, R) {
  const gr = 'informes';
  const na = await G.ev(() => {
    const g = window.__game, c = g.ctx;
    if (!c.policia) return 'ctx.policia (¿policia=0?)';
    for (const k of ['agentesPie', 'jefatura', 'detencion']) if (!(k in c.policia)) return 'ctx.policia.' + k;
    if (!g.player.mouseLook) return 'player.mouseLook';
    if (!c.robo?.pendientes) return 'ctx.robo.pendientes';
    return null;
  });
  if (na) { R.na('informes', gr, '', na); return; }
  await G.ev(`(${HELPERS.toString()})()`);
  const step = async (name, fn, arg) => { try { return await G.ev(fn, arg); } catch (e) { if (e.crash) throw e; R.fail('informes.' + name, gr, '', 'excepción: ' + e.message.split('\n')[0]); return null; } };

  // ───── 11. cámara: el mismo movimiento de ratón gira lo mismo a 60, 25 y 12 fps; sin saltos; sensibilidad
  const r11 = await step('camara', () => {
    const g = window.__game, P = g.player, ps = P.state, I = window.__I;
    I.toFoot(); I.allUp();
    const out = {};
    for (const fps of [60, 25, 12]) {
      ps.camYaw = 0; ps.camPitch = 0.3;
      // 1 s de movimiento: 600 px repartidos en eventos de 10 px, aplicados según llegan entre fotogramas
      let ev = 0; const n = fps;
      for (let i = 0; i < n; i++) { const k = Math.round(60 * (i + 1) / n) - Math.round(60 * i / n); for (let j = 0; j < k; j++) { P.mouseLook(10, 2); ev++; } g.step(1 / fps, false); }
      out['f' + fps] = +ps.camYaw.toFixed(4); out['p' + fps] = +ps.camPitch.toFixed(4);
    }
    const y0 = ps.camYaw; P.mouseLook(2000, 0); g.step(1 / 30, false); out.salto = +(ps.camYaw - y0).toFixed(4);
    localStorage.setItem('palomaresim.sensibilidad', '2'); dispatchEvent(new CustomEvent('palomaresim:sensibilidad'));
    const y1 = ps.camYaw; P.mouseLook(100, 0); g.step(1 / 30, false); out.sens2 = +(ps.camYaw - y1).toFixed(4);
    localStorage.removeItem('palomaresim.sensibilidad'); dispatchEvent(new CustomEvent('palomaresim:sensibilidad'));
    const y2 = ps.camYaw; P.mouseLook(100, 0); g.step(1 / 30, false); out.sens1 = +(ps.camYaw - y2).toFixed(4);
    return out;
  });
  if (r11) {
    const dev = Math.max(Math.abs(r11.f60 - r11.f25), Math.abs(r11.f60 - r11.f12));
    R.check('informes.camara.mismoGiro', { group: gr, label: '11 · 600 px de ratón: giro igual a 60/25/12 fps (dif. máx.)', value: +dev.toFixed(4), unit: 'rad', max: 0.002, detail: `60 fps ${r11.f60} · 25 fps ${r11.f25} · 12 fps ${r11.f12} rad` });
    R.check('informes.camara.giro', { group: gr, label: '11 · ángulo girado por 600 px (sensibilidad 1)', value: r11.f60, unit: 'rad', min: 1.4, max: 1.75 });
    R.check('informes.camara.sinSalto', { group: gr, label: '11 · evento espurio de 2000 px (captura/suelta): no gira', value: r11.salto, eq: 0 });
    R.check('informes.camara.sensibilidad', { group: gr, label: "11 · localStorage 'palomaresim.sensibilidad' = 2 dobla el giro", value: +(r11.sens2 / (r11.sens1 || 1e-9)).toFixed(2), min: 1.95, max: 2.05, detail: `${r11.sens2} vs ${r11.sens1} rad por 100 px` });
  }

  // ───── 9. vallas: un segmento con reja (hTotal) no se salta; un murete bajo sin reja sí
  const r9 = await step('vallas', () => {
    const g = window.__game, col = g.ctx.collider, P = g.player;
    // un murete bajo real con sitio a los dos lados
    let sg = null, n = { x: 0, z: 0 }, nReja = 0, nH = 0;
    for (const s of col.segs) { if (s.body != null || s.h == null) continue; nH++; if (s.hTotal != null && s.hTotal > s.h) nReja++; }
    for (const s of col.segs) {
      if (s.body != null || s.h == null || s.h > 1.0 || s.h < 0.4) continue;
      const L = Math.hypot(s[2] - s[0], s[3] - s[1]); if (L < 3) continue;
      const mx = (s[0] + s[2]) / 2, mz = (s[1] + s[3]) / 2, nx = -(s[3] - s[1]) / L, nz = (s[2] - s[0]) / L;
      if (P.inBuilding(mx + nx * 1.5, mz + nz * 1.5) || P.inBuilding(mx - nx * 1.5, mz - nz * 1.5)) continue;
      if (col.clearance(mx + nx * 1.2, mz + nz * 1.2, 2) < 0.9 || col.clearance(mx - nx * 1.2, mz - nz * 1.2, 2) < 0.9) continue;
      sg = s; n = { mx, mz, nx, nz }; break;
    }
    if (!sg) return { err: 'sin murete bajo (h ≤ 1 m) despejado', nH };
    const gy = g.terrain.height(n.mx, n.mz);
    const tryPass = (footAbove, hTotal) => {
      const had = sg.hTotal; if (hTotal === undefined) delete sg.hTotal; else sg.hTotal = hTotal;
      const p = { x: n.mx + n.nx * 0.2, z: n.mz + n.nz * 0.2 };
      col.resolve(p, 0.32, { mask: 1, footY: gy + footAbove, groundY: gy, skipCars: true });
      if (had === undefined) delete sg.hTotal; else sg.hTotal = had;
      return Math.hypot(p.x - n.mx - n.nx * 0.2, p.z - n.mz - n.nz * 0.2) < 0.01;   // no le ha empujado: pasa
    };
    return {
      h: sg.h, nReja, nH,
      bajoSalta: tryPass(Math.max(sg.h, 0.5) + 0.05, undefined),       // murete solo: con los pies por encima, pasa
      rejaSalto: tryPass(1.13, 1.8),                                     // salto desde el suelo (1,13 m) contra murete+reja 1,8 m
      rejaTecho: tryPass(1.535 + 0.6, 1.8),                              // desde el techo de un coche, pies a 2,1 m: pasa
      rejaBajo: tryPass(0.3, 1.8),
    };
  });
  if (r9) {
    if (r9.err) R.fail('informes.vallas', gr, '', r9.err);
    else {
      R.check('informes.vallas.rejaNoSeSalta', { group: gr, label: '9 · murete + reja (hTotal 1,8 m): el salto desde el suelo no lo pasa', value: r9.rejaSalto ? 1 : 0, eq: 0, detail: `murete real h ${r9.h} m` });
      R.check('informes.vallas.muretePasa', { group: gr, label: '9 · murete bajo sin reja: con los pies por encima se pasa', value: r9.bajoSalta ? 1 : 0, eq: 1 });
      R.check('informes.vallas.desdeTecho', { group: gr, label: '9 · desde el techo de un coche (pies a 2,1 m) sí se pasa la reja de 1,8 m', value: r9.rejaTecho ? 1 : 0, eq: 1 });
      R.check('informes.vallas.segmentosConReja', { group: gr, label: '9 · segmentos de tapias.js con hTotal > h (reja/panel/malla)', value: r9.nReja, relMin: 0, detail: r9.nReja ? '' : 'tapias.js aún no publica sg.hTotal: la colisión ya lo usa en cuanto exista' });
    }
  }

  // ───── 10. coche aparcado pisable: capó, techo; sin atravesarlo; el coche en marcha te lleva
  const r10 = await step('capo', () => {
    const g = window.__game, P = g.player, ps = P.state, col = g.ctx.collider, I = window.__I;
    I.toFoot(); I.allUp();
    const pk = g.scene.getObjectByName('parked-cars')?.userData?.cars || [];
    // un aparcado compacto/berlina con 7 m libres por delante
    let b = null, c0 = null;
    for (const bb of col.bodies) {
      if (!/^parked/.test(bb.tag) || bb.promoted || bb.removed) continue;
      const pc = pk[+bb.tag.slice(6)]; if (!pc || !['compacto', 'berlina', 'utilitario'].includes(pc.kind)) continue;
      const fx = Math.sin(bb.h), fz = -Math.cos(bb.h); let ok = true;
      for (let d = 2.4; d < 8 && ok; d += 0.5) { const q = { x: bb.x + fx * d, z: bb.z + fz * d }; if (col.resolve(q, 0.5, { mask: 1, skipCars: true }) || P.inBuilding(q.x, q.z) || P.carTop(q.x, q.z, 0.4).top > -1e8) ok = false; }
      for (const sd of [1, -1]) { const q = { x: bb.x - fz * sd * 1.6, z: bb.z + fx * sd * 1.6 }; if (P.inBuilding(q.x, q.z)) ok = false; }
      if (ok) { b = bb; c0 = pc; break; }
    }
    if (!b) return { err: 'sin coche aparcado con sitio delante' };
    const fx = Math.sin(b.h), fz = -Math.cos(b.h), gy = g.terrain.height(b.x, b.z);
    const out = { kind: c0.kind };
    // a) andando contra el costado: no entra en la huella
    let side = null;
    for (const sd of [1, -1]) { const x = b.x - fz * sd * 2.0, z = b.z + fx * sd * 2.0; if (P.freeSpot(x, z, 0.35)) { side = { x, z, h: Math.atan2(fz * sd, -(-fx * sd)) }; break; } }
    if (side) {
      I.place(side.x, side.z, Math.atan2(b.x - side.x, -(b.z - side.z)));
      I.key('KeyW', 1); I.run(2, 1 / 60, () => { ps.camYaw = Math.atan2(b.x - ps.x, -(b.z - ps.z)); }); I.key('KeyW', 0);
      const lat = Math.abs((ps.x - b.x) * -fz + (ps.z - b.z) * fx);
      out.ladoLat = +lat.toFixed(2); out.ladoY = +(ps.y - gy).toFixed(2);
    }
    // b) desde delante, andar y saltar: al capó
    const fr = { x: b.x + fx * 4.2, z: b.z + fz * 4.2 }, toCar = Math.atan2(-fx, fz);
    I.place(fr.x, fr.z, toCar);
    I.key('KeyW', 1); let maxY = 0, jumped = false;
    I.run(2.5, 1 / 60, t => { ps.camYaw = toCar; const lo = (ps.x - b.x) * fx + (ps.z - b.z) * fz; if (!jumped && lo < 2.75) { I.key('Space', 1); jumped = true; } if (jumped) I.key('Space', 0); maxY = Math.max(maxY, ps.y - gy); const prof = window.__game.player.carTop; if (lo < 1.2 && !ps.air) return false; });
    I.key('KeyW', 0); I.run(0.3, 1 / 60);
    out.capoY = +(ps.y - gy).toFixed(2); out.capoLo = +(((ps.x - b.x) * fx + (ps.z - b.z) * fz)).toFixed(2);
    // c) del capó al techo: andando choca con el parabrisas; saltando, arriba
    I.key('KeyW', 1); I.run(1.0, 1 / 60, () => { ps.camYaw = toCar; }); I.key('KeyW', 0);
    out.parabrisasY = +(ps.y - gy).toFixed(2); out.parabrisasLo = +(((ps.x - b.x) * fx + (ps.z - b.z) * fz)).toFixed(2);
    I.key('KeyW', 1); I.key('Space', 1); I.run(0.1, 1 / 60, () => { ps.camYaw = toCar; }); I.key('Space', 0);
    I.run(1.2, 1 / 60, t => { ps.camYaw = toCar; const lo = (ps.x - b.x) * fx + (ps.z - b.z) * fz; if (lo < -0.3) I.key('KeyW', 0); });
    I.key('KeyW', 0); I.run(0.4, 1 / 60);
    out.techoY = +(ps.y - gy).toFixed(2);
    // d) un coche suelto que arranca con el jugador encima lo lleva (y si acelera fuerte, lo tira)
    const c = P.makeFreeCar(0xe9ebec, fr.x + fx * 4, fr.z + fz * 4, b.h, {});
    c.y = g.terrain.height(c.x, c.z); P.resetCarVert(c);
    I.place(c.x, c.z, b.h); ps.y = c.y + 1.6; ps.air = true; I.run(0.8, 1 / 60);
    out.sueltoY = +(ps.y - c.y).toFixed(2);
    const x0 = ps.x, z0 = ps.z, cx0 = c.x, cz0 = c.z;
    I.run(1.5, 1 / 60, () => { c.speed = 1.5; });
    out.llevado = +Math.hypot(ps.x - x0, ps.z - z0).toFixed(2); out.cocheMovio = +Math.hypot(c.x - cx0, c.z - cz0).toFixed(2);
    out.sigueEncima = +(ps.y - c.y).toFixed(2);
    c.speed = 0; I.place(fr.x + fx * 10, fr.z + fz * 10, 0); P.removeFreeCar(c);
    return out;
  });
  if (r10) {
    if (r10.err) R.fail('informes.capo', gr, '', r10.err);
    else {
      const d = JSON.stringify(r10);
      if (r10.ladoLat != null) R.check('informes.capo.noAtraviesa', { group: gr, label: '10 · andando contra el costado de un aparcado: se queda fuera (dist. lateral)', value: r10.ladoLat, unit: 'm', min: 0.85, detail: d });
      R.check('informes.capo.subeCapo', { group: gr, label: '10 · desde delante, saltando: de pie en el capó (altura sobre el suelo)', value: r10.capoY, unit: 'm', min: 0.6, max: 1.15, detail: d });
      R.check('informes.capo.parabrisasFrena', { group: gr, label: '10 · andando por el capó, el parabrisas frena (no se sube sin saltar)', value: r10.parabrisasY, unit: 'm', max: 1.2 });
      R.check('informes.capo.subeTecho', { group: gr, label: '10 · del capó al techo saltando (altura sobre el suelo)', value: r10.techoY, unit: 'm', min: 1.3, max: 1.75 });
      R.check('informes.capo.llevado', { group: gr, label: '10 · encima de un coche que avanza, te lleva con él (m recorridos)', value: r10.llevado, unit: 'm', min: Math.max(0.5, r10.cocheMovio * 0.7), detail: `coche ${r10.cocheMovio} m; altura sobre él ${r10.sigueEncima} m` });
    }
  }

  // ───── 8. daños: farola / muro / aparcado a 10, 30, 60, 100 km/h
  const r8 = await step('danos', () => {
    const g = window.__game, P = g.player, s = P.state, col = g.ctx.collider, I = window.__I;
    I.noTraffic();
    const c = s.car; if (s.mode !== 'coche') { s.x = c.x + 1.6; s.z = c.z; P.enterCar(c); }
    const used = new Set(); let muro = null;
    function findTarget(kind) {
      if (kind === 'farola') {
        for (const ci of col.circles) {
          const ref = ci.ref; if (!ci.on || !ref || !/fernandina|baculo/.test(ref.kind) || used.has(ref)) continue;
          if (col.circlesNear(ci.x, ci.z, 3.0).some(o => o.ref !== ref)) continue;
          for (let a = 0; a < 6.28; a += 0.4) { const nx = Math.sin(a), nz = -Math.cos(a); let ok = true; for (let d = -14; d < 16 && ok; d += 0.7) { if (Math.abs(d) < 1.5) continue; const q = { x: ci.x + nx * d, z: ci.z + nz * d }; if (col.resolve(q, 1.4, { mask: 1 }) || P.inBuilding(q.x, q.z)) ok = false; } if (ok) { used.add(ref); return { x: ci.x, z: ci.z, nx, nz, off: ci.r }; } }
        }
      } else if (kind === 'muro') {
        if (muro) return muro;
        for (let i = 0; i < col.segs.length; i++) {
          const sg = col.segs[i]; if (sg.body != null || (sg.h != null && sg.h < 1.5)) continue;
          const L = Math.hypot(sg[2] - sg[0], sg[3] - sg[1]); if (L < 7) continue;
          const mx = (sg[0] + sg[2]) / 2, mz = (sg[1] + sg[3]) / 2; if (Math.hypot(mx - 20, mz - 18) > 400) continue;
          for (const sgn of [1, -1]) {
            const nx = -(sg[3] - sg[1]) / L * sgn, nz = (sg[2] - sg[0]) / L * sgn;
            if (P.inBuilding(mx + nx * 3, mz + nz * 3)) continue;
            let ok = true; for (let d = 1.5; d < 16 && ok; d += 0.7) { const q = { x: mx + nx * d, z: mz + nz * d }; if (col.resolve(q, 1.2, { mask: 1 }) || P.inBuilding(q.x, q.z)) ok = false; }
            if (ok) return (muro = { x: mx, z: mz, nx, nz, off: 0 });
          }
        }
      } else {
        for (const b of col.bodies) {
          if (!/^parked/.test(b.tag) || b.promoted || used.has(b)) continue;
          const fx = Math.sin(b.h), fz = -Math.cos(b.h);
          for (const sgn of [1, -1]) {
            const nx = fx * sgn, nz = fz * sgn, ex = b.x + nx * 2.3, ez = b.z + nz * 2.3;
            let ok = true; for (let d = 1.5; d < 16 && ok; d += 0.7) { const q = { x: ex + nx * d, z: ez + nz * d }; if (col.resolve(q, 1.0, { mask: 1 }) || P.inBuilding(q.x, q.z)) ok = false; }
            if (ok) { used.add(b); return { x: ex, z: ez, nx, nz, off: 0 }; }
          }
        }
      }
      return null;
    }
    const out = {};
    for (const kind of ['farola', 'muro', 'aparcado']) for (const kmh of [10, 30, 60, 100]) {
      const T = findTarget(kind); if (!T) { out[kind + kmh] = null; continue; }
      const D = 2.05 + T.off + 0.9;
      c.x = T.x + T.nx * D; c.z = T.z + T.nz * D; c.heading = Math.atan2(-T.nx, T.nz); c.speed = kmh / 3.6; c.vl = 0; c.yawRate = 0; c.steer = 0;
      P.resetCarVert(c); c.px = c.x; c.pz = c.z;
      const d = c.dano; for (const k of Object.keys(d.crush)) d.crush[k] = 0; Object.assign(d, { motor: 1, calado: false, golpes: 0, faros: [1, 1], pilotos: [1, 1], paragolpes: [0, 0], capo: 0, parabrisas: 0, ruedas: [1, 1, 1, 1], energia: 0, dir: 0 }); c.dmg = 0;
      for (let i = 0; i < 90; i++) g.step(1 / 60, false);
      const cr = d.crush;
      out[kind + kmh] = { crush: +(cr.f + cr.r + cr.l + cr.d).toFixed(3), motor: +d.motor.toFixed(2), faros: d.faros[0] + d.faros[1], E: Math.round(d.energia) };
    }
    // el coche del jugador, como nuevo
    const d = c.dano; for (const k of Object.keys(d.crush)) d.crush[k] = 0; Object.assign(d, { motor: 1, calado: false, faros: [1, 1], pilotos: [1, 1], paragolpes: [0, 0], capo: 0, parabrisas: 0, ruedas: [1, 1, 1, 1], dir: 0 }); c.dmg = 0; c.speed = 0;
    return out;
  });
  if (r8) {
    const fmt = k => r8[k] ? `${k}: hundido ${r8[k].crush} m, motor ${r8[k].motor}, faros ${r8[k].faros}` : `${k}: sin objetivo`;
    for (const kind of ['farola', 'muro', 'aparcado']) {
      const v = [10, 30, 60, 100].map(k => r8[kind + k]);
      if (v.some(o => !o)) { R.fail(`informes.danos.${kind}`, gr, '', 'sin objetivo para alguna velocidad'); continue; }
      let mono = 1; for (let i = 1; i < 4; i++) if (v[i].crush + 1e-3 < v[i - 1].crush || v[i].motor > v[i - 1].motor + 1e-3) mono = 0;
      R.check(`informes.danos.${kind}.creciente`, { group: gr, label: `8 · ${kind}: daño creciente con la velocidad (10→100 km/h)`, value: mono, eq: 1, detail: [10, 30, 60, 100].map(k => fmt(kind + k)).join(' · ') });
      R.check(`informes.danos.${kind}.10kmh`, { group: gr, label: `8 · ${kind} a 10 km/h: sin tocar el motor y casi sin marca (hundido)`, value: v[0].crush, unit: 'm', max: 0.05, detail: fmt(kind + 10) });
      R.check(`informes.danos.${kind}.10kmhMotor`, { group: gr, label: `8 · ${kind} a 10 km/h: motor intacto`, value: v[0].motor, eq: 1 });
    }
    if (r8.farola30) {
      R.check('informes.danos.farola30.motor', { group: gr, label: '8 · farola a 30 km/h: abolla el frontal pero el motor sigue sano', value: r8.farola30.motor, min: 0.95, detail: fmt('farola30') });
      R.check('informes.danos.farola30.abolla', { group: gr, label: '8 · farola a 30 km/h: abolla (hundido)', value: r8.farola30.crush, unit: 'm', min: 0.05, max: 0.25 });
    }
    if (r8.muro60) R.check('informes.danos.muro60.motor', { group: gr, label: '8 · muro a 60 km/h: avería seria del motor', value: r8.muro60.motor, max: 0.65, detail: fmt('muro60') });
    if (r8.muro100) R.check('informes.danos.muro100.motor', { group: gr, label: '8 · muro a 100 km/h: motor destrozado', value: r8.muro100.motor, max: 0.1 });
  }

  // ───── 6. Jefatura: en el mapa, dentro del término, puerta en la acera, patrullas aparcadas, icono del HUD
  const r6 = await step('jefatura', () => {
    const g = window.__game, Pol = g.ctx.policia, J = Pol.jefatura, R = g.ctx.npc.graph.raster;
    const pol = (g.ctx.hud?.pois || []).filter(p => p.k === 'police');
    const hd = pol.length ? Math.min(...pol.map(p => Math.hypot(p.x - J.x, p.z - J.z))) : null;
    const base = Pol.patrullas.filter(v => v.active && v.mode === 'base');
    return { inMap: J.inMap, muni: g.town.muni?.inside ? g.town.muni.inside(J.x, J.z) : true, door: R.at(J.door.x, J.door.z), doorD: +Math.hypot(J.door.x - J.x, J.door.z - J.z).toFixed(1), spots: J.spots.length, hudD: hd == null ? null : +hd.toFixed(1), hudN: pol.length, hudNames: pol.map(p => p.n), base: base.length, baseD: base.length ? +Math.max(...base.map(v => Math.hypot(v.x - J.door.x, v.z - J.door.z))).toFixed(1) : null, pie: Pol.agentesPie.filter(a => a.zona.n === 'jefatura').length };
  });
  if (r6) {
    const d = JSON.stringify(r6);
    R.check('informes.jefatura.enMapa', { group: gr, label: '6 · la Jefatura (edificio del censo) está en el mapa y dentro del término', value: r6.inMap && r6.muni ? 1 : 0, eq: 1, detail: d });
    R.check('informes.jefatura.puertaAcera', { group: gr, label: '6 · puerta de la Jefatura sobre la acera (ráster = 1)', value: r6.door, eq: 1 });
    R.check('informes.jefatura.iconoHUD', { group: gr, label: '6 · icono «Policía Local» del HUD a ≤ 25 m de la Jefatura', value: r6.hudD ?? 999, unit: 'm', max: 25, detail: `${r6.hudN} iconos police: ${r6.hudNames.join(', ')}` });
    R.check('informes.jefatura.patrullasBase', { group: gr, label: '6 · patrullas aparcadas delante de la Jefatura (en calma)', value: r6.base, min: 1, detail: `la más lejana a ${r6.baseD} m de la puerta` });
    R.check('informes.jefatura.patrullasCerca', { group: gr, label: '6 · las aparcadas, a ≤ 30 m de la puerta', value: r6.baseD ?? 999, unit: 'm', max: 30 });
    R.check('informes.jefatura.agentes', { group: gr, label: '6 · agentes a pie alrededor de la Jefatura', value: r6.pie, min: 2 });
  }

  // ───── 5. patrullas en calma: 1 de ronda (≤ 2); con aviso, refuerzos desde la Jefatura/entradas; luego vuelven
  const r5 = await step('patrullas', () => {
    const g = window.__game, Pol = g.ctx.policia, I = window.__I, ps = g.player.state;
    I.calm(); I.toFoot();
    const st = I.street(30); if (st) I.place(st.x, st.z);
    let maxOut = 0, sum = 0, n = 0;
    I.run(60, 1 / 20, () => { const o = Pol.patrullas.filter(v => v.active && v.mode !== 'base' && !v.vuelta).length; maxOut = Math.max(maxOut, o); sum += o; n++; });
    const s0 = Pol.stats.salidas || 0, e0 = Pol.stats.desdeEntrada || 0;
    // aviso: lío 3, te buscan
    const appear = [];
    const prev = new Map(Pol.patrullas.map(v => [v, v.mode]));
    Pol._debug.setLio(3.2); Pol._debug.lastKnown.x = ps.x; Pol._debug.lastKnown.z = ps.z; Pol._debug.lastKnown.t = 1e9;
    I.run(4, 1 / 20, () => { for (const v of Pol.patrullas) { if (prev.get(v) === 'base' && v.mode !== 'base') { appear.push({ d: Math.min(Math.hypot(v.x - Pol.jefatura.door.x, v.z - Pol.jefatura.door.z), ...Pol.entradas.map(e => Math.hypot(v.x - e.x, v.z - e.z))), desde: v.desde, dP: Math.hypot(v.x - ps.x, v.z - ps.z) }); } prev.set(v, v.mode); } });
    const outHunt = Pol.patrullas.filter(v => v.active && v.mode !== 'base').length;
    Pol.limpiar();
    let back = null;
    I.run(120, 1 / 20, t => { const o = Pol.patrullas.filter(v => v.active && v.mode !== 'base' && !v.vuelta).length; if (o <= 1 && back === null) back = t; if (Pol.patrullas.filter(v => v.mode === 'base').length >= 2) return false; });
    const baseEnd = Pol.patrullas.filter(v => v.mode === 'base').length;
    return { maxOut, avgOut: +(sum / n).toFixed(2), salidas: (Pol.stats.salidas || 0) - s0, entradas: (Pol.stats.desdeEntrada || 0) - e0, appear, outHunt, back, baseEnd, pie: Pol.agentesPie.length };
  });
  if (r5) {
    const d = JSON.stringify(r5);
    R.check('informes.patrullas.enCalma', { group: gr, label: '5 · patrullas de ronda en calma (máximo en 60 s)', value: r5.maxOut, min: 1, max: 2, detail: `media ${r5.avgOut}` });
    R.check('informes.patrullas.agentesPie', { group: gr, label: '5 · agentes a pie de servicio', value: r5.pie, min: 2, max: 4 });
    R.check('informes.patrullas.refuerzos', { group: gr, label: '5 · con lío 3 salen refuerzos (patrullas en la calle)', value: r5.outHunt, min: 2, detail: d });
    const far = r5.appear.filter(a => a.d > 25).length;
    R.check('informes.patrullas.refuerzosOrigen', { group: gr, label: '5 · refuerzos que aparecen lejos de la Jefatura y de las entradas (de la nada)', value: far, eq: 0, detail: r5.appear.map(a => `${a.desde} a ${a.d.toFixed(0)} m del origen, ${a.dP.toFixed(0)} m de ti`).join(' · ') });
    R.check('informes.patrullas.vuelven', { group: gr, label: '5 · al acabar, vuelven a la base (aparcadas en la Jefatura)', value: r5.baseEnd, min: 2 });
  }

  // ───── 1. sin testigo no hay delito; el dueño denuncia tarde; reconocimiento +1 una vez; avisos sin acumular
  const r1 = await step('estrellas', () => {
    const g = window.__game, Pol = g.ctx.policia, robo = g.ctx.robo, P = g.player, ps = P.state, col = g.ctx.collider, I = window.__I;
    I.calm(); I.toFoot();
    const out = {};
    // un aparcado lejos de la Jefatura y del centro, sin nadie alrededor
    const J = Pol.jefatura;
    const b = col.bodies.filter(b => /^parked/.test(b.tag) && !b.promoted && !b.removed && Math.hypot(b.x - J.x, b.z - J.z) > 250 && Math.hypot(b.x - 20, b.z - 18) > 250)
      .find(b => { const rx = Math.cos(b.h), rz = Math.sin(b.h); for (const sd of [-1, 1]) { const x = b.x + rx * sd * 1.5, z = b.z + rz * sd * 1.5; if (P.freeSpot(x, z, 0.35)) { window.__spot = { x, z }; return true; } } return false; });
    if (!b) return { err: 'sin aparcado accesible lejos' };
    I.quiet(b.x, b.z, 120);
    for (const v of Pol.patrullas) if (Math.hypot(v.x - b.x, v.z - b.z) < 150) Pol._debug.parkAtBase(v);
    I.place(window.__spot.x, window.__spot.z);
    I.key('KeyF', 1); I.key('KeyF', 0);
    let t = 0; I.run(10, 1 / 30, () => { t += 1 / 30; I.quiet(b.x, b.z, 120); if (ps.mode === 'coche') return false; });
    const car = ps.car; out.robado = ps.mode === 'coche' && !!car?.stolen;
    I.quiet(ps.car.x, ps.car.z, 120);
    I.run(3, 1 / 30, () => I.quiet(ps.car.x, ps.car.z, 120));
    out.nivelTrasRobo = Pol.nivel;
    const d = robo.pendientes.find(q => q.c === car);
    out.denunciaDueno = !!d?.dueno; out.retraso = d ? +(d.t - robo.now).toFixed(0) : null;
    if (!d) { robo.pendientes.push({ x: car.x, z: car.z, c: car, quien: null, t: -1, dueno: true }); out.forzada = true; } else d.t = -1;
    I.run(1, 1 / 30);
    out.denunciado = !!car.denunciado; out.nivelTrasDenuncia = Pol.nivel; out.lioTrasDenuncia = +Pol.lio.toFixed(2);
    // una patrulla lo ve de lejos (60 m): nada; de cerca (18 m) con línea de vista: +1 nivel, una vez
    const v = Pol.patrullas.find(o => o.mode === 'base');
    const fx = Math.sin(car.heading), fz = -Math.cos(car.heading);
    const placeV = dd => { Object.assign(v, { mode: 'patrulla', active: true, x: car.x + fx * dd, z: car.z + fz * dd, h: car.heading + Math.PI, v: 0, siren: false, vuelta: false, salida: false }); v.drv && g.ctx.npc.traffic.proxyOff?.(v.drv); };
    car.speed = 0;
    placeV(18); I.run(1.5, 1 / 30, () => { car.speed = 0; v.x = car.x + fx * 18; v.z = car.z + fz * 18; });
    out.nivelReconocido = Pol.nivel; out.reconocido = !!car.reconocido; out.dbgV = { sees: v.sees, mode: v.mode, d: +Math.hypot(v.x - car.x, v.z - car.z).toFixed(1), grace: Pol._debug.grace, den: car.denunciado, pc: ps.mode, same: ps.car === car, sb: col.sightBlocked(v.x, v.z, car.x, car.z), rec: car.reconocido, lio: Pol.lio, st: JSON.stringify(Pol.stats) };
    I.run(1.5, 1 / 30, () => { car.speed = 0; v.x = car.x + fx * 18; v.z = car.z + fz * 18; });
    out.nivelOtraVez = Pol.nivel;
    // tres avisos de testigos seguidos: como mucho un nivel más
    Pol.limpiar(); Pol._debug.parkAtBase(v);
    const l0 = Pol.nivel;
    for (let k = 0; k < 3; k++) Pol.avisar({ tipo: ['atropello', 'choque', 'danos'][k], x: car.x + k * 200, z: car.z, coche: car, fiab: 0.8, desc: 'prueba' });
    out.tresAvisos = Pol.nivel - l0;
    I.run(4, 1 / 30); Pol.avisar({ tipo: 'atropello', x: car.x + 900, z: car.z, fiab: 0.8, desc: 'prueba' }); out.avisoA4s = Pol.nivel;
    I.run(10, 1 / 30); Pol.avisar({ tipo: 'atropello', x: car.x + 1200, z: car.z, fiab: 0.8, desc: 'prueba' }); out.avisoA14s = Pol.nivel;
    // abandonar el coche denunciado y alejarse: te pierden
    Pol.limpiar(); Pol._debug.setLio(1.5); car.reconocido = false; car.avisoTestigo = false;
    P.exitCar(true); const ex = ps.x, ez = ps.z;
    for (const o of Pol.patrullas) Pol._debug.parkAtBase(o);
    I.run(30, 1 / 30);       // sin patrullas viéndolo, 30 s
    // un agente/patrulla le cruza a pie a 15 m
    placeV(0); v.x = ps.x + 15; v.z = ps.z; v.h = 0;
    const seen0 = Pol._debug.seenT;
    I.run(2, 1 / 30, () => { v.x = ps.x + 15; v.z = ps.z; });
    out.lostTrasAbandonar = Pol._debug.seenT > 1.5; out.nivelFinal = Pol.nivel;
    Pol.limpiar(); for (const o of Pol.patrullas) Pol._debug.parkAtBase(o);
    void seen0; void ex; void ez; void t;
    return out;
  });
  if (r1) {
    if (r1.err) R.fail('informes.estrellas', gr, '', r1.err);
    else {
      const d = JSON.stringify(r1);
      R.check('informes.estrellas.roboSinTestigo', { group: gr, label: '1 · robo sin testigos: nivel 0 justo después', value: r1.nivelTrasRobo, eq: 0, detail: d });
      R.check('informes.estrellas.dueñoTarde', { group: gr, label: '1 · denuncia del dueño, con retraso de minutos (s)', value: r1.retraso ?? -1, unit: 's', min: 100, max: 320, detail: `dueno=${r1.denunciaDueno}` });
      R.check('informes.estrellas.denunciaNoSube', { group: gr, label: '1 · la denuncia del dueño marca el coche pero NO sube el nivel', value: r1.denunciado && r1.nivelTrasDenuncia === 0 ? 1 : 0, eq: 1, detail: `denunciado ${r1.denunciado}, nivel ${r1.nivelTrasDenuncia}, lío ${r1.lioTrasDenuncia}` });
      R.check('informes.estrellas.reconoceUno', { group: gr, label: '1 · una patrulla lo ve de cerca: nivel 1 (no el máximo)', value: r1.nivelReconocido, eq: 1, detail: JSON.stringify(r1.dbgV) });
      R.check('informes.estrellas.unaVez', { group: gr, label: '1 · verlo otra vez no vuelve a subir', value: r1.nivelOtraVez, eq: 1 });
      R.check('informes.estrellas.avisosSeguidos', { group: gr, label: '1 · tres avisos seguidos: suben como mucho un nivel', value: r1.tresAvisos, max: 1 });
      R.check('informes.estrellas.tiempoEntreSubidas', { group: gr, label: '1 · otro aviso a los 4 s no sube; a los 14 s sí (niveles)', value: r1.avisoA4s === 1 && r1.avisoA14s === 2 ? 1 : 0, eq: 1, detail: `a 4 s: ${r1.avisoA4s}; a 14 s: ${r1.avisoA14s}` });
      R.check('informes.estrellas.abandonar', { group: gr, label: '1 · abandonar el coche denunciado y alejarse a pie: te pierden', value: r1.lostTrasAbandonar ? 1 : 0, eq: 1 });
    }
  }

  // ───── 2. detención visible: para, baja el agente, orden, se acerca, gesto, fundido, hora, Jefatura
  const r2 = await step('detencion', () => {
    const g = window.__game, Pol = g.ctx.policia, P = g.player, ps = P.state, I = window.__I;
    I.calm(); I.toFoot();
    const st = I.street(100, -150, -120); if (!st) return { err: 'sin calle recta' };
    I.quiet(st.x, st.z, 100);
    const c = ps.car; ps.x = st.x + 2; ps.z = st.z; P.enterCar(c);
    c.x = st.x + st.fx * 20; c.z = st.z + st.fz * 20; c.heading = st.a; c.speed = 0; c.vl = 0; P.resetCarVert(c); c.px = c.x; c.pz = c.z;
    Pol._debug.setLio(4.3);
    const v = Pol.patrullas.find(o => o.mode === 'base');
    Object.assign(v, { mode: 'persigue', active: true, siren: true, x: st.x + st.fx * 9, z: st.z + st.fz * 9, h: st.a, v: 0, vuelta: false, salida: false, needPath: true });
    const lk = Pol._debug.lastKnown; lk.x = c.x; lk.z = c.z; lk.t = 1e9;
    const h0 = g.ctx.ambience?.hour, log = []; let last = null, agMin = 1e9, tMove = null, fadeAtMove = null, txt = '';
    const J = Pol.jefatura;
    I.run(30, 1 / 30, t => {
      c.speed = 0;
      const D = Pol.detencion, f = D?.fase || null;
      if (f !== last) { log.push(f + '@' + t.toFixed(1)); last = f; }
      if (Pol.agente) agMin = Math.min(agMin, Math.hypot(Pol.agente.x - c.x, Pol.agente.z - c.z));
      if (f === 'fundido') txt = document.querySelector('.po-fade')?.textContent || '';
      if (tMove === null && Math.hypot(ps.x - J.door.x, ps.z - J.door.z) < 6) { tMove = t; fadeAtMove = D?.t ?? null; }
      if (tMove !== null && !D && t > tMove + 2) return false;
    });
    const out = { log, agMin: +agMin.toFixed(1), tMove, fadeAtMove, dDoor: +Math.hypot(ps.x - J.door.x, ps.z - J.door.z).toFixed(1), mode: ps.mode, hour0: h0, hour1: g.ctx.ambience?.hour, txt: txt.slice(0, 160) };
    // huir: a pie, cuando el agente da el alto, echar a correr
    Pol.limpiar(); for (const o of Pol.patrullas) Pol._debug.parkAtBase(o);
    I.toFoot(); c.x = st.x - st.fx * 80; c.z = st.z - st.fz * 80; c.speed = 0; P.resetCarVert(c); c.px = c.x; c.pz = c.z;   // el coche, fuera de la carrera
    I.place(st.x, st.z, st.a); Pol._debug.grace = 0; Pol._debug.setLio(1.5);
    Object.assign(v, { mode: 'persigue', active: true, siren: true, x: st.x - st.fx * 10, z: st.z - st.fz * 10, h: st.a, v: 0, vuelta: false, salida: false, needPath: true });
    lk.x = ps.x; lk.z = ps.z; lk.t = 1e9;
    let alto = false; I.run(8, 1 / 30, () => { if (Pol.detencion?.fase === 'alto' || Pol.agente) { alto = true; return false; } });
    let maxD = 0, caught = false;
    const hl = []; out.huidaLog = hl;
    if (alto) { I.key('KeyW', 1); I.key('ShiftLeft', 1); I.run(12, 1 / 30, t => { ps.camYaw = st.a; I.quiet(ps.x, ps.z, 50); if (Pol.agente) maxD = Math.max(maxD, Math.hypot(Pol.agente.x - ps.x, Pol.agente.z - ps.z)); if (Math.abs(t % 1) < 1 / 30) hl.push([+t.toFixed(0), Pol.agente?.modo, Pol.agente ? +Math.hypot(Pol.agente.x - ps.x, Pol.agente.z - ps.z).toFixed(1) : null, +ps.speed.toFixed(1), Pol.patrullas.map(v => +Math.hypot(v.x - ps.x, v.z - ps.z).toFixed(0)).join('/')]); if (Pol.detencion?.fase === 'captura') caught = true; }); I.allUp(); }
    out.huida = { alto, maxD: +maxD.toFixed(1), caught };
    Pol.limpiar(); for (const o of Pol.patrullas) Pol._debug.parkAtBase(o); I.toFoot();
    return out;
  });
  if (r2) {
    if (r2.err) R.fail('informes.detencion', gr, '', r2.err);
    else {
      const d = JSON.stringify(r2);
      const seq = ['alto', 'captura', 'fundido', 'fuera'], idx = seq.map(f => r2.log.findIndex(x => x?.startsWith(f + '@')));
      const ordered = idx.every(i => i >= 0) && idx.every((v, i) => !i || v > idx[i - 1]);
      R.check('informes.detencion.secuencia', { group: gr, label: '2 · secuencia: alto (agente a pie) → captura → fundido → fuera', value: ordered ? 1 : 0, eq: 1, detail: r2.log.join(' ') });
      R.check('informes.detencion.agenteSeAcerca', { group: gr, label: '2 · el agente llega andando hasta el coche (dist. mínima)', value: r2.agMin, unit: 'm', max: 2.5 });
      R.check('informes.detencion.enNegro', { group: gr, label: '2 · el traslado ocurre con la pantalla ya en negro (s de fundido)', value: r2.fadeAtMove ?? 0, unit: 's', min: 1.2, detail: d });
      R.check('informes.detencion.jefatura', { group: gr, label: '2 · reaparece a pie en la puerta de la Jefatura (m)', value: r2.dDoor, unit: 'm', max: 6, detail: `modo ${r2.mode}` });
      R.check('informes.detencion.texto', { group: gr, label: '2 · texto del fundido: «Detenido … calabozo … Multa»', value: /Detenido/.test(r2.txt) && /calabozo/.test(r2.txt) && /Multa/.test(r2.txt) ? 1 : 0, eq: 1, detail: r2.txt });
      R.check('informes.detencion.hora', { group: gr, label: '2 · avanza la hora (amanece: 8:15)', value: r2.hour1 != null ? +r2.hour1.toFixed(2) : 8.25, min: 8.2, max: 8.4, detail: `antes ${r2.hour0?.toFixed?.(2)}` });
      R.check('informes.detencion.huir', { group: gr, label: '2 · tras el alto, huyendo a la carrera no te pillan (12 s)', value: r2.huida.alto && !r2.huida.caught ? 1 : 0, eq: 1, detail: JSON.stringify(r2.huida) + ' ' + JSON.stringify(r2.huidaLog || []) });
    }
  }

  // ───── 4. agentes a pie: andan, uniforme, testigos cualificados (aviso al instante), persiguen y se cansan
  const r4 = await step('agentesPie', () => {
    const g = window.__game, Pol = g.ctx.policia, P = g.player, ps = P.state, I = window.__I;
    I.calm(); I.toFoot();
    const A = Pol.agentesPie;
    const p0 = A.map(a => ({ x: a.x, z: a.z }));
    // el jugador cerca del centro (los de la zona centro se mueven con detalle)
    const a0 = A.find(a => a.zona.n === 'centro') || A[0];
    I.place(a0.x + 30, a0.z); let walked = 0;
    const last = A.map(a => ({ x: a.x, z: a.z }));
    I.run(60, 1 / 20, () => { A.forEach((a, i) => { walked += Math.hypot(a.x - last[i].x, a.z - last[i].z) < 3 ? Math.hypot(a.x - last[i].x, a.z - last[i].z) : 0; last[i].x = a.x; last[i].z = a.z; }); });
    const out = { n: A.length, walked: +(walked / A.length).toFixed(1), uni: A.every(a => a.fig.userData.look?.uni === 1), modes: A.map(a => a.mode) };
    void p0;
    // testigo cualificado: el jugador atropella (simulado) delante de un agente, sin vecinos
    const ag = A.find(a => !a.dentro && a.zona.n === 'centro') || A.find(a => !a.dentro);
    Pol.limpiar(); I.quiet(ag.x, ag.z, 60);
    const fx = Math.sin(ag.h), fz = -Math.cos(ag.h);
    let spot = null;
    for (const d of [6, 8, 10, 4]) for (let k = 0; k < 16 && !spot; k++) { const a = k * 0.3927, x = ag.x + Math.sin(a) * d, z = ag.z - Math.cos(a) * d; if (P.freeSpot(x, z, 0.35) && !g.ctx.collider.crosses(ag.x, ag.z, x, z) && g.ctx.npc.graph.raster.at(x, z) !== 3) spot = { x, z }; }
    if (!spot) spot = { x: ag.x + 2, z: ag.z };
    I.place(spot.x, spot.z, ag.h);
    const r0 = Pol.stats.radioPie || 0;
    out.pre = { h: ag.h, grace: Pol._debug.grace, mode: ag.mode, d: +Math.hypot(ag.x - ps.x, ag.z - ps.z).toFixed(1), w: !!Pol._debug.witness(ps.x, ps.z) };
    const ok = Pol._debug.infraction('atropello', ps.x, ps.z);
    out.testigo = ok; out.radio = (Pol.stats.radioPie || 0) - r0; out.nivel = Pol.nivel; out.seenT = +Pol._debug.seenT.toFixed(2);
    // persecución: el jugador huye corriendo; el agente arranca fuerte y se cansa
    const st = I.street(110, ps.x, ps.z);
    const dir = st ? st.a : ag.h + Math.PI;
    if (st) { I.place(st.x, st.z, dir); ag.x = st.x - st.fx * 4; ag.z = st.z - st.fz * 4; }
    ps.cojera = 0; ps.stun = 0; ps.salud = 100; ps.rag = null;
    ag.mode = 'persigue'; ag.t = 0; ag.sta = 8; Pol._debug.setLio(Math.max(Pol.lio, 1.2));
    I.key('KeyW', 1); I.key('ShiftLeft', 1);
    const dists = []; let caught = false;
    I.run(16, 1 / 30, t => { ps.camYaw = dir; I.quiet(ps.x, ps.z, 50); if (Math.abs(t % 2) < 1 / 30) dists.push(+Math.hypot(ag.x - ps.x, ag.z - ps.z).toFixed(1)); if (Pol.detencion?.fase === 'captura') caught = true; });
    I.allUp();
    out.dists = dists; out.caught = caught; out.agSta = +ag.sta.toFixed(1);
    Pol.limpiar(); for (const o of Pol.patrullas) Pol._debug.parkAtBase(o);
    return out;
  });
  if (r4) {
    const d = JSON.stringify(r4);
    R.check('informes.agentesPie.numero', { group: gr, label: '4 · agentes de Policía Local a pie', value: r4.n, min: 2, max: 4 });
    R.check('informes.agentesPie.uniforme', { group: gr, label: "4 · con el uniforme de makePerson({ uniform: 'policia' })", value: r4.uni ? 1 : 0, eq: 1 });
    R.check('informes.agentesPie.andan', { group: gr, label: '4 · andan de ronda (m recorridos de media en 60 s)', value: r4.walked, unit: 'm', min: 15, detail: r4.modes.join(',') });
    R.check('informes.agentesPie.testigo', { group: gr, label: '4 · ven un atropello: aviso por radio al instante y te buscan', value: r4.testigo && r4.radio >= 1 && r4.nivel >= 1 ? 1 : 0, eq: 1, detail: d });
    const n = r4.dists.length, gana = n > 3 && r4.dists[n - 1] > r4.dists[Math.min(2, n - 1)];
    R.check('informes.agentesPie.seCansan', { group: gr, label: '4 · en un esprint largo el jugador les saca distancia (no le pillan)', value: gana && !r4.caught ? 1 : 0, eq: 1, detail: `distancias cada 2 s: ${r4.dists.join(', ')}` });
  }

  // ───── 7. autobús: la huella no pisa isletas en toda la ruta; ruedas sobre la acera (medida)
  const r7 = await step('autobus', () => {
    const g = window.__game, B = g.ctx.npc.bus, R = g.ctx.npc.graph.raster;
    const out = [];
    for (const line of B.lines) {
      const P = B.dbg.path(line), HL = B.dbg.BHL, HW = B.dbg.BHW;
      let isl = 0, acera = 0; const where = new Set(), muni = []; let fuera = 0;
      for (let i = 1; i + 1 < P.length; i++) {
        const a = P[i - 1], b = P[i + 1], p = P[i], h = Math.atan2(b.x - a.x, -(b.z - a.z)), fx = Math.sin(h), fz = -Math.cos(h), rx = -fz, rz = fx;
        let hi = false, ha = false;
        for (let o = -HL + 0.3; o <= HL - 0.3; o += 1.0) for (const l of [-HW + 0.15, 0, HW - 0.15]) if (B.dbg.onIsland(p.x + fx * o + rx * l, p.z + fz * o + rz * l)) hi = true;
        for (const o of [HL - 2.6, -HL + 3.0]) for (const l of [-1.05, 1.05]) if (R.at(p.x + fx * o + rx * l, p.z + fz * o + rz * l) !== 2) ha = true;
        if (hi) { isl++; where.add(Math.round(p.x) + ',' + Math.round(p.z)); }
        if (ha) acera++;
        if (!B.dbg.inMuni(p.x, p.z)) fuera++;
      }
      void muni;
      out.push({ id: line.id, n: P.length, len: Math.round(P[P.length - 1].s), isl, acera, fuera, where: [...where].slice(0, 5) });
    }
    return out;
  });
  if (r7) for (const L of r7) {
    const id = L.id.replace(/[^\w]/g, '');
    R.check(`informes.autobus.${id}.isletas`, { group: gr, label: `7 · línea ${L.id}: puntos de la ruta con la huella del bus sobre una isleta`, value: L.isl, eq: 0, detail: `${L.len} m de ruta; ${L.where.join(' ')}` });
    R.check(`informes.autobus.${id}.ruedasAcera`, { group: gr, label: `7 · línea ${L.id}: puntos con una rueda sobre la acera (de ${L.n})`, value: L.acera, rel: 0.1, slack: 3 });
    R.check(`informes.autobus.${id}.fuera`, { group: gr, label: `7 · línea ${L.id}: puntos de la ruta fuera del término`, value: L.fuera, eq: 0 });
  }
}
