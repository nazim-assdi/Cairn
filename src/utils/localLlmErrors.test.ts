import test from 'node:test';
import assert from 'node:assert/strict';
import { getLocalModelRuntimeError } from './localLlmErrors';

test('explains native CPU memory allocation failures for Qwen 1.5B', () => {
  const message = getLocalModelRuntimeError(new Error('std::bad_alloc'));
  assert.match(message, /Qwen2\.5 Coder 1\.5B CPU could not reserve enough memory/i);
  assert.match(message, /4,096-token default/i);
  assert.match(message, /std::bad_alloc/);
});

test('preserves network troubleshooting details', () => {
  const message = getLocalModelRuntimeError(new Error('HTTP 403'));
  assert.match(message, /Hugging Face access/i);
  assert.match(message, /HTTP 403/);
});

test('preserves non-memory runtime errors', () => {
  assert.equal(
    getLocalModelRuntimeError(new Error('server unavailable')),
    'Qwen2.5 Coder 1.5B native CPU runtime error: server unavailable'
  );
});
