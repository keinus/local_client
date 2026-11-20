/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readChatAttachmentDataUrl, saveChatAttachment } = require('../src/attachmentStore');
const { createHistoryStore } = require('../src/historyStore');
const { getAppDb } = require('../src/sqliteDb');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-history-'));
  fs.mkdirSync(path.join(dataRoot, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(dataRoot, 'secrets'), { recursive: true });

  const store = createHistoryStore(dataRoot);
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
  const savedAttachment = saveChatAttachment(dataRoot, {
    name: 'sample.png',
    mime: 'image/png',
    dataUrl: tinyPng,
    width: 1,
    height: 1,
    thumbnailDataUrl: tinyPng
  });
  assert(savedAttachment.path.startsWith('attachments/chat/'), 'attachment should be stored under chat attachment path');
  const reloadedAttachment = readChatAttachmentDataUrl(dataRoot, { path: savedAttachment.path });
  assert(reloadedAttachment.dataUrl.startsWith('data:image/png;base64,'), 'attachment readback data URL mismatch');

  const skippedEmptyAssistant = store.appendTurn({
    threadId: 'empty-answer',
    userContent: 'hello',
    assistantContent: '',
    model: 'm',
    ragEnabled: true,
    kbId: 'default',
    metadata: { req_id: 'r1' }
  });
  assert(skippedEmptyAssistant === false, 'empty assistant turn should not be stored');

  store.appendMessage({
    threadId: 'reasoning-only',
    role: 'user',
    content: 'why',
    model: 'm',
    ragEnabled: false,
    kbId: 'wiki',
    metadata: { req_id: 'reasoning-user' }
  });
  store.appendMessage({
    threadId: 'reasoning-only',
    role: 'assistant',
    content: '',
    model: 'm',
    ragEnabled: false,
    kbId: 'wiki',
    metadata: { req_id: 'reasoning-assistant', reasoning_content: 'hidden thinking only' }
  });

  store.appendTurn({
    threadId: '',
    userContent: 'hello',
    assistantContent: 'world',
    model: 'm',
    ragEnabled: true,
    kbId: 'default',
    metadata: { req_id: 'r2' }
  });
  store.appendTurn({
    threadId: 't2',
    userContent: 'question',
    assistantContent: '    answer()\n',
    model: 'm',
    ragEnabled: false,
    kbId: 'k2',
    metadata: { req_id: 'r3', source: 'agentic' }
  });
  store.appendMessage({
    threadId: 'legacy-user-only',
    role: 'user',
    content: 'legacy prompt without answer',
    model: 'm',
    ragEnabled: true,
    kbId: 'default',
    metadata: { req_id: 'legacy' }
  });
  store.appendMessage({
    threadId: 't2',
    role: 'user',
    content: 'trailing prompt without answer',
    model: 'm',
    ragEnabled: false,
    kbId: 'k2',
    metadata: { req_id: 'trailing' }
  });
  store.appendMessage({
    threadId: 'image-only',
    role: 'user',
    content: '첨부한 이미지에 대해 답변해줘.',
    model: 'vision-m',
    ragEnabled: false,
    kbId: 'wiki',
    metadata: {
      req_id: 'image-1',
      client_request_id: 'cid-image',
      attachments: [
        {
          id: 'abc123',
          name: 'sample.jpg',
          mime: 'image/jpeg',
          size: 1200,
          width: 320,
          height: 240,
          path: 'attachments/chat/abc123.jpg',
          thumbnailDataUrl: 'data:image/jpeg;base64,AAAA'
        }
      ]
    }
  });
  store.appendMessage({
    threadId: 'dedupe',
    role: 'user',
    content: 'dedupe prompt',
    model: 'm',
    ragEnabled: true,
    kbId: 'default',
    metadata: { req_id: 'dedupe-1', client_request_id: 'cid-dedupe' }
  });
  store.appendMessage({
    threadId: 'dedupe',
    role: 'user',
    content: 'dedupe prompt',
    model: 'm',
    ragEnabled: true,
    kbId: 'default',
    metadata: { req_id: 'dedupe-1b', client_request_id: 'cid-dedupe' }
  });
  store.appendMessage({
    threadId: 'dedupe',
    role: 'assistant',
    content: 'dedupe answer draft',
    model: 'm',
    ragEnabled: true,
    kbId: 'default',
    metadata: { req_id: 'dedupe-2', client_request_id: 'cid-dedupe' }
  });
  store.appendMessage({
    threadId: 'dedupe',
    role: 'assistant',
    content: 'dedupe answer final',
    model: 'm',
    ragEnabled: true,
    kbId: 'default',
    metadata: { req_id: 'dedupe-2b', client_request_id: 'cid-dedupe' }
  });

  const all = store.listRecentMessages('', 20);
  assert(all.length === 11, `expected 11 visible messages got ${all.length}`);
  assert(all.some((m) => m.thread_id === 'default'), 'default thread message missing');
  assert(all.some((m) => m.thread_id === 't2'), 't2 thread message missing');
  assert(!all.some((m) => m.thread_id === 'empty-answer'), 'empty assistant thread should be hidden');
  const reasoningAssistant = all.find((m) => m.thread_id === 'reasoning-only' && m.role === 'assistant');
  assert(reasoningAssistant, 'reasoning-only assistant message should remain visible');
  assert(
    reasoningAssistant.metadata_json?.reasoning_content === 'hidden thinking only',
    'reasoning-only assistant metadata should be preserved'
  );
  assert(all.some((m) => m.thread_id === 'legacy-user-only'), 'user-only thread should remain visible');
  assert(all.some((m) => m.content === 'trailing prompt without answer'), 'trailing user-only message should remain visible');
  const imageMessage = all.find((m) => m.thread_id === 'image-only');
  assert(Array.isArray(imageMessage?.metadata_json?.attachments), 'image attachment metadata should be preserved');
  assert(imageMessage.metadata_json.attachments[0].thumbnailDataUrl.startsWith('data:image/jpeg'), 'image thumbnail should be preserved');

  const byT2 = store.listRecentMessages('t2', 10);
  assert(byT2.length === 3, `expected 3 t2 messages got ${byT2.length}`);
  assert(byT2.some((row) => row.role === 'user'), 't2 user role missing');
  assert(byT2.some((row) => row.role === 'assistant' && row.content === '    answer()\n'), 'SMOKE FAIL: Agentic chat history must preserve Markdown indentation and final newline');
  assert(byT2.some((row) => row.content === 'trailing prompt without answer'), 't2 trailing prompt missing');

  const byDedupe = store.listRecentMessages('dedupe', 10);
  assert(byDedupe.length === 2, `expected 2 deduped messages got ${byDedupe.length}`);
  assert(byDedupe.some((row) => row.role === 'user' && row.content === 'dedupe prompt'), 'deduped user missing');
  assert(byDedupe.some((row) => row.role === 'assistant' && row.content === 'dedupe answer final'), 'deduped assistant should keep latest content');

  const db = getAppDb(dataRoot);
  db.exec(
    `CREATE TRIGGER smoke_history_reject_assistant
     BEFORE INSERT ON history_messages
     WHEN NEW.thread_id = 'atomic-turn' AND NEW.role = 'assistant'
     BEGIN
       SELECT RAISE(ABORT, 'smoke assistant rejection');
     END`
  );
  let atomicTurnFailed = false;
  try {
    store.appendTurn({
      threadId: 'atomic-turn',
      userContent: 'must roll back',
      assistantContent: 'reject this',
      model: 'm',
      ragEnabled: false,
      kbId: '',
      metadata: { client_request_id: 'atomic-request' }
    });
  } catch (err) {
    atomicTurnFailed = String(err?.message || err).includes('smoke assistant rejection');
  } finally {
    db.exec('DROP TRIGGER IF EXISTS smoke_history_reject_assistant');
  }
  assert(atomicTurnFailed, 'client-request turn should surface the assistant insert failure');
  assert(store.listRecentMessages('atomic-turn', 10).length === 0, 'failed client-request turn should roll back its user message');
  assert(
    db.prepare("SELECT COUNT(*) AS count FROM history_threads WHERE thread_id = 'atomic-turn'").get().count === 0,
    'failed client-request turn should roll back its thread row'
  );

  const activeThreadId = store.setActiveThread({
    threadId: 't3',
    model: 'm3',
    ragEnabled: true,
    kbId: 'default'
  });
  assert(activeThreadId === 't3', `unexpected active thread ${activeThreadId}`);
  assert(store.getLastActiveThreadId() === 't3', 'last active thread mismatch');

  const threads = store.listThreads();
  assert(threads.some((row) => row.thread_id === 'default'), 'default thread missing');
  assert(threads.some((row) => row.thread_id === 't2'), 't2 thread missing');
  assert(threads.some((row) => row.thread_id === 'dedupe'), 'dedupe thread missing');
  assert(threads.some((row) => row.thread_id === 'reasoning-only'), 'reasoning-only thread missing');
  assert(threads.some((row) => row.thread_id === 'image-only'), 'image-only thread missing');
  assert(!threads.some((row) => row.thread_id === 't3'), 'empty active thread should not be listed');
  assert(!threads.some((row) => row.thread_id === 'empty-answer'), 'empty assistant thread should not be listed');
  assert(threads.some((row) => row.thread_id === 'legacy-user-only'), 'user-only thread should be listed');

  const mode = store.getStoreMode();
  const storePath = store.getStorePath();
  assert(mode === 'sqlite', `unexpected mode ${mode}`);
  assert(path.basename(storePath) === 'llm_wiki.sqlite', `history should reuse wiki sqlite db, got ${storePath}`);

  console.log(JSON.stringify({ ok: true, mode, storePath, threadCount: threads.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
