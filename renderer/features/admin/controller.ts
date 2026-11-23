const { confirmAdminAction, confirmAdminSkillDiscard } = require('./interaction');
function createAdminController({
  state,
  getAppApi,
  configForm,
  adminView,
  jobsView,
  agenticAdminView,
  modelService,
  applyInitialChatDefaults,
  syncChatControls,
  renderKnowledgeSummary,
  renderWorkspaceSidebar,
  renderWorkspaceConversation,
  renderStatusSummary,
  setInfo,
  refreshJobs
}) {
  const {
    syncConfigForm,
    readConfigForm,
    buildModelCatalogRequestFromForm,
    currentProfileId
  } = configForm;
  const {
    renderAdminUi,
    renderAdminOverview,
    renderAdminModelCatalog,
    renderTokenMeta,
    showAdminNotice
  } = adminView;
  const {
    renderOpsSummary,
    renderAdminVectorStatus,
    renderAdminVectorProgress,
    formatCompactJobDuration
  } = jobsView;
  const {
    renderAdminSkills,
    renderAdminMcpUi,
    adminMcpInstalledRows,
    adminMcpRowById,
    adminSkillByKey,
    defaultSkillTemplate
  } = agenticAdminView;
  const {
    refreshRuntimeModels,
    refreshAdminModelCatalog
  } = modelService;
  let connectionPreviewTimer;

  async function refreshAdminSkills(options = {}) {
    if (typeof getAppApi().listAgenticSkills !== 'function') return;
    state.adminSkillsLoading = true;
    state.adminSkillsError = '';
    renderAdminSkills();
    try {
      const out = await getAppApi().listAgenticSkills();
      state.adminSkills = Array.isArray(out?.skills) ? out.skills : [];
      if (typeof getAppApi().listAgenticSkillPacks === 'function') {
        const packOut = await getAppApi().listAgenticSkillPacks();
        state.adminSkillPacks = Array.isArray(packOut?.packs) ? packOut.packs : [];
      }
      if (options.selectKey) {
        state.adminSelectedSkillKey = String(options.selectKey || '');
      }
      if (state.adminSelectedSkillKey && !adminSkillByKey(state.adminSelectedSkillKey)) {
        state.adminSelectedSkillKey = '';
        state.adminSkillEditor = null;
      }
    } catch (err) {
      state.adminSkillsError = err?.message || String(err || 'skills_load_failed');
    } finally {
      state.adminSkillsLoading = false;
      renderAdminSkills();
    }
  }

  async function installAdminSuperpowersSkillPack() {
    if (typeof getAppApi().installSuperpowersSkillPack !== 'function') {
      showAdminNotice('Superpowers install API is unavailable.', 'danger');
      return;
    }
    state.adminSkillPackBusy = true;
    renderAdminSkills();
    try {
      const out = await getAppApi().installSuperpowersSkillPack();
      state.adminSkillPacks = Array.isArray(out?.packs) ? out.packs : [];
      await refreshAdminSkills();
      showAdminNotice(out?.updated ? 'Superpowers를 업데이트했습니다.' : 'Superpowers를 설치했습니다.', 'good');
    } catch (err) {
      showAdminNotice(`Superpowers 설치 실패: ${err.message}`, 'danger');
    } finally {
      state.adminSkillPackBusy = false;
      renderAdminSkills();
    }
  }

  async function refreshAdminAgenticTools(options: any = {}) {
    if (state.adminAgenticToolLoading) return;
    state.adminAgenticToolLoading = true;
    state.adminAgenticToolError = '';
    renderAdminUi();
    try {
      if (options.setupCodex === true) await getAppApi().setupAgenticCodexSandbox();
      if (typeof getAppApi().getAgenticToolConfig === 'function') {
        const out = await getAppApi().getAgenticToolConfig();
        state.adminAgenticToolConfig = out?.agentic || null;
        state.adminAgenticToolDiagnostics = out?.diagnostics || null;
      }
      if (typeof getAppApi().listAgenticProcesses === 'function') {
        const out = await getAppApi().listAgenticProcesses({
          workspaceId: state.agenticWorkspaceId || ''
        });
        state.adminAgenticProcesses = Array.isArray(out?.processes) ? out.processes : [];
      }
    } catch (err) {
      state.adminAgenticToolError = err?.message || String(err || 'agentic_tools_load_failed');
    } finally {
      state.adminAgenticToolLoading = false;
      renderAdminUi();
    }
  }

  async function refreshAdminAgenticMcp(options = {}) {
    const force = options.force === true;
    state.adminAgenticMcpBusy = true;
    if (!force) state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      const [installations, status] = await Promise.all([
        typeof getAppApi()?.listAgenticMcpInstallations === 'function'
          ? getAppApi().listAgenticMcpInstallations()
          : Promise.resolve(null),
        typeof getAppApi()?.getAgenticMcpStatus === 'function'
          ? getAppApi().getAgenticMcpStatus()
          : Promise.resolve(null)
      ]);
      state.adminAgenticMcpInstallations = installations;
      state.adminAgenticMcpStatus = status;
      const rows = adminMcpInstalledRows();
      if (rows.length && !rows.some((row) => row.id === state.adminAgenticMcpSelectedServerId)) {
        state.adminAgenticMcpSelectedServerId = rows[0].id;
      }
      state.adminAgenticMcpError = '';
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_refresh_failed');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function reloadAdminAgenticMcp() {
    if (typeof getAppApi()?.reloadAgenticMcp !== 'function') return;
    state.adminAgenticMcpBusy = true;
    state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      state.adminAgenticMcpStatus = await getAppApi().reloadAgenticMcp();
      if (typeof getAppApi()?.listAgenticMcpInstallations === 'function') {
        state.adminAgenticMcpInstallations = await getAppApi().listAgenticMcpInstallations();
      }
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_reload_failed');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function testAdminAgenticMcpServer(serverIdInput = '') {
    if (typeof getAppApi()?.testAgenticMcpServer !== 'function') return;
    const serverId = String(serverIdInput || document.getElementById('adminAgenticMcpTestServerId')?.value || state.adminAgenticMcpSelectedServerId || '').trim();
    const editorText = String(document.getElementById('adminAgenticMcpJson')?.value || state.adminAgenticMcpJsonDraft || '').trim();
    let draftServer = null;
    if (editorText || state.adminMcpJsonDirty) {
      try {
        const parsed = JSON.parse(editorText);
        draftServer = (Array.isArray(parsed?.servers) ? parsed.servers : [])
          .find((server) => String(server?.id || server?.name || '').trim() === serverId) || null;
      } catch {
        state.adminAgenticMcpError = 'MCP JSON 형식이 올바르지 않습니다. 수정하거나 초안을 되돌린 뒤 테스트하세요.';
        renderAdminMcpUi();
        return;
      }
    }
    if (!serverId) {
      state.adminAgenticMcpError = 'MCP server id를 입력하세요.';
      renderAdminMcpUi();
      return;
    }
    state.adminAgenticMcpSelectedServerId = serverId;
    state.adminAgenticMcpBusy = true;
    state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      const out = await getAppApi().testAgenticMcpServer({
        serverId,
        ...(draftServer ? { server: draftServer } : {})
      });
      const previousServers = Array.isArray(state.adminAgenticMcpStatus?.servers)
        ? state.adminAgenticMcpStatus.servers
        : [];
      const testedServer = {
        ...(out?.server || { id: serverId, title: serverId }),
        available: out?.ok === true,
        serverVersion: out?.serverVersion || null,
        tools: out?.tools || 0,
        resources: out?.resources || 0,
        resourceTemplates: out?.resourceTemplates || 0,
        prompts: out?.prompts || 0,
        error: out?.error || '',
        stderr: out?.stderr || ''
      };
      state.adminAgenticMcpStatus = {
        ok: out?.ok === true,
        enabled: true,
        servers: previousServers.some((server) => server.id === serverId)
          ? previousServers.map((server) => server.id === serverId ? testedServer : server)
          : [...previousServers, testedServer]
      };
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_test_failed');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function installAdminAgenticMcpZip() {
    if (typeof getAppApi()?.selectFile !== 'function' || typeof getAppApi()?.installAgenticMcpZip !== 'function') return;
    const picked = await getAppApi().selectFile({
      title: 'Import MCP ZIP',
      buttonLabel: 'Install',
      filters: [{ name: 'MCP ZIP', extensions: ['zip'] }]
    });
    if (picked?.canceled || !picked?.path) return;
    state.adminAgenticMcpBusy = true;
    state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      const out = await getAppApi().installAgenticMcpZip({ zipPath: picked.path });
      if (out?.configSnapshot) {
        state.configSnapshot = out.configSnapshot;
        state.adminAgenticMcpJsonDraft = '';
        state.adminMcpJsonDirty = false;
        syncChatControls();
        configForm.syncMcpConfig();
      }
      state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
      if (out?.test) {
        state.adminAgenticMcpStatus = {
          ok: out.test.ok === true,
          enabled: true,
          servers: [{
            ...(out.test.server || out.server || {}),
            available: out.test.ok === true,
            tools: out.test.tools || 0,
            resources: out.test.resources || 0,
            resourceTemplates: out.test.resourceTemplates || 0,
            prompts: out.test.prompts || 0,
            error: out.test.error || '',
            stderr: out.test.stderr || ''
          }]
        };
      }
      state.adminAgenticMcpSelectedServerId = String(out?.server?.id || out?.installation?.serverId || '');
      showAdminNotice(out?.test?.ok === true ? 'MCP ZIP 설치와 연결 확인을 완료했습니다.' : 'MCP ZIP은 설치됐지만 연결 확인에 실패했습니다. 서버 테스트를 다시 실행하세요.', out?.test?.ok === true ? 'good' : 'warning');
      await refreshAdminAgenticMcp({ force: true });
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_install_failed');
      showAdminNotice(`MCP ZIP 설치 실패: ${state.adminAgenticMcpError}`, 'danger');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function setAdminAgenticMcpEnabled(enabled) {
    if (typeof getAppApi()?.setAgenticMcpEnabled !== 'function') return;
    state.adminAgenticMcpBusy = true;
    state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      const out = await getAppApi().setAgenticMcpEnabled({ enabled: enabled === true });
      if (out?.configSnapshot) {
        state.configSnapshot = out.configSnapshot;
        state.adminAgenticMcpJsonDraft = '';
        state.adminMcpJsonDirty = false;
        configForm.syncMcpConfig();
      }
      state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
      await refreshAdminAgenticMcp({ force: true });
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_toggle_failed');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function setAdminAgenticMcpServerEnabled(serverId, enabled) {
    if (typeof getAppApi()?.setAgenticMcpServerEnabled !== 'function') return;
    const id = String(serverId || '').trim();
    if (!id) return;
    state.adminAgenticMcpSelectedServerId = id;
    state.adminAgenticMcpBusy = true;
    state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      const out = await getAppApi().setAgenticMcpServerEnabled({ serverId: id, enabled: enabled === true });
      if (out?.configSnapshot) {
        state.configSnapshot = out.configSnapshot;
        state.adminAgenticMcpJsonDraft = '';
        state.adminMcpJsonDirty = false;
        configForm.syncMcpConfig();
      }
      state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
      await refreshAdminAgenticMcp({ force: true });
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_server_toggle_failed');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function setAdminAgenticMcpServerRagSearchEnabled(serverId, enabled) {
    if (typeof getAppApi()?.setAgenticMcpServerRagSearchEnabled !== 'function') return;
    const id = String(serverId || '').trim();
    if (!id) return;
    state.adminAgenticMcpSelectedServerId = id;
    state.adminAgenticMcpBusy = true;
    state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      const out = await getAppApi().setAgenticMcpServerRagSearchEnabled({ serverId: id, enabled: enabled === true });
      if (out?.configSnapshot) {
        state.configSnapshot = out.configSnapshot;
        state.adminAgenticMcpJsonDraft = '';
        state.adminMcpJsonDirty = false;
        configForm.syncMcpConfig();
      }
      state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
      await refreshAdminAgenticMcp({ force: true });
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_server_rag_search_toggle_failed');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function removeAdminAgenticMcpServer(serverId) {
    if (typeof getAppApi()?.removeAgenticMcpServer !== 'function') return;
    const id = String(serverId || '').trim();
    if (!id) return;
    const row = adminMcpRowById(id);
    const title = String(row?.title || id);
    const packageRoot = String(row?.packageRoot || '').trim();
    const confirmText = packageRoot
      ? `${title} 서버 설정과 다음 관리 패키지 폴더를 삭제합니다. 이 작업은 되돌릴 수 없습니다:\n${packageRoot}`
      : `${title} 서버 설정을 삭제합니다. 직접 추가한 원본 파일은 유지됩니다.`;
    if (!await confirmAdminAction({ title: 'MCP 서버 삭제', message: confirmText, confirmLabel: '서버 삭제', danger: true })) return;
    state.adminAgenticMcpBusy = true;
    state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      const out = await getAppApi().removeAgenticMcpServer({ serverId: id });
      if (out?.configSnapshot) {
        state.configSnapshot = out.configSnapshot;
        state.adminAgenticMcpJsonDraft = '';
        state.adminMcpJsonDirty = false;
        configForm.syncMcpConfig();
      }
      state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
      if (state.adminAgenticMcpSelectedServerId === id) {
        state.adminAgenticMcpSelectedServerId = '';
        state.adminMcpDetailsOpen = false;
      }
      if (out?.ok === false) {
        const cleanupPath = String(out?.packageDir || '').trim();
        const message = out?.error || (cleanupPath
          ? `MCP server config was removed, but the managed package folder remains. Path: ${cleanupPath}`
          : 'MCP server config was removed, but managed package cleanup failed.');
        await refreshAdminAgenticMcp({ force: true });
        state.adminAgenticMcpError = message;
        renderAdminMcpUi();
        showAdminNotice(message, 'danger');
        if (cleanupPath && typeof getAppApi()?.openPathInExplorer === 'function') {
          try {
            await getAppApi().openPathInExplorer({ path: cleanupPath });
          } catch (openErr) {
            showAdminNotice(`Explorer open failed: ${openErr?.message || openErr}. Path: ${cleanupPath}`, 'danger');
          }
        }
        return;
      }
      showAdminNotice('MCP 서버를 삭제했습니다.', 'good');
      await refreshAdminAgenticMcp({ force: true });
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_remove_failed');
      showAdminNotice(`MCP 서버 삭제 실패: ${state.adminAgenticMcpError}`, 'danger');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  function linesFromTextarea(id) {
    return String(document.getElementById(id)?.value || '')
      .split(/\r?\n/g)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  async function saveManualAdminAgenticMcpServer() {
    if (typeof getAppApi()?.saveAgenticMcpServer !== 'function') return;
    const id = String(document.getElementById('adminMcpManualId')?.value || '').trim();
    const command = String(document.getElementById('adminMcpManualCommand')?.value || '').trim();
    if (!id || !command) {
      state.adminAgenticMcpError = '서버 ID와 실행 명령을 입력하세요. 입력한 내용은 유지됩니다.';
      renderAdminMcpUi();
      document.getElementById(!id ? 'adminMcpManualId' : 'adminMcpManualCommand')?.focus();
      return;
    }
    try {
      const server = {
        id,
        title: String(document.getElementById('adminMcpManualTitle')?.value || id).trim() || id,
        enabled: true,
        type: 'stdio',
        command,
        args: linesFromTextarea('adminMcpManualArgs'),
        cwd: String(document.getElementById('adminMcpManualCwd')?.value || '').trim(),
        envFromHost: linesFromTextarea('adminMcpManualEnvFromHost'),
        autoApproveReadOnly: Boolean(document.getElementById('adminMcpManualAutoApprove')?.checked),
        ragSearchEnabled: Boolean(document.getElementById('adminMcpManualRagSearch')?.checked)
      };
      state.adminAgenticMcpBusy = true;
      state.adminAgenticMcpError = '';
      renderAdminMcpUi();
      const out = await getAppApi().saveAgenticMcpServer({ server });
      if (out?.configSnapshot) {
        state.configSnapshot = out.configSnapshot;
        state.adminAgenticMcpJsonDraft = '';
        state.adminMcpJsonDirty = false;
        configForm.syncMcpConfig();
      }
      state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
      state.adminAgenticMcpSelectedServerId = id;
      state.adminAgenticMcpManualOpen = false;
      state.adminMcpManualDraft = {};
      showAdminNotice('MCP 서버를 추가했습니다. 테스트로 연결을 확인하세요.', 'good');
      await refreshAdminAgenticMcp({ force: true });
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_save_failed');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function installAdminAgenticMcpManifest() {
    if (typeof getAppApi()?.installAgenticMcpManifest !== 'function') return;
    const manifestJson = String(document.getElementById('adminMcpManifestJson')?.value || state.adminAgenticMcpManifestDraft || '').trim();
    if (!manifestJson) {
      state.adminAgenticMcpError = 'Manifest JSON을 입력하세요.';
      renderAdminMcpUi();
      return;
    }
    try { JSON.parse(manifestJson); } catch {
      state.adminAgenticMcpError = 'Manifest JSON 형식을 확인하세요. 속성 이름과 문자열에는 큰따옴표가 필요합니다.';
      renderAdminMcpUi();
      document.getElementById('adminMcpManifestJson')?.focus();
      return;
    }
    state.adminAgenticMcpBusy = true;
    state.adminAgenticMcpError = '';
    renderAdminMcpUi();
    try {
      const out = await getAppApi().installAgenticMcpManifest({ manifestJson });
      if (out?.configSnapshot) {
        state.configSnapshot = out.configSnapshot;
        state.adminAgenticMcpJsonDraft = '';
        state.adminMcpJsonDirty = false;
        state.adminAgenticMcpManifestDraft = '';
        configForm.syncMcpConfig();
      }
      state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
      state.adminAgenticMcpStatus = out?.test
        ? {
            ok: out.test.ok === true,
            enabled: true,
            servers: [{
              ...(out.test.server || out.server || {}),
              available: out.test.ok === true,
              tools: out.test.tools || 0,
              resources: out.test.resources || 0,
              resourceTemplates: out.test.resourceTemplates || 0,
              prompts: out.test.prompts || 0,
              error: out.test.error || '',
              stderr: out.test.stderr || ''
            }]
          }
        : state.adminAgenticMcpStatus;
      state.adminAgenticMcpSelectedServerId = String(out?.server?.id || out?.installation?.serverId || '');
      state.adminAgenticMcpManifestOpen = false;
      showAdminNotice(out?.test?.ok === true ? 'MCP Manifest 설치와 연결 확인을 완료했습니다.' : 'MCP Manifest는 설치됐지만 연결 확인에 실패했습니다. 서버 테스트를 다시 실행하세요.', out?.test?.ok === true ? 'good' : 'warning');
      await refreshAdminAgenticMcp({ force: true });
    } catch (err) {
      state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_manifest_install_failed');
      showAdminNotice(`MCP Manifest 설치 실패: ${state.adminAgenticMcpError}`, 'danger');
    } finally {
      state.adminAgenticMcpBusy = false;
      renderAdminMcpUi();
    }
  }

  async function killAdminAgenticProcess(processId) {
    const id = String(processId || '').trim();
    if (!id || typeof getAppApi().killAgenticProcess !== 'function') return;
    try {
      await getAppApi().killAgenticProcess({ processId: id });
      await refreshAdminAgenticTools();
      showAdminNotice('프로세스 종료를 요청했습니다.', 'good');
    } catch (err) {
      showAdminNotice(`프로세스 종료 실패: ${err.message}`, 'danger');
    }
  }

  let skillRequest = 0;
  async function openAdminSkill(skillKey, mode = 'view') {
    if (!await confirmAdminSkillDiscard(state)) return;
    const request = ++skillRequest;
    const skill = adminSkillByKey(skillKey);
    if (!skill || typeof getAppApi().getAgenticSkill !== 'function') return;
    state.adminSelectedSkillKey = skillKey;
    try {
      const out = await getAppApi().getAgenticSkill({
        name: skill.name,
        origin: skill.origin
      });
      if (request !== skillRequest) return;
      const full = out?.skill || {};
      state.adminSkillEditorError = '';
      state.adminSkillEditor = {
        key: skillKey,
        mode: mode === 'edit' && full.editable ? 'edit' : 'view',
        name: full.name || skill.name,
        origin: full.origin || skill.origin,
        title: full.title || skill.title || full.name || skill.name,
        description: full.description || skill.description || '',
        editable: full.editable === true,
        documentView: 'preview',
        originalName: full.name || skill.name,
        originalContent: String(full.content || ''),
        content: String(full.content || '')
      };
      renderAdminSkills();
    } catch (err) {
      showAdminNotice(`Skill 불러오기 실패: ${err.message}`, 'danger');
    }
  }

  async function beginNewAdminSkill() {
    if (!await confirmAdminSkillDiscard(state)) return;
    ++skillRequest;
    state.adminSkillEditorError = '';
    state.adminSelectedSkillKey = '';
    state.adminSkillEditor = {
      key: '',
      mode: 'create',
      name: '',
      origin: 'user',
      originalName: '',
      originalContent: defaultSkillTemplate(),
      content: defaultSkillTemplate()
    };
    renderAdminSkills();
    document.getElementById('adminSkillNameInput')?.focus();
  }

  async function saveAdminSkillEditor() {
    if (state.adminSkillSaving) return;
    if (typeof getAppApi().saveAgenticSkill !== 'function') return;
    const editor = state.adminSkillEditor || {};
    const name = String(document.getElementById('adminSkillNameInput')?.value ?? editor.name ?? '').trim();
    const content = String(document.getElementById('adminSkillContentInput')?.value ?? editor.content ?? '');
    const overwrite = editor.mode === 'edit' || Boolean(document.getElementById('adminSkillOverwriteInput')?.checked);
    if (editor.mode === 'create' && overwrite && !await confirmAdminAction({ title: '같은 이름의 Skill 덮어쓰기', message: `${name}의 기존 내용이 교체됩니다.`, confirmLabel: '덮어쓰기', danger: true })) return;
    if (!name || !content.trim()) {
      state.adminSkillEditorError = 'Skill 이름과 본문을 입력하세요.';
      renderAdminSkills();
      document.getElementById(!name ? 'adminSkillNameInput' : 'adminSkillContentInput')?.focus();
      return;
    }
    state.adminSkillSaving = true;
    state.adminSkillEditorError = '';
    renderAdminSkills();
    try {
      const out = await getAppApi().saveAgenticSkill({ name, content, overwrite });
      const key = `user:${out?.skill?.name || name}`;
      state.adminSelectedSkillKey = key;
      state.adminSkillEditor = null;
      await refreshAdminSkills({ selectKey: key });
      await openAdminSkill(key, 'view');
      showAdminNotice('Skill을 저장했습니다.', 'good');
    } catch (err) {
      state.adminSkillEditorError = `Skill 저장 실패: ${err.message}`;
      showAdminNotice(state.adminSkillEditorError, 'danger');
    } finally {
      state.adminSkillSaving = false;
      renderAdminSkills();
    }
  }

  async function importAdminSkillFolder() {
    if (typeof getAppApi().selectDirectory !== 'function' || typeof getAppApi().importAgenticSkillFolder !== 'function') {
      showAdminNotice('Skill import API is unavailable.', 'danger');
      return;
    }
    try {
      const out = await getAppApi().selectDirectory({
        title: 'Select skill folder',
        buttonLabel: 'Import skill'
      });
      if (out?.canceled || !out?.path) return;
      const folderName = String(out.path).replace(/\\/g, '/').split('/').filter(Boolean).pop();
      const exists = state.adminSkills?.some(skill => skill.origin === 'user' && skill.name === folderName);
      const overwrite = exists ? await confirmAdminAction({ title: '기존 Skill을 덮어쓸까요?', message: `${folderName}의 기존 내용이 교체됩니다.`, confirmLabel: '덮어쓰기', danger: true }) : false;
      if (exists && !overwrite) return;
      const imported = await getAppApi().importAgenticSkillFolder({
        sourceDir: out.path,
        overwrite
      });
      const key = `user:${imported?.skill?.name || ''}`;
      await refreshAdminSkills({ selectKey: key });
      if (key !== 'user:') await openAdminSkill(key, 'view');
      showAdminNotice('Skill을 가져왔습니다.', 'good');
    } catch (err) {
      showAdminNotice(`Skill 가져오기 실패: ${err.message}`, 'danger');
    }
  }

  async function deleteAdminSkill(skillKey) {
    const skill = adminSkillByKey(skillKey);
    if (!skill || skill.origin !== 'user' || typeof getAppApi().deleteAgenticSkill !== 'function') return;
    if (!await confirmAdminAction({ title: '사용자 Skill 삭제', message: `${skill.name}의 파일이 삭제됩니다. 이 작업은 되돌릴 수 없습니다.`, confirmLabel: 'Skill 삭제', danger: true })) return;
    try {
      await getAppApi().deleteAgenticSkill({ name: skill.name });
      if (state.adminSelectedSkillKey === skillKey) {
        state.adminSelectedSkillKey = '';
        state.adminSkillEditor = null;
      }
      await refreshAdminSkills();
      showAdminNotice('Skill을 삭제했습니다.', 'good');
    } catch (err) {
      showAdminNotice(`Skill 삭제 실패: ${err.message}`, 'danger');
    }
  }

  async function toggleAdminSkillPinned(skillKey) {
    const skill = adminSkillByKey(skillKey);
    if (!skill || skill.origin !== 'user' || typeof getAppApi().setAgenticSkillPinned !== 'function') return;
    try {
      await getAppApi().setAgenticSkillPinned({ name: skill.name, pinned: skill.pinned !== true });
      await refreshAdminSkills();
      showAdminNotice(skill.pinned ? 'Skill 고정을 해제했습니다.' : 'Skill을 고정했습니다.', 'good');
    } catch (err) {
      showAdminNotice(`Skill 고정 변경 실패: ${err.message}`, 'danger');
    }
  }

  async function toggleBuiltinAdminSkill(skillKey) {
    const skill = adminSkillByKey(skillKey);
    if (!skill || skill.origin !== 'builtin' || typeof getAppApi().setBuiltinAgenticSkillEnabled !== 'function') return;
    try {
      const enabled = skill.enabled === false;
      await getAppApi().setBuiltinAgenticSkillEnabled({ name: skill.name, enabled });
      await refreshAdminSkills();
      showAdminNotice(enabled ? '기본 Skill을 사용하도록 설정했습니다.' : '기본 Skill 사용을 중지했습니다.', 'good');
    } catch (err) {
      showAdminNotice(`Skill 사용 상태 변경 실패: ${err.message}`, 'danger');
    }
  }

  async function refreshConfig({ discardMcpDraft = false } = {}) {
    state.configSnapshot = await getAppApi().getRuntimeConfig();
    if (discardMcpDraft) {
      state.adminAgenticMcpJsonDraft = '';
      state.adminMcpJsonDirty = false;
    }
    applyInitialChatDefaults(state.configSnapshot.saved || state.configSnapshot.applied);
    syncChatControls();
    syncConfigForm();
    renderKnowledgeSummary();
    renderOpsSummary();
    setInfo('opsRawConfig', state.configSnapshot);
    showAdminNotice(
      state.configSnapshot.restartRequired
        ? '일부 저장된 설정이 현재 실행 프로세스와 다릅니다. 재시작이 필요한 항목이 남아 있습니다.'
        : '',
      state.configSnapshot.restartRequired ? 'warning' : 'good'
    );
    renderAdminOverview();
  }

  async function refreshStatus() {
    state.status = await getAppApi().getStatus();
    renderKnowledgeSummary();
    renderWorkspaceSidebar();
    renderWorkspaceConversation();
    renderOpsSummary();
    renderStatusSummary();
    renderAdminOverview();
    renderAdminVectorStatus();
  }

  async function refreshTokenMeta() {
    const profileId = currentProfileId();
    state.tokenMeta = await getAppApi().upstreamTokenMeta({ profileId });
    renderTokenMeta();
  }

  async function checkAdminConnection() {
    const upstream = state.configSnapshot?.applied?.upstream || {};
    const baseUrl = String(upstream.baseUrl || '').trim();
    const profileId = upstream.profileId || 'default';
    if (!baseUrl) {
      showAdminNotice('서버 주소를 저장한 뒤 연결을 확인하세요.', 'warning');
      return;
    }
    const startedAt = performance.now();
    try {
      // No form overrides: the IPC handler uses the running server, paths and stored credential.
      const result = await getAppApi().listProviderModels();
      if (result?.error || result?.fallbackReason || !result?.sourceUrl) {
        throw new Error(result?.error || (result?.fallbackReason === 'model_catalog_empty' ? '서버의 모델 목록이 비어 있습니다.' : '모델 목록을 확인할 수 없습니다.'));
      }
      const latencyMs = Math.round(performance.now() - startedAt);
      state.adminConnectionCheck = { baseUrl, profileId, ok: true, latencyMs, checkedAt: Date.now() };
      showAdminNotice(`적용된 서버에서 모델 목록을 확인했습니다. 응답 시간 ${latencyMs} ms`, 'good');
    } catch (err) {
      state.adminConnectionCheck = { baseUrl, profileId, ok: false, checkedAt: Date.now() };
      showAdminNotice(`서버 연결 확인 실패: ${err.message}`, 'danger');
    }
    renderAdminOverview();
  }

  function scheduleAdminConnectionPreview({ retry = false, tokenChanged = false } = {}) {
    const request = configForm.getDraftConnectionRequest();
    const previous = state.adminConnectionDraft;
    const select = document.getElementById('adminModelSelect');
    const tokenInput = document.getElementById('adminDraftUpstreamToken');
    if (!request) {
      if (!previous) return false;
      clearTimeout(connectionPreviewTimer);
      configForm.clearAdminConnectionDraft();
      configForm.selectModel('adminModelSelect', previous.appliedModel);
      renderAdminModelCatalog();
      configForm.trackConfigField(select);
      return false;
    }

    const sameAddress = previous?.address === request.address;
    if (!sameAddress) tokenInput.value = '';
    const token = tokenInput.value.trim();
    if (!retry && sameAddress && previous.pathsKey === request.pathsKey && !tokenChanged) return true;
    clearTimeout(connectionPreviewTimer);
    const draft = state.adminConnectionDraft = {
      address: request.address,
      pathsKey: request.pathsKey,
      appliedModel: previous ? previous.appliedModel : select.value,
      selectedModel: sameAddress ? previous.selectedModel : '',
      authRequired: sameAddress && previous.authRequired,
      authFailed: false,
      loading: true,
      models: [],
      error: ''
    };
    renderAdminModelCatalog();
    configForm.trackConfigField(select);

    connectionPreviewTimer = setTimeout(async () => {
      if (state.adminConnectionDraft !== draft) return;
      let result;
      try {
        result = await getAppApi().listProviderModels({ baseUrl: request.baseUrl, apiPaths: request.apiPaths, draft: true, token });
      } catch {
        result = null;
      }
      if (state.adminConnectionDraft !== draft) return;
      draft.loading = false;
      draft.authFailed = Boolean(result?.authRequired);
      draft.authRequired ||= draft.authFailed;
      if (result?.sourceUrl && !result.error && !result.fallbackReason && result.models?.length) {
        draft.models = result.models;
        if (!draft.models.some(row => row.id === draft.selectedModel)) {
          draft.selectedModel = draft.models.length === 1 ? draft.models[0].id : '';
        }
      } else if (draft.authFailed) {
        draft.error = token ? '토큰이 거부됐습니다. 토큰을 확인하세요.' : '이 서버의 API 토큰을 입력하세요.';
      } else {
        draft.error = result?.fallbackReason === 'model_catalog_empty'
          ? '서버에 선택할 수 있는 모델이 없습니다.'
          : '모델 목록을 불러오지 못했습니다. 서버 주소와 상태를 확인하세요.';
      }
      renderAdminModelCatalog();
      if (draft.selectedModel && !draft.error) configForm.syncModelContextWindow(draft.selectedModel);
      configForm.trackConfigField(select);
    }, retry ? 0 : 500);
    return true;
  }

  async function saveAdminConfig() {
    if (state.adminConfigSaving) return;
    const connectionError = configForm.adminConnectionSaveError();
    if (connectionError) {
      if (state.adminSection !== 'settings' || document.getElementById('adminReviewDialog')?.open) {
        showAdminNotice(connectionError, 'warning');
        return false;
      }
      const draft = state.adminConnectionDraft;
      const target = draft?.authFailed ? 'adminDraftUpstreamToken'
        : draft?.models.length ? 'adminModelSelect' : 'adminBaseUrl';
      document.getElementById(target)?.focus();
      return false;
    }
    state.adminConfigSaving = true;
    showAdminNotice('설정을 저장하고 있습니다…', 'neutral');
    renderAdminUi();
    try {
      const config = readConfigForm();
      if (
        String(config?.wiki?.embeddingProvider || '').trim() === 'local_transformers'
        && String(config?.wiki?.embeddingDevice || '').trim().toLowerCase() === 'webgpu'
      ) {
        showAdminNotice('WebGPU 임베딩 실행 가능 여부를 테스트한 뒤 설정을 저장합니다.', 'neutral');
      }
      const upstreamConnection = configForm.getDraftConnectionRequest()
        ? { token: document.getElementById('adminDraftUpstreamToken').value.trim() }
        : undefined;
      state.configSnapshot = await getAppApi().saveRuntimeConfig(upstreamConnection ? { config, upstreamConnection } : { config });
      const savedModel = String(
        state.configSnapshot?.saved?.upstream?.model
        || state.configSnapshot?.applied?.upstream?.model
        || ''
      ).trim();
      if (savedModel) {
        state.model = savedModel;
      }
      state.adminAgenticMcpJsonDraft = '';
      state.adminMcpJsonDirty = false;
      syncConfigForm({ keepEditModel: true });
      setInfo('opsRawConfig', state.configSnapshot);
      const probe = state.configSnapshot?.embeddingDeviceProbe || {};
      const restartSuffix = state.configSnapshot.restartRequired ? ' 일부 항목은 재시작 후 적용됩니다.' : '';
      if (probe.probed && String(probe.runtimeDevice || '').toLowerCase() === 'cpu') {
        const reason = probe.fallbackReason ? ` 사유: ${probe.fallbackReason}` : '';
        showAdminNotice(`WebGPU 임베딩 테스트가 CPU로 대체되어 설정값을 cpu로 저장했습니다.${reason}${restartSuffix}`, 'warning');
      } else if (probe.probed && String(probe.runtimeDevice || '').toLowerCase() === 'webgpu') {
        showAdminNotice(`WebGPU 임베딩 테스트에 성공해 설정값을 webgpu로 저장했습니다.${restartSuffix}`, state.configSnapshot.restartRequired ? 'warning' : 'good');
      } else {
        showAdminNotice(
          state.configSnapshot.restartRequired
            ? '설정을 저장했습니다. upstream 연결값은 즉시 반영됐고, 일부 항목은 재시작 후 적용됩니다.'
            : '설정을 저장했습니다. upstream 연결값이 즉시 반영되었습니다.',
          state.configSnapshot.restartRequired ? 'warning' : 'good'
        );
      }
      const followups = await Promise.allSettled([refreshStatus(), refreshTokenMeta(), refreshRuntimeModels(), refreshAdminModelCatalog(buildModelCatalogRequestFromForm())]);
      if (followups.some(result => result.status === 'rejected') || state.adminModelOptionsError) showAdminNotice('설정은 저장됐지만 연결 상태를 갱신하지 못했습니다. 모델 목록을 새로고침하거나 연결 상태를 다시 확인하세요.', 'warning');
      return true;
    } catch (err) {
      showAdminNotice(`설정 저장 실패: ${err.message}`, 'danger');
      return false;
    } finally {
      state.adminConfigSaving = false;
      renderAdminUi();
    }
  }

  async function prewarmAdminEmbedding() {
    if (state.adminVectorStarting) return;
    state.adminVectorStarting = true;
    renderAdminVectorProgress();
    const button = document.getElementById('adminPrewarmEmbeddingBtn');
    if (button) button.disabled = true;
    showAdminNotice('Embedding model을 미리 준비하고 있습니다.', 'neutral');
    try {
      const out = await getAppApi().wikiPrewarmEmbedding({});
      const stats = await getAppApi().wikiStats();
      state.wikiStats = stats || null;
      await refreshStatus();
      renderAdminVectorStatus();
      const ok = out?.ok === true;
      const skipped = out?.skipped === true;
      const warmed = out?.warmed === true;
      const alreadyWarm = out?.alreadyWarm === true;
      const reason = String(out?.reason || '').trim();
      const runtime = String(out?.runtimeStatus?.runtimeDevice || '').trim();
      const elapsed = Number(out?.telemetry?.hostTotalMs || out?.telemetry?.coldStartRuntimeMs || 0);
      const detail = [
        runtime ? `runtime=${runtime}` : '',
        elapsed > 0 ? `elapsed=${formatCompactJobDuration(elapsed)}` : ''
      ].filter(Boolean).join(' · ');
      const reasonText = reason === 'embedding_host_prewarm_not_local'
        ? 'Local Transformers embedding이 활성화되어 있지 않습니다.'
        : reason === 'embedding_host_prewarm_unavailable'
          ? 'Embedding prewarm 기능을 사용할 수 없습니다.'
          : reason || 'Embedding model이 준비되지 않았습니다.';
      if (!ok) {
        showAdminNotice(`Embedding model 준비 실패: ${reasonText}`, 'danger');
        return;
      }
      if (reason === 'embedding_host_prewarm_not_local' || reason === 'embedding_host_prewarm_unavailable') {
        showAdminNotice(`Embedding model 준비를 건너뛰었습니다: ${reasonText}`, 'warning');
        return;
      }
      if (alreadyWarm || reason === 'embedding_host_already_warm') {
        showAdminNotice(`Embedding model이 이미 준비되어 있습니다.${detail ? ` ${detail}` : ''}`, 'good');
        return;
      }
      if (warmed && !skipped) {
        showAdminNotice(`Embedding model 준비가 완료됐습니다.${detail ? ` ${detail}` : ''}`, 'good');
        return;
      }
      showAdminNotice(`Embedding model 준비를 건너뛰었습니다: ${reasonText}`, 'warning');
    } catch (err) {
      showAdminNotice(`Embedding model 준비 실패: ${err.message}`, 'danger');
    } finally {
      state.adminVectorStarting = false;
      if (button) button.disabled = false;
      renderAdminVectorProgress();
    }
  }

  async function rebuildAdminVectorIndex(forceFullRebuild = false) {
    if (state.adminVectorStarting) return;
    state.adminVectorStarting = true;
    renderAdminVectorProgress();
    const button = document.getElementById(forceFullRebuild ? 'adminFullRebuildVectorIndexBtn' : 'adminRebuildVectorIndexBtn');
    if (button) button.disabled = true;
    const executionMode = document.getElementById('adminWikiSearchRebuildExecutionMode')?.value === 'throughput'
      ? 'throughput'
      : 'balanced';
    showAdminNotice(
      `LanceDB 검색 인덱스 재구축을 별도 프로세스에서 시작합니다 (${executionMode === 'throughput' ? '처리량' : '균형'} 모드).`,
      'neutral'
    );
    try {
      const api = getAppApi();
      const startRebuild = api.startWikiSearchRebuildJob;
      const out = await startRebuild({
        executionMode,
        ...(forceFullRebuild ? { forceFullRebuild: true } : {})
      });
      state.wikiVectorRebuildJobId = String(out?.job_id || '').trim();
      await refreshJobs();
      renderAdminVectorProgress();
      showAdminNotice('검색 인덱스 재구축을 시작했습니다. 진행률은 LanceDB 검색 카드에서 확인할 수 있습니다.', 'neutral');
    } catch (err) {
      showAdminNotice(`검색 인덱스 재구축 실패: ${err.message}`, 'danger');
    } finally {
      state.adminVectorStarting = false;
      renderAdminVectorProgress();
    }
  }

  async function startAdminVectorDrain() {
    if (state.adminVectorStarting) return;
    state.adminVectorStarting = true;
    renderAdminVectorProgress();
    const button = document.getElementById('adminDrainVectorSyncBtn');
    if (button) button.disabled = true;
    showAdminNotice('검색 projection 대기열 처리를 시작합니다.', 'neutral');
    try {
      const api = getAppApi();
      const startDrain = api.startWikiSearchDrainJob;
      const out = await startDrain({});
      state.wikiVectorDrainJobId = String(out?.job_id || '').trim();
      await refreshJobs();
      renderAdminVectorProgress();
      if (out?.reason === 'queue_empty') {
        showAdminNotice('검색 projection 대기열이 비어 있습니다.', 'neutral');
      } else {
        showAdminNotice('검색 projection 작업을 시작했습니다. 진행률은 LanceDB 검색 카드에서 확인할 수 있습니다.', 'neutral');
      }
    } catch (err) {
      showAdminNotice(`검색 projection 시작 실패: ${err.message}`, 'danger');
    } finally {
      state.adminVectorStarting = false;
      renderAdminVectorProgress();
    }
  }

  async function saveUpstreamToken() {
    if (state.adminTokenSaving) return;
    const input = document.getElementById('upstreamToken');
    if (!String(input?.value || '').trim()) { showAdminNotice('저장할 토큰을 입력하세요. 기존 토큰은 유지됩니다.', 'warning'); input?.focus(); return; }
    state.adminTokenSaving = true;
    const button = document.getElementById('saveUpstreamToken');
    if (button) { button.disabled = true; button.textContent = '저장 중…'; }
    try {
      const profileId = currentProfileId();
      const tokenField = document.getElementById('upstreamToken');
      const token = tokenField.value;
      await getAppApi().saveUpstreamToken({ profileId, token });
      tokenField.value = '';
      const followups = await Promise.allSettled([refreshTokenMeta(), refreshStatus(), refreshAdminModelCatalog(buildModelCatalogRequestFromForm())]);
      showAdminNotice(followups.some(result => result.status === 'rejected') ? '토큰은 저장됐지만 상태를 확인하지 못했습니다. 저장 상태 확인을 다시 실행하세요.' : '토큰을 암호화 파일로 저장했습니다. 채팅과 지식 작업 경로에 즉시 반영됩니다.', followups.some(result => result.status === 'rejected') ? 'warning' : 'good');
      return true;
    } catch (err) {
      showAdminNotice(`토큰 저장 실패: ${err.message}`, 'danger');
      return false;
    } finally {
      state.adminTokenSaving = false;
      if (button) { button.disabled = false; button.textContent = '토큰 저장'; }
    }
  }

  return {
    checkAdminConnection,
    scheduleAdminConnectionPreview,
    refreshAdminSkills,
    installAdminSuperpowersSkillPack,
    refreshAdminAgenticTools,
    refreshAdminAgenticMcp,
    reloadAdminAgenticMcp,
    testAdminAgenticMcpServer,
    installAdminAgenticMcpZip,
    setAdminAgenticMcpEnabled,
    setAdminAgenticMcpServerEnabled,
    setAdminAgenticMcpServerRagSearchEnabled,
    removeAdminAgenticMcpServer,
    saveManualAdminAgenticMcpServer,
    installAdminAgenticMcpManifest,
    killAdminAgenticProcess,
    openAdminSkill,
    beginNewAdminSkill,
    saveAdminSkillEditor,
    importAdminSkillFolder,
    deleteAdminSkill,
    toggleAdminSkillPinned,
    toggleBuiltinAdminSkill,
    refreshConfig,
    refreshStatus,
    refreshTokenMeta,
    saveAdminConfig,
    saveUpstreamToken,
    prewarmAdminEmbedding,
    rebuildAdminVectorIndex,
    startAdminVectorDrain
  };
}

module.exports = { createAdminController };
