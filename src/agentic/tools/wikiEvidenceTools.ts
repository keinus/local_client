const { createHash } = require('node:crypto');
const { getWikiDoc, listWikiEvidencePage } = require('../../wikiStore');

function isSafeWikiPath(value) {
  const path = String(value || '').trim().replaceAll('\\', '/');
  return path.startsWith('wiki/') && path.endsWith('.md') && !path.includes('\0')
    && !path.split('/').some((part) => !part || part === '.' || part === '..');
}

function isApprovedWikiDoc(row) {
  return String(row?.layer || '') === 'wiki' && String(row?.status || 'active') === 'active'
    && String(row?.freshness_status || row?.freshnessStatus || 'current') === 'current';
}

function assertApprovedWikiDoc(row, path = '') {
  if (!isApprovedWikiDoc(row)) throw new Error(`wiki_doc_not_approved:${path || row?.path || ''}:${row?.freshness_status || 'unknown'}`);
}

function integer(value, fallback, min, max, name) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`invalid_wiki_read:${name}`);
  return value;
}

function mergeReadRanges(ranges, start, end) {
  const merged = [];
  for (const range of [...ranges, [start, end]].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

function documentIdentity(doc) {
  const body = String(doc.body_markdown ?? doc.bodyMarkdown ?? '');
  return { body, contentHash: createHash('sha256').update(body).digest('hex'), revision: Number(doc.revision || 0) };
}

function createWikiEvidenceTools(options: any = {}) {
  const reads = new Map<string, any>();
  const config = { wiki: options.wikiConfig || {} };
  const spec = (name, description, properties, required = []) => ({ type: 'function', function: {
    name, description, parameters: { type: 'object', properties, required, additionalProperties: false }
  } });
  const pathSchema = { type: 'string', minLength: 1, description: 'Approved Wiki path, for example wiki/reports/annual.md.' };
  const hashSchema = { type: 'string', pattern: '^[a-f0-9]{64}$', description: 'contentHash returned by wiki_get_doc.' };
  function checkAbort(ctx) {
    if (ctx?.signal?.aborted) { const error = new Error('agentic_tool_aborted'); error.name = 'AbortError'; throw error; }
  }
  function readDoc(value) {
    const path = String(value || '').trim().replaceAll('\\', '/');
    if (!isSafeWikiPath(path)) throw new Error('invalid_wiki_path');
    const doc = getWikiDoc(options.dataRoot, path, config);
    if (!doc) throw new Error(`wiki_doc_not_found:${path}`);
    assertApprovedWikiDoc(doc, path);
    return doc;
  }
  function coverage(path, identity) {
    const previous = reads.get(path);
    const current = previous?.contentHash === identity.contentHash && previous?.revision === identity.revision;
    const ranges = current ? previous.ranges : [];
    const readChars = ranges.reduce((sum, [start, end]) => sum + end - start, 0);
    return { path, contentHash: identity.contentHash, revision: identity.revision, totalChars: identity.body.length,
      readChars, complete: Boolean(current && readChars === identity.body.length), stale: Boolean(previous && !current),
      nextUnreadOffset: ranges[0]?.[0] === 0 ? ranges[0][1] < identity.body.length ? ranges[0][1] : null : 0,
      ranges };
  }
  return {
    wiki_get_doc: {
      toolset: 'rag', readOnly: true,
      spec: spec('wiki_get_doc', 'Read exact Markdown from an approved Wiki document, preserving tables and whitespace. For full reading start at offset 0, then use pagination.nextOffset AND contentHash until hasMore=false. Offsets are UTF-16 characters, end exclusive. A changed document rejects continuation; restart at 0. coverage tracks delivered ranges, not model understanding. Search snippets are not full documents.', {
        path: pathSchema, offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 12000, description: 'Characters per page; default 8000.' }, contentHash: hashSchema
      }, ['path']),
      async execute(input: any = {}, ctx: any = {}) {
        checkAbort(ctx);
        const doc = readDoc(input.path);
        const identity = documentIdentity(doc);
        const { body, contentHash, revision } = identity;
        const offset = integer(input.offset, 0, 0, body.length, 'offset');
        const limit = integer(input.limit, Math.min(8000, Math.max(1, Math.floor(Number(options.maxOutputChars) || 8000))), 1, 12000, 'limit');
        if (offset > 0 && !input.contentHash) throw new Error('wiki_content_hash_required:reuse_contentHash_from_first_page');
        if (input.contentHash !== undefined && input.contentHash !== contentHash) throw new Error('wiki_doc_changed:restart_at_offset_0');
        if (offset > 0 && /[\uDC00-\uDFFF]/.test(body[offset]) && /[\uD800-\uDBFF]/.test(body[offset - 1])) throw new Error('invalid_wiki_read:surrogate_offset');
        let end = Math.min(body.length, offset + limit);
        if (end < body.length && /[\uDC00-\uDFFF]/.test(body[end]) && /[\uD800-\uDBFF]/.test(body[end - 1])) end += 1;
        const previous = reads.get(doc.path);
        const ranges = previous?.contentHash === contentHash && previous?.revision === revision ? previous.ranges : [];
        reads.set(doc.path, { contentHash, revision, ranges: mergeReadRanges(ranges, offset, end) });
        const startLine = body.slice(0, offset).split('\n').length;
        return {
          path: doc.path, source_uri: `wiki:${doc.path}`, title: doc.title, type: doc.type, layer: doc.layer,
          contentHash, revision, trust_level: 'approved_wiki',
          pagination: { offset, endOffset: end, totalChars: body.length, returnedChars: end - offset,
            hasMore: end < body.length, nextOffset: end < body.length ? end : null },
          citation: { path: doc.path, contentHash, startOffset: offset, endOffset: end, startLine,
            endLine: startLine + (body.slice(offset, end).match(/\n/g) || []).length },
          coverage: coverage(doc.path, identity),
          bodyMarkdown: body.slice(offset, end),
          summary: String(doc.summary || '').slice(0, 1200), tags: (doc.tags || []).slice(0, 20),
          links: (doc.links || []).slice(0, 20), evidence: (doc.evidence || []).slice(0, 20)
        };
      }
    },
    wiki_list_docs: {
      toolset: 'rag', readOnly: true,
      spec: spec('wiki_list_docs', 'Enumerate approved local Wiki documents in path order without relevance ranking or the 1000-search-result cap. Optional pathPrefix limits the folder. Continue using pagination.nextAfterPath until hasMore=false, preserving pathPrefix. This is a live listing; if documents change during a survey, repeat the listing. Does not enumerate external MCP sources or raw/unapproved documents.', {
        pathPrefix: { type: 'string', description: 'Folder prefix such as wiki/reports/; defaults to wiki/.' },
        afterPath: { type: 'string', description: 'pagination.nextAfterPath from previous page.' },
        limit: { type: 'integer', minimum: 1, maximum: 50 }
      }),
      async execute(input: any = {}, ctx: any = {}) {
        checkAbort(ctx);
        const prefix = String(input.pathPrefix ?? 'wiki/').replaceAll('\\', '/');
        if (!prefix.startsWith('wiki/') || prefix.includes('\0') || prefix.split('/').some(part => part === '.' || part === '..')) throw new Error('invalid_wiki_prefix');
        const afterPath = String(input.afterPath || '');
        if (afterPath && (!isSafeWikiPath(afterPath) || !afterPath.startsWith(prefix))) throw new Error('invalid_wiki_after_path');
        const limit = integer(input.limit, 25, 1, 50, 'limit');
        return listWikiEvidencePage(options.dataRoot, { pathPrefix: prefix, afterPath, limit }, config);
      }
    },
    rag_check_evidence: {
      toolset: 'rag', readOnly: true,
      spec: spec('rag_check_evidence', 'Before a source-based report, check reading coverage and exact quotations against CURRENT approved Wiki text. Pass paths to include unread required documents. Citations require an exact quote and the contentHash from reading. A successful check verifies quote presence in delivered source ranges, NOT semantic entailment, calculations, or the entire report. Correct failed checks, read missing ranges, and disclose unavailable evidence.', {
        paths: { type: 'array', maxItems: 50, items: pathSchema },
        citations: { type: 'array', maxItems: 50, items: { type: 'object', properties: {
          path: pathSchema, contentHash: hashSchema, quote: { type: 'string', minLength: 1, maxLength: 4000 },
          startOffset: { type: 'integer', minimum: 0, description: 'Optional exact occurrence to disambiguate repeated text.' }
        }, required: ['path', 'contentHash', 'quote'], additionalProperties: false } }
      }),
      async execute(input: any = {}, ctx: any = {}) {
        checkAbort(ctx);
        const citations = input.citations || [];
        if (!Array.isArray(citations) || citations.length > 50 || (input.paths !== undefined && (!Array.isArray(input.paths) || input.paths.length > 50))) throw new Error('invalid_rag_evidence_input');
        const paths = [...new Set<string>(input.paths || [...reads.keys()].slice(-50))];
        const documents = paths.map(path => {
          try { const doc = readDoc(path); return coverage(doc.path, documentIdentity(doc)); }
          catch (error) { return { path, complete: false, error: error.message }; }
        });
        const checks = citations.map(citation => {
          try {
            const doc = readDoc(citation.path);
            const identity = documentIdentity(doc);
            const quote = citation.quote;
            if (typeof quote !== 'string' || !quote.length || quote.length > 4000) throw new Error('invalid_quote');
            if (!citation.contentHash || citation.contentHash !== identity.contentHash) throw new Error('wiki_doc_changed_or_missing_hash');
            const state = coverage(doc.path, identity);
            const start = citation.startOffset === undefined ? identity.body.indexOf(quote) : integer(citation.startOffset, 0, 0, identity.body.length, 'startOffset');
            if (start < 0 || identity.body.slice(start, start + quote.length) !== quote) throw new Error('quote_not_found');
            if (citation.startOffset === undefined && identity.body.indexOf(quote, start + 1) >= 0) {
              let occurrenceCount = 0;
              const matchingOffsets = [];
              for (let position = start; position >= 0; position = identity.body.indexOf(quote, position + 1)) {
                occurrenceCount += 1;
                if (matchingOffsets.length < 5) matchingOffsets.push(position);
              }
              return { path: doc.path, verified: false, error: 'ambiguous_quote:provide_startOffset',
                occurrenceCount, matchingOffsets, matchingOffsetsTruncated: occurrenceCount > matchingOffsets.length };
            }
            if (!state.ranges.some(([a, b]) => a <= start && b >= start + quote.length)) throw new Error('quote_not_read:read_source_range_first');
            return { path: doc.path, verified: true, contentHash: identity.contentHash, startOffset: start, endOffset: start + quote.length };
          } catch (error) { return { path: citation?.path, verified: false, error: error.message }; }
        });
        return { documents, citations: checks, allQuotesVerified: checks.length > 0 && checks.every(row => row.verified),
          allDocumentsRead: documents.length > 0 && documents.every(row => row.complete),
          trackedDocuments: reads.size, omittedDocuments: input.paths ? 0 : Math.max(0, reads.size - paths.length),
          scope: 'Current local approved Wiki; delivered ranges only. Quote matching does not verify claim meaning or report completeness.' };
      }
    }
  };
}

module.exports = { createWikiEvidenceTools, mergeReadRanges, documentIdentity, isSafeWikiPath, isApprovedWikiDoc, assertApprovedWikiDoc };
