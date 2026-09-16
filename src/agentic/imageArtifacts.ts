const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fileURLToPath } = require('node:url');
const { assertPathAllowed } = require('./toolGuards');

const DEFAULT_MAX_IMAGE_BYTES = 24 * 1024 * 1024;
const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|webp|gif)$/i;
const IMAGE_PATH_KEY_RE = /(?:screenshot|image|artifact|preview|thumbnail|output).*(?:path|file|url)|(?:path|file|url).*(?:screenshot|image|artifact|preview|thumbnail|output)/i;
const GENERIC_PATH_KEY_RE = /^(?:path|file|filePath|file_path|relativePath|relative_path)$/i;

function cleanImagePathCandidate(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  text = text.replace(/^['"`(<\[]+/, '').replace(/['"`)>\],;:.]+$/, '').trim();
  if (/^file:\/\//i.test(text)) {
    try {
      text = fileURLToPath(text);
    } catch {
      return '';
    }
  }
  try {
    if (/%[0-9a-f]{2}/i.test(text)) text = decodeURIComponent(text);
  } catch {
    // Keep the original path when it contains malformed percent escapes.
  }
  const suffixIndex = Math.min(
    ...['?', '#'].map((token) => {
      const index = text.indexOf(token);
      return index >= 0 ? index : Number.POSITIVE_INFINITY;
    })
  );
  if (Number.isFinite(suffixIndex)) text = text.slice(0, suffixIndex);
  return IMAGE_EXTENSION_RE.test(text) ? text : '';
}

function imagePathCandidatesFromText(value, options: any = {}) {
  const text = String(value || '');
  if (!text.trim()) return [];
  const candidates = [];
  const seen = new Set();
  const add = (candidate, confidence = options.confidence || 'medium') => {
    const cleaned = cleanImagePathCandidate(candidate);
    if (!cleaned) return;
    const key = process.platform === 'win32' ? cleaned.toLowerCase() : cleaned;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ path: cleaned, confidence, source: options.source || 'text' });
  };

  if (text.length <= 2 * 1024 * 1024 && /^[\s]*[\[{]/.test(text)) {
    try {
      const parsed = JSON.parse(text);
      for (const row of extractImageArtifactCandidates({ output: parsed, outputOnly: true })) {
        add(row.path, row.confidence);
      }
    } catch {
      // Console output is commonly not pure JSON. The text scanners below still apply.
    }
  }

  for (const match of text.matchAll(/!?\[[^\]\r\n]*\]\(([^)\r\n]+\.(?:png|jpe?g|webp|gif)(?:[?#][^)]*)?)\)/gi)) {
    // A Markdown link can refer to an existing document asset, not a new artifact.
    add(match[1]);
  }
  for (const match of text.matchAll(/["'`]([^"'`\r\n]+\.(?:png|jpe?g|webp|gif)(?:[?#][^"'`\r\n]*)?)["'`]/gi)) {
    add(match[1]);
  }
  for (const match of text.matchAll(/(?:^|[\s=:])((?:[A-Za-z]:[\\/]|\.{0,2}[\\/])[^\s"'`<>|]+\.(?:png|jpe?g|webp|gif))(?:$|[\s,;])/gim)) {
    add(match[1]);
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 4096 || !/\.(?:png|jpe?g|webp|gif)(?:[?#]|$)/i.test(trimmed)) continue;
    const labelled = trimmed.match(/(?:saved|created|written|captured|screenshot|image|artifact|output|path|file)\s*(?:to|at|as|:|=)\s*(.+\.(?:png|jpe?g|webp|gif)(?:[?#].*)?)$/i);
    if (labelled) add(labelled[1]);
    add(trimmed);
  }
  return candidates;
}

function extractImageArtifactCandidates(input: any = {}) {
  const output = input.output;
  const toolInput = input.input;
  const candidates = [];
  const seen = new Set();
  const add = (value, confidence = 'medium', source = 'output') => {
    const cleaned = cleanImagePathCandidate(value);
    if (!cleaned) return;
    const key = `${process.platform === 'win32' ? cleaned.toLowerCase() : cleaned}`;
    const previous = seen.has(key) ? candidates.find((row) => row._key === key) : null;
    if (previous) {
      if (confidence === 'high') previous.confidence = 'high';
      return;
    }
    seen.add(key);
    candidates.push({ path: cleaned, confidence, source, _key: key });
  };
  const visit = (value, keyHint = '', source = 'output', depth = 0) => {
    if (depth > 7 || value == null) return;
    const highConfidence = IMAGE_PATH_KEY_RE.test(keyHint);
    const genericPath = GENERIC_PATH_KEY_RE.test(keyHint);
    if (typeof value === 'string') {
      const direct = cleanImagePathCandidate(value);
      if (direct) add(direct, highConfidence ? 'high' : 'medium', source);
      const shouldScan = highConfidence || genericPath || /(?:stdout|stderr|content|text|message|result|output)/i.test(keyHint);
      if (shouldScan) {
        for (const row of imagePathCandidatesFromText(value, { confidence: highConfidence ? 'high' : 'medium', source })) {
          add(row.path, row.confidence, source);
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      value.slice(0, 200).forEach((row) => visit(row, keyHint, source, depth + 1));
      return;
    }
    if (Buffer.isBuffer(value)) return;
    if (typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value).slice(0, 200)) {
      visit(child, key, source, depth + 1);
    }
  };

  visit(output, 'output', 'output');
  if (input.outputOnly !== true) visit(toolInput, 'input', 'input');
  return candidates.map(({ _key, ...row }) => row);
}

function sniffImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  const gifHeader = buffer.toString('ascii', 0, 6);
  if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
    return { mimeType: 'image/gif', extension: 'gif' };
  }
  return null;
}

function publicAgenticImageArtifact(artifact: any = {}) {
  return {
    id: String(artifact.id || ''),
    kind: 'image',
    name: String(artifact.name || ''),
    relativePath: String(artifact.relativePath || ''),
    mimeType: String(artifact.mimeType || ''),
    byteSize: Number(artifact.byteSize || 0),
    sha256: String(artifact.sha256 || ''),
    updatedAt: String(artifact.updatedAt || '')
  };
}

function inspectAgenticImageArtifact(options: any = {}) {
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  const workspaceId = String(options.workspaceId || '').trim();
  const targetPath = cleanImagePathCandidate(options.path || options.relativePath);
  if (!workspaceRoot) throw new Error('workspace_required');
  if (!targetPath) throw new Error('image_artifact_path_required');
  const resolved = assertPathAllowed(workspaceRoot, targetPath, options.policy || {}, 'read');
  const stat = fs.statSync(resolved.absolutePath);
  if (!stat.isFile()) throw new Error('image_artifact_not_file');
  const maxBytes = Math.max(1, Number(options.maxBytes || DEFAULT_MAX_IMAGE_BYTES));
  if (stat.size <= 0 || stat.size > maxBytes) throw new Error('image_artifact_size_not_allowed');
  const buffer = fs.readFileSync(resolved.absolutePath);
  const detected = sniffImage(buffer);
  if (!detected) throw new Error('image_artifact_unsupported_format');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const relativePath = resolved.relativePath.replaceAll('\\', '/');
  const idHash = crypto.createHash('sha256')
    .update(`${workspaceId}\n${relativePath}\n${sha256}`)
    .digest('hex')
    .slice(0, 32);
  return {
    id: `artifact_${idHash}`,
    kind: 'image',
    name: path.basename(resolved.absolutePath),
    relativePath,
    mimeType: detected.mimeType,
    byteSize: Number(stat.size || 0),
    sha256,
    updatedAt: new Date(stat.mtimeMs || Date.now()).toISOString(),
    mtimeMs: Number(stat.mtimeMs || 0),
    absolutePath: resolved.absolutePath,
    buffer
  };
}

function agenticImageArtifactDataUrl(artifact: any = {}) {
  if (!Buffer.isBuffer(artifact.buffer) || !String(artifact.mimeType || '').startsWith('image/')) {
    throw new Error('image_artifact_data_unavailable');
  }
  return `data:${artifact.mimeType};base64,${artifact.buffer.toString('base64')}`;
}

module.exports = {
  DEFAULT_MAX_IMAGE_BYTES,
  imagePathCandidatesFromText,
  extractImageArtifactCandidates,
  inspectAgenticImageArtifact,
  publicAgenticImageArtifact,
  agenticImageArtifactDataUrl
};
