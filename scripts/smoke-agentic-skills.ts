/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  listSkills,
  listManageableSkills,
  readSkillContent,
  saveUserSkill,
  importSkillFolder,
  deleteUserSkill,
  setBuiltinSkillEnabled,
  readSkillState
} = require('../src/agentic/skillStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function expectThrows(fn, code) {
  try {
    fn();
  } catch (err) {
    assert(String(err?.message || err).includes(code), `expected ${code}, got ${err?.message || err}`);
    return;
  }
  throw new Error(`expected throw: ${code}`);
}

function writeSkill(dir, content) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-skills-'));
  const manageable = listManageableSkills(dataRoot);
  const builtins = manageable.filter((skill) => skill.origin === 'builtin');
  assert(builtins.length >= 80, `expected bundled skills, got ${builtins.length}`);
  assert(!manageable.some((skill) => skill.name.includes('mcp')), 'MCP skills should be excluded');
  assert(builtins.some((skill) => skill.name === 'systematic-debugging'), 'systematic-debugging builtin missing');

  const builtin = readSkillContent({
    dataRoot,
    name: 'systematic-debugging',
    origin: 'builtin',
    includeExternal: false
  });
  assert(String(builtin.content || '').toLowerCase().includes('debugging'), 'builtin skill content missing');

  setBuiltinSkillEnabled(dataRoot, 'systematic-debugging', false);
  assert(readSkillState(dataRoot).disabledBuiltins.includes('systematic-debugging'), 'disabled builtin should persist');
  assert(
    !listSkills({ dataRoot, includeExternal: false }).some((skill) => skill.name === 'systematic-debugging' && skill.origin === 'builtin'),
    'disabled builtin should be hidden from effective runtime list'
  );
  setBuiltinSkillEnabled(dataRoot, 'systematic-debugging', true);
  assert(!readSkillState(dataRoot).disabledBuiltins.includes('systematic-debugging'), 'enabled builtin should be removed from disabled list');

  const custom = saveUserSkill(dataRoot, {
    name: 'custom-skill',
    overwrite: false,
    content: [
      '---',
      'description: Custom smoke skill.',
      '---',
      '',
      '# Custom Skill',
      '',
      'Use this for smoke testing.'
    ].join('\n')
  });
  assert(custom.origin === 'user', 'custom skill should be user origin');
  expectThrows(() => saveUserSkill(dataRoot, { name: 'custom-skill', content: '# Again' }), 'skill_exists');
  saveUserSkill(dataRoot, { name: 'custom-skill', overwrite: true, content: '# Custom Skill\n\nUpdated.' });
  assert(readSkillContent({ dataRoot, name: 'custom-skill', origin: 'user' }).content.includes('Updated'), 'custom skill should update');

  const sourceDir = path.join(dataRoot, 'source-import-skill');
  writeSkill(sourceDir, '# Source Import Skill\n\nImported body.');
  fs.mkdirSync(path.join(sourceDir, 'references'), { recursive: true });
  fs.writeFileSync(path.join(sourceDir, 'references', 'guide.md'), 'guide text', 'utf8');
  const imported = importSkillFolder(dataRoot, { sourceDir, overwrite: false });
  assert(imported.name === 'source-import-skill', 'imported skill name mismatch');
  const importedRef = readSkillContent({
    dataRoot,
    name: 'source-import-skill',
    origin: 'user',
    relativePath: 'references/guide.md'
  });
  assert(importedRef.content === 'guide text', 'imported reference should be readable');
  expectThrows(() => readSkillContent({ dataRoot, name: 'source-import-skill', origin: 'user', relativePath: '../x' }), 'invalid_skill_relative_path');

  saveUserSkill(dataRoot, { name: 'systematic-debugging', overwrite: true, content: '# User Override\n\nOverride.' });
  const effective = listSkills({ dataRoot, includeExternal: false }).find((skill) => skill.name === 'systematic-debugging');
  assert(effective?.origin === 'user', 'user skill should override builtin skill');

  deleteUserSkill(dataRoot, 'custom-skill');
  assert(!listManageableSkills(dataRoot).some((skill) => skill.name === 'custom-skill'), 'deleted skill should disappear');

  console.log(JSON.stringify({ ok: true, builtins: builtins.length, manageable: manageable.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
