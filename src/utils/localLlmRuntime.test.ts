import test from 'node:test';
import assert from 'node:assert/strict';
import { QWEN_CPU_MODEL_ID, QWEN_MODEL_ID } from '../types/workspace';
import { CPU_WASM_SESSION_OPTIONS, selectQwenRuntime } from './localLlmRuntime';

test('selects Qwen 3B Q4F16 only when WebGPU shader-f16 is available', () => {
  const selected = selectQwenRuntime({ features: { has: (feature) => feature === 'shader-f16' } });
  assert.equal(selected.backend, 'webgpu');
  assert.equal(selected.modelId, QWEN_MODEL_ID);
  assert.equal(selected.dtype, 'q4f16');
});

test('selects compact Qwen 1.5B Q4 for normal CPU/WASM machines', () => {
  const selected = selectQwenRuntime(null);
  assert.equal(selected.backend, 'wasm');
  assert.equal(selected.modelId, QWEN_CPU_MODEL_ID);
  assert.equal(selected.dtype, 'q4');
  assert.match(selected.runtimeLabel, /1\.5B.*CPU/);
  assert.ok(selected.requiredStorageBytes < 2.2 * 1024 * 1024 * 1024);
});

test('uses memory-conservative sequential CPU session settings', () => {
  assert.deepEqual(CPU_WASM_SESSION_OPTIONS, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'basic',
    enableCpuMemArena: false,
    enableMemPattern: false,
    executionMode: 'sequential',
  });
});

test('forced CPU selection ignores an otherwise compatible WebGPU adapter', () => {
  const selected = selectQwenRuntime(
    { features: { has: (feature) => feature === 'shader-f16' } },
    true
  );
  assert.equal(selected.backend, 'wasm');
  assert.equal(selected.modelId, QWEN_CPU_MODEL_ID);
});
