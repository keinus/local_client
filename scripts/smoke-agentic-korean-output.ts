/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildAgenticSystemPrompt } = require('../src/agentic/promptBuilder');
const { classifyAgenticResponseFailure, recoveryInstruction } = require('../src/agentic/runtime/responseRecovery');

const rootDir = path.resolve(__dirname, '..', '..');

function read(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function assertKoreanPolicy(label, value) {
  const text = String(value || '');
  assert(/한국어/.test(text), `${label} should mention Korean output`);
  assert(/질문/.test(text), `${label} should require Korean questions`);
  assert(/최종 답변|final/.test(text), `${label} should cover final answers`);
}

function main() {
  const promptFiles = [
    'resources/prompts/agentic/loop.system.md',
    'resources/prompts/agentic/json-fallback.system.md',
    'resources/prompts/agentic/long-form-plan.system.md',
    'resources/prompts/agentic/long-form-plan.user.md',
    'resources/prompts/agentic/step-limit.user.md',
    'resources/prompts/agentic/fallback-tool-result.user.md'
  ];
  for (const relPath of promptFiles) {
    assertKoreanPolicy(relPath, read(relPath));
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-korean-output-'));
  const built = buildAgenticSystemPrompt({
    dataRoot: tmpRoot,
    toolNames: ['terminal', 'clarify', 'read_file'],
    workspaceContext: {
      workspaceId: 'workspace-ko',
      workspaceRoot: tmpRoot,
      policy: {}
    },
    sessionId: 'session-ko',
    model: 'test-model',
    now: '2026-06-05T00:00:00.000Z'
  });
  assertKoreanPolicy('buildAgenticSystemPrompt', built.systemPrompt);
  assert(/도구 이름/.test(built.systemPrompt), 'system prompt should preserve technical identifiers while requiring Korean prose');
  assert(/추가 정보/.test(built.systemPrompt), 'system prompt should ask clarifying questions in Korean');

  assertKoreanPolicy('recoveryInstruction(truncation)', recoveryInstruction('truncation'));
  assertKoreanPolicy('recoveryInstruction(empty_response)', recoveryInstruction('empty_response'));

  const reasoningOnlyLength = classifyAgenticResponseFailure({
    finishReason: 'length',
    content: '',
    toolCalls: [],
    reasoning: 'output budget was consumed by hidden reasoning'
  });
  assert(reasoningOnlyLength.reason === 'empty_response', 'reasoning-only length response should not be classified as visible truncation');
  assert(reasoningOnlyLength.reasoningOnly === true, 'reasoning-only length response should activate reasoning fallback');

  console.log(JSON.stringify({ ok: true, promptFiles: promptFiles.length }));
}

main();
