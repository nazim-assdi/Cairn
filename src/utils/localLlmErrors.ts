export function getLocalModelRuntimeError(error: unknown): string {
  let message = 'Unknown local model runtime error';

  if (error instanceof Error && error.message) {
    message = error.message;
  } else if (typeof error === 'string' && error) {
    message = error;
  } else if (error && typeof error === 'object' && 'message' in error) {
    const candidate = (error as { message?: unknown }).message;
    if (typeof candidate === 'string' && candidate) message = candidate;
  } else {
    try {
      message = JSON.stringify(error) || message;
    } catch {
      // Keep the stable fallback message.
    }
  }

  const isMemoryAllocationFailure =
    /out of memory|memory allocation|allocation failed|cannot allocate|failed to allocate|oom|array buffer allocation|std::bad_alloc|bad_alloc|error_code:\s*6/i.test(
      message
    );

  if (isMemoryAllocationFailure) {
    return (
      "WebGPU could not allocate enough GPU/shared memory to create or run Qwen Q4F16 inference session. " +
      'Close GPU-heavy applications and browser tabs, restart Cairn, and retry. ' +
      'Your downloaded model files remain cached. CPU/WASM fallback is disabled. ' +
      'Details: ' + message
    );
  }

  return message;
}


export function supportsQ4F16WebGpu(
  adapter: { features?: { has: (feature: string) => boolean } } | null | undefined
): boolean {
  try {
    return adapter?.features?.has('shader-f16') === true;
  } catch {
    return false;
  }
}
