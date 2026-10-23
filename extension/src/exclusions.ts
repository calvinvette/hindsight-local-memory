const BUILT_IN_PATTERNS = [
  '**/.env',
  '**/.env.*',
  '**/*.pem',
  '**/*.key',
  '**/*.p12',
  '**/*.pfx',
  '**/*.crt',
  '**/*.cer',
  '**/id_rsa*',
  '**/id_ed25519*',
  '**/.ssh/**',
  '**/.aws/**',
  '**/.npmrc',
  '**/.netrc',
  '**/.pypirc',
  '**/*secret*',
  '**/*credential*',
  '**/node_modules/**',
  '**/.git/**',
  '**/.venv/**',
  '**/dist/**',
  '**/build/**',
  '**/out/**',
];

/** Convert a small glob dialect (`**`, `*`, `?`) to a case-insensitive RegExp over a `/` path. */
export function globToRegExp(glob: string): RegExp {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        source += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else {
        source += '[^/]*';
      }
    } else if (ch === '?') {
      source += '[^/]';
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`, 'i');
}

export function normalizePath(path: string): string {
  return path.replaceAll('\\', '/');
}

export function isExcludedPath(path: string, extraGlobs: readonly string[] = []): boolean {
  const normalized = normalizePath(path);
  return [...BUILT_IN_PATTERNS, ...extraGlobs].some((glob) => {
    try {
      return globToRegExp(normalizePath(glob)).test(normalized);
    } catch {
      return false;
    }
  });
}
