/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const {
  resolveToolsetNames,
  resolveAllowedToolNames,
  getAvailableToolsets,
  toolsetHash
} = require('../src/agentic/toolsets');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-tool-registry-'));
  initWiki(dataRoot);
  const registry = createAgenticToolRegistry({ dataRoot, wikiConfig: {}, threadId: 'tool-registry-smoke' });

  const names = registry.names();
  assert(names.includes('rag_retrieve'), 'default registry should include rag_retrieve');
  assert(names.includes('conversation_context'), 'default registry should include conversation_context');
  assert(registry.toolSpecs().some((tool) => tool.function?.name === 'wiki_search'), 'default specs should include wiki_search');

  const conversationOnly = registry.names({ toolsets: ['conversation'] });
  assert(conversationOnly.length === 1 && conversationOnly[0] === 'conversation_context', 'conversation toolset should narrow tools');
  assert(registry.toolSpecs({ toolsets: ['conversation'] }).length === 1, 'toolSpecs should honor toolset filtering');
  assert(registry.toolSpecs({ toolsets: ['docs'] }).length === 0, 'docs toolset should be unavailable until a docs folder is configured');

  assert(resolveToolsetNames(['workspace']).includes('file'), 'workspace alias should include file');
  const allowed = resolveAllowedToolNames(['private_agent'], [...names, 'read_file', 'memory', 'session_search', 'terminal', 'delegate_task']);
  assert(allowed.includes('read_file'), 'private_agent alias should allow file tools when available');
  assert(allowed.includes('memory'), 'private_agent alias should allow memory tools when available');
  assert(allowed.includes('session_search'), 'private_agent alias should allow session search when available');
  assert(getAvailableToolsets(names).some((toolset) => toolset.name === 'rag' && toolset.tools.includes('wiki_get_doc')), 'available toolsets should describe concrete tools');
  assert(!getAvailableToolsets(names).some((toolset) => toolset.name === 'mcp'), 'mcp toolset should not be exposed');
  assert(toolsetHash(['default'], names) === toolsetHash(['base'], names), 'default and base aliases should hash equally');

  let rejected = false;
  try {
    registry.names({ toolsets: ['missing'] });
  } catch (err) {
    rejected = String(err.message || '').includes('unknown_toolset:missing');
  }
  assert(rejected, 'unknown toolset should be rejected');

  console.log(JSON.stringify({ ok: true, defaultTools: names.length, allowed: allowed.length }));
}

main();
