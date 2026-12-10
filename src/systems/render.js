// Calidad de imagen: luz ambiente basada en el cielo, oclusión ambiental (GTAO), antialiasing y salida con tone mapping.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Sky } from 'three/addons/objects/Sky.js';

export function init(ctx) {
  const { scene, camera, renderer, sky, sunDir, hemi, sun } = ctx;
  if (ctx.query.get('render') === '0') return null;
  const LEVELS = ['alta', 'media', 'baja'];
  const stored = (() => { try { return localStorage.getItem('palomaresim.calidad'); } catch { return null; } })();
  const save = v => { try { localStorage.setItem('palomaresim.calidad', v); } catch { } };
  let level = ctx.query.get('calidad') || stored || 'media';
  if (!LEVELS.includes(level)) level = 'media';
  // valores de partida (calidad media/alta): la calidad baja acorta la distancia de dibujo y la niebla
  const FAR0 = camera.far, FOG0 = scene.fog ? [scene.fog.near, scene.fog.far] : null;

  // --- luz ambiente del propio cielo (relleno y reflejos coherentes con la hora)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene(), envSky = new Sky(); envSky.scale.setScalar(1000); envScene.add(envSky);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 24), new THREE.MeshBasicMaterial({ color: 0xa89a82 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -2; envScene.add(ground);     // rebote cálido del suelo
  let envRT = null; const lastSun = new THREE.Vector3(9, 9, 9);
  function refreshEnv() {
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) envSky.material.uniforms[k].value = sky.material.uniforms[k].value;
    envSky.material.uniforms.sunPosition.value.copy(sky.material.uniforms.sunPosition.value);
    const rt = pmrem.fromScene(envScene, 0.04, 1, 2000);
    scene.environment = rt.texture; envRT?.dispose(); envRT = rt; lastSun.copy(sunDir);
  }
  scene.environmentIntensity = 0.42;

  // --- postprocesado
  let composer = null, gtao = null;
  function build() {
    composer?.dispose(); composer = null; gtao = null;
    const low = level === 'baja';
    // calidad baja (gráficas integradas): resolución interna al 80 %, sombra de 2048², sin suavizado de sombras
    // ni postprocesado, y distancia de dibujo / niebla más cortas
    const pr = low ? Math.min(devicePixelRatio, 1) * 0.8 : Math.min(devicePixelRatio, level === 'alta' ? 2 : 1.25);
    renderer.setPixelRatio(pr);
    renderer.setSize(innerWidth, innerHeight, false);
    renderer.shadowMap.type = low ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    const sm = low ? 2048 : 4096;
    if (sun.shadow.mapSize.x !== sm) { sun.shadow.mapSize.setScalar(sm); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    sun.shadow.radius = 3.5; sun.shadow.blurSamples = 12;
    camera.far = low ? Math.min(FAR0, 1800) : FAR0; camera.updateProjectionMatrix();
    if (FOG0) { scene.fog.near = low ? Math.min(FOG0[0], 250) : FOG0[0]; scene.fog.far = low ? Math.min(FOG0[1], 1700) : FOG0[1]; }
    if (low) return;
    const w = innerWidth, h = innerHeight;
    const rt = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: level === 'alta' ? 4 : 2 });
    composer = new EffectComposer(renderer, rt);
    composer.setPixelRatio(pr); composer.setSize(w, h);
    composer.addPass(new RenderPass(scene, camera));
    if (level === 'alta') {              // la oclusión ambiental vuelve a dibujar toda la escena: solo en calidad alta
    gtao = new GTAOPass(scene, camera, w, h);
    gtao.updateGtaoMaterial({ radius: 1.1, distanceExponent: 1.6, thickness: 1.4, scale: 1.25, samples: 16, screenSpaceRadius: false });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
    gtao.blendIntensity = 0.9;
    composer.addPass(gtao);
    }
    composer.addPass(makeOutput());
  }
  // salida: tone mapping + sRGB (OutputPass) con un toque de gradación y tramado en la MISMA pasada (coste ~0):
  // +6 % de saturación (teja, albero, almagra), sombras apenas más frías que las luces y ruido de ±0,5/255
  // para que el degradado del cielo no se rompa en bandas. Sin viñeta.
  function makeOutput() {
    const out = new OutputPass();
    out.material.fragmentShader = out.material.fragmentShader.replace(/}\s*$/, `
      vec3 c = gl_FragColor.rgb; float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(y), c, 1.06);
      c *= mix(vec3(0.985, 0.995, 1.02), vec3(1.01, 1.0, 0.985), smoothstep(0.1, 0.7, y));
      c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
      gl_FragColor.rgb = clamp(c, 0.0, 1.0);
    }`);
    return out;
  }
  build(); refreshEnv();
  addEventListener('resize', () => composer?.setSize(innerWidth, innerHeight));
  addEventListener('keydown', e => {
    if (e.code !== 'KeyG') return;
    level = LEVELS[(LEVELS.indexOf(level) + 1) % 3]; save(level); build(); auto = null;
    toast('Calidad gráfica: ' + level + (level === 'baja' || ctx.quality === 'baja' ? ' (recarga la página para aplicar también el detalle de edificios)' : ''));
  });
  // detección automática conservadora (solo la primera vez, sin elección guardada): mide los fps reales
  // entre los segundos 3 y 8 de juego y, si no llegan a 30, baja un nivel y lo recuerda. No actúa en
  // navegadores automatizados (pruebas) ni con ?calidad=… en la dirección.
  let auto = !stored && !ctx.query.get('calidad') && !navigator.webdriver ? { t: 0, n: 0, wall: 0, last: 0 } : null;
  function autoTick() {
    if (document.hidden) { auto.last = 0; return; }
    const now = performance.now(); auto.t += auto.last ? (now - auto.last) / 1000 : 0; const dtw = auto.last ? now - auto.last : 0; auto.last = now;
    if (auto.t < 3) return;
    auto.n++; auto.wall += dtw;
    if (auto.t < 8) return;
    const fps = auto.n / (auto.wall / 1000);
    if (fps < 30 && level !== 'baja') { level = LEVELS[LEVELS.indexOf(level) + 1]; save(level); build(); toast(`Calidad gráfica: ${level} (detectados ${Math.round(fps)} fps; G para cambiar)`); auto = level === 'baja' ? null : { t: 0, n: 0, wall: 0, last: 0 }; }
    else { if (fps >= 30) save(level); auto = null; }
  }
  let tEl = null, tT = 0;
  function toast(msg) {
    if (!tEl) { tEl = document.createElement('div'); tEl.style.cssText = 'position:fixed;left:50%;top:120px;transform:translateX(-50%);background:rgba(20,24,34,.78);color:#fff;padding:6px 14px;border-radius:14px;font:13px system-ui;z-index:25;pointer-events:none'; document.body.appendChild(tEl); }
    tEl.textContent = msg; tEl.style.display = 'block'; tT = msg.length > 40 ? 4 : 2;
  }
  if (level === 'baja') toast('Calidad gráfica: baja (G para cambiar)');
  // --- sombra del sol: el encuadre sigue a la CÁMARA (no al jugador: también vale con cámara libre) y se
  // adelanta en la dirección de la vista; el centro se ajusta a la rejilla de téxeles en el plano de la luz,
  // así los bordes no "hierven" al moverse. Mismo mapa y misma pasada que antes: coste añadido nulo.
  const _f = new THREE.Vector3(), _c = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  function fitShadow() {
    const half = level === 'baja' ? 95 : 100, sm = sun.shadow.mapSize.x, scam = sun.shadow.camera;
    if (scam.right !== half) { scam.left = scam.bottom = -half; scam.right = scam.top = half; scam.near = 1; scam.far = 800; scam.updateProjectionMatrix(); }
    camera.getWorldDirection(_f); _f.y = 0; const l = _f.length();
    _c.copy(camera.position); if (l > 1e-3) _c.addScaledVector(_f, half * 0.42 / l);
    _c.y = ctx.terrain?.height ? ctx.terrain.height(_c.x, _c.z) : camera.position.y - 2;
    _x.crossVectors(UP, sunDir); if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0); _x.normalize(); _y.crossVectors(sunDir, _x);
    const tx = 2 * half / sm, a = _c.dot(_x), b = _c.dot(_y);
    _c.addScaledVector(_x, Math.round(a / tx) * tx - a).addScaledVector(_y, Math.round(b / tx) * tx - b);
    sun.target.position.copy(_c); sun.position.copy(_c).addScaledVector(sunDir, 400);
    // sesgo proporcional al téxel: sin acné en fachadas ni sombras despegadas en aleros
    sun.shadow.normalBias = tx * 1.1; sun.shadow.bias = -0.00025;
  }

  // --- perspectiva aérea: la niebla toma el color del cielo hacia donde se mira (más cálida a contraluz del
  // sol bajo) y su densidad depende de la hora: neblina al amanecer, calima a mediodía, aire limpio a la tarde.
  const fogWarm = new THREE.Color(0xf3c08e), fogCool = new THREE.Color(0xb7c6d8), fogNoon = new THREE.Color(0xdfe2df), _sh = new THREE.Vector3();
  const sst = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  function atmos() {
    const sp = sky.material.uniforms.sunPosition.value, e = Math.asin(Math.max(-1, Math.min(1, sp.y))) * 57.2958;
    const hour = ctx.ambience?.hour ?? 12, morning = hour < 13.75 ? 1 : 0;
    const dayK = sst(-4, 8, e), lowK = dayK * (1 - sst(6, 28, e)), noonK = sst(35, 60, e);
    // reflejos / relleno del cielo (el hemisferio aporta el resto): más bajo a mediodía para que la sombra se lea
    scene.environmentIntensity = 0.05 + 0.3 * dayK - 0.05 * noonK;
    if (!scene.fog) return;
    camera.getWorldDirection(_f); _f.y = 0; _f.normalize(); _sh.set(sp.x, 0, sp.z).normalize();
    const toSun = Math.max(0, _f.dot(_sh)), away = Math.max(0, -_f.dot(_sh));
    const fc = scene.fog.color;          // ambience deja aquí el color base de la hora cada fotograma
    fc.lerp(fogNoon, 0.35 * noonK);
    fc.lerp(fogWarm, 0.5 * lowK * toSun * toSun);
    fc.lerp(fogCool, 0.25 * lowK * away);
    let near = 350, far = 2600;
    near -= 200 * lowK * morning + 60 * noonK; far -= 1100 * lowK * morning + 350 * noonK;   // amanecer brumoso, calima
    if (dayK < 0.5) { near = 220; far = 2200; }
    if (FOG0) { if (level === 'baja') { near = Math.min(near, 250); far = Math.min(far, 1700); } scene.fog.near = near; scene.fog.far = far; }
  }

  ctx.renderFrame = dt => {
    if (auto) autoTick();
    if (lastSun.angleTo(sunDir) > 0.035) refreshEnv();
    if (tT > 0 && (tT -= dt) <= 0) tEl.style.display = 'none';
    fitShadow(); atmos();
    if (composer) composer.render(dt); else renderer.render(scene, camera);
  };
  return { get level() { return level; }, refreshEnv };
}
