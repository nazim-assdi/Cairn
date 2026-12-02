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

  constructor(_url: URL, _options?: WorkerOptions) {
    MockWorker.instances.push(this);
  }

  addEventListener(type: string, listener: Listener) {
    const current = this.listeners.get(type) ?? [];
    current.push(listener);
    this.listeners.set(type, current);
  }

  postMessage(message: any) {
    this.messages.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  emit(type: string, event: any = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const originalWorkerDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');

function installMockWorker() {
  MockWorker.instances = [];
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    writable: true,
    value: MockWorker,
  });
}

function restoreWorker() {
  if (originalWorkerDescriptor) {
    Object.defineProperty(globalThis, 'Worker', originalWorkerDescriptor);
  } else {
    delete (globalThis as { Worker?: unknown }).Worker;
  }
}

test('requests WebGPU only and reports the GPU backend as ready', () => {
  installMockWorker();
  try {
    const events: any[] = [];
    const bridge = new LocalLlmBridge((event) => events.push(event));
    bridge.loadModel(QWEN_MODEL_ID);

    assert.equal(MockWorker.instances.length, 1);
    const worker = MockWorker.instances[0];
    assert.deepEqual(worker.messages[0], {
      type: 'load',
      modelId: QWEN_MODEL_ID,
      backend: 'webgpu',
    });

    worker.emit('message', {
      data: { type: 'ready', modelId: QWEN_MODEL_ID, backend: 'webgpu' },
    });
    assert.equal(events.at(-1).status, 'ready');
    assert.equal(events.at(-1).backend, 'webgpu');
    bridge.dispose();
  } finally {
    restoreWorker();
  }
});

test('streams and resolves a response without creating a fallback worker', async () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    worker.emit('message', {
      data: { type: 'ready', modelId: QWEN_MODEL_ID, backend: 'webgpu' },
    });

    const streamed: string[] = [];
    const pending = bridge.generate(
      [{ role: 'user', content: 'Say hello' }],
      (text) => streamed.push(text),
      { maxNewTokens: 48, temperature: 0.2 }
    );
    const request = worker.messages.find((message) => message.type === 'generate');
    assert.ok(request);
    worker.emit('message', {
      data: { type: 'token', requestId: request.requestId, text: 'Hello' },
    });
    worker.emit('message', {
      data: { type: 'done', requestId: request.requestId, text: 'Hello!' },
    });

    assert.equal(await pending, 'Hello!');
    assert.deepEqual(streamed, ['Hello']);
    assert.equal(MockWorker.instances.length, 1);
    bridge.dispose();
  } finally {
    restoreWorker();
  }
});

test('stops a crashed WebGPU worker without starting a CPU/WASM worker', () => {
  installMockWorker();
  try {
    const events: any[] = [];
    const bridge = new LocalLlmBridge((event) => events.push(event));
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];

    worker.emit('error', { message: 'WebGPU device lost' });
    assert.equal(worker.terminated, true);
    assert.equal(MockWorker.instances.length, 1);
    assert.equal(events.at(-1).status, 'error');
    assert.match(events.at(-1).message, /CPU\/WASM fallback is disabled/);
    bridge.dispose();
  } finally {
    restoreWorker();
  }
});

test('rejects a generation error without switching inference backends', async () => {
  installMockWorker();
  try {
    const bridge = new LocalLlmBridge(() => undefined);
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    worker.emit('message', {
      data: { type: 'ready', modelId: QWEN_MODEL_ID, backend: 'webgpu' },
    });

    const pending = bridge.generate(
      [{ role: 'user', content: 'Test' }],
      () => undefined
    );
    const request = worker.messages.find((message) => message.type === 'generate');
    worker.emit('message', {
      data: {
        type: 'gen-error',
        requestId: request.requestId,
        error: 'WebGPU inference failed',
      },
    });

    await assert.rejects(pending, /WebGPU inference failed/);
    assert.equal(MockWorker.instances.length, 1);
    assert.equal(worker.terminated, false);
    bridge.dispose();
  } finally {
    restoreWorker();
  }
});

test('terminates the WebGPU worker on fatal GPU memory allocation errors', async () => {
  installMockWorker();
  try {
    const events: any[] = [];
    const bridge = new LocalLlmBridge((event) => events.push(event));
    bridge.loadModel(QWEN_MODEL_ID);
    const worker = MockWorker.instances[0];
    worker.emit('message', {
      data: { type: 'ready', modelId: QWEN_MODEL_ID, backend: 'webgpu' },
    });

    const pending = bridge.generate(
      [{ role: 'user', content: 'Test allocation failure' }],
      () => undefined
    );
    const request = worker.messages.find((message) => message.type === 'generate');
    const memoryMessage = 'WebGPU could not allocate enough GPU/shared memory. Details: std::bad_alloc';
    worker.emit('message', {
      data: {
        type: 'fatal-gen-error',
        requestId: request.requestId,
        error: memoryMessage,
      },
    });

    await assert.rejects(pending, /std::bad_alloc/);
    assert.equal(worker.terminated, true);
    assert.equal(MockWorker.instances.length, 1);
    assert.equal(events.at(-1).status, 'error');
    assert.match(events.at(-1).message, /GPU\/shared memory/);
    bridge.dispose();
  } finally {
    restoreWorker();
  }
});
