# Chat Model Selection Sync Design

## Goal

When an Admin configuration save changes the upstream default model, refresh the
Chat model catalog and select the newly saved model immediately.

## Current behavior

- Admin and Chat keep separate model catalogs.
- Saving Admin configuration refreshes only the Admin model catalog.
- Chat defaults are copied from configuration only once during renderer startup.
- Chat rendering prefers the existing session model over the saved default.

As a result, a successful default-model change does not update the Chat model
selector.

## Chosen behavior

Synchronize Chat only after a successful Admin configuration save:

1. Read the saved upstream model from the returned configuration snapshot.
2. Assign it to the current Chat model state.
3. Refresh the Chat runtime model catalog.
4. Render the selector using the saved model when it exists in the refreshed
   catalog, falling back through the existing selection rules otherwise.

Admin's `모델 동기화` button remains catalog-only. It must not change the current
Chat selection before the Admin draft is saved.

## Alternatives considered

- Force synchronization on every configuration refresh: rejected because a
  routine reload could unexpectedly overwrite a deliberate per-chat selection.
- Force synchronization whenever either model catalog refreshes: rejected
  because an unsaved Admin draft or an upstream catalog-only change would alter
  active Chat behavior.
- Synchronize after successful Admin save: selected because the user's intent is
  explicit and the saved model is already hot-reloaded by the main process.

## Error handling

Configuration save remains the transaction boundary. Chat synchronization runs
only after save succeeds. Existing runtime-model refresh behavior handles
catalog errors and falls back to the stored model record without turning a
successful configuration save into a save failure.

## Verification

Add a smoke regression assertion that covers the Admin save flow and proves:

- the saved upstream model is copied into Chat state before rendering;
- the Chat runtime model catalog is refreshed after save;
- catalog-only Admin synchronization does not directly overwrite Chat state.

Run the focused smoke test, the TypeScript build, and the relevant workspace UI
smoke test if its environment is available.
