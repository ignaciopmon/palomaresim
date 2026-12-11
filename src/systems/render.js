// Calidad de imagen: luz ambiente basada en el cielo, oclusión ambiental (GTAO), antialiasing y salida con tone mapping.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Sky } from 'three/addons/objects/Sky.js';

import { setLodQuality } from '../lod.js';

// Calidades media y baja dibujan directamente en el lienzo (sin búferes intermedios de coma flotante ni pasada de
// salida): el tone mapping ACES y la gradación de la pasada de salida van en el propio shader de cada material.
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
  'vec3 CustomToneMapping( vec3 color ) { return color; }',
  `vec3 CustomToneMapping( vec3 color ) {
  vec3 c = ACESFilmicToneMapping( color );
  float y = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = max( mix( vec3( y ), c, 1.06 ), 0.0 );
  c *= mix( vec3( 0.985, 0.995, 1.02 ), vec3( 1.01, 1.0, 0.985 ), smoothstep( 0.01, 0.45, y ) );
  return c;
}`);

// por calidad: resolución interna (× densidad del monitor, con tope), sombra (tamaño, medio lado del encuadre,
// cada cuántos fotogramas se redibuja), MSAA del búfer de la composición (solo alta)
const PRESET = {
  alta: { pr: () => Math.min(devicePixelRatio, 1.5), sm: 4096, half: 100, every: 1, soft: true },
  media: { pr: () => 1, sm: 2048, half: 75, every: 2, soft: true },
  baja: { pr: () => 0.75, sm: 1024, half: 60, every: 3, soft: false },
};

export function init(ctx) {
  const { scene, camera, renderer, sky, sunDir, hemi, sun } = ctx;
  if (ctx.query.get('render') === '0') return null;
  const LEVELS = ['alta', 'media', 'baja'];
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { return null; } };
  const stored = ls('palomaresim.calidad'), storedAuto = ls('palomaresim.calidad.auto') === '1';
  const save = (v, auto) => { ls('palomaresim.calidad', v); ls('palomaresim.calidad.auto', auto ? '1' : null); };
  let level = ctx.query.get('calidad') || stored || 'media';
  if (!LEVELS.includes(level)) level = 'media';
  // valores de partida (calidad media/alta): la calidad baja acorta la distancia de dibujo y la niebla
  const FAR0 = camera.far, FOG0 = scene.fog ? [scene.fog.near, scene.fog.far] : null;

  // --- luz ambiente del propio cielo (relleno y reflejos coherentes con la hora)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene(), envSky = new Sky(); envSky.scale.setScalar(1000); envScene.add(envSky);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 24), new THREE.MeshBasicMaterial({ color: 0xa89a82 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -2; envScene.add(ground);     // rebote cálido del suelo
  let envRT = null; const lastSun = new THREE.Vector3(9, 9, 9), lastSunS = new THREE.Vector3();
  function refreshEnv() {
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) envSky.material.uniforms[k].value = sky.material.uniforms[k].value;
    envSky.material.uniforms.sunPosition.value.copy(sky.material.uniforms.sunPosition.value);
    const rt = pmrem.fromScene(envScene, 0.04, 1, 2000);
    scene.environment = rt.texture; envRT?.dispose(); envRT = rt; lastSun.copy(sunDir);
    shadowDirty = true;
  }
  scene.environmentIntensity = 0.42;

  // --- postprocesado (solo calidad alta: MSAA ×4 + GTAO + salida); media y baja dibujan directo
  let composer = null, gtao = null, dyn = 1;
  const pixelRatio = () => PRESET[level].pr() * dyn;
  function build() {
    composer?.dispose(); composer?.renderTarget1?.dispose(); composer?.renderTarget2?.dispose(); composer = null; gtao = null;
    const low = level === 'baja', P = PRESET[level], pr = pixelRatio();
    setLodQuality(level);
    renderer.setPixelRatio(pr);
    renderer.setSize(innerWidth, innerHeight, false);
    renderer.shadowMap.type = P.soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; shadowDirty = true;
    if (sun.shadow.mapSize.x !== P.sm) { sun.shadow.mapSize.setScalar(P.sm); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    sun.shadow.radius = 3.5; sun.shadow.blurSamples = 12;
    camera.far = low ? Math.min(FAR0, 1800) : FAR0; camera.updateProjectionMatrix();
    if (FOG0) { scene.fog.near = low ? Math.min(FOG0[0], 250) : FOG0[0]; scene.fog.far = low ? Math.min(FOG0[1], 1700) : FOG0[1]; }
    const tm = level === 'alta' ? THREE.ACESFilmicToneMapping : THREE.CustomToneMapping;
    if (renderer.toneMapping !== tm) renderer.toneMapping = tm;
    if (level !== 'alta') return;
    const w = innerWidth, h = innerHeight;
    const rt = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: 4 });
    composer = new EffectComposer(renderer, rt);
    composer.setPixelRatio(pr); composer.setSize(w, h);
    composer.addPass(new RenderPass(scene, camera));
    gtao = new GTAOPass(scene, camera, w, h);
    gtao.updateGtaoMaterial({ radius: 1.1, distanceExponent: 1.6, thickness: 1.4, scale: 1.25, samples: 16, screenSpaceRadius: false });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
    gtao.blendIntensity = 0.9;
    composer.addPass(gtao);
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
  let shadowDirty = true, shadowN = 0;
  const shadowAt = new THREE.Vector3(1e9, 0, 0);
  build(); refreshEnv();
  addEventListener('resize', () => { renderer.setPixelRatio(pixelRatio()); composer?.setSize(innerWidth, innerHeight); });
  // tecla G (y el menú de opciones, que la simula): elección manual, se guarda y apaga el autoajuste
  addEventListener('keydown', e => {
    if (e.code !== 'KeyG') return;
    level = LEVELS[(LEVELS.indexOf(level) + 1) % 3]; dyn = 1; save(level, false); ls('palomaresim.calidad.techo', null); build(); auto = null;
    toast('Calidad gráfica: ' + level);
  });
  // autoajuste continuo: mide los fps reales en ventanas de 3 s (media de la ventana); primero baja la
  // resolución interna (hasta ×0,7) y, si no basta, baja un nivel; sube de nivel si sobra mucho durante
  // 15 s (nunca al nivel del que acaba de bajar). Guarda la elección. No actúa en navegadores automatizados
  // (pruebas), con ?calidad=… en la dirección ni si el jugador eligió la calidad a mano (tecla G / menú).
  let auto = !navigator.webdriver && !ctx.query.get('calidad') && (!stored || storedAuto)
    ? { t0: performance.now(), last: 0, n: 0, ms: 0, slow: 0, fast: 0, hold: 5000 } : null;
  function autoTick() {
    const now = performance.now();
    if (document.hidden) { auto.last = 0; return; }
    const d = auto.last ? now - auto.last : 0; auto.last = now;
    if (!d || d > 1000) return;                                 // pausa, pestaña oculta, tirón de carga
    if (now - auto.t0 < auto.hold) return;
    auto.n++; auto.ms += d;
    if (auto.ms < 3000) return;
    const fps = auto.n * 1000 / auto.ms; auto.n = 0; auto.ms = 0;
    auto.slow = fps < 27 ? auto.slow + 1 : 0;
    auto.fast = fps > 56 ? auto.fast + 1 : 0;
    const change = (lv, msg) => { if (LEVELS.indexOf(lv) > LEVELS.indexOf(level)) ls('palomaresim.calidad.techo', lv); level = lv; save(level, true); build(); toast(msg); auto.t0 = now; auto.hold = 4000; auto.slow = auto.fast = 0; };
    if (fps < 24 && dyn > 0.75) { dyn = Math.round((dyn - 0.1) * 10) / 10; renderer.setPixelRatio(pixelRatio()); composer?.setPixelRatio(pixelRatio()); composer?.setSize(innerWidth, innerHeight); auto.slow = 0; return; }
    if (auto.slow >= 2 && level !== 'baja') { dyn = 1; change(LEVELS[LEVELS.indexOf(level) + 1], `Calidad gráfica: ${level === 'alta' ? 'media' : 'baja'} (${Math.round(fps)} fps; G para cambiar)`); return; }
    if (fps > 50 && dyn < 1) { dyn = Math.min(1, Math.round((dyn + 0.1) * 10) / 10); renderer.setPixelRatio(pixelRatio()); composer?.setPixelRatio(pixelRatio()); composer?.setSize(innerWidth, innerHeight); return; }
    const up = LEVELS[LEVELS.indexOf(level) - 1];
    const techo = ls('palomaresim.calidad.techo');      // nunca se vuelve a subir al nivel del que ya se bajó por lento
    if (auto.fast >= 5 && up && !(techo && LEVELS.indexOf(up) < LEVELS.indexOf(techo))) change(up, `Calidad gráfica: ${up} (${Math.round(fps)} fps; G para cambiar)`);
    else if (!stored && auto.fast + auto.slow === 0) save(level, true);
  }
  let tEl = null, tT = 0;
  function toast(msg) {
    if (!tEl) { tEl = document.createElement('div'); tEl.style.cssText = 'position:fixed;left:50%;top:120px;transform:translateX(-50%);background:rgba(20,24,34,.78);color:#fff;padding:6px 14px;border-radius:14px;font:13px system-ui;z-index:25;pointer-events:none'; document.body.appendChild(tEl); }
    tEl.textContent = msg; tEl.style.display = 'block'; tT = msg.length > 40 ? 4 : 2;
  }
  if (level === 'baja' && !auto) toast('Calidad gráfica: baja (G para cambiar)');
  // --- sombra del sol: el encuadre sigue a la CÁMARA (no al jugador: también vale con cámara libre) y se
  // adelanta en la dirección de la vista; el centro se ajusta a la rejilla de téxeles en el plano de la luz,
  // así los bordes no "hierven" al moverse. Mismo mapa y misma pasada que antes: coste añadido nulo.
  const _f = new THREE.Vector3(), _c = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  function fitShadow() {
    const half = PRESET[level].half, sm = sun.shadow.mapSize.x, scam = sun.shadow.camera;
    if (scam.right !== half) { scam.left = scam.bottom = -half; scam.right = scam.top = half; scam.near = 1; scam.far = 800; scam.updateProjectionMatrix(); }
    camera.getWorldDirection(_f); _f.y = 0; const l = _f.length();
    _c.copy(camera.position); if (l > 1e-3) _c.addScaledVector(_f, half * 0.42 / l);
    _c.y = ctx.terrain?.height ? ctx.terrain.height(_c.x, _c.z) : camera.position.y - 2;
    _x.crossVectors(UP, sunDir); if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0); _x.normalize(); _y.crossVectors(sunDir, _x);
    const tx = 2 * half / sm, a = _c.dot(_x), b = _c.dot(_y);
    _c.addScaledVector(_x, Math.round(a / tx) * tx - a).addScaledVector(_y, Math.round(b / tx) * tx - b);
    sun.target.position.copy(_c); sun.position.copy(_c).addScaledVector(sunDir, 400);
    // la sombra se redibuja cada PRESET.every fotogramas, o antes si el encuadre se ha movido mucho o cambia el sol
    if (++shadowN >= PRESET[level].every || shadowDirty || _c.distanceToSquared(shadowAt) > 36) { renderer.shadowMap.needsUpdate = true; shadowN = 0; shadowDirty = false; shadowAt.copy(_c); }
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

  // al dibujar directo (media/baja) el tone mapping va en cada material: los que lo tenían desactivado
  // (balizas de misión, iconos, luna…) se veían antes igualmente con tone mapping (la pasada de salida
  // lo aplicaba a toda la imagen); se les activa para que el aspecto sea el mismo. Barato: cada ~2 s.
  let tmN = 0;
  const forceToneMapped = () => scene.traverse(o => {
    const m = o.material; if (!m) return;
    for (const q of Array.isArray(m) ? m : [m]) if (q.toneMapped === false) { q.toneMapped = true; q.needsUpdate = true; }
  });
  ctx.renderFrame = dt => {
    if (level !== 'alta' && tmN-- <= 0) { tmN = 120; forceToneMapped(); }
    if (auto) autoTick();
    if (lastSun.angleTo(sunDir) > 0.035) refreshEnv();
    if (lastSunS.angleTo(sunDir) > 0.002) { shadowDirty = true; lastSunS.copy(sunDir); }
    if (tT > 0 && (tT -= dt) <= 0) tEl.style.display = 'none';
    fitShadow(); atmos();
    if (composer) composer.render(dt); else renderer.render(scene, camera);
  };
  return { get level() { return level; }, get pixelRatio() { return renderer.getPixelRatio(); }, get auto() { return !!auto; }, refreshEnv };
}
