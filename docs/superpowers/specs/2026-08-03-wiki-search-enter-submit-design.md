# Wiki Search Enter Submission Design

## Goal

Run Knowledge Wiki and Raw Source text searches only after the user presses Enter, instead of issuing a filtered document request for every input event.

## Current Behavior

`wikiDocSearch` and `wikiRawSearch` currently serve two responsibilities: they hold the text visible in the input and the query applied to the document list. The delegated `input` handler updates those values and rerenders the Knowledge workbench, which causes `ensureWikiFilterDocs()` to request `wiki:list-docs` under a new cache key for each intermediate value.

## Considered Approaches

1. Debounce requests. This reduces request volume but still searches without an explicit submit and makes timing part of the interaction contract.
2. Read the input only from the DOM on Enter. This is small, but an unrelated Knowledge rerender can discard text that has not been submitted.
3. Keep separate draft and applied query state. This preserves unfinished text across rerenders and gives Enter a clear commit boundary.

The third approach is selected.

## Design

- Add `wikiDocSearchDraft` and `wikiRawSearchDraft` to renderer state.
- Render each search input from its draft value.
- On `input`, update only the corresponding draft value without rerendering the Knowledge workbench.
- On Enter, ignore IME composition events, copy the draft into the applied search value, reset the selected path, and rerender once.
- Continue using the applied values for filter activation, cache keys, local filtering, pagination, and IPC payloads.
- Submitting an empty draft clears the applied text filter. Re-submitting the same value does not force a redundant request when a loaded cache entry already exists.
- Scope, category, source, sort, and tag controls retain their existing immediate-apply behavior and do not implicitly submit an unfinished text draft.

## Verification

- A real Electron UI smoke types a query and verifies that the result does not appear before Enter, then presses Enter and verifies that it appears.
- The same smoke verifies that an IME-composing Enter does not submit.
- Static Knowledge UI contract checks are updated to require separate draft state and an Enter submit handler.
- The renderer build and Knowledge smoke suites must pass.
