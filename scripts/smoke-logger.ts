/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogger } = require('../src/logger');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-log-'));
  fs.mkdirSync(path.join(dataRoot, 'logs'), { recursive: true });
  const logger = createLogger(dataRoot, {
    level: 'DEBUG',
    rotateMaxBytes: 200,
    rotateMaxFiles: 3
  });

  for (let i = 0; i < 30; i += 1) {
    logger.info(`line-${i} ${'x'.repeat(40)}`);
  }

  const logDir = path.join(dataRoot, 'logs');
  const files = fs.readdirSync(logDir).filter((f) => f.startsWith('app.log'));
  assert(files.includes('app.log'), 'app.log missing');
  assert(files.some((f) => f === 'app.log.1' || f === 'app.log.2' || f === 'app.log.3'), 'rotation file missing');
  assert(!files.includes('app.log.4'), 'rotation exceeded max files');
  const blockedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-log-blocked-'));
  fs.writeFileSync(path.join(blockedRoot, 'logs'), 'not-a-directory', 'utf8');
  const blockedLogger = createLogger(blockedRoot, { level: 'INFO' });
  blockedLogger.info('logger failures must not escape');
  console.log(JSON.stringify({ ok: true, files: files.sort() }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
