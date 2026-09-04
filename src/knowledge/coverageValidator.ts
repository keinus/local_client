const { fail, hash, LIMITS, managedImages } = require('./contracts');
const { sliceBlocks } = require('./documentIr');
const {withImageDescriptions} = require('./imageAnalysis');

function validateDraft(draft, body, ir, maxChars = 40000) {
  if (!Array.isArray(draft.items) || !draft.items.length || draft.items.length > LIMITS.pages) fail('knowledge_invalid_draft');
  let cursor = 0;
  const paths = new Set();
  const ids = new Set();
  const issues = [];
  let preserved = 0, edited = 0, excluded = 0;
  const sourceAssets = new Set(managedImages(body).map((image) => image.blobId));
  const generated = withImageDescriptions(body,ir,draft.imageAnalysis || []);
  for (const item of draft.items) {
    if (typeof item.title !== 'string' || !item.title.trim()) issues.push({itemId: item.id, code: 'empty_title'});
    if (ids.has(item.id) || item.first !== cursor || !Number.isInteger(item.last) || item.last < item.first || !ir.blocks[item.last]) fail('knowledge_draft_coverage');
    ids.add(item.id); cursor = item.last + 1;
    if (!/^wiki\/[^\x00-\x1f\\:*?"<>|]+\.md$/.test(item.path) || item.path.split('/').some((p) => ['.', '..', ''].includes(p)) || paths.has(item.path)) fail('knowledge_invalid_destination');
    paths.add(item.path);
    const original = sliceBlocks(body, ir, item.first, item.last);
    const unchanged = item.body === original;
    const mode = item.included === false ? 'excluded' : unchanged ? 'preserve' : 'edited';
    const reviewHash = hash(JSON.stringify({id: item.id, body: item.body, included: item.included !== false}));
    const isImageAnalysis = mode === 'edited' && item.body === sliceBlocks(generated.body,generated.ir,item.first,item.last);
    if (mode !== 'preserve' && item.acceptedHash !== reviewHash) issues.push({itemId: item.id, code: isImageAnalysis ? 'image_analysis_confirmation_required' : mode === 'edited' ? 'edit_confirmation_required' : 'exclusion_confirmation_required'});
    if (item.included !== false && item.body.length > maxChars) issues.push({itemId: item.id, code: 'page_too_large'});
    if (item.included !== false && !item.body.trim()) issues.push({itemId: item.id, code: 'empty_page'});
    for (const image of managedImages(item.body)) if (!sourceAssets.has(image.blobId)) fail('knowledge_unknown_draft_asset');
    if (mode === 'preserve') preserved += item.last - item.first + 1;
    else if (mode === 'edited') edited += item.last - item.first + 1;
    else excluded += item.last - item.first + 1;
  }
  if (cursor !== ir.blocks.length) fail('knowledge_draft_coverage');
  if (!draft.items.some((item) => item.included !== false)) issues.push({code: 'no_pages_selected'});
  const digest = hash(JSON.stringify({snapshotDigest: draft.snapshotDigest, planRevision: draft.planRevision, draftRevision: draft.draftRevision, items: draft.items, extraction: draft.extraction,
    ...(draft.imageAnalysis?.length ? {imageAnalysis:draft.imageAnalysis} : {})}));
  return {
    version: 2, digest, valid: issues.length === 0, issues, totalBlocks: ir.blocks.length, preserved, edited, excluded,
    imageOccurrences: ir.images.length, includedImages: draft.items.filter((item) => item.included !== false).reduce((n, item) => n + managedImages(item.body).length, 0),
    extraction: draft.extraction
  };
}
module.exports = { validateDraft };
