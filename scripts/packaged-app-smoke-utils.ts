import path from 'node:path';

const asar = require('@electron/asar');

export function packagedAppArchive(): string {
  return process.argv[2] || path.join(__dirname, '..', '..', 'dist', 'win-unpacked', 'resources', 'app.asar');
}

export function listPackagedAppFiles(archive: string): string[] {
  return asar.listPackage(archive).map((entry) => String(entry || '').replace(/\\/g, '/'));
}
