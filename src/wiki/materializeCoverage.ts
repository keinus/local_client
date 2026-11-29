const { tokenizeForSearch, countTokenMatches } = require('../textNormalization');
const { normalizeBodyText } = require('./documentFields');
const { sha256, asObject } = require('./rowValues');

const MATERIALIZE_COVERAGE_VERSION = 1;

function materializeSourceUnitKind(text, forcedKind = '') {
  if (forcedKind) return forcedKind;
  const value = String(text || '').trim();
  if (/^ {0,3}(?:```|~~~)/.test(value) || /^(?: {4}|\t)/.test(value)) return 'code';
  if (/^#{1,6}\s+/.test(value)) return 'heading';
  if (/^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(value)) return 'list';
  if (/^\s*\|.*\|\s*$/m.test(value)) return 'table';
  if (/^\s*>/.test(value)) return 'blockquote';
  if (/\b(?:ERROR|Exception|Traceback|unsupported|failed)\b[:\s]/i.test(value)) return 'error';
  if (/^\s*(?:CREATE|ALTER|DROP|SELECT|INSERT|UPDATE|DELETE|MATCH|GRAPH_TABLE|WITH|EXPLAIN|npm|node|git|curl|docker|kubectl|psql)\b/i.test(value)) return 'command';
  return 'paragraph';
}

function materializeExactLiterals(text, kind = '') {
  const value = String(text || '');
  const literals = [];
  const push = (item) => {
    const normalized = String(item || '').trim();
    if (normalized && normalized.length <= 320 && !literals.includes(normalized)) literals.push(normalized);
  };
  const patterns = [
    /`([^`\n]{1,300})`/g,
    /\bhttps?:\/\/[^\s<>()]+/gi,
    /(?:^|[\s"'(])([A-Za-z]:\\[^\r\n"'<>|]+|(?:\.{0,2}\/)?[\w.-]+(?:\/[\w.@%+~=-]+)+)/gm,
    /(?:\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b|\d{4}년\s*\d{1,2}월\s*\d{1,2}일)/g,
    /\b(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*(?:Z|[+-]\d{2}:\d{2}))?\b/g,
    /\b[A-Za-z][A-Za-z0-9]*(?:[_:][A-Za-z0-9][A-Za-z0-9_.:-]{1,100}|-\d{2,}[A-Za-z0-9-]*)\b/g,
    /\b(?:v?\d+\.\d+(?:\.\d+)*(?:[-+][A-Za-z0-9.-]+)?|CVE-\d{4}-\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{12,})\b/gi,
    /\b\d+(?:[.,]\d+)*(?:%|ms|s|KB|MB|GB|TB|개|건)\b/gi
  ];
  for (const pattern of patterns) {
    for (const match of value.matchAll(pattern)) push(match[1] || match[0]);
  }
  for (const match of value.matchAll(/\b\d{1,9}\b/g)) {
    const start = Number(match.index || 0);
    const end = start + String(match[0] || '').length;
    const adjacent = `${value[start - 1] || ''}${value[end] || ''}`;
    if (/[A-Za-z0-9_.:/-]/.test(adjacent)) continue;
    push(match[0]);
  }
  if (['code', 'command', 'table'].includes(String(kind))) {
    for (const line of value.split(/\r?\n/)) {
      if (String(kind) === 'table') {
        for (const cell of line.split('|').map((cell) => cell.trim()).filter(Boolean)) push(cell);
      } else if (line.trim()) {
        push(line);
      }
      if (literals.length >= 24) break;
    }
  }
  return literals.slice(0, 24);
}

function materializeMarkdownLines(source) {
  const rows = [];
  let cursor = 0;
  while (cursor < source.length) {
    const newline = source.indexOf('\n', cursor);
    const end = newline >= 0 ? newline + 1 : source.length;
    let contentEnd = newline >= 0 ? newline : source.length;
    if (contentEnd > cursor && source[contentEnd - 1] === '\r') contentEnd -= 1;
    rows.push({
      start: cursor,
      end,
      text: source.slice(cursor, contentEnd)
    });
    cursor = end;
  }
  return rows;
}

function materializeMarkdownBlocks(value) {
  const source = String(value || '');
  const rows = materializeMarkdownLines(source);
  const isBlank = (row) => !row || /^\s*$/.test(row.text);
  const isFence = (row) => row && row.text.match(/^ {0,3}(`{3,}|~{3,})/);
  const isList = (row) => row && /^ {0,3}(?:[-+*]|\d+[.)])(?:[ \t]+|$)/.test(row.text);
  const isIndented = (row) => row && /^(?: {2,}|\t)\S/.test(row.text);
  const isQuote = (row) => row && /^ {0,3}>/.test(row.text);
  const isAtxHeading = (row) => row && /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(row.text);
  const isThematicBreak = (row) => row && /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(row.text);
  const isTableDelimiter = (row) => row && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(row.text);
  const isPipeRow = (row) => row && row.text.includes('|');
  const isHtmlStart = (row) => row && /^\s*<(?:!--|\/?(?:address|article|aside|blockquote|details|dialog|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|script|section|style|summary|table|textarea|ul)\b)/i.test(row.text);
  const nextNonBlank = (start) => {
    let index = start;
    while (index < rows.length && isBlank(rows[index])) index += 1;
    return index;
  };

  const rawBlocks = [];
  let index = nextNonBlank(0);
  const prefix = rows.length && index < rows.length ? source.slice(0, rows[index].start) : source;
  while (index < rows.length) {
    const startIndex = index;
    let endIndex = index + 1;
    let kind = '';
    const line = rows[index];
    const fence = isFence(line);

    if (startIndex === nextNonBlank(0) && /^---\s*$/.test(line.text.replace(/^\uFEFF/, ''))) {
      kind = 'frontmatter';
      while (endIndex < rows.length) {
        const closing = rows[endIndex].text;
        endIndex += 1;
        if (/^(?:---|\.\.\.)\s*$/.test(closing)) break;
      }
    } else if (fence) {
      kind = 'code';
      const marker = fence[1][0];
      const minimum = fence[1].length;
      const closingPattern = new RegExp(`^ {0,3}${marker === '`' ? '`' : '~'}{${minimum},}\\s*$`);
      while (endIndex < rows.length) {
        const closing = rows[endIndex].text;
        endIndex += 1;
        if (closingPattern.test(closing)) break;
      }
    } else if (/^(?: {4}|\t)/.test(line.text)) {
      kind = 'code';
      while (endIndex < rows.length) {
        if (/^(?: {4}|\t)/.test(rows[endIndex].text)) {
          endIndex += 1;
          continue;
        }
        if (isBlank(rows[endIndex])) {
          const next = nextNonBlank(endIndex);
          if (next < rows.length && /^(?: {4}|\t)/.test(rows[next].text)) {
            endIndex = next;
            continue;
          }
        }
        break;
      }
    } else if (isPipeRow(line) && isTableDelimiter(rows[index + 1])) {
      kind = 'table';
      endIndex = index + 2;
      while (endIndex < rows.length && !isBlank(rows[endIndex]) && isPipeRow(rows[endIndex])) endIndex += 1;
    } else if (isList(line)) {
      kind = 'list';
      while (endIndex < rows.length) {
        if (isList(rows[endIndex]) || isIndented(rows[endIndex])) {
          endIndex += 1;
          continue;
        }
        if (!isBlank(rows[endIndex])) {
          const next = rows[endIndex];
          if (
            isFence(next) || isQuote(next) || isAtxHeading(next) || isThematicBreak(next)
            || isHtmlStart(next) || (isPipeRow(next) && isTableDelimiter(rows[endIndex + 1]))
          ) break;
          // CommonMark permits an unindented lazy continuation directly after
          // a list item. Keep it inside the compound list block.
          endIndex += 1;
          continue;
        }
        if (isBlank(rows[endIndex])) {
          const next = nextNonBlank(endIndex);
          if (next < rows.length && (isList(rows[next]) || isIndented(rows[next]))) {
            endIndex = next;
            continue;
          }
        }
        break;
      }
    } else if (isQuote(line)) {
      kind = 'blockquote';
      while (endIndex < rows.length) {
        if (isQuote(rows[endIndex])) {
          endIndex += 1;
          continue;
        }
        if (!isBlank(rows[endIndex])) {
          const next = rows[endIndex];
          if (
            isFence(next) || isList(next) || isAtxHeading(next) || isThematicBreak(next)
            || isHtmlStart(next) || (isPipeRow(next) && isTableDelimiter(rows[endIndex + 1]))
          ) break;
          // Lazy blockquote continuation lines do not repeat the `>` marker.
          endIndex += 1;
          continue;
        }
        if (isBlank(rows[endIndex])) {
          const next = nextNonBlank(endIndex);
          if (next < rows.length && isQuote(rows[next])) {
            endIndex = next;
            continue;
          }
        }
        break;
      }
    } else if (isHtmlStart(line)) {
      kind = 'html';
      const comment = /^\s*<!--/.test(line.text);
      const opaqueTag = line.text.match(/^\s*<(script|style|pre|textarea)\b/i)?.[1]?.toLowerCase() || '';
      const opaqueClosing = opaqueTag ? new RegExp(`<\\/${opaqueTag}\\s*>`, 'i') : null;
      while (endIndex < rows.length) {
        if (comment && rows[endIndex - 1].text.includes('-->')) break;
        if (opaqueClosing && opaqueClosing.test(rows[endIndex - 1].text)) break;
        if (!comment && !opaqueClosing && isBlank(rows[endIndex])) break;
        endIndex += 1;
      }
    } else if (isAtxHeading(line)) {
      kind = 'heading';
    } else if (isThematicBreak(line)) {
      kind = 'thematic_break';
    } else {
      kind = 'paragraph';
      while (endIndex < rows.length && !isBlank(rows[endIndex])) {
        const next = rows[endIndex];
        if (endIndex === startIndex + 1 && /^ {0,3}(?:=+|-+)\s*$/.test(next.text)) {
          kind = 'heading';
          endIndex += 1;
          break;
        }
        if (
          isFence(next) || isList(next) || isQuote(next) || isAtxHeading(next) || isThematicBreak(next)
          || isHtmlStart(next) || /^(?: {4}|\t)/.test(next.text)
          || (isPipeRow(next) && isTableDelimiter(rows[endIndex + 1]))
        ) break;
        endIndex += 1;
      }
    }

    const startOffset = rows[startIndex].start;
    const endOffset = rows[Math.max(startIndex, endIndex - 1)].end;
    const separatorEndIndex = nextNonBlank(endIndex);
    const separatorEndOffset = separatorEndIndex < rows.length ? rows[separatorEndIndex].start : source.length;
    const markdown = source.slice(startOffset, endOffset);
    rawBlocks.push({
      kind: materializeSourceUnitKind(markdown, kind),
      markdown,
      text: markdown,
      separatorAfter: source.slice(endOffset, separatorEndOffset),
      startOffset,
      endOffset
    });
    index = separatorEndIndex;
  }

  const occurrenceByHash = new Map();
  const blocks = rawBlocks.map((block, blockIndex) => {
    const hash = sha256(`${block.kind}\n${block.markdown}`);
    const occurrence = Number(occurrenceByHash.get(hash) || 0) + 1;
    occurrenceByHash.set(hash, occurrence);
    const blockId = `source-block-${hash.slice(0, 12)}-${Number(block.startOffset || 0).toString(36)}-${occurrence}`;
    return {
      blockId,
      unitId: blockId,
      index: blockIndex + 1,
      hash,
      ...block,
      exactLiterals: materializeExactLiterals(block.markdown, block.kind)
    };
  });
  return { prefix, blocks };
}

function materializeEvidenceTerms(value) {
  const ignored = new Set(['this', 'that', 'with', 'from', 'into', 'about', 'source', 'wiki', '문서', '원본', '대한']);
  return Array.from(new Set(
    (String(value || '').toLowerCase().match(/[a-z0-9가-힣][a-z0-9가-힣_.-]{1,}/g) || [])
      .filter((term) => term.length >= 2 && !ignored.has(term))
  ));
}

function materializeClaimRelevantToUnit(unit, claim) {
  const terms = tokenizeForSearch(normalizeBodyText(unit?.text || unit?.markdown || ''), {
    maxTokens: 24,
    dropStopwords: true
  });
  if (!terms.length) return true;
  const matched = countTokenMatches(String(claim?.bodyExcerpt || ''), terms);
  const required = Math.max(1, Math.min(8, Math.ceil(terms.length * 0.35)));
  return matched.length >= required;
}

function materializeLogicalCueMissing(unit, claim) {
  const source = normalizeBodyText(unit?.text || unit?.markdown || '');
  const target = normalizeBodyText(claim?.bodyExcerpt || '');
  const missing = [];
  const cueWindow = (value, match, stopAtBoundary = false) => {
    const text = String(value || '');
    const start = Math.max(0, Number(match.index || 0) - 48);
    let end = Math.min(text.length, Number(match.index || 0) + String(match[0] || '').length + 160);
    if (stopAtBoundary) {
      const cueEnd = Number(match.index || 0) + String(match[0] || '').length;
      const boundary = text.slice(cueEnd, end).search(/\b(?:except for|other than|excluding|except|only if|unless|provided that|if|when)\b/i);
      if (boundary >= 0) end = cueEnd + boundary;
    }
    return text.slice(start, end);
  };
  const compareCue = (label, sourcePattern, targetPattern, options: any = {}) => {
    const sourceMatch = source.match(sourcePattern);
    if (!sourceMatch) return;
    const targetMatch = target.match(targetPattern);
    if (!targetMatch) {
      missing.push(label);
      return;
    }
    if (String(sourceMatch[0] || '').toLowerCase() !== String(targetMatch[0] || '').toLowerCase()) {
      missing.push(`${label}_polarity`);
      return;
    }
    if (!options.comparePredicate) return;
    const sourceTerms = tokenizeForSearch(cueWindow(source, sourceMatch, options.stopAtBoundary === true), { maxTokens: 16, dropStopwords: true });
    const targetTerms = countTokenMatches(cueWindow(target, targetMatch, options.stopAtBoundary === true), sourceTerms);
    if (sourceTerms.some((term) => !targetTerms.includes(term))) missing.push(`${label}_predicate`);
  };
  compareCue('negation', /\b(?:do not|does not|did not|must not|shall not|cannot|can not|never|no|without)\b/i, /\b(?:do not|does not|did not|must not|shall not|cannot|can not|never|no|without)\b/i, { comparePredicate: true, stopAtBoundary: true });
  compareCue('negation', /(?:안\s+된(?:다|다고|다면)|지\s+않(?:는다|다|음|아|고)|하지\s+않(?:는다|다|음|아|고)|금지(?:한다|된다|됨)?|불가(?:하다|함)?|없(?:다|는|음)|못\s+\S+)/, /(?:안\s+된(?:다|다고|다면)|지\s+않(?:는다|다|음|아|고)|하지\s+않(?:는다|다|음|아|고)|금지(?:한다|된다|됨)?|불가(?:하다|함)?|없(?:다|는|음)|못\s+\S+)/, { comparePredicate: true, stopAtBoundary: true });
  compareCue('condition', /\b(?:only if|unless|provided that|if|when)\b/i, /\b(?:only if|unless|provided that|if|when)\b/i, { comparePredicate: true });
  compareCue('condition', /(?:경우에만|때에만|시에만|에만|이라면|라면|하면|할\s+때)/, /(?:경우에만|때에만|시에만|에만|이라면|라면|하면|할\s+때)/, { comparePredicate: true });
  compareCue('exception', /\b(?:except for|other than|excluding|except)\b/i, /\b(?:except for|other than|excluding|except)\b/i);
  compareCue('exception', /(?:제외하고|제외한|예외로|외에는|빼고)/, /(?:제외하고|제외한|예외로|외에는|빼고)/);
  const decisionPattern = /(?:\b(?:decision\s*[:\-]|(?:we\s+)?decided\s+(?:to\s+)?|(?:approve|reject)(?:d)?\s+(?:the\s+)?(?:plan|proposal|request|deployment)\b)|결정\s*[:：-]|(?:승인|거절|보류|연기)하기로\s+결정)/i;
  const sourceDecision = source.match(decisionPattern);
  if (sourceDecision) {
    const targetDecision = target.match(decisionPattern);
    const sourceTerms = tokenizeForSearch(cueWindow(source, sourceDecision), { maxTokens: 16, dropStopwords: true });
    const targetTerms = targetDecision ? countTokenMatches(cueWindow(target, targetDecision), sourceTerms) : [];
    if (!targetDecision || sourceTerms.some((term) => !targetTerms.includes(term))) missing.push('decision');
  }
  return missing;
}

function materializeCoverageReport(materialized, context: any = {}) {
  const sourceUnits = Array.isArray(context?.sourceUnits) ? context.sourceUnits : [];
  const unitById = new Map(sourceUnits.map((unit) => [String(unit.unitId || ''), unit]));
  const claims = [];
  for (const change of Array.isArray(materialized?.changes) ? materialized.changes : []) {
    if (change.changeType === 'delete') continue;
    const bodyMarkdown = String(change.bodyMarkdown || '');
    const body = {
      targetPath: String(change.path || ''),
      bodyMarkdown,
      visibleBodyMarkdown: bodyMarkdown.replace(/<!--[\s\S]*?-->/g, ' ')
    };
    for (const claim of Array.isArray(change.claims) ? change.claims : []) claims.push({ ...claim, ...body });
  }
  const claimsByUnitId = new Map();
  for (const claim of claims) {
    for (const sourceUnitId of Array.isArray(claim.sourceUnitIds) ? claim.sourceUnitIds : []) {
      const unitId = String(sourceUnitId || '');
      if (!unitId) continue;
      const rows = claimsByUnitId.get(unitId) || [];
      rows.push(claim);
      claimsByUnitId.set(unitId, rows);
    }
  }
  const omissionById = new Map<string, any>((Array.isArray(materialized?.omissions) ? materialized.omissions : [])
    .filter((row) => unitById.has(String(row?.unitId || '')))
    .map((row) => [String(row.unitId), row]));
  const units = sourceUnits.map((unit) => {
    const unitId = String(unit.unitId || '');
    const exactSourceText = String(unit.text || unit.markdown || '');
    const routedClaims = (claimsByUnitId.get(unitId) || [])
      .map((claim) => exactSourceText && claim.bodyMarkdown.includes(exactSourceText)
        ? { ...claim, bodyExcerpt: exactSourceText, sourceUnitPreservedVerbatim: true }
        : claim)
      .filter((claim) =>
        claim.status !== 'unsupported'
        && claim.bodyExcerpt
        && (claim.sourceUnitPreservedVerbatim || claim.visibleBodyMarkdown.includes(claim.bodyExcerpt))
        && materializeClaimRelevantToUnit(unit, claim)
      );
    const routedClaimRows = routedClaims.map((claim) => ({
      claim,
      logicalCueMissing: materializeLogicalCueMissing(unit, claim)
    }));
    const logicalCueMissing = Array.from(new Set(routedClaimRows.flatMap((row) => row.logicalCueMissing)));
    const mappedClaims = routedClaimRows
      .filter((row) => !row.logicalCueMissing.length)
      .map((row) => row.claim);
    const coveredBy = mappedClaims.map((claim) => ({
      targetPath: claim.targetPath,
      claimId: String(claim.claimId || ''),
      bodyExcerpt: claim.bodyExcerpt
    }));
    const literalMissing = (Array.isArray(unit.exactLiterals) ? unit.exactLiterals : []).filter((literal) =>
      !mappedClaims.some((claim) => claim.bodyMarkdown.includes(String(literal)))
    );
    const omission = omissionById.get(unitId) || null;
    const status = mappedClaims.length && !literalMissing.length ? 'covered' : omission ? 'omitted' : 'missing';
    return {
      unitId,
      index: Number(unit.index || 0),
      hash: String(unit.hash || ''),
      kind: String(unit.kind || 'paragraph'),
      text: String(unit.text || ''),
      startOffset: Number(unit.startOffset || 0),
      endOffset: Number(unit.endOffset || 0),
      exactLiterals: Array.isArray(unit.exactLiterals) ? unit.exactLiterals : [],
      literalMissing,
      logicalCueMissing,
      coveredBy,
      status,
      omissionReason: omission ? String(omission.reason || '') : '',
      omissionNote: omission ? String(omission.note || '') : ''
    };
  });
  const coveredCount = units.filter((unit) => unit.status === 'covered').length;
  const omittedCount = units.filter((unit) => unit.status === 'omitted').length;
  const missingCount = units.filter((unit) => unit.status === 'missing').length;
  return {
    version: MATERIALIZE_COVERAGE_VERSION,
    status: missingCount ? 'incomplete' : omittedCount ? 'omitted' : 'complete',
    sourceUnitCount: units.length,
    coveredCount,
    omittedCount,
    missingCount,
    coveragePercent: units.length ? Math.round((coveredCount / units.length) * 1000) / 10 : 100,
    units
  };
}

function revalidateMaterializeCoverageForApply(changeSet, item) {
  const coverage = asObject(changeSet?.coverage);
  if (Number(coverage.version || 0) !== MATERIALIZE_COVERAGE_VERSION) return coverage;
  const units = Array.isArray(coverage.units) ? coverage.units : [];
  const bodyMarkdown = String(item?.bodyMarkdown || '');
  const normalizedBody = normalizeBodyText(bodyMarkdown).toLowerCase();
  const nextUnits = units.map((unit) => {
    const original = asObject(unit);
    if (String(original.status || '') === 'omitted') return { ...original };
    const excerpts = (Array.isArray(original.coveredBy) ? original.coveredBy : [])
      .map((row) => normalizeBodyText(asObject(row).bodyExcerpt || '').toLowerCase())
      .filter(Boolean);
    const sourceText = normalizeBodyText(original.text || '').toLowerCase();
    const literalMissing = (Array.isArray(original.exactLiterals) ? original.exactLiterals : [])
      .filter((literal) => !bodyMarkdown.includes(String(literal)));
    const hasCoverageText = excerpts.some((excerpt) => normalizedBody.includes(excerpt))
      || Boolean(sourceText && normalizedBody.includes(sourceText));
    return {
      ...original,
      literalMissing,
      status: hasCoverageText && !literalMissing.length ? 'covered' : 'missing'
    };
  });
  const coveredCount = nextUnits.filter((unit) => unit.status === 'covered').length;
  const omittedCount = nextUnits.filter((unit) => unit.status === 'omitted').length;
  const missingCount = nextUnits.filter((unit) => unit.status === 'missing').length;
  return {
    ...coverage,
    status: missingCount ? 'incomplete' : omittedCount ? 'omitted' : 'complete',
    sourceUnitCount: nextUnits.length,
    coveredCount,
    omittedCount,
    missingCount,
    coveragePercent: nextUnits.length ? Math.round((coveredCount / nextUnits.length) * 1000) / 10 : 100,
    units: nextUnits
  };
}

module.exports = {
  MATERIALIZE_COVERAGE_VERSION,
  materializeMarkdownBlocks,
  materializeEvidenceTerms,
  materializeCoverageReport,
  revalidateMaterializeCoverageForApply
};
