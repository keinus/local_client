const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');

function loadRenderer(name): any {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '../../renderer/features/agentic/git-workbench', name)],
    bundle: true, write: false, platform: 'node', packages: 'external', loader: { '.css': 'text' }
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
}

function checkModel() {
  const { statusPreview, statusDigest } = require('../src/agentic/gitStatus');
  const records = '?? abc\0UU hidden\0';
  const preview = statusPreview({ stdout: '## main\0' + records }, 15);
  assert.equal(preview.files.length, 1);
  assert.equal(preview.hasConflicts, true);
  assert.equal(preview.statusDigest, statusDigest(records));
  assert.equal(statusPreview({ stdout: records, truncated: true }, 15).statusDigest, '');
  const { changes, fileTarget, parsePatch, graphRows, pushTarget } = loadRenderer('model.ts');
  const files = changes([
    { path: 'src/한 글.ts', xy: 'MM', staged: true, unstaged: true },
    { path: 'new.txt', xy: '??', untracked: true },
    { path: 'dest.ts', originalPath: 'source.ts', xy: 'R ', staged: true },
    { path: 'conflict', xy: 'UU', staged: true, unstaged: true }
  ]);
  assert.deepEqual(files.map(f => [f.scope, f.name]), [
    ['staged','한 글.ts'], ['staged','dest.ts'], ['unstaged','한 글.ts'], ['untracked','new.txt'], ['unstaged','conflict']
  ]);
  assert.equal(files[0].dir, 'src');
  assert.equal(files[4].conflict, true);
  assert.deepEqual(fileTarget(files[1]), { paths: ['source.ts', 'dest.ts'] });
  assert.deepEqual(fileTarget(files[2]), { path: 'src/한 글.ts' });
  assert.deepEqual(fileTarget({ path: ':(literal)asset' }), { path: ':(literal):(literal)asset' });
  const patch = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -12,3 +10,2 @@ heading\n-old\n-more\n+new\n keep\n@@ -40 +37,2 @@\n end\n+++add\n\\ No newline at end of file\n';
  const split = parsePatch(patch, true);
  assert.deepEqual([split.added, split.deleted], [2, 2]);
  const content = split.rows.filter(row => !row.header);
  assert.deepEqual(content.map(row => [row.left?.no, row.right?.no]), [[12,10],[13,undefined],[14,11],[40,37],[undefined,38]]);
  assert.equal(content.at(-1).right.text, '++add');
  assert.equal(parsePatch(patch, false).rows.filter(row => !row.header).length, 6);
  assert.equal(parsePatch('Binary files a/a and b/a differ', true).binary, true);
  const graph = graphRows([
    {sha:'merge', parents:['left','right']}, {sha:'right', parents:['base']},
    {sha:'left', parents:['base']}, {sha:'base', parents:[]}
  ]);
  assert.deepEqual(graph.map(row => row.lane), [0,1,0,1]);
  assert.deepEqual(graph[0].targets, [0,1]);
  assert.deepEqual(graph[2].targets, [1]);
  assert.deepEqual(graph[3].targets, []);
  assert.equal(pushTarget({ branch: 'topic' }, []), null);
  assert.equal(pushTarget({ branch: 'topic' }, ['a','b']), null);
  assert.deepEqual(pushTarget({ branch: 'topic' }, ['origin']), { publish: true, remote: 'origin', branch: 'topic' });
  assert.deepEqual(pushTarget({ branch: 'topic', upstreamRemote: 'mine', upstreamBranch: 'review' }, ['mine']),
    { remote: 'mine', branch: 'review', sourceBranch: 'topic' });
}

function checkPanels() {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { Branches, Changes } = loadRenderer('panels.tsx');
  const { changes } = loadRenderer('model.ts');
  const branch = { name: 'feature/detail', ref: 'refs/heads/feature/detail', kind: 'local', sha: '123' };
  const repo = {
    current: branch.name, refs: [branch, { ...branch, kind: 'remote', name: 'origin/a', ref: 'refs/remotes/origin/a' }],
    trees: [], files: changes([{ path: 'src/<view>.tsx', xy: 'MM', staged: true, unstaged: true }])
  };
  const branches = renderToStaticMarkup(React.createElement(Branches, { repo, browsing: branch.ref }));
  assert.match(branches, /aria-current="true"/);
  assert.match(branches, /origin/);
  const panel = (message, props = {}) => renderToStaticMarkup(React.createElement(Changes, { repo, message, model: 'selected-model', ...props }));
  assert.match(panel(''), /class="primary-commit" disabled/);
  assert.match(panel(''), /AI 전체 커밋/);
  assert.doesNotMatch(panel(''), /class="auto-commit"[^>]*disabled/);
  assert.doesNotMatch(panel('fix'), /class="primary-commit" disabled/);
  assert.match(panel('fix'), /스테이징된 변경 내용 \(1\)/);
  assert.match(panel('fix'), /변경 내용 \(1\)/);
  assert.match(panel('fix'), /&lt;view&gt;\.tsx/);
  assert.doesNotMatch(panel('fix'), /<view>/);
  Object.assign(repo, { truncated: true, statusDigest: 'snapshot' });
  assert.match(panel('fix'), /class="primary-commit" disabled/, 'must not commit an incomplete file list');
  assert.doesNotMatch(panel(''), /class="auto-commit"[^>]*disabled/);
  assert.match(panel('', { model: '' }), /title="Agentic 모델을 선택하세요/);
  assert.match(panel('', { busy: true }), /title="Git 작업이 진행 중/);
  Object.assign(repo, { hasConflicts: true });
  assert.match(panel(''), /class="auto-commit"[^>]*title="[^"]*충돌[^>]*disabled/);
  Object.assign(repo, { hasConflicts: false, truncated: false });
  repo.files = [];
  assert.match(panel(''), /title="커밋할 변경 사항이 없습니다/);
  assert.match(panel(''), /변경 사항이 없습니다/);
}

function checkHistory() {
  const { History } = loadRenderer('history.tsx');
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const commit = { sha: '1'.repeat(40), parents: [], subject: '한글 제목', author: '글쓴이', date: '2026-01-01T10:11:00Z' };
  const branch = { name: 'topic', ref: 'refs/heads/topic', kind: 'local', sha: commit.sha };
  const repo = { refs: [branch], commits: [commit], headRef: branch.ref, browsing: branch.ref };
  const view = query => renderToStaticMarkup(createElement(History, { repo, query }));
  assert.match(view('글쓴이'), /한글 제목/);
  assert.match(view('1111'), /커밋 ID 복사/);
  assert.match(view('unmatched'), /일치하는 커밋이 없습니다/);
  repo.commits = [];
  assert.match(view(''), /아직 커밋이 없습니다/);
}

async function checkRepository() {
  const { readRepository, performAction } = loadRenderer('repository.ts');
  const workspace = { id: 'work' };
  const calls = [];
  const api = {
    getAgenticGitStatus: async () => ({ ok: true, isRepo: true, branch: 'topic', files: [], sha: '1' }),
    listAgenticGitWorktrees: async () => ({ ok: true, worktrees: [] }),
    getAgenticGitHistory: async ({ ref }) => ({
      ok: true, refs: [{ name: 'topic', ref: 'refs/heads/topic', kind: 'local' }], commits: [], remotes: ['origin'], ref
    }),
    runAgenticGitAction: async payload => {
      calls.push(payload);
      return payload.action === 'push' ? { ok: false, stderr: 'denied' } : { ok: true };
    }
  };
  const repo = await readRepository(api, workspace);
  assert.equal(repo.headRef, 'refs/heads/topic');
  assert.equal(repo.browsing, repo.headRef);
  assert.equal(repo.target.publish, true);
  let cleared = false;
  await assert.rejects(performAction(api, workspace.id, { ...repo, target: null }, 'commitPush', { message: 'hello' }, () => {}),
    /원격 브랜치/);
  assert.equal(calls.length, 0);
  await assert.rejects(performAction(api, workspace.id, repo, 'commitPush', { message: 'hello' }, () => { cleared = true; }),
    /커밋.*푸시.*denied/);
  assert.equal(cleared, true);
  assert.deepEqual(calls, [
    { workspaceId: 'work', gitOnly: true, action: 'commit', message: 'hello', expectedBranch: 'topic', expectedHead: '1' },
    { workspaceId: 'work', gitOnly: true, action: 'push', publish: true, remote: 'origin', branch: 'topic' }
  ]);
  calls.length = 0;
  await performAction(api, workspace.id, { ...repo, files: [{ path: 'same' }, { path: 'same' }] },
    'autoCommit', { model: 'selected-model', message: 'keep draft' }, () => assert.fail('manual draft cleared'));
  assert.deepEqual(calls, [{ workspaceId: 'work', gitOnly: true, action: 'auto_commit', expectedBranch: 'topic',
    expectedHead: '1', model: 'selected-model', expectedFiles: ['same'] }]);
  await performAction(api, workspace.id, { ...repo, truncated: true, statusDigest: 'snapshot' },
    'autoCommit', { model: 'selected-model' }, () => {});
  assert.equal(calls[1].expectedStatusDigest, 'snapshot');
  assert.equal(calls[1].expectedFiles, undefined);
  api.getAgenticGitStatus = async (): Promise<any> => ({ ok: false, isRepo: false, canInit: true });
  api.getAgenticGitHistory = () => { throw new Error('unexpected history request'); };
  assert.equal((await readRepository(api, workspace)).canInit, true);
  const ssh = { ...api, getAgenticWorkspaceConnectionStatus: async () => ({ connection: { state: 'disconnected' } }),
    getAgenticGitStatus() { throw new Error('must not prompt for SSH authentication on Git open'); } };
  await assert.rejects(readRepository(ssh, { ...workspace, kind: 'ssh' }), /Agentic/);
}

async function checkFolderPicker() {
  const fs = require('node:fs');
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'git-picker-'));
  try {
    const root = path.join(temp, 'selected');
    fs.mkdirSync(root);
    const ipcFile = path.resolve(__dirname, '../src/ipc/registerAgenticWorkspaceIpc.js');
    const localRequire = require('node:module').createRequire(ipcFile);
    const mod: any = { exports: {} };
    const electron = {
      BrowserWindow: { fromWebContents: () => null },
      dialog: { showOpenDialog: async () => ({ filePaths: [root] }) }
    };
    require('node:vm').runInNewContext(fs.readFileSync(ipcFile, 'utf8'), {
      module: mod, exports: mod.exports, process, require: name => name === 'electron' ? electron : localRequire(name)
    });
    const handlers = new Map();
    let generate;
    mod.exports.registerAgenticWorkspaceIpc({
      generateCommitMessage: (model, diff) => generate(model, diff),
      dataRoot: path.join(temp, 'app-data'), ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) }
    });
    const invoke = (name, payload = {}) => handlers.get('agentic:' + name)({}, payload);
    const { workspace } = await invoke('select-workspace', { gitOnly: true });
    assert.deepEqual(fs.readdirSync(root), [], 'opening a Git folder must not create .agentic files');
    assert.equal((await invoke('list-workspaces')).workspaces.length, 0, 'Git-only folders must stay outside Agentic');
    assert.equal((await invoke('list-workspaces', { gitOnly: true })).workspaces[0].id, workspace.id);
    assert.equal((await invoke('git-status', { workspaceId: workspace.id, root: temp })).canInit, true);
    await assert.rejects(invoke('git-status', { workspaceId: 'git_unknown', root }), /workspace_unknown/);
    const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Smoke');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'commit.gpgSign', 'false');
    git('config', 'core.hooksPath', path.join(root, '.git', 'no-hooks'));
    const write = (name, value) => fs.writeFileSync(path.join(root, name), value);
    write('sample.txt', 'partial');
    git('add', 'sample.txt');
    write('sample.txt', 'complete');
    write('new.txt', 'added');
    const auto = () => invoke('git-action', { workspaceId: workspace.id, gitOnly: true, action: 'auto_commit',
      model: 'selected-model', expectedBranch: 'main', expectedHead: '', expectedFiles: ['sample.txt', 'new.txt'] });
    generate = async () => '';
    await assert.rejects(auto(), /메시지/);
    assert.equal(git('show', ':sample.txt'), 'partial');
    assert.equal(git('diff', '--cached', '--name-only'), 'sample.txt');
    generate = async (model, diff) => {
      assert.equal(model, 'selected-model');
      assert.match(diff, /complete/);
      assert.match(diff, /added/);
      return 'feat: 샘플 추가';
    };
    await auto();
    assert.equal(git('log', '-1', '--format=%s'), 'feat: 샘플 추가');
    assert.equal(git('status', '--porcelain'), '');
    await assert.rejects(auto(), /git_head_changed/);
    const head = git('rev-parse', 'HEAD');
    write('sample.txt', 'changed');
    write('.env', 'PRIVATE_CONTENT');
    const next = () => invoke('git-action', { workspaceId: workspace.id, gitOnly: true, action: 'auto_commit',
      model: 'selected-model', expectedBranch: 'main', expectedHead: head, expectedFiles: ['sample.txt', '.env'] });
    generate = async (model, diff) => {
      assert.doesNotMatch(diff, /PRIVATE_CONTENT/);
      throw new Error('model_timeout');
    };
    await assert.rejects(next(), /model_timeout/);
    assert.equal(git('diff', '--cached', '--name-only'), '');
    generate = async () => {
      write('external.txt', 'external');
      git('add', 'external.txt');
      return 'fix: 수정';
    };
    await assert.rejects(next(), /스테이징/);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(git('show', ':external.txt'), 'external');
    for (let i = 0; i < 1500; i++) write('large-' + i + '-'.repeat(80), 'data');
    const status = await invoke('git-status', { workspaceId: workspace.id, gitOnly: true });
    assert.equal(status.truncated, true);
    assert.ok(status.files.length < 800);
    const large = () => invoke('git-action', { workspaceId: workspace.id, gitOnly: true, action: 'auto_commit',
      model: 'selected-model', expectedBranch: 'main', expectedHead: head, expectedStatusDigest: status.statusDigest });
    write('zzz-after-preview', 'late');
    await assert.rejects(large(), /변경 목록/);
    fs.unlinkSync(path.join(root, 'zzz-after-preview'));
    generate = async () => 'feat: large commit';
    await large();
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('show', 'HEAD:large-999' + '-'.repeat(80)), 'data');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function checkCommitModel() {
  const { generateCommitMessage } = require('../src/agentic/gitCommitMessage');
  const { installUpstreamLlmTransport } = require('../src/upstreamLlmClient');
  const runtime = { baseUrl: 'https://example.invalid', apiMode: 'responses', model: 'selected-model', timeoutMs: 180000 };
  let request;
  installUpstreamLlmTransport(options => {
    request = options;
    return { ok: false, status: 401, errorText: 'private detail' };
  });
  await assert.rejects(generateCommitMessage(runtime, '+token=secret123'), error =>
    /selected-model.*401/.test(error.message) && !error.message.includes('private detail'));
  assert.equal(request.generation.body.model, runtime.model);
  assert.equal(request.generation.runtime.baseUrl, runtime.baseUrl);
  assert.equal(request.apiMode, 'responses');
  assert.equal(request.idleTimeoutMs, runtime.timeoutMs);
  assert.equal(request.generation.body.temperature, undefined);
  assert.doesNotMatch(JSON.stringify(request.body), /secret123/);
  installUpstreamLlmTransport(() => ({ ok: true, content: 'fix: 수정', reasoningContent: 'private' }));
  assert.equal(await generateCommitMessage(runtime, '+change'), 'fix: 수정');
}

async function main() {
  await checkFolderPicker();
  checkModel();
  checkPanels();
  checkHistory();
  await checkRepository();
  await checkCommitModel();
  console.log('Git management UI smoke passed');
}

main().catch(error => {
  console.error('SMOKE FAIL:', error);
  process.exitCode = 1;
});
