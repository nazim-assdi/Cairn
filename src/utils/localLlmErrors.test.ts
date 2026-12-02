import test from 'node:test';
import assert from 'node:assert/strict';
import { getLocalModelRuntimeError } from './localLlmErrors';

test('explains WASM memory-limit and system-memory allocation failures', () => {
  const message = getLocalModelRuntimeError(new Error('std::bad_alloc'));
  assert.match(message, /CPU\/WASM runtime could not reserve enough memory/i);
  assert.match(message, /Qwen 1\.5B model/i);
  assert.match(message, /std::bad_alloc/);
});

test('preserves non-memory runtime errors', () => {
  assert.equal(
    getLocalModelRuntimeError(new Error('WASM backend is unavailable')),
    'WASM backend is unavailable'
  );
});
