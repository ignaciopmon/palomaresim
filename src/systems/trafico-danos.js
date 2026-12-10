// Daños visibles en los vehículos del tráfico (npc.js los dibuja instanciados, todos iguales): un vehículo con
// golpes se dibuja con su propia copia de la malla, abollada donde le dieron (models.js/dentCar), y su instancia
// se oculta. Corre después de npc.js (orden alfabético de los sistemas) para copiar la pose ya calculada.
// También: humo del motor y trozos en el suelo (danos.js). Al desaparecer el vehículo (se recicla en otro
// sitio), su copia y sus daños se olvidan.
import * as THREE from 'three';
import { dentCar, crackMat, brokenLightMat } from '../models.js';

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
    const ms = meshesOf(v.mk || v.type); if (!ms.length) return null;
    const g = new THREE.Group(); g.matrixAutoUpdate = false; g.name = 'npc-danado';
    const deform = [];
    for (const im of ms) {
      let mat = im.material;
      if (mat.isMeshBasicMaterial) mat = tail;
      else if (mat.color && mat.color.getHex() === 0xffffff && !mat.vertexColors) { mat = mat.clone(); mat.color.setHex(v.color ?? 0xffffff); }   // pintura (color por instancia)
      const m = new THREE.Mesh(im.geometry.clone(), mat); m.castShadow = true; m.receiveShadow = true;
      g.add(m); deform.push(m);
    }
    g.userData = { deform, histN: null, rotos: makeBroken(v, g) };
    scene.add(g); stats.copias++;
    return g;
  }
  // faros y pilotos rotos (tapa oscura con el cristal saltado sobre la luz, que deja de lucir) y lunas agrietadas
  // (la misma textura de telaraña que el coche del jugador). Medidas del turismo escaladas a cada tipo.
  const OFF = new THREE.MeshStandardMaterial({ color: 0x3a1210, roughness: 0.85 });
  function makeBroken(v, g) {
    if (v.tp?.moto || v.tp?.bus || v.tp?.tractor) return null;
    const hl = v.halfL || 2.05, sw = (v.halfW || 0.9) / 0.9, van = v.type === 'van';
    const out = { faros: [], pilotos: [], wsh: null, rwin: null };
    const K = v.tp?.broken;
    if (K) {
      // según la tipología (models.js: userData.hard y la caja de cada faro y piloto): tapas oscuras sobre los
      // grupos ópticos y grietas en el parabrisas y la luneta (las furgonetas no tienen luneta)
      for (const sd of [-1, 1]) {
        const [hx, hy, hz, hw, hh] = K.head, [tx, ty, tz, tw, th] = K.tail;
        const h = new THREE.Mesh(new THREE.BoxGeometry(hw + 0.04, hh + 0.04, 0.06), brokenLightMat()); h.position.set(sd * hx, hy, hz - 0.005); h.visible = false; g.add(h); out.faros.push(h);
        const t = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.04, th + 0.04, 0.04), OFF); t.position.set(sd * tx, ty, tz + 0.01); t.visible = false; g.add(t); out.pilotos.push(t);
      }
      const crack = crackMat(), H = K.hard;
      const pane = (P, flip) => { const a = P.a, b = P.b, len = Math.hypot(a[0] - b[0], a[1] - b[1]); const m = new THREE.Mesh(new THREE.PlaneGeometry(P.w, len * 0.92), crack); m.position.set(0, (a[1] + b[1]) / 2, -(a[0] + b[0]) / 2); m.rotation.x = Math.atan2(a[0] - b[0], b[1] - a[1]) + (flip ? Math.PI : 0); m.translateZ(0.016); return m; };
      if (H?.wsh) out.wsh = pane(H.wsh, true);
      if (H?.rwin) out.rwin = pane(H.rwin, false);
      for (const m of [out.wsh, out.rwin]) if (m) { m.visible = false; g.add(m); }
      return out;
    }
    for (const sd of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.06), brokenLightMat()); h.position.set(sd * 0.6 * sw, van ? 0.78 : 0.67, -(hl + 0.005)); h.rotation.x = van ? 0 : 0.35; h.visible = false; g.add(h); out.faros.push(h);
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.22, 0.04), OFF); t.position.set(sd * (van ? 0.82 : 0.7) * sw, van ? 0.95 : 0.8, hl + 0.03); t.visible = false; g.add(t); out.pilotos.push(t);
    }
    const crack = crackMat();
    if (!van) {
      out.wsh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.0), crack); out.wsh.position.set(0, 1.2, -0.4 * hl / 2.05); out.wsh.rotation.x = Math.atan2(-0.8, -0.6); out.wsh.translateZ(0.014);
      out.rwin = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.62), crack); out.rwin.position.set(0, 1.22, 1.72 * hl / 2.05); out.rwin.rotation.x = Math.atan2(-0.56, 0.83); out.rwin.translateZ(0.014);
    } else {
      out.wsh = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.9), crack); out.wsh.position.set(0, 1.55, -(hl - 0.75)); out.wsh.rotation.x = Math.atan2(-0.9, -0.45); out.wsh.translateZ(0.02);
    }
    for (const m of [out.wsh, out.rwin]) if (m) { m.visible = false; g.add(m); }
    return out;
  }
  function syncBroken(g, D) {
    const r = g.userData.rotos; if (!r) return;
    r.faros.forEach((m, i) => { m.visible = D.faros ? !D.faros[i] : false; });
    r.pilotos.forEach((m, i) => { m.visible = D.pilotos ? !D.pilotos[i] : false; });
    if (r.wsh) r.wsh.visible = !!D.parabrisas;
    if (r.rwin) r.rwin.visible = !!D.luneta;
  }
  function sync(g, D) {
    const u = g.userData;
    if (u.ver === D.ver) return;
    syncBroken(g, D);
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
      const ms = meshesOf(v.mk || v.type);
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
