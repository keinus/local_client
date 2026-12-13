// This read-only panel owns its search field and selection for the lifetime of the current run.
function mountAgenticWikiReview(host: HTMLElement, api, esc, escAttr) {
  if (!host || host.childElementCount) return;
  host.innerHTML = `
    <form role="search" aria-label="Wiki 원문 검색">
      <input type="search" aria-label="Wiki 제목 또는 본문 검색" placeholder="제목 또는 본문 검색" />
      <button type="submit" class="secondary slim-btn">검색</button>
    </form>
    <p class="agentic-wiki-status" role="status"></p>
    <div class="agentic-wiki-list"></div>
    <article class="agentic-wiki-original" hidden></article>`;
  const form = host.querySelector('form');
  const input = host.querySelector('input');
  const status = host.querySelector<HTMLElement>('[role="status"]');
  const list = host.querySelector<HTMLElement>('.agentic-wiki-list');
  const article = host.querySelector('article');
  let searchVersion = 0;
  let selectionVersion = 0;
  let query = '';
  let count = 0;

  async function readDocument(button: HTMLButtonElement) {
    const path = button.dataset.wikiPath;
    const version = ++selectionVersion;
    list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    article.hidden = true;
    status.textContent = '원문을 불러오는 중…';
    try {
      const doc = await api.wikiGetDoc({ path });
      if (!host.isConnected || version !== selectionVersion) return;
      if (!doc || doc.path !== path) throw new Error('wiki_document_unavailable');
      const body = String(doc.body_markdown || doc.body_text || '');
      article.innerHTML = `<small>${esc(path)}</small><h3>${esc(doc.title || path)}</h3>
        <div class="agentic-wiki-body" tabindex="0" aria-label="Wiki 원문"></div>`;
      const content = article.querySelector<HTMLElement>('.agentic-wiki-body');
      const start = query ? body.toLowerCase().indexOf(query.toLowerCase()) : -1;
      if (start < 0) content.textContent = body || '본문이 비어 있습니다.';
      else {
        const mark = document.createElement('mark');
        mark.textContent = body.slice(start, start + query.length);
        content.append(body.slice(0, start), mark, body.slice(start + query.length));
      }
      article.hidden = false;
      status.textContent = '';
      const mark = content.querySelector('mark');
      if (mark) content.scrollTop = Math.max(0, mark.offsetTop - 64);
    } catch {
      if (host.isConnected && version === selectionVersion) status.textContent = '원문을 열지 못했습니다. 문서를 다시 선택해 주세요.';
    }
  }

  async function search(append = false) {
    const version = ++searchVersion;
    if (!append) {
      ++selectionVersion;
      query = input.value.trim();
      count = 0;
      list.replaceChildren();
      article.hidden = true;
    }
    status.textContent = 'Wiki 문서를 찾는 중…';
    const pageSize = 20;
    try {
      const rows = await api.wikiListDocs({
        layer: 'wiki', status: 'active', query, searchScope: 'all', sortMode: 'updated',
        limit: pageSize + 1, offset: count, includeBody: false
      });
      if (!host.isConnected || version !== searchVersion) return;
      if (!Array.isArray(rows)) throw new Error('wiki_list_unavailable');
      const docs = rows.slice(0, pageSize);
      list.querySelector('[data-wiki-more]')?.remove();
      list.insertAdjacentHTML('beforeend', docs.map((doc, i) => `
        <button type="button" data-wiki-path="${escAttr(doc.path)}" title="${escAttr(doc.path)}" aria-pressed="false">
          <span>${count + i + 1}</span><strong>${esc(doc.title || doc.path)}</strong>
        </button>`).join(''));
      count += docs.length;
      if (rows.length > pageSize) list.insertAdjacentHTML('beforeend', '<button type="button" data-wiki-more>더 보기</button>');
      status.textContent = count ? '' : query ? '일치하는 문서가 없습니다.' : '저장된 Wiki 문서가 없습니다.';
    } catch {
      if (host.isConnected && version === searchVersion) status.textContent = 'Wiki 목록을 불러오지 못했습니다. 다시 검색해 주세요.';
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    void search();
  });
  list.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (button?.hasAttribute('data-wiki-more')) void search(true);
    else if (button?.dataset.wikiPath) void readDocument(button);
  });
  void search();
}

module.exports = { mountAgenticWikiReview };
