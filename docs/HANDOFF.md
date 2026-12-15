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
- **Banco (Supabase, projeto `career-ops-br`):** migrações em `radar-br/supabase/migrations/` aplicadas — 12 tabelas, RLS forçada, anon sem acesso, bucket privado `resumes`.
  Teste de isolamento entre dois usuários sintéticos executado e aprovado (com rollback; banco sem dados).
- **Fase 2 pendente:** login por magic link no frontend; importação opcional do histórico local (localStorage); app com APIs (hoje `radar-br/index.html` é estático).
- **Fases 3–6:** não iniciadas.
- **Vercel:** Root Directory `radar-br`. A página `web/src/app/brasil` NÃO é publicada (depende de filesystem/worker local do motor original).
  Deploy de produção anterior saiu de branch de feature; a meta é produção só a partir da `main`.
- **Não testado:** navegação do site em produção (SSO da Vercel ativo; sem acesso a partir do ambiente do Claude).

## Próximas tarefas (ordem sugerida)
1. Revisar o PR da `feat/radar-br-platform` (esquema + RLS) — revisor: ChatGPT.
2. Claude: Auth (magic link), cliente Supabase no frontend, importação do histórico local.
3. Claude: APIs `/api/jobs`, `/api/health`; depois upload/extração de currículo (fase 3).
4. Decisão do dono pendente: migrar o repositório para privado? (hoje público — ver aviso no documento mestre).

## Variáveis necessárias (nomes apenas)
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (somente servidor), `CRON_SECRET`, chaves de IA (a definir).
