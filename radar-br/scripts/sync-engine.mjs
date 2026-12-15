// Copia, sem alterações, os módulos do motor upstream (career-ops, MIT) que o radar usa.
// Uso: node scripts/sync-engine.mjs [--check]
//   --check  só compara (falha se a cópia local divergir do original em ../)
// Os arquivos _http.mjs e _profile-keywords.mjs de engine/providers/ são adaptadores NOSSOS (não vêm do upstream).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const upstream = join(root, '..');
export const VENDORED = [
  'providers/gupy.mjs', 'providers/inhire.mjs', 'providers/greenhouse.mjs', 'providers/lever.mjs', 'providers/ashby.mjs',
  'providers/_config-utils.mjs', 'providers/_department-team.mjs', 'providers/_employment-type.mjs',
  'providers/_html-entities.mjs', 'providers/_html-entity-table.mjs', 'providers/_html-to-text.mjs',
  'providers/_ids.mjs', 'providers/_safe-url.mjs', 'providers/_workplace-type.mjs', 'providers/_ip-guard.mjs',
  'lib/board-truncation.mjs',
];
const check = process.argv.includes('--check');
if (!existsSync(join(upstream, 'providers'))) { console.log('upstream não encontrado em ../ — nada a comparar'); process.exit(check ? 0 : 1); }
let bad = 0;
for (const f of VENDORED) {
  const src = readFileSync(join(upstream, f)), dst = join(root, 'engine', f);
  if (check) {
    if (!existsSync(dst) || !readFileSync(dst).equals(src)) { console.error('diverge:', f); bad++; }
  } else { mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, src); }
}
if (check) { console.log(bad ? `${bad} arquivo(s) divergem` : `engine/ idêntico ao upstream (${VENDORED.length} arquivos)`); process.exit(bad ? 1 : 0); }
console.log(`copiados ${VENDORED.length} arquivos para engine/`);
