# MCP Utility Process Manager Design

## Problem

General Chat RAG currently creates an `AgenticMcpManager` for every request,
starts eligible stdio MCP servers, performs discovery and search, and closes the
manager in `finally`. Agentic sessions, approval replay, and Admin diagnostics
also create managers with their own connection lifetimes. Consequently the
in-memory discovery cache is discarded, enabled MCP servers repeatedly pay
process and protocol startup costs, and lifecycle behavior is spread across
multiple consumers. On a measured host this contributes roughly nine seconds
to every Chat request.

## Scope

Introduce one application-owned MCP utility process that manages all configured
stdio MCP server connections for General Chat RAG, Agentic execution, approval
replay, and Admin MCP operations.

The change preserves existing MCP configuration, server/tool allow and deny
lists, read-only annotations, Agentic approval rules, RAG eligibility rules,
tool output limits, redaction, and stdio-only transport support. It does not add
new MCP transports or make additional tools available to General Chat.

## Architecture

### Main-process host

Add an MCP process host following the existing vector-drain utility-process
host pattern. It owns one lazily recoverable Electron utility process and
exposes a narrow asynchronous client facade to application consumers.

The host is responsible for:

- starting the utility process during application startup without delaying
  window readiness;
- sending the current normalized MCP configuration to the process;
- correlating RPC requests and responses;
- propagating per-request cancellation and bounded diagnostic events;
- recording process state, restart count, server summaries, and last redacted
  error;
- restarting the utility process after an unexpected exit; and
- graceful application shutdown with forced termination as a bounded fallback.

Use `utilityProcess.fork()` in packaged Electron and the existing hidden
`child_process.fork()` fallback outside Electron. The host must not fall back to
creating per-request MCP managers in the main process when the utility process
fails.

### MCP utility process

The utility process owns one long-lived connection registry. Each configured
server has an independent state machine:

- `disabled`
- `starting`
- `ready`
- `failed`
- `restarting`
- `stopping`

After receiving the initial configuration, the process starts and discovers
all enabled servers in the background. Startup failures do not fail application
startup or healthy servers. A request for a server that is not ready awaits its
current start attempt within the caller's timeout.

Successful stdio transports and discovery results remain alive until the
server is disabled, its effective configuration changes, Admin explicitly
reloads it, the process exits, or the application shuts down. The discovery
cache therefore survives across Chat and Agentic requests.

### Consumer facade

Expose a scoped facade with the operations currently consumed from
`AgenticMcpManager`:

- `discoverServer`
- `discoverAll`
- `status`
- `callTool`
- `readResource`
- `getPrompt`
- `close`

Creating or closing a scoped facade does not start or terminate MCP servers.
`close()` only detaches the caller's event listener and cancels its outstanding
RPC requests. The application lifecycle owns the actual connection shutdown.

General Chat RAG, Agentic runtime preparation, approval replay, MCP tool
bridges, and Admin status/test/reload paths receive this facade through explicit
dependency injection. Direct `createMcpManager()` use remains only inside the
utility process and focused unit tests.

## Configuration and Reload

The main process sends a normalized configuration snapshot and stable
fingerprint. The utility process diffs servers by effective launch and policy
configuration, including command, arguments, working directory, inherited
environment names, explicit environment values, tool allow/deny lists,
read-only policy, and timeout settings.

- Unchanged servers retain their processes and discovery caches.
- Changed servers are gracefully closed and restarted.
- Newly enabled servers start and discover in the background.
- Disabled or removed servers are closed.
- Admin `Reload` forces rediscovery, while an individual `Test` targets only
  the selected server.

Configuration changes are applied atomically from the consumers' perspective:
new requests use the new generation, while already dispatched calls finish or
are canceled according to their caller signal.

The utility process inherits the application environment so `envFromHost`
continues to work. Secrets must never appear in status, events, errors, or
configuration fingerprints.

## Requests, Concurrency, and Cancellation

Every RPC carries a unique request ID, operation, server ID, deadline, and
sanitized payload. The utility process tracks calls independently, allowing
multiple consumers and multiple servers to operate concurrently. Connection
initialization is deduplicated per server so concurrent first requests share
one startup promise.

Cancellation aborts only the matching MCP SDK request. It does not close a
healthy shared connection. Application shutdown and explicit server reload are
the only normal operations that close transports while other consumers are
idle.

If a connection fails before a request is dispatched, the registry may
reconnect and continue within the original deadline. If a tool call may already
have been dispatched, it is never automatically replayed because a mutating
tool could otherwise run twice. Read-only Chat RAG may issue a new search only
through its existing request-level flow; the process manager itself does not
silently duplicate tool calls.

## Security Boundary

The utility process is an execution service, not a policy authority.

- Agentic continues to decide whether a tool requires approval before invoking
  the facade.
- Approval replay validates the persisted operation before sending it.
- General Chat continues to select only enabled, auto-approved, explicitly
  read-only data-search tools.
- The connection registry rechecks server allow/deny policy before every tool
  call, protecting against stale consumer schemas.
- Existing output bounding and secret redaction apply before data crosses back
  to the main process or renderer.

The utility process receives no renderer messages directly. Renderer actions
continue through validated preload and main-process IPC handlers.

## Failure Handling

An unexpected MCP server exit invalidates only that server. Its next operation
starts a fresh connection, subject to bounded backoff. Repeated failures leave
the server in `failed` state with a redacted reason while other servers remain
available.

An unexpected utility-process exit rejects all active facade requests, records
the failure, and permits one fresh process on the next request or configured
background restart. No request falls back to inline main-process MCP execution.

Malformed RPC messages, unknown request IDs, serialization failures, startup
timeouts, call timeouts, and shutdown races return normalized errors. A hung
server is terminated during reload or shutdown after a bounded grace period.

## Observability

Extend MCP status and RAG trace data with enough information to separate:

- utility-process startup;
- server process startup and discovery;
- time waiting for an existing connection;
- tool execution;
- cancellation or timeout; and
- warm versus cold connection reuse.

General Chat should report per-server retrieved count, error, discovery state,
and duration without exposing secrets. Admin should show whether each server is
warm, its last discovery and call durations, restart count, and last redacted
error. Existing compact Chat timing remains available, but the detailed trace
must make an eight-second timeout distinguishable from a successful slow call.

## Startup and Shutdown

Application startup installs the host before Provider, Agentic, or Admin MCP
consumers can run. The utility process starts without blocking window readiness
and then warms enabled MCP servers in the background. A first request arriving
during warmup joins the same startup promise.

Application shutdown follows this order:

1. stop accepting new MCP facade requests;
2. cancel outstanding requests;
3. ask the utility process to close every MCP transport;
4. wait for bounded graceful completion; and
5. terminate the utility process if it does not exit.

## Component Boundaries

- `mcpManager` retains MCP SDK protocol, transport, schema, redaction, and
  server-policy logic used inside the utility process.
- The MCP utility process owns persistent server connections and discovery
  caches.
- The main-process MCP host owns utility-process lifecycle and RPC correlation.
- Chat RAG owns read-only evidence-server selection and result mapping.
- Agentic owns routing, approval decisions, and tool exposure.
- Admin owns configuration and explicit status/test/reload actions.
- Main application lifecycle owns installation and final shutdown.

## Verification

Add focused executable smoke coverage for:

- two General Chat searches reuse one MCP server process and one discovery;
- a warm second search excludes process and discovery startup time;
- simultaneous first requests deduplicate server startup;
- Chat and Agentic share the same ready server connection;
- scoped facade close and request cancellation do not terminate the server;
- changing one server restarts only that server;
- disabling or removing a server closes it;
- an unexpected server exit is isolated and reconnects on a later request;
- an unexpected utility-process exit rejects active calls and restarts without
  inline fallback;
- a possibly dispatched mutating call is never automatically replayed;
- Agentic approval and General Chat read-only gates remain enforced;
- secrets are absent from status, events, fingerprints, and errors; and
- application shutdown closes child MCP servers and the utility process.

Run existing MCP manager, RAG MCP, Agentic registry, approval replay, Admin MCP,
IPC contract, and main lifecycle smoke tests. Finish with TypeScript compilation,
the complete relevant smoke suite, and `git diff --check`.

## Acceptance Criteria

- Enabled MCP servers are warmed in the background and reused across requests.
- General Chat, Agentic, approval replay, and Admin use the process-backed
  facade rather than constructing per-request managers.
- A warm Chat request does not pay stdio process startup or discovery cost.
- Server configuration changes and failures are isolated per server.
- Request cancellation does not destroy healthy shared connections.
- Existing approval, read-only, allow/deny, redaction, and output-limit
  guarantees remain unchanged.
- MCP utility-process failure never degrades to inline main-process execution.
