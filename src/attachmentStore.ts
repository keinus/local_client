const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CHAT_ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024;
const CHAT_ATTACHMENT_THUMBNAIL_MAX_CHARS = 512 * 1024;
const CHAT_ATTACHMENT_MIME_TO_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
});

function normalizeImageMime(value) {
  const mime = String(value || '').trim().toLowerCase();
  if (mime === 'image/jpg') return 'image/jpeg';
  return CHAT_ATTACHMENT_MIME_TO_EXT[mime] ? mime : '';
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
  const name = String(value || 'image').trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
  return name.slice(0, 160) || 'image';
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

function sanitizeChatAttachmentMetadata(row: any = {}) {
  const mime = normalizeImageMime(row.mime || row.type);
  const id = String(row.id || '').trim().replace(/[^a-f0-9]/gi, '').slice(0, 64);
  const attachmentPath = String(row.path || row.relativePath || '').trim().replace(/\\/g, '/').slice(0, 260);
  return {
    id,
    name: safeAttachmentName(row.name || row.fileName),
    mime: mime || 'image/jpeg',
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
  normalizeImageMime,
  readChatAttachmentDataUrl,
  sanitizeChatAttachmentMetadata,
  saveChatAttachment
};
