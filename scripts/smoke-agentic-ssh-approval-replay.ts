/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureSshWorkspace } = require('../src/agentic/ssh/sshWorkspaceRegistry');
const { requestApproval, decideApproval } = require('../src/agentic/approvalStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ssh-approval-'));
  const workspace = ensureSshWorkspace(dataRoot, {
    targetId: 'fixture-target',
    targetLabel: 'fixture',
    hostFingerprint: `SHA256:${'B'.repeat(43)}`,
    canonicalRoot: '/srv/project'
  });
  const files = new Map([['README.md', Buffer.from('before')]]);
  const commands = [];
  const backend: any = {
    kind: 'ssh',
    platform: 'linux',
    workspaceId: workspace.id,
    root: '/srv/project',
    async ensureReady() {},
    async lstat(file) {
      const value = files.get(file);
      return value ? { isFile: true, isDirectory: false, size: value.length, mtimeMs: 1 } : null;
    },
    async readdir() { return []; },
    async readFile(file) {
      const value = files.get(file);
      if (!value) throw new Error('not found');
      return Buffer.from(value);
    },
    async writeFileAtomic(file, content, options: any = {}) {
      const previous = files.get(file);
      if (options.expectedExists === true && !previous) throw new Error('stale_file');
      if (options.expectedExists === false && previous) throw new Error('stale_file');
      if (options.expectedHash && (!previous || sha256(previous) !== options.expectedHash)) throw new Error('stale_file');
      const next = Buffer.from(content);
      files.set(file, next);
      return { path: file, size: next.length, sha256: sha256(next) };
    },
    async search() { return { results: [] }; },
    async exec(input) {
      commands.push(input.command);
      return { ok: true, exitCode: 0, stdout: 'remote-ok', stderr: '' };
    }
  };
  const resolveWorkspaceBackend = async () => backend;
  const write = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    sessionId: 'session',
    operation: 'write_file',
    request: {
      replay: {
        operation: 'write_file',
        expectedHash: sha256(files.get('README.md')),
        expectedExists: true,
        input: { path: 'README.md', content: 'after' }
      }
    }
  });
  const writeDecision = await decideApproval(dataRoot, write.id, { approved: true, resolveWorkspaceBackend });
  assert(writeDecision.replayResult?.ok === true && files.get('README.md').toString() === 'after', 'approved remote write should execute through backend');

  const patch = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    sessionId: 'session',
    operation: 'patch',
    request: {
      replay: {
        operation: 'patch',
        expectedHash: sha256(files.get('README.md')),
        expectedExists: true,
        input: { path: 'README.md', old_string: 'after', new_string: 'patched' }
      }
    }
  });
  const patchDecision = await decideApproval(dataRoot, patch.id, { approved: true, resolveWorkspaceBackend });
  assert(patchDecision.replayResult?.ok === true && files.get('README.md').toString() === 'patched', 'approved remote patch should execute through backend');

  const terminal = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    sessionId: 'session',
    operation: 'terminal',
    request: { replay: { operation: 'terminal', input: { command: 'npm test', cwd: '.' } } }
  });
  const terminalDecision = await decideApproval(dataRoot, terminal.id, { approved: true, resolveWorkspaceBackend });
  assert(terminalDecision.replayResult?.ok === true && commands.includes('npm test'), 'approved terminal command should execute remotely');
  fs.rmSync(dataRoot, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, approvals: 3, commands: commands.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
