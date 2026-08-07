# Focused Canvas Design QA

## Comparison target

- Source visual truth: `D:\study\local_client\.worktrees\chat-focused-canvas\docs\superpowers\specs\assets\2026-08-07-chat-ui-redesign-option-1.png`
- Primary implementation screenshot: `D:\study\local_client\.worktrees\chat-focused-canvas\output\chat-focused-canvas-qa-2026-08-07\03-conversation-1440x900.png`
- Full-view comparison input: `D:\study\local_client\.worktrees\chat-focused-canvas\output\chat-focused-canvas-qa-2026-08-07\08-comparison-full.png`
- Focused-region comparison input: `D:\study\local_client\.worktrees\chat-focused-canvas\output\chat-focused-canvas-qa-2026-08-07\09-comparison-focus.png`
- Viewport: desktop `1440 × 900` CSS px; responsive checks at `900 × 900` and `760 × 900` CSS px.
- Pixel dimensions and density: source `1487 × 1058` px; primary implementation `1440 × 900` px; comparison boards `1600 × 920` px. Electron captures used `deviceScaleFactor: 1`. The full-view board normalizes both images to equal column width; focused crops normalize the main conversation region to approximately 730 CSS px width.
- State: light theme, active Chat workspace, realistic two-message customer-interview conversation, markdown table, one citation, collapsed source strip, short composer. The conversation and source strip are now produced through the guarded Chat smoke state hook and the production `renderMessages`/`mountChatWikiSaveActions` path. Additional captures cover empty, Context-open, long-draft, source-expanded, tablet, and narrow layouts.

## Evidence

### Full-view comparison

The combined full-view board shows the same three-region hierarchy as the source: a narrow global rail, a 320 px conversation rail, and one dominant transcript canvas with a bottom composer. The rendered app preserves the source's teal accent, white/soft-gray surfaces, restrained borders, right-aligned user question, centered answer column, table hierarchy, local source block, and short bottom composer.

### Focused-region comparison

The focused board makes the key details readable at a common scale: user-question measure, assistant heading/body hierarchy, table grid and row rhythm, citation placement, source ownership, composer height, action grouping, placeholder copy, and send-button placement. A focused comparison was required because those details were too small to judge reliably from the full-view board alone.

### Additional implementation captures

- Empty state: `output/chat-focused-canvas-qa-2026-08-07/01-empty-1440x900.png`
- Context open: `output/chat-focused-canvas-qa-2026-08-07/02-context-open-1440x900.png`
- Long draft: `output/chat-focused-canvas-qa-2026-08-07/04-long-draft-1440x900.png`
- Citation source expanded: `output/chat-focused-canvas-qa-2026-08-07/05-citation-source-1440x900.png`
- Composer keyboard focus: `output/chat-focused-canvas-qa-2026-08-07/10-composer-focus-1440x900.png`
- Tablet: `output/chat-focused-canvas-qa-2026-08-07/06-conversation-900x900.png`
- Narrow: `output/chat-focused-canvas-qa-2026-08-07/07-conversation-760x900.png`

## Findings

No actionable P0, P1, or P2 findings remain.

- Typography: the implementation uses the product's Korean UI stack (`Pretendard`, `Noto Sans KR`, `Malgun Gothic`, `Segoe UI` fallbacks), keeps 15 px answer prose with a readable line height, and preserves clear heading/table hierarchy. The user role is localized to `나`; Assistant remains the product's established label.
- Spacing and layout rhythm: fixed navigation stays within the approved 92 px + 320 px footprint, answer prose stays at or below 800 px, the revised user bubble stays at or below 56% of answer width on desktop, and the short composer stays at or below 120 px. The 900 px and 760 px layouts use an overlay conversation drawer and do not introduce horizontal overflow.
- Colors and tokens: teal accent, pale-teal user surface, neutral canvas, line colors, hover/selected states, and focus treatment consistently use existing V3 tokens. Prompt contrast remains at least 4.5:1 in the automated smoke check.
- Image quality and asset fidelity: the target contains no photo, illustration, or decorative raster asset that needs reproduction. Existing product brand and navigation assets are retained; no CSS-art, emoji, placeholder illustration, or handcrafted SVG substitute was introduced.
- Copy and content: visible Chat controls are concise Korean (`대화`, `첨부`, `출처`, `모드`, `더보기`, `보내기`, `본문 복사`). The source row exposes citation ID, document title, and path. Dynamic answer content differs only where the QA fixture is shorter than the mock.
- Icons: the redesign intentionally retains the product's current shell icon family. Composer actions use the approved text labels instead of inventing new icons. The source's document/page/external glyphs are not reproduced when the live citation record does not guarantee equivalent metadata.
- Interaction and accessibility: Context, source expansion, desktop rail collapse/restore, compact rail open/current-thread selection/Escape close, and focus return were exercised. Closed compact rails are `inert` and `aria-hidden`; every new rail, composer, source, inline citation, citation-modal action, Context, and overflow control meets the 44 px compact target checks. Scrims stay out of the tab order; no runtime console errors were captured.
- Citation ownership: two assistant answers intentionally reuse `D1`. The product render path verifies that selecting the second answer activates only its own source strip, opens the correct MCP source, and keeps missing-document feedback inside the owning answer.
- Recovery affordance: a model-list failure visibly marks the Context trigger, exposes its warning through `aria-describedby`, explains that Context values belong to the current conversation, and opens Admin directly on AI connection settings.

## Comparison history

### Iteration 1 — blocked

- [P1] Compact conversation trigger expanded into a dominant full-width primary button at 900 px.
  - Before evidence: `output/chat-focused-canvas-qa-2026-08-07/00-before-responsive-900x900.png`
  - Fix: constrained the trigger to intrinsic width, removed flex growth, and applied a neutral surface treatment while preserving a 44 px target.
  - Post-fix evidence: `output/chat-focused-canvas-qa-2026-08-07/06-conversation-900x900.png` and `07-conversation-760x900.png`.
- [P2] Desktop user question occupied 72% of the answer width and visually dominated the assistant response.
  - Before evidence: `output/chat-focused-canvas-qa-2026-08-07/00-before-conversation-1440x900.png`
  - Fix: reduced the desktop user bubble to `min(52%, 620px)` while retaining the 88% narrow-layout override.
  - Post-fix evidence: `output/chat-focused-canvas-qa-2026-08-07/03-conversation-1440x900.png` and the combined full-view board.
- [P1] The borderless textarea removed the visible keyboard focus ring from the single-surface composer.
  - Before evidence: `smoke:chat-attachment-paste-ui` reported an active, `:focus-visible` prompt with no token focus ring on the composer.
  - Fix: moved focus ownership to `.composer-shell:focus-within` and applied `--v3-focus-ring` to the surface that visually owns the input.
  - Post-fix evidence: `output/chat-focused-canvas-qa-2026-08-07/10-composer-focus-1440x900.png`; the smoke compares the resolved composer shadow with the resolved focus-ring token.

### Iteration 2 — passed

- Re-captured the same desktop and compact states after the fixes.
- Rebuilt the full-view and focused-region comparison inputs.
- Confirmed no remaining actionable P0/P1/P2 mismatch in typography, spacing, colors, assets, copy, interaction states, responsiveness, or accessibility.

### Iteration 3 — review remediation passed

- Restored a visible, focused desktop opener after collapsing the conversation rail without losing the active query, then moves focus into the restored rail when it is reopened.
- Scoped citation reveal and feedback by stable answer key so repeated citation IDs cannot cross answer boundaries.
- Closed the compact drawer even when the current thread is selected, moved focus to the prompt before applying `inert`, and removed hidden rail descendants from the tab order.
- Raised every compact rail, Context, composer-overflow, source, inline citation, and citation-modal action to at least 44 px. The responsive smoke opens Context, composer overflow, and a guarded production Wiki citation modal, then measures both `닫기` and `Knowledge에서 열기` at both compact widths.
- Added Context ownership guidance, model-error warning styling, and a direct Admin connection recovery action.
- Removed hand-built source UI from the visual fixture; captures and smoke assertions now exercise the production Chat rendering path for source expansion, source selection, MCP success, and missing-document feedback.

## Open questions

- None blocking. The English global shell labels (`Chat`, `Agentic`, `Knowledge`, `Admin`) remain an intentional existing-product convention outside the Chat-only redesign scope.

## Implementation checklist

- [x] Keep one dominant transcript canvas and one composer.
- [x] Localize Context, source, copy, and composer actions.
- [x] Keep conversation navigation fixed on desktop and overlay it below 1024 px.
- [x] Keep source metadata attached to the owning assistant response.
- [x] Preserve keyboard dismissal, focus return, touch targets, and overflow behavior.
- [x] Capture and compare desktop, Context, long-draft, source-expanded, tablet, and narrow states.

## Follow-up polish

- [P3] If the global shell is localized in a later product-wide pass, align its English menu labels with the Korean Chat surface in one coordinated change.

## Verification evidence

- `npm.cmd run build`: passed.
- `node build/scripts/smoke-workspace-ui.js --port <isolated-port>`: passed at 1440 × 900, 900 × 900, and 760 × 900, including duplicate-`D1` ownership, model-error recovery, collapse/reopen focus, rail inert behavior, and measured 44 px targets for opened Context, overflow, inline citation, and citation-modal controls.
- Focused renderer, markdown, attachment, model-sync, conversation-find, long-prompt, Electron-security, and workspace UI smokes: passed.
- `smoke:chat-attachment-paste-ui`: passed with the resolved composer shadow exactly matching `--v3-focus-ring` after response completion.
- `smoke:knowledge-wiki-ui`: passed with Focused Canvas ownership assertions replacing the retired compact-console expectations.
- `node build/scripts/smoke-all.js`: passed all 128 suites.
- Capture run: no window, promise-rejection, or console errors recorded.

final result: passed
