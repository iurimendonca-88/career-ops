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
- **Banco (Supabase, projeto `career-ops-br`):** migrações `0001`–`0003` em `radar-br/supabase/migrations/` aplicadas — 12 tabelas, RLS forçada,
  anon sem acesso, privilégios de `authenticated` mínimos, bucket privado `resumes`. Isolamento entre 2 usuários sintéticos testado no banco (com rollback).
- **Frontend (branch `feat/radar-br-platform`):** login por link, carga da conta, sincronização e importação do histórico local implementados.
  Testado: 11 unitários + 5 cenários E2E com Supabase **simulado**. NÃO testado: login real com e-mail, leitura/escrita reais via API.
- **Pendências manuais do dono (painel Supabase):** Site URL / Redirect URLs, desligar novos cadastros após o primeiro login, SMTP próprio — ver `radar-br/README.md`.
- **Vercel:** Root Directory `radar-br`; `vercel.json` agora faz build (`npm run build` → `dist/`). Variáveis `SUPABASE_URL`/`SUPABASE_ANON_KEY` criadas só para **Preview**.
  Em **Production** já existem as da integração Supabase da Vercel (gerenciadas por ela); não foi possível confirmar para qual projeto apontam — conferir antes de promover.
  SSO da Vercel ativo também em `*.vercel.app`: só quem está logado na Vercel abre o site.
- **Fases 3–6:** não iniciadas (upload/IA de currículo, motor de pesquisa, cron, testes finais).
- **Não testado:** navegação em produção.

## Próximas tarefas (ordem sugerida)
1. Revisar o PR da `feat/radar-br-platform` (esquema + RLS) — revisor: ChatGPT.
2. Dono: configurar Auth no painel do Supabase e confirmar a integração de Produção na Vercel (ver Estado).
3. Claude: APIs servidor (`/api/health`, etc.) e upload/extração de currículo (fase 3).
4. Decisão do dono pendente: migrar o repositório para privado? (hoje público — ver aviso no documento mestre).

## Variáveis necessárias (nomes apenas)
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (somente servidor), `CRON_SECRET`, chaves de IA (a definir).
