import React, { useState } from 'react';
import { Btn, FileType, Fold, Icon, Menu, Search } from './controls';

export function Branches({ repo, browsing, browse, show, close, busy }) {
  const [query, setQuery] = useState('');
  const match = name => name.toLowerCase().includes(query.trim().toLowerCase());
  const refs = repo.refs.filter(b => match(b.name));
  const locals = refs.filter(b => b.kind === 'local');
  const tags = refs.filter(b => b.kind === 'tag');
  const remotes = new Map<string, any[]>();
  for (const branch of refs.filter(b => b.kind === 'remote')) {
    const remote = branch.name.split('/')[0];
    if (!remotes.has(remote)) remotes.set(remote, []);
    remotes.get(remote).push(branch);
  }
  const trees = repo.trees.filter(t => match(t.name) || match(t.branch));
  function entry(branch) {
    const { ref, name, kind } = branch;
    const current = kind === 'local' && name === repo.current;
    return <button key={ref} className="branch-row" aria-current={browsing === ref} title={name + ' 기록 보기'}
      onClick={() => browse(ref)} onDoubleClick={() => {
        if (kind === 'local' && !current && !busy) show({ type: 'switch', name });
      }}>
      <Icon name={kind === 'tag' ? 'Tag' : 'GitBranch'} />
      <span className="clip">{kind === 'remote' ? name.slice(name.indexOf('/') + 1) : name}</span>
      {current && <Icon name="Check" className="current" />}
    </button>;
  }
  return <aside className="branches" aria-label="브랜치 탐색">
    <header className="pane-head"><h2>브랜치</h2>
      <Btn icon="Plus" label="새 브랜치" disabled={busy || !repo.refs.length} onClick={() => show({ type: 'new' })} />
      <Btn icon="X" className="close-nav" label="브랜치 닫기" onClick={close} />
    </header>
    <Search label="브랜치 검색" value={query} set={setQuery} />
    <div className="tree-scroll">
      {!!locals.length && <Fold name="로컬" force={!!query}>{locals.map(entry)}</Fold>}
      {!!remotes.size && <Fold name="원격" force={!!query}>
        {[...remotes].map(([remote, items]) => <Fold key={remote} name={remote} icon="Folder" force={!!query} className="nested">
          {items.map(entry)}
        </Fold>)}
      </Fold>}
      {(!query || !!tags.length) && <Fold name="태그" icon="Tag" open={false} force={!!query} className="separated">
        {tags.length ? tags.map(entry) : <p className="note">태그가 없습니다.</p>}
      </Fold>}
      {(!query || !!trees.length) && <Fold name="워크트리" icon="PanelTop" open={false} force={!!query}>
        {trees.map(t => <button key={t.path} className="branch-row" title={t.path} onClick={() => {
          if (t.branch) browse('refs/heads/' + t.branch);
          else show({ type: 'trees' });
        }}><Icon name="FolderGit2" /><span className="clip">{t.name}</span></button>)}
        <Btn icon="Settings" className="link" onClick={() => show({ type: 'trees' })}>워크트리 관리</Btn>
      </Fold>}
      {query && !refs.length && !trees.length && <p className="note">검색 결과가 없습니다.</p>}
    </div>
  </aside>;
}

const statusLabels = { M: '수정', A: '추가', D: '삭제', R: '이름 변경', C: '복사', U: '충돌', T: '유형 변경' };

export function Changes({ repo, model, message, setMessage, show, openFile, stage, commit, active, close, browse, busy }) {
  const staged = repo.files.filter(f => f.scope === 'staged');
  const rest = repo.files.filter(f => f.scope !== 'staged');
  const conflicts = repo.hasConflicts || rest.some(f => f.conflict);
  const autoCommitReason = busy ? 'Git 작업이 진행 중입니다. 완료 후 다시 시도하세요.'
    : !model?.trim() ? 'Agentic 모델을 선택하세요.'
    : conflicts ? 'Git 충돌을 먼저 해결하세요.'
    : repo.truncated && !repo.statusDigest ? '전체 변경 목록을 확인할 수 없습니다. 변경 파일 수를 줄이고 새로고침하세요.'
    : !repo.files.length && !repo.truncated ? '커밋할 변경 사항이 없습니다.' : '';
  const canCommit = !busy && !conflicts && !repo.truncated && staged.length > 0 && !!message.trim();
  function group(files, isStaged) {
    const action = isStaged ? '스테이징 해제' : '스테이징';
    const icon = isStaged ? 'Minus' : 'Plus';
    const all = <Btn icon={icon} label={'모두 ' + action} disabled={busy || !files.length || repo.truncated}
      onClick={() => stage(null, !isStaged)} />;
    return <Fold className="files" name={isStaged ? '스테이징된 변경 내용' : '변경 내용'} count={files.length} action={all}>
      {files.map(file => <div key={file.path} className={'change-file ' + (active === file ? 'chosen' : '')}>
        <button aria-label={file.path + ' ' + (isStaged ? '스테이징된 ' : '') + '변경 비교'}
          title={file.path + ' 비교'} className="file-main" onClick={() => openFile(file)}>
          <FileType file={file} />
          <span className="file-info"><strong className="clip">{file.name}</strong><span className="path clip">{file.dir}</span></span>
          {!isStaged && <span className={'flag ' + file.kind} title={statusLabels[file.kind]}>{file.kind}</span>}
        </button>
        <Btn icon={icon} label={file.path + ' ' + action} disabled={busy} onClick={() => stage(file)} />
      </div>)}
      {!files.length && <p className="note">{isStaged ? '파일 옆의 +로 커밋할 항목을 추가하세요.' : '남은 변경 사항이 없습니다.'}</p>}
    </Fold>;
  }
  return <aside className="changes" aria-label="Git 변경 내용">
    <header className="pane-head"><h2>Git 변경 내용</h2>
      <Menu className="dots" trigger={<Icon name="Ellipsis" />} label="변경 내용 메뉴" disabled={busy}>
        <Btn icon="FileDiff" disabled={!repo.files.length} onClick={() => openFile(repo.files[0])}>변경 내용 비교</Btn>
        <Btn icon="Plus" disabled={!rest.length || repo.truncated} onClick={() => stage(null, true)}>모두 스테이징</Btn>
        <Btn icon="Minus" disabled={!staged.length || repo.truncated} onClick={() => stage(null, false)}>모두 스테이징 해제</Btn>
        <hr />
        <Btn className="danger" icon="Undo2" disabled={repo.truncated || conflicts || !rest.some(f => !f.untracked)}
          onClick={() => show({ type: 'discardAll' })}>추적 중인 변경 되돌리기</Btn>
      </Menu>
      <Btn icon="X" label="변경 내용 닫기" className="close-changes" onClick={close} />
    </header>
    <div className="compose">
      <Menu className="checkout" label="현재 브랜치 전환" disabled={busy}
        trigger={<><Icon name="GitBranch" /><span className="clip">{repo.current}</span><Icon name="ChevronDown" /></>}>
        <small>체크아웃할 브랜치</small>
        {repo.refs.filter(b => b.kind === 'local').map(b => <Btn key={b.ref} icon={b.name === repo.current ? 'Check' : 'GitBranch'}
          onClick={() => b.name === repo.current ? browse(b.ref) : show({ type: 'switch', name: b.name })}>{b.name}</Btn>)}
        <hr /><Btn icon="Plus" disabled={!repo.refs.length} onClick={() => show({ type: 'new' })}>새 브랜치</Btn>
      </Menu>
      <Btn className="auto-commit" icon="GitCommitHorizontal"
        disabled={!!autoCommitReason}
        label={autoCommitReason || 'AI 전체 커밋 · ' + model}
        aria-label="AI 전체 커밋" aria-description={autoCommitReason || undefined}
        onClick={() => show({ type: 'autoCommit', model })}>AI 전체 커밋</Btn>
      <textarea spellCheck="false" aria-label="커밋 메시지" placeholder="커밋 메시지 입력" maxLength={4000}
        value={message} disabled={busy} onChange={e => setMessage(e.target.value)} onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canCommit && !e.nativeEvent.isComposing) {
            e.preventDefault();
            commit();
          }
        }} />
      <div className={'commit-btn ' + (!canCommit ? 'muted' : '')}>
        <button className="primary-commit" disabled={!canCommit} onClick={commit}
          title={conflicts ? '먼저 충돌을 해결하세요.' : '현재 브랜치에 커밋 (Ctrl+Enter)'}>스테이징된 항목 커밋 ({staged.length})</button>
        <Menu trigger={<Icon name="ChevronDown" />} label="커밋 옵션" className="commit-options" disabled={busy}>
          <Btn icon="GitCommitHorizontal" disabled={!canCommit} onClick={commit}>스테이징된 항목 커밋</Btn>
          <Btn icon="ArrowUp" disabled={!canCommit || !repo.target} onClick={() => show({ type: 'commitPush' })}>커밋 후 푸시</Btn>
        </Menu>
      </div>
    </div>
    {repo.truncated && <div className="list-warning">변경 파일이 많아 일부만 표시합니다. {repo.statusDigest
      ? 'AI 전체 커밋에는 표시되지 않은 변경도 포함됩니다.' : '전체 목록을 확인할 수 없어 커밋할 수 없습니다.'}</div>}
    {conflicts && <div className="list-warning">충돌을 해결한 파일을 스테이징하세요.</div>}
    {repo.files.length ? <div className="file-scroll">{group(staged, true)}{group(rest, false)}</div> :
      <div className="empty"><Icon name="CircleCheck" size={30} /><strong>변경 사항이 없습니다.</strong>
        <Btn onClick={() => browse(repo.headRef)}>커밋 기록 보기</Btn></div>}
  </aside>;
}
