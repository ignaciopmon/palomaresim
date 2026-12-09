// Colisión círculo–segmentos con rejilla espacial (muros de edificios).
export function makeCollider(segs, cell = 12) {
  const grid = new Map();
  const key = (i, j) => i * 100003 + j;
  segs.forEach((s, id) => {
    const i0 = Math.floor(Math.min(s[0], s[2]) / cell), i1 = Math.floor(Math.max(s[0], s[2]) / cell);
    const j0 = Math.floor(Math.min(s[1], s[3]) / cell), j1 = Math.floor(Math.max(s[1], s[3]) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = key(i, j); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(id);
    }
  });
  // empuja p={x,z} fuera de los muros; devuelve true si hubo contacto
  function resolve(p, r) {
    let hit = false;
    for (let it = 0; it < 3; it++) {
      const i0 = Math.floor((p.x - r) / cell), i1 = Math.floor((p.x + r) / cell);
      const j0 = Math.floor((p.z - r) / cell), j1 = Math.floor((p.z + r) / cell);
      let moved = false;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const a = grid.get(key(i, j)); if (!a) continue;
        for (const id of a) {
          const s = segs[id], dx = s[2] - s[0], dz = s[3] - s[1], l2 = dx * dx + dz * dz || 1e-9;
          let t = ((p.x - s[0]) * dx + (p.z - s[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = s[0] + dx * t, qz = s[1] + dz * t, ex = p.x - qx, ez = p.z - qz, d2 = ex * ex + ez * ez;
          if (d2 < r * r && d2 > 1e-10) { const d = Math.sqrt(d2), k = (r - d) / d; p.x += ex * k; p.z += ez * k; moved = hit = true; }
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
  function crosses(x0, z0, x1, z1) {
    const i0 = Math.floor(Math.min(x0, x1) / cell), i1 = Math.floor(Math.max(x0, x1) / cell);
    const j0 = Math.floor(Math.min(z0, z1) / cell), j1 = Math.floor(Math.max(z0, z1) / cell);
    const dx = x1 - x0, dz = z1 - z0;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = grid.get(key(i, j)); if (!a) continue;
      for (const id of a) {
        const s = segs[id], ex = s[2] - s[0], ez = s[3] - s[1], den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const wx = s[0] - x0, wz = s[1] - z0, t = (wx * ez - wz * ex) / den, u = (wx * dz - wz * dx) / den;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) return true;
      }
    }
    return false;
  }
  return { resolve, clearance, crosses, segs };
}

export function pointInPoly(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}
