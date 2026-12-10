const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readExecutionLog, writeExecutionRecord } = require('../src/agentic/executionLog');
const { createCodexEventProjection } = require('../src/agentic/codexEvents');
const { recordToolExecutionEvent } = require('../src/agentic/executionLog');
const { compactAgenticEventsForStorage } = require('../src/agentic/sessionDb');
const { completionForRun } = require('../src/agentic/completionStatus');
const { loadRendererModule } = require('./renderer-module-runtime');

const longText = '한글 원문과 줄바꿈\n'.repeat(16000) + 'FULL_CONTENT_END';
const packet = (delta, finishReason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
const response = (text) => new Response(packet({ content: text, reasoning_content: '모델 추론 원문' }) + packet({}, 'stop') + 'data: [DONE]\n\n', {
  headers: { 'Content-Type': 'text/event-stream' }
});

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-full-log-'));
  try {
    writeExecutionRecord(dataRoot, { runId: 'historical-run', recordId: 'historical-model', kind: 'model', step: 1,
      title: 'Historical model', status: 'completed', startedAt: new Date().toISOString(),
      request: { messages: [{ role: 'system', content: 'Historical system instructions' }, { role: 'user', content: longText }] },
      response: { content: longText } });
    const detail = readExecutionLog(dataRoot, 'historical-run', { recordId: 'historical-model' }).record;
    const events = [];
    const projection = createCodexEventProjection((event) => {
      events.push(event);
      recordToolExecutionEvent({ dataRoot, runId: 'tool-run', workspaceId: 'workspace-a' }, event);
    });
    projection.accept('item/started', { item: { id: 'command-1', type: 'commandExecution', command: 'inspect fixture', cwd: '/workspace' } });
    projection.accept('item/completed', { item: { id: 'command-1', type: 'commandExecution', command: 'inspect fixture', status: 'completed', aggregatedOutput: longText, exitCode: 0 } });
    const toolRows = readExecutionLog(dataRoot, 'tool-run').records;
    assert.equal(toolRows.length, 1, 'start and completion share one native tool record');
    assert.match(toolRows[0].title, /inspect fixture/);
    const tool = readExecutionLog(dataRoot, 'tool-run', { recordId: toolRows[0].recordId }).record;
    assert.equal(tool.request.command, 'inspect fixture');
    assert.equal(tool.response.stdout, longText);
    compactAgenticEventsForStorage(events);
    assert.equal(readExecutionLog(dataRoot, 'tool-run', { recordId: tool.recordId }).record.response.stdout, longText);
    assert.equal(readExecutionLog(dataRoot, 'tool-run', { recordId: tool.recordId, workspaceId: 'another-workspace' }).record, null);

    for (let i = 0; i < 405; i++) writeExecutionRecord(dataRoot, {
      runId: 'many-records', recordId: `record-${i}`, kind: 'model', step: i, title: '모델',
      status: 'completed', startedAt: new Date().toISOString(), request: { index: i }, response: { index: i }
    });
    const ids = [];
    let after = 0;
    do {
      const page = readExecutionLog(dataRoot, 'many-records', { after, limit: 200 });
      ids.push(...page.records.map((row) => row.recordId));
      after = page.nextCursor;
    } while (after != null);
    assert.equal(ids.length, 405, 'all middle records must be reachable across pages');
    assert.equal(new Set(ids).size, 405);

    const newShell = () => {
      const nodes = new Map();
      return { querySelector(selector) {
        if (!nodes.has(selector)) nodes.set(selector, { addEventListener() {} });
        return nodes.get(selector);
      } };
    };
    let shell = newShell();
    const document = { querySelector: selector => selector === '[data-agentic-full-log]' ? shell : null };
    const { renderExecutionRecord, createAgenticExecutionLogView } = loadRendererModule(
      path.resolve(__dirname, '..', '..'), 'renderer/features/agentic/execution-log-view.ts', { document });
    const state = { agenticCenterView: 'logs' };
    const view = createAgenticExecutionLogView({ state, getAppApi: () => ({ getAgenticExecutionLog: () => ({ records: [], nextCursor: null }) }) });
    const run = { runId: 'text-only', status: 'completed', completionEvidence: { engine: 'codex' } };
    const message = () => shell.querySelector('[data-agentic-log-status]').textContent;
    const sync = (record, activity = []) => view.sync(record, null, activity, completionForRun(record));
    sync(run);
    await Promise.resolve();
    assert.ok(message().includes('도구 호출') && message().includes('대화 탭') && !message().includes('이 기능 적용 전'), message());
    state.agenticCenterView = 'conversation';
    sync(run);
    state.agenticCenterView = 'logs';
    sync(run);
    await Promise.resolve();
    assert.ok(message().includes('Codex') && !message().includes('이 기능 적용 전'), message());
    sync(run, [{ kind: 'tool' }]);
    await Promise.resolve();
    assert.ok(message().includes('런타임 기록') && !message().includes('이 기능 적용 전'), message());
    shell = newShell();
    sync({ runId: 'continued-turn', status: 'completed', agenticEvents: [{ type: 'done', output: { engine: 'codex' } }] });
    await Promise.resolve();
    assert.ok(message().includes('대화 탭') && !message().includes('이 기능 적용 전'), message());
    shell = newShell();
    sync({ runId: 'legacy-empty', status: 'completed' });
    await Promise.resolve();
    assert.ok(message().includes('이 기능 적용 전'), message());
    const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const html = renderExecutionRecord(detail, esc);
    assert(html.includes('시스템 지침') && html.includes('사용자'));
    assert(html.includes(longText) && html.includes('FULL_CONTENT_END'));
    const toolHtml = renderExecutionRecord({ kind: 'tool', request: { command: '<script>alert(1)</script>' }, response: { stdout: '끝까지\n표시', exitCode: 0 } }, esc);
    assert(toolHtml.includes('명령') && toolHtml.includes('표준 출력'));
    assert(!toolHtml.includes('<script>') && toolHtml.includes('&lt;script&gt;'));
    console.log('SMOKE PASS: historical exchanges, native Codex tool records, persistence, scope, pagination and readable rendering');
  } finally {
    if (path.dirname(path.resolve(dataRoot)) === path.resolve(os.tmpdir())) fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
