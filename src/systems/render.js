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
  let level = ctx.query.get('calidad') || localStorage.getItem('palomaresim.calidad') || 'media';
  if (!LEVELS.includes(level)) level = 'media';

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
    const pr = Math.min(devicePixelRatio, level === 'alta' ? 2 : 1.25);
    renderer.setPixelRatio(pr);
    renderer.shadowMap.type = level === 'baja' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    sun.shadow.radius = 3.5; sun.shadow.blurSamples = 12;
    if (level === 'baja') return;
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
    composer.addPass(new OutputPass());
  }
  build(); refreshEnv();
  addEventListener('resize', () => composer?.setSize(innerWidth, innerHeight));
  addEventListener('keydown', e => {
    if (e.code !== 'KeyG') return;
    level = LEVELS[(LEVELS.indexOf(level) + 1) % 3]; localStorage.setItem('palomaresim.calidad', level); build(); toast('Calidad gráfica: ' + level);
  });
  let tEl = null, tT = 0;
  function toast(msg) {
    if (!tEl) { tEl = document.createElement('div'); tEl.style.cssText = 'position:fixed;left:50%;top:120px;transform:translateX(-50%);background:rgba(20,24,34,.78);color:#fff;padding:6px 14px;border-radius:14px;font:13px system-ui;z-index:25;pointer-events:none'; document.body.appendChild(tEl); }
    tEl.textContent = msg; tEl.style.display = 'block'; tT = 2;
  }
  ctx.renderFrame = dt => {
    if (lastSun.angleTo(sunDir) > 0.035) refreshEnv();
    if (tT > 0 && (tT -= dt) <= 0) tEl.style.display = 'none';
    // el relleno del cielo ya lo aporta el environment: el hemisferio queda como apoyo suave
    scene.environmentIntensity = 0.42 * Math.max(0.25, Math.min(1, hemi.intensity));
    if (composer) composer.render(dt); else renderer.render(scene, camera);
  };
  return { get level() { return level; }, refreshEnv };
}
