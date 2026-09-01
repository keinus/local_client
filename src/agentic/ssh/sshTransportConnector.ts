const { connectSsh2 } = require('./ssh2Connection');
const { openProxyCommandTransport } = require('./sshProxyCommandTransport');

async function connectOne(target, input: any = {}, resources: any[] = []) {
  const credentials = typeof input.resolveCredentials === 'function'
    ? await input.resolveCredentials(target, input.context || {})
    : target.credentials || {};
  try {
    return await connectSsh2({
      target,
      credentials,
      signal: input.signal,
      verifyHost: input.verifyHost,
      keyboardInteractive: target.kbdInteractiveAuthentication === false ? null : input.keyboardInteractive,
      resources
    });
  } catch (err) {
    if (!/authentication|all configured authentication methods failed|permission denied/i.test(String(err?.message || err || ''))
      || target.passwordAuthentication === false) throw err;
    err.sshAuthTarget = target;
    throw err;
  }
}

async function connectProxyJump(target, input: any = {}) {
  const hops = Array.isArray(target.transport?.hops) ? target.transport.hops : [];
  if (!hops.length || typeof input.resolveJumpTarget !== 'function') throw new Error('ssh_proxy_jump_invalid');
  const parents: any[] = [];
  const pendingHelpers: any[] = [];
  let socket: any = null;
  try {
    const chain = [];
    for (const hop of hops) chain.push(await input.resolveJumpTarget(hop, target));
    chain.push({ ...target, transport: { kind: 'direct' } });
    for (let index = 0; index < chain.length; index += 1) {
      let helper: any = null;
      if (!socket && chain[index].transport?.kind === 'proxy_command') {
        helper = openProxyCommandTransport({ target: chain[index], signal: input.signal });
        pendingHelpers.push(helper);
        socket = helper.socket;
      }
      const next = { ...chain[index], ...(socket ? { sock: socket } : {}) };
      const isFinal = index === chain.length - 1;
      const resources = helper ? [helper] : [];
      const handle = await connectOne(next, input, isFinal ? [...parents].reverse() : resources);
      if (helper) pendingHelpers.splice(pendingHelpers.indexOf(helper), 1);
      if (isFinal) return handle;
      parents.push(handle);
      const destination = chain[index + 1];
      socket = await handle.forwardOut(destination.host, destination.port);
    }
    throw new Error('ssh_proxy_jump_failed');
  } catch (err) {
    await Promise.allSettled([
      ...parents.reverse().map((handle) => handle.close()),
      ...pendingHelpers.map((helper) => helper.close())
    ]);
    throw err;
  }
}

async function connectResolvedSshTargetOnce(target, input: any = {}) {
  if (!target || typeof target !== 'object') throw new Error('ssh_target_invalid');
  const kind = String(target.transport?.kind || 'direct');
  if (kind === 'proxy_jump') return await connectProxyJump(target, input);
  if (kind === 'proxy_command') {
    const helper = openProxyCommandTransport({ target, signal: input.signal });
    try {
      return await connectOne({ ...target, sock: helper.socket }, input, [helper]);
    } catch (err) {
      await helper.close();
      throw err;
    }
  }
  return await connectOne(target, input);
}

async function connectResolvedSshTarget(target, input: any = {}) {
  const passwords = new Map();
  const baseResolveCredentials = input.resolveCredentials;
  const maxAttempts = Math.max(2, Math.min(10, Number(target?.transport?.hops?.length || 0) + 3));
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await connectResolvedSshTargetOnce(target, {
        ...input,
        resolveCredentials: async (resolvedTarget, context) => {
          const credentials = typeof baseResolveCredentials === 'function'
            ? await baseResolveCredentials(resolvedTarget, context)
            : resolvedTarget.credentials || {};
          const key = String(resolvedTarget.id || `${resolvedTarget.username}@${resolvedTarget.host}:${resolvedTarget.port}`);
          return passwords.has(key) ? { ...credentials, password: passwords.get(key) } : credentials;
        }
      });
    } catch (err) {
      const authTarget = err?.sshAuthTarget;
      if (!authTarget || typeof input.requestPassword !== 'function' || attempt >= maxAttempts) throw err;
      const key = String(authTarget.id || `${authTarget.username}@${authTarget.host}:${authTarget.port}`);
      const password = await input.requestPassword(authTarget, input.context || {}, input.signal);
      passwords.set(key, String(password || ''));
    }
  }
  throw new Error('ssh_authentication_failed');
}

function createSshTransportConnector(options: any = {}) {
  if (typeof options.resolveTarget !== 'function') throw new Error('ssh_target_resolver_required');
  if (typeof options.verifyHost !== 'function') throw new Error('ssh_host_verifier_required');
  return async (context: any = {}) => {
    const target = await options.resolveTarget(context.targetId, context);
    return await connectResolvedSshTarget(target, {
      context,
      signal: context.signal,
      verifyHost: (challenge, signal) => options.verifyHost({ ...challenge, connectionAttemptId: context.connectionAttemptId || '' }, signal),
      resolveCredentials: (resolvedTarget) => options.resolveCredentials?.(resolvedTarget, context) || resolvedTarget.credentials || {},
      keyboardInteractive: options.keyboardInteractive
        ? (challenge) => options.keyboardInteractive({ ...challenge, connectionAttemptId: context.connectionAttemptId || '' })
        : null,
      requestPassword: options.requestPassword,
      resolveJumpTarget: options.resolveJumpTarget
    });
  };
}

module.exports = {
  connectResolvedSshTarget,
  createSshTransportConnector
};
