# Cross-surface slate redesign QA

## Comparison target

- Source visual truth path: `docs/superpowers/specs/assets/2026-08-12-cross-surface-slate-redesign.png`
- Implementation screenshot path: `output/cross-surface-slate-redesign/admin-1440x900.png`
- Combined full-view evidence: `output/cross-surface-slate-redesign/comparison-admin-full.png`
- Combined focused evidence: `output/cross-surface-slate-redesign/comparison-admin-focus.png`
- Cross-surface desktop evidence: `output/cross-surface-slate-redesign/cross-surface-1440-board.png`
- Cross-surface responsive evidence: `output/cross-surface-slate-redesign/cross-surface-responsive-board.png`
- Viewport: 1440 x 900 CSS px for the source-to-implementation comparison; additional checks at 1024 x 800 and 760 x 900 CSS px.
- Pixel dimensions and density normalization: the source is 1586 x 992 px and was proportionally normalized to 1440 x 900 px for the comparison board. The implementation capture is 1440 x 900 px at `deviceScaleFactor: 1`, matching its 1440 x 900 CSS viewport. The aspect ratios differ by less than 0.1%, so no crop or device-frame compensation was required.
- State: Admin > AI 연결, clean configuration state, isolated Electron smoke-test data. The implementation's saved-state notice reflects live runtime state; this expected dynamic copy differs from the static source notice.

## Full-view comparison evidence

The combined full-view board shows the same persistent navigation width, command bar height, secondary Admin navigation, primary form measure, right status rail, 1px divider system, flat 8–10px surface radii, and low-saturation slate-blue selection treatment. The implementation preserves the source hierarchy without gradients, green accents, neon controls, or bright work surfaces. The live notice copy is longer than the static source copy but remains within the reserved command-bar region without overlap or truncation.

## Focused region comparison evidence

The focused header/navigation/form board was required because the full-view board reduces input borders, small labels, and command controls. At full pixel density, typography weight, search height, tab selection, input fill, border color, button fill, and form-row spacing align with the source. The product uses the same Korean system font stack and PA brand mark in both artifacts. No source photography, illustration, or decorative image asset is present, so there is no raster crop, compression, masking, or replacement-asset mismatch to resolve.

## Required fidelity surfaces

- Fonts and typography: Korean UI text uses the existing Noto Sans KR / Malgun Gothic / Segoe UI fallback stack, with matching compact labels, section hierarchy, line height, and truncation behavior. No actionable type-size, weight, or wrapping drift remains.
- Spacing and layout rhythm: desktop region proportions match the source. At 1024 and 760 px, navigation becomes a dark 54px shell bar, drawers replace fixed rails where required, and all inspected roots remain free of horizontal overflow.
- Colors and visual tokens: canvas `#0c1118`, navigation `#0f1621`, panels `#131b26`, borders `#304054`, selection `rgba(111, 143, 183, 0.16)`, accent `#6f8fb7`, warning amber, and danger coral are consistent across Admin, Chat, Agentic, and Knowledge. Computed root text contrast is 16.84:1 and focus rings are 2px `#94afd0`.
- Image quality and asset fidelity: no image-led content is part of this workbench target. The source and implementation share the same app mark and icon treatment; no placeholder art, generated substitute, custom illustration, or low-resolution asset was introduced.
- Copy and content: stable product labels and navigation copy match. Differences are limited to live configuration/status values and are expected for the isolated runtime state.
- Interaction and accessibility: top-level view switching, Admin navigation and save states, Chat rail/context/citation controls, Agentic status surfaces, Knowledge Wiki/Raw layout, keyboard focus, compact drawers, and responsive overflow were exercised. Focus indicators remain visible and semantic status is not conveyed by green alone.

## Findings

No actionable P0, P1, or P2 findings remain.

Residual P3: the static source notice and isolated runtime notice contain different status sentences. This is expected dynamic content and does not change layout, hierarchy, or task completion.

## Comparison history

### Iteration 1 — blocked

- [P1] Knowledge retained legacy white empty-state, explorer header, tree, search, and utility surfaces. Initial evidence showed a bright document canvas against otherwise dark Admin, Chat, and Agentic workspaces; computed background was `rgb(255, 255, 255)`.
- Fix: added scoped Knowledge workbench overrides for empty, explorer, reader, editor, drawer, warning, and review states in `renderer/styles-v3/60-knowledge.css`.
- Post-fix evidence: `cross-surface-1440-board.png`; guarded Knowledge surfaces now compute to `rgb(19, 27, 38)`, `rgb(15, 22, 33)`, or `rgb(26, 37, 51)`.

### Iteration 2 — blocked

- [P1] The 1024px and 760px global shell header still used a white translucent legacy background.
- [P2] At 760px, the Knowledge global search's desktop flex basis expanded vertically, producing a 704px command header and leaving only 124px for the library.
- Fix: moved compact shell controls to `--v3-nav`, removed the light blur treatment, reset the Knowledge search flex basis, and removed duplicate compact toolbar padding in `renderer/styles-v3/90-responsive.css`. The Agentic compact inspector also received the dark shared surface and border tokens.
- Post-fix evidence: `cross-surface-responsive-board.png`; the shell bar is dark at both responsive widths, Knowledge's 760px command header is 196px, and 632px remains available for content.

### Iteration 3 — passed

- Re-captured all 12 surface/viewport combinations from a fresh isolated Electron process.
- Re-ran the computed-style gate for exact canvas/text/accent tokens, 2px focus indicators, guarded inner surfaces, visible-view isolation, and horizontal overflow.
- Re-compared the normalized Admin source and implementation through the combined full-view and focused boards. No actionable P0/P1/P2 difference remained.

## Implementation checklist

- [x] Match the selected Admin source at 1440 x 900.
- [x] Apply the same slate tokens to Chat, Agentic, and Knowledge.
- [x] Remove remaining green, fluorescent, white work-surface, gradient, and glow treatments.
- [x] Verify focus, contrast, view switching, and overflow at 1440, 1024, and 760 px.
- [x] Re-capture and compare after every P1/P2 fix.

final result: passed
