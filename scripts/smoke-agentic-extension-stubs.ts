/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-extension-stubs-'));
  initWiki(dataRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'extension-stubs',
    toolsets: ['cronjob', 'kanban']
  });
  const names = registry.names();
  for (const name of ['cronjob', 'kanban_show', 'kanban_list', 'kanban_create', 'kanban_complete', 'kanban_block']) {
    assert(names.includes(name), `${name} should be registered`);
  }
  const cron = await registry.execute('cronjob', { action: 'list' });
  assert(Array.isArray(cron.jobs), 'cronjob list should return jobs list');
  const create = await registry.execute('cronjob', { action: 'create', schedule: '* * * * *', prompt: 'ping' });
  assert(create.ok === true && create.job?.id, 'cronjob create should persist a job');
  const kanban = await registry.execute('kanban_list', {});
  assert(Array.isArray(kanban.tasks), 'kanban_list should return tasks list');
  const task = await registry.execute('kanban_create', { title: 'Smoke task' });
  assert(task.ok === true && task.task?.id, 'kanban_create should persist a task');

  console.log(JSON.stringify({ ok: true, tools: names.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
