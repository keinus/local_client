const { openAgenticSessionDb } = require('./sessionDb');

// Only queue membership, ordering and replacement hashes belong here. The source
// of a summary remains the workspace's existing run history.
function openWorkspaceMemoryState(dataRoot) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_memory_state (
        workspace_id TEXT PRIMARY KEY, rollout_at INTEGER NOT NULL, observed_hash TEXT,
        before_hash TEXT, after_hash TEXT, journal_end INTEGER
      );
      CREATE TABLE IF NOT EXISTS workspace_memory_runs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL, run_id TEXT NOT NULL,
        done INTEGER NOT NULL DEFAULT 0, UNIQUE (workspace_id, run_id)
      );
      CREATE INDEX IF NOT EXISTS workspace_memory_pending ON workspace_memory_runs (workspace_id, done, seq);
      CREATE INDEX IF NOT EXISTS workspace_memory_watermark ON workspace_memory_runs (workspace_id, seq);
    `);
    const state = db.prepare('SELECT * FROM workspace_memory_state WHERE workspace_id = ?');
    const create = db.prepare('INSERT OR IGNORE INTO workspace_memory_state (workspace_id, rollout_at) VALUES (?, ?)');
    const enqueue = db.prepare('INSERT OR IGNORE INTO workspace_memory_runs (workspace_id, run_id, done) VALUES (?, ?, ?)');
    const high = db.prepare('SELECT max(seq) AS last FROM workspace_memory_runs WHERE workspace_id = ?');
    const next = db.prepare('SELECT seq, run_id FROM workspace_memory_runs WHERE workspace_id = ? AND done = 0 AND seq <= ? ORDER BY seq LIMIT ?');
    const acknowledge = db.prepare('UPDATE workspace_memory_runs SET done = 1 WHERE workspace_id = ? AND done = 0 AND seq <= ?');
    const observed = db.prepare('UPDATE workspace_memory_state SET observed_hash = ?, before_hash = NULL, after_hash = NULL, journal_end = NULL WHERE workspace_id = ?');
    const journal = db.prepare('UPDATE workspace_memory_state SET before_hash = ?, after_hash = ?, journal_end = ? WHERE workspace_id = ?');
    const clearJournal = db.prepare('UPDATE workspace_memory_state SET before_hash = NULL, after_hash = NULL, journal_end = NULL WHERE workspace_id = ?');

    return {
      initialize(id) {
        const fresh = create.run(id, Date.now()).changes === 1;
        return { fresh, rollout: state.get(id).rollout_at };
      },
      restore: db.transaction((id, runs, alreadyPresent) => {
        for (const run of runs) enqueue.run(id, run.runId, Number(alreadyPresent));
      }),
      enqueue(id, runId) { return enqueue.run(id, runId, 0).changes === 1; },
      high(id) { return high.get(id).last || 0; },
      pending(id, cutoff, limit = 1) { return next.all(id, cutoff, limit); },
      observe: db.transaction((id, hash) => {
        const prior = state.get(id);
        if (prior.journal_end === null && hash === prior.observed_hash) return;
        if (hash === null && prior.observed_hash !== null) {
          // A successful file read observed absence. A connection/read failure never reaches here.
          acknowledge.run(id, high.get(id).last || 0);
        } else if (prior.journal_end !== null && hash !== prior.before_hash) {
          // Target hash confirms replacement. A third hash is a subsequent external edit:
          // replaying the uncertain batch could otherwise revert a user's correction.
          acknowledge.run(id, prior.journal_end);
        }
        observed.run(hash, id);
      }),
      beginWrite(id, end, before, after) { journal.run(before, after, end, id); },
      cancelWrite(id) { clearJournal.run(id); },
      finish: db.transaction((id, end, hash) => {
        acknowledge.run(id, end);
        observed.run(hash, id);
      }),
      close() { db.close(); }
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { openWorkspaceMemoryState };
