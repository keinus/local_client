import assert from 'node:assert/strict';

const { createAgenticRunService } = require('../src/agentic/agenticRunService');

async function main() {
  const calls = [];
  const service = createAgenticRunService({
    codexService: { execute: async (options) => {
      calls.push(options);
      options.onEvent?.({
        type: 'tool_result',
        tool: 'write_file',
        output: { approval_required: true }
      });
      return {
        finalText: '    Approval is required.\n',
        finishReason: 'stop',
        events: [{
          type: 'tool_result',
          tool: 'write_file',
          output: { approval_required: true }
        }],
        messages: []
      };
    } }
  });
  const seenEvents = [];
  const result = await service.execute({
    runtime: { baseUrl: 'http://upstream.test', model: 'test-model' },
    onEvent: (event) => seenEvents.push(event)
  });

  assert.equal(calls.length, 1);
  assert.equal(result.status, 'waiting_approval');
  assert.equal(result.finalText, '    Approval is required.\n', 'Agentic result projection must preserve Markdown indentation and final newline');
  assert.equal(result.stats.approval_required_count, 1);
  assert.equal(seenEvents.length, 1);
  console.log(JSON.stringify({ ok: true }));
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
