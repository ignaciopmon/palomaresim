import * as THREE from 'three';

// Terreno real: MDT05 del IGN remuestreado a malla de 4 m + ortofoto PNOA.
export async function loadTerrain(meta, renderer) {
  const buf = await (await fetch('data/heights.bin')).arrayBuffer();
  const h = new Float32Array(buf);
  const n = meta.grid, cell = meta.cell, half = meta.half;

  function height(x, z) {
    let fx = (x + half) / cell, fz = (z + half) / cell;
    fx = Math.min(Math.max(fx, 0), n - 1.001); fz = Math.min(Math.max(fz, 0), n - 1.001);
    const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * n + i;
    return h[o] * (1 - a) * (1 - b) + h[o + 1] * a * (1 - b) + h[o + n] * (1 - a) * b + h[o + n + 1] * a * b;
  }

  const group = new THREE.Group();
  const loader = new THREE.TextureLoader();
  const T = meta.tiles, S = meta.tile, seg = S / cell;
  const orthoTex = [];
  const aniso = renderer.capabilities.getMaxAnisotropy();
  for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) {
    const tex = loader.load(`data/ortho_${i}_${j}.jpg`);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    const x0 = -half + i * S, zN = half - (j + 1) * S;       // esquina noroeste de la tesela
    orthoTex.push({ tex, x0, zN, i, j });
    const g = new THREE.PlaneGeometry(S, S, seg, seg);
    const pos = g.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const x = x0 + S / 2 + pos.getX(k), z = zN + S / 2 - pos.getY(k);
      pos.setXYZ(k, x, height(x, z), z);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 }));
    m.receiveShadow = true;
    group.add(m);
  }
  // faldón exterior para que el borde del recorte no se vea cortado en seco
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ color: 0x8f9a6c, roughness: 1 }));
  skirt.rotation.x = -Math.PI / 2; skirt.position.y = 14;
  group.add(skirt);

  // tesela de ortofoto que cubre un punto (para texturizar tejados)
  function tileAt(x, z) {
    const i = Math.min(T - 1, Math.max(0, Math.floor((x + half) / S)));
    const j = Math.min(T - 1, Math.max(0, Math.floor((half - z) / S)));
    return orthoTex[i * T + j];
  }
  return { group, height, tileAt, S };
}
