const assert = require('node:assert/strict');
const { WebSocketServer } = require('ws');
const { CdpClient, waitForEvaluation } = require('./cdp-smoke-utils');

async function main() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => server.once('listening', resolve));
  server.on('connection', socket => {
    let readinessChecks = 0;
    socket.on('message', data => {
      const request = JSON.parse(String(data));
      if (request.method === 'Runtime.evaluate' && request.params.expression === 'ready') {
        socket.send(JSON.stringify({ id: request.id, result: { result: { value: ++readinessChecks >= 3 } } }));
        return;
      }
      if (request.method === 'Test.close') { socket.close(); return; }
      if (request.method === 'Test.never' || request.method === 'Runtime.evaluate') return;
      const reply = () => {
        if (socket.readyState === 1) socket.send(JSON.stringify({ id: request.id, result: { value: request.method } }));
      };
      if (request.method === 'Test.late') setTimeout(reply, 150);
      else reply();
    });
  });
  const client = new CdpClient(`ws://127.0.0.1:${server.address().port}`);
  // This watchdog catches the pre-fix unbounded wait without hanging the suite.
  const watchdog = setTimeout(() => { console.error('SMOKE FAIL: CDP request remained pending beyond its deadline'); process.exit(1); }, 2500);
  try {
    await client.connect();
    assert.deepEqual(await client.send('Test.ok'), { value: 'Test.ok' });
    assert.equal(await waitForEvaluation(client, 'ready', 1000), true, 'readiness must wait until the predicate becomes true');
    await assert.rejects(waitForEvaluation(client, 'never ready', 40), /cdp_condition_timeout/);
    assert.equal(client.pending.size, 0, 'the readiness deadline must also release its evaluation');
    await assert.rejects(client.send('Test.never', {}, 40), /cdp_request_timeout:Test.never/);
    assert.equal(client.pending.size, 0, 'timed-out requests must be removed');
    await assert.rejects(client.evaluate('new Promise(() => {})', 40), /cdp_request_timeout:Runtime.evaluate/);
    await assert.rejects(client.send('Test.late', {}, 40), /cdp_request_timeout:Test.late/);
    await new Promise(resolve => setTimeout(resolve, 180));
    assert.equal(client.pending.size, 0, 'late responses must not restore expired requests');
    assert.deepEqual(await client.send('Test.after-timeout'), { value: 'Test.after-timeout' });
    const pending = client.send('Test.never', {}, 1000);
    const closed = client.send('Test.close', {}, 1000);
    await Promise.all([assert.rejects(pending, /cdp_socket_closed/), assert.rejects(closed, /cdp_socket_closed/)]);
    assert.equal(client.pending.size, 0, 'disconnects must release every request');
    await assert.rejects(client.send('Test.after-close'), /cdp_not_connected/);
    console.log('SMOKE PASS: CDP deadlines, late replies, disconnects and pending-request cleanup');
  } finally {
    clearTimeout(watchdog);
    client.close();
    for (const socket of server.clients) socket.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
