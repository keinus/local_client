const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CHAT_ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024;
const CHAT_ATTACHMENT_THUMBNAIL_MAX_CHARS = 512 * 1024;
const CHAT_ATTACHMENT_PREVIEW_MAX_CHARS = 2000;
const CHAT_ATTACHMENT_MIME_TO_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
});
const CHAT_TEXT_MIME_TYPES = new Set([
  'application/javascript',
  'application/json',
  'application/sql',
  'application/toml',
  'application/typescript',
  'application/xml',
  'application/x-httpd-php',
  'application/x-javascript',
  'application/x-sh',
  'application/x-yaml',
  'text/css',
  'text/csv',
  'text/html',
  'text/javascript',
  'text/markdown',
  'text/plain',
  'text/tab-separated-values',
  'text/xml',
  'text/yaml'
]);
const CHAT_TEXT_EXTENSIONS = new Set([
  '.bat',
  '.c',
  '.cfg',
  '.conf',
  '.cpp',
  '.cs',
  '.css',
  '.csv',
  '.env',
  '.go',
  '.h',
  '.hpp',
  '.htm',
  '.html',
  '.ini',
  '.java',
  '.js',
  '.json',
  '.jsonl',
  '.jsx',
  '.log',
  '.markdown',
  '.md',
  '.php',
  '.ps1',
  '.py',
  '.rb',
  '.rs',
  '.sh',
  '.sql',
  '.toml',
  '.ts',
  '.tsx',
  '.tsv',
  '.txt',
  '.xml',
  '.yaml',
  '.yml'
]);

function normalizeImageMime(value) {
  const mime = String(value || '').trim().toLowerCase();
  if (mime === 'image/jpg') return 'image/jpeg';
  return CHAT_ATTACHMENT_MIME_TO_EXT[mime] ? mime : '';
}

function normalizeTextMime(value, name = '') {
  const mime = String(value || '').trim().toLowerCase();
  if (mime.startsWith('text/')) return mime;
  if (CHAT_TEXT_MIME_TYPES.has(mime)) return mime;
  const ext = path.extname(String(name || '').trim()).toLowerCase();
  if (CHAT_TEXT_EXTENSIONS.has(ext)) {
    if (ext === '.css') return 'text/css';
    if (ext === '.csv') return 'text/csv';
    if (ext === '.htm' || ext === '.html') return 'text/html';
    if (ext === '.js' || ext === '.jsx') return 'text/javascript';
    if (ext === '.json' || ext === '.jsonl') return 'application/json';
    if (ext === '.md' || ext === '.markdown') return 'text/markdown';
    if (ext === '.ts' || ext === '.tsx') return 'application/typescript';
    if (ext === '.tsv') return 'text/tab-separated-values';
    if (ext === '.xml') return 'text/xml';
    if (ext === '.yaml' || ext === '.yml') return 'text/yaml';
    return 'text/plain';
  }
  return '';
}

function decodeImageDataUrl(dataUrl) {
  const text = String(dataUrl || '').trim();
  const match = /^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(text);
  if (!match) {
    throw new Error('invalid_attachment:data_url');
  }
  const mime = normalizeImageMime(match[1]);
  if (!mime) {
    throw new Error('invalid_attachment:mime');
  }
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) {
    throw new Error('invalid_attachment:empty');
  }
  if (buffer.length > CHAT_ATTACHMENT_MAX_BYTES) {
    throw new Error('invalid_attachment:too_large');
  }
  return { mime, buffer };
}

function safeAttachmentName(value) {
  const name = String(value || 'attachment').trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
  return name.slice(0, 160) || 'attachment';
}

function safePositiveInt(value, max = 100000) {
  const n = Number(value || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), max);
}

function sanitizeThumbnailDataUrl(value) {
  const text = String(value || '').trim();
  if (!text || text.length > CHAT_ATTACHMENT_THUMBNAIL_MAX_CHARS) return '';
  try {
    decodeImageDataUrl(text);
    return text;
  } catch {
    return '';
  }
}

function sanitizeAttachmentPreview(value) {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .slice(0, CHAT_ATTACHMENT_PREVIEW_MAX_CHARS);
}

function sanitizeChatAttachmentMetadata(row: any = {}) {
  const name = safeAttachmentName(row.name || row.fileName);
  const imageMime = normalizeImageMime(row.mime || row.type);
  const textMime = normalizeTextMime(row.mime || row.type, name);
  const kind = String(row.kind || row.typeKind || '').trim().toLowerCase() === 'text' || (!imageMime && textMime)
    ? 'text'
    : 'image';
  const id = String(row.id || '').trim().replace(/[^a-f0-9]/gi, '').slice(0, 64);
  const attachmentPath = String(row.path || row.relativePath || '').trim().replace(/\\/g, '/').slice(0, 260);
  if (kind === 'text') {
    return {
      kind: 'text',
      id,
      name,
      mime: textMime || 'text/plain',
      size: safePositiveInt(row.size, CHAT_ATTACHMENT_MAX_BYTES),
      width: 0,
      height: 0,
      path: attachmentPath,
      thumbnailDataUrl: '',
      textLength: safePositiveInt(row.textLength || row.text_length, CHAT_ATTACHMENT_MAX_BYTES),
      preview: sanitizeAttachmentPreview(row.preview || row.textPreview)
    };
  }
  return {
    kind: 'image',
    id,
    name,
    mime: imageMime || 'image/jpeg',
    size: safePositiveInt(row.size, CHAT_ATTACHMENT_MAX_BYTES),
    width: safePositiveInt(row.width),
    height: safePositiveInt(row.height),
    path: attachmentPath,
    thumbnailDataUrl: sanitizeThumbnailDataUrl(row.thumbnailDataUrl)
  };
}

function chatAttachmentDir(dataRoot) {
  return path.join(dataRoot, 'attachments', 'chat');
}

function saveChatAttachment(dataRoot, payload: any = {}) {
  const { mime, buffer } = decodeImageDataUrl(payload.dataUrl);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const ext = CHAT_ATTACHMENT_MIME_TO_EXT[mime] || 'bin';
  const filename = `${hash}.${ext}`;
  const relPath = path.posix.join('attachments', 'chat', filename);
  const dir = chatAttachmentDir(dataRoot);
  const absPath = path.join(dir, filename);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(absPath)) {
    fs.writeFileSync(absPath, buffer);
  }
  return sanitizeChatAttachmentMetadata({
    id: hash,
    name: payload.name,
    mime,
    size: buffer.length,
    width: payload.width,
    height: payload.height,
    path: relPath,
    thumbnailDataUrl: payload.thumbnailDataUrl
  });
}

function safeAttachmentRelativePath(value) {
  const raw = String(value || '').trim().replace(/\\/g, '/');
  const normalized = path.posix.normalize(raw);
  if (!normalized.startsWith('attachments/chat/') || normalized.includes('..')) {
    throw new Error('invalid_attachment:path');
  }
  return normalized;
}

function readChatAttachmentDataUrl(dataRoot, payload: any = {}) {
  const relPath = safeAttachmentRelativePath(payload.path || payload.relativePath);
  const absPath = path.join(dataRoot, ...relPath.split('/'));
  const ext = path.extname(absPath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : '';
  if (!mime) {
    throw new Error('invalid_attachment:mime');
  }
  const buffer = fs.readFileSync(absPath);
  if (!buffer.length || buffer.length > CHAT_ATTACHMENT_MAX_BYTES) {
    throw new Error('invalid_attachment:size');
  }
  return {
    mime,
    dataUrl: `data:${mime};base64,${buffer.toString('base64')}`
  };
}

module.exports = {
  CHAT_ATTACHMENT_MAX_BYTES,
  CHAT_TEXT_EXTENSIONS,
  CHAT_TEXT_MIME_TYPES,
  normalizeImageMime,
  normalizeTextMime,
  readChatAttachmentDataUrl,
  sanitizeChatAttachmentMetadata,
  saveChatAttachment
};
