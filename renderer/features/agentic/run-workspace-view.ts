const { completionForRun, completionPresentation } = require('../../../src/agentic/completionStatus');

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

  function runStartedAt(run) {
    return run?.startedAt || run?.started_at || run?.createdAt || run?.created_at || undefined;
  }

  function runLastUpdatedAt(run) {
    return run?.completedAt || run?.completed_at || run?.updatedAt || run?.updated_at || undefined;
  }

  function elapsedLabel(milliseconds) {
    const seconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
    const hours = String(Math.floor(seconds / 3600)).padStart(2, '0');
    const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
    const remaining = String(seconds % 60).padStart(2, '0');
    return `${hours}:${minutes}:${remaining}`;
  }

  function agenticRunPresentation(run, nowMs = Date.now(), progress = agenticTodoProgress(run)) {
    const activity = agenticCurrentActivity(run);
    const startedMs = new Date(runStartedAt(run)).getTime();
    const active = ['running', 'waiting_approval'].includes(String(activity.status || ''));
    const endMs = active ? Number(nowMs) : new Date(runLastUpdatedAt(run)).getTime();
    return {
      status: String(activity.status || 'idle'),
      activitySource: String(activity.source || ''),
      statusLabel: String(activity.runLabel || '대기'),
      tone: String(activity.tone || 'subtle'),
      activityLabel: String(activity.activityLabel || '대기 중'),
      todoCompleted: progress.completed,
      todoTotal: progress.total,
      todoLabel: progress.label,
      elapsedLabel: endMs >= startedMs ? elapsedLabel(endMs - startedMs) : '—',
      live: active
    };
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
    const title = String(context.runTitle || run?.prompt || run?.task || '새 Agentic 작업').trim();
    const project = String(context.workspaceName || '').trim();
    const branch = String(context.branch || '').trim();
    const runId = String(run?.runId || run?.run_id || '').trim();
    const date = new Date(runStartedAt(run) || runLastUpdatedAt(run));
    const hasDate = Number.isFinite(date.getTime());
    const statusLabel = `<span class="pill ${escAttr(presentation.tone)}" data-agentic-run-status-label data-agentic-run-status="${escAttr(presentation.status)}">${esc(presentation.statusLabel)}</span>`;
    const reviewTarget = context.inlineReview
      ? 'aria-controls="agenticPortraitReview"'
      : `aria-controls="agenticWorkInspector" aria-expanded="${context.inspectorExpanded === true}"`;
    return `
      <header class="agentic-run-header" data-agentic-run-header tabindex="-1">
        <div class="agentic-context-bar">
          <div class="agentic-run-identity" role="group" aria-label="현재 작업공간">
            <img class="agentic-context-mark" src="assets/app-icon.png" width="28" height="28" alt="">
            <strong lang="en">Agentic</strong>
            ${project ? `<span class="agentic-path-divider" aria-hidden="true">/</span><span class="agentic-run-project" title="${escAttr(project)}">${esc(project)}</span>` : ''}
            ${project && branch ? `<span class="agentic-run-branch" title="${escAttr(branch)}"><span class="sr-only">Git 브랜치 </span>${esc(branch)}</span>` : ''}
            ${project && context.workspaceKind ? `<span class="agentic-workspace-kind">${context.workspaceKind === 'ssh' ? 'SSH' : '로컬'}</span>` : ''}
          </div>
          <div class="agentic-run-toolbar">
            <button id="agenticTaskInboxToggle" type="button" class="secondary slim-btn agentic-history-trigger" data-agentic-task-inbox-toggle aria-controls="agenticTaskInbox" aria-expanded="${context.historyExpanded === true}">작업 기록</button>
            <button type="button" class="secondary slim-btn" data-agentic-new-task ${context.newTaskDisabled ? 'disabled' : ''}>새 작업</button>
            <button id="agenticInspectorToggle" type="button" class="secondary slim-btn agentic-drawer-trigger" data-agentic-inspector-toggle ${reviewTarget} ${run ? '' : 'hidden'}>작업 검토</button>
            ${context.cancelable ? '<button type="button" class="secondary slim-btn danger" id="cancelAgenticRunBtn">중지</button>' : ''}
          </div>
        </div>
        <div class="agentic-run-heading">
          <div class="agentic-run-title">
            ${runId || hasDate ? `<div class="agentic-run-meta">
              ${runId ? `<span class="agentic-run-id" title="${escAttr(runId)}">RUN ${esc(runId)}</span>` : ''}
              ${hasDate ? `<time datetime="${date.toISOString()}" title="${escAttr(date.toLocaleString('ko-KR'))}">${esc(date.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }))}</time>` : ''}
            </div>` : ''}
            <h2 title="${escAttr(title)}">${esc(title)}</h2>
          </div>
          <div class="agentic-run-state" ${run ? '' : 'hidden'}>
            <span class="agentic-run-announcement" role="status" aria-live="polite">
              ${context.pendingApprovals > 0 && presentation.status === 'waiting_approval'
                ? `<button type="button" class="agentic-run-approval-link" data-agentic-show-approvals aria-label="승인 요청 ${formatNumber(context.pendingApprovals)}건 보기">${statusLabel}</button>`
                : statusLabel}
              <span data-agentic-current-activity data-agentic-activity-source="${escAttr(presentation.activitySource)}"${presentation.activityLabel === presentation.statusLabel ? ' hidden' : ''}>${esc(presentation.activityLabel)}</span>
            </span>
            <span data-agentic-todo-progress>${esc(presentation.todoLabel)}</span>
            <time data-agentic-elapsed>${esc(presentation.elapsedLabel)}</time>
          </div>
        </div>
      </header>
    `;
  }

  function renderAgenticProgressCard(run) {
    if (!run) return '';
    const progress = agenticTodoProgress(run);
    const presentation = agenticRunPresentation(run, Date.now(), progress);
    return `
      <section class="agentic-phase-card" data-agentic-phase-card aria-label="실행 단계 · ${escAttr(progress.label)}">
        <div class="agentic-phase-top">
          <span>실행 단계</span>
          <span class="agentic-phase-clock"><span class="sr-only">경과 시간 </span><time data-agentic-phase-elapsed>${esc(presentation.elapsedLabel)}</time></span>
        </div>
        ${progress.total ? `<div class="agentic-phase-count"><strong>${String(progress.completed).padStart(2, '0')}</strong><span>/ ${String(progress.total).padStart(2, '0')} 완료</span></div>
          <ol class="agentic-phase-track" aria-label="작업 계획"${progress.total > 4 ? ' tabindex="0"' : ''}>
            ${progress.todos.map((todo, index) => {
              const status = String(todo?.status || 'pending').trim();
              const fullLabel = String(todo?.content || todo?.title || todo?.summary || '').trim() || `${index + 1}단계`;
              const shortLabel = agenticTodoSummary(todo, 18) || fullLabel;
              const description = `${fullLabel} · ${agenticTodoStatusLabel(todo)}`;
              return `<li data-agentic-phase-status="${escAttr(status)}" title="${escAttr(description)}" aria-label="${escAttr(description)}"${status === 'in_progress' ? ' aria-current="step"' : ''}>
                <span class="agentic-phase-node" aria-hidden="true">${status === 'completed' ? '✓' : status === 'cancelled' ? '−' : ''}</span>
                <span class="agentic-phase-name">${esc(shortLabel)}</span>
              </li>`;
            }).join('')}
          </ol>` : '<p class="agentic-phase-empty">등록된 실행 계획이 없습니다.</p>'}
      </section>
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
      ['verification', context.verificationCount ? `검증 ${formatNumber(Number(context.verificationCount))}` : '검증', 'agenticVerificationPanel'],
      ['logs', '실행 기록', 'agenticLogsPanel']
    ];
    return `
      <div class="agentic-center-bar" ${context.hasRun === false && !context.pendingApprovals ? 'hidden' : ''}>
        <div class="agentic-center-tabs" data-agentic-center-tabs role="tablist" aria-label="실행 보기" ${context.hasRun === false ? 'hidden' : ''}>
          ${centerViews.map(([view, label, panelId]) => `
            <button id="agenticCenterTab-${view}" type="button" role="tab"
              data-agentic-center-view="${view}" aria-controls="${panelId}"
              aria-selected="${selected === view}" tabindex="${selected === view ? '0' : '-1'}">${esc(label)}</button>
          `).join('')}
        </div>
        ${context.hasRun !== false && context.toolsHtml && selected === 'conversation' ? `<div class="agentic-center-tools">${context.toolsHtml}</div>` : ''}
        ${context.pendingApprovals ? `<div class="agentic-approval-shortcut"><span role="status">승인 요청 ${formatNumber(context.pendingApprovals)}건</span><button type="button" class="secondary slim-btn" data-agentic-show-approvals>요청 보기</button></div>` : ''}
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
      if (!rows.some(row => row.id === requirement.id)) rows.push({ ...requirement, status: 'pending' });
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
      </article>`).join('')}</div>` : `<p class="empty-note">${evidence ? '항목별 종료 평가 내역이 저장되지 않았습니다.' : '요청사항이 정리되면 종료 평가 항목이 여기에 표시됩니다.'}</p>`}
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
    return renderAgenticCompletionEvaluation(evidence, contract, review)
      + (previous.length ? `<details class="agentic-completion-history"><summary>이전 종료 평가 ${formatNumber(previous.length)}회</summary>
        ${[...previous].reverse().map((event, index) => `<details><summary>${previous.length - index}회${event.step ? ` · 단계 ${esc(event.step)}` : ''} · ${esc(completionPresentation(event.output).title)}</summary>
          ${renderAgenticCompletionEvaluation(event.output, null)}</details>`).join('')}</details>` : '');
  }

  function renderAgenticVerificationView(run) {
    const completion = completionForRun({ ...run, events: agenticRunEventList(run) });
    if (completion?.engine === 'codex') {
      const commands = agenticRunEventList(run).filter(event => event.type === 'tool_result' && event.output?.type === 'commandExecution');
      return `<div class="agentic-verification-view" data-agentic-verification-view>
        <section class="agentic-completion-evaluation"><header><h3>${esc(completionPresentation(completion).title)}</h3></header>
          <p class="agentic-completion-summary">요청 처리 결과와 검증 설명은 Codex 답변에서 확인할 수 있습니다.</p></section>
        <header><div><p class="eyebrow">EXECUTION</p><h3>명령 실행 결과</h3></div><span class="pill">${commands.length}개</span></header>
        ${commands.length ? `<div class="agentic-verification-list">${commands.map(event => {
          const output = event.output;
          const status = output.exitCode == null ? 'pending' : output.exitCode === 0 ? 'passed' : 'failed';
          return `<article data-agentic-verification-status="${status}"><span class="agentic-verification-mark" aria-hidden="true"></span><div><strong><code>${esc(output.command || '')}</code></strong><p>작업 폴더: ${esc(output.cwd || '.')}</p>
            ${output.aggregatedOutput ? `<details><summary>출력 보기</summary><pre>${esc(output.aggregatedOutput)}</pre></details>` : ''}</div>
            <span class="pill ${status === 'passed' ? 'good' : status === 'failed' ? 'danger' : ''}">${output.exitCode == null ? esc(output.status || '대기') : `종료 코드 ${esc(output.exitCode)}`}</span></article>`;
        }).join('')}</div>` : '<p class="empty-note">실행된 명령이 없습니다.</p>'}
      </div>`;
    }
    const rows = agenticVerificationRows(run);
    const requiredRows = rows.filter(row => !row.informational);
    const passed = requiredRows.filter((row) => row.status === 'passed').length;
    const labels = { pending: '대기', passed: 'PASS', failed: 'FAIL', stale: '재검증 필요', blocked: '진행 불가', not_run: '미실행' };
    return `
      <div class="agentic-verification-view" data-agentic-verification-view>
        ${renderAgenticCompletionHistory(run)}
        <header><div><p class="eyebrow">VERIFICATION PLAN</p><h3>검증 방안과 실행 결과</h3></div><span class="pill ${requiredRows.length && passed === requiredRows.length ? 'good' : ''}">${esc(requiredRows.length ? `${passed}/${requiredRows.length} PASS` : '검증 미실행')}</span></header>
        ${rows.length ? `<div class="agentic-verification-list">${rows.map((row) => `
          <article data-agentic-verification-status="${escAttr(row.status)}"><span class="agentic-verification-mark" aria-hidden="true"></span><div><strong>${esc(row.title)}</strong>
            ${row.procedure ? `<p><b>방법</b> ${esc(row.procedure)}</p>` : ''}
            ${row.command ? `<p><code>${esc(row.command)}</code><br>작업 폴더: ${esc(row.cwd || '.')}</p>` : ''}
            ${row.passCriteria ? `<p><b>PASS 조건</b> ${esc(row.passCriteria)} · 종료 코드 0${row.outputIncludes?.length ? ` · 필수 출력: ${esc(row.outputIncludes.join(', '))}` : ''}</p>` : ''}
            ${row.basis ? `<p><b>선정 근거</b> ${esc(row.basis)}</p>` : ''}
            ${row.summary ? `<p>${esc(row.summary)}</p>` : ''}
            ${row.attempts?.length ? `<details><summary>실행·원인 분석 이력 ${formatNumber(row.attempts.length)}회</summary>${row.attempts.map((attempt, index) => `<div class="agentic-verification-attempt"><p>${index + 1}회 · ${esc(labels[attempt.status] || attempt.status)} · ${esc(attempt.reason)}</p>${attempt.output ? `<pre>${esc(attempt.output)}</pre>` : ''}${attempt.diagnosis ? `<p>원인: ${esc(attempt.diagnosis.cause)}<br>다음 조치: ${esc(attempt.diagnosis.nextAction)}</p>` : attempt.status === 'failed' ? '<p>원인 분석 기록 없음</p>' : ''}</div>`).join('')}</details>` : ''}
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
    const presentation = agenticRunPresentation(run, Date.now(), progress);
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
    agenticApprovalPresentation,
    renderAgenticRunHeader,
    renderAgenticProgressCard,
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
