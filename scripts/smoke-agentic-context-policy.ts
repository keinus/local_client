/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { listSkills, saveUserSkill, readSkillContent } = require('../src/agentic/skillStore');
const { skillPackDir } = require('../src/agentic/skillPackStore');
const { createSkillsTools } = require('../src/agentic/tools/skillsTool');
const { buildAgenticSystemPrompt, replaceSkillGuidance } = require('../src/agentic/promptBuilder');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { createMcpToolSearchController } = require('../src/agentic/mcpToolSearch');
const { boundHistoricalToolResults, requestContextUsage } = require('../src/agentic/runtime/contextUsage');
const { readPersistedToolResult } = require('../src/agentic/toolOutput');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { normalizeUsage } = require('../src/agentic/runtime/transport');
const { summarizeAgenticEvents } = require('../src/agentic/agenticLoop');
const { createAgenticSession, completeAgenticSession, openAgenticSessionDb } = require('../src/agentic/sessionDb');
const { normalizeAgenticSettings } = require('../src/agentic/agenticConfig');
const { agenticUserMemoryPath } = require('../src/agentic/privateHome');

function writeSkill(dir, content) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), content);
}

async function testSkills(root) {
  const dataRoot = path.join(root, 'data');
  const workspaceRoot = path.join(root, 'workspace');
  const externalHome = path.join(root, 'external-home');
  const originalHomedir = os.homedir;
  writeSkill(path.join(externalHome, '.codex', 'skills', 'external-sentinel'), '# External sentinel');
  writeSkill(path.join(externalHome, '.agents', 'skills', 'external-agent-sentinel'), '# External agent sentinel');
  writeSkill(path.join(externalHome, '.codex', 'plugins', 'cache', 'pack', 'external-cache-sentinel'), '# External cache sentinel');
  os.homedir = () => externalHome;
  try {
    saveUserSkill(dataRoot, { name: 'installed-local', content: '# Installed locally' });
    writeSkill(path.join(workspaceRoot, '.agentic', 'skills', 'installed-local'), '# Workspace override');
    writeSkill(path.join(skillPackDir(dataRoot, 'superpowers'), 'skills', 'using-superpowers'), '# Superpowers\nIf 1% chance MUST invoke every skill.');
    const records = listSkills({ dataRoot, workspaceRoot, includeExternal: true });
    assert(!records.some((row) => row.name.startsWith('external-')), 'legacy includeExternal must never expose host skills');
    assert(records.every((row) => ['builtin', 'pack', 'user', 'workspace'].includes(row.origin)));
    assert(records.every((row) => !row.path.replaceAll('\\', '/').includes('/skills/optional/')));
    assert.equal(records.find((row) => row.name === 'installed-local').origin, 'workspace');
    assert.throws(() => readSkillContent({ dataRoot, name: 'external-sentinel', includeExternal: true }), /skill_not_found/);
    const skillTools = createSkillsTools({ dataRoot, workspaceRoot });
    for (const query of ['디버깅 오류 원인', 'debugging root cause']) {
      const found = await skillTools.skills_list.execute({ query });
      assert.equal(found.skills[0].name, 'systematic-debugging', query);
      assert(found.skills.length <= 8);
    }
    const body = '# Long local skill\n' + 'test evidence\n'.repeat(3000);
    saveUserSkill(dataRoot, { name: 'long-local', content: body });
    const first = await skillTools.skill_view.execute({ name: 'long-local', maxChars: 1000 });
    const second = await skillTools.skill_view.execute({ name: 'long-local', skillId: first.id, offset: first.nextOffset, maxChars: 60000 });
    assert.equal(first.content + second.content, body, 'pagination must preserve the complete source');
    assert.equal(first.contentHash, second.contentHash);
    assert(first.truncated && second.nextOffset === null);
    assert.throws(() => readSkillContent({ dataRoot, name: 'long-local', skillId: 'external:long-local' }), /skill_not_found/);

    // A parent junction must not turn project-local discovery into host discovery.
    const linkedWorkspace = path.join(root, 'linked-workspace');
    fs.mkdirSync(linkedWorkspace);
    fs.symlinkSync(path.join(externalHome, '.codex'), path.join(linkedWorkspace, '.agentic'), process.platform === 'win32' ? 'junction' : 'dir');
    assert(!listSkills({ dataRoot, workspaceRoot: linkedWorkspace }).some((row) => row.name === 'external-sentinel'));
    fs.symlinkSync(externalHome, path.join(path.dirname(first.path), 'references'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => readSkillContent({ dataRoot, name: 'long-local', relativePath: 'references/.codex/skills/external-sentinel/SKILL.md' }), /skill_path_escape/);

    fs.mkdirSync(path.dirname(agenticUserMemoryPath(dataRoot)), { recursive: true });
    fs.writeFileSync(agenticUserMemoryPath(dataRoot), 'memory fact '.repeat(2000));
    const input = { dataRoot, workspaceContext: { workspaceRoot, workspaceId: 'context-test',
      projectContext: { files: [{ relativePath: 'AGENTS.md', content: 'project rule '.repeat(5000) }, { relativePath: 'PRIVATE.md', content: 'extra' }] } },
      toolNames: ['skills_list', 'skill_view', 'toolset_select'], query: '디버깅 오류 원인',
      agenticConfig: { context: { memoryMaxChars: 3000, projectMaxChars: 5000 }, skills: { bootstrapSkillNames: ['using-superpowers'] } } };
    const prompt = buildAgenticSystemPrompt(input);
    assert(prompt.systemPrompt.includes('- systematic-debugging:'));
    assert(!prompt.systemPrompt.includes('1% chance MUST'));
    assert(prompt.systemPrompt.includes('본문은 자동 주입하지 않습니다'));
    assert(prompt.projectContext.totalChars <= 5000 && prompt.projectContext.omittedFiles === 1);
    assert(prompt.memory.user.length <= 1000 && prompt.memory.user.includes('truncated'));
    const old = prompt.systemPrompt.replace('## Available Skills\n', '## Available Skills\nEXTERNAL_OLD_SKILL\n');
    const refreshed = replaceSkillGuidance(old, { ...input, query: '오늘 날짜' });
    assert(!refreshed.includes('EXTERNAL_OLD_SKILL') && !refreshed.includes('- systematic-debugging:'));
    assert(refreshed.includes('project rule'));
    return { dataRoot, workspaceRoot, skillCount: records.length };
  } finally { os.homedir = originalHomedir; }
}

function mcpTool(serverId, toolName, description, size = 0) {
  const name = `mcp__${serverId}__${toolName}`;
  return [name, { mcp: { serverId, toolName, readOnly: true }, spec: { type: 'function', function: {
    name, description: description + 'x'.repeat(size), parameters: { type: 'object', properties: {} }
  } } }];
}

async function testTools(dataRoot, workspaceRoot) {
  const options = { dataRoot, workspaceContext: { workspaceRoot, workspaceId: 'context-test', policy: { readRoots: ['.'] } }, toolsets: 'private_agent' };
  const full = createAgenticToolRegistry(options);
  const adaptive = createAgenticToolRegistry({ ...options, adaptiveTools: true, query: '오류 수정' });
  const names = () => adaptive.toolSpecs().map((row) => row.function.name);
  assert(names().includes('read_file') && names().includes('toolset_select'));
  assert(!names().includes('git_status') && !names().includes('rag_retrieve'));
  const initialCount = names().length;
  await adaptive.execute('toolset_select', { toolsets: ['git'] });
  assert(names().includes('git_status'), 'hidden capabilities must remain discoverable');
  await adaptive.execute('toolset_select', { toolsets: ['memory'] });
  assert(names().includes('memory') && !names().includes('git_status'));
  await assert.rejects(adaptive.execute('toolset_select', { toolsets: ['cronjob'] }), /toolset_not_allowed/);
  assert(initialCount < full.toolSpecs().length);

  const map = Object.fromEntries([
    mcpTool('browser', 'inspect_ui', 'Review frontend UI screenshots and layout'),
    mcpTool('browser', 'navigate', 'Navigate browser to URL'),
    mcpTool('browser', 'screenshot', 'Capture browser screenshot'),
    mcpTool('security', 'review_code', 'Review code for security vulnerabilities'),
    mcpTool('large', 'oversize', 'Large schema', 20000)
  ]);
  const search = createMcpToolSearchController({ maxRevealedTools: 2, maxSchemaTokens: 1000 });
  search.replaceCatalog(map);
  assert.equal(typeof search.getCapabilitySummary, 'function', 'MCP capabilities must be discoverable before a search call');
  const summary = search.getCapabilitySummary('화면 UI 리뷰', Object.keys(map));
  assert.equal(summary.servers[0].serverId, 'browser');
  assert(summary.servers[0].examples.some(row => row.name === 'mcp__browser__inspect_ui'));
  assert(!JSON.stringify(summary).includes('parameters'), 'capability hints must not include schemas');
  assert.deepEqual(search.getRevealedNames(), [], 'summarizing capabilities must not load tools');
  assert.deepEqual(search.getCapabilitySummary('review', ['mcp__security__review_code']).servers.map(row => row.serverId), ['security']);
  const many = createMcpToolSearchController();
  const manyTools = Object.fromEntries(Array.from({ length: 30 }, (_, i) => mcpTool(`server_${i}`, 'inspect', 'Inspect code '.repeat(100))));
  many.replaceCatalog(manyTools);
  const bounded = many.getCapabilitySummary('inspect code', Object.keys(manyTools));
  assert(bounded.servers.length > 0 && bounded.servers.length <= 6);
  assert.equal(bounded.servers.length + bounded.omittedServers, 30);
  assert(JSON.stringify(bounded).length <= 3000, 'MCP summary must fit its character budget');
  const mcpOptions = { ...options, messages: [{ role: 'user', content: '화면 UI 리뷰' }],
    agenticConfig: { mcp: { enabled: true, servers: [{ id: 'browser', enabled: true }] } },
    mcpDiscoveries: [{ available: true, server: { id: 'browser', title: 'Browser', enabled: true },
      tools: [{ name: 'inspect_ui', description: 'Review frontend UI screenshots and layout', inputSchema: { type: 'object' } }] }] };
  const mcpRuntime = new PrivateAgentRuntime(mcpOptions);
  mcpRuntime.buildRegistry(mcpOptions);
  const mcpPrompt = mcpRuntime.buildSystemMessage(mcpOptions).content;
  assert(mcpPrompt.includes('## Connected MCP Capabilities') && mcpPrompt.includes('mcp__browser__inspect_ui'));
  assert(!mcpRuntime.toolNames.includes('mcp__browser__inspect_ui'), 'prompt hints must preserve deferred schemas');
  const corePrompt = mcpRuntime.buildSystemMessage({ ...mcpOptions, workspaceContext: {} }).content;
  assert(corePrompt.includes('mcp__browser__inspect_ui'), 'non-workspace prompts must also expose capability hints');
  const fileOnly = { ...mcpOptions, toolsets: ['file'] };
  mcpRuntime.systemMessage = mcpRuntime.buildSystemMessage(mcpOptions);
  mcpRuntime.buildRegistry(fileOnly);
  assert(!mcpRuntime.systemMessage.content.includes('mcp__browser__inspect_ui'), 'continuations must remove obsolete capability hints');
  assert(!mcpRuntime.buildSystemMessage(fileOnly).content.includes('## Connected MCP Capabilities'));
  mcpRuntime.buildRegistry(mcpOptions);
  assert(mcpRuntime.systemMessage.content.includes('mcp__browser__inspect_ui'), 'continuations must discover newly available capabilities');
  mcpRuntime.buildRegistry({ ...mcpOptions, allowedToolNames: ['tool_search'] });
  assert(!mcpRuntime.buildSystemMessage(mcpOptions).content.includes('mcp__browser__inspect_ui'), 'child allowlists must restrict hints');
  mcpRuntime.buildRegistry({ ...mcpOptions, agenticConfig: { mcp: { enabled: false } } });
  assert(!mcpRuntime.buildSystemMessage(mcpOptions).content.includes('## Connected MCP Capabilities'), 'disabled MCP must not advertise tools');
  const ui = search.search({ query: '화면 UI 리뷰', limit: 10 });
  assert(ui.loaded.includes('mcp__browser__inspect_ui'));
  assert(!ui.matches.some((row) => row.serverId === 'security'), 'UI review must not load security review just for the word review');
  search.search({ select: ['browser:inspect_ui', 'browser:navigate'] });
  search.touch('mcp__browser__inspect_ui');
  const next = search.search({ select: ['browser:screenshot'] });
  assert(next.evicted.includes('mcp__browser__navigate'), 'least recently used schema should be evicted');
  assert(search.getRevealedNames().length <= 2 && next.schemaTokens <= 1000);
  const large = search.search({ select: ['large:oversize'] });
  assert(large.loaded.length === 0 && large.skipped.length === 1);
  const discoveries = [{ server: { id: 'browser', title: 'Browser' }, available: true, tools: [], prompts: [], resources: [], resourceTemplates: [] }];
  const bridge = createAgenticToolRegistry({ ...options, mcpDiscoveries: discoveries,
    agenticConfig: { mcp: { enabled: true } }, mcpManager: { getPrompt: () => { throw new Error('must_not_connect'); } } });
  assert(!bridge.toolSpecs().some((row) => row.function.name === 'mcp_get_prompt'), 'empty prompt capability must not be exposed');
  return { initialTools: initialCount, fullTools: full.toolSpecs().length };
}

function testHistory(dataRoot) {
  const messages: any[] = [{ role: 'user', content: 'inspect logs' }];
  for (let i = 0; i < 9; i += 1) {
    messages.push({ role: 'assistant', content: '', tool_calls: [{ id: `call_${i}`, type: 'function', function: { name: 'read_file', arguments: '{}' } }] });
    messages.push({ role: 'tool', name: 'read_file', tool_call_id: `call_${i}`, content: (`Evidence ${i}\n`).repeat(1200) });
  }
  const bounded = boundHistoricalToolResults(messages, dataRoot, 12000);
  assert(bounded.compacted > 0 && bounded.afterTokens < bounded.beforeTokens);
  assert.equal(bounded.messages.length, messages.length);
  assert.deepEqual(bounded.messages.slice(-8), messages.slice(-8), 'recent four results and their calls must survive');
  const stored = JSON.parse(bounded.messages[2].content);
  assert.equal(bounded.messages[2].tool_call_id, 'call_0');
  const recovered = readPersistedToolResult(dataRoot, { resultId: stored.resultId, limit: 2000 });
  assert.equal(recovered.content.split('\n').slice(3).map((line) => line.replace(/^\d+\|/, '')).join('\n') + '\n', messages[2].content);
  const twice = boundHistoricalToolResults(bounded.messages, dataRoot, 12000);
  assert.equal(twice.compacted, 0, 'stored references must not be stored again');
}

async function testUsage(dataRoot) {
  assert.equal(normalizeUsage({}).available, false);
  assert.equal(normalizeUsage({ usage: { prompt_tokens: 0, completion_tokens: 0 } }).available, true);
  assert.equal(normalizeUsage({ usage: {} }, { prompt_tokens: 10 }).inputTokens, 10);
  assert.equal(requestContextUsage({ messages: [] }).contextWindowKnown, false);
  const sessionId = createAgenticSession(dataRoot, { id: 'usage-policy-test' });
  const agent = new PrivateAgentRuntime({ dataRoot, sessionId });
  agent.messages = [{ role: 'user', content: '테스트' }];
  const request = (usage) => agent.requestToolChatWithFallback({ runtime: { baseUrl: 'http://127.0.0.1:1/v1', model: 'smoke-model', toolCallStrategy: 'native' },
    tools: [], messages: agent.messages,
    fetchImpl: async () => new Response([
      ...(usage ? [`data: ${JSON.stringify({ choices: [], usage })}\n\n`] : []),
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: '확인했습니다.' }, finish_reason: 'stop' }] })}\n\n`,
      'data: [DONE]\n\n'
    ].join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } }) });
  await request({ prompt_tokens: 101, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 40 } });
  await request(null);
  completeAgenticSession(dataRoot, sessionId);
  await request({ prompt_tokens: 23, completion_tokens: 2 });
  completeAgenticSession(dataRoot, sessionId);
  const db = openAgenticSessionDb(dataRoot);
  try {
    const row = db.prepare('SELECT input_tokens, output_tokens FROM sessions WHERE id = ?').get(sessionId);
    assert.deepEqual(row, { input_tokens: 124, output_tokens: 9 }, 'reported usage must accumulate and survive completion');
  } finally { db.close(); }
  const summary = summarizeAgenticEvents(agent.events);
  assert.equal(summary.usage.status, 'partial');
  assert.equal(summary.usage.cached_input_tokens, 40);
  assert(summary.usage.estimated_input_tokens_last > 0);
  assert(agent.events.some((row) => row.type === 'model_usage' && row.output.inputTokens === null));
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-context-policy-'));
  try {
    const config = normalizeAgenticSettings({ context: { toolHistoryTokens: -1 }, mcp: { maxSchemaTokens: -1 } });
    assert.equal(config.context.toolHistoryTokens, 2000);
    assert.equal(config.mcp.maxSchemaTokens, 256);
    assert.deepEqual(config.skills.bootstrapSkillNames, []);
    const local = await testSkills(root);
    const tools = await testTools(local.dataRoot, local.workspaceRoot);
    testHistory(local.dataRoot);
    await testUsage(local.dataRoot);
    console.log(JSON.stringify({ ok: true, skillCount: local.skillCount, ...tools }));
  } finally {
    const relative = path.relative(os.tmpdir(), root);
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
