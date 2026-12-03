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

export const QWEN_MODEL_ID = 'Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF:Q4_K_M' as const;
export type AiEngineId = typeof QWEN_MODEL_ID;
export type NeuralModelStatus = 'idle' | 'loading' | 'ready' | 'error';
