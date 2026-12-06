const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { downloadVerified } = require('./duckduckgo-mcp-package');
const { extractZipBuffer, writeZipFromDirectory } = require('./zip-archive');

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('crowbett_build_requires_windows_x64');
  const root = path.resolve(__dirname, '..', '..');
  const resources = path.join(root, 'resources', 'mcp', 'crowbett');
  const lock = JSON.parse(fs.readFileSync(path.join(resources, 'lock-win-x64.json'), 'utf8'));
  const upstream = lock.upstream;
  if (lock.schemaVersion !== 1 || lock.target !== 'win32-x64' || !/^\d+\.\d+\.\d+$/.test(upstream?.version)
    || upstream.filename !== 'codegraph-' + upstream.version + '-windows-amd64.zip'
    || upstream.url !== 'https://github.com/crowbett/codegraph/releases/download/v' + upstream.version + '/' + upstream.filename
    || !/^[a-f0-9]{64}$/.test(upstream.sha256)) throw new Error('crowbett_lock_invalid');

  const archive = await downloadVerified(upstream, path.join(root, 'output', 'crowbett-mcp-build-cache'));
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'personalarchive-crowbett-build-'));
  try {
    const release = path.join(stage, 'release');
    const packageRoot = path.join(stage, 'package');
    extractZipBuffer(fs.readFileSync(archive), release);
    fs.cpSync(resources, packageRoot, { recursive: true });
    for (const filename of ['codegraph.exe', 'LICENSE']) {
      fs.copyFileSync(path.join(release, filename), path.join(packageRoot, filename));
    }
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const artifactPath = path.join(root, 'dist', 'PersonalArchive-' + version + '-crowbett-mcp-win-x64.zip');
    writeZipFromDirectory(packageRoot, artifactPath, 'crowbett-mcp');
    const data = fs.readFileSync(artifactPath);
    console.log(JSON.stringify({
      artifactPath, bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'),
      upstreamVersion: upstream.version
    }));
  } finally {
    const target = path.resolve(stage);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('personalarchive-crowbett-build-')) {
      throw new Error('crowbett_build_cleanup_path_invalid');
    }
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 5 });
  }
}

void main().catch(error => { console.error('BUILD FAIL:', error); process.exitCode = 1; });
