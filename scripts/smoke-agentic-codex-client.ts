import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

const { createCodexClient } = require('../src/agentic/codexClient');

function fakeProcess() {
  const child: any = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => { child.emit('exit', 0); return true; };
  return child;
}

async function main() {
  const child = fakeProcess();
  const sent: any[] = [];
  let input = '';
  child.stdin.on('data', (data) => {
    input += data.toString();
    let end;
    while ((end = input.indexOf('\n')) >= 0) {
      sent.push(JSON.parse(input.slice(0, end)));
      input = input.slice(end + 1);
    }
  });
  const notifications: any[] = [];
  const requests: any[] = [];
  const client = createCodexClient(child, {
    requestTimeoutMs: 100,
    onNotification: (message) => notifications.push(message),
    onRequest: (message) => requests.push(message)
  });
  const first = client.request('initialize', { clientInfo: { name: 'privatearchive', version: 'test' } });
  const second = client.request('thread/start', { model: 'test' });
  assert.notEqual(sent[0].id, sent[1].id);
  const response = JSON.stringify({ id: sent[1].id, result: { thread: { id: '한글-thread' } } }) + '\n';
  const bytes = Buffer.from(response);
  const split = bytes.indexOf(Buffer.from('한')) + 1;
  child.stdout.write(bytes.subarray(0, split));
  child.stdout.write(bytes.subarray(split));
  child.stdout.write(JSON.stringify({ id: sent[0].id, result: { userAgent: 'test' } }) + '\n');
  assert.deepEqual(await first, { userAgent: 'test' });
  assert.equal((await second).thread.id, '한글-thread');
  child.stdout.write('{"method":"item/agentMessage/delta","params":{"delta":"hi"}}\n');
  child.stdout.write('{"id":"approval-1","method":"item/fileChange/requestApproval","params":{}}\n');
  assert.equal(notifications.length, 1);
  assert.equal(requests[0].id, 'approval-1');
  client.respond('approval-1', { decision: 'decline' });
  assert.deepEqual(sent.at(-1), { id: 'approval-1', result: { decision: 'decline' } });
  const rejected = client.request('bad', {});
  child.stdout.write(JSON.stringify({ id: sent.at(-1).id, error: { code: -32600, message: 'invalid request' } }) + '\n');
  await assert.rejects(rejected, /invalid request/);
  await assert.rejects(client.request('timeout', {}), /codex_request_timeout/);
  const pending = client.request('pending', {});
  child.emit('exit', 12);
  await assert.rejects(pending, /codex_process_exit/);
  await assert.rejects(client.request('after-close', {}), /codex_process_exit/);
  const malformed = fakeProcess();
  const broken = createCodexClient(malformed);
  const waiting = broken.request('initialize', {});
  malformed.stdout.write('not-json\n');
  await assert.rejects(waiting, /codex_invalid_json/);
  await client.close();
  await broken.close();
  console.log('PASS: Codex JSONL framing, routing, approvals, errors, timeout and process exit');
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error.stack || error}`);
  process.exitCode = 1;
});
