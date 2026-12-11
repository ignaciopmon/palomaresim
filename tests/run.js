#!/usr/bin/env node
// Batería de regresión de PalomareSim. Uso:
//   node tests/run.js [--suite quick|full|render] [--render] [--shots] [--only grupo,grupo] [--update-baseline] [--keep] [--calidades baja,alta]
// Grupos: build, arranque, geometria, simulacion, trafico, autobus, juego, informes, render, capturas
// quick = build + arranque + geometria + simulacion · full = quick + trafico + autobus + juego · render = build + render + capturas
import fs from 'node:fs';
import path from 'node:path';
import { makeSnapshot, build, serve, cleanup, ROOT } from './lib/snapshot.js';
import { withGame } from './lib/browser.js';
import { Report, FAIL, CRASH } from './lib/report.js';
import * as grp from './lib/groups.js';
import { estructura, capturas } from './lib/render.js';
import { informes } from './lib/informes.js';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.findIndex(a => a === '--' + k || a.startsWith('--' + k + '=')); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.split('=').slice(1).join('=') : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const SUITES = {
  quick: ['build', 'arranque', 'geometria', 'simulacion'],
  full: ['build', 'arranque', 'geometria', 'simulacion', 'trafico', 'autobus', 'juego', 'informes'],
  render: ['build', 'render', 'capturas'],
};
const suite = arg('suite', 'quick');
let groups = arg('only') ? ['build', ...String(arg('only')).split(',')] : [...(SUITES[suite] || SUITES.quick)];
if (arg('render') && !groups.includes('render')) groups.push('render');
if (arg('shots') && !groups.includes('capturas')) groups.push('capturas');
groups = [...new Set(groups)];
const has = g => groups.includes(g);

const OUT = path.join(ROOT, 'tests', 'out');
const BASE = path.join(ROOT, 'tests', 'baseline.json');
fs.mkdirSync(OUT, { recursive: true });
const baseline = fs.existsSync(BASE) ? JSON.parse(fs.readFileSync(BASE, 'utf8')) : { values: {}, tol: {} };
const R = new Report(baseline);
const log = m => console.log(m);
const T0 = Date.now();
const elapsed = () => ((Date.now() - T0) / 1000).toFixed(0) + ' s';

log(`== PalomareSim · batería de regresión · grupos: ${groups.join(', ')}`);
const S = makeSnapshot(log);
let srv = null;
const timing = {};
async function session(name, opts, fn) {
  const t0 = Date.now();
  log(`\n-- ${name} (${elapsed()})`);
  const n0 = R.items.length;                      // si la pestaña se cae y se reintenta, se descartan las medidas a medias
  const r = await withGame(srv.url, opts, G => { R.items.length = n0; return fn(G); }, log);
  timing[name] = Math.round((Date.now() - t0) / 1000);
  if (!r.ok) {
    if (r.crash) R.crash(name, name, '', r.error.message.split('\n')[0]);
    else {
      R.fail(name + '.excepcion', name, '', (r.error.stack || r.error.message).split('\n').slice(0, 3).join(' '));
      if (r.game && /no arrancó/.test(r.error.message)) {
        R.check('arranque.pageerror', { group: 'arranque', value: r.game.pageErrors.length, eq: 0, detail: r.game.pageErrors.slice(0, 2).join(' | ') });
      }
    }
  }
  return r;
}

let exitCode = 0;
try {
  // ── 1. compilación
  log(`\n-- build (${elapsed()})`);
  let B = build(S);
  if (!B.ok) {                       // ¿fichero copiado a medio escribir? un reintento con instantánea nueva
    log('  build falló; reintento con una instantánea nueva en 5 s\n' + B.log.slice(-800));
    await new Promise(r => setTimeout(r, 5000));
    cleanup(S); Object.assign(S, makeSnapshot(log)); B = build(S);
  }
  timing.build = Math.round(B.ms / 1000);
  R.check('build.ok', { group: 'build', label: 'vite build sin errores', value: B.ok ? 1 : 0, eq: 1, detail: B.ok ? '' : B.log.split('\n').filter(l => l.trim()).slice(-6).join(' | ') });
  if (B.ok) {
    const MB = n => +(n / 1048576).toFixed(2), KB = n => Math.round(n / 1024);
    R.check('build.distMB', { group: 'build', label: 'tamaño de dist/ (con datos)', value: MB(B.distBytes), unit: 'MB', rel: 0.15 });
    R.check('build.codigoKB', { group: 'build', label: 'tamaño de dist/assets (JS+CSS)', value: KB(B.codeBytes), unit: 'kB', rel: 0.15 });
    R.check('build.jsPrincipalKB', { group: 'build', label: `JS principal (${B.mainJs})`, value: KB(B.mainJsBytes || 0), unit: 'kB', rel: 0.15 });
    R.check('build.segundos', { group: 'build', label: 'tiempo de vite build', value: +(B.ms / 1000).toFixed(1), unit: 's', rel: 1.0, slack: 20, noisy: true });
  }
  if (!B.ok) throw new Error('sin compilación no hay más pruebas');
  srv = await serve(S, log);

  // ── 2, 7, 3. arranque + geometría + simulación: una carga
  if (has('arranque') || has('geometria') || has('simulacion')) {
    await session('arranque', { query: 'render=0&nostart=1' }, async G => {
      if (has('arranque')) await grp.arranque(G, R);
      if (has('geometria')) await grp.geometria(G, R);
      if (has('simulacion')) await grp.simulacion(G, R);
    });
  }
  // ── 4. tráfico
  if (has('trafico')) await session('trafico', { query: 'render=0&nostart=1&x=20&z=18' }, G => grp.trafico(G, R, { secs: +arg('trafico-secs', 180) }));
  // ── 5. autobús
  if (has('autobus')) await session('autobus', { query: 'render=0&nostart=1&x=20&z=18' }, G => grp.autobus(G, R, { secs: +arg('bus-secs', 360) }));
  // ── 6. jugabilidad
  if (has('juego')) await session('juego', { query: 'render=0&nostart=1&x=20&z=18&policia=0' }, G => grp.jugabilidad(G, R));
  // ── 6b. informes de jugadores (policía, detención, agentes a pie, Jefatura, bus en glorietas, daños, vallas,
  //        capó pisable, cámara): con la policía activa
  if (has('informes')) await session('informes', { query: 'render=0&nostart=1&x=20&z=18' }, G => informes(G, R));
  // ── 8, 9. render
  if (has('render') || has('capturas')) {
    await session('render', { query: 'nostart=1&hora=12&calidad=media&cam=' + '-5,22,55,25,0,22', stopLoop: true, viewport: { width: 1280, height: 720 } }, async G => {
      if (has('render')) await estructura(G, R);
      if (has('capturas')) await capturas(G, R, OUT);
    });
    // otras calidades (por defecto también la baja): carga propia, porque la calidad fija también la construcción
    if (has('render')) for (const q of String(arg('calidades', 'baja')).split(',').filter(q => q && q !== 'media'))
      await session('render-' + q, { query: `nostart=1&hora=12&calidad=${q}&cam=-5,22,55,25,0,22`, stopLoop: true, viewport: { width: 1280, height: 720 } }, G => estructura(G, R, q));
  }
} catch (e) {
  log('\nABORTADO: ' + e.message);
  if (!R.items.some(i => i.status === FAIL)) R.fail('bateria', 'bateria', '', e.message);
} finally {
  srv?.stop();
  if (!arg('keep')) cleanup(S); else log('instantánea conservada en ' + S.dir);
}

const sum = R.summary();
log('\n' + R.table());
log(`\nRESUMEN: ${sum.pasa} pasan, ${sum.falla} fallan, ${sum.noDisponible} no disponibles, ${sum.sinBase} sin línea base, ${sum.caidas} caídas · ${sum.segundos} s (${Object.entries(timing).map(([k, v]) => k + ' ' + v + ' s').join(', ')})`);
const result = { fecha: new Date().toISOString(), suite, grupos: groups, git: S.git, ficherosSinCommit: S.dirty, resumen: sum, tiempos: timing, pruebas: R.items };
fs.writeFileSync(path.join(OUT, 'last.json'), JSON.stringify(result, null, 1));
log('resultado en tests/out/last.json');

if (arg('update-baseline')) {
  const nb = { meta: { ...(baseline.meta || {}), actualizada: new Date().toISOString(), git: S.git, nota: baseline.meta?.nota || 'Generada con node tests/run.js --update-baseline. values = medidas de referencia; tol sobrescribe los umbrales del código por prueba.' }, values: { ...(baseline.values || {}) }, tol: baseline.tol || {} };
  let n = 0;
  for (const it of R.items) if (typeof it.value === 'number' && Number.isFinite(it.value) && it.status !== CRASH) { nb.values[it.id] = it.value; n++; }
  fs.writeFileSync(BASE, JSON.stringify(nb, null, 1) + '\n');
  log(`línea base actualizada (${n} valores) en tests/baseline.json`);
}
exitCode = sum.falla > 0 || sum.caidas > 0 ? 1 : 0;
process.exit(exitCode);
