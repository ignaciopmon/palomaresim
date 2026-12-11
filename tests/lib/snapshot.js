// Instantánea del árbol + compilación a un dist propio + vite preview en un puerto libre.
// Nunca toca dist/ del repositorio ni el árbol vivo después de copiarlo: otros agentes pueden estar editando src/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VITE = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

function dirSize(d) {
  let n = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) n += dirSize(p); else if (e.isFile()) n += fs.statSync(p).size;
  }
  return n;
}

// copia src/, public/, index.html, vite.config.js y package.json a un directorio temporal (node_modules enlazado)
export function makeSnapshot(log) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'palomaresim-tests-'));
  const snap = path.join(dir, 'snap');
  fs.mkdirSync(snap);
  for (const f of ['index.html', 'vite.config.js', 'package.json']) if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(snap, f));
  for (const d of ['src', 'public']) if (fs.existsSync(path.join(ROOT, d))) fs.cpSync(path.join(ROOT, d), path.join(snap, d), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(snap, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const head = spawnSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const dirty = spawnSync('git', ['-C', ROOT, 'status', '--porcelain', '--', 'src', 'public', 'index.html', 'vite.config.js'], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean).length;
  log?.(`instantánea en ${snap} (git ${head}, ${dirty} ficheros modificados sin commit)`);
  return { dir, snap, dist: path.join(dir, 'dist'), git: head, dirty };
}

// vite build → { ok, ms, log, distBytes, mainJsBytes, jsBytes, cssBytes, mainJs }
export function build(S) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [VITE, 'build', '--outDir', S.dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: S.snap, encoding: 'utf8', maxBuffer: 64 << 20 });
  const out = (r.stdout || '') + (r.stderr || '');
  const res = { ok: r.status === 0, ms: Date.now() - t0, log: out.slice(-4000) };
  if (!res.ok) return res;
  const A = path.join(S.dist, 'assets');
  const files = fs.existsSync(A) ? fs.readdirSync(A) : [];
  const size = f => fs.statSync(path.join(A, f)).size;
  const main = files.filter(f => /^index-.*\.js$/.test(f)).sort((a, b) => size(b) - size(a))[0];
  res.mainJs = main || null;
  res.mainJsBytes = main ? size(main) : null;
  res.jsBytes = files.filter(f => f.endsWith('.js')).reduce((a, f) => a + size(f), 0);
  res.cssBytes = files.filter(f => f.endsWith('.css')).reduce((a, f) => a + size(f), 0);
  res.distBytes = dirSize(S.dist);
  res.codeBytes = dirSize(A);
  res.warnings = out.split('\n').filter(l => /error/i.test(l) && !/chunkSizeWarningLimit/.test(l)).slice(0, 10);
  return res;
}

export function freePort(from = 5230, to = 5299) {
  return new Promise((resolve, reject) => {
    const tryP = p => {
      if (p > to) return reject(new Error('sin puerto libre en ' + from + '-' + to));
      const s = net.createServer();
      s.once('error', () => tryP(p + 1));
      s.once('listening', () => s.close(() => resolve(p)));
      s.listen(p, '127.0.0.1');
    };
    tryP(from);
  });
}

// vite preview nuevo en cada ejecución (cachea): devuelve { url, port, stop() }
export async function serve(S, log) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = await freePort(5230 + attempt * 7);
    const ch = spawn(process.execPath, [VITE, 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1', '--outDir', S.dist], { cwd: S.snap, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    ch.stdout.on('data', d => { out += d; }); ch.stderr.on('data', d => { out += d; });
    const url = `http://127.0.0.1:${port}/`;
    const t0 = Date.now();
    let ok = false;
    while (Date.now() - t0 < 20000 && ch.exitCode == null) {
      try { const r = await fetch(url); if (r.ok) { ok = true; break; } } catch { }
      await new Promise(r => setTimeout(r, 250));
    }
    if (ok) {
      log?.(`vite preview pid ${ch.pid} en ${url}`);
      const stop = () => { try { if (ch.exitCode == null) ch.kill('SIGTERM'); } catch { } };
      process.once('exit', stop);
      return { url, port, pid: ch.pid, stop };
    }
    try { ch.kill('SIGKILL'); } catch { }
    log?.(`vite preview no arrancó en ${port}: ${out.slice(-300)}`);
  }
  throw new Error('no se pudo arrancar vite preview');
}

export function cleanup(S) { try { fs.rmSync(S.dir, { recursive: true, force: true }); } catch { } }
