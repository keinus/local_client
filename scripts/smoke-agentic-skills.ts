/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  listSkills,
  resourceSkillRootCandidates,
  listManageableSkills,
  readSkillContent,
  saveUserSkill,
  importSkillFolder,
  deleteUserSkill,
  setBuiltinSkillEnabled,
  readSkillState
} = require('../src/agentic/skillStore');
const {
  skillPackDir,
  listSkillPacks,
  listSkillPackSkillRoots
} = require('../src/agentic/skillPackStore');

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
  const repoRoot = path.join(__dirname, '..', '..');
  const builtinRoots = new Set([
    path.resolve(repoRoot, 'resources', 'skills'),
    path.resolve(repoRoot, 'build', 'resources', 'skills')
  ]);
  assert(builtinRoots.has(path.resolve(resourceSkillRootCandidates()[0] || '')), 'bundled skill resources must take precedence over external resourcesPath files');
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

  const superpowersDir = skillPackDir(dataRoot, 'superpowers');
  fs.mkdirSync(path.join(superpowersDir, '.codex-plugin'), { recursive: true });
  fs.writeFileSync(path.join(superpowersDir, '.codex-plugin', 'plugin.json'), JSON.stringify({
    name: 'superpowers',
    version: '6.0.3',
    description: 'Superpowers smoke pack.',
    skills: './skills/'
  }, null, 2), 'utf8');
  writeSkill(path.join(superpowersDir, 'skills', 'using-superpowers'), [
    '---',
    'description: Bootstrap Superpowers smoke skill.',
    '---',
    '',
    '# Using Superpowers',
    '',
    'Use the Superpowers bootstrap workflow.'
  ].join('\n'));
  writeSkill(path.join(superpowersDir, 'skills', 'test-driven-development'), '# Test Driven Development\n\nPack skill.');
  const packs = listSkillPacks(dataRoot);
  const superpowers = packs.find((pack) => pack.id === 'superpowers');
  assert(superpowers?.installed === true, 'Superpowers pack should be installed from disk');
  assert(superpowers.skillCount >= 2, 'Superpowers pack should count skill files');
  assert(listSkillPackSkillRoots(dataRoot).some((row) => row.packId === 'superpowers'), 'Superpowers skill root should be exposed');
  const packSkill = listSkills({ dataRoot, includeExternal: false }).find((skill) => skill.name === 'using-superpowers');
  assert(packSkill?.origin === 'pack' && packSkill.packId === 'superpowers', 'Superpowers skill should appear with pack origin');
  const packSkillContent = readSkillContent({ dataRoot, name: 'using-superpowers', origin: 'pack' });
  assert(packSkillContent.content.includes('Superpowers bootstrap workflow'), 'pack skill content should be readable');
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
