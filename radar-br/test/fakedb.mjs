import { randomUUID } from 'node:crypto';
// Supabase em memória: só enxerga linhas do próprio usuário (como a RLS), com unicidade e FK mínimas.
export const U1 = randomUUID(), U2 = randomUUID();
export function makeDb() {
  const w = { radar_runs: [], radar_run_sources: [], jobs: [], job_sources: [], job_validations: [], matches: [], applications: [], search_preferences: [], audit_events: [] };
  const uniq = { jobs: [['user_id', 'canonical_url'], ['user_id', 'dedupe_key']], radar_runs: [['user_id', 'window_key']] };
  class Q {
    constructor(user, t) { this.user = user; this.t = t; this.f = []; this.op = 'select'; }
    select(_c, o) { if (this.op === 'insert' || this.op === 'upsert') this.ret = true; else this.opts = o || {}; return this; }
    insert(p) { this.op = 'insert'; this.p = p; return this; }
    upsert(p, o) { this.op = 'upsert'; this.p = p; this.conflict = o?.onConflict; return this; }
    update(p) { this.op = 'update'; this.p = p; return this; }
    eq(k, v) { this.f.push(r => r[k] === v); return this; } gte(k, v) { this.f.push(r => r[k] >= v); return this; }
    range(a, b) { this.rg = [a, b]; return this; }
    single() { this.mode = 'single'; return this; } maybeSingle() { this.mode = 'maybe'; return this; }
    then(a, b) { return Promise.resolve(this.exec()).then(a, b); }
    exec() {
      const rows = w[this.t];
      if (this.op === 'insert' || this.op === 'upsert') {
        const list = Array.isArray(this.p) ? this.p : [this.p], out = [];
        for (const p of list) {
          if (p.user_id !== this.user.id) return { data: null, error: { code: '42501' } };
          if (this.op === 'upsert') { const ks = this.conflict.split(','); const i = rows.findIndex(r => ks.every(k => r[k] === p[k])); if (i >= 0) { rows[i] = { ...rows[i], ...p }; continue; } }
          for (const ks of uniq[this.t] || []) if (rows.some(r => ks.every(k => r[k] === p[k]))) return { data: null, error: { code: '23505' } };
          if (this.t === 'job_sources' && !w.jobs.some(j => j.id === p.job_id && j.user_id === p.user_id)) return { data: null, error: { code: '23503' } };
          const row = { id: randomUUID(), created_at: new Date().toISOString(), ...p }; rows.push(row); out.push(row);
        }
        const data = this.ret ? (this.mode === 'single' ? out[0] : out) : null; return { data, error: null };
      }
      let mine = rows.filter(r => r.user_id === this.user.id && this.f.every(fn => fn(r)));
      if (this.op === 'update') { mine.forEach(r => Object.assign(r, this.p)); return { data: null, error: null }; }
      if (this.opts?.head) return { count: mine.length, error: null };
      if (this.rg) mine = mine.slice(this.rg[0], this.rg[1] + 1);
      if (this.mode === 'single' || this.mode === 'maybe') return { data: mine[0] ?? null, error: this.mode === 'single' && !mine[0] ? { code: 'PGRST116' } : null };
      return { data: mine, error: null };
    }
  }
  const client = (user) => ({ auth: { getUser: async () => ({ data: { user } }) }, from: t => new Q(user, t) });
  return { w, client };
}

