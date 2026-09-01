# Private Archive · Quiet Ledger UI Design QA

## Comparison target

- Source visual truth: `docs/superpowers/specs/assets/2026-08-30-private-archive-quiet-ledger-chat.png`
- Dark implementation: `output/private-archive-quiet-ledger-chat-qa/03-conversation-1440x900.png`
- Light implementation: `output/private-archive-quiet-ledger-chat-qa/03b-conversation-light-1440x900.png`
- Combined comparison: `output/private-archive-quiet-ledger-chat-qa/08-comparison-full.png`
- Cross-surface evidence: `output/private-archive-quiet-ledger-qa/`
- State: populated Chat conversation with a user prompt, document-style assistant answer, Markdown table, citation/source row, and composer; dark and light themes.
- Source pixels: 1487 × 1058. This is a single 1× design board containing dark and light states side by side.
- Implementation pixels and CSS viewport: 1440 × 900 at `deviceScaleFactor: 1` for each theme.
- Comparison-board pixels: 1600 × 920. The source and two implementation captures are fit without cropping into three labeled columns; no density downsampling was required.

## Findings

There are no remaining actionable P0, P1, or P2 differences.

- The implementation preserves the source hierarchy: persistent product navigation, conversation rail, restrained command header, right-aligned user prompt, document-like assistant response, compact table, source disclosure, and bottom composer.
- The implementation intentionally uses the product's live Korean copy, timestamps, context controls, and existing Lucide-style line icon family rather than reproducing static mock values. These variations do not change hierarchy or density.
- The assistant identity is rendered as the product's compact `Assistant` label instead of the mock's circular initial avatar. This is an acceptable P3 product-system variation because role recognition, alignment, and answer hierarchy remain clear.
- Theme switching lives in the persistent navigation and compact mobile header rather than only in the conversation header. This is an acceptable P3 placement variation that keeps the control available on every surface.

## Required fidelity surfaces

- Fonts and typography: system UI fallbacks, Korean optical weight, headings, metadata, body line height, table labels, truncation, and long-title wrapping were inspected at 1440, 1024, 760, and 390 CSS pixels. Hierarchy and wrapping are stable.
- Spacing and layout rhythm: navigation, conversation rail, content column, dividers, composer anchoring, card radii, and responsive paddings follow the compact ledger rhythm of the source. No persistent controls are cropped or overlapped.
- Colors and visual tokens: dark `#111416` canvas / `#171b1e` surface / `#5d83d6` accent and light `#f7f8f9` canvas / white surface / `#315dcc` accent are applied through shared semantic tokens. Measured root contrast was greater than 16:1 in both themes; focus rings are 2px solid.
- Image quality and asset fidelity: the target contains no photographic, illustrative, or product-image assets. UI icons remain sharp vector icons from the existing product icon language; no raster placeholder or decorative AI-generated asset was introduced.
- Copy and content: visible product branding is `개인 기록 / Private Archive`; Chat, Agentic, Knowledge, and Admin labels remain consistent. Empty-state and helper copy describe real product behavior without prompt leakage.

## Full-view comparison evidence

`output/private-archive-quiet-ledger-chat-qa/08-comparison-full.png` was inspected as one comparison input containing the approved source plus the dark and light Electron captures. It confirms the same large-region proportions, information order, low-chroma surfaces, blue active/primary states, table treatment, and composer placement.

## Focused-region evidence

A separate crop was not required because the 1440 × 900 captures were inspected at original resolution and the key detailed regions—navigation labels/icons, metadata, table cells, citation controls, focus treatment, and composer actions—were readable. Additional original-resolution evidence was inspected for Agentic empty state and Knowledge document layout at 1440 × 900 and 390 × 844.

## Comparison history

1. Initial responsive pass
   - Earlier P1: Knowledge at 390px was internally shifted left by an unbroken fixture title, clipping the start of the document.
   - Fix: constrained the Knowledge detail hierarchy to `max-width: 100%`, changed internal horizontal overflow to `clip`, normalized reader width/padding, and enabled safe long-text wrapping.
   - Post-fix evidence: `output/private-archive-quiet-ledger-qa/dark-knowledge-390x844.png` and `light-knowledge-390x844.png` show the complete title, body, actions, and table within the viewport.

2. Agentic empty-state pass
   - Earlier P1: the workspace-required card and the generic empty transcript notice both rendered, overlapping the composer on mobile and duplicating guidance on desktop.
   - Fix: marked the no-workspace message stage explicitly, suppressed the redundant transcript notice at every viewport, and compacted the mobile empty-state spacing.
   - Post-fix evidence: `output/private-archive-quiet-ledger-qa/dark-agentic-1440x900.png`, `light-agentic-1440x900.png`, and both `390x844` captures show one clear action card and an unobstructed composer.

3. Shell and light-state polish pass
   - Earlier P2: the desktop navigation position was not asserted, and disabled Agentic prompt copy was too faint in the light theme.
   - Fix: added navigation geometry/scroll assertions to the cross-surface smoke and set explicit disabled textarea foreground, background, and placeholder tokens.
   - Post-fix evidence: all desktop snapshots report `sideNavScrollTop: 0`, brand/footer rectangles within the 900px viewport, and the light Agentic 390px capture has readable disabled helper copy.

4. Final source comparison
   - Re-captured populated dark/light Chat after the responsive fixes and compared both with the approved board in the same 1600 × 920 comparison image.
   - No new P0/P1/P2 mismatch was found.

## Interaction and technical verification

- Actual Electron renderer captured at 1440 × 900, 1024 × 800, 760 × 900, and 390 × 844 for Chat, Agentic, Knowledge, and Admin in both themes.
- Verified theme choice, persisted theme after reload, navigation isolation, focus rings, contrast, horizontal overflow, desktop navigation geometry, Knowledge document-list overlay/backdrop, document-info drawer, data-add workspace, Markdown table rendering, and fixture cleanup.
- Populated Chat interactions verified: Context toggle, citation source toggle, compact conversation rail open, Escape close, and focus return.
- Renderer console errors during populated Chat capture: none.

## Implementation checklist

- [x] Shared dark/light semantic theme tokens and persistence.
- [x] `개인 기록 / Private Archive` product naming.
- [x] Quiet Ledger shell baseline shared by Chat, Agentic, Knowledge, and Admin.
- [x] Desktop, tablet, and mobile responsive behavior.
- [x] Keyboard focus, contrast, theme persistence, and core interaction smoke coverage.
- [x] Source-plus-implementation visual comparison at final state.

## Follow-up polish

- P3: If the product later standardizes identity avatars, replace the compact assistant label with the chosen shared identity component across Chat and Agentic together.

final result: passed
