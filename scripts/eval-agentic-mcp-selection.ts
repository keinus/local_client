/* Opt-in real model evaluation against read-only, synthetic MCP services. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { loadPrompt } = require('../src/promptResources');

function fixtureServices(marker) {
  const services = [
    { id: 'code_index', title: 'Code Index: 코드 심볼과 참조 탐색', tool: 'find_references',
      description: 'Find project symbol references with exact caller paths and line numbers. 프로젝트 함수와 심볼의 참조 및 호출 위치를 조회합니다.',
      parameter: 'symbol', expected: 'calculateTotal', result: { references: [{ path: 'checkout.ts', line: 2, symbol: 'calculateTotal' }] } },
    { id: 'atlas_docs', title: 'Atlas: 릴리스 문서', tool: 'get_release_info',
      description: 'Read current release identifiers and change summaries from connected Atlas documentation. 배포 채널의 릴리스 식별자와 변경 요약을 조회합니다.',
      parameter: 'channel', expected: 'stable', result: { releaseId: marker, summary: '캐시 갱신 오류를 수정했습니다.' } },
    { id: 'weather', title: 'Weather', tool: 'get_forecast', description: 'Read a weather forecast for a city.',
      parameter: 'city', expected: 'Seoul', result: { forecast: 'clear' } }
  ];
  const discoveries = services.map(service => ({ available: true,
    server: { id: service.id, title: service.title, enabled: true, autoApproveReadOnly: true },
    tools: [{ name: service.tool, description: service.description,
      inputSchema: { type: 'object', properties: { [service.parameter]: { type: 'string' } }, required: [service.parameter], additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false } }], resources: [], resourceTemplates: [], prompts: [] }));
  return {
    discoveries,
    client: {
      discoverAll: async () => discoveries,
      callTool: async (serverId, name, input) => {
        const service = services.find(row => row.id === serverId && row.tool === name);
        if (!service || String(input[service.parameter]).toLowerCase() !== service.expected.toLowerCase()) throw new Error('fixture_tool_arguments_invalid');
        return { ok: true, content: [{ type: 'text', text: JSON.stringify(service.result) }], structuredContent: service.result };
      },
      close: async () => {}
    }
  };
}

async function main() {
  let connection;
  if (process.env.AGENTIC_EVAL_CONFIG_ROOT) {
    const { loadRuntimeConfig } = require('../src/config');
    const { createRuntimeState } = require('../src/runtimeState');
    const root = path.resolve(process.env.AGENTIC_EVAL_CONFIG_ROOT);
    const config = loadRuntimeConfig(root);
    connection = { ...config.upstream, token: createRuntimeState(root, config).upstreamToken, apiPaths: config.apiPaths, timeoutMs: 180000 };
  } else connection = { baseUrl: process.env.REAL_LLM_BASE_URL, model: process.env.REAL_LLM_MODEL,
    token: process.env.REAL_LLM_API_KEY || '', timeoutMs: 180000 };
  if (!connection.baseUrl || !connection.model) throw new Error('configure REAL_LLM_BASE_URL and REAL_LLM_MODEL or AGENTIC_EVAL_CONFIG_ROOT');
  const promptHashes = {};
  for (const id of ['agentic/loop.system.md', 'agentic/qwen-agentic.system.md']) {
    const loaded = loadPrompt(id);
    if (loaded !== fs.readFileSync(path.resolve('resources/prompts', id), 'utf8').replace(/\r\n?/g, '\n').trimEnd()) {
      throw new Error(`evaluation_stale_prompt:${id}:run npm run build first`);
    }
    promptHashes[id] = crypto.createHash('sha256').update(loaded).digest('hex');
  }
  const marker = `ATLAS_${crypto.randomBytes(8).toString('hex')}`;
  const services = fixtureServices(marker);
  const cases = [
    { id: 'code-references', task: '현재 프로젝트에서 calculateTotal 함수가 어디서 호출되는지 조사하고 파일 경로와 줄 번호를 알려줘.',
      tool: 'mcp__code_index__find_references', answer: text => /checkout\.ts/.test(text) && /2/.test(text) },
    { id: 'connected-docs', task: '연결된 Atlas 문서에서 stable 배포 채널의 릴리스 식별자와 변경 요약을 확인해 줘.',
      tool: 'mcp__atlas_docs__get_release_info', answer: text => text.includes(marker) },
    { id: 'simple-answer', task: '7 곱하기 8의 답만 숫자로 알려줘.', tool: '', answer: text => text.trim() === '56' }
  ];
  const selected = process.env.REAL_LLM_CASES ? process.env.REAL_LLM_CASES.split(',').map(value => value.trim()) : cases.map(item => item.id);
  if (selected.some(id => !cases.some(item => item.id === id))) throw new Error('unknown_mcp_selection_case');
  const destination = path.resolve(process.env.AGENTIC_EVAL_OUTPUT || path.join('output', `agentic-mcp-selection-${Date.now()}`));
  fs.mkdirSync(destination, { recursive: true });
  const profile = resolveOpenAiModelProfile(connection.model, connection.modelMeta, connection.modelOverrides);
  const report = { model: connection.model, createdAt: new Date().toISOString(), promptHashes, cases: [] };
  for (const item of cases.filter(row => selected.includes(row.id))) {
    const startedAt = Date.now();
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-mcp-selection-'));
    const workspaceRoot = path.join(dataRoot, 'workspace');
    fs.mkdirSync(workspaceRoot);
    fs.writeFileSync(path.join(workspaceRoot, 'invoice.ts'), 'export function calculateTotal(amount: number) { return amount; }\n');
    fs.writeFileSync(path.join(workspaceRoot, 'checkout.ts'), "import { calculateTotal } from './invoice';\nexport const total = calculateTotal(10);\n");
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    const events = [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('evaluation_deadline'), Number(process.env.REAL_LLM_CASE_TIMEOUT_MS || 240000));
    const runtime = new PrivateAgentRuntime({
      dataRoot, sessionId: item.id, threadId: item.id, runtime: connection, modelProfile: profile,
      workspaceContext: { workspaceId: workspace.id, workspaceRoot, policy: { ...workspace.policy, writeMode: 'deny', executeMode: 'allow' } },
      agenticConfig: { rag: { enabled: false }, approvals: { mode: 'manual' },
        mcp: { enabled: true, servers: services.discoveries.map(row => row.server) } },
      createMcpClient: () => services.client, toolsets: ['file', 'terminal', 'mcp'],
      messages: [{ role: 'user', content: item.task }], temperature: 0, maxTokens: 4096, maxSteps: 10, maxToolCalls: 16,
      signal: controller.signal,
      onEvent: event => {
        if (event.type === 'tool_start' || event.type === 'tool_result') events.push(event);
        if (event.type === 'tool_start') console.log(JSON.stringify({ id: item.id, tool: event.tool, elapsedMs: Date.now() - startedAt }));
      }
    });
    let result;
    let error = '';
    try { result = await runtime.runConversation(); }
    catch (err) { error = String(err.message || err); }
    finally { clearTimeout(timer); await runtime.closeMcpManager(); }
    const calls = events.filter(row => row.type === 'tool_start').map(row => row.tool);
    const toolSucceeded = events.some(row => row.type === 'tool_result' && row.tool === item.tool && row.output?.ok === true && !row.output?.isError && !row.output?.approval_required);
    const selectionPassed = item.tool ? calls.includes('tool_search') && toolSucceeded
      : !calls.some(name => name === 'tool_search' || name.startsWith('mcp_'));
    const record = { id: item.id, task: item.task, passed: !error && selectionPassed && result?.finishReason === 'stop' && item.answer(result?.finalText || ''),
      error, calls, selectionPassed, elapsedMs: Date.now() - startedAt, finalText: result?.finalText || '', finishReason: result?.finishReason, fixture: workspaceRoot };
    report.cases.push(record);
    fs.writeFileSync(path.join(destination, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ id: item.id, passed: record.passed, calls, error }));
  }
  if (report.cases.some(row => !row.passed)) throw new Error(`mcp_selection_evaluation_failed:${destination}`);
}

if (require.main === module) main().catch(error => { console.error(`SMOKE FAIL: ${error.message}`); process.exitCode = 1; });
