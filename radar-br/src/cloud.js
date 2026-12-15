// Cliente Supabase: login por link, leitura e sincronização das vagas. Só usa a chave publicável.
import { createClient } from '@supabase/supabase-js';
import { toDb, fromDb, sectionKeys, canonicalUrl } from './mapping.js';

const label = j => `${j.company} — ${j.role}`;
const friendly = e => {
  if (e?.code === '23505') return 'vaga duplicada (mesmo link ou mesmo cargo/empresa/local)';
  if (e?.code === '42501' || e?.status === 401 || e?.status === 403) return 'sem permissão; entre novamente';
  return e?.message || 'erro desconhecido';
};

export function createCloud(cfg) {
  const sb = createClient(cfg.url, cfg.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  let uid = null, queue = Promise.resolve();
  const snap = new Map(); // url canônica -> chaves por seção já gravadas
  const ids = new Map();  // url canônica -> id da vaga no banco

  const keyOf = u => canonicalUrl(u) || u;
  const enqueue = fn => (queue = queue.then(fn, fn));

  async function load() {
    const tables = ['jobs', 'applications', 'matches', 'job_validations'];
    const res = await Promise.all(tables.map(t => sb.from(t).select('*').limit(1000)));
    res.forEach((r, i) => { if (r.error) throw new Error(`Falha ao carregar ${tables[i]}: ${friendly(r.error)}`); });
    const group = rows => {
      const m = new Map();
      for (const r of rows) { if (!m.has(r.job_id)) m.set(r.job_id, []); m.get(r.job_id).push(r); }
      return m;
    };
    const [A, M, V] = [group(res[1].data), group(res[2].data), group(res[3].data)];
    snap.clear(); ids.clear();
    return res[0].data.map(row => {
      const local = fromDb(row, A.get(row.id) || [], M.get(row.id) || [], V.get(row.id) || []);
      const k = keyOf(row.canonical_url);
      ids.set(k, row.id);
      const m = toDb(local);
      if (!m.error) snap.set(k, sectionKeys(m));
      return local;
    });
  }

  // Grava só o que mudou. Retorna { pushed, failed: [{label, message}] }.
  function sync(localJobs, origin = 'manual') {
    return enqueue(async () => {
      if (!uid) throw new Error('Não autenticado.');
      const out = { pushed: 0, failed: [] };
      const present = new Set(localJobs.map(j => keyOf(j.url)));
      for (const j of localJobs) {
        const m = toDb(j, { origin });
        if (m.error) { out.failed.push({ label: label(j), message: m.error }); continue; }
        const url = m.job.canonical_url, k = sectionKeys(m), s = snap.get(url);
        if (s && s.job === k.job && s.app === k.app && s.match === k.match && s.val === k.val) continue;
        try {
          let id = ids.get(url);
          if (!id) {
            const { data, error } = await sb.from('jobs').insert({ ...m.job, user_id: uid }).select('id').single();
            if (error) throw error;
            id = data.id; ids.set(url, id);
          } else if (!s || s.job !== k.job) {
            const { error } = await sb.from('jobs').update(m.job).eq('id', id);
            if (error) throw error;
          }
          if (!s || s.app !== k.app) {
            const { error } = await sb.from('applications').upsert({ ...m.application, user_id: uid, job_id: id }, { onConflict: 'job_id' });
            if (error) throw error;
          }
          if (m.match && (!s || s.match !== k.match)) {
            const { error } = await sb.from('matches').upsert({ ...m.match, user_id: uid, job_id: id }, { onConflict: 'job_id,methodology_version' });
            if (error) throw error;
          }
          if (m.validation && (!s || s.val !== k.val)) {
            const v = { ...m.validation, user_id: uid, job_id: id };
            if (!v.checked_at) delete v.checked_at; // usa o horário do servidor
            const { error } = await sb.from('job_validations').insert(v);
            if (error) throw error;
          }
          snap.set(url, k); out.pushed++;
        } catch (e) { out.failed.push({ label: label(j), message: friendly(e) }); }
      }
      for (const [url, id] of [...ids]) {
        if (present.has(url)) continue;
        const { error } = await sb.from('jobs').delete().eq('id', id);
        if (error) out.failed.push({ label: url, message: 'exclusão falhou: ' + friendly(error) });
        else { ids.delete(url); snap.delete(url); }
      }
      return out;
    });
  }

  return {
    sb, uid: () => uid,
    jobId: url => ids.get(keyOf(url)),
    async token() { return (await sb.auth.getSession()).data.session?.access_token || null; },
    setUser(id) { uid = id; if (!id) { snap.clear(); ids.clear(); } },
    onAuth(cb) { return sb.auth.onAuthStateChange((event, session) => setTimeout(() => cb(event, session), 0)); },
    async signIn(email) {
      const { error } = await sb.auth.signInWithOtp({
        email, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: true },
      });
      if (error) throw error;
    },
    signOut: () => sb.auth.signOut(),
    load, sync,
    audit: (action, detail) => sb.from('audit_events').insert({ user_id: uid, entity: 'import', action, detail }),
  };
}
