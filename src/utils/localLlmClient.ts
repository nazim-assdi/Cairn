import { AiEngineId, NeuralModelStatus, QWEN_MODEL_ID } from '../types/workspace';
import { LocalRuntimeBackend } from './localLlmErrors';

export interface LocalLlmStateEvent {
  status: NeuralModelStatus;
  modelId: AiEngineId;
  backend?: LocalRuntimeBackend;
  runtimeLabel?: string;
  progress: number;
  message?: string;
}

type WorkerOutMessage =
  | { type: 'status'; message: string; progress: number; backend?: LocalRuntimeBackend }
  | { type: 'progress'; progress: number; file?: string; message?: string; backend?: LocalRuntimeBackend }
  | { type: 'ready'; modelId: string; backend: LocalRuntimeBackend; runtimeLabel: string }
  | { type: 'error'; error: string }
  | { type: 'token'; requestId: string; text: string }
  | { type: 'done'; requestId: string; text: string }
  | { type: 'gen-error'; requestId: string; error: string };

interface ActiveGeneration {
  requestId: string;
  text: string;
  onToken: (fullText: string) => void;
  resolve: (finalText: string) => void;
  reject: (err: Error) => void;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  maxNewTokens: number;
  temperature: number;
  sent: boolean;
}

const RUNTIME_LABEL = 'Qwen 2.5 Coder 1.5B · CPU';

export class LocalLlmBridge {
  private worker: Worker | null = null;
  private onState: (event: LocalLlmStateEvent) => void;
  private currentModelId: AiEngineId = QWEN_MODEL_ID;
  private readyModelId: AiEngineId | null = null;
  private runtimeLabel = RUNTIME_LABEL;
  private activeGen: ActiveGeneration | null = null;

  constructor(onState: (event: LocalLlmStateEvent) => void) { this.onState = onState; }

  private reportError(message: string) {
    this.readyModelId = null;
    this.onState({
      status: 'error',
      modelId: this.currentModelId,
      backend: 'wasm',
      runtimeLabel: this.runtimeLabel,
      progress: 0,
      message,
    });
  }

  private failActiveGeneration(message: string) {
    if (!this.activeGen) return;
    const generation = this.activeGen;
    this.activeGen = null;
    generation.reject(new Error(message));
  }

  private sendActiveGeneration(worker: Worker) {
    const generation = this.activeGen;
    if (!generation || generation.sent || this.worker !== worker) return;
    generation.sent = true;
    generation.text = '';
    try {
      worker.postMessage({
        type: 'generate',
        requestId: generation.requestId,
        messages: generation.messages,
        maxNewTokens: Math.min(generation.maxNewTokens, 256),
        temperature: generation.temperature,
      });
    } catch (error) {
      generation.sent = false;
      this.activeGen = null;
      generation.reject(error instanceof Error ? error : new Error('Unable to send prompt to Qwen.'));
    }
  }

  private handleWorkerFailure(worker: Worker, message: string) {
    if (this.worker !== worker) return;
    worker.terminate();
    this.worker = null;
    this.reportError('CPU/WASM Qwen 1.5B worker stopped. Retry the local model. ' + message);
    this.failActiveGeneration(message);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/localLlm.worker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to start the local AI worker.';
      this.reportError(message);
      throw new Error(message);
    }

    worker.addEventListener('message', (event: MessageEvent<WorkerOutMessage>) => {
      if (this.worker !== worker) return;
      const msg = event.data;
      if (msg.type === 'status' || msg.type === 'progress') {
        this.onState({
          status: 'loading',
          modelId: this.currentModelId,
          backend: 'wasm',
          runtimeLabel: this.runtimeLabel,
          progress: msg.progress,
          message: msg.message || ('file' in msg && msg.file ? 'Loading ' + msg.file.split('/').pop() + ' (' + msg.progress + '%)' : 'Loading Qwen 1.5B model (' + msg.progress + '%)'),
        });
      } else if (msg.type === 'ready') {
        this.readyModelId = this.currentModelId;
        this.runtimeLabel = msg.runtimeLabel;
        this.onState({
          status: 'ready',
          modelId: this.currentModelId,
          backend: 'wasm',
          runtimeLabel: msg.runtimeLabel,
          progress: 100,
          message: 'Ready offline · ' + msg.runtimeLabel + ' · model cache enabled.',
        });
        this.sendActiveGeneration(worker);
      } else if (msg.type === 'error') {
        if (this.worker === worker) { worker.terminate(); this.worker = null; }
        this.reportError(msg.error);
        this.failActiveGeneration(msg.error);
      } else if (msg.type === 'token' && this.activeGen?.requestId === msg.requestId) {
        this.activeGen.text += msg.text;
        this.activeGen.onToken(this.activeGen.text);
      } else if (msg.type === 'done' && this.activeGen?.requestId === msg.requestId) {
        const generation = this.activeGen;
        this.activeGen = null;
        generation.resolve(msg.text);
      } else if (msg.type === 'gen-error' && this.activeGen?.requestId === msg.requestId) {
        const generation = this.activeGen;
        this.activeGen = null;
        generation.reject(new Error(msg.error));
      }
    });

    worker.addEventListener('error', (event: ErrorEvent) => {
      this.handleWorkerFailure(worker, event.message || 'The local Qwen worker crashed while loading or running the model.');
    });
    worker.addEventListener('messageerror', () => {
      this.handleWorkerFailure(worker, 'The local Qwen worker returned an unreadable message. Retry to start it again.');
    });
    this.worker = worker;
    return worker;
  }

  loadModel(_modelId: AiEngineId = QWEN_MODEL_ID) {
    this.failActiveGeneration('The model was restarted while a response was generating.');
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.currentModelId = QWEN_MODEL_ID;
    this.readyModelId = null;
    this.runtimeLabel = RUNTIME_LABEL;
    this.onState({
      status: 'loading',
      modelId: QWEN_MODEL_ID,
      backend: 'wasm',
      runtimeLabel: RUNTIME_LABEL,
      progress: 1,
      message: 'Loading the single Qwen 2.5 Coder 1.5B Q4 model on CPU/WASM...',
    });
    try {
      this.ensureWorker().postMessage({ type: 'load', modelId: QWEN_MODEL_ID });
    } catch (error) {
      this.reportError(error instanceof Error ? error.message : 'Unable to start the Qwen 1.5B CPU/WASM runtime.');
    }
  }

  generate(
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
    onToken: (fullText: string) => void,
    options?: { maxNewTokens?: number; temperature?: number }
  ): Promise<string> {
    if (this.readyModelId !== this.currentModelId) {
      return Promise.reject(new Error('The Qwen 1.5B CPU/WASM runtime is still loading. Wait for Ready offline before sending a prompt.'));
    }
    let worker: Worker;
    try { worker = this.ensureWorker(); } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('Unable to start the Qwen worker.'));
    }
    if (this.activeGen) return Promise.reject(new Error('A local Qwen response is already running.'));

    const requestId = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    return new Promise((resolve, reject) => {
      this.activeGen = {
        requestId, text: '', onToken, resolve, reject, messages,
        maxNewTokens: Math.min(options?.maxNewTokens ?? 192, 256),
        temperature: options?.temperature ?? 0.2,
        sent: false,
      };
      this.sendActiveGeneration(worker);
    });
  }

  interrupt() {
    if (this.worker) {
      try { this.worker.postMessage({ type: 'interrupt' }); } catch { /* worker shutting down */ }
    }
  }

  dispose() {
    this.failActiveGeneration('Cairn closed the local AI runtime.');
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.readyModelId = null;
  }
}
