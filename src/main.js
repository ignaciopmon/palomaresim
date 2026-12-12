import * as THREE from 'three';
import { integrarOlivares } from './olivar.js';
import { integrarCatastro } from './catastro.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { loadTerrain } from './terrain.js';
import { buildBuildings } from './buildings.js';
import { makeCollider, pointInPoly } from './collide.js';
import { createPlayer } from './player.js';
import { makeStream } from './stream.js';
import { LOD, setLodQuality } from './lod.js';
import { completeParks } from './parks.js';
import { streetIndex, streetCrossings } from './street-space.js';

// módulos opcionales (se cargan si existen)
const opt = import.meta.glob('./{props,hud,landmarks,tapias}.js');
// facades y traffic ya van en el fichero principal (los importan buildings.js y player.js): sin import dinámico
for (const [k, m] of Object.entries(import.meta.glob('./{facades,traffic}.js', { eager: true }))) opt[k] = async () => m;
const systemMods = import.meta.glob('./systems/*.js');
const load = async n => { try { return opt[`./${n}.js`] ? await opt[`./${n}.js`]() : null; } catch (e) { console.warn('módulo', n, e); return null; } };

const Q = new URLSearchParams(location.search);
const DATA = Q.get('d') || 'data';
const canvas = document.getElementById('c');
// error de arranque visible en la pantalla de carga (WebGL2 ausente, datos que no llegan…)
function fatal(title, detail) {
  const box = document.querySelector('#load .box') || document.body;
  box.innerHTML = '';
  const h = document.createElement('div'); h.textContent = title; h.style.cssText = 'font-weight:600;margin-bottom:12px';
  const d = document.createElement('div'); d.textContent = detail; d.style.cssText = 'font-size:14px;color:#5a6a8f;letter-spacing:0;line-height:1.45';
  const b = document.createElement('button'); b.textContent = 'Reintentar'; b.onclick = () => location.reload();
  b.style.cssText = 'margin-top:16px;font:14px system-ui;padding:6px 16px;border-radius:6px;border:1px solid #1d3f8f;background:#fff;color:#1d3f8f;cursor:pointer';
  box.append(h, d, b);
}
// calidad gráfica elegida (tecla G, guardada) o detectada en una partida anterior: «baja» aligera también la construcción
const QUALITY = (() => { const q = Q.get('calidad') || (() => { try { return localStorage.getItem('palomaresim.calidad'); } catch { return null; } })(); return ['alta', 'media', 'baja'].includes(q) ? q : 'media'; })();
const LOW = QUALITY === 'baja';
setLodQuality(QUALITY);            // distancias de detalle (src/lod.js): las usan la construcción y los sistemas
if (LOW && !Q.has('relieve')) Q.set('relieve', '0');          // sin relieve 3D de fachadas (el sistema facade3d lo lee de ctx.query)
let renderer;
try {
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('webgl2');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !LOW, powerPreference: 'high-performance' });
} catch (e) {
  fatal('Este navegador no puede mostrar el juego', 'Hace falta WebGL 2 (Chrome, Edge, Firefox o Safari recientes, con la aceleración por hardware activada). Comprueba en chrome://gpu o about:support que WebGL 2 está disponible y actualiza los controladores de la tarjeta gráfica.');
  throw e;
}
renderer.setPixelRatio(QUALITY === 'alta' ? Math.min(devicePixelRatio, 1.5) : LOW ? 0.75 : 1);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.62;

const scene = new THREE.Scene();
// El origen del pueblo es fijo. Cada objeto móvil sigue actualizando su matriz.
scene.matrixAutoUpdate = false;
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 4000);
scene.fog = new THREE.Fog(0xcfe0ee, 350, 2600);

// cielo y sol de Andalucía
const sky = new Sky(); sky.scale.setScalar(8000); scene.add(sky);
// Sky escribe en el plano lejano sin modificar la profundidad. Al dibujarlo
// tras los opacos se evita calcular la atmósfera detrás de cada pared.
sky.renderOrder = 100;
const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(42), THREE.MathUtils.degToRad(-140));
Object.assign(sky.material.uniforms, {});
sky.material.uniforms.sunPosition.value.copy(sunDir);
sky.material.uniforms.turbidity.value = 3; sky.material.uniforms.rayleigh.value = 1.1;
sky.material.uniforms.mieCoefficient.value = 0.004; sky.material.uniforms.mieDirectionalG.value = 0.8;
const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x9a8c70, 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
sun.castShadow = true; sun.shadow.mapSize.setScalar(LOW ? 1024 : QUALITY === 'alta' ? 4096 : 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
const sc = sun.shadow.camera; sc.left = sc.bottom = -110; sc.right = sc.top = 110; sc.near = 1; sc.far = 600;
scene.add(sun, sun.target);

// perfil de arranque: tiempo y heap por fase (window.__phases); ?prof=1 fuerza GC entre fases (Chromium con --js-flags=--expose-gc)
const PH = window.__phases = []; let phT = performance.now(); const T0 = performance.now();
const loadEl = document.getElementById('load'), barEl = document.getElementById('load-bar'), msgEl = document.getElementById('load-msg');
const STEPS = ['datos', 'modulos', 'terreno', 'edificios', 'tapias', 'hitos', 'props', 'aparcados', 'colision', 'jugador', 'hud', 'sistemas', 'entorno'];
const WEIGHT = [5, 3, 4, 2, 8, 9, 25, 3, 1, 2, 2, 26, 10];     // reparto aproximado del tiempo de carga (%)
const ACC = WEIGHT.map((w, i) => WEIGHT.slice(0, i + 1).reduce((a, b) => a + b, 0));
const LABEL = { datos: 'Datos del pueblo', modulos: 'Código', terreno: 'Terreno y ortofoto', edificios: 'Edificios', props: 'Árboles y mobiliario', hitos: 'Monumentos', tapias: 'Tapias y azulejos', aparcados: 'Coches aparcados', colision: 'Colisiones', jugador: 'Jugador', hud: 'Mapa', sistemas: 'Vecinos, tráfico y misiones', entorno: 'Calles cercanas' };
const tick = () => new Promise(r => setTimeout(r, 0));          // deja pintar la pantalla de carga entre fases
const PERF = Q.has('perf') || Q.has('prof');
performance.mark('carga:inicio');
const phase = async name => {
  if (Q.get('prof') && window.gc) window.gc();
  performance.mark('carga:' + name); try { performance.measure('fase:' + name, { start: phT, end: performance.now() }); } catch { }
  const t = performance.now(); PH.push({ name, ms: Math.round(t - phT), heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0 });
  const k = STEPS.indexOf(name), nxt = STEPS[k + 1];
  if (k >= 0 && barEl) { barEl.style.width = Math.round(ACC[k] / ACC[ACC.length - 1] * 100) + '%'; if (msgEl && nxt) msgEl.textContent = LABEL[nxt] + '…'; }
  await tick(); phT = performance.now();
};
// construcción perezosa por celdas alrededor de la cámara, con presupuesto por fotograma
const stream = makeStream();
window.__stream = stream;
const BUDGET = +(Q.get('budget') ?? 4);       // ms de construcción por fotograma

async function start() {
  if (msgEl) msgEl.textContent = LABEL.datos + '…';
  // descarga con progreso real (bytes recibidos) para el fichero grande; los opcionales pueden faltar
  const json = async (f, opt, onBytes) => {
    try {
      const r = await fetch(DATA + '/' + f);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (!onBytes || !r.body) return await r.json();
      const rd = r.body.getReader(), parts = []; let n = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onBytes(n); }
      const all = new Uint8Array(n); let o = 0; for (const v of parts) { all.set(v, o); o += v.length; }
      return JSON.parse(new TextDecoder().decode(all));
    } catch (e) {
      if (opt) { console.info('dato opcional ausente:', f, e.message); return null; }
      const err = new Error(`no se pudo cargar ${DATA}/${f} (${e.message})`); err.dataFile = f; throw err;
    }
  };
  const TOWN_MB = 6.7;                                       // tamaño aproximado de town.json sin comprimir
  const onTown = n => { if (barEl) barEl.style.width = Math.min(WEIGHT[0], n / (TOWN_MB * 1048576) * WEIGHT[0]) / ACC[ACC.length - 1] * 100 + '%'; if (msgEl) msgEl.textContent = `${LABEL.datos}… ${(n / 1048576).toFixed(1)} MB`; };
  const [town, roofKinds, lidar, baseTrees, olivares, catalogo] = await Promise.all([
    json('town.json', 0, onTown), json('roofs.json', 1), json('heights.json', 1),
    json('trees.json', 1), json('olivar.json', 1), json('catastro.json', 1)
  ]);
  integrarCatastro(town,catalogo,lidar,roofKinds);
  const realTrees=integrarOlivares(baseTrees,olivares);
  if (realTrees) {
    // PNOA-MA, San Sebastián. La detección alta entre las dos cocheras
    // corresponde al edificio con placas solares. Mantener el resto de copas.
    // También se detectó una copa sobre el borde de la sucursal de Coria.
    // La foto de esquina y la ortofoto muestran la acera libre en ese punto.
    town.realTrees = realTrees.filter(([x,z,r,h])=>!(r===2.94 && h===7 &&
      ((x===9.5 && z===107.5) || (x===-133.5 && z===117.5))));
  }
  // solo Palomares: lo que cae fuera del término municipal no se construye ni sale en el mapa (?todo=1 lo deja)
  if (!Q.has('todo')) { try { const muni = await json('muni.json', 1); if (muni) (await import('./termino.js')).soloTermino(town, muni); } catch (e) { console.warn('término municipal:', e); } }
  completeParks(town);
  const streets = streetIndex(town);
  town.crossings = streetCrossings(town, streets);
  await phase('datos');
  const [facades, props, hudMod, lm] = await Promise.all([load('facades'), load('props'), load('hud'), load('landmarks')]);
  const [tapiasMod, trafficMod] = await Promise.all([load('tapias'), load('traffic')]);
  await phase('modulos');
  const terrain = await loadTerrain(town.meta, renderer, town, { stream });
  scene.add(terrain.group);
  // Three ya ha actualizado las matrices, pero todavía no ha creado la lista
  // de dibujo. También cubre cambios bruscos de cámara y el primer fotograma.
  let street, landmarks, blds;
  scene.onBeforeRender = (_renderer, _scene, cam) => {
    if (cam !== camera) return;
    const frustum = terrain.cull(cam);
    // Los edificios a espaldas de la cámara todavía pueden dar sombra.
    // Conservarlos en esos fotogramas si los alcanza el encuadre del sol.
    const shadow = renderer.shadowMap;
    let light = null;
    if (shadow.enabled && (shadow.autoUpdate || shadow.needsUpdate) && sun.castShadow) {
      sun.shadow.updateMatrices(sun);
      light = sun.shadow.getFrustum();
    }
    blds?.cull(frustum,light);
    street?.cullTrees?.(frustum,light);
    parkedView?.cull?.(frustum,light);
    street?.updateStreet?.(cam.position.x, cam.position.z);
    landmarks?.updateLOD?.(cam,frustum,light);
  };
  await phase('terreno');
  blds = buildBuildings(town, terrain, facades?.wallMaterial, lm?.LANDMARK_IDS, roofKinds, lidar, { stream });
  scene.add(blds.group);
  await phase('edificios');
  // Conocer la altura y el retranqueo reales de los cerramientos al podar copas.
  let fences, parkedView = null;
  try { fences = tapiasMod?.buildTapias?.(town, terrain.height, { stream, lod: LOD, streets, msaa:renderer.getContext().getContextAttributes()?.antialias }); }
  catch (e) { console.warn(e); }
  const tapiasUpd = fences?.update;
  await phase('tapias');
  if (lm?.buildLandmarks) { try {
    const g = lm.buildLandmarks(town, terrain.height, terrain.hTri);
    scene.add(g); landmarks = g.userData;
  } catch (e) { console.warn(e); } }
  await phase('hitos');
  if (props?.buildProps) { try {
    const g = props.buildProps(town, terrain.height, { stream, streets, walls:fences?.segs, exclusiones:landmarks?.exclusiones });
    scene.add(g); street = g.userData;
  } catch (e) { console.warn(e); } }
  await phase('props');
  const segs = blds.segs.concat(landmarks?.segs || [],fences?.segs || []);
  if (fences) scene.add(fences.group);
  terrain.indexWalls(segs);
  if (trafficMod?.buildParked) { try { const t = trafficMod.buildParked(town, terrain.height, undefined, { x: +(Q.get('x') ?? 20), z: +(Q.get('z') ?? 18), r: 38 }, { lod: LOD, gates: fences?.segs }); parkedView = t; scene.add(t.group); if (t.segs) segs.push(...t.segs); } catch (e) { console.warn(e); } }
  await phase('aparcados');
  const collider = makeCollider(segs);
  for (const [x,z,r] of landmarks?.troncos || []) collider.addCircle(x,z,r,{kind:'tronco'},Infinity);
  await phase('colision');

  // punto de inicio: Plaza de Andalucía, frente al Ayuntamiento (fuera de edificios)
  const solid = [];
  for (const b of town.buildings) for (const p of b.parts) if (p.f > 0 && p.p.length > 2) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of p.p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; } solid.push([x0, x1, z0, z1, p.p]); }
  const free = (x, z) => !solid.some(s => x >= s[0] && x <= s[1] && z >= s[2] && z <= s[3] && pointInPoly(x, z, s[4]));
  let spawn = { x: +(Q.get('x') ?? 20), z: +(Q.get('z') ?? 18), heading: +(Q.get('h') ?? 0) };
  for (let r = 0; r < 60 && !free(spawn.x, spawn.z); r += 2) for (let a = 0; a < 6.28; a += 0.4) {
    const x = spawn.x + Math.cos(a) * r, z = spawn.z + Math.sin(a) * r; if (free(x, z)) { spawn.x = x; spawn.z = z; break; }
  }
  solid.length = 0;
  spawn.town = town;
  // coche inicial: junto al bordillo más cercano, alineado con la calle y con hueco para salir
  let carStart = null;
  try { const cs = trafficMod?.curbSpot?.(town, spawn.x, spawn.z, collider); if (cs) carStart = { x: cs.x - Math.cos(cs.heading) * 1.1, z: cs.z - Math.sin(cs.heading) * 1.1, heading: cs.heading }; } catch (e) { console.warn(e); }
  if (carStart) spawn.car = carStart;          // para dejar el coche junto al bordillo más cercano desde el primer instante
  const player = createPlayer(scene, camera, canvas, terrain, collider, spawn);
  await phase('jugador');
  if (Q.get('pitch')) player.state.camPitch = +Q.get('pitch');
  if (Q.get('dist')) player.state.camDist = +Q.get('dist');
  const hud = hudMod?.createHud ? hudMod.createHud(town) : null;
  await phase('hud');

  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener('resize', resize); resize();
  // sistemas de juego enchufables: cada src/systems/*.js exporta init(ctx) → { update(dt)? }
  // ctx.lod: distancias de detalle de la calidad ACTUAL (cambian con la tecla G o el autoajuste); ctx.calidad igual
  const ctx = { streets, numberPlates: fences?.numberPlates, gateAddresses: fences?.gateAddresses, quality: QUALITY, get calidad() { return LOD.calidad; }, lod: LOD, stream, blds, THREE, scene, camera, renderer, canvas, town, terrain, player, collider, hud, sun, hemi, sky, sunDir, props, query: Q };
  const systems = [];
  const sysList = Object.entries(systemMods);
  for (const [si, [path, imp]] of sysList.entries()) {
    const name = path.match(/([^/]+)\.js$/)[1];
    if (barEl) barEl.style.width = Math.round((ACC[10] + WEIGHT[11] * si / sysList.length) / ACC[ACC.length - 1] * 100) + '%';
    if (msgEl) msgEl.textContent = LABEL.sistemas + ' (' + name + ')…';
    try { const m = await imp(); const sys = m.init ? await m.init(ctx) : null; if (sys) { sys._name = name; systems.push(sys); ctx[name] = sys; } } catch (e) { console.warn('sistema', path, e); }
    if (Q.get('prof') && window.gc) window.gc();
    PH.push({ name: 'sys:' + name, ms: Math.round(performance.now() - phT), heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0 }); await tick(); phT = performance.now();
  }
  await phase('sistemas');

  // ?cam=x,altura,z,tx,talt,tz → cámara libre fija (capturas y depuración)
  let freeCam = Q.get('cam')?.split(',').map(Number);
  const placeFreeCam = () => { camera.position.set(freeCam[0], terrain.height(freeCam[0], freeCam[2]) + freeCam[1], freeCam[2]); camera.lookAt(freeCam[3], terrain.height(freeCam[3], freeCam[5]) + freeCam[4], freeCam[5]); };
  // ---- carga perezosa: cada gestor pide/libera sus celdas según la posición de la cámara
  let plx = 1e9, plz = 1e9, plT = 0;
  const plan = (x, z, force) => {
    if (!force && (x - plx) ** 2 + (z - plz) ** 2 < 36 && plT < 0.5) return;
    plx = x; plz = z; plT = 0;
    terrain.plan?.(x, z); blds.update(x, z); tapiasUpd?.(x, z); props?.planProps?.(x, z); ctx.facade3d?.plan?.(x, z);
  };
  const stats = () => ({ pending: stream.pending, ...stream.stats, blds: blds.stats?.(), terrain: terrain.stats?.(), facade: ctx.facade3d?.stats?.built, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0, geoms: renderer.info.memory.geometries, textures: renderer.info.memory.textures });
  stream.statsAll = stats;
  const G = window.__game = { town, player, terrain, scene, camera, renderer, ctx, systems, plan, stream, get freeCam() { return freeCam; }, set freeCam(v) { freeCam = v; } };
  // primer fotograma: lo cercano (≲ 250 m) se construye ya; lo demás llega en segundo plano
  player.update(0); if (freeCam) placeFreeCam();
  plan(camera.position.x, camera.position.z, true); parkedView?.update(camera.position.x, camera.position.z);
  // Cargar primero el entorno inmediato. El resto de celdas ya está en la
  // cola por distancia y se termina durante el juego con el presupuesto de pump.
  stream.flush(+(Q.get('flushms') ?? (QUALITY === 'alta' ? 4800 : 3400)), 250);
  // precalentado de shaders: se compilan ya los programas de todo lo que hay en la escena (también lo que aún
  // está oculto por distancia), para que acercarse a algo nuevo no dé un tirón de compilación en pleno juego
  // (en navegadores automatizados solo con ?precompilar=1: con WebGL por software tarda ~10 s y las pruebas miden la carga)
  if (renderer.compileAsync && (Q.has('precompilar') || !navigator.webdriver)) try {
    const t = performance.now(), hid = []; scene.traverse(o => { if (!o.visible) { hid.push(o); o.visible = true; } });
    let p; try { p = renderer.compileAsync(scene, camera); } finally { for (const o of hid) o.visible = false; }
    await Promise.race([p, new Promise(r => setTimeout(r, 8000))]);
    PH.push({ name: 'shaders', ms: Math.round(performance.now() - t), heap: 0, programs: renderer.info.programs?.length });
  } catch (e) { console.warn('precompilación', e); }
  await phase('entorno');
  PH.push({ name: 'total', ms: Math.round(performance.now() - T0), heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0 });
  if (PERF) {                                               // ?perf=1 → resumen de la carga en consola
    console.info(`[perf] carga completa en ${(PH[PH.length - 1].ms / 1000).toFixed(1)} s · calidad ${QUALITY}`);
    console.table(PH.map(p => ({ fase: p.name, ms: p.ms, heapMB: p.heap })));
  }
  loadEl?.remove();

  let frameN = 0;
  const clock = new THREE.Clock(); let fps = 60;
  // medidas de CPU por fotograma (window.__game.perf): ms medios por sistema (media móvil), carga diferida por
  // fotograma (máximo y fotogramas de más de 8 ms) y fotograma completo. perf.reset() pone a cero.
  const perf = G.perf = {
    ms: {}, max: {}, pumpMax: 0, pumpOver8: 0, frames: 0, frameMax: 0, frameOver33: 0,
    sys(name, t) { const n = performance.now(), d = n - t; this.ms[name] = (this.ms[name] ?? d) * 0.97 + d * 0.03; if (d > (this.max[name] || 0)) this.max[name] = d; return n; },
    pump(d) { if (d > this.pumpMax) this.pumpMax = d; if (d > 8) this.pumpOver8++; },
    frame(d) { this.frames++; if (d > this.frameMax) this.frameMax = d; if (d > 33) this.frameOver33++; },
    reset() { this.ms = {}; this.max = {}; this.pumpMax = this.pumpOver8 = this.frames = this.frameMax = this.frameOver33 = 0; },
  };
  // un fotograma completo; las pruebas automáticas lo llaman con dt fijo (window.__game.step)
  function frame(dt, draw = true) {
    const t0f = performance.now();
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
    player.update(dt); perf.sys('player', t0f);
    if (carStart && frameN < 12) { frameN++; const c = player.state.car; if (player.state.mode === 'pie' && Math.abs(c.speed) < 0.05) { c.x = carStart.x; c.z = carStart.z; c.heading = carStart.heading; c.yawRate = 0; } }   // que nada lo gire antes de empezar
    if (freeCam) placeFreeCam();
    terrain.update(camera.position.x, camera.position.z, dt);   // el detalle se carga alrededor de la cámara
    plT += dt; plan(camera.position.x, camera.position.z);
    const tp = performance.now(); stream.pump(BUDGET); perf.pump(performance.now() - tp);
    parkedView?.update(camera.position.x, camera.position.z);       // coches aparcados cercanos (y los que mueve la física)
    const s = player.state, y = terrain.height(s.x, s.z);
    sun.target.position.set(s.x, y, s.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 300);
    let t = performance.now();
    guard('props', () => props?.updateProps?.(dt, camera)); t = perf.sys('props', t);
    for (const sys of systems) { try { sys.update?.(dt); } catch (e) { if (!sys._err) { sys._err = 1; console.warn('sistema con error (sigue el juego):', sys._name, e); } } t = perf.sys(sys._name, t); }
    landmarks?.setHour?.(ctx.ambience?.hour ?? 12);
    guard('hud', () => hud?.update({ x: s.x, z: s.z, heading: s.camYaw, speed: s.speed, mode: s.mode, fps })); t = perf.sys('hud', t);
    if (!draw) { perf.frame(performance.now() - t0f); return; }
    if (ctx.renderFrame) { if (!guard('render', () => ctx.renderFrame(dt))) renderer.render(scene, camera); }   // un sistema puede sustituir el render (postprocesado)
    else renderer.render(scene, camera);
    perf.sys('render', t); perf.frame(performance.now() - t0f);
  }
  // una excepción en una pieza no para el bucle: aviso único en consola y se sigue con lo demás
  const warned = new Set();
  function guard(name, fn) { try { fn(); return true; } catch (e) { if (!warned.has(name)) { warned.add(name); console.warn('error en', name, '(sigue el juego):', e); } return false; } }
  G.step = frame;
  renderer.setAnimationLoop(() => frame(Math.min(clock.getDelta(), 0.05)));
}
start().catch(e => {
  console.error(e);
  if (e.dataFile) fatal('No se han podido descargar los datos del pueblo', `Falla ${e.dataFile}: ${e.message}. Comprueba la conexión y vuelve a intentarlo; si publicas el juego, revisa que la carpeta data/ se ha subido junto a index.html.`);
  else fatal('El juego no ha podido arrancar', String(e?.message || e));
});
