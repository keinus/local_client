const path = require('node:path');
const { randomId, sha256 } = require('./rowValues');

const WIKI_MANAGEMENT_MODES = Object.freeze(['llm_managed', 'human_curated', 'hybrid']);

const WIKI_MANAGEMENT_MODE_SET = new Set(WIKI_MANAGEMENT_MODES);

const SYSTEM_PAGE_PATHS = new Set(['schema.md', 'index.md', 'log.md']);

const SYSTEM_GENERATED_PAGE_PATHS = new Set(['index.md', 'log.md']);

function normalizeBodyText(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?/g, '').replace(/```/g, ''))
    .replace(/!\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2 $1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1 $2')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 $2')
    .replace(/[#>*_`~]+/g, ' ')
    .replace(/(^|\s)-+(?=\s)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMarkdownHeadingTitle(value) {
  return String(value || '').replace(/[ \t]+#+[ \t]*$/, '').trim();
}

function titleFromMarkdown(markdown, fallback = 'Untitled') {
  const lines = String(markdown || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let fenceChar = '';
  let fenceLength = 0;
  for (const rawLine of lines) {
    const line = String(rawLine || '');
    const fence = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fence) {
      const marker = fence[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLength = marker.length;
        continue;
      }
      if (marker[0] === fenceChar && marker.length >= fenceLength) {
        fenceChar = '';
        fenceLength = 0;
        continue;
      }
    }
    if (fenceChar) continue;
    const heading = line.match(/^[ \t]{0,3}#(?!#)[ \t]+(.+)$/);
    if (!heading) continue;
    const title = cleanMarkdownHeadingTitle(heading[1]);
    if (title) return title;
  }
  return String(fallback || 'Untitled').trim() || 'Untitled';
}

function slugify(value, fallback = 'untitled') {
  const text = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  return text || fallback;
}

function normalizePath(value, title, layer = 'wiki', type = 'concept') {
  const raw = String(value || '').trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (raw) return assertSafeWikiPath(raw.endsWith('.md') ? raw : `${raw}.md`);
  const slug = slugify(title || type || 'page');
  if (layer === 'raw') return assertSafeWikiPath(`raw/${slug}.md`);
  if (type === 'source_summary') return assertSafeWikiPath(`wiki/sources/${slug}.md`);
  if (type === 'entity') return assertSafeWikiPath(`wiki/entities/${slug}.md`);
  if (type === 'synthesis') return assertSafeWikiPath(`wiki/syntheses/${slug}.md`);
  if (type === 'comparison') return assertSafeWikiPath(`wiki/comparisons/${slug}.md`);
  if (type === 'query') return assertSafeWikiPath(`wiki/queries/${slug}.md`);
  if (type === 'output') return assertSafeWikiPath(`wiki/outputs/${slug}.md`);
  if (type === 'schema') return assertSafeWikiPath('schema.md');
  if (type === 'log') return assertSafeWikiPath('log.md');
  return assertSafeWikiPath(`wiki/concepts/${slug}.md`);
}

function assertSafeWikiPath(value) {
  const docPath = String(value || '').trim().replaceAll('\\', '/');
  if (!docPath) throw new Error('invalid_wiki_path:empty');
  if (!docPath.endsWith('.md')) throw new Error(`invalid_wiki_path:not_markdown:${docPath}`);
  if (docPath.startsWith('/') || /^[A-Za-z]:/.test(docPath) || docPath.includes('\0')) {
    throw new Error(`invalid_wiki_path:absolute:${docPath}`);
  }
  const parts = docPath.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`invalid_wiki_path:unsafe_segment:${docPath}`);
  }
  if (path.posix.normalize(docPath) !== docPath) {
    throw new Error(`invalid_wiki_path:unsafe_normalize:${docPath}`);
  }
  return docPath;
}

function normalizeFolderPath(value, layer = 'wiki') {
  const clean = String(value || '').trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!clean) throw new Error('invalid_wiki_folder_path:empty');
  if (clean.endsWith('.md')) throw new Error(`invalid_wiki_folder_path:document:${clean}`);
  const prefixed = clean === 'raw' || clean === 'wiki' || clean.startsWith('raw/') || clean.startsWith('wiki/')
    ? clean
    : `${String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki'}/${clean}`;
  assertSafeWikiPath(`${prefixed}/__folder__.md`);
  return prefixed;
}

function folderNameFromPath(folderPath) {
  const parts = String(folderPath || '').split('/').filter(Boolean);
  return parts[parts.length - 1] || folderPath;
}

function folderLayerFromPath(folderPath) {
  const first = String(folderPath || '').split('/').filter(Boolean)[0] || '';
  return first === 'raw' ? 'raw' : 'wiki';
}

function managementModeForLayer(layer, value, options: any = {}) {
  const normalizedLayer = String(layer || 'wiki').trim();
  const supplied = value != null && String(value).trim() !== '';
  const requested = supplied ? String(value).trim() : '';
  const fixed = normalizedLayer === 'raw'
    ? 'source'
    : normalizedLayer === 'system' || normalizedLayer === 'schema'
      ? 'system'
      : '';
  if (fixed) {
    if (supplied && requested !== fixed && options.allowLegacy !== true) {
      throw new Error(`wiki_management_mode_fixed:${normalizedLayer}:${fixed}`);
    }
    return fixed;
  }
  const mode = requested || 'hybrid';
  if (!WIKI_MANAGEMENT_MODE_SET.has(mode)) {
    throw new Error(`invalid_wiki_management_mode:${mode}`);
  }
  return mode;
}

function fileNameFromWikiPath(pathValue, fallback = 'page.md') {
  const parts = String(pathValue || '').split('/').filter(Boolean);
  const fileName = parts[parts.length - 1] || String(fallback || 'page.md');
  return fileName.endsWith('.md') ? fileName : `${fileName}.md`;
}

function normalizeTreeParentPath(value, layer = 'wiki') {
  const layerValue = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  const clean = String(value || layerValue).trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!clean || clean === layerValue) return layerValue;
  const prefixed = clean.startsWith('raw/') || clean.startsWith('wiki/')
    ? clean
    : `${layerValue}/${clean}`;
  if (folderLayerFromPath(prefixed) !== layerValue) throw new Error(`invalid_wiki_tree_layer:${prefixed}`);
  assertSafeWikiPath(`${prefixed}/__folder__.md`);
  return prefixed;
}

function splitTags(input) {
  if (Array.isArray(input)) return input.map((v) => String(v || '').trim()).filter(Boolean);
  if (typeof input === 'string') {
    return input.split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function uniqueTags(input, maxItems = 12) {
  const seen = new Set();
  const out = [];
  for (const tag of splitTags(input)) {
    const clean = String(tag || '').replace(/^#+/, '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, 128));
    if (out.length >= maxItems) break;
  }
  return out;
}

function parseJsonArrayText(text) {
  try {
    const parsed = JSON.parse(String(text || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function tagsFromRow(row) {
  const parsed = parseJsonArrayText(row?.tags_json);
  return uniqueTags(parsed.length ? parsed : row?.tags_text || row?.tags || []);
}

function extractLinks(markdown) {
  const rows = [];
  const wikiRe = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let match;
  while ((match = wikiRe.exec(String(markdown || '')))) {
    const targetPath = String(match[1] || '').trim();
    if (!targetPath) continue;
    rows.push({
      target_path: targetPath,
      link_text: String(match[2] || targetPath).trim(),
      link_type: 'link'
    });
  }
  return rows;
}

function extractAssets(markdown) {
  const rows = [];
  const obsidianRe = /!\[\[([^\]]+)\]\]/g;
  const mdRe = /!\[[^\]]*\]\(([^)]+)\)/g;
  let match;
  while ((match = obsidianRe.exec(String(markdown || '')))) {
    const assetPath = String(match[1] || '').trim();
    if (assetPath) rows.push(assetPath);
  }
  while ((match = mdRe.exec(String(markdown || '')))) {
    const assetPath = String(match[1] || '').trim();
    if (assetPath) rows.push(assetPath);
  }
  return Array.from(new Set(rows));
}

function guessAssetMimeType(assetPath) {
  const cleanPath = String(assetPath || '').split(/[?#]/)[0].toLowerCase();
  if (cleanPath.endsWith('.png')) return 'image/png';
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanPath.endsWith('.gif')) return 'image/gif';
  if (cleanPath.endsWith('.webp')) return 'image/webp';
  if (cleanPath.endsWith('.svg')) return 'image/svg+xml';
  if (cleanPath.endsWith('.pdf')) return 'application/pdf';
  if (cleanPath.endsWith('.md') || cleanPath.endsWith('.markdown')) return 'text/markdown';
  if (cleanPath.endsWith('.txt')) return 'text/plain';
  return 'application/octet-stream';
}

function assetRoleForMime(mimeType) {
  return String(mimeType || '').startsWith('image/') ? 'image' : 'attachment';
}

function extractClaims(markdown) {
  const rows = [];
  const re = /\[claim:([A-Za-z0-9_.:-]+)\]\s*([^\n]+)/g;
  let match;
  while ((match = re.exec(String(markdown || '')))) {
    const claimId = String(match[1] || '').trim();
    const claimText = String(match[2] || '').replace(/^[-*]\s*/, '').trim();
    if (!claimId || !claimText) continue;
    rows.push({
      claim_id: claimId,
      claim_text: claimText,
      claim_type: 'assertion',
      confidence: 1,
      status: claimText.toLowerCase().includes('unsupported') ? 'unsupported' : 'active'
    });
  }
  return rows;
}

function parseEvidenceLine(line) {
  const sourceMatch = String(line || '').match(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/);
  const claimMatch = String(line || '').match(/(?:supports|refutes|for)\s+([A-Za-z0-9_.:-]+)/i);
  const locatorMatch = String(line || '').match(/locator=["']([^"']+)["']/i);
  const offsetMatch = String(line || '').match(/quote_offset=([-0-9]+)/i);
  const lengthMatch = String(line || '').match(/quote_length=([0-9]+)/i);
  return {
    claim_id: claimMatch ? claimMatch[1] : '',
    source_path: sourceMatch ? sourceMatch[1] : '',
    locator: locatorMatch ? locatorMatch[1] : '',
    quote_offset: offsetMatch ? Number(offsetMatch[1]) : -1,
    quote_length: lengthMatch ? Number(lengthMatch[1]) : 0
  };
}

function extractEvidence(markdown) {
  const rows = [];
  const re = /\[evidence:([A-Za-z0-9_.:-]+)\]([^\n]+)/g;
  let match;
  while ((match = re.exec(String(markdown || '')))) {
    const evidenceId = String(match[1] || '').trim();
    const parsed = parseEvidenceLine(match[2] || '');
    if (!evidenceId) continue;
    rows.push({
      claim_id: parsed.claim_id || '',
      evidence_id: evidenceId,
      source_path: parsed.source_path,
      source_revision: 1,
      source_hash: '',
      usage_type: 'evidence',
      citation_label: '',
      locator: parsed.locator,
      quote_offset: Number.isFinite(parsed.quote_offset) ? parsed.quote_offset : -1,
      quote_length: Number.isFinite(parsed.quote_length) ? parsed.quote_length : 0,
      evidence_quote: '',
      confidence: 1
    });
  }
  return rows;
}

function buildDocInput(input: any = {}) {
  const title = String(input.title || titleFromMarkdown(input.body_markdown || input.bodyMarkdown, '') || 'Untitled').trim();
  const layer = String(input.layer || 'wiki').trim();
  const type = String(input.type || (layer === 'raw' ? 'source' : 'concept')).trim();
  const bodyMarkdown = String(input.body_markdown || input.bodyMarkdown || '');
  const bodyText = String(input.body_text || input.bodyText || normalizeBodyText(bodyMarkdown));
  const tags = splitTags(input.tags || input.tags_json || input.tagsText);
  const pathValue = normalizePath(input.path, title, layer, type);
  const category = String(input.category || input.category_text || input.categoryText || (layer === 'wiki' ? type : '')).trim();
  const sortOrder = Number(input.sort_order ?? input.sortOrder ?? 0);
  const managementModeInput = Object.prototype.hasOwnProperty.call(input, 'management_mode')
    ? input.management_mode
    : input.managementMode;
  const managementMode = managementModeForLayer(layer, managementModeInput);
  return {
    id: String(input.id || randomId('doc')),
    layer,
    type,
    path: pathValue,
    category,
    sort_order: Number.isFinite(sortOrder) ? Math.max(0, Math.floor(sortOrder)) : 0,
    title,
    source_uri: String(input.source_uri || input.sourceUri || ''),
    mime_type: String(input.mime_type || input.mimeType || 'text/markdown'),
    output_format: String(input.output_format || input.outputFormat || 'markdown'),
    body_markdown: bodyMarkdown,
    body_text: bodyText,
    summary: String(input.summary || '').trim(),
    tags_json: JSON.stringify(tags),
    tags_text: tags.join(' '),
    status: String(input.status || 'active'),
    management_mode: managementMode,
    freshness_status: String(input.freshness_status || input.freshnessStatus || 'current'),
    immutable: Number(input.immutable || 0) ? 1 : 0,
    content_hash: sha256(bodyMarkdown),
    source_revision: Math.max(1, Number(input.source_revision || input.sourceRevision || 1) || 1),
    revision: Math.max(1, Number(input.revision || 1) || 1)
  };
}

module.exports = {
  WIKI_MANAGEMENT_MODES,
  SYSTEM_PAGE_PATHS,
  SYSTEM_GENERATED_PAGE_PATHS,
  normalizeBodyText,
  titleFromMarkdown,
  slugify,
  normalizePath,
  assertSafeWikiPath,
  normalizeFolderPath,
  folderNameFromPath,
  folderLayerFromPath,
  managementModeForLayer,
  fileNameFromWikiPath,
  normalizeTreeParentPath,
  splitTags,
  uniqueTags,
  tagsFromRow,
  extractLinks,
  extractAssets,
  guessAssetMimeType,
  assetRoleForMime,
  extractClaims,
  extractEvidence,
  buildDocInput
};
