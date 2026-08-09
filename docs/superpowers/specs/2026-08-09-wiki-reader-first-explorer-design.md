# Wiki Reader-First Explorer Design

Approved on 2026-08-09 when the user selected the first visual direction,
`접히는 탐색기 + 큰 리더`, after reviewing three Wiki navigation models. This
design also carries forward the earlier requirement to stop preserving Wiki and
Source body revision history because of storage growth.

## Goal

Make the Wiki tab primarily a place to read and edit saved knowledge while
retaining familiar folder management and keeping Source freshness visible.
The selected document must receive at least 70% of the Knowledge content width
at the default desktop size.

The implementation also changes persistence from body-history storage to a
current-record model. Numeric revision counters and hashes remain as lightweight
concurrency, freshness, and vector-index metadata; old Markdown bodies and
restorable snapshots do not remain in the database.

## Current Problems

- The current concept reserves permanent columns for a library, document, and
  Source inspector, leaving the long-form Wiki body too narrow.
- Folders and documents appear in separate navigation areas, so users must
  understand two overlapping structures.
- Source relationships are important but do not justify consuming reader width
  continuously.
- A required double-click interaction would be difficult to discover and would
  not provide an equivalent keyboard path.
- The current store keeps full Wiki and Source snapshots in `wiki_revisions`,
  exposes list/restore APIs, and includes history in backup manifests.

## Selected Interaction Model

### Integrated explorer

The Wiki rail becomes one Explorer-style tree containing folders and documents.
Folders use disclosure controls and contain document rows directly. A document
opens on one click. `Enter` opens the focused document, arrow keys navigate the
tree, and double-click is not assigned a required or different action.

The explorer defaults to 260px, can be resized between 220px and 420px, and can
be collapsed from its header. Collapse state and the last width are renderer
preferences remembered locally. Collapsing the explorer immediately gives its
space to the reader.

Folder create, rename, move, delete, document move, sorting, filtering, and bulk
selection remain available. Frequent navigation stays directly visible;
destructive and organizational actions live in a row overflow menu or an
explicit management mode instead of occupying every row.

### Reader-first workspace

The reader fills the rest of the Knowledge surface. Its outer area is fluid,
while the Markdown body uses a comfortable maximum line length rather than
stretching text across the whole window. The document header contains the title,
freshness state, modified date, tags, `Wiki 편집`, and an overflow menu.

There is no permanent right inspector. `연결된 Source N` opens an overlay drawer
over the reader edge. Closing the drawer restores the full reader without a
layout jump. A collapsed document-outline control follows the same pattern.

If any linked Source changed, a compact banner under the document header says
that the Wiki is not updated automatically and offers `변경 검토`. The Source
drawer shows each current Source, its current hash/revision metadata, the value
last applied to the Wiki, and actions to open the Source or create a Wiki update
proposal.

### Editing and navigation safety

`Wiki 편집` reuses the existing title, summary, tag, category, and Markdown
editing behavior. Navigating to another document, collapsing into another view,
or switching Wiki/Source while a draft is dirty continues to require explicit
discard confirmation. After save, the reader remains on the updated document
and keeps the explorer scroll and expansion state.

## Current-Only Persistence

### Data retained

- The current Wiki and Source records in `wiki_docs`, including current Markdown,
  summary, tags, category, current content hash, timestamps, and management mode.
- Monotonic `revision` and `source_revision` integers used only for optimistic
  concurrency, freshness comparison, vector synchronization, and change-set
  validation.
- Current Wiki-to-Source links and the Source hash/revision last applied to each
  Wiki.
- Pending change-set snapshots only while a proposal is actively awaiting
  review. Applied, rejected, and expired proposal payloads must not become a
  substitute permanent history store.

### Data removed

- The `wiki_revisions` snapshot table and all stored historical Markdown bodies.
- Revision list and restore operations in the store, IPC, preload bridge, and
  renderer.
- Revision-history panels, restore buttons, related copy, and event handlers.
- Revision history in export manifests and restoration during import.
- Materialization context and prompts that depend on reading the previous saved
  Source body.

An idempotent startup migration drops `wiki_revisions` if it exists. This is an
intentional, non-recoverable deletion of old body snapshots; current Wiki and
Source documents are not deleted. Existing numeric counters remain unchanged so
freshness, conflict detection, and vector state do not reset.

Source replacement updates the same current Source identity in place, increments
the lightweight source counter, recomputes its hash, and marks linked Wikis stale
through existing link comparisons. It never overwrites a Wiki automatically.

## Target Components

### `renderer/features/knowledge/tree.ts`

- Render one accessible tree with mixed folder and document rows.
- Preserve lazy loading, search/filter results, folder expansion, selection,
  management mode, and folder/document actions.
- Expose focused-row and expanded-folder state without owning document loading.

### `renderer/features/knowledge/view.ts`

- Compose the collapsible/resizable explorer and fluid reader.
- Move Source relations and document outline into overlay drawers.
- Keep the Source-change banner adjacent to document freshness metadata.
- Remove revision history presentation completely.

### `renderer/features/knowledge/events.ts`

- Handle explorer pointer and keyboard navigation, resize, collapse, and drawer
  controls through delegated events.
- Keep single-click document opening and dirty-navigation checks consistent.
- Avoid a required double-click-only behavior.

### `renderer/features/knowledge/editor.ts` and `controller.ts`

- Preserve the current edit draft, save, update-proposal, folder, import, and
  source-link flows.
- Remove revision list/restore state and controller methods.
- Preserve the last valid reader when a newly selected document fails to load.

### `renderer/styles.css`

- Replace the fixed two-column Knowledge body with a resizable explorer plus
  fluid reader grid.
- Use a CSS custom property for explorer width and a collapsed state that assigns
  the reader all remaining space.
- Keep the existing compact/portrait list-detail behavior below the established
  breakpoint.

### `src/wikiStore.ts`, `main.ts`, and `preload.ts`

- Remove historical snapshot writes, reads, restore logic, and public APIs.
- Keep counters and hashes required by current-state validation.
- Remove revision history from import/export and update materialization context
  to use the current Source, current linked Wiki, and related current Sources.
- Apply the idempotent history-table removal migration.

## Data Flow

1. Wiki tab load fetches the current tree and selected current document only.
2. Selecting a document passes through the existing dirty-navigation guard.
3. The controller loads the current document and current Source links, then the
   reader renders the document and computes freshness from current link metadata.
4. Opening Source details toggles an overlay; it does not change the reader grid.
5. Editing saves over the current row, increments the metadata counter, resets
   vector sync state, and refreshes the current reader.
6. Replacing a Source updates its current row, increments its source counter and
   hash, and makes linked Wiki freshness comparisons report `갱신 필요`.
7. Creating a Wiki update proposal remains explicit. The user reviews and applies
   it; no Source change automatically overwrites the Wiki.

## Error Handling

- If tree or document loading fails, keep the last known reader and show the
  existing Knowledge notice rather than blanking the workspace.
- Failed Source drawer loading shows an inline retry state inside the drawer.
- Resize preferences are clamped before use; corrupt local values fall back to
  260px.
- Dirty-edit cancellation is a normal navigation result, not an error.
- The history-removal migration is transactional and idempotent. Startup must
  fail clearly rather than continue with a partially migrated schema.
- Change-set conflicts continue to compare current hashes and counters and must
  never be bypassed because historical bodies were removed.

## Accessibility

- The explorer remains an ARIA tree with `treeitem`, `group`, and
  `aria-expanded` semantics.
- Focused and selected states are visually distinct and available without color
  alone.
- Folder expansion, document opening, context actions, collapse, resize, and
  Source drawer access all have keyboard paths.
- The resize separator exposes separator semantics and a sufficiently large
  pointer target.
- Overlay drawers trap focus while open, close with `Escape`, and return focus to
  their trigger.

## Verification

Focused renderer verification will cover:

- integrated folder/document tree structure and one-click opening;
- keyboard navigation and accessible tree attributes;
- explorer collapse, width clamping, and preference restoration;
- reader width and absence of a permanent Source column;
- Source drawer and changed-Source banner behavior;
- dirty-draft navigation protection; and
- absence of revision list/restore UI and handlers.

Store and IPC verification will cover:

- startup removes `wiki_revisions` while preserving current documents;
- create and update operations retain only the current body;
- counters/hashes still drive freshness, conflicts, and vector sync;
- revision list/restore IPC and preload methods no longer exist;
- export/import omit revision history; and
- materialization succeeds without a previous Source snapshot.

Run the focused Knowledge, lifecycle, materialize, import/export, vector, IPC,
Electron security, and renderer architecture smokes, followed by
`npm.cmd run smoke:all` as the final gate.

## Completion Criteria

- At default desktop width, the open document owns at least 70% of the Knowledge
  content area with the explorer expanded and more when collapsed.
- Folders and documents appear in one explorer tree and a single click opens a
  Wiki.
- Source relations remain reachable without reserving permanent reader width.
- Source changes mark linked Wikis stale and never update them automatically.
- Current Wiki and Source content remains intact while historical body snapshots,
  restore APIs, and revision UI are removed.
- Focused smokes and the full smoke suite pass.
