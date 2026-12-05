import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveWorkspaceEntryPath } from './workspacePath';

test('places a simple new file path inside the currently browsed folder', () => {
  assert.equal(resolveWorkspaceEntryPath('src/components', 'Button.tsx'), 'src/components/Button.tsx');
});

test('places a simple new folder path inside the currently browsed folder', () => {
  assert.equal(resolveWorkspaceEntryPath('src', 'utils'), 'src/utils');
});

test('keeps an explicit nested path relative to the workspace root', () => {
  assert.equal(resolveWorkspaceEntryPath('src/components', 'public/icons'), 'public/icons');
});

test('allows a simple path at the workspace root', () => {
  assert.equal(resolveWorkspaceEntryPath('', 'README.md'), 'README.md');
});

test('rejects absolute and parent traversal paths', () => {
  assert.throws(() => resolveWorkspaceEntryPath('src', '../outside.txt'), /dot, or parent-directory/);
  assert.throws(() => resolveWorkspaceEntryPath('src', 'C:/outside.txt'), /relative path/);
  assert.throws(() => resolveWorkspaceEntryPath('src', '/outside.txt'), /relative path/);
});
