import {
  pipeline,
  env,
  InterruptableStoppingCriteria,
  TextStreamer,
} from '@huggingface/transformers';
import { QWEN_MODEL_ID } from '../types/workspace';
import { getLocalModelRuntimeError, supportsQ4F16WebGpu } from '../utils/localLlmErrors';

// Keep model files in persistent browser Cache Storage across app launches.
env.allowLocalModels = false;
env.useBrowserCache = true;
const QWEN_Q4F16_APPROX_BYTES = 2.5 * 1024 * 1024 * 1024;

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

    if (available !== null && available < QWEN_Q4F16_APPROX_BYTES) {
      self.postMessage({
        type: 'status',
        message:
          'Storage reports about ' + formatBytes(available) + ' available. ' +
          'The Qwen 3B Q4F16 model files can require about 2.4 GB on first download. ' +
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
  | { type: 'load'; modelId: string }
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
                return (
                  legacyNames.some((name) => url.includes(name)) ||
                  /(?:^|\/)model_q4\.onnx(?:_data)?(?:[?#]|$)/i.test(url)
                );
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


async function getWebGpuAdapter(): Promise<{ features?: { has: (feature: string) => boolean } } | null> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<{ features?: { has: (feature: string) => boolean } } | null> };
    };
    if (!nav.gpu) return null;
    return await nav.gpu.requestAdapter();
  } catch {
    return null;
  }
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
          backend: 'webgpu',
        });
        return;
      }

      // This worker owns the single WebGPU runtime. No provider switching is supported.
      if (generator) {
        throw new Error('The local model worker must be restarted before changing runtime.');
      }

      stoppingCriteria.reset();
      if (msg.modelId !== QWEN_MODEL_ID) {
        throw new Error('Cairn supports only the Qwen 2.5 Coder 3B model.');
      }

      const adapter = await getWebGpuAdapter();
      if (!adapter) {
        throw new Error(
          'No WebGPU adapter is available. Cairn requires a compatible WebGPU adapter; CPU/WASM fallback is disabled. ' +
          'Enable graphics acceleration and update your GPU driver.'
        );
      }
      if (!supportsQ4F16WebGpu(adapter)) {
        throw new Error(
          'This GPU does not expose the WebGPU shader-f16 feature required by Qwen Q4F16. ' +
          'Cairn will not download the model or fall back to CPU/WASM. Use a GPU/driver with shader-f16 support.'
        );
      }

      // Clear obsolete Q4 weights only after confirming this GPU can run Q4F16.
      // This prevents keeping both the old 3.2 GB Q4 cache and the new Q4F16 cache.
      await removeLegacyModelCacheEntries();
      await prepareModelStorage();

      self.postMessage({
        type: 'status',
        message: 'Initializing Qwen 3B Q4F16 on WebGPU...',
        progress: 2,
      });

      const gpuGenerator = await pipeline('text-generation', msg.modelId, {
        dtype: 'q4f16',
        device: 'webgpu',
        progress_callback: createModelProgressHandler(),
      });

      // Ready means the WebGPU session initialized; first inference still tests execution.
      generator = gpuGenerator;
      loadedModelId = msg.modelId;
      self.postMessage({
        type: 'ready',
        modelId: msg.modelId,
        backend: 'webgpu',
      });
    } catch (error) {
      generator = null;
      loadedModelId = null;
      self.postMessage({
        type: 'error',
        error: getLocalModelRuntimeError(error),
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
      const runtimeMessage = getLocalModelRuntimeError(error);
      const isFatalGpuMemoryError = runtimeMessage.startsWith(
        'WebGPU could not allocate enough GPU/shared memory'
      );
      self.postMessage({
        type: isFatalGpuMemoryError ? 'fatal-gen-error' : 'gen-error',
        requestId: msg.requestId,
        error: runtimeMessage,
      });
    }
  }
});
