const path = require('node:path');
const esbuild = require('esbuild');

function buildExecutionLogViewExpression() {
  const bundle = esbuild.buildSync({
    absWorkingDir: path.resolve(__dirname, '..', '..', '..'),
    entryPoints: ['renderer/features/agentic/execution-log-view.ts'],
    bundle: true, format: 'cjs', platform: 'browser', write: false
  }).outputFiles[0].text;
  return `(async () => {
    const waitFor = async predicate => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error('log_view_wait_timeout:' + String(predicate));
    };
    window.__agenticSmokeRender.renderRun({ runId: 'log-tab-fixture', status: 'completed',
      events: [{ type: 'tool_result', step: 1, tool: 'terminal', output: { ok: true } }] });
    const tabLabel = document.getElementById('agenticCenterTab-logs').textContent.trim();
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99999;background:white';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    const moduleExports = (() => { const document = doc; const module = { exports: {} }; ${bundle}; return module.exports; })();
    const state = { agenticCenterView: 'logs' };
    const run = { runId: 'log-fixture', status: 'running' };
    const rows = [1, 2, 3].map(seq => ({ seq, recordId: 'tool-' + seq, kind: 'tool', title: 'terminal ' + seq,
      status: seq === 3 ? 'completed' : 'running', startedAt: '2026-11-13T00:00:00Z', completedAt: '', request: { command: 'fixture' }, response: null }));
    let reads = 0;
    let readError = false;
    const view = moduleExports.createAgenticExecutionLogView({ state,
      esc: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;'), escAttr: value => String(value),
      getAppApi: () => ({ getAgenticExecutionLog: async payload => {
        reads++;
        if (readError) throw new Error('fixture connection unavailable');
        if (payload.recordId) return { record: structuredClone(rows.find(row => row.recordId === payload.recordId)) };
        const after = payload.after || 0;
        return { records: structuredClone(rows.slice(after, after + 2)), nextCursor: after + 2 < rows.length ? after + 2 : null };
      } })
    });
    doc.body.innerHTML = '<div class="agentic-command-log-scroll">' + view.renderShell(run) + '</div>';
    const statuses = () => [...doc.querySelectorAll('.agentic-record-state')].map(node => node.textContent);
    const count = () => doc.querySelector('[data-agentic-log-status]').textContent;
    const idle = () => !doc.querySelector('[data-agentic-log-refresh]').disabled;
    try {
      view.sync(run);
      await waitFor(() => idle() && statuses().length === 2);
      const initial = { statuses: statuses(), count: count() };
      state.agenticCenterView = 'conversation'; view.sync(run);
      run.status = 'completed'; view.sync(run);
      rows[1].status = 'completed'; rows[1].completedAt = '2026-11-13T00:01:00Z'; rows[1].response = { ok: true };
      const readsBeforeReopen = reads;
      state.agenticCenterView = 'logs'; view.sync(run);
      await new Promise(resolve => setTimeout(resolve, 80));
      await waitFor(idle);
      const reopened = { statuses: statuses(), reads: reads - readsBeforeReopen, rawStatus: rows[0].status };
      readError = true; doc.querySelector('[data-agentic-log-refresh]').click();
      await waitFor(idle);
      const disconnected = { statuses: statuses(), message: count() };
      readError = false; doc.querySelector('[data-agentic-log-refresh]').click();
      await waitFor(idle);
      const reconnected = statuses();
      doc.querySelector('[data-agentic-log-more]').click();
      await waitFor(() => idle() && statuses().length === 3);
      const paged = count();
      const first = doc.querySelector('details'); first.open = true;
      await waitFor(() => first.querySelector('[data-agentic-record-body]').dataset.version);
      rows[0].status = 'failed'; rows[0].completedAt = '2026-11-13T00:02:00Z'; rows[0].response = { exitCode: 7, stderr: 'native result arrived' };
      doc.querySelector('[data-agentic-log-refresh]').click();
      await waitFor(() => idle() && first.textContent.includes('native result arrived'));
      const filter = doc.querySelector('[data-agentic-failures-only]');
      filter.click();
      if (first.hidden || doc.querySelectorAll('details:not([hidden])').length !== 1) throw new Error('failure filter');
      filter.click();
      if (doc.querySelectorAll('details:not([hidden])').length !== 3 || !first.open) throw new Error('filter reset');
      const late = { statuses: statuses(), text: first.textContent, count: count() };
      return { tabLabel, initial, reopened, disconnected, reconnected, paged, late };
    } finally {
      state.agenticCenterView = 'conversation'; view.sync(run); frame.remove();
    }
  })()`;
}

module.exports = { buildExecutionLogViewExpression };
