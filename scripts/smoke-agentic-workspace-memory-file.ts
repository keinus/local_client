const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { estimateTextTokens } = require('../src/contextWindow/tokenEstimation');
const { createSshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
const { saveWorkspacePolicy } = require('../src/agentic/workspacePolicy');
const { fakeRemote } = require('./smoke-agentic-ssh-workspace-backend');
const start = '<!-- agentic-memory:start -->';
const end = '<!-- agentic-memory:end -->';
const stale = { code: 'stale_file', message: 'stale_file' };
const revokeAutomatic = context => (mode, policyModeFor) => {
  assert.ok(['ask', 'allow'].includes(mode));
  assert.throws(() => policyModeFor({ ...context, policy: { ...policy, readRoots: ['docs'] } }), { code: 'path_not_allowed' });
  throw Object.assign(new Error('workspace_memory_approval_required'), { code: 'workspace_memory_approval_required' });
};
const policy = { readRoots: ['.'], writeMode: 'allow', allowSymlinks: true };
const update = { decisions: ['ZIP으로 검증한다.', 'ZIP으로 검증한다.'], nextSteps: ['SSH 재접속 확인'] };
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');

function verifyLinuxAclCommand(command) {
  // Exercise the metadata helper on a real Linux filesystem with a named user inherited from its directory.
  const fixture = [
    'import os, shlex, struct, subprocess, sys, tempfile',
    'from pathlib import Path',
    'args = shlex.split(sys.stdin.read())',
    'def acl(named):',
    '    entries = [(1,6,-1), (2,named,12345), (4,4,-1), (16,4,-1), (32,0,-1)]',
    '    return struct.pack("<I", 2) + b"".join(struct.pack("<HHi", *item) for item in entries)',
    'key = "system.posix_acl_access"',
    'with tempfile.TemporaryDirectory(prefix="memory acl ") as folder:',
    '    root = Path(folder).resolve()',
    '    src, dst = root / "memory.md", root / "staged.md"',
    '    src.write_bytes(b"original")',
    '    os.setxattr(src, key, acl(0))',
    '    os.setxattr(root, "system.posix_acl_default", acl(4))',
    '    for shared_acl in [True, False]:',
    '        if not shared_acl: os.removexattr(src, key)',
    '        fd = os.open(dst, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)',
    '        os.write(fd, b"replacement"); os.close(fd)',
    '        assert key in os.listxattr(dst)',
    '        subprocess.run(args[:-2] + [str(src), str(dst)], check=True)',
    '        assert src.read_bytes() == b"original" and dst.read_bytes() == b"replacement"',
    '        assert src.stat().st_mode == dst.stat().st_mode',
    '        assert (key in os.listxattr(dst)) == shared_acl',
    '        if shared_acl: assert os.getxattr(src, key) == os.getxattr(dst, key)',
    '        dst.unlink()'
  ].join('\n');
  const args = ['/usr/bin/python3', '-I', '-S', '-c', fixture];
  if (process.platform === 'win32') args.unshift('wsl.exe', '--');
  execFileSync(args[0], args.slice(1), { input: command, windowsHide: true, timeout: 20000 });
}

function windowsAcl(file, makePrivate = false) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$acl = [IO.File]::GetAccessControl($env:MEMORY_TEST_FILE)',
    ...(makePrivate ? [
      '$acl.SetAccessRuleProtection($true, $false)',
      '$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User',
      "$rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow')",
      '$acl.SetAccessRule($rule)',
      '[IO.File]::SetAccessControl($env:MEMORY_TEST_FILE, $acl)'
    ] : []),
    "[IO.File]::GetAccessControl($env:MEMORY_TEST_FILE).GetSecurityDescriptorSddlForm([Security.AccessControl.AccessControlSections]'Access,Owner,Group')"
  ].join('\n');
  const executable = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return execFileSync(executable, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, encoding: 'utf8', env: { ...process.env, MEMORY_TEST_FILE: file }
  }).trim();
}

function testMarkdown({ renderWorkspaceMemory, workspaceMemoryInput }) {
  const manual = '\ufeff# 팀의 수동 기록\r\n\r\n메뉴 이름은  그대로 둔다.  \r\n';
  const suffix = '\r\n> 아래 기록은  유지한다.  \r\n';
  const previous = manual + start + '\r\n## 확정한 결정\r\n- 이전 결정\r\n' + end + suffix;
  const result = renderWorkspaceMemory(previous, update);
  assert.ok(result.startsWith(manual + start));
  assert.ok(result.endsWith(end + suffix));
  assert.equal(result.match(/ZIP으로 검증한다\./g)?.length, 1);
  assert.doesNotMatch(result, /이전 결정|(?<!\r)\n/);
  assert.equal(renderWorkspaceMemory(result, update), result);
  assert.ok(renderWorkspaceMemory(manual, update).startsWith(manual));
  const first = renderWorkspaceMemory('', update);
  assert.match(first, /^# 프로젝트 메모리\n/);
  assert.equal(first.split(start).length, 2);
  assert.equal(first.split(end).length, 2);
  for (const broken of [start, end, end + '\n' + start, start + '\n' + start + '\n' + end,
    'prefix ' + start + '\n' + end, '<!-- agentic-memory:start ->\n' + end]) {
    assert.throws(() => renderWorkspaceMemory(broken, update), /workspace_memory_markers_invalid/);
  }
  const escaped = JSON.parse(workspaceMemoryInput('직접 적은 "메모"\n\n안전한 내용')).workspace_memory;
  assert.match(escaped, /직접 적은 "메모"/);
  const largeManual = Array.from({ length: 110 }, (_, i) => '사용자 메모 ' + i + ' abcdefghijklmnopqrstuvwxyz').join('\n');
  const crowded = renderWorkspaceMemory(largeManual, update);
  const input = workspaceMemoryInput(crowded, { maxChars: 190, maxTokens: 52 });
  assert.ok(input.length <= 190 && estimateTextTokens(input) <= 52);
  for (const text of ['사용자 메모', 'ZIP으로 검증한다.', 'SSH 재접속 확인']) assert.ok(input.includes(text), input);
  const expanded = workspaceMemoryInput(crowded, { maxTokens: 900 });
  assert.ok(estimateTextTokens(expanded) > 600 && estimateTextTokens(expanded) <= 900);
  assert.ok(workspaceMemoryInput(crowded).includes('사용자 메모 109'));
  assert.equal(workspaceMemoryInput(crowded, { maxChars: 0 }), '');
  assert.equal(workspaceMemoryInput(crowded, { maxTokens: 1 }), '');
  assert.equal(workspaceMemoryInput(' \n \n'), '');
  const safe = workspaceMemoryInput('공유 가능\nAuthorization: Bearer abcdef0123456789zzzz');
  assert.ok(safe.includes('공유 가능') && !safe.includes('abcdef0123456789zzzz'));
  const opaque = workspaceMemoryInput('수동 메모의 상태는 정상. opaque-without-label-012345', { knownToken: 'opaque-without-label-012345' });
  assert.ok(opaque.includes('정상') && !opaque.includes('opaque-without-label-012345'));
}

async function testLocal(api, root) {
  const { readWorkspaceMemory: read, writeWorkspaceMemory: write, assertWorkspaceMemoryWritable: writable } = api;
  const context = { workspaceRoot: root, workspaceId: 'ws_local_memory', kind: 'local', policy };
  const target = path.join(root, 'memory.md');
  const missing = await read(context);
  assert.deepEqual(missing, { text: '', hash: null, exists: false });
  assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(await writable(context), 'allow');
  if (process.platform === 'win32') {
    const link = fs.linkSync;
    try {
      fs.linkSync = () => { throw Object.assign(new Error('hard links disabled'), { code: 'EPERM' }); };
      await write(context, missing, 'approved');
      assert.equal(fs.readFileSync(target, 'utf8'), 'approved');
      fs.unlinkSync(target);
      fs.linkSync = () => {
        fs.writeFileSync(target, 'concurrent edit', { flag: 'wx' });
        throw Object.assign(new Error('hard links disabled'), { code: 'EPERM' });
      };
      await assert.rejects(write(context, missing, 'do not overwrite'), stale);
      assert.equal(fs.readFileSync(target, 'utf8'), 'concurrent edit');
      fs.unlinkSync(target);
      assert.deepEqual(fs.readdirSync(root), []);
    } finally { fs.linkSync = link; }
  }
  const created = await Promise.allSettled([write(context, missing, 'first'), write(context, missing, 'second')]);
  assert.equal(created.filter(row => row.status === 'fulfilled').length, 1);
  const rejected = created.find(row => row.status === 'rejected');
  assert.equal(rejected?.reason?.code, 'stale_file');
  const published = await read(context);
  const orphan = path.join(root, '.memory.md.agentic-' + crypto.randomUUID() + '.tmp');
  fs.linkSync(target, orphan); // Crash after no-clobber publication and before unlinking the staged name.
  assert.deepEqual(await read({ ...context, policy: { ...policy, writeMode: 'deny' } }), published);
  assert.ok(fs.existsSync(orphan), 'a read-only recovery must not remove the leftover name');
  const unaccounted = path.join(path.dirname(root), 'third-link.md');
  fs.linkSync(target, unaccounted);
  await assert.rejects(read(context), { code: 'path_not_allowed' });
  fs.unlinkSync(unaccounted);
  await write(context, published, 'recovered edit');
  assert.equal(fs.readFileSync(target, 'utf8'), 'recovered edit');
  assert.ok(!fs.existsSync(orphan), 'authorized replacement should clean up the original staged name');
  const disk = '\ufeff# 수동 메모\r\n\r\n- 사용자 편집\r\n';
  fs.writeFileSync(target, disk);
  const before = await read(context);
  assert.deepEqual(before, { text: disk, hash: hash(disk), exists: true });
  await assert.rejects(write({ ...context, beforeMemoryCommit: revokeAutomatic(context) }, before, 'stale automatic permission'),
    { code: 'workspace_memory_approval_required' });
  assert.equal(fs.readFileSync(target, 'utf8'), disk);
  fs.writeFileSync(target, 'external edit');
  await assert.rejects(write(context, before, 'replacement'), stale);
  assert.equal(fs.readFileSync(target, 'utf8'), 'external edit');
  const current = await read(context);
  const protectedAcl = process.platform === 'win32' ? windowsAcl(target, true) : '';
  if (process.platform !== 'win32') fs.chmodSync(target, 0o600);
  await write(context, current, disk);
  assert.equal(fs.readFileSync(target, 'utf8'), disk);
  if (process.platform !== 'win32') assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  else assert.equal(windowsAcl(target), protectedAcl, 'the replacement must retain the explicit private DACL');
  const competing = await Promise.allSettled([write(context, before, 'change 1'), write(context, before, 'change 2')]);
  assert.equal(competing.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal(competing.find(row => row.status === 'rejected')?.reason?.code, 'stale_file');
  fs.writeFileSync(target, disk);
  await assert.rejects(write(context, before, '가'.repeat(22_000)), /too_large/);
  assert.equal(fs.readFileSync(target, 'utf8'), disk);
  fs.writeFileSync(target, Buffer.alloc(65_537));
  await assert.rejects(read(context), /too_large/);
  await assert.rejects(write(context, before, 'overwrite large file'), /too_large|stale_file/);
  assert.equal(fs.statSync(target).size, 65_537);
  fs.writeFileSync(target, Buffer.from([0xff, 0xfe, 0]));
  await assert.rejects(read(context), /utf8/i);
  fs.writeFileSync(target, disk);
  const denied = { code: 'path_not_allowed' };
  saveWorkspacePolicy(root, { ...policy, writeMode: 'ask' });
  assert.equal(await writable(context), 'ask');
  await assert.rejects(write(context, before, 'unapproved'), { code: 'workspace_memory_approval_required' });
  await write({ ...context, memoryWriteApproved: true }, before, disk);
  saveWorkspacePolicy(root, { ...policy, writeMode: 'deny' });
  assert.equal((await read(context)).text, disk);
  await assert.rejects(write({ ...context, memoryWriteApproved: true }, before, 'denied'), denied);
  for (const stricter of [{ denyPatterns: ['memory.md'] }, { secrets: { denyPatterns: ['mem*'] } }, { readRoots: ['docs'] }]) {
    saveWorkspacePolicy(root, { ...policy, ...stricter });
    await assert.rejects(read(context), denied);
    await assert.rejects(writable(context), denied);
  }
  saveWorkspacePolicy(root, policy);
  const sidecar = path.join(root, '.agentic', 'policy.json');
  fs.unlinkSync(sidecar);
  await assert.rejects(writable({ ...context, requireWorkspacePolicyFile: true }), denied);
  fs.writeFileSync(sidecar, 'null');
  await assert.rejects(read(context), denied);
  saveWorkspacePolicy(root, policy);
  fs.chmodSync(target, 0o444);
  try {
    await assert.rejects(writable(context), denied);
    assert.equal((await read(context)).text, disk);
  } finally { fs.chmodSync(target, 0o600); }
  const canceled = new AbortController();
  canceled.abort();
  await assert.rejects(write(context, before, 'canceled', canceled.signal), { name: 'AbortError' });
  fs.unlinkSync(target);
  await assert.rejects(write(context, before, 'revive'), stale);
  const variant = path.join(root, 'Memory.md');
  fs.writeFileSync(variant, 'different filename');
  if (fs.existsSync(target)) {
    await assert.rejects(read(context), /case|filename/);
    await assert.rejects(write(context, missing, 'overwrite variant'), /case|filename/);
  } else { assert.deepEqual(await read(context), missing); }
  assert.equal(fs.readFileSync(variant, 'utf8'), 'different filename');
  fs.unlinkSync(variant);
  const docs = path.join(root, 'docs');
  fs.mkdirSync(docs);
  const restricted = path.join(docs, 'restricted.md');
  fs.writeFileSync(restricted, 'separate policy scope');
  let linkCreated = false;
  try { fs.symlinkSync(restricted, target, 'file'); linkCreated = true; }
  catch (err) { if (process.platform !== 'win32' || err.code !== 'EPERM') throw err; }
  if (linkCreated) {
    const lexicalOnly = { ...context, policy: { ...policy, readRoots: ['memory.md'] } };
    try {
      await assert.rejects(read(lexicalOnly), denied);
      await assert.rejects(writable(lexicalOnly), denied);
      assert.equal((await read(context)).text, 'separate policy scope');
    } finally { fs.unlinkSync(target); }
  }
  const outside = path.join(path.dirname(root), 'outside.md');
  fs.writeFileSync(outside, 'private');
  fs.linkSync(outside, target);
  await assert.rejects(read(context), /link|path_not_allowed/);
  await assert.rejects(write(context, missing, 'escape'), /link|path_not_allowed/);
  fs.unlinkSync(target);
  // A directory junction exercises the Windows reparse-point check without a symlink privilege.
  fs.symlinkSync(path.dirname(root), target, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assert.rejects(read(context), /link|escape|path_not_allowed/);
    await assert.rejects(writable(context), /link|escape|path_not_allowed/);
  } finally { fs.unlinkSync(target); }
  assert.equal(fs.readFileSync(outside, 'utf8'), 'private');
}

async function testRemote(api) {
  const { readWorkspaceMemory: read, writeWorkspaceMemory: write, assertWorkspaceMemoryWritable: writable } = api;
  const file = '/srv/project/memory.md';
  let metadataOps = 0;
  let metadataAvailable = true;
  let linuxAclChecked = false;
  const remote = fakeRemote({ metadataExec(input, nodes) {
    metadataOps++;
    if (!metadataAvailable) return { ok: false, exitCode: 127 };
    assert.ok(input.command.startsWith('/usr/bin/python3 -I -S -c '));
    if (!linuxAclChecked && (process.platform === 'linux' || process.argv.includes('--wsl-acl'))) {
      verifyLinuxAclCommand(input.command);
      linuxAclChecked = true;
    }
    const temporary = [...nodes.keys()].find(name => name.includes('/.memory.md.agentic-'));
    assert.ok(temporary && input.command.endsWith("'" + file + "' '" + temporary + "'"));
    const source = nodes.get(file);
    Object.assign(nodes.get(temporary), { uid: source.uid, gid: source.gid, mode: source.mode, acl: source.acl });
    return { ok: true, exitCode: 0 };
  } });
  const sharedPolicy = { ...policy, executeMode: 'allow' };
  const backend = createSshWorkspaceBackend({ workspaceId: 'ws_ssh_memory', root: '/srv/project', session: remote.session, policy: sharedPolicy });
  const context = { kind: 'ssh', workspaceId: backend.workspaceId, workspaceRoot: backend.root, policy: sharedPolicy, backend };
  await backend.ensureReady();
  const missing = await read(context);
  assert.equal(missing.exists, false);
  await write(context, missing, '원격 기록');
  const original = await read(context);
  assert.deepEqual(original, { exists: true, hash: hash('원격 기록'), text: '원격 기록' });
  await assert.rejects(write({ ...context, beforeMemoryCommit: revokeAutomatic(context) }, original, 'unapproved remote replacement'),
    { code: 'workspace_memory_approval_required' });
  assert.equal(remote.nodes.get(file).content.toString(), '원격 기록');
  Object.assign(remote.nodes.get(file), { mode: 0o100640, gid: 1234, acl: 'group::r--,user:contractor:---' });
  remote.sftp.ext_openssh_rename = remote.sftp.rename;
  const rawStage = remote.sftp.writeFile.bind(remote.sftp);
  remote.sftp.writeFile = (name, data, opts, cb) => rawStage(name, data, opts, err => {
    remote.nodes.get(name).acl = 'group::r--,user:contractor:r--'; // inherited from the directory
    cb(err);
  });
  for (const executeMode of ['ask', 'deny']) {
    await assert.rejects(write({ ...context, policy: { ...policy, executeMode } }, original, 'preserve shared ACL'), /acl_unavailable/);
    assert.equal(metadataOps, 0);
    assert.equal((await read(context)).text, '원격 기록');
  }
  metadataAvailable = false;
  await assert.rejects(write(context, original, 'unsupported metadata helper'), /acl_unavailable/);
  assert.equal((await read(context)).text, '원격 기록');
  metadataAvailable = true;
  await write(context, original, '보호된 기록');
  assert.equal(remote.nodes.get(file).mode & 0o777, 0o640);
  assert.equal(remote.nodes.get(file).gid, 1234);
  assert.equal(remote.nodes.get(file).acl, 'group::r--,user:contractor:---');
  remote.nodes.get(file).mode = 0o100600;
  const before = await read(context);
  const rawRename = remote.sftp.rename.bind(remote.sftp);
  delete remote.sftp.ext_openssh_rename;
  remote.sftp.rename = (_from, _to, cb) => cb(Object.assign(new Error('target already exists'), { code: 4 }));
  await assert.rejects(write(context, before, 'must survive'));
  assert.equal(remote.nodes.get(file).content.toString(), '보호된 기록');
  remote.sftp.ext_openssh_rename = rawRename;
  const writeTemp = remote.sftp.writeFile.bind(remote.sftp);
  remote.sftp.writeFile = (tmp, buffer, options, cb) => writeTemp(tmp, buffer, options, err => {
    remote.nodes.get(file).content = Buffer.from('편집한 최신 파일');
    cb(err);
  });
  await assert.rejects(write(context, before, 'lost edit'), stale);
  assert.equal((await read(context)).text, '편집한 최신 파일');
  remote.sftp.writeFile = writeTemp;
  const latest = await read(context);
  remote.sftp.ext_openssh_rename = (from, to, cb) => rawRename(from, to, () => cb(Object.assign(new Error('SFTP connection lost'), { code: 7 })));
  await assert.rejects(write(context, latest, '원격에서 적용됨'), { code: 'remote_operation_ambiguous' });
  assert.equal((await read(context)).hash, hash('원격에서 적용됨'));
  backend.policy = { ...policy, denyPatterns: ['memory.md'] };
  await assert.rejects(writable(context), { code: 'path_not_allowed' });
  await assert.rejects(read(context), { code: 'path_not_allowed' });
  assert.equal(remote.nodes.get(file).content.toString(), '원격에서 적용됨');
  backend.policy = { ...policy, readRoots: [] };
  await assert.rejects(read(context), { code: 'path_not_allowed' });
  backend.policy = policy;
  const now = await read(context);
  remote.sftp.ext_openssh_rename = rawRename;
  remote.sftp.writeFile = (tmp, buffer, options, cb) => writeTemp(tmp, buffer, options, err => {
    backend.policy = { ...policy, writeMode: 'deny' };
    cb(err);
  });
  await assert.rejects(write(context, now, 'policy revoked during upload'), { code: 'path_not_allowed' });
  assert.equal(remote.nodes.get(file).content.toString(), '원격에서 적용됨');
  backend.policy = policy;
  remote.sftp.writeFile = writeTemp;
  remote.nodes.get(file).content = Buffer.alloc(150_000);
  const rawStat = remote.sftp.stat.bind(remote.sftp);
  remote.sftp.stat = (name, cb) => rawStat(name, (err, attrs) => cb(err, attrs && { ...attrs, size: 2 }));
  let transferred = 0;
  const rawRead = remote.sftp.read.bind(remote.sftp);
  remote.sftp.read = (h, b, offset, size, pos, cb) => rawRead(h, b, offset, size, pos, (err, bytes) => {
    transferred += bytes || 0; cb(err, bytes);
  });
  const rawReadFile = remote.sftp.readFile.bind(remote.sftp);
  remote.sftp.readFile = (name, cb) => rawReadFile(name, (err, bytes) => { transferred += bytes?.length || 0; cb(err, bytes); });
  await assert.rejects(read(context), /too_large/);
  assert.ok(transferred > 0 && transferred <= 65_537, 'a growing remote file exceeded the transfer cap');
}

async function main() {
  const api = require('../src/agentic/workspaceMemoryFile');
  testMarkdown(api);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-memory-file-'));
  const root = path.join(fs.realpathSync(temp), 'project');
  fs.mkdirSync(root);
  try { await testLocal(api, root); await testRemote(api); }
  finally { fs.rmSync(temp, { recursive: true, force: true }); }
  console.log('PASS: workspace memory preserves Markdown, input budgets and conditional local/SSH writes');
}

if (require.main === module) main().catch(error => { console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1; });
module.exports = { main };
