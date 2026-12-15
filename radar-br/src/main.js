import { createCloud } from './cloud.js';
import { canonicalUrl } from './mapping.js';

let resumeUi = null, radarUi = null;

const CO = window.CO, bar = document.getElementById('cloudbar'), cfg = window.__CO_CONFIG || {};
if (CO && bar) start();

function el(tag, text, props) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  return Object.assign(n, props || {});
}

function start() {
  if (!cfg.url || !cfg.key) {
    bar.replaceChildren(el('p', 'Modo local: os dados ficam só neste navegador. O login não está configurado nesta versão.'));
    return;
  }
  const cloud = createCloud(cfg);
  let currentUid = null, timer = null;
  const status = el('span', '', { role: 'status', ariaLive: 'polite' });
  const note = el('div');

  const setStatus = t => { status.textContent = t; };
  const report = res => {
    if (res.failed.length) {
      setStatus('Sincronizado com ' + res.failed.length + ' problema(s).');
      note.replaceChildren(el('p', 'Não foi possível salvar na conta:'), ...res.failed.slice(0, 5).map(f => el('p', f.label + ' — ' + f.message)));
    } else { setStatus('Sincronizado.'); note.replaceChildren(); }
  };

  function renderLoggedOut(msg) {
    const email = el('input', '', { type: 'email', required: true, autocomplete: 'email', name: 'email' });
    const label = el('label', 'E-mail'); label.append(email);
    const form = el('form'); form.append(label, el('button', 'Entrar por link no e-mail'));
    const info = el('p', msg || 'Modo local: seus dados ficam só neste navegador. Entre para guardá-los na conta e acessar em outros aparelhos.');
    form.onsubmit = async e => {
      e.preventDefault();
      info.textContent = 'Enviando link…';
      try { await cloud.signIn(email.value.trim()); info.textContent = 'Link enviado. Abra o e-mail neste mesmo aparelho e toque no link.'; }
      catch (err) { info.textContent = 'Não foi possível enviar o link: ' + (err.message || 'erro'); }
    };
    bar.replaceChildren(info, form);
  }

  function renderLoggedIn(user) {
    const out = el('button', 'Sair');
    out.onclick = async () => { await cloud.signOut(); };
    bar.replaceChildren(el('p', 'Conectado: ' + (user.email || 'conta')), status, document.createTextNode(' '), out, note);
  }

  function pendingLocal(cloudJobs) {
    const have = new Set(cloudJobs.map(j => canonicalUrl(j.url) || j.url));
    return CO.readLocal().filter(j => !have.has(canonicalUrl(j.url) || j.url));
  }

  function offerImport(pending) {
    if (!pending.length) return;
    const b = el('button', 'Enviar ' + pending.length + ' vaga(s) deste navegador para a conta');
    b.onclick = async () => {
      if (!confirm('Enviar ' + pending.length + ' vaga(s) salvas neste navegador para a sua conta? Os dados locais não são apagados.')) return;
      b.disabled = true; setStatus('Enviando…');
      try {
        const res = await cloud.sync([...CO.jobs, ...pending], 'import');
        await cloud.audit('local_to_cloud', { enviadas: res.pushed, falhas: res.failed.length });
        const list = await cloud.load(); CO.setJobs(list);
        report(res); offerImport(pendingLocal(list));
      } catch (err) { setStatus('Falha ao enviar: ' + (err.message || 'erro')); b.disabled = false; }
    };
    note.append(el('p', pending.length + ' vaga(s) deste navegador ainda não estão na conta.'), b);
  }

  async function enter(user) {
    cloud.setUser(user.id);
    renderLoggedIn(user); setStatus('Carregando da conta…');
    try {
      const list = await cloud.load();
      CO.cloudActive = true; CO.setJobs(list); setStatus('Sincronizado.'); note.replaceChildren();
      offerImport(pendingLocal(list));
      resumeUi = resumeUi || (await import('./resume-ui.js'));
      resumeUi.mount({ cloud, CO });
      radarUi = radarUi || (await import('./radar-ui.js'));
      radarUi.mount({ cloud, CO });
    } catch (err) { CO.cloudActive = false; setStatus('Falha ao carregar da conta: ' + (err.message || 'erro') + ' — exibindo dados locais.'); }
  }

  CO.onSave = () => {
    if (!CO.cloudActive) return;
    clearTimeout(timer); setStatus('Salvando…');
    timer = setTimeout(() => cloud.sync(CO.jobs).then(report).catch(err => setStatus('Falha ao salvar: ' + (err.message || 'erro'))), 300);
  };

  cloud.onAuth((event, session) => {
    const user = session?.user || null;
    if (!user) {
      resumeUi?.unmount(); radarUi?.unmount();
      if (currentUid) { currentUid = null; cloud.setUser(null); CO.cloudActive = false; CO.setJobs(CO.readLocal()); }
      renderLoggedOut(); return;
    }
    if (user.id === currentUid) return; // renovação de token: nada a recarregar
    currentUid = user.id; enter(user);
  });
  renderLoggedOut();
}
