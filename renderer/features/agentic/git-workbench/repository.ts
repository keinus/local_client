import { changes, checked, fileTarget, gitError, pushTarget } from './model';

export function fileName(path) {
  return String(path || '').split(/[\\/]/).filter(Boolean).pop() || path;
}

export async function readHistory(api, workspaceId, ref = 'HEAD', skip = 0) {
  return checked(await api.getAgenticGitHistory({ workspaceId, ref, skip, limit: 100, gitOnly: true }));
}

export async function readRepository(api, workspace, ref = 'HEAD', cached = null) {
  const workspaceId = workspace.id;
  if (workspace.kind === 'ssh') {
    const result = await api.getAgenticWorkspaceConnectionStatus({ workspaceId });
    if (result?.connection?.state !== 'connected') throw new Error('Agentic에서 SSH 작업 공간에 먼저 연결한 뒤 다시 시도하세요.');
  }
  const status = await api.getAgenticGitStatus({ workspaceId, gitOnly: true });
  if (status?.isRepo === false) return status;
  checked(status);
  const files = changes(status.files);
  const current = status.branch || 'detached';
  if (cached?.ok && current === cached.current && status.sha === cached.sha) {
    return { ...cached, ...status, files, target: pushTarget(status, cached.remotes) };
  }

  const [history, worktrees] = await Promise.all([
    readHistory(api, workspaceId, ref).catch(async error => {
      // A branch being inspected may have been removed since the previous refresh.
      if (ref !== 'HEAD' && gitError(error).includes('git_invalid_ref')) {
        ref = 'HEAD';
        return readHistory(api, workspaceId);
      }
      return { historyError: gitError(error), refs: [], commits: [], remotes: [] };
    }),
    api.listAgenticGitWorktrees({ workspaceId, gitOnly: true }).then(checked).catch(err => ({ error: gitError(err) }))
  ]);
  const refs = history.refs;
  const headRef = refs.find(b => b.kind === 'local' && b.name === current)?.ref || 'HEAD';
  const root = worktrees.repoRoot || status.repoRoot;
  const trees = (worktrees.worktrees || []).map(t => ({
    ...t, name: fileName(t.path), home: t.path === root || t.path.replaceAll('\\', '/') === root?.replaceAll('\\', '/')
  }));
  return {
    ...status, files, current, headRef, refs, trees, ssh: workspace.kind === 'ssh', treeError: worktrees.error,
    browsing: ref === 'HEAD' ? headRef : ref, commits: history.commits, hasMore: history.hasMore,
    remotes: history.remotes, historyError: history.historyError, historyTruncated: history.truncated,
    target: pushTarget(status, history.remotes)
  };
}

export async function performAction(api, workspaceId, repo, type, data, committed) {
  if ((type === 'push' || type === 'commitPush') && !repo.target) {
    throw new Error('푸시할 원격 브랜치를 확인하세요.');
  }
  if (repo.truncated && (['commit', 'commitPush'].includes(type) || (type === 'autoCommit' && !repo.statusDigest))) {
    throw new Error('변경 파일 목록이 잘려 커밋을 중단했습니다.');
  }
  const run = async (action, params = {}) => {
    const guard = ['stage', 'unstage', 'revert', 'commit', 'auto_commit', 'pull', 'switch', 'create_branch'].includes(action)
      ? { expectedBranch: repo.current, expectedHead: repo.sha || '' } : {};
    return checked(await api.runAgenticGitAction({ workspaceId, gitOnly: true, action, ...guard, ...params }));
  };
  switch (type) {
    case 'init': {
      const result = await api.initAgenticGitRepository({ workspaceId, gitOnly: true });
      if (result.canceled) return '';
      checked(result);
      return 'Git 저장소를 초기화했습니다.';
    }
    case 'stage':
    case 'unstage':
      await run(type, data.file ? fileTarget(data.file) : { all: true });
      return type === 'stage' ? '스테이징했습니다.' : '스테이징을 해제했습니다.';
    case 'discard':
    case 'discardAll':
      await run('revert', type === 'discardAll' ? { all: true } : fileTarget(data.file));
      return '변경을 되돌렸습니다.';
    case 'autoCommit': {
      const expected = repo.truncated ? { expectedStatusDigest: repo.statusDigest }
        : { expectedFiles: [...new Set(repo.files.map(file => file.path))] };
      const result = await run('auto_commit', { model: data.model, ...expected });
      return '전체 커밋 완료 · ' + result.message;
    }
    case 'commit':
    case 'commitPush':
      await run('commit', { message: data.message.trim() });
      committed();
      if (type === 'commit') return '커밋했습니다.';
      try {
        await run('push', repo.target);
        return '커밋하고 푸시했습니다.';
      } catch (err) {
        throw new Error('커밋은 완료했지만 푸시하지 못했습니다. ' + gitError(err));
      }
    case 'push':
      await run('push', repo.target);
      return '푸시했습니다.';
    case 'fetch':
    case 'pull':
      await run(type, type === 'pull' ? { expectedUpstream: repo.upstream || '' } : {});
      return type === 'fetch' ? '원격 정보를 가져왔습니다.' : '풀을 완료했습니다.';
    case 'switch':
      await run('switch', { name: data.name });
      return data.name + ' 브랜치로 전환했습니다.';
    case 'new':
      await run('create_branch', { name: data.name, baseRef: data.baseRef, checkout: data.checkout });
      return data.name + ' 브랜치를 만들었습니다.';
    case 'addTree':
      await run('create_worktree', { name: data.name, baseRef: data.baseRef });
      return '워크트리를 추가했습니다.';
    case 'remove':
      await run('remove_worktree', { targetPath: data.tree.path });
      return '워크트리를 제거했습니다.';
    case 'pr': {
      const result = await run('create_pr', { title: data.name, head: repo.current, body: '' });
      return '풀 리퀘스트를 만들었습니다. ' + (result.stdout || '').trim();
    }
    default:
      throw new Error('지원하지 않는 Git 작업입니다.');
  }
}
