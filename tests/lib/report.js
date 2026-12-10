// Registro de comprobaciones, comparación con la línea base y tabla de resultados.
// Tipos de umbral de cada comprobación:
//   max / min / eq        → absoluto
//   rel (+ slack)         → valor ≤ base·(1+rel) + slack       (no puede crecer más de rel sobre la línea base)
//   relMin (+ slack)      → valor ≥ base·(1−relMin) − slack     (no puede bajar)
//   band                  → |valor − base| ≤ base·band          (ni crecer ni encoger: recuentos de datos)
// baseline.json: { meta, values: {id: número}, tol: {id: {rel?, relMin?, band?, slack?}} } — tol sobrescribe al código.
export const PASS = 'PASA', FAIL = 'FALLA', NA = 'NO DISPONIBLE', NOBASE = 'SIN BASE', CRASH = 'CAÍDA';

export class Report {
  constructor(baseline) { this.base = baseline || { values: {}, tol: {} }; this.items = []; this.t0 = Date.now(); }
  _push(it) { this.items.push(it); const s = it.status === PASS ? '  ok ' : it.status === FAIL ? ' FALLA' : '  ' + it.status; console.log(`${s.padEnd(6)} ${it.id} = ${fmt(it.value)}${it.unit ? ' ' + it.unit : ''}  [${it.limit}]${it.detail && it.status !== PASS ? '  · ' + it.detail : ''}`); return it; }
  na(id, group, label, why) { return this._push({ id, group, label, status: NA, value: null, limit: 'API ausente: ' + why, detail: why }); }
  crash(id, group, label, why) { return this._push({ id, group, label, status: CRASH, value: null, limit: 'pestaña caída dos veces (memoria del equipo, no fallo del juego)', detail: why }); }
  fail(id, group, label, why, value = null) { return this._push({ id, group, label, status: FAIL, value, limit: '-', detail: why }); }
  check(id, o) {
    const t = { ...o, ...(this.base.tol?.[id] || {}) };
    const v = o.value, b = this.base.values?.[id];
    const it = { id, group: o.group, label: o.label, value: v, unit: o.unit || '', detail: o.detail || '', noisy: !!o.noisy, base: b ?? null };
    if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) { it.status = FAIL; it.limit = 'sin valor'; return this._push(it); }
    const lim = [], ok = [];
    if (t.eq !== undefined) { lim.push('= ' + t.eq); ok.push(v === t.eq); }
    if (t.max !== undefined) { lim.push('≤ ' + fmt(t.max)); ok.push(v <= t.max); }
    if (t.min !== undefined) { lim.push('≥ ' + fmt(t.min)); ok.push(v >= t.min); }
    const rels = t.rel !== undefined || t.relMin !== undefined || t.band !== undefined;
    if (rels) {
      if (b === undefined || b === null) { lim.push('sin línea base'); it.noBase = true; }
      else {
        const sl = t.slack || 0;
        if (t.rel !== undefined) { const L = b * (1 + t.rel) + sl; lim.push(`≤ ${fmt(L)} (base ${fmt(b)} +${Math.round(t.rel * 100)}%${sl ? ' +' + sl : ''})`); ok.push(v <= L); }
        if (t.relMin !== undefined) { const L = b * (1 - t.relMin) - sl; lim.push(`≥ ${fmt(L)} (base ${fmt(b)} −${Math.round(t.relMin * 100)}%${sl ? ' −' + sl : ''})`); ok.push(v >= L); }
        if (t.band !== undefined) { const d = Math.abs(b) * t.band + sl; lim.push(`${fmt(b)} ±${Math.round(t.band * 100)}%`); ok.push(Math.abs(v - b) <= d); }
      }
    }
    it.limit = lim.join(', ') + (t.noisy ? ' (ruidosa)' : '');
    it.status = !ok.every(Boolean) ? FAIL : it.noBase ? NOBASE : PASS;
    return this._push(it);
  }
  summary() {
    const n = s => this.items.filter(i => i.status === s).length;
    return { pasa: n(PASS), falla: n(FAIL), noDisponible: n(NA), sinBase: n(NOBASE), caidas: n(CRASH), total: this.items.length, segundos: Math.round((Date.now() - this.t0) / 1000) };
  }
  table() {
    const rows = this.items.map(i => [i.status, i.group, i.id, fmt(i.value) + (i.unit ? ' ' + i.unit : ''), i.limit + (i.detail && i.status !== PASS ? ' · ' + i.detail : '')]);
    const w = [0, 1, 2, 3].map(k => Math.min(k === 2 ? 34 : 40, Math.max(...rows.map(r => String(r[k]).length), 4)));
    const line = r => r.map((c, k) => k < 4 ? String(c).padEnd(w[k]) : String(c)).join('  ');
    return [line(['ESTADO', 'GRUPO', 'PRUEBA', 'VALOR', 'UMBRAL / DETALLE']), ...rows.map(line)].join('\n');
  }
}

export function fmt(v) {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  if (typeof v !== 'number') return String(v);
  if (Number.isInteger(v)) return String(v);
  return Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}
