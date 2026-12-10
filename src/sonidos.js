// Sonidos de daños sintetizados (WebAudio, sin ficheros): cristales, chapa, cascotes, golpe sordo.
// Mismo estilo que src/systems/ambience.js (ruido filtrado + tonos), con su propio contexto de audio (se crea
// al primer gesto del usuario) y respetando el silencio global (ctx.ambience.audio.muted).
// sfx(nombre, { x, z, fuerza, listener: {x,z} }).
let ac = null, out = null, noise = null, brown = null;
function ensure() {
  if (ac) { if (ac.state === 'suspended') ac.resume().catch(() => {}); return true; }
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
    ac = new AC();
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 4;
    out = ac.createGain(); out.gain.value = 0.8; out.connect(comp).connect(ac.destination);
    const n = ac.sampleRate * 1.5;
    noise = ac.createBuffer(1, n, ac.sampleRate); brown = ac.createBuffer(1, n, ac.sampleRate);
    const w = noise.getChannelData(0), b = brown.getChannelData(0); let last = 0;
    for (let i = 0; i < n; i++) { w[i] = Math.random() * 2 - 1; last = (last + 0.02 * w[i]) / 1.02; b[i] = last * 3.5; }
    return true;
  } catch { ac = null; return false; }
}
if (typeof window !== 'undefined') { addEventListener('pointerdown', ensure, true); addEventListener('keydown', ensure, true); addEventListener('touchstart', ensure, true); }

const bq = (type, f, q) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
function burst(dst, t0, dur, type, f, q, peak, buf = noise) {
  const s = ac.createBufferSource(); s.buffer = buf; const fl = bq(type, f, q), g = ac.createGain();
  g.gain.setValueAtTime(peak, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  s.connect(fl).connect(g).connect(dst); s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
}
function tone(dst, type, f0, f1, t0, dur, peak) {
  const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t0); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(dst); o.start(t0); o.stop(t0 + dur + 0.05);
}
const SND = {
  // cristales: crujido agudo + tintineo de trozos que caen
  cristal(o, t, k) {
    burst(o, t, 0.12 + 0.1 * k, 'highpass', 3500, 0.7, 0.7 * k);
    for (let i = 0; i < 6 + 10 * k; i++) { const f = 2600 + Math.random() * 5200; tone(o, 'triangle', f, f * 0.98, t + 0.03 + Math.random() * (0.35 + 0.3 * k), 0.08 + Math.random() * 0.12, 0.05 * k); }
  },
  // chapa que se arruga: golpe grave + chirrido metálico resonante
  chapa(o, t, k) {
    burst(o, t, 0.35 * k + 0.15, 'lowpass', 900, 0.8, 1.0 * k, brown);
    burst(o, t + 0.02, 0.25 + 0.2 * k, 'bandpass', 1400 + 600 * Math.random(), 4, 0.45 * k);
    tone(o, 'sine', 75, 38, t, 0.35, 0.9 * k);
    for (const f of [520, 830, 1290]) tone(o, 'sawtooth', f, f * 0.9, t + Math.random() * 0.05, 0.25 + 0.2 * k, 0.025 * k);
  },
  // cascotes y ladrillos
  cascotes(o, t, k) {
    burst(o, t, 0.5 + 0.4 * k, 'lowpass', 600, 0.6, 0.8 * k, brown);
    for (let i = 0; i < 5 + 8 * k; i++) burst(o, t + 0.05 + Math.random() * (0.5 + 0.5 * k), 0.06, 'bandpass', 500 + Math.random() * 900, 3, 0.35 * k);
  },
  // golpe sordo (una persona contra la chapa, una caída)
  sordo(o, t, k) { burst(o, t, 0.16, 'lowpass', 380, 0.9, 0.9 * k, brown); tone(o, 'sine', 110, 55, t, 0.18, 0.6 * k); },
  // pieza de plástico que salta
  plastico(o, t, k) { burst(o, t, 0.08, 'bandpass', 1800, 2, 0.5 * k); tone(o, 'square', 340, 300, t, 0.05, 0.05 * k); },
};
// Límite de voces: un choque múltiple dispara decenas de efectos en el mismo instante; cada uno crea varios nodos
// (se liberan solos al acabar, pero mientras suenan cuestan). Como mucho MAX_VOCES a la vez y, del mismo sonido,
// uno cada 60 ms (el más fuerte de la ráfaga ya tapa a los demás).
const MAX_VOCES = 10, VIDA = 1.6;
let voces = 0;
const ultimo = {};
export function sfx(name, opts = {}) {
  if (!ac || !SND[name]) return false;
  if (opts.muted) { out.gain.setTargetAtTime(0, ac.currentTime, 0.02); return false; }
  if (ac.state !== 'running') return false;
  out.gain.setTargetAtTime(0.8, ac.currentTime, 0.02);
  const k = Math.max(0.15, Math.min(1.4, opts.fuerza ?? 1));
  const t = ac.currentTime, u = ultimo[name];
  if (u && t - u.t < 0.06 && k <= u.k * 1.2) return false;
  if (voces >= MAX_VOCES) return false;
  let vol = opts.volumen ?? 1, pan = 0;
  if (Number.isFinite(opts.x) && opts.listener) {
    const dx = opts.x - opts.listener.x, dz = opts.z - opts.listener.z, d = Math.hypot(dx, dz);
    vol *= 14 / (14 + d); if (d > 70) return false;
    if (opts.listener.rx != null && d > 0.5) pan = Math.max(-1, Math.min(1, (dx * opts.listener.rx + dz * opts.listener.rz) / d)) * 0.8;
  }
  try {
    const g = ac.createGain(); g.gain.value = vol;
    let p = null;
    if (ac.createStereoPanner) { p = ac.createStereoPanner(); p.pan.value = pan; g.connect(p).connect(out); } else g.connect(out);
    SND[name](g, t + 0.01, k);
    ultimo[name] = { t, k }; voces++;
    setTimeout(() => { voces--; try { g.disconnect(); p?.disconnect(); } catch { /* */ } }, VIDA * 1000);
    return true;
  } catch { return false; }
}
