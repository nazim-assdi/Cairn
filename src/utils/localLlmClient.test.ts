import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalLlmApi, LocalLlmBridge } from './localLlmClient';
import { GEMMA_MODEL_ID } from '../types/workspace';

class MockLlmApi implements LocalLlmApi {
  events = new Set<(event: any) => void>();
  loads = 0;
  lastRequest: any = null;
  interrupted = false;
  finish: ((text: string) => void) | null = null;

  load() { this.loads += 1; return Promise.resolve(); }
  generate(payload: any) {
    this.lastRequest = payload;
    return new Promise<string>((resolve) => { this.finish = resolve; });
  }
  interrupt() { this.interrupted = true; }
  onEvent(listener: (event: any) => void) {
    this.events.add(listener);
    return () => this.events.delete(listener);
  }
  emit(event: any) { for (const listener of this.events) listener(event); }
}

test('loads only Gemma 3 4B Instruct through native CPU', () => {
  const api = new MockLlmApi();
  const states: any[] = [];
  const bridge = new LocalLlmBridge((event) => states.push(event), api);
  bridge.loadModel();
  assert.equal(api.loads, 1);
  api.emit({ type: 'ready', runtimeLabel: 'Gemma 3 4B Instruct · Q4_K_M CPU' });
  assert.equal(states.at(-1).status, 'ready');
  assert.equal(states.at(-1).modelId, GEMMA_MODEL_ID);
  assert.equal(states.at(-1).backend, 'cpu');
  bridge.dispose();
});

test('streams incremental tokens and resolves the final response', async () => {
  const api = new MockLlmApi();
  const bridge = new LocalLlmBridge(() => undefined, api);
  bridge.loadModel();
  api.emit({ type: 'ready' });
  const streamed: string[] = [];
  const pending = bridge.generate([{ role: 'user', content: 'Say hello' }], (text) => streamed.push(text));
  const id = api.lastRequest.requestId;
  api.emit({ type: 'token', requestId: id, text: 'Hello' });
  api.finish?.('Hello!');
  assert.equal(await pending, 'Hello!');
  assert.deepEqual(streamed, ['Hello']);
  assert.equal(api.lastRequest.messages[0].content, 'Say hello');
  bridge.dispose();
});

test('supports extended coding output up to 4096 tokens', async () => {
  const api = new MockLlmApi();
  const bridge = new LocalLlmBridge(() => undefined, api);
  bridge.loadModel();
  api.emit({ type: 'ready' });
  const pending = bridge.generate([{ role: 'user', content: 'Write a complete implementation' }], () => undefined, { maxNewTokens: 8192 });
  assert.equal(api.lastRequest.maxNewTokens, 4096);
  api.finish?.('Done');
  await pending;
  bridge.dispose();
});

test('forwards stop requests to the native server bridge', () => {
  const api = new MockLlmApi();
  const bridge = new LocalLlmBridge(() => undefined, api);
  bridge.interrupt();
  assert.equal(api.interrupted, true);
  bridge.dispose();
});

test('rejects generation until Gemma has finished loading', async () => {
  const bridge = new LocalLlmBridge(() => undefined, new MockLlmApi());
  await assert.rejects(
    bridge.generate([{ role: 'user', content: 'Test' }], () => undefined),
    /Gemma 3 4B native CPU runtime is still loading/
  );
  bridge.dispose();
});
