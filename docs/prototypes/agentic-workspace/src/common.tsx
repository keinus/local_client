import { type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ArrowUpRight, Check, CircleAlert, CircleDashed, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { type Phase, type Tab, type Thread } from './examples';

export type Workspace = {
  thread: Thread;
  update: (patch: Partial<Thread>) => void;
  open: (tab: Tab, patch?: Partial<Thread>) => void;
};

export function Mark() {
  return <svg className="mark" viewBox="0 0 34 34" fill="currentColor" aria-hidden="true">
    <path d="M15.3 2.6c1.1-.7 2.3-.7 3.4 0l13.1 7.1c.9.5.9 1.8 0 2.3l-13.1 7.2c-1.1.6-2.3.6-3.4 0L2.2 12c-.9-.5-.9-1.8 0-2.3z"/>
    <path d="m1.8 16.9 2.9-1.6 10.6 5.8c1.1.6 2.3.6 3.4 0l10.6-5.8 2.9 1.6c.6.4.6 1.3 0 1.7l-13.5 7.3c-1.1.6-2.3.6-3.4 0L1.8 18.6c-.6-.4-.6-1.3 0-1.7Z" opacity=".78"/>
    <path d="m1.8 23.4 2.9-1.6 10.6 5.8c1.1.6 2.3.6 3.4 0l10.6-5.8 2.9 1.6c.6.4.6 1.3 0 1.7l-13.5 7.3c-1.1.6-2.3.6-3.4 0L1.8 25.1c-.6-.4-.6-1.3 0-1.7Z" opacity=".48"/>
  </svg>;
}

export function IconButton({ label, icon: Icon, ...props }:
  { label: string; icon: LucideIcon } & ComponentProps<typeof Button>) {
  return <Tooltip>
    <TooltipTrigger asChild>
      <Button type="button" size="icon" variant="ghost" aria-label={label} {...props}>
        <Icon data-icon="inline-start" />
      </Button>
    </TooltipTrigger>
    <TooltipContent sideOffset={5}>{label}</TooltipContent>
  </Tooltip>;
}

export function Menu({ trigger, title, items, align = 'start' }: {
  trigger: ReactElement;
  title?: string;
  items: { label: string; icon?: LucideIcon; action: () => void; selected?: boolean; disabled?: boolean }[];
  align?: 'start' | 'end';
}) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
    <DropdownMenuContent align={align} sideOffset={6} className="min-w-44">
      <DropdownMenuGroup>
        {title && <DropdownMenuLabel>{title}</DropdownMenuLabel>}
        {items.map(({ label, icon: Icon, selected, action, disabled }) =>
          <DropdownMenuItem key={label} onSelect={action} disabled={disabled}>
            {Icon && <Icon />}{label}{selected && <Check className="ml-auto" />}
          </DropdownMenuItem>)}
      </DropdownMenuGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function NoMatches({ title, children }: { title: string; children: ReactNode }) {
  return <Empty><EmptyHeader><EmptyTitle>{title}</EmptyTitle>
    <EmptyDescription>{children}</EmptyDescription></EmptyHeader></Empty>;
}

export function Action({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <Button variant="link" size="sm" className="jump" onClick={onClick}>
    {children}<ArrowUpRight data-icon="inline-end" />
  </Button>;
}

export function status(phase: Phase) {
  return {
    done: { icon: Check, label: '완료' },
    failed: { icon: CircleAlert, label: '검증 실패' },
    approval: { icon: CircleDashed, label: '승인 대기' },
    skipped: { icon: CircleDashed, label: '검증 생략' }
  }[phase];
}

export async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success('클립보드에 복사했습니다.');
  } catch {
    toast.error('복사할 텍스트를 선택하고 Ctrl+C를 눌러 주세요.');
  }
}
