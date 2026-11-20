const {
  esc,
  escAttr,
  formatTime,
  formatNumber
} = require('../../shared/format');
const {
  setInfo,
  setValue,
  setNotice
} = require('../../shared/dom');
const { replaceAdminHtml } = require('./interaction');

function createAdminJobsView({
  state,
  getCurrentConfig,
  jobService,
  jobTone,
  previewUnitNumber,
  renderSidebarSummary
}) {
  const {
    isTerminalJobStatus,
    activeJobCount,
    activeVectorDrainJob,
    currentVectorJob
  } = jobService;
  let suggestedCancelJobId = '';

  function currentConfig() {
    return getCurrentConfig();
  }

  function metricCardHtml(title, value, note, tone = '') {
    return `
      <article class="metric-card ${tone}">
        <span class="metric-label">${esc(title)}</span>
        <strong class="metric-value">${esc(value)}</strong>
        <span class="metric-note">${esc(note)}</span>
      </article>
    `;
  }

  function adminMiniStatHtml(title, value, note = '', tone = '') {
    return `
      <article class="admin-mini-stat ${tone}">
        <span class="admin-mini-stat-label">${esc(title)}</span>
        <strong class="admin-mini-stat-value">${esc(value)}</strong>
        <span class="admin-mini-stat-note">${esc(note)}</span>
      </article>
    `;
  }

  function formatJobProgress(progress) {
    if (!progress || typeof progress !== 'object') return '';
    const current = Number(progress.current || 0);
    const total = Number(progress.total || 0);
    const unit = String(progress.unit || 'items').trim() || 'items';
    const parts = [];
    if (total > 0) {
      const percent = Math.min(100, Math.max(0, Math.round((current / total) * 100)));
      parts.push(`${formatNumber(current)} / ${formatNumber(total)} ${unit} · ${percent}%`);
    } else if (current > 0) {
      parts.push(`${formatNumber(current)} ${unit}`);
    }
    const stageCurrent = Number(progress.stageCurrent || 0);
    const stageTotal = Number(progress.stageTotal || 0);
    const stageUnit = String(progress.stageUnit || 'rows').trim() || 'rows';
    if (stageTotal > 0) {
      const stagePercent = Math.min(100, Math.max(0, Math.round((stageCurrent / stageTotal) * 100)));
      parts.push(`stage ${formatNumber(stageCurrent)} / ${formatNumber(stageTotal)} ${stageUnit} · ${stagePercent}%`);
    }
    const stageElapsedMs = Number(progress.stageElapsedMs || 0);
    if (stageElapsedMs > 0 && stageCurrent < stageTotal) {
      parts.push(`stage elapsed=${formatCompactJobDuration(stageElapsedMs)}`);
    }
    const documentPath = String(progress.documentPath || '').trim();
    const documentCurrent = Number(progress.documentCurrent || 0);
    const documentTotal = Number(progress.documentTotal || 0);
    if (documentPath) {
      const position = documentTotal > 0 ? `${formatNumber(documentCurrent)} / ${formatNumber(documentTotal)}` : formatNumber(documentCurrent);
      parts.push(`doc ${position}: ${documentPath}`);
    }
    const chunkCurrent = Number(progress.chunkCurrent || progress.chunkCount || 0);
    const charCurrent = Number(progress.charCurrent || 0);
    const charTotal = Number(progress.charTotal || progress.documentChars || 0);
    if (chunkCurrent > 0) parts.push(`chunks=${formatNumber(chunkCurrent)}`);
    if (charTotal > 0 && charCurrent > 0) {
      parts.push(`chars=${formatNumber(Math.min(charCurrent, charTotal))}/${formatNumber(charTotal)}`);
    }
    if (progress.reusedChunks === true) parts.push('chunks=reused');
    const budgetChecks = Number(progress.budgetChecks || 0);
    if (budgetChecks > 0) parts.push(`token checks=${formatNumber(budgetChecks)}`);
    const documentElapsedMs = Number(progress.documentElapsedMs || 0);
    if (documentElapsedMs > 0) parts.push(`doc elapsed=${formatCompactJobDuration(documentElapsedMs)}`);
    return parts.join(' · ');
  }

  function formatCompactJobDuration(value) {
    const milliseconds = Number(value);
    if (!Number.isFinite(milliseconds) || milliseconds < 0) return '';
    const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
    if (totalSeconds < 60) return `${totalSeconds}s`;
    const totalMinutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (totalMinutes < 60) return `${totalMinutes}m${seconds ? ` ${seconds}s` : ''}`;
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours}h${minutes ? ` ${minutes}m` : ''}`;
  }

  function vectorJobMetric(sources, key) {
    for (const source of sources) {
      if (!source || typeof source !== 'object' || !Object.prototype.hasOwnProperty.call(source, key)) continue;
      const value = Number(source[key]);
      if (Number.isFinite(value) && value >= 0) return value;
    }
    return null;
  }

  function formatVectorJobThroughput(job) {
    const progress = job?.progress && typeof job.progress === 'object' ? job.progress : null;
    const result = job?.result && typeof job.result === 'object' ? job.result : null;
    const resultProgress = result?.progress && typeof result.progress === 'object' ? result.progress : null;
    const sources = [progress, resultProgress, result];
    const elapsedMs = vectorJobMetric(sources, 'elapsedMs');
    const processed = Number(progress?.processed ?? resultProgress?.processed ?? result?.processed ?? job?.stats?.processed ?? 0);
    const remaining = Number(progress?.remaining ?? resultProgress?.remaining ?? result?.remaining ?? job?.stats?.remaining ?? 0);
    const reportedRate = vectorJobMetric(sources, 'docsPerSecond');
    const docsPerSecond = reportedRate && reportedRate > 0
      ? reportedRate
      : elapsedMs && elapsedMs > 0 && processed > 0
        ? (processed * 1000) / elapsedMs
        : 0;
    const reportedEtaMs = vectorJobMetric(sources, 'etaMs');
    const etaMs = reportedEtaMs && reportedEtaMs > 0
      ? reportedEtaMs
      : docsPerSecond > 0 && remaining > 0
        ? (remaining / docsPerSecond) * 1000
        : 0;
    const writeBatches = vectorJobMetric(sources, 'writeBatches');
    return [
      docsPerSecond > 0 ? `${formatNumber(Math.round(docsPerSecond * 100) / 100)} docs/s` : '',
      elapsedMs != null ? `elapsed=${formatCompactJobDuration(elapsedMs)}` : '',
      etaMs > 0 ? `ETA=${formatCompactJobDuration(etaMs)}` : '',
      writeBatches != null ? `write batches=${formatNumber(Math.floor(writeBatches))}` : ''
    ].filter(Boolean).join(' · ');
  }

  function summarizeJobStats(stats) {
    if (!stats || typeof stats !== 'object') return '';
    const order = [
      ['source_count', 'sources'],
      ['unit_count', 'units'],
      ['read_units', 'read'],
      ['accepted_units', 'accepted'],
      ['evidence_count', 'evidence'],
      ['read_groups', 'groups'],
      ['retrieved_groups', 'retrieved'],
      ['followups', 'followups'],
      ['failed_sources', 'failed'],
      ['subqueries', 'queries'],
      ['scanned', 'scanned'],
      ['imported', 'imported'],
      ['created', 'created'],
      ['updated', 'updated'],
      ['skipped', 'skipped'],
      ['renamed', 'renamed']
    ];
    return order
      .filter(([key]) => Number.isFinite(Number(stats[key])))
      .map(([key, label]) => `${label}=${formatNumber(stats[key])}`)
      .join(' · ');
  }

  function filteredJobs() {
    if (state.jobFilter === 'active') {
      return state.jobs.filter((job) => !isTerminalJobStatus(job.status));
    }
    if (['failed', 'completed', 'canceled'].includes(state.jobFilter)) {
      return state.jobs.filter((job) => String(job.status || '') === state.jobFilter);
    }
    return [...state.jobs];
  }

  function embeddingProviderLabel(value) {
    const provider = String(value || 'local_transformers').trim();
    if (provider === 'local_transformers') return 'Local Transformers';
    if (provider === 'openai_compatible') return 'OpenAI-compatible';
    return 'Disabled';
  }

  function renderAdminVectorStatus() {
    const grid = document.getElementById('adminVectorStatusGrid');
    const notice = document.getElementById('adminVectorNotice');
    const summary = document.getElementById('adminVectorSummary');
    if (!grid || !notice) return;
    const cfg = currentConfig();
    const wiki = cfg.wiki || {};
    const support = state.status?.wikiVectorSupport || {};
    const stats = state.wikiStats || {};
    const searchStatus = state.status?.wikiSearchStatus || stats.wikiSearchStatus || {};
    if (!state.status?.wikiSearchStatus && !stats.wikiSearchStatus && !stats.searchSupport && typeof state.status?.lanceEnabled !== 'boolean') {
      if (summary) replaceAdminHtml(summary, 'LanceDB · 상태 미확인');
      grid.innerHTML = '<p class="empty-note">아직 검색 진단 정보를 받지 못했습니다. 설정을 다시 읽거나 유지보수 작업 후 상태를 확인하세요.</p>';
      setNotice('adminVectorNotice', '검색 인덱스 상태를 아직 확인하지 못했습니다.', 'neutral');
      renderAdminVectorProgress();
      return;
    }
    const enabledField = document.getElementById('adminWikiSemanticSearchEnabled');
    const cutoffField = document.getElementById('adminWikiSemanticScoreThreshold');
    const semanticEnabled = enabledField ? Boolean(enabledField.checked) : wiki.semanticSearchEnabled !== false;
    const provider = String(support.embeddingProvider || wiki.embeddingProvider || 'local_transformers');
    const model = String(support.embeddingModel || wiki.embeddingModel || 'dragonkue/multilingual-e5-small-ko-v2');
    const dimensions = Number(support.embeddingDimensions || wiki.embeddingDimensions || 384);
    const device = String(support.embeddingDevice || wiki.embeddingDevice || 'auto');
    const dtype = String(support.embeddingDtype || wiki.embeddingDtype || 'q8');
    const scoreCutoff = previewUnitNumber(cutoffField?.value, Number(wiki.semanticScoreThreshold ?? 0.7));
    const lanceOk = Boolean(searchStatus.ok ?? stats.searchSupport?.ok ?? state.status?.lanceEnabled);
    const supportEnabled = Boolean(support.ok ?? (support.embeddingEnabled && lanceOk));
    const reason = String(support.reason || (semanticEnabled && provider !== 'disabled' ? 'pending_status' : 'embedding_disabled'));
    const searchState = stats.searchState && typeof stats.searchState === 'object' ? stats.searchState : {};
    const activeDrain = activeVectorDrainJob();
    const activeDrainStats = activeDrain?.stats && typeof activeDrain.stats === 'object' ? activeDrain.stats : {};
    const activeDrainProgress = activeDrain?.progress && typeof activeDrain.progress === 'object' ? activeDrain.progress : {};
    const embeddingTelemetry = state.status?.embeddingHostTelemetry || stats.embeddingHostTelemetry || {};
    const lastEmbedding = embeddingTelemetry.last && typeof embeddingTelemetry.last === 'object'
      ? embeddingTelemetry.last
      : null;
    const lastEmbeddingThermalState = lastEmbedding
      && lastEmbedding.outcome === 'completed'
      && lastEmbedding.workerRuntimeMs != null
      && typeof lastEmbedding.coldStart === 'boolean'
      ? ` · ${lastEmbedding.coldStart ? 'cold' : 'warm'}`
      : '';
    const durablePending = Math.max(0, Number(stats.searchPending || 0));
    const liveStaged = Number(activeDrainProgress.staged);
    const staged = activeDrain && Number.isFinite(liveStaged)
      ? Math.max(0, liveStaged)
      : 0;
    const failed = Math.max(Number(stats.searchFailed || 0), Number(activeDrainStats.failed || 0));
    const queueProgressValue = formatNumber(durablePending);
    const searchable = Math.max(0, Number(stats.searchSearchable || 0));
    const lexicalPending = Math.max(0, Number(stats.searchLexicalPending || 0));
    const vectorPending = Math.max(0, Number(stats.searchVectorPending || 0));
    const vectorSynced = Math.max(0, Number(stats.searchVectorSynced || 0));
    const queueDetail = `${formatNumber(failed)} failed${staged ? ` · ${formatNumber(staged)} in flight` : ''}`;
    const manifest = searchStatus.manifest && typeof searchStatus.manifest === 'object' ? searchStatus.manifest : {};
    const searchTables = searchStatus.tables && typeof searchStatus.tables === 'object' ? searchStatus.tables : {};
    const requiredIndices = searchStatus.required && typeof searchStatus.required === 'object' ? searchStatus.required : {};
    const tableName = String(manifest.chunks_table || support.tableName || '').trim();
    const embeddingChanged = searchStatus.reason === 'wiki_search_embedding_model_changed';
    const searchReady = searchStatus.ready === true && !embeddingChanged;
    const statusValue = embeddingChanged ? 'Keyword search' : searchReady ? 'Ready' : 'Check';
    const statusTone = searchReady ? 'good' : 'warning';
    const issueText = (Array.isArray(searchStatus.errors) && searchStatus.errors.length)
      ? searchStatus.errors[0]
      : String(searchStatus.reason || reason || 'ready');
    const readyIndexCount = Object.values(requiredIndices).filter(Boolean).length;
    const requiredIndexCount = Object.keys(requiredIndices).length;
    if (summary) {
      const documentCount = stats.searchSearchable == null ? '' : ` · 검색 문서 ${formatNumber(searchable)}개`;
      const label = embeddingChanged ? '키워드 검색' : searchReady ? '사용 가능' : '확인 필요';
      replaceAdminHtml(summary, `LanceDB${documentCount} <span class="pill ${statusTone}">${label}</span>`);
    }

    grid.innerHTML = `
      <section class="admin-meta-hero compact two-col">
        <div class="admin-meta-copy">
          <span class="admin-meta-label">LanceDB hybrid search</span>
          <strong class="admin-meta-title">${esc(statusValue)}</strong>
          <span class="admin-meta-note">${esc(issueText)}</span>
        </div>
        <div class="admin-meta-chip-row">
          <span class="admin-meta-chip">${esc(embeddingProviderLabel(provider))}</span>
          <span class="admin-meta-chip">${esc(model || 'model unset')}</span>
          <span class="admin-meta-chip">${esc(dimensions ? `${formatNumber(dimensions)} dims` : 'dims unset')}</span>
          <span class="admin-meta-chip">${esc(`${device}/${dtype}`)}</span>
          ${support.embeddingRuntimeDevice ? `<span class="admin-meta-chip">runtime ${esc(support.embeddingRuntimeDevice)}</span>` : ''}
        </div>
      </section>
      ${adminMiniStatHtml('LanceDB', lanceOk ? 'Ready' : 'Missing', support.loadedName || 'native module', lanceOk ? 'good' : 'warning')}
      ${adminMiniStatHtml('Generation', formatNumber(searchStatus.generation || 0), searchReady ? 'active and verified' : issueText, statusTone)}
      ${adminMiniStatHtml('ANN', embeddingChanged ? 'Inactive' : semanticEnabled ? 'Enabled' : 'Disabled', `cutoff ${scoreCutoff > 0 ? scoreCutoff.toFixed(2) : 'off'}`, embeddingChanged ? 'warning' : semanticEnabled && supportEnabled ? 'good' : '')}
      ${adminMiniStatHtml('Queue', queueProgressValue, queueDetail, failed ? 'warning' : '')}
      ${adminMiniStatHtml('Searchable', formatNumber(searchable), `${formatNumber(lexicalPending)} lexical pending`, lexicalPending ? 'warning' : 'good')}
      ${adminMiniStatHtml('Vectors', formatNumber(vectorSynced), `${formatNumber(vectorPending)} pending`, vectorPending ? 'warning' : 'good')}
      ${adminMiniStatHtml(
        'Projection state',
        searchState.requiresFullRebuild ? 'Rebuild required' : 'Current',
        searchState.reason || `active generation ${formatNumber(searchState.activeGeneration || 0)}`,
        searchState.requiresFullRebuild ? 'warning' : 'good'
      )}
      ${adminMiniStatHtml('Table', tableName || '-', tableName ? 'active schema' : 'not created', '')}
      ${adminMiniStatHtml('Rows', `${formatNumber(searchTables.chunks || 0)} / ${formatNumber(searchTables.vectors || 0)}`, `chunks / vectors · edges ${formatNumber(searchTables.edges || 0)} · heads ${formatNumber(searchTables.heads || 0)}`, searchReady ? 'good' : '')}
      ${adminMiniStatHtml('Indices', `${formatNumber(readyIndexCount)} / ${formatNumber(requiredIndexCount)}`, 'BM25 · n-gram · ANN · scalar · labels', readyIndexCount === requiredIndexCount && requiredIndexCount ? 'good' : 'warning')}
      ${lastEmbedding ? adminMiniStatHtml(
        'Embedding last',
        formatCompactJobDuration(Number(lastEmbedding.hostTotalMs || 0)),
        `${formatNumber(lastEmbedding.textCount || 0)} texts · queue ${formatCompactJobDuration(Number(lastEmbedding.queueWaitMs || 0))}${lastEmbeddingThermalState}`,
        lastEmbedding.outcome === 'completed' ? 'good' : 'warning'
      ) : ''}
      ${support.embeddingDeviceFallbackReason ? adminMiniStatHtml('Fallback', 'CPU', support.embeddingDeviceFallbackReason, 'warning') : ''}
    `;
    setNotice(
      'adminVectorNotice',
      searchReady
        ? 'LanceDB hybrid 검색 generation과 필수 인덱스가 준비됐습니다.'
        : `검색 인덱스를 확인하세요: ${issueText}`,
      searchReady ? 'good' : 'warning'
    );
    renderAdminVectorProgress();
  }

  function renderAdminVectorProgress() {
    const mount = document.getElementById('adminVectorProgress');
    const rebuildButton = document.getElementById('adminRebuildVectorIndexBtn');
    const fullRebuildButton = document.getElementById('adminFullRebuildVectorIndexBtn');
    const drainButton = document.getElementById('adminDrainVectorSyncBtn');
    const prewarmButton = document.getElementById('adminPrewarmEmbeddingBtn');
    const job = currentVectorJob();
    const active = Boolean(job && !isTerminalJobStatus(job.status));
    if (rebuildButton) rebuildButton.disabled = active || state.adminVectorStarting === true;
    if (fullRebuildButton) fullRebuildButton.disabled = active || state.adminVectorStarting === true;
    if (drainButton) drainButton.disabled = active || state.adminVectorStarting === true;
    if (prewarmButton) prewarmButton.disabled = active || state.adminVectorStarting === true;
    if (!mount) return;
    if (state.adminVectorStarting) {
      mount.hidden = false;
      mount.className = 'job-progress-status muted';
      mount.textContent = '유지보수 작업을 시작하고 있습니다…';
      return;
    }
    if (!job) {
      mount.hidden = true;
      mount.innerHTML = '';
      return;
    }
    const status = String(job.status || 'queued');
    const phase = String(job.phase || '').trim();
    const progressText = formatJobProgress(job.progress);
    const throughputText = formatVectorJobThroughput(job);
    const stats = job.stats && typeof job.stats === 'object' ? job.stats : {};
    const failed = Number(stats.failed || job.result?.failed || 0);
    const remaining = Number(stats.remaining || job.result?.remaining || 0);
    const processed = Number(stats.processed || job.result?.processed || 0);
    const kind = String(job.kind || '') === 'wiki_search_drain'
      ? 'Search projection drain'
      : 'Search index 재구축';
    const details = [
      progressText,
      throughputText,
      processed ? `processed=${formatNumber(processed)}` : '',
      remaining ? `remaining=${formatNumber(remaining)}` : '',
      failed ? `failed=${formatNumber(failed)}` : ''
    ].filter(Boolean).join(' · ');
    mount.hidden = false;
    mount.className = `job-progress-status ${escAttr(jobTone(status))}`;
    mount.innerHTML = `
      <div class="job-progress-status-head" role="status" aria-live="polite">
        <span class="pill ${escAttr(jobTone(status))}">${esc(status)}</span>
        <span>${esc(kind)}</span>
        ${phase ? `<span>${esc(phase)}</span>` : ''}
      </div>
      ${jobProgressBarHtml(job.progress, '검색 작업 진행률')}
      ${details ? `<div class="job-meta">${esc(details)}</div>` : ''}
      ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
    `;
  }

  function renderOpsSummary() {
    renderSidebarSummary();
    if (state.view !== 'admin' || state.adminSection !== 'operations') return;
    const el = document.getElementById('opsSummary');
    if (!el) return;

    const active = activeJobCount();
    const failed = state.jobs.filter((job) => String(job.status || '') === 'failed').length;
    const completed = state.jobs.filter((job) => String(job.status || '') === 'completed').length;
    const threads = state.threads.length || (state.messages.length ? 1 : 0);

    el.innerHTML = [
      metricCardHtml('Active Jobs', formatNumber(active), '현재 진행 중 작업', active > 0 ? 'good' : ''),
      metricCardHtml('Completed', formatNumber(completed), '완료된 작업', ''),
      metricCardHtml('Failed', formatNumber(failed), '오류 또는 실패', failed > 0 ? 'warning' : ''),
      metricCardHtml('History Store', state.historyMeta?.mode || state.status?.historyStoreMode || '-', `${formatNumber(threads)}개 thread`, '')
    ].join('');
  }

  function jobTitle(job) {
    const kind = String(job.kind || '');
    if (kind === 'wiki_search_rebuild') return job.payload?.forceFullRebuild ? '전체 재색인' : '검색 인덱스 부분 복구';
    return ({
      wiki_search_drain: '검색 대기열 처리',
      wiki_search_optimize: '검색 인덱스 최적화',
      wiki_import: '문서 가져오기',
      wiki_kb_import: '지식 자료 가져오기'
    })[kind] || kind || '백그라운드 작업';
  }

  function jobStatusLabel(job) {
    if (job.cancel_requested && !isTerminalJobStatus(job.status)) return '취소 요청 중';
    return ({ queued: '대기 중', running: '진행 중', completed: '완료', failed: '실패', canceled: '취소됨' })[job.status] || job.status || '대기 중';
  }

  function jobProgressBarHtml(progress, label) {
    const total = Number(progress?.total);
    if (!Number.isFinite(total) || total <= 0) return '';
    const current = Math.max(0, Math.min(Number(progress.current) || 0, total));
    return `<progress class="admin-job-progress" aria-label="${escAttr(label)}" value="${current}" max="${total}"></progress>`;
  }

  function jobRowHtml(job) {
    const title = jobTitle(job);
    const id = escAttr(job.job_id);
    const mode = ({ balanced: '균형 모드', throughput: '처리량 모드' })[job.payload?.executionMode];
    return `
      <article class="admin-resource-row">
        <div class="admin-row-copy">
          <strong>${esc(title)}</strong>
          <small>${esc([formatTime(job.created_at), mode].filter(Boolean).join(' · '))}</small>
          ${isTerminalJobStatus(job.status) ? '' : jobProgressBarHtml(job.progress, `${title} 진행률`)}
        </div>
        <span class="pill ${escAttr(jobTone(job.status))}">${esc(jobStatusLabel(job))}</span>
        <div class="admin-row-actions"><button type="button" class="secondary" id="adminJobOpen-${id}" data-admin-job-open="${id}" aria-haspopup="dialog" aria-label="${escAttr(title)} 상세">상세</button></div>
      </article>
    `;
  }

  function renderJobDialog(dialog) {
    const jobId = dialog.dataset.jobId;
    const job = state.jobs.find((row) => row.job_id === jobId);
    const body = document.getElementById('adminJobDialogBody');
    document.getElementById('adminJobDialogTitle').textContent = job ? jobTitle(job) : '작업 상세';
    if (!job) {
      replaceAdminHtml(body, '<p class="empty-note">이 작업은 최근 작업 목록에서 제외되었습니다.</p>');
      return;
    }
    const id = escAttr(jobId);
    const open = (detailsId) => body.dataset.jobId === jobId && document.getElementById(detailsId)?.open ? ' open' : '';
    const progress = [job.phase, formatJobProgress(job.progress)].filter(Boolean).join(' · ');
    const stats = summarizeJobStats(job.stats);
    const source = job.meta?.current_source_uri || job.meta?.last_trace?.source_uri;
    const payload = Object.entries(job.payload || {}).map(([key, value]) => `${key}=${value}`).join(' · ');
    const needsDetails = !job.details_loaded && (job.has_result || Number(job.history_count || 0) > 0);
    replaceAdminHtml(body, `
      <p class="job-meta">${esc(job.kind)} · ${esc(jobId)} · ${esc(formatTime(job.created_at))}</p>
      <span class="pill ${escAttr(jobTone(job.status))}">${esc(jobStatusLabel(job))}</span>
      ${jobProgressBarHtml(job.progress, '작업 진행률')}
      ${progress ? `<p class="job-meta">${esc(progress)}</p>` : ''}
      ${stats ? `<p class="job-meta">${esc(stats)}</p>` : ''}
      ${source ? `<p class="job-meta">현재 자료 · ${esc(source)}</p>` : ''}
      ${payload ? `<p class="job-meta">${esc(payload)}</p>` : ''}
      ${job.error ? `<p class="job-error">${esc(job.error)}</p>` : ''}
      ${job.result != null ? `<details id="adminJobResult" class="details-block"${open('adminJobResult')}><summary id="adminJobResultSummary">결과</summary><pre>${esc(JSON.stringify(job.result, null, 2))}</pre></details>` : ''}
      ${job.history?.length ? `<details id="adminJobHistory" class="details-block"${open('adminJobHistory')}><summary id="adminJobHistorySummary">상태 이력</summary><pre>${esc(JSON.stringify(job.history, null, 2))}</pre></details>` : ''}
      <div class="admin-row-actions">
        ${needsDetails ? `<button type="button" class="secondary" id="adminLoadJobDetails" data-job-details="${id}">상세 불러오기</button>` : ''}
        ${isTerminalJobStatus(job.status) ? '' : `<button type="button" class="secondary danger" id="adminCancelCurrentJob" data-job-cancel="${id}" ${job.cancel_requested ? 'disabled' : ''}>작업 취소</button>`}
      </div>
    `);
    body.dataset.jobId = jobId;
  }

  function openJobDialog(event) {
    const trigger = event.target.closest('[data-admin-job-open]');
    if (!trigger) return;
    const dialog = document.getElementById('adminJobDialog');
    dialog.dataset.jobId = trigger.dataset.adminJobOpen;
    renderJobDialog(dialog);
    const notice = document.getElementById('adminJobDialogNotice');
    notice.hidden = true;
    dialog.onclick = (event) => {
      if (event.target.closest('[data-job-details], [data-job-cancel]')) notice.hidden = true;
    };
    dialog.onclose = () => (document.getElementById(trigger.id) || document.getElementById('jobFilter'))?.focus({ preventScroll: true });
    dialog.showModal();
  }

  function renderJobs() {
    const list = document.getElementById('adminJobRows');
    if (!list) return;
    const rows = filteredJobs();
    const countPill = document.getElementById('jobCountPill');
    const countText = `${formatNumber(rows.length)}건 표시`;
    if (countPill && countPill.textContent !== countText) countPill.textContent = countText;
    const empty = state.jobFilter && state.jobFilter !== 'all' ? '선택한 상태의 작업이 없습니다.' : '아직 실행한 백그라운드 작업이 없습니다.';
    replaceAdminHtml(list, rows.map(jobRowHtml).join('') || `<p class="empty-note">${empty}</p>`);
    list.onclick = openJobDialog;
    const dialog = document.getElementById('adminJobDialog');
    if (dialog?.open) renderJobDialog(dialog);
  }

  function setJobControls({ activeJob }) {
    const cancelEl = document.getElementById('cancelJobId');
    if (cancelEl && activeJob?.job_id && document.activeElement !== cancelEl
        && (!cancelEl.value || cancelEl.value === suggestedCancelJobId)) {
      suggestedCancelJobId = activeJob.job_id;
      cancelEl.value = suggestedCancelJobId;
    }
    setValue('jobFilter', state.jobFilter);
  }

  function renderRawJobs() {
    const output = document.getElementById('jobsRaw');
    const disclosure = output?.closest?.('details');
    if (output && disclosure && !disclosure.open) {
      output.textContent = '펼치면 최신 작업 원본 데이터를 표시합니다.';
      return;
    }
    setInfo('jobsRaw', state.jobs);
  }

  function renderCancelError(err) {
    setInfo('jobsRaw', '오류: ' + err.message);
    setNotice('adminNotice', `작업 요청 실패: ${err.message}`, 'danger');
    if (document.getElementById('adminJobDialog')?.open) {
      const notice = document.getElementById('adminJobDialogNotice');
      notice.textContent = `작업 요청 실패: ${err.message}`;
      notice.hidden = false;
    }
  }

  return {
    adminMiniStatHtml,
    formatCompactJobDuration,
    renderAdminVectorStatus,
    renderAdminVectorProgress,
    renderOpsSummary,
    renderJobs,
    setJobControls,
    renderRawJobs,
    renderCancelError
  };
}

module.exports = { createAdminJobsView };
