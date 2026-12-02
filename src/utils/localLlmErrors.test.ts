import test from 'node:test';
import assert from 'node:assert/strict';
import { getLocalModelRuntimeError } from './localLlmErrors';

test('maps CPU/WASM allocation failures to a system-memory explanation', () => {
  const message = getLocalModelRuntimeError(new Error('std::bad_alloc'));
  assert.match(message, /CPU\/WASM runtime ran out of available system memory/i);
  assert.match(message, /Qwen 1\.5B Q4 model/i);
  assert.match(message, /std::bad_alloc/);
});

test('preserves non-memory runtime errors', () => {
  assert.equal(
    getLocalModelRuntimeError(new Error('WASM backend is unavailable')),
    'WASM backend is unavailable'
  );
});
