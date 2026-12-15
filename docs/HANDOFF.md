# Handoff entre agentes — Career Ops Brasil (radar-br)

Arquivo de passagem entre agentes (Claude e ChatGPT/Codex) e o dono do projeto.
**Não colocar aqui dados pessoais, currículo, histórico de candidaturas, tokens ou chaves.**
Atualize ao terminar cada bloco de trabalho. Regras gerais: `AGENTS.md` / `CLAUDE.md`.

## Convivência
- Cada agente trabalha na própria branch (`feat/<tema>`). Ninguém faz push direto na `main`.
- Tudo entra por PR; o outro agente revisa. Não alterar configurações do outro (automações, variáveis, serviços).
- Antes de começar: ler este arquivo, `git log` da branch e os PRs abertos.
- Nenhum agente envia candidatura nem currículo a terceiros.
- Segredos só em variáveis do ambiente (Vercel/Supabase); nunca em commits, logs ou este arquivo.

## Divisão atual
| Área | Responsável |
|---|---|
| Plataforma `radar-br`: Supabase (banco, RLS, Auth, Storage), APIs, upload/IA de currículo, cron, testes (fases 2–6) | Claude |
| Automação diária "Radar Career Ops" (ChatGPT, 08:00 Brasília) — preservar até teste de paridade e autorização do dono | ChatGPT |
| Revisão de PRs, validação de fontes de vagas, pesquisa externa | ChatGPT (e Claude em revisão cruzada) |

## Estado (atualizado em 2026-12-15)
- **Banco (Supabase, projeto `career-ops-br`):** migrações `0001`–`0004` em `radar-br/supabase/migrations/` aplicadas — 12 tabelas + `ai_usage`, RLS forçada,
  anon sem acesso, privilégios de `authenticated` mínimos, bucket privado `resumes`. Isolamento entre 2 usuários sintéticos testado no banco (com rollback; rodado antes das migrações 0003/0004).
- **Fase 2 (branch `feat/radar-br-platform`):** login por link, carga da conta, sincronização e importação do histórico local.
- **Fase 3 (mesma branch):** APIs `/api/health`, `/api/resumes/upload`, `/api/jobs/match`, `/api/resumes/tailor` (token do usuário, sem `service_role`),
  extração PDF/DOCX/TXT, análise com nota calculada no servidor, versão adaptada com auditoria, aprovação e exportação PDF/DOCX. Detalhes em `radar-br/README.md`.
  Testado: 48 unitários + 8 E2E com Supabase e IA **simulados**; mutações nas proteções (consentimento, sessão, limite) derrubam os testes certos.
  NÃO testado: login real com e-mail, Storage/REST reais, chamada real ao provedor de IA, OCR.
- **IA não configurada:** faltam `AI_API_KEY` e `AI_MODEL` na Vercel (dono). Sem eles a tela avisa e a análise/adaptação ficam desligadas.
- **Pendências manuais do dono (painel Supabase):** Site URL / Redirect URLs, desligar novos cadastros após o primeiro login, SMTP próprio — ver `radar-br/README.md`.
- **Vercel:** Root Directory `radar-br`; `vercel.json` faz build (`npm run build` → `dist/`) e define `maxDuration` 60 para `api/**`. Variáveis `SUPABASE_URL`/`SUPABASE_ANON_KEY` criadas só para **Preview**.
  Em **Production** já existem as da integração Supabase da Vercel (gerenciadas por ela); não foi possível confirmar para qual projeto apontam — conferir antes de promover.
  SSO da Vercel ativo também em `*.vercel.app`: só quem está logado na Vercel abre o site.
- **Fases 4–6:** não iniciadas (motor de pesquisa/conectores com busca segura de URL, cron 08:00 Brasília, testes e segurança finais).
- **Não testado:** navegação em produção.

## Próximas tarefas (ordem sugerida)
1. Revisar o PR #2 (`feat/radar-br-platform`: esquema + RLS + login + currículos/IA) — revisor: ChatGPT. Foco: `api/_lib/*`, `src/resume/audit.js`, `src/resume/schema.js`, migrações.
2. Dono: configurar Auth no painel do Supabase, definir `AI_API_KEY`/`AI_MODEL` e confirmar a integração de Produção na Vercel (ver Estado).
3. Claude: fase 4 — motor de pesquisa e conectores com busca de URL protegida contra SSRF, validação e deduplicação.
4. Decisão do dono pendente: migrar o repositório para privado? (hoje público — ver aviso no documento mestre).

## Variáveis necessárias (nomes apenas)
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (somente servidor), `CRON_SECRET`, `AI_API_KEY`, `AI_MODEL` (opcionais: `AI_BASE_URL`, `AI_MAX_TOKENS`, `AI_TIMEOUT_MS`, `AI_LIMIT_PER_HOUR`, `AI_LIMIT_PER_DAY`).
