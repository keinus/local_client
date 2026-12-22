const fs = require('node:fs');
const path = require('node:path');
const { codexProcessOptions } = require('./agentic/codexConfig');
const { createCodexClient } = require('./agentic/codexClient');
const { spawnCodexProcess, withCodexStartupLock } = require('./agentic/codexProcess');
const { userInput } = require('./agentic/codexRunService');
const { createAbortError, installUpstreamLlmTransport } = require('./upstreamLlmClient');
const { safeDiagnosticValue } = require('./errorDiagnostics');
const { openCodexGenerationGateway } = require('./codexResponsesGateway');
const { createCodexRuntimePool, codexRuntimeKey } = require('./agentic/codexRuntimePool');

const active = new Set<any>();
let shuttingDown = false;
let runtimePool = createCodexRuntimePool();

function inputItems(messages) {
  return messages.flatMap((message) => {
    if (message.role === 'tool') {
      return [{ type: 'function_call_output', call_id: message.tool_call_id, output: String(message.content || '') }];
    }
    if (!['user', 'assistant'].includes(message.role)) return [];
    if (message.role === 'assistant' && message.responsesItems?.length) return message.responsesItems;
    const content = userInput(message.content).flatMap((part) => {
      if (part.type === 'text') return [{ type: message.role === 'assistant' ? 'output_text' : 'input_text', text: part.text }];
      if (message.role === 'user') return [{ type: 'input_image', image_url: part.url, detail: 'auto' }];
      return [];
    });
    const items: any[] = content.length ? [{ type: 'message', role: message.role, content }] : [];
    for (const call of message.tool_calls || []) {
      items.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments });
    }
    return items;
  });
}

function promptText(messages, roles) {
  return messages.filter((message) => roles.includes(message.role))
    .flatMap((message) => userInput(message.content)).filter((part) => part.type === 'text')
    .map((part) => part.text).join('\n\n');
}

function providerError(error, token) {
  const info = error?.codexErrorInfo;
  const code = typeof info === 'string' ? info : Object.keys(info || {})[0] || 'codex_turn_failed';
  const status = info?.[code]?.httpStatusCode
    || ({ contextWindowExceeded: 413, unauthorized: 401, badRequest: 400, modelNotFound: 404,
      rateLimitExceeded: 429, usageLimitExceeded: 429, serverOverloaded: 503 })[code] || 502;
  let message = String(error?.message || 'Codex generation failed');
  if (token) message = message.replaceAll(token, '[redacted]');
  const errorText = String(safeDiagnosticValue(message, { maxChars: 1000 }));
  return { status, ok: false, errorText, payload: { error: { code, message: errorText } },
    content: '', reasoningContent: '', finishReason: '', usage: null };
}

async function generateWithCodex(dataRoot, options) {
  if (shuttingDown) throw createAbortError('application_shutdown');
  const { runtime, body } = options.generation || {};
  const messages = body?.messages || [];
  if (!runtime || !Array.isArray(messages) || !messages.length) throw new Error('codex_generation_messages_required');
  if (body.n != null && body.n !== 1) throw new Error('unsupported_codex_generation_parameter:n');
  const home = path.join(path.resolve(dataRoot), 'codex', 'generation');
  const cwd = path.join(home, 'workspace');
  fs.mkdirSync(cwd, { recursive: true });
  const externalSignal = options.signal;
  const controller = new AbortController();
  let client, lease, resolveTurn, rejectTurn, idleTimer, firstTimer, overallTimer, setupTask;
  let turnFinished = false;
  let setupFinished = false;
  let interruption: Promise<void> | undefined;
  let removeCloseListener = () => {};
  let threadId = '', turnId = '', content = '', reasoningContent = '', usage = null, firstOutput = false;
  let finishReason = 'stop';
  const streamedItems = new Set<string>();
  const toolCalls: any[] = [];
  const responses = new Map();
  const completed = new Promise<any>((resolve, reject) => { resolveTurn = resolve; rejectTurn = reject; });
  completed.catch(() => {});
  let settleTurn;
  const settledTurn = new Promise<void>(resolve => { settleTurn = resolve; });
  const interrupt = () => {
    if (!client || !threadId || !turnId || turnFinished || interruption) return;
    const timeoutMs = 2000;
    let timer: NodeJS.Timeout;
    const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); });
    // The interrupt reply can arrive before the turn has finished.
    interruption = Promise.race([
      client.request('turn/interrupt', { threadId, turnId }, timeoutMs).then(() => settledTurn),
      deadline
    ]).catch(() => {}).finally(() => clearTimeout(timer));
  };
  const abort = (reason, timeoutMs = 0) => {
    const error = createAbortError(reason, timeoutMs);
    controller.abort(error);
    rejectTurn(error);
    interrupt();
  };
  const cancel = () => abort(externalSignal?.reason || 'aborted');
  let finishCleanup;
  const closed = new Promise<void>(resolve => { finishCleanup = resolve; });
  const entry = { abort, closed };
  const idleMs = options.idleTimeoutMs || 60000;
  const overallMs = options.overallTimeoutMs || Math.max(idleMs * 2, 30 * 60 * 1000);
  const activity = (output = false) => {
    if (output && !firstOutput) { firstOutput = true; clearTimeout(firstTimer); }
    if (firstOutput || !options.firstResponseTimeoutMs) {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => abort(options.timeoutCode || 'llm_request_timeout', idleMs), idleMs);
    }
    options.onActivity?.();
  };
  const emit = (delta, event: any = {}, reason = null) => {
    const payload = { object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta, finish_reason: reason }] };
    options.onEvent?.({ payload, data: JSON.stringify(payload), contentDelta: '', reasoningDelta: '', ...event });
  };
  const appendText = (id, text) => {
    if (!text) return;
    activity(true);
    content += text;
    streamedItems.add(id);
    emit({ content: text }, { contentDelta: text });
  };
  const handlers = {
    onNotification(message) {
      const { method, params = {} } = message;
      if (params.threadId && params.threadId !== threadId) return;
      if (params.turnId && turnId && params.turnId !== turnId) return;
      if (method === 'turn/started') {
        turnId = params.turn?.id || turnId;
        if (controller.signal.aborted) interrupt();
      }
      else if (method === 'turn/completed') {
        turnFinished = true;
        settleTurn();
        resolveTurn(params.turn);
      }
      else if (method === 'item/agentMessage/delta') appendText(params.itemId, params.delta);
      else if (method === 'item/completed' && params.item?.type === 'agentMessage' && !streamedItems.has(params.item.id)) {
        appendText(params.item.id, params.item.text);
      } else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
        const delta = String(params.delta || '');
        activity(true);
        reasoningContent += delta;
        emit({ reasoning_content: delta }, { reasoningDelta: delta });
      } else if (method === 'thread/tokenUsage/updated') {
        const value = params.tokenUsage?.last;
        if (value) usage = { prompt_tokens: value.inputTokens, completion_tokens: value.outputTokens, total_tokens: value.totalTokens };
      }
    },
    onRequest(message) {
      const params = message.params || {};
      if (message.method !== 'item/tool/call' || params.threadId !== threadId || params.turnId !== turnId
        || !params.callId || !responses.has(params.tool)) return client.reject(message.id);
      if (toolCalls.some((call) => call.id === params.callId)) return client.reject(message.id, 'Duplicate tool call');
      activity(true);
      finishReason = 'tool_calls';
      const call = { id: params.callId, type: 'function',
        function: { name: params.tool, arguments: JSON.stringify(params.arguments || {}) } };
      toolCalls.push(call);
      emit({ tool_calls: [{ index: toolCalls.length - 1, ...call }] });
      // This surface returns calls to its caller. It does not run them.
      void client.request('turn/interrupt', { threadId, turnId }, 2000).catch(rejectTurn);
      client.respond(message.id, { success: false, contentItems: [] });
    }
  };

  try {
    if (externalSignal?.aborted) throw createAbortError(externalSignal.reason);
    active.add(entry);
    externalSignal?.addEventListener('abort', cancel, { once: true });
    overallTimer = setTimeout(() => abort(options.overallTimeoutCode || 'llm_request_overall_timeout', overallMs), overallMs);
    if (options.firstResponseTimeoutMs) firstTimer = setTimeout(() => abort(
      options.firstResponseTimeoutCode || 'llm_request_first_response_timeout', options.firstResponseTimeoutMs), options.firstResponseTimeoutMs);
    activity();
    const selectedRuntime = { ...runtime, model: body.model || runtime.model };
    const workspaceMemoryGeneration = options.workspaceMemoryGeneration === true;
    const processSettings = { runtime: selectedRuntime, noLocalTools: true, allowQuestions: false,
      workspaceMemoryGeneration,
      workspaceContext: { workspaceRoot: cwd, policy: { writeMode: 'deny', executeMode: 'deny' } }
    };
    const processOptions = codexProcessOptions(processSettings, home);
    const acquire = (retryStartup: boolean) => runtimePool.acquire({
      key: codexRuntimeKey({ processOptions, runtime: selectedRuntime, maxTokens: body.max_completion_tokens ?? body.max_tokens,
        temperature: body.temperature, topP: body.top_p, workspaceMemoryGeneration }), handlers, signal: controller.signal,
      start: (callbacks, lifetime) => withCodexStartupLock(home, async () => {
        let nativeClient, gateway;
        let retryDb: string | undefined;
        const stop = () => { void nativeClient?.close().catch(() => {}); };
        lifetime.addEventListener('abort', stop, { once: true });
        const close = async () => {
          lifetime.removeEventListener('abort', stop);
          try { await nativeClient?.close(); } finally {
            await gateway?.close();
            if (retryDb) await fs.promises.rm(retryDb, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
          }
        };
        try {
          lifetime.throwIfAborted();
          gateway = await openCodexGenerationGateway(selectedRuntime, body, lifetime, workspaceMemoryGeneration);
          lifetime.throwIfAborted();
          const launchOptions = codexProcessOptions({
            ...processSettings, runtime: gateway?.runtime || selectedRuntime
          }, home);
          // An inaccessible state DB can terminate app-server before initialize.
          // Ephemeral Chat threads can use a clean DB without changing CODEX_HOME.
          if (retryStartup) {
            retryDb = fs.mkdtempSync(path.join(home, 'retry-db-'));
            launchOptions.args.push('-c', 'sqlite_home=' + JSON.stringify(retryDb));
          }
          nativeClient = createCodexClient(spawnCodexProcess(launchOptions), callbacks);
          lifetime.throwIfAborted();
          await nativeClient.request('initialize', { clientInfo: { name: 'privatearchive_generation', version: '1' },
            capabilities: { experimentalApi: true } });
          nativeClient.notify('initialized');
          lifetime.throwIfAborted();
          return { client: nativeClient, runtime: selectedRuntime, close };
        } catch (error) { await close(); throw error; }
      })
    });
    const latest = messages.at(-1);
    const finalUser = latest?.role === 'user';
    const prepareThread = async (retryStartup: boolean) => {
      lease = await acquire(retryStartup);
      client = lease.client;
      controller.signal.throwIfAborted();
      const functions = (body.tool_choice === 'none' ? [] : body.tools || []).filter((value) => value.type === 'function');
      const dynamicTools = functions.map(({ function: fn }) => {
        responses.set(fn.name, true);
        return { type: 'function', name: fn.name, description: fn.description || '', inputSchema: fn.parameters || { type: 'object' } };
      });
      const objectPrompt = body.response_format?.type === 'json_object' ? 'Return a valid JSON object.' : '';
      const toolPrompt = typeof body.tool_choice === 'object' ? 'Call ' + body.tool_choice.function?.name + '.'
        : body.tool_choice === 'required' ? 'Call one of the available functions.' : '';
      const started = await client.request('thread/start', {
        model: body.model || runtime.model, modelProvider: 'privatearchive', cwd,
        ephemeral: true, approvalPolicy: 'never', config: { mcp_servers: {} },
        baseInstructions: promptText(messages, ['system']) || 'Respond directly to the conversation.',
        developerInstructions: [promptText(messages, ['developer']), objectPrompt, toolPrompt].filter(Boolean).join('\n\n'),
        ...(dynamicTools.length ? { dynamicTools } : {})
      });
      threadId = String(started.thread?.id || '');
      if (!threadId) throw new Error('codex_thread_id_missing');
      lease.bindThread(threadId);
      controller.signal.throwIfAborted();
      const history = inputItems(finalUser ? messages.slice(0, -1) : messages);
      if (history.length) await client.request('thread/inject_items', { threadId, items: history });
      controller.signal.throwIfAborted();
    };
    const setup = async () => {
      // Only ephemeral thread setup is safe to replay. turn/start may reach the provider even if its reply is lost.
      for (let attempt = 0; ; attempt++) {
        try {
          await prepareThread(attempt > 0 && !client);
          break;
        } catch (error) {
          controller.signal.throwIfAborted();
          if (attempt || !/^codex_(stdout_closed$|stdin_closed$|process_exit:|runtime_closed$)/.test(error.message)) throw error;
          await lease?.close();
          await lease?.release();
          lease = undefined;
          threadId = '';
        }
      }
      removeCloseListener = client.onClose(error => {
        settleTurn();
        rejectTurn(error);
      });
      controller.signal.throwIfAborted();
      const input = finalUser ? userInput(latest.content) : [{ type: 'text', text: 'Continue the conversation.', text_elements: [] }];
      if (!input.length) throw new Error('codex_generation_prompt_required');
      const effort = body.reasoning_effort || body.reasoning?.effort;
      const schema = body.response_format?.json_schema?.schema;
      const turn = await client.request('turn/start', { threadId, input,
        ...(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'ultra'].includes(effort) ? { effort } : {}),
        ...(schema ? { outputSchema: schema } : {})
      });
      turnId = turn.turn?.id || turnId;
      setupFinished = true;
      if (controller.signal.aborted) interrupt();
    };
    setupTask = setup();
    await Promise.race([setupTask, completed]);
    const turn = await completed;
    if (externalSignal?.aborted) throw createAbortError(externalSignal.reason);
    if (turn?.status !== 'completed' && finishReason !== 'tool_calls') {
      if (turn?.status === 'interrupted') throw createAbortError('codex_generation_interrupted');
      const incomplete = /^Incomplete response returned, reason: (max_output_tokens|content_filter)\.?$/i.exec(turn?.error?.message || '');
      if (!incomplete) return providerError(turn?.error, runtime.token);
      finishReason = incomplete[1].toLowerCase() === 'max_output_tokens' ? 'length' : 'content_filter';
    }
    emit({}, { finishReason }, finishReason);
    options.onEvent?.({ done: true });
    return { status: 200, ok: true, content, reasoningContent, finishReason, toolCalls, usage, doneSeen: true,
      transportMode: 'sse', errorText: '', payload: { model: body.model } };
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    throw error;
  } finally {
    externalSignal?.removeEventListener('abort', cancel);
    for (const timer of [idleTimer, firstTimer, overallTimer]) clearTimeout(timer);
    try {
      await interruption;
      if (controller.signal.aborted && !setupFinished) await lease?.close();
      await setupTask?.catch(() => {});
      if (lease) {
        await interruption;
        removeCloseListener();
        if (!turnFinished || client.closed) await lease.close();
        else {
          try {
            await client.request('thread/unsubscribe', { threadId });
            lease.forgetThread(threadId);
          } catch { await lease.close(); }
        }
        await lease.release();
      }
    } finally {
      active.delete(entry);
      finishCleanup();
    }
  }
}

function installCodexGeneration(dataRoot) {
  shuttingDown = false;
  if (runtimePool.closed) runtimePool = createCodexRuntimePool();
  installUpstreamLlmTransport((options) => generateWithCodex(dataRoot, options));
}

async function shutdownCodexGeneration() {
  shuttingDown = true;
  const running = [...active];
  for (const entry of running) entry.abort('application_shutdown');
  await Promise.allSettled(running.map((entry) => entry.closed));
  await runtimePool.shutdown();
}

module.exports = { installCodexGeneration, shutdownCodexGeneration };
