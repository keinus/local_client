import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ActionDialog } from './action-dialog';
import { Btn, Icon } from './controls';
import { Diff } from './diff';
import { History } from './history';
import { gitError } from './model';
import { Branches, Changes } from './panels';
import { performAction, readHistory, readRepository } from './repository';
import { Status, Toolbar } from './toolbar';
const styles: string = require('./workbench.css');

function Welcome({ workspace, repo, busy, pick, execute, refresh }) {
  const loading = !!busy;
  return <section className="empty welcome">
    <Icon name={loading ? 'GitFork' : 'FolderGit2'} size={34} />
    <h2>{busy || (workspace ? gitError(repo) : 'Git 저장소 열기')}</h2>
    {!loading && <>
      <p>{workspace?.rootLabel || '기존 작업 공간을 선택하거나 Git 저장소가 있는 폴더를 열어 주세요.'}</p>
      {repo?.canInit && <Btn icon="GitBranch" onClick={() => execute('init')}>Git 저장소 초기화</Btn>}
      <Btn icon="FolderOpen" onClick={pick}>작업 폴더 열기</Btn>
      {workspace && !repo?.canInit && <Btn icon="RefreshCw" onClick={refresh}>다시 시도</Btn>}
    </>}
  </section>;
}

function Workbench({ session, host, theme, workspace, workspaces, choose, initialError, reloadList, diffSelection, projectStatus }) {
  const api = host.getAppApi();
  const workspaceId = workspace?.id;
  const [repo, setRepo] = useState<any>(null);
  const [busy, setBusy] = useState(workspace ? '저장소를 불러오는 중…' : '');
  const [dialog, show] = useState<any>(null);
  const [drawer, setDrawer] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, select] = useState('');
  const [diff, setDiff] = useState<any>(diffSelection ? { ...diffSelection, focusOnOpen: true } : null);
  const [error, setError] = useState(initialError);
  const [toast, setToast] = useState('');
  const [message, setDraft] = useState(session.drafts.get(workspaceId) || '');
  const [readingHistory, setReadingHistory] = useState(false);
  const historyRequest = useRef(0);
  const live = useRef(true);
  const timeout = useRef<number>(undefined);
  const previousProjectStatus = useRef(projectStatus);

  function setMessage(text) {
    if (text) session.drafts.set(workspaceId, text);
    else session.drafts.delete(workspaceId);
    setDraft(text);
  }

  function notify(text) {
    window.clearTimeout(timeout.current);
    setToast(text);
    timeout.current = window.setTimeout(() => setToast(''), 3000);
  }

  async function refresh(ref = repo?.browsing || 'HEAD', cached = null) {
    if (!workspace) return reloadList();
    historyRequest.current += 1;
    setReadingHistory(false);
    setBusy('저장소를 불러오는 중…');
    try {
      const next = await readRepository(api, workspace, ref, cached);
      if (!live.current) return;
      setRepo(next);
      const first = next.ok && next.files[0];
      if (!repo && !diffSelection && first) setDiff({ path: first.path, scope: first.scope });
    } catch (err) {
      if (live.current) setRepo({ ok: false, error: gitError(err) });
    } finally {
      if (live.current) setBusy('');
    }
  }

  useEffect(() => {
    if (workspace) void refresh('HEAD');
    return () => {
      live.current = false;
      historyRequest.current += 1;
      window.clearTimeout(timeout.current);
    };
  }, [workspaceId]);

  useEffect(() => {
    if (previousProjectStatus.current === projectStatus) return;
    previousProjectStatus.current = projectStatus;
    if (!busy && projectStatus?.workspaceId === workspaceId) void refresh();
  }, [projectStatus]);

  function closeDiff() {
    setDiff(null);
    setExpanded(false);
  }

  function escape(e) {
    if (e.defaultPrevented || e.key !== 'Escape' || dialog) return;
    if (drawer) setDrawer('');
    else if (expanded) setExpanded(false);
    else if (diff) closeDiff();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  async function pick() {
    setError('');
    setBusy('작업 폴더를 선택하는 중…');
    try {
      const next = await host.browseWorkspace();
      if (live.current && next) choose(next);
    } catch (err) {
      setError(gitError(err));
    } finally {
      setBusy('');
    }
  }

  async function browse(ref, append = false) {
    if (busy) return;
    const request = ++historyRequest.current;
    if (!append) {
      closeDiff();
      setDrawer('');
      select('');
      setQuery('');
    }
    setReadingHistory(true);
    setError('');
    try {
      const history = await readHistory(api, workspaceId, ref, append ? repo.commits.length : 0);
      if (request !== historyRequest.current) return;
      const commits = append ? [...repo.commits, ...history.commits] : history.commits;
      setRepo({
        ...repo, browsing: ref, commits, refs: history.refs, hasMore: history.hasMore && !!history.commits.length,
        historyError: '', historyTruncated: history.truncated
      });
    } catch (err) {
      if (request === historyRequest.current) setError(gitError(err));
    } finally {
      if (request === historyRequest.current) setReadingHistory(false);
    }
  }

  async function execute(type, data: any = {}) {
    if (!workspaceId || busy || session.pending) return;
    show(null);
    setError('');
    setBusy(type === 'autoCommit' ? '전체 스테이징 및 AI 커밋 진행 중…' : 'Git 작업을 실행하는 중…');
    historyRequest.current += 1;
    setReadingHistory(false);
    const filesOnly = ['stage', 'unstage', 'discard', 'discardAll'].includes(type);
    let ref = repo?.browsing || 'HEAD';
    const writing = performAction(api, workspaceId, repo, type, { ...data, message }, () => {
      setMessage('');
      ref = 'HEAD';
    });
    // A user can leave the screen and return while a Git command is still running.
    session.pending = writing.catch(() => {});
    try {
      const text = await writing;
      if (!live.current) return;
      if (text) notify(text);
      if (type === 'new') ref = 'refs/heads/' + data.name;
      if (['switch', 'pull', 'commit', 'commitPush', 'autoCommit'].includes(type)) ref = 'HEAD';
      if (ref !== repo?.browsing || ['pull', 'commit', 'commitPush', 'autoCommit', 'switch'].includes(type)) {
        select('');
        setQuery('');
        closeDiff();
      } else if (filesOnly && !diff?.commit) {
        if (type === 'stage' || type === 'unstage') {
          setDiff(old => old && (!data.file || old.path === data.file.path) ?
            { path: old.path, scope: type === 'stage' ? 'staged' : 'unstaged' } : old);
        } else closeDiff();
      }
    } catch (err) {
      if (live.current) setError(gitError(err));
    } finally {
      session.pending = null;
      host.onGitChanged(workspaceId);
      if (live.current) await refresh(ref, filesOnly ? repo : null);
    }
  }

  async function copy(sha) {
    try {
      await navigator.clipboard.writeText(sha);
      notify('커밋 ID를 복사했습니다.');
    } catch {
      setError('클립보드에 복사하지 못했습니다. ' + sha);
    }
  }

  const ready = !!repo?.ok;
  const files = diff?.files || repo?.files || [];
  const index = diff?.commit ? diff.index : files.findIndex(f =>
    f.path === diff?.path && (f.scope === diff.scope || f.scope === 'untracked' && diff.scope === 'unstaged'));
  const active = files[index];
  const openFile = file => { setDrawer(''); setDiff({ path: file.path, scope: file.scope }); };
  const stage = (file, all) => execute((file ? file.scope !== 'staged' : all) ? 'stage' : 'unstage', { file });
  const toggle = panel => { setExpanded(false); setDrawer(drawer === panel ? '' : panel); };
  const right = () => toggle('changes');
  const expand = () => setExpanded(!expanded);
  const close = () => setDrawer('');
  const locked = !!busy;
  return <div className={'app ' + (expanded ? 'expanded ' : '') + (drawer ? 'show-' + drawer : '')} data-theme={theme} aria-busy={locked} onKeyDown={escape}>
    <Toolbar {...{ workspace, workspaces, choose, pick, repo, theme, show, execute, right }} toggleTheme={host.toggleTheme}
      left={() => toggle('branches')} busy={locked} refresh={() => { setError(''); void refresh(); }} />
    {drawer && <button className="scrim" aria-label="패널 닫기" onClick={close} />}
    {ready ? <>
      <Branches {...{ repo, browse, show, close }} browsing={repo.browsing} busy={locked} />
      <main>
        <History {...{ repo, query, setQuery, select, selected, api, workspaceId, browse, copy, expanded, expand }}
          busy={locked || readingHistory} hidden={!!active} more={() => browse(repo.browsing, true)} onFile={setDiff} />
        {active && <Diff {...{ api, workspaceId, files, index, stage, expanded, expand }} file={active} commit={diff.commit}
          close={closeDiff} busy={locked} focusOnOpen={diff.focusOnOpen}
          move={i => diff.commit ? setDiff({ ...diff, index: i }) : openFile(files[i])}
          discard={file => show({ type: 'discard', file })} />}
      </main>
      <Changes model={host.getModel()} {...{ repo, message, setMessage, show, openFile, stage, active, close, browse }} busy={locked} commit={() => execute('commit')} />
    </> : <Welcome {...{ workspace, repo, busy, pick, execute }} refresh={() => refresh()} />}
    <Status {...{ repo, browse, right }} busy={busy || (readingHistory ? '기록을 불러오는 중…' : '')} />
    {dialog && ready && <ActionDialog key={dialog.type} {...{ repo, dialog, show }} close={() => show(null)} apply={execute} />}
    {error && <div className="notice" role="alert">
      <Icon name="TriangleAlert" /><p>{error}</p><Btn icon="X" label="오류 닫기" onClick={() => setError('')} />
    </div>}
    <div className={'toast ' + (toast ? 'visible' : '')} role="status" aria-live="polite">
      {toast && <><Icon name="CircleCheck" />{toast}</>}
    </div>
  </div>;
}

function GitScreen({ host, session, projectId, status, diffSelection }) {
  const [theme, setTheme] = useState(host.getTheme);
  const [list, setList] = useState<any>(null);
  const [revision, reload] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(host.getTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [host]);
  useEffect(() => {
    let active = true;
    async function open() {
      try {
        await session.pending;
        const result = await host.listWorkspaces(projectId);
        if (active) setList(result);
      } catch (err) {
        if (active) setList({ workspaces: [], error: gitError(err) });
      }
    }
    void open();
    return () => { active = false; };
  }, [host, session, projectId, revision]);
  if (!list) return <div className="app" data-theme={theme}><div className="empty welcome">작업 공간을 불러오는 중…</div></div>;
  function choose(workspace) {
    setList({ workspaceId: workspace.id, workspaces: [workspace, ...list.workspaces.filter(w => w.id !== workspace.id)] });
  }
  return <Workbench key={list.workspaceId || 'empty'} {...{ host, session, theme, choose }} workspaces={list.workspaces}
    workspace={list.workspaces.find(w => w.id === list.workspaceId)} initialError={list.error || ''}
    diffSelection={list.workspaceId === projectId ? diffSelection : null} projectStatus={status}
    reloadList={() => { setList(null); reload(revision + 1); }} />;
}

export function createGitFeature(host) {
  let view: HTMLElement;
  let root: ReturnType<typeof createRoot>;
  let selection;
  let open = false;
  const session = { drafts: new Map(), pending: null };
  return {
    open(panel: HTMLElement, { projectId, connectionState, status, diffSelection }) {
      if (view !== panel) {
        root?.unmount();
        view = panel;
        root = createRoot(panel.attachShadow({ mode: 'open' }));
      }
      if (!open || diffSelection) selection = diffSelection;
      open = true;
      root.render(<><style>{styles}</style><GitScreen key={projectId + ':' + connectionState} {...{ host, session, projectId, status }}
        diffSelection={selection} /></>);
    },
    close() {
      if (!open) return;
      open = false;
      root.render(null);
    }
  };
}
