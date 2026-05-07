/* eslint-disable no-console */

const {
  assert,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

function buildExpression(docText) {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 120000, stepMs = 200) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label);
      }

      function click(selector) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.click();
        return el;
      }

      function setValue(selector, value) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return el;
      }

      function findByDataAttr(attrName, attrValue) {
        return [...document.querySelectorAll('[' + attrName + ']')].find((node) => node.getAttribute(attrName) === attrValue) || null;
      }

      await waitFor('app_api_ready', () => window.appApi && typeof window.appApi.listDocSources === 'function');
      await waitFor('chat_prompt_ready', () => document.getElementById('chatPrompt'));

      const marker = 'workspace-bulk-ui-' + Date.now() + '-' + Math.random().toString(16).slice(2);
      const title = '테스트법 UI Smoke ' + marker;
      const query = '테스트법의 핵심 내용을 근거와 함께 Wiki 답변 문서로 만들어줘';
      let sourceUri = '';

      let bulkJobId = '';
      try {
        click('[data-view="knowledge"]');
        await waitFor('knowledge_opened', () => document.querySelector('[data-knowledge-open-modal="docs"]'));
        click('[data-knowledge-open-modal="docs"]');
        await waitFor('doc_modal_opened', () => document.getElementById('docCreateTitle'));
        setValue('#docCreateTitle', title);
        setValue('#docCreateText', ${JSON.stringify(docText)});
        click('[data-doc-create="text"]');

        const listedDoc = await waitFor('listed_doc_available', async () => {
          const rows = await window.appApi.listDocSources({ kbId: 'default' });
          return (rows || []).find((row) => String(row && row.title || '') === title) || null;
        }, 120000, 300);
        if (!listedDoc) throw new Error('listed_doc_missing');
        sourceUri = String(listedDoc.source_uri || '').trim();
        if (!sourceUri) throw new Error('listed_doc_source_uri_missing');

        click('[data-view="workspace"]');
        await waitFor(
          'workspace_opened',
          () => document.getElementById('view-workspace') && !document.getElementById('view-workspace').classList.contains('hidden')
        );

        click('[data-workspace-mode="bulk"]');
        await waitFor('bulk_mode_title', () => document.getElementById('workspaceConversationTitle')?.textContent?.includes('KB 생성'));

        const toggle = document.getElementById('toggleWorkspaceBulkControlsBtn');
        if (!toggle) throw new Error('missing_bulk_toggle');
        if (toggle.getAttribute('aria-expanded') !== 'true') {
          toggle.click();
        }
        await waitFor(
          'bulk_controls_expanded',
          () => document.getElementById('workspaceBulkControlsPanel') && !document.getElementById('workspaceBulkControlsPanel').hidden
        );

        click('[data-bulk-open-picker="sources"]');
        await waitFor('bulk_picker_opened', () => document.getElementById('bulkQuerySourceSearch'));
        const sourceButton = await waitFor('picker_source_button', () => findByDataAttr('data-bulk-source-uri', sourceUri), 20000, 150);
        sourceButton.click();
        click('[data-bulk-picker-close="done"]');
        await waitFor('selection_preview_ready', () => document.querySelectorAll('[data-bulk-reorder-source]').length === 1);

        setValue('#chatPrompt', query);
        click('#sendChatBtn');

        bulkJobId = await waitFor('bulk_job_started', () => {
          const button = document.getElementById('workspaceCancelBtn');
          const value = String(button?.dataset?.bulkCancelJob || '').trim();
          return value || null;
        }, 20000, 150);
        await waitFor('sidebar_run_visible', () => findByDataAttr('data-bulk-job-id', bulkJobId), 10000, 150);

        const bulkJob = await waitFor('bulk_job_completed', async () => {
          const row = await window.appApi.getJob({ jobId: bulkJobId });
          if (!row) return null;
          return ['completed', 'failed', 'canceled'].includes(String(row.status || '')) ? row : null;
        }, 120000, 400);
        if (String(bulkJob.status || '') !== 'completed') {
          throw new Error(String(bulkJob.error || bulkJob.status || 'bulk_query_failed'));
        }

        const result = await waitFor('bulk_result_loaded', async () => {
          const row = await window.appApi.getBulkQueryResult({ jobId: bulkJobId });
          return row && Array.isArray(row.evidence_rows) && row.evidence_rows.length ? row : null;
        }, 20000, 200);

        await waitFor('bulk_result_actions_ready', () => {
          const saveButton = document.getElementById('workspaceSaveResultBtn');
          const copyButton = document.getElementById('workspaceCopyResultBtn');
          return Boolean(
            saveButton &&
              copyButton &&
              !copyButton.disabled &&
              String(saveButton.dataset.bulkSaveResult || '') === bulkJobId
          );
        }, 10000, 200);
        await waitFor('completed_sidebar_run_visible', () => findByDataAttr('data-bulk-job-id', bulkJobId), 10000, 200);
        const citationButton = await waitFor(
          'bulk_citation_button',
          () => document.querySelector('.markdown-citation-btn[data-rag-citation-id="D1"]'),
          10000,
          200
        );
        citationButton.click();
        const citationModal = await waitFor(
          'bulk_citation_modal',
          () => document.getElementById('chatCitationModal'),
          10000,
          200
        );

        const threadLabel = document.getElementById('conversationThreadLabel')?.textContent || '';
        const saveButton = document.getElementById('workspaceSaveResultBtn');
        const copyButton = document.getElementById('workspaceCopyResultBtn');

        return {
          ok: true,
          job_id: bulkJobId,
          evidence: Array.isArray(result.evidence_rows) ? result.evidence_rows.length : 0,
          saved_uri: String(result.saved_result_uri || ''),
          sidebar_label: document.getElementById('workspaceSidebarSectionLabel')?.textContent?.trim() || '',
          new_button: document.getElementById('newThreadBtn')?.textContent?.trim() || '',
          sidebar_run_visible: Boolean(findByDataAttr('data-bulk-job-id', bulkJobId)),
          thread_label: threadLabel,
          selected_count: document.querySelectorAll('[data-bulk-reorder-source]').length,
          answer_ok: String(result?.formatted?.markdown || '').includes('## Answer') && String(result?.formatted?.markdown || '').includes('## Evidence'),
          copy_button_visible: Boolean(copyButton && !copyButton.classList.contains('hidden')),
          copy_button_enabled: Boolean(copyButton && !copyButton.disabled),
          save_button_enabled: Boolean(saveButton && !saveButton.disabled),
          save_button_label: String(saveButton?.textContent || '').trim(),
          save_button_job: String(saveButton?.dataset?.bulkSaveResult || ''),
          citation_button_visible: Boolean(citationButton),
          citation_modal_visible: Boolean(citationModal),
          citation_modal_text: String(citationModal?.textContent || '').slice(0, 400),
          result_query: String(result?.query || ''),
          result_source_layer: String(result?.source_layer || ''),
          result_source_count: Number(result?.stats?.source_count || 0)
        };
      } finally {
        try {
          await window.appApi.deleteDocSource({ kbId: 'default', sourceUri });
        } catch {
          // Best effort cleanup only.
        }
      }
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const docText = [
    '---',
    'title: 테스트법',
    'source: ui-smoke',
    '---',
    '',
    '# 테스트법',
    '',
    '## 제1장 총칙',
    '',
    '##### 제1조 (목적)',
    '',
    '이 법은 테스트용 BulkQuery UI 검증을 목적으로 한다.',
    '',
    '##### 제2조 (정의)',
    '',
    '이 법에서 사용하는 용어의 뜻은 다음과 같다.',
    ''
  ].join('\n');

  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    const result = await client.evaluate(buildExpression(docText));

    assert(result && result.ok === true, 'expected ok result');
    assert(result.sidebar_label === 'KB ANSWERS', 'bulk sidebar label mismatch');
    assert(result.new_button === '+ 새 KB 생성', 'bulk new button mismatch');
    assert(result.evidence === 2, `expected 2 evidence rows got ${result && result.evidence}`);
    assert(result.selected_count === 1, `expected selected_count=1 got ${result && result.selected_count}`);
    assert(result.answer_ok === true, 'answer markdown sections missing');
    assert(result.copy_button_enabled === true, 'copy button should be enabled after result render');
    assert(result.save_button_enabled === false, 'save button should be disabled after automatic save');
    assert(result.save_button_label === '저장됨', 'save button should show saved state');
    assert(result.save_button_job === result.job_id, 'save button should target completed job');
    assert(result.citation_button_visible === true, 'citation button should render in KB generation result');
    assert(result.citation_modal_visible === true, 'citation click should open source popup');
    assert(String(result.citation_modal_text || '').includes('테스트법'), 'citation modal should show source document');
    assert(result.saved_uri.startsWith('wiki:wiki/queries/'), 'result should be saved as a query wiki doc');
    assert(result.result_query === '테스트법의 핵심 내용을 근거와 함께 Wiki 답변 문서로 만들어줘', 'result query mismatch');
    assert(result.result_source_layer === 'all', 'bulk UI should request combined raw/wiki source layer');
    assert(result.result_source_count === 1, 'result source count mismatch');
    assert(result.sidebar_run_visible === true, 'completed bulk run should remain visible in sidebar');

    console.log(JSON.stringify(result));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
