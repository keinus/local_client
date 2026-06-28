/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const {
  readProjectDesignContext,
  resolveAgenticCommand,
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
  assert(implementCommand?.command === 'implement', '/구현 should resolve to implement command');
  assert(implementCommand.skillNames.includes('test-driven-development'), '/구현 should select implementation skill');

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

  const inferredRuntime = new PrivateAgentRuntime({
    dataRoot,
    workspaceContext
  });
  inferredRuntime.messages = [{ role: 'user', content: 'Fix renderer CSS transcript rendering spacing' }];
  const inferredText = messagesText(inferredRuntime.buildRequestMessages());
  assert(inferredText.includes('## Project Design Context'), 'design keywords should auto-inject design context');

  console.log(JSON.stringify({ ok: true, command: designCommand.command, designPath: designContext.relativePath }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
