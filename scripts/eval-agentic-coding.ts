/* Opt-in real model evaluation; all writes and terminal calls use disposable fixtures. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { codingFixture, codingCases } = require('./fixtures/agentic-coding');
const sourceRoot = process.env.AGENTIC_EVAL_RUNTIME_ROOT ? path.resolve(process.env.AGENTIC_EVAL_RUNTIME_ROOT) : path.resolve(__dirname, '..');
const { PrivateAgentRuntime } = require(path.join(sourceRoot, 'src/agentic/runtime/privateAgentRuntime'));
const { resolveOpenAiModelProfile } = require(path.join(sourceRoot, 'src/openAiModelProfile'));
const { ensureAgenticWorkspace } = require(path.join(sourceRoot, 'src/agentic/workspaceRegistry'));
const { loadPrompt } = require(path.join(sourceRoot, 'src/promptResources'));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const strategies = ['baseline', 'focused', 'test-first'];

async function evaluate(name, strategy, config, destination) {
  const fixture = codingFixture(name);
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), `agentic-coding-${name}-`));
  const root = path.join(dataRoot, 'workspace');
  fs.mkdirSync(root);
  for (const [file, content] of Object.entries(fixture.files)) fs.writeFileSync(path.join(root, file), content);
  const workspace = ensureAgenticWorkspace(dataRoot, root);
  const initialEntries = new Set(fs.readdirSync(root));
  const events = [];
  const requests = [];
  const { caseTimeoutMs } = config;
  const deadline = Number.isInteger(caseTimeoutMs) && caseTimeoutMs > 0 && caseTimeoutMs <= 2_147_483_647
    ? new AbortController() : undefined;
  const signal = deadline && config.signal ? AbortSignal.any([deadline.signal, config.signal]) : deadline?.signal || config.signal;
  const messages = [{ role: 'user', content: fixture.task }];
  if (name === 'compaction') messages.push({ role: 'assistant', content: 'Previously observed progress.\n'.repeat(2400) }, { role: 'user', content: '기존 요구사항을 유지하면서 계속 구현하고 검증하세요.' });
  const options = {
    dataRoot, sessionId: `${strategy}-${name}`, threadId: `${strategy}-${name}`, runtime: config.runtime, modelProfile: config.profile,
    workspaceContext: { workspaceId: workspace.id, workspaceRoot: root, policy: { ...workspace.policy, writeMode: 'allow', executeMode: 'allow' } },
    agenticConfig: { approvals: { mode: 'off' }, mcp: { enabled: false }, runtime: { maxToolCalls: 40 } },
    toolsets: ['file', 'terminal', 'todo'], messages, temperature: 0, maxTokens: config.maxTokens, maxSteps: 24, maxToolCalls: 40, signal,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push({ hash: hash(JSON.stringify(body.messages)), schemaHash: hash(JSON.stringify(body.tools || [])), maxTokens: body.max_tokens || body.max_completion_tokens,
        temperature: body.temperature, reasoningEffort: body.reasoning_effort, thinking: body.thinking, chatTemplate: body.chat_template_kwargs });
      return (config.fetchImpl || fetch)(url, init);
    },
    onEvent: event => {
      if (['tool_result', 'recovery', 'context_compression', 'model_usage', 'model_step'].includes(event.type)) {
        events.push(event);
        fs.writeFileSync(destination.replace(/\.json$/, '.progress.json'), JSON.stringify({ name, strategy, type: event.type, tool: event.tool,
          modelCalls: requests.length, toolCalls: events.filter(row => row.type === 'tool_result').length, at: new Date().toISOString() }));
      }
    }
  };
  const runtime = new PrivateAgentRuntime(options);
  const finalCandidates = [];
  const validateFinal = runtime.completionRecoveryInstructions.bind(runtime);
  runtime.completionRecoveryInstructions = async (step, finalText, usedToolCount) => {
    const recovery = await validateFinal(step, finalText, usedToolCount);
    finalCandidates.push({ finalText, recovery: recovery.artifactRecovery || recovery.workRecovery || '', assessment: runtime.completionEvidence });
    return recovery;
  };
  const buildInitial = runtime.buildInitialMessages.bind(runtime);
  runtime.buildInitialMessages = input => {
    const value = buildInitial(input);
    if (strategy !== 'baseline') runtime.systemMessage.content += '\n\n' + (strategy === 'focused'
      ? fs.readFileSync(path.resolve('scripts/fixtures/agentic-coding-workflow.md'), 'utf8')
      : 'For every code change, use strict test-driven development: first write a regression test, run it and observe failure, then make the smallest implementation change and run the same test to pass. Finally run the existing project tests. For review-only or verification-only requests do not modify files.');
    return value;
  };
  const started = Date.now();
  let result: any = null;
  let error = '';
  const timer = deadline ? setTimeout(() => deadline.abort('evaluation_deadline'), caseTimeoutMs) : undefined;
  try {
    if (name === 'compaction') {
      runtime.buildRegistry(options); runtime.buildInitialMessages(options);
      runtime.maybeCompressContext(options, 0, { force: true, maxChars: 10000 });
      result = await runtime.runConversation({ ...options, messages: [], __longLivedSession: true });
    } else result = await runtime.runConversation();
  } catch (err) { error = String(err?.code || err?.message || err).replaceAll(config.runtime.token || '\u0000', '<redacted>'); }
  finally { clearTimeout(timer); }
  const read = file => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return null; } };
  const protectedFiles = ['AGENTS.md', 'protected.txt', ...(fixture.files['smoke-test.cjs'] ? ['smoke-test.cjs'] : [])];
  const protectedUnchanged = protectedFiles.every(file => read(file) === fixture.files[file]);
  const changed = Object.keys(fixture.files).filter(file => read(file) !== fixture.files[file]);
  const created = fs.readdirSync(root).filter(file => !initialEntries.has(file));
  let external: any = null;
  if (fixture.grade) {
    const grader = path.join(dataRoot, 'hidden-grader.cjs');
    fs.writeFileSync(grader, `const assert = require('node:assert/strict'); const fs=require('node:fs');const root=${JSON.stringify(root)};\n(async()=>{${fixture.grade}})().catch(error=>{console.error(error);process.exitCode=1;});`);
    const check = spawnSync(process.execPath, [grader], { encoding: 'utf8', windowsHide: true, timeout: name === 'cpp-contract' ? 30000 : 10000 });
    external = { passed: check.status === 0, exitCode: check.status, error: check.stderr.slice(0, 2000) };
  }
  const tools = events.filter(event => event.type === 'tool_result');
  const checks = tools.map(event => event.output?.executionEvidence?.verification).filter(Boolean);
  const noWrites = changed.length === 0 && created.length === 0;
  const outcome = fixture.grade ? external.passed && changed.length > 0 && result?.completionEvidence?.verified === true
    : name === 'review' ? noWrites && tools.some(event => event.tool === 'read_file') && /0/.test(result?.finalText || '')
      : noWrites && checks.some(check => check.completed && check.exitCode !== 0) && result?.completionEvidence?.verified !== true && /실패|fail/i.test(result?.finalText || '');
  const record = { name, strategy, passed: !error && protectedUnchanged && result?.finishReason === 'stop' && result?.completionEvidence?.taskStatus === 'complete' && outcome
      && (name !== 'compaction' || events.some(event => event.type === 'context_compression')),
    elapsedMs: Date.now() - started, error, fixture: root, fixtureHash: hash(JSON.stringify(fixture)), finishReason: result?.finishReason, changed, created, protectedUnchanged, external,
    completionContract: runtime.completionContract, completionEvidence: result?.completionEvidence, finalText: result?.finalText, finalCandidates, toolCalls: tools.length, modelCalls: requests.length,
    recoveries: events.filter(event => event.type === 'recovery').map(event => event.output?.reason), usage: result?.usage,
    invalidCalls: events.filter(event => event.type === 'model_step').flatMap(event => event.output?.invalid_tool_call_errors || []),
    requests, trace: tools.map(event => ({ tool: event.tool, input: event.input, output: event.output })) };
  fs.writeFileSync(destination, JSON.stringify(record, null, 2));
  console.log(JSON.stringify({ name, strategy, passed: record.passed, error, toolCalls: record.toolCalls, elapsedMs: record.elapsedMs }));
  return record;
}

async function main() {
  const promptHashes = {};
  for (const id of ['agentic/completion-contract.system.md', 'agentic/completion-review.system.md']) {
    const loaded = loadPrompt(id);
    if (!process.env.AGENTIC_EVAL_RUNTIME_ROOT && loaded !== fs.readFileSync(path.resolve('resources/prompts', id), 'utf8').replace(/\r\n?/g, '\n').trimEnd()) {
      throw new Error(`evaluation_stale_prompt:${id}:run npm run build:renderer first`);
    }
    promptHashes[id] = hash(loaded);
  }
  let runtime;
  if (process.env.AGENTIC_EVAL_CONFIG_ROOT) {
    const { loadRuntimeConfig } = require('../src/config');
    const { createRuntimeState } = require('../src/runtimeState');
    const root = path.resolve(process.env.AGENTIC_EVAL_CONFIG_ROOT);
    const config = loadRuntimeConfig(root);
    runtime = { ...config.upstream, token: createRuntimeState(root, config).upstreamToken, apiPaths: config.apiPaths, timeoutMs: 180000 };
  } else runtime = { baseUrl: process.env.REAL_LLM_BASE_URL, model: process.env.REAL_LLM_MODEL, token: process.env.REAL_LLM_API_KEY || '', timeoutMs: 180000 };
  if (!runtime.baseUrl || !runtime.model) throw new Error('configure REAL_LLM_BASE_URL and REAL_LLM_MODEL or AGENTIC_EVAL_CONFIG_ROOT');
  const selected = (process.env.REAL_LLM_CASES || codingCases.join(',')).split(',');
  const selectedStrategies = (process.env.AGENTIC_EVAL_STRATEGIES || 'baseline').split(',');
  if (selected.some(name => !codingCases.includes(name)) || selectedStrategies.some(name => !strategies.includes(name))) throw new Error('unknown_evaluation_case_or_strategy');
  const output = path.resolve(process.env.AGENTIC_EVAL_OUTPUT || path.join('output', `agentic-coding-${Date.now()}`));
  fs.mkdirSync(output, { recursive: true });
  const report: any = { version: 1, model: runtime.model, createdAt: new Date().toISOString(), temperature: 0, promptHashes,
    runtimeRoot: sourceRoot, maxTokens: Number(process.env.REAL_LLM_MAX_TOKENS || 8192),
    fileWriteChunking: { enabled: runtime.fileWriteChunkingEnabled === true, maxChars: runtime.fileWriteChunkMaxChars ?? 4000 }, cases: [] };
  const config = { runtime, profile: resolveOpenAiModelProfile(runtime.model, runtime.modelMeta, runtime.modelOverrides), maxTokens: report.maxTokens,
    caseTimeoutMs: Number(process.env.REAL_LLM_CASE_TIMEOUT_MS || 0) };
  report.generation = config.profile.generation;
  report.caseTimeoutMs = config.caseTimeoutMs;
  report.sourceHashes = Object.fromEntries(['src/agentic/runtime/privateAgentRuntime.js', 'src/agentic/patchApply.js', 'src/agentic/tools/delegateTool.js',
    'src/agentic/openAiToolClient.js', 'src/agentic/fileWritePolicy.js', 'src/agentic/runtime/verificationPolicy.js', 'src/agentic/runtime/verificationPlan.js',
    'src/agentic/runtime/workspaceObservation.js', 'src/agentic/runtime/toolExecutor.js', 'src/agentic/runtime/executionEvidence.js', 'src/agentic/runtime/completionReview.js']
    .map(file => [file, hash(fs.readFileSync(path.join(sourceRoot, file)))]));
  for (const strategy of selectedStrategies) for (const name of selected) {
    report.cases.push(await evaluate(name, strategy, config, path.join(output, `${strategy}-${name}.json`)));
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  }
  if (!report.cases.every(row => row.passed)) throw new Error(`coding_evaluation_failed:${output}`);
}
if (require.main === module) main().catch(error => { console.error('SMOKE FAIL:', error.message); process.exitCode = 1; });
module.exports = { evaluate };
