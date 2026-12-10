// Chromium (un solo navegador a la vez) + página del juego con registro de errores y detección de caídas.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

export const CHROME_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'];
// ruido del driver por software, no del juego
const NOISE = /GL Driver Message|GPU stall|swiftshader|Automatic fallback to software WebGL|WebGL: too many errors|GroupMarkerNotSet/i;

export class TabCrash extends Error { constructor(msg) { super(msg); this.crash = true; } }

let pw = null;
function playwright() {
  if (!pw) {
    try { pw = require('playwright'); } catch (e) { throw new Error('no se encuentra playwright (require("playwright")): ' + e.message); }
  }
  return pw;
}

// abre el juego y espera a window.__game. opts: { query, viewport, timeout, wait(fn en página), stopLoop }
export async function openGame(base, opts = {}) {
  const { chromium } = playwright();
  const browser = await chromium.launch({ args: CHROME_ARGS });
  const vp = opts.viewport || { width: 1280, height: 720 };
  const page = await browser.newPage({ viewport: vp });
  const G = { browser, page, errors: [], pageErrors: [], warnings: [], noise: 0, info: [], crashed: false, loadMs: null };
  page.on('crash', () => { G.crashed = true; });
  browser.on('disconnected', () => { G.crashed = G.crashed || !G.closing; });
  page.on('pageerror', e => G.pageErrors.push((e.message + '\n' + (e.stack || '').split('\n').slice(1, 4).join('\n')).slice(0, 600)));
  page.on('console', m => {
    const t = m.text(), ty = m.type();
    if (NOISE.test(t)) { G.noise++; return; }
    if (ty === 'error') G.errors.push(t.slice(0, 400));
    else if (ty === 'warning') G.warnings.push(t.slice(0, 400));
    else if (/término municipal|\[perf\]/.test(t)) G.info.push(t.slice(0, 400));
  });
  await page.addInitScript(() => { try { localStorage.setItem('palomaresim.ayuda', '0'); } catch (e) { } });
  const q = opts.query ?? 'render=0&nostart=1';
  const t0 = Date.now();
  try {
    await page.goto(base + '?' + q, { timeout: opts.timeout || 600000 });
    await page.waitForFunction(() => window.__game && window.__game.step, null, { timeout: opts.timeout || 600000, polling: 500 });
  } catch (e) {
    if (G.crashed || /crash|Target closed|has been closed/i.test(e.message)) throw new TabCrash('pestaña caída durante la carga: ' + e.message.split('\n')[0]);
    G.closing = true; await browser.close().catch(() => { });
    const err = new Error('el juego no arrancó: ' + e.message.split('\n')[0] + (G.pageErrors[0] ? ' · ' + G.pageErrors[0] : '') + (G.errors[0] ? ' · ' + G.errors[0] : ''));
    err.game = G; throw err;
  }
  G.loadMs = Date.now() - t0;
  if (opts.stopLoop !== false) await page.evaluate(() => window.__game.renderer.setAnimationLoop(null));
  G.ev = async (fn, arg) => {
    try { return await page.evaluate(fn, arg); }
    catch (e) { if (G.crashed || /Target crashed|crash|Target closed|has been closed/i.test(e.message)) throw new TabCrash('pestaña caída: ' + e.message.split('\n')[0]); throw e; }
  };
  G.close = async () => { G.closing = true; await browser.close().catch(() => { }); };
  return G;
}

// ejecuta fn(G) con una página nueva; si la pestaña se cae (memoria) reintenta UNA vez
export async function withGame(base, opts, fn, log) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    let G = null;
    try {
      G = await openGame(base, opts);
      const r = await fn(G);
      await G.close();
      return { ok: true, result: r, game: G, attempt };
    } catch (e) {
      if (G) await G.close();
      const crash = e.crash || G?.crashed;
      if (crash && attempt === 1) { log?.(`  pestaña caída (¿memoria?): ${e.message.split('\n')[0]} → reintento único`); await new Promise(r => setTimeout(r, 3000)); continue; }
      return { ok: false, crash: !!crash, error: e, game: G || e.game, attempt };
    }
  }
}
