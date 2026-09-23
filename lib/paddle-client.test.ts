import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaddleWorkerClient } from './paddle-client';

class TestWorker {
  static current: TestWorker;
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    TestWorker.current = this;
  }
}
const image = () =>
  ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }) as ImageData;

describe('OCR worker lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', TestWorker);
    vi.stubGlobal('location', { origin: 'https://example.test' });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('transfers image memory, isolates request IDs, and reuses the worker after success', async () => {
    const client = new PaddleWorkerClient();
    const input = image();
    const progress = vi.fn();
    const work = client.recognize(input, progress);
    const worker = TestWorker.current;
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        assetBase: 'https://example.test/paddleocr/',
        id: 1,
      }),
      [input.data.buffer],
    );
    worker.onmessage?.({ data: { id: 9, type: 'error', message: 'stale' } });
    worker.onmessage?.({
      data: { id: 1, type: 'progress', message: 'loading' },
    });
    expect(progress).toHaveBeenCalledWith('loading');
    worker.onmessage?.({
      data: { id: 1, type: 'result', result: { lines: [], fields: [] } },
    });
    await expect(work).resolves.toEqual({ lines: [], fields: [] });
    const next = client.recognize(image(), progress);
    worker.onmessage?.({
      data: { id: 2, type: 'result', result: { lines: [], fields: [] } },
    });
    await next;
    client.terminate();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects concurrent work and cancels the active operation without leaving timers', async () => {
    const client = new PaddleWorkerClient();
    const work = client.recognize(image(), vi.fn());
    await expect(client.recognize(image(), vi.fn())).rejects.toThrow(
      '이미 진행',
    );
    const rejected = expect(work).rejects.toThrow('취소');
    client.terminate();
    await rejected;
    expect(TestWorker.current.terminate).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports model load failures and kills workers that exceed the time limit', async () => {
    const client = new PaddleWorkerClient();
    const work = client.recognize(image(), vi.fn());
    const failed = expect(work).rejects.toThrow('model unavailable');
    TestWorker.current.onmessage?.({
      data: { id: 1, type: 'error', message: 'model unavailable' },
    });
    await failed;
    expect(vi.getTimerCount()).toBe(0);
    const next = client.recognize(image(), vi.fn());
    const timedOut = expect(next).rejects.toThrow('시간이 초과');
    await vi.advanceTimersByTimeAsync(180_000);
    await timedOut;
    expect(TestWorker.current.terminate).toHaveBeenCalled();
  });

  it('matches a document-local form using a same-origin worker request', async () => {
    const client = new PaddleWorkerClient();
    const input = image();
    const template = { width: 1, height: 1, fields: [] };
    const work = client.matchForm(input, template);
    expect(TestWorker.current.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'match-form',
        assetBase: 'https://example.test/paddleocr/',
        template,
      }),
      [input.data.buffer],
    );
    TestWorker.current.onmessage?.({
      data: { id: 1, type: 'matched-form', match: { fields: [], score: 0 } },
    });
    await expect(work).resolves.toEqual({ fields: [], score: 0 });
    client.terminate();
    expect(vi.getTimerCount()).toBe(0);
  });
});
