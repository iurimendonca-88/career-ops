// Painel de currículos (só com login): upload → extração → revisão → análise/adaptação por IA → auditoria → aprovação → exportação.
import { diffLines, diffStats } from './resume/diff.js';
import { auditResume } from './resume/audit.js';

const TYPES = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain' };
const MAX = 10 * 1024 * 1024;
const LBL = { compativel: 'Compatível', incompativel: 'Incompatível', desconhecido: 'Não verificado' };
const MET = { sim: 'Atende', parcial: 'Atende parcialmente', nao: 'Não atende', desconhecido: 'Sem evidência' };

function h(tag, props, ...kids) {
  const n = document.createElement(tag);
  if (typeof props === 'string') n.textContent = props; else Object.assign(n, props || {});
  for (const k of kids) if (k != null) n.append(k);
  return n;
}
const field = (label, input) => { const l = h('label', label); l.append(input); return l; };
const list = items => { const ul = h('ul'); items.forEach(t => ul.append(h('li', t))); return ul; };

let root = null, coRef = null, origOnSave;

export function unmount() {
  if (!root) return;
  const legacy = root.nextElementSibling;
  if (legacy?.id === 'cvlegacy') {
    legacy.querySelector(':scope > summary')?.remove();
    while (legacy.firstChild) legacy.parentNode.insertBefore(legacy.firstChild, legacy);
    legacy.remove();
  }
  if (coRef) coRef.onSave = origOnSave;
  root.remove(); root = null;
}

export function mount({ cloud, CO }) {
  unmount();
  const cv = document.getElementById('cv'), sb = cloud.sb;
  coRef = CO; origOnSave = CO.onSave;
  root = h('div', { id: 'cvcloud' });
  // editor local simples vai para um <details>, para não competir com o fluxo da conta
  const legacy = h('details', { id: 'cvlegacy' }, h('summary', 'Editor local simples (sem IA, sem conta)'));
  const first = cv.querySelector('h2');
  [...cv.children].filter(c => c !== first).forEach(c => legacy.append(c));
  cv.append(root, legacy);

  const state = { resumes: [], resumeId: null, version: null, aiModel: null, aiOk: false, lastGaps: [] };
  const msg = h('p', { role: 'status', ariaLive: 'polite' });
  const say = (t, bad) => { msg.textContent = t; msg.style.color = bad ? '#ff9b9b' : ''; };

  async function api(path, body) {
    const token = await cloud.token();
    const r = await fetch(path, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || 'Falha na requisição (' + r.status + ').');
    return j;
  }

  // ---------- 1. currículos ----------
  const file = h('input', { type: 'file', accept: '.pdf,.docx,.txt', id: 'cvfile' });
  const upBtn = h('button', 'Enviar currículo');
  const sel = h('select', { id: 'cvresume' });
  const base = h('textarea', { id: 'cvbasecloud', rows: 12 });
  const reviewBtn = h('button', 'Salvar revisão e confirmar texto-base');
  const dlBtn = h('button', 'Baixar original');
  const reviewed = h('span', { role: 'status' });

  const cur = () => state.resumes.find(r => r.id === state.resumeId);
  async function loadResumes(select) {
    const r = await sb.from('resumes').select('*').order('created_at', { ascending: false }).limit(50);
    if (r.error) return say('Não foi possível listar os currículos.', true);
    state.resumes = r.data; if (select) state.resumeId = select; else if (!cur()) state.resumeId = r.data[0]?.id || null;
    sel.replaceChildren(...state.resumes.map(x => { const o = h('option', x.original_filename + ' · ' + new Date(x.created_at).toLocaleDateString('pt-BR') + (x.profile_reviewed ? ' · revisado' : ' · não revisado')); o.value = x.id; return o; }));
    if (state.resumeId) sel.value = state.resumeId; showResume();
  }
  function showResume() {
    const r = cur(); base.value = r ? (r.reviewed_text ?? r.extracted_text ?? '') : '';
    reviewed.textContent = r ? (r.profile_reviewed ? 'Texto-base revisado.' : 'Texto-base ainda não revisado: revise e confirme antes de usar a IA.') : 'Nenhum currículo enviado.';
    reviewBtn.disabled = dlBtn.disabled = !r;
  }
  sel.onchange = () => { state.resumeId = sel.value; showResume(); };
  base.oninput = () => { reviewed.textContent = 'Alterações não salvas.'; };

  upBtn.onclick = async () => {
    const f = file.files[0]; if (!f) return say('Escolha um arquivo PDF, DOCX ou TXT.', true);
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!TYPES[ext]) return say('Formato não aceito. Use PDF, DOCX ou TXT.', true);
    if (f.size === 0 || f.size > MAX) return say('O arquivo deve ter até 10 MB.', true);
    upBtn.disabled = true; say('Enviando…');
    try {
      const path = cloud.uid() + '/' + crypto.randomUUID() + '.' + ext;
      const up = await sb.storage.from('resumes').upload(path, f, { contentType: TYPES[ext], upsert: false });
      if (up.error) throw new Error('Falha no envio do arquivo.');
      say('Extraindo texto…');
      const r = await api('/api/resumes/upload', { path, filename: f.name });
      await loadResumes(r.id);
      say(r.warnings?.length ? r.warnings.join(' ') : 'Texto extraído. Revise com atenção fatos, datas e números e confirme.', !!r.warnings?.length);
    } catch (e) { say(e.message, true); } finally { upBtn.disabled = false; file.value = ''; }
  };
  reviewBtn.onclick = async () => {
    const r = cur(); if (!r) return;
    const up = await sb.from('resumes').update({ reviewed_text: base.value, profile_reviewed: true }).eq('id', r.id);
    if (up.error) return say('Não foi possível salvar a revisão.', true);
    r.reviewed_text = base.value; r.profile_reviewed = true; await loadResumes(r.id); say('Texto-base salvo e confirmado.');
  };
  dlBtn.onclick = async () => {
    const r = cur(); if (!r) return;
    const s = await sb.storage.from('resumes').createSignedUrl(r.storage_path, 60);
    if (s.error) return say('Não foi possível gerar o link do original.', true);
    window.open(s.data.signedUrl, '_blank', 'noopener,noreferrer');
  };

  // ---------- 2. vaga, consentimento e IA ----------
  const jobSel = h('select', { id: 'cvjobcloud' });
  const jobText = h('textarea', { id: 'cvjobtext', rows: 5, placeholder: 'Ou cole aqui a descrição integral do anúncio (será marcada como origem manual).' });
  const lang = h('select', { id: 'cvlang' }, ...['pt-BR', 'en', 'es'].map(l => { const o = h('option', l); o.value = l; return o; }));
  const consent = h('input', { type: 'checkbox', id: 'cvconsent' });
  const consentLabel = h('label', { className: 'chk' }); consentLabel.append(consent);
  const consentText = h('span', 'Concordo em enviar o texto do meu currículo e da vaga ao provedor de IA configurado neste servidor.');
  consentLabel.append(consentText);
  const analyzeBtn = h('button', 'Analisar aderência'), tailorBtn = h('button', 'Gerar versão adaptada');
  const out = h('div', { id: 'cvout' });

  function fillJobs() {
    const jobs = CO.jobs.filter(j => cloud.jobId(j.url));
    jobSel.replaceChildren(h('option', { value: '', textContent: '— usar o texto colado —' }),
      ...jobs.map(j => { const o = h('option', j.company + ' — ' + j.role + (String(j.description || '').trim().length >= 80 ? '' : ' (sem descrição)')); o.value = cloud.jobId(j.url); o.dataset.url = j.url; return o; }));
  }
  const payload = () => {
    if (!state.resumeId) throw new Error('Envie e confirme um currículo primeiro.');
    if (!cur().profile_reviewed) throw new Error('Revise e confirme o texto-base do currículo antes de usar a IA.');
    if (!consent.checked) throw new Error('Marque o consentimento para enviar os textos ao provedor de IA.');
    const b = { consent: true, resume_id: state.resumeId, language: lang.value, rules: (document.getElementById('rules')?.value || '').slice(0, 4000) };
    if (jobSel.value) b.job_id = jobSel.value; else b.job_text = jobText.value;
    return b;
  };
  async function guarded(btn, fn) {
    btn.disabled = true; say('Processando com IA… pode levar até um minuto.');
    try { await fn(); } catch (e) { say(e.message, true); } finally { btn.disabled = false; }
  }

  function renderAnalysis(res) {
    const r = res.result, box = h('section', { id: 'cvanalysis' }, h('h3', `Aderência estimada: ${r.score}% · confiança ${r.confidence}`));
    box.append(h('p', `Recomendação: ${r.recommendation.label}${r.recommendation.reason ? ' — ' + r.recommendation.reason : ''}`), h('p', r.methodology.note));
    if (r.evidence.unverified) box.append(h('p', `Atenção: ${r.evidence.unverified} de ${r.evidence.checked} evidências citadas pela IA não foram encontradas no texto e não contam.`));
    box.append(h('h4', 'Eliminatórios (avaliados à parte)'), list(r.gates.map(g => `${g.label}: ${LBL[g.status]}${g.evidence ? ' — “' + g.evidence + '”' : ''}${g.evidence_ok === false ? ' (evidência não verificada)' : ''}`)));
    box.append(h('h4', 'Notas por critério'), list(Object.values(r.breakdown).map(b => `${b.label} (peso ${Math.round(b.weight * 100)}%): ${b.score}${b.rationale ? ' — ' + b.rationale : ''}`)));
    if (r.requirements.length) box.append(h('h4', 'Requisitos'), list(r.requirements.map(q => `${q.text} [${q.type}] — ${MET[q.met]}${q.evidence_ok === false ? ' (evidência da IA não verificada)' : ''}`)));
    for (const [t, items] of [['Pontos fortes', r.strengths], ['Lacunas', r.gaps], ['Competências transferíveis', r.transferable]]) if (items.length) box.append(h('h4', t), list(items));
    if (r.ats_keywords.length) box.append(h('h4', 'Termos ATS da vaga'), h('p', r.ats_keywords.map(k => k.term + (k.in_resume ? ' ✓' : ' ✗')).join(' · ')));
    state.lastGaps = r.gaps;
    out.replaceChildren(box); say(res.saved ? 'Análise salva na vaga.' : 'Análise concluída (texto colado: não salva em nenhuma vaga).');
  }
  analyzeBtn.onclick = () => guarded(analyzeBtn, async () => renderAnalysis(await api('/api/jobs/match', payload())));
  tailorBtn.onclick = () => guarded(tailorBtn, async () => {
    const r = await api('/api/resumes/tailor', { ...payload(), gaps: state.lastGaps });
    showVersion({ id: r.id, status: 'rascunho', text: r.text, base_text: r.base_text, changes: r.changes, notes: r.notes, audit: r.audit, language: lang.value, job_id: jobSel.value || null });
    say('Versão gerada como rascunho. Revise o diff, os avisos e aprove para exportar.');
  });

  // ---------- 3. revisão da versão ----------
  const vTitle = (v) => `${v.language} · ${v.status} · ${new Date(v.created_at || Date.now()).toLocaleString('pt-BR')}`;
  function showVersion(v) {
    state.version = v;
    const ta = h('textarea', { id: 'cvadapted', rows: 16, value: v.text });
    const title = h('h3');
    const diffBox = h('div', { id: 'cvdiff', role: 'region', ariaLabel: 'Diferenças entre o original e a versão adaptada' });
    const auditBox = h('div', { id: 'cvaudit' });
    const confirm = h('input', { type: 'checkbox', id: 'cvconfirm' });
    const confirmLabel = h('label', { className: 'chk' }); confirmLabel.append(confirm, h('span', 'Revisei os itens sinalizados e confirmo que são verdadeiros.'));
    const approve = h('button', { id: 'cvapprove', textContent: 'Aprovar versão' });
    const pdfBtn = h('button', { id: 'cvpdf', textContent: 'Baixar PDF' }), docxBtn = h('button', { id: 'cvdocx', textContent: 'Baixar DOCX' });
    const refresh = () => {
      const adapted = ta.value, a = auditResume({ original: v.base_text, adapted, jobText: jobSel.value ? (CO.jobs.find(j => cloud.jobId(j.url) === jobSel.value)?.description || '') : jobText.value });
      v.audit = a; title.textContent = 'Versão adaptada (' + vTitle(v) + ')';
      const d = diffLines(v.base_text, adapted), st = diffStats(d), rows = [];
      const near = i => [i - 1, i, i + 1].some(k => d[k] && d[k].op !== '=');
      for (let i = 0, skipped = 0; i <= d.length; i++) {
        if (i < d.length && !near(i)) { skipped++; continue; }
        if (skipped) { rows.push(h('div', { className: 'dsame', textContent: `⋯ ${skipped} linha(s) iguais` })); skipped = 0; }
        if (i < d.length) rows.push(h('div', { className: 'd' + (d[i].op === '+' ? 'add' : d[i].op === '-' ? 'del' : 'same'), textContent: (d[i].op === '=' ? '  ' : d[i].op + ' ') + d[i].text }));
      }
      diffBox.replaceChildren(h('p', `${st.added} linha(s) adicionada(s) · ${st.removed} removida(s) · ${st.same} igual(is)`), ...rows);
      const un = a.facts.unverified;
      auditBox.replaceChildren(h('h4', 'Auditoria'),
        h('p', un.length ? `${un.length} item(ns) não encontrados no currículo original (possível invenção):` : 'Nenhum número, termo ou contato novo em relação ao original.'),
        un.length ? list(un.map(u => `${u.kind}: ${u.value}`)) : null,
        a.structure.warnings.length ? list(a.structure.warnings) : h('p', 'Estrutura: títulos convencionais, texto simples e contatos presentes.'),
        a.keywords.notInOriginal.length ? h('p', 'Termos da vaga sem evidência no seu currículo (não inclua sem fundamento): ' + a.keywords.notInOriginal.join(', ')) : null,
        h('p', 'Esta auditoria verifica texto e estrutura; não é uma nota de nenhum sistema ATS e não garante aprovação.'));
      confirmLabel.hidden = !un.length; approve.disabled = un.length > 0 && !confirm.checked;
      const ok = v.status === 'aprovado' && v.approvedText === adapted; pdfBtn.disabled = docxBtn.disabled = !ok;
    };
    ta.oninput = () => { if (v.status === 'aprovado') v.status = 'rascunho'; refresh(); };
    confirm.onchange = refresh;
    approve.onclick = async () => {
      const text = ta.value, up = await sb.from('resume_versions').update({ content: { text, changes: v.changes || [], notes: v.notes || [] }, audit: v.audit, status: 'aprovado', approved_at: new Date().toISOString() }).eq('id', v.id);
      if (up.error) return say('Não foi possível salvar a aprovação.', true);
      v.status = 'aprovado'; v.approvedText = text; refresh(); say('Versão aprovada. Exportação liberada.');
    };
    const fname = ext => 'curriculo-' + (jobSel.selectedOptions[0]?.textContent || 'vaga').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40).replace(/^-|-$/g, '') + '.' + ext;
    const save = (blob, name) => { const u = URL.createObjectURL(blob); const a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000); };
    pdfBtn.onclick = async () => { const m = await import('./resume/export.js'); save(new Blob([await m.buildPdf(v.approvedText, 'Currículo')], { type: 'application/pdf' }), fname('pdf')); };
    docxBtn.onclick = async () => { const m = await import('./resume/export.js'); save(new Blob([await m.docxBytes(v.approvedText, 'Currículo')], { type: TYPES.docx }), fname('docx')); };
    if (v.status === 'aprovado') v.approvedText = v.text;

    const changes = (v.changes || []).length ? h('details', { id: 'cvchanges' }, h('summary', `Alterações propostas (${v.changes.length})`), list(v.changes.map(c => `${c.kind}: ${c.reason || c.after}${c.source_ok === false ? ' ⚠ citação de origem não encontrada no original' : ''}`))) : null;
    const notes = (v.notes || []).length ? h('div', {}, h('h4', 'Avisos da IA'), list(v.notes)) : null;
    out.replaceChildren(h('section', { id: 'cvversion' }, title, notes, changes, h('h4', 'Diff: original × adaptada'), diffBox,
      field('Texto adaptado (editável)', ta), auditBox, confirmLabel, approve, ' ', pdfBtn, ' ', docxBtn));
    refresh();
  }

  const versionsBox = h('div', { id: 'cvversionslist' });
  async function loadVersions() {
    const r = await sb.from('resume_versions').select('*').order('created_at', { ascending: false }).limit(20);
    if (r.error) return;
    versionsBox.replaceChildren(h('h3', 'Versões salvas'), ...(r.data.length ? r.data.map(v => {
      const b = h('button', `${v.language} · ${v.status} · ${new Date(v.created_at).toLocaleString('pt-BR')}`);
      b.onclick = () => showVersion({ id: v.id, status: v.status, text: v.content?.text || '', base_text: v.base_text || '', changes: v.content?.changes, notes: v.content?.notes, audit: v.audit, language: v.language, created_at: v.created_at });
      return h('div', {}, b);
    }) : [h('p', 'Nenhuma versão salva ainda.')]));
  }

  // ---------- montagem ----------
  root.append(h('h3', 'Currículo na conta'),
    h('p', 'O original fica em armazenamento privado, visível só para você. A IA só é usada quando você marca o consentimento abaixo. Nenhum currículo é enviado a recrutadores.'),
    field('Arquivo (PDF, DOCX ou TXT, até 10 MB)', file), upBtn, field('Currículo', sel), field('Texto-base (revise fatos, datas e números)', base), reviewBtn, ' ', dlBtn, reviewed,
    h('h3', 'Adaptar para uma vaga'), field('Vaga cadastrada', jobSel), jobText, field('Idioma da versão', lang), consentLabel, analyzeBtn, ' ', tailorBtn, msg, out, versionsBox);

  fetch('/api/health').then(r => r.json()).then(j => {
    state.aiOk = !!j.ai?.configured; state.aiModel = j.ai?.model;
    consentText.textContent = 'Concordo em enviar o texto do meu currículo e da vaga ao provedor de IA configurado neste servidor' + (j.ai?.model ? ` (modelo ${j.ai.model})` : '') + '.';
    if (!state.aiOk) say('A IA ainda não está configurada neste servidor: upload e revisão funcionam, análise e adaptação não.', true);
  }).catch(() => {});
  fillJobs(); loadResumes().then(loadVersions);
  CO.onSave = () => { origOnSave?.(); fillJobs(); };
}
