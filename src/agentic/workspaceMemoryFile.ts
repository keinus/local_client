const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { estimateTextTokens } = require('../contextWindow/tokenEstimation');
const { isPathAllowedByPolicy, normalizeWorkspacePolicy, workspacePolicyPath } = require('./workspacePolicy');
const { assertRemotePolicy } = require('./ssh/sshWorkspaceBackend');

const NAME = 'memory.md';
const MAX_BYTES = 64 * 1024;
const START = '<!-- agentic-memory:start -->';
const END = '<!-- agentic-memory:end -->';
const TITLE = '# 프로젝트 메모리';
const DECISIONS = '## 확정한 결정';
const NEXT = '## 확인한 상태와 다음 작업';
const STAGED_NAME = /^\.memory\.md\.agentic-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;
const runFile = promisify(execFile);

function failure(code: string) {
  return Object.assign(new Error(code), { code });
}

function withinSize(size: number) {
  if (size > MAX_BYTES) throw failure('workspace_memory_too_large');
}

function splitWorkspaceMemory(text: string) {
  withinSize(Buffer.byteLength(text));
  const markers = [...text.matchAll(/agentic-memory\s*:\s*(?:start|end)\b/gi)];
  if (!markers.length) return { before: text, managed: null, after: '' };
  if (markers.length !== 2) throw failure('workspace_memory_markers_invalid');
  const [open, close] = markers.map(match => match.index - '<!-- '.length);
  for (const [index, marker] of [[open, START], [close, END]] as const) {
    const preceding = text.slice(text.lastIndexOf('\n', index) + 1, index);
    const following = text.slice(index + marker.length).split(/[\r\n]/, 1)[0];
    if (index < 0 || !text.startsWith(marker, index) || preceding.trim() || following.trim()) {
      throw failure('workspace_memory_markers_invalid');
    }
  }
  return { before: text.slice(0, open), managed: text.slice(open + START.length, close), after: text.slice(close + END.length) };
}

function sanitize(text: string, knownToken?: string): string {
  // The summarizer also consumes splitWorkspaceMemory when it builds its bounded prompt.
  return require('./workspaceMemorySummary').sanitizeWorkspaceMemoryText(text, knownToken);
}

function renderWorkspaceMemory(text: string, update: { decisions: string[], nextSteps: string[] }) {
  const parts = splitWorkspaceMemory(text);
  const eol = text.match(/\r\n|\n/)?.[0] || '\n';
  const seen = new Set<string>();
  const section = (heading: string, items: string[]) => {
    const lines = [];
    for (const item of items) {
      if (typeof item !== 'string' || /[\r\n]|<!--|-->|<\/?workspace_memory\b/i.test(item)) {
        throw failure('workspace_memory_invalid_item');
      }
      const value = sanitize(item).trim();
      if (!value || seen.has(value)) continue;
      if (value.length > 360 || lines.length >= 12) throw failure('workspace_memory_invalid_item');
      seen.add(value);
      lines.push('- ' + value);
    }
    return [heading, ...lines].join(eol);
  };
  const body = [section(DECISIONS, update.decisions), section(NEXT, update.nextSteps)].join(eol + eol);
  if (!seen.size && parts.managed === null) return text;
  const block = [START, body, END].join(eol);
  let result;
  if (parts.managed !== null) result = parts.before + block + parts.after;
  else {
    const prefix = text || TITLE;
    const gap = prefix.endsWith(eol + eol) ? '' : prefix.endsWith(eol) ? eol : eol + eol;
    result = prefix + gap + block + eol;
  }
  withinSize(Buffer.byteLength(result));
  return result;
}

function workspaceMemoryInput(text: string, { maxChars = 12000, maxTokens = 600, knownToken = '' } = {}) {
  if (!text || !(maxChars > 0) || !(maxTokens > 0)) return '';
  withinSize(Buffer.byteLength(text));
  let parts;
  try { parts = splitWorkspaceMemory(text); }
  catch (error) {
    if (error.code !== 'workspace_memory_markers_invalid') throw error;
    parts = { before: text, managed: '', after: '' };
  }
  const lines = (value: string) => sanitize(value, knownToken).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const manual = lines(parts.before + '\n' + parts.after).filter(line => line !== TITLE);
  const decisions: string[] = [];
  const nextSteps: string[] = [];
  let group = manual;
  for (const line of lines(parts.managed || '')) {
    if (line === DECISIONS) group = decisions;
    else if (line === NEXT) group = nextSteps;
    else group.push(line);
  }
  const groups = [[DECISIONS, decisions.reverse()], [NEXT, nextSteps.reverse()], ['', manual]] as const;
  const active = groups.filter(([, entries]) => entries.length);
  const selected: string[][] = active.map(() => []);
  const seen = new Set<string>();
  const serialize = () => JSON.stringify({ workspace_memory: active.map(([heading], i) => {
    const entries = selected[i];
    if (!entries.length) return '';
    return heading ? [heading, ...entries.slice().reverse()].join('\n') : entries.join('\n');
  }).filter(Boolean).join('\n\n') });
  const tokens = Math.min(600, maxTokens);
  let encoded = '';
  function include(line: string, i: number) {
    if (seen.has(line) || line.length > maxChars - encoded.length) return false;
    selected[i].push(line);
    const candidate = serialize();
    if (candidate.length > maxChars || estimateTextTokens(candidate) > tokens) {
      selected[i].pop();
      return false;
    }
    seen.add(line);
    encoded = candidate;
    return true;
  }
  // Reserve a complete item for each source before spending the remaining budget.
  active.forEach(([, entries], i) => {
    entries.some(line => line.length <= maxChars / active.length
      && estimateTextTokens(line) <= tokens / active.length && include(line, i));
  });
  const longest = Math.max(0, ...active.map(([, entries]) => entries.length));
  for (let index = 0; index < longest; index++) {
    active.forEach(([, entries], i) => { if (index < entries.length) include(entries[index], i); });
  }
  // A single long paragraph can exceed the entire budget. Clip only sanitized
  // text, on code point boundaries, and count the heading and JSON escaping.
  active.forEach(([, entries], i) => {
    const line = entries.find(value => !seen.has(value) && (!selected[i].length
      || value.length > maxChars || estimateTextTokens(value) > tokens));
    if (!line) return;
    const chars = Array.from(line);
    let low = 0;
    let high = Math.min(chars.length - 1, maxChars);
    const prefix = n => chars.slice(0, n).join('') + '…';
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      selected[i].push(prefix(mid));
      const candidate = serialize();
      selected[i].pop();
      if (candidate.length <= maxChars && estimateTextTokens(candidate) <= tokens) low = mid;
      else high = mid - 1;
    }
    if (low) include(prefix(low), i);
  });
  return encoded;
}

function inside(root: string, file: string) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function localTarget(context, operation: 'read' | 'write') {
  const root = context.workspaceRoot;
  if (!root || !path.isAbsolute(root) || path.relative(root, fs.realpathSync(root))) throw failure('path_not_allowed');
  const target = path.join(root, NAME);
  const policies = [normalizeWorkspacePolicy(context.policy)];
  const policyFile = workspacePolicyPath(root);
  try {
    const canonical = fs.realpathSync(policyFile);
    if (!inside(root, canonical)) throw failure('path_not_allowed');
    const raw = JSON.parse(fs.readFileSync(canonical, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw failure('path_not_allowed');
    policies.push(normalizeWorkspacePolicy(raw));
  } catch (error) {
    if (error.code !== 'ENOENT' || context.requireWorkspacePolicyFile) throw failure('path_not_allowed');
  }
  if (!policies.every(policy => isPathAllowedByPolicy(root, target, policy, operation))) throw failure('path_not_allowed');
  const mode = policies.some(policy => policy.writeMode === 'ask') ? 'ask' : 'allow';
  const entry = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!entry) return { target, stat: null, mode, orphan: null };
  const names = fs.readdirSync(root);
  if (!names.includes(NAME)) throw failure('workspace_memory_filename_case');
  if (entry.isSymbolicLink() && policies.some(policy => !policy.allowSymlinks)) throw failure('path_not_allowed');
  const canonical = fs.realpathSync(target);
  if (!inside(root, canonical)) throw failure('path_not_allowed');
  if (entry.isSymbolicLink() && !policies.every(policy => isPathAllowedByPolicy(root, canonical, policy, operation))) {
    throw failure('path_not_allowed');
  }
  const stat = fs.statSync(canonical);
  if (!stat.isFile()) throw failure('path_not_allowed');
  // A crash between link and unlink leaves both names in this directory. Account for every link.
  const orphan = stat.nlink === 2 && !entry.isSymbolicLink()
    ? names.filter(name => STAGED_NAME.test(name)).map(name => path.join(root, name)).find(file => stagedAlias(stat, file))
    : null;
  if (stat.nlink !== 1 && !orphan) throw failure('path_not_allowed');
  withinSize(stat.size);
  if (operation === 'write') {
    if (!(stat.mode & 0o222)) throw failure('path_not_allowed');
    try { fs.accessSync(canonical, fs.constants.W_OK); } catch { throw failure('path_not_allowed'); }
  }
  return { target: canonical, stat, mode, orphan };
}

function snapshot(buffer: Buffer | null) {
  if (buffer === null) return { exists: false, hash: null, text: '' };
  withinSize(buffer.length);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer); }
  catch { throw failure('workspace_memory_invalid_utf8'); }
  return { exists: true, hash: crypto.createHash('sha256').update(buffer).digest('hex'), text };
}

function sameFile(a, b) {
  return a && b && a.dev === b.dev && a.ino === b.ino;
}

function stagedAlias(stat, file: string) {
  const alias = fs.lstatSync(file, { throwIfNoEntry: false });
  return alias?.isFile() && alias.nlink === 2 && sameFile(stat, alias);
}

function readLocal(target) {
  if (!target.stat) return snapshot(null);
  const fd = fs.openSync(target.target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!sameFile(stat, target.stat) || !stat.isFile()) throw failure('stale_file');
    if (stat.nlink !== 1 && !(stat.nlink === 2 && target.orphan && stagedAlias(stat, target.orphan))) throw failure('path_not_allowed');
    withinSize(stat.size);
    const bytes = Buffer.allocUnsafe(MAX_BYTES + 1);
    let count = 0;
    while (count < bytes.length) {
      const read = fs.readSync(fd, bytes, count, bytes.length - count, null);
      if (!read) break;
      count += read;
    }
    return snapshot(bytes.subarray(0, count));
  } finally { fs.closeSync(fd); }
}

function remotePolicy(context, operation, canonical?: string) {
  const backend = context.backend;
  if (!backend || (backend.workspaceId && backend.workspaceId !== context.workspaceId)) throw failure('ssh_workspace_backend_unavailable');
  const root = backend.canonicalRoot || backend.root || context.workspaceRoot;
  if (!root || (context.workspaceRoot && root !== context.workspaceRoot)) throw failure('path_not_allowed');
  if (canonical) {
    const relative = path.posix.relative(root, canonical);
    if (!path.posix.isAbsolute(canonical) || relative === '..' || relative.startsWith('../')) throw failure('path_not_allowed');
  }
  const policies = [context.policy, backend.policy, backend.currentPolicy?.()].filter(Boolean);
  let mode: 'allow' | 'ask' = policies.length ? 'allow' : 'ask';
  for (const input of policies) {
    let policy;
    try {
      policy = assertRemotePolicy(root, NAME, input, operation);
      if (!policy.readRoots.length) throw failure('path_not_allowed');
      if (canonical) assertRemotePolicy(root, path.posix.relative(root, canonical), input, operation);
    } catch { throw failure('path_not_allowed'); }
    if ((operation === 'execute' ? policy.executeMode : policy.writeMode) === 'ask') mode = 'ask';
    if (canonical && canonical !== path.posix.join(root, NAME) && !policy.allowSymlinks) throw failure('path_not_allowed');
  }
  return mode;
}

function assertSharedAclAccess(context, canonical) {
  try { if (remotePolicy(context, 'execute', canonical) === 'allow') return; } catch {}
  throw failure('workspace_memory_acl_unavailable');
}

function remoteTargetMode(context, operation, resolved) {
  const canonical = resolved.canonicalPath || resolved.absolutePath;
  const mode = remotePolicy(context, operation, canonical);
  if (operation === 'write' && (resolved.attrs?.mode & 0o077)) assertSharedAclAccess(context, canonical);
  return mode;
}

function isMissing(error) {
  return ['ENOENT', '2'].includes(String(error?.code)) || /^no such file(?: or directory)?$/i.test(error?.message);
}

function normalizeRemoteError(error) {
  if (error?.code === 3) return failure('path_not_allowed');
  const message = String(error?.message || '');
  if (/^(path_not_allowed|workspace_path_escape|workspace_symlink_not_allowed)/.test(message)) return failure('path_not_allowed');
  if (message === 'stale_file') return failure('stale_file');
  return error;
}

async function remoteTarget(context, operation, signal?: AbortSignal) {
  remotePolicy(context, operation);
  try {
    const resolved = await context.backend.resolvePath(NAME, operation, { allowMissing: true, regularFile: true, maxBytes: MAX_BYTES, signal });
    return remoteTargetMode(context, operation, resolved);
  } catch (error) { throw normalizeRemoteError(error); }
}

async function readWorkspaceMemory(context, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (context.kind !== 'ssh') return readLocalWorkspaceMemory(context);
  await remoteTarget(context, 'read', signal);
  try {
    const buffer = await context.backend.readFile(NAME, { maxBytes: MAX_BYTES, regularFile: true, signal });
    signal?.throwIfAborted();
    remotePolicy(context, 'read');
    return snapshot(Buffer.from(buffer));
  } catch (error) {
    signal?.throwIfAborted();
    if (isMissing(error)) return snapshot(null);
    throw normalizeRemoteError(error);
  }
}

function readLocalWorkspaceMemory(context) {
  if (context.kind === 'ssh') throw failure('path_not_allowed');
  return readLocal(localTarget(context, 'read'));
}

async function assertWorkspaceMemoryWritable(context, signal?: AbortSignal): Promise<'ask' | 'allow'> {
  signal?.throwIfAborted();
  if (context.kind === 'ssh') return remoteTarget(context, 'write', signal);
  return localTarget(context, 'write').mode as 'ask' | 'allow';
}

function checkGrant(mode: string, context) {
  if (mode === 'ask' && context.memoryWriteApproved !== true) throw failure('workspace_memory_approval_required');
}

function checkSnapshot(before, fresh) {
  if (before.exists !== fresh.exists || before.hash !== fresh.hash) throw failure('stale_file');
}

function windowsPowerShell() {
  return path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function publishNewMemory(temp: string, target: string, signal?: AbortSignal) {
  try {
    fs.linkSync(temp, target);
    return;
  } catch (error) {
    if (error.code === 'EEXIST') throw failure('stale_file');
    if (process.platform !== 'win32' || !['EPERM', 'ENOTSUP', 'ENOSYS'].includes(error.code)) throw error;
  }
  // File.Move within the same directory fails if another writer created memory.md.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'try { [IO.File]::Move($env:AGENTIC_MEMORY_TEMP, $env:AGENTIC_MEMORY_TARGET) }',
    'catch { if ([IO.File]::Exists($env:AGENTIC_MEMORY_TARGET)) { exit 17 }; throw }'
  ].join('\n');
  try {
    await runFile(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, signal, env: { ...process.env, AGENTIC_MEMORY_TEMP: temp, AGENTIC_MEMORY_TARGET: target }
    });
  } catch (error) {
    if (error.code === 17) throw failure('stale_file');
    throw error;
  }
}

async function copyLocalPermissions(source: string, temp: string, signal?: AbortSignal) {
  if (process.platform === 'win32') {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$sections = [Security.AccessControl.AccessControlSections]'Access,Owner,Group'",
      '$acl = [IO.File]::GetAccessControl($env:AGENTIC_MEMORY_SOURCE, $sections).GetSecurityDescriptorSddlForm($sections)',
      '$tempAcl = [IO.File]::GetAccessControl($env:AGENTIC_MEMORY_TEMP, $sections)',
      'if ($tempAcl.GetSecurityDescriptorSddlForm($sections) -cne $acl) {',
      '  $tempAcl.SetSecurityDescriptorSddlForm($acl, $sections)',
      '  [IO.File]::SetAccessControl($env:AGENTIC_MEMORY_TEMP, $tempAcl)',
      '}',
      "if ([IO.File]::GetAccessControl($env:AGENTIC_MEMORY_TEMP, $sections).GetSecurityDescriptorSddlForm($sections) -cne $acl) { throw 'workspace_memory_permissions_changed' }"
    ].join('\n');
    await runFile(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, signal, env: { ...process.env, AGENTIC_MEMORY_SOURCE: source, AGENTIC_MEMORY_TEMP: temp }
    });
  } else if (process.platform === 'linux') {
    // Preserve extended ACLs as well as owner, group and mode without copying any bytes.
    await runFile('cp', ['--attributes-only', '--preserve=mode,ownership', '--', source, temp], { signal });
  } else {
    await runFile('cp', ['-p', source, temp], { signal });
  }
}

async function writeWorkspaceMemory(context, before, nextText: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  withinSize(Buffer.byteLength(nextText));
  // A malformed control block must never be repaired implicitly, even by a direct caller.
  splitWorkspaceMemory(before.text);
  splitWorkspaceMemory(nextText);
  const buffer = Buffer.from(nextText, 'utf8');
  if (context.kind === 'ssh') {
    checkGrant(await remoteTarget(context, 'write', signal), context);
    try {
      await context.backend.writeFileAtomic(NAME, buffer, {
        signal, expectedExists: before.exists, expectedHash: before.hash || '', mode: 0o600, maxBytes: MAX_BYTES,
        preserveMode: true, beforeCommit: (target, publish) => {
          const policyModeFor = fresh => remoteTargetMode(fresh, 'write', target);
          const mode = policyModeFor(context);
          checkGrant(mode, context);
          if (publish) context.beforeMemoryCommit?.(mode, policyModeFor);
        },
        assertAclAccess: target => assertSharedAclAccess(context, target.canonicalPath)
      });
    } catch (error) { throw normalizeRemoteError(error); }
    return;
  }
  const original = localTarget(context, 'write');
  checkGrant(original.mode, context);
  checkSnapshot(before, readLocal(original));
  const temp = path.join(path.dirname(original.target), '.memory.md.agentic-' + crypto.randomUUID() + '.tmp');
  const fd = fs.openSync(temp, 'wx', 0o600);
  const owned = fs.fstatSync(fd);
  let closed = false;
  try {
    if (original.stat) await copyLocalPermissions(original.target, temp, signal);
    signal?.throwIfAborted();
    fs.writeFileSync(fd, buffer);
    fs.ftruncateSync(fd, buffer.length);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    closed = true;
    const current = localTarget(context, 'write');
    checkGrant(current.mode, context);
    if (original.target !== current.target || (original.stat && (!sameFile(original.stat, current.stat)
      || original.stat.ctimeMs !== current.stat.ctimeMs))) throw failure('stale_file');
    checkSnapshot(before, readLocal(current));
    if (!sameFile(owned, fs.lstatSync(temp, { throwIfNoEntry: false }))) throw failure('stale_file');
    signal?.throwIfAborted();
    context.beforeMemoryCommit?.(current.mode, fresh => {
      const resolved = localTarget(fresh, 'write');
      if (resolved.target !== current.target) throw failure('stale_file');
      return resolved.mode;
    });
    if (before.exists) {
      fs.renameSync(temp, current.target);
      if (current.orphan && sameFile(current.stat, fs.lstatSync(current.orphan, { throwIfNoEntry: false }))) {
        fs.unlinkSync(current.orphan);
      }
    } else await publishNewMemory(temp, current.target, signal);
  } finally {
    if (!closed) fs.closeSync(fd);
    if (sameFile(owned, fs.lstatSync(temp, { throwIfNoEntry: false }))) fs.unlinkSync(temp);
  }
}

module.exports = { splitWorkspaceMemory, renderWorkspaceMemory, workspaceMemoryInput, readLocalWorkspaceMemory, readWorkspaceMemory,
  writeWorkspaceMemory, assertWorkspaceMemoryWritable };
