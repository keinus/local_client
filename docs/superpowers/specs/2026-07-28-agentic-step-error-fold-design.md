# Agentic Step Error Fold Design

## Goal

Replace the Agentic transcript's always-expanded error text with compact,
foldable error groups. Errors produced during a retry loop must remain
individually inspectable after the user cancels the run without filling the
transcript with an undifferentiated diagnostic block.

## Current Behavior and Root Cause

Agentic run history already preserves errors as structured event and
`errorLog` rows with fields such as `step`, `type`, `code`, `status`, and
diagnostic output. `agenticRunTranscriptSegments` converts each retained error
into its own `error` segment.

The renderer groups model, command, stream, and tool-result segments into a
foldable Step activity component. Error segments take a separate branch that
renders their full text directly inside a non-foldable `<div>`. When a
cancelled run is refreshed from history, its retained errors therefore appear
as consecutive expanded text blocks even though the underlying records remain
distinct.

## Chosen Design

Group error segments by step at transcript render time without changing the
event or history schema.

- All error segments with the same positive step number render in one
  `<details>` component.
- Errors whose step is missing or zero render in a separate run-level group.
- A group's placement is anchored at the first error segment for that group.
  Later errors from the same group are not rendered a second time.
- Groups are closed by default, including while a run is active and after a
  cancelled run is restored.
- The summary title is `Step N 오류` for step-scoped errors and `실행 오류` for
  run-level errors.
- The summary includes a danger pill with the error count and a single-line
  preview of the first error.
- The expanded body contains one visually separated entry per error. Each
  entry keeps the full formatted diagnostic text, including available status,
  type, code, timeout, stack, and structured details.
- Existing escaping and lazy detail hydration behavior remains in effect so
  diagnostic data cannot inject markup and large details do not add work while
  the group is closed.

## Component Boundaries

`agenticRunTranscriptSegments` remains responsible for converting events and
history rows into deduplicated transcript segments. It does not aggregate
errors.

The transcript renderer gains a small error-group boundary:

1. Index error segments by normalized step.
2. When the renderer reaches the first error for a group, render one foldable
   group using the existing Agentic details/summary visual language.
3. Skip subsequent standalone rendering for errors already included in that
   group.

This keeps storage, event merging, cancellation, and history restoration
independent from the presentation change.

## Alternatives Considered

### Add errors to Step activity

This reuses the current grouping loop with little code, but mixes failures into
model, command, stream, and result activity. Errors become harder to locate and
the UI cannot clearly say how many errors occurred.

### Persist synthetic error-group events

This makes grouping part of run history, but requires a schema and merge
contract for a presentation-only feature. It also complicates compatibility
with existing histories and live events.

The renderer-only dedicated group is preferred because it preserves structured
history while providing the requested visual separation.

## Error Handling and Compatibility

- Existing runs with only event errors, only `errorLog` rows, or both use the
  same grouping path.
- Existing transcript deduplication continues to prevent identical event and
  history rows from appearing twice.
- A single error still renders as a closed one-item group.
- Multiple steps produce independent groups.
- Run-level errors never merge into a numbered step group.
- Assistant text, reasoning, command results, recovery cards, and cancellation
  status retain their current order and rendering behavior.

## Verification

Extend the Agentic rendering smoke test with a cancelled-run fixture containing
multiple retained errors:

- three errors from one step produce exactly one foldable group;
- an error from another step produces a separate group;
- a step-zero error produces a run-level group;
- every group is closed by default;
- each summary exposes the correct label and count;
- expanding a group exposes every full diagnostic as a distinct entry;
- no grouped error is also rendered as standalone expanded text;
- the existing stream-error preservation and cancellation transcript checks
  continue to pass.

Run the focused Agentic rendering smoke test and the renderer build/type checks
used by that test before completion.
