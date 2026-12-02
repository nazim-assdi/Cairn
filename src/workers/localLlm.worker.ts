import {
  pipeline,
  env,
  InterruptableStoppingCriteria,
  TextStreamer,
} from '@huggingface/transformers';
import { QWEN_MODEL_ID } from '../types/workspace';
import { getLocalModelRuntimeError, LocalRuntimeBackend } from '../utils/localLlmErrors';
import { CPU_WASM_SESSION_OPTIONS, selectQwenRuntime } from '../utils/localLlmRuntime';

env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = true;
if (env.backends.onnx.wasm) env.backends.onnx.wasm.simd = true;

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
        backend: runtimeLabel.includes('CPU') ? 'wasm' : 'webgpu',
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

function createModelProgressHandler(runtimeLabel: string, backend: LocalRuntimeBackend) {
  let lastOverallProgress = 0;
  return (info: ModelProgressInfo) => {
    const fileName = info.file?.split('/').pop() || 'model files';
    if (info.status === 'progress_total' && typeof info.progress === 'number') {
      lastOverallProgress = Math.max(lastOverallProgress, Math.min(89, Math.round(info.progress * 0.89)));
      self.postMessage({
        type: 'progress', backend, progress: lastOverallProgress, file: fileName,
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
        type: 'progress', backend, progress: lastOverallProgress, file: fileName,
        message: 'Downloading ' + fileName + ' · ' + detail,
      });
      return;
    }
    if (info.status === 'done' && info.file) {
      self.postMessage({ type: 'progress', backend, progress: lastOverallProgress, file: fileName, message: 'Cached ' + fileName });
      return;
    }
    if (info.status === 'ready') {
      self.postMessage({
        type: 'status', backend,
        message: runtimeLabel + ' files are ready. Initializing the inference runtime...',
        progress: Math.max(lastOverallProgress, 90),
      });
    } else if (info.status === 'initiate' || info.status === 'download') {
      self.postMessage({ type: 'status', backend, message: 'Preparing ' + fileName + ' download or cache lookup...', progress: lastOverallProgress });
    }
  };
}

type WorkerRequest =
  | { type: 'load'; modelId: string; backend?: 'auto' | 'wasm' }
  | { type: 'generate'; requestId: string; messages: { role: 'system' | 'user' | 'assistant'; content: string }[]; maxNewTokens?: number; temperature?: number }
  | { type: 'interrupt' };

let loadedModelId: string | null = null;
let runtimeLabel = 'Qwen 2.5 Coder';
let activeBackend: LocalRuntimeBackend | null = null;
let generator: any = null;
const stoppingCriteria = new InterruptableStoppingCriteria();
let legacyCacheCleanup: Promise<void> | null = null;

async function removeLegacyModelCacheEntries(): Promise<void> {
  if (!legacyCacheCleanup) {
    legacyCacheCleanup = (async () => {
      const legacyNames = ['Qwen2.5-Coder-0.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'];
      try {
        for (const cacheName of await caches.keys()) {
          const cache = await caches.open(cacheName);
          const requests = await cache.keys();
          await Promise.all(
            requests.filter((request) => {
              let url = request.url;
              try { url = decodeURIComponent(url); } catch { /* use original URL */ }
              const legacy = legacyNames.some((name) => url.includes(name));
              const oldThreeBQ4 =
                url.includes('onnx-community/Qwen2.5-Coder-3B-Instruct') &&
                /(?:^|\\/)model_q4\\.onnx(?:_data)?(?:[?#]|$)/i.test(url);
              return legacy || oldThreeBQ4;
            }).map((request) => cache.delete(request))
          );
        }
      } catch {
        // Legacy model cleanup is best-effort.
      }
    })();
  }
  await legacyCacheCleanup;
}

async function getWebGpuAdapter(): Promise<{
  features?: { has: (feature: string) => boolean };
} | null> {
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

function postReady(modelId: string, backend: LocalRuntimeBackend) {
  self.postMessage({ type: 'ready', modelId, backend, runtimeLabel });
}

async function loadCpuModel() {
  const plan = selectQwenRuntime(null, true);
  activeBackend = 'wasm';
  runtimeLabel = plan.runtimeLabel;
  self.postMessage({
    type: 'status',
    backend: 'wasm',
    message: 'WebGPU is unavailable or unsupported. Starting the compact CPU model (' + runtimeLabel + ')...',
    progress: 2,
  });
  await removeLegacyModelCacheEntries();
  await prepareModelStorage(plan.requiredStorageBytes, plan.runtimeLabel);
  const cpuGenerator = await pipeline('text-generation', plan.modelId, {
    dtype: plan.dtype,
    device: 'wasm',
    session_options: CPU_WASM_SESSION_OPTIONS as any,
    progress_callback: createModelProgressHandler(plan.runtimeLabel, 'wasm'),
  });
  generator = cpuGenerator;
  loadedModelId = plan.modelId;
  postReady(plan.modelId, 'wasm');
}

async function loadGpuModel(
  modelId: string,
  adapter: { features?: { has: (feature: string) => boolean } }
) {
  const plan = selectQwenRuntime(adapter);
  if (plan.backend !== 'webgpu') {
    await loadCpuModel();
    return;
  }
  activeBackend = 'webgpu';
  runtimeLabel = plan.runtimeLabel;
  await removeLegacyModelCacheEntries();
  await prepareModelStorage(plan.requiredStorageBytes, plan.runtimeLabel);
  self.postMessage({
    type: 'status',
    backend: 'webgpu',
    message: 'Initializing Qwen 2.5 Coder 3B Q4F16 on WebGPU...',
    progress: 2,
  });
  try {
    const gpuGenerator = await pipeline('text-generation', modelId, {
      dtype: plan.dtype,
      device: 'webgpu',
      progress_callback: createModelProgressHandler(plan.runtimeLabel, 'webgpu'),
    });
    generator = gpuGenerator;
    loadedModelId = modelId;
    postReady(modelId, 'webgpu');
  } catch (error) {
    self.postMessage({ type: 'fallback', reason: getLocalModelRuntimeError(error, 'webgpu') });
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
      if (generator && loadedModelId) {
        postReady(loadedModelId, activeBackend ?? 'wasm');
        return;
      }
      stoppingCriteria.reset();
      if (msg.modelId !== QWEN_MODEL_ID) {
        throw new Error('Cairn uses Qwen 2.5 Coder 3B on WebGPU with a compact Qwen 2.5 Coder 1.5B CPU fallback.');
      }
      if (msg.backend === 'wasm') {
        await loadCpuModel();
      } else {
        const adapter = await getWebGpuAdapter();
        const plan = selectQwenRuntime(adapter);
        if (plan.backend === 'webgpu' && adapter) await loadGpuModel(msg.modelId, adapter);
        else await loadCpuModel();
      }
    } catch (error) {
      generator = null;
      loadedModelId = null;
      self.postMessage({
        type: 'error',
        error: getLocalModelRuntimeError(error, activeBackend ?? (msg.backend === 'wasm' ? 'wasm' : 'webgpu')),
      });
    }
    return;
  }
  if (msg.type === 'generate') {
    if (!generator || loadedModelId === null || !activeBackend) {
      self.postMessage({ type: 'gen-error', requestId: msg.requestId, error: 'The local Qwen model is not loaded. Wait for the runtime to become Ready.' });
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
      const maxNewTokens = activeBackend === 'wasm' ? Math.min(requestedTokens, 256) : requestedTokens;
      const output = await generator(msg.messages, {
        max_new_tokens: maxNewTokens,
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
      const runtimeMessage = getLocalModelRuntimeError(error, activeBackend);
      if (activeBackend === 'webgpu') {
        self.postMessage({ type: 'fallback', requestId: msg.requestId, reason: runtimeMessage });
      } else {
        self.postMessage({ type: 'gen-error', requestId: msg.requestId, error: runtimeMessage });
      }
    }
  }
});
