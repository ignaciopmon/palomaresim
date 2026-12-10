// Nubes: cúpula con ruido fractal que se desplaza despacio, teñida por el sol y apagada de noche.
import * as THREE from 'three';

export function init(ctx) {
  if (ctx.query.get('nubes') === '0') return null;
  const uni = { uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uLight: { value: new THREE.Color(1, 1, 1) }, uShade: { value: new THREE.Color(0.6, 0.66, 0.75) }, uCover: { value: 0.46 }, uAlpha: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: uni, transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec3 vDir; uniform float uTime, uCover, uAlpha; uniform vec3 uSun, uLight, uShade;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 5; k++){ s += a * n(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir); if (d.y < 0.015) discard;
        vec2 p = d.xz / (d.y + 0.12) * 1.15 + vec2(uTime * 0.006, uTime * 0.0025);
        float f = fbm(p), g = fbm(p * 2.7 + 31.0);
        float dens = smoothstep(uCover, uCover + 0.22, f * 0.78 + g * 0.22);
        float thick = smoothstep(uCover, uCover + 0.45, f);
        float sunK = pow(max(dot(d, normalize(uSun)), 0.0), 6.0);
        vec3 col = mix(uLight, uShade, thick * 0.75) + uLight * sunK * 0.35;
        float horizon = smoothstep(0.015, 0.16, d.y);
        gl_FragColor = vec4(col, dens * horizon * 0.92 * uAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3300, 32, 16), mat);
  dome.name = 'nubes'; dome.renderOrder = 2; dome.frustumCulled = false; ctx.scene.add(dome);
  // cada día amanece con un cielo distinto: de casi despejado a nubes y claros
  let lastDay = -1;
  return {
    update(dt) {
      uni.uTime.value += dt; dome.position.copy(ctx.camera.position);
      dome.scale.setScalar(Math.min(1, ctx.camera.far * 0.9 / 3300));   // con distancia de dibujo corta (calidad baja) la cúpula no se recorta; el shader solo usa la dirección
      uni.uSun.value.copy(ctx.sunDir);
      const night = ctx.ambience?.night ?? 0, day = ctx.ambience?.day ?? 0;
      if (day !== lastDay) { lastDay = day; uni.uCover.value = [0.5, 0.42, 0.58, 0.46, 0.38, 0.54, 0.62][day % 7]; }
      const k = Math.min(1.6, Math.max(0.05, ctx.sun.intensity / 2.6)) * (1 - night * 0.82);
      uni.uLight.value.copy(ctx.sun.color).lerp(new THREE.Color(1, 1, 1), 0.35).multiplyScalar(0.55 + 0.75 * k);
      uni.uShade.value.setRGB(0.52, 0.58, 0.68).multiplyScalar(0.35 + 0.75 * k).lerp(new THREE.Color(0.05, 0.07, 0.13), night * 0.9);
      if (night > 0.5) uni.uLight.value.lerp(new THREE.Color(0.16, 0.2, 0.3), (night - 0.5) * 1.8);
    },
  };
}
