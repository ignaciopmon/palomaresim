import * as THREE from 'three';
import { freeAfterUpload } from './stream.js';
const DATA = new URLSearchParams(location.search).get('d') || 'data';   // carpeta de datos (?d=data_full para el pueblo completo)

import { loadGround } from './ground-mat.js';
import { parseWalk, buildWalk } from './ground-walk.js';
import { streetSpecs, streetsReady } from './props-street.js';

// Terreno real: MDT05 del IGN remuestreado a malla de 4 m. De lejos, ortofoto PNOA; de cerca, suelo «modelado»:
// materiales procedurales por clase (calzada, adoquín, acera, losas, albero, césped, tierra…) con relieve,
// marcas viales nítidas, tinte de baja frecuencia con el color real y aceras elevadas con bordillo
// (tools/ground_classes.py, src/ground-mat.js, src/ground-walk.js).

// Alturas: heights.u16 (cabecera <offset, escala> en float32 + uint16, la mitad que el float32 de
// heights.bin, error < 1 mm) y, si no existe, heights.bin. Se guardan tal cual en memoria.
async function loadHeights(n) {
  try {
    const r = await fetch(DATA + '/heights.u16');
    if (r.ok) { const buf = await r.arrayBuffer(); const hd = new Float32Array(buf, 0, 2); if ((buf.byteLength - 8) / 2 === n * n) return { h: new Uint16Array(buf, 8), off: hd[0], sc: hd[1] }; }
  } catch { /* formato antiguo */ }
  return { h: new Float32Array(await (await fetch(DATA + '/heights.bin')).arrayBuffer()), off: 0, sc: 1 };
}

// Malla de una tesela: rejilla (seg+1)² con normales analíticas (diferencias centrales del MDT, sin
// costuras entre teselas) y faldón de 3 m en el borde para tapar las grietas entre niveles de detalle.
// Las UV son las de PlaneGeometry (u hacia el este, v = 1 en el borde norte).
function* tileGeometry(x0, zN, S, seg, height, e, out) {
  const n = seg + 1, d = S / seg, nb = 4 * seg, nv = n * n + nb;
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i, x = x0 + i * d, z = zN + j * d;
      pos[k * 3] = x; pos[k * 3 + 1] = height(x, z); pos[k * 3 + 2] = z;
      const gx = (height(x + e, z) - height(x - e, z)) / (2 * e), gz = (height(x, z + e) - height(x, z - e)) / (2 * e), l = Math.hypot(gx, 1, gz);
      nor[k * 3] = -gx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -gz / l;
      uv[k * 2] = i / seg; uv[k * 2 + 1] = 1 - j / seg;
    }
    if (j % 25 === 24) yield;
  }
  // contorno: norte (i ↑), este (j ↑), sur (i ↓), oeste (j ↓)
  const ring = [];
  for (let i = 0; i < seg; i++) ring.push(i);
  for (let j = 0; j < seg; j++) ring.push(j * n + seg);
  for (let i = seg; i > 0; i--) ring.push(seg * n + i);
  for (let j = seg; j > 0; j--) ring.push(j * n);
  ring.forEach((k, r) => {
    const o = n * n + r;
    pos[o * 3] = pos[k * 3]; pos[o * 3 + 1] = pos[k * 3 + 1] - 3; pos[o * 3 + 2] = pos[k * 3 + 2];
    nor.copyWithin(o * 3, k * 3, k * 3 + 3); uv[o * 2] = uv[k * 2]; uv[o * 2 + 1] = uv[k * 2 + 1];
  });
  const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(seg * seg * 6 + nb * 12);
  let q = 0;
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const a = j * n + i, b = a + 1, c = a + n, dd = c + 1;
    idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = dd;
  }
  for (let r = 0; r < nb; r++) {           // faldón por las dos caras
    const p = ring[r], pn = ring[(r + 1) % nb], s0 = n * n + r, s1 = n * n + (r + 1) % nb;
    idx[q++] = p; idx[q++] = pn; idx[q++] = s1; idx[q++] = p; idx[q++] = s1; idx[q++] = s0;
    idx[q++] = p; idx[q++] = s1; idx[q++] = pn; idx[q++] = p; idx[q++] = s0; idx[q++] = s1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  out.g = g;
}
const runGen = it => { while (!it.next().done); };

// detalle de malla: 4 m (rejilla del MDT) hasta HI_R del borde de la tesela; más lejos, 16 m
const HI_R = 650, HI_DROP = 900;
export async function loadTerrain(meta, renderer, town, opt = {}) {
  const n = meta.grid, cell = meta.cell, half = meta.half;
  const { h, off: hOff, sc: hSc } = await loadHeights(n);

  function height(x, z) {
    let fx = (x + half) / cell, fz = (z + half) / cell;
    fx = Math.min(Math.max(fx, 0), n - 1.001); fz = Math.min(Math.max(fz, 0), n - 1.001);
    const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * n + i;
    return (h[o] * (1 - a) * (1 - b) + h[o + 1] * a * (1 - b) + h[o + n] * (1 - a) * b + h[o + n + 1] * a * b) * hSc + hOff;
  }

  // triángulo de la malla de 4 m tal como se dibuja (diagonal de (i+1, j) a (i, j+1)): las aceras elevadas
  // se apoyan exactamente en él. height() (bilineal) sigue siendo la referencia de todos los sistemas.
  function hTri(x, z) {
    let fx = (x + half) / cell, fz = (z + half) / cell;
    fx = Math.min(Math.max(fx, 0), n - 1.001); fz = Math.min(Math.max(fz, 0), n - 1.001);
    const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * n + i;
    const v = a + b < 1 ? h[o] + (h[o + 1] - h[o]) * a + (h[o + n] - h[o]) * b : h[o + n + 1] + (h[o + n] - h[o + n + 1]) * (1 - a) + (h[o + 1] - h[o + n + 1]) * (1 - b);
    return v * hSc + hOff;
  }
  function nTri(x, z, out) {
    const e = cell * 0.5, gx = (hTri(x + e, z) - hTri(x - e, z)) / (2 * e), gz = (hTri(x, z + e) - hTri(x, z - e)) / (2 * e);
    return out.set(-gx, 1, -gz).normalize();
  }

  // tipo de acera por calle (fichas del censo: survey/*.json → town.streetSpec): bit 1 = baldosa roja,
  // bit 2 = bordillo pintado de amarillo. Se busca la vía con nombre más cercana (≤ 14 m) a cada punto.
  let swIdx = null, swOk = false;
  streetsReady.then(() => { swOk = true; }).catch(() => {});
  function swIndex() {
    if (swIdx || !swOk) return swIdx;
    let sp = town?.streetSpec;
    if (!sp) { try { sp = streetSpecs(town); } catch (e) { sp = null; } }
    const G = 32, grid = new Map(), segs = [];
    const roads = town?.roads || [];
    const kindOf = (ri, x, z) => {
      const f = sp?.specOf(ri, x, z)?.raw; if (!f) return 0;
      const sw = String(f.sidewalk || '').toLowerCase(), all = sw + ' ' + String(f.note || '').toLowerCase();
      let k = 0;
      if (/baldosa[_ ]roj/.test(sw) && !/franja roja/.test(sw)) k |= 1;
      if (/bordillo (pintado de |pintado )?amarill/.test(all)) k |= /esquina/.test(all) ? 4 : 2;
      return k;
    };
    roads.forEach((r, ri) => {
      if (!r.n || !r.p || r.p.length < 2) return;
      for (let i = 0; i + 1 < r.p.length; i++) {
        const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1];
        const k = kindOf(ri, (ax + bx) / 2, (az + bz) / 2), sg = segs.length;
        segs.push([ax, az, bx, bz, k, i === 0, i + 2 === r.p.length]);
        for (let gi = Math.floor((Math.min(ax, bx) - 14) / G); gi <= Math.floor((Math.max(ax, bx) + 14) / G); gi++)
          for (let gj = Math.floor((Math.min(az, bz) - 14) / G); gj <= Math.floor((Math.max(az, bz) + 14) / G); gj++) {
            const key = gi * 100003 + gj; let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(sg);
          }
      }
    });
    return (swIdx = { G, grid, segs });
  }
  function swAt(x, z) {
    const I = swIndex(); if (!I) return 0;
    const a = I.grid.get(Math.floor(x / I.G) * 100003 + Math.floor(z / I.G)); if (!a) return 0;
    let best = 196, k = 0;
    for (const sg of a) {
      const [ax, az, bx, bz, kk, s0, s1] = I.segs[sg], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)), d = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
      if (d < best) {
        best = d; k = kk & 3;
        // «bordillo amarillo en esquinas»: solo a menos de 10 m de los extremos de la vía
        if (kk & 4) { const L = Math.sqrt(l2); if ((s0 && t * L < 10) || (s1 && (1 - t) * L < 10)) k |= 2; }
      }
    }
    return k;
  }

  const group = new THREE.Group();
  const loader = new THREE.TextureLoader();
  const T = meta.tiles, S = meta.tile, seg = S / cell;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const prep = t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t; };
  // datos de clase/tinte: valores crudos, sin voltear (fila 0 = borde norte de la tesela)
  const raw = (t, mip) => { t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = mip; t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.anisotropy = mip ? Math.min(4, aniso) : 1; return t; };
  let GR = null;
  try { GR = await loadGround(DATA, renderer); } catch (e) { console.warn('suelo: sin materiales', e); }

  // Mapa grande: una vista general de baja resolución cubre todo; el detalle (ortofoto a 25 cm, clases)
  // se carga solo en las teselas cercanas al jugador y se libera al alejarse.
  const stream = !!meta.overview;
  const overview = stream ? prep(await loader.loadAsync(DATA + "/overview.jpg")) : null;
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true;
  const tiles = [], timeU = { value: 0 };
  const avail = meta.avail ? new Set(meta.avail.map(t => t[0] + '_' + t[1])) : null;
  const groundMat = (tile, map, raised) => {
    const m = new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0 });
    if (GR) {
      m.defines = raised ? { GROUND: '', RAISED: '' } : { GROUND: '' };
      m.onBeforeCompile = sh => GR.patch(sh, tile.uni, raised);
      m.customProgramCacheKey = () => raised ? 'gwalk' : 'gterr';
    }
    return m;
  };
  for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) {
    const x0 = -half + i * S, zN = half - (j + 1) * S;       // esquina noroeste de la tesela
    let low = blank;
    if (overview) { low = overview.clone(); low.repeat.set(1 / T, 1 / T); low.offset.set(i / T, j / T); low.needsUpdate = true; }
    const has = !avail || avail.has(i + '_' + j);          // teselas sin detalle (fuera del término): malla gruesa y solo vista general
    const sg = Math.max(8, seg >> 2), lo = {};             // malla gruesa (16 m) para todas; la fina se construye al acercarse
    runGen(tileGeometry(x0, zN, S, sg, height, cell, lo));
    freeAfterUpload(lo.g);
    const g = lo.g;
    const tile = { i, j, has, x0, zN, cx: x0 + S / 2, cz: zN + S / 2, state: 0, low, tex: null, gtex: null, gLo: g, gHi: null, hiJob: false,
      gstate: 0, cls: null, tint: null, walk: null, walkGrp: null,
      uni: { uCls: { value: blank }, uTint: { value: blank }, uHi: { value: 0 }, uClsN: { value: 1600 }, uTime: timeU, uTile: { value: new THREE.Vector3(x0, zN, S) } } };
    tile.mat = groundMat(tile, low, false);
    tile.roofMat = new THREE.MeshStandardMaterial({ map: low, roughness: .95 });
    const m = tile.mesh = new THREE.Mesh(g, tile.mat);
    m.receiveShadow = true;
    group.add(m); tiles.push(tile);
  }

  function ensure(t) {
    if (t.state || !t.has) return; t.state = 1;
    const done = g => {
      if (t.state !== 1) { g.dispose(); return; }
      t.gtex = t.tex = g; t.mat.map = g; t.roofMat.map = g; if (t.walkMat) t.walkMat.map = g;
      t.state = 2;
    };
    // ortofoto real sin vehículos (tools/clean_ortho.py); si no existe, la original
    const gtex = prep(loader.load(`${DATA}/ground_${t.i}_${t.j}.jpg`, () => done(gtex), undefined, () => { const o = prep(loader.load(`${DATA}/ortho_${t.i}_${t.j}.jpg`, () => done(o), undefined, () => { t.state = 0; t.has = false; })); }));
  }
  function release(t) {
    if (t.state !== 2) return;
    t.mat.map = t.low; t.roofMat.map = t.low; if (t.walkMat) t.walkMat.map = t.low;
    t.gtex?.dispose(); t.gtex = t.tex = null; t.state = 0;
  }
  // suelo modelado de la tesela: clases + pintura + bordillo exacto (gcls), tinte (gtint) y aceras (gwalk)
  function ensureGround(t) {
    if (!GR || t.gstate || !t.has) return; t.gstate = 1;
    const id = t.i + '_' + t.j;
    Promise.all([
      loader.loadAsync(`${DATA}/gcls_${id}.png`).then(x => raw(x, true)),
      loader.loadAsync(`${DATA}/gtint_${id}.jpg`).then(x => raw(x, false)),
      fetch(`${DATA}/gwalk_${id}.bin`).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null),
    ]).then(([cls, tint, wb]) => {
      if (t.gstate !== 1) { cls.dispose(); tint.dispose(); return; }
      t.cls = cls; t.tint = tint; t.walk = wb && wb.byteLength > 16 ? parseWalk(wb, t.x0, t.zN, S) : null;
      t.uni.uCls.value = cls; t.uni.uTint.value = tint; t.uni.uClsN.value = cls.image.width; t.uni.uHi.value = 1;
      t.gstate = 2; wantWalk(t);
    }).catch(() => { if (t.gstate === 1) t.gstate = 3; });           // tesela sin clasificar: solo ortofoto
  }
  function releaseGround(t) {
    if (t.gstate !== 2) { if (t.gstate === 1) t.gstate = 0; return; }
    dropWalk(t);
    t.uni.uHi.value = 0; t.uni.uCls.value = blank; t.uni.uTint.value = blank;
    t.cls?.dispose(); t.tint?.dispose(); t.cls = t.tint = t.walk = null; t.gstate = 0;
  }
  // aceras elevadas: solo con la malla fina (se apoyan en sus triángulos)
  function wantWalk(t) {
    if (!GR || t.walkGrp || t.gstate !== 2 || !t.walk || !t.gHi) return;
    if (!t.walkMat) t.walkMat = groundMat(t, t.gtex || t.low, true);
    const out = {}, key = 'acera' + t.i + '_' + t.j;
    const gen = function* () {
      yield* buildWalk(t.walk, hTri, nTri, t.walkMat, GR.curbMat, out, swAt);
      if (t.gstate !== 2 || !t.gHi) { out.group?.traverse(o => o.geometry?.dispose()); return; }
      t.walkGrp = out.group; freeAfterUpload(t.walkGrp); group.add(t.walkGrp);
    };
    if (job) job.request(key, 1, gen); else runGen(gen());
  }
  function dropWalk(t) {
    job?.cancel('acera' + t.i + '_' + t.j);
    if (!t.walkGrp) return;
    t.walkGrp.removeFromParent(); t.walkGrp.traverse(o => o.geometry?.dispose()); t.walkGrp = null;
  }
  // malla fina de la tesela (4 m): por trozos con el gestor de carga, o de golpe sin él
  const job = opt.stream;
  function wantHi(t, d) {
    if (t.gHi || !t.has) return;
    const out = {}, gen = function* () { yield* tileGeometry(t.x0, t.zN, S, seg, height, cell, out); t.gHi = out.g; freeAfterUpload(t.gHi); t.mesh.geometry = t.gHi; wantWalk(t); };
    if (job) job.request('ter' + t.i + '_' + t.j, d * 0.5, gen); else runGen(gen());
  }
  function dropHi(t) {
    job?.cancel('ter' + t.i + '_' + t.j);
    if (!t.gHi) return;
    dropWalk(t);
    t.mesh.geometry = t.gLo; t.gHi.dispose(); t.gHi = null;
  }
  let acc = 1;
  function update(x, z, dt = 1) {
    timeU.value += Math.min(dt, 0.1);
    if ((acc += dt) < 0.4) return; acc = 0;
    plan(x, z);
  }
  function plan(x, z) {
    for (const t of tiles) {
      const d = Math.hypot(Math.max(Math.abs(x - t.cx) - S / 2, 0), Math.max(Math.abs(z - t.cz) - S / 2, 0));   // distancia al borde de la tesela
      if (!stream || d < 260) ensure(t); else if (d > 520) release(t);
      if (!stream || d < 200) ensureGround(t); else if (d > 330) releaseGround(t);
      if (!job || d < HI_R) wantHi(t, d); else if (d > HI_DROP) dropHi(t);
    }
  }
  if (!stream) update(0, 0);

  // paisaje lejano real (6 × 6 km a baja resolución): el horizonte es el de verdad
  try {
    const fb = new Float32Array(await (await fetch(DATA + '/far.bin')).arrayBuffer()), fn = Math.round(Math.sqrt(fb.length));
    if (fn > 2 && fn * fn === fb.length && half < 2600) {
      const FH = 3000, ftex = prep(await loader.loadAsync(DATA + '/far.jpg'));
      const fg = new THREE.PlaneGeometry(2 * FH, 2 * FH, fn - 1, fn - 1), fp = fg.attributes.position;
      for (let k = 0; k < fp.count; k++) {
        const x = fp.getX(k), z = -fp.getY(k), i = Math.round((x + FH) / (2 * FH) * (fn - 1)), j = Math.round((z + FH) / (2 * FH) * (fn - 1));
        const inside = Math.abs(x) < half - 40 && Math.abs(z) < half - 40;      // bajo el terreno detallado, hundido
        fp.setXYZ(k, x, fb[j * fn + i] - (inside ? 14 : 1.2), z);
      }
      fg.computeVertexNormals();
      const fm = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ map: ftex, roughness: 1 })); fm.name = 'paisaje-lejano';
      group.add(fm);
    }
  } catch (e) { /* sin paisaje lejano */ }
  // faldón exterior para que el borde del recorte no se vea cortado en seco
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshStandardMaterial({ color: 0x8f9a6c, roughness: 1 }));
  let hMin = Infinity; for (let k = 0; k < h.length; k += 7) if (h[k] < hMin) hMin = h[k];
  hMin = hMin * hSc + hOff;
  skirt.rotation.x = -Math.PI / 2; skirt.position.y = hMin - 30;     // siempre por debajo del terreno real
  group.add(skirt);

  // tesela que cubre un punto (para texturizar tejados con su ortofoto)
  function tileAt(x, z) {
    const i = Math.min(T - 1, Math.max(0, Math.floor((x + half) / S)));
    const j = Math.min(T - 1, Math.max(0, Math.floor((half - z) / S)));
    return tiles[i * T + j];
  }
  return { group, height, tileAt, S, update, plan, tiles, stats: () => ({ hi: tiles.filter(t => t.gHi).length, tex: tiles.filter(t => t.state === 2).length, suelo: tiles.filter(t => t.gstate === 2).length, aceras: tiles.filter(t => t.walkGrp).length }) };
}
