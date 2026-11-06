const crypto = require('node:crypto');

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
}

function resultDigest(tool, output) {
  if (output?.storedToolResult && output.resultDigest) return output.resultDigest;
  const value = output && typeof output === 'object' ? { ...output } : output;
  if (value && typeof value === 'object') {
    delete value.executionEvidence;
    delete value.errorDetails;
    // Recovery receipts describe evidence availability, not a new tool effect.
    delete value.originalSources;
    delete value.writtenSources;
    delete value.snapshotErrors;
    delete value.sourceReviewPending;
    if (['terminal', 'process'].includes(tool)) for (const key of ['durationMs', 'elapsedMs', 'updatedAt', 'lastActivityAt']) delete value[key];
  }
  return crypto.createHash('sha256').update(JSON.stringify(stableValue(value)) ?? '').digest('hex');
}

module.exports = { resultDigest };
