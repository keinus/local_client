# Long Prompt Rendering Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep Chat and Agentic responsive after very long text is pasted while preserving short multiline prompt auto-growth.

**Architecture:** Add one Electron UI regression smoke that observes the real Chat and Agentic input handlers. Update the shared prompt resize function with a conservative oversized-input fast path and a single cached `scrollHeight` read for ordinary prompts.

**Tech Stack:** Electron 41, TypeScript, renderer DOM APIs, repository CDP smoke utilities.

## Global Constraints

- Preserve the current 88px minimum and responsive 400px maximum prompt height.
- Apply identical behavior to Chat and Agentic through `resizePromptElement`.
- Do not weaken Electron security settings or add dependencies.
- Do not commit or push unless the user explicitly requests it.

---

### Task 1: Add the long-prompt regression smoke

**Files:**
- Create: `scripts/smoke-long-prompt-rendering.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: `createIsolatedElectronEnv`, `waitForDebugger`, `pickPageTarget`, and `CdpClient` from `scripts/cdp-smoke-utils.ts`.
- Produces: `npm run smoke:long-prompt-rendering`.

- [x] **Step 1: Write the failing Electron smoke**

Launch the real renderer in an isolated Electron process. For both `#chatPrompt` and `#agenticTaskPrompt`, replace the element's `scrollHeight` getter with a counting getter and assert:

- A 100,000-character input reaches the max height with zero `scrollHeight` reads.
- A short multiline input reads `scrollHeight` exactly once and keeps auto-growth.

- [x] **Step 2: Run the smoke to verify RED**

Run: `npm.cmd run smoke:long-prompt-rendering`

Expected: `SMOKE FAIL:` because the current implementation reads `scrollHeight` twice for both long and short inputs.

### Task 2: Optimize the shared prompt resize path

**Files:**
- Modify: `renderer/app.ts:1428`
- Test: `scripts/smoke-long-prompt-rendering.ts`

**Interfaces:**
- Consumes: an `HTMLTextAreaElement`-like prompt element.
- Produces: the existing `resizePromptElement(promptEl)` behavior with a long-input fast path.

- [x] **Step 1: Implement the minimal shared fix**

For values at or above a conservative 32,768-character threshold, set the prompt directly to its responsive maximum height and enable vertical scrolling without reading `scrollHeight`. For smaller values, read `scrollHeight` once, cache it, and use that value for both height and overflow decisions.

- [x] **Step 2: Run the targeted smoke to verify GREEN**

Run: `npm.cmd run smoke:long-prompt-rendering`

Expected: PASS for Chat and Agentic, with zero long-input reads and one short-input read.

- [ ] **Step 3: Run existing UI regressions**

Run:

```powershell
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:agentic-rendering
```

Expected: both commands exit 0 and retain short/medium growth, capped height, and scrolling behavior.

Actual: Workspace UI and the Agentic workspace contract passed. `smoke:agentic-rendering`
repeatedly timed out in its unrelated transcript event-scroll fixture while waiting for
`agenticMessages.scrollHeight > clientHeight + 2000`.

- [x] **Step 4: Re-run the 500,000-character timing probe**

Measure one real input event in Chat and Agentic. Confirm the app no longer performs the two synchronous long-text layout passes and report the before/after timings.
