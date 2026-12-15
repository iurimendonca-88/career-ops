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
- **Ainda local (não vai à conta):** histórico de alterações da tela, currículo base e versões de currículo (fase 3).
- **Limite atual:** até 1000 vagas por carga (limite padrão da API).

## Build e variáveis
`npm ci && npm run build` gera `dist/` (app empacotado + `config.js`).

| Variável | Uso | Observação |
|---|---|---|
| `SUPABASE_URL` | URL do projeto | `https://<ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | chave publicável/anon | pública por desenho; o build **falha** se detectar `service_role`/`sb_secret_` |

Sem as variáveis o build funciona e o app abre só em modo local. Veja `.env.example`.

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
- `npm test` — unitários do mapeamento local ↔ banco (`test/mapping.test.mjs`).
- `npm run e2e` — navegador (Playwright/Chromium) com a API do Supabase **simulada**; não faz chamadas reais.
- Não coberto: login real com e-mail, Storage real, políticas RLS via API HTTP (o isolamento foi testado direto no banco).

## Segurança
`vercel.json` define CSP (`connect-src` só `self` e `*.supabase.co`), `nosniff`, `no-referrer` e `frame-ancestors 'none'`.
O CSP ainda permite `'unsafe-inline'` em scripts porque o app é um HTML com script embutido; remover isso exige extrair o script.
