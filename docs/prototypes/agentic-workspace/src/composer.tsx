import { useRef } from 'react';
import {
  ArrowUp, BookOpen, ChevronDown, GitBranch, ListChecks, Paperclip, Plus, ShieldCheck, Square, X
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group';
import { Separator } from '@/components/ui/separator';
import { IconButton, Menu, type Workspace } from './common';
import { models, policies } from './examples';

export function Composer({ thread, update, send, stop }: Workspace & { send: () => void; stop: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const empty = thread.kind === 'empty';
  const busy = thread.turns.at(-1)?.reply === undefined && thread.turns.length > 0;
  const waiting = thread.phase === 'approval';
  const canSend = !!(thread.draft.trim() || thread.attachment);
  const commands = [
    { label: '검증 결과 요약', icon: ListChecks, text: '검증 결과를 요약해 줘.' },
    { label: 'Wiki 초안 작성', icon: BookOpen, text: '검색 관련 자료를 찾아서 Wiki 초안을 작성해 줘.' }
  ];
  function fill(text: string) {
    update({ draft: text });
    requestAnimationFrame(() => document.getElementById('prompt')?.focus());
  }
  return <div className="composer-wrap">
    <div className="composer-width">
      {thread.draft === '/' && <div className="slash">
        {commands.map(cmd => <Button key={cmd.label} variant="ghost" onClick={() => fill(cmd.text)}>
          <cmd.icon data-icon="inline-start" />{cmd.label}</Button>)}
      </div>}
      <input type="file" name="attachment" hidden ref={input} onChange={e => {
        const file = e.target.files?.[0];
        if (file) update({ attachment: file.name });
        e.target.value = '';
      }} />
      <InputGroup className="composer">
        {thread.attachment && <InputGroupAddon align="block-start" className="attachment">
          <Paperclip /><span className="truncate">{thread.attachment}</span>
          <IconButton size="icon-xs" label="첨부 취소" icon={X} onClick={() => update({ attachment: undefined })} />
        </InputGroupAddon>}
        <InputGroupTextarea id="prompt" aria-label="작업 요청" rows={2}
          value={thread.draft} onChange={e => update({ draft: e.target.value })}
          placeholder={waiting ? '승인 대기 중에도 요청을 작성할 수 있습니다' :
            empty ? '작업을 요청하세요' : '후속 작업을 요청하세요'}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && thread.draft === '/') update({ draft: '' });
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (canSend && !busy && !waiting) send();
            }
          }} />
        <InputGroupAddon align="block-end">
          <Menu trigger={<InputGroupButton size="icon-sm" variant="ghost" aria-label="첨부 및 빠른 요청">
            <Plus data-icon="inline-start" /></InputGroupButton>}
            items={[
              { label: '파일 첨부', icon: Paperclip, action: () => input.current?.click() },
              ...commands.map(cmd => ({ label: cmd.label, icon: cmd.icon, action: () => fill(cmd.text) }))
            ]} />
          <Separator orientation="vertical" />
          <Menu title={empty ? '사용할 모델' : '모델 변경은 새 대화에서 가능합니다'}
            trigger={<InputGroupButton size="sm" aria-label={'모델 ' + thread.model}>
              {thread.model}<ChevronDown data-icon="inline-end" />
            </InputGroupButton>}
            items={models.map(model => ({ label: model, action: () => update({ model }),
              selected: thread.model === model, disabled: !empty && model !== thread.model }))} />
          <Menu title="샘플 실행 권한"
            trigger={<InputGroupButton size="sm" aria-label={'권한 ' + thread.policy}>
              <ShieldCheck data-icon="inline-start" />{thread.policy}<ChevronDown data-icon="inline-end" />
            </InputGroupButton>}
            items={policies.map(policy => ({ label: policy, action: () => update({ policy }),
              selected: thread.policy === policy }))} />
          {busy ?
            <InputGroupButton size="icon-sm" className="send" aria-label="응답 중지" variant="default" onClick={stop}>
              <Square data-icon="inline-start" fill="currentColor" />
            </InputGroupButton> :
            <InputGroupButton size="icon-sm" className="send" aria-label="요청 보내기" variant="default"
              aria-disabled={!canSend || waiting} title={waiting ? '검사 승인 또는 거절 후 보낼 수 있습니다' : '요청 보내기'}
              onClick={() => { if (canSend && !waiting) send(); }}>
              <ArrowUp data-icon="inline-start" />
            </InputGroupButton>}
        </InputGroupAddon>
      </InputGroup>
      <div className="under-input">
        <span><GitBranch />main</span>
        <span>{thread.attachment ? '파일 이름만 표시됩니다' : thread.draft ? 'Shift + Enter로 줄바꿈' : '/ 빠른 요청'}</span>
      </div>
    </div>
  </div>;
}
