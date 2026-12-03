import { GEMMA_MODEL_ID } from '../types/workspace';

export const GEMMA_MODEL_FILE = 'gemma-3-4b-it-Q4_K_M.gguf';
export const GEMMA_MODEL_URL =
  'https://huggingface.co/ggml-org/gemma-3-4b-it-GGUF/resolve/main/gemma-3-4b-it-Q4_K_M.gguf?download=true';
export const GEMMA_EXPECTED_BYTES = 2_490_000_000;
export const GEMMA_MIN_VALID_BYTES = 2_400_000_000;
export const GEMMA_CONTEXT_TOKENS = 2048;
export const GEMMA_RUNTIME_LABEL = 'Gemma 3 4B Instruct · Q4_K_M CPU';

export interface LocalRuntimePlan {
  backend: 'cpu';
  modelId: typeof GEMMA_MODEL_ID;
  modelFile: typeof GEMMA_MODEL_FILE;
  contextTokens: number;
  runtimeLabel: string;
  expectedStorageBytes: number;
}

export function getCpuThreadCount(logicalCoreCount: number): number {
  const count = Number.isFinite(logicalCoreCount) ? Math.floor(logicalCoreCount) : 1;
  return Math.max(1, Math.min(4, count));
}

export function selectGemmaRuntime(): LocalRuntimePlan {
  return {
    backend: 'cpu',
    modelId: GEMMA_MODEL_ID,
    modelFile: GEMMA_MODEL_FILE,
    contextTokens: GEMMA_CONTEXT_TOKENS,
    runtimeLabel: GEMMA_RUNTIME_LABEL,
    expectedStorageBytes: GEMMA_EXPECTED_BYTES,
  };
}
