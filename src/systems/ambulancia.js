// Ambulancia: acude a los heridos (src/systems/atropello.js), los atiende y se los lleva.
//
// pedir({ x, z, victima, recogido() }) → aviso al 112. Tras un rato (la llamada, la salida) aparece fuera de la
// vista a 70–160 m, recorre las calles reales (grafo de carriles de npc.js, rutas de policia.js) con rotativos y
// sirena, se para en la calzada junto al herido, bajan dos técnicos (uno con el maletín, otro con la camilla), lo
// atienden de rodillas, lo suben a la camilla, la cargan por detrás y se van. Mientras está parada, su cuerpo en
// el colisionador hace que el tráfico y los peatones la rodeen.
// API (ctx.ambulancia): pedir(aviso), vehiculos (para atropello.js), servicios (lista), stats.
// Fase 2: npc.js le cede el paso como a las patrullas con sirena.
import * as THREE from 'three';
import { makeAmbulance, makeStretcher, makePerson, animatePerson } from '../models.js';
import * as People from '../people.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export function init(ctx) {
  const { scene, camera, terrain, collider } = ctx;
  if (ctx.query?.get('ambulancia') === '0') return null;
  const stats = { ms: 0, servicios: 0, sinRuta: 0 };
  const servicios = [];
  const vehiculos = [];          // { x, z, h, v, halfL, halfW, active } (lo leen atropello.js y, en Fase 2, npc.js)
  let now = 0;

  // ------------------------------------------------------------ sonido: sirena de dos tonos
  let ac = null, sir = null;
  const ensure = () => {
    if (ac) return; try { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; ac = new AC(); } catch { ac = null; }
  };
  addEventListener('pointerdown', ensure, true); addEventListener('keydown', ensure, true);
  function sirenSound(on, x, z, t) {
    if (!ac) return;
    if (!sir) {
      const o = ac.createOscillator(); o.type = 'square'; const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1600;
      const gn = ac.createGain(); gn.gain.value = 0; o.connect(f).connect(gn).connect(ac.destination); o.start(); sir = { o, gn };
    }
    const muted = ctx.ambience?.audio?.muted;
    const d = Math.hypot(x - camera.position.x, z - camera.position.z);
    const vol = on && !muted ? 0.05 * 22 / (22 + d) : 0;
    sir.gn.gain.setTargetAtTime(vol, ac.currentTime, 0.1);
    sir.o.frequency.setTargetAtTime((t % 1.1) < 0.55 ? 620 : 465, ac.currentTime, 0.01);
  }

  // ------------------------------------------------------------ utilidades de calles
  const onCam = (() => {
    const fr = new THREE.Frustum(), m = new THREE.Matrix4(), s = new THREE.Sphere();
    return (x, z, r = 3) => { m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); fr.setFromProjectionMatrix(m); s.center.set(x, terrain.height(x, z) + 1.5, z); s.radius = r; return fr.intersectsSphere(s); };
  })();
  function polyFrom(startLane, i0, lanes, goal) {
    const pts = [];
    const push = p => { const l = pts[pts.length - 1]; if (!l || Math.hypot(p.x - l.x, p.z - l.z) > 0.3) pts.push({ x: p.x, z: p.z }); };
    for (let i = i0; i < startLane.pts.length; i++) push(startLane.pts[i]);
    for (const l of lanes) { const last = l === lanes[lanes.length - 1]; const n = last && goal ? Math.min(goal.i + 1, l.pts.length) : l.pts.length; for (let i = 0; i < n; i++) push(l.pts[i]); }
    let s = 0; pts.forEach((p, k) => { if (k) s += Math.hypot(p.x - pts[k - 1].x, p.z - pts[k - 1].z); p.s = s; });
    return pts;
  }
  // red de calles propia (no depende de policia.js): rejilla de puntos de carril y Dijkstra por carriles
  let net = null;
  function buildNet() {
    const RG = ctx.npc?.graph?.road; if (!RG?.lanes?.length) return null;
    const grid = new Map(), C = 16, idx = new Map(RG.lanes.map((l, i) => [l, i]));
    RG.lanes.forEach((l, li) => l.pts.forEach((p, i) => { if (i === l.pts.length - 1) return; const k = Math.floor(p.x / C) * 100003 + Math.floor(p.z / C); let L = grid.get(k); if (!L) grid.set(k, L = []); L.push(li, i); }));
    return { RG, grid, C, idx, lanes: RG.lanes, dist: new Float64Array(RG.lanes.length), prev: new Int32Array(RG.lanes.length), seen: new Int32Array(RG.lanes.length), gen: 0 };
  }
  function nearestLane(x, z, maxR = 40) {
    const N = net; let best = null, bd = maxR;
    const r = Math.ceil(maxR / N.C), ci = Math.floor(x / N.C), cj = Math.floor(z / N.C);
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const L = N.grid.get(i * 100003 + j); if (!L) continue;
      for (let q = 0; q < L.length; q += 2) { const l = N.lanes[L[q]], p = l.pts[L[q + 1]], d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = { l, i: L[q + 1] }; } }
    }
    return best;
  }
  function route(from, goal) {
    const N = net, s = N.idx.get(from), g = N.idx.get(goal); N.gen++;
    const heap = [];
    const push = (c, i) => { heap.push([c, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const a = 2 * k + 1, b = a + 1; let m = k; if (a < heap.length && heap[a][0] < heap[m][0]) m = a; if (b < heap.length && heap[b][0] < heap[m][0]) m = b; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
    const relax = (o, c, p) => { if (N.seen[o] === N.gen && N.dist[o] <= c) return; N.seen[o] = N.gen; N.dist[o] = c; N.prev[o] = p; push(c, o); };
    for (const o of from.next || []) { const i = N.idx.get(o); if (i != null) relax(i, o.len || 20, -1); }
    let pops = 0, found = false;
    while (heap.length && pops++ < 6000) {
      const [c, u] = pop(); if (c > N.dist[u]) continue;
      if (u === g) { found = true; break; }
      for (const o of N.lanes[u].next || []) { const i = N.idx.get(o); if (i != null) relax(i, c + (o.len || 20) + 3, u); }
    }
    if (!found) return null;
    const out = []; for (let u = g; u !== -1; u = N.prev[u]) out.push(N.lanes[u]);
    void s; return out.reverse();
  }
  function planRoute(x, z) {
    if (!net) net = buildNet();
    const RG = net?.RG; if (!RG?.buckets) return null;
    const dbg = { nearestLane: (x, z, R) => nearestLane(x, z, R), route };
    const goal = dbg.nearestLane(x, z, 40, 0, 0, false, false); if (!goal) return null;
    let tries = 0;
    for (const [mn, mx] of [[70, 160], [70, 160], [70, 160], [70, 160], [45, 110], [45, 110], [30, 90], [30, 90]]) {
      const it = RG.buckets.sample(x, z, mn, mx, Math.random, q => q.lane.pts[q.i], (q) => {
        const p = q.lane.pts[q.i], q2 = q.lane.pts[q.i + 1]; if (!q2) return false;
        if (onCam(p.x, p.z, 4)) return false;
        const h = Math.atan2(q2.x - p.x, -(q2.z - p.z));
        if (ctx.npc.graph.solids?.box?.(p.x, p.z, h, 2.7, 1.05)) return false;
        if (ctx.npc.traffic?.pen && ctx.npc.traffic.pen(p.x, p.z, h, 3.2, 1.2, null) > 0) return false;
        return true;
      }, 50);
      if (!it) continue;
      const lanes = it.lane === goal.l ? [] : dbg.route(it.lane, goal.l, false);
      if (lanes) { let L = 0; for (const l of lanes) L += l.len || 20; const dd = Math.hypot(it.lane.pts[it.i].x - x, it.lane.pts[it.i].z - z); if (L > dd * 2.2 + 60 && (tries = (tries || 0) + 1) < 8) continue; }
      if (!lanes && it.lane !== goal.l) continue;
      if (it.lane === goal.l && goal.i <= it.i) continue;
      const pts = it.lane === goal.l ? polyFrom(it.lane, it.i, [], null).filter((p, k) => k <= goal.i - it.i) : polyFrom(it.lane, it.i, lanes, goal);
      if (pts.length < 2) continue;
      let s = 0; pts.forEach((p, k) => { if (k) s += Math.hypot(p.x - pts[k - 1].x, p.z - pts[k - 1].z); p.s = s; });
      return pts;
    }
    return null;
  }
  function wanderRoute(x, z, h) {
    if (!net) net = buildNet(); if (!net) return null;
    const n = nearestLane(x, z, 30); if (!n) return null;
    // seguir recto por los siguientes carriles un par de cientos de metros
    const lanes = []; let l = n.l, len = 0;
    for (let k = 0; k < 8 && len < 260; k++) { const nx = (l.next || []).filter(o => !o.rev); if (!nx.length) break; nx.sort((a, b) => (b.d0.x * l.d1.x + b.d0.z * l.d1.z) - (a.d0.x * l.d1.x + a.d0.z * l.d1.z)); l = nx[0]; lanes.push(l); len += l.len || 30; }
    return polyFrom(n.l, Math.min(n.i + 1, n.l.pts.length - 1), lanes, null);
  }

  // ------------------------------------------------------------ un servicio
  function pedir(aviso) {
    if (servicios.some(s => s.aviso.victima === aviso.victima)) return null;
    const s = { aviso, estado: 'espera', t: 0, espera: 14 + Math.random() * 10, veh: null };
    servicios.push(s); stats.servicios++;
    return s;
  }
  function spawn(s) {
    const pts = planRoute(s.aviso.x, s.aviso.z);
    if (!pts) { stats.sinRuta++; s.retry = (s.retry || 0) + 1; s.espera = s.t + 5; if (s.retry > 6) finish(s); return false; }
    const mesh = makeAmbulance(); scene.add(mesh);
    const u = mesh.userData;
    const p0 = pts[0], p1 = pts[1];
    const v = { x: p0.x, z: p0.z, h: Math.atan2(p1.x - p0.x, -(p1.z - p0.z)), v: 9, halfL: u.halfL, halfW: u.halfW, active: true, mesh, pts, k: 0, s: 0, siren: true, blk: 0, y: terrain.height(p0.x, p0.z), pitch: 0, spin: 0, ambulancia: true };
    v.body = collider.addBody?.('ambulancia' + stats.servicios, v.x, v.z, v.h, v.halfL, v.halfW, 2.6); if (v.body) v.body.solid = true;
    if (v.body) { v.body.m = undefined; v.body.amb = v; }
    vehiculos.push(v); s.veh = v; s.estado = 'viene'; s.t = 0;
    return true;
  }
  function finish(s) {
    const i = servicios.indexOf(s); if (i >= 0) servicios.splice(i, 1);
    const v = s.veh;
    if (v) { scene.remove(v.mesh); collider.removeBody?.(v.body); const j = vehiculos.indexOf(v); if (j >= 0) vehiculos.splice(j, 1); v.active = false; }
    for (const m of s.medicos || []) scene.remove(m.fig);
    if (s.camilla) scene.remove(s.camilla);
  }

  // conducción: seguir la polilínea con frenada por curvas y por lo que haya delante
  const _o = { x: 0, z: 0 };
  function obstacleAhead(v, look) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h);
    let best = Infinity;
    const test = (x, z, r) => {
      const dx = x - v.x, dz = z - v.z, lo = dx * fx + dz * fz, la = -dx * fz + dz * fx;
      if (lo < v.halfL - 0.5 || lo > look + v.halfL) return;
      if (Math.abs(la) > v.halfW + r + 0.4) return;
      best = Math.min(best, lo - v.halfL - r);
    };
    for (const o of ctx.npc?.vehicles || []) if (o.active) test(o.x, o.z, Math.max(o.halfW, 0.9));
    for (const o of ctx.policia?.patrullas || []) if (o.active) test(o.x, o.z, 1);
    for (const c of ctx.player.cars || []) test(c.x, c.z, 1);
    const ps = ctx.player.state; if (ps.mode === 'pie') test(ps.x, ps.z, 0.4);
    for (const p of ctx.npc?.pedestrians || []) if (p.active && p.state !== 'sit') test(p.x, p.z, 0.35);
    void _o;
    return best;
  }
  function drive(v, dt, vmax) {
    const P = v.pts;
    // avanzar el índice
    while (v.k < P.length - 2 && Math.hypot(P[v.k + 1].x - v.x, P[v.k + 1].z - v.z) < Math.hypot(P[v.k].x - v.x, P[v.k].z - v.z) + 0.5 && Math.hypot(P[v.k + 1].x - v.x, P[v.k + 1].z - v.z) < 6) v.k++;
    // punto objetivo a Ld por delante
    const Ld = 4 + v.v * 0.5;
    let tx = P[P.length - 1].x, tz = P[P.length - 1].z, acc = 0;
    for (let k = v.k; k < P.length - 1; k++) {
      const a = k === v.k ? { x: v.x, z: v.z } : P[k], b = P[k + 1], l = Math.hypot(b.x - a.x, b.z - a.z);
      if (acc + l >= Ld) { const t = (Ld - acc) / (l || 1); tx = a.x + (b.x - a.x) * t; tz = a.z + (b.z - a.z) * t; break; }
      acc += l;
    }
    const want = Math.atan2(tx - v.x, -(tz - v.z)), err = wrap(want - v.h);
    // curvatura por delante (cada 4 m) → velocidad que permite frenar a tiempo para cada curva
    const s0 = P[v.k].s + Math.hypot(v.x - P[v.k].x, v.z - P[v.k].z);
    let vt = vmax, prevH = null, kk = v.k;
    for (let d = 0; d <= 32; d += 4) {
      while (kk < P.length - 2 && P[kk + 1].s < s0 + d) kk++;
      const a = P[kk], b = P[Math.min(kk + 1, P.length - 1)], hh = Math.atan2(b.x - a.x, -(b.z - a.z));
      if (prevH != null) { const kap = Math.abs(wrap(hh - prevH)) / 4; if (kap > 0.005) vt = Math.min(vt, Math.sqrt(3.5 / kap + 2 * 4 * Math.max(0, d - 4))); }
      prevH = hh;
    }
    const rem = P[P.length - 1].s - (P[v.k].s + Math.hypot(v.x - P[v.k].x, v.z - P[v.k].z));
    vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * 3.2 * (rem - 1))));
    const gap = obstacleAhead(v, 6 + v.v * v.v / 6);
    if (gap < Infinity) vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * 5 * (gap - 2))));
    v.blk = gap < 3 && v.v < 0.3 ? v.blk + dt : 0;
    const a = clamp((vt - v.v) * 2, -6, 2.2);
    v.v = clamp(v.v + a * dt, 0, vmax);
    const kmax = 1 / 5.5;
    const curv = clamp(2 * Math.sin(err) / Math.max(Ld, 2), -kmax, kmax);
    v.h = wrap(v.h + curv * v.v * dt);
    const nx = v.x + Math.sin(v.h) * v.v * dt, nz = v.z - Math.cos(v.h) * v.v * dt;
    if (!collider.crosses(v.x, v.z, nx, nz, v.body)) { v.x = nx; v.z = nz; } else v.v = 0;
    v.spin -= v.v * dt / 0.36;
    return rem;
  }
  function pose(v, dt) {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h);
    const hF = terrain.height(v.x + fx * 1.7, v.z + fz * 1.7), hB = terrain.height(v.x - fx * 1.7, v.z - fz * 1.7);
    const y = (hF + hB) / 2; v.y += (y - v.y) * Math.min(1, dt * 10); if (Math.abs(y - v.y) > 0.5) v.y = y;
    v.pitch += (Math.atan2(hF - hB, 3.4) - v.pitch) * Math.min(1, dt * 8);
    v.mesh.position.set(v.x, v.y, v.z); v.mesh.rotation.set(v.pitch, -v.h, 0, 'YXZ');
    for (const w of v.mesh.userData.wheels) w.spin.rotation.x = v.spin;
    // rotativos
    const on = v.siren || v.luces, ph = (now * 2.6 + v.x * 0.01) % 1;
    v.mesh.userData.lens.forEach((m, i) => m.color.setHex(on && ((ph < 0.5) === (i % 2 === 0)) ? 0x5aa0ff : 0x0b1f55));
    if (v.body) collider.moveBody(v.body, v.x, v.z, v.h);
  }

  // técnicos: andar hasta un punto (con el colisionador), arrodillarse
  function makeMedic(k) {
    const fig = makePerson({ shirt: 0xe8d23a, pants: 0x2f5d3a, hair: k ? 0x3d2b1d : 0x16100c, skin: k ? 0xdca47e : 0xc98b62, female: k === 1 });
    scene.add(fig); return { fig, x: 0, z: 0, h: 0, state: 'quieto', t: 0 };
  }
  function walkTo(m, tx, tz, dt, sp = 1.6) {
    const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz);
    if (d < 0.25) { animatePerson(m.fig, dt, 0); place(m); return true; }
    const s = Math.min(sp, d * 2), nx = m.x + dx / d * s * dt, nz = m.z + dz / d * s * dt;
    const q = { x: nx, z: nz }; collider.resolve(q, 0.3, { skip: null });
    if (!collider.crosses(m.x, m.z, q.x, q.z)) { m.x = q.x; m.z = q.z; } else { m.x = nx; m.z = nz; }
    m.h += wrap(Math.atan2(dx, -dz) - m.h) * Math.min(1, dt * 8);
    animatePerson(m.fig, dt, s); place(m);
    return false;
  }
  function place(m) { m.fig.position.set(m.x, terrain.height(m.x, m.z), m.z); m.fig.rotation.y = -m.h; }
  const KP = new Float32Array(People.POSE_N), I3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  function kneel(m, dt) {
    const u = m.fig.userData; People.poseKneel(u.anim, KP, dt, u.look, 1);
    m.fig.position.set(m.x, terrain.height(m.x, m.z), m.z); m.fig.rotation.y = -m.h;
    People.writeFigurePose(m.fig, KP, I3, 0, 0, 0);
  }

  function tick(s, dt) {
    s.t += dt;
    const A = s.aviso, v = s.veh;
    switch (s.estado) {
      case 'espera': if (s.t > s.espera) spawn(s); break;
      case 'viene': {
        const rem = drive(v, dt, 14);
        sirenSound(true, v.x, v.z, now);
        if (rem < 1.5 || (Math.hypot(v.x - A.x, v.z - A.z) < 11 && v.v < 2 && rem < 25)) { v.v = 0; v.siren = false; v.luces = true; s.estado = 'llega'; s.t = 0; sirenSound(false, v.x, v.z, now); }
        // atascada mucho rato: aparcar donde esté (ya andarán los técnicos)
        if (v.blk > 12) { v.v = 0; v.siren = false; v.luces = true; s.estado = 'llega'; s.t = 0; sirenSound(false, v.x, v.z, now); }
        pose(v, dt);
        break;
      }
      case 'llega': {
        pose(v, dt);
        if (s.t < 1.2) break;
        // bajan: uno con el maletín, otro con la camilla; puertas de atrás abiertas
        const fx = Math.sin(v.h), fz = -Math.cos(v.h), rx = -fz, rz = fx;
        s.medicos = [makeMedic(0), makeMedic(1)];
        s.medicos[0].x = v.x - rx * 1.5 + fx * 1.0; s.medicos[0].z = v.z - rz * 1.5 + fz * 1.0;
        s.medicos[1].x = v.x - fx * (v.halfL + 0.8); s.medicos[1].z = v.z - fz * (v.halfL + 0.8);
        for (const m of s.medicos) { m.h = v.h; place(m); }
        v.mesh.userData.doors.forEach((d, i) => { d.rotation.y = (i ? -1 : 1) * 1.9; });
        s.camilla = makeStretcher(A.victima?.look?.cols?.[0] ?? 0xd4986f); s.camilla.userData.body.visible = s.camilla.userData.head.visible = false; scene.add(s.camilla);
        s.estado = 'acude'; s.t = 0;
        ctx.bocadillos?.decir(() => ({ x: s.medicos[0].x, y: terrain.height(s.medicos[0].x, s.medicos[0].z) + 1.95, z: s.medicos[0].z }), 'Tranquilo, estamos aquí. No se mueva.', 3, { cls: 'is-radio' });
        break;
      }
      case 'acude': {
        pose(v, dt);
        const vx = A.victima?.rd ? A.victima.rd.x[0] : A.x, vz = A.victima?.rd ? A.victima.rd.x[2] : A.z;
        const [m0, m1] = s.medicos;
        const a0 = walkTo(m0, vx + 0.75, vz + 0.2, dt), a1 = walkTo(m1, vx - 0.9, vz - 0.9, dt, 1.2);
        carryStretcher(s, m1, false);
        if ((a0 && a1) || s.t > 30) { s.estado = 'atiende'; s.t = 0; m0.h = Math.atan2(vx - m0.x, -(vz - m0.z)); m1.h = Math.atan2(vx - m1.x, -(vz - m1.z)); }
        break;
      }
      case 'atiende': {
        pose(v, dt);
        const [m0, m1] = s.medicos;
        kneel(m0, dt); if (s.t > 3) kneel(m1, dt); else animatePerson(m1.fig, dt, 0);
        if (s.t > 11) {
          // a la camilla: el herido pasa a ir tapado en ella
          s.estado = 'camilla'; s.t = 0;
          s.camilla.userData.body.visible = s.camilla.userData.head.visible = true;
          A.recogido?.();
          stats.atendidos = (stats.atendidos || 0) + 1;
        }
        break;
      }
      case 'camilla': {
        pose(v, dt);
        const fx = Math.sin(v.h), fz = -Math.cos(v.h);
        const bx = v.x - fx * (v.halfL + 1.6), bz = v.z - fz * (v.halfL + 1.6);
        const [m0, m1] = s.medicos;
        const a1 = walkTo(m1, bx, bz, dt, 1.1);
        // el otro va al lado de la camilla
        const sx = s.camilla.position.x, sz = s.camilla.position.z;
        walkTo(m0, sx + Math.cos(m1.h) * 0.6, sz + Math.sin(m1.h) * 0.6, dt, 1.3);
        carryStretcher(s, m1, true);
        if (a1 || s.t > 40) { s.estado = 'carga'; s.t = 0; }
        break;
      }
      case 'carga': {
        pose(v, dt);
        const fx = Math.sin(v.h), fz = -Math.cos(v.h);
        // la camilla entra por detrás
        const k = clamp(s.t / 2.5, 0, 1);
        const sx = v.x - fx * (v.halfL + 1.3 - k * 3.2), sz = v.z - fz * (v.halfL + 1.3 - k * 3.2);
        s.camilla.position.set(sx, terrain.height(sx, sz) + k * 0.25, sz); s.camilla.rotation.y = -v.h;
        for (const m of s.medicos) animatePerson(m.fig, dt, 0);
        if (k >= 1) {
          scene.remove(s.camilla); s.camilla = null;
          for (const m of s.medicos) scene.remove(m.fig);
          s.medicos = [];
          v.mesh.userData.doors.forEach(d => { d.rotation.y = 0; });
          v.pts = wanderRoute(v.x, v.z, v.h) || v.pts; v.k = 0; v.luces = false; v.siren = true;
          s.estado = 'se_va'; s.t = 0;
        }
        break;
      }
      case 'se_va': {
        drive(v, dt, 13); pose(v, dt);
        sirenSound(true, v.x, v.z, now);
        const d = Math.hypot(v.x - camera.position.x, v.z - camera.position.z);
        if ((d > 90 && !onCam(v.x, v.z, 4)) || d > 220 || s.t > 70) { sirenSound(false, v.x, v.z, now); finish(s); }
        break;
      }
    }
  }
  function carryStretcher(s, m, loaded) {
    if (!s.camilla) return;
    const fx = Math.sin(m.h), fz = -Math.cos(m.h);
    const x = m.x + fx * 1.25, z = m.z + fz * 1.25;
    s.camilla.position.set(x, terrain.height(x, z), z); s.camilla.rotation.y = -m.h;
    void loaded;
  }

  function update(dt) {
    const t0 = performance.now();
    dt = Math.min(dt, 0.05); now += dt;
    for (const s of servicios.slice()) tick(s, dt);
    stats.ms = performance.now() - t0;
  }
  return { update, pedir, vehiculos, servicios, stats, _plan: planRoute };
}
