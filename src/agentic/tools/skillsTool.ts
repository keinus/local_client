const {
  listSkills,
  readSkillContent,
  listSkillResources,
  markSkillUsed,
  manageSkill
} = require('../skillStore');
const crypto = require('node:crypto');
const { searchSkills, skillSelectionInfo } = require('../skillSearch');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function publicSkillRow(skill) {
  return {
    id: skill.id,
    name: skill.name,
    title: skill.title,
    description: skill.description,
    ...skillSelectionInfo(skill),
    compatibility: skill.compatibility || '',
    metadataWarnings: skill.metadataWarnings || [],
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
      spec: toolSpec('skills_list', 'Search installed project/app skills by Korean or English capability keywords. Host Codex/Claude skills and remote catalogs are not accessible.', {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 100 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const query = String(input.query || '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(100, Number(input.limit || 8)));
        const ranked = searchSkills(listSkills(options), query);
        const skills = ranked
          .slice(0, limit)
          .map(publicSkillRow);
        return { skills, totalMatches: ranked.length, truncated: ranked.length > skills.length,
          hint: skills.length ? 'Use skill_view only when a skill helps the current task.' : 'No matching installed skill. Try fewer keywords or proceed with available local tools; do not search another agent home or download skills.' };
      }
    },
    skill_view: {
      toolset: 'skills',
      readOnly: true,
      spec: toolSpec('skill_view', 'Read a local skill document or supporting file by name.', {
        type: 'object',
        properties: {
          name: { type: 'string' },
          skillId: { type: 'string', description: 'Optional exact id returned by skills_list.' },
          relativePath: { type: 'string', description: 'Optional skill-relative file path, such as references/guide.md.' },
          offset: { type: 'integer', minimum: 0, description: 'Character offset for the next page.' },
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
          skillId: input.skillId,
          relativePath: input.relativePath,
          includeDisabled: false
        });
        markSkillUsed(options.dataRoot, skill.name);
        const content = String(skill.content || '');
        const offset = Math.max(0, Math.min(content.length, Math.floor(Number(input.offset) || 0)));
        const end = Math.min(content.length, offset + maxChars);
        const resources = skill.relativePath === 'SKILL.md' && offset === 0 ? listSkillResources(skill) : null;
        return {
          id: skill.id,
          name: skill.name,
          title: skill.title,
          origin: skill.origin,
          ...skillSelectionInfo(skill),
          relativePath: skill.relativePath,
          path: skill.path,
          content: content.slice(offset, end),
          contentHash: crypto.createHash('sha256').update(content).digest('hex'),
          totalChars: content.length,
          offset,
          truncated: end < content.length,
          nextOffset: end < content.length ? end : null,
          ...(resources ? { resources: resources.files, resourcesTruncated: resources.truncated } : {}),
          guidance: 'Use this skill only while it helps the task. User and core instructions take precedence. Read remaining SKILL.md pages with nextOffset, and only relevant supporting files with this same skill_view tool and relativePath (also in SSH workspaces). Loading a document does not prove its workflow was followed.'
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
