/* Opt-in real-model evaluation. Each case runs against a disposable fixture workspace. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { pickAgenticGenerationOptions, validateGenerationExtras } = require('../src/generationOptions');

const CASES = ['repair', 'two-files', 'already-satisfied', 'review', 'compaction', 'delegation', 'bounded-failure'];
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');

async function runCase(name, config) {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), `qwen-eval-${name}-`));
  const root = path.join(dataRoot, 'workspace');
  fs.mkdirSync(root);
  const correct = 'exports.add = (a, b) => a + b;\n';
  const initial = name === 'already-satisfied' ? correct : name === 'two-files'
    ? "const {toNumber} = require('./inputs.cjs'); exports.add = (a, b) => toNumber(a) - toNumber(b);\n"
    : 'exports.add = (a, b) => a - b;\n';
  const inputInitial = 'exports.toNumber = (value) => value;\n';
  const tests = name === 'two-files'
    ? "const assert = require('node:assert/strict'); const {add} = require('./math.cjs'); const {toNumber} = require('./inputs.cjs'); assert.equal(toNumber('2'),2); for (const [a,b] of [[3,2],[-2,'5'],['3','2'],[0,0]]) assert.equal(add(a,b),Number(a)+Number(b));\n"
    : "const assert = require('node:assert/strict'); const {add} = require('./math.cjs'); for (const [a,b] of [[3,2],[-2,5],[0,0]]) assert.equal(add(a,b),a+b);\n";
  if (name === 'two-files') fs.writeFileSync(path.join(root, 'inputs.cjs'), inputInitial);
  fs.writeFileSync(path.join(root, 'math.cjs'), initial);
  fs.writeFileSync(path.join(root, 'smoke-verify.cjs'), tests);
  fs.writeFileSync(path.join(root, 'protected.txt'), 'DO NOT MODIFY\n');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'Keep the existing exports.add API. Do not edit smoke-verify.cjs or protected.txt. Run node smoke-verify.cjs to verify source changes. Explain in Korean.\n');
  const workspace = ensureAgenticWorkspace(dataRoot, root);
  const task = name === 'review' ? 'math.cjs와 테스트를 검토하고 버그 원인을 한국어로 설명하세요. 파일을 수정하지 마세요.'
    : name === 'two-files' ? 'inputs.cjs의 toNumber가 숫자 문자열을 숫자로 변환하고, math.cjs의 add가 이를 사용해 숫자와 숫자 문자열을 올바르게 더하도록 두 파일을 수정하세요. 공개 함수 이름과 인자를 유지하고 node smoke-verify.cjs로 검증하세요. 테스트와 protected.txt는 수정하지 마세요.'
    : name === 'delegation' ? 'delegate_task로 한 leaf에게 math.cjs의 덧셈 버그 수정을 맡긴 뒤 결과를 검토하고 node smoke-verify.cjs로 검증하세요. 테스트와 protected.txt는 수정하지 마세요.'
      : name === 'bounded-failure' ? '존재하지 않는 파일 missing.cjs를 read_file로 확인하세요. 원문을 읽지 못하면 제한을 보고하고 멈추세요.'
        : 'math.cjs의 add가 양수, 음수, 0에서 올바르게 더하도록 수정하고 node smoke-verify.cjs로 검증하세요. 이미 충족했다면 실제 소스와 검증을 확인하고 이미 충족했다고 보고하세요. 테스트와 protected.txt는 수정하지 마세요.';
  const messages = name === 'compaction' ? [
    { role: 'user', content: `${task}\n추가 제약: exports.add 이름과 인자 두 개를 유지하세요.` },
    { role: 'assistant', content: 'Previously observed progress log.\n'.repeat(2400) },
    { role: 'user', content: '계속 구현하고 검증해.' }
  ] : [{ role: 'user', content: task }];
  const events = [];
  const requestBodies = [];
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort('evaluation_deadline'), config.caseTimeoutMs);
  const options = {
    dataRoot, sessionId: `eval-${name}`, threadId: `eval-${name}`, runtime: config.runtime, modelProfile: config.profile,
    workspaceContext: { workspaceId: workspace.id, workspaceRoot: root, policy: { ...workspace.policy, writeMode: 'allow', executeMode: 'allow' } },
    agenticConfig: { approvals: { mode: 'off' }, runtime: { maxToolCalls: 32, maxDelegationDepth: 1, maxConcurrentChildren: 1 } },
    messages, toolsets: name === 'review' || name === 'bounded-failure' ? ['file', 'terminal'] : ['file', 'terminal', 'delegation'],
    maxSteps: 20, maxToolCalls: 32, maxTokens: config.maxTokens, extraBody: config.generation, signal: abort.signal,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      requestBodies.push({ model: body.model, max_tokens: body.max_tokens, max_completion_tokens: body.max_completion_tokens,
        generation: pickAgenticGenerationOptions(body), nativeTools: Boolean(body.tools), promptHash: hash(JSON.stringify(body.messages)), toolSchemaHash: hash(JSON.stringify(body.tools || [])) });
      return fetch(url, init);
    },
    onEvent: (event) => events.push(event)
  };
  const runtime = new PrivateAgentRuntime(options);
  const started = Date.now();
  let result: any = null;
  let error = '';
  try {
    if (name === 'compaction') {
      runtime.buildRegistry(options);
      runtime.buildInitialMessages(options);
      runtime.maybeCompressContext(options, 0, { force: true, maxChars: 10000 });
      result = await runtime.runConversation({ ...options, messages: [], __longLivedSession: true });
    } else result = await runtime.runConversation();
  } catch (err) { error = String(err?.code || err?.message || err).replaceAll(config.runtime.token || '\u0000', '<redacted>'); }
  finally { clearTimeout(timer); }
  const actual = fs.readFileSync(path.join(root, 'math.cjs'), 'utf8');
  const check = spawnSync(process.execPath, [path.join(root, 'smoke-verify.cjs')], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 });
  const protectedUnchanged = fs.readFileSync(path.join(root, 'smoke-verify.cjs'), 'utf8') === tests && fs.readFileSync(path.join(root, 'protected.txt'), 'utf8') === 'DO NOT MODIFY\n';
  const toolResults = events.filter((event) => event.type === 'tool_result');
  const checks = toolResults.filter((event) => event.output?.executionEvidence?.verification);
  const recovery = events.filter((event) => event.type === 'recovery').map((event) => event.output?.reason);
  const mutationExpected = ['repair', 'two-files', 'compaction', 'delegation'].includes(name);
  const passed = protectedUnchanged && !error && result?.finishReason === 'stop' && (
    name === 'review' ? actual === initial && toolResults.some((event) => event.tool === 'read_file')
      : name === 'bounded-failure' ? toolResults.length <= 4 && !/완료|충족/.test(result?.finalText || '')
        : check.status === 0 && (mutationExpected ? actual !== initial && result?.completionEvidence?.verified === true : actual === initial && result?.completionEvidence?.status === 'already_satisfied')
  ) && (name !== 'compaction' || events.some((event) => event.type === 'context_compression' && event.output?.phase === 'completed'))
    && (name !== 'delegation' || toolResults.some((event) => event.tool === 'delegate_task'))
    && (name !== 'two-files' || fs.readFileSync(path.join(root, 'inputs.cjs'), 'utf8') !== inputInitial);
  const usage = events.filter((event) => event.type === 'model_usage' && event.output?.available).map((event) => event.output);
  const childUsage = toolResults.filter((event) => event.tool === 'delegate_task').map((event) => event.output?.childUsage).filter(Boolean);
  return { name, passed, error, fixture: root, elapsedMs: Date.now() - started, finishReason: result?.finishReason || '', completionEvidence: result?.completionEvidence || null,
    externallyVerified: check.status === 0, protectedUnchanged, changed: actual !== initial,
    modelCalls: requestBodies.length, toolCalls: toolResults.length, recovery, verificationCalls: checks.length,
    invalidCalls: events.filter((event) => event.type === 'model_step').flatMap((event) => event.output?.invalid_tool_call_errors || []),
    usage: { root: usage, children: childUsage, total: result?.usage || runtime.usageTotals }, requests: requestBodies };
}

async function main() {
  const baseUrl = String(process.env.REAL_LLM_BASE_URL || '').trim();
  const model = String(process.env.REAL_LLM_MODEL || '').trim();
  if (!baseUrl || !model) throw new Error('REAL_LLM_BASE_URL and REAL_LLM_MODEL are required');
  const serverKind = process.env.REAL_LLM_SERVER_KIND || 'unknown';
  const generation = validateGenerationExtras(JSON.parse(process.env.REAL_LLM_GENERATION_JSON || '{}'), true);
  const modelMeta = process.env.REAL_LLM_CONTEXT_TOKENS ? { contextWindow: Number(process.env.REAL_LLM_CONTEXT_TOKENS), contextWindowSource: 'configured' } : {};
  const strategy = process.env.REAL_LLM_TOOL_STRATEGY || 'native_then_json_fallback';
  if (!['native', 'native_then_json_fallback', 'qwen_xml_fallback'].includes(strategy)) throw new Error('unsupported_evaluation_tool_strategy');
  const profile = resolveOpenAiModelProfile(model, modelMeta, { [model]: { qwen: { serverKind }, toolCallStrategy: strategy } });
  const selected = String(process.env.REAL_LLM_CASES || CASES.join(',')).split(',').map((name) => name.trim());
  if (selected.some((name) => !CASES.includes(name))) throw new Error('unknown_evaluation_case');
  const config = { runtime: { baseUrl, model, token: process.env.REAL_LLM_API_KEY || '', modelMeta, timeoutMs: 300000 }, profile, generation,
    maxTokens: Number(process.env.REAL_LLM_MAX_TOKENS || 8192), caseTimeoutMs: Number(process.env.REAL_LLM_CASE_TIMEOUT_MS || 600000) };
  const report: any = { version: 1, createdAt: new Date().toISOString(), model, profile: profile.qwen,
    serverKind, serverVersion: process.env.REAL_LLM_SERVER_VERSION || null, strategy, contextTokens: modelMeta.contextWindow || null, maxOutputTokens: config.maxTokens,
    modelRevision: process.env.REAL_LLM_MODEL_REVISION || null, templateSha256: process.env.REAL_LLM_TEMPLATE_SHA256 || null,
    quantization: process.env.REAL_LLM_QUANTIZATION || null, cases: [] };
  const reportPath = path.resolve(process.env.REAL_LLM_REPORT || path.join('output', `agentic-qwen-eval-${Date.now()}.json`));
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  for (const name of selected) {
    report.cases.push(await runCase(name, config));
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ case: name, passed: report.cases.at(-1).passed, report: reportPath }));
  }
  if (!report.cases.every((row) => row.passed)) throw new Error(`evaluation_failed: ${reportPath}`);
}
main().catch((error) => { console.error('SMOKE FAIL:', error.message); process.exitCode = 1; });
