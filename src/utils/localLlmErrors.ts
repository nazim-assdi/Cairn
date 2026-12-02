export type LocalRuntimeBackend = 'webgpu' | 'wasm';

export function getLocalModelRuntimeError(error: unknown, backend: LocalRuntimeBackend = 'webgpu'): string {
  let message = 'Unknown local model runtime error';
  if (error instanceof Error && error.message) message = error.message;
  else if (typeof error === 'string' && error) message = error;
  else if (error && typeof error === 'object' && 'message' in error) {
    const candidate = (error as { message?: unknown }).message;
    if (typeof candidate === 'string' && candidate) message = candidate;
  } else {
    try { message = JSON.stringify(error) || message; } catch { /* stable fallback */ }
  }

  const isMemoryAllocationFailure =
    /out of memory|memory allocation|allocation failed|cannot allocate|failed to allocate|oom|array buffer allocation|std::bad_alloc|bad_alloc|error_code:\\s*6/i.test(message);

  if (isMemoryAllocationFailure && backend === 'wasm') {
    return (
      'The CPU/WASM runtime ran out of available system memory while loading or running the compact Qwen 1.5B model. ' +
      'Close other applications, browser tabs and large files, then restart Cairn and retry. ' +
      'The model files remain cached. Details: ' + message
    );
  }
  if (isMemoryAllocationFailure) {
    return (
      "WebGPU could not allocate enough GPU/shared memory for Qwen's 3B inference session. " +
      'Cairn will switch to its compact Qwen 1.5B CPU/WASM runtime. Details: ' + message
    );
  }
  return message;
}

export interface WebGpuAdapterFeatures {
  features?: { has: (feature: string) => boolean };
}

export function supportsQ4F16WebGpu(adapter: WebGpuAdapterFeatures | null | undefined): boolean {
  try { return adapter?.features?.has('shader-f16') === true; } catch { return false; }
}
