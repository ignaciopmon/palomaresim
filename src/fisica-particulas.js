import * as THREE from 'three';

// Partículas ligeras en un único THREE.Points (un draw call): polvo, humo de neumático, chispas, hojas,
// humo de motor. Pool fijo, determinista (LCG), sin asignaciones por fotograma.
export const KINDS = {
  //          color             tamaño ini→fin  vida  grav  arrastre  alfa  subida
  polvo: { c: [0.80, 0.71, 0.57], s0: 0.7, s1: 3.8, life: 1.9, g: -0.15, drag: 1.6, a: 0.62, up: 0.5 },
  humo: { c: [0.9, 0.9, 0.91], s0: 0.55, s1: 3.6, life: 2.2, g: -0.25, drag: 1.4, a: 0.7, up: 0.4 },
  chispa: { c: [1.0, 0.78, 0.32], s0: 0.09, s1: 0.03, life: 0.38, g: 9.8, drag: 0.4, a: 1, up: 0 },
  hoja: { c: [0.3, 0.46, 0.17], s0: 0.26, s1: 0.22, life: 3.2, g: 1.1, drag: 2.6, a: 0.95, up: 0 },
  motor: { c: [0.2, 0.2, 0.21], s0: 0.35, s1: 2.2, life: 1.9, g: -0.9, drag: 1.2, a: 0.5, up: 0.6 },
  tierra: { c: [0.42, 0.33, 0.22], s0: 0.12, s1: 0.1, life: 0.9, g: 9.8, drag: 0.8, a: 1, up: 0 },
};

export function makeParticles(scene, N = 700) {
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), alpha = new Float32Array(N);
  const vel = new Float32Array(N * 3), life = new Float32Array(N), max = new Float32Array(N), kind = new Array(N).fill(null), seed = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
  const aSize = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage);
  const aAlpha = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', aPos); geo.setAttribute('color', aCol); geo.setAttribute('size', aSize); geo.setAttribute('alpha', aAlpha);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const uScale = { value: 400 };
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale },
    vertexShader: `uniform float uScale; attribute float size; attribute float alpha; attribute vec3 color; varying vec3 vC; varying float vA;
      void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        gl_PointSize = alpha <= 0.0 ? 0.0 : clamp(size * uScale / max(-mv.z, 0.1), 1.0, 256.0); }`,
    fragmentShader: `varying vec3 vC; varying float vA;
      void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard;
        gl_FragColor = vec4(vC, vA * (1.0 - r) ); }`,
    transparent: true, depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat); pts.name = 'fisica-particulas'; pts.frustumCulled = false; pts.renderOrder = 5;
  scene.add(pts);
  let rs = 987654321;
  const rnd = () => (rs = (rs * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let next = 0, alive = 0;
  // emite n partículas de un tipo en (x,y,z) con velocidad base (vx,vy,vz) y dispersión spread
  function emit(k, n, x, y, z, vx = 0, vy = 0, vz = 0, spread = 0.5, tint = null) {
    const K = KINDS[k]; if (!K) return;
    for (let m = 0; m < n; m++) {
      let i = -1;
      for (let t = 0; t < N; t++) { const j = (next + t) % N; if (life[j] <= 0) { i = j; break; } }
      if (i < 0) { i = next; }                     // lleno: se recicla la más antigua del turno
      next = (i + 1) % N;
      pos[i * 3] = x + (rnd() - 0.5) * spread * 0.5; pos[i * 3 + 1] = y + (rnd() - 0.5) * spread * 0.3; pos[i * 3 + 2] = z + (rnd() - 0.5) * spread * 0.5;
      vel[i * 3] = vx + (rnd() - 0.5) * spread * 2; vel[i * 3 + 1] = vy + K.up + rnd() * spread; vel[i * 3 + 2] = vz + (rnd() - 0.5) * spread * 2;
      const L = K.life * (0.7 + rnd() * 0.6); life[i] = max[i] = L; kind[i] = K; seed[i] = rnd() * 6.28;
      const c = tint || K.c, v = 0.88 + rnd() * 0.24;
      col[i * 3] = Math.min(1, c[0] * v); col[i * 3 + 1] = Math.min(1, c[1] * v); col[i * 3 + 2] = Math.min(1, c[2] * v);
      if (k === 'hoja' && rnd() < 0.35) { col[i * 3] = 0.55 * v; col[i * 3 + 1] = 0.5 * v; col[i * 3 + 2] = 0.2 * v; }
    }
  }
  function update(dt, camera, renderer) {
    const hgt = renderer?.domElement?.height || 720;
    uScale.value = hgt / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    alive = 0;
    for (let i = 0; i < N; i++) {
      if (life[i] <= 0) { if (alpha[i] !== 0) alpha[i] = 0; continue; }
      const K = kind[i];
      life[i] -= dt; alive++;
      const t = 1 - Math.max(0, life[i]) / max[i];
      const dr = Math.exp(-K.drag * dt);
      vel[i * 3] *= dr; vel[i * 3 + 2] *= dr; vel[i * 3 + 1] = vel[i * 3 + 1] * dr - K.g * dt;
      if (K === KINDS.hoja) { vel[i * 3] += Math.sin(seed[i] + t * 9) * 2.5 * dt; vel[i * 3 + 2] += Math.cos(seed[i] * 1.3 + t * 7) * 2.5 * dt; }
      pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      size[i] = K.s0 + (K.s1 - K.s0) * Math.sqrt(t);
      alpha[i] = life[i] <= 0 ? 0 : K.a * (t < 0.1 ? t / 0.1 : 1 - (t - 0.1) / 0.9);
    }
    aPos.needsUpdate = aCol.needsUpdate = aSize.needsUpdate = aAlpha.needsUpdate = true;
    pts.visible = alive > 0;
  }
  // suelo: las partículas pesadas no atraviesan el terreno
  function floor(heightFn) {
    for (let i = 0; i < N; i++) {
      if (life[i] <= 0) continue;
      const K = kind[i]; if (K.g <= 0) continue;
      const g = heightFn(pos[i * 3], pos[i * 3 + 2]) + 0.02;
      if (pos[i * 3 + 1] < g) { pos[i * 3 + 1] = g; vel[i * 3] *= 0.3; vel[i * 3 + 2] *= 0.3; vel[i * 3 + 1] = K === KINDS.chispa ? -vel[i * 3 + 1] * 0.3 : 0; }
    }
  }
  return { emit, update, floor, points: pts, get alive() { return alive; } };
}
