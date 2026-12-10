// Radio del coche: música 100 % sintetizada en tiempo real con WebAudio.
//
// Nada de archivos de audio ni melodías existentes: cada «canción» se compone al vuelo a partir de
// una semilla (armonía, forma, melodías, fills) y se toca con instrumentos sintetizados:
// guitarra flamenca por Karplus-Strong (rasgueos, golpes, picado), palmas, cajón, castañuelas,
// bajo, piano eléctrico FM, órgano, metales, flauta, pads y batería.
//
// Emisoras: Rumbita FM (rumba), Radio Faralaes (sevillanas 3/4), Charanga Popular (pasodoble),
// Neón 80 (synth-pop), Madrugá FM (lo-fi nocturno) y Radio Palomares (municipal, con cuñas).
//
// Uso: suena dentro del coche (fundido al entrar/salir; fuera, apagada y filtrada a < 6 m).
//   Q / E  o  , / .  → emisora anterior / siguiente   ·   0 → apagar   ·   N (ambience) silencia todo
// URL: ?locutor=1 → las cuñas de Radio Palomares se leen con speechSynthesis (es-ES), si existe.
//
// API (ctx.radio): { update(dt), estaciones, sintonizar(i), apagar(), actual,
//                    cancion, renderOffline(i, segundos, semilla), stats }
// Para pruebas: export programar(ac, destino, i, segundos, semilla) construye el grafo completo sobre
// cualquier (Offline)AudioContext y programa N segundos de la emisora i.

import './radio.css';

// ════════════════════════════════════════════════════════════ utilidades
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeRng(seed) {
  const f = mulberry32(seed >>> 0);
  return {
    f,
    int: (a, b) => a + Math.floor(f() * (b - a + 1)),
    range: (a, b) => a + f() * (b - a),
    pick: arr => arr[Math.floor(f() * arr.length)],
    chance: p => f() < p,
  };
}

// ════════════════════════════════════════════════════════════ armonía
const CH = {
  M: [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], M7: [0, 4, 7, 11],
  m9: [0, 3, 7, 10, 14], 9: [0, 4, 7, 10, 14], M9: [0, 4, 7, 11, 14], '7b9': [0, 4, 7, 10, 13],
  sus: [0, 5, 7], 13: [0, 4, 10, 14, 21],
};
const SC = { maj: [0, 2, 4, 5, 7, 9, 11], min: [0, 2, 3, 5, 7, 8, 10] };
const C = (key, semi, q) => ({ r: (((key + semi) % 12) + 12) % 12, q });
const pcOf = m => ((m % 12) + 12) % 12;
const chordPcs = ch => CH[ch.q].map(i => (ch.r + i) % 12);
const keyPcs = (key, sc) => SC[sc].map(i => (key + i) % 12);
const bassMidi = ch => 28 + ((ch.r - 4 + 12) % 12);   // E1..D#2

const vcache = new Map();
function gtrVoicing(ch) {   // acorde de guitarra tipo cejilla: 5–6 cuerdas entre E2 y E5
  const k = 'g' + ch.r + ch.q; let v = vcache.get(k); if (v) return v;
  const iv = CH[ch.q], root = 40 + ((ch.r - 4 + 12) % 12);
  const shape = [0, iv[2] ?? 7, 12, 12 + iv[1], 12 + (iv[2] ?? 7), 24];
  if (iv[3] != null && iv[3] < 12) shape[4] = 12 + iv[3];
  if (ch.q === '7b9') shape[5] = 25;
  v = shape.map(x => root + x).filter(m => m <= 76); vcache.set(k, v); return v;
}
function keysVoicing(ch, center = 62, max = 4) {   // voicing cerrado alrededor de «center»
  const k = 'k' + ch.r + ch.q + center + max; let v = vcache.get(k); if (v) return v;
  let pcs = chordPcs(ch);
  if (pcs.length > max) pcs = pcs.slice(1);            // sin fundamental (la toca el bajo)
  if (pcs.length > max) pcs = pcs.filter((_, i) => i !== 1);
  const lo = center - 6;
  v = pcs.map(pc => lo + ((pc - lo) % 12 + 12) % 12).sort((a, b) => a - b);
  vcache.set(k, v); return v;
}
// escala de la tonalidad ajustada al acorde (p. ej. sol# sobre Mi mayor en La menor → frigio dominante)
function scaleFor(kp, ch) {
  const ct = chordPcs(ch).slice(0, 3);
  const out = kp.filter(p => !ct.some(c => !kp.includes(c) && (c - p + 12) % 12 === 1));
  for (const c of ct) if (!out.includes(c)) out.push(c);
  return out;
}
function scaleNotes(pcs, lo, hi) { const a = []; for (let m = lo; m <= hi; m++) if (pcs.includes(pcOf(m))) a.push(m); return a; }
function nearestIdx(arr, m) { let bi = 0, bd = 1e9; for (let i = 0; i < arr.length; i++) { const d = Math.abs(arr[i] - m); if (d < bd) { bd = d; bi = i; } } return bi; }
function nearestChordTone(m, ch, lo, hi) {
  const pcs = chordPcs(ch).slice(0, 4); let best = m, bd = 1e9;
  for (let x = lo; x <= hi; x++) if (pcs.includes(pcOf(x))) { const d = Math.abs(x - m); if (d < bd) { bd = d; best = x; } }
  return best;
}
// tercera diatónica por debajo (segunda voz)
function thirdBelow(m, kp, ch) { const sc = scaleNotes(scaleFor(kp, ch), m - 10, m); const i = sc.indexOf(m); return i >= 2 ? sc[i - 2] : m - 4; }

// ── generador de melodías: motivo A, respuesta B, A variado y cadencia, sobre los acordes
function genMelody(r, o) {
  const { chords, kp, lo, hi, cells, cad = [[[0, o.beats]]], phrase = 4, beats } = o;
  const out = chords.map(() => []);
  let cur = o.start ?? Math.round((lo + hi) / 2);
  const steps = n => {
    const s = [0]; const up = r.chance(0.5);
    for (let k = 1; k < n; k++) {
      const dir = (k < n / 2) === up ? 1 : -1;
      s.push(r.pick([1, 1, 2, 1, 0, -1, 3]) * dir);
    }
    return s;
  };
  const A = r.pick(cells), B = r.pick(cells), A2 = r.chance(0.5) ? r.pick(cells) : A;
  const sA = steps(A.length), sB = steps(B.length), sA2 = steps(A2.length);
  for (let b = 0; b < chords.length; b++) {
    const ch = chords[b], pos = b % phrase, lastP = pos === phrase - 1 || b === chords.length - 1;
    const sc = scaleNotes(scaleFor(kp, ch), lo, hi);
    let cell, st;
    if (lastP) { cell = r.pick(cad); st = [0, -1, -1, 1]; }
    else if (pos === 0) { cell = A; st = sA; }
    else if (pos === 2) { cell = A2; st = sA2; }
    else { cell = B; st = sB; }
    for (let k = 0; k < cell.length; k++) {
      const [on, d] = cell[k];
      let m;
      if (k === 0 || (lastP && k === cell.length - 1)) {
        let target = cur;
        if (cur > hi - 5) target -= 4; else if (cur < lo + 5) target += 4;
        m = nearestChordTone(target, ch, lo, hi);
      } else {
        let i = nearestIdx(sc, cur), s = st[k % st.length];
        if ((cur > hi - 4 && s > 0) || (cur < lo + 4 && s < 0)) s = -s;
        m = sc[clamp(i + s, 0, sc.length - 1)];
        if (on % 1 === 0 && on % 2 === 0 && !chordPcs(ch).includes(pcOf(m)) && r.chance(0.6)) m = nearestChordTone(m, ch, lo, hi);
      }
      out[b].push({ o: on, d: Math.min(d, beats - on) * 0.94, m, v: on === 0 ? 0.95 : on % 1 === 0 ? 0.8 : 0.66 });
      cur = m;
    }
  }
  return out;
}

// ════════════════════════════════════════════════════════════ motor de audio
const VOL = 0.42;   // volumen de la radio a nivel 1 (por debajo del motor y efectos del juego)

function impulse(ac, secs, decay) {
  const sr = ac.sampleRate, n = Math.floor(sr * secs), buf = ac.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c); let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n, a = 0.85 - 0.7 * t;
      lp += a * ((Math.random() * 2 - 1) - lp);
      const env = Math.pow(1 - t, decay) * (i < sr * 0.004 ? i / (sr * 0.004) : 1);
      d[i] = lp * env * (i < sr * 0.03 && i % 97 < 3 ? 2.2 : 1);   // primeras reflexiones dispersas
    }
  }
  return buf;
}

function makeEngine(ac, dest) {
  const sr = ac.sampleRate;
  const E = { ac, sr };
  const g = (v = 1) => { const x = ac.createGain(); x.gain.value = v; return x; };
  const bq = (type, f, q = 0.7, gain = 0) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain; return b; };
  E.g = g; E.bq = bq;

  // cadena maestra: mezcla → paso alto → compresor «pegamento» → limitador → volumen → filtro exterior → salida
  E.mix = g(0.8);
  const hp = bq('highpass', 32, 0.7);
  const glue = ac.createDynamicsCompressor();
  glue.threshold.value = -20; glue.knee.value = 8; glue.ratio.value = 2.5; glue.attack.value = 0.012; glue.release.value = 0.22;
  const lim = ac.createDynamicsCompressor();
  lim.threshold.value = -7; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.0015; lim.release.value = 0.1;
  E.out = g(VOL);
  E.muffle = bq('lowpass', 20000, 0.6);
  E.mix.connect(hp); hp.connect(glue); glue.connect(lim); lim.connect(E.out); E.out.connect(E.muffle); E.muffle.connect(dest);
  // reverb corta de sala por convolución (impulso generado)
  E.verbIn = g(1);
  const verb = ac.createConvolver(); verb.buffer = impulse(ac, 1.25, 3.2);
  const verbOut = g(0.55);
  E.verbIn.connect(verb); verb.connect(verbOut); verbOut.connect(hp);

  // ruido blanco compartido
  E.noise = ac.createBuffer(1, sr, sr);
  { const d = E.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  // ondas periódicas
  const wave = (imag) => { const re = new Float32Array(imag.length), im = new Float32Array(imag); return ac.createPeriodicWave(re, im); };
  E.wOrgan = wave([0, 1, 0.7, 0.45, 0.32, 0, 0.18, 0, 0.12]);
  E.wFlute = wave([0, 1, 0.32, 0.1, 0.05, 0.025]);

  // ── Karplus-Strong (calculado en JS y guardado en búferes: sin límite de 128 muestras de DelayNode)
  const KS = {
    nylon: { bright: 0.55, t60: f => clamp(3.2 - f / 260, 1.0, 3.0), dur: 1.5 },
    lead: { bright: 0.8, t60: f => clamp(2.6 - f / 400, 0.9, 2.4), dur: 1.3 },
    bass: { bright: 0.22, t60: () => 2.2, dur: 1.4 },
  };
  E.ksCache = new Map();
  E.ks = (kind, midi) => {
    const base = midi - (midi & 1);   // un búfer cada dos semitonos; el resto se afina con playbackRate
    const key = kind + base;
    let e = E.ksCache.get(key);
    if (!e) {
      const k = KS[kind], f = mtof(base), N = Math.max(2, Math.floor(sr / f - 0.5));
      const len = Math.floor(sr * k.dur), y = new Float32Array(len);
      let lp = 0, mean = 0;
      for (let i = 0; i < N; i++) { lp += k.bright * ((Math.random() * 2 - 1) - lp); y[i] = lp; mean += lp; }
      mean /= N; let pk = 1e-6;
      for (let i = 0; i < N; i++) { y[i] -= mean; pk = Math.max(pk, Math.abs(y[i])); }
      const gl = Math.pow(0.001, 1 / (f * k.t60(f)));
      for (let n = N; n < len; n++) y[n] = gl * 0.5 * (y[n - N] + (n - N - 1 >= 0 ? y[n - N - 1] : 0));
      const sc = 0.5 / pk, fade = Math.floor(sr * 0.04);
      for (let n = 0; n < len; n++) y[n] *= sc * (n > len - fade ? (len - n) / fade : 1);
      const buf = ac.createBuffer(1, len, sr); buf.copyToChannel(y, 0);
      e = { buf, f0: sr / (N + 0.5) };
      E.ksCache.set(key, e);
    }
    return { buf: e.buf, rate: mtof(midi) / e.f0 };
  };
  E.ksWarm = [];
  for (let m = 40; m <= 86; m += 2) E.ksWarm.push(['nylon', m]);
  for (let m = 26; m <= 52; m += 2) E.ksWarm.push(['bass', m]);
  for (let m = 56; m <= 88; m += 2) E.ksWarm.push(['lead', m]);
  E.ksWarm.reverse();   // se consumen con pop(): primero la guitarra de acompañamiento

  E.I = makeInstruments(E);
  return E;
}

// ════════════════════════════════════════════════════════════ instrumentos
// firma común: fn(t, destino, a, b, c) — se programan desde la cola del secuenciador
function makeInstruments(E) {
  const { ac } = E;
  const end = (src, nodes) => { src.onended = () => { for (const n of nodes) { try { n.disconnect(); } catch { /* */ } } }; };
  const noiseSrc = (t, dur) => {
    const s = ac.createBufferSource(); s.buffer = E.noise;
    s.start(t, Math.random() * 0.5); s.stop(t + dur); return s;
  };
  const decayEnv = (gn, t, peak, dec, att = 0.0015) => {
    gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(peak, t + att);
    gn.gain.exponentialRampToValueAtTime(0.0008, t + att + dec);
  };
  // golpe de ruido filtrado (base de casi toda la percusión)
  const nhit = (t, dst, v, type, f, q, dec, att) => {
    const s = noiseSrc(t, dec + 0.03), fl = E.bq(type, f, q), gn = E.g(0);
    decayEnv(gn, t, v, dec, att); s.connect(fl); fl.connect(gn); gn.connect(dst); end(s, [s, fl, gn]);
  };
  const thump = (t, dst, v, f0, f1, dec, type = 'sine') => {
    const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + Math.min(0.09, dec * 0.6));
    const gn = E.g(0); decayEnv(gn, t, v, dec, 0.002);
    o.connect(gn); gn.connect(dst); o.start(t); o.stop(t + dec + 0.03); end(o, [o, gn]);
  };

  const I = {
    // cuerda pulsada suelta (picado, bajo)
    pluck(t, dst, midi, vel, o) {
      const { buf, rate } = E.ks(o?.kind || 'nylon', midi);
      const s = ac.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
      const gn = E.g(vel); s.connect(gn); gn.connect(dst);
      let stop = t + buf.duration / rate;
      const damp = o?.damp;
      if (damp != null && t + damp < stop - 0.05) { gn.gain.setValueAtTime(vel, t + damp); gn.gain.setTargetAtTime(0, t + damp, 0.025); stop = t + damp + 0.15; }
      s.start(t); s.stop(stop); end(s, [s, gn]);
    },
    // rasgueo: cuerdas escalonadas hacia abajo (dir 1) o arriba (dir −1), un solo nodo de ganancia
    strum(t, dst, notes, vel, o) {
      const dir = o?.dir ?? 1, spread = o?.spread ?? 0.011, damp = o?.damp, kind = o?.kind || 'nylon';
      const list = dir > 0 ? notes : notes.slice().reverse();
      const gn = E.g(vel); gn.connect(dst);
      let stop = t + 1.35;
      if (damp != null && damp < 1.2) { gn.gain.setValueAtTime(vel, t + damp); gn.gain.setTargetAtTime(0, t + damp, damp < 0.08 ? 0.012 : 0.03); stop = t + damp + 0.16; }
      else { gn.gain.setValueAtTime(vel, t + 1.1); gn.gain.setTargetAtTime(0, t + 1.1, 0.04); }
      let left = list.length;
      const done = function () { this.disconnect(); if (--left === 0) gn.disconnect(); };
      for (let k = 0; k < list.length; k++) {
        const { buf, rate } = E.ks(kind, list[k]);
        const s = ac.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
        s.connect(gn); const ts = t + k * spread * (0.8 + Math.random() * 0.4);
        s.start(ts); s.stop(Math.max(ts + 0.02, stop)); s.onended = done;
      }
    },
    // piano eléctrico FM (portadora + moduladora 1:1 con índice decreciente, «campanita» 14:1)
    ep(t, dst, midi, dur, vel) {
      const f = mtof(midi);
      const c = ac.createOscillator(), m = ac.createOscillator(), mg = E.g(0), a = E.g(0);
      c.frequency.value = f; m.frequency.value = f;
      mg.gain.setValueAtTime(f * (0.7 + 1.8 * vel), t); mg.gain.setTargetAtTime(f * 0.32, t, 0.22);
      m.connect(mg); mg.connect(c.frequency);
      const pk = 0.32 * vel;
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(pk, t + 0.004);
      a.gain.setTargetAtTime(pk * 0.35, t + 0.005, 0.5);
      a.gain.setTargetAtTime(0, t + dur, 0.09);
      c.connect(a); a.connect(dst);
      const stop = t + dur + 0.5;
      c.start(t); m.start(t); c.stop(stop); m.stop(stop); end(c, [c, m, mg, a]);
    },
    epChord(t, dst, notes, dur, vel) { for (let i = 0; i < notes.length; i++) I.ep(t + i * 0.012, dst, notes[i], dur, vel * (0.85 + Math.random() * 0.2)); },
    organ(t, dst, notes, dur, vel) {
      const a = E.g(0); a.connect(dst);
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(0.16 * vel, t + 0.015);
      a.gain.setValueAtTime(0.16 * vel, t + dur); a.gain.linearRampToValueAtTime(0, t + dur + 0.06);
      const os = [];
      for (const n of notes) { const o = ac.createOscillator(); o.setPeriodicWave(E.wOrgan); o.frequency.value = mtof(n); o.connect(a); o.start(t); o.stop(t + dur + 0.08); os.push(o); }
      os.push(a); end(os[0], os);
    },
    // metal: diente de sierra con filtro que se abre con la envolvente (soplo), vibrato en notas largas
    brass(t, dst, midi, dur, vel, bright = 1) {
      const f = mtof(midi);
      const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = (Math.random() - 0.5) * 8;
      const fl = E.bq('lowpass', f, 1.6), a = E.g(0);
      const top = Math.min(f * (2.5 + 5 * vel * bright), 9000), sus = Math.min(f * (1.8 + 2.6 * vel * bright), 7000);
      fl.frequency.setValueAtTime(f * 1.1, t); fl.frequency.exponentialRampToValueAtTime(top, t + 0.05);
      fl.frequency.setTargetAtTime(sus, t + 0.06, 0.15);
      const pk = 0.22 * vel;
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(pk, t + 0.03);
      a.gain.setTargetAtTime(pk * 0.75, t + 0.035, 0.12);
      a.gain.setTargetAtTime(0, t + dur, 0.035);
      o.connect(fl); fl.connect(a); a.connect(dst);
      const stop = t + dur + 0.25, nodes = [o, fl, a];
      if (dur > 0.45) {
        const l = ac.createOscillator(), lg = E.g(0); l.frequency.value = 5.4;
        lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(0, t + 0.22); lg.gain.linearRampToValueAtTime(f * 0.007, t + 0.5);
        l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(stop); nodes.push(l, lg);
      }
      o.start(t); o.stop(stop); end(o, nodes);
    },
    brassChord(t, dst, notes, dur, vel, bright = 1) { for (const n of notes) I.brass(t + Math.random() * 0.008, dst, n, dur, vel * 0.7, bright); },
    flute(t, dst, midi, dur, vel) {
      const f = mtof(midi);
      const o = ac.createOscillator(); o.setPeriodicWave(E.wFlute); o.frequency.value = f;
      const a = E.g(0), pk = 0.3 * vel;
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(pk, t + 0.05);
      a.gain.setTargetAtTime(pk * 0.8, t + 0.06, 0.2); a.gain.setTargetAtTime(0, t + dur, 0.05);
      o.connect(a); a.connect(dst);
      const stop = t + dur + 0.3, nodes = [o, a];
      if (dur > 0.35) {
        const l = ac.createOscillator(), lg = E.g(0); l.frequency.value = 5;
        lg.gain.setValueAtTime(0, t + 0.15); lg.gain.linearRampToValueAtTime(f * 0.006, t + 0.45);
        l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(stop); nodes.push(l, lg);
      }
      nhit(t, dst, 0.05 * vel, 'bandpass', f * 2, 1.2, 0.12, 0.03);   // soplo
      o.start(t); o.stop(stop); end(o, nodes);
    },
    // sintetizador sustractivo genérico (bajo, arpegio, solista, acordes)
    syn(t, dst, midi, dur, o) {
      const f = mtof(midi), vel = o.v ?? 0.8;
      const a = E.g(0), fl = E.bq('lowpass', o.cut ?? 1200, o.q ?? 3);
      const os = [];
      const mk = (type, mult, det) => { const x = ac.createOscillator(); x.type = type; x.frequency.value = f * mult; x.detune.value = det; x.connect(fl); os.push(x); };
      mk(o.type || 'sawtooth', 1, o.det ?? 0);
      if (o.type2) mk(o.type2, o.mult2 ?? 1, -(o.det ?? 0));
      const cut = o.cut ?? 1200, env = o.env ?? 2000, dec = o.dec ?? 0.2, att = o.att ?? 0.004, rel = o.rel ?? 0.06;
      fl.frequency.setValueAtTime(cut + env, t); fl.frequency.setTargetAtTime(cut, t + att, dec);
      const pk = 0.22 * vel, sus = o.sus ?? 0.6;
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(pk, t + att);
      a.gain.setTargetAtTime(pk * sus, t + att, dec);
      a.gain.setTargetAtTime(0, t + dur, rel);
      fl.connect(a); a.connect(dst);
      const stop = t + dur + rel * 6 + 0.02;
      for (const x of os) { x.start(t); x.stop(stop); }
      os.push(fl, a); end(os[0], os);
    },
    synChord(t, dst, notes, dur, o) { for (const n of notes) I.syn(t, dst, n, dur, o); },
    pad(t, dst, notes, dur, vel, cut = 1600) {
      const a = E.g(0), fl = E.bq('lowpass', cut, 0.8);
      const pk = 0.09 * vel, att = Math.min(0.5, dur * 0.3);
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(pk, t + att);
      a.gain.setValueAtTime(pk, t + dur); a.gain.setTargetAtTime(0, t + dur, 0.25);
      fl.connect(a); a.connect(dst);
      const os = [];
      for (const n of notes) for (const d of [-7, 7]) {
        const x = ac.createOscillator(); x.type = 'sawtooth'; x.frequency.value = mtof(n); x.detune.value = d + (Math.random() - 0.5) * 4;
        x.connect(fl); x.start(t); x.stop(t + dur + 1.6); os.push(x);
      }
      os.push(fl, a); end(os[0], os);
    },
    // campanita FM (sintonías)
    bell(t, dst, midi, vel) {
      const f = mtof(midi), c = ac.createOscillator(), m = ac.createOscillator(), mg = E.g(0), a = E.g(0);
      c.frequency.value = f; m.frequency.value = f * 3.5;
      mg.gain.setValueAtTime(f * 2, t); mg.gain.exponentialRampToValueAtTime(f * 0.05, t + 1.2);
      m.connect(mg); mg.connect(c.frequency); c.connect(a); a.connect(dst);
      decayEnv(a, t, 0.18 * vel, 1.3, 0.002);
      c.start(t); m.start(t); c.stop(t + 1.4); m.stop(t + 1.4); end(c, [c, m, mg, a]);
    },

    // ── percusión
    kick(t, dst, v, hard) { thump(t, dst, v, hard ? 170 : 140, 46, hard ? 0.36 : 0.3); if (hard) nhit(t, dst, v * 0.25, 'highpass', 3000, 0.7, 0.012); },
    snare(t, dst, v, gate) {
      thump(t, dst, v * 0.45, 210, 165, 0.09, 'triangle');
      if (gate) {   // caja «gated» ochentera: cola de ruido que se corta en seco
        const s = noiseSrc(t, 0.32), fl = E.bq('highpass', 1300, 0.7), gn = E.g(0);
        gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(v * 0.75, t + 0.002);
        gn.gain.setTargetAtTime(v * 0.45, t + 0.003, 0.06); gn.gain.setValueAtTime(v * 0.4, t + 0.22); gn.gain.linearRampToValueAtTime(0, t + 0.27);
        s.connect(fl); fl.connect(gn); gn.connect(dst); end(s, [s, fl, gn]);
      } else nhit(t, dst, v * 0.7, 'highpass', 1700, 0.7, 0.15);
    },
    rim(t, dst, v) { nhit(t, dst, v * 0.6, 'bandpass', 1900, 4, 0.04); thump(t, dst, v * 0.3, 480, 420, 0.03, 'triangle'); },
    hat(t, dst, v, open, f = 7200) { nhit(t, dst, v * 0.5, 'highpass', f, 0.8, open ? 0.24 : 0.035); },
    shaker(t, dst, v) { nhit(t, dst, v * 0.3, 'bandpass', 6500, 1.1, 0.05, 0.012); },
    crash(t, dst, v, dec = 1.3) { nhit(t, dst, v * 0.45, 'highpass', 4800, 0.6, dec, 0.002); nhit(t, dst, v * 0.2, 'bandpass', 8200, 1.5, dec * 0.6); },
    tom(t, dst, v, f) { thump(t, dst, v * 0.8, f * 1.7, f, 0.28); },
    // palma: tres impactos muy juntos (varias manos) y cola corta; «sorda» más grave y apagada
    clap(t, dst, v, sorda) {
      const s = noiseSrc(t, 0.16), fl = E.bq('bandpass', sorda ? 950 : 2100 + Math.random() * 300, sorda ? 1.1 : 1.4), gn = E.g(0);
      gn.gain.setValueAtTime(0, t);
      for (let k = 0; k < 3; k++) { const a = t + k * 0.0085; gn.gain.linearRampToValueAtTime(v, a + 0.001); gn.gain.linearRampToValueAtTime(v * 0.25, a + 0.0075); }
      gn.gain.linearRampToValueAtTime(v * 0.8, t + 0.027); gn.gain.exponentialRampToValueAtTime(0.0008, t + (sorda ? 0.07 : 0.11));
      s.connect(fl); fl.connect(gn); gn.connect(dst); end(s, [s, fl, gn]);
    },
    // cajón: «bajo» (centro del parche) y «slap» (borde, con bordones)
    cajon(t, dst, v, type) {
      if (type === 'B') { thump(t, dst, v, 120, 62, 0.24); nhit(t, dst, v * 0.25, 'lowpass', 500, 0.7, 0.05); }
      else { const k = type === 's' ? 0.3 : 1; nhit(t, dst, v * 0.55 * k, 'bandpass', 2500, 0.9, 0.07); nhit(t, dst, v * 0.25 * k, 'highpass', 4500, 0.7, 0.13); thump(t, dst, v * 0.3 * k, 240, 190, 0.05); }
    },
    // castañuelas: «ria» (carretilla de cuatro golpes) o golpe simple
    cast(t, dst, v, roll) {
      const n = roll ? 4 : 1;
      for (let k = 0; k < n; k++) nhit(t + k * 0.034, dst, v * (roll ? 0.55 + k * 0.15 : 1), 'bandpass', 3100 + Math.random() * 500, 5, 0.022, 0.001);
    },
    // ruido de sintonía al cambiar de emisora
    static(t, dst, dur) {
      const s = noiseSrc(t, dur + 0.05), fl = E.bq('bandpass', 1200, 1.4), gn = E.g(0);
      fl.frequency.setValueAtTime(600, t); fl.frequency.exponentialRampToValueAtTime(3800, t + dur);
      gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(0.08, t + 0.03); gn.gain.setValueAtTime(0.08, t + dur - 0.06); gn.gain.linearRampToValueAtTime(0, t + dur);
      s.connect(fl); fl.connect(gn); gn.connect(dst); end(s, [s, fl, gn]);
      const o = ac.createOscillator(), og = E.g(0); o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(2400, t + dur);
      og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(0.012, t + 0.05); og.gain.linearRampToValueAtTime(0, t + dur);
      o.connect(og); og.connect(dst); o.start(t); o.stop(t + dur + 0.02); end(o, [o, og]);
    },
  };
  return I;
}

// ════════════════════════════════════════════════════════════ canales
const CHAN = {
  gtr: { vol: 0.95, pan: -0.16, send: 0.16, eq: [['peaking', 190, 1, 3], ['peaking', 2600, 1.2, 2.5], ['highshelf', 7000, 0.7, -5]] },
  gtr2: { vol: 0.6, pan: 0.34, send: 0.2, eq: [['peaking', 190, 1, 2], ['highshelf', 7000, 0.7, -5]] },
  lead: { vol: 0.95, pan: 0.1, send: 0.24, eq: [['peaking', 3000, 1, 2]] },
  lead2: { vol: 0.55, pan: -0.28, send: 0.24 },
  flute: { vol: 0.85, pan: 0.12, send: 0.3 },
  flute2: { vol: 0.5, pan: -0.25, send: 0.3 },
  trp: { vol: 0.75, pan: 0.14, send: 0.22 },
  trp2: { vol: 0.55, pan: -0.18, send: 0.22 },
  tbn: { vol: 0.6, pan: -0.28, send: 0.2 },
  horn: { vol: 0.45, pan: 0.3, send: 0.22 },
  tuba: { vol: 0.85, pan: 0, send: 0.04, lp: 1400 },
  bass: { vol: 0.95, pan: 0, send: 0.02, lp: 2400 },
  kick: { vol: 0.9, pan: 0, send: 0.03 },
  snare: { vol: 0.5, pan: 0.05, send: 0.22 },
  hat: { vol: 0.35, pan: 0.25, send: 0.06 },
  perc: { vol: 0.35, pan: -0.2, send: 0.1 },
  cym: { vol: 0.32, pan: -0.12, send: 0.1 },
  tom: { vol: 0.55, pan: 0.1, send: 0.18 },
  palmas: { vol: 0.42, pan: -0.32, send: 0.24 },
  palmas2: { vol: 0.36, pan: 0.3, send: 0.24 },
  cajon: { vol: 0.85, pan: 0.04, send: 0.1 },
  cast: { vol: 0.32, pan: 0.36, send: 0.14 },
  keys: { vol: 0.62, pan: -0.06, send: 0.22 },
  organ: { vol: 0.5, pan: 0.05, send: 0.2 },
  pad: { vol: 0.5, pan: 0, send: 0.3 },
  stab: { vol: 0.42, pan: 0.05, send: 0.2 },
  arp: { vol: 0.32, pan: 0.28, send: 0.18, delay: { beats: 0.75, fb: 0.32, mix: 0.35 } },
  syl: { vol: 0.4, pan: -0.05, send: 0.28, delay: { beats: 0.75, fb: 0.28, mix: 0.3 } },
  bell: { vol: 0.5, pan: 0.2, send: 0.3 },
  drums: { vol: 0.9, pan: 0, send: 0.06, lp: 5200 },   // batería lo-fi (apagada)
  crackle: { vol: 0.5, pan: 0, send: 0 },
};

// ════════════════════════════════════════════════════════════ estilos
const GP_RUMBA = ['D..uG.u.D.u.G.uu', 'R..uG.u.D.u.G.u.', 'D.uuG.uuD.uuG.u.', 'D..uG.uuD..uG.uu'];
const CAJ_RUMBA = ['B..sS.sB.sS.s.s.', 'B...S.sB..s.S.s.', 'B..sS..B.sB.S.ss'];

const NAMES = {
  rumba: {
    t: ['Me robaste el aparcamiento', 'Tu prima la de Coria', 'Rumba de la rotonda', 'El ventilador de mi abuela', 'Agosto sin piscina', 'Tápame que hace relente', 'Mi suegra tiene wifi', 'Tus ojos de aceituna aliñá', 'Bailando en el carril bici', 'Corazón de gazpacho', 'Que no me toques el palmito', 'La moto de mi primo'],
    a: ['Los Primos del Aljarafe', 'Er Niño de la Rotonda', 'Las Hermanas Gazpacho', 'Rumba Tres Tapas', 'Los del Carril Bici', 'Manolo y sus Chanclas', 'La Niña del Botijo', 'Los Rumberos del Ventilador'],
  },
  sevillanas: {
    t: ['Sevillanas del mosto nuevo', 'Sevillanas de la rotonda', 'Cuatro coplas pa’ mi cuñao', 'Sevillanas del toldo verde', 'Al Rocío en patinete', 'Sevillanas de la siesta', 'Las del vaso de rebujito', 'Sevillanas del río bajito'],
    a: ['Coro Rociero Los Botijos', 'Las Faralaes de Palomares', 'Hermanos Albero', 'Los Romeros del Aire Acondicionado', 'Coro La Peineta Torcía', 'Trío Volantes'],
  },
  pasodoble: {
    t: ['Pasodoble Er Concejá', 'Agüita fresca', 'Pasodoble de la caseta', 'Olé tu tractor', 'Pasodoble del bocadillo', 'Feria y media', 'El pañuelo de lunares', 'Pasodoble a la sombra'],
    a: ['Charanga Los Desafinaos', 'Banda Cultural El Botellín', 'Charanga La Tuba Contenta', 'Agrupación Musical Más Vale Tarde', 'Charanga Los del Tambor Mojao'],
  },
  synthpop: {
    t: ['Amor en cinta de casete', 'Neón en la venta', 'Robots en la vega', 'Bailando en el súper', 'Mi corazón es un disquete', 'Hombreras de cristal', 'Noche de walkman', 'Teletexto de amor', 'Polígono de madrugada'],
    a: ['Los Contadores de la Luz', 'Sintetizadora Paqui', 'Disquete Azul', 'Cinta de Cromo', 'Los Hombres Grúa', 'Laca y Láser'],
  },
  lofi: {
    t: ['Naranjos dormidos', 'Beats para esperar el autobús', 'Calor a las tres de la mañana', 'Grillos y semáforos en ámbar', 'Persiana a media altura', 'La plaza vacía', 'Sobremesa infinita', 'Ventilador en el dos'],
    a: ['siesta.wav', 'abuela beats', 'ventilador_lento', 'lofi primo', 'el gato de la plaza', 'botijo sound system'],
  },
};

// construye la lista de compases a partir de secciones [nombre, progresión, compases, extra]
function buildBars(sections, beats) {
  const bars = [];
  for (const [sec, prog, n, extra] of sections) {
    for (let i = 0; i < n; i++) bars.push({ sec, ch: prog[i % prog.length], si: i, sn: n, beats, ...(extra || {}) });
  }
  for (let i = 0; i < bars.length; i++) bars[i].next = bars[i + 1]?.ch || bars[i].ch;
  return bars;
}
function finishSong(s, r, style) {
  s.style = style; s.spb = 60 / s.bpm;
  s.title = r.pick(NAMES[style].t); s.artist = r.pick(NAMES[style].a);
  s.dur = s.bars.reduce((a, b) => a + b.beats * s.spb, 0);
  s.tail = 1.1;
  return s;
}
const perBar = (bars, n) => bars.map(b => b.slice(0, n));

const STY = {
  // ───────────────────────────────────────── rumba / flamenquito (4/4, cadencia andaluza)
  rumba: {
    trim: 1.0,
    compose(r) {
      const key = r.pick([9, 4, 2, 11, 7]), bpm = r.int(100, 116);
      const i = C(key, 0, 'm'), VII = C(key, 10, 'M'), VI = C(key, 8, 'M'), V = C(key, 7, r.chance(0.5) ? 'M' : '7'), iv = C(key, 5, 'm'), III = C(key, 3, 'M');
      const Vf = C(key, 7, '7b9');
      const verse = r.pick([[i, VII, VI, V], [i, i, VII, VII, VI, VI, V, V], [iv, i, V, i], [i, iv, VII, III, VI, iv, V, V]]);
      const chorus = r.pick([[VI, VII, i, i, VI, VII, V, V], [VI, V, VI, V], [III, VII, i, V], [iv, VII, III, VI, iv, V, i, i]]);
      const fals = r.pick([[i, VII, VI, V], [iv, i, V, i], [V, V, iv, Vf], [VI, V, iv, V]]);
      const cad = [i, VII, VI, V];
      const S = [['intro', cad, 4], ['verse', verse, 8], ['chorus', chorus, 8], ['falseta', fals, 8], ['verse', verse, 8, { v2: 1 }], ['chorus', chorus, 8],
        ['break', [V], 4], ['chorus', chorus, 8, { last: 1 }], ['outro', cad, 4], ['end', [i], 1]];
      const s = { key, bpm, beats: 4, bars: buildBars(S, 4) };
      const kp = keyPcs(key, 'min');
      s.kp = kp;
      s.lead = r.pick(['gtr', 'gtr', 'flute', 'trp']);
      const lo = s.lead === 'trp' ? 62 : 64, hi = lo + 19;
      const cellsV = [[[0, 0.5], [0.5, 0.5], [1, 1], [2.5, 0.5], [3, 1]], [[0, 0.75], [0.75, 0.25], [1, 0.5], [1.5, 0.5], [2, 2]], [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 1.5]], [[0, 1.5], [1.5, 0.5], [2, 1], [3, 0.5], [3.5, 0.5]]];
      const cad4 = [[[0, 3]], [[0, 1], [1, 3]], [[0, 0.5], [0.5, 0.5], [1, 3]]];
      s.mel = {
        verse: genMelody(r, { chords: S[1][1].length < 8 ? [...verse, ...verse] : verse, kp, lo, hi, cells: cellsV, cad: cad4, beats: 4 }),
        chorus: genMelody(r, { chords: chorus.length < 8 ? [...chorus, ...chorus] : chorus, kp, lo: lo + 2, hi: hi + 2, cells: cellsV.slice(0, 3), cad: cad4, beats: 4 }),
        falseta: genMelody(r, { chords: [...fals, ...fals], kp, lo: 57, hi: 81, beats: 4, cad: [[[0, 0.25], [0.25, 0.25], [0.5, 0.25], [0.75, 0.25], [1, 3]]],
          cells: [[[0, 0.25], [0.25, 0.25], [0.5, 0.25], [0.75, 0.25], [1, 0.5], [1.5, 0.5], [2, 0.25], [2.25, 0.25], [2.5, 0.25], [2.75, 0.25], [3, 1]], [[0, 0.5], [0.5, 0.25], [0.75, 0.25], [1, 0.25], [1.25, 0.25], [1.5, 0.25], [1.75, 0.25], [2, 1], [3, 0.5], [3.5, 0.5]], [[0, 0.25], [0.25, 0.25], [0.5, 0.5], [1, 0.25], [1.25, 0.25], [1.5, 0.5], [2, 0.25], [2.25, 0.25], [2.5, 0.25], [2.75, 0.25], [3, 0.25], [3.25, 0.25], [3.5, 0.5]]] }),
      };
      s.gpat = { intro: r.pick(GP_RUMBA), verse: r.pick(GP_RUMBA), chorus: r.pick(GP_RUMBA), falseta: 'D...u.u.D...u.u.', outro: r.pick(GP_RUMBA), break: 'G...............' };
      s.caj = { verse: r.pick(CAJ_RUMBA), chorus: r.pick(CAJ_RUMBA) };
      s.palm = r.pick([[[2, 0.5], [4, 0.95], [6, 0.5], [10, 0.5], [12, 0.95], [14, 0.5]], [[0, 0.5], [3, 0.6], [4, 0.95], [6, 0.55], [8, 0.5], [11, 0.6], [12, 0.95], [14, 0.55]]]);
      s.shaker = r.chance(0.5);
      return finishSong(s, r, 'rumba');
    },
    bar(P, s, i, t0) {
      const b = s.bars[i], sp = s.spb / 4, I = P.I, at = P.at;
      const V = gtrVoicing(b.ch), sec = b.sec, lastBar = b.si === b.sn - 1;
      const gtr = P.ch('gtr'), caj = P.ch('cajon'), bass = P.ch('bass');
      if (sec === 'end') {
        for (let j = 0; j < 4; j++) at(t0 + j * 0.03, I.strum, gtr, V, 0.5 + j * 0.15, { spread: 0.008, damp: j < 3 ? 0.03 : undefined });
        at(t0, I.cajon, caj, 1, 'B'); at(t0, I.cajon, caj, 0.8, 'S');
        at(t0, I.clap, P.ch('palmas'), 0.9); at(t0 + 0.012, I.clap, P.ch('palmas2'), 0.9);
        at(t0, I.pluck, bass, bassMidi(b.ch), 0.9, { kind: 'bass' });
        return;
      }
      // guitarra rítmica
      let pat = s.gpat[sec] || GP_RUMBA[0];
      if (lastBar && sec !== 'break' && sec !== 'outro') pat = 'D.u.D.u.R...R.uu';
      if (sec === 'break' && b.si === b.sn - 1) pat = 'G...G...R...R...';
      P.gtrPattern(pat, t0, sp, V, sec === 'falseta' ? 0.7 : 1);
      // palmas (desde el tercer compás de la intro)
      if (!(sec === 'intro' && b.si < 2)) {
        for (const [k, v] of s.palm) {
          const t = t0 + k * sp;
          at(t + P.hum(), I.clap, P.ch('palmas'), v * 0.9);
          if (v > 0.7 || sec === 'chorus') at(t + 0.006 + P.hum(), I.clap, P.ch('palmas2'), v * 0.8, v < 0.7);
        }
      }
      // cajón
      if (sec !== 'intro') {
        let cp = s.caj[sec === 'chorus' ? 'chorus' : 'verse'];
        if (lastBar) cp = 'B..sS.sB.sSsSsSS';
        for (let k = 0; k < 16; k++) {
          const c = cp[k]; if (c === '.') continue;
          const v = c === 's' ? 0.6 : lastBar && k > 9 ? 0.55 + (k - 9) * 0.06 : 0.9;
          at(t0 + k * sp + P.hum(), I.cajon, caj, v, c);
        }
        if (s.shaker && sec !== 'break') for (let k = 0; k < 16; k += 2) at(t0 + k * sp + sp * 0.1, I.shaker, P.ch('perc'), k % 4 === 2 ? 0.8 : 0.45);
      }
      // bajo
      if (sec !== 'intro' && sec !== 'break') {
        const R0 = bassMidi(b.ch), nx = bassMidi(b.next);
        const fifth = R0 + 7 <= 40 ? R0 + 7 : R0 - 5;
        const seq = [[0, R0, 0.95, 1.4], [6, fifth, 0.7, 0.4], [8, R0 + 12 <= 45 ? R0 + 12 : R0, 0.8, 0.9], [14, nx + (nx > R0 ? -1 : 2), 0.65, 0.3]];
        for (const [k, m, v, d] of seq) at(t0 + k * sp, I.pluck, bass, m, v, { kind: 'bass', damp: d * s.spb });
      }
      // melodía
      const mel = sec === 'verse' ? s.mel.verse : sec === 'chorus' ? s.mel.chorus : sec === 'falseta' ? s.mel.falseta : null;
      if (mel) {
        const notes = mel[b.si % mel.length] || [];
        for (const n of notes) {
          const t = t0 + n.o * s.spb + P.hum(), d = n.d * s.spb;
          if (sec === 'falseta') { at(t, I.pluck, P.ch('lead'), n.m, n.v * 0.9, { kind: 'lead', damp: d + 0.06 }); continue; }
          P.leadNote(s.lead, t, n.m, d, n.v * (b.v2 && n.o % 1 ? 0.85 : 1));
          if (sec === 'chorus') P.leadNote(s.lead, t + 0.01, thirdBelow(n.m, s.kp, b.ch), d, n.v * 0.6, 2);
        }
      }
    },
  },

  // ───────────────────────────────────────── sevillanas (3/4, cuatro coplas)
  sevillanas: {
    trim: 0.85,
    compose(r) {
      const key = r.pick([4, 9, 2, 7]), bpm = r.int(176, 198);
      const I = C(key, 0, 'M'), IV = C(key, 5, 'M'), V7 = C(key, 7, '7'), vi = C(key, 9, 'm'), ii = C(key, 2, 'm');
      const kp = keyPcs(key, 'maj');
      const S = [['intro', [I, I, V7, V7, V7, V7, I, I], 8]];
      const terProgs = [[I, I, V7, V7, V7, V7, I, I], [I, IV, I, V7, V7, V7, I, I], [IV, IV, I, I, V7, V7, I, I], [vi, vi, V7, V7, ii, V7, I, I], [I, I, IV, IV, V7, V7, I, I]];
      const s = { key, bpm, beats: 3, kp, coplas: [] };
      for (let c = 0; c < 4; c++) {
        const ter = r.pick(terProgs);
        S.push(['sal', [I, V7, V7, I], 4, { c }]);
        for (let t = 0; t < 3; t++) {
          S.push(['ter', ter, 8, { c, t }]);
          S.push(t < 2 ? ['int', [V7, I], 2, { c, t }] : ['cie', [V7, I], 2, { c }]);
        }
        if (c < 3) S.push(['pausa', [I], 1, { c }]);
        const lead = r.pick(['flute', 'gtr', 'flute', 'gtrflute']);
        const cells = [[[0, 1], [1, 1], [2, 1]], [[0, 1.5], [1.5, 0.5], [2, 1]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 1]], [[0, 2], [2, 1]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 1]]];
        s.coplas.push({
          lead,
          mel: genMelody(r, { chords: ter, kp, lo: 64, hi: 84, cells, cad: [[[0, 3]], [[0, 2], [2, 1]]], beats: 3 }),
          sal: genMelody(r, { chords: [I, V7, V7, I], kp, lo: 59, hi: 79, beats: 3, phrase: 4, cells: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5]]], cad: [[[0, 2]]] }),
        });
      }
      s.introMel = genMelody(r, { chords: [V7, V7, I, I], kp, lo: 59, hi: 79, beats: 3, cells: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1]], [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5]]], cad: [[[0, 2]]] });
      s.gpat = { intro: r.pick(['R.D.Du', 'R.d.D.', 'D.R.D.']), ter: r.pick(['D.d.d.', 'R.d.du', 'D.d.du']), sal: 'R.D.Du', int: 'R.D.D.' };
      s.bars = buildBars(S, 3);
      return finishSong(s, r, 'sevillanas');
    },
    bar(P, s, i, t0) {
      const b = s.bars[i], sp = s.spb / 2, I = P.I, at = P.at, sec = b.sec;
      if (sec === 'pausa') return;
      const V = gtrVoicing(b.ch), gtr = P.ch('gtr'), bass = P.ch('bass'), cast = P.ch('cast');
      const stop = sec === 'cie' && b.si === 1;
      if (stop) {   // ¡parada!: todos a la vez en la primera parte y silencio
        for (let j = 0; j < 4; j++) at(t0 + j * 0.028, I.strum, gtr, V, 0.45 + j * 0.17, { spread: 0.007, damp: j < 3 ? 0.03 : 0.75 });
        at(t0, I.clap, P.ch('palmas'), 1); at(t0 + 0.01, I.clap, P.ch('palmas2'), 0.95);
        at(t0 - 0.1, I.cast, cast, 0.9, true);
        at(t0, I.pluck, bass, bassMidi(b.ch) + 12, 0.9, { kind: 'bass', damp: 0.7 });
        const cp = s.coplas[b.c], last = cp.mel[7]?.[0];
        if (last) P.leadNote(cp.lead === 'gtr' ? 'gtr' : 'flute', t0, nearestChordTone(last.m, b.ch, 60, 86), 0.6, 0.9);
        return;
      }
      let pat = s.gpat[sec] || 'R.D.Du';
      if (sec === 'intro' && b.si >= 4) pat = 'D.....';
      if (sec === 'ter' && b.si === 7) pat = 'R.D.R.';
      P.gtrPattern(pat, t0, sp, V, sec === 'ter' ? 0.8 : 1);
      // palmas a negras, acento en la primera
      if (!(sec === 'intro' && b.si < 2)) {
        for (let k = 0; k < 3; k++) {
          const v = k === 0 ? 0.95 : 0.55;
          at(t0 + k * s.spb + P.hum(), I.clap, P.ch('palmas'), v);
          if (k === 0 || sec !== 'ter') at(t0 + k * s.spb + 0.007 + P.hum(), I.clap, P.ch('palmas2'), v * 0.85);
        }
      }
      // castañuelas: «ria» en la primera, «pi» en la segunda, «pi-tá» en la tercera
      if (sec !== 'intro' || b.si >= 4) {
        at(t0, I.cast, cast, 0.8, true);
        at(t0 + s.spb, I.cast, cast, 0.6);
        at(t0 + 2 * s.spb, I.cast, cast, 0.6); at(t0 + 2.5 * s.spb, I.cast, cast, 0.75);
      }
      // bajo
      if (sec !== 'intro' || b.si >= 2) {
        const R0 = bassMidi(b.ch);
        at(t0, I.pluck, bass, R0 + 12, 1, { kind: 'bass', damp: s.spb * 1.8 });
        at(t0 + 2 * s.spb, I.pluck, bass, R0 + 19 <= 52 ? R0 + 19 : R0 + 7, 0.7, { kind: 'bass', damp: s.spb * 0.9 });
      }
      // melodías: falsetas de guitarra en intro/salida/interludio, copla en los tercios
      let notes = null, who = 'gtrlead';
      const cp = s.coplas[b.c ?? 0];
      if (sec === 'intro' && b.si >= 4) notes = s.introMel[b.si - 4];
      else if (sec === 'sal') notes = cp.sal[b.si];
      else if (sec === 'int') notes = cp.sal[2 + b.si];
      else if (sec === 'ter') { notes = cp.mel[b.si]; who = cp.lead; }
      if (notes) for (const n of notes) {
        const t = t0 + n.o * s.spb + P.hum(), d = n.d * s.spb;
        if (who === 'gtrlead') { at(t, I.pluck, P.ch('lead'), n.m - 12 >= 52 ? n.m - 12 : n.m, n.v * 0.95, { kind: 'lead', damp: d + 0.05 }); continue; }
        const v = n.v * (b.t === 1 ? 0.92 : 1);
        if (who === 'gtrflute') { P.leadNote('flute', t, n.m, d, v); P.leadNote('gtr', t, n.m - 12, d, v * 0.8); }
        else P.leadNote(who, t, n.m, d, v);
        if (b.t === 2) P.leadNote(who === 'gtr' ? 'gtr' : 'flute', t + 0.008, thirdBelow(n.m, s.kp, b.ch), d, v * 0.55, 2);
      }
    },
  },

  // ───────────────────────────────────────── pasodoble de charanga (2/4, metales)
  pasodoble: {
    trim: 1.0,
    compose(r) {
      const key = r.pick([2, 7, 9, 4, 0]), bpm = r.int(106, 118);
      const i = C(key, 0, 'm'), iv = C(key, 5, 'm'), V7 = C(key, 7, '7'), VI = C(key, 8, 'M'), III = C(key, 3, 'M'), VII = C(key, 10, '7');
      const tk = r.chance(0.5) ? (key + 3) % 12 : (key + 5) % 12;   // trío en el relativo mayor o en la subdominante
      const T = { I: C(tk, 0, 'M'), IV: C(tk, 5, 'M'), V7: C(tk, 7, '7'), ii: C(tk, 2, 'm'), vi: C(tk, 9, 'm') };
      const A = r.pick([[i, i, V7, V7, V7, V7, i, i, iv, iv, i, i, V7, V7, i, i], [i, i, iv, iv, V7, V7, i, i, VI, VI, iv, iv, V7, V7, i, i]]);
      const B = r.pick([[III, III, VII, VII, VII, VII, III, III, iv, iv, i, i, V7, V7, i, i], [VI, VI, III, III, iv, iv, V7, V7, VI, VI, III, III, iv, V7, i, i]]);
      const Tp = r.pick([[T.I, T.I, T.V7, T.V7, T.V7, T.V7, T.I, T.I, T.IV, T.IV, T.I, T.I, T.V7, T.V7, T.I, T.I], [T.I, T.I, T.IV, T.IV, T.V7, T.V7, T.I, T.I, T.vi, T.vi, T.ii, T.ii, T.V7, T.V7, T.I, T.I]]);
      const S = [['intro', [V7, V7, V7, V7, iv, iv, V7, V7], 8], ['A', A, 16], ['A2', A, 16], ['B', B, 16], ['br', [C(tk, 7, '7')], 4],
        ['T', Tp, 16], ['T2', Tp, 16], ['TF', Tp, 16], ['coda', [T.IV, T.V7, T.I, T.I, T.V7, T.I], 6]];
      const s = { key, tk, bpm, beats: 2, bars: buildBars(S, 2) };
      const kpA = keyPcs(key, 'min'), kpT = keyPcs(tk, 'maj');
      s.kpA = kpA; s.kpT = kpT;
      const cells = [[[0, 0.75], [0.75, 0.25], [1, 1]], [[0, 0.5], [0.5, 0.25], [0.75, 0.25], [1, 0.5], [1.5, 0.5]], [[0, 1.5], [1.5, 0.5]], [[0, 0.25], [0.25, 0.25], [0.5, 0.5], [1, 0.75], [1.75, 0.25]], [[0, 0.75], [0.75, 0.25], [1, 0.75], [1.75, 0.25]]];
      const cad = [[[0, 2]], [[0, 1], [1, 1]]];
      s.mel = {
        intro: genMelody(r, { chords: S[0][1], kp: kpA, lo: 67, hi: 86, cells: [cells[0], cells[4], cells[3]], cad, beats: 2, phrase: 4 }),
        A: genMelody(r, { chords: A, kp: kpA, lo: 64, hi: 84, cells, cad, beats: 2, phrase: 4 }),
        B: genMelody(r, { chords: B, kp: kpA, lo: 64, hi: 84, cells, cad, beats: 2, phrase: 4 }),
        T: genMelody(r, { chords: Tp, kp: kpT, lo: 50, hi: 67, cells: [[[0, 1.5], [1.5, 0.5]], [[0, 1], [1, 1]], [[0, 0.75], [0.75, 0.25], [1, 1]], [[0, 2]]], cad: [[[0, 2]]], beats: 2, phrase: 4 }),
      };
      return finishSong(s, r, 'pasodoble');
    },
    bar(P, s, i, t0) {
      const b = s.bars[i], sp = s.spb / 4, I = P.I, at = P.at, sec = b.sec;
      const trio = sec === 'T' || sec === 'T2' || sec === 'TF' || sec === 'br' || sec === 'coda';
      const kp = trio ? s.kpT : s.kpA;
      const snare = P.ch('snare'), kick = P.ch('kick'), cym = P.ch('cym');
      if (sec === 'coda' && b.si === b.sn - 1) {   // ¡chimpún!
        const Vc = keysVoicing(s.bars[i - 1].ch, 66, 3), Ic = keysVoicing(b.ch, 67, 3);
        at(t0, I.brassChord, P.ch('trp'), Vc, 0.16, 0.95); at(t0, I.brass, P.ch('tuba'), bassMidi(s.bars[i - 1].ch) + 12, 0.16, 0.9, 0.5);
        at(t0, I.kick, kick, 0.8); at(t0, I.snare, snare, 0.7);
        at(t0 + s.spb, I.brassChord, P.ch('trp'), Ic, 0.32, 1); at(t0 + s.spb, I.brassChord, P.ch('tbn'), Ic.map(m => m - 12), 0.32, 0.9);
        at(t0 + s.spb, I.brass, P.ch('tuba'), bassMidi(b.ch) + 12, 0.32, 1, 0.5);
        at(t0 + s.spb, I.kick, kick, 1); at(t0 + s.spb, I.crash, cym, 1, 1.6);
        return;
      }
      const loud = sec === 'TF' ? 1 : sec === 'T' ? 0.7 : 0.85;
      // tuba: tónica y quinta
      const R0 = bassMidi(b.ch) + 12, q = R0 + 7 <= 50 ? R0 + 7 : R0 - 5;
      at(t0, I.brass, P.ch('tuba'), R0, s.spb * 0.5, 0.78 * loud, 0.45);
      at(t0 + s.spb, I.brass, P.ch('tuba'), b.si % 2 ? R0 : q, s.spb * 0.5, 0.68 * loud, 0.45);
      // acordes a contratiempo (el «chun» de la charanga)
      const stab = keysVoicing(b.ch, 62, 3);
      if (sec !== 'intro') for (const k of [2, 6]) at(t0 + k * sp, I.brassChord, P.ch('horn'), stab, s.spb * 0.28, 0.75 * loud, 0.7);
      // percusión
      const phraseEnd = (b.si % 8) === 7;
      at(t0, I.kick, kick, 0.85 * loud);
      if (sec === 'TF') at(t0 + s.spb, I.kick, kick, 0.7);
      if (sec !== 'T' || b.si % 2 === 0) at(t0, I.crash, cym, (sec === 'TF' ? 0.75 : 0.45) * (b.si === 0 ? 1.3 : 1), b.si === 0 ? 1.4 : 0.5);
      if (sec === 'TF') at(t0 + s.spb, I.crash, cym, 0.5, 0.5);
      if (phraseEnd || (sec === 'intro' && b.si === 7) || sec === 'br') {
        for (let k = 0; k < 16; k++) at(t0 + k * sp / 2, I.snare, snare, 0.25 + k * 0.03);   // redoble
      } else {
        const pat = sec === 'T' ? [0, 4] : [0, 2, 3, 4, 6, 7];
        for (const k of pat) at(t0 + k * sp + P.hum(), I.snare, snare, k % 4 === 0 ? 0.65 : 0.35);
      }
      // melodías
      let mel = null, ch = 'trp';
      if (sec === 'intro') mel = s.mel.intro;
      else if (sec === 'A' || sec === 'A2') mel = s.mel.A;
      else if (sec === 'B') mel = s.mel.B;
      else if (sec === 'T' || sec === 'T2' || sec === 'TF') { mel = s.mel.T; ch = 'tbn'; }
      if (mel) for (const n of mel[b.si] || []) {
        const t = t0 + n.o * s.spb + P.hum(), d = n.d * s.spb;
        if (ch === 'trp') {
          at(t, I.brass, P.ch('trp'), n.m, d, n.v * 0.95, 1);
          if (sec === 'intro') at(t, I.brass, P.ch('tbn'), n.m - 12, d, n.v * 0.8, 0.8);
          if (sec === 'A2' || sec === 'B') at(t, I.brass, P.ch('trp2'), thirdBelow(n.m, kp, b.ch), d, n.v * 0.7, 0.9);
        } else {
          at(t, I.brass, P.ch('tbn'), n.m, d, n.v * (sec === 'TF' ? 1 : 0.85), 0.75);
          if (sec !== 'T') at(t, I.brass, P.ch('trp'), n.m + 12, d, n.v * 0.85, 1);
          if (sec === 'TF') at(t, I.brass, P.ch('trp2'), thirdBelow(n.m + 12, kp, b.ch), d, n.v * 0.7, 0.9);
        }
      }
      if (sec === 'br') at(t0, I.brass, P.ch('trp'), nearestChordTone(74, b.ch, 70, 79), s.spb * 1.9, 0.6 + b.si * 0.1, 0.9);
    },
  },

  // ───────────────────────────────────────── synth-pop ochentero (4/4)
  synthpop: {
    trim: 0.85,
    compose(r) {
      const key = r.int(0, 11), bpm = r.int(112, 126), minor = r.chance(0.65);
      let verse, pre, chorus, bridge, kp;
      if (minor) {
        const i = C(key, 0, 'm'), VI = C(key, 8, 'M'), III = C(key, 3, 'M'), VII = C(key, 10, 'M'), iv = C(key, 5, 'm'), v = C(key, 7, 'm');
        verse = r.pick([[i, VI, III, VII], [i, i, VI, VII], [i, VII, VI, VII], [i, v, VI, VII]]);
        pre = r.pick([[iv, iv, VI, VII], [VI, VII, VI, VII]]);
        chorus = r.pick([[VI, VII, i, i], [i, VI, III, VII], [III, VII, i, VI]]);
        bridge = [iv, VI, iv, VII];
        kp = keyPcs(key, 'min');
      } else {
        const I = C(key, 0, 'M'), V = C(key, 7, 'M'), vi = C(key, 9, 'm'), IV = C(key, 5, 'M'), ii = C(key, 2, 'm'), iii = C(key, 4, 'm');
        verse = r.pick([[I, V, vi, IV], [vi, IV, I, V], [I, iii, IV, V]]);
        pre = r.pick([[ii, ii, IV, V], [IV, V, IV, V]]);
        chorus = r.pick([[I, V, vi, IV], [IV, V, I, vi]]);
        bridge = [vi, IV, ii, V];
        kp = keyPcs(key, 'maj');
      }
      const S = [['intro', verse, 8], ['verse', verse, 8], ['pre', pre, 4], ['chorus', chorus, 8], ['verse', verse, 8, { v2: 1 }], ['pre', pre, 4], ['chorus', chorus, 8],
        ['bridge', bridge, 8], ['chorus', chorus, 8], ['chorus', chorus, 8, { up: 1 }], ['outro', verse, 4]];
      const s = { key, bpm, beats: 4, kp, bars: buildBars(S, 4) };
      const cellsV = [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]], [[0, 1], [1.5, 0.5], [2, 0.5], [2.5, 1.5]], [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 2]], [[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2, 2]]];
      const cad = [[[0, 3]], [[0, 0.5], [0.5, 0.5], [1, 3]]];
      s.mel = {
        verse: genMelody(r, { chords: [...verse, ...verse], kp, lo: 62, hi: 79, cells: [cellsV[1], cellsV[2], [[0, 2], [2.5, 0.5], [3, 1]]], cad, beats: 4 }),
        chorus: genMelody(r, { chords: [...chorus, ...chorus], kp, lo: 67, hi: 86, cells: cellsV, cad, beats: 4 }),
      };
      s.arpMode = r.pick(['up', 'updown', 'oct']);
      return finishSong(s, r, 'synthpop');
    },
    bar(P, s, i, t0) {
      const b = s.bars[i], sp = s.spb / 4, I = P.I, at = P.at, sec = b.sec, lastBar = b.si === b.sn - 1;
      const outroK = sec === 'outro' ? 1 - b.si / (b.sn + 1) : 1;
      const kick = P.ch('kick'), snare = P.ch('snare'), hat = P.ch('hat');
      const drums = !(sec === 'intro' && b.si < 4) && !(sec === 'bridge' && b.si < 4);
      if (drums) {
        const four = sec === 'chorus' || sec === 'pre';
        const kp = four ? [0, 4, 8, 12] : [0, 7, 8, 10];
        for (const k of kp) at(t0 + k * sp, I.kick, kick, 0.78 * outroK, true);
        for (const k of [4, 12]) { at(t0 + k * sp, I.snare, snare, 0.85 * outroK, true); if (sec === 'chorus') at(t0 + k * sp + 0.004, I.clap, P.ch('palmas'), 0.5); }
        for (let k = 0; k < 16; k += sec === 'pre' ? 1 : 2) {
          const open = sec === 'chorus' && k % 4 === 2;
          at(t0 + k * sp, I.hat, hat, (k % 4 === 2 ? 0.75 : 0.45) * outroK, open);
        }
        if (lastBar && sec !== 'outro') {
          if (sec === 'pre') for (let k = 8; k < 16; k++) at(t0 + k * sp, I.snare, snare, 0.3 + (k - 8) * 0.07, true);
          else for (let k = 12; k < 16; k++) at(t0 + k * sp, I.tom, P.ch('tom'), 0.8, [196, 165, 131, 110][k - 12]);
        }
        if (b.si === 0 && (sec === 'chorus' || sec === 'verse')) at(t0, I.crash, P.ch('cym'), 0.8, 1.6);
      }
      // bajo secuenciado a corcheas (octavas)
      if (!(sec === 'intro' && b.si < 2)) {
        const R0 = bassMidi(b.ch) + 12;
        const bo = { type: 'sawtooth', type2: 'square', mult2: 1, cut: 380, env: 1500, dec: 0.09, q: 5, v: 0.72 * outroK, sus: 0.4 };
        if (sec === 'bridge' && b.si < 4) at(t0, I.syn, P.ch('bass'), R0, s.spb * 3.8, { ...bo, cut: 300, env: 600, dec: 0.5 });
        else for (let k = 0; k < 16; k += 2) at(t0 + k * sp, I.syn, P.ch('bass'), (k / 2) % 2 ? R0 + 12 : R0, sp * 1.6, bo);
      }
      // pad / acordes
      const pv = keysVoicing(b.ch, 64, 4);
      if (sec === 'intro' || sec === 'pre' || sec === 'bridge' || sec === 'outro') at(t0, I.pad, P.ch('pad'), pv, s.spb * 4, 0.9 * outroK, sec === 'pre' ? 2400 : 1500);
      if (sec === 'chorus') {
        for (const k of [0, 6, 10]) at(t0 + k * sp, I.synChord, P.ch('stab'), pv, sp * 1.6, { type: 'sawtooth', type2: 'sawtooth', det: 9, cut: 900, env: 3500, dec: 0.12, q: 1.5, v: 0.55, sus: 0.3 });
        at(t0, I.pad, P.ch('pad'), pv, s.spb * 4, 0.55, 2000);
      }
      // arpegio a semicorcheas
      if (sec === 'intro' || sec === 'verse' || sec === 'bridge') {
        const tones = keysVoicing(b.ch, 70, 3);
        const seq = s.arpMode === 'up' ? [...tones, tones[0] + 12] : s.arpMode === 'updown' ? [...tones, tones[0] + 12, tones[2], tones[1]] : [tones[0], tones[0] + 12, tones[1], tones[2]];
        for (let k = 0; k < 16; k++) at(t0 + k * sp, I.syn, P.ch('arp'), seq[k % seq.length], sp * 0.8, { type: 'sawtooth', cut: 1400, env: 3800, dec: 0.06, q: 6, v: (k % 4 ? 0.55 : 0.8) * outroK, sus: 0.2 });
      }
      // melodía principal
      const mel = sec === 'verse' ? s.mel.verse : sec === 'chorus' ? s.mel.chorus : null;
      if (mel) for (const n of mel[b.si % mel.length] || []) {
        const t = t0 + n.o * s.spb, d = n.d * s.spb, up = b.up ? 0 : 0;
        const lo = { type: 'square', type2: 'sawtooth', det: 6, cut: 1500, env: 2500, dec: 0.25, q: 2, v: n.v * 0.8, sus: 0.7, att: 0.01, rel: 0.1 };
        at(t, I.syn, P.ch('syl'), n.m + up, d, lo);
        if (sec === 'chorus') at(t, I.syn, P.ch('syl'), n.m + 12, d, { ...lo, v: n.v * 0.35, type2: null });
      }
    },
  },

  // ───────────────────────────────────────── lo-fi nocturno (4/4 con swing)
  lofi: {
    trim: 0.7,
    compose(r) {
      const key = r.int(0, 11), bpm = r.int(70, 84);
      const ii = C(key, 2, 'm9'), V = C(key, 7, r.chance(0.5) ? '13' : '9'), I = C(key, 0, 'M9'), vi = C(key, 9, 'm9'), IV = C(key, 5, 'M9'), iii = C(key, 4, 'm7');
      const minor = r.chance(0.4);
      const im = C(key, 0, 'm9'), ivm = C(key, 5, 'm9'), VIM = C(key, 8, 'M9'), VIIm = C(key, 10, '13');
      const A = minor ? r.pick([[im, ivm, VIM, VIIm], [im, im, ivm, ivm]]) : r.pick([[ii, V, I, vi], [IV, iii, ii, V], [I, vi, ii, V]]);
      const B = minor ? [VIM, VIIm, im, ivm] : r.pick([[IV, IV, iii, vi], [vi, ii, V, I]]);
      const S = [['intro', A, 2], ['A', A, 8], ['A2', A, 8], ['B', B, 8], ['A2', A, 8, { v2: 1 }], ['B', B, 8, { v2: 1 }], ['A2', A, 8, { v2: 1 }], ['outro', A, 4]];
      const s = { key, bpm, beats: 4, bars: buildBars(S, 4), sw: r.range(0.16, 0.28) };
      const kp = keyPcs(key, minor ? 'min' : 'maj'); s.kp = kp;
      const cells = [[[0, 1.5], [2, 0.5], [2.5, 1.5]], [[0.5, 0.5], [1, 1], [3, 1]], [[0, 3]], [[1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 1]], [[0, 0.75], [0.75, 0.75], [1.5, 2]]];
      s.mel = {
        A: genMelody(r, { chords: [...A, ...A], kp, lo: 67, hi: 84, cells, cad: [[[0, 3.5]], [[0.5, 3]]], beats: 4 }),
        B: genMelody(r, { chords: [...B, ...B], kp, lo: 67, hi: 86, cells, cad: [[[0, 3.5]]], beats: 4 }),
      };
      s.melInst = r.pick(['ep', 'flute', 'ep']);
      s.kpat = r.pick(['x......x..x.....', 'x.........x..x..', 'x......x.x......', 'x..x......x.....']);
      return finishSong(s, r, 'lofi');
    },
    bar(P, s, i, t0) {
      const b = s.bars[i], sp = s.spb / 4, I = P.I, at = P.at, sec = b.sec;
      const tk = k => t0 + (k + (k % 2 ? s.sw : 0)) * sp;   // semicorcheas con swing
      const outroK = sec === 'outro' ? 1 - b.si / (b.sn + 1) : 1;
      const dr = P.ch('drums');
      if (sec !== 'intro' && sec !== 'outro') {
        for (let k = 0; k < 16; k++) if (s.kpat[k] === 'x') at(tk(k), I.kick, dr, k ? 0.55 : 0.65);
        for (const k of [4, 12]) { const t = tk(k) + 0.012; at(t, I.snare, dr, 1); at(t, I.rim, dr, 0.6); at(t, I.hat, dr, 1.1, true, 2200); }
        if (b.si % 4 === 3) at(tk(15), I.rim, dr, 0.35);
        for (let k = 0; k < 16; k += 2) at(tk(k), I.hat, dr, (k % 4 ? 1.0 : 1.5) * (0.75 + P.rnd() * 0.3), false, 3800);
        if (b.si % 2 === 1) at(tk(11), I.hat, dr, 0.4, false, 3800);
      } else if (sec === 'outro' && b.si < 2) for (let k = 0; k < 16; k += 4) at(tk(k), I.hat, dr, 0.5 * outroK, false, 3800);
      // piano eléctrico: acordes recostados (ligeramente tarde)
      const v = keysVoicing(b.ch, 67, 4);
      at(t0 + 0.02, I.epChord, P.ch('keys'), v, s.spb * 2.3, 0.62 * outroK);
      at(tk(10) + 0.02, I.epChord, P.ch('keys'), v, s.spb * 1.3, 0.42 * outroK);
      // bajo redondo
      if (sec !== 'intro') {
        const R0 = bassMidi(b.ch) + 12, nx = bassMidi(b.next) + 12;
        const bo = { type: 'triangle', type2: 'sine', cut: 520, env: 300, dec: 0.2, q: 0.8, v: 0.5 * outroK, sus: 0.8, rel: 0.08 };
        at(t0, I.syn, P.ch('bass'), R0, s.spb * 1.7, bo);
        at(tk(10), I.syn, P.ch('bass'), R0 + 7, s.spb * 0.8, { ...bo, v: 0.38 * outroK });
        at(tk(14), I.syn, P.ch('bass'), nx + (nx > R0 ? -1 : 1), s.spb * 0.4, { ...bo, v: 0.34 * outroK });
      }
      // melodía tranquila
      const mel = sec === 'A2' ? s.mel.A : sec === 'B' ? s.mel.B : null;
      if (mel) for (const n of mel[b.si % mel.length] || []) {
        if (b.v2 && P.rnd() < 0.2) continue;   // la segunda vez deja huecos
        const t = tk(Math.round(n.o * 4)) + 0.015, d = n.d * s.spb;
        if (s.melInst === 'flute') at(t, I.flute, P.ch('flute'), n.m, d, n.v * 0.6);
        else at(t, I.ep, P.ch('keys'), n.m + 12, d, n.v * 0.55);
      }
    },
  },
};

// ════════════════════════════════════════════════════════════ cuñas de Radio Palomares
const CUNAS = [
  ['Publicidad', 'Churrería El Tío Calentito: churros desde las siete, porras desde las ocho y excusas para no ir al gimnasio a todas horas.'],
  ['Publicidad', 'Ferretería Hermanos Tornillo: si no lo tenemos, es que no hace falta. Y si hace falta, se lo pedimos para el martes.'],
  ['Publicidad', 'Bodega La Tinaja Contenta: ya ha llegado el mosto nuevo. Recuerde: el mosto no se conduce, se pasea.'],
  ['Aviso municipal', 'El Ayuntamiento recuerda que la rotonda no es un aparcamiento, por mucho sitio que parezca que hay.'],
  ['Aviso municipal', 'Mañana pasa el camión de la poda. Recojan toldos, macetas y al primo que se queda dormido en la hamaca.'],
  ['Publicidad', 'Peluquería Rizos del Aljarafe: cortes modernos, cortes clásicos y todo lo que pasó ayer en el pueblo, incluido en el precio.'],
  ['Publicidad', 'Taller El Embrague Feliz: le cambiamos el aceite y le contamos el último cotilleo sin cargo adicional.'],
  ['Objetos perdidos', 'Se ha encontrado un sombrero de paja en la Plaza de Andalucía. Su dueño puede recogerlo en el Ayuntamiento presentando el resto del disfraz.'],
  ['Publicidad', 'Bar La Sombrita: cerveza fría, tapa de ensaladilla y un ventilador de los buenos. Abierto hasta que el último diga «la última».'],
  ['Aviso municipal', 'Se recuerda a los vecinos que la siesta no es obligatoria, pero está muy bien vista.'],
  ['El tiempo', 'Previsión para Palomares: calor por la mañana, calor por la tarde y, por la noche, calor pero con grillos.'],
  ['Publicidad', 'Frutería La Sandía Feliz: melones que suenan a hueco del bueno. Si no le convence el toque, se lo cambiamos.'],
  ['Aviso municipal', 'Las palomas de la plaza ruegan que no se les dé pan duro: prefieren picatostes.'],
  ['Publicidad', 'Academia de Sevillanas La Cuarta Copla: aprenda las cuatro en un mes o la cuarta se la regalamos.'],
];
function cunaHora(hour) {
  if (!Number.isFinite(hour)) return null;
  const h = Math.floor(hour), m = Math.floor((hour - h) * 60), hh = `${h}:${String(m).padStart(2, '0')}`;
  const tag = h < 6 ? 'Conduzca con cuidado: los gatos de la plaza no respetan los pasos de cebra.'
    : h < 11 ? 'Hora de tostada con aceite y café con leche.'
    : h < 14 ? 'Busque la sombra, que el Aljarafe aprieta.'
    : h < 17 ? 'La siesta está en su punto: baje un poquito el volumen.'
    : h < 21 ? 'Hora de sacar la silla a la puerta a tomar el fresco.'
    : 'Las farolas ya están encendidas y los grillos, afinados.';
  return ['La hora', `Son las ${hh} en Palomares del Río. ${tag}`];
}

// ════════════════════════════════════════════════════════════ programa (una emisora sonando)
function makeProgram(E, station, seed, ui, hourFn) {
  const { ac, I } = E;
  const r = makeRng(seed);
  let songCount = 0, cunaBag = [];
  // entrada de la emisora: canales → in (volumen por estilo + fundido) → [color] → mezcla
  const inG = E.g(0), sendG = E.g(0);
  const nodes = [inG, sendG];
  let head = inG;
  const style0 = station.style;
  const extras = [];
  if (style0 === 'lofi') {   // cinta: ligero «wow» por retardo modulado y graves/agudos recortados
    const d = ac.createDelay(0.05); d.delayTime.value = 0.012;
    const l = ac.createOscillator(); l.frequency.value = 0.45; const lg = E.g(0.0016); l.connect(lg); lg.connect(d.delayTime); l.start();
    const lp = E.bq('lowpass', 6500, 0.5), hs = E.bq('highpass', 70, 0.7);
    head.connect(d); d.connect(lp); lp.connect(hs); head = hs; nodes.push(d, lg, lp, hs); extras.push(l);
    // crepitar de vinilo
    const n = ac.sampleRate * 3, buf = ac.createBuffer(1, n, ac.sampleRate), x = buf.getChannelData(0);
    for (let i = 0; i < n; i++) { x[i] = (Math.random() * 2 - 1) * 0.004; if (Math.random() < 0.00035) { const a = (Math.random() * 0.5 + 0.2) * (Math.random() < 0.5 ? -1 : 1); for (let k = 0; k < 40 && i + k < n; k++) x[i + k] += a * Math.exp(-k / 6); } }
    const src = ac.createBufferSource(); src.buffer = buf; src.loop = true; const cg = E.g(0.5); src.connect(cg); cg.connect(inG); src.start(); extras.push(src); nodes.push(cg);
  }
  head.connect(E.mix); sendG.connect(E.verbIn);
  const chans = new Map();
  let curSpb = 0.5;
  function ch(name) {
    let c = chans.get(name); if (c) return c;
    const cfg = CHAN[name] || { vol: 0.5 };
    const g = E.g(cfg.vol); let node = g;
    for (const [type, f, q, gain] of cfg.eq || []) { const b = E.bq(type, f, q, gain); node.connect(b); node = b; nodes.push(b); }
    if (cfg.lp) { const b = E.bq('lowpass', cfg.lp, 0.7); node.connect(b); node = b; nodes.push(b); }
    const p = ac.createStereoPanner(); p.pan.value = cfg.pan || 0; node.connect(p); p.connect(inG);
    if (cfg.send) { const s = E.g(cfg.send); p.connect(s); s.connect(sendG); nodes.push(s); }
    if (cfg.delay) {
      const d = ac.createDelay(2); d.delayTime.value = Math.min(1.9, cfg.delay.beats * curSpb);
      const fb = E.g(cfg.delay.fb), lp = E.bq('lowpass', 2600, 0.7), mx = E.g(cfg.delay.mix);
      p.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(mx); mx.connect(inG); nodes.push(d, fb, lp, mx);
    }
    nodes.push(g, p); chans.set(name, g); return g;
  }

  // ── cola del secuenciador (programación con margen: solo se crean nodos poco antes de sonar)
  let q = [], qi = 0, cursor = 0, song = null, bi = 0, needCuna = style0 === 'radio', stopped = false;
  const hist = [];
  let batch = null;
  const at = (t, f, a, b, c, d, e) => { batch.push({ t, f, a, b, c, d, e }); };
  const P = {
    I, ch, at, rnd: () => r.f(),
    hum: () => (r.f() - 0.5) * 0.008,
    // patrón de guitarra rítmica en rejilla: D abajo, d abajo suave, u arriba, G golpe, R rasgueo
    gtrPattern(pat, t0, sp, V, vel) {
      const gtr = ch('gtr'), top = V.slice(-4), n = pat.length;
      for (let k = 0; k < n; k++) {
        const c = pat[k]; if (c === '.') continue;
        let nx = k + 1; while (nx < n && pat[nx] === '.') nx++;
        const ring = (nx - k) * sp + 0.03, t = t0 + k * sp + P.hum();
        const acc = k % 4 === 0 ? 0.12 : 0;
        if (c === 'D') at(t, I.strum, gtr, V, (0.62 + acc) * vel, { dir: 1, damp: ring });
        else if (c === 'd') at(t, I.strum, gtr, V, (0.42 + acc) * vel, { dir: 1, damp: ring });
        else if (c === 'u') at(t, I.strum, gtr, top, 0.34 * vel, { dir: -1, damp: ring, spread: 0.008 });
        else if (c === 'G') { at(t, I.strum, gtr, V, 0.42 * vel, { dir: 1, damp: 0.04, spread: 0.006 }); at(t, I.cajon, ch('perc'), 0.35 * vel, 's'); }
        else if (c === 'R') {
          const span = Math.min(ring - 0.03, sp * 1.6);
          for (let j = 0; j < 4; j++) at(t + j * span / 4.5, I.strum, gtr, V, (0.32 + j * 0.12) * vel, { dir: 1, spread: 0.006, damp: j < 3 ? span / 4.5 + 0.02 : ring - j * span / 4.5 });
        }
      }
    },
    leadNote(kind, t, m, d, v, voice = 1) {
      if (kind === 'gtr') at(t, I.pluck, ch(voice === 1 ? 'lead' : 'lead2'), m, v * 0.9, { kind: 'lead', damp: d + 0.06 });
      else if (kind === 'flute') at(t, I.flute, ch(voice === 1 ? 'flute' : 'flute2'), m, d, v);
      else if (kind === 'trp') at(t, I.brass, ch(voice === 1 ? 'trp' : 'trp2'), m, d, v * 0.85, 0.55);
    },
  };

  function uiSong(t, s) { if (ui) ui.song(station, s); }
  function uiCuna(t, c) { if (ui) ui.cuna(station, c); }
  function trimTo(t, v) { inG.gain.setTargetAtTime(v, t, 0.03); sendG.gain.setTargetAtTime(v, t, 0.03); }

  function startSong(t) {
    const style = style0 === 'radio' ? r.pick(['rumba', 'sevillanas', 'pasodoble', 'synthpop', 'lofi']) : style0;
    const sr = makeRng((seed * 31 + songCount * 7919 + 17) >>> 0);
    song = STY[style].compose(sr); song.seed = seed; song.n = songCount++;
    curSpb = song.spb; bi = 0;
    hist.push({ title: song.title, artist: song.artist, style, bpm: song.bpm, beats: song.beats, key: song.key, start: t, dur: song.dur });
    batch.push({ t, f: trimTo, a: STY[style].trim, ui: true });
    batch.push({ t, f: uiSong, a: song, ui: true });
  }
  function cuna(t) {
    // sintonía «Ra-dio Pa-lo-ma-res» (metales, órgano, campanitas) + colchón suave mientras se lee la cuña
    if (!cunaBag.length) { cunaBag = CUNAS.map((_, i) => i); for (let i = cunaBag.length - 1; i > 0; i--) { const j = Math.floor(r.f() * (i + 1)); [cunaBag[i], cunaBag[j]] = [cunaBag[j], cunaBag[i]]; } }
    let c = CUNAS[cunaBag.pop()];
    if (r.chance(0.3)) c = cunaHora(hourFn?.()) || c;
    batch.push({ t, f: trimTo, a: 1, ui: true });
    batch.push({ t, f: uiCuna, a: c, ui: true });
    const bt = 60 / 132, k = 0;   // en Do
    const mel = [[0, 67, 0.5], [0.5, 72, 0.5], [1, 76, 0.5], [1.5, 74, 0.5], [2, 72, 0.5], [2.5, 79, 1.6]];
    for (const [o, m, d] of mel) { at(t + o * bt, I.brass, ch('trp'), m + k, d * bt, 0.9, 1); at(t + o * bt, I.brass, ch('tbn'), m + k - 12, d * bt, 0.6, 0.8); }
    const chs = [[0, [60, 64, 67]], [1, [60, 65, 69]], [2, [59, 62, 67]], [2.5, [60, 64, 67, 72]]];
    for (const [o, n] of chs) at(t + o * bt, I.organ, ch('organ'), n, (o === 2.5 ? 1.6 : 0.95) * bt, 0.9);
    at(t + 2.5 * bt, I.kick, ch('kick'), 0.9); at(t + 2.5 * bt, I.crash, ch('cym'), 0.7, 1.4);
    for (let j = 0; j < 4; j++) at(t + (2.5 + j * 0.25) * bt, I.bell, ch('bell'), [84, 88, 91, 96][j], 0.8);
    at(t, I.kick, ch('kick'), 0.6); at(t + bt, I.snare, ch('snare'), 0.4);
    // colchón: cuatro acordes de piano eléctrico
    const t1 = t + 4.4 * bt, prog = [[60, 64, 67, 71], [57, 60, 64, 67], [62, 65, 69, 72], [55, 59, 62, 65]];
    for (let j = 0; j < 4; j++) { at(t1 + j * 1.55, I.epChord, ch('keys'), prog[j], 1.45, 0.45); at(t1 + j * 1.55, I.pluck, ch('bass'), [36, 33, 38, 31][j], 0.5, { kind: 'bass', damp: 1.4 }); }
    return 4.4 * bt + 4 * 1.55 + 0.6;
  }

  function genNext() {
    batch = [];
    if (!song) {
      if (needCuna) { cursor += cuna(cursor); needCuna = false; flush(); return; }
      startSong(cursor);
    }
    const b = song.bars[bi];
    try { STY[song.style].bar(P, song, bi, cursor); } catch (e) { console.warn('radio', e); }
    cursor += b.beats * song.spb; bi++;
    if (bi >= song.bars.length) { cursor += song.tail; song = null; needCuna = style0 === 'radio'; }
    flush();
  }
  function flush() {
    batch.sort((x, y) => x.t - y.t);
    for (const e of batch) q.push(e);
    batch = null;
  }

  return {
    get song() { return song; },
    hist,
    start(t) {
      cursor = t;
      inG.gain.value = 0; sendG.gain.value = 0;
    },
    // genera compases hasta «until» y programa los eventos que caen antes; live → descarta los muy tardíos
    pump(until, live) {
      if (stopped) return;
      while (cursor < until + 0.02) genNext();
      const late = live ? ac.currentTime - 0.04 : -1;
      while (qi < q.length && q[qi].t < until) {
        const e = q[qi++];
        if (!e.ui && e.t < late) continue;
        try { e.f(e.t, e.a, e.b, e.c, e.d, e.e); } catch (err) { console.warn('radio evento', err); }
      }
      if (qi > 512) { q = q.slice(qi); qi = 0; }
    },
    // primer instante pendiente (para recolocar la línea temporal tras una pausa o un tirón)
    get pending() { return qi < q.length ? q[qi].t : cursor; },
    shift(dt) { for (let k = qi; k < q.length; k++) q[k].t += dt; cursor += dt; },
    stop(t, now) {
      stopped = true;
      for (const g of [inG, sendG]) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + 0.12); }
      const kill = () => { for (const x of extras) { try { x.stop(); } catch { /* */ } } for (const n of nodes) { try { n.disconnect(); } catch { /* */ } } };
      if (now) setTimeout(kill, 1800); else return kill;
    },
  };
}

// ════════════════════════════════════════════════════════════ emisoras
const STATIONS = [
  { id: 'rumba', freq: '88.4', name: 'Rumbita FM', lema: 'Rumba y flamenquito', style: 'rumba' },
  { id: 'sevillanas', freq: '91.2', name: 'Radio Faralaes', lema: 'Sevillanas de feria', style: 'sevillanas' },
  { id: 'charanga', freq: '94.6', name: 'Charanga Popular', lema: 'Pasodobles y metales', style: 'pasodoble' },
  { id: 'neon', freq: '98.1', name: 'Neón 80', lema: 'Sintetizadores con hombreras', style: 'synthpop' },
  { id: 'madruga', freq: '102.7', name: 'Madrugá FM', lema: 'Lo-fi para conducir de noche', style: 'lofi' },
  { id: 'palomares', freq: '106.3', name: 'Radio Palomares', lema: 'La emisora municipal', style: 'radio' },
];

// Para pruebas: construye el grafo sobre un contexto dado y programa «segundos» de la emisora i.
export function programar(ac, dest, i, segundos, semilla = 1, hourFn) {
  const E = makeEngine(ac, dest);
  while (E.ksWarm.length) { const [k, m] = E.ksWarm.pop(); E.ks(k, m); }
  const P = makeProgram(E, STATIONS[i], semilla >>> 0, null, hourFn);
  P.start(0.05);
  P.pump(segundos, false);
  return { E, P, canciones: P.hist };
}
export async function renderOffline(i, segundos = 20, semilla = 1, sr = 44100) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const oac = new OAC(2, Math.ceil(sr * segundos), sr);
  const t0 = performance.now();
  const { canciones } = programar(oac, oac.destination, i, segundos, semilla, () => 12.5);
  const t1 = performance.now();
  const buffer = await oac.startRendering();
  return { buffer, canciones, msProgramar: t1 - t0, msRender: performance.now() - t1 };
}

// ════════════════════════════════════════════════════════════ sistema de juego
const LS = 'palomaresim.radio';

export function init(ctx) {
  const { player } = ctx;
  const Q = ctx.query || new URLSearchParams(location.search);
  let locutor = Q.get('locutor') === '1';
  let station = 0;
  try { const v = localStorage.getItem(LS); if (v !== null && Number.isFinite(+v)) station = clamp(+v, -1, STATIONS.length - 1); } catch { /* */ }

  let ac = null, E = null, prog = null, paused = false, pausedAt = 0, quietT = 0;
  // volumen general (menú de opciones del HUD) y pausa del juego: la radio los respeta como el ambiente
  let userVol = 1, gamePaused = false;
  try { const v = parseFloat(localStorage.getItem('palomaresim.volumen')); if (Number.isFinite(v)) userVol = clamp(v, 0, 1); } catch { /* */ }
  addEventListener('palomaresim:volumen', e => { userVol = clamp(+e.detail?.volume || 0, 0, 1); lastSet = -1; });
  addEventListener('palomaresim:pausa', e => {
    gamePaused = !!e.detail?.paused;
    // con el bucle del juego parado no llega update(): se baja aquí mismo
    if (E && ac && gamePaused) E.out.gain.setTargetAtTime(0, ac.currentTime, 0.08);
    lastSet = -1;   // el siguiente update() vuelve a fijar el nivel
  });
  let level = 0, lastSet = -1, lastMuff = null;
  const stats = { frames: 0, ms: 0, max: 0, picos: 0, get avg() { return this.frames ? this.ms / this.frames : 0; } };

  // ── DOM: rótulo de dial y tarjeta de cuña
  const root = document.createElement('div'); root.className = 'rd-root';
  root.innerHTML = `
    <div class="rd-cuna is-off"><b class="rd-cuna-tag"></b><span class="rd-cuna-txt"></span></div>
    <div class="rd-dial is-off">
      <div class="rd-top"><span class="rd-freq"></span><span class="rd-fm">FM</span><span class="rd-name"></span></div>
      <div class="rd-scale"><i class="rd-needle"></i></div>
      <div class="rd-song"><span class="rd-title"></span><span class="rd-artist"></span></div>
      <div class="rd-hint">Q / E emisora · 0 apagar</div>
    </div>`;
  document.body.appendChild(root);
  const $ = s => root.querySelector(s);
  const dial = $('.rd-dial'), cunaEl = $('.rd-cuna'), scale = $('.rd-scale');
  for (const st of STATIONS) { const m = document.createElement('b'); m.className = 'rd-mark'; m.style.left = freqPos(st.freq) + '%'; scale.appendChild(m); }
  let dialT = 0, cunaT = 0, layoutT = 0;
  function freqPos(f) { return clamp((parseFloat(f) - 87.5) / (108 - 87.5) * 100, 2, 98); }

  function showDial(st, song, secs = 5) {
    if (st) {
      $('.rd-freq').textContent = st.freq; $('.rd-name').textContent = st.name;
      $('.rd-needle').style.left = freqPos(st.freq) + '%';
      dial.classList.remove('is-offair');
    } else {
      $('.rd-freq').textContent = '— —'; $('.rd-name').textContent = 'Radio apagada';
      dial.classList.add('is-offair');
    }
    $('.rd-title').textContent = song ? song.title : st ? st.lema : 'Pulsa Q o E para encenderla';
    $('.rd-artist').textContent = song ? song.artist : '';
    dial.classList.remove('is-off'); dialT = secs; layout(true);
  }
  const ui = {
    song(st, song) { if (level > 0.6) showDial(st, song, 6); },
    cuna(st, c) {
      if (level <= 0.6) return;
      showDial(st, { title: 'Cuñas y avisos', artist: '' }, 9.5);
      $('.rd-cuna-tag').textContent = c[0]; $('.rd-cuna-txt').textContent = c[1];
      cunaEl.classList.remove('is-off'); cunaT = 9.5; layout(true);
      if (locutor && window.speechSynthesis && !ctx.ambience?.audio?.muted) {
        try {
          const u = new SpeechSynthesisUtterance(c[1]); u.lang = 'es-ES'; u.rate = 1.04; u.volume = 0.85;
          const v = speechSynthesis.getVoices().find(v => /^es(-|_)ES/i.test(v.lang)) || speechSynthesis.getVoices().find(v => /^es/i.test(v.lang));
          if (v) u.voice = v;
          speechSynthesis.cancel(); setTimeout(() => speechSynthesis.speak(u), 1600);
        } catch { /* opcional */ }
      }
    },
  };

  // coloca el rótulo abajo en el centro, entre el minimapa y el panel derecho, y por encima del diálogo
  function layout(force) {
    const now = performance.now();
    if (!force && now < layoutT) return; layoutT = now + 300;
    const W = innerWidth, H = innerHeight;
    const vis = el => el && getComputedStyle(el).opacity > 0.05 && getComputedStyle(el).visibility !== 'hidden';
    let L = 12, Rr = W - 12, bottom = 16;
    const mm = document.querySelector('.hud-minimap'); if (vis(mm)) L = mm.getBoundingClientRect().right + 12;
    const hr = document.querySelector('.hud-right');
    if (hr) { let x = W; for (const c of hr.children) if (vis(c)) { const rc = c.getBoundingClientRect(); if (rc.width && rc.bottom > H - 260) x = Math.min(x, rc.left); } Rr = x - 12; }
    for (const s of ['.ms-dialog', '.ms-prompt']) { const el = document.querySelector(s); if (el && !el.classList.contains('is-off') && vis(el)) bottom = Math.max(bottom, H - el.getBoundingClientRect().top + 10); }
    const w = Math.max(200, Math.min(360, Rr - L));
    const cx = clamp((L + Rr) / 2, L + w / 2, Rr - w / 2);
    dial.style.width = w + 'px'; dial.style.left = cx + 'px'; dial.style.bottom = bottom + 'px';
    const dh = dial.classList.contains('is-off') ? 0 : dial.offsetHeight + 8;
    cunaEl.style.width = Math.max(220, Math.min(420, Rr - L)) + 'px'; cunaEl.style.left = cx + 'px'; cunaEl.style.bottom = (bottom + dh) + 'px';
    root.style.opacity = document.querySelector('.hud.is-map-open') ? '0' : '1';
  }

  // ── audio: contexto propio creado en el primer gesto
  const ensure = () => {
    try {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        ac = new AC({ latencyHint: 'playback' }); E = makeEngine(ac, ac.destination);
        E.out.gain.value = 0;
      } else if (ac.state === 'suspended') ac.resume();
    } catch (e) { console.warn('radio', e); }
  };
  addEventListener('pointerdown', ensure, true);
  addEventListener('keydown', ensure, true);
  addEventListener('touchstart', ensure, true);

  function dropProgram() {
    if (prog && ac) prog.stop(ac.currentTime, true);
    prog = null; paused = false;
  }
  function sintonizar(i) {
    i = ((Math.round(i) % STATIONS.length) + STATIONS.length) % STATIONS.length;
    const changed = i !== station || !prog;
    station = i;
    try { localStorage.setItem(LS, String(i)); } catch { /* */ }
    if (changed) {
      dropProgram(); hideCuna();
      if (E && level > 0.01) E.I.static(ac.currentTime + 0.01, E.mix, 0.32);
    }
    showDial(STATIONS[i], prog?.song || null, 4);
    return STATIONS[i];
  }
  function apagar() {
    station = -1; dropProgram(); hideCuna();
    try { localStorage.setItem(LS, '-1'); } catch { /* */ }
    showDial(null, null, 3);
  }
  function hideCuna() { cunaT = 0; cunaEl.classList.add('is-off'); try { if (locutor) window.speechSynthesis?.cancel(); } catch { /* */ } }
  const step = d => { if (station < 0) sintonizar(d > 0 ? 0 : STATIONS.length - 1); else sintonizar(station + d); };

  addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (player.state.mode !== 'coche') return;
    if (document.querySelector('.ms-journal:not(.is-off)')) return;   // diario abierto: sus teclas
    if (e.code === 'KeyE' || e.code === 'Period') step(1);
    else if (e.code === 'KeyQ' || e.code === 'Comma') step(-1);
    else if (e.code === 'Digit0' || e.code === 'Numpad0') { if (station >= 0) apagar(); else sintonizar(0); }
  });

  let wasInCar = player.state.mode === 'coche';
  function update(dt) {
    const T0 = performance.now();
    const st = player.state, inCar = st.mode === 'coche';
    if (inCar && !wasInCar && station >= 0) { dialT = 0; setTimeout(() => { if (player.state.mode === 'coche') showDial(STATIONS[station], prog?.song || null, 4); }, 900); }
    wasInCar = inCar;

    // nivel objetivo: dentro del coche 1; fuera, apagada y filtrada hasta 6 m
    const muted = !!ctx.ambience?.audio?.muted;
    let lvl = 0, muff = false;
    if (station >= 0 && !muted) {
      if (inCar) lvl = 1;
      else if (st.car) { const d = Math.hypot(st.x - st.car.x, st.z - st.car.z); if (d < 6) { lvl = 0.5 * Math.pow(1 - d / 6, 1.3); muff = true; } }
    }
    level = lvl;

    if (E && ac.state === 'running') {
      const now = ac.currentTime;
      if (Math.abs(lvl - lastSet) > 0.01 || muff !== lastMuff) {
        E.out.gain.setTargetAtTime(gamePaused ? 0 : lvl * VOL * userVol, now, lvl > lastSet ? 0.45 : 0.22);
        E.muffle.frequency.setTargetAtTime(muff ? 650 : 20000, now, 0.12);
        lastSet = lvl; lastMuff = muff;
      }
      if (lvl > 0) {
        quietT = 0;
        if (!prog) { prog = makeProgram(E, STATIONS[station], (Math.random() * 2 ** 31) >>> 0, ui, () => ctx.ambience?.hour); prog.start(now + 0.3); paused = false; }
        else if (paused) { prog.shift(now + 0.1 - pausedAt); paused = false; }
      } else if (prog && !paused && (quietT += dt) > 1.5) { paused = true; pausedAt = prog.pending; }
      if (prog && !paused) {
        if (prog.pending < now - 0.05) prog.shift(now + 0.06 - prog.pending);   // tras un tirón (pestaña oculta…)
        prog.pump(now + 0.3, true);
      }
      // precálculo de búferes de cuerda repartido entre fotogramas (≈ 0,6 ms por fotograma como mucho)
      if (E.ksWarm.length) { const lim = performance.now() + 0.6; do { const [k, m] = E.ksWarm.pop(); E.ks(k, m); } while (E.ksWarm.length && performance.now() < lim); }
    }

    // UI
    if (dialT > 0 && (dialT -= dt) <= 0) dial.classList.add('is-off');
    if (cunaT > 0 && (cunaT -= dt) <= 0) cunaEl.classList.add('is-off');
    if (!inCar && dialT > 0 && station >= 0 && lvl <= 0) { dialT = 0; dial.classList.add('is-off'); cunaT = 0; cunaEl.classList.add('is-off'); }
    if (dialT > 0 || cunaT > 0) layout(false);

    const ms = performance.now() - T0; stats.frames++; stats.ms += ms; stats.max = Math.max(stats.max, ms); if (ms > 2) stats.picos++;
  }

  return {
    update,
    estaciones: STATIONS,
    sintonizar,
    apagar,
    get actual() { return station >= 0 ? { indice: station, ...STATIONS[station] } : null; },
    get cancion() { const s = prog?.song; return s ? { titulo: s.title, artista: s.artist, estilo: s.style, bpm: s.bpm, compas: s.beats } : null; },
    get nivel() { return level; },
    get locutor() { return locutor; }, set locutor(v) { locutor = !!v; },
    get contexto() { return ac; },
    stats,
    renderOffline,
    programar,
  };
}
