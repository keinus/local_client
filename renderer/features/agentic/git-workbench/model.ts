export function describeFile(file) {
  const slash = file.path.lastIndexOf('/');
  return { ...file, name: file.path.slice(slash + 1), dir: file.path.slice(0, Math.max(0, slash)) };
}

// A partially staged file has two independent comparisons, even though its path is identical.
export function changes(entries) {
  const staged = [];
  const working = [];
  for (const entry of entries) {
    const file = describeFile(entry);
    const [index, tree] = file.xy;
    const conflict = /^(?:DD|AU|UD|UA|DU|AA|UU)$/.test(file.xy);
    if (file.staged && !conflict) staged.push({ ...file, scope: 'staged', kind: index });
    if (file.unstaged || file.untracked || conflict) {
      working.push({
        ...file, conflict, scope: file.untracked ? 'untracked' : 'unstaged',
        kind: conflict ? 'U' : file.untracked ? 'A' : tree
      });
    }
  }
  return [...staged, ...working];
}

export function fileTarget(file) {
  const literal = path => path.startsWith(':') ? ':(literal)' + path : path;
  return file.originalPath && (file.kind === 'R' || file.status === 'R')
    ? { paths: [literal(file.originalPath), literal(file.path)] }
    : { path: literal(file.path) };
}

export function pushTarget(status, remotes) {
  const { branch, upstreamRemote, upstreamBranch } = status;
  if (!branch || branch === 'detached') return null;
  if (upstreamRemote && upstreamBranch && remotes.includes(upstreamRemote)) {
    return { remote: upstreamRemote, branch: upstreamBranch, sourceBranch: branch };
  }
  if (status.upstream || remotes.length !== 1) return null;
  return { publish: true, remote: remotes[0], branch };
}

// Each occupied lane points to a commit expected later in topological order.
// Reuse the first parent's lane unless another branch is already leading there.
export function graphRows(commits) {
  const lanes: string[] = [];
  return commits.map(commit => {
    const incoming = lanes.map((sha, lane) => sha ? lane : -1).filter(lane => lane >= 0);
    const free = () => lanes.includes('') ? lanes.indexOf('') : lanes.length;
    const lane = lanes.includes(commit.sha) ? lanes.indexOf(commit.sha) : free();
    lanes[lane] = '';
    const targets = commit.parents.map((parent, i) => {
      const existing = lanes.indexOf(parent);
      const target = existing !== -1 ? existing : i === 0 ? lane : free();
      lanes[target] = parent;
      return target;
    });
    return { lane, incoming, targets };
  });
}

type Line = { no: number, op: string, text: string };
type PatchRow = { left?: Line, right?: Line, header?: string };

export function parsePatch(patch, split) {
  const rows: PatchRow[] = [];
  let oldLine = 0, newLine = 0, added = 0, deleted = 0;
  let inHunk = false;
  let before: Line[] = [], after: Line[] = [];
  function flush() {
    for (let i = 0; i < Math.max(before.length, after.length); i += 1) {
      rows.push({ left: before[i], right: after[i] });
    }
    before = [];
    after = [];
  }
  for (const line of patch.split(/\r?\n/)) {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (match) {
      flush();
      inHunk = true;
      oldLine = Number(match[1]);
      newLine = Number(match[2]);
      rows.push({ header: line });
    } else if (line.startsWith('diff --')) {
      flush();
      inHunk = false;
    } else if (inHunk) {
      const op = line[0];
      const text = line.slice(1);
      if (op === '-') {
        const left = { no: oldLine++, op, text };
        deleted += 1;
        if (split) before.push(left);
        else rows.push({ left });
      } else if (op === '+') {
        const right = { no: newLine++, op, text };
        added += 1;
        if (split) after.push(right);
        else rows.push({ right });
      } else if (op === ' ') {
        flush();
        rows.push({ left: { no: oldLine++, op, text }, right: { no: newLine++, op, text } });
      } else if (op === '\\') {
        flush();
        rows.push({ header: line });
      }
    }
  }
  flush();
  return { rows, added, deleted, binary: /^(?:Binary files .* differ|GIT binary patch)/m.test(patch) };
}

export function gitError(result) {
  const messages = {
    git_unavailable: 'Git을 찾을 수 없습니다. Git 설치와 실행 경로를 확인하세요.',
    git_repo_outside_workspace: '상위 폴더에 Git 저장소가 있습니다. 저장소 루트 폴더를 열어 주세요.',
    git_repo_required: '이 작업 공간에는 Git 저장소가 없습니다.',
    gh_unavailable: '풀 리퀘스트를 만들려면 GitHub CLI가 필요합니다.'
  };
  const message = messages[result?.code] || String(result?.stderr || result?.error || result?.message ||
    result?.stdout || 'Git 작업을 완료하지 못했습니다.').trim();
  if (/git_(branch|head|upstream)_changed/.test(message)) return '브랜치나 커밋이 바뀌어 작업을 중단했습니다. 최신 상태를 확인하세요.';
  if (message.includes('ssh_workspace_not_connected')) return 'Agentic에서 SSH 작업 공간에 먼저 연결한 뒤 다시 시도하세요.';
  if (message.includes('git_invalid_branch')) return '사용할 수 없는 브랜치 이름입니다.';
  return message;
}

export function checked(result) {
  if (!result?.ok) throw new Error(gitError(result));
  return result;
}
