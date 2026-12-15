// Painel "Pesquisar vagas" (só com login): regras/fontes, botão Pesquisar agora, relatório da execução, ranking validado
// separado de pendentes/descartadas, validação e leitura da descrição oficial. Nenhuma candidatura é enviada.
import { normalizeRules, DEFAULT_RULES } from './radar/rules.js';

function h(tag, props, ...kids) {
  const n = document.createElement(tag);
  if (typeof props === 'string') n.textContent = props; else Object.assign(n, props || {});
  for (const k of kids) if (k != null) n.append(k);
  return n;
}
const field = (label, input, hint) => { const l = h('label', label); l.append(input); if (hint) l.append(h('small', hint)); return l; };
const lines = v => String(v || '').split(/\n|,|;/).map(s => s.trim()).filter(Boolean);
const safeLink = (url, text) => { try { const u = new URL(url); if (u.protocol === 'https:') return h('a', { href: u.href, target: '_blank', rel: 'noopener noreferrer', textContent: text }); } catch { /* sem link */ } return null; };

const VAL = { aberta_confirmada: 'Aberta confirmada', encerrada: 'Encerrada', acesso_bloqueado: 'Acesso bloqueado (não prova encerramento)', nao_confirmada: 'Não confirmada', duplicada: 'Duplicada', descartada: 'Descartada' };
const SRC = { ok: 'ok', vazio: 'sem vagas na fonte', bloqueada: 'BLOQUEADA (não indica ausência de vagas)', falha: 'FALHA (não indica ausência de vagas)' };
const RUN = { sucesso: 'Sucesso', sucesso_vazio: 'Sucesso, sem vagas novas', parcial: 'Parcial: alguma fonte falhou ou foi bloqueada', falha: 'Falha de execução', em_andamento: 'Em andamento' };
const MODE = { remoto: 'Remoto', hibrido: 'Híbrido', presencial: 'Presencial', desconhecido: 'Modalidade não confirmada' };

let root = null, tabBtn = null;

export function unmount() {
  const wasOpen = root && !root.hidden;
  root?.remove(); tabBtn?.remove(); root = tabBtn = null;
  if (wasOpen && typeof window.tab === 'function' && document.getElementById('dashboard')) window.tab('dashboard');
}

export function mount({ cloud, CO }) {
  unmount();
  const sb = cloud.sb;
  root = h('section', { id: 'radarcloud', hidden: true });
  document.getElementById('radar').after(root);
  tabBtn = h('button', 'Pesquisar vagas'); tabBtn.dataset.tab = 'radarcloud'; tabBtn.onclick = () => window.tab('radarcloud');
  document.querySelector('nav.filters').append(tabBtn);

  const msg = h('p', { role: 'status', ariaLive: 'polite' });
  const say = (t, bad) => { msg.textContent = t; msg.style.color = bad ? '#ff9b9b' : ''; };
  async function api(path, body) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 58000);
    try {
      const r = await fetch(path, { method: 'POST', signal: ctl.signal, headers: { authorization: 'Bearer ' + (await cloud.token()), 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || 'Falha na requisição (' + r.status + ').');
      return j;
    } catch (e) { throw new Error(e.name === 'AbortError' ? 'A pesquisa demorou demais. Veja o histórico: ela pode ter terminado.' : e.message); }
    finally { clearTimeout(t); }
  }

  // ---------- regras e fontes ----------
  const f = {
    city: h('input', { id: 'rcity', maxLength: 60 }), uf: h('input', { id: 'ruf', maxLength: 2, size: 3 }),
    remote: h('input', { id: 'rremote', type: 'checkbox', checked: true }), onsite: h('input', { id: 'ronsite', type: 'number', min: 0, max: 8 }),
    include: h('textarea', { id: 'rinclude', rows: 3 }), exclude: h('textarea', { id: 'rexclude', rows: 2 }), keywords: h('textarea', { id: 'rkeywords', rows: 3 }),
    min: h('input', { id: 'rmin', type: 'number', min: 0, max: 100 }), salary: h('input', { id: 'rsalary', type: 'number', min: 0 }),
    en: h('input', { id: 'ren', type: 'checkbox', checked: true }), ppl: h('input', { id: 'rppl', type: 'checkbox', checked: true }),
    exceptions: h('textarea', { id: 'rexc', rows: 2, placeholder: 'Empresa — motivo' }),
  };
  let sources = [];
  const srcBox = h('div', { id: 'rsources' });
  const saveBtn = h('button', { type: 'button', id: 'rsave', textContent: 'Salvar regras' });
  const rulesErr = h('div', { role: 'alert' });

  function renderSources() {
    srcBox.replaceChildren();
    sources.forEach((s, i) => {
      const kind = h('select', { ariaLabel: 'Tipo da fonte' }, h('option', { value: 'gupy', textContent: 'Gupy (busca por palavras-chave)' }), h('option', { value: 'carreira', textContent: 'Página de carreira (Greenhouse, Lever, Ashby, InHire)' }));
      kind.value = s.kind; kind.onchange = () => { s.kind = kind.value; renderSources(); };
      const name = h('input', { value: s.name, placeholder: 'Nome', maxLength: 80, ariaLabel: 'Nome da fonte' }); name.oninput = () => { s.name = name.value; };
      const val = s.kind === 'gupy'
        ? h('input', { value: s.keywords, placeholder: 'Palavras: CRM, HubSpot, RevOps', ariaLabel: 'Palavras-chave da Gupy' })
        : h('input', { value: s.url, placeholder: 'https://job-boards.greenhouse.io/empresa', type: 'url', ariaLabel: 'Link da página de carreira' });
      val.oninput = () => { if (s.kind === 'gupy') s.keywords = val.value; else s.url = val.value; };
      const del = h('button', { type: 'button', textContent: 'Remover' }); del.onclick = () => { sources.splice(i, 1); renderSources(); };
      const on = h('input', { type: 'checkbox', checked: s.enabled !== false }); on.onchange = () => { s.enabled = on.checked; };
      const en = h('label', { className: 'chk' }, on, h('span', 'Ativa'));
      srcBox.append(h('div', { className: 'rsrc' }, kind, name, val, en, del));
    });
    if (!sources.length) srcBox.append(h('p', 'Nenhuma fonte configurada. Adicione ao menos uma para pesquisar.'));
  }
  const addSrc = h('button', { type: 'button', id: 'raddsrc', textContent: 'Adicionar fonte' });
  addSrc.onclick = () => { sources.push({ kind: 'gupy', name: '', keywords: '', url: '', enabled: true }); renderSources(); };

  function fill(rules) {
    f.city.value = rules.geo.home_city; f.uf.value = rules.geo.home_state; f.remote.checked = rules.geo.remote_national; f.onsite.value = rules.geo.max_onsite_per_month;
    f.include.value = rules.titles.include.join('\n'); f.exclude.value = rules.titles.exclude.join('\n'); f.keywords.value = rules.keywords.join('\n');
    f.min.value = rules.min_score; f.salary.value = rules.salary_min ?? ''; f.en.checked = rules.gates.english_advanced; f.ppl.checked = rules.gates.people_management;
    f.exceptions.value = rules.exceptions.map(e => e.company + (e.note ? ' — ' + e.note : '')).join('\n');
    sources = rules.sources.map(s => ({ kind: s.provider === 'gupy' ? 'gupy' : 'carreira', name: s.name, keywords: (s.gupy?.keywords || []).join(', '), url: s.careers_url || '', enabled: s.enabled !== false }));
    renderSources();
  }
  function collect() {
    return {
      geo: { home_city: f.city.value, home_state: f.uf.value, remote_national: f.remote.checked, max_onsite_per_month: f.onsite.value === '' ? 1 : Number(f.onsite.value) },
      titles: { include: lines(f.include.value), exclude: lines(f.exclude.value) }, keywords: lines(f.keywords.value),
      gates: { english_advanced: f.en.checked, people_management: f.ppl.checked },
      exceptions: lines(f.exceptions.value.replace(/,/g, ' ')).map(l => { const [c, ...n] = l.split(/\s+[—-]\s+/); return { company: c, note: n.join(' — ') }; }),
      min_score: f.min.value === '' ? 75 : Number(f.min.value), salary_min: f.salary.value === '' ? null : Number(f.salary.value),
      sources: sources.map(s => s.kind === 'gupy'
        ? { name: s.name, provider: 'gupy', enabled: s.enabled !== false, gupy: { keywords: lines(s.keywords) } }
        : { name: s.name, careers_url: s.url, enabled: s.enabled !== false }),
    };
  }
  saveBtn.onclick = async () => {
    const { rules, errors } = normalizeRules(collect());
    rulesErr.replaceChildren(...errors.map(e => h('p', { textContent: e, style: 'color:#ff9b9b' })));
    if (errors.length) { say('Corrija as regras antes de salvar.', true); return; }
    saveBtn.disabled = true;
    const { error } = await sb.from('search_preferences').upsert({ user_id: cloud.uid(), rules }, { onConflict: 'user_id' });
    saveBtn.disabled = false;
    if (error) { say('Não foi possível salvar as regras: ' + (error.message || 'erro'), true); return; }
    fill(rules); say('Regras salvas.');
  };
  async function loadRules() {
    const { data, error } = await sb.from('search_preferences').select('rules').maybeSingle();
    if (error) { say('Não foi possível ler as regras: ' + (error.message || 'erro'), true); fill(normalizeRules(DEFAULT_RULES).rules); return; }
    fill(normalizeRules(data?.rules).rules);
  }

  // ---------- execução e resultados ----------
  const runBtn = h('button', { type: 'button', id: 'rrun', textContent: 'Pesquisar agora' });
  const report = h('div', { id: 'rreport' }), groups = h('div', { id: 'rgroups' }), history = h('div', { id: 'rhistory' });

  function renderReport(r) {
    const c = r.counts;
    const kids = [h('h3', 'Resultado da pesquisa'), h('p', { textContent: (RUN[r.status] || r.status) + (r.elapsed_ms ? ' · ' + Math.round(r.elapsed_ms / 1000) + ' s' : '') })];
    if (r.message) kids.push(h('p', { textContent: r.message, style: 'color:#ff9b9b' }));
    kids.push(h('p', { textContent: `Lidas ${c.discovered} · novas ${c.new} · ranking ${c.ranking} · abaixo do corte ${c.abaixo_do_corte} · pendentes ${c.pendente} · descartadas ${c.descartada} · duplicadas ${c.duplicates_existing + c.duplicates_in_run} · fora dos cargos-alvo ${c.filtered_by_title}` + (c.not_persisted_limit ? ` · não gravadas por limite ${c.not_persisted_limit}` : '') }));
    const ul = h('ul'); r.sources.forEach(s => ul.append(h('li', `${s.name} (${s.provider}): ${SRC[s.status] || s.status}${s.status === 'ok' ? ', ' + s.discovered + ' lidas' : ''}${s.error ? ' — ' + s.error : ''}`)));
    kids.push(h('h4', 'Fontes'), ul);
    if (r.warnings?.length) kids.push(h('p', { textContent: 'Avisos: ' + r.warnings.join('; ') }));
    report.replaceChildren(...kids);
  }

  async function loadGroups(runId) {
    groups.replaceChildren();
    if (!runId) return;
    const jobs = await sb.from('jobs').select('*').eq('radar_run_id', runId);
    if (jobs.error) { groups.append(h('p', { textContent: 'Não foi possível carregar os resultados.', style: 'color:#ff9b9b' })); return; }
    const ids = jobs.data.map(j => j.id);
    if (!ids.length) { groups.append(h('p', 'Nenhuma vaga nova nesta execução.')); return; }
    const [ms, vs] = await Promise.all([sb.from('matches').select('*').in('job_id', ids), sb.from('job_validations').select('*').in('job_id', ids)]);
    const match = new Map((ms.data || []).filter(m => m.methodology_version === 'triagem-v1').map(m => [m.job_id, m]));
    const val = new Map(); for (const v of (vs.data || []).sort((a, b) => String(a.checked_at).localeCompare(String(b.checked_at)))) val.set(v.job_id, v);
    const by = { ranking: [], abaixo_do_corte: [], pendente: [], descartada: [] };
    for (const j of jobs.data) (by[match.get(j.id)?.gates?.grupo] || by.pendente).push(j);
    const titles = { ranking: 'Ranking validado (triagem acima do corte)', abaixo_do_corte: 'Abaixo do corte', pendente: 'Pendentes — não entram no ranking validado', descartada: 'Descartadas (com motivo)' };
    for (const g of ['ranking', 'abaixo_do_corte', 'pendente', 'descartada']) {
      const list = by[g].sort((a, b) => Number(match.get(b.id)?.score ?? -1) - Number(match.get(a.id)?.score ?? -1));
      const box = h('details', { open: g === 'ranking' || g === 'pendente' }, h('summary', `${titles[g]} (${list.length})`));
      box.dataset.grupo = g;
      list.forEach(j => box.append(card(j, match.get(j.id), val.get(j.id))));
      if (!list.length) box.append(h('p', 'Nenhuma.'));
      groups.append(box);
    }
  }

  function card(j, m, v) {
    const a = h('article', { className: 'rjob' });
    const score = m?.score != null ? Number(m.score) + '% (triagem)' : 'sem nota';
    a.append(h('h4', `${j.company} — ${j.title}`),
      h('p', [MODE[j.work_mode] || '', j.location, j.employment_type, j.salary_info ? 'Salário informado: ' + j.salary_info : 'Salário não divulgado', score, v ? (VAL[v.status] || v.status) : ''].filter(Boolean).join(' · ')));
    if (m?.gates?.eliminatorios) a.append(h('p', { textContent: 'Eliminatórios: ' + m.gates.eliminatorios }));
    if (m?.recommendation) a.append(h('p', m.recommendation));
    const det = h('details', h('summary', 'Evidências'));
    if (v?.evidence) det.append(h('p', 'Vigência: ' + v.evidence));
    for (const [k, label] of [['geografia', 'Geografia'], ['ingles_avancado', 'Inglês avançado'], ['gestao_pessoas', 'Gestão de pessoas']]) { const g = m?.gates?.[k]; if (g) det.append(h('p', `${label}: ${g.status} — ${g.evidence}`)); }
    if (m?.strengths?.length) det.append(h('p', 'Palavras-chave encontradas: ' + m.strengths.join(', ')));
    if (m?.gaps?.length) det.append(h('p', 'Não encontradas: ' + m.gaps.join(', ')));
    a.append(det);
    const out = h('p', { role: 'status', ariaLive: 'polite' });
    const lk = safeLink(j.canonical_url, 'Anúncio oficial'); if (lk) a.append(lk, document.createTextNode(' '));
    const rv = h('button', { type: 'button', textContent: 'Revalidar anúncio' });
    rv.onclick = async () => { rv.disabled = true; out.textContent = 'Verificando…'; try { const r = await api('/api/jobs/validate', { job_id: j.id }); out.textContent = `${VAL[r.status] || r.status}: ${r.evidence}`; } catch (e) { out.textContent = e.message; } rv.disabled = false; };
    a.append(rv, document.createTextNode(' '));
    if (!j.description) {
      const ds = h('button', { type: 'button', textContent: 'Ler descrição oficial' });
      ds.onclick = async () => { ds.disabled = true; out.textContent = 'Lendo a página oficial…'; try { const r = await api('/api/jobs/describe', { job_id: j.id }); out.textContent = `Descrição lida (${r.length} caracteres). Eliminatórios reavaliados${r.grupo ? ': ' + r.grupo : ''}. Atualize a lista para ver o resultado.`; j.description = 'lida'; ds.remove(); } catch (e) { out.textContent = e.message; ds.disabled = false; } };
      a.append(ds, document.createTextNode(' '));
    }
    a.append(out);
    return a;
  }

  async function loadHistory() {
    const { data, error } = await sb.from('radar_runs').select('*').order('started_at', { ascending: false }).limit(8);
    if (error) { history.replaceChildren(h('p', 'Não foi possível carregar o histórico.')); return null; }
    const ul = h('ul'); data.forEach(r => ul.append(h('li', `${new Date(r.started_at).toLocaleString('pt-BR')} · ${r.trigger === 'cron' ? 'automática' : 'manual'} · ${RUN[r.status] || r.status} · ${r.discovered} lidas, ${r.validated} validadas, ${r.pending} pendentes, ${r.discarded} descartadas${r.error ? ' — ' + r.error : ''}`)));
    history.replaceChildren(h('h3', 'Histórico de execuções'), data.length ? ul : h('p', 'Nenhuma execução ainda.'));
    return data[0] || null;
  }

  runBtn.onclick = async () => {
    runBtn.disabled = true; say('Pesquisando nas fontes configuradas… pode levar até 1 minuto. Não feche esta tela.');
    report.replaceChildren(); groups.replaceChildren();
    try {
      const r = await api('/api/radar/run', {});
      renderReport(r); say(r.status === 'falha' ? 'A pesquisa falhou.' : 'Pesquisa concluída.', r.status === 'falha');
      const list = await cloud.load(); CO.setJobs(list);
      await loadGroups(r.run_id); await loadHistory();
    } catch (e) { say(e.message, true); }
    runBtn.disabled = false;
  };

  // ---------- montagem ----------
  const rulesBox = h('details', { id: 'rrules' }, h('summary', 'Regras e fontes da pesquisa'),
    h('p', 'Suas regras ficam na sua conta. Eliminatórios prevalecem sobre a nota; o que não puder ser confirmado fica como pendente.'),
    field('Cidade base (presencial/híbrido)', f.city), field('UF', f.uf), h('label', { className: 'chk' }, f.remote, h('span', 'Aceito remoto em todo o Brasil')),
    field('Presença máxima por mês fora da cidade base (híbrido)', f.onsite, 'Semanal ou quinzenal fora da cidade base é descartado se passar deste valor.'),
    field('Cargos-alvo (um por linha)', f.include, 'A vaga só é considerada se o título tiver um destes termos.'), field('Termos a excluir do título', f.exclude),
    field('Palavras-chave de competência', f.keywords, 'Usadas na triagem (sem IA).'), field('Nota mínima da triagem (%)', f.min), field('Salário mínimo (R$/mês, CLT)', f.salary),
    h('label', { className: 'chk' }, f.en, h('span', 'Descartar quando inglês avançado for obrigatório')),
    h('label', { className: 'chk' }, f.ppl, h('span', 'Descartar quando gestão de pessoas for obrigatória')),
    field('Exceções explícitas (empresa — motivo)', f.exceptions, 'Ficam registradas na vaga.'),
    h('h4', 'Fontes'), srcBox, addSrc, rulesErr, saveBtn);
  root.append(h('h2', 'Pesquisar vagas'),
    h('p', 'Consulta fontes públicas (Gupy e páginas de carreira de Greenhouse, Lever, Ashby e InHire), valida e organiza. Nenhuma candidatura ou currículo é enviado. Fonte bloqueada ou com falha NÃO significa ausência de vagas.'),
    rulesBox, runBtn, msg, report, groups, history);

  (async () => { await loadRules(); const last = await loadHistory(); if (last) { await loadGroups(last.id); } })().catch(() => say('Falha ao carregar o radar.', true));
}
