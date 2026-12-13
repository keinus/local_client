const { openRagPort } = require('./ragThread');

function startEmbeddingProcess() {
  return openRagPort('embedding');
}
module.exports = { startEmbeddingProcess };
