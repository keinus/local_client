import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster } from 'sonner';
import {
  BookOpen, ChevronDown, Copy, Ellipsis, Folder, History, ListChecks, Moon,
  PanelLeftOpen, PanelRightOpen, Search, Sun
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { TooltipProvider } from '@/components/ui/tooltip';
import { copy, IconButton, Menu, status, type Workspace } from './common';
import { Conversation } from './conversation';
import { Composer } from './composer';
import { clock, example, initial, type Thread } from './examples';
import { Finder, Sidebar } from './navigation';
import { Review } from './review';

function useDock(query: string) {
  const [docked, setDocked] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const change = () => setDocked(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [query]);
  return docked;
}

function answerFor(thread: Thread, prompt: string) {
  if (thread.kind === 'wiki') {
    return '매뉴얼에서 검색어 입력 방법을, 회의록에서 키보드 동작을 확인했습니다. 원문을 확인하려면 각 문단 끝의 출처 번호를 선택하세요.';
  }
  if (thread.kind === 'code') {
    if (thread.phase === 'failed') return '빌드는 통과했지만 선택 복원 검사에서 첫 번째 결과로 돌아갔습니다. 검증 탭에서 출력을 확인할 수 있습니다.';
    if (thread.phase === 'skipped') return '빌드만 통과했고 회귀 검사는 실행하지 않았습니다.';
    if (/검사|검증|테스트/.test(prompt)) return 'TypeScript 빌드와 검색 회귀 검사를 통과했습니다. 정렬 순서, 목록 갱신 후 선택 복원, 방향키 이동을 확인했습니다.';
    return '키보드 입력은 controller.ts에서 처리하고, 선택한 문서는 view.ts에서 복원합니다. smoke-search.ts에는 이 두 동작을 확인하는 검사를 추가했습니다.';
  }
  return '샘플 대화에 요청을 추가했습니다. 실제 모델 호출과 파일 작업은 실행되지 않습니다.';
}

function App() {
  const [threads, setThreads] = useState(initial);
  const [id, setId] = useState(initial[0].id);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const [dialog, setDialog] = useState<'find' | 'about' | null>(null);
  const [drawer, setDrawer] = useState<'history' | 'review' | null>(null);
  const [history, setHistory] = useState(true);
  const [review, setReview] = useState(true);
  const wide = useDock('(min-width: 1160px)');
  const split = useDock('(min-width: 920px)');
  const thread = threads.find(item => item.id === id)!;
  const empty = thread.kind === 'empty';
  const showReview = split && review && !empty;
  const showHistory = wide && history;

  function editThread(key: string, change: (item: Thread) => Thread) {
    setThreads(previous => previous.map(item => item.id === key ? change(item) : item));
  }
  function update(patch: Partial<Thread>) {
    editThread(id, item => ({ ...item, ...patch }));
  }
  function choose(key: string) {
    setId(key);
    setDrawer(null);
    setDialog(null);
  }
  function newThread(project = thread.project) {
    const item = example(crypto.randomUUID(), '새 대화', clock(), 'empty', '', 'done', undefined, project);
    setThreads(prev => [item, ...prev]);
    choose(item.id);
    requestAnimationFrame(() => document.getElementById('prompt')?.focus());
  }
  function find() {
    setDrawer(null);
    setDialog('find');
  }
  const open: Workspace['open'] = (tab, patch) => {
    update({ tab, ...patch });
    if (split) setReview(true);
    else setDrawer('review');
  };
  const workspace = { thread, update, open };
  function startExample(index: number, prompt?: string) {
    const source = initial[index];
    update({ ...source, id, project: thread.project, when: clock(), time: clock(),
      prompt: prompt || source.prompt, model: thread.model, policy: thread.policy,
      attachment: undefined, firstFile: thread.attachment });
    setReview(true);
  }
  function send() {
    const prompt = thread.draft.trim() || '첨부 파일을 확인해 줘.';
    const wantsWiki = /wiki|위키|문서 검색|지식 검색/i.test(prompt);
    if (empty) {
      if (wantsWiki) startExample(1, prompt);
      else if (/검색|키보드|검증|코드|파일 변경/.test(prompt) && thread.policy !== '읽기 전용') startExample(0, prompt);
      else {
        update({ kind: 'note', prompt, title: prompt.slice(0, 48), draft: '', firstFile: thread.attachment,
          attachment: undefined, time: clock(), note: answerFor(thread, prompt) });
      }
      return;
    }
    const turn = { prompt, time: clock(), attachment: thread.attachment };
    update({ draft: '', attachment: undefined, turns: [...thread.turns, turn] });
    window.setTimeout(() => {
      editThread(id, item => ({
        ...item, turns: item.turns.map(t => t === turn ? { ...turn, reply: wantsWiki && thread.kind !== 'wiki' ?
          '검색 사용법 Wiki에 관련 매뉴얼과 회의록을 연결했습니다. 초안과 출처를 함께 열어 검토할 수 있습니다.' :
          answerFor(thread, prompt) } : t)
      }));
    }, 1700);
  }
  function stop() {
    update({ turns: thread.turns.map(turn => turn.reply ? turn : { ...turn, reply: '응답을 중지했습니다.' }) });
  }
  function toggleTheme() {
    document.documentElement.classList.toggle('dark', !dark);
    try { localStorage.setItem('archive.agentic.preview.theme', dark ? 'light' : 'dark'); } catch {}
    setDark(!dark);
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if ((!event.ctrlKey && !event.metaKey) || event.isComposing || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() === 'k') { event.preventDefault(); find(); }
      if (event.key.toLowerCase() === 'i') { event.preventDefault(); newThread(); }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  useEffect(() => { setDrawer(null); }, [wide, split]);

  const nav = <Sidebar threads={threads} choose={choose} active={id}
    newThread={newThread} find={find} mobile={!wide}
    help={() => { setDrawer(null); setDialog('about'); }}
    close={() => wide ? setHistory(false) : setDrawer(null)} />;
  const panel = <Review key={id} {...workspace} mobile={!split}
    close={() => split ? setReview(false) : setDrawer(null)} />;
  const StateIcon = status(thread.phase).icon;
  const pending = thread.turns.length > 0 && !thread.turns.at(-1)?.reply;
  return <TooltipProvider delayDuration={380}>
    <div className="app" data-review={showReview} data-history={showHistory}>
      {showHistory && nav}
      <main>
        <header className="bar titlebar">
          {!showHistory && <IconButton icon={PanelLeftOpen} label="대화 목록 열기"
            onClick={() => wide ? setHistory(true) : setDrawer('history')} />}
          <Menu trigger={<Button variant="ghost" className="location">
            <Folder data-icon="inline-start" />{thread.project}<ChevronDown data-icon="inline-end" />
          </Button>} title="프로젝트의 최근 대화" items={[...new Set(threads.map(t => t.project))].map(project => ({
            label: project, icon: Folder, selected: thread.project === project,
            action: () => choose(threads.find(t => t.project === project)!.id)
          }))} />
          <span className="breadcrumb">/</span>
          <h1 className="truncate" title={thread.title}>{thread.title}</h1>
          <div className="tools">
            {!empty && <span role="status" className="phase" data-phase={thread.phase}>
              {pending ? '진행 중' : <><StateIcon />{status(thread.phase).label}</>}
            </span>}
            <IconButton label={dark ? '밝은 테마' : '어두운 테마'} icon={dark ? Sun : Moon}
              onClick={toggleTheme} />
            <Menu align="end" trigger={<Button variant="ghost" size="icon" aria-label="대화 메뉴">
              <Ellipsis data-icon="inline-start" /></Button>}
              items={[
                { label: '대화 검색', icon: Search, action: find },
                { label: '요청·계획', icon: ListChecks, action: () => open('plan'), disabled: empty },
                { label: '실행 기록', icon: History, action: () => open('log'), disabled: empty },
                { label: '요청 복사', icon: Copy, action: () => copy(thread.prompt), disabled: empty },
                { label: '시안 안내', icon: BookOpen, action: () => setDialog('about') }
              ]} />
            {!showReview && !empty && <IconButton icon={PanelRightOpen} label="검토 열기"
              onClick={() => open(thread.tab)} />}
          </div>
        </header>
        <Conversation key={id} {...workspace} startExample={startExample} showWiki={() => choose('guide')} />
        <Composer {...workspace} send={send} stop={stop} />
      </main>
      {showReview && panel}
    </div>
    <Sheet open={drawer !== null} onOpenChange={value => { if (!value) setDrawer(null); }}>
      <SheetContent side={drawer === 'history' ? 'left' : 'right'} showCloseButton={false}
        aria-describedby={undefined} className="drawer" onOpenAutoFocus={event => {
          event.preventDefault();
          document.querySelector<HTMLElement>('.drawer')?.focus();
        }}>
        <SheetTitle className="sr-only">{drawer === 'history' ? '대화 목록' : '작업 검토'}</SheetTitle>
        {drawer === 'history' ? nav : panel}
      </SheetContent>
    </Sheet>
    {dialog === 'find' && <Finder threads={threads} choose={choose} close={() => setDialog(null)} />}
    <Dialog open={dialog === 'about'} onOpenChange={() => setDialog(null)}>
      <DialogContent>
        <DialogHeader><DialogTitle>개인 기록 · Agentic 시안</DialogTitle>
          <DialogDescription>파일, 실행 결과와 문서는 모두 예시입니다. 실제 모델이나 저장소에 연결하지 않습니다.</DialogDescription>
        </DialogHeader>
        <p>명령 승인, 파일 첨부와 Wiki 저장은 화면에서만 동작합니다. 첨부는 이름만 표시하며 새로고침하면 테마 외의 변경은 초기화됩니다.</p>
        <Button variant="outline" onClick={() => choose('keys')}>코드 변경과 검사 확인</Button>
        <Button variant="outline" onClick={() => choose('guide')}>Wiki 초안과 원문 대조</Button>
      </DialogContent>
    </Dialog>
    <Toaster theme={dark ? 'dark' : 'light'} position="bottom-center" />
  </TooltipProvider>;
}

createRoot(document.getElementById('root')!).render(<App />);
