import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { decideCodexApproval } = require('../src/agentic/codexApprovals');
const { codexCommandResults } = require('../src/agentic/codexCommandResults');
const { startCodexResponseServer, replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-ssh-local-'));
  const calls: string[] = [];
  const listFiles = 'rg --files --no-config .';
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
      assert.equal(input.command, listFiles);
      assert.equal(input.cwd, '.');
      calls.push('exec');
      return { ok: true, exitCode: 0, stdout: 'note.txt\nresult.txt\n', stderr: '' };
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
        tool('ssh_run_command', { command: listFiles, cwd: '.' }, 'exec');
        break;
      case 'exec':
        assert(JSON.stringify(last).includes('note.txt'));
        replyCodexText(res, 'Remote work completed.');
        break;
      default:
        tool('ssh_read_file', { path: 'note.txt' }, 'read');
    }
  });
  try {
    const service = createCodexRunService();
    for (const executionMode of [undefined, 'manual']) {
      calls.length = 0;
      const approvals = [];
      const events = [];
      const result = await service.execute({
        dataRoot, threadId: `ssh-${executionMode}`, runId: `ssh-${executionMode}`,
        runtime: { model: 'oss-test', baseUrl: provider.baseUrl },
        workspaceContext: { kind: 'ssh', workspaceId: 'ssh-project', workspaceRoot: '/srv/project', backend,
          policy: { writeMode: 'ask', executeMode: 'ask' } },
        agenticConfig: { approvals: { executionMode } },
        messages: [{ role: 'user', content: 'Read and update the remote project.' }],
        signal: AbortSignal.timeout(30000),
        onEvent: (event) => {
          events.push(event);
          const approval = event.output?.approval;
          if (!approval) return;
          approvals.push(approval.operation);
          assert.deepEqual(calls, ['read', 'write']);
          decideCodexApproval(dataRoot, approval.id, true);
        }
      });
      assert.equal(result.finalText, 'Remote work completed.');
      const modelRequest = JSON.stringify(provider.requests.at(-1).body);
      assert.match(modelRequest, /remote OS is Linux.*\/bin\/sh/);
      assert.match(modelRequest, /<environment_context>.*local Codex host/);
      assert.match(modelRequest, /Skip paths ignored by \.gitignore/);
      assert.deepEqual(calls, ['read', 'write', 'exec']);
      assert.deepEqual(approvals, executionMode === 'manual' ? ['execute'] : []);
      assert.deepEqual(codexCommandResults(events).map(row => [row.command, row.status, row.exitCode]),
        [[listFiles, 'passed', 0]], 'the SSH verification list must retain exactly the executed command');
    }
    console.log('PASS: local Codex runs remote tools through SSH with automatic or execution-only approval');
  } finally {
    await shutdownCodexRuns();
    await provider.close();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
