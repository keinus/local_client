/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { installElectronMock, waitFor } = require('./smoke-agentic-ipc-local');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');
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
  const upstream = await startCodexResponseServer(() => {});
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
        baseUrl: upstream.baseUrl,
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
    const imageBuffer = await require('sharp')({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).png().toBuffer();
    const imageUrl = `data:image/png;base64,${imageBuffer.toString('base64')}`;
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
      const callIndex = upstream.requests.length;
      const accepted = await start({}, { workspaceId: workspace.id, model, runId, threadId: runId, prompt, userContent });
      assert(accepted.accepted === true, `${test.name}: IPC must accept the full input`);
      await waitFor(() => upstream.requests.length > callIndex, 60000);
      const body = upstream.requests[callIndex].body;
      const contents = body.input.filter((message) => message.role === 'user').map((message) => message.content);
      const expectedParts = typeof userContent === 'string' ? [{ type: 'text', text: userContent }] : userContent;
      const sentParts = contents.flatMap((content) => typeof content === 'string' ? [{ type: 'text', text: content }] : content);
      for (const part of expectedParts) {
        const preserved = part.type === 'text'
          ? sentParts.some((sent) => sent.type === 'input_text' && sent.text === part.text)
          : sentParts.some((sent) => sent.type === 'input_image' && /^data:image\//.test(sent.image_url));
        assert(preserved, `${test.name}: full text/image part was changed or lost: ${JSON.stringify(sentParts.map((sent) => ({ type: sent.type, textChars: sent.text?.length, shortText: sent.text?.length < 200 ? sent.text : undefined })))}`);
        if (part.type === 'image_url') {
          const image = sentParts.find((sent) => sent.type === 'input_image');
          const decoded = require('sharp')(Buffer.from(image.image_url.split(',')[1], 'base64'));
          const metadata = await decoded.metadata();
          assert(metadata.width === 8 && metadata.height === 8, 'Codex must retain the attached image dimensions');
        }
      }
      replyCodexText(upstream.requests[callIndex].res, '검토 완료');
      const stored = await waitFor(() => {
        const run = getWorkspaceAgenticRun(workspaceRoot, runId);
        return run?.status === 'completed' ? run : null;
      }, 60000);
      assert(stored.rawPrompt === prompt || stored.raw_prompt === prompt, `${test.name}: stored task must retain full prompt`);
    }

    console.log(JSON.stringify({ ok: true, cases: cases.length, inputChars: longText.length, estimatedTokens: estimateTextTokens(longText), upstreamCalls: upstream.requests.length }));
  } finally {
    await lifecycle?.beginShutdown();
    await upstream.close();
    electron.restore();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

main().catch((error) => {
  console.error(`SMOKE FAIL: ${error.stack || error.message}`);
  process.exitCode = 1;
});
