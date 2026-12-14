import { useState } from 'react';
import {
  ArrowRight, BookOpen, ChevronDown, CircleAlert, Code2, FolderOpen,
  Library, MessageSquare, PanelLeftClose, Plus, Search, ShieldAlert, X
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Separator } from '@/components/ui/separator';
import { IconButton, Mark, NoMatches, status } from './common';
import { type Thread } from './examples';

type Selection = {
  threads: Thread[];
  choose: (id: string) => void;
};

function ThreadIcon({ thread }: { thread: Thread }) {
  const Icon = thread.phase === 'approval' ? ShieldAlert : thread.phase === 'failed' ? CircleAlert :
    thread.kind === 'wiki' ? BookOpen : thread.kind === 'code' ? Code2 : MessageSquare;
  return <Icon data-icon="inline-start" data-phase={thread.phase} />;
}

export function Sidebar({ threads, choose, active, find, newThread, close, mobile, help }:
  Selection & { active: string; find: () => void; newThread: (project?: string) => void;
    close: () => void; mobile: boolean; help: () => void }) {
  return <nav className="sidebar" aria-label="프로젝트 대화">
    <div className="brand bar"><Mark />Agentic
      <IconButton icon={mobile ? X : PanelLeftClose} label="대화 목록 닫기" className="ml-auto" onClick={close} />
    </div>
    <div className="nav-actions">
      <Button size="lg" className="new-button" onClick={() => newThread()}>
        <Plus data-icon="inline-start" />새 대화<kbd>Ctrl I</kbd>
      </Button>
      <Button size="lg" variant="ghost" className="search-button" onClick={find}>
        <Search data-icon="inline-start" />대화 검색<kbd>Ctrl K</kbd>
      </Button>
    </div>
    <Separator />
    <div className="projects">
      <div className="project-label">프로젝트</div>
      {[...new Set(threads.map(t => t.project))].map(project => {
        const items = threads.filter(t => t.project === project);
        return <Collapsible defaultOpen key={project} className="group/project">
          <div className="folder">
            <CollapsibleTrigger asChild>
              <Button variant="ghost" aria-label={project + ' 대화 목록'}>
                <FolderOpen data-icon="inline-start" />{project}
                <ChevronDown data-icon="inline-end" className="fold" />
              </Button>
            </CollapsibleTrigger>
            <IconButton icon={Plus} label={project + '에 새 대화'} size="icon-sm" onClick={() => newThread(project)} />
          </div>
          <CollapsibleContent>
            {items.map(t =>
              <Button key={t.id} variant="ghost" className="thread-link"
                title={t.title + ' · ' + status(t.phase).label} aria-current={t.id === active ? 'page' : undefined}
                onClick={() => choose(t.id)}>
                <ThreadIcon thread={t} />
                <span className="truncate">{t.title}</span>
                {t.phase !== 'done' && <span className="sr-only">{status(t.phase).label}</span>}
                <time>{t.draft || t.edited !== undefined ? '초안' : t.when}</time>
              </Button>)}
          </CollapsibleContent>
        </Collapsible>;
      })}
    </div>
    <div className="nav-footer">
      <Separator />
      <Button variant="ghost" onClick={help} className="about">
        <Library data-icon="inline-start" />
        <span>개인 기록<small>프로토타입 · 샘플 데이터</small></span>
        <ArrowRight className="ml-auto" data-icon="inline-end" />
      </Button>
    </div>
  </nav>;
}

export function Finder({ threads, choose, close }: Selection & { close: () => void }) {
  const [query, setQuery] = useState('');
  const hits = threads.filter(t =>
    [t.title, t.project, t.prompt, t.note, t.kind === 'wiki' && t.article, ...t.turns.map(turn => turn.prompt)]
      .join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  return <Dialog open onOpenChange={close}>
    <DialogContent className="search-dialog">
      <DialogHeader><DialogTitle>대화 검색</DialogTitle>
        <DialogDescription className="sr-only">프로젝트, 대화 제목, 요청과 Wiki 본문에서 찾습니다.</DialogDescription>
      </DialogHeader>
      <InputGroup>
        <InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput autoFocus type="search" name="conversation-search" aria-label="대화 검색어" placeholder="제목, 요청 또는 Wiki 본문 검색"
          value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && hits.length && !e.nativeEvent.isComposing) choose(hits[0].id);
          }} />
      </InputGroup>
      <div className="search-matches">
        {hits.map(t => <Button key={t.id} variant="ghost" onClick={() => choose(t.id)}>
          <ThreadIcon thread={t} /><span className="truncate">{t.title}</span><small>{t.project}</small>
        </Button>)}
        {!hits.length && <NoMatches title="검색 결과가 없습니다">다른 제목이나 단어로 검색해 보세요.</NoMatches>}
      </div>
    </DialogContent>
  </Dialog>;
}
