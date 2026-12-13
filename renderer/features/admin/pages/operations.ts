const { replaceAdminHtml } = require('../interaction');
const { sectionLink } = require('../settings-markup');

function createAdminOperationsPage({ agenticAdminView, jobsView }) {
  function operationsMaintenanceHtml() {
    return `
      <section class="admin-sheet" aria-labelledby="admin-vector-maintenance-heading">
        <header class="admin-section-heading">
          <h2 id="admin-vector-maintenance-heading">검색 인덱스 유지보수</h2>
          <span id="adminVectorSummary" class="admin-list-tools" role="status">SQLite · 상태 확인 중</span>
        </header>
        <div class="admin-sheet-body">
          <div class="admin-setting-row">
            <label class="admin-setting-label" for="adminWikiSearchRebuildExecutionMode">실행 모드</label>
            <div class="admin-setting-control"><select id="adminWikiSearchRebuildExecutionMode" aria-describedby="adminExecutionModeHint">
              <option value="balanced" selected>균형 모드 · UI 우선</option>
              <option value="throughput">처리량 모드</option>
            </select></div>
            <small class="admin-field-hint" id="adminExecutionModeHint">균형 모드는 앱의 응답성을, 처리량 모드는 색인 속도를 우선합니다.</small>
          </div>
          <div class="admin-resource-row">
            <div class="admin-row-copy"><strong>임베딩 준비</strong><small>검색에 사용할 로컬 임베딩 모델을 미리 불러옵니다.</small></div>
            <div class="admin-row-actions"><button type="button" class="secondary" id="adminPrewarmEmbeddingBtn">준비</button></div>
          </div>
          <div class="admin-resource-row">
            <div class="admin-row-copy"><strong>대기열 처리</strong><small>새 자료와 갱신된 문서를 검색 인덱스에 반영합니다.</small></div>
            <div class="admin-row-actions"><button type="button" class="secondary" id="adminDrainVectorSyncBtn">처리 시작</button></div>
          </div>
          <div class="admin-resource-row">
            <div class="admin-row-copy"><strong>부분 복구</strong><small>누락되거나 오래된 검색 인덱스를 복구합니다.</small></div>
            <div class="admin-row-actions"><button type="button" class="secondary" id="adminRebuildVectorIndexBtn">복구 시작</button></div>
          </div>
          <div class="admin-resource-row">
            <div class="admin-row-copy"><strong>전체 재색인</strong><small>모든 문서의 검색 인덱스를 다시 만듭니다. 작업 중에는 검색이 느려질 수 있습니다.</small></div>
            <div class="admin-row-actions"><button type="button" class="secondary danger" id="adminFullRebuildVectorIndexBtn" data-admin-confirm-impact="full-reindex">전체 재색인</button></div>
          </div>
          <div id="adminVectorProgress" class="job-progress-status muted" hidden></div>
          <details class="admin-advanced-disclosure">
            <summary id="admin-vector-diagnostics-heading">SQLite 검색 진단</summary>
            <span id="adminVectorNotice" class="notice neutral" role="status">검색 인덱스 상태를 확인하고 있습니다.</span>
            <div id="adminVectorStatusGrid" class="model-meta-grid admin-vector-status-grid"></div>
          </details>
        </div>
      </section>
    `;
  }

  function operationsJobsHtml() {
    return `
      <section class="admin-sheet admin-sheet-start" aria-labelledby="admin-jobs-heading">
        <header class="admin-section-heading">
          <h2 id="admin-jobs-heading">백그라운드 작업</h2>
          <div class="admin-list-tools">
            ${sectionLink('operations/maintenance', '인덱스 유지보수')}
            <select id="jobFilter" aria-label="작업 상태 필터">
              <option value="all">모든 상태</option>
              <option value="active">진행 중</option>
              <option value="completed">완료</option>
              <option value="failed">실패</option>
              <option value="canceled">취소됨</option>
            </select>
            <span id="jobCountPill" class="sr-only" role="status"></span>
            <button type="button" id="refreshJobs" class="secondary" aria-label="작업 목록 새로고침">새로고침</button>
          </div>
        </header>
        <div class="admin-sheet-body">
          <div id="jobsList">
            <div id="adminJobRows"></div>
            <dialog id="adminJobDialog" class="admin-resource-dialog" aria-labelledby="adminJobDialogTitle">
              <header class="admin-dialog-heading"><h2 id="adminJobDialogTitle">작업 상세</h2><form method="dialog"><button class="secondary" autofocus>닫기</button></form></header>
              <div id="adminJobDialogBody" class="admin-dialog-body"></div>
              <p id="adminJobDialogNotice" class="notice danger" role="alert" hidden></p>
            </dialog>
          </div>
          <details id="jobsRawDisclosure" class="admin-advanced-disclosure">
            <summary>작업 통계와 원본 데이터</summary>
            <div id="opsSummary" class="admin-operations-summary"></div>
            <div class="admin-operation-inline-form">
              <input id="cancelJobId" placeholder="취소할 작업 ID" aria-label="취소할 작업 ID" />
              <button type="button" id="cancelJob" class="secondary danger">작업 취소</button>
            </div>
            <pre id="jobsRaw" class="admin-raw-output"></pre>
          </details>
        </div>
      </section>
    `;
  }

  function operationsPageHtml() {
    return `
      <div class="admin-page-panel" data-admin-page-panel="operations" hidden>
        ${operationsJobsHtml()}
        <div id="adminProcessesMount">${agenticAdminView.adminAgenticProcessesHtml()}</div>
      </div>
      <div class="admin-page-panel" data-admin-page-panel="operations/maintenance" hidden>
        ${operationsMaintenanceHtml()}
      </div>
    `;
  }

  function renderOperationsStatus() {
    const processes = document.getElementById('adminProcessesMount');
    if (processes) replaceAdminHtml(processes, agenticAdminView.adminAgenticProcessesHtml());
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
