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

function testLegacyMigration() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-history-legacy-'));
  const legacyHistoryPath = path.join(dataRoot, 'chat-history.json');
  const legacyState = {
    threads: {
      'legacy-thread': {
        thread_id: 'legacy-thread',
        title: 'Legacy title',
        model_id: 'legacy-model',
        kb_id: 'legacy-kb',
        rag_enabled: true,
        created_at: 100,
        updated_at: 200
      }
    },
    messages: [
      {
        message_id: 'legacy-user-message',
        thread_id: 'legacy-thread',
        role: 'user',
        content: 'legacy question',
        created_at: 110,
        metadata_json: { req_id: 'legacy-user', client_request_id: 'legacy-request', custom: { keep: true } }
      },
      {
        message_id: 'legacy-assistant-message',
        thread_id: 'legacy-thread',
        role: 'assistant',
        content: 'legacy answer',
        created_at: 120,
        metadata_json: { req_id: 'legacy-assistant', client_request_id: 'legacy-request', tokens: 7 }
      }
    ],
    ui: {
      last_active_thread_id: 'legacy-thread',
      sidebar_collapsed: 'true'
    }
  };
  const serialized = JSON.stringify(legacyState, null, 2);
  fs.writeFileSync(legacyHistoryPath, serialized, 'utf8');

  const store = createHistoryStore(dataRoot);
  const archivePath = `${legacyHistoryPath}.migrated.bak`;
  assert(!fs.existsSync(legacyHistoryPath), 'migrated legacy history should leave the active JSON path');
  assert(fs.existsSync(archivePath), 'successful migration should retain a .migrated.bak source backup');
  assert(fs.readFileSync(archivePath, 'utf8') === serialized, 'legacy history backup should preserve the exact source bytes');
  const messages = store.listRecentMessages('legacy-thread', 10);
  assert(messages.length === 2, `expected 2 migrated messages got ${messages.length}`);
  const migratedUser = messages.find((row) => row.message_id === 'legacy-user-message');
  assert(migratedUser?.metadata_json?.custom?.keep === true, 'legacy nested message metadata should be preserved');
  const thread = store.listThreads().find((row) => row.thread_id === 'legacy-thread');
  assert(thread?.title === 'Legacy title', 'legacy thread title should be preserved');
  assert(thread?.model_id === 'legacy-model', 'legacy thread model should be preserved');
  assert(thread?.kb_id === 'legacy-kb', 'legacy thread KB should be preserved');
  assert(thread?.rag_enabled === true, 'legacy thread RAG state should be preserved');
  assert(store.getLastActiveThreadId() === 'legacy-thread', 'legacy UI active thread should be preserved');
  assert(
    getAppDb(dataRoot).prepare("SELECT value FROM history_ui WHERE key = 'sidebar_collapsed'").get()?.value === 'true',
    'legacy auxiliary UI state should be preserved'
  );

  const reopened = createHistoryStore(dataRoot);
  assert(reopened.listRecentMessages('legacy-thread', 10).length === 2, 'reopening after migration should not duplicate messages');
  getAppDb(dataRoot).prepare(
    `UPDATE history_messages
     SET content = ?, metadata_json = ?
     WHERE message_id = ?`
  ).run(
    'sqlite answer after migration',
    JSON.stringify({ req_id: 'sqlite-assistant', client_request_id: 'legacy-request', current: true }),
    'legacy-assistant-message'
  );
  fs.copyFileSync(archivePath, legacyHistoryPath);
  const retried = createHistoryStore(dataRoot);
  const retriedMessages = retried.listRecentMessages('legacy-thread', 10);
  assert(retriedMessages.length === 2, 'retrying the migration should remain idempotent');
  const retriedAssistant = retriedMessages.find((row) => row.message_id === 'legacy-assistant-message');
  assert(
    retriedAssistant?.content === 'sqlite answer after migration',
    'retrying legacy migration must not overwrite newer SQLite message content'
  );
  assert(
    retriedAssistant?.metadata_json?.current === true && retriedAssistant?.metadata_json?.req_id === 'sqlite-assistant',
    'retrying legacy migration must not overwrite newer SQLite message metadata'
  );
  assert(retriedAssistant?.created_at === 120, 'retrying legacy migration should preserve the existing message timestamp');
  assert(fs.existsSync(`${legacyHistoryPath}.migrated-1.bak`), 'a retried migration should retain a separate source backup');

  const corruptRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-history-corrupt-'));
  const corruptPath = path.join(corruptRoot, 'chat-history.json');
  const corruptBytes = '{"threads":';
  fs.writeFileSync(corruptPath, corruptBytes, 'utf8');
  let parseFailed = false;
  try {
    createHistoryStore(corruptRoot);
  } catch (err) {
    parseFailed = String(err?.message || err).includes('history_migration_parse_failed');
  }
  assert(parseFailed, 'corrupt legacy history should fail with an explicit migration error');
  assert(fs.readFileSync(corruptPath, 'utf8') === corruptBytes, 'corrupt legacy history should remain untouched');
  assert(!fs.existsSync(`${corruptPath}.migrated.bak`), 'failed migration must not archive or delete the source');

  const rollbackRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-history-rollback-'));
  const rollbackPath = path.join(rollbackRoot, 'chat-history.json');
  fs.writeFileSync(rollbackPath, JSON.stringify({
    threads: {
      rollback: { thread_id: 'rollback', title: 'rollback', created_at: 1, updated_at: 2 }
    },
    messages: [
      { message_id: 'migration-failure-user', thread_id: 'rollback', role: 'user', content: 'question', created_at: 1 },
      { message_id: 'migration-failure-assistant', thread_id: 'rollback', role: 'assistant', content: 'answer', created_at: 2 }
    ],
    ui: { last_active_thread_id: 'rollback' }
  }), 'utf8');
  const rollbackDb = getAppDb(rollbackRoot);
  rollbackDb.exec(
    `CREATE TRIGGER smoke_history_reject_migration
     BEFORE INSERT ON history_messages
     WHEN NEW.message_id = 'migration-failure-assistant'
     BEGIN
       SELECT RAISE(ABORT, 'smoke migration rejection');
     END`
  );
  let migrationFailed = false;
  try {
    createHistoryStore(rollbackRoot);
  } catch (err) {
    migrationFailed = String(err?.message || err).includes('history_migration_failed');
  }
  assert(migrationFailed, 'failed legacy migration should surface an explicit migration error');
  assert(fs.existsSync(rollbackPath), 'failed legacy migration should retain the source JSON');
  assert(
    rollbackDb.prepare("SELECT COUNT(*) AS count FROM history_threads WHERE thread_id = 'rollback'").get().count === 0,
    'failed legacy migration should roll back its thread rows'
  );
  assert(
    rollbackDb.prepare("SELECT COUNT(*) AS count FROM history_messages WHERE thread_id = 'rollback'").get().count === 0,
    'failed legacy migration should roll back its message rows'
  );
  rollbackDb.exec('DROP TRIGGER IF EXISTS smoke_history_reject_migration');
  const recovered = createHistoryStore(rollbackRoot);
  assert(recovered.listRecentMessages('rollback', 10).length === 2, 'legacy migration should recover after the DB error is removed');
  assert(fs.existsSync(`${rollbackPath}.migrated.bak`), 'recovered legacy migration should archive its source');
}

function main() {
  testLegacyMigration();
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
    assistantContent: 'answer',
    model: 'm',
    ragEnabled: false,
    kbId: 'k2',
    metadata: { req_id: 'r3' }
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
  assert(byT2.some((row) => row.role === 'assistant'), 't2 assistant role missing');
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
