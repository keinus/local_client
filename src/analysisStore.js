const fs = require('node:fs');
const path = require('node:path');

function analysisRoot(dataRoot) {
  return path.join(String(dataRoot || ''), 'analysis');
}

function analysisJobDir(dataRoot, jobId) {
  return path.join(analysisRoot(dataRoot), String(jobId || 'unknown-job'));
}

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
  fs.appendFileSync(filePath, `${JSON.stringify(row)}\n`, 'utf8');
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

function planPath(dataRoot, jobId) {
  return path.join(analysisJobDir(dataRoot, jobId), 'plan.json');
}

function tracePath(dataRoot, jobId) {
  return path.join(analysisJobDir(dataRoot, jobId), 'trace.jsonl');
}

function evidencePath(dataRoot, jobId) {
  return path.join(analysisJobDir(dataRoot, jobId), 'evidence.jsonl');
}

function resultPath(dataRoot, jobId) {
  return path.join(analysisJobDir(dataRoot, jobId), 'result.json');
}

function writePlan(dataRoot, jobId, plan) {
  writeJsonAtomic(planPath(dataRoot, jobId), plan || {});
}

function appendTrace(dataRoot, jobId, row) {
  appendJsonl(tracePath(dataRoot, jobId), row || {});
}

function appendEvidence(dataRoot, jobId, row) {
  appendJsonl(evidencePath(dataRoot, jobId), row || {});
}

function writeResult(dataRoot, jobId, result) {
  writeJsonAtomic(resultPath(dataRoot, jobId), result || {});
}

function readPlan(dataRoot, jobId) {
  return readJson(planPath(dataRoot, jobId), null);
}

function readResult(dataRoot, jobId) {
  return readJson(resultPath(dataRoot, jobId), null);
}

function readTrace(dataRoot, jobId) {
  return readJsonl(tracePath(dataRoot, jobId));
}

function readEvidence(dataRoot, jobId) {
  return readJsonl(evidencePath(dataRoot, jobId));
}

module.exports = {
  analysisRoot,
  analysisJobDir,
  planPath,
  tracePath,
  evidencePath,
  resultPath,
  writePlan,
  appendTrace,
  appendEvidence,
  writeResult,
  readPlan,
  readResult,
  readTrace,
  readEvidence
};
