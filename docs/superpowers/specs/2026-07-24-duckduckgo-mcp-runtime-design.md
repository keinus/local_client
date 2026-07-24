# Bundled DuckDuckGo MCP Runtime Design

## Goal

Publish a Windows x64 ZIP asset that PersonalArchive can install through its
existing MCP `Import ZIP` flow. The package must provide DuckDuckGo web search
and page fetching without requiring an account, login, API key, system Python,
`pip`, `uv`, Node.js, or a separate installer.

The release asset for application version `0.6.20` is:

`PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip`

## Chosen upstream and runtime

- MCP server: `nickclyde/duckduckgo-mcp-server` `0.5.0`, published from
  upstream tag `v0.5.0` and commit
  `8992977d65a086995c82826ceead42e890aa17c1`.
- Python runtime: the official CPython `3.13.14` Windows embeddable x64
  distribution.
- Browser-compatible HTTP backend: `curl_cffi`, installed through the
  upstream `browser` extra.
- Transport: local MCP `stdio`.
- Server defaults: `--search-backend auto --fetch-backend auto`.

The upstream package requires Python 3.10 or newer and exposes `search` and
`fetch_content`. Its browser extra is included because DuckDuckGo's HTML
endpoint can reject a plain `httpx` TLS fingerprint. The `auto` backend keeps
the lightweight path first and falls back to `curl_cffi` when needed.

Primary references:

- <https://pypi.org/project/duckduckgo-mcp-server/0.5.0/>
- <https://github.com/nickclyde/duckduckgo-mcp-server/tree/v0.5.0>
- <https://www.python.org/downloads/release/python-31314/>

## Package layout

The installable ZIP contains one package root with this logical layout:

```text
duckduckgo-mcp/
  mcp-package.json
  README.md
  launcher.py
  python/
    python.exe
    python313.dll
    python313.zip
    python313._pth
    Lib/
      site-packages/
        duckduckgo_mcp_server/
        dependency-packages/
  licenses/
    Python-LICENSE.txt
    duckduckgo-mcp-server-LICENSE.txt
    THIRD-PARTY-NOTICES.txt
    python-packages/
      package-license-files/
```

`mcp-package.json` starts
`{packageRoot}/python/python.exe {packageRoot}/launcher.py` and uses the package
root as its working directory. It declares one stdio server, allows only the
`search` and `fetch_content` tools, enables read-only auto-approval, and gives
discovery enough time for the embedded interpreter to start on slower Windows
machines.

The adjusted `python313._pth` keeps the embedded runtime isolated while adding
`Lib/site-packages` and enabling `site` processing for wheel `.pth` files and
native dependency initialization.

## Reproducible build

The repository will contain:

- a TypeScript build script for the distributable ZIP;
- a fully pinned Python wheel lock for Windows x64 and CPython 3.13;
- source files for the launcher and package manifest;
- a focused smoke test;
- package scripts that expose the build and smoke commands.

Every network input is pinned by an expected SHA-256 digest. This includes the
official CPython embeddable ZIP and every Python wheel. The builder rejects a
download before extraction or installation if its digest differs. It installs
only the locked wheels, without dependency resolution or source builds.

The CPython `3.13.14` Windows x64 embeddable ZIP has the official SHA-256:

`90b4e5b9898b72d744650524bff92377c367f44bd5fbd09e3148656c080ad907`

The upstream `duckduckgo_mcp_server-0.5.0-py3-none-any.whl` has the PyPI
SHA-256:

`f4239a544d5109ca51cc68c3c1e20a26ddebcafa1a6561ea512b20338fe1637a`

The build stages files in a dedicated temporary directory, emits the final ZIP
under `dist/`, and fails if the compressed archive exceeds PersonalArchive's
256 MiB ZIP import limit.

## Embedded upstream adjustment

The upstream tools are operationally read-only but version `0.5.0` does not
advertise MCP tool annotations. During packaging, the builder applies a
narrow, asserted transformation to the installed upstream source so both
`search` and `fetch_content` advertise:

- `readOnlyHint: true`
- `destructiveHint: false`
- `idempotentHint: true`
- `openWorldHint: true`

The transformation must verify the exact expected upstream source shape and
fail closed if it does not match. The modified source remains identified as an
embedded copy of upstream `0.5.0`, and its MIT license is included.

No search or fetching behavior is otherwise changed.

## Security behavior

- The MCP server communicates only over stdio with the desktop app; it does not
  bind a listening socket.
- No account credentials, API keys, login cookies, or provider secrets are
  bundled.
- Upstream SSRF protection remains enabled. `fetch_content` continues to reject
  loopback, private, link-local, reserved, multicast, unspecified, and cloud
  metadata destinations, including redirect revalidation.
- The package does not set `DDG_ALLOW_PRIVATE_URLS`.
- PersonalArchive limits the imported server to `search` and `fetch_content`.
- Read-only auto-approval is based on the explicit annotations above.
- Runtime child process launch uses only paths below the imported package root.

## Licensing

The package includes the CPython license, the DuckDuckGo MCP server MIT license,
and notices or license texts for every bundled wheel distribution. A generated
third-party inventory records package name, exact version, source filename,
SHA-256, homepage or project URL when available, and declared license metadata.

The build fails if a locked wheel is absent from the inventory or its license
material cannot be collected.

## Verification

A focused smoke test builds the ZIP, imports it through
`McpInstallStore.installPackage`, and verifies:

1. the archive and entries remain within installer limits;
2. the manifest resolves the embedded `python.exe` under the installed package;
3. MCP discovery reports exactly `search` and `fetch_content`;
4. both tools carry the expected read-only annotations;
5. a real DuckDuckGo query returns at least one HTTP(S) result;
6. the test still passes with `PATH` restricted so system Python, `uv`, `pip`,
   and Node.js cannot satisfy the runtime launch;
7. a private or loopback URL is rejected by `fetch_content`;
8. license inventory coverage and recorded download hashes are complete.

The standard Agentic MCP management smoke test and TypeScript build run again
after the focused test.

## Release flow

Implementation is isolated from the user's existing dirty `main` worktree.
After verification, only the DuckDuckGo package sources, scripts, tests, and
documentation are committed. The feature branch is pushed and integrated into
`main` without including the user's unrelated uncommitted files.

The current application version remains `0.6.20`. The generated asset is
uploaded to the existing GitHub release `v0.6.20`; no application Windows ZIP
or `app.asar` is rebuilt for this package-only addition.

After upload, verify:

- release tag and asset name;
- GitHub-reported asset size;
- locally computed and downloaded SHA-256;
- browser-download URL;
- `origin/main` contains the package build and verification sources.

## Alternatives considered

- Require a system Python and install the PyPI package at import time: rejected
  because it violates the zero-prerequisite requirement and makes installation
  network-dependent.
- Bundle `uv` and resolve dependencies on first run: rejected because first use
  would still depend on mutable package indexes and network availability.
- Reimplement DuckDuckGo search in Node.js: rejected because the requested
  upstream is Python-based and its current TLS-fingerprint fallback and SSRF
  protections would need to be duplicated.
- Bundle an unmodified upstream wheel: rejected because missing read-only tool
  annotations would prevent the intended safe auto-approval behavior.
- Add the runtime to the main Electron application archive: rejected because an
  independently installable MCP ZIP is smaller, replaceable, and already
  supported by PersonalArchive's MCP package manager.

## Non-goals

- Changing the ordinary Chat RAG/web adapter.
- Supporting Linux, macOS, Windows ARM64, or Windows x86 in this asset.
- Adding authenticated search providers.
- Disabling upstream rate limits, SafeSearch defaults, or SSRF protections.
- Automatically updating Python or Python dependencies after installation.
