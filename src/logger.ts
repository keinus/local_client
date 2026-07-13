const fs = require('node:fs');
const path = require('node:path');

function createLogger(dataRoot, options: any = {}) {
  const logFile = path.join(dataRoot, 'logs', 'app.log');
  const level = String(options.level || 'INFO').toUpperCase();
  const rotateMaxBytes = Number(options.rotateMaxBytes || 20 * 1024 * 1024);
  const rotateMaxFiles = Number(options.rotateMaxFiles || 5);

  const levelRank = {
    OFF: 100,
    ERROR: 40,
    INFO: 30,
    DEBUG: 20
  };

  function shouldWrite(targetLevel) {
    return levelRank[targetLevel] >= levelRank[level];
  }

  function rotateIfNeeded() {
    if (!fs.existsSync(logFile)) return;
    const stat = fs.statSync(logFile);
    if (stat.size < rotateMaxBytes) return;

    for (let i = rotateMaxFiles - 1; i >= 1; i -= 1) {
      const src = `${logFile}.${i}`;
      const dst = `${logFile}.${i + 1}`;
      if (fs.existsSync(src)) {
        if (i + 1 >= rotateMaxFiles) fs.rmSync(src, { force: true });
        else fs.renameSync(src, dst);
      }
    }
    fs.renameSync(logFile, `${logFile}.1`);
  }

  function write(targetLevel, line) {
    if (!shouldWrite(targetLevel)) return;
    const out = `[${new Date().toISOString()}] [${targetLevel}] ${line}`;
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      rotateIfNeeded();
      fs.appendFileSync(logFile, `${out}\n`, 'utf8');
    } catch (err) {
      console.error(`[logger_write_failed] ${err?.message || err}`);
    }
    try {
      console.log(out);
    } catch {
      // Logging must never terminate the main process.
    }
  }

  return {
    log: (line) => write('INFO', line),
    info: (line) => write('INFO', line),
    debug: (line) => write('DEBUG', line),
    error: (line) => write('ERROR', line),
    getLogFile: () => logFile
  };
}

module.exports = { createLogger };
