import { AiEngineId, QWEN_MODEL_ID, NeuralModelStatus } from '../types/workspace';
import { getLocalModelRuntimeError, LocalRuntimeBackend } from './localLlmErrors';

export interface LocalLlmStateEvent {
  status: NeuralModelStatus;
  modelId: AiEngineId;
  backend?: LocalRuntimeBackend;
  runtimeLabel?: string;
  progress: number;
  message?: string;
}

interface ActiveGeneration {
  requestId: string;
  text: string;
  onToken: (fullText: string) => void;
  resolve: (finalText: string) => void;
  reject: (err: Error) => void;
}

export interface LocalLlmApi {
  load(): Promise<void>;
  generate(payload: {
    requestId: string;
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
    maxNewTokens: number;
    temperature: number;
  }): Promise<string>;
  interrupt(): void;
  onEvent(listener: (event: any) => void): () => void;
}

const RUNTIME_LABEL = 'Qwen2.5 Coder 1.5B Instruct · Q4_K_M CPU';

export class LocalLlmBridge {
  private readonly api: LocalLlmApi | undefined;
  private readonly unsubscribe?: () => void;
  private onState: (event: LocalLlmStateEvent) => void;
  private currentModelId: AiEngineId = QWEN_MODEL_ID;
  private readyModelId: AiEngineId | null = null;
  private activeGen: ActiveGeneration | null = null;

  constructor(onState: (event: LocalLlmStateEvent) => void, api?: LocalLlmApi) {
    this.onState = onState;
    this.api = api ?? (typeof window !== 'undefined' ? window.cairnLlm : undefined);
    this.unsubscribe = this.api?.onEvent((event) => this.handleRuntimeEvent(event));
  }

  private reportError(error: unknown) {
    const message = getLocalModelRuntimeError(error);
    this.readyModelId = null;
    this.onState({
      status: 'error',
      modelId: this.currentModelId,
      backend: 'cpu',
      runtimeLabel: RUNTIME_LABEL,
      progress: 0,
      message,
    });
    this.failActiveGeneration(message);
  }

  private failActiveGeneration(message: string) {
    if (!this.activeGen) return;
    const generation = this.activeGen;
    this.activeGen = null;
    generation.reject(new Error(message));
  }

  private handleRuntimeEvent(event: any) {
    if (!event || typeof event !== 'object') return;
    if (event.type === 'status' || event.type === 'progress') {
      this.onState({
        status: 'loading',
        modelId: this.currentModelId,
        backend: 'cpu',
        runtimeLabel: RUNTIME_LABEL,
        progress: Number.isFinite(event.progress) ? event.progress : 0,
        message: typeof event.message === 'string' ? event.message : 'Preparing Qwen2.5 Coder 1.5B on the CPU...',
      });
    } else if (event.type === 'ready') {
      this.readyModelId = this.currentModelId;
      this.onState({
        status: 'ready',
        modelId: this.currentModelId,
        backend: 'cpu',
        runtimeLabel: event.runtimeLabel || RUNTIME_LABEL,
        progress: 100,
        message: 'Ready offline · ' + (event.runtimeLabel || RUNTIME_LABEL) + ' · local model file saved.',
      });
    } else if (event.type === 'error') {
      this.reportError(event.error || 'The Qwen2.5 Coder 1.5B CPU runtime could not start.');
    } else if (event.type === 'token' && typeof event.text === 'string') {
      const generation = this.activeGen;
      if (generation && generation.requestId === event.requestId) {
        generation.text += event.text;
        generation.onToken(generation.text);
      }
    }
  }

  loadModel(_modelId: AiEngineId = QWEN_MODEL_ID) {
    this.failActiveGeneration('The model was restarted while a response was generating.');
    this.currentModelId = QWEN_MODEL_ID;
    this.readyModelId = null;
    this.onState({
      status: 'loading',
      modelId: QWEN_MODEL_ID,
      backend: 'cpu',
      runtimeLabel: RUNTIME_LABEL,
      progress: 1,
      message: 'Preparing Qwen2.5 Coder 1.5B Instruct Q4_K_M on the native CPU engine...',
    });
    if (!this.api) {
      this.reportError('The secure Cairn desktop AI bridge is unavailable. Run the Windows desktop installer, not the browser-only preview.');
      return;
    }
    void this.api.load().catch((error) => this.reportError(error));
  }

  generate(
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
    onToken: (fullText: string) => void,
    options?: { maxNewTokens?: number; temperature?: number }
  ): Promise<string> {
    if (this.readyModelId !== this.currentModelId) {
      return Promise.reject(new Error('The Qwen2.5 Coder 1.5B native CPU runtime is still loading. Wait for Ready offline before sending a prompt.'));
    }
    if (!this.api) return Promise.reject(new Error('The secure Cairn desktop AI bridge is unavailable.'));
    if (this.activeGen) return Promise.reject(new Error('A Qwen2.5 Coder 1.5B response is already running.'));

    const requestId = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    return new Promise((resolve, reject) => {
      const generation: ActiveGeneration = { requestId, text: '', onToken, resolve, reject };
      this.activeGen = generation;
      void this.api!.generate({
        requestId,
        messages,
        maxNewTokens: Math.min(Math.max(1, options?.maxNewTokens ?? 192), 256),
        temperature: Math.max(0, Math.min(2, options?.temperature ?? 0.25)),
      }).then((finalText) => {
        if (this.activeGen?.requestId !== requestId) return;
        this.activeGen = null;
        if (!generation.text && finalText) generation.onToken(finalText);
        generation.resolve(finalText);
      }).catch((error) => {
        if (this.activeGen?.requestId !== requestId) return;
        this.activeGen = null;
        reject(error instanceof Error ? error : new Error(getLocalModelRuntimeError(error)));
      });
    });
  }

  interrupt() {
    this.api?.interrupt();
  }

  dispose() {
    this.failActiveGeneration('Cairn closed the local AI runtime.');
    this.unsubscribe?.();
    this.readyModelId = null;
  }
}
