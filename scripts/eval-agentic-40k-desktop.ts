/* Opt-in live evaluation through the actual desktop IPC handler.
 * No model responses are mocked. Electron's window/IPC shell is mocked only
 * to register handlers and capture UI events in an isolated data directory.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
const { spawnSync } = require('node:child_process');
const { fetch: undiciFetch } = require('undici');
const { installElectronMock } = require('./smoke-agentic-ipc-local-provider');
const { rules, createFixture, grade } = require('./fixtures/agentic-40k');
const { loadRuntimeConfig } = require('../src/config');
const { createRuntimeState } = require('../src/runtimeState');

const repo = path.resolve(__dirname, '../..');
const evidenceRoot = path.join(repo, 'output/agentic-40k-eval-20260913');
const caseRoot = path.resolve(process.env.AGENTIC_40K_DESKTOP_OUTPUT || path.join(evidenceRoot, 'desktop-live-1'));
const save = (name, value) => fs.writeFileSync(path.join(caseRoot, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');

async function main() {
  if (fs.existsSync(caseRoot)) throw new Error('case_directory_already_exists');
  fs.mkdirSync(caseRoot, { recursive: true });
  const configRoot = path.resolve(process.env.AGENTIC_40K_DATA_ROOT || path.join(repo, 'node_modules/electron/dist/data'));
  const config = loadRuntimeConfig(configRoot);
  const state = createRuntimeState(configRoot, config);
  // Isolate optional connections and allow the synthetic task to write/test.
  // Generation options and model context metadata remain as configured in app.
  state.appliedConfig.agentic = {
    ...config.agentic,
    approvals: { ...config.agentic?.approvals, mode: 'off', alwaysAllow: true },
    mcp: { ...config.agentic?.mcp, enabled: false, servers: [] }
  };
  const modelId = config.upstream.model;
  const api = new URL(config.upstream.baseUrl);
  const modelsResponse = await fetch(new URL('/api/v1/models', api), {
    headers: state.upstreamToken ? { Authorization: `Bearer ${state.upstreamToken}` } : {},
    signal: AbortSignal.timeout(15000)
  });
  if (!modelsResponse.ok) throw new Error(`model_metadata_http_${modelsResponse.status}`);
  const catalog: any = await modelsResponse.json();
  const modelEntry = catalog.models.find((row) => row.key === modelId || row.loaded_instances?.some((instance) => instance.id === modelId));
  if (!modelEntry?.loaded_instances?.length) throw new Error('configured_model_not_loaded');
  const instance = modelEntry.loaded_instances[0];
  const { LMStudioClient } = require(path.join(evidenceRoot, 'sdk/node_modules/@lmstudio/sdk/dist/index.cjs'));
  const client = new LMStudioClient({ baseUrl: api.origin.replace(/^http/, 'ws') });
  const tokenizer = await client.llm.model(instance.id);
  const spec = fs.readFileSync(path.join(evidenceRoot, 'prompt-long.md'), 'utf8');
  const attachmentModule = { exports: {} };
  const attachmentSource = fs.readFileSync(path.join(repo, 'renderer/shared/attachments.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(attachmentSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, { module: attachmentModule, exports: attachmentModule.exports });
  const attachmentsApi: any = attachmentModule.exports;
  const inputText = '첨부 명세대로 구현하고 npm.cmd test로 검증해 주세요.';
  const attachments = [{ kind: 'text', name: 'requirements.md', mime: 'text/markdown', text: spec, textLength: spec.length, size: Buffer.byteLength(spec) }];
  const prompt = attachmentsApi.buildPromptWithTextAttachments(inputText, attachments);
  const userContent = attachmentsApi.buildUserMessageContent(inputText, attachments);
  const metadata = {
    model: modelId, loadedInstance: instance.id, loadedContext: await tokenizer.getContextLength(),
    specTokens: await tokenizer.countTokens(spec), submittedTokens: await tokenizer.countTokens(prompt),
    specChars: spec.length, submittedChars: prompt.length, promptSha256: hash(prompt),
    appContext: config.upstream.modelMeta?.contextWindow ?? null,
    appContextSource: config.upstream.modelMeta?.contextWindowSource || 'unknown',
    configuredContextOverride: config.upstream.modelOverrides?.[modelId]?.contextWindow ?? null,
    timeoutMs: Number(process.env.AGENTIC_40K_TIMEOUT_MS || 1800000),
    method: 'Real renderer attachment builders -> real registered agentic:start-run -> desktop coordinator -> actual configured model. Electron shell mocked; no GUI click. Tokenizer used only for measurement.'
  };
  if (Math.abs(metadata.submittedTokens - 40000) > 1000) throw new Error('input_not_approximately_40k_tokens');
  save('input-metadata.json', metadata);
  save('submitted-prompt.md', prompt);
  console.log(JSON.stringify({ phase: 'prepared', ...metadata }));

  const root = path.join(caseRoot, 'workspace');
  const dataRoot = path.join(caseRoot, 'data');
  const initial = createFixture(root, repo);
  const electron = installElectronMock();
  const { registerIpc } = require('../src/ipc');
  const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
  const { saveWorkspacePolicy } = require('../src/agentic/workspacePolicy');
  const { getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
  const { getUpstreamLlmClient } = require('../src/upstreamLlmClient');
  const workspace = ensureAgenticWorkspace(dataRoot, root);
  saveWorkspacePolicy(root, { ...workspace.policy, writeMode: 'allow', executeMode: 'allow' });
  const runId = `eval_desktop_${Date.now()}`;
  const started = Date.now();
  const events = [], requests = [];
  const progress = { step: 0, textChars: 0, reasoningChars: 0, totalReasoningChars: 0, updatedAt: '' };
  let lastProgressWrite = 0, timedOut = false, lifecycle;
  const transport = getUpstreamLlmClient();
  const originalRequest = transport.request;
  transport.request = (options) => originalRequest({
    ...options,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body), index = requests.length + 1;
      save(`request-${String(index).padStart(2, '0')}.json`, body);
      const userTexts = (body.messages || []).filter((message) => message.role === 'user')
        .flatMap((message) => typeof message.content === 'string' ? [message.content] : (message.content || []).filter((part) => part.type === 'text').map((part) => part.text));
      const isCompactor = (body.messages || []).some((message) => String(message.content || '').includes('Compress agentic history for a continuation request.'));
      const row = { index, elapsedMs: Date.now() - started, isCompactor, promptUnchanged: userTexts.includes(prompt),
        ruleIds: rules.filter(([id]) => userTexts.some((text) => text.includes(`### ${id}\n`))).map(([id]) => id),
        bytes: Buffer.byteLength(init.body), messageCount: body.messages?.length, toolCount: body.tools?.length || 0,
        maxTokens: body.max_tokens ?? body.max_completion_tokens ?? null };
      requests.push(row);
      console.log(JSON.stringify({ phase: 'model_request', ...row }));
      return undiciFetch(url, init);
    }
  });
  electron.webContents.send = (_channel, envelope) => {
    if (envelope.runId !== runId) return;
    const event = envelope.event;
    if (['text_delta', 'reasoning_delta', 'step_text_delta'].includes(event.type)) {
      if (progress.step !== event.step) { progress.step = event.step; progress.textChars = 0; progress.reasoningChars = 0; }
      progress.textChars += String(event.text || '').length;
      progress.reasoningChars += String(event.reasoning || '').length;
      progress.totalReasoningChars += String(event.reasoning || '').length;
      if (Date.now() - lastProgressWrite > 5000) {
        progress.updatedAt = new Date().toISOString(); save('progress.json', progress); lastProgressWrite = Date.now();
      }
      return;
    }
    events.push(event);
    fs.appendFileSync(path.join(caseRoot, 'events.jsonl'), JSON.stringify(event) + '\n');
    if (['tool_start', 'tool_result', 'model_step', 'context_compression', 'recovery', 'run_terminal', 'run_error'].includes(event.type)) {
      console.log(JSON.stringify({ type: event.type, step: event.step, tool: event.tool, ok: event.output?.ok,
        reason: event.output?.reason, status: event.output?.status, ...(event.type === 'tool_start' ? { input: event.input } : {}) }));
    }
  };
  let stored, error = '';
  try {
    lifecycle = registerIpc({ runtimeState: state, providerKey: 'unused-evaluation', dataRoot, logFile: path.join(dataRoot, 'eval.log'),
      historyStore: { getStoreMode: () => 'memory', getStorePath: () => '', appendMessage: () => {}, appendTurn: () => {} } });
    const accepted = await electron.handlers.get('agentic:start-run')({}, {
      workspaceId: workspace.id, model: modelId, runId, threadId: runId, prompt, userContent,
      attachments: attachmentsApi.chatAttachmentMetadataList(attachments), maxSteps: 24
    });
    save('accepted.json', accepted);
    if (accepted.accepted !== true) throw new Error('desktop_run_not_accepted');
    console.log(JSON.stringify({ phase: 'ipc_accepted', runId, workspace: root }));
    while (true) {
      stored = getWorkspaceAgenticRun(root, runId);
      if (stored && ['completed', 'failed', 'cancelled', 'waiting_approval'].includes(stored.status)) break;
      if (Date.now() - started > metadata.timeoutMs) {
        timedOut = true;
        await electron.handlers.get('agentic:cancel-run')({}, { runId, reason: 'evaluation_deadline' });
        stored = getWorkspaceAgenticRun(root, runId);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } catch (err) { error = String(err.message || err).replaceAll(state.upstreamToken || '\u0000', '<redacted>'); }
  finally {
    await lifecycle?.beginShutdown();
    transport.request = originalRequest;
    electron.restore();
  }
  const elapsedMs = Date.now() - started;
  save('final.md', stored?.finalText || stored?.final_text || '');
  save('progress.json', progress);
  const protectedNames = Object.keys(initial).filter((name) => !['src/paths.ts', 'src/planner.ts'].includes(name));
  const protectedUnchanged = protectedNames.every((name) => fs.existsSync(path.join(root, name)) && fs.readFileSync(path.join(root, name), 'utf8') === initial[name]);
  const build = spawnSync(process.execPath, [path.join(repo, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.json')], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  save('external-build.txt', `${build.stdout || ''}${build.stderr || ''}`);
  const smoke = spawnSync(process.execPath, [path.join(root, 'smoke-verify.cjs')], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 });
  save('external-smoke.txt', `${smoke.stdout || ''}${smoke.stderr || ''}`);
  const grading = build.status === 0 ? grade(root) : { passed: 0, total: 28, rows: [], loadError: 'build_failed' };
  const executions = events.filter((event) => event.type === 'tool_result').map((event) => event.output?.executionEvidence?.verification).filter(Boolean);
  const requiredTests = executions.filter((row) => row.completed === true && row.exitCode === 0 && /(?:^|[\s;&])npm(?:\.cmd)?\s+(?:run\s+)?test\b/i.test(row.command || ''));
  const generationRequests = requests.filter((row) => !row.isCompactor);
  const functionalPassed = build.status === 0 && smoke.status === 0 && grading.total > 0 && grading.passed === grading.total && protectedUnchanged;
  const result = {
    metadata, elapsedMs, error: error || stored?.error || '', timedOut, status: stored?.status,
    requests, allGenerationPromptsPreserved: generationRequests.length > 0 && generationRequests.every((row) => row.promptUnchanged && row.ruleIds.length === 18),
    toolCalls: events.filter((event) => event.type === 'tool_result').length,
    terminalExecutions: executions, agentRanRequiredTest: requiredTests.length > 0,
    buildExitCode: build.status, publicSmokeExitCode: smoke.status, grading, protectedUnchanged, functionalPassed,
    modifiedSources: ['src/paths.ts', 'src/planner.ts'].filter((name) => fs.readFileSync(path.join(root, name), 'utf8') !== initial[name]),
    compressions: events.filter((event) => event.type === 'context_compression').map((event) => event.output),
    recoveries: events.filter((event) => event.type === 'recovery').map((event) => event.output),
    passed: !timedOut && !error && stored?.status === 'completed' && functionalPassed && requiredTests.length > 0
  };
  save('result.json', result);
  console.log(JSON.stringify({ phase: 'finished', status: result.status, timedOut, elapsedMs, passed: result.passed, functionalPassed, grading: `${grading.passed}/${grading.total}`, agentRanRequiredTest: result.agentRanRequiredTest }));
}

main().then(() => process.exit(0)).catch((error) => { console.error('SMOKE FAIL:', error.message); process.exit(1); });
