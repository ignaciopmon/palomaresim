// Solo Palomares: recorta los datos del pueblo al término municipal (public/data/muni.json, polígono en
// metros locales). Lo que cae fuera (Gelves, Coria, Almensilla, Mairena…) no se construye ni sale en el mapa:
// edificios, parcelas, tapias, árboles, puntos de interés y direcciones se quitan; las vías se cortan en el
// límite. Los índices de `town.roads` se conservan (hay datos que los usan): una vía que queda fuera se deja
// vacía (`k: 'fuera'`, sin puntos) y los tramos sobrantes de una vía partida se añaden al final.
export function soloTermino(town, muni) {
  const P = muni && muni.p; if (!P || P.length < 3) return null;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const q of P) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; }
  // rejilla de aristas para que el punto-en-polígono y la distancia al borde sean baratos
  const C = 100, grid = new Map(), rows = new Map();
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[j], b = P[i];
    for (let gz = Math.floor(Math.min(a[1], b[1]) / C); gz <= Math.floor(Math.max(a[1], b[1]) / C); gz++) {
      let R = rows.get(gz); if (!R) rows.set(gz, R = []); R.push([a, b]);
      for (let gx = Math.floor((Math.min(a[0], b[0]) - 60) / C); gx <= Math.floor((Math.max(a[0], b[0]) + 60) / C); gx++) {
        const k = gx * 100003 + gz; let L = grid.get(k); if (!L) grid.set(k, L = []); L.push([a, b]);
      }
    }
  }
  const pip = (x, z) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return false;
    let c = false;
    for (const [a, b] of rows.get(Math.floor(z / C)) || []) if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    return c;
  };
  const near = (x, z, m) => {                              // a menos de m metros del límite (m ≤ 60)
    for (let dz = -1; dz <= 1; dz++) for (const [a, b] of grid.get(Math.floor(x / C) * 100003 + Math.floor(z / C) + dz) || []) {
      const ux = b[0] - a[0], uz = b[1] - a[1], l2 = ux * ux + uz * uz || 1e-9;
      let t = ((x - a[0]) * ux + (z - a[1]) * uz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      if (Math.hypot(a[0] + ux * t - x, a[1] + uz * t - z) < m) return true;
    }
    return false;
  };
  const inside = (x, z, m = 0) => pip(x, z) || (m > 0 && near(x, z, m));
  const cen = p => { let x = 0, z = 0; for (const q of p) { x += q[0]; z += q[1]; } return [x / p.length, z / p.length]; };
  const keepPoly = (o, m) => { const p = o && (o.p || o.parts?.[0]?.p); if (!p || !p.length) return false; const c = typeof p[0] === 'number' ? p : cen(p); return inside(c[0], c[1], m); };
  const n = {};
  const filt = (k, m) => { const A = town[k]; if (!Array.isArray(A)) return; const B = A.filter(o => keepPoly(o, m)); n[k] = A.length - B.length; town[k] = B; };
  filt('buildings', 0); filt('parcels', 0); filt('areas', 20); filt('walls', 5); filt('pools', 0); filt('pois', 15); filt('addresses', 5);
  if (Array.isArray(town.trees)) { const A = town.trees, B = A.filter(q => inside(q[0], q[1], 5)); n.trees = A.length - B.length; town.trees = B; }
  if (Array.isArray(town.realTrees)) { const A = town.realTrees, B = A.filter(q => inside(q[0], q[1], 5)); n.realTrees = A.length - B.length; town.realTrees = B; }
  // vías: se cortan 25 m más allá del límite (para que el asfalto no acabe en seco justo en la linde)
  const R = town.roads || [], extra = []; let cut = 0, gone = 0;
  for (const r of R) {
    if (!r.p || r.p.length < 2) continue;
    const runs = []; let cur = null;
    for (const q of r.p) { if (inside(q[0], q[1], 25)) { if (!cur) runs.push(cur = []); cur.push(q); } else cur = null; }
    const ok = runs.filter(a => a.length >= 2);
    if (ok.length === 1 && ok[0].length === r.p.length) continue;
    if (!ok.length) { r.p = []; r.k0 = r.k; r.k = 'fuera'; r.n = ''; gone++; continue; }
    ok.sort((a, b) => b.length - a.length); r.p = ok[0]; cut++;
    for (let i = 1; i < ok.length; i++) extra.push({ ...r, p: ok[i] });
  }
  for (const e of extra) R.push(e);
  n.roadsCut = cut; n.roadsOut = gone;
  town.muni = { p: P, inside, bbox: [x0, z0, x1, z1] };
  console.info('término municipal: fuera se quitan', JSON.stringify(n));
  return town.muni;
}
