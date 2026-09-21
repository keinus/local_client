const yaml = require('js-yaml');

// Parse only the opening YAML document; prose and fenced examples are not metadata.
function parseSkillMetadata(content) {
  const text = String(content || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!/^---[ \t]*\n/.test(text)) return { fields: {}, warnings: ['skill_frontmatter_missing'] };
  const match = text.match(/^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/);
  if (!match) return { fields: {}, warnings: ['skill_frontmatter_unclosed'] };
  if (match[1].length > 64000) return { fields: {}, warnings: ['skill_frontmatter_too_large'] };
  try {
    const fields = yaml.load(match[1], { schema: yaml.JSON_SCHEMA, maxDepth: 20 });
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      return { fields: {}, warnings: ['skill_frontmatter_mapping_required'] };
    }
    const warnings = typeof fields.description === 'string' && fields.description.trim()
      ? [] : ['skill_description_frontmatter_missing'];
    return { fields, warnings };
  } catch {
    return { fields: {}, warnings: ['skill_frontmatter_invalid_yaml'] };
  }
}

module.exports = { parseSkillMetadata };
