import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalLlmBridge } from './localLlmClient';
import { QWEN_MODEL_ID } from '../types/workspace';

type Listener = (event: any) => void;
class MockWorker {
  static instances: MockWorker[] = [];
  readonly messages: any[] = [];
  readonly listeners = new Map<string, Listener[]>();
  terminated = false;
  constructor(_url: URL, _options?: WorkerOptions) { MockWorker.instances.push(this); }
  addEventListener(type: string, listener: Listener) {
    const values = this.listeners.get(type) ?? [];
    values.push(listener);
    this.listeners.set(type, values);
  }
  postMessage(message: any) { this.messages.push(message); }
  terminate() { this.terminated = true; }
  emit(type: string, event: any = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}
const originalWorkerDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
function installMockWorker() {
  MockWorker.instances = [];
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: MockWorker });
}
function restoreWorker() {
  if (originalWorkerDescriptor) Object.defineProperty(globalThis, 'Worker', originalWorkerDescriptor);
  else delete (globalThis as { Worker?: unknown }).Worker;
}
function emitReady(worker: MockWorker, backend: 'webgpu' | 'wasm', runtimeLabel: string) {
  worker.emit('message', {
    data: {
      type: 'ready',
      modelId: backend === 'webgpu' ? QWEN_MODEL_ID : 'onnx-community/Qwen2.5-Coder-1.5B-Instruct',
      backend,
      runtimeLabel,
    },
  });
}

test('requests automatic runtime selection and reports WebGPU when available', () => {
  installMockWorker();
  try {
    const events: any[] = [];
    const bridge = new LocalLlmBridge((event) => events.push(event));
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    assert.deepEqual(worker.messages[0], { type: 'load', modelId: QWEN_MODEL_ID, backend: 'auto' });
    emitReady(worker, 'webgpu', 'Qwen 2.5 Coder 3B · WebGPU');
    assert.equal(events.at(-1).status, 'ready');
    assert.equal(events.at(-1).backend, 'webgpu');
    assert.match(events.at(-1).runtimeLabel, /3B.*WebGPU/);
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('accepts CPU/WASM as the primary runtime when WebGPU is unavailable', () => {
  installMockWorker();
  try {
    const events: any[] = [];
    const bridge = new LocalLlmBridge((event) => events.push(event));
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    worker.emit('message', { data: { type: 'status', backend: 'wasm', message: 'Starting CPU model...', progress: 2 } });
    emitReady(worker, 'wasm', 'Qwen 2.5 Coder 1.5B · CPU');
    assert.equal(events.at(-1).status, 'ready');
    assert.equal(events.at(-1).backend, 'wasm');
    assert.match(events.at(-1).runtimeLabel, /1\.5B.*CPU/);
    assert.equal(MockWorker.instances.length, 1);
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('falls back to a fresh CPU worker when WebGPU model loading fails', () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel(QWEN_MODEL_ID);
    const gpuWorker = MockWorker.instances[0];
    gpuWorker.emit('message', { data: { type: 'fallback', reason: 'WebGPU session could not allocate memory' } });
    assert.equal(gpuWorker.terminated, true);
    assert.equal(MockWorker.instances.length, 2);
    const cpuWorker = MockWorker.instances[1];
    assert.deepEqual(cpuWorker.messages[0], { type: 'load', modelId: QWEN_MODEL_ID, backend: 'wasm' });
    emitReady(cpuWorker, 'wasm', 'Qwen 2.5 Coder 1.5B · CPU');
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('replays a pending prompt on CPU after a WebGPU inference failure', async () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel(QWEN_MODEL_ID);
    const gpuWorker = MockWorker.instances[0];
    gpuWorker.emit('message', { data: { type: 'status', backend: 'webgpu', message: 'Loading GPU model', progress: 5 } });
    emitReady(gpuWorker, 'webgpu', 'Qwen 2.5 Coder 3B · WebGPU');
    const streamed: string[] = [];
    const pending = bridge.generate([{ role: 'user', content: 'Say hello' }], (text) => streamed.push(text), { maxNewTokens: 48 });
    const gpuRequest = gpuWorker.messages.find((message) => message.type === 'generate');
    gpuWorker.emit('message', { data: { type: 'fallback', requestId: gpuRequest.requestId, reason: 'WebGPU device lost' } });
    assert.equal(gpuWorker.terminated, true);
    assert.deepEqual(streamed, ['']);
    const cpuWorker = MockWorker.instances[1];
    emitReady(cpuWorker, 'wasm', 'Qwen 2.5 Coder 1.5B · CPU');
    const cpuRequest = cpuWorker.messages.find((message) => message.type === 'generate');
    assert.ok(cpuRequest);
    assert.equal(cpuRequest.requestId, gpuRequest.requestId);
    cpuWorker.emit('message', { data: { type: 'token', requestId: cpuRequest.requestId, text: 'Hello' } });
    cpuWorker.emit('message', { data: { type: 'done', requestId: cpuRequest.requestId, text: 'Hello from CPU!' } });
    assert.equal(await pending, 'Hello from CPU!');
    assert.deepEqual(streamed, ['', 'Hello']);
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('does not endlessly restart when the CPU/WASM worker crashes', () => {
  installMockWorker();
  try {
    const events: any[] = [];
    const bridge = new LocalLlmBridge((event) => events.push(event));
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    worker.emit('message', { data: { type: 'status', backend: 'wasm', message: 'Starting CPU model', progress: 2 } });
    emitReady(worker, 'wasm', 'Qwen 2.5 Coder 1.5B · CPU');
    worker.emit('error', { message: 'WASM worker stopped' });
    assert.equal(worker.terminated, true);
    assert.equal(MockWorker.instances.length, 1);
    assert.equal(events.at(-1).status, 'error');
    assert.match(events.at(-1).message, /CPU\/WASM local model worker stopped/);
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('streams and resolves a WebGPU response normally', async () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    emitReady(worker, 'webgpu', 'Qwen 2.5 Coder 3B · WebGPU');
    const streamed: string[] = [];
    const pending = bridge.generate([{ role: 'user', content: 'Say hello' }], (text) => streamed.push(text));
    const request = worker.messages.find((message) => message.type === 'generate');
    worker.emit('message', { data: { type: 'token', requestId: request.requestId, text: 'Hello' } });
    worker.emit('message', { data: { type: 'done', requestId: request.requestId, text: 'Hello!' } });
    assert.equal(await pending, 'Hello!');
    assert.deepEqual(streamed, ['Hello']);
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('surfaces CPU generation errors without an endless fallback loop', async () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    worker.emit('message', { data: { type: 'status', backend: 'wasm', message: 'Starting CPU model', progress: 2 } });
    emitReady(worker, 'wasm', 'Qwen 2.5 Coder 1.5B · CPU');
    const pending = bridge.generate([{ role: 'user', content: 'Test' }], () => undefined);
    const request = worker.messages.find((message) => message.type === 'generate');
    worker.emit('message', { data: { type: 'gen-error', requestId: request.requestId, error: 'CPU/WASM inference failed' } });
    await assert.rejects(pending, /CPU\/WASM inference failed/);
    assert.equal(MockWorker.instances.length, 1);
    bridge.dispose();
  } finally { restoreWorker(); }
});
