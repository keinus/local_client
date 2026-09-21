const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseSkillMetadata } = require('../src/agentic/skillMetadata');
const { listSkills, readSkillContent, saveUserSkill } = require('../src/agentic/skillStore');
const { searchSkills } = require('../src/agentic/skillSearch');
const { skillPackDir } = require('../src/agentic/skillPackStore');
const { createSkillsTools } = require('../src/agentic/tools/skillsTool');
const { buildAgenticSystemPrompt } = require('../src/agentic/promptBuilder');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { recordSkillObservation, skillRefreshContext } = require('../src/agentic/runtime/skillEvidence');
const { maybePersistToolResult } = require('../src/agentic/toolOutput');

function writeSkill(dir, content) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), content);
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-skill-selection-'));
  try {
    const dataRoot = path.join(root, 'data');
    const workspaceRoot = path.join(root, 'workspace');
    fs.mkdirSync(workspaceRoot);
    const header = (description) => `---\nname: metadata-test\ndescription: ${description}\n---\n# Fixture\ndescription: BODY_SENTINEL`;
    const folded = parseSkillMetadata('\uFEFF' + header('>\n  Retry transient errors\n  with a bounded delay.').replace(/\n/g, '\r\n'));
    assert.equal(folded.fields.description.trim(), 'Retry transient errors with a bounded delay.');
    assert.equal(parseSkillMetadata(header('|-\n  First line\n  Second line')).fields.description, 'First line\nSecond line');
    assert.equal(parseSkillMetadata(header('"quoted: value # literal" # comment')).fields.description, 'quoted: value # literal');
    assert.equal(parseSkillMetadata(header('Simple value # comment')).fields.description, 'Simple value');
    assert.equal(parseSkillMetadata('# Prose\ndescription: BODY_SENTINEL').fields.description, undefined);
    assert.equal(parseSkillMetadata('---\nname: sample\n---\ndescription: BODY_SENTINEL').fields.description, undefined);
    assert(parseSkillMetadata(header('[broken')).warnings.includes('skill_frontmatter_invalid_yaml'));
    assert(parseSkillMetadata(header('true')).warnings.includes('skill_description_frontmatter_missing'));

    const longBody = header('>\n  Rare frobnicator migration\n  preserves legacy identifiers.') + '\n' + '한글 본문.\n'.repeat(6000);
    const skillDir = path.join(workspaceRoot, '.agentic', 'skills', 'metadata-test');
    writeSkill(skillDir, longBody);
    fs.writeFileSync(path.join(skillDir, 'testing-notes.md'), '# Test strategy');
    fs.mkdirSync(path.join(skillDir, 'references'));
    fs.writeFileSync(path.join(skillDir, 'references', 'guide.md'), '# Selected reference');
    fs.mkdirSync(path.join(skillDir, 'scripts'));
    fs.writeFileSync(path.join(skillDir, 'scripts', 'check.cjs'), 'process.exitCode = 0;');
    fs.mkdirSync(path.join(root, 'outside'));
    fs.writeFileSync(path.join(root, 'outside', 'private.md'), 'outside resource');
    fs.symlinkSync(path.join(root, 'outside'), path.join(skillDir, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');

    const tools = createSkillsTools({ dataRoot, workspaceRoot });
    const found = await tools.skills_list.execute({ query: 'frobnicator migration' });
    assert.equal(found.skills[0].name, 'metadata-test');
    assert.equal(found.skills[0].description, 'Rare frobnicator migration preserves legacy identifiers.');
    assert.equal(found.skills[0].selectionSource.kind, 'skill-description');
    const first = await tools.skill_view.execute({ name: 'metadata-test', maxChars: 20000 });
    assert(first.resources.includes('testing-notes.md') && first.resources.includes('references/guide.md') && first.resources.includes('scripts/check.cjs'));
    assert(!first.resources.some((file) => file.includes('linked')));
    await assert.rejects(tools.skill_view.execute({ name: 'metadata-test', relativePath: 'linked/private.md' }), /skill_path_escape/);
    assert.equal(maybePersistToolResult(dataRoot, 'skill_view', first, { persistOverBytes: 1000 }).content, first.content, 'a delivered skill page must not become a stored preview');
    const reference = await tools.skill_view.execute({ name: 'metadata-test', relativePath: 'references/guide.md' });
    assert.equal(reference.path, path.join(skillDir, 'references', 'guide.md'));

    const installedPackDir = path.join(skillPackDir(dataRoot, 'superpowers'), 'skills', 'systematic-debugging');
    const upstreamBody = '---\ndescription: Upstream debug procedure for bugs\n---\n# Debug\nOriginal upstream workflow.';
    writeSkill(installedPackDir, upstreamBody);
    const candidates = await tools.skills_list.execute({ query: '디버깅 오류 원인' });
    assert.equal(candidates.skills[0].name, 'systematic-debugging');
    assert.equal(candidates.skills[0].description, 'Upstream debug procedure for bugs');
    assert(candidates.skills[0].selectionDescription.includes('단순 문구'));
    assert.equal(candidates.skills[0].selectionSource.kind, 'app-profile');
    assert.equal(readSkillContent({ dataRoot, name: 'systematic-debugging' }).content, upstreamBody);
    saveUserSkill(dataRoot, { name: 'systematic-debugging', content: header('Custom log parser for my project') });
    const override = searchSkills(listSkills({ dataRoot }), 'systematic-debugging')[0];
    assert.equal(override.selectionSource.kind, 'skill-description', 'host profiles must respect user overrides');
    assert.equal(override.selectionDescription, 'Custom log parser for my project');

    const options = { dataRoot, workspaceContext: { workspaceRoot, workspaceId: 'skills-smoke',
      policy: { readRoots: [workspaceRoot], writeMode: 'allow', executeMode: 'allow' } },
      toolsets: ['private_agent'], agenticConfig: { skills: { bootstrapSkillNames: ['using-superpowers'] } } };
    const runtime = new PrivateAgentRuntime(options);
    runtime.registry = createAgenticToolRegistry({ ...options, todoStore: runtime.todoStore });
    runtime.toolSpecs = runtime.registry.toolSpecs();
    runtime.toolNames = runtime.toolSpecs.map((tool) => tool.function.name);
    runtime.messages = [{ role: 'user', content: '7 곱하기 8의 답만 숫자로' }];
    runtime.systemMessage = { role: 'system', content: buildAgenticSystemPrompt({ ...options, toolNames: runtime.toolNames, query: '7 곱하기 8의 답만 숫자로' }).systemPrompt };
    runtime.emitSessionPrelude({ ...options, messages: runtime.messages });
    assert.equal(runtime.workLedger.skillCandidates.candidates.length, 0);
    assert.equal(runtime.workLedger.skillReads.length, 0);
    assert(runtime.systemMessage.content.includes('단순 질의는 바로 처리'));
    assert.equal(runtime.actionFinalizationRecoveryInstruction('56'), '', 'a direct answer must never require a skill call');

    let sequence = 0;
    const run = (name, args) => runtime.executeToolCalls([{ id: `skill-${++sequence}`, name, arguments: args }], sequence, 'native');
    await run('skill_view', { name: 'metadata-test', maxChars: 1000 });
    assert.equal(runtime.workLedger.skillReads[0].status, 'page_delivered');
    await run('skill_view', { name: 'metadata-test', offset: 2000, maxChars: 60000 });
    assert.equal(runtime.workLedger.skillReads[0].nextOffset, 1000, 'last page does not prove missing middle pages were delivered');
    await run('skill_view', { name: 'metadata-test', offset: 1000, maxChars: 1000 });
    assert.equal(runtime.workLedger.skillReads[0].status, 'body_delivered');
    assert.equal(runtime.workLedger.skillReads[0].deliveredChars, longBody.length);
    await run('skill_view', { name: 'metadata-test', relativePath: 'references/guide.md' });
    assert.equal(runtime.workLedger.skillReads[1].status, 'reference_delivered');
    assert(runtime.events.some((event) => event.type === 'skill_observation' && event.output.status === 'body_delivered'));
    const restored = new PrivateAgentRuntime(options);
    restored.restoreContinuationState(runtime.continuationStateSnapshot());
    assert.deepEqual(restored.workLedger.skillReads, runtime.workLedger.skillReads);
    assert(restored.formatWorkStateForInjection().includes('procedure completion unknown'));
    assert(restored.formatWorkStateForInjection().includes('references/guide.md'));

    fs.appendFileSync(path.join(skillDir, 'SKILL.md'), '\nChanged version');
    await run('skill_view', { name: 'metadata-test', offset: 0, maxChars: 1000 });
    const changed = runtime.workLedger.skillReads.find((row) => row.relativePath === 'SKILL.md');
    assert.equal(changed.status, 'page_delivered', 'coverage must reset when the document changes');
    assert.equal(changed.deliveredChars, 1000);
    assert.equal(recordSkillObservation(runtime.workLedger, { name: 'skill_view' }, { ...first, ok: false }), null);

    fs.writeFileSync(path.join(workspaceRoot, 'test.cjs'), "require('node:assert/strict').equal(1, 2);\n");
    const before = runtime.events.filter((event) => event.type === 'skill_candidates').length;
    await run('terminal', { command: 'node test.cjs' });
    assert.equal(runtime.events.filter((event) => event.type === 'skill_candidates').length, before + 1);
    assert.equal(runtime.workLedger.skillCandidates.reason, 'execution_failure');
    assert(runtime.workLedger.skillCandidates.candidates.some((row) => row.name === 'systematic-debugging'));
    const readsBefore = runtime.workLedger.skillReads.length;
    await run('terminal', { command: 'node test.cjs' });
    assert.equal(runtime.events.filter((event) => event.type === 'skill_candidates').length, before + 1, 'repeated failures must not refresh the same catalog repeatedly');
    assert.equal(runtime.workLedger.skillReads.length, readsBefore, 'candidate refresh must not auto-load a skill');
    await run('todo', { action: 'set', items: [{ id: 'plan', content: '여러 모듈 구현 계획 작성', status: 'in_progress' }] });
    assert.equal(runtime.workLedger.skillCandidates.reason, 'active_task_changed');
    assert(runtime.workLedger.skillCandidates.candidates.some((row) => row.name === 'writing-plans'));
    const phaseCandidates = runtime.events.filter((event) => event.type === 'skill_candidates').length;
    await run('todo', { action: 'list' });
    assert.equal(runtime.events.filter((event) => event.type === 'skill_candidates').length, phaseCandidates);
    assert.equal(runtime.workLedger.skillReads.length, readsBefore);
    const phase = skillRefreshContext({}, { name: 'todo' }, { todos: [{ id: 'plan', content: '여러 모듈 구현 계획 작성', status: 'in_progress' }] }, '요구 사항 검토');
    assert.equal(phase.reason, 'active_task_changed');
    assert(phase.query.startsWith('여러 모듈'));
    assert.equal(skillRefreshContext({}, { name: 'terminal' }, { exitCode: 1, approval_required: true }, 'test'), null);
    assert.equal(skillRefreshContext({}, { name: 'terminal' }, { executionEvidence: { verification: { completed: true, exitCode: null } } }, 'test'), null);

    const noRemoteIo = async () => { throw new Error('remote_io_not_expected_for_installed_skills'); };
    const remoteBackend = { kind: 'ssh', workspaceId: 'remote-skills', root: '/remote/project',
      ensureReady: noRemoteIo, readdir: noRemoteIo, lstat: noRemoteIo, readFile: noRemoteIo,
      writeFileAtomic: noRemoteIo, search: noRemoteIo, exec: noRemoteIo };
    const sshRegistry = createAgenticToolRegistry({ ...options, workspaceContext: { kind: 'ssh', workspaceRoot: '/remote/project', backend: remoteBackend } });
    assert(sshRegistry.toolSpecs().some((tool) => tool.function.name === 'skill_view'));
    assert(!sshRegistry.toolSpecs().some((tool) => tool.function.name === 'skill_manage'));
    const remoteRead = await sshRegistry.execute('skill_view', { name: 'systematic-debugging' });
    assert(remoteRead.content.includes('Custom log parser'), 'SSH must read installed app skills locally');
    console.log(JSON.stringify({ ok: true, parserFormats: 8, coverage: 'paged, reference, changed version, continuation', optionalSelection: true, ssh: true }));
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert(path.basename(root).startsWith('agentic-skill-selection-'));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
