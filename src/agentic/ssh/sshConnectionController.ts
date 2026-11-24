const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { utils } = require('ssh2');
const { createSshTargetResolver } = require('./sshTargetResolver');
const { parseSshQuickConnect } = require('./sshQuickConnect');
const { readProfiles, saveSshProfile, deleteSshProfile } = require('./sshProfileStore');
const { createSshKnownHostStore } = require('./sshKnownHostStore');
const { createSshAuthPromptBroker } = require('./sshAuthPromptBroker');
const { createRemoteWorkspaceSessionManager } = require('./remoteWorkspaceSessionManager');
const { createSshTransportConnector } = require('./sshTransportConnector');
const { createSshWorkspaceBackend } = require('./sshWorkspaceBackend');
const { ensureSshWorkspace, getSshWorkspace, deleteSshWorkspace } = require('./sshWorkspaceRegistry');
const { refreshWorkspaceMemoryContext } = require('../workspaceRegistry');

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;

function sftpCall(sftp, method, ...args) {
  return new Promise((resolve, reject) => {
    if (!sftp || typeof sftp[method] !== 'function') return reject(new Error(`sftp_method_unavailable:${method}`));
    sftp[method](...args, (err, value) => err ? reject(err) : resolve(value));
  });
}

function isDirectory(attrs: any = {}) {
  return (Number(attrs.mode || 0) & S_IFMT) === S_IFDIR;
}

function targetPublicProjection(target: any = {}) {
  return {
    id: String(target.id || ''),
    alias: String(target.alias || ''),
    label: String(target.label || target.alias || `${target.username}@${target.host}`),
    hostLabel: String(target.host || ''),
    username: String(target.username || ''),
    port: Number(target.port || 22),
    transport: String(target.transport?.kind || 'direct'),
    source: String(target.source || (target.alias ? 'ssh_config' : 'quick_connect')),
    unsupportedDirectives: Array.isArray(target.unsupportedDirectives) ? target.unsupportedDirectives : []
  };
}

function defaultIdentityFiles() {
  return ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((name) => path.join(os.homedir(), '.ssh', name));
}

function isEncryptedPrivateKey(value) {
  try {
    const parsed = utils.parseKey(value);
    const result = Array.isArray(parsed) ? parsed[0] : parsed;
    return result instanceof Error && /passphrase|encrypted/i.test(String(result.message || ''));
  } catch (err) {
    return /passphrase|encrypted/i.test(String(err?.message || err || ''));
  }
}

class SshConnectionController extends EventEmitter {
  dataRoot: string;
  targetResolver: any;
  knownHosts: any;
  authBroker: any;
  sessionManager: any;
  attempts: Map<string, any>;
  targetCache: Map<string, any>;
  trustChallenges: Map<string, any>;
  logs: any[];
  maxLogs: number;

  constructor(options: any = {}) {
    super();
    this.dataRoot = String(options.dataRoot || '').trim();
    if (!this.dataRoot) throw new Error('data_root_required');
    this.targetResolver = options.targetResolver || createSshTargetResolver(options.targetResolverOptions || {});
    this.knownHosts = options.knownHosts || createSshKnownHostStore(this.dataRoot);
    this.authBroker = options.authBroker || createSshAuthPromptBroker();
    this.sessionManager = options.sessionManager || createRemoteWorkspaceSessionManager();
    this.attempts = new Map();
    this.targetCache = new Map();
    this.trustChallenges = new Map();
    this.logs = [];
    this.maxLogs = Math.max(50, Math.min(1000, Number(options.maxLogs || 300)));
    this.authBroker.on('prompt', (event) => {
      this.log(event.connectionAttemptId, 'authentication', 'prompt', event.kind || 'interactive');
      this.emit('auth-prompt', event);
    });
    this.sessionManager.on('state', (event) => {
      this.log(event.workspaceId, 'connection_state', event.state, event.lastError || '');
      this.emit('state', event);
    });
  }

  log(scopeId, phase, status, code = '') {
    const normalizedCode = String(code || '').trim();
    const redactedCode = /^[A-Za-z0-9_.:-]{1,240}$/.test(normalizedCode)
      ? normalizedCode
      : normalizedCode.split(/[:\s]/)[0].replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 120) || 'ssh_error';
    this.logs.push({
      timestamp: new Date().toISOString(),
      scopeId: String(scopeId || ''),
      phase: String(phase || ''),
      status: String(status || ''),
      code: redactedCode
    });
    if (this.logs.length > this.maxLogs) this.logs.splice(0, this.logs.length - this.maxLogs);
  }

  refreshTargets() {
    const configTargets = this.targetResolver.refresh();
    const profiles = readProfiles(this.dataRoot).map(targetPublicProjection);
    for (const row of configTargets) {
      if (row.error) continue;
      const resolved = this.targetResolver.resolve(row.alias);
      resolved.source = 'ssh_config';
      this.targetCache.set(resolved.id, resolved);
    }
    for (const profile of readProfiles(this.dataRoot)) this.targetCache.set(profile.id, profile);
    return [...profiles, ...configTargets];
  }

  listTargets() {
    if (!this.targetCache.size) return this.refreshTargets();
    const configTargets = this.targetResolver.listTargets();
    return [...readProfiles(this.dataRoot).map(targetPublicProjection), ...configTargets];
  }

  resolveTarget(input: any = {}) {
    const targetId = String(input.targetId || input.target_id || '').trim();
    if (targetId) {
      const cached = this.targetCache.get(targetId) || readProfiles(this.dataRoot).find((row) => row.id === targetId) || this.targetResolver.resolveById(targetId);
      if (!cached) throw new Error('ssh_target_unknown');
      this.targetCache.set(cached.id, cached);
      cached.targetRef = cached.source === 'app_profile'
        ? { kind: 'profile', id: cached.id }
        : { kind: 'ssh_config', alias: cached.alias || cached.host };
      return cached;
    }
    const raw = String(input.quickConnect || input.quick_connect || input.target || '').trim();
    if (!raw) throw new Error('ssh_target_required');
    const target = this.targetResolver.resolve(parseSshQuickConnect(raw));
    target.source = target.alias === target.host && raw === target.alias ? 'ssh_config' : 'quick_connect';
    target.label = raw;
    target.targetRef = target.source === 'ssh_config'
      ? { kind: 'ssh_config', alias: target.alias }
      : { kind: 'quick_connect', value: raw };
    this.targetCache.set(target.id, target);
    return target;
  }

  resolveCachedTarget(targetId) {
    const id = String(targetId || '').trim();
    const target = this.targetCache.get(id) || readProfiles(this.dataRoot).find((row) => row.id === id) || this.targetResolver.resolveById(id);
    if (!target) throw new Error('ssh_target_unknown');
    this.targetCache.set(id, target);
    return target;
  }

  async requestSecret(connectionAttemptId, kind, prompts, details: any = {}, signal?: AbortSignal) {
    const answers: any = await this.authBroker.request({
      connectionAttemptId,
      kind,
      prompts,
      title: details.title || '',
      instructions: details.instructions || ''
    }, signal);
    return answers;
  }

  async resolveCredentials(target, context: any = {}) {
    const connectionAttemptId = String(context.connectionAttemptId || '').trim();
    const configuredIdentityFiles = Array.isArray(target.identityFiles) ? target.identityFiles : [];
    const candidates = target.identitiesOnly === true
      ? configuredIdentityFiles
      : [...configuredIdentityFiles, ...defaultIdentityFiles()];
    const keyPath = candidates.find((candidate) => {
      try {
        return fs.statSync(candidate).isFile();
      } catch {
        return false;
      }
    });
    const credentials: any = {};
    const agent = String(target.identityAgent || process.env.SSH_AUTH_SOCK || '').trim();
    if (target.identitiesOnly !== true && agent && agent.toLowerCase() !== 'none') credentials.agent = agent;
    if (keyPath) {
      credentials.privateKeyPath = keyPath;
      const privateKey = await fs.promises.readFile(keyPath);
      if (isEncryptedPrivateKey(privateKey)) {
        const answers = await this.requestSecret(connectionAttemptId, 'private_key_passphrase', [
          { text: `Passphrase for ${path.basename(keyPath)}`, echo: false }
        ], { title: 'SSH private key' }, context.signal);
        credentials.passphrase = String(answers[0] || '');
      }
    }
    return credentials;
  }

  async verifyHost(challenge: any = {}, signal?: AbortSignal) {
    const verification = this.knownHosts.verify(challenge);
    const attemptId = String(challenge.connectionAttemptId || '').trim();
    const attempt = this.attempts.get(attemptId);
    if (attempt) attempt.hostFingerprint = verification.fingerprint;
    if (verification.status === 'match') {
      this.log(attemptId, 'host_verification', 'matched', verification.keyType);
      return true;
    }
    this.log(attemptId, 'host_verification', 'prompt', verification.status);
    const challengeId = `ssh_host_${crypto.randomBytes(12).toString('hex')}`;
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener?.('abort', onAbort);
        this.trustChallenges.delete(challengeId);
        fn(value);
      };
      const onAbort = () => finish(reject, new Error('ssh_host_verification_cancelled'));
      signal?.addEventListener?.('abort', onAbort, { once: true });
      this.trustChallenges.set(challengeId, {
        challengeId,
        connectionAttemptId: attemptId,
        verification,
        resolve: (input) => {
          if (input.trusted !== true) {
            this.log(attemptId, 'host_verification', 'rejected', verification.status);
            return finish(resolve, false);
          }
          if (verification.status === 'mismatch' && input.replace !== true) {
            return finish(reject, new Error('ssh_host_key_mismatch'));
          }
          this.knownHosts.trust({ ...verification, replace: input.replace === true });
          this.log(attemptId, 'host_verification', verification.status === 'mismatch' ? 'replaced' : 'trusted', verification.keyType);
          finish(resolve, true);
        },
        reject: (err) => finish(reject, err)
      });
      this.emit('host-verification', {
        challengeId,
        connectionAttemptId: attemptId,
        status: verification.status,
        host: verification.host,
        port: verification.port,
        keyType: verification.keyType,
        fingerprint: verification.fingerprint,
        trustedFingerprints: verification.trustedFingerprints || []
      });
    });
  }

  connectorFor(target, connectionAttemptId) {
    const credentialCache = new Map();
    const credentialsFor = (resolvedTarget, context) => {
      const key = String(resolvedTarget.id || `${resolvedTarget.username}@${resolvedTarget.host}:${resolvedTarget.port}`);
      if (!credentialCache.has(key)) {
        credentialCache.set(key, this.resolveCredentials(resolvedTarget, { ...context, connectionAttemptId }));
      }
      return credentialCache.get(key);
    };
    const baseConnector = createSshTransportConnector({
      resolveTarget: async () => target,
      resolveJumpTarget: async (hop) => this.targetResolver.resolve(String(hop || '').replace(/^ssh:\/\//, '')),
      verifyHost: (challenge, signal) => this.verifyHost({ ...challenge, connectionAttemptId }, signal),
      resolveCredentials: credentialsFor,
      keyboardInteractive: target.kbdInteractiveAuthentication === false ? null : async (challenge) => {
        return await this.requestSecret(connectionAttemptId, 'keyboard_interactive', challenge.prompts, challenge, challenge.signal);
      },
      requestPassword: async (resolvedTarget, context, signal) => {
        if (resolvedTarget.passwordAuthentication === false) throw new Error('ssh_password_authentication_disabled');
        const answers = await this.requestSecret(connectionAttemptId, 'password', [
          { text: `Password for ${resolvedTarget.username}@${resolvedTarget.host}`, echo: false }
        ], { title: 'SSH password' }, signal || context.signal);
        return String(answers[0] || '');
      }
    });
    return async (context: any = {}) => await baseConnector({ ...context, connectionAttemptId });
  }

  async connect(input: any = {}) {
    const target = this.resolveTarget(input);
    const connectionAttemptId = `ssh_attempt_${crypto.randomBytes(12).toString('hex')}`;
    const controller = new AbortController();
    const session = this.sessionManager.open({
      workspaceId: connectionAttemptId,
      targetId: target.id,
      connector: this.connectorFor(target, connectionAttemptId)
    });
    const attempt: any = { connectionAttemptId, target, controller, session, hostFingerprint: '', createdAt: new Date().toISOString() };
    this.attempts.set(connectionAttemptId, attempt);
    this.log(connectionAttemptId, 'config', 'resolved', target.transport?.kind || 'direct');
    this.log(connectionAttemptId, 'transport', 'started', target.transport?.kind || 'direct');
    try {
      await session.ensureConnected(controller.signal);
      this.log(connectionAttemptId, 'transport', 'connected', target.transport?.kind || 'direct');
      const home = await session.withSftp((sftp) => sftpCall(sftp, 'realpath', '.'), controller.signal, { readOnly: true });
      attempt.home = String(home || '/');
      this.log(connectionAttemptId, 'sftp', 'ready');
      return {
        ok: true,
        connectionAttemptId,
        target: targetPublicProjection(target),
        home: attempt.home,
        state: session.snapshot()
      };
    } catch (err) {
      this.log(connectionAttemptId, 'connect', 'failed', err?.code || err?.message || 'ssh_connection_failed');
      await this.cancel(connectionAttemptId, 'ssh_connection_failed');
      throw err;
    }
  }

  async cancel(connectionAttemptId, reason = 'user') {
    const id = String(connectionAttemptId || '').trim();
    const attempt = this.attempts.get(id);
    if (!attempt) return false;
    attempt.controller.abort(reason);
    this.authBroker.cancelAttempt(id, reason);
    for (const challenge of [...this.trustChallenges.values()]) {
      if (challenge.connectionAttemptId === id) challenge.reject(new Error(reason));
    }
    await this.sessionManager.disconnect(id, 'user');
    this.attempts.delete(id);
    this.log(id, 'connect', 'cancelled', reason);
    return true;
  }

  respondAuth(input: any = {}) {
    return this.authBroker.respond(input);
  }

  trustHost(input: any = {}) {
    const challenge = this.trustChallenges.get(String(input.challengeId || '').trim());
    if (!challenge) throw new Error('ssh_host_challenge_unknown');
    if (String(input.connectionAttemptId || '').trim() !== challenge.connectionAttemptId) throw new Error('ssh_host_challenge_owner_mismatch');
    challenge.resolve({ trusted: input.trusted === true, replace: input.replace === true });
    return true;
  }

  async listDirectory(input: any = {}) {
    const attemptId = String(input.connectionAttemptId || '').trim();
    const attempt = this.attempts.get(attemptId);
    if (!attempt) throw new Error('ssh_connection_attempt_unknown');
    const requested = String(input.path || attempt.home || '.').trim() || '.';
    const requestId = String(input.requestId || input.request_id || crypto.randomBytes(6).toString('hex'));
    return await attempt.session.withSftp(async (sftp) => {
      const canonical = path.posix.normalize(String(await sftpCall(sftp, 'realpath', requested)));
      const attrs: any = await sftpCall(sftp, 'stat', canonical);
      if (!isDirectory(attrs)) throw new Error('workspace_not_directory');
      const entries: any[] = await sftpCall(sftp, 'readdir', canonical) as any[];
      const filter = String(input.filter || '').trim().toLowerCase();
      const showHidden = input.showHidden === true || input.show_hidden === true;
      const directories = entries
        .filter((entry) => isDirectory(entry.attrs || {}))
        .filter((entry) => showHidden || !String(entry.filename || '').startsWith('.'))
        .filter((entry) => !filter || String(entry.filename || '').toLowerCase().includes(filter))
        .slice(0, 1000)
        .map((entry) => ({
          name: String(entry.filename || ''),
          path: path.posix.join(canonical, String(entry.filename || '')),
          type: 'directory'
        }));
      return {
        ok: true,
        requestId,
        connectionAttemptId: attemptId,
        path: canonical,
        parent: canonical === '/' ? '' : path.posix.dirname(canonical),
        entries: directories,
        truncated: entries.length > directories.length
      };
    }, attempt.controller.signal, { readOnly: true });
  }

  async openWorkspace(input: any = {}) {
    const attemptId = String(input.connectionAttemptId || '').trim();
    const attempt = this.attempts.get(attemptId);
    if (!attempt) throw new Error('ssh_connection_attempt_unknown');
    const requested = String(input.path || '').trim();
    if (!path.posix.isAbsolute(requested)) throw new Error('ssh_workspace_root_invalid');
    const canonicalRoot: any = await attempt.session.withSftp(async (sftp) => {
      const canonical = path.posix.normalize(String(await sftpCall(sftp, 'realpath', requested)));
      const attrs: any = await sftpCall(sftp, 'stat', canonical);
      if (!isDirectory(attrs)) throw new Error('workspace_not_directory');
      return canonical;
    }, attempt.controller.signal, { readOnly: true });
    const workspace = ensureSshWorkspace(this.dataRoot, {
      targetId: attempt.target.id,
      targetRef: attempt.target.targetRef || null,
      targetLabel: attempt.target.alias || attempt.target.label || `${attempt.target.username}@${attempt.target.host}`,
      hostFingerprint: attempt.hostFingerprint,
      canonicalRoot,
      displayName: path.posix.basename(canonicalRoot) || canonicalRoot,
      rootLabel: `${attempt.target.alias || attempt.target.host}:${canonicalRoot}`
    });
    const session = this.sessionManager.adopt(attemptId, workspace.id);
    for (const row of this.logs) {
      if (row.scopeId === attemptId) row.scopeId = workspace.id;
    }
    attempt.controller = new AbortController();
    this.attempts.delete(attemptId);
    this.log(workspace.id, 'workspace', 'opened');
    return { workspace, session: session.snapshot() };
  }

  resolveWorkspaceTarget(workspace) {
    try {
      return this.resolveCachedTarget(workspace.targetId);
    } catch (err) {
      const ref = workspace.targetRef && typeof workspace.targetRef === 'object' ? workspace.targetRef : {};
      let target;
      if (ref.kind === 'quick_connect') target = this.resolveTarget({ quickConnect: ref.value });
      else if (ref.kind === 'ssh_config') target = this.targetResolver.resolve(ref.alias);
      else throw err;
      this.targetCache.set(workspace.targetId, target);
      return target;
    }
  }

  getOrCreateWorkspaceSession(workspaceId) {
    const workspace = getSshWorkspace(this.dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    let session = this.sessionManager.get(workspace.id);
    if (!session) {
      const target = this.resolveWorkspaceTarget(workspace);
      session = this.sessionManager.open({
        workspaceId: workspace.id,
        targetId: target.id,
        connector: this.connectorFor(target, workspace.id)
      });
    }
    return session;
  }

  async ensureWorkspaceSession(workspaceId, signal?: AbortSignal) {
    const session = this.getOrCreateWorkspaceSession(workspaceId);
    await session.ensureConnected(signal);
    return session;
  }

  async createWorkspaceBackend(workspace, signal?: AbortSignal, options: any = {}) {
    const session = options.requireConnected === true
      ? this.sessionManager.get(workspace.id)
      : await this.ensureWorkspaceSession(workspace.id, signal);
    if (!session || session.state !== 'connected') throw new Error('ssh_workspace_not_connected');
    const backend = createSshWorkspaceBackend({
      workspaceId: workspace.id,
      canonicalRoot: workspace.canonicalRoot,
      rootLabel: workspace.rootLabel,
      policy: workspace.policy,
      currentPolicy: () => refreshWorkspaceMemoryContext(this.dataRoot, {
        workspaceId: workspace.id, workspaceRoot: workspace.canonicalRoot, kind: 'ssh'
      }).policy,
      session
    });
    await backend.ensureReady(signal);
    return backend;
  }

  async reconnect(workspaceId, signal?: AbortSignal) {
    const session = this.getOrCreateWorkspaceSession(workspaceId);
    await session.reconnect({ signal });
    return session.snapshot();
  }

  async disconnect(workspaceId) {
    const id = String(workspaceId || '').trim();
    this.authBroker.cancelAttempt(id, 'ssh_workspace_disconnected');
    for (const challenge of [...this.trustChallenges.values()]) {
      if (challenge.connectionAttemptId === id) challenge.reject(new Error('ssh_workspace_disconnected'));
    }
    return await this.sessionManager.disconnect(workspaceId, 'user');
  }

  async removeWorkspace(workspaceId) {
    await this.disconnect(workspaceId);
    return deleteSshWorkspace(this.dataRoot, workspaceId);
  }

  status(workspaceId) {
    return this.sessionManager.get(workspaceId)?.snapshot() || {
      workspaceId: String(workspaceId || ''),
      state: 'disconnected',
      generation: 0,
      activeOperations: 0,
      queuedOperations: 0
    };
  }

  connectionLog(scopeId = '') {
    const scope = String(scopeId || '').trim();
    return this.logs.filter((row) => !scope || row.scopeId === scope).slice(-200);
  }

  saveProfile(input) {
    const profile = saveSshProfile(this.dataRoot, input);
    this.targetCache.set(profile.id, profile);
    return targetPublicProjection(profile);
  }

  deleteProfile(profileId) {
    this.targetCache.delete(String(profileId || ''));
    return deleteSshProfile(this.dataRoot, profileId);
  }

  async shutdown() {
    for (const attempt of this.attempts.values()) attempt.controller.abort('app_shutdown');
    this.authBroker.close();
    for (const challenge of [...this.trustChallenges.values()]) challenge.reject(new Error('app_shutdown'));
    this.attempts.clear();
    await this.sessionManager.shutdown();
  }
}

function createSshConnectionController(options: any = {}) {
  return new SshConnectionController(options);
}

module.exports = {
  targetPublicProjection,
  SshConnectionController,
  createSshConnectionController
};
