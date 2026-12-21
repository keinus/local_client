import React, { useState } from 'react';
import { Btn, Icon, Modal } from './controls';

export function ActionDialog({ dialog, close, repo, apply, show }) {
  const { type, name, file } = dialog;
  const target = repo.target && repo.target.remote + '/' + repo.target.branch;
  const branch = type === 'new';
  const tree = type === 'addTree';
  const [input, setInput] = useState(type === 'pr' ? repo.commits.find(c => c.sha.startsWith(repo.sha))?.subject || '' : '');
  const [baseRef, setBase] = useState(repo.headRef);
  const [checkout, setCheckout] = useState(true);
  const [error, setError] = useState('');
  const confirm = {
    switch: ['브랜치 전환', repo.current + '에서 ' + name + ' 브랜치로 전환합니다. 덮어쓸 변경이 있으면 전환을 중단합니다.', '전환'],
    push: ['푸시', repo.current + ' 브랜치를 ' + target + '에 푸시합니다.' +
      (repo.target?.publish ? ' 이 원격 브랜치를 추적하도록 설정합니다.' : ''), '푸시'],
    pull: ['풀', repo.upstream + '에서 변경을 받아옵니다. 병합 커밋 없이 업데이트할 수 있을 때만 적용합니다.', '풀'],
    autoCommit: ['AI 전체 커밋', (repo.repoRoot || '현재 저장소') + '의 ' + repo.current + ' 브랜치에 새 파일과 부분 스테이징된 파일을 포함한 변경 ' +
      (repo.truncated ? '전체를 스테이징합니다. 목록에 표시되지 않은 파일도 포함됩니다.' :
        new Set(repo.files.map(f => f.path)).size + '개를 모두 스테이징합니다.') + ' 파일명과 변경 내용 일부를 ' + dialog.model +
      ' 모델에 보내 메시지를 작성하고 바로 커밋합니다. 직접 입력한 메시지는 유지하며 푸시하지 않습니다.', '전체 스테이징 및 커밋'],
    commitPush: ['커밋 후 푸시', '스테이징된 파일 ' + repo.files.filter(f => f.scope === 'staged').length +
      '개를 ' + repo.current + '에 커밋한 다음 ' + target + '에 푸시합니다.', '커밋 후 푸시'],
    discard: ['변경 되돌리기', '“' + file?.path + '”의 스테이징하지 않은 변경을 버립니다. 되돌릴 수 없습니다.', '되돌리기'],
    discardAll: ['변경 되돌리기', '모든 추적 파일에서 스테이징하지 않은 변경을 버립니다. 새 파일과 스테이징한 내용은 유지됩니다. 이 작업은 되돌릴 수 없습니다.', '모두 되돌리기'],
    remove: ['워크트리 제거', '“' + dialog.tree?.path + '” 워크트리 폴더를 제거합니다. 커밋하지 않은 변경이 있으면 중단합니다.', '제거']
  }[type];

  function buttons(text, destructive = false) {
    return <div className="dialog-actions">
      <Btn onClick={close}>취소</Btn>
      <button type="submit" className={destructive ? 'red-btn' : 'blue-btn'}>{text}</button>
    </div>;
  }
  if (confirm) return <Modal title={confirm[0]} close={close}>
    <form onSubmit={e => { e.preventDefault(); apply(type, dialog); }}>
      <p>{confirm[1]}</p>
      {buttons(confirm[2], ['discard', 'discardAll', 'remove'].includes(type))}
    </form>
  </Modal>;
  if (type === 'trees') return <Modal title="워크트리 관리" close={close}>
    {repo.trees.map(t => <div className="tree-item" key={t.path}>
      <Icon name="FolderGit2" />
      <span><strong>{t.name}</strong><small>{t.branch || t.head.slice(0, 7)} · {t.path}</small></span>
      {t.home ? <small>현재</small> : t.managed && <Btn icon="Trash2" label={t.name + ' 제거'}
        onClick={() => show({ type: 'remove', tree: t })} />}
    </div>)}
    {repo.treeError && <p className="danger">{repo.treeError}</p>}
    <div className="dialog-actions"><Btn onClick={close}>닫기</Btn>
      {!repo.ssh && <Btn className="blue-btn" icon="Plus" disabled={!repo.sha} onClick={() => show({ type: 'addTree' })}>워크트리 추가</Btn>}
    </div>
  </Modal>;

  function submit(e) {
    e.preventDefault();
    const name = input.trim();
    if (!name) return setError('내용을 입력하세요.');
    if (branch && repo.refs.some(b => b.kind === 'local' && b.name === name)) return setError('이미 존재하는 브랜치입니다.');
    if (tree && !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) return setError('영문이나 숫자로 시작하고 영문, 숫자, 점, 밑줄, 하이픈만 사용하세요.');
    if (tree && repo.trees.some(t => t.name === name)) return setError('같은 이름의 워크트리가 있습니다.');
    apply(type, { name, baseRef, checkout });
  }
  const title = branch ? '새 브랜치' : tree ? '워크트리 추가' : '풀 리퀘스트 만들기';
  return <Modal title={title} close={close}>
    <form onSubmit={submit}>
      {type === 'pr' && <p>GitHub에서 {repo.current} 브랜치를 기본 브랜치에 병합하는 풀 리퀘스트를 만듭니다.</p>}
      <label>{branch ? '브랜치 이름' : tree ? '워크트리 이름' : '제목'}
        <input autoComplete="off" maxLength={branch || tree ? 80 : 140} value={input}
          placeholder={branch ? 'feature/new-search' : tree ? 'search-review' : '변경 사항 요약'}
          onChange={e => { setInput(e.target.value); setError(''); }} />
      </label>
      {(branch || tree) && <label>기준 브랜치
        <select value={baseRef} onChange={e => setBase(e.target.value)}>
          {repo.headRef === 'HEAD' && <option value="HEAD">HEAD</option>}
          {repo.refs.map(b => <option key={b.ref} value={b.ref}>{b.name}{b.kind === 'tag' ? ' (태그)' : ''}</option>)}
        </select>
      </label>}
      {branch && <label className="check">
        <input type="checkbox" checked={checkout} onChange={e => setCheckout(e.target.checked)} />만든 브랜치로 전환
      </label>}
      {tree && <div className="dialog-note"><Icon name="Info" />선택한 커밋에서 분리된 HEAD로 작업 폴더를 만듭니다.</div>}
      {error && <p role="alert" className="danger">{error}</p>}
      {buttons(tree ? '추가' : '만들기')}
    </form>
  </Modal>;
}
