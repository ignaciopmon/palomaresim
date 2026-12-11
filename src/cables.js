import { LineBasicMaterial } from 'three';

// Las líneas WebGL siempre miden un píxel. Reducir su cobertura con la distancia
// evita dibujar el tendido del horizonte con el grosor de un cable de la calle.
export function cableMaterial(color) {
  const m = new LineBasicMaterial({ color, transparent: true, depthWrite: false });
  m.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      #ifdef USE_FOG
        diffuseColor.a *= (1. - smoothstep(90., 460., vFogDepth)) * mix(.92, .32, smoothstep(8., 95., vFogDepth));
      #endif
      #include <opaque_fragment>
    `);
  };
  return m;
}
