/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { loadProjectContext } = require('../src/agentic/projectContext');
const { buildAgenticSystemPrompt } = require('../src/agentic/promptBuilder');
const { getPromptSnapshot } = require('../src/agentic/promptSnapshotStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-project-context-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, '.cursor', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Use Korean for user-facing text.\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, '.private.md'), 'Private project instruction.\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, '.cursorrules'), 'Cursor rule text.\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, '.cursor', 'rules', 'a.mdc'), 'MDC rule text.\n', 'utf8');

  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const context = loadProjectContext(workspace.root, workspace.policy);
  const names = context.files.map((file) => file.relativePath);
  assert(names[0] === '.private.md', '.private.md should be first context file');
  assert(names.includes('AGENTS.md'), 'AGENTS.md should be included');
  assert(names.includes('.private.md'), '.private.md should be included');
  assert(names.includes('.cursorrules'), '.cursorrules should be included');
  assert(names.includes('.cursor/rules/a.mdc'), '.cursor/rules/*.mdc should be included');
  assert(!names.includes('.agentic/policy.json'), 'raw policy file should not be loaded as project context');

  const built = buildAgenticSystemPrompt({
    dataRoot,
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      rootLabel: workspace.rootLabel,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolNames: ['read_file', 'search_files'],
    sessionId: 'session-project-context',
    model: 'smoke-model',
    now: '2026-06-02T00:00:00.000Z'
  });
  assert(built.systemPrompt.includes('Use Korean for user-facing text.'), 'AGENTS.md content should enter prompt');
  assert(built.systemPrompt.includes('policy_summary'), 'policy summary should enter prompt');
  assert(!built.systemPrompt.includes('"secrets"'), 'raw policy JSON should not be dumped directly');
  assert(built.snapshotHash, 'prompt snapshot hash should be created');
  const snapshot = getPromptSnapshot(dataRoot, built.snapshotHash);
  assert(snapshot && snapshot.systemPrompt === built.systemPrompt, 'prompt snapshot should be saved');

  const terminalPrompt = buildAgenticSystemPrompt({
    dataRoot,
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      rootLabel: workspace.rootLabel,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolNames: ['terminal'],
    sessionId: 'session-project-context-terminal',
    model: 'smoke-model',
    now: '2026-06-02T00:00:00.000Z'
  }).systemPrompt;
  assert(terminalPrompt.includes('Windows PowerShell 5.1'), 'terminal guidance should request Windows PowerShell 5.1 commands');
  assert(terminalPrompt.includes('&&와 ||를 지원하지 않습니다'), 'terminal guidance should reject unsupported PowerShell 5.1 chaining operators');
  assert(terminalPrompt.includes('$LASTEXITCODE -eq 0'), 'terminal guidance should provide PowerShell 5.1 conditional sequencing');
  assert(terminalPrompt.includes('$env:NAME'), 'terminal guidance should include PowerShell env var syntax');
  assert(terminalPrompt.includes('npm scripts'), 'terminal guidance should warn that npm scripts are separate from direct terminal commands');
  assert(terminalPrompt.includes('Foreground terminal commands run with stdin closed'), 'terminal guidance should require unattended foreground commands');
  assert(terminalPrompt.includes('target CLI non-interactive'), 'terminal guidance should request CLI-specific non-interactive flags');

  console.log(JSON.stringify({ ok: true, files: names.length, snapshot: built.snapshotHash }));
}

main();
