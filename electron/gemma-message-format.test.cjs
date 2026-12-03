const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeGemmaMessages, fitGemmaMessagesToContext } = require('./gemma-message-format.cjs');

test('folds system instructions into the first user turn', () => {
  const actual = normalizeGemmaMessages([
    { role: 'system', content: 'Be a careful coding assistant.' },
    { role: 'user', content: 'Fix this bug.' },
    { role: 'assistant', content: 'I will inspect it.' },
  ]);
  assert.deepEqual(actual.map((item) => item.role), ['user', 'assistant']);
  assert.match(actual[0].content, /Be a careful coding assistant/);
  assert.match(actual[0].content, /Fix this bug/);
});

test('merges repeated roles so Gemma receives an alternating conversation', () => {
  const actual = normalizeGemmaMessages([
    { role: 'user', content: 'First message' },
    { role: 'user', content: 'Second message' },
    { role: 'assistant', content: 'First answer' },
    { role: 'assistant', content: 'Continuation' },
    { role: 'user', content: 'Next question' },
  ]);
  assert.deepEqual(actual.map((item) => item.role), ['user', 'assistant', 'user']);
  assert.match(actual[0].content, /First message[\s\S]*Second message/);
  assert.match(actual[1].content, /First answer[\s\S]*Continuation/);
});

test('repairs a conversation that starts with an assistant message', () => {
  const actual = normalizeGemmaMessages([
    { role: 'assistant', content: 'Earlier answer' },
    { role: 'user', content: 'Follow-up' },
  ]);
  assert.deepEqual(actual.map((item) => item.role), ['user', 'assistant', 'user']);
});

test('ignores unsupported roles and empty messages', () => {
  const actual = normalizeGemmaMessages([
    { role: 'tool', content: 'internal result' },
    { role: 'system', content: 'Use Bengali when the user does.' },
    { role: 'user', content: '' },
    { role: 'user', content: 'Hi' },
  ]);
  assert.equal(actual.length, 1);
  assert.equal(actual[0].role, 'user');
  assert.match(actual[0].content, /Hi/);
});


test('fits recent coding requests into a context budget without losing system instructions', () => {
  const actual = fitGemmaMessagesToContext([
    { role: 'system', content: 'System rule: never invent test results. Follow the user task.' },
    { role: 'user', content: 'Old request '.repeat(90) },
    { role: 'assistant', content: 'Old answer '.repeat(90) },
    { role: 'user', content: 'CURRENT REQUEST: fix the context overflow.' },
  ], 240);
  const joined = actual.map((item) => item.content).join('\n');
  assert.match(joined, /System rule: never invent test results/);
  assert.match(joined, /CURRENT REQUEST: fix the context overflow/);
  assert.doesNotMatch(joined, /Old request/);
});

test('compacts oversized project context while preserving its beginning and latest end', () => {
  const projectContext = 'PROJECT HEADER: '.repeat(200) + 'LATEST FILE FOOTER: keep this detail';
  const actual = fitGemmaMessagesToContext([
    { role: 'system', content: 'Coding rules.\n\n' + projectContext },
    { role: 'user', content: 'Use the selected project context.' },
  ], 1800);
  const joined = actual.map((item) => item.content).join('\n');
  assert.match(joined, /Coding rules/);
  assert.match(joined, /PROJECT HEADER/);
  assert.match(joined, /LATEST FILE FOOTER/);
  assert.match(joined, /Middle project context omitted/);
});
