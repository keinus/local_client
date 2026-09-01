function invalidQuickConnect() {
  throw new Error('ssh_quick_connect_invalid');
}

function validatePart(value) {
  const text = String(value || '').trim();
  if (!text || /[\0\r\n]/.test(text)) invalidQuickConnect();
  return text;
}

function validatePort(value) {
  const port = Number(value || 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535) invalidQuickConnect();
  return port;
}

function parseSshQuickConnect(value) {
  const input = String(value || '').trim();
  if (!input || /[\0\r\n]/.test(input)) invalidQuickConnect();
  if (input.toLowerCase().startsWith('ssh://')) {
    let url;
    try {
      url = new URL(input);
    } catch {
      invalidQuickConnect();
    }
    if (url.protocol !== 'ssh:' || url.password || url.search || url.hash || (url.pathname && url.pathname !== '/')) invalidQuickConnect();
    return {
      kind: 'direct',
      original: input,
      username: validatePart(decodeURIComponent(url.username || '')),
      host: validatePart(url.hostname),
      port: validatePort(url.port || 22)
    };
  }

  if (!input.includes('@')) {
    if (/\s/.test(input)) invalidQuickConnect();
    return { kind: 'alias', original: input, alias: validatePart(input) };
  }
  const at = input.lastIndexOf('@');
  const username = validatePart(input.slice(0, at));
  const hostPort = input.slice(at + 1);
  if (!hostPort) invalidQuickConnect();
  if (hostPort.startsWith('[')) {
    const closing = hostPort.indexOf(']');
    if (closing <= 1) invalidQuickConnect();
    const host = validatePart(hostPort.slice(1, closing));
    const suffix = hostPort.slice(closing + 1);
    if (suffix && !suffix.startsWith(':')) invalidQuickConnect();
    return { kind: 'direct', original: input, username, host, port: validatePort(suffix ? suffix.slice(1) : 22) };
  }
  const colonCount = (hostPort.match(/:/g) || []).length;
  if (colonCount > 1) invalidQuickConnect();
  const separator = hostPort.lastIndexOf(':');
  const host = validatePart(separator >= 0 ? hostPort.slice(0, separator) : hostPort);
  const port = validatePort(separator >= 0 ? hostPort.slice(separator + 1) : 22);
  return { kind: 'direct', original: input, username, host, port };
}

module.exports = {
  parseSshQuickConnect
};
