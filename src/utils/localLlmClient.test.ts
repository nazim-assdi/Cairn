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
function emitReady(worker: MockWorker) {
  worker.emit('message', {
    data: {
      type: 'ready',
      modelId: QWEN_MODEL_ID,
      backend: 'wasm',
      runtimeLabel: 'Qwen 2.5 Coder 1.5B · CPU',
    },
  });
}

test('loads only Qwen 2.5 Coder 1.5B through CPU/WASM', () => {
  installMockWorker();
  try {
    const events: any[] = [];
    const bridge = new LocalLlmBridge((event) => events.push(event));
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    assert.deepEqual(worker.messages[0], { type: 'load', modelId: QWEN_MODEL_ID });
    emitReady(worker);
    assert.equal(events.at(-1).status, 'ready');
    assert.equal(events.at(-1).backend, 'wasm');
    assert.equal(events.at(-1).runtimeLabel, 'Qwen 2.5 Coder 1.5B · CPU');
    assert.equal(MockWorker.instances.length, 1);
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('streams and resolves a CPU/WASM response normally', async () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel();
    const worker = MockWorker.instances[0];
    emitReady(worker);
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

test('caps generation at 256 tokens for the compact CPU model', () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel();
    const worker = MockWorker.instances[0];
    emitReady(worker);
    const pending = bridge.generate([{ role: 'user', content: 'Test' }], () => undefined, { maxNewTokens: 2048 });
    const request = worker.messages.find((message) => message.type === 'generate');
    assert.equal(request.maxNewTokens, 256);
    worker.emit('message', { data: { type: 'done', requestId: request.requestId, text: 'Done' } });
    void pending;
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('does not start a second model or fallback worker after a CPU worker crash', () => {
  installMockWorker();
  try {
    const events: any[] = [];
    const bridge = new LocalLlmBridge((event) => events.push(event));
    bridge.loadModel();
    const worker = MockWorker.instances[0];
    worker.emit('message', { data: { type: 'status', backend: 'wasm', message: 'Starting Qwen 1.5B', progress: 2 } });
    emitReady(worker);
    worker.emit('error', { message: 'WASM worker stopped' });
    assert.equal(worker.terminated, true);
    assert.equal(MockWorker.instances.length, 1);
    assert.equal(events.at(-1).status, 'error');
    assert.match(events.at(-1).message, /CPU\/WASM Qwen 1\.5B worker stopped/);
    bridge.dispose();
  } finally { restoreWorker(); }
});

test('surfaces CPU generation errors directly', async () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel();
    const worker = MockWorker.instances[0];
    emitReady(worker);
    const pending = bridge.generate([{ role: 'user', content: 'Test' }], () => undefined);
    const request = worker.messages.find((message) => message.type === 'generate');
    worker.emit('message', { data: { type: 'gen-error', requestId: request.requestId, error: 'CPU/WASM inference failed' } });
    await assert.rejects(pending, /CPU\/WASM inference failed/);
    assert.equal(MockWorker.instances.length, 1);
    bridge.dispose();
  } finally { restoreWorker(); }
});
