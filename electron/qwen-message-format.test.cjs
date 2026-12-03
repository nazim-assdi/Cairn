const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeQwenMessages } = require('./qwen-message-format.cjs');

test('preserves system instructions in the system role', () => {
  const actual = normalizeQwenMessages([
    { role: 'system', content: 'Be a careful coding assistant.' },
    { role: 'user', content: 'Fix this bug.' },
  ]);
  assert.deepEqual(actual.map((item) => item.role), ['system', 'user']);
  assert.match(actual[0].content, /careful coding assistant/);
});

test('merges adjacent turns with the same role without changing turn order', () => {
  const actual = normalizeQwenMessages([
    { role: 'system', content: 'Follow instructions.' },
    { role: 'user', content: 'First message' },
    { role: 'user', content: 'Second message' },
    { role: 'assistant', content: 'First answer' },
    { role: 'assistant', content: 'Continuation' },
    { role: 'user', content: 'Next question' },
  ]);
  assert.deepEqual(actual.map((item) => item.role), ['system', 'user', 'assistant', 'user']);
  assert.match(actual[1].content, /First message[\s\S]*Second message/);
  assert.match(actual[2].content, /First answer[\s\S]*Continuation/);
});

test('repairs a conversation beginning with an assistant message', () => {
  const actual = normalizeQwenMessages([
    { role: 'assistant', content: 'Earlier answer' },
    { role: 'user', content: 'Follow-up' },
  ]);
  assert.deepEqual(actual.map((item) => item.role), ['user', 'assistant', 'user']);
});

test('ignores tool roles and empty messages', () => {
  const actual = normalizeQwenMessages([
    { role: 'tool', content: 'internal result' },
    { role: 'system', content: 'Use concise answers.' },
    { role: 'user', content: '' },
    { role: 'user', content: 'Hello' },
  ]);
  assert.deepEqual(actual.map((item) => item.role), ['system', 'user']);
  assert.match(actual[1].content, /Hello/);
});
