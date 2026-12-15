# radar-br — Career Ops Brasil (interface)

Interface estática em português (um `index.html`) com login opcional por link no e-mail e sincronização
das vagas com o Supabase. Sem conta, tudo continua no `localStorage` do navegador (modo local).
Nenhuma candidatura é enviada automaticamente.

## Como funciona
- **Modo local:** igual à versão anterior; nada sai do navegador.
- **Logado:** as vagas vêm da conta (tabelas `jobs`, `applications`, `matches`, `job_validations`) e cada
  alteração é gravada na conta. O `localStorage` deixa de ser sobrescrito enquanto há sessão; ao sair, os dados locais voltam.
- **Importar histórico local:** ao entrar, se houver vagas locais que não estão na conta, aparece o botão de envio
  (com confirmação). Os dados locais não são apagados. A deduplicação usa a URL canônica (sem `utm_*`, hash e barra final).
- **Currículos (logado):** painel próprio — ver "Currículos e IA" abaixo. Sem conta, só o editor local simples.
- **Ainda local (não vai à conta):** histórico de alterações da tela.
- **Limite atual:** até 1000 vagas por carga (limite padrão da API).

## Build e variáveis
`npm ci && npm run build` gera `dist/` (app empacotado + `config.js`).

| Variável | Uso | Observação |
|---|---|---|
| `SUPABASE_URL` | URL do projeto | `https://<ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | chave publicável/anon | pública por desenho; o build **falha** se detectar `service_role`/`sb_secret_` |
| `AI_API_KEY` | chave do provedor de IA (**só servidor**) | definir no painel da Vercel; nunca em arquivo |
| `AI_MODEL` | modelo (ex.: id do catálogo do AI Gateway) | escolhido no servidor; custo é decisão sua |
| `AI_BASE_URL` | opcional, API compatível com `chat/completions` | padrão `https://ai-gateway.vercel.sh/v1` |
| `AI_MAX_TOKENS`, `AI_TIMEOUT_MS`, `AI_LIMIT_PER_HOUR`, `AI_LIMIT_PER_DAY` | opcionais | ver `.env.example` |

Sem as variáveis o build funciona e o app abre só em modo local. Veja `.env.example`.

## Currículos e IA (fase 3)
Fluxo: enviar PDF/DOCX/TXT → texto extraído no servidor → **você revisa e confirma o texto-base** → analisar aderência a uma vaga
cadastrada (ou descrição colada) → gerar versão adaptada → conferir o diff e os avisos da auditoria → **aprovar** → baixar PDF/DOCX.
- O arquivo vai do navegador direto ao Storage privado (`resumes/<seu id>/...`); o servidor o lê com o **seu** token (RLS aplica; `service_role` nunca é usado).
- Nada é enviado à IA sem marcar o consentimento na tela. Vaga e currículo são tratados como dado não confiável (delimitados no prompt; saída em JSON validado por esquema).
- A nota é calculada no servidor com pesos fixos (técnica 40, experiência 25, senioridade 15, contexto 10, remuneração 10). Requisitos eliminatórios
  (geografia, inglês avançado, gestão de pessoas) ficam separados e prevalecem. Evidências da IA que não aparecem literalmente no currículo/vaga não pontuam e rebaixam a confiança.
- A versão adaptada passa por auditoria (números, datas, termos e contatos novos em relação ao original). Itens não verificados exigem confirmação explícita; exportar só depois de aprovar, sem edição posterior.
- Endpoints (todos exigem `Authorization: Bearer <jwt>`): `GET /api/health`, `POST /api/resumes/upload`, `POST /api/jobs/match`, `POST /api/resumes/tailor`.
- Limite por usuário: `AI_LIMIT_PER_HOUR` (20) e `AI_LIMIT_PER_DAY` (80), registrados em `ai_usage`.
- **Sem `AI_API_KEY`/`AI_MODEL` a IA fica desligada** (a tela avisa; o upload e a revisão continuam funcionando).
- Limitações: sem OCR (PDF escaneado gera aviso e texto vazio); a descrição da vaga não é buscada por URL (cole o texto; busca segura por URL vem na fase 4).

## Banco
Migrações versionadas em `supabase/migrations/` (sem dados pessoais). RLS forçada por `user_id`, acesso anônimo revogado,
bucket privado `resumes`. Chave `service_role` nunca vai ao frontend.

## Configuração manual no painel do Supabase (não automatizável por aqui)
1. **Authentication → URL Configuration:** definir *Site URL* como o domínio de produção e incluir em *Redirect URLs* os domínios
   que usará (produção e, se quiser testar, as prévias). Sem isso o link do e-mail volta para `localhost`.
2. Entrar uma vez para criar sua conta e, depois, **desativar novos cadastros** (Authentication → Sign In / Providers →
   *Allow new users to sign up* desligado). O app usa `shouldCreateUser: true`, então qualquer pessoa com o endereço poderia criar uma conta (isolada, mas consome cota de e-mails).
3. O envio de e-mail padrão do Supabase tem limite baixo por hora; para uso contínuo, configurar SMTP próprio.

## Testes
- `npm test` — 48 unitários com dados sintéticos: mapeamento local ↔ banco, pipeline de currículo (diff, auditoria, pontuação, evidências, PDF/DOCX relidos) e APIs com Supabase e IA simulados (consentimento, sessão, limites, isolamento).
- `npm run e2e` — 8 cenários no navegador (Playwright/Chromium) com a API do Supabase **simulada**; não faz chamadas reais.
- Não coberto: login real com e-mail, Storage real, chamada real ao provedor de IA, políticas RLS via API HTTP (o isolamento foi testado direto no banco), OCR.

## Segurança
`vercel.json` define CSP (`connect-src` só `self` e `*.supabase.co`), `nosniff`, `no-referrer` e `frame-ancestors 'none'`.
O CSP ainda permite `'unsafe-inline'` em scripts porque o app é um HTML com script embutido; remover isso exige extrair o script.
