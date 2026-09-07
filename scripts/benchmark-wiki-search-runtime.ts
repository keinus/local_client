/* eslint-disable no-console */
// Measures existing data. This benchmark never rebuilds or seeds the production index.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { summarize, loadCases, normalizeEvidence, evaluateEvidence, aggregate, gatesFor, shuffled } = require('./search-benchmark-metrics');

function argValue(name, fallback = '') {
  const inline = process.argv.find((value) => String(value).startsWith('--' + name + '='));
  if (inline) return String(inline).slice(name.length + 3);
  const index = process.argv.indexOf('--' + name);
  return index >= 0 ? String(process.argv[index + 1] || '') : fallback;
}

function integerArg(name, fallback, min, max) {
  const value = Number(argValue(name, String(fallback)));
  if (!Number.isInteger(value) || value < min || value > max) throw new Error('invalid_' + name);
  return value;
}

function validateDataRoot(value) {
  if (!value.trim()) throw new Error('data_root_required');
  const dataRoot = path.resolve(value);
  if (!fs.existsSync(path.join(dataRoot, 'app-config.json'))) throw new Error('existing_runtime_config_required');
  return dataRoot;
}

function evidenceRows(hits) {
  return (Array.isArray(hits) ? hits : []).map((hit) => {
    const evidence = normalizeEvidence(hit);
    const chunks = (Array.isArray(hit.matched_chunks) ? hit.matched_chunks : [])
      .map((chunk) => String(chunk.text || chunk.chunk_text || ''))
      .filter((text) => text && evidence.content.includes(text));
    return { ...evidence, ...(chunks.length ? { chunks } : {}) };
  });
}

function failureText(error) {
  // Do not persist provider URLs, tokens, server commands or local document bodies in errors.
  return error?.code ? String(error.code).slice(0, 100) : String(error?.name || 'search_failed');
}

async function measure(testCase, phase, run, search, timeoutMs = 15000) {
  const startedAt = performance.now();
  const abort = new AbortController();
  let watchdog;
  let output: any = {};
  let error = '';
  let timedOut = false;
  try {
    output = await Promise.race([
      search(testCase.query, abort.signal),
      new Promise((_resolve, reject) => {
        watchdog = setTimeout(() => {
          timedOut = true;
          abort.abort('benchmark_watchdog');
          reject(new Error('benchmark_watchdog'));
        }, timeoutMs);
      })
    ]);
    error = output.error || '';
  } catch (err) {
    error = timedOut ? 'benchmark_watchdog' : failureText(err);
  } finally {
    clearTimeout(watchdog);
  }
  if (timedOut) error = 'benchmark_watchdog';
  const elapsedMs = performance.now() - startedAt;
  const hits = evidenceRows(output.hits);
  const score = evaluateEvidence(testCase, error ? [] : hits);
  const partial = output.partial === true;
  timedOut ||= output.timed_out === true;
  const useful = !error && !timedOut && score.evidence_recall_at_5 === 1 && elapsedMs <= 1000;
  return {
    id: testCase.id, pair_id: testCase.pair_id || null, query: testCase.query,
    language: testCase.language, area: testCase.area, phase, run,
    elapsed_ms: elapsedMs, ...score, error: Boolean(error), error_detail: error,
    empty: !hits.length, partial, timed_out: timedOut,
    useful_within_1s: useful, complete_useful_within_1s: useful && !partial,
    before_packing: output.retrieved ? evaluateEvidence(testCase, evidenceRows(output.retrieved)) : null,
    context_chars: Number(output.context_chars || 0),
    timings: output.timings || {}, mcp_trace: output.mcp_trace || null,
    warnings: output.warnings || [], result_count: hits.length,
    top_hits: hits.slice(0, 5).map((hit) => ({ path: hit.path, title: hit.title, chars: hit.content.length, excerpt: hit.content.slice(0, 180) }))
  };
}

async function runBenchmark(options) {
  const { loadRuntimeConfig } = require('../src/config');
  const { searchWikiDocs } = require('../src/wikiStore');
  const { readActiveWikiSearchManifest, closeWikiSearchDbs } = require('../src/wikiSearchStore');
  const { closeAllAppDbs } = require('../src/sqliteDb');
  const { installEmbeddingHost, closeEmbeddingHost } = require('../src/embeddingHost');
  const { closeLocalEmbeddingRuntimes } = require('../src/wikiVectorStore');
  const { createMcpProcessHost } = require('../src/mcpProcessHost');
  const { searchMcpRagHits } = require('../src/mcpRagSearch');
  const { prepareRag } = require('../src/ragPreparationService');
  const dataRoot = validateDataRoot(options.dataRoot);
  const fixture = loadCases(options.cases);
  const config = loadRuntimeConfig(dataRoot);
  config.wiki.searchSyncMode = 'manual';
  config.wiki.databaseMode = 'file';
  const usesWiki = options.mode !== 'mcp';
  const usesMcp = options.mode !== 'wiki';
  if (usesWiki && config.wiki.embeddingProvider === 'openai_compatible') {
    throw new Error('local_benchmark_requires_local_embedding: remote provider was not contacted');
  }
  let host = null;
  let manifest = null;
  let manifestAfter = null;
  const rows = [];
  const shutdownErrors = [];
  const resources = { before: process.memoryUsage(), after: null, cpu: null };
  const cpuStarted = process.cpuUsage();
  let configMs = 0;
  try {
    if (usesWiki) {
      manifest = await readActiveWikiSearchManifest(dataRoot, config);
      if (!manifest) throw new Error('active_wiki_index_required: benchmark does not build one');
      installEmbeddingHost();
    }
    let agenticConfig = config.agentic;
    if (usesMcp) {
      const server = config.agentic?.mcp?.servers?.find((row) => row.id === options.serverId && row.enabled !== false);
      if (!server) throw new Error('configured_enabled_mcp_server_required');
      if (server.autoApproveReadOnly !== true || server.type !== 'stdio') throw new Error('read_only_stdio_server_required');
      if (server.ragSearchEnabled === false) throw new Error('server_not_enabled_for_rag');
      const packageRoot = options.mcpPackageRoot ? path.resolve(options.mcpPackageRoot) : '';
      if (packageRoot && !fs.existsSync(path.join(packageRoot, 'private_mcp', 'airgap_docs', 'server.py'))) {
        throw new Error('mcp_package_root_missing_server');
      }
      // Launch only the selected existing documentation MCP; never start unrelated browser/code servers.
      agenticConfig = { ...config.agentic, mcp: { ...config.agentic.mcp, enabled: true, servers: [
        { ...server, ...(packageRoot ? { cwd: packageRoot } : {}), env: {
          ...(server.env || {}), PYTHONDONTWRITEBYTECODE: '1',
          ...(packageRoot ? { PYTHONPATH: packageRoot } : {})
        } }
      ] } };
      host = createMcpProcessHost();
      const start = performance.now();
      await host.configure(agenticConfig);
      configMs = performance.now() - start;
      // No host.warm(): first_search must include lazy server startup/discovery.
    }
    const ragConfig = { ...config.rag, mcpSearchEnabled: usesMcp, contextCompactionEnabled: false, longContextSynthesisEnabled: false };
    const createMcpClient = (opts) => host.createClient(opts);
    const search = async (query, signal) => {
      if (options.mode === 'wiki') {
        const result = await searchWikiDocs(dataRoot, { query, limit: options.topK, debug: true }, config);
        const warnings = result.debug?.sourceWarnings || [];
        return {
          hits: result.hits, timings: result.debug?.timings, warnings, partial: warnings.length > 0,
          error: warnings.some((row) => row.code === 'wiki_search_index_not_ready') ? 'index_not_ready' : ''
        };
      }
      if (options.mode === 'mcp') {
        const result = await searchMcpRagHits({ query, ragConfig, agenticConfig, signal, createMcpClient });
        const servers = result.trace?.servers || [];
        return {
          hits: result.hits, mcp_trace: result.trace,
          partial: servers.some((row) => row.airgap?.partial),
          timed_out: servers.some((row) => row.airgap?.timed_out),
          error: result.trace?.error_count || result.trace?.skipped || !servers.length ? 'mcp_search_incomplete' : ''
        };
      }
      let wikiWarnings = [];
      const result = await prepareRag({
        dataRoot, queryForRetrieval: query, safeDocTopK: options.topK,
        messages: [{ role: 'user', content: query }], model: 'benchmark-no-generation',
        modelProfile: { limit: { context: options.contextTokens, output: 4096 } },
        maxOutputTokens: 4096, wikiConfig: config.wiki, ragConfig, agenticConfig
      }, {
        signal, createMcpClient,
        searchWikiDocs: async (...args) => {
          const output = await searchWikiDocs(...args);
          wikiWarnings = output.debug?.sourceWarnings || [];
          return output;
        }
      });
      const trace = result.ragTrace?.mcp_search || {};
      const servers = trace.servers || [];
      return {
        hits: result.docHits, retrieved: result.retrievedDocHits, timings: result.ragTrace?.timings,
        context_chars: JSON.stringify(result.messages || []).length, mcp_trace: trace, warnings: wikiWarnings,
        partial: wikiWarnings.length > 0 || servers.some((row) => row.airgap?.partial),
        timed_out: servers.some((row) => row.airgap?.timed_out),
        error: result.error || trace.error_count || trace.skipped || !servers.length ? 'rag_search_incomplete' : ''
      };
    };
    for (let run = 0; run <= options.warmRuns; run += 1) {
      for (const testCase of shuffled(fixture.cases, options.seed + run)) {
        const phase = run === 0 ? rows.length === 0 ? 'first_search' : 'first_pass' : 'warm';
        const row = await measure(testCase, phase, run, search);
        rows.push(row);
        // A non-cancellable native operation may still be running. Do not pile subsequent requests on it.
        if (row.error_detail === 'benchmark_watchdog') throw new Error('benchmark_watchdog_stopped_run');
      }
      console.error('benchmark: ' + (run === 0 ? 'first pass' : 'warm round ' + run + '/' + options.warmRuns));
    }
    if (usesWiki) manifestAfter = await readActiveWikiSearchManifest(dataRoot, config, { fresh: true });
  } catch (err) {
    shutdownErrors.push(failureText(err) + ':' + String(err.message || '').split(':')[0]);
  } finally {
    resources.after = process.memoryUsage();
    resources.cpu = process.cpuUsage(cpuStarted);
    if (host) {
      try {
        const closed = await host.close();
        if (!closed?.ok || closed?.forced) shutdownErrors.push('mcp_shutdown_not_clean');
      } catch { shutdownErrors.push('mcp_shutdown_failed'); }
    }
    try {
      const closed = await closeEmbeddingHost({ activeTimeoutMs: 5000, processTimeoutMs: 5000 });
      if (closed?.forced || (closed?.closed && !closed?.exited)) shutdownErrors.push('embedding_shutdown_not_clean');
    } catch { shutdownErrors.push('embedding_shutdown_failed'); }
    await closeWikiSearchDbs(dataRoot).catch(() => shutdownErrors.push('search_db_close_failed'));
    await closeLocalEmbeddingRuntimes().catch(() => shutdownErrors.push('embedding_close_failed'));
    closeAllAppDbs();
  }
  const first = rows.filter((row) => row.run === 0);
  const warm = rows.filter((row) => row.phase === 'warm');
  const checks: any = {
    first_pass: gatesFor(first, fixture.cases.length, options.latencyBudgetMs),
    warm: gatesFor(warm, fixture.cases.length * options.warmRuns, options.latencyBudgetMs),
    lifecycle: {
      no_runner_or_shutdown_errors: shutdownErrors.length === 0,
      active_generation_unchanged: !usesWiki || Boolean(manifest && manifestAfter && manifest.generation === manifestAfter.generation)
    }
  };
  const slices: any = {};
  for (const field of ['language', 'area']) {
    slices[field] = {};
    for (const value of [...new Set(fixture.cases.map((row) => row[field]))]) {
      const subset = warm.filter((row) => row[field] === value);
      slices[field][String(value)] = aggregate(subset, options.latencyBudgetMs);
      checks[field + ':' + value] = gatesFor(subset, fixture.cases.filter((row) => row[field] === value).length * options.warmRuns, options.latencyBudgetMs);
    }
  }
  const failures = Object.entries(checks).flatMap(([group, gates]) => Object.entries(gates).filter(([_key, passed]) => !passed).map(([name]) => group + ':' + name));
  return {
    schema_version: 3, success: failures.length === 0, failures, gates: checks,
    scope: options.mode === 'rag' ? 'client prepareRag: Wiki + selected MCP + final context packing; excludes HTTP/UI, worker dispatch, module bootstrap and LLM generation'
      : options.mode === 'mcp' ? 'client MCP host + stdio server + RAG adapter truncation; excludes Wiki/context packing/HTTP/UI'
      : 'Wiki search API with existing active generation; excludes MCP/context packing/HTTP/UI',
    cold_definition: 'first_search includes lazy initialization after module/config/manifest loading; OS file cache is unchanged',
    scenario: options.scenario, scenario_verification: 'operator label only; no synthetic LLM/indexing load was launched',
    machine: { platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model,
      logical_cpus: os.cpus().length, total_memory_bytes: os.totalmem(), free_memory_bytes: os.freemem(), node: process.version, electron: process.versions.electron || null },
    settings: { mode: options.mode, warm_runs: options.warmRuns, seed: options.seed, top_k: options.topK, evaluation_top_k: 5,
      context_tokens: options.contextTokens, server_id: usesMcp ? options.serverId : null, mcp_max_hits: config.rag.mcpSearchMaxHits,
      mcp_package_root_override: options.mcpPackageRoot || null,
      request_limit_ms: options.latencyBudgetMs, watchdog_ms: 15000, concurrency: 1, embedding_model: config.wiki.embeddingModel,
      embedding_device: config.wiki.embeddingDevice, search_sync_mode: 'manual', rebuild: false },
    fixture: { path: path.resolve(options.cases), version: fixture.version, sha256: fixture.sha256, case_count: fixture.cases.length },
    corpus: { generation_before: manifest?.generation || null, generation_after: manifestAfter?.generation || null,
      manifest_before: manifest, manifest_after: manifestAfter,
      gold_presence: 'not pre-read: missing corpus evidence remains a scored failure; inspect sample paths' },
    mcp_host_configure_ms: configMs, first_search: rows[0] || null,
    first_pass: aggregate(first, options.latencyBudgetMs), warm: aggregate(warm, options.latencyBudgetMs), slices,
    per_case: Object.fromEntries(fixture.cases.map((row) => [row.id, aggregate(warm.filter((sample) => sample.id === row.id), options.latencyBudgetMs)])),
    samples: rows, runner_errors: shutdownErrors,
    resources: { ...resources, usage: process.resourceUsage(),
      scope: 'benchmark Node/Electron process only; excludes MCP, ripgrep, embedding children and GPU; resourceUsage.maxRSS is OS peak in KiB' }
  };
}

async function main() {
  if (process.argv.includes('--help')) {
    console.log('benchmark-wiki-search-runtime --data-root <existing data> --cases <gold JSON> [--mode wiki|mcp|rag] [--server-id private_airgap_docs] [--warm-runs 5] [--top-k 20] [--context-tokens 32768] [--scenario idle|llm-running|indexing-active] [--output report.json]');
    return;
  }
  const mode = argValue('mode', 'wiki');
  const scenario = argValue('scenario', 'idle');
  if (!['wiki', 'mcp', 'rag'].includes(mode)) throw new Error('invalid_mode');
  if (!['idle', 'llm-running', 'indexing-active'].includes(scenario)) throw new Error('invalid_scenario');
  const options = {
    dataRoot: argValue('data-root'), cases: argValue('cases'), mode, scenario,
    serverId: argValue('server-id', 'private_airgap_docs'), warmRuns: integerArg('warm-runs', 5, 1, 20),
    mcpPackageRoot: argValue('mcp-package-root', ''),
    latencyBudgetMs: integerArg('latency-budget-ms', 2000, 1000, 2000),
    seed: integerArg('seed', 20260905, 0, 2147483647), topK: integerArg('top-k', 20, 5, 100),
    contextTokens: integerArg('context-tokens', 32768, 8192, 1048576)
  };
  const outputPath = path.resolve(argValue('output', path.join('output', 'search-runtime-' + Date.now() + '.json')));
  const report = await runBenchmark(options);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ success: report.success, output: outputPath, failure_count: report.failures.length, warm: report.warm }));
  if (!report.success) {
    console.error('BENCHMARK FAIL: ' + report.failures.slice(0, 8).join(', ') + (report.failures.length > 8 ? ' (see report for all failures)' : ''));
    process.exitCode = 1;
  }
}

if (require.main === module) {
  // Runtime shutdown uses unref'ed timers. Keep the CLI alive until report writing finishes.
  const keepAlive = setInterval(() => {}, 1000);
  main().catch((err) => {
    console.error('BENCHMARK FAIL: ' + String(err?.message || err));
    process.exitCode = 1;
  }).finally(() => clearInterval(keepAlive));
}

module.exports = { validateDataRoot, evidenceRows, measure, runBenchmark };
