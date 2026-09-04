const { serveProcess } = require('../knowledge/processRpc');
const { parseDocument } = require('../knowledge/documentParser');
const timer = setInterval(() => {
  if (process.memoryUsage().rss > 768 * 1024 * 1024) process.exit(72);
}, 250);
timer.unref();
serveProcess(async (method, payload) => {
  if (method !== 'parse') throw new Error('knowledge_invalid_parser_method');
  return parseDocument(payload);
});
