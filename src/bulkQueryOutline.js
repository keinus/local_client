const fs = require('node:fs');
const path = require('node:path');

const ARTICLE_SEGMENT_RE = /^(제\s*\d+\s*조(?:의\s*\d+)?)(?:\s*\(([^)\n]+)\))?$/u;
const CHAPTER_SEGMENT_RE = /^제\s*\d+\s*장\b.*$/u;

function loadJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function docParentsPath(dataRoot, kbId) {
  return path.join(String(dataRoot || ''), 'doc_kb', String(kbId || 'default'), 'parents.json');
}

function docChunksPath(dataRoot, kbId) {
  return path.join(String(dataRoot || ''), 'doc_kb', String(kbId || 'default'), 'chunks.json');
}

function compactWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function splitSectionPath(sectionPath) {
  return String(sectionPath || '')
    .split('>')
    .map((part) => String(part || '').trim())
    .filter(Boolean);
}

function articleMeta(sectionPath) {
  const segments = splitSectionPath(sectionPath);
  let articleKey = '';
  let articleHeading = '';
  let articleTitle = '';
  let chapterHeading = '';

  for (const segment of segments) {
    if (!chapterHeading && CHAPTER_SEGMENT_RE.test(segment)) chapterHeading = segment;
    const match = ARTICLE_SEGMENT_RE.exec(segment);
    if (match) {
      articleKey = String(match[1] || '').replace(/\s+/g, '');
      articleHeading = segment;
      articleTitle = String(match[2] || '').trim();
    }
  }

  return {
    article_key: articleKey,
    article_heading: articleHeading,
    article_title: articleTitle,
    chapter_heading: chapterHeading
  };
}

function unitId(sourceUri, kind, index) {
  return `${String(sourceUri || '')}#${String(kind || 'unit')}:${Number(index || 0) + 1}`;
}

function normalizeRow(row) {
  return {
    source_uri: String(row?.source_uri || ''),
    source_type: String(row?.source_type || ''),
    title: String(row?.title || ''),
    section_path: String(row?.section_path || row?.headings_text || ''),
    body_text: String(row?.body_text || row?.raw_body_text || row?.contextual_text || row?.text || ''),
    start_line: Number(row?.start_line || 0),
    end_line: Number(row?.end_line || 0),
    sequence_no: Number(row?.sequence_no || 0),
    parent_id: String(row?.parent_id || ''),
    chunk_id: String(row?.chunk_id || '')
  };
}

function markdownRowsFromSource(sourceRow) {
  const sourceUri = String(sourceRow?.source_uri || '');
  const sourceType = String(sourceRow?.source_type || '');
  const title = String(sourceRow?.title || '');
  const body = String(sourceRow?.body_markdown || sourceRow?.content || sourceRow?.body_text || '');
  if (!body.trim()) return [];

  const lines = body.split(/\r?\n/);
  const headings = [];
  lines.forEach((line, index) => {
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (match) {
      headings.push({
        level: match[1].length,
        title: String(match[2] || '').trim(),
        line: index + 1
      });
    }
  });

  if (!headings.length) {
    return [{
      source_uri: sourceUri,
      source_type: sourceType,
      title,
      section_path: title,
      body_text: body,
      start_line: 1,
      end_line: lines.length,
      sequence_no: 1,
      parent_id: '',
      chunk_id: `${sourceUri}#body`
    }];
  }

  const rows = [];
  const stack = [];
  headings.forEach((heading, index) => {
    while (stack.length && Number(stack[stack.length - 1].level || 0) >= heading.level) stack.pop();
    stack.push(heading);
    const endLine = headings[index + 1] ? headings[index + 1].line - 1 : lines.length;
    const bodyText = lines.slice(heading.line - 1, endLine).join('\n').trim();
    rows.push({
      source_uri: sourceUri,
      source_type: sourceType,
      title,
      section_path: stack.map((item) => item.title).join(' > '),
      body_text: bodyText,
      start_line: heading.line,
      end_line: endLine,
      sequence_no: index + 1,
      parent_id: '',
      chunk_id: `${sourceUri}#heading:${index + 1}`
    });
  });
  return rows;
}

function sourceRows(dataRoot, kbId, sourceUri) {
  const parents = loadJsonArray(docParentsPath(dataRoot, kbId))
    .map(normalizeRow)
    .filter((row) => row.source_uri === String(sourceUri || ''));
  const children = loadJsonArray(docChunksPath(dataRoot, kbId))
    .map(normalizeRow)
    .filter((row) => row.source_uri === String(sourceUri || ''));
  return {
    parents: parents.sort((a, b) => Number(a.start_line || 0) - Number(b.start_line || 0) || Number(a.sequence_no || 0) - Number(b.sequence_no || 0)),
    children: children.sort((a, b) => Number(a.start_line || 0) - Number(b.start_line || 0) || Number(a.sequence_no || 0) - Number(b.sequence_no || 0))
  };
}

function buildArticleUnits(rows, sourceOrder = 0) {
  const groups = new Map();
  for (const row of rows) {
    const meta = articleMeta(row.section_path);
    if (!meta.article_key) continue;
    const key = meta.article_key;
    const current = groups.get(key) || {
      unit_kind: 'article',
      source_uri: row.source_uri,
      source_type: row.source_type,
      source_title: row.title,
      section_path: row.section_path,
      article_key: meta.article_key,
      article_heading: meta.article_heading,
      article_title: meta.article_title,
      chapter_heading: meta.chapter_heading,
      start_line: row.start_line,
      end_line: row.end_line,
      outline_order: Number.MAX_SAFE_INTEGER,
      body_parts: []
    };
    current.start_line = Math.min(current.start_line, Number(row.start_line || current.start_line || 0));
    current.end_line = Math.max(current.end_line, Number(row.end_line || current.end_line || 0));
    current.outline_order = Math.min(current.outline_order, Number(row.start_line || current.outline_order || 0));
    current.body_parts.push(String(row.body_text || ''));
    groups.set(key, current);
  }

  const entries = [...groups.values()].sort((a, b) => Number(a.start_line || 0) - Number(b.start_line || 0));
  return entries.map((entry, index) => ({
    unit_id: unitId(entry.source_uri, 'article', index),
    unit_kind: 'article',
    source_uri: entry.source_uri,
    source_type: entry.source_type,
    source_title: entry.source_title,
    section_path: entry.section_path,
    label: entry.article_heading || entry.article_key,
    article_key: entry.article_key,
    article_title: entry.article_title,
    chapter_heading: entry.chapter_heading,
    start_line: entry.start_line,
    end_line: entry.end_line,
    outline_order: index,
    source_order: sourceOrder,
    body_text: entry.body_parts.join('\n\n').trim(),
    excerpt: compactWhitespace(entry.body_parts.join('\n\n')).slice(0, 360)
  }));
}

function buildHeadingUnits(rows, sourceOrder = 0) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(row.section_path || '').trim() || `row:${row.start_line}`;
    const current = groups.get(key) || {
      unit_kind: 'heading',
      source_uri: row.source_uri,
      source_type: row.source_type,
      source_title: row.title,
      section_path: row.section_path,
      label: splitSectionPath(row.section_path).slice(-1)[0] || row.title || key,
      start_line: row.start_line,
      end_line: row.end_line,
      body_parts: []
    };
    current.start_line = Math.min(current.start_line, Number(row.start_line || current.start_line || 0));
    current.end_line = Math.max(current.end_line, Number(row.end_line || current.end_line || 0));
    current.body_parts.push(String(row.body_text || ''));
    groups.set(key, current);
  }

  const entries = [...groups.values()].sort((a, b) => Number(a.start_line || 0) - Number(b.start_line || 0));
  return entries.map((entry, index) => ({
    unit_id: unitId(entry.source_uri, 'heading', index),
    unit_kind: 'heading',
    source_uri: entry.source_uri,
    source_type: entry.source_type,
    source_title: entry.source_title,
    section_path: entry.section_path,
    label: entry.label,
    article_key: articleMeta(entry.section_path).article_key,
    article_title: articleMeta(entry.section_path).article_title,
    chapter_heading: articleMeta(entry.section_path).chapter_heading,
    start_line: entry.start_line,
    end_line: entry.end_line,
    outline_order: index,
    source_order: sourceOrder,
    body_text: entry.body_parts.join('\n\n').trim(),
    excerpt: compactWhitespace(entry.body_parts.join('\n\n')).slice(0, 360)
  }));
}

function buildChunkUnits(rows, sourceOrder = 0) {
  return rows.map((row, index) => ({
    unit_id: unitId(row.source_uri, 'chunk', index),
    unit_kind: 'chunk',
    source_uri: row.source_uri,
    source_type: row.source_type,
    source_title: row.title,
    section_path: row.section_path,
    label: splitSectionPath(row.section_path).slice(-1)[0] || row.title || `chunk ${index + 1}`,
    article_key: articleMeta(row.section_path).article_key,
    article_title: articleMeta(row.section_path).article_title,
    chapter_heading: articleMeta(row.section_path).chapter_heading,
    start_line: row.start_line,
    end_line: row.end_line,
    outline_order: index,
    source_order: sourceOrder,
    body_text: String(row.body_text || ''),
    excerpt: compactWhitespace(row.body_text || '').slice(0, 360)
  }));
}

function unitsForSource(dataRoot, kbId, sourceRow, scanUnit = 'section', sourceOrder = 0) {
  const sourceUri = String(sourceRow?.source_uri || '');
  const inlineRows = markdownRowsFromSource(sourceRow);
  const rows = inlineRows.length
    ? { parents: inlineRows, children: [] }
    : sourceRows(dataRoot, kbId, sourceUri);
  const baseRows = rows.parents.length ? rows.parents : rows.children;
  if (!baseRows.length) return [];

  if (scanUnit === 'article') {
    const articleUnits = buildArticleUnits(baseRows, sourceOrder);
    if (articleUnits.length) return articleUnits;
  }
  if (scanUnit === 'chunk') {
    return buildChunkUnits(baseRows, sourceOrder);
  }
  return buildHeadingUnits(baseRows, sourceOrder);
}

function buildBulkQueryOutline({ dataRoot, kbId = 'default', sourceRows = [], scanUnit = 'section' }) {
  const units = [];
  const sources = [];
  (Array.isArray(sourceRows) ? sourceRows : []).forEach((row, index) => {
    const sourceUnits = unitsForSource(dataRoot, kbId, row, scanUnit, index);
    sources.push({
      source_uri: String(row?.source_uri || ''),
      title: String(row?.title || ''),
      source_type: String(row?.source_type || ''),
      unit_count: sourceUnits.length
    });
    units.push(...sourceUnits);
  });
  return {
    scan_unit: scanUnit,
    source_count: sources.length,
    unit_count: units.length,
    sources,
    units
  };
}

module.exports = {
  buildBulkQueryOutline,
  articleMeta,
  splitSectionPath
};
