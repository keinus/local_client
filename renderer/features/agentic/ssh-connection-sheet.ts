function createAgenticSshConnectionSheet(dependencies: any = {}) {
  const { state, getAppApi, workspace, refreshApprovals, refreshRuns, refreshGit, render, esc, escAttr } = dependencies;
  let opener = null;
  let lastMarkup = '';

  function controlSelector(node) {
    if (!node) return '';
    if (node.id) return `#${CSS.escape(node.id)}`;
    const attributes = ['data-agentic-workspace-picker', 'data-agentic-ssh-workspace-action', 'data-agentic-ssh-action', 'data-workspace-id', 'data-target-id', 'data-path'];
    const selector = attributes.filter(name => node.hasAttribute(name))
      .map(name => `[${name}="${CSS.escape(node.getAttribute(name))}"]`).join('');
    if (!selector) return '';
    const group = node.closest('[data-agentic-workspace-actions]');
    if (group) return `[data-agentic-workspace-actions="${CSS.escape(group.dataset.agenticWorkspaceActions)}"] ${selector}`;
    return node.closest('.agentic-empty-state') ? `.agentic-empty-state ${selector}` : selector;
  }

  function restoreOpener(host, origin) {
    if (!host || state.view !== 'agentic') return;
    const source = origin?.node?.isConnected ? origin.node : origin?.selector ? host.querySelector(origin.selector) : null;
    const alternatives = host.querySelectorAll('.agentic-empty-state [data-agentic-workspace-picker], #agenticProjectMenuToggle');
    for (const control of [source, ...alternatives]) {
      if (!control || control === document.body || control.disabled || control.closest('[inert]') || !control.getClientRects().length) continue;
      control.focus({ preventScroll: true });
      if (document.activeElement === control) return;
    }
  }

  function icon(name, className = '') {
    const paths = {
      folder: '<path d="M3.5 6.5h6l2 2h9v10.5a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2Z"/><path d="M1.5 10h19"/>',
      remote: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
      refresh: '<path d="M20 6v5h-5M4 18v-5h5"/><path d="M6.1 9a7 7 0 0 1 11.7-2.6L20 11M4 13l2.2 4.6A7 7 0 0 0 17.9 15"/>',
      pin: '<path d="m14 4 6 6-3 1-4 4 .5 4.5-1 1-4-5-5-4 1-1 4.5.5 4-4Z"/><path d="m8.5 15.5-5 5"/>',
      close: '<path d="m6 6 12 12M18 6 6 18"/>',
      up: '<path d="m6 15 6-6 6 6"/>',
      chevron: '<path d="m9 6 6 6-6 6"/>',
      directory: '<path d="M3 7h6l2 2h10v9.5a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/>'
    };
    return `<svg class="agentic-workspace-icon${className ? ` ${className}` : ''}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg>`;
  }

  function flow() {
    if (!state.agenticSshFlow || typeof state.agenticSshFlow !== 'object') state.agenticSshFlow = {};
    return state.agenticSshFlow;
  }

  function isOpen(current) {
    return current === flow() && current.open;
  }

  function reset(next: any = {}, invoker = null) {
    if (!flow().open && typeof document !== 'undefined') {
      const node = invoker || document.activeElement;
      opener = { node, selector: controlSelector(node) };
    }
    state.agenticSshFlow = {
      open: true,
      step: 'targets',
      busy: false,
      error: '',
      targets: [],
      recent: [],
      connectionAttemptId: '',
      directoryRequestId: '',
      target: null,
      path: '',
      parent: '',
      entries: [],
      truncated: false,
      showHidden: false,
      filter: '',
      authPrompt: null,
      hostPrompt: null,
      logs: [],
      externalPrompt: false,
      ...next
    };
  }

  async function open(invoker = null) {
    if (Number(state.agenticAttachmentPendingCount || 0) > 0) return;
    reset({ busy: true }, invoker);
    const current = flow();
    render();
    try {
      const [targetsOut, workspacesOut] = await Promise.all([
        getAppApi()?.listAgenticSshTargets?.(),
        getAppApi()?.listAgenticWorkspaces?.()
      ]);
      if (!isOpen(current)) return;
      current.targets = Array.isArray(targetsOut?.targets) ? targetsOut.targets : [];
      current.recent = (Array.isArray(workspacesOut?.workspaces) ? workspacesOut.workspaces : [])
        .filter((row) => row?.kind === 'ssh');
      current.busy = false;
    } catch (err) {
      if (!isOpen(current)) return;
      current.busy = false;
      current.error = err?.message || String(err || 'ssh_targets_failed');
    }
    render();
  }

  async function close() {
    const current = flow();
    const attemptId = String(current.connectionAttemptId || '').trim();
    current.open = false;
    render();
    if (attemptId && current.step !== 'opened') {
      await getAppApi()?.cancelAgenticSshConnection?.({ connectionAttemptId: attemptId, reason: 'sheet_closed' }).catch(() => {});
    }
  }

  async function connect(input) {
    const current = flow();
    current.busy = true;
    current.error = '';
    current.step = 'connecting';
    current.externalPrompt = false;
    current.authPrompt = null;
    current.hostPrompt = null;
    render();
    try {
      const pending = getAppApi()?.connectAgenticSshTarget?.(input);
      const out = await pending;
      if (!isOpen(current)) {
        if (out?.connectionAttemptId && out.connectionAttemptId !== current.connectionAttemptId) {
          await getAppApi()?.cancelAgenticSshConnection?.({ connectionAttemptId: out.connectionAttemptId, reason: 'sheet_closed' });
        }
        return;
      }
      current.connectionAttemptId = String(out?.connectionAttemptId || '');
      current.target = out?.target || null;
      current.path = String(out?.home || '/');
      current.step = 'folders';
      current.busy = false;
      await listDirectory(current.path);
    } catch (err) {
      if (!isOpen(current)) return;
      current.busy = false;
      current.step = 'targets';
      current.error = err?.message || String(err || 'ssh_connection_failed');
      render();
    }
  }

  async function listDirectory(remotePath = '') {
    const current = flow();
    if (!current.connectionAttemptId) return;
    current.busy = true;
    current.error = '';
    const requestId = `folder-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    current.directoryRequestId = requestId;
    render();
    const pathInput = document.getElementById('agenticSshRemotePath') as HTMLInputElement;
    const pathAtRequest = pathInput?.value;
    try {
      const out = await getAppApi().listAgenticSshRemoteDirectory({
        connectionAttemptId: current.connectionAttemptId,
        path: remotePath || current.path,
        filter: current.filter,
        showHidden: current.showHidden,
        requestId
      });
      if (!isOpen(current) || String(out?.connectionAttemptId || '') !== String(current.connectionAttemptId || '')
        || String(out?.requestId || '') !== String(current.directoryRequestId || '')) return;
      if (out.path && out.path !== current.path && pathInput?.isConnected && pathInput.value === pathAtRequest) {
        pathInput.value = out.path;
      }
      current.path = String(out?.path || current.path);
      current.parent = String(out?.parent || '');
      current.entries = Array.isArray(out?.entries) ? out.entries : [];
      current.truncated = out?.truncated === true;
      current.busy = false;
    } catch (err) {
      if (!isOpen(current) || requestId !== current.directoryRequestId) return;
      current.busy = false;
      current.error = err?.message || String(err || 'ssh_directory_failed');
    }
    render();
  }

  async function openCurrentFolder() {
    const current = flow();
    current.busy = true;
    current.error = '';
    render();
    try {
      const out = await getAppApi().openAgenticSshWorkspace({
        connectionAttemptId: current.connectionAttemptId,
        path: current.path
      });
      if (!isOpen(current)) return;
      current.step = 'opened';
      current.open = false;
      if (await workspace.applyAgenticWorkspaceSelection(out.workspace) === false) return;
      render({ preserveMessages: false });
      await refreshApprovals();
      await refreshRuns({ render: false });
      await refreshGit({ render: false });
    } catch (err) {
      current.busy = false;
      current.error = err?.message || String(err || 'ssh_workspace_open_failed');
    }
    render();
  }

  async function chooseRecent(workspaceRecord) {
    reset({ step: 'connecting', busy: true });
    const current = flow();
    render();
    try {
      const out = await getAppApi().reconnectAgenticWorkspace({ workspaceId: workspaceRecord.id, reuseConnection: true });
      if (!isOpen(current)) return;
      const connectionState = String(out?.connection?.state || 'connected');
      if (await workspace.applyAgenticWorkspaceSelection({ ...workspaceRecord, connectionState }) === false) return;
      current.open = false;
      render({ preserveMessages: false });
      await refreshApprovals();
      await refreshRuns({ render: false });
      await refreshGit({ render: false });
    } catch (err) {
      if (current !== flow()) return;
      const message = err?.message || String(err || 'ssh_reconnect_failed');
      if (current.open) {
        updateConnectionState(workspaceRecord.id, 'disconnected');
        current.busy = false;
        current.error = message;
      } else if (state.agenticWorkspaceId === workspaceRecord.id) {
        state.agenticRunEvents = [{ type: 'workspace_error', message }];
      }
    }
    render();
  }

  function updateConnectionState(id, connectionState) {
    const project = state.agenticProjects?.get(id);
    if (project?.record.kind === 'ssh') {
      project.record.connectionState = connectionState;
      if (connectionState !== 'connected') project.conversation = null;
    }
    if (id === state.agenticWorkspaceId) state.agenticWorkspaceConnectionState = connectionState;
  }

  function handleConnectionState(event: any = {}) {
    const current = flow();
    const scope = String(event.workspaceId || '');
    const connectionState = String(event.state || 'disconnected');
    const workspaceChanged = scope && scope === String(state.agenticWorkspaceId || '') && state.agenticWorkspaceConnectionState !== connectionState;
    const projectChanged = state.agenticProjects?.has(scope) && state.agenticProjects.get(scope).record.connectionState !== connectionState;
    if (workspaceChanged || projectChanged) updateConnectionState(scope, connectionState);
    if (scope === String(current.connectionAttemptId || '') || (!current.connectionAttemptId && current.open && current.step === 'connecting')) {
      current.connectionAttemptId = scope || current.connectionAttemptId;
    }
    const dismissPrompt = current.open && current.externalPrompt && scope === current.connectionAttemptId && connectionState === 'connected';
    if (dismissPrompt) current.open = false;
    if (workspaceChanged || projectChanged || dismissPrompt) render();
  }

  function handleAuthPrompt(prompt) {
    if (!flow().open) reset({ step: 'connecting', externalPrompt: true });
    const current = flow();
    current.connectionAttemptId = String(prompt?.connectionAttemptId || current.connectionAttemptId || '');
    current.authPrompt = prompt;
    current.busy = false;
    render();
  }

  function handleHostPrompt(prompt) {
    if (!flow().open) reset({ step: 'connecting', externalPrompt: true });
    const current = flow();
    current.connectionAttemptId = String(prompt?.connectionAttemptId || current.connectionAttemptId || '');
    current.hostPrompt = prompt;
    current.busy = false;
    render();
  }

  async function respondAuth() {
    const current = flow();
    const prompt = current.authPrompt;
    if (!prompt) return;
    const answers = [...document.querySelectorAll('[data-agentic-ssh-auth-answer]')]
      .map((input: any) => String(input.value || ''));
    current.authPrompt = null;
    current.busy = true;
    render();
    try {
      await getAppApi().respondAgenticSshAuthPrompt({
        challengeId: prompt.challengeId,
        connectionAttemptId: prompt.connectionAttemptId,
        answers
      });
    } catch (err) {
      if (!isOpen(current)) return;
      current.busy = false;
      current.error = err?.message || String(err || 'ssh_auth_response_failed');
      render();
    }
  }

  async function respondHost(trusted, replace = false) {
    const current = flow();
    const prompt = current.hostPrompt;
    if (!prompt) return;
    current.hostPrompt = null;
    current.busy = true;
    render();
    try {
      await getAppApi().trustAgenticSshHost({
        challengeId: prompt.challengeId,
        connectionAttemptId: prompt.connectionAttemptId,
        trusted: trusted === true,
        replace: replace === true
      });
    } catch (err) {
      if (!isOpen(current)) return;
      current.busy = false;
      current.error = err?.message || String(err || 'ssh_host_response_failed');
      render();
    }
  }

  async function workspaceAction(action, invoker = null) {
    const workspaceId = String(state.agenticWorkspaceId || '');
    if (!workspaceId) return;
    try {
      if (action === 'reconnect') {
        reset({ step: 'connecting', busy: true }, invoker);
        render();
        const out = await getAppApi().reconnectAgenticWorkspace({ workspaceId });
        if (state.agenticWorkspaceId !== workspaceId) return;
        updateConnectionState(workspaceId, String(out?.connection?.state || 'connected'));
        flow().open = false;
        await refreshApprovals();
        await refreshRuns({ render: false, restoreDraft: true });
        await refreshGit({ render: false });
      } else if (action === 'disconnect') {
        if (workspace.workspaceHasActiveRun()) {
          state.agenticRunEvents = [{ type: 'workspace_error', message: '실행 중인 Agentic 작업을 먼저 중지한 뒤 연결을 끊으세요.' }];
          render();
          return;
        }
        await getAppApi().disconnectAgenticWorkspace({ workspaceId });
        updateConnectionState(workspaceId, 'disconnected');
      } else if (action === 'mcp') {
        const out = await getAppApi().manageAgenticSshMcp({ workspaceId, action: 'status' });
        if (workspaceId === state.agenticWorkspaceId) reset({ step: 'mcp', rows: out.rows, workspaceId }, invoker);
      } else if (action === 'logs') {
        const out = await getAppApi().getAgenticSshConnectionLog({ workspaceId });
        reset({ step: 'logs', logs: Array.isArray(out?.entries) ? out.entries : [] }, invoker);
      }
    } catch (err) {
      state.agenticRunEvents = [{ type: 'workspace_error', message: err?.message || String(err || 'ssh_workspace_action_failed') }];
    }
    render();
  }

  async function handleAction(button) {
    const action = String(button?.getAttribute?.('data-agentic-ssh-action') || '');
    if (action === 'close') return await close();
    if (action === 'local') {
      const origin = opener;
      flow().open = false;
      render();
      await workspace.selectAgenticWorkspace({ local: true });
      if (!flow().open && document.activeElement === document.body) restoreOpener(document.getElementById('view-agentic'), origin);
      return;
    }
    if (action === 'refresh') return await open();
    if (action === 'quick-connect') {
      const value = String((document.getElementById('agenticSshQuickConnect') as any)?.value || '').trim();
      if (value) {
        const saveProfile = Boolean((document.getElementById('agenticSshSaveProfile') as any)?.checked);
        if (saveProfile) {
          try {
            const parsed = await getAppApi().parseAgenticSshQuickConnect({ value });
            if (parsed?.target?.transport !== 'direct') throw new Error('Proxy 대상은 ~/.ssh/config alias로 저장·관리하세요.');
            const saved = await getAppApi().saveAgenticSshProfile({
              label: value,
              host: parsed.target.hostLabel,
              port: parsed.target.port,
              username: parsed.target.username
            });
            return await connect({ targetId: saved?.profile?.id });
          } catch (err) {
            flow().error = err?.message || String(err || 'ssh_profile_save_failed');
            render();
            return;
          }
        }
        return await connect({ quickConnect: value });
      }
      return;
    }
    if (action === 'connect-target') return await connect({ targetId: button.getAttribute('data-target-id') });
    if (action === 'recent') {
      const record = flow().recent.find((row) => String(row.id) === String(button.getAttribute('data-workspace-id')));
      if (record) return await chooseRecent(record);
      return;
    }
    if (action === 'pin-recent') {
      const current = flow();
      const workspaceId = String(button.getAttribute('data-workspace-id') || '');
      const record = current.recent.find((row) => String(row.id) === workspaceId);
      if (!record) return;
      const pinned = record.pinned !== true;
      try {
        const out = await getAppApi().pinAgenticSshWorkspace({ workspaceId, pinned });
        Object.assign(record, out?.workspace || {}, { pinned });
        current.recent.sort((left, right) => Number(right.pinned === true) - Number(left.pinned === true));
      } catch (err) {
        current.error = err?.message || String(err || 'ssh_workspace_pin_failed');
      }
      render();
      return;
    }
    if (action === 'directory') return await listDirectory(button.getAttribute('data-path'));
    if (action === 'parent') return await listDirectory(flow().parent);
    if (action === 'go-path') {
      const value = String((document.getElementById('agenticSshRemotePath') as any)?.value || '').trim();
      if (value) return await listDirectory(value);
      return;
    }
    if (action === 'select-folder') return await openCurrentFolder();
    if (action === 'toggle-hidden') {
      flow().showHidden = !flow().showHidden;
      return await listDirectory(flow().path);
    }
    if (action === 'filter') {
      flow().filter = String((document.getElementById('agenticSshFolderFilter') as any)?.value || '');
      return await listDirectory(flow().path);
    }
    if (action === 'auth-submit') return await respondAuth();
    if (action === 'host-trust') return await respondHost(true, false);
    if (action === 'host-replace') return await respondHost(true, true);
    if (action === 'host-cancel') return await respondHost(false, false);
    if (action === 'mcp-stop' || action === 'mcp-remove') {
      const current = flow();
      if (current.busy || current.workspaceId !== state.agenticWorkspaceId) return;
      if (workspace.workspaceHasActiveRun()) {
        current.error = '실행 중인 작업을 먼저 중지하세요.';
        render();
        return;
      }
      current.busy = true;
      current.error = '';
      try {
        const out = await getAppApi().manageAgenticSshMcp({ workspaceId: current.workspaceId,
          action: action.slice(4), id: button.getAttribute('data-mcp-id') });
        current.rows = out.rows;
      } catch (err) { current.error = err.message; }
      finally { current.busy = false; render(); }
      return;
    }
    if (action === 'copy-logs') {
      const text = (flow().logs || []).map((row) => `${row.timestamp} ${row.phase} ${row.status}${row.code ? ` ${row.code}` : ''}`).join('\n');
      await navigator.clipboard?.writeText?.(text);
    }
  }

  function renderTargets(current) {
    return `
      <div class="agentic-workspace-entry-list">
        <button type="button" class="agentic-workspace-local-entry" data-agentic-ssh-action="local" autofocus>
          <span class="agentic-workspace-entry-icon">${icon('folder')}</span>
          <span class="agentic-workspace-entry-copy"><strong>로컬 폴더 열기</strong><small>이 컴퓨터의 프로젝트 폴더를 선택합니다.</small></span>
          ${icon('chevron', 'agentic-workspace-entry-chevron')}
        </button>
        <div class="agentic-workspace-remote-entry">
          <span class="agentic-workspace-entry-icon">${icon('remote')}</span>
          <label class="agentic-workspace-remote-copy" for="agenticSshQuickConnect"><strong>원격으로 연결</strong><span class="agentic-ssh-quick-row"><input id="agenticSshQuickConnect" type="text" placeholder="user@host 또는 SSH config 별칭" autocomplete="off"><button type="button" data-agentic-ssh-action="quick-connect">연결</button></span></label>
          <label class="agentic-ssh-save-profile"><input id="agenticSshSaveProfile" type="checkbox"><span>직접 입력한 대상을 SSH 프로필에 저장</span></label>
        </div>
      </div>
      <div class="agentic-ssh-target-grid">
        <section><h4>최근 워크스페이스</h4><div class="agentic-ssh-list">
          ${current.recent.length ? current.recent.map((row) => `<div class="agentic-ssh-recent-row"><button type="button" data-agentic-ssh-action="recent" data-workspace-id="${escAttr(row.id)}"><span class="agentic-ssh-row-icon">${icon('remote')}</span><span class="agentic-ssh-row-copy"><strong>${esc(row.displayName)}</strong><small>${esc(row.targetLabel || '')} · ${esc(row.rootLabel || '')}</small></span></button><button type="button" class="secondary agentic-ssh-pin-btn${row.pinned ? ' is-pinned' : ''}" data-agentic-ssh-action="pin-recent" data-workspace-id="${escAttr(row.id)}" aria-label="${row.pinned ? '고정 해제' : '최근 폴더 고정'}">${icon('pin')}</button></div>`).join('') : '<div class="agentic-ssh-empty">최근에 연 원격 워크스페이스가 없습니다.</div>'}
        </div></section>
        <section><h4>SSH 대상</h4><div class="agentic-ssh-list">
          ${current.targets.length ? current.targets.map((row) => `<button type="button" data-agentic-ssh-action="connect-target" data-target-id="${escAttr(row.id)}"${row.error ? ' disabled' : ''}><span class="agentic-ssh-row-icon">${icon('remote')}</span><span class="agentic-ssh-row-copy"><strong>${esc(row.label || row.alias || row.hostLabel)}</strong><small>${esc(row.username || '')}@${esc(row.hostLabel || '')}:${esc(String(row.port || 22))} · ${esc(row.transport || 'direct')} · ${esc(row.source === 'app_profile' ? '앱 저장' : 'SSH config')}</small>${row.unsupportedDirectives?.length ? `<small>미지원 설정: ${esc(row.unsupportedDirectives.join(', '))}</small>` : ''}${row.error ? `<small>${esc(row.error)}</small>` : ''}</span></button>`).join('') : '<div class="agentic-ssh-empty">SSH config에 저장된 대상이 없습니다.</div>'}
        </div></section>
      </div>
      <div class="agentic-ssh-sheet-footer"><button type="button" class="agentic-ssh-refresh-btn" data-agentic-ssh-action="refresh">${icon('refresh')}<span>SSH 설정 새로고침</span></button></div>
    `;
  }

  function renderFolders(current) {
    return `
      <div class="agentic-ssh-folder-toolbar">
        <button type="button" class="secondary agentic-ssh-icon-btn" data-agentic-ssh-action="parent"${current.parent ? '' : ' disabled'} aria-label="상위 폴더">${icon('up')}</button>
        <input id="agenticSshRemotePath" type="text" value="${escAttr(current.path)}" aria-label="원격 폴더 절대경로" spellcheck="false">
        <button type="button" class="secondary" data-agentic-ssh-action="go-path">이동</button>
        <input id="agenticSshFolderFilter" type="search" value="${escAttr(current.filter)}" placeholder="폴더 필터">
        <button type="button" class="secondary" data-agentic-ssh-action="filter">필터</button>
        <button type="button" class="secondary" data-agentic-ssh-action="toggle-hidden">숨김 ${current.showHidden ? '끄기' : '보기'}</button>
      </div>
      <div class="agentic-ssh-folder-list" role="listbox" aria-label="원격 폴더">
        ${current.entries.length ? current.entries.map((entry) => `<button type="button" role="option" data-agentic-ssh-action="directory" data-path="${escAttr(entry.path)}"><span>${icon('directory')}</span><strong>${esc(entry.name)}</strong>${icon('chevron')}</button>`).join('') : '<div class="agentic-ssh-empty">표시할 하위 폴더가 없습니다.</div>'}
      </div>
      ${current.truncated ? '<p class="notice">항목이 많아 일부만 표시했습니다. 폴더 필터를 사용하세요.</p>' : ''}
      <div class="agentic-ssh-sheet-footer"><span>이 연결은 workspace를 닫거나 연결 끊기를 누를 때까지 유지됩니다.</span><button type="button" data-agentic-ssh-action="select-folder">이 폴더를 workspace로 열기</button></div>
    `;
  }

  function renderPrompt(current) {
    if (current.hostPrompt) {
      const prompt = current.hostPrompt;
      const mismatch = prompt.status === 'mismatch';
      return `<div class="agentic-ssh-prompt" role="alertdialog" aria-modal="true" aria-labelledby="agenticSshPromptTitle" data-ssh-challenge="${escAttr(prompt.challengeId || '')}"><h4 id="agenticSshPromptTitle">${mismatch ? '호스트 키가 변경되었습니다' : '호스트 신뢰 확인'}</h4><p>${esc(prompt.host)}:${esc(String(prompt.port))} · ${esc(prompt.keyType)}</p><code>${esc(prompt.fingerprint)}</code>${mismatch ? `<p class="notice danger">기존 fingerprint: ${esc((prompt.trustedFingerprints || []).join(', '))}</p>` : ''}<div><button type="button" class="secondary" data-agentic-ssh-action="host-cancel">취소</button><button type="button" data-agentic-ssh-action="${mismatch ? 'host-replace' : 'host-trust'}">${mismatch ? '변경 확인 및 교체' : '신뢰하고 계속'}</button></div></div>`;
    }
    if (current.authPrompt) {
      const prompt = current.authPrompt;
      return `<div class="agentic-ssh-prompt" role="dialog" aria-modal="true" aria-labelledby="agenticSshPromptTitle" data-ssh-challenge="${escAttr(prompt.challengeId || '')}"><h4 id="agenticSshPromptTitle">${esc(prompt.title || 'SSH 인증')}</h4>${prompt.instructions ? `<p>${esc(prompt.instructions)}</p>` : ''}${(prompt.prompts || []).map((row, index) => `<label><span>${esc(row.text || `응답 ${index + 1}`)}</span><input data-agentic-ssh-auth-answer type="${row.echo ? 'text' : 'password'}" autocomplete="off"></label>`).join('')}<button type="button" data-agentic-ssh-action="auth-submit">계속</button></div>`;
    }
    return '';
  }

  function renderMcp(current) {
    const rows = current.rows || [];
    if (!rows.length) {
      return `<div class="agentic-ssh-mcp">
        <strong>이 연결에서 시작한 원격 MCP가 없습니다.</strong>
        <p>관리자 MCP 설정에서 SSH 사용을 켜세요. 첫 작업에서 설치를 승인하면 여기에 서버 상태가 표시됩니다.</p>
      </div>`;
    }
    return `<div class="agentic-ssh-mcp">
      <p>현재 SSH 연결에서 사용한 MCP 서버를 중지하거나 설치한 패키지를 제거할 수 있습니다.</p>
      ${rows.map(row => `<div class="agentic-ssh-mcp-row">
        <span>${esc(row.id)} · ${esc(row.version)} · ${row.running ? '실행 중' : '중지됨'}</span>
        ${row.running ? `<button type="button" class="secondary" data-agentic-ssh-action="mcp-stop" data-mcp-id="${escAttr(row.id)}">중지</button>` : ''}
        <button type="button" class="secondary" data-agentic-ssh-action="mcp-remove" data-mcp-id="${escAttr(row.id)}">패키지 제거</button>
      </div>`).join('')}
      <p>중지한 서버는 다음 작업에서 다시 시작됩니다. Crowbett는 다시 인덱싱합니다.</p>
    </div>`;
  }

  function renderHtml() {
    const current = flow();
    if (!current.open) return '';
    const body = current.step === 'folders'
      ? renderFolders(current)
      : current.step === 'mcp'
        ? renderMcp(current)
      : current.step === 'logs'
        ? `<pre class="agentic-ssh-log">${esc((current.logs || []).map((row) => `${row.timestamp} ${row.phase} ${row.status}${row.code ? ` ${row.code}` : ''}`).join('\n') || '연결 로그가 없습니다.')}</pre><div class="agentic-ssh-sheet-footer"><span>인증 값, key 경로, ProxyCommand 원문은 로그에서 제외됩니다.</span><button type="button" class="secondary" data-agentic-ssh-action="copy-logs">로그 복사</button></div>`
        : current.step === 'connecting'
          ? '<div class="agentic-ssh-progress"><span class="spinner"></span><strong>SSH 연결 중…</strong><p>DNS → transport → host 확인 → 인증 → SFTP 순서로 연결합니다.</p></div>'
          : renderTargets(current);
    return `
        <dialog class="agentic-ssh-sheet" data-agentic-ssh-sheet aria-labelledby="agenticSshSheetTitle">
          <header><div><h3 id="agenticSshSheetTitle">${current.step === 'targets' ? '워크스페이스 선택' : current.step === 'folders' ? '원격 폴더 선택' : current.step === 'mcp' ? '원격 MCP' : current.step === 'logs' ? '연결 로그' : '원격 워크스페이스 연결'}</h3><p>${current.step === 'targets' ? 'Agentic이 작업할 프로젝트를 선택하세요.' : current.step === 'folders' ? 'Agentic이 작업할 원격 프로젝트 폴더를 선택하세요.' : ''}</p></div><button type="button" class="icon-btn agentic-ssh-close-btn" data-agentic-ssh-action="close" aria-label="닫기">${icon('close')}</button></header>
          ${current.error ? `<p class="agentic-ssh-error notice danger">${esc(current.error)}</p>` : ''}
          ${body}
          ${current.busy && current.step !== 'connecting' ? '<div class="agentic-ssh-busy" aria-live="polite">처리 중…</div>' : ''}
          ${renderPrompt(current)}
        </dialog>
    `;
  }

  function syncFolderToolbar(toolbar, nextToolbar) {
    for (const next of nextToolbar.children) {
      const control = toolbar.querySelector(controlSelector(next));
      if (next.tagName === 'INPUT') {
        // A directory response can arrive while the user is typing a different path or filter.
        if (control.defaultValue === next.defaultValue) continue;
        if (control.value === control.defaultValue) control.value = next.defaultValue;
        control.defaultValue = next.defaultValue;
      } else if (!control.isEqualNode(next)) control.replaceWith(next.cloneNode(true));
    }
  }

  function sync(host) {
    let dialog = host.querySelector('[data-agentic-ssh-sheet]');
    if (!flow().open) {
      if (!dialog) return;
      dialog.close();
      dialog.remove();
      lastMarkup = '';
      restoreOpener(host, opener);
      opener = null;
      return;
    }
    if (state.view !== 'agentic') return;
    const markup = renderHtml();
    if (dialog && markup === lastMarkup) return;
    lastMarkup = markup;
    const template = document.createElement('template');
    template.innerHTML = markup;
    const nextDialog = template.content.firstElementChild;
    const nextSections = Array.from(nextDialog.children);
    const prompt = nextDialog.querySelector('.agentic-ssh-prompt');
    const previousChallenge = dialog?.querySelector('.agentic-ssh-prompt')?.dataset.sshChallenge;
    const focused = document.activeElement;
    const priorControl = previousChallenge === prompt?.dataset.sshChallenge && dialog?.contains(focused) ? controlSelector(focused) : '';
    for (const section of nextSections) section.inert = Boolean(prompt && section !== prompt);
    const opening = !dialog;
    if (opening) {
      dialog = nextDialog;
      host.appendChild(dialog);
      dialog.addEventListener('cancel', event => { event.preventDefault(); void close(); });
    } else {
      // Keep unchanged sections connected so target loading and connection events preserve edits, selection and IME.
      const key = section => section.classList[0] || section.tagName;
      const sections = new Map(Array.from(dialog.children, section => [key(section), section]));
      let previous = null;
      for (const next of nextSections) {
        let section = sections.get(key(next));
        sections.delete(key(next));
        if (!section) {
          section = next;
          dialog.insertBefore(section, previous ? previous.nextElementSibling : dialog.firstElementChild);
        } else {
          section.inert = next.inert;
          if (!section.isEqualNode(next)) {
            if (section.matches('.agentic-ssh-folder-toolbar')) syncFolderToolbar(section, next);
            else { section.replaceWith(next); section = next; }
          }
        }
        previous = section;
      }
      for (const obsolete of sections.values()) obsolete.remove();
    }
    if (opening) dialog.showModal();
    const scope = dialog.querySelector('.agentic-ssh-prompt') || dialog;
    if (!opening && scope.contains(document.activeElement) && document.activeElement !== dialog) return;
    const target = (priorControl && scope.querySelector(priorControl))
      || scope.querySelector('[data-agentic-ssh-auth-answer], [data-agentic-ssh-action="host-cancel"], [data-agentic-ssh-action="local"], #agenticSshRemotePath')
      || scope.querySelector('button:not(:disabled)');
    target?.focus({ preventScroll: true });
  }

  return {
    open,
    close,
    chooseRecent,
    handleAction,
    workspaceAction,
    handleConnectionState,
    handleAuthPrompt,
    handleHostPrompt,
    renderHtml,
    sync
  };
}

module.exports = { createAgenticSshConnectionSheet };
