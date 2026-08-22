/* eslint-disable no-console */
const path = require('node:path');
const Database = require('better-sqlite3');
const { loadRuntimeConfig } = require('../src/config');
const {
  dropWikiSearchGeneration,
  closeWikiSearchDbs
} = require('../src/wikiSearchStore');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => String(value).startsWith(prefix));
  if (inline) return String(inline).slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? String(process.argv[index + 1]) : fallback;
}

async function main() {
  const dataRoot = path.resolve(argValue('data-root'));
  const expectedBuilding = Math.max(1, Number(argValue('expected-building')) || 0);
  const generations = [...new Set(String(argValue('generations'))
    .split(',')
    .map((value) => Math.max(0, Number(value) || 0))
    .filter((value) => value > 0))];
  if (!expectedBuilding || !generations.length) throw new Error('expected_building_and_generations_required');
  const config = loadRuntimeConfig(dataRoot);
  const databasePath = path.join(dataRoot, path.basename(String(config.wiki.databaseFile || 'llm_wiki.sqlite')));
  const sqlite = new Database(databasePath, { fileMustExist: true });
  try {
    const state = sqlite.prepare(
      'SELECT active_generation, building_generation, requires_full_rebuild, reason FROM wiki_search_state WHERE id = 1'
    ).get();
    if (
      Number(state?.active_generation || 0) !== 0 ||
      Number(state?.building_generation || 0) !== expectedBuilding ||
      String(state?.reason || '') !== 'runtime_search_benchmark'
    ) {
      throw new Error(`benchmark_state_mismatch:${JSON.stringify(state || {})}`);
    }
    const dropped = [];
    for (const generation of generations) {
      const result = await dropWikiSearchGeneration(dataRoot, generation, config);
      dropped.push(...result.dropped);
    }
    const updated = sqlite.prepare(
      `UPDATE wiki_search_state
       SET building_generation = 0, requires_full_rebuild = 1,
           reason = 'search_index_not_ready', updated_at = ?
       WHERE id = 1 AND active_generation = 0 AND building_generation = ? AND reason = 'runtime_search_benchmark'`
    ).run(new Date().toISOString(), expectedBuilding);
    if (Number(updated.changes || 0) !== 1) throw new Error('benchmark_state_reset_failed');
    console.log(JSON.stringify({ ok: true, dataRoot, generations, dropped }));
  } finally {
    sqlite.close();
    await closeWikiSearchDbs(dataRoot).catch(() => {});
  }
}

main().catch((err) => {
  console.error(`CLEANUP FAIL: ${err?.stack || err?.message || String(err)}`);
  process.exit(1);
});
