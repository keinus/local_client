function canChooseComputerWindow(state) {
  const policy = state.agenticWorkspacePolicy;
  return Boolean(state.agenticWorkspaceId) && state.agenticWorkspaceKind === 'local'
    && policy?.writeMode !== 'deny' && policy?.executeMode !== 'deny' && !state.agenticRunning
    && !state.agenticCanceling && !state.agenticRuns?.some(run =>
      (run.threadId || run.thread_id) === state.agenticThreadId);
}

function selectedComputerWindow(state) {
  const selection = state.agenticComputerSelection;
  return selection && selection.workspaceId === state.agenticWorkspaceId
    && selection.generation === state.agenticWorkspaceGeneration && selection.threadId === state.agenticThreadId
    ? selection.target : null;
}

function chooseComputerWindow(state, api, render) {
  if (!api?.listAgenticComputerWindows || !canChooseComputerWindow(state)) return;
  const scope = { workspaceId: state.agenticWorkspaceId, generation: state.agenticWorkspaceGeneration,
    threadId: state.agenticThreadId };
  const dialog = document.createElement('dialog');
  dialog.className = 'agentic-computer-picker';
  dialog.setAttribute('aria-labelledby', 'computerWindowTitle');
  dialog.innerHTML = `
    <header><h2 id="computerWindowTitle">제어할 창 선택</h2>
      <button type="button" class="secondary slim-btn" data-refresh>새로고침</button></header>
    <p>이번 실행에서만 창 하나를 제어합니다. 첫 조회를 승인하면 창의 텍스트가 모델로 전송됩니다. 버튼 실행과 텍스트 교체는 매번 확인합니다.</p>
    <div role="status"></div>
    <button type="button" class="secondary" data-install hidden>패키지 ZIP 설치</button>
    <div class="computer-window-list"></div>
    <footer><span>긴급 정지 · Ctrl+Alt+Shift+F12</span>
      <button type="button" class="secondary" data-cancel>취소</button>
      <button type="button" data-confirm disabled>선택</button></footer>`;
  const refresh = dialog.querySelector<HTMLButtonElement>('[data-refresh]');
  const confirm = dialog.querySelector<HTMLButtonElement>('[data-confirm]');
  const install = dialog.querySelector<HTMLButtonElement>('[data-install]');
  const list = dialog.querySelector('.computer-window-list');
  const status = dialog.querySelector('[role="status"]');
  let selected;
  async function load() {
    selected = null;
    install.hidden = true;
    list.replaceChildren();
    refresh.disabled = confirm.disabled = true;
    status.textContent = '열린 창을 찾고 있습니다…';
    try {
      const result = await api.listAgenticComputerWindows();
      if (!dialog.open) return;
      if (result.error || !result.windows.length) {
        const reasons = {
          missing: 'Windows 제어 패키지가 없습니다.',
          incompatible: '이 앱과 설치된 패키지의 버전이 맞지 않습니다.',
          corrupt: '설치된 패키지가 손상되었습니다.',
          busy: '다른 작업에서 컴퓨터 제어를 사용하고 있습니다.',
          unsupported: 'Windows x64에서만 사용할 수 있습니다.',
          failed: '창 목록을 가져오지 못했습니다. 패키지를 확인하세요.'
        };
        status.textContent = reasons[result.error] || '선택할 창이 없습니다. 프로그램을 열고 새로고침하세요.';
        if (result.file && api.installAgenticComputerUse) {
          status.textContent += ' 배포 파일에서 ' + result.file + '을 선택하세요.';
          install.hidden = false;
        }
        return;
      }
      status.textContent = 'Windows-MCP ' + result.version;
      for (const target of result.windows) {
        const label = document.createElement('label');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'computer-window';
        const title = document.createElement('strong');
        title.textContent = target.title;
        const details = document.createElement('small');
        details.textContent = target.app + ' · PID ' + target.pid;
        radio.onchange = () => { selected = target; confirm.disabled = false; };
        label.append(radio, title, details);
        list.append(label);
      }
    } catch {
      status.textContent = '창 목록을 가져오지 못했습니다. 다시 시도하세요.';
    } finally {
      refresh.disabled = false;
    }
  }
  install.onclick = async () => {
    const previous = status.textContent;
    refresh.disabled = install.disabled = true;
    status.textContent = 'ZIP을 선택하면 무결성 검사 후 설치합니다. 설치에 몇 분 걸릴 수 있습니다.';
    try {
      const result = await api.installAgenticComputerUse();
      if (!dialog.open) return;
      if (result.ok) return await load();
      status.textContent = result.canceled ? previous
        : result.error === 'checksum' ? '파일이 배포본과 일치하지 않습니다. 지정된 ZIP을 다시 선택하세요.'
        : result.error === 'busy' ? '컴퓨터 제어 작업이 끝난 후 다시 시도하세요.'
        : '설치하지 못했습니다. 파일과 설치 폴더의 쓰기 권한을 확인하세요.';
    } catch {
      status.textContent = '패키지 설치 요청에 실패했습니다.';
    } finally {
      refresh.disabled = install.disabled = false;
    }
  };
  refresh.onclick = load;
  dialog.querySelector<HTMLButtonElement>('[data-cancel]').onclick = () => dialog.close();
  confirm.onclick = () => {
    dialog.close();
    if (!selected || !canChooseComputerWindow(state) || scope.workspaceId !== state.agenticWorkspaceId
      || scope.threadId !== state.agenticThreadId || scope.generation !== state.agenticWorkspaceGeneration) return;
    state.agenticComputerSelection = { ...scope, target: selected };
    render({ preserveMessages: true });
    document.getElementById('agenticTaskPrompt')?.focus();
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  void load();
}

module.exports = { canChooseComputerWindow, selectedComputerWindow, chooseComputerWindow };
