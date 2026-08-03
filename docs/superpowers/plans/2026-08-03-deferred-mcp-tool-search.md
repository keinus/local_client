# Deferred MCP Tool Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace eager Private Agent MCP schema exposure with a Codex-style `tool_search` flow that loads only relevant native MCP tools and clears them when the active explicit TODO changes.

**Architecture:** MCP discovery still happens once so the runtime can build an internal searchable catalog, but discovered MCP tool schemas are marked deferred and omitted from model requests. A small always-visible `tool_search` tool searches the catalog, reveals matching native schemas for the next model step, and keeps execution behind existing MCP approval checks. TODO data remains unchanged; only its active item ID is used as an internal exposure scope boundary.

**Tech Stack:** TypeScript, CommonJS modules, Electron smoke-test harness, MCP SDK.

## Global Constraints

- Preserve the existing TODO schema: no MCP fields in TODO items.
- Keep MCP server allowlists, command routing, read-only detection, and approvals as the security boundary.
- Do not place full MCP schemas or the complete MCP catalog in messages or system prompts.
- Keep existing CommonJS, 2-space indentation, semicolon, and single-quote conventions.
- Do not commit or push unless explicitly requested.

---

### Task 1: Lock the deferred-exposure contract with smoke tests

**Files:**
- Modify: `scripts/smoke-agentic-tool-registry.ts`
- Modify: `scripts/smoke-agentic-mcp.ts`

**Interfaces:**
- Consumes: existing `createAgenticToolRegistry()` and `PrivateAgentRuntime.buildRegistryAsync()` APIs.
- Produces: regression assertions for `tool_search`, hidden initial MCP schemas, search-driven reveal, execution gating, and scope clearing.

- [x] **Step 1: Write the failing registry assertions**

```ts
const initialSpecs = mcpRegistry.toolSpecs({ toolsets: ['mcp'] });
assert(initialSpecs.some((row) => row.function?.name === 'tool_search'), 'MCP should expose tool_search');
assert(!initialSpecs.some((row) => row.function?.name === searchTool), 'discovered MCP schemas should start deferred');
```

- [x] **Step 2: Verify the new assertions fail for the expected eager-exposure behavior**

Run: `npm.cmd run smoke:agentic-tool-registry`

Expected: `SMOKE FAIL` because `tool_search` is absent and discovered MCP schemas are still visible.

- [x] **Step 3: Add runtime assertions for initial hiding and later reveal**

```ts
assert(!runtime.toolSpecs.some((row) => row.function?.name === echoTool), 'runtime should hide MCP schemas initially');
await runtime.registry.execute('tool_search', { query: 'echo text' });
runtime.refreshToolSpecs();
assert(runtime.toolSpecs.some((row) => row.function?.name === echoTool), 'runtime should reveal searched MCP schema');
```

### Task 2: Build the searchable MCP catalog and exposure controller

**Files:**
- Create: `src/agentic/mcpToolSearch.ts`
- Modify: `src/agentic/tools/mcpTools.ts`
- Modify: `src/agentic/toolsets.ts`

**Interfaces:**
- Consumes: discovered MCP tool maps containing `spec`, `mcp.serverId`, `mcp.toolName`, and `mcp.readOnly`.
- Produces: `createMcpToolSearchController()`, controller methods `replaceCatalog()`, `search()`, `isRevealed()`, `syncScope()`, and an always-visible `tool_search` definition.

- [x] **Step 1: Implement catalog normalization and BM25 ranking**

Index server ID/title, original and provider-safe names, description, and parameter names. Exact selections and exact names rank ahead of BM25 results; query results default to five and cap at ten.

- [x] **Step 2: Implement bounded search results and reveal state**

```ts
{
  ok: true,
  query,
  matches: [{ name, serverId, toolName, description, readOnly }],
  loaded: ['mcp__server__tool']
}
```

Descriptions are capped at 400 characters and schemas are not copied into the tool result.

- [x] **Step 3: Register `tool_search` and mark discovered MCP tools deferred**

Add `tool_search` to the `mcp` toolset. Preserve resource/prompt bridge tools as directly visible and keep discovered MCP handlers unchanged behind the exposure gate.

### Task 3: Enforce deferred exposure in the registry and refresh it in the runtime

**Files:**
- Modify: `src/agentic/toolRegistry.ts`
- Modify: `src/agentic/runtime/privateAgentRuntime.ts`

**Interfaces:**
- Consumes: the MCP search controller created while assembling the registry.
- Produces: registry methods `syncMcpToolScope()`, `clearRevealedMcpTools()`, and runtime method `refreshToolSpecs()`.

- [x] **Step 1: Filter deferred MCP definitions from `toolSpecs()`**

Only include a discovered MCP entry when `controller.isRevealed(name)` is true. Reject direct execution of hidden MCP tools with `mcp_tool_not_loaded:<name>`.

- [x] **Step 2: Refresh native tool declarations before every model request**

Store the selected toolset and rebuild `toolSpecs`/`toolNames` at the top of each agent step so a successful `tool_search` becomes callable on the following step.

- [x] **Step 3: Clear reveal state on explicit TODO transitions**

Use `todo:<id>` for the current non-runtime `in_progress` TODO and a turn scope otherwise. Preserve tools when adopting the first explicit TODO, then clear them when moving between explicit TODO IDs.

- [x] **Step 4: Preserve explicit command routes**

When a slash command already selects an exact MCP server/tool, reveal that exact tool at registry build time so command-specific behavior remains compatible.

### Task 4: Prompt guidance, scripts, and verification

**Files:**
- Modify: `resources/prompts/agentic/loop.system.md`
- Modify: `resources/prompts/agentic/qwen-agentic.system.md`
- Modify: `package.json` only if a new standalone smoke script is added.
- Modify: `scripts/smoke-all.ts` only if a new standalone smoke script is added.

**Interfaces:**
- Consumes: visible `tool_search` function.
- Produces: model guidance that searches for missing external capabilities before declaring them unavailable.

- [x] **Step 1: Add concise model guidance**

Tell the model to call `tool_search` when no visible tool fits an external-system task and to use the newly loaded native tool on the next step.

- [x] **Step 2: Run focused verification**

Run:

```powershell
npm.cmd run smoke:agentic-tool-registry
npm.cmd run smoke:agentic-mcp
npm.cmd run smoke:agentic-runtime-loop
```

Expected: all commands exit 0 with no `SMOKE FAIL` output.

- [x] **Step 3: Run build and inspect the final diff**

Run:

```powershell
npm.cmd run build:node
git status --short
git diff --check
git diff --stat
```

Expected: TypeScript exits 0, `git diff --check` reports no whitespace errors, and only the planned files are modified.
