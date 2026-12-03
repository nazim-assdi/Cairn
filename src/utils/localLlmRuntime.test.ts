import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QWEN_EXPECTED_BYTES, QWEN_MODEL_FILE, QWEN_MODEL_URL,
  QWEN_CONTEXT_TOKENS, getCpuThreadCount, selectQwenRuntime,
} from './localLlmRuntime';
import { QWEN_MODEL_ID } from '../types/workspace';

test('selects only Qwen2.5 Coder 1.5B Instruct Q4_K_M for native CPU', () => {
  const selected = selectQwenRuntime();
  assert.equal(selected.backend, 'cpu');
  assert.equal(selected.modelId, QWEN_MODEL_ID);
  assert.equal(selected.modelFile, 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf');
  assert.equal(selected.contextTokens, QWEN_CONTEXT_TOKENS);
  assert.equal(selected.expectedStorageBytes, QWEN_EXPECTED_BYTES);
  assert.match(QWEN_MODEL_URL, /Qwen\/Qwen2\.5-Coder-1\.5B-Instruct-GGUF/);
  assert.equal(QWEN_MODEL_FILE, selected.modelFile);
});

test('caps default CPU thread count to four', () => {
  assert.equal(getCpuThreadCount(16), 4);
  assert.equal(getCpuThreadCount(4), 4);
  assert.equal(getCpuThreadCount(2), 2);
  assert.equal(getCpuThreadCount(0), 1);
});
