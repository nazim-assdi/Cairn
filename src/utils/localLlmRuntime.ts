import { QWEN_MODEL_ID } from '../types/workspace';

export type LocalRuntimeBackend = 'wasm';
export interface LocalRuntimePlan {
  backend: LocalRuntimeBackend;
  modelId: typeof QWEN_MODEL_ID;
  dtype: 'q4f16';
  runtimeLabel: string;
  requiredStorageBytes: number;
}

export const CPU_WASM_SESSION_OPTIONS = {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'disabled',
  enableCpuMemArena: false,
  enableMemPattern: false,
  executionMode: 'sequential',
} as const;

/** Cairn intentionally ships one model/runtime so ordinary CPU-only PCs work. */
export function selectQwenRuntime(): LocalRuntimePlan {
  return {
    backend: 'wasm',
    modelId: QWEN_MODEL_ID,
    dtype: 'q4f16',
    runtimeLabel: 'Qwen 2.5 Coder 1.5B · Q4F16 CPU',
    requiredStorageBytes: 1.5 * 1024 * 1024 * 1024,
  };
}
