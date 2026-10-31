/* eslint-disable no-console */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createSshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
const { isWorkspaceBackend } = require('../src/agentic/workspaceBackend');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { loadProjectContextFromBackend } = require('../src/agentic/projectContext');
const { buildAgenticSystemPrompt } = require('../src/agentic/promptBuilder');

const posix = path.posix;
const DIR = 0o040755;
const FILE = 0o100644;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function missing() {
  const err: any = new Error('No such file');
  err.code = 2;
  return err;
}

function fakeRemote() {
  const nodes = new Map([
    ['/srv', { type: 'dir', mode: DIR }],
    ['/srv/project', { type: 'dir', mode: DIR }],
    ['/srv/project/AGENTS.md', { type: 'file', mode: FILE, content: Buffer.from('Use remote Linux tools only.\n') }],
    ['/srv/project/src', { type: 'dir', mode: DIR }],
    ['/srv/project/src/note.txt', { type: 'file', mode: FILE, content: Buffer.from('remote backend sentinel\n') }]
  ]);
  const attrs = (node) => ({ mode: node.mode, size: node.content?.length || 0, mtime: 1 });
  const sftp: any = {
    realpath(file, callback) {
      const normalized = posix.normalize(file);
      nodes.has(normalized) ? callback(null, normalized) : callback(missing());
    },
    stat(file, callback) {
      const node = nodes.get(posix.normalize(file));
      node ? callback(null, attrs(node)) : callback(missing());
    },
    lstat(file, callback) {
      this.stat(file, callback);
    },
    readdir(directory, callback) {
      const root = posix.normalize(directory);
      const rows = [];
      for (const [file, node] of nodes) {
        if (posix.dirname(file) !== root || file === root) continue;
        rows.push({ filename: posix.basename(file), attrs: attrs(node) });
      }
      callback(null, rows);
    },
    readFile(file, callback) {
      const node = nodes.get(posix.normalize(file));
      node?.type === 'file' ? callback(null, Buffer.from(node.content)) : callback(missing());
    },
    writeFile(file, content, options, callback) {
      nodes.set(posix.normalize(file), { type: 'file', mode: FILE, content: Buffer.from(content) });
      callback(null);
    },
    mkdir(directory, options, callback) {
      nodes.set(posix.normalize(directory), { type: 'dir', mode: DIR });
      callback(null);
    },
    rename(from, to, callback) {
      const node = nodes.get(posix.normalize(from));
      if (!node) return callback(missing());
      nodes.set(posix.normalize(to), node);
      nodes.delete(posix.normalize(from));
      callback(null);
    },
    unlink(file, callback) {
      nodes.delete(posix.normalize(file)) ? callback(null) : callback(missing());
    }
  };
  const session = {
    ensureConnected: async () => undefined,
    withSftp: async (operation) => await operation(sftp),
    exec: async (input) => {
      if (input.command.includes('command -v rg')) {
        return { ok: true, exitCode: 0, stdout: 'src/note.txt:1:1:remote backend sentinel\n', stderr: '' };
      }
      if (input.command.includes("git '\"'\"'rev-parse'\"'\"' '\"'\"'--show-toplevel'\"'\"'")) {
        return { ok: true, exitCode: 0, stdout: '/srv/project\n', stderr: '' };
      }
      if (input.command.includes("git '\"'\"'branch'\"'\"' '\"'\"'--show-current'\"'\"'")) {
        return { ok: true, exitCode: 0, stdout: 'main\n', stderr: '' };
      }
      if (input.command.includes("git '\"'\"'status'\"'\"'")) {
        return { ok: true, exitCode: 0, stdout: '## main\0 M src/note.txt\0 M src/한글 파일.txt\0', stderr: '' };
      }
      return { ok: true, exitCode: 0, stdout: input.command, stderr: '' };
    }
  };
  return { nodes, session, sftp };
}

async function verifySshSkills(dataRoot, backend, projectContext) {
  const fixtures = [
    ['agentic/skills/ssh-installed-skill/SKILL.md', '# SSH Installed Skill\n\nInstalled user skill sentinel.'],
    ['agentic/skill-packs/superpowers/skills/systematic-debugging/SKILL.md', '# Systematic Debugging\n\nInstalled pack skill sentinel.'],
    ['agentic/skill-packs/superpowers/skills/systematic-debugging/references/guide.md', 'Installed pack reference sentinel.'],
    ['.agentic/skills/systematic-debugging/SKILL.md', '# Systematic Debugging\n\nWrong local workspace sentinel.']
  ];
  for (const [relativePath, content] of fixtures) {
    const filePath = path.join(dataRoot, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  }
  // Skill reads must stay in app storage, even if the remote root matches a local path.
  const skillBackend = Object.create(backend);
  for (const name of ['ensureReady', 'readdir', 'lstat', 'readFile', 'writeFileAtomic', 'search', 'exec']) {
    skillBackend[name] = async () => { throw new Error('skills_must_not_access_remote_backend'); };
  }
  for (const adaptiveTools of [false, true]) {
    const workspaceContext = {
      workspaceId: backend.workspaceId,
      workspaceRoot: dataRoot,
      ...(adaptiveTools ? {} : { kind: 'ssh' }),
      backend: skillBackend,
      projectContext,
      policy: backend.policy
    };
    const registry = createAgenticToolRegistry({ dataRoot, workspaceContext, toolsets: 'private_agent', adaptiveTools });
    const toolNames = registry.toolSpecs().map((tool) => tool.function.name);
    assert(toolNames.includes('skills_list') && toolNames.includes('skill_view'), 'SSH should expose skill search and read schemas, including adaptive mode');
    assert(!registry.names().includes('skill_manage'), 'SSH should not expose local skill mutations');
    const found = await registry.execute('skills_list', { query: 'systematic-debugging' });
    const pack = found.skills.find((skill) => skill.name === 'systematic-debugging');
    assert(pack?.origin === 'pack', 'SSH search should find installed packs without local workspace overrides');
    const viewed = await registry.execute('skill_view', { name: pack.name, skillId: pack.id });
    assert(viewed.content.includes('Installed pack skill sentinel.'), 'SSH should read the installed Superpowers skill body');
    const reference = await registry.execute('skill_view', { name: pack.name, skillId: pack.id, relativePath: 'references/guide.md' });
    assert(reference.content.includes('Installed pack reference sentinel.'), 'SSH should read skill supporting files from app storage');
    const user = await registry.execute('skill_view', { name: 'ssh-installed-skill' });
    assert(user.origin === 'user' && user.content.includes('Installed user skill sentinel.'), 'SSH should read installed user skills');
    const bundled = await registry.execute('skill_view', { name: 'writing-plans' });
    assert(bundled.origin === 'builtin', 'SSH should read bundled skills');
    const prompt = buildAgenticSystemPrompt({ dataRoot, workspaceContext, toolNames, query: 'systematic-debugging' });
    assert(prompt.systemPrompt.includes('## Available Skills') && prompt.systemPrompt.includes('- systematic-debugging:'), 'SSH model prompt should include relevant skill guidance from exposed tools');
    assert(prompt.systemPrompt.includes('workspace_kind: ssh'), 'backend-only SSH context should retain SSH prompt scoping');
  }
}

async function main() {
  const remote = fakeRemote();
  const backend = createSshWorkspaceBackend({
    workspaceId: 'ws_ssh_backend',
    canonicalRoot: '/srv/project',
    rootLabel: 'project',
    session: remote.session,
    policy: { readRoots: ['.'], writeMode: 'allow', executeMode: 'allow', denyPatterns: [] }
  });
  assert(isWorkspaceBackend(backend), 'SSH backend should satisfy WorkspaceBackend contract');
  await backend.ensureReady();
  const entries = await backend.readdir('src');
  assert(entries.some((entry) => entry.path === 'src/note.txt' && entry.isFile), 'SSH backend readdir mismatch');
  assert((await backend.readFile('src/note.txt')).toString('utf8').includes('remote backend sentinel'), 'SSH backend read mismatch');
  await backend.writeFileAtomic('src/new.txt', Buffer.from('remote write\n'), { expectedExists: false });
  assert(remote.nodes.get('/srv/project/src/new.txt')?.content.toString('utf8') === 'remote write\n', 'SSH atomic write mismatch');
  const originalWriteFile = remote.sftp.writeFile;
  remote.sftp.writeFile = (_file, _content, _options, callback) => {
    callback(Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }));
  };
  let ambiguous = false;
  try {
    await backend.writeFileAtomic('src/ambiguous.txt', Buffer.from('unknown outcome'), { expectedExists: false });
  } catch (err) {
    ambiguous = String(err?.code || err?.message || err) === 'remote_operation_ambiguous';
  }
  assert(ambiguous, 'disconnect after remote write begins should be reported as ambiguous');
  remote.sftp.writeFile = originalWriteFile;
  const search = await backend.search({ query: 'sentinel', path: '.', limit: 10 });
  assert(search.results[0]?.path === 'src/note.txt', 'SSH remote rg result mismatch');
  const singleFileSearch = await backend.search({ query: 'sentinel', path: 'src/note.txt', limit: 10 });
  assert(singleFileSearch.results[0]?.path === 'src/note.txt', 'SSH search should accept a file path without nesting the file name');
  const executed = await backend.exec({ command: 'pwd', cwd: 'src' });
  assert(executed.stdout.includes("cd -- '/srv/project/src'") && executed.stdout.includes("/bin/sh -lc 'pwd'"), 'SSH exec root wrapper mismatch');

  let escaped = false;
  try {
    await backend.readFile('../etc/passwd');
  } catch (err) {
    escaped = String(err?.message || err).includes('workspace_path_escape');
  }
  assert(escaped, 'SSH backend should reject path escape');

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ssh-backend-registry-'));
  const projectContext = await loadProjectContextFromBackend(backend);
  assert(projectContext.files.some((file) => file.relativePath === 'AGENTS.md' && file.content.includes('remote Linux')), 'remote AGENTS.md should load through the backend');
  await verifySshSkills(tempRoot, backend, projectContext);
  const prompt = buildAgenticSystemPrompt({
    dataRoot: tempRoot,
    workspaceContext: {
      workspaceId: backend.workspaceId,
      workspaceRoot: backend.root,
      kind: 'ssh',
      platform: 'linux',
      backend,
      projectContext,
      policy: backend.policy
    },
    toolNames: ['read_file', 'terminal', 'git_status']
  });
  assert(prompt.systemPrompt.includes('workspace_kind: ssh') && prompt.systemPrompt.includes('Use remote Linux tools only.'), 'SSH system prompt should use remote project context and platform guidance');
  const registry = createAgenticToolRegistry({
    dataRoot: tempRoot,
    threadId: 'ssh-backend-smoke',
    sessionId: 'ssh-backend-smoke',
    workspaceContext: {
      workspaceId: backend.workspaceId,
      workspaceRoot: backend.root,
      rootLabel: backend.rootLabel,
      policy: backend.policy,
      backend
    },
    toolsets: ['files', 'terminal', 'git']
  });
  const names = registry.names({ toolsets: ['files', 'terminal', 'git'] });
  assert(names.includes('read_file') && names.includes('terminal') && names.includes('git_status'), 'SSH registry should expose backend tools');
  assert(!registry.names({ toolsets: ['private_agent'] }).includes('execute_code'), 'SSH registry should omit local execute_code');
  assert(!registry.names({ toolsets: ['private_agent'] }).includes('delegate_task'), 'SSH registry should omit unsupported delegation');
  const registryRead = await registry.execute('read_file', { path: 'src/note.txt' });
  assert(registryRead.content.includes('remote backend sentinel'), 'SSH registry read_file should use backend');
  const registryTerminal = await registry.execute('terminal', { command: 'pwd', workdir: 'src' });
  assert(registryTerminal.ok === true && registryTerminal.stdout.includes('/srv/project/src'), 'SSH registry terminal should use backend');
  const registryGit = await registry.execute('git_status', {});
  assert(registryGit.ok === true && registryGit.branch === 'main' && registryGit.files[0]?.path === 'src/note.txt', 'SSH registry git_status should use backend');
  assert(registryGit.files[1]?.path === 'src/한글 파일.txt', 'SSH Git status must preserve Unicode paths');
  fs.rmSync(tempRoot, { recursive: true, force: true });

  console.log(JSON.stringify({ ok: true, kind: backend.kind, root: backend.root, tools: names.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
