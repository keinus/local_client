# DuckDuckGo Web Search MCP

This package is the Windows x64 standalone MCP asset named
`PersonalArchive-<release>-duckduckgo-mcp-win-x64.zip` on GitHub Releases.

Install it in PersonalArchive from **Admin > MCP > Import MCP ZIP**. The
package contains its own CPython runtime and all Python dependencies. It does
not require an account, login, API key, system Python, pip, uv, or Node.js.

## Tools

- `search(query, max_results=10, region="")` searches DuckDuckGo and returns
  titles, HTTPS URLs, and snippets.
- `fetch_content(url, start_index=0, max_length=8000, backend=None)` downloads
  a public HTTP(S) page and returns cleaned text with pagination metadata.

Chat and Knowledge RAG use `search` when **Include in chat search** is
enabled for this server and the tool is approved as read-only. The search
query is sent to DuckDuckGo. Each returned link and snippet can be used as
a source within the existing RAG time and result limits.

Search and fetch default to the `auto` backend. It tries `httpx` first and can
fall back to the bundled `curl_cffi` browser-compatible TLS implementation
when a site rejects ordinary HTTP clients.

Private, loopback, link-local, reserved, multicast, unspecified, and cloud
metadata destinations remain blocked. Redirect targets are checked again.
The package does not enable `DDG_ALLOW_PRIVATE_URLS`.

DuckDuckGo SafeSearch defaults to `MODERATE`. Administrators may set
`DDG_SAFE_SEARCH` to `STRICT`, `MODERATE`, or `OFF`, and may set `DDG_REGION`
to a DuckDuckGo region such as `kr-kr`, `us-en`, or `wt-wt`.

## Provenance

- CPython 3.13.14 Windows embeddable x64:
  <https://www.python.org/downloads/release/python-31314/>
- DuckDuckGo MCP Server 0.5.0, upstream commit
  `8992977d65a086995c82826ceead42e890aa17c1`:
  <https://github.com/nickclyde/duckduckgo-mcp-server/tree/v0.5.0>

The package sends search POST requests to DuckDuckGo's HTML form action at
`https://html.duckduckgo.com/html/`. It adds MCP annotations declaring both
tools read-only, non-destructive, idempotent, and open-world so PersonalArchive
can apply its read-only approval policy.

CPython, upstream, and dependency license materials are under `licenses/`.
