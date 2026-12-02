import test from 'node:test';
import assert from 'node:assert/strict';
import { QWEN_MODEL_ID } from '../types/workspace';
import { CPU_WASM_SESSION_OPTIONS, selectQwenRuntime } from './localLlmRuntime';

test('selects the single Qwen 1.5B Q4F16 model on the CPU/WASM backend', () => {
  const selected = selectQwenRuntime();
  assert.equal(selected.backend, 'wasm');
  assert.equal(selected.modelId, QWEN_MODEL_ID);
  assert.equal(selected.modelId, 'onnx-community/Qwen2.5-Coder-1.5B-Instruct');
  assert.equal(selected.dtype, 'q4f16');
  assert.equal(selected.runtimeLabel, 'Qwen 2.5 Coder 1.5B · Q4F16 CPU');
  assert.ok(selected.requiredStorageBytes < 1.6 * 1024 * 1024 * 1024);
});

test('uses memory-conservative sequential CPU session settings', () => {
  assert.deepEqual(CPU_WASM_SESSION_OPTIONS, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'disabled',
    enableCpuMemArena: false,
    enableMemPattern: false,
    executionMode: 'sequential',
  });
});
