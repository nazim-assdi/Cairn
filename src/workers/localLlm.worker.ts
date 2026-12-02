import {
  pipeline,
  env,
  InterruptableStoppingCriteria,
  TextStreamer,
} from '@huggingface/transformers';
import { QWEN_MODEL_ID } from '../types/workspace';
import { getLocalModelRuntimeError } from '../utils/localLlmErrors';
import { CPU_WASM_SESSION_OPTIONS, selectQwenRuntime } from '../utils/localLlmRuntime';

env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = true;
if (env.backends.onnx.wasm) {
  // Prevent extra WASM worker stacks and duplicated memory pressure on low-RAM PCs.
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.simd = true;
  env.backends.onnx.wasm.proxy = false;
}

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

async function prepareModelStorage(requiredBytes: number, runtimeLabel: string): Promise<void> {
  try {
    const storage = self.navigator.storage;
    if (!storage) return;
    if (typeof storage.persist === 'function') await storage.persist().catch(() => false);
    if (typeof storage.estimate !== 'function') return;
    const estimate = await storage.estimate();
    const available =
      typeof estimate.quota === 'number' && typeof estimate.usage === 'number'
        ? Math.max(0, estimate.quota - estimate.usage)
        : null;
    if (available !== null && available < requiredBytes) {
      self.postMessage({
        type: 'status',
        backend: 'wasm',
        message:
          'Storage reports about ' + formatBytes(available) + ' available. ' +
          runtimeLabel + ' may need about ' + formatBytes(requiredBytes) +
          ' for its first download. Existing cached files can still be reused.',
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

function createModelProgressHandler(runtimeLabel: string) {
  let lastOverallProgress = 0;
  return (info: ModelProgressInfo) => {
    const fileName = info.file?.split('/').pop() || 'model files';
    if (info.status === 'progress_total' && typeof info.progress === 'number') {
      lastOverallProgress = Math.max(lastOverallProgress, Math.min(89, Math.round(info.progress * 0.89)));
      self.postMessage({
        type: 'progress', backend: 'wasm', progress: lastOverallProgress, file: fileName,
        message: 'Downloading and caching ' + runtimeLabel + ' (' + info.progress.toFixed(1) + '%)',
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
        type: 'progress', backend: 'wasm', progress: lastOverallProgress, file: fileName,
        message: 'Downloading ' + fileName + ' · ' + detail,
      });
      return;
    }
    if (info.status === 'done' && info.file) {
      self.postMessage({ type: 'progress', backend: 'wasm', progress: lastOverallProgress, file: fileName, message: 'Cached ' + fileName });
      return;
    }
    if (info.status === 'ready') {
      self.postMessage({
        type: 'status', backend: 'wasm',
        message: runtimeLabel + ' files are ready. Initializing the CPU/WASM inference runtime...',
        progress: Math.max(lastOverallProgress, 90),
      });
    } else if (info.status === 'initiate' || info.status === 'download') {
      self.postMessage({ type: 'status', backend: 'wasm', message: 'Preparing ' + fileName + ' download or cache lookup...', progress: lastOverallProgress });
    }
  };
}

type WorkerRequest =
  | { type: 'load'; modelId: string }
  | { type: 'generate'; requestId: string; messages: { role: 'system' | 'user' | 'assistant'; content: string }[]; maxNewTokens?: number; temperature?: number }
  | { type: 'interrupt' };

let loadedModelId: string | null = null;
let runtimeLabel = 'Qwen 2.5 Coder 1.5B · Q4F16 CPU';
let generator: any = null;
const stoppingCriteria = new InterruptableStoppingCriteria();
let legacyCacheCleanup: Promise<void> | null = null;

async function removeLegacyModelCacheEntries(): Promise<void> {
  if (!legacyCacheCleanup) {
    legacyCacheCleanup = (async () => {
      const legacyNames = [
        'Qwen2.5-Coder-0.5B-Instruct',
        'Qwen2.5-Coder-3B-Instruct',
        'Qwen2.5-Coder-7B-Instruct',
      ];
      try {
        for (const cacheName of await caches.keys()) {
          const cache = await caches.open(cacheName);
          const requests = await cache.keys();
          await Promise.all(
            requests.filter((request) => {
              let url = request.url;
              try { url = decodeURIComponent(url); } catch { /* use original URL */ }
              const isLegacyModel = legacyNames.some((name) => url.includes(name));
              const oldLargeQ4ForActiveModel =
                url.includes('onnx-community/Qwen2.5-Coder-1.5B-Instruct') &&
                /model_q4[.]onnx(?:_data)?(?:[?#]|$)/i.test(url);
              return (
                (isLegacyModel && /model_(?:q4|q4f16)[.]onnx(?:_data)?(?:[?#]|$)/i.test(url)) ||
                oldLargeQ4ForActiveModel
              );
            }).map((request) => cache.delete(request))
          );
        }
      } catch {
        // Old model cleanup is best-effort; the active 1.5B Q4F16 cache is never matched.
      }
    })();
  }
  await legacyCacheCleanup;
}

function postReady(modelId: string) {
  self.postMessage({
    type: 'ready',
    modelId,
    backend: 'wasm',
    runtimeLabel,
  });
}

async function loadQwenModel() {
  const plan = selectQwenRuntime();
  runtimeLabel = plan.runtimeLabel;
  self.postMessage({
    type: 'status',
    backend: 'wasm',
    message: 'Starting the single Qwen 2.5 Coder 1.5B Q4F16 model on CPU/WASM...',
    progress: 2,
  });
  await removeLegacyModelCacheEntries();
  await prepareModelStorage(plan.requiredStorageBytes, plan.runtimeLabel);
  generator = await pipeline('text-generation', plan.modelId, {
    dtype: plan.dtype,
    device: 'wasm',
    session_options: CPU_WASM_SESSION_OPTIONS as any,
    progress_callback: createModelProgressHandler(plan.runtimeLabel),
  });
  loadedModelId = plan.modelId;
  postReady(plan.modelId);
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'interrupt') {
    stoppingCriteria.interrupt();
    return;
  }
  if (msg.type === 'load') {
    try {
      if (generator && loadedModelId) {
        postReady(loadedModelId);
        return;
      }
      stoppingCriteria.reset();
      if (msg.modelId !== QWEN_MODEL_ID) {
        throw new Error('Cairn supports only Qwen 2.5 Coder 1.5B Instruct Q4F16 on CPU/WASM.');
      }
      await loadQwenModel();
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
      self.postMessage({ type: 'gen-error', requestId: msg.requestId, error: 'The Qwen 1.5B Q4F16 model is not loaded. Wait for Ready offline.' });
      return;
    }
    let accumulated = '';
    let pendingText = '';
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flushStream = () => {
      if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
      if (!pendingText) return;
      const chunk = pendingText;
      pendingText = '';
      self.postMessage({ type: 'token', requestId: msg.requestId, text: chunk });
    };
    try {
      stoppingCriteria.reset();
      const streamer = new TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (text: string) => {
          accumulated += text;
          pendingText += text;
          if (flushTimer === null) flushTimer = setTimeout(flushStream, 24);
        },
      });
      const temperature = msg.temperature ?? 0.2;
      const requestedTokens = msg.maxNewTokens ?? 192;
      const output = await generator(msg.messages, {
        max_new_tokens: Math.min(requestedTokens, 256),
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
        const finalMessage = Array.isArray(generated) ? generated[generated.length - 1] : generated;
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
      self.postMessage({ type: 'done', requestId: msg.requestId, text: finalText });
    } catch (error) {
      if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
      self.postMessage({
        type: 'gen-error',
        requestId: msg.requestId,
        error: getLocalModelRuntimeError(error),
      });
    }
  }
});
