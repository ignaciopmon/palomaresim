import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { loadTerrain } from './terrain.js';
import { buildBuildings } from './buildings.js';
import { makeCollider, pointInPoly } from './collide.js';
import { createPlayer } from './player.js';
import { makeStream } from './stream.js';

// módulos opcionales (se cargan si existen)
const opt = import.meta.glob('./{facades,props,hud,landmarks,tapias,traffic}.js');
const systemMods = import.meta.glob('./systems/*.js');
const load = async n => { try { return opt[`./${n}.js`] ? await opt[`./${n}.js`]() : null; } catch (e) { console.warn('módulo', n, e); return null; } };

const Q = new URLSearchParams(location.search);
const DATA = Q.get('d') || 'data';
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.62;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 4000);
scene.fog = new THREE.Fog(0xcfe0ee, 350, 2600);

// cielo y sol de Andalucía
const sky = new Sky(); sky.scale.setScalar(8000); scene.add(sky);
const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(42), THREE.MathUtils.degToRad(-140));
Object.assign(sky.material.uniforms, {});
sky.material.uniforms.sunPosition.value.copy(sunDir);
sky.material.uniforms.turbidity.value = 3; sky.material.uniforms.rayleigh.value = 1.1;
sky.material.uniforms.mieCoefficient.value = 0.004; sky.material.uniforms.mieDirectionalG.value = 0.8;
const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x9a8c70, 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
const sc = sun.shadow.camera; sc.left = sc.bottom = -110; sc.right = sc.top = 110; sc.near = 1; sc.far = 600;
scene.add(sun, sun.target);

// perfil de arranque: tiempo y heap por fase (window.__phases); ?prof=1 fuerza GC entre fases (Chromium con --js-flags=--expose-gc)
const PH = window.__phases = []; let phT = performance.now(); const T0 = performance.now();
const loadEl = document.getElementById('load'), barEl = document.getElementById('load-bar'), msgEl = document.getElementById('load-msg');
const STEPS = ['datos', 'modulos', 'terreno', 'edificios', 'props', 'hitos', 'tapias', 'aparcados', 'colision', 'jugador', 'hud', 'sistemas', 'entorno'];
const WEIGHT = [5, 3, 4, 2, 25, 9, 8, 3, 1, 2, 2, 26, 10];     // reparto aproximado del tiempo de carga (%)
const ACC = WEIGHT.map((w, i) => WEIGHT.slice(0, i + 1).reduce((a, b) => a + b, 0));
const LABEL = { datos: 'Datos del pueblo', modulos: 'Código', terreno: 'Terreno y ortofoto', edificios: 'Edificios', props: 'Árboles y mobiliario', hitos: 'Monumentos', tapias: 'Tapias y azulejos', aparcados: 'Coches aparcados', colision: 'Colisiones', jugador: 'Jugador', hud: 'Mapa', sistemas: 'Vecinos, tráfico y misiones', entorno: 'Calles cercanas' };
const tick = () => new Promise(r => setTimeout(r, 0));          // deja pintar la pantalla de carga entre fases
const phase = async name => {
  if (Q.get('prof') && window.gc) window.gc();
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
  const json = async (f, opt) => { try { const r = await fetch(DATA + '/' + f); if (!r.ok) throw new Error(r.status); return await r.json(); } catch (e) { if (opt) return null; throw e; } };
  const [town, roofKinds, lidar, realTrees] = await Promise.all([json('town.json'), json('roofs.json', 1), json('heights.json', 1), json('trees.json', 1)]);
  if (realTrees) town.realTrees = realTrees;
  await phase('datos');
  const [facades, props, hudMod, lm] = await Promise.all([load('facades'), load('props'), load('hud'), load('landmarks')]);
  const [tapiasMod, trafficMod] = await Promise.all([load('tapias'), load('traffic')]);
  await phase('modulos');
  const terrain = await loadTerrain(town.meta, renderer, town, { stream });
  scene.add(terrain.group);
  await phase('terreno');
  const blds = buildBuildings(town, terrain, facades?.wallMaterial, lm?.LANDMARK_IDS, roofKinds, lidar, { stream });
  scene.add(blds.group);
  await phase('edificios');
  if (props?.buildProps) { try { scene.add(props.buildProps(town, terrain.height, { stream })); } catch (e) { console.warn(e); } }
  await phase('props');
  let lmSegs = [];
  if (lm?.buildLandmarks) { try { const g = lm.buildLandmarks(town, terrain.height); scene.add(g); lmSegs = g.userData.segs || []; } catch (e) { console.warn(e); } }
  await phase('hitos');
  const segs = blds.segs.concat(lmSegs);
  let tapiasUpd = null, parkedUpd = null;
  if (tapiasMod?.buildTapias) { try { const t = tapiasMod.buildTapias(town, terrain.height, { stream }); tapiasUpd = t.update; scene.add(t.group); if (t.segs) segs.push(...t.segs); } catch (e) { console.warn(e); } }
  await phase('tapias');
  if (trafficMod?.buildParked) { try { const t = trafficMod.buildParked(town, terrain.height, undefined, { x: +(Q.get('x') ?? 20), z: +(Q.get('z') ?? 18), r: 38 }); parkedUpd = t.update; scene.add(t.group); if (t.segs) segs.push(...t.segs); } catch (e) { console.warn(e); } }
  await phase('aparcados');
  const collider = makeCollider(segs);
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
  const ctx = { stream, blds, THREE, scene, camera, renderer, canvas, town, terrain, player, collider, hud, sun, hemi, sky, sunDir, props, query: Q };
  const systems = [];
  const sysList = Object.entries(systemMods);
  for (const [si, [path, imp]] of sysList.entries()) {
    const name = path.match(/([^/]+)\.js$/)[1];
    if (barEl) barEl.style.width = Math.round((ACC[10] + WEIGHT[11] * si / sysList.length) / ACC[ACC.length - 1] * 100) + '%';
    if (msgEl) msgEl.textContent = LABEL.sistemas + ' (' + name + ')…';
    try { const m = await imp(); const sys = m.init ? await m.init(ctx) : null; if (sys) { systems.push(sys); ctx[name] = sys; } } catch (e) { console.warn('sistema', path, e); }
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
  plan(camera.position.x, camera.position.z, true); parkedUpd?.(camera.position.x, camera.position.z);
  stream.flush(+(Q.get('flushms') ?? 6000), 250);
  await phase('entorno');
  PH.push({ name: 'total', ms: Math.round(performance.now() - T0), heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0 });
  loadEl?.remove();

  let frameN = 0;
  const clock = new THREE.Clock(); let fps = 60;
  // un fotograma completo; las pruebas automáticas lo llaman con dt fijo (window.__game.step)
  function frame(dt, draw = true) {
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
    player.update(dt);
    if (carStart && frameN < 12) { frameN++; const c = player.state.car; if (player.state.mode === 'pie' && Math.abs(c.speed) < 0.05) { c.x = carStart.x; c.z = carStart.z; c.heading = carStart.heading; c.yawRate = 0; } }   // que nada lo gire antes de empezar
    if (freeCam) placeFreeCam();
    terrain.update(camera.position.x, camera.position.z, dt);   // el detalle se carga alrededor de la cámara
    plT += dt; plan(camera.position.x, camera.position.z);
    stream.pump(BUDGET);
    parkedUpd?.(camera.position.x, camera.position.z);       // coches aparcados cercanos (y los que mueve la física)
    const s = player.state, y = terrain.height(s.x, s.z);
    sun.target.position.set(s.x, y, s.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 300);
    props?.updateProps?.(dt, camera);
    for (const sys of systems) { try { sys.update?.(dt); } catch (e) { if (!sys._err) { sys._err = 1; console.warn(e); } } }
    hud?.update({ x: s.x, z: s.z, heading: s.camYaw, speed: s.speed, mode: s.mode, fps });
    if (!draw) return;
    if (ctx.renderFrame) ctx.renderFrame(dt); else renderer.render(scene, camera);   // un sistema puede sustituir el render (postprocesado)
  }
  G.step = frame;
  renderer.setAnimationLoop(() => frame(Math.min(clock.getDelta(), 0.05)));
}
start().catch(e => { console.error(e); if (msgEl) msgEl.textContent = 'Error: ' + e.message; else if (loadEl) loadEl.textContent = 'Error: ' + e.message; });
