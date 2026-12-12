// Colisión círculo–segmentos con rejilla espacial (muros de edificios, tapias, coches aparcados).
//
// Además de los segmentos estáticos admite:
//  · cuerpos de segmentos MÓVILES (coches aparcados empujables): los segmentos que llegan marcados con
//    la propiedad `body` (p. ej. seg.body = 17) se agrupan en un cuerpo; moveBody(b, x, z, h) los recoloca
//    y reindexa en la rejilla. Cada cuerpo lleva además su estado dinámico 2D (vx, vz, w, m, I) que
//    integra src/systems/fisica.js; el coche del jugador le aplica impulsos al chocar.
//  · OBSTÁCULOS CIRCULARES (mobiliario, troncos de árbol) en una capa aparte que solo se consulta si se
//    pide (opt.mask & 1): el tráfico y los peatones NPC siguen como antes; el jugador sí choca con ellos.
//    Cada círculo puede llevar `h` (altura: se puede pasar por encima saltando) y `ref` (datos del dueño).
//
// resolve(p, r[, opt]) — empuja p={x,z} fuera; opt = { mask, hits: [], skip: cuerpo, skipFree, skipCars, footY, groundY }
//    skipCars: ningún cuerpo móvil cuenta salvo los marcados body.solid (el jugador a pie pisa los coches por zonas).
//    Altura de un segmento: sg.hTotal (cerramiento completo: murete + reja/panel/malla/seto) o, si no hay, sg.h.
//    skipFree: no cuentan los cuerpos de coches sueltos (body.free), que el coche del jugador resuelve aparte.
// addBody/removeBody: cuerpos móviles creados después (coches sueltos: el del jugador, robados, abandonados),
//    para que el tráfico, los peatones y la cámara los vean como obstáculo.
//    hits recibe { nx, nz, d, body, circle, seg } por contacto (normal hacia fuera del obstáculo).
//    footY/groundY: los obstáculos con altura conocida que queden por debajo de los pies se ignoran.
export function makeCollider(segs, cell = 12) {
  const grid = new Map();
  const key = (i, j) => i * 100003 + j;
  const segCells = [];                 // claves de celda de cada segmento (para reindexar)
  const segBody = [];                  // cuerpo al que pertenece cada segmento (o null)
  const bodies = [];                   // cuerpos móviles
  const bodyByTag = new Map();
  function cellsOf(s) {
    const out = [];
    const i0 = Math.floor(Math.min(s[0], s[2]) / cell), i1 = Math.floor(Math.max(s[0], s[2]) / cell);
    const j0 = Math.floor(Math.min(s[1], s[3]) / cell), j1 = Math.floor(Math.max(s[1], s[3]) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) out.push(key(i, j));
    return out;
  }
  function index(id) {
    const ks = cellsOf(segs[id]);
    if (segs[id].body != null) segCells[id] = ks;        // solo los móviles se reindexan: los estáticos no guardan sus celdas
    for (const k of ks) { let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(id); }
  }
  function unindex(id) {
    for (const k of segCells[id] || []) { const a = grid.get(k); if (!a) continue; const i = a.indexOf(id); if (i >= 0) { a[i] = a[a.length - 1]; a.pop(); } }
  }
  segs.forEach((s, id) => {
    index(id);
    if (s.body != null) {
      let b = bodyByTag.get(s.body);
      if (!b) { b = { id: bodies.length, tag: s.body, ids: [], local: null, x: 0, z: 0, h: 0, x0: 0, z0: 0, h0: 0, vx: 0, vz: 0, w: 0, m: 1150, I: 1900, awake: false, moved: false }; bodyByTag.set(s.body, b); bodies.push(b); }
      b.ids.push(id); segBody[id] = b;
    } else segBody[id] = null;
  });
  // pose inicial de cada cuerpo: la da quien lo creó (setBodyPose); por defecto, centroide y rumbo 0
  for (const b of bodies) {
    const ps = segs[b.ids[0]].pose;
    if (ps) { setBodyPose(b, ps[0], ps[1], ps[2]); continue; }
    let cx = 0, cz = 0; for (const id of b.ids) { cx += segs[id][0]; cz += segs[id][1]; }
    setBodyPose(b, cx / b.ids.length, cz / b.ids.length, 0);
  }
  function setBodyPose(b, x, z, h) {
    // coordenadas locales (adelante, derecha) de los extremos de cada segmento respecto a (x,z,h)
    const fx = Math.sin(h), fz = -Math.cos(h);
    b.local = b.ids.map(id => {
      const s = segs[id], ax = s[0] - x, az = s[1] - z, bx = s[2] - x, bz = s[3] - z;
      return [ax * fx + az * fz, ax * -fz + az * fx, bx * fx + bz * fz, bx * -fz + bz * fx];
    });
    b.x = b.x0 = x; b.z = b.z0 = z; b.h = b.h0 = h;
  }
  function moveBody(b, x, z, h) {
    b.x = x; b.z = z; b.h = h;
    if (b.removed) return;
    const fx = Math.sin(h), fz = -Math.cos(h), rx = -fz, rz = fx;
    for (let k = 0; k < b.ids.length; k++) {
      const id = b.ids[k], s = segs[id], L = b.local[k];
      unindex(id);
      s[0] = x + fx * L[0] + rx * L[1]; s[1] = z + fz * L[0] + rz * L[1];
      s[2] = x + fx * L[2] + rx * L[3]; s[3] = z + fz * L[2] + rz * L[3];
      index(id);
    }
  }

  // ---- capa de círculos (mobiliario, árboles)
  const CC = 8, cgrid = new Map();
  const circles = [];
  function addCircle(x, z, r, ref = null, h = Infinity) {
    const c = { x, z, r, h, ref, k: key(Math.floor(x / CC), Math.floor(z / CC)), on: true };
    let a = cgrid.get(c.k); if (!a) cgrid.set(c.k, a = []); a.push(c); circles.push(c);
    return c;
  }
  function removeCircle(c) {
    if (!c.on) return; c.on = false;
    const a = cgrid.get(c.k); if (!a) return; const i = a.indexOf(c); if (i >= 0) { a[i] = a[a.length - 1]; a.pop(); }
  }
  function restoreCircle(c) {
    if (c.on) return; c.on = true;
    let a = cgrid.get(c.k); if (!a) cgrid.set(c.k, a = []); a.push(c);
  }
  // círculos a menos de R de (x,z)
  function circlesNear(x, z, R, out = []) {
    out.length = 0;
    const i0 = Math.floor((x - R - 1) / CC), i1 = Math.floor((x + R + 1) / CC), j0 = Math.floor((z - R - 1) / CC), j1 = Math.floor((z + R + 1) / CC);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = cgrid.get(key(i, j)); if (!a) continue;
      for (const c of a) { const m = R + c.r; if ((c.x - x) ** 2 + (c.z - z) ** 2 < m * m) out.push(c); }
    }
    return out;
  }

  // empuja p={x,z} fuera de los muros; devuelve true si hubo contacto
  const NOOPT = {};
  function resolve(p, r, opt = NOOPT) {
    let hit = false;
    const hits = opt.hits, skip = opt.skip, mask = opt.mask | 0, skipFree = !!opt.skipFree, skipCars = !!opt.skipCars;
    const above = opt.footY != null ? opt.footY - (opt.groundY ?? -1e9) : -1;   // altura de los pies sobre el suelo
    for (let it = 0; it < 3; it++) {
      const i0 = Math.floor((p.x - r) / cell), i1 = Math.floor((p.x + r) / cell);
      const j0 = Math.floor((p.z - r) / cell), j1 = Math.floor((p.z + r) / cell);
      let moved = false;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const a = grid.get(key(i, j)); if (!a) continue;
        for (let n = 0; n < a.length; n++) {
          const id = a[n], s = segs[id];
          if (skip && segBody[id] === skip) continue;
          if (skipFree && segBody[id]?.free) continue;
          if (skipCars && segBody[id] && !segBody[id].solid) continue;   // coches: el jugador a pie los resuelve por zonas (player.js)
          // muro bajo con altura conocida: se pasa por encima si los pies van más altos que TODO el cerramiento
          // (murete + reja/panel/malla: sg.hTotal, contrato de tapias.js); los muretes sin reja usan h
          { const ht = s.hTotal ?? s.h; if (ht != null && above > ht) continue; }
          const dx = s[2] - s[0], dz = s[3] - s[1], l2 = dx * dx + dz * dz || 1e-9;
          let t = ((p.x - s[0]) * dx + (p.z - s[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = s[0] + dx * t, qz = s[1] + dz * t, ex = p.x - qx, ez = p.z - qz, d2 = ex * ex + ez * ez;
          if (d2 < r * r && d2 > 1e-10) {
            const d = Math.sqrt(d2), k = (r - d) / d; p.x += ex * k; p.z += ez * k; moved = hit = true;
            if (hits) hits.push({ nx: ex / d, nz: ez / d, d: r - d, body: segBody[id], circle: null, seg: id });
          }
        }
      }
      if (mask & 1) {
        const ci0 = Math.floor((p.x - r - 1) / CC), ci1 = Math.floor((p.x + r + 1) / CC), cj0 = Math.floor((p.z - r - 1) / CC), cj1 = Math.floor((p.z + r + 1) / CC);
        for (let i = ci0; i <= ci1; i++) for (let j = cj0; j <= cj1; j++) {
          const a = cgrid.get(key(i, j)); if (!a) continue;
          for (let n = 0; n < a.length; n++) {
            const c = a[n]; if (above > c.h) continue;
            const ex = p.x - c.x, ez = p.z - c.z, m = r + c.r, d2 = ex * ex + ez * ez;
            if (d2 < m * m && d2 > 1e-10) {
              const d = Math.sqrt(d2), k = (m - d) / d; p.x += ex * k; p.z += ez * k; moved = hit = true;
              if (hits) hits.push({ nx: ex / d, nz: ez / d, d: m - d, body: null, circle: c, seg: -1 });
            }
          }
        }
      }
      if (!moved) break;
    }
    return hit;
  }
  // distancia al muro más cercano (hasta maxR; devuelve maxR si no hay ninguno)
  function clearance(x, z, maxR = 6, out = null) {
    let best = maxR * maxR, bid = -1;
    const i0 = Math.floor((x - maxR) / cell), i1 = Math.floor((x + maxR) / cell);
    const j0 = Math.floor((z - maxR) / cell), j1 = Math.floor((z + maxR) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = grid.get(key(i, j)); if (!a) continue;
      for (const id of a) {
        const s = segs[id], dx = s[2] - s[0], dz = s[3] - s[1], l2 = dx * dx + dz * dz || 1e-9;
        let t = ((x - s[0]) * dx + (z - s[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = x - s[0] - dx * t, ez = z - s[1] - dz * t, d2 = ex * ex + ez * ez;
        if (d2 < best) { best = d2; bid = id; }
      }
    }
    if (out) out.id = bid;
    return Math.sqrt(best);
  }
  // ¿cruza el tramo (x0,z0)→(x1,z1) algún muro? (para no atravesar tapias por empujones externos)
  // skip: cuerpo móvil que no cuenta (p. ej. el propio coche aparcado que se está moviendo)
  function crosses(x0, z0, x1, z1, skip = null) {
    return intersection(x0,z0,x1,z1,skip,true)<1;
  }
  // Fracción hasta el primer cruce del tramo abierto, o 1 si queda libre.
  // El perfil de carril necesita el más cercano, aunque la rejilla guarde
  // los segmentos en otro orden. Para el veto de paso basta cualquier cruce.
  function intersection(x0,z0,x1,z1,skip=null,any=false) {
    let best=1;
    const i0 = Math.floor(Math.min(x0, x1) / cell), i1 = Math.floor(Math.max(x0, x1) / cell);
    const j0 = Math.floor(Math.min(z0, z1) / cell), j1 = Math.floor(Math.max(z0, z1) / cell);
    const dx = x1 - x0, dz = z1 - z0;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = grid.get(key(i, j)); if (!a) continue;
      for (const id of a) {
        if (skip && segBody[id] === skip) continue;
        const s = segs[id], ex = s[2] - s[0], ez = s[3] - s[1], den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const wx = s[0] - x0, wz = s[1] - z0, t = (wx * ez - wz * ex) / den, u = (wx * dz - wz * dx) / den;
        if (t > 0 && t < best && u >= 0 && u <= 1) {
          if (any) return t;
          best=t;
        }
      }
    }
    return best;
  }
  // ¿tapa la vista entre dos puntos (a la altura de los ojos) algún muro alto? (tapias y fachadas; los muretes
  // bajos, h < minH, y los coches no cuentan). Para los testigos: sin línea de visión no hay aviso.
  function sightBlocked(x0, z0, x1, z1, minH = 1.6) {
    const i0 = Math.floor(Math.min(x0, x1) / cell), i1 = Math.floor(Math.max(x0, x1) / cell);
    const j0 = Math.floor(Math.min(z0, z1) / cell), j1 = Math.floor(Math.max(z0, z1) / cell);
    const dx = x1 - x0, dz = z1 - z0;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = grid.get(key(i, j)); if (!a) continue;
      for (const id of a) {
        if (segBody[id]) continue;
        const s = segs[id]; if (s.h != null && s.h < minH) continue;
        const ex = s[2] - s[0], ez = s[3] - s[1], den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const wx = s[0] - x0, wz = s[1] - z0, t = (wx * ez - wz * ex) / den, u = (wx * dz - wz * dx) / den;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) return true;
      }
    }
    return false;
  }
  // cuerpo móvil nuevo (coches sueltos: el del jugador, robados…): rectángulo de esquinas achaflanadas
  // (8 segmentos, como los aparcados) de semilargo hl y semiancho hw; h = altura (se puede saltar encima)
  function addBody(tag, x, z, heading, hl, hw, height = 1.45) {
    const fx = Math.sin(heading), fz = -Math.cos(heading), rx = -fz, rz = fx, ch = 0.35;
    const P = [[-hw + ch, -hl], [hw - ch, -hl], [hw, -hl + ch], [hw, hl - ch], [hw - ch, hl], [-hw + ch, hl], [-hw, hl - ch], [-hw, -hl + ch]]
      .map(([a, b]) => [x + rx * a - fx * b, z + rz * a - fz * b]);
    const b = { id: bodies.length, tag, ids: [], local: null, x: 0, z: 0, h: 0, x0: 0, z0: 0, h0: 0, vx: 0, vz: 0, w: 0, awake: false, moved: false };
    for (let i = 0; i < P.length; i++) {
      const A = P[i], B = P[(i + 1) % P.length], s = [A[0], A[1], B[0], B[1]]; s.body = tag; s.h = height;
      const id = segs.length; segs.push(s); segBody[id] = b; b.ids.push(id); index(id);
    }
    bodies.push(b); bodyByTag.set(tag, b);
    setBodyPose(b, x, z, heading);
    return b;
  }
  // retira un cuerpo móvil (sus segmentos dejan de existir para las colisiones)
  function removeBody(b) {
    if (!b || b.removed) return;
    for (const id of b.ids) { unindex(id); segCells[id] = null; }
    b.removed = true;
  }
  return { resolve, clearance, crosses, intersection, sightBlocked, segs, bodies, segBody, setBodyPose, moveBody, addBody, removeBody, addCircle, removeCircle, restoreCircle, circlesNear, circles };
}

export function pointInPoly(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}

// Punto en polígono acelerado para polígonos grandes (calzada, parcelas, áreas): las aristas de todos los
// anillos (exterior + huecos, regla par-impar) se reparten en franjas horizontales; un rayo hacia +x solo
// puede cruzar aristas de la franja del punto. Mismo resultado que pointInPoly(exterior) && !huecos.
export function polyTester(rings) {
  let n = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const r of rings) { n += r.length; for (const q of r) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; } }
  if (n < 40) return (x, z) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return false;
    let c = false; for (const r of rings) if (pointInPoly(x, z, r)) c = !c; return c;
  };
  const S = Math.max(1, Math.min(4096, Math.ceil(n / 6))), h = (z1 - z0) / S || 1;
  const cnt = new Uint32Array(S + 1);
  const each = fn => { for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[j], b = r[i], s0 = Math.min(S - 1, Math.floor((Math.min(a[1], b[1]) - z0) / h)), s1 = Math.min(S - 1, Math.floor((Math.max(a[1], b[1]) - z0) / h)); for (let s = s0; s <= s1; s++) fn(s, a, b); } };
  each(s => cnt[s + 1]++);
  for (let s = 0; s < S; s++) cnt[s + 1] += cnt[s];
  const E = new Float64Array(cnt[S] * 4), fillAt = cnt.slice(0, S);
  each((s, a, b) => { const o = fillAt[s]++ * 4; E[o] = a[0]; E[o + 1] = a[1]; E[o + 2] = b[0]; E[o + 3] = b[1]; });
  return (x, z) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return false;
    const s = Math.min(S - 1, Math.floor((z - z0) / h));
    let c = false;
    for (let o = cnt[s] * 4, e = cnt[s + 1] * 4; o < e; o += 4) {
      const ax = E[o], az = E[o + 1], bx = E[o + 2], bz = E[o + 3];
      if ((bz > z) !== (az > z) && x < (ax - bx) * (z - bz) / (az - bz) + bx) c = !c;
    }
    return c;
  };
}
// tester cacheado por objeto polígono {p, h} sin tocar el objeto (town.* lo comparten otros sistemas)
const _testers = new WeakMap();
export function inPolygon(pl, x, z) {
  let t = _testers.get(pl); if (!t) _testers.set(pl, t = polyTester([pl.p, ...(pl.h || [])]));
  return t(x, z);
}

// ---------------------------------------------------------------------------------------------------------------
// Rectángulos orientados (OBB 2D) para choques coche–coche. Un cuerpo es { x, z, h, hl, hw } (centro, rumbo con
// 0 = norte, semilargo y semiancho). obbContact(A, B, out) → out = { nx, nz, depth, px, pz } o null:
//   n apunta de B hacia A (empujar A en +n y B en −n separa), depth es la penetración mínima (teorema del eje
//   separador sobre los 4 ejes) y (px, pz) el punto de contacto: media de las esquinas de cada caja que quedan
//   dentro de la otra (o, si se cruzan solo aristas, el centro de la zona solapada).
const _ca = new Float64Array(8), _cb = new Float64Array(8);
function obbCorners(o, out) {
  const fx = Math.sin(o.h), fz = -Math.cos(o.h), rx = -fz, rz = fx;
  let k = 0;
  for (const sl of [1, -1]) for (const sw of [1, -1]) {
    const a = sl, b = sl > 0 ? sw : -sw;               // orden perimetral: FR, FL, RL, RR
    out[k++] = o.x + fx * o.hl * a + rx * o.hw * b; out[k++] = o.z + fz * o.hl * a + rz * o.hw * b;
  }
  return out;
}
export function obbInside(o, x, z, m = 0) {
  const fx = Math.sin(o.h), fz = -Math.cos(o.h), dx = x - o.x, dz = z - o.z;
  return Math.abs(dx * fx + dz * fz) <= o.hl + m && Math.abs(-dx * fz + dz * fx) <= o.hw + m;
}
export function obbContact(A, B, out = {}) {
  const dx = A.x - B.x, dz = A.z - B.z, rr = A.hl + A.hw + B.hl + B.hw;
  if (dx * dx + dz * dz > rr * rr) return null;
  const afx = Math.sin(A.h), afz = -Math.cos(A.h), bfx = Math.sin(B.h), bfz = -Math.cos(B.h);
  const axes = [afx, afz, -afz, afx, bfx, bfz, -bfz, bfx];
  let best = 1e9, nx = 0, nz = 0;
  for (let k = 0; k < 8; k += 2) {
    const ux = axes[k], uz = axes[k + 1];
    const ra = A.hl * Math.abs(afx * ux + afz * uz) + A.hw * Math.abs(-afz * ux + afx * uz);
    const rb = B.hl * Math.abs(bfx * ux + bfz * uz) + B.hw * Math.abs(-bfz * ux + bfx * uz);
    const pr = dx * ux + dz * uz, o = ra + rb - Math.abs(pr);
    if (o <= 0) return null;
    if (o < best) { best = o; const s = pr >= 0 ? 1 : -1; nx = ux * s; nz = uz * s; }
  }
  obbCorners(A, _ca); obbCorners(B, _cb);
  let sx = 0, sz = 0, n = 0;
  for (let k = 0; k < 8; k += 2) {
    if (obbInside(B, _ca[k], _ca[k + 1], 0.02)) { sx += _ca[k]; sz += _ca[k + 1]; n++; }
    if (obbInside(A, _cb[k], _cb[k + 1], 0.02)) { sx += _cb[k]; sz += _cb[k + 1]; n++; }
  }
  if (!n) {   // solo se cortan aristas: punto medio entre las caras enfrentadas
    const ra = A.hl * Math.abs(afx * nx + afz * nz) + A.hw * Math.abs(-afz * nx + afx * nz);
    sx = A.x - nx * (ra - best / 2); sz = A.z - nz * (ra - best / 2); n = 1;
  }
  out.nx = nx; out.nz = nz; out.depth = best; out.px = sx / n; out.pz = sz / n;
  return out;
}
