import { QWEN_MODEL_ID } from '../types/workspace';

export type LocalRuntimeBackend = 'wasm';
export interface LocalRuntimePlan {
  backend: LocalRuntimeBackend;
  modelId: typeof QWEN_MODEL_ID;
  dtype: 'q4';
  runtimeLabel: string;
  requiredStorageBytes: number;
}

export const CPU_WASM_SESSION_OPTIONS = {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'basic',
  enableCpuMemArena: false,
  enableMemPattern: false,
  executionMode: 'sequential',
} as const;

/** Cairn intentionally ships one model/runtime so ordinary CPU-only PCs work. */
export function selectQwenRuntime(): LocalRuntimePlan {
  return {
    backend: 'wasm',
    modelId: QWEN_MODEL_ID,
    dtype: 'q4',
    runtimeLabel: 'Qwen 2.5 Coder 1.5B · CPU',
    requiredStorageBytes: 2.05 * 1024 * 1024 * 1024,
  };
}
