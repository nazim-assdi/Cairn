import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSuggestedCode, extractSuggestedFiles } from './agentCode';

test('extracts the final fenced code block and preserves its contents', () => {
  const answer = 'Here is the fix:\n\n```ts\nconst answer = 42;\nconsole.log(answer);\n```\n';
  assert.equal(extractSuggestedCode(answer), 'const answer = 42;\nconsole.log(answer);');
});

test('returns null when the answer has no fenced code block', () => {
  assert.equal(extractSuggestedCode('I would inspect the project first.'), null);
});

test('uses the last code block when an answer contains examples and final code', () => {
  const answer = '```js\nconst old = true;\n```\nFinal version:\n```js\nconst current = true;\n```';
  assert.equal(extractSuggestedCode(answer), 'const current = true;');
});


test('extracts multiple path-labelled complete file blocks for workspace apply', () => {
  const answer = [
    'I will update two files.',
    '### FILE: src/App.tsx',
    '\x60\x60\x60tsx',
    'export default function App() { return null; }',
    '\x60\x60\x60',
    '### FILE: src/utils/helper.ts',
    '\x60\x60\x60ts',
    'export const helper = true;',
    '\x60\x60\x60',
  ].join('\n');
  assert.deepEqual(extractSuggestedFiles(answer), [
    { path: 'src/App.tsx', content: 'export default function App() { return null; }' },
    { path: 'src/utils/helper.ts', content: 'export const helper = true;' },
  ]);
});

test('ignores ordinary code blocks without an explicit file path', () => {
  assert.deepEqual(extractSuggestedFiles('ordinary code block'), []);
});

test('limits path-labelled workspace changes to five files', () => {
  const answer = Array.from({ length: 7 }, (_, index) =>
    '### FILE: src/file' + index + '.ts\n\x60\x60\x60ts\nexport const value' + index + ' = ' + index + ';\n\x60\x60\x60'
  ).join('\n');
  assert.equal(extractSuggestedFiles(answer).length, 5);
});
