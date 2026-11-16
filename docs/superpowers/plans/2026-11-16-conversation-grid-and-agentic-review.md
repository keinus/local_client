# Conversation Grid and Agentic Review Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for inline implementation and a final independent review.

**Goal:** Apply the approved Agentic audit and align Agentic and Chat content/composers with their central grid.

**Architecture:** Preserve the existing renderer, drafts, transcript nodes and panel controls. Use shared central-column gutters in the existing conversation stylesheet, repair the Codex verification row, and add a persistent approval shortcut that returns to the existing transcript approval card.

**Tech Stack:** TypeScript ES2022, CommonJS, DOM renderer, CSS Grid, Electron smoke scripts, Chrome visual validation.

**Spec:** User-approved `output/agentic-design-audit-2026-11-16/report.html`, including the added Agentic + Chat grid requirements.

## Global Constraints

- Existing checkout is clean on main; reuse it. No commit, release or dependency changes are needed for this request.
- Main content width is the central grid's available width minus shared gutters, not a fixed reading-column cap.
- Align all Agentic panels, approval/outcome containers, project bar and composer; align Chat content, attachments and composer, including expanded composition.
- Retain native editor/draft/selection preservation, transcript scroll behavior, sidebar controls, code/table overflow containment and Electron security defaults.
- Review actions remain scoped to the active run. Approval decisions stay in the existing transcript card.
- Browser validation uses Chrome only. Existing isolated Electron smoke scripts remain the repository regression checks.

## Review Focus

- 900/1280/1920px, mobile and wider windows: matching content/composer edges with no page overflow.
- History/review/source panels opening and closing: width follows the remaining central column.
- Long code/tables, attachments and expanded input: containment and drafts survive layout changes.
- Approval while viewing another tab or prior run: shortcut returns to the active request without approving it.
- Initial no-project/no-run state: one clear setup action, no meaningless execution chrome, first run restores controls.

## Tasks

### 1. Reproduce and repair grid and verification layout

Files: `scripts/smoke-conversation-grid.ts`, `renderer/styles-v3/95-conversations.css`, `renderer/features/agentic/run-workspace-view.ts`, existing Chat/Agentic usability smoke expectations.

- [x] Add a rendered regression script measuring content, composer, project and tab edges against the central column; include Codex command body width and wrapping.
- [x] Build Node/renderer and run the regression before changes; record the actual failure.
- [x] Apply shared gutter/full-width layout and a verification row matching the existing 3-column structure.
- [x] Replace obsolete fixed-width expectations with central-grid bounds; rerun the same regression.

### 2. Apply approved interaction and readability findings

Files: Agentic `view.ts`, `run-workspace-view.ts`, `events.ts`, `history-view.ts`, conversation stylesheet and the regression script.

- [x] Cover approval access from non-conversation tabs, duplicate inspector content, idle chrome and primary-button contrast.
- [x] Show pending-approval navigation outside tab-specific content; focus and scroll to the active request when selected.
- [x] Keep inspector content complementary to the central changes/verification view.
- [x] Hide idle status/timer/results navigation before a first run and inactive composer before a project is selected; offer brief task examples after selection.
- [x] Correct scoped primary-button foreground contrast in both themes; run targeted regression.

### 3. Validate the complete change

- [x] Run Node/renderer builds and relevant Agentic workspace, project-layout, Chat usability and Agentic usability smoke checks. Re-run any failed command in the same directory after fixing it.
- [x] Inspect Chrome dark Agentic at 1920/1280/900px and light Chat at 1280/1920px, including verification commands, approval navigation and initial state. Final expanded-source correction is covered by Electron regression; Chrome disconnected before its final screenshot retry.
- [x] Run the Impeccable detector on the completed changes, inspect the diff, and obtain a fresh independent review. No review findings.
- [x] Report changes, tested coverage, screenshots and remaining validation limitation.

## Execution Notes

- The report was already reviewed and the user explicitly requested implementation; no additional design approval is needed.
- Initial layout scan returned no mechanical findings. The existing screenshots and DOM measurements provide the failing visual evidence.
- Regression RED: original 1280px Agentic composer was 736px while the grid allowed 964px; Codex command bodies measured 12px; approval navigation was absent. GREEN: matching left/right rails within 1px at 900/1280/1920px in both themes, readable passed/failed/pending commands, and active-run approval navigation.
- Additional RED to GREEN: expanded Chat with a docked source panel extended 300px beyond the central column. Explicit grid end line fixes this, including side panel toggles.
- Markdown width smoke now seeds through the existing Chat smoke hook so the empty-state shell agrees with the rendered conversation; direct Markdown injection had left empty-state padding active.
- Passing commands (all from `D:\study\local_client`): `npm.cmd run build:node`, `npm.cmd run build:chat-viewer`, `npm.cmd run build:renderer`; `node build/scripts/smoke-conversation-grid.js`, `smoke-agentic-workspace-ui.js` (236 checks), `smoke-renderer-agentic.js`, `smoke-agentic-project-layout.js`, `smoke-chat-usability-ui.js`, `smoke-agentic-usability-ui.js`, `smoke-chat-markdown-width.js`, `smoke-agentic-rendering.js --focused-workspace-only`, `smoke-slate-theme.js` (each script under `build/scripts/`).
- Initial sandboxed Electron run could not open its debugging port; the same regression was rerun successfully with approved local-process permissions. No test failure remains.
- Chrome screenshots: `C:\Users\keinu\.codex\visualizations\2026\11\16\01a1e42c-0db2-7881-9e3e-3e16212a5746\agentic-grid-dark.jpg`, `chat-grid-light.jpg`, `agentic-verification-900.jpg`, `agentic-approval.jpg`.
- Final independent review: no critical, important or minor findings; no deferred findings or plan rulings.

## Follow-up visual verification

- Launched a visible Electron window with normal GPU rendering and isolated fixture data. Inspected Chat, Agentic, Knowledge and Admin, dark/light themes, restored/maximized windows and a 1066px native window; exercised Chat sources and expanded composition.
- The maximized Chat view exposed an inherited 1320px cap on the visible inner composer shell. Added that shell to the grid regression, including empty and expanded states at 1920/3440px. RED: the 1920px body spanned 1592px but its input shell spanned 1320px. GREEN: removed the scoped cap and verified matching rails in both themes at 900/1280/1920/3440px, including docked sources and sidebars.
- Passed fresh Node/renderer builds, `node build/scripts/smoke-conversation-grid.js`, `node build/scripts/smoke-chat-usability-ui.js`, and `node build/scripts/smoke-agentic-rendering.js` with each of `--scroll-stability-only`, `--artifact-preview-only`, and `--dark-surface-audit-only` from the repository root. No reverse scroll jumps, image ordering/duplication failures, page overflow or unexpected bright surfaces were found in these scenarios.
- Updated the dark-surface regression's obsolete hardcoded RGB values to use the current surface tokens; retained the independent bright-surface check. The original audit command passed when rerun.
- The final Impeccable layout scan returned no findings; `git diff --check` passed. Native captures are stored in the session visualization directory as `electron-chat-grid-wide.png`, `electron-chat-grid-light.png`, and `electron-agentic-verification-narrow.png`.
- Chrome was initially unavailable; after the user reconnected it, completed the follow-up with the current renderer and isolated fixture data in Chrome. Checked Chat at 390/1920px, Agentic at 900/1280/1920px, both themes, all five Agentic tabs, docked sources, expanded composition, and approval-request navigation/focus. Body/composer/project rails match, no page overflow was observed, and final browser warning/error logs were empty. Restored the normal browser viewport afterward.
- The wide light-theme inspection found white filenames in the Agentic review sidebar (contrast 1.07:1). Added an Electron regression that reproduced the failure at 1920/3440px, then assigned the existing text token to the scoped file buttons. Chrome now measures 16.31:1 in light mode; dark mode retains readable light text. Node/renderer builds and the same conversation-grid regression passed; final layout detection and diff whitespace checks were clean.
- Final Chrome captures include `chrome-chat-grid-wide.jpg`, `chrome-chat-grid-390.jpg`, `chrome-chat-expanded-sources.jpg`, `chrome-agentic-grid-final.jpg`, and `chrome-agentic-verification-900-final.jpg` in the session visualization directory. The local browser preview's missing execution-log fixture response was supplied so the legacy-log empty state could be inspected without a preview-only error.
- Header alignment follow-up: reproduced Agentic toolbar text sitting 3.5px above center, review close text 4.5px above center, mixed 34/30px center-action heights, and 4px header/grid offsets. Standardized scoped header buttons to centered 32px controls, reused the conversation gutter, right-aligned wrapped run actions, and aligned the review header with the center toolbar. The center tab bar now stays 45px tall instead of changing between 47px and 37px as tabs switch.
- Added rendered header geometry/text-center and stable tab-height checks to the grid regression. The original command failed before the fix and passed afterward across both themes and 900/1280/1920/3440px. `npm.cmd run build:chat-viewer` and `node build/scripts/smoke-agentic-rendering.js --focused-workspace-only` also passed. Chrome confirmed centered labels, equal button heights, matching header/body gutters and a right-aligned wrapped toolbar; screenshots are `chrome-agentic-header-aligned.jpg` and `chrome-chat-header-aligned.jpg`.
