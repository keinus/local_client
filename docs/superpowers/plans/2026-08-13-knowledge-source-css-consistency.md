# Knowledge Source CSS Consistency Implementation Plan

> Execute in the current user-approved workspace with strict RED-GREEN verification and real Electron captures.

## Task 1: Add renderer-level regression evidence

**Files:**
- Modify: `scripts/smoke-knowledge-reader-fidelity-ui.ts`

1. Add an owned raw Source fixture and safe cleanup.
2. Collect computed foreground/background colors for the Source tree, textarea, and size meter.
3. Collect pairwise command-bar rectangles and horizontal-overflow evidence at the supported viewports.
4. Assert WCAG AA text contrast, non-white Source surfaces, non-overlap, and no horizontal overflow.
5. Run the smoke and confirm it fails for the current defect.

## Task 2: Move the conflicting Knowledge styles to V3 ownership

**Files:**
- Modify: `renderer/styles-v3/60-knowledge.css`
- Modify: `renderer/styles-v3/90-responsive.css`

1. Replace absolute search placement and translated/widely spaced actions with intrinsic grid placement.
2. Add token-based Source tree, textarea, and meter backgrounds, borders, and text colors.
3. Normalize Knowledge responsive selector specificity and stack command-bar regions at `<= 760px`.
4. Run the focused smoke to green.

## Task 3: Render and verify all breakpoints

1. Capture and inspect desktop Source and Wiki views.
2. Capture and inspect the `1024x800` intermediate layout.
3. Capture and inspect the `760x900` narrow layout.
4. Correct visible alignment, clipping, or contrast regressions before continuing.

## Task 4: Final regression verification

1. Run `npm.cmd run smoke:knowledge-reader-fidelity-ui`.
2. Run `npm.cmd run smoke:cross-surface-ui`.
3. Run `npm.cmd run smoke:slate-theme`.
4. Run `git diff --check` and review the final diff without including unrelated user files.
