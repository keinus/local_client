/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function packageNameFromLockPath(lockPath) {
  const segments = String(lockPath || '').split('node_modules/');
  const tail = segments[segments.length - 1] || '';
  const parts = tail.split('/').filter(Boolean);
  if (parts[0] && parts[0].startsWith('@')) {
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
  }
  return parts[0] || '';
}

function normalizeLicense(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    return value.map(normalizeLicense).filter((v) => v && v !== 'UNKNOWN').join(', ') || 'UNKNOWN';
  }
  if (value && typeof value === 'object') {
    return normalizeLicense(value.type || value.name || value.license);
  }
  return 'UNKNOWN';
}

function metadataUrl(meta) {
  const homepage = typeof meta.homepage === 'string' ? meta.homepage.trim() : '';
  if (homepage) return homepage;
  const repo = meta.repository;
  if (typeof repo === 'string') return repo.trim();
  if (repo && typeof repo.url === 'string') return repo.url.trim();
  return '';
}

function collectLicenseEntries(lockData, bundled: Set<string>) {
  const packages = lockData && lockData.packages && typeof lockData.packages === 'object'
    ? lockData.packages
    : {};
  const entriesByKey = new Map();

  Object.keys(packages).forEach((lockPath) => {
    if (!lockPath.startsWith('node_modules/')) return;
    const meta = packages[lockPath] || {};
    if (meta.dev === true && !bundled.has(lockPath)) return;

    const name = packageNameFromLockPath(lockPath);
    if (!name) return;
    const version = String(meta.version || 'unknown');
    const key = `${name}@${version}`;
    if (entriesByKey.has(key)) return;
    entriesByKey.set(key, {
      name,
      version,
      license: normalizeLicense(meta.license),
      url: metadataUrl(meta)
    });
  });

  return Array.from(entriesByKey.values()).sort((a, b) => {
    const nameOrder = a.name.localeCompare(b.name);
    return nameOrder || a.version.localeCompare(b.version);
  });
}

function renderNotice(entries) {
  const lines = [
    'Open Source License Notices',
    '',
    'This application includes open-source software packages.',
    'This list includes runtime dependencies and libraries bundled into the renderer.',
    '',
    `Package count: ${entries.length}`,
    ''
  ];

  entries.forEach((entry) => {
    lines.push(`${entry.name}@${entry.version}`);
    lines.push(`  License: ${entry.license}`);
    if (entry.url) lines.push(`  URL: ${entry.url}`);
    lines.push('');
  });

  return `${lines.join('\n').trimEnd()}\n`;
}

function main() {
  const rootDir = path.resolve(__dirname, '..', '..');
  const lockPath = path.join(rootDir, 'package-lock.json');
  const outPath = path.join(rootDir, 'build', 'open-source-licenses.txt');
  const lockData = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const manifestPath = path.join(__dirname, 'renderer-packages.json');
  // build:licenses can also be run directly after the Node build.
  if (!fs.existsSync(manifestPath)) {
    require('node:child_process').execFileSync(process.execPath, [path.join(__dirname, 'build-renderer.js')], {
      cwd: rootDir, stdio: 'inherit', windowsHide: true
    });
  }
  const bundled = new Set<string>(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
  const entries = collectLicenseEntries(lockData, bundled);
  const notices = [];
  for (const lockPath of bundled) {
    const meta = lockData.packages[lockPath];
    if (!meta) throw new Error(`Renderer dependency missing from package-lock.json: ${lockPath}`);
    if (!meta.dev) continue;
    const dir = path.join(rootDir, lockPath);
    for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!file.isFile() || !/^(license|licence|copying|notice)([.-]|$)/i.test(file.name)) continue;
      notices.push(`${packageNameFromLockPath(lockPath)}@${meta.version} / ${file.name}\n${fs.readFileSync(path.join(dir, file.name), 'utf8')}`);
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, renderNotice(entries), 'utf8');
  fs.writeFileSync(path.join(rootDir, 'build', 'renderer-licenses.txt'), notices.join('\n\n'), 'utf8');
  console.log(JSON.stringify({ ok: true, packages: entries.length, outPath }));
}

main();
