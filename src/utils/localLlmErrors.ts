export type LocalRuntimeBackend = 'cpu';

export function getLocalModelRuntimeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || 'Unknown local model error');
  if (/bad_alloc|out of memory|allocation failed|not enough memory|insufficient memory/i.test(message)) {
    return (
      'Qwen2.5 Coder 1.5B CPU could not reserve enough memory. Close large applications, ' +
      'keep the context at its 4,096-token default, and restart Cairn. ' +
      'The downloaded model file is preserved. Details: ' + message
    );
  }
  if (/fetch failed|network|enotfound|econn|timed out|403|401/i.test(message)) {
    return (
      'Cairn could not download or reach the Qwen model. Check your internet connection ' +
      'and Hugging Face access, then retry. Any completed download data is preserved. Details: ' + message
    );
  }
  return 'Qwen2.5 Coder 1.5B native CPU runtime error: ' + message;
}
