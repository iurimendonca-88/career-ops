import test from 'node:test';
import assert from 'node:assert/strict';
import { toDb, fromDb, canonicalUrl, normalize, sectionKeys, STATUS_TO_DB, VALID_TO_DB } from '../src/mapping.js';

const base = {
  company: 'Empresa Teste', role: 'Analista de CRM Pleno', url: 'https://exemplo.invalid/vagas/1',
  mode: 'Remoto', score: 82, status: 'Radar', valid: 'Pendente', salary: '', contract: '', date: '', notes: '',
  description: '', frequency: '', gate: 'Não verificado',
};

// simula o que o banco devolveria para as linhas geradas por toDb
function viaDb(j) {
  const m = toDb(j);
  assert.ok(!m.error, m.error);
  const row = { ...m.job, id: 'j1' };
  const apps = [{ ...m.application, job_id: 'j1' }];
  const matches = m.match ? [{ ...m.match, job_id: 'j1', created_at: '2026-01-01T00:00:00Z' }] : [];
  const vals = m.validation ? [{ ...m.validation, checked_at: m.validation.checked_at || '2026-01-02T00:00:00+00:00' }] : [];
  return fromDb(row, apps, matches, vals);
}

test('ida e volta preserva todos os status, modos e vigências', () => {
  for (const status of Object.keys(STATUS_TO_DB))
    for (const mode of ['Remoto', 'Rio de Janeiro', 'Híbrido fora do RJ', 'Não confirmada'])
      for (const valid of Object.keys(VALID_TO_DB)) {
        const j = { ...base, status, mode, valid };
        const back = viaDb(j);
        assert.equal(back.status, status); assert.equal(back.mode, mode); assert.equal(back.valid, valid);
      }
});

test('ida e volta preserva campos descritivos e validação registrada', () => {
  const j = { ...base, salary: 'R$ 5.000 CLT', contract: 'CLT', date: '2026-12-10', notes: 'Inglês intermediário',
    description: 'Descrição integral', frequency: 'mensal', gate: 'Compatível', valid: 'Aberta confirmada',
    validation: { date: '2026-12-11T10:00:00.000Z', evidence: 'Página oficial lista inscrições abertas' } };
  const back = viaDb(j);
  for (const k of ['salary', 'contract', 'date', 'notes', 'description', 'frequency', 'gate', 'score', 'company', 'role'])
    assert.equal(back[k], j[k], k);
  assert.equal(back.validation.evidence, j.validation.evidence);
  assert.equal(back.validation.date, j.validation.date);
});

test('chaves de seção são estáveis após ida e volta (sem escrita espúria)', () => {
  const j = { ...base, valid: 'Acesso bloqueado', validation: { date: '2026-12-11T10:00:00.000Z', evidence: 'HTTP 403' } };
  assert.deepEqual(sectionKeys(toDb(j)), sectionKeys(toDb(viaDb(j))));
});

test('salário vazio vira nao_divulgado; informado vira informado', () => {
  assert.equal(toDb(base).job.salary_kind, 'nao_divulgado');
  assert.equal(toDb({ ...base, salary: 'R$ 4.500' }).job.salary_kind, 'informado');
});

test('origem de importação só aparece quando pedida e não altera as chaves', () => {
  const a = toDb(base), b = toDb(base, { origin: 'import' });
  assert.equal(a.job.origin, undefined); assert.equal(b.job.origin, 'import'); assert.equal(b.application.source, 'import');
  assert.deepEqual(sectionKeys(a), sectionKeys(b));
});

test('nunca produz user_id (definido apenas pelo cliente autenticado)', () => {
  const m = toDb(base);
  for (const part of [m.job, m.application, m.match, m.validation]) if (part) assert.ok(!('user_id' in part));
});

test('rejeita entradas inválidas', () => {
  assert.ok(toDb({ ...base, company: ' ' }).error);
  assert.ok(toDb({ ...base, role: '' }).error);
  assert.ok(toDb({ ...base, url: 'javascript:alert(1)' }).error);
  assert.ok(toDb({ ...base, url: 'ftp://exemplo.invalid/x' }).error);
  assert.ok(toDb({ ...base, url: 'https://user:senha@exemplo.invalid/x' }).error);
  assert.ok(toDb({ ...base, status: 'Inventado' }).error);
});

test('nota fora de 0–100 não gera match', () => {
  assert.equal(toDb({ ...base, score: 150 }).match, null);
  assert.equal(toDb({ ...base, score: 'abc' }).match, null);
});

test('URL canônica remove rastreio, hash e barra final, e normaliza o host', () => {
  assert.equal(canonicalUrl('HTTPS://Exemplo.INVALID/vagas/1/?utm_source=x&id=7#topo'), 'https://exemplo.invalid/vagas/1?id=7');
  assert.equal(canonicalUrl('https://exemplo.invalid/'), 'https://exemplo.invalid/');
  assert.equal(canonicalUrl('https://exemplo.invalid/a?fbclid=1&gclid=2'), 'https://exemplo.invalid/a');
  assert.equal(canonicalUrl(' https://exemplo.invalid/a '), 'https://exemplo.invalid/a');
  assert.equal(canonicalUrl('not a url'), null);
});

test('mesma vaga com URLs diferentes só no rastreio tem a mesma chave de deduplicação', () => {
  const a = toDb({ ...base, url: 'https://exemplo.invalid/v/1?utm_campaign=a' }), b = toDb({ ...base, url: 'https://exemplo.invalid/v/1/' });
  assert.equal(a.job.canonical_url, b.job.canonical_url);
  assert.equal(normalize('Analista de Marketing — Pleno'), 'analista de marketing pleno');
  assert.equal(normalize('Gestão de Relacionamento'), 'gestao de relacionamento');
});

test('fromDb usa a validação mais recente e a nota manual', () => {
  const row = { company: 'A', title: 'B', canonical_url: 'https://exemplo.invalid/1', work_mode: 'remoto', location: null };
  const back = fromDb(row, [], [
    { methodology_version: 'v1', score: 10, created_at: '2026-02-01', gates: {} },
    { methodology_version: 'manual-v1', score: 77, created_at: '2026-01-01', gates: { eliminatorios: 'Compatível' } },
  ], [
    { status: 'nao_confirmada', checked_at: '2026-01-01T00:00:00Z', evidence: null },
    { status: 'encerrada', checked_at: '2026-03-01T00:00:00Z', evidence: 'fechada' },
  ]);
  assert.equal(back.score, 77); assert.equal(back.gate, 'Compatível');
  assert.equal(back.valid, 'Encerrada'); assert.equal(back.status, 'Radar');
});
