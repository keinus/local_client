function createAgenticSshConnectionSheet(dependencies: any = {}) {
  const { state, getAppApi, workspace, refreshApprovals, refreshRuns, refreshGit, render, esc, escAttr } = dependencies;

  function flow() {
    if (!state.agenticSshFlow || typeof state.agenticSshFlow !== 'object') state.agenticSshFlow = {};
    return state.agenticSshFlow;
  }

  function reset(next: any = {}) {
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

  async function open() {
    if (state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0) return;
    reset({ busy: true });
    render();
    try {
      const [targetsOut, workspacesOut] = await Promise.all([
        getAppApi()?.listAgenticSshTargets?.(),
        getAppApi()?.listAgenticWorkspaces?.()
      ]);
      const current = flow();
      current.targets = Array.isArray(targetsOut?.targets) ? targetsOut.targets : [];
      current.recent = (Array.isArray(workspacesOut?.workspaces) ? workspacesOut.workspaces : [])
        .filter((row) => row?.kind === 'ssh');
      current.busy = false;
    } catch (err) {
      flow().busy = false;
      flow().error = err?.message || String(err || 'ssh_targets_failed');
    }
    render();
  }

  async function close() {
    const current = flow();
    const attemptId = String(current.connectionAttemptId || '').trim();
    if (attemptId && current.step !== 'opened') {
      await getAppApi()?.cancelAgenticSshConnection?.({ connectionAttemptId: attemptId, reason: 'sheet_closed' }).catch(() => {});
    }
    current.open = false;
    render();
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
      current.connectionAttemptId = String(out?.connectionAttemptId || '');
      current.target = out?.target || null;
      current.path = String(out?.home || '/');
      current.step = 'folders';
      current.busy = false;
      await listDirectory(current.path);
    } catch (err) {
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
    try {
      const out = await getAppApi().listAgenticSshRemoteDirectory({
        connectionAttemptId: current.connectionAttemptId,
        path: remotePath || current.path,
        filter: current.filter,
        showHidden: current.showHidden,
        requestId
      });
      if (String(out?.connectionAttemptId || '') !== String(current.connectionAttemptId || '')
        || String(out?.requestId || '') !== String(current.directoryRequestId || '')) return;
      current.path = String(out?.path || current.path);
      current.parent = String(out?.parent || '');
      current.entries = Array.isArray(out?.entries) ? out.entries : [];
      current.truncated = out?.truncated === true;
      current.busy = false;
    } catch (err) {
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
      current.step = 'opened';
      current.open = false;
      workspace.applyAgenticWorkspaceSelection(out.workspace);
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
    workspace.applyAgenticWorkspaceSelection(workspaceRecord);
    render();
    try {
      const out = await getAppApi().reconnectAgenticWorkspace({ workspaceId: workspaceRecord.id });
      state.agenticWorkspaceConnectionState = String(out?.connection?.state || 'connected');
      await refreshApprovals();
      await refreshRuns({ render: false });
      await refreshGit({ render: false });
      flow().open = false;
    } catch (err) {
      state.agenticWorkspaceConnectionState = 'disconnected';
      state.agenticRunEvents = [{ type: 'workspace_error', message: err?.message || String(err || 'ssh_reconnect_failed') }];
    }
    render();
  }

  function handleConnectionState(event: any = {}) {
    const current = flow();
    const scope = String(event.workspaceId || '');
    if (scope === String(state.agenticWorkspaceId || '')) {
      state.agenticWorkspaceConnectionState = String(event.state || 'disconnected');
    }
    if (scope === String(current.connectionAttemptId || '') || (!current.connectionAttemptId && current.open && current.step === 'connecting')) {
      current.connectionAttemptId = scope || current.connectionAttemptId;
    }
    if (current.externalPrompt === true && event.state === 'connected') current.open = false;
    render();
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
      current.busy = false;
      current.error = err?.message || String(err || 'ssh_host_response_failed');
      render();
    }
  }

  async function workspaceAction(action) {
    const workspaceId = String(state.agenticWorkspaceId || '');
    if (!workspaceId) return;
    try {
      if (action === 'reconnect') {
        reset({ step: 'connecting', busy: true });
        render();
        const out = await getAppApi().reconnectAgenticWorkspace({ workspaceId });
        state.agenticWorkspaceConnectionState = String(out?.connection?.state || 'connected');
        flow().open = false;
      } else if (action === 'disconnect') {
        if (state.agenticRunning) {
          state.agenticRunEvents = [{ type: 'workspace_error', message: '실행 중인 Agentic 작업을 먼저 중지한 뒤 연결을 끊으세요.' }];
          render();
          return;
        }
        await getAppApi().disconnectAgenticWorkspace({ workspaceId });
        state.agenticWorkspaceConnectionState = 'disconnected';
      } else if (action === 'logs') {
        const out = await getAppApi().getAgenticSshConnectionLog({ workspaceId });
        reset({ step: 'logs', logs: Array.isArray(out?.entries) ? out.entries : [] });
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
      flow().open = false;
      render();
      return await workspace.selectAgenticWorkspace({ local: true });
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
    if (action === 'copy-logs') {
      const text = (flow().logs || []).map((row) => `${row.timestamp} ${row.phase} ${row.status}${row.code ? ` ${row.code}` : ''}`).join('\n');
      await navigator.clipboard?.writeText?.(text);
    }
  }

  function renderTargets(current) {
    return `
      <div class="agentic-ssh-quick-row">
        <input id="agenticSshQuickConnect" type="text" placeholder="user@host 또는 SSH config alias" autocomplete="off">
        <button type="button" data-agentic-ssh-action="quick-connect">연결</button>
      </div>
      <label class="agentic-ssh-save-profile"><input id="agenticSshSaveProfile" type="checkbox"><span>직접 입력한 대상을 앱 SSH 프로필에 저장</span></label>
      <div class="agentic-ssh-target-grid">
        <section><h4>최근 원격 폴더</h4><div class="agentic-ssh-list">
          ${current.recent.length ? current.recent.map((row) => `<div class="agentic-ssh-recent-row"><button type="button" data-agentic-ssh-action="recent" data-workspace-id="${escAttr(row.id)}"><strong>${esc(row.displayName)}</strong><span>${esc(row.targetLabel || '')} · ${esc(row.rootLabel || '')}</span></button><button type="button" class="secondary" data-agentic-ssh-action="pin-recent" data-workspace-id="${escAttr(row.id)}" aria-label="${row.pinned ? '고정 해제' : '최근 폴더 고정'}">${row.pinned ? '★' : '☆'}</button></div>`).join('') : '<p>최근에 연 원격 폴더가 없습니다.</p>'}
        </div></section>
        <section><h4>SSH 대상</h4><div class="agentic-ssh-list">
          ${current.targets.length ? current.targets.map((row) => `<button type="button" data-agentic-ssh-action="connect-target" data-target-id="${escAttr(row.id)}"${row.error ? ' disabled' : ''}><strong>${esc(row.label || row.alias || row.hostLabel)}</strong><span>${esc(row.username || '')}@${esc(row.hostLabel || '')}:${esc(String(row.port || 22))} · ${esc(row.transport || 'direct')} · ${esc(row.source === 'app_profile' ? '앱 저장' : 'SSH config')}</span>${row.unsupportedDirectives?.length ? `<small>미지원 설정: ${esc(row.unsupportedDirectives.join(', '))}</small>` : ''}${row.error ? `<small>${esc(row.error)}</small>` : ''}</button>`).join('') : '<p>~/.ssh/config에 저장된 대상이 없습니다.</p>'}
        </div></section>
      </div>
      <div class="agentic-ssh-sheet-footer"><button type="button" class="secondary" data-agentic-ssh-action="local">로컬 폴더 선택</button><button type="button" class="secondary" data-agentic-ssh-action="refresh">SSH config 새로고침</button></div>
    `;
  }

  function renderFolders(current) {
    return `
      <div class="agentic-ssh-folder-toolbar">
        <button type="button" class="secondary" data-agentic-ssh-action="parent"${current.parent ? '' : ' disabled'} aria-label="상위 폴더">↑</button>
        <input id="agenticSshRemotePath" type="text" value="${escAttr(current.path)}" aria-label="원격 폴더 절대경로" spellcheck="false">
        <button type="button" class="secondary" data-agentic-ssh-action="go-path">이동</button>
        <input id="agenticSshFolderFilter" type="search" value="${escAttr(current.filter)}" placeholder="폴더 필터">
        <button type="button" class="secondary" data-agentic-ssh-action="filter">필터</button>
        <button type="button" class="secondary" data-agentic-ssh-action="toggle-hidden">숨김 ${current.showHidden ? '끄기' : '보기'}</button>
      </div>
      <div class="agentic-ssh-folder-list" role="listbox" aria-label="원격 폴더">
        ${current.entries.length ? current.entries.map((entry) => `<button type="button" role="option" data-agentic-ssh-action="directory" data-path="${escAttr(entry.path)}"><span>📁</span><strong>${esc(entry.name)}</strong></button>`).join('') : '<p>표시할 하위 폴더가 없습니다.</p>'}
      </div>
      ${current.truncated ? '<p class="notice">항목이 많아 일부만 표시했습니다. 폴더 필터를 사용하세요.</p>' : ''}
      <div class="agentic-ssh-sheet-footer"><span>이 연결은 workspace를 닫거나 연결 끊기를 누를 때까지 유지됩니다.</span><button type="button" data-agentic-ssh-action="select-folder">이 폴더를 workspace로 열기</button></div>
    `;
  }

  function renderPrompt(current) {
    if (current.hostPrompt) {
      const prompt = current.hostPrompt;
      const mismatch = prompt.status === 'mismatch';
      return `<div class="agentic-ssh-prompt" role="alertdialog" aria-modal="true"><h4>${mismatch ? '호스트 키가 변경되었습니다' : '호스트 신뢰 확인'}</h4><p>${esc(prompt.host)}:${esc(String(prompt.port))} · ${esc(prompt.keyType)}</p><code>${esc(prompt.fingerprint)}</code>${mismatch ? `<p class="notice danger">기존 fingerprint: ${esc((prompt.trustedFingerprints || []).join(', '))}</p>` : ''}<div><button type="button" class="secondary" data-agentic-ssh-action="host-cancel">취소</button><button type="button" data-agentic-ssh-action="${mismatch ? 'host-replace' : 'host-trust'}">${mismatch ? '변경 확인 및 교체' : '신뢰하고 계속'}</button></div></div>`;
    }
    if (current.authPrompt) {
      const prompt = current.authPrompt;
      return `<div class="agentic-ssh-prompt" role="dialog" aria-modal="true"><h4>${esc(prompt.title || 'SSH 인증')}</h4>${prompt.instructions ? `<p>${esc(prompt.instructions)}</p>` : ''}${(prompt.prompts || []).map((row, index) => `<label><span>${esc(row.text || `응답 ${index + 1}`)}</span><input data-agentic-ssh-auth-answer type="${row.echo ? 'text' : 'password'}" autocomplete="off"></label>`).join('')}<button type="button" data-agentic-ssh-action="auth-submit">계속</button></div>`;
    }
    return '';
  }

  function renderHtml() {
    const current = flow();
    if (!current.open) return '';
    const body = current.step === 'folders'
      ? renderFolders(current)
      : current.step === 'logs'
        ? `<pre class="agentic-ssh-log">${esc((current.logs || []).map((row) => `${row.timestamp} ${row.phase} ${row.status}${row.code ? ` ${row.code}` : ''}`).join('\n') || '연결 로그가 없습니다.')}</pre><div class="agentic-ssh-sheet-footer"><span>인증 값, key 경로, ProxyCommand 원문은 로그에서 제외됩니다.</span><button type="button" class="secondary" data-agentic-ssh-action="copy-logs">로그 복사</button></div>`
        : current.step === 'connecting'
          ? '<div class="agentic-ssh-progress"><span class="spinner"></span><strong>SSH 연결 중…</strong><p>DNS → transport → host 확인 → 인증 → SFTP 순서로 연결합니다.</p></div>'
          : renderTargets(current);
    return `
      <div class="agentic-ssh-sheet-backdrop" data-agentic-ssh-sheet>
        <section class="agentic-ssh-sheet" role="dialog" aria-modal="true" aria-labelledby="agenticSshSheetTitle">
          <header><div><span class="eyebrow">REMOTE WORKSPACE</span><h3 id="agenticSshSheetTitle">SSH로 workspace 열기</h3></div><button type="button" class="icon-btn" data-agentic-ssh-action="close" aria-label="닫기">×</button></header>
          ${current.error ? `<p class="notice danger">${esc(current.error)}</p>` : ''}
          ${body}
          ${current.busy && current.step !== 'connecting' ? '<div class="agentic-ssh-busy" aria-live="polite">처리 중…</div>' : ''}
          ${renderPrompt(current)}
        </section>
      </div>
    `;
  }

  return {
    open,
    close,
    handleAction,
    workspaceAction,
    handleConnectionState,
    handleAuthPrompt,
    handleHostPrompt,
    renderHtml
  };
}

module.exports = { createAgenticSshConnectionSheet };
