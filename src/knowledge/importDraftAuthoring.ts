const { boundedText, fail, hash, id, json, now } = require('./contracts');
const { automaticWikiSizing } = require('./autoWikiPolicy');
const { sliceBlocks } = require('./documentIr');
const { fitGeneratedSections } = require('./imageAnalysis');
const wiki = require('../wikiStore');

function collectionPath(value) {
  const target = boundedText(String(value || '').trim().replaceAll('\\', '/').replace(/\/+$/g, ''), 400, 'collection_path');
  if (target && ((target !== 'wiki' && !target.startsWith('wiki/')) || target.includes('\0') || target.endsWith('.md')
    || target.split('/').some((part) => !part || part === '.' || part === '..'))) fail('knowledge_invalid_collection_path');
  return target;
}

function recoverSourceBody(body, item) {
  const spans = item.sourceSpans.filter((span) => span.role === 'primary').sort((a, b) => a.startUtf16 - b.startUtf16);
  const restored = spans.map((span) => {
    const value = body.slice(span.startUtf16, span.endUtf16);
    if (hash(value) !== span.hash) fail('knowledge_snapshot_corrupt');
    return value;
  }).join('');
  if (!restored.trim()) fail('knowledge_empty_document');
  return restored;
}

function prepareRecoveredDraft({item, source, sessionId, path, collection, parentSnapshotId, extraction, imageAnalysis}) {
  const last = source.ir.blocks.length - 1;
  const recovered = {...item, id: id('item'), included: true, first: 0, last, sourceRanges: [{first: 0, last}],
    sourceSpans: [{role: 'primary', startUtf16: 0, endUtf16: source.body.length, hash: hash(source.body)}],
    path: path || (collection || 'wiki') + '/' + wiki.slugify(item.title) + '-' + sessionId.slice(-12) + '.md'};
  const { validateWikiSizeReceipt, measureWikiSizeConservatively } = require('./wikiSizePolicy');
  if (validateWikiSizeReceipt(recovered).status !== 'verified') {
    recovered.sizeReceipt = measureWikiSizeConservatively(recovered).sizeReceipt;
  }
  return {wikiOnly: true, compositionVersion: 5, sizePolicy: recovered.sizePolicy,
    generationComplete: validateWikiSizeReceipt(recovered).status === 'verified', parentSnapshotId,
    snapshotDigest: source.snapshot.digest, planRevision: 1, draftRevision: 1, model: recovered.sizePolicy.model, mode: 'llm',
    autoSizing: {maxWikiTokens: 20000}, extraction: {...extraction, parentSnapshotId}, excludedSources: [], imageAnalysis, items: [recovered]};
}

function prepareGeneratedDraft(
  {sessionId, input, sourceTitle, snapshot, previousCompletedWikis},
  {composition, generated, result, maxChars, calls, imageAnalysis, imageMode, generationOptions, contextHash}
) {
  const sections = composition ? composition.items : fitGeneratedSections(result.sections, generated, maxChars).map((section) =>
    ({...section, body: sliceBlocks(generated.body, generated.ir, section.first, section.last)}));
  for (const section of sections) if (section.qualityReport) section.qualityReport.reviewedAt = now();
  const targetCollection = collectionPath(input.collectionPath);
  const suffix = sessionId.slice(-12);
  const importFolder = 'wiki/imported/' + (composition ? wiki.slugify(sourceTitle).slice(0, 60) + '-' : '') + suffix;
  const draft = {
    ...(previousCompletedWikis?.length ? {previousCompletedWikis} : {}),
    ...(input.wikiOnly ? {wikiOnly: true} : {}),
    autoSizing: [4, 5].includes(composition?.compositionVersion) ? {maxWikiTokens: 20000} : automaticWikiSizing(generated.body, maxChars),
    snapshotDigest: snapshot.digest, planRevision: 1, draftRevision: 1, mode: result.mode, model: result.model,
    calls, usage: result.usage || [], planningWarnings: result.warnings || [], extraction: json(snapshot.extraction_json),
    imageAnalysis, imageMode, generationOptions, generationContextHash: contextHash,
    ...(composition ? {
      compositionVersion: composition.compositionVersion, compositionPromptVersion: composition.promptVersion,
      ...(composition.compositionVersion === 5 ? {sizePolicy: composition.sizePolicy, generationComplete: composition.finished !== false,
        generationWarning: composition.pauseReason || ''} : {}),
      documentContext: composition.documentContext, excludedSources: composition.excludedSources, compositionAudit: composition.audit,
      ...(composition.qualityReport ? {qualityReport: composition.qualityReport} : {}),
      ...(composition.documentElements ? {documentElements: composition.documentElements} : {})
    } : {}),
    items: sections.map((section, index) => ({
      id: id('item'), ...section, included: true,
      path: (targetCollection || importFolder) + '/' + String(index + 1).padStart(3, '0') + '-' + wiki.slugify(section.title).slice(0, 80)
        + (targetCollection ? '-' + suffix : '') + '.md'
    }))
  };
  const importedPath = input.importBatch?.targetPath;
  if (importedPath) draft.items.forEach((item, index) => {
    item.path = index ? importedPath.replace(/\.md$/, '') + '-part-' + (index + 1) + '.md' : importedPath;
  });
  if (input.targetWiki && draft.items.length) draft.items[0].path = input.targetWiki.path;
  if (generationOptions.mode === 'structure' && draft.wikiOnly) {
    for (const item of draft.items) {
      item.tags = input.tags || [];
      item.summary = input.summary || '';
    }
    if (draft.items.length === 1) draft.items[0].title = sourceTitle;
  }
  return draft;
}

module.exports = { collectionPath, recoverSourceBody, prepareRecoveredDraft, prepareGeneratedDraft };
