// Use the same bundled Lucide assets as the Chat surface.
function renderKnowledgeIcon(name, className = '') {
  return `<span class="knowledge-icon knowledge-icon-${name}${className ? ` ${className}` : ''}" aria-hidden="true"></span>`;
}

module.exports = { renderKnowledgeIcon };
