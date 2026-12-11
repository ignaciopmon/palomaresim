// Grupos de pruebas. Cada uno recibe (G, R): G = página del juego (browser.js), R = Report.
import fs from 'node:fs';

const HARNESS = fs.readFileSync(new URL('./harness.page.js', import.meta.url), 'utf8');
export async function inject(G) { if (!G.harness) { await G.page.addScriptTag({ content: HARNESS }); G.harness = true; } }

const sysErrors = ws => ws.filter(w => /^(sistema |módulo |error en )/.test(w));

// ───────────────────────────── 2. ARRANQUE ─────────────────────────────
export async function arranque(G, R) {
  const gr = 'arranque';
  R.check('arranque.tiempoCarga', { group: gr, label: 'tiempo hasta window.__game', value: +(G.loadMs / 1000).toFixed(1), unit: 's', rel: 0.5, slack: 5, noisy: true });
  R.check('arranque.erroresConsola', { group: gr, label: 'console.error durante la carga', value: G.errors.length, eq: 0, detail: G.errors.slice(0, 3).join(' | ') });
  R.check('arranque.pageerror', { group: gr, label: 'excepciones sin capturar', value: G.pageErrors.length, eq: 0, detail: G.pageErrors.slice(0, 2).join(' | ') });
  const ini = sysErrors(G.warnings);
  R.check('arranque.sistemasConExcepcion', { group: gr, label: 'sistemas/módulos que lanzaron en init', value: ini.length, eq: 0, detail: ini.slice(0, 3).join(' | ') });
  const o = await G.ev(() => {
    const g = window.__game, t = g.town || {};
    if (window.gc) { window.gc(); window.gc(); }     // heap tras GC (Chromium con --js-flags=--expose-gc): menos ruido
    return {
      heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
      b: t.buildings?.length, p: t.parcels?.length, r: t.roads?.filter(r => r.k !== 'fuera' && r.p?.length).length, fuera: t.roads?.filter(r => r.k === 'fuera').length,
      muni: !!t.muni?.inside, sys: (g.systems || []).map(s => s._name), files: null,
    };
  });
  R.check('arranque.heapMB', { group: gr, label: 'heap JS tras cargar', value: o.heap, unit: 'MB', rel: 0.15 });
  R.check('arranque.edificios', { group: gr, label: 'edificios tras el recorte al término', value: o.b, band: 0.15 });
  R.check('arranque.vias', { group: gr, label: 'vías dentro del término', value: o.r, band: 0.15 });
  R.check('arranque.parcelas', { group: gr, label: 'parcelas tras el recorte', value: o.p, band: 0.15 });
  R.check('arranque.recorteTermino', { group: gr, label: 'recorte al término aplicado (town.muni y vías fuera)', value: o.muni && o.fuera > 0 ? 1 : 0, eq: 1, detail: `muni=${o.muni} víasFuera=${o.fuera}` });
  R.check('arranque.sistemas', { group: gr, label: 'sistemas cargados', value: o.sys.length, relMin: 0, detail: o.sys.join(',') });
  G.sysNames = o.sys;
}

// ───────────────────────────── 7. GEOMETRÍA DEL MUNDO ─────────────────────────────
export async function geometria(G, R) {
  const gr = 'geometria';
  await inject(G);
  const o = await G.ev(() => {
    const g = window.__game, T = window.__T, out = {};
    // mobiliario urbano: validador de props-street (counts.malColocados)
    let st = null; g.scene.traverse(o => { if (!st && o.userData?.stats && 'malColocados' in o.userData.stats) st = o.userData.stats; });
    if (!st) { const p = g.scene.children.find(o => o.userData?.counts && 'malColocados' in o.userData.counts); if (p) st = p.userData.counts; }
    out.mob = st ? { n: st.malColocados, tipos: st.malColocadosPorTipo || null } : { na: 'userData.stats.malColocados (props-street)' };
    // Atravesar los accesos desde la acera, con el mismo colisionador del jugador.
    // Al lado debe seguir habiendo malla, y el patio junto a El Caballo sigue cerrado.
    const crosses = (...p) => g.ctx.collider.crosses(...p);
    out.blocked = [
      [-378,663,-381,670], [-346,678,-350,684],    // Gines
      [-474,-523,-469,-515], [-416,-452,-409,-455], // Rosado
      [-1512,482,-1508,490], [-1842,651,-1838,660], // San Antonio
      [-819,398,-814,400],                         // Gelves
    ].filter(([x,z,bx,bz]) => {
      if (crosses(x,z,bx,bz)) return true;
      // WALK.r de player.js. Un hueco puede dejar pasar un rayo, pero rozar
      // al jugador con un poste, una papelera o un árbol.
      for (let i=0; i<=50; i++) {
        const p = { x:x+(bx-x)*i/50, z:z+(bz-z)*i/50 };
        if (g.ctx.collider.resolve(p,.32,{ mask:1, skipCars:true })) return true;
      }
      return false;
    });
    out.missing = [
      [-395,654,-395,661], [-495,-514,-495,-502], [-996,-57,-1003,-50],
    ].filter(p => !crosses(...p));
    out.games = g.town.areas.filter(a => a.k === 'playground' && a.p.some(([x,z]) => x > -395 && x < -350 && z > 680 && z < 712)).length;
    // Medir los troncos con colisión después de aplicar las fichas y los hitos.
    const { inRoadway, rwEdges } = g.ctx.streets;
    const trees = g.ctx.collider.circles.filter(c => c.ref?.kind === 'arbol');
    const reserved = [...g.town.pools, ...g.town.areas.filter(a => /^(pitch|swimming_pool|fountain|playground)$/.test(a.k))];
    out.trees = trees.length;
    out.roadTrees = trees.filter(c => inRoadway(c.x,c.z)).length;
    out.fieldTrees = trees.filter(c => reserved.some(a => T.pip(c.x,c.z,a.p) && !a.h?.some(h => T.pip(c.x,c.z,h)))).length;
    out.roadWalls = 0;
    for (const s of g.ctx.collider.segs) {
      if (!s.tipo || s.tipo === 'equipamiento') continue;
      for (const t of [0,.25,.5,.75,1]) {
        const x = s[0]+(s[2]-s[0])*t, z = s[1]+(s[3]-s[1])*t;
        if (inRoadway(x,z) && rwEdges.dist(x,z,.2) > .15) { out.roadWalls++; break; }
      }
    }
    out.aljarafe = g.town.crossings.filter(q => Math.hypot(q.px+1243,q.pz-326) < 6);
    out.trunks = 0;
    g.scene.traverse(o => {
      if (!o.isInstancedMesh || !/^trees-[a-z]+$/.test(o.name)) return;
      const m = o.instanceMatrix.array;
      for (let i=0; i<o.count; i++) {
        const x = m[i*16+12], z = m[i*16+14];
        if ((x > -379 && x < -364 && z > 692 && z < 702) || (x > 31 && x < 52 && z > 80 && z < 88)) out.trunks++;
      }
    });
    // coches aparcados
    const pk = g.scene.getObjectByName('parked-cars');
    if (!pk?.userData?.cars) out.pk = { na: "scene 'parked-cars'.userData.cars" };
    else {
      let centro = 0, huella = 0; const ej = [];
      for (const c of pk.userData.cars) {
        if (T.inBld(c.x, c.z)) { centro++; if (ej.length < 4) ej.push([+c.x.toFixed(1), +c.z.toFixed(1)]); }
        if (T.footHit({ x: c.x, z: c.z, h: c.heading, halfL: 2.0, halfW: 0.85 }, 0.3)) huella++;
      }
      out.pk = { n: pk.userData.cars.length, centro, huella, ej };
    }
    // terreno: 200 puntos de una rejilla dentro del término
    const M = g.town.muni;
    if (typeof g.terrain?.height !== 'function') out.ter = { na: 'terrain.height' };
    else {
      const [x0, z0, x1, z1] = M?.bbox || [-1500, -1500, 1500, 1500];
      let n = 0, bad = 0; const ej = [];
      for (let k = 30; k <= 60 && n < 200; k += 5) {
        n = 0; bad = 0; ej.length = 0;
        for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
          const x = x0 + (x1 - x0) * (i + 0.5) / k, z = z0 + (z1 - z0) * (j + 0.5) / k;
          if (M?.inside && !M.inside(x, z)) continue;
          n++; const h = g.terrain.height(x, z);
          if (!Number.isFinite(h) || h < -50 || h > 400) { bad++; if (ej.length < 3) ej.push([Math.round(x), Math.round(z), h]); }
        }
      }
      out.ter = { n, bad, ej };
    }
    // hitos
    const lm = g.scene.getObjectByName('landmarks');
    if (!lm) out.lm = { na: "scene 'landmarks'" };
    else { let n = 0; lm.traverse(o => { if (o.isMesh) n++; }); out.lm = { n }; }
    // carriles del tráfico: puntos dentro de edificios / fuera del término
    out.lanes = T.trafficNA ? { na: T.trafficNA } : T.laneStats();
    // Comprobar el mapa después de girar y reutilizar las teselas de la caché.
    // En Chromium podían quedar solo el aro, la flecha y un cuadrante del mapa.
    const mini = document.querySelector('.hud-minimap canvas');
    out.holes = 0;
    for (const heading of [0,1.9,-.6]) {
      g.ctx.hud.update({x:27, z:76, heading, mode:'pie', speed:0});
      const n = Math.floor(mini.width/2);
      const pixels = mini.getContext('2d').getImageData(n>>1,n>>1,n,n).data;
      for (let i=3; i<pixels.length; i+=4) if (pixels[i]<250) out.holes++;
    }
    const player = g.player.state;
    g.ctx.hud.update({ x:player.x, z:player.z, heading:player.camYaw, mode:player.mode, speed:player.speed });
    return out;
  });
  R.check('geometria.minimapa', { group: gr, label: 'píxeles transparentes en el centro del minimapa', value: o.holes, eq: 0 });
  R.check('geometria.pasosParques', { group: gr, label: 'accesos a parques bloqueados', value: o.blocked.length, eq: 0, detail: JSON.stringify(o.blocked) });
  R.check('geometria.cierres', { group: gr, label: 'cierres laterales perdidos', value: o.missing.length, eq: 0, detail: JSON.stringify(o.missing) });
  R.check('geometria.juegosGines', { group: gr, label: 'zona de juegos de Gines en el mapa', value: o.games, eq: 1 });
  R.check('geometria.arbolesJuegos', { group: gr, label: 'árboles sobre el caucho de Gines y Las Moreras', value: o.trunks, eq: 0 });
  R.check('geometria.troncos', { group: gr, label: 'troncos con colisión examinados', value: o.trees, min: 10000 });
  R.check('geometria.arbolesCalzada', { group: gr, label: 'troncos dentro del asfalto', value: o.roadTrees, eq: 0 });
  R.check('geometria.arbolesPistas', { group: gr, label: 'troncos dentro de pistas, piscinas, fuentes o juegos', value: o.fieldTrees, eq: 0 });
  R.check('geometria.tapiasCalzada', { group: gr, label: 'tramos de cerramiento a más de 15 cm dentro del asfalto', value: o.roadWalls, eq: 0 });
  R.check('geometria.pasoAljarafe', { group: gr, label: 'un solo paso para los dos sentidos del Aljarafe', value: o.aljarafe.length === 1 && o.aljarafe[0].paired ? 1 : 0, eq: 1 });
  if (o.mob.na) R.na('geometria.mobiliarioMalColocado', gr, '', o.mob.na);
  else R.check('geometria.mobiliarioMalColocado', { group: gr, label: 'mobiliario en edificio/calzada/isleta/parcela', value: o.mob.n ?? 0, max: 0, detail: o.mob.tipos ? JSON.stringify(o.mob.tipos) : '' });
  if (o.pk.na) R.na('geometria.aparcadosEnEdificio', gr, '', o.pk.na);
  else {
    R.check('geometria.aparcadosEnEdificio', { group: gr, label: 'coches aparcados con el centro dentro de un edificio', value: o.pk.centro, eq: 0, detail: 'ej. ' + JSON.stringify(o.pk.ej) + ` de ${o.pk.n}` });
    R.check('geometria.aparcadosHuella', { group: gr, label: 'coches aparcados con la huella (−0,3 m) tocando un edificio', value: o.pk.huella, rel: 0, slack: 2 });
  }
  if (o.ter.na) R.na('geometria.terrenoNoFinito', gr, '', o.ter.na);
  else {
    R.check('geometria.terrenoMuestras', { group: gr, label: 'puntos de terreno muestreados dentro del término', value: o.ter.n, min: 200 });
    R.check('geometria.terrenoNoFinito', { group: gr, label: 'terrain.height no finito o absurdo', value: o.ter.bad, eq: 0, detail: JSON.stringify(o.ter.ej) });
  }
  if (o.lm.na) R.na('geometria.hitosMallas', gr, '', o.lm.na);
  else R.check('geometria.hitosMallas', { group: gr, label: 'mallas en el grupo landmarks', value: o.lm.n, min: 101 });
  if (o.lanes.na) R.na('geometria.carrilesEnEdificio', gr, '', o.lanes.na);
  else {
    R.check('geometria.carrilesEnEdificio', { group: gr, label: 'puntos de carril dentro de edificios', value: o.lanes.inBldPts, rel: 0, slack: 0 });
    R.check('geometria.carrilesFueraTermino', { group: gr, label: 'puntos de carril a > 40 m fuera del término', value: o.lanes.outMuniPts, eq: 0 });
  }
}

// ───────────────────────────── 3. SIMULACIÓN ─────────────────────────────
export async function simulacion(G, R) {
  const gr = 'simulacion';
  await inject(G);
  const e0 = G.errors.length, p0 = G.pageErrors.length, w0 = G.warnings.length;
  let err = null, steps = 0, nan = null, ms = 0;
  for (let k = 0; k < 6 && !err; k++) {
    const r = await G.ev(() => {
      const g = window.__game, t0 = performance.now(); let i = 0;
      try { for (; i < 150; i++) g.step(1 / 30, false); } catch (e) { return { i, err: e.message + ' @ ' + (e.stack || '').split('\n').slice(1, 3).join(' ').trim(), ms: performance.now() - t0 }; }
      return { i, ms: performance.now() - t0, nan: window.__T.nanScan() };
    });
    steps += r.i; ms += r.ms; if (r.err) err = r.err; else if (r.nan.nBad && !nan) nan = r.nan;
  }
  R.check('simulacion.pasos', { group: gr, label: 'pasos de 1/30 s sin excepción', value: steps, eq: 900, detail: err || '' });
  R.check('simulacion.nan', { group: gr, label: 'posiciones NaN (jugador, vehículos, peatones)', value: nan ? nan.nBad : 0, eq: 0, detail: nan ? nan.bad.join(',') : '' });
  const wrongWheels = await G.ev(() => {
    const g = window.__game, cars = g.ctx.npc.vehicles.filter(v => v.active);
    const count = cars.reduce((n,v) => n+v.tp.wheels.length,0);
    const wheels = g.scene.children.filter(m => m.name === 'npc-wheels');
    return wheels.length === 2 && wheels.every(m => m.count === count) ? 0 : 1;
  });
  R.check('simulacion.ruedas', { group: gr, label: 'neumáticos y llantas de vehículos activos', value: wrongWheels, eq: 0 });
  const ent = await G.ev(() => window.__T.nanScan());
  R.check('simulacion.vehiculosActivos', { group: gr, label: 'vehículos activos tras 30 s', value: ent.nv, min: 1 });
  R.check('simulacion.peatonesActivos', { group: gr, label: 'peatones activos tras 30 s', value: ent.np, min: 1 });
  const sysErr = await G.ev(() => (window.__game.systems || []).filter(s => s._err).map(s => s._name));
  const w = sysErrors(G.warnings.slice(w0));
  R.check('simulacion.sistemasConError', { group: gr, label: 'sistemas que lanzaron en update', value: sysErr.length + w.filter(x => /^error en/.test(x)).length, eq: 0, detail: sysErr.join(',') + ' ' + w.slice(0, 2).join(' | ') });
  R.check('simulacion.erroresConsola', { group: gr, label: 'console.error + pageerror durante la simulación', value: G.errors.length - e0 + G.pageErrors.length - p0, eq: 0, detail: G.errors.slice(e0).concat(G.pageErrors.slice(p0)).slice(0, 3).join(' | ') });
  R.check('simulacion.msPorPaso', { group: gr, label: 'tiempo medio de g.step sin render', value: +(ms / Math.max(1, steps)).toFixed(1), unit: 'ms', rel: 0.6, slack: 3, noisy: true });
}

// ───────────────────────────── 4. TRÁFICO ─────────────────────────────
export const ZONES = { casco: [20, 18], lomas: [-780, 430] };
export async function trafico(G, R, { secs = 180 } = {}) {
  const gr = 'trafico';
  await inject(G);
  const na = await G.ev(() => window.__T.trafficNA);
  if (na) { R.na('trafico', gr, '', na); return; }
  for (const [name, [x, z]] of Object.entries(ZONES)) {
    const t0 = Date.now();
    let r;
    try {
      await G.ev(([x, z]) => { window.__T.tp(x, z, 0.7); window.__T.run(15); window.__T.reset(); }, [x, z]);
      for (let k = 0; k < secs / 20; k++) await G.ev(() => { window.__game.player.state.camYaw += 1.1; window.__T.run(20); });
      r = await G.ev(() => window.__T.report());
    } catch (e) { if (e.crash) throw e; R.fail(`trafico.${name}`, gr, '', 'excepción: ' + e.message.split('\n')[0]); continue; }
    const note = k => r.notes.filter(n => n[0] === k).slice(0, 3).map(n => JSON.stringify(n.slice(1))).join(' ');
    console.log(`    zona ${name}: ${r.simT} s simulados en ${((Date.now() - t0) / 1000).toFixed(0)} s reales, ${r.avgVeh} vehículos de media`);
    const p = `trafico.${name}.`;
    R.check(p + 'vehiculosMedios', { group: gr, label: 'vehículos activos de media', value: r.avgVeh, min: 3 });
    R.check(p + 'enEdificio', { group: gr, label: 'vehículos que entran en un edificio (eventos)', value: r.inBldEv, eq: 0, detail: note('edificio') + note('edificioPatrulla') });
    R.check(p + 'solapes', { group: gr, label: 'solapes entre vehículos > 0,3 m (eventos)', value: r.overlaps, eq: 0, detail: note('solape') });
    R.check(p + 'fueraTermino', { group: gr, label: 'vehículos a > 40 m fuera del término (vías k:fuera)', value: r.outMuniEv, eq: 0, detail: note('fueraTermino') });
    R.check(p + 'nan', { group: gr, label: 'vehículos con NaN', value: r.nan, eq: 0 });
    R.check(p + 'fraccionParado', { group: gr, label: 'fracción del tiempo parado (sin buses)', value: r.stoppedFrac, max: 0.6, rel: 1.0, slack: 0.1, noisy: true });
    R.check(p + 'salidasCalzada', { group: gr, label: 'salidas de calzada (eventos)', value: r.offroadEv, rel: 1.0, slack: 10, noisy: true, detail: note('calzada') });
    R.check(p + 'atascos30s', { group: gr, label: 'vehículos parados > 30 s', value: r.jams30, rel: 1.0, slack: 6, noisy: true });
  }
}

// ───────────────────────────── 5. AUTOBÚS ─────────────────────────────
export async function autobus(G, R, { secs = 360 } = {}) {
  const gr = 'autobus';
  await inject(G);
  const na = await G.ev(() => window.__T.need('__game.ctx.npc.bus.lines', '__game.ctx.npc.bus.dbg.spawn', '__game.ctx.autobus.board', '__game.ctx.npc.graph.raster'));
  if (na) { R.na('autobus', gr, '', na); return; }
  const lines = await G.ev(() => window.__game.ctx.npc.bus.lines.map(l => ({ id: l.id, stops: l.stops.length, T: l.T })));
  R.check('autobus.trazados', { group: gr, label: 'líneas de autobús', value: lines.length, min: 2, detail: lines.map(l => l.id + ':' + l.stops + 'paradas').join(' ') });
  for (let li = 0; li < lines.length; li++) {
    const t0 = Date.now();
    const id = lines[li].id.replace(/[^\w]/g, '');
    let r;
    try {
      await G.ev(li => {
        const g = window.__game, B = g.ctx.npc.bus, line = B.lines[li], ps = g.player.state;
        if (ps.mode === 'coche') g.player.exitCar?.(true);
        const v = B.dbg.spawn(line, 0, 5);
        window.__bus = { v, line, visited: [], last: null, inBld: 0, out: 0, notes: [], t: 0 };
        if (!v) return;
        ps.x = v.x; ps.z = v.z; g.ctx.autobus.board(v);
      }, li);
      for (let k = 0; k < secs / 30; k++) {
        r = await G.ev(() => {
          const g = window.__game, T = window.__T, b = window.__bus, v = b.v, B = g.ctx.npc.bus;
          if (!v) return { err: 'B.dbg.spawn no devolvió autobús' };
          for (let i = 0; i < 600; i++) {
            T.sys(0.05); b.t += 0.05;
            if (!v.active) { b.notes.push('desactivado@' + b.t.toFixed(0)); break; }
            const at = v.bus?.at; if (at && at !== b.last) { b.visited.push(at.name); b.last = at; }
            if (T.footHit(v)) { if (b.inBld++ < 2) b.notes.push(`edificio(${v.x.toFixed(0)},${v.z.toFixed(0)})@${b.t.toFixed(0)}`); }
            const inM = B.dbg.inMuni ? B.dbg.inMuni(v.x, v.z) : T.inMuni(v.x, v.z);
            if (!inM) { if (b.out++ < 2) b.notes.push(`fuera(${v.x.toFixed(0)},${v.z.toFixed(0)})@${b.t.toFixed(0)}`); }
            if (!Number.isFinite(v.x)) { b.notes.push('NaN'); break; }
          }
          const nm = b.line.stops.map(q => q.name), i0 = nm.indexOf(b.visited[0]);
          let inOrder = 0; if (i0 >= 0) { inOrder = 1; for (let k = 1; k < b.visited.length; k++) { if (b.visited[k] === nm[(i0 + k) % nm.length]) inOrder++; else break; } }
          return { t: b.t, visited: b.visited.length, inOrder, inBld: b.inBld, out: b.out, notes: b.notes.slice(0, 4), active: v.active, names: b.visited.slice(0, 12) };
        });
        if (r.err || !r.active) break;
      }
      await G.ev(() => { try { window.__game.ctx.autobus.alight(); } catch (e) { } });
    } catch (e) { if (e.crash) throw e; R.fail(`autobus.${id}`, gr, '', 'excepción: ' + e.message.split('\n')[0]); continue; }
    if (r.err) { R.fail(`autobus.${id}.paradas`, gr, '', r.err); continue; }
    console.log(`    línea ${lines[li].id}: ${r.t.toFixed(0)} s simulados en ${((Date.now() - t0) / 1000).toFixed(0)} s reales · ${r.names.join(' → ')}`);
    const p = `autobus.${id}.`;
    R.check(p + 'paradasEnOrden', { group: gr, label: `paradas visitadas en orden en ${secs / 60} min`, value: r.inOrder, min: 2, relMin: 0.4, detail: `visitadas ${r.visited}; ${r.notes.join(' ')}` });
    R.check(p + 'enEdificio', { group: gr, label: 'pasos con el autobús dentro de un edificio', value: r.inBld, eq: 0, detail: r.notes.join(' ') });
    R.check(p + 'fueraTermino', { group: gr, label: 'pasos con el autobús fuera del término', value: r.out, eq: 0, detail: r.notes.join(' ') });
  }
}

// ───────────────────────────── 6. JUGABILIDAD ─────────────────────────────
// (página abierta con policia=0 y x=20&z=18)
export async function jugabilidad(G, R) {
  const gr = 'juego';
  await inject(G);
  const na = await G.ev(() => window.__T.need('__game.player.state.car', '__game.player.enterCar', '__game.player.resetCarVert', '__game.ctx.collider.segs', '__game.ctx.collider.clearance', '__game.player.inBuilding'));
  // ── choque contra muro a 60 km/h
  if (na) R.na('juego.choqueMuro', gr, '', na);
  else {
    const r = await G.ev(() => {
      const g = window.__game, P = g.player, s = P.state, col = g.ctx.collider, c = s.car;
      for (const v of g.ctx.npc?.vehicles || []) { v.active = false; v.retryT = 1e9; }
      let w = null;
      for (let i = 0; i < col.segs.length && !w; i++) {
        const sg = col.segs[i]; if (sg.body != null) continue;
        const L = Math.hypot(sg[2] - sg[0], sg[3] - sg[1]); if (L < 7) continue;
        const mx = (sg[0] + sg[2]) / 2, mz = (sg[1] + sg[3]) / 2; if (Math.hypot(mx - 20, mz - 18) > 150) continue;
        const nx = -(sg[3] - sg[1]) / L, nz = (sg[2] - sg[0]) / L;
        for (const sgn of [1, -1]) {
          const ax = mx + nx * sgn * 16, az = mz + nz * sgn * 16;
          if (col.crosses(mx + nx * sgn * 0.3, mz + nz * sgn * 0.3, ax, az)) continue;
          if (col.clearance(ax, az, 3) < 2.5 || col.clearance(mx + nx * sgn * 8, mz + nz * sgn * 8, 3) < 2.5) continue;
          if (P.inBuilding(ax, az) || P.inBuilding(mx + nx * sgn * 3, mz + nz * sgn * 3)) continue;
          w = { mx, mz, nx: nx * sgn, nz: nz * sgn }; break;
        }
      }
      if (!w) return { err: 'sin muro candidato a < 150 m de la plaza' };
      if (s.mode !== 'coche') { s.x = c.x + 1.6; s.z = c.z; P.enterCar(c); }
      const kmh = 60;
      c.x = w.mx + w.nx * 9; c.z = w.mz + w.nz * 9; c.heading = Math.atan2(-w.nx, w.nz); c.speed = kmh / 3.6; c.vl = 0; c.yawRate = 0; c.steer = 0;
      P.resetCarVert(c); c.px = c.x; c.pz = c.z;
      if (c.dano) { for (const k of Object.keys(c.dano.crush || {})) c.dano.crush[k] = 0; c.dano.motor = 1; c.dano.calado = false; c.dano.golpes = 0; }
      c.dmg = 0; s.salud = 100; s.ko = 0;
      let minDist = 1e9, through = false, nan = false;
      const cross = () => { const fx = Math.sin(c.heading), fz = -Math.cos(c.heading); for (const [o, l] of [[1.4, 0.6], [1.4, -0.6], [0, 0]]) if (P.inBuilding(c.x + fx * o - fz * l, c.z + fz * o + fx * l)) return true; return false; };
      for (let i = 0; i < 120; i++) {
        g.step(1 / 60, false);
        const dist = (c.x - w.mx) * w.nx + (c.z - w.mz) * w.nz; minDist = Math.min(minDist, dist);
        if (cross() || dist < 0) through = true;
        if (![c.x, c.z, c.speed].every(Number.isFinite)) nan = true;
      }
      const crush = c.dano ? Object.values(c.dano.crush || {}).reduce((a, b) => a + b, 0) : 0;
      return { vFin: +(Math.hypot(c.speed, c.vl || 0) * 3.6).toFixed(1), minDist: +minDist.toFixed(2), through, nan, dmg: +(c.dmg || 0).toFixed(3), crush: +crush.toFixed(3), salud: Math.round(s.salud), muro: [Math.round(w.mx), Math.round(w.mz)] };
    });
    if (r.err) R.fail('juego.choqueMuro', gr, '', r.err);
    else {
      const d = `muro en (${r.muro}); dist. mín. centro-muro ${r.minDist} m; salud ${r.salud}`;
      R.check('juego.choqueMuro.vFinal', { group: gr, label: 'velocidad 2 s después del choque a 60 km/h', value: r.vFin, unit: 'km/h', max: 5, detail: d });
      R.check('juego.choqueMuro.atraviesa', { group: gr, label: 'el coche atraviesa el muro', value: r.through ? 1 : 0, eq: 0, detail: d });
      R.check('juego.choqueMuro.danos', { group: gr, label: 'daños (dmg + hundimiento de chapa)', value: +(r.dmg + r.crush).toFixed(3), min: 0.001, detail: `dmg ${r.dmg}, crush ${r.crush}` });
      R.check('juego.choqueMuro.nan', { group: gr, label: 'NaN en el coche', value: r.nan ? 1 : 0, eq: 0 });
    }
  }
  // ── atropello a 30 km/h
  const naA = na || await G.ev(() => window.__T.need('__game.ctx.atropello', '__game.ctx.npc.pedestrians', '__game.ctx.npc.graph.road.lanes'));
  if (naA) R.na('juego.atropello', gr, '', naA);
  else {
    const r = await G.ev(() => {
      const g = window.__game, P = g.player, s = P.state, T = window.__T, c = s.car;
      if (s.mode !== 'coche') { s.x = c.x + 1.6; s.z = c.z; P.enterCar(c); }
      const best = T.straight(34, 20, 18, 1.3);
      if (!best) return { err: 'sin tramo recto libre de 34 m cerca de la plaza' };
      if (c.dano) for (const k of Object.keys(c.dano.crush || {})) c.dano.crush[k] = 0;
      const kmh = 30;
      c.x = best.x0; c.z = best.z0; c.heading = best.a; c.speed = kmh / 3.6; c.vl = 0; c.yawRate = 0; P.resetCarVert(c); c.px = c.x; c.pz = c.z;
      const p = g.ctx.npc.pedestrians.find(q => q.active && !q.rag && q.state !== 'sit') || g.ctx.npc.pedestrians.find(q => !q.rag);
      if (!p) return { err: 'sin peatón disponible' };
      const fx = Math.sin(best.a), fz = -Math.cos(best.a), d0 = 2.03 + 1.5 + kmh / 3.6 * 0.3;
      p.active = true; p.x = c.x + fx * d0; p.z = c.z + fz * d0; p.y = g.terrain.height(p.x, p.z); p.state = 'cur'; p.v = 0; p.h = best.a + 1.57; p.route = null;
      const px0 = p.x, pz0 = p.z; let vic = null, nan = false;
      for (let i = 0; i < 60 * 7; i++) {
        if (!p.rag && !vic) { p.state = 'cur'; p.x = px0; p.z = pz0; p.v = 0; }
        g.step(1 / 60, false);
        if (!vic && p.rag) vic = p.rag;
        if (vic?.rd?.x) for (const q of vic.rd.x) if (!Number.isFinite(q)) nan = true;
        if (![c.x, c.z, p.x, p.z].every(Number.isFinite)) nan = true;
      }
      if (!vic) return { golpe: false, nan, dist: +Math.hypot(p.x - c.x, p.z - c.z).toFixed(1) };
      const pel = vic.rd?.x ? vic.rd.x[1] - g.terrain.height(vic.rd.x[0], vic.rd.x[2]) : null;
      return { golpe: true, nan, estado: vic.estado, lesion: Math.round(vic.lesion || 0), pelvis: pel == null ? null : +pel.toFixed(2), cojera: +(p.cojera || 0).toFixed(2), pState: p.state };
    });
    if (r.err) R.fail('juego.atropello', gr, '', r.err);
    else {
      R.check('juego.atropello.golpe', { group: gr, label: 'el coche a 30 km/h golpea al peatón', value: r.golpe ? 1 : 0, eq: 1, detail: r.golpe ? '' : 'dist ' + r.dist });
      R.check('juego.atropello.nan', { group: gr, label: 'NaN en el muñeco/coche', value: r.nan ? 1 : 0, eq: 0 });
      if (r.golpe) {
        const ok = ['suelo', 'herido', 'ko', 'levanta', 'recogido'].includes(r.estado) || r.cojera > 0;
        R.check('juego.atropello.acabaEnSuelo', { group: gr, label: 'a los 7 s: en el suelo, herido o cojeando (no en el aire)', value: ok ? 1 : 0, eq: 1, detail: `estado ${r.estado}, pelvis ${r.pelvis} m, lesión ${r.lesion}, cojera ${r.cojera}` });
      }
    }
  }
  // ── robo de coche aparcado
  const naR = await G.ev(() => window.__T.need('__game.ctx.robo', '__game.ctx.collider.bodies', '__game.player.freeSpot', '__game.player.exitCar'));
  if (naR) R.na('juego.robo', gr, '', naR);
  else {
    const a = await G.ev(() => {
      const g = window.__game, P = g.player, s = P.state, col = g.ctx.collider;
      if (s.mode === 'coche') { s.car.speed = 0; P.exitCar(true); }
      const b = col.bodies.filter(b => /^parked/.test(b.tag) && !b.promoted).sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))
        .find(b => { const rx = Math.cos(b.h), rz = Math.sin(b.h); for (const sd of [-1, 1]) { const x = b.x + rx * sd * 1.5, z = b.z + rz * sd * 1.5; if (P.freeSpot(x, z, 0.35)) { window.__spot = { x, z }; return true; } } return false; });
      if (!b) return { err: 'sin coche aparcado accesible (collider.bodies parked*)' };
      s.x = window.__spot.x; s.z = window.__spot.z; s.vx = s.vz = 0; s.y = g.terrain.height(s.x, s.z); s.wpx = s.x; s.wpz = s.z;
      window.__rb = b; return { tag: b.tag };
    });
    if (a.err) R.fail('juego.robo', gr, '', a.err);
    else {
      await G.ev(() => { window.__T.key('KeyF', true); window.__T.key('KeyF', false); });
      let r;
      for (let k = 0; k < 10; k++) {
        r = await G.ev(() => { const g = window.__game; for (let i = 0; i < 60; i++) g.step(1 / 60, false); const s = g.player.state; return { mode: s.mode, stolen: !!s.car?.stolen, from: s.car?.from || null, robo: g.ctx.robo.estado ? g.ctx.robo.estado.tipo : null }; });
        if (r.mode === 'coche') break;
      }
      R.check('juego.robo.conduce', { group: gr, label: 'tras F junto a un aparcado (≤ 10 s) el jugador conduce el coche robado', value: r.mode === 'coche' && r.stolen ? 1 : 0, eq: 1, detail: `modo ${r.mode}, robado ${r.stolen}, origen ${r.from}, objetivo ${a.tag}` });
    }
  }
  // ── plaza de Andalucía a pie: subir por los peldaños; el murete frena
  await plaza(G, R);
}

// Polígono y peldaños copiados de TERRACES (src/terrain.js) por si cambian: la prueba usa la cota y. 35,2 como referencia
const PLAZA = { y: 35.2, p: [[10.73, 16.06], [13.17, 15.42], [33.41, 10.11], [38.69, 27.41], [24.6, 33.49], [16.41, 36.55]], steps: [{ e: 3, s: 13.2 }, { e: 5, s: 10.65 }] };
async function plaza(G, R) {
  const gr = 'juego';
  const r = await G.ev(PL => {
    const g = window.__game, P = g.player, s = P.state, T = window.__T, p = PL.p;
    if (s.mode === 'coche') { s.car.speed = 0; P.exitCar(true); }
    s.rag = null; s.ko = 0; s.stun = 0; s.cojera = 0; s.salud = 100;
    let A2 = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; A2 += a[0] * b[1] - b[0] * a[1]; }
    const sg = A2 > 0 ? 1 : -1;
    const edge = (e, sAt) => { const a = p[e], b = p[(e + 1) % p.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-u[1] * sg, u[0] * sg]; const s0 = sAt ?? L / 2; return { x: a[0] + u[0] * s0, z: a[1] + u[1] * s0, n }; };
    const walkIn = (e, sAt, secs) => {
      const E = edge(e, sAt), x0 = E.x - E.n[0] * 5, z0 = E.z - E.n[1] * 5;
      s.mode = 'pie'; s.x = x0; s.z = z0; s.vx = s.vz = s.vy = 0; s.air = false; s.y = g.terrain.height(x0, z0); s.wpx = x0; s.wpz = z0; s.rag = null;
      const yaw = Math.atan2(E.n[0], -E.n[1]); s.heading = yaw; s.camYaw = yaw;
      for (let i = 0; i < 3; i++) g.step(1 / 60, false);
      s.wpx = s.x; s.wpz = s.z;
      T.key('KeyW', true);
      let maxY = -1e9; const n = Math.round(secs * 60);
      for (let i = 0; i < n; i++) { s.camYaw = yaw; g.step(1 / 60, false); maxY = Math.max(maxY, s.y); }
      T.key('KeyW', false);
      for (let i = 0; i < 20; i++) g.step(1 / 60, false);
      return { x: +s.x.toFixed(2), z: +s.z.toFixed(2), y: +s.y.toFixed(2), maxY: +maxY.toFixed(2), dentro: T.pip(s.x, s.z, p), y0: +g.terrain.height(x0, z0).toFixed(2), adv: +((s.x - x0) * E.n[0] + (s.z - z0) * E.n[1]).toFixed(2) };
    };
    const up = PL.steps.map(st => walkIn(st.e, st.s, 5));
    // murete: lado este (aristas 2: 33,41/10,11 → 38,69/27,41), sin peldaños, el más alto sobre la calle
    const wall = walkIn(2, null, 4);
    const hTer = g.terrain.height(24, 24);
    return { up, wall, hTer: +hTer.toFixed(2) };
  }, PLAZA);
  R.check('juego.plaza.cotaTerreno', { group: gr, label: 'cota del terreno en el centro de la plaza (≈ 35,2)', value: r.hTer, min: PLAZA.y - 0.3, max: PLAZA.y + 0.3 });
  const best = r.up.reduce((a, b) => (b.dentro && Math.abs(b.y - PLAZA.y) < Math.abs(a.y - PLAZA.y) ? b : a), r.up[0]);
  R.check('juego.plaza.subePeldanos', { group: gr, label: 'a pie, por los peldaños, acaba dentro de la plaza a y ≈ 35,2 (2 accesos)', value: r.up.filter(u => u.dentro && Math.abs(u.y - PLAZA.y) < 0.3).length, min: 2, detail: r.up.map(u => `dentro=${u.dentro} y=${u.y} (desde ${u.y0}) avance ${u.adv} m`).join(' · ') });
  void best;
  R.check('juego.plaza.llegaAlMurete', { group: gr, label: 'andando hacia el murete este avanza (control: la prueba de abajo no es trivial)', value: r.wall.adv, unit: 'm', min: 3 });
  R.check('juego.plaza.muretePara', { group: gr, label: 'andando contra el murete este no entra en la plaza', value: r.wall.dentro ? 1 : 0, eq: 0, detail: `y=${r.wall.y} desde ${r.wall.y0}, avance ${r.wall.adv} m (la arista está a 5 m)` });
}
