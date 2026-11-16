const crypto = require('node:crypto');

const LIMITS = Object.freeze({
  textBytes: 4 * 1024 * 1024, clipboardBytes: 32 * 1024 * 1024,
  documentBytes: 50 * 1024 * 1024, chunkBytes: 1024 * 1024,
  expandedBytes: 512 * 1024 * 1024, entries: 10000,
  imageBytes: 20 * 1024 * 1024, imagePixels: 40000000, images: 500,
  previewBytes: 2 * 1024 * 1024, pages: 200, calls: 64,
  parserTimeoutMs: 120000, imageTimeoutSeconds: 15, archiveBytes: 8 * 1024 ** 3,
  archiveEntries: 100000, leaseMs: 30000,
  pdfPagePixels: 8000000, pdfTotalPixels: 200000000,
  pdfOperations: 100000, downloadTimeoutMs: 120000, downloadIdleMs: 20000, downloadRedirects: 5
});
const ASSET_ID = /^[a-f0-9]{64}$/;

function fail(code, detail = ''): never {
  const error: any = new Error(detail ? code + ':' + detail : code);
  error.code = code;
  throw error;
}
function knowledgeLlmConnectionError(causeCode) {
  const code = 'knowledge_llm_connection_failed';
  return Object.assign(new Error(code), {code, causeCode});
}
function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function id(prefix = 'ki') { return prefix + '_' + crypto.randomUUID(); }
function now() { return new Date().toISOString(); }
function json(value, fallback: any = null) {
  try { return JSON.parse(value); } catch { return fallback; }
}
function boundedText(value, bytes, name) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > bytes) fail('knowledge_input_limit', name);
  return value;
}
function checkAbort(signal) { if (signal?.aborted) fail('knowledge_canceled'); }
function revision(actual, expected) {
  if (!Number.isSafeInteger(expected) || actual !== expected) fail('knowledge_revision_conflict');
}
function managedImages(body) {
  const result = [];
  const pattern = /!\[([^\]\r\n]*)\]\(kb-asset:([a-f0-9]{64})\)/g;
  let match;
  while ((match = pattern.exec(body))) result.push({
    occurrenceId: 'image-' + (result.length + 1), blobId: match[2], alt: match[1],
    startUtf16: match.index, endUtf16: pattern.lastIndex
  });
  return result;
}
module.exports = { LIMITS, ASSET_ID, fail, knowledgeLlmConnectionError, hash, id, now, json, boundedText, checkAbort, revision, managedImages };
