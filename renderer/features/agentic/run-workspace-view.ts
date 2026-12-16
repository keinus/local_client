const { completionForRun, completionPresentation } = require('../../../src/agentic/completionStatus');
const { codexCommandResults } = require('../../../src/agentic/codexCommandResults');
const { pendingAgenticUserInput } = require('./user-input');
const { runElapsedLabel } = require('./run-timing');

function createAgenticRunWorkspaceView(dependencies: any = {}) {
  const { state, transcript, esc, escAttr, formatNumber, executionLogView } = dependencies;
  const {
    latestAgenticTodoOutput, agenticTodosFromOutput,
    agenticTodoStatusTone, agenticTodoStatusLabel, agenticCurrentActivity,
    agenticRunEventList, agenticRunTranscriptSegments,
    agenticIsStepActivitySegment, agenticSegmentTitle, agenticSegmentSummary
  } = transcript;
  const commandCache = new WeakMap();
  const commandLabels = { passed: '성공', failed: '실패', pending: '결과 대기', unknown: '결과 미확인', not_run: '미실행' };
  const conversationLabels = {
    running: '진행 중', needs_reply: '답변 필요', waiting_approval: '승인 필요',
    completed: '완료', succeeded: '완료', success: '완료',
    failed: '실패', error: '실패', canceled: '중지됨', cancelled: '중지됨', rejected: '중지됨'
  };

  function runCommands(run, events = agenticRunEventList(run)) {
    const status = run?.status || '';
    const last = events.at(-1);
    const cached = commandCache.get(events);
    if (cached && cached.status === status && cached.length === events.length && cached.last === last) return cached.rows;
    const rows = codexCommandResults(events, status);
    commandCache.set(events, { status, length: events.length, last, rows });
    return rows;
  }

  function agenticTodoProgress(run) {
    const output = latestAgenticTodoOutput(run);
    const todos = agenticTodosFromOutput(output);
    const completed = todos.filter((todo) => String(todo?.status || '').trim() === 'completed').length;
    const total = todos.length;
    return { completed, total, label: total ? `${completed}/${total} 완료` : '계획 없음', todos };
  }

  function agenticTodoSummary(todo, limit) {
    const summary = String(todo?.summary || todo?.title || todo?.content || '').trim()
      .replace(/^(?:#{1,6}\s+|[-*]\s+|\d+[.)]\s+)/, '')
      .split(/\r?\n|(?<=[.!?。])\s+/u)[0].trim();
    const characters = Array.from(summary);
    return characters.length > limit ? `${characters.slice(0, limit - 3).join('').trimEnd()}...` : summary;
  }

  function runLastUpdatedAt(run) {
    return run?.completedAt || run?.completed_at || run?.updatedAt || run?.updated_at || undefined;
  }

  function agenticRunPresentation(run, nowMs = Date.now(), relatedRuns = undefined) {
    const activity = agenticCurrentActivity(run, relatedRuns);
    const active = ['running', 'waiting_approval'].includes(String(activity.status || ''));
    const events = agenticRunEventList(run);
    const failedCommands = events.length ? runCommands(run, events).filter(row => row.status === 'failed').length : run?.failedCommandCount;
    const status = String(activity.status || 'idle');
    const conversationStatus = activity.source === 'codex_user_input_requested' ? 'needs_reply' : status;
    return {
      status,
      conversationStatus,
      conversationLabel: conversationLabels[conversationStatus] || String(activity.runLabel || '대기'),
      activitySource: String(activity.source || ''),
      statusLabel: String(activity.runLabel || '대기'),
      failedCommandLabel: failedCommands > 0 ? `명령 실패 ${formatNumber(failedCommands)}건` : '',
      tone: String(activity.tone || 'subtle'),
      activityLabel: String(activity.activityLabel || '대기 중'),
      elapsedLabel: runElapsedLabel(run, active ? Number(nowMs) : runLastUpdatedAt(run)),
      live: active
    };
  }

  function renderAgenticReviewSummary(run, approvals = [], presentation = agenticRunPresentation(run)) {
    if (!run) return '';
    const { conversationStatus: status, conversationLabel: label } = presentation;
    const todo = presentation.live && agenticTodoProgress(run).todos.find(item => item.status === 'in_progress');
    const task = todo ? agenticTodoSummary(todo, 120) : status === 'running' ? presentation.activityLabel : '';
    let reason = '';
    if (status === 'needs_reply') {
      const request = pendingAgenticUserInput(agenticRunEventList(run));
      const kind = completionForRun(run)?.userInput?.kind;
      reason = request?.questions[0]?.question || ({
        secret: '외부 서비스의 자격 증명 설정을 기다립니다.',
        elicitation: '외부 서비스의 설정 완료 여부를 기다립니다.'
      })[kind] || '이 대화에서 후속 답변을 기다립니다.';
    } else if (status === 'waiting_approval') {
      const approval = approvals[0];
      if (approval?.resumeRequired) reason = '승인한 작업을 계속할 수 있습니다.';
      else if (approval) {
        const { purpose, command } = agenticApprovalPresentation(approval);
        reason = `${purpose} · ${command}`;
      } else {
        reason = state.agenticApprovalsLoaded && !state.agenticApprovalsRefreshing
          ? '대기 중인 승인 요청이 없습니다.' : '승인 요청 세부 정보를 불러오는 중입니다.';
      }
    }
    const outcome = status === 'completed' && presentation.activityLabel !== label ? presentation.activityLabel : '';
    return `
      <section class="agentic-review-summary" data-agentic-review-summary aria-label="선택한 대화의 실행 상태">
        <div><span>실행 상태</span><strong class="pill ${escAttr(presentation.tone)}" data-agentic-review-status>${esc(label)}</strong></div>
        ${task ? `<p><span>현재 작업</span><strong data-agentic-review-task title="${escAttr(task)}">${esc(task)}</strong></p>` : ''}
        ${reason ? `<p><span>대기 이유</span><strong data-agentic-review-reason title="${escAttr(reason)}">${esc(reason)}</strong></p>` : ''}
        ${outcome ? `<p><span>결과</span><strong>${esc(outcome)}</strong></p>` : ''}
        ${!presentation.live && presentation.elapsedLabel !== '—' ? `<p><span>소요 시간</span><strong>${esc(presentation.elapsedLabel)}</strong></p>` : ''}
      </section>`;
  }

  function agenticApprovalPresentation(row) {
    const request = row?.request && typeof row.request === 'object' ? row.request : {};
    const operation = String(row?.operation || row?.toolName || row?.tool || request.tool || '').toLowerCase();
    const remoteCommand = request.remote === true && operation === 'execute';
    const args = row?.arguments && typeof row.arguments === 'object'
      ? row.arguments
      : request.input && typeof request.input === 'object'
        ? request.input
        : {};
    if (operation === 'computer_use') {
      const reading = row.toolName === 'computer_observe';
      return {
        purpose: reading ? '선택한 창 읽기' : '선택한 창 조작',
        command: String(args.command || ''),
        scope: '로컬 Windows 창 · 긴급 정지 Ctrl+Alt+Shift+F12',
        riskLabel: '확인 필요',
        riskTone: 'warning',
        reason: reading ? '이번 실행 동안 창의 텍스트가 모델로 전송됩니다. 민감한 내용이 없는지 확인하세요.'
          : '앱이 창을 활성화하는 등 실행 중 포커스 변경이 감지되면 컴퓨터 제어를 중단합니다. 이미 실행된 동작은 취소되지 않습니다.'
      };
    }
    if (operation === 'mcp') {
      return {
        purpose: 'MCP 도구 실행',
        command: String(args.command || row.toolName),
        scope: '로컬 MCP · ' + args.serverName,
        riskLabel: '확인 필요',
        riskTone: 'warning',
        reason: '로컬 MCP 서버가 도구를 실행합니다. 입력값과 접근 대상을 확인하세요.'
      };
    }
    if (operation === 'kb_register') {
      return {
        purpose: 'KB 등록',
        command: String(args.path || ''),
        scope: String(args.wikiPath || 'ZIP에 기록된 KB 문서 경로'),
        riskLabel: '확인 필요',
        riskTone: 'warning',
        reason: '파일을 로컬 KB에 등록합니다. 같은 경로의 기존 문서는 유지합니다.'
      };
    }
    const purpose = remoteCommand ? 'SSH 명령 실행' : /terminal|process|command|execute/.test(operation)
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
      reason: remoteCommand ? '원격 계정 권한으로 실행됩니다. 명령이 접근하거나 변경할 범위를 확인하세요.' : lowRisk
        ? '읽기 범위를 확인한 뒤 계속합니다.'
        : 'workspace에 변경 또는 실행 영향이 있어 승인이 필요합니다.'
    };
  }

  function renderAgenticRunHeader(context: any = {}) {
    const run = context.run && typeof context.run === 'object' ? context.run : null;
    const presentation = agenticRunPresentation(run);
    const title = String(context.runTitle || run?.prompt || run?.task || '새 대화').trim();
    const statusLabel = `<span class="pill ${escAttr(presentation.tone)}" data-agentic-run-status-label data-agentic-run-status="${escAttr(presentation.status)}">${esc(presentation.statusLabel)}</span>`;
    return `
      <header class="agentic-run-header" data-agentic-run-header tabindex="-1">
        <div class="agentic-context-bar">
          ${context.projectHeader || '<strong class="agentic-context-name">에이전트</strong>'}
          <div class="agentic-run-heading"${run ? '' : ' hidden'}>
            <div class="agentic-run-title"><h2 title="${escAttr(title)}">${esc(title)}</h2></div>
            <div class="agentic-run-state">
              <span class="agentic-run-announcement" role="status" aria-live="polite">
                ${context.pendingApprovals > 0 && presentation.status === 'waiting_approval'
                  ? `<button type="button" class="agentic-run-approval-link" data-agentic-show-approvals aria-label="승인 요청 ${formatNumber(context.pendingApprovals)}건 보기">${statusLabel}</button>`
                  : statusLabel}
                <span class="pill danger" data-agentic-header-command-failure${presentation.failedCommandLabel ? '' : ' hidden'}>${esc(presentation.failedCommandLabel)}</span>
                <span data-agentic-current-activity data-agentic-activity-source="${escAttr(presentation.activitySource)}"${presentation.activityLabel === presentation.statusLabel ? ' hidden' : ''}>${esc(presentation.activityLabel)}</span>
              </span>
              ${presentation.live ? `<time data-agentic-elapsed>${esc(presentation.elapsedLabel)}</time>` : ''}
            </div>
          </div>
          <div class="agentic-run-toolbar">
            <button id="agenticTaskInboxToggle" type="button" class="secondary slim-btn agentic-history-trigger" data-agentic-task-inbox-toggle aria-controls="agenticTaskInbox" aria-expanded="${context.historyExpanded === true}" title="대화 목록"${context.projectHeader ? '' : ' hidden'}>대화 목록</button>
            <button id="agenticInspectorToggle" type="button" class="secondary slim-btn agentic-drawer-trigger" data-agentic-inspector-toggle aria-controls="agenticWorkInspector" aria-expanded="${context.inspectorExpanded === true}" title="작업 검토" ${run ? '' : 'hidden'}>작업 검토</button>
          </div>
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
      ['changes', context.changedFiles ? `변경 ${formatNumber(context.changedFiles)}` : '변경', 'agenticChangesPanel'],
      ['verification', context.verification?.tabLabel || '검증', 'agenticVerificationPanel'],
      ['logs', '실행 기록', 'agenticLogsPanel']
    ].filter(([view]) => context.hasRun !== false || view === 'conversation' || view === 'changes');
    return `
      <div class="agentic-center-bar">
        <div class="agentic-center-tabs" data-agentic-center-tabs role="tablist" aria-label="작업 공간 보기">
          ${centerViews.map(([view, label, panelId]) => `
            <button id="agenticCenterTab-${view}" type="button" role="tab"
              data-agentic-center-view="${view}" aria-controls="${panelId}"${view === 'verification' && context.verification ? ` title="${escAttr(context.verification.label)}"` : ''}
              aria-selected="${selected === view}" tabindex="${selected === view ? '0' : '-1'}">${esc(label)}</button>
          `).join('')}
        </div>
        ${context.hasRun !== false && context.toolsHtml && selected === 'conversation' ? `<div class="agentic-center-tools">${context.toolsHtml}</div>` : ''}
        ${context.pendingApprovals ? `<div class="agentic-approval-shortcut"><span role="status">승인 요청 ${formatNumber(context.pendingApprovals)}건</span><button type="button" class="secondary slim-btn" data-agentic-show-approvals>요청 보기</button></div>` : ''}
      </div>
    `;
  }

  function renderAgenticActivityView(run) {
    const rows = agenticCommandLogRows(run);
    return `
      <div class="agentic-activity-view" data-agentic-activity-view>
        <button class="secondary slim-btn" type="button" data-agentic-center-view="logs">전체 실행 기록 보기</button>
        ${rows.length ? rows.slice(-20).reverse().map((segment) => `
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

  function agenticVerificationRows(run, events = agenticRunEventList(run)) {
    const completion = [...events].reverse().find(event => event.type === 'completion_evidence')?.output
      || run?.completionEvidence || run?.stats?.completionEvidence;
    const plan = [...events].reverse().find(event => event.type === 'verification_plan')?.output || completion?.verificationPlan;
    if (Array.isArray(plan?.items)) return [
      ...plan.items.map(item => ({ ...item, summary: item.status === 'failed' && item.needsDiagnosis?.length ? '실패 원인 분석과 다음 조치 기록이 필요합니다.'
        : item.latest?.reason || '등록된 방법으로 실제 검증을 기다리고 있습니다.',
        status: item.blocked ? 'blocked' : item.status })),
      ...(plan.missingRequirements || []).map(row => ({ id: row.id, title: row.description, status: 'not_run', informational: true,
        summary: '방안 미등록으로 검증을 실행하지 않았으며 종료 판정에서 제외합니다.' })),
      ...(plan.unplannedFailures || []).map(check => ({ title: `등록 외 검사: ${check.command}`, command: check.command,
        cwd: check.cwd, status: 'failed', informational: true,
        summary: `종료 코드 ${check.exitCode} · 등록 외 검사로 종료 판정에서 제외합니다.\n${(check.diagnostics || []).join('\n')}` }))
    ];
    // Older runs retain authoritative execution evidence without guessing from command names.
    return (completion?.checks || []).map(check => ({ title: check.command, command: check.command, cwd: check.cwd,
      summary: `종료 코드 ${check.exitCode ?? '미확인'}`, status: !check.completed ? 'pending' : check.stale ? 'stale'
        : check.exitCode === 0 ? 'passed' : 'failed' }));
  }

  function agenticVerificationSummary(run) {
    const events = agenticRunEventList(run);
    const completion = transcript.agenticCompletionForRun ? transcript.agenticCompletionForRun(run) : completionForRun({ ...run, events });
    const commands = runCommands(run, events);
    const native = completion?.engine === 'codex' || (!completion && commands.length > 0);
    const rows = native ? commands : agenticVerificationRows(run, events);
    const tabLabel = rows.length ? `검증 ${formatNumber(rows.length)}` : '검증';
    if (native) {
      const counts = Object.entries(commandLabels).flatMap(([status, name]) => {
        const count = commands.filter(row => row.status === status).length;
        return count ? [`${name} ${formatNumber(count)}건`] : [];
      });
      const label = rows.length ? [`명령 ${formatNumber(rows.length)}건`, ...counts].join(' · ') : '명령 실행 기록 없음';
      return { rows, native, completion, tabLabel, label };
    }
    const required = rows.filter(row => !row.informational);
    const passed = required.filter(row => row.status === 'passed').length;
    const failed = required.filter(row => row.status === 'failed').length;
    const savedStatus = completion?.verificationStatus || (completion?.verified === true ? 'passed' : '');
    const savedLabel = { passed: '검증 통과', failed: '검증 실패', stale: '재검증 필요', blocked: '검증 진행 불가',
      not_run: '검증 미실행', pending: '검증 대기' }[savedStatus];
    const label = required.length ? `${formatNumber(required.length)}개 항목 · 통과 ${formatNumber(passed)}${failed ? ` · 실패 ${formatNumber(failed)}` : ''}`
      : rows.length ? `참고 기록 ${formatNumber(rows.length)}건` : savedLabel || '검증 기록 없음';
    return { rows, native, completion, tabLabel, label, required, passed, savedLabel };
  }

  function fileStatus(file) {
    const xy = String(file.xy || '').trim();
    const labels = { M: '수정', A: '추가', D: '삭제', R: '이름 변경', C: '복사', T: '유형 변경', '?': '새 파일', U: '충돌' };
    if (/^(DD|AU|UD|UA|DU|AA|UU)$/.test(xy)) return '충돌';
    return [...new Set([...xy].map(code => labels[code] || code))].join(' · ') || '변경';
  }

  function renderAgenticWorkDocument(run) {
    const progress = agenticTodoProgress(run);
    const hypothesis = agenticHypothesis(run);
    const files = Array.isArray(state.agenticGitStatus?.files) ? state.agenticGitStatus.files : [];
    const prompt = String(run?.prompt || run?.task || '').trim();
    return `
      <div class="agentic-work-document" data-agentic-work-document>
        <section class="agentic-document-lead">
          <h3>${esc(prompt || '아직 실행 중인 작업이 없습니다.')}</h3>
        </section>
        <div class="agentic-document-grid">
          ${hypothesis ? `<section class="agentic-document-section"><h4>가설</h4><p>${esc(hypothesis)}</p></section>` : ''}
          <section class="agentic-document-section">
            <h4>변경 계획${progress.total ? `<small>${esc(progress.label)}</small>` : ''}</h4>
            ${progress.todos.length ? `<ol class="agentic-document-plan">${progress.todos.map((todo) => `
              <li data-agentic-todo-status="${escAttr(String(todo?.status || 'pending'))}"><span aria-hidden="true"></span><div><strong>${esc(todo?.content || todo?.title || '')}</strong><small>${esc(agenticTodoStatusLabel(todo))}</small></div></li>
            `).join('')}</ol>` : '<p class="empty-note">아직 등록된 계획이 없습니다.</p>'}
          </section>
          ${files.length ? `<section class="agentic-document-section agentic-document-files">
            <div><h4>현재 작업 폴더<small>변경 ${formatNumber(files.length)}개${files.length > 12 ? ' 중 12개 표시' : ''}</small></h4>
              <button type="button" class="secondary slim-btn" data-agentic-center-view="changes">전체 변경 보기</button></div>
            <ul>${files.slice(0, 12).map(file => `<li><button type="button" data-agentic-document-file="${escAttr(file.path)}" title="${escAttr(file.path)}">
              <code>${esc(file.path)}</code><span>${esc(fileStatus(file))}</span></button></li>`).join('')}</ul>
          </section>` : ''}
        </div>
      </div>
    `;
  }

  function renderAgenticCompletionEvaluation(evidence, contract, review = null) {
    const assessment = evidence?.assessment;
    const presentation = evidence ? completionPresentation(evidence)
      : review?.status === 'unavailable' ? completionPresentation({ taskStatus: 'unverified' })
        : { taskStatus: 'pending', title: review ? '종료 평가 중' : '종료 평가 대기', tone: '' };
    const kindLabels = { answer: '답변', source: '조사 근거', execution: '실행', change: '구현', artifact: '산출물', check: '검증', constraint: '제약 조건' };
    const statusLabels = { satisfied: '충족', already_satisfied: '이미 충족', missing: '미충족', blocked: '진행 불가', pending: '평가 대기', not_run: '미실행' };
    const verificationLabels = { passed: 'PASS', failed: 'FAIL', not_run: '미실행', pending: '대기', stale: '재검증 필요', blocked: '진행 불가' };
    const rows: any[] = (assessment?.requirements || []).map(row => ({ ...row }));
    for (const requirement of contract?.requirements || []) {
      if (!rows.some(row => row.id === requirement.id)) rows.push({ ...requirement, status: review?.status === 'unavailable' ? 'not_run' : 'pending' });
    }
    for (const id of evidence?.skippedVerificationRequirementIds || []) {
      const existing = rows.find(row => row.id === id);
      const skipped = { status: 'not_run', reason: '등록된 검증 방안이 없어 이 검증 항목은 종료 판정에서 제외했습니다.' };
      if (existing) Object.assign(existing, skipped);
      else rows.push({ id, kind: 'check', description: id, ...skipped });
    }
    rows.push(...(assessment?.unmetUserRequests || []).map(description => ({ description: typeof description === 'string' ? description : description.description,
      status: 'missing', reason: '사용자 요청 중 아직 충족되지 않은 내용입니다.' })));
    rows.push(...(assessment?.unsupportedClaims || []).map(claim => ({ ...claim, status: 'missing', reason: '이 주장에 대한 실행 근거가 부족합니다.' })));
    rows.push(...(assessment?.verificationNotes || []).map(description => ({ description, kind: 'check', status: 'not_run',
      reason: '등록된 방안 밖의 추가 검증 의견으로 종료 판정에서 제외합니다.' })));
    const documentReview = evidence?.documentReview;
    const reviewReason = evidence?.review?.reason || review?.reason;
    return `<section class="agentic-completion-evaluation" data-agentic-completion-status="${escAttr(presentation.taskStatus)}">
      <header><div><p class="eyebrow">COMPLETION REVIEW</p><h3>종료 평가</h3></div><span class="pill ${escAttr(presentation.tone)}">${esc(presentation.title)}</span></header>
      <p class="agentic-completion-summary">요청사항 충족 여부와 실행 근거를 평가합니다.${evidence?.verificationStatus ? ` 실행 검증: ${esc(verificationLabels[evidence.verificationStatus] || evidence.verificationStatus)}.` : ''}</p>
      ${review?.progress?.message ? `<p class="agentic-completion-summary">${esc(review.progress.message)}</p>` : ''}
      ${reviewReason ? `<p class="agentic-completion-summary">평가 사유: ${esc(reviewReason)}</p>` : ''}
      ${rows.length ? `<div class="agentic-verification-list">${rows.map(row => `<article data-agentic-evaluation-status="${escAttr(row.status || 'pending')}">
        <span class="agentic-verification-mark" aria-hidden="true"></span><div>
          <strong>${esc(row.description || row.id)}</strong>
          ${row.kind ? `<p>${esc(kindLabels[row.kind] || row.kind)}</p>` : ''}
          ${row.reason ? `<p>${esc(row.reason)}</p>` : ''}
          ${row.evidenceIds?.length ? `<p>근거: ${esc(row.evidenceIds.join(', '))}</p>` : ''}
        </div><span class="pill ${row.status === 'missing' ? 'danger' : ['satisfied', 'already_satisfied'].includes(row.status) ? 'good' : ''}">${esc(statusLabels[row.status] || '평가 대기')}</span>
      </article>`).join('')}</div>` : `<p class="empty-note">${evidence || review?.status === 'unavailable' ? '항목별 종료 평가 내역이 저장되지 않았습니다.' : '요청사항이 정리되면 종료 평가 항목이 여기에 표시됩니다.'}</p>`}
      ${documentReview ? `<div class="agentic-completion-document"><strong>문서 원문·결과 비교 · ${esc(({ pass: '통과', fail: '불일치', pending: '평가 대기' })[documentReview.status] || '미확인')}</strong>
        ${documentReview.reason ? `<p>${esc(documentReview.reason)}</p>` : ''}
        ${(documentReview.issues || []).map(issue => `<p>${esc(issue)}</p>`).join('')}</div>` : ''}
    </section>`;
  }

  function renderAgenticCompletionHistory(run) {
    const events = agenticRunEventList(run);
    const history = events.map((event, index) => ({ ...event, index })).filter(event => event.type === 'completion_evidence' && event.output);
    const contractIndex = events.map(event => event.type).lastIndexOf('completion_contract');
    const reviewIndex = events.map(event => event.type).lastIndexOf('completion_review');
    const progressIndex = events.map(event => event.type).lastIndexOf('completion_review_progress');
    const contract = events[contractIndex]?.output;
    const latest = history.at(-1);
    const persisted = run?.completionEvidence || run?.stats?.completionEvidence;
    const evaluating = Math.max(contractIndex, reviewIndex) > (latest?.index ?? -1)
      && (latest || !persisted || ['running', 'waiting_approval'].includes(run?.status));
    const evidence = evaluating ? null : latest?.output || persisted;
    const previous = evaluating ? history : history.slice(0, -1);
    const review = evaluating && reviewIndex > contractIndex ? { ...events[reviewIndex]?.output,
      ...(progressIndex > reviewIndex ? { progress: events[progressIndex] } : {}) } : null;
    const ended = ['completed', 'failed', 'error', 'cancelled', 'canceled'].includes(run?.status);
    const unavailable = ended && !evidence;
    const finalReview = unavailable ? { status: 'unavailable', reason: review?.reason || '종료 평가 기록이 없어 요청 충족 여부를 확인할 수 없습니다.' } : review;
    return renderAgenticCompletionEvaluation(evidence, contract, finalReview)
      + (previous.length ? `<details class="agentic-completion-history"><summary>이전 종료 평가 ${formatNumber(previous.length)}회</summary>
        ${[...previous].reverse().map((event, index) => `<details><summary>${previous.length - index}회${event.step ? ` · 단계 ${esc(event.step)}` : ''} · ${esc(completionPresentation(event.output).title)}</summary>
          ${renderAgenticCompletionEvaluation(event.output, null)}</details>`).join('')}</details>` : '');
  }

  function renderAgenticVerificationView(run, verification = agenticVerificationSummary(run)) {
    const { rows, completion } = verification;
    if (verification.native) {
      const presentation = completionPresentation(completion);
      return `<div class="agentic-verification-view" data-agentic-verification-view>
        ${presentation.showNotice === false ? '' : `<section class="agentic-completion-evaluation"><header><h3>${esc(presentation.title)}</h3></header>
          <p class="agentic-completion-summary">요청 처리 결과와 검증 설명은 Codex 답변에서 확인할 수 있습니다.</p></section>`}
        <header><div><h3>명령 실행 결과</h3><p class="agentic-completion-summary">${esc(verification.label)}</p></div></header>
        ${rows.length ? `<div class="agentic-verification-list">${rows.map(row => `
          <article data-agentic-verification-status="${escAttr(row.status)}"><span class="agentic-verification-mark" aria-hidden="true"></span><div><strong><code>${esc(row.command || '명령 미확인')}</code></strong>${row.cwd ? `<p>작업 폴더: ${esc(row.cwd)}</p>` : ''}
            ${row.output ? `<details><summary>출력 보기</summary><pre>${esc(row.output)}</pre></details>` : ''}</div>
            <span class="pill ${row.status === 'passed' ? 'good' : row.status === 'failed' ? 'danger' : ''}">${esc(commandLabels[row.status])}${row.exitCode == null ? '' : ` · 종료 코드 ${esc(row.exitCode)}`}</span></article>
        `).join('')}</div>` : ''}
      </div>`;
    }
    const { required: requiredRows, passed } = verification;
    const labels = { pending: '대기', passed: 'PASS', failed: 'FAIL', stale: '재검증 필요', blocked: '진행 불가', not_run: '미실행' };
    return `
      <div class="agentic-verification-view" data-agentic-verification-view>
        ${renderAgenticCompletionHistory(run)}
        <header><h3>검증 방안과 실행 결과</h3>${requiredRows.length ? `<span class="pill ${passed === requiredRows.length ? 'good' : ''}">${passed}/${requiredRows.length} PASS</span>` : ''}</header>
        ${rows.length ? `<div class="agentic-verification-list">${rows.map((row) => `
          <article data-agentic-verification-status="${escAttr(row.status)}"><span class="agentic-verification-mark" aria-hidden="true"></span><div><strong>${esc(row.title)}</strong>
            ${row.procedure ? `<p><b>방법</b> ${esc(row.procedure)}</p>` : ''}
            ${row.command ? `<p><code>${esc(row.command)}</code><br>작업 폴더: ${esc(row.cwd || '.')}</p>` : ''}
            ${row.passCriteria ? `<p><b>PASS 조건</b> ${esc(row.passCriteria)} · 종료 코드 0${row.outputIncludes?.length ? ` · 필수 출력: ${esc(row.outputIncludes.join(', '))}` : ''}</p>` : ''}
            ${row.basis ? `<p><b>선정 근거</b> ${esc(row.basis)}</p>` : ''}
            ${row.summary ? `<p>${esc(row.summary)}</p>` : ''}
            ${row.attempts?.length ? `<details><summary>실행·원인 분석 이력 ${formatNumber(row.attempts.length)}회</summary>${row.attempts.map((attempt, index) => `<div class="agentic-verification-attempt"><p>${index + 1}회 · ${esc(labels[attempt.status] || attempt.status)} · ${esc(attempt.reason)}</p>${attempt.output ? `<pre>${esc(attempt.output)}</pre>` : ''}${attempt.diagnosis ? `<p>원인: ${esc(attempt.diagnosis.cause)}<br>다음 조치: ${esc(attempt.diagnosis.nextAction)}</p>` : attempt.status === 'failed' ? '<p>원인 분석 기록 없음</p>' : ''}</div>`).join('')}</details>` : ''}
          </div><span class="pill ${row.status === 'passed' ? 'good' : ['failed', 'blocked'].includes(row.status) ? 'danger' : ''}">${esc(labels[row.status] || '미확인')}</span></article>
        `).join('')}</div>` : `<div class="agentic-verification-empty">
          ${verification.savedLabel ? `${esc(verification.savedLabel)} · 항목별 기록이 없습니다.`
            : ['running', 'waiting_approval'].includes(run?.status) ? '아직 등록된 검증 방안이 없습니다.' : '검증 기록 없음 · 통과 여부를 확인할 수 없습니다.'}
          <button type="button" class="secondary slim-btn" data-agentic-center-view="logs">실행 기록 보기</button>
        </div>`}
      </div>
    `;
  }

  function renderAgenticCommandLog(run) {
    const rows = agenticCommandLogRows(run);
    return `
      <div class="agentic-command-log" data-agentic-command-log>
        <header><h3>실행 기록</h3><span class="pill">${esc(!rows.length && ['running', 'waiting_approval'].includes(run?.status) ? '이벤트 대기 중' : `런타임 이벤트 ${rows.length}개`)}</span></header>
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
            const content = String(todo?.content || todo?.title || '');
            const label = agenticTodoSummary(todo, 64);
            return `<article class="agentic-todo-row ${escAttr(agenticTodoStatusTone(todo))}" data-agentic-todo-status="${escAttr(status)}"><span class="agentic-tree-node" aria-hidden="true">${status === 'completed' ? '' : index + 1}</span><div><strong class="agentic-todo-content" title="${escAttr(content)}">${esc(label)}</strong><small class="agentic-todo-state">${esc(agenticTodoStatusLabel(todo))}</small></div></article>`;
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
    renderAgenticReviewSummary,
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
    agenticVerificationSummary,
    renderAgenticTodoInspector
  };
}

module.exports = { createAgenticRunWorkspaceView };
