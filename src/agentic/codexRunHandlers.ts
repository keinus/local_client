const path = require('node:path');
const { registerCodexApproval, requestCodexToolApproval } = require('./codexApprovals');
const { kbRegistrationTool } = require('./codexKbRegistration');
const { ragSearchTool } = require('./codexRunInput');
const { isPathAllowedByPolicy } = require('./workspacePolicy');
const { createNetworkRecovery } = require('./codexNetworkRecovery');

function createCodexRunHandlers({ run, options, runId, approvalOwner, context, localCwd, policy, confirmExecution, tools, computer = null,
  dependencies, signal, emit, projection, lifecycle, firstTurn, session, questions, knowledgeTasks, retrieve, reportProviderDiagnostic }) {
  const { remote, sshTools, hasKbTool, kbToolEnabled, kbIntent, reviewTarget, nativePlan } = tools;
  const rejectTurn = error => lifecycle.fail(error);
  const toolCalls = new Set<string>();
  const patchTargets = new Map<string, string[]>();
  return {
    onProviderDiagnostic: reportProviderDiagnostic,
    withNetworkRecovery: createNetworkRecovery((code, maxWaitMs) => {
      reportProviderDiagnostic({ phase: 'network_retry', code, maxWaitMs });
      emit({ type: 'runtime_retry', output: { reason: 'network_unavailable', code, maxWaitMs } });
    }),
    getWorkspaceMemoryReference: nativeTurnId => (!nativeTurnId || !run.turnId || nativeTurnId === run.turnId) ? firstTurn.reference : undefined,
    onNotification(message) {
      const params = message.params || {};
      if (params.threadId && run.threadId && params.threadId !== run.threadId) return;
      if (!message.method.startsWith('thread/goal/') && message.method !== 'turn/started'
        && params.turnId && run.turnId && params.turnId !== run.turnId) return;
      if (message.method === 'turn/completed' && run.turnId && params.turn?.id !== run.turnId) return;
      if (message.method === 'error') {
        const info = params.error?.codexErrorInfo;
        const code = ['responseStreamConnectionFailed', 'responseStreamDisconnected', 'responseTooManyFailedAttempts']
          .find(type => info === type || info?.[type]);
        if (code) reportProviderDiagnostic({ phase: 'codex_stream', code, httpStatus: info?.[code]?.httpStatusCode,
          turnId: params.turnId, willRetry: params.willRetry === true });
      }
      if (confirmExecution && params.item?.type === 'fileChange') {
        const item = params.item;
        if (message.method === 'item/started' && Array.isArray(item.changes)) {
          patchTargets.set(item.id, item.changes.flatMap(change => {
            const move = change.kind?.movePath ?? change.kind?.move_path;
            return move == null ? [change.path] : [change.path, move];
          }));
        } else if (message.method === 'item/completed') patchTargets.delete(item.id);
      }
      if (message.method === 'turn/started' && params.turn?.id) {
        run.turnRunning = true;
        run.turnRevision++;
        // Inline review work can have its own turn ID while its results belong to the root turn.
        run.turnId = reviewTarget ? params.turn.rootTurnId || params.turn.id : params.turn.id;
        if (!run.compacting && !reviewTarget) run.steerTurnId = run.turnId;
        firstTurn.state = 'accepted';
        session.acceptReply();
        if (run.threadId) session.persist();
      }
      if (message.method === 'turn/completed') {
        firstTurn.clearReference();
        if (run.turnRunning && firstTurn.state === 'uncertain' && params.turn?.id && run.threadId) {
          firstTurn.state = 'accepted';
          run.turnId = params.turn.id;
          session.persist();
        }
        run.turnRunning = false;
        run.steerTurnId = '';
        questions.clear();
      }
      if (message.method === 'serverRequest/resolved') questions.resolve(params.requestId);
      lifecycle.accept(message.method, params);
      if (!run.inputHandoff) projection.accept(message.method, params);
    },
    onRequest(message) {
      if (message.params?.threadId !== run.threadId) return run.client.reject(message.id, 'Unknown thread');
      if (run.turnId && message.params?.turnId && message.params.turnId !== run.turnId) return run.client.reject(message.id, 'Unknown turn');
      if (message.method === 'item/tool/call') {
        const params = message.params;
        if (params.namespace || !params.callId || toolCalls.has(params.callId)) return run.client.reject(message.id, 'Invalid dynamic tool call');
        toolCalls.add(params.callId);
        const requestingClient = run.client;
        const respond = (response) => {
          if (!signal.aborted && !requestingClient.closed) requestingClient.respond(message.id, response);
        };
        const approve = (operation, args, toolName?) => requestCodexToolApproval(
          { ...options, runId, approvalOwner, toolName, step: projection.stepForItem(params.callId) },
          { ...args, threadId: run.threadId, itemId: params.callId, remote }, operation, signal, emit);
        if (params.tool === ragSearchTool.name) {
          const reply = (success, text) => respond({ success, contentItems: [{ type: 'inputText', text }] });
          if (!tools.hasRagTool || !tools.ragToolEnabled || !run.turnRunning || !run.turnId || params.turnId !== run.turnId) {
            return reply(false, 'rag_search_unavailable');
          }
          const query = typeof params.arguments?.query === 'string' ? params.arguments.query.trim() : '';
          if (!query) return reply(false, 'rag_search_query_required');
          const task = retrieve(query).then(
            data => reply(true, data || '{"reference_data":[]}'),
            () => reply(false, 'rag_search_failed')
          ).catch(rejectTurn).finally(() => knowledgeTasks.delete(task));
          knowledgeTasks.add(task);
        } else if (params.tool === 'computer_observe' || params.tool === 'computer_act') {
          const current = () => run.turnRunning && run.turnId && params.turnId === run.turnId
            && run.threadId === params.threadId && requestingClient === run.client && !requestingClient.closed;
          if (!computer || nativePlan || remote || !current()) return requestingClient.reject(message.id, 'Computer use unavailable');
          void computer.execute(params.tool, params.arguments, approve, current).then(respond).catch(rejectTurn);
        } else if (nativePlan && [kbRegistrationTool.name, 'ssh_write_file', 'ssh_run_command'].includes(params.tool)) {
          respond({ success: false, contentItems: [{ type: 'inputText', text: 'This tool is unavailable in Plan mode.' }] });
        } else if (params.tool === kbRegistrationTool.name && hasKbTool && run.turnRunning && params.turnId === run.turnId) {
          if (!kbToolEnabled || kbIntent === 'forbidden') {
            const error = kbToolEnabled ? 'kb_registration_request_required' : 'kb_registration_unavailable';
            respond({ success: false, contentItems: [{ type: 'inputText', text: JSON.stringify({ error }) }] });
            return;
          }
          const task = dependencies.registerKbFile({ args: params.arguments, context, signal,
            approve: async (args) => {
              if (confirmExecution && !await approve('kb_register', args, kbRegistrationTool.name)) {
                throw new Error('kb_registration_declined');
              }
            }
          }).then((value) => ({ success: true, value }), (error) => {
            const code = String(error?.code || error?.message || '').split(':')[0];
            return { success: false, value: { error: /^(?:kb|knowledge|wiki|job)_[a-z0-9_]+$/.test(code)
              ? code : code === 'ENOENT' ? 'kb_registration_file_not_found' : 'kb_registration_failed' } };
          }).then(({ success, value }) => respond({ success, contentItems: [{ type: 'inputText', text: JSON.stringify(value) }] }))
            .catch(rejectTurn).finally(() => knowledgeTasks.delete(task));
          knowledgeTasks.add(task);
        } else if (sshTools) {
          void sshTools.execute(params.tool, params.arguments, approve).then(respond).catch(rejectTurn);
        } else run.client.reject(message.id);
      } else if (message.method === 'mcpServer/elicitation/request'
        && message.params._meta?.codex_approval_kind === 'mcp_tool_call') {
        const { serverName, _meta: meta } = message.params;
        const client = run.client;
        const toolName = serverName + '/' + meta.tool_name;
        const params = { threadId: run.threadId, itemId: 'mcp-approval-' + message.id,
          serverName, command: toolName + ' ' + JSON.stringify(meta.tool_params ?? {}) };
        void requestCodexToolApproval({ ...options, runId, approvalOwner, toolName }, params, 'mcp', signal, emit)
          .then(approved => {
            if (!signal.aborted && !client.closed) client.respond(message.id, {
              action: approved ? 'accept' : 'decline', content: approved ? {} : null, _meta: null
            });
          }).catch(rejectTurn);
      } else if (['item/tool/requestUserInput', 'mcpServer/elicitation/request'].includes(message.method)) {
        const params = message.params;
        const questionRequest = message.method === 'item/tool/requestUserInput';
        if (questionRequest) {
          const requested = Array.isArray(params.questions) ? params.questions.filter(Boolean) : [];
          const hasSecret = requested.some(question => question.isSecret);
          if (!hasSecret && options.onUserInputReady && !signal.aborted && run.turnRunning) {
            if (!questions.request(message.id, requested)) run.client.reject(message.id, 'Invalid user input request');
            return;
          }
          run.inputKind = hasSecret ? 'secret' : 'question';
          const visible = requested.filter(question => !question.isSecret).map(question => [question.question,
            ...(question.options || []).map(option => `- ${option.label}${option.description ? `: ${option.description}` : ''}`)
          ].join('\n'));
          run.inputHandoff = ['Codex 확인 요청', ...visible, run.inputKind === 'secret'
            ? '비밀 값은 해당 서비스의 자격 증명 설정에 입력하고, 여기에는 설정 완료 여부를 알려 주세요.'
            : '아래에 답변을 보내면 같은 Codex 대화에서 이어서 진행합니다.'].join('\n\n');
        } else {
          run.inputKind = 'elicitation';
          run.inputHandoff = `MCP 추가 입력 요청: ${params.serverName}\n\n${params.message || ''}\n\n입력 양식 요청을 취소했습니다. 해당 서비스에서 필요한 설정을 마친 뒤 여기에 완료 여부를 알려 주세요.`;
        }
        projection.accept('item/completed', { item: { id: `input-${message.id}`, type: 'agentMessage', phase: 'final_answer', text: run.inputHandoff } });
        // Interrupt before releasing the question so the engine cannot continue
        // with an invented answer. The next user message resumes this thread.
        void run.client.request('turn/interrupt', { threadId: run.threadId, turnId: params.turnId || run.turnId }, 3000).catch(rejectTurn);
        run.client.respond(message.id, questionRequest ? { answers: {} } : { action: 'cancel', content: null, _meta: null });
      } else if (message.method === 'item/fileChange/requestApproval') {
        const { itemId, reason, grantRoot } = message.params;
        const targets = patchTargets.get(itemId);
        patchTargets.delete(itemId);
        const allowed = !remote && confirmExecution && !signal.aborted && !reason && !grantRoot && targets?.length
          && targets.every(target => typeof target === 'string' && path.isAbsolute(target)
            && isPathAllowedByPolicy(localCwd, target, policy, 'write'));
        if (!allowed) {
          run.client.respond(message.id, { decision: 'decline' });
          return;
        }
        registerCodexApproval({ ...options, runId, approvalOwner, step: projection.stepForItem(itemId) },
          { ...message, params: { ...message.params, path: targets.join(', ') } }, run.client, emit);
      } else if (message.method === 'item/commandExecution/requestApproval') {
        if (remote || !confirmExecution || policy.executeMode === 'deny' || signal.aborted) {
          run.client.respond(message.id, { decision: 'decline' });
          return;
        }
        registerCodexApproval({ ...options, runId, approvalOwner, step: projection.stepForItem(message.params.itemId) }, message, run.client, emit);
      } else run.client.reject(message.id);
    }
  };
}

module.exports = { createCodexRunHandlers };
