function createKnowledgeImport(dependencies: any = {}) {
  const {
    state,
    esc,
    escAttr,
    formatNumber,
    jobTone,
    terminalJobStatuses: TERMINAL_JOB_STATUSES
  } = dependencies;
  const callbacks = dependencies.callbacks || {};
  const synchronizeVectorStateForImport = (...args) => callbacks.syncVectorState(...args);
  const showKnowledgeImportNotice = (...args) => callbacks.showNotice(...args);
  const clearEditorModeAfterImport = (...args) => callbacks.clearEditorMode(...args);
  const refreshKnowledgeAfterImport = (...args) => callbacks.refreshState(...args);
  const renderKnowledgeSummaryAfterImport = (...args) => callbacks.renderSummary(...args);
  const renderKnowledgeSidebarAfterImport = (...args) => callbacks.renderSidebar(...args);
  const onMarkdownImportCompleted = (...args) => callbacks.onMarkdownImportCompleted?.(...args);
  const onKbImportCompleted = (...args) => callbacks.onKbImportCompleted?.(...args);

  function wikiImportJobs() {
    return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'wiki_import');
  }

  function wikiKbImportJobs() {
    return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'wiki_kb_import');
  }

  function latestWikiImportJob() {
    return wikiImportJobs()[0] || null;
  }

  function activeWikiImportJob() {
    const rows = wikiImportJobs();
    const preferredId = String(state.wikiImportJobId || '').trim();
    if (preferredId) {
      const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
      if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
        return preferred;
      }
    }
    return rows.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
  }

  function latestCompletedWikiImportJob() {
    return wikiImportJobs().find((job) => String(job.status || '') === 'completed') || null;
  }

  function currentWikiImportPanelJob() {
    return activeWikiImportJob() || latestWikiImportJob();
  }

  function latestWikiKbImportJob() {
    return wikiKbImportJobs()[0] || null;
  }

  function activeWikiKbImportJob() {
    const rows = wikiKbImportJobs();
    const preferredId = String(state.wikiKbImportJobId || '').trim();
    if (preferredId) {
      const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
      if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
        return preferred;
      }
    }
    return rows.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
  }

  function latestCompletedWikiKbImportJob() {
    return wikiKbImportJobs().find((job) => String(job.status || '') === 'completed') || null;
  }

  function currentWikiKbImportPanelJob() {
    return activeWikiKbImportJob() || latestWikiKbImportJob();
  }

  function parseWikiImportError(value) {
    let message = String(value?.message || value || '').trim();
    const explicitCode = String(value?.code || '').trim();
    if (!message) return { code: '', detail: '' };
    message = message.replace(/^Error:\s*/i, '');
    for (const prefix of ['wiki_import_worker_failed:', 'wiki_import_worker_error:']) {
      if (message.startsWith(prefix)) {
        message = message.slice(prefix.length);
      }
    }
    const codes = [
      'markdown_import_folder_required',
      'markdown_import_invalid_folder_path',
      'markdown_import_folder_not_found',
      'markdown_import_not_directory',
      'markdown_import_folder_unreadable',
      'markdown_import_folder_stat_failed',
      'markdown_import_no_markdown_files',
      'target_path_required',
      'invalid_wiki_folder_path',
      'invalid_wiki_path',
      'invalid_markdown_import_target_mode',
      'invalid_markdown_import_conflict_policy',
      'job_canceled'
    ];
    if (codes.includes(explicitCode)) {
      return { code: explicitCode, detail: message === explicitCode ? '' : message };
    }
    for (const code of codes) {
      if (message === code) return { code, detail: '' };
      if (message.startsWith(`${code}:`)) {
        let detail = message.slice(code.length + 1);
        while (detail.startsWith(`${code}:`)) {
          detail = detail.slice(code.length + 1);
        }
        return { code, detail };
      }
    }
    return { code: '', detail: message };
  }

  function wikiImportErrorMessage(value) {
    const parsed = parseWikiImportError(value);
    const detail = String(parsed.detail || '').trim();
    if (parsed.code === 'markdown_import_folder_required') return 'Markdown 폴더를 입력하거나 선택하세요.';
    if (parsed.code === 'markdown_import_invalid_folder_path') return `Markdown 폴더 경로가 올바르지 않습니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'markdown_import_folder_not_found') return `Markdown 폴더를 찾을 수 없습니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'markdown_import_not_directory') return `Markdown 폴더가 아닙니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'markdown_import_folder_unreadable') return `Markdown 폴더를 읽을 수 없습니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'markdown_import_folder_stat_failed') return `Markdown 폴더 정보를 확인하지 못했습니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'markdown_import_no_markdown_files') return `Markdown 파일(.md)이 없습니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'target_path_required') return '대상 Wiki path를 입력하세요.';
    if (parsed.code === 'invalid_wiki_folder_path' || parsed.code === 'invalid_wiki_path') {
      return `대상 Wiki path가 올바르지 않습니다. wiki/... 형식의 폴더 경로를 입력하세요${detail ? `: ${detail}` : ''}`;
    }
    if (parsed.code === 'invalid_markdown_import_target_mode') return 'Markdown 가져오기 대상 설정이 올바르지 않습니다.';
    if (parsed.code === 'invalid_markdown_import_conflict_policy') return 'Markdown 가져오기 충돌 처리 설정이 올바르지 않습니다.';
    if (parsed.code === 'job_canceled') return 'Markdown 가져오기를 취소했습니다.';
    return detail || parsed.code || '알 수 없는 오류가 발생했습니다.';
  }

  function wikiImportStatusLabel(job) {
    const status = String(job?.status || '').trim();
    const phase = String(job?.phase || '').trim();
    const labels = {
      queued: '대기 중',
      scanning: 'Markdown 파일 확인 중',
      importing: '가져오는 중',
      completed: '완료',
      failed: '실패',
      canceled: '취소됨'
    };
    return labels[phase] || labels[status] || phase || status || '대기 중';
  }

  function formatWikiImportProgress(job) {
    if (!job) return '';
    const status = String(job.status || '').trim();
    const phase = String(job.phase || '').trim();
    const progress = job.progress && typeof job.progress === 'object' ? job.progress : {};
    const stats = job.stats && typeof job.stats === 'object' ? job.stats : {};
    const current = Number(progress.current || 0);
    const total = Number(progress.total || stats.scanned || 0);
    if (total > 0) {
      const safeCurrent = Math.min(Math.max(0, current), total);
      const percent = Math.min(100, Math.max(0, Math.round((safeCurrent / total) * 100)));
      return `진행 ${formatNumber(safeCurrent)} / ${formatNumber(total)}개 파일 · ${percent}%`;
    }
    if (current > 0) return `진행 ${formatNumber(current)}개 파일`;
    if (phase === 'scanning') return 'Markdown 파일을 찾는 중입니다.';
    if (status === 'completed') return '완료';
    if (status === 'failed') return '오류로 중단되었습니다.';
    if (status === 'canceled') return '취소되었습니다.';
    return '';
  }

  function summarizeWikiImportStats(stats) {
    if (!stats || typeof stats !== 'object') return '';
    const order = [
      ['scanned', '스캔'],
      ['imported', '가져옴'],
      ['created', '생성'],
      ['updated', '갱신'],
      ['skipped', '건너뜀'],
      ['renamed', '이름변경']
    ];
    return order
      .filter(([key]) => Number.isFinite(Number(stats[key])))
      .map(([key, label]) => `${label} ${formatNumber(stats[key])}`)
      .join(' · ');
  }

  function wikiImportCompletionMessage(job) {
    const result = job?.result && typeof job.result === 'object' ? job.result : null;
    const stats = result?.stats || job?.stats || null;
    const statsText = summarizeWikiImportStats(stats);
    return `Markdown 가져오기를 완료했습니다.${statsText ? ` ${statsText}` : ' 정상 종료되었습니다.'}`;
  }

  function wikiKbImportErrorMessage(value) {
    if (String(value?.message || value).includes('knowledge_archive_changed')) return '검사 후 백업 파일이 변경되었습니다. 파일을 다시 선택해 검사하세요.';
    const parsed = parseWikiImportError(value);
    const detail = String(parsed.detail || '').trim();
    if (parsed.code === 'zip_path_required') return 'KB ZIP 파일을 선택하세요.';
    if (parsed.code === 'kb_zip_manifest_missing') return 'KB ZIP manifest(kb-export.json)가 없습니다.';
    if (parsed.code === 'kb_zip_manifest_invalid') return `KB ZIP manifest가 올바르지 않습니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'kb_zip_schema_unsupported') return `지원하지 않는 KB ZIP schema입니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'kb_zip_entry_unsafe') return `KB ZIP에 안전하지 않은 경로가 있습니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'kb_zip_doc_body_missing') return `KB ZIP 문서 본문이 누락되었습니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'kb_zip_layer_conflict') return `기존 KB 문서 layer와 ZIP layer가 충돌합니다${detail ? `: ${detail}` : ''}`;
    if (parsed.code === 'job_canceled') return 'KB ZIP 가져오기를 취소했습니다.';
    return detail || parsed.code || 'KB ZIP 처리 중 알 수 없는 오류가 발생했습니다.';
  }

  function wikiKbImportStatusLabel(job) {
    const status = String(job?.status || '').trim();
    const phase = String(job?.phase || '').trim();
    const labels = {
      queued: '대기 중',
      importing: 'KB 복원 중',
      completed: '완료',
      failed: '실패',
      canceled: '취소됨'
    };
    return labels[phase] || labels[status] || phase || status || '대기 중';
  }

  function formatWikiKbImportProgress(job) {
    if (!job) return '';
    const status = String(job.status || '').trim();
    const phase = String(job.phase || '').trim();
    const progress = job.progress && typeof job.progress === 'object' ? job.progress : {};
    const stats = job.stats && typeof job.stats === 'object' ? job.stats : {};
    const current = Number(progress.current || 0);
    const total = Number(progress.total || stats.scanned || 0);
    if (total > 0) {
      const safeCurrent = Math.min(Math.max(0, current), total);
      const percent = Math.min(100, Math.max(0, Math.round((safeCurrent / total) * 100)));
      return `진행 ${formatNumber(safeCurrent)} / ${formatNumber(total)}개 문서 · ${percent}%`;
    }
    if (current > 0) return `진행 ${formatNumber(current)}개 문서`;
    if (phase === 'importing') return 'KB ZIP 문서를 복원하는 중입니다.';
    if (status === 'completed') return '완료';
    if (status === 'failed') return '오류로 중단되었습니다.';
    if (status === 'canceled') return '취소되었습니다.';
    return '';
  }

  function summarizeWikiKbImportStats(stats) {
    if (!stats || typeof stats !== 'object') return '';
    const order = [
      ['scanned', '스캔'],
      ['rawImported', 'raw 생성'],
      ['rawUpdated', 'raw 갱신'],
      ['wikiImported', 'wiki 생성'],
      ['wikiUpdated', 'wiki 갱신'],
      ['skipped', '건너뜀'],
      ['errors', '오류']
    ];
    return order
      .filter(([key]) => Number.isFinite(Number(stats[key])))
      .map(([key, label]) => `${label} ${formatNumber(stats[key])}`)
      .join(' · ');
  }

  function wikiKbImportCompletionMessage(job) {
    const result = job?.result && typeof job.result === 'object' ? job.result : null;
    const stats = result?.stats || job?.stats || null;
    const statsText = summarizeWikiKbImportStats(stats);
    return `KB ZIP 가져오기를 완료했습니다.${statsText ? ` ${statsText}` : ''}`;
  }

  function wikiImportFolderName(folderPath) {
    const parts = String(folderPath || '').replaceAll('\\', '/').replace(/\/+$/g, '').split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  }

  function wikiImportDefaultTargetPath() {
    const folderName = wikiImportFolderName(state.wikiImportFolderPath);
    return folderName ? `wiki/${folderName}` : 'wiki/imports';
  }

  function renderWikiImportStatusHtml(job) {
    if (!job) return '';
    const status = String(job.status || 'running');
    const live = !TERMINAL_JOB_STATUSES.has(status);
    const result = job?.result && typeof job.result === 'object' ? job.result : null;
    const progressText = formatWikiImportProgress(job);
    const statsText = summarizeWikiImportStats(job.stats || result?.stats);
    const baseWikiPath = String(result?.baseWikiPath || job?.meta?.base_wiki_path || '').trim();
    const currentSource = String(job?.meta?.current_source_path || '').trim();
    const currentWikiPath = String(job?.meta?.current_wiki_path || '').trim();
    const skippedCount = Number(result?.skipped?.length || job?.stats?.skipped || 0);
    const errorText = job.error ? wikiImportErrorMessage(job.error) : '';
    return `
      <div class="wiki-import-status">
        <div class="job-meta">${esc(wikiImportStatusLabel(job))}</div>
        ${live ? '<div class="job-meta">백그라운드에서 진행 중입니다.</div>' : ''}
        ${progressText ? `<div class="wiki-import-progress-line">${esc(progressText)}</div>` : ''}
        ${statsText ? `<div class="job-meta">${esc(statsText)}</div>` : ''}
        ${baseWikiPath ? `<div class="job-meta">${esc(`target=${baseWikiPath}`)}</div>` : ''}
        ${currentWikiPath ? `<div class="job-meta">${esc(`current=${currentWikiPath}`)}</div>` : ''}
        ${currentSource && !currentWikiPath ? `<div class="job-meta">${esc(`current=${currentSource}`)}</div>` : ''}
        ${skippedCount > 0 ? `<div class="notice warning">${esc(`${skippedCount}개 파일을 건너뜀`)}</div>` : ''}
        ${errorText ? `<div class="job-error">${esc(errorText)}</div>` : ''}
      </div>
    `;
  }

  function renderWikiImportStatusPillHtml(job) {
    if (!job) return '';
    const status = String(job.status || 'running');
    return `<span class="pill ${jobTone(status)}">${esc(wikiImportStatusLabel(job))}</span>`;
  }

  function renderWikiImportActionsHtml(activeJob) {
    const running = Boolean(activeJob);
    return `
      <button type="button" data-wiki-import-run ${running ? 'disabled' : ''}>가져오기</button>
      ${running ? `<button type="button" class="danger" data-job-cancel="${escAttr(activeJob.job_id)}">취소</button>` : ''}
    `;
  }

  function syncWikiImportControlsState() {
    const activeJob = activeWikiImportJob();
    const running = Boolean(activeJob);
    const targetMode = document.getElementById('wikiImportTargetMode')?.value || state.wikiImportTargetMode || 'folder_name';
    const fields = [
      ['wikiImportFolderPath', running],
      ['wikiImportTargetMode', running],
      ['wikiImportTargetPath', running || targetMode !== 'custom'],
      ['wikiImportConflictPolicy', running]
    ];
    for (const [id, disabled] of fields) {
      const el = document.getElementById(id);
      if (el) el.disabled = Boolean(disabled);
    }
    const pickButton = document.querySelector('[data-wiki-import-pick-folder]');
    if (pickButton) pickButton.disabled = running;
    const actions = document.getElementById('wikiImportActionsMount');
    if (actions) actions.innerHTML = renderWikiImportActionsHtml(activeJob);
  }

  function renderWikiImportStatus() {
    const mount = document.getElementById('wikiImportStatusMount');
    const pillMount = document.getElementById('wikiImportStatusPillMount');
    const job = currentWikiImportPanelJob();
    if (mount) mount.innerHTML = renderWikiImportStatusHtml(job);
    if (pillMount) pillMount.innerHTML = renderWikiImportStatusPillHtml(job);
    syncWikiImportControlsState();
  }

  function renderKbZipStatusHtml(job) {
    if (!job) return '';
    const status = String(job.status || 'running');
    const live = !TERMINAL_JOB_STATUSES.has(status);
    const result = job?.result && typeof job.result === 'object' ? job.result : null;
    const progressText = formatWikiKbImportProgress(job);
    const statsText = summarizeWikiKbImportStats(job.stats || result?.stats);
    const currentPath = String(job?.meta?.current_path || '').trim();
    const errorText = job.error ? wikiKbImportErrorMessage(job.error) : '';
    return `
      <div class="wiki-import-status">
        <div class="job-meta">${esc(wikiKbImportStatusLabel(job))}</div>
        ${live ? '<div class="job-meta">백그라운드에서 진행 중입니다.</div>' : ''}
        ${progressText ? `<div class="wiki-import-progress-line">${esc(progressText)}</div>` : ''}
        ${statsText ? `<div class="job-meta">${esc(statsText)}</div>` : ''}
        ${currentPath ? `<div class="job-meta">${esc(`current=${currentPath}`)}</div>` : ''}
        ${errorText ? `<div class="job-error">${esc(errorText)}</div>` : ''}
      </div>
    `;
  }

  function renderKbZipStatusPillHtml(job) {
    if (!job) return '';
    const status = String(job.status || 'running');
    return `<span class="pill ${jobTone(status)}">${esc(wikiKbImportStatusLabel(job))}</span>`;
  }

  function renderKbZipPanel() {
    const activeJob = activeWikiKbImportJob();
    const latestJob = activeJob || latestWikiKbImportJob();
    const running = Boolean(activeJob);
    return `
      <details class="knowledge-rail-panel knowledge-library-panel knowledge-utility-drawer kb-portability-panel" ${running ? 'open' : ''}>
        <summary>
          <span>KB 가져오기·내보내기</span>
          <span id="kbZipStatusPillMount">${renderKbZipStatusPillHtml(latestJob)}</span>
        </summary>
        <div class="toolbar wrap kb-portability-actions knowledge-utility-actions">
          <button type="button" class="secondary slim-btn" data-kb-export-zip ${running ? 'disabled' : ''}>내보내기</button>
          <button type="button" class="slim-btn" data-kb-import-zip ${running ? 'disabled' : ''}>가져오기</button>
          ${running ? `<button type="button" class="danger" data-job-cancel="${escAttr(activeJob.job_id)}">취소</button>` : ''}
        </div>
        <div id="kbZipStatusMount">${renderKbZipStatusHtml(latestJob)}</div>
      </details>
    `;
  }

  function renderKbZipStatus() {
    const mount = document.getElementById('kbZipStatusMount');
    const pillMount = document.getElementById('kbZipStatusPillMount');
    const job = currentWikiKbImportPanelJob();
    if (mount) mount.innerHTML = renderKbZipStatusHtml(job);
    if (pillMount) pillMount.innerHTML = renderKbZipStatusPillHtml(job);
  }

  function renderWikiImportPanel() {
    const activeJob = activeWikiImportJob();
    const latestJob = activeJob || latestWikiImportJob();
    const running = Boolean(activeJob);
    const targetMode = String(state.wikiImportTargetMode || 'folder_name');
    const conflictPolicy = String(state.wikiImportConflictPolicy || 'skip');
    const targetPath = targetMode === 'custom'
      ? String(state.wikiImportTargetPath || '')
      : wikiImportDefaultTargetPath();
    const result = latestJob?.result && typeof latestJob.result === 'object' ? latestJob.result : null;
    const importedPaths = Array.isArray(result?.importedPaths) ? result.importedPaths.slice(0, 8) : [];
    return `
      <section class="wiki-import-panel">
        <div class="wiki-import-head">
          <div>
            <p class="eyebrow">MARKDOWN IMPORT</p>
            <h3>폴더에서 Wiki 만들기</h3>
          </div>
          <div id="wikiImportStatusPillMount">${renderWikiImportStatusPillHtml(latestJob)}</div>
        </div>
        <div class="wiki-import-grid">
          <label class="field wiki-import-folder-field">
            <span>Markdown 폴더</span>
            <div class="inline-field-row">
              <input id="wikiImportFolderPath" value="${escAttr(state.wikiImportFolderPath)}" placeholder="/path/to/markdown-folder" ${running ? 'disabled' : ''} />
              <button type="button" class="secondary" data-wiki-import-pick-folder ${running ? 'disabled' : ''}>찾기</button>
            </div>
          </label>
          <label class="field wiki-import-target-mode-field">
            <span>Wiki 위치</span>
            <select id="wikiImportTargetMode" ${running ? 'disabled' : ''}>
              <option value="folder_name" ${targetMode === 'folder_name' ? 'selected' : ''}>선택한 폴더명 사용</option>
              <option value="custom" ${targetMode === 'custom' ? 'selected' : ''}>직접 지정</option>
            </select>
          </label>
          <label class="field wiki-import-target-path-field">
            <span>대상 Wiki path</span>
            <input id="wikiImportTargetPath" value="${escAttr(targetPath)}" placeholder="wiki/imports" ${targetMode !== 'custom' || running ? 'disabled' : ''} />
          </label>
          <label class="field wiki-import-conflict-field">
            <span>충돌 처리</span>
            <select id="wikiImportConflictPolicy" ${running ? 'disabled' : ''}>
              <option value="skip" ${conflictPolicy === 'skip' ? 'selected' : ''}>기존 문서 유지</option>
              <option value="overwrite" ${conflictPolicy === 'overwrite' ? 'selected' : ''}>기존 Wiki 덮어쓰기</option>
              <option value="rename" ${conflictPolicy === 'rename' ? 'selected' : ''}>새 이름으로 가져오기</option>
            </select>
          </label>
        </div>
        <div id="wikiImportActionsMount" class="wiki-import-actions">${renderWikiImportActionsHtml(activeJob)}</div>
        <div id="wikiImportStatusMount">${renderWikiImportStatusHtml(latestJob)}</div>
        ${
          importedPaths.length
            ? `<div class="wiki-import-result-list">
                ${importedPaths.map((docPath) => `
                  <button type="button" class="wiki-import-result" data-wiki-select-doc="${escAttr(docPath)}">${esc(docPath)}</button>
                `).join('')}
              </div>`
            : ''
        }
      </section>
    `;
  }

  async function synchronizeKnowledgeJobs() {
    await syncWikiImportState();
    await syncWikiKbImportState();
    await synchronizeVectorStateForImport();
    renderWikiImportStatus();
    renderKbZipStatus();
  }

  async function syncWikiImportState() {
    const activeJob = activeWikiImportJob();
    const latestJob = latestWikiImportJob();
    const latestCompleted = latestCompletedWikiImportJob();
    state.wikiImportJobId = String(activeJob?.job_id || latestJob?.job_id || latestCompleted?.job_id || state.wikiImportJobId || '').trim();
    const latestStatus = String(latestJob?.status || '').trim();
    const latestJobId = String(latestJob?.job_id || '').trim();
    if (
      latestJobId &&
      latestStatus &&
      latestStatus !== 'completed' &&
      TERMINAL_JOB_STATUSES.has(latestStatus) &&
      latestJobId !== String(state.lastNotifiedWikiImportJobId || '').trim()
    ) {
      state.lastNotifiedWikiImportJobId = latestJobId;
      if (latestStatus === 'failed') {
        const message = `Markdown 가져오기에 실패했습니다. ${wikiImportErrorMessage(latestJob.error)}`;
        showKnowledgeImportNotice(message, 'danger');
        onMarkdownImportCompleted([], message, latestJobId);
      } else if (latestStatus === 'canceled') {
        const message = 'Markdown 가져오기를 취소했습니다.';
        showKnowledgeImportNotice(message, 'warning');
        onMarkdownImportCompleted([], message, latestJobId);
      }
    }
    const completedJobId = String(latestCompleted?.job_id || '').trim();
    if (latestJobId && latestJobId !== completedJobId && latestStatus !== 'completed') {
      return;
    }
    if (!completedJobId || completedJobId === String(state.lastAppliedWikiImportJobId || '').trim()) {
      return;
    }
    state.lastAppliedWikiImportJobId = completedJobId;
    state.lastNotifiedWikiImportJobId = completedJobId;
    showKnowledgeImportNotice(wikiImportCompletionMessage(latestCompleted), 'good');
    const result = latestCompleted?.result && typeof latestCompleted.result === 'object' ? latestCompleted.result : null;
    const importedPaths = Array.isArray(result?.importedPaths)
      ? result.importedPaths.map((value) => String(value || '').trim()).filter(Boolean)
      : [];
    onMarkdownImportCompleted(importedPaths, '', completedJobId);
    const firstImported = importedPaths[0] || '';
    if (firstImported) {
      state.wikiSelectedPath = firstImported;
      if (state.wikiEditorMode === 'import') {
        clearEditorModeAfterImport();
      }
    }
    await refreshKnowledgeAfterImport();
    renderKnowledgeSummaryAfterImport();
    renderKnowledgeSidebarAfterImport();
  }

  async function syncWikiKbImportState() {
    const activeJob = activeWikiKbImportJob();
    const latestJob = latestWikiKbImportJob();
    const latestCompleted = latestCompletedWikiKbImportJob();
    state.wikiKbImportJobId = String(activeJob?.job_id || latestJob?.job_id || latestCompleted?.job_id || state.wikiKbImportJobId || '').trim();
    const latestStatus = String(latestJob?.status || '').trim();
    const latestJobId = String(latestJob?.job_id || '').trim();
    if (
      latestJobId &&
      latestStatus &&
      latestStatus !== 'completed' &&
      TERMINAL_JOB_STATUSES.has(latestStatus) &&
      latestJobId !== String(state.lastNotifiedWikiKbImportJobId || '').trim()
    ) {
      state.lastNotifiedWikiKbImportJobId = latestJobId;
      if (latestStatus === 'failed') {
        const message = `KB ZIP 가져오기에 실패했습니다. ${wikiKbImportErrorMessage(latestJob.error)}`;
        showKnowledgeImportNotice(message, 'danger');
        onKbImportCompleted([], message, latestJobId);
      } else if (latestStatus === 'canceled') {
        const message = 'KB ZIP 가져오기를 취소했습니다.';
        showKnowledgeImportNotice(message, 'warning');
        onKbImportCompleted([], message, latestJobId);
      }
    }
    const completedJobId = String(latestCompleted?.job_id || '').trim();
    if (latestJobId && latestJobId !== completedJobId && latestStatus !== 'completed') {
      return;
    }
    if (!completedJobId || completedJobId === String(state.lastAppliedWikiKbImportJobId || '').trim()) {
      return;
    }
    state.lastAppliedWikiKbImportJobId = completedJobId;
    state.lastNotifiedWikiKbImportJobId = completedJobId;
    showKnowledgeImportNotice(wikiKbImportCompletionMessage(latestCompleted), 'good');
    const result = latestCompleted?.result && typeof latestCompleted.result === 'object' ? latestCompleted.result : null;
    const importedPaths = Array.isArray(result?.importedPaths)
      ? result.importedPaths.map((value) => String(value || '').trim()).filter(Boolean)
      : [];
    onKbImportCompleted(importedPaths, '', completedJobId);
    const firstImported = importedPaths[0] || '';
    if (firstImported) {
      state.wikiSelectedPath = firstImported;
    }
    await refreshKnowledgeAfterImport();
    renderKnowledgeSummaryAfterImport();
    renderKnowledgeSidebarAfterImport();
  }

  function renderImportStatusHtml(job) {
    return renderWikiImportStatusHtml(job);
  }

  function currentImportJob() {
    return currentWikiImportPanelJob();
  }

  function currentKbImportJob() {
    return currentWikiKbImportPanelJob();
  }

  return {
    importErrorMessage: wikiImportErrorMessage,
    kbImportErrorMessage: wikiKbImportErrorMessage,
    renderImportPanel: renderWikiImportPanel,
    renderImportStatus: renderWikiImportStatus,
    renderKbZipPanel,
    renderKbZipStatus,
    synchronizeJobs: synchronizeKnowledgeJobs,
    syncImportState: syncWikiImportState,
    syncKbImportState: syncWikiKbImportState,
    renderImportStatusHtml,
    renderKbZipStatusHtml,
    currentImportJob,
    currentKbImportJob
  };
}

module.exports = { createKnowledgeImport };
