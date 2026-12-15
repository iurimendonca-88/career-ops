// Build estático: empacota src/main.js, copia index.html e gera config.js a partir do ambiente.
import { build } from 'esbuild';
import { rm, mkdir, cp, writeFile } from 'node:fs/promises';

const url = (process.env.SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_ANON_KEY || '').trim();

function isServiceRole(k) {
  const p = k.split('.')[1];
  if (!p) return false;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString()).role === 'service_role'; } catch { return false; }
}
if (key && (isServiceRole(key) || key.startsWith('sb_secret_'))) {
  console.error('ERRO: chave secreta detectada em SUPABASE_ANON_KEY. Use apenas a chave publicável/anon.');
  process.exit(1);
}
const urlOk = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url);
if (url && !urlOk) { console.error('ERRO: SUPABASE_URL inválida.'); process.exit(1); }
const enabled = urlOk && key;
if (!enabled) console.warn('AVISO: Supabase não configurado; o app funcionará só em modo local.');

await rm('dist', { recursive: true, force: true });
await mkdir('dist');
await build({ entryPoints: { app: 'src/main.js' }, bundle: true, minify: true, format: 'esm', splitting: true, target: 'es2020', outdir: 'dist', chunkNames: 'chunks/[name]-[hash]', logLevel: 'info' });
await cp('index.html', 'dist/index.html');
await writeFile('dist/config.js', 'window.__CO_CONFIG=' + JSON.stringify(enabled ? { url, key } : {}) + ';\n');
console.log('Build concluído em dist/ (' + (enabled ? 'com' : 'sem') + ' Supabase).');
