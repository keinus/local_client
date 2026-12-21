const { parseShortStatus, statusDigest, isConflict } = require('./gitStatus');

const HASH = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const REF = /^refs\/(heads|remotes|tags)\/(.+)$/;
const PATCH_FLAGS = ['--no-color', '--no-ext-diff', '--no-textconv'];
const SHOW = ['show', '--format=', '--no-show-signature', '--no-notes', '--root',
  '--diff-merges=first-parent', '--find-renames', ...PATCH_FLAGS];

function completeRecords(stdout, separator = '\0') {
  const records = String(stdout || '').split(separator);
  records.pop();
  return records;
}

function parseGitWorktrees(stdout) {
  return completeRecords(stdout, '\0\0').map(record => {
    const fields = record.split('\0');
    const value = key => fields.find(field => field.startsWith(key + ' '))?.slice(key.length + 1) || '';
    return {
      path: value('worktree'), head: value('HEAD'), branch: value('branch').replace(/^refs\/heads\//, ''),
      detached: fields.includes('detached'), bare: fields.includes('bare'), managed: false
    };
  });
}

function gitFailure(result, fallback) {
  return { ok: false, isRepo: true, error: result.error || fallback, stderr: result.stderr || '' };
}

function normalizePathspecs(input: any = {}, windows = false) {
  const source = Array.isArray(input.paths) ? input.paths : Array.isArray(input.files) ? input.files : [input.path || input.file].filter(Boolean);
  return [...new Set<string>(source.map(value => {
    if (typeof value !== 'string' || !value || value.includes('\0')) throw new Error('git_path_required');
    // The Agentic changes tab already quotes names containing Git pathspec magic.
    const raw = value.replace(/^:\(literal\)/, '');
    const file = windows ? raw.replaceAll('\\', '/') : raw;
    if (/^(?:\/|[a-z]:)/i.test(file)) throw new Error('git_path_absolute_not_allowed');
    const parts = file.split('/');
    if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('git_path_escape');
    if (parts.some(part => /^\.git$/i.test(part))) throw new Error('git_internal_path_not_allowed');
    return file;
  }))];
}

function literalPaths(paths) {
  return paths.map(file => `:(literal)${file}`);
}

async function remotes(read) {
  const result = await read(['remote']);
  if (!result.ok || result.truncated) throw new Error('git_remote_list_failed');
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

async function readGitHistory(read, input: any = {}) {
  const ref = input.ref || 'HEAD';
  if (typeof ref !== 'string' || (ref !== 'HEAD' && !REF.test(ref))) throw new Error('git_invalid_ref');
  const limit = Math.max(1, Math.min(200, Math.floor(Number(input.limit) || 80)));
  const skip = Math.max(0, Math.min(2147483647, Math.floor(Number(input.skip) || 0)));
  const [branches, remoteNames] = await Promise.all([
    read(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(*objectname)%00%(symref)%00%(objecttype)%00%(*objecttype)',
      'refs/heads', 'refs/remotes', 'refs/tags']),
    remotes(read)
  ]);
  if (!branches.ok) return gitFailure(branches, 'git_refs_failed');
  const refs = [];
  for (const line of completeRecords(branches.stdout, '\n')) {
    const [full, direct, peeled, symbolic, type, peeledType] = line.replace(/\r$/, '').split('\0');
    const match = REF.exec(full);
    if (!match || symbolic || (peeledType || type) !== 'commit') continue;
    const kind = match[1] === 'heads' ? 'local' : match[1] === 'remotes' ? 'remote' : 'tag';
    refs.push({ ref: full, name: match[2], kind, sha: peeled || direct });
  }
  const target = ref === 'HEAD' ? 'HEAD' : refs.find(row => row.ref === ref)?.sha;
  if (!target) throw new Error('git_invalid_ref');
  const result = await read(['log', '--topo-order', '--no-show-signature', '--no-notes', '-z',
    '--format=%H%x00%P%x00%an%x00%aI%x00%s', `--skip=${skip}`, `--max-count=${limit + 1}`, target, '--']);
  const base = { ok: true, isRepo: true, refs, remotes: remoteNames, truncated: !!(branches.truncated || result.truncated) };
  if (!result.ok) {
    if (target === 'HEAD') {
      const head = await read(['symbolic-ref', '--quiet', 'HEAD']);
      if (head.ok && (await read(['show-ref', '--verify', '--quiet', head.stdout.trim()])).exitCode === 1) {
        return { ...base, commits: [], hasMore: false };
      }
    }
    return gitFailure(result, 'git_history_failed');
  }
  const fields = completeRecords(result.stdout);
  const commits = [];
  for (let i = 0; i + 4 < fields.length; i += 5) {
    const [sha, parents, author, date, subject] = fields.slice(i, i + 5);
    commits.push({ sha, parents: parents.split(' ').filter(Boolean), author, date, subject });
  }
  if (!commits.length && result.truncated) throw new Error('git_history_too_large');
  return { ...base, commits: commits.slice(0, limit), hasMore: commits.length > limit || !!result.truncated };
}

async function commitMetadata(read, sha) {
  if (typeof sha !== 'string' || !HASH.test(sha)) throw new Error('git_invalid_commit');
  const result = await read(['log', '--no-walk', '--no-show-signature', '--no-notes', '--format=%H%x00%b', sha, '--']);
  const [id, body] = result.stdout.split('\0');
  if (!result.ok || id !== sha.toLowerCase()) throw new Error('git_invalid_commit');
  return { sha: id, body: body.trimEnd(), truncated: !!result.truncated };
}

// Combined --raw --numstat -z output puts all status records before the counts.
// A rename has two NUL-delimited paths in both sections.
function commitFiles(stdout) {
  const records = completeRecords(stdout);
  const files = [];
  let index = 0;
  while (records[index]?.startsWith(':')) {
    const status = records[index++].split(' ').at(-1)[0];
    const originalPath = /[RC]/.test(status) ? records[index++] : '';
    const path = records[index++];
    if (!path) break;
    files.push({ path, status, ...(originalPath ? { originalPath } : {}), added: 0, deleted: 0 });
  }
  for (const file of files) {
    const counts = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[index++] || '');
    if (!counts) break;
    if (!counts[3]) index += 2;
    if (counts[1] === '-') file.binary = true;
    else {
      file.added = Number(counts[1]);
      file.deleted = Number(counts[2]);
    }
  }
  return files;
}

async function readGitCommit(read, input: any = {}) {
  const meta = await commitMetadata(read, input.sha);
  const result = await read([...SHOW, '--raw', '--numstat', '-z', meta.sha, '--']);
  if (!result.ok) return gitFailure(result, 'git_commit_failed');
  return { ok: true, isRepo: true, ...meta, files: commitFiles(result.stdout), truncated: !!(meta.truncated || result.truncated) };
}

async function readFileDiff(read, input, scope, paths, validateUntracked) {
  let args;
  if (scope === 'commit') {
    const { sha } = await commitMetadata(read, input.sha);
    args = [...SHOW, '--patch', sha, '--', ...literalPaths(paths)];
  } else {
    if (paths.length !== 1) throw new Error('git_untracked_path_required');
    const result = await read(['ls-files', '--others', '--exclude-standard', '-z', '--', ...literalPaths(paths)]);
    if (!result.ok || result.stdout !== paths[0] + '\0') throw new Error('git_untracked_file_required');
    await validateUntracked(paths[0]);
    args = ['diff', '--no-index', ...PATCH_FLAGS, '--', '/dev/null', paths[0]];
  }
  const result = await read(args, { maxChars: input.maxChars || input.max_chars || 60000 });
  const ok = result.ok || (scope === 'untracked' && result.exitCode === 1);
  return { ok, isRepo: true, scope, paths, diff: result.stdout || '', stderr: result.stderr || '', truncated: !!result.truncated };
}

async function trackingBranch(read) {
  const result = await read(['branch', '--list', '--points-at=HEAD',
    '--format=%(HEAD)%00%(refname)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:remoteref)']);
  const current = completeRecords(result.stdout, '\n').find(line => line.startsWith('*\0refs/heads/'));
  const [, branch = '', upstream = '', upstreamRemote = '', remoteRef = ''] = (current || '').split('\0');
  return { sourceBranch: branch.slice('refs/heads/'.length), upstream, upstreamRemote,
    upstreamBranch: remoteRef.replace(/\r$/, '').replace(/^refs\/heads\//, '') };
}

async function upstreamInfo(read) {
  const { upstream, upstreamRemote, upstreamBranch } = await trackingBranch(read);
  const info = { upstream, upstreamRemote, upstreamBranch, ahead: 0, behind: 0 };
  if (!upstream) return info;
  const counts = await read(['rev-list', '--left-right', '--count', '@{upstream}...HEAD', '--']);
  if (counts.ok) [info.behind, info.ahead] = counts.stdout.trim().split(/\s+/).map(Number);
  return info;
}

function safeBaseRef(value) {
  if (!value || value.startsWith('-') || /[\s:\0]/.test(value) || value.includes('..')) throw new Error('git_invalid_ref');
  return value;
}

async function pushArgs(read, input) {
  if (input.gitOnly === true && (!input.remote || !input.branch || (input.publish !== true && !input.sourceBranch))) {
    throw new Error('git_push_target_required');
  }
  // The existing Agentic tab delegates destination selection and push.default to Git.
  if (input.remote === undefined && input.branch === undefined && input.sourceBranch === undefined &&
    input.publish === undefined) return ['push'];
  const { sourceBranch, upstreamRemote, upstreamBranch } = await trackingBranch(read);
  if (!sourceBranch || (input.sourceBranch !== undefined && input.sourceBranch !== sourceBranch)) throw new Error('git_branch_changed');
  const publish = input.publish === true;
  const remote = publish ? input.remote : upstreamRemote;
  const branch = publish ? sourceBranch : upstreamBranch;
  if (publish && (upstreamRemote || input.branch !== sourceBranch)) throw new Error('git_branch_changed');
  if (!publish && (input.remote !== remote || input.branch !== branch)) {
    throw new Error('git_upstream_changed');
  }
  if (!remote || !branch) throw new Error('git_upstream_required');
  if (typeof remote !== 'string' || remote.startsWith('-') || !(await remotes(read)).includes(remote)) throw new Error('git_invalid_remote');
  if (!(await read(['check-ref-format', `refs/heads/${branch}`])).ok) throw new Error('git_invalid_branch');
  return ['push', '--no-follow-tags', ...(publish ? ['--set-upstream'] : []), '--', remote,
    `refs/heads/${sourceBranch}:refs/heads/${branch}`];
}

async function checkExpectedState(read, action, input) {
  const checkUpstream = action === 'pull' && input.expectedUpstream !== undefined;
  if (input.expectedBranch === undefined && input.expectedHead === undefined && !checkUpstream) return;
  // Read just the branch headers in one snapshot, including unborn and detached HEAD.
  const status = await read(['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--untracked-files=no',
    '-z', '--', ':(exclude)**']);
  const records = completeRecords(status.stdout);
  const field = key => records.find(row => row.startsWith(key + ' '))?.slice(key.length + 1);
  const branch = field('# branch.head');
  const head = field('# branch.oid');
  if (!status.ok || status.truncated || !branch || !head) throw new Error('git_status_failed');
  if (input.expectedBranch !== undefined && input.expectedBranch !== (branch === '(detached)' ? 'detached' : branch)) {
    throw new Error('git_branch_changed');
  }
  if (input.expectedHead !== undefined && input.expectedHead !== (head === '(initial)' ? '' : head)) throw new Error('git_head_changed');
  if (checkUpstream && input.expectedUpstream !== (field('# branch.upstream') || '')) throw new Error('git_upstream_changed');
}

async function autoCommit(read, write, input, generate) {
  const model = String(input.model || '').trim();
  if (!model || typeof generate !== 'function') throw new Error('Agentic 모델을 선택하세요.');
  const digest = input.expectedStatusDigest;
  if (!input.expectedBranch || typeof input.expectedHead !== 'string' || (!digest && !Array.isArray(input.expectedFiles))) {
    throw new Error('커밋 대상 정보를 새로고침하세요.');
  }
  const checkHead = () => checkExpectedState(read, 'commit', input);
  await checkHead();
  const status = await read(['status', '--porcelain=v1', '-z', '--untracked-files=all'], { fullRecords: true });
  const files = parseShortStatus(status.stdout);
  const expected = new Set(input.expectedFiles);
  if (!status.ok || status.truncated || !files.length || files.some(isConflict) ||
      (digest ? statusDigest(status.stdout) !== digest : files.length !== expected.size || files.some(file => !expected.has(file.path)))) {
    throw new Error('변경 목록이 달라졌거나 충돌이 있습니다. 새로고침 후 다시 시도하세요.');
  }
  const run = async args => {
    const result = await write(args);
    if (!result.ok) throw new Error(result.stderr || result.error || 'Git 작업에 실패했습니다.');
    return result;
  };
  const indexTree = async () => {
    const tree = (await run(['write-tree'])).stdout.trim();
    if (!HASH.test(tree)) throw new Error('스테이징 상태를 확인할 수 없습니다.');
    return tree;
  };
  const original = await indexTree();
  await run(['add', '--all']);
  const staged = await indexTree();
  try {
    const names = await read(['diff', '--cached', '--name-only', '--no-renames', '-z', ...PATCH_FLAGS], { fullRecords: true });
    const allowed = new Set(files.flatMap(file => [file.path, file.originalPath]));
    if (!names.ok || names.truncated || completeRecords(names.stdout).some(name => !allowed.has(name))) {
      throw new Error('스테이징 도중 커밋 대상이 변경되었습니다. 새로고침 후 다시 시도하세요.');
    }
    const patch = await read(['diff', '--cached', ...PATCH_FLAGS, '--stat', '--patch', '--unified=1', '--',
      '.', ':(exclude,glob,icase)**/.env*', ':(exclude,glob,icase)**/*.pem', ':(exclude,glob,icase)**/*.key',
      ':(exclude,glob,icase)**/id_rsa', ':(exclude,glob,icase)**/id_ed25519'], { maxChars: 24000 });
    if (!patch.ok || !patch.stdout.trim()) throw new Error('메시지를 작성할 변경 내용이 없습니다.');
    const message = String(await generate(model, patch.stdout.slice(0, 24000)) || '').trim();
    if (!message || message.length > 160 || /[\x00-\x1f`]/.test(message)) {
      throw new Error('모델이 유효한 한 줄 커밋 메시지를 반환하지 않았습니다.');
    }
    await checkHead();
    if (await indexTree() !== staged) throw new Error('스테이징이 변경되어 자동 커밋을 중단했습니다.');
    const result = await run(['commit', '-m', message]);
    return { ...result, action: 'auto_commit', message };
  } catch (error) {
    // Never reset the working tree, or overwrite an index changed while the model was running.
    try {
      await checkHead();
      if (await indexTree() !== staged) throw new Error('index_changed');
      if (original !== staged) await run(['read-tree', original]);
    } catch {
      throw new Error('자동 커밋 결과 또는 스테이징 상태가 달라졌습니다. 커밋 기록과 변경 목록을 확인하세요.');
    }
    throw error;
  }
}

async function gitActionArgs(read, action, input, paths) {
  if (['stage', 'unstage', 'revert', 'commit', 'switch', 'create_branch', 'pull'].includes(action)) {
    await checkExpectedState(read, action, input);
  }
  if (['stage', 'unstage', 'revert'].includes(action)) {
    if (!paths.length && input.all !== true && input.all !== 'true') throw new Error(`git_${action}_path_or_all_required`);
    const literals = literalPaths(paths);
    if (paths.length) {
      const status = await read(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...literals]);
      const files = parseShortStatus(status.stdout);
      const selected = new Set(files.flatMap(file => [file.path, file.originalPath]));
      const requested = new Set(paths);
      if (!status.ok || status.truncated || paths.some(file => !selected.has(file)) ||
        files.some(file => !requested.has(file.path))) throw new Error('git_changed_file_required');
    }
    if (action === 'stage') return paths.length ? ['add', '--', ...literals] : ['add', '--all'];
    // An explicit path preserves MERGE_HEAD and defaults to the empty tree before the first commit.
    if (action === 'unstage') return ['reset', '--', ...(paths.length ? literals : ['.'])];
    return ['restore', '--worktree', '--', ...(paths.length ? literals : ['.'])];
  }
  if (action === 'push') return pushArgs(read, input);
  if (action === 'fetch') return ['fetch', '--all'];
  if (action === 'pull') {
    const { upstreamRemote, upstreamBranch } = await trackingBranch(read);
    if (!upstreamRemote || !upstreamBranch) throw new Error('git_upstream_required');
    if (upstreamRemote !== '.' && !(await remotes(read)).includes(upstreamRemote)) throw new Error('git_invalid_remote');
    return ['fetch', '--', upstreamRemote, `refs/heads/${upstreamBranch}`];
  }
  if (action === 'switch' || action === 'create_branch') {
    const name = String(input.name || '').trim();
    if (!name || name === 'HEAD' || name.startsWith('-') || !(await read(['check-ref-format', `refs/heads/${name}`])).ok) {
      throw new Error('git_invalid_branch');
    }
    if (action === 'switch') {
      if (!(await read(['show-ref', '--verify', '--quiet', `refs/heads/${name}`])).ok) throw new Error('git_local_branch_required');
      return ['switch', '--no-overwrite-ignore', '--no-guess', '--', name];
    }
    const base = input.baseRef || 'HEAD';
    if (base !== 'HEAD' && (typeof base !== 'string' || !REF.test(base) ||
      !(await read(['show-ref', '--verify', '--quiet', base])).ok)) throw new Error('git_invalid_ref');
    return input.checkout === false ? ['branch', '--no-track', '--', name, base]
      : ['switch', '--no-overwrite-ignore', '--no-track', '-c', name, base];
  }
  return null;
}

async function runGitActionCommand(read, write, action, input, args) {
  const result = await write(args);
  if (action !== 'pull' || !result.ok) return result;
  // git pull cannot forward --no-overwrite-ignore. Check again after the network round trip.
  await checkExpectedState(read, action, input);
  return write(['merge', '--ff-only', '--no-overwrite-ignore', '--no-autostash', '--no-edit', '@{upstream}']);
}

module.exports = {
  normalizePathspecs, literalPaths, readGitHistory, readGitCommit, readFileDiff, upstreamInfo,
  safeBaseRef, gitActionArgs, runGitActionCommand, parseGitWorktrees, autoCommit
};
