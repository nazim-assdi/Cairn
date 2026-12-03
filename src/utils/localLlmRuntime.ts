import { QWEN_MODEL_ID } from '../types/workspace';

export const QWEN_MODEL_FILE = 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf';
export const QWEN_MODEL_URL =
  'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf?download=true';
export const QWEN_EXPECTED_BYTES = 1_120_000_000;
export const QWEN_MIN_VALID_BYTES = 1_050_000_000;
export const QWEN_CONTEXT_TOKENS = 4096;
export const QWEN_RUNTIME_LABEL = 'Qwen2.5 Coder 1.5B Instruct · Q4_K_M CPU';

export interface LocalRuntimePlan {
  backend: 'cpu';
  modelId: typeof QWEN_MODEL_ID;
  modelFile: typeof QWEN_MODEL_FILE;
  contextTokens: number;
  runtimeLabel: string;
  expectedStorageBytes: number;
}

export function getCpuThreadCount(logicalCoreCount: number): number {
  const count = Number.isFinite(logicalCoreCount) ? Math.floor(logicalCoreCount) : 1;
  return Math.max(1, Math.min(4, count));
}

export function selectQwenRuntime(): LocalRuntimePlan {
  return {
    backend: 'cpu',
    modelId: QWEN_MODEL_ID,
    modelFile: QWEN_MODEL_FILE,
    contextTokens: QWEN_CONTEXT_TOKENS,
    runtimeLabel: QWEN_RUNTIME_LABEL,
    expectedStorageBytes: QWEN_EXPECTED_BYTES,
  };
}
