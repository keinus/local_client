/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { once } = require('node:events');
const { installElectronMock, startControlledUpstream, waitFor } = require('./smoke-agentic-ipc-local');
const { estimateTextTokens } = require('../src/contextWindow/tokenEstimation');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// Use the renderer's actual attachment serialization, then invoke the real
// registered IPC handler and inspect the resulting HTTP model request.
function loadAttachmentBuilders() {
  const source = fs.readFileSync(path.resolve(__dirname, '../../renderer/shared/attachments.ts'), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports });
  return module.exports as any;
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-long-input-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  fs.mkdirSync(workspaceRoot);
  const electron = installElectronMock();
  const upstream = await startControlledUpstream();
  let lifecycle;
  try {
    const { registerIpc } = require('../src/ipc');
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
    const { buildPromptWithTextAttachments, buildUserMessageContent } = loadAttachmentBuilders();
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    const model = 'agentic-smoke-model';
    const config: any = {
      provider: { upstreamTimeoutMs: 5000 },
      upstream: {
        baseUrl: `http://127.0.0.1:${upstream.port}/v1/chat/completions`,
        model,
        modelOverrides: {}
      },
      agentic: {}, rag: {}, wiki: {}, apiPaths: {}
    };
    lifecycle = registerIpc({
      runtimeState: { appliedConfig: config, upstreamToken: '' },
      providerKey: 'unused', dataRoot, logFile: path.join(dataRoot, 'smoke.log'),
      historyStore: {
        getStoreMode: () => 'memory', getStorePath: () => '',
        appendMessage: () => {}, appendTurn: () => {}
      }
    });
    const start = electron.handlers.get('agentic:start-run');
    const longText = `BEGIN_EXACT\n${'a'.repeat(80000)}\nMIDDLE_중간_😀\n${'z'.repeat(80000)}\nEND_EXACT`;
    assert(estimateTextTokens(longText) >= 40000, 'fixture must exercise approximately 40K input tokens');
    const imageUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0uoAAAAASUVORK5CYII=';
    const textAttachment = {
      kind: 'text', name: 'requirements.md', mime: 'text/markdown',
      text: longText, textLength: longText.length, size: Buffer.byteLength(longText, 'utf8')
    };
    const imageAttachment = { kind: 'image', name: 'pixel.png', dataUrl: imageUrl };
    const cases: any[] = [
      { name: 'boundary-20000', text: 'x'.repeat(20000), attachments: [] },
      { name: 'boundary-20001', text: 'x'.repeat(20001), attachments: [] },
      { name: 'long-unknown-context', text: longText, attachments: [] },
      { name: 'long-known-context', text: longText, attachments: [], context: 262144 },
      { name: 'text-attachment', text: 'Review the attached requirements.', attachments: [textAttachment], context: 262144 },
      { name: 'image-and-text', text: longText, attachments: [imageAttachment], context: 262144 },
      { name: 'multiple-text-parts', text: 'Review both parts.', attachments: [], context: 262144,
        content: [{ type: 'text', text: longText }, { type: 'text', text: `${longText}\nSECOND_PART_END` }] }
    ];
    for (const test of cases) {
      config.upstream.modelOverrides = test.context ? { [model]: { contextWindow: test.context } } : {};
      const prompt = buildPromptWithTextAttachments(test.text, test.attachments);
      const userContent = test.content || buildUserMessageContent(test.text, test.attachments);
      const runId = `agentic_long_${test.name}`;
      const callIndex = upstream.calls.length;
      const accepted = await start({}, { workspaceId: workspace.id, model, runId, threadId: runId, prompt, userContent });
      assert(accepted.accepted === true, `${test.name}: IPC must accept the full input`);
      // Large completion contracts may page exact evidence before the answer request.
      await waitFor(() => upstream.calls.length > callIndex, 60000);
      const body = upstream.calls[callIndex].body;
      const contents = body.messages.filter((message) => message.role === 'user').map((message) => message.content);
      const expectedParts = typeof userContent === 'string' ? [{ type: 'text', text: userContent }] : userContent;
      const sentParts = contents.flatMap((content) => typeof content === 'string' ? [{ type: 'text', text: content }] : content);
      for (const part of expectedParts) {
        assert(sentParts.some((sent) => JSON.stringify(sent) === JSON.stringify(part)), `${test.name}: full text/image part was changed or lost`);
      }
      const usage = electron.sentRunEvents.find((row) => row.payload?.runId === runId && row.payload?.event?.type === 'context_usage');
      assert(usage?.payload?.event?.output?.contextWindowKnown === Boolean(test.context), `${test.name}: model context provenance not applied`);
      upstream.releaseNext('검토 완료');
      const stored = await waitFor(() => {
        const run = getWorkspaceAgenticRun(workspaceRoot, runId);
        return run?.status === 'completed' ? run : null;
      }, 60000);
      assert(stored.rawPrompt === prompt || stored.raw_prompt === prompt, `${test.name}: stored task must retain full prompt`);
    }

    // The same long input must be accepted by IPC but fail at the model budget,
    // without sending an impossible request or silently shortening the input.
    config.upstream.modelOverrides = { [model]: { contextWindow: 4096 } };
    const callCount = upstream.calls.length;
    const runId = 'agentic_long_over_budget';
    const accepted = await start({}, { workspaceId: workspace.id, model, runId, threadId: runId, prompt: longText });
    assert(accepted.accepted === true, 'oversized input should reach runtime budget validation');
    const failed = await waitFor(() => {
      const run = getWorkspaceAgenticRun(workspaceRoot, runId);
      return run?.status === 'failed' ? run : null;
    });
    assert(upstream.calls.length === callCount, 'irreducible over-budget input must not reach the model');
    assert(JSON.stringify(failed).includes('upstream_input_too_large_after_history_reset'), 'budget failure must retain its terminal capacity error');
    assert(failed.rawPrompt === longText || failed.raw_prompt === longText, 'failed input must remain available in run history');
    console.log(JSON.stringify({ ok: true, cases: cases.length + 1, inputChars: longText.length, estimatedTokens: estimateTextTokens(longText), upstreamCalls: upstream.calls.length }));
  } finally {
    await lifecycle?.beginShutdown();
    upstream.server.closeAllConnections();
    upstream.server.close();
    await once(upstream.server, 'close');
    electron.restore();
  }
}

main().catch((error) => {
  console.error(`SMOKE FAIL: ${error.stack || error.message}`);
  process.exitCode = 1;
});
