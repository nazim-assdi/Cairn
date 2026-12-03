import test from 'node:test';
import assert from 'node:assert/strict';
import { GEMMA_EXPECTED_BYTES, GEMMA_MODEL_FILE, GEMMA_MODEL_URL, GEMMA_CONTEXT_TOKENS, getCpuThreadCount, selectGemmaRuntime } from './localLlmRuntime';
import { GEMMA_MODEL_ID } from '../types/workspace';

test('selects only Gemma 3 4B Instruct Q4_K_M for native CPU', () => {
  const selected = selectGemmaRuntime();
  assert.equal(selected.backend, 'cpu');
  assert.equal(selected.modelId, GEMMA_MODEL_ID);
  assert.equal(selected.modelFile, 'gemma-3-4b-it-Q4_K_M.gguf');
  assert.equal(selected.contextTokens, GEMMA_CONTEXT_TOKENS);
  assert.equal(selected.expectedStorageBytes, GEMMA_EXPECTED_BYTES);
  assert.match(GEMMA_MODEL_URL, /ggml-org\/gemma-3-4b-it-GGUF/);
  assert.equal(GEMMA_MODEL_FILE, selected.modelFile);
});

test('caps default CPU thread count to four', () => {
  assert.equal(getCpuThreadCount(16), 4);
  assert.equal(getCpuThreadCount(4), 4);
  assert.equal(getCpuThreadCount(2), 2);
  assert.equal(getCpuThreadCount(0), 1);
});
