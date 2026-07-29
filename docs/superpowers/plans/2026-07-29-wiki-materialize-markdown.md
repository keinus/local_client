# Wiki Materialize Markdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate one editable, RAG-oriented Markdown Wiki draft per Raw Source while warning about material loss without blocking user-reviewed application.

**Architecture:** Replace the section-boundary plan contract with a strict single-document Markdown contract, then validate source-unit claims, body excerpts, and exact literals locally. Persist all quality findings as advisory change-set coverage, accept user-edited draft fields atomically at apply time, and render the draft through the shared secure Markdown viewer before the user applies a full-document replacement.

**Tech Stack:** Electron, TypeScript/CommonJS, SQLite via better-sqlite3, OpenAI-compatible chat completions, React-based shared Markdown renderer, DOM/CSS, executable smoke scripts, CDP Electron UI smoke tests.

## Global Constraints

- One Raw Source produces or updates exactly one Wiki document.
- Raw Source body, revision, and content hash remain unchanged during materialize and apply.
- The application owns target path, source identity, source revision/hash, evidence quotes, and final coverage.
- LLM prose may be summarized, merged, and reordered; exact literals, conditions, exceptions, negations, and decisions must be checked for loss.
- Remaining `missing` coverage creates a visible warning but does not block draft creation or apply.
- Allowed `omitted` content is removed automatically and reported without an approval checkbox.
- Existing Wiki content is replaced in full by the user-reviewed draft; no managed-region or human-region merge remains.
- No Wiki or vector index mutation occurs until the user presses `반영`.
- Source/target revision conflicts, empty edited bodies, unsafe paths, and size violations still block apply.
- Preserve CommonJS modules, 2-space indentation, semicolons, and single quotes.
- Do not weaken `contextIsolation`, `sandbox`, `nodeIntegration: false`, or `webSecurity`.
- Add no runtime dependency.

## File Map

- `resources/prompts/wiki/materialize-source.system.md`: single-document Markdown response contract and source-grounding rules.
- `resources/prompts/wiki/materialize-source.user.md`: full materialize context request.
- `resources/prompts/wiki/materialize-chunk.system.md`: bounded long-source section contract.
- `resources/prompts/wiki/materialize-chunk.user.md`: bounded source-block request.
- `src/wikiStore.ts`: response normalization, exact-literal extraction, coverage, repair, long-source composition, change-set persistence, and edited apply.
- `src/ipc.ts`: validate the optional edited document in `wiki:apply-change-set`.
- `renderer/app.ts`: editable single-draft review, Markdown preview lifecycle, advisory coverage, and apply payload collection.
- `renderer/styles-v3/60-knowledge.css`: single-draft editor, preview, and warning layout.
- `scripts/smoke-wiki-materialize.ts`: LLM contract, coverage, repair, long-source, and raw immutability regressions.
- `scripts/smoke-wiki-lifecycle.ts`: stable target, full replacement, edited apply, warning-only coverage, and conflict regressions.
- `scripts/smoke-ipc-contract.ts`: edited apply IPC allowlist and size contract.
- `scripts/smoke-knowledge-wiki-ui.ts`: static renderer contract.
- `scripts/smoke-knowledge-kb-lifecycle-ui.ts`: real Electron draft edit, preview, warning, apply, and responsive layout.
- `README.md`, `manual.md`: user-visible single-document materialize behavior.

---

### Task 1: Replace the section plan with a single Markdown document contract

**Files:**
- Modify: `resources/prompts/wiki/materialize-source.system.md`
- Modify: `resources/prompts/wiki/materialize-source.user.md`
- Modify: `src/wikiStore.ts:120-124`
- Modify: `src/wikiStore.ts:4676-5209`
- Modify: `src/wikiStore.ts:5565-5641`
- Modify: `src/wikiStore.ts:5697-5736`
- Modify: `src/wikiStore.ts:5909-5938`
- Modify: `src/wikiStore.ts:6693-6750`
- Test: `scripts/smoke-wiki-materialize.ts`

**Interfaces:**
- Consumes: `buildMaterializeContext(db, raw, cfg, input)` and its `sourceBlocks`, `primaryTarget`, `schema`, and Raw Source metadata.
- Produces: `materializeResponseFromDocument(response, raw, context)`, returning `{ summary, tags, changes: [change] }` with exactly one internally normalized change.
- Produces: `requestMaterializeCompletion(runtime, messages, timeoutCode, options)`, where `options.maxContinuations` controls bounded text continuation.
- Preserves: `materializeRawSourceWithLlm(...)` public return shape with `changeSet`, `documents`, and `document`.

- [ ] **Step 1: Replace short-source smoke fixtures with the new response contract**

Add a fixture helper near the top of `scripts/smoke-wiki-materialize.ts`:

```typescript
function materializeDocumentResponse({
  title,
  summary,
  tags = [],
  bodyMarkdown,
  sourceBlockIds = [],
  omissions = []
}) {
  return {
    title,
    summary,
    tags,
    bodyMarkdown,
    claims: sourceBlockIds.map((unitId, index) => ({
      claimId: `claim-${index + 1}`,
      text: `Covered source block ${index + 1}`,
      type: 'source_detail',
      confidence: 1,
      status: 'active',
      sourceUnitIds: [unitId],
      bodyExcerpt: bodyMarkdown.split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#')) || title
    })),
    omissions
  };
}
```

Update every live mock response that currently returns `sections` so it returns `bodyMarkdown` and `claims`. Change the plain-source scenario to return unmistakably model-authored Markdown:

```typescript
bodyMarkdown: [
  '# Gateway Retry Operations',
  '',
  '## Retry identity',
  '',
  '- The gateway keeps the original request identity during retries.',
  '- Record every retry attempt.',
  '',
  '## Manual recovery',
  '',
  '| Step | Action |',
  '| --- | --- |',
  '| 1 | Operators review failed attempts before starting a manual recovery. |',
  '| 2 | Start manual recovery |'
].join('\n')
```

Assert `documents.length === 1`, the stable target path is used, the returned list and table survive unchanged, and the Raw Source body/hash/revision remain unchanged.

- [ ] **Step 2: Run the materialize smoke and verify RED**

```powershell
npm.cmd run smoke:wiki-materialize
```

Expected: `SMOKE FAIL` because the current live path ignores model-authored `bodyMarkdown`, expects `sections`, and reconstructs the body from immutable Raw Source blocks.

- [ ] **Step 3: Rewrite the prompt contract**

Replace the system prompt with a strict single-object contract:

```markdown
/no_think
Create one complete, reviewable Markdown Wiki document from one Raw Source.

Return strict JSON only:
{"title":"...","summary":"...","tags":["..."],"bodyMarkdown":"# ...","claims":[{"claimId":"...","text":"...","type":"assertion|summary|source_detail","confidence":0.0,"status":"active|unsupported","sourceUnitIds":["source-block-..."],"bodyExcerpt":"exact substring from bodyMarkdown"}],"omissions":[{"unitId":"source-block-...","reason":"boilerplate|duplicate|navigation|advertisement|unrelated","note":"..."}]}
```

The rules must explicitly require one document, readable headings/lists/tables, all major source facts, verbatim exact literals, no invented facts, a source-unit mapping for every active claim, and an omission entry only for the five allowed reasons. State that target paths, revisions, hashes, evidence, and source links are application-owned and must not be returned.

- [ ] **Step 4: Add a single-document adapter**

Add `materializeResponseFromDocument` beside the current response adapters:

```typescript
function materializeResponseFromDocument(responseValue, raw, context) {
  const response = asObject(responseValue);
  const bodyMarkdown = String(valueByAliases(response, ['bodyMarkdown', 'body_markdown', 'markdown']) || '').trim();
  const title = String(response.title || titleFromMarkdown(bodyMarkdown, raw?.title || raw?.path || 'Source Summary')).trim();
  if (!title) throw new Error('invalid_materialize_response:title_required');
  if (!bodyMarkdown) throw new Error('invalid_materialize_response:body_required');
  return {
    summary: String(response.summary || firstSentences(bodyMarkdown, 1) || title).trim(),
    tags: uniqueTags(response.tags || []),
    omissions: Array.isArray(response.omissions) ? response.omissions : [],
    changes: [{
      path: context.primaryTarget?.path || defaultMaterializeTargetPath(raw, { title }),
      changeType: context.primaryTarget ? 'update' : 'create',
      type: 'source_summary',
      category: 'source_summary',
      title,
      summary: String(response.summary || firstSentences(bodyMarkdown, 1) || title).trim(),
      tags: uniqueTags(response.tags || []),
      bodyMarkdown,
      claims: Array.isArray(response.claims) ? response.claims : [],
      managementMode: 'llm_managed'
    }]
  };
}
```

Do not consume model-returned `path`, `targetPath`, `changes`, or additional documents in this adapter.

- [ ] **Step 5: Allow bounded continuation for full Markdown JSON**

Rename the output constant and increase the per-request ceiling:

```typescript
const MATERIALIZE_MAX_OUTPUT_TOKENS = 8192;
const MATERIALIZE_MAX_CONTINUATIONS = 4;
```

Change `materializeCompletionExtraBody` to use `MATERIALIZE_MAX_OUTPUT_TOKENS`. Extend `requestMaterializeCompletion`:

```typescript
async function requestMaterializeCompletion(runtime, messages, timeoutCode = 'materialize_llm_timeout', options: any = {}) {
  return runPagedText({
    // existing runtime options
    maxContinuations: Math.max(0, Math.min(4, Number(options.maxContinuations || 0))),
    // existing non-stream settings
  });
}
```

Call it from `callMaterializeLlm` with `{ maxContinuations: MATERIALIZE_MAX_CONTINUATIONS }`, parse the accumulated JSON, require `bodyMarkdown`, and return `contentMode: 'single-document-json'`.

- [ ] **Step 6: Route live materialize through the adapter**

In `materializeRawSourceWithLlm`, replace the live section-plan conversion with:

```typescript
const normalizedResponse = materializeResponseFromDocument(llm.response, rawRecord, context);
let materialized = normalizeMaterializeResponse(normalizedResponse, rawRecord, context, cfg);
```

Keep `fixtureResponse` support by passing top-level single-document fixtures through the same adapter. Legacy explicit `changes` fixtures may be normalized only for non-live tests, but truncate them to the stable primary document so `documents.length` is always one.

- [ ] **Step 7: Run the focused smoke and verify GREEN**

```powershell
npm.cmd run smoke:wiki-materialize
```

Expected: PASS for short sources, stable paths, model-authored Markdown, Qwen/GPT token parameter transformation, cancellation, endpoint routing, and Raw Source immutability. The existing over-budget scenario may still use its old deterministic path until Task 3.

- [ ] **Step 8: Commit the contract change**

```powershell
git add -- resources/prompts/wiki/materialize-source.system.md resources/prompts/wiki/materialize-source.user.md src/wikiStore.ts scripts/smoke-wiki-materialize.ts
git commit -m "feat: generate single markdown wiki drafts"
```

---

### Task 2: Make coverage semantic, exact-literal aware, repairable, and advisory

**Files:**
- Modify: `src/wikiStore.ts:4271-4486`
- Modify: `src/wikiStore.ts:4676-4728`
- Modify: `src/wikiStore.ts:5218-5369`
- Modify: `src/wikiStore.ts:5941-5996`
- Modify: `src/wikiStore.ts:6693-6750`
- Test: `scripts/smoke-wiki-materialize.ts`

**Interfaces:**
- Produces: normalized claims with `sourceUnitIds: string[]` and `bodyExcerpt: string`.
- Produces: `materializeCoverageReport(materialized, context)` with `complete`, `incomplete`, or `omitted` advisory status.
- Produces: `repairMaterializeCoverageWithLlm(...)`, returning one complete single-document response or `null`.
- Removes: deterministic raw appendix and the `materialize_source_coverage_incomplete` draft-creation failure.

- [ ] **Step 1: Add semantic coverage and exact-literal regression cases**

Create a Raw Source containing:

````markdown
Gateway release 2026-07-29 uses version v3.8.4.

Set `retry.maxAttempts=7` before running:

```powershell
npm.cmd run smoke:gateway
```

| Endpoint | Timeout |
| --- | ---: |
| /v1/retry | 4500ms |
````

Return a paraphrased Markdown draft with valid `sourceUnitIds` and `bodyExcerpt`, but intentionally omit `v3.8.4`, `retry.maxAttempts=7`, and `4500ms`. Assert those values appear in `literalMissing`, coverage is `incomplete`, and a draft change set is still created.

Add a false-routing case that maps every source unit to the same unrelated introduction excerpt. Assert units without meaningful token overlap remain `missing` even though their IDs and the excerpt are syntactically valid.

Add a second scenario where the first response is incomplete and the repair response contains all literals. Assert exactly two upstream requests total, `repair.llmAttempts === 1`, and final coverage is `complete`.

Add an omission scenario for `Home | Docs | Contact`. Assert status is advisory `omitted`, the unit and `navigation` reason are persisted, and no omission acceptance input is needed by the store.

- [ ] **Step 2: Run the focused smoke and verify RED**

```powershell
npm.cmd run smoke:wiki-materialize
```

Expected: `SMOKE FAIL` because current coverage requires the complete source block text in the Wiki body, appends missing raw text, and throws if any missing unit remains.

- [ ] **Step 3: Expand exact-literal extraction**

Extend `materializeExactLiterals` with bounded patterns:

```typescript
const patterns = [
  /`([^`\n]{1,300})`/g,
  /\bhttps?:\/\/[^\s<>()]+/gi,
  /(?:^|[\s"'(])([A-Za-z]:\\[^\r\n"'<>|]+|(?:\.{0,2}\/)?[\w.-]+(?:\/[\w.@%+~=-]+)+)/gm,
  /\b(?:v?\d+\.\d+(?:\.\d+)*(?:[-+][A-Za-z0-9.-]+)?|CVE-\d{4}-\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{12,})\b/gi,
  /\b\d+(?:[.,]\d+)*(?:%|ms|s|KB|MB|GB|TB|홉|회|개|건|위)?\b/gi
];
for (const pattern of patterns) {
  for (const match of value.matchAll(pattern)) push(match[1] || match[0]);
}
```

For `code`, `command`, and `table` blocks, additionally extract nonblank lines or table cell values up to the existing per-unit cap. Keep each literal at most 320 characters and at most 24 literals per unit.

- [ ] **Step 4: Preserve body excerpts during claim normalization**

Extend `normalizeWikiClaims`:

```typescript
const sourceUnitIds = Array.from(new Set(
  (Array.isArray(row.sourceUnitIds || row.source_unit_ids)
    ? (row.sourceUnitIds || row.source_unit_ids)
    : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean)
));
return {
  claimId,
  text,
  type: String(row.claim_type || row.type || 'assertion'),
  confidence: Number.isFinite(Number(row.confidence)) ? Number(row.confidence) : 1,
  status: String(row.status || 'active'),
  sourceUnitIds,
  bodyExcerpt: String(row.bodyExcerpt || row.body_excerpt || '').trim().slice(0, 600)
};
```

An active claim without `sourceUnitIds` or `bodyExcerpt` does not prove coverage.

- [ ] **Step 5: Replace byte-exact unit coverage with verified semantic routing**

Import `tokenizeForSearch` and `countTokenMatches` from `src/textNormalization.ts`, then add:

```typescript
function materializeClaimRelevantToUnit(unit, claim) {
  const terms = tokenizeForSearch(normalizeBodyText(unit?.text || unit?.markdown || ''), {
    maxTokens: 24,
    dropStopwords: true
  });
  if (!terms.length) return true;
  const matched = countTokenMatches(`${claim?.text || ''} ${claim?.bodyExcerpt || ''}`, terms);
  const required = Math.min(2, Math.max(1, Math.ceil(terms.length * 0.25)));
  return matched.length >= required;
}
```

For each source unit:

```typescript
const mappedClaims = claims.filter((claim) =>
  claim.status !== 'unsupported' &&
  claim.sourceUnitIds.includes(unitId) &&
  claim.bodyExcerpt &&
  visibleBodyMarkdown.includes(claim.bodyExcerpt) &&
  materializeClaimRelevantToUnit(unit, claim)
);
const literalMissing = unit.exactLiterals.filter((literal) =>
  !bodyMarkdown.includes(String(literal))
);
const status = mappedClaims.length && !literalMissing.length
  ? 'covered'
  : omission
    ? 'omitted'
    : 'missing';
```

Persist `bodyExcerpt` inside `coveredBy` together with `targetPath` and `claimId`. Use status values:

```typescript
status: missingCount ? 'incomplete' : omittedCount ? 'omitted' : 'complete'
```

Keep `coveragePercent`, `missingCount`, `omittedCount`, unit text, `exactLiterals`, and `literalMissing`.

- [ ] **Step 6: Rewrite the repair prompt for one complete document**

The repair system prompt must require:

```markdown
Return the complete single-document JSON contract, not a patch.
Keep one bodyMarkdown.
Add every missing source unit to claims and bodyMarkdown.
Preserve every listed exact literal verbatim.
Do not reintroduce an allowed omission.
```

Build the repair payload from the current internal primary change:

```typescript
const currentChange = materialized?.changes?.[0] || {};
const currentDocument = {
  title: currentChange.title || '',
  summary: currentChange.summary || '',
  tags: Array.isArray(currentChange.tags) ? currentChange.tags : [],
  bodyMarkdown: currentChange.bodyMarkdown || '',
  claims: Array.isArray(currentChange.claims) ? currentChange.claims : [],
  omissions: Array.isArray(materialized?.omissions) ? materialized.omissions : []
};
```

The repair user payload contains `currentDocument` and only missing units. Parse the repair result with `materializeResponseFromDocument`.

- [ ] **Step 7: Make repair one-shot and non-destructive**

In `materializeRawSourceWithLlm`:

```typescript
let coverage = materializeCoverageReport(materialized, context);
let repairMeta = { llmAttempts: 0, failed: false, error: '' };
if (coverage.missingCount > 0) {
  try {
    const repairedResponse = await repairMaterializeCoverageWithLlm(context, materialized, coverage, config, upstreamConfig);
    if (repairedResponse) {
      repairMeta.llmAttempts = 1;
      materialized = normalizeMaterializeResponse(
        materializeResponseFromDocument(repairedResponse, rawRecord, context),
        rawRecord,
        context,
        cfg
      );
      coverage = materializeCoverageReport(materialized, context);
    }
  } catch (err) {
    repairMeta = { llmAttempts: 1, failed: true, error: String(err?.message || err || '').slice(0, 500) };
  }
}
materialized = { ...materialized, coverage, repair: repairMeta };
```

Delete live use of `appendMissingMaterializeUnits` and do not throw `materialize_source_coverage_incomplete` during draft generation.

- [ ] **Step 8: Run the focused smoke and verify GREEN**

```powershell
npm.cmd run smoke:wiki-materialize
```

Expected: PASS with semantic claims, exact-literal warnings, one repair attempt, advisory omissions, incomplete draft persistence, unchanged Raw Source, and all provider request invariants.

- [ ] **Step 9: Commit coverage and repair**

```powershell
git add -- src/wikiStore.ts scripts/smoke-wiki-materialize.ts
git commit -m "feat: validate materialize coverage without blocking drafts"
```

---

### Task 3: Compose oversized sources into one Wiki document

**Files:**
- Modify: `resources/prompts/wiki/materialize-chunk.system.md`
- Modify: `resources/prompts/wiki/materialize-chunk.user.md`
- Modify: `src/wikiStore.ts:5750-5907`
- Modify: `src/wikiStore.ts:5909-5938`
- Test: `scripts/smoke-wiki-materialize.ts`

**Interfaces:**
- Produces: `buildMaterializeChunkMessages(context, units, chunk)`.
- Produces: `mergeMaterializeChunkDocuments(raw, context, chunkResponses)`, returning the same top-level single-document contract consumed by Task 1.
- Consumes: `splitMaterializeUnitChunks`, `materializeResponseFromDocument`, and Task 2 coverage/repair.

- [ ] **Step 1: Change the oversized smoke to expect LLM-authored chunks**

Replace the deterministic-over-budget assertion with a bounded multi-call fixture. Each request reads the supplied block IDs and returns:

```typescript
{
  title: 'Oversized Operations Source',
  summary: `Chunk ${chunkIndex} summary`,
  tags: ['oversized', `chunk-${chunkIndex}`],
  bodyMarkdown: `## Chunk ${chunkIndex}\n\n${chunkMarker}`,
  claims: blockIds.map((unitId, index) => ({
    claimId: `chunk-${chunkIndex}-claim-${index + 1}`,
    text: chunkMarker,
    status: 'active',
    sourceUnitIds: [unitId],
    bodyExcerpt: chunkMarker
  })),
  omissions: []
}
```

Assert more than one chunk request, every request stays under `upstreamMaxBytes`, the result has one document, early and late markers are in the same `bodyMarkdown`, and `contentMode === 'chunked-single-document-json'`.

- [ ] **Step 2: Run the focused smoke and verify RED**

```powershell
npm.cmd run smoke:wiki-materialize
```

Expected: `SMOKE FAIL` because the current over-budget branch performs zero LLM calls and returns the Raw Source byte-for-byte.

- [ ] **Step 3: Define the bounded chunk contract**

Change the chunk system prompt to return one section fragment:

```markdown
Return strict JSON only:
{"title":"candidate document title","summary":"chunk summary","tags":["..."],"bodyMarkdown":"## semantic section heading\n\n...","claims":[...],"omissions":[...]}

bodyMarkdown is a section fragment, not a complete document. Start with H2 or lower.
Account for every supplied source block with a claim or allowed omission.
```

The user prompt receives `source`, `chunk`, and only that chunk's `sourceBlocks`.

- [ ] **Step 4: Build chunk messages and deterministic one-document composition**

Add:

```typescript
function mergeMaterializeChunkDocuments(raw, context, chunkResponses) {
  const title = String(chunkResponses.find((row) => row.title)?.title || raw.title || 'Source Summary').trim();
  const summaries = chunkResponses.map((row) => String(row.summary || '').trim()).filter(Boolean);
  const summary = summaries.join(' ').slice(0, 1200) || title;
  const tags = uniqueTags(chunkResponses.flatMap((row) => Array.isArray(row.tags) ? row.tags : []));
  const bodySections = chunkResponses.map((row) =>
    String(row.bodyMarkdown || '').trim().replace(/^#(?:\s+|$)/, '## ')
  ).filter(Boolean);
  return {
    title,
    summary,
    tags,
    bodyMarkdown: [`# ${title}`, '', `> ${summary}`, '', ...bodySections].join('\n'),
    claims: chunkResponses.flatMap((row, chunkIndex) =>
      (Array.isArray(row.claims) ? row.claims : []).map((claim, claimIndex) => ({
        ...claim,
        claimId: `chunk-${chunkIndex + 1}-${claim.claimId || claimIndex + 1}`
      }))
    ),
    omissions: chunkResponses.flatMap((row) => Array.isArray(row.omissions) ? row.omissions : [])
  };
}
```

When claim IDs are prefixed, preserve their `sourceUnitIds` and `bodyExcerpt`. Deduplicate omissions by `unitId`.

- [ ] **Step 5: Route over-budget requests through source-block chunks**

In `callMaterializeLlm`, when the full request exceeds `MATERIALIZE_PLAN_MAX_PROMPT_BYTES` or the configured byte budget:

```typescript
const emptyChunkMessages = buildMaterializeChunkMessages(context, [], { index: 1, count: 1 });
const emptyChunkBytes = materializeMessagesBytes(runtime, emptyChunkMessages);
const chunkBytes = Math.max(1024, promptBudget - emptyChunkBytes - 1024);
const unitChunks = splitMaterializeUnitChunks(context.sourceBlocks, chunkBytes);
const chunkResponses = [];
for (let index = 0; index < unitChunks.length; index += 1) {
  const chunkMessages = buildMaterializeChunkMessages(context, unitChunks[index], {
    index: index + 1,
    count: unitChunks.length
  });
  if (materializeMessagesBytes(runtime, chunkMessages) > promptBudget) {
    throw new Error(`materialize_prompt_budget_exceeded:chunk:${index + 1}`);
  }
  const out = await requestMaterializeCompletion(runtime, chunkMessages, 'materialize_llm_timeout', {
    maxContinuations: MATERIALIZE_MAX_CONTINUATIONS
  });
  const parsed = parseMaterializeJsonValue(String(out?.text || '').trim());
  if (!parsed?.bodyMarkdown) throw new Error(`invalid_materialize_chunk_response:${index + 1}`);
  chunkResponses.push(parsed);
}
```

Return the deterministic merge with `chunkCount: unitChunks.length` and `contentMode: 'chunked-single-document-json'`. Do not create a second Wiki page when the merged result is large; enforce the existing materialize Wiki size limit.

- [ ] **Step 6: Run the focused smoke and verify GREEN**

```powershell
npm.cmd run smoke:wiki-materialize
```

Expected: PASS with bounded chunk requests, one final document, complete early/late marker retention, advisory coverage, cancellation, and no Raw Source mutation.

- [ ] **Step 7: Commit long-source support**

```powershell
git add -- resources/prompts/wiki/materialize-chunk.system.md resources/prompts/wiki/materialize-chunk.user.md src/wikiStore.ts scripts/smoke-wiki-materialize.ts
git commit -m "feat: compose long sources into one wiki draft"
```

---

### Task 4: Apply the user-edited draft as a full replacement

**Files:**
- Modify: `src/wikiStore.ts:6130-6255`
- Modify: `src/wikiStore.ts:6444-6568`
- Modify: `src/ipc.ts:4003-4018`
- Test: `scripts/smoke-wiki-lifecycle.ts`
- Test: `scripts/smoke-ipc-contract.ts`

**Interfaces:**
- Extends: `applyWikiChangeSet(dataRoot, input, config)` with `input.document`.
- Input contract:

```typescript
{
  changeSetId: string;
  document?: {
    itemId: string;
    title: string;
    summary: string;
    tags: string[];
    bodyMarkdown: string;
  };
  reviewNote?: string;
}
```

- Produces: `materializeApplyDocument(item, inputDocument, cfg)`, a validated in-memory item override.
- Produces: final advisory coverage stored in `wiki_change_sets.coverage_json`.
- Preserves: existing source, target, evidence, and transaction conflict validation.

- [ ] **Step 1: Add lifecycle regressions for edited apply**

In `scripts/smoke-wiki-lifecycle.ts`, replace the multi-document materialize expectation with one stable primary document. Create an existing Wiki containing:

```markdown
# Human Notes

This old manual section must be replaced.
```

Create an incomplete/omitted materialize draft, then apply:

```typescript
const applied = applyWikiChangeSet(dataRoot, {
  changeSetId: draft.changeSet.id,
  document: {
    itemId: draft.document.itemId,
    title: 'Reviewed Lifecycle Wiki',
    summary: 'User-reviewed summary.',
    tags: ['reviewed', 'lifecycle'],
    bodyMarkdown: '# Reviewed Lifecycle Wiki\n\nUser repaired the missing lifecycle detail.\n'
  },
  reviewNote: 'reviewed in draft editor'
}, config);
```

Assert application succeeds without `acceptedOmissionUnitIds`, the final title/summary/tags/body match the edited values, the old manual section is absent, the revision increments once, and source/target conflict tests still fail atomically.

- [ ] **Step 2: Add IPC contract regressions**

In `scripts/smoke-ipc-contract.ts`, assert the apply handler:

- accepts the exact five document fields;
- limits `itemId` to 256 characters, title to 512, summary to 4096, tags to 32 values of 128 characters, and body to 2 MiB at IPC;
- drops or rejects `path`, `targetPath`, `claims`, `evidence`, `sourceLinks`, and `changeType`;
- keeps the existing `reviewNote` limit.

Use a captured `wikiApplyChangeSet` stub and assert the normalized payload contains no unapproved document keys.

- [ ] **Step 3: Run focused lifecycle and IPC tests and verify RED**

```powershell
npm.cmd run smoke:wiki-lifecycle
npm.cmd run smoke:ipc-contract
```

Expected: `SMOKE FAIL` because apply ignores edited document fields, blocks incomplete coverage and unreviewed omissions, and retains the old change-set item body.

- [ ] **Step 4: Validate an edited document override**

Add:

```typescript
function materializeApplyDocument(item, inputDocument, cfg) {
  const input = asObject(inputDocument);
  if (!Object.keys(input).length) return item;
  if (String(input.itemId || '') !== String(item.itemId || '')) {
    throw new Error('wiki_change_set_document_mismatch');
  }
  const bodyMarkdown = String(input.bodyMarkdown || '');
  if (!bodyMarkdown.trim()) throw new Error('wiki_change_set_body_required');
  if (bodyMarkdown.length > maxWikiPageChars(cfg, { materialize: true })) {
    throw new Error(`wiki_page_too_large:${item.targetPath}`);
  }
  return {
    ...item,
    title: String(input.title || item.title).trim(),
    summary: String(input.summary || ''),
    tags: uniqueTags(input.tags || []),
    bodyMarkdown
  };
}
```

Do not allow the override to change target path, type, category, claims, evidence, source links, base revision, or change type.

If `input.document` is present but the selected change set has anything other than one materialize item, throw `wiki_change_set_single_document_required` before applying.

- [ ] **Step 5: Turn coverage apply validation into audit recalculation**

Replace `validateMaterializeCoverageForApply` blocking behavior with `revalidateMaterializeCoverageForApply(changeSet, item)`. Re-evaluate each persisted unit against the edited `bodyMarkdown`, its stored `coveredBy.bodyExcerpt`, its normalized full source-unit text, and `exactLiterals`; preserve allowed omissions. Treat a unit as covered when a stored body excerpt or the normalized source-unit text exists in the edited body and no exact literal is missing. This lets a user repair a warning by pasting the missing source text. Return updated counts and status without throwing for `missing` or `omitted`.

Before document writes:

```typescript
const appliedItems = items.map((item) =>
  materializeApplyDocument(item, input.document, cfg)
);
const finalCoverage = revalidateMaterializeCoverageForApply(changeSet, appliedItems[0]);
db.prepare('UPDATE wiki_change_sets SET coverage_json = ?, updated_at = ? WHERE id = ?')
  .run(JSON.stringify(finalCoverage), isoNow(), id);
```

Keep conflict and evidence validation against the original item identities and source metadata, then write the edited title/summary/tags/body in the same transaction.

- [ ] **Step 6: Parse the edited document in IPC**

In `wiki:apply-change-set`:

```typescript
const documentInput = asObject(p.document);
const document = Object.keys(documentInput).length ? {
  itemId: asString(documentInput, 'itemId', '', 256).trim(),
  title: asString(documentInput, 'title', '', 512).trim(),
  summary: asString(documentInput, 'summary', '', 4096),
  tags: asStringArray(documentInput, 'tags', 32, 128) || [],
  bodyMarkdown: asString(documentInput, 'bodyMarkdown', '', 2 * 1024 * 1024)
} : undefined;
```

Pass `document` to `applyWikiChangeSet`. Remove `acceptedOmissionUnitIds` from the materialize UI contract, while retaining parser compatibility if another internal caller still sends it.

- [ ] **Step 7: Run focused lifecycle and IPC tests and verify GREEN**

```powershell
npm.cmd run smoke:wiki-lifecycle
npm.cmd run smoke:ipc-contract
```

Expected: PASS with one stable document, edited full replacement, advisory coverage, automatic omissions, current conflict guards, evidence validation, and IPC allowlisting.

- [ ] **Step 8: Commit edited apply support**

```powershell
git add -- src/wikiStore.ts src/ipc.ts scripts/smoke-wiki-lifecycle.ts scripts/smoke-ipc-contract.ts
git commit -m "feat: apply reviewed wiki draft edits atomically"
```

---

### Task 5: Build the editable Markdown review and warning UI

**Files:**
- Modify: `renderer/app.ts:11095-11160`
- Modify: `renderer/app.ts:12477-12509`
- Modify: `renderer/app.ts:12527-12701`
- Modify: `renderer/app.ts:16053-16067`
- Modify: `renderer/app.ts:16415-16447`
- Modify: `renderer/app.ts:17066-17086`
- Modify: `renderer/app.ts:17343-17359`
- Modify: `renderer/styles-v3/60-knowledge.css:805-1088`
- Modify: `renderer/styles-v3/60-knowledge.css:1194-1215`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`
- Test: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Produces: `collectWikiChangeSetDraft(changeSetId)`.
- Produces: `[data-wiki-change-set-editor]`, `[data-wiki-change-set-body]`, and `[data-wiki-change-set-preview]`.
- Consumes: `window.ChatMarkdownViewer.renderMarkdown` and `unmountMarkdown`.
- Sends: Task 4 `wikiApplyChangeSet({ changeSetId, document, reviewNote })`.

- [ ] **Step 1: Rewrite the static renderer assertions**

In `scripts/smoke-knowledge-wiki-ui.ts`, require:

```typescript
assert(appText.includes('data-wiki-change-set-editor'), 'materialize review should expose one editable draft');
assert(appText.includes('data-wiki-change-set-preview'), 'materialize review should render a Markdown preview');
assert(appText.includes('collectWikiChangeSetDraft'), 'apply should collect reviewed draft fields');
assert(!appText.includes('data-wiki-change-set-include'), 'single-document materialize should not expose item selection');
assert(!appText.includes('data-wiki-coverage-omission'), 'automatic omissions should not expose approval checkboxes');
```

Keep the existing requirement that Wiki rendering uses `window.ChatMarkdownViewer.renderMarkdown`.

- [ ] **Step 2: Rewrite the CDP lifecycle fixture and expectations**

Update `startMaterializeMockServer` to return one full Markdown document, claims with valid block IDs/body excerpts, and one allowed navigation omission. In the browser flow:

- assert exactly one draft editor;
- assert the preview contains rendered heading/list/table elements and no literal `<script>` execution;
- assert coverage and automatic omission notices are visible;
- assert there is no item selection or omission approval checkbox;
- assert `반영` is enabled while coverage is `incomplete` or `omitted`;
- edit title, summary, tags, and body; append `UI_REVIEWED_MARKER_20260729`;
- dispatch `input`, wait until the preview contains the marker, press `반영`, and assert the saved Wiki contains the marker.

Replace `buildReviewLayoutExpression` current/proposed pane geometry with editor, preview, existing-Wiki details, coverage, and footer geometry. Preserve desktop, compact, and portrait overlap checks.

- [ ] **Step 3: Run focused UI tests and verify RED**

Run sequentially because both commands rebuild shared output:

```powershell
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
```

Expected: static `SMOKE FAIL` for missing editor/preview contracts, followed by CDP `SMOKE FAIL` because the current review uses `<pre>`, checkboxes, and an uneditable proposed pane.

- [ ] **Step 4: Render one editable change-set document**

Replace the item loop in `renderWikiChangeSetReview` with the single `changeSet.document`:

```html
<article class="wiki-change-set-editor" data-wiki-change-set-editor="${escAttr(changeSet.id)}">
  <input data-wiki-change-set-title value="${escAttr(item.title)}" />
  <input data-wiki-change-set-summary value="${escAttr(item.summary)}" />
  <input data-wiki-change-set-tags value="${escAttr(item.tags.join(', '))}" />
  <code>${esc(item.targetPath)}</code>
  <textarea data-wiki-change-set-body="${escAttr(item.itemId)}">${esc(item.bodyMarkdown)}</textarea>
  <div data-wiki-change-set-preview="${escAttr(changeSet.id)}"></div>
</article>
```

Keep current Wiki content in a closed `<details class="wiki-change-existing">`. Remove item inclusion controls and multi-document selection state from this materialize view.

- [ ] **Step 5: Make coverage and omissions informational**

In `renderWikiCoverageReview`:

- render `missing` units under `누락 가능 내용`;
- render `literalMissing` values under `정확 값 누락`;
- render omissions under `자동 제외 내용`;
- show unit text, omission reason, and note without a checkbox;
- use warning tone for `incomplete` and neutral/informational tone for `omitted`;
- do not return a coverage block reason.

Compute apply state with:

```typescript
const applyBlocked = status === 'conflict';
```

The button label is `반영` unless conflict requires a new draft.

- [ ] **Step 6: Mount and update the shared Markdown preview**

Extend the Markdown host lifecycle:

```typescript
function renderWikiChangeSetPreview(host) {
  const review = host.closest('[data-wiki-change-set-review]');
  const markdown = String(review?.querySelector('[data-wiki-change-set-body]')?.value || '');
  window.ChatMarkdownViewer.renderMarkdown(host, {
    content: markdown,
    emptyText: '본문이 없습니다.',
    citations: buildMarkdownCitationMap(markdown),
    messageKey: `wiki-change-set:${host.dataset.wikiChangeSetPreview || ''}`
  });
}
```

Unmount both `[data-wiki-markdown-doc]` and `[data-wiki-change-set-preview]` before replacing detail HTML. Mount both afterward. On textarea `input`, re-render only the paired preview host.

- [ ] **Step 7: Collect edited values and send the apply override**

Add:

```typescript
function collectWikiChangeSetDraft(changeSetId) {
  const host = Array.from(document.querySelectorAll('[data-wiki-change-set-editor]'))
    .find((node) => String(node.dataset.wikiChangeSetEditor || '') === String(changeSetId || ''));
  if (!host) return null;
  return {
    itemId: host.querySelector('[data-wiki-change-set-body]')?.dataset?.wikiChangeSetBody || '',
    title: host.querySelector('[data-wiki-change-set-title]')?.value?.trim() || '',
    summary: host.querySelector('[data-wiki-change-set-summary]')?.value || '',
    tags: parseTags(host.querySelector('[data-wiki-change-set-tags]')?.value || ''),
    bodyMarkdown: host.querySelector('[data-wiki-change-set-body]')?.value || ''
  };
}
```

In `applyWikiChangeSet(changeSetId)`, require a nonempty collected draft and call:

```typescript
await window.appApi.wikiApplyChangeSet({
  changeSetId: changeSet.id,
  document: collectWikiChangeSetDraft(changeSet.id),
  reviewNote: 'reviewed materialize draft'
});
```

Remove materialize omission acceptance and included-item collection from this path.

- [ ] **Step 8: Style the single editor and responsive preview**

Add scoped rules for:

```css
.wiki-change-set-editor
.wiki-change-set-fields
.wiki-change-set-body-editor
.wiki-change-set-preview
.wiki-change-existing
.wiki-coverage-literal-missing
.wiki-coverage-auto-omission
```

Use a two-column editor/preview grid above 1100px and one column below it. Keep vertical scrolling owned by `.knowledge-detail-scroll`; neither editor wrapper nor preview becomes a nested page-height scroll container. The textarea may have a bounded minimum height but must grow within the detail layout.

- [ ] **Step 9: Run focused UI tests and verify GREEN**

```powershell
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
```

Expected: PASS with editable fields, secure rendered preview, advisory warnings, automatic omission notice, enabled apply, persisted review marker, and usable desktop/compact/portrait layouts. Inspect `output/wiki-coverage-ui-smoke.png` produced by the CDP smoke for clipping or overlap.

- [ ] **Step 10: Commit the review UI**

```powershell
git add -- renderer/app.ts renderer/styles-v3/60-knowledge.css scripts/smoke-knowledge-wiki-ui.ts scripts/smoke-knowledge-kb-lifecycle-ui.ts
git commit -m "feat: add editable wiki materialize review"
```

---

### Task 6: Align documentation and run the full regression set

**Files:**
- Modify: `README.md:37-45`
- Modify: `README.md:123-139`
- Modify: `manual.md:278-337`
- Test: all focused and adjacent smoke scripts listed below.

**Interfaces:**
- Documents: the final user-visible contract implemented by Tasks 1-5.
- Produces: final build, smoke, diff, and worktree evidence.

- [ ] **Step 1: Update README behavior**

Document these exact points:

- Raw Source 하나에서 RAG용 Wiki 초안 하나를 만든다.
- LLM이 주요 내용을 보존하면서 전체 Markdown을 요약·재구성한다.
- 누락 가능 내용과 정확 값 누락, 자동 제외 내용은 검토 화면에 경고로 표시한다.
- 사용자가 제목·요약·태그·본문을 편집하고 `반영`해야 생성 또는 전체 교체된다.
- Raw Source는 별도 revision으로 변경 없이 유지된다.

- [ ] **Step 2: Update manual workflow and troubleshooting**

Replace multi-page and omission-approval language with the single-document flow. Describe `complete`, `incomplete`, and `omitted` as advisory coverage states. State that conflict, empty body, unsafe path, and size violations block apply, while coverage warnings do not.

Remove instructions that say every omission must be approved. Add a troubleshooting entry explaining that `주요 내용이 누락됐을 수 있음` means the user should compare the listed unit or exact value and edit the draft before pressing `반영`.

- [ ] **Step 3: Run the focused store tests**

```powershell
npm.cmd run smoke:wiki-materialize
npm.cmd run smoke:wiki-lifecycle
```

Expected: PASS for single-document generation, coverage/repair, long-source composition, full replacement, edited apply, and conflict protection.

- [ ] **Step 4: Run IPC and Markdown security tests**

```powershell
npm.cmd run smoke:ipc-contract
npm.cmd run smoke:markdown-security
```

Expected: PASS with edited draft payload limits and no Markdown script/event-handler execution.

- [ ] **Step 5: Run renderer and Electron lifecycle tests sequentially**

```powershell
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
```

Expected: PASS with the static contract and real editable/preview/apply flow.

- [ ] **Step 6: Build and inspect the final diff**

```powershell
npm.cmd run build
git diff --check
git status --short
git diff --stat
```

Expected: build succeeds, no whitespace errors, and only the prompt, Wiki store/IPC, renderer/CSS, smoke, README/manual, design, and plan files are part of this feature.

- [ ] **Step 7: Commit documentation**

```powershell
git add -- README.md manual.md
git commit -m "docs: update wiki materialize review flow"
```

- [ ] **Step 8: Record final verification evidence**

```powershell
git status --short --branch
git log -8 --oneline --decorate
```

Expected: the working tree is clean, `main` is ahead of `origin/main` only by the approved design, plan, and implementation commits, and no release/tag/version action has occurred.
