import React from 'react';
import { Btn, Icon, Menu } from './controls';
import { fileName } from './repository';

function projectName(workspace) {
  return workspace?.displayName || fileName(workspace?.rootLabel) || '저장소 선택';
}

export function Toolbar({ workspace, workspaces, choose, pick, repo, busy, theme, toggleTheme,
  left, right, show, execute, refresh }) {
  const ready = !!repo?.ok;
  const canFetch = ready && repo.remotes.length > 0;
  const canPull = ready && !!repo.upstream;
  const canPush = ready && !!repo.target && !!repo.sha;
  const ahead = repo?.ahead || 0;
  const themeIcon = theme === 'dark' ? 'Sun' : 'Moon';
  const themeLabel = theme === 'dark' ? '밝은 테마' : '어두운 테마';
  const pushTitle = canPush ? (repo.target.publish ? '원격 브랜치 게시' : '푸시 · ' + ahead + '개') :
    '푸시할 원격 저장소와 브랜치를 확인하세요.';
  const push = () => show({ type: 'push' });
  const pull = () => show({ type: 'pull' });
  const fetch = () => execute('fetch');
  return <header className="toolbar">
    {ready && <Btn icon="PanelLeft" label="브랜치 열기" className="show-left" onClick={left} />}
    <h1><Icon name="GitFork" />Git 관리</h1>
    <span className="divider brand-divider" />
    <Menu className="project" label="저장소 선택" side="left" disabled={busy}
      trigger={<><Icon name="Folder" /><span title={workspace?.rootLabel} className="clip">{projectName(workspace)}</span><Icon name="ChevronDown" /></>}>
      <small>작업 공간</small>
      {workspaces.map(w => <Btn key={w.id} title={w.rootLabel} icon={workspace?.id === w.id ? 'Check' : 'FolderGit2'} onClick={() => choose(w)}>
        <span>{projectName(w)}{w.kind === 'ssh' && ' · SSH'}<small>{w.rootLabel}</small></span>
      </Btn>)}
      <hr /><Btn icon="FolderOpen" onClick={pick}>작업 폴더 열기</Btn>
      {ready && <Btn icon="PanelTop" onClick={() => show({ type: 'trees' })}>워크트리 관리</Btn>}
    </Menu>
    <div className="tools">
      {ready && <>
        <Btn className="net fetch" icon="Download" label="가져오기" disabled={busy || !canFetch} onClick={fetch}><span>가져오기</span></Btn>
        <Btn className="net pull" icon="ArrowDownToLine" label="풀" disabled={busy || !canPull} onClick={pull}><span>풀</span></Btn>
        <Btn className="net push" icon="ArrowUpFromLine" label={pushTitle} disabled={busy || !canPush} onClick={push}>
          <span>푸시</span>{ahead > 0 && <span className="push-count"><Icon name="ArrowUp" />{ahead}</span>}
        </Btn>
        <span className="divider tools-divider" />
      </>}
      <Btn icon="RefreshCw" className={'refresh ' + (busy ? 'spinning' : '')} label="새로고침" onClick={refresh} disabled={busy} />
      <Btn icon={themeIcon} className="theme" label={themeLabel} onClick={toggleTheme} />
      {ready && <>
        <Btn icon="PanelRight" label="Git 변경 내용 열기" className="show-right" onClick={right} />
        <Menu className="dots" label="Git 관리 메뉴" trigger={<Icon name="Ellipsis" />} disabled={busy}>
          <Btn icon="Plus" disabled={!repo.refs.length} onClick={() => show({ type: 'new' })}>새 브랜치</Btn>
          <Btn icon="PanelTop" onClick={() => show({ type: 'trees' })}>워크트리 관리</Btn>
          {!repo.ssh && <Btn icon="GitPullRequest" disabled={!canPull || ahead > 0} onClick={() => show({ type: 'pr' })}>풀 리퀘스트 만들기</Btn>}
          <hr />
          <Btn icon="Download" disabled={!canFetch} onClick={fetch}>가져오기</Btn>
          <Btn icon="ArrowDownToLine" disabled={!canPull} onClick={pull}>풀</Btn>
          <Btn icon="ArrowUpFromLine" disabled={!canPush} onClick={push}>푸시 ({ahead})</Btn>
          <hr /><Btn icon="RefreshCw" onClick={refresh}>새로고침</Btn>
          <Btn icon={themeIcon} onClick={toggleTheme}>{themeLabel}</Btn>
        </Menu>
      </>}
    </div>
  </header>;
}

export function Status({ repo, browse, right, busy }) {
  return <footer className="status">
    {repo?.ok && <>
      <Btn icon="GitBranch" label="현재 브랜치 기록 보기" onClick={() => browse(repo.headRef)}><span className="clip">{repo.current}</span></Btn>
      <span className="divider" />
      <Btn className="tracking" label={'보낼 커밋 ' + repo.ahead + '개 · 받을 커밋 ' + repo.behind + '개'} onClick={() => browse(repo.headRef)}>
        <Icon name="ArrowUp" />{repo.ahead || 0}<Icon name="ArrowDown" />{repo.behind || 0}
      </Btn>
      <span className="divider" />
      <span className="upstream clip">{repo.upstream || '추적 브랜치 없음'}</span>
      <Btn className="mobile-changes" icon="FileDiff" onClick={right}>변경 {repo.counts.files}</Btn>
    </>}
    <span className="summary" role="status">{busy || (repo?.ok && (repo.clean ? '변경 사항 없음' : '변경 파일 ' + repo.counts.files + '개'))}</span>
  </footer>;
}
