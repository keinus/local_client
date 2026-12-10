import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Btn, Delta, FileType, Icon, Menu, Search } from './controls';
import { checked, describeFile, gitError, graphRows } from './model';

const colors = ['var(--blue)', 'var(--violet)', 'var(--mint)', 'var(--yellow)', 'var(--red)'];

function Graph({ row, width, filtered }) {
  const { lane, incoming, targets } = row;
  const x = n => width <= 3 ? 30 + n * 22 : 8 + 68 * n / (width - 1);
  const color = n => colors[n % colors.length];
  const start = x(lane);
  return <svg viewBox="0 0 84 28" preserveAspectRatio="none" className="lanes" aria-hidden="true" strokeWidth="2" fill="none">
    {!filtered && incoming.map(n => <path key={n} d={'M' + x(n) + ' 0V' + (n === lane ? 14 : 28)} stroke={color(n)} />)}
    {!filtered && targets.map(n => <path key={n} stroke={color(n === lane ? n : Math.max(lane, n))}
      d={'M' + start + ' 14 C' + start + ' 21 ' + x(n) + ' 21 ' + x(n) + ' 28'} />)}
    <circle cx={start} cy="14" r="4.4" fill={color(lane)} />
  </svg>;
}

function CommitFiles({ api, workspaceId, commit, onFile }) {
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    // Arrow-key navigation should only start a Git process for the row the user settles on.
    const timer = setTimeout(async () => {
      try {
        const result = checked(await api.getAgenticGitCommit({ workspaceId, sha: commit.sha, gitOnly: true }));
        if (active) setDetail({ ...result, files: result.files.map(describeFile) });
      } catch (err) {
        if (active) setError(gitError(err));
      }
    }, 75);
    return () => { active = false; clearTimeout(timer); };
  }, [api, workspaceId, commit.sha]);
  if (error) return <p role="alert" className="note danger">{error}</p>;
  if (!detail) return <p className="note">변경된 파일을 불러오는 중…</p>;
  const { files, body, truncated } = detail;
  return <>
    {body && <p className="commit-body">{body}</p>}
    <div className="changed-total">
      <strong>변경된 파일</strong><span className="count">{files.length}</span><Delta files={files} />
    </div>
    {truncated && <p className="list-warning">변경된 파일 중 일부만 표시합니다.</p>}
    {files.map((f, i) => <button className="detail-file" key={f.path}
      title={(f.originalPath ? f.originalPath + ' → ' : '') + f.path + ' 비교'} onClick={() => onFile({ commit, files, index: i })}>
      <FileType file={f} /><strong className="clip">{f.name}</strong><span className="path clip">{f.dir}</span><Delta files={[f]} />
    </button>)}
  </>;
}

function compactDate(value) {
  const date = new Date(value);
  const now = new Date();
  const sameYear = now.getFullYear() === date.getFullYear();
  const today = date.toDateString() === now.toDateString();
  now.setDate(now.getDate() - 1);
  const yesterday = date.toDateString() === now.toDateString();
  const day = today ? '오늘' : yesterday ? '어제' : (date.getMonth() + 1) + '/' + date.getDate();
  const time = date.toTimeString().slice(0, 5);
  return sameYear ? <><span>{day} </span>{time}</> : date.getFullYear() + '/' + day;
}

export function History({ repo, query, setQuery, select, selected, api, workspaceId, browse, more, busy,
  onFile, copy, expanded, expand, hidden }) {
  const { refs, commits, browsing, hasMore } = repo;
  const q = query.toLowerCase().trim();
  const rows = useMemo(() => commits.filter(c => !q ||
    [c.sha, c.author, c.subject].some(text => text.toLowerCase().includes(q))), [commits, q]);
  const graph = useMemo(() => graphRows(rows), [rows]);
  const width = graph.reduce((max, row) => Math.max(max, row.lane + 1, ...row.targets.map(n => n + 1)), 1);
  const branch = refs.find(ref => ref.ref === browsing);
  const markers = useMemo(() => {
    const bySha = new Map<string, any>();
    for (const ref of refs) {
      if (!bySha.has(ref.sha) || ref.ref === browsing || ref.name === repo.upstream && bySha.get(ref.sha).ref !== browsing) {
        bySha.set(ref.sha, ref);
      }
    }
    return bySha;
  }, [refs, browsing, repo.upstream]);
  const current = rows.find(c => c.sha === selected) || rows[0];
  const viewport = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(null);
  useEffect(() => { viewport.current?.scrollTo(0, 0); }, [browsing, q, commits[0]?.sha]);
  const adjust = value => setRatio(Math.min(78, Math.max(24, value)));
  return <div ref={area} className="history" hidden={hidden} style={ratio ? { '--split': ratio + '%' } as React.CSSProperties : undefined}>
    <div className="log">
      <div className="panelbar">
        <h2 className="tab">커밋 기록</h2><span className="divider" />
        <Menu side="left" label="기록을 볼 브랜치 선택" className="history-branch"
          trigger={<><Icon name="GitBranch" /><span className="clip">{branch?.name || repo.current || 'HEAD'}</span><Icon name="ChevronDown" /></>}>
          <small>기록 보기</small>
          {refs.map(b => <Btn key={b.ref} icon={b.ref === browsing ? 'Check' : b.kind === 'tag' ? 'Tag' : 'GitBranch'}
            onClick={() => browse(b.ref)}>{b.name}</Btn>)}
        </Menu>
        <Search label="커밋 검색" value={query} set={setQuery} />
        <Btn className="expand" icon={expanded ? 'Minimize2' : 'Maximize2'} label={expanded ? '패널 복원' : '기록 넓게 보기'} onClick={expand} />
      </div>
      <div className="columns rowgrid">
        <span>그래프</span><span>커밋 메시지</span><span className="author">작성자</span><span className="when">날짜</span><span className="sha">ID</span>
      </div>
      <div className="viewport" ref={viewport}>
        {repo.historyTruncated && <p className="list-warning">기록이나 참조가 길어 일부만 표시합니다.</p>}
        {!rows.length && <div className="empty">
          <Icon name={q ? 'Search' : 'GitCommitHorizontal'} size={26} />
          {repo.historyError || (q ? '일치하는 커밋이 없습니다.' : '아직 커밋이 없습니다.')}
          {q && <Btn onClick={() => setQuery('')}>검색 지우기</Btn>}
        </div>}
        <div className="timeline">
          {rows.map((c, i) => {
            const ref = markers.get(c.sha);
            const style = ref?.ref === browsing ? 'head' : ref?.kind === 'remote' ? 'remote' : 'base';
            return <button key={c.sha} className="logrow rowgrid" aria-current={current.sha === c.sha}
              tabIndex={current.sha === c.sha ? 0 : -1} title={c.subject + ' · ' + c.sha} onClick={() => select(c.sha)}
              onKeyDown={e => {
                if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
                e.preventDefault();
                const next = i + (e.key === 'ArrowUp' ? -1 : 1);
                if (rows[next]) {
                  select(rows[next].sha);
                  (e.currentTarget.parentElement.children[next] as HTMLElement).focus();
                }
              }}>
              <Graph row={graph[i]} width={width} filtered={!!q} />
              <span className="subject">
                {ref && <span className={'ref ' + style} title={ref.name}>
                  <Icon name={ref.kind === 'tag' ? 'Tag' : 'GitBranch'} /><span className="clip">{ref.name}</span>
                </span>}
                <span className="clip">{c.subject}</span>
              </span>
              <span className="author" title={c.author}>{c.author}</span>
              <span className="when" title={c.date}>{compactDate(c.date)}</span>
              <span className="sha">{c.sha.slice(0, 7)}</span>
            </button>;
          })}
        </div>
        {hasMore && <Btn className="more" disabled={busy} onClick={more}>{q ? '이전 커밋도 검색' : '이전 커밋 더 보기'}</Btn>}
      </div>
    </div>
    <div className="splitter" role="separator" tabIndex={0} aria-label="커밋 기록 영역 높이" aria-orientation="horizontal"
      aria-valuenow={Math.round(ratio || 68)} aria-valuemin={24} aria-valuemax={78}
      onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const box = area.current.getBoundingClientRect();
        adjust(100 * (e.clientY - box.top) / box.height);
      }} onDoubleClick={() => setRatio(null)}
      onKeyDown={e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          adjust((ratio || 68) + (e.key === 'ArrowUp' ? -4 : 4));
        }
      }} />
    <section className="details">
      <div className="panelbar"><h2 className="tab">커밋 세부 정보</h2>
        {current && <><span className="divider" />
          <Btn className="copy" onClick={() => copy(current.sha)} label="커밋 ID 복사">
            <span>{current.sha.slice(0, 7)}</span><Icon name="Copy" />
          </Btn></>}
      </div>
      {current && <div key={current.sha} className="detail-body">
        <h3>{current.subject}</h3>
        <div className="byline">
          <span className="initial">{Array.from(String(current.author))[0]?.toUpperCase()}</span>
          <strong className="clip">{current.author}</strong><span className="divider" />
          <span>{new Date(current.date).toLocaleString('ko-KR', { dateStyle: 'long', timeStyle: 'short', hour12: false })}</span>
        </div>
        <CommitFiles api={api} workspaceId={workspaceId} commit={current} onFile={onFile} />
      </div>}
    </section>
  </div>;
}
