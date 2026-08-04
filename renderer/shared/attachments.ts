const BYTES_PER_MB = 1024 * 1024;
const CHAT_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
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
const CHAT_TEXT_FILENAMES = new Set(['dockerfile', 'makefile', '.env', '.gitignore']);
const CHAT_ATTACHMENT_ACCEPT = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/*',
  '.txt',
  '.md',
  '.markdown',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.json',
  '.jsonl',
  '.csv',
  '.tsv',
  '.xml',
  '.yaml',
  '.yml',
  '.log',
  '.ini',
  '.toml',
  '.sql',
  '.py',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.go',
  '.rs',
  '.rb',
  '.php',
  '.sh',
  '.bat',
  '.ps1',
  '.env'
].join(',');
const CHAT_TEXT_ATTACHMENT_ACCEPT = CHAT_ATTACHMENT_ACCEPT
  .split(',')
  .filter((value) => !value.startsWith('image/'))
  .join(',');
const CHAT_ATTACHMENT_MAX_COUNT = 4;
const CHAT_IMAGE_MAX_SOURCE_BYTES = 8 * BYTES_PER_MB;
const CHAT_IMAGE_MAX_OUTPUT_BYTES = 700 * 1024;
const CHAT_IMAGE_MAX_EDGE = 1536;
const CHAT_IMAGE_THUMB_MAX_EDGE = 320;
const CHAT_IMAGE_DEFAULT_PROMPT = '첨부한 이미지에 대해 답변해줘.';
const CHAT_TEXT_DEFAULT_PROMPT = '첨부 파일 내용을 검토해줘.';
const CHAT_TEXT_MAX_SOURCE_BYTES = 1 * BYTES_PER_MB;
const CHAT_TEXT_PREVIEW_MAX_CHARS = 1200;

function normalizeChatImageMime(value) {
  const mime = String(value || '').trim().toLowerCase();
  if (mime === 'image/jpg') return 'image/jpeg';
  return CHAT_IMAGE_MIME_TYPES.has(mime) ? mime : '';
}

function chatFileBaseName(value) {
  return String(value || '').trim().split(/[\\/]/).pop() || '';
}

function chatFileExtension(value) {
  const name = chatFileBaseName(value).toLowerCase();
  if (CHAT_TEXT_FILENAMES.has(name)) return name;
  const index = name.lastIndexOf('.');
  return index >= 0 ? name.slice(index) : '';
}

function normalizeChatTextMime(type, name = '') {
  const mime = String(type || '').trim().toLowerCase();
  if (mime.startsWith('text/')) return mime;
  if (CHAT_TEXT_MIME_TYPES.has(mime)) return mime;
  const ext = chatFileExtension(name);
  if (!CHAT_TEXT_EXTENSIONS.has(ext) && !CHAT_TEXT_FILENAMES.has(ext)) return '';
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

function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result instanceof ArrayBuffer ? reader.result : new ArrayBuffer(0));
    reader.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    reader.readAsArrayBuffer(file);
  });
}

function isProbablyBinaryBuffer(buffer) {
  const bytes = new Uint8Array(buffer || new ArrayBuffer(0));
  if (!bytes.length) return false;
  let control = 0;
  const sampleLength = Math.min(bytes.length, 4096);
  for (let index = 0; index < sampleLength; index += 1) {
    const byte = bytes[index];
    if (byte === 0) return true;
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13) {
      control += 1;
    }
  }
  return control / sampleLength > 0.05;
}

function dataUrlByteSize(dataUrl) {
  const payload = String(dataUrl || '').split(',')[1] || '';
  if (!payload) return 0;
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });
}

function loadImageFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 불러오지 못했습니다.'));
    img.src = dataUrl;
  });
}

function scaledImageSize(width, height, maxEdge) {
  const safeWidth = Math.max(1, Number(width || 0));
  const safeHeight = Math.max(1, Number(height || 0));
  const longest = Math.max(safeWidth, safeHeight);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale))
  };
}

function drawImageToCanvas(image, maxEdge) {
  const sourceWidth = Number(image?.naturalWidth || image?.width || 0);
  const sourceHeight = Number(image?.naturalHeight || image?.height || 0);
  if (!sourceWidth || !sourceHeight) {
    throw new Error('이미지 크기를 확인하지 못했습니다.');
  }
  const size = scaledImageSize(sourceWidth, sourceHeight, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('이미지 캔버스를 만들지 못했습니다.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(image, 0, 0, size.width, size.height);
  return canvas;
}

function jpegDataUrlUnderLimit(canvas, maxBytes) {
  let quality = 0.88;
  let best = canvas.toDataURL('image/jpeg', quality);
  while (quality > 0.5 && dataUrlByteSize(best) > maxBytes) {
    quality -= 0.08;
    best = canvas.toDataURL('image/jpeg', quality);
  }
  return best;
}

function renderImageDataUrl(image, options = {}) {
  const maxBytes = Number(options.maxBytes || CHAT_IMAGE_MAX_OUTPUT_BYTES);
  let maxEdge = Number(options.maxEdge || CHAT_IMAGE_MAX_EDGE);
  let last = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const canvas = drawImageToCanvas(image, maxEdge);
    const dataUrl = jpegDataUrlUnderLimit(canvas, maxBytes);
    last = {
      dataUrl,
      mime: 'image/jpeg',
      width: canvas.width,
      height: canvas.height,
      size: dataUrlByteSize(dataUrl)
    };
    if (last.size <= maxBytes || maxEdge <= 640) return last;
    maxEdge = Math.max(640, Math.round(maxEdge * 0.82));
  }
  return last;
}

async function prepareChatImageAttachment(file) {
  let mime = normalizeChatImageMime(file?.type);
  if (!mime) {
    const ext = String(file?.name || '').trim().toLowerCase().split('.').pop();
    mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : '';
  }
  if (!mime) {
    throw new Error(`${file?.name || 'image'}: PNG, JPG, WEBP 이미지만 첨부할 수 있습니다.`);
  }
  if (Number(file?.size || 0) > CHAT_IMAGE_MAX_SOURCE_BYTES) {
    throw new Error(`${file.name}: ${CHAT_IMAGE_MAX_SOURCE_BYTES / BYTES_PER_MB}MB 이하 이미지만 첨부할 수 있습니다.`);
  }
  const sourceDataUrl = await readFileAsDataUrl(file);
  const image = await loadImageFromDataUrl(sourceDataUrl);
  const main = renderImageDataUrl(image, {
    maxEdge: CHAT_IMAGE_MAX_EDGE,
    maxBytes: CHAT_IMAGE_MAX_OUTPUT_BYTES
  });
  const thumb = renderImageDataUrl(image, {
    maxEdge: CHAT_IMAGE_THUMB_MAX_EDGE,
    maxBytes: 96 * 1024
  });
  return {
    name: String(file.name || 'image.jpg'),
    mime: main.mime,
    width: main.width,
    height: main.height,
    size: main.size,
    dataUrl: main.dataUrl,
    thumbnailDataUrl: thumb.dataUrl
  };
}

function chatAttachmentMetadata(attachment) {
  const kind = String(attachment?.kind || '').trim().toLowerCase() === 'text' ? 'text' : 'image';
  return {
    kind,
    id: String(attachment?.id || '').trim(),
    name: String(attachment?.name || '').trim(),
    mime: String(attachment?.mime || '').trim(),
    size: Number(attachment?.size || 0),
    width: Number(attachment?.width || 0),
    height: Number(attachment?.height || 0),
    path: String(attachment?.path || '').trim(),
    thumbnailDataUrl: kind === 'image' ? String(attachment?.thumbnailDataUrl || '').trim() : '',
    textLength: kind === 'text' ? Number(attachment?.textLength || 0) : 0,
    preview: kind === 'text' ? String(attachment?.preview || '').slice(0, CHAT_TEXT_PREVIEW_MAX_CHARS) : ''
  };
}

function chatAttachmentMetadataList(attachments = []) {
  return (Array.isArray(attachments) ? attachments : [])
    .map(chatAttachmentMetadata)
    .filter((row) => row.id || row.path || row.thumbnailDataUrl || (row.kind === 'text' && row.name && (row.textLength || row.preview)));
}

function chatAttachmentDuplicateKey(attachment) {
  const kind = String(attachment?.kind || '').trim().toLowerCase() === 'text' ? 'text' : 'image';
  if (kind !== 'image') return '';
  const id = String(attachment?.id || '').trim();
  if (id) return `image:id:${id}`;
  const attachmentPath = String(attachment?.path || '').trim();
  return attachmentPath ? `image:path:${attachmentPath}` : '';
}

function buildUserMessageContent(text, attachments = []) {
  const rows = Array.isArray(attachments) ? attachments : [];
  if (!rows.length) return text;
  const parts = [];
  const promptWithTextAttachments = buildPromptWithTextAttachments(text, rows);
  if (promptWithTextAttachments.trim()) {
    parts.push({ type: 'text', text: promptWithTextAttachments });
  }
  rows.forEach((attachment) => {
    if (String(attachment?.kind || '') === 'text') return;
    const dataUrl = String(attachment?.dataUrl || '').trim();
    if (dataUrl) {
      parts.push({ type: 'image_url', image_url: { url: dataUrl } });
    }
  });
  return parts.length ? parts : String(text || '');
}

function isChatImageFile(file) {
  if (normalizeChatImageMime(file?.type)) return true;
  const ext = chatFileExtension(file?.name);
  return ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp';
}

function isChatTextFile(file, fallbackMime = '') {
  return Boolean(normalizeChatTextMime(file?.type || fallbackMime, file?.name));
}

function chatAttachmentFileDedupKey(file) {
  const name = String(file?.name || '').trim().toLowerCase();
  const mime = normalizeChatImageMime(file?.type) || normalizeChatTextMime(file?.type, file?.name) || String(file?.type || '').trim().toLowerCase();
  const size = Number(file?.size || 0);
  return [name, mime, Number.isFinite(size) ? size : 0].join(':');
}

function chatAttachmentFileDedupKeys(file) {
  const keys = [chatAttachmentFileDedupKey(file)];
  const mime = normalizeChatImageMime(file?.type);
  const size = Number(file?.size || 0);
  if (mime) {
    keys.push(`image:${mime}:${Number.isFinite(size) ? size : 0}`);
  }
  return keys;
}

function uniqueChatClipboardFiles(files = []) {
  const seen = new Set();
  const seenFiles = new WeakSet();
  return files.filter((file) => {
    if (!file || typeof file !== 'object') return false;
    if (seenFiles.has(file)) return false;
    seenFiles.add(file);
    const keys = chatAttachmentFileDedupKeys(file);
    if (keys.some((key) => seen.has(key))) return false;
    keys.forEach((key) => seen.add(key));
    return true;
  });
}

function chatImageExtensionForMime(mime) {
  const normalized = normalizeChatImageMime(mime);
  if (normalized === 'image/png') return 'png';
  if (normalized === 'image/webp') return 'webp';
  if (normalized === 'image/jpeg') return 'jpg';
  return 'png';
}

function chatClipboardImageFile(file, fallbackMime) {
  if (!file) return null;
  if (isChatImageFile(file)) return file;
  const mime = normalizeChatImageMime(fallbackMime);
  if (!mime || typeof File !== 'function') return null;
  return new File(
    [file],
    file.name || `pasted-image.${chatImageExtensionForMime(mime)}`,
    { type: mime, lastModified: Number(file.lastModified || Date.now()) }
  );
}

function chatAttachmentFileFromClipboardItem(item) {
  if (String(item?.kind || '') !== 'file') return null;
  const file = item.getAsFile?.();
  const imageFile = chatClipboardImageFile(file, item.type);
  if (imageFile) return imageFile;
  if (file && isChatTextFile(file, item.type)) return file;
  if (!file || !normalizeChatTextMime(item?.type, 'pasted-text.txt') || typeof File !== 'function') return null;
  return new File(
    [file],
    file.name || 'pasted-text.txt',
    { type: normalizeChatTextMime(item.type, 'pasted-text.txt'), lastModified: Number(file.lastModified || Date.now()) }
  );
}

function chatAttachmentFilesFromClipboard(clipboardData) {
  const files = [];
  Array.from(clipboardData?.files || []).forEach((file) => {
    if (isChatImageFile(file) || isChatTextFile(file)) files.push(file);
  });
  Array.from(clipboardData?.items || []).forEach((item) => {
    const file = chatAttachmentFileFromClipboardItem(item);
    if (file) files.push(file);
  });
  return uniqueChatClipboardFiles(files);
}

function attachmentPromptAttr(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function safeAttachedFileContent(value) {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<\/attached_file>/gi, '<\\/attached_file>');
}

function formatTextAttachmentForPrompt(attachment) {
  const text = safeAttachedFileContent(attachment?.text);
  if (!text.trim()) return '';
  const attrs = [
    `name="${attachmentPromptAttr(attachment?.name || 'attachment.txt')}"`,
    `mime="${attachmentPromptAttr(attachment?.mime || 'text/plain')}"`,
    `size="${Number(attachment?.size || 0)}"`,
    `chars="${Number(attachment?.textLength || text.length)}"`
  ].join(' ');
  return `<attached_file ${attrs}>\n${text}\n</attached_file>`;
}

function buildPromptWithTextAttachments(prompt, attachments = []) {
  const base = String(prompt || '').trim();
  const blocks = (Array.isArray(attachments) ? attachments : [])
    .filter((attachment) => String(attachment?.kind || '') === 'text')
    .map(formatTextAttachmentForPrompt)
    .filter(Boolean);
  if (!blocks.length) return base;
  return [base, ...blocks].filter(Boolean).join('\n\n');
}

async function prepareChatTextAttachment(file) {
  const name = String(file?.name || 'attachment.txt');
  const mime = normalizeChatTextMime(file?.type, name);
  if (!mime) {
    throw new Error(`${name}: 텍스트 기반 파일만 첨부할 수 있습니다.`);
  }
  if (Number(file?.size || 0) > CHAT_TEXT_MAX_SOURCE_BYTES) {
    throw new Error(`${name}: ${CHAT_TEXT_MAX_SOURCE_BYTES / BYTES_PER_MB}MB 이하 텍스트 파일만 첨부할 수 있습니다.`);
  }
  const buffer = await readFileAsArrayBuffer(file);
  if (isProbablyBinaryBuffer(buffer)) {
    throw new Error(`${name}: 바이너리 파일은 첨부할 수 없습니다.`);
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer).replace(/^\uFEFF/, '');
  if (!text.trim()) {
    throw new Error(`${name}: 비어 있는 텍스트 파일은 첨부할 수 없습니다.`);
  }
  return {
    kind: 'text',
    name,
    mime,
    size: Number(file?.size || buffer.byteLength || 0),
    textLength: text.length,
    preview: text.slice(0, CHAT_TEXT_PREVIEW_MAX_CHARS),
    text
  };
}

module.exports = {
  BYTES_PER_MB,
  CHAT_IMAGE_MIME_TYPES,
  CHAT_TEXT_MIME_TYPES,
  CHAT_TEXT_EXTENSIONS,
  CHAT_TEXT_FILENAMES,
  CHAT_ATTACHMENT_ACCEPT,
  CHAT_TEXT_ATTACHMENT_ACCEPT,
  CHAT_ATTACHMENT_MAX_COUNT,
  CHAT_IMAGE_MAX_SOURCE_BYTES,
  CHAT_IMAGE_MAX_OUTPUT_BYTES,
  CHAT_IMAGE_MAX_EDGE,
  CHAT_IMAGE_THUMB_MAX_EDGE,
  CHAT_IMAGE_DEFAULT_PROMPT,
  CHAT_TEXT_DEFAULT_PROMPT,
  CHAT_TEXT_MAX_SOURCE_BYTES,
  CHAT_TEXT_PREVIEW_MAX_CHARS,
  normalizeChatImageMime,
  chatFileBaseName,
  chatFileExtension,
  normalizeChatTextMime,
  readFileAsArrayBuffer,
  isProbablyBinaryBuffer,
  dataUrlByteSize,
  readFileAsDataUrl,
  loadImageFromDataUrl,
  scaledImageSize,
  drawImageToCanvas,
  jpegDataUrlUnderLimit,
  renderImageDataUrl,
  prepareChatImageAttachment,
  chatAttachmentMetadata,
  chatAttachmentMetadataList,
  chatAttachmentDuplicateKey,
  buildUserMessageContent,
  isChatImageFile,
  isChatTextFile,
  chatAttachmentFileDedupKey,
  chatAttachmentFileDedupKeys,
  uniqueChatClipboardFiles,
  chatImageExtensionForMime,
  chatClipboardImageFile,
  chatAttachmentFileFromClipboardItem,
  chatAttachmentFilesFromClipboard,
  attachmentPromptAttr,
  safeAttachedFileContent,
  formatTextAttachmentForPrompt,
  buildPromptWithTextAttachments,
  prepareChatTextAttachment
};
