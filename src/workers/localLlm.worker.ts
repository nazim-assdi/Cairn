import {
  pipeline,
  env,
  InterruptableStoppingCriteria,
  TextStreamer,
} from '@huggingface/transformers';
import { QWEN_MODEL_ID } from '../types/workspace';

// Keep model files in persistent browser Cache Storage across app launches.
env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = true;
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.simd = true;
  // 0 lets ONNX Runtime choose the supported thread count automatically
  // (up to its browser default cap); COOP/COEP headers enable safe WASM threads.
  env.backends.onnx.wasm.numThreads = 0;
}

const QWEN_Q4_APPROX_BYTES = 3.2 * 1024 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'unknown size';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return value.toFixed(unit >= 2 ? 2 : 0) + ' ' + units[unit];
}

async function prepareModelStorage(): Promise<void> {
  try {
    const storage = self.navigator.storage;
    if (!storage) return;

    // Ask Chromium/Electron to keep the model cache between launches.
    // Failure is non-fatal: the pipeline can still continue.
    if (typeof storage.persist === 'function') {
      await storage.persist().catch(() => false);
    }

    if (typeof storage.estimate !== 'function') return;
    const estimate = await storage.estimate();
    const available =
      typeof estimate.quota === 'number' && typeof estimate.usage === 'number'
        ? Math.max(0, estimate.quota - estimate.usage)
        : null;

    if (available !== null && available < QWEN_Q4_APPROX_BYTES) {
      self.postMessage({
        type: 'status',
        message:
          'Storage reports about ' + formatBytes(available) + ' available. ' +
          'The Qwen 3B Q4 model files can require about 3.2 GB on first download. ' +
          'Continuing so already-cached files can still be reused.',
        progress: 0,
      });
    }
  } catch {
    // Storage estimates and persistence are advisory only.
  }
}

type ModelProgressInfo = {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
};

function createModelProgressHandler() {
  let lastOverallProgress = 0;
  const perFileProgress = new Map<string, { loaded?: number; total?: number }>();

  return (info: ModelProgressInfo) => {
    const fileName = info.file?.split('/').pop() || 'model files';

    if (info.status === 'progress_total' && typeof info.progress === 'number') {
      lastOverallProgress = Math.max(
        lastOverallProgress,
        Math.min(89, Math.round(info.progress * 0.89))
      );
      self.postMessage({
        type: 'progress',
        progress: lastOverallProgress,
        file: fileName,
        message: 'Downloading and caching Qwen model files (' + info.progress.toFixed(1) + '%)',
      });
      return;
    }

    if (info.status === 'progress' && info.file) {
      perFileProgress.set(info.file, {
        loaded: info.loaded,
        total: info.total,
      });
      const loaded = info.loaded;
      const total = info.total;
      const detail =
        typeof loaded === 'number' && typeof total === 'number' && total > 0
          ? formatBytes(loaded) + ' / ' + formatBytes(total)
          : (typeof info.progress === 'number' ? info.progress.toFixed(1) + '%' : 'downloading');
      self.postMessage({
        type: 'progress',
        progress: lastOverallProgress,
        file: fileName,
        message: 'Downloading ' + fileName + ' · ' + detail,
      });
      return;
    }

    if (info.status === 'done' && info.file) {
      perFileProgress.set(info.file, {
        loaded: info.total ?? info.loaded,
        total: info.total ?? info.loaded,
      });
      self.postMessage({
        type: 'progress',
        progress: lastOverallProgress,
        file: fileName,
        message: 'Cached ' + fileName,
      });
      return;
    }

    if (info.status === 'ready') {
      self.postMessage({
        type: 'status',
        message: 'Model files are available. Initializing the inference runtime...',
        progress: Math.max(lastOverallProgress, 90),
      });
    } else if (info.status === 'initiate' || info.status === 'download') {
      self.postMessage({
        type: 'status',
        message: 'Preparing ' + fileName + ' download or cache lookup...',
        progress: lastOverallProgress,
      });
    }
  };
}

type WorkerRequest =
  | { type: 'load'; modelId: string; backend?: 'auto' | 'wasm' }
  | {
      type: 'generate';
      requestId: string;
      messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
      maxNewTokens?: number;
      temperature?: number;
    }
  | { type: 'interrupt' };

let loadedModelId: string | null = null;
let generator: any = null;
let activeBackend: 'webgpu' | 'wasm' = 'wasm';
const stoppingCriteria = new InterruptableStoppingCriteria();

let legacyCacheCleanup: Promise<void> | null = null;

async function removeLegacyModelCacheEntries(): Promise<void> {
  if (!legacyCacheCleanup) {
    legacyCacheCleanup = (async () => {
      const legacyNames = [
        'Qwen2.5-Coder-0.5B-Instruct',
        'Qwen2.5-Coder-1.5B-Instruct',
        'Qwen2.5-Coder-7B-Instruct',
      ];
      try {
        for (const cacheName of await caches.keys()) {
          const cache = await caches.open(cacheName);
          const requests = await cache.keys();
          await Promise.all(
            requests
              .filter((request) => {
                let url = request.url;
                try { url = decodeURIComponent(url); } catch { /* use original URL */ }
                return legacyNames.some((name) => url.includes(name));
              })
              .map((request) => cache.delete(request))
          );
        }
      } catch {
        // Legacy model cleanup is best-effort.
      }
    })();
  }
  await legacyCacheCleanup;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  try {
    return JSON.stringify(error);
  } catch {
    return 'Unknown local model runtime error';
  }
}

async function hasWebGpuAdapter(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (!nav.gpu) return false;
    return Boolean(await nav.gpu.requestAdapter());
  } catch {
    return false;
  }
}

function announceWebGpuFallback(reason: string, requestId?: string): void {
  self.postMessage({
    type: 'fallback',
    reason,
    requestId,
  });
}

async function loadQwenWithWasm(
  modelId: string,
  onProgress: (info: ModelProgressInfo) => void
): Promise<void> {
  self.postMessage({
    type: 'status',
    message: 'Loading cached Qwen 3B weights into the CPU/WASM runtime...',
    progress: 90,
  });

  const loaded = await pipeline('text-generation', modelId, {
    dtype: 'q4',
    device: 'wasm',
    progress_callback: onProgress,
  });

  // Pipeline creation resolves only after model files and the ONNX session
  // are initialized. Avoid a hidden test-token generation here: on 8 GB
  // machines it can take a long time and makes a completed download look stuck.
  generator = loaded;
  loadedModelId = modelId;
  activeBackend = 'wasm';
  self.postMessage({
    type: 'ready',
    modelId,
    backend: 'wasm',
  });
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'interrupt') {
    stoppingCriteria.interrupt();
    return;
  }

  if (msg.type === 'load') {
    try {
      if (loadedModelId === msg.modelId && generator) {
        self.postMessage({
          type: 'ready',
          modelId: msg.modelId,
          backend: activeBackend,
        });
        return;
      }

      // Each worker owns one runtime. Switching providers is done by the
      // bridge terminating this worker and creating a fresh worker.
      if (generator) {
        throw new Error('The local model worker must be restarted before changing runtime.');
      }

      stoppingCriteria.reset();
      if (msg.modelId !== QWEN_MODEL_ID) {
        throw new Error('Cairn supports only the Qwen 2.5 Coder 3B model.');
      }

      await removeLegacyModelCacheEntries();

      await prepareModelStorage();
      const onProgress = createModelProgressHandler();

      if (msg.backend !== 'wasm') {
        const supported = await hasWebGpuAdapter();
        if (!supported) {
          announceWebGpuFallback('No compatible WebGPU adapter was found.');
          return;
        }

        try {
          self.postMessage({
            type: 'status',
            message: 'Testing Qwen 3B on WebGPU...',
            progress: 2,
          });

          const gpuGenerator = await pipeline('text-generation', msg.modelId, {
            dtype: 'q4',
            device: 'webgpu',
            progress_callback: onProgress,
          });

          // Session initialization is enough to expose Ready. The user's
          // first real prompt validates GPU execution; if it fails, the bridge
          // safely retries that exact prompt on a fresh WASM worker.
          generator = gpuGenerator;
          loadedModelId = msg.modelId;
          activeBackend = 'webgpu';
          self.postMessage({
            type: 'ready',
            modelId: msg.modelId,
            backend: 'webgpu',
          });
          return;
        } catch (error) {
          // Do not call pipeline.dispose() here. A failed WebGPU runtime can
          // leave a stale device reference in the worker. The bridge terminates
          // this worker and starts a clean WASM worker instead.
          announceWebGpuFallback(errorMessage(error));
          return;
        }
      }

      await loadQwenWithWasm(msg.modelId, onProgress);
    } catch (error) {
      generator = null;
      loadedModelId = null;
      const rawMessage = errorMessage(error);
      const isMemoryError = /out of memory|memory allocation|allocation failed|cannot allocate|oom|array buffer allocation/i.test(rawMessage);
      self.postMessage({
        type: 'error',
        error: isMemoryError
          ? 'Qwen 3B model files downloaded, but this device ran out of available memory while preparing the runtime. Close other apps and retry. Cairn keeps the cached model files, so it should not need to download them again.'
          : rawMessage,
      });
    }
    return;
  }

  if (msg.type === 'generate') {
    if (!generator || loadedModelId === null) {
      self.postMessage({
        type: 'gen-error',
        requestId: msg.requestId,
        error: 'The Qwen model is not loaded. Wait for the model runtime to become Ready.',
      });
      return;
    }

    let accumulated = '';
    let pendingText = '';
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flushStream = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (!pendingText) return;
      const chunk = pendingText;
      pendingText = '';
      self.postMessage({
        type: 'token',
        requestId: msg.requestId,
        text: chunk,
      });
    };

    try {
      stoppingCriteria.reset();
      const streamer = new TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (text: string) => {
          accumulated += text;
          pendingText += text;
          if (flushTimer === null) {
            flushTimer = setTimeout(flushStream, 24);
          }
        },
      });

      const temperature = msg.temperature ?? 0.2;
      const output = await generator(msg.messages, {
        max_new_tokens: msg.maxNewTokens ?? 192,
        do_sample: temperature > 0.05,
        ...(temperature > 0.05 ? { temperature } : {}),
        use_cache: true,
        streamer,
        stopping_criteria: [stoppingCriteria],
      });
      flushStream();

      let finalText = accumulated.trim();
      if (!finalText) {
        const generated = output?.[0]?.generated_text;
        const finalMessage = Array.isArray(generated)
          ? generated[generated.length - 1]
          : generated;
        finalText =
          typeof finalMessage === 'string'
            ? finalMessage.trim()
            : typeof finalMessage?.content === 'string'
              ? finalMessage.content.trim()
              : '';
      }

      if (!finalText) {
        self.postMessage({
          type: 'gen-error',
          requestId: msg.requestId,
          error: 'The model session loaded, but Qwen returned no text. Retry once; if it repeats, check the runtime error details.',
        });
        return;
      }

      self.postMessage({
        type: 'done',
        requestId: msg.requestId,
        text: finalText,
      });
    } catch (error) {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (activeBackend === 'webgpu') {
        // Preserve the pending prompt in the bridge; it will be replayed once
        // on a fresh WASM worker after this GPU worker is terminated.
        announceWebGpuFallback(errorMessage(error), msg.requestId);
        return;
      }
      self.postMessage({
        type: 'gen-error',
        requestId: msg.requestId,
        error: errorMessage(error),
      });
    }
  }
});
