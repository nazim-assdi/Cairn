export type LocalRuntimeBackend = 'wasm';

export function getLocalModelRuntimeError(error: unknown): string {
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
    /out of memory|memory allocation|allocation failed|cannot allocate|failed to allocate|oom|array buffer allocation|std::bad_alloc|bad_alloc|error_code:\s*6/i.test(message);

  if (isMemoryAllocationFailure) {
    return (
      'The CPU/WASM runtime could not reserve enough memory for the Qwen 1.5B model. This can be caused by the WASM memory limit or low free system RAM. ' +
      'Close other applications, browser tabs and large files, then restart Cairn and retry. ' +
      'The model files remain cached. Details: ' + message
    );
  }
  return message;
}
