const { createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { LIMITS } = require('../knowledge/contracts');
const { isPathAllowedByPolicy } = require('./workspacePolicy');
const { slugify } = require('../wikiStore');

const kbRegistrationTool = {
  type: 'function',
  name: 'kb_register_file',
  description: 'Register a prepared Markdown document or a PA KB backup ZIP in the local Private Archive KB. '
    + 'Use only when the user asks to add, save or restore documents to the KB. For a source folder request, first use your workspace tools and model to prepare Markdown files, then call this tool for each prepared document. '
    + 'Reuse the same prepared file path or wiki_path when repeating a registration. An existing document at the same Wiki path is kept. A ZIP uses its manifest paths. '
    + 'Use reviewed reference material. Only include prevention, detection, and remediation material when preparing security references. '
    + 'The tool returns counts and queues eligible Wiki documents for search.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Workspace-relative or absolute path inside the local workspace to a prepared .md, .markdown or PA KB backup .zip file.' },
      wiki_path: { type: 'string', description: 'Optional Markdown destination such as wiki/operations/guide.md. Omit for ZIP.' }
    },
    required: ['path'],
    additionalProperties: false
  }
};

function kbRegistrationIntent(value) {
  // Use only user-entered text. A quoted prompt or fenced sample is data.
  const text = String(value || '').normalize('NFKC')
    .replace(/```[\s\S]*?```|"[^"\r\n]*"|“[^”\r\n]*”|(?<![\p{L}\p{N}])'[^'\r\n]*'|‘[^’\r\n]*’/gu, ' ')
    .trim();
  const refusal = /(?:(?:등록|저장|추가|복원)\s*(?:하\s*)?|넣)\s*(?:지\s*(?:마|말|않)|(?:은|는|을)?\s*금지)/.test(text)
    || /\b(?:do\s+not|don['’]t|never)\s+(?:register|import|restore|save|add|put|ingest)\b|\b(?:register|import|restore|save|add|put|ingest)\s+(?:no|nothing)\b/i.test(text);
  if (refusal) return 'forbidden';
  const koreanDestination = /(?:\b(?:kb|wiki)|지식\s*베이스|위키)\s*(?:에(?:다가)?|(?:으)?로)/i;
  const englishDestination = /\b(?:to|into|in)\s+(?:(?:the|my|our|pa['’]s|private\s+archive['’]s)\s+)?(?:kb|wiki|knowledge\s+base)(?![.][\p{L}\p{N}])\b/iu;
  const qualified = /(?:설명|번역|예시|방법|계획|승인|허락|하기\s*전에|한\s*뒤에|한\s*후에)|\b(?:explain|translate|example|plan|how\s+to|before|after|until|confirm|approval|approve|unless|only\s+if)\b/i.test(text);
  const koreanRequest = /(?:(?:등록|저장|추가|복원)(?:\s*좀)?\s*(?:해\s*(?:줘|주(?:세요|십시오)|라)|하(?:라|세요|십시오))|(?:넣어|가져와)\s*(?:줘|주(?:세요|십시오)|라))[.!]?$/.test(text);
  const englishRequest = /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:(?:register|import|restore|save|add|put|ingest)\b|(?:take|read|use)\b[^\n]*?\s+and\s+(?:register|import|restore|save|add|put|ingest)\b)/i.test(text);
  if (!qualified && (koreanDestination.test(text) && koreanRequest || englishDestination.test(text) && englishRequest)) return 'requested';
  return koreanDestination.test(text) || englishDestination.test(text) ? 'possible' : 'unclear';
}

function requireWorkspacePath(root, file, policy) {
  const relative = path.relative(root, file);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('kb_file_outside_workspace');
  }
  if (!isPathAllowedByPolicy(root, relative, policy, 'read')) throw new Error('kb_file_outside_workspace');
}

function markdownDestination(value, file) {
  if (value === undefined || value === '') {
    const stem = slugify(path.basename(file, path.extname(file)));
    const id = createHash('sha256').update(process.platform === 'win32' ? file.toLowerCase() : file).digest('hex').slice(0, 12);
    return `wiki/imported/${stem}-${id}.md`;
  }
  if (typeof value !== 'string' || value.length > 1024 || !/^wiki\/[^\x00-\x1f\\:*?"<>|]+\.md$/.test(value)
      || value.split('/').some((part) => !part || part === '.' || part === '..' || part !== part.trim())) {
    throw new Error('kb_registration_wiki_path');
  }
  return value;
}

async function* readPreparedFile(handle, maxBytes, digest, signal) {
  const stream = handle.createReadStream({ autoClose: false, signal });
  let size = 0;
  for await (const chunk of stream) {
    signal.throwIfAborted();
    size += chunk.length;
    if (size > maxBytes) throw new Error('kb_registration_file_too_large');
    digest.update(chunk);
    yield chunk;
  }
}

async function registerKbFile({ args, context, signal, approve, writeMarkdown, restoreZip }) {
  signal.throwIfAborted();
  if (!args || typeof args !== 'object' || Array.isArray(args) || typeof args.path !== 'string'
      || !args.path.trim() || args.path.length > 4096 || /[\x00-\x1f]/.test(args.path)
      || Object.keys(args).some((key) => !['path', 'wiki_path'].includes(key))) {
    throw new Error('kb_registration_invalid_arguments');
  }
  const root = path.resolve(context.workspaceRoot);
  const requestedPath = path.resolve(root, args.path.trim());
  requireWorkspacePath(root, requestedPath, context.policy);
  const file = await fs.realpath(requestedPath);
  requireWorkspacePath(await fs.realpath(root), file, context.policy);
  const ext = path.extname(file).toLowerCase();
  const stat = await fs.stat(file);
  if (!stat.isFile() || !['.md', '.markdown', '.zip'].includes(ext)) throw new Error('kb_registration_file_type');
  const archive = ext === '.zip';
  if (archive && args.wiki_path !== undefined && args.wiki_path !== '') throw new Error('kb_registration_archive_paths');
  const wikiPath = archive ? '' : markdownDestination(args.wiki_path, file);
  const maxBytes = archive ? LIMITS.expandedBytes : LIMITS.textBytes;
  if (stat.size > maxBytes) throw new Error('kb_registration_file_too_large');
  let stage, zipPath;
  try {
    const digest = createHash('sha256');
    const chunks: Buffer[] = [];
    const handle = await fs.open(file, 'r');
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) throw new Error('kb_registration_file_changed');
      if (opened.size > maxBytes) throw new Error('kb_registration_file_too_large');
      if (archive) {
        stage = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-kb-import-'));
        zipPath = path.join(stage, path.basename(file));
        await pipeline(readPreparedFile(handle, maxBytes, digest, signal), createWriteStream(zipPath, { flags: 'wx', mode: 0o600 }), { signal });
      } else {
        for await (const chunk of readPreparedFile(handle, maxBytes, digest, signal)) chunks.push(chunk);
      }
    } finally { await handle.close(); }
    signal.throwIfAborted();
    const sha256 = digest.digest('hex');
    if (archive) {
      await approve({ path: file, sha256 });
      signal.throwIfAborted();
      return await restoreZip({ zipPath, expectedArchiveHash: sha256, signal });
    }
    let bodyMarkdown;
    try { bodyMarkdown = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); }
    catch { throw new Error('kb_registration_invalid_utf8'); }
    if (!bodyMarkdown.trim()) throw new Error('kb_registration_empty_markdown');
    await approve({ path: file, wikiPath, sha256 });
    signal.throwIfAborted();
    return writeMarkdown({ path: wikiPath, bodyMarkdown, sourceUri: pathToFileURL(file).href });
  } finally {
    // A cleanup error must not turn a committed import into a failed receipt.
    if (zipPath) await fs.unlink(zipPath).catch(() => {});
    if (stage) await fs.rmdir(stage).catch(() => {});
  }
}

module.exports = { kbRegistrationTool, kbRegistrationIntent, registerKbFile };
