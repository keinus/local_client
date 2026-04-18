const { tokenize } = require('./embedder');

const CHILD_TARGET_TOKENS = 520;
const CHILD_MAX_TOKENS = 720;
const CHILD_MAX_CHARS = 3200;
const PARENT_TARGET_TOKENS = 900;
const PARENT_MAX_TOKENS = 1400;
const PARENT_MAX_CHARS = 6400;
const OVERLAP_RATIO = 0.15;

function normalizeText(raw) {
  return String(raw || '').replace(/\r\n?/g, '\n');
}

function tokenCount(text) {
  return tokenize(text).length;
}

function compactWhitespace(text) {
  return String(text || '').replace(/\n{3,}/g, '\n\n').trim();
}

function buildExcerpt(text, maxChars = 240) {
  const normalized = compactWhitespace(text).replace(/\s+/g, ' ');
  if (!normalized) return '';
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 1))}…`;
}

function buildContextualText(title, sectionPath, bodyText) {
  const lines = [];
  const safeTitle = String(title || '').trim();
  const safeSectionPath = String(sectionPath || '').trim();
  if (safeTitle) lines.push(`Document: ${safeTitle}`);
  if (safeSectionPath) lines.push(`Section: ${safeSectionPath}`);
  lines.push('Content:');
  lines.push(compactWhitespace(bodyText));
  return lines.join('\n');
}

function defaultSectionPath(title, headings) {
  const path = [];
  const safeTitle = String(title || '').trim();
  if (safeTitle) path.push(safeTitle);
  for (const heading of headings || []) {
    const safe = String(heading || '').trim();
    if (!safe) continue;
    if (path.length > 0 && path[path.length - 1] === safe) continue;
    path.push(safe);
  }
  return path.join(' > ') || safeTitle || 'Document';
}

function computeLineOffsets(lines) {
  const offsets = [];
  let current = 0;
  for (const line of lines) {
    offsets.push(current);
    current += line.length + 1;
  }
  return offsets;
}

function makeBlock(type, text, startOffset, endOffset, extra = {}) {
  const normalized = compactWhitespace(text);
  return {
    type,
    text: normalized,
    startOffset,
    endOffset,
    tokens: tokenCount(normalized),
    ...extra
  };
}

function isBlank(line) {
  return /^\s*$/.test(line);
}

function isHeading(line) {
  const match = /^\s{0,3}(#{1,6})\s+(.*\S)?\s*$/.exec(line);
  if (!match) return null;
  return {
    level: match[1].length,
    text: String(match[2] || '').trim()
  };
}

function isFenceStart(line) {
  const match = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  return {
    marker: match[2]
  };
}

function isListItem(line) {
  return /^(\s*)([-*+]|\d+[.)])\s+/.test(line);
}

function isTableLine(line) {
  return /\|/.test(line);
}

function isTableDivider(line) {
  return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function isStructuralBoundary(line) {
  return Boolean(isHeading(line) || isFenceStart(line) || isListItem(line));
}

function splitParagraphText(text, startOffset, maxTokens, maxChars) {
  const src = compactWhitespace(text);
  if (!src) return [];
  if (tokenCount(src) <= maxTokens && src.length <= maxChars) {
    return [makeBlock('paragraph', src, startOffset, startOffset + src.length)];
  }

  const sentenceMatches = [...src.matchAll(/[^.!?\n]+(?:[.!?]+|$)|[^\n]+/g)];
  const units = sentenceMatches.length
    ? sentenceMatches.map((match) => ({
        text: String(match[0] || '').trim(),
        start: startOffset + Number(match.index || 0),
        end: startOffset + Number(match.index || 0) + String(match[0] || '').length
      }))
    : [
        {
          text: src,
          start: startOffset,
          end: startOffset + src.length
        }
      ];

  const out = [];
  let currentText = '';
  let currentStart = null;
  let currentEnd = null;

  function flush() {
    const normalized = compactWhitespace(currentText);
    if (!normalized) return;
    out.push(makeBlock('paragraph', normalized, currentStart, currentEnd));
    currentText = '';
    currentStart = null;
    currentEnd = null;
  }

  for (const unit of units) {
    if (!unit.text) continue;
    const candidate = currentText ? `${currentText} ${unit.text}` : unit.text;
    if (
      currentText &&
      (tokenCount(candidate) > maxTokens || candidate.length > maxChars)
    ) {
      flush();
    }

    if (!currentText) {
      currentText = unit.text;
      currentStart = unit.start;
      currentEnd = unit.end;
      continue;
    }

    currentText = `${currentText} ${unit.text}`;
    currentEnd = unit.end;
  }

  flush();

  if (out.length > 0) return out;

  const hardSplit = [];
  let pos = 0;
  while (pos < src.length) {
    const next = Math.min(src.length, pos + maxChars);
    const piece = src.slice(pos, next).trim();
    if (piece) {
      hardSplit.push(makeBlock('paragraph', piece, startOffset + pos, startOffset + next));
    }
    if (next >= src.length) break;
    pos = next;
  }
  return hardSplit;
}

function splitLineBasedBlock(block, maxTokens, maxChars) {
  const lines = String(block.text || '').split('\n');
  const out = [];
  let buffer = [];
  let currentStart = block.startOffset;
  let charCursor = block.startOffset;

  function flush(endOffset) {
    const text = compactWhitespace(buffer.join('\n'));
    if (!text) return;
    out.push(makeBlock(block.type, text, currentStart, endOffset));
    buffer = [];
  }

  for (const line of lines) {
    const lineEnd = charCursor + line.length;
    const candidate = compactWhitespace([...buffer, line].join('\n'));
    if (buffer.length > 0 && (tokenCount(candidate) > maxTokens || candidate.length > maxChars)) {
      flush(charCursor - 1);
      currentStart = charCursor;
    }
    buffer.push(line);
    charCursor = lineEnd + 1;
  }

  flush(block.endOffset);
  return out.length > 0 ? out : [block];
}

function splitOversizedBlock(block, maxTokens, maxChars) {
  if (!block || !block.text) return [];
  if (block.tokens <= maxTokens && block.text.length <= maxChars) {
    return [block];
  }
  if (block.type === 'paragraph') {
    return splitParagraphText(block.text, block.startOffset, maxTokens, maxChars);
  }
  return splitLineBasedBlock(block, maxTokens, maxChars);
}

function parseBlocks(text) {
  const src = normalizeText(text);
  const lines = src.split('\n');
  const offsets = computeLineOffsets(lines);
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (isBlank(line)) {
      index += 1;
      continue;
    }

    const heading = isHeading(line);
    if (heading) {
      blocks.push(
        makeBlock('heading', line, offsets[index], offsets[index] + line.length, {
          level: heading.level,
          heading: heading.text
        })
      );
      index += 1;
      continue;
    }

    const fence = isFenceStart(line);
    if (fence) {
      let end = index + 1;
      while (end < lines.length && !new RegExp(`^\\s*${fence.marker}\\s*$`).test(lines[end])) {
        end += 1;
      }
      if (end < lines.length) end += 1;
      const textBlock = lines.slice(index, end).join('\n');
      const endOffset = offsets[Math.max(index, end - 1)] + String(lines[Math.max(index, end - 1)] || '').length;
      blocks.push(makeBlock('code', textBlock, offsets[index], endOffset));
      index = end;
      continue;
    }

    if (isListItem(line)) {
      let end = index + 1;
      while (end < lines.length) {
        const next = lines[end];
        if (isBlank(next)) break;
        if (isHeading(next) || isFenceStart(next)) break;
        if (isListItem(next) || /^\s+/.test(next)) {
          end += 1;
          continue;
        }
        break;
      }
      const textBlock = lines.slice(index, end).join('\n');
      const endOffset = offsets[Math.max(index, end - 1)] + String(lines[Math.max(index, end - 1)] || '').length;
      blocks.push(makeBlock('list', textBlock, offsets[index], endOffset));
      index = end;
      continue;
    }

    if (isTableLine(line) && (isTableDivider(lines[index + 1] || '') || isTableLine(lines[index + 1] || ''))) {
      let end = index + 1;
      while (end < lines.length && !isBlank(lines[end]) && isTableLine(lines[end])) {
        end += 1;
      }
      const textBlock = lines.slice(index, end).join('\n');
      const endOffset = offsets[Math.max(index, end - 1)] + String(lines[Math.max(index, end - 1)] || '').length;
      blocks.push(makeBlock('table', textBlock, offsets[index], endOffset));
      index = end;
      continue;
    }

    let end = index + 1;
    while (end < lines.length) {
      const next = lines[end];
      if (isBlank(next) || isStructuralBoundary(next)) break;
      if (isTableLine(next) && (isTableDivider(lines[end + 1] || '') || isTableLine(lines[end + 1] || ''))) break;
      end += 1;
    }
    const textBlock = lines.slice(index, end).join('\n');
    const endOffset = offsets[Math.max(index, end - 1)] + String(lines[Math.max(index, end - 1)] || '').length;
    blocks.push(makeBlock('paragraph', textBlock, offsets[index], endOffset));
    index = end;
  }

  return blocks;
}

function buildSections(title, blocks) {
  const sections = [];
  let headingStack = [];
  let currentBlocks = [];
  let pendingHeadingBlocks = [];

  function flush() {
    if (currentBlocks.length === 0) return;
    sections.push({
      sectionPath: defaultSectionPath(title, headingStack),
      headings: [...headingStack],
      blocks: currentBlocks
    });
    currentBlocks = [];
  }

  for (const block of blocks) {
    if (block.type === 'heading') {
      flush();
      const level = Math.max(1, Math.min(Number(block.level || 1), 6));
      headingStack = headingStack.slice(0, level - 1);
      headingStack[level - 1] = String(block.heading || '').trim();
      pendingHeadingBlocks.push(block);
      continue;
    }

    if (currentBlocks.length === 0 && pendingHeadingBlocks.length > 0) {
      currentBlocks = [...pendingHeadingBlocks];
      pendingHeadingBlocks = [];
    }
    currentBlocks.push(block);
  }

  flush();

  if (pendingHeadingBlocks.length > 0) {
    sections.push({
      sectionPath: defaultSectionPath(title, headingStack),
      headings: [...headingStack],
      blocks: [...pendingHeadingBlocks]
    });
  }

  if (sections.length === 0 && compactWhitespace(title)) {
    return [
      {
        sectionPath: String(title || '').trim(),
        headings: [],
        blocks: []
      }
    ];
  }

  return sections;
}

function prepareAtomicBlocks(sectionBlocks, maxTokens, maxChars) {
  const out = [];
  for (const block of sectionBlocks) {
    out.push(...splitOversizedBlock(block, maxTokens, maxChars));
  }
  return out.filter((block) => compactWhitespace(block.text));
}

function groupBlocks(blocks, targetTokens, maxTokens, maxChars, overlapRatio) {
  if (!Array.isArray(blocks) || blocks.length === 0) return [];
  const out = [];
  let start = 0;

  while (start < blocks.length) {
    let end = start;
    let usedTokens = 0;
    let usedChars = 0;

    while (end < blocks.length) {
      const next = blocks[end];
      const nextTokens = usedTokens + next.tokens;
      const nextChars = usedChars + next.text.length;
      if (end > start && (nextTokens > targetTokens || nextChars > maxChars)) break;
      if (nextTokens > maxTokens || nextChars > maxChars) break;
      usedTokens = nextTokens;
      usedChars = nextChars;
      end += 1;
    }

    if (end === start) {
      end = start + 1;
      usedTokens = blocks[start].tokens;
      usedChars = blocks[start].text.length;
    }

    const slice = blocks.slice(start, end);
    out.push({
      blocks: slice,
      tokens: usedTokens,
      chars: usedChars
    });

    if (end >= blocks.length) break;

    const overlapTargetTokens = Math.max(1, Math.floor(usedTokens * overlapRatio));
    let overlapStart = end;
    let overlapTokens = 0;
    while (overlapStart > start + 1 && overlapTokens < overlapTargetTokens) {
      overlapStart -= 1;
      overlapTokens += blocks[overlapStart].tokens;
    }
    start = overlapStart;
  }

  return out;
}

function hashOf(crypto, input) {
  return crypto.createHash('sha256').update(String(input || '')).digest('hex');
}

function lineNumberAtOffset(text, offset) {
  const limit = Math.max(0, Math.min(String(text || '').length, Number(offset || 0)));
  return String(text || '')
    .slice(0, limit)
    .split('\n').length;
}

function buildDocChunks({
  crypto,
  kbId,
  docId,
  sourceUri,
  sourceType,
  title,
  text,
  tags
}) {
  const normalizedText = normalizeText(text);
  const parsedBlocks = parseBlocks(normalizedText);
  const sections = buildSections(title, parsedBlocks);
  const parentRows = [];
  const childRows = [];
  const normalizedTags = Array.isArray(tags) && tags.length > 0 ? tags : null;
  const now = new Date().toISOString();
  let parentSeq = 0;
  let childSeq = 0;

  for (const section of sections) {
    const atomicBlocks = prepareAtomicBlocks(section.blocks, CHILD_MAX_TOKENS, CHILD_MAX_CHARS);
    if (atomicBlocks.length === 0) continue;

    const parentGroups = groupBlocks(
      atomicBlocks,
      PARENT_TARGET_TOKENS,
      PARENT_MAX_TOKENS,
      PARENT_MAX_CHARS,
      0
    );

    for (const parentGroup of parentGroups) {
      const parentId = `${docId}:p:${++parentSeq}`;
      const parentBody = compactWhitespace(parentGroup.blocks.map((block) => block.text).join('\n\n'));
      const parentStart = Number(parentGroup.blocks[0]?.startOffset || 0);
      const parentEnd = Number(parentGroup.blocks[parentGroup.blocks.length - 1]?.endOffset || parentStart);
      const headingsText = defaultSectionPath(title, section.headings);
      const parentContext = buildContextualText(title, headingsText, parentBody);
      const parentRow = {
        kb_id: kbId,
        doc_id: docId,
        parent_id: parentId,
        source_uri: sourceUri,
        source_type: sourceType,
        title: title || '',
        ...(normalizedTags ? { tags: normalizedTags } : {}),
        headings_text: headingsText,
        section_path: headingsText,
        sequence_no: parentSeq,
        start_offset: parentStart,
        end_offset: parentEnd,
        start_line: lineNumberAtOffset(normalizedText, parentStart),
        end_line: lineNumberAtOffset(normalizedText, parentEnd),
        page_no: 0,
        body_text: parentBody,
        raw_body_text: parentBody,
        retrieval_text: parentContext,
        contextual_text: parentContext,
        excerpt: buildExcerpt(parentBody),
        hash: hashOf(crypto, `${docId}|${parentId}|${parentBody}`),
        created_at: now,
        updated_at: now
      };
      parentRows.push(parentRow);

      const childGroups = groupBlocks(
        parentGroup.blocks,
        CHILD_TARGET_TOKENS,
        CHILD_MAX_TOKENS,
        CHILD_MAX_CHARS,
        OVERLAP_RATIO
      );

      for (const childGroup of childGroups) {
        const bodyText = compactWhitespace(childGroup.blocks.map((block) => block.text).join('\n\n'));
        const startOffset = Number(childGroup.blocks[0]?.startOffset || parentStart);
        const endOffset = Number(childGroup.blocks[childGroup.blocks.length - 1]?.endOffset || startOffset);
        const contextualText = buildContextualText(title, headingsText, bodyText);
        childRows.push({
          kb_id: kbId,
          doc_id: docId,
          chunk_id: `${docId}:c:${++childSeq}`,
          parent_id: parentId,
          source_uri: sourceUri,
          source_type: sourceType,
          title: title || '',
          ...(normalizedTags ? { tags: normalizedTags } : {}),
          headings_text: headingsText,
          section_path: headingsText,
          sequence_no: childSeq,
          start_offset: startOffset,
          end_offset: endOffset,
          start_line: lineNumberAtOffset(normalizedText, startOffset),
          end_line: lineNumberAtOffset(normalizedText, endOffset),
          page_no: 0,
          prev_chunk_id: '',
          next_chunk_id: '',
          body_text: bodyText,
          raw_body_text: bodyText,
          retrieval_text: contextualText,
          contextual_text: contextualText,
          text: contextualText,
          excerpt: buildExcerpt(bodyText),
          token_count: tokenCount(contextualText),
          hash: hashOf(crypto, `${docId}|${parentId}|${childSeq}|${bodyText}`),
          created_at: now,
          updated_at: now
        });
      }
    }
  }

  for (let i = 0; i < childRows.length; i += 1) {
    childRows[i].prev_chunk_id = i > 0 ? childRows[i - 1].chunk_id : '';
    childRows[i].next_chunk_id = i + 1 < childRows.length ? childRows[i + 1].chunk_id : '';
  }

  return {
    parentRows,
    childRows,
    stats: {
      parent_chunks: parentRows.length,
      child_chunks: childRows.length
    }
  };
}

module.exports = {
  CHILD_TARGET_TOKENS,
  CHILD_MAX_TOKENS,
  CHILD_MAX_CHARS,
  PARENT_TARGET_TOKENS,
  PARENT_MAX_TOKENS,
  PARENT_MAX_CHARS,
  OVERLAP_RATIO,
  buildContextualText,
  buildDocChunks,
  buildExcerpt
};
