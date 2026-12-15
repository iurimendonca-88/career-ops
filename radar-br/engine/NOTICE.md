# engine/ — código do upstream

Os arquivos em `providers/` (exceto `_http.mjs` e `_profile-keywords.mjs`) e `lib/board-truncation.mjs` são **cópias sem alteração**
do projeto [career-ops](https://github.com/career-ops-hq/career-ops) (MIT, © 2026 Santiago Fernández de Valderrama; ver `LICENSE` na raiz do repositório).
Foram copiados da versão 1.40.0 por `npm run engine:sync`; `npm run engine:check` falha se divergirem do original em `../`.

`providers/_http.mjs` e `providers/_profile-keywords.mjs` são adaptadores **nossos**: trocam o transporte HTTP do upstream
(cache em disco, DNS global, Playwright) por `api/_lib/net.js`, que bloqueia SSRF, e removem a leitura do perfil local.
