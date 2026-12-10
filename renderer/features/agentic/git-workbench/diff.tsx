import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Btn, Delta, Icon } from './controls';
import { checked, fileTarget, gitError, parsePatch } from './model';

function Code({ row, numbers = null }) {
  if (!row) return <div className="code-cell placeholder" />;
  const style = row.op === '-' ? 'del' : row.op === '+' ? 'add' : 'same';
  return <div className={'code-cell ' + style}>
    {(numbers || [row.no]).map((n, i) => <span className="line-no" key={i}>{n}</span>)}
    <span className="sign">{row.op}</span><code>{row.text || ' '}</code>
  </div>;
}

function Patch({ result, parsed, split }) {
  const [limit, setLimit] = useState(1200);
  const { rows, binary } = parsed;
  if (!result) return <div className="empty">변경 내용을 불러오는 중…</div>;
  if (result.error) return <div className="empty danger" role="alert">{result.error}</div>;
  if (binary) return <div className="empty"><Icon name="FileDiff" size={28} />바이너리 파일은 텍스트로 비교할 수 없습니다.</div>;
  if (!rows.length) return result.diff ? <pre className="plain-patch">{result.diff}</pre> :
    <div className="empty">비교할 텍스트 변경이 없습니다.</div>;
  return <>
    <div className={'code-lines ' + (split ? 'two' : '')}>
      {rows.slice(0, limit).map((line, i) => {
        if (line.header) return <div key={i} className="hunk">{line.header}</div>;
        return split ? <div className="code-row" key={i}><Code row={line.left} /><Code row={line.right} /></div> :
          <Code key={i} row={line.left || line.right} numbers={[line.left?.no, line.right?.no]} />;
      })}
    </div>
    {limit < rows.length && <Btn className="more" onClick={() => setLimit(limit + 1200)}>다음 줄 더 보기</Btn>}
  </>;
}

export function Diff({ api, workspaceId, file, files, index, commit, close, move, stage, discard, expand, expanded, busy, focusOnOpen }) {
  const [split, setSplit] = useState(() => window.innerWidth >= 1230);
  const code = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<any>(null);
  const result = data?.file === file ? data.result : null;
  const parsed = useMemo(() => parsePatch(result?.diff || '', split), [result, split]);
  const staged = file.scope === 'staged';
  const before = commit ? commit.parents[0]?.slice(0, 7) || '빈 트리' : staged ? 'HEAD' : '인덱스';
  const after = commit ? commit.sha.slice(0, 7) : staged ? '스테이징된 변경 내용' : '작업 폴더';
  useEffect(() => {
    if (focusOnOpen && document.activeElement === document.body) code.current?.focus({ preventScroll: true });
  }, [focusOnOpen]);
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const result = checked(await api.getAgenticGitDiff({
          workspaceId, gitOnly: true, scope: commit ? 'commit' : file.scope, sha: commit?.sha, ...fileTarget(file), maxChars: 120000
        }));
        if (active) setData({ file, result });
      } catch (err) {
        if (active) setData({ file, result: { error: gitError(err) } });
      }
    }
    void read();
    return () => { active = false; };
  }, [api, workspaceId, commit, file]);
  return <div className="diff">
    <div className="panelbar">
      <Btn icon="ArrowLeft" label="커밋 기록으로 돌아가기" onClick={close}>커밋 기록</Btn>
      <h2 className="tab clip" title={file.name}>{file.name}</h2>
      {!!parsed.rows.length && !result?.truncated && <Delta files={[parsed]} />}
      <div className="modes">
        <Btn icon="Columns2" aria-pressed={split} label="나란히 보기" onClick={() => setSplit(true)}><span>나란히</span></Btn>
        <Btn icon="Rows2" aria-pressed={!split} label="한 줄씩 보기" onClick={() => setSplit(false)}><span>한 줄씩</span></Btn>
      </div>
      <Btn icon={expanded ? 'Minimize2' : 'Maximize2'} label={expanded ? '패널 복원' : '비교 넓게 보기'} onClick={expand} />
      <Btn icon="X" label="비교 닫기" onClick={close} />
    </div>
    <div className="diff-actions">
      <span className="clip" title={file.path}>{file.originalPath && file.originalPath + ' → '}{file.path}</span>
      {!commit && <>
        {!staged && !file.untracked && !file.conflict &&
          <Btn icon="Undo2" label="파일 변경 되돌리기" disabled={busy} onClick={() => discard(file)} />}
        <Btn className="stage-btn" icon={staged ? 'Minus' : 'Plus'} disabled={busy} onClick={() => stage(file)}>
          {staged ? '스테이징 해제' : '스테이징'}
        </Btn>
      </>}
    </div>
    <div className={'compare-labels ' + (split ? 'two' : '')}>
      <span>{before}</span>{!split && <Icon name="ArrowRight" />}<span>{after}</span>
    </div>
    <div ref={code} key={index + ':' + file.scope + ':' + file.path + split} className="code-scroll" tabIndex={0} aria-label="파일 변경 비교">
      <Patch result={result} parsed={parsed} split={split} />
    </div>
    <div className="diff-footer">
      <span>{commit ? '커밋 ' + commit.sha.slice(0, 7) : '현재 변경 내용'}{result?.truncated && ' · 긴 변경의 일부만 표시합니다.'}</span>
      <Btn icon="ChevronLeft" label="이전 파일" disabled={index === 0} onClick={() => move(index - 1)} />
      {index + 1} / {files.length}
      <Btn icon="ChevronRight" label="다음 파일" disabled={index === files.length - 1} onClick={() => move(index + 1)} />
    </div>
  </div>;
}
