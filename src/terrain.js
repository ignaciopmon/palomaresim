import * as THREE from 'three';
import { freeAfterUpload } from './stream.js';
const DATA = new URLSearchParams(location.search).get('d') || 'data';   // carpeta de datos (?d=data_full para el pueblo completo)

// Terreno real: MDT05 del IGN remuestreado a malla de 4 m + ortofoto PNOA.
function detailTex(draw, size, aniso) {
  const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; return t;
}
const rnd = (() => { let s = 12345; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
function speckle(g, n, size, a) { for (let i = 0; i < n; i++) { const v = rnd() * 255 | 0; g.fillStyle = `rgba(${v},${v},${v},${a})`; g.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2, 1 + rnd() * 2); } }
// adoquín de granito gris del casco (módulo de 2 m)
function drawCobble(g, S) {
  g.fillStyle = '#4b4b4d'; g.fillRect(0, 0, S, S);
  const rows = 16, h = S / rows, w = S / 10;
  for (let r = 0; r < rows; r++) for (let c = -1; c < 10; c++) {
    const v = 92 + rnd() * 34 | 0; g.fillStyle = `rgb(${v},${v},${v + 3})`;
    g.fillRect(c * w + (r % 2) * w / 2 + 1.5, r * h + 1.5, w - 3, h - 3);
  }
  speckle(g, 9000, S, 0.06);
}
function drawAsphalt(g, S) { g.fillStyle = '#56575a'; g.fillRect(0, 0, S, S); speckle(g, 30000, S, 0.10); }
// baldosa hidráulica gris de las aceras (módulo de 1.6 m, losas de 40 cm)
function drawPaving(g, S) {
  g.fillStyle = '#8d8a84'; g.fillRect(0, 0, S, S);
  const n = 4, w = S / n;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const v = 176 + rnd() * 22 | 0; g.fillStyle = `rgb(${v},${v - 3},${v - 9})`; g.fillRect(c * w + 1.5, r * w + 1.5, w - 3, w - 3); }
  speckle(g, 9000, S, 0.05);
}
// texturas neutras (media ≈ 0.5) que se MULTIPLICAN por la ortofoto: dan nitidez sin perder el dibujo real
function drawGrain(g, S) { g.fillStyle = '#808080'; g.fillRect(0, 0, S, S); speckle(g, 90000, S, 0.34); }
function drawSlabs(g, S) {           // losas de plaza de 60 cm con junta
  g.fillStyle = '#6a6a6a'; g.fillRect(0, 0, S, S);
  const n = 4, w = S / n;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const v = 122 + rnd() * 18 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(c * w + 2, r * w + 2, w - 4, w - 4); }
  speckle(g, 12000, S, 0.08);
}
function drawMask(town, x0, zN, S, px) {
  const c = document.createElement('canvas'); c.width = c.height = px; const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, px, px);
  const k = px / S;
  const fill = (polys, color) => {
    g.fillStyle = color;
    for (const pl of polys || []) {
      g.beginPath();
      for (const ring of [pl.p, ...(pl.h || [])]) { ring.forEach((p, i) => i ? g.lineTo((p[0] - x0) * k, (p[1] - zN) * k) : g.moveTo((p[0] - x0) * k, (p[1] - zN) * k)); g.closePath(); }
      g.fill('evenodd');
    }
  };
  // clases: acera = verde, plaza = amarillo, calzada = rojo, piscina = azul
  fill(town.sidewalks, '#0f0');
  fill((town.areas || []).filter(a => a.k === 'plaza' || a.k === 'playground'), '#ff0');
  fill(town.roadway, '#f00'); fill(town.pools, '#00f');
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
}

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

  const group = new THREE.Group();
  const loader = new THREE.TextureLoader();
  const T = meta.tiles, S = meta.tile, seg = S / cell;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const cobble = detailTex(drawCobble, 512, aniso), asphalt = detailTex(drawAsphalt, 512, aniso), paving = detailTex(drawPaving, 512, aniso), grain = detailTex(drawGrain, 512, aniso), slabs = detailTex(drawSlabs, 512, aniso);
  const prep = t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t; };

  // Mapa grande: una vista general de baja resolución cubre todo; el detalle (ortofoto a 25 cm, máscaras)
  // se carga solo en las teselas cercanas al jugador y se libera al alejarse.
  const stream = !!meta.overview;
  const overview = stream ? prep(await loader.loadAsync(DATA + "/overview.jpg")) : null;
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true;
  const tiles = [], timeU = { value: 0 };
  const avail = meta.avail ? new Set(meta.avail.map(t => t[0] + '_' + t[1])) : null;
  for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) {
    const x0 = -half + i * S, zN = half - (j + 1) * S;       // esquina noroeste de la tesela
    let low = blank;
    if (overview) { low = overview.clone(); low.repeat.set(1 / T, 1 / T); low.offset.set(i / T, j / T); low.needsUpdate = true; }
    const has = !avail || avail.has(i + '_' + j);          // teselas sin detalle (fuera del término): malla gruesa y solo vista general
    const sg = Math.max(8, seg >> 2), lo = {};             // malla gruesa (16 m) para todas; la fina se construye al acercarse
    runGen(tileGeometry(x0, zN, S, sg, height, cell, lo));
    freeAfterUpload(lo.g);
    const g = lo.g;
    const tile = { i, j, has, x0, zN, cx: x0 + S / 2, cz: zN + S / 2, state: 0, low, tex: null, gtex: null, mask: null, gLo: g, gHi: null, hiJob: false,
      uni: { uMask: { value: blank }, uHi: { value: 0 }, uTile: { value: new THREE.Vector3(x0, zN, S) } } };
    const mat = tile.mat = new THREE.MeshStandardMaterial({ map: low, roughness: 1, metalness: 0 });
    tile.roofMat = new THREE.MeshStandardMaterial({ map: low, roughness: .95 });
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, tile.uni, { uTime: timeU, uCobble: { value: cobble }, uAsphalt: { value: asphalt }, uPaving: { value: paving }, uGrain: { value: grain }, uSlabs: { value: slabs } });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vTileUv;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvTileUv = uv;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uMask,uCobble,uAsphalt,uPaving,uGrain,uSlabs; uniform vec3 uTile; uniform float uHi, uTime; varying vec2 vTileUv;')
        .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 mk = texture2D(uMask, vTileUv).rgb * uHi;
          vec2 w = vec2(uTile.x + vTileUv.x * uTile.z, uTile.y + (1.0 - vTileUv.y) * uTile.z);   // metros locales (x,z)
          float core = 1.0 - smoothstep(170.0, 230.0, length(w - vec2(30.0, 10.0)));        // casco: adoquín; fuera: asfalto
          float fr = smoothstep(.35, .65, mk.r), fg = smoothstep(.35, .65, mk.g);
          float fPlaza = fr * fg, fRoad = fr * (1.0 - fg), fSide = fg * (1.0 - fr);
          // El color es SIEMPRE el de la ortofoto real (marcas viales, pasos de cebra, pavimentos);
          // las texturas solo añaden el despiece fino (media ≈ 1) para que de cerca no se vea borroso.
          vec3 ortho = diffuseColor.rgb;
          vec3 cob = texture2D(uCobble, w / 2.0).rgb / 0.40, asp = texture2D(uAsphalt, w / 3.0).rgb / 0.34;
          vec3 pav = texture2D(uPaving, w / 1.6).rgb / 0.70, slb = texture2D(uSlabs, w / 2.4).rgb * 2.0;
          float gr = (0.5 + texture2D(uGrain, w / 1.7).r) * (0.8 + 0.4 * texture2D(uGrain, w / 9.0).g);
          vec3 det = vec3(gr);
          det = mix(det, slb, fPlaza);
          det = mix(det, mix(vec3(1.0), pav, 0.75), fSide);
          det = mix(det, mix(asp, mix(vec3(1.0), cob, 0.8), core), fRoad);
          diffuseColor.rgb = ortho * clamp(det, 0.45, 1.7);
          // piscinas: agua con ondas y cáusticas en movimiento sobre el azul del vaso
          float fPool = smoothstep(.35, .65, mk.b);
          if (fPool > 0.01) {
            vec2 q = w * 1.6;
            float c1 = sin(q.x * 1.7 + uTime * 1.3 + sin(q.y * 1.1 + uTime * 0.7) * 1.4);
            float c2 = sin(q.y * 2.1 - uTime * 1.1 + sin(q.x * 0.9 - uTime * 0.5) * 1.6);
            float ca = pow(max(0.0, 1.0 - abs(c1 + c2) * 0.55), 3.0);
            vec3 water = mix(vec3(.10,.42,.60), vec3(.20,.62,.74), 0.5 + 0.5 * sin(q.x * 0.35 + q.y * 0.27 + uTime * 0.4)) + ca * vec3(.35,.45,.45);
            diffuseColor.rgb = mix(diffuseColor.rgb, water, fPool);
          }
        }`);
    };
    const m = tile.mesh = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    group.add(m); tiles.push(tile);
  }

  function ensure(t) {
    if (t.state || !t.has) return; t.state = 1;
    const done = g => {
      if (t.state !== 1) { g.dispose(); return; }
      t.gtex = t.tex = g; t.mat.map = g; t.roofMat.map = g;
      if (town?.roadway) { t.mask = drawMask(town, t.x0, t.zN, S, stream ? 1024 : 2048); t.uni.uMask.value = t.mask; t.uni.uHi.value = 1; }
      t.state = 2;
    };
    // ortofoto real sin vehículos (tools/clean_ortho.py); si no existe, la original
    const gtex = prep(loader.load(`${DATA}/ground_${t.i}_${t.j}.jpg`, () => done(gtex), undefined, () => { const o = prep(loader.load(`${DATA}/ortho_${t.i}_${t.j}.jpg`, () => done(o), undefined, () => { t.state = 0; t.has = false; })); }));
  }
  function release(t) {
    if (t.state !== 2) return;
    t.mat.map = t.low; t.roofMat.map = t.low; t.uni.uMask.value = blank; t.uni.uHi.value = 0;
    t.gtex?.dispose(); t.mask?.dispose(); t.gtex = t.tex = t.mask = null; t.state = 0;
  }
  // malla fina de la tesela (4 m): por trozos con el gestor de carga, o de golpe sin él
  const job = opt.stream;
  function wantHi(t, d) {
    if (t.gHi || !t.has) return;
    const out = {}, gen = function* () { yield* tileGeometry(t.x0, t.zN, S, seg, height, cell, out); t.gHi = out.g; freeAfterUpload(t.gHi); t.mesh.geometry = t.gHi; };
    if (job) job.request('ter' + t.i + '_' + t.j, d * 0.5, gen); else runGen(gen());
  }
  function dropHi(t) {
    job?.cancel('ter' + t.i + '_' + t.j);
    if (!t.gHi) return;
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
  return { group, height, tileAt, S, update, plan, tiles, stats: () => ({ hi: tiles.filter(t => t.gHi).length, tex: tiles.filter(t => t.state === 2).length }) };
}
