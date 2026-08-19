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
    if (total > 0) {
      const percent = Math.min(100, Math.max(0, Math.round((current / total) * 100)));
      return `${formatNumber(current)} / ${formatNumber(total)} ${unit} · ${percent}%`;
    }
    if (current > 0) {
      return `${formatNumber(current)} ${unit}`;
    }
    return '';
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
    if (state.jobFilter === 'failed') {
      return state.jobs.filter((job) => String(job.status || '') === 'failed');
    }
    if (state.jobFilter === 'completed') {
      return state.jobs.filter((job) => String(job.status || '') === 'completed');
    }
    return [...state.jobs];
  }

  function embeddingProviderLabel(value) {
    const provider = String(value || 'local_transformers').trim();
    if (provider === 'local_transformers') return 'Local Transformers';
    if (provider === 'openai_compatible') return 'OpenAI-compatible';
    return 'Disabled';
  }

  function vectorReasonLabel(reason) {
    const key = String(reason || '').trim();
    const labels = {
      pending_write: '문서 변경 후 drain 대기',
      delete_cleanup: '삭제 문서 벡터 정리 대기',
      retry_after_failure: 'sync 실패 후 재시도 대기',
      doc_missing_cleanup: '사라진 문서 큐 정리 대기',
      non_wiki_cleanup: '비활성/비-Wiki 큐 정리 대기',
      support_unavailable: 'Embedding 또는 LanceDB 사용 불가',
      queue_pending: '벡터 큐가 남아 있음',
      failed_rows: '실패 상태 문서가 있음',
      config_changed_or_unknown: '현재 설정에 맞는 synced 벡터가 없음',
      vector_hash_mismatch: '현재 설정/문서 hash와 기존 벡터가 다름',
      vector_table_missing_for_synced_docs: '모델/차원 변경으로 전체 rebuild 필요'
    };
    return labels[key] || key || '알 수 없음';
  }

  function vectorReasonRowsHtml(id, title, rows) {
    const items = Array.isArray(rows) ? rows : [];
    const body = items.length
      ? items.map((row) => {
          const reason = typeof row === 'string' ? row : row.reason;
          const count = typeof row === 'string' ? 0 : Number(row.count || 0);
          return `<span class="admin-meta-chip">${esc(vectorReasonLabel(reason))}${count ? ` ${formatNumber(count)}` : ''}</span>`;
        }).join('')
      : '<span class="admin-meta-chip">없음</span>';
    return `
      <section class="admin-mini-stat two-col" id="${escAttr(id)}">
        <span class="admin-mini-stat-label">${esc(title)}</span>
        <div class="admin-meta-chip-row">${body}</div>
      </section>
    `;
  }

  function renderAdminVectorStatus() {
    const grid = document.getElementById('adminVectorStatusGrid');
    const notice = document.getElementById('adminVectorNotice');
    if (!grid || !notice) return;
    const cfg = currentConfig();
    const wiki = cfg.wiki || {};
    const support = state.status?.wikiVectorSupport || state.wikiStats?.vectorSupport || {};
    const stats = state.wikiStats || {};
    const enabledField = document.getElementById('adminWikiSemanticSearchEnabled');
    const cutoffField = document.getElementById('adminWikiSemanticScoreThreshold');
    const semanticEnabled = enabledField ? Boolean(enabledField.checked) : wiki.semanticSearchEnabled !== false;
    const provider = String(support.embeddingProvider || wiki.embeddingProvider || 'local_transformers');
    const model = String(support.embeddingModel || wiki.embeddingModel || 'intfloat/multilingual-e5-small');
    const dimensions = Number(support.embeddingDimensions || wiki.embeddingDimensions || 384);
    const device = String(support.embeddingDevice || wiki.embeddingDevice || 'auto');
    const dtype = String(support.embeddingDtype || wiki.embeddingDtype || 'q8');
    const scoreCutoff = previewUnitNumber(cutoffField?.value, Number(wiki.semanticScoreThreshold ?? 0.7));
    const lanceOk = Boolean(support.lanceOk ?? state.status?.lanceEnabled);
    const supportEnabled = Boolean(support.ok ?? (support.embeddingEnabled && lanceOk));
    const reason = String(support.reason || (semanticEnabled && provider !== 'disabled' ? 'pending_status' : 'embedding_disabled'));
    const vectorQueue = stats.vectorQueue && typeof stats.vectorQueue === 'object' ? stats.vectorQueue : {};
    const vectorReindex = stats.vectorReindex && typeof stats.vectorReindex === 'object' ? stats.vectorReindex : {};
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
    const durablePending = Number(vectorQueue.total ?? stats.vectorPending ?? 0);
    const durableStaged = Math.max(0, Number(vectorQueue.staged || 0));
    const liveStaged = Number(activeDrainProgress.staged);
    const staged = activeDrain && Number.isFinite(liveStaged)
      ? Math.max(0, liveStaged)
      : durableStaged;
    const failed = Math.max(Number(stats.vectorFailed || 0), Number(activeDrainStats.failed || 0));
    const queueProgressValue = `${formatNumber(durablePending)} / ${formatNumber(staged)}`;
    const queueDetail = [
      'total / staged',
      `${formatNumber(failed)} failed`
    ].join(' · ');
    const tableName = String(support.tableName || '').trim();
    const statusValue = supportEnabled ? 'Enabled' : semanticEnabled && provider !== 'disabled' ? 'Check' : 'Disabled';
    const statusTone = supportEnabled ? 'good' : semanticEnabled && provider !== 'disabled' ? 'warning' : '';
    const issueText = (Array.isArray(support.errors) && support.errors.length)
      ? support.errors[0]
      : reason || 'ready';

    grid.innerHTML = `
      <section class="admin-meta-hero compact two-col">
        <div class="admin-meta-copy">
          <span class="admin-meta-label">Semantic vector</span>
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
      ${adminMiniStatHtml('Vector', statusValue, supportEnabled ? 'search enabled' : reason || 'disabled', statusTone)}
      ${adminMiniStatHtml('Cutoff', scoreCutoff > 0 ? scoreCutoff.toFixed(2) : 'Off', 'semantic score', '')}
      ${adminMiniStatHtml('Queue', queueProgressValue, queueDetail, failed ? 'warning' : '')}
      ${adminMiniStatHtml('Table', tableName || '-', tableName ? 'active schema' : 'not created', '')}
      ${adminMiniStatHtml('Rows', formatNumber(support.rowCount || 0), support.vectorIndexReady ? 'vector_idx ready' : 'vector_idx pending', support.vectorIndexReady ? 'good' : '')}
      ${adminMiniStatHtml('Doc index', support.docIdIndexReady ? 'Ready' : 'Pending', 'doc_id_idx', support.docIdIndexReady ? 'good' : '')}
      ${lastEmbedding ? adminMiniStatHtml(
        'Embedding last',
        formatCompactJobDuration(Number(lastEmbedding.hostTotalMs || 0)),
        `${formatNumber(lastEmbedding.textCount || 0)} texts · queue ${formatCompactJobDuration(Number(lastEmbedding.queueWaitMs || 0))}${lastEmbeddingThermalState}`,
        lastEmbedding.outcome === 'completed' ? 'good' : 'warning'
      ) : ''}
      ${support.embeddingDeviceFallbackReason ? adminMiniStatHtml('Fallback', 'CPU', support.embeddingDeviceFallbackReason, 'warning') : ''}
      ${vectorReasonRowsHtml('adminVectorQueueReasons', 'Queue reasons', vectorQueue.reasons || [])}
      ${vectorReasonRowsHtml('adminVectorReindexReasons', vectorReindex.needed ? 'Reindex/drain needed' : 'Reindex/drain', vectorReindex.reasons || [])}
    `;
    setNotice(
      'adminVectorNotice',
      supportEnabled
        ? 'Embedding vector 검색을 사용할 수 있습니다.'
        : semanticEnabled && provider !== 'disabled'
          ? `Embedding 설정을 확인하세요: ${issueText}`
          : 'Semantic vector 검색은 비활성화되어 있습니다.',
      supportEnabled ? 'good' : semanticEnabled && provider !== 'disabled' ? 'warning' : 'neutral'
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
    if (rebuildButton) rebuildButton.disabled = active;
    if (fullRebuildButton) fullRebuildButton.disabled = active;
    if (drainButton) drainButton.disabled = active;
    if (prewarmButton) prewarmButton.disabled = active;
    if (!mount) return;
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
    const kind = String(job.kind || '') === 'wiki_vector_drain' ? 'Vector drain' : 'Vector 재색인';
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
      <div class="job-progress-status-head">
        <span class="pill ${escAttr(jobTone(status))}">${esc(status)}</span>
        <span>${esc(kind)}</span>
        ${phase ? `<span>${esc(phase)}</span>` : ''}
      </div>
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

  function renderJobs() {
    const list = document.getElementById('jobsList');
    const countPill = document.getElementById('jobCountPill');
    if (!list) return;

    const rows = filteredJobs();
    if (countPill) {
      countPill.textContent = state.jobFilter === 'all' ? `${rows.length}건` : `${rows.length}건 표시`;
    }

    if (!rows.length) {
      list.innerHTML = '<p class="empty-note">작업 내역이 없습니다.</p>';
      return;
    }

    list.innerHTML = rows
      .map((job) => {
        const status = String(job.status || 'queued');
        const tone = jobTone(status);
        const phase = String(job.phase || '').trim();
        const progressText = formatJobProgress(job.progress);
        const statsText = summarizeJobStats(job.stats);
        const lastTrace = job.meta?.last_trace && typeof job.meta.last_trace === 'object' ? job.meta.last_trace : null;
        const currentSource = String(job.meta?.current_source_uri || lastTrace?.source_uri || '').trim();
        const summary = Object.entries(job.payload || {})
          .map(([key, value]) => `${key}=${value}`)
          .join(' · ');
        const canCancel = !isTerminalJobStatus(status);
        return `
          <article class="job-card ${tone}">
            <div class="job-head">
              <div>
                <strong>${esc(job.kind || 'job')}</strong>
                <div class="job-sub">${esc(job.job_id || '-')}</div>
              </div>
              <span class="pill ${tone}">${esc(status)}</span>
            </div>
            <div class="job-meta">${esc(formatTime(job.created_at))} · ${esc(summary || 'payload 없음')}</div>
            ${
              phase || progressText
                ? `<div class="job-meta">${esc([phase ? `phase=${phase}` : '', progressText].filter(Boolean).join(' · '))}</div>`
                : ''
            }
            ${statsText ? `<div class="job-meta">${esc(statsText)}</div>` : ''}
            ${currentSource ? `<div class="job-meta">${esc(`current=${currentSource}`)}</div>` : ''}
            ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
            ${job.result ? `<details class="details-block"><summary>결과</summary><pre>${esc(JSON.stringify(job.result, null, 2))}</pre></details>` : ''}
            ${Array.isArray(job.history) && job.history.length > 0 ? `<details class="details-block"><summary>상태 이력</summary><pre>${esc(JSON.stringify(job.history, null, 2))}</pre></details>` : ''}
            ${!job.details_loaded && (job.has_result || Number(job.history_count || 0) > 0) ? `<div class="toolbar"><button type="button" class="secondary" data-job-details="${esc(job.job_id)}">상세 불러오기</button></div>` : ''}
            ${canCancel ? `<div class="toolbar"><button type="button" class="danger" data-job-cancel="${esc(job.job_id)}">이 작업 취소</button></div>` : ''}
          </article>
        `;
      })
      .join('');
  }

  function setJobControls({ activeJob }) {
    const cancelEl = document.getElementById('cancelJobId');
    if (cancelEl && activeJob?.job_id) cancelEl.value = activeJob.job_id;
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
