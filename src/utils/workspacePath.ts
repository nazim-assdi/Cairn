export function resolveWorkspaceEntryPath(currentFolder: string, input: string): string {
  const value = String(input || '').trim().replace(/\\/g, '/');
  if (!value || value.startsWith('/') || /^[A-Za-z]:/.test(value) || value.includes('\0')) {
    throw new Error('Enter a relative path inside the selected workspace.');
  }
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Path must not contain empty, dot, or parent-directory segments.');
  }
  const current = String(currentFolder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!value.includes('/') && current) return current + '/' + value;
  return value;
}
