/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const {
  normalizeAgenticCommand,
  readProjectDesignContext,
  resolveAgenticCommand,
  selectAgenticCommandMcpServer,
  stripAgenticSlashCommandFromContent,
  stripAgenticSlashCommandText
} = require('../src/agentic/slashCommand');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function messagesText(messages) {
  return (Array.isArray(messages) ? messages : [])
    .map((message) => Array.isArray(message?.content)
      ? message.content.map((part) => part?.text || '').join('\n')
      : String(message?.content || ''))
    .join('\n\n');
}

function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-slash-commands-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'design.md'), [
    '# Project Design',
    '',
    'Design token text for transcript rendering.',
    'Renderer UI should use compact transcript rows.'
  ].join('\n'), 'utf8');
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const workspaceContext = {
    workspaceId: workspace.id,
    workspaceRoot,
    policy: workspace.policy,
    policyHash: workspace.policyHash
  };

  const designCommand = resolveAgenticCommand('/design refine transcript rendering', { infer: false });
  assert(designCommand?.command === 'design', '/design should resolve to design command');
  assert(designCommand.includeDesignContext === true, '/design should request design context');
  assert(stripAgenticSlashCommandText('/design refine transcript rendering') === 'refine transcript rendering', '/design token should strip from text');

  const implementCommand = resolveAgenticCommand('/구현 renderer fix', { infer: false });
  const documentCommand = resolveAgenticCommand('/문서정리 C:\\Downloads\\source.txt 장절별로 한국어 번역', { infer: false });
  assert(documentCommand?.command === 'document-organize', '/문서정리 should select the faithful translation workflow');
  assert(normalizeAgenticCommand(documentCommand)?.command === 'document-organize', 'document command metadata must survive replay');
  assert(implementCommand?.command === 'implement', '/구현 should resolve to implement command');
  assert(implementCommand.skillNames.includes('test-driven-development'), '/구현 should select implementation skill');

  const misraCommand = resolveAgenticCommand('/misra check this C module', { infer: false });
  assert(misraCommand?.command === 'misra', '/misra should resolve to MISRA command');
  assert(misraCommand.requireMcpServer === true, '/misra should require the Airgap Docs MCP');
  assert(misraCommand.mcpServerAliases.includes('private_airgap_docs') && misraCommand.mcpServerAliases.includes('Private Airgap Docs MCP'), '/misra should target the Airgap Docs MCP');
  assert(misraCommand.mcpLibraryName === 'MISRA 룰북' && misraCommand.mcpLibraryId === '/standards/misra', '/misra should target the MISRA rulebook library');
  assert(misraCommand.mcpToolName === 'query_docs', '/misra should require the Airgap Docs query tool');
  assert(stripAgenticSlashCommandText('/misra check this C module') === 'check this C module', '/misra token should strip from text');
  const misraSelection = selectAgenticCommandMcpServer(misraCommand, [
    { id: 'other_docs', title: 'Other Docs MCP' },
    { id: 'private_airgap_docs', title: 'Private Airgap Docs MCP' }
  ]);
  assert(misraSelection.restricted === true, '/misra should restrict MCP routing');
  assert(misraSelection.server?.id === 'private_airgap_docs', '/misra should select the Airgap Docs MCP');
  assert(misraSelection.serverIds.length === 1 && misraSelection.serverIds[0] === 'private_airgap_docs', '/misra should expose only the Airgap Docs MCP server id');
  const normalizedMisraMetadata = normalizeAgenticCommand({
    command: 'misra',
    mcpServerAliases: ['Other Docs MCP']
  });
  const metadataSelection = selectAgenticCommandMcpServer(normalizedMisraMetadata, [
    { id: 'other_docs', title: 'Other Docs MCP' },
    { id: 'private_airgap_docs', title: 'Private Airgap Docs MCP' }
  ]);
  assert(metadataSelection.server?.id === 'private_airgap_docs', '/misra metadata should not override the fixed Airgap Docs MCP aliases');
  assert(selectAgenticCommandMcpServer(null, [{ id: 'other_docs', title: 'Other Docs MCP' }]).restricted === false, 'missing slash command should leave normal MCP routing unrestricted');

  const inferred = resolveAgenticCommand('Fix renderer CSS transcript rendering spacing');
  assert(inferred?.command === 'design' && inferred.source === 'inferred', 'design-related prompt should infer design command');

  const strippedContent = stripAgenticSlashCommandFromContent([
    { type: 'text', text: '/design update CSS spacing' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }
  ]);
  assert(strippedContent[0].text === 'update CSS spacing', 'slash command should strip from multimodal text part');

  const designContext = readProjectDesignContext(workspaceRoot, workspace.policy);
  assert(designContext?.relativePath === 'design.md', 'design.md should be loaded as design context');
  assert(designContext.content.includes('Design token text'), 'design.md content should be readable');

  const runtime = new PrivateAgentRuntime({
    dataRoot,
    workspaceContext,
    agenticCommand: designCommand
  });
  runtime.messages = [{ role: 'user', content: 'refine transcript rendering' }];
  const explicitMessages = runtime.buildRequestMessages();
  const explicitText = messagesText(explicitMessages);
  assert(explicitText.includes('## Active Agentic Command'), 'active command context should be injected');
  assert(explicitText.includes('## Project Design Context'), 'project design context should be injected');
  assert(explicitText.includes('Design token text for transcript rendering.'), 'design.md content should enter request context');
  assert(!explicitText.includes('/design refine'), 'slash token should not be required in runtime prompt');

  const misraRuntime = new PrivateAgentRuntime({
    dataRoot,
    workspaceContext,
    agenticCommand: misraCommand
  });
  misraRuntime.mcpDiscoveries = [{
    available: true,
    server: { id: 'private_airgap_docs', title: 'Private Airgap Docs MCP' },
    tools: []
  }];
  misraRuntime.mcpRouting = {
    ...misraSelection,
    available: true,
    error: ''
  };
  misraRuntime.messages = [{ role: 'user', content: 'check this C module' }];
  const misraText = messagesText(misraRuntime.buildRequestMessages());
  assert(misraText.includes('## Active Command MCP Route'), '/misra should inject MCP routing context');
  assert(misraText.includes('selected_server_id: private_airgap_docs'), '/misra context should name the Airgap Docs MCP server');
  assert(misraText.includes('library_name: MISRA 룰북'), '/misra context should name the MISRA rulebook library');
  assert(misraText.includes('library_id: /standards/misra'), '/misra context should include the canonical MISRA library id');
  assert(misraText.includes('required_tool: query_docs'), '/misra context should require query_docs');
  assert(misraText.includes('provider_tool: mcp__private_airgap_docs__query_docs'), '/misra context should include the provider-safe Airgap Docs tool name');
  assert(misraText.includes('call_arguments: {"libraryId":"/standards/misra","query":"<task-specific query>"}'), '/misra context should include explicit Airgap Docs query arguments');
  assert(misraText.includes('Call mcp__private_airgap_docs__query_docs with libraryId "/standards/misra"'), '/misra prompt should explicitly describe the Airgap Docs query call');

  const inferredRuntime = new PrivateAgentRuntime({
    dataRoot,
    workspaceContext
  });
  inferredRuntime.messages = [{ role: 'user', content: 'Fix renderer CSS transcript rendering spacing' }];
  const inferredText = messagesText(inferredRuntime.buildRequestMessages());
  assert(inferredText.includes('## Project Design Context'), 'design keywords should auto-inject design context');

  const skillDir = path.join(workspaceRoot, '.agentic', 'skills', 'smoke-selected');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# Selected Skill\n\nSelected skill unique verification instruction.');
  const skillCommand = resolveAgenticCommand('/skill:smoke-selected inspect the change', { infer: false });
  assert(skillCommand?.command === 'skill' && skillCommand.skillNames[0] === 'smoke-selected', 'typed skill should select the exact named skill');
  assert(stripAgenticSlashCommandText('/skill:smoke-selected inspect the change') === 'inspect the change', 'selected skill prefix should strip from the task');
  assert(normalizeAgenticCommand(JSON.parse(JSON.stringify(skillCommand)))?.skillNames[0] === 'smoke-selected', 'skill metadata must survive storage and replay');
  for (const text of ['/skill:../secret inspect', '/skill: inspect', 'text /skill:smoke-selected', '/unknown task', '/tmp/file.txt']) {
    assert(resolveAgenticCommand(text, { infer: false }) === null, `ordinary or invalid text must remain literal: ${text}`);
  }
  const skillRuntime = new PrivateAgentRuntime({ dataRoot, workspaceContext, agenticCommand: skillCommand });
  skillRuntime.messages = [{ role: 'user', content: 'inspect the change' }];
  const skillText = messagesText(skillRuntime.buildRequestMessages());
  assert(skillText.includes('Selected skill unique verification instruction.'), 'selected project skill body must reach the model request');
  const missingSkillRuntime = new PrivateAgentRuntime({ dataRoot, workspaceContext, agenticCommand: resolveAgenticCommand('/skill:missing-selected inspect') });
  assert(missingSkillRuntime.formatActiveCommandContext().includes('Selected skill missing-selected is unavailable'), 'missing explicitly selected skills must be reported');

  console.log(JSON.stringify({ ok: true, command: designCommand.command, designPath: designContext.relativePath }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
