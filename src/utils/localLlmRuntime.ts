import { QWEN_CPU_MODEL_ID, QWEN_MODEL_ID } from '../types/workspace';
import { supportsQ4F16WebGpu, WebGpuAdapterFeatures } from './localLlmErrors';

export type LocalRuntimeBackend = 'webgpu' | 'wasm';
export interface LocalRuntimePlan {
  backend: LocalRuntimeBackend;
  modelId: string;
  dtype: 'q4f16' | 'q4';
  runtimeLabel: string;
  requiredStorageBytes: number;
}

export const CPU_WASM_SESSION_OPTIONS = {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'basic',
  enableCpuMemArena: false,
  enableMemPattern: false,
  executionMode: 'sequential',
};

export function selectQwenRuntime(
  adapter: WebGpuAdapterFeatures | null | undefined,
  forceCpu = false
): LocalRuntimePlan {
  if (!forceCpu && supportsQ4F16WebGpu(adapter)) {
    return {
      backend: 'webgpu',
      modelId: QWEN_MODEL_ID,
      dtype: 'q4f16',
      runtimeLabel: 'Qwen 2.5 Coder 3B · WebGPU',
      requiredStorageBytes: 2.5 * 1024 * 1024 * 1024,
    };
  }
  return {
    backend: 'wasm',
    modelId: QWEN_CPU_MODEL_ID,
    dtype: 'q4',
    runtimeLabel: 'Qwen 2.5 Coder 1.5B · CPU',
    requiredStorageBytes: 2.05 * 1024 * 1024 * 1024,
  };
}
