/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildPromptSnapshotHash,
  savePromptSnapshot,
  getPromptSnapshot
} = require('../src/agentic/promptSnapshotStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-prompt-snapshot-'));
  const input = {
    systemPrompt: 'stable\ncontext\nvolatile',
    stable: { toolsets: ['base'], policyHash: 'sha256-policy' },
    context: { projectContextHash: 'project-1', files: ['AGENTS.md'] },
    volatile: { memoryHash: 'memory-1', sessionId: 'session-1', workspaceId: 'ws_abc123abc123' }
  };
  const hash1 = buildPromptSnapshotHash(input);
  const hash2 = buildPromptSnapshotHash({
    volatile: input.volatile,
    context: input.context,
    stable: input.stable,
    systemPrompt: input.systemPrompt
  });
  assert(hash1 === hash2, 'snapshot hash should be stable regardless of object key order');

  const saved = savePromptSnapshot(dataRoot, input);
  assert(saved.hash === hash1, 'saved snapshot hash mismatch');
  const loaded = getPromptSnapshot(dataRoot, hash1);
  assert(loaded && loaded.hash === hash1, 'snapshot should be loaded');
  assert(loaded.systemPrompt === input.systemPrompt, 'system prompt should round-trip');
  assert(loaded.context.projectContextHash === 'project-1', 'context should round-trip');
  assert(loaded.volatile.memoryHash === 'memory-1', 'volatile should round-trip');

  const changed = buildPromptSnapshotHash({
    ...input,
    volatile: { ...input.volatile, memoryHash: 'memory-2' }
  });
  assert(changed !== hash1, 'memory/policy/context changes should produce a new snapshot hash');

  console.log(JSON.stringify({ ok: true, hash: hash1 }));
}

main();
