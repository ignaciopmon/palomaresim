// Daños visibles en los vehículos del tráfico (npc.js los dibuja instanciados, todos iguales): un vehículo con
// golpes se dibuja con su propia copia de la malla, abollada donde le dieron (models.js/dentCar), y su instancia
// se oculta. Corre después de npc.js (orden alfabético de los sistemas) para copiar la pose ya calculada.
// También: humo del motor y trozos en el suelo (danos.js). Al desaparecer el vehículo (se recicla en otro
// sitio), su copia y sus daños se olvidan.
import * as THREE from 'three';
import { dentCar } from '../models.js';

export function init(ctx) {
  const { scene, terrain } = ctx;
  const stats = { copias: 0, ms: 0 };
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0), M = new THREE.Matrix4();
  let byType = null;
  function meshesOf(type) {
    if (!byType) { byType = {}; scene.traverse(o => { const m = /^npc-veh-(.+)$/.exec(o.name || ''); if (m && o.isInstancedMesh) (byType[m[1]] ||= []).push(o); }); }
    return byType[type] || [];
  }
  const clones = new Map();      // vehículo → Group
  const tail = new THREE.MeshStandardMaterial({ color: 0x6a0c0a, roughness: 0.4 });
  function makeClone(v) {
    const ms = meshesOf(v.type); if (!ms.length) return null;
    const g = new THREE.Group(); g.matrixAutoUpdate = false; g.name = 'npc-danado';
    const deform = [];
    for (const im of ms) {
      let mat = im.material;
      if (mat.isMeshBasicMaterial) mat = tail;
      else if (mat.color && mat.color.getHex() === 0xffffff && !mat.vertexColors) { mat = mat.clone(); mat.color.setHex(v.color ?? 0xffffff); }   // pintura (color por instancia)
      const m = new THREE.Mesh(im.geometry.clone(), mat); m.castShadow = true; m.receiveShadow = true;
      g.add(m); deform.push(m);
    }
    g.userData = { deform, histN: null };
    scene.add(g); stats.copias++;
    return g;
  }
  function sync(g, D) {
    const u = g.userData;
    if (u.ver === D.ver) return;
    const list = u.histN == null ? D.hist : D.pend;
    for (const d of list) dentCar(g, d.la, d.y, -d.lo, d.nla, -0.12, -d.nlo, d.r, d.d);
    D.pend.length = 0; u.histN = D.hist.length; u.ver = D.ver;
  }
  function update(dt) {
    const t0 = performance.now();
    const danos = ctx.danos;
    for (const v of ctx.npc?.vehicles || []) {
      let g = clones.get(v);
      if (!v.active || !v.dano) {
        if (g) { scene.remove(g); g.traverse(o => o.geometry?.dispose?.()); clones.delete(v); }
        if (!v.active && v.dano && !v.choque) { v.dano = null; v.dmg = 0; }
        continue;
      }
      if (!v.dano.golpes) continue;
      if (!g) { g = makeClone(v); if (!g) continue; clones.set(v, g); }
      sync(g, v.dano);
      // pose: la que npc.js acaba de escribir en su instancia; luego se oculta la instancia
      const ms = meshesOf(v.type);
      ms[0].getMatrixAt(v.slot, M);
      if (M.elements[0] !== 0 || M.elements[5] !== 0) g.matrix.copy(M);
      else g.matrix.compose(new THREE.Vector3(v.x, v.y ?? terrain.height(v.x, v.z), v.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -v.h, 0)), new THREE.Vector3(1, 1, 1));
      g.matrixWorldNeedsUpdate = true;
      for (const im of ms) { im.setMatrixAt(v.slot, ZERO); im.instanceMatrix.needsUpdate = true; }
      if (danos) { if (v.dano.fx.length) danos.fxOf(v, v.dano, v.color); danos.smoke(v, v.dano, Math.min(dt, 0.05), (v.halfL || 2) * 0.75); }
    }
    stats.ms = performance.now() - t0;
  }
  return { update, stats, clones };
}
