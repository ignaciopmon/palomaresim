// Código que se inyecta en la página del juego (addScriptTag). Define window.__T con utilidades de medida.
// Todas las funciones comprueban que la API interna existe; si falta, devuelven { na: 'ruta.que.falta' }.
// Basado en los medidores de tráfico/bus de los agentes de tráfico (bm.js, btest2.cjs).
(() => {
  const g = window.__game, ctx = g.ctx;
  const T = window.__T = {};
  const fin = v => typeof v === 'number' && Number.isFinite(v);
  T.need = (...paths) => {
    for (const p of paths) {
      let o = window; for (const k of p.split('.')) { o = o == null ? undefined : o[k]; }
      if (o === undefined || o === null) return p;
    }
    return null;
  };

  // índice propio de edificios (polígonos reales de las partes con f>0), independiente del juego
  const C = 16, bidx = new Map(), polys = [];
  for (const b of g.town.buildings || []) for (const p of b.parts || []) if (p.f > 0 && p.p && p.p.length > 2) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of p.p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    const id = polys.length; polys.push({ p: p.p, x0, x1, z0, z1, bid: b.id });
    for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++) { const k = i * 100003 + j; let L = bidx.get(k); if (!L) bidx.set(k, L = []); L.push(id); }
  }
  const pip = (x, z, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  T.pip = pip;
  T.inBld = (x, z) => { const L = bidx.get(Math.floor(x / C) * 100003 + Math.floor(z / C)); if (!L) return null; for (const id of L) { const q = polys[id]; if (x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1 && pip(x, z, q.p)) return q; } return null; };
  // huella de un vehículo (rumbo h: x=sin h, z=-cos h) metida `inset` m: ¿algún punto dentro de un edificio?
  T.footHit = (v, inset = 0.1) => {
    const fx = Math.sin(v.h), fz = -Math.cos(v.h), hl = (v.halfL || 2) - inset, hw = (v.halfW || 0.85) - inset;
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) {
      const q = T.inBld(v.x + fx * hl * a - fz * hw * b, v.z + fz * hl * a + fx * hw * b); if (q) return q;
    }
    return null;
  };
  T.inMuni = (x, z, m = 0) => { const M = g.town.muni; if (!M || !M.inside) return true; return M.inside(x, z, m); };

  function obb(x, z, h, hl, hw) { return { x, z, fx: Math.sin(h), fz: -Math.cos(h), hl, hw }; }
  function depth(A, B) {
    let m = 1e9;
    for (const [ax, az] of [[A.fx, A.fz], [-A.fz, A.fx], [B.fx, B.fz], [-B.fz, B.fx]]) {
      const ra = A.hl * Math.abs(A.fx * ax + A.fz * az) + A.hw * Math.abs(-A.fz * ax + A.fx * az);
      const rb = B.hl * Math.abs(B.fx * ax + B.fz * az) + B.hw * Math.abs(-B.fz * ax + B.fx * az);
      const d = Math.abs((B.x - A.x) * ax + (B.z - A.z) * az);
      m = Math.min(m, ra + rb - d); if (m <= 0) return m;
    }
    return m;
  }

  // ---------------------------------------------------------------- NaN en entidades
  T.nanScan = () => {
    const bad = [];
    const s = g.player?.state; if (s) for (const k of ['x', 'y', 'z']) if (!fin(s[k])) bad.push('jugador.' + k);
    const c = s?.car; if (c) for (const k of ['x', 'z', 'speed', 'heading']) if (k in c && !fin(c[k])) bad.push('cocheJugador.' + k);
    let nv = 0, np = 0;
    for (const v of ctx.npc?.vehicles || []) { if (!v.active) continue; nv++; for (const k of ['x', 'z', 'h', 'v']) if (!fin(v[k])) { bad.push('vehiculo' + v.id + '.' + k); break; } }
    for (const p of ctx.npc?.pedestrians || []) { if (!p.active) continue; np++; for (const k of ['x', 'z']) if (!fin(p[k])) { bad.push('peaton' + (p.id ?? '') + '.' + k); break; } }
    for (const q of ctx.policia?.patrullas || []) if (q.active) for (const k of ['x', 'z']) if (!fin(q[k])) { bad.push('patrulla.' + k); break; }
    return { bad: bad.slice(0, 10), nBad: bad.length, nv, np };
  };

  // ---------------------------------------------------------------- tráfico (medidor de bm.js)
  const npc = ctx.npc, R = npc?.graph?.raster;
  T.trafficNA = T.need('__game.ctx.npc.vehicles', '__game.ctx.npc.graph.raster', '__game.ctx.npc.graph.road.lanes');
  T.sys = dt => {
    g.player.update(dt);
    ctx.autobus?.update?.(dt);
    ctx.fisica?.update?.(dt);
    npc.update(dt);
    ctx.policia?.update?.(dt);
  };
  T.reset = () => { T.M = { t: 0, samples: 0, stopped: 0, overlapEv: 0, offroadEv: 0, offroadT: 0, inBldEv: 0, inBldT: 0, outMuniEv: 0, jams: 0, maxStop: 0, vehActive: 0, vehN: 0, nan: 0, notes: [] }; T.vst = new Map(); T.pairs = new Map(); };
  T.measure = dt => {
    const M = T.M; M.t += dt; M.samples++;
    const boxes = [];
    for (const v of npc.vehicles) {
      let st = T.vst.get(v); if (!st) T.vst.set(v, st = { stop: 0, off: 0, bld: 0, out: 0 });
      if (!v.active) { st.stop = 0; st.off = 0; st.bld = 0; st.out = 0; continue; }
      M.vehActive++;
      if (!fin(v.x) || !fin(v.z)) { M.nan++; continue; }
      if (Math.abs(v.v) < 0.3 && v.mode !== 'bus' && v.mode !== 'parked' && v.mode !== 'deliver') { st.stop += dt; M.stopped += dt; }
      else { if (st.stop > 30) M.jams++; st.stop = 0; }
      M.maxStop = Math.max(M.maxStop, st.stop);
      if (R.at(v.x, v.z) !== 2) { if (st.off === 0) { M.offroadEv++; if (M.notes.length < 30) M.notes.push(['calzada', v.id, v.type, +v.x.toFixed(1), +v.z.toFixed(1), v.mode, +M.t.toFixed(1)]); } st.off += dt; M.offroadT += dt; } else st.off = 0;
      const q = T.footHit(v);
      if (q) { if (st.bld === 0) { M.inBldEv++; if (M.notes.length < 30) M.notes.push(['edificio', v.id, v.type, +v.x.toFixed(1), +v.z.toFixed(1), v.mode, q.bid, +M.t.toFixed(1)]); } st.bld += dt; M.inBldT += dt; } else st.bld = 0;
      if (!T.inMuni(v.x, v.z, 40)) { if (st.out === 0) { M.outMuniEv++; if (M.notes.length < 30) M.notes.push(['fueraTermino', v.id, v.type, +v.x.toFixed(0), +v.z.toFixed(0), +M.t.toFixed(1)]); } st.out += dt; } else st.out = 0;
      boxes.push({ k: 'v' + v.id, b: obb(v.x, v.z, v.h, v.halfL || 2, v.halfW || 0.85) });
    }
    for (const q of ctx.policia?.patrullas || []) if (q.active && fin(q.x)) {
      boxes.push({ k: 'p' + q.id, b: obb(q.x, q.z, q.h, 2.0, 0.86) });
      let st = T.vst.get(q); if (!st) T.vst.set(q, st = { bld: 0 });
      if (T.footHit({ x: q.x, z: q.z, h: q.h, halfL: 2.03, halfW: 0.88 })) { if (!st.bld) { M.inBldEv++; if (M.notes.length < 30) M.notes.push(['edificioPatrulla', q.id, +q.x.toFixed(1), +q.z.toFixed(1), +M.t.toFixed(1)]); } st.bld += dt; } else st.bld = 0;
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const A = boxes[i], B = boxes[j], key = A.k + B.k;
      if ((A.b.x - B.b.x) ** 2 + (A.b.z - B.b.z) ** 2 > 100) { T.pairs.delete(key); continue; }
      const d = depth(A.b, B.b);
      if (d > 0.3) { if (!T.pairs.get(key)) { M.overlapEv++; if (M.notes.length < 30) M.notes.push(['solape', key, +A.b.x.toFixed(1), +A.b.z.toFixed(1), +d.toFixed(2), +M.t.toFixed(1)]); } T.pairs.set(key, true); }
      else if (d < 0.1) T.pairs.delete(key);
    }
  };
  T.run = (secs, dt = 0.05) => { const n = Math.round(secs / dt); for (let i = 0; i < n; i++) { T.sys(dt); T.measure(dt); } };
  T.report = () => {
    const M = T.M;
    return { simT: +M.t.toFixed(0), avgVeh: +(M.vehActive / Math.max(1, M.samples)).toFixed(1), inBldEv: M.inBldEv, inBldT: +M.inBldT.toFixed(1), offroadEv: M.offroadEv, offroadT: +M.offroadT.toFixed(1), overlaps: M.overlapEv, outMuniEv: M.outMuniEv, jams30: M.jams, maxStop: +M.maxStop.toFixed(0), stoppedFrac: +(M.stopped / Math.max(1, M.vehActive * 0.05)).toFixed(3), nan: M.nan, notes: M.notes };
  };
  // jugador de pie en la acera libre más cercana a (x,z), lejos de carriles (si no, el tráfico le espera)
  T.tp = (x, z, h = 0) => {
    const ps = g.player.state;
    const LP = npc.graph.road.lanes.flatMap(l => (l.pts || []).filter(p => Math.abs(p.x - x) < 80 && Math.abs(p.z - z) < 80));
    const laneNear = (px, pz, r) => LP.some(p => (p.x - px) ** 2 + (p.z - pz) ** 2 < r * r);
    let bx = x, bz = z;
    for (let r = 0; r < 40; r += 1) { let ok = false; for (let a = 0; a < 6.28; a += 0.5) { const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (R.at(px, pz) === 1 && !T.inBld(px, pz) && ![0, 1.57, 3.14, 4.71, 0.78, 2.36, 3.93, 5.5].some(b => R.at(px + Math.cos(b) * 2.2, pz + Math.sin(b) * 2.2) === 2) && !laneNear(px, pz, 4)) { bx = px; bz = pz; ok = true; break; } } if (ok) break; }
    if (ps.mode === 'coche') g.player.exitCar?.(true);
    ps.mode = 'pie'; ps.x = bx; ps.z = bz; ps.heading = h; ps.camYaw = h; ps.vx = ps.vz = 0; ps.y = g.terrain.height(bx, bz); ps.wpx = bx; ps.wpz = bz;
    g.terrain.update?.(bx, bz, 0.1);
    return [bx, bz];
  };
  T.laneStats = () => {
    const RG = npc.graph.road; let n = 0, off = 0, bld = 0, out = 0;
    for (const l of RG.lanes) for (const p of l.pts || []) { n++; if (R.at(p.x, p.z) !== 2) off++; if (T.inBld(p.x, p.z)) bld++; if (!T.inMuni(p.x, p.z, 40)) out++; }
    return { lanes: RG.lanes.length, pts: n, offPct: +(100 * off / Math.max(1, n)).toFixed(2), inBldPts: bld, outMuniPts: out };
  };
  T.reset();

  // recta de carril de al menos `len` m, sin muros ni edificios, cerca de (x,z) (lib.cjs de los agentes de física)
  T.straight = (len = 30, x = 0, z = 0, minClr = 1.2, skip = 0) => {
    const RG = ctx.npc.graph.road, col = ctx.collider, out = [];
    for (const l of RG.lanes) {
      const P = l.pts; if (!P || P.length < 2) continue;
      if (Math.hypot(P[0].x - x, P[0].z - z) > 600) continue;
      for (let i = 0; i < P.length - 1; i++) {
        const a = Math.atan2(P[i + 1].x - P[i].x, -(P[i + 1].z - P[i].z)); let acc = 0, ok = true, j = i;
        while (j < P.length - 1 && acc < len) {
          const b = Math.atan2(P[j + 1].x - P[j].x, -(P[j + 1].z - P[j].z)); if (Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) > 0.06) { ok = false; break; }
          acc += Math.hypot(P[j + 1].x - P[j].x, P[j + 1].z - P[j].z); j++;
        }
        if (!ok || acc < len) continue;
        const fx = Math.sin(a), fz = -Math.cos(a);
        for (let d = 0; d <= len && ok; d += 1.5) if (col.clearance(P[i].x + fx * d, P[i].z + fz * d, 3) < minClr || g.player.inBuilding(P[i].x + fx * d, P[i].z + fz * d)) ok = false;
        if (ok) out.push({ x0: P[i].x, z0: P[i].z, a, d: Math.hypot(P[i].x - x, P[i].z - z), lane: l, i });
      }
    }
    out.sort((u, v) => u.d - v.d);
    return out[skip] || null;
  };
  T.key = (code, down) => dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
})();
