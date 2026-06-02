const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function readSkillHeader(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const name = path.basename(path.dirname(filePath));
  const descriptionMatch = content.match(/^description:\s*(.+)$/m);
  const titleMatch = content.match(/^#\s+(.+)$/m);
  return {
    name,
    path: filePath,
    title: titleMatch ? String(titleMatch[1]).trim() : name,
    description: descriptionMatch ? String(descriptionMatch[1]).trim() : ''
  };
}

function skillRoots(options: any = {}) {
  const roots = [];
  if (options.workspaceRoot) roots.push(path.join(options.workspaceRoot, '.agentic', 'skills'));
  roots.push(path.join(os.homedir(), '.codex', 'skills'));
  roots.push(path.join(os.homedir(), '.codex', 'plugins', 'cache'));
  return roots;
}

function listSkills(options: any = {}) {
  const out = [];
  for (const root of skillRoots(options)) {
    if (!root || !fs.existsSync(root)) continue;
    const stack = [root];
    while (stack.length && out.length < 200) {
      const current = stack.pop();
      let entries = [];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const next = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(next);
        if (entry.isFile() && entry.name === 'SKILL.md') {
          try {
            out.push(readSkillHeader(next));
          } catch {
            // Ignore unreadable skill files.
          }
        }
      }
    }
  }
  const seen = new Set();
  return out.filter((skill) => {
    if (seen.has(skill.name)) return false;
    seen.add(skill.name);
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function createSkillsTools(options: any = {}) {
  return {
    skills_list: {
      toolset: 'skills',
      readOnly: true,
      spec: toolSpec('skills_list', 'List available local skills by name and short description.', {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 100 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const query = String(input.query || '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(100, Number(input.limit || 40)));
        const skills = listSkills(options)
          .filter((skill) => !query || `${skill.name} ${skill.title} ${skill.description}`.toLowerCase().includes(query))
          .slice(0, limit)
          .map((skill) => ({ name: skill.name, title: skill.title, description: skill.description }));
        return { skills };
      }
    },
    skill_view: {
      toolset: 'skills',
      readOnly: true,
      spec: toolSpec('skill_view', 'Read a local skill document by name.', {
        type: 'object',
        properties: {
          name: { type: 'string' },
          maxChars: { type: 'integer', minimum: 100, maximum: 60000 }
        },
        required: ['name'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const name = String(input.name || '').trim();
        if (!name) throw new Error('skill_name_required');
        const skill = listSkills(options).find((row) => row.name === name);
        if (!skill) throw new Error('skill_not_found');
        const maxChars = Math.max(100, Math.min(60000, Number(input.maxChars || 20000)));
        return {
          name: skill.name,
          title: skill.title,
          path: skill.path,
          content: fs.readFileSync(skill.path, 'utf8').slice(0, maxChars)
        };
      }
    }
  };
}

module.exports = {
  createSkillsTools,
  listSkills
};
