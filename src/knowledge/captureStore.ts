const fs = require('node:fs/promises');
const path = require('node:path');
const { LIMITS, fail, id, hash, boundedText } = require('./contracts');

function createCaptureStore(root) {
  const captures = new Map<string, any>();
  const directory = path.join(root, 'wiki_assets', 'staging', 'captures');
  async function begin(senderId, input) {
    if (captures.size >= 550) fail('knowledge_capture_count_limit');
    const size = input?.size;
    if (!Number.isSafeInteger(size) || size < 1 || size > LIMITS.documentBytes) fail('knowledge_capture_size_limit');
    const name = boundedText(String(input.name || 'document'), 800, 'filename');
    const kind = input.kind;
    if (!['pdf', 'docx', 'html', 'text', 'image', 'rtf'].includes(kind)) fail('knowledge_capture_kind');
    if (size > (kind === 'image' ? LIMITS.imageBytes : ['html', 'rtf'].includes(kind) ? LIMITS.clipboardBytes : kind === 'text' ? LIMITS.textBytes : LIMITS.documentBytes)) fail('knowledge_capture_size_limit');
    const reserved = [...captures.values()].filter((capture) => capture.senderId === senderId).reduce((total, capture) => total + capture.size, 0);
    if (reserved + size > 128 * 1024 * 1024) fail('knowledge_capture_quota');
    const captureId = id('capture');
    await fs.mkdir(directory, {recursive: true});
    const file = path.join(directory, captureId);
    await fs.writeFile(file, Buffer.alloc(0), {flag: 'wx'});
    captures.set(captureId, {id: captureId, senderId, name, kind, size, file, received: 0, sequence: 0, hashes: [], expires: Date.now() + 600000, complete: false, busy: false});
    return {captureId};
  }
  function get(senderId, captureId, complete = false) {
    const item = captures.get(captureId);
    if (!item || item.senderId !== senderId || item.expires < Date.now() || (complete && !item.complete)) fail('knowledge_capture_not_found');
    return item;
  }
  async function append(senderId, input) {
    const item = get(senderId, input.captureId);
    if (item.busy) fail('knowledge_capture_busy');
    if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength < 1 || input.bytes.byteLength > LIMITS.chunkBytes) fail('knowledge_capture_chunk_limit');
    const bytes = Buffer.from(input.bytes);
    const digest = hash(bytes);
    if (Number.isSafeInteger(input.sequence) && input.sequence < item.sequence && item.hashes[input.sequence] === digest) return {received: item.received};
    if (item.complete || input.sequence !== item.sequence || item.received + bytes.length > item.size) fail('knowledge_capture_sequence');
    item.busy = true;
    try {
      await fs.appendFile(item.file, bytes);
      item.hashes.push(digest); item.sequence++; item.received += bytes.length;
      item.expires = Date.now() + 600000;
      return {received: item.received};
    } finally { item.busy = false; }
  }
  async function finish(senderId, input) {
    const item = get(senderId, input.captureId);
    if (item.busy || item.received !== item.size) fail('knowledge_capture_incomplete');
    if (!item.complete) {
      const file = await fs.open(item.file, 'r+');
      try { await file.sync(); } finally { await file.close(); }
      item.complete = true;
    }
    return {captureId: item.id, name: item.name, size: item.size, kind: item.kind};
  }
  async function removeSender(senderId) {
    for (const item of captures.values()) if (item.senderId === senderId && !item.busy) {
      captures.delete(item.id); await fs.unlink(item.file).catch(() => {});
    }
  }
  async function remove(senderId, captureId) {
    const item = captures.get(captureId);
    if (item?.senderId !== senderId || item.busy) return;
    captures.delete(captureId); await fs.unlink(item.file).catch(() => {});
  }
  const cleanup = setInterval(() => {
    for (const item of captures.values()) if (item.expires < Date.now() && !item.busy) {
      captures.delete(item.id); void fs.unlink(item.file).catch(() => {});
    }
  }, 60000);
  cleanup.unref();
  return {begin, append, finish, get, remove, removeSender, close: () => clearInterval(cleanup)};
}
module.exports = { createCaptureStore };
