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
  | { type: 'fallback'; reason: string; requestId?: string }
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

const CPU_RUNTIME_LABEL = 'Qwen 2.5 Coder 1.5B · CPU';

export class LocalLlmBridge {
  private worker: Worker | null = null;
  private onState: (event: LocalLlmStateEvent) => void;
  private currentModelId: AiEngineId = QWEN_MODEL_ID;
  private readyModelId: AiEngineId | null = null;
  private activeBackend: LocalRuntimeBackend | null = null;
  private runtimeLabel = 'Qwen 2.5 Coder';
  private cpuFallbackStarted = false;
  private activeGen: ActiveGeneration | null = null;

  constructor(onState: (event: LocalLlmStateEvent) => void) { this.onState = onState; }

  private reportError(message: string) {
    this.readyModelId = null;
    this.activeBackend = null;
    this.onState({
      status: 'error',
      modelId: this.currentModelId,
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
        maxNewTokens: generation.maxNewTokens,
        temperature: generation.temperature,
      });
    } catch (error) {
      generation.sent = false;
      this.activeGen = null;
      generation.reject(error instanceof Error ? error : new Error('Unable to send prompt to Qwen.'));
    }
  }

  private switchToCpu(worker: Worker, reason: string, requestId?: string) {
    if (this.worker !== worker) return;
    if (this.cpuFallbackStarted || this.activeBackend === 'wasm') {
      worker.terminate();
      this.worker = null;
      this.reportError(reason);
      this.failActiveGeneration(reason);
      return;
    }
    if (requestId && this.activeGen && this.activeGen.requestId !== requestId) {
      this.failActiveGeneration('The WebGPU runtime failed while a different request was active.');
    } else if (this.activeGen) {
      this.activeGen.text = '';
      this.activeGen.sent = false;
      this.activeGen.onToken('');
    }

    this.cpuFallbackStarted = true;
    this.readyModelId = null;
    this.activeBackend = null;
    worker.terminate();
    this.worker = null;
    this.runtimeLabel = CPU_RUNTIME_LABEL;
    this.onState({
      status: 'loading',
      modelId: this.currentModelId,
      backend: 'wasm',
      runtimeLabel: this.runtimeLabel,
      progress: 1,
      message: 'WebGPU could not start or complete inference. Switching to the compact CPU/WASM model. ' + reason,
    });

    try {
      const cpuWorker = this.ensureWorker();
      cpuWorker.postMessage({ type: 'load', modelId: this.currentModelId, backend: 'wasm' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to start CPU/WASM runtime.';
      this.reportError(message);
      this.failActiveGeneration(message);
    }
  }

  private handleWorkerFailure(worker: Worker, message: string) {
    if (this.worker !== worker) return;
    if (!this.cpuFallbackStarted && this.activeBackend !== 'wasm') {
      this.switchToCpu(worker, message);
      return;
    }
    worker.terminate();
    this.worker = null;
    this.reportError('CPU/WASM local model worker stopped. Retry the local model. ' + message);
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
        if (msg.backend) {
          this.activeBackend = msg.backend;
          if (msg.backend === 'wasm') this.cpuFallbackStarted = true;
        }
        this.onState({
          status: 'loading',
          modelId: this.currentModelId,
          backend: msg.backend ?? this.activeBackend ?? undefined,
          runtimeLabel: this.runtimeLabel,
          progress: msg.progress,
          message: msg.message || ('file' in msg && msg.file ? 'Loading ' + msg.file.split('/').pop() + ' (' + msg.progress + '%)' : 'Loading model (' + msg.progress + '%)'),
        });
      } else if (msg.type === 'fallback') {
        this.switchToCpu(worker, msg.reason, msg.requestId);
      } else if (msg.type === 'ready') {
        this.readyModelId = this.currentModelId;
        this.activeBackend = msg.backend;
        this.runtimeLabel = msg.runtimeLabel;
        if (msg.backend === 'wasm') this.cpuFallbackStarted = true;
        this.onState({
          status: 'ready',
          modelId: this.currentModelId,
          backend: msg.backend,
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
      this.handleWorkerFailure(worker, event.message || 'The local AI worker crashed while loading or running Qwen.');
    });
    worker.addEventListener('messageerror', () => {
      this.handleWorkerFailure(worker, 'The local AI worker returned an unreadable message and was stopped. Retry to start it again.');
    });
    this.worker = worker;
    return worker;
  }

  loadModel(modelId: AiEngineId) {
    this.failActiveGeneration('The model was changed while a response was generating.');
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.currentModelId = modelId;
    this.readyModelId = null;
    this.activeBackend = null;
    this.cpuFallbackStarted = false;
    this.runtimeLabel = 'Qwen 2.5 Coder · Hybrid';
    this.onState({
      status: 'loading',
      modelId,
      progress: 1,
      message: 'Checking WebGPU. A compact CPU/WASM runtime will be used automatically when needed.',
    });
    try {
      this.ensureWorker().postMessage({ type: 'load', modelId, backend: 'auto' });
    } catch (error) {
      this.reportError(error instanceof Error ? error.message : 'Unable to start local model runtime.');
    }
  }

  generate(
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
    onToken: (fullText: string) => void,
    options?: { maxNewTokens?: number; temperature?: number }
  ): Promise<string> {
    if (this.readyModelId !== this.currentModelId) {
      return Promise.reject(new Error('The local Qwen runtime is still loading. Wait for Ready offline before sending a prompt.'));
    }
    let worker: Worker;
    try { worker = this.ensureWorker(); } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('Unable to start Qwen worker.'));
    }
    if (this.activeGen) return Promise.reject(new Error('A local Qwen response is already running.'));

    const requestId = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    return new Promise((resolve, reject) => {
      this.activeGen = {
        requestId, text: '', onToken, resolve, reject, messages,
        maxNewTokens: options?.maxNewTokens ?? 192,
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
    this.activeBackend = null;
  }
}
