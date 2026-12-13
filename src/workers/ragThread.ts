const { parentPort } = require('node:worker_threads');

parentPort.on('message', ({ service, port }) => {
  if (service === 'embedding') require('./embeddingProcess').attachEmbeddingPort(port);
  else if (service === 'projection') require('./wikiSearchProjectionProcess').attachProjectionPort(port);
  else if (service === 'close') parentPort.close();
});
