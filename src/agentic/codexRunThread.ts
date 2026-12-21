const fs = require('node:fs');
const path = require('node:path');
const { codexProcessOptions, codexThreadConfig } = require('./codexConfig');
const { prepareCrowbettMcp } = require('./crowbettMcp');
const { codexRuntimeKey } = require('./codexRuntimePool');
const { spawnCodexProcess, withCodexStartupLock } = require('./codexProcess');
const { createCodexClient } = require('./codexClient');
const { discoverCodexContextWindow, writeCodexContextCatalog } = require('./codexContext');
const { openCodexAgenticGateway } = require('../codexResponsesGateway');
const { userInput, textInput } = require('./codexRunInput');

async function prepareThreadConnection({ codexHome, workspaceSession, clearGoal, runtime, scopedOptions, skillRoots, remote, localCwd,
  approvalPolicy, dependencies, signal }) {
  // A pooled process keeps its startup catalog even when the server reloads the same model.
  if (!dependencies.createClient && !clearGoal && !runtime.contextWindowTokens) {
    runtime = { ...runtime, contextWindowTokens: await discoverCodexContextWindow(runtime, signal) };
  }
  const processSettings = { ...scopedOptions, runtime, skillRoots, agenticRun: true, workspaceSession: Boolean(workspaceSession), ...(remote ? {
    allowGoals: true, workspaceContext: { ...scopedOptions.workspaceContext, workspaceRoot: localCwd }
  } : {}) };
  const processOptions = codexProcessOptions(processSettings, codexHome);
  const workspaceCrowbett = clearGoal ? null : await prepareCrowbettMcp(scopedOptions, signal).catch(error => {
    if (signal?.aborted) throw error;
    scopedOptions.onLog?.(`agentic_crowbett_index_failed:${error.code || error.message}`);
    return null;
  });
  const threadConfig = codexThreadConfig(scopedOptions, workspaceCrowbett);
  const packagePath = [path.join(__dirname, '../../../package.json'), path.join(__dirname, '../../package.json')].find((file) => fs.existsSync(file));
  const key = codexRuntimeKey({ processOptions, runtime, threadConfig, approvalPolicy, localCwd, skillRoots, experimentalApi: true })
    + (clearGoal ? ':goal-clear' : '');
  const start = (callbacks, lifetime) => withCodexStartupLock(codexHome, async () => {
    let nativeClient, gateway, catalog;
    const stop = () => { void nativeClient?.close().catch(() => {}); };
    lifetime.addEventListener('abort', stop, { once: true });
    const close = async () => {
      lifetime.removeEventListener('abort', stop);
      try { await nativeClient?.close(); } finally {
        await Promise.all([gateway?.close(), catalog && fs.promises.rm(catalog, { force: true })]);
      }
    };
    try {
      lifetime.throwIfAborted();
      if (!dependencies.createClient && !clearGoal) {
        gateway = await openCodexAgenticGateway(runtime, lifetime, callbacks.getProviderDiagnosticReporter,
          { getWorkspaceMemoryReference: callbacks.getWorkspaceMemoryReference, getNetworkRecovery: callbacks.getNetworkRecovery });
      }
      const actualOptions = codexProcessOptions({ ...processSettings, runtime: gateway?.runtime || runtime }, codexHome);
      if (gateway) {
        catalog = await writeCodexContextCatalog(codexHome, runtime);
        if (catalog) actualOptions.args.push('-c', 'model_catalog_json=' + JSON.stringify(catalog));
      }
      nativeClient = dependencies.createClient ? await dependencies.createClient(actualOptions, callbacks)
        : createCodexClient(spawnCodexProcess(actualOptions), callbacks);
      lifetime.throwIfAborted();
      await nativeClient.request('initialize', {
        clientInfo: { name: 'privatearchive', title: 'PrivateArchive', version: require(packagePath).version },
        capabilities: { experimentalApi: true }
      });
      nativeClient.notify('initialized');
      if (actualOptions.requiresWindowsSandbox) await require('./codexWindowsSandbox').requireCodexWindowsSandbox(nativeClient);
      if (skillRoots.length) await nativeClient.request('skills/extraRoots/set', { extraRoots: skillRoots });
      lifetime.throwIfAborted();
      return { client: nativeClient, runtime, close };
    } catch (error) { await close(); throw error; }
  });
  return { key, start, threadConfig, permissionProfile: processOptions.permissionProfile };
}

async function readFirstTurnHistory(firstTurn, lease, signal, checkAbort) {
  // Read before resume: the pinned server can read persisted turns while the thread is unloaded.
  let oldThreadMissing = false;
  const remaining = Math.min(30000, (firstTurn.deadline ?? Infinity) - Date.now());
  if (remaining > 0) {
    const closeOnAbort = () => { void lease.close().catch(() => {}); };
    signal.addEventListener('abort', closeOnAbort, { once: true });
    try {
      const history = await lease.client.request('thread/read', { threadId: firstTurn.threadId, includeTurns: true }, remaining);
      if (Array.isArray(history?.thread?.turns)) firstTurn.state = history.thread.turns.length ? 'accepted' : 'pending';
    } catch (error) {
      oldThreadMissing = error.code === -32600 && error.message === `thread not loaded: ${firstTurn.threadId}`;
    }
    finally { signal.removeEventListener('abort', closeOnAbort); }
    checkAbort();
  }
  return oldThreadMissing;
}

async function resumeOrStartThread({ run, lease, workspaceSession, resumeId, threadParams, dynamicTools, firstTurn, oldThreadMissing, checkAbort, conversation }) {
  const { messages, latestIndex, input, hasPriorAnswer } = conversation;
  const client = lease.client;
  const includeTurns = firstTurn.state === 'uncertain' && resumeId === firstTurn.threadId;
  let thread;
  if (resumeId) {
    try {
      thread = await client.request('thread/resume', { ...threadParams, threadId: resumeId, excludeTurns: !includeTurns,
        ...(workspaceSession?.rolloutPath ? { path: workspaceSession.rolloutPath } : {}) });
    }
    catch (error) {
      checkAbort();
      if (error.code !== -32600 || error.message !== `no rollout found for thread id ${resumeId}`) throw error;
      // A crash before a rollout exists leaves no native history to resume on this user retry.
      if (firstTurn.state === 'uncertain' && oldThreadMissing && resumeId === firstTurn.threadId) {
        firstTurn.state = hasPriorAnswer() ? 'accepted' : 'pending';
      } else if (firstTurn.state !== 'pending') throw error;
    }
  }
  if (includeTurns && Array.isArray(thread?.thread?.turns)) firstTurn.state = thread.thread.turns.length ? 'accepted' : 'pending';
  if (!thread) {
    thread = await client.request('thread/start', { ...threadParams,
      ...(workspaceSession ? { historyMode: 'legacy' } : {}), ...(dynamicTools.length ? { dynamicTools } : {}) });
    conversation.freshNativeThread = true;
    if (!conversation.importedHistory && latestIndex > 0) {
      const history = messages.slice(0, latestIndex).map(row => ({ role: row.role,
        content: userInput(row.content).filter(part => part.type === 'text').map(part => part.text).join('\n') }));
      input.unshift(textInput(JSON.stringify({ previous_conversation: history })));
      conversation.importedHistory = true;
    }
  }
  run.threadId = String(thread.thread?.id || '');
  workspaceSession?.setRolloutPath(thread.thread?.path);
  if (run.threadId) lease.bindThread(run.threadId);
}

function createCodexTurnRunner({ run, session, firstTurn, input, signal, lifecycle, checkAbort, interrupt }) {
  return async (method, params, goalUpdate: any = null) => {
    checkAbort();
    run.compacting = method === 'thread/compact/start';
    run.steerTurnId = '';
    const turn = await lifecycle.run(async () => {
      const revision = run.turnRevision;
      run.turnRunning = true;
      const sendingFirst = !run.compacting && firstTurn.state === 'pending';
      if (method === 'turn/start') session.submitReply();
      if (sendingFirst) {
        firstTurn.state = 'uncertain';
        firstTurn.threadId = run.threadId;
        session.persist();
        await firstTurn.writes;
        if (signal.aborted) {
          firstTurn.state = 'pending';
          session.persist();
          checkAbort();
        }
        if (firstTurn.unavailable && firstTurn.reference && input.at(-1)?.text === firstTurn.reference.text) {
          input.pop();
          firstTurn.clearReference();
        }
      }
      let started;
      // A new turn (including compaction) can complete before its start RPC returns.
      run.turnId = '';
      try { started = await run.client.request(method, { threadId: run.threadId, ...params }); }
      catch (error) {
        // JSON-RPC invalid request/method/params is a rejection. Transport loss leaves acceptance uncertain.
        if (sendingFirst && firstTurn.state === 'uncertain' && [-32600, -32601, -32602].includes(error.code)) {
          firstTurn.state = 'pending';
          session.persist();
        }
        throw error;
      }
      if (run.turnRevision === revision) run.turnId = String(started?.turn?.id || run.turnId);
      if (method !== 'thread/compact/start') {
        if (started?.turn?.id) firstTurn.state = 'accepted';
        if (method === 'turn/start') {
          if (run.turnRunning) run.steerTurnId = run.turnId;
          session.acceptReply();
        }
        session.persist();
      }
      if (signal.aborted) interrupt();
      checkAbort();
      // Keep normal user input (including images, RAG and imported history)
      // on the turn. The persisted goal contains only the user's objective.
      if (goalUpdate) return await lifecycle.setGoal(() => run.client.request('thread/goal/set', { threadId: run.threadId, ...goalUpdate }));
      return started;
    });
    checkAbort();
    return turn;
  };
}

module.exports = { createCodexTurnRunner, prepareThreadConnection, readFirstTurnHistory, resumeOrStartThread };
