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
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
