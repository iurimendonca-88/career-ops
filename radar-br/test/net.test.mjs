import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vetUrl, resolvePublic, safeFetch, defaultTransport, NetError } from '../api/_lib/net.js';

const PUB = [{ address: '93.184.216.34', family: 4 }];
const code = async (p) => { try { await p; } catch (e) { return e.code || e.message; } return 'NO_ERROR'; };

test('vetUrl recusa esquemas, credenciais, portas, IPs literais e nomes locais', () => {
  const bad = [
    'http://vagas.example.com/', 'ftp://vagas.example.com/', 'file:///etc/passwd', 'javascript:alert(1)',
    'https://user:pw@vagas.example.com/', 'https://vagas.example.com:8443/', 'https://127.0.0.1/', 'https://[::1]/',
    'https://169.254.169.254/latest/meta-data/', 'https://2130706433/', 'https://0x7f000001/', 'https://0177.0.0.1/',
    'https://localhost/', 'https://intranet/', 'https://srv.internal/', 'https://metadata.google.internal/', 'https://x.local/',
    'https://[::ffff:127.0.0.1]/', 'not a url', '',
  ];
  for (const u of bad) assert.throws(() => vetUrl(u), (e) => e.code === 'blocked_url', u);
  assert.equal(vetUrl('https://Vagas.Example.com./a?b=1#frag').toString(), 'https://vagas.example.com./a?b=1');
});

test('resolvePublic exige que TODOS os endereços sejam públicos', async () => {
  assert.deepEqual(await resolvePublic('a.example.com', async () => PUB), { address: '93.184.216.34', family: 4 });
  const mixed = async () => [...PUB, { address: '10.0.0.5', family: 4 }];
  assert.equal(await code(resolvePublic('a.example.com', mixed)), 'blocked_address');
  for (const ip of ['127.0.0.1', '169.254.169.254', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a9fe:a9fe'])
    assert.equal(await code(resolvePublic('a.example.com', async () => [{ address: ip, family: ip.includes(':') ? 6 : 4 }])), 'blocked_address', ip);
  assert.equal(await code(resolvePublic('a.example.com', async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); })), 'dns_failed');
  assert.equal(await code(resolvePublic('a.example.com', async () => [])), 'dns_failed');
});

test('safeFetch fixa a conexão no endereço validado e sempre usa o nome como Host', async () => {
  let seen;
  const transport = async (p) => { seen = p; return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"ok":1}') }; };
  const r = await safeFetch('https://vagas.example.com/api?x=1', { headers: { 'X-Tenant': 'acme', Cookie: 'a=b', Authorization: 'Bearer z', Host: 'evil.test' } }, { lookup: async () => PUB, transport });
  assert.equal(r.ok, true); assert.equal(r.text, '{"ok":1}');
  assert.equal(seen.address, '93.184.216.34');
  assert.equal(seen.url.hostname, 'vagas.example.com');
  assert.equal(seen.headers['x-tenant'], 'acme');
  assert.equal(seen.headers.cookie, undefined); assert.equal(seen.headers.authorization, undefined); assert.equal(seen.headers.host, undefined);
  assert.equal(seen.headers['accept-encoding'], 'identity');
});

test('redirecionamentos: cada salto é revalidado (privado, http, porta, loop, limite)', async () => {
  const hop = (loc, status = 302) => async () => ({ status, headers: { location: loc }, body: Buffer.alloc(0) });
  const lk = async (h) => (h === 'interno.example.com' ? [{ address: '10.1.2.3', family: 4 }] : PUB);
  for (const [loc, want] of [
    ['https://interno.example.com/x', 'blocked_address'], ['http://vagas.example.com/x', 'blocked_url'],
    ['https://vagas.example.com:9000/x', 'blocked_url'], ['https://169.254.169.254/', 'blocked_url'], ['https://127.0.0.1/', 'blocked_url'],
  ]) assert.equal(await code(safeFetch('https://vagas.example.com/', {}, { lookup: lk, transport: hop(loc) })), want, loc);
  assert.equal(await code(safeFetch('https://vagas.example.com/', {}, { lookup: lk, transport: hop('/loop') })), 'too_many_redirects');
  assert.equal(await code(safeFetch('https://vagas.example.com/', { redirect: 'error' }, { lookup: lk, transport: hop('/ok') })), 'redirect_refused');
  let n = 0;
  const ok = async () => (n++ === 0 ? { status: 301, headers: { location: '/novo' }, body: Buffer.alloc(0) } : { status: 200, headers: {}, body: Buffer.from('fim') });
  const r = await safeFetch('https://vagas.example.com/', {}, { lookup: lk, transport: ok });
  assert.equal(r.text, 'fim'); assert.equal(r.url, 'https://vagas.example.com/novo'); assert.equal(r.redirects, 1);
});

test('DNS rebinding: o endereço do nome é validado a cada salto, não só no primeiro', async () => {
  let calls = 0;
  const lk = async () => (calls++ === 0 ? PUB : [{ address: '127.0.0.1', family: 4 }]);
  let n = 0;
  const tr = async () => (n++ === 0 ? { status: 302, headers: { location: '/b' }, body: Buffer.alloc(0) } : { status: 200, headers: {}, body: Buffer.from('x') });
  assert.equal(await code(safeFetch('https://vagas.example.com/', {}, { lookup: lk, transport: tr })), 'blocked_address');
});

test('só GET/HEAD; tipo de conteúdo esperado; charset windows-1252', async () => {
  assert.equal(await code(safeFetch('https://vagas.example.com/', { method: 'POST' }, { lookup: async () => PUB })), 'blocked_url');
  const html = async () => ({ status: 200, headers: { 'content-type': 'application/pdf' }, body: Buffer.from('x') });
  assert.equal(await code(safeFetch('https://vagas.example.com/', { accept: /text\/html/ }, { lookup: async () => PUB, transport: html })), 'bad_content_type');
  const lat = async () => ({ status: 200, headers: { 'content-type': 'text/html; charset=iso-8859-1' }, body: Buffer.from([0x53, 0xe3, 0x6f]) });
  assert.equal((await safeFetch('https://vagas.example.com/', {}, { lookup: async () => PUB, transport: lat })).text, 'São');
  const r403 = async () => ({ status: 403, headers: {}, body: Buffer.from('no') });
  const r = await safeFetch('https://vagas.example.com/', {}, { lookup: async () => PUB, transport: r403 });
  assert.equal(r.ok, false); assert.equal(r.status, 403);
});

// Transporte real contra um servidor HTTPS local (certificado autoassinado só no teste).
test('transporte real: corpo cortado no limite, timeout e conexão fixada no endereço dado', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'net-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=vagas.example.com', '-addext', 'subjectAltName=DNS:vagas.example.com'], { stdio: 'ignore' });
  const cert = readFileSync(join(dir, 'c.pem')), key = readFileSync(join(dir, 'k.pem'));
  let hostSeen = '';
  const srv = https.createServer({ cert, key }, (req, res) => {
    hostSeen = req.headers.host;
    if (req.url === '/big') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('a'.repeat(5000)); }
    else if (req.url === '/slow') { /* nunca responde */ }
    else { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"a":1}'); }
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const port = srv.address().port, tlsOptions = { ca: cert, port };
  const transport = (p) => defaultTransport({ ...p, address: '127.0.0.1', family: 4 }); // simula "endereço validado"
  const deps = { lookup: async () => PUB, transport, tlsOptions };
  const ok = await safeFetch('https://vagas.example.com/x', {}, deps);
  assert.equal(ok.text, '{"a":1}'); assert.match(hostSeen, /^vagas\.example\.com/);
  assert.equal(await code(safeFetch('https://vagas.example.com/big', { maxBytes: 1024 }, deps)), 'too_large');
  assert.equal(await code(safeFetch('https://vagas.example.com/slow', { timeoutMs: 600 }, deps)), 'timeout');
  // certificado de outro nome é recusado (a verificação continua pelo nome, não pelo IP)
  assert.equal(await code(safeFetch('https://outro.example.com/x', {}, deps)), 'network');
});
