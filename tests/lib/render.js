// 8. Rendimiento estructural (renderer.info) y 9. capturas de referencia. Estas sí dibujan (render por software, lento).
import fs from 'node:fs';
import path from 'node:path';

// cam = x, altura sobre el terreno, z, objetivo x, altura objetivo, objetivo z   (mismo formato que ?cam=)
export const STRUCT_CAMS = {
  plaza: '-5,22,55,25,0,22',                       // Plaza de Andalucía y Ayuntamiento
  benacazon: '-1060,18,560,-1000,0,500',           // C. Benacazón (Las Lomas)
  aljarafe: '-640,15,500,-540,0,470',              // Avda. del Aljarafe
};
export const SHOT_CAMS = {
  ...STRUCT_CAMS,
  'plaza-peaton': '25.7,1.7,36.2,53.2,1.5,24.3',   // a pie junto a la plaza
  'moreras-juegos': '27,2,76,45,1.4,84',
  'gines-juegos': '-353,4,678,-388,1.3,692',
  'rosado-pista': '-478,2,-425,-450,1,-425',
  'aljarafe-paso': '-1231,2.3,327,-1282,1.8,306',
  'polideportivo-campo': '-943,51,1251,-876,0,1298',
  'santiponce-jardines': '-1134,2.4,527,-1085,1.4,556',
  'lirios-patios': '-952,12,1133,-879,1,1108',
  'loma-verdejana': '209,1.85,260,218,1.5,200',
  'casco-aereo': '-120,220,320,30,0,20',
  'lomas-aereo': '-600,200,750,-820,0,440',
};

async function settle(G, cam, maxMs) {
  return G.ev(async ([cam, maxMs]) => {
    const g = window.__game, f = cam.split(',').map(Number);
    g.freeCam = f;
    g.camera.position.set(f[0], g.terrain.height(f[0], f[2]) + f[1], f[2]);
    g.camera.lookAt(f[3], g.terrain.height(f[3], f[5]) + f[4], f[5]);
    g.plan(f[0], f[2], true);
    const t0 = performance.now(); let n = 0;
    // carga diferida: pasos sin dibujar hasta que no quede nada pendiente en el stream
    while (performance.now() - t0 < maxMs) {
      for (let i = 0; i < 10; i++) g.step(1 / 60, false);
      n++;
      g.stream?.flush?.(500, 400);
      if (n > 5 && !(g.stream?.pending > 0)) break;
      await new Promise(r => setTimeout(r, 0));
    }
    return { pending: g.stream?.pending ?? null, ms: Math.round(performance.now() - t0) };
  }, [cam, maxMs]);
}

// calidad: 'media' (por defecto del juego; claves render.<cámara>.*) u otra (claves render.<calidad>.<cámara>.*).
// Además del total (pase principal + sombras) mide el pase de sombras por separado: se dibuja una vez con el
// mapa de sombras anulado (solo pase principal) y la sombra es la diferencia.
export async function estructura(G, R, calidad = 'media') {
  const gr = 'render';
  for (const [name, cam] of Object.entries(STRUCT_CAMS)) {
    const st = await settle(G, cam, 60000);
    const r = await G.ev(() => {
      const g = window.__game, i = g.renderer.info, sm = g.renderer.shadowMap;
      const draw = () => { if (g.ctx.renderFrame) g.ctx.renderFrame(1 / 60); else g.renderer.render(g.scene, g.camera); };
      i.autoReset = false; i.reset();
      sm.needsUpdate = true;
      draw();
      const o = { calls: i.render.calls, tris: i.render.triangles, geoms: i.memory.geometries, tex: i.memory.textures, prog: i.programs?.length ?? null };
      const smr = sm.render; sm.render = () => { };            // solo el pase principal
      i.reset(); draw(); sm.render = smr;
      o.mainCalls = i.render.calls; o.mainTris = i.render.triangles;
      o.shCalls = o.calls - o.mainCalls; o.shTris = o.tris - o.mainTris;
      o.pr = g.renderer.getPixelRatio(); o.sm = g.ctx.sun?.shadow?.mapSize?.x ?? null;
      o.heapMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
      i.autoReset = true; return o;
    });
    console.log(`    cámara ${name} (${calidad}): ${JSON.stringify(r)} (carga diferida ${st.ms} ms, pendientes ${st.pending})`);
    const p = calidad === 'media' ? `render.${name}.` : `render.${calidad}.${name}.`, q = calidad === 'media' ? name : calidad + ' ' + name;
    R.check(p + 'drawCalls', { group: gr, label: `draw calls (${q})`, value: r.calls, rel: 0.15 });
    R.check(p + 'triangulos', { group: gr, label: `triángulos (${q})`, value: r.tris, rel: 0.15 });
    R.check(p + 'sombraTriangulos', { group: gr, label: `triángulos del pase de sombras (${q})`, value: r.shTris, rel: 0.2 });
    R.check(p + 'sombraFraccion', { group: gr, label: `sombras / pase principal, triángulos (${q})`, value: +(r.shTris / Math.max(1, r.mainTris)).toFixed(2), rel: 0.2, slack: 0.05 });
    R.check(p + 'geometrias', { group: gr, label: `geometrías en memoria (${q})`, value: r.geoms, rel: 0.15 });
    R.check(p + 'texturas', { group: gr, label: `texturas en memoria (${q})`, value: r.tex, rel: 0.15 });
    R.check(p + 'programas', { group: gr, label: `programas de shader (${q})`, value: r.prog, rel: 0.15, slack: 3 });
  }
}

export async function capturas(G, R, outDir) {
  const gr = 'capturas';
  const dir = path.join(outDir, 'shots'); fs.mkdirSync(dir, { recursive: true });
  let ok = 0;
  for (const [name, cam] of Object.entries(SHOT_CAMS)) {
    try {
      await settle(G, cam, 45000);
      await G.ev(() => { const g = window.__game; for (let i = 0; i < 2; i++) { if (g.ctx.renderFrame) g.ctx.renderFrame(1 / 60); else g.renderer.render(g.scene, g.camera); } });
      await G.page.screenshot({ path: path.join(dir, name + '.png'), timeout: 240000 });
      ok++;
    } catch (e) { if (e.crash) throw e; console.log(`    captura ${name} falló: ${e.message.split('\n')[0]}`); }
  }
  R.check('capturas.guardadas', { group: gr, label: `capturas en ${path.relative(process.cwd(), dir)}/ (comparación visual humana)`, value: ok, eq: Object.keys(SHOT_CAMS).length });
}
