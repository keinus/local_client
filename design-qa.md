# Full renderer UI design QA

## Scope

- Production renderer: `renderer/index.html`, `renderer/app.ts`, `renderer/chat-markdown-viewer.tsx`
- Design system: `renderer/styles-v3/00-tokens.css` through `renderer/styles-v3/90-responsive.css`
- Payload assembly: `scripts/build-renderer.ts`
- Reference concepts:
  - `docs/prototypes/chat-kb-agentic/concepts/chat-concept.png`
  - `docs/prototypes/chat-kb-agentic/concepts/agentic-concept.png`
  - `docs/prototypes/chat-kb-agentic/concepts/knowledge-concept.png`
  - `docs/prototypes/chat-kb-agentic/concepts/admin-concept.png`

## Implementation result

The production renderer now shares one semantic token layer, one persistent dark navigation shell, consistent controls, and feature-owned layout modules. The existing Electron bridge, DOM IDs, delegated `data-*` actions, and asynchronous state machines remain intact.

- Global shell: four icon-led destinations, concise at-a-glance runtime facts, keyboard focus rings, drawer navigation below 1080px, and a transparent dismissal scrim.
- Chat: conversation history is a dedicated rail; model, preset, and per-session RAG controls form a compact runtime header; the transcript remains the only flexible reading surface; the composer stays pinned and retains its 400px input cap.
- Agentic: workspace, Git, TODO, and run history form the context rail; the transcript dominates the main surface; approvals, lazy tool details, live append behavior, and the compact command menu remain available.
- Knowledge: real Wiki/Sources navigation remains master/detail, while creation, import, refresh, filter, bulk, maintenance, revision, lint, and change-set actions keep their current contracts.
- Admin: save/reload/reset form a command bar; the seven sections use an ARIA tab contract; overview facts precede the connection form; endpoints and token management share a clear support column.

## Concept comparison

The concepts and implementation captures were inspected at the concepts' native 1586x992 size and at 900x1200 and 760x900.

1. Navigation width, dark/light contrast, teal selection, and icon rhythm follow the same system across all four screens.
2. Chat preserves the concept's conversation rail, compact model/preset controls, central reading surface, and bottom composer without replacing real RAG controls with mock data.
3. Agentic preserves the concept's context-to-transcript hierarchy while keeping the production Git/TODO/run contracts and high-volume lazy rendering.
4. Knowledge preserves the concept's library/detail split while rendering the actual path tree and lifecycle tools rather than a static document mock.
5. Admin follows the generated concept's command bar, seven-section subnav, overview strip, and two-column connection layout while retaining every production field.
6. At 761-1080px the global navigation becomes a drawer instead of leaving a reserved blank column. At 760px Chat keeps a 280px message viewport in the tested empty/default-collapsed state, while expanded settings scroll within a capped session panel.

Copy intentionally differs where the concepts use demonstration content. Production labels, live status copy, actual model metadata, Wiki counts, empty states, and security-sensitive token wording remain source-of-truth. Native Windows title/menu chrome is outside the renderer capture and was not recreated in HTML.

## Interaction and accessibility QA

- Admin section tabs expose `tab`, `tabpanel`, `aria-selected`, roving `tabIndex`, and Left/Right/Home/End navigation.
- Mobile navigation exposes `aria-expanded`, closes from its scrim and Escape, and restores focus to the menu button.
- Chat and Agentic conversation find support Ctrl/Cmd+F, next/previous, Escape, and CSS Highlight ranges. Matching lazy Agentic tool output is hydrated only when needed and its ancestor details are revealed.
- `:focus-visible`, reduced-motion, forced-colors, minimum mobile targets, and semantic live/log regions are preserved.
- Agentic transcript/message segments retain `content-visibility:auto`; closed lazy code is absent from the DOM until opened or searched.
- Knowledge and Admin keep explicit internal scroll owners. All captured viewports report no horizontal document overflow.

## Visual evidence

- Native implementation: `C:/Users/keinu/.codex/artifacts/local-client-full-ui-qa/final-native-{workspace,agentic,knowledge,admin}.png`
- Responsive implementation: `C:/Users/keinu/.codex/artifacts/local-client-full-ui-qa/final2-900-*.png`, `final2-760-*.png`
- Browser method: the static concept prototype was inspected in the in-app Browser. Production UI verification used Electron CDP because the real renderer depends on the Electron preload and `window.appApi`; the in-app Browser tab did not retain that Electron-only state.

## Verification

- `npm.cmd run build`
- `node build/scripts/smoke-renderer-bootstrap-resilience.js`
- `node build/scripts/smoke-electron-security.js`
- `node build/scripts/smoke-agentic-workspace-ui.js`
- `node build/scripts/smoke-agentic-rendering.js`
- `node build/scripts/smoke-conversation-find.js`
- `node build/scripts/smoke-admin-diagnostics-ui.js`
- `node build/scripts/smoke-knowledge-wiki-ui.js`
- `node build/scripts/smoke-knowledge-kb-lifecycle-ui.js`
- `node build/scripts/smoke-chat-attachment-paste-ui.js`
- `node build/scripts/smoke-markdown-copy-placement.js`
- `node build/scripts/smoke-html-preview.js`
- `node build/scripts/smoke-workspace-ui.js --port 9335`

No unresolved horizontal overflow, renderer bootstrap, Electron security, or P0/P1 interaction regression remains in the implemented UI scope.

Final result: passed
