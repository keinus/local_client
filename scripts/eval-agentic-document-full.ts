const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { runDocumentOrganization, applyCandidateEdits } = require('../src/agentic/documentOrganization');
const { evaluationRuntime } = require('./lib/document-pdf-runtime');
const { auditTextEvaluation } = require('./lib/document-text-audit');
const { createOrganizationStore, decodeSource, hash, atomic } = require('../src/agentic/documentOrganizationStore');
const { getWikiDoc } = require('../src/wikiStore');
const { parseJsonSafe } = require('../src/agentic/openAiToolClient');

// Deliberately calls the real provider. Only output data is isolated; the source
// is read directly and never written. Logs omit authorization headers/reasoning.
async function main() {
  const baseUrl = process.env.REAL_LLM_BASE_URL;
  const model = process.env.REAL_LLM_MODEL;
  const sourcePath = process.env.DOCUMENT_EVAL_SOURCE ? path.resolve(process.env.DOCUMENT_EVAL_SOURCE).replaceAll('\\', '/') : '';
  const root = process.env.DOCUMENT_EVAL_ROOT;
  assert(baseUrl && model && sourcePath && root, 'Explicit provider, model, source and evaluation root are required');
  const specification = JSON.parse(fs.readFileSync(process.env.DOCUMENT_EVAL_SPEC, 'utf8'));
  assert(typeof specification.userRequest === 'string' && specification.userRequest.trim(), 'Explicit document instructions are required');
  const request = `"${sourcePath}"\n${specification.userRequest}`;
  const verifyArtifacts = () => {
    for (const artifact of specification.sourceArtifacts || []) {
      assert.equal(hash(fs.readFileSync(artifact.path)), artifact.hash, 'Source evidence changed');
    }
  };
  verifyArtifacts();
  fs.mkdirSync(root, { recursive: true });
  const original = fs.readFileSync(sourcePath);
  const source = decodeSource(original).text;
  const manifestPath = path.join(root, 'manifest.json');
  const originalHash = hash(original);
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {
    startedAt: new Date().toISOString(), sourcePath, sourceHash: originalHash, sourceBytes: original.length,
    sourceChars: source.length, sourceLines: source.split('\n').length, model, baseUrl, request,
    scope: 'Whole supplied source, source-grounded Wiki authoring and independent coverage/fidelity LLM reviews; isolated Wiki and Markdown exports',
    reviewInterruptionTested: false, completedResumeTested: false
  };
  assert.equal(originalHash, manifest.sourceHash, 'Original changed since the first invocation');
  assert.equal(path.resolve(manifest.sourcePath).replaceAll('\\', '/'), sourcePath, 'An existing evaluation must keep the same source file');
  // Only the script-owned path prefix is canonicalized. Backslashes inside the
  // user's actual instructions or quoted examples remain significant.
  assert.equal(manifest.request.replace(/^"[^\r\n]*"\n/, `"${sourcePath}"\n`), request,
    'An existing evaluation must keep its original authoring contract');
  assert.notEqual(manifest.status, 'failed_external_semantic_audit', 'An independent audit rejected this job. Recover the source evidence and regenerate into a fresh evaluation root instead of resuming accepted-but-incorrect fragments.');
  const writeManifest = () => atomic(manifestPath, JSON.stringify(manifest, null, 2));
  manifest.status = 'running'; delete manifest.error;
  atomic(path.join(root, 'evaluation.json'), JSON.stringify({ ok: false, status: 'running', sourceHash: originalHash }, null, 2));
  const log = (file, value) => fs.appendFileSync(path.join(root, file), JSON.stringify({ time: new Date().toISOString(), ...value }) + '\n');
  const progress = value => { log('events.jsonl', value); console.log(JSON.stringify(value)); };
  const options: any = {
    dataRoot: path.join(root, 'data'), threadId: 'full-document-final', sessionId: 'full-document-final',
    runtime: { baseUrl, model, token: process.env.REAL_LLM_API_KEY || '', timeoutMs: 300000,
      contextWindowProvider: 'lmstudio', contextWindowTokens: Number(process.env.REAL_LLM_CONTEXT || 32768) },
    workspaceContext: { workspaceId: 'full-document-final', workspaceRoot: root, policy: { readRoots: [root] } },
    wikiConfig: { semanticSearchEnabled: false, embeddingProvider: 'disabled', maxWikiPageChars: 40000 }, request,
    documentBatchChars: specification.batchChars || 3000, documentPageChars: specification.pageChars || 18000,
    documentTranslationGlossary: specification.translationGlossary || [],
    documentSourceContext: async ({ units, reread }) => ({ sourcePublicationIdentity: specification.sourceIdentity || '',
      translationGlossary: specification.translationGlossary || [],
      ...(reread ? { reread: true, exactSourceRange: source.slice(units[0].start, units.at(-1).end) } : {}) })
  };
  const store = createOrganizationStore(options);
  let translationRequests = 0;
  let lastPayload;
  options.fetchImpl = async (url, init) => {
    if (init?.body) {
      const body = JSON.parse(init.body);
      if (body.messages?.[1]?.content) {
        const payload = parseJsonSafe(body.messages[1].content, null);
        lastPayload = payload;
        let kind = 'plan';
        if (payload?.source) {
          kind = 'source-review';
          assert(source.includes(payload.source), 'Source quality review must receive an exact source substring');
        } else if (payload?.units) {
          kind = 'translation'; translationRequests += 1;
          let cursor = payload.sourceStart;
          const first = cursor;
          for (const [index, unit] of payload.units.entries()) {
            assert.equal(unit.id, `unit_${String(index + 1).padStart(4, '0')}`);
            assert.equal(unit.text, source.slice(cursor, cursor + unit.text.length), 'Source lost between disk and actual HTTP request');
            cursor += unit.text.length;
          }
          assert.equal(payload.before, source.slice(Math.max(0, first - 600), first));
          assert.equal(payload.after, source.slice(cursor, cursor + 600));
        } else if (payload?.candidate) {
          kind = 'repair';
          if (payload.units) assert.equal(payload.units.map(unit => unit.text).join(''), source.slice(payload.sourceStart,
            payload.sourceStart + payload.units.reduce((sum, unit) => sum + unit.text.length, 0)));
        } else if (payload?.parts) {
          kind = 'boundary-review';
          for (const part of payload.parts) {
            assert.equal(part.source, source.slice(part.sourceStart, part.sourceEnd));
          }
        } else if (payload?.pairs) {
          kind = 'review';
          assert(!payload.feedback, 'Old semantic verdict must not bias the independent reviewer');
          for (const pair of payload.pairs) {
            if (payload.reviewScope === 'authored-language-only') {
              assert.equal(payload.reviewDirection, 'language'); assert.equal(pair.source, undefined);
              assert.equal(payload.sourceContext, undefined); assert.equal(typeof pair.translation, 'string');
            } else assert.equal(pair.source, source.slice(pair.sourceStart, pair.sourceEnd), 'Content reviewer must see exact source');
          }
        }
        assert(!body.tools?.length, 'Document data must not enable tool actions');
        log('requests.jsonl', { kind, body });
      }
    }
    return fetch(url, init);
  };
  options.onUsage = (response, phase) => {
    log('responses.jsonl', { phase, content: response.content,
      finishReason: response.finishReason, usage: response.usage, warnings: response.requestBodyWarnings });
    const parsed = parseJsonSafe(response.content, {});
    if (phase === 'document_translation' && parsed?.parts) {
      for (const part of parsed.parts) if (typeof part.markdown === 'string') log('model-texts.jsonl', { hash: hash(part.markdown), phase });
    }
    if (parsed?.edits && lastPayload?.candidate) {
      // Exact application of actual model edit operations is also model-authored
      // data; do not falsely reject a repaired fragment as an invented rewrite.
      try {
        const candidate = applyCandidateEdits(lastPayload.candidate, parsed.edits);
        for (const part of candidate.parts) log('model-texts.jsonl', { hash: hash(part.markdown), phase });
      } catch { /* Invalid edits are rejected by the authoring workflow. */ }
    }
  };
  writeManifest();
  let result;
  try {
    options.runtime = await evaluationRuntime(root, Number(process.env.REAL_LLM_CONTEXT || 22000));
    for (let invocation = 0; invocation < 4; invocation += 1) {
      const controller = new AbortController();
      let plannedInterruption = false;
      try {
        result = await runDocumentOrganization({ ...options, signal: controller.signal, onProgress: row => {
          progress(row);
          if (row.phase === 'reviewing' && !manifest.reviewInterruptionTested) {
            plannedInterruption = true;
            controller.abort(new Error('planned_final_evaluation_review_interruption'));
          }
        } });
        break;
      } catch (error) {
        const state = store.current();
        assert.equal(hash(fs.readFileSync(sourcePath)), originalHash, 'Original changed during failed/interrupted run');
        if (plannedInterruption) {
          assert.equal(state.status, 'paused');
          assert(state.candidate, 'Review interruption must retain its candidate');
          assert.equal(state.documents.length, 0, 'Unreviewed data must stay outside Wiki');
          manifest.reviewInterruptionTested = true;
          manifest.interruptedCandidate = { ...state.candidate };
          writeManifest();
          progress({ phase: 'planned_resume', cursor: state.cursor, candidate: state.candidate });
          continue;
        }
        log('failures.jsonl', { message: error.message, stack: error.stack, cursor: state?.cursor, status: state?.status });
        // Do not silently reset the job or endlessly retry a semantic failure.
        throw error;
      }
    }
    assert.equal(result?.status, 'complete');
    const state = store.current();
    const archive = store.directory(state.id);
    assert(fs.readFileSync(path.join(archive, 'source.original')).equals(original), 'Snapshot must preserve every byte');
    assert.equal(hash(fs.readFileSync(sourcePath)), originalHash, 'Original must remain untouched');
    await auditTextEvaluation({ root, store, state, source, options, log, progress, verifyArtifacts });
    const coverage = store.audit(state);
    // A committed fragment must be verbatim text from an actual model reply,
    // not an application reconstruction or a later heuristic rewrite.
    const returnedTexts = new Set();
    for (const line of fs.readFileSync(path.join(root, 'model-texts.jsonl'), 'utf8').trim().split('\n')) returnedTexts.add(JSON.parse(line).hash);
    let cursor = 0;
    for (const part of state.parts) {
      assert.equal(part.start, cursor);
      assert(returnedTexts.has(part.translationHash), 'Stored text differs from actual LLM output');
      assert.equal(part.sourceHash, hash(source.slice(part.start, part.end)));
      assert.equal(part.review.boundary?.status, 'pass', 'Each boundary needs its own LLM review');
      assert.equal(part.review.coverage?.status, 'pass', 'Every source range needs LLM completeness review');
      assert.equal(part.review.fidelity?.status, 'pass', 'Every Wiki claim needs LLM support review');
      cursor = part.end;
    }
    assert.equal(cursor, source.length);
    const resumeEvent = fs.readFileSync(path.join(root, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
      .find(event => event.phase === 'planned_resume');
    assert(resumeEvent, 'The real review interruption must have happened');
    const resumedRequest = fs.readFileSync(path.join(root, 'requests.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
      .find(event => event.time > resumeEvent.time && !['plan', 'source-review'].includes(event.kind));
    assert(['boundary-review', 'review'].includes(resumedRequest?.kind), 'Resume must review the persisted candidate before another translation');
    const documents = state.documents.map(doc => {
      const saved = getWikiDoc(options.dataRoot, doc.path, options.wikiConfig);
      assert.equal(saved.status, 'active');
      assert.equal(saved.body_markdown, fs.readFileSync(path.join(archive, 'markdown', path.basename(doc.path)), 'utf8'));
      return { ...doc, status: saved.status, hash: hash(saved.body_markdown) };
    });
    const requestsBeforeResume = translationRequests;
    const resumed = await runDocumentOrganization(options);
    assert.equal(resumed.status, 'complete');
    assert.equal(store.current().id, state.id);
    assert.equal(translationRequests, requestsBeforeResume, 'Completed resume must not retranslate source');
    assert.deepEqual(store.current().parts, state.parts);
    manifest.completedResumeTested = true;
    manifest.completedAt = new Date().toISOString();
    manifest.status = 'complete';
    verifyArtifacts();
    writeManifest();
    const delivery = path.join(root, 'delivery'), wikiDirectory = path.join(delivery, 'Wiki');
    fs.mkdirSync(wikiDirectory, { recursive: true });
    fs.cpSync(archive, path.join(delivery, 'archive'), { recursive: true });
    fs.copyFileSync(path.join(root, 'final-audit.json'), path.join(delivery, 'archive/final-audit.json'));
    for (const artifact of specification.sourceArtifacts || []) fs.copyFileSync(artifact.path, path.join(delivery, 'archive', path.basename(artifact.path)));
    const index = ['# ' + state.specification.title, '', ...documents.map((doc, i) => {
      const name = `${String(i + 1).padStart(4, '0')}.md`;
      fs.copyFileSync(path.join(archive, 'markdown', path.basename(doc.path)), path.join(wikiDirectory, name));
      assert.equal(hash(fs.readFileSync(path.join(wikiDirectory, name))), doc.hash);
      return `- [${doc.title}](${name})`;
    })].join('\n') + '\n';
    atomic(path.join(wikiDirectory, '목차.md'), index);
    atomic(path.join(root, 'evaluation.json'), JSON.stringify({ ok: true, manifest, coverage, documents,
      checks: { originalBytesUnchanged: true, snapshotBytesIdentical: true, sourceCoverageComplete: true,
        actualRequestSourceExact: true, storedTranslationMatchesModelReply: true, wikiMatchesMarkdown: true,
        eachPartHasIndependentLlmReview: true, eachPartHasBoundaryReview: true, finalSavedContentReaudited: true,
        interruptedCandidateReused: true, completedResumeIdempotent: true },
      limitation: 'LLM semantic checks are fallible. Byte/hash checks establish transport and storage fidelity, not translation perfection.' }, null, 2));
    progress({ phase: 'final_evaluation_complete', root, coverage });
  } catch (error) {
    manifest.status = 'failed'; manifest.error = error.message;
    manifest.originalUnchanged = hash(fs.readFileSync(sourcePath)) === originalHash;
    verifyArtifacts();
    const state = store.current();
    manifest.completedChars = state?.cursor || 0;
    manifest.archivePath = state ? store.directory(state.id) : null;
    writeManifest();
    atomic(path.join(root, 'evaluation.json'), JSON.stringify({ ok: false, manifest }, null, 2));
    throw error;
  }
}
main().catch(error => { console.error(`EVAL FAIL: ${error.stack}`); process.exitCode = 1; });
