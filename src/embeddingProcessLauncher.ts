const path = require('node:path');
const { startUtilityProcess } = require('./utilityProcessLauncher');

function startEmbeddingProcess(options: any = {}) {
  const modulePath = String(
    options.modulePath || path.join(__dirname, 'workers', 'embeddingProcess.js')
  );
  return startUtilityProcess({
    ...options,
    modulePath,
    serviceName: 'PersonalArchive Embedding'
  });
}

module.exports = {
  startEmbeddingProcess
};
