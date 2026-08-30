# Shadcn Shell Baseline Redesign

## Scope

This baseline redesign establishes the shared shell for the later screen-by-screen UI work. It changes the persistent global navigation, shared semantic tokens, base controls, and the main workspace foundation without changing routes, renderer state, IPC, or feature behavior.

The accepted visual reference is:

![Shadcn shell baseline](assets/2026-08-30-shadcn-shell-baseline.png)

## Information architecture lock

- Brand: `사유 기록`, `Personal Archive`
- Primary navigation: `Chat`, `Agentic`, `Knowledge`, `Admin`
- Footer actions: `설정`, `도움말 및 지원`
- Existing feature-owned headers, rails, content, forms, and responsive drawers remain in place.
- Existing element IDs, `data-*` actions, ARIA relationships, and event delegation targets remain unchanged.

## Design system

- Global sidebar: 224px desktop width, deep charcoal surface, single-line navigation labels, consistent 1.75px outline icons, subdued hover, indigo selected marker.
- Main workspace: light cool-gray application background with white content surfaces and no decorative gradient or glow.
- Typography: Pretendard/Noto Sans KR system stack, 14px baseline body, 13px controls, restrained weight hierarchy.
- Controls: 36px default height, 7px radius, neutral border, indigo focus ring, semantic primary/secondary/destructive variants.
- Containers: spacing and separators first; panels use 1px borders and minimal elevation; overlays alone receive material shadow.
- Status: dedicated success, warning, and destructive tokens rather than raw feature colors.

## Shadcn composition mapping

The renderer shell remains vanilla TypeScript. The shadcn Sidebar composition is mapped onto the existing DOM so a framework migration is not introduced during a visual-baseline change:

- `SidebarHeader` -> `.brand-row`
- `SidebarContent` / `SidebarMenu` -> `.menu` and `.menu-item`
- `SidebarFooter` -> `.nav-footer`
- `SidebarInset` -> `.main-panel`
- `SidebarTrigger` / mobile off-canvas state -> existing `openNavBtn`, `closeNavBtn`, `navScrim`, and `body.nav-open`

## Responsive behavior

- Desktop uses the persistent 224px sidebar.
- At the existing compact breakpoint, the sidebar becomes the current off-canvas drawer and the main workspace receives a light mobile header.
- Feature-owned rails and drawers retain their current responsive boundaries for later detailed redesign.

## Non-goals

- No new product areas or routes.
- No React/Tailwind migration of the vanilla renderer shell.
- No provider, model, storage, or IPC changes.
- No detailed redesign of every Chat, Agentic, Knowledge, or Admin component in this baseline phase.
