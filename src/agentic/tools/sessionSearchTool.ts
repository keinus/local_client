const { listAgenticSessionLineage, searchAgenticMessages } = require('../sessionDb');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters
    }
  };
}

function compactText(value, maxChars = 1000) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
}

function groupBySession(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const sessionId = String(row.session_id || '').trim();
    if (!sessionId) continue;
    if (!grouped.has(sessionId)) {
      grouped.set(sessionId, {
        session_id: sessionId,
        workspace_id: row.workspace_id || '',
        matches: [],
        summary: ''
      });
    }
    const item = grouped.get(sessionId);
    item.matches.push({
      role: row.role,
      content: compactText(row.content, 800),
      created_at: row.created_at
    });
  }
  return [...grouped.values()].map((item) => ({
    ...item,
    summary: compactText(item.matches.map((match) => `${match.role}: ${match.content}`).join(' | '), 1200)
  }));
}

function createSessionSearchTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
  const currentSessionId = String(options.sessionId || options.session_id || '').trim();
  return {
    session_search: {
      spec: toolSpec('session_search', 'Search prior agentic session messages. Current session lineage is excluded from results.', {
        type: 'object',
        properties: {
          query: { type: 'string' },
          scope: { type: 'string', enum: ['current_workspace', 'all_profile'] },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
          roleFilter: { type: 'string', enum: ['system', 'user', 'assistant', 'tool'] }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const query = String(input.query || '').trim();
        if (!query) throw new Error('query_required');
        const scope = String(input.scope || 'current_workspace');
        const limit = Math.max(1, Math.min(20, Number(input.limit || 8)));
        const excluded = currentSessionId ? listAgenticSessionLineage(dataRoot, currentSessionId) : [];
        const rows = searchAgenticMessages(dataRoot, query, {
          limit: Math.min(100, limit * 3),
          workspaceId: scope === 'all_profile' ? '' : workspaceId,
          excludeSessionIds: excluded,
          roleFilter: input.roleFilter || input.role_filter
        });
        const limitedRows = rows.slice(0, limit);
        return {
          query,
          scope,
          excluded_session_ids: excluded,
          sessions: groupBySession(limitedRows),
          results: limitedRows.map((row) => ({
            session_id: row.session_id,
            workspace_id: row.workspace_id || '',
            role: row.role,
            content: compactText(row.content, 1200),
            created_at: row.created_at
          }))
        };
      }
    }
  };
}

module.exports = {
  createSessionSearchTools
};
