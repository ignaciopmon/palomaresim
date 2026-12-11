// Construcción perezosa alrededor de la cámara con presupuesto de trabajo por fotograma.
//
// Cada subsistema pide trabajos con request(clave, prioridad, generador): el generador construye su celda
// en pasos (yield entre piezas) y al terminar entrega el resultado (p. ej. añade sus mallas a la escena).
// pump(ms) avanza los trabajos más prioritarios (menor número = antes; suele ser la distancia) hasta
// agotar el presupuesto, así ningún fotograma se lleva más de unos pocos milisegundos de construcción.
// cancel(clave) descarta un trabajo pendiente (la celda se alejó antes de terminar).
export function makeStream() {
  const jobs = new Map();
  let order = null;                     // trabajos ordenados por prioridad (se rehace si cambia algo)
  const stats = { done: 0, ms: 0, maxStep: 0, pending: 0 };
  function request(key, pri, gen) {
    const j = jobs.get(key);
    if (j) { if (j.pri !== pri) { j.pri = pri; order = null; } return; }
    jobs.set(key, { key, pri, gen, it: null }); order = null;
  }
  function cancel(key) { if (jobs.delete(key)) order = null; }
  function has(key) { return jobs.has(key); }
  function pump(budget = 4, maxPri = Infinity) {
    if (!jobs.size) return 0;
    const t0 = performance.now();
    if (!order) order = [...jobs.values()].sort((a, b) => a.pri - b.pri);
    let k = 0, steps = 0;
    while (order && k < order.length) {
      const j = order[k];
      if (!jobs.has(j.key)) { k++; continue; }
      if (j.pri >= maxPri) break;
      const ts = performance.now();
      if (steps++ && ts - t0 > budget * 0.6) break;   // no se empieza otro paso con el presupuesto casi gastado
      if (!j.it) j.it = j.gen();
      let r;
      sliceT = ts;
      try { r = j.it.next(); } catch (e) { console.warn('stream', j.key, e); r = { done: true }; }
      const dt = performance.now() - ts; if (dt > stats.maxStep) { stats.maxStep = dt; stats.maxKey = j.key; }
      if (dt > 16) { (stats.slow ||= []).push([j.key, Math.round(dt)]); if (stats.slow.length > 40) stats.slow.shift(); }
      if (r.done) { jobs.delete(j.key); k++; stats.done++; }
      if (performance.now() - t0 >= budget) break;
    }
    if (k && order) order = order.slice(k).filter(j => jobs.has(j.key));
    const ms = performance.now() - t0; stats.ms += ms; stats.pending = jobs.size;
    return ms;
  }
  // termina todo lo pendiente (o hasta maxMs): para el primer fotograma y para las pruebas
  function flush(maxMs = Infinity, maxPri = Infinity) {
    const t0 = performance.now();
    while (jobs.size && performance.now() - t0 < maxMs) { if (!order) order = [...jobs.values()].sort((a, b) => a.pri - b.pri); if (!order.length || order[0].pri >= maxPri) break; pump(50, maxPri); }
    return jobs.size;
  }
  return { request, cancel, has, pump, flush, stats, get pending() { return jobs.size; } };
}

// Geometría estática que nadie vuelve a leer en la CPU: tras subirla a la GPU se sueltan sus arrays
// (en Chromium los ArrayBuffer cuentan en el heap de JS). Calcula antes las esferas envolventes.
function dropArray() { this.array = null; }
// en los generadores: if (slice()) yield;  → cede cuando el trozo actual pasa de ~2,5 ms
let sliceT = 0;
export const slice = (ms = 2.5) => { const t = performance.now(); if (t - sliceT > ms) { sliceT = t; return true; } return false; };
export const sliceStart = () => { sliceT = performance.now(); };
export function freeAfterUpload(obj) {
  const one = g => {
    if (!g || g.userData?.keepArrays || g.userData?.shared) return;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingBox) g.computeBoundingBox();
    for (const a of Object.values(g.attributes)) if (a.isBufferAttribute && !a.isInterleavedBufferAttribute && a.usage !== 35048) a.onUpload(dropArray);
    if (g.index && g.index.usage !== 35048) g.index.onUpload(dropArray);
  };
  if (obj.isBufferGeometry) one(obj); else obj.traverse?.(o => { if (o.isMesh || o.isLine || o.isPoints) { if (o.isInstancedMesh) { o.computeBoundingSphere(); } one(o.geometry); } });
}
// libera la GPU de todo lo que cuelga de un objeto (geometrías; los materiales son compartidos)
export function disposeTree(obj) {
  obj.traverse(o => { if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose?.(); });
  obj.removeFromParent();
}
