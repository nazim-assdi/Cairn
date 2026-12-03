export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export const GEMMA_MODEL_ID = 'ggml-org/gemma-3-4b-it-GGUF:Q4_K_M' as const;
export type AiEngineId = typeof GEMMA_MODEL_ID;
export type NeuralModelStatus = 'idle' | 'loading' | 'ready' | 'error';
