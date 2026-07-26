# Bundled DuckDuckGo MCP Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build, verify, and publish a Windows x64 MCP ZIP that embeds CPython and DuckDuckGo MCP Server so PersonalArchive users need no account, login, API key, or external runtime.

**Architecture:** A repository-owned TypeScript builder downloads only hash-pinned CPython and wheel artifacts, extracts them into an isolated embedded runtime, applies an asserted read-only annotation patch to the upstream server, collects licenses, and writes an installer-compatible ZIP. A focused smoke script first tests the archive primitives and failure paths, then imports the real ZIP through the production MCP install store and exercises discovery, search, public fetch, and SSRF rejection through the production MCP manager.

**Tech Stack:** TypeScript/CommonJS, Node.js built-ins (`fs`, `path`, `crypto`, `https`, `zlib`), CPython 3.13.14 embeddable Windows x64, Python wheel archives, `duckduckgo-mcp-server` 0.5.0, MCP Python SDK 1.28.1, existing `@modelcontextprotocol/sdk` client.

## Global Constraints

- Target only Windows x64; reject any other build platform unless `--allow-cross-build` is explicitly supplied for archive-only inspection.
- Keep the application version at `0.6.20`.
- Emit `dist/PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip`.
- Runtime execution must not require system Python, `pip`, `uv`, Node.js, an account, login, or API key.
- Use official CPython `3.13.14` embeddable x64 with SHA-256 `90b4e5b9898b72d744650524bff92377c367f44bd5fbd09e3148656c080ad907`.
- Use `duckduckgo-mcp-server` `0.5.0` from upstream commit `8992977d65a086995c82826ceead42e890aa17c1`.
- Use `--search-backend auto --fetch-backend auto` and include `curl_cffi`.
- Preserve upstream SSRF protection; never set `DDG_ALLOW_PRIVATE_URLS` or pass `--allow-private-urls`.
- Expose only `search` and `fetch_content`.
- Annotate both tools with `readOnlyHint=true`, `destructiveHint=false`, `idempotentHint=true`, and `openWorldHint=true`.
- Verify every downloaded byte sequence against a committed SHA-256 before extraction.
- Bundle CPython, upstream, and every wheel dependency license; fail closed on missing license material.
- Keep the final compressed ZIP below the production import limit of 256 MiB.
- Do not modify Chat RAG behavior or the ordinary web adapter.
- Do not include the user's unrelated dirty files from the original `main` worktree.
- Upload only the DuckDuckGo MCP asset to the existing GitHub release `v0.6.20`; do not rebuild the application ZIP or `app.asar`.

## File map

- Create `scripts/zip-archive.ts`: safe ZIP32 reader, extractor, and deterministic writer shared by the builder and smoke test.
- Create `scripts/duckduckgo-mcp-package.ts`: lock validation, verified downloads, wheel installation, upstream patching, license collection, package staging, and public build API.
- Create `scripts/build-duckduckgo-mcp.ts`: small command-line entrypoint that invokes the package builder and prints artifact metadata.
- Create `scripts/smoke-duckduckgo-mcp-package.ts`: unit, build-contract, and real MCP end-to-end checks.
- Create `resources/mcp/duckduckgo/lock-win-x64.json`: CPython and 42 exact wheel URLs, versions, filenames, and hashes.
- Create `resources/mcp/duckduckgo/mcp-package.json`: production installer manifest.
- Create `resources/mcp/duckduckgo/launcher.py`: embedded entrypoint that calls the upstream `main()`.
- Create `resources/mcp/duckduckgo/README.md`: installed-package usage, privacy, backend, and provenance notes.
- Modify `package.json`: add build and smoke commands only.
- Modify `README.md`: document the downloadable zero-prerequisite MCP asset and installation path.
- Modify `manual.md`: add Korean installation, capabilities, security, and troubleshooting instructions.

---

### Task 1: Lock contract, safe ZIP primitives, and asserted upstream patch

**Files:**
- Create: `resources/mcp/duckduckgo/lock-win-x64.json`
- Create: `scripts/zip-archive.ts`
- Create: `scripts/duckduckgo-mcp-package.ts`
- Create: `scripts/smoke-duckduckgo-mcp-package.ts`

**Interfaces:**
- Consumes: Node.js buffers and filesystem paths.
- Produces: `readZipEntries(buffer: Buffer): ZipEntry[]`, `extractZipBuffer(buffer: Buffer, targetRoot: string): string[]`, `writeZipFromDirectory(sourceRoot: string, zipPath: string, topLevel: string): void`, `loadDuckDuckGoLock(lockPath?: string): DuckDuckGoLock`, `assertSha256(data: Buffer, expected: string, label: string): void`, and `patchDuckDuckGoServer(source: string): string`.

- [ ] **Step 1: Write the failing unit smoke**

Create `scripts/smoke-duckduckgo-mcp-package.ts` with a `--unit` mode that:

```ts
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  assertSha256,
  loadDuckDuckGoLock,
  patchDuckDuckGoServer
} = require('./duckduckgo-mcp-package');
const {
  extractZipBuffer,
  readZipEntries,
  writeZipFromDirectory
} = require('./zip-archive');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: ${message}`);
}

function runUnitChecks() {
  const lock = loadDuckDuckGoLock();
  assert(lock.schemaVersion === 1, 'lock schema version must be 1');
  assert(lock.python.version === '3.13.14', 'CPython version must stay pinned');
  assert(lock.wheels.length === 42, 'wheel closure must contain exactly 42 files');
  assert(new Set(lock.wheels.map((row) => row.name.toLowerCase())).size === 42, 'wheel names must be unique');

  let hashRejected = false;
  try {
    assertSha256(Buffer.from('tampered'), '0'.repeat(64), 'fixture');
  } catch (err) {
    hashRejected = /sha256_mismatch:fixture/.test(String(err?.message || err));
  }
  assert(hashRejected, 'hash mismatch must fail closed');

  const upstreamFixture = [
    'from mcp.server.fastmcp import FastMCP, Context',
    '',
    '@mcp.tool()',
    'async def search():',
    '    return "search"',
    '',
    '@mcp.tool()',
    'async def fetch_content():',
    '    return "fetch"'
  ].join('\n');
  const patched = patchDuckDuckGoServer(upstreamFixture);
  assert(patched.includes('from mcp.types import ToolAnnotations'), 'patch must import ToolAnnotations');
  assert((patched.match(/annotations=READ_ONLY_OPEN_WORLD_ANNOTATIONS/g) || []).length === 2, 'both tools must be annotated');

  let sourceDriftRejected = false;
  try {
    patchDuckDuckGoServer(upstreamFixture.replace('@mcp.tool()', '@mcp.tool(name="changed")'));
  } catch (err) {
    sourceDriftRejected = /duckduckgo_upstream_shape_changed/.test(String(err?.message || err));
  }
  assert(sourceDriftRejected, 'unexpected upstream source must fail closed');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ddg-mcp-zip-unit-'));
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(source, 'mcp-package.json'), '{"id":"fixture"}', 'utf8');
  fs.writeFileSync(path.join(source, 'nested', 'payload.txt'), 'payload', 'utf8');
  const zipPath = path.join(root, 'fixture.zip');
  writeZipFromDirectory(source, zipPath, 'fixture');
  const entries = readZipEntries(fs.readFileSync(zipPath));
  assert(entries.some((row) => row.name === 'fixture/mcp-package.json'), 'ZIP must contain root manifest');
  const extracted = path.join(root, 'extracted');
  extractZipBuffer(fs.readFileSync(zipPath), extracted);
  assert(fs.readFileSync(path.join(extracted, 'fixture', 'nested', 'payload.txt'), 'utf8') === 'payload', 'ZIP round-trip must preserve data');
}
```

The script must print `{"ok":true,"mode":"unit"}` only after every assertion
passes, and must print `SMOKE FAIL:` plus a non-zero exit on failure.

- [ ] **Step 2: Run the unit smoke to verify it fails**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-duckduckgo-mcp-package.js --unit
```

Expected: TypeScript compilation completes, then Node exits non-zero with
`MODULE_NOT_FOUND` because `./duckduckgo-mcp-package` and `./zip-archive` do
not exist.

- [ ] **Step 3: Add the exact lock file**

Create `resources/mcp/duckduckgo/lock-win-x64.json` with this schema:

```json
{
  "schemaVersion": 1,
  "target": "win32-x64-cp313",
  "python": {
    "name": "CPython",
    "version": "3.13.14",
    "filename": "python-3.13.14-embed-amd64.zip",
    "url": "https://www.python.org/ftp/python/3.13.14/python-3.13.14-embed-amd64.zip",
    "sha256": "90b4e5b9898b72d744650524bff92377c367f44bd5fbd09e3148656c080ad907"
  },
  "wheels": []
}
```

Populate `wheels` with the following exact resolver closure. Each JSON row has
`name`, `version`, `filename`, `url`, and `sha256` fields:

| Name | Version | Filename | SHA-256 | Direct URL |
|---|---:|---|---|---|
| duckduckgo-mcp-server | 0.5.0 | duckduckgo_mcp_server-0.5.0-py3-none-any.whl | f4239a544d5109ca51cc68c3c1e20a26ddebcafa1a6561ea512b20338fe1637a | https://files.pythonhosted.org/packages/7a/08/33eae9974647f7bdbbd0d1bbdc20420f9bcdae2866943acf404f98217512/duckduckgo_mcp_server-0.5.0-py3-none-any.whl |
| beautifulsoup4 | 4.15.0 | beautifulsoup4-4.15.0-py3-none-any.whl | d6f88de62e1d4e38ecb1077eb9724cd0eff29d2a08ca16a401e9b9e93f117cf9 | https://files.pythonhosted.org/packages/88/c6/92fcd42f1ba33e1184263f25bfabf3d27c383410470f169e4b8163bf9c17/beautifulsoup4-4.15.0-py3-none-any.whl |
| curl_cffi | 0.15.0 | curl_cffi-0.15.0-cp310-abi3-win_amd64.whl | 5a0c1896a0d5a5ac1eb89cd24b008d2b718dd1df6fd2f75451b59ca66e49e572 | https://files.pythonhosted.org/packages/d8/8c/2abf99a38d6340d66cf0557e0c750ef3f8883dfc5d450087e01c85861343/curl_cffi-0.15.0-cp310-abi3-win_amd64.whl |
| httpcore | 1.0.9 | httpcore-1.0.9-py3-none-any.whl | 2d400746a40668fc9dec9810239072b40b4484b640a8c38fd654a024c7a1bf55 | https://files.pythonhosted.org/packages/7e/f5/f66802a942d491edb555dd61e3a9961140fd64c90bce1eafd741609d334d/httpcore-1.0.9-py3-none-any.whl |
| httpx | 0.28.1 | httpx-0.28.1-py3-none-any.whl | d909fcccc110f8c7faf814ca82a9a4d816bc5a6dbfea25d6591d6985b8ba59ad | https://files.pythonhosted.org/packages/2a/39/e50c7c3a983047577ee07d2a9e53faf5a69493943ec3f6a384bdc792deb2/httpx-0.28.1-py3-none-any.whl |
| mcp | 1.28.1 | mcp-1.28.1-py3-none-any.whl | 2726bca5e7193f61c5dde8b12500a6de2d9acf6d1a1c0be9e8c2e706437991df | https://files.pythonhosted.org/packages/e2/5e/d118fce19f87a2e7d8101c35c8ae0ec289098a4df0ff244cec23e415aca0/mcp-1.28.1-py3-none-any.whl |
| anyio | 4.14.2 | anyio-4.14.2-py3-none-any.whl | 9f505dda5ac9f0c8309b5e8bd445a8c2bf7246f3ce950121e45ea15bc41d1494 | https://files.pythonhosted.org/packages/da/35/f2287558c17e29fafc8ef3daf819bb9834061cfa43bff8014f7df7f63bdc/anyio-4.14.2-py3-none-any.whl |
| certifi | 2026.7.22 | certifi-2026.7.22-py3-none-any.whl | 62f22742b58a1a33014a2b6b706588a8d7e2a88ae7bd1a6ebe8c992928483775 | https://files.pythonhosted.org/packages/0b/a7/71ac2cff56fec219ed242bb11b8efb69fcc4bec75db06fb7bfe35de520e6/certifi-2026.7.22-py3-none-any.whl |
| cffi | 2.1.0 | cffi-2.1.0-cp313-cp313-win_amd64.whl | 8e74a6135550c4748af665b1b1118b6aab33b1fc6a16f9aff630af107c3b4512 | https://files.pythonhosted.org/packages/5a/47/59eb7975cb0e4ef0afa764ea945b29a5bb4537a9f771cb7d6c8a5dd74c95/cffi-2.1.0-cp313-cp313-win_amd64.whl |
| h11 | 0.16.0 | h11-0.16.0-py3-none-any.whl | 63cf8bbe7522de3bf65932fda1d9c2772064ffb3dae62d55932da54b31cb6c86 | https://files.pythonhosted.org/packages/04/4b/29cac41a4d98d144bf5f6d33995617b185d14b22401f75ca86f384e87ff1/h11-0.16.0-py3-none-any.whl |
| httpx-sse | 0.4.3 | httpx_sse-0.4.3-py3-none-any.whl | 0ac1c9fe3c0afad2e0ebb25a934a59f4c7823b60792691f779fad2c5568830fc | https://files.pythonhosted.org/packages/d2/fd/6668e5aec43ab844de6fc74927e155a3b37bf40d7c3790e49fc0406b6578/httpx_sse-0.4.3-py3-none-any.whl |
| idna | 3.18 | idna-3.18-py3-none-any.whl | 7f952cbe720b688055e3f87de14f5c3e5fdaa8bc3928985c4077ca689de849a2 | https://files.pythonhosted.org/packages/1e/5e/d4e9f1a599fb8e573b7b87160658329fbf28d19eac2718f51fc3def3aa5a/idna-3.18-py3-none-any.whl |
| jsonschema | 4.26.0 | jsonschema-4.26.0-py3-none-any.whl | d489f15263b8d200f8387e64b4c3a75f06629559fb73deb8fdfb525f2dab50ce | https://files.pythonhosted.org/packages/69/90/f63fb5873511e014207a475e2bb4e8b2e570d655b00ac19a9a0ca0a385ee/jsonschema-4.26.0-py3-none-any.whl |
| pydantic | 2.13.4 | pydantic-2.13.4-py3-none-any.whl | 45a282cde31d808236fd7ea9d919b128653c8b38b393d1c4ab335c62924d9aba | https://files.pythonhosted.org/packages/fd/7b/122376b1fd3c62c1ed9dc80c931ace4844b3c55407b6fb2d199377c9736f/pydantic-2.13.4-py3-none-any.whl |
| pydantic_core | 2.46.4 | pydantic_core-2.46.4-cp313-cp313-win_amd64.whl | 6b3ace8194b0e5204818c92802dcdca7fc6d88aabbb799d7c795540d9cd6d292 | https://files.pythonhosted.org/packages/7e/e8/cff247591966f2d22ec8c003cd7587e27b7ba7b81ab2fb888e3ab75dc285/pydantic_core-2.46.4-cp313-cp313-win_amd64.whl |
| pydantic-settings | 2.14.2 | pydantic_settings-2.14.2-py3-none-any.whl | a20c97b37910b6550d5ea50fbcc2d4187defe58cd57070b73863d069419c9440 | https://files.pythonhosted.org/packages/77/c1/6e422f34e569cf8e18df68d1939c81c099d2b61e4f7d9621c8a77560799c/pydantic_settings-2.14.2-py3-none-any.whl |
| PyJWT | 2.13.0 | pyjwt-2.13.0-py3-none-any.whl | 66adcc2aff09b3f1bbd95fc1e1577df8ac8723c978552fd43304c8a290ac5728 | https://files.pythonhosted.org/packages/a3/5e/ecf12fdb62546d64385c158514e9b2b671f7832108ef2ecd2020ce0af2d1/pyjwt-2.13.0-py3-none-any.whl |
| python-dotenv | 1.2.2 | python_dotenv-1.2.2-py3-none-any.whl | 1d8214789a24de455a8b8bd8ae6fe3c6b69a5e3d64aa8a8e5d68e694bbcb285a | https://files.pythonhosted.org/packages/0b/d7/1959b9648791274998a9c3526f6d0ec8fd2233e4d4acce81bbae76b44b2a/python_dotenv-1.2.2-py3-none-any.whl |
| python-multipart | 0.0.32 | python_multipart-0.0.32-py3-none-any.whl | ff6d3f776f16878c894e52e107296ffc890e913c611b1a4ec6c44e2821fe2e23 | https://files.pythonhosted.org/packages/e1/04/e8135ebd1ad02c56ec633277529b2602ff99ff634be76cdba5744cf554fd/python_multipart-0.0.32-py3-none-any.whl |
| pywin32 | 312 | pywin32-312-cp313-cp313-win_amd64.whl | c53e878d15a1c44788082bfe712a905433473aa38f86375b7cf8b45e3acbaaf9 | https://files.pythonhosted.org/packages/ba/db/36a78e3403099d31d9746d13fdcde5accc43c1155f375a34d15983a479a7/pywin32-312-cp313-cp313-win_amd64.whl |
| soupsieve | 2.9.1 | soupsieve-2.9.1-py3-none-any.whl | 4f4477399246b7a0c720a88ca2454b11cd6bb9ae4c9d170140786e916776c14c | https://files.pythonhosted.org/packages/0f/2c/437fe806897c2d6cfdc3ee43a18da8bf8e568530a4ae9bac781541ca9896/soupsieve-2.9.1-py3-none-any.whl |
| sse-starlette | 3.4.6 | sse_starlette-3.4.6-py3-none-any.whl | 56217ab4c9a9f9c5db7b21e08732d3e7c2b807f45231ad23de0551a24c4a41f6 | https://files.pythonhosted.org/packages/49/36/e10c1d1b7ca881d2625db2ec28508578499187bb1c389952c398474e1834/sse_starlette-3.4.6-py3-none-any.whl |
| starlette | 1.3.1 | starlette-1.3.1-py3-none-any.whl | c7372aae11c3c3f26a42df7bd626cec2f47d03483d261d369516a615a53714c6 | https://files.pythonhosted.org/packages/ec/bb/2799cc2ede3ed41131f8975621e7213dfc7ef4acbbaadfa440f32500c370/starlette-1.3.1-py3-none-any.whl |
| typer | 0.27.0 | typer-0.27.0-py3-none-any.whl | 6f4b27631e47f077871b7dc30e933ec0131c1390fbe0e387ea5574b5bac9ccf1 | https://files.pythonhosted.org/packages/40/03/26a383c9e58c213199d1aad1c3d353cfc22d4444ec6d2c0bf8ad02523843/typer-0.27.0-py3-none-any.whl |
| rich | 15.0.0 | rich-15.0.0-py3-none-any.whl | 33bd4ef74232fb73fe9279a257718407f169c09b78a87ad3d296f548e27de0bb | https://files.pythonhosted.org/packages/82/3b/64d4899d73f91ba49a8c18a8ff3f0ea8f1c1d75481760df8c68ef5235bf5/rich-15.0.0-py3-none-any.whl |
| typing_extensions | 4.16.0 | typing_extensions-4.16.0-py3-none-any.whl | 481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8 | https://files.pythonhosted.org/packages/49/d3/b8441a820a491ddfc024b0b0cf0393375b75ea13866d9c66727e54c2fc80/typing_extensions-4.16.0-py3-none-any.whl |
| typing-inspection | 0.4.2 | typing_inspection-0.4.2-py3-none-any.whl | 4ed1cacbdc298c220f1bd249ed5287caa16f34d44ef4e9c3d0cbad5b521545e7 | https://files.pythonhosted.org/packages/dc/9b/47798a6c91d8bdb567fe2698fe81e0c6b7cb7ef4d13da4114b41d239f65d/typing_inspection-0.4.2-py3-none-any.whl |
| uvicorn | 0.51.0 | uvicorn-0.51.0-py3-none-any.whl | 5d38af6cd620f2ae3849fb44fd4879e0890aa1febe8d47eb355fb45d93fe6a5b | https://files.pythonhosted.org/packages/45/ec/dbb7e5a6b91f86bfb9eb7d2988a2730907b6a729875b949c7f022e8b88fa/uvicorn-0.51.0-py3-none-any.whl |
| annotated-doc | 0.0.4 | annotated_doc-0.0.4-py3-none-any.whl | 571ac1dc6991c450b25a9c2d84a3705e2ae7a53467b5d111c24fa8baabbed320 | https://files.pythonhosted.org/packages/1e/d3/26bf1008eb3d2daa8ef4cacc7f3bfdc11818d111f7e2d0201bc6e3b49d45/annotated_doc-0.0.4-py3-none-any.whl |
| annotated-types | 0.8.0 | annotated_types-0.8.0-py3-none-any.whl | f072f4d804ea359e4eaf198b1af7a8b0943881a87f31bb764f8bf219bb9419e0 | https://files.pythonhosted.org/packages/99/91/8acff4f5e50511b911bbccb72b8628a49c68ce14148cd9f6431094859a90/annotated_types-0.8.0-py3-none-any.whl |
| attrs | 26.1.0 | attrs-26.1.0-py3-none-any.whl | c647aa4a12dfbad9333ca4e71fe62ddc36f4e63b2d260a37a8b83d2f043ac309 | https://files.pythonhosted.org/packages/64/b4/17d4b0b2a2dc85a6df63d1157e028ed19f90d4cd97c36717afef2bc2f395/attrs-26.1.0-py3-none-any.whl |
| click | 8.4.2 | click-8.4.2-py3-none-any.whl | e6f9f66136c816745b9d65817da91d61d957fb16e02e4dcd0552553c5a197b76 | https://files.pythonhosted.org/packages/fb/e2/79c688af8b210d232694e31e59da9f6ec747bae31c3f5946e4e9b98860d5/click-8.4.2-py3-none-any.whl |
| cryptography | 49.0.0 | cryptography-49.0.0-cp311-abi3-win_amd64.whl | e5dfc1e64de5677cec922ffa8da89c546d0415bf6efdf081842e5d44c84e1f0e | https://files.pythonhosted.org/packages/1f/09/f42b1d190c5ba75f72062a387f8030d1d75f6ab035788f1d9c4b01de6525/cryptography-49.0.0-cp311-abi3-win_amd64.whl |
| jsonschema-specifications | 2025.9.1 | jsonschema_specifications-2025.9.1-py3-none-any.whl | 98802fee3a11ee76ecaca44429fda8a41bff98b00a0f2838151b113f210cc6fe | https://files.pythonhosted.org/packages/41/45/1a4ed80516f02155c51f51e8cedb3c1902296743db0bbc66608a0db2814f/jsonschema_specifications-2025.9.1-py3-none-any.whl |
| markdown-it-py | 4.2.0 | markdown_it_py-4.2.0-py3-none-any.whl | 9f7ebbcd14fe59494226453aed97c1070d83f8d24b6fc3a3bcf9a38092641c4a | https://files.pythonhosted.org/packages/b3/81/4da04ced5a082363ecfa159c010d200ecbd959ae410c10c0264a38cac0f5/markdown_it_py-4.2.0-py3-none-any.whl |
| Pygments | 2.20.0 | pygments-2.20.0-py3-none-any.whl | 81a9e26dd42fd28a23a2d169d86d7ac03b46e2f8b59ed4698fb4785f946d0176 | https://files.pythonhosted.org/packages/f4/7e/a72dd26f3b0f4f2bf1dd8923c85f7ceb43172af56d63c7383eb62b332364/pygments-2.20.0-py3-none-any.whl |
| referencing | 0.37.0 | referencing-0.37.0-py3-none-any.whl | 381329a9f99628c9069361716891d34ad94af76e461dcb0335825aecc7692231 | https://files.pythonhosted.org/packages/2c/58/ca301544e1fa93ed4f80d724bf5b194f6e4b945841c5bfd555878eea9fcb/referencing-0.37.0-py3-none-any.whl |
| rpds-py | 2026.6.3 | rpds_py-2026.6.3-cp313-cp313-win_amd64.whl | 9250a9a0a6fd4648b3f868da8d91a4c52b5811a62df58e753d50ae4454a36f80 | https://files.pythonhosted.org/packages/7b/ed/a03b09668e74e5dabbf2e211f6468e1820c0552f7b0500082da31841bf7b/rpds_py-2026.6.3-cp313-cp313-win_amd64.whl |
| shellingham | 1.5.4 | shellingham-1.5.4-py2.py3-none-any.whl | 7ecfff8f2fd72616f7481040475a65b2bf8af90a56c89140852d1120324e8686 | https://files.pythonhosted.org/packages/e0/f9/0595336914c5619e5f28a1fb793285925a8cd4b432c9da0a987836c7f822/shellingham-1.5.4-py2.py3-none-any.whl |
| colorama | 0.4.6 | colorama-0.4.6-py2.py3-none-any.whl | 4f1d9991f5acc0ca119f9d443620b77f9d6b33703e51011c16baf57afb285fc6 | https://files.pythonhosted.org/packages/d1/d6/3965ed04c63042e047cb6a3e6ed1a63a35087b6a609aa3a15ed8ac56c221/colorama-0.4.6-py2.py3-none-any.whl |
| pycparser | 3.0 | pycparser-3.0-py3-none-any.whl | b727414169a36b7d524c1c3e31839a521725078d7b2ff038656844266160a992 | https://files.pythonhosted.org/packages/0c/c3/44f3fbbfa403ea2a7c779186dc20772604442dde72947e7d01069cbe98e3/pycparser-3.0-py3-none-any.whl |
| mdurl | 0.1.2 | mdurl-0.1.2-py3-none-any.whl | 84008a41e51615a49fc9966191ff91509e3c40b939176e643fd50a5c2196b8f8 | https://files.pythonhosted.org/packages/b3/38/89ba8ad64ae25be8de66a6d463314cf1eb366222074cfda9ee839c56a4b4/mdurl-0.1.2-py3-none-any.whl |

- [ ] **Step 4: Implement ZIP safety and round-trip behavior**

In `scripts/zip-archive.ts`, define:

```ts
type ZipEntry = {
  name: string;
  directory: boolean;
  compressedSize: number;
  uncompressedSize: number;
  data: Buffer;
};
```

Implement ZIP32 local-header and central-directory parsing with methods `0`
(stored) and `8` (deflate). Reuse the production limits:

```ts
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_ENTRY_BYTES = 256 * 1024 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
const MAX_ENTRIES = 60000;
const MAX_COMPRESSION_RATIO = 200;
```

Entry validation must normalize backslashes to slashes and reject empty names,
NUL, drive prefixes, absolute paths, `..`, duplicate normalized names, out-of-
range offsets, unsupported methods, oversized entries, excessive total size,
and excessive compression ratios.

`writeZipFromDirectory` must sort relative paths with ordinal comparison, use
deflate level 9, set the UTF-8 flag, use the fixed DOS timestamp
`1980-01-01T00:00:00`, calculate CRC-32, write a single central directory, and
reject files larger than ZIP32 supports. The supplied `topLevel` must be a
single safe path segment so the final archive has one root.

- [ ] **Step 5: Implement lock validation, SHA checking, and source patching**

In `scripts/duckduckgo-mcp-package.ts`, define:

```ts
type LockedDownload = {
  name: string;
  version: string;
  filename: string;
  url: string;
  sha256: string;
};

type DuckDuckGoLock = {
  schemaVersion: 1;
  target: 'win32-x64-cp313';
  python: LockedDownload;
  wheels: LockedDownload[];
};
```

`loadDuckDuckGoLock` must validate the schema, exact target, HTTPS-only URLs,
64-character lowercase SHA-256 values, unique filenames, unique normalized
package names, exactly 42 wheels, and the required versions:

```ts
const REQUIRED = new Map([
  ['duckduckgo-mcp-server', '0.5.0'],
  ['mcp', '1.28.1'],
  ['curl-cffi', '0.15.0'],
  ['httpx', '0.28.1'],
  ['httpcore', '1.0.9']
]);
```

Normalize distribution names by lowercasing and replacing runs of `.`, `_`,
and `-` with `-`.

`patchDuckDuckGoServer` must:

1. require exactly one
   `from mcp.server.fastmcp import FastMCP, Context`;
2. require exactly two plain `@mcp.tool()` decorators;
3. require the following decorators to define `search` and `fetch_content`;
4. insert:

```python
from mcp.types import ToolAnnotations
```

and:

```python
READ_ONLY_OPEN_WORLD_ANNOTATIONS = ToolAnnotations(
    readOnlyHint=True,
    destructiveHint=False,
    idempotentHint=True,
    openWorldHint=True,
)
```

5. replace both decorators with:

```python
@mcp.tool(annotations=READ_ONLY_OPEN_WORLD_ANNOTATIONS)
```

Any count or function-name mismatch must throw
`duckduckgo_upstream_shape_changed`.

- [ ] **Step 6: Run the unit smoke and commit**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-duckduckgo-mcp-package.js --unit
git diff --check
```

Expected: compilation passes and the smoke prints
`{"ok":true,"mode":"unit"}`.

Commit:

```powershell
git add -- resources/mcp/duckduckgo/lock-win-x64.json scripts/zip-archive.ts scripts/duckduckgo-mcp-package.ts scripts/smoke-duckduckgo-mcp-package.ts
git commit -m "build: pin DuckDuckGo MCP runtime inputs"
```

---

### Task 2: Embedded runtime package builder and license closure

**Files:**
- Create: `resources/mcp/duckduckgo/mcp-package.json`
- Create: `resources/mcp/duckduckgo/launcher.py`
- Create: `resources/mcp/duckduckgo/README.md`
- Create: `scripts/build-duckduckgo-mcp.ts`
- Modify: `scripts/duckduckgo-mcp-package.ts`
- Modify: `scripts/smoke-duckduckgo-mcp-package.ts`

**Interfaces:**
- Consumes: `DuckDuckGoLock`, verified downloaded buffers, and the three package resource files.
- Produces: `downloadVerified(row: LockedDownload, cacheRoot: string): Promise<string>`, `installWheel(wheelPath: string, sitePackages: string): WheelInstallResult`, and `buildDuckDuckGoMcpPackage(options?: BuildOptions): Promise<BuildResult>`.

Define the neighboring types exactly:

```ts
type WheelInstallResult = {
  name: string;
  version: string;
  files: string[];
  licenseFiles: string[];
};

type BuildOptions = {
  clean?: boolean;
  allowCrossBuild?: boolean;
  cacheRoot?: string;
  outputPath?: string;
};
```

- [ ] **Step 1: Add a failing real-build contract**

Extend `scripts/smoke-duckduckgo-mcp-package.ts` with `--build-only`. It must call:

```ts
const result = await buildDuckDuckGoMcpPackage({ clean: true });
assert(path.basename(result.artifactPath) === 'PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip', 'artifact name must match the current release');
assert(result.bytes > 0 && result.bytes < 256 * 1024 * 1024, 'artifact must fit the MCP ZIP import limit');
assert(/^[a-f0-9]{64}$/.test(result.sha256), 'artifact SHA-256 must be reported');
const artifactEntries = readZipEntries(fs.readFileSync(result.artifactPath));
assert(artifactEntries.some((row) => row.name === 'duckduckgo-mcp/mcp-package.json'), 'artifact must contain the installer manifest');
assert(artifactEntries.some((row) => row.name === 'duckduckgo-mcp/python/python.exe'), 'artifact must contain embedded Python');
assert(artifactEntries.some((row) => row.name.endsWith('/duckduckgo_mcp_server/server.py')), 'artifact must contain upstream server source');
assert(artifactEntries.some((row) => row.name.endsWith('/licenses/THIRD-PARTY-NOTICES.txt')), 'artifact must contain third-party notices');
```

- [ ] **Step 2: Run the build contract to verify it fails**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-duckduckgo-mcp-package.js --build-only
```

Expected: TypeScript compilation completes, then the smoke exits non-zero
because `buildDuckDuckGoMcpPackage` is not exported.

- [ ] **Step 3: Add the package resources**

Create `resources/mcp/duckduckgo/mcp-package.json`:

```json
{
  "id": "duckduckgo_mcp",
  "title": "DuckDuckGo Web Search",
  "version": "0.5.0",
  "server": {
    "id": "duckduckgo",
    "title": "DuckDuckGo Web Search",
    "enabled": true,
    "command": "{packageRoot}/python/python.exe",
    "args": [
      "{packageRoot}/launcher.py",
      "--search-backend",
      "auto",
      "--fetch-backend",
      "auto"
    ],
    "cwd": "{packageRoot}",
    "env": {
      "PYTHONUTF8": "1",
      "PYTHONIOENCODING": "utf-8"
    },
    "allowTools": [
      "search",
      "fetch_content"
    ],
    "autoApproveReadOnly": true,
    "discoveryTimeoutMs": 30000
  }
}
```

Create `resources/mcp/duckduckgo/launcher.py`:

```python
from duckduckgo_mcp_server.server import main


if __name__ == "__main__":
    main()
```

Create the installed `README.md` with:

- asset name and Windows x64 limitation;
- Import MCP ZIP instructions;
- `search` and `fetch_content` argument summaries;
- account/login/API-key-free behavior;
- `auto` backend and bundled `curl_cffi` explanation;
- SafeSearch environment options;
- explicit statement that private/internal URL access stays blocked;
- pinned CPython, upstream version, commit, and project links;
- a note that tool annotations were added without changing search/fetch logic;
- license directory location.

- [ ] **Step 4: Implement verified downloading and cache behavior**

`downloadVerified` must:

- use `https.get` with a descriptive User-Agent;
- follow at most five HTTPS redirects;
- reject HTTP downgrade and non-2xx final status;
- write to `<cacheRoot>/<filename>.partial`;
- calculate SHA-256 from the completed bytes before renaming;
- reuse an existing cache file only after rechecking its SHA-256;
- delete only the exact partial file on error;
- use timeouts of 30 seconds to connect and 120 seconds overall.

No download may be extracted before `assertSha256` succeeds.

- [ ] **Step 5: Implement CPython staging and wheel installation**

`buildDuckDuckGoMcpPackage` must create a dedicated temporary staging root,
download CPython plus all 42 wheels, and then:

1. extract CPython under `duckduckgo-mcp/python`;
2. require `python.exe`, `python313.dll`, `python313.zip`,
   `python313._pth`, and `LICENSE.txt`;
3. rewrite `python313._pth` to exactly:

```text
python313.zip
.
Lib
Lib\site-packages
import site
```

4. create `python/Lib/site-packages`;
5. extract ordinary wheel entries there;
6. map `<distribution>.data/purelib/` and
   `<distribution>.data/platlib/` contents into `site-packages`;
7. reject wheel `.data/headers`, `.data/scripts`, and `.data/data` entries
   because this runtime uses the explicit launcher and the locked closure does
   not require those installation schemes;
8. reject absolute, traversal, duplicate-target, or case-colliding paths;
9. patch only
   `python/Lib/site-packages/duckduckgo_mcp_server/server.py`;
10. copy `mcp-package.json`, `launcher.py`, and `README.md` to the package root.

Run the staged interpreter before ZIP creation:

```powershell
$stagedPython = Join-Path $stageRoot 'duckduckgo-mcp\python\python.exe'
& $stagedPython -I -c "import sys; import curl_cffi; import duckduckgo_mcp_server; import mcp; print(sys.version)"
```

The builder must require exit code zero and output beginning with `3.13.14`.

- [ ] **Step 6: Implement complete license collection**

For every wheel, require at least one non-empty entry under its matching
`.dist-info` directory whose basename begins with `LICENSE`, `LICENCE`,
`COPYING`, `COPYRIGHT`, `NOTICE`, or `AUTHORS`, case-insensitively. Copy those
files under:

```text
licenses/python-packages/<normalized-name>-<version>/
```

Copy CPython's `LICENSE.txt` to `licenses/Python-LICENSE.txt`. Copy the
DuckDuckGo MCP wheel's MIT file to
`licenses/duckduckgo-mcp-server-LICENSE.txt`.

Generate `licenses/THIRD-PARTY-NOTICES.txt` in lock order with one section per
wheel containing:

```text
Package: <name>
Version: <version>
Wheel: <filename>
SHA-256: <sha256>
Source: <url>
License files:
- python-packages/<normalized-name>-<version>/<filename>
```

Fail with `wheel_license_missing:<name>` if any package has no license file.

- [ ] **Step 7: Write the final archive and CLI**

Write the staged directory with the top-level segment `duckduckgo-mcp`. Return:

```ts
type BuildResult = {
  artifactPath: string;
  bytes: number;
  sha256: string;
  pythonVersion: '3.13.14';
  serverVersion: '0.5.0';
  wheelCount: 42;
};
```

The default output path is
`dist/PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip`. Throw
`duckduckgo_mcp_zip_too_large` at or above 256 MiB.

`scripts/build-duckduckgo-mcp.ts` must call the builder, print the `BuildResult`
as one JSON line, and print `BUILD FAIL:` with a non-zero exit on failure.

- [ ] **Step 8: Run build verification and commit**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-duckduckgo-mcp-package.js --unit
node build/scripts/smoke-duckduckgo-mcp-package.js --build-only
git diff --check
```

Expected: both smoke modes pass, the real ZIP exists below 256 MiB, and the
build-only result reports Python `3.13.14`, server `0.5.0`, and 42 wheels.

Commit:

```powershell
git add -- resources/mcp/duckduckgo/mcp-package.json resources/mcp/duckduckgo/launcher.py resources/mcp/duckduckgo/README.md scripts/build-duckduckgo-mcp.ts scripts/duckduckgo-mcp-package.ts scripts/smoke-duckduckgo-mcp-package.ts
git commit -m "feat: build standalone DuckDuckGo MCP package"
```

---

### Task 3: Production Import ZIP and live DuckDuckGo acceptance test

**Files:**
- Modify: `scripts/smoke-duckduckgo-mcp-package.ts`
- Modify: `package.json`
- Modify: `README.md`
- Modify: `manual.md`

**Interfaces:**
- Consumes: `BuildResult`, production `installMcpZipPackage`, production `defaultConfig`, and production `createMcpManager`.
- Produces: `npm run build:mcp:duckduckgo` and `npm run smoke:mcp:duckduckgo`.

- [ ] **Step 1: Add failing command and documentation contract checks**

At the start of the full smoke mode, read `package.json`, `README.md`, and
`manual.md`, then assert:

```ts
assert(pkg.scripts['build:mcp:duckduckgo'] === 'npm run build:node && node build/scripts/build-duckduckgo-mcp.js', 'build command must be stable');
assert(pkg.scripts['smoke:mcp:duckduckgo'] === 'npm run build:node && node build/scripts/smoke-duckduckgo-mcp-package.js', 'smoke command must be stable');
assert(readme.includes('PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip'), 'README must name the release asset');
assert(manual.includes('DuckDuckGo Web Search'), 'manual must document the installed server title');
```

- [ ] **Step 2: Run the full smoke to verify it fails**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-duckduckgo-mcp-package.js
```

Expected: `SMOKE FAIL:` because the package scripts and user documentation do
not yet contain the new asset contract.

- [ ] **Step 3: Add package scripts**

Modify `package.json`:

```json
"build:mcp:duckduckgo": "npm run build:node && node build/scripts/build-duckduckgo-mcp.js",
"smoke:mcp:duckduckgo": "npm run build:node && node build/scripts/smoke-duckduckgo-mcp-package.js",
```

Do not add a runtime dependency or modify the Electron packaging configuration.

- [ ] **Step 4: Add user documentation**

In `README.md` near the Agentic MCP ZIP instructions, add:

- release asset name;
- Admin > MCP > Import MCP ZIP path;
- Windows x64 and no-prerequisite statement;
- `search` and `fetch_content` tool names;
- account/login/API-key-free behavior;
- the `curl_cffi` fallback and private-address block;
- the build and smoke commands for maintainers.

In `manual.md` under Agentic MCP management, add the same end-user flow in
Korean and state that the package does not alter ordinary Chat RAG.

- [ ] **Step 5: Implement the production import and discovery checks**

The full smoke must:

```ts
const result = await buildDuckDuckGoMcpPackage({ clean: true });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ddg-mcp-e2e-'));
const installed = installMcpZipPackage(path.join(root, 'data'), defaultConfig(), result.artifactPath);
assert(installed.server.id === 'duckduckgo', 'manifest server id must install');
assert(installed.server.allowTools.join(',') === 'search,fetch_content', 'tool allowlist must survive import');
assert(installed.server.autoApproveReadOnly === true, 'read-only auto approval must survive import');
assert(installed.server.discoveryTimeoutMs === 30000, 'discovery timeout must survive import');
assert(path.resolve(installed.server.command).startsWith(path.resolve(installed.installation.dir) + path.sep), 'command must stay under the installed package');
assert(fs.existsSync(installed.server.command), 'installed embedded python.exe must exist');
```

Temporarily set `process.env.PATH` to a newly created empty directory before
creating the manager. Restore the original value in `finally`. This proves the
absolute package command does not resolve `python`, `pip`, `uv`, or Node.js
from the host PATH.

Discover with:

```ts
const manager = createMcpManager({
  agenticConfig: {
    ...installed.config.agentic,
    mcp: {
      ...installed.config.agentic.mcp,
      callTimeoutMs: 120000
    }
  }
});
const discovery = await manager.discoverServer('duckduckgo', { force: true, probeAll: true });
```

Require `available === true`, exactly the sorted tool names
`fetch_content,search`, and all four approved annotation values on both tools.

- [ ] **Step 6: Exercise real search, public fetch, and SSRF rejection**

Call search with:

```ts
await manager.callTool('duckduckgo', 'search', {
  query: 'OpenAI official website',
  max_results: 3,
  region: 'wt-wt'
});
```

Join all text content and require `Found ` plus at least one
`URL: https://` occurrence. Permit up to three attempts with the fixed query
sequence:

1. `OpenAI official website`
2. `Python programming language official website`
3. `Model Context Protocol official documentation`

Do not sleep between attempts; the upstream limiter permits these requests.
If all three fail, print the redacted tool text in the `SMOKE FAIL:` message.

Call public fetch:

```ts
await manager.callTool('duckduckgo', 'fetch_content', {
  url: 'https://example.com/',
  max_length: 2000,
  backend: 'auto'
});
```

Require `Example Domain` and `[Content info:` in the returned text.

Call private fetch:

```ts
await manager.callTool('duckduckgo', 'fetch_content', {
  url: 'http://127.0.0.1:9/private',
  max_length: 2000,
  backend: 'auto'
});
```

Require `Refusing to fetch` and `private/internal addresses`. Always close the
manager and restore PATH in `finally`.

- [ ] **Step 7: Run all focused and regression verification**

Run:

```powershell
npm.cmd run smoke:mcp:duckduckgo
npm.cmd run smoke:agentic-mcp-management
npm.cmd run build
git diff --check
```

Expected:

- focused smoke prints JSON with `ok:true`, artifact path, size, SHA-256,
  Python `3.13.14`, DuckDuckGo server `0.5.0`, and discovered tools;
- MCP management smoke prints `{"ok":true}`;
- the full TypeScript and renderer build completes.

- [ ] **Step 8: Commit the acceptance path and docs**

Commit:

```powershell
git add -- package.json README.md manual.md scripts/smoke-duckduckgo-mcp-package.ts
git commit -m "docs: add standalone DuckDuckGo MCP workflow"
```

---

### Task 4: Final verification, main integration, and GitHub Release upload

**Files:**
- Verify only: all committed files above
- Generated, not committed: `dist/PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip`

**Interfaces:**
- Consumes: verified feature branch and built artifact.
- Produces: updated `origin/main` and one verified asset on GitHub release `v0.6.20`.

- [ ] **Step 1: Use the completion verification skill and rebuild from committed state**

Use `superpowers:verification-before-completion`, then run:

```powershell
git status --short --branch
npm.cmd run smoke:mcp:duckduckgo
npm.cmd run smoke:agentic-mcp-management
npm.cmd run build
git diff --check
```

Require no tracked or untracked source changes after the build; `dist/` may
remain ignored. Record the final artifact byte size and SHA-256 from the fresh
smoke output.

- [ ] **Step 2: Confirm branch scope against origin**

Run:

```powershell
git fetch origin
git log --oneline --decorate origin/main..HEAD
git diff --name-only origin/main...HEAD
git -C D:\study\local_client status --short --branch
```

The feature diff may contain only:

```text
README.md
docs/superpowers/plans/2026-07-26-duckduckgo-mcp-runtime.md
docs/superpowers/specs/2026-07-24-duckduckgo-mcp-runtime-design.md
manual.md
package.json
resources/mcp/duckduckgo/README.md
resources/mcp/duckduckgo/launcher.py
resources/mcp/duckduckgo/lock-win-x64.json
resources/mcp/duckduckgo/mcp-package.json
scripts/build-duckduckgo-mcp.ts
scripts/duckduckgo-mcp-package.ts
scripts/smoke-duckduckgo-mcp-package.ts
scripts/zip-archive.ts
```

The original dirty worktree files must remain present and unstaged. If an
original dirty path overlaps any incoming path from
`git diff --name-only main..codex/duckduckgo-mcp-runtime`, stop before
integration and request user direction.

- [ ] **Step 3: Bring the branch onto current origin/main and reverify if needed**

If `git merge-base --is-ancestor origin/main HEAD` exits non-zero, run:

```powershell
git rebase origin/main
npm.cmd run smoke:mcp:duckduckgo
npm.cmd run smoke:agentic-mcp-management
```

Do not rebase or modify the original dirty `main` worktree.

- [ ] **Step 4: Push the feature branch and fast-forward main**

Run:

```powershell
git push -u origin codex/duckduckgo-mcp-runtime
git -C D:\study\local_client merge --ff-only codex/duckduckgo-mcp-runtime
git -C D:\study\local_client push origin main
```

This is permitted only after the non-overlap guard in Step 2 passes. Verify:

```powershell
git rev-parse HEAD
git -C D:\study\local_client rev-parse HEAD
git ls-remote origin refs/heads/main
```

The local feature HEAD, local `main`, and remote `main` hashes must match while
the user's unrelated dirty files remain unstaged.

- [ ] **Step 5: Upload only the DuckDuckGo asset**

Confirm the release exists:

```powershell
gh release view v0.6.20 --repo keinus/local_client --json tagName,isDraft,isPrerelease,assets,url
```

Upload:

```powershell
gh release upload v0.6.20 dist/PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip --repo keinus/local_client --clobber
```

Do not run `dist:win:zip`, the Electron directory build, or an `app.asar`
archive command.

- [ ] **Step 6: Download and verify the published asset**

Use a dedicated temporary directory and run:

```powershell
$verifyDir = Join-Path $env:TEMP ('personalarchive-ddg-mcp-release-verify-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $verifyDir | Out-Null
gh release download v0.6.20 --repo keinus/local_client --pattern PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip --dir $verifyDir --clobber
Get-FileHash -Algorithm SHA256 (Join-Path $verifyDir 'PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip')
gh release view v0.6.20 --repo keinus/local_client --json assets,url
```

Before creating the directory, resolve and print its absolute path beneath
`$env:TEMP`; use that exact path in both commands. Require the downloaded hash
to equal the fresh local build hash and the GitHub asset size to equal the
local byte count.

- [ ] **Step 7: Report final handoff**

Report:

- release URL;
- direct asset URL;
- asset name and byte size;
- verified SHA-256;
- Python and DuckDuckGo MCP versions;
- successful Import ZIP, discovery, search, public fetch, and private-address
  rejection checks;
- final `origin/main` commit;
- confirmation that the user's original unrelated files remain unstaged.
