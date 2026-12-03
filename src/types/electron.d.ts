export {};

declare global {
  interface Window {
    cairnLlm?: {
      load(): Promise<void>;
      generate(payload: {
        requestId: string;
        messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
        maxNewTokens: number;
        temperature: number;
      }): Promise<string>;
      interrupt(): void;
      onEvent(listener: (event: {
        type: 'status' | 'progress' | 'ready' | 'error' | 'token';
        progress?: number;
        message?: string;
        error?: string;
        runtimeLabel?: string;
        requestId?: string;
        text?: string;
      }) => void): () => void;
    };
  }
}
