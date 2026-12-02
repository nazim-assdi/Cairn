import test from 'node:test';
import assert from 'node:assert/strict';
import { getLocalModelRuntimeError, supportsQ4F16WebGpu } from './localLlmErrors';

test('maps WebGPU std::bad_alloc to a compact CPU fallback explanation', () => {
  const message = getLocalModelRuntimeError(
    new Error("Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc"),
    'webgpu'
  );
  assert.match(message, /WebGPU could not allocate enough GPU\/shared memory/i);
  assert.match(message, /compact Qwen 1\.5B CPU\/WASM runtime/i);
  assert.match(message, /std::bad_alloc/);
});

test('maps CPU/WASM allocation failures to a system-memory explanation', () => {
  const message = getLocalModelRuntimeError(new Error('std::bad_alloc'), 'wasm');
  assert.match(message, /CPU\/WASM runtime ran out of available system memory/i);
  assert.match(message, /compact Qwen 1\.5B model/i);
});

test('preserves non-memory runtime errors', () => {
  assert.equal(
    getLocalModelRuntimeError(new Error('No compatible WebGPU adapter found'), 'webgpu'),
    'No compatible WebGPU adapter found'
  );
});

test('requires shader-f16 support for Q4F16 WebGPU execution', () => {
  assert.equal(supportsQ4F16WebGpu({ features: { has: (feature) => feature === 'shader-f16' } }), true);
  assert.equal(supportsQ4F16WebGpu({ features: { has: () => false } }), false);
  assert.equal(supportsQ4F16WebGpu(null), false);
});
