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

async function main() {
  const format = loadRendererModule(repoRoot, 'renderer/shared/format.ts');
  const text = loadRendererModule(repoRoot, 'renderer/shared/conversation-text.ts');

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

  assert(text.compactConversationText('  alpha\n beta  ') === 'alpha beta', 'conversation compaction changed');
  assert(text.appendReadableTextChunk('alpha', 'beta') === 'alphabeta', 'ASCII stream chunk joining changed');
  assert(text.appendReadableTextChunk('안녕', 'world') === '안녕 world', 'mixed stream chunk joining changed');
  assert(text.appendAgenticReasoningChunk('한국', '어') === '한국어', 'Korean reasoning chunk joining changed');
  assert(text.normalizeAgenticAssistantDisplayText('\n\nanswer  \n\n\n') === 'answer\n\n', 'assistant display normalization changed');
  assert(text.clipConversationText('alpha beta gamma', 11) === 'alpha beta…', 'conversation clipping changed');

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
  assert(events.agenticEventCanPatchLiveTranscript('reasoning_delta') === true, 'live patch predicate changed');
  assert(events.agenticEventCanPatchLiveTranscript('tool_result') === false, 'non-delta live patch predicate changed');
  const mergedDelta = events.mergeAgenticFinalEventList([
    { type: 'reasoning_delta', step: 1, delta: '한국' },
    { type: 'reasoning_delta', step: 1, delta: '어' }
  ]);
  assert(mergedDelta.length === 1, 'mergeable reasoning deltas no longer fold');
  assert(mergedDelta[0].reasoning === '한국어', 'reasoning delta content changed');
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
  const dom = loadRendererModule(repoRoot, 'renderer/shared/dom.ts', {
    document,
    window: { getComputedStyle: (el) => el.computedStyle }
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
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
