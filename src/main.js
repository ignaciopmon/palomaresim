import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { loadTerrain } from './terrain.js';
import { buildBuildings } from './buildings.js';
import { makeCollider, pointInPoly } from './collide.js';
import { createPlayer } from './player.js';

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

async function start() {
  const town = await (await fetch(DATA + '/town.json')).json();
  let roofKinds = null; try { roofKinds = await (await fetch(DATA + '/roofs.json')).json(); } catch { /* sin clasificación de cubiertas */ }
  let lidar = null; try { lidar = await (await fetch(DATA + '/heights.json')).json(); } catch { /* sin alturas LiDAR */ }
  try { town.realTrees = await (await fetch(DATA + '/trees.json')).json(); } catch { /* sin detección de árboles */ }
  const [facades, props, hudMod, lm] = await Promise.all([load('facades'), load('props'), load('hud'), load('landmarks')]);
  const [tapiasMod, trafficMod] = await Promise.all([load('tapias'), load('traffic')]);
  const terrain = await loadTerrain(town.meta, renderer, town);
  scene.add(terrain.group);
  const blds = buildBuildings(town, terrain, facades?.wallMaterial, lm?.LANDMARK_IDS, roofKinds, lidar);
  scene.add(blds.group);
  if (props?.buildProps) { try { scene.add(props.buildProps(town, terrain.height)); } catch (e) { console.warn(e); } }
  let lmSegs = [];
  if (lm?.buildLandmarks) { try { const g = lm.buildLandmarks(town, terrain.height); scene.add(g); lmSegs = g.userData.segs || []; } catch (e) { console.warn(e); } }
  const segs = blds.segs.concat(lmSegs);
  if (tapiasMod?.buildTapias) { try { const t = tapiasMod.buildTapias(town, terrain.height); scene.add(t.group); if (t.segs) segs.push(...t.segs); } catch (e) { console.warn(e); } }
  if (trafficMod?.buildParked) { try { const t = trafficMod.buildParked(town, terrain.height); scene.add(t.group); if (t.segs) segs.push(...t.segs); } catch (e) { console.warn(e); } }
  const collider = makeCollider(segs);

  // punto de inicio: Plaza de Andalucía, frente al Ayuntamiento (fuera de edificios)
  const solid = town.buildings.flatMap(b => b.parts.filter(p => p.f > 0).map(p => p.p));
  const free = (x, z) => !solid.some(p => pointInPoly(x, z, p));
  let spawn = { x: +(Q.get('x') ?? 20), z: +(Q.get('z') ?? 18), heading: +(Q.get('h') ?? 0) };
  for (let r = 0; r < 60 && !free(spawn.x, spawn.z); r += 2) for (let a = 0; a < 6.28; a += 0.4) {
    const x = spawn.x + Math.cos(a) * r, z = spawn.z + Math.sin(a) * r; if (free(x, z)) { spawn.x = x; spawn.z = z; break; }
  }
  spawn.town = town;          // para dejar el coche junto al bordillo más cercano desde el primer instante
  const player = createPlayer(scene, camera, canvas, terrain, collider, spawn);
  if (Q.get('pitch')) player.state.camPitch = +Q.get('pitch');
  if (Q.get('dist')) player.state.camDist = +Q.get('dist');
  const hud = hudMod?.createHud ? hudMod.createHud(town) : null;
  document.getElementById('load').remove();

  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener('resize', resize); resize();
  // sistemas de juego enchufables: cada src/systems/*.js exporta init(ctx) → { update(dt)? }
  const ctx = { blds, THREE, scene, camera, renderer, canvas, town, terrain, player, collider, hud, sun, hemi, sky, sunDir, props, query: Q };
  const systems = [];
  for (const [path, imp] of Object.entries(systemMods)) {
    try { const m = await imp(); const sys = m.init ? await m.init(ctx) : null; if (sys) { systems.push(sys); ctx[path.match(/([^/]+)\.js$/)[1]] = sys; } } catch (e) { console.warn('sistema', path, e); }
  }
  window.__game = { town, player, terrain, scene, camera, renderer, ctx, systems };

  // ?cam=x,altura,z,tx,talt,tz → cámara libre fija (capturas y depuración)
  const freeCam = Q.get('cam')?.split(',').map(Number);
  const clock = new THREE.Clock(); let fps = 60;
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.05); fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
    player.update(dt);
    if (freeCam) { camera.position.set(freeCam[0], terrain.height(freeCam[0], freeCam[2]) + freeCam[1], freeCam[2]); camera.lookAt(freeCam[3], terrain.height(freeCam[3], freeCam[5]) + freeCam[4], freeCam[5]); }
    terrain.update(camera.position.x, camera.position.z, dt);   // el detalle se carga alrededor de la cámara
    const s = player.state, y = terrain.height(s.x, s.z);
    sun.target.position.set(s.x, y, s.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 300);
    props?.updateProps?.(dt, camera);
    for (const sys of systems) { try { sys.update?.(dt); } catch (e) { if (!sys._err) { sys._err = 1; console.warn(e); } } }
    hud?.update({ x: s.x, z: s.z, heading: s.camYaw, speed: s.speed, mode: s.mode, fps });
    if (ctx.renderFrame) ctx.renderFrame(dt); else renderer.render(scene, camera);   // un sistema puede sustituir el render (postprocesado)
  });
}
start().catch(e => { console.error(e); document.getElementById('load').textContent = 'Error: ' + e.message; });
