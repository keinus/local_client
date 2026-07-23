# Agentic Thread Model Selection Design

## Goal

Allow the Agentic view to select a model independently from Chat, while keeping
one model fixed for the lifetime of each Agentic conversation thread.

## Current behavior

- Chat owns the renderer state `state.model` and sends it with each Chat request.
- Agentic does not expose a model selector and does not send a model from the
  renderer.
- `agentic:start-run` already accepts an optional `model`, but falls back to the
  applied upstream default when it is absent.
- Agentic persists the model on run records.
- The Agentic session manager reuses a long-lived runtime and system prompt for
  each `workspaceId + threadId` pair. Some system instructions are
  model-specific, including Qwen tool-call guidance.
- Approval continuation currently falls back to the applied upstream default
  instead of explicitly preserving the original run model.

## Chosen behavior

### Independent selection

Add `state.agenticModel` as a separate renderer value. Changing the Chat model
must not change the Agentic selection, and changing the Agentic selection must
not change Chat.

Both selectors use the existing runtime model catalog. A new Agentic
conversation starts with the configured upstream default when it is available
and supports Agentic execution, otherwise the first catalog model that supports
Agentic execution.

### Thread-level lock

The Agentic selector is editable only before the first run in the current
Agentic thread. Starting the first run locks that model to the thread. Follow-up
turns, retries, and approval continuations use the same model.

To change models, the user starts a new Agentic conversation and selects the
model before its first run. The selector remains visible while locked so the
active model is always clear.

Existing threads derive their locked model from their persisted run records.
Legacy threads whose runs have no model are assigned the current Agentic
selection on their next run and become locked from that point forward.

### Request and persistence flow

1. The Agentic composer reads `agenticModelSelect` before the first run.
2. The pending renderer run stores `model`.
3. `startAgenticRun` sends `model` through the existing preload API.
4. `agentic:start-run` resolves any model already recorded for the workspace
   thread. A different requested model is rejected with
   `agentic_thread_model_mismatch`; otherwise the requested or locked model is
   sent as `body.model` to the local provider.
5. Provider, session DB, and workspace history continue storing the model on
   every run.
6. Renderer refreshes recover `state.agenticModel` from the current thread's
   persisted model.
7. Approval continuation sends the target run model. IPC independently prefers
   the persisted previous-run model so a renderer omission cannot silently
   switch models.

## UI

Place a compact `모델` selector in the Agentic composer footer near the
workspace-scope notice. Use model labels from the existing catalog and expose
the model ID in the option title or adjacent helper text when useful.

When locked, disable the selector and show a short explanation such as
`이 대화에서는 모델이 고정됩니다`. Models whose catalog profile explicitly
sets `recommendedForAgentic: false` are not valid choices for a new Agentic
thread. A locked historical model remains visible even if it is no longer
present in the refreshed catalog.

## Validation and error handling

- Reject an empty Agentic model before starting a run.
- Do not silently replace a locked thread model with the Chat selection or a
  newly configured default.
- If the locked model is unavailable upstream, surface the provider error and
  keep the thread model unchanged. The user can start a new conversation with a
  different model.
- During a run or approval continuation, the selector remains disabled.
- Catalog refresh failure preserves the current Agentic model through a
  synthetic fallback option.

## Alternatives considered

### Share `state.model` with Chat

This is the smallest UI change, but changing a Chat model would unexpectedly
alter new Agentic runs and would not provide an independent Agentic preference.
Rejected.

### Allow model changes on every Agentic turn

This matches Chat most closely, but Agentic reuses a model-specific system
prompt and long-lived runtime. Mid-thread switching can leave Qwen or tool-call
instructions inconsistent with the selected model. Rejected.

### Separate model, fixed per Agentic thread

This keeps Chat and Agentic independent, preserves runtime consistency, and
makes model changes explicit through `새 대화`. Selected.

## Verification

Add focused smoke coverage proving:

- Agentic has a separate model state and selector.
- Chat model changes do not mutate `agenticModel`.
- A new Agentic thread can select a model before its first run.
- The start-run payload contains the selected model.
- The pending and persisted run records expose the selected model.
- The selector locks after the first run and unlocks for `새 대화`.
- Approval continuation uses the original run model.
- A locked model missing from a refreshed catalog remains represented.
- An explicitly non-Agentic model cannot be selected for a new thread.

Run the focused renderer/IPC smokes, TypeScript build, and the existing Agentic
entry, workspace UI, runtime-loop, and local-provider IPC smokes relevant to the
changed paths.
