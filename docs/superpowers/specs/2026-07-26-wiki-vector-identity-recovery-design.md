# Wiki Vector Identity Recovery Design

## Problem

An incremental vector drain may successfully write and finalize some documents before a later embedding batch fails. The finalized documents are committed as `synced`, but `wiki_vector_state.indexed_table_name` is currently recorded only when the entire drain finishes without any failed row. A normal application shutdown can close the embedding host while an independent background drain is still running, creating exactly this partial-success state.

On the next startup, synced documents plus an empty `indexed_table_name` are interpreted as `vector_table_identity_untracked`, so the queue is blocked behind a full-rebuild requirement even when the current LanceDB table contains all finalized vectors.

## Design

### Durable identity on partial success

When finalized queue markers commit at least one `synced` document, record the current table identity in the same SQLite transaction. The update is conditional on the vector-state generation and on `requires_full_rebuild = 0`. If that compare-and-set fails, roll back the marker commit and report the drain as superseded.

This makes the finalized document status, queue deletion, and table identity one atomic SQLite state transition after LanceDB finalization succeeds. The whole drain does not need to be successful for already-finalized rows to establish table identity.

### Validated recovery of existing data

Before treating an empty identity as a full-rebuild condition, verify every active document marked `synced` at its current revision against the current physical LanceDB table. Recovery is allowed when:

- the current vector configuration resolves to a supported table;
- `indexed_table_name` is empty;
- the state is clean or is marked specifically as `vector_table_identity_untracked`;
- physical verification succeeds with zero mismatched document IDs; and
- the generation compare-and-set still succeeds.

When all conditions hold, set `indexed_table_name` to the current table and clear the untracked rebuild flag. The normal drain then processes only the remaining queue. Missing tables, unavailable verification, mismatched rows, other rebuild reasons, or generation races remain fail-closed and require a full rebuild.

### Graceful background-drain shutdown

Background drain state gains a terminal stopping flag and a cancellation predicate passed into the queue retry operation. Shutdown clears pending timers, prevents re-arming, requests cancellation, and waits for an active drain.

Cancellation is observed at a batch boundary. The drain still executes its finalization path for the completed batch before rejecting, so committed vector writes retain durable SQLite status and identity. IPC shutdown waits for this stop operation before the embedding host is closed.

## Verification

- A two-document drain where one upsert succeeds and one fails must finalize the success and record the table identity.
- A restart state already marked `vector_table_identity_untracked` must adopt a matching physical table and drain only pending documents.
- Physical mismatch must not adopt the table.
- Stopping an active background drain must finalize its current batch, leave later documents queued, and prevent new scheduling.
- TypeScript build and the relevant vector, IPC, and lifecycle smoke tests must pass.
