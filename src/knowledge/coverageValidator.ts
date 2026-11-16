const { fail, hash, LIMITS, managedImages } = require('./contracts');
const { sliceBlocks } = require('./documentIr');
const {withImageDescriptions} = require('./imageAnalysis');
const {sourceRanges,sourceText,validateSourceRanges} = require('./sourceRanges');

function itemReviewHash(draft,item) {
  return hash(JSON.stringify({id:item.id,body:item.body,included:item.included!==false,
    ...(draft.compositionVersion ? {sourceRanges:sourceRanges(item),excludedSources:draft.excludedSources || []} : {})}));
}

function validateDraft(draft, body, ir, maxChars = 40000) {
  if (!Array.isArray(draft.items) || !draft.items.length || draft.items.length > LIMITS.pages) fail('knowledge_invalid_draft');
  let cursor = 0;
  const paths = new Set();
  const ids = new Set();
  const issues = [];
  let preserved = 0, edited = 0, excluded = 0;
  const owned = new Uint8Array(ir.blocks.length);
  const v3=draft.compositionVersion===3;
  const agent=draft.compositionVersion===5;
  const simple=draft.compositionVersion===4 || agent;
  const sourceIntervals=[];
  const elementIndex=v3 ? draft.documentElements : null;
  const elementOwned=new Set();
  const elementById=new Map<string,any>((elementIndex?.elements || []).map((e) => [e.id,e]));
  if (v3) {
    if (elementIndex?.canonicalHash!==hash(body) || !Array.isArray(elementIndex.elements)) fail('knowledge_element_partition');
    let end=0;
    for (const e of elementIndex.elements) {
      if (e.startUtf16!==end || e.endUtf16<=end || e.endUtf16>body.length || e.hash!==hash(body.slice(e.startUtf16,e.endUtf16))) fail('knowledge_element_partition');
      end=e.endUtf16;
    }
    if (end!==body.length) fail('knowledge_element_partition');
  }
  const claim = (ranges) => {
    validateSourceRanges(ranges,ir);
    let count = 0;
    for (const range of ranges) for (let i=range.first;i<=range.last;i++) {
      if (owned[i]) fail('knowledge_draft_coverage');
      owned[i]=1; count++;
    }
    return count;
  };
  if (draft.compositionVersion) for (const range of draft.excludedSources || []) {
    if (typeof range.reason!=='string' || !range.reason.trim()) fail('knowledge_draft_coverage');
    excluded += claim([range]);
  }
  const sourceAssets = new Set(managedImages(body).map((image) => image.blobId));
  const generated = v3 || simple ? {body,ir} : withImageDescriptions(body,ir,draft.imageAnalysis || []);
  for (const item of draft.items) {
    if (typeof item.title !== 'string' || !item.title.trim()) issues.push({itemId: item.id, code: 'empty_title'});
    if (ids.has(item.id) || (!draft.compositionVersion && item.first !== cursor) || !Number.isInteger(item.last) || item.last < item.first || !ir.blocks[item.last]) fail('knowledge_draft_coverage');
    let blockCount;
    if (v3) {
      validateSourceRanges(sourceRanges(item),ir);
      const own=new Set(item.primaryElementIds || []);
      if (!own.size || own.size!==item.primaryElementIds.length) fail('knowledge_draft_coverage');
      for (const elementId of own) {
        const e=elementById.get(String(elementId));
        if (!e || elementOwned.has(elementId)) fail('knowledge_draft_coverage');
        const span=item.sourceSpans?.find((s) => s.elementId===elementId && s.role==='primary');
        if (!span || span.startUtf16!==e.startUtf16 || span.endUtf16!==e.endUtf16 || span.hash!==e.hash) fail('knowledge_draft_coverage');
        elementOwned.add(elementId);
      }
      for (const span of item.sourceSpans || []) {
        const e=elementById.get(span.elementId);
        if (!e || !['primary','context'].includes(span.role) || span.hash!==e.hash || span.startUtf16!==e.startUtf16 || span.endUtf16!==e.endUtf16) fail('knowledge_draft_coverage');
      }
      blockCount=own.size;
    } else if (simple) {
      validateSourceRanges(sourceRanges(item),ir);
      if (!item.sourceSpans?.length) fail('knowledge_draft_coverage');
      for (const span of item.sourceSpans) {
        if (span.role!=='primary' || !Number.isSafeInteger(span.startUtf16) || !Number.isSafeInteger(span.endUtf16) || span.startUtf16<0 || span.endUtf16<=span.startUtf16 || span.endUtf16>body.length || span.hash!==hash(body.slice(span.startUtf16,span.endUtf16))) fail('knowledge_draft_coverage');
        sourceIntervals.push(span);
      }
      blockCount=sourceRanges(item).reduce((n,r)=>n+r.last-r.first+1,0);
    } else blockCount = draft.compositionVersion ? claim(sourceRanges(item)) : item.last-item.first+1;
    ids.add(item.id); cursor = item.last + 1;
    if (!/^wiki\/[^\x00-\x1f\\:*?"<>|]+\.md$/.test(item.path) || item.path.split('/').some((p) => ['.', '..', ''].includes(p)) || paths.has(item.path)) fail('knowledge_invalid_destination');
    paths.add(item.path);
    const original = sourceText(body,ir,item);
    const unchanged = item.body === original;
    const mode = item.included === false ? 'excluded' : unchanged ? 'preserve' : 'edited';
    const reviewHash = itemReviewHash(draft,item);
    const isImageAnalysis = mode === 'edited' && item.body === sliceBlocks(generated.body,generated.ir,item.first,item.last);
    if (!agent && !draft.wikiOnly && (mode !== 'preserve' || draft.compositionVersion) && item.acceptedHash !== reviewHash) issues.push({itemId: item.id, code: draft.compositionVersion ? 'composition_confirmation_required' : isImageAnalysis ? 'image_analysis_confirmation_required' : mode === 'edited' ? 'edit_confirmation_required' : 'exclusion_confirmation_required'});
    if (item.included !== false && (agent ? require('./wikiSizePolicy').validateWikiSizeReceipt(item).status!=='verified' : simple ? !require('./wikiComposerSimple').withinWikiTokenLimit(item) : item.body.length > maxChars)) issues.push({itemId: item.id, code: simple ? 'wiki_token_limit' : 'page_too_large'});
    if (item.included !== false && !item.body.trim()) issues.push({itemId: item.id, code: 'empty_page'});
    for (const image of managedImages(item.body)) if (!sourceAssets.has(image.blobId)) fail('knowledge_unknown_draft_asset');
    if (mode === 'preserve') preserved += blockCount;
    else if (mode === 'edited') edited += blockCount;
    else excluded += blockCount;
  }
  if (simple) {
    // Multiple summaries may legitimately share the same original. Validate
    // provenance coverage without pretending every source block has one owner.
    let end=0;
    for (const span of sourceIntervals.sort((a,b)=>a.startUtf16-b.startUtf16)) {if (span.startUtf16>end) fail('knowledge_draft_coverage');end=Math.max(end,span.endUtf16);}
    if (end!==body.length) fail('knowledge_draft_coverage');
  } else if (v3 ? elementOwned.size!==elementIndex.elements.length : draft.compositionVersion ? owned.some((value) => !value) : cursor !== ir.blocks.length) fail('knowledge_draft_coverage');
  if (!draft.items.some((item) => item.included !== false)) issues.push({code: 'no_pages_selected'});
  const digest = hash(JSON.stringify({snapshotDigest: draft.snapshotDigest, planRevision: draft.planRevision, draftRevision: draft.draftRevision, items: draft.items, extraction: draft.extraction,
    ...(draft.imageAnalysis?.length ? {imageAnalysis:draft.imageAnalysis} : {}),
    ...(draft.compositionVersion ? {compositionVersion:draft.compositionVersion,excludedSources:draft.excludedSources} : {})}));
  return {
    version: agent ? 5 : simple ? 4 : v3 ? 3 : 2, scope:'structural', digest, valid: issues.length === 0, issues, totalBlocks: ir.blocks.length, preserved, edited, excluded,
    ...(simple ? {qualityReport:require('./wikiComposerSimple').qualitySummary(draft.items,draft.qualityReport?.extractionIssues || []),
      itemQuality:Object.fromEntries(draft.items.map(item=>[item.id,require('./wikiComposerSimple').qualitySummary([item])]))} : {}),
    ...(v3 ? {totalElements:elementIndex.elements.length,qualityReport:require('./wikiComposerV3').qualitySummary(draft.items,draft.qualityReport?.extractionIssues || []),
      itemQuality:Object.fromEntries(draft.items.map(item=>[item.id,require('./wikiComposerV3').qualitySummary([item])]))} : {}),
    imageOccurrences: ir.images.length, includedImages: draft.items.filter((item) => item.included !== false).reduce((n, item) => n + managedImages(item.body).length, 0),
    extraction: draft.extraction
  };
}
module.exports = { validateDraft, itemReviewHash };
