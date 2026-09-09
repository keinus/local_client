# Serena portable MCP for Windows x64

Import `PersonalArchive-<app-version>-serena-mcp-win-x64.zip` in **Admin > MCP > Import MCP ZIP**.
The server ID is `serena`; importing replaces its launch settings with the new package paths.
Select your project through Serena's `activate_project` tool before requesting symbols.

This package includes Serena 1.6.1.dev0 at commit
`063f872a0110748cc5fb6c322cb0bf6ec8a783af`, its complete Python dependency set,
CPython 3.13.14, Node.js 24.15.0, TypeScript 5.9.3,
typescript-language-server 5.1.3 and Pyright 1.1.403.
JavaScript, TypeScript and Python symbol analysis works without system Python,
Node.js, npm, uv, or language-server downloads. Other Serena languages still
require their respective language servers/toolchains.

The previous ZIP bundled only Python. Its MCP connection could succeed while
project initialization failed because Node/npm or uv was missing, or because
the language server could not be downloaded. The new launcher uses the included
language servers directly. Dashboard and GUI processes are disabled for MCP startup.

State and project registrations live in `state/` within the installed package
(or the configured `SERENA_HOME`). A new import starts with new package state;
existing project `.serena/` directories are retained. The launcher preserves custom
`ls_path`/`ls_base_cmd` settings and refreshes its own paths when a package is moved.

Maintainers:

```powershell
npm.cmd run build:mcp:serena
npm.cmd run smoke:mcp:serena
```

Builds use verified CPython/Node/source archives and locked Python/npm dependencies.
The Serena and proxy-tools wheels are built in a temporary embedded Python with
pinned build tools; no machine-wide Python or pip installation is used for the build.
The smoke test imports the final ZIP through the app installer and performs real
MCP discovery, project activation, symbol overview, symbol lookup and references
with an isolated home and no development tools in PATH.

Upstream: https://github.com/oraios/serena
Licenses: `LICENSE-Serena.txt`, `THIRD-PARTY-NOTICES.txt` and bundled package metadata.
