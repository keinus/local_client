const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { installElectronMock, waitFor } = require('./smoke-agentic-ipc-local');
const { startCodexResponseServer, replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');
const { readZipArchive, writeZipArchive } = require('../src/wiki/kbZipCodec');

const toolName = 'kb_register_file';
const wikiPath = 'wiki/operations/greenhouse.md';
const backupPath = 'wiki/operations/library.md';
const richBackupPath = 'wiki/operations/map.md';

async function checkDesktopRegistration(dataRoot) {
  const workspaceRoot = path.join(dataRoot, 'workspace');
  const sourceFolder = path.join(workspaceRoot, 'field notes');
  fs.mkdirSync(sourceFolder, { recursive: true });
  const source = '구름정원 온실에는 매주 화요일에 물을 줍니다.';
  fs.writeFileSync(path.join(sourceFolder, 'watering.txt'), source);
  const markdown = '# 구름정원 온실 관리\n\n' + source + '\n';
  const filePath = 'greenhouse.md';
  const backupFile = path.join(workspaceRoot, 'library.zip');
  writeZipArchive(backupFile, [
    { name: 'kb-export.json', data: JSON.stringify({ schemaVersion: 2, docs: [{ layer: 'wiki', path: backupPath, title: '별빛도서관 자료 대출' }] }) },
    { name: backupPath, data: '# 별빛도서관 자료 대출\n\n대출 기간은 14일입니다.\n' }
  ]);
  assert.throws(() => readZipArchive(backupFile, { maxExpandedBytes: 16 }), /kb_zip_expanded_limit/);
  fs.copyFileSync(backupFile, path.join(dataRoot, 'outside.zip'));
  const electron = installElectronMock();
  const receipts = new Map();
  let call: { id: string; args?: any; author?: boolean; absent?: boolean; approve?: boolean | 'cancel'; beforeApproval?: (row: any) => void };
  let providerFailure;
  const live = process.env.PA_KB_SMOKE_LOCAL_MODEL === '1';
  const provider = live ? null : await startCodexResponseServer(({ body, res }) => {
    try {
      const output = body.input.filter((item) => item.type === 'function_call_output').at(-1);
      const tool = body.tools.find((row) => row.name === toolName);
      if (call.absent || !tool) {
        assert.equal(Boolean(tool), !call.absent, 'Desktop Codex must expose KB registration in writable workspaces');
        replyCodexText(res);
      } else if (output?.call_id === call.id) {
        const value = typeof output.output === 'string' ? output.output : output.output[0].text;
        receipts.set(call.id, JSON.parse(value));
        replyCodexText(res, 'KB registration receipt received.');
      } else if (call.author && output?.call_id !== 'prepare-note') {
        assert(body.tools.some((row) => row.name === 'exec_command'));
        const command = process.platform === 'win32'
          ? "$note = Get-Content -Raw -Encoding UTF8 -LiteralPath 'field notes/watering.txt'; [IO.File]::WriteAllText((Join-Path (Get-Location) 'greenhouse.md'), ('# 구름정원 온실 관리' + [Environment]::NewLine + [Environment]::NewLine + $note + [Environment]::NewLine))"
          : "{ printf '# 구름정원 온실 관리\\n\\n'; cat 'field notes/watering.txt'; printf '\\n'; } > greenhouse.md";
        replyCodexCall(res, 'exec_command', { cmd: command }, 'prepare-note');
      } else replyCodexCall(res, toolName, call.args, call.id);
    } catch (error) {
      providerFailure = error;
      replyCodexText(res, 'Fixture assertion failed.');
    }
  });
  const { getWikiDoc, initWiki, listWikiTreeChildren, wikiStats, updateWikiDoc } = require('../src/wikiStore');
  const { closeAllAppDbs } = require('../src/sqliteDb');
  const { closeWikiSearchDbs } = require('../src/wikiSearchStore');
  const { installWikiSearchProjectionHost, closeWikiSearchProjectionHost } = require('../src/wikiSearchProjectionHost');
  const { shutdownCodexRuns } = require('../src/agentic/codexRunService');
  const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
  const { saveWorkspacePolicy } = require('../src/agentic/workspacePolicy');
  const { getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
  const configured = live ? require('../src/config').loadRuntimeConfig(path.resolve(__dirname, '../../node_modules/electron/dist/data')) : null;
  const connection = live ? new URL(configured.upstream.baseUrl) : null;
  if (connection) assert.match(connection.hostname, /^(?:localhost$|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|\[::1\]$)/i, 'use a local or private-network model for the live smoke');
  const config = {
    upstream: live ? configured.upstream : { baseUrl: provider.baseUrl, model: 'oss-test' }, apiPaths: configured?.apiPaths || {}, rag: { enabledDefault: false },
    wiki: { searchSyncMode: 'after_commit', semanticSearchEnabled: false, annEnabled: false, embeddingProvider: 'disabled' },
    agentic: { rag: { enabled: false } }
  };
  const upstreamToken = live ? require('../src/runtimeState').createRuntimeState(path.resolve(__dirname, '../../node_modules/electron/dist/data'), configured).upstreamToken : '';
  let lifecycle;
  try {
    installWikiSearchProjectionHost();
    initWiki(dataRoot, config);
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    lifecycle = require('../src/ipc').registerIpc({ dataRoot, logFile: path.join(dataRoot, 'test.log'),
      runtimeState: { appliedConfig: config, upstreamToken }, historyStore: {} });
    const invoke = (name, payload) => electron.handlers.get(name)({ sender: Object.assign(new (require('node:events').EventEmitter)(), { id: 1 }) }, payload);
    async function run(next: typeof call, prompt: string, threadId = 'kb-thread') {
      call = next;
      const accepted = await invoke('agentic:start-run', { workspaceId: workspace.id, runId: call.id, threadId, model: config.upstream.model, prompt });
      assert(accepted.accepted);
      if (next.approve !== undefined) {
        const { listCodexApprovals } = require('../src/agentic/codexApprovals');
        const approval = await waitFor(() => listCodexApprovals(dataRoot, workspace.id).find((row) => row.runId === next.id));
        assert.equal(approval.operation, 'kb_register');
        assert.equal(approval.toolName, toolName);
        assert.equal(approval.arguments.wikiPath, next.args.wiki_path);
        assert.equal(getWikiDoc(dataRoot, next.args.wiki_path, config), null, 'KB must not change before approval');
        next.beforeApproval?.(approval);
        if (next.approve === 'cancel') {
          assert((await invoke('agentic:cancel-run', { runId: next.id })).ok);
          assert(!listCodexApprovals(dataRoot, workspace.id).some((row) => row.id === approval.id));
          assert.equal(getWikiDoc(dataRoot, next.args.wiki_path, config), null);
        } else {
          await invoke('agentic:decide-approval', { approvalId: approval.id, approved: next.approve });
        }
      }
      const finished = await waitFor(terminalSnapshot, live ? 240000 : 45000);
      function terminalSnapshot() {
        const row = getWorkspaceAgenticRun(workspaceRoot, next.id);
        if (!live && next.approve === undefined) {
          assert(!electron.sentRunEvents.some(({ payload }) => payload.runId === next.id && payload.event?.output?.approval_required === true),
            `Always-approved KB registration must not wait for approval: ${next.id}`);
        }
        return row && ['completed', 'failed', 'cancelled'].includes(row.status) && row;
      }
      if (providerFailure) throw providerFailure;
      assert.equal(finished.status, next.approve === 'cancel' ? 'cancelled' : 'completed', finished.error || finished.finalText);
      if (live) {
        const operations = (finished.events || []).filter((row) => row.type === 'tool_result' && (row.output?.tool === toolName || row.tool === toolName));
        const receipt = operations.flatMap((event) => event.output?.contentItems || []).map((item) => JSON.parse(item.text)).find((value) => value.ok);
        if (!receipt) throw new Error(`local model did not register a document (${operations.length} KB tool results)`);
        return receipt;
      }
      return receipts.get(next.id);
    }

    const nativeThreadId = (runId) => getWorkspaceAgenticRun(workspaceRoot, runId).events
      .find((event) => event.type === 'codex_thread')?.output.threadId;
    if (!live) {
      saveWorkspacePolicy(workspaceRoot, { writeMode: 'deny' });
      await run({ id: 'legacy-thread', absent: true }, '온실 자료를 읽는 방법을 설명해줘');
      const legacyThread = nativeThreadId('legacy-thread');
      assert(legacyThread);
      saveWorkspacePolicy(workspaceRoot, { writeMode: 'ask' });
      await run({ id: 'resume-legacy-thread', absent: true }, '이어서 설명해줘');
      assert.equal(nativeThreadId('resume-legacy-thread'), legacyThread, 'unrelated turns must keep the saved native session');
    }
    const mdArgs = { path: filePath, wiki_path: wikiPath };
    const first = await run({ id: 'write-document', args: mdArgs, author: true }, `"${sourceFolder}" 폴더의 데이터를 KB에 등록해줘`);
    assert.equal(first.stats.wikiImported, 1);
    assert.equal(first.stats.skipped, 0);
    if (live) {
      const document = getWikiDoc(dataRoot, first.paths[0], config);
      assert.match(document.body_markdown, /구름정원/);
      assert.match(document.body_markdown, /화요일/);
      const replay = await run({ id: 'repeat-live-registration' }, '방금 등록한 Markdown 파일을 같은 Wiki 경로에 다시 한 번 KB에 등록해줘');
      assert.equal(replay.stats.wikiImported, 0);
      assert.equal(replay.stats.skipped, 1);
      assert.deepEqual(replay.paths, [document.path]);
      assert.equal(getWikiDoc(dataRoot, document.path, config).revision, document.revision);
      await waitFor(() => wikiStats(dataRoot, config).searchPending === 0, 30000);
      const search = await invoke('knowledge:rag-search', { requestId: 'live-greenhouse', query: '구름정원 온실 물 주는 요일 화요일' });
      assert(search.hits.some((hit) => hit.source_uri === `wiki:${document.path}` && hit.text.includes('화요일')));
      console.log(JSON.stringify({ ok: true, model: config.upstream.model, imported: document.path, duplicatesOnRerun: 0, ragQueries: 1 }));
      return;
    }
    const saved = getWikiDoc(dataRoot, wikiPath, config);
    assert.equal(saved.body_markdown.replace(/\r\n/g, '\n'), markdown);
    const edited = updateWikiDoc(dataRoot, saved.id, { bodyMarkdown: markdown + '\n검토 메모\n' }, config);

    await shutdownCodexRuns();
    const markdownRerun = await run({ id: 'repeat-document', args: mdArgs }, 'Please take greenhouse.md and add it to the KB again.');
    assert.equal(nativeThreadId('repeat-document'), nativeThreadId('write-document'));
    assert.equal(markdownRerun.stats.wikiImported, 0);
    assert.equal(markdownRerun.stats.skipped, 1);
    const after = getWikiDoc(dataRoot, wikiPath, config);
    assert.equal(after.id, saved.id);
    assert.equal(after.revision, edited.revision);
    assert(after.body_markdown.includes('검토 메모'));

    const zipArgs = { path: 'library.zip' };
    const zip = await run({ id: 'restore-archive', args: zipArgs }, 'library.zip을 KB에 복원해줘');
    const zipReplay = await run({ id: 'repeat-archive', args: zipArgs }, 'library.zip을 KB에 다시 넣어줘');
    assert.equal(zip.stats.wikiImported, 1);
    assert.equal(zipReplay.stats.wikiImported, 0);
    assert.equal(zipReplay.stats.wikiUpdated, 0);
    assert.equal(zipReplay.stats.skipped, 1);
    assert.equal(listWikiTreeChildren(dataRoot, { parentPath: 'wiki/operations' }, config).direct_doc_count, 2);

    const outside = await run({ id: 'outside-archive', args: { path: '../outside.zip' } }, 'outside.zip을 KB에 등록해줘');
    assert.equal(outside.error, 'kb_file_outside_workspace');
    const unsolicited = await run({ id: 'unrequested-write', args: mdArgs }, 'KB에 등록하지 마. 온실 등록 방법만 설명해줘');
    assert.equal(unsolicited.error, 'kb_registration_request_required');
    const refused = await run({ id: 'no-files', args: mdArgs }, 'Please add no files to the KB.');
    assert.equal(refused.error, 'kb_registration_request_required');
    const approvalArgs = { path: filePath, wiki_path: 'wiki/operations/approved-note.md' };
    const wrongType = await run({ id: 'raw-document', args: { path: 'field notes/watering.txt' } }, '이 파일을 KB에 등록해줘');
    assert.equal(wrongType.error, 'kb_registration_file_type');
    writeZipArchive(path.join(workspaceRoot, 'ordinary.zip'), [{ name: 'notes.md', data: markdown }]);
    const invalidZip = await run({ id: 'invalid-zip', args: { path: 'ordinary.zip' } }, 'ordinary.zip을 KB에 등록해줘');
    assert.equal(invalidZip.error, 'kb_zip_manifest_missing');
    for (const [name, docs, expected] of [
      ['bad-layer', [{ path: backupPath, layer: 'other' }], 'kb_zip_doc_layer_invalid'],
      ['duplicate-paths', [{ path: backupPath, layer: 'wiki' }, { path: backupPath, layer: 'wiki' }], 'kb_zip_entry_duplicate']
    ] as const) {
      writeZipArchive(path.join(workspaceRoot, `${name}.zip`), [
        { name: 'kb-export.json', data: JSON.stringify({ schemaVersion: 2, docs }) },
        { name: backupPath, data: '# Corrupt manifest fixture\n' }
      ]);
      const invalid = await run({ id: name, args: { path: `${name}.zip` } }, `${name}.zip을 KB에 등록해줘`);
      assert.equal(invalid.error, expected);
    }
    assert.equal(listWikiTreeChildren(dataRoot, { parentPath: 'wiki/operations' }, config).direct_doc_count, 2);

    const { createWikiDoc, knowledgeStoreInternals: { openWikiDb } } = require('../src/wikiStore');
    const { ensureKnowledgeSchema } = require('../src/knowledge/schema');
    const { putBlob, readBlob } = require('../src/knowledge/assetStore');
    const { exportArchive } = require('../src/knowledge/kbArchiveV3');
    const archiveRoot = path.join(dataRoot, 'archive-source');
    const archiveConfig = { ...config.wiki, searchSyncMode: 'manual' };
    initWiki(archiveRoot, archiveConfig);
    const archiveDb = openWikiDb(archiveRoot, archiveConfig);
    ensureKnowledgeSchema(archiveDb);
    const image = await require('sharp')({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
    const imageId = putBlob(archiveRoot, archiveDb, image, 'image/png');
    const richBody = `# 달빛공원 산책로\n\n새벽에는 달빛공원 동쪽 입구를 이용합니다.\n\n![안내 지도](kb-asset:${imageId})\n`;
    createWikiDoc(archiveRoot, { path: richBackupPath, bodyMarkdown: richBody }, archiveConfig);
    assert.equal((await exportArchive(archiveRoot, { zipPath: path.join(workspaceRoot, 'park.zip') }, archiveConfig)).schemaVersion, 3);
    const richZipArgs = { path: 'park.zip' };
    const richZip = await run({ id: 'restore-v3', args: richZipArgs }, 'park.zip을 KB에 복원해줘');
    assert.equal(richZip.stats.wikiImported, 1);
    assert.deepEqual(richZip.paths, [richBackupPath]);
    const richWiki = getWikiDoc(dataRoot, richBackupPath, config);
    assert.equal(richWiki.body_markdown, richBody);
    assert.deepEqual(readBlob(dataRoot, openWikiDb(dataRoot, config), imageId), image);
    const richReplay = await run({ id: 'repeat-v3', args: richZipArgs }, 'park.zip을 KB에 다시 복원해줘');
    assert.equal(richReplay.stats.wikiImported, 0);
    assert.equal(richReplay.stats.wikiUpdated, 0);
    assert.equal(getWikiDoc(dataRoot, richBackupPath, config).revision, richWiki.revision);

    await waitFor(() => wikiStats(dataRoot, config).searchPending === 0, 30000);
    for (const [query, expected] of [['구름정원 온실 화요일', wikiPath], ['별빛도서관 자료 대출 14일', backupPath], ['달빛공원 산책로 동쪽 입구', richBackupPath]]) {
      const search = await invoke('knowledge:rag-search', { requestId: expected, query });
      assert(search.hits.some((hit) => hit.source_uri === `wiki:${expected}` && hit.text.length > 0), `RAG missed ${expected}`);
    }

    for (const executionMode of [undefined, 'always']) {
      Object.assign(config.agentic, { approvals: { executionMode } });
      const args = { path: filePath, wiki_path: `wiki/operations/automatic-${executionMode || 'default'}.md` };
      for (const [index, prompt] of ['이 문서도 넣어줘', '진행해줘', 'KB 등록을 진행해줘'].entries()) {
        const automatic = await run({ id: `automatic-${executionMode || 'default'}-${index}`, args }, prompt);
        assert.equal(automatic.stats.wikiImported, index === 0 ? 1 : 0);
        assert.equal(automatic.stats.skipped, index === 0 ? 0 : 1);
        assert.equal(getWikiDoc(dataRoot, args.wiki_path, config).body_markdown.replace(/\r\n/g, '\n'), markdown);
      }
    }

    Object.assign(config.agentic, { approvals: { executionMode: 'manual' } });
    for (const [id, prompt] of [['ambiguous-follow-up', '이 문서도 넣어줘'], ['quoted-example', '"KB에 등록해줘"라는 문장을 번역해줘'],
      ['conditional-registration', 'Save notes.md to the KB only after I approve.']]) {
      const ambiguous = await run({ id, args: approvalArgs, approve: false }, prompt);
      assert.equal(ambiguous.error, 'kb_registration_declined');
    }
    const declined = await run({ id: 'decline-registration', args: approvalArgs, approve: false }, 'greenhouse.md를 KB에 등록해줘');
    assert.equal(declined.error, 'kb_registration_declined');
    await run({ id: 'cancel-registration', args: approvalArgs, approve: 'cancel' }, 'greenhouse.md를 KB에 등록해줘');
    const preparedPath = path.join(workspaceRoot, filePath);
    const accepted = await run({ id: 'approve-registration', args: approvalArgs, approve: true, beforeApproval(row) {
      assert.equal(row.arguments.sha256, createHash('sha256').update(fs.readFileSync(preparedPath)).digest('hex'));
      fs.writeFileSync(preparedPath, '# A different file after approval was requested\n');
    } }, 'greenhouse.md를 KB에 등록하세요');
    assert.equal(accepted.stats.wikiImported, 1);
    assert.equal(getWikiDoc(dataRoot, approvalArgs.wiki_path, config).body_markdown.replace(/\r\n/g, '\n'), markdown);
    Object.assign(config.agentic, { approvals: { executionMode: 'always' } });

    saveWorkspacePolicy(workspaceRoot, { writeMode: 'deny' });
    const denied = await run({ id: 'readonly-resume', args: mdArgs }, 'greenhouse.md를 KB에 등록해줘');
    assert.equal(denied.error, 'kb_registration_unavailable');
    assert.equal(nativeThreadId('readonly-resume'), nativeThreadId('write-document'));
    await run({ id: 'readonly', absent: true }, 'library.zip을 KB에 등록해줘', 'read-only-thread');
    console.log(JSON.stringify({ ok: true, markdownImported: 1, zipImported: 2, duplicatesOnRerun: 0, ragQueries: 3 }));
  } finally {
    await lifecycle?.beginShutdown();
    await closeWikiSearchProjectionHost();
    await closeWikiSearchDbs(dataRoot);
    closeAllAppDbs();
    await provider?.close();
    electron.restore();
  }
}

async function main() {
  if (process.argv[2] === '--fixture') return await checkDesktopRegistration(process.argv[3]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-agentic-kb-smoke-'));
  try {
    const result = spawnSync(process.execPath, [__filename, '--fixture', root], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, encoding: 'utf8',
      timeout: process.env.PA_KB_SMOKE_LOCAL_MODEL === '1' ? 540000 : 180000
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    process.stdout.write(result.stdout);
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert(path.basename(root).startsWith('pa-agentic-kb-smoke-'));
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

void main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
