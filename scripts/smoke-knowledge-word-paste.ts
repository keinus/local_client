const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createWordClipboardFixture } = require('./knowledge-word-fixture');
const { createCaptureStore } = require('../src/knowledge/captureStore');
const { captureClipboardSupplement, normalizedClipboardText, normalizedClipboardHtml } = require('../src/knowledge/clipboardCapture');
const { extractRtfImages } = require('../src/knowledge/rtfImages');
const { parseDocument } = require('../src/knowledge/documentParser');
const { createImportService } = require('../src/knowledge/importService');
const { documentIr, sliceBlocks } = require('../src/knowledge/documentIr');
const { semanticSplitPlan } = require('../src/knowledge/semanticSplitPlanner');
const { hash, id, managedImages } = require('../src/knowledge/contracts');
const { readBlob } = require('../src/knowledge/assetStore');
const wiki = require('../src/wikiStore');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-word-smoke-'));
  const captures = createCaptureStore(root);
  let service, ipc;
  try {
    const fixture = await createWordClipboardFixture();
    const pictures = extractRtfImages(Buffer.from(fixture.rtf));
    assert.deepEqual(pictures.map((p) => p.bytes), [fixture.png, fixture.jpeg], 'RTF nested metadata and compatibility picture must not duplicate or corrupt images');
    const binary = Buffer.concat([Buffer.from('{\\rtf1{\\pict\\pngblip\\bin' + fixture.png.length + ' '), fixture.png, Buffer.from('}}')]);
    assert.deepEqual(extractRtfImages(binary)[0].bytes, fixture.png, 'binary RTF retains exact bytes, including braces and escapes');
    assert.throws(() => extractRtfImages(Buffer.from('{\\rtf1{\\pict\\pngblip abc}}')), /knowledge_invalid_rtf_image/);
    assert.throws(() => extractRtfImages(Buffer.from('{\\rtf1{\\pict\\bin999 x}}')), /knowledge_invalid_rtf/);
    assert.throws(() => extractRtfImages(Buffer.from('{\\rtf1' + '{'.repeat(130))), /knowledge_rtf_complexity/);
    assert.equal(extractRtfImages(Buffer.from('{\\rtf1{\\object{\\pict\\pngblip ff}}}')).length, 0, 'OLE object thumbnails are not imported as document images');

    const clipboard = {readText: () => fixture.text, readHTML: () => fixture.html,
      readRTF: () => fixture.rtf, readBuffer: () => Buffer.from(fixture.rtf), readImage: () => ({isEmpty: () => true})};
    const input = {textHash: hash(normalizedClipboardText(fixture.text)), htmlHash: hash(normalizedClipboardHtml(fixture.html)), includeImage: true};
    const captured = await captureClipboardSupplement(clipboard, captures, 1, input);
    assert.equal(captured.attachments.length, 1);
    const attachment = captures.get(1, captured.attachments[0].captureId, true);
    assert.equal(attachment.kind, 'rtf');
    assert.deepEqual(fs.readFileSync(attachment.file), Buffer.from(fixture.rtf), 'native RTF captured before import');
    assert.throws(() => captures.get(2, attachment.id), /knowledge_capture_not_found/);
    assert.equal((await captureClipboardSupplement({...clipboard, readText: () => 'other', readHTML: () => 'other'}, captures, 1, input)).changed, true, 'changed clipboard cannot inject different document pictures');
    assert.equal((await captureClipboardSupplement({...clipboard, readHTML: () => '<p>different picture</p>'}, captures, 1, input)).changed, true, 'same text with different HTML cannot mix picture bytes');
    const fragmentInput = {...input, htmlHash: hash(normalizedClipboardHtml('<!--StartFragment-->' + fixture.html.match(/<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/)[1] + '<!--EndFragment-->'))};
    assert.equal((await captureClipboardSupplement(clipboard, captures, 1, fragmentInput)).attachments.length, 1, 'native full HTML and event fragment identify the same clipboard');

    // Exercise registration, sender ownership and disabled-feature enforcement.
    const handlers = new Map();
    let disabled = false;
    ipc = require('../src/ipc/registerKnowledgeImportIpc').registerKnowledgeImportIpc({
      ipcMain: {handle: (name, handler) => handlers.set(name, handler)}, dataRoot: path.join(root, 'ipc'), clipboard,
      getConfig: () => ({wiki: {richImportEnabled: !disabled}}), getRuntime: () => ({}), dialog: {}
    });
    const event = {sender: Object.assign(new EventEmitter(), {id: 10})};
    const native = await handlers.get('knowledge:capture-clipboard')(event, input);
    assert.equal(native.attachments[0].kind, 'rtf');
    await assert.rejects(handlers.get('knowledge:capture-finish')({sender: Object.assign(new EventEmitter(), {id: 11})}, {captureId: native.attachments[0].captureId}), /knowledge_capture_not_found/);
    disabled = true;
    assert.throws(() => handlers.get('knowledge:capture-clipboard')(event, input), /knowledge_feature_disabled/);

    const htmlFile = path.join(root, 'word.html'); fs.writeFileSync(htmlFile, fixture.html);
    const parsed = await parseDocument({file: htmlFile, kind: 'html', outputDir: path.join(root, 'parsed'),
      attachments: [{kind: 'rtf', key: 'clipboard-rtf', file: attachment.file}]});
    assert.deepEqual(managedImages(parsed.body).map((image) => image.blobId), [hash(fixture.png), hash(fixture.jpeg)]);
    assert.equal(parsed.extraction.imageCount, 2, 'VML and fallback count once');
    assert.equal(parsed.extraction.unresolved.length, 0);
    assert.equal(parsed.extraction.warnings.length, 0);
    assert.match(parsed.body, /^# Word 운영 문서/);
    assert.match(parsed.body, /## 복구 절차/);
    assert.ok(!/file:|v:shape|blipuid/.test(parsed.body));
    const withoutBytes = await parseDocument({file: htmlFile, kind: 'html', outputDir: path.join(root, 'unresolved')});
    assert.equal(withoutBytes.extraction.unresolved.length, 2, 'VML-only references stay visible for manual resolution');
    const textFile = path.join(root, 'edited.txt'); fs.writeFileSync(textFile, '수정한 본문');
    const edited = await parseDocument({file: htmlFile, kind: 'html', outputDir: path.join(root, 'edited'),
      attachments: [{kind: 'rtf', key: 'clipboard-rtf', file: attachment.file}, {kind: 'text', key: 'clipboard-text', file: textFile}]});
    assert.ok(edited.body.startsWith('수정한 본문'));
    assert.equal(managedImages(edited.body).length, 2, 'editing pasted text keeps both original images');
    const textHtml = path.join(root, 'text.html'); fs.writeFileSync(textHtml, '<p>본문만 있는 HTML</p>');
    const appended = await parseDocument({file: textHtml, kind: 'html', outputDir: path.join(root, 'appended'),
      attachments: [{kind: 'rtf', key: 'clipboard-rtf', file: attachment.file}]});
    assert.equal(managedImages(appended.body).length, 2);
    assert.ok(appended.extraction.warnings.some((warning) => warning.includes('문서 끝')));
    const extraImageFile = path.join(root, 'extra.png'); fs.writeFileSync(extraImageFile, fixture.png);
    const htmlWithFile = await parseDocument({file: textHtml, kind: 'html', outputDir: path.join(root, 'extra-file'),
      attachments: [{kind: 'image', key: 'clipboard-image:1', file: extraImageFile}]});
    assert.equal(managedImages(htmlWithFile.body).length, 1, 'HTML without image tags retains separate clipboard File bytes');
    assert.ok(htmlWithFile.extraction.warnings.some((warning) => warning.includes('문서 끝')));
    const repeatedFile = path.join(root, 'repeated.rtf'); fs.writeFileSync(repeatedFile, '{\\rtf1' + ('{\\pict\\pngblip ' + fixture.png.toString('hex') + '}').repeat(2) + '}');
    const repeated = await parseDocument({file: textHtml, kind: 'html', outputDir: path.join(root, 'repeated'),
      attachments: [{kind: 'rtf', key: 'clipboard-rtf', file: repeatedFile}]});
    assert.equal(managedImages(repeated.body).length, 2, 'repeated RTF occurrences survive even without HTML positions');

    const config = {semanticSearchEnabled: false, searchSyncMode: 'manual'};
    service = await createImportService(root, config, {parseDocument});
    let session = service.create({requestId: id(), title: 'Word 실제 형식 회귀',
      capture: {file: htmlFile, name: 'word.html', kind: 'html', size: fs.statSync(htmlFile).size},
      attachments: [{key: 'clipboard-rtf', capture: attachment}]});
    session = await service.extract({sessionId: session.id});
    const source = session.draft.body;
    session = service.prepareImportSnapshot({sessionId: session.id, expectedRevision: session.revision, organization: 'wiki_draft'});
    const badRuntime = {baseUrl: 'http://127.0.0.1:1', model: 'knowledge-test-model', fetchImpl: async () => new Response(JSON.stringify({
      choices: [{message: {role: 'assistant', content: JSON.stringify({schemaVersion: 1, windowId: 'w0', sections: [{title: '잘못된 분할', summary: '', tags: [], startBlockId: 'invented', endBlockId: 'invented'}]})}, finish_reason: 'stop'}]
    }), {headers: {'content-type': 'application/json'}})};
    session = await service.plan({sessionId: session.id, expectedRevision: session.revision, imageMode: 'off', mode: 'llm'}, badRuntime);
    session = service.review({sessionId: session.id});
    assert.equal(session.coverage.valid, true, 'invalid LLM partition recovers into a saveable draft');
    assert.equal(session.draft.items.map((item) => item.body).join(''), source, 'fallback must preserve every original byte');
    assert.ok(session.draft.planningWarnings.some((warning) => warning.code === 'structure_fallback'));
    const first = session.draft.items[0];
    session = service.patchDraft({sessionId: session.id, expectedDraftRevision: session.draft.draftRevision,
      operations: [{type: 'split', itemId: first.id, beforeBlock: first.first + 1}]});
    const receipt = service.apply({requestId: id(), sessionId: session.id, expectedDraftRevision: session.draft.draftRevision,
      expectedPlanRevision: session.draft.planRevision, expectedSnapshotDigest: session.draft.snapshotDigest,
      includedItemIds: session.draft.items.map((item) => item.id), reviewDigest: session.coverage.digest});
    assert.ok(receipt.wikiIds.length >= 2);
    assert.equal(receipt.wikiIds.map((docId) => wiki.knowledgeStoreInternals.getDocById(service.db, docId).body_markdown).join(''), source);
    assert.deepEqual(readBlob(root, service.db, hash(fixture.png)), fixture.png);
    assert.deepEqual(readBlob(root, service.db, hash(fixture.jpeg)), fixture.jpeg);

    const longBody = Array.from({length: 45}, (_, i) => '원문 ' + i + ': ' + '내용 '.repeat(20) + '\n\n').join('');
    const longIr = documentIr(longBody), cache = new Map();
    const checkpoint = {get: (key, digest) => cache.get(key + digest), put: (key, digest, value) => cache.set(key + digest, value)};
    const runtime = {...badRuntime, fetchImpl: async (_url, options) => {
      const payload = JSON.parse(JSON.parse(options.body).messages.at(-1).content.split('\nYour previous')[0]);
      const content = JSON.stringify({schemaVersion: 1, windowId: payload.windowId, sections: payload.core.map((block) => ({title: '보존 문서',
        startBlockId: payload.windowId.startsWith('boundary-') ? 'invented' : block.id, endBlockId: block.id}))});
      return new Response(JSON.stringify({choices: [{message: {role: 'assistant', content}, finish_reason: 'stop'}]}), {headers: {'content-type': 'application/json'}});
    }};
    const plan = await semanticSplitPlan({body: longBody, ir: longIr, runtime, checkpoint});
    assert.equal(plan.sections.map((section) => sliceBlocks(longBody, longIr, section.first, section.last)).join(''), longBody);
    assert.ok(plan.warnings.some((warning) => warning.code === 'boundary_preserved'));
    const replay = await semanticSplitPlan({body: longBody, ir: longIr, runtime, checkpoint});
    assert.equal(replay.calls, 0);
    assert.deepEqual(replay.warnings, plan.warnings);
    const large = '긴 문단 '.repeat(1200);
    const largePlan = await semanticSplitPlan({body: large, ir: documentIr(large), runtime});
    assert.equal(largePlan.calls, 0);
    assert.ok(largePlan.warnings.some((warning) => warning.reason === 'knowledge_model_input_limit'));
    const shrinkCache = new Map();
    const shrinkCheckpoint = {get: (key, digest) => shrinkCache.get(key + digest), put: (key, digest, value) => shrinkCache.set(key + digest, value)};
    const shrinking = {...badRuntime, fetchImpl: async (_url, options) => {
      const payload = JSON.parse(JSON.parse(options.body).messages.at(-1).content.split('\nYour previous')[0]);
      return payload.core.length > 1 ? new Response('maximum context length exceeded', {status: 413}) : badRuntime.fetchImpl();
    }};
    const shrunk = await semanticSplitPlan({body: source, ir: documentIr(source), runtime: shrinking, checkpoint: shrinkCheckpoint});
    const shrunkReplay = await semanticSplitPlan({body: source, ir: documentIr(source), runtime: shrinking, checkpoint: shrinkCheckpoint});
    assert.equal(shrunkReplay.calls, 0, 'nested context recovery reuses the parent checkpoint');
    assert.deepEqual(shrunkReplay.warnings, shrunk.warnings, 'nested recovered warnings survive checkpoint replay');
    await assert.rejects(semanticSplitPlan({body: source, ir: documentIr(source), runtime: {...badRuntime, fetchImpl: async () => new Response('{}', {status: 401})}}), /knowledge_llm_http_401/);
    console.log(JSON.stringify({ok: true, suite: 'knowledge-word-paste', images: 2, savedPages: receipt.wikiIds.length,
      checks: ['native-RTF-capture', 'sender-ownership', 'clipboard-change', 'RTF-binary-and-metadata', 'VML-fallback', 'edited-image-preservation', 'unmapped-image-preservation', 'invalid-plan-recovery', 'save-all-source-bytes', 'boundary-recovery', 'checkpoint-warnings', 'model-input-fallback', 'auth-error-not-hidden']}));
  } finally {
    await ipc?.shutdown(); await service?.shutdown(); captures.close(); require('../src/sqliteDb').closeAllAppDbs();
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'knowledge-word-smoke-'));
    fs.rmSync(root, {recursive: true, force: true});
  }
}
main().catch((error) => {console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1;});
