const { esc, escAttr } = require('../../shared/format');

const PAGE_SIZE = 10;

function createKnowledgeRagSearch({ state, getAppApi, callbacks = {} }: any) {
  let sequence = 0;
  function model() {
    return state.knowledgeRagSearch ||= {
      draft: '', query: '', hits: [], page: 0, loading: false,
      requestId: '', error: '', canceled: false, limit: 0, trace: {}
    };
  }
  function active() {
    return state.knowledgeSearchMode === 'rag';
  }
  function cancel() {
    const current = model();
    const requestId = current.requestId;
    current.requestId = '';
    if (current.loading) current.canceled = true;
    current.loading = false;
    if (requestId) void Promise.resolve(getAppApi().cancelKnowledgeRagSearch({ requestId })).catch(() => {});
  }
  function reset() {
    cancel();
    state.knowledgeRagSearch = null;
    state.knowledgeSearchMode = 'normal';
    state.wikiDocSearch = '';
    state.wikiDocSearchDraft = '';
    state.wikiSearchActiveIndex = -1;
    state.knowledgeCatalogScrollTop = 0;
    state.knowledgeCatalogReturnState = null;
  }
  function clear() {
    if (callbacks.beforeSearch?.() === false) return;
    reset();
    state.knowledgeSurface = 'catalog';
    callbacks.render?.();
  }
  function setMode(mode) {
    if (callbacks.beforeSearch?.() === false) return false;
    cancel();
    state.knowledgeSearchMode = mode === 'rag' ? 'rag' : 'normal';
    state.knowledgeSurface = 'catalog';
    callbacks.render?.();
    return true;
  }
  async function search() {
    if (callbacks.beforeSearch?.() === false) return;
    cancel();
    const current = model();
    const query = String(current.draft || '').trim();
    Object.assign(current, { query, hits: [], page: 0, error: '', canceled: false, trace: {} });
    state.knowledgeSurface = 'catalog';
    if (!query) {
      callbacks.render?.();
      return;
    }
    const requestId = `knowledge-rag-${Date.now()}-${++sequence}`;
    Object.assign(current, { requestId, loading: true });
    callbacks.render?.();
    try {
      const result = await getAppApi().knowledgeRagSearch({ requestId, query, docTopK: state.docTopK });
      if (current.requestId !== requestId) return;
      if (result.canceled) current.canceled = true;
      else Object.assign(current, { hits: result.hits || [], limit: result.limit, trace: result.trace || {} });
    } catch (err) {
      if (current.requestId !== requestId) return;
      current.error = err.message || 'RAG 검색을 완료하지 못했습니다.';
    } finally {
      if (current.requestId === requestId) {
        current.requestId = '';
        current.loading = false;
        callbacks.render?.();
      }
    }
  }
  function setPage(page) {
    const current = model();
    current.page = Math.max(0, Math.min(Math.ceil(current.hits.length / PAGE_SIZE) - 1, Number(page) || 0));
    callbacks.render?.();
  }
  function optionsHtml() {
    return `<details class="knowledge-search-options"><summary>검색 옵션</summary>
      <label>검색 방식<select data-knowledge-search-mode aria-label="검색 방식">
        <option value="normal" ${!active() ? 'selected' : ''}>일반 검색</option>
        <option value="rag" ${active() ? 'selected' : ''}>RAG 검색</option>
      </select></label></details>`;
  }
  function inputHtml() {
    return `<label class="field"><span class="sr-only">RAG 검색어</span><input id="knowledgeRagQuery" data-knowledge-rag-query
      placeholder="RAG 검색 · 궁금한 내용을 입력하고 Enter" enterkeyhint="search" aria-controls="knowledgeRagResults" /></label>
      <button type="button" class="secondary" data-knowledge-rag-submit>검색</button>`;
  }
  function render() {
    const current = model();
    const total = current.hits.length;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const offset = current.page * PAGE_SIZE;
    const limit = current.limit || state.docTopK || 20;
    let status = '검색어를 입력하고 Enter 또는 검색 버튼을 누르세요.';
    if (current.loading) status = '채팅과 같은 기준으로 근거를 검색하고 있습니다…';
    else if (current.error) status = `검색 실패: ${current.error}`;
    else if (current.canceled) status = '검색을 취소했습니다.';
    else if (current.query) status = `검색 결과 ${total}개 · 최대 ${limit}개 · 관련도순`;
    return `<section class="knowledge-rag-results" id="knowledgeRagResults" aria-labelledby="knowledgeRagTitle" aria-busy="${current.loading}">
      <header><h2 id="knowledgeRagTitle" tabindex="-1">RAG 검색</h2>
        <p>채팅 검색 범위 사용 · Wiki와 허용된 MCP · 컬렉션·태그 필터 적용 안 함</p>
        ${current.query ? `<p class="knowledge-rag-query">${esc(current.query)}</p>` : ''}
        <div role="${current.error ? 'alert' : 'status'}">${esc(status)}</div>
        ${current.loading ? '<button type="button" class="secondary" data-knowledge-rag-cancel>검색 취소</button>' : ''}
        ${current.trace.retrieval_partial ? '<p class="warning" role="status">일부 검색을 완료하지 못했습니다. 현재 확보한 결과를 표시합니다.</p>' : ''}
      </header>
      ${!current.loading && !current.error && !current.canceled && current.query && !total ? '<p class="empty-note">검색 결과가 없습니다. 검색어를 바꾸거나 일반 검색을 이용하세요.</p>' : ''}
      <ol class="knowledge-rag-list" start="${offset + 1}">${current.hits.slice(offset, offset + PAGE_SIZE).map((hit, index) => {
        const uri = String(hit.source_uri || '');
        const wikiPath = hit.source_type !== 'mcp' && uri.startsWith('wiki:') ? uri.slice(5) : '';
        const title = String(hit.title || uri || '검색 결과');
        const text = String(hit.text || hit.retrieval_text || hit.excerpt || '');
        const source = wikiPath ? 'Wiki' : String(hit.mcp_server_title || hit.mcp_server_id || 'MCP');
        return `<li data-knowledge-rag-result="${offset + index}">
          <div class="knowledge-rag-result-heading"><span class="badge">${esc(source)}</span>
          ${wikiPath ? `<button type="button" class="wiki-inspector-link" data-knowledge-rag-open="${escAttr(wikiPath)}">${esc(title)}</button>` : `<strong>${esc(title)}</strong>`}</div>
          <p class="knowledge-rag-source">${esc(wikiPath || hit.section_path || uri)}</p>
          <p class="knowledge-rag-excerpt">${esc(text.replace(/\s+/g, ' ').slice(0, 400))}</p>
          <details><summary>근거와 출처 보기</summary><p class="knowledge-rag-source">${esc(uri)}</p><pre>${esc(text)}</pre></details>
        </li>`;
      }).join('')}</ol>
      ${total ? `<nav class="knowledge-rag-pagination" aria-label="RAG 검색 결과 페이지">
        <button type="button" class="secondary" data-knowledge-rag-page="${current.page - 1}" ${current.page === 0 ? 'disabled' : ''}>이전</button>
        <span>${current.page + 1} / ${pages} 페이지</span>
        <button type="button" class="secondary" data-knowledge-rag-page="${current.page + 1}" ${current.page + 1 >= pages ? 'disabled' : ''}>다음</button>
      </nav>` : ''}
    </section>`;
  }
  function bind(host) {
    host.addEventListener('change', (event) => {
      if (!event.target.matches?.('[data-knowledge-search-mode]')) return;
      if (!setMode(event.target.value)) event.target.value = active() ? 'rag' : 'normal';
      else host.querySelector(active() ? '#knowledgeRagQuery' : '#wikiDocSearch')?.focus();
    });
    host.addEventListener('input', (event) => {
      if (event.target.matches?.('[data-knowledge-rag-query]')) model().draft = event.target.value;
    });
    host.addEventListener('keydown', (event) => {
      if (!event.target.matches?.('[data-knowledge-rag-query]') || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') { event.preventDefault(); void search(); }
      if (event.key === 'Escape') {
        event.preventDefault();
        clear();
        host.querySelector('#wikiDocSearch')?.focus();
      }
    });
    host.addEventListener('click', (event) => {
      if (event.target.closest?.('[data-knowledge-rag-submit]')) void search();
      if (event.target.closest?.('[data-knowledge-rag-cancel], [data-knowledge-search-clear]')) {
        clear();
        host.querySelector('#wikiDocSearch')?.focus();
      }
      const page = event.target.closest?.('[data-knowledge-rag-page]');
      if (page) {
        setPage(page.dataset.knowledgeRagPage);
        host.querySelector('#knowledgeRagTitle')?.focus();
      }
      const doc = event.target.closest?.('[data-knowledge-rag-open]');
      if (doc) callbacks.openDocument?.(doc.dataset.knowledgeRagOpen);
      // Navigation away must not leave a hidden search consuming the shared budget.
      if (event.target.closest?.('[data-knowledge-tab], [data-knowledge-nav], [data-knowledge-collection]')) cancel();
    });
  }
  return { active, model, cancel, reset, clear, setMode, search, setPage, inputHtml, optionsHtml, render, bind };
}

module.exports = { createKnowledgeRagSearch };
