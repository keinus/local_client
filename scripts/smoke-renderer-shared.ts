/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertJson(actual, expected, message) {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}: ${JSON.stringify(actual)}`);
}

function assertExactKeys(value, expectedKeys, message) {
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}: ${JSON.stringify(actual)}`);
}

async function main() {
  const format = loadRendererModule(repoRoot, 'renderer/shared/format.ts');
  const text = loadRendererModule(repoRoot, 'renderer/shared/conversation-text.ts');

  assertExactKeys(format, [
    'compactJsonPreview', 'deepClone', 'esc', 'escAttr', 'formatBytesCompact',
    'formatCharsCompact', 'formatNumber', 'formatTime', 'isoToMs',
    'parseDelimitedValues', 'parseStructuredText', 'parseTags', 'safeDateLabel',
    'serializeDelimitedValues', 'slugifyClient'
  ], 'format module exports changed');
  assert(format.esc(`&<>"'`) === '&amp;&lt;&gt;&quot;&#39;', 'HTML escaping changed');
  assert(format.escAttr('`') === '&#96;', 'attribute escaping changed');
  const original = { nested: { value: 1 } };
  const cloned = format.deepClone(original);
  cloned.nested.value = 2;
  assert(original.nested.value === 1, 'deep clone retained a nested reference');
  assert(format.formatNumber(Number.NaN) === '-', 'non-finite number fallback changed');
  assert(format.formatCharsCompact(1500) === '1.5k chars', 'character compaction changed');
  assert(format.formatBytesCompact(1536) === '1.5 KB', 'byte compaction changed');
  assert(format.isoToMs('not-a-date') === 0, 'invalid ISO fallback changed');
  assert(format.safeDateLabel('not-a-date') === '-', 'safe date fallback changed');
  assertJson(format.parseStructuredText('```json\n{"ok":true}\n```'), { ok: true, value: { ok: true } }, 'fenced JSON parsing changed');
  assertJson(format.parseStructuredText('not-json'), { ok: false, value: null }, 'non-JSON parse fallback changed');
  assertJson(format.parseDelimitedValues(' a, b\na,a ', 2), ['a', 'b'], 'delimited value order/dedup changed');
  assert(format.serializeDelimitedValues(['a', 'a', 'b'], 32) === 'a, b', 'delimited serialization changed');
  assert(format.compactJsonPreview({ value: '1234567890' }, 24).endsWith('... truncated ...'), 'JSON preview clipping changed');
  assert(format.slugifyClient('Hello 한국 Wiki') === 'hello-한국-wiki', 'slugifyClient normalization changed');
  assert(format.slugifyClient('---', 'source') === 'source', 'slugifyClient fallback changed');

  assert(text.compactConversationText('  alpha\n beta  ') === 'alpha beta', 'conversation compaction changed');
  assert(text.appendReadableTextChunk('alpha', 'beta') === 'alphabeta', 'ASCII stream chunk joining changed');
  assert(text.appendReadableTextChunk('안녕', 'world') === '안녕 world', 'mixed stream chunk joining changed');
  assert(text.appendAgenticReasoningChunk('한국', '어') === '한국어', 'Korean reasoning chunk joining changed');
  assert(['**', '중요', '**', ' 및 ', '`', '한글API', '`'].reduce(text.appendAgenticReasoningChunk, '') === '**중요** 및 `한글API`',
    'reasoning deltas must preserve Markdown delimiters and model-supplied whitespace');
  assert(text.normalizeAgenticAssistantDisplayText('\n\nanswer  \n\n\n') === 'answer\n\n', 'assistant display normalization changed');
  assert(text.normalizeAgenticAssistantDisplayText('\u00a0\r\n') === '', 'a blank assistant snapshot must stay empty');
  assert(text.normalizeAgenticAssistantDisplayText('answer  \r\n', { maxTrailingNewlines: 0, preserveTrailingInlineSpace: true }) === 'answer',
    'a compact snapshot must remove the entire terminal blank line');
  assert(text.clipConversationText('alpha beta gamma', 11) === 'alpha beta…', 'conversation clipping changed');

  const attachments = loadRendererModule(repoRoot, 'renderer/shared/attachments.ts', {
    document: { createElement() { throw new Error('canvas should not be used by pure cases'); } },
    window: {},
    File: class File {},
    FileReader: class FileReader {},
    Image: class Image {}
  });
  assert(attachments.normalizeChatImageMime('IMAGE/JPG') === 'image/jpeg', 'image MIME alias changed');
  assert(attachments.normalizeChatTextMime('', 'Dockerfile') === 'text/plain', 'known text filename recognition changed');
  assert(attachments.normalizeChatTextMime('', 'index.ts') === 'application/typescript', 'TypeScript MIME inference changed');
  assert(attachments.isChatImageFile({ name: 'photo.webp', type: '' }) === true, 'image extension recognition changed');
  assert(attachments.isChatTextFile({ name: 'notes.md', type: '' }) === true, 'text extension recognition changed');
  assertJson(attachments.scaledImageSize(4000, 2000, 1000), { width: 1000, height: 500 }, 'image scaling changed');
  assert(attachments.dataUrlByteSize('data:text/plain;base64,SGk=') === 2, 'data URL byte count changed');
  assert(attachments.chatAttachmentDuplicateKey({ kind: 'image', id: 'a' }) === 'image:id:a', 'attachment duplicate key changed');
  assert(attachments.uniqueChatClipboardFiles([
    { name: 'a.png', type: 'image/png', size: 10 },
    { name: 'a.png', type: 'image/png', size: 10 }
  ]).length === 1, 'clipboard deduplication changed');
  const metadata = attachments.chatAttachmentMetadata({
    kind: 'text', name: 'a.txt', mime: 'text/plain', size: 3, textLength: 3, preview: 'abc', thumbnailDataUrl: 'forbidden'
  });
  assert(metadata.kind === 'text' && metadata.thumbnailDataUrl === '' && metadata.preview === 'abc', 'text metadata normalization changed');
  assert(attachments.formatTextAttachmentForPrompt({
    kind: 'text', name: 'a".txt', mime: 'text/plain', size: 3, textLength: 3, text: 'x</attached_file>'
  }) === '<attached_file name="a&quot;.txt" mime="text/plain" size="3" chars="3">\nx<\\/attached_file>\n</attached_file>', 'text prompt escaping changed');
  assert(attachments.buildPromptWithTextAttachments('question', [
    { kind: 'text', name: 'a.txt', mime: 'text/plain', size: 1, textLength: 1, text: 'x' },
    { kind: 'image', dataUrl: 'data:image/png;base64,AA==' }
  ]).startsWith('question\n\n<attached_file'), 'text prompt composition changed');

  class ArrayBufferFileReader {
    result: ArrayBuffer = new ArrayBuffer(0);
    onload = () => {};

    readAsArrayBuffer(file) {
      this.result = file.buffer;
      this.onload();
    }
  }
  const attachmentFiles = loadRendererModule(repoRoot, 'renderer/shared/attachments.ts', {
    document: {},
    window: {},
    File: class File {},
    FileReader: ArrayBufferFileReader,
    Image: class Image {}
  });
  const encoded = new TextEncoder().encode('\uFEFFhello').buffer;
  const preparedText = await attachmentFiles.prepareChatTextAttachment({
    name: 'hello.txt', type: 'text/plain', size: encoded.byteLength, buffer: encoded
  });
  assert(preparedText.text === 'hello' && preparedText.textLength === 5, 'text attachment decoding/BOM removal changed');
  let binaryError = '';
  try {
    await attachmentFiles.prepareChatTextAttachment({
      name: 'binary.txt', type: 'text/plain', size: 3, buffer: new Uint8Array([65, 0, 66]).buffer
    });
  } catch (err) {
    binaryError = String(err?.message || err);
  }
  assert(binaryError === 'binary.txt: 바이너리 파일은 첨부할 수 없습니다.', 'binary attachment error changed');
  let sizeError = '';
  try {
    await attachmentFiles.prepareChatTextAttachment({
      name: 'large.txt', type: 'text/plain', size: attachmentFiles.CHAT_TEXT_MAX_SOURCE_BYTES + 1, buffer: new ArrayBuffer(0)
    });
  } catch (err) {
    sizeError = String(err?.message || err);
  }
  assert(sizeError === 'large.txt: 1MB 이하 텍스트 파일만 첨부할 수 있습니다.', 'text attachment size error changed');
  let imageSizeError = '';
  try {
    await attachmentFiles.prepareChatImageAttachment({
      name: 'large.png', type: 'image/png', size: attachmentFiles.CHAT_IMAGE_MAX_SOURCE_BYTES + 1
    });
  } catch (err) {
    imageSizeError = String(err?.message || err);
  }
  assert(imageSizeError === 'large.png: 8MB 이하 이미지만 첨부할 수 있습니다.', 'image attachment size error changed');

  const citations = loadRendererModule(repoRoot, 'renderer/shared/citations.ts');
  assert(citations.normalizeRagCitationId(' d007 ') === 'D7', 'citation ID normalization changed');
  assert(citations.normalizeRagCitationId('doc7') === '', 'invalid citation acceptance changed');
  assert(citations.wikiPathFromCitation({ source_uri: 'wiki:guide/setup', section_path: 'ignored' }) === 'guide/setup', 'wiki source URI parsing changed');
  assert(citations.wikiPathFromCitation({ section_path: 'fallback/path' }) === 'fallback/path', 'citation section fallback changed');
  const citationMap = citations.buildRagCitationMap({
    included_hits: [
      { citation_id: 'D1', source_uri: 'wiki:a', title: 'A' },
      { citation_id: 'D2', source_uri: 'wiki:b', title: 'B' }
    ]
  }, 'used [D2] only');
  assertJson(Object.keys(citationMap), ['D2'], 'unused RAG citations are no longer filtered');
  assertJson(Object.keys(citations.buildMarkdownCitationMap(
    'one [D3, D1] [[guide/setup|Setup]] L2-4\nnext 【D2】 [[guide/next]]'
  )), ['D3', 'D1', 'D2'], 'markdown citation order changed');

  const events = loadRendererModule(repoRoot, 'renderer/shared/agentic-events.ts');
  assert(events.agenticEventErrorMessage({ type: 'runtime_error', output: { message: 'broken' } }) === 'broken', 'nested Agentic error extraction changed');
  assert(events.agenticEventRequiresApproval({ type: 'tool_result', output: { approval_required: true } }) === true, 'approval predicate changed');
  assert(events.agenticEventNeedsTranscriptRender('tool_result') === true, 'transcript render predicate changed');
  assert(events.agenticEventNeedsTranscriptRender('artifact_created') === true, 'image artifact events should trigger transcript rendering');
  assert(events.agenticEventCanPatchLiveTranscript('reasoning_delta') === true, 'live patch predicate changed');
  assert(events.agenticEventCanPatchLiveTranscript('tool_result') === false, 'non-delta live patch predicate changed');
  const mergedDelta = events.mergeAgenticFinalEventList([
    { type: 'reasoning_delta', step: 1, delta: '한국' },
    { type: 'reasoning_delta', step: 1, delta: '어' }
  ]);
  assert(mergedDelta.length === 1, 'mergeable reasoning deltas no longer fold');
  assert(mergedDelta[0].reasoning === '한국어', 'reasoning delta content changed');
  const firstText = { type: 'text_delta', callId: 'caption', text: 'Before. ', ipcSequence: 1 };
  const image = { type: 'artifact_created', output: { artifact: { relativePath: 'output/capture.png' } }, ipcSequence: 2 };
  const nextText = { ...firstText, text: 'After', ipcSequence: 3 };
  const continuedText = { ...nextText, text: ' the image.', ipcSequence: 4 };
  const liveImageEvents = events.canonicalAgenticEventList([firstText, image, nextText]);
  const refreshedImageEvents = events.mergeAgenticEventListsPreservingLocal(liveImageEvents, [firstText, image, nextText, continuedText]);
  assert(refreshedImageEvents.length === 3 &&
    refreshedImageEvents[0].text === 'Before. ' &&
    refreshedImageEvents[1].type === 'artifact_created' &&
    refreshedImageEvents[2].text === 'After the image.',
    'refreshing a streamed response must merge each text part on its original side of the image');
  const consoleChunk = { type: 'tool_delta', step: 1, callId: 'command', tool: 'terminal', text: 'first ', ipcSequence: 1 };
  const consoleChunk2 = { ...consoleChunk, text: 'second ', ipcSequence: 2 };
  const consoleChunk3 = { ...consoleChunk, text: 'third', ipcSequence: 3 };
  const partialConsole = events.canonicalAgenticEventList([consoleChunk, consoleChunk2]);
  const refreshedConsole = events.mergeAgenticFinalEventList(partialConsole, [consoleChunk, consoleChunk2, consoleChunk3]);
  assert(refreshedConsole.length === 1 && refreshedConsole[0].output.text === 'first second third',
    'refreshing a running tool must not duplicate the already streamed console prefix');
  const preserved = events.mergeAgenticEventListsPreservingLocal(
    [{ type: 'stream_error', message: 'local-only' }],
    [{ type: 'run_completed', message: 'remote' }]
  );
  assert(preserved.some((row) => row.message === 'local-only'), 'local terminal event was dropped');
  assert(preserved.some((row) => row.message === 'remote'), 'remote event was dropped');

  const values = new Map();
  const localStorage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); }
  };
  const storage = loadRendererModule(repoRoot, 'renderer/shared/storage.ts', {
    window: { localStorage }
  });
  values.set(storage.LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY, ' legacy-thread ');
  assert(storage.loadStoredAgenticThreadId() === 'legacy-thread', 'legacy Agentic thread read changed');
  assert(values.get(storage.LAST_AGENTIC_THREAD_STORAGE_KEY) === 'legacy-thread', 'legacy Agentic thread migration changed');
  storage.saveStoredAgenticWorkspaceId(' workspace-1 ');
  assert(values.get(storage.LAST_AGENTIC_WORKSPACE_STORAGE_KEY) === 'workspace-1', 'current workspace write changed');
  assert(values.get(storage.LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY) === 'workspace-1', 'legacy workspace mirror changed');
  storage.saveStoredAgenticWorkspaceId('');
  assert(!values.has(storage.LAST_AGENTIC_WORKSPACE_STORAGE_KEY), 'current workspace clear changed');
  assert(!values.has(storage.LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY), 'legacy workspace clear changed');
  const throwingStorage = loadRendererModule(repoRoot, 'renderer/shared/storage.ts', {
    window: {
      localStorage: {
        getItem() { throw new Error('blocked'); },
        setItem() { throw new Error('blocked'); },
        removeItem() { throw new Error('blocked'); }
      }
    }
  });
  assert(throwingStorage.loadStoredAgenticThreadId() === '', 'best-effort storage read changed');
  throwingStorage.saveStoredAgenticThreadId('ignored');

  const noticePanel = { hidden: true, classList: { hidden: true, toggle(_name, force) { this.hidden = force; } } };
  const elements = {
    info: { textContent: '' },
    value: { value: '' },
    checked: { checked: false },
    ingestResultNotice: {
      textContent: '',
      className: '',
      closest() { return noticePanel; }
    }
  };
  let activeElement = null;
  const document = {
    getElementById(id) { return elements[id] || null; },
    get activeElement() { return activeElement; }
  };
  let nextTimer = 0;
  const timers = new Map();
  const dom = loadRendererModule(repoRoot, 'renderer/shared/dom.ts', {
    document,
    window: { getComputedStyle: (el) => el.computedStyle },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  dom.setInfo('info', { ok: true });
  dom.setValue('value', 42);
  dom.setChecked('checked', 1);
  dom.setNotice('ingestResultNotice', '?꾨즺', 'good');
  assert(elements.info.textContent === '{\n  "ok": true\n}', 'info JSON rendering changed');
  assert(elements.value.value === '42', 'element value assignment changed');
  assert(elements.checked.checked === true, 'checkbox assignment changed');
  assert(elements.ingestResultNotice.className === 'notice good', 'notice class changed');
  assert(noticePanel.hidden === false && noticePanel.classList.hidden === false, 'ingest notice panel visibility changed');
  const oldNoticeTimer = timers.get(nextTimer);
  assert(oldNoticeTimer.delay === 5000, 'ordinary KB notices should expire after five seconds');
  dom.setNotice('ingestResultNotice', '새 오류 알림', 'danger');
  assert(timers.size === 1 && timers.get(nextTimer).delay === 8000, 'a new error notice should replace the timer and allow eight seconds');
  oldNoticeTimer.callback();
  assert(elements.ingestResultNotice.textContent === '새 오류 알림' && !noticePanel.hidden, 'an old timer must not dismiss a newer notice');
  timers.get(nextTimer).callback();
  assert(elements.ingestResultNotice.textContent === '' && noticePanel.hidden && noticePanel.classList.hidden, 'expired notice text and floating panel must both disappear');
  timers.clear();
  dom.setNotice('ingestResultNotice', '다시 표시', 'good');

  const focusable = { disabled: false, focus() { activeElement = this; } };
  assert(dom.focusElementWithoutScroll(focusable) === true, 'focus-without-scroll result changed');
  const scrollBox = { scrollHeight: 200, clientHeight: 50, scrollTop: 145, computedStyle: { overflowY: 'auto' } };
  assert(dom.scrollMaxTop(scrollBox) === 150, 'scroll max changed');
  assert(dom.scrollDistanceFromBottom(scrollBox) === 5, 'scroll distance changed');
  assert(dom.shouldKeepScrollAtBottom(scrollBox, 8) === true, 'bottom pin threshold changed');
  assert(dom.elementHasVerticalScroll(scrollBox) === true, 'vertical scroll detection changed');
  assert(dom.elementAllowsVerticalScroll(scrollBox) === true, 'overflow policy detection changed');
  dom.restoreScrollablePosition(scrollBox, 999);
  assert(scrollBox.scrollTop === 150, 'scroll restoration clamp changed');
  const fallbackScrollBox = { scrollHeight: 90, scrollTop: 0, scrollTo() { throw new Error('unsupported'); } };
  dom.scrollScrollableToBottom(fallbackScrollBox);
  assert(fallbackScrollBox.scrollTop === 90, 'scroll-to-bottom fallback changed');
  dom.setNotice('ingestResultNotice', '', 'neutral');
  assert(noticePanel.hidden === true && noticePanel.classList.hidden === true, 'empty ingest notice panel visibility changed');
  assert(timers.size === 0, 'clearing a notice should cancel its timer');
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
