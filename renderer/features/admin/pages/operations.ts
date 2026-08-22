function createAdminOperationsPage({ agenticAdminView, jobsView }) {
  function operationsMaintenanceHtml() {
    return `
      <section class="admin-settings-section" aria-labelledby="admin-vector-maintenance-heading">
        <div class="admin-section-heading">
          <div><p class="eyebrow">LANCEDB SEARCH</p><h2 id="admin-vector-maintenance-heading">검색 인덱스 유지보수</h2></div>
        </div>
        <p class="admin-section-copy">대기열 처리, 부분 복구, 전체 재색인은 별도 저우선순위 프로세스에서 실행됩니다.</p>
        <div class="admin-operation-actions">
          <select id="adminWikiSearchRebuildExecutionMode" aria-label="검색 재색인 실행 모드">
            <option value="balanced" selected>균형 모드 (UI 우선)</option>
            <option value="throughput">처리량 모드</option>
          </select>
          <button type="button" class="secondary" id="adminPrewarmEmbeddingBtn">Embedding 준비</button>
          <button type="button" class="secondary" id="adminDrainVectorSyncBtn">대기열 처리</button>
          <button type="button" class="secondary" id="adminRebuildVectorIndexBtn">검색 인덱스 복구</button>
          <button type="button" id="adminFullRebuildVectorIndexBtn" data-admin-confirm-impact="full-reindex">전체 재색인</button>
        </div>
        <span id="adminVectorNotice" class="notice neutral" role="status">검색 인덱스 상태를 준비 중입니다.</span>
        <div id="adminVectorProgress" class="job-progress-status muted" hidden></div>
      </section>
      <section class="admin-settings-section" aria-labelledby="admin-vector-diagnostics-heading">
        <div class="admin-section-heading"><div><p class="eyebrow">DIAGNOSTICS</p><h2 id="admin-vector-diagnostics-heading">LanceDB 검색 진단</h2></div></div>
        <div id="adminVectorStatusGrid" class="model-meta-grid admin-vector-status-grid"></div>
      </section>
    `;
  }

  function operationsJobsHtml() {
    return `
      <section class="admin-settings-section" aria-labelledby="admin-jobs-heading">
        <div class="admin-section-heading">
          <div><p class="eyebrow">JOBS</p><h2 id="admin-jobs-heading">작업</h2></div>
          <div class="admin-operation-actions">
            <select id="jobFilter" aria-label="작업 상태 필터">
              <option value="all">전체</option>
              <option value="active">진행 중</option>
              <option value="failed">실패</option>
              <option value="completed">완료</option>
            </select>
            <span id="jobCountPill" class="pill">0건</span>
            <button type="button" id="refreshJobs" class="secondary">새로고침</button>
          </div>
        </div>
        <div id="opsSummary" class="admin-operations-summary"></div>
        <div id="jobsList" class="jobs-list"></div>
        <details id="jobsRawDisclosure" class="admin-advanced-disclosure">
          <summary>작업 직접 취소와 원본 데이터</summary>
          <div class="admin-operation-inline-form">
            <input id="cancelJobId" placeholder="job id" aria-label="취소할 작업 ID" />
            <button type="button" id="cancelJob" class="secondary danger">작업 취소</button>
          </div>
          <pre id="jobsRaw" class="admin-raw-output"></pre>
        </details>
      </section>
    `;
  }

  function operationsPageHtml() {
    return `
      <section class="admin-page-panel" data-admin-page-panel="operations" aria-labelledby="admin-operations-page-title">
        <div class="admin-page-layout">
          <div class="admin-page-main">
            <header class="admin-page-heading">
              <p class="eyebrow">OPERATIONS</p>
              <h1 id="admin-operations-page-title">상태·작업</h1>
              <p>Vector 유지보수, 진단, 백그라운드 작업과 프로세스를 관리합니다.</p>
            </header>
            ${operationsMaintenanceHtml()}
            ${operationsJobsHtml()}
            ${agenticAdminView.adminAgenticProcessesHtml()}
          </div>
          <aside class="admin-status-rail" data-admin-status-rail="operations" aria-label="운영 요약">
            <section class="admin-status-section">
              <p class="eyebrow">IMPACT</p>
              <h2>실행 전 확인</h2>
              <p class="admin-section-copy">전체 재색인과 프로세스 종료는 현재 작업에 영향을 줄 수 있습니다.</p>
            </section>
          </aside>
        </div>
      </section>
    `;
  }

  function renderOperationsStatus() {
    jobsView.renderAdminVectorStatus();
    jobsView.renderAdminVectorProgress();
    jobsView.renderOpsSummary();
    jobsView.renderJobs();
    jobsView.renderRawJobs();
  }

  return {
    html: operationsPageHtml,
    renderStatus: renderOperationsStatus
  };
}

module.exports = { createAdminOperationsPage };
