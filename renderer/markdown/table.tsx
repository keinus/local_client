// shadcn/ui Table (MIT, see assets/shadcn-LICENSE.md). Slot styles live in 80-markdown.css.
import React from 'react';
import type { ExtraProps } from 'react-markdown';

type MarkdownProps<T extends keyof React.JSX.IntrinsicElements> = React.ComponentProps<T> & ExtraProps;

export function Table({ node, ...props }: MarkdownProps<'table'>) {
  return (
    <div data-slot="table-container" className="markdown-table-wrap">
      <table {...props} data-slot="table" />
    </div>
  );
}

export function TableHeader({ node, ...props }: MarkdownProps<'thead'>) {
  return <thead {...props} data-slot="table-header" />;
}

export function TableBody({ node, ...props }: MarkdownProps<'tbody'>) {
  return <tbody {...props} data-slot="table-body" />;
}

export function TableRow({ node, ...props }: MarkdownProps<'tr'>) {
  return <tr {...props} data-slot="table-row" />;
}

export function TableHead({ node, ...props }: MarkdownProps<'th'>) {
  return <th {...props} data-slot="table-head" />;
}

export function TableCell({ node, ...props }: MarkdownProps<'td'>) {
  return <td {...props} data-slot="table-cell" />;
}
