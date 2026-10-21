const { fail, revision } = require('./contracts');

// All captured sources use the same authoring path as a new AI-authored Wiki.
// Extraction warnings pause before generation; completed drafts are idempotent.
async function generateImportedWiki(service, input, runtime) {
  let session = service.get({sessionId:input.sessionId});
  revision(session.revision, input.expectedRevision);
  if (session.state === 'committed') return session;
  if (session.state === 'canceled' || session.state === 'paused' && session.error) {
    if (input.resume !== true) fail('knowledge_resume_required');
    session = service.resume({sessionId:session.id});
  }
  if (session.state === 'reviewing') return service.review({sessionId:session.id});
  if (!session.snapshotId && session.state !== 'input_review') {
    session = await service.extract({sessionId:session.id});
  }
  if (session.state === 'input_review') {
    const extraction = session.draft.extraction;
    if ((extraction.warnings.length || extraction.unresolved.length) && input.acceptExtraction !== true) return session;
    session = service.prepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,
      acceptExtraction:input.acceptExtraction === true, ...('bodyMarkdown' in input ? {bodyMarkdown:input.bodyMarkdown} : {}),
      ...(input.title !== undefined ? {title:input.title} : {}), ...(input.tags ? {tags:input.tags} : {})});
  }
  if (session.state !== 'paused' || !session.snapshotId) fail('knowledge_plan_state');
  await service.plan({sessionId:session.id,expectedRevision:session.revision,mode:'auto',
    imageMode:input.imageMode || 'auto',instructions:input.instructions || ''},runtime);
  return service.review({sessionId:session.id});
}

module.exports = {generateImportedWiki};
