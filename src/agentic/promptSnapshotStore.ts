const crypto = require('node:crypto');
const { openAgenticSessionDb } = require('./sessionDb');

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function normalizeSnapshot(input: any = {}) {
  const stable = input.stable && typeof input.stable === 'object' ? input.stable : {};
  const context = input.context && typeof input.context === 'object' ? input.context : {};
  const volatilePart = input.volatile && typeof input.volatile === 'object' ? input.volatile : {};
  const systemPrompt = String(input.systemPrompt || input.system_prompt || '');
  const sourceHash = crypto.createHash('sha256')
    .update(stableStringify({ stable, context, volatile: volatilePart, systemPrompt }))
    .digest('hex');
  const hash = `prompt_${sourceHash.slice(0, 32)}`;
  return {
    hash,
    systemPrompt,
    stable,
    context,
    volatile: volatilePart,
    sourceHash
  };
}

function buildPromptSnapshotHash(input: any = {}) {
  return normalizeSnapshot(input).hash;
}

function savePromptSnapshot(dataRoot, input: any = {}) {
  const snapshot = normalizeSnapshot(input);
  const db = openAgenticSessionDb(dataRoot);
  try {
    db.prepare(`
      INSERT OR IGNORE INTO prompt_snapshots (
        hash, system_prompt, stable_json, context_json, volatile_json, source_hash, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      snapshot.hash,
      snapshot.systemPrompt,
      JSON.stringify(snapshot.stable),
      JSON.stringify(snapshot.context),
      JSON.stringify(snapshot.volatile),
      snapshot.sourceHash,
      new Date().toISOString()
    );
    return snapshot;
  } finally {
    db.close();
  }
}

function getPromptSnapshot(dataRoot, hash) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const row = db.prepare('SELECT * FROM prompt_snapshots WHERE hash = ?').get(String(hash || ''));
    if (!row) return null;
    return {
      hash: row.hash,
      systemPrompt: row.system_prompt,
      stable: JSON.parse(row.stable_json || '{}'),
      context: JSON.parse(row.context_json || '{}'),
      volatile: JSON.parse(row.volatile_json || '{}'),
      sourceHash: row.source_hash,
      createdAt: row.created_at
    };
  } finally {
    db.close();
  }
}

module.exports = {
  buildPromptSnapshotHash,
  savePromptSnapshot,
  getPromptSnapshot
};
