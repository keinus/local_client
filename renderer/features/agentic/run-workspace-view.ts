function createAgenticRunWorkspaceView(dependencies: any = {}) {
  const { state, transcript, esc, escAttr, formatNumber, executionLogView } = dependencies;
  const {
    latestAgenticTodoOutput, agenticTodosFromOutput,
    agenticTodoStatusTone, agenticTodoStatusLabel, agenticCurrentActivity,
    agenticRunEventList, agenticRunTranscriptSegments,
    agenticIsStepActivitySegment, agenticSegmentTitle, agenticSegmentSummary
  } = transcript;

  function agenticTodoProgress(run) {
    const output = latestAgenticTodoOutput(run);
    const todos = agenticTodosFromOutput(output);
    const completed = todos.filter((todo) => String(todo?.status || '') === 'completed').length;
    const total = todos.length;
    return { completed, total, label: total ? `${completed}/${total} 완료` : '계획 없음', todos };
  }

  function elapsedLabel(milliseconds) {
    const seconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
    const hours = String(Math.floor(seconds / 3600)).padStart(2, '0');
    const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
    const remaining = String(seconds % 60).padStart(2, '0');
    return `${hours}:${minutes}:${remaining}`;
  }

  function agenticRunPresentation(run, nowMs = Date.now()) {
    const activity = agenticCurrentActivity(run);
    const progress = agenticTodoProgress(run);
    const startedMs = Date.parse(run?.startedAt || run?.createdAt || '');
    const terminalMs = Date.parse(run?.completedAt || run?.updatedAt || '');
    const active = ['running', 'waiting_approval'].includes(String(activity.status || ''));
    const endMs = active ? Number(nowMs) : terminalMs;
    return {
      status: String(activity.status || 'idle'),
      activitySource: String(activity.source || ''),
      statusLabel: String(activity.runLabel || '대기'),
      tone: String(activity.tone || 'subtle'),
      activityLabel: String(activity.activityLabel || '대기 중'),
      todoCompleted: progress.completed,
      todoTotal: progress.total,
      todoLabel: progress.label,
      elapsedLabel: elapsedLabel(Number.isFinite(startedMs) && Number.isFinite(endMs) ? endMs - startedMs : 0),
      live: active
    };
  }

  function agenticApprovalPresentation(row) {
    const request = row?.request && typeof row.request === 'object' ? row.request : {};
    const operation = String(row?.operation || row?.toolName || row?.tool || request.tool || '').toLowerCase();
    const args = row?.arguments && typeof row.arguments === 'object'
      ? row.arguments
      : request.input && typeof request.input === 'object'
        ? request.input
        : {};
    const purpose = /terminal|process|command/.test(operation)
      ? '명령 실행'
      : /write|patch|file/.test(operation)
        ? '파일 변경'
        : /git/.test(operation)
          ? 'Git 작업'
          : '도구 실행';
    const command = String(args.command || args.path || row?.summary || row?.request || operation || '요청 내용 없음');
    const scope = String(row?.cwd || args.cwd || args.workdir || state.agenticWorkspaceRootLabel || '현재 workspace');
    const lowRisk = /read|search|list|get/.test(operation);
    return {
      purpose,
      command,
      scope,
      riskLabel: lowRisk ? '낮음' : '확인 필요',
      riskTone: lowRisk ? 'good' : 'warning',
      reason: lowRisk
        ? '읽기 범위를 확인한 뒤 계속합니다.'
        : 'workspace에 변경 또는 실행 영향이 있어 승인이 필요합니다.'
    };
  }

  function renderAgenticRunHeader(context: any = {}) {
    const run = context.run && typeof context.run === 'object' ? context.run : null;
    const presentation = agenticRunPresentation(run);
    const title = String(context.runTitle || run?.prompt || run?.task || '새 Agentic 작업').trim();
    return `
      <header class="agentic-run-header" data-agentic-run-header tabindex="-1">
        <div class="agentic-run-title">
          <h2>${esc(title)}</h2>
        </div>
        <div class="agentic-run-state">
          <span class="agentic-run-announcement" role="status" aria-live="polite">
            <span class="pill ${escAttr(presentation.tone)}" data-agentic-run-status-label data-agentic-run-status="${escAttr(presentation.status)}">${esc(presentation.statusLabel)}</span>
            <span data-agentic-current-activity data-agentic-activity-source="${escAttr(presentation.activitySource)}">${esc(presentation.activityLabel)}</span>
          </span>
          <span data-agentic-todo-progress>${esc(presentation.todoLabel)}</span>
          <time data-agentic-elapsed>${esc(presentation.elapsedLabel)}</time>
        </div>
        <div class="agentic-run-toolbar">
          <button id="agenticTaskInboxToggle" type="button" class="secondary slim-btn agentic-history-trigger" data-agentic-task-inbox-toggle aria-controls="agenticTaskInbox" aria-expanded="${state.agenticTaskInboxOpen}">작업 기록</button>
          <button type="button" class="secondary slim-btn" data-agentic-new-task ${context.newTaskDisabled ? 'disabled' : ''}>새 작업</button>
          <button id="agenticInspectorToggle" type="button" class="secondary slim-btn agentic-drawer-trigger" data-agentic-inspector-toggle aria-controls="agenticWorkInspector" aria-expanded="${context.inspectorExpanded === true}">작업 상태</button>
          ${context.cancelable ? '<button type="button" class="secondary slim-btn danger" id="cancelAgenticRunBtn">중지</button>' : ''}
        </div>
      </header>
    `;
  }

  function renderAgenticCenterTabs(context: any = {}) {
    const selected = ['document', 'changes', 'conversation', 'verification', 'logs'].includes(String(state.agenticCenterView || ''))
      ? String(state.agenticCenterView)
      : 'conversation';
    const centerViews = [
      ['conversation', '대화', 'agenticConversationPanel'],
      ['document', '요청·계획', 'agenticDocumentPanel'],
      ['changes', `변경 ${formatNumber(Number(context.changedFiles || 0))}`, 'agenticChangesPanel'],
      ['verification', `검증 ${formatNumber(Number(context.verificationCount || 0))}`, 'agenticVerificationPanel'],
      ['logs', `실행 기록 ${formatNumber(Number(context.logCount || 0))}`, 'agenticLogsPanel']
    ];
    return `
      <div class="agentic-center-bar">
        <div class="agentic-center-tabs" data-agentic-center-tabs role="tablist" aria-label="실행 보기">
          ${centerViews.map(([view, label, panelId]) => `
            <button id="agenticCenterTab-${view}" type="button" role="tab"
              data-agentic-center-view="${view}" aria-controls="${panelId}"
              aria-selected="${selected === view}" tabindex="${selected === view ? '0' : '-1'}">${esc(label)}</button>
          `).join('')}
        </div>
        ${context.toolsHtml && selected === 'conversation' ? `<div class="agentic-center-tools">${context.toolsHtml}</div>` : ''}
      </div>
    `;
  }

  function renderAgenticActivityView(run) {
    const rows = agenticRunTranscriptSegments(run)
      .filter((segment) => agenticIsStepActivitySegment(segment));
    return `
      <div class="agentic-activity-view" data-agentic-activity-view>
        ${rows.length ? rows.map((segment) => `
          <article class="agentic-activity-row" data-agentic-activity-kind="${escAttr(segment.kind || '')}">
            <span class="agentic-activity-marker" aria-hidden="true"></span>
            <div><strong>${esc(agenticSegmentTitle(segment))}</strong><p>${esc(agenticSegmentSummary(segment))}</p></div>
          </article>
        `).join('') : '<p class="empty-note">표시할 활동이 없습니다.</p>'}
      </div>
    `;
  }

  function agenticHypothesis(run) {
    const direct = String(run?.hypothesis || run?.workingHypothesis || '').trim();
    if (direct) return direct;
    const event = [...agenticRunEventList(run)].reverse().find((row) => {
      const type = String(row?.type || row?.event || '').trim().toLowerCase();
      return type === 'hypothesis' || type === 'working_hypothesis';
    });
    return String(event?.text || event?.message || event?.output?.hypothesis || '').trim();
  }

  function agenticVerificationRows(run) {
    const events = agenticRunEventList(run);
    const completion = [...events].reverse().find(event => event.type === 'completion_evidence')?.output
      || run?.completionEvidence || run?.stats?.completionEvidence;
    const plan = [...events].reverse().find(event => event.type === 'verification_plan')?.output || completion?.verificationPlan;
    if (Array.isArray(plan?.items)) return [
      ...plan.items.map(item => ({ ...item, summary: item.needsDiagnosis?.length ? '실패 원인 분석과 다음 조치 기록이 필요합니다.'
        : item.latest?.reason || '등록된 방법으로 실제 검증을 기다리고 있습니다.',
        status: item.blocked ? 'blocked' : item.needsDiagnosis?.length && item.status === 'passed' ? 'pending' : item.status })),
      ...(plan.missingRequirements || []).map(row => ({ id: row.id, title: row.description, status: 'pending',
        summary: '실행 명령·절차·PASS 조건을 포함한 검증 방안 등록이 필요합니다.' })),
      ...(plan.unplannedFailures || []).map(check => ({ title: `등록 외 검사: ${check.command}`, command: check.command,
        cwd: check.cwd, status: 'failed', summary: `종료 코드 ${check.exitCode}\n${(check.diagnostics || []).join('\n')}` }))
    ];
    // Older runs retain authoritative execution evidence without guessing from command names.
    return (completion?.checks || []).map(check => ({ title: check.command, command: check.command, cwd: check.cwd,
      summary: `종료 코드 ${check.exitCode ?? '미확인'}`, status: !check.completed ? 'pending' : check.stale ? 'stale'
        : check.exitCode === 0 ? 'passed' : 'failed' }));
  }

  function renderAgenticWorkDocument(run) {
    const progress = agenticTodoProgress(run);
    const hypothesis = agenticHypothesis(run);
    const files = Array.isArray(state.agenticGitStatus?.files) ? state.agenticGitStatus.files : [];
    const prompt = String(run?.prompt || run?.task || '').trim();
    return `
      <div class="agentic-work-document" data-agentic-work-document>
        <section class="agentic-document-lead">
          <p class="eyebrow">TASK BRIEF</p>
          <h3>${esc(prompt || '아직 실행 중인 작업이 없습니다.')}</h3>
        </section>
        <div class="agentic-document-grid">
          <section class="agentic-document-section">
            <div class="agentic-document-section-head"><span class="agentic-document-index">01</span><div><p class="eyebrow">WORKING HYPOTHESIS</p><h4>가설</h4></div></div>
            ${hypothesis
              ? `<p>${esc(hypothesis)}</p>`
              : '<p class="empty-note">아직 기록된 가설이 없습니다.</p>'}
          </section>
          <section class="agentic-document-section">
            <div class="agentic-document-section-head"><span class="agentic-document-index">02</span><div><p class="eyebrow">CHANGE PLAN</p><h4>변경 계획</h4></div></div>
            ${progress.todos.length ? `<ol class="agentic-document-plan">${progress.todos.map((todo) => `
              <li data-agentic-todo-status="${escAttr(String(todo?.status || 'pending'))}"><span aria-hidden="true"></span><div><strong>${esc(todo?.content || todo?.title || '')}</strong><small>${esc(agenticTodoStatusLabel(todo))}</small></div></li>
            `).join('')}</ol>` : '<p class="empty-note">구조화된 변경 계획이 아직 없습니다.</p>'}
          </section>
          <section class="agentic-document-section agentic-document-files">
            <div class="agentic-document-section-head"><span class="agentic-document-index">03</span><div><p class="eyebrow">WORKSPACE</p><h4>현재 workspace 변경</h4></div></div>
            ${files.length ? `<ul>${files.slice(0, 12).map((file) => `<li><code>${esc(file?.path || '')}</code><span>${esc(file?.xy || '')}</span></li>`).join('')}</ul>` : '<p class="empty-note">현재 Git 변경 파일이 없습니다.</p>'}
          </section>
        </div>
      </div>
    `;
  }

  function renderAgenticVerificationView(run) {
    const rows = agenticVerificationRows(run);
    const passed = rows.filter((row) => row.status === 'passed').length;
    const labels = { pending: '대기', passed: 'PASS', failed: 'FAIL', stale: '재검증 필요', blocked: '진행 불가' };
    return `
      <div class="agentic-verification-view" data-agentic-verification-view>
        <header><div><p class="eyebrow">VERIFICATION PLAN</p><h3>검증 방안과 실행 결과</h3></div><span class="pill ${rows.length && passed === rows.length ? 'good' : ''}">${esc(`${passed}/${rows.length} PASS`)}</span></header>
        ${rows.length ? `<div class="agentic-verification-list">${rows.map((row) => `
          <article data-agentic-verification-status="${escAttr(row.status)}"><span class="agentic-verification-mark" aria-hidden="true"></span><div><strong>${esc(row.title)}</strong>
            ${row.procedure ? `<p><b>방법</b> ${esc(row.procedure)}</p>` : ''}
            ${row.command ? `<p><code>${esc(row.command)}</code><br>작업 폴더: ${esc(row.cwd || '.')}</p>` : ''}
            ${row.passCriteria ? `<p><b>PASS 조건</b> ${esc(row.passCriteria)} · 종료 코드 0${row.outputIncludes?.length ? ` · 필수 출력: ${esc(row.outputIncludes.join(', '))}` : ''}</p>` : ''}
            ${row.basis ? `<p><b>선정 근거</b> ${esc(row.basis)}</p>` : ''}
            ${row.summary ? `<p>${esc(row.summary)}</p>` : ''}
            ${row.attempts?.length ? `<details><summary>실행·원인 분석 이력 ${formatNumber(row.attempts.length)}회</summary>${row.attempts.map((attempt, index) => `<div class="agentic-verification-attempt"><p>${index + 1}회 · ${esc(labels[attempt.status] || attempt.status)} · ${esc(attempt.reason)}</p>${attempt.output ? `<pre>${esc(attempt.output)}</pre>` : ''}${attempt.diagnosis ? `<p>원인: ${esc(attempt.diagnosis.cause)}<br>다음 조치: ${esc(attempt.diagnosis.nextAction)}</p>` : attempt.status === 'failed' ? '<p>실패 원인 분석이 필요합니다.</p>' : ''}</div>`).join('')}</details>` : ''}
          </div><span class="pill ${row.status === 'passed' ? 'good' : ['failed', 'blocked'].includes(row.status) ? 'danger' : ''}">${esc(labels[row.status] || '미확인')}</span></article>
        `).join('')}</div>` : '<div class="agentic-verification-empty"><h4>아직 등록된 검증 방안이 없습니다</h4><p>LLM이 실행 방법과 PASS 조건을 등록하면 여기에서 실제 결과와 원인 분석 이력을 확인할 수 있습니다.</p></div>'}
      </div>
    `;
  }

  function renderAgenticCommandLog(run) {
    const rows = agenticCommandLogRows(run);
    return `
      <div class="agentic-command-log" data-agentic-command-log>
        <header><div><p class="eyebrow">RUNTIME</p><h3>실행 기록</h3></div><span class="pill">${esc(rows.length ? `${rows.length}개 이벤트` : '이벤트 대기 중')}</span></header>
        <div class="agentic-command-log-scroll">
        ${executionLogView?.renderShell(run) || ''}
        <details class="agentic-legacy-log"><summary>런타임 기록 · ${rows.length}개 이벤트</summary>
        <div class="agentic-command-log-list" aria-label="명령 및 런타임 로그">
          ${rows.length ? rows.map((segment, index) => `
            <details data-agentic-log-kind="${escAttr(segment.kind || '')}" data-agentic-legacy-index="${index}"><summary><span class="agentic-command-log-step">${esc(segment.step ? `S${segment.step}` : '·')}</span><strong>${esc(agenticSegmentTitle(segment))}</strong><span>${esc(agenticSegmentSummary(segment))}</span></summary>
              <div class="agentic-record-body" data-agentic-legacy-body></div></details>
          `).join('') : '<p class="empty-note">Agent가 도구를 실행하면 명령과 결과가 여기에 표시됩니다.</p>'}
        </div></details>
        </div>
      </div>
    `;
  }

  function agenticCommandLogRows(run) {
    return agenticRunTranscriptSegments(run)
      .filter((segment) => agenticIsStepActivitySegment(segment));
  }

  function renderAgenticActivityTree(run) {
    const progress = agenticTodoProgress(run);
    const presentation = agenticRunPresentation(run);
    const activityRows = agenticRunTranscriptSegments(run)
      .filter((segment) => agenticIsStepActivitySegment(segment))
      .filter((segment) => !Array.isArray(segment?.output?.todos) && !/todo/i.test(String(segment?.tool || '')))
      .slice(-4);
    return `
      <section class="agentic-activity-tree" data-agentic-todo-inspector data-agentic-run-status="${escAttr(presentation.status)}">
        <header class="agentic-activity-tree-head">
          <div><h3>작업 상태</h3></div>
          <span class="pill agentic-todo-progress" data-agentic-todo-summary>${esc(progress.label)}</span>
        </header>
        <div class="agentic-activity-tree-current"><span class="agentic-tree-pulse" aria-hidden="true"></span><div><small>현재 활동</small><strong>${esc(presentation.activityLabel)}</strong></div></div>
        <div class="agentic-todo-list agentic-tree-todos" data-agentic-todo-visible-count="${progress.total}" data-agentic-todo-total-count="${progress.total}">
          ${progress.todos.length ? progress.todos.map((todo, index) => {
            const status = String(todo?.status || 'pending');
            return `<article class="agentic-todo-row ${escAttr(agenticTodoStatusTone(todo))}" data-agentic-todo-status="${escAttr(status)}"><span class="agentic-tree-node" aria-hidden="true">${status === 'completed' ? '' : index + 1}</span><div><strong class="agentic-todo-content">${esc(todo?.content || todo?.title || '')}</strong><small class="agentic-todo-state">${esc(agenticTodoStatusLabel(todo))}</small></div></article>`;
          }).join('') : '<p class="empty-note">아직 작업 계획이 없습니다.</p>'}
        </div>
        ${activityRows.length ? `<div class="agentic-tree-runtime"><h4>최근 실행 내역</h4>${activityRows.map((segment) => `<div><span aria-hidden="true"></span><p><strong>${esc(agenticSegmentTitle(segment))}</strong><small>${esc(agenticSegmentSummary(segment))}</small></p></div>`).join('')}</div>` : ''}
      </section>
    `;
  }

  function renderAgenticTodoInspector(run) {
    return renderAgenticActivityTree(run);
  }

  return {
    agenticTodoProgress,
    agenticRunPresentation,
    agenticApprovalPresentation,
    renderAgenticRunHeader,
    renderAgenticCenterTabs,
    renderAgenticActivityView,
    renderAgenticWorkDocument,
    renderAgenticVerificationView,
    agenticCommandLogRows,
    renderAgenticCommandLog,
    renderAgenticActivityTree,
    agenticVerificationRows,
    renderAgenticTodoInspector
  };
}

module.exports = { createAgenticRunWorkspaceView };
