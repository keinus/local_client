// Shared by the renderer and runtime so typed and picked skills use the same syntax.
function selectedSkillCommand(name, prompt = '') {
  const skillName = String(name || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(skillName)) return null;
  return {
    command: 'skill',
    mode: 'skill',
    label: `스킬 · ${skillName}`,
    token: `/skill:${skillName}`,
    skillNames: [skillName],
    prompt: String(prompt || '').trim(),
    instruction: 'Apply the explicitly selected installed skill to this request. Follow its relevant guidance while respecting the user request and core instructions. If it is unavailable, tell the user clearly.'
  };
}

function parseSkillCommand(value) {
  const match = String(value || '').trimStart().match(/^\/skill:([a-z0-9][a-z0-9._-]{0,63})(?:\s+([\s\S]*))?$/i);
  return match ? { ...selectedSkillCommand(match[1], match[2]), source: 'slash' } : null;
}

function normalizeSkillCommand(value) {
  if (!value || typeof value !== 'object' || String(value.command || value.name || value.mode || '').toLowerCase() !== 'skill') return null;
  const names = value.skillNames || value.skill_names;
  if (!Array.isArray(names) || names.length !== 1) return null;
  const command = selectedSkillCommand(names[0], value.prompt);
  return command ? { ...command, source: String(value.source || 'metadata') } : null;
}

module.exports = { selectedSkillCommand, parseSkillCommand, normalizeSkillCommand };
