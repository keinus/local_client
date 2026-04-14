function splitIdentifier(token) {
  return String(token || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_./:\\-]+/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).filter(Boolean))];
}

async function expandQuery(query, route, ragConfig = {}) {
  const text = String(query || '').trim();
  if (!text) return [];
  const baseTokens = text.split(/\s+/).filter(Boolean);
  const expansions = [];

  if (route?.queryClass === 'code-symbol' || route?.queryClass === 'keyword') {
    const splitTerms = unique(baseTokens.flatMap((token) => splitIdentifier(token))).filter((term) => !baseTokens.includes(term));
    if (splitTerms.length) {
      expansions.push(unique([...baseTokens, ...splitTerms]).join(' '));
    }
  }

  if (route?.queryClass === 'multi-hop' || route?.queryClass === 'global/theme') {
    expansions.push(`${text} architecture flow responsibilities`);
  }

  if (ragConfig?.hydeEnabled) {
    if (route?.queryClass === 'multi-hop' || route?.queryClass === 'global/theme') {
      expansions.push(`Relevant documentation and code paths that explain: ${text}`);
    }
  }

  return unique(expansions)
    .filter((candidate) => candidate && candidate !== text)
    .slice(0, Number(ragConfig?.queryExpansionMaxQueries || 2));
}

module.exports = {
  expandQuery
};
