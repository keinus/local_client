const { LIMITS, boundedText, fail, hash, id, json, revision } = require('./contracts');
const { itemReviewHash, validateDraft } = require('./coverageValidator');
const { sliceBlocks } = require('./documentIr');
const { withImageDescriptions } = require('./imageAnalysis');
const { ordinalRanges, sourceRanges } = require('./sourceRanges');

function reviewDetails(draft, body, ir, maxChars) {
  return {
    coverage: validateDraft(draft, body, ir, maxChars),
    blocks: ir.blocks.map((block) => ({id: block.id, ordinal: block.ordinal, heading: block.heading,
      preview: body.slice(block.startUtf16, Math.min(block.endUtf16, block.startUtf16 + 100))}))
  };
}

function validateGeneratedDraft(draft, body, ir, maxChars) {
  const coverage = validateDraft(draft, body, ir, maxChars);
  const reviewableIssues = ['image_analysis_confirmation_required', 'composition_confirmation_required'];
  if (draft.compositionVersion === 5) reviewableIssues.push('wiki_token_limit');
  if (!coverage.valid && coverage.issues.some((issue) => !reviewableIssues.includes(issue.code))) fail('knowledge_draft_coverage');
  return coverage;
}

function prepareApplySelection(input, draft, {snapshot, body, ir}, maxChars) {
  revision(draft.draftRevision, input.expectedDraftRevision);
  revision(draft.planRevision, input.expectedPlanRevision);
  if (snapshot.digest !== input.expectedSnapshotDigest) fail('knowledge_snapshot_conflict');
  const coverage = validateDraft(draft, body, ir, maxChars);
  if (!coverage.valid || coverage.digest !== input.reviewDigest) fail('knowledge_review_changed');
  const included = draft.items.filter((item) => item.included !== false);
  if (new Set(input.includedItemIds).size !== included.length || included.some((item) => !input.includedItemIds.includes(item.id))) fail('knowledge_apply_selection_changed');
  return {coverage, included};
}

function reviewItemDigest(item) {
  return hash(JSON.stringify([item.body, item.title, item.summary, item.tags, item.sourceSpans]));
}

function groupStoredReviewSpans(rows) {
  const groups = new Map<string, any>();
  for (const row of rows) {
    const details = json(row.details_json, {});
    if (![3, 4, 5].includes(details.version)) continue;
    const group = groups.get(row.snapshot_id) || {id: row.snapshot_id, spans: [], report: null};
    group.spans.push(...(details.spans || []));
    if (details.qualityReport) group.report = details.qualityReport;
    groups.set(row.snapshot_id, group);
  }
  return groups;
}

function storedReviewHistory(doc, groups) {
  return {docId: doc.id, title: doc.title, entries: [...groups.values()].filter((group) => group.report).map((group) => {
    const item = {id: doc.id, title: doc.title, summary: doc.summary || '', tags: json(doc.tags_json, []), body: doc.body_markdown,
      primaryElementIds: [...new Set(group.spans.filter((span) => span.role === 'primary').map((span) => span.elementId))], qualityReport: group.report};
    const { qualitySummary } = group.report.version === 4 ? require('./wikiComposerSimple') : require('./wikiComposerV3');
    return {id: group.id, item, quality: qualitySummary([item]), reviewedAt: group.report.reviewedAt || null};
  })};
}

function applyDraftMeasurements(draft, measurements) {
  const { validateWikiSizeReceipt } = require('./wikiSizePolicy');
  for (const measurement of measurements) {
    const item = draft.items.find((item) => item.id === measurement.id);
    item.sizeReceipt = measurement.sizeReceipt;
    if (measurement.sizePolicy) item.sizePolicy = measurement.sizePolicy;
  }
  draft.generationComplete = draft.items.every((item) => item.included === false || validateWikiSizeReceipt(item).status === 'verified');
}

function mergedSourceRanges(item, next) {
  return ordinalRanges([...sourceRanges(item), ...sourceRanges(next)].flatMap((range) =>
    Array.from({length: range.last - range.first + 1}, (_, index) => range.first + index)));
}

function mergeDraftItems(item, next, compositionVersion) {
  if (!next || item.included === false || next.included === false) fail('knowledge_adjacent_items_required');
  if (compositionVersion === 3) {
    if (item.qualityReport) {
      const left = item.qualityReport.independence?.questionSet;
      const right = next.qualityReport?.independence?.questionSet;
      const combined = left && right ? [...left, ...right]
        .filter((question, index, all) => all.findIndex((other) =>
          JSON.stringify([other.question, other.sourceIds]) === JSON.stringify([question.question, question.sourceIds])) === index)
        .map((question, index) => ({...question, id: 'q' + index})) : null;
      item.qualityReport.independence = {...item.qualityReport.independence, questionSet: combined};
    }
    item.primaryElementIds = [...item.primaryElementIds, ...next.primaryElementIds];
    item.contextElementIds = [...new Set([...item.contextElementIds, ...next.contextElementIds])].filter((id) => !item.primaryElementIds.includes(id));
    const spans = [...item.sourceSpans, ...next.sourceSpans];
    item.sourceSpans = spans.filter((span, index) => spans.findIndex((other) => other.elementId === span.elementId && other.role === span.role) === index
      && (span.role === 'primary' || !item.primaryElementIds.includes(span.elementId)));
    item.sourceRanges = mergedSourceRanges(item, next);
  } else if ([4, 5].includes(compositionVersion)) {
    item.sourceRanges = mergedSourceRanges(item, next);
    item.sourceSpans = [...item.sourceSpans, ...next.sourceSpans].filter((span, index, all) =>
      all.findIndex((other) => other.startUtf16 === span.startUtf16 && other.endUtf16 === span.endUtf16) === index);
  } else if (compositionVersion) {
    item.sourceRanges = [...sourceRanges(item), ...sourceRanges(next)].sort((a, b) => a.first - b.first);
  }
  item.body += (compositionVersion ? '\n\n' : '') + next.body;
  item.first = Math.min(item.first, next.first);
  item.last = Math.max(item.last, next.last);
  delete item.acceptedHash;
}

function applyDraftOperations(draft, operations, body, ir, maxChars) {
  const generated = [3, 4, 5].includes(draft.compositionVersion) ? {body, ir} : withImageDescriptions(body, ir, draft.imageAnalysis || []);
  for (const op of operations) {
    const index = draft.items.findIndex((item) => item.id === op.itemId);
    const item = draft.items[index];
    if (!item) fail('knowledge_item_not_found');
    if (op.type === 'metadata') {
      if (op.title != null) item.title = boundedText(op.title, 600, 'title');
      if (op.summary != null) item.summary = boundedText(op.summary, 2400, 'summary');
      if (op.path != null) item.path = boundedText(op.path, 600, 'path');
      if (op.tags != null) {
        if (!Array.isArray(op.tags) || op.tags.length > 20) fail('knowledge_tags_limit');
        item.tags = op.tags.map((tag) => boundedText(tag, 160, 'tag'));
      }
    } else if (op.type === 'body') {
      if (hash(item.body) !== op.expectedBodyHash) fail('knowledge_body_conflict');
      item.body = boundedText(op.body, LIMITS.textBytes, 'draft_body');
    } else if (op.type === 'included') {
      item.included = op.included === true;
    } else if (op.type === 'confirm') {
      item.acceptedHash = itemReviewHash(draft, item);
    } else if (op.type === 'merge') {
      mergeDraftItems(item, draft.items[index + 1], draft.compositionVersion);
      draft.items.splice(index + 1, 1);
    } else if (op.type === 'split') {
      if (draft.compositionVersion || item.body !== sliceBlocks(generated.body, generated.ir, item.first, item.last)) fail('knowledge_split_edited_body');
      const boundary = op.beforeBlock;
      if (!Number.isInteger(boundary) || boundary <= item.first || boundary > item.last) fail('knowledge_invalid_boundary');
      const next = {...item, id: id('item'), first: boundary, body: sliceBlocks(generated.body, generated.ir, boundary, item.last),
        title: item.title + ' (2)', path: item.path.replace(/\.md$/, '-' + id('part').slice(-8) + '.md')};
      item.last = boundary - 1;
      item.body = sliceBlocks(generated.body, generated.ir, item.first, item.last);
      draft.items.splice(index + 1, 0, next);
    } else fail('knowledge_invalid_draft_operation');
  }
  draft.draftRevision++;
  return validateDraft(draft, body, ir, maxChars);
}

module.exports = {
  reviewDetails, validateGeneratedDraft, prepareApplySelection, reviewItemDigest, groupStoredReviewSpans, storedReviewHistory,
  applyDraftMeasurements, applyDraftOperations
};
