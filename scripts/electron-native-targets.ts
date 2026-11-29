const ARCH_BY_CODE: Record<number, string> = {
  0: 'ia32',
  1: 'x64',
  2: 'armv7l',
  3: 'arm64',
  4: 'universal'
};

export function normalizeArch(raw: unknown): string {
  if (typeof raw === 'number') return ARCH_BY_CODE[raw] || 'unknown';
  if (typeof raw === 'string') return raw;
  return 'unknown';
}

export function pickLanceNativePackage(platform: string, arch: string): string | null {
  if (platform === 'win32' && arch === 'x64') return '@lancedb/lancedb-win32-x64-msvc';
  if (platform === 'win32' && arch === 'arm64') return '@lancedb/lancedb-win32-arm64-msvc';
  if (platform === 'linux' && arch === 'x64') return '@lancedb/lancedb-linux-x64-gnu';
  if (platform === 'linux' && arch === 'arm64') return '@lancedb/lancedb-linux-arm64-gnu';
  return null;
}

const RIPGREP_TARGETS = new Set([
  '@vscode/ripgrep-darwin-arm64',
  '@vscode/ripgrep-darwin-x64',
  '@vscode/ripgrep-linux-arm',
  '@vscode/ripgrep-linux-arm64',
  '@vscode/ripgrep-linux-ia32',
  '@vscode/ripgrep-linux-ppc64',
  '@vscode/ripgrep-linux-riscv64',
  '@vscode/ripgrep-linux-s390x',
  '@vscode/ripgrep-linux-x64',
  '@vscode/ripgrep-win32-arm64',
  '@vscode/ripgrep-win32-ia32',
  '@vscode/ripgrep-win32-x64'
]);

export function pickRipgrepPackage(platform: string, arch: string): string | null {
  const pkg = `@vscode/ripgrep-${platform}-${arch}`;
  return RIPGREP_TARGETS.has(pkg) ? pkg : null;
}

export function ripgrepBinaryName(platform: string): string {
  return platform === 'win32' ? 'rg.exe' : 'rg';
}
