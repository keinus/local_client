import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown, ArrowUpRight, BookOpen, Check, ChevronRight, CircleAlert, CircleCheck, Code2,
  Copy, FilePenLine, FileText, ListChecks, LoaderCircle, Pencil, RotateCcw,
  Search, ShieldCheck, SquareTerminal
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Action, copy, IconButton, Mark, status, type Workspace } from './common';
import { checks, files, sources, type Tab } from './examples';

function Wiki({ thread, update, open }: Workspace) {
  const editing = thread.edited !== undefined;
  const invalid = !thread.edited?.trim();
  const saved = thread.saved === thread.article;
  function submit() {
    if (invalid) return;
    update({ article: thread.edited!.trim(), edited: undefined });
    toast.success('이 대화에 편집 내용을 반영했습니다.');
  }
  function cite(text: string) {
    return text.split(/(\[[1-3]\])/g).map((part, i) => {
      if (!(i % 2)) return part;
      const index = Number(part[1]) - 1;
      return <Button key={i} size="icon-xs" variant="secondary" className="citation"
        aria-label={sources[index].name + ' 원문 보기'} title={sources[index].name}
        aria-pressed={thread.source === index && thread.tab === 'sources'}
        onClick={() => open('sources', { source: index, sourceQuery: '' })}>{index + 1}</Button>;
    });
  }

  const lines = thread.article.split(/\n+/);
  const title = lines[0].startsWith('# ') ? lines.shift()!.slice(2) : 'Wiki 초안';
  return <article className="wiki">
    <div className="wiki-head">
      <h2>{editing ? 'Wiki 초안 편집' : title}</h2>
      <div className="wiki-actions">
        {editing ? <>
          <Button size="sm" variant="outline" onClick={() => update({ edited: undefined })}>취소</Button>
          <Button size="sm" disabled={invalid} onClick={submit}>수정 반영</Button>
        </> : <>
          <Button size="sm" variant="outline" onClick={() => update({ edited: thread.article })}>
            <Pencil data-icon="inline-start" />초안 편집
          </Button>
          <Button size="sm" disabled={saved} onClick={() => {
            update({ saved: thread.article });
            toast.success('예시 Wiki에 저장했습니다. 실제 지식에는 반영되지 않습니다.');
          }}>{saved ? <Check data-icon="inline-start" /> : <BookOpen data-icon="inline-start" />}
            {saved ? 'Wiki 저장됨' : 'Wiki 저장'}</Button>
        </>}
      </div>
    </div>
    {editing ?
      <FieldGroup>
        <Field data-invalid={invalid || undefined}>
          <FieldLabel className="sr-only" htmlFor="article">Wiki 초안 본문</FieldLabel>
          <Textarea id="article" aria-invalid={invalid} value={thread.edited}
            onChange={e => update({ edited: e.target.value })} autoFocus
            onKeyDown={e => {
              if (e.ctrlKey && e.key === 'Enter' && !e.nativeEvent.isComposing) submit();
            }} />
          {invalid && <span role="alert">문서 내용을 입력하세요.</span>}
        </Field>
      </FieldGroup> :
      lines.map((line, i) => line.startsWith('# ') ?
        <h2 key={i}>{line.slice(2)}</h2> : line.startsWith('## ') ?
          <h3 key={i}>{line.slice(3)}</h3> : <p key={i}>{cite(line)}</p>)}
  </article>;
}

function Approval({ thread, update }: Workspace) {
  const failed = thread.phase === 'failed';
  const pending = thread.phase === 'approval';
  return <Alert className="approval" data-phase={thread.phase}>
    {failed ? <CircleAlert /> : <ShieldCheck />}
    <AlertTitle>{pending ? '검색 회귀 검사를 실행할까요?' :
      failed ? '선택 복원 검사가 실패했습니다.' : '회귀 검사를 건너뛰었습니다.'}</AlertTitle>
    <AlertDescription>
      {pending ? <>
        <p>작업 폴더에서 프로젝트 스크립트를 실행합니다. 이번 명령에만 승인이 적용됩니다.</p>
        <pre>{checks[1].command}</pre>
      </> : <p>{failed ? '목록을 갱신하면 두 번째 결과 대신 첫 번째 결과가 선택됩니다.' :
        '빌드만 통과했습니다. 키보드 탐색 동작은 아직 확인하지 못했습니다.'}</p>}
      <div className="flex flex-wrap gap-2">
        {pending ? <>
          <Button onClick={() => update({ phase: 'done', tab: 'checks' })}>이번만 승인</Button>
          <Button variant="outline" onClick={() => update({ phase: 'skipped' })}>거절</Button>
        </> : <Button variant="outline" onClick={() => update({ phase: 'approval' })}>
          <RotateCcw data-icon="inline-start" />검사 다시 요청</Button>}
      </div>
    </AlertDescription>
  </Alert>;
}

function Steps({ thread, open }: Workspace) {
  const { phase, kind } = thread;
  const wait = phase !== 'done';
  const entries = kind === 'wiki' ? [
    { icon: Search, text: '관련 자료 3개 검색', target: 'sources' },
    { icon: BookOpen, text: '매뉴얼과 회의록 대조', target: 'log' }
  ] : [
    { icon: Search, text: '검색 이벤트 처리 확인', target: 'log' },
    { icon: FilePenLine, text: '파일 3개 수정', target: 'changes' },
    { icon: wait ? status(phase).icon : CircleCheck, text: wait ? status(phase).label : '검증 2개 통과', target: 'checks' }
  ];
  return <div className="steps">
    {entries.map(({ icon: Icon, text, target }) =>
      <div className="step" key={target} data-phase={target === 'checks' ? phase : undefined}>
        <Button variant="ghost" size="sm" onClick={() => open(target as Tab)}>
          <Icon data-icon="inline-start" />{text}<ChevronRight data-icon="inline-end" />
        </Button>
      </div>)}
  </div>;
}

function Answer(props: Workspace) {
  const { thread, open } = props;
  const wiki = thread.kind === 'wiki';
  const code = thread.kind === 'code';
  const done = thread.phase === 'done';
  const result = '검색 결과에서 위아래 방향키로 이동하고 Enter로 선택한 문서를 열 수 있습니다. 목록을 갱신해도 기존 정렬 순서와 선택한 문서를 유지합니다. 빌드와 검색 회귀 검사를 모두 통과했습니다.';
  return <>
    <div className="author"><Mark /><strong>Agentic</strong>
      {done && <span>{wiki ? '48초' : code ? '1분 24초' : '12초'}</span>}
    </div>
    {(code || wiki) && <>
      <p>{wiki ? '매뉴얼과 회의록에서 사용법을 확인하고 문단별로 출처를 연결했습니다.' :
        '검색 결과 목록의 키보드 이벤트와 선택 상태를 확인하겠습니다.'}</p>
      <Steps {...props} />
    </>}
    {wiki ? <Wiki {...props} /> :
      !code ? <p>{thread.note}</p> :
        !done ? <Approval {...props} /> :
          <div className="answer">
            <h2>키보드로 검색 결과를 탐색할 수 있습니다.</h2>
            <p>방향키 <kbd aria-label="위쪽 방향키">↑</kbd> <kbd aria-label="아래쪽 방향키">↓</kbd>로 항목을 선택하고 <kbd>Enter</kbd>를 누르면 문서가 열립니다.
              기존 정렬 순서는 그대로 유지됩니다.</p>
            <p><button className="file-ref" onClick={() => open('changes', { file: 1 })}>{files[1].name}</button>에서 문서 ID로 선택을 복원하도록 수정했습니다. 목록을 새로 불러와도 같은 문서가 선택됩니다.</p>
            <div className="result-link">
              <Action onClick={() => open('changes')}>변경 파일 보기</Action>
              <Separator orientation="vertical" />
              <Action onClick={() => open('checks')}>검증 결과 보기</Action>
            </div>
          </div>}
    <div className="message-tools">
      {(wiki || done) && <IconButton label="답변 복사" size="icon-sm" icon={Copy}
        onClick={() => copy(wiki ? thread.article : thread.note ?? result)} />}
      <IconButton label="요청과 계획" icon={ListChecks} size="icon-sm" onClick={() => open('plan')} />
      <IconButton label="실행 기록" icon={SquareTerminal} size="icon-sm" onClick={() => open('log')} />
    </div>
  </>;
}

function Question({ children, time, file }: { children: ReactNode; time: string; file?: string }) {
  return <div className="question">
    <div className="question-text">{children}
      {file && <div className="attached"><FileText />{file}</div>}
    </div>
    <time>{time}</time>
  </div>;
}

export function Conversation({ startExample, showWiki, ...props }: Workspace & { startExample: (index: number) => void; showWiki: () => void }) {
  const { thread } = props;
  const area = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const turns = thread.turns;
  const latest = turns.at(-1);
  useLayoutEffect(() => {
    const node = area.current;
    if (node && turns.length && (!latest?.reply || follow.current)) node.scrollTop = node.scrollHeight;
  }, [turns.length, latest?.reply]);

  if (thread.kind === 'empty') return <div className="welcome">
    <Mark /><h1>어떤 작업을 시작할까요?</h1>
    <p>샘플 작업으로 변경 파일과 Wiki 원문을 살펴보세요.</p>
    <div className="examples">
      <Button variant="outline" onClick={() => startExample(0)}>
        <Code2 data-icon="inline-start" />검색 결과 키보드 탐색 개선<ArrowUpRight data-icon="inline-end" />
      </Button>
      <Button variant="outline" onClick={() => startExample(1)}>
        <BookOpen data-icon="inline-start" />검색 사용법 Wiki 작성<ArrowUpRight data-icon="inline-end" />
      </Button>
    </div>
  </div>;
  return <div className="scroll-wrap">
    <div className="transcript" ref={area} onScroll={e => {
      const node = e.currentTarget;
      follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
      setAtEnd(follow.current);
    }}>
      <div className="page" role="log" aria-label="대화 내역">
        <Question time={thread.time} file={thread.firstFile}>{thread.prompt}</Question>
        <Answer {...props} />
        {turns.map((turn, i) => <div className="follow-up" key={i}>
          <Question time={turn.time} file={turn.attachment}>{turn.prompt}</Question>
          <div className="author"><Mark /><strong>Agentic</strong></div>
          {turn.reply ? <p>{turn.reply}</p> :
            <p className="running"><LoaderCircle className="animate-spin" />요청을 확인하고 있습니다.</p>}
          {turn.reply?.includes('검색 사용법 Wiki') && <Action onClick={showWiki}>Wiki 초안 열기</Action>}
        </div>)}
      </div>
    </div>
    {!atEnd && <IconButton icon={ArrowDown} variant="outline" label="최신 답변으로 이동"
      className="jump-end" onClick={() => area.current?.scrollTo({ top: area.current.scrollHeight })} />}
  </div>;
}
