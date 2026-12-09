// Bocadillos de texto sobre la cabeza de los vecinos (quejas, avisos, conversaciones breves).
// API (ctx.bocadillos): decir(quien, texto, segundos?, opts?) — quien: peatón de npc.js ({x, y, z}), el jugador
// ('jugador') o un punto {x, y, z} (o una función que lo devuelva). Pocos a la vez (6) y solo cerca (< 45 m).
import './bocadillos.css';

export function init(ctx) {
  const { camera, player } = ctx;
  if (typeof document === 'undefined') return null;
  const root = document.createElement('div'); root.className = 'bo-root'; document.body.appendChild(root);
  const MAX = 6, pool = [];
  for (let i = 0; i < MAX; i++) { const el = document.createElement('div'); el.className = 'bo-b is-off'; root.appendChild(el); pool.push({ el, who: null, t: 0, life: 0, text: '' }); }
  const v = { x: 0, y: 0, z: 0 };
  function pos(who) {
    if (who === 'jugador') { const s = player.state; v.x = s.x; v.z = s.z; v.y = s.y + (s.rag ? 0.9 : 2.05); return v; }
    if (typeof who === 'function') { const p = who(); if (!p) return null; v.x = p.x; v.y = p.y; v.z = p.z; return v; }
    if (!who || (who.active === false)) return null;
    v.x = who.x; v.z = who.z;
    const h = who.rag ? 0.75 : (who.look?.g ?? 1) * 1.95;
    v.y = (who.y ?? 0) + (who.lift ?? 0) + (who.headY ?? h);
    return v;
  }
  function decir(who, text, secs = 2.6, opts = {}) {
    if (!text) return null;
    const p0 = pos(who); if (!p0) return null;
    if (Math.hypot(p0.x - camera.position.x, p0.z - camera.position.z) > (opts.range ?? 45)) return null;
    // el mismo hablante: sustituye su bocadillo
    let b = pool.find(o => o.who === who) || pool.find(o => !o.who);
    if (!b) b = pool.reduce((a, o) => (o.t > a.t ? o : a), pool[0]);
    b.who = who; b.t = 0; b.life = secs; b.text = text;
    b.el.textContent = text; b.el.className = 'bo-b' + (opts.cls ? ' ' + opts.cls : '');
    return b;
  }
  const _v = new ctx.THREE.Vector3();
  function update(dt) {
    for (const b of pool) {
      if (!b.who) continue;
      b.t += dt;
      const p = pos(b.who);
      if (!p || b.t > b.life) { b.who = null; b.el.className = 'bo-b is-off'; continue; }
      _v.set(p.x, p.y, p.z).project(camera);
      if (_v.z > 1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) { b.el.style.opacity = 0; continue; }
      const x = (_v.x * 0.5 + 0.5) * innerWidth, y = (-_v.y * 0.5 + 0.5) * innerHeight;
      const fade = Math.min(1, b.t * 6, (b.life - b.t) * 3);
      b.el.style.opacity = fade;
      b.el.style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) translate(-50%, -100%)`;
    }
  }
  return { update, decir, get activos() { return pool.filter(b => b.who).map(b => b.text); } };
}
