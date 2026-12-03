import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSuggestedCode } from './agentCode';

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
