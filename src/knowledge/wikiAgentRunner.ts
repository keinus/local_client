const fs = require('node:fs/promises');
const path = require('node:path');
const { createCodexClient } = require('../agentic/codexClient');
const { spawnCodexProcess } = require('../agentic/codexProcess');
const { codexProcessOptions, codexProviderBaseUrl, codexThreadConfig } = require('../agentic/codexConfig');
const { discoverCodexContextWindow, recoveryContextWindow } = require('../agentic/codexContext');
const { openCodexAgenticGateway } = require('../codexResponsesGateway');
const { resolveOpenAiModelProfile } = require('../openAiModelProfile');
const { loadPrompt } = require('../promptResources');
const { compositionTimeouts } = require('./compositionRuntime');
const { LIMITS, boundedText, checkAbort, fail, hash, managedImages, knowledgeLlmConnectionError } = require('./contracts');
const { llmConnectionFailureCode } = require('../llmTransportErrors');
const { createWikiSizeMeter } = require('./wikiSizePolicy');
const { WIKI_AUTHORING_TOOLS, createWikiAuthoringTools } = require('./wikiAgentTools');

const CHECKPOINT_KEY = 'wiki-agent:v5';
const runLimitMs = 43 * 60 * 1000;
const toolOutputLimit = context => Math.max(1024, Math.min(20000, Math.floor((context || 8192) / 3)));
const toolInput = value => ({ type: 'text', text: JSON.stringify(value), text_elements: [] });
const agentError = (reason, explanation?) => Object.assign(new Error('knowledge_wiki_agent_' + reason + (explanation ? ':' + explanation : '')), { code: 'knowledge_wiki_agent_' + reason });
const unsupportedProvider = () => agentError('provider_unsupported', 'Wiki authoring requires the configured connection to support streaming Responses and function tools.');

function abortable(work, signal): Promise<any> {
  const task = Promise.resolve(work);
  if (signal.aborted) { task.catch(() => {}); return Promise.reject(signal.reason); }
  let onAbort;
  return Promise.race([task, new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  })]).finally(() => signal.removeEventListener('abort', onAbort));
}

async function openWikiCodexTransport(options) {
  const { runtime, signal, dataRoot, onModelRequest, onUsage } = options;
  if (!dataRoot) throw agentError('data_root_required');
  const home = path.resolve(dataRoot, 'agentic', 'wiki-author-codex');
  const work = path.join(home, 'workspace');
  const settings = { runtime, noLocalTools: true, allowQuestions: false, agenticRun: true,
    workspaceContext: { workspaceRoot: work, policy: { writeMode: 'deny', executeMode: 'deny' } } };
  const timeouts = compositionTimeouts(runtime.compositionTimeouts);
  const lifetime = new AbortController();
  const activeSignal = AbortSignal.any([signal, lifetime.signal]);
  let client, gateway, current, closePromise;
  let quiet, overall;
  const failRequest = error => { current?.reject(error); lifetime.abort(error); };
  const clearTimers = () => { clearTimeout(quiet); clearTimeout(overall); };
  function touch() {
    if (!current?.requestStarted) return;
    clearTimeout(quiet);
    quiet = setTimeout(() => failRequest(agentError('idle_timeout')), timeouts.idleTimeoutMs);
  }
  const close = () => closePromise ||= (async () => {
    lifetime.abort(agentError('transport_closed'));
    clearTimers();
    try { await client?.close(); } finally { await gateway?.close(); }
  })();
  try {
    activeSignal.throwIfAborted();
    await fs.mkdir(work, { recursive: true });
    gateway = await openCodexAgenticGateway(runtime, activeSignal, () => {
      const turn = current;
      return diagnostic => {
        if (!turn || current !== turn || activeSignal.aborted || turn.isCompactionRequest) return;
        if (diagnostic.phase === 'upstream_http' && [404, 405, 501].includes(diagnostic.httpStatus)) turn.unsupportedStatus = diagnostic.httpStatus;
        if (['upstream_headers', 'upstream_stream', 'upstream_body'].includes(diagnostic.phase)) {
          turn.connectionFailureCode = llmConnectionFailureCode(diagnostic);
        }
      };
    }, {
      allowedFunctionTools: WIKI_AUTHORING_TOOLS.map(tool => tool.name),
      onModelRequest({ compact }) {
        if (!current || activeSignal.aborted) throw agentError('inactive_turn');
        try { onModelRequest(); } catch (error) { failRequest(error); throw error; }
        clearTimers();
        const turn = current;
        turn.requestStarted = true;
        turn.isCompactionRequest = compact;
        turn.unsupportedStatus = undefined;
        turn.connectionFailureCode = undefined;
        quiet = setTimeout(() => failRequest(agentError('first_response_timeout')), timeouts.firstResponseTimeoutMs);
        overall = setTimeout(() => failRequest(agentError('request_timeout')), timeouts.overallTimeoutMs);
        return () => { if (current === turn) touch(); };
      }
    });
    activeSignal.throwIfAborted();
    const processOptions = codexProcessOptions({ ...settings, runtime: gateway.runtime }, home);
    // The stock native limit can silently shorten a valid dynamic tool result.
    // Bound our serialized windows below this per-thread limit instead.
    processOptions.args.push('-c', `tool_output_token_limit=${toolOutputLimit(runtime.contextWindowTokens)}`);
    for (const feature of ['plugins', 'plugin_discovery_prefetch', 'remote_plugin', 'plugin_sharing', 'skill_mcp_dependency_install', 'skill_search']) {
      processOptions.args.push('-c', `features.${feature}=false`);
    }
    client = createCodexClient(spawnCodexProcess(processOptions), {
      onClose(error) { current?.reject(error); },
      onNotification({ method, params }) {
        const turn = current;
        if (!turn || params?.threadId !== turn.threadId) return;
        if (method === 'turn/started' && params.turn?.id) turn.turnId = params.turn.id;
        if (params.turnId && turn.turnId && params.turnId !== turn.turnId) return;
        if (method === 'thread/tokenUsage/updated' && params.tokenUsage?.last) {
          const { inputTokens, outputTokens, cachedInputTokens, reasoningOutputTokens } = params.tokenUsage.last;
          onUsage({ input_tokens: inputTokens, output_tokens: outputTokens, cached_input_tokens: cachedInputTokens, reasoning_output_tokens: reasoningOutputTokens });
        } else if (method === 'turn/completed') {
          clearTimers();
          turn.resolve(params.turn);
        }
      },
      onRequest(message) {
        const { params } = message;
        const turn = current;
        if (!turn || activeSignal.aborted || turn.compact || params?.threadId !== turn.threadId ||
            !turn.turnId || params.turnId !== turn.turnId || message.method !== 'item/tool/call' ||
            params.namespace || typeof params.callId !== 'string' || !params.callId || turn.calls.has(params.callId)) {
          client.reject(message.id, 'Unsupported Wiki authoring request');
          return;
        }
        turn.calls.add(params.callId);
        // The stream has yielded a complete call. Local validation, tokenization
        // and persistence are not upstream idle time.
        clearTimers();
        void Promise.resolve(turn.onTool(params.tool, params.arguments)).then(result => {
          if (current !== turn || activeSignal.aborted || client.closed) return;
          client.respond(message.id, { success: result.ok, contentItems: [{ type: 'inputText', text: JSON.stringify(result) }] });
        }).catch(turn.reject);
      }
    });
    await abortable(client.request('initialize', { clientInfo: { name: 'privatearchive-wiki', title: 'PrivateArchive Wiki', version: '1.0.0' },
      capabilities: { experimentalApi: true } }), activeSignal);
    client.notify('initialized');
    return {
      async startThread({ resumeId, system, tools }) {
        const values = { model: runtime.model, modelProvider: 'privatearchive', cwd: work, approvalPolicy: 'never', developerInstructions: system,
          config: { ...codexThreadConfig(settings), 'tools.update_plan.enabled': false, default_permissions: processOptions.permissionProfile } };
        const response = await abortable(client.request(resumeId ? 'thread/resume' : 'thread/start', resumeId
          ? { ...values, threadId: resumeId, excludeTurns: true } : { ...values, dynamicTools: tools }), activeSignal);
        if (typeof response?.thread?.id !== 'string' || !response.thread.id) throw agentError('thread_missing');
        return response.thread.id;
      },
      async runTurn({ threadId, input, compact, onTool }) {
        activeSignal.throwIfAborted();
        if (current) throw agentError('turn_running');
        const turn: any = { threadId, compact, onTool, calls: new Set() };
        const done = new Promise<any>((resolve, reject) => { Object.assign(turn, { resolve, reject }); });
        done.catch(() => {});
        current = turn;
        quiet = setTimeout(() => failRequest(agentError('first_response_timeout')), timeouts.firstResponseTimeoutMs);
        try {
          const rpc = client.request(compact ? 'thread/compact/start' : 'turn/start', compact ? { threadId } : { threadId, input: [toolInput(input)] });
          const started = await abortable(Promise.race([rpc, done.then(() => rpc)]), activeSignal);
          turn.turnId ||= started?.turn?.id;
          const ended = await abortable(done, activeSignal);
          if (ended?.status === 'failed' && !compact && turn.connectionFailureCode) {
            throw knowledgeLlmConnectionError(turn.connectionFailureCode);
          }
          if (ended?.status === 'failed' && !compact && turn.unsupportedStatus &&
              !recoveryContextWindow(runtime, ended.error) && !/compact/i.test(ended.error?.message || '')) throw unsupportedProvider();
          return ended;
        } finally {
          current = null;
          clearTimers();
        }
      },
      close
    };
  } catch (error) { await close(); throw error; }
}

async function composeWikisAgent(options) {
  const { body, ir, runtime, signal, checkpoint, budget = { used: 0 } } = options;
  if (!body?.trim() || !ir?.blocks?.length) fail('knowledge_empty_document');
  if (!runtime?.model || !runtime.baseUrl) fail('knowledge_llm_not_configured');
  codexProviderBaseUrl(runtime);
  if (runtime.modelOverrides?.[runtime.model]?.supportsNativeToolCalls === false || runtime.modelMeta?.supportsResponses === false) throw unsupportedProvider();
  const title = boundedText(options.title || '', 600, 'title');
  const instructions = boundedText(options.instructions || '', 2000, 'instructions');
  const system = loadPrompt('wiki/author-agent.system.md');
  const promptVersion = hash(JSON.stringify([5, system, WIKI_AUTHORING_TOOLS]));
  const fingerprint = hash(JSON.stringify([hash(body), title, instructions, options.imageMode, options.sourceFormat, options.extraction,
    promptVersion, runtime.model, runtime.baseUrl, runtime.apiPaths, runtime.modelMeta, runtime.modelOverrides,
    runtime.contextWindowTokens, runtime.token ?? runtime.apiKey]));
  let digest = fingerprint;
  const readCheckpoint = digest => checkpoint?.get(CHECKPOINT_KEY, digest);
  let saved = readCheckpoint(digest);
  const lifetime = new AbortController();
  const runSignal = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  const stopWith = error => lifetime.abort(error);
  const timer = setTimeout(() => stopWith(agentError('run_time_limit')), runLimitMs);
  const usage = [], audit = [];
  let transport, meter, tools;
  let requests = 0, generation = 0, lastRecoveryProgress = '';
  const recoveryCounts = new Map<string, number>();
  const maxRequests = Math.min(LIMITS.calls, Number.isSafeInteger(budget.maxCalls) && budget.maxCalls > 0 ? budget.maxCalls : LIMITS.calls);
  const createTransport = options.createTransport || openWikiCodexTransport;
  const ensureActive = () => { checkAbort(signal); runSignal.throwIfAborted(); };
  function onModelRequest() {
    ensureActive();
    if (requests >= maxRequests) {
      const error = agentError('request_limit');
      stopWith(error);
      throw error;
    }
    requests++;
    budget.used = (budget.used || 0) + 1;
  }
  try {
    ensureActive();
    meter = await createWikiSizeMeter({ runtime, signal: runSignal, tokenizer: options.tokenizer, sizePolicy: saved?.sizePolicy });
    if (saved?.sizePolicy?.tokenizer && meter.observedTokenizer && JSON.stringify(meter.observedTokenizer) !== JSON.stringify(saved.sizePolicy.tokenizer)) {
      await meter.close();
      meter = await createWikiSizeMeter({ runtime, signal: runSignal, tokenizer: options.tokenizer });
      digest = hash(JSON.stringify([fingerprint, meter.sizePolicy.tokenizer]));
      saved = readCheckpoint(digest);
    }
    const profile = resolveOpenAiModelProfile(runtime.model, runtime.modelMeta, runtime.modelOverrides);
    const inputs = { ...runtime, modelProfile: profile };
    const configuredWindow = runtime.contextWindowTokens || meter.contextWindowTokens ||
      (options.createTransport ? 0 : await discoverCodexContextWindow(inputs, runSignal));
    const config = { ...inputs, contextWindowTokens: configuredWindow || profile.limit.context };
    const output = () => Math.min(profile.limit.output || 20000, Math.floor(config.contextWindowTokens / 3));
    const inputBudget = () => Math.min(profile.limit.input || Infinity, config.contextWindowTokens - output());
    const imageAnalysis = options.imageMode !== 'off' && managedImages(body).length && options.analyzeSelectedImages
      ? await abortable(options.analyzeSelectedImages(undefined, runSignal), runSignal) : [];
    ensureActive();
    tools = createWikiAuthoringTools({ body, ir, title, imageAnalysis, meter, signal: runSignal,
      state: saved, maxReadBytes: () => Math.max(256, Math.min(12000, Math.floor(inputBudget() / 5))),
      maxToolBytes: () => toolOutputLimit(config.contextWindowTokens) - 128,
      persist: value => { ensureActive(); checkpoint?.put(CHECKPOINT_KEY, digest, value); }, onProgress: options.onWikiCompleted,
      onStalled: (code, details) => { if (code !== 'knowledge_wiki_agent_size_unverified') stopWith(Object.assign(agentError('no_progress', code), { details })); } });
    tools.reportProgress();
    const pausedSize = 'knowledge_wiki_agent_size_unverified';
    const result = (finished, pauseReason?) => ({ compositionVersion: 5, mode: 'llm', model: runtime.model, promptVersion,
      items: tools.state.completed, imageAnalysis, excludedSources: [], usage, audit, sizePolicy: meter.sizePolicy,
      documentContext: { title }, warnings: [], maxWikiTokens: meter.sizePolicy.maxTokens, finished, ...(pauseReason ? { pauseReason } : {}) });
    if (tools.state.finished) return result(true);

    const open = async () => {
      const next = Promise.resolve(createTransport({ runtime: config, signal: runSignal, dataRoot: options.dataRoot,
        onModelRequest, onUsage: value => { if (!runSignal.aborted && usage.length < LIMITS.calls) usage.push(value); } }));
      try { transport = await abortable(next, runSignal); }
      catch (error) { if (runSignal.aborted) void next.then(value => value?.close()).catch(() => {}); throw error; }
    };
    const connect = async (resumeId?) => {
      ensureActive();
      let threadId;
      if (resumeId) {
        try { threadId = await abortable(transport.startThread({ resumeId, system, tools: WIKI_AUTHORING_TOOLS }), runSignal); }
        catch { ensureActive(); }
      }
      threadId ||= await abortable(transport.startThread({ system, tools: WIKI_AUTHORING_TOOLS }), runSignal);
      if (!threadId) throw agentError('thread_missing');
      tools.setThread(threadId);
    };
    const initialInput = async (correction?) => {
      const progress = tools.resumeInfo();
      const inputTokens = inputBudget();
      const input: any = { instructions, sizePolicy: { targetTokens: meter.sizePolicy.targetTokens, maxTokens: meter.sizePolicy.maxTokens },
        modelOutputTokens: output(), progress, source: tools.sourceHeader(), ...(correction ? { correction } : {}) };
      async function fits(firstRead?) {
        const payload = JSON.stringify({ ...input, source: { ...input.source, ...(firstRead ? { firstRead } : {}) } });
        const messages = [{ role: 'system', content: system }, { role: 'user', content: payload }];
        const measured = await meter.countInput(messages);
        return (measured ?? Buffer.byteLength(JSON.stringify(messages))) + 1800 <= inputTokens;
      }
      while (input.source.headings.length && !await fits()) input.source.headings.length = Math.floor(input.source.headings.length / 2);
      // Favor including the complete source when it fits. Keep any offline
      // UTF-8 fallback conservative, including boundary and tool overhead.
      const wholeBytes = Buffer.byteLength(body.slice(progress.writtenThrough));
      if (wholeBytes <= Math.max(24000, inputTokens * 8)) {
        const firstRead = tools.initialSource(Math.max(4, wholeBytes), Math.max(4096, inputTokens * 4));
        if (await fits(firstRead)) input.source.firstRead = firstRead;
      }
      for (let bytes = Math.min(12000, Math.floor(inputTokens / 4)); !input.source.firstRead && bytes >= 128; bytes = Math.floor(bytes / 2)) {
        const firstRead = tools.initialSource(bytes, Math.max(4096, inputTokens * 2));
        if (await fits(firstRead)) input.source.firstRead = firstRead;
      }
      if (input.source.firstRead) tools.noteRead(input.source.firstRead);
      else if (!await fits()) throw agentError('input_budget');
      ensureActive();
      return input;
    };
    let stopForSize = false;
    async function run(input?, compact = false) {
      ensureActive();
      if (requests >= maxRequests) throw agentError('request_limit');
      const epoch = ++generation;
      const turn = Promise.resolve(transport.runTurn({ threadId: tools.state.threadId, input, compact,
        onTool: async (name, args) => {
          ensureActive();
          if (epoch !== generation || compact) return { ok: false, error: 'knowledge_wiki_agent_inactive' };
          const value = await tools.execute(name, args, () => {
            ensureActive();
            if (epoch !== generation) throw agentError('inactive_turn');
          });
          if (name === 'finish_wikis' && value.error === pausedSize) stopForSize = true;
          return value;
        } }));
      try { return await abortable(turn, runSignal); }
      finally { generation++; }
    }

    async function restartThread(contextWindow?) {
      await transport?.close();
      transport = null;
      if (contextWindow && contextWindow < config.contextWindowTokens) config.contextWindowTokens = contextWindow;
      await open();
      await connect();
    }
    function chargeRecovery(reason) {
      const progress = tools.progressKey();
      if (progress !== lastRecoveryProgress) recoveryCounts.clear();
      lastRecoveryProgress = progress;
      const recoveries = (recoveryCounts.get(reason) || 0) + 1;
      recoveryCounts.set(reason, recoveries);
      if (recoveries > 2) throw agentError(reason);
      audit.push({ stage: 'writing', reason, request: requests, processedElements: tools.state.writtenThrough });
      return recoveries;
    }

    await open();
    await connect(saved?.threadId || undefined);
    options.onActivity?.({ type: 'note', phase: 'Wiki 작성', content: '원문 순서에 따라 Wiki 초안을 작성합니다.' });
    let correction;
    for (;;) {
      let turn;
      try { turn = await run(await initialInput(correction)); }
      catch (error) {
        checkAbort(signal);
        if (tools.state.finished) return result(true);
        if (stopForSize) return result(false, pausedSize);
        ensureActive();
        if (!String(error?.message).startsWith('codex_process_exit:') && error?.message !== 'codex_stdout_closed') throw error;
        chargeRecovery('transport_disconnected');
        await restartThread();
        correction = 'Resume from the supplied durable checkpoint.';
        continue;
      }
      checkAbort(signal);
      if (tools.state.finished) return result(true);
      if (stopForSize) return result(false, pausedSize);
      ensureActive();
      const recoveryWindow = turn?.status === 'failed' ? recoveryContextWindow(config, turn.error) : 0;
      if (turn?.status === 'failed' && (recoveryWindow || /compact|context.length|context.window/i.test(turn.error?.message || ''))) {
        if (chargeRecovery('context_recovery') === 1) {
          let compacted;
          try { compacted = await run(undefined, true); }
          catch (error) { ensureActive(); }
          if (compacted?.status !== 'completed') await restartThread(recoveryWindow);
        } else await restartThread(recoveryWindow);
        correction = 'Continue at progress.nextCursor and the next sequence. Keep existing drafts and append to the active draft if present.';
      } else if (turn?.status === 'failed') {
        const message = String(turn.error?.message || '');
        if (/not support.{0,40}(?:function|tool|responses)|(?:function|tool|responses).{0,40}not support|(?:error|status) 404/i.test(message)) throw unsupportedProvider();
        throw agentError('turn_failed');
      } else {
        chargeRecovery('incomplete');
        correction = 'Authoring is incomplete. Read and assign all source, finalize the active Wiki, then call finish_wikis.';
      }
    }
  } catch (error) {
    checkAbort(signal);
    if (runSignal.aborted) throw runSignal.reason;
    throw error;
  } finally {
    tools?.stop();
    clearTimeout(timer);
    try { await transport?.close(); } finally { await meter?.close(); }
  }
}

module.exports = { composeWikisAgent, openWikiCodexTransport };
