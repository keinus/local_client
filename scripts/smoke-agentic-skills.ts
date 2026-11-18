/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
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
  listSkillPackSkillRoots,
  installSuperpowersSkillPack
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

function testGit(args, cwd, allowFailure = false) {
  const result = spawnSync('git', [
    '-c', 'user.name=Skills Smoke',
    '-c', 'user.email=skills-smoke@example.test',
    '-c', 'commit.gpgSign=false',
    ...args
  ], { cwd, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  if (!allowFailure) {
    assert(result.status === 0 && !result.error, `git ${args.join(' ')} failed: ${result.error?.message || result.stderr}`);
  }
  return result;
}

function testSkillPackUpdates() {
  const tempBase = path.resolve(os.tmpdir());
  const tempRoot = fs.mkdtempSync(path.join(tempBase, 'agentic-skill-pack-git-'));
  try {
    const source = path.join(tempRoot, 'source');
    const dataRoot = path.join(tempRoot, 'data');
    const freshDataRoot = path.join(tempRoot, 'fresh-data');
    fs.mkdirSync(source);
    testGit(['init', '--initial-branch=main'], source);
    const commitSkill = (body) => {
      writeSkill(path.join(source, 'skills', 'using-superpowers'), body);
      testGit(['add', '.'], source);
      testGit(['commit', '-m', 'Update smoke skill'], source);
      return testGit(['rev-parse', 'HEAD'], source).stdout.trim();
    };
    commitSkill('# Using Superpowers\n\nInitial version.\n');
    // A file URL is required: plain local paths make Git ignore clone --depth.
    const options = { repository: pathToFileURL(source).href };
    const initial = installSuperpowersSkillPack(dataRoot, options);
    installSuperpowersSkillPack(freshDataRoot, options);
    const target = initial.pack.path;
    assert(initial.ok && !initial.updated && initial.pack.installed, 'initial Git skill pack install should succeed');
    assert(testGit(['rev-parse', '--is-shallow-repository'], target).stdout.trim() === 'true', 'fixture must start with a shallow install');

    commitSkill('# Using Superpowers\n\nIntermediate version.\n');
    const updatedBody = '# Using Superpowers\n\nUpdated version.\n';
    const updatedHead = commitSkill(updatedBody);
    // Recreate the disconnected shallow tips left behind by the old updater.
    testGit(['fetch', '--depth', '1', 'origin', 'main'], target);
    assert(testGit(['merge-base', 'HEAD', 'origin/main'], target, true).status === 1, 'legacy fetch should leave no visible common ancestor');
    const updated = installSuperpowersSkillPack(dataRoot, options);
    assert(updated.ok && updated.updated, 'previously failed shallow update should recover');
    assert(testGit(['rev-parse', 'HEAD'], target).stdout.trim() === updatedHead, 'recovered install should reach the remote tip');
    const targetSkill = path.join(target, 'skills', 'using-superpowers', 'SKILL.md');
    assert(fs.readFileSync(targetSkill, 'utf8').replace(/\r\n/g, '\n') === updatedBody, 'recovered install should expose updated skill content');
    assert(testGit(['rev-parse', '--is-shallow-repository'], target).stdout.trim() === 'false', 'recovery should restore the missing history');

    const fresh = installSuperpowersSkillPack(freshDataRoot, options);
    assert(fresh.ok && fresh.updated, 'first update of a fresh shallow install should succeed');
    assert(testGit(['rev-parse', 'HEAD'], fresh.pack.path).stdout.trim() === updatedHead, 'fresh install update should reach the remote tip');

    const nextHead = commitSkill('# Using Superpowers\n\nNext version.\n');
    assert(installSuperpowersSkillPack(dataRoot, options).ok, 'subsequent update of a full repository should succeed');
    assert(testGit(['rev-parse', 'HEAD'], target).stdout.trim() === nextHead, 'subsequent update should reach the new remote tip');
    assert(testGit(['rev-parse', '--is-shallow-repository'], target).stdout.trim() === 'false', 'subsequent update must not truncate history again');
    assert(installSuperpowersSkillPack(dataRoot, options).ok, 'updating an already current install should succeed');

    const localBody = '# Using Superpowers\n\nLocal edits to preserve.\n';
    fs.writeFileSync(targetSkill, localBody, 'utf8');
    commitSkill('# Using Superpowers\n\nConflicting remote version.\n');
    expectThrows(() => installSuperpowersSkillPack(dataRoot, options), 'skill_pack_git_failed:');
    assert(fs.readFileSync(targetSkill, 'utf8') === localBody, 'failed update must preserve local skill edits');
    assert(testGit(['rev-parse', 'HEAD'], target).stdout.trim() === nextHead, 'failed update must preserve the installed commit');
  } finally {
    assert(path.dirname(path.resolve(tempRoot)) === tempBase && path.basename(tempRoot).startsWith('agentic-skill-pack-git-'), 'cleanup must stay inside the smoke temp directory');
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3 });
  }
}

function main() {
  testSkillPackUpdates();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-skills-'));
  const repoRoot = path.join(__dirname, '..', '..');
  const builtinRoots = new Set([
    path.resolve(repoRoot, 'resources', 'skills'),
    path.resolve(repoRoot, 'build', 'resources', 'skills')
  ]);
  assert(builtinRoots.has(path.resolve(resourceSkillRootCandidates()[0] || '')), 'bundled skill resources must take precedence over external resourcesPath files');
  const manageable = listManageableSkills(dataRoot);
  const builtins = manageable.filter((skill) => skill.origin === 'builtin');
  const bundledCounts = { superpowers: 15, mattpocock: 27 };
  for (const [collection, count] of Object.entries(bundledCounts)) {
    const found = builtins.filter((skill) => skill.relativeDir.startsWith(`${collection}/`));
    assert(found.length === count, `expected ${count} bundled ${collection} skills, got ${found.length}`);
  }
  assert(builtins.length === 42, `expected only the two bundled collections, got ${builtins.length} skills`);
  assert(listSkills({ dataRoot }).length === builtins.length, 'every bundled skill name must be selectable on a fresh install');
  assert(builtins.every((skill) => skill.description), 'bundled skill descriptions must be discoverable');
  assert(!manageable.some((skill) => skill.name.includes('mcp')), 'MCP skills should be excluded');
  assert(builtins.some((skill) => skill.name === 'systematic-debugging'), 'systematic-debugging builtin missing');

  const builtin = readSkillContent({
    dataRoot,
    name: 'systematic-debugging',
    origin: 'builtin',
    includeExternal: false
  });
  assert(String(builtin.content || '').toLowerCase().includes('debugging'), 'builtin skill content missing');
  for (const [name, relativePath] of [['brainstorming', 'scripts/start-server.sh'], ['tdd', 'mocking.md']]) {
    const supportingFile = readSkillContent({ dataRoot, name, origin: 'builtin', relativePath });
    assert(supportingFile.content.trim(), `expected bundled supporting file ${name}/${relativePath}`);
  }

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
