const { getDocByPath, getDocById } = require('./documentDb');
const { normalizeBodyText } = require('./documentFields');
const { insertDocRow, updateDocRow } = require('./documentWrites');
const { isoNow } = require('./rowValues');

function ensureSeedDoc(db, input) {
  const existing = getDocByPath(db, input.path);
  if (existing) return existing;
  return insertDocRow(db, input);
}

function schemaSeed() {
  return `# LLM Wiki Schema

## Role split

- Humans write or import content in the Wiki editor, review generated drafts, and explicitly save Wiki pages.
- The LLM organizes and checks Wiki drafts against internal input snapshots, preserving text, images, links and provenance.
- Input snapshots are internal conversion and recovery data, not separately managed Source documents. Legacy raw records and their links remain readable and restorable.
- Wiki pages use one management mode: llm_managed, human_curated, or hybrid. Human-authored content must not be silently discarded.

## Page conventions

- Legacy original path (compatibility only): raw/<slug>.md
- Source summary path: wiki/sources/<slug>.md
- Concept path: wiki/concepts/<slug>.md
- Entity path: wiki/entities/<slug>.md
- Query page path: wiki/queries/<slug>.md
- Internal links use [[path]] or [[path|label]].

## Enforced rules

\`\`\`wiki-rules
{"allowedTypes":["source_summary","concept","entity","synthesis","query"],"allowedCategories":["sources","source_summary","concepts","concept","entities","entity","syntheses","synthesis","queries","query"],"allowedManagementModes":["llm_managed","human_curated","hybrid"],"requiredFields":["summary","category"],"evidenceRequiredForClaims":true}
\`\`\`

## Ingest workflow

1. Open a Wiki draft or import a file, clipboard content or URL into the same editor.
2. Preserve input snapshots, spans, hashes and attachments for review and recovery.
3. Optionally organize and check the content, then save the Wiki drafts.
4. New imports must not create standalone raw documents.
5. Synchronize search projections after saving; preserve human edits and conflict checks.

## Direct edit workflow

1. Direct human edits are allowed for wiki pages.
2. Preserve claims, evidence, source links, and human text unless the edit explicitly replaces them.
3. Keep only the current page body while retaining lightweight edit metadata for conflicts and freshness.
4. LLM edits start from the existing page and linked sources, then return a reviewable change set.

## Maintenance and lint

- Freshness is independent from publication status. For legacy source-linked Wikis, retain revision/hash comparisons during backup and restore.
- Report stale dependencies, orphan pages, broken links, duplicate titles or paths, missing evidence, and vector mismatches.
- Resolve findings by updating source-backed pages or explicitly curating them; do not silently suppress findings.

## Query workflow

1. Search saved, eligible Wiki pages. Input snapshots, unsaved drafts and legacy raw records are excluded from ordinary RAG.
2. Cite retrieved Wiki pages; use original provenance only to explain their origins.
3. Offer to file valuable answers as reviewed wiki/queries/<slug>.md change sets.

`;
}

function wikiIndexMarkdown(db) {
  const rows = db.prepare(
    `SELECT path, title, category, type, summary FROM wiki_docs
     WHERE layer = 'wiki' AND status = 'active'
     ORDER BY CASE WHEN category != '' THEN category WHEN type != '' THEN type ELSE 'uncategorized' END,
              sort_order ASC, path ASC`
  ).all();
  if (!rows.length) return '# Wiki Index\n\n_No active Wiki pages._\n';
  const sections = new Map();
  for (const row of rows) {
    const category = String(row.category || row.type || 'uncategorized').trim() || 'uncategorized';
    const bucket = sections.get(category) || [];
    const label = String(row.title || row.path).replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
    const summary = normalizeBodyText(row.summary || '').replace(/\s+/g, ' ').trim();
    bucket.push(`- [[${row.path}|${label}]]${summary ? ` - ${summary}` : ''}`);
    sections.set(category, bucket);
  }
  const lines = ['# Wiki Index', ''];
  for (const [category, items] of sections) {
    lines.push(`## ${category}`, '', ...items, '');
  }
  return `${lines.join('\n').trim()}\n`;
}

function rebuildWikiIndex(db) {
  const bodyMarkdown = wikiIndexMarkdown(db);
  let existing = getDocByPath(db, 'index.md');
  if (!existing) {
    return insertDocRow(db, {
      layer: 'system',
      type: 'index',
      path: 'index.md',
      title: 'Wiki Index',
      summary: 'Deterministic index of active Wiki pages',
      management_mode: 'system',
      body_markdown: bodyMarkdown,
      origin: 'system'
    }, { searchProjectionEnabled: false, revisionOrigin: 'system', changeSummary: 'rebuild wiki index' });
  }
  if (existing.layer !== 'system' || existing.type !== 'index' || existing.management_mode !== 'system') {
    db.prepare(
      `UPDATE wiki_docs SET layer = 'system', type = 'index', category = '', status = 'active',
       management_mode = 'system', freshness_status = 'current' WHERE id = ?`
    ).run(existing.id);
    existing = getDocById(db, existing.id);
  }
  if (existing.body_markdown === bodyMarkdown && existing.summary === 'Deterministic index of active Wiki pages') return existing;
  return updateDocRow(db, existing.id, {
    body_markdown: bodyMarkdown,
    summary: 'Deterministic index of active Wiki pages',
    management_mode: 'system',
    origin: 'system'
  }, {
    searchProjectionEnabled: false,
    revisionOrigin: 'system',
    changeSummary: 'rebuild wiki index',
    allowSystemPageMutation: true
  });
}

function appendLog(db, eventType, title, bullets = []) {
  const existing = getDocByPath(db, 'log.md');
  const date = isoNow().slice(0, 10);
  const entry = [`## [${date}] ${eventType} | ${title || 'LLM Wiki'}`, '', ...bullets.map((b) => `- ${b}`), ''].join('\n');
  if (!existing) {
    return insertDocRow(db, {
      layer: 'system',
      type: 'log',
      path: 'log.md',
      title: 'Log',
      summary: 'Wiki event timeline',
      body_markdown: `# Log\n\n${entry}`
    });
  }
  return updateDocRow(db, existing.id, {
    body_markdown: `${existing.body_markdown.trim()}\n\n${entry}`,
    summary: 'Wiki event timeline'
  }, {
    changeSummary: `append log ${eventType}`,
    revisionOrigin: 'system',
    searchProjectionEnabled: false,
    allowSystemPageMutation: true
  });
}

module.exports = {
  ensureSeedDoc,
  schemaSeed,
  rebuildWikiIndex,
  appendLog
};
