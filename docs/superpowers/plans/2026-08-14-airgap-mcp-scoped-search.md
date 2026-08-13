# Airgap MCP Scoped Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add deterministic catalog-driven scope routing and a bounded `search_docs` fast-search tool to `private-agent-airgap-mcp` so large cold libraries return or time out internally within two seconds.

**Architecture:** A new pure-Python `search_routing.py` module compiles catalog aliases into phrase/token postings without opening document files. `LiveDocsIndex.search_fast()` turns at most two routed scopes into validated ripgrep roots, shares one 2,000ms deadline and one 64-document hydrate budget across them, and returns structured routing/timing diagnostics. The existing `query_docs` path remains unchanged for explicit thorough searches.

**Tech Stack:** Python 3.10+, stdlib `dataclasses`, `unicodedata`, `pathlib`, `subprocess`, `unittest`, ripgrep 15.1.0, JSON-RPC over stdio.

**Approved Spec:** `D:\study\local_client\docs\superpowers\specs\2026-08-13-airgap-mcp-scoped-search-design.md`

## Global Constraints

- Work in `D:\study\private-agent-airgap-mcp`; do not edit `D:\study\local_client` while executing this plan.
- Keep the server completely offline; routing must not use an LLM, embeddings, document reads, directory walks, or network access.
- Preserve `list_libraries`, `resolve_library_id`, `query_docs`, `docs_status`, `/local`, and `/standards/misra` behavior.
- Fast routing may select at most 2 library/scope targets.
- Normalize at most 24 query tokens with Unicode NFKC and casefold while preserving `C#`, `C++`, `.NET`, `ASP.NET`, and `GroupBy`-style tokens.
- Use `MIN_LIBRARY_SCORE = 20`, `MIN_SCOPE_SCORE = 30`, `SECOND_TARGET_MARGIN = 15`, and suppress ordinary token postings that occur in 8 or more scopes.
- Fast search owns a 2,000ms wall-clock deadline and hydrates at most 64 documents across the whole request.
- Do not fall back to a broad large-library scan when `fast_broad_allowed` is false.
- Do not add SQLite, a tokenizer dependency, a Korean morphology dependency, or a new runtime package.
- Keep catalog globs trusted and query-independent; every resolved scope root must remain below the bundled seed root or configured local root.
- Bump all MCP package versions from `0.5.23` to `0.5.24` only after behavior and performance smokes pass.

---

## File Structure

### Create

- `private_mcp/airgap_docs/search_routing.py` — catalog schema parsing, token normalization, posting compilation, deterministic scoring, and route decisions only.
- `tests/test_search_routing.py` — pure router, invalid metadata, path containment, and deterministic tie-break tests.
- `tests/test_fast_search.py` — fake-clock/fake-runner tests for shared deadlines, target grouping, candidate caps, partial results, and fallback behavior.
- `tests/test_server_tools.py` — JSON-RPC tool schema and structured-result tests for `search_docs` plus legacy tool regression coverage.
- `tests/test_server_cancellation.py` — concurrent stdio dispatch and MCP cancellation-notification coverage.
- `tests/benchmark_fast_search.py` — real bundled-corpus routing and cold/warm fast-search performance gate.

### Modify

- `private_mcp/airgap_docs/live_index.py` — compile the router at initialization and implement bounded multi-scope fast search without changing `query()` semantics.
- `private_mcp/airgap_docs/server.py` — expose `search_docs`, return structured diagnostics separately from injected content, and update server instructions/version.
- `private_mcp/airgap_docs/seed/catalog.json` — declare fast-search policy and scopes for every bundled library; large libraries get explicit scopes and small libraries get an explicit broad-search flag.
- `tests/test_live_docs.py` — retain live add/replace/delete and MISRA regression tests and add initialization assertions for the compiled router.
- `mcp-package.json` — allow `search_docs` and bump the package version.
- `pyproject.toml` — bump the Python project version.
- `README.md` — document fast versus thorough search, deadlines, and structured diagnostics.

## Shared Interfaces

The following names and fields are fixed for all tasks in this plan:

```python
@dataclass(frozen=True)
class SearchScope:
    library_id: str
    scope_id: str
    globs: tuple[str, ...]
    aliases: tuple[str, ...]
    priority: int
    document_count: int
    byte_size: int
    parent_scope_id: str | None

@dataclass(frozen=True)
class SearchTarget:
    library_id: str
    scope_id: str
    globs: tuple[str, ...]
    score: int
    estimated_document_count: int

@dataclass(frozen=True)
class RouteDecision:
    tokens: tuple[str, ...]
    targets: tuple[SearchTarget, ...]
    considered_postings: int
    fallback_used: bool
    warning: str

class CatalogSearchRouter:
    def __init__(self, entries: list[dict[str, Any]], *, seed_root: Path, local_docs_root: Path): ...
    def route(self, query: str) -> RouteDecision: ...
    @property
    def invalid_libraries(self) -> dict[str, tuple[str, ...]]: ...

def normalize_search_text(value: str) -> str: ...
def query_tokens(value: str) -> tuple[str, ...]: ...
def validate_catalog_search_metadata(
    entries: list[dict[str, Any]], *, seed_root: Path, local_docs_root: Path
) -> list[str]: ...
```

`LiveDocsIndex.search_fast()` has this fixed signature:

```python
def search_fast(
    self,
    query: str,
    token_budget: int = DEFAULT_TOKEN_BUDGET,
    limit: int = DEFAULT_LIMIT,
    *,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    ...
```

The successful result always contains:

```python
{
    "success": True,
    "backend": "live-ripgrep",
    "mode": "fast",
    "results": list[dict[str, Any]],
    "result_count": int,
    "candidate_count": int,
    "documents_read": int,
    "partial": bool,
    "timed_out": bool,
    "fallback_used": bool,
    "routing": {
        "selected": [
            {
                "library_id": str,
                "scope_id": str,
                "estimated_document_count": int,
            }
        ],
        "considered_postings": int,
        "target_count": int,
        "warning": str,
    },
    "timing_ms": {
        "route": float,
        "ripgrep": float,
        "hydrate": float,
        "rank": float,
        "total": float,
    },
}
```

---

### Task 1: Build the deterministic catalog router

**Files:**
- Create: `private_mcp/airgap_docs/search_routing.py`
- Create: `tests/test_search_routing.py`

**Interfaces:**
- Consumes: catalog library dictionaries with `id`, `name`, `aliases`, `fast_broad_allowed`, `fast_default_scopes`, and `search_scopes`.
- Produces: `SearchScope`, `SearchTarget`, `RouteDecision`, `CatalogSearchRouter`, `normalize_search_text()`, `query_tokens()`, and `validate_catalog_search_metadata()` exactly as defined above.

- [ ] **Step 1: Write failing normalization and routing tests**

Create an in-memory catalog fixture whose C# library has `linq`, `async`, `tour`, and `fundamentals` scopes and whose Go service library has `lifecycle` and `http` scopes. Include these assertions:

```python
class SearchRoutingTests(unittest.TestCase):
    def test_normalization_preserves_technical_tokens_and_caps_terms(self) -> None:
        value = "Ｃ＃ C++ .NET ASP.NET GroupBy 비동기 " + " ".join(f"term{i}" for i in range(30))
        tokens = query_tokens(value)
        self.assertEqual(tokens[:6], ("c#", "c++", ".net", "asp.net", "groupby", "비동기"))
        self.assertEqual(len(tokens), 24)

    def test_exact_scope_alias_routes_without_library_name(self) -> None:
        decision = self.router.route("LINQ GroupBy projection")
        self.assertEqual(
            [(row.library_id, row.scope_id) for row in decision.targets],
            [("/languages/csharp", "linq")],
        )
        self.assertFalse(decision.fallback_used)

    def test_ambiguous_library_query_uses_declared_defaults(self) -> None:
        decision = self.router.route("C#을 처음 배우는 순서")
        self.assertEqual(
            [(row.library_id, row.scope_id) for row in decision.targets],
            [("/languages/csharp", "tour"), ("/languages/csharp", "fundamentals")],
        )
        self.assertTrue(decision.fallback_used)

    def test_target_count_and_tie_break_are_deterministic(self) -> None:
        first = self.router.route("C# async LINQ")
        for _ in range(20):
            self.assertEqual(self.router.route("C# async LINQ"), first)
        self.assertLessEqual(len(first.targets), 2)
```

Also test Korean aliases, phrase n-grams, posting suppression at eight scopes, the 15-point second-target margin, and `/local` fallback when no bundled library scores 20.

- [ ] **Step 2: Run the router test and verify RED**

Run:

```powershell
python -m unittest tests.test_search_routing -v
```

Expected: FAIL with `ModuleNotFoundError: No module named 'private_mcp.airgap_docs.search_routing'`.

- [ ] **Step 3: Implement normalization, immutable data types, and posting compilation**

Implement these constants and normalization rules in the new module:

```python
MAX_QUERY_TOKENS = 24
MIN_LIBRARY_SCORE = 20
MIN_SCOPE_SCORE = 30
SECOND_TARGET_MARGIN = 15
COMMON_POSTING_LIMIT = 8
MAX_TARGETS = 2
TOKEN_PATTERN = re.compile(r"[\w#+.:-]{2,}", flags=re.UNICODE)

def normalize_search_text(value: str) -> str:
    return unicodedata.normalize("NFKC", str(value or "")).casefold().strip()

def query_tokens(value: str) -> tuple[str, ...]:
    raw = TOKEN_PATTERN.findall(normalize_search_text(value))
    useful = (token for token in raw if token not in STOP_WORDS)
    return tuple(dict.fromkeys(useful))[:MAX_QUERY_TOKENS]
```

Compile four posting maps at construction time: exact alias phrase, alias token, library ID/name/alias, and low-weight scope ID/path tokens. Store the maximum alias token length so `route()` creates only bounded contiguous n-grams. Do not enumerate document directories in the constructor.

- [ ] **Step 4: Implement scoring and deterministic target selection**

Use the approved score additions in one function and sort by `(-score, -priority, library_id, scope_id)`. A scope posting hit must credit its owning library enough to meet `MIN_LIBRARY_SCORE`, which makes `LINQ` route to C# without the literal library name. Apply these exact decisions:

```python
if library_score < MIN_LIBRARY_SCORE:
    return self._local_fallback(tokens, considered_postings)
if best_scope_score < MIN_SCOPE_SCORE:
    targets = self._default_targets(best_library_id)
    fallback_used = True
else:
    targets = self._scored_targets(best_library_id, scope_scores)
targets = targets[:MAX_TARGETS]
```

Exact phrase matches add 100, symbol-bearing exact tokens add 40, complete multi-token aliases add 30, ordinary alias tokens add 10, library ID/name/aliases add 20, folder/scope tokens add 4, and priority contributes at most 3 only as a tie-break component. Ordinary tokens with postings in 8 or more scopes contribute zero.

- [ ] **Step 5: Implement metadata validation and invalid-library isolation**

Reject duplicate scope IDs, empty aliases, duplicate normalized aliases within the same library or scope alias list, missing default scope IDs, missing globs, absolute globs, `..` path parts, static glob roots that resolve outside `seed_root`, and large libraries without scopes/defaults. Aliases may intentionally appear in different scopes; posting frequency suppression handles that ambiguity. `validate_catalog_search_metadata()` returns stable strings in `library_id:error_code:detail` form. `CatalogSearchRouter.invalid_libraries` retains the grouped errors and excludes those libraries from direct fast routing rather than crashing initialization.

- [ ] **Step 6: Run router tests to GREEN**

Run:

```powershell
python -m unittest tests.test_search_routing -v
```

Expected: all router tests PASS, including 20 repeated identical decisions.

- [ ] **Step 7: Commit the pure router**

```powershell
git add private_mcp/airgap_docs/search_routing.py tests/test_search_routing.py
git commit -m "feat: add catalog search scope router"
```

---

### Task 2: Materialize and validate fast-search catalog metadata

**Files:**
- Modify: `private_mcp/airgap_docs/seed/catalog.json`
- Modify: `tests/test_search_routing.py`
- Modify: `tests/test_live_docs.py`

**Interfaces:**
- Consumes: `CatalogSearchRouter` and `validate_catalog_search_metadata()` from Task 1.
- Produces: runtime-complete `search_scopes` metadata for large libraries and explicit `fast_broad_allowed` policy for every bundled library.

- [ ] **Step 1: Add failing validation against the real catalog**

Add tests that load the real catalog and assert:

```python
def test_real_catalog_has_valid_fast_search_policy(self) -> None:
    index = LiveDocsIndex()
    errors = validate_catalog_search_metadata(
        index.entries,
        seed_root=index.seed_root,
        local_docs_root=index.local_docs_root,
    )
    self.assertEqual(errors, [])
    self.assertEqual(index.router.invalid_libraries, {})

def test_csharp_fixture_routes_to_expected_real_scopes(self) -> None:
    index = LiveDocsIndex()
    cases = {
        "C# LINQ GroupBy": "linq",
        "C# async await cancellation": "async",
        "C# language specification generics": "language-reference",
        "C#을 처음 배우는 순서": "tour",
    }
    for query, expected_scope in cases.items():
        self.assertIn(expected_scope, {row.scope_id for row in index.router.route(query).targets})
```

Also assert that each catalog `document_count` equals the unique Markdown file count matched by its existing `documents` and `document_globs`, and `byte_size` equals their summed file sizes.

- [ ] **Step 2: Run the real-catalog tests and verify RED**

Run:

```powershell
python -m unittest tests.test_search_routing tests.test_live_docs -v
```

Expected: FAIL because the current catalog lacks `document_count`, `byte_size`, `search_scopes`, defaults, and broad-search policy.

- [ ] **Step 3: Add explicit policy for small libraries**

For each library with fewer than 500 matched Markdown files, add current `document_count`, current `byte_size`, and `fast_broad_allowed: true`. Do not add empty `search_scopes` arrays. The exact bundled libraries in this category are:

```text
/languages/python, /languages/java, /languages/c, /languages/cpp,
/languages/rust, /languages/go, /languages/javascript, /languages/typescript,
/dotnet/xaml, /markup/xml, /markup/markdown, /diagrams/mermaid,
/diagrams/plantuml, /stdlib/python, /frameworks/python,
/frameworks/tailwind-css, /frameworks/react, /frameworks/vue,
/frameworks/nextjs, /frameworks/spring-boot, /stdlib/c, /tools/cmake,
/stdlib/rust, /frameworks/rust-services, /stdlib/go,
/frameworks/go-services, /frameworks/aspnet-core,
/markup/xml-schema-xpath, /diagrams/mermaid-reference,
/diagrams/plantuml-reference, /standards/misra
```

`/local` remains a dynamic runtime entry with `fast_broad_allowed: true`; it is bounded by the same two-second deadline and 64-document hydrate cap.

- [ ] **Step 4: Add explicit scope families for all large libraries**

For the eight libraries at or above 500 documents, set `fast_broad_allowed: false` and add the following exact scope families. Every scope has `id`, `globs`, `aliases`, `priority`, `document_count`, and `byte_size`; defaults are the ordered IDs shown in the final column.

| Library | Required scope IDs and glob families | Required curated aliases | `fast_default_scopes` |
|---|---|---|---|
| `/languages/csharp` | `linq`, `async`, `language-reference`, `programming-guide`, `fundamentals`, `advanced`, `tour`, `tutorials`, `roslyn`, `whats-new`, `specification`, `misc` under `sources/microsoft-learn-dotnet/docs/csharp/<folder>/**/*.md` | `language integrated query`, `groupby`, `group join`, `비동기`, `async`, `await`, `syntax`, `operators`, `generics`, `초보`, `입문`, `compiler`, `roslyn` | `tour`, `fundamentals` |
| `/frameworks/shadcn-ui` | `components`, `installation`, `forms`, `registry-docs`, `registry-apps`, `changelog`, `dark-mode`, `rtl` under the two existing source roots | `component`, `button`, `dialog`, `install`, `form`, `registry`, `theme`, `dark mode`, `right to left` | `components`, `installation` |
| `/databases/clickhouse` | `sql-reference`, `engines`, `operations`, `interfaces`, `integrations`, `cloud`, `guides`, `getting-started`, `knowledgebase`, `use-cases`, `deployment`, `development` using the existing site/reference/knowledgebase roots | `sql`, `query`, `table engine`, `mergetree`, `operation`, `setting`, `format`, `client`, `integration`, `cloud`, `tutorial`, `knowledge base`, `deploy`, `build` | `getting-started`, `guides` |
| `/dotnet/winforms` | `controls`, `advanced`, `forms`, `input`, `printing`, `designer`, plus one scope per immediate API namespace below `sources/microsoft-learn-dotnet-api/winforms` | `control`, `datagrid`, `form`, `keyboard`, `mouse`, `print`, `designer`, exact namespace and final namespace segment | `forms`, `controls` |
| `/dotnet/wpf` | `controls`, `graphics`, `app-development`, `properties`, `events`, `documents`, `windows`, `xaml`, plus one scope per immediate API namespace below `sources/microsoft-learn-dotnet-api/wpf` | `control`, `animation`, `media`, `application`, `dependency property`, `routed event`, `document`, `window`, `xaml`, exact namespace and final namespace segment | `app-development`, `controls` |
| `/stdlib/java` | one scope per immediate module directory below `sources/java-javadoc/api`, such as `java.base`, `java.desktop`, `java.xml`, `java.sql`, `java.management`, and `jdk.compiler` | exact module, dotted package words, and stable names `collections`, `concurrency`, `stream`, `swing`, `awt`, `jdbc`, `xml`, `compiler` | `java.base`, `java.desktop` |
| `/stdlib/cpp` | `container`, `algorithm`, `ranges`, `iterator`, `string`, `memory`, `thread`, `atomic`, `chrono`, `filesystem`, `numeric`, `io`, `utility`, `types`, `locale`, `error`, `experimental`, `header` below `sources/cppreference/cpp/stdlib` | singular/plural category names plus `vector`, `map`, `smart pointer`, `mutex`, `coroutine`, `filesystem`, `iostream`, `type traits` | `container`, `algorithm` |
| `/stdlib/dotnet` | `core-tools`, `core-testing`, `core-diagnostics`, `core-deploying`, `core-compatibility`, `core-runtime`, `fundamentals-analysis`, `fundamentals-runtime`, `standard-linq`, `standard-async`, `standard-threading`, `standard-io`, `standard-security`, `standard-serialization`, plus one scope per immediate API namespace below `sources/microsoft-learn-dotnet-api/dotnet` | `.net`, `dotnet`, `cli`, `test`, `diagnostic`, `deploy`, `runtime`, `analyzer`, `bcl`, `linq`, `async`, `thread`, `io`, `cryptography`, `json`, exact namespace and final namespace segment | `fundamentals-runtime`, `core-tools` |

For “one scope per immediate API/module namespace”, materialize each current directory as an explicit JSON scope; runtime must never scan those directories to discover scopes. Derive the stable ID by NFKC-casefolding the directory name, replacing runs outside `[a-z0-9._-]` with `-`, and append a numeric suffix only when two IDs collide. Use a direct-directory glob ending in `/**/*.md`.

- [ ] **Step 5: Record exact counts and reject broken globs**

Populate each scope’s `document_count` and `byte_size` from the checked-in files. Root-level documents that do not belong to a safe scope remain available through legacy `query_docs`; do not create a broad `misc` scope for API roots. The only C# `misc` scope is the existing `docs/csharp/misc` directory.

Add a test that resolves every scope glob, asserts at least one Markdown match, asserts real paths stay below `seed_root`, and fails with the library/scope ID in the assertion message.

- [ ] **Step 6: Compile the real router in `LiveDocsIndex.__init__`**

After appending the dynamic `/local` entry, initialize:

```python
self.router = CatalogSearchRouter(
    self.entries,
    seed_root=self.seed_root,
    local_docs_root=self.local_docs_root,
)
```

Extend `status()` with `routing_schema_version: 1`, `routing_scope_count`, and `routing_invalid_library_count`; do not expose absolute paths beyond the fields already returned by `docs_status`.

- [ ] **Step 7: Run catalog and legacy tests to GREEN**

Run:

```powershell
python -m unittest tests.test_search_routing tests.test_live_docs tests.test_misra_seed -v
```

Expected: all tests PASS; the live initialization test still reports `startup_scan` as false.

- [ ] **Step 8: Commit catalog metadata**

```powershell
git add private_mcp/airgap_docs/seed/catalog.json private_mcp/airgap_docs/live_index.py tests/test_search_routing.py tests/test_live_docs.py
git commit -m "feat: declare Airgap documentation search scopes"
```

---

### Task 3: Implement deadline-bounded multi-scope live search

**Files:**
- Modify: `private_mcp/airgap_docs/live_index.py`
- Create: `tests/test_fast_search.py`

**Interfaces:**
- Consumes: `CatalogSearchRouter.route()` and the catalog scopes from Tasks 1–2.
- Produces: `LiveDocsIndex.search_fast()` and the successful result shape defined in Shared Interfaces.

- [ ] **Step 1: Write fake-runner tests for scope selection and shared budgets**

Add a `RecordingLiveDocsIndex` test double that overrides `_run_ripgrep()` and `_read_document()` while recording roots and timeout values. Use temporary seed directories named exactly like the fixture globs. Assert:

```python
result = index.search_fast("C# LINQ GroupBy", limit=20)
self.assertEqual(result["routing"]["selected"][0]["scope_id"], "linq")
self.assertTrue(all("/linq" in root.as_posix() for root in index.recorded_roots))
self.assertLessEqual(result["documents_read"], 64)
self.assertLessEqual(max(index.recorded_timeouts), 2.0)
```

Add separate tests for: two scopes in one library are combined into one ripgrep batch; two libraries use at most two batches and share the same deadline; duplicate candidate paths are hydrated once; 70 fake candidates hydrate only 64; no-hit search expands once to declared `parent_scope_id` or the next default; large libraries never broaden; timeout kills the runner and returns `partial=True`, `timed_out=True`; a pre-set cancellation event skips search; an event set while ripgrep is running kills the subprocess; invalid metadata returns a structured partial result.

- [ ] **Step 2: Run fast-search tests and verify RED**

Run:

```powershell
python -m unittest tests.test_fast_search -v
```

Expected: FAIL because `LiveDocsIndex.search_fast` does not exist.

- [ ] **Step 3: Make `_run_ripgrep()` accept the remaining deadline**

Change the signature to:

```python
def _run_ripgrep(
    self,
    roots: list[Path],
    query: str,
    terms: list[str],
    *,
    timeout_seconds: float = RG_TIMEOUT_SECONDS,
    cancel_event: threading.Event | None = None,
) -> tuple[dict[Path, _Candidate], bool, str, float]:
```

Pass `max(0.001, timeout_seconds)` to `process.communicate()`. On `TimeoutExpired`, call `process.kill()` exactly once, drain with `communicate()`, and return `timed_out=True`. Keep the 20-second default so `query()` remains thorough and backward compatible.

When `cancel_event` is present, start one daemon watcher that checks `cancel_event` until a local `process_done` event is set. If cancellation arrives while `process.poll()` is `None`, kill the process once and record `search_canceled`; set `process_done` in `finally` so the watcher exits after every normal, failed, or timed-out process. Use `unittest.mock.patch` with a blocking fake `Popen` to prove the kill call occurs rather than relying on corpus timing.

- [ ] **Step 4: Resolve selected scope globs into safe search roots**

Add `_scope_roots(target: SearchTarget) -> tuple[list[Path], list[str]]`. It must use catalog globs only, call `_static_glob_root()`, reject missing/out-of-root paths, deduplicate nested roots, and return stable warning codes. `/local` maps only to `self.local_docs_root`. Query text must never appear in path construction.

Group routed targets by library ID. Combine roots for two scopes in the same library into one `_run_ripgrep()` call. Keep different libraries in separate calls so every candidate retains its source library and tags.

- [ ] **Step 5: Share one deadline and one candidate budget**

Use one request start and deadline:

```python
started = time.perf_counter()
deadline = started + 2.0
decision = self.router.route(query_text)
for batch in batches[:2]:
    remaining = deadline - time.perf_counter()
    if remaining <= 0:
        timed_out = True
        partial = True
        break
    candidates, batch_timeout, warning, elapsed = self._run_ripgrep(
        batch.roots,
        query_text,
        terms,
        timeout_seconds=remaining,
        cancel_event=cancel_event,
    )
```

Merge candidates by resolved path and retain the higher-ranked duplicate. Sort globally, slice once to `MAX_CANDIDATE_DOCS`, and only then hydrate. Check `cancel_event.is_set()` and the deadline before each batch, document read, and chunk-ranking loop; stop with `partial=True` when canceled or exhausted. Cancellation is not reported as `timed_out`; use `routing.warning="search_canceled"`.

- [ ] **Step 6: Add one bounded no-result expansion**

If the first routed search has zero candidates and at least 100ms remains, expand once to the selected scope’s declared `parent_scope_id`; if no parent exists, use the next unsearched `fast_default_scopes` entry for that same library. Never use the library’s original broad `document_globs` when `fast_broad_allowed` is false. Set `fallback_used=True` and do not perform a second expansion.

- [ ] **Step 7: Return structured timings without query or absolute paths**

Measure route, accumulated ripgrep, hydrate, rank, and total phases with `time.perf_counter()`. `routing.selected` contains only public library/scope IDs and catalog counts. Do not include `query`, `seed_root`, `local_docs_root`, candidate absolute paths, or content in diagnostics. Result rows retain their existing relative `path`, chunk IDs, text, tags, and provenance.

- [ ] **Step 8: Run fast and legacy tests to GREEN**

Run:

```powershell
python -m unittest tests.test_fast_search tests.test_live_docs tests.test_misra_seed -v
```

Expected: all tests PASS, including live add/replace/delete through the unchanged `query()` method.

- [ ] **Step 9: Commit bounded fast search**

```powershell
git add private_mcp/airgap_docs/live_index.py tests/test_fast_search.py
git commit -m "feat: add bounded Airgap fast search"
```

---

### Task 4: Expose the single-call `search_docs` MCP contract

**Files:**
- Modify: `private_mcp/airgap_docs/server.py`
- Create: `tests/test_server_tools.py`
- Create: `tests/test_server_cancellation.py`
- Modify: `mcp-package.json`

**Interfaces:**
- Consumes: `LiveDocsIndex.search_fast(query, token_budget, limit, cancel_event=...)` from Task 3.
- Produces: read-only `search_docs(query: str, mode: "fast" = "fast", max_results: int = 20)`, structured MCP results, and cancellation-aware concurrent tool dispatch.

- [ ] **Step 1: Write failing tool schema and dispatch tests**

Assert `_tool_specs()` contains exactly one new read-only tool with this schema:

```python
{
    "name": "search_docs",
    "inputSchema": {
        "type": "object",
        "properties": {
            "query": {"type": "string"},
            "mode": {"type": "string", "enum": ["fast"], "default": "fast"},
            "max_results": {"type": "integer", "minimum": 1, "maximum": 20, "default": 20},
        },
        "required": ["query"],
        "additionalProperties": False,
    },
    "annotations": {"readOnlyHint": True, "destructiveHint": False},
}
```

Patch `_INDEX_INSTANCE` with a fake index and assert `_call_tool("search_docs", ...)` invokes `search_fast()` once, clamps `max_results` to 20, rejects any mode other than `fast`, returns full diagnostics in `structuredContent`, and limits `content[0].text` to a JSON object containing `results`, `partial`, and `timed_out` only. Also call `query_docs` and assert it still invokes `query()`.

In `tests/test_server_cancellation.py`, patch `_call_tool` with a function that waits on its received cancellation event. Send a `tools/call` request through `_handle_request()`, then send `notifications/cancelled` with `params.requestId` equal to the call ID. Assert the event is set, the worker finishes, and `_ACTIVE_REQUESTS` removes the ID. Send two calls and cancel one to prove the other event remains unset.

- [ ] **Step 2: Run server tests and verify RED**

Run:

```powershell
python -m unittest tests.test_server_tools -v
```

Expected: FAIL because `search_docs` is absent and tool calls are handled synchronously without cancellation state.

- [ ] **Step 3: Add the tool schema and structured payload helper**

Change `_tool_payload` to accept separate content:

```python
def _tool_payload(
    payload: dict[str, Any],
    is_error: bool = False,
    *,
    content_payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    visible = payload if content_payload is None else content_payload
    return {
        "content": [{"type": "text", "text": json.dumps(visible, ensure_ascii=False, sort_keys=True)}],
        "structuredContent": payload,
        "isError": is_error or payload.get("success") is False,
    }
```

Existing tools keep `content_payload=None`, preserving their text contract while gaining equivalent structured content.

- [ ] **Step 4: Dispatch `search_docs` only to the live backend**

In `_call_tool`, require `mode` to be `fast`, clamp `max_results` to 1–20, and call `index.search_fast(query, limit=max_results, cancel_event=cancel_event)`. If a non-live backend lacks `search_fast`, return `success=False`, `error="fast_search_backend_unsupported"`, and an empty result list instead of scanning the seed backend broadly.

Use this visible content:

```python
content_payload = {
    "results": payload.get("results", []),
    "partial": payload.get("partial", False),
    "timed_out": payload.get("timed_out", False),
}
```

- [ ] **Step 5: Keep the stdio reader responsive to cancellation notifications**

Add a bounded `ThreadPoolExecutor(max_workers=4)`, `_WRITE_LOCK`, `_INDEX_LOCK`, `_ACTIVE_REQUESTS: dict[str, threading.Event]`, and `_ACTIVE_LOCK`. Keep initialize/list/resource/prompt requests synchronous, but submit `tools/call` work to the executor so `main()` continues reading stdin. Protect lazy `_INDEX_INSTANCE` construction with `_INDEX_LOCK`, then allow concurrent read-only calls through the shared initialized instance. Write JSON under `_WRITE_LOCK` so concurrent responses never interleave.

Before the current `request_id is None` early return, recognize both `notifications/cancelled` and `$/cancelRequest`. Read `params.requestId`, look it up under `_ACTIVE_LOCK`, and set only that request’s event. Tool workers call:

```python
def _run_tool_request(request_id: Any, name: str, args: dict[str, Any], cancel_event: threading.Event) -> None:
    try:
        _result(request_id, _call_tool(name, args, cancel_event=cancel_event))
    finally:
        with _ACTIVE_LOCK:
            _ACTIVE_REQUESTS.pop(str(request_id), None)
```

Change `_call_tool` to accept `cancel_event: threading.Event | None = None` and pass it only to `search_fast()`. On stdin EOF, set every active event and call executor shutdown with `wait=True`; the fast-search two-second deadline remains the upper bound if a client disappears without a cancellation notification.

- [ ] **Step 6: Update discovery instructions and package allowlist**

Mention `search_docs` for automatic fast retrieval and `query_docs` for explicit selected-library retrieval in initialize instructions. Add `search_docs` to `mcp-package.json.server.allowTools`; keep every existing allowed tool.

- [ ] **Step 7: Run tool, cancellation, and regression tests to GREEN**

Run:

```powershell
python -m unittest tests.test_server_tools tests.test_server_cancellation tests.test_fast_search tests.test_live_docs tests.test_misra_seed -v
```

Expected: all tests PASS.

- [ ] **Step 8: Commit the MCP tool contract**

```powershell
git add private_mcp/airgap_docs/server.py mcp-package.json tests/test_server_tools.py tests/test_server_cancellation.py
git commit -m "feat: expose single-call Airgap document search"
```

---

### Task 5: Add real performance gates, documentation, versioning, and package verification

**Files:**
- Create: `tests/benchmark_fast_search.py`
- Modify: `README.md`
- Modify: `private_mcp/airgap_docs/server.py`
- Modify: `pyproject.toml`
- Modify: `mcp-package.json`
- Create during verification only: `dist/private-agent-airgap-mcp-0.5.24.zip`

**Interfaces:**
- Consumes: completed router, catalog, fast search, and MCP tool contract.
- Produces: measurable release gates and installable version `0.5.24`.

- [ ] **Step 1: Write the real benchmark with explicit exit gates**

The benchmark must emit one JSON line and exit nonzero on a failed gate:

```python
def percentile(samples: list[float], percent: int) -> float:
    ordered = sorted(samples)
    index = min(len(ordered) - 1, max(0, math.ceil(len(ordered) * percent / 100) - 1))
    return ordered[index]

index = LiveDocsIndex()
router_samples = []
for _ in range(1000):
    started = time.perf_counter()
    index.router.route("C# LINQ GroupBy projection")
    router_samples.append((time.perf_counter() - started) * 1000)

cold_started = time.perf_counter()
cold = index.search_fast("C# LINQ GroupBy projection")
cold_ms = (time.perf_counter() - cold_started) * 1000

warm_samples = []
for _ in range(20):
    started = time.perf_counter()
    index.search_fast("C# async await cancellation")
    warm_samples.append((time.perf_counter() - started) * 1000)

assert percentile(router_samples, 95) < 5.0
assert cold_ms < 2500.0
assert percentile(warm_samples, 95) < 500.0
assert cold["timing_ms"]["total"] < 2500.0
```

Also assert the selected C# scope root contains `/linq` or `/asynchronous-programming`, `documents_read <= 64`, and a timed-out search still returns before 2,500ms. The benchmark must not attempt to flush the operating-system file cache.

- [ ] **Step 2: Run all unit tests before version changes**

Run:

```powershell
python -m unittest discover -s tests -v
```

Expected: all tests PASS.

- [ ] **Step 3: Run the performance benchmark**

Run:

```powershell
python tests/benchmark_fast_search.py
```

Expected: exit 0 with JSON containing `route_p95_ms < 5`, `cold_ms < 2500`, `warm_p95_ms < 500`, selected scope IDs, candidate count, and document count.

- [ ] **Step 4: Document the operational contract**

Update README sections to state:

- startup compiles catalog postings but does not read the corpus;
- `search_docs` is single-call, maximum two scopes, 2,000ms internal deadline, and may return `partial`;
- `query_docs` remains the thorough explicit-library API;
- fast results include structured routing and phase timings;
- `/local` remains live and bounded;
- invalid or out-of-root catalog scope globs are excluded;
- SQLite is still optional and not used by fast search.

- [ ] **Step 5: Bump every package version to 0.5.24**

Set `SERVER_VERSION`, `project.version`, and `mcp-package.json.version` to `0.5.24`. Assert no stale version remains:

```powershell
rg -n '0\.5\.23|0\.5\.24' private_mcp/airgap_docs/server.py pyproject.toml mcp-package.json
```

Expected: exactly three `0.5.24` matches and no `0.5.23` match.

- [ ] **Step 6: Run an actual stdio JSON-RPC smoke**

Start `python -m private_mcp.airgap_docs.server`, send `initialize`, `tools/list`, and one `tools/call` for `search_docs` with `C# LINQ GroupBy`. Assert the server version is `0.5.24`, discovery lists `search_docs`, the call returns in under 2,500ms, `structuredContent.mode` is `fast`, and `routing.selected[0].scope_id` is `linq`.

- [ ] **Step 7: Build and inspect the installable zip**

Create `dist/private-agent-airgap-mcp-0.5.24.zip` from these exact roots and files, excluding `.git`, `dist`, `__pycache__`, `*.pyc`, and `docs.sqlite`:

```text
agent/
docs/
private_mcp/
tests/
.gitattributes
.gitignore
LICENSE
MANIFEST.in
NOTICE
README.md
THIRD_PARTY_NOTICES.md
mcp-package.json
pyproject.toml
```

Open the zip read-only and assert it contains `mcp-package.json`, `private_mcp/airgap_docs/search_routing.py`, `private_mcp/airgap_docs/seed/catalog.json`, bundled `rg.exe`, and all source Markdown, and that it contains no excluded path.

- [ ] **Step 8: Run final verification**

Run:

```powershell
python -m unittest discover -s tests -v
python tests/benchmark_fast_search.py
git diff --check
git status --short --branch
```

Expected: tests and benchmark PASS; diff check is clean; only intended source/docs/version changes and the ignored/generated zip are present.

- [ ] **Step 9: Commit release-ready package changes**

```powershell
git add README.md private_mcp/airgap_docs/server.py pyproject.toml mcp-package.json tests/benchmark_fast_search.py
git commit -m "chore: prepare Airgap MCP 0.5.24"
```

Do not publish a GitHub release or push unless the user explicitly requests it.
