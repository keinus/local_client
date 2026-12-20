const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { deserializeMessage, serializeMessage } = require('@modelcontextprotocol/sdk/shared/stdio.js');

async function connectRemoteMcp(handle, command, signal) {
  const startup = AbortSignal.any([signal, AbortSignal.timeout(90000)]);
  startup.throwIfAborted();
  const channel: any = await new Promise((resolve, reject) => {
    const abort = () => reject(startup.reason);
    startup.addEventListener('abort', abort, { once: true });
    handle.client.exec(command, {}, (err, stream) => {
      startup.removeEventListener('abort', abort);
      if (err) return reject(err);
      if (startup.aborted) return stream.close();
      resolve(stream);
    });
  });
  let closed = false;
  let pending = '';
  const transport: any = {
    async start() {
      channel.stderr.resume();
      channel.setEncoding('utf8');
      channel.on('data', (chunk) => {
        pending += chunk;
        try {
          if (pending.length > 8 * 1024 * 1024) throw new Error('ssh_mcp_response_too_large');
          let end;
          while ((end = pending.indexOf('\n')) >= 0) {
            const line = pending.slice(0, end);
            pending = pending.slice(end + 1);
            if (line.trim()) transport.onmessage(deserializeMessage(line));
          }
        } catch (error) {
          transport.onerror?.(error);
          void transport.close();
        }
      });
    },
    send(message) {
      return new Promise<void>((resolve, reject) => {
        if (closed) return reject(new Error('ssh_mcp_closed'));
        channel.write(serializeMessage(message), err => err ? reject(err) : resolve());
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      handle.off('close', close);
      channel.end();
      channel.close();
      transport.onclose?.();
    }
  };
  const close = () => { void transport.close(); };
  channel.once('close', close);
  channel.on('error', close);
  handle.once('close', close);
  const client = new Client({ name: 'privatearchive', version: '1.0.0' });
  try {
    await client.connect(transport, { signal: startup });
    const { tools } = await client.listTools({}, { signal: startup });
    return { client, tools, get closed() { return closed; } };
  } catch (error) {
    await transport.close();
    throw error;
  }
}

module.exports = { connectRemoteMcp };
