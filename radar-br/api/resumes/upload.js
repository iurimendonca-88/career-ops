import { route, send, readBody, HttpError, realDeps } from '../_lib/http.js';
import { authenticate } from '../_lib/auth.js';
import { sniff, extractText, MAX_BYTES, TYPES } from '../_lib/extract.js';
import { audit } from '../_lib/inputs.js';

// O navegador envia o arquivo direto ao Storage privado (pasta = id do usuário). Aqui só registramos e extraímos o texto.
export const makeHandler = deps => route(['POST'], async (req, res) => {
  const { sb, user } = await authenticate(req, deps);
  const body = await readBody(req, 5000);
  const m = new RegExp(`^${user.id}/[0-9a-f-]{36}\\.(pdf|docx|txt)$`, 'i').exec(String(body.path || ''));
  if (!m) throw new HttpError(403, 'forbidden_path', 'Caminho de arquivo inválido para esta conta.');
  const ext = m[1].toLowerCase();
  const filename = String(body.filename || 'curriculo.' + ext).replace(/[\u0000-\u001F\u007F/\\]/g, '').slice(0, 120) || 'curriculo.' + ext;

  const dl = await sb.storage.from('resumes').download(body.path);
  if (dl.error || !dl.data) throw new HttpError(404, 'file_not_found', 'Arquivo não encontrado no armazenamento.');
  const bytes = new Uint8Array(await dl.data.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new HttpError(413, 'bad_size', 'O arquivo deve ter entre 1 byte e 10 MB.');
  if (!sniff(bytes, ext)) throw new HttpError(415, 'type_mismatch', 'O conteúdo do arquivo não corresponde ao tipo informado.');

  const { text, warnings } = await extractText(bytes, ext);
  const ins = await sb.from('resumes').insert({
    user_id: user.id, original_filename: filename, storage_path: body.path, mime_type: TYPES[ext], size_bytes: bytes.length, extracted_text: text,
  }).select('id').single();
  if (ins.error) throw new HttpError(ins.error.code === '23505' ? 409 : 503, ins.error.code === '23505' ? 'already_registered' : 'db_error', ins.error.code === '23505' ? 'Este arquivo já foi registrado.' : 'Não foi possível registrar o currículo.');
  await audit(sb, user, 'resume', ins.data.id, 'upload', { type: ext, bytes: bytes.length, chars: text.length });
  send(res, 201, { id: ins.data.id, text, chars: text.length, warnings });
});
export default async (req, res) => makeHandler(await realDeps())(req, res);
