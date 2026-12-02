import test from 'node:test';
import assert from 'node:assert/strict';
import { getLocalModelRuntimeError } from './localLlmErrors';

test('maps std::bad_alloc session errors to a WebGPU memory explanation', () => {
  const message = getLocalModelRuntimeError(
    new Error("Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc")
  );
  assert.match(message, /WebGPU could not allocate enough GPU\/shared memory/i);
  assert.match(message, /CPU\/WASM fallback is disabled/i);
  assert.match(message, /std::bad_alloc/);
});

test('maps common allocation errors to a useful WebGPU message', () => {
  const message = getLocalModelRuntimeError('Out of memory while creating session');
  assert.match(message, /WebGPU could not allocate enough GPU\/shared memory/i);
});

test('preserves non-memory runtime errors', () => {
  assert.equal(
    getLocalModelRuntimeError(new Error('No compatible WebGPU adapter found')),
    'No compatible WebGPU adapter found'
  );
});


test('requires shader-f16 support for Q4F16 WebGPU execution', async () => {
  const { supportsQ4F16WebGpu } = await import('./localLlmErrors');
  assert.equal(supportsQ4F16WebGpu({ features: { has: (feature) => feature === 'shader-f16' } }), true);
  assert.equal(supportsQ4F16WebGpu({ features: { has: () => false } }), false);
  assert.equal(supportsQ4F16WebGpu(null), false);
});
