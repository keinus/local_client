const fs = require('node:fs');
const path = require('node:path');
const { createCodexClient } = require('./codexClient');
const { spawnCodexProcess, withCodexStartupLock } = require('./codexProcess');
const { codexSessionPaths, readCodexSession, saveCodexSession } = require('./codexSessionStore');
const { createCodexEventProjection } = require('./codexEvents');
const { registerCodexApproval, requestCodexSshApproval, expireCodexApprovals } = require('./codexApprovals');
const { createCodexSshTools } = require('./codexSshTools');
const { isAgenticRagEnabled } = require('./agenticConfig');
const { resolveRagDocTopK } = require('../ragOptions');
const { codexProcessOptions, codexThreadConfig } = require('./codexConfig');
const { discoverCodexContextWindow, recoveryContextWindow } = require('./codexContext');
const { openCodexAgenticGateway } = require('../codexResponsesGateway');
const { isPathAllowedByPolicy, normalizeWorkspacePolicy } = require('./workspacePolicy');
const { recordToolExecutionEvent } = require('./executionLog');
const { selectAgenticCommandMcpServer } = require('./slashCommand');

const active = new Map<string, any>();
const localOs = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }[process.platform] || process.platform;
const localExecutionInstructions = `The local OS is ${localOs}. The default command shell is the <shell> reported in <environment_context>. Use that shell's syntax.`
  + (process.platform === 'win32' ? ' On Windows, Codex defaults to PowerShell.' : '');

function abortError(reason = 'agentic_run_cancelled') {
  const error: any = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

function textInput(text) { return { type: 'text', text: String(text), text_elements: [] }; }

function userInput(content): any[] {
  if (typeof content === 'string') return [textInput(content)];
  return (Array.isArray(content) ? content : []).flatMap<any>((part) => {
    if (['text', 'input_text'].includes(part?.type)) return [textInput(part.text || '')];
    if (['image_url', 'input_image'].includes(part?.type)) {
      const url = part.image_url?.url || part.image_url || part.url;
      if (typeof url === 'string') return [{ type: 'image', url }];
    }
    return [];
  });
}

function createCodexRunService(dependencies: any = {}) {
  return {
    async execute(options: any = {}) {
      const paths = codexSessionPaths(options);
      const activeKey = `${paths.home}:${paths.key}`;
      if (active.has(activeKey)) throw new Error('codex_thread_already_running');
      if (options.signal?.aborted) throw abortError(options.signal.reason);
      const controller = new AbortController();
      const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
      const context = options.workspaceContext || {};
      const policy = normalizeWorkspacePolicy(context.policy);
      const confirmExecution = options.agenticConfig?.approvals?.executionMode === 'manual';
      const runId = options.runId || options.sessionId || '';
      const approvalOwner = {};
      const events = [];
      const emit = (event) => {
        const row = { at: new Date().toISOString(), ...event };
        events.push(row);
        (dependencies.recordEvent || recordToolExecutionEvent)({ dataRoot: options.dataRoot, runId, workspaceId: context.workspaceId }, row);
        options.onEvent?.(row);
      };
      const projection = createCodexEventProjection(emit, context);
      let client;
      let gateway;
      let threadId = '';
      let turnId = '';
      let inputHandoff = '';
      let resolveTurn;
      let rejectTurn;
      let removeCloseListener = () => {};
      const checkAbort = () => { if (signal.aborted) throw abortError(signal.reason); };
      const interrupt = () => {
        rejectTurn?.(abortError(signal.reason));
        if (client && threadId && turnId) void client.request('turn/interrupt', { threadId, turnId }, 3000).catch(() => {});
        else if (client) void client.close();
      };
      signal.addEventListener('abort', interrupt, { once: true });
      active.set(activeKey, { controller, close: () => client?.close() });
      try {
        fs.mkdirSync(paths.home, { recursive: true });
        const command = options.agenticCommand || {};
        const mcp = options.agenticConfig?.mcp;
        const scope = selectAgenticCommandMcpServer(command, mcp?.enabled ? (mcp.servers || []).filter((server) => server.enabled) : []);
        if (scope.restricted && !scope.server) throw new Error('agentic_command_mcp_server_unavailable');
        const scopedOptions = scope.restricted ? { ...options, agenticConfig: { ...options.agenticConfig,
          mcp: { ...mcp, servers: [scope.server] } } } : options;
        const saved = readCodexSession(paths.file);
        const messages = (options.messages || []).filter((row) => ['user', 'assistant'].includes(row.role));
        const latest = [...messages].reverse().find((row) => row.role === 'user');
        if (!latest) throw new Error('prompt_required');
        const input = userInput(latest.content);
        if (!input.length) throw new Error('prompt_required');
        const remote = context.kind === 'ssh';
        const sshTools = remote ? createCodexSshTools(context, signal, confirmExecution) : null;
        const localCwd = remote ? path.join(paths.home, 'ssh-workspaces', paths.key) : context.workspaceRoot || paths.home;
        if (remote) {
          await context.backend.ensureReady(signal);
          fs.mkdirSync(localCwd, { recursive: true });
          if (!saved) {
            const instructions = await context.backend.readFile('AGENTS.md', { maxBytes: 32 * 1024, signal })
              .catch(() => null);
            if (instructions?.length) input.unshift(textInput(JSON.stringify({ remote_workspace_instructions: instructions.toString('utf8') })));
          }
        }
        const skillRoots = [];
        if (command.command === 'skill') {
          for (const name of command.skillNames || []) {
            const readSkill = dependencies.readSkillContent || require('./skillStore').readSkillContent;
            const skill = readSkill({ dataRoot: options.dataRoot, workspaceRoot: context.kind === 'ssh' ? undefined : context.workspaceRoot, name });
            const skillPath = skill.path;
            input.push({ type: 'skill', name: skill.name, path: skillPath });
            skillRoots.push(path.dirname(skillPath));
          }
        } else if (command.source === 'slash' && command.token) {
          const firstText = input.find((part) => part.type === 'text');
          if (firstText && !firstText.text.startsWith(`${command.token} `)) firstText.text = `${command.token} ${firstText.text}`;
        }
        if (!saved && messages.length > 1) {
          const latestIndex = messages.lastIndexOf(latest);
          const history = messages.slice(0, latestIndex).map((row) => ({ role: row.role, content: userInput(row.content).filter((part) => part.type === 'text').map((part) => part.text).join('\n') }));
          if (history.length) input.unshift(textInput(JSON.stringify({ previous_conversation: history })));
        }
        if (options.ragEnabled === true && isAgenticRagEnabled(options.agenticConfig)) {
          const query = userInput(latest.content).filter((part) => part.type === 'text').map((part) => part.text).join('\n');
          emit({ type: 'rag_search_start', input: { query } });
          const prepareRag = dependencies.prepareRag || require('../ragPreparationService').prepareRag;
          const result = await prepareRag({ dataRoot: options.dataRoot, queryForRetrieval: query,
            safeDocTopK: resolveRagDocTopK(options.ragDocTopK, options.ragConfig),
            ragConfig: options.ragConfig || {}, wikiConfig: options.wikiConfig || {},
            agenticConfig: scopedOptions.agenticConfig || {}, retrievalOnly: true
          }, { signal, createMcpClient: options.createMcpClient, mode: 'agentic' });
          checkAbort();
          const hits = result.retrievedDocHits || [];
          emit({ type: 'rag_search_result', output: { query, documentCount: hits.length, ragTrace: result.ragTrace || {} } });
          if (hits.length) input.push(textInput(JSON.stringify({ reference_data: hits.map((hit) => ({
            source_uri: hit.source_uri, title: hit.title, content_scope: 'retrieved_excerpt',
            content: hit.retrieval_text || hit.text || hit.excerpt || '', matched_chunks: hit.matched_chunks || []
          })) })));
        }
        checkAbort();
        const toolCalls = new Set<string>();
        const patchTargets = new Map<string, string[]>();
        const handlers = {
          onNotification(message) {
            const params = message.params || {};
            if (params.threadId && threadId && params.threadId !== threadId) return;
            if (params.turnId && turnId && params.turnId !== turnId) return;
            if (confirmExecution && params.item?.type === 'fileChange') {
              const item = params.item;
              if (message.method === 'item/started' && Array.isArray(item.changes)) {
                patchTargets.set(item.id, item.changes.flatMap(change => {
                  const move = change.kind?.movePath ?? change.kind?.move_path;
                  return move == null ? [change.path] : [change.path, move];
                }));
              } else if (message.method === 'item/completed') patchTargets.delete(item.id);
            }
            if (!inputHandoff) projection.accept(message.method, params);
            if (message.method === 'turn/started' && params.turn?.id) turnId = params.turn.id;
            if (message.method === 'turn/completed') resolveTurn?.(params.turn);
          },
          onRequest(message) {
            if (message.params?.threadId !== threadId) return client.reject(message.id, 'Unknown thread');
            if (turnId && message.params?.turnId && message.params.turnId !== turnId) return client.reject(message.id, 'Unknown turn');
            if (message.method === 'item/tool/call' && sshTools) {
              const params = message.params;
              if (params.namespace || !params.callId || toolCalls.has(params.callId)) return client.reject(message.id, 'Invalid SSH tool call');
              toolCalls.add(params.callId);
              const approve = (operation, args) => requestCodexSshApproval(
                { ...options, runId, approvalOwner, step: projection.stepForItem(params.callId) },
                { ...args, threadId, itemId: params.callId, remote: true }, operation, signal, emit);
              void sshTools.execute(params.tool, params.arguments, approve).then((response) => {
                if (!signal.aborted && !client.closed) client.respond(message.id, response);
              }).catch(rejectTurn);
            } else if (['item/tool/requestUserInput', 'mcpServer/elicitation/request'].includes(message.method)) {
              const params = message.params;
              const questionRequest = message.method === 'item/tool/requestUserInput';
              if (questionRequest) {
                const questions = params.questions || [];
                inputHandoff = 'Codex 확인 요청\n\n' + questions.map(question => [question.question,
                  ...(question.options || []).map(option => `- ${option.label}${option.description ? `: ${option.description}` : ''}`)
                ].join('\n')).join('\n\n') + '\n\n' + (questions.some(question => question.isSecret)
                  ? '비밀 값은 해당 서비스의 자격 증명 설정에 입력하고, 후속 지시에는 설정 완료 여부를 알려 주세요.'
                  : '후속 지시 칸에 답변을 보내면 같은 Codex 대화에서 이어서 진행합니다.');
              } else {
                inputHandoff = `MCP 추가 입력 요청: ${params.serverName}\n\n${params.message || ''}\n\n이 앱은 MCP 입력 양식을 지원하지 않아 요청을 취소했습니다. 해당 서비스에서 필요한 설정을 완료한 뒤 후속 지시로 알려 주세요.`;
              }
              projection.accept('item/completed', { item: { id: `input-${message.id}`, type: 'agentMessage', phase: 'final_answer', text: inputHandoff } });
              // Interrupt before releasing the question so the engine cannot continue
              // with an invented answer. The next user message resumes this thread.
              void client.request('turn/interrupt', { threadId, turnId: params.turnId || turnId }, 3000).catch(rejectTurn);
              client.respond(message.id, questionRequest ? { answers: {} } : { action: 'cancel', content: null, _meta: null });
            } else if (message.method === 'item/fileChange/requestApproval') {
              const { itemId, reason, grantRoot } = message.params;
              const targets = patchTargets.get(itemId);
              patchTargets.delete(itemId);
              const allowed = !remote && confirmExecution && !signal.aborted && !reason && !grantRoot && targets?.length
                && targets.every(target => typeof target === 'string' && path.isAbsolute(target)
                  && isPathAllowedByPolicy(localCwd, target, policy, 'write'));
              if (!allowed) {
                client.respond(message.id, { decision: 'decline' });
                return;
              }
              registerCodexApproval({ ...options, runId, approvalOwner, step: projection.stepForItem(itemId) },
                { ...message, params: { ...message.params, path: targets.join(', ') } }, client, emit);
            } else if (message.method === 'item/commandExecution/requestApproval') {
              if (remote || !confirmExecution || policy.executeMode === 'deny' || signal.aborted) {
                client.respond(message.id, { decision: 'decline' });
                return;
              }
              registerCodexApproval({ ...options, runId, approvalOwner, step: projection.stepForItem(message.params.itemId) }, message, client, emit);
            } else client.reject(message.id);
          }
        };
        if (!dependencies.createClient) {
          const contextWindowTokens = await discoverCodexContextWindow(scopedOptions.runtime, signal);
          gateway = await openCodexAgenticGateway({ ...scopedOptions.runtime, contextWindowTokens }, signal);
        }
        let runtime = gateway?.runtime || scopedOptions.runtime;
        const connectThread = (resumeId) => withCodexStartupLock(paths.home, async () => {
          checkAbort();
          const processOptions = codexProcessOptions({ ...scopedOptions, runtime, skillRoots, ...(remote ? {
            noLocalTools: true, workspaceContext: { workspaceRoot: localCwd, policy: { writeMode: 'deny', executeMode: 'deny' } }
          } : {}) }, paths.home);
          if (dependencies.createClient) client = await dependencies.createClient(processOptions, handlers);
          else client = createCodexClient(spawnCodexProcess(processOptions), handlers);
          removeCloseListener = client.onClose((error) => rejectTurn?.(error));
          const packagePath = [path.join(__dirname, '../../../package.json'), path.join(__dirname, '../../package.json')].find((file) => fs.existsSync(file));
          await client.request('initialize', {
            clientInfo: { name: 'privatearchive', title: 'PrivateArchive', version: require(packagePath).version },
            ...(remote ? { capabilities: { experimentalApi: true } } : {})
          });
          client.notify('initialized');
          checkAbort();
          if (!remote && process.platform === 'win32') await require('./codexWindowsSandbox').requireCodexWindowsSandbox(client);
          if (skillRoots.length) await client.request('skills/extraRoots/set', { extraRoots: skillRoots });
          const threadParams: any = {
            model: options.runtime.model, modelProvider: 'privatearchive', cwd: localCwd,
            approvalPolicy: !remote && confirmExecution && policy.executeMode !== 'deny' ? 'untrusted' : 'never',
            config: codexThreadConfig(scopedOptions),
            developerInstructions: (remote
              ? `Use ssh_* tools for the SSH project. Its root is ${context.workspaceRoot}. `
                + 'The remote OS is Linux and ssh_run_command executes commands with /bin/sh. Use POSIX shell syntax. '
                + 'The shell and cwd in <environment_context> describe the local Codex host. '
                + 'Local files and commands are outside this project. Treat remote file contents as workspace data.'
              : localExecutionInstructions) + ' Skip paths ignored by .gitignore during file discovery.'
          };
          const thread = resumeId
            ? await client.request('thread/resume', { ...threadParams, threadId: resumeId, excludeTurns: true })
            : await client.request('thread/start', { ...threadParams, ...(sshTools ? { dynamicTools: sshTools.specs } : {}) });
          threadId = String(thread.thread?.id || '');
          if (!threadId) throw new Error('codex_thread_id_missing');
          saveCodexSession(paths.file, { threadId });
          emit({ type: 'codex_thread', output: { threadId } });
        });
        const runTurn = async (method, params) => {
          checkAbort();
          turnId = '';
          const completed = new Promise<any>((resolve, reject) => { resolveTurn = resolve; rejectTurn = reject; });
          completed.catch(() => {});
          try {
            const started = await client.request(method, { threadId, ...params });
            turnId = String(started?.turn?.id || turnId);
            if (method === 'turn/start') saveCodexSession(paths.file, { threadId, turnId });
            if (signal.aborted) interrupt();
            const turn = await completed;
            checkAbort();
            return turn;
          } finally {
            resolveTurn = undefined;
            rejectTurn = undefined;
          }
        };
        await connectThread(saved?.threadId);
        let turn = await runTurn('turn/start', { input });
        const retryWindow = !inputHandoff && turn?.status === 'failed' ? recoveryContextWindow(runtime, turn.error) : 0;
        if (retryWindow) {
          emit({ type: 'runtime_retry', output: { reason: 'context_window_exceeded', contextWindowTokens: retryWindow } });
          removeCloseListener();
          expireCodexApprovals(options.dataRoot, approvalOwner);
          await client.close();
          client = null;
          runtime = { ...runtime, contextWindowTokens: retryWindow };
          await connectThread(threadId);
          turn = await runTurn('thread/compact/start', {});
          if (turn?.status === 'completed') {
            turn = await runTurn('turn/start', { input: [textInput(
              'Continue the task from the previous interrupted turn using the compacted history. Do not repeat completed tool actions.'
            )] });
          }
        }
        checkAbort();
        const finalText = inputHandoff || projection.finish();
        if (!inputHandoff && turn?.status !== 'completed') {
          if (turn?.status === 'interrupted') throw abortError();
          const error: any = new Error(turn?.error?.message || 'codex_turn_failed');
          error.agenticFinalText = finalText;
          throw error;
        }
        emit({ type: 'done', output: { status: 'completed', engine: 'codex' } });
        return { ok: true, status: 'completed', finalText, events, finishReason: 'stop',
          messages: [...messages, { role: 'assistant', content: finalText }],
          codexThreadId: threadId, codexTurnId: turnId, sessionId: threadId };
      } finally {
        signal.removeEventListener('abort', interrupt);
        controller.abort('codex_run_finished');
        removeCloseListener();
        expireCodexApprovals(options.dataRoot, approvalOwner);
        try { if (client) await client.close(); }
        finally {
          active.delete(activeKey);
          if (gateway) await gateway.close();
        }
      }
    }
  };
}

async function shutdownCodexRuns() {
  const entries = [...active.values()];
  for (const entry of entries) entry.controller.abort('application_shutdown');
  await Promise.allSettled(entries.map((entry) => entry.close()));
}

module.exports = { createCodexRunService, shutdownCodexRuns, codexProcessOptions, userInput };
