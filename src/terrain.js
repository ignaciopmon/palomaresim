import * as THREE from 'three';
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

export async function loadTerrain(meta, renderer, town) {
  const buf = await (await fetch(DATA + '/heights.bin')).arrayBuffer();
  const h = new Float32Array(buf);
  const n = meta.grid, cell = meta.cell, half = meta.half;

  function height(x, z) {
    let fx = (x + half) / cell, fz = (z + half) / cell;
    fx = Math.min(Math.max(fx, 0), n - 1.001); fz = Math.min(Math.max(fz, 0), n - 1.001);
    const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * n + i;
    return h[o] * (1 - a) * (1 - b) + h[o + 1] * a * (1 - b) + h[o + n] * (1 - a) * b + h[o + n + 1] * a * b;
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
    const sg = has ? seg : Math.max(8, seg >> 2);
    const g = new THREE.PlaneGeometry(S, S, sg, sg);
    const pos = g.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const x = x0 + S / 2 + pos.getX(k), z = zN + S / 2 - pos.getY(k);
      pos.setXYZ(k, x, height(x, z), z);
    }
    g.computeVertexNormals();
    const tile = { i, j, has, x0, zN, cx: x0 + S / 2, cz: zN + S / 2, state: 0, low, tex: null, gtex: null, mask: null,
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
    const m = new THREE.Mesh(g, mat);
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
  let acc = 1;
  function update(x, z, dt = 1) {
    timeU.value += Math.min(dt, 0.1);
    if ((acc += dt) < 0.4) return; acc = 0;
    for (const t of tiles) {
      const d = Math.hypot(Math.max(Math.abs(x - t.cx) - S / 2, 0), Math.max(Math.abs(z - t.cz) - S / 2, 0));   // distancia al borde de la tesela
      if (!stream || d < 260) ensure(t); else if (d > 520) release(t);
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
  skirt.rotation.x = -Math.PI / 2; skirt.position.y = hMin - 30;     // siempre por debajo del terreno real
  group.add(skirt);

  // tesela que cubre un punto (para texturizar tejados con su ortofoto)
  function tileAt(x, z) {
    const i = Math.min(T - 1, Math.max(0, Math.floor((x + half) / S)));
    const j = Math.min(T - 1, Math.max(0, Math.floor((half - z) / S)));
    return tiles[i * T + j];
  }
  return { group, height, tileAt, S, update, tiles };
}
