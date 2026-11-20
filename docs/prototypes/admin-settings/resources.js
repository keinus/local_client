'use strict';

// Review data and actions stay in this browser document.
function createPreviewResources(ui) {
  const { $, esc, icon, tag, button, card, options, showDialog, closeDialog, notify, cancel, refresh, changeJsonBaseline, viewLink } = ui;
  const skills = [
    { id: 'document-review', title: '문서 검토', kind: 'user', pinned: true, enabled: true, content: '검토할 문서의 목적과 독자를 확인합니다.\n\n1. 근거가 필요한 주장을 표시합니다.\n2. 원문 출처를 대조합니다.\n3. 수정 제안을 중요도순으로 정리합니다.' },
    { id: 'knowledge-search', title: '지식 검색', kind: 'builtin', enabled: true, content: '저장된 Wiki에서 질문과 관련된 근거를 찾습니다.\n\n답변에는 선택한 문서의 이름과 출처를 함께 표시합니다.' },
    { id: 'meeting-notes', title: '회의록 정리', kind: 'user', enabled: true, content: '회의 원문에서 결정 사항과 후속 작업을 추출합니다.\n\n담당자와 기한이 언급된 경우 함께 기록합니다.' }
  ];
  let skillQuery = '';
  let skillFilter = 'all';
  let packInstalled = false;
  let mcpEnabled = true;
  let servers = [
    { id: 'local-docs', title: '로컬 문서 검색', command: 'node', args: ['docs-server.js'], enabled: true, ragSearchEnabled: true },
    { id: 'project-tools', title: '프로젝트 도구', command: 'node', args: ['project-tools.js'], enabled: false, ragSearchEnabled: false }
  ];
  const serverChecks = new Map([['local-docs','연결됨']]);
  let workMode = 'balanced';
  let jobFilter = 'all';
  let nextJob = 2;
  let processRunning = true;
  let embeddingReady = false;
  const timers = new Map();
  const jobs = [{ id: 'job-1', title: '대기열 처리', status: '완료', progress: 100, time: '09:36', mode: '균형 모드' }];
  const conversations = [
    { id: 'notes', title: '회의 결정 사항 찾기', time: '10:42', q: '회의록에서 다음 회의 전까지 해야 할 일을 찾아줘.', a: '검토한 회의록에는 예산안 확인과 일정표 공유가 후속 작업으로 남아 있습니다.' },
    { id: 'settings', title: '검색 결과에 근거 추가하기', time: '09:15', q: '채팅 답변에 문서 근거를 더 넣으려면 어디에서 바꿔?', a: '환경 설정의 검색과 실행 기본값에서 답변에 넣을 최대 근거 수를 조정할 수 있습니다.' }
  ];
  const row = (title, info, controls, status = '') => `<div class="resource-row"><div class="row-copy"><strong>${esc(title)}</strong><small>${esc(info)}</small></div>${status}<div class="row-actions">${controls}</div></div>`;
  const field = (id, label, value = '', area = false) => `<div class="field"><label for="${id}">${esc(label)}</label>${area ? `<textarea id="${id}" rows="6" spellcheck="false">${esc(value)}</textarea>` : `<input id="${id}" value="${esc(value)}" autocomplete="off">`}</div>`;
  function choose(id, label, choices, value, hint = '') {
    const control = `<span class="select-with-icon"><select id="${id}" ${hint ? `aria-describedby="${id}-hint"` : ''}>${options(choices, value)}</select>${icon('down')}</span>`;
    if (!hint) return `<div class="field"><label for="${id}">${esc(label)}</label>${control}</div>`;
    return `<div class="field setting-row"><label for="${id}">${esc(label)}</label><div class="setting-value">${control}</div><small id="${id}-hint" class="hint">${esc(hint)}</small></div>`;
  }
  const errorBox = '<p id="resourceError" class="dialog-error" role="alert"></p>';
  function fail(message, id) {
    $('resourceError').textContent = message;
    if (id) { $(id).setAttribute('aria-invalid', 'true'); $(id).focus(); }
  }
  function finish(message, area = 'tools') {
    closeDialog();
    refresh(area);
    notify(message);
  }
  function visibleSkills() {
    const q = skillQuery.trim().toLocaleLowerCase();
    return skills.filter(s => (skillFilter === 'all' || s.kind === skillFilter || (skillFilter === 'disabled' && !s.enabled)) &&
      [s.title, s.id, s.content].some(value => value.toLocaleLowerCase().includes(q)))
      .sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned));
  }
  function skillRows() {
    const entries = visibleSkills();
    if (!entries.length) return '<p class="empty">조건에 맞는 스킬이 없습니다.</p>';
    return entries.map(s => row(s.title, [s.kind === 'user' ? '사용자 스킬' : '기본 제공', s.id, s.pinned ? '고정됨' : ''].filter(Boolean).join(' · '),
      button('열기', 'skill-view', 'ghost', '', s.id), !s.enabled ? tag('사용 안 함') : '')).join('');
  }
  function skillLibrary() {
    const actions = `<div class="list-actions">${button('예시 폴더 가져오기', 'skill-import', 'ghost', 'folder')}${button('새 스킬', 'skill-new', 'primary', 'plus')}</div>`;
    const pack = row('Superpowers 패키지', packInstalled ? '예시 패키지가 설치되어 있습니다.' : '작업 절차를 모은 스킬 패키지입니다.', button(packInstalled ? '업데이트' : '예시 설치', 'skill-pack'), tag(packInstalled ? '설치됨' : '미설치', packInstalled ? 'good' : ''));
    return card('스킬 라이브러리', 'library', `<div class="list-tools"><input class="list-filter" id="skillQuery" type="search" aria-label="스킬 목록 검색" value="${esc(skillQuery)}" placeholder="이름, 설명으로 검색"><select class="list-filter" id="skillFilter" aria-label="스킬 분류">${options([['all','모든 분류'],['builtin','기본 제공'],['user','사용자'],['disabled','사용 안 함']],skillFilter)}</select></div><div id="skillRows">${skillRows()}</div><div class="package-row" id="packages" tabindex="-1">${pack}</div>`, actions, 'skills');
  }
  function viewSkill(id) {
    const s = skills.find(item => item.id === id);
    if (!s) return;
    const actions = s.kind === 'user' ? button('삭제', 'skill-delete', 'ghost', '', id) + button(s.pinned ? '고정 해제' : '고정', 'skill-pin', 'ghost', '', id) + button('편집', 'skill-edit', 'primary', '', id)
      : button(s.enabled ? '사용 안 함' : '사용', 'skill-toggle', 'primary', '', id);
    showDialog(s.title, `<p class="hint">${s.kind === 'user' ? '사용자 스킬' : '기본 제공'} · ${esc(id)}</p><div class="doc-preview">${esc(s.content)}</div>`, actions);
  }
  function editSkill(id = '') {
    const s = skills.find(item => item.id === id);
    const body = (s ? '' : field('skillId', '스킬 ID')) + field('skillTitle','표시 이름',s?.title || '') + field('skillBody','작업 지침',s?.content || '',true) + errorBox;
    showDialog(s ? '스킬 편집' : '새 스킬 만들기', body, cancel() + button('스킬 저장', 'skill-save', 'primary','',id), {focus: s ? '#skillTitle' : '#skillId'});
  }
  function saveSkill(editId) {
    const id = editId || $('skillId').value.trim();
    const title = $('skillTitle').value.trim();
    const content = $('skillBody').value.trim();
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) return fail('ID는 영문 소문자, 숫자, - 또는 _로 입력하세요.','skillId');
    if (!editId && skills.some(s => s.id === id)) return fail('이미 사용 중인 스킬 ID입니다.','skillId');
    if (!title || !content) return fail('표시 이름과 작업 지침을 입력하세요.', !title ? 'skillTitle' : 'skillBody');
    if (editId) Object.assign(skills.find(s => s.id === editId), {title,content});
    else skills.push({id,title,content,kind:'user',enabled:true});
    skillQuery = ''; skillFilter = 'all';
    finish('스킬을 예시 라이브러리에 저장했습니다.');
  }
  const json = () => JSON.stringify({enabled: mcpEnabled, servers}, null, 2);
  function validateJson(value) {
    try {
      const config = JSON.parse(value);
      if (typeof config?.enabled !== 'boolean' || !Array.isArray(config.servers)) return 'enabled와 servers 배열을 확인하세요.';
      const ids = new Set();
      for (const server of config.servers) {
        if (!server || typeof server.id !== 'string' || !server.id.trim() || ids.has(server.id)) return '서버마다 서로 다른 ID가 필요합니다.';
        if (typeof server.command !== 'string' || !server.command.trim()) return '서버 실행 명령을 입력하세요.';
        if (server.args != null && (!Array.isArray(server.args) || server.args.some(arg => typeof arg !== 'string'))) return 'args는 문자열 배열이어야 합니다.';
        if (server.title != null && typeof server.title !== 'string') return '서버 이름은 문자로 입력하세요.';
        ids.add(server.id);
      }
    } catch { return 'JSON 형식을 확인하세요. 입력한 내용은 보관되어 있습니다.'; }
    return '';
  }
  function applyJson(value) {
    const config = JSON.parse(value);
    mcpEnabled = config.enabled;
    servers = config.servers.map(s => ({...s, title:s.title || s.id, enabled:s.enabled !== false, ragSearchEnabled:s.ragSearchEnabled !== false}));
    serverChecks.clear();
  }
  function serverStatus(s) {
    if (!mcpEnabled || !s.enabled) return tag('꺼짐');
    const checked = serverChecks.get(s.id) === '연결됨';
    return tag(checked ? '연결됨' : '확인 필요', checked ? 'good' : 'warn');
  }
  function mcpServers() {
    const serverActions = `<div class="list-actions">${viewLink('tools/json', 'JSON 편집')}${button('상태 새로고침','mcp-refresh','ghost','refresh')}${button('서버 추가','mcp-add','primary','plus')}</div>`;
    const enabled = `<div class="field setting-row"><label for="mcpEnabled">MCP 사용</label><div class="setting-value"><input id="mcpEnabled" type="checkbox" role="switch" class="toggle" aria-describedby="mcpEnabledHint" ${mcpEnabled ? 'checked' : ''}></div><small class="hint" id="mcpEnabledHint">등록된 서버 ${servers.length}개에 즉시 적용됩니다.</small></div>`;
    const list = servers.length ? servers.map(s => row(s.title || s.id, s.id + ' · stdio', button('상세', 'mcp-view', 'ghost', '',s.id), serverStatus(s))).join('') : '<p class="empty">등록된 서버가 없습니다.</p>';
    return card('MCP 서버', 'network', enabled + list, serverActions, 'servers');
  }
  function mcpView(id) {
    const s = servers.find(item => item.id === id);
    if (!s) return;
    const details = `<p class="hint">${esc(s.id)} · stdio</p><div class="doc-preview code">${esc([s.command,...(s.args || [])].join(' '))}</div>
      <div class="resource-row"><div class="row-copy"><strong>서버 사용</strong><small>변경 즉시 반영됩니다.</small></div>${button(s.enabled ? '끄기' : '켜기','mcp-switch','ghost','',id)}</div>
      <div class="resource-row"><div class="row-copy"><strong>채팅 검색에 포함</strong><small>이 서버 결과를 답변 근거로 쓸 수 있습니다.</small></div>${button(s.ragSearchEnabled ? '포함 해제' : '포함하기','mcp-rag','ghost','',id)}</div>
      <div class="resource-row"><div class="row-copy"><strong>연결 상태</strong></div>${serverStatus(s)}</div>`;
    showDialog(s.title || s.id, details, button('서버 삭제','mcp-delete','ghost','',id) + button('연결 테스트','mcp-test','primary','',id));
  }
  function mcpAdd(method = 'manual') {
    const addMethod = choose('addMethod','추가 방식',[['manual','직접 입력 · stdio'],['manifest','Manifest JSON'],['zip','예시 ZIP 가져오기']],method);
    const fields = method === 'manual' ? field('serverId','서버 ID') + field('serverTitle','표시 이름') + field('serverCommand','실행 명령','node') + field('serverArgs','실행 인자 · 한 줄에 하나','',true) :
      method === 'manifest' ? field('serverManifest','Manifest JSON',JSON.stringify({mcpServers:{'archive-tools':{command:'node',args:['archive.js']}}},null,2),true) :
      '<p class="notice">예시 파일 archive-tools.zip에서 문서 도구 서버를 추가합니다.</p>';
    showDialog('MCP 서버 추가', addMethod + fields + errorBox, cancel() + button('예시 서버 추가','mcp-create','primary'));
  }
  function createServer() {
    const method = $('addMethod').value;
    let additions;
    if (method === 'manual') {
      const id = $('serverId').value.trim();
      additions = [{ id, title:$('serverTitle').value.trim() || id, command:$('serverCommand').value.trim(), args:$('serverArgs').value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean) }];
    } else if (method === 'manifest') {
      try {
        const manifest = JSON.parse($('serverManifest').value);
        additions = Object.entries(manifest.mcpServers || manifest).map(([id,s])=>({id,title:id,command:s.command,args:s.args || []}));
        if (!additions.length) throw Error();
      } catch { return fail('서버 ID와 command가 있는 Manifest JSON을 입력하세요.','serverManifest'); }
    } else additions = [{id:'archive-tools-zip',title:'문서 도구',command:'node',args:['archive.js']}];
    const entries = [...servers, ...additions.map(s=>({...s, enabled:true, ragSearchEnabled:true}))];
    const error = validateJson(JSON.stringify({enabled:mcpEnabled,servers:entries}));
    if (error) return fail(error);
    servers = entries; changeJsonBaseline(); finish('예시 서버를 추가했습니다.');
  }
  function syncServer(id, prop) {
    const server = servers.find(s=>s.id === id);
    server[prop] = !server[prop];
    if (prop === 'enabled') serverChecks.delete(id);
    changeJsonBaseline(); refresh('tools'); mcpView(id);
  }
  function renderJobRows() {
    const visible = jobs.filter(j=>jobFilter === 'all' || j.status === jobFilter);
    return visible.length ? visible.map(j => `<div class="resource-row"><div class="row-copy"><strong>${esc(j.title)}</strong><small>${esc(j.time)} · ${esc(j.mode)}</small>${j.status === '진행 중' ? `<progress class="progress" aria-label="${esc(j.title)} 진행률" value="${j.progress}" max="100"></progress>` : ''}</div>${tag(j.status, j.status === '완료' ? 'good' : j.status === '진행 중' ? 'warn' : '')}${button('상세', 'job-view', 'ghost', '', j.id)}</div>`).join('') : '<p class="empty">이 상태의 작업이 없습니다.</p>';
  }
  function activity() {
    const tools = `<div class="list-actions">${viewLink('operations/maintenance')}<select class="inline-select" id="jobFilter" aria-label="작업 상태">${options([['all','모든 상태'],'진행 중','완료','실패','취소됨'],jobFilter)}</select>${button('새로고침','jobs-refresh','ghost','refresh')}</div>`;
    return card('백그라운드 작업','activity',`<div id="jobRows">${renderJobRows()}</div>`, tools, 'jobs') +
      card('백그라운드 프로세스','cpu', row('예시 문서 처리기','python report.py · PID 1234', processRunning ? button('종료','process-stop','ghost') : '',tag(processRunning ? '실행 중' : '종료됨',processRunning ? 'good' : '')), '', 'processes');
  }
  function maintenance() {
    const mode = choose('workMode','실행 모드',[['balanced','균형 모드 · UI 우선'],['throughput','처리량 모드']],workMode,'실행한 작업은 작업 목록에 바로 표시됩니다.');
    return card('검색 인덱스 유지보수','library',mode +
      row('임베딩 준비', embeddingReady ? '예시 임베딩 엔진이 준비되었습니다.' : '검색에 사용할 임베딩 엔진을 미리 준비합니다.', button('준비','prewarm','ghost')) +
      row('대기열 처리','새 자료와 갱신된 문서를 색인에 반영합니다.',button('처리 시작','drain','ghost')) +
      row('부분 복구','누락되거나 오래된 검색 인덱스를 복구합니다.',button('복구 시작','recover','ghost')) +
      row('전체 재색인','전체 문서의 인덱스를 다시 만듭니다. 작업 중에는 검색이 느려질 수 있습니다.',button('전체 재색인','full-index','ghost')),
      `<span class="storage-status">LanceDB · 예시 문서 10개 ${tag('사용 가능','good')}</span>`, 'maintenance');
  }
  function jobListChanged() {
    if ($('jobRows')) {
      const focusedJob = document.activeElement.closest('[data-action="job-view"]')?.dataset.value;
      $('jobRows').innerHTML = renderJobRows();
      if (focusedJob) $('jobRows').querySelector(`[data-value="${CSS.escape(focusedJob)}"]`)?.focus({ preventScroll: true });
    }
    const detail = $('jobStatus');
    if (detail) {
      const j=jobs.find(item=>item.id===detail.dataset.job);
      if (j) {
        detail.textContent= j.status + ' · ' + j.progress + '%';
        const stop = document.querySelector('[data-action="job-cancel"]');
        if (stop) stop.disabled = j.status !== '진행 중';
      }
    }
  }
  function startJob(title) {
    if ($('modal').open) closeDialog();
    const j = {id:'job-' + nextJob++, title, status:'진행 중',progress:0,time:'방금',mode:workMode === 'balanced' ? '균형 모드' : '처리량 모드'};
    jobs.unshift(j);
    jobFilter = 'all';
    refresh('operations');
    ui.go('operations', 'jobs');
    const timer = setInterval(() => {
      j.progress = Math.min(100,j.progress + 20);
      if (j.progress === 100) {
        j.status='완료'; clearInterval(timer); timers.delete(j.id);
      }
      jobListChanged();
    }, 900);
    timers.set(j.id,timer); notify('예시 작업을 시작했습니다.');
  }
  function jobView(id) {
    const j = jobs.find(item=>item.id===id);
    if (!j) return;
    showDialog(j.title, `<p class="hint">${esc(j.id)} · ${esc(j.mode)}</p><p class="notice" id="jobStatus" data-job="${esc(j.id)}">${esc(j.status)} · ${j.progress}%</p>`,
      button('닫기','close','ghost') + (j.status === '진행 중' ? button('작업 취소','job-cancel','ghost','',id) : ''));
  }
  function historyList() {
    const actions = `<div class="list-actions">${viewLink('operations/logs')}${button('새로고침','logs-refresh','ghost','refresh')}</div>`;
    return card('저장된 대화', 'file',conversations.map(c=>row(c.title, c.time + ' · 메시지 2개',button('대화 보기','history-view','ghost','',c.id))).join(''), actions, 'history');
  }
  function confirmAction(title, description, label, action, value = '') {
    showDialog(title, `<p>${esc(description)}</p>`,cancel() + button(label,action,'danger','',value));
  }
  const actions = {
    'skill-view': viewSkill, 'skill-edit': editSkill, 'skill-new': () => editSkill(), 'skill-save': saveSkill,
    'skill-pin': id => { const s=skills.find(s=>s.id===id); s.pinned=!s.pinned; refresh('tools'); viewSkill(id); },
    'skill-toggle': id => { const s=skills.find(s=>s.id===id); s.enabled=!s.enabled; refresh('tools'); viewSkill(id); },
    'skill-delete': id => confirmAction('스킬을 삭제할까요?', '예시 라이브러리에서 이 사용자 스킬을 삭제합니다.', '스킬 삭제','skill-remove',id),
    'skill-remove': id => { const index=skills.findIndex(s=>s.id===id && s.kind==='user'); if(index>=0) skills.splice(index,1); finish('예시 스킬을 삭제했습니다.'); },
    'skill-import': () => {
      if (skills.some(s=>s.id==='weekly-summary')) return notify('주간 정리 예시 폴더가 이미 등록되어 있습니다.');
      skills.push({id:'weekly-summary',title:'주간 정리',kind:'user',enabled:true,content:'일주일 동안 저장한 문서를 날짜순으로 묶고 다음 주에 확인할 항목을 정리합니다.'});
      skillQuery=''; skillFilter='all'; refresh('tools'); notify('예시 폴더의 주간 정리 스킬을 가져왔습니다.');
    },
    'skill-pack': () => { packInstalled=true; refresh('tools'); notify('예시 패키지가 최신 상태입니다.'); },
    'mcp-view': mcpView, 'mcp-add': () => mcpAdd(), 'mcp-create': createServer,
    'mcp-switch': id=>syncServer(id,'enabled'), 'mcp-rag': id=>syncServer(id,'ragSearchEnabled'),
    'mcp-delete': id => confirmAction('서버를 삭제할까요?', '이 예시 서버를 사용하는 도구와 검색 연결이 목록에서 제거됩니다.', '서버 삭제','mcp-remove',id),
    'mcp-remove': id => { servers=servers.filter(s=>s.id!==id); serverChecks.delete(id); changeJsonBaseline(); finish('예시 서버를 삭제했습니다.'); },
    'mcp-test': id => {
      if (!mcpEnabled || !servers.find(s=>s.id===id).enabled) return showDialog('연결 테스트', '<p>테스트하려면 MCP와 해당 서버를 모두 켜세요.</p>',button('상세로 돌아가기','mcp-view','ghost','',id));
      serverChecks.set(id,'연결됨'); refresh('tools'); mcpView(id);
    },
    'mcp-refresh': () => { for (const s of servers) if (mcpEnabled && s.enabled) serverChecks.set(s.id,'연결됨'); refresh('tools'); notify('예시 서버 상태를 새로고쳤습니다.'); },
    'jobs-refresh': () => { jobListChanged(); notify('작업 목록을 새로고쳤습니다.'); },
    prewarm: () => { embeddingReady=true; refresh('operations'); notify('예시 임베딩 엔진을 준비했습니다.'); },
    drain: () => startJob('대기열 처리'), recover: () => startJob('검색 인덱스 부분 복구'),
    'full-index': () => confirmAction('전체 재색인을 시작할까요?', '부분 복구로 해결되지 않을 때 사용하세요. 전체 문서를 다시 색인하는 동안 검색 응답이 느려질 수 있습니다.', '재색인 시작','start-full'),
    'start-full': () => startJob('전체 재색인'), 'job-view':jobView,
    'job-cancel': id => {const j=jobs.find(item=>item.id===id); if (j?.status!=='진행 중') return; clearInterval(timers.get(id)); timers.delete(id); j.status='취소됨'; finish('예시 작업을 취소했습니다.', 'operations');},
    'process-stop': () => confirmAction('프로세스를 종료할까요?', '예시 문서 처리기에서 진행 중인 작업도 함께 중단됩니다.', '프로세스 종료','process-confirm'),
    'process-confirm': () => {processRunning=false; finish('예시 프로세스를 종료했습니다.', 'operations');},
    'logs-refresh': () => notify('예시 대화 기록을 새로고쳤습니다.'),
    'history-view': id => {const c=conversations.find(c=>c.id===id); showDialog(c.title,`<div class="conversation"><article><strong>사용자</strong><p>${esc(c.q)}</p></article><article><strong>어시스턴트</strong><p>${esc(c.a)}</p></article></div>`,button('닫기','close','ghost'));}
  };
  return {
    json, validateJson, applyJson, skillLibrary, mcpServers, activity, maintenance, historyList,
    act(action,value) { if (Object.hasOwn(actions,action)) actions[action](value); },
    input(node) { if(node.id==='skillQuery'){skillQuery=node.value; $('skillRows').innerHTML=skillRows();} },
    onChange(node) {
      if(node.id==='skillFilter'){skillFilter=node.value; $('skillRows').innerHTML=skillRows();}
      if(node.id==='addMethod') {mcpAdd(node.value); $('addMethod').focus();}
      if(node.id==='mcpEnabled'){mcpEnabled=node.checked; serverChecks.clear(); changeJsonBaseline(); refresh('tools'); $('mcpEnabled').focus(); notify('MCP 사용 상태를 즉시 변경했습니다.');}
      if(node.id==='workMode') workMode=node.value;
      if(node.id==='jobFilter'){jobFilter=node.value; jobListChanged();}
    }
  };
}
