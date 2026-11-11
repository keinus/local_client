import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createCodexRunService } = require('../src/agentic/codexRunService');
const { decideCodexApproval } = require('../src/agentic/codexApprovals');
const { startCodexResponseServer, replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-ssh-local-'));
  const calls: string[] = [];
  const backend = {
    ensureReady: async () => {},
    resolvePath: async (file) => ({ relativePath: file, absolutePath: '/srv/project/' + file }),
    readFile: async (file) => {
      if (file !== 'note.txt') throw new Error('path_not_allowed:read');
      calls.push('read');
      return Buffer.from('remote note');
    },
    writeFileAtomic: async (file, content, options) => {
      assert.equal(file, 'result.txt');
      assert.equal(content, 'remote result');
      assert.equal(options.expectedExists, false);
      calls.push('write');
      return { path: file };
    },
    exec: async (input) => {
      assert.equal(input.command, 'pwd');
      calls.push('exec');
      return { ok: true, exitCode: 0, stdout: '/srv/project\n', stderr: '' };
    }
  };
  const provider = await startCodexResponseServer(({ body, res }) => {
    const outputs = body.input.filter(item => item.type === 'function_call_output');
    const last = outputs.at(-1);
    const tool = (name, args, id) => {
      assert(body.tools.some(row => row.name === name), 'missing dynamic tool: ' + name);
      replyCodexCall(res, name, args, id);
    };
    assert(!body.tools.some(row => ['exec_command', 'apply_patch'].includes(row.name)));
    switch (last?.call_id) {
      case 'read':
        assert(JSON.stringify(last).includes('remote note'));
        tool('ssh_write_file', { path: 'result.txt', content: 'remote result', expected_sha256: null }, 'write');
        break;
      case 'write':
        assert(JSON.stringify(last).includes('result.txt'));
        tool('ssh_run_command', { command: 'pwd', cwd: '.' }, 'exec');
        break;
      case 'exec':
        assert(JSON.stringify(last).includes('/srv/project'));
        replyCodexText(res, 'Remote work completed.');
        break;
      default:
        tool('ssh_read_file', { path: 'note.txt' }, 'read');
    }
  });
  try {
    const result = await createCodexRunService().execute({
      dataRoot, threadId: 'ssh-thread', runId: 'ssh-run',
      runtime: { model: 'oss-test', baseUrl: provider.baseUrl },
      workspaceContext: { kind: 'ssh', workspaceId: 'ssh-project', workspaceRoot: '/srv/project', backend,
        policy: { writeMode: 'ask', executeMode: 'allow' } },
      messages: [{ role: 'user', content: 'Read and update the remote project.' }],
      signal: AbortSignal.timeout(30000),
      onEvent: (event) => {
        const approval = event.output?.approval;
        if (!approval) return;
        if (approval.operation === 'write') assert.deepEqual(calls, ['read']);
        if (approval.operation === 'execute') assert.deepEqual(calls, ['read', 'write']);
        calls.push('approved-' + approval.operation);
        decideCodexApproval(dataRoot, approval.id, true);
        calls.pop();
      }
    });
    assert.equal(result.finalText, 'Remote work completed.');
    assert.deepEqual(calls, ['read', 'write', 'exec']);
    console.log('PASS: local Codex runs remote tools through SSH without a remote process or port forward');
  } finally {
    await provider.close();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
