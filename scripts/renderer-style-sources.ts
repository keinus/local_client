const fs = require('node:fs');
const path = require('node:path');

const KNOWLEDGE_STYLE_FILES = [
  '60-knowledge.css',
  '61-knowledge-workbench.css',
  '62-knowledge-catalog.css',
  '63-knowledge-import.css'
];

const RENDERER_STYLE_FILES = [
  '00-tokens.css',
  '10-base.css',
  '20-primitives.css',
  '30-shell.css',
  '40-chat.css',
  '50-agentic.css',
  ...KNOWLEDGE_STYLE_FILES,
  '70-admin.css',
  '80-markdown.css',
  '90-responsive.css',
  '95-conversations.css',
  '96-agentic-prototype.css'
];

function readKnowledgeStyles(repoRoot) {
  const styleDir = path.join(repoRoot, 'renderer', 'styles-v3');
  return KNOWLEDGE_STYLE_FILES.map((name) => fs.readFileSync(path.join(styleDir, name), 'utf8')).join('\n');
}

module.exports = { KNOWLEDGE_STYLE_FILES, RENDERER_STYLE_FILES, readKnowledgeStyles };
