import test from 'node:test';
import assert from 'node:assert/strict';
import { getLocalModelRuntimeError } from './localLlmErrors';

test('explains native CPU memory allocation failures for Gemma 3 4B', () => {
  const message = getLocalModelRuntimeError(new Error('std::bad_alloc'));
  assert.match(message, /Gemma 3 4B CPU could not reserve enough memory/i);
  assert.match(message, /2,048-token default/i);
  assert.match(message, /std::bad_alloc/);
});

test('preserves network troubleshooting details', () => {
  const message = getLocalModelRuntimeError(new Error('HTTP 403'));
  assert.match(message, /Hugging Face model access/i);
  assert.match(message, /HTTP 403/);
});

test('preserves non-memory runtime errors', () => {
  assert.equal(getLocalModelRuntimeError(new Error('server unavailable')), 'Gemma 3 4B native CPU runtime error: server unavailable');
});
