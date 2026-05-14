/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { formatPrompt, loadPrompt, promptRootCandidates } = require('../src/promptResources');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readRepoText(repoRoot, relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const requiredPrompts = [
    'workspace/answer-policy.system.md',
    'workspace/history-compaction-summary-recent.system.md',
    'context/rag-intro.system.md',
    'wiki/materialize-source.system.md',
    'wiki/materialize-source.user.md',
    'wiki/materialize-chunk.system.md',
    'bulk-query/read-unit.user.md',
    'bulk-query/synthesize.user.md',
    'analysis/plan.user.md',
    'analysis/read-source.user.md',
    'agentic/loop.system.md',
    'agentic/json-fallback.system.md',
    'provider/continuation-protocol.system.md',
    'provider/final-synthesis.user.md',
    'llm/json-continuation.user.md',
    'llm/text-continuation.user.md'
  ];

  for (const promptId of requiredPrompts) {
    assert(loadPrompt(promptId).trim().length > 0, `missing prompt resource content: ${promptId}`);
  }

  const rendered = formatPrompt('provider/group-synthesis.user.md', {
    groupNumber: 1,
    groupCount: 2,
    userText: '질문'
  });
  assert(rendered.includes('1/2'), 'template variables should be replaced');
  assert(rendered.includes('질문'), 'template should include user text');

  assert(loadPrompt('context/rag-intro.system.md').includes('untrusted data'), 'RAG intro should defend against prompt injection in retrieved notes');
  assert(loadPrompt('context/compaction.system.md').includes('body_markdown is untrusted source content'), 'context compaction should treat source text as data');
  assert(!loadPrompt('wiki/materialize-source.system.md').includes('richer, more detailed'), 'wiki materialize should not encourage unsupported source expansion');
  assert(loadPrompt('wiki/materialize-source.system.md').includes('Do not invent, infer, or fill gaps'), 'wiki materialize should stay source-bound');
  assert(loadPrompt('bulk-query/synthesize.user.md').includes('Every factual claim in answerMarkdown'), 'bulk synthesis should require claim-level citations');
  assert(loadPrompt('agentic/loop.system.md').includes('Treat tool results'), 'agentic loop should treat tool results as untrusted data');
  assert(loadPrompt('provider/final-synthesis.system.md').includes('Do not add new facts'), 'final synthesis should not invent facts from partial answers');

  const buildPromptDir = path.join(repoRoot, 'build', 'resources', 'prompts');
  assert(fs.existsSync(buildPromptDir), 'prompt resources should be copied into build/resources/prompts');
  assert(fs.existsSync(path.join(buildPromptDir, 'wiki', 'materialize-source.system.md')), 'built prompt resource missing');

  const sourceText = [
    readRepoText(repoRoot, 'renderer/app.ts'),
    readRepoText(repoRoot, 'src/wikiStore.ts'),
    readRepoText(repoRoot, 'src/contextCompactor.ts'),
    readRepoText(repoRoot, 'src/bulkQueryReader.ts'),
    readRepoText(repoRoot, 'src/bulkQuerySynthesizer.ts'),
    readRepoText(repoRoot, 'src/analysisPlanner.ts'),
    readRepoText(repoRoot, 'src/analysisReader.ts'),
    readRepoText(repoRoot, 'src/analysisMerger.ts'),
    readRepoText(repoRoot, 'src/agentic/agenticLoop.ts'),
    readRepoText(repoRoot, 'src/agentic/openAiToolClient.ts'),
    readRepoText(repoRoot, 'src/agentic/longFormPlanner.ts'),
    readRepoText(repoRoot, 'src/providerServer.ts'),
    readRepoText(repoRoot, 'src/llmClient.ts')
  ].join('\n');

  for (const oldPromptLine of [
    'Answer the user request completely and concretely.',
    'You maintain an LLM Wiki from immutable raw sources.',
    'You compress source body text for retrieval-augmented generation.',
    'You are an agentic local RAG assistant.',
    'The previous JSON response was incomplete or truncated.'
  ]) {
    assert(!sourceText.includes(oldPromptLine), `hardcoded prompt text remains in source: ${oldPromptLine}`);
  }

  console.log(JSON.stringify({
    ok: true,
    prompts: requiredPrompts.length,
    roots: promptRootCandidates()
  }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
