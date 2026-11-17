# Upstream Base URL

Goal: Connect through a user-entered API Base URL, including Open WebUI `/openai`, Strata/vLLM `/v1`, and arbitrary reverse-proxy prefixes, without a server-type selector.

Architecture: Resolve standard resources relative to the supplied API root in the shared URL helper. Keep host-only `/v1` compatibility and explicit custom API paths. Model discovery and Codex use the same resolver; JWT stays an opaque Bearer token.

Tech Stack: TypeScript ES2022/CommonJS, Node/Electron, bundled Codex Responses API.

Spec: The user's Base URL choice in this conversation. `/models` and `/responses` are appended to an explicit API prefix. A path such as `/proxy` now denotes the API root; deployments serving `/proxy/v1` should enter that full prefix. Custom paths remain advanced overrides. Responses support is still required upstream.

Global Constraints: No provider guessing, credential changes, protocol conversion, release, or unrelated refactoring. Reuse the current checkout. Do not access a real remote provider or print tokens. Use Chrome for UI verification.

Review Focus: Duplicate prefixes, proxy-prefix preservation, custom paths, native Codex direct/gateway parity, and JWT forwarding.

- [x] Add failing URL regression coverage in `scripts/smoke-upstream-adapters.ts` and native transport assertions in `scripts/smoke-codex-generation.ts` / its fixture.
- [x] Update `src/apiPaths.ts`, `src/modelCatalog.ts`, and `src/agentic/codexConfig.ts`; rerun the failing checks.
- [x] Update connection guidance in the admin UI, `README.md`, and `manual.md`.
- [x] Verify the node/renderer builds and relevant config/provider/generation/admin smoke checks.
- [x] Review the final diff. The reviewer identified one mixed custom/default endpoint compatibility issue; added failing regression cases and corrected the resolver. Chrome screen verification is blocked: the browser connection reports `Browser is not available: chrome`; no in-app browser was used.

Verification record:

- Before fix: `node build/scripts/smoke-upstream-adapters.js` failed with `chat Base URL mismatch: /v1`; the same command passes after the fix.
- `npm.cmd run build:node` and `npm.cmd run build:renderer`: passed (a TypeScript literal-union issue was corrected before the successful node build).
- `node build/scripts/smoke-config.js`, `smoke-agentic-codex-config.js`, `smoke-renderer-admin.js`, `smoke-admin-product-flow.js`, and `smoke-upstream-llm-architecture.js`: passed, with each script path under `build/scripts/`.
- `node build/scripts/run-electron-node.js build/scripts/smoke-codex-generation.js`: timed out in the network-restricted sandbox; the same command passed outside it, using only a local fixture. It verified native and gateway Responses requests and Bearer JWT forwarding for `/openai`, `/proxy/openai`, and `/tenant/inference`.
- No real remote provider was accessed.
- Review correction: a full custom endpoint input must map to the configured standard paths relative to its original server prefix. The added adapter check first failed with `mixed custom chat mapping changed: /proxy/custom/catalog`, then passed after the correction. Node build, config, Codex config, architecture, documentation contracts and the native Codex/JWT integration were verified again successfully.
