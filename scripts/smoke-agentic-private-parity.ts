/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { runLongFormPlanner } = require('../src/agentic/longFormPlanner');
const { createAgenticToolRegistry, createToolRegistry } = require('../src/agentic/toolRegistry');
const { buildAgenticSystemPrompt, buildCoreAgenticInstructions } = require('../src/agentic/promptBuilder');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
const { resolveToolsetNames, resolveAllowedToolNames } = require('../src/agentic/toolsets');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { listSkills } = require('../src/agentic/skillStore');
const { skillPackDir } = require('../src/agentic/skillPackStore');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

async function testRuntimeOwnsKernel() {
  assert(typeof PrivateAgentRuntime === 'function', 'PrivateAgentRuntime export missing');
  assert(PrivateAgentRuntime.runtimeName === 'AIAgent', 'PrivateAgentRuntime should expose AIAgent runtimeName');
  assert(typeof PrivateAgentRuntime.prototype.buildInitialMessages === 'function', 'AIAgent prompt/session initializer missing');
  assert(typeof PrivateAgentRuntime.prototype.executeToolCalls === 'function', 'AIAgent tool executor entry missing');
}

function testCanonicalToolsetsAndRegistry() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-private-parity-registry-'));
  initWiki(dataRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    toolsets: ['private-cli']
  });
  const names = registry.names();
  assert(names.includes('patch'), 'private file tool should be named patch');
  assert(names.includes('todo'), 'todo agent-local tool should be registered');
  assert(names.includes('memory'), 'memory tool should use private-agent canonical name');
  assert(names.includes('delegate_task'), 'delegation tool should use delegate_task');
  assert(names.includes('skills_list') && names.includes('skill_view'), 'skills tools should be registered');
  assert(
    listSkills({ dataRoot, includeExternal: false }).some((skill) => skill.name === 'systematic-debugging' && skill.origin === 'builtin'),
    'resources builtin skills should be visible to skill tools'
  );
  assert(names.includes('execute_code'), 'code_execution tool should be registered');
  assert(names.includes('cronjob'), 'cronjob tool should be registered');
  assert(names.includes('kanban_show'), 'kanban tools should be registered');
  assert(resolveToolsetNames(['private-cli']).includes('file'), 'private-cli should include file toolset');
  const allowed = resolveAllowedToolNames(['private_agent'], names);
  assert(allowed.includes('terminal') && allowed.includes('process'), 'private_agent alias should include terminal tools');
  const mcpRegistry = createAgenticToolRegistry({
    dataRoot,
    agenticConfig: {
      mcp: {
        enabled: true,
        servers: [{
          id: 'mock_docs',
          enabled: true,
          type: 'stdio',
          command: process.execPath,
          autoApproveReadOnly: true
        }]
      }
    },
    toolsets: ['private_agent'],
    mcpManager: {},
    mcpDiscoveries: [{
      available: true,
      server: { id: 'mock_docs', title: 'Mock Docs', enabled: true, autoApproveReadOnly: true },
      tools: [{
        name: 'search',
        description: 'Search mock MCP docs',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        annotations: { readOnlyHint: true }
      }],
      resources: [],
      resourceTemplates: [],
      prompts: []
    }]
  });
  const mcpSpecs = mcpRegistry.toolSpecs({ toolsets: ['private_agent'] });
  assert(mcpSpecs.some((row) => row.function?.name === 'mcp_list_resources'), 'private_agent should include MCP bridge tools when configured');
  assert(mcpSpecs.some((row) => row.function?.name === 'tool_search'), 'private_agent should include MCP tool_search when configured');
  assert(!mcpSpecs.some((row) => String(row.function?.name || '').startsWith('mcp__mock_docs__search')), 'private_agent should defer discovered MCP tools until searched');
  const specs = registry.toolSpecs({ toolsets: ['private_agent'] });
  const readFile = specs.find((row) => row.function?.name === 'read_file')?.function;
  assert(readFile?.parameters?.properties?.offset, 'read_file should support offset pagination');
  assert(readFile?.parameters?.properties?.limit, 'read_file should support limit pagination');
  assert(readFile?.parameters?.properties?.limit?.maximum === 2000, 'read_file should cap a single read at 2000 lines');
  const readToolResult = specs.find((row) => row.function?.name === 'read_tool_result')?.function;
  assert(readToolResult?.parameters?.properties?.resultId, 'read_tool_result should expose persisted-result pagination');
  const todo = specs.find((row) => row.function?.name === 'todo')?.function;
  assert(todo?.parameters?.properties?.status?.enum?.includes('cancelled'), 'todo should support cancelled status');
  const memory = specs.find((row) => row.function?.name === 'memory')?.function;
  assert(memory?.parameters?.properties?.action?.enum?.includes('add'), 'memory should support add action');
  assert(memory?.parameters?.properties?.action?.enum?.includes('replace'), 'memory should support replace action');
  assert(memory?.parameters?.properties?.action?.enum?.includes('remove'), 'memory should support remove action');
  const delegate = specs.find((row) => row.function?.name === 'delegate_task')?.function;
  assert(delegate?.parameters?.properties?.goal, 'delegate_task should support goal input');
  assert(delegate?.parameters?.properties?.tasks, 'delegate_task should support batch tasks');
  assert(delegate?.parameters?.properties?.role, 'delegate_task should support role input');

  const custom = createToolRegistry();
  let checks = 0;
  custom.register({
    name: 'dynamic_tool',
    toolset: 'dynamic',
    schema: {
      name: 'dynamic_tool',
      description: 'base',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    },
    handler: async () => ({ ok: true }),
    checkFn: () => {
      checks += 1;
      return true;
    },
    dynamicSchemaOverrides: () => ({ description: 'dynamic description' })
  });
  const first = custom.getDefinitions(new Set(['dynamic_tool']));
  const second = custom.getDefinitions(new Set(['dynamic_tool']));
  assert(first[0]?.function?.description === 'dynamic description', 'dynamic schema override should apply');
  assert(second.length === 1 && checks === 1, 'checkFn should be cached across definition reads');
}

function testPromptBuilderPrivateContext() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-private-parity-prompt-'));
  const superpowersDir = skillPackDir(dataRoot, 'superpowers');
  fs.mkdirSync(path.join(superpowersDir, '.codex-plugin'), { recursive: true });
  fs.writeFileSync(path.join(superpowersDir, '.codex-plugin', 'plugin.json'), JSON.stringify({
    name: 'superpowers',
    version: '6.0.3',
    skills: './skills/'
  }, null, 2), 'utf8');
  fs.mkdirSync(path.join(superpowersDir, 'skills', 'using-superpowers'), { recursive: true });
  fs.writeFileSync(path.join(superpowersDir, 'skills', 'using-superpowers', 'SKILL.md'), '# Using Superpowers\n\nUse the Superpowers bootstrap workflow.\n', 'utf8');
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, '.cursor', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Use repo agents instructions.\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'PRIVATE.md'), 'Private root instruction.\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'CLAUDE.md'), 'Claude instruction.\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, '.cursorrules'), 'Cursor root rules.\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, '.cursor', 'rules', 'local.mdc'), 'Cursor local rule.\n', 'utf8');
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const built = buildAgenticSystemPrompt({
    dataRoot,
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolNames: ['memory', 'session_search', 'skills_list', 'kanban_show', 'terminal'],
    sessionId: 'prompt-parity',
    model: 'smoke-model'
  });
  assert(built.systemPrompt.includes('Private root instruction.'), 'PRIVATE.md should be loaded');
  assert(built.systemPrompt.includes('Use repo agents instructions.'), 'AGENTS.md should be loaded');
  assert(built.systemPrompt.includes('Claude instruction.'), 'CLAUDE.md should be loaded');
  assert(built.systemPrompt.includes('Cursor root rules.'), '.cursorrules should be loaded');
  assert(built.systemPrompt.includes('Cursor local rule.'), '.cursor/rules/*.mdc should be loaded');
  assert(built.systemPrompt.includes('persistent memory'), 'memory guidance should be injected');
  assert(built.systemPrompt.includes('session_search'), 'session search guidance should be injected');
  assert(built.systemPrompt.includes('skill_view'), 'skills guidance should be injected');
  assert(built.systemPrompt.includes('## Available Skills'), 'bounded skills index should be injected into system prompt');
  assert(!built.systemPrompt.includes('부분적으로라도 맞으면'), 'partial skill-name matches must not override direct execution');
  assert(built.systemPrompt.includes('## Bootstrap Skills'), 'bootstrap skill block should be injected into system prompt');
  assert(built.systemPrompt.includes('Superpowers bootstrap workflow'), 'using-superpowers should be injected as bootstrap guidance');
  assert(
    built.systemPrompt.includes('systematic-debugging') || built.systemPrompt.includes('additional skill(s) omitted from the initial prompt'),
    'available skills should be listed or explicitly capped with skills_list fallback'
  );
  assert(built.systemPrompt.includes('## Agentic Execution Workflow'), 'shared Qwen-inspired execution workflow should be injected');
  assert(built.systemPrompt.includes('최신 실제 사용자 요청'), 'latest user request should remain the primary task');
  assert(built.systemPrompt.includes('실제 native tool call'), 'tool-use guidance should require real native calls');
  assert(built.systemPrompt.includes('실행 의도가 포함된 요청을 읽기 전용 보고서 작업으로 바꾸지 마세요'), 'execution requests must not be downgraded to reports');
  assert(built.systemPrompt.includes('실행하지 않은 작업이나 통과하지 않은 검증을 완료했다고 주장하지 마세요'), 'completion claims should require evidence');
  assert(built.systemPrompt.includes('todo, skill, memory와 진행 메시지는 실행을 보조하는 수단'), 'meta tools should remain subordinate to user work');
  assert(built.systemPrompt.includes('Kanban'), 'kanban guidance should be injected');
  assert(built.projectContext.files.filter((file) => String(file.relativePath || '').toLowerCase() === 'agents.md').length <= 1, 'project context should not duplicate AGENTS.md through case aliases');
  assert(!built.systemPrompt.includes('## Qwen Agentic Runtime'), 'non-Qwen prompt should not receive Qwen-only instructions');
  const qwenBuilt = buildAgenticSystemPrompt({
    dataRoot,
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolNames: ['read_file', 'write_file', 'terminal'],
    sessionId: 'prompt-parity-qwen',
    model: 'qwen3-coder'
  });
  assert(qwenBuilt.systemPrompt.includes('## Qwen Agentic Runtime'), 'Qwen prompt should receive Qwen-only Agentic instructions');
  assert(qwenBuilt.systemPrompt.includes('Qwen session에서 사용 가능한 도구 이름'), 'Qwen prompt should list its active tool names');
  const qwenCore = buildCoreAgenticInstructions(['read_file'], 'qwen3-vl');
  assert(qwenCore.includes('## Qwen Agentic Runtime'), 'workspace-free Qwen runs should receive Qwen-only Agentic instructions');
  assert(!buildCoreAgenticInstructions(['read_file'], 'gpt-4o').includes('## Qwen Agentic Runtime'), 'workspace-free non-Qwen runs must not receive Qwen-only instructions');
  const toolSearchCore = buildCoreAgenticInstructions(['tool_search'], 'gpt-4o');
  assert(toolSearchCore.includes('Search before claiming an external capability is unavailable.'), 'core prompt should explain deferred MCP tool search');
}

async function testToolExecutorParallelPolicy() {
  const calls = [];
  const registry = {
    getEntry(name) {
      return {
        name,
        readOnly: name === 'read_file',
        interactive: false,
        async execute(input) {
          calls.push(`${name}:${input.path}`);
          await new Promise((resolve) => setTimeout(resolve, input.delayMs || 0));
          return { ok: true, name, path: input.path };
        }
      };
    },
    async execute(name, input) {
      return await this.getEntry(name).execute(input);
    }
  };
  const parallel = await executeToolCalls(registry, [
    { id: 'a', name: 'read_file', arguments: { path: 'a.txt', delayMs: 30 } },
    { id: 'b', name: 'read_file', arguments: { path: 'b.txt', delayMs: 1 } }
  ], { timeoutMs: 5000 });
  assert(parallel.results.map((row) => row.callId).join(',') === 'a,b', 'parallel results should preserve original order');
  assert(parallel.parallel === true, 'independent read_file calls should run concurrently');

  const sequential = await executeToolCalls(registry, [
    { id: 'c', name: 'write_file', arguments: { path: 'same.txt' } },
    { id: 'd', name: 'patch', arguments: { path: 'same.txt' } }
  ], { timeoutMs: 5000 });
  assert(sequential.parallel === false, 'conflicting file writes should not run concurrently');

  const mixed = await executeToolCalls(registry, [
    { id: 'e', name: 'read_file', arguments: { path: 'same.txt' } },
    { id: 'f', name: 'write_file', arguments: { path: 'same.txt' } }
  ], { timeoutMs: 5000 });
  assert(mixed.parallel === false, 'same-target read/write calls must not race');

  let active = 0;
  let maxActive = 0;
  const boundedRegistry = {
    getEntry(name) {
      return { name, readOnly: true, interactive: false };
    },
    async execute() {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return { ok: true };
    }
  };
  const bounded = await executeToolCalls(
    boundedRegistry,
    Array.from({ length: 10 }, (_value, index) => ({
      id: `bounded-${index}`,
      name: 'read_file',
      arguments: { path: `${index}.txt` }
    })),
    { timeoutMs: 5000, maxConcurrency: 3 }
  );
  assert(bounded.parallel === true && bounded.results.length === 10, 'bounded read batch should still preserve all results');
  assert(maxActive <= 3, `parallel tool fanout should respect maxConcurrency=3, got ${maxActive}`);
}

async function testTodoUpdateMissingIsRecoverable() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-private-parity-todo-'));
  initWiki(dataRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    toolsets: ['todo']
  });
  const missing = await registry.execute('todo', { action: 'update', id: 'missing-id', status: 'completed' });
  assert(missing.ok === false && missing.error === 'todo_not_found', 'missing todo update without content should soft-fail instead of throwing');
  const upserted = await registry.execute('todo', {
    action: 'update',
    id: 'missing-id',
    content: '새로 발견된 작업을 추적한다',
    status: 'in_progress'
  });
  assert(upserted.ok === true && upserted.todo?.id === 'missing-id', 'missing todo update with content should upsert');
  const listed = await registry.execute('todo', { action: 'list' });
  assert(listed.todos.some((item) => item.id === 'missing-id' && item.status === 'in_progress'), 'upserted todo should be listed');
}

async function testLongFormPlannerToolBoundary() {
  let ragCalls = 0;
  let rejected = null;
  try {
    await runLongFormPlanner({
      runtime: { baseUrl: 'http://planner-must-not-run.invalid', model: 'smoke-model' },
      messages: [{ role: 'user', content: '파일만 사용해서 상세 분석 보고서를 작성해줘.' }],
      registry: {
        async execute() {
          ragCalls += 1;
          return { results: [] };
        }
      },
      allowedToolNames: ['read_file', 'search_files'],
      emit: () => {}
    });
  } catch (err) {
    rejected = err;
  }
  assert(rejected?.code === 'long_form_planner_tool_not_allowed', 'long-form planner should reject a runtime allowlist without rag_retrieve');
  assert(ragCalls === 0, 'long-form planner must reject before invoking a disallowed rag_retrieve');
}

async function main() {
  await testRuntimeOwnsKernel();
  testCanonicalToolsetsAndRegistry();
  testPromptBuilderPrivateContext();
  await testToolExecutorParallelPolicy();
  await testTodoUpdateMissingIsRecoverable();
  await testLongFormPlannerToolBoundary();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
