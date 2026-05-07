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

function readJsonObject(filePath, fallback: any = {}) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function readJsonArray(filePath, fallback = []) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function analysisMetadataPath(dataRoot, kbId) {
  return path.join(String(dataRoot || ''), 'doc_kb', String(kbId || 'default'), 'analysis-metadata.json');
}

function analysisDerivedPath(dataRoot, kbId) {
  return path.join(String(dataRoot || ''), 'doc_kb', String(kbId || 'default'), 'analysis-derived.json');
}

function normalizeArray(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || '').trim()).filter(Boolean))];
}

function readDocAnalysisMetadata(dataRoot, kbId = 'default') {
  return readJsonObject(analysisMetadataPath(dataRoot, kbId), {});
}

function writeDocAnalysisMetadata(dataRoot, kbId = 'default', map) {
  writeJsonAtomic(analysisMetadataPath(dataRoot, kbId), map && typeof map === 'object' ? map : {});
}

function mergeDocAnalysisEntries(dataRoot, kbId = 'default', entries = []) {
  const current = readDocAnalysisMetadata(dataRoot, kbId);
  for (const row of Array.isArray(entries) ? entries : []) {
    const sourceUri = String(row?.source_uri || '').trim();
    if (!sourceUri) continue;
    const prev = current[sourceUri] && typeof current[sourceUri] === 'object' ? current[sourceUri] : {};
    current[sourceUri] = {
      ...prev,
      ...row,
      source_uri: sourceUri,
      analysis_tags: normalizeArray(row?.analysis_tags != null ? row.analysis_tags : prev.analysis_tags),
      analysis_topics: normalizeArray(row?.analysis_topics != null ? row.analysis_topics : prev.analysis_topics),
      analysis_entities: normalizeArray(row?.analysis_entities != null ? row.analysis_entities : prev.analysis_entities)
    };
  }
  writeDocAnalysisMetadata(dataRoot, kbId, current);
  return current;
}

function listDerivedAnalysisDocs(dataRoot, kbId = 'default') {
  return readJsonArray(analysisDerivedPath(dataRoot, kbId), [])
    .filter((row) => row && typeof row === 'object')
    .sort((a, b) => Number(new Date(b.updated_at || 0).getTime()) - Number(new Date(a.updated_at || 0).getTime()));
}

function writeDerivedAnalysisDocs(dataRoot, kbId = 'default', rows = []) {
  writeJsonAtomic(analysisDerivedPath(dataRoot, kbId), Array.isArray(rows) ? rows : []);
}

function upsertDerivedAnalysisDocs(dataRoot, kbId = 'default', rows = []) {
  const current = listDerivedAnalysisDocs(dataRoot, kbId);
  const byUri = new Map(current.map((row) => [String(row?.source_uri || ''), row]));
  for (const row of Array.isArray(rows) ? rows : []) {
    const sourceUri = String(row?.source_uri || '').trim();
    if (!sourceUri) continue;
    const prev = byUri.get(sourceUri) || {};
    byUri.set(sourceUri, {
      ...prev,
      ...row,
      source_uri: sourceUri,
      updated_at: String(row?.updated_at || prev.updated_at || new Date().toISOString())
    });
  }
  const out = [...byUri.values()].sort(
    (a, b) => Number(new Date(b.updated_at || 0).getTime()) - Number(new Date(a.updated_at || 0).getTime())
  );
  writeDerivedAnalysisDocs(dataRoot, kbId, out);
  return out;
}

module.exports = {
  analysisMetadataPath,
  analysisDerivedPath,
  readDocAnalysisMetadata,
  writeDocAnalysisMetadata,
  mergeDocAnalysisEntries,
  listDerivedAnalysisDocs,
  writeDerivedAnalysisDocs,
  upsertDerivedAnalysisDocs
};
