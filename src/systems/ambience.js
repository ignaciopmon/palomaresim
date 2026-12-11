// Ambiente: ciclo día/noche, reloj en pantalla, sonido procedural (WebAudio) y
// pequeños detalles vivos (palomas sobre la plaza, polvo dorado al atardecer).
//
// API devuelta por init(ctx):
//   update(dt)            — llamado por main.js cada frame
//   hour                  — getter: hora actual (0..24, decimal)
//   setHour(h)            — fija la hora (sin campanadas)
//   day                   — getter: día de la semana (0 = domingo)
//   night                 — getter: 0 (pleno día) .. 1 (noche cerrada)
//   audio.play(name,opts) — 'checkpoint' | 'coin' | 'success' | 'fail' | 'honk' | 'crash' | 'bell'
//                           opts: { volume, x, z (posición → paneo/atenuación), duration, pitch }
//   audio.muted / audio.toggleMute()
//
// Mezcla: volumen general en localStorage 'palomaresim.volumen' (0..1, evento 'palomaresim:volumen');
// la pausa del HUD (evento 'palomaresim:pausa') baja todo a cero. El fondo depende del sitio: murmullo
// según lo poblada que esté la zona (y más en la Plaza de Andalucía), tráfico lejano cerca de las avenidas,
// viento suave en el campo, chicharras en las horas de calor de verano (junio–septiembre; ?mes=7 para
// probarlo) y grillos de noche. Para medir sin oírlo: export simularAudio(ac, destino, escenario, segundos).
//
// Controles: T avanza 1 h · Mayús+T retrocede 1 h · H claxon (en coche) · N silencia/activa el sonido.
// URL: ?hora=21.5 (hora inicial) · ?dia=20 (minutos reales por día de juego).

const LAT = 37.3 * Math.PI / 180;      // Palomares del Río
const DEC = 15 * Math.PI / 180;        // declinación solar fija (finales de abril / mediados de agosto)
const SOLAR_NOON = 13.75;              // mediodía solar en hora oficial (≈ CEST, lon −6.06°): orto ~6:57, ocaso ~20:33
const TOWER = { x: 92, y: 20, z: 10.5 };   // campanario de la iglesia
const FLOCK = { x: 32, z: 20 };            // palomas sobre la Plaza de Andalucía
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

export function init(ctx) {
  const { THREE, scene, camera, renderer, sun, hemi, sky, sunDir, player } = ctx;
  const Q = ctx.query || new URLSearchParams(location.search);

  // ───────────────────────────────────────────── tiempo
  const qh = parseFloat(Q.get('hora'));
  let hour = Number.isFinite(qh) ? ((qh % 24) + 24) % 24 : 10.5;
  const qd = parseFloat(Q.get('dia'));
  const dayMinutes = Number.isFinite(qd) && qd > 0 ? qd : 20;
  const rate = 24 / (dayMinutes * 60);            // horas de juego por segundo real
  let day = new Date().getDay();
  const qm = parseInt(Q.get('mes'), 10);
  const MONTH = qm >= 1 && qm <= 12 ? qm - 1 : new Date().getMonth();   // 0 = enero
  let lastBellHour = Math.floor(hour);

  // ───────────────────────────────────────────── astronomía
  // vector unitario hacia un astro con ángulo horario H y declinación d (x = Este, y = arriba, z = Sur)
  const astro = (out, H, d) => {
    const E = -Math.cos(d) * Math.sin(H);
    const N = Math.cos(LAT) * Math.sin(d) - Math.sin(LAT) * Math.cos(d) * Math.cos(H);
    const U = Math.sin(LAT) * Math.sin(d) + Math.cos(LAT) * Math.cos(d) * Math.cos(H);
    return out.set(E, U, -N).normalize();
  };
  const sunV = new THREE.Vector3(), moonV = new THREE.Vector3(), lightV = new THREE.Vector3();
  const C = (h) => new THREE.Color(h);
  const col = {
    sunHigh: C(0xfff3e0), sunMid: C(0xffc98a), sunLow: C(0xff8240), moon: C(0x9fb6ff),
    hSkyDay: C(0xbcd6f5), hSkyDusk: C(0xa9a8d6), hSkyNight: C(0x6f86c4),
    hGndDay: C(0xb49c78), hGndDusk: C(0x9a7058), hGndNight: C(0x2a2c3a),
    fogDay: C(0xcfe0ee), fogDusk: C(0xe0b597), fogNight: C(0x1c2740),
    zenDay: C(0x2e5fa8), zenDusk: C(0x203a72), zenNight: C(0x081329),
    horDay: C(0xa9c3e0), horDusk: C(0x6d6c95), horNight: C(0x22304f),
    glow: C(0xff8a4a),
  };
  const mix3 = (out, a, b, c, tab, tbc) => out.copy(a).lerp(b, tab).lerp(c, tbc);

  // ───────────────────────────────────────────── cúpula nocturna, estrellas y luna
  const skyRoot = new THREE.Group(); skyRoot.name = 'ambience-sky'; scene.add(skyRoot);
  const domeMat = new THREE.ShaderMaterial({
    uniforms: {
      uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
      uSun: { value: new THREE.Vector3() }, uAlpha: { value: 0 }, uGlowK: { value: 0 }, uWarm: { value: 0 },
    },
    vertexShader: `varying vec3 vDir;
      void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uZen, uHor, uGlow, uSun; uniform float uAlpha, uGlowK, uWarm; varying vec3 vDir;
      void main(){
        float h = max(vDir.y, 0.0);
        vec3 c = mix(uHor, uZen, pow(h, 0.55));
        vec2 da = normalize(vDir.xz + 1e-5), sa = normalize(uSun.xz + 1e-5);
        float s = max(dot(da, sa), 0.0);
        c += uGlow * uGlowK * pow(s, 3.0) * exp(-h * 7.0);
        if (vDir.y < 0.0) c = uHor * 0.85;
        // velo cálido de orto/ocaso sobre el cielo físico (zona del horizonte hacia el sol)
        float w = clamp(uWarm * (0.3 + 0.7 * pow(s, 2.0)) * exp(-h * 3.5), 0.0, 0.85) * step(0.0, vDir.y);
        vec3 warm = mix(uGlow * 1.25, vec3(1.0, 0.55, 0.6), clamp(h * 3.0, 0.0, 1.0));
        float a = uAlpha + w * (1.0 - uAlpha);
        c = (c * uAlpha + warm * w * (1.0 - uAlpha)) / max(a, 1e-4);
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(2500, 32, 16), domeMat);
  dome.renderOrder = -10; dome.frustumCulled = false; skyRoot.add(dome);

  // estrellas: hemisferio celeste que gira alrededor del polo norte celeste
  const starGeo = new THREE.BufferGeometry();
  {
    const N = 1400, pos = new Float32Array(N * 3), colr = new Float32Array(N * 3);
    let s = 12345; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < N; i++) {
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
      pos.set([r * Math.cos(th) * 2300, u * 2300, r * Math.sin(th) * 2300], i * 3);
      const b = 0.35 + Math.pow(rnd(), 3) * 0.9, t = rnd();
      colr.set([b * (t < 0.15 ? 1.0 : 0.85), b * 0.9, b * (t > 0.8 ? 1.0 : 0.8 + 0.2 * t)], i * 3);
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  }
  const starMat = new THREE.PointsMaterial({ size: 1.8, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false });
  const stars = new THREE.Points(starGeo, starMat); stars.renderOrder = -9; stars.frustumCulled = false;
  const starPivot = new THREE.Group(); starPivot.add(stars); skyRoot.add(starPivot);
  const poleAxis = new THREE.Vector3(0, Math.sin(LAT), -Math.cos(LAT)).normalize();

  // luna: disco con halo (textura de canvas)
  const moonTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const halo = g.createRadialGradient(64, 64, 10, 64, 64, 64);
    halo.addColorStop(0, 'rgba(220,230,255,0.55)'); halo.addColorStop(0.3, 'rgba(160,180,240,0.12)'); halo.addColorStop(1, 'rgba(120,140,220,0)');
    g.fillStyle = halo; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#f3efe2'; g.beginPath(); g.arc(64, 64, 15, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(150,150,140,0.35)';
    for (const [x, y, r] of [[59, 60, 4], [69, 66, 3], [62, 70, 2.5], [70, 57, 2]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const moonMat = new THREE.MeshBasicMaterial({ map: moonTex, transparent: true, depthWrite: false, fog: false, toneMapped: false, opacity: 0 });
  const moon = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), moonMat);
  moon.renderOrder = -8; moon.frustumCulled = false; skyRoot.add(moon);

  // ───────────────────────────────────────────── faroles: pool de luces reales
  const propsGroup = scene.children.find(o => o.userData?.lampPositions);
  const lamps = propsGroup?.userData.lampPositions || [];
  const POOL = 8;
  const pool = [];
  for (let i = 0; i < POOL; i++) {
    const L = new THREE.PointLight(0xffb866, 0, 22, 2);
    L.castShadow = false; L.userData = { lamp: -1, k: 0 };
    scene.add(L); pool.push(L);
  }
  let lampTimer = 0; const wanted = new Set();
  const pickLamps = (px, pz) => {
    wanted.clear();
    if (!lamps.length) return;
    const best = [];   // [d2, idx] ordenado, tamaño POOL
    for (let i = 0; i < lamps.length; i++) {
      const dx = lamps[i][0] - px, dz = lamps[i][2] - pz, d2 = dx * dx + dz * dz;
      if (best.length < POOL || d2 < best[best.length - 1][0]) {
        let j = best.length; best.push(null);
        while (j > 0 && best[j - 1][0] > d2) { best[j] = best[j - 1]; j--; }
        best[j] = [d2, i]; if (best.length > POOL) best.pop();
      }
    }
    for (const [d2, i] of best) if (d2 < 70 * 70) wanted.add(i);
  };

  // ventanas de los edificios singulares (material 'vidrio' de landmarks): emisivo reversible
  const glassMats = [];
  {
    const lm = scene.getObjectByName('landmarks'), seen = new Set();
    lm?.traverse(o => {
      const m = o.material; if (!m || Array.isArray(m) || seen.has(m)) return; seen.add(m);
      if (m.isMeshStandardMaterial && Math.abs(m.roughness - 0.35) < 1e-3 && m.color.getHex() === 0x1d2024)
        glassMats.push({ m, e: m.emissive.clone(), i: m.emissiveIntensity });
    });
    for (const g of glassMats) g.m.emissive.set(0xffb45c);
  }

  // faros del coche del jugador
  const carObj = player.car;
  const headMat = carObj?.userData?.mats?.head, headBase = headMat?.emissiveIntensity ?? 0.35;
  const spot = new THREE.SpotLight(0xfff0d8, 0, 75, 0.5, 0.55, 1.6);
  spot.castShadow = false;
  const spotTarget = new THREE.Object3D();
  if (carObj) { spot.position.set(0, 0.72, -2.0); spotTarget.position.set(0, -1.6, -24); carObj.add(spot, spotTarget); spot.target = spotTarget; }

  // ───────────────────────────────────────────── palomas
  const NB = 26;
  const wing = (sx) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.12, 0, 0, 0.14, 0.42 * sx, 0, 0.02], 3)); g.computeVertexNormals(); return g; };
  const bodyGeo = new THREE.BufferGeometry();
  bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.02, -0.2, 0.05, 0, 0.12, -0.05, 0, 0.12, 0, 0.02, -0.2, -0.05, 0, 0.12, 0, -0.05, 0.1, 0, 0.02, -0.2, 0, -0.05, 0.1, 0.05, 0, 0.12], 3));
  bodyGeo.computeVertexNormals();
  const birdMat = new THREE.MeshLambertMaterial({ color: 0x8d929c, side: THREE.DoubleSide });
  const lWing = new THREE.InstancedMesh(wing(1), birdMat, NB), rWing = new THREE.InstancedMesh(wing(-1), birdMat, NB);
  const bodies = new THREE.InstancedMesh(bodyGeo, birdMat, NB);
  for (const m of [lWing, rWing, bodies]) { m.frustumCulled = false; m.castShadow = false; scene.add(m); }
  const birds = Array.from({ length: NB }, (_, i) => ({
    a: 2 + Math.random() * 5, b: 1 + Math.random() * 2.5, w1: 0.3 + Math.random() * 0.5, w2: 0.4 + Math.random() * 0.6,
    p1: Math.random() * 6.28, p2: Math.random() * 6.28, flap: Math.random() * 6.28, fr: 9 + Math.random() * 4,
    pos: new THREE.Vector3(), prev: new THREE.Vector3(), yaw: 0, i,
  }));
  const bm = new THREE.Matrix4(), wm = new THREE.Matrix4(), rq = new THREE.Quaternion(), eul = new THREE.Euler(0, 0, 0, 'YXZ');
  const bscale = new THREE.Vector3(1.1, 1.1, 1.1);
  let flockT = Math.random() * 100;
  const groundY = (x, z) => (ctx.terrain?.height ? ctx.terrain.height(x, z) : 0);
  const flockBase = groundY(FLOCK.x, FLOCK.z);

  // ───────────────────────────────────────────── polvo dorado al atardecer
  const ND = 220, dustPos = new Float32Array(ND * 3), dustSeed = new Float32Array(ND * 3);
  for (let i = 0; i < ND * 3; i++) dustSeed[i] = Math.random();
  const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({ color: 0xffd9a0, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const dust = new THREE.Points(dustGeo, dustMat); dust.frustumCulled = false; scene.add(dust);

  // ───────────────────────────────────────────── reloj
  const clockEl = document.createElement('div');
  Object.assign(clockEl.style, {
    position: 'fixed', top: '10px', left: '74px', zIndex: 21, pointerEvents: 'none', userSelect: 'none',
    font: '500 11px/1.25 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif', fontVariantNumeric: 'tabular-nums',
    color: 'rgba(255,255,255,0.94)', background: 'rgba(16,20,28,0.72)', padding: '2px 8px 3px', borderRadius: '6px',
    letterSpacing: '0.02em', transition: 'opacity .2s',
  });
  document.body.appendChild(clockEl);
  let clockTxt = '', hudCheck = 0, clockLeft = 74;

  // ───────────────────────────────────────────── audio
  const audio = createAudio();
  const env = makeEnv(ctx.town);

  // ───────────────────────────────────────────── teclado
  let hornHeld = false;
  addEventListener('keydown', e => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.code === 'KeyT' && !e.repeat) { setHour(hour + (e.shiftKey ? -1 : 1)); }
    else if (e.code === 'KeyN' && !e.repeat) audio.toggleMute();
    else if (e.code === 'KeyH' && !e.repeat && player.state.mode === 'coche') { hornHeld = true; audio.hornOn(); }
  });
  addEventListener('keyup', e => { if (e.code === 'KeyH' && hornHeld) { hornHeld = false; audio.hornOff(); } });
  addEventListener('blur', () => { if (hornHeld) { hornHeld = false; audio.hornOff(); } });

  function setHour(h) {
    if (!Number.isFinite(h)) return;
    const wrap = Math.floor(h / 24);
    day = (((day + wrap) % 7) + 7) % 7;
    hour = h - wrap * 24;
    lastBellHour = Math.floor(hour);
    apply(0);
  }

  // ───────────────────────────────────────────── estado derivado (por frame)
  const S = { e: 0, night: 0, lampK: 0, gold: 0, dayK: 1 };
  const camFwd = new THREE.Vector3();
  let npcHooked = false;

  function apply(dt) {
    const H = (hour - SOLAR_NOON) * Math.PI / 12;
    astro(sunV, H, DEC);
    astro(moonV, H - Math.PI + 0.25, -DEC * 0.8);
    const e = Math.asin(sunV.y) * 180 / Math.PI;     // elevación solar en grados
    const me = Math.asin(moonV.y) * 180 / Math.PI;
    const dayK = sstep(-6, 8, e);                     // 0 noche … 1 día
    const duskK = sstep(-7, -1, e) * (1 - sstep(4, 16, e));   // luz cálida de orto/ocaso
    const night = 1 - sstep(-10, -1, e);
    const lampK = 1 - sstep(-3, 3, e);
    const gold = sstep(-1, 2, e) * (1 - sstep(10, 20, e));
    Object.assign(S, { e, night, lampK, gold, dayK, hour });

    // luz direccional: sol de día, luna de noche (cruce con intensidad ~0 para que no salte la sombra)
    const sunK = sstep(-1.5, 3, e);
    const moonK = sstep(-1.5, -7, e) * (0.4 + 0.6 * sstep(-2, 12, me));
    if (e > -1.6) {
      lightV.copy(sunV);
      if (lightV.y < 0.06) { lightV.y = 0.06; }
      // sol andaluz: duro a mediodía, dorado y largo por la tarde (el tono cálido dura hasta ~25° de altura)
      sun.intensity = 3.3 * sunK * (0.72 + 0.28 * sstep(4, 35, e));
      mix3(sun.color, col.sunLow, col.sunMid, col.sunHigh, sstep(0, 12, e), sstep(12, 40, e));
    } else {
      lightV.copy(moonV);
      if (lightV.y < 0.5) lightV.y = 0.5;   // luna "alta" para sombras legibles
      sun.intensity = 0.55 * moonK;
      sun.color.copy(col.moon);
    }
    sunDir.copy(lightV.normalize());
    const tgt = sun.target.position;
    sun.position.copy(tgt).addScaledVector(sunDir, 300);

    // hemisferio
    mix3(hemi.color, col.hSkyNight, col.hSkyDusk, col.hSkyDay, sstep(-8, 0, e), sstep(2, 14, e));
    mix3(hemi.groundColor, col.hGndNight, col.hGndDusk, col.hGndDay, sstep(-8, 0, e), sstep(2, 14, e));
    // relleno del cielo + rebote del suelo: menos que el sol para que la sombra se lea (≈ 1:4 a mediodía)
    hemi.intensity = lerp(0.6, 0.84, dayK) + 0.25 * duskK + 0.1 * dayK * (1 - sstep(8, 30, e));

    // cielo físico
    const u = sky.material.uniforms;
    u.sunPosition.value.copy(sunV);
    const low = 1 - sstep(3, 25, e);
    u.turbidity.value = lerp(2.2, 7, low);
    u.rayleigh.value = lerp(1.55, 2.4, low);
    u.mieCoefficient.value = lerp(0.004, 0.009, low);
    u.mieDirectionalG.value = lerp(0.8, 0.88, low);

    // exposición y niebla
    renderer.toneMappingExposure = lerp(0.64, 0.78, low) + 0.12 * night;   // de noche algo más abierta, sin parecer de día
    if (scene.fog) mix3(scene.fog.color, col.fogNight, col.fogDusk, col.fogDay, sstep(-8, 0, e), sstep(3, 15, e));

    // cúpula / estrellas / luna
    const du = domeMat.uniforms;
    mix3(du.uZen.value, col.zenNight, col.zenDusk, col.zenDay, sstep(-12, -2, e), sstep(-2, 6, e));
    mix3(du.uHor.value, col.horNight, col.horDusk, col.horDay, sstep(-12, -2, e), sstep(-2, 6, e));
    du.uGlow.value.copy(col.glow); du.uSun.value.copy(sunV);
    du.uGlowK.value = sstep(-10, -2, e) * (1 - sstep(-1, 4, e)) * 0.9;
    du.uAlpha.value = 1 - sstep(-4, 1.5, e);
    du.uWarm.value = sstep(-3, 0.5, e) * (1 - sstep(6, 16, e)) * 1.1;
    starMat.opacity = (1 - sstep(-11, -4, e)) * 0.95;
    starPivot.quaternion.setFromAxisAngle(poleAxis, -((hour + 6) / 24) * Math.PI * 2);
    moonMat.opacity = (1 - sstep(-3, 3, e)) * sstep(-4, 1, me);
    moon.position.copy(moonV).multiplyScalar(2200);
    moon.lookAt(0, 0, 0);

    // faroles
    ctx.props?.setLampGlow?.(lampK);
    for (const g of glassMats) g.m.emissiveIntensity = lampK * 1.1;
    if (headMat) headMat.emissiveIntensity = player.state.mode === 'coche' ? lerp(headBase, 2.4, lampK) : headBase;
    spot.intensity = player.state.mode === 'coche' ? 320 * sstep(0.05, 0.6, lampK) : 0;
  }

  function updateLamps(dt) {
    const s = player.state;
    camera.getWorldDirection(camFwd);
    const fl = Math.hypot(camFwd.x, camFwd.z) || 1;
    const px = s.x + camFwd.x / fl * 10, pz = s.z + camFwd.z / fl * 10;
    lampTimer -= dt;
    if (lampTimer <= 0) { lampTimer = 0.3; pickLamps(px, pz); }
    const target = S.lampK * 38;
    const taken = new Set(pool.map(L => L.userData.lamp));
    for (const L of pool) {
      const ud = L.userData;
      const keep = ud.lamp >= 0 && wanted.has(ud.lamp) && target > 0.01;
      ud.k = keep ? Math.min(1, ud.k + dt * 2.5) : Math.max(0, ud.k - dt * 4);
      if (!keep && ud.k <= 0 && target > 0.01) {
        for (const i of wanted) if (!taken.has(i)) {
          taken.delete(ud.lamp); ud.lamp = i; taken.add(i);
          const p = lamps[i]; L.position.set(p[0], p[1] - 0.3, p[2]); break;
        }
      }
      L.intensity = target * ud.k;
      L.visible = true;   // se mantiene en escena (intensidad 0) para no recompilar shaders
    }
  }

  function updateBirds(dt) {
    const show = S.dayK > 0.25;
    lWing.visible = rWing.visible = bodies.visible = show;
    if (!show) return;
    flockT += dt;
    const cx = FLOCK.x + Math.cos(flockT * 0.12) * 24, cz = FLOCK.z + Math.sin(flockT * 0.12) * 16;
    const cy = flockBase + 17 + Math.sin(flockT * 0.31) * 4;
    for (const b of birds) {
      b.prev.copy(b.pos);
      b.pos.set(cx + Math.cos(flockT * b.w1 + b.p1) * b.a, cy + Math.sin(flockT * b.w2 + b.p2) * b.b, cz + Math.sin(flockT * b.w1 * 1.3 + b.p1) * b.a);
      const vx = b.pos.x - b.prev.x, vz = b.pos.z - b.prev.z, vy = b.pos.y - b.prev.y;
      if (vx * vx + vz * vz > 1e-8) b.yaw = Math.atan2(-vx, -vz);
      const glide = vy < -0.01 ? 0.15 : 1;
      b.flap += dt * b.fr * glide;
      const fa = Math.sin(b.flap) * 0.7 * glide + 0.15;
      eul.set(clamp(-vy * 8, -0.4, 0.4), b.yaw, 0); rq.setFromEuler(eul);
      bm.compose(b.pos, rq, bscale);
      bodies.setMatrixAt(b.i, bm);
      wm.makeRotationZ(fa); lWing.setMatrixAt(b.i, wm.premultiply(bm));
      wm.makeRotationZ(-fa); rWing.setMatrixAt(b.i, wm.premultiply(bm));
    }
    lWing.instanceMatrix.needsUpdate = rWing.instanceMatrix.needsUpdate = bodies.instanceMatrix.needsUpdate = true;
  }
  function updateDust(dt, t) {
    const k = S.gold * 0.5;
    dust.visible = k > 0.02; dustMat.opacity = k;
    if (!dust.visible) return;
    const p = camera.position, R = 18;
    for (let i = 0; i < ND; i++) {
      const sx = dustSeed[i * 3], sy = dustSeed[i * 3 + 1], sz = dustSeed[i * 3 + 2];
      const x = ((sx * 2 * R + t * (0.15 + sy * 0.2) - p.x) % (2 * R) + 2 * R) % (2 * R) - R;
      const z = ((sz * 2 * R + Math.sin(t * 0.2 + sx * 9) * 1.5 - p.z) % (2 * R) + 2 * R) % (2 * R) - R;
      const y = (sy * 6 + Math.sin(t * 0.3 + sz * 7) * 0.4);
      dustPos[i * 3] = p.x + x; dustPos[i * 3 + 1] = p.y - 2 + y; dustPos[i * 3 + 2] = p.z + z;
    }
    dustGeo.attributes.position.needsUpdate = true;
  }

  function updateClock(dt) {
    const hh = Math.floor(hour), mm = Math.floor((hour - hh) * 60);
    const txt = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}  ·  ${DAYS[day]}${audio.muted ? '  ·  sin sonido' : ''}`;
    if (txt !== clockTxt) { clockTxt = txt; clockEl.textContent = txt; }
    const now = performance.now();
    if (now >= hudCheck) {
      hudCheck = now + 250;
      const mapOpen = document.querySelector('.hud.is-map-open');
      clockEl.style.opacity = mapOpen ? '0' : '1';
      const fps = document.querySelector('.hud-fps');
      const left = fps && !fps.classList.contains('is-hidden') ? Math.max(74, Math.ceil(fps.getBoundingClientRect().right) + 6) : 12;
      if (left !== clockLeft) { clockLeft = left; clockEl.style.left = left + 'px'; }
    }
  }

  let elapsed = 0;
  apply(0);

  function update(dt) {
    elapsed += dt;
    const prevH = hour;
    hour += dt * rate;
    if (hour >= 24) { hour -= 24; day = (day + 1) % 7; }
    // campanadas en punto
    const hi = Math.floor(hour);
    if (hi !== lastBellHour) {
      lastBellHour = hi;
      if (Math.abs(hour - prevH) < 0.5 || hour < prevH) audio.ringHour(hi % 12 || 12, TOWER);
    }
    apply(dt);
    updateLamps(dt);
    updateBirds(dt);
    updateDust(dt, elapsed);
    updateClock(dt);
    // el cielo nocturno sigue a la cámara
    skyRoot.position.copy(camera.position);
    if (!npcHooked && ctx.npc?.on) {
      npcHooked = true;
      try {
        ctx.npc.on('honk', ev => audio.play('honk', { x: ev?.x, z: ev?.z, volume: 0.8 }));
        ctx.npc.on('crash', ev => audio.play('crash', { x: ev?.x, z: ev?.z, volume: ev?.strength ?? 0.8 }));
      } catch { /* opcional */ }
    }
    audio.update(dt, { state: player.state, camera, S, flock: birds[0]?.pos, hornHeld, env: env.at(camera.position.x, camera.position.z, dt), month: MONTH });
  }

  return {
    update,
    get hour() { return hour; },
    get day() { return day; },
    get night() { return S.night; },
    setHour,
    audio: { play: audio.play, toggleMute: audio.toggleMute, get muted() { return audio.muted; }, get ready() { return audio.ready; } },
  };
}

// ════════════════════════════════════════════════════════════ ENTORNO SONORO
// Qué se oye depende del sitio: densidad de edificios (pueblo / afueras), cercanía a avenidas y a la plaza.
// Rejillas de 50 m precalculadas una vez; la consulta se repite cada 0,4 s y se suaviza.
const PLAZA = { x: 32, z: 20 };
function makeEnv(town) {
  const C = 50, dens = new Map(), road = new Map();
  for (const b of town?.buildings || []) {
    const p = b.parts?.[0]?.p; if (!p || !p.length) continue;
    const k = Math.floor(p[0][0] / C) + ',' + Math.floor(p[0][1] / C); dens.set(k, (dens.get(k) || 0) + 1);
  }
  const MAJOR = { primary: 1, secondary: 1, tertiary: 0.8, trunk: 1 };
  for (const r of town?.roads || []) {
    const w = MAJOR[r.k]; if (!w || !r.p) continue;
    for (const q of r.p) { const k = Math.floor(q[0] / C) + ',' + Math.floor(q[1] / C); let L = road.get(k); if (!L) road.set(k, L = []); L.push(q[0], q[1], w); }
  }
  const out = { town: 0.5, avenue: 0, plaza: 0, field: 0 };
  let t = 0, first = true;
  function at(x, z, dt) {
    t -= dt || 0; if (t > 0 && !first) return out; t = 0.4;
    const gx = Math.floor(x / C), gz = Math.floor(z / C);
    let n = 0, best = 1e9;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      const k = (gx + i) + ',' + (gz + j);
      if (Math.abs(i) <= 1 && Math.abs(j) <= 1) n += dens.get(k) || 0;
      const L = road.get(k); if (L) for (let q = 0; q < L.length; q += 3) { const d = Math.hypot(L[q] - x, L[q + 1] - z) / L[q + 2]; if (d < best) best = d; }
    }
    const tn = clamp(n / 40, 0, 1), av = clamp(1 - (best - 15) / 140, 0, 1), pl = clamp(1 - (Math.hypot(x - PLAZA.x, z - PLAZA.z) - 25) / 70, 0, 1);
    const k = first ? 1 : 0.35; first = false;
    out.town += (tn - out.town) * k; out.avenue += (av - out.avenue) * k; out.plaza += (pl - out.plaza) * k;
    out.field = clamp(1 - out.town * 1.6, 0, 1);
    return out;
  }
  return { at };
}

// ════════════════════════════════════════════════════════════ MEDIDA SIN OÍRLO
// Monta el audio sobre un OfflineAudioContext y simula «segundos» de juego en un escenario
// ({ hour, dayK, night, e, env: {town, avenue, plaza, field}, inCar, speed, month, bellAt }), llamando a
// update() cada 50 ms de tiempo de audio (suspend/resume). Devuelve el búfer y cuántas fuentes siguen
// vivas a lo largo del tiempo (para ver que no crecen).
export async function simularAudio(ac, escenario = {}, segundos = 120) {
  const E = escenario, created = { n: 0 }, alive = { n: 0 }, curve = [];
  for (const f of ['createOscillator', 'createBufferSource']) {
    const orig = ac[f].bind(ac);
    ac[f] = () => { const n = orig(); created.n++; const st = n.start.bind(n); n.start = (...a) => { alive.n++; n.addEventListener('ended', () => alive.n--); return st(...a); }; return n; };
  }
  const A = createAudio(ac);
  const fakeCam = { position: { x: 0, z: 0 }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } };
  const car = { speed: E.speed || 0, accLong: E.inCar ? 1.5 : 0, vl: 0, hit: 0, x: 0, z: 0 };
  const state = { mode: E.inCar ? 'coche' : 'pie', speed: E.inCar ? 0 : (E.walk ?? 1.4), car };
  const S = { e: E.e ?? 40, dayK: E.dayK ?? 1, night: E.night ?? 0, hour: E.hour ?? 12 };
  const dt = 0.05, N = Math.floor(segundos / dt);
  for (let i = 1; i < N; i++) {
    const t = i * dt;
    ac.suspend(t).then(() => {
      A.update(dt, { state, camera: fakeCam, S, flock: { x: 30, z: 20 }, hornHeld: false, env: E.env, month: E.month ?? 6 });
      if (E.bellAt != null && Math.abs(t - E.bellAt) < dt / 2) A.ringHour(E.bells || 12, { x: 60, z: 0 });
      if (i % 20 === 0) curve.push(alive.n);
      ac.resume();
    });
  }
  const buffer = await ac.startRendering();
  return { buffer, created: created.n, alive: curve };
}

// ════════════════════════════════════════════════════════════ AUDIO PROCEDURAL
const VOL_KEY = 'palomaresim.volumen';
const readVolume = () => { try { const v = parseFloat(localStorage.getItem(VOL_KEY)); return Number.isFinite(v) ? clamp(v, 0, 1) : 1; } catch { return 1; } };
// injected: (Offline)AudioContext ya creado (pruebas); dest: nodo de salida (por defecto, ac.destination)
function createAudio(injected, dest) {
  let ac = null, master, sfx, amb, engBus, noiseBuf, brownBuf;
  let muted = false, paused = false, volume = typeof localStorage !== 'undefined' ? readVolume() : 1;
  const masterLevel = () => (muted || paused ? 0 : 0.9 * volume);
  let traffic = null, wind = null, cicada = null;
  const L = { x: 0, z: 0, rx: 1, rz: 0 };   // oyente (cámara) y vector derecha
  let eng = null, roll = null, screech = null, murmur = null, horn = null;
  let stepAcc = 0, birdT = 1, cricketT = [0.3, 0.7, 1.1], cooT = 6, lastHit = 0, hitCool = 0;

  const ensure = () => {
    try {
      if (!ac) build();
      else if (ac.state === 'suspended') ac.resume();
    } catch (e) { console.warn('audio', e); }
  };
  if (!injected) {
    addEventListener('pointerdown', ensure, true);
    addEventListener('keydown', ensure, true);
    addEventListener('touchstart', ensure, true);
    addEventListener('palomaresim:volumen', e => { volume = clamp(+e.detail?.volume || 0, 0, 1); applyMaster(); });
    addEventListener('palomaresim:pausa', e => { paused = !!e.detail?.paused; applyMaster(0.08); if (paused && horn) hornOff(); });
  }
  function applyMaster(tc = 0.05) { if (master) master.gain.setTargetAtTime(masterLevel(), ac.currentTime, tc); }

  function build() {
    if (injected) ac = injected;
    else { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; ac = new AC(); }
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    master = ac.createGain(); master.gain.value = masterLevel();
    master.connect(comp).connect(dest || ac.destination);
    sfx = ac.createGain(); sfx.connect(master);
    amb = ac.createGain(); amb.gain.value = 0.9; amb.connect(master);
    engBus = ac.createGain(); engBus.connect(master);
    // ruidos base
    const n = ac.sampleRate * 2;
    noiseBuf = ac.createBuffer(1, n, ac.sampleRate); brownBuf = ac.createBuffer(1, n, ac.sampleRate);
    const w = noiseBuf.getChannelData(0), b = brownBuf.getChannelData(0); let last = 0;
    for (let i = 0; i < n; i++) { w[i] = Math.random() * 2 - 1; last = (last + 0.02 * w[i]) / 1.02; b[i] = last * 3.5; }
    // motor: dos dientes de sierra + subarmónico → paso bajo; ruido de admisión
    eng = {};
    eng.o1 = osc('sawtooth', 30); eng.o2 = osc('sawtooth', 45); eng.o3 = osc('sine', 15);
    eng.g2 = gain(0.35); eng.g3 = gain(0.8);
    eng.f = ac.createBiquadFilter(); eng.f.type = 'lowpass'; eng.f.frequency.value = 400; eng.f.Q.value = 1.5;
    eng.out = gain(0);
    eng.o1.connect(eng.f); eng.o2.connect(eng.g2).connect(eng.f); eng.o3.connect(eng.g3).connect(eng.out);
    eng.f.connect(eng.out); eng.out.connect(engBus);
    eng.n = loop(noiseBuf); eng.nf = bq('bandpass', 900, 0.8); eng.ng = gain(0);
    eng.n.connect(eng.nf).connect(eng.ng).connect(engBus);
    // rodadura sobre adoquín: ruido grave modulado por los golpes de las juntas
    roll = {};
    roll.n = loop(brownBuf); roll.f = bq('lowpass', 500, 0.7); roll.g = gain(0);
    roll.lfo = osc('square', 20); roll.depth = gain(0);
    roll.n.connect(roll.f).connect(roll.g).connect(engBus);
    roll.lfo.connect(roll.depth).connect(roll.g.gain);
    // chirrido de neumáticos en derrape
    screech = { n: loop(noiseBuf), f: bq('bandpass', 1900, 9), g: gain(0) };
    screech.n.connect(screech.f).connect(screech.g).connect(engBus);
    // murmullo lejano del pueblo
    murmur = { n: loop(brownBuf), f: bq('lowpass', 380, 0.5), g: gain(0) };
    murmur.n.connect(murmur.f).connect(murmur.g).connect(amb);
    // tráfico lejano de avenida: rumor grave con un vaivén lento (coches que pasan a lo lejos)
    traffic = { n: loop(brownBuf), f: bq('lowpass', 230, 0.6), g: gain(0), lfo: osc('sine', 0.09), d: gain(0) };
    traffic.n.connect(traffic.f).connect(traffic.g).connect(amb); traffic.lfo.connect(traffic.d).connect(traffic.g.gain);
    // viento suave del campo
    wind = { n: loop(noiseBuf), f: bq('bandpass', 520, 0.45), g: gain(0), lfo: osc('sine', 0.13), d: gain(0) };
    wind.n.connect(wind.f).connect(wind.g).connect(amb); wind.lfo.connect(wind.d).connect(wind.g.gain);
    // chicharras: ruido agudo pulsado (≈ 45 Hz) con ráfagas lentas
    cicada = { n: loop(noiseBuf), f: bq('bandpass', 6200, 3.5), am: gain(0), pulse: osc('square', 46), pd: gain(0.5), g: gain(0), lfo: osc('sine', 0.21), d: gain(0) };
    cicada.n.connect(cicada.f).connect(cicada.am).connect(cicada.g).connect(amb);
    cicada.pulse.connect(cicada.pd).connect(cicada.am.gain); cicada.am.gain.value = 0.5;
    cicada.lfo.connect(cicada.d).connect(cicada.g.gain);
  }

  // helpers de nodos
  const osc = (type, f) => { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; o.start(); return o; };
  const gain = (v) => { const g = ac.createGain(); g.gain.value = v; return g; };
  const bq = (type, f, q) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const loop = (buf) => { const s = ac.createBufferSource(); s.buffer = buf; s.loop = true; s.loopStart = Math.random(); s.start(0, Math.random() * 1.5); return s; };
  const set = (p, v, tc = 0.05) => p.setTargetAtTime(v, ac.currentTime, tc);

  // salida con volumen y paneo (opcionalmente posicional)
  function out(opts = {}, bus = sfx) {
    let vol = opts.volume ?? 1, pan = opts.pan ?? 0, d = 0;
    if (Number.isFinite(opts.x) && Number.isFinite(opts.z)) {
      const dx = opts.x - L.x, dz = opts.z - L.z; d = Math.hypot(dx, dz);
      vol *= (opts.ref ?? 14) / ((opts.ref ?? 14) + d);
      pan = d > 0.5 ? clamp((dx * L.rx + dz * L.rz) / d, -1, 1) * 0.85 : 0;
    }
    const g = gain(vol), chain = [g];
    let node = g;
    if (d > 40) { const f = bq('lowpass', Math.max(700, 9000 * Math.exp(-d / 260)), 0.7); g.connect(f); node = f; chain.push(f); }
    if (ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = pan; node.connect(p); p.connect(bus); chain.push(p); }
    else node.connect(bus);
    // autodesconexión de toda la cadena (ganancia, filtro y paneo) cuando ya ha sonado
    const life = ((opts.life ?? 4) + 1) * 1000;
    if (injected && injected.suspend) pendingKill.push([ac.currentTime + life / 1000, chain]);
    else setTimeout(() => { for (const n of chain) { try { n.disconnect(); } catch { /* */ } } }, life);
    return g;
  }
  function tone(dst, type, f0, f1, t0, dur, peak, att = 0.005) {
    const o = ac.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t0); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + att); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(dst); o.start(t0); o.stop(t0 + dur + 0.05);
    return o;
  }
  function burst(dst, t0, dur, type, f, q, peak, buf = noiseBuf) {
    const s = ac.createBufferSource(); s.buffer = buf;
    const fl = bq(type, f, q); const g = ac.createGain();
    g.gain.setValueAtTime(peak, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(fl).connect(g).connect(dst); s.start(t0, Math.random() * 1.5); s.stop(t0 + dur + 0.05);
  }
  // campana: síntesis aditiva con parciales inarmónicos (hum, prime, tierce, quint, nominal…)
  function bell(dst, t0, f, vol = 1) {
    const P = [[0.5, 0.55, 7], [1, 0.5, 5], [1.183, 0.42, 4], [1.506, 0.22, 3], [2, 0.45, 2.6], [2.514, 0.16, 1.8], [2.662, 0.2, 1.6], [3.011, 0.12, 1.2], [4.166, 0.08, 0.8], [5.433, 0.05, 0.5]];
    for (const [r, a, d] of P) tone(dst, 'sine', f * r, f * r * 0.999, t0, d, a * vol * 0.5, 0.003);
    burst(dst, t0, 0.05, 'bandpass', f * 6, 2, 0.25 * vol);
  }

  const SND = {
    checkpoint(o, t) { tone(o, 'triangle', 784, 784, t, 0.18, 0.35); tone(o, 'triangle', 1175, 1175, t + 0.09, 0.35, 0.35); tone(o, 'sine', 2350, 2350, t + 0.09, 0.3, 0.08); },
    coin(o, t) { tone(o, 'square', 988, 988, t, 0.08, 0.18); tone(o, 'square', 1319, 1319, t + 0.07, 0.35, 0.18); },
    success(o, t) { [523, 659, 784, 1047].forEach((f, i) => { tone(o, 'triangle', f, f, t + i * 0.1, 0.5 + (i === 3 ? 0.5 : 0), 0.3); tone(o, 'sine', f * 2, f * 2, t + i * 0.1, 0.3, 0.06); }); },
    fail(o, t) { const f = bq('lowpass', 1400, 1); f.connect(o); tone(f, 'sawtooth', 392, 370, t, 0.25, 0.25); tone(f, 'sawtooth', 311, 262, t + 0.22, 0.55, 0.25); },
    honk(o, t, opts) {
      const d = opts.duration ?? 0.4, f = bq('lowpass', 2200, 1); f.connect(o);
      const p = opts.pitch ?? 1;
      for (const fr of [415 * p, 523 * p]) {
        const x = ac.createOscillator(); x.type = 'square'; x.frequency.value = fr;
        const g = ac.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.015);
        g.gain.setValueAtTime(0.16, t + d); g.gain.linearRampToValueAtTime(0, t + d + 0.05);
        x.connect(g).connect(f); x.start(t); x.stop(t + d + 0.1);
      }
    },
    crash(o, t, opts) {
      const k = clamp(opts.strength ?? 1, 0.2, 1.5);
      burst(o, t, 0.45 * k + 0.1, 'lowpass', 1200, 0.7, 0.9 * k, brownBuf);
      burst(o, t, 0.25, 'bandpass', 2600, 6, 0.5 * k);
      tone(o, 'sine', 90, 40, t, 0.3, 0.8 * k);
      for (const f of [1730, 2970, 4110]) tone(o, 'triangle', f, f * 0.97, t + Math.random() * 0.04, 0.3, 0.05 * k);
    },
    bell(o, t, opts) { bell(o, t, opts.freq ?? 392, 1); },
  };

  function play(name, opts = {}) {
    if (!ac || !SND[name]) return false;
    try { const o = out({ life: name === 'bell' ? 8 : 3, ...opts }); SND[name](o, ac.currentTime + 0.01, opts); return true; }
    catch (e) { console.warn('audio.play', name, e); return false; }
  }

  function ringHour(n, tower) {
    if (!ac) return;
    const o = out({ x: tower.x, z: tower.z, ref: 45, volume: 1.1, life: n * 2.4 + 8 });
    const t0 = ac.currentTime + 0.1;
    for (let i = 0; i < n; i++) bell(o, t0 + i * 2.4, 392, 1);
  }

  function hornOn() {
    if (!ac || horn) return;
    const f = bq('lowpass', 2200, 1), g = gain(0); f.connect(g).connect(sfx);
    const os = [415, 523].map(fr => { const x = osc('square', fr); x.connect(f); return x; });
    set(g.gain, 0.16, 0.01);
    horn = { os, g };
  }
  function hornOff() {
    if (!horn) return; const h = horn; horn = null;
    set(h.g.gain, 0, 0.02);
    setTimeout(() => { for (const o of h.os) { try { o.stop(); o.disconnect(); } catch { /* */ } } }, 200);
  }

  function chirpBird(t, pan, vol) {
    const o = out({ pan, volume: vol, life: 2 }, amb);
    const n = 2 + Math.floor(Math.random() * 4), base = 2600 + Math.random() * 2600;
    for (let i = 0; i < n; i++) {
      const f0 = base * (0.85 + Math.random() * 0.3), f1 = f0 * (Math.random() < 0.5 ? 1.35 : 0.7);
      tone(o, 'sine', f0, f1, t + i * (0.07 + Math.random() * 0.05), 0.05 + Math.random() * 0.05, 0.5, 0.004);
    }
  }
  function coo(t, opts) {   // arrullo de paloma: "cu-cuuu"
    const o = out({ ...opts, life: 2 }, amb);
    const f = bq('lowpass', 900, 0.7); f.connect(o);
    for (const [dt, d, f0, f1] of [[0, 0.18, 360, 330], [0.26, 0.55, 380, 300]]) {
      const x = ac.createOscillator(); x.type = 'sine'; x.frequency.setValueAtTime(f0, t + dt); x.frequency.linearRampToValueAtTime(f1, t + dt + d);
      const vib = osc('sine', 9); const vg = gain(12); vib.connect(vg).connect(x.frequency); vib.stop(t + dt + d + 0.1);
      const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t + dt); g.gain.exponentialRampToValueAtTime(0.5, t + dt + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + d);
      x.connect(g).connect(f); x.start(t + dt); x.stop(t + dt + d + 0.05);
    }
  }
  function cricket(t, pan, vol) {
    const o = out({ pan, volume: vol, life: 1 }, amb);
    const x = ac.createOscillator(); x.type = 'sine'; x.frequency.value = 4300 + Math.random() * 500;
    const g = ac.createGain(); g.gain.setValueAtTime(0, t);
    const pulses = 3 + Math.floor(Math.random() * 2);
    for (let i = 0; i < pulses; i++) {
      const a = t + i * 0.045; g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(0.5, a + 0.005); g.gain.setValueAtTime(0.5, a + 0.02); g.gain.linearRampToValueAtTime(0, a + 0.026);
    }
    x.connect(g).connect(o); x.start(t); x.stop(t + pulses * 0.045 + 0.05);
  }
  function step(t, run) {
    const o = out({ volume: run ? 0.32 : 0.22, life: 1 });
    burst(o, t, run ? 0.07 : 0.055, 'bandpass', 900 + Math.random() * 600, 1.2, 0.5);
    tone(o, 'sine', 120, 55, t, 0.07, run ? 0.5 : 0.35, 0.003);
  }

  const pendingKill = [];   // (solo pruebas offline: el tiempo es el del contexto, no el del reloj)
  const gearTop = [8, 14, 21, 29, 40, 60];
  function update(dt, { state, camera, S, flock, hornHeld, env, month }) {
    if (!ac || (ac.state !== 'running' && !injected)) return;
    if (pendingKill.length && pendingKill[0][0] <= ac.currentTime) { while (pendingKill.length && pendingKill[0][0] <= ac.currentTime) for (const n of pendingKill.shift()[1]) { try { n.disconnect(); } catch { /* */ } } }
    // oyente
    const e = camera.matrixWorld.elements;
    L.x = camera.position.x; L.z = camera.position.z;
    const rl = Math.hypot(e[0], e[2]) || 1; L.rx = e[0] / rl; L.rz = e[2] / rl;
    const t = ac.currentTime;
    const inCar = state.mode === 'coche', c = state.car || {};

    // motor
    const v = Math.abs(c.speed || 0);
    let g = 0; while (g < gearTop.length - 1 && v > gearTop[g] * 0.92) g++;
    const lo = g ? gearTop[g - 1] * 0.6 : 0, rpmN = clamp((v - lo) / (gearTop[g] - lo), 0, 1);
    const rpm = inCar ? 850 + (v < 0.3 ? 0 : 900 + 4300 * rpmN) : 0;
    const load = inCar ? clamp((c.accLong || 0) / 3.5, 0, 1) : 0;
    eng.load = lerp(eng.load || 0, load, Math.min(1, dt * 6));
    const fire = Math.max(rpm, 800) / 30;
    set(eng.o1.frequency, fire); set(eng.o2.frequency, fire * 1.5 * 1.004); set(eng.o3.frequency, fire / 2);
    set(eng.f.frequency, 220 + fire * 4 + 1600 * eng.load);
    set(eng.out.gain, inCar ? 0.09 + 0.12 * eng.load + 0.05 * rpmN : 0, 0.12);
    set(eng.nf.frequency, 600 + fire * 6); set(eng.ng.gain, inCar ? 0.02 + 0.06 * eng.load * rpmN : 0, 0.1);
    // rodadura y derrape
    const rk = inCar ? clamp(v / 22, 0, 1) : 0;
    set(roll.g.gain, rk * 0.22); set(roll.depth.gain, rk * 0.12);
    set(roll.lfo.frequency, Math.max(1, v / 0.22)); set(roll.f.frequency, 250 + v * 35);
    const slip = inCar ? clamp((Math.abs(c.vl || 0) - 1.2) / 4, 0, 1) : 0;
    set(screech.g.gain, slip * 0.12, 0.08);
    // golpes del coche del jugador
    hitCool -= dt;
    const hit = c.hit || 0;
    if (inCar && hit > 1.8 && hit > lastHit + 0.5 && hitCool <= 0) { play('crash', { strength: clamp(hit / 8, 0.25, 1.3), volume: 0.9 }); hitCool = 0.4; }
    lastHit = hit;
    if (horn && (!hornHeld || !inCar)) hornOff();

    // pasos
    if (!inCar && state.speed > 0.4) {
      const run = state.speed > 3.2, stride = run ? 1.4 : 0.72;
      stepAcc += dt * state.speed / stride;
      if (stepAcc >= 1) { stepAcc -= 1; step(t + 0.01, run); }
    } else stepAcc = 0.6;

    // ambiente según hora y sitio
    const day = S.dayK, night = S.night, E = env || { town: 0.5, avenue: 0, plaza: 0, field: 0 };
    const hourAmb = S.hour ?? 12;
    // murmullo: más en zonas pobladas y en la plaza; casi nada de madrugada
    const late = night * (hourAmb > 1 && hourAmb < 6.5 ? 1 : 0.5);
    set(murmur.g.gain, (0.012 + 0.045 * day * (0.35 + 0.65 * E.town) + 0.05 * day * E.plaza) * (1 - 0.6 * late), 0.6);
    set(murmur.f.frequency, 300 + 220 * E.plaza, 0.6);
    // tráfico lejano: junto a las avenidas, más de día
    set(traffic.g.gain, 0.06 * E.avenue * (0.25 + 0.75 * day) * (inCar ? 0.5 : 1), 0.8); set(traffic.d.gain, 0.02 * E.avenue * (0.25 + 0.75 * day), 0.8);
    // viento del campo: solo fuera del casco
    set(wind.g.gain, 0.018 * E.field, 1); set(wind.d.gain, 0.012 * E.field, 1);
    // chicharras: verano (junio–septiembre), horas de calor, más en las afueras y los parques
    const summer = month >= 5 && month <= 8 ? 1 : 0;
    const heat = summer * day * sstep(10.5, 13, hourAmb) * (1 - sstep(19.5, 21, hourAmb));
    const cic = heat * (0.35 + 0.65 * (1 - E.town * 0.7)) * (inCar ? 0.35 : 1);
    set(cicada.g.gain, 0.022 * cic, 1.2); set(cicada.d.gain, 0.01 * cic, 1.2);
    birdT -= dt;
    if (birdT <= 0) {
      const dawn = clamp(1 - Math.abs(S.e - 8) / 14, 0, 1);
      const rate = day * (0.5 + 1.5 * dawn) * (0.6 + 0.6 * (1 - E.town)) * (1 - 0.5 * E.avenue) * (1 - 0.6 * heat);
      birdT = rate > 0.05 ? (0.4 + Math.random() * 2.2) / rate : 2;
      if (rate > 0.05) chirpBird(t + 0.02, Math.random() * 1.6 - 0.8, 0.025 + Math.random() * 0.04);
    }
    cooT -= dt;
    if (cooT <= 0) {
      cooT = 5 + Math.random() * 9;
      if (day > 0.5 && flock) coo(t + 0.02, { x: flock.x, z: flock.z, ref: 25, volume: 0.35 });
    }
    for (let i = 0; i < cricketT.length; i++) {
      cricketT[i] -= dt;
      if (cricketT[i] <= 0) {
        cricketT[i] = 0.45 + Math.random() * 0.5;
        if (night > 0.3) cricket(t + 0.02, (i - 1) * 0.7, 0.018 * night * (0.6 + Math.random() * 0.6) * (0.6 + 0.7 * (1 - E.town)));
      }
    }
  }

  function toggleMute() {
    muted = !muted;
    applyMaster();
  }

  if (injected) build();
  return {
    play, ringHour, hornOn, hornOff, update, toggleMute,
    get muted() { return muted; }, get ready() { return !!ac && ac.state === 'running'; },
    get ctx() { return ac; },
  };
}
