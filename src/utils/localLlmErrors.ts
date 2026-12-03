export type LocalRuntimeBackend = 'cpu';

export function getLocalModelRuntimeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || 'Unknown local model error');
  if (/bad_alloc|out of memory|allocation failed|not enough memory|insufficient memory/i.test(message)) {
    return (
      'Gemma 3 4B CPU could not reserve enough memory. Close large applications, ' +
      'keep the context at its 2,048-token default, and restart Cairn. ' +
      'The downloaded model file is preserved. Details: ' + message
    );
  }
  if (/fetch failed|network|enotfound|econn|timed out|403|401/i.test(message)) {
    return (
      'Cairn could not download or reach the Gemma 3 4B model. Check your internet connection ' +
      'and Hugging Face model access, then retry. Any completed download data is preserved. Details: ' + message
    );
  }
  return 'Gemma 3 4B native CPU runtime error: ' + message;
}
