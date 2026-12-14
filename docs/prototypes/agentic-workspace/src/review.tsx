import { useState } from 'react';
import {
  BookOpen, ChevronDown, ChevronRight, CircleCheck, ClipboardCheck, Copy, FileText, GitBranch,
  Maximize2, PanelRightClose, Quote, Search, X
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { Action, copy, IconButton, NoMatches, status, type Workspace } from './common';
import { changes, checks, files, sources, tasks, total, type Tab, type Thread } from './examples';

function Delta({ rows }: { rows?: string[] }) {
  const { plus, minus } = rows ? changes(rows) : total;
  return <span className="delta">
    <span className="added">+{plus}</span>
    <span className="removed">−{minus}</span>
  </span>;
}

function Syntax({ text }: { text: string }) {
  return <>{text.split(/('[^']*'|\b(?:function|else|const|if|return|await|KeyboardEvent)\b|\b\w+(?=\())/g)
    .map((part, i) => i % 2 === 0 ? part : <span key={i} className={cn(
      part.startsWith("'") ? 'literal' : /^(function|else|const|if|return|await|KeyboardEvent)$/.test(part) ? 'word' : 'fn'
    )}>{part}</span>)}</>;
}

function Diff({ file }: { file: typeof files[number] }) {
  let before = file.line;
  let after = file.line;
  return <div className="diff" tabIndex={0} aria-label={file.name + ' 변경 줄'} role="region">
    {file.rows.map((line, i) => {
      const sign = line[0];
      const oldLine = sign === '+' ? '' : before++;
      const newLine = sign === '-' ? '' : after++;
      return <div key={i} className="line" data-sign={sign}>
        <span className="ln">{oldLine}</span><span className="ln">{newLine}</span>
        <span className="sign">{sign}</span><code><Syntax text={line.slice(1)} /></code>
      </div>;
    })}
  </div>;
}

function Changes({ thread, update, open }: Workspace) {
  const [expanded, setExpanded] = useState(false);
  const file = files[thread.file];
  const state = status(thread.phase);
  const { icon: StatusIcon } = state;
  return <>
    <div className="branch"><GitBranch />main<span>변경 파일 {files.length}개</span><Delta /></div>
    <div className="file-list">
      {files.map((item, i) =>
        <Button key={item.name} className="file" variant="ghost" aria-pressed={thread.file === i}
          onClick={() => update({ file: i })}>
          <span className="ts-icon" aria-hidden="true">TS</span>
          <span className="truncate">{item.name}</span><Delta rows={item.rows} />
        </Button>)}
    </div>
    <section className="diff-box" key={file.name}>
      <div className="diff-head">
        <div title={file.path + '/' + file.name} className="truncate">
          <span>{file.path}/</span><b>{file.name}</b>
        </div>
        <IconButton label="코드 비교 확대" size="icon-sm" icon={Maximize2} onClick={() => setExpanded(true)} />
      </div>
      <Diff file={file} />
    </section>
    <Button className="check-link" variant="ghost" data-phase={thread.phase} onClick={() => open('checks')}>
      <StatusIcon data-icon="inline-start" />
      {thread.phase === 'done' ? '검증 2개 통과' : state.label}
      <ChevronRight className="ml-auto" data-icon="inline-end" />
    </Button>
    <Dialog open={expanded} onOpenChange={setExpanded}>
      <DialogContent className="diff-dialog">
        <DialogHeader><DialogTitle>{file.name}</DialogTitle>
          <DialogDescription>{file.path} / {file.name}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-1 overflow-x-auto">
          {files.map((item, i) => <Button key={item.name} size="sm" variant={i === thread.file ? 'secondary' : 'ghost'}
            aria-pressed={i === thread.file} onClick={() => update({ file: i })}>{item.name}</Button>)}
        </div>
        <Diff file={file} />
      </DialogContent>
    </Dialog>
  </>;
}

function Checks({ thread, update }: Workspace) {
  const { phase } = thread;
  const allPassed = phase === 'done';
  return <>
    <h3 className="checks-title" data-phase={phase}>
      {allPassed ? '검사 2개를 모두 통과했습니다.' : '빌드 통과 · ' + status(phase).label}
    </h3>
    {checks.map((check, i) => {
      const current = i === 0 ? 'done' : phase;
      const result = status(current);
      const Icon = current === 'done' ? CircleCheck : result.icon;
      const finished = current === 'done' || current === 'failed';
      return <Collapsible key={check.name} defaultOpen={i === 1} className="check-row">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" data-phase={current}>
            <Icon data-icon="inline-start" />{check.name}
            <span>{finished ? check.duration : result.label}</span>
            <ChevronDown data-icon="inline-end" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre>{check.command}{finished && '\n\n' + (current === 'failed'
            ? 'FAIL  restore selection\nExpected index 1, received 0' : check.output)}</pre>
          {finished && <div className="exit-code">종료 코드 {current === 'failed' ? 1 : 0}
            <IconButton label="명령 복사" size="icon-sm" icon={Copy} onClick={() => copy(check.command)} />
          </div>}
        </CollapsibleContent>
      </Collapsible>;
    })}
    {phase === 'approval' && <p className="muted">대화에서 명령 실행을 승인하면 검사 결과가 표시됩니다.</p>}
    {(phase === 'failed' || phase === 'skipped') &&
      <Action onClick={() => update({ phase: 'approval' })}>대화에서 재실행 승인 요청</Action>}
  </>;
}

function searchSources(query: string) {
  return sources.filter(item =>
    [item.name, item.file, ...item.text].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
}

function Sources({ thread, update, returnToDraft }: Workspace & { returnToDraft: () => void }) {
  const { source: index, sourceQuery: query = '' } = thread;
  const matches = searchSources(query);
  const selected = sources[index];
  function filter(value: string) {
    const hits = searchSources(value);
    update({ sourceQuery: value, source: hits.includes(selected) ? index : sources.indexOf(hits[0]) });
  }
  return <>
    <InputGroup className="source-search">
      <InputGroupAddon><Search /></InputGroupAddon>
      <InputGroupInput type="search" name="source-search" aria-label="참고 자료 검색" placeholder="제목 또는 본문 검색"
        value={query} onChange={event => filter(event.target.value)} />
    </InputGroup>
    <div className="file-list">
      {matches.map(item =>
        <Button key={item.file} className="file source" variant="ghost" aria-pressed={item === selected}
          onClick={() => update({ source: sources.indexOf(item) })}>
          <span className="citation">{sources.indexOf(item) + 1}</span>{item.name}
          <ChevronRight className="ml-auto" data-icon="inline-end" />
        </Button>)}
    </div>
    {!selected ? <NoMatches title="일치하는 자료가 없습니다">다른 단어를 입력해 보세요.</NoMatches> :
      <section className="original" key={index}>
        <Separator />
        <div className="original-file"><FileText />{selected.file}
          <IconButton label="근거 문단 복사" icon={Copy} onClick={() => copy(selected.text[1])} className="ml-auto" />
        </div>
        <h3>{selected.section}</h3>
        <div className="byline">{selected.date} 수정</div>
        {selected.text.map((text, i) => <p key={i}>{i === 1 ? <mark>{text}</mark> : text}</p>)}
        <Button size="sm" variant="outline" className="mt-5" onClick={() => {
          const passage = '“' + selected.text[1] + '” [' + (index + 1) + ']';
          update({ edited: (thread.edited ?? thread.article).trimEnd() + '\n\n' + passage, source: index });
          returnToDraft();
        }}><Quote data-icon="inline-start" />초안에 인용</Button>
      </section>}
  </>;
}

function Logs({ thread, plan }: { thread: Thread; plan?: boolean }) {
  const { kind, phase } = thread;
  const logs = kind === 'code' ? [
    'rg onKey renderer/features/search',
    files.map(file => file.path + '/' + file.name).join('\n'),
    checks.map(check => check.command).join('\n')
  ] : kind === 'wiki' ? ['지식 검색 · 검색, 키보드, 원문', sources.map(item => item.file).join('\n'), thread.article.split('\n')[0]] :
    [thread.prompt, thread.project, thread.note];
  return <>
    {plan && <><h3>사용자 요청</h3><p className="request">{thread.prompt}</p></>}
    <h3>{plan ? '작업 계획' : '실행 기록'}</h3>
    {tasks[kind].map((step, i) => {
      const current = i === 2 ? phase : 'done';
      const Icon = status(current).icon;
      const line = <><Icon data-icon="inline-start" />{step}</>;
      return plan ? <div className="plan" key={step} data-phase={current}>{line}</div> :
        <Collapsible key={step} className="check-row">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" data-phase={current}>
              {line}<ChevronDown data-icon="inline-end" className="ml-auto" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent><pre>{logs[i]}{'\n\n'}{status(current).label}</pre></CollapsibleContent>
        </Collapsible>;
    })}
    {thread.turns.map((turn, i) => <p key={i} className="request">{turn.time} · {turn.prompt}<br />{turn.reply ?? '진행 중'}</p>)}
  </>;
}

export function Review({ close, mobile, ...workspace }: Workspace & { close: () => void; mobile: boolean }) {
  const { thread, update } = workspace;
  const tabs: [Tab, string, number?][] = [];
  if (thread.kind === 'code') tabs.push(['changes', '변경', files.length], ['checks', '검증', checks.length]);
  if (thread.kind === 'wiki') tabs.push(['sources', '출처', sources.length]);
  tabs.push(['log', '실행 기록']);
  tabs.push(['plan', '요청·계획']);
  return <aside className="review" aria-label="작업 검토">
    <div className="bar review-head">
      {thread.kind === 'wiki' ? <BookOpen /> : <ClipboardCheck />}
      <h2>{thread.kind === 'wiki' ? '원문 대조' : '작업 검토'}</h2>
      <IconButton icon={mobile ? X : PanelRightClose} label="검토 닫기" className="ml-auto" onClick={close} />
    </div>
    <Tabs value={thread.tab} onValueChange={value => update({ tab: value as Tab })}>
      <TabsList variant="line" aria-label="검토 항목">
        {tabs.map(([tab, name, count]) => <TabsTrigger key={tab} value={tab}>
          {name}{count && <Badge variant="secondary">{count}</Badge>}
        </TabsTrigger>)}
      </TabsList>
      {tabs.map(([tab]) => <TabsContent key={tab} value={tab}>
        {tab === 'changes' && <Changes {...workspace} />}
        {tab === 'checks' && <Checks {...workspace} />}
        {tab === 'sources' && <Sources {...workspace} returnToDraft={() => {
          if (mobile) close();
          requestAnimationFrame(() => {
            const editor = document.querySelector<HTMLTextAreaElement>('#article');
            if (!editor) return;
            editor.focus();
            editor.setSelectionRange(editor.value.length, editor.value.length);
            editor.scrollTop = editor.scrollHeight;
          });
        }} />}
        {(tab === 'log' || tab === 'plan') && <Logs thread={thread} plan={tab === 'plan'} />}
      </TabsContent>)}
    </Tabs>
  </aside>;
}
