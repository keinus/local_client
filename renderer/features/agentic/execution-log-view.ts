const labels = {
  content: '본문', text: '텍스트', reasoning_content: '모델 추론', tool_calls: '도구 호출',
  function: '함수', name: '이름', arguments: '입력 인자', tool_call_id: '도구 호출 ID',
  command: '명령', cwd: '작업 폴더', path: '경로', stdout: '표준 출력', stderr: '오류 출력',
  exitCode: '종료 코드', exit_code: '종료 코드', ok: '성공 여부', error: '오류',
  result: '결과', results: '결과 목록', bodyMarkdown: '본문', messages: '메시지',
  model: '모델', stream: '스트리밍', temperature: 'Temperature', max_tokens: '최대 출력 토큰',
  tools: '사용 가능한 도구', tool_choice: '도구 선택', finish_reason: '응답 종료 사유',
  usage: '토큰 사용량', inputTokens: '입력 토큰', outputTokens: '출력 토큰', totalTokens: '전체 토큰',
  prompt_tokens: '입력 토큰', completion_tokens: '출력 토큰', total_tokens: '전체 토큰',
  description: '설명', parameters: '매개변수', properties: '항목', required: '필수 항목',
  status: '상태', strategy: '호출 방식', partial: '중단 시점까지 받은 응답',
  provider_payload: '공급자 응답 정보', truncated: '원본 기록 잘림', preview_json: '남아 있는 미리보기'
};
const roles = { system: '시스템 지침', developer: '개발자 지침', user: '사용자', assistant: '모델', tool: '도구 결과' };
const statuses = { running: '응답 대기', completed: '완료', failed: '실패', cancelled: '취소', waiting_approval: '승인 대기' };

function renderReadableValue(value, esc) {
  if (value == null) return '<span class="agentic-record-empty">없음</span>';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try { return renderReadableValue(JSON.parse(trimmed), esc); } catch { /* Keep incomplete JSON as readable text. */ }
    }
    return `<pre class="agentic-record-text">${esc(value || '(빈 내용)')}</pre>`;
  }
  if (Array.isArray(value)) {
    return value.length ? `<ol class="agentic-record-values">${value.map((item) => `<li>${renderReadableValue(item, esc)}</li>`).join('')}</ol>` : '<span class="agentic-record-empty">없음</span>';
  }
  if (typeof value === 'object') {
    return `<dl class="agentic-record-fields">${Object.entries(value).map(([key, item]) => `<div><dt>${esc(labels[key] || key)}</dt><dd>${renderReadableValue(item, esc)}</dd></div>`).join('')}</dl>`;
  }
  return `<span>${esc(typeof value === 'boolean' ? value ? '예' : '아니요' : String(value))}</span>`;
}

function renderExecutionRecord(record, esc) {
  const request = record.request;
  let requestHtml = renderReadableValue(request, esc);
  if (record.kind === 'model' && Array.isArray(request?.messages)) {
    const { messages, tools, ...settings } = request;
    requestHtml = `<div class="agentic-record-messages">${messages.map((message, index) => {
      const { role, content, ...extra } = message;
      return `<details class="agentic-record-message" ${['user', 'assistant', 'tool'].includes(role) ? 'open' : ''}>
        <summary>${index + 1}. ${esc(roles[role] || role || '메시지')}</summary>
        ${renderReadableValue(content, esc)}${Object.keys(extra).length ? renderReadableValue(extra, esc) : ''}</details>`;
    }).join('')}</div>
      ${tools ? `<details class="agentic-record-message"><summary>사용 가능한 도구 · ${tools.length}개</summary>${renderReadableValue(tools, esc)}</details>` : ''}
      <details class="agentic-record-message"><summary>요청 설정 전체</summary>${renderReadableValue(settings, esc)}</details>`;
  }
  let responseHtml = record.response == null
    ? '<p class="empty-note">저장된 응답이 없습니다. 실행 중이면 새로고침할 때 갱신됩니다.</p>'
    : renderReadableValue(record.response, esc);
  if (record.kind === 'model' && record.response) {
    const { content, reasoning_content: reasoning, tool_calls: calls, provider_payload: payload, ...extra } = record.response;
    responseHtml = `${content ? renderReadableValue(content, esc) : ''}
      ${reasoning ? `<details class="agentic-record-message"><summary>모델 추론</summary>${renderReadableValue(reasoning, esc)}</details>` : ''}
      ${calls?.length ? `<h5>도구 호출</h5>${renderReadableValue(calls, esc)}` : ''}
      ${renderReadableValue(extra, esc)}
      ${payload ? `<details class="agentic-record-message"><summary>공급자 응답 정보</summary>${renderReadableValue(payload, esc)}</details>` : ''}`;
  }
  return `<section class="agentic-record-request"><h4>요청</h4>${requestHtml}</section>
    <section class="agentic-record-response"><h4>응답</h4>${responseHtml}</section>`;
}

function createAgenticExecutionLogView({ state, getAppApi, esc, escAttr }) {
  let current = null;
  let timer = null;
  const contexts = new WeakMap();
  const legacyRowsByList = new WeakMap();
  const legacyBodyMarkup = new WeakMap();
  const scopeFor = (run) => `${run?.workspaceId || run?.workspace_id || state.agenticWorkspaceId || ''}:${run?.runId || run?.run_id || run?.id || ''}`;

  function renderShell(run) {
    return `<section class="agentic-full-log" data-agentic-full-log data-scope="${escAttr(scopeFor(run))}">
      <div class="agentic-full-log-heading"><div><h4>모델·도구 호출</h4><p>호출을 펼쳐 전송한 메시지와 받은 응답을 읽을 수 있습니다.</p></div>
      <div class="agentic-log-actions">
        <label><input type="checkbox" data-agentic-failures-only> 실패만 보기</label>
        <button type="button" class="secondary slim-btn" data-agentic-log-refresh>새로고침</button>
      </div></div>
      <p class="agentic-log-status" data-agentic-log-status role="status">실행 기록 탭을 열면 불러옵니다.</p>
      <p class="agentic-log-status" data-agentic-log-storage-error role="status" hidden></p>
      <div data-agentic-record-list></div>
      <button type="button" class="secondary slim-btn" data-agentic-log-more hidden>다음 기록 더 보기</button>
    </section>`;
  }

  function detach(run) {
    const node = document.querySelector('[data-agentic-full-log]');
    if (!node || node.dataset.scope !== scopeFor(run)) return null;
    node.dataset.scrollTop = String(node.closest('.agentic-command-log-scroll')?.scrollTop || 0);
    return node;
  }

  function summary(row, ctx) {
    const date = new Date(row.startedAt);
    const time = Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('ko-KR', { hour12: false });
    const label = row.status === 'running'
      ? ctx.loadError ? '상태 확인 필요' : ctx.live ? statuses.running : '결과 미수신'
      : statuses[row.status] || row.status;
    return `<span class="agentic-record-kind">${row.kind === 'model' ? '모델' : '도구'}${row.step ? ` · 단계 ${esc(row.step)}` : ''}</span>
      <strong>${esc(row.title)}</strong><span class="agentic-record-state${row.status === 'failed' ? ' is-failed' : ''}">${esc(label)}</span><time>${esc(time)}</time>`;
  }

  function updateSummaries(ctx) {
    for (const entry of ctx.rows.values()) {
      entry.node.hidden = Boolean(ctx.failuresOnly && entry.row.status !== 'failed');
      const markup = summary(entry.row, ctx);
      if (entry.summary !== markup) {
        entry.node.querySelector('summary').innerHTML = markup;
        entry.summary = markup;
      }
    }
  }

  function logStatus(ctx) {
    if (ctx.rows.size) {
      const more = ctx.nextCursor == null ? '' : ' · 다음 기록 있음';
      const failures = [...ctx.rows.values()].filter(entry => entry.row.status === 'failed').length;
      return `불러온 호출 ${ctx.rows.size}개 · 실패 ${failures}개${more}`;
    }
    if (ctx.live) return '첫 요청이 기록되기를 기다리는 중입니다.';
    if (ctx.native) {
      const activity = ctx.hasActivity ? '도구 호출 원문이 없습니다. 실행 활동은 아래 런타임 기록에서 확인하세요.'
        : '저장된 도구 호출이 없습니다. 답변은 대화 탭에서 확인하세요.';
      return `${activity} Codex 모델 요청·응답 원문은 저장하지 않습니다.`;
    }
    return '저장된 요청·응답 원문이 없습니다. 이 기능 적용 전 기록은 아래 런타임 기록에서 남아 있는 내용을 확인하세요.';
  }

  async function loadDetail(ctx, row, node) {
    const body = node.querySelector('[data-agentic-record-body]');
    const version = `${row.status}:${row.completedAt}`;
    if (body.dataset.version === version || body.dataset.loading === 'true') return;
    body.dataset.loading = 'true';
    body.textContent = '요청과 응답을 불러오는 중…';
    try {
      const out = await getAppApi().getAgenticExecutionLog({ ...ctx.payload, recordId: row.recordId });
      if (current !== ctx) return;
      if (!out?.record) throw new Error('저장된 기록을 찾을 수 없습니다.');
      body.innerHTML = renderExecutionRecord(out.record, esc);
      body.dataset.version = version;
    } catch (error) {
      body.textContent = `기록을 불러오지 못했습니다: ${error?.message || error}`;
    } finally {
      delete body.dataset.loading;
      const latest = ctx.rows.get(row.recordId)?.row;
      if (current === ctx && node.open && latest && `${latest.status}:${latest.completedAt}` !== version) void loadDetail(ctx, latest, node);
    }
  }

  async function refresh(ctx, more = false) {
    if (current !== ctx) return;
    if (ctx.loading) { ctx.refreshRequested = true; return; }
    ctx.loading = true;
    const status = ctx.node.querySelector('[data-agentic-log-status]');
    const button = ctx.node.querySelector('[data-agentic-log-refresh]');
    button.disabled = true;
    try {
      // On refresh revisit all already loaded pages so pending responses update.
      let after = more ? ctx.nextCursor : 0;
      let next;
      do {
        const out = await getAppApi().getAgenticExecutionLog({ ...ctx.payload, after });
        if (current !== ctx) return;
        if (out?.ok === false) throw new Error(out.error || '조회 실패');
        const list = ctx.node.querySelector('[data-agentic-record-list]');
        for (const row of out.records || []) {
          let entry = ctx.rows.get(row.recordId);
          if (!entry) {
            const node = document.createElement('details');
            node.className = 'agentic-execution-record';
            node.dataset.agenticRecordId = row.recordId;
            node.innerHTML = `<summary></summary><div class="agentic-record-body" data-agentic-record-body></div>`;
            entry = { row, node };
            ctx.rows.set(row.recordId, entry);
            node.addEventListener('toggle', () => { if (node.open) void loadDetail(ctx, entry.row, node); });
            list.appendChild(node);
          }
          entry.row = row;
          if (entry.node.open) void loadDetail(ctx, row, entry.node);
        }
        next = out.nextCursor;
        after = next;
      } while (!more && next && next < ctx.lastLoadedSeq);
      ctx.nextCursor = next;
      ctx.lastLoadedSeq = Math.max(0, ...[...ctx.rows.values()].map((entry) => entry.row.seq));
      ctx.node.querySelector('[data-agentic-log-more]').hidden = next == null;
      status.textContent = logStatus(ctx);
      ctx.loaded = true;
      ctx.loadError = false;
    } catch (error) {
      ctx.loadError = true;
      status.textContent = `실행 기록을 불러오지 못했습니다: ${error?.message || error}`;
    } finally {
      updateSummaries(ctx);
      ctx.loading = false;
      button.disabled = false;
      if (ctx.refreshRequested) { ctx.refreshRequested = false; void refresh(ctx); }
    }
  }

  function syncLegacyBody(details, rows) {
    const segment = rows[Number(details.dataset.agenticLegacyIndex)];
    const body = details.querySelector('[data-agentic-legacy-body]');
    if (!body || !segment) return;
    const markup = `${segment.input !== undefined ? `<h4>요청</h4>${renderReadableValue(segment.input, esc)}` : ''}
      ${segment.output !== undefined ? `<h4>응답</h4>${renderReadableValue(segment.output, esc)}` : ''}
      ${segment.text ? renderReadableValue(segment.text, esc) : ''}`;
    if (legacyBodyMarkup.get(body) !== markup) {
      body.innerHTML = markup;
      legacyBodyMarkup.set(body, markup);
    }
  }

  function sync(run, preserved = null, legacyRows = [], completion = null) {
    const placeholder = document.querySelector('[data-agentic-full-log]');
    if (!placeholder) return;
    const scope = scopeFor(run);
    if (preserved && preserved.dataset.scope === scope) placeholder.replaceWith(preserved);
    const node = preserved || placeholder;
    if (preserved) node.closest('.agentic-command-log-scroll').scrollTop = Number(node.dataset.scrollTop || 0);
    const storageError = node.querySelector('[data-agentic-log-storage-error]');
    const warning = (run?.agenticEvents || run?.events || []).find((event) => event.type === 'execution_record_error');
    if (storageError.textContent !== (warning?.message || '')) storageError.textContent = warning?.message || '';
    if (storageError.hidden !== !warning) storageError.hidden = !warning;
    const legacy = document.querySelector('.agentic-legacy-log');
    if (legacy) {
      const previousRows = legacyRowsByList.get(legacy);
      legacyRowsByList.set(legacy, legacyRows);
      if (!previousRows) legacy.addEventListener('toggle', (event) => {
        const details = event.target;
        if (details.open && details.hasAttribute?.('data-agentic-legacy-index')) syncLegacyBody(details, legacyRowsByList.get(legacy));
      }, true);
      for (const details of legacy.querySelectorAll('[data-agentic-legacy-index][open]')) {
        const index = Number(details.dataset.agenticLegacyIndex);
        if (previousRows && previousRows[index]?.id !== legacyRows[index]?.id) details.open = false;
        else syncLegacyBody(details, legacyRows);
      }
    }
    const runId = String(run?.runId || run?.run_id || run?.id || '');
    if (!current || current.scope !== scope || current.node !== node) {
      if (timer) clearTimeout(timer);
      timer = null;
      current = contexts.get(node);
      if (!current) {
        current = { scope, node, payload: { runId, workspaceId: run?.workspaceId || run?.workspace_id || state.agenticWorkspaceId || '' },
          rows: new Map(), nextCursor: null, lastLoadedSeq: 0, loading: false, loaded: false };
        contexts.set(node, current);
        const ctx = current;
        node.querySelector('[data-agentic-failures-only]').addEventListener('change', event => {
          ctx.failuresOnly = event.target.checked;
          updateSummaries(ctx);
        });
        node.querySelector('[data-agentic-log-refresh]').addEventListener('click', () => void refresh(ctx));
        node.querySelector('[data-agentic-log-more]').addEventListener('click', () => void refresh(ctx, true));
      }
    }
    const ctx = current;
    const native = completion?.engine === 'codex';
    const hasActivity = legacyRows.length > 0;
    const statusChanged = ctx.runStatus !== run?.status || ctx.native !== native || ctx.hasActivity !== hasActivity;
    ctx.runStatus = run?.status;
    ctx.native = native;
    ctx.hasActivity = hasActivity;
    ctx.live = ['running', 'waiting_approval'].includes(run?.status);
    const wasVisible = ctx.visible;
    ctx.visible = state.agenticCenterView === 'logs';
    updateSummaries(ctx);
    if (!ctx.live || state.agenticCenterView !== 'logs') {
      if (timer) clearTimeout(timer);
      timer = null;
    }
    if (!runId) {
      node.querySelector('[data-agentic-log-refresh]').disabled = true;
      node.querySelector('[data-agentic-log-status]').textContent = '작업을 선택하면 요청과 응답 기록을 확인할 수 있습니다.';
      return;
    }
    if (state.agenticCenterView !== 'logs') return;
    if (!ctx.loaded || statusChanged || !wasVisible) void refresh(ctx);
    if (ctx.live && !timer) {
      const poll = async () => {
        timer = null;
        if (current !== ctx || !ctx.live || !node.isConnected || state.agenticCenterView !== 'logs') return;
        await refresh(ctx);
        if (current === ctx && ctx.live && !timer) timer = setTimeout(poll, 2000);
      };
      timer = setTimeout(poll, 2000);
    }
  }

  return { renderShell, detach, sync };
}

module.exports = { createAgenticExecutionLogView, renderReadableValue, renderExecutionRecord };
