const fs = require('node:fs');
const path = require('node:path');

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJsonAtomic(filePath, value) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function appendJsonl(filePath, row) {
  ensureDir(path.dirname(filePath));
  fs.appendFileSync(filePath, `${JSON.stringify(row || {})}\n`, 'utf8');
}

function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const text = fs.readFileSync(filePath, 'utf8');
  if (!text.trim()) return [];
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function bulkQueryRoot(dataRoot) {
  return path.join(String(dataRoot || ''), 'bulk_query');
}

function bulkQueryJobDir(dataRoot, jobId) {
  return path.join(bulkQueryRoot(dataRoot), String(jobId || 'unknown-job'));
}

function planPath(dataRoot, jobId) {
  return path.join(bulkQueryJobDir(dataRoot, jobId), 'plan.json');
}

function tracePath(dataRoot, jobId) {
  return path.join(bulkQueryJobDir(dataRoot, jobId), 'trace.jsonl');
}

function unitsPath(dataRoot, jobId) {
  return path.join(bulkQueryJobDir(dataRoot, jobId), 'units.jsonl');
}

function resultPath(dataRoot, jobId) {
  return path.join(bulkQueryJobDir(dataRoot, jobId), 'result.json');
}

function resultMarkdownPath(dataRoot, jobId) {
  return path.join(bulkQueryJobDir(dataRoot, jobId), 'result.md');
}

function writePlan(dataRoot, jobId, plan) {
  writeJsonAtomic(planPath(dataRoot, jobId), plan || {});
}

function appendTrace(dataRoot, jobId, row) {
  appendJsonl(tracePath(dataRoot, jobId), row || {});
}

function appendUnit(dataRoot, jobId, row) {
  appendJsonl(unitsPath(dataRoot, jobId), row || {});
}

function writeResult(dataRoot, jobId, result) {
  writeJsonAtomic(resultPath(dataRoot, jobId), result || {});
  const markdown = String(result?.formatted?.markdown || result?.markdown || '').trim();
  if (markdown) {
    ensureDir(path.dirname(resultMarkdownPath(dataRoot, jobId)));
    fs.writeFileSync(resultMarkdownPath(dataRoot, jobId), markdown, 'utf8');
  }
}

function readResult(dataRoot, jobId) {
  return readJson(resultPath(dataRoot, jobId), null);
}

function readTrace(dataRoot, jobId) {
  return readJsonl(tracePath(dataRoot, jobId));
}

function readUnits(dataRoot, jobId) {
  return readJsonl(unitsPath(dataRoot, jobId));
}

function listResults(dataRoot, kbId = '') {
  const root = bulkQueryRoot(dataRoot);
  if (!fs.existsSync(root)) return [];
  const wantedKbId = String(kbId || '').trim();
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readResult(dataRoot, entry.name))
    .filter((row) => row && typeof row === 'object')
    .filter((row) => !wantedKbId || String(row.kb_id || '') === wantedKbId)
    .map((row) => ({
      job_id: String(row.job_id || ''),
      kb_id: String(row.kb_id || ''),
      query: String(row.query || ''),
      output_format: String(row.output_format || ''),
      scan_unit: String(row.scan_unit || ''),
      scope: String(row.scope || ''),
      source_count: Number(row.stats?.source_count || 0),
      unit_count: Number(row.stats?.unit_count || 0),
      evidence_count: Number(row.stats?.evidence_count || row.stats?.accepted_rows || 0),
      accepted_rows: Number(row.stats?.evidence_count || row.stats?.accepted_rows || 0),
      completed_at: String(row.completed_at || ''),
      saved_result_uri: String(row.saved_result_uri || ''),
      saved_result_title: String(row.saved_result_title || '')
    }))
    .sort((a, b) => Number(new Date(b.completed_at || 0).getTime()) - Number(new Date(a.completed_at || 0).getTime()));
}

module.exports = {
  bulkQueryRoot,
  bulkQueryJobDir,
  planPath,
  tracePath,
  unitsPath,
  resultPath,
  resultMarkdownPath,
  writePlan,
  appendTrace,
  appendUnit,
  writeResult,
  readResult,
  readTrace,
  readUnits,
  listResults
};
