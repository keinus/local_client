const {
  listSkills,
  readSkillContent,
  markSkillUsed,
  manageSkill
} = require('../skillStore');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function publicSkillRow(skill) {
  return {
    name: skill.name,
    title: skill.title,
    description: skill.description,
    origin: skill.origin,
    enabled: skill.enabled,
    hasReferences: skill.hasReferences === true
  };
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
          .map(publicSkillRow);
        return { skills };
      }
    },
    skill_view: {
      toolset: 'skills',
      readOnly: true,
      spec: toolSpec('skill_view', 'Read a local skill document or supporting file by name.', {
        type: 'object',
        properties: {
          name: { type: 'string' },
          relativePath: { type: 'string', description: 'Optional skill-relative file path, such as references/guide.md.' },
          maxChars: { type: 'integer', minimum: 100, maximum: 60000 }
        },
        required: ['name'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const maxChars = Math.max(100, Math.min(60000, Number(input.maxChars || 20000)));
        const skill = readSkillContent({
          ...options,
          name: input.name,
          relativePath: input.relativePath,
          includeDisabled: false
        });
        markSkillUsed(options.dataRoot, skill.name);
        return {
          name: skill.name,
          title: skill.title,
          origin: skill.origin,
          relativePath: skill.relativePath,
          path: skill.path,
          content: String(skill.content || '').slice(0, maxChars)
        };
      }
    },
    skill_manage: {
      toolset: 'skills',
      mutates: true,
      spec: toolSpec('skill_manage', 'Create, patch, edit, delete, or manage supporting files for user skills. Built-in skills are not modified by this tool.', {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['create', 'patch', 'edit', 'delete', 'write_file', 'remove_file'] },
          name: { type: 'string' },
          content: { type: 'string' },
          old_string: { type: 'string' },
          new_string: { type: 'string' },
          replace_all: { type: 'boolean' },
          file_path: { type: 'string' },
          file_content: { type: 'string' },
          absorbed_into: { type: 'string' },
          overwrite: { type: 'boolean' }
        },
        required: ['action', 'name'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        return manageSkill(options.dataRoot, input, options.agenticConfig?.skills || {});
      }
    }
  };
}

module.exports = {
  createSkillsTools,
  listSkills
};
