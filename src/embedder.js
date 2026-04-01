const crypto = require('node:crypto');

const EMBED_DIM = 768;
const MAX_TOKENS = 512;
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';

function tokenize(text) {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function truncateTokens(tokens, maxTokens = MAX_TOKENS) {
  if (!Array.isArray(tokens)) return [];
  if (tokens.length <= maxTokens) return tokens;
  return tokens.slice(0, maxTokens);
}

function hash32(input) {
  const h = crypto.createHash('sha256').update(String(input || '')).digest();
  return h.readUInt32LE(0);
}

function l2Normalize(vec) {
  let norm2 = 0;
  for (let i = 0; i < vec.length; i += 1) norm2 += vec[i] * vec[i];
  const norm = Math.sqrt(norm2) || 1;
  for (let i = 0; i < vec.length; i += 1) vec[i] /= norm;
  return vec;
}

function hashedEmbed(text) {
  const tokens = truncateTokens(tokenize(text));
  const vec = new Float32Array(EMBED_DIM);
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const h = hash32(`${i}:${t}`);
    const idx = h % EMBED_DIM;
    const sign = ((h >>> 1) & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }
  return Array.from(l2Normalize(vec));
}

function embedDocument(text) {
  return hashedEmbed(text);
}

function embedQuery(text) {
  return hashedEmbed(`${QUERY_PREFIX}${String(text || '')}`);
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let an = 0;
  let bn = 0;
  for (let i = 0; i < a.length; i += 1) {
    const av = Number(a[i] || 0);
    const bv = Number(b[i] || 0);
    dot += av * bv;
    an += av * av;
    bn += bv * bv;
  }
  const denom = Math.sqrt(an) * Math.sqrt(bn);
  if (!denom) return 0;
  return dot / denom;
}

module.exports = {
  EMBED_DIM,
  MAX_TOKENS,
  QUERY_PREFIX,
  tokenize,
  truncateTokens,
  embedDocument,
  embedQuery,
  cosineSimilarity
};
